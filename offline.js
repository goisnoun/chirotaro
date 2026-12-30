// 通信なしでも遊べるように、ゲームに要るファイルの一覧を集めて sw.js に渡す（保存は sw.js）
var extra = window.OFFLINE_IMAGES || []; // app.js が、画面を開いただけでは読み込まれない絵を入れておく
(() => {
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  function list() {
    const urls = new Set([new URL('./', location.href).href]);
    const add = (u, base = location.href) => { try { const x = new URL(u, base); if (x.origin === location.origin) urls.add(x.href.split('#')[0]); } catch { /* 読めない URL は飛ばす */ } };
    document.querySelectorAll('script[src], link[rel~="stylesheet"][href], link[rel="manifest"][href], img[src]').forEach(el => add(el.getAttribute('src') || el.getAttribute('href')));
    for (const sheet of document.styleSheets) { // CSS の背景の絵（url(...)）
      let rules; try { rules = sheet.cssRules; } catch { continue; }
      for (const r of rules) for (const m of r.cssText.matchAll(/url\("?([^")]+)"?\)/g)) if (!m[1].startsWith('data:')) add(m[1], sheet.href || location.href);
    }
    extra.forEach(u => add(u));
    return [...urls].filter(u => u.startsWith(new URL('./', location.href).href)); // このゲームのフォルダの中だけ
  }
  const go = () => setTimeout(() => {
    navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready)
      .then(reg => reg.active && reg.active.postMessage({ type: 'warm', urls: list() }))
      .catch(() => { /* 保存できなくても、ふつうに遊べる */ });
  }, 1500);
  if (document.readyState === 'complete') go(); else addEventListener('load', go);
})();
