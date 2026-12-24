/*
 * battle-test.js — battle.js（溜め→奪う→一斉攻撃→反撃）のテスト。Mac標準の jsc で動く（Node不要）
 *   実行： tests/battle-test.sh
 */
load('rules.js'); load('battle.js');
const B = globalThis.ChiroBattle;
let pass = 0, fail = 0;
function eq(a, b, msg) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (ok) pass++; else { fail++; print('NG: ' + msg + '  期待=' + JSON.stringify(b) + ' 実際=' + JSON.stringify(a)); }
}
const throws = (fn, msg) => { let t = false; try { fn(); } catch (e) { t = true; } eq(t, true, msg); };
const rolls = (s, ...ds) => ds.map(d => B.roll(s, d));

// 役の値
const v = d => B.calc(d).value;
eq(v([3, 3, 3]), 27, 'ゾロ目は合計×3');
eq(v([6, 4, 5]), 30, 'シゴロは30');
eq(v([2, 5, 2]), 14, '目あり（2＋5）×2');
eq(v([3, 1, 2]), 6, 'ヒフミは6');
eq(v([6, 5, 3]), 14, '役なしは合計');
eq([v([6, 6]), v([4]), B.calc([6, 6]).yaku.id], [12, 4, 'none'], '3つに満たなければ役なし（合計）');

// 奪う目
eq([[6, 1, 5], [2, 6, 6], [1, 1, 4], [3, 2, 3]].map(B.stealIndex), [1, 1, 0, 0], '1を優先、なければ一番大きい目');

// 初期値
eq(['red', 'blue'].map(k => { const s = B.create({ oni: k }); return [s.oniHp, B.ONI[k].rate]; }), [[220, 30], [250, 10]], '赤220・30%／青250・10%');
eq(B.create({}).hp, { saru: 30, kiji: 30, inu: 30 }, '家来3人だけ、各30（桃太郎はHPなし）');

// 1ラウンド通し：チェーンは元の合計で判定、ダメージは残り×倍率、反撃は犬から
{
  const s = B.create({ oni: 'red' }), seen = [];
  for (const d of [[2, 2, 3], [6, 2, 4], [6, 6, 1]]) { seen.push(B.current(s).who); B.roll(s, d); } // 7 → 12 → 13
  eq(seen, ['inu', 'kiji', 'saru'], '犬→雉→猿');
  eq([s.chain, B.multOf(s), B.current(s)], [2, 3, { who: 'oni', kind: 'steal' }], '2つつながって×3、次は鬼が奪う');
  let e = B.steal(s);
  eq([e.dice, e.redDango, s.rolled.inu.left, s.rolled.kiji.left, s.rolled.saru.left], [[3, 6, 1], false, 4, 6, 12], '奪う目と残り');
  eq(B.current(s), { who: 'momotaro', kind: 'attack' }, '桃太郎の号令');
  e = B.attack(s);
  eq([e.charge, e.mult, e.dmg, e.to], [22, 3, 66, 154], '(4+6+12)×3＝66');
  e = B.counter(s);
  eq([e.yaku.id, e.value, e.hits], ['none', 10, [{ who: 'inu', from: 30, to: 20, dealt: 10, down: false }]], '3・6・1＝役なし10を犬から');
  eq([s.round, s.chain, B.current(s)], [2, 0, { who: 'inu', kind: 'roll' }], '次のラウンド・チェーンは戻る');
}
{ // 同じ合計・下がった場合はつながらない。直前の人と比べる
  const s = B.create({}); const ev = rolls(s, [4, 4, 4], [6, 4, 2], [2, 2, 3]);
  eq([ev.map(e => e.chainUp), B.multOf(s)], [[false, false, false], 1], 'チェーン0は×1');
  const t = B.create({}); rolls(t, [6, 6, 5], [2, 2, 3], [2, 2, 4]);
  eq(B.multOf(t), 2, '直前の人（雉）より大きければ1つ、×2');
}
{ // 赤きびだんご
  const s = B.create({}); rolls(s, [1, 6, 6], [2, 1, 5], [1, 1, 3]);
  const e = B.steal(s);
  eq([e.redDango, s.over, s.winner, s.why, s.oniHp], [true, true, 'oni', 'reddango', 220], '3人とも1なら即負け');
  throws(() => B.attack(s), '即負けのあとは一斉攻撃できない');
}
{ // 倒れた家来：振らない・奪われない・赤きびだんごはそろわない・チェーンは振った人どうし
  const s = B.create({}); s.hp.inu = 5;
  rolls(s, [6, 6, 6], [6, 6, 2], [6, 5, 3]); B.steal(s); B.attack(s);
  const e = B.counter(s); // 666＝54
  eq([e.yaku.id, e.value, s.hp], ['zorome', 54, { saru: 11, kiji: 0, inu: 0 }], 'ゾロ目54をカスケード（5＋30＋19）');
  eq([e.hits.map(h => h.down), B.current(s).who], [[true, true, false], 'saru'], '倒れた2人を飛ばして猿から');
  B.roll(s, [1, 6, 5]);
  const st = B.steal(s);
  eq([st.picks.length, st.redDango, s.over], [1, false, false], '1人だけから奪う。1でも即負けにならない');
  const a = B.attack(s); eq([a.charge, a.mult], [11, 1], '倒れた家来は溜めに入らない');
  B.counter(s); eq(s.hp.saru, 10, '1つだけなら合計（1）');
}
{ // 勝敗
  const s = B.create({ oniHp: 20 }); rolls(s, [4, 4, 4], [4, 4, 4], [4, 4, 4]); B.steal(s);
  const e = B.attack(s); eq([e.dmg, s.over, s.winner, s.why], [24, true, 'party', 'ko'], '鬼HP0で勝ち（反撃なし）');
  const t = B.create({}); for (const w of B.ORDER) t.hp[w] = 5;
  rolls(t, [6, 6, 6], [6, 5, 4], [6, 5, 4]); B.steal(t); B.attack(t); B.counter(t);
  eq([t.over, t.winner, t.why], [true, 'oni', 'wipe'], '全員HP0で負け');
}
{ // 一行のピンゾロ（仮置きの定数どおり）
  const s = B.create({}); const e = B.roll(s, [1, 1, 1]);
  eq([e.instant, s.over], [B.PARTY_PINZORO_WINS, B.PARTY_PINZORO_WINS], 'ピンゾロの即勝ちは PARTY_PINZORO_WINS に従う');
}
{ // ベスト溜め：残った合計の1ラウンド最大（累計ではない）。同点は同じ順位
  const s = B.create({ oniHp: 9999 });
  rolls(s, [6, 6, 5], [1, 2, 4], [3, 3, 5]); B.steal(s); B.attack(s); B.counter(s); // 残り 11・6・6
  for (const w of B.ORDER) s.hp[w] = 30;
  rolls(s, [2, 2, 3], [6, 6, 5], [3, 3, 4]); B.steal(s); B.attack(s);              // 残り 4・11・6
  eq(B.ranking(s), [{ who: 'inu', best: 11, rank: 1 }, { who: 'kiji', best: 11, rank: 1 }, { who: 'saru', best: 6, rank: 3 }], 'ベスト溜めの順位');
}
print(`battle.js: ${pass} OK / ${fail} NG`);
if (fail) throw new Error('失敗あり');
