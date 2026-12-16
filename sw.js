// 시약관리 서비스 워커: 오프라인 화면 캐시 + 앱 푸시 알림 표시
const CACHE = 'reagent-v7';
const FILES = ['./', './index.html', './app.js?v=6', './config.js?v=6', './manifest.json', './icon.svg', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // 네트워크 우선 (업데이트 즉시 반영), 오프라인이면 캐시
  // cache: 'no-cache' → 항상 서버에 새 버전이 있는지 확인 (변경 없으면 304로 빠르게)
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const c = r.clone(); caches.open(CACHE).then(ca => ca.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});

// Firebase(FCM) 푸시: 서버가 data 메시지로 { title, body, url } 을 보냄
self.addEventListener('push', e => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch (err) { p = { body: e.data && e.data.text() }; }
  const d = p.data || p.notification || p;
  e.waitUntil(self.registration.showNotification(d.title || '시약관리', {
    body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', data: { url: d.url || './' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
});
