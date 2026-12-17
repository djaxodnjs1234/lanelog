// 레인로그 서비스 워커: 앱 파일을 기기에 저장해 두고 오프라인에서도 열리게 한다.
// 배포할 때 __BUILD__ 가 커밋 해시로 바뀌어 새 버전이 설치된다.
const CACHE = 'lanelog-__BUILD__';
const ASSETS = [
  './', './index.html', './style.css', './app.js', './store.js', './cloud.js', './auth.js', './config.js', './share.js', './manifest.webmanifest',
  './privacy.html', './terms.html', './delete-account.html', './doc.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png',
  './icons/shortcut-new-96.png', './icons/shortcut-week-96.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS.map(url => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('lanelog-') && k !== CACHE).map(k => caches.delete(k)))));
});

self.addEventListener('message', event => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 로그인·동기화 서버(Supabase) 요청은 그대로 보낸다
  if (req.mode === 'navigate') {
    // 약관·방침 같은 별도 문서는 그 파일을, 나머지(로그인 후 돌아온 주소 포함)는 앱 화면을 연다
    const doc = /\.html$/.test(url.pathname) && !url.pathname.endsWith('/index.html');
    event.respondWith(caches.match(doc ? req : './index.html', { ignoreSearch: true }).then(hit => hit || fetch(req)));
    return;
  }
  event.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req)));
});
