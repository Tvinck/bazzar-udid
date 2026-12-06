// Страница-инструкция на корне адреса профиля (udid.bazzar-serts.shop/, 06.12.2026).
// Зачем: ссылку на этот адрес дают в поддержке и в заказах; раньше «/» отвечал просто «ok». Страница самодостаточная
// (без внешних скриптов, стилей и шрифтов) — открывается, даже если основной сайт у клиента недоступен.
// Факты — как на bazzar-serts.shop/get-udid (src/pages/GetUdid.tsx). Меняете там — поправьте здесь.
// Индексировать не нужно: canonical на /get-udid/ основного сайта, robots noindex.
const SITE = 'https://bazzar-serts.shop';

const UDID_PAGE = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Определить iPhone — BAZZAR certs</title>
<meta name="description" content="Как узнать UDID iPhone или iPad за минуту: установка профиля в Safari по шагам. Без пароля Apple ID и компьютера.">
<meta name="robots" content="noindex, follow">
<link rel="canonical" href="${SITE}/get-udid/">
<meta name="theme-color" content="#2463EB">
<style>
:root{--bg:#F6F8FB;--card:#fff;--text:#0F172A;--muted:#64748B;--line:#E2E8F0;--brand:#2463EB;--brand-soft:#EAF1FE;--warn-bg:#FFF7E6;--warn:#8A5A00}
@media (prefers-color-scheme:dark){:root{--bg:#0B1220;--card:#111A2C;--text:#E5E9F0;--muted:#94A3B8;--line:#1E2A40;--brand:#5B8DEF;--brand-soft:#16233D;--warn-bg:#2A2111;--warn:#F2C46D}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;-webkit-text-size-adjust:100%}
main{max-width:640px;margin:0 auto;padding:20px 16px 48px}
.brand{font-weight:800;letter-spacing:-.02em;font-size:18px}.brand span{color:var(--brand)}
h1{font-size:28px;line-height:1.15;margin:18px 0 8px;letter-spacing:-.02em}
h2{font-size:19px;margin:0 0 10px}
p{margin:0 0 10px}.muted{color:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:18px;margin:14px 0}
.btn{display:flex;align-items:center;justify-content:center;min-height:54px;border-radius:14px;background:var(--brand);color:#fff;font-weight:700;font-size:17px;text-decoration:none;border:0;width:100%;cursor:pointer}
.btn.ghost{background:var(--brand-soft);color:var(--brand);min-height:46px;font-size:15px}
.note{background:var(--warn-bg);color:var(--warn);border-radius:14px;padding:12px 14px;margin:12px 0;font-size:15px}
.hidden{display:none}
ol.steps{list-style:none;padding:0;margin:0;counter-reset:s}
ol.steps li{counter-increment:s;position:relative;padding:0 0 14px 44px}
ol.steps li:last-child{padding-bottom:0}
ol.steps li::before{content:counter(s);position:absolute;left:0;top:0;width:30px;height:30px;border-radius:50%;background:var(--brand-soft);color:var(--brand);font-weight:700;display:flex;align-items:center;justify-content:center;font-size:15px}
ol.steps b{display:block}
ul{padding-left:20px;margin:0}ul li{margin:0 0 8px}
details{border-top:1px solid var(--line);padding:12px 0}details:first-of-type{border-top:0;padding-top:0}
summary{font-weight:600;cursor:pointer}details p{margin-top:8px}
a{color:var(--brand)}
footer{font-size:14px;margin-top:24px;text-align:center}
</style>
</head>
<body>
<main>
  <div class="brand">BAZZAR <span>certs.</span></div>
  <h1>Определите свой iPhone</h1>
  <p>Сертификат выпускается под конкретный iPhone или iPad — по его номеру <b>UDID</b>. Номер считывает небольшой профиль, это занимает около минуты. Пароль Apple ID и компьютер не нужны.</p>

  <div id="not-safari" class="note hidden">
    <b>Откройте эту страницу в Safari.</b> Во встроенном браузере Telegram, VK, Instagram или в Chrome окна установки профиля не будет.
    <button class="btn ghost" id="copy" style="margin-top:10px" type="button">Скопировать ссылку</button>
  </div>
  <div id="desktop" class="note hidden">
    <b>Откройте эту страницу на iPhone или iPad</b> — в Safari, по адресу <b>udid.bazzar-serts.shop</b>. С компьютера профиль не установить.
  </div>

  <div class="card">
    <a class="btn" id="go" href="/generate">Установить профиль</a>
    <p class="muted" style="margin:10px 0 0;font-size:14px">Покупали на GGSel или PlatiMarket? Откройте лучше <b>ссылку из заказа</b> — там профиль сразу привяжет iPhone к вашей покупке.</p>
  </div>

  <div class="card">
    <h2>Что делать после нажатия</h2>
    <ol class="steps">
      <li><b>Нажмите «Разрешить»</b><span class="muted">Safari спросит про загрузку профиля конфигурации — подтвердите.</span></li>
      <li><b>Нажмите «Закрыть»</b><span class="muted">Профиль загрузится на устройство, но ещё не установлен.</span></li>
      <li><b>Откройте «Настройки» → «Профиль загружен»</b><span class="muted">Строка появится вверху Настроек. Если её нет: «Основные» → «VPN и управление устройством» → «Загруженный профиль» («Bazzar Certs» или «Bazzar — приложения»).</span></li>
      <li><b>Нажмите «Установить» и введите код-пароль</b><span class="muted">Код разблокировки iPhone, не пароль Apple ID.</span></li>
      <li><b>Готово</b><span class="muted">iPhone сам вернёт вас на сайт — номер устройства определится автоматически.</span></li>
    </ol>
  </div>

  <div class="card">
    <h2>iPhone просит подождать 1 час?</h2>
    <p>Ничего не сломалось. Это «Защита украденного устройства» в iOS 17.4 и новее: вне дома или работы iPhone ждёт час, прежде чем установить профиль. Таймер задаёт сам iPhone, ускорить его нельзя.</p>
    <ul><li>Подтвердите сообщение — отсчёт запустится, телефоном можно пользоваться.</li><li>Через час придёт уведомление — нажмите на него.</li><li>Нажмите «Установить» и введите код-пароль.</li></ul>
  </div>

  <div class="card">
    <h2>Это безопасно</h2>
    <ul>
      <li>Профиль передаёт только UDID, модель и версию системы. Доступа к фото, сообщениям и паролям у него нет.</li>
      <li>Логин и пароль Apple ID мы не спрашиваем.</li>
      <li>Профиль временный: если после определения он остался, удалите его в «Настройки» → «Основные» → «VPN и управление устройством».</li>
    </ul>
  </div>

  <div class="card">
    <h2>Если не получается</h2>
    <details><summary>Нажимаю кнопку — ничего не происходит</summary><p>Страница открыта не в Safari. Скопируйте ссылку, откройте Safari и вставьте её в адресную строку.</p></details>
    <details><summary>«Сбой установки профиля» или «Произошла неизвестная ошибка»</summary><p>Чаще всего это обрыв связи в момент установки. Удалите загруженный профиль («Основные» → «VPN и управление устройством»), выключите VPN, если он включён, и пройдите шаги заново.</p></details>
    <details><summary>Профиль установился, а на сайт не вернуло</summary><p>Откройте эту страницу ещё раз и повторите — профиль можно ставить сколько угодно раз. Если снова не вышло — напишите нам, пришлите скриншот.</p></details>
    <details><summary>Нет строки «Профиль загружен»</summary><p>Загляните в «Настройки» → «Основные» → «VPN и управление устройством» → «Загруженный профиль». Если и там пусто — нажмите «Установить профиль» на этой странице ещё раз.</p></details>
  </div>

  <div class="card">
    <h2>Помощь</h2>
    <p>Пишите в чат на сайте или в Telegram-бот — ответим и подскажем следующий шаг.</p>
    <a class="btn ghost" href="https://t.me/bazzar_certs_bot">Telegram-бот @bazzar_certs_bot</a>
    <p class="muted" style="margin:10px 0 0;font-size:14px"><a href="${SITE}/install-guide/">Полная инструкция по установке</a> · <a href="${SITE}/help/">Центр помощи</a></p>
  </div>

  <footer class="muted">BAZZAR certs · <a href="${SITE}/">bazzar-serts.shop</a></footer>
</main>
<script>
(function () {
  // Кнопка несёт code/target из адреса страницы (если ссылку дали с заказом) — /receive прочитает их из профиля.
  var q = new URLSearchParams(location.search), out = new URLSearchParams();
  ['code', 'target'].forEach(function (k) { var v = q.get(k); if (v) out.set(k, v); });
  var s = out.toString(); if (s) document.getElementById('go').href = '/generate?' + s;
  var ua = navigator.userAgent || '';
  var ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var safari = /Safari\\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser|GSA\\/|Telegram|VKClient|vkclient|Instagram|FBAN|FBAV|Line\\//.test(ua);
  if (!ios) document.getElementById('desktop').classList.remove('hidden');
  else if (!safari) document.getElementById('not-safari').classList.remove('hidden');
  document.getElementById('copy').addEventListener('click', function () {
    var b = this, done = function () { b.textContent = 'Ссылка скопирована — вставьте в Safari'; };
    try { navigator.clipboard.writeText(location.href).then(done, function () { prompt('Скопируйте ссылку:', location.href); }); }
    catch (e) { prompt('Скопируйте ссылку:', location.href); }
  });
})();
</script>
</body>
</html>`;

module.exports = { UDID_PAGE };
