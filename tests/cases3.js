/*
 * cases3.js — サイコロ3個（チンチロ）の合成画像テストの条件。乱数の種は固定（毎回同じ画像）。
 * 判定 : OK = 3個とも正しい / SAFE = 読めない・「?」・個数違いで攻撃ボタンが押せない / WRONG = 間違った目のまま押せてしまう
 * 「まとまり」= 3個のはずが、緑と「？」を合わせて3つ未満にまとまって見えた数（くっついた2〜3個を1個と見た疑い）
 */
(function (root) {
  'use strict';
  const TRIPLES = []; for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) for (let c = b; c <= 6; c++) TRIPLES.push([a, b, c]);
  const BGS = ['white', 'gray', 'black', 'green', 'wood'];
  const BOWLS = ['white', 'black', 'red'];

  // 2つの正方形（上から見た足あと）が重なるか（分離軸）。pad: すき間
  function clash(A, B, pad) {
    const corners = d => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([u, v]) => {
      const c = Math.cos(d.rot), s = Math.sin(d.rot), h = (d.half || 1) * (1 + (d.tilt ? 0.25 : 0));
      return [d.x + (c * u - s * v) * h, d.y + (s * u + c * v) * h];
    });
    const P = corners(A), Q = corners(B);
    for (const d of [A, B]) for (const ang of [d.rot, d.rot + Math.PI / 2]) {
      const ax = [Math.cos(ang), Math.sin(ang)], pr = pts => pts.map(p => p[0] * ax[0] + p[1] * ax[1]);
      const a = pr(P), b = pr(Q);
      if (Math.max(...a) + pad <= Math.min(...b) || Math.max(...b) + pad <= Math.min(...a)) return false;
    }
    return true;
  }
  // 面と面でぴったり隣に置く（少しずらす）
  function flushTo(R, A, h2, dirSign) {
    const rot = A.rot, d = (A.half || 1) + h2 + 0.01, off = (R() - 0.5) * 1.0 * Math.min(A.half || 1, h2);
    const ux = Math.cos(rot), uy = Math.sin(rot), sgn = dirSign || 1;
    return { x: A.x + sgn * ux * d - uy * off, y: A.y + sgn * uy * d + ux * off, rot: rot + (R() - 0.5) * 0.08, half: h2 };
  }

  // 3個の配置。layout: apart / row / tri / bowl / lean / stack
  function place3(R, triple, o) {
    const hs = [1, 1, 1]; if (o.big) hs[(R() * 3) | 0] = o.big;
    let dice = null;
    for (let tries = 0; tries < 200 && !dice; tries++) {
      const t = [];
      if (o.layout === 'row') { // 横並びにぴったり
        t.push({ x: 0, y: 0, rot: R() * 6.28, half: hs[0] }); t.push(flushTo(R, t[0], hs[1], 1)); t.push(flushTo(R, t[0], hs[2], -1));
      } else if (o.layout === 'tri') { // 三角にくっつく（2個並べて、3個目を2個の継ぎ目に当てる）
        t.push({ x: 0, y: 0, rot: R() * 6.28, half: hs[0] }); t.push(flushTo(R, t[0], hs[1], 1));
        const A = t[0], B = t[1], mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, nx = -Math.sin(A.rot), ny = Math.cos(A.rot);
        const rot = A.rot + (R() < 0.5 ? 0 : (0.3 + R() * 0.5)), ext = hs[2] * (Math.abs(Math.cos(rot - A.rot)) + Math.abs(Math.sin(rot - A.rot)));
        let d = hs[0] + ext + 0.01;
        const c = { x: mx + nx * d, y: my + ny * d, rot, half: hs[2] };
        while (clash(A, c, 0) || clash(B, c, 0)) { d += 0.03; c.x = mx + nx * d; c.y = my + ny * d; }
        t.push(c);
      } else if (o.layout === 'bowl' || o.layout === 'lean') { // お椀の底に集まる。壁ぎわのものは壁に寄りかかって傾く
        const spread = o.spread || 2.2;
        for (let k = 0; k < 3; k++) { // 置いてみて、重なったら外へずらす（底に寄り集まって触れ合う）
          const a = R() * 6.28, d = { x: 0, y: 0, rot: R() * 6.28, half: hs[k] };
          let r = Math.sqrt(R()) * spread;
          do { d.x = Math.cos(a) * r; d.y = Math.sin(a) * r; r += 0.04; } while (t.some(e => clash(e, d, 0.01)));
          t.push(d);
        }
        if (o.layout === 'lean') { // 1〜2個を壁に寄せて傾ける（上面がお椀の中心の方を向く）
          const n = R() < 0.5 ? 1 : 2, a0 = R() * 6.28;            // 寄りかかるのは同じ側の壁（人はまとまりを写す）
          for (let k = 0; k < n; k++) {
            const a = a0 + (k ? 1 : -1) * (0.35 + R() * 0.4) * (n - 1), d = t[k], tilt = (o.tilt || [0.26, 0.6]);
            d.tilt = tilt[0] + R() * (tilt[1] - tilt[0]);
            const r = (o.floor || 4) - d.half * 0.7; d.x = Math.cos(a) * r; d.y = Math.sin(a) * r; d.tiltDir = a + Math.PI;
          }
          for (let k = n; k < 3; k++) { // 残りは寄りかかった方の近くの底に（重なったら中心へずらす）
            const d = t[k]; let r = 1.2 + R() * 1.2; const a = a0 + (R() - 0.5) * 1.2;
            do { d.x = Math.cos(a) * r; d.y = Math.sin(a) * r; r -= 0.04; } while (r > -3 && t.slice(0, k).some(e => clash(e, d, 0.01)));
          }
        }
      } else if (o.layout === 'stack') { // 2個並べ、3個目が片方に乗り上げて傾く（上の目は読めてよい、下は隠れる）
        t.push({ x: 0, y: 0, rot: R() * 6.28, half: hs[0] }); t.push(flushTo(R, t[0], hs[1], 1));
        const A = t[0], ux = -Math.sin(A.rot), uy = Math.cos(A.rot), tilt = 0.35 + R() * 0.25;
        t.push({ x: A.x + ux * 1.9, y: A.y + uy * 1.9, rot: A.rot + (R() - 0.5) * 0.4, half: hs[2], tilt, tiltDir: Math.atan2(-uy, -ux), z: hs[2] * (Math.cos(tilt) + Math.sin(tilt)) + 0.15 });
      } else { // apart：離れて置く
        for (let k = 0; k < 3; k++) { const a = R() * 6.28, r = 1.8 + R() * 2.2; t.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, rot: R() * 6.28, half: hs[k] }); }
      }
      let ok = true;
      if (o.layout !== 'stack') for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) if (clash(t[i], t[j], o.layout === 'apart' ? 0.6 : 0)) ok = false;
      if (ok) dice = t;
    }
    if (!dice) return null;
    if (o.layout !== 'bowl' && o.layout !== 'lean') { // 真ん中に寄せる
      const cx = (dice[0].x + dice[1].x + dice[2].x) / 3, cy = (dice[0].y + dice[1].y + dice[2].y) / 3;
      dice.forEach(d => { d.x -= cx; d.y -= cy; });
    }
    dice.forEach((d, i) => { d.top = triple[i]; d.flip = (R() * 4) | 0; });
    return dice;
  }

  function group(name, n, make, extra) { return Object.assign({ name, n, make, count: 3 }, extra || {}); }
  // 56通り（1〜6から3つ。順番なし）を reps 回ずつ。pick で組み合わせを絞れる
  function std3(name, reps, extra, layout, pick) {
    const list = pick ? TRIPLES.filter(pick) : TRIPLES;
    return group(name, list.length * reps, i => {
      const tri = list[i % list.length], R = Synth.rng(3000 + i * 7919 + name.length * 131 + (root.SEED_OFFSET || 0) * 104729); for (let k = 0; k < 5; k++) R();
      const order = tri.slice().sort(() => R() - 0.5);
      const ex = typeof extra === 'function' ? extra(R, i) : extra || {}, lay = typeof layout === 'function' ? layout(R, i) : layout || {};
      const o = Object.assign({ seed: i * 13 + 7 + (root.SEED_OFFSET || 0) * 977, bg: BGS[i % BGS.length], az: R() * 360, el: 76 + R() * 12, dist: 15 + R() * 4 }, ex);
      // お椀：内径 約14（サイコロ1辺=2 なので、1辺1.5cmなら直径約10cm）、底の平らな所の半径4
      if (o.bowl === true) o.bowl = { color: BOWLS[i % BOWLS.length], R: 7, floor: 4 };
      const dice = place3(R, order, Object.assign({ floor: o.bowl ? o.bowl.floor : 4 }, lay));
      if (o.bowl) { // カメラはサイコロのまとまりの方へ向ける（少しずれる）
        const cx = dice.reduce((a, d) => a + d.x, 0) / 3, cy = dice.reduce((a, d) => a + d.y, 0) / 3;
        o.target = [cx + (R() - 0.5) * 0.8, cy + (R() - 0.5) * 0.8, 0.7];
      }
      return { opt: Object.assign(o, { dice }), expect: tri };
    });
  }
  const BOWL = { bowl: true };
  const B = (o) => Object.assign({ bowl: true }, o);
  const has6 = t => t.filter(v => v === 6).length >= 2;
  const has1 = t => t.includes(1);

  const GROUPS3 = [
    std3('3個：離れて', 1, {}, { layout: 'apart' }),
    std3('3個：横並びにくっつく', 1, {}, { layout: 'row' }),
    std3('3個：三角にくっつく', 1, {}, { layout: 'tri' }),
    std3('3個：斜め60度・三角にくっつく', 1, { el: 60 }, { layout: 'tri' }),
    std3('お椀：底に集まる', 1, BOWL, { layout: 'bowl', spread: 2.6 }),
    std3('お椀：ぎゅっと密集', 1, BOWL, { layout: 'bowl', spread: 1.6 }),
    std3('お椀：壁に寄りかかって傾く（15〜35度）', 1, BOWL, { layout: 'lean' }),
    std3('お椀：低い光で壁の影が落ちる', 1, B({ light: [-0.7, 0.45, 0.8], amb: 0.5, soft: 0.03 }), { layout: 'bowl', spread: 2.8 }),
    std3('お椀：斜め60度から', 1, B({ el: 60 }), { layout: 'bowl', spread: 2.6 }),
    std3('お椀：小さく写る（遠い）', 1, B({ dist: 26 }), { layout: 'bowl', spread: 2.6 }),
    std3('お椀：1個がもう1個に乗り上げ', 1, BOWL, { layout: 'stack' }),
    std3('6が2個以上：三角にくっつく', 4, {}, { layout: 'tri' }, has6),
    std3('6が2個以上：お椀で密集', 4, BOWL, { layout: 'bowl', spread: 1.6 }, has6),
    std3('6が2個以上：お椀で傾く', 4, BOWL, { layout: 'lean' }, has6),
    // 実機（2026-12-05）で6同士が読みにくかった原因の候補：目が小さく写って近い目がくっつく・ぼけ・傾き・斜め
    std3('6が2個以上：遠い（1辺 約45px）・お椀', 4, B({ dist: 30 }), { layout: 'bowl', spread: 1.8 }, has6),
    std3('6が2個以上：かなり遠い（1辺 約33px）・お椀', 4, B({ dist: 40 }), { layout: 'bowl', spread: 1.8 }, has6),
    std3('6が2個以上：ピンぼけ＋手ぶれ・お椀', 4, B({ blur: 4, motion: 5 }), { layout: 'bowl', spread: 1.8 }, has6),
    std3('6が2個以上：目が大きめ（目どうしが近い）・傾く', 4, B({ pipR: 0.23, oneR: 0.42 }), { layout: 'lean' }, has6),
    std3('6が2個以上：斜め55度・お椀で密集', 4, B({ el: 55 }), { layout: 'bowl', spread: 1.6 }, has6),
    std3('6が2個以上：大きく傾く（30〜45度）', 4, BOWL, { layout: 'lean', tilt: [0.52, 0.78] }, has6),
    std3('赤い1を含む：くっつく', 1, R => ({ oneR: 0.44 + R() * 0.12 }), R => ({ layout: R() < 0.5 ? 'row' : 'tri' }), has1),
    std3('赤い1を含む：お椀', 1, R => ({ bowl: true, oneR: 0.44 + R() * 0.12 }), { layout: 'bowl', spread: 2.2 }, has1),
    // 第7弾：大小混在は廃止（標準は同じ大きさ3個＋お椀）。同じ距離（少し遠め）の、同じ大きさ3個に置き換え
    std3('同じ大きさ3個・少し遠め：くっつく', 1, { dist: 19 }, R => ({ layout: R() < 0.5 ? 'row' : 'tri' })),
    std3('同じ大きさ3個・少し遠め：お椀', 1, B({ dist: 19 }), { layout: 'bowl', spread: 2.6 })
  ];
  // タップ（場所ヒント）つき：3個ともタップ
  const TAP3 = [
    Object.assign(std3('タップ3つ：三角にくっつく', 1, {}, { layout: 'tri' }), { tap: 'all' }),
    Object.assign(std3('タップ3つ：お椀で傾く', 1, BOWL, { layout: 'lean' }), { tap: 'all' })
  ];
  // 押せてはいけないケース（3個ではない）
  const one = (i, k, o) => ({ x: Math.cos(k * 2.1 + i) * 2.4, y: Math.sin(k * 2.1 + i) * 2.4, rot: i + k, half: 1, top: (i + k * 2) % 6 + 1, flip: k });
  const NEG3 = [
    group('2個だけ', 12, i => ({ opt: { seed: i + 1, bg: BGS[i % 5], az: i * 37, el: 75, dist: 16, dice: [0, 1].map(k => one(i, k)) }, expect: null })),
    group('4個', 12, i => ({ opt: { seed: i + 1, bg: BGS[i % 5], az: i * 37, el: 78, dist: 20, dice: [0, 1, 2, 3].map(k => ({ x: Math.cos(k * 1.57 + i) * 2.6, y: Math.sin(k * 1.57 + i) * 2.6, rot: i + k, half: 1, top: (i + k * 2) % 6 + 1, flip: k })) }, expect: null })),
    group('お椀だけ（サイコロなし）', 6, i => ({ opt: { seed: i + 1, bg: BGS[i % 5], dist: 16, bowl: { color: BOWLS[i % 3], R: 7, floor: 4 }, dice: [] }, expect: null }))
  ];
  root.Cases3 = { GROUPS3, TAP3, NEG3, TRIPLES, place3 };
})(typeof globalThis !== 'undefined' ? globalThis : this);
