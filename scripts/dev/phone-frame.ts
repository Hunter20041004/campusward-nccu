// 手機預覽（只給開發時看）：在一個手機外框裡開著開發中的網站，寬螢幕上也看得到手機版面，可以直接點。
// 用法：先開著開發伺服器（npm run dev，預設 5180），再跑 npx tsx scripts/dev/phone-frame.ts，瀏覽器開 http://localhost:5195。
// 外框裡是 iframe；正式站的安全標頭不允許被嵌入，所以這一頁只能包開發伺服器，不會跟著網站上線。
import { createServer } from 'node:http';

const PORT = Number(process.env.PHONE_FRAME_PORT ?? 5195);
const APP = process.env.PHONE_FRAME_APP ?? 'http://localhost:5180/';
// 寬×高是瀏覽器扣掉自己上下列之後看得到的範圍。
const SIZES = [
  { id: 'iphone', label: 'iPhone（390×664）', width: 390, height: 664 },
  { id: 'small', label: '小螢幕（360×640）', width: 360, height: 640 },
  { id: 'large', label: '大螢幕（430×740）', width: 430, height: 740 },
];

const page = `<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>手機預覽</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; min-height: 100dvh; display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 16px;
    background: #e7e8ec; color: #2b3350; font: 14px/1.5 -apple-system, "PingFang TC", "Noto Sans TC", sans-serif; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px; }
  button { min-height: 36px; padding: 0 14px; border-radius: 999px; border: 1px solid #c9ccd6; background: #fff; color: inherit; font: inherit; cursor: pointer; }
  button[aria-pressed="true"] { background: #7b8fc0; border-color: #7b8fc0; color: #17203a; font-weight: 700; }
  .phone { padding: 12px 10px; border-radius: 40px; background: #1d2233; box-shadow: 0 18px 40px rgb(0 0 0 / 0.25); }
  iframe { display: block; border: 0; border-radius: 28px; background: #fff; }
  p { margin: 0; color: #5b6276; text-align: center; }
</style>
</head>
<body>
<div class="bar" role="group" aria-label="螢幕大小">
  ${SIZES.map(({ id, label }, index) => `<button type="button" data-size="${id}" aria-pressed="${index === 0}">${label}</button>`).join('\n  ')}
  <button type="button" id="reload">重新整理</button>
  <button type="button" id="fresh" aria-pressed="false">當成第一次來</button>
</div>
<div class="phone"><iframe id="app" title="手機版畫面" src="${APP}" width="${SIZES[0]!.width}" height="${SIZES[0]!.height}"></iframe></div>
<p>外框裡是開發中的網站，可以直接點。這一頁只在開發時用，不會上線。</p>
<script>
  const sizes = ${JSON.stringify(SIZES)};
  const frame = document.getElementById('app');
  document.querySelectorAll('[data-size]').forEach((button) => button.addEventListener('click', () => {
    const size = sizes.find((item) => item.id === button.dataset.size);
    frame.width = size.width; frame.height = size.height;
    document.querySelectorAll('[data-size]').forEach((other) => other.setAttribute('aria-pressed', String(other === button)));
  }));
  // 窗格比手機矮或窄時整個外框等比縮小，不用捲就看得到底部分頁。
  const phone = document.querySelector('.phone');
  const fit = () => {
    const room = { width: innerWidth - 32, height: innerHeight - document.querySelector('.bar').offsetHeight - 76 };
    phone.style.zoom = String(Math.min(1, room.width / (Number(frame.width) + 20), room.height / (Number(frame.height) + 24)));
  };
  addEventListener('resize', fit);
  document.querySelectorAll('[data-size]').forEach((button) => button.addEventListener('click', fit));
  fit();
  document.getElementById('reload').addEventListener('click', () => { frame.src = frame.src; });
  // 「第一次來」：同一台開發伺服器換一個寫法的網址（[::1]）算不同的網站，瀏覽器會給它一份全新的資料，不動到 localhost 那份。
  // 再按一次回到平常那份。
  const freshButton = document.getElementById('fresh');
  freshButton.addEventListener('click', () => {
    const url = new URL(frame.src);
    const fresh = url.hostname === 'localhost';
    url.hostname = fresh ? '[::1]' : 'localhost';
    frame.src = url.href;
    freshButton.textContent = fresh ? '回到我平常的資料' : '當成第一次來';
    freshButton.setAttribute('aria-pressed', String(fresh));
  });
</script>
</body>
</html>`;

createServer((request, response) => {
  if (request.url !== '/' && request.url !== '/index.html') {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('只有首頁。');
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page);
}).listen(PORT, '127.0.0.1', () => {
  console.log(`手機預覽：http://localhost:${PORT}（外框裡開的是 ${APP}）`);
});
