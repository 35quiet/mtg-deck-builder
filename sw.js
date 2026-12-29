// PC版の「画像をPCに保存する」にあたる部分: 一度見たカード画像と一覧をこの端末に残す
const APP = 'app-v3', IMG = 'img-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname === 'cards.scryfall.io' || url.hostname === 'svgs.scryfall.io') {
    // 画像: 端末にあればそれを使う
    e.respondWith(caches.open(IMG).then(async (c) => {
      const hit = await c.match(url.href);
      if (hit) return hit;
      try {
        const r = await fetch(url.href, { mode: 'cors', credentials: 'omit' });
        if (r.ok) c.put(url.href, r.clone()).catch(() => {});
        return r;
      } catch (err) { return fetch(e.request); }
    }));
  } else if (url.origin === location.origin) {
    // カード一覧は端末の分をすぐ使い、裏で新しい分を取る。アプリ本体は新しい分を先に取り、電波がなければ端末の分
    e.respondWith(caches.open(APP).then(async (c) => {
      const hit = await c.match(e.request);
      const net = fetch(e.request, url.pathname.endsWith('cards.json') ? {} : { cache: 'no-cache' }).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; });
      if (hit && url.pathname.endsWith('cards.json')) { e.waitUntil(net.catch(() => {})); return hit; }
      return net.catch((err) => { if (hit) return hit; throw err; });
    }));
  }
});
