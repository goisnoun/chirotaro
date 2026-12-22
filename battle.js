/*
 * battle.js — チロ太郎のバトル進行（画面・カメラに関係しない計算だけ）
 *
 * 統合案v3（2026-12-23。青鬼戦・赤鬼戦で共通の「共闘バトル」。サイコロは一行の1セットだけ）：
 *   ・一行は両方の戦いで「攻撃だけ」。1周＝犬→雉→猿→桃太郎→鬼（画面の縦並びの下から上）。
 *   ・鬼は自分ではサイコロを振らない。鬼の番に、その周に実際に振った仲間の目（最大12個）から一番強い役になる3つを奪い、
 *       青鬼：その値だけ回復（上限は初期HP）／赤鬼：その値で一行を攻撃（犬→雉→猿→桃太郎の順に削るカスケード）
 *     奪ってピンゾロ → 鬼の即勝ち／シゴロ → 30 ＋ 一番HPの少ない仲間が次の周1回休み／ヒフミ → 6 ＋ 鬼が次の自分の番を1回休み。
 *     一行の誰かがその周にシゴロを出していたら、鬼の番は丸ごと飛ぶ（何回出ても1回）。
 *   ・勝敗：鬼のHPが0、または一行がピンゾロ → 一行の勝ち／一行4人全員HP0、または鬼がピンゾロを奪う → 一行の負け。ターン数の勝敗はない。
 *   ・HP0で倒れた仲間は起き上がらない。倒れている間は番が来ても振れない（飛ばす）。
 *   ・チェーン：自分の出目の合計が、その周で直前に実際に振った仲間の合計を超えたら +1（役は関係ない。犬が起点）。
 *     桃太郎の攻撃回数＝1＋チェーン数（最大4回）。桃太郎は振り直さない：1回目は役の値、2回目以降は出目の合計そのまま。攻撃したらチェーンは0に。
 *   ・休み（ヒフミ・シゴロ系）は重ならない（1人1回まで）。
 */
(function (root) {
  'use strict';

  /* ===== 数値（仮置き。試遊の体感で調整する。ここを変えるだけで反映される） ===== */
  const ONI_HP_BY_LEVEL = {    // 鬼のHP（色ごと・難易度ごと）
    blue: { easy: 50, normal: 70, hard: 110 },
    red: { easy: 90, normal: 130, hard: 160 }
  };
  const LEVEL = 'normal';      // いまの難易度（難易度選択の画面はまだ無いので中級で固定）
  const PARTY_HP = 30;         // 一行の各HP
  const CHAIN_MAX = 3;         // チェーンの上限（桃太郎の攻撃は最大 1＋3＝4回）
  const YAKU_NUM = {           // 役の値の計算に使う数
    ZOROME_MULT: 3,            // ゾロ目：合計×3
    SHIGORO: 30,               // シゴロ：30
    ME_MULT: 2,                // 目あり：（ペアの目＋残りの目）×2
    NONE_MULT: 1,              // 役なし：合計×1
    HIFUMI: 6                  // ヒフミ：6
  };

  const PARTY = [ // 画面の縦並び（上から）。行動順は ORDER、赤鬼のダメージは下から（CASCADE）
    { id: 'momotaro', name: 'ももたろう', sprite: 'momotaro' },
    { id: 'saru', name: 'さる', sprite: 'saru' },
    { id: 'kiji', name: 'きじ', sprite: 'kiji' },
    { id: 'inu', name: 'いぬ', sprite: 'inu' }
  ];
  const ORDER = ['inu', 'kiji', 'saru', 'momotaro', 'oni']; // 行動順＝縦並びの下から上 → 鬼
  const CASCADE = ['inu', 'kiji', 'saru', 'momotaro'];      // 赤鬼の攻撃を受ける順（下から）。HPが同じときの「一番HPの少ない仲間」もこの順で先の人
  const ONI = { blue: { id: 'oni', name: 'あおおに' }, red: { id: 'oni', name: 'あかおに' } };
  const nameOf = (id, kind) => id === 'oni' ? ONI[kind || 'blue'].name : (PARTY.find(p => p.id === id) || {}).name || id;
  const SPECIAL = ['pinzoro', 'zorome', 'shigoro']; // 役名ウィンドウを長く出す役
  const oniHpOf = (kind, level) => ONI_HP_BY_LEVEL[kind === 'red' ? 'red' : 'blue'][level || LEVEL];

  // 役と値。{ yaku, sum, value（ピンゾロは null）, instant }
  function calc(dice) {
    const y = root.DiceRules.yaku(dice), sum = dice.reduce((a, b) => a + b, 0), N = YAKU_NUM;
    let value = null;
    if (y.id === 'zorome') value = sum * N.ZOROME_MULT;
    else if (y.id === 'shigoro') value = N.SHIGORO;
    else if (y.id === 'me') value = (y.pair + y.me) * N.ME_MULT;
    else if (y.id === 'hifumi') value = N.HIFUMI;
    else if (y.id === 'none') value = sum * N.NONE_MULT;
    return { yaku: y, sum, value, instant: y.id === 'pinzoro' };
  }
  // 奪うときの強さ（大きいほど強い）：ピンゾロ ＞ ゾロ目（目が大きい順）＞ シゴロ ＞ 目あり（値が大きい順）＞ 役なし（合計が大きい順）＞ ヒフミ
  const RANK = { pinzoro: 5, zorome: 4, shigoro: 3, me: 2, none: 1, hifumi: 0 };
  const strength = r => RANK[r.yaku.id] * 1000 + (r.yaku.id === 'zorome' ? r.yaku.face : r.value || 0);

  // その周に出た目（{ who: [3つ] }）から一番強い3つを選ぶ。{ picks: [{ who, i, v }], dice, calc } か null（3個に満たない）
  function bestSteal(rolled) {
    const pool = [];
    for (const who of CASCADE) for (const [i, v] of (rolled[who] || []).entries()) pool.push({ who, i, v });
    if (pool.length < 3) return null;
    let best = null;
    for (let a = 0; a < pool.length; a++) for (let b = a + 1; b < pool.length; b++) for (let c = b + 1; c < pool.length; c++) {
      const picks = [pool[a], pool[b], pool[c]], r = calc(picks.map(p => p.v)), st = strength(r);
      if (!best || st > best.st) best = { st, picks, r }; // 同じ強さなら先に見つけた方（下の仲間の目）
    }
    return { picks: best.picks, dice: best.picks.map(p => p.v), calc: best.r };
  }

  function create(opts) {
    const o = Object.assign({ oni: 'blue', level: LEVEL }, opts);
    const kind = o.oni === 'red' ? 'red' : 'blue', hp = o.oniHp || oniHpOf(kind, o.level);
    const s = {
      oniKind: kind, level: o.level,
      oniMax: hp, oniHp: hp,
      hp: {}, hpMax: PARTY_HP,     // 一行のHP（青鬼戦では減らない）
      round: 1, idx: 0,            // いまの周・ORDER の何番目か
      chain: 0, prevSum: null,     // チェーン（この周）と、直前に振った仲間の出目の合計
      done: [],                    // この周で攻撃を終えた仲間
      rolled: {},                  // この周に実際に振った仲間の目（鬼が奪う元）
      restNow: {}, restNext: {},   // この周に休む／次の周に休む { who: 'hifumi' | 'oni-shigoro' }（1人1回まで）
      oniBlocked: false,           // 一行のシゴロ：この周の鬼の番なし
      over: false, winner: null, why: null,
      log: []
    };
    for (const p of PARTY) s.hp[p.id] = PARTY_HP;
    return s;
  }
  const isDown = (s, who) => who !== 'oni' && s.hp[who] <= 0;
  const addRest = (s, who, why) => { if (s.restNext[who]) return false; s.restNext[who] = why; return true; }; // 休みは重ねない

  // いまの番。{ who, kind: 'attack' | 'steal' }。決着していれば null
  function current(s) {
    if (s.over) return null;
    const who = ORDER[s.idx];
    return { who, kind: who === 'oni' ? 'steal' : 'attack' };
  }

  // いまの番が休みか（理由つき）。休みでなければ null
  function restReason(s) {
    const c = current(s);
    if (!c) return null;
    if (c.who === 'oni') {
      if (s.oniBlocked) return 'shigoro';
      if (s.restNow.oni) return s.restNow.oni;
      if (!bestSteal(s.rolled)) return 'nodice';
      return null;
    }
    if (isDown(s, c.who)) return 'down';
    return s.restNow[c.who] || null;
  }

  // 休みの番を飛ばす。飛ばした番の一覧 [{ who, why, round }] を返す（why: down / hifumi / oni-shigoro / shigoro / nodice）
  function skipRests(s) {
    const out = [];
    for (let guard = 0; guard < 20 && !s.over; guard++) {
      const why = restReason(s);
      if (!why) break;
      const c = current(s);
      out.push({ who: c.who, why, round: s.round });
      s.log.push({ type: 'skip', who: c.who, why, round: s.round });
      advance(s);
    }
    return out;
  }

  function advance(s) {
    if (s.over) return;
    s.idx++;
    if (s.idx >= ORDER.length) { // 周の終わり（ターン数の上限はない）
      s.round++; s.idx = 0;
      s.chain = 0; s.prevSum = null; s.done = []; s.rolled = {};
      s.restNow = s.restNext; s.restNext = {};
      s.oniBlocked = false;
    }
  }
  function end(s, winner, why) { s.over = true; s.winner = winner; s.why = why; }
  const finishEv = (s, ev) => { ev.over = s.over; ev.winner = s.winner; ev.why = s.why; return ev; };

  // 仲間の番：出目を当てはめる。返り値は演出に使う出来事。
  // hits：鬼に当てた攻撃の一覧（桃太郎は 1＋チェーン数 回。1回目は役の値、2回目以降は合計）
  function apply(s, dice) {
    const c = current(s);
    if (!c) throw new Error('もう決着しています');
    if (c.kind === 'steal') throw new Error('鬼の番は steal を使う');
    if (restReason(s)) throw new Error('この番は休みです（先に skipRests）');
    const r = calc(dice), yid = r.yaku.id;
    const ev = { who: c.who, kind: 'attack', round: s.round, dice: dice.slice(), sum: r.sum, yaku: r.yaku, yakuId: yid, special: SPECIAL.includes(yid),
      value: r.value, instant: r.instant, chainUp: false, chain: s.chain, combo: 1, hits: [], rest: null, oniBlocked: false };
    s.rolled[c.who] = dice.slice();
    if (s.prevSum != null && r.sum > s.prevSum && s.chain < CHAIN_MAX) { s.chain++; ev.chainUp = true; } // 合計だけで比べる
    s.prevSum = r.sum;
    ev.chain = s.chain;
    if (!s.done.includes(c.who)) s.done.push(c.who);
    if (yid === 'shigoro') { s.oniBlocked = true; ev.oniBlocked = true; }
    if (yid === 'hifumi' && addRest(s, c.who, 'hifumi')) ev.rest = 'self';
    ev.from = s.oniHp;
    if (r.instant) { // ピンゾロ：その場で一行の勝ち
      ev.hits.push({ n: 1, dmg: s.oniHp, from: s.oniHp, to: 0 });
      s.oniHp = 0; ev.to = 0; ev.dealt = ev.from;
      s.log.push(ev); end(s, 'party', 'pinzoro'); return finishEv(s, ev);
    }
    ev.combo = c.who === 'momotaro' ? 1 + s.chain : 1;
    for (let n = 1; n <= ev.combo && s.oniHp > 0; n++) {
      const dmg = n === 1 ? r.value : r.sum, from = s.oniHp;
      s.oniHp = Math.max(0, s.oniHp - dmg);
      ev.hits.push({ n, dmg, from, to: s.oniHp });
    }
    if (c.who === 'momotaro') s.chain = 0; // 攻撃が終わったらチェーンはリセット
    ev.to = s.oniHp; ev.dealt = ev.from - s.oniHp;
    s.log.push(ev);
    if (s.oniHp <= 0) { end(s, 'party', 'ko'); return finishEv(s, ev); }
    advance(s);
    return finishEv(s, ev);
  }

  // 一番HPの少ない（倒れていない）仲間。同じなら下の仲間
  function weakest(s) {
    let best = null;
    for (const who of CASCADE) if (s.hp[who] > 0 && (best == null || s.hp[who] < s.hp[best])) best = who;
    return best;
  }

  // 鬼の番：一行の目から一番強い3つを奪って、青鬼は回復／赤鬼は攻撃
  function steal(s) {
    const c = current(s);
    if (!c || c.kind !== 'steal') throw new Error('鬼の番ではありません');
    if (restReason(s)) throw new Error('この番は休みです（先に skipRests）');
    const st = bestSteal(s.rolled), r = st.calc, yid = r.yaku.id;
    const ev = { who: 'oni', kind: 'steal', oniKind: s.oniKind, round: s.round, picks: st.picks, dice: st.dice, yaku: r.yaku, yakuId: yid,
      special: SPECIAL.includes(yid), value: r.value, instant: r.instant, rest: null, restWho: null,
      action: s.oniKind === 'blue' ? 'heal' : 'attack', hits: [], from: s.oniHp, to: s.oniHp, amount: 0, dealt: 0 };
    if (r.instant) { s.log.push(ev); end(s, 'oni', 'pinzoro'); return finishEv(s, ev); } // 鬼がピンゾロを奪う → 鬼の即勝ち
    if (ev.action === 'heal') {
      s.oniHp = Math.min(s.oniMax, s.oniHp + r.value);
      ev.to = s.oniHp; ev.amount = s.oniHp - ev.from;
    } else {
      let left = r.value;
      for (const who of CASCADE) {
        if (left <= 0) break;
        if (s.hp[who] <= 0) continue; // 倒れている仲間は飛ばす
        const from = s.hp[who], dealt = Math.min(from, left);
        s.hp[who] = from - dealt; left -= dealt;
        ev.hits.push({ who, from, to: s.hp[who], dealt, down: s.hp[who] <= 0 });
      }
      ev.dealt = ev.hits.reduce((a, h) => a + h.dealt, 0);
    }
    if (yid === 'shigoro') { const w = weakest(s); if (w && addRest(s, w, 'oni-shigoro')) { ev.rest = 'weakest'; ev.restWho = w; } }
    if (yid === 'hifumi' && addRest(s, 'oni', 'hifumi')) ev.rest = 'self';
    s.log.push(ev);
    if (CASCADE.every(w => s.hp[w] <= 0)) { end(s, 'oni', 'wipe'); return finishEv(s, ev); }
    advance(s);
    return finishEv(s, ev);
  }

  root.ChiroBattle = { ONI_HP_BY_LEVEL, LEVEL, PARTY_HP, CHAIN_MAX, YAKU_NUM, PARTY, ORDER, CASCADE, ONI, SPECIAL,
    nameOf, oniHpOf, calc, bestSteal, create, current, restReason, skipRests, apply, steal, isDown, weakest };
})(typeof globalThis !== 'undefined' ? globalThis : this);
