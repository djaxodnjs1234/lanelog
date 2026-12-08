// 스토어 이미지 만들기: Chrome(헤드리스)으로 예시 기록 화면을 찍어 store/ 에 저장한다.
//   node scripts/store-images.mjs
// - store/screenshots/0N-*.png : 휴대전화 스크린샷 1080×1920 (360×640 화면 × 3배)
// - store/feature-graphic.png  : 그래픽 이미지 1024×500 (store/src/feature-graphic.html)
// Play는 투명(알파)이 없는 PNG를 받으므로 알파 채널을 빼고 저장한다.
// Chrome 경로가 다르면 CHROME=/path/to/chrome 으로 알려 준다.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync, deflateSync, crc32 } from 'node:zlib';

const ROOT = new URL('..', import.meta.url).pathname;
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 5199;
const APP = `http://127.0.0.1:${PORT}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- PNG: 알파 채널 빼기 (RGBA 8비트 → RGB 8비트) ----------
function dropAlpha(png) {
  const sig = png.subarray(0, 8);
  const chunks = [];
  for (let p = 8; p < png.length;) {
    const len = png.readUInt32BE(p), type = png.toString('latin1', p + 4, p + 8);
    chunks.push({ type, data: png.subarray(p + 8, p + 8 + len) });
    p += 12 + len;
  }
  const ihdr = chunks.find(c => c.type === 'IHDR').data;
  const w = ihdr.readUInt32BE(0), h = ihdr.readUInt32BE(4), depth = ihdr[8], color = ihdr[9];
  if (color === 2) return png; // 이미 RGB
  if (color !== 6 || depth !== 8 || ihdr[12] !== 0) throw new Error(`지원하지 않는 PNG 형식 (색 ${color}, 깊이 ${depth})`);
  const raw = inflateSync(Buffer.concat(chunks.filter(c => c.type === 'IDAT').map(c => c.data)));
  const bpp = 4, stride = w * bpp;
  const out = Buffer.alloc(h * (1 + w * 3));
  let prev = Buffer.alloc(stride), cur = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[x] = v & 255;
    }
    const o = y * (1 + w * 3);
    for (let x = 0; x < w; x++) cur.copy(out, o + 1 + x * 3, x * 4, x * 4 + 3);
    [prev, cur] = [cur, prev];
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr2 = Buffer.from(ihdr);
  ihdr2[9] = 2;
  return Buffer.concat([sig, chunk('IHDR', ihdr2), chunk('IDAT', deflateSync(out, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- Chrome DevTools 연결 ----------
async function launchChrome() {
  const profile = await mkdtemp(join(tmpdir(), 'lanelog-shots-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--hide-scrollbars', '--lang=ko-KR', '--force-color-profile=srgb', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const port = await new Promise((resolve, reject) => {
    let buf = '';
    proc.stderr.on('data', d => { buf += d; const m = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(buf); if (m) resolve(m[1]); });
    proc.on('exit', () => reject(new Error(`Chrome을 열지 못했어요: ${CHROME}`)));
  });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map(), waiters = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(m.error.message)); else res(m.result);
    } else if (m.method) {
      for (const w of waiters.splice(0)) if (w.method === m.method) w.res(m.params); else waiters.push(w);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const once = method => new Promise(res => waiters.push({ method, res }));
  const close = async () => { ws.close(); proc.kill(); await sleep(300); await rm(profile, { recursive: true, force: true }); };
  return { send, once, close };
}

const cdp = await launchChrome();
const server = spawn(process.execPath, [join(ROOT, 'scripts/serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
try {
  await sleep(500);
  const { send, once } = cdp;
  await send('Page.enable');
  await send('Runtime.enable');
  // 페이지 안에서 식을 실행하고 값을 돌려받는다 (Promise면 기다린다)
  const run = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${expr}\n→ ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
  };
  const go = async url => { const loaded = once('Page.loadEventFired'); await send('Page.navigate', { url }); await loaded; await sleep(400); };
  const shoot = async (file, { alpha = false } = {}) => {
    await sleep(500);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const png = Buffer.from(data, 'base64');
    await writeFile(file, alpha ? png : dropAlpha(png));
    console.log('저장:', file.replace(ROOT, ''));
  };

  // ---- 휴대전화 스크린샷 ----
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 3, mobile: true });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Seoul' });
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36', acceptLanguage: 'ko-KR' });
  const dir = join(ROOT, 'store/screenshots');
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });

  // 예시 기록으로 시작: '가입 전에 둘러보기' → 사용법 안내 건너뛰기. 예시 화면 띠·표시와 알림은 사진에서 뺀다.
  const freshDemo = async () => {
    await go(APP);
    await run(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-action="tour"]')) { clearInterval(t); r(); } }, 50); })`);
    await run(`window.confirm = () => true; document.querySelector('[data-action="tour"]').click()`);
    await run(`new Promise(r => { const t = setInterval(() => { const b = document.querySelector('[data-tour="skip"]'); if (b) { clearInterval(t); b.click(); r(); } }, 50); })`);
    await run(`document.head.insertAdjacentHTML('beforeend', '<style>.demo-banner, #snackbar, #sync-btn { display: none !important; }</style>')`);
    await sleep(300);
  };
  const click = sel => run(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const scrollToEl = (sel, offset = 64) => run(`window.scrollTo(0, document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().top + scrollY - ${offset})`);

  // 1. 홈
  await freshDemo();
  await shoot(join(dir, '01-home.png'));

  // 2. 기록하기 (평소 루틴 채우고 메모 한 줄)
  await click('#fab');
  await sleep(400);
  await click('[data-action="fill-routine"]');
  await run(`(() => { const m = document.querySelector('#f-memo'); m.value = '쉬지 않고 네 바퀴. 오른쪽 3스트로크 호흡이 편해졌어요.'; m.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await run(`document.querySelector('#sheet .sheet-body').scrollTop = 0`);
  await shoot(join(dir, '02-record.png'));

  // 3. 주간 복기 (이번 주: 그래프와 지난주 비교)
  await freshDemo();
  await click('.nav-item[data-tab="week"]');
  await sleep(300);
  await scrollToEl('.chart-card', 64);
  await shoot(join(dir, '03-week.png'));

  // 4. 지난주 돌아보기와 다음 주 집중 연습
  await click('[data-action="week-prev"]');
  await sleep(300);
  await scrollToEl('#review-form', 64);
  await shoot(join(dir, '04-review.png'));

  // 5. 달력에서 주 고르기
  await click('[data-action="week-today"]');
  await sleep(200);
  await click('[data-action="week-calendar"]');
  await sleep(400);
  await shoot(join(dir, '05-calendar.png'));

  // 6. 기록 목록과 검색
  await freshDemo();
  await click('.nav-item[data-tab="records"]');
  await shoot(join(dir, '06-records.png'));

  // ---- 그래픽 이미지 1024×500 ----
  await send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 500, deviceScaleFactor: 1, mobile: false });
  await go(pathToFileURL(join(ROOT, 'store/src/feature-graphic.html')).href);
  await run('document.fonts.ready.then(() => true)');
  await shoot(join(ROOT, 'store/feature-graphic.png'));
} finally {
  server.kill();
  await cdp.close();
}
