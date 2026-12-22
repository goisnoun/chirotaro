/*
 * app.js — チロ太郎の画面・流れ・カメラ・演出
 *   ルールの計算：rules.js（役の種類。チンチロモンスターと共通）／battle.js（青鬼戦・赤鬼戦の進行と役の値）
 *   画像解析：vision.js（チンチロモンスターのものをそのまま使う）
 *
 * テスト用のURLパラメータ：
 *   ?oni=blue|red   ルーレットの結果を固定
 *   ?manual         カメラが使えても「目を入力」を出す
 *   ?auto=124,456…  目を順に自動で入れてボタンも自動で押す（ヘッドレス確認用）。&fast で演出を速く
 */
(function () {
  'use strict';
  const R = window.DiceRules, B = window.ChiroBattle;
  const { VISION, analyze, coverCrop, Vote, Stabilizer } = window.DiceVision;
  const $ = id => document.getElementById(id);
  const Q = new URLSearchParams(location.search);
  const FORCE_ONI = Q.get('oni');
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
  const die = v => `<svg class="die" viewBox="0 0 100 100" role="img" aria-label="${v}"><rect x="5" y="5" width="90" height="90" rx="18" fill="#fff" stroke="#17161d" stroke-width="7"/>` +
    (PIPS[v] || []).map(([x, y]) => v === 1 ? `<circle cx="50" cy="50" r="15" fill="#e0262c"/>` : `<circle cx="${x}" cy="${y}" r="9.5" fill="#17161d"/>`).join('') + '</svg>';
  const DANGO = '<span class="dango" aria-hidden="true"><i></i><i></i><i></i></span>';

  const testLog = [];   // ヘッドレス確認用の記録（演出の3段もここに残す）
  const mark = (type, data) => {
    const e = Object.assign({ type, t: Math.round(performance.now()) }, data);
    testLog.push(e);
    if (window.__chiro && window.__chiro.onMark) window.__chiro.onMark(e); // 確認用（tests/fx-peek.html）
  };

  /* =================== 画面切り替え =================== */
  function show(id) {
    for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
    if (id === 'screen-battle') startCamera(); else stopCamera();
  }

  /* =================== タイトル・ルーレット =================== */
  let rlTimer = 0;
  function openRoulette() {
    show('screen-title');
    clearTimeout(rlTimer);
    const box = $('roulette');
    box.hidden = false; box.className = 'roulette spinning';
    $('rl-msg').hidden = true; $('rl-actions').innerHTML = '';
    const final = FORCE_ONI === 'red' || FORCE_ONI === 'blue' ? FORCE_ONI : (Math.random() < 0.5 ? 'red' : 'blue');
    const steps = 14 + (final === 'blue' ? 1 : 0); // 赤から交互に光らせて、final で止まる
    let i = 0;
    const tick = () => {
      const cur = i % 2 === 0 ? 'red' : 'blue';
      $('rl-red').classList.toggle('lit', cur === 'red');
      $('rl-blue').classList.toggle('lit', cur === 'blue');
      if (i >= steps) return rlStop(final);
      i++;
      rlTimer = setTimeout(tick, T(60 + i * i * 1.6)); // だんだん遅く
    };
    tick();
  }
  function rlStop(final) {
    mark('roulette', { result: final });
    const box = $('roulette'), msg = $('rl-msg'), act = $('rl-actions');
    box.className = 'roulette stopped ' + final;
    msg.hidden = false;
    msg.innerHTML = final === 'blue'
      ? '<b class="blue">あおおにせん！</b><br>あおおには みんなの目を うばって かいふくする。HPを 0にすれば かち！'
      : '<b class="red">あかおにせん！</b><br>あかおには みんなの目を うばって こうげきしてくる。HPを 0にすれば かち！';
    act.innerHTML = '<button class="win-btn big" id="rl-go">▶ たたかいへ</button>';
    $('rl-go').onclick = () => startBattle(final);
    autoClick(act.querySelector('button'));
  }
  $('btn-start').onclick = openRoulette;

  /* =================== バトル =================== */
  let S = null;              // battle.js の状態
  let phase = 'off';         // wait（振るのを待つ）／reading（読み取り）／busy（演出中）／over
  let dispHp = 0;            // 画面に出している鬼のHP
  // ステータス行：その周に各キャラが出した目・合計・チェーン（⇧）・鬼に奪われた目。{ id: { dice, sum, chain, stolen } }。次の周の最初の目を読んだら空にする
  let dispChain = null;      // 桃太郎の連続攻撃の演出中は、攻撃前のチェーン数（＋●）を出したままにする
  let rows = {}, rowsRound = 0, rowBackup = null;
  const sumOf = d => d.reduce((a, b) => a + b, 0);
  // ⇧（太い中抜きの上向き矢印。フォントによって細く出るので絵で描く）
  const CHAIN_ARROW = '<svg viewBox="0 0 20 22" width="17" height="19"><path d="M10 1.5 L18.5 11 H13.5 V20.5 H6.5 V11 H1.5 Z" fill="#ffd23f" stroke="#fff6c8" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  function syncRows() { if (S && S.round !== rowsRound) { rows = {}; rowsRound = S.round; } }

  function buildParty() {
    $('party').innerHTML = B.PARTY.map(p => `<div class="member" data-id="${p.id}">` + (p.id === 'momotaro' ? '<div id="m-bonus" class="m-bonus" hidden></div>' : '') +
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
  for (const p of B.PARTY) for (const k of [1, 2]) { const i = new Image(); i.src = `assets/sprites/${p.sprite}-side-${k}.png`; }

  const ONI_IMG = { blue: 'assets/oni/oni-blue-flipped.png', red: 'assets/oni/oni-red-flipped.png' };
  const oniName = () => B.nameOf('oni', S ? S.oniKind : 'blue');
  let dispParty = {};        // 画面に出している一行のHP（赤鬼の攻撃は1人ずつ減らして見せる）
  let dispRound = 1;         // 画面に出しているターン（鬼の番の演出中は、まだその周のまま）

  function startBattle(kind) {
    clearTimeout(rlTimer);
    $('roulette').hidden = true;
    S = B.create({ oni: kind === 'red' ? 'red' : 'blue' });
    dispHp = S.oniHp; dispParty = Object.assign({}, S.hp);
    $('oni-max').textContent = S.oniMax;
    $('oni-img').src = ONI_IMG[S.oniKind]; $('oni-img').alt = oniName();
    $('oni-name').textContent = oniName();
    $('oni').className = 'oni ' + S.oniKind;
    for (const m of document.querySelectorAll('#party .member')) m.classList.remove('down');
    $('result').hidden = true; $('yaku-win').hidden = true; $('fx').innerHTML = '';
    show('screen-battle');
    mark('battle_start', { oni: S.oniKind, oniHp: S.oniHp });
    rows = {}; rowsRound = S.round; rowBackup = null; dispRound = S.round;
    talk('', '');
    nextActor();
  }

  function renderAll(cursorWho) {
    const c = S && B.current(S);
    const who = cursorWho !== undefined ? cursorWho : c && c.who;
    $('round-tag').textContent = `ターン ${dispRound}`;
    setOniHp(dispHp, true);
    // 番の表示：その人が列から少し左へはみ出す（▼やハイライトの代わり）。鬼は少し前（右）へ出る
    for (const m of document.querySelectorAll('#party .member')) {
      m.classList.toggle('now', who === m.dataset.id && !S.over);
      m.classList.toggle('rest', !!S.restNow[m.dataset.id]);
      m.classList.toggle('down', dispParty[m.dataset.id] <= 0);
    }
    $('oni').classList.toggle('now', who === 'oni' && !S.over);
    // 桃太郎のところに、チェーンで溜まったボーナス（連続攻撃の回数）を「＋●」で
    const mb = $('m-bonus');
    const chainNow = dispChain != null ? dispChain : S.chain;
    mb.hidden = !(chainNow > 0) || S.over || dispParty.momotaro <= 0;
    mb.textContent = '＋' + chainNow;
    // ステータス行：「ももたろう　HP 10 / 30　⚀⚁⚂　12　＋6　⇧」（目を出したあとも、その周のあいだは残す。鬼に奪われた目は印つき）
    $('stat').innerHTML = B.PARTY.map(p => {
      const r = rows[p.id], hp = Math.max(0, dispParty[p.id]);
      const dice = r ? r.dice.map((v, i) => `<span class="sd${r.stolen && r.stolen.includes(i) ? ' stolen' : ''}" data-i="${i}">${die(v)}</span>`).join('') : '';
      return `<div class="stat-row${hp <= 0 ? ' down' : ''}" data-id="${p.id}"><span class="st-name">${p.name}</span>` +
        `<span class="st-hp">HP <b class="${hp <= 0 ? 'zero' : hp <= B.PARTY_HP / 3 ? 'low' : ''}">${hp}</b>/${B.PARTY_HP}</span>` +
        `<span class="st-dice">${dice}</span><b class="st-sum">${r ? r.sum : ''}</b>` +
        `<span class="st-bonus">${p.id === 'momotaro' && chainNow > 0 && hp > 0 ? '＋' + chainNow : ''}</span>` +
        `<span class="st-chain">${r && r.chain ? `<i aria-label="チェーン">${CHAIN_ARROW}</i>` : ''}</span></div>`;
    }).join('');
  }
  function setOniHp(v, instant) {
    dispHp = v;
    $('oni-hp').textContent = Math.max(0, v);
    const fill = $('oni-hpfill'), pct = Math.max(0, v) / S.oniMax * 100;
    if (instant) { fill.style.transition = 'none'; fill.offsetWidth; } // eslint-disable-line no-unused-expressions
    fill.style.width = pct + '%';
    fill.classList.toggle('low', pct <= 25);
    if (instant) requestAnimationFrame(() => { fill.style.transition = ''; });
  }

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
    $('cmd-list').innerHTML = items.map((it, k) => `<button class="cmd-btn${k === first ? ' main' : ''}">${it.label}</button>`).join('');
    $('cmd-list').querySelectorAll('button').forEach((b, k) => { b.onclick = items[k].act || null; });
    if (first >= 0) autoClick($('cmd-list').querySelectorAll('button')[first]);
  }

  const turnName = c => c.who === 'oni' ? oniName() : B.nameOf(c.who);
  const turnTitle = c => `${turnName(c)}の ばん！`;
  // カメラ枠の上の案内（読み取りの状態など）
  function guide(main, sub) { $('stage-ask').innerHTML = (main || '') + (sub ? `<small>${sub}</small>` : ''); }
  const SKIP_TEXT = { hifumi: 'ヒフミで 1回やすみ', shigoro: 'シゴロで おにの ばん なし', 'oni-shigoro': 'おにの シゴロで 1回やすみ', nodice: 'うばう目が ない' }; // 左下には出さない（ボタンだけ）

  // 次の番へ（休みの番は飛ばして実況で知らせる）
  function nextActor() {
    if (S.over) return finish();
    const skipped = B.skipRests(S);
    showSkips(skipped, 0);
  }
  function showSkips(list, k) {
    if (k >= list.length) return S.over ? finish() : beginWait();
    const sk = list[k];
    mark('skip', { who: sk.who, why: sk.why, round: sk.round });
    if (sk.why === 'down') return showSkips(list, k + 1); // 倒れている仲間は黙って飛ばす
    phase = 'wait'; stopReading(); dispRound = S.round;
    renderAll(sk.who);
    guide('');
    cmdKey = ''; // 休みが続いても「つぎへ」を作り直す
    setCmd(`${B.nameOf(sk.who)}は おやすみ`, [{ label: SKIP_TEXT[sk.why], disabled: true }, { label: 'つぎへ', act: () => showSkips(list, k + 1) }]);
  }
  function beginWait() {
    phase = 'wait';
    stopReading();
    const c = B.current(S);
    rowBackup = null; dispRound = S.round;
    renderAll();
    guide('');
    $('stage-pause').hidden = false;
    cmdKey = '';
    if (c.kind === 'steal') { // 鬼は振らない：一行の目から3つ奪う
      $('stage-pause').innerHTML = `👹 ${oniName()}が みんなの目を<br>うばいにくる！`;
      return setCmd(turnTitle(c), [{ label: 'おにの ばん', act: oniTurn }]);
    }
    $('stage-pause').innerHTML = '🎲 サイコロを ふったら<br>「振ったらタップ」を おしてね';
    setCmd(turnTitle(c), [{ label: '振ったらタップ', act: beginReading }]);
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
        rows[c.who] = Object.assign({}, rows[c.who], { dice: vals, sum: sumOf(vals) }); // 合計＝チェーンで比べる数
        renderAll();
      }
      $('chips').hidden = true;
      return setCmd(title, [{ label: 'こうげき', act: () => act(vals) },
        { label: '再読み取り', act: reread }]);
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
  function reread() {
    if (!reading()) return;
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

  /* ---------- 攻撃・回復 ---------- */
  async function act(vals) {
    if (phase !== 'reading') return;
    phase = 'busy';
    stopReading();
    $('stage-pause').hidden = false;
    $('stage-pause').innerHTML = '⚔️ こうげき中…';
    const c = B.current(S);
    setCmd(turnTitle(c), [{ label: '…', disabled: true }]);
    guide('');
    const ev = B.apply(S, vals);
    rowBackup = null;
    if (ev.chainUp && rows[ev.who]) rows[ev.who].chain = ev.chain; // 出目越えした人の行にチェーンを残す
    mark('event', { who: ev.who, kind: ev.kind, round: ev.round, dice: ev.dice, sum: ev.sum, yaku: ev.yaku.name, value: ev.value, from: ev.from, to: ev.to, chain: ev.chain, chainUp: ev.chainUp, hits: ev.hits.map(h => h.dmg) });
    dispChain = ev.who === 'momotaro' ? ev.chain : null; // 連続攻撃が終わるまで ＋● を出しておく
    renderAll(ev.who); // ⇧・＋● は攻撃の前に出す（鬼のHPは演出で減らす）
    const yname = ev.instant ? 'ピンゾロ' : ev.yaku.name, isYaku = ev.yaku.id !== 'none';
    talk(isYaku ? yname : '', '');                    // 役が出たときだけ：役名（演出の第1段と同時）
    await animate(ev);
    dispChain = null;
    if (isYaku) talk(yname, resultText(ev));          // 結果
    renderAll();
    if (ev.over) return finish();
    nextActor();
  }
  // 鬼の番：一行の目（ステータス行に残っている目）から一番強い3つを奪って、青鬼は回復／赤鬼は攻撃
  async function oniTurn() {
    if (phase !== 'wait') return;
    phase = 'busy';
    stopReading();
    $('stage-pause').hidden = false;
    $('stage-pause').innerHTML = `👹 ${oniName()}が 目を うばった！`;
    const c = B.current(S);
    setCmd(turnTitle(c), [{ label: '…', disabled: true }]);
    guide('');
    const ev = B.steal(S);
    mark('event', { who: 'oni', kind: 'steal', action: ev.action, round: ev.round, dice: ev.dice, picks: ev.picks.map(p => p.who + p.i), yaku: ev.yaku.name, value: ev.value,
      from: ev.from, to: ev.to, amount: ev.amount, hits: ev.hits && ev.hits.map(h => ({ who: h.who, from: h.from, to: h.to, down: h.down })) });
    const yname = ev.instant ? 'ピンゾロ' : ev.yaku.name, isYaku = ev.yaku.id !== 'none';
    await stealFx(ev);                                // 奪った3つが鬼へ飛んでいく
    talk(isYaku ? yname : '', '');
    await animateOni(ev);
    if (isYaku) talk(yname, resultText(ev));
    dispParty = Object.assign({}, S.hp);
    renderAll();
    if (ev.over) return finish();
    nextActor();
  }
  function resultText(ev) {
    const sep = ' ／ ', on = B.nameOf('oni', S.oniKind);
    if (ev.kind === 'steal') {
      let t = `<span class="talk-dice">${ev.dice.map(die).join('')}</span>を うばった` + sep;
      if (ev.instant) return t + `<b class="red">${on}の かち</b>`;
      if (ev.action === 'heal') t += `${on} ${ev.amount} かいふく` + (ev.to >= S.oniMax && ev.amount < ev.value ? '（まんたん）' : '');
      else {
        t += ev.hits.map(h => `${B.nameOf(h.who)} ${h.dealt}`).join('・') + ' ダメージ';
        const downs = ev.hits.filter(h => h.down).map(h => B.nameOf(h.who));
        if (downs.length) t += sep + downs.join('・') + ' たおれた';
      }
      if (ev.rest === 'weakest') t += sep + `${B.nameOf(ev.restWho)} つぎの ターン やすみ`;
      if (ev.rest === 'self') t += sep + 'おに つぎの ターン やすみ';
      return t;
    }
    if (ev.instant) return `${B.nameOf(ev.who)} → いちげきひっさつ`;
    let t = ev.hits.length > 1 ? `${B.nameOf(ev.who)} ${ev.hits.length}れんぞく → ${on}に ${ev.hits.map(h => h.dmg).join('＋')} ダメージ` : `${B.nameOf(ev.who)} → ${on}に ${ev.dealt} ダメージ`;
    if (ev.chainUp) t += sep + `<b class="gold">チェーン${ev.chain}</b>`;
    if (ev.oniBlocked) t += sep + 'おにの ばん なし';
    if (ev.rest === 'self') t += sep + 'つぎの ターン やすみ';
    return t;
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
  function yakuWindow(text, special) {
    const w = $('yaku-win');
    w.textContent = text;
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

  // 第2段：キャラは定位置のまま、鬼を中心に粒子と光の輪。攻撃したキャラの口元へ きびだんごが吸い込まれる
  const COLORS = { inu: ['#fff', '#ffe27a'], saru: ['#ffb347', '#fff1a8'], kiji: ['#7dff9a', '#d8ffb0'], momotaro: ['#fff', '#ffd1e0'] };
  async function attackFx(who) {
    mark('anim2_fx', { who, style: 'burst' });
    const m = document.querySelector(`#party .member[data-id="${who}"] .spr`), mr = rectIn(m);
    const mouth = { x: mr.x + mr.w * 0.3, y: mr.y + mr.h * 0.47 };
    const d = el('fx-dango', mouth.x - 30, mouth.y - 18, DANGO);
    const gulp = anim(d, [{ transform: 'translate(-50%,-50%) scale(1.1)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(1.1)', opacity: 1, offset: 0.35 },
      { transform: 'translate(calc(-50% + 30px), calc(-50% + 18px)) scale(.15)', opacity: 0.2 }], 520, { easing: 'ease-in' });
    m.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-6px) scale(1.06)' }, { transform: 'translateY(0)' }], { duration: T(300), delay: T(360) });
    await gulp; d.remove();
    const o = oniBody(), [c1, c2] = COLORS[who] || COLORS.inu;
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
  // 桃太郎だけ：鬼のそばへ前進して剣を振り下ろす（横向きスプライト1枚＋移動・回転＋斬撃の弧＋鬼の白フラッシュ）
  // 連続攻撃（1＋チェーン数）は、鬼のそばに留まったまま間を空けずに斬る。onHit(k) で数字とHPを出す
  async function swingFx(times, onHit) {
    mark('anim2_fx', { who: 'momotaro', style: 'swing', times });
    const m = document.querySelector('#party .member[data-id="momotaro"] .spr'), mr = rectIn(m), orc = rectIn($('oni-img'));
    const ghost = document.createElement('img');
    ghost.src = 'assets/sprites/momotaro-side-1.png'; ghost.className = 'fx-hero';
    Object.assign(ghost.style, { left: mr.x + 'px', top: mr.y + 'px', width: mr.w + 'px', height: mr.h + 'px' });
    fx.appendChild(ghost); m.style.visibility = 'hidden';
    const tx = orc.x + orc.w * 0.66 - mr.x, ty = orc.y + orc.h * 0.30 - mr.y;
    const at = (r, s) => `translate(${tx}px, ${ty}px) rotate(${r}deg) scale(${s || 1.15})`;
    const oi = $('oni-img'), o = oniBody();
    await anim(ghost, [{ transform: 'translate(0,0)' }, { transform: at(0) }], 300, { easing: 'ease-in-out' });
    let last = Promise.resolve();
    for (let k = 0; k < times; k++) {
      const fwd = k % 2 === 0; // 2回目からは振り上げ・振り下ろしを交互に（返す刀）
      await anim(ghost, [{ transform: at(k ? (fwd ? -38 : 18) : 0) }, { transform: at(fwd ? 18 : -38) }], k ? 90 : 150); // ふりかぶる
      const slash = el('fx-slash', o.x + orc.w * 0.05, o.y - orc.h * 0.1 + (k % 2) * 16);
      const sw = anim(ghost, [{ transform: at(fwd ? 18 : -38) }, { transform: at(fwd ? -38 : 18) }], 120, { easing: 'ease-in' });
      const sl = anim(slash, [{ transform: `translate(-50%,-50%) rotate(${fwd ? -40 : 200}deg) scale(.6)`, opacity: 0 }, { transform: `translate(-50%,-50%) rotate(${fwd ? 10 : 160}deg) scale(1)`, opacity: 1, offset: 0.45 },
        { transform: `translate(-50%,-50%) rotate(${fwd ? 30 : 140}deg) scale(1.08)`, opacity: 0 }], 300).then(() => slash.remove());
      await sw;
      oi.classList.add('flash');
      last = onHit(k) || last;
      await wait(70); oi.classList.remove('flash');
      if (k === times - 1) await sl;
    }
    await anim(ghost, [{ transform: at(times % 2 ? -38 : 18) }, { transform: 'translate(0,0) rotate(0) scale(1)' }], 240, { easing: 'ease-in-out' });
    ghost.remove(); m.style.visibility = '';
    return last;
  }
  // 回復：鬼を中心にした緑の光
  async function healFx() {
    mark('anim2_fx', { who: 'oni', style: 'heal' });
    const o = oniBody();
    const ring = el('fx-ring heal', o.x, o.y), glow = el('fx-glow', o.x, o.y);
    const ps = [];
    for (let i = 0; i < 18; i++) {
      const x = o.x + (Math.random() - 0.5) * o.r.w * 0.8, y = o.y + o.r.h * (0.1 + Math.random() * 0.3);
      const p = el('fx-spark heal', x, y);
      ps.push(anim(p, [{ transform: 'translate(-50%,-50%) scale(.4)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.3 },
        { transform: `translate(-50%, calc(-50% - ${80 + Math.random() * 90}px)) scale(.5)`, opacity: 0 }], 650 + Math.random() * 250, { delay: T(Math.random() * 200) }).then(() => p.remove()));
    }
    $('oni-img').classList.add('healing');
    await Promise.all([anim(ring, [{ transform: 'translate(-50%,-50%) scale(1.6)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.4 }, { transform: 'translate(-50%,-50%) scale(.4)', opacity: 0 }], 700).then(() => ring.remove()),
      anim(glow, [{ opacity: 0 }, { opacity: 1, offset: 0.4 }, { opacity: 0 }], 800).then(() => glow.remove())].concat(ps));
    $('oni-img').classList.remove('healing');
  }
  // 第3段：数字ポップ（白太字＋黒縁。小→大に弾んで、少し浮いて消える。約0.9秒）
  function pop(text, kind, k, at) {
    mark('anim3_pop', { text: String(text), kind });
    const o = at || oniBody(), dx = k ? ((k % 2 ? -1 : 1) * 28 * Math.ceil(k / 2)) : 0, dy = k ? -18 * k : 0;
    const p = el('fx-pop' + (kind === 'heal' ? ' heal' : kind === 'note' ? ' note' : ''), o.x + dx, o.y + dy, String(text));
    return anim(p, [{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1.35)', opacity: 1, offset: 0.18 },
      { transform: 'translate(-50%,-50%) scale(.95)', opacity: 1, offset: 0.3 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.4 },
      { transform: 'translate(-50%, calc(-50% - 22px)) scale(1)', opacity: 1, offset: 0.78 }, { transform: 'translate(-50%, calc(-50% - 34px)) scale(1)', opacity: 0 }], POP_MS, { easing: 'linear' }).then(() => p.remove());
  }

  async function animate(ev) {
    const name = ev.instant ? 'ピンゾロ！' : ev.yaku.name;
    await yakuWindow(name, ev.special);
    const hit = k => { // k 回目の数字とHP
      const h = ev.hits[k];
      if (!h) return null;
      const p = pop(ev.instant ? 'いちげき!!' : h.dmg, 'dmg', k);
      setOniHp(h.to);
      return p;
    };
    let p;
    if (ev.who === 'momotaro') p = await swingFx(ev.hits.length, hit);
    else { await attackFx(ev.who); p = hit(0); }
    renderAll(ev.who);
    if (ev.chainUp && $('m-bonus') && !$('m-bonus').hidden) $('m-bonus').animate([{ transform: 'scale(1.8)' }, { transform: 'scale(1)' }], { duration: T(450), easing: 'ease-out' });
    await p;
  }

  // 奪う：ステータス行の3つの目が鬼の口へ飛んでいき、吸い込まれる。元の目には「奪われた」印
  async function stealFx(ev) {
    mark('anim0_steal', { dice: ev.dice, picks: ev.picks.map(p => p.who + p.i) });
    const oi = $('oni-img').getBoundingClientRect();
    const mouth = { x: oi.left + oi.width * 0.6, y: oi.top + oi.height * 0.34 };
    const starts = ev.picks.map(p => {
      const d = document.querySelector(`.stat-row[data-id="${p.who}"] .sd[data-i="${p.i}"]`);
      return d ? d.getBoundingClientRect() : { left: mouth.x, top: window.innerHeight, width: 16, height: 16 };
    });
    for (const p of ev.picks) if (rows[p.who]) rows[p.who].stolen = (rows[p.who].stolen || []).concat([p.i]);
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
    await anim($('oni-img'), [{ transform: 'scale(1)' }, { transform: 'scale(1.08, .94)' }, { transform: 'scale(1)' }], 260); // ごくん
  }

  // 鬼の番の演出：役名 → 回復（青）／一行へのカスケード攻撃（赤） → 数字
  async function animateOni(ev) {
    await yakuWindow(ev.instant ? 'ピンゾロ！' : ev.yaku.name, ev.special);
    if (ev.instant) { // 鬼がピンゾロを奪った：即勝ち
      mark('anim2_fx', { who: 'oni', style: 'pinzoro' });
      $('oni-img').classList.add('healing');
      await anim($('oni-img'), [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], 600);
      $('oni-img').classList.remove('healing');
      await pop('ピンゾロ!!', 'note');
      return;
    }
    if (ev.action === 'heal') {
      await healFx();
      const p = pop('+' + ev.amount, 'heal');
      setOniHp(ev.to);
      await p;
      return;
    }
    mark('anim2_fx', { who: 'oni', style: 'cascade' });
    await anim($('oni-img'), [{ transform: 'translateX(0)' }, { transform: 'translateX(26px) scale(1.05)' }, { transform: 'translateX(0)' }], 360, { easing: 'ease-in-out' });
    for (const h of ev.hits) { // 下の仲間から1人ずつ
      const m = document.querySelector(`#party .member[data-id="${h.who}"] .spr`), r = rectIn(m), c = { x: r.cx, y: r.cy };
      const ring = el('fx-ring hit', c.x, c.y);
      const ps = [];
      for (let i = 0; i < 10; i++) {
        const a = Math.PI * 2 * i / 10, dist = 30 + Math.random() * 30, sp = el('fx-spark', c.x, c.y);
        sp.style.background = i % 2 ? '#ff5a4f' : '#fff';
        ps.push(anim(sp, [{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(a) * dist}px), calc(-50% + ${Math.sin(a) * dist}px)) scale(.3)`, opacity: 0 }], 420).then(() => sp.remove()));
      }
      m.classList.add('flash');
      m.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(0)' }], { duration: T(280) });
      const ringDone = anim(ring, [{ transform: 'translate(-50%,-50%) scale(.2)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 0 }], 420).then(() => ring.remove());
      await wait(90); m.classList.remove('flash'); await wait(60); m.classList.add('flash'); await wait(90); m.classList.remove('flash');
      const p = pop(h.dealt, 'dmg', 0, { x: c.x - r.w * 0.6, y: c.y });
      dispParty[h.who] = h.to;
      renderAll('oni');
      await Promise.all([ringDone].concat(ps));
      if (h.down) await pop('たおれた！', 'note', 0, { x: c.x - r.w * 0.6, y: c.y + 14 });
      else await p;
    }
  }

  /* ---------- 勝敗 ---------- */
  function finish() {
    phase = 'over';
    stopReading();
    renderAll(null);
    const party = S.winner === 'party';
    mark('finish', { winner: S.winner, why: S.why, round: S.round, oniHp: S.oniHp, hp: Object.assign({}, S.hp) });
    $('stage-pause').hidden = false;
    $('stage-pause').innerHTML = party ? '🎉 しょうり！' : '👹 まけ…';
    $('oni').classList.toggle('defeated', party);
    $('oni').classList.toggle('win', !party);
    const yw = $('yaku-win');
    yw.textContent = party ? 'たおした！' : S.why === 'pinzoro' ? 'うばわれた…' : 'ぜんめつ…';
    yw.className = 'yaku-win'; yw.hidden = false;
    guide('');
    setCmd(party ? 'しょうり！' : 'まけ…', [{ label: 'けっかを みる', act: showResult }]);
    setTimeout(() => { if (phase === 'over' && $('result').hidden) showResult(); }, T(1800));
  }
  function showResult() {
    if (phase !== 'over') return;
    const party = S.winner === 'party';
    $('result').hidden = false;
    $('result').className = 'result ' + (party ? 'win' : 'lose');
    $('result-title').textContent = party ? 'しょうり！' : 'まけ…';
    const on = oniName();
    $('result-text').innerHTML = party
      ? (S.why === 'pinzoro' ? `ピンゾロで いちげきひっさつ！<br>${S.round}ターン目で ${on}を たおした！` : `${S.round}ターン目で ${on}を たおした！`)
      : S.why === 'pinzoro' ? `${on}に ピンゾロを うばわれた…<br>${on}の のこりHP ${S.oniHp}` : `${S.round}ターン目で 一行が ぜんめつ…<br>${on}の のこりHP ${S.oniHp}`;
    if (AUTO) { // ヘッドレス確認用の出力
      const out = $('test-out');
      out.textContent = JSON.stringify({ oni: S.oniKind, winner: S.winner, why: S.why, round: S.round, oniHp: S.oniHp, hp: S.hp, log: testLog });
      document.title = 'DONE ' + S.winner;
    }
  }
  $('btn-again').onclick = () => { $('result').hidden = true; phase = 'off'; openRoulette(); };
  $('btn-title').onclick = () => { $('result').hidden = true; phase = 'off'; $('roulette').hidden = true; show('screen-title'); };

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
  $('btn-clear-taps').onclick = e => { e.stopPropagation(); leaveStill(); confirmed = null; held = null; vote.reset(); stab.reset(); renderRead(); };
  $('btn-debug').onclick = e => { e.stopPropagation(); showDebug = !showDebug; $('btn-debug').textContent = '表示:' + (showDebug ? 'ON' : 'OFF'); if (latest && reading() && !still) draw(latest, video.clientWidth, video.clientHeight); };
  let stageSize = '';
  new ResizeObserver(() => {
    const st = $('stage'), sz = st.clientWidth + 'x' + st.clientHeight;
    if (stageSize && sz !== stageSize && !confirmed && !held && !still) { vote.reset(); stab.reset(); stable = null; }
    stageSize = sz;
    redrawStill();
  }).observe($('stage'));
  document.addEventListener('visibilitychange', () => { if (document.hidden) { vote.reset(); stab.reset(); } });

  window.__chiro = { get state() { return S; }, get phase() { return phase; }, log: testLog, onMark: null };
  if (AUTO) autoClick($('btn-start'));
  else if (Q.has('rl')) openRoulette(); // 確認用：開いたらすぐルーレット
})();
