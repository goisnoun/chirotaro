// 使い方（Macのターミナル）: cd ~/dice-battle-v2 && /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc tests/run.js
if (typeof arguments !== 'undefined' && arguments[1]) globalThis.SEED_OFFSET = Number(arguments[1]); // 2番目の引数：乱数の種を変える
const HOLD_CMP = typeof arguments !== 'undefined' && arguments[2] === 'hold'; // 3番目の引数 hold：手の揺れありで 0.5秒／0.3秒 の安定昇格を比べる（解析が3倍になる）
load('vision.js'); load('tests/synth.js'); load('tests/cases.js'); load('tests/cases3.js');
const only = (typeof arguments !== 'undefined' && arguments[0]) ? arguments[0].split(',').map(Number) : null; // 例: -- 0,3 で番号指定（詳細も出る）
let N = 3; // そのグループのサイコロの数（2個の旧グループは 2 で読む）
function judge(r, expect) {
  const vals = r.dice.map(d => d.value).sort(), can = vals.length === N && !r.unknown.length;
  if (!expect) return can ? 'wrong' : 'ok';
  return !can ? 'safe' : vals.join() === expect.slice().sort().join() ? 'ok' : 'wrong';
}
// タップ位置：サイコロの上面の中心に、人の指のずれ（1辺の±30%ほど）を足して画像座標へ
function taps(opt, img, mode, i) {
  const R = Synth.rng(777 + i * 31), idx = d => opt.dice.indexOf(d), pt = (d, du, dv) => img.topPoint(idx(d), du, dv);
  const jitter = d => { const a = R() * 6.283, m = R() * 0.6; return [Math.cos(a) * m, Math.sin(a) * m]; };
  const [A, B] = opt.dice;
  if (mode === 'all') return opt.dice.map(d => pt(d, ...jitter(d)));
  if (mode === 'first') return [pt(A, ...jitter(A))];
  if (mode === 'same') return [pt(A, ...jitter(A)), pt(A, ...jitter(A))];
  if (mode === 'off') { // サイコロから2個ぶん以上離れた机の上
    const cx = (A.x + B.x) / 2, cy = (A.y + B.y) / 2, a = R() * 6.283;
    return [img.project(cx + Math.cos(a) * 5, cy + Math.sin(a) * 5, 0), img.project(cx - Math.cos(a) * 5, cy - Math.sin(a) * 5, 0)];
  }
  return [pt(A, ...jitter(A)), pt(B, ...jitter(B))];
}
let P = { ok: 0, safe: 0, wrong: 0 };
const HC = { 500: { ok: 0, safe: 0, wrong: 0 }, 300: { ok: 0, safe: 0, wrong: 0 } };
// 手持ちの揺れ：カメラの向き・高さを1枚ごとに少し変えて描き直した3枚を、0.3秒おきに見せる（静止画3回だと待ち時間に関係なく必ず昇格するため）
function holdCompare(opt, expect, neg, hints, c) {
  const shake = [[0, 0], [0.8, -0.6], [-0.5, 0.7]];
  const rs = shake.map(([da, de], k) => k === 0 && c.base ? c.base : DiceVision.analyze(Synth.render(Object.assign({}, opt, { az: (opt.az || 0) + da, el: (opt.el === undefined ? 80 : opt.el) + de })), { hints: hints || [], count: N }));
  for (const hold of [500, 300]) {
    const st = new DiceVision.Stabilizer({ HOLD: hold }); let rp;
    rs.forEach((r, k) => { rp = st.apply(r, k * 300); });
    const kp = neg ? (rp.dice.length === N && !rp.unknown.length ? 'wrong' : 'ok') : judge(rp, expect);
    c['h' + hold + '_' + kp] = (c['h' + hold + '_' + kp] || 0) + 1; HC[hold][kp]++;
  }
}
let T = { ok: 0, safe: 0, wrong: 0, n: 0 }, time = 0;
function run(g, neg) {
  const c = { ok: 0, safe: 0, wrong: 0 }, notes = [];
  for (let i = 0; i < g.n; i++) {
    const { opt, expect } = g.make(i), img = Synth.render(opt), t0 = preciseTime();
    let r = DiceVision.analyze(img, { count: N }); time += preciseTime() - t0; T.n++;
    if (g.tap) { // タップなしの結果を記録してから、タップありで読み直す
      const b = judge(r, expect); g.before = g.before || { ok: 0, safe: 0, wrong: 0 }; g.before[b]++;
      r = DiceVision.analyze(img, { hints: taps(opt, img, g.tap, i), count: N });
    }
    const vals = r.dice.map(d => d.value).sort(), can = vals.length === N && !r.unknown.length;
    const got = vals.join(',') + (r.unknown.length ? ' ?x' + r.unknown.length : '');
    const k = neg ? (can ? 'wrong' : 'ok') : judge(r, expect);
    c[k]++; T[k]++;
    const gone = x => expect && x.dice.length === 1 && !x.unknown.length; // もう1個が「？」にもならずに消えた
    if (gone(r)) c.gone = (c.gone || 0) + 1;
    const merged = x => expect && N === 3 && x.dice.length + x.unknown.length < 3; // 3個のはずが3つ未満にまとまって見えた
    if (merged(r)) c.merged = (c.merged || 0) + 1;
    // 安定昇格あり：同じ画像を0.3秒おきに3回見せた扱い（画像が動かないので、「？」は必ず昇格する＝いちばん甘い条件）
    const st = new DiceVision.Stabilizer(); let rp;
    for (const t of [0, 300, 600]) rp = st.apply(r, t);
    const kp = neg ? (rp.dice.length === N && !rp.unknown.length ? 'wrong' : 'ok') : judge(rp, expect);
    c['p_' + kp] = (c['p_' + kp] || 0) + 1; P[kp]++;
    if (gone(rp)) c.p_gone = (c.p_gone || 0) + 1;
    if (merged(rp)) c.p_merged = (c.p_merged || 0) + 1;
    if (kp !== k) notes.push(`昇格で変化 #${i}[${opt.bg}] 正解${expect} 昇格なし${k}→昇格あり${kp}「${rp.dice.map(d => d.value + (d.promoted ? '*' : '')).sort()}${rp.unknown.length ? ' ?' : ''}」`);
    if (HOLD_CMP) { c.base = r; holdCompare(opt, expect, neg, g.tap ? taps(opt, img, g.tap, i) : null, c); c.base = null; }
    if (k !== 'ok') notes.push(`${k === 'wrong' ? '★WRONG' : 'safe'} #${i}[${opt.bg}] 正解${expect} 結果「${got}」`);
  }
  if (g.before) print(`${g.name}（タップなしだと: OK ${g.before.ok} / 読めず ${g.before.safe} / 誤読 ${g.before.wrong}）`);
  print(`${g.before ? '  → タップあり' : g.name}: OK ${c.ok}/${g.n}  読めず(押せない) ${c.safe}  誤読 ${c.wrong}${c.gone && N === 2 ? `（うち1個が消えた ${c.gone}）` : ''}${N === 3 ? `  まとまり ${c.merged || 0}` : ''}   ｜安定昇格あり: OK ${c.p_ok || 0}  読めず ${c.p_safe || 0}  誤読 ${c.p_wrong || 0}${c.p_gone && N === 2 ? `（うち1個が消えた ${c.p_gone}）` : ''}${N === 3 ? `  まとまり ${c.p_merged || 0}` : ''}`);
  if (HOLD_CMP) print(`    揺れあり 安定昇格 0.5秒: OK ${c.h500_ok || 0} 読めず ${c.h500_safe || 0} 誤読 ${c.h500_wrong || 0}  ／ 0.3秒: OK ${c.h300_ok || 0} 読めず ${c.h300_safe || 0} 誤読 ${c.h300_wrong || 0}`);
  if (only) notes.forEach(s => print('    ' + s));
  else notes.filter(s => s[0] === '★' || s.includes('→昇格ありwrong')).forEach(s => print('    ' + s));
}
// 前半：2個の旧グループ（土台の読み取りが落ちていないかの確認。count: 2 で読む）、後半：3個（チンチロ）。境目は -- -2 で出る
const two = g => Object.assign(g, { name: '【2個】' + g.name, count: 2 });
const ALL = Cases.GROUPS.map(g => [two(g), false]).concat(Cases.NEG.map(g => [two(g), true]), Cases.TAP.map(g => [two(g), false]), (Cases.RED || []).map(g => [two(g), false]),
  Cases3.GROUPS3.map(g => [g, false]), Cases3.NEG3.map(g => [g, true]), Cases3.TAP3.map(g => [g, false]));
if (only && only[0] === -1) { print(ALL.length); quit(); }   // -- -1：グループの数だけ出す
if (only && only[0] === -2) { print(ALL.findIndex(([g]) => g.count === 3)); quit(); } // -- -2：3個のグループの最初の番号
ALL.forEach(([g, neg], k) => { if (!only || only.includes(k)) { N = g.count || 2; run(g, neg); } });
print(`合計 ${T.n}枚: 期待どおり ${T.ok} / 読めず(安全) ${T.safe} / 誤読 ${T.wrong}  ｜安定昇格あり: 期待どおり ${P.ok} / 読めず ${P.safe} / 誤読 ${P.wrong}   解析 平均 ${(time / T.n * 1000).toFixed(1)}ms`);
if (HOLD_CMP) print(`揺れ合計 ${HC[500].ok} ${HC[500].safe} ${HC[500].wrong} ${HC[300].ok} ${HC[300].safe} ${HC[300].wrong}`);
