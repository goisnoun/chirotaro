// 「ホームに追加」ボタン（チンチロの森・チロ太郎・チンチロモンスター共通。直すときは3つとも同じ内容にする）
// ・[data-install] の付いたボタンを、追加できる環境のときだけ出す。
// ・ホーム画面から開いているとき、追加ずみ・「もう出さない」のときは出さない。
// ・Android などの Chrome は追加の確認画面を出す。iPhone はページから追加できない決まりなので、手順を案内する。
(() => {
  const buttons = [...document.querySelectorAll('[data-install]')];
  // 同じ goisnoun.github.io のほかのゲームと混ざらないよう、フォルダ名を付けて保存する
  const KEY = 'install:' + location.pathname.replace(/[^/]*$/, '');
  const saved = { get() { try { return localStorage.getItem(KEY); } catch { return null; } }, set(v) { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* 保存できなくても遊べる */ } } };
  const standalone = () => navigator.standalone === true || ['standalone', 'fullscreen', 'minimal-ui'].some(m => matchMedia(`(display-mode: ${m})`).matches);
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua);
  const inApp = /Line\/|FBAN|FBAV|Instagram|Twitter|TikTok|musical_ly|MicroMessenger|; wv\)/i.test(ua); // LINE や X の中のブラウザからは追加できない
  let ask = null, dialog = null; // ask：Chrome からもらう「追加の確認画面」

  function update() {
    const on = !standalone() && !saved.get() && (ios || android || !!ask);
    for (const b of buttons) b.hidden = !on;
  }

  function guide() {
    if (!dialog) {
      const steps = inApp ? ['このアプリの中からは追加できません', `メニューから<b>「${ios ? 'Safari' : 'ブラウザ'}で開く」</b>をえらぶ`, '開いたページで、もういちど「ホームに追加」をおす']
        : ios ? ['<b>共有ボタン</b> <svg viewBox="0 0 24 24" role="img" aria-label="四角から上向きの矢印"><path d="M8 9H5v12h14V9h-3M12 15V3M8 6.5 12 2.5l4 4"/></svg> をおす<small>見つからないときは、先に「…」をおす</small>', '<b>「ホーム画面に追加」</b>をえらぶ<small>見つからないときは、下へ送る</small>', '<b>「追加」</b>をおす']
          : ['ブラウザのメニュー<b>「⋮」</b>をおす', '<b>「ホーム画面に追加」</b>をえらぶ', '<b>「追加」</b>か<b>「インストール」</b>をおす'];
      dialog = document.createElement('dialog');
      dialog.className = 'install-guide';
      dialog.setAttribute('aria-label', 'ホームに追加するには');
      dialog.innerHTML = `<h2><img src="assets/favicon.svg?v=2" alt=""> ホームに追加するには</h2><p class="install-merit">通信なしでも、アイコンからすぐ遊べるよ！</p><ol>${steps.map(s => `<li><div>${s}</div></li>`).join('')}</ol>`
        + '<p>追加したら、はじめの1回はネットにつながる所で開いてね。</p>'
        + '<div class="install-btns"><button type="button" class="install-close">とじる</button><button type="button" class="install-never">追加した／もう出さない</button></div>';
      dialog.querySelector('.install-close').onclick = () => dialog.close();
      dialog.querySelector('.install-never').onclick = () => { saved.set('never'); dialog.close(); update(); };
      dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); }); // まわりをタップしても閉じる
      document.body.append(dialog);
    }
    dialog.showModal();
  }

  for (const b of buttons) b.addEventListener('click', async () => {
    if (!ask) { guide(); return; }
    const e = ask; ask = null; // 確認画面は1回しか使えない
    try { e.prompt(); await e.userChoice; } catch { guide(); }
    update();
  });
  addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); ask = e;
    if (saved.get() === 'installed') saved.set(null); // 一度追加して、あとで消した人にはまた出す
    update();
  });
  addEventListener('appinstalled', () => { ask = null; saved.set('installed'); update(); });
  matchMedia('(display-mode: standalone)').addEventListener?.('change', update);
  update();
})();
