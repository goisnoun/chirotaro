/*
 * cases.js — 合成画像テストの条件。乱数の種は固定（毎回同じ画像）。
 * 判定 : OK = 2個とも正しい / SAFE = 読めない・「?」・個数違いで攻撃ボタンが押せない / WRONG = 間違った目のまま押せてしまう
 */
(function (root) {
  'use strict';
  const PAIRS = []; for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) PAIRS.push([a, b]);
  const BGS = ['white', 'gray', 'black', 'green', 'wood'];

  // 2個の配置。gap: 面どうしのすき間（touch なら 0）
  function place(R, pair, o) {
    const h1 = o.half1 || 1, h2 = o.half2 || 1, th = R() * Math.PI * 2;
    let dice;
    if (o.touch === 'flush') { // 面と面がぴったり（少しずれる）
      const rot = R() * Math.PI * 2, d = h1 + h2 + 0.01, off = (R() - 0.5) * 1.2;
      const ux = Math.cos(rot), uy = Math.sin(rot);
      dice = [{ x: 0, y: 0, rot }, { x: ux * d - uy * off, y: uy * d + ux * off, rot }];
    } else if (o.touch === 'corner') { // 角が相手の面に当たる
      const rot = R() * Math.PI * 2, ang = (15 + R() * 60) * Math.PI / 180, ext = h2 * (Math.abs(Math.cos(ang)) + Math.abs(Math.sin(ang))) - 0.13 * h2;
      const d = h1 + ext + 0.01, off = (R() - 0.5) * 1.0, ux = Math.cos(rot), uy = Math.sin(rot);
      dice = [{ x: 0, y: 0, rot }, { x: ux * d - uy * off, y: uy * d + ux * off, rot: rot + ang }];
    } else {
      const d = (h1 + h2) * (1.5 + R() * 0.5);
      dice = [{ x: 0, y: 0, rot: R() * 6.28 }, { x: Math.cos(th) * d, y: Math.sin(th) * d, rot: R() * 6.28 }];
    }
    const cx = (dice[0].x + dice[1].x) / 2, cy = (dice[0].y + dice[1].y) / 2;
    dice.forEach((d, i) => { d.x -= cx; d.y -= cy; d.half = i ? h2 : h1; d.top = pair[i]; d.flip = (R() * 4) | 0; });
    return dice;
  }
  function group(name, n, make) { return { name, n, make }; }
  function std(name, reps, extra, layout) {
    return group(name, PAIRS.length * reps, i => {
      const pair = PAIRS[i % PAIRS.length], R = Synth.rng(1000 + i * 7919 + name.length * 31 + (root.SEED_OFFSET || 0) * 104729); for (let k = 0; k < 5; k++) R();
      const p = R() < 0.5 ? pair : [pair[1], pair[0]];
      const o = Object.assign({ seed: i * 13 + 5 + (root.SEED_OFFSET || 0) * 977, bg: BGS[i % BGS.length], az: R() * 360, el: 78 + R() * 10, dist: 13 + R() * 5 }, typeof extra === 'function' ? extra(R, i) : extra);
      return { opt: Object.assign(o, { dice: place(R, p, typeof layout === 'function' ? layout(R, i) : layout || {}) }), expect: pair };
    });
  }
  const GROUPS = [
    std('基本：離れた2個・ほぼ真上', 2, {}),
    std('くっついた2個：面と面', 3, {}, { touch: 'flush' }),
    std('くっついた2個：角と面', 2, {}, { touch: 'corner' }),
    std('斜め65度・離れた2個', 2, R => ({ el: 65 })),
    std('斜め55度・離れた2個', 2, R => ({ el: 55 })),
    std('斜め45度・離れた2個', 1, R => ({ el: 45 })),
    std('斜め65度・くっつき', 2, R => ({ el: 65 }), (R) => ({ touch: R() < 0.5 ? 'flush' : 'corner' })),
    std('斜め55度・くっつき', 2, R => ({ el: 55 }), (R) => ({ touch: R() < 0.5 ? 'flush' : 'corner' })),
    std('小さく写る（1辺 約55px）', 1, { dist: 33 }),
    std('かなり小さい（1辺 約36px）', 1, { dist: 50 }),
    std('大きく写る（くっつき）', 1, { dist: 8.5 }, { touch: 'flush' }),
    std('暗い・ノイズ多め', 1, { exposure: 0.4, noise: 9 }),
    std('電球色', 1, { tint: [1.05, 0.86, 0.62] }),
    std('ピンぼけ', 1, { blur: 8 }),
    std('手ぶれ 8px', 1, { motion: 8 }),
    std('強い影・横からの光・くっつき', 1, { amb: 0.35, light: [-0.8, 0.4, 0.8], soft: 0.02 }, { touch: 'flush' }),
    std('手の影が半分かかる', 1, { handShadow: { at: 0.3, k: 0.5 } }),
    std('目が小さめのサイコロ', 1, { pipR: 0.14, oneR: 0.3 }),
    std('目が大きめのサイコロ', 1, { pipR: 0.21, oneR: 0.4 }),
    std('4も赤いサイコロ・くっつき', 1, { redFour: true }, { touch: 'flush' }),
    std('1が黒い普通サイズ（外国製）', 1, { oneR: 0.18, oneRed: false }),
    std('机に黒い点のゴミ', 1, R => ({ spots: [[2.6, 2.4, 0.16], [-3, 1.5, 0.2], [2.8, -2.2, 0.12]] }))
  ];
  // タップ（場所ヒント）つき。同じ画像を「タップなし」「タップあり」で読み比べる
  // tap: 'both' 2個とも / 'first' 1個だけ / 'off' 机の上（的外れ） / 'same' 同じサイコロを2回
  const tapGroup = (name, reps, extra, layout, tap) => Object.assign(std('タップ：' + name, reps, extra, layout), { tap: tap || 'both' });
  const TOUCH = R => ({ touch: R() < 0.5 ? 'flush' : 'corner' });
  const TAP = [
    tapGroup('くっつき 面と面', 2, {}, { touch: 'flush' }),
    tapGroup('くっつき 角と面', 2, {}, { touch: 'corner' }),
    tapGroup('斜め55度くっつき', 2, { el: 55 }, TOUCH),
    tapGroup('斜め45度くっつき', 2, { el: 45 }, TOUCH),
    tapGroup('手の影＋くっつき', 2, { handShadow: { at: 0.3, k: 0.5 } }, TOUCH),
    tapGroup('目の位置が不ぞろい（±0.07）くっつき', 2, { pipJitter: 0.07 }, TOUCH),
    tapGroup('目の位置が不ぞろい（±0.10）くっつき', 2, { pipJitter: 0.10 }, TOUCH),
    tapGroup('目の位置が不ぞろい（±0.10）斜め60度くっつき', 2, { pipJitter: 0.10, el: 60 }, TOUCH),
    tapGroup('1個だけタップ（もう1個は自動）くっつき', 1, {}, TOUCH, 'first'),
    tapGroup('的外れ（机の上を2回タップ）くっつき', 1, {}, TOUCH, 'off'),
    tapGroup('同じサイコロを2回タップ くっつき', 1, {}, TOUCH, 'same'),
    tapGroup('静止画1280px 斜め55度くっつき', 1, { w: 1280, h: 960, el: 55 }, TOUCH)
  ];
  // 押せてはいけないケース
  const NEG = [
    group('サイコロ1個だけ', 12, i => ({ opt: { seed: i + 1, bg: BGS[i % 5], az: i * 37, el: 60 + i * 2, dist: 14, dice: [{ x: 0, y: 0, rot: i, half: 1, top: i % 6 + 1, flip: i }] }, expect: null })),
    group('サイコロ3個', 12, i => ({ opt: { seed: i + 1, bg: BGS[i % 5], az: i * 37, el: 75, dist: 20, dice: [0, 1, 2].map(k => ({ x: Math.cos(k * 2.1 + i) * 2.2, y: Math.sin(k * 2.1 + i) * 2.2, rot: i + k, half: 1, top: (i + k * 2) % 6 + 1, flip: k })) }, expect: null })),
    group('サイコロなし（木目・黒い点）', 5, i => ({ opt: { seed: i + 1, bg: BGS[i % 5], dist: 14, dice: [], spots: [[1, 1, 0.2], [-1.2, 0.3, 0.2], [0.2, -1.5, 0.2]] }, expect: null }))
  ];
  // 赤い大きな1＋黒い目（実機で「1を読むともう1個を読まない」と報告された組み合わせ）
  // 日本のサイコロの1は面の幅の約半分（黒い目の半径の約2.5〜3倍）。1の大きさ・距離・角度・背景を変える
  // 「不ぞろい」は黒い目の位置を ±0.13〜0.18 ずらして、パターン照合が決めきれない（実機の「目は見えているのに？」）状態にする
  function redGroup(name, pair, n, extra, layout) {
    return group('赤い1：' + name, n, i => {
      const R = Synth.rng(5000 + i * 7919 + name.length * 131 + (root.SEED_OFFSET || 0) * 104729); for (let k = 0; k < 5; k++) R();
      const p = R() < 0.5 ? pair : [pair[1], pair[0]];
      const o = Object.assign({ seed: i * 17 + 3 + (root.SEED_OFFSET || 0) * 977, bg: BGS[i % BGS.length], az: R() * 360, el: 66 + R() * 22,
        dist: 12 + R() * 8, oneR: 0.44 + R() * 0.12 }, typeof extra === 'function' ? extra(R) : extra || {});
      return { opt: Object.assign(o, { dice: place(R, p, typeof layout === 'function' ? layout(R) : layout || {}) }), expect: pair };
    });
  }
  const JIT = R => ({ pipJitter: 0.13 + R() * 0.05 });
  const TOUCH14 = R => ({ touch: R() < 0.5 ? 'flush' : 'corner' });
  const RED = [
    redGroup('1と5', [1, 5], 40),
    redGroup('1と6', [1, 6], 40),
    redGroup('1と2', [1, 2], 40),
    redGroup('くっついた1と4', [1, 4], 40, {}, TOUCH14),
    redGroup('1と5・目の位置が不ぞろい', [1, 5], 40, JIT),
    redGroup('1と6・目の位置が不ぞろい', [1, 6], 40, JIT),
    redGroup('1と2・目の位置が不ぞろい', [1, 2], 40, JIT),
    redGroup('くっついた1と4・目の位置が不ぞろい', [1, 4], 40, JIT, TOUCH14)
    // 第7弾：サイズ違いのサイコロを混ぜる遊び方は想定しないので、大小混在のグループ（2個の4つ・タップ1つ・赤い1の2つ）は廃止
  ];
  root.Cases = { GROUPS, NEG, TAP, RED };
})(typeof globalThis !== 'undefined' ? globalThis : this);
