// 레인로그 화면 — 모바일(안드로이드) 우선
import * as S from './store.js';
import * as Cloud from './cloud.js';
import * as Share from './share.js';
import { createAuth, parseRedirect, linkErrorMessage, AuthError, AUTH_KEY, PROVIDERS } from './auth.js';
import { SUPABASE_URL, SUPABASE_KEY, KAKAO_CHANNEL_URL, SUPPORT_EMAIL, DEVELOPER, DEVELOPERS } from './config.js';

const APP_VERSION = '1.1.0';
const BUILD = '__BUILD__';
const isLocalhost = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const reviewPage = new URLSearchParams(location.search).get('review') === '1';
const landingPath = location.pathname + (reviewPage ? '?review=1' : '');
const storagePrefix = reviewPage ? 'review:' : '';

// Play 스토어 앱(TWA)으로 열면 첫 화면의 referrer가 android-app://<패키지 이름> 이다.
// 로그인하러 다른 사이트에 다녀오면 referrer가 바뀌므로, 이 탭이 열려 있는 동안은 기억해 둔다.
const inPlayApp = (() => {
  const fromApp = document.referrer.startsWith('android-app://');
  try {
    if (fromApp) sessionStorage.setItem('lanelog:twa', '1');
    return fromApp || sessionStorage.getItem('lanelog:twa') === '1';
  } catch { return fromApp; }
})();

// ---------- 저장 공간 (사생활 보호 모드처럼 막혀 있으면 메모리로 대체) ----------
let storageVolatile = false;
const storage = (() => {
  try {
    const ls = window.localStorage;
    ls.setItem('lanelog:probe', '1');
    ls.removeItem('lanelog:probe');
    return {
      getItem: key => ls.getItem(storagePrefix + key),
      setItem: (key, value) => ls.setItem(storagePrefix + key, value),
      removeItem: key => ls.removeItem(storagePrefix + key),
    };
  } catch {
    storageVolatile = true;
    const m = new Map();
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
  }
})();

// 예전 GitHub 동기화 설정(토큰 포함)은 더 이상 쓰지 않으므로 기기에서 지운다
for (const k of ['lanelog:sync', 'lanelog:last-sync']) storage.removeItem(k);
storage.removeItem('lanelog:chart'); // 예전 거리 그래프의 주별·월별 선택 (그래프를 요일별로 바꾸면서 뺐다)

// ---------- 서버 연결 (개발할 때만 이 기기 설정으로 바꿀 수 있다) ----------
const cloud = (() => {
  if (isLocalhost) {
    try {
      const dev = JSON.parse(storage.getItem('lanelog:dev-supabase') || 'null');
      if (dev?.url && dev?.key) return dev;
    } catch { /* 무시 */ }
  }
  return { url: SUPABASE_URL, key: SUPABASE_KEY };
})();
const auth = cloud.url && cloud.key ? createAuth({ url: cloud.url, key: cloud.key, storage }) : null;

// ---------- 상태 ----------
let session = auth?.load() || null;
let state = S.loadLocal(storage);
let mode = 'landing'; // 'landing'(로그인 전 소개 화면) | 'app'
let demoBackup = null; // 예시 화면을 보는 동안 원래 기록을 잠시 보관
let view = 'home';
let lastRenderedView = '';
let weekOffset = 0;
let search = '', filterStatus = '';
let sheet = null;
let sheetClosing = false;
let ignoreNextPop = null; // 조용히 걷어 내는 뒤로 가기 (popstate 한 번 무시)
let pendingRender = false;
let mainStale = false;
let cloudMeta = null;
let syncState = { status: 'idle', message: '', lastSyncedAt: 0 };
let claimedCount = 0;
let installPrompt = null;
let currentDay = S.today();
let tour = null;
let swUpdate = null;            // 받아 두고 아직 바꾸지 않은 새 버전 (registerServiceWorker)
let applyUpdate = () => {};

// ---------- 유틸 ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = n => Number(n || 0).toLocaleString('ko-KR');
const dist = m => (m >= 10000 ? `${(m / 1000).toFixed(1).replace(/\.0$/, '')}km` : `${num(m)}m`);
const toInt = v => Math.max(0, Math.round(Number(v) || 0));
const text = v => String(v ?? '').trim();
// 바퀴 수는 설정의 '한 바퀴 기준'(50m 또는 25m)으로 센다
const lapLength = () => state.settings.lap;
const totals = list => S.totals(list, lapLength());
// 홈 인사와 설정의 이름: 직접 고친 이름이 없으면 로그인한 계정 이름
const accountName = () => (session && !demoBackup ? session.user.name || '' : '');
const displayName = () => state.settings.name || accountName();
const routineTotal = () => S.STROKE_KEYS.reduce((a, k) => a + state.settings.routine[k], 0);
const isStandalone = () => inPlayApp || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isTypingInMain = () => {
  const a = document.activeElement;
  return !!(a && $('#main')?.contains(a) && a.matches('input, textarea, select'));
};

const ICONS = {
  home: 'M3.5 10.5 12 4l8.5 6.5M6 9.5V20h4.5v-5.5h3V20H18V9.5',
  book: 'M4 3h13a3 3 0 0 1 3 3v15H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3M7 3v18M11 8h5M11 12h5',
  calendar: 'M8 2v4M16 2v4M3 9h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M8 13h2M14 13h2M8 17h2',
  settings: 'M4 6h3M11 6h9M7 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M4 12h9M17 12h3M13 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M4 18h2M10 18h10M6 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  target: 'M20 11a8 8 0 1 1-7-7M16 2v6h6M16 8l-5 5M14 12a3 3 0 1 1-3-3',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  chevron: 'm9 5 7 7-7 7',
  left: 'm15 5-7 7 7 7',
  clock: 'M12 7.5V12l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  wave: 'M2 9q2.5-3 5 0t5 0 5 0 5 0M2 15q2.5-3 5 0t5 0 5 0 5 0',
  repeat: 'M4 10a5 5 0 0 1 5-5h10M16 2l3 3-3 3M20 14a5 5 0 0 1-5 5H5M8 16l-3 3 3 3',
  download: 'M12 3v12M7 10l5 5 5-5M4 16v5h16v-5',
  upload: 'M12 16V3M7 8l5-5 5 5M4 16v5h16v-5',
  close: 'M6 6l12 12M18 6 6 18',
  search: 'M21 21l-4.5-4.5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
  check: 'm5 12.5 4.5 4.5L19 7',
  edit: 'M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17zM14.5 7.5l3 3',
  info: 'M12 11v6M12 7.5h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  flag: 'M5 22V3q5-3 9 0t7 0v10q-4 3-8 0t-8 0',
  note: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h3',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  phone: 'M8 2.5h8a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM11 18.5h2',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5a7.5 7.5 0 0 1 15 0',
  cloud: 'M7 19h10.5a4.5 4.5 0 0 0 .6-8.96A6.5 6.5 0 0 0 5.6 10.1 4.5 4.5 0 0 0 7 19z',
  cloudOk: 'M7 19h10.5a4.5 4.5 0 0 0 .6-8.96A6.5 6.5 0 0 0 5.6 10.1 4.5 4.5 0 0 0 7 19zM9.5 14.2l2 2 3.6-3.7',
  cloudOff: 'M3 3l18 18M9 6.3A6.5 6.5 0 0 1 18.1 10a4.5 4.5 0 0 1 2.4 7.6M16.5 19H7a4.5 4.5 0 0 1-1.4-8.9 6.5 6.5 0 0 1 .5-1.6',
  cloudAlert: 'M7 19h10.5a4.5 4.5 0 0 0 .6-8.96A6.5 6.5 0 0 0 5.6 10.1 4.5 4.5 0 0 0 7 19zM12 11v3.5M12 16.8h.01',
  sync: 'M20 12a8 8 0 0 0-14.3-4.9M4 4v4h4M4 12a8 8 0 0 0 14.3 4.9M20 20v-4h-4',
  play: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM10 8.5v7l5.5-3.5z',
  logout: 'M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10',
  shield: 'M12 3l8 3v6c0 4.6-3.4 8.4-8 9-4.6-.6-8-4.4-8-9V6zM9 12l2.2 2.2L15.5 10',
  up: 'M7 17 17 7M9 7h8v8',
  down: 'M7 7l10 10M17 9v8H9',
  chat: 'M12 4c4.97 0 9 3.13 9 7s-4.03 7-9 7c-.8 0-1.57-.08-2.3-.23L5 20l1-3.6C4.15 15.1 3 13.17 3 11c0-3.87 4.03-7 9-7z',
  mail: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM3.5 6.5 12 13l8.5-6.5',
  share: 'M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4',
};
const icon = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name] || ICONS.wave}"/></svg>`;
const BRAND_MARK = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M4 12.5q3-3.5 6 0t6 0 6 0 6 0M4 20.5q3-3.5 6 0t6 0 6 0 6 0"/></svg>';

// ---------- 문의하기 (카카오톡 채널 1:1 채팅, 이메일). config.js에서 비워 두면 그 버튼은 숨긴다 ----------
const supportMailto = () => {
  const q = new URLSearchParams({ subject: '[레인로그] 문의', body: `\n\n\n---\n레인로그 ${APP_VERSION}${BUILD.startsWith('__') ? '' : ` · ${BUILD}`}${inPlayApp ? ' · Play 앱' : ''}` });
  return `mailto:${SUPPORT_EMAIL}?${q.toString().replace(/\+/g, '%20')}`;
};
const supportLinks = () => [
  KAKAO_CHANNEL_URL && { href: KAKAO_CHANNEL_URL, icon: 'chat', label: '카카오톡으로 문의', short: '카카오톡 문의', sub: `${DEVELOPER} 채널 1:1 채팅` },
  SUPPORT_EMAIL && { href: supportMailto(), icon: 'mail', label: '이메일로 문의', short: '이메일 문의', sub: SUPPORT_EMAIL },
].filter(Boolean);

// 저장 값은 그대로 두고 화면에서만 짧게 부른다 (통증·불편함을 적은 기록 = '통증')
const STATUS_LABEL = { '확인 필요': '통증' };
const statusLabel = status => STATUS_LABEL[status] || status;
const pill = status => `<span class="pill ${S.STATUS_TONE[status] || 'gray'}">${esc(statusLabel(status))}</span>`;
const chipRadio = (name, value, label, checked) =>
  `<label class="chip-opt"><input type="radio" name="${name}" value="${esc(value)}"${checked ? ' checked' : ''}><span>${esc(label)}</span></label>`;
const chipCheck = (name, value, label, checked) =>
  `<label class="chip-opt"><input type="checkbox" name="${name}" value="${esc(value)}"${checked ? ' checked' : ''}><span>${esc(label)}</span></label>`;

/**
 * 지난주와 비교한 한 줄. 늘면 초록, 줄면 주황.
 * 아직 진행 중인 주(이번 주·다음 주)는 '지난주만큼 하려면 N 더'로 다음 기록을 권한다.
 */
function compareLine(cur, prev, unit, { ongoing = false } = {}) {
  const d = Math.round((cur - prev) * 10) / 10;
  if (d > 0) return `<span class="delta-line up">${icon('up')}지난주보다 <b>+${num(d)}${unit}</b></span>`;
  if (d === 0) return '<span class="delta-line even">지난주와 <b>같아요</b></span>';
  if (ongoing) return `<span class="delta-line down">지난주만큼 하려면 <b>${num(-d)}${unit}</b> 더</span>`;
  return `<span class="delta-line down">${icon('down')}지난주보다 <b>−${num(-d)}${unit}</b></span>`;
}

/** 지난주만큼 채운 정도 (넘치면 가득) */
const compareMeter = (cur, prev) => `<span class="meter ${cur >= prev ? 'up' : 'down'}" aria-hidden="true"><i style="width:${prev ? Math.min(100, Math.round((cur / prev) * 100)) : 100}%"></i></span>`;

function relTime(ts) {
  const diff = (Date.now() - ts) / 1000;
  if (diff < 60) return '방금 전';
  if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function newSessionFor(date) {
  const s = S.newSession(date);
  if (date > S.today()) s.status = '연습 예정';
  return s;
}

const symptomsAllowed = () => !!demoBackup || state.consent.health;
const isWide = () => matchMedia('(min-width: 900px)').matches;
const frame = () => new Promise(r => requestAnimationFrame(() => r()));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const initial = name => [...(name || '레')][0].toUpperCase();

const KAKAO_SYMBOL = '<svg class="login-logo" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 3.3c-5.4 0-9.8 3.4-9.8 7.6 0 2.7 1.8 5.1 4.5 6.4l-1 3.6c-.1.3.3.6.6.4l4.3-2.8c.5.1.9.1 1.4.1 5.4 0 9.8-3.4 9.8-7.6S17.4 3.3 12 3.3z"/></svg>';
const GOOGLE_G = '<svg class="login-logo" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';

const LOGIN_BUTTON = {
  kakao: `<button type="button" class="btn lg block login kakao" data-login="kakao">${KAKAO_SYMBOL}<span>카카오로 시작하기</span></button>`,
  google: `<button type="button" class="btn lg block login google" data-login="google">${GOOGLE_G}<span>Google로 시작하기</span></button>`,
};

function loginButtons({ note = true } = {}) {
  const shown = Object.keys(PROVIDERS).filter(p => !enabledProviders || enabledProviders.includes(p));
  if (!shown.length) return '<p class="hint center">로그인을 준비하고 있어요. 조금만 기다려 주세요.</p>';
  return shown.map(p => LOGIN_BUTTON[p]).join('\n')
    + (note ? '<p class="hint center">처음이면 바로 가입돼요. 비밀번호는 만들지 않아요.</p>' : '');
}

// ---------- 쓸 수 있는 로그인 방식: 서버에서 켠 것만 버튼으로 보인다 ----------
const PROVIDERS_KEY = 'lanelog:providers';
let enabledProviders = (() => {
  try {
    const v = JSON.parse(storage.getItem(PROVIDERS_KEY) || 'null');
    return Array.isArray(v) ? v.filter(p => p in PROVIDERS) : null;
  } catch { return null; }
})();

async function refreshProviders() {
  if (!auth) return;
  try {
    const res = await fetch(`${cloud.url}/auth/v1/settings`, { headers: { apikey: cloud.key }, cache: 'no-store' });
    if (!res.ok) return;
    const ext = (await res.json())?.external || {};
    const list = Object.keys(PROVIDERS).filter(p => ext[p] === true);
    if (JSON.stringify(list) === JSON.stringify(enabledProviders)) return;
    enabledProviders = list;
    storage.setItem(PROVIDERS_KEY, JSON.stringify(list));
    for (const box of document.querySelectorAll('.login-buttons')) box.innerHTML = loginButtons({ note: !box.classList.contains('compact') });
  } catch { /* 인터넷이 안 되면 지난번 목록 그대로 */ }
}

// ---------- 저장 ----------

function commit(mutate, { render: rerender = true } = {}) {
  const next = structuredClone(state);
  mutate(next);
  state = S.normalizeState(next);
  if (!demoBackup) {
    try { S.saveLocal(state, storage); }
    catch { snack('이 기기에 저장하지 못했어요. 저장 공간을 확인해 주세요.'); }
    scheduleSync();
  }
  if (rerender) render();
}

// ---------- 화면 골격 ----------

const TABS = [
  ['home', 'home', '홈'],
  ['records', 'book', '기록'],
  ['week', 'calendar', '주간'],
  ['settings', 'settings', '설정'],
];
const TITLES = { home: '', records: '연습 기록', week: '주간 기록', settings: '설정' };

function renderShell() {
  $('#nav').innerHTML =
    `<a class="nav-brand" href="#/home" data-tab="home"><span class="brand-mark">${BRAND_MARK}</span>레인로그</a>` +
    TABS.map(([id, ic, label]) => `<a class="nav-item" href="#/${id}" data-tab="${id}"><span class="nav-icon">${icon(ic)}</span><span>${label}</span></a>`).join('') +
    `<button class="btn primary nav-cta" data-action="new">${icon('plus')}연습 기록하기</button>`;
  $('#fab').innerHTML = `${icon('plus')}<span>기록하기</span>`;
}

function parseView() {
  const m = /^#\/(\w+)/.exec(location.hash);
  return m && TABS.some(t => t[0] === m[1]) ? m[1] : 'home';
}

function render() {
  flushAutosave();
  pendingRender = false;
  mainStale = false;
  currentDay = S.today();
  document.body.dataset.mode = mode;
  if (mode === 'landing') { renderLanding(); return; }
  $('#landing').innerHTML = '';
  document.body.dataset.view = view;
  $('#title').innerHTML = view === 'home'
    ? `<span class="brand"><span class="brand-mark">${BRAND_MARK}</span>레인로그</span>`
    : esc(TITLES[view]);
  $$('[data-tab]').forEach(a => {
    const on = a.dataset.tab === view && a.classList.contains('nav-item');
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const main = $('#main');
  const body = { home: viewHome, records: viewRecords, week: viewWeek, settings: viewSettings }[view]();
  main.innerHTML = demoBanner() + body;
  main.classList.toggle('enter', lastRenderedView !== view);
  lastRenderedView = view;
  renderSyncButton();
  if ($('#identity-box')) loadIdentities();
}

/** 입력 중이거나 시트가 열려 있으면 다시 그리기를 미룬다. */
function softRender() {
  if (sheet || isTypingInMain() || tour) { pendingRender = true; return; }
  render();
}

function demoBanner() {
  if (!demoBackup) return '';
  return session
    ? `<div class="demo-banner">${icon('info')}<span class="grow">예시 화면이에요. 바꾼 내용은 저장되지 않아요.</span><button class="btn small" data-action="demo-exit">내 기록으로</button></div>`
    : `<div class="demo-banner">${icon('info')}<span class="grow">예시 기록으로 둘러보는 중이에요. 마음껏 눌러 보세요.</span><button class="btn small primary" data-action="login-sheet">시작하기</button><button class="icon-btn small" data-action="demo-exit" aria-label="둘러보기 끝내기">${icon('close')}</button></div>`;
}

// ---------- 소개 화면 (로그인 전) ----------

function renderLanding() {
  if (reviewPage) { renderReviewLogin(); return; }
  const local = state.sessions.length;
  $('#landing').innerHTML = `<div class="landing">
    <header class="landing-top"><span class="brand"><span class="brand-mark">${BRAND_MARK}</span>레인로그</span></header>
    <div class="landing-grid">
      <section class="hero">
        <h1>수영 끝나고 1분,<br>한 레인씩 쌓이는 기록</h1>
        <p class="hero-sub">거리와 물속에서 느낀 점을 남기면, 요일별·월별 그래프로 한눈에 보여 드려요.</p>
        <div class="login-buttons">${loginButtons()}</div>
        ${local ? `<div class="notice">${icon('phone')}<p>이 기기에 기록 <b>${local}개</b>가 있어요. 로그인하면 계정에 함께 저장돼요.</p></div>` : ''}
        <button type="button" class="btn tonal lg block tour-btn" data-action="tour">${icon('play')}가입 전에 둘러보기</button>
        <p class="hint center">예시 기록으로 사용법을 1분 만에 보여 드려요.</p>
      </section>
      <section class="preview" aria-hidden="true" inert>${previewHTML()}</section>
    </div>
    <section class="features" aria-label="레인로그로 할 수 있는 것">
      ${[
        ['clock', '수영 끝나고 1분 기록', '영법별 거리와 시간은 버튼으로, 평소 루틴은 한 번에 채워요. 오늘 어땠는지는 메모 한 줄이면 돼요.'],
        ['calendar', '요일별·월별 기록', '월요일부터 일요일까지 하루하루 거리를 그래프로 보고, 한 달 기록도 한눈에 모아 봐요. 예쁜 이미지로 인스타·카톡에 공유해요.'],
        ['cloud', '휴대폰과 PC 어디서나', '같은 계정으로 로그인하면 기록이 자동으로 맞춰져요. 수영장에서 인터넷이 안 돼도 기록돼요.'],
      ].map(([ic, t, d]) => `<div class="feature"><span class="soft-icon">${icon(ic)}</span><div><strong>${t}</strong><p>${d}</p></div></div>`).join('')}
    </section>
    <footer class="landing-foot">
      <a href="./terms.html">이용약관</a><span aria-hidden="true">·</span><a href="./privacy.html"><b>개인정보처리방침</b></a><span aria-hidden="true">·</span><a href="./delete-account.html">계정 삭제</a>
      <span aria-hidden="true">·</span><a href="?review=1">Google Play review</a>
      ${supportLinks().length ? `<span class="foot-break" aria-hidden="true"></span><span>문의</span>${supportLinks().map(l => `<a href="${esc(l.href)}"${l.icon === 'chat' ? ' target="_blank" rel="noopener"' : ''}>${l.short}</a>`).join('<span aria-hidden="true">·</span>')}` : ''}
      <p>레인로그 ${APP_VERSION} · made by ${DEVELOPER}<br>개발자 ${DEVELOPERS.join(' · ')}</p>
    </footer>
  </div>`;
}

function renderReviewLogin() {
  $('#landing').innerHTML = `<div class="landing">
    <header class="landing-top"><span class="brand"><span class="brand-mark">${BRAND_MARK}</span>레인로그</span></header>
    <section class="hero review-login" lang="en">
      <h1>Google Play review</h1>
      <form id="review-login" method="post">
        <label class="field"><span class="label">Review account email</span><input class="input" name="email" type="email" autocomplete="username" required></label>
        <label class="field"><span class="label">Review account password</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>
        <p class="form-error" id="review-login-error" role="alert"></p>
        <div class="field"><button class="btn primary lg block" type="submit">Sign in</button></div>
      </form>
      <div class="field"><a class="link" href="./">Back to LaneLog</a></div>
    </section>
  </div>`;
}

async function submitReviewLogin(form) {
  const button = form.querySelector('button');
  if (button.disabled) return;
  const error = $('#review-login-error', form);
  button.disabled = true;
  error.textContent = '';
  try {
    session = await auth.signInForReview(form.elements.email.value, form.elements.password.value);
  } catch (e) {
    error.textContent = e instanceof AuthError ? e.message : 'Sign-in failed. Please try again.';
    button.disabled = false;
    return;
  }
  enterSignedIn();
  render();
  runSync();
}

/** 소개 화면의 미리보기: 예시 기록으로 홈 화면 카드 두 개를 그린다 (이번 주, 최근 기록) */
function previewHTML() {
  const real = state;
  state = demoState();
  try {
    const ws = S.startOfWeek(S.today());
    const a = totals(S.sessionsInWeek(state, ws)), b = totals(S.sessionsInWeek(state, S.addDays(ws, -7)));
    return `<div class="preview-frame"><div class="preview-screen">${weekCard(ws, a, b)}${recentCard()}</div></div>`;
  } finally {
    state = real;
  }
}

function showSplash(message) {
  document.body.dataset.mode = 'landing';
  $('#landing').innerHTML = `<div class="splash"><span class="brand-mark big">${BRAND_MARK}</span><p>${esc(message)}</p></div>`;
}

function openLoginSheet() {
  openSheet('login', `<div class="sheet-wrap">
    <header class="sheet-bar"><button type="button" class="icon-btn" data-action="close-sheet" aria-label="닫기">${icon('close')}</button><h2>레인로그 시작하기</h2><span class="bar-spacer"></span></header>
    <div class="sheet-body">
      <p class="lead">카카오나 Google 계정으로 바로 시작해요. 기록이 계정에 저장돼서 휴대폰과 PC에서 함께 볼 수 있어요.</p>
      <div class="login-buttons">${loginButtons()}</div>
    </div></div>`);
}

async function login(provider, btn) {
  if (!auth) { snack('로그인을 준비하고 있어요. 조금만 기다려 주세요.'); return; }
  if (!navigator.onLine) { snack('인터넷에 연결된 상태에서 로그인해 주세요.'); return; }
  $$('[data-login]').forEach(b => { b.disabled = true; });
  btn.classList.add('busy');
  try {
    location.assign(await auth.loginUrl(provider, location.origin + location.pathname));
  } catch {
    $$('[data-login]').forEach(b => { b.disabled = false; });
    btn.classList.remove('busy');
    snack('로그인을 시작하지 못했어요. 다시 시도해 주세요.');
  }
}

// ---------- 홈 ----------

function viewHome() {
  const t = S.today(), ws = S.startOfWeek(t);
  const a = totals(S.sessionsInWeek(state, ws));
  const b = totals(S.sessionsInWeek(state, S.addDays(ws, -7)));
  const name = displayName();
  const out = [`<div class="greeting"><p>${S.longDate(t)}</p><h2>${name ? `${esc(name)}님, ` : ''}오늘도 한 레인씩</h2></div>`];
  if (installPrompt && !demoBackup && !isStandalone() && storage.getItem('lanelog:install-dismissed') !== '1') out.push(installCard());
  const draft = loadDraft();
  if (draft?.isNew) {
    out.push(`<button class="card draft-card" data-action="resume-draft">${icon('edit')}<span class="grow"><strong>작성 중인 기록이 있어요</strong><small>${S.longDate(draft.values.date)} · 이어서 쓰기</small></span>${icon('chevron')}</button>`);
  }
  if (!state.sessions.length) { out.push(welcomeCard()); return out.join(''); }
  out.push(todayCard(t), weekCard(ws, a, b), recentCard());
  return out.join('');
}

function installCard() {
  return `<section class="card install-card"><span class="soft-icon">${icon('phone')}</span><div class="grow"><strong>홈 화면에 설치하기</strong><small>앱처럼 바로 열고, 인터넷이 없어도 기록할 수 있어요.</small></div><button class="btn primary small" data-action="install">설치</button><button class="icon-btn" data-action="install-dismiss" aria-label="설치 안내 닫기">${icon('close')}</button></section>`;
}

function welcomeCard() {
  return `<section class="card welcome">
    <div class="welcome-art" aria-hidden="true">${poolArt()}</div>
    <h2>첫 기록을 남겨 볼까요?</h2>
    <p>수영을 마치고 거리와 시간만 적어도 충분해요.<br>메모는 생각날 때 더하면 돼요.</p>
    <button class="btn primary lg" data-action="new">${icon('plus')}첫 연습 기록하기</button>
    <button class="btn text" data-action="tour">${icon('play')}사용법 둘러보기</button>
  </section>`;
}

function todayCard(t) {
  const todays = state.sessions.filter(s => s.date === t);
  const done = todays.filter(S.isPerformed);
  const planned = todays.filter(s => !S.isPerformed(s));
  if (done.length) {
    const tt = totals(done);
    return `<section class="card today-card done"><span class="today-icon">${icon('check')}</span><div class="grow"><strong>오늘 ${dist(tt.distance)} 수영했어요</strong><small>${tt.minutes ? `${num(tt.minutes)}분 · ` : ''}${done.length > 1 ? `${done.length}번 기록` : '수고했어요!'}</small></div><button class="btn tonal small" data-detail="${esc(done[0].id)}">보기</button></section>`;
  }
  const r = routineTotal();
  const main = planned.length
    ? `<button class="btn primary" data-action="complete-plan" data-id="${esc(planned[0].id)}">${icon('check')}예정한 연습 완료하기</button>`
    : `<button class="btn primary" data-action="new">${icon('plus')}오늘 기록하기</button>`;
  return `<section class="card today-card"><div><strong>오늘 수영했나요?</strong><small>${planned.length ? '오늘 예정한 연습이 있어요. 다녀와서 완료로 바꿔 주세요.' : '수영 직후 1분이면 충분해요.'}</small></div><div class="btn-row">${main}${r ? `<button class="btn tonal" data-action="new-routine">${icon('repeat')}평소 루틴 ${dist(r)}</button>` : ''}</div></section>`;
}

function weekCard(ws, a, b) {
  return `<a class="card week-card" href="#/week" data-tab="week" data-offset="0">
    <div class="card-head"><span class="eyebrow">이번 주 · ${S.shortDate(ws)}–${S.shortDate(S.addDays(ws, 6))}</span><span class="text-link">주간 기록${icon('chevron')}</span></div>
    <div class="hero-number"><b>${num(a.distance)}</b><small>m</small></div>
    <div class="delta">${b.count ? compareLine(a.distance, b.distance, 'm', { ongoing: true }) : '지난주 기록 없음'}</div>
    <div class="mini-stats"><span><b>${a.count}</b>회 연습</span><span><b>${num(a.minutes)}</b>분</span><span><b>${num(a.laps)}</b>바퀴</span></div>
    ${dayBars(ws)}
  </a>`;
}

function stackBar(t, max) {
  if (!t.distance) return '';
  const segs = S.STROKES.filter(s => t[s.key]).map(s => `<span class="seg ${s.key}" style="flex:${t[s.key]}"></span>`).join('');
  return `<span class="bar" style="height:${Math.max(8, (t.distance / max) * 100).toFixed(1)}%">${segs}</span>`;
}

function dayBars(ws) {
  const t = S.today();
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = S.addDays(ws, i), list = state.sessions.filter(s => s.date === d);
    return { d, i, tot: totals(list), planned: list.some(s => !S.isPerformed(s)) };
  });
  const max = Math.max(250, ...days.map(x => x.tot.distance));
  return `<div class="bars days" role="img" aria-label="요일별 거리">${days.map(x => `<div class="bar-col${x.d === t ? ' is-today' : ''}"><div class="bar-track">${stackBar(x.tot, max)}${x.planned && !x.tot.distance ? '<i class="plan-dot"></i>' : ''}</div><span class="bar-label">${S.WEEKDAY_NAMES[x.i]}</span></div>`).join('')}</div>`;
}

const strokeSummary = s => S.STROKES.filter(x => s.strokes[x.key]).map(x => `${x.name} ${num(s.strokes[x.key])}m`).join(' · ');

// 상태는 날짜(연습 예정)와 통증 기록(확인 필요, 화면에는 '통증')으로만 정해진다. 예전 버전의 '복습 필요'·'진행 중'은 표시하지 않는다.
const AUTO_PILLS = ['연습 예정', '확인 필요'];
function recordRow(s) {
  const title = s.tags.length ? s.tags.join(' · ') : strokeSummary(s) || '수영 연습';
  const snippet = s.memo || s.difficulty || s.reflection || (s.tags.length ? strokeSummary(s) : '') || (s.minutes ? `${s.minutes}분 연습` : '');
  return `<button class="record" data-detail="${esc(s.id)}">
    <span class="record-date${s.date === S.today() ? ' is-today' : ''}"><small>${Number(s.date.slice(5, 7))}월</small><b>${Number(s.date.slice(8))}</b><small>${S.WEEKDAY_NAMES[S.weekday(s.date)]}</small></span>
    <span class="record-body"><span class="record-title">${esc(title)}</span>${snippet ? `<span class="record-snippet">${esc(snippet)}</span>` : ''}</span>
    <span class="record-side"><b>${num(s.total)}<small>m</small></b>${AUTO_PILLS.includes(s.status) ? pill(s.status) : ''}</span>
  </button>`;
}

function recentCard() {
  return `<section class="card list-card"><div class="card-head"><h3>${icon('book')}최근 기록</h3><a class="text-link" href="#/records" data-tab="records">전체 ${state.sessions.length}개${icon('chevron')}</a></div><div class="record-list">${state.sessions.slice(0, 3).map(recordRow).join('')}</div></section>`;
}

function poolArt() {
  return `<svg viewBox="0 0 360 140" preserveAspectRatio="xMidYMid slice">
    <defs><linearGradient id="pool-water" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style="stop-color:var(--water-1)"/><stop offset="1" style="stop-color:var(--water-2)"/></linearGradient></defs>
    <rect width="360" height="140" fill="url(#pool-water)"/>
    <g style="stroke:var(--water-line)" stroke-width="3" stroke-dasharray="2 8" stroke-linecap="round" fill="none"><path d="M0 35h360M0 70h360M0 105h360"/></g>
    <g style="stroke:var(--water-wave)" stroke-width="2.5" fill="none" stroke-linecap="round" opacity=".9"><path d="M40 54q10-8 20 0t20 0 20 0"/><path d="M230 88q10-8 20 0t20 0 20 0 20 0"/><path d="M150 122q8-6 16 0t16 0"/></g>
    <g transform="translate(176 66)"><ellipse rx="26" ry="9" style="fill:var(--water-swimmer)" opacity=".18"/><circle cx="18" cy="-2" r="7" style="fill:var(--water-swimmer)"/><path d="M-26 0q8-6 16 0t16 0" style="stroke:var(--water-swimmer)" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M10 -6l-14-10" style="stroke:var(--water-swimmer)" stroke-width="4" stroke-linecap="round"/></g>
  </svg>`;
}

// ---------- 기록 ----------

function viewRecords() {
  if (!state.sessions.length) {
    return `<div class="empty card">${icon('book')}<strong>아직 남긴 기록이 없어요</strong><p>오늘 물속에서 느낀 점부터 가볍게 남겨 보세요.</p><button class="btn primary" data-action="new">${icon('plus')}첫 연습 기록하기</button></div>`;
  }
  return `<div class="records-top">
      <div class="search-field">${icon('search')}<input id="search" type="search" enterkeyhint="search" autocomplete="off" placeholder="메모 검색" value="${esc(search)}" aria-label="기록 검색"></div>
      <div class="chip-scroll" role="toolbar" aria-label="기록 필터">
        ${['', '연습 예정', '확인 필요'].map(st => `<button class="chip${filterStatus === st ? ' on' : ''}" data-filter-status="${st}" aria-pressed="${filterStatus === st}">${st ? statusLabel(st) : '전체'}</button>`).join('')}
      </div>
    </div>
    <div id="records-results">${recordsResults()}</div>`;
}

function recordsResults() {
  const q = search.trim().toLowerCase();
  const list = state.sessions.filter(s =>
    (!filterStatus || s.status === filterStatus) &&
    (!q || [s.difficulty, s.memo, s.breath, s.kick, s.reflection, s.symptoms, s.tags.join(' '), s.date].join(' ').toLowerCase().includes(q)));
  if (!list.length) {
    return `<div class="empty">${icon('search')}<p>조건에 맞는 기록이 없어요.</p><button class="btn tonal small" data-action="clear-filter">필터 지우기</button></div>`;
  }
  const t = totals(list);
  const filtered = q || filterStatus;
  const groups = new Map();
  for (const s of list) {
    const k = s.date.slice(0, 7);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }
  return `<p class="result-summary">${filtered ? `${list.length}개 찾음` : `전체 ${list.length}개`} · 누적 ${dist(t.distance)} · ${num(t.minutes)}분</p>` +
    [...groups].map(([month, items]) => {
      const mt = totals(items);
      return `<section class="month"><h3 class="month-head"><span>${month.slice(0, 4)}년 ${Number(month.slice(5))}월</span><small>${mt.count}회 · ${dist(mt.distance)}</small></h3><div class="card flush record-list">${items.map(recordRow).join('')}</div></section>`;
    }).join('');
}

function setFilterChips() {
  $$('[data-filter-status]').forEach(b => { const on = b.dataset.filterStatus === filterStatus; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  const r = $('#records-results');
  if (r) r.innerHTML = recordsResults();
}

// ---------- 주간 ----------

const currentWeekStart = () => S.addDays(S.startOfWeek(S.today()), weekOffset * 7);
function weekName(offset) {
  if (offset === 0) return '이번 주';
  if (offset === -1) return '지난주';
  if (offset === 1) return '다음 주';
  return offset < 0 ? `${-offset}주 전` : `${offset}주 뒤`;
}

function viewWeek() {
  const ws = currentWeekStart(), we = S.addDays(ws, 6);
  const list = S.sessionsInWeek(state, ws);
  const a = totals(list), b = totals(S.sessionsInWeek(state, S.addDays(ws, -7)));
  const rel = weekName(weekOffset);
  const m = monthOfWeek(ws);
  const ongoing = weekOffset >= 0;
  const stat = (label, key, unit) => `<div class="stat"><span class="stat-label">${label}</span><span class="stat-value"><b>${num(a[key])}</b><small>${unit}</small></span>${b.count
    ? `${compareMeter(a[key], b[key])}<span class="stat-delta">${compareLine(a[key], b[key], unit, { ongoing })}</span>`
    : '<span class="stat-delta">지난주 기록 없음</span>'}</div>`;
  return `
    <div class="week-switch">
      <button class="icon-btn" data-action="week-prev" aria-label="이전 주">${icon('left')}</button>
      <button type="button" class="week-label" data-action="week-calendar" aria-label="달력에서 주 고르기, 지금 ${S.shortDate(ws)}부터 ${S.shortDate(we)}"><strong>${S.shortDate(ws)} – ${S.shortDate(we)}${icon('calendar')}</strong><small>${ws.slice(0, 4)}년 · ${rel}</small></button>
      <button class="icon-btn" data-action="week-next" aria-label="다음 주">${icon('chevron')}</button>
    </div>
    ${weekOffset !== 0 ? `<button class="btn text small back-today" data-action="week-today">${icon('calendar')}이번 주로 돌아가기</button>` : ''}
    ${weekChart(ws, a)}
    <button type="button" class="btn tonal block month-btn" data-action="month-records" data-month="${m}">${icon('calendar')}${monthLabel(m)} 기록 한눈에 보기</button>
    <section class="card stats-grid">${stat('거리', 'distance', 'm')}${stat('연습', 'count', '회')}${stat('시간', 'minutes', '분')}${stat(`바퀴 · ${lapLength()}m`, 'laps', '바퀴')}</section>
    ${list.length ? `<section class="card list-card"><div class="card-head"><h3>${icon('book')}${rel} 기록</h3></div><div class="record-list">${list.map(recordRow).join('')}</div></section>` : ''}
    ${strokeCard(a)}`;
}

/** 날짜 하나의 기록 합계 (완료한 연습만 거리로 센다) */
function dayInfo(d) {
  const list = state.sessions.filter(s => s.date === d);
  return { date: d, t: totals(list), planned: list.some(s => !S.isPerformed(s)) };
}

/** 주간: 월요일부터 일요일까지 요일별 거리. 막대를 누르면 그날 기록을 보거나 새로 남긴다 */
function weekChart(ws, a) {
  const t = S.today();
  const days = Array.from({ length: 7 }, (_, i) => dayInfo(S.addDays(ws, i)));
  const max = Math.max(250, ...days.map(x => x.t.distance));
  return `<section class="card chart-card week-chart"><div class="card-head"><h3>${icon('wave')}요일별 거리</h3>
      <button type="button" class="btn tonal small" data-action="share-week"${a.count ? '' : ' disabled'}>${icon('share')}공유</button></div>
    <div class="bars week-bars">${days.map((x, i) => `<button type="button" class="bar-col${x.date === t ? ' is-today' : ''}" data-day="${x.date}" style="--i:${i}" aria-label="${S.longDate(x.date)}, ${x.t.distance ? `${num(x.t.distance)}m` : x.planned ? '연습 예정' : '기록 없음, 새 기록'}">
      <span class="bar-value">${x.t.distance ? num(x.t.distance) : x.planned ? '예정' : ''}</span>
      <span class="bar-track">${stackBar(x.t, max)}${x.planned && !x.t.distance ? '<i class="plan-dot"></i>' : ''}</span>
      <span class="bar-label">${S.WEEKDAY_NAMES[i]}</span><span class="bar-date">${Number(x.date.slice(8))}</span></button>`).join('')}</div>
    ${a.distance ? `<ul class="legend compact">${S.STROKES.filter(s => a[s.key]).map(s => `<li><i class="dot ${s.key}"></i>${s.name}</li>`).join('')}</ul>` : '<p class="hint chart-hint">요일을 누르면 그날 기록을 남길 수 있어요.</p>'}
  </section>`;
}

function strokeCard(a) {
  if (!a.distance) return '';
  return `<section class="card"><div class="card-head"><h3>${icon('wave')}영법별 거리</h3></div>
    <div class="hbar">${S.STROKES.filter(s => a[s.key]).map(s => `<span class="seg ${s.key}" style="flex:${a[s.key]}"></span>`).join('')}</div>
    <ul class="legend">${S.STROKES.map(s => `<li><i class="dot ${s.key}"></i>${s.name}<b>${num(a[s.key])}m</b><small>${Math.round((a[s.key] / a.distance) * 100)}%</small></li>`).join('')}</ul>
  </section>`;
}

// ---------- 월별 기록과 달력 ----------
// 한 주는 월요일부터 일요일까지. 두 달에 걸친 주는 목요일이 있는 달로 센다 (ISO 주와 같은 기준).
const monthOfWeek = ws => S.addDays(ws, 3).slice(0, 7);
const addMonths = (m, n) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
const monthLabel = m => `${Number(m.slice(5, 7))}월`;
const monthTotals = m => totals(state.sessions.filter(s => s.date.startsWith(m)));
const durText = Share.durText;
const weekOffsetOf = w => Math.round((Date.parse(`${w}T12:00:00Z`) - Date.parse(`${S.startOfWeek(S.today())}T12:00:00Z`)) / (7 * 864e5));

/** 그 달 1일부터 말일까지 날짜별 합계 */
function monthDays(m) {
  const last = Number(S.addDays(`${addMonths(m, 1)}-01`, -1).slice(8));
  return Array.from({ length: last }, (_, i) => dayInfo(`${m}-${String(i + 1).padStart(2, '0')}`));
}

const monthShareButton = m => `<button type="button" class="btn primary block lg" id="month-share" data-action="share-month" data-month="${m}"${monthTotals(m).count ? '' : ' disabled'}>${icon('share')}이미지로 공유하기</button>`;

function openMonth(m) {
  openSheet('month', `<div class="sheet-wrap">
    <header class="sheet-bar"><button type="button" class="icon-btn" data-action="close-sheet" aria-label="닫기">${icon('close')}</button><h2>월별 기록</h2><span class="bar-spacer"></span></header>
    <div class="sheet-body" id="month-body">${monthBody(m)}</div>
    <footer class="sheet-footer">${monthShareButton(m)}</footer></div>`, { full: true });
}

/** 월별 기록 시트 안에서 다른 달로 넘긴다 (날짜 막대가 처음부터 다시 펼쳐진다) */
function showMonth(m) {
  const body = $('#month-body');
  if (!body) { openMonth(m); return; }
  body.innerHTML = monthBody(m);
  body.scrollTo(0, 0);
  $('#month-share').outerHTML = monthShareButton(m);
}

/** 한 달 기록: 합계와 1일부터 말일까지 날짜별 거리 막대. 막대는 위에서부터 차례로 펼쳐진다 */
function monthBody(m) {
  const t = S.today(), thisMonth = t.slice(0, 7);
  const days = monthDays(m), mt = monthTotals(m);
  const swum = days.filter(x => x.t.count).length;
  const max = Math.max(250, ...days.map(x => x.t.distance));
  const head = `<div class="cal-head month-nav"><button type="button" class="icon-btn" data-action="month-nav" data-month="${addMonths(m, -1)}" aria-label="이전 달">${icon('left')}</button>
      <strong>${m.slice(0, 4)}년 ${monthLabel(m)}</strong>
      <button type="button" class="icon-btn" data-action="month-nav" data-month="${addMonths(m, 1)}" aria-label="다음 달">${icon('chevron')}</button></div>
    ${m !== thisMonth ? `<button type="button" class="btn text small month-today" data-action="month-nav" data-month="${thisMonth}">${icon('calendar')}이번 달 보기</button>` : ''}`;
  if (!mt.count && !days.some(x => x.planned)) return `${head}<div class="empty">${icon('calendar')}<p>${monthLabel(m)}에는 아직 기록이 없어요.</p></div>`;
  const rows = days.map((x, i) => {
    const wd = S.weekday(x.date);
    const cls = ['mday', x.t.distance && 'has', x.date === t && 'is-today', x.date > t && 'future', wd === 0 && i && 'week-start', wd === 5 && 'sat', wd === 6 && 'sun'].filter(Boolean).join(' ');
    const bar = x.t.distance
      ? `<span class="mday-bar" style="width:${Math.max(3, (x.t.distance / max) * 100).toFixed(1)}%">${S.STROKES.filter(s => x.t[s.key]).map(s => `<span class="seg ${s.key}" style="flex:${x.t[s.key]}"></span>`).join('')}</span>`
      : x.planned ? '<span class="mday-plan">예정</span>' : '';
    return `<li class="${cls}" style="--i:${i}"><span class="mday-date"><b>${i + 1}</b><small>${S.WEEKDAY_NAMES[wd]}</small></span><span class="mday-track">${bar}</span><span class="mday-value">${x.t.distance ? dist(x.t.distance) : ''}</span></li>`;
  }).join('');
  return `${head}
    <div class="month-hero"><div class="hero-number"><b>${num(mt.distance)}</b><small>m</small></div>
      <div class="mini-stats"><span><b>${swum}</b>일 수영</span><span><b>${mt.count}</b>회</span>${mt.minutes ? `<span><b>${durText(mt.minutes)}</b></span>` : ''}<span><b>${num(mt.laps)}</b>바퀴</span></div></div>
    <ol class="month-days" aria-label="${monthLabel(m)} 날짜별 거리">${rows}</ol>
    ${mt.distance ? `<ul class="legend compact month-legend">${S.STROKES.filter(s => mt[s.key]).map(s => `<li><i class="dot ${s.key}"></i>${s.name} <b>${num(mt[s.key])}m</b></li>`).join('')}</ul>` : ''}`;
}

// ---------- 이미지로 공유 (인스타그램, 카카오톡, 블로그) ----------
// 기록을 그림으로 그려 미리 보여 주고, 휴대폰의 공유 창으로 보낸다. 공유 창이 없는 브라우저에서는 이미지를 저장한다.
let shareImage = null; // { blob, name, url }
const shareFile = () => new File([shareImage.blob], shareImage.name, { type: 'image/png' });

async function openShare(kind, key) {
  let blob;
  try {
    const canvas = kind === 'week'
      ? Share.weekCanvas({ start: key, days: Array.from({ length: 7 }, (_, i) => dayInfo(S.addDays(key, i))), total: totals(S.sessionsInWeek(state, key)) })
      : Share.monthCanvas({ month: key, days: monthDays(key), total: monthTotals(key) });
    blob = await Share.toBlob(canvas);
  } catch {
    snack('이미지를 만들지 못했어요. 다시 시도해 주세요.');
    return;
  }
  if (shareImage) URL.revokeObjectURL(shareImage.url);
  shareImage = { blob, name: kind === 'week' ? `lanelog-week-${key}.png` : `lanelog-month-${key}.png`, url: URL.createObjectURL(blob) };
  let canShare = false;
  try { canShare = !!navigator.canShare?.({ files: [shareFile()] }); } catch { /* 공유 창 없음 */ }
  const fromMonth = kind === 'month';
  const close = `<button type="button" class="icon-btn" data-action="close-sheet" aria-label="닫기">${icon('close')}</button>`;
  const what = kind === 'week' ? `${S.shortDate(key)}–${S.shortDate(S.addDays(key, 6))} 한 주` : `${key.slice(0, 4)}년 ${monthLabel(key)}`;
  openSheet('share', `<div class="sheet-wrap">
    <header class="sheet-bar">${fromMonth ? `<button type="button" class="icon-btn" data-action="month-records" data-month="${key}" aria-label="월별 기록으로 돌아가기">${icon('left')}</button>` : close}<h2>이미지로 공유</h2>${fromMonth ? close : '<span class="bar-spacer"></span>'}</header>
    <div class="sheet-body share-body">
      <img class="share-preview" src="${shareImage.url}" width="1080" height="1350" alt="${what} 수영 기록 이미지">
      <p class="hint center">${canShare ? '인스타그램, 카카오톡, 블로그 등 올릴 앱을 골라 주세요.' : '이미지를 저장한 뒤 인스타그램, 카카오톡, 블로그에 올려 주세요.'}</p>
    </div>
    <footer class="sheet-footer"><div class="btn-row">${canShare ? `<button type="button" class="btn primary lg" data-action="share-go">${icon('share')}공유하기</button>` : ''}<button type="button" class="btn ${canShare ? 'tonal' : 'primary'} lg" data-action="share-save">${icon('download')}이미지 저장</button></div></footer>
  </div>`);
}

async function shareNow() {
  if (!shareImage) return;
  try {
    await navigator.share({ files: [shareFile()] });
  } catch (e) {
    if (e?.name !== 'AbortError') saveShareImage('공유 창을 열지 못해서 이미지로 저장했어요.');
  }
}

function saveShareImage(message = '이미지를 저장했어요. 갤러리나 다운로드 폴더에서 찾을 수 있어요.') {
  if (!shareImage) return;
  const a = document.createElement('a');
  a.href = shareImage.url;
  a.download = shareImage.name;
  document.body.append(a);
  a.click();
  a.remove();
  snack(message);
}

function openCalendar(month) {
  openSheet('calendar', `<div class="sheet-wrap">
    <header class="sheet-bar"><button type="button" class="icon-btn" data-action="close-sheet" aria-label="닫기">${icon('close')}</button><h2>주 고르기</h2><span class="bar-spacer"></span></header>
    <div class="sheet-body" id="cal-body">${calendarBody(month)}</div></div>`);
}

function calendarBody(m) {
  const ws = currentWeekStart(), t = S.today(), thisMonth = t.slice(0, 7);
  const last = S.addDays(`${addMonths(m, 1)}-01`, -1);
  const mt = monthTotals(m);
  const rows = [];
  for (let w = S.startOfWeek(`${m}-01`); w <= last; w = S.addDays(w, 7)) {
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = S.addDays(w, i), ss = state.sessions.filter(s => s.date === d);
      const mark = ss.some(S.isPerformed) ? ' done' : ss.length ? ' plan' : '';
      return `<span class="cal-day${d.slice(0, 7) !== m ? ' out' : ''}${d === t ? ' today' : ''}"><b>${Number(d.slice(8))}</b><i class="cal-dot${mark}"></i></span>`;
    }).join('');
    const wt = totals(S.sessionsInWeek(state, w));
    rows.push(`<button type="button" class="cal-week${w === ws ? ' on' : ''}" data-action="pick-week" data-week="${w}" aria-label="${S.shortDate(w)}부터 ${S.shortDate(S.addDays(w, 6))}까지${wt.distance ? `, ${num(wt.distance)}m` : ''}">${days}<span class="cal-total">${wt.distance ? dist(wt.distance) : ''}</span></button>`);
  }
  return `<div class="cal-head"><button type="button" class="icon-btn" data-action="cal-month" data-month="${addMonths(m, -1)}" aria-label="이전 달">${icon('left')}</button>
      <strong>${m.slice(0, 4)}년 ${monthLabel(m)}</strong>
      <button type="button" class="icon-btn" data-action="cal-month" data-month="${addMonths(m, 1)}" aria-label="다음 달">${icon('chevron')}</button></div>
    <p class="cal-sum">${mt.count ? `${monthLabel(m)} 합계 <b>${dist(mt.distance)}</b> · ${num(mt.count)}회 · ${durText(mt.minutes)}` : `${monthLabel(m)}에는 아직 기록이 없어요.`}</p>
    <div class="cal-dow" aria-hidden="true">${S.WEEKDAY_NAMES.map(d => `<span>${d}</span>`).join('')}<span>합계</span></div>
    <div class="cal-rows">${rows.join('')}</div>
    <p class="hint center">주를 누르면 그 주로 이동해요.${m !== thisMonth ? ` <button type="button" class="btn text small" data-action="cal-month" data-month="${thisMonth}">이번 달 보기</button>` : ''}</p>`;
}

async function pickWeek(w) {
  if (sheet) await dropSheet();
  weekOffset = weekOffsetOf(w);
  if (view === 'week') { render(); window.scrollTo(0, 0); } else goTab('week');
}

// ---------- 설정 ----------

function stepperRow(name, label, value, step, unit, idPrefix = 'f') {
  const id = `${idPrefix}-${name}`;
  return `<div class="stepper-row"><label for="${id}">${label}</label><div class="stepper">
    <button type="button" class="step-btn" data-step="${name}" data-delta="${-step}" aria-label="${label} ${step}${unit} 줄이기">${icon('minus')}</button>
    <span class="step-input"><input id="${id}" name="${name}" type="number" inputmode="numeric" min="0" step="1" value="${value || ''}" placeholder="0"><span>${unit}</span></span>
    <button type="button" class="step-btn" data-step="${name}" data-delta="${step}" aria-label="${label} ${step}${unit} 늘리기">${icon('plus')}</button>
  </div></div>`;
}

function viewSettings() {
  const st = state.settings, rt = st.routine;
  const top = demoBackup ? (session ? '' : loginCtaCard()) : accountCard();
  return `${top}
    <form id="settings-form" class="card form-card" autocomplete="off">
      <div class="card-head"><h3>${icon('user')}내 정보</h3><span class="save-hint" aria-live="polite">자동 저장</span></div>
      <div class="field"><label class="label" for="f-name">이름</label>
        <div class="name-row"><input class="input" id="f-name" name="name" maxlength="40" value="${esc(displayName())}" placeholder="홈 화면 인사에 표시돼요"${displayName() ? ' readonly' : ''}>${displayName() ? `<button type="button" class="btn tonal small" data-action="edit-name">${icon('edit')}수정</button>` : ''}</div>
        ${st.name || !accountName() ? '' : `<p class="hint">${esc(PROVIDERS[session.user.provider] || '로그인한')} 계정 이름이에요. 홈 화면 인사에 표시돼요.</p>`}</div>
      <div class="field"><span class="label">평소 루틴</span><p class="hint">기록할 때 ‘평소 루틴’ 버튼을 누르면 이 값이 채워져요.</p>
        ${S.STROKES.map(s => stepperRow(s.key, s.name, rt[s.key], S.POOL_LENGTH, 'm', 'set')).join('')}
        ${stepperRow('minutes', '시간', rt.minutes, 5, '분', 'set')}
      </div>
      <div class="field"><span class="label">한 바퀴 기준</span><p class="hint">기록과 통계의 바퀴 수를 이 거리로 세요.</p>
        <div class="chips" role="radiogroup" aria-label="한 바퀴 기준">${[[50, '50m (왕복)'], [25, '25m (편도)']].map(([v, l]) => chipRadio('lap', v, l, st.lap === v)).join('')}</div>
      </div>
    </form>
    ${demoBackup ? '' : `<section class="card"><div class="card-head"><h3>${icon('download')}백업</h3></div>
      <p class="muted small">기록 전체를 JSON 파일로 저장하거나, 저장해 둔 파일을 불러와 지금 기록과 합칠 수 있어요. 이전 Swimnote 백업 파일도 불러올 수 있어요.</p>
      <div class="btn-row"><button class="btn tonal" data-action="export">${icon('download')}내보내기</button><label class="btn tonal" tabindex="0">${icon('upload')}가져오기<input type="file" id="import-file" accept="application/json,.json" hidden></label></div>
    </section>`}
    <section class="card"><div class="card-head"><h3>${icon('phone')}앱</h3></div>
      ${installRow()}
      <button class="list-btn" data-action="tour">${icon('play')}<span class="grow">사용법 둘러보기</span>${icon('chevron')}</button>
      ${swUpdate ? `<button class="list-btn" data-action="apply-update">${icon('sync')}<span class="grow">새 버전으로 바꾸기</span>${icon('chevron')}</button>` : ''}
      <p class="foot-note">레인로그 ${APP_VERSION}${BUILD.startsWith('__') ? ' (개발용)' : ` · ${BUILD}`}<br>made by ${DEVELOPER}<br>개발자 ${DEVELOPERS.join(' · ')}${storageVolatile ? '<br><b>이 브라우저는 저장 공간을 막아 두어서, 창을 닫으면 기록이 사라질 수 있어요.</b>' : ''}</p>
    </section>
    ${session && !demoBackup ? privacyCard() : ''}
    ${supportCard()}`;
}

function supportCard() {
  const links = supportLinks();
  if (!links.length) return '';
  return `<section class="card support-card"><div class="card-head"><h3>${icon('chat')}문의하기</h3></div>
    <p class="muted small">안 되는 기능이나 바랐으면 하는 점을 알려 주세요. 확인하고 답장 드릴게요.</p>
    ${links.map(l => `<a class="list-btn" href="${esc(l.href)}"${l.icon === 'chat' ? ' target="_blank" rel="noopener"' : ''}>${icon(l.icon)}<span class="grow">${l.label}<small>${esc(l.sub)}</small></span>${icon('external')}</a>`).join('')}
  </section>`;
}

function installRow() {
  if (inPlayApp) return `<p class="list-note">${icon('check')}<span>Play 스토어 앱으로 실행 중이에요.</span></p>`;
  if (isStandalone()) return `<p class="list-note">${icon('check')}<span>홈 화면 앱으로 실행 중이에요.</span></p>`;
  if (installPrompt) return `<button class="list-btn" data-action="install">${icon('phone')}<span class="grow">홈 화면에 앱 설치</span>${icon('chevron')}</button>`;
  return `<p class="list-note">${icon('phone')}<span>Chrome 메뉴(⋮)에서 <b>홈 화면에 추가</b>를 누르면 앱처럼 쓸 수 있어요.</span></p>`;
}

function syncLine() {
  const st = syncState.status;
  if (st === 'syncing' || st === 'pending') return [icon('sync'), '동기화하는 중…'];
  if (st === 'offline') return [icon('cloudOff'), '오프라인 · 연결되면 자동으로 올려요'];
  if (st === 'error') return [icon('cloudAlert'), '동기화를 확인해 주세요'];
  if (!S.hasConsent(state.consent)) return [icon('info'), '약관에 동의하면 동기화를 시작해요'];
  return [icon('cloudOk'), syncState.lastSyncedAt ? `동기화됨 · ${relTime(syncState.lastSyncedAt)}` : '동기화 준비 중'];
}

function accountCard() {
  const u = session.user;
  const name = u.name || u.email || '레인로그 회원';
  const [ic, line] = syncLine();
  return `<section class="card account-card" id="account">
    <div class="account"><span class="avatar" aria-hidden="true">${esc(initial(name))}</span><div class="grow"><strong>${esc(name)}</strong><small>${reviewPage ? 'Google Play 심사용 계정' : `${esc(PROVIDERS[u.provider] || '소셜')} 계정으로 로그인`}</small></div></div>
    <p class="sync-line ${syncState.status}">${ic}<span>${line}</span></p>
    ${syncState.status === 'error' && syncState.message ? `<p class="error-text">${esc(syncState.message)}</p>` : ''}
    <div class="btn-row"><button class="btn tonal" data-action="sync-now">${icon('sync')}지금 동기화</button><button class="btn tonal" data-action="logout">${icon('logout')}로그아웃</button></div>
    ${reviewPage ? '' : `<div class="identity-section"><span class="label">로그인 방법</span>
      <div id="identity-box" aria-live="polite">${identityRows()}</div>
      <p class="foot-note">카카오와 Google을 둘 다 연결해 두면 어느 쪽으로 로그인해도 같은 기록이 보여요. 휴대폰과 PC에서 같은 계정으로 로그인하면 기록이 자동으로 맞춰져요.</p>
    </div>`}
  </section>`;
}

// ---------- 계정 연결: 카카오·Google을 한 계정에 ----------
const PROVIDER_LOGO = { kakao: KAKAO_SYMBOL, google: GOOGLE_G };
let identityState = { user: null, list: null, at: 0, loading: false, error: false };

function identityRows() {
  const st = identityState.user === session?.user.id ? identityState : null;
  if (!st?.list) {
    return st?.error
      ? `<p class="hint">연결된 로그인 방법을 불러오지 못했어요. <button type="button" class="btn text small" data-action="reload-identities">다시 시도</button></p>`
      : '<p class="hint">연결된 로그인 방법을 확인하는 중…</p>';
  }
  const list = st.list;
  const shown = Object.keys(PROVIDERS).filter(p => list.some(i => i.provider === p) || !enabledProviders || enabledProviders.includes(p));
  return shown.map(p => {
    const id = list.find(i => i.provider === p);
    const action = id
      ? (list.length > 1 ? `<button type="button" class="btn text small" data-action="unlink" data-provider="${p}" data-identity="${esc(id.id)}">연결 끊기</button>` : '')
      : `<button type="button" class="btn tonal small" data-action="link" data-provider="${p}">연결하기</button>`;
    return `<div class="identity-row${id ? ' on' : ''}"><span class="id-logo ${p}">${PROVIDER_LOGO[p]}</span>
      <span class="grow"><strong>${PROVIDERS[p]}</strong><small>${id ? `${icon('check')}연결됨${id.email ? ` · ${esc(id.email)}` : ''}` : '연결 안 됨'}</small></span>${action}</div>`;
  }).join('');
}

function paintIdentities() {
  const box = $('#identity-box');
  if (box) box.innerHTML = identityRows();
}

/** 연결된 로그인 방법을 서버에서 확인한다 (1분 안에 확인했으면 그대로 쓴다) */
async function loadIdentities({ force = false } = {}) {
  if (!auth || !session || demoBackup) return;
  const uid = session.user.id;
  if (identityState.user !== uid) identityState = { user: uid, list: null, at: 0, loading: false, error: false };
  if (identityState.loading || (!force && identityState.list && Date.now() - identityState.at < 60000)) return;
  if (!navigator.onLine) { if (!identityState.list) { identityState.error = true; paintIdentities(); } return; }
  identityState.loading = true;
  try {
    const [list] = await Promise.all([auth.identities(), refreshProviders()]);
    if (identityState.user !== uid) return;
    Object.assign(identityState, { list, at: Date.now(), error: false });
  } catch {
    if (identityState.user === uid) identityState.error = true;
  } finally {
    if (identityState.user === uid) identityState.loading = false;
  }
  paintIdentities();
}

async function linkProvider(provider, btn) {
  if (!auth || !session) return;
  if (!navigator.onLine) { snack('인터넷에 연결된 상태에서 연결해 주세요.'); return; }
  btn.disabled = true;
  btn.classList.add('busy');
  try {
    // 다른 화면으로 다녀오기 전에 올릴 기록을 먼저 올린다 (오래 걸리면 기다리지 않는다)
    await Promise.race([Promise.resolve(runSync()).catch(() => {}), new Promise(r => setTimeout(r, 8000))]);
    location.assign(await auth.linkUrl(provider, location.origin + location.pathname));
  } catch (e) {
    btn.disabled = false;
    btn.classList.remove('busy');
    snack(e instanceof AuthError ? e.message : '연결을 시작하지 못했어요. 다시 시도해 주세요.');
  }
}

async function unlinkProvider(provider, identityId, btn) {
  const rest = (identityState.list || []).filter(i => i.provider !== provider).map(i => PROVIDERS[i.provider]);
  if (!rest.length) return;
  if (!confirm(`${PROVIDERS[provider]} 연결을 끊을까요?\n끊은 뒤에는 ${rest.join('·')}로 로그인해야 이 기록을 볼 수 있어요.`)) return;
  btn.disabled = true;
  try {
    await auth.unlink(identityId);
    identityState.list = identityState.list.filter(i => i.id !== identityId);
    paintIdentities();
    snack(`${PROVIDERS[provider]} 연결을 끊었어요.`);
    loadIdentities({ force: true });
  } catch (e) {
    btn.disabled = false;
    snack(e instanceof AuthError ? e.message : '연결을 끊지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  }
}

function loginCtaCard() {
  return `<section class="card cta-card"><div class="card-head"><h3>${icon('user')}내 기록 시작하기</h3></div>
    <p class="muted small">로그인하면 기록이 계정에 저장되고, 휴대폰과 PC에서 같은 기록을 볼 수 있어요.</p>
    <div class="login-buttons">${loginButtons()}</div>
  </section>`;
}

function privacyCard() {
  return `<section class="card privacy-card"><div class="card-head"><h3>${icon('shield')}개인정보</h3></div>
    <label class="switch-row first"><input type="checkbox" id="health-toggle"${state.consent.health ? ' checked' : ''}><span class="switch" aria-hidden="true"></span><span class="grow">통증·불편함 기록<small>건강 정보라서 따로 동의를 받아요. 끄면 저장된 메모도 지워져요.</small></span></label>
    <a class="list-btn" href="./privacy.html" target="_blank" rel="noopener">${icon('shield')}<span class="grow">개인정보처리방침</span>${icon('external')}</a>
    <a class="list-btn" href="./terms.html" target="_blank" rel="noopener">${icon('note')}<span class="grow">이용약관</span>${icon('external')}</a>
    <button type="button" class="list-btn danger" data-action="delete-account">${icon('trash')}<span class="grow">회원 탈퇴</span>${icon('chevron')}</button>
  </section>`;
}

function setHealthConsent(on, input) {
  const now = Date.now();
  if (on) {
    commit(next => { next.consent = { ...next.consent, health: true, updatedAt: now }; });
    snack('이제 기록할 때 통증·불편함을 남길 수 있어요.');
    return;
  }
  const n = state.sessions.filter(s => s.symptoms).length;
  if (n && !confirm(`저장된 통증·불편함 메모 ${n}개가 함께 지워져요. 끌까요?`)) { input.checked = true; return; }
  commit(next => {
    next.consent = { ...next.consent, health: false, updatedAt: now };
    for (const s of next.sessions) if (s.symptoms) { s.symptoms = ''; s.updatedAt = now; }
  });
  snack(n ? `통증·불편함 메모 ${n}개를 지웠어요.` : '통증·불편함 기록을 껐어요.');
}

// ---------- 시트 (전체 화면/하단 시트) + 안드로이드 뒤로 가기 ----------

// 스낵바·사용법 안내가 시트 안에 들어가 있으면 시트 내용을 바꾸기 전에 꺼내 둔다.
// 시트에서만 의미 있는 안내(예: '새로 쓰기')는 시트가 바뀌거나 닫히면 함께 숨긴다.
function rescueSnackbar() {
  const el = $('#snackbar');
  if (el) {
    if (el.dataset.bound) { el.classList.remove('show'); el.dataset.bound = ''; }
    if (el.parentElement !== document.body) document.body.append(el);
  }
  const layer = $('#tour');
  if (layer && layer.parentElement !== document.body) { hideTourLayer(); document.body.append(layer); }
}

function openSheet(type, html, { full = false, id = null, locked = false } = {}) {
  flushAutosave();
  rescueSnackbar();
  const dlg = $('#sheet');
  dlg.className = `sheet${full ? ' full' : ''}`;
  dlg.innerHTML = html;
  if (!sheet) history.pushState({ sheet: true }, '');
  sheet = { type, id, dirty: false, locked };
  if (!dlg.open) dlg.showModal();
  dlg.focus({ preventScroll: true }); // 첫 버튼에 포커스 테두리가 생기거나 키보드가 바로 뜨지 않도록
  $('.sheet-body', dlg)?.scrollTo(0, 0);
}

function closeSheet({ force = false } = {}) {
  if (!sheet) return;
  if (sheet.locked && !force) return;
  flushAutosave();
  if (!force && sheet.dirty && !confirm('저장하지 않은 내용이 있어요. 닫을까요?')) return;
  if (sheet.type === 'editor') clearDraft();
  sheet.dirty = false;
  if (history.state?.sheet) { sheetClosing = true; history.back(); } // popstate에서 마무리
  else finishClose();
}

/**
 * 확인 없이 바로 닫는다 (화면 전환용). 넣어 둔 뒤로 가기 기록도 정리하고, 그 이동이 끝나면 완료된다.
 * 주소를 바꾸기 전에 기다려야 뒤로 가기가 바꾼 주소를 되돌리지 않는다.
 */
function dropSheet() {
  if (!sheet) return Promise.resolve();
  const hadEntry = history.state?.sheet;
  finishClose();
  return hadEntry ? stepBack() : Promise.resolve();
}

/** 넣어 둔 뒤로 가기 기록 하나를 조용히 걷어 낸다 */
function stepBack() {
  return new Promise(resolve => {
    const done = () => { if (ignoreNextPop === done) ignoreNextPop = null; resolve(); };
    ignoreNextPop = done;
    history.back();
    setTimeout(done, 500);
  });
}

function finishClose() {
  const dlg = $('#sheet');
  sheet = null;
  sheetClosing = false;
  rescueSnackbar();
  if (dlg.open) dlg.close();
  dlg.innerHTML = '';
  if (pendingRender || mainStale) render();
}

window.addEventListener('popstate', () => {
  if (ignoreNextPop) { ignoreNextPop(); return; }
  if (tour) endTour();
  if (sheet) {
    if (sheet.locked) { history.pushState({ sheet: true }, ''); return; }
    if (sheet.dirty && !confirm('저장하지 않은 내용이 있어요. 닫을까요?')) { history.pushState({ sheet: true }, ''); return; }
    if (sheet.type === 'editor' && sheet.dirty) clearDraft();
    finishClose();
    return;
  }
  if (mode !== 'app') return;
  const v = parseView();
  if (v !== view) { view = v; render(); window.scrollTo(0, 0); }
});
window.addEventListener('hashchange', () => {
  if (sheet || mode !== 'app') return;
  const v = parseView();
  if (v !== view) { view = v; render(); window.scrollTo(0, 0); }
});

function goTab(tab) {
  if (tab === view) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  flushAutosave();
  const url = `#/${tab}`;
  if (tab === 'home') {
    if (history.state?.fromHome) { history.back(); return; }
    history.replaceState(null, '', url);
  } else if (view === 'home') {
    history.pushState({ fromHome: true }, '', url);
  } else {
    history.replaceState({ fromHome: !!history.state?.fromHome }, '', url);
  }
  view = tab;
  render();
  window.scrollTo(0, 0);
}

// ---------- 기록 입력 ----------

const DRAFT_KEY = 'lanelog:draft';
function loadDraft() {
  try {
    const d = JSON.parse(storage.getItem(DRAFT_KEY) || 'null');
    if (d && Date.now() - d.savedAt < 7 * 86400000 && S.isValidDate(d.values?.date)) return d;
  } catch { /* 무시 */ }
  return null;
}
const clearDraft = () => storage.removeItem(DRAFT_KEY);
let draftTimer;
function queueDraft(form) {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    if (!form.isConnected || demoBackup) return;
    try { storage.setItem(DRAFT_KEY, JSON.stringify({ id: form.dataset.id, isNew: form.dataset.new === '1', merged: form.dataset.merged === '1', savedAt: Date.now(), values: readSessionForm(form) })); } catch { /* 무시 */ }
  }, 400);
}

function openEditor(base, { isNew } = {}) {
  if (isNew === undefined) isNew = !state.sessions.some(x => x.id === base.id);
  let s = base;
  let restored = false;
  const draft = demoBackup ? null : loadDraft();
  if (draft && ((isNew && draft.isNew) || (!isNew && draft.id === base.id))) {
    s = { ...base, ...draft.values, id: isNew ? draft.id : base.id };
    restored = true;
  }
  // 예전 기록의 어려웠던 점·호흡·발차기·다음에 해볼 점은 메모에 합쳐서 보여 주고, 저장하면 메모 하나로 정리한다
  let merged = restored && draft.merged === true;
  if (!restored && legacyNotes(s)) {
    s = { ...s, memo: [s.memo, legacyNotes(s)].filter(Boolean).join('\n') };
    merged = true;
  }
  const t = S.today(), rt = routineTotal();
  const html = `<form id="session-form" class="sheet-form" data-id="${esc(s.id)}" data-new="${isNew ? 1 : 0}" data-merged="${merged ? 1 : 0}" novalidate>
    <header class="sheet-bar"><button type="button" class="icon-btn" data-action="close-sheet" aria-label="닫기">${icon('close')}</button><h2>${isNew ? '연습 기록하기' : '기록 수정'}</h2><span class="bar-spacer"></span></header>
    <div class="sheet-body">
      <section class="group">
        <div class="date-row"><label class="sr-only" for="f-date">날짜</label><input class="input date-input" id="f-date" type="date" name="date" value="${s.date}" required></div>
        <p class="hint" id="plan-hint"${s.date > t ? '' : ' hidden'}>앞으로의 날짜는 ‘연습 예정’으로 저장돼요. 다녀와서 완료로 바꿔 주세요.</p>
      </section>
      <section class="group distance">
        <div class="group-head"><h3>거리 · 시간</h3><button type="button" class="btn tonal small" data-action="fill-routine"${rt ? '' : ' hidden'}>${routineLabel()}</button></div>
        ${S.STROKES.map(x => stepperRow(x.key, x.name, s.strokes[x.key], S.POOL_LENGTH, 'm')).join('')}
        ${stepperRow('minutes', '연습 시간', s.minutes, 5, '분')}
        <div class="total-line"><span>총 거리</span><span><b id="f-total">${num(S.STROKE_KEYS.reduce((a, k) => a + (s.strokes[k] || 0), 0))}</b>m<small class="laps" id="f-laps">${lapsText(S.STROKE_KEYS.reduce((a, k) => a + (s.strokes[k] || 0), 0))}</small></span></div>
        <button type="button" class="link routine-save" data-action="save-routine">${icon('repeat')}지금 거리·시간을 평소 루틴으로 저장</button>
      </section>
      <section class="group">
        <div class="field"><div class="label-row"><label class="label" for="f-rpe">체감 난이도</label><output id="f-rpe-out" class="rpe-out">${s.rpe} · ${S.RPE_WORDS[s.rpe]}</output></div>
          <input id="f-rpe" class="range" type="range" name="rpe" min="1" max="10" step="1" value="${s.rpe}"><div class="range-scale"><span>쉬움</span><span>힘듦</span></div></div>
      </section>
      <section class="group feel">
        <h3><label for="f-memo">메모</label> <small>선택</small></h3>
        <div class="field"><textarea class="input" id="f-memo" name="memo" rows="4" maxlength="5000" placeholder="오늘 어땠나요? 잘된 점, 어려웠던 점, 다음에 해 볼 것">${esc(s.memo)}</textarea></div>
      </section>
      ${symptomsAllowed() ? `<details class="group symptoms"${s.symptoms ? ' open' : ''}><summary>${icon('info')}통증이나 불편함이 있었나요?</summary>
        <textarea class="input" name="symptoms" rows="3" maxlength="2000" placeholder="느낀 그대로 적어 주세요. 없으면 비워 두세요." aria-label="통증이나 불편함">${esc(s.symptoms)}</textarea>
        <p class="hint">적어 두면 기록에 ‘통증’으로 표시돼요. 통증이 계속되면 무리하지 말고 전문가와 상담하세요.</p></details>` : ''}
      <p class="form-error" id="form-error" role="alert"></p>
    </div>
    <footer class="sheet-footer"><button type="submit" class="btn primary block lg">${icon('check')}${isNew ? '기록 저장' : '수정 저장'}</button></footer>
  </form>`;
  openSheet('editor', html, { full: true, id: s.id });
  if (restored) {
    sheet.dirty = true;
    snack('작성 중이던 내용을 불러왔어요.', { sheetBound: true, action: '새로 쓰기', onAction: () => { clearDraft(); sheet && (sheet.dirty = false); openEditor(base, { isNew }); } });
  }
}

const legacyNotes = s => [['어려웠던 점', s.difficulty], ['호흡', s.breath], ['발차기', s.kick], ['다음에 해볼 점', s.reflection]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n');
const lapsText = total => (total ? ` · ${num(S.laps(total, lapLength()))}바퀴` : '');
const routineLabel = () => `${icon('repeat')}평소 루틴 ${dist(routineTotal())}${state.settings.routine.minutes ? ` · ${state.settings.routine.minutes}분` : ''}`;

function readSessionForm(f) {
  const d = new FormData(f);
  const strokes = Object.fromEntries(S.STROKE_KEYS.map(k => [k, toInt(d.get(k))]));
  const total = S.STROKE_KEYS.reduce((a, k) => a + strokes[k], 0);
  return {
    id: f.dataset.id,
    date: String(d.get('date') || ''),
    strokes,
    total,
    reps: Math.round(total / S.POOL_LENGTH),
    minutes: toInt(d.get('minutes')),
    rpe: Math.min(10, Math.max(1, toInt(d.get('rpe')) || 5)),
    memo: text(d.get('memo')),
    symptoms: text(d.get('symptoms')),
  };
}

function recalcTotal(f) {
  const total = S.STROKE_KEYS.reduce((a, k) => a + toInt(f.elements[k].value), 0);
  $('#f-total').textContent = num(total);
  $('#f-laps').textContent = lapsText(total);
}

function syncDateUI(f) {
  $('#plan-hint', f).hidden = !(f.elements.date.value > S.today());
}

function validateSession(v) {
  if (!S.isValidDate(v.date)) return '날짜를 확인해 주세요.';
  const hasAny = v.date > S.today() || v.total || v.minutes || v.memo || v.symptoms;
  if (!hasAny) return '거리나 시간, 메모 중 하나는 남겨 주세요.';
  return '';
}

function submitSession(f) {
  const v = readSessionForm(f);
  const err = validateSession(v);
  if (err) {
    const el = $('#form-error');
    el.textContent = err;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return;
  }
  const isNew = f.dataset.new === '1';
  const now = Date.now();
  const planned = v.date > S.today();
  const legacy = f.dataset.merged === '1' ? { difficulty: '', breath: '', kick: '', reflection: '' } : {}; // 메모로 합쳤으니 비운다
  commit(next => {
    const i = next.sessions.findIndex(x => x.id === v.id);
    const prev = i >= 0 ? next.sessions[i] : { ...S.newSession(v.date, now), id: v.id };
    const s = { ...prev, ...v, ...legacy, status: v.symptoms ? '확인 필요' : planned ? '연습 예정' : '완료', updatedAt: now };
    if (i >= 0) next.sessions[i] = s; else next.sessions.push(s);
    delete next.deleted[v.id];
  }, { render: false });
  clearDraft();
  if (sheet) sheet.dirty = false;
  closeSheet({ force: true });
  render();
  if (!isNew) { snack('수정했어요.'); return; }
  if (planned) { snack('연습 예정을 저장했어요.'); return; }
  const ws = S.startOfWeek(v.date);
  const count = totals(S.sessionsInWeek(state, ws)).count;
  snack(`저장했어요 · ${ws === S.startOfWeek(S.today()) ? '이번 주' : '그 주'} ${count}번째 연습`);
}

// ---------- 기록 상세 ----------

function openDetail(id) {
  const s = state.sessions.find(x => x.id === id);
  if (!s) return;
  const sink = s.sink !== '미확인' ? S.SINK_LEVELS.find(x => x.value === s.sink)?.label : '';
  // 메모 말고는 예전 기록에만 있는 항목이다 (기록 화면에서는 뺐다)
  const rows = [['메모', s.memo], ['어려웠던 점', s.difficulty], ['호흡', s.breath], ['신경 쓴 부분', s.tags.join(' · ')], ['다리 가라앉음', sink], ['발차기', s.kick], ['다음에 해볼 점', s.reflection]].filter(([, v]) => v);
  const html = `<div class="sheet-wrap">
    <header class="sheet-bar"><button type="button" class="icon-btn" data-action="close-sheet" aria-label="닫기">${icon('close')}</button><h2>${S.longDate(s.date)}</h2><button type="button" class="icon-btn" data-action="edit-session" data-id="${esc(s.id)}" aria-label="기록 수정">${icon('edit')}</button></header>
    <div class="sheet-body">
      ${s.symptoms ? `<div class="notice warn">${icon('info')}<div><strong>통증·불편함 기록</strong><p>${esc(s.symptoms)}</p></div></div>` : ''}
      <div class="detail-stats"><div><small>거리</small><b>${num(s.total)}<small>m</small></b></div><div><small>시간</small><b>${s.minutes}<small>분</small></b></div><div><small>바퀴</small><b>${num(S.laps(s.total, lapLength()))}<small>바퀴</small></b></div><div><small>난이도</small><b>${s.rpe}<small>/10</small></b></div></div>
      ${s.total ? `<div class="hbar">${S.STROKES.filter(x => s.strokes[x.key]).map(x => `<span class="seg ${x.key}" style="flex:${s.strokes[x.key]}"></span>`).join('')}</div><ul class="legend compact">${S.STROKES.filter(x => s.strokes[x.key]).map(x => `<li><i class="dot ${x.key}"></i>${x.name} <b>${num(s.strokes[x.key])}m</b></li>`).join('')}</ul>` : ''}
      ${rows.length ? `<dl class="detail-list">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : `<p class="muted small detail-empty">물속에서 느낀 점은 아직 없어요. <button type="button" class="link" data-action="edit-session" data-id="${esc(s.id)}">추가하기</button></p>`}
      ${s.status === '연습 예정' && s.date <= S.today() ? `<button type="button" class="btn tonal block" data-action="complete-plan" data-id="${esc(s.id)}">${icon('check')}연습 완료로 바꾸기</button>` : ''}
      <button type="button" class="btn text danger block" data-action="delete-session" data-id="${esc(s.id)}">${icon('trash')}기록 삭제</button>
    </div></div>`;
  openSheet('detail', html, { id });
}

function deleteSession(id) {
  const s = state.sessions.find(x => x.id === id);
  if (!s) return;
  closeSheet({ force: true });
  commit(next => { next.sessions = next.sessions.filter(x => x.id !== id); next.deleted[id] = Date.now(); });
  snack('기록을 삭제했어요.', {
    action: '되돌리기',
    onAction: () => commit(next => { delete next.deleted[id]; next.sessions.push({ ...s, updatedAt: Date.now() }); }),
  });
}

// ---------- 자동 저장 (설정) ----------

const autosaveTimers = new Map();
function queueAutosave(form) {
  clearTimeout(autosaveTimers.get(form));
  autosaveTimers.set(form, setTimeout(() => saveForm(form), 600));
  setSaveHint(form, '저장 중…');
}
function flushAutosave() {
  for (const [form, t] of autosaveTimers) { clearTimeout(t); saveForm(form); }
  autosaveTimers.clear();
}
function setSaveHint(form, msg) {
  const el = $('.save-hint', form);
  if (el) el.textContent = msg;
}
function saveForm(form) {
  autosaveTimers.delete(form);
  const d = new FormData(form);
  const now = Date.now();
  if (form.id === 'settings-form') {
    commit(next => {
      next.settings = {
        name: text(d.get('name')),
        routine: { ...Object.fromEntries(S.STROKE_KEYS.map(k => [k, toInt(d.get(k))])), minutes: toInt(d.get('minutes')) },
        baseline: next.settings.baseline, // 화면에서는 뺐지만 예전에 적은 값은 남겨 둔다
        lap: d.get('lap') === '25' ? 25 : 50,
        updatedAt: now,
      };
    }, { render: false });
  }
  setSaveHint(form, demoBackup ? '예시 · 저장 안 됨' : '저장됨');
}

// ---------- 계정 동기화 ----------

// 평소 루틴의 기본 시간이 30분에서 50분으로 바뀌었다. 예전 기본값(30분) 그대로인 루틴만 한 번 고친다.
// 다른 기기에서 고친 설정을 덮어쓰지 않도록 서버 기록을 받은 직후에 한다.
const ROUTINE_50_KEY = 'lanelog:routine-50';
function migrateRoutineMinutes() {
  if (demoBackup || storage.getItem(ROUTINE_50_KEY)) return false;
  storage.setItem(ROUTINE_50_KEY, '1');
  if (state.settings.routine.minutes !== 30) return false;
  commit(next => { next.settings = { ...next.settings, routine: { ...next.settings.routine, minutes: 50 }, updatedAt: Date.now() }; }, { render: false });
  mainStale = true;
  softRender();
  return true;
}

let syncTimer = null, syncing = false, syncAgain = false, syncRun = null;

function setSyncState(status, message = '') {
  syncState.status = status;
  syncState.message = message;
  renderSyncButton();
  if (view === 'settings') softRender();
}

function renderSyncButton() {
  const btn = $('#sync-btn');
  if (!btn) return;
  let ic = 'cloudOk', label = '동기화됨', cls = 'ok';
  if (demoBackup) { ic = 'info'; label = '예시 화면'; cls = 'off'; }
  else if (!session) { ic = 'phone'; label = '이 기기에 저장'; cls = 'off'; }
  else if (syncState.status === 'syncing' || syncState.status === 'pending') { ic = 'sync'; label = '동기화 중'; cls = 'busy'; }
  else if (syncState.status === 'error') { ic = 'cloudAlert'; label = '확인 필요'; cls = 'error'; }
  else if (syncState.status === 'offline') { ic = 'cloudOff'; label = '오프라인'; cls = 'offline'; }
  else if (!S.hasConsent(state.consent)) { ic = 'info'; label = '동의 필요'; cls = 'off'; }
  btn.className = `sync-btn ${cls}`;
  btn.innerHTML = `${icon(ic)}<span>${label}</span>`;
  btn.setAttribute('aria-label', `동기화 상태: ${label}`);
}

function scheduleSync(delay = 1500) {
  if (!session || demoBackup) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => runSync(), delay);
  if (syncState.status !== 'syncing') { syncState.status = 'pending'; renderSyncButton(); }
}

/** 서버가 토큰을 거절하면 한 번 갱신해서 다시 시도한다 */
async function withToken(fn) {
  const token = await auth.getAccessToken();
  try {
    return await fn(token);
  } catch (e) {
    if (e.code !== 'auth') throw e;
    return fn(await auth.getAccessToken({ force: true }));
  }
}

function runSync(opts) {
  if (syncing) { syncAgain = true; return syncRun; }
  syncRun = doSync(opts).finally(() => { syncRun = null; });
  return syncRun;
}

async function doSync({ manual = false } = {}) {
  clearTimeout(syncTimer);
  if (!session || demoBackup || !auth) return false;
  if (!navigator.onLine) {
    setSyncState('offline');
    if (manual) snack('오프라인이에요. 연결되면 자동으로 동기화해요.');
    maybeAskConsent();
    return false;
  }
  syncing = true;
  setSyncState('syncing');
  const snapshot = state;
  const knownIds = new Set(snapshot.sessions.map(s => s.id));
  const before = S.canonical(snapshot);
  try {
    const res = await withToken(token => Cloud.syncOnce(
      { url: cloud.url, key: cloud.key, token, userId: session.user.id },
      snapshot, cloudMeta, { push: S.hasConsent(snapshot.consent) },
    ));
    if (!session) return false; // 그 사이 로그아웃
    const changedDuring = state !== snapshot;
    state = changedDuring ? S.mergeStates(state, res.state) : res.state;
    cloudMeta = res.meta;
    try { S.saveLocal(state, storage); Cloud.saveMeta(cloudMeta, storage); } catch { /* 공간 부족: 다음에 다시 */ }
    syncState.lastSyncedAt = cloudMeta.lastSyncedAt;
    setSyncState('ok');
    if (migrateRoutineMinutes()) syncAgain = true;
    if (S.canonical(res.state) !== before) softRender();
    const added = state.sessions.filter(s => !knownIds.has(s.id)).length;
    if (claimedCount && res.pushed) { snack(`이 기기에 있던 기록 ${claimedCount}개를 계정에 저장했어요.`); claimedCount = 0; }
    else if (manual) snack(added ? `동기화했어요 · 새 기록 ${added}개` : '동기화했어요.');
    else if (added) snack(`다른 기기의 기록 ${added}개를 가져왔어요.`);
    if (changedDuring) syncAgain = true;
    maybeAskConsent();
    return true;
  } catch (e) {
    if (e.code === 'expired' || e.code === 'signed-out') { handleExpired(); return false; }
    setSyncState(e.code === 'offline' ? 'offline' : 'error', e.message);
    if (manual) snack(e.message);
    maybeAskConsent();
    return false;
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; scheduleSync(400); }
  }
}

// ---------- 로그인 · 약관 동의 · 로그아웃 · 탈퇴 ----------

/** 이 기기의 기록을 로그인한 계정의 것으로 정한다 */
function claimLocal(userId) {
  const owner = storage.getItem(Cloud.OWNER_KEY);
  if (owner === userId) { cloudMeta = Cloud.loadMeta(storage, userId); return; }
  if (owner) state = S.blankState(); // 다른 계정이 남긴 기록은 이어받지 않는다
  else claimedCount = state.sessions.length; // 로그인 전부터 이 기기에 있던 기록은 이 계정으로 옮긴다
  cloudMeta = Cloud.freshMeta(userId);
  try {
    S.saveLocal(state, storage);
    Cloud.saveMeta(cloudMeta, storage);
    storage.setItem(Cloud.OWNER_KEY, userId);
  } catch { /* 저장 공간 문제는 다음 저장 때 다시 알린다 */ }
}

function enterSignedIn() {
  claimLocal(session.user.id);
  syncState.lastSyncedAt = cloudMeta?.lastSyncedAt || 0;
  mode = 'app';
  view = parseView();
}

/** 이 기기에서 계정의 흔적(기록 사본, 동기화 상태)을 지운다 */
function wipeLocal() {
  for (const k of [Cloud.META_KEY, Cloud.OWNER_KEY, DRAFT_KEY, `${S.STORAGE_KEY}:corrupt`]) storage.removeItem(k);
  state = S.blankState();
  try { S.saveLocal(state, storage); } catch { /* 무시 */ } // 빈 기록을 저장해 두어야 예전 Swimnote 값을 다시 읽지 않는다
  cloudMeta = null;
  claimedCount = 0;
  syncState = { status: 'idle', message: '', lastSyncedAt: 0 };
}

async function goLanding(message = '') {
  await endTour();
  if (demoBackup) { state = demoBackup; demoBackup = null; }
  await dropSheet();
  clearTimeout(syncTimer);
  session = null;
  mode = 'landing';
  view = 'home';
  weekOffset = 0;
  history.replaceState(null, '', landingPath);
  render();
  window.scrollTo(0, 0);
  if (message) snack(message);
  if (!reviewPage) refreshProviders();
}

function handleExpired() {
  auth?.clear();
  goLanding('로그인이 만료됐어요. 다시 로그인해 주세요.');
}

async function maybeAskConsent() {
  if (!session || demoBackup || tour || S.hasConsent(state.consent) || sheet?.type === 'consent') return;
  if (sheet) await dropSheet();
  if (sheet || !session || S.hasConsent(state.consent)) return;
  openConsent();
}

function openConsent() {
  const name = session.user.name;
  const item = (name, kind, label, more, href) => `<div class="check-item">
      <label class="check-row"><input type="checkbox" name="${name}"><span class="check" aria-hidden="true"></span><span class="grow"><b class="badge ${kind === '필수' ? 'req' : 'opt'}">${kind}</b>${label}</span></label>
      ${more || href ? `<details class="more"><summary>내용 보기</summary>${more || ''}${href ? `<a class="link" href="${href}" target="_blank" rel="noopener">전문 보기</a>` : ''}</details>` : ''}
    </div>`;
  openSheet('consent', `<form id="consent-form" class="sheet-form" novalidate>
    <header class="sheet-bar solo"><h2>레인로그 시작하기</h2></header>
    <div class="sheet-body">
      <p class="lead">${name ? `<b>${esc(name)}</b>님, 반가워요!<br>` : '반가워요!<br>'}시작하기 전에 아래 내용을 확인해 주세요.</p>
      <label class="check-row all"><input type="checkbox" name="all"><span class="check" aria-hidden="true"></span><b class="grow">모두 동의하기</b></label>
      <div class="check-list">
        ${item('age', '필수', '만 14세 이상이에요', '', '')}
        ${item('terms', '필수', '이용약관 동의', '', './terms.html')}
        ${item('privacy', '필수', '개인정보 수집·이용 동의', `<dl class="consent-table">
            <dt>수집 항목</dt><dd>카카오·Google 계정 식별자, 닉네임, 이메일(제공한 경우), 직접 입력한 수영 기록·주간 복기·설정</dd>
            <dt>이용 목적</dt><dd>로그인, 기록 저장과 기기 간 동기화</dd>
            <dt>보유 기간</dt><dd>회원 탈퇴 시 즉시 삭제</dd></dl>
            <p>동의하지 않을 수 있지만, 그러면 레인로그를 이용할 수 없어요.</p>`, './privacy.html')}
        ${item('health', '선택', '통증·불편함 기록(건강 정보) 저장 동의', `<dl class="consent-table">
            <dt>수집 항목</dt><dd>기록할 때 직접 적은 통증·불편함 메모</dd>
            <dt>이용 목적</dt><dd>기록 보관과 ‘통증’ 표시</dd>
            <dt>보유 기간</dt><dd>동의를 철회하거나 탈퇴할 때 즉시 삭제</dd></dl>
            <p>동의하지 않아도 다른 기능은 모두 쓸 수 있어요. 이 칸만 보이지 않아요. 설정에서 언제든 바꿀 수 있어요.</p>`, './privacy.html#health')}
      </div>
      <p class="form-error" id="consent-error" role="alert"></p>
      <button type="button" class="btn text small decline" data-action="consent-decline">가입하지 않을래요</button>
    </div>
    <footer class="sheet-footer"><button type="submit" class="btn primary block lg" disabled>동의하고 시작하기</button></footer>
  </form>`, { full: true, locked: true });
}

function syncConsentForm(f) {
  const boxes = ['age', 'terms', 'privacy', 'health'].map(n => f.elements[n]);
  f.elements.all.checked = boxes.every(b => b.checked);
  f.querySelector('[type="submit"]').disabled = !boxes.slice(0, 3).every(b => b.checked);
}

function submitConsent(f) {
  const d = new FormData(f);
  if (!['age', 'terms', 'privacy'].every(n => d.has(n))) { $('#consent-error').textContent = '필수 항목에 모두 동의해 주세요.'; return; }
  const now = Date.now();
  commit(next => { next.consent = { v: S.CONSENT_VERSION, agreedAt: now, health: d.has('health'), updatedAt: now }; }, { render: false });
  sheet.locked = false;
  closeSheet({ force: true });
  render();
  snack(claimedCount ? '반가워요! 이 기기에 있던 기록도 계정에 저장할게요.' : '반가워요! 수영을 마치면 기록을 남겨 보세요.');
}

async function logout() {
  flushAutosave();
  if (syncRun) await syncRun;
  if (navigator.onLine) await runSync();
  const pending = cloudMeta ? Cloud.pendingEntries(state, cloudMeta).length : 0;
  const msg = pending
    ? `아직 서버에 올라가지 않은 기록이 있어요 (${pending}개).\n지금 로그아웃하면 이 내용은 사라져요. 그래도 로그아웃할까요?`
    : '로그아웃할까요?\n이 기기에 있는 기록 사본은 지워지고, 다시 로그인하면 그대로 불러와요.';
  if (!confirm(msg)) return;
  await auth.signOut();
  wipeLocal();
  goLanding('로그아웃했어요.');
}

function openDeleteAccount() {
  openSheet('delete-account', `<div class="sheet-wrap">
    <header class="sheet-bar"><button type="button" class="icon-btn" data-action="close-sheet" aria-label="닫기">${icon('close')}</button><h2>회원 탈퇴</h2><span class="bar-spacer"></span></header>
    <div class="sheet-body">
      <p class="lead">탈퇴하면 계정과 서버에 저장된 기록 <b>${state.sessions.length}개</b>, 주간 복기, 설정이 <b>바로 지워지고 되돌릴 수 없어요.</b> 이 기기에 있는 사본도 함께 지워져요.</p>
      <div class="notice">${icon('download')}<div><strong>기록을 남겨 두고 싶다면</strong><p>먼저 백업 파일을 받아 두세요. 나중에 다시 가입해서 불러올 수 있어요.</p></div></div>
      <button type="button" class="btn tonal block" data-action="export">${icon('download')}백업 파일 받기</button>
      <label class="check-row confirm"><input type="checkbox" id="delete-confirm"><span class="check" aria-hidden="true"></span><span class="grow">모든 기록이 지워진다는 것을 확인했어요</span></label>
      <p class="form-error" id="delete-error" role="alert"></p>
    </div>
    <footer class="sheet-footer"><button type="button" class="btn danger-fill block lg" data-action="delete-account-confirm" disabled>탈퇴하기</button></footer>
  </div>`, { full: true });
}

/** 서버의 계정과 기록을 지운다. keepLocal: 가입 전부터 이 기기에 있던 기록은 남긴다 (약관 동의 거절) */
async function deleteAccountNow(btn, errEl, { keepLocal = false } = {}) {
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = '처리하는 중…';
  errEl.textContent = '';
  try {
    if (!navigator.onLine) throw new Cloud.CloudError('인터넷에 연결된 상태에서 다시 시도해 주세요.', 'offline');
    await withToken(token => Cloud.deleteAccount({ url: cloud.url, key: cloud.key, token }));
    auth.clear();
    if (keepLocal) {
      for (const k of [Cloud.META_KEY, Cloud.OWNER_KEY]) storage.removeItem(k);
      cloudMeta = null;
      goLanding('가입을 취소했어요. 계정 정보는 지웠어요.');
    } else {
      wipeLocal();
      goLanding('탈퇴했어요. 그동안 함께해 주셔서 고마워요.');
    }
  } catch (e) {
    if (e.code === 'expired' || e.code === 'signed-out') { handleExpired(); return; }
    errEl.textContent = e.message;
    btn.disabled = false;
    btn.innerHTML = label;
  }
}

// ---------- 백업 ----------

function exportBackup() {
  const blob = new Blob([S.makeBackup(state)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `lanelog-${demoBackup ? 'example-' : ''}${S.today()}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  snack('백업 파일을 저장했어요. 다운로드 폴더를 확인하세요.');
}

async function importBackup(file) {
  try {
    if (demoBackup) throw new Error('예시 화면을 닫은 뒤 가져와 주세요.');
    if (file.size > 5_000_000) throw new Error('5MB 이하의 파일을 선택해 주세요.');
    const incoming = S.parseBackup(await file.text());
    const known = new Set(state.sessions.map(s => s.id));
    const fresh = incoming.sessions.filter(s => !known.has(s.id)).length;
    if (!confirm(`파일에 기록 ${incoming.sessions.length}개가 있어요 (새 기록 ${fresh}개).\n지금 기록과 합칠까요? 같은 기록은 더 최근에 고친 쪽이 남아요.`)) return;
    commit(next => Object.assign(next, S.mergeStates(next, incoming)));
    snack(fresh ? `기록 ${fresh}개를 가져왔어요.` : '가져왔어요. 새로 추가된 기록은 없어요.');
  } catch (e) {
    snack(e.message);
  }
}

// ---------- 예시 화면 + 사용법 안내 ----------

// 예시 기록: 실제 수강 기록(처음 100m → 한 달 뒤 1,250m, 자유형·배영·평영·접영을 차례로 배움)을 다듬은 고정된 한 묶음.
// 날짜는 이번 주 월요일 기준 며칠 전/후로 적어서, 언제 열어도 이번 주·지난주·이번 달이 채워져 보인다.
// 오늘보다 뒤인 기록은 빼고, 대신 이틀 뒤에 평소 루틴으로 '연습 예정' 하나를 둔다.
const DEMO_ROUTINE = { free: 300, back: 100, breast: 400, other: 0, minutes: 60 };
const DEMO_LOG = [
  // [이번 주 월요일 기준 날짜, [자유형, 배영, 평영, 기타(접영)], 분, 체감 난이도, 메모]
  [-27, [100, 0, 0, 0], 30, 4, '첫 수업. 자유형 25m 가는 데도 숨이 찼어요. 호흡할 때 고개를 너무 드는 것 같아요.'],
  [-21, [300, 0, 0, 0], 60, 5, '물속 스타트를 배웠어요. 차렷 자세에서 상체가 잠기면 손을 올리며 내려가기. 시선은 앞을 보다가 다 내려가면 바닥.'],
  [-19, [400, 100, 0, 0], 30, 5, '배영은 발을 리듬 있게 차고 속도가 있어야 안 가라앉아요. 어깨를 펴고! 스타트를 서둘렀더니 수경에 물이 들어왔어요.'],
  [-18, [400, 200, 100, 0], 30, 8, '자유형 호흡이 꼬여서 물을 좀 먹었어요. 마지막엔 팔이 안 돌아갈 만큼 힘들었어요. 배영 출발은 양손 모으고 3초 뒤 발차기.'],
  [-17, [250, 0, 0, 0], 50, 7, ''],
  [-15, [400, 200, 100, 0], 40, 8, '평영 자세 코칭. 무릎은 내리고 발목은 옆으로 젖히기. 찰 때 무릎과 발목이 일직선.'],
  [-14, [100, 300, 50, 0], 40, 4, '배영 팔을 어깨로 올리면 얼굴이 가라앉아요. 손끝부터 힘 빼고 편안하게.'],
  [-8, [75, 300, 100, 0], 50, 8, '배영은 허리를 꺾지 말고 일자로. 평영 팔은 팔꿈치와 손을 일직선으로, 어깨보다 넓게.'],
  [-6, [250, 175, 650, 150], 80, 6, '접영을 처음 배웠어요! 무릎과 발을 모아 접었다 펴기. 어깨 힘을 빼야 팔이 넘어가요.'],
  [-5, [0, 0, 300, 0], 30, 4, '평영 시선 연습. 들어갈 때는 바닥, 팔 벌릴 때는 1m 앞. 올라오면서 숨 내쉬기.'],
  [-3, [450, 25, 575, 0], 50, 6, '두 바퀴만 돌아도 힘들어서 물을 먹게 돼요. 평영은 시선을 1m 앞에 두니 물을 가르는 느낌! 다음엔 세 바퀴 도전.'],
  [0, [375, 100, 775, 0], 100, 7, '100분 동안 1,250m. 평영 팔 동작을 하나하나 고쳤어요. 숨을 길게 내쉬니 덜 지쳐요.'],
  [3, [0, 0, 200, 0], 30, 4, '스타트 연습. 머리부터 발까지 일자로 출발하고, 발꿈치로 차면서 발목을 더 돌리기.'],
];

function demoState() {
  const ws = S.startOfWeek(S.today()), t = S.today(), now = Date.now();
  const mk = (date, [free, back, breast, other], minutes, rpe, memo, i) => {
    const strokes = { free, back, breast, other };
    const total = free + back + breast + other;
    return {
      ...S.newSession(date, now - (DEMO_LOG.length + 1 - i) * 3600000), strokes, total,
      reps: Math.round(total / S.POOL_LENGTH), minutes, rpe, memo, status: date > t ? '연습 예정' : '완료',
    };
  };
  const sessions = DEMO_LOG.map(([offset, d, minutes, rpe, memo], i) => mk(S.addDays(ws, offset), d, minutes, rpe, memo, i))
    .filter(s => s.date <= t);
  const r = DEMO_ROUTINE;
  sessions.push(mk(S.addDays(t, 2), [r.free, r.back, r.breast, r.other], r.minutes, 5, '', DEMO_LOG.length));
  return S.normalizeState({ sessions, reviews: {}, deleted: {}, settings: { ...S.defaultSettings(), name: '', routine: { ...DEMO_ROUTINE } } });
}

async function startDemo({ withTour = false } = {}) {
  if (!demoBackup) {
    flushAutosave();
    await dropSheet();
    demoBackup = state;
    state = demoState();
  }
  mode = 'app';
  weekOffset = 0;
  search = ''; filterStatus = '';
  view = 'home';
  history.replaceState(null, '', '#/home');
  render();
  window.scrollTo(0, 0);
  if (withTour) startTour();
}

async function endDemo() {
  if (!demoBackup) return;
  await endTour();
  await dropSheet();
  state = demoBackup;
  demoBackup = null;
  weekOffset = 0;
  if (!session) { goLanding(); return; }
  view = 'home';
  history.replaceState(null, '', '#/home');
  render();
  window.scrollTo(0, 0);
  runSync();
}

const TOUR_STEPS = [
  { view: 'home', target: '.week-card', title: '이번 주 한눈에', body: '이번 주에 몇 번, 몇 m 수영했는지 바로 보여요. 막대는 요일별 거리예요.' },
  { view: 'home', target: () => (isWide() ? '.nav .nav-cta' : '#fab'), title: '수영 끝나고 1분 기록', body: '이 버튼을 누르면 바로 기록을 시작해요.' },
  { editor: true, target: '#session-form .group.distance', title: '거리와 시간은 버튼으로', body: '영법별로 25m씩 더하고 빼요. ‘평소 루틴’을 누르면 거리와 시간이 한 번에 채워지고, 몇 바퀴인지는 자동으로 세요. 지금 값을 평소 루틴으로 저장할 수도 있어요.' },
  { editor: true, target: '#session-form .group.feel .field', title: '메모 한 줄', body: '잘된 점, 어려웠던 점, 다음에 해 볼 것을 한 줄만 적어도 충분해요. 나중에 기록에서 다시 볼 수 있어요.' },
  { view: 'week', offset: 0, target: '.week-chart', title: '요일별 거리', body: '월요일부터 일요일까지 하루하루 거리를 막대로 보여 줘요. ‘공유’를 누르면 예쁜 이미지로 인스타그램, 카카오톡, 블로그에 올릴 수 있어요.' },
  { view: 'week', offset: 0, target: '.month-btn', title: '한 달 기록 한눈에', body: '누르면 그 달 기록이 날짜별로 좌르륵 펼쳐져요. 다른 달로 넘겨 보고, 이미지로 공유할 수도 있어요.' },
  { view: 'records', target: '.records-top', title: '지난 기록 찾기', body: '‘호흡’, ‘평영’처럼 검색하거나 연습 예정·통증 기록만 모아 볼 수 있어요.' },
  { view: 'home', final: true, title: '이제 직접 눌러 보세요',
    body: () => (session ? '예시 기록이라 마음껏 눌러 봐도 저장되지 않아요. 다 보셨으면 내 기록으로 돌아가세요.' : '예시 기록이라 마음껏 눌러 봐도 저장되지 않아요. 마음에 들면 카카오나 Google 계정으로 바로 시작하세요.') },
];

function startTour() {
  if (!demoBackup) { startDemo({ withTour: true }); return; }
  tour = { i: -1, target: null, token: null };
  showTourStep(0);
}

function hideTourLayer() {
  const layer = $('#tour');
  if (!layer) return;
  if (layer.matches?.(':popover-open')) layer.hidePopover();
  layer.classList.remove('open');
}

async function showTourStep(i) {
  const step = TOUR_STEPS[i];
  if (!tour || !step) { endTour(); return; }
  const token = {};
  Object.assign(tour, { i, token, target: null });
  hideTourLayer();
  if (document.body.contains($('#tour')) && $('#tour').parentElement !== document.body) document.body.append($('#tour'));
  let settle = 0;
  if (step.editor) {
    if (sheet?.type !== 'editor') { openEditor(tourSession(), { isNew: true }); settle = 320; }
  } else {
    if (sheet) await dropSheet();
    if (tour?.token !== token) return;
    const changed = view !== step.view || (step.offset !== undefined && weekOffset !== step.offset);
    if (step.offset !== undefined) weekOffset = step.offset;
    if (changed) {
      view = step.view;
      history.replaceState(null, '', `#/${view}`);
      render();
      settle = 260;
    }
  }
  if (settle) await sleep(settle);
  await frame();
  if (tour?.token !== token) return; // 그 사이 다음 단계로 넘어감
  const sel = typeof step.target === 'function' ? step.target() : step.target;
  const target = sel ? $(sel) : null;
  if (target) {
    // 긴 영역은 윗부분(제목)이 보이도록 위로 맞추고, 짧은 영역은 가운데로
    const tall = target.getBoundingClientRect().height > window.innerHeight * 0.5;
    target.scrollIntoView({ block: tall ? 'start' : 'center', inline: 'nearest' });
    if (tall && !sheet) window.scrollBy(0, -($('.appbar')?.offsetHeight || 0) - 8);
    await frame();
    await frame();
    if (tour?.token !== token) return;
  } else window.scrollTo(0, 0);
  placeTour(target, step, i);
}

function placeTour(target, step, i) {
  const layer = $('#tour');
  const host = sheet ? $('#sheet') : document.body;
  if (layer.parentElement !== host) host.append(layer);
  const last = i === TOUR_STEPS.length - 1;
  const body = typeof step.body === 'function' ? step.body() : step.body;
  const finalActions = session
    ? `<div class="tour-actions"><button type="button" class="btn small" data-tour="done">예시 더 둘러보기</button><button type="button" class="btn primary small" data-tour="exit">내 기록으로</button></div>`
    : `<div class="login-buttons compact">${loginButtons({ note: false })}</div><button type="button" class="btn text small block" data-tour="done">예시 더 둘러보기</button>`;
  layer.innerHTML = `<div class="tour-hole${target ? '' : ' none'}"></div>
    <div class="tour-card${last ? ' final' : ''}" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body">
      <div class="tour-meta"><span class="tour-step">${i + 1} / ${TOUR_STEPS.length}</span>${last ? '' : '<button type="button" class="tour-skip" data-tour="skip">건너뛰기</button>'}</div>
      <h3 id="tour-title">${esc(step.title)}</h3>
      <p id="tour-body">${esc(body)}</p>
      ${last ? finalActions : `<div class="tour-actions">${i ? '<button type="button" class="btn small" data-tour="prev">이전</button>' : ''}<button type="button" class="btn primary small" data-tour="next">${i === TOUR_STEPS.length - 2 ? '마지막' : '다음'}${icon('chevron')}</button></div>`}
    </div>`;
  if (layer.showPopover) layer.showPopover(); else layer.classList.add('open');
  tour.target = target;
  positionTour();
  $('[data-tour="next"], [data-tour="exit"], [data-login="kakao"]', layer)?.focus({ preventScroll: true });
}

function positionTour() {
  const layer = $('#tour');
  const hole = $('.tour-hole', layer), card = $('.tour-card', layer);
  if (!tour || !card) return;
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const ch = card.offsetHeight;
  const target = tour.target?.isConnected ? tour.target : null;
  if (!target) { card.style.top = `${Math.max(16, (vh - ch) / 2)}px`; return; }
  const r = target.getBoundingClientRect(), pad = 6;
  const top = Math.max(8, r.top - pad), bottom = Math.min(vh - 8, r.bottom + pad);
  const left = Math.max(4, r.left - pad), right = Math.min(vw - 4, r.right + pad);
  Object.assign(hole.style, { top: `${top}px`, left: `${left}px`, width: `${right - left}px`, height: `${Math.max(0, bottom - top)}px` });
  const gap = 12;
  let y;
  if (vh - bottom >= ch + gap + 12) y = bottom + gap;
  else if (top >= ch + gap + 12) y = top - gap - ch;
  else {
    // 위아래 어디에도 자리가 없으면 카드는 아래에 두고, 강조 영역은 카드 위까지만
    y = vh - ch - 16;
    hole.style.height = `${Math.max(48, y - gap - top)}px`;
  }
  card.style.top = `${Math.max(8, y)}px`;
}

function endTour() {
  if (!tour) return Promise.resolve();
  tour = null;
  hideTourLayer();
  const layer = $('#tour');
  layer.innerHTML = '';
  if (layer.parentElement !== document.body) document.body.append(layer);
  const closing = sheet?.type === 'editor' && demoBackup ? dropSheet() : Promise.resolve();
  if (pendingRender) render();
  return closing;
}

/** 사용법 안내에서 여는 예시 기록: 평소 루틴과 느낀 점이 조금 채워진 상태 */
function tourSession() {
  const s = newSessionFor(S.today());
  const rt = state.settings.routine;
  for (const k of S.STROKE_KEYS) s.strokes[k] = rt[k];
  s.total = routineTotal();
  s.reps = Math.round(s.total / S.POOL_LENGTH);
  s.minutes = rt.minutes;
  s.memo = '쉬지 않고 네 바퀴. 오른쪽 3스트로크 호흡이 편해졌어요.';
  return s;
}

// ---------- 스낵바 ----------

let snackTimer;
function snack(message, { action, onAction, timeout = 3500, sheetBound = false } = {}) {
  const el = $('#snackbar');
  el.dataset.bound = sheetBound ? '1' : '';
  const host = $('#sheet').open ? $('#sheet') : document.body;
  if (el.parentElement !== host) host.append(el);
  el.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`;
  const hide = () => el.classList.remove('show');
  if (action) el.querySelector('button').addEventListener('click', () => { hide(); onAction(); }, { once: true });
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(snackTimer);
  snackTimer = setTimeout(hide, action ? Math.max(timeout, 6000) : timeout);
}

// ---------- 이벤트 ----------

document.addEventListener('click', async e => {
  const tb = e.target.closest('[data-tour]');
  if (tb && tour) {
    const a = tb.dataset.tour;
    if (a === 'next') showTourStep(tour.i + 1);
    else if (a === 'prev') showTourStep(tour.i - 1);
    else if (a === 'exit') endDemo();
    else endTour();
    return;
  }

  const lg = e.target.closest('[data-login]');
  if (lg) { login(lg.dataset.login, lg); return; }
  if (tour) return; // 안내 중에는 뒤의 화면을 누르지 않는다

  const tab = e.target.closest('[data-tab]');
  if (tab) {
    e.preventDefault();
    if (sheet || mode !== 'app') return;
    if (tab.dataset.offset !== undefined) weekOffset = Number(tab.dataset.offset);
    if (tab.dataset.tab === view) render();
    goTab(tab.dataset.tab);
    return;
  }

  const detail = e.target.closest('[data-detail]');
  if (detail) { openDetail(detail.dataset.detail); return; }

  const day = e.target.closest('[data-day]');
  if (day) {
    const list = state.sessions.filter(s => s.date === day.dataset.day);
    if (list.length) openDetail(list[0].id); else openEditor(newSessionFor(day.dataset.day), { isNew: true });
    return;
  }

  const step = e.target.closest('[data-step]');
  if (step) {
    const input = step.closest('form').elements[step.dataset.step];
    input.value = Math.max(0, toInt(input.value) + Number(step.dataset.delta)) || '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }

  const fs = e.target.closest('[data-filter-status]');
  if (fs) { filterStatus = fs.dataset.filterStatus; setFilterChips(); return; }

  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  switch (a) {
    case 'new': openEditor(newSessionFor(S.today()), { isNew: true }); break;
    case 'new-routine': {
      const s = newSessionFor(S.today());
      const rt = state.settings.routine;
      for (const k of S.STROKE_KEYS) s.strokes[k] = rt[k];
      s.total = routineTotal();
      s.reps = Math.round(s.total / S.POOL_LENGTH);
      s.minutes = rt.minutes;
      openEditor(s, { isNew: true });
      break;
    }
    case 'complete-plan': {
      const s = state.sessions.find(x => x.id === el.dataset.id);
      if (s) openEditor({ ...s, status: '완료' }, { isNew: false });
      break;
    }
    case 'resume-draft': openEditor(newSessionFor(S.today()), { isNew: true }); break;
    case 'close-sheet': closeSheet(); break;
    case 'fill-routine': {
      const f = el.closest('form'), rt = state.settings.routine;
      for (const k of S.STROKE_KEYS) f.elements[k].value = rt[k] || '';
      f.elements.minutes.value = rt.minutes || '';
      f.elements.free.dispatchEvent(new Event('input', { bubbles: true }));
      snack('평소 루틴을 채웠어요. 오늘 한 만큼 고쳐 주세요.', { sheetBound: true });
      break;
    }
    case 'save-routine': {
      const f = el.closest('form');
      const routine = { ...Object.fromEntries(S.STROKE_KEYS.map(k => [k, toInt(f.elements[k].value)])), minutes: toInt(f.elements.minutes.value) };
      if (!S.STROKE_KEYS.some(k => routine[k])) { snack('거리를 먼저 채워 주세요.', { sheetBound: true }); break; }
      commit(next => { next.settings = { ...next.settings, routine, updatedAt: Date.now() }; }, { render: false });
      mainStale = true;
      const btn = $('[data-action="fill-routine"]', f);
      btn.innerHTML = routineLabel();
      btn.hidden = false;
      snack('평소 루틴으로 저장했어요. 다음부터 이 값이 채워져요.', { sheetBound: true });
      break;
    }
    case 'edit-session': {
      const s = state.sessions.find(x => x.id === el.dataset.id);
      if (s) openEditor(s, { isNew: false });
      break;
    }
    case 'delete-session': deleteSession(el.dataset.id); break;
    case 'edit-name': {
      const input = $('#f-name');
      input.readOnly = false;
      input.focus();
      input.select();
      el.hidden = true;
      break;
    }
    case 'week-prev': weekOffset -= 1; render(); break;
    case 'week-next': weekOffset += 1; render(); break;
    case 'week-today': weekOffset = 0; render(); break;
    case 'week-calendar': openCalendar(monthOfWeek(currentWeekStart())); break;
    case 'cal-month': { const body = $('#cal-body'); if (body) body.innerHTML = calendarBody(el.dataset.month); break; }
    case 'pick-week': pickWeek(el.dataset.week); break;
    case 'month-records': openMonth(el.dataset.month); break;
    case 'month-nav': showMonth(el.dataset.month); break;
    case 'share-week': openShare('week', currentWeekStart()); break;
    case 'share-month': openShare('month', el.dataset.month); break;
    case 'share-go': shareNow(); break;
    case 'share-save': saveShareImage(); break;
    case 'clear-filter': search = ''; filterStatus = ''; render(); break;
    case 'export': exportBackup(); break;
    case 'tour': startTour(); break;
    case 'demo-exit': endDemo(); break;
    case 'login-sheet': openLoginSheet(); break;
    case 'install':
      if (installPrompt) {
        installPrompt.prompt();
        await installPrompt.userChoice.catch(() => null);
        installPrompt = null;
        render();
      }
      break;
    case 'install-dismiss': storage.setItem('lanelog:install-dismissed', '1'); render(); break;
    case 'sync-status':
      if (demoBackup) { snack('예시 화면이라 저장하지 않아요.'); break; }
      if (syncState.status === 'error' || !S.hasConsent(state.consent)) { goTab('settings'); break; }
      runSync({ manual: true });
      break;
    case 'sync-now': runSync({ manual: true }); break;
    case 'logout': logout(); break;
    case 'apply-update': applyUpdate(); break;
    case 'link': linkProvider(el.dataset.provider, el); break;
    case 'unlink': unlinkProvider(el.dataset.provider, el.dataset.identity, el); break;
    case 'reload-identities': identityState.error = false; paintIdentities(); loadIdentities({ force: true }); break;
    case 'delete-account': openDeleteAccount(); break;
    case 'delete-account-confirm': deleteAccountNow(el, $('#delete-error')); break;
    case 'consent-decline':
      if (confirm('가입하지 않으면 방금 만든 계정을 지우고 처음 화면으로 돌아가요.\n계속할까요?')) deleteAccountNow(el, $('#consent-error'), { keepLocal: true });
      break;
  }
});

document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'search') {
    search = t.value;
    const r = $('#records-results');
    if (r) r.innerHTML = recordsResults();
    return;
  }
  const form = t.form || t.closest('form');
  if (!form) return;
  if (form.id === 'session-form') {
    if (sheet) sheet.dirty = true;
    const n = t.name;
    if (S.STROKE_KEYS.includes(n)) recalcTotal(form);
    if (n === 'date') syncDateUI(form);
    if (n === 'rpe') $('#f-rpe-out').textContent = `${t.value} · ${S.RPE_WORDS[t.value]}`;
    if (n !== 'date') $('#form-error').textContent = '';
    queueDraft(form);
    return;
  }
  if (form.id === 'consent-form') {
    if (t.name === 'all') for (const n of ['age', 'terms', 'privacy', 'health']) form.elements[n].checked = t.checked;
    syncConsentForm(form);
    $('#consent-error').textContent = '';
    return;
  }
  if (form.id === 'settings-form') queueAutosave(form);
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'import-file') {
    const file = t.files?.[0];
    if (file) importBackup(file);
    t.value = '';
  }
  if (t.id === 'health-toggle') setHealthConsent(t.checked, t);
  if (t.id === 'delete-confirm') $('[data-action="delete-account-confirm"]').disabled = !t.checked;
});

document.addEventListener('submit', e => {
  const f = e.target;
  e.preventDefault();
  if (f.id === 'session-form') submitSession(f);
  if (f.id === 'consent-form') submitConsent(f);
  if (f.id === 'review-login') submitReviewLogin(f);
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && tour) { e.preventDefault(); endTour(); return; }
  // 입력 칸에서 엔터를 눌러도 기록 전체가 저장되지 않도록 (키보드만 닫는다)
  if (e.key === 'Enter' && e.target.matches('#session-form input:not([type="submit"]), #search')) {
    e.preventDefault();
    e.target.blur();
  }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('label.btn[tabindex]')) {
    e.preventDefault();
    e.target.querySelector('input[type="file"]')?.click();
  }
});

document.addEventListener('focusout', () => {
  if (!pendingRender) return;
  setTimeout(() => { if (pendingRender && !sheet && !tour && !isTypingInMain()) render(); }, 0);
});

// 시트: Esc / 안드로이드 뒤로 가기(닫기 요청)
const dlg = $('#sheet');
dlg.addEventListener('cancel', e => {
  e.preventDefault();
  if (tour) { endTour(); return; }
  closeSheet();
});
dlg.addEventListener('close', () => {
  if (!sheet || sheetClosing) return;
  // 브라우저가 직접 닫은 경우: 넣어 둔 기록 항목을 정리
  const hadEntry = history.state?.sheet;
  const wasConsent = sheet.type === 'consent';
  sheet = null;
  rescueSnackbar();
  const after = hadEntry ? stepBack() : Promise.resolve();
  if (pendingRender || mainStale) render();
  if (wasConsent) after.then(maybeAskConsent); // 약관 동의는 건너뛸 수 없다
});
dlg.addEventListener('click', e => {
  if (e.target !== dlg) return;
  const r = dlg.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeSheet();
});

window.addEventListener('resize', () => { if (tour) positionTour(); });

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { flushAutosave(); return; }
  // Play 앱에서 로그인하다 돌아오는 주소가 Chrome 탭에서 열린 경우: 로그인은 그쪽에서 끝났으니 다시 연다
  if (!session && auth?.load()) { location.reload(); return; }
  if (S.today() !== currentDay) softRender();
  runSync();
});
window.addEventListener('pagehide', flushAutosave);
window.addEventListener('online', () => runSync());
window.addEventListener('offline', () => { if (session) setSyncState('offline'); });
setInterval(() => { if (document.visibilityState === 'visible') runSync(); }, 120000);

window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; softRender(); });
window.addEventListener('appinstalled', () => { installPrompt = null; snack('홈 화면에 설치했어요.'); softRender(); });

// 다른 탭에서 바뀐 내용 반영
window.addEventListener('storage', e => {
  if (e.key === storagePrefix + S.STORAGE_KEY && !demoBackup && session) { state = S.loadLocal(storage); softRender(); }
  if (e.key === storagePrefix + AUTH_KEY) {
    const s = auth?.load() || null;
    if (!s && session) goLanding('로그아웃했어요.');
    else if (s && !session) location.reload();
    else if (s) session = s;
  }
});

// ---------- 서비스 워커 (오프라인 사용, 업데이트 알림) ----------

// 새 버전 적용: 앱 파일은 기기에 저장한 사본을 먼저 열기 때문에, 새 버전을 받아 두기만 하고 바꾸지 않으면
// PC처럼 탭을 계속 열어 두는 곳에서는 예전 버전에 머문다. 그래서
// - 앱을 막 열었거나 다른 창에서 돌아온 참이면(하던 일이 없으면) 바로 새 버전으로 바꾸고
// - 쓰는 중이면 알림과 설정의 버튼으로 알려 준다. 다른 창에서 돌아올 때와 한 시간마다 새 버전을 확인한다.
function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;
  let reloading = false;
  let freshAt = Date.now(); // 앱을 연 때, 다른 창에서 돌아온 때
  const busy = () => !!(sheet || tour || isTypingInMain());
  applyUpdate = () => {
    if (!swUpdate || reloading) return;
    reloading = true;
    flushAutosave();
    swUpdate.postMessage('skip-waiting');
  };
  const offer = w => {
    if (!navigator.serviceWorker.controller) return; // 처음 설치라 이미 최신
    swUpdate = w;
    if (Date.now() - freshAt < 10000 && !busy()) { applyUpdate(); return; }
    snack('새 버전이 준비됐어요.', { action: '새로고침', timeout: 15000, onAction: () => applyUpdate() });
    if (view === 'settings') softRender();
  };
  navigator.serviceWorker.register('./sw.js').then(reg => {
    if (reg.waiting) offer(reg.waiting); // 지난번에 받아 두고 아직 못 바꾼 새 버전
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); });
    });
    const check = () => { reg.update().catch(() => { /* 오프라인 */ }); };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      freshAt = Date.now();
      if (swUpdate && !busy()) applyUpdate(); else check();
    });
    setInterval(check, 60 * 60 * 1000);
  }).catch(() => { /* 오프라인 기능 없이 동작 */ });
  // 다른 탭에서 새 버전으로 바꿨을 때도, 하던 일이 없으면 이 탭을 새로 연다
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloading || !busy()) location.reload(); });
}

// ---------- 시작 ----------

renderShell();
$('#sync-btn').dataset.action = 'sync-status';
$('#fab').dataset.action = 'new';
const redirect = reviewPage ? null : parseRedirect(location.search, location.hash);
const wantsNew = new URLSearchParams(location.search).has('new');
const authFlow = redirect && auth ? auth.flow() : null;
const linking = !!(authFlow?.link && session);
if (redirect || wantsNew || /^#(connect|error|access_token)=/.test(location.hash)) {
  history.replaceState(null, '', landingPath + (linking ? '#/settings' : location.hash.startsWith('#/') ? location.hash : ''));
}
let bootMessage = '';
if (redirect?.code && auth) {
  showSplash(linking ? '계정을 연결하는 중…' : '로그인하는 중…');
  try {
    session = await auth.finishLogin(redirect.code);
    if (linking) bootMessage = `${PROVIDERS[authFlow.provider]} 계정을 연결했어요. 이제 ${PROVIDERS[authFlow.provider]}로 로그인해도 같은 기록이 보여요.`;
  } catch (e) { bootMessage = e.message; }
} else if (redirect?.error) {
  bootMessage = linking ? linkErrorMessage(redirect, authFlow.provider) : redirect.error;
  auth?.clearFlow();
}

if (session) enterSignedIn();
render();
if (bootMessage) snack(bootMessage, { timeout: Math.max(3500, bootMessage.length * 90) });
if (!session && !reviewPage) refreshProviders();
if (session) {
  if (wantsNew) openEditor(newSessionFor(S.today()), { isNew: true });
  runSync();
}
registerServiceWorker();
