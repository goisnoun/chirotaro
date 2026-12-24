/*
 * battle-test.js — battle.js（溜め→一斉攻撃→奪う→反撃）のテスト。Mac標準の jsc で動く（Node不要）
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

// 奪う目
const took = (...l) => B.stealPicks(l).map((i, n) => l[n][i]);
eq(took([1, 4, 2], [1, 5, 3], [6, 1, 1]), [1, 1, 1], '全員から1を奪えるなら赤きびだんご');
eq(took([1, 4, 2], [1, 5, 3], [6, 2, 2]), [4, 5, 6], '1があってもシゴロを取りに行く');
eq(took([6, 1, 5], [5, 2, 3], [4, 6, 1]), [6, 5, 4], '順番ちがいのシゴロ');
eq(took([4, 6, 5], [4, 5, 1], [4, 6, 2]), [4, 4, 4], 'シゴロ30より高いゾロ目36');
eq(took([3, 4, 1], [3, 5, 1], [3, 6, 2]), [4, 5, 6], 'ゾロ目27より高いシゴロ30');
eq(took([1, 6, 2], [1, 6, 3], [5, 3, 2]), [6, 6, 5], '1が2つあっても（6＋5）×2の目あり');

// 初期値
eq(['red', 'blue'].map(k => { const s = B.create({ oni: k }); return [s.oniHp, B.ONI[k].rate]; }), [[273, 30], [340, 10]], '赤273・30%／青340・10%');
eq(B.create({}).hp, 100, '一行の共有HPは100');

// 1ラウンド通し：ダメージは3人の合計×倍率、奪うのは攻撃のあと、反撃は共有HPへ
{
  const s = B.create({ oni: 'red' }), seen = [];
  for (const d of [[2, 2, 3], [6, 2, 4], [6, 6, 1]]) { seen.push(B.current(s).who); B.roll(s, d); } // 7 → 12 → 13
  eq(seen, ['inu', 'kiji', 'saru'], '犬→雉→猿');
  eq([s.chain, B.multOf(s), B.current(s)], [2, 3, { who: 'momotaro', kind: 'attack' }], '2つつながって×3、次は桃太郎の号令');
  throws(() => B.steal(s), '攻撃の前には奪えない');
  let e = B.attack(s);
  eq([e.charge, e.mult, e.dmg, e.to], [32, 3, 96, 177], '(7+12+13)×3＝96');
  eq(B.current(s), { who: 'oni', kind: 'steal' }, '攻撃のあとで鬼が奪う');
  e = B.steal(s);
  eq([e.dice, e.redDango], [[3, 6, 6], false], '奪う目');
  e = B.counter(s);
  eq([e.yaku.id, e.value, e.from, e.to, s.hp], ['me', 18, 100, 82, 82], '3・6・6＝（6＋3）×2を共有HPから');
  eq([s.round, s.chain, B.current(s)], [2, 0, { who: 'inu', kind: 'roll' }], '次のラウンド・チェーンは戻る');
}
{ // 同じ合計・下がった場合はつながらない。直前の人と比べる
  const s = B.create({}); const ev = rolls(s, [4, 4, 4], [6, 4, 2], [2, 2, 3]);
  eq([ev.map(e => e.chainUp), B.multOf(s)], [[false, false, false], 1], 'チェーン0は×1');
  const t = B.create({}); rolls(t, [6, 6, 5], [2, 2, 3], [2, 2, 4]);
  eq(B.multOf(t), 2, '直前の人（雉）より大きければ1つ、×2');
}
{ // リーチ：犬と雉が2人とも1を出したときの、猿の番だけ
  const t = (a, b) => { const s = B.create({}), r = [B.reach(s)]; B.roll(s, a); r.push(B.reach(s)); B.roll(s, b); r.push(B.reach(s)); B.roll(s, [2, 3, 4]); r.push(B.reach(s)); return r; };
  eq(t([1, 5, 6], [2, 1, 3]), [null, null, 'saru', null], '2人続いたら猿の番にリーチ');
  eq([t([1, 5, 6], [2, 5, 3])[2], t([2, 5, 6], [2, 1, 3])[2]], [null, null], '1人だけならリーチではない');
}
{ // 赤きびだんご
  const s = B.create({}); rolls(s, [1, 6, 6], [2, 1, 5], [1, 1, 3]); B.attack(s);
  const e = B.steal(s);
  eq([e.redDango, s.over, s.winner, s.why, s.oniHp], [true, true, 'oni', 'reddango', 247], '3人とも1なら即負け');
  throws(() => B.counter(s), '即負けのあとは反撃しない');
}
{ // 反撃は必ず3つの役。HPが残り少なくても次のラウンドは3人とも振って、3人から奪う
  const s = B.create({}); s.hp = 55;
  rolls(s, [6, 6, 6], [6, 6, 2], [6, 5, 3]); B.attack(s); B.steal(s);
  const e = B.counter(s); // 666＝54
  eq([e.yaku.id, e.value, e.to, s.over], ['zorome', 54, 1, false], 'ゾロ目54を全体攻撃');
  const seen = []; while (B.current(s).kind === 'roll') { seen.push(B.current(s).who); B.roll(s, [2, 3, 5]); }
  B.attack(s); eq([seen, B.steal(s).picks.length], [['inu', 'kiji', 'saru'], 3], '次も3人とも振り、3人から奪う');
}
{ // 勝敗
  const s = B.create({ oniHp: 20 }); rolls(s, [4, 4, 4], [4, 4, 4], [4, 4, 4]);
  const e = B.attack(s); eq([e.dmg, s.over, s.winner, s.why], [36, true, 'party', 'ko'], '鬼HP0で勝ち（奪う・反撃なし）');
  const u = B.create({ oniHp: 20 }); rolls(u, [1, 6, 6], [1, 6, 6], [1, 6, 6]); B.attack(u); eq([u.over, u.winner], [true, 'party'], '倒しきれば赤きびだんごが3つあっても勝ち');
  const t = B.create({}); t.hp = 54;
  rolls(t, [6, 6, 6], [6, 5, 4], [6, 5, 4]); B.attack(t); B.steal(t); B.counter(t);
  eq([t.over, t.winner, t.why, t.hp], [true, 'oni', 'wipe', 0], '共有HP0で負け');
}
{ // 一行のピンゾロ（仮置きの定数どおり）
  const s = B.create({}); const e = B.roll(s, [1, 1, 1]);
  eq([e.instant, s.over], [B.PARTY_PINZORO_WINS, B.PARTY_PINZORO_WINS], 'ピンゾロの即勝ちは PARTY_PINZORO_WINS に従う');
}
{ // ベスト溜め：攻撃に入れた合計の1ラウンド最大（累計ではない）。同点は同じ順位
  const s = B.create({ oniHp: 9999 });
  rolls(s, [6, 6, 5], [1, 2, 4], [3, 3, 5]); B.attack(s); B.steal(s); B.counter(s); // 17・7・11
  rolls(s, [2, 2, 3], [6, 6, 5], [3, 3, 4]); B.attack(s); B.steal(s);              // 7・17・10
  eq(B.ranking(s), [{ who: 'inu', best: 17, rank: 1 }, { who: 'kiji', best: 17, rank: 1 }, { who: 'saru', best: 11, rank: 3 }], 'ベスト溜めの順位');
}
print(`battle.js: ${pass} OK / ${fail} NG`);
if (fail) throw new Error('失敗あり');
