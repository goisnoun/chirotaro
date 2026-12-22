/*
 * vision.js — サイコロの目の読み取り（画像解析）
 *
 * 入力 : ImageData と同じ形 { data: RGBA, width, height }
 * 出力 : { dice, unknown, ignored, blobs }（座標はすべて入力画像のピクセル）
 *
 * 流れ : 1) 目（ピップ）を先に探す
 *        2) 2つの目を「面の対角」と仮定し、3×3格子に当てはめて6パターンと照合
 *        3) 重ならない面の組み合わせを選ぶ
 *        4) 側面・大きさ違い・説明できない目を仕分ける
 *
 * 長さはすべて「目の半径」「格子の間隔」に対する比で扱う（写る大きさに依存しない）。
 * 目の楕円のつぶれ方から面の傾きが分かるので、斜めから撮っても格子に戻せる。
 */
(function (root) {
  'use strict';

  const VISION = {
    PROC_WIDTH: 720,        // 解析する画像の横幅(px)
    DICE: 3,                // サイコロの数（チンチロは必ず3個。analyze(img, { count }) で変えられる）
    EDGE_PAD: 0.15,         // 面が画像のふちからこれ（面の大きさ比）より外へはみ出していたら、切れているかもしれないので決めない
    DARK_RATIO: 0.75,       // 周囲の平均の何倍より暗ければ「目の候補」か
    MIN_RADIUS_RATIO: 0.0035, // 目の最小半径（画像の横幅比）
    MAX_RADIUS_RATIO: 0.11,   // 目の最大半径（画像の横幅比）
    MIN_FILL: 0.84,         // 楕円としての詰まり具合
    MIN_ASPECT: 0.36,       // 楕円の短径/長径の下限
    MAX_INSIDE: 0.66,       // 目の明るさ ÷ 周りの明るさ の上限
    RING_OK: 13,            // 周囲16方向のうち明るくないといけない数
    GROUP_SIZE: [0.76, 1.32], // グループ内の目の大きさ（半径比）
    GLOBAL_SIZE: [0.6, 1.7],  // 画像全体での目の大きさ（基準との半径比）。同じ大きさのサイコロ3個が前提なので強めに効かせる（遠近・傾きの差の分だけ許す）
    RED_ONE_MAX: 4.6,       // 赤い1の目だけはここまで大きくてよい（日本の1は黒い目の約2.5〜3倍）
    SPACING: [2.1, 4.4],    // 格子の間隔 ÷ 目の半径
    SNAP_TOL: 0.42,         // 格子点からのずれの許容（格子の間隔を1とする）
    MAX_RESIDUAL: 0.17,     // 当てはめ後のずれの許容
    SQUARE: 1.55,           // この範囲（格子単位）に余計な目があれば不採用
    HALF: 1.85,             // 面の半分の大きさ（格子単位）
    SIDE_SHAPE: 1.28, 
    // タップで場所を教えてもらった所だけ、格子への当てはめを少し甘くする（そのタップを含む面しか選ばないので、2個にまたがる誤りは起きにくい）
    TAP_SNAP_TOL: 0.5, TAP_MAX_RESIDUAL: 0.24, TAP_NOISE: 0.3,      // 上面と形（つぶれ方）がこれ以上違う面は側面とみなす
    MAX_BLOBS: 160
  };

  /* ---------- 2×2対称行列（楕円の形）の小道具 ---------- */
  // C = [xx, xy, yy]
  function det(C) { return C[0] * C[2] - C[1] * C[1]; }
  function shapeDiff(A, B) { // 2つの楕円の形の違い（1=同じ、大きさは無視）
    const da = det(A), db = det(B);
    if (da <= 0 || db <= 0) return 99;
    const tr = (A[2] * B[0] - 2 * A[1] * B[1] + A[0] * B[2]) / Math.sqrt(da * db);
    const h = Math.max(1, tr / 2);
    return h + Math.sqrt(h * h - 1);
  }
  function axes(C) {
    const m = (C[0] + C[2]) / 2, d = Math.sqrt(Math.max(0, m * m - det(C)));
    return { major: 2 * Math.sqrt(m + d), minor: 2 * Math.sqrt(Math.max(1e-6, m - d)) };
  }
  function meanCov(list) {
    const s = [0, 0, 0];
    for (const b of list) for (let k = 0; k < 3; k++) s[k] += b.C[k] / (b.r * b.r);
    return s.map(v => v / list.length);
  }
  function median(a) {
    if (!a.length) return 0;
    const s = Array.from(a).sort((x, y) => x - y);
    return s[s.length >> 1];
  }

  /* ---------- 1) 目（ピップ）を探す ---------- */

  function greenPlane(img) { // 赤い目も黒い目も G チャンネルでは暗く写る
    const n = img.width * img.height, out = new Uint8ClampedArray(n), d = img.data;
    for (let i = 0, p = 1; i < n; i++, p += 4) out[i] = d[p];
    return { v: out, w: img.width, h: img.height, scale: 1 };
  }
  function halve(L) {
    const w = L.w >> 1, h = L.h >> 1, out = new Uint8ClampedArray(w * h), s = L.v;
    for (let y = 0; y < h; y++) {
      let a = y * 2 * L.w, b = a + L.w;
      for (let x = 0; x < w; x++, a += 2, b += 2) out[y * w + x] = (s[a] + s[a + 1] + s[b] + s[b + 1]) >> 2;
    }
    return { v: out, w, h, scale: L.scale * 2 };
  }
  function integral(L) {
    const W = L.w + 1, sum = new Uint32Array(W * (L.h + 1));
    for (let y = 0; y < L.h; y++) {
      let row = 0;
      for (let x = 0; x < L.w; x++) {
        row += L.v[y * L.w + x];
        sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + row;
      }
    }
    return sum;
  }
  function darkMask(L, sum, R) {
    const { w, h, v } = L, W = w + 1, mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
      for (let x = 0; x < w; x++) {
        const x0 = x < R ? 0 : x - R, x1 = x + R + 1 > w ? w : x + R + 1;
        const m = (sum[y1 * W + x1] - sum[y0 * W + x1] - sum[y1 * W + x0] + sum[y0 * W + x0]) / ((x1 - x0) * (y1 - y0));
        const p = v[y * w + x];
        if (p < m * VISION.DARK_RATIO && p < m - 12) mask[y * w + x] = 1;
      }
    }
    return mask;
  }
  function components(L, mask, seeds, fullW) {
    const { w, h } = L, stack = new Int32Array(w * h), maxSide = w * VISION.MAX_RADIUS_RATIO * 2.4;
    const minArea = Math.max(9, Math.PI * Math.pow(fullW * VISION.MIN_RADIUS_RATIO / L.scale, 2));
    for (let start = 0; start < mask.length; start++) {
      if (!mask[start]) continue;
      let sp = 0, n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
      stack[sp++] = start; mask[start] = 0;
      while (sp) {
        const i = stack[--sp], x = i % w, y = (i / w) | 0;
        n++; sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && mask[i - 1]) { mask[i - 1] = 0; stack[sp++] = i - 1; }
        if (x < w - 1 && mask[i + 1]) { mask[i + 1] = 0; stack[sp++] = i + 1; }
        if (y > 0 && mask[i - w]) { mask[i - w] = 0; stack[sp++] = i - w; }
        if (y < h - 1 && mask[i + w]) { mask[i + w] = 0; stack[sp++] = i + w; }
      }
      if (n < minArea || x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1) continue;
      if (x1 - x0 > maxSide || y1 - y0 > maxSide) continue;
      const mx = sx / n, my = sy / n;
      const C = [sxx / n - mx * mx + 1 / 12, sxy / n - mx * my, syy / n - my * my + 1 / 12];
      const D = det(C); if (D <= 0) continue;
      const fill = n / (4 * Math.PI * Math.sqrt(D)), ax = axes(C);
      if (fill < 0.66 || ax.minor / ax.major < 0.28) continue;
      const s = L.scale;
      seeds.push({ x: (mx + 0.5) * s - 0.5, y: (my + 0.5) * s - 0.5, r: Math.sqrt(n / Math.PI) * s, C: C.map(c => c * s * s) });
    }
  }

  // 見つけた場所を元の解像度で測り直す（どの倍率で見つけても同じ大きさになるように）
  // dark: くっついた目の切り離し用のやり直し。しきい値を暗い側に寄せ（目と目のすき間＝くびれは、目の中心より明るい）、
  // 周りの明るさの検査も、隣の目がかかる分（大きめの目の6や、傾いた面）だけ甘くする
  function refine(img, G, seed, visited, stamp, dark) {
    const { w, h, v } = G, d = img.data;
    const ringAt = (cx, cy, C, k) => { // 楕円のk倍の周上16点
      const l11 = Math.sqrt(4 * C[0]), l21 = 4 * C[1] / l11, l22 = Math.sqrt(Math.max(1e-6, 4 * C[2] - l21 * l21));
      const pts = [];
      for (let a = 0; a < 16; a++) {
        const c = Math.cos(a * Math.PI / 8) * k, s = Math.sin(a * Math.PI / 8) * k;
        const x = Math.round(cx + l11 * c), y = Math.round(cy + l21 * c + l22 * s);
        if (x < 0 || y < 0 || x >= w || y >= h) return null;
        pts.push(y * w + x);
      }
      return pts;
    };
    let ring = ringAt(seed.x, seed.y, seed.C, 1.65);
    if (!ring) return null;
    const ringV0 = median(ring.map(i => v[i]));
    // 種：中心付近でいちばん暗い画素
    let si = -1, sv = 256; const rr = Math.max(1, Math.round(seed.r * 0.6));
    for (let y = Math.round(seed.y) - rr; y <= seed.y + rr; y++) for (let x = Math.round(seed.x) - rr; x <= seed.x + rr; x++) {
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
      const i = y * w + x; if (v[i] < sv) { sv = v[i]; si = i; }
    }
    if (si < 0) return null;
    let ins = 0, cnt = 0;
    for (const dx of [-0.35, 0, 0.35]) for (const dy of [-0.35, 0, 0.35]) {
      const x = Math.round(seed.x + dx * seed.r), y = Math.round(seed.y + dy * seed.r);
      if (x >= 0 && y >= 0 && x < w && y < h) { ins += v[y * w + x]; cnt++; }
    }
    ins /= Math.max(1, cnt);
    if (ins > ringV0 * 0.8) return null;
    const T = dark ? sv + 0.38 * (ringV0 - sv) : (Math.min(ins, sv + 0.5 * (ins - sv) + 6) + ringV0) / 2;
    const lim = Math.max(5, axes(seed.C).major * 1.9), maxN = Math.PI * Math.pow(seed.r * 1.9, 2) + 30;
    const stack = [si]; visited[si] = stamp;
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0, R = 0, Gs = 0, B = 0;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i / w) | 0;
      if (Math.abs(x - seed.x) > lim || Math.abs(y - seed.y) > lim || x < 1 || y < 1 || x > w - 2 || y > h - 2) return null;
      n++; if (n > maxN) return null;
      sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y;
      R += d[i * 4]; Gs += d[i * 4 + 1]; B += d[i * 4 + 2];
      for (const j of [i - 1, i + 1, i - w, i + w]) if (visited[j] !== stamp && v[j] < T) { visited[j] = stamp; stack.push(j); }
    }
    if (n < 8) return null;
    const mx = sx / n, my = sy / n;
    const C = [sxx / n - mx * mx + 1 / 12, sxy / n - mx * my, syy / n - my * my + 1 / 12], D = det(C);
    if (D <= 0) return null;
    const fill = n / (4 * Math.PI * Math.sqrt(D)), ax = axes(C), aspect = ax.minor / ax.major;
    if (fill < VISION.MIN_FILL || fill > 1.12 || aspect < VISION.MIN_ASPECT) return null;
    ring = ringAt(mx, my, C, 1.5);
    if (!ring) return null;
    const rv = ring.map(i => v[i]), ringV = median(rv), inside = Gs / n;
    if (inside > ringV * VISION.MAX_INSIDE) return null;
    const cut = inside + 0.55 * (ringV - inside);
    let ok = 0; for (const t of rv) if (t > cut) ok++;
    if (ok < VISION.RING_OK - (dark ? 5 : 0)) return null;
    // 赤いかどうか：周り（白い面）を基準に白バランスを取って比べる
    const rR = median(ring.map(i => d[i * 4])) || 1, rG = ringV || 1, rB = median(ring.map(i => d[i * 4 + 2])) || 1;
    const red = R / n / rR - (Gs / n / rG + B / n / rB) / 2;
    const r = Math.sqrt(n / Math.PI);
    return { x: mx, y: my, r, C, aspect, fill, inside, ringV, contrast: 1 - inside / ringV, red: red > 0.2 && R > 1.45 * Gs, redness: red };
  }

  function findPips(img) {
    const G = greenPlane(img), L1 = halve(G), L2 = halve(L1), seeds = [];
    const levels = [[G, [10, 20]], [L1, [14, 24]], [L2, [14, 28]]];
    if (img.width > 900) levels.push([halve(L2), [14, 28]]); // 静止画（高解像度）では大きく写った目のためにもう1段
    for (const [L, radii] of levels) {
      const sum = integral(L);
      for (const R of radii) components(L, darkMask(L, sum, R), seeds, img.width);
    }
    const visited = new Int32Array(img.width * img.height), blobs = [];
    seeds.forEach((s, k) => {
      let b = refine(img, G, s, visited, k + 1);
      if (!b) b = refine(img, G, s, visited, seeds.length + k + 1, true); // くっついて見える目は、暗い側のしきい値で切り離してみる
      if (!b || b.r < img.width * VISION.MIN_RADIUS_RATIO || b.r > img.width * VISION.MAX_RADIUS_RATIO) return;
      for (let i = 0; i < blobs.length; i++) {
        const o = blobs[i], dd = Math.hypot(o.x - b.x, o.y - b.y);
        if (dd < 0.7 * Math.max(o.r, b.r)) {
          if (b.fill * b.contrast > o.fill * o.contrast) blobs[i] = b;
          return;
        }
      }
      blobs.push(b);
    });
    blobs.sort((a, b) => b.contrast * b.fill - a.contrast * a.fill);
    if (blobs.length > VISION.MAX_BLOBS) blobs.length = VISION.MAX_BLOBS;
    blobs.forEach((b, i) => { b.id = i; });
    return { blobs, G };
  }

  /* ---------- 2) 6パターンとの照合 ---------- */

  // 対角 (-1,-1)-(1,1) を基準にした格子点の集合
  const key = pts => pts.map(p => (p[0] + 1) * 3 + p[1] + 1).sort().join('');
  const PATTERNS = {};
  PATTERNS[key([[-1, -1], [1, 1]])] = 2;
  PATTERNS[key([[-1, -1], [0, 0], [1, 1]])] = 3;
  PATTERNS[key([[-1, -1], [-1, 1], [1, -1], [1, 1]])] = 4;
  PATTERNS[key([[-1, -1], [-1, 1], [0, 0], [1, -1], [1, 1]])] = 5;
  PATTERNS[key([[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]])] = 6;
  PATTERNS[key([[-1, -1], [0, -1], [1, -1], [-1, 1], [0, 1], [1, 1]])] = 6;

  // 面の座標系：画像 = o + u*e1 + v*e2
  function toFace(F, x, y) {
    const D = F.e1[0] * F.e2[1] - F.e1[1] * F.e2[0], dx = x - F.o[0], dy = y - F.o[1];
    return [(dx * F.e2[1] - dy * F.e2[0]) / D, (F.e1[0] * dy - F.e1[1] * dx) / D];
  }
  function toImg(F, u, v) {
    return [F.o[0] + u * F.e1[0] + v * F.e2[0], F.o[1] + u * F.e1[1] + v * F.e2[1]];
  }
  const frameCov = F => [F.e1[0] ** 2 + F.e2[0] ** 2, F.e1[0] * F.e1[1] + F.e2[0] * F.e2[1], F.e1[1] ** 2 + F.e2[1] ** 2];

  function frameFromDiagonal(a, b, C4) { // C4 = 目の楕円（半径1）。まっすぐな面に戻して対角から格子を作る
    const l11 = Math.sqrt(C4[0]), l21 = C4[1] / l11, l22 = Math.sqrt(Math.max(1e-9, C4[2] - l21 * l21));
    const dx = (b.x - a.x) / 2, dy = (b.y - a.y) / 2;
    const qx = dx / l11, qy = (dy - l21 * qx) / l22; // 対角の半分（目の半径=1）
    const s = Math.hypot(qx, qy) / Math.SQRT2;
    const back = (x, y) => [l11 * x, l21 * x + l22 * y];
    return { s, F: { o: [(a.x + b.x) / 2, (a.y + b.y) / 2], e1: back((qx - qy) / 2, (qy + qx) / 2), e2: back((qx + qy) / 2, (qy - qx) / 2) } };
  }

  function fitAffine(m) { // m: [{u,v,x,y}] 最小二乗
    const n = m.length; let su = 0, sv = 0, sx = 0, sy = 0;
    for (const p of m) { su += p.u; sv += p.v; sx += p.x; sy += p.y; }
    su /= n; sv /= n; sx /= n; sy /= n;
    let a = 0, b = 0, c = 0, ux = 0, uy = 0, vx = 0, vy = 0;
    for (const p of m) {
      const u = p.u - su, v = p.v - sv, x = p.x - sx, y = p.y - sy;
      a += u * u; b += u * v; c += v * v; ux += u * x; uy += u * y; vx += v * x; vy += v * y;
    }
    const D = a * c - b * b; if (Math.abs(D) < 1e-6) return null;
    const e1 = [(c * ux - b * vx) / D, (c * uy - b * vy) / D], e2 = [(a * vx - b * ux) / D, (a * vy - b * uy) / D];
    return { o: [sx - su * e1[0] - sv * e2[0], sy - su * e1[1] - sv * e2[1]], e1, e2 };
  }

  // 面の地の色がそろっているか（サイコロ同士の継ぎ目をまたぐ誤った組を見分ける）
  // local: 地の明るさを、面全体の中央値ではなく、いちばん近い目の周りの明るさと比べる（影の境目にかかった面でも、
  // 明るい側・暗い側それぞれで地がそろっていればよい。2個の継ぎ目＝机の色は、どちらの目の周りとも違うので見分けられる）
  function faceNoise(G, F, pips, s, skip, local) {
    const vals = [], clear = 1 / s + 0.3;
    const near = (u, v) => pips.reduce((a, b) => (Math.hypot(b.u - u, b.v - v) < Math.hypot(a.u - u, a.v - v) ? b : a));
    for (let u = -1.3; u <= 1.31; u += 0.2) for (let v = -1.3; v <= 1.31; v += 0.2) {
      if (pips.some(p => Math.hypot(p.u - u, p.v - v) < clear)) continue;
      const [x, y] = toImg(F, u, v), xi = Math.round(x), yi = Math.round(y);
      if (skip && skip(x, y)) continue;
      if (xi < 0 || yi < 0 || xi >= G.w || yi >= G.h) { vals.push(0); continue; }
      vals.push(local ? G.v[yi * G.w + xi] / Math.max(1, near(u, v).p.ringV) * 200 : G.v[yi * G.w + xi]);
    }
    if (!vals.length) return 0;
    const m = median(vals); let bad = 0;
    for (const t of vals) if (t < m * 0.82 || t > m * 1.25) bad++;
    return bad / vals.length;
  }

  // 面の中に、どの目でも説明できない「目と同じくらい暗いかたまり」があるか（つぶれて丸に見えなかった目・見落とした目）
  // 目の内側と周りの明るさの中間よりも暗い所の面積が、目1個の35%を超えたら不採用
  function darkMass(G, F, m, s, r0, band, skip, local) { // band: [内側, 外側]（格子単位の四角の帯）。skip(x, y): 数えない所。local: いちばん近い目を基準にする
    band = band || [0, 1.5];
    const pips = m.map(t => t.p), inside = median(pips.map(p => p.inside)), ring = median(pips.map(p => p.ringV));
    const thr0 = inside + 0.4 * (ring - inside), clear = 1 / s + 0.22, step = 0.08;
    const thrAt = (u, v) => { if (!local) return thr0; const t = m.reduce((a, b) => (Math.hypot(b.u - u, b.v - v) < Math.hypot(a.u - u, a.v - v) ? b : a)).p; return t.inside + 0.4 * (t.ringV - t.inside); };
    const cell = Math.abs(F.e1[0] * F.e2[1] - F.e1[1] * F.e2[0]) * step * step;
    let dark = 0;
    for (let u = -band[1]; u <= band[1]; u += step) for (let v = -band[1]; v <= band[1]; v += step) {
      if (Math.max(Math.abs(u), Math.abs(v)) < band[0]) continue;
      if (m.some(t => Math.hypot(t.u - u, t.v - v) < clear)) continue;
      const [x, y] = toImg(F, u, v), xi = Math.round(x), yi = Math.round(y);
      if (xi < 0 || yi < 0 || xi >= G.w || yi >= G.h || (skip && skip(x, y))) continue;
      if (G.v[yi * G.w + xi] < thrAt(u, v)) dark += cell;
    }
    return dark / (Math.PI * r0 * r0);
  }

  // others: この面に入れない目（3個に分けるときの、ほかのサイコロの目）。暗いかたまり・地のムラの検査では、その周りを数えない
  function patternCandidates(blobs, G, loose, others) {
    const best = new Map();
    for (let i = 0; i < blobs.length; i++) for (let j = i + 1; j < blobs.length; j++) {
      const a = blobs[i], b = blobs[j], ratio = a.r / b.r;
      if (ratio < VISION.GROUP_SIZE[0] || ratio > VISION.GROUP_SIZE[1]) continue;
      if (Math.hypot(a.x - b.x, a.y - b.y) > 22 * Math.max(a.r, b.r)) continue;
      if (shapeDiff(a.C, b.C) > 1.6) continue;
      // 形は、まわりの似た目もまとめて平均する（小さい目の測定誤差を減らす）
      const r0 = Math.sqrt(a.r * b.r), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, rad = 0.62 * Math.hypot(a.x - b.x, a.y - b.y);
      const near = blobs.filter(p => Math.hypot(p.x - mx, p.y - my) < rad && p.r / r0 > 0.76 && p.r / r0 < 1.32 && shapeDiff(p.C, a.C) < 1.5);
      const M = meanCov(near.length ? near : [a, b]).map(c => c * 4 * r0 * r0);
      let { s, F } = frameFromDiagonal(a, b, M);
      if (s < VISION.SPACING[0] || s > VISION.SPACING[1]) continue;
      const cand = match(blobs, G, F, s, r0, loose, others);
      if (!cand) continue;
      const id = cand.pips.map(p => p.id).sort((x, y) => x - y).join(',');
      const old = best.get(id);
      if (!old || old.q < cand.q) best.set(id, cand);
    }
    return Array.from(best.values());
  }

  function match(blobs, G, F0, s, r0, loose, others) {
    const SNAP = loose ? VISION.TAP_SNAP_TOL : VISION.SNAP_TOL, RESID = loose ? VISION.TAP_MAX_RESIDUAL : VISION.MAX_RESIDUAL;
    const collect = (F, tol) => {
      const m = [], seen = new Set();
      for (const p of blobs) {
        const [u, v] = toFace(F, p.x, p.y);
        if (Math.abs(u) > VISION.SQUARE || Math.abs(v) > VISION.SQUARE) continue;
        if (p.r < 0.5 * r0) continue;                       // 小さなゴミは無視
        if (p.r < VISION.GROUP_SIZE[0] * r0 || p.r > VISION.GROUP_SIZE[1] * r0) return null; // 大きさ違いが混ざる面は不採用
        const gu = Math.round(u), gv = Math.round(v), k = gu * 3 + gv;
        if (Math.abs(gu) > 1 || Math.abs(gv) > 1 || Math.hypot(u - gu, v - gv) > tol || seen.has(k)) return null;
        seen.add(k); m.push({ u: gu, v: gv, x: p.x, y: p.y, p });
      }
      return m;
    };
    let m = collect(F0, SNAP);
    if (!m) return null;
    const value = PATTERNS[key(m.map(t => [t.u, t.v]))];
    if (!value) return null;
    let F = F0;
    if (value >= 4) {
      F = fitAffine(m); if (!F) return null;
      const again = collect(F, loose ? 0.4 : 0.3);
      if (!again || again.length !== m.length) return null;
      // 格子は正方形のはず。目の形から分かる傾きと食い違うものは不採用
      if (shapeDiff(frameCov(F), meanCov(m.map(t => t.p))) > 1.5) return null;
    }
    let e = 0;
    for (const t of m) { const [u, v] = toFace(F, t.x, t.y); e += (u - t.u) ** 2 + (v - t.v) ** 2; }
    const resid = Math.sqrt(e / m.length);
    if (resid > RESID) return null;
    const pips = m.map(t => t.p), K = meanCov(pips);
    for (const p of pips) if (shapeDiff(p.C, K) > 1.5) return null;
    const own = new Set(m.map(t => t.p));
    const skip = others && others.length ? (x, y) => others.some(p => !own.has(p) && Math.hypot(p.x - x, p.y - y) < 1.7 * p.r) : null;
    const local = !!others;                                  // 3個に分け直すときだけ：影の境目にかかった面も認める
    if (darkMass(G, F, m, s, r0, null, skip, local) > 0.35) return null;
    const noise = faceNoise(G, F, m, s, skip, local);
    if (noise > (loose ? VISION.TAP_NOISE : 0.22)) return null;
    const rs = pips.map(p => p.r), spread = Math.max(...rs) / Math.min(...rs) - 1;
    const reds = pips.filter(p => p.red).length;
    if (reds && reds !== pips.length) return null;          // 黒と赤が混ざる面はない
    let q = 1 - 1.2 * Math.max(0, resid - (loose ? 0.07 : 0)) - 1.5 * Math.max(0, noise - (loose ? 0.08 : 0)) - 0.35 * spread;
    q -= 0.18 * Math.abs(Math.log(s / 2.95)) / Math.log(1.3); // 普通のサイコロの間隔に近いほど良い
    if (reds && value !== 4) q *= 0.6;                      // 赤いのはふつう1（と4）だけ
    if (q < 0.25) return null;
    const r = median(rs);
    return makeFace(value, pips, F, q, K, r, s);
  }

  function makeFace(value, pips, F, q, K, r, s) {
    const ax = axes(value >= 4 ? frameCov(F) : K);
    return { value, pips, F, q, K: value >= 4 ? frameCov(F) : K, r, s, aspect: ax.minor / ax.major, light: median(pips.map(p => p.ringV)),
      center: F.o.slice(), unit: Math.sqrt(Math.abs(F.e1[0] * F.e2[1] - F.e1[1] * F.e2[0])) };
  }

  /* ---------- 1の目 ---------- */

  function edgeEvidence(G, b, far) { // 中心から外へ進んだとき、面のふち（明るさの段差）に当たる方向の割合
    const l11 = Math.sqrt(4 * b.C[0]), l21 = 4 * b.C[1] / l11, l22 = Math.sqrt(Math.max(1e-6, 4 * b.C[2] - l21 * l21));
    let hit = 0;
    for (let a = 0; a < 24; a++) {
      const c = Math.cos(a * Math.PI / 12), s = Math.sin(a * Math.PI / 12);
      let prev = b.ringV;
      for (let k = 1.7; k <= far; k += 0.15) {
        const x = Math.round(b.x + l11 * c * k), y = Math.round(b.y + (l21 * c + l22 * s) * k);
        if (x < 0 || y < 0 || x >= G.w || y >= G.h) break;
        const t = G.v[y * G.w + x];
        if (Math.abs(t - b.ringV) > Math.max(16, 0.09 * b.ringV) && Math.abs(prev - b.ringV) > Math.max(10, 0.06 * b.ringV)) { hit++; break; }
        prev = t;
      }
    }
    return hit / 24;
  }

  function oneCandidates(blobs, G, ref, pats) {
    const out = [], red4 = new Set();
    for (const c of pats) if (c.value === 4 && c.pips[0].red) c.pips.forEach(p => red4.add(p));
    for (const b of blobs) {
      const big = b.red && !red4.has(b) && (!ref || b.r > 0.8 * ref.r);
      if (ref && b.red && b.r > VISION.RED_ONE_MAX * ref.r) continue;
      // 1は、ほかのサイコロと地の明るさが近いときだけ。黒い1は、ほかの目と組になり得るなら採用しない
      if (ref && (b.ringV < (b.red ? 0.35 : 0.6) * ref.ringV || (!b.red && b.ringV > 1.7 * ref.ringV))) continue;
      if (!b.red && pats.some(c => c.q > 0.5 && c.pips.includes(b))) continue;
      // 黒い1点のすぐ近く（1個分の範囲）に、どの面にも入らない同じような目があれば、読めなかった面の一部かもしれない
      if (!b.red && blobs.some(p => p !== b && p.r > 0.7 * b.r && p.r < 1.4 * b.r && shapeDiff(p.C, b.C) < 1.3 &&
        Math.hypot(p.x - b.x, p.y - b.y) < 9.5 * b.r && !pats.some(c => c.q > 0.5 && c.pips.includes(p)))) continue;
      if (ref && !b.red && (b.r < VISION.GLOBAL_SIZE[0] * ref.r || b.r > VISION.GLOBAL_SIZE[1] * ref.r)) continue;
      const half = big ? 2.9 : 5.3;                         // 面の半分 ÷ 目の半径
      if (blobs.some(p => p !== b && p.r > 0.5 * b.r * (big ? 0.6 : 1) &&
        0.5 * Math.sqrt(Math.max(0, quad(b, p))) < half * 0.82)) continue;
      const ev = edgeEvidence(G, b, half * 1.35);
      let q;
      if (b.red) q = (big ? 0.7 : 0.5) + 0.25 * ev;
      else { if (ev < 0.8) continue; q = 0.5 * ev; } // 日本のサイコロの1は赤。黒い1点は、面のふちがほぼ全周に見えるときだけ
      if (b.fill < 0.9) q *= 0.8;
      const l11 = Math.sqrt(4 * b.C[0]), l21 = 4 * b.C[1] / l11, l22 = Math.sqrt(Math.max(1e-6, 4 * b.C[2] - l21 * l21));
      const g = half / VISION.HALF;
      const F = { o: [b.x, b.y], e1: [l11 * g, l21 * g], e2: [0, l22 * g] };
      out.push(makeFace(1, [b], F, q, b.C.map(c => c / (b.r * b.r)), b.r, g));
    }
    return out;
  }
  function quad(b, p) { // b の楕円で測った距離の2乗
    const dx = p.x - b.x, dy = p.y - b.y, D = det(b.C);
    return (b.C[2] * dx * dx - 2 * b.C[1] * dx * dy + b.C[0] * dy * dy) / D;
  }

  /* ---------- 3) 面の組み合わせを選ぶ ---------- */

  function overlap(A, B) {
    if (A.pips.some(p => B.pips.includes(p))) return true;
    if (Math.hypot(A.center[0] - B.center[0], A.center[1] - B.center[1]) > 6 * Math.max(A.unit, B.unit)) return false;
    const inside = (P, Q) => {
      for (let u = -1.25; u <= 1.25; u += 0.25) for (let v = -1.25; v <= 1.25; v += 0.25) {
        if (P.value === 1 && Math.hypot(u, v) > 1.25) continue; // 1は向きが分からないので円で見る
        const [x, y] = toImg(P.F, u, v), [a, b] = toFace(Q.F, x, y);
        if (Q.value === 1 ? Math.hypot(a, b) < 1.25 : Math.abs(a) < 1.25 && Math.abs(b) < 1.25) return true;
      }
      return false;
    };
    return inside(A, B) || inside(B, A);
  }
  const worth = c => c.value * c.q;

  function choose(cands) {
    cands = cands.slice().sort((a, b) => worth(b) - worth(a)).slice(0, 26);
    const n = cands.length, clash = cands.map(a => cands.map(b => a !== b && overlap(a, b)));
    const rest = new Array(n + 1).fill(0);
    for (let i = n - 1; i >= 0; i--) rest[i] = rest[i + 1] + worth(cands[i]);
    let bestV = -1, best = [], steps = 0;
    (function dfs(i, cur, val) {
      if (val > bestV) { bestV = val; best = cur.slice(); }
      if (i >= n || val + rest[i] <= bestV || ++steps > 20000) return;
      if (!cur.some(k => clash[k][i])) { cur.push(i); dfs(i + 1, cur, val + worth(cands[i])); cur.pop(); }
      dfs(i + 1, cur, val);
    })(0, [], 0);
    return best.map(i => cands[i]);
  }

  /* ---------- 4) 側面・余りの仕分け ---------- */

  // 面 f を上面とするサイコロの「側面が写る範囲」に点があるか。
  // 面のつぶれ方から撮影角度が分かるので、上面の四角を画面の下方向へ平行移動した範囲になる。
  function inSideArea(f, x, y, outsideOnly) { // outsideOnly: 面そのものの中（格子1.95以内）は側面に含めない
    if (outsideOnly) { const [u0, v0] = toFace(f.F, x, y); if (Math.max(Math.abs(u0), Math.abs(v0)) < 1.95) return false; }
    const m = (f.K[0] + f.K[2]) / 2, d = Math.sqrt(Math.max(0, m * m - det(f.K)));
    const lMin = Math.max(1e-9, m - d), lMax = m + d, cosEl = Math.sqrt(Math.max(0, 1 - lMin / lMax));
    let dx = f.K[1], dy = lMin - f.K[0];                    // つぶれている方向
    if (Math.abs(dx) + Math.abs(dy) < 1e-9) { dx = 0; dy = 1; }
    const l = Math.hypot(dx, dy); dx /= l; dy /= l;
    if (dy < 0) { dx = -dx; dy = -dy; }
    const H = 2 * VISION.HALF * f.unit / Math.sqrt(Math.sqrt(lMin / lMax)) * cosEl * 1.1;
    for (let k = 1; k <= 12; k++) {
      const [u, v] = toFace(f.F, x - dx * H * k / 12, y - dy * H * k / 12);
      if (Math.abs(u) < 2.05 && Math.abs(v) < 2.05) return true;
    }
    return false;
  }

  function dropSides(faces) {
    // ほかの面の側面エリアにあり、形も違う面は側面
    let keep = faces.filter(f => !faces.some(t => t !== f && shapeDiff(t.K, f.K) > 1.14 && f.aspect < t.aspect * 1.12 && inSideArea(t, f.center[0], f.center[1])));
    const sorted = keep.slice().sort((a, b) => b.aspect - a.aspect); keep = [];
    for (const f of sorted) {
      if (keep.some(k => Math.hypot(k.center[0] - f.center[0], k.center[1] - f.center[1]) < 4.3 * Math.max(k.unit, f.unit) && shapeDiff(k.K, f.K) > 1.25)) continue;
      keep.push(f);
    }
    if (keep.length < 2) return keep;
    const lead = keep.slice().sort((a, b) => worth(b) * b.aspect - worth(a) * a.aspect)[0];
    return keep.filter(f => f === lead || shapeDiff(f.K, lead.K) < (Math.min(f.r, lead.r) < 5 ? 1.45 : VISION.SIDE_SHAPE));
  }

  /* ---------- タップによる場所ヒント ---------- */
  // タップ位置のまわりの目の大きさから、サイコロ1個ぶんの範囲（R）を見積もる
  function hintScope(blobs, h) {
    const near = blobs.slice().sort((a, b) => Math.hypot(a.x - h.x, a.y - h.y) - Math.hypot(b.x - h.x, b.y - h.y)).slice(0, 3);
    const r = near.length ? Math.max(...near.map(p => (p.red ? p.r / 1.9 : p.r))) : 0;
    return { x: h.x, y: h.y, r, R: 11 * r };
  }
  function containsHint(f, h) {
    const [u, v] = toFace(f.F, h.x, h.y);
    return f.value === 1 ? Math.hypot(u, v) <= VISION.HALF : Math.abs(u) <= VISION.HALF && Math.abs(v) <= VISION.HALF;
  }
  // タップ1つにつき、そのタップを含み、ほかのタップを含まない面を1つ選ぶ（面どうしは重ならない。タップは3つまで）
  function chooseWithHints(cands, H) {
    const E = H.map((h, i) => cands.filter(f => containsHint(f, h) && !H.some((o, j) => j !== i && containsHint(f, o)))
      .sort((a, b) => worth(b) - worth(a)).slice(0, 10));
    const combos = [];
    (function rec(i, cur) {
      if (i === H.length) { if (cur.some(Boolean)) combos.push(cur.slice()); return; }
      for (const f of E[i].concat([null])) {
        if (f && cur.some(g => g && overlap(g, f))) continue;
        cur.push(f); rec(i + 1, cur); cur.pop();
      }
    })(0, []);
    if (!combos.length) return H.map(() => null);
    const total = c => c.reduce((s, f) => s + (f ? worth(f) : 0), 0);
    combos.sort((x, y) => total(y) - total(x));
    const best = combos[0];
    // ほぼ同じくらい良い別の読み方がある場所は決めない（「？」）
    return best.map((f, i) => (f && combos.some(c => c !== best && total(c) >= 0.9 * total(best) && (!c[i] || c[i].value !== f.value)) ? null : f));
  }

  function analyze(img, opts) {
    const found = findPips(img), G = found.G, all = found.blobs;
    const N = (opts && opts.count) || VISION.DICE;
    const H = ((opts && opts.hints) || []).slice(-N).map(h => hintScope(all, h));
    // タップが2つあるときは、その周辺の目だけを使う（範囲外の目は無視）
    const blobs = H.length >= 2 ? all.filter(p => H.some(h => Math.hypot(p.x - h.x, p.y - h.y) < h.R)) : all;
    const pats = patternCandidates(blobs, G, H.length > 0);
    // 全体の大きさの基準：よく合ったパターンの目の大きさ
    let ref = null;
    const base = pats.filter(c => !c.pips[0].red || c.value === 4); // 赤い1が2個並ぶと「2」に見えるので基準にしない
    if (base.length) {
      const top = base.reduce((a, b) => (worth(b) * b.aspect > worth(a) * a.aspect ? b : a));
      ref = { r: top.r, ringV: median(top.pips.map(p => p.ringV)) };
    }
    const inRange = f => !ref || (f.r >= VISION.GLOBAL_SIZE[0] * ref.r && f.r <= VISION.GLOBAL_SIZE[1] * ref.r);
    const cands = pats.filter(inRange).concat(oneCandidates(blobs, G, ref, pats));
    // 上面らしい面の側面エリアにある、明らかにつぶれた面は先に外す（側面が上面に競り勝たないように）
    // 真横に近い角度では形で区別できないので、明るさも使う（側面は上面より暗く写る）
    // ただし、どちらもほぼ丸く（上から）写っていて形も同じなら、暗い方は側面ではなく影の中の上面（上から撮ると、上面が丸く写るほど側面は細くつぶれる）
    const sameTop = (t, f) => f.aspect > 0.78 && t.aspect > 0.78 && shapeDiff(t.K, f.K) < 1.15;
    const tops = cands.filter(f => !cands.some(t => t !== f && t.q > 0.5 && inSideArea(t, f.center[0], f.center[1]) &&
      ((t.aspect > 1.25 * f.aspect && shapeDiff(t.K, f.K) > 1.25) || (t.light > 1.18 * f.light && t.center[1] < f.center[1] && !sameTop(t, f)))));
    let faces, lost = [];
    if (!H.length) faces = dropSides(choose(tops));
    else {
      const picked = chooseWithHints(tops, H);
      faces = picked.filter(Boolean);
      lost = H.filter((h, i) => !picked[i]);                 // タップしたのに決まらなかった場所
      if (H.length === 1) {                                  // タップ1つ：残りは今までどおり自動で
        const rest = tops.filter(f => !containsHint(f, H[0]) && !faces.some(t => overlap(t, f)));
        faces = faces.concat(dropSides(choose(rest)));
      }
    }

    // 格子の間隔 ÷ 目の半径 は、同じ種類のサイコロなら大きさによらず同じ。大きく食い違う面は、
    // 「6の一列を3と読む」「4の一辺を2と読む」などの取り違え（間隔が約0.7倍になる）の疑いがあるので決めない
    const spaced = faces.filter(f => f.value >= 2);
    const oddSpacing = spaced.length >= 2 && Math.max(...spaced.map(f => f.s)) / Math.min(...spaced.map(f => f.s)) > 1.2
      ? [spaced.reduce((a, b) => (Math.abs(Math.log(b.s / 2.95)) > Math.abs(Math.log(a.s / 2.95)) ? b : a))] : [];
    faces = faces.filter(f => !oddSpacing.includes(f));
    // 黒い1（外国製）は、ほかのサイコロが接していないときだけ。接していると、隠れて見えない目があるかもしれない
    const blackOne = f => f.value === 1 && !f.pips[0].red;
    const hidden = faces.filter(f => blackOne(f) && faces.some(t => t !== f &&
      dist({ x: t.center[0], y: t.center[1] }, f) < 1.35 * VISION.HALF * (f.unit + t.unit)));
    faces = faces.filter(f => !hidden.includes(f));
    // 画像のふちで切れている面：見えていない目があるかもしれないので決めない（「？」にして、安定昇格もしない）
    const cut = faces.filter(f => { const pad = VISION.EDGE_PAD * 2 * VISION.HALF * f.unit;
      return [[-1, -1], [1, -1], [1, 1], [-1, 1]].some(c => { const [x, y] = toImg(f.F, c[0] * VISION.HALF, c[1] * VISION.HALF); return x < -pad || y < -pad || x > img.width + pad || y > img.height + pad; }); });
    faces = faces.filter(f => !cut.includes(f));
    const used = new Set(); faces.forEach(f => f.pips.forEach(p => used.add(p)));
    const lead = faces.length ? faces.reduce((a, b) => (worth(b) > worth(a) ? b : a)) : null;
    // 余った目の大きさ・形・濃さの基準は、黒い目の面だけから取る。赤い1の目は大きさ（黒の約3倍）も形（くぼみの陰で
    // ゆがみやすい）も濃さ（Gチャンネルで黒ほど暗くない）も黒い目と違うので、基準にすると、もう1個の黒い目を
    // 「小さすぎる・側面・薄い」として捨ててしまい、「？」にもならずに消える（実機で報告された症状）
    const blackFaces = faces.filter(f => !redOne(f));
    const blackLead = blackFaces.length ? blackFaces.reduce((a, b) => (worth(b) > worth(a) ? b : a)) : null;
    const left = [], dim = [];
    for (const p of blobs) {
      if (used.has(p)) continue;
      if (!lead) { left.push(p); continue; }
      const nearAny = faces.reduce((a, b) => (dist(p, a) < dist(p, b) ? a : b));
      const isDim = p.ringV < 0.6 * nearAny.light;         // 地がずっと暗い：影の中の面かもしれない（まとまっていれば「？」）
      if (p.red) {                                          // 赤い丸：1の目の大きさなら残す（決まった赤い1と比べる）
        const ones = faces.filter(redOne), ref1 = ones.length ? median(ones.map(f => f.r)) : 0;
        if (blackLead && p.r < 0.7 * blackLead.r) continue;
        // 側面に見えている赤い1：上面とつぶれ方が違う（形の比較は大きさに関係しないので、黒い目の面とも比べてよい）
        if (shapeDiff(p.C, nearAny.K) > 1.35 || (p.aspect || 1) < 0.7 * nearAny.aspect) continue;
        if (ref1 && (p.r < 0.5 * ref1 || p.r > 1.6 * ref1)) continue;
        if (!isDim) left.push(p); continue;
      }
      if (redOne(nearAny)) {                                // いちばん近いのが赤い1の面：その側面だけは除く（大きさでは判断しない）
        const [u, v] = toFace(nearAny.F, p.x, p.y), m = Math.max(Math.abs(u), Math.abs(v));
        // 側面の目は上面と違う向きにつぶれて写る。形が上面と同じ丸なら、近くにある別のサイコロの目かもしれないので残す
        if (m < 3.2 && inSideArea(nearAny, p.x, p.y, true) && (shapeDiff(p.C, nearAny.K) > 1.3 || (blackLead && p.r < 0.86 * blackLead.r))) continue;
        // 大きさを使わずに側面を見分ける：側面は上面より暗く写り、上面の目とは違うつぶれ方をする（上面どうしは同じ傾きなので同じつぶれ方）
        if (m > 1.2 && m < 3.2 && (p.ringV < 0.85 * nearAny.light || (p.aspect || 1) < 0.7 * nearAny.aspect)) continue;
      }
      if (!blackFaces.length) { (isDim ? dim : left).push(p); continue; } // 黒い目の基準がない：大きさでは捨てない（「？」のグループ側で確かめる）
      const near = blackFaces.reduce((a, b) => (dist(p, a) < dist(p, b) ? a : b));
      if (p.r < 0.7 * near.r || p.r > 1.5 * near.r) continue;
      if (shapeDiff(p.C, near.K) > 1.35) continue;          // 側面
      if (isDim) { dim.push(p); continue; }
      const [u, v] = toFace(near.F, p.x, p.y), m = Math.max(Math.abs(u), Math.abs(v));
      if (m > 1.5 && m < 3.2 && p.r < 0.86 * near.r) continue;  // すぐ隣の、ひとまわり小さい目＝側面
      if (p.contrast < 0.75 * blackLead.pips[0].contrast) continue;
      left.push(p);
    }
    // タップ2つとも読めたときは、両方の面から離れた余り（側面の目など）は数えない
    if (H.length === 2 && !lost.length) {
      const side = p => faces.some(f => inSideArea(f, p.x, p.y) && !containsHint(f, p) && (shapeDiff(p.C, f.K) > 1.12 || p.ringV < 0.9 * f.light));
      for (let i = left.length - 1; i >= 0; i--) if (side(left[i])) left.splice(i, 1);
    }
    // 余った目が面のすぐそばにあれば、その面も確定しない
    const bad = new Set();
    for (const p of left) for (const f of faces) {
      const [u, v] = toFace(f.F, p.x, p.y);
      if (Math.abs(u) < 2.3 && Math.abs(v) < 2.3) bad.add(f);
    }
    faces = faces.filter(f => { if (bad.has(f)) { f.pips.forEach(p => left.push(p)); return false; } return true; });

    // 余りをまとめて「?」グループに
    const unknown = cluster(left).filter(g => {
      if (!lead) return g.length >= 2;
      // 2個とも読めているときの、どの面からも離れたぽつんと1点はゴミ（面のすぐ近くの1点は、読み違いの疑いがあるので残す）
      if (g.length === 1 && faces.length >= N && faces.every(f => { const [u, v] = toFace(f.F, g[0].x, g[0].y); return Math.max(Math.abs(u), Math.abs(v)) > 3.5; })) return false;
      const K = meanCov(g), side = t => shapeDiff(t.K, K) > 1.12 && g.filter(p => inSideArea(t, p.x, p.y)).length >= 0.6 * g.length;
      return !faces.some(side);
    }).concat(cluster(dim).filter(g => g.length >= 2), hidden.map(f => f.pips), oddSpacing.map(f => f.pips), cut.map(f => f.pips));
    { // 同じ目が2つのグループに入らないように
      const seen = new Set();
      for (let i = 0; i < unknown.length; i++) { unknown[i] = unknown[i].filter(p => !seen.has(p) && seen.add(p)); }
      for (let i = unknown.length - 1; i >= 0; i--) if (!unknown[i].length) unknown.splice(i, 1);
    }
    // タップしたのに読めなかった場所は、必ず「？」にする
    for (const h of lost) {
      if (unknown.some(u => u.some(p => Math.hypot(p.x - h.x, p.y - h.y) < 0.55 * (h.R || 60)))) continue; // すでに「？」で囲んである
      const g = blobs.filter(p => Math.hypot(p.x - h.x, p.y - h.y) < 0.55 * (h.R || 60) && !faces.some(f => f.pips.includes(p)) && !unknown.some(u => u.includes(p)));
      unknown.push(g.length ? g : [{ x: h.x, y: h.y, r: Math.max(12, h.r), empty: true }]);
    }
    // ---- サイコロは必ず N 個（チンチロは3個）という前提で、「？」の目を分け直す ----
    const edgeOf = g => { const pad = 6 * median(g.map(p => (p.red ? p.r / 2.6 : p.r))); // サイコロ半分ほど（目の半径の約6倍）以内にふちがあれば、切れた目があるかもしれない
      return g.some(p => p.x - pad < 0 || p.y - pad < 0 || p.x + pad > img.width || p.y + pad > img.height) || cut.some(f => f.pips.includes(g[0])); };
    let split = [];
    if (N && unknown.length && faces.length < N && !lost.length) {
      const inner = unknown.filter(g => !g.some(p => p.empty) && !edgeOf(g)), pool = [].concat(...inner);
      if (inner.length === unknown.length && pool.length) {
        split = splitPool(pool, N - faces.length, faces, blobs, G);
        if (split) { faces = faces.concat(split); unknown.length = 0; } else split = [];
      }
    }
    // まだ「？」がある：緑と「？」を合わせても N 個に足りないなら、どれかの「？」に2個以上が入っている（か、1個がまるごと見えていない）。
    // 位置だけでは分けない（1個の中の目どうし＝2の目は半径の約8倍離れ、くっついた2個の目どうしの方が近いこともあるため）。
    // 目が2つ以上ある「？」は「まとまり」として安定昇格させない（くっついた2個を1個と数えない）
    const groups = unknown.map(g => ({ g, multi: false }));
    if (N && unknown.length && faces.length + unknown.length < N) groups.forEach(e => { if (e.g.length >= 2) e.multi = true; });
    const claimed = new Set(); faces.forEach(f => f.pips.forEach(p => claimed.add(p)));
    groups.forEach(e => e.g.forEach(p => claimed.add(p)));
    // 「？」のすぐそばに、そのグループの目と大きさも形（つぶれ方）も同じなのに数えなかった目がある：同じ面の目を取りこぼしている疑い
    // （大きく傾いた面の片側の列だけが「？」になる、など）。数が足りないかもしれないので安定昇格しない
    const partialOf = g => {
      const real = g.filter(p => !p.empty); if (!real.length) return false;
      const K = meanCov(real), r = median(real.map(p => p.r)), cx = real.reduce((a, p) => a + p.x, 0) / real.length, cy = real.reduce((a, p) => a + p.y, 0) / real.length;
      return all.some(p => !claimed.has(p) && !p.red && Math.hypot(p.x - cx, p.y - cy) < 7 * r && p.r > 0.8 * r && p.r < 1.25 * r && shapeDiff(p.C, K.map(c => c * p.r * p.r)) < 1.15);
    };
    // 乗り上げ・重なりの疑い（第7弾）：安定昇格（目の数だけ）では決めず、パターン一致が取れたときだけ緑にする
    //  - 大きな赤い丸が2つ以上：赤い1のサイコロは赤い目が1つだけなので、別々のサイコロの1が1つにまとまっている
    //  - 黒い目1つだけ：日本のサイコロの1は赤。黒い1点は、乗り上げられて目が1つだけ見えている面や、ゴミのことが多い
    //  - 面の傾き（目のつぶれ方）が、決まった面と大きく違う：大きく傾いた面・乗り上げた面
    //  - 決まった面のすぐ内側にかかっている：上に乗ったサイコロに一部が隠れた面
    const blackR = median(faces.filter(f => !redOne(f)).map(f => f.r)) || 0, leadK = faces.length ? faces.reduce((a, b) => (worth(b) * b.aspect > worth(a) * a.aspect ? b : a)).K : null;
    const stackedOf = g => {
      const real = g.filter(p => !p.empty); if (!real.length) return false;
      const bigRed = real.filter(p => p.red && (!blackR || p.r > 1.6 * blackR));
      if (bigRed.length >= 2) return true;
      if (real.length === 1 && !real[0].red) return true;
      if (leadK && real.length >= 2 && shapeDiff(meanCov(real), leadK) > 1.25) return true;
      return real.some(p => faces.some(f => { const [u, v] = toFace(f.F, p.x, p.y); return f.value === 1 ? Math.hypot(u, v) < 1.15 * VISION.HALF : Math.max(Math.abs(u), Math.abs(v)) < 1.15 * VISION.HALF; }));
    };
    return {
      width: img.width, height: img.height,
      dice: faces.map(f => ({
        value: f.value, score: f.q, spacing: f.s, center: f.center, size: 2 * VISION.HALF * f.unit, pips: f.pips, split: split.includes(f) || undefined,
        quad: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(c => toImg(f.F, c[0] * VISION.HALF, c[1] * VISION.HALF))
      })).sort((a, b) => a.value - b.value),
      unknown: groups.map(({ g, multi }) => {
        const pad = 2.5 * median(g.map(p => p.r));
        const x0 = Math.min(...g.map(p => p.x)) - pad, y0 = Math.min(...g.map(p => p.y)) - pad;
        // multi: 2個以上が入っているはずのまとまり / edge: 画像のふちで切れているかもしれない（どちらも安定昇格しない）
        return { pips: g.filter(p => !p.empty), box: [x0, y0, Math.max(...g.map(p => p.x)) + pad - x0, Math.max(...g.map(p => p.y)) + pad - y0],
          multi: multi || undefined, edge: edgeOf(g) || undefined, partial: partialOf(g) || undefined, stacked: stackedOf(g) || undefined };
      }),
      ignored: all.filter(p => !claimed.has(p)),
      hints: H.map(h => ({ x: h.x, y: h.y, R: h.R })),
      blobs: all
    };
  }
  function redOne(f) { return f.value === 1 && f.pips[0].red; }

  // 「？」の目（pool）を、ちょうど need 個の面に分ける。どの目もちょうど1つの面に入り（目の総数＝面の目の合計）、
  // どの面も6パターンのどれかに合う分け方だけを認める。ほかのサイコロの目は、その面の検査（暗いかたまり・地のムラ）では数えない。
  // 合う分け方が無い、または目の組み合わせが違う分け方が2つ以上ある（どちらとも読める）ときは null（「？」のまま）
  function splitPool(pool, need, faces, blobs, G) {
    if (pool.length < need || pool.length > 6 * need) return null;
    const blacks = pool.filter(p => !p.red), rb = blacks.length ? median(blacks.map(p => p.r)) : 0;
    const sRef = faces.filter(f => f.value >= 2).map(f => f.s);
    let cands = patternCandidates(pool, G, true, blobs).filter(c => c.pips.every(p => pool.includes(p)));
    // 赤い1：黒い目よりずっと大きい赤い丸（黒い目が無ければ赤い丸そのもの）
    for (const p of pool) if (p.red && (!rb || p.r > 1.6 * rb)) {
      const l11 = Math.sqrt(4 * p.C[0]), l21 = 4 * p.C[1] / l11, l22 = Math.sqrt(Math.max(1e-6, 4 * p.C[2] - l21 * l21)), g = 2.9 / VISION.HALF;
      cands.push(makeFace(1, [p], { o: [p.x, p.y], e1: [l11 * g, l21 * g], e2: [0, l22 * g] }, 0.7, p.C.map(c => c / (p.r * p.r)), p.r, g));
    }
    // すでに決まった面と重なるもの、格子の間隔が決まった面と大きく違うものは使わない
    const sMed = sRef.length ? median(sRef) : 0;
    cands = cands.filter(c => !faces.some(f => overlap(f, c)) && (c.value < 2 || !sMed || Math.max(c.s / sMed, sMed / c.s) < 1.2));
    cands.sort((a, b) => worth(b) - worth(a)); cands = cands.slice(0, 40);
    const sols = [];
    (function rec(start, cur, used) {
      if (sols.length > 50) return;
      if (cur.length === need) { if (used.size === pool.length) sols.push(cur.slice()); return; }
      for (let i = start; i < cands.length; i++) {
        const c = cands[i];
        if (c.pips.some(p => used.has(p)) || cur.some(f => overlap(f, c))) continue;
        c.pips.forEach(p => used.add(p)); cur.push(c);
        rec(i + 1, cur, used);
        cur.pop(); c.pips.forEach(p => used.delete(p));
      }
    })(0, [], new Set());
    if (!sols.length) return null;
    const vkey = s => s.map(f => f.value).sort().join();
    if (sols.some(s => vkey(s) !== vkey(sols[0]))) return null;     // 別の目の組み合わせとも読める
    return sols.reduce((a, b) => (b.reduce((x, f) => x + f.q, 0) > a.reduce((x, f) => x + f.q, 0) ? b : a));
  }

  function dist(p, f) { return Math.hypot(p.x - f.center[0], p.y - f.center[1]); }

  // 近い目をまとめる。赤い丸は黒い目と同じグループにしない（大きな赤1個＝1の種。大きな半径で黒い目を巻き込まない）
  function cluster(pips) {
    const groups = [], left = new Set(pips);
    while (left.size) {
      const g = [left.values().next().value]; left.delete(g[0]);
      for (let i = 0; i < g.length; i++) for (const p of Array.from(left)) {
        if (!!p.red !== !!g[i].red) continue;
        if (Math.hypot(p.x - g[i].x, p.y - g[i].y) < 7 * Math.max(p.r, g[i].r)) { g.push(p); left.delete(p); }
      }
      groups.push(g);
    }
    return groups;
  }

  /* ---------- 映像の切り抜き（object-fit: cover）と座標 ---------- */
  // 表示枠いっぱいに切り抜いたとき、映像のどの範囲が見えているか。
  // 解析も「見えている範囲」だけを使うので、解析座標→表示座標は単純な拡大だけで済む。
  function coverCrop(videoW, videoH, boxW, boxH) {
    const scale = Math.max(boxW / videoW, boxH / videoH), sw = boxW / scale, sh = boxH / scale;
    return { sx: (videoW - sw) / 2, sy: (videoH - sh) / 2, sw, sh };
  }

  /* ---------- 複数回の判定の多数決 ---------- */
  function readingKey(r) {
    return r.dice.map(d => d.value).sort().join(',') + '|' + r.unknown.length;
  }
  class Vote {
    constructor(size, need) { this.size = size; this.need = need; this.list = []; }
    reset() { this.list = []; }
    push(reading) { // 決まったら最新の該当結果を返す
      this.list.push({ key: readingKey(reading), reading });
      if (this.list.length > this.size) this.list.shift();
      const count = {};
      for (const e of this.list) count[e.key] = (count[e.key] || 0) + 1;
      let k = null;
      for (const c in count) if (count[c] >= this.need && (k === null || count[c] > count[k])) k = c;
      if (k === null) return null;
      for (let i = this.list.length - 1; i >= 0; i--) if (this.list[i].key === k) return { reading: this.list[i].reading, votes: count[k], total: this.list.length };
      return null;
    }
  }

  /* ---------- 安定昇格（フォールバック） ---------- */
  // オレンジ「？」のグループでも、目の数（1〜6）が HOLD ミリ秒変わらず、位置と大きさも大きく動いていなければ、
  // 目の数をそのまま目として緑に昇格させる。パターン照合で決まった目（即・緑）はそのまま。
  // 並びは確かめていないので、昇格した目には promoted: true を付け、画面で印を出して「合ってますか？」で人が確かめる。
  const PROMOTE = {
    HOLD: 500,          // 目の数が変わらない時間(ms)。判定が約0.3秒おきなので実際には「続けて3回同じ数」で昇格
    HOLD_SLACK: 20,     // 判定間隔のゆらぎ（解析時間の差で299msになる等）を許す幅(ms)
    MOVE_STEP: 2.0,     // 1回の判定あたりの中心の移動の上限（目の半径の何倍か）
    MOVE_TOTAL: 3.0,    // 見え始めからの中心の移動の上限（目の半径の何倍か）
    SIZE_CHANGE: 1.3,   // 目の大きさの変化の上限（倍）
    SIZE_SPREAD: 1.6,   // グループ内の目の大きさのばらつきの上限（倍）
    MERGED: [1.3, 0.7]  // 1つだけ「ほかの目の中央値より1.3倍以上大きい」か「つぶれ方が0.7倍以下」の目があれば、2つの目がくっついて見えている疑い＝数が合わないので昇格しない
  };
  class Stabilizer {
    constructor(opts) { this.o = Object.assign({}, PROMOTE, opts); this.tracks = []; }
    reset() { this.tracks = []; }
    apply(reading, now) {
      const o = this.o, next = [], promoted = [];
      for (const g of reading.unknown) {
        const n = g.pips.length;
        if (n < 1 || n > 6 || g.multi || g.edge || g.partial || g.stacked) continue; // 2個以上のまとまり・ふちで切れた・目を取りこぼしている・乗り上げ／重なりの疑いのものは昇格しない
        const rs = g.pips.map(p => p.r);
        if (Math.max(...rs) / Math.min(...rs) > o.SIZE_SPREAD) continue;
        if (n >= 2) {
          const mr = median(rs), asp = g.pips.map(p => p.aspect || 1), ma = median(asp);
          if (g.pips.some((p, i) => rs[i] > o.MERGED[0] * mr || asp[i] < o.MERGED[1] * ma)) continue;
        }
        const cx = g.pips.reduce((a, p) => a + p.x, 0) / n, cy = g.pips.reduce((a, p) => a + p.y, 0) / n, r = median(rs);
        let t = this.tracks.find(t => !t.taken && t.n === n &&
          Math.hypot(t.x - cx, t.y - cy) < o.MOVE_STEP * Math.max(r, t.r) &&
          Math.hypot(t.x0 - cx, t.y0 - cy) < o.MOVE_TOTAL * Math.max(r, t.r) &&
          Math.max(r / t.r, t.r / r) < o.SIZE_CHANGE);
        if (t) { t.taken = true; Object.assign(t, { x: cx, y: cy, r }); }
        else t = { n, x: cx, y: cy, x0: cx, y0: cy, r, since: now, taken: true };
        next.push(t);
        if (now - t.since >= o.HOLD - o.HOLD_SLACK) promoted.push({ g, cx, cy, r });
      }
      next.forEach(t => { t.taken = false; });
      this.tracks = next;
      if (!promoted.length) return reading;
      const out = Object.assign({}, reading);
      out.unknown = reading.unknown.filter(g => !promoted.some(p => p.g === g));
      out.dice = reading.dice.concat(promoted.map(({ g, cx, cy, r }) => ({
        value: g.pips.length, promoted: true, score: 0, pips: g.pips, center: [cx, cy], box: g.box, size: 0
      }))).sort((a, b) => a.value - b.value);
      return out;
    }
  }

  /* ---------- ションベン（第12弾：3個目がお椀の外に飛び出した） ---------- */
  // 3個の確定フローとは別の追加パス。「ちょうど2個がきれいに読めて、説明のつかない目が残っていない」読み取りだけを候補にし、
  // それが HOLD ミリ秒（通常の確定 0.5秒より長い 1.5秒）続いたら確定する。誤判定でペナルティにならないよう、曖昧なら候補にしない：
  //  - 「？」が1つでもある／2個のどちらかが安定昇格・目の数ボタン・分け直しで決めた目（並びを確かめていない）
  //  - 2個のすぐ近く（面の大きさの3倍以内）に、どの面にも入らない「目と同じくらいの点」がある
  //    （傾いて立てかかったサイコロの側面・乗り上げて隠れたサイコロの一部かもしれない。合成テストの誤候補はすべてこれだった）
  //  - 2個の見かけの大きさが大きく違う（上に乗ったサイコロはカメラに近く、大きく写る）
  const SHONBEN = {
    HOLD: 1500,         // 候補が続かないといけない時間(ms)
    HOLD_SLACK: 20,     // 判定間隔のゆらぎ
    NEAR: 3.0,          // 説明のつかない点を探す範囲（面の大きさの何倍か）
    PIP_LIKE: 0.55,     // 黒い目の半径のこれ倍以上の点は「目かもしれない」
    SIZE_RATIO: 1.3     // 2個の大きさの比の上限（1の面は大きさの見積もりが粗いので比べない）
  };
  function shonbenCandidate(r) {
    if (!r || r.dice.length !== 2 || r.unknown.length) return false;
    if (r.dice.some(d => d.promoted || d.manual || d.split || !d.size)) return false;
    const blacks = [].concat(...r.dice.map(d => d.pips)).filter(p => !p.red);
    const ref = blacks.length ? median(blacks.map(p => p.r)) : median(r.dice.map(d => d.pips[0].r)) / 2.6;
    const near = p => r.dice.some(d => Math.hypot(p.x - d.center[0], p.y - d.center[1]) < SHONBEN.NEAR * d.size);
    if ((r.ignored || []).some(p => p.r >= SHONBEN.PIP_LIKE * ref && near(p))) return false;
    const sized = r.dice.filter(d => d.value !== 1).map(d => d.size);
    if (sized.length === 2 && Math.max(...sized) / Math.min(...sized) > SHONBEN.SIZE_RATIO) return false;
    return true;
  }
  // 候補が同じ2つの目のまま HOLD ミリ秒続いたら { dice: [目, 目] } を返す。候補でない読み取りが1回でも来たら最初から
  class ShonbenWatch {
    constructor(opts) { this.o = Object.assign({}, SHONBEN, opts); this.reset(); }
    reset() { this.key = null; this.since = 0; }
    push(r, now) {
      if (!shonbenCandidate(r)) { this.reset(); return null; }
      const dice = r.dice.map(d => d.value).sort((a, b) => a - b), key = dice.join(',');
      if (key !== this.key) { this.key = key; this.since = now; }
      return now - this.since >= this.o.HOLD - this.o.HOLD_SLACK ? { dice } : null;
    }
  }

  root.DiceVision = { VISION, PROMOTE, SHONBEN, analyze, coverCrop, Vote, Stabilizer, readingKey, shonbenCandidate, ShonbenWatch };
})(typeof globalThis !== 'undefined' ? globalThis : this);
