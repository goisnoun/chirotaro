/*
 * synth.js — テスト用の合成画像を作る（角の丸いサイコロを3Dで描く簡易レンダラ）
 * 上面だけでなく側面の目・影・光のムラ・ぼけ・ノイズも入れる。
 */
(function (root) {
  'use strict';
  function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

  const GRID = {
    1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [-1, 1], [1, -1], [1, 1]],
    5: [[-1, -1], [-1, 1], [0, 0], [1, -1], [1, 1]], 6: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]]
  };
  const BG = {
    white: () => [214, 212, 208],
    gray: () => [128, 128, 130],
    black: () => [34, 34, 38],
    green: () => [30, 92, 56],
    red: () => [150, 40, 44],
    wood: (x, y, R) => { const t = Math.sin(y * 3.1 + Math.sin(x * 0.35) * 2.2) * 0.5 + Math.sin(y * 11 + x * 0.4) * 0.25; return [172 + 26 * t, 124 + 22 * t, 78 + 16 * t]; }
  };

  const BOWL = { white: [226, 224, 218], black: [44, 34, 32], red: [150, 34, 36] }; // お椀の内側の色

  // dice: [{x,y,half,rot,top,flip, tilt,tiltDir,z}]  ground z=0
  //   tilt: 傾き(rad)。上面が tiltDir（世界の向き, rad）の方へ傾く。z: 中心の高さ（省略時は辺で床に立つ高さ）
  // bowl: {R, floor, rim, color, outside}  お椀（球の内側。床は z=0 の平面、ふちの高さ rim）。壁は光をさえぎって影を落とす
  function render(o) {
    const R = rng(o.seed || 1), W = o.w || 720, H = o.h || 540, SS = o.ss || 2;
    const el = (o.el === undefined ? 80 : o.el) * Math.PI / 180, az = (o.az || 0) * Math.PI / 180, dist = o.dist || 16, f = (o.focal || 1.25) * W;
    const tgt = o.target || [0, 0, 0.7]; // カメラが向く点（手持ちでは、人はサイコロの方へ向ける）
    const eye = [tgt[0] + dist * Math.cos(el) * Math.sin(az), tgt[1] - dist * Math.cos(el) * Math.cos(az), tgt[2] + dist * Math.sin(el)];
    const norm = v => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const fw = norm([tgt[0] - eye[0], tgt[1] - eye[1], tgt[2] - eye[2]]);
    const right = norm([Math.cos(az), Math.sin(az), 0]), up = cross(right, fw);
    const light = norm(o.light || [-0.35, 0.3, 1]), amb = o.amb === undefined ? 0.62 : o.amb, dif = 1 - amb;
    const spacing = o.spacing || 0.52, pr = o.pipR || 0.18, oneR = o.oneR || 0.36, oneRed = o.oneRed !== false;
    const body = o.body || [236, 234, 228];
    const dice = o.dice.map(d => {
      const h = d.half || 1, c = Math.cos(d.rot || 0), s = Math.sin(d.rot || 0), t = d.top, tl = d.tilt || 0, td = d.tiltDir || 0;
      // 向き：まず回転(rot)、次に tiltDir の方へ tilt だけ倒す（ロドリゲスの回転）
      const k = [-Math.sin(td), Math.cos(td), 0], ct = Math.cos(tl), st = Math.sin(tl);
      const turn = v => { const kv = k[0] * v[0] + k[1] * v[1] + k[2] * v[2], kx = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
        return [0, 1, 2].map(i => v[i] * ct + kx[i] * st + k[i] * kv * (1 - ct)); };
      const ex = turn([c, s, 0]), ey = turn([-s, c, 0]), ez = turn([0, 0, 1]);
      const cz = d.z !== undefined ? d.z : h * (Math.abs(Math.cos(tl)) + Math.abs(Math.sin(tl)));
      const side = [1, 2, 3, 4, 5, 6].filter(v => v !== t && v !== 7 - t);
      const sx = side[(d.flip || 0) % 4], sy = side.find(v => v !== sx && v !== 7 - sx);
      // pipJitter: 目の位置の不ぞろい（実物の彫りのずれ・レンズのゆがみの代わり）。面の半分=1 に対する最大ずれ
      const jit = o.pipJitter ? Array.from({ length: 64 }, () => (R() * 2 - 1) * o.pipJitter) : null;
      return { x: d.x, y: d.y, z: cz, h, ex, ey, ez, rr: 0.16 * h, jit, faces: { zp: t, zm: 7 - t, xp: sx, xm: 7 - sx, yp: sy, ym: 7 - sy } };
    });
    const local = (d, p) => { const X = p[0] - d.x, Y = p[1] - d.y, Z = p[2] - d.z;
      return [X * d.ex[0] + Y * d.ex[1] + Z * d.ex[2], X * d.ey[0] + Y * d.ey[1] + Z * d.ey[2], X * d.ez[0] + Y * d.ez[1] + Z * d.ez[2]]; };
    const sdf = (d, p) => {
      const [lx, ly, lz] = local(d, p), k = d.h - d.rr;
      const qx = Math.abs(lx) - k, qy = Math.abs(ly) - k, qz = Math.abs(lz) - k;
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - d.rr;
    };
    function trace(d, ro, rd, maxT) {
      const cx = d.x - ro[0], cy = d.y - ro[1], cz = d.z - ro[2], b = cx * rd[0] + cy * rd[1] + cz * rd[2], rad = d.h * 1.75;
      const q = cx * cx + cy * cy + cz * cz - b * b;
      if (q > rad * rad) return -1;
      let t = Math.max(0.001, b - rad); const end = Math.min(maxT, b + rad);
      for (let i = 0; i < 48 && t < end; i++) {
        const v = sdf(d, [ro[0] + rd[0] * t, ro[1] + rd[1] * t, ro[2] + rd[2] * t]);
        if (v < 0.004) return t;
        t += v;
      }
      return -1;
    }
    function surface(d, p) { // 色と法線
      const L0 = local(d, p), lx = L0[0] / d.h, ly = L0[1] / d.h, lz = L0[2] / d.h;
      const a = [Math.abs(lx), Math.abs(ly), Math.abs(lz)];
      let face, u, v;
      if (a[2] >= a[0] && a[2] >= a[1]) { face = lz > 0 ? d.faces.zp : d.faces.zm; u = lx; v = ly; }
      else if (a[0] >= a[1]) { face = lx > 0 ? d.faces.xp : d.faces.xm; u = ly; v = lz; }
      else { face = ly > 0 ? d.faces.yp : d.faces.ym; u = lx; v = lz; }
      let col = body;
      const isOne = face === 1, rad = isOne ? oneR : pr;
      for (let gi = 0; gi < GRID[face].length; gi++) { const g = GRID[face][gi], jx = d.jit ? d.jit[face * 8 + gi * 2] : 0, jy = d.jit ? d.jit[face * 8 + gi * 2 + 1] : 0;
        if (Math.hypot(u - g[0] * spacing - jx, v - g[1] * spacing - jy) < rad) col = isOne && oneRed ? [196, 30, 42] : (o.redFour && face === 4 ? [196, 30, 42] : [26, 26, 30]); }
      const e = 0.002, n = norm([0, 1, 2].map(k => { const q1 = p.slice(), q2 = p.slice(); q1[k] += e; q2[k] -= e; return sdf(d, q1) - sdf(d, q2); }));
      return { col, n };
    }
    const acc = new Float32Array(W * H * 3), bg = BG[o.bg || 'gray'], soft = o.soft || 0.06;
    // お椀：中心 (0,0,bc)・半径 bw.R の球の内側で、z=0 の床と z=rim のふちの間
    const bw = o.bowl ? Object.assign({ R: 10, floor: 6, color: 'white' }, o.bowl) : null;
    const bc = bw ? Math.sqrt(bw.R * bw.R - bw.floor * bw.floor) : 0, rim = bw ? (bw.rim !== undefined ? bw.rim : bc + 1) : 0;
    const bcol = bw ? (BOWL[bw.color] || bw.color) : null, bout = bw ? (bw.outside || [120, 60, 40]) : null;
    const sphere = (ro, rd) => { const oc = [ro[0], ro[1], ro[2] - bc], b = oc[0] * rd[0] + oc[1] * rd[1] + oc[2] * rd[2], cc = oc[0] ** 2 + oc[1] ** 2 + oc[2] ** 2 - bw.R * bw.R, D = b * b - cc;
      return D < 0 ? null : [-b - Math.sqrt(D), -b + Math.sqrt(D)]; };
    const at = (ro, rd, t) => [ro[0] + rd[0] * t, ro[1] + rd[1] * t, ro[2] + rd[2] * t];
    const inBowl = q => q[2] < rim && q[0] ** 2 + q[1] ** 2 + (q[2] - bc) ** 2 < bw.R * bw.R;
    function bowlHit(ro, rd) {
      const s = sphere(ro, rd), table = () => { if (rd[2] >= 0) return { col: [90, 90, 90], n: [0, 0, 1], p: null };
        const t = -ro[2] / rd[2], p = at(ro, rd, t); return { col: bg(p[0], p[1], R), n: [0, 0, 1], p }; };
      if (!s) return table();
      const p1 = at(ro, rd, s[0]);
      if (p1[2] < rim && p1[2] > 0) return { col: bout, n: [p1[0] / bw.R, p1[1] / bw.R, (p1[2] - bc) / bw.R], p: p1 }; // 外側の壁
      if (p1[2] <= 0) return table();
      // ふちの上から中へ入った：床（z=0）か、奥の壁の内側
      if (rd[2] < 0) { const t0 = -ro[2] / rd[2]; if (t0 > s[0] && t0 < s[1]) { const p = at(ro, rd, t0); return { col: bcol, n: [0, 0, 1], p }; } }
      const p2 = at(ro, rd, s[1]);
      if (p2[2] < rim) return { col: bcol, n: [-p2[0] / bw.R, -p2[1] / bw.R, -(p2[2] - bc) / bw.R], p: p2 };
      return table();
    }
    function wallBlocks(q, l) { // q から光の方向へ進んで、ふちより下で壁を抜けるなら影
      const s = sphere(q, l); if (!s) return false;
      const p2 = at(q, l, s[1]); return p2[2] < rim;
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < SS * SS; k++) {
        const px = x + ((k % SS) + 0.5) / SS - W / 2, py = y + (((k / SS) | 0) + 0.5) / SS - H / 2;
        const rd = norm([0, 1, 2].map(i => fw[i] * f + right[i] * px - up[i] * py));
        let T = 1e9, hit = null;
        for (const d of dice) { const t = trace(d, eye, rd, T); if (t > 0 && t < T) { T = t; hit = d; } }
        let col, n, p;
        if (hit) { p = [eye[0] + rd[0] * T, eye[1] + rd[1] * T, eye[2] + rd[2] * T]; const q = surface(hit, p); col = q.col; n = q.n; }
        else if (bw) { const q = bowlHit(eye, rd); col = q.col; n = q.n; p = q.p; }
        else { if (rd[2] >= 0) { col = [90, 90, 90]; n = [0, 0, 1]; p = null; } else { T = -eye[2] / rd[2]; p = [eye[0] + rd[0] * T, eye[1] + rd[1] * T, 0]; col = bg(p[0], p[1], R); n = [0, 0, 1];
          if (o.spots) for (const s of o.spots) if (Math.hypot(p[0] - s[0], p[1] - s[1]) < s[2]) col = [40, 36, 34]; } }
        let sh = 1;
        if (p && o.shadow !== false) {
          const l = norm([light[0] + (R() - 0.5) * 2 * soft, light[1] + (R() - 0.5) * 2 * soft, light[2]]);
          const q = [p[0] + n[0] * 0.02, p[1] + n[1] * 0.02, p[2] + n[2] * 0.02];
          for (const d of dice) if (trace(d, q, l, 50) > 0) { sh = 0; break; }
          if (sh && bw && inBowl(q) && wallBlocks(q, l)) sh = 0;
        }
        let L = amb + dif * Math.max(0, n[0] * light[0] + n[1] * light[1] + n[2] * light[2]) / light[2] * sh;
        if (p && o.handShadow && p[0] * 0.8 + p[1] * 0.5 > o.handShadow.at) L *= o.handShadow.k;
        r += col[0] * L; g += col[1] * L; b += col[2] * L;
      }
      const i = (y * W + x) * 3, gr = 1 + (o.gradient || 0) * (x / W - 0.5), K = gr * (o.exposure || 1) / (SS * SS), tint = o.tint || [1, 1, 1];
      acc[i] = r * K * tint[0]; acc[i + 1] = g * K * tint[1]; acc[i + 2] = b * K * tint[2];
    }
    if (o.blur) boxBlur(acc, W, H, o.blur);
    if (o.motion) { const src = acc.slice(); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) { let s = 0; for (let k = 0; k < o.motion; k++) s += src[(y * W + Math.min(W - 1, x + k)) * 3 + c]; acc[(y * W + x) * 3 + c] = s / o.motion; } }
    const data = new Uint8ClampedArray(W * H * 4), noise = o.noise === undefined ? 4 : o.noise;
    for (let i = 0; i < W * H; i++) {
      for (let c = 0; c < 3; c++) data[i * 4 + c] = acc[i * 3 + c] + (R() + R() + R() - 1.5) * 1.6 * noise;
      data[i * 4 + 3] = 255;
    }
    // 世界座標 → 画像座標（テストでタップ位置を作るため）
    const project = (x, y, z) => {
      const d = [x - eye[0], y - eye[1], z - eye[2]], k = f / (d[0] * fw[0] + d[1] * fw[1] + d[2] * fw[2]);
      return { x: (d[0] * right[0] + d[1] * right[1] + d[2] * right[2]) * k + W / 2 - 0.5, y: -(d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) * k + H / 2 - 0.5 };
    };
    // サイコロ i の上面の中心から (du, dv)（面の座標、half=1 で面のふち）だけずれた点の画像座標
    const topPoint = (i, du, dv) => { const d = dice[i], h = d.h; return project(d.x + d.ez[0] * h + (d.ex[0] * du + d.ey[0] * dv) * h, d.y + d.ez[1] * h + (d.ex[1] * du + d.ey[1] * dv) * h, d.z + d.ez[2] * h + (d.ex[2] * du + d.ey[2] * dv) * h); };
    return { data, width: W, height: H, project, topPoint };
  }
  function boxBlur(a, W, H, passes) {
    for (let k = 0; k < passes; k++) {
      const s = a.slice();
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) for (let c = 0; c < 3; c++) {
        const i = (y * W + x) * 3 + c;
        a[i] = (4 * s[i] + 2 * (s[i - 3] + s[i + 3] + s[i - W * 3] + s[i + W * 3]) + s[i - W * 3 - 3] + s[i - W * 3 + 3] + s[i + W * 3 - 3] + s[i + W * 3 + 3]) / 16;
      }
    }
  }
  root.Synth = { render, rng };
})(typeof globalThis !== 'undefined' ? globalThis : this);
