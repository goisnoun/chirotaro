/*
 * battle.js — チロ太郎のバトル進行（画面・カメラに関係しない計算だけ）
 *
 * 溜め→一斉攻撃→奪う→反撃モデル。1ラウンド：
 *   1. 家来3人（犬→雉→猿）が順番にサイコロ3個を振って溜める。溜め＝役の値（下の YAKU_NUM。チンチロモンスターと同じ）。桃太郎は振らない。
 *   2. 桃太郎の号令で一斉攻撃。ダメージ＝3人の溜めの合計×チェーン倍率。鬼のHPが0になれば勝ち（奪う・反撃はなし）。
 *   3. 鬼が生き残っていたら、一人につき1つずつ目を奪う（組み合わせた役の値が一番大きくなる3つ）。
 *      3人全員から1（赤きびだんご）を奪えたら、その時点で一行の負け。
 *   4. 奪った目で作った役の値で反撃（全体攻撃）。一行の共有HPから引く。0になったら負け。
 *   ・シゴロ：鬼が1回休み（そのラウンドの 3・4 がなくなる。同じラウンドに2人出しても1回分）。
 *   ・ヒフミ：出した家来が次のラウンドを1回休み（振らない・攻撃に入らない）。1・2・3の目は休みのラウンドも残り、鬼はそこからも奪える。
 *   ・チェーン：出目の合計（3つの目の和）が、直前に振った人の合計より大きければ1つつながる（最大2つ）。溜めでは比べない（2・2・2は溜め18、比べるのは合計6）。
 *   ・HPは一行で共有。家来が倒れることはない。
 *   ・奪い返し：前のラウンドに鬼が奪った目（反撃の役）とまったく同じ目（並びは問わない）を家来の誰かが出したら、その役の値だけ共有HPが回復（上限まで・1ラウンド1回）。鬼が休んだラウンドの次は対象なし。
 *   ・鬼が奪った目でシゴロ（4・5・6）を作ったら、いぬが次のラウンドを1回休み（ヒフミの休みと同じ扱い）。そのラウンドのチェーン倍率が×3なら休みにならない（反撃30はそのまま）。
 *   ・記録：鬼に与えたダメージの合計（dealt）と、家来ごとの食べた数＝出した目の合計（eaten。休みのラウンドは数えない）。MVPは食べた数の一番多い家来。
 *   ・鬼メタル戦だけ：家来がピンゾロを出すと、即勝ちではなく鬼メタルが逃げて終わり（winner 'none'・why 'flee'。討伐には数えない）。
 */
(function (root) {
  'use strict';

  /* ===== 数値（ここを変えるだけで反映される） ===== */
  const ONI = {                // 鬼の階級。行動は同じで、HP と画面に出す討伐確率だけ違う
    red: { id: 'oni', name: 'あかおに', hp: 350, rate: 30 },
    blue: { id: 'oni', name: 'あおおに', hp: 500, rate: 10 },
    metal: { id: 'oni', name: '鬼メタル', hp: 650, rate: 1, pinzoroFlee: true } // 解放するまで選べない。家来のピンゾロで逃げる（勝ちでも負けでもない）
  };
  const PARTY_HP = 100;        // 一行の共有HP
  const ONI_SHIGORO_SLEEPS = 'inu'; // 鬼が奪った目でシゴロを作ったら、次のラウンドを休む家来
  const CHAIN_MULT = [1, 2, 3]; // チェーン 0・1・2 の倍率
  const PARTY_PINZORO_WINS = true; // 【仮置き】家来が自分の3つで 1・1・1 を出したら一行の即勝ち。false にすると普通の溜めとして続く
  const RED_DANGO = 1;         // 赤きびだんごの目
  const YAKU_NUM = {           // 役の値（家来の溜めと鬼の反撃で共通）
    ZOROME_MULT: 3,            // ゾロ目：合計×3
    SHIGORO: 30,               // シゴロ：30（合計15×2）
    ME_MULT: 2,                // 目あり：（ペアの目＋残りの目）×2
    HIFUMI: 6                  // ヒフミ：6
  };

  const HERO = { id: 'momotaro', name: 'ももたろう', sprite: 'momotaro' }; // 号令だけ。振らない
  const PARTY = [ // 画面の縦並び（上から。桃太郎はこの上）
    { id: 'saru', name: 'さる', sprite: 'saru' },
    { id: 'kiji', name: 'きじ', sprite: 'kiji' },
    { id: 'inu', name: 'いぬ', sprite: 'inu' }
  ];
  const ORDER = ['inu', 'kiji', 'saru']; // 振る順（縦並びの下から上）
  const kindOf = k => ONI[k] ? k : 'red';
  const nameOf = (id, kind) => id === 'oni' ? ONI[kindOf(kind)].name : ([HERO].concat(PARTY).find(p => p.id === id) || {}).name || id;
  const SPECIAL = ['pinzoro', 'zorome', 'shigoro']; // 役名ウィンドウを長く出す役
  const sumOf = d => d.reduce((a, b) => a + b, 0);
  const sameDice = (a, b) => a.slice().sort().join() === b.slice().sort().join(); // 並びは問わない

  // 目の役と値。{ yaku, sum, value }
  function calc(dice) {
    const sum = sumOf(dice), N = YAKU_NUM;
    const y = root.DiceRules.yaku(dice);
    let value = sum;
    if (y.id === 'zorome') value = sum * N.ZOROME_MULT;
    else if (y.id === 'shigoro') value = N.SHIGORO;
    else if (y.id === 'me') value = (y.pair + y.me) * N.ME_MULT;
    else if (y.id === 'hifumi') value = N.HIFUMI;
    return { yaku: y, sum, value };
  }
  // 鬼が奪う目の番号（3人ぶんの目 → 番号3つ）。全員から1を奪えるなら赤きびだんご（即勝ち）、
  // そうでなければ、できる役の値が一番大きい組み合わせ（同じ値なら先に見つけた方）
  function stealPicks(list) {
    const ones = list.map(d => d.indexOf(RED_DANGO));
    if (ones.every(i => i >= 0)) return ones;
    let best = null, top = -1;
    list[0].forEach((a, i) => list[1].forEach((b, j) => list[2].forEach((c, k) => {
      const v = calc([a, b, c]).value;
      if (v > top) { top = v; best = [i, j, k]; }
    })));
    return best;
  }

  function create(opts) {
    const o = opts || {}, kind = kindOf(o.oni), hp = o.oniHp || ONI[kind].hp;
    const s = {
      oniKind: kind, oniMax: hp, oniHp: hp,
      hpMax: PARTY_HP, hp: PARTY_HP, // 一行の共有HP
      dealt: 0,                  // この対戦で鬼に与えたダメージの合計（一斉攻撃のダメージ。ピンゾロの即勝ちは残りHPぶん）
      eaten: {},                 // 家来ごとの食べた数＝その対戦で出した目の合計（1ラウンド＝3つの目の和）
      round: 1, phase: 'roll',   // roll（家来が振る）→ attack → steal → counter（シゴロが出ていれば attack → rest）
      idx: 0,                    // roll のとき ORDER の何番目か
      rolled: {},                // この周の目 { who: { dice, yaku, tame（溜め）, stolen（奪われた目の番号） } }。休みの人は前の周の 1・2・3（tame 0）
      chain: 0, prevSum: null,     // チェーンは出目の合計で比べる
      asleep: {}, sleepNext: {}, // このラウンド／次のラウンドを休む家来 { who: true }（ヒフミ）
      oniRest: false,            // このラウンド鬼が休む（シゴロ）
      revenge: null, revengeNext: null, // 奪い返しの対象 { dice（並べた目）, value（役の値）, used（このラウンドに回復した） }。前のラウンドの反撃で決まる
      over: false, winner: null, why: null, log: []
    };
    for (const p of PARTY) s.eaten[p.id] = 0;
    return s;
  }
  const multOf = s => CHAIN_MULT[Math.min(s.chain, CHAIN_MULT.length - 1)];

  // いまの番。{ who, kind: 'roll' | 'attack' | 'steal' | 'counter' | 'rest' }。決着していれば null
  function current(s) {
    if (s.over) return null;
    if (s.phase === 'roll') return { who: ORDER[s.idx], kind: 'roll' };
    return { who: s.phase === 'attack' ? HERO.id : 'oni', kind: s.phase };
  }
  const awake = s => ORDER.filter(w => !s.asleep[w]); // このラウンドに振る人
  // 赤きびだんごのリーチ：最後に振る人の番で、ほかの2人（休みで目が残っている人もふくむ）が1を持っている。その番の人の id（ちがえば null）
  function reach(s) {
    if (s.over || s.phase !== 'roll') return null;
    const who = ORDER[s.idx];
    return ORDER.every(w => w === who || (s.rolled[w] && s.rolled[w].dice.includes(RED_DANGO))) ? who : null;
  }
  function need(s, kind) {
    if (s.over) throw new Error('もう決着しています');
    if (s.phase !== kind) throw new Error(`いまは ${s.phase}（${kind} ではない）`);
  }
  function end(s, winner, why) { s.over = true; s.winner = winner; s.why = why; }
  const done = (s, ev) => { ev.over = s.over; ev.winner = s.winner; ev.why = s.why; s.log.push(ev); return ev; };

  function skipSleepers(s) { while (s.idx < ORDER.length && s.asleep[ORDER[s.idx]]) s.idx++; }
  function nextRound(s) {
    const kept = {}; // 休む人の目（1・2・3）は残す
    for (const w of ORDER) if (s.sleepNext[w]) kept[w] = Object.assign({}, s.rolled[w], { tame: 0, stolen: null });
    s.round++; s.phase = 'roll'; s.idx = 0; s.rolled = kept; s.chain = 0; s.prevSum = null; s.oniRest = false;
    s.revenge = s.revengeNext; s.revengeNext = null; // 鬼が休んだラウンド（反撃なし）の次は対象なし
    s.asleep = s.sleepNext; s.sleepNext = {}; // 3人とも休みにはならない（全員ヒフミなら1が3つで、先に赤きびだんごの負け。鬼のシゴロのときは3人とも4〜6を出していて、ヒフミの休みは重ならない）
    skipSleepers(s);
  }

  // 1. 家来が振って溜める
  function roll(s, dice) {
    need(s, 'roll');
    const who = ORDER[s.idx], c = calc(dice), tame = c.value, id = c.yaku.id;
    const chainUp = s.prevSum != null && c.sum > s.prevSum; // 溜めではなく出目の合計で比べる
    if (chainUp) s.chain++;
    s.prevSum = c.sum;
    s.eaten[who] += c.sum;
    s.rolled[who] = { dice: dice.slice(), yaku: c.yaku, tame, stolen: null };
    const pinzoro = id === 'pinzoro', flee = pinzoro && !!ONI[s.oniKind].pinzoroFlee;
    const ev = { kind: 'roll', who, round: s.round, dice: dice.slice(), sum: c.sum, tame, yaku: c.yaku, yakuId: id, special: SPECIAL.includes(id), chainUp, chain: s.chain, mult: multOf(s), instant: pinzoro && PARTY_PINZORO_WINS && !flee, flee };
    const rv = s.revenge; // 奪い返し：前のラウンドに奪われた目と同じ目なら、その役の値だけ回復（1ラウンド1回）
    if (rv && !rv.used && sameDice(dice, rv.dice)) {
      rv.used = true;
      const from = s.hp; s.hp = Math.min(s.hpMax, from + rv.value);
      ev.revenge = { dice: rv.dice.slice(), value: rv.value, from, to: s.hp };
    }
    if (flee) { end(s, 'none', 'flee'); return done(s, ev); }
    if (ev.instant) { s.dealt += s.oniHp; s.oniHp = 0; end(s, 'party', 'pinzoro'); return done(s, ev); }
    if (id === 'shigoro') s.oniRest = true;
    if (id === 'hifumi') s.sleepNext[who] = true;
    s.idx++; skipSleepers(s);
    if (s.idx >= ORDER.length) s.phase = 'attack';
    return done(s, ev);
  }

  // 2. 桃太郎の号令で一斉攻撃
  function attack(s) {
    need(s, 'attack');
    const parts = awake(s).map(who => ({ who, tame: s.rolled[who].tame }));
    const charge = parts.reduce((a, p) => a + p.tame, 0), mult = multOf(s), dmg = charge * mult, from = s.oniHp;
    s.oniHp = Math.max(0, from - dmg);
    s.dealt += dmg;
    const ev = { kind: 'attack', who: HERO.id, round: s.round, parts, charge, chain: s.chain, mult, dmg, from, to: s.oniHp };
    if (s.oniHp <= 0) end(s, 'party', 'ko'); else s.phase = s.oniRest ? 'rest' : 'steal';
    return done(s, ev);
  }

  // 3'. シゴロが出たラウンド：鬼はしびれて休み（奪う・反撃なし）で次のラウンドへ
  function rest(s) {
    need(s, 'rest');
    const ev = { kind: 'rest', who: 'oni', round: s.round };
    nextRound(s);
    return done(s, ev);
  }

  // 3. 鬼が一人1つずつ奪う
  function steal(s) {
    need(s, 'steal');
    const idx = stealPicks(ORDER.map(who => s.rolled[who].dice));
    const picks = ORDER.map((who, n) => {
      const r = s.rolled[who], i = idx[n];
      r.stolen = i;
      return { who, i, v: r.dice[i] };
    });
    const redDango = picks.every(p => p.v === RED_DANGO);
    const ev = { kind: 'steal', who: 'oni', round: s.round, picks, dice: picks.map(p => p.v), redDango };
    if (redDango) { end(s, 'oni', 'reddango'); return done(s, ev); }
    s.phase = 'counter';
    return done(s, ev);
  }

  // 4. 鬼の反撃（全体攻撃：奪った目の役の値を共有HPから引く）
  function counter(s) {
    need(s, 'counter');
    const dice = ORDER.map(w => s.rolled[w].dice[s.rolled[w].stolen]), r = calc(dice);
    const from = s.hp;
    s.hp = Math.max(0, from - r.value);
    const ev = { kind: 'counter', who: 'oni', round: s.round, dice, yaku: r.yaku, yakuId: r.yaku.id, special: SPECIAL.includes(r.yaku.id), value: r.value, from, to: s.hp };
    if (s.hp <= 0) { end(s, 'oni', 'wipe'); return done(s, ev); }
    s.revengeNext = { dice: dice.slice(), value: r.value, used: false }; // 次のラウンドに同じ目を出せば奪い返し
    if (r.yaku.id === 'shigoro' && multOf(s) < CHAIN_MULT[CHAIN_MULT.length - 1]) { s.sleepNext[ONI_SHIGORO_SLEEPS] = true; ev.sleeps = ONI_SHIGORO_SLEEPS; } // 鬼のシゴロ：いぬが次のラウンドを休む（そのラウンドの倍率が×3なら休まない。ダメージはそのまま）
    nextRound(s);
    return done(s, ev);
  }

  // 食べた数（出した目の合計）の多い順（1位がMVP。同じ数なら同じ順位で、MVPも複数）
  function ranking(s) {
    const list = ORDER.map(who => ({ who, eaten: s.eaten[who] })).sort((a, b) => b.eaten - a.eaten);
    for (const x of list) x.rank = 1 + list.filter(y => y.eaten > x.eaten).length;
    return list;
  }

  root.ChiroBattle = { ONI, PARTY_HP, ONI_SHIGORO_SLEEPS, sameDice, CHAIN_MULT, PARTY_PINZORO_WINS, RED_DANGO, YAKU_NUM, HERO, PARTY, ORDER, SPECIAL,
    nameOf, kindOf, sumOf, calc, stealPicks, create, current, multOf, reach, roll, steal, attack, rest, counter, ranking };
})(typeof globalThis !== 'undefined' ? globalThis : this);
