/*
 * rules.js — ゲームのルール（画面やカメラに関係しない計算だけ）
 *
 * サイコロは同じ大きさの3個（お椀で振る）。ダメージ ＝ 出目の合計 × 役倍率（チンチロ準拠）
 *   ピンゾロ（1・1・1）         一撃必殺（計算せず、相手の残りHPをすべて削って即勝利）
 *   ゾロ目（3つ同じ目）          ×3
 *   シゴロ（4・5・6）           ×2
 *   目あり（ペア＋残り1個）       ×1 ＋ 残りの目（＝「目」）の数だけ追加ダメージ
 *   役なし                     ×1
 *   ヒフミ（1・2・3）           ×0.5（切り上げ）
 */
(function (root) {
  'use strict';
  const MAX_HP = 100;      // 第26弾：50 → 100（6のゾロ目1回で終わらないように）
  const WINS_TO_WIN = 2;   // 第26弾：2本先取（先に相手のHPを2回なくした人の勝ち）
  const DICE = 3;
  const TITLE = 'チンチロモンスター'; // 公式タイトル（略称は公式表記に使わない）

  const SHIGORO_DAMAGE = 30, HIFUMI_DAMAGE = 6; // SHIGORO_DAMAGE はシゴロのふつうのダメージ（15×2）。第32弾から計算は×2で、この数は目安として残す
  // 役を決める。dice は3つの目
  function yaku(dice) {
    const s = dice.slice().sort((a, b) => a - b), [a, b, c] = s;
    if (a === 1 && b === 1 && c === 1) return { id: 'pinzoro', name: 'ピンゾロ', mult: null, instant: true }; // 一撃必殺（倍率なし）
    if (a === b && b === c) return { id: 'zorome', name: 'ゾロ目', mult: 3, face: a };
    // 第32弾：シゴロは「合計×2」（4＋5＋6＝15 → 30。役一覧の絵のとおり2ばい。出目越えの+3も付く → 33）。ヒフミは6ダメージ（fixed）。第34弾からヒフミにも出目越えのボーナスが付く（6＋ボーナス。自分の1回休みはそのまま）
    if (a === 4 && b === 5 && c === 6) return { id: 'shigoro', name: 'シゴロ', mult: 2 };
    if (a === 1 && b === 2 && c === 3) return { id: 'hifumi', name: 'ヒフミ', mult: null, fixed: HIFUMI_DAMAGE };
    // 目あり：（ペアの目1つ分 ＋ のこりの目）×2。pair はペアの目、me はのこりの目
    if (a === b || b === c) { const me = a === b ? c : a, pair = b; return { id: 'me', name: `目あり（${me}の目）`, mult: 2, me, pair }; }
    return { id: 'none', name: '役なし', mult: 1 };
  }

  // ダメージ計算。ピンゾロは通常の計算をしない「一撃必殺」（instant: true。相手の残りHPをすべて削る）
  function calcDamage(dice) {
    const sum = dice.reduce((x, y) => x + y, 0), y = yaku(dice);
    if (y.id === 'pinzoro') return { dice: dice.slice(), sum, yaku: y, mult: null, bonus: 0, damage: null, instant: true };
    const damage = y.fixed != null ? y.fixed : y.id === 'me' ? (y.pair + y.me) * y.mult : sum * y.mult;
    return { dice: dice.slice(), sum, yaku: y, mult: y.mult, bonus: 0, damage, instant: false };
  }
  // 攻撃を当てたあとの相手のHPと、実際に削った量（一撃必殺は残りHPすべて → 0）
  function applyDamage(hp, r) {
    const dealt = r.instant ? Math.max(0, hp) : (r.total != null ? r.total : r.damage); // 出目越え込み（resolveAttack の total）
    return { hp: r.instant ? 0 : hp - dealt, dealt, ko: r.instant || hp - dealt <= 0 };
  }

  /* ---------- 出目越え・天丼（相手が直前のターンに出した目 prev と比べる。第14弾で「あと出しボーナス」「暴走」から改名。内部名は atodashi / bousou のまま） ---------- */
  // ・出目越え：自分の「目の合計」が相手の前の合計を超えたら（同点は含まない）、通常のダメージのあとに +（ターン数×3）（第34弾からヒフミ・シゴロにも付く）
  // ・天丼：3つの目が相手の前の目と組み合わせとして完全に一致したら、通常のダメージを自分が受ける（+3は付かない）
  // ・prev が無い（先攻の最初のターン）ときはどちらも対象外。ピンゾロは一撃必殺のまま（どちらも関係なし）
  // 第33弾：出目越えのボーナスは「そのラウンドで何ターン目か × 3」（1ターン目 +3、2ターン目 +6、5ターン目 +15…）。
  // ターン数は実際に振った回数（1回休みで飛ばされたターンは数えない。ションベンは1ターンとして数える）。turnNo を渡さなければ 1（+3）
  const ATODASHI_BONUS = 3;
  const atodashiBonus = turnNo => ATODASHI_BONUS * (Number.isInteger(turnNo) && turnNo >= 1 ? turnNo : 1);
  const sumOf = d => d.reduce((x, y) => x + y, 0);
  const validPrev = (prev, n) => Array.isArray(prev) && prev.length === n && prev.every(v => Number.isInteger(v) && v >= 1 && v <= 6);
  const sameDice = (a, b) => a.length === b.length && a.slice().sort().join() === b.slice().sort().join();
  function resolveAttack(dice, prev, turnNo) {
    const r = calcDamage(dice), has = validPrev(prev, dice.length);
    const out = Object.assign(r, { prev: has ? prev.slice() : null, prevSum: has ? sumOf(prev) : null, atodashi: false, bousou: false, total: r.damage, turnNo: turnNo || 1, atodashiBonus: 0 });
    if (r.instant || !has) return out;
    out.bousou = sameDice(dice, prev);
    out.atodashi = !out.bousou && r.sum > out.prevSum; // 第34弾：ヒフミ（固定6）にも付く。比べるのは相手の直近の3つの目の合計（ステータスの「前の目」）
    if (out.atodashi) { out.atodashiBonus = atodashiBonus(turnNo); out.total = r.damage + out.atodashiBonus; }
    return out;
  }
  /* ---------- ションベン・ターンスキップ（第12弾） ---------- */
  // ションベン：3個目がお椀の外に飛び出した反則。読めた2個の目の合計をそのままダメージにする「役なし攻撃」（即敗北ではない）。
  // 出目越え・天丼はどちらも付かない（相手の前の目は3個なので比べない）。さらに、ションベンした人の次のターンは1回休み
  function resolveShonben(two) {
    const sum = sumOf(two);
    return { dice: two.slice(), sum, yaku: { id: 'none', name: '役なし', mult: 1 }, mult: 1, bonus: 0, damage: sum, instant: false,
      prev: null, prevSum: null, atodashi: false, bousou: false, total: sum, shonben: true };
  }
  // ターンスキップ（第14弾で変更）：シゴロは相手が（天丼のときは無し）、ヒフミ（スヤスーヤンの眠り）は自分が、ションベンも自分が、次のターンを1回休む。
  // skip は [ブルー, レッド] それぞれ null か理由（'shigoro' / 'sleep' / 'shonben'）。1人につき1回分まで（重ならない）
  // skipBy(r)：その攻撃で休む人 { who: 'foe' | 'self', why } か null
  function skipBy(r) {
    if (r.shonben) return { who: 'self', why: 'shonben' };
    if (r.instant) return null;
    if (r.yaku.id === 'shigoro') return r.bousou ? null : { who: 'foe', why: 'shigoro' };
    if (r.yaku.id === 'hifumi') return { who: 'self', why: 'sleep' };
    return null;
  }
  function addSkip(skip, p, why) { // 新しく休みが決まったら true（もう決まっていたら何もしない）
    if (skip[p]) return false;
    skip[p] = why; return true;
  }
  // 「次へ」で交代するとき：次の人に休みがあれば消化して、同じ人がもう一度。
  // 2人とも休みが残っていたら両方消化して、ふつうに交代（どちらも1回ずつ休んだのと同じ）。{ turn, skipped: [休んだ人…] }
  function passTurn(cur, skip) {
    const nxt = 1 - cur;
    if (!skip[nxt]) return { turn: nxt, skipped: [] };
    const out = [{ p: nxt, why: skip[nxt] }]; skip[nxt] = null;
    if (!skip[cur]) return { turn: cur, skipped: out };
    out.push({ p: cur, why: skip[cur] }); skip[cur] = null;
    return { turn: nxt, skipped: out };
  }
  const skipText = (p, why) => why === 'shonben' ? `${PLAYERS[p].short}はションベンで1回休み！` : why === 'shigoro' ? `${PLAYERS[p].short}はシゴロでしびれている…1回休み！` : `${PLAYERS[p].short}は眠っている…1回休み！`;
  // 攻撃演出の第2段に出すお知らせ（why ごと）
  const SKIP_NOTE = { shigoro: '⚡ 相手をしびれさせた！相手の次のターンはお休み', sleep: '💤 眠ってしまった…次の自分のターンはお休み', shonben: '💦 ションベンの罰：次の自分のターンはお休み' };
  const SKIP_ICON = { shigoro: '⚡', sleep: '💤', shonben: '💦' };

  // ターン中の表示：「レッドの前の合計：12　超えれば出目越え+6！」（前の目が無ければ空。turnNo はこれから振るのが何ターン目か）
  const atodashiText = (foeShort, prev, turnNo) => validPrev(prev, prev ? prev.length : 0) ? `${foeShort}の前の合計：${sumOf(prev)}　超えれば出目越え+${atodashiBonus(turnNo)}！` : '';

  // 計算の内訳（画面表示用）例: "ゾロ目！ 合計9 ×3 ＝ 27ダメージ"
  function formula(r) {
    if (r.shonben) return `ションベン！ 2個の合計${r.sum} ＝ ${r.damage}ダメージ`;
    if (r.instant) return 'ピンゾロ！ 一撃必殺！（HPをすべて削る）';
    const head = r.yaku.id === 'none' ? '役なし' : r.yaku.name + '！';
    if (r.yaku.fixed != null) return `${head} ${r.damage}ダメージ`;
    if (r.yaku.id === 'me') return `${head}（ペア${r.yaku.pair} ＋ のこり${r.yaku.me}）×2 ＝ ${r.damage}ダメージ`;
    if (r.yaku.id === 'none') return `${head} 合計${r.sum} ＝ ${r.damage}ダメージ`;
    return `${head} 合計${r.sum} ×${r.mult} ＝ ${r.damage}ダメージ`;
  }

  /* ---------- モンスター（確定版19体。この表だけ直せば名前・説明・図鑑が全部変わる） ----------
   * id：モンスターID（イラストのファイル名 assets/monsters/<id>_kids.png / <id>_adult.png に使う。半角英小文字）
   * key：役との対応（pinzoro / zorome2〜6 / shigoro / me1〜6 / hifumi / none1〜5。図鑑の登録にも使う）
   * 名前とロスターはキッズ／おとな共通。モードで切り替わるのは説明文（と将来のイラスト）だけ */
  const MONSTERS = [
    { no: 1, id: 'gochigod', key: 'pinzoro', yaku: 'ピンゾロ（1・1・1）', name: 'ごちゴッド', kids: 'いちいちかっこいい最高のモンスター', adult: '飲むと全部おごってくれるモンスター（気づくと勘定済み）' },
    { no: 2, id: 'niyaniyadon', key: 'zorome2', yaku: 'ゾロ目（2・2・2）', name: 'ニヤニヤドン', kids: '分身して2倍の攻撃をするモンスター', adult: '飲むと同じ話を2回するモンスター' },
    { no: 3, id: 'sansanbird', key: 'zorome3', yaku: 'ゾロ目（3・3・3）', name: 'サンサンバード', kids: '3つの太陽の炎で攻撃するモンスター', adult: '飲むと3軒目まで引っ張るモンスター' },
    { no: 4, id: 'danmarin', key: 'zorome4', yaku: 'ゾロ目（4・4・4）', name: 'ダンマリン', kids: '沈黙の海に引き込むモンスター', adult: '飲むと黙って空気を重くするモンスター' },
    { no: 5, id: 'bokogo', key: 'zorome5', yaku: 'ゾロ目（5・5・5）', name: 'ボーコーゴー', kids: '水をためこんで一気に噴射するモンスター', adult: '飲むと膀胱パンパンでトイレにゴーゴーするモンスター' },
    { no: 6, id: 'rokurock', key: 'zorome6', yaku: 'ゾロ目（6・6・6）', name: 'ロクロック', kids: '岩になって転がって攻撃するモンスター', adult: '飲むと「ろくな話」しかしなくなるモンスター' },
    { no: 7, id: 'jimander', key: 'shigoro', yaku: 'シゴロ（4・5・6）', name: 'ジマンダー', kids: '連続エネルギー波が得意なモンスター', adult: '自慢話が止まらないモンスター' },
    { no: 8, id: 'nanpanda', key: 'me1', yaku: '目あり（目1）', name: 'なんパンダ', kids: 'ゴロゴロ可愛くて一目ぼれさせるモンスター', adult: '飲むと口説きだすモンスター' },
    { no: 9, id: 'dajarex', key: 'me2', yaku: '目あり（目2）', name: 'ダジャレックス', kids: '2回攻撃する恐竜', adult: '飲むとオヤジギャグが止まらないモンスター' },
    { no: 10, id: 'mitsumetiger', key: 'me3', yaku: '目あり（目3）', name: 'ミツメタイガー', kids: '3つ目で未来が見えるモンスター', adult: '目線を逸らさず、ずっと見てくる。酔っているのか分かりづらい' },
    { no: 11, id: 'yoishoman', key: 'me4', yaku: '目あり（目4）', name: 'ヨイショマン', kids: '「よいしょ！」の怪力で持ち上げるモンスター', adult: '飲むとお世辞とヨイショが止まらないモンスター' },
    { no: 12, id: 'gomasurine', key: 'me5', yaku: '目あり（目5）', name: 'ゴマスリーヌ', kids: 'ゴマの香りで相手を眠らせるモンスター', adult: '飲むと上司へのゴマすりが全開になるモンスター' },
    { no: 13, id: 'betabeta', key: 'me6', yaku: '目あり（目6）', name: 'ベタベター', kids: 'アメーバ状のモンスターで近距離攻撃', adult: '飲むと距離感がバグるモンスター' },
    { no: 14, id: 'suyasuyan', key: 'hifumi', yaku: 'ヒフミ（1・2・3）', name: 'スヤスーヤン', kids: 'ただ眠ってしまって何もしないモンスター', adult: '寝てしまって時間もお金も無駄にするモンスター' },
    { no: 15, id: 'karaoken', key: 'none1', yaku: '役なし', name: 'カラオケン', kids: '歌の力で攻撃するモンスター', adult: '飲むとマイクを離さないモンスター' },
    { no: 16, id: 'timelizard', key: 'none2', yaku: '役なし', name: 'タイムリザード', kids: '時間を遡って攻撃するモンスター', adult: '飲むと反省会が始まるモンスター' },
    { no: 17, id: 'koedekka', key: 'none3', yaku: '役なし', name: 'コエデッカ', kids: '吠える声がとにかく大きいモンスター', adult: '飲むと声だけ大きくなるモンスター' },
    { no: 18, id: 'muchaburin', key: 'none4', yaku: '役なし', name: 'ムチャブリン', kids: '誰も予想できない無茶な技を出すモンスター', adult: '飲むと無茶ぶりが始まるモンスター' },
    { no: 19, id: 'kuraikurai', key: 'none5', yaku: '役なし', name: 'クライクライ', kids: '涙の力で攻撃するモンスター', adult: '飲むと泣き出すモンスター' }
  ];
  const byKey = {}; for (const m of MONSTERS) byKey[m.key] = m;
  // イラストの場所（無ければ画面側でプレースホルダを出す。画像を置けば自動で差し替わる）
  const ART_DIR = 'assets/monsters/';
  // 絵のセット（フォルダ・ファイル名・見せ方）。モードの絵を差し替えるときは、ここに足して MODE_SPEC の art を変えるだけ
  //  style：sticker＝背景つきの四角いシール絵を角丸カードで／cutout＝透明の切り抜き絵を枠と背景の上に／panel＝背景つきの正方形のコマ絵を
  //  黒枠のコマとして正方形のまま中央に（切り抜き・引き伸ばしなし）／''＝そのまま
  const ART_SETS = {
    // 第15弾：ジュニア画像（512×512 WebP・透明。ファイル名は届いたまま。番号は MONSTERS の no）
    // ver：絵を差し替えたら1つ増やす（パスに ?v= が付き、端末に古い絵が残らない）。v2＝03 サンサンバード差し替え（2026-12-14）
    junior: { dir: ART_DIR + 'junior/', style: 'cutout', ver: 2,
      file: m => `junior_${String(m.no).padStart(2, '0')}_${JUNIOR_NAMES[m.no - 1]}.webp`,
      // 第19弾：カットインで顔をアップにする位置（番号: [顔の中心x, 中心y, 顔の幅]。どれも絵の幅を1とした割合）。第20弾で全19体
      face: { 1: [.50, .33, .27], 2: [.50, .55, .42], 3: [.49, .47, .18], 4: [.50, .53, .55], 5: [.54, .47, .30], 6: [.51, .47, .45], 7: [.43, .34, .31],
        8: [.55, .35, .30], 9: [.46, .33, .25], 10: [.38, .39, .30], 11: [.50, .41, .17], 12: [.44, .31, .38], 13: [.47, .41, .40],
        14: [.36, .52, .36], 15: [.48, .30, .32], 16: [.50, .36, .22], 17: [.50, .50, .55], 18: [.44, .52, .30], 19: [.51, .42, .50] } },
    kinder: { dir: ART_DIR, style: 'sticker', file: m => `${m.id}_kids.png` }, // 予備：第13弾のシール絵（いまはどのモードでも使っていない。幼稚園モード用の候補）
    // おとな版：512×512 WebP・背景つきのコマ絵（透過なし）。ファイル名は届いたまま。番号は MONSTERS の no
    // ver2＝02 ニヤニヤドン・03 サンサンバード差し替え（2026-12-19。届いたのが JPEG なので、この2枚だけ 512×512 の .jpg）
    adult: { dir: ART_DIR + 'adult/', style: 'panel', ver: 2,
      file: m => `adult_${String(m.no).padStart(2, '0')}_${ADULT_NAMES[m.no - 1]}.${ADULT_JPG.includes(m.no) ? 'jpg' : 'webp'}`,
      face: { 1: [.68, .33, .20], 2: [.64, .45, .24], 3: [.42, .40, .17], 4: [.67, .50, .22], 5: [.63, .38, .20], 6: [.64, .40, .20], 7: [.61, .38, .16],
        8: [.62, .36, .22], 9: [.66, .30, .20], 10: [.65, .36, .25], 11: [.68, .53, .16], 12: [.36, .37, .18], 13: [.55, .30, .20],
        14: [.62, .62, .15], 15: [.69, .32, .18], 16: [.69, .46, .15], 17: [.68, .40, .25], 18: [.62, .38, .20], 19: [.55, .45, .22] } }
  };
  const JUNIOR_NAMES = ['gochigod', 'nyanyadon', 'sansanbird', 'danmarin', 'bokogo', 'rokurock', 'jimander', 'nanpanda', 'dajarex', 'mitsumetiger',
    'yoishoman', 'gomasurinu', 'betabeta', 'suyasuyan', 'karaoken', 'timelizard', 'koedekka', 'muchaburin', 'kuraikurai']; // ID と違うのは 2（niyaniyadon）と 12（gomasurine）
  const ADULT_NAMES = ['gochigod', 'niyanyadon', 'sansanbird', 'danmarin', 'bokogo', 'rokurock', 'jimanda', 'nanpanda', 'dajarex', 'mitsumetiger',
    'yoishoman', 'gomasurine', 'betabeta', 'suyasuyan', 'karaoken', 'timelizard', 'koedekka', 'muchaburin', 'kuraikurai']; // ID と違うのは 2（niyaniyadon）と 7（jimander）。12 は ID と同じ gomasurine
  const ADULT_JPG = [2, 3];
  const artSet = m => ART_SETS[MODE_SPEC[mode(m)].art];
  const artPath = (mon, m) => { const a = artSet(m); return a.dir + a.file(mon) + (a.ver ? '?v=' + a.ver : ''); }; // mon は MONSTERS の1体
  const artStyle = m => artSet(m).style;
  // カットインの顔アップの位置。表に無い絵は、上寄りの中央を大きめに
  const FACE_DEFAULT = [.5, .4, .4];
  const artFace = (mon, m) => { const f = (artSet(m).face || {})[mon.no] || FACE_DEFAULT; return { x: f[0], y: f[1], s: f[2] }; };

  /* ---------- プレイヤー（「あなた／相手」は使わない） ---------- */
  const PLAYERS = [
    { name: 'ブルーファースト', short: 'ブルー', sub: '青の先攻', icon: '🔵', color: 'blue' },
    { name: 'レッドセカンド', short: 'レッド', sub: '赤の後攻', icon: '🔴', color: 'red' }
  ];
  const SUMMON_WORD = 'チロモン'; // バナーと召喚ボタンの呼び名（2026-12-06 DESIGN.md で決定。タイトルは「チンチロモンスター」のまま）
  const bannerText = p => `${PLAYERS[p].short}よ！お椀のなかにサイコロ３つ入れて${SUMMON_WORD}召喚せよ！`;
  const readText = dice => `${dice.join('と')}を読み取った！`; // 確認：目だけ（役名・ダメージは攻撃演出まで出さない）

  // カットインの長さ（第20弾：すべての役で出す。ピンゾロ／ゾロ目／シゴロは長く、ほかは短く）
  const CUTIN_MS = { big: 1500, normal: 800 };
  // 演出の強さ：数字の大きさ（倍率が高いほど大きい。ゾロ目・ピンゾロは特大）、画面シェイク（ダメージに応じて小〜大）、カットインを出すか
  function effect(r, dealt) {
    const id = r.yaku.id;
    const size = r.instant || id === 'zorome' ? 'xl' : id === 'shigoro' ? 'l' : id === 'hifumi' ? 's' : 'm';
    const shake = r.instant || dealt >= 25 ? 'l' : dealt >= 12 ? 'm' : 's';
    const cutin = r.instant || id === 'zorome' || id === 'shigoro'; // 大きい役（長いカットイン）
    return { size, shake, cutin, ciMs: cutin ? CUTIN_MS.big : CUTIN_MS.normal };
  }
  // 召喚の文言（役ごと）。{name} にモンスター名が入る
  const SUMMON_TEXT = {
    pinzoro: { title: '一撃必殺！', text: '{name} あらわる！ HPをすべて削る！' },
    zorome: { title: 'ゾロ目！ ×3', text: '{name}召喚！' },
    shigoro: { title: 'シゴロ！ ×2', text: '{name}召喚！' },
    me: { title: '目あり', text: '{name}召喚！' },
    hifumi: { title: 'ヒフミ… 6ダメージ', text: '{name}が眠ってしまった…' },
    none: { title: '役なし', text: '{name}があらわれた…' }
  };
  /* ---------- モード ---------- */
  // 画面に出すモードはこの表の順（いまは キッズ／おとな の2つ）。幼稚園／ジュニア／おとな の3モードにするときは、ここに行を足すだけ
  //  text：MONSTERS のどの説明文を使うか（kids / adult）。art：ART_SETS のどの絵を使うか
  //  例）kinder: { label: '幼稚園', icon: '🧸', text: 'kids', art: 'kinder' }, junior: { label: 'ジュニア', icon: '🎒', text: 'kids', art: 'junior' }
  const MODE_SPEC = {
    kids: { label: 'キッズ', icon: '🧒', text: 'kids', art: 'junior' }, // 第15弾：キッズの絵はジュニア画像
    adult: { label: 'おとな', icon: '🍺', text: 'adult', art: 'adult' }
  };
  const MODES = Object.keys(MODE_SPEC), MODE_LABEL = Object.fromEntries(MODES.map(k => [k, MODE_SPEC[k].label]));
  const OLD_MODE = { junior: 'kids', kinder: 'kids' }; // 一時期（v19）の保存値はキッズとして読む
  const mode = m => (MODES.includes(m) ? m : OLD_MODE[m] || 'kids'); // 保存値が壊れていたらキッズ
  const modeText = (x, m) => x[MODE_SPEC[mode(m)].text];

  // 役に対応するモンスターと文言。rand: 0〜1 の乱数（役なしの1体を選ぶ。テストでは固定できる）
  function summon(y, rand) {
    let key = y.id;
    if (y.id === 'zorome') key = 'zorome' + y.face;
    else if (y.id === 'me') key = 'me' + y.me;
    else if (y.id === 'none') {
      const list = MONSTERS.filter(m => m.key.startsWith('none'));
      key = list[Math.min(list.length - 1, Math.floor((rand === undefined ? Math.random() : rand) * list.length))].key;
    }
    const m = byKey[key], t = SUMMON_TEXT[y.id];
    const title = y.id === 'me' ? `目あり（${y.me}の目）` : t.title;
    return { id: y.id, key, no: m.no, name: m.name, title, text: t.text.replace('{name}', m.name), monster: m };
  }
  // モンスターの説明文（今のモード）
  const describe = (key, m) => (byKey[key] ? modeText(byKey[key], m) : '');

  /* ---------- 図鑑（登録済みの key の配列で表す。保存は app.js が localStorage に） ---------- */
  // 「出会った（見た）」はモードに関係なく共通（どのモードで出しても同じ key を1つ登録するだけ。モードを切り替えても図鑑は変わらない）
  const clean = reg => MONSTERS.map(m => m.key).filter(k => (reg || []).includes(k)); // 知らない key・重複を落として図鑑順に
  function zukanRegister(reg, key) { // 初登場なら登録。{ reg: 新しい配列, isNew }
    const r = clean(reg);
    if (!byKey[key] || r.includes(key)) return { reg: r, isNew: false };
    return { reg: clean(r.concat([key])), isNew: true };
  }
  function zukanList(reg) { // 一覧：未登録は名前を「？？？」、役だけヒント
    const r = clean(reg);
    return MONSTERS.map(m => ({ no: m.no, key: m.key, yaku: m.yaku, registered: r.includes(m.key), name: r.includes(m.key) ? m.name : '？？？' }));
  }
  const zukanCount = reg => ({ have: clean(reg).length, total: MONSTERS.length });
  function zukanDetail(reg, key, m) { // 詳細：未登録は「まだ出会っていない」
    const x = byKey[key]; if (!x) return null;
    const ok = clean(reg).includes(key);
    return { no: x.no, key, yaku: x.yaku, registered: ok, mode: mode(m), name: ok ? x.name : '？？？',
      text: ok ? modeText(x, m) : `まだ出会っていない…　${x.yaku}を出すと出会えるかも` };
  }

  /* ---------- 先攻・後攻決めルーレット（お題を出すだけ。勝った方がブルーファースト＝先攻を担当する。第16弾：スタート後に全画面で回す） ---------- */
  const ROULETTE = [
    '名前の文字数が多い方', '名前の文字数が少ない方', '生まれ月の数字が大きい方', '生まれ月の数字が小さい方',
    '身長が高い方', '身長が低い方', '手のひらが大きい方', '手のひらが小さい方',
    '長髪の方', 'このスマホの左にいる方', 'このスマホの右にいる方', '指パッチンが上手い方',
    '昨日の寝た時間が早い方', '食いしん坊の方', 'よく遅刻する方', 'じゃんけんで勝った方' ];
  // rand は 0〜1。prev（いま出ているお題）を渡すと、引き直しで同じお題が続かない
  function pickRoulette(rand, prev) {
    const pool = ROULETTE.filter(t => t !== prev);
    const r = Math.min(Math.max(Number(rand) || 0, 0), 0.999999);
    return pool[Math.floor(r * pool.length)];
  }
  const rouletteText = t => `先攻は『${t}』`;

  /* ---------- おとなモードの解放（タイトル画面のコナミコマンド） ---------- */
  // スワイプ 上上下下左右左右 → タップ タップ。progress＝ここまで合っている数。間違えたら最初から（入れた1手が先頭と同じなら、そこから数え直す）
  const KONAMI = ['up', 'up', 'down', 'down', 'left', 'right', 'left', 'right', 'tap', 'tap'];
  function konamiStep(progress, input) {
    const hist = KONAMI.slice(0, Math.max(0, Math.min(progress | 0, KONAMI.length - 1))).concat([input]);
    for (let k = hist.length; k > 0; k--) { // 入れた列の後ろの部分のうち、コマンドの頭と一致する一番長いもの
      const tail = hist.slice(hist.length - k);
      if (tail.every((x, i) => x === KONAMI[i])) return { progress: k, done: k === KONAMI.length };
    }
    return { progress: 0, done: false };
  }
  // スワイプの向き：dx, dy（px）。短い動きはタップ、どちらとも言えない斜めは null（失敗として扱う）
  function swipeDir(dx, dy, min) {
    const ax = Math.abs(dx), ay = Math.abs(dy), m = min || 30;
    if (ax < 12 && ay < 12) return 'tap';
    if (Math.max(ax, ay) < m) return null;
    if (ay > ax * 1.4) return dy < 0 ? 'up' : 'down';
    if (ax > ay * 1.4) return dx < 0 ? 'left' : 'right';
    return null;
  }

  root.DiceRules = { MAX_HP, WINS_TO_WIN, DICE, TITLE, PLAYERS, SUMMON_WORD, bannerText, readText, effect, CUTIN_MS, artPath, artFace, ART_DIR, yaku, calcDamage, applyDamage, formula, MONSTERS, summon, describe, MODES, MODE_LABEL, MODE_SPEC, ART_SETS, mode, artStyle, zukanRegister, zukanList, zukanCount, zukanDetail, ROULETTE, pickRoulette, rouletteText, KONAMI, konamiStep, swipeDir, ATODASHI_BONUS, atodashiBonus, resolveAttack, atodashiText, resolveShonben, skipBy, addSkip, passTurn, skipText, SKIP_NOTE, SKIP_ICON, SHIGORO_DAMAGE, HIFUMI_DAMAGE };
})(typeof globalThis !== 'undefined' ? globalThis : this);
