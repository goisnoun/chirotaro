/*
 * app.js — チロ太郎の画面・流れ・カメラ・演出
 *   ルールの計算：rules.js（役の種類。チンチロモンスターと共通）／battle.js（溜め→一斉攻撃→奪う→反撃の進行と役の値）
 *   画像解析：vision.js（チンチロモンスターのものをそのまま使う）
 *
 * テスト用のURLパラメータ：
 *   ?oni=red|blue|metal  鬼の階級を固定（選ぶ画面を飛ばす。解放していなくても入れる）
 *   ?rank           開いたらすぐ階級を選ぶ画面
 *   ?manual         カメラが使えても「目を入力」を出す
 *   ?auto=124,456…  目を順に自動で入れてボタンも自動で押す（ヘッドレス確認用）。&fast で演出を速く
 */
(function () {
  'use strict';
  const B = window.ChiroBattle;
  const { VISION, analyze, coverCrop, Vote, Stabilizer } = window.DiceVision;
  const $ = id => document.getElementById(id);
  const Q = new URLSearchParams(location.search);
  const FORCE_ONI = B.ONI[Q.get('oni')] ? Q.get('oni') : null;
  const AUTO = Q.get('auto') ? Q.get('auto').split(/[,\s]+/).filter(Boolean).map(x => x.split('').map(Number)) : null;
  const MANUAL = Q.has('manual') || !!AUTO;
  const SPEED = Q.has('fast') ? 0.2 : 1;
  const T = t => Math.round(t * SPEED);            // 演出の時間
  const sleep = t => new Promise(res => setTimeout(res, t));
  const wait = t => sleep(T(t));
  const DICE = 3;

  // 演出の時間（ms）
  const YAKU_MS = 800, YAKU_SPECIAL_MS = 1500, POP_MS = 900;

  const PIPS = { 1: [[50, 50]], 2: [[28, 28], [72, 72]], 3: [[28, 28], [50, 50], [72, 72]], 4: [[28, 28], [72, 28], [28, 72], [72, 72]],
    5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]], 6: [[28, 26], [72, 26], [28, 50], [72, 50], [28, 74], [72, 74]] };
  // 1の目＝赤きびだんご（ただの赤い丸。串などの線は入れない。サイコロの枠も赤くする）
  const RED_DANGO_MARK = '<circle cx="50" cy="50" r="22" fill="#e0262c"/>';
  const die = v => `<svg class="die${v === B.RED_DANGO ? ' one' : ''}" viewBox="0 0 100 100" role="img" aria-label="${v}"><rect x="5" y="5" width="90" height="90" rx="18" fill="#fff" stroke="${v === B.RED_DANGO ? '#e0262c' : '#17161d'}" stroke-width="7"/>` +
    (PIPS[v] || []).map(([x, y]) => v === B.RED_DANGO ? RED_DANGO_MARK : `<circle cx="${x}" cy="${y}" r="9.5" fill="#17161d"/>`).join('') + '</svg>';

  const testLog = [];   // ヘッドレス確認用の記録（演出の3段もここに残す）
  const mark = (type, data) => {
    const e = Object.assign({ type, t: Math.round(performance.now()) }, data);
    testLog.push(e);
    if (window.__chiro && window.__chiro.onMark) window.__chiro.onMark(e); // 確認用（tests/fx-peek.html）
  };

  /* =================== 計測（Google Analytics 4。タグは index.html の head） =================== */
  const GA_ONI = { red: 'akaoni', blue: 'aooni', metal: 'metal' }; // 計測で送る鬼の名前
  function gaEvent(name, params) {
    if (typeof gtag !== 'function') return; // タグがないときは何もしない
    gtag('event', name, params);
  }

  /* =================== 画面切り替え =================== */
  function show(id) {
    for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
    if (id === 'screen-battle') startCamera(); else stopCamera();
  }

  /* =================== 保存（段階解放） =================== */
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 保存できなくても遊べる */ } }
  };
  // あおおに：あかおにを1回倒すと解放。鬼メタル：あおおにを1回倒すか、タイトルの裏技コマンドで解放。あかおには最初から
  const UNLOCK_KEY = { blue: 'chirotaro.unlock.blue', metal: 'chirotaro.unlock.metal' };
  const isOpen = k => !UNLOCK_KEY[k] || store.get(UNLOCK_KEY[k], false) === true;
  // 記録：これまでの最高ダメージ（1対戦の合計）と、家来ごとの累計の食べた数（出した目の合計）。対戦が終わるたびに更新
  const BEST_DMG_KEY = 'chirotaro.best.damage', EATEN_KEY = 'chirotaro.eaten.total';
  const UNLOCK_BY = { blue: 'red', metal: 'blue' }; // { 解放される鬼: 倒す鬼 }
  function unlock(k) { // 解放した（今回はじめて）なら true
    if (isOpen(k)) return false;
    store.set(UNLOCK_KEY[k], true);
    mark('unlock', { oni: k });
    return true;
  }

  /* =================== タイトル・階級えらび =================== */
  // 討伐確率の言いかえ（10%なら「10組で1組」、1%なら「100組で1組」）
  const rateCopy = r => r >= 10 ? `10組 いどんで<br>勝てるのは ${r / 10}組` : `100組 いどんで<br>勝てるのは ${r}組`;
  function openRank() {
    if (FORCE_ONI) return startBattle(FORCE_ONI);
    show('screen-title');
    // 鬼メタルは解放するまで出さない（名前も見せない）。あおおには鍵つきで見せる
    const kinds = Object.keys(B.ONI).filter(k => k !== 'metal' || isOpen(k));
    $('rank-cards').classList.toggle('three', kinds.length > 2);
    $('rank-cards').innerHTML = kinds.map(k => isOpen(k)
      ? `<button class="rank-card ${k}" data-oni="${k}"><img src="${ONI_IMG[k]}" alt=""><b>${B.ONI[k].name}</b>` +
        `<small>HP ${B.ONI[k].hp}</small><span class="rank-rate">討伐確率 <em>${B.ONI[k].rate}%</em></span><span class="rank-copy">${rateCopy(B.ONI[k].rate)}</span></button>`
      : `<button class="rank-card ${k} locked" data-oni="${k}" disabled aria-label="${B.ONI[k].name}（まだ いどめない）"><span class="rank-lock"><img src="${ONI_IMG[k]}" alt=""><i>🔒</i></span><b>${B.ONI[k].name}</b>` +
        `<small>HP ？？？</small><span class="rank-rate">まだ いどめない</span><span class="rank-copy">${B.ONI[UNLOCK_BY[k]].name}を<br>たおすと いどめる</span></button>`).join('');
    for (const b of $('rank-cards').querySelectorAll('button:not([disabled])')) b.onclick = () => startBattle(b.dataset.oni);
    $('rank').hidden = false;
    autoClick($('rank-cards').querySelector('button'));
  }
  $('btn-start').onclick = openRank;
  // 遊び方・撮影のコツ（チロモンと同じ：あそびかた／やくいちらんのタブ切り替え）
  function howtoTab(tab) {
    document.querySelectorAll('#howto-tabs button').forEach(b => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    $('howto-img-howto').hidden = tab !== 'howto'; $('howto-img-yaku').hidden = tab !== 'yaku';
    $('howto').querySelector('.howto-sheet').scrollTop = 0;
  }
  document.querySelectorAll('#howto-tabs button').forEach(b => { b.onclick = () => howtoTab(b.dataset.tab); });
  $('btn-howto').onclick = () => { howtoTab('howto'); $('howto').hidden = false; };
  $('howto-close').onclick = () => { $('howto').hidden = true; };

  /* =================== バトル =================== */
  let S = null;              // battle.js の状態
  let phase = 'off';         // wait（振るのを待つ）／reading（読み取り）／busy（演出中）／over
  let dispHp = 0;            // 画面に出している鬼のHP
  let auraLv = 0;            // オーラ：倍率×2なら桃太郎に薄いオーラ、×3なら桃太郎に激しいオーラ＋家来3人に薄いオーラ（一斉攻撃が終わるまで）
  // ステータス行：その周に各キャラが出した目・出目の合計・溜め・チェーン（⇧）・鬼に奪われた目の番号。{ id: { dice, sum, tame, chain, stolen } }。次の周の最初の目を読んだら空にする
  let rows = {}, rowsRound = 0, rowBackup = null;
  let taken = null;          // 鬼が最後に奪った目 { round, dice }（ターンの表示の横に並べる。次のターンも出したままで、鬼が新しく奪ったら差し替え、鬼が休んだら消す）
  // ⇧（太い中抜きの上向き矢印。フォントによって細く出るので絵で描く）
  const CHAIN_ARROW = '<svg viewBox="0 0 20 22" width="17" height="19"><path d="M10 1.5 L18.5 11 H13.5 V20.5 H6.5 V11 H1.5 Z" fill="#ff6fb1" stroke="#ffe0ef" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  function syncRows() { if (S && S.round !== rowsRound) {
    rows = {}; rowsRound = S.round;
    for (const w in S.asleep) rows[w] = { dice: S.rolled[w].dice, sum: B.sumOf(S.rolled[w].dice), tame: B.calc(S.rolled[w].dice).value }; // 休みの人の目（1・2・3）と ため（6）は残る。奪われても数値は変えない
  } }

  function buildParty() {
    $('party').innerHTML = [B.HERO].concat(B.PARTY).map(p => `<div class="member" data-id="${p.id}">` + (p.id === B.HERO.id ? '<div class="m-aura"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><div id="m-bonus" class="m-bonus" hidden></div>' : `<div class="m-reach" role="img" aria-label="1が出たら あぶない" hidden>⚠️${die(B.RED_DANGO)}</div>`) +
      `<img class="spr" src="assets/sprites/${p.sprite}-side-1.png" data-sprite="${p.sprite}" alt="${p.name}"></div>`).join('');
  }
  buildParty();
  // 立ちポーズを2枚で交互に（足ぶみ）
  let stepPose = 1;
  setInterval(() => {
    stepPose = 3 - stepPose;
    for (const img of document.querySelectorAll('#party .spr')) img.src = `assets/sprites/${img.dataset.sprite}-side-${stepPose}.png`;
  }, 520);
  // 画像は先に読んでおく
  for (const p of [B.HERO].concat(B.PARTY)) for (const k of [1, 2]) { const i = new Image(); i.src = `assets/sprites/${p.sprite}-side-${k}.png`; if (k === 1) new Image().src = `assets/sprites/${p.sprite}-front-1.png`; }

  // 赤・青は一行の方を向くよう左右反転した絵。鬼メタルは正面の絵のまま
  const ONI_IMG = { blue: 'assets/oni/oni-blue-flipped.png?v=2', red: 'assets/oni/oni-red-flipped.png?v=2', metal: 'assets/oni/oni-metal-transparent.png?v=1' };
  // 通信なしで遊べるように保存する絵のうち、画面を開いただけでは読み込まれないもの（offline.js が使う）
  window.OFFLINE_IMAGES = [...Object.values(ONI_IMG), 'assets/reset2.png?v=1',
    ...[B.HERO].concat(B.PARTY).flatMap(p => ['side-1', 'side-2', 'front-1', 'front-2'].map(k => `assets/sprites/${p.sprite}-${k}.png`))];
  const oniName = () => B.nameOf('oni', S ? S.oniKind : 'blue');
  let dispParty = 0;         // 画面に出している一行の共有HP（鬼の反撃が当たった瞬間に減らす）
  // 公正さの記録（結果画面に出す）：読み取れた目を捨てて読み直した回数
  let rereadCount = 0;
  let dispRound = 1;         // 画面に出しているターン（鬼の番の演出中は、まだその周のまま）

  function startBattle(kind) {
    $('rank').hidden = true;
    S = B.create({ oni: kind });
    dispHp = S.oniHp; dispParty = S.hp; rereadCount = 0;
    $('oni-max').textContent = S.oniMax;
    $('oni-img').src = ONI_IMG[S.oniKind]; $('oni-img').alt = oniName();
    $('oni-name').textContent = oniName();
    $('oni').className = 'oni ' + S.oniKind;
    $('field').className = 'field ' + S.oniKind; // 背景（あかおに＝夜の森、あおおに＝城の入り口、鬼メタル＝城内・玉座）
    $('oni').classList.remove('fled', 'defeated', 'win');
    $('party-max').textContent = S.hpMax;
    $('result').hidden = true; $('yaku-win').hidden = true; $('fx').innerHTML = '';
    show('screen-battle');
    mark('battle_start', { oni: S.oniKind, oniHp: S.oniHp });
    gaEvent('game_start', { oni: GA_ONI[S.oniKind] });
    auraLv = 0; rows = {}; rowsRound = S.round; rowBackup = null; dispRound = S.round; taken = null;
    talk('', '');
    nextStep();
  }

  // ヒフミで休んでいる家来（鬼の番の演出中は、まだその前のターンのまま）
  const isAsleep = id => dispRound === S.round && !!S.asleep[id];

  function renderAll(cursorWho) {
    const c = S && B.current(S);
    const who = cursorWho !== undefined ? cursorWho : c && c.who;
    $('round-tag').innerHTML = `ターン ${dispRound}` + (taken ? `<span class="rt-taken" aria-label="うばわれた目">${taken.dice.map(die).join('')}</span>` : '');
    setOniHp(dispHp, true);
    setPartyHp(dispParty, true);
    // 番の表示：その人が列から少し左へはみ出す（▼やハイライトの代わり）。鬼は少し前（右）へ出る
    for (const m of document.querySelectorAll('#party .member')) {
      m.classList.toggle('now', who === m.dataset.id && !S.over);
      m.classList.toggle('asleep', isAsleep(m.dataset.id));
      const hero = m.dataset.id === B.HERO.id;
      m.classList.toggle('aura', auraLv >= 3 && hero);
      m.classList.toggle('aura-soft', (auraLv === 2 && hero) || (auraLv >= 3 && !hero));
    }
    $('oni').classList.toggle('now', who === 'oni' && !S.over);
    // 桃太郎のところに、チェーンで溜まった倍率を「×2」で
    const mb = $('m-bonus');
    mb.hidden = !(S.chain > 0) || S.over;
    mb.textContent = '×' + B.multOf(S);
    const danger = phase === 'busy' ? null : B.reach(S); // あと1人で赤きびだんごがそろうとき、最後に振る人の横に出す
    for (const e of document.querySelectorAll('.m-reach')) e.hidden = e.parentNode.dataset.id !== danger;
    // ステータス行（家来3人）：「いぬ　⚀⚁⚂　12（溜め）　⇧」。休みの人は残っている目と💤。HPはその上に共有の1本だけ（目はその周のあいだ残す。鬼に奪われた目は印つき）
    $('stat-rows').innerHTML = B.PARTY.map(p => {
      const zzz = isAsleep(p.id), r = zzz && rowsRound !== S.round ? { dice: S.rolled[p.id].dice } : rows[p.id];
      const num = r && r.tame != null ? `<span class="st-eq">=</span><span class="st-n">${r.sum != null ? r.sum : B.sumOf(r.dice)}</span><span class="st-to">→</span><span class="st-n tame">${r.tame}</span>` : ''; // 「出目の合計（チェーンはこれで比べる）→ ため」。数値がないときは空（undefined を出さない）
      const yk = r ? yakuDice(r.dice) : [];
      const dice = r ? r.dice.map((v, i) => `<span class="sd${r.stolen === i ? ' stolen' : ''}${yk[i] ? ' yk' : ''}" data-i="${i}">${die(v)}</span>`).join('') : '';
      return `<div class="stat-row" data-id="${p.id}"><span class="st-name">${p.name}</span>` +
        `<span class="st-dice">${dice}</span><b class="st-sum">${zzz ? '<span class="st-zzz" role="img" aria-label="おやすみ">💤</span>' : num}</b>` +
        `<span class="st-chain">${r && r.chain ? `<i aria-label="チェーン">${CHAIN_ARROW}</i>` : ''}</span></div>`;
    }).join('');
  }
  // 役になっている目（薄いオーラを付ける）：ゾロ目・シゴロ・ヒフミ・ピンゾロは3つとも、目ありはペアの2つ、役なしはなし
  function yakuDice(dice) {
    const y = B.calc(dice).yaku;
    if (y.id === 'none') return [false, false, false];
    if (y.id === 'me') return dice.map(v => v === y.pair);
    return [true, true, true];
  }
  function setBar(numId, fillId, v, max, instant) {
    v = Math.max(0, v);
    $(numId).textContent = v;
    const fill = $(fillId), pct = v / max * 100;
    if (instant) { fill.style.transition = 'none'; fill.offsetWidth; } // eslint-disable-line no-unused-expressions
    fill.style.width = pct + '%';
    fill.classList.toggle('low', pct <= 25);
    if (instant) requestAnimationFrame(() => { fill.style.transition = ''; });
  }
  function setOniHp(v, instant) { dispHp = v; setBar('oni-hp', 'oni-hpfill', v, S.oniMax, instant); }
  function setPartyHp(v, instant) { dispParty = v; setBar('party-hp', 'party-hpfill', v, S.hpMax, instant); }

  // 上のウィンドウ：役（ゾロ目など）が出たときだけ、役名（main）と結果（sub）を出す。それ以外は非表示（場所は空けたまま）
  function talk(main, sub) {
    $('talk-main').innerHTML = main || '';
    $('talk-sub').innerHTML = sub || '';
    $('talk').classList.toggle('off', !main);
  }
  // 左下のウィンドウ：ボタンだけ（押せないもの・説明の文字は出さない）。title は使わない（誰の番かはキャラの位置で分かる）
  let cmdKey = '';
  function setCmd(title, items) {
    items = items.filter(i => !i.disabled && i.act);
    const key = items.map(i => i.label).join('|');
    if (key === cmdKey) { // 中身が同じなら作り直さない（0.3秒ごとの更新で押しそびれないように）。押したときの動作だけ差し替え
      $('cmd-list').querySelectorAll('button').forEach((b, k) => { b.onclick = items[k].act || null; });
      return;
    }
    cmdKey = key;
    const first = items.findIndex(i => !i.disabled && i.act);
    $('cmd-list').innerHTML = items.map((it, k) => `<button class="cmd-btn${k === first ? ' main' : ''}${it.cls ? ' ' + it.cls : ''}">${it.label}</button>`).join('');
    $('cmd-list').querySelectorAll('button').forEach((b, k) => { b.onclick = items[k].act || null; });
    if (first >= 0) autoClick($('cmd-list').querySelectorAll('button')[first]);
  }

  const turnName = c => c.who === 'oni' ? oniName() : B.nameOf(c.who);
  const turnTitle = c => `${turnName(c)}の ばん！`;
  // カメラ枠の上の案内（読み取りの状態など）
  function guide(main, sub) { $('stage-ask').innerHTML = (main || '') + (sub ? `<small>${sub}</small>` : ''); }

  // 次の手順へ：家来が振る → 桃太郎の号令（ボタン）→ 鬼が奪う（自動）→ 鬼の反撃（自動）→ 次のターン
  function nextStep() {
    if (S.over) return finish();
    const c = B.current(S);
    if (c.kind === 'steal') return oniSteal();
    if (c.kind === 'counter') return oniCounter();
    if (c.kind === 'rest') return oniRest();
    phase = 'wait';
    $('btn-reset').disabled = false;
    stopReading();
    rowBackup = null; dispRound = S.round;
    renderAll();
    guide('');
    cmdKey = '';
    if (c.kind === 'attack') {
      pause('⚔️ ももたろうの ごうれいで<br>いっせいこうげき！');
      return setCmd(turnTitle(c), [{ label: 'こうげき', act: partyAttack }]);
    }
    pause('🎲 サイコロを ふったら<br>「よみとる」を おしてね');
    setCmd(turnTitle(c), [{ label: 'よみとる', act: beginReading }]);
  }
  function pause(html) { $('stage-pause').hidden = false; $('stage-pause').innerHTML = html; }
  function busy(html) { // 演出中：ボタンを消してカメラ枠に一言
    phase = 'busy';
    $('btn-reset').disabled = true; // 演出の途中では RESET できない
    stopReading();
    pause(html);
    setCmd('', []);
    guide('');
  }

  /* ---------- 読み取り（チンチロモンスターの仕組みをそのまま） ---------- */
  const INTERVAL = 300, SHOT_WIDTH = 1280, SHOT_FRAMES = 3, SHOT_GAP = 110, TAP_HINT_AFTER = 1500;
  const vote = new Vote(5, 3), stab = new Stabilizer();
  let held = null, stable = null, confirmed = null, latest = null, rereads = 0, still = null, shooting = false, unknownSince = 0, showDebug = true, lockUntil = 0;
  const reading = () => phase === 'reading';

  function stopReading() {
    leaveStill();
    octx.clearRect(0, 0, overlay.width, overlay.height);
    $('chips').hidden = true;
  }
  function beginReading() {
    if (phase !== 'wait') return;
    vote.reset(); stab.reset(); stable = null; latest = null; confirmed = null; rereads = 0; unknownSince = 0; held = null;
    leaveStill();
    phase = 'reading';
    lockUntil = performance.now() + 1200;
    talk('', ''); // 読み取り中は、カメラ枠に重なる青枠を出さない
    $('stage-pause').hidden = true;
    renderRead();
  }
  function judge(r) {
    if (!r) return { ok: false, reason: 'よみとり中…（サイコロを うつしてね）', wait: true };
    const n = r.dice.length;
    if (r.unknown.length) return { ok: false, reason: r.unknown.some(u => u.multi) ? 'くっついて見える所があります（オレンジの「？×2」）' : r.unknown.some(u => u.edge) ? '画面のはしで切れているサイコロがあります' : '読めない目があります（オレンジの「？」）' };
    if (n === 0) return { ok: false, reason: 'サイコロが見つかりません' };
    if (n < DICE) return { ok: false, reason: `サイコロが${n}個しか読めていません（${DICE}個とも映してね）` };
    if (n > DICE) return { ok: false, reason: `サイコロが${n}個に見えます（${DICE}個だけ映してね）` };
    return { ok: true };
  }
  function renderRead() {
    if (!reading()) return;
    const c = B.current(S), title = turnTitle(c);
    const manualBtn = { label: '✏️ 目を入力', act: openManual };
        if (AUTO && !confirmed) { // ヘッドレス確認用：次の目を入れる
      const d = AUTO.shift();
      if (!d) { guide('（自動入力の目が足りません）'); return; }
      confirmed = { dice: d.map(v => ({ value: v, manual: true })), unknown: [] };
    }
    if (confirmed) {
      const vals = confirmed.dice.map(d => d.value);
      guide(`<span class="ask-dice">${vals.map(die).join('')}</span> を よみとった！`);
      { // 読み取った目をその人の行へ（チェーンは攻撃したときに付く）。新しい周の最初の目で、前の周の行（奪われた印も）を消す
        if (!rowBackup) { syncRows(); rowBackup = { who: c.who, row: rows[c.who] }; }
        rows[c.who] = Object.assign({}, rows[c.who], { dice: vals, sum: B.sumOf(vals), tame: B.calc(vals).value });
        renderAll();
      }
      $('chips').hidden = true;
      return setCmd(title, [{ label: 'たべる', cls: 'eat', act: () => act(vals) },
        { label: 'よみとる', act: reread }]);
    }
    if (!camera.on) {
      guide(camera.error ? 'カメラが つかえません' : 'カメラを じゅんび中…', camera.error ? '「✏️ 目を入力」で 手で入力して あそべます' : '');
      return setCmd(title, camera.error || MANUAL ? [manualBtn] : [{ label: 'カメラ じゅんび中…', disabled: true }]);
    }
    const cur = held ? held.reading : still ? still.reading : stable;
    const j = still && !cur ? { ok: false, reason: '📸 よみとり中…', wait: true } : judge(cur);
    const shown = (cur ? cur.dice.map(d => die(d.value)).join('') : '') + (cur && cur.unknown.length ? '　？' : '');
    let main, sub = '';
    if (still && still.shaky) { main = '📸 ぶれたかもしれません'; sub = 'サイコロを動かさずに、もう一度 映像をタップしてね'; }
    else {
      main = (j.wait && rereads && !still ? 'よみなおし中…' : j.reason) + (shown ? `　<span class="ask-dice">${shown}</span>` : '');
      sub = j.wait && rereads && !still ? 'カメラの角度や距離を少し変えると、読み直しやすくなります'
        : j.wait ? 'サイコロ3個が ぜんぶ画面に入るように。うまく読めないときは 映像をタップ'
          : still && still.hints.length ? `タップ ${still.hints.length}か所を手がかりに読みました` : '';
      const unk = cur && cur.unknown.length > 0;
      if (unk && (still || (unknownSince && performance.now() - unknownSince > TAP_HINT_AFTER))) sub = '<b>サイコロの真ん中あたりをタップしてみて</b>（3個とも）';
    }
    guide(main, sub);
    renderChips(cur);
    setCmd(title, [{ label: 'よみとり中…', disabled: true }].concat(MANUAL ? [manualBtn] : []));
  }
  // 読み取れた目を捨てるところ（再読み取りボタン・映像のタップ・タップを消す）で呼ぶ。まだ読めていないときの撮り直しは数えない
  function countReread() { if (confirmed) { rereadCount++; mark('reread', { count: rereadCount }); } }
  function reread() {
    if (!reading()) return;
    countReread();
    confirmed = null; stable = null; latest = null; unknownSince = 0; held = null;
    leaveStill(); vote.reset(); stab.reset();
    rereads++;
    if (rowBackup) { if (rowBackup.row) rows[rowBackup.who] = rowBackup.row; else delete rows[rowBackup.who]; rowBackup = null; renderAll(); }
    renderRead();
  }

  // 目の数チップ（「？」に目を入れる近道。チンチロモンスターと同じ）
  let chipSrc = null, chipKey = '';
  function renderChips(cur) {
    const box = $('chips');
    const unk = cur && reading() ? cur.unknown.filter(u => !u.multi) : [];
    chipSrc = cur;
    if (!unk.length || (cur.dice.length + cur.unknown.length !== DICE && !held)) { box.hidden = true; box.innerHTML = ''; chipKey = ''; return; }
    box.hidden = false;
    const key = unk.map(u => cur.unknown.indexOf(u) + ':' + u.pips.length).join(',');
    if (key === chipKey) return;
    chipKey = key;
    box.innerHTML = unk.map(u => {
      const n = u.pips.length, ui = cur.unknown.indexOf(u);
      return `<div class="chip-row"><span>？${'①②③'[ui]} の目は</span>` +
        [1, 2, 3, 4, 5, 6].map(v => `<button data-u="${ui}" data-v="${v}" class="${v === n ? 'guess' : ''}${v === 1 ? ' one' : ''}">${v}</button>`).join('') + '</div>';
    }).join('');
    for (const b of box.querySelectorAll('button')) b.onclick = e => { e.stopPropagation(); pickChip(chipSrc, +b.dataset.u, +b.dataset.v); };
  }
  function pickChip(cur, ui, v) {
    if (!reading() || !cur) return;
    const u = cur.unknown[ui]; if (!u) return;
    const r = Object.assign({}, cur, { dice: cur.dice.concat([{ value: v, manual: true, pips: u.pips, box: u.box, center: [u.box[0] + u.box[2] / 2, u.box[1] + u.box[3] / 2], size: 0 }]),
      unknown: cur.unknown.filter((x, i) => i !== ui) });
    held = { reading: r };
    if (judge(r).ok) { confirmed = r; held = null; }
    renderRead();
  }

  // 目を手で入力
  let manualPick = [0, 0, 0];
  function openManual() {
    manualPick = [0, 0, 0];
    $('manual-rows').innerHTML = [0, 1, 2].map(k => `<div class="manual-row"><span>${k + 1}こめ</span>` +
      [1, 2, 3, 4, 5, 6].map(v => `<button data-k="${k}" data-v="${v}">${die(v)}</button>`).join('') + '</div>').join('');
    for (const b of $('manual-rows').querySelectorAll('button')) b.onclick = () => {
      manualPick[+b.dataset.k] = +b.dataset.v;
      for (const x of $('manual-rows').querySelectorAll(`button[data-k="${b.dataset.k}"]`)) x.classList.toggle('on', x === b);
      $('manual-ok').disabled = manualPick.includes(0);
    };
    $('manual-ok').disabled = true;
    $('manual').hidden = false;
  }
  $('manual-ok').onclick = () => {
    $('manual').hidden = true;
    if (!reading() || manualPick.includes(0)) return;
    leaveStill();
    confirmed = { dice: manualPick.map(v => ({ value: v, manual: true })), unknown: [] };
    renderRead();
  };
  $('manual-cancel').onclick = () => { $('manual').hidden = true; };

  /* ---------- 1ラウンドの手順（計算は battle.js、ここは見せ方） ---------- */
  // 1. 家来が溜める（きびだんごを食べる）。1・1・1 なら即勝ち（battle.js の PARTY_PINZORO_WINS）
  async function act(vals) {
    if (phase !== 'reading') return;
    busy('🍡 パワーを ためている…');
    const ev = B.roll(S, vals);
    rowBackup = null;
    if (ev.chainUp) rows[ev.who].chain = true;
    if (ev.mult > 1 && ev.mult !== auraLv && !ev.instant) { auraLv = ev.mult; mark('aura', { level: auraLv }); }
    mark('event', { who: ev.who, kind: ev.kind, round: ev.round, dice: ev.dice, sum: ev.sum, tame: ev.tame, yaku: ev.yaku.name, chain: ev.chain, chainUp: ev.chainUp, instant: ev.instant });
    renderAll(ev.who);
    if (ev.chainUp) $('m-bonus').animate([{ transform: 'scale(1.8)' }, { transform: 'scale(1)' }], { duration: T(450), easing: 'ease-out' });
    if (ev.flee) { // 鬼メタル戦のピンゾロ：おどろいて逃げる（勝ちでも負けでもない）
      talk('ピンゾロ', `${oniName()}は 逃げてしまった！`);
      await yakuWindow('ピンゾロ！', true);
      await gulpFx(ev.who, ev.tame);
      await fleeFx();
      return finish();
    }
    if (ev.instant) {
      talk('ピンゾロ', '');
      await yakuWindow('ピンゾロ！', true);
      await gulpFx(ev.who, ev.tame);
      const spr = document.querySelector(`#party .member[data-id="${ev.who}"] .spr`);
      spr.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-24px) scale(1.06)' }, { transform: 'translateX(0)' }], { duration: T(420), easing: 'ease-out' });
      const b = burstFx(ev.who);
      setOniHp(0);
      await Promise.all([b, pop('いちげき!!', 'dmg')]);
      return finish();
    }
    if (ev.yakuId !== 'none') { // 役が出たときだけ：役名 → 溜めの数と休みの効果
      talk(ev.yaku.name, tameNote(ev));
      await yakuWindow(ev.yakuId === 'me' ? '目あり！' : ev.yaku.name + '！', ev.special);
    }
    await gulpFx(ev.who, ev.tame);
    if (ev.revenge) await revengeFx(ev);
    if (ev.yakuId === 'shigoro') await pop('⚡おに 1かい やすみ', 'note');
    if (ev.yakuId === 'hifumi') { const m = rectIn(document.querySelector(`#party .member[data-id="${ev.who}"] .spr`)); await pop('💤つぎは おやすみ', 'note', 0, { x: m.x - m.w, y: m.cy }); }
    nextStep();
  }
  // 奪い返し：前のターンに奪われた目と同じ目を出した → その役の値だけ一行のHPが回復
  async function revengeFx(ev) {
    const rv = ev.revenge;
    mark('revenge', { who: ev.who, dice: rv.dice, value: rv.value, from: rv.from, to: rv.to });
    talk('うばいかえし！', `<span class="talk-dice">${rv.dice.map(die).join('')}</span>を とりかえして HP ${rv.value} かいふく`);
    await yakuWindow('うばいかえし！', true, rv.dice);
    const sprs = [...document.querySelectorAll('#party .spr')], ps = [];
    for (const m of sprs) {
      const r = rectIn(m), ring = el('fx-ring heal', r.cx, r.cy);
      ps.push(anim(ring, [{ transform: 'translate(-50%,-50%) scale(.2)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(1.1)', opacity: 0 }], 520).then(() => ring.remove()));
    }
    const p = rectIn($('party'));
    ps.push(pop('+' + rv.value, 'heal', 0, { x: p.x - p.w * 0.6, y: p.cy }));
    setPartyHp(rv.to);
    await Promise.all(ps);
  }
  function tameNote(ev) {
    const [a, b, c] = ev.dice;
    if (ev.yakuId === 'zorome') return `${a + b + c} の 3ばいで ため ${ev.tame}`;
    if (ev.yakuId === 'shigoro') return `15 の 2ばいで ため ${ev.tame}・おには 1かい やすみ`;
    if (ev.yakuId === 'hifumi') return `ため ${ev.tame}・${B.nameOf(ev.who)}は つぎの ターン おやすみ`;
    return `（${ev.yaku.pair}＋${ev.yaku.me}）の 2ばいで ため ${ev.tame}`;
  }
  // 2. 桃太郎の号令で、4人全員が鬼のところまで行って一斉攻撃
  async function partyAttack() {
    if (phase !== 'wait') return;
    busy('⚔️ いっせいこうげき！');
    talk('', '');
    const ev = B.attack(S);
    mark('event', { who: ev.who, kind: ev.kind, round: ev.round, parts: ev.parts, charge: ev.charge, mult: ev.mult, dmg: ev.dmg, from: ev.from, to: ev.to });
    renderAll(ev.who);
    const hero = rectIn(document.querySelector('#party .member[data-id="momotaro"] .spr'));
    // ためた数だけ。倍率（×2・×3）は良い効果なので大きく光らせる
    await pop(`${ev.charge}` + (ev.mult > 1 ? `<span class="pop-mult m${ev.mult}">×${ev.mult}</span>` : ''), 'note charge', 0, { x: hero.x - hero.w * 1.1, y: hero.y + hero.h * 0.95 });
    const big = ev.mult === B.CHAIN_MULT[B.CHAIN_MULT.length - 1]; // 最大チェーン（×3）だけの特別演出（カットイン・鬼の顔のきのこ雲・ぎざぎざの特大ダメージ）
    if (big) await cutInFx();
    await rushFx(() => {
      setOniHp(ev.to);
      return big ? Promise.all([blastFx(), bigDamage(ev.dmg)]) : pop(ev.dmg, 'dmg');
    }, Math.min(ev.mult, 3));
    nextStep();
  }
  // 3'. シゴロが出たターン：鬼はしびれて動けない（奪う・反撃なし）
  async function oniRest() {
    busy(`⚡ ${oniName()}は しびれて うごけない！`);
    const ev = B.rest(S);
    taken = null; // このターン鬼は目を作っていない（奪い返しの対象もなし）
    mark('event', { who: 'oni', kind: ev.kind, round: ev.round });
    renderAll('');
    const oi = $('oni-img'), o = oniBody();
    oi.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)', filter: 'brightness(1.6)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(0)' }], { duration: T(110), iterations: 10 });
    await pop('⚡しびれて おやすみ', 'note', 0, { x: Math.max(o.x, 130), y: o.y });
    await wait(250);
    nextStep();
  }
  // 3. 鬼が一人1つずつ奪う。3つとも1なら赤きびだんごの即負け
  async function oniSteal() {
    busy(`👹 ${oniName()}が 目を うばった！`);
    const ev = B.steal(S);
    mark('event', { who: 'oni', kind: ev.kind, round: ev.round, dice: ev.dice, picks: ev.picks.map(p => p.who + p.i), redDango: ev.redDango });
    renderAll('oni');
    await stealFx(ev);
    if (ev.redDango) {
      talk('あかい きびだんご', `<span class="talk-dice">${ev.dice.map(die).join('')}</span>が そろってしまった…`);
      await yakuWindow('あかい きびだんご！', true);
      await anim($('oni-img'), [{ transform: 'scale(1)' }, { transform: 'scale(1.14)' }, { transform: 'scale(1)' }], 700);
      await defeatFx();
    }
    nextStep();
  }
  // 4. 鬼の反撃：奪った目の役 → 全体攻撃で共有HPを削る
  async function oniCounter() {
    busy(`👹 ${oniName()}の はんげき！`);
    const ev = B.counter(S);
    mark('event', { who: 'oni', kind: ev.kind, round: ev.round, dice: ev.dice, yaku: ev.yaku.name, value: ev.value, from: ev.from, to: ev.to, sleeps: ev.sleeps });
    renderAll('oni');
    const isYaku = ev.yakuId !== 'none';
    if (isYaku) talk(ev.yaku.name, '');               // 役が出たときだけ：役名 → 結果
    await yakuWindow(ev.yaku.name, ev.special, ev.dice);
    await sweepFx(ev);
    if (isYaku) talk(ev.yaku.name, `ぜんたいに ${ev.value} ダメージ` + (ev.sleeps ? `・${B.nameOf(ev.sleeps)}は つぎの ターン おやすみ` : ''));
    if (ev.sleeps) { // 鬼のシゴロ：いぬが次のターン休み
      const m = rectIn(document.querySelector(`#party .member[data-id="${ev.sleeps}"] .spr`));
      await pop('💤つぎは おやすみ', 'note', 0, { x: m.x - m.w, y: m.cy });
    }
    if (S.over) await defeatFx();
    nextStep();
  }

  /* ---------- 演出（3段：役名ウィンドウ → 対象中心のエフェクト → 数字ポップ） ---------- */
  const fx = $('fx');
  function rectIn(el) { // フィールドの中での位置
    const f = $('field').getBoundingClientRect(), r = el.getBoundingClientRect();
    return { x: r.left - f.left, y: r.top - f.top, w: r.width, h: r.height, cx: r.left - f.left + r.width / 2, cy: r.top - f.top + r.height / 2 };
  }
  const oniBody = () => { const r = rectIn($('oni-img')); return { x: r.x + r.w * 0.5, y: r.y + r.h * 0.48, r }; };
  function el(cls, x, y, html) {
    const e = document.createElement('div');
    e.className = cls; e.style.left = x + 'px'; e.style.top = y + 'px';
    if (html != null) e.innerHTML = html;
    fx.appendChild(e);
    return e;
  }
  // 終わりは finished か時間切れの早い方（タブが裏に回ってアニメーションが止まっても進行は止めない）
  const anim = (e, frames, ms, opt) => {
    const o = Object.assign({ duration: T(ms), easing: 'ease-out', fill: 'forwards' }, opt), a = e.animate(frames, o);
    return Promise.race([a.finished.catch(() => {}), sleep(o.duration + (o.delay || 0) + 60)]);
  };

  // 第1段：役名ウィンドウ（通常 約0.8秒／特別役 約1.5秒。タップでスキップ。この間ほかの演出は始めない）
  let yakuSkip = null;
  function yakuWindow(text, special, dice) {
    const w = $('yaku-win');
    w.innerHTML = (dice ? `<span class="talk-dice">${dice.map(die).join('')}</span> ` : '') + text;
    w.className = 'yaku-win' + (special ? ' special' : '');
    w.hidden = false;
    mark('anim1_yaku', { text, ms: special ? YAKU_SPECIAL_MS : YAKU_MS });
    return new Promise(res => {
      const done = () => { clearTimeout(tm); yakuSkip = null; w.hidden = true; res(); };
      const tm = setTimeout(done, T(special ? YAKU_SPECIAL_MS : YAKU_MS));
      yakuSkip = done;
    });
  }
  $('field').addEventListener('click', () => { if (yakuSkip) yakuSkip(); });

  const COLORS = { inu: ['#fff', '#ffe27a'], saru: ['#ffb347', '#fff1a8'], kiji: ['#7dff9a', '#d8ffb0'] };
  // 溜め（役の値）と同じ数の きびだんごを、桃太郎が上から落とし、家来がぱくぱく続けて食べる（横の数字が1つずつ増える）
  const DANGO_MS = 80, GULP_MAX_MS = 1700; // 1個ごとの間隔。数が多いとき（最大54個）は全体が GULP_MAX_MS に収まるように速くする
  async function gulpFx(who, count) {
    mark('anim_gulp', { who, count });
    const gap = Math.min(DANGO_MS, GULP_MAX_MS / count), sprOf = id => document.querySelector(`#party .member[data-id="${id}"] .spr`);
    const m = sprOf(who), hero = sprOf(B.HERO.id), r = rectIn(m), h = rectIn(hero);
    const mouth = { x: r.x + r.w * 0.3, y: r.y + r.h * 0.47 }, hand = { x: h.x + h.w * 0.15, y: h.y + h.h * 0.62 };
    const num = el('fx-count', mouth.x - r.w * 0.9, r.y + r.h * 0.3, '');
    const munch = m.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.1, .93)' }, { transform: 'scale(1)' }], { duration: T(DANGO_MS * 2), iterations: Infinity });
    const toss = hero.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-5px) rotate(-5deg)' }, { transform: 'translateY(0)' }], { duration: T(DANGO_MS * 3), iterations: Infinity });
    const dx = hand.x - mouth.x, dy = hand.y - mouth.y, fall = 300 + Math.min(260, -dy * 0.8), eats = []; // 遠い人ほど落ちる時間が長い
    for (let k = 0; k < count; k++) {
      const d = el('fx-ball c' + k % 3, mouth.x, mouth.y), out = -r.w * (0.25 + Math.random() * 0.45), at = (x, y, s) => `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(${s})`;
      eats.push(anim(d, [{ transform: at(dx, dy, 0.6), opacity: 0, easing: 'ease-out' }, { transform: at(dx + out * 0.6, dy - 12, 1.1), opacity: 1, offset: 0.2, easing: 'ease-in' }, // ぽいっと放る → 落ちる
        { transform: at(out, -r.h * 0.12, 1.1), opacity: 1, offset: 0.85 }, { transform: at(0, 0, 0.4), opacity: 1 }], fall, { delay: T(k * gap), easing: 'linear' }).then(() => { d.remove(); num.textContent = Math.max(+num.textContent, k + 1); }));
    }
    await Promise.all(eats);
    munch.cancel(); toss.cancel();
    num.textContent = count;
    await anim(num, [{ transform: 'translate(-50%,-50%) scale(1)' }, { transform: 'translate(-50%,-50%) scale(1.6)', offset: 0.4 }, { transform: 'translate(-50%,-50%) scale(1.2)' }], 320);
    num.remove();
  }
  // 攻撃が当たったとき：鬼を中心に粒子と光の輪（色は家来ごと）
  async function burstFx(who) {
    mark('anim2_fx', { who, style: 'burst' });
    const o = oniBody(), [c1, c2] = COLORS[who];
    const ring = el('fx-ring', o.x, o.y); ring.style.borderColor = c1;
    const ps = [];
    for (let i = 0; i < 16; i++) {
      const a = Math.PI * 2 * i / 16 + Math.random() * 0.3, dist = 50 + Math.random() * 70;
      const p = el('fx-spark', o.x, o.y); p.style.background = i % 2 ? c1 : c2;
      ps.push(anim(p, [{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(a) * dist}px), calc(-50% + ${Math.sin(a) * dist}px)) scale(.3)`, opacity: 0 }], 560).then(() => p.remove()));
    }
    $('oni-img').animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(0)' }], { duration: T(320) });
    await Promise.all([anim(ring, [{ transform: 'translate(-50%,-50%) scale(.2)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(1.7)', opacity: 0 }], 560).then(() => ring.remove())].concat(ps));
  }
  // 一斉攻撃：家来（ヒフミで休みの家来をのぞく）が鬼のところまで走り、煙の中で袋だたき。そのあいだ桃太郎は上へ飛んで見えなくなり、
  // 袋だたきが終わったところで真上から落ちてきて最後の一撃。level＝倍率（大きいほど煙も長さも大きい）。桃太郎の一撃で onHit（数字とHP）
  const RUSH = { inu: [0.58, 0.72], kiji: [0.30, 0.00], saru: [0.74, 0.50], momotaro: [0.55, 0.22] }; // 鬼の絵の中での行き先（左右・上下の割合）
  async function rushFx(onHit, level) {
    mark('anim2_fx', { who: 'party', style: 'brawl' + level });
    const oi = $('oni-img'), orc = rectIn(oi), o = oniBody();
    const all = B.ORDER.filter(id => !S.asleep[id]).concat(B.HERO.id).map(id => {
      const m = document.querySelector(`#party .member[data-id="${id}"] .spr`), r = rectIn(m), g = document.createElement('img');
      g.src = m.src; g.className = 'fx-hero';
      Object.assign(g.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', zIndex: id === B.HERO.id ? 10 : 9 });
      const tx = orc.x + orc.w * RUSH[id][0] - r.x, ty = orc.y + orc.h * RUSH[id][1] - r.y;
      return { id, m, g, r, tx, ty, at: (deg, dx) => `translate(${tx + (dx || 0)}px, ${ty}px) rotate(${deg}deg) scale(1.15)` };
    });
    for (const x of all) { fx.appendChild(x.g); x.m.style.visibility = 'hidden'; }
    const hero = all[all.length - 1], run = all.slice(0, -1);
    if (auraLv >= 3) hero.g.classList.add('aura-run'); // オーラは走る桃太郎・家来について行く
    if (auraLv === 2) hero.g.classList.add('aura-soft-run');
    if (auraLv >= 3) for (const x of run) x.g.classList.add('aura-soft-run');
    auraLv = 0; document.querySelectorAll('#party .member').forEach(m => m.classList.remove('aura', 'aura-soft'));
    const mb = $('m-bonus'); mb.style.visibility = 'hidden'; // 桃太郎が見えないあいだは倍率の数字も出さない（一撃で戻す）
    // 桃太郎：かがんでから、画面の上へ飛び上がって見えなくなる（家来が走り出すのと同時）
    const sky = -(hero.r.y + hero.r.h * 1.6), heroX = hero.tx; // 画面の上の外。落ちるときは鬼の真上から
    const jump = anim(hero.g, [{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: 'translate(0, 6px) scale(1.08, .86)', opacity: 1, offset: 0.25 },
      { transform: `translate(${heroX * 0.35}px, ${sky * 0.6}px) rotate(-12deg) scale(1)`, opacity: 1, offset: 0.7 }, { transform: `translate(${heroX * 0.5}px, ${sky}px) rotate(-20deg) scale(.9)`, opacity: 0 }], 560, { easing: 'ease-in' });
    await Promise.all(run.map((x, k) => anim(x.g, [{ transform: 'translate(0,0)' }, { transform: x.at(0, 14) }], 340, { delay: T(k * 60), easing: 'ease-in-out' })).concat(jump));
    await brawlFx(run, o, orc, level);
    // 真上から落ちてきて、とどめの一撃
    mark('anim_dive', { spin: level >= 3 });
    const fall = level >= 3 // ×3：高速で横回転（コマのように）しながら降りてくる
      ? anim(hero.g, [{ transform: `translate(${heroX}px, ${sky}px) rotateY(0deg) scale(1.15)`, opacity: 1 }, { transform: `translate(${heroX}px, ${hero.ty - 30}px) rotateY(1980deg) scale(1.15)`, opacity: 1, offset: 0.85 },
        { transform: `translate(${heroX}px, ${hero.ty}px) rotateY(2160deg) scale(1.15)`, opacity: 1 }], 560, { easing: 'ease-in' })
      : anim(hero.g, [{ transform: `translate(${heroX}px, ${sky}px) rotate(180deg) scale(1.15)`, opacity: 1 }, { transform: `translate(${heroX}px, ${hero.ty - 30}px) rotate(330deg) scale(1.15)`, opacity: 1, offset: 0.8 },
        { transform: `translate(${heroX}px, ${hero.ty}px) rotate(360deg) scale(1.15)`, opacity: 1 }], 380, { easing: 'ease-in' });
    if (level >= 3) hero.g.classList.add('spin');
    for (let i = 0; i < 3; i++) { // 落ちる軌跡の線
      const ln = el('fx-fall', orc.x + orc.w * RUSH.momotaro[0] + hero.r.w / 2 + (i - 1) * hero.r.w * 0.28, 0);
      ln.style.height = Math.max(20, hero.r.y + hero.ty) + 'px';
      anim(ln, [{ transform: 'scaleY(0)', opacity: .9 }, { transform: 'scaleY(1)', opacity: .9, offset: 0.6 }, { transform: 'scaleY(1)', opacity: 0 }], 460, { delay: T(60 + i * 40), fill: 'both' }).then(() => ln.remove());
    }
    await fall;
    const slash = el('fx-slash', o.x + orc.w * 0.05, o.y - orc.h * 0.1);
    const sl = anim(slash, [{ transform: 'translate(-50%,-50%) rotate(-80deg) scale(.6)', opacity: 0 }, { transform: 'translate(-50%,-50%) rotate(-50deg) scale(1)', opacity: 1, offset: 0.45 },
      { transform: 'translate(-50%,-50%) rotate(-35deg) scale(1.08)', opacity: 0 }], 300).then(() => slash.remove());
    await anim(hero.g, [{ transform: hero.at(0) }, { transform: hero.at(-30, -6) }], 120, { easing: 'ease-in' });
    oi.classList.add('flash');
    mb.style.visibility = '';
    const hit = onHit();
    await wait(70); oi.classList.remove('flash');
    await sl;
    await Promise.all(all.map(x => anim(x.g, [{ transform: x === hero ? x.at(-30, -6) : x.at(0, 14) }, { transform: 'translate(0,0) rotate(0) scale(1)' }], 280, { easing: 'ease-in-out' })));
    for (const x of all) { x.g.remove(); x.m.style.visibility = ''; }
    await hit;
  }
  // ---- 一斉攻撃の煙。アニメのような白い煙のかたまりを canvas に描く ----
  // フィールドと同じ大きさの canvas を重ね、ms のあいだ draw(c, 進み具合0〜1, 経過ms) を毎コマ呼ぶ
  async function canvasFx(ms, z, draw) {
    const f = $('field'), w = f.clientWidth, h = f.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
    const cv = document.createElement('canvas'), c = cv.getContext('2d');
    cv.width = w * dpr; cv.height = h * dpr;
    Object.assign(cv.style, { left: 0, top: 0, width: w + 'px', height: h + 'px', zIndex: z });
    fx.appendChild(cv);
    const clock = cv.animate([{ opacity: 1 }, { opacity: 1 }], { duration: T(ms), fill: 'forwards' }); // 時計がわり
    let on = true;
    const frame = () => {
      if (!on) return;
      const k = Math.min(1, (clock.currentTime || 0) / T(ms));
      c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
      draw(c, k, k * ms, w, h);
      requestAnimationFrame(frame);
    };
    frame();
    await Promise.race([clock.finished.catch(() => {}), sleep(T(ms) + 60)]);
    on = false; cv.remove();
  }
  // 煙のかたまり：まず全部の丸をふちの色で大きめに描き、その上に影→明るい面を重ねる（丸どうしがつながって1つの雲に見える）
  const SMOKE = { white: ['#7a6a60', '#d8c6b6', '#fff7ea'], pink: ['#b0607a', '#f4b6c8', '#ffe6ee'] }; // ふち・影・明るい面
  function drawSmoke(c, puffs, tone) {
    const [edge, shade, lit] = SMOKE[tone || 'white'];
    const disc = (x, y, r, col) => { if (r <= 0) return; c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); };
    for (const p of puffs) disc(p.x, p.y, p.r > 1 ? p.r + 2.5 : 0, edge);
    for (const p of puffs) { disc(p.x, p.y, p.r, shade); disc(p.x - p.r * 0.06, p.y - p.r * 0.13, p.r * 0.87, lit); }
  }
  // 桃のマーク（中心 x, y・大きさ s）：ハート形の実に、割れ目の線と葉っぱ2枚
  function drawPeach(c, x, y, s) {
    c.save(); c.translate(x, y);
    c.lineJoin = 'round'; c.lineWidth = Math.max(2, s * 0.07); c.strokeStyle = '#8a2c45';
    c.fillStyle = '#5fae3a';
    for (const k of [-1, 1]) { c.beginPath(); c.ellipse(k * s * 0.2, -s * 0.5, s * 0.24, s * 0.11, k * -0.5, 0, Math.PI * 2); c.fill(); c.stroke(); }
    const g = c.createRadialGradient(-s * 0.2, -s * 0.15, s * 0.05, 0, 0, s * 0.6);
    g.addColorStop(0, '#fff2f5'); g.addColorStop(0.45, '#ffa4bd'); g.addColorStop(1, '#f2607f');
    c.fillStyle = g; c.beginPath();
    c.moveTo(0, -s * 0.36);
    c.bezierCurveTo(s * 0.3, -s * 0.62, s * 0.62, -s * 0.25, s * 0.5, s * 0.08);
    c.bezierCurveTo(s * 0.4, s * 0.36, s * 0.12, s * 0.5, 0, s * 0.56);
    c.bezierCurveTo(-s * 0.12, s * 0.5, -s * 0.4, s * 0.36, -s * 0.5, s * 0.08);
    c.bezierCurveTo(-s * 0.62, -s * 0.25, -s * 0.3, -s * 0.62, 0, -s * 0.36);
    c.fill(); c.stroke();
    c.beginPath(); c.moveTo(0, -s * 0.3); c.quadraticCurveTo(-s * 0.12, s * 0.1, 0, s * 0.5); c.stroke(); // 割れ目
    c.restore();
  }
  const easeOut = k => 1 - Math.pow(1 - Math.max(0, Math.min(1, k)), 3);
  // 煙の中でもくもくと袋だたき：煙がわき続け、4人は中に入ったまま時々1人ずつ飛び出し、当たるたびに光とドカ・バキ
  const BRAWL = { 1: { ms: 1000, size: 0.8, hits: 4 }, 2: { ms: 1350, size: 0.95, hits: 6 }, 3: { ms: 1900, size: 1.12, hits: 9 } }; // 倍率ごとの長さ・煙の大きさ・ヒット数
  const HIT_WORDS = ['ドカ', 'バキ', 'ボカ', 'ドカ', 'ゴン'];
  async function brawlFx(run, o, orc, level) {
    const mH = document.querySelector('#party .member').offsetHeight; // 一行1人の高さ（鬼メタルのように小さい鬼でも煙は十分な大きさに）
    const { ms, size, hits } = BRAWL[level], R = Math.max(orc.w, mH * 2.6) * 0.46 * size, TAU = Math.PI * 2, cy = Math.min(o.y + orc.h * 0.08, rectIn(document.querySelector('.oni-plate')).y - R * 0.95); // 小さい鬼（鬼メタル）でも煙がHPの枠にかぶらないよう上げる
    mark('anim_brawl', { level });
    const OUT = 240, rim = [], core = [];
    // 桃の形（t＝0〜2π。t＝0 が上のとがった先、π が下の丸いところ）。幅・高さは R の割合
    const peachAt = t => { const top = Math.max(0, Math.cos(t)); return { x: Math.sin(t) * Math.pow(Math.abs(Math.sin(t / 2)), 1.2) * 1.0 + 0.18 * Math.pow(top, 4), y: -Math.cos(t) * 0.85 + 0.05 - 0.12 * Math.pow(top, 6) }; }; // 先は少し右へ曲がる
    for (let i = 0; i < 40; i++) { // ふちの煙：桃の輪郭にそって並べ、その場でもくもく脈打つ（外へ流さないので形がくずれない）
      const t = TAU * i / 40, p = peachAt(t), tip = Math.min(t, TAU - t); // 先に近いほど小さく（とがって見えるように）
      rim.push({ x: p.x * 0.88, y: p.y * 0.88, r: 0.05 + 0.11 * Math.min(1, tip / 1.6), s: i * 1.7 });
    }
    for (let i = 0; i < 12; i++) { const a = i * 2.4, d = Math.sqrt(i / 12); core.push({ x: Math.cos(a) * d * 0.5, y: Math.sin(a) * d * 0.45 + 0.18, r: 0.34 - d * 0.1, s: i * 1.9 }); } // 中を埋める煙
    const tipP = peachAt(0.0001); // 先から下へのびる すじ（桃の割れ目。煙のかげの色で）
    // はじけるきびだんご：ピンク・白・緑を同じ数ずつ。煙の中からポップコーンのように飛び出し、何度か弾む
    const NPOP = 3 * (3 + level * 2), DANGO = [['#ff6f9c', '#ffc2d6'], ['#ffffff', '#ffffff'], ['#58c24a', '#b8f09a']]; // 色（本体・光）
    const pops = Array.from({ length: NPOP }, (_, i) => {
      const a = i * 2.4 + 0.3, d = 0.15 + (i * 7 % 10) / 18;
      return { col: DANGO[i % 3], at: 100 + (i / NPOP) * (ms - OUT - 380), life: 560 + (i * 37 % 180), x: o.x + Math.cos(a) * d * R * 0.55, y: cy + Math.sin(a) * d * R * 0.4 + R * 0.1,
        vx: (i % 2 ? 1 : -1) * (0.35 + (i * 13 % 10) / 18), up: 0.55 + (i * 11 % 10) / 16, spin: (i % 2 ? 1 : -1) * (6 + i % 5) };
    });
    const hit = Array.from({ length: hits }, (_, i) => { // 当たる場所と時刻
      const a = i * 2.4 - 1.1; return { at: 150 + i * (ms - OUT - 330) / (hits - 1), x: o.x + Math.cos(a) * R * 0.72, y: cy + Math.sin(a) * R * 0.5, a };
    });
    const ps = [canvasFx(ms, 9, (c, k, t) => {
      const grow = easeOut(t / 220), out = Math.max(0, (t - (ms - OUT)) / OUT), g = grow * (1 + out * 0.25);
      c.globalAlpha = 1 - out;
      const wob = (b, k) => 1 + 0.12 * Math.sin(t / 55 + b.s) * k; // もくもく
      const list = core.map(b => ({ x: o.x + b.x * R * g + Math.sin(t / 70 + b.s) * 3, y: cy + b.y * R * g + Math.cos(t / 85 + b.s) * 3, r: b.r * R * g * wob(b, 0.6) }))
        .concat(rim.map(b => ({ x: o.x + b.x * R * g, y: cy + b.y * R * g, r: b.r * R * g * wob(b, 1) })));
      drawSmoke(c, list.sort((p, q) => p.y - q.y), 'pink'); // 下の煙ほど手前
      c.save(); c.globalAlpha = (1 - out) * 0.7; c.strokeStyle = SMOKE.pink[0]; c.lineWidth = R * g * 0.035; c.lineCap = 'round'; c.beginPath();
      c.moveTo(o.x + tipP.x * R * g * 0.8, cy + tipP.y * R * g * 0.8); c.quadraticCurveTo(o.x - R * g * 0.3, cy - R * g * 0.1, o.x - R * g * 0.05, cy + R * g * 0.55); c.stroke(); c.restore();
      for (const d of pops) { // きびだんご：煙の中からはじけて飛び出し、弾みながら小さくなって消える
        const u = (t - d.at) / d.life; if (u < 0 || u > 1) continue;
        const hop = u < 0.5 ? Math.sin(Math.PI * u / 0.5) : u < 0.8 ? 0.4 * Math.sin(Math.PI * (u - 0.5) / 0.3) : 0.15 * Math.sin(Math.PI * (u - 0.8) / 0.2); // 1回大きく、2回小さく弾む
        const land = u < 0.5 ? 0 : (u - 0.5) * 0.5, sq = Math.abs(hop) < 0.08 && u > 0.05 ? 0.75 : 1; // 着地でつぶれる
        const x = d.x + d.vx * Math.min(1, u * 1.3) * R, y = d.y + land * R - hop * d.up * R, r = Math.max(6, R * 0.13) * (u < 0.08 ? 0.4 + u / 0.08 * 0.6 : 1) * (1 - Math.max(0, u - 0.85) * 2);
        c.save(); c.globalAlpha = (1 - out) * (u > 0.88 ? (1 - u) / 0.12 : 1); c.translate(x, y); c.rotate(u * d.spin); c.scale(1 / sq, sq);
        c.fillStyle = '#4a2a1e'; c.beginPath(); c.arc(0, 0, r + 2.5, 0, TAU); c.fill(); // 濃いふち（煙の中でも目立つ）
        c.fillStyle = d.col[0]; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill();
        if (d.col[0] === '#ffffff') { c.fillStyle = '#e6ddd0'; c.beginPath(); c.arc(r * 0.2, r * 0.25, r * 0.55, 0, TAU); c.fill(); c.fillStyle = '#fff'; c.beginPath(); c.arc(-r * 0.12, -r * 0.12, r * 0.62, 0, TAU); c.fill(); }
        c.fillStyle = d.col[1]; c.globalAlpha *= 0.9; c.beginPath(); c.arc(-r * 0.35, -r * 0.35, r * 0.28, 0, TAU); c.fill(); // つや
        c.restore();
      }
      c.globalAlpha = 1 - out;
      for (const h of hit) { // ヒットの光：ぎざぎざの星と、外へ走る筋
        const u = (t - h.at) / 190; if (u < 0 || u > 1) continue;
        c.save(); c.globalAlpha = (1 - out) * (1 - u * u); c.translate(h.x, h.y); c.rotate(h.a);
        c.fillStyle = '#ffd21f'; c.beginPath(); c.moveTo(0, -5 * (1 - u)); c.lineTo(R * (0.5 + u * 0.7), 0); c.lineTo(0, 5 * (1 - u)); c.fill();
        for (const [col, q] of [['#ff8a00', 1], ['#fffbd0', 0.66]]) {
          c.fillStyle = col; c.beginPath();
          for (let n = 0; n < 16; n++) { const rr = R * (0.2 + 0.24 * easeOut(u * 2)) * q * (n % 2 ? 0.42 : n % 4 ? 0.8 : 1.15), an = TAU * n / 16; c.lineTo(Math.cos(an) * rr, Math.sin(an) * rr); }
          c.fill();
        }
        c.restore();
      }
    })];
    const slots = level * 2 + 2; // みんな煙の中。順番に1人ずつ、時々ひょいと外へ飛び出してまた突っこむ
    run.forEach((x, k) => {
      x.g.style.zIndex = 8; // 煙の奥
      const r = rectIn(x.m), t0 = 170 / ms, t1 = 1 - (OUT + 40) / ms; // 煙がふくらんでから、晴れ始めるまで
      const to = (a, d, deg) => `translate(${o.x + Math.cos(a) * R * d - r.cx}px, ${cy + Math.sin(a) * R * d * 0.8 - r.cy}px) rotate(${deg}deg) scale(1.1)`;
      const fr = [{ transform: x.at(0, 14) }, { transform: to(k * 1.6, 0.2, 0), offset: t0 }];
      for (let i = 0; i < slots; i++) {
        if (i % run.length !== k) continue;
        const s = t0 + (t1 - t0) * i / slots, w = (t1 - t0) / slots, a = [-1.25, 0.1, -0.6, 0.55][(i * 3 + (i >> 2)) % 4], deg = i % 2 ? 24 : -24;
        if (i) fr.push({ transform: to(a, 0.3, -deg), offset: s });
        fr.push({ transform: to(a, 1.42, deg), offset: s + w * 0.4 }, { transform: to(a, 1.42, deg * 1.4), offset: s + w * 0.6 }, { transform: to(a, 0.3, deg), offset: Math.min(t1, s + w) }); // 端数の誤差で t1 を超えると animate がエラーになる
      }
      ps.push(anim(x.g, fr.concat({ transform: to(k * 1.6, 0.2, 0), offset: t1 }, { transform: x.at(0, 14) }), ms, { easing: 'linear' }).then(() => { x.g.style.zIndex = x.id === B.HERO.id ? 10 : 9; }));
    });
    $('oni-img').animate([{ transform: 'translateX(0) rotate(0)' }, { transform: 'translateX(-8px) rotate(-3deg)' }, { transform: 'translateX(8px) rotate(3deg)' }, { transform: 'translateX(0) rotate(0)' }], { duration: T(150), iterations: Math.round(ms / 150) });
    hit.forEach((h, i) => {
      const w = el('fx-kapow' + (i % 3 === 1 ? ' red' : ''), h.x, h.y - 6, HIT_WORDS[i % HIT_WORDS.length]), at = `translate(-50%,-50%) rotate(${i % 2 ? 11 : -11}deg) skewX(-10deg)`; // 漫画の効果音ふう（太字・太い縁・傾け）
      ps.push(anim(w, [{ transform: `${at} scale(.3)`, opacity: 0 }, { transform: `${at} scale(1.45)`, opacity: 1, offset: 0.12 }, { transform: `${at} scale(1)`, opacity: 1, offset: 0.4 }, { transform: `${at} scale(1)`, opacity: 1, offset: 0.8 }, { transform: `${at} scale(1.1)`, opacity: 0 }], 400, { delay: T(h.at), fill: 'both' }).then(() => w.remove()));
    });
    await Promise.all(ps);
  }
  // ×3だけ：4人の顔が斜めの枠で飛びこんでくるカットイン（約0.9秒）
  async function cutInFx() {
    mark('anim_cutin', {});
    const box = el('fx-cutin', 0, 0, [B.HERO].concat(B.PARTY).map(p => `<div class="cut ${p.id}"><i style="background-image:url(assets/sprites/${p.sprite}-front-1.png)"></i></div>`).join('') + '<b>!!</b>');
    const ps = [...box.querySelectorAll('.cut')].map((e, i) => {
      const from = `translateY(${i % 2 ? 110 : -110}%)`;
      return anim(e, [{ transform: from, easing: 'ease-out' }, { transform: 'none', offset: 0.2 }, { transform: 'none', offset: 0.84, easing: 'ease-in' }, { transform: `translateY(${i % 2 ? -110 : 110}%)` }], 900, { easing: 'linear', delay: T(i * 40), fill: 'both' });
    });
    ps.push(anim(box.querySelector('b'), [{ transform: 'translate(-50%,-50%) rotate(8deg) scale(3)', opacity: 0 }, { transform: 'translate(-50%,-50%) rotate(8deg) scale(1)', opacity: 1, offset: 0.35 }, { transform: 'translate(-50%,-50%) rotate(8deg) scale(1.08)', opacity: 1, offset: 0.9 }, { transform: 'translate(-50%,-50%) rotate(8deg) scale(1.3)', opacity: 0 }], 760, { delay: T(180), fill: 'both' }));
    await Promise.all(ps);
    box.remove();
  }
  // ×3だけ：桃太郎のとどめ。白い光のあと、桃のマークが入った薄ピンクのきのこ雲が立ちのぼる（約1.7秒）
  function blastFx() {
    mark('anim_blast', {});
    const o = oniBody();
    return canvasFx(1700, 12, (c, k, t, w, h) => {
      const up = easeOut(t / 420), out = Math.max(0, (t - 1380) / 320), S = Math.min(w * 0.23, h * 0.25), ground = h * 0.9, hy = ground + (S * 1.5 - ground) * up, sway = Math.sin(t / 260) * 3;
      const x0 = Math.max(S * 1.7, Math.min(w - S * 1.7, o.x)), list = [], add = (x, y, r, s) => list.push({ x: x0 + x + Math.sin(t / 110 + s) * 2, y: y + Math.cos(t / 130 + s) * 2, r: r * (0.35 + 0.65 * up) * (1 + out * 0.25) });
      c.globalAlpha = 1 - out;
      for (let i = 0; i < 9; i++) add((i - 4) * S * 0.42 * up, ground + Math.abs(i - 4) * 2, S * (0.42 - Math.abs(i - 4) * 0.04), i);          // 地面をはう煙
      for (let i = 0; i < 5; i++) add(sway * 0.5, ground + (hy - ground) * (i / 5), S * 0.34, i + 20);                                          // 柱
      for (let i = 0; i < 11; i++) { const a = Math.PI * 2 * i / 11; add(Math.cos(a) * S * 0.72 + sway, hy + Math.sin(a) * S * 0.5, S * 0.42, i + 40); }        // まるい雲の頭
      add(sway, hy, S * 0.72, 60);
      drawSmoke(c, list, 'pink');
      if (up > 0.5) { // 桃のマーク
        c.globalAlpha = (1 - out) * Math.min(1, (up - 0.5) * 3);
        drawPeach(c, x0 + sway, hy + S * 0.04, S * 0.95);
      }
      const fl = 1 - t / 260; if (fl > 0) { c.globalAlpha = fl * 0.85; c.fillStyle = '#fffdf2'; c.fillRect(0, 0, w, h); } // 1回だけの白い光
    });
  }
  // ×3だけ：ぎざぎざの吹き出しに特大の数字＋画面の揺れ（チンチロモンスターの役のダメージと同じ見せ方）。きのこ雲の顔を隠さないよう下寄りに出す
  function bigDamage(dmg) {
    mark('anim3_pop', { text: String(dmg), kind: 'burst' });
    const f = $('field'), b = el('fx-burst', oniBody().x, f.clientHeight * 0.7, `<i></i><span>${dmg}<small>ダメージ</small></span>`), at = 'translate(-50%,-50%)';
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      $('screen-battle').animate([0, -13, 13, -8, 6, 0].map((x, i) => ({ transform: `translate(${x}px, ${i % 2 ? 6 : -5 * Math.sign(x)}px)` })).concat({ transform: 'none' }), { duration: T(550) });
    return anim(b, [{ transform: `${at} scale(.2) rotate(-12deg)`, opacity: 0 }, { transform: `${at} scale(1.2) rotate(3deg)`, opacity: 1, offset: 0.17 }, { transform: `${at} scale(1) rotate(-3deg)`, opacity: 1, offset: 0.3 },
      { transform: `${at} scale(1) rotate(-3deg)`, opacity: 1, offset: 0.88 }, { transform: `${at} scale(1.08) rotate(-3deg)`, opacity: 0 }], 1700, { easing: 'linear' }).then(() => b.remove());
  }
  // 第3段：数字ポップ（白太字＋黒縁。小→大に弾んで、少し浮いて消える。約0.9秒）
  function pop(text, kind, k, at) {
    mark('anim3_pop', { text: String(text), kind });
    const o = at || oniBody(), dx = k ? ((k % 2 ? -1 : 1) * 28 * Math.ceil(k / 2)) : 0, dy = k ? -18 * k : 0;
    const p = el('fx-pop' + (/^(note|heal)/.test(kind) ? ' ' + kind : ''), o.x + dx, o.y + dy, String(text));
    return anim(p, [{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1.35)', opacity: 1, offset: 0.18 },
      { transform: 'translate(-50%,-50%) scale(.95)', opacity: 1, offset: 0.3 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.4 },
      { transform: 'translate(-50%, calc(-50% - 22px)) scale(1)', opacity: 1, offset: 0.78 }, { transform: 'translate(-50%, calc(-50% - 34px)) scale(1)', opacity: 0 }], POP_MS, { easing: 'linear' }).then(() => p.remove());
  }

  // 奪う：ステータス行の3つの目が鬼の口へ飛んでいき、吸い込まれる。元の目には「奪われた」印
  async function stealFx(ev) {
    mark('anim0_steal', { dice: ev.dice, picks: ev.picks.map(p => p.who + p.i) });
    const oi = $('oni-img').getBoundingClientRect();
    const mo = S.oniKind === 'metal' ? [0.5, 0.74] : [0.6, 0.34]; // 口の位置（鬼メタルは正面の絵で、口が下の方）
    const mouth = { x: oi.left + oi.width * mo[0], y: oi.top + oi.height * mo[1] };
    const starts = ev.picks.map(p => {
      const d = document.querySelector(`.stat-row[data-id="${p.who}"] .sd[data-i="${p.i}"]`);
      return d ? d.getBoundingClientRect() : { left: mouth.x, top: window.innerHeight, width: 16, height: 16 };
    });
    for (const p of ev.picks) rows[p.who] = Object.assign({ dice: S.rolled[p.who].dice, sum: B.sumOf(S.rolled[p.who].dice), tame: B.calc(S.rolled[p.who].dice).value }, rows[p.who], { stolen: p.i }); // 数値（ため）はそのまま
    renderAll('oni');
    const flights = ev.picks.map((p, k) => {
      const r = starts[k], f = document.createElement('div');
      f.className = 'fly-die ' + S.oniKind; f.innerHTML = die(p.v);
      Object.assign(f.style, { left: r.left + r.width / 2 + 'px', top: r.top + r.height / 2 + 'px' });
      document.body.appendChild(f);
      const dx = mouth.x - (r.left + r.width / 2), dy = mouth.y - (r.top + r.height / 2);
      return anim(f, [{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
        { transform: 'translate(calc(-50% + 0px), calc(-50% - 26px)) scale(2.2) rotate(-12deg)', opacity: 1, offset: 0.3 },
        { transform: `translate(calc(-50% + ${dx * 0.85}px), calc(-50% + ${dy * 0.85}px)) scale(1.4) rotate(200deg)`, opacity: 1, offset: 0.82 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.2) rotate(320deg)`, opacity: 0 }], 900, { delay: T(k * 160), easing: 'ease-in' }).then(() => f.remove());
    });
    await Promise.all(flights);
    taken = { round: ev.round, dice: ev.dice }; renderAll('oni'); // ターンの表示の横に、奪った目を並べる
    const tk = document.querySelector('#round-tag .rt-taken');
    if (tk) tk.animate([{ transform: 'scale(1.5)' }, { transform: 'scale(1)' }], { duration: T(300), easing: 'ease-out' });
    await anim($('oni-img'), [{ transform: 'scale(1)' }, { transform: 'scale(1.08, .94)' }, { transform: 'scale(1)' }], 260); // ごくん
  }

  // 反撃：全体攻撃。一行の全員に同時に当たり、数字は1つだけ（役の値）
  async function sweepFx(ev) {
    mark('anim2_fx', { who: 'oni', style: 'sweep' });
    await anim($('oni-img'), [{ transform: 'translateX(0)' }, { transform: 'translateX(26px) scale(1.05)' }, { transform: 'translateX(0)' }], 360, { easing: 'ease-in-out' });
    const sprs = [...document.querySelectorAll('#party .spr')], ps = [];
    for (const m of sprs) {
      const r = rectIn(m), ring = el('fx-ring hit', r.cx, r.cy);
      ps.push(anim(ring, [{ transform: 'translate(-50%,-50%) scale(.2)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 0 }], 420).then(() => ring.remove()));
      for (let i = 0; i < 8; i++) {
        const a = Math.PI * 2 * i / 8, dist = 30 + Math.random() * 30, sp = el('fx-spark', r.cx, r.cy);
        sp.style.background = i % 2 ? '#ff5a4f' : '#fff';
        ps.push(anim(sp, [{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(a) * dist}px), calc(-50% + ${Math.sin(a) * dist}px)) scale(.3)`, opacity: 0 }], 420).then(() => sp.remove()));
      }
      m.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(0)' }], { duration: T(280) });
    }
    const p = rectIn($('party'));
    ps.push(pop(ev.value, 'dmg', 0, { x: p.x - p.w * 0.6, y: p.cy }));
    setPartyHp(ev.to);
    const flash = on => sprs.forEach(m => m.classList.toggle('flash', on));
    flash(true); await wait(90); flash(false); await wait(60); flash(true); await wait(90); flash(false);
    await Promise.all(ps);
  }

  // 一行の負け（約3秒。タップで飛ばせる）：あたりが暗くなり、鬼がふくれ上がって構える → 突っ込んで「ドゴォ！」→ 一行が吹き飛んで倒れる → 鬼が笑う
  // 倒れた姿と暗い背景は .field.lost（style.css）が受け持つ。次の対戦の startBattle が field の class を付け直すので、そこで元に戻る
  async function defeatFx() {
    mark('anim_defeat', { why: S.why });
    const f = $('field'), oi = $('oni-img'), sprOf = id => document.querySelector(`#party .member[data-id="${id}"] .spr`);
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, made = [], add = (...a) => { const e = el(...a); made.push(e); return e; };
    let on = true;
    const play = async () => {
      const o = oniBody(), p = rectIn($('party')), dx = Math.max(0, p.x - (o.r.x + o.r.w) + p.w * 0.7), RED = 'drop-shadow(0 0 5px #ff2a1a) drop-shadow(0 0 16px #ff2a1a)', DARK = 'drop-shadow(0 0 0 #ff2a1a) drop-shadow(0 0 0 #ff2a1a)';
      const dusk = document.createElement('div'); dusk.className = 'dusk'; f.appendChild(dusk); made.push(dusk);
      anim(dusk, [{ opacity: 0 }, { opacity: 1 }], 500);
      if (calm) return wait(900); // 動きを減らす設定：暗くなって倒れるだけ
      // 1. ふくれ上がって、ふりかぶる
      await anim(oi, [{ transform: 'none', filter: DARK }, { transform: 'translateY(-5%) scale(1.14)', filter: RED, offset: 0.55 }, { transform: 'translate(-7%, -9%) scale(1.2) rotate(-8deg)', filter: RED }], 900, { easing: 'ease-in-out' });
      await wait(160); if (!on) return; // ひと呼吸ためる
      // 2. 突っ込んで一撃
      await anim(oi, [{ transform: 'translate(-7%, -9%) scale(1.2) rotate(-8deg)', filter: RED }, { transform: `translate(${dx}px, 0) scale(1.24) rotate(9deg)`, filter: RED }], 150, { easing: 'ease-in' });
      if (!on) return;
      const flash = add('fx-white', 0, 0); anim(flash, [{ opacity: .9 }, { opacity: 0 }], 320);
      $('screen-battle').animate([0, -14, 14, -10, 8, -4, 0].map((x, i) => ({ transform: `translate(${x}px, ${i % 2 ? 7 : -5 * Math.sign(x)}px)` })), { duration: T(600) });
      const boom = add('fx-kapow red doom', f.clientWidth * 0.5, f.clientHeight * 0.3, 'ドゴォ！'), at = 'translate(-50%,-50%) rotate(-9deg) skewX(-10deg)';
      anim(boom, [{ transform: `${at} scale(.3)`, opacity: 0 }, { transform: `${at} scale(1.25)`, opacity: 1, offset: 0.18 }, { transform: `${at} scale(1)`, opacity: 1, offset: 0.32 }, { transform: `${at} scale(1)`, opacity: 1, offset: 0.8 }, { transform: `${at} scale(1.1)`, opacity: 0 }], 950, { easing: 'linear' });
      // 3. 一行が吹き飛んで、その場に倒れる（桃太郎は最後）。終わりの形は .field.lost と同じにする
      const falls = [...B.ORDER, B.HERO.id].map((id, k) => anim(sprOf(id), [{ transform: 'none', filter: 'brightness(1) grayscale(0)' }, { transform: 'translate(-30%, -55%) rotate(-200deg)', filter: 'brightness(1) grayscale(0)', offset: 0.4, easing: 'ease-in' },
        { transform: 'translate(0, 22%) rotate(-450deg)', filter: 'brightness(.8) grayscale(.5)', offset: 0.78 }, { transform: 'translate(0, 12%) rotate(-450deg)', filter: 'brightness(.7) grayscale(.7)', offset: 0.88 }, { transform: 'translate(0, 22%) rotate(-450deg)', filter: 'brightness(.55) grayscale(.85)' }], 760, { delay: T(k * 90), easing: 'ease-out' }));
      const back = anim(oi, [{ transform: `translate(${dx}px, 0) scale(1.24) rotate(9deg)`, filter: RED }, { transform: `translate(${dx}px, 0) scale(1.24) rotate(9deg)`, filter: RED, offset: 0.35 }, { transform: 'scale(1.1)', filter: RED }], 700, { easing: 'ease-in-out' });
      await Promise.all(falls.concat(back)); if (!on) return;
      // 4. 高笑い
      const ha = add('fx-kapow doom laugh', o.x + o.r.w * 0.12, Math.max(34, o.r.y + o.r.h * 0.06), 'ガハハハ！'), ht = 'translate(-50%,-50%) rotate(-5deg)';
      const half = ha.offsetWidth / 2; // 左で切れないように。体の小さい鬼メタルは、顔にかぶらないよう右横へ
      if (S.oniKind === 'metal') { ha.style.left = o.r.x + o.r.w * 1.15 + half + 'px'; ha.style.top = o.y + 'px'; } else ha.style.left = Math.max(half + 6, o.r.x + o.r.w * 0.12) + 'px';
      anim(ha, [{ transform: `${ht} scale(.4)`, opacity: 0 }, { transform: `${ht} scale(1.1)`, opacity: 1, offset: 0.15 }, { transform: `${ht} scale(1)`, opacity: 1, offset: 0.85 }, { transform: `${ht} scale(1)`, opacity: 0 }], 1000, { easing: 'linear' });
      await anim(oi, [0, 1, 0, 1, 0, 1, 0].map(u => ({ transform: `translateY(${-4 * u}%) scale(${1.1 + 0.03 * u})`, filter: RED })), 1000, { easing: 'ease-in-out' });
    };
    let skip; const tapped = new Promise(res => { skip = res; });
    f.addEventListener('click', skip);
    await Promise.race([play(), tapped]);
    on = false; f.removeEventListener('click', skip);
    f.classList.add('lost'); // 終わりの形に固定してから、動きを外す
    for (const e of [oi, ...document.querySelectorAll('#party .spr')]) e.getAnimations().forEach(a => a.cancel());
    made.forEach(e => e.remove());
  }

  // 鬼メタルが逃げる：びくっと跳ねて、砂けむりを残して左へ走り去る（そのまま消えたまま）
  async function fleeFx() {
    mark('anim_flee', {});
    const oi = $('oni-img'), o = oniBody();
    await anim(oi, [{ transform: 'translateY(0)' }, { transform: 'translateY(-18%) scale(.95, 1.08)', offset: 0.4 }, { transform: 'translateY(0) scale(1.06, .94)', offset: 0.75 }, { transform: 'translateY(0)' }], 420, { easing: 'ease-out' });
    await pop('！？', 'note', 0, { x: o.x, y: o.r.y + o.r.h * 0.2 });
    const ps = [];
    for (let i = 0; i < 6; i++) { // 砂けむり
      const d = el('fx-dust', o.x + (i - 2) * o.r.w * 0.12, o.r.y + o.r.h * 0.9);
      ps.push(anim(d, [{ transform: 'translate(-50%,-50%) scale(.4)', opacity: .9 }, { transform: `translate(calc(-50% + ${20 + i * 8}px), calc(-50% - ${10 + i * 4}px)) scale(1.6)`, opacity: 0 }], 700, { delay: T(80 + i * 50) }).then(() => d.remove()));
    }
    ps.push(anim(oi, [{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(-8%) scale(1.05, .95)', opacity: 1, offset: 0.15 }, { transform: 'translateX(-160%) scale(1.1, .9)', opacity: 0 }], 650, { easing: 'ease-in' }));
    await Promise.all(ps);
    $('oni').classList.add('fled');
    oi.getAnimations().forEach(a => a.cancel());
    await wait(200);
  }

  /* ---------- 勝敗 ---------- */
  function finish() {
    phase = 'over';
    $('btn-reset').disabled = false;
    stopReading();
    renderAll(null);
    const party = S.winner === 'party', fled = S.why === 'flee';
    // 倒したら次の鬼を解放（逃げられたときは討伐に数えない）
    unlocked = null;
    if (party) for (const k in UNLOCK_BY) if (UNLOCK_BY[k] === S.oniKind && unlock(k)) unlocked = k;
    // 記録の更新（最高ダメージ・累計の食べた数）。newBest は前の記録をこえたとき（はじめての対戦では出さない）
    const prevBest = +store.get(BEST_DMG_KEY, 0) || 0, tot = store.get(EATEN_KEY, {}) || {};
    record = { dealt: S.dealt, best: Math.max(prevBest, S.dealt), newBest: prevBest > 0 && S.dealt > prevBest, total: {} };
    for (const w of B.ORDER) record.total[w] = (+tot[w] || 0) + S.eaten[w];
    store.set(BEST_DMG_KEY, record.best); store.set(EATEN_KEY, record.total);
    mark('finish', { winner: S.winner, why: S.why, round: S.round, oniHp: S.oniHp, hp: S.hp, dealt: S.dealt, eaten: Object.assign({}, S.eaten), record, unlocked });
    const gaOni = GA_ONI[S.oniKind];
    if (party) gaEvent('game_win', { oni: gaOni, damage: S.dealt, turns: S.round });
    else if (fled) gaEvent('oni_escape', { oni: gaOni });
    else gaEvent('game_lose', { oni: gaOni, reason: S.why === 'reddango' ? 'aka_kibi' : 'hp' });
    $('stage-pause').hidden = false;
    $('stage-pause').innerHTML = party ? '🎉 しょうり！' : fled ? '💨 にげられた…' : '👹 まけ…';
    $('oni').classList.toggle('defeated', party);
    const yw = $('yaku-win');
    yw.textContent = party ? 'たおした！' : fled ? `${oniName()}は 逃げてしまった！` : S.why === 'reddango' ? 'あかい きびだんご…' : 'ちからつきた…';
    yw.className = 'yaku-win'; yw.hidden = false;
    guide('');
    setCmd(party ? 'しょうり！' : fled ? 'にげられた…' : 'まけ…', [{ label: 'けっかを<br>みる', act: showResult }]); // 自動では進まない（ボタンで結果へ）
  }
  let unlocked = null; // この試合で解放した鬼
  let record = null;   // この試合の記録 { dealt, best, newBest, total: { 家来: 累計の食べた数 } }
  // 結果の煽り文句。「イカサマなし」は手入力なしで勝ったときだけ
  function resultCopy(party) {
    if (S.why === 'flee') return `ピンゾロに おどろいて ${oniName()}は 逃げてしまった！<br>勝ちでも 負けでもない…もう一度 さがしだせ！`;
    if (!party) return S.why === 'reddango' ? '3人そろって 赤きびだんご…<br>そんなところまで 息ぴったりか！' : '3人で ひとつの いのちが つきた…<br>君たちの きずなは こんなものか？';
    if (S.oniKind === 'red') return '君たちの 出目が おにを たおした！<br>だが あおおには こんなもんじゃない…';
    return `討伐確率${B.ONI[S.oniKind].rate}%を 君たちは こえた！<br>イカサマなし、全員で つかんだ 勝利！`;
  }
  function showResult() {
    if (phase !== 'over') return;
    const party = S.winner === 'party', fled = S.why === 'flee';
    $('result').hidden = false;
    $('result').className = 'result ' + (party ? 'win' : fled ? 'flee' : 'lose');
    $('result-title').textContent = party ? 'しょうり！' : fled ? 'にげられた…' : 'まけ…';
    // 1つ目の枠：見出しと2行のコメント（解放したときだけ、そのお知らせ）
    const news = unlocked ? `<span class="result-unlock">🔓 ${B.ONI[unlocked].name}に いどめるように なった！</span>` : '';
    $('result-text').innerHTML = `<b class="result-copy">${resultCopy(party)}</b>${news}`;
    // 2つ目の枠：合計ダメージ｜ベスト、再読み取り回数、食べた数ランキング（「リアルサイコロ」「れんしゅう」の表示は出さない）
    $('result-dmg').innerHTML = `合計ダメージ <b>${record.dealt}</b><span class="sep">｜</span>ベスト <b class="best">${record.best}</b>${record.newBest && record.dealt > 0 ? '<em>こうしん！</em>' : ''}`;
    $('result-fair').innerHTML = `<span>再読み取り回数 ${rereadCount}回</span>`;
    // 食べた数（その試合で出した目の合計）の順位。1位がMVP（同じ数なら複数人）。累計はブラウザに保存した数
    $('result-rank').innerHTML = '<div class="rk-head"><span>たべた数</span><span>今回</span><span>累計</span></div>' + B.ranking(S).map(x => {
      const mvp = x.rank === 1 && x.eaten > 0;
      return `<div class="rk-row${mvp ? ' mvp' : ''}"><span class="rk-no">${x.rank}い</span><span class="rk-face"><img src="assets/sprites/${x.who}-front-1.png" alt=""></span><span class="rk-name">${B.nameOf(x.who)}</span><span class="rk-mvp">${mvp ? '<em>MVP</em>' : ''}</span>` +
        `<b class="rk-n">${x.eaten}</b><span class="rk-n total">${record.total[x.who]}</span></div>`;
    }).join('');
    const next = party && S.oniKind === 'red'; // 赤鬼を倒したら青鬼への挑戦を案内
    $('btn-next').hidden = !next;
    if (next) $('btn-next').innerHTML = `▶ ${B.ONI.blue.name}に いどむ<small>討伐確率 ${B.ONI.blue.rate}%</small>`;
    if (AUTO) { // ヘッドレス確認用の出力
      const out = $('test-out');
      out.textContent = JSON.stringify({ oni: S.oniKind, winner: S.winner, why: S.why, round: S.round, oniHp: S.oniHp, hp: S.hp, rereadCount, unlocked, dealt: S.dealt, record, ranking: B.ranking(S), log: testLog });
      document.title = 'DONE ' + S.winner;
    }
  }
  $('btn-next').onclick = () => { $('result').hidden = true; startBattle('blue'); };
  $('btn-again').onclick = () => { $('result').hidden = true; phase = 'off'; openRank(); };
  $('btn-title').onclick = () => { $('result').hidden = true; phase = 'off'; $('rank').hidden = true; show('screen-title'); };

  // RESET：たたかいをやめて すぐ鬼えらびに戻る（確認なし。演出の途中は押せない）
  const resetImg = $('btn-reset').querySelector('img');
  $('btn-reset').addEventListener('pointerdown', () => { resetImg.src = 'assets/reset2.png?v=1'; });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('btn-reset').addEventListener(ev, () => setTimeout(() => { resetImg.src = 'assets/reset-button.png?v=1'; }, 120));
  $('btn-reset').onclick = () => { // 確認なしで、すぐ鬼えらびへ
    if (phase === 'busy' || phase === 'off') return;
    mark('reset', { round: S && S.round });
    stopReading(); $('manual').hidden = true; $('result').hidden = true; $('yaku-win').hidden = true;
    phase = 'off';
    openRank();
  };

  // ヘッドレス確認用：自動でボタンを押す
  function autoClick(btn) {
    if (!AUTO || !btn) return;
    setTimeout(() => { if (document.contains(btn) && !btn.disabled) btn.click(); }, 30);
  }

  /* =================== カメラ（チンチロモンスターの仕組みをそのまま） =================== */
  const camera = { on: false, error: null, stream: null, timer: 0, gen: 0 };
  const video = $('video'), overlay = $('overlay'), octx = overlay.getContext('2d');
  const proc = document.createElement('canvas'), pctx = proc.getContext('2d', { willReadFrequently: true });

  async function startCamera() {
    if (camera.stream) return;
    const gen = ++camera.gen;
    camera.error = null; camera.on = false;
    stageMsg('カメラを起動しています…');
    renderRead();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return cameraFail(location.protocol === 'http:' && location.hostname !== 'localhost'
        ? 'このページは https ではないため、カメラを使えません。' : 'このブラウザはカメラに対応していません。');
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
      if (gen !== camera.gen) { stream.getTracks().forEach(t => t.stop()); return; }
      camera.stream = stream;
      video.srcObject = stream;
      stream.getVideoTracks()[0].addEventListener('ended', () => { stopCamera(); cameraFail('カメラが止まりました。'); });
      await video.play().catch(() => {});
      camera.on = true;
      stageMsg(null);
      mark('camera_on', {});
      renderRead();
      loop();
    } catch (e) {
      cameraFail(e && e.name === 'NotAllowedError' ? 'カメラの使用が許可されませんでした。' : 'カメラを起動できませんでした（' + (e && e.name || e) + '）。');
    }
  }
  function cameraFail(msg) {
    camera.on = false; camera.error = msg;
    mark('camera_fail', { msg });
    stageMsg(msg + '\n「✏️ 目を入力」で手で入力して遊べます。');
    renderRead();
  }
  function stopCamera() {
    camera.gen++;
    clearTimeout(camera.timer);
    if (camera.stream) camera.stream.getTracks().forEach(t => t.stop());
    camera.stream = null; camera.on = false;
    video.srcObject = null;
    leaveStill();
    octx.clearRect(0, 0, overlay.width, overlay.height);
  }
  function stageMsg(text) { const m = $('stage-msg'); m.hidden = !text; if (text) m.innerText = text; }

  function loop() {
    const gen = camera.gen, t0 = performance.now();
    try { step(); } catch (e) { console.error(e); }
    if (gen !== camera.gen) return;
    camera.timer = setTimeout(loop, Math.max(30, INTERVAL - (performance.now() - t0)));
  }
  function step() {
    const vw = video.videoWidth, vh = video.videoHeight, bw = video.clientWidth, bh = video.clientHeight;
    if (!reading() || !vw || !vh || !bw || !bh || document.hidden || still || shooting) return;
    const c = coverCrop(vw, vh, bw, bh);
    const pw = Math.round(Math.min(VISION.PROC_WIDTH, c.sw)), ph = Math.round(pw * c.sh / c.sw);
    if (proc.width !== pw || proc.height !== ph) { proc.width = pw; proc.height = ph; }
    pctx.drawImage(video, c.sx, c.sy, c.sw, c.sh, 0, 0, pw, ph);
    const t0 = performance.now();
    const r = stab.apply(analyze(pctx.getImageData(0, 0, pw, ph)), t0);
    latest = r;
    if (!confirmed && !held) {
      const v = vote.push(r);
      stable = v ? v.reading : null;
      if (stable && judge(stable).ok && reading() && performance.now() > lockUntil) confirmed = stable; // 3個とも緑で確定
      if (stable && stable.unknown.length) { if (!unknownSince) unknownSince = performance.now(); } else unknownSince = 0;
    }
    draw(r, bw, bh);
    renderRead();
  }

  function draw(r, bw, bh, xf) {
    const dpr = window.devicePixelRatio || 1, W = Math.round(bw * dpr), H = Math.round(bh * dpr);
    if (overlay.width !== W || overlay.height !== H) { overlay.width = W; overlay.height = H; }
    octx.clearRect(0, 0, W, H);
    xf = xf || { s: bw / r.width, ox: 0, oy: 0 };
    const k = xf.s * dpr, lw = Math.max(1.5, 2 * dpr);
    octx.setTransform(1, 0, 0, 1, xf.ox * dpr, xf.oy * dpr);
    if (!showDebug) { drawTaps(k, dpr); octx.setTransform(1, 0, 0, 1, 0, 0); return; }
    const circle = (p, color, width) => { octx.beginPath(); octx.arc(p.x * k, p.y * k, Math.max(3, p.r * k + 2 * dpr), 0, Math.PI * 2); octx.strokeStyle = color; octx.lineWidth = width; octx.stroke(); };
    for (const p of r.ignored) circle(p, 'rgba(170,176,186,.85)', lw);
    octx.font = `bold ${Math.round(18 * dpr)}px sans-serif`; octx.textBaseline = 'top';
    for (const d of r.dice) {
      if (d.promoted || !d.quad) {
        if (!d.box) continue;
        const [x, y, w, h] = d.box;
        octx.setLineDash([8 * dpr, 6 * dpr]); octx.strokeStyle = '#2ee66b'; octx.lineWidth = lw; octx.strokeRect(x * k, y * k, w * k, h * k); octx.setLineDash([]);
        for (const p of d.pips || []) circle(p, '#2ee66b', lw * 1.4);
        label(String(d.value), (x + w / 2) * k, y * k - 26 * dpr, '#2ee66b', dpr);
        continue;
      }
      octx.beginPath();
      d.quad.forEach((q, i) => (i ? octx.lineTo(q[0] * k, q[1] * k) : octx.moveTo(q[0] * k, q[1] * k)));
      octx.closePath(); octx.strokeStyle = '#2ee66b'; octx.lineWidth = lw; octx.stroke();
      for (const p of d.pips) circle(p, '#2ee66b', lw * 1.4);
      const top = d.quad.reduce((a, b) => (b[1] < a[1] ? b : a));
      label(String(d.value), top[0] * k, top[1] * k - 26 * dpr, '#2ee66b', dpr);
    }
    for (const u of r.unknown) {
      const [x, y, w, h] = u.box;
      octx.strokeStyle = '#ff9f1c'; octx.lineWidth = lw * 1.4; octx.strokeRect(x * k, y * k, w * k, h * k);
      for (const p of u.pips) circle(p, '#ff9f1c', lw);
      label(u.multi ? '？×2' : u.edge ? '？はし' : '？' + ('①②③'[r.unknown.indexOf(u)] || ''), (x + w / 2) * k, y * k - 26 * dpr, '#ff9f1c', dpr);
    }
    drawTaps(k, dpr);
    octx.setTransform(1, 0, 0, 1, 0, 0);
  }
  function drawTaps(k, dpr) {
    if (!still) return;
    still.hints.forEach((h, i) => {
      const x = h.x * k, y = h.y * k, rr = 16 * dpr;
      octx.lineWidth = 3 * dpr; octx.strokeStyle = '#36c5ff';
      octx.beginPath(); octx.arc(x, y, rr, 0, Math.PI * 2); octx.stroke();
      octx.beginPath(); octx.moveTo(x - rr * 1.6, y); octx.lineTo(x - rr * 0.5, y); octx.moveTo(x + rr * 0.5, y); octx.lineTo(x + rr * 1.6, y);
      octx.moveTo(x, y - rr * 1.6); octx.lineTo(x, y - rr * 0.5); octx.moveTo(x, y + rr * 0.5); octx.lineTo(x, y + rr * 1.6); octx.stroke();
      label('①②③'[i], x, y + rr * 1.7, '#36c5ff', dpr);
    });
  }
  function label(text, x, y, color, dpr) {
    const w = octx.measureText(text).width + 12 * dpr;
    octx.fillStyle = 'rgba(0,0,0,.65)'; octx.fillRect(x - w / 2, y, w, 24 * dpr);
    octx.fillStyle = color; octx.textAlign = 'center'; octx.fillText(text, x, y + 3 * dpr);
  }

  // タップ読み取り（シャッター）と場所ヒント
  function grab(maxW) {
    const vw = video.videoWidth, vh = video.videoHeight, bw = video.clientWidth, bh = video.clientHeight;
    if (!vw || !vh || !bw || !bh) return null;
    const c = coverCrop(vw, vh, bw, bh);
    const pw = Math.round(Math.min(maxW, c.sw)), ph = Math.round(pw * c.sh / c.sw);
    if (proc.width !== pw || proc.height !== ph) { proc.width = pw; proc.height = ph; }
    pctx.drawImage(video, c.sx, c.sy, c.sw, c.sh, 0, 0, pw, ph);
    return pctx.getImageData(0, 0, pw, ph);
  }
  function stillXform() {
    const f = still.frames[0], bw = video.clientWidth, bh = video.clientHeight, sc = Math.max(bw / f.width, bh / f.height);
    return { s: sc, ox: (bw - f.width * sc) / 2, oy: (bh - f.height * sc) / 2 };
  }
  async function shutter(tapAt) {
    if (shooting || !camera.on || !reading()) return;
    countReread();
    shooting = true; confirmed = null; held = null;
    const frames = [];
    for (let i = 0; i < SHOT_FRAMES; i++) {
      const f = grab(SHOT_WIDTH);
      if (f && (!frames.length || (f.width === frames[0].width && f.height === frames[0].height))) frames.push(f);
      if (i < SHOT_FRAMES - 1) await sleep(SHOT_GAP);
    }
    shooting = false;
    if (!frames.length || !reading()) return;
    const w = frames[0].width, h = frames[0].height;
    still = { frames, idx: 0, reading: null, shaky: false, hints: tapAt ? [{ x: tapAt.fx * w, y: tapAt.fy * h }] : [] };
    showStill(); renderRead();
    setTimeout(readStill, 0);
  }
  function readStill() {
    if (!still) return;
    const rs = still.frames.map(f => analyze(f, { hints: still.hints }));
    const keys = rs.map(r => window.DiceVision.readingKey(r)), count = {};
    keys.forEach(k => { count[k] = (count[k] || 0) + 1; });
    const need = Math.min(2, rs.length);
    const winner = Object.keys(count).filter(k => count[k] >= need).sort((a, b) => count[b] - count[a])[0];
    still.idx = winner === undefined ? 0 : keys.indexOf(winner);
    still.reading = rs[still.idx];
    still.shaky = winner === undefined;
    showStill();
    if (!still.shaky && judge(still.reading).ok && reading()) confirmed = still.reading;
    renderRead();
  }
  function showStill() {
    const f = still.frames[still.idx], cv = $('still');
    cv.width = f.width; cv.height = f.height;
    cv.getContext('2d').putImageData(f, 0, 0);
    cv.hidden = false; $('still-tag').hidden = false; $('btn-clear-taps').hidden = !still.hints.length;
    redrawStill();
  }
  function redrawStill() {
    if (!still) return;
    const bw = video.clientWidth, bh = video.clientHeight, xf = stillXform(), f = still.frames[0], cv = $('still');
    Object.assign(cv.style, { left: xf.ox + 'px', top: xf.oy + 'px', width: f.width * xf.s + 'px', height: f.height * xf.s + 'px', right: 'auto', bottom: 'auto' });
    if (still.reading) draw(still.reading, bw, bh, xf);
    else {
      const dpr = window.devicePixelRatio || 1;
      overlay.width = Math.round(bw * dpr); overlay.height = Math.round(bh * dpr);
      octx.clearRect(0, 0, overlay.width, overlay.height);
      octx.setTransform(1, 0, 0, 1, xf.ox * dpr, xf.oy * dpr);
      drawTaps(xf.s * dpr, dpr);
      octx.setTransform(1, 0, 0, 1, 0, 0);
    }
  }
  function leaveStill() {
    still = null;
    $('still').hidden = true; $('still-tag').hidden = true; $('btn-clear-taps').hidden = true;
    octx.clearRect(0, 0, overlay.width, overlay.height);
  }
  function addTap(cx, cy) {
    if (!still || !still.reading) return;
    const xf = stillXform();
    still.hints.push({ x: (cx - xf.ox) / xf.s, y: (cy - xf.oy) / xf.s });
    if (still.hints.length > DICE) still.hints.shift();
    countReread();
    held = null; still.reading = null; confirmed = null;
    showStill(); renderRead();
    setTimeout(readStill, 0);
  }
  $('stage').addEventListener('click', e => {
    if (e.target.closest('button') || !camera.on || !reading()) return;
    const rect = video.getBoundingClientRect();
    const fx2 = (e.clientX - rect.left) / rect.width, fy = (e.clientY - rect.top) / rect.height;
    if (fx2 < 0 || fy < 0 || fx2 > 1 || fy > 1) return;
    if (still) return addTap(e.clientX - rect.left, e.clientY - rect.top);
    const unk = stable && stable.unknown.length > 0;
    shutter(unk ? { fx: fx2, fy } : null);
  });
  $('btn-clear-taps').onclick = e => { e.stopPropagation(); countReread(); leaveStill(); confirmed = null; held = null; vote.reset(); stab.reset(); renderRead(); };
  $('btn-debug').onclick = e => { e.stopPropagation(); showDebug = !showDebug; $('btn-debug').textContent = '表示:' + (showDebug ? 'ON' : 'OFF'); if (latest && reading() && !still) draw(latest, video.clientWidth, video.clientHeight); };
  let stageSize = '';
  new ResizeObserver(() => {
    const st = $('stage'), sz = st.clientWidth + 'x' + st.clientHeight;
    if (stageSize && sz !== stageSize && !confirmed && !held && !still) { vote.reset(); stab.reset(); stable = null; }
    stageSize = sz;
    redrawStill();
  }).observe($('stage'));
  document.addEventListener('visibilitychange', () => { if (document.hidden) { vote.reset(); stab.reset(); } });

  /* =================== 鬼メタルの裏技：タイトル画面で スワイプ 上上下下左右左右 → タップ4回 =================== */
  // チンチロモンスターのおとなモード解放（同じスワイプ → タップ2回）と同じ判定（rules.js の KONAMI・konamiStep・swipeDir）を流用し、
  // 列だけ「タップ4回」に変えたものを別に数える。失敗は音も表示もなく最初から
  const R = window.DiceRules;
  const METAL_CODE = R.KONAMI.filter(x => x !== 'tap').concat(['tap', 'tap', 'tap', 'tap']);
  function codeStep(code, progress, input) { // R.konamiStep と同じ考え方（間違えたら、入れた列の後ろでコマンドの頭と合う一番長いところから）
    const hist = code.slice(0, Math.max(0, Math.min(progress | 0, code.length - 1))).concat([input]);
    for (let k = hist.length; k > 0; k--) {
      const tail = hist.slice(hist.length - k);
      if (tail.every((x, i) => x === code[i])) return { progress: k, done: k === code.length };
    }
    return { progress: 0, done: false };
  }
  let metalCode = 0, touch0 = null;
  function codeInput(x) {
    if ($('screen-title').hidden || !$('rank').hidden || isOpen('metal')) return;
    const r = codeStep(METAL_CODE, metalCode, x);
    metalCode = r.progress;
    if (r.done) { metalCode = 0; if (unlock('metal')) unlockFx(); }
  }
  function unlockFx() {
    chime();
    const u = $('unlock'); u.hidden = false;
    u.firstElementChild.animate([{ transform: 'scale(.3)', opacity: 0 }, { transform: 'scale(1.1)', opacity: 1, offset: 0.4 }, { transform: 'scale(1)', opacity: 1 }], { duration: 450, easing: 'ease-out' });
    setTimeout(() => { u.hidden = true; }, 1800);
  }
  function chime() { // ピロリロリン（4音。素材は使わず WebAudio で）
    try {
      const AC = window.AudioContext || window.webkitAudioContext, ac = new AC(), t = ac.currentTime + .02;
      [659, 784, 988, 1319].forEach((f, i) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'square'; o.frequency.value = f;
        g.gain.setValueAtTime(0, t + i * .09); g.gain.linearRampToValueAtTime(.12, t + i * .09 + .01); g.gain.exponentialRampToValueAtTime(.001, t + i * .09 + .22);
        o.connect(g); g.connect(ac.destination); o.start(t + i * .09); o.stop(t + i * .09 + .24);
      });
      setTimeout(() => ac.close && ac.close(), 1000);
    } catch (e) { /* 音が出せなくても解放はする */ }
  }
  // スワイプとタップを拾う。ボタン・バナー・階級えらびの上で始まった操作は数えない（ボタンはふつうに押せる）
  const titleEl = $('screen-title');
  const gStart = (x, y, target) => { touch0 = target.closest('button, a, .rank') ? null : { x, y, t: performance.now() }; };
  const gEnd = (x, y) => {
    if (!touch0) return;
    const d = performance.now() - touch0.t, dir = R.swipeDir(x - touch0.x, y - touch0.y);
    touch0 = null;
    codeInput(d > 1200 ? null : dir); // ゆっくりすぎる操作・斜めは失敗
  };
  titleEl.addEventListener('touchstart', e => { const p = e.changedTouches[0]; gStart(p.clientX, p.clientY, e.target); }, { passive: true });
  let lastTouch = 0; // タッチのあとに来るマウスのまねイベントは数えない
  titleEl.addEventListener('touchend', e => { const p = e.changedTouches[0]; gEnd(p.clientX, p.clientY); lastTouch = performance.now(); }, { passive: true });
  titleEl.addEventListener('touchcancel', () => { touch0 = null; }, { passive: true });
  titleEl.addEventListener('mousedown', e => { if (performance.now() - lastTouch > 800) gStart(e.clientX, e.clientY, e.target); }); // パソコンではマウスのドラッグで
  titleEl.addEventListener('mouseup', e => { if (performance.now() - lastTouch > 800) gEnd(e.clientX, e.clientY); });

  window.__chiro = { get state() { return S; }, get phase() { return phase; }, log: testLog, onMark: null, codeStep, METAL_CODE, codeInput, isOpen };
  if (AUTO) autoClick($('btn-start'));
  else if (Q.has('rank')) openRank();
})();
