// オフライン対応（サービスワーカー）。ライブラリなし。作りはチンチロモンスターの sw.js と同じ。
// ・一度ネットにつないで開けば、ゲームに要るファイルを端末に保存し、次からは通信なしでも起動して遊べる。
// ・ページ・JS・CSS は「ネット優先」：つながれば最新、だめなら（または3秒待っても来なければ）保存した版。
// ・?v= の付いたファイルは「保存優先」：版を上げれば新しい URL として取り直し、古い版は消す。
// ・?v= の無い絵は、保存した版をすぐ出して、うらで新しいものに入れ替える（次に開いたときに反映）。
// ・何を保存するかは offline.js が送ってくる。ほかのサイト（GA4 など）への通信には手を出さない。
// ・保存場所（Cache）は goisnoun.github.io のゲーム全部で共有なので、名前の頭をゲームごとに変え、ほかのゲームの分は消さない。
//   （「chinchiro-」で始まる名前はチンチロモンスターが掃除するので使わない）
// ・保存のしくみ自体を変えたときだけ CACHE の数字を上げる（ゲームの更新では変えなくてよい）。
const PREFIX = 'chirotaro-', CACHE = PREFIX + 'v1';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.add('./')).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const sameOrigin = url => new URL(url, self.location.href).origin === self.location.origin;
const pathOf = url => { const u = new URL(url, self.location.href); return u.origin + u.pathname; };

// 保存して、同じファイルの別の版（?v= ちがい）を消す
async function store(cache, req, res) {
  if (!res || !res.ok || res.type !== 'basic') return;
  const path = pathOf(req.url);
  const old = await cache.keys();
  await Promise.all(old.filter(k => k.url !== req.url && pathOf(k.url) === path).map(k => cache.delete(k)));
  await cache.put(req, res);
}

async function page(req) {
  const cache = await caches.open(CACHE);
  const net = fetch(req).then(async res => { await store(cache, new Request(pathOf(req.url)), res.clone()); return res; });
  net.catch(() => {}); // 先に保存の版を返したあとで失敗しても、エラーにしない
  const cached = () => cache.match(pathOf(req.url)).then(r => r || cache.match('./'));
  const timeout = new Promise(ok => setTimeout(ok, 3000)).then(cached);
  try {
    const res = await Promise.race([net, timeout]);
    if (res) return res;
    return await net; // 3秒たっても保存が無ければ、ネットを待ちつづける
  } catch (err) {
    const r = await cached();
    if (r) return r;
    throw err;
  }
}

async function file(e) {
  const req = e.request, url = new URL(req.url), cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  const versioned = url.searchParams.has('v');
  if (hit && versioned) return hit;
  const net = fetch(req).then(async res => { await store(cache, req, res.clone()); return res; });
  net.catch(() => {});
  if (hit && !/\.(js|css|html|webmanifest)$/.test(url.pathname)) { e.waitUntil(net.catch(() => {})); return hit; }
  try {
    if (!hit) return await net;
    return await Promise.race([net, new Promise(ok => setTimeout(ok, 3000, hit))]);
  } catch (err) {
    const any = hit || await cache.match(req, { ignoreSearch: true }); // オフライン：版がちがっても、ある版で遊べるように
    if (any) return any;
    throw err;
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || !sameOrigin(req.url)) return;
  if (req.headers.has('range')) return; // 動画・音声の部分読み込みはそのまま
  e.respondWith(req.mode === 'navigate' ? page(req) : file(e));
});

// offline.js から「このページで使うファイル」の一覧が届いたら、まだ無いものを保存する
self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type !== 'warm' || !Array.isArray(d.urls)) return;
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const rest = d.urls.filter(sameOrigin);
    const worker = async () => { // 6つ同時に取る（1つずつだと、開いてすぐ閉じたときに保存しきれない）
      while (rest.length) {
        const req = new Request(new URL(rest.shift(), self.location.href).href);
        if (await cache.match(req)) continue;
        try { await store(cache, req, await fetch(req)); } catch (err) { /* 届かなければ次の機会に */ }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    if (e.source) e.source.postMessage({ type: 'warm-done' });
  })());
});
