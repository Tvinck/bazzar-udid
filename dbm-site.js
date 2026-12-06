// Сайт «BAZZAR для бизнеса» (dbm.bazzar-serts.shop) из России (06.12.2026).
// На Vercel из сетей РФ основной файл сайта (≈630 КБ) обрывается — без VPN сайт не открывался. Этот сервер уже в РФ,
// поэтому отдаёт готовую сборку ref_baza (папка dbm/, кладётся `npm run build` в ref_baza → копия dist сюда).
// Файлы читаются в память при старте и сразу сжимаются (gzip и br), чтобы не тратить ядро на каждый запрос.
// Любой путь без файла → index.html (адреса кабинета /login, /apply, /cabinet/... открывает сам сайт).
const fs = require('fs');
const pathMod = require('path');
const zlib = require('zlib');

const DIR = pathMod.join(__dirname, 'dbm');
const HOSTS = new Set(
  (process.env.DBM_HOSTS || 'dbm.bazzar-serts.shop').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};
const COMPRESS = new Set(['.html', '.js', '.css', '.svg', '.json', '.txt']);
// Те же заголовки, что были у сайта на Vercel (ref_baza/vercel.json): кабинет не встраивается в чужие страницы и не индексируется.
const SECURITY = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Robots-Tag': 'noindex, nofollow',
};

const files = new Map(); // '/assets/x.js' → { type, raw, gz, br, cache }
function walk(dir, base) {
  for (const name of fs.readdirSync(dir)) {
    const full = pathMod.join(dir, name);
    const rel = base + '/' + name;
    if (fs.statSync(full).isDirectory()) { walk(full, rel); continue; }
    const ext = pathMod.extname(name).toLowerCase();
    const raw = fs.readFileSync(full);
    const f = {
      type: TYPES[ext] || 'application/octet-stream',
      raw,
      // Файлы в /assets/ с хешем в имени не меняются → кешировать надолго; остальное (index.html, иконки) — коротко.
      cache: rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
    };
    if (COMPRESS.has(ext) && raw.length > 1024) {
      f.gz = zlib.gzipSync(raw, { level: 9 });
      f.br = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
    }
    files.set(rel, f);
  }
}
try {
  walk(DIR, '');
} catch (e) {
  console.error(`[bazzar-udid] dbm: папка сборки не прочитана (${e.message}) — сайт опта отдаваться не будет`);
}
const INDEX = files.get('/index.html');
// index.html — всегда свежий: в нём имена файлов текущей сборки.
if (INDEX) INDEX.cache = 'no-cache';

function isDbmHost(host) {
  return HOSTS.has(String(host || '').split(':')[0]);
}

function serveDbm(req, res, u) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('method not allowed');
  }
  if (!INDEX) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end('site unavailable');
  }
  let p;
  try { p = decodeURIComponent(u.pathname); } catch { p = u.pathname; }
  let f = files.get(p);
  // Нет такого файла под /assets/ — честный 404 (иначе браузер получит HTML вместо скрипта и покажет белый экран без ошибки).
  if (!f && p.startsWith('/assets/')) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end('not found');
  }
  if (!f) f = INDEX;
  const ae = String(req.headers['accept-encoding'] || '');
  let body = f.raw;
  const headers = { ...SECURITY, 'Content-Type': f.type, 'Cache-Control': f.cache };
  if (f.gz) {
    headers.Vary = 'Accept-Encoding';
    if (f.br && /\bbr\b/.test(ae)) { body = f.br; headers['Content-Encoding'] = 'br'; }
    else if (/\bgzip\b/.test(ae)) { body = f.gz; headers['Content-Encoding'] = 'gzip'; }
  }
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

module.exports = { isDbmHost, serveDbm, dbmFileCount: () => files.size };
