// bazzar-udid — российский фронт (Timeweb) для флоу установки, чтобы всё работало из РФ без VPN.
// 1) Приём UDID: /generate (профиль) + /receive (UDID -> 301 на /auth) + /health.
// 2) Прокси подписи: /api/* -> немецкий сигнер (signer origin), т.к. Cloudflare из РФ режется,
//    а origin сигнера имеет самоподписанный серт (напрямую iOS не примет). Телефон видит только
//    российский хост с валидным HTTPS; прокси сам ходит на сигнер (сервер->сервер работает).
// 3) Прокси проверки заказа: /shop/<площадка>/<verify|link>, лайт /shop/light/<действие> и Лайт-опт /shop/wholesale-light/<verify|redeem> -> connect.
// 4) Прокси базы: /sb/<rest|storage>/v1/... -> Supabase (см. proxyToSupabase).
const http = require('http');
const https = require('https');
const cluster = require('cluster');
const { UDID_PAGE } = require('./udid-page');
const { isDbmHost, serveDbm } = require('./dbm-site');

const MARKET_URL = (process.env.MARKET_URL || 'https://bazzar-serts.shop').replace(/\/+$/, '');
// Лайт-маркет (app.bazzar-serts.shop): отдельный поддомен со своим кабинетом.
// Профиль ?target=app после снятия UDID ведёт туда; основной флоу не меняется.
const LIGHT_MARKET_URL = (process.env.LIGHT_MARKET_URL || 'https://app.bazzar-serts.shop').replace(/\/+$/, '');
const PORT = process.env.PORT || 3000;
// Origin сигнера: прямой IP сервера подписи + его vhost (самоподписанный серт игнорируем на стороне сервера).
// С 18.11.2026 — Москва (Timeweb bazzar-signer-msk). На проде задано env SIGNER_ORIGIN_IP; запасное значение
// тоже новое, чтобы при потере переменной прокси молча не вернулся на старый MHost 103.227.84.8.
const SIGNER_ORIGIN_IP = process.env.SIGNER_ORIGIN_IP || '201.34.136.190';
const SIGNER_HOST = process.env.SIGNER_HOST || 'signer.bazzar-serts.shop';

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Профиль запроса UDID (Profile Service). Для лайта — свои имя/идентификатор/UUID, чтобы это был
// ОТДЕЛЬНЫЙ профиль и он не пересекался с основным. Механизм (DeviceAttributes) тот же.
// Основной профиль не менять: его название («Bazzar Certs») — в инструкциях сайта и статьях помощи.
// Лайт клиенту не говорит о сертификатах — ни в названии, ни в организации, ни в идентификаторе.
const MAIN_PROFILE = {
  organization: 'Bazzar Certs',
  displayName: 'Bazzar Certs',
  identifier: 'com.bazzar.certs.enroll',
  uuid: '9F025114-16CA-4AE1-B0E3-F5E5170B1E6E',
  description: 'Разрешите доступ к идентификатору устройства для регистрации сертификата Bazzar Certs.',
};
const LIGHT_PROFILE = {
  organization: 'BAZZAR',
  displayName: 'Bazzar — приложения',
  identifier: 'com.bazzar.apps.enroll',
  uuid: 'B6F0C2A4-7D11-4E92-9C3A-2F5A1E0B7C48',
  description: 'Разрешите доступ к идентификатору устройства, чтобы подготовить приложения BAZZAR для вашего iPhone.',
};

function buildProfile(receiveUrl, p = MAIN_PROFILE) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>PayloadContent</key>',
    '  <dict>',
    '    <key>URL</key>',
    `    <string>${esc(receiveUrl)}</string>`,
    '    <key>DeviceAttributes</key>',
    '    <array>',
    '      <string>UDID</string>',
    '      <string>VERSION</string>',
    '      <string>PRODUCT</string>',
    '    </array>',
    '  </dict>',
    '  <key>PayloadOrganization</key>',
    `  <string>${esc(p.organization)}</string>`,
    '  <key>PayloadDisplayName</key>',
    `  <string>${esc(p.displayName)}</string>`,
    '  <key>PayloadVersion</key>',
    '  <integer>1</integer>',
    '  <key>PayloadUUID</key>',
    `  <string>${esc(p.uuid)}</string>`,
    '  <key>PayloadIdentifier</key>',
    `  <string>${esc(p.identifier)}</string>`,
    '  <key>PayloadDescription</key>',
    `  <string>${esc(p.description)}</string>`,
    '  <key>PayloadType</key>',
    '  <string>Profile Service</string>',
    '</dict>',
    '</plist>',
  ].join('\n');
}

// Соединения с сигнером держим открытыми и переиспользуем: без этого каждый запрос заново делал TLS-рукопожатие
// с Германией (лишние ~0,2–0,5 с и нагрузка на процессор).
const signerAgent = new https.Agent({ keepAlive: true, keepAliveMsecs: 15000, maxSockets: 256, maxFreeSockets: 32 });

// Разрешение браузеру (CORS). Сигнер отдаёт его сам, но если прокси отвечает ошибкой без него, Safari видит
// не «сервер занят», а «Load failed» — и сайт не может сам повторить запрос (клиенту — «Нет связи»).
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Max-Age': '86400',
};

// Прокси запроса на origin сигнера (немецкий VPS, самоподписанный серт → rejectUnauthorized:false).
function proxyToSigner(req, res, u) {
  // Предварительный запрос браузера (OPTIONS) отвечаем сами — без поездки в Германию; кэшируется на сутки.
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...CORS, 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || 'Content-Type' });
    return res.end();
  }
  const headers = { ...req.headers, host: SIGNER_HOST };
  delete headers['accept-encoding']; // пусть отдаёт как есть, без сюрпризов со сжатием
  delete headers.connection; // соединением с сигнером управляет agent (keep-alive)
  const options = {
    host: SIGNER_ORIGIN_IP,
    port: 443,
    method: req.method,
    path: u.pathname + (u.search || ''),
    servername: SIGNER_HOST,
    rejectUnauthorized: false,
    agent: signerAgent,
    headers,
    timeout: 60000,
  };
  const fail = (status, code, message) => {
    if (res.headersSent) { res.destroy(); return; } // файл уже начали отдавать — просто обрываем
    try {
      res.writeHead(status, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ success: false, code, error: message }));
    } catch {}
  };
  const up = https.request(options, (upRes) => {
    res.writeHead(upRes.statusCode || 502, upRes.headers);
    upRes.pipe(res);
  });
  up.on('timeout', () => { up.destroy(Object.assign(new Error('upstream timeout'), { code: 'UPSTREAM_TIMEOUT' })); });
  up.on('error', (e) => {
    console.error(`[bazzar-udid] signer ${req.method} ${u.pathname}: ${e.code || ''} ${e.message}`);
    // 503/504 — сайт сам подождёт и повторит; клиент увидит «сервер занят», а не «нет связи»
    if (e.code === 'UPSTREAM_TIMEOUT') fail(504, 'SIGNER_TIMEOUT', 'Сервер подписи не ответил вовремя. Повторяем…');
    else fail(503, 'SIGNER_UNREACHABLE', 'Сервер подписи временно недоступен. Повторяем…');
  });
  // клиент ушёл (закрыл страницу / оборвал загрузку) — не качаем файл из Германии впустую
  res.on('close', () => { if (!res.writableFinished) up.destroy(); });
  req.pipe(up);
}

// Манифест установки для файла, который приложение BAZZAR раздаёт со своего iPhone (подпись на устройстве).
// Параметры: b — bundle id, v — версия, t — название, p — порт на 127.0.0.1, k — случайный ключ файла (32 hex).
// Ссылка в манифесте всегда ведёт на 127.0.0.1 самого устройства — как «открытый генератор установок» адрес не годится.
const xmlEsc = (v) => String(v).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
function localManifestXml(q) {
  const bundle = q.get('b') || '', version = q.get('v') || '', key = q.get('k') || '';
  const title = (q.get('t') || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60);
  const port = Number(q.get('p'));
  if (!/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(bundle) || bundle.length > 155) return null;
  if (!/^[0-9A-Za-z.]{1,24}$/.test(version)) return null;
  if (!/^[0-9a-f]{32}$/.test(key)) return null;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  if (!title) return null;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>items</key>
  <array>
    <dict>
      <key>assets</key>
      <array>
        <dict>
          <key>kind</key>
          <string>software-package</string>
          <key>url</key>
          <string>http://127.0.0.1:${port}/ipa/${key}.ipa</string>
        </dict>
      </array>
      <key>metadata</key>
      <dict>
        <key>bundle-identifier</key>
        <string>${xmlEsc(bundle)}</string>
        <key>bundle-version</key>
        <string>${xmlEsc(version)}</string>
        <key>kind</key>
        <string>software</string>
        <key>title</key>
        <string>${xmlEsc(title)}</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>
`;
}
function localManifest(req, res, u) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
  const xml = localManifestXml(u.searchParams);
  if (!xml) { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end('bad request'); }
  res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(xml) });
  res.end(req.method === 'HEAD' ? undefined : xml);
}

// 3) Прокси проверки заказа и привязки к устройству (сайт /success, /order-check, /auth): у части операторов РФ
//    Cloudflare перед api.* тормозит — клиенты ждали проверку минутами. Отсюда (сервер→сервер) ходит за 1–2 с.
//    Пускаем только эти адреса, остальное API сюда не открываем. Сайт при сбое прокси сам идёт на api.* напрямую.
const CONNECT_ORIGIN = (process.env.CONNECT_ORIGIN || 'https://api.bazzar-serts.shop').replace(/\/+$/, '');
// Мимо Cloudflare: сети РФ (и Timeweb) рвут через 15 с адреса Cloudflare 188.114.96–97.x, в которые резолвится
// api.*, а домен *.vercel.app режут по имени (31.10.2026). Поэтому соединяемся с IP Vercel напрямую, но с именем
// api.bazzar-serts.shop (SNI + Host) — Vercel отдаёт на него свой валидный сертификат и тот же прод connect.
// CONNECT_IP='' — обычный DNS (через Cloudflare).
const CONNECT_IP = process.env.CONNECT_IP ?? '76.76.21.21';
const connectLookup = CONNECT_IP
  ? (hostname, opts, cb) => (opts && opts.all ? cb(null, [{ address: CONNECT_IP, family: 4 }]) : cb(null, CONNECT_IP, 4))
  : undefined;
const SHOP_ROUTE = /^\/shop\/(ggsel|digiseller)\/(verify|link)$/;
// Лайт-маркет (app.bazzar-serts.shop): кабинет, цены, оплата — те же причины. Метод — как у адреса в connect.
const LIGHT_ROUTE = /^\/shop\/(light)\/(config|status|order-status|redeem|buy|buy-pack|renew-warranty|lite2|showcase|nocert)$/;
const LIGHT_GET = new Set(['config', 'status', 'order-status', 'showcase', 'nocert']);
const connectAgent = new https.Agent({ keepAlive: true, keepAliveMsecs: 15000, maxSockets: 64, maxFreeSockets: 8, timeout: 4000 });
// Что передаём в connect: Origin/Referer — по ним connect пускает привязку с нашего сайта (lib/shop-auth).
const PASS_HEADERS = ['accept', 'content-type', 'content-length', 'origin', 'referer', 'user-agent'];

function proxyToConnect(req, res, u, shop, action) {
  const post = shop === 'light' ? !LIGHT_GET.has(action) : action === 'link';
  return forwardToConnect(req, res, u, `/api/shop/${shop}/${action}`, [post ? 'POST' : 'GET']);
}

// «Лайт 2» (bazzar-serts.shop/lighttwo, 03.11.2026): /l2/b/<токен> и /l2/manifest/<ключ> → connect /api/lite2/…
// Те же причины, что у лайта: из сетей РФ api.* (Cloudflare) режется. connect по заголовку x-lite2-proxy строит
// ссылки установки (манифест и сам IPA) тоже через этот прокси — иначе iPhone в РФ их не скачает.
const L2_ROUTE = /^\/l2\/(b\/[\w-]{30,64}|manifest\/[^/]{1,160})$/;

const SITE_SHOP_ROUTES = { '/shop/tbank/create': 'POST', '/shop/tbank/status': 'GET', '/shop/promo/validate': 'POST', '/shop/offer': 'GET', '/shop/ym-goal': 'POST' }; // ym-goal — отметка «цель Оплатил дошла до Метрики» (офлайн-конверсии, 16.12.2026)

const MOBILE_ROUTES = { '/mobile/login/start': 'POST', '/mobile/login/verify': 'POST', '/mobile/logout': 'POST', '/mobile/certificate': 'GET', '/mobile/certificate/device': 'POST', '/mobile/certificate/files': 'POST', '/mobile/app-report': 'POST', '/mobile/app-request': 'POST', '/mobile/event': 'POST' };

// Приложение 0.44.8: объявления и настройки из staff — запасной путь, когда api.* (Cloudflare) из РФ не открывается.
MOBILE_ROUTES['/mobile/app-settings'] = 'GET';

function forwardToConnect(req, res, u, apiPath, methods, extraHeaders = {}) {
  const cors = { ...CORS, 'Access-Control-Allow-Origin': req.headers.origin || '*' };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...cors, 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || 'Content-Type' });
    return res.end();
  }
  const fail = (status, code, message) => {
    if (res.headersSent) { res.destroy(); return; }
    try {
      res.writeHead(status, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ success: false, code, error: message }));
    } catch {}
  };
  if (!methods.includes(req.method)) return fail(405, 'METHOD', 'Метод не поддерживается');
  const headers = { ...extraHeaders };
  for (const h of PASS_HEADERS) if (req.headers[h]) headers[h] = req.headers[h];
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (ip) headers['x-forwarded-for'] = ip;
  const target = `${CONNECT_ORIGIN}${apiPath}${u.search || ''}`;
  const up = https.request(target, { method: req.method, headers, agent: connectAgent, lookup: connectLookup, timeout: 25000 }, (upRes) => {
    // CORS — только наш: два заголовка Access-Control-Allow-Origin (connect + прокси) браузер отвергает.
    const out = {};
    for (const [k, v] of Object.entries(upRes.headers)) {
      if (!k.startsWith('access-control-') && k !== 'set-cookie' && k !== 'connection') out[k] = v;
    }
    Object.assign(out, cors);
    res.writeHead(upRes.statusCode || 502, out);
    upRes.pipe(res);
  });
  up.on('timeout', () => { up.destroy(Object.assign(new Error('upstream timeout'), { code: 'UPSTREAM_TIMEOUT' })); });
  up.on('error', (e) => {
    console.error(`[bazzar-udid] connect ${req.method} ${u.pathname}: ${e.code || ''} ${e.message}`);
    // 502/504 — сайт сразу повторит запрос напрямую на api.*
    if (e.code === 'UPSTREAM_TIMEOUT') fail(504, 'CONNECT_TIMEOUT', 'Сервер заказов не ответил вовремя.');
    else fail(502, 'CONNECT_UNREACHABLE', 'Сервер заказов временно недоступен.');
  });
  res.on('close', () => { if (!res.writableFinished) up.destroy(); });
  req.pipe(up);
}

// 4) «Российская дверь» к базе (Supabase): сайт читает каталог, цены, кабинет, чат поддержки. Supabase за Cloudflare,
//    у части операторов РФ режется (кабинет и чат грузились долго или никак). Отсюда — сервер→сервер.
//    Только наш проект и только данные (/rest/v1) и файлы (/storage/v1); вход и админка Supabase сюда не открыты.
//    Своих ключей у прокси нет: идёт публичный ключ сайта, права те же (RLS). Сайт при сбое прокси идёт напрямую.
const SUPABASE_ORIGIN = (process.env.SUPABASE_ORIGIN || 'https://fhwrdhebhgywhvoeqpxj.supabase.co').replace(/\/+$/, '');
const SB_ROUTE = /^\/sb\/(rest|storage)\/v1\//;
const SB_METHODS = ['GET', 'HEAD', 'POST'];
const SB_PASS_HEADERS = ['accept', 'accept-encoding', 'accept-profile', 'apikey', 'authorization', 'cache-control', 'content-length',
  'content-profile', 'content-type', 'if-none-match', 'prefer', 'range', 'range-unit', 'x-client-info', 'x-upsert', 'user-agent'];
// timeout — простаивающее соединение закрываем сами через 4 с, раньше Cloudflare (иначе он рвёт его на следующем запросе).
const sbAgent = new https.Agent({ keepAlive: true, keepAliveMsecs: 15000, maxSockets: 128, maxFreeSockets: 16, timeout: 4000 });

function proxyToSupabase(req, res, u) {
  const cors = { ...CORS, 'Access-Control-Allow-Origin': req.headers.origin || '*' };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...cors, 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || 'apikey, authorization, content-type' });
    return res.end();
  }
  const fail = (status, code, message) => {
    if (res.headersSent) { res.destroy(); return; }
    try {
      res.writeHead(status, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ code, message }));
    } catch {}
  };
  if (!SB_METHODS.includes(req.method)) return fail(405, 'METHOD', 'Метод не поддерживается');
  const headers = {};
  for (const h of SB_PASS_HEADERS) if (req.headers[h]) headers[h] = req.headers[h];
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (ip) headers['x-forwarded-for'] = ip;
  const target = SUPABASE_ORIGIN + u.pathname.slice('/sb'.length) + (u.search || '');
  // Чтение без тела: если Cloudflare уже закрыл переиспользуемое соединение (ECONNRESET / socket hang up) — один повтор
  // по свежему соединению, клиент этого не заметит. Запись не повторяем (возможен дубль).
  const canRetry = req.method === 'GET' || req.method === 'HEAD';
  let up = null;
  const send = (retry) => {
    up = https.request(target, { method: req.method, headers, agent: sbAgent, timeout: 30000 }, (upRes) => {
      // Ответ отдаём как есть (в т.ч. сжатый), CORS — только наш; Content-Range и пр. браузер должен видеть (счётчики).
      const out = {};
      for (const [k, v] of Object.entries(upRes.headers)) {
        if (!k.startsWith('access-control-') && k !== 'set-cookie' && k !== 'connection') out[k] = v;
      }
      Object.assign(out, cors, {
        'Access-Control-Expose-Headers': upRes.headers['access-control-expose-headers'] || 'Content-Range, Content-Location, Range-Unit, Preference-Applied',
      });
      res.writeHead(upRes.statusCode || 502, out);
      upRes.pipe(res);
    });
    up.on('timeout', () => { up.destroy(Object.assign(new Error('upstream timeout'), { code: 'UPSTREAM_TIMEOUT' })); });
    up.on('error', (e) => {
      if (res.destroyed) return; // браузер сам отменил запрос (ушёл со страницы) — мы прервали его у базы, это не сбой
      if (canRetry && !retry && !res.headersSent && e.code === 'ECONNRESET') return send(true);
      console.error(`[bazzar-udid] supabase ${req.method} ${u.pathname}: ${e.code || ''} ${e.message}${retry ? ' (после повтора)' : ''}`);
      if (e.code === 'UPSTREAM_TIMEOUT') fail(504, 'SUPABASE_TIMEOUT', 'База не ответила вовремя.');
      else fail(502, 'SUPABASE_UNREACHABLE', 'База временно недоступна.');
    });
    if (canRetry) up.end(); else req.pipe(up);
  };
  res.on('close', () => { if (!res.writableFinished && up) up.destroy(); });
  send(false);
}

const server = http.createServer((req, res) => {
  let u;
  try {
    u = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
  } catch {
    res.writeHead(400); return res.end('bad request');
  }
  const path = u.pathname;
  const host = (req.headers.host || 'udid.bazzar-serts.shop').toLowerCase();

  // Короткий бренд-домен bzzr.su (для коротких ссылок в приложениях) → наш сайт, любой адрес.
  if (host === 'bzzr.su' || host === 'www.bzzr.su') {
    res.writeHead(301, { Location: MARKET_URL + u.pathname + u.search, 'Cache-Control': 'no-store' });
    return res.end();
  }

  // Сайт опта «BAZZAR для бизнеса» (dbm.bazzar-serts.shop) — отдаём сборку из РФ: с Vercel из российских сетей не открывался.
  // На этом адресе — только сайт, остальные маршруты прокси не работают.
  if (isDbmHost(host)) {
    // Пополнение баланса оптовика (06.12.2026): api.* из части сетей РФ режется, а этот адрес у оптовика уже открыт.
    // Токен входа (Authorization) передаём как есть — проверяет его connect.
    if (path === '/wholesale/topup') {
      const auth = req.headers.authorization;
      return forwardToConnect(req, res, u, '/api/wholesale/topup', ['GET', 'POST'], auth ? { authorization: auth } : {});
    }
    return serveDbm(req, res, u);
  }

  // Приложение BAZZAR подписало файл на самом iPhone: iOS берёт описание установки только по HTTPS — отдаём его отсюда.
  // Сам файл iPhone качает у себя же (127.0.0.1): чужой адрес в манифест подставить нельзя.
  if (path === '/local/manifest') return localManifest(req, res, u);

  // Прокси подписи на сигнер (/api/sign, /api/jobs, /api/manifest, /api/download, ...).
  if (path.startsWith('/api/')) {
    return proxyToSigner(req, res, u);
  }

  // Проверка заказа / привязка: /shop/<ggsel|digiseller>/<verify|link> → connect /api/shop/...
  const shopRoute = path.match(SHOP_ROUTE) || path.match(LIGHT_ROUTE);
  if (shopRoute) return proxyToConnect(req, res, u, shopRoute[1], shopRoute[2]);

  // Кнопка «Проверить сертификат» в кабинетах → connect (из сетей РФ api.* режется).
  if (path === '/cert/self-check') return forwardToConnect(req, res, u, '/api/cert/self-check', ['POST']);

  // Опт · Лайт-ссылка клиента оптовика (app.bazzar-serts.shop/light/order, 18.11.2026): проверка — GET, активация — POST.
  // Переход по личной ссылке сотрудника (?ref=код) — запасной путь, когда api.* из сети клиента недоступен.
  // Настоящий адрес клиента передаём отдельным заголовком; connect верит ему только при совпадении общего ключа
  // PROXY_SHARED_SECRET (задаётся здесь и в connect). Без ключа переход запишется, но в оплату не пойдёт.
  if (path === '/shop/ref/click') {
    const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    return forwardToConnect(req, res, u, '/api/shop/ref/click', ['POST'], { 'x-bazzar-client-ip': clientIp, 'x-bazzar-proxy-key': process.env.PROXY_SHARED_SECRET || '' });
  }

  // Касса основного сайта (14.12.2026): создание платежа, статус оплаты, промокод, предложение Авито → connect.
  // Раньше касса ходила только на api.* (Cloudflare), из части сетей РФ — «Ошибка сети», «невозможно оплатить».
  const siteShop = SITE_SHOP_ROUTES[path];
  if (siteShop) return forwardToConnect(req, res, u, '/api' + path, [siteShop]);

  if (path === '/shop/wholesale-light/verify') return forwardToConnect(req, res, u, '/api/shop/wholesale-light/verify', ['GET']);
  if (path === '/shop/wholesale-light/redeem') return forwardToConnect(req, res, u, '/api/shop/wholesale-light/redeem', ['POST']);

  // iOS-приложение BAZZAR (18.11.2026): вход по коду из чата заказа и статус сертификата → connect /api/mobile/…
  // Authorization (токен сессии приложения) передаём дальше; в журнал он не пишется.
  const mobile = MOBILE_ROUTES[path];
  if (mobile) {
    const auth = req.headers.authorization;
    return forwardToConnect(req, res, u, '/api' + path, [mobile], auth ? { authorization: auth } : {});
  }

  // Лайт 2 · машина кодов «спрашивает сама» (26.11.2026): Mac без VPN опрашивает connect через этот прокси.
  // Секрет агента (Authorization) передаём как есть — проверяет его connect.
  if (path === '/l2/agent') {
    const auth = req.headers.authorization;
    return forwardToConnect(req, res, u, '/api/lite2/agent', ['GET', 'POST'], auth ? { authorization: auth } : {});
  }

  // Лайт 2: /l2/b/<токен> (GET, POST ?action=…) и /l2/manifest/<ключ> (GET) → connect /api/lite2/…
  const l2 = path.match(L2_ROUTE);
  if (l2) {
    const isB = l2[1].startsWith('b/');
    return forwardToConnect(req, res, u, `/api/lite2/${l2[1]}`, isB ? ['GET', 'POST'] : ['GET'], { 'x-lite2-proxy': `https://${host}` });
  }

  // База (Supabase): /sb/rest/v1/... и /sb/storage/v1/... → наш проект Supabase.
  if (SB_ROUTE.test(path)) return proxyToSupabase(req, res, u);

  // Корень адреса профиля — страница-инструкция (udid-page.js, 06.12.2026); проверки живости ходят на /health.
  if (path === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Robots-Tag': 'noindex' });
    return res.end(req.method === 'HEAD' ? undefined : UDID_PAGE);
  }
  if (path === '/health' || path === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end('ok');
  }

  if (path === '/generate' && (req.method === 'GET' || req.method === 'HEAD')) {
    const code = u.searchParams.get('code') || '';
    // target=app → лайт-профиль + возврат в лайт-кабинет. Любое другое значение = основной флоу.
    const isApp = u.searchParams.get('target') === 'app';
    // code/target переносим в URL профиля — /receive прочитает их из СВОЕГО запроса.
    const qs = [];
    if (code) qs.push(`code=${encodeURIComponent(code)}`);
    if (isApp) qs.push('target=app');
    let receiveUrl = `https://${host}/receive`;
    if (qs.length) receiveUrl += `?${qs.join('&')}`;
    const xml = buildProfile(receiveUrl, isApp ? LIGHT_PROFILE : MAIN_PROFILE);
    res.writeHead(200, {
      'Content-Type': 'application/x-apple-aspen-config; charset=utf-8',
      'Content-Disposition': `attachment; filename="${isApp ? 'bazzar-app.mobileconfig' : 'bazzar-enroll.mobileconfig'}"`,
      'Cache-Control': 'no-store',
    });
    return res.end(req.method === 'HEAD' ? undefined : xml);
  }

  if (path === '/receive' && req.method === 'POST') {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1_000_000) { req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const m = raw.match(/<key>UDID<\/key>\s*<string>([^<]+)<\/string>/);
      const udid = m ? m[1] : null;
      const pm = raw.match(/<key>PRODUCT<\/key>\s*<string>([^<]+)<\/string>/);
      const product = pm ? pm[1] : '';
      const code = u.searchParams.get('code') || '';
      const isApp = u.searchParams.get('target') === 'app';
      if (!udid) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Failed to extract UDID');
      }
      // Лайт → app.bazzar-serts.shop/light/ (кабинет лайта); основной → /auth.
      let redirect = `${isApp ? `${LIGHT_MARKET_URL}/light/` : `${MARKET_URL}/auth`}?udid=${encodeURIComponent(udid)}&model=${encodeURIComponent(product)}`;
      if (code) redirect += `&code=${encodeURIComponent(code)}`;
      res.writeHead(301, { Location: redirect });
      res.end();
    });
    req.on('error', () => { try { res.writeHead(500); res.end('error'); } catch {} });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('not found');
});

// Несколько рабочих копий — по одной на ядро (одна программа Node использует одно ядро).
// Число — env WORKERS, по умолчанию 2 (под конфигурацию 2 ядра; os.cpus() в контейнере показывает ядра хоста).
// Копия упала — главный процесс поднимает новую.
const WORKERS = Math.max(1, Number(process.env.WORKERS) || 2);
if (cluster.isPrimary && WORKERS > 1) {
  for (let i = 0; i < WORKERS; i++) cluster.fork();
  cluster.on('exit', (w, code, sig) => {
    console.error(`[bazzar-udid] worker ${w.process.pid} exited (${sig || code}) — restarting`);
    setTimeout(() => cluster.fork(), 1000);
  });
  console.log(`[bazzar-udid] primary ${process.pid}: ${WORKERS} workers on ${PORT}`);
} else {
  server.listen(PORT, () => console.log(`[bazzar-udid] ${cluster.isWorker ? 'worker ' + process.pid : 'single'} listening on ${PORT}, market=${MARKET_URL}, signer=${SIGNER_ORIGIN_IP}, connect=${CONNECT_ORIGIN}${CONNECT_IP ? ' via ' + CONNECT_IP : ''}`));
}
