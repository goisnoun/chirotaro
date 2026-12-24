/*
 * battle.js — チロ太郎のバトル進行（画面・カメラに関係しない計算だけ）
 *
 * 溜め→一斉攻撃→奪う→反撃モデル。1ラウンド：
 *   1. 家来3人（犬→雉→猿）が順番にサイコロ3個を振って溜める。桃太郎は振らない。
 *   2. 桃太郎の号令で一斉攻撃。ダメージ＝3人の合計の総和（溜め）×チェーン倍率。鬼のHPが0になれば勝ち（奪う・反撃はなし）。
 *   3. 鬼が生き残っていたら、一人につき1つずつ目を奪う（組み合わせた役の値が一番大きくなる3つ）。
 *      3人全員から1（赤きびだんご）を奪えたら、その時点で一行の負け。
 *   4. 奪った3つの目で作った役の値で反撃（全体攻撃）。一行の共有HPから引く。0になったら負け。
 *   ・チェーン：合計が、行動順で直前に振った人より大きければ1つつながる（最大2つ）。
 *   ・HPは一行で共有。家来が倒れることはなく、毎ラウンド必ず3人とも振る。
 */
(function (root) {
  'use strict';

  /* ===== 数値（ここを変えるだけで反映される） ===== */
  const ONI = {                // 鬼の階級。行動は同じで、HP と画面に出す討伐確率だけ違う
    red: { id: 'oni', name: 'あかおに', hp: 273, rate: 30 },
    blue: { id: 'oni', name: 'あおおに', hp: 340, rate: 10 }
  };
  const PARTY_HP = 100;        // 一行の共有HP
  const CHAIN_MULT = [1, 2, 3]; // チェーン 0・1・2 の倍率
  const PARTY_PINZORO_WINS = true; // 【仮置き】家来が自分の3つで 1・1・1 を出したら一行の即勝ち。false にすると普通の溜めとして続く
  const RED_DANGO = 1;         // 赤きびだんごの目
  const YAKU_NUM = {           // 役の値（鬼の反撃用）
    ZOROME_MULT: 3,            // ゾロ目：合計×3
    SHIGORO: 30,               // シゴロ：30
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

  // 奪った目の役と値。{ yaku, sum, value }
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
  // 鬼が奪う目の番号（3人ぶんの目 → [番号, 番号, 番号]）。全員から1を奪えるなら赤きびだんご（即勝ち）、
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
      best: {},                  // ベスト溜め（一斉攻撃に入れた合計の1ラウンド最大値）
      round: 1, phase: 'roll',   // roll（家来が振る）→ attack → steal → counter
      idx: 0,                    // roll のとき ORDER の何番目か
      rolled: {},                // この周の目 { who: { dice, sum, stolen（奪われた目の番号） } }
      chain: 0, prevSum: null,
      over: false, winner: null, why: null, log: []
    };
    for (const p of PARTY) s.best[p.id] = 0;
    return s;
  }
  const multOf = s => CHAIN_MULT[Math.min(s.chain, CHAIN_MULT.length - 1)];

  // いまの番。{ who, kind: 'roll' | 'steal' | 'attack' | 'counter' }。決着していれば null
  function current(s) {
    if (s.over) return null;
    if (s.phase === 'roll') return { who: ORDER[s.idx], kind: 'roll' };
    return { who: s.phase === 'attack' ? HERO.id : 'oni', kind: s.phase };
  }
  // 赤きびだんごのリーチ：先に振った2人とも1を出していて、最後の人の番。その人の id（ちがえば null）
  function reach(s) {
    const last = ORDER[ORDER.length - 1];
    return !s.over && s.phase === 'roll' && ORDER[s.idx] === last && ORDER.slice(0, -1).every(w => s.rolled[w].dice.includes(RED_DANGO)) ? last : null;
  }
  function need(s, kind) {
    if (s.over) throw new Error('もう決着しています');
    if (s.phase !== kind) throw new Error(`いまは ${s.phase}（${kind} ではない）`);
  }
  function end(s, winner, why) { s.over = true; s.winner = winner; s.why = why; }
  const done = (s, ev) => { ev.over = s.over; ev.winner = s.winner; ev.why = s.why; s.log.push(ev); return ev; };

  // 1. 家来が振って溜める
  function roll(s, dice) {
    need(s, 'roll');
    const who = ORDER[s.idx], sum = sumOf(dice);
    const chainUp = s.prevSum != null && sum > s.prevSum;
    if (chainUp) s.chain++;
    s.prevSum = sum;
    s.rolled[who] = { dice: dice.slice(), sum, stolen: null };
    const pinzoro = dice.every(v => v === 1);
    const ev = { kind: 'roll', who, round: s.round, dice: dice.slice(), sum, chainUp, chain: s.chain, mult: multOf(s), instant: pinzoro && PARTY_PINZORO_WINS };
    if (ev.instant) { s.oniHp = 0; end(s, 'party', 'pinzoro'); return done(s, ev); }
    s.idx++;
    if (s.idx >= ORDER.length) s.phase = 'attack';
    return done(s, ev);
  }

  // 2. 桃太郎の号令で一斉攻撃
  function attack(s) {
    need(s, 'attack');
    const parts = ORDER.map(who => ({ who, sum: s.rolled[who].sum }));
    for (const p of parts) s.best[p.who] = Math.max(s.best[p.who], p.sum);
    const charge = parts.reduce((a, p) => a + p.sum, 0), mult = multOf(s), dmg = charge * mult, from = s.oniHp;
    s.oniHp = Math.max(0, from - dmg);
    const ev = { kind: 'attack', who: HERO.id, round: s.round, parts, charge, chain: s.chain, mult, dmg, from, to: s.oniHp };
    if (s.oniHp <= 0) end(s, 'party', 'ko'); else s.phase = 'steal';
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

  // 4. 鬼の反撃（全体攻撃：奪った3つの目の役の値を共有HPから引く）
  function counter(s) {
    need(s, 'counter');
    const dice = ORDER.map(w => s.rolled[w].dice[s.rolled[w].stolen]), r = calc(dice);
    const from = s.hp;
    s.hp = Math.max(0, from - r.value);
    const ev = { kind: 'counter', who: 'oni', round: s.round, dice, yaku: r.yaku, yakuId: r.yaku.id, special: SPECIAL.includes(r.yaku.id), value: r.value, from, to: s.hp };
    if (s.hp <= 0) { end(s, 'oni', 'wipe'); return done(s, ev); }
    s.round++; s.phase = 'roll'; s.idx = 0; s.rolled = {}; s.chain = 0; s.prevSum = null;
    return done(s, ev);
  }

  // ベスト溜めの大きい順（1位がMVP）。同じ数なら同じ順位
  function ranking(s) {
    const list = ORDER.map(who => ({ who, best: s.best[who] })).sort((a, b) => b.best - a.best);
    for (const x of list) x.rank = 1 + list.filter(y => y.best > x.best).length;
    return list;
  }

  root.ChiroBattle = { ONI, PARTY_HP, CHAIN_MULT, PARTY_PINZORO_WINS, RED_DANGO, YAKU_NUM, HERO, PARTY, ORDER, SPECIAL,
    nameOf, kindOf, sumOf, calc, stealPicks, create, current, multOf, reach, roll, steal, attack, counter, ranking };
})(typeof globalThis !== 'undefined' ? globalThis : this);
