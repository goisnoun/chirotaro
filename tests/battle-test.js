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
eq(['red', 'blue'].map(k => { const s = B.create({ oni: k }); return [s.oniHp, B.ONI[k].rate]; }), [[350, 30], [500, 10]], '赤350・30%／青500・10%');
eq(B.create({}).hp, 100, '一行の共有HPは100');

// 1ラウンド通し：ダメージは3人の溜め×倍率、奪うのは攻撃のあと、反撃は共有HPへ
{
  const s = B.create({ oni: 'red' }), seen = [];
  for (const d of [[2, 2, 3], [6, 2, 4], [6, 6, 1]]) { seen.push(B.current(s).who); B.roll(s, d); } // 目あり10 → 役なし12 → 目あり14
  eq(seen, ['inu', 'kiji', 'saru'], '犬→雉→猿');
  eq([s.chain, B.multOf(s), B.current(s)], [2, 3, { who: 'momotaro', kind: 'attack' }], '2つつながって×3、次は桃太郎の号令');
  throws(() => B.steal(s), '攻撃の前には奪えない');
  let e = B.attack(s);
  eq([e.charge, e.mult, e.dmg, e.to], [36, 3, 108, 242], '(10+12+14)×3＝108');
  eq(B.current(s), { who: 'oni', kind: 'steal' }, '攻撃のあとで鬼が奪う');
  e = B.steal(s);
  eq([e.dice, e.redDango], [[3, 6, 6], false], '奪う目');
  e = B.counter(s);
  eq([e.yaku.id, e.value, e.from, e.to, s.hp], ['me', 18, 100, 82, 82], '3・6・6＝（6＋3）×2を共有HPから');
  eq([s.round, s.chain, B.current(s)], [2, 0, { who: 'inu', kind: 'roll' }], '次のラウンド・チェーンは戻る');
}
{ // 同じ溜め・下がった場合はつながらない。直前の人と比べる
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
  eq([e.redDango, s.over, s.winner, s.why, s.oniHp], [true, true, 'oni', 'reddango', 350 - (14 + 8 + 8)], '3人とも1なら即負け');
  throws(() => B.counter(s), '即負けのあとは反撃しない');
}
{ // 反撃は必ず3つの役。HPが残り少なくても次のラウンドは3人とも振って、3人から奪う
  const s = B.create({}); s.hp = 55;
  rolls(s, [6, 6, 6], [6, 6, 2], [6, 5, 3]); B.attack(s); B.steal(s);
  const e = B.counter(s); // 666＝54
  eq([e.yaku.id, e.value, e.to, s.over], ['zorome', 54, 1, false], 'ゾロ目54を全体攻撃');
  const seen = []; while (B.current(s).kind === 'roll') { seen.push(B.current(s).who); B.roll(s, [2, 3, 6]); }
  B.attack(s); eq([seen, B.steal(s).picks.length], [['inu', 'kiji', 'saru'], 3], '次も3人とも振り、3人から奪う');
}
{ // 勝敗
  const s = B.create({ oniHp: 20 }); rolls(s, [4, 4, 4], [4, 4, 4], [4, 4, 4]);
  const e = B.attack(s); eq([e.dmg, s.over, s.winner, s.why], [108, true, 'party', 'ko'], '鬼HP0で勝ち（奪う・反撃なし）');
  const u = B.create({ oniHp: 20 }); rolls(u, [1, 6, 6], [1, 6, 6], [1, 6, 6]); B.attack(u); eq([u.over, u.winner], [true, 'party'], '倒しきれば赤きびだんごが3つあっても勝ち');
  const t = B.create({}); t.hp = 54;
  rolls(t, [6, 6, 6], [6, 5, 3], [6, 5, 3]); B.attack(t); B.steal(t); B.counter(t);
  eq([t.over, t.winner, t.why, t.hp], [true, 'oni', 'wipe', 0], '共有HP0で負け');
}
{ // 一行のピンゾロ（仮置きの定数どおり）
  const s = B.create({}); const e = B.roll(s, [1, 1, 1]);
  eq([e.instant, s.over], [B.PARTY_PINZORO_WINS, B.PARTY_PINZORO_WINS], 'ピンゾロの即勝ちは PARTY_PINZORO_WINS に従う');
}
{ // 食べた数：その対戦で出した目の合計（溜めではない）。同点は同じ順位（MVPも複数）
  const s = B.create({ oniHp: 9999 });
  rolls(s, [6, 6, 5], [1, 2, 2], [3, 3, 5]); B.attack(s); B.steal(s); B.counter(s); // 合計 17・5・11
  rolls(s, [2, 2, 3], [6, 6, 5], [3, 3, 4]); B.attack(s); B.steal(s);              // 合計 7・17・10
  eq(B.ranking(s), [{ who: 'inu', eaten: 24, rank: 1 }, { who: 'kiji', eaten: 22, rank: 2 }, { who: 'saru', eaten: 21, rank: 3 }], '食べた数の順位');
  const tie = B.create({}); tie.eaten = { inu: 9, kiji: 9, saru: 3 }; eq(B.ranking(tie).map(x => x.rank), [1, 1, 3], '同点は同じ順位（MVPも複数）');
  eq(s.dealt, (22 + 6 + 16) * 2 + (10 + 22 + 14) * 2, '与えたダメージの合計（どちらのターンも合計で1つつながって×2）');
}
{ // 食べた数：休みのラウンドは数えない。ゾロ目も目の合計（2・2・2なら6）
  const s = B.create({ oniHp: 9999 }); rolls(s, [1, 2, 3], [2, 2, 2], [6, 5, 3]); B.attack(s); B.steal(s); B.counter(s);
  rolls(s, [2, 3, 4], [2, 3, 5]); // 犬は休み
  eq([s.eaten.inu, s.eaten.kiji, s.eaten.saru], [6, 6 + 9, 14 + 10], '休みの犬は増えない');
  const p = B.create({ oniHp: 50 }); B.roll(p, [1, 1, 1]); eq([p.dealt, p.eaten.inu], [50, 3], 'ピンゾロの即勝ちは残りHPぶんを与えたダメージに');
}
{ // 家来の役：溜めは役の値。チェーンは出目の合計で比べる
  const s = B.create({ oniHp: 9999 }), ev = rolls(s, [6, 5, 4], [2, 2, 2], [3, 3, 5]);
  eq(ev.map(e => [e.yakuId, e.tame]), [['shigoro', 30], ['zorome', 18], ['me', 16]], 'シゴロ30・ゾロ目×3・目あり×2');
  const t2 = B.create({}); eq(rolls(t2, [6, 6, 4], [4, 4, 4]).map(e => e.chainUp), [false, false], '溜めが20→36に上がっても、合計16→12ならつながらない');
  const t3 = B.create({}); eq(rolls(t3, [1, 2, 4], [2, 2, 2], [1, 1, 6]).map(e => e.chainUp), [false, false, true], '2・2・2は合計6で比べる（7→6はつながらず、6→8はつながる）');
}
{ // シゴロ：そのラウンドの鬼は休み。2人出しても1回分。次のラウンドは動く
  const s = B.create({ oniHp: 9999 }); rolls(s, [6, 5, 4], [1, 5, 6], [4, 5, 6]); B.attack(s);
  eq(B.current(s), { who: 'oni', kind: 'rest' }, 'シゴロのラウンドは鬼が休み');
  throws(() => B.steal(s), '休みの鬼は奪えない');
  B.rest(s); eq([s.hp, s.round, B.current(s)], [100, 2, { who: 'inu', kind: 'roll' }], '無傷で次のラウンド');
  rolls(s, [6, 5, 3], [1, 5, 6], [2, 5, 6]); B.attack(s); eq(B.current(s).kind, 'steal', '次のラウンドは鬼が動く');
}
{ // ヒフミ：溜め6、その家来は次のラウンドだけ休み
  const s = B.create({ oniHp: 9999 }); eq(rolls(s, [3, 2, 1], [6, 5, 3], [6, 5, 3])[0].tame, 6, 'ヒフミの溜めは6');
  B.attack(s); eq(B.steal(s).picks.length, 3, '出したラウンドは奪われる'); B.counter(s);
  eq([s.asleep, B.current(s).who, s.rolled.inu.dice, s.rolled.inu.stolen], [{ inu: true }, 'kiji', [3, 2, 1], null], '次のラウンドは犬が休みで雉から。1・2・3は残る');
  B.roll(s, [1, 5, 6]); eq(B.reach(s), 'saru', '休みの犬の1も数えて猿の番にリーチ'); eq(B.roll(s, [4, 5, 5]).chainUp, true, '直前に振った人（雉12）と比べる');
  eq(B.attack(s).charge, 30, '休みの犬は攻撃に入らない'); const e = B.steal(s), hp = s.hp;
  eq([e.dice, e.redDango], [[3, 5, 5], false], '休みの犬の目からも奪う（目あり16）'); const c = B.counter(s);
  eq([c.value, s.hp], [16, hp - 16], '3つの目で反撃'); eq([s.asleep, B.current(s).who, s.rolled], [{}, 'inu', {}], '休みは1回だけ、目も消える');
}
{ // 休みの人の1でも赤きびだんごになる。猿が休みなら雉の番がリーチ
  const s = B.create({ oniHp: 9999 }); rolls(s, [6, 5, 3], [6, 5, 3], [1, 2, 3]); B.attack(s); B.steal(s); B.counter(s);
  B.roll(s, [1, 5, 5]); eq(B.reach(s), 'kiji', '猿が休みで1を持っているので雉の番にリーチ'); B.roll(s, [1, 4, 4]); B.attack(s);
  eq([B.steal(s).redDango, s.why], [true, 'reddango'], '休みの人の1もふくめて3つで負け');
}
{ // 休みの人の位置・シゴロの休みとの重なり
  const s = B.create({ oniHp: 9999 }); rolls(s, [4, 5, 6], [6, 5, 3], [1, 2, 3]); B.attack(s); B.rest(s);
  rolls(s, [6, 5, 3], [6, 5, 2]); eq([s.asleep, B.current(s).kind], [{ saru: true }, 'attack'], '最後の猿が休みなら雉のあとに攻撃');
  const u = B.create({ oniHp: 9999 }); rolls(u, [1, 2, 3], [1, 2, 3], [1, 2, 3]); B.attack(u);
  eq(B.steal(u).redDango, true, '3人ヒフミは1が3つなので赤きびだんご');
}
// 鬼メタル：HP650・1%。ピンゾロは即勝ちではなく逃げて終わり（勝ちでも負けでもない）。赤・青のピンゾロは今までどおり即勝ち
{
  const m = B.create({ oni: 'metal' });
  eq([m.oniHp, B.ONI.metal.rate, B.nameOf('oni', 'metal')], [650, 1, '鬼メタル'], '鬼メタルはHP650・1%');
  B.roll(m, [2, 3, 5]);
  const ev = B.roll(m, [1, 1, 1]);
  eq([ev.flee, ev.instant, m.over, m.winner, m.why, m.oniHp], [true, false, true, 'none', 'flee', 650], '鬼メタルはピンゾロで逃げる（HPはそのまま・勝ち負けなし）');
  throws(() => B.roll(m, [2, 2, 2]), '逃げたあとは振れない');
  for (const k of ['red', 'blue']) {
    const s = B.create({ oni: k }), e = B.roll(s, [1, 1, 1]);
    eq([e.flee, e.instant, s.winner, s.why, s.oniHp], [false, true, 'party', 'pinzoro', 0], k + 'はピンゾロで即勝ち（今までどおり）');
  }
  { // 奪い返し：前のラウンドに奪われた目と同じ目（並びは問わない）を出したら、その役の値だけ回復。上限100・1ラウンド1回
  const s = B.create({ oniHp: 9999 }); s.hp = 60;
  rolls(s, [6, 6, 2], [6, 3, 1], [6, 5, 2]); B.attack(s); B.steal(s); const c = B.counter(s); // 奪う 6・6・6？
  const d = c.dice, v = c.value, hp = s.hp;
  const e1 = B.roll(s, d.slice().reverse());
  eq([!!e1.revenge, e1.revenge && e1.revenge.value, s.hp], [true, v, Math.min(100, hp + v)], '並びがちがっても同じ目なら回復');
  const e2 = B.roll(s, d.slice());
  eq([!!e2.revenge, s.hp], [false, Math.min(100, hp + v)], '同じラウンドの2人目は回復しない（1回まで）');
  const t = B.create({ oniHp: 9999 }); t.hp = 95;
  rolls(t, [2, 2, 3], [2, 2, 4], [2, 3, 4]); B.attack(t); B.steal(t); const tc = B.counter(t);
  const e3 = B.roll(t, tc.dice); eq([!!e3.revenge, t.hp], [true, Math.min(100, 95 - tc.value + tc.value)], '回復は上限100まで');
  const u = B.create({ oniHp: 9999 }); rolls(u, [6, 5, 4], [2, 2, 3], [2, 2, 4]); B.attack(u); B.rest(u);
  eq([u.revenge, !!B.roll(u, [2, 2, 4]).revenge], [null, false], '鬼が休んだラウンドの次は対象なし');
  const w = B.create({ oniHp: 9999 }); rolls(w, [2, 2, 3], [2, 2, 4], [2, 3, 4]); B.attack(w); B.steal(w); B.counter(w);
  rolls(w, [5, 5, 5], [5, 5, 5], [5, 5, 5]); B.attack(w); B.steal(w); B.counter(w);
  eq(!!B.roll(w, [2, 3, 4]).revenge, false, '2ラウンド前に奪われた目では回復しない');
}
{ // 鬼が奪った目でシゴロ：いぬが次のラウンドを休む（目は残って奪われ得る・攻撃に入らない・食べた数に数えない）
  const s = B.create({ oniHp: 9999 }); rolls(s, [4, 1, 1], [5, 2, 2], [6, 1, 1]); B.attack(s); // 合計 6→9→8 で×2
  const st = B.steal(s); const c = B.counter(s);
  eq([st.dice, c.yakuId, c.sleeps, s.asleep, B.current(s).who], [[4, 5, 6], 'shigoro', 'inu', { inu: true }, 'kiji'], '鬼のシゴロでいぬが休み、雉から');
  const eaten = s.eaten.inu; rolls(s, [2, 3, 5], [2, 3, 6]);
  eq([B.attack(s).parts.map(p => p.who), s.eaten.inu], [['kiji', 'saru'], eaten], '休みのいぬは攻撃に入らず、食べた数も増えない');
  eq(B.steal(s).picks[0].who, 'inu', '休みのいぬの目からも奪う');
}
{ // 鬼のシゴロでも、そのラウンドの倍率が×3なら いぬは休まない（反撃30はそのまま）
  const s = B.create({ oniHp: 9999 }); rolls(s, [4, 1, 1], [5, 2, 3], [6, 3, 4]); // 合計 6→10→13 で×3
  eq(B.multOf(s), 3, '×3'); B.attack(s); eq(B.steal(s).dice, [4, 5, 6], '鬼はシゴロ');
  const c = B.counter(s); eq([c.yakuId, c.value, c.sleeps, s.asleep, B.current(s).who], ['shigoro', 30, undefined, {}, 'inu'], '×3なら休みなし・ダメージ30');
  const t = B.create({ oniHp: 9999 }); rolls(t, [4, 3, 3], [5, 2, 3], [6, 1, 1]); // 合計 10→10→8 で×1
  B.attack(t); B.steal(t); eq([B.counter(t).sleeps, t.asleep], ['inu', { inu: true }], '×1なら今までどおり休み');
  const u = B.create({ oniHp: 9999 }); rolls(u, [4, 1, 1], [5, 2, 3], [6, 1, 1]); // 合計 6→10→8 で×2
  B.attack(u); B.steal(u); eq(B.counter(u).sleeps, 'inu', '×2なら今までどおり休み');
}
// 鬼メタルもピンゾロ以外は同じ流れ（攻撃→奪う→反撃）
  const n = B.create({ oni: 'metal' }); rolls(n, [2, 2, 3], [6, 2, 4], [6, 6, 1]);
  const a = B.attack(n); eq([a.dmg, n.oniHp], [36 * 3, 650 - 108], '鬼メタルへの一斉攻撃');
  eq(B.steal(n).kind, 'steal', '鬼メタルも目を奪う'); eq(B.counter(n).kind, 'counter', '鬼メタルも反撃する');
}
print(`battle.js: ${pass} OK / ${fail} NG`);
if (fail) throw new Error('失敗あり');
