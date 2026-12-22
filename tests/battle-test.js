/*
 * battle-test.js — battle.js（青鬼戦・赤鬼戦の進行。統合案v3）のテスト。Mac標準の jsc で動く（Node不要）
 *   実行： tests/battle-test.sh
 */
load('rules.js'); load('battle.js');
const B = globalThis.ChiroBattle;
let pass = 0, fail = 0;
function eq(a, b, msg) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (ok) pass++; else { fail++; print('NG: ' + msg + '  期待=' + JSON.stringify(b) + ' 実際=' + JSON.stringify(a)); }
}
// 仲間の番は dice で攻撃、鬼の番は奪う（dice は使わない）
function play(s, dice) {
  s.skips = (s.skips || []).concat(B.skipRests(s));
  if (s.over) return null;
  return B.current(s).kind === 'steal' ? B.steal(s) : B.apply(s, dice);
}
const N = [1, 2, 4]; // 役なし 7

// 役表・数値
const v = d => B.calc(d);
eq(v([1, 1, 1]).instant, true, 'ピンゾロは一撃');
eq(v([3, 3, 3]).value, 27, 'ゾロ目は合計×3');
eq(v([4, 5, 6]).value, 30, 'シゴロは30');
eq(v([2, 2, 5]).value, 14, '目あり（ペア2＋残り5）×2');
eq(v([1, 2, 4]).value, 7, '役なしは合計');
eq(v([1, 2, 3]).value, 6, 'ヒフミは6');
eq(B.ONI_HP_BY_LEVEL, { blue: { easy: 50, normal: 70, hard: 110 }, red: { easy: 90, normal: 130, hard: 160 } }, '鬼HP（色・難易度ごと）');
eq([B.create({ oni: 'blue' }).oniHp, B.create({ oni: 'red' }).oniHp, B.create({ oni: 'red', level: 'hard' }).oniHp, B.PARTY_HP], [70, 130, 160, 30], '初期は中級（青70・赤130）、一行30');

// 一番強い3つの選び方
const pick = rolled => { const r = B.bestSteal(rolled); return r && [r.calc.yaku.id, r.dice.slice().sort().join('')]; };
eq(pick({ inu: [1, 2, 1], kiji: [6, 6, 1], saru: [6, 5, 4], momotaro: [2, 3, 5] }), ['pinzoro', '111'], 'ピンゾロが作れるならピンゾロ');
eq(pick({ inu: [2, 2, 3], kiji: [6, 6, 1], saru: [6, 5, 4], momotaro: [2, 3, 5] }), ['zorome', '666'], 'ゾロ目は大きい目（6が3つ）');
eq(pick({ inu: [2, 2, 3], kiji: [3, 3, 1], saru: [1, 5, 4], momotaro: [2, 4, 6] }), ['zorome', '333'], 'ゾロ目＞シゴロ');
eq(pick({ inu: [6, 4, 2], kiji: [6, 5, 1], saru: [5, 3, 1], momotaro: [4, 3, 2] }), ['shigoro', '456'], 'シゴロ＞目あり');
eq(pick({ inu: [6, 6, 3], kiji: [5, 1, 2] }), ['me', '566'], '目あり：値が大きい組（6のペア＋5）');
eq(pick({ inu: [1, 2, 4], kiji: [1, 3, 5] }), ['me', '115'], '1のペアでも目ありは役なしより上');
eq(pick({ inu: [6, 2, 4] }), ['none', '246'], '3個しかなければそれ');
eq(pick({ inu: [1, 2, 3] }), ['hifumi', '123'], 'ヒフミしか作れなければヒフミ');
eq(pick({ inu: [6, 2] }), null, '3個未満なら奪えない');
{ const r = B.bestSteal({ inu: [6, 1, 2], kiji: [3, 6, 4], saru: [2, 2, 2], momotaro: [6, 5, 5] });
  eq(r.picks.map(p => p.who + p.i), ['inu0', 'kiji1', 'momotaro0'], 'どの仲間の何個目かを返す（6・6・6）'); }

// 順番：犬→雉→猿→桃太郎→鬼（縦並びの下から上）
{
  const s = B.create({ oniHp: 999 }), seen = [];
  for (let i = 0; i < 5; i++) { seen.push(B.current(s).who); play(s, [6, 4, 2]); } // 合計12（同じ合計はチェーンにならない）
  eq(seen, ['inu', 'kiji', 'saru', 'momotaro', 'oni'], '1周の順番（犬→雉→猿→桃太郎→鬼）');
  eq(s.round, 2, '5番で2周目へ');
}

// チェーン：合計で比べる。桃太郎は振り直さず 1＋チェーン数 回（1回目だけ役、2回目からは合計）
{
  const s = B.create({ oniHp: 999 });
  play(s, [1, 2, 4]);            // 犬 合計7（起点）
  let e = play(s, [2, 3, 5]);    // 雉 10 > 7
  eq([e.who, e.chainUp, s.chain], ['kiji', true, 1], '雉が犬の合計を超えてチェーン1');
  e = play(s, [1, 2, 5]);        // 猿 8 < 10
  eq([e.chainUp, s.chain], [false, 1], '猿は直前の雉と比べて越えず');
  e = play(s, [3, 4, 6]);        // 桃 13 > 8 → チェーン2 → 3回攻撃
  eq([e.chainUp, e.chain, e.combo, e.hits.map(h => h.dmg)], [true, 2, 3, [13, 13, 13]], '桃太郎は自分の合計で3回連続');
  eq([s.chain, B.current(s).kind], [0, 'steal'], '攻撃が終わったらチェーンは0、次は鬼の番（振り直しなし）');
  eq(s.oniHp, 999 - 7 - 10 - 8 - 39, '鬼HP');
}
{ // 役は1回目だけ
  const s = B.create({ oniHp: 999 });
  play(s, [1, 1, 2]); play(s, [1, 2, 4]); play(s, [2, 3, 4]); // 4 → 7 → 9
  const e = play(s, [5, 5, 5]); // 15 > 9 → チェーン3 → 4回
  eq([e.combo, e.hits.map(h => h.dmg), e.dealt], [4, [45, 15, 15, 15], 90], 'ゾロ目は1回目だけ45、2回目からは合計15（最大4回）');
}
{ // 役ではなく合計で比べる
  const s = B.create({ oniHp: 999 });
  play(s, [2, 2, 6]);                // 合計10（目ありで値16）
  const e = play(s, [3, 4, 5]);      // 合計12（値12）
  eq(e.chainUp, true, '値は16＞12でも、合計10＜12ならチェーン');
  const e2 = play(s, [6, 6, 1]);     // 合計13（値14）
  eq(e2.chainUp, true, '');
  const e3 = play(s, [6, 6, 1]);     // 桃 合計13 = 13（同じは越えない）
  eq([e3.chainUp, e3.combo, e3.hits.map(h => h.dmg)], [false, 3, [14, 13, 13]], '同じ合計はつながらない。桃は1回目14（目あり）、あとは13');
}
{ // 最大3
  const s = B.create({ oniHp: 999 });
  play(s, [1, 2, 3]); play(s, [1, 2, 4]); play(s, [1, 2, 5]); const e = play(s, [1, 2, 6]); // 6<7<8<9
  eq([e.chain, e.combo], [3, 4], 'チェーンは最大3（桃太郎4回）');
}
{ // 前の人＝その周に実際に振った直前の人（休みの人は飛ばす）
  const s = B.create({ oniHp: 999 });
  play(s, [6, 6, 5]); play(s, [1, 2, 3]); play(s, [5, 5, 6]); play(s, [5, 5, 6]); play(s); // 雉がヒフミ → 次の周休み
  play(s, [1, 2, 4]);             // 2周目 犬 7
  const e = play(s, [1, 2, 5]);   // 雉は休み → 猿 8 は犬の7と比べる
  eq([s.skips.map(x => x.who + ':' + x.why), e.who, e.chainUp], [['kiji:hifumi'], 'saru', true], '休んだ雉を飛ばして犬と比べる');
}
{ // 鬼HPが0になったら連続攻撃の途中でも終わり
  const s = B.create({ oniHp: 50 });
  play(s, [1, 2, 4]); play(s, [2, 3, 5]); play(s, [2, 3, 6]); // 7・10・11 → 50-28=22、チェーン2
  const e = play(s, [3, 4, 6]); // 13×3 → 2回目で0
  eq([e.hits.length, s.oniHp, s.winner, s.why], [2, 0, 'party', 'ko'], '2回目で倒した');
}

// 青鬼：自分では振らず、一行の目から一番強い3つを奪って回復
{
  const s = B.create({ oni: 'blue' }); // 70
  play(s, [2, 3, 4]); play(s, [6, 1, 4]); play(s, [6, 2, 5]); play(s, [6, 3, 2]); // 9, 11, 13, 11（桃：チェーン2 → 11×3）
  eq(s.oniHp, 70 - 9 - 11 - 13 - 33, '攻撃後 4');
  const e = play(s);
  eq([e.kind, e.action, e.yakuId, e.dice.slice().sort().join('')], ['steal', 'heal', 'zorome', '666'], '6を3つ奪ってゾロ目');
  eq(e.picks.map(p => p.who + p.i), ['kiji0', 'saru0', 'momotaro0'], '奪った目の持ち主と何個目か');
  eq([e.from, e.amount, s.oniHp], [4, 54, 58], '役の値（54）だけ回復');
  eq([s.round, s.rolled], [2, {}], '鬼の番で周が終わり、目は空に');
}
{ // 回復は上限まで
  const s = B.create({ oni: 'blue', oniHp: 60 });
  for (let i = 0; i < 4; i++) play(s, [2, 4, 6]); // 12×4=48 → 12
  const e = play(s); // 6のゾロ目 54
  eq([e.from, e.to, e.amount], [12, 60, 48], '初期HPを超えない');
  eq([s.hp.inu, s.hp.momotaro], [30, 30], '青鬼戦では一行は減らない');
}
{ // 1が3つ以上 → 鬼の即勝ち（回復ではない）
  const s = B.create({ oni: 'blue' });
  play(s, [1, 2, 4]); play(s, [1, 3, 5]); play(s, [1, 4, 6]); play(s, [2, 3, 5]); // 1が3つ（犬・雉・猿に1つずつ）
  const hp = s.oniHp;
  const e = play(s);
  eq([e.yakuId, s.over, s.winner, s.why, s.oniHp], ['pinzoro', true, 'oni', 'pinzoro', hp], '1が3つ → 鬼がピンゾロを奪って即勝ち');
}
{ // シゴロを奪う：30 ＋ 一番HPの少ない仲間が次の周1回休み（同じなら下の犬）
  const s = B.create({ oni: 'blue' });
  play(s, [6, 4, 2]); play(s, [6, 5, 1]); play(s, [5, 3, 1]); play(s, [4, 3, 2]); // 12,12,9,9 → 70-42=28
  const e = play(s);
  eq([e.yakuId, e.amount, e.rest, e.restWho], ['shigoro', 30, 'weakest', 'inu'], '奪ったシゴロで回復30、犬が休み');
  play(s, N);
  eq(s.skips.map(x => x.who + ':' + x.why), ['inu:oni-shigoro'], '次の周、犬が休んで雉から');
}
{ // ヒフミを奪う：6 ＋ 鬼が次の自分の番を1回休み
  const s = B.create({ oni: 'blue' });
  s.idx = 4; s.rolled = { inu: [1, 2, 3] }; s.oniHp = 50;
  const e = B.steal(s);
  eq([e.yakuId, e.amount, e.rest, s.restNow.oni], ['hifumi', 6, 'self', 'hifumi'], '奪ったヒフミで6回復、次の鬼の番は休み');
  for (let i = 0; i < 4; i++) play(s, [2, 3, 4]); // 2周目 9×4（同じ合計）
  play(s, N);
  eq(s.skips.map(x => x.who + ':' + x.why), ['oni:hifumi'], '2周目の鬼の番は飛ぶ');
}
{ // 一行のシゴロ：その周の鬼の番は丸ごと飛ぶ（2回出ても1回）
  const s = B.create({ oni: 'blue', oniHp: 999 });
  play(s, [4, 5, 6]); play(s, [6, 5, 4]); play(s, N); play(s, N);
  const hp = s.oniHp;
  play(s, N); // 2周目の犬
  eq(s.skips.map(x => [x.who, x.why]), [['oni', 'shigoro']], '鬼の番なし（1回だけ）');
  eq([s.round, s.oniHp], [2, hp - 7], '回復せず次の周へ');
  eq(B.current(s).who, 'kiji', '2周目の鬼の番は普通に来る（雉の次）');
}
{ // 休みは重ならない
  const s = B.create({ oni: 'blue' });
  play(s, [1, 2, 3]); play(s, [6, 5, 1]); play(s, [4, 6, 2]); play(s, [3, 4, 5]); // 犬ヒフミ。4・5・6を奪える
  const e = play(s);
  eq([e.yakuId, e.rest, s.restNow.inu], ['shigoro', null, 'hifumi'], 'ヒフミで休みが決まっている犬に、シゴロの休みは重ねない');
}

// 赤鬼：HPがあり、奪って攻撃。犬→雉→猿→桃太郎の順に削る
{
  const s = B.create({ oni: 'red' }); // 130
  eq([s.oniKind, s.oniHp], ['red', 130], '赤鬼にもHP');
  play(s, [6, 6, 2]); play(s, [2, 3, 4]); play(s, [6, 3, 5]); play(s, [2, 3, 4]); // 16, 9, 14, 9（桃：チェーン1 → 9×2）
  const before = s.oniHp;
  eq(before, 130 - 16 - 9 - 14 - 18, '攻撃後 73');
  const e = play(s);
  eq([e.action, e.yakuId, e.value, e.dealt], ['attack', 'zorome', 54, 54], '6を3つ奪ってゾロ目54');
  eq(e.hits.map(h => [h.who, h.from, h.to, h.down]), [['inu', 30, 0, true], ['kiji', 30, 6, false]], '犬30→0、余り24が雉へ');
  eq([s.hp.inu, s.hp.kiji, s.hp.saru, s.hp.momotaro, s.oniHp], [0, 6, 30, 30, before], '赤鬼は回復しない');
  eq(B.skipRests(s).map(x => [x.who, x.why]), [['inu', 'down']], '倒れた犬は飛ばす');
  eq(B.current(s).who, 'kiji', '雉から');
  play(s, [6, 6, 6]); play(s, N); play(s, N); // 2周目：雉・猿・桃（犬は倒れて振れない → 目は9個）
  eq(Object.keys(s.rolled).sort(), ['kiji', 'momotaro', 'saru'], '奪うプールは実際に振った人の目だけ');
  eq(s.hp.inu, 0, '倒れた犬は起き上がらない');
}
{ // シゴロを奪う（赤）：30ダメージ ＋ そのあとで一番HPの少ない仲間が休み
  const s = B.create({ oni: 'red' });
  play(s, [6, 4, 2]); play(s, [6, 5, 1]); play(s, [5, 3, 1]); play(s, [4, 3, 2]);
  const e = play(s);
  eq([e.yakuId, e.hits.map(h => h.who + h.dealt), e.restWho], ['shigoro', ['inu30'], 'kiji'], '犬が倒れ、残りで一番HPの少ない雉（同じなら下）が休み');
}
{
  const s = B.create({ oni: 'red', oniHp: 999 });
  let e;
  for (let i = 0; i < 40 && !s.over; i++) e = play(s, [6, 6, 6]) || e;
  eq([s.over, s.winner, s.why, s.round], [true, 'oni', 'wipe', 3], '一行全員HP0で負け');
  eq(e.kind, 'steal', '負けは鬼の攻撃のとき');
}
{ // 赤鬼がピンゾロを奪う → 即勝ち
  const s = B.create({ oni: 'red' });
  for (let i = 0; i < 4; i++) play(s, [1, 1, 2]);
  const e = play(s);
  eq([e.yakuId, e.hits.length, s.winner, s.why], ['pinzoro', 0, 'oni', 'pinzoro'], '赤鬼もピンゾロを奪えば即勝ち');
}
// 一行のピンゾロ：その場で勝ち（鬼の番を待たない）
{
  const s = B.create({ oni: 'red' });
  play(s, N);
  const e = play(s, [1, 1, 1]);
  eq([e.over, s.winner, s.why, s.oniHp, e.who], [true, 'party', 'pinzoro', 0, 'kiji'], '一行のピンゾロで即勝ち');
}
// ターン数で決着はつかない
{
  const s = B.create({ oni: 'blue', oniHp: 9999 });
  for (let i = 0; i < 60 && !s.over; i++) play(s, [2, 3, 4]);
  eq([s.over, s.round > 10], [false, true], '何周しても勝敗は HP だけで決まる');
}
// ヒフミ：振った本人が次の周は休む（1回まで）
{
  const s = B.create({ oniHp: 999 });
  play(s, [2, 3, 4]); play(s, [1, 2, 3]); play(s, [2, 3, 5]); play(s, [2, 4, 6]); // 1は1個だけ（鬼がピンゾロを奪わない）
  for (let i = 0; i < 9 && s.round === 1 && !s.over; i++) play(s, N);
  play(s, N); play(s, N); // 2周目：犬、（雉休み）猿
  eq(s.skips.map(x => [x.who, x.round]), [['kiji', 2]], '雉は次の周を休み、犬の次は猿');
  eq(s.done, ['inu', 'saru'], '2周目は犬→猿');
}
print(`battle-test: ${pass} OK / ${fail} NG`);
if (fail) throw new Error('failed');
