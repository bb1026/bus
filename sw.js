// SG Bus service worker: 离线缓存静态资源（页面、三个 JSON 数据文件、图标）。
// 到站接口不缓存（要实时时间；Cloudflare Worker 那边自己有 20 秒缓存）。
// 更新 index.html / JSON 后，把 CACHE 改名（如 sgbus-v4），旧缓存会在 activate 时删掉。
const CACHE = 'sgbus-v6';
const CORE = [
  '/',
 '/index.html',
 '/manifest.webmanifest',
 '/icons/icon.svg',
 '/js/mrt-data.js',
 '/js/mrt.js',
 '/js/transfer.js',
 '/js/transfer-ui.js',
 '/js/map.js',
 '/js/settings.js',
 '/json/busStops.json',
 '/json/busRoutes.json',
 '/json/busServices.json'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const sameOrigin = url.origin === self.location.origin;
  const cacheable = sameOrigin && (url.pathname.startsWith('/json/') || CORE.includes(url.pathname));
  if (!cacheable) return; // 接口请求走网络，不经过 SW 缓存
  e.respondWith(
    caches.open(CACHE).then(async cache => {
      const cached = await cache.match(e.request);
      const network = fetch(e.request).then(res => {
        if (res.ok) cache.put(e.request, res.clone());
        return res;
      }).catch(() => cached);
      return cached || network; // 有缓存先显示，后台更新；没缓存等网络
    })
  );
});
