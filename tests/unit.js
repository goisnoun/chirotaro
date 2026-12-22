// ルール・座標変換・多数決の単体テスト
// 使い方: /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc tests/unit.js
load('rules.js'); load('vision.js');
let fail = 0, n = 0;
function eq(name, got, want) { n++; const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { fail++; print('NG ' + name + ': ' + g + ' != ' + w); } }
const { calcDamage, formula, yaku } = DiceRules;
const Y = d => yaku(d).id, D = d => calcDamage(d).damage;
// ピンゾロは一撃必殺：ダメージ計算をせず、相手の残りHPをすべて削って即勝利
const { applyDamage } = DiceRules;
{
  const p = calcDamage([1, 1, 1]);
  eq('ピンゾロは一撃必殺（計算しない）', [Y([1, 1, 1]), p.instant, p.damage, p.mult], ['pinzoro', true, null, null]);
  eq('ピンゾロ：満タン50でも即0・勝利', applyDamage(50, p), { hp: 0, dealt: 50, ko: true });
  eq('ピンゾロ：残り7なら7削って0', applyDamage(7, p), { hp: 0, dealt: 7, ko: true });
  eq('ピンゾロの内訳は「一撃必殺」', formula(p), 'ピンゾロ！ 一撃必殺！（HPをすべて削る）');
  eq('ほかの役は一撃必殺ではない', [[2, 2, 2], [4, 5, 6], [1, 2, 3], [1, 3, 6], [6, 6, 1]].map(d => calcDamage(d).instant), [false, false, false, false, false]);
  eq('ふつうの攻撃は相手HPから引くだけ', applyDamage(50, calcDamage([4, 5, 6])), { hp: 20, dealt: 30, ko: false });
  eq('ふつうの攻撃でも0以下なら勝ち', applyDamage(10, calcDamage([6, 6, 6])).ko, true);
}
// 他の役のダメージ計算は従来どおり
eq('ゾロ目2（18）', D([2, 2, 2]), 18);
eq('ゾロ目', [Y([4, 4, 4]), D([4, 4, 4])], ['zorome', 36]);
eq('シゴロ（順不同）', [Y([6, 4, 5]), D([6, 4, 5])], ['shigoro', 30]);
eq('ヒフミ（固定6）', [Y([3, 1, 2]), D([3, 1, 2]), calcDamage([3, 1, 2]).mult], ['hifumi', 6, null]);
eq('シゴロは×2（第32弾：固定ではない）', [calcDamage([4, 5, 6]).mult, yaku([4, 5, 6]).fixed, calcDamage([4, 5, 6]).damage], [2, undefined, 30]);
eq('目あり：（ペア2＋のこり5）×2', [Y([2, 5, 2]), yaku([2, 5, 2]).me, yaku([2, 5, 2]).pair, D([2, 5, 2])], ['me', 5, 2, 14]);
eq('目あり：3・3・5 は（3＋5）×2＝16', D([3, 3, 5]), 16);
eq('目あり：ペアが大きい（6＋1）×2', [yaku([6, 6, 1]).me, D([6, 6, 1])], [1, 14]);
eq('役なし', [Y([1, 3, 6]), D([1, 3, 6])], ['none', 10]);
eq('1・1・2は目あり', Y([1, 2, 1]), 'me');
eq('4・5・5はシゴロではない', Y([4, 5, 5]), 'me');
eq('内訳 シゴロ', formula(calcDamage([4, 5, 6])), 'シゴロ！ 合計15 ×2 ＝ 30ダメージ');
eq('内訳 目あり', formula(calcDamage([2, 2, 5])), '目あり（5の目）！（ペア2 ＋ のこり5）×2 ＝ 14ダメージ');
eq('内訳 ヒフミ', formula(calcDamage([1, 2, 3])), 'ヒフミ！ 6ダメージ');
eq('内訳 役なし', formula(calcDamage([1, 3, 6])), '役なし 合計10 ＝ 10ダメージ');
// 役 → モンスター（確定版。対応表から引く）
const { summon, MONSTERS, describe, zukanRegister, zukanList, zukanCount, zukanDetail, mode } = DiceRules, S = (d, r) => summon(yaku(d), r);
eq('ピンゾロ→ごちゴッド（一撃必殺の文言）', [S([1, 1, 1]).name, S([1, 1, 1]).title, S([1, 1, 1]).text], ['ごちゴッド', '一撃必殺！', 'ごちゴッド あらわる！ HPをすべて削る！']);
eq('ゾロ目は目ごと', [2, 3, 4, 5, 6].map(v => S([v, v, v]).name), ['ニヤニヤドン', 'サンサンバード', 'ダンマリン', 'ボーコーゴー', 'ロクロック']);
eq('ゾロ目の文言', S([6, 6, 6]).text, 'ロクロック召喚！');
eq('シゴロ→ジマンダー', S([5, 4, 6]).text, 'ジマンダー召喚！');
eq('目ありは目の数ごと', [[2, 2, 1], [1, 1, 2], [1, 1, 3], [1, 1, 4], [1, 1, 5], [1, 1, 6]].map(d => S(d).name), ['なんパンダ', 'ダジャレックス', 'ミツメタイガー', 'ヨイショマン', 'ゴマスリーヌ', 'ベタベター']);
eq('ヒフミ→スヤスーヤン', S([3, 2, 1]).text, 'スヤスーヤンが眠ってしまった…');
eq('役なしは5体からランダム', [0, 0.25, 0.5, 0.75, 0.999].map(r => S([1, 3, 6], r).name), ['カラオケン', 'タイムリザード', 'コエデッカ', 'ムチャブリン', 'クライクライ']);
eq('役なしの文言に名前', S([1, 3, 6], 0).text, 'カラオケンがあらわれた…');
{
  const names = MONSTERS.map(m => m.name);
  eq('モンスターは19体・名前も key も重複なし', [names.length, new Set(names).size, new Set(MONSTERS.map(m => m.key)).size], [19, 19, 19]);
  eq('No.は1〜19の連番', MONSTERS.map(m => m.no).join(), Array.from({ length: 19 }, (_, i) => i + 1).join());
  eq('全員にキッズ・おとなの説明がある', MONSTERS.every(m => m.kids && m.adult && m.kids !== m.adult), true);
  eq('旧名が残っていない', ['ゴチサマ', 'ニョーウイング', 'ダジャレっクス', 'ヨッパライオン', 'ムチャブリ"', 'クライング'].filter(o => JSON.stringify(MONSTERS).includes(o)), []);
  eq('「チロモン」が文言に無い', JSON.stringify(MONSTERS).includes('チロモン'), false);
  // どの出目でも、召喚されるモンスターは表の中にいる
  let all = true; for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) for (const r of [0, 0.5, 0.99]) if (!MONSTERS.includes(summon(yaku([a, b, c]), r).monster)) all = false;
  eq('216通りの出目すべてで表のモンスターを召喚', all, true);
}
// 第9弾：モンスターID・イラストの場所・プレイヤー表記・文言・演出の強さ
{
  const { PLAYERS, artPath, artStyle, MODES, MODE_LABEL, ART_SETS, bannerText, readText, effect, SUMMON_WORD } = DiceRules;
  const ids = MONSTERS.map(m => m.id);
  eq('モンスターIDは19個・重複なし・半角英小文字', [new Set(ids).size, ids.every(i => /^[a-z]+$/.test(i))], [19, true]);
  eq('ごちゴッドのID', MONSTERS[0].id, 'gochigod');
  const G = MONSTERS[0], N2 = MONSTERS[1], N12 = MONSTERS[11];
  eq('画面に出すモードは キッズ／おとな の2つ', [MODES, MODES.map(k => MODE_LABEL[k])], [['kids', 'adult'], ['キッズ', 'おとな']]);
  eq('イラストのファイル：キッズはジュニア画像、おとなは _adult、知らないモードはキッズ', [artPath(G, 'kids'), artPath(G, 'adult'), artPath(G, '??')], ['assets/monsters/junior/junior_01_gochigod.webp?v=2', 'assets/monsters/adult/adult_01_gochigod.webp?v=2', 'assets/monsters/junior/junior_01_gochigod.webp?v=2']);
  eq('ジュニア画像のファイル名は届いたまま（2 nyanyadon・12 gomasurinu）', [artPath(N2, 'kids'), artPath(N12, 'kids')], ['assets/monsters/junior/junior_02_nyanyadon.webp?v=2', 'assets/monsters/junior/junior_12_gomasurinu.webp?v=2']);
  eq('ジュニア画像は19体ぶん、番号どおり', MONSTERS.map(m => artPath(m, 'kids').match(/junior_(\d\d)_/)[1] * 1), MONSTERS.map(m => m.no));
  eq('見せ方：キッズ（ジュニア画像）は切り抜き、おとなはコマ絵', ['kids', 'adult'].map(artStyle), ['cutout', 'panel']);
  { // 第19弾：カットインの顔アップ位置
    const { artFace, MONSTERS: MS } = DiceRules, mon = no => MS.find(m => m.no === no);
    eq('カットイン：ジュニア07の顔の位置', artFace(mon(7), 'kids'), { x: .43, y: .34, s: .31 });
    eq('カットイン：おとな01の顔の位置', artFace(mon(1), 'adult'), { x: .68, y: .33, s: .20 });
    eq('カットイン：表に無い番号は上寄りの中央', artFace({ no: 99 }, 'kids'), { x: .5, y: .4, s: .4 });
    eq('カットイン：全19体の顔がどちらのモードも表にある', MS.every(m => ART_SETS.junior.face[m.no] && ART_SETS.adult.face[m.no]), true);
    eq('カットインの長さ：ピンゾロ・ゾロ目・シゴロは1.5秒、ほかの役は0.8秒（第20弾：すべての役で出す）', [[1, 1, 1], [2, 2, 2], [4, 5, 6], [1, 2, 3], [2, 2, 5], [2, 3, 5]].map(d => effect(DiceRules.calcDamage(d), 10).ciMs), [1500, 1500, 1500, 800, 800, 800]);
    eq('長いカットインの役：ピンゾロ・ゾロ目・シゴロだけ', [[1, 1, 1], [2, 2, 2], [4, 5, 6], [1, 2, 3], [2, 2, 5], [2, 3, 5]].map(d => effect(DiceRules.calcDamage(d), 10).cutin), [true, true, true, false, false, false]);
  }
  eq('おとなの絵は19体とも adult/ の番号どおりのファイル', MONSTERS.map(m => artPath(m, 'adult')).every((p, i) => p.startsWith(`assets/monsters/adult/adult_${String(i + 1).padStart(2, '0')}_`) && /\.(webp|jpg)\?v=2$/.test(p)), true);
  eq('おとなのファイル名（2・7 は ID と違う名前）', [2, 7, 12, 19].map(n => artPath(MONSTERS[n - 1], 'adult')), ['assets/monsters/adult/adult_02_niyanyadon.jpg?v=2', 'assets/monsters/adult/adult_07_jimanda.webp?v=2', 'assets/monsters/adult/adult_12_gomasurine.webp?v=2', 'assets/monsters/adult/adult_19_kuraikurai.webp?v=2']);
  eq('予備の絵のセット（幼稚園候補＝第13弾のシール絵）はデータだけある', [ART_SETS.kinder.file(G), ART_SETS.kinder.style], ['gochigod_kids.png', 'sticker']);
  eq('召喚で出るモンスターにIDがある', summon(yaku([4, 5, 6])).monster.id, 'jimander');
  eq('プレイヤー名', PLAYERS.map(p => p.name), ['ブルーファースト', 'レッドセカンド']);
  eq('ターン開始バナーの文言', [bannerText(0), bannerText(1)], ['ブルーよ！お椀のなかにサイコロ３つ入れてチロモン召喚せよ！', 'レッドよ！お椀のなかにサイコロ３つ入れてチロモン召喚せよ！']);
  eq('確認は目だけ（役名・ダメージなし）', readText([5, 3, 1]), '5と3と1を読み取った！');
  eq('数字の大きさ：ゾロ目・ピンゾロは特大、シゴロは大、ヒフミは小', [[1, 1, 1], [2, 2, 2], [4, 5, 6], [1, 3, 6], [1, 2, 3]].map(d => effect(calcDamage(d), 10).size), ['xl', 'xl', 'l', 'm', 's']);
  eq('シェイクはダメージに応じて小〜大（一撃必殺は大）', [effect(calcDamage([1, 2, 3]), 3).shake, effect(calcDamage([1, 3, 6]), 14).shake, effect(calcDamage([6, 6, 6]), 54).shake, effect(calcDamage([1, 1, 1]), 5).shake], ['s', 'm', 'l', 'l']);
  eq('カットインは必殺技（ピンゾロ・ゾロ目・シゴロ）だけ', [[1, 1, 1], [3, 3, 3], [4, 5, 6], [2, 2, 5], [1, 3, 6], [1, 2, 3]].map(d => effect(calcDamage(d), 10).cutin), [true, true, true, false, false, false]);
}
// キッズ／おとなモード：名前は共通、説明文だけ切り替わる
eq('モード切替で説明文が変わる', ['kids', 'adult'].map(m => describe('shigoro', m)), ['連続エネルギー波が得意なモンスター', '自慢話が止まらないモンスター']);
eq('知らないモードはキッズ。一時期の保存値 junior / kinder もキッズ', [mode('xxx'), mode(undefined), mode('junior'), mode('kinder'), mode('adult')], ['kids', 'kids', 'kids', 'kids', 'adult']);
{
  const { zukanRegister: zr, zukanDetail: zd } = DiceRules;
  const reg = zr([], 'hifumi').reg; // どのモードで出会っても、登録は key だけ
  eq('図鑑の「見た」はモード共通', ['kids', 'adult'].map(m => zd(reg, 'hifumi', m).registered), [true, true]);
}
{
  const reg = ['shigoro'];
  const k = zukanDetail(reg, 'shigoro', 'kids'), a = zukanDetail(reg, 'shigoro', 'adult');
  eq('図鑑の詳細：モードで説明だけ切り替わる', [k.name, a.name, k.text, a.text], ['ジマンダー', 'ジマンダー', '連続エネルギー波が得意なモンスター', '自慢話が止まらないモンスター']);
}
// 図鑑：登録・未登録
{
  let reg = [];
  eq('最初は0/19', zukanCount(reg), { have: 0, total: 19 });
  eq('未登録は「？？？」で役だけ見える', zukanList(reg)[6], { no: 7, key: 'shigoro', yaku: 'シゴロ（4・5・6）', registered: false, name: '？？？' });
  let r = zukanRegister(reg, 'shigoro'); reg = r.reg;
  eq('初登場で登録（isNew）', [r.isNew, zukanCount(reg).have, zukanList(reg)[6].name, zukanList(reg)[6].registered], [true, 1, 'ジマンダー', true]);
  r = zukanRegister(reg, 'shigoro');
  eq('2回目は新規ではない', [r.isNew, zukanCount(r.reg).have], [false, 1]);
  reg = zukanRegister(reg, 'pinzoro').reg;
  eq('図鑑順に並ぶ', reg, ['pinzoro', 'shigoro']);
  eq('未登録の詳細は「まだ出会っていない」', [zukanDetail(reg, 'hifumi', 'kids').registered, zukanDetail(reg, 'hifumi', 'kids').name, zukanDetail(reg, 'hifumi', 'adult').text.startsWith('まだ出会っていない')], [false, '？？？', true]);
  eq('壊れた保存値（知らない key・重複）は無視', zukanCount(['shigoro', 'shigoro', 'zzz']).have, 1);
  eq('知らない key は登録しない', zukanRegister([], 'zzz').isNew, false);
}
// 先攻・後攻決めルーレット
{
  const { ROULETTE, pickRoulette, rouletteText } = DiceRules;
  eq('お題は16項目・重複なし', [ROULETTE.length, new Set(ROULETTE).size], [16, 16]);
  eq('お題の文言（最初と最後）', [ROULETTE[0], ROULETTE[15]], ['名前の文字数が多い方', 'じゃんけんで勝った方']);
  eq('rand 0 と 0.99 で端のお題', [pickRoulette(0), pickRoulette(0.99)], [ROULETTE[0], ROULETTE[15]]);
  eq('範囲外の rand でも表のお題', [pickRoulette(-1), pickRoulette(1), pickRoulette(NaN)].every(x => ROULETTE.includes(x)), true);
  let same = false; for (const p of ROULETTE) for (let i = 0; i < 20; i++) if (pickRoulette(i / 20, p) === p) same = true;
  eq('引き直しで同じお題が続かない', same, false);
  const seen = new Set(); for (let i = 0; i < 16; i++) seen.add(pickRoulette(i / 16 + 0.01));
  eq('すべてのお題が出うる', seen.size, 16);
  eq('表示文言', rouletteText('身長が高い方'), '先攻は『身長が高い方』');
  eq('「敵」を使わない', ROULETTE.some(x => x.includes('敵')), false);
}
// おとなモードの解放（コナミコマンド）
{
  const { KONAMI, konamiStep, swipeDir } = DiceRules;
  const run = seq => { let p = 0, done = false; for (const x of seq) { const r = konamiStep(p, x); p = r.progress; done = r.done; } return [p, done]; };
  eq('コマンドは 上上下下左右左右 タップタップ', KONAMI.join(' '), 'up up down down left right left right tap tap');
  eq('正しく入れると解放', run(KONAMI), [10, true]);
  eq('途中までは解放しない', run(KONAMI.slice(0, 9)), [9, false]);
  eq('間違えたら最初から', run(['up', 'up', 'down', 'left']), [0, false]);
  eq('間違えた1手が「上」なら1から数え直し', run(['up', 'up', 'down', 'up']), [1, false]);
  eq('上を3回入れても続けられる', run(['up'].concat(KONAMI)), [10, true]);
  eq('失敗のあとやり直せば解放', run(['tap', 'left'].concat(KONAMI)), [10, true]);
  eq('向きの判定', [swipeDir(0, -80), swipeDir(0, 80), swipeDir(-80, 5), swipeDir(80, -5), swipeDir(3, 4), swipeDir(60, 55), swipeDir(0, 20)], ['up', 'down', 'left', 'right', 'tap', null, null]);
}
// 出目越え・天丼（第14弾で改名。内部名は atodashi / bousou）
{
  const { resolveAttack, atodashiText, ATODASHI_BONUS } = DiceRules;
  const A = (d, p) => { const r = resolveAttack(d, p); return [r.atodashi, r.bousou, r.total]; };
  eq('ボーナスは+3', ATODASHI_BONUS, 3);
  eq('先攻の最初のターン（前の目なし）は対象外', A([6, 5, 3], null), [false, false, 14]);
  eq('前の目が壊れていたら対象外', [A([6, 5, 3], [1, 2]), A([6, 5, 3], [0, 9, 2]), A([6, 5, 3], 'x')], [[false, false, 14], [false, false, 14], [false, false, 14]]);
  eq('合計が超えたら+3（役なし 14 > 12）', A([6, 5, 3], [3, 4, 5]), [true, false, 17]);
  eq('同点は対象外', A([6, 5, 1], [3, 4, 5]), [false, false, 12]);
  eq('下回ったら対象外', A([6, 2, 1], [3, 4, 5]), [false, false, 9]);
  eq('倍率の後に加算（ゾロ目 5,5,5：15×3＋3）', A([5, 5, 5], [6, 4, 3]), [true, false, 48]);
  eq('目ありは 合計＋目 の後に加算（6,6,2：14＋2＋3）', A([6, 6, 2], [1, 3, 5]), [true, false, 19]);
  eq('ヒフミにも出目越え（第34弾：6 > 4 → 6＋3）', A([1, 2, 3], [1, 1, 2]), [true, false, 9]);
  eq('ヒフミ：相手の合計以下なら6のまま', A([1, 2, 3], [2, 2, 3]), [false, false, 6]);
  eq('シゴロは×2なので出目越えあり（15 > 12 → 30＋3＝33）', A([4, 5, 6], [3, 4, 5]), [true, false, 33]);
  eq('シゴロ：相手の前の合計以下なら30のまま', A([4, 5, 6], [6, 6, 5]), [false, false, 30]);
  const p = resolveAttack([1, 1, 1], [1, 1, 2]);
  eq('ピンゾロは一撃必殺のまま（ボーナス・暴走なし）', [p.instant, p.atodashi, p.bousou, p.total], [true, false, false, null]);
  eq('ピンゾロは applyDamage で相手HP 0', applyDamage(50, p), { hp: 0, dealt: 50, ko: true });
  eq('暴走：順序が違っても同じ組み合わせ', A([5, 3, 2], [2, 5, 3]), [false, true, 10]);
  eq('暴走：役の倍率込み（シゴロ 30）・ボーナスなし', A([6, 4, 5], [4, 5, 6]), [false, true, 30]);
  eq('暴走：ゾロ目どうし（2,2,2：18）', A([2, 2, 2], [2, 2, 2]), [false, true, 18]);
  eq('組み合わせが違えば暴走しない（3,4,4 と 3,3,4：11＋3＋3）', A([3, 4, 4], [3, 3, 4]), [true, false, 17]);
  eq('ボーナス込みで applyDamage', applyDamage(20, resolveAttack([6, 5, 3], [3, 4, 5])), { hp: 3, dealt: 17, ko: false });
  eq('暴走のダメージで自分が倒れる', applyDamage(10, resolveAttack([6, 4, 5], [4, 5, 6])), { hp: -20, dealt: 30, ko: true });
  eq('通常のダメージ計算は変わらない', [resolveAttack([4, 5, 6]).damage, resolveAttack([2, 2, 5]).damage], [30, 14]);
  eq('ターン中の表示', [atodashiText('レッド', [3, 4, 5]), atodashiText('ブルー', null)], ['レッドの前の合計：12　超えれば出目越え+3！', '']);
  // 第33弾：出目越えのボーナスは「何ターン目か×3」
  const { atodashiBonus } = DiceRules;
  const T = (d, p, n) => { const r = resolveAttack(d, p, n); return [r.atodashi, r.atodashiBonus, r.total]; };
  eq('ボーナス：ターン数×3', [1, 2, 5, 10].map(atodashiBonus), [3, 6, 15, 30]);
  eq('ボーナス：ターン数なし・壊れた値は+3', [atodashiBonus(), atodashiBonus(0), atodashiBonus(2.5), atodashiBonus('x')], [3, 3, 3, 3]);
  eq('2ターン目の出目越え（14＋6）', T([6, 5, 3], [3, 4, 5], 2), [true, 6, 20]);
  eq('5ターン目の出目越え（14＋15）', T([6, 5, 3], [3, 4, 5], 5), [true, 15, 29]);
  eq('5ターン目のシゴロ出目越え（30＋15）', T([4, 5, 6], [3, 4, 5], 5), [true, 15, 45]);
  eq('出目越えでなければボーナス0', T([6, 2, 1], [3, 4, 5], 7), [false, 0, 9]);
  eq('8ターン目のヒフミ出目越え（6＋24）', T([1, 2, 3], [1, 1, 2], 8), [true, 24, 30]);
  eq('ヒフミの出目越えでも自分は1回休み', DiceRules.skipBy(resolveAttack([1, 2, 3], [1, 1, 2], 3)), { who: 'self', why: 'sleep' });
  eq('天丼はボーナスなし', T([5, 3, 2], [2, 5, 3], 6), [false, 0, 10]);
  eq('ターン中の表示（4ターン目は+12）', atodashiText('レッド', [3, 4, 5], 4), 'レッドの前の合計：12　超えれば出目越え+12！');
}
const { coverCrop, Vote } = DiceVision;
eq('横長映像→縦枠', coverCrop(1920, 1080, 800, 1000), { sx: 528, sy: 0, sw: 864, sh: 1080 });
eq('縦長映像→横枠', coverCrop(1080, 1920, 1000, 500), { sx: 0, sy: 690, sw: 1080, sh: 540 });
eq('同じ比率', coverCrop(1280, 720, 640, 360), { sx: 0, sy: 0, sw: 1280, sh: 720 });
const R = (vals, unk) => ({ dice: vals.map(v => ({ value: v })), unknown: unk ? [{}] : [] });
const v = new Vote(5, 3);
eq('1回目は未確定', v.push(R([3, 5])), null);
v.push(R([3, 6]));
eq('3,5が2回ではまだ未確定', v.push(R([5, 3])), null);
eq('3回そろったら確定', v.push(R([5, 3])).votes, 3);
v.reset();
[R([3, 5]), R([3, 5]), R([3, 5], 1), R([3, 5], 1), R([3, 5], 1)].forEach(r => v.push(r));
eq('?付きが多数なら?付き', v.push(R([3, 5], 1)).reading.unknown.length, 1);
// 安定昇格：「？」グループの目の数が0.5秒変わらなければ緑に
const { Stabilizer } = DiceVision;
const pip = (x, y, r) => ({ x, y, r: r || 10 });
const U = (pips, dice) => ({ dice: dice || [], unknown: [{ pips, box: [0, 0, 1, 1] }] });
const three = [pip(100, 100), pip(120, 120), pip(140, 140)];
let st = new Stabilizer();
eq('0秒は昇格しない', st.apply(U(three), 0).unknown.length, 1);
eq('0.3秒も昇格しない', st.apply(U(three), 300).unknown.length, 1);
const pr = st.apply(U(three, [{ value: 5 }]), 490);
eq('0.5秒（判定のゆらぎ込み）で昇格（3として緑）', [pr.unknown.length, pr.dice.map(d => d.value + (d.promoted ? '*' : '')).join()], [0, '3*,5']);
st = new Stabilizer();
st.apply(U(three), 0); st.apply(U(three.slice(0, 2)), 300);
eq('数が変わったら数え直し', st.apply(U(three.slice(0, 2)), 600).unknown.length, 1);
st = new Stabilizer();
st.apply(U(three), 0);
eq('大きく動いたら昇格しない', st.apply(U(three.map(p => pip(p.x + 25, p.y, 10))), 300).unknown.length, 1);
st = new Stabilizer();
const seven = Array.from({ length: 7 }, (_, i) => pip(100 + i * 20, 100));
st.apply(U(seven), 0); st.apply(U(seven), 300);
eq('7個以上は昇格しない', st.apply(U(seven), 600).unknown.length, 1);
st = new Stabilizer();
const mixed = [pip(100, 100, 6), pip(130, 130, 12)];
st.apply(U(mixed), 0); st.apply(U(mixed), 300);
eq('大きさがばらばらなグループは昇格しない', st.apply(U(mixed), 600).unknown.length, 1);
// 3個前提：2個以上が入っているはずのまとまり（multi）、ふちで切れた（edge）、目を取りこぼしている疑い（partial）は昇格しない
for (const flag of ['multi', 'edge', 'partial']) {
  st = new Stabilizer();
  const F = () => ({ dice: [], unknown: [Object.assign({ pips: three, box: [0, 0, 1, 1] }, { [flag]: true })] });
  st.apply(F(), 0); st.apply(F(), 300);
  eq(flag + ' は昇格しない', st.apply(F(), 600).unknown.length, 1);
}
eq('数えるのは既定で3個', DiceVision.VISION.DICE, 3);
// 第12弾：ションベン（2個だけ読めた状態が1.5秒続いたら確定）とターンスキップ
{
  const { resolveShonben, skipBy, addSkip, passTurn, skipText, resolveAttack } = DiceRules;
  const s = resolveShonben([3, 5]);
  eq("ションベン：2個の合計がそのままダメージ（役なし）", [s.sum, s.damage, s.total, s.yaku.id, s.mult, s.instant], [8, 8, 8, "none", 1, false]);
  eq("ションベン：あと出しボーナス・暴走は付かない", [s.atodashi, s.bousou, s.prev], [false, false, null]);
  eq("ションベンの内訳", formula(s), "ションベン！ 2個の合計8 ＝ 8ダメージ");
  eq("ションベンでも applyDamage はふつうに引く", applyDamage(20, s), { hp: 12, dealt: 8, ko: false });
  eq("ションベン：役なしの4体（から1体）を召喚", [0, 0.3, 0.6, 0.99].map(r => summon(s.yaku, r).key).every(k => /^none/.test(k)), true);
  eq("ションベンは自分が休む", skipBy(s), { who: "self", why: "shonben" });
  eq("シゴロは相手が休む", skipBy(resolveAttack([6, 4, 5], [1, 1, 3])), { who: "foe", why: "shigoro" });
  eq("シゴロでも天丼なら相手は休まない", skipBy(resolveAttack([6, 4, 5], [4, 5, 6])), null);
  eq("ヒフミは自分が休む（眠ってしまう）", skipBy(resolveAttack([3, 1, 2], [4, 4, 1])), { who: "self", why: "sleep" });
  const hb = resolveAttack([3, 1, 2], [2, 1, 3]);
  eq("ヒフミで天丼：自分が6ダメージ＋自分が休む", [hb.bousou, hb.total, skipBy(hb)], [true, 6, { who: "self", why: "sleep" }]);
  eq("ほかの役は休みなし", [[1, 1, 1], [2, 2, 2], [1, 1, 3], [1, 3, 6]].map(d => skipBy(resolveAttack(d))), [null, null, null, null]);
  const sk = [null, null];
  eq("休みは1人1回分まで（2回目は重ならない）", [addSkip(sk, 1, "sleep"), addSkip(sk, 1, "sleep"), sk], [true, false, [null, "sleep"]]);
  eq("相手が休み → 同じ人がもう一度（休みは消化）", [passTurn(0, sk), sk], [{ turn: 0, skipped: [{ p: 1, why: "sleep" }] }, [null, null]]);
  eq("休みが無ければふつうに交代", passTurn(0, [null, null]), { turn: 1, skipped: [] });
  const sk2 = ["shonben", null];
  eq("ションベンした人は次の自分の番を休む", [passTurn(1, sk2), sk2], [{ turn: 1, skipped: [{ p: 0, why: "shonben" }] }, [null, null]]);
  const sk3 = ["shonben", "sleep"];
  eq("2人とも休みなら両方消化してふつうに交代", [passTurn(0, sk3), sk3], [{ turn: 1, skipped: [{ p: 1, why: "sleep" }, { p: 0, why: "shonben" }] }, [null, null]]);
  eq("休みの文言", [skipText(1, "sleep"), skipText(0, "shonben")], ["レッドは眠っている…1回休み！", "ブルーはションベンで1回休み！"]);
  eq("シゴロの休みの文言", skipText(1, "shigoro"), "レッドはシゴロでしびれている…1回休み！");
}
{
  const { shonbenCandidate, ShonbenWatch } = DiceVision;
  const pp = (x, y, r, red) => ({ x, y, r, red: !!red });
  const die = (v, cx, cy, o) => Object.assign({ value: v, center: [cx, cy], size: 100, pips: Array.from({ length: v }, (_, k) => pp(cx + k * 5, cy, v === 1 ? 26 : 10, v === 1)) }, o);
  const RD = (dice, o) => Object.assign({ dice, unknown: [], ignored: [] }, o);
  eq("ちょうど2個・「？」なし・余りなし → 候補", shonbenCandidate(RD([die(3, 100, 100), die(5, 300, 100)])), true);
  eq("赤い1を含む2個も候補", shonbenCandidate(RD([die(1, 100, 100), die(5, 300, 100)])), true);
  eq("3個読めたら候補にしない", shonbenCandidate(RD([die(3, 100, 100), die(5, 300, 100), die(2, 500, 100)])), false);
  eq("「？」があれば候補にしない", shonbenCandidate(RD([die(3, 100, 100), die(5, 300, 100)], { unknown: [{ pips: [pp(500, 100, 10)] }] })), false);
  eq("安定昇格・目の数ボタン・分け直しの目は候補にしない", ["promoted", "manual", "split"].map(f => shonbenCandidate(RD([die(3, 100, 100, { [f]: true }), die(5, 300, 100)]))), [false, false, false]);
  eq("すぐ近くに説明のつかない目がある（立てかかり・乗り上げの疑い）→ 候補にしない", shonbenCandidate(RD([die(3, 100, 100), die(5, 300, 100)], { ignored: [pp(160, 220, 9)] })), false);
  eq("遠くの点・小さなゴミは気にしない", shonbenCandidate(RD([die(3, 100, 100), die(5, 300, 100)], { ignored: [pp(900, 900, 10), pp(150, 150, 3)] })), true);
  eq("大きさが大きく違う2個（上に乗ったサイコロの疑い）→ 候補にしない", shonbenCandidate(RD([die(3, 100, 100), die(5, 300, 100, { size: 140 })])), false);
  const w = new ShonbenWatch(), two = () => RD([die(3, 100, 100), die(5, 300, 100)]);
  eq("1.5秒たつまでは確定しない", [0, 300, 600, 900, 1200].map(t => w.push(two(), t)), [null, null, null, null, null]);
  eq("1.5秒続いたら確定（目は小さい順）", w.push(two(), 1500), { dice: [3, 5] });
  w.reset(); w.push(two(), 0); w.push(two(), 900); w.push(RD([die(3, 100, 100)]), 1200);
  eq("途中で1回でも候補でなくなったら最初から", [w.push(two(), 1500), w.push(two(), 2700), w.push(two(), 3000)], [null, null, { dice: [3, 5] }]);
  w.reset(); w.push(two(), 0); w.push(two(), 900);
  eq("目が変わったら最初から", [w.push(RD([die(2, 100, 100), die(5, 300, 100)]), 1500), w.push(RD([die(2, 100, 100), die(5, 300, 100)]), 3000)], [null, { dice: [2, 5] }]);
  eq("ションベンの確定は通常（0.5秒）より長い1.5秒", [DiceVision.SHONBEN.HOLD, DiceVision.PROMOTE.HOLD], [1500, 500]);
}
{ // 第26弾：HP100・2本先取
  eq('HPは100・2本先取', [DiceRules.MAX_HP, DiceRules.WINS_TO_WIN], [100, 2]);
  eq('6のゾロ目1回（54ダメージ）ではHP100は残る', DiceRules.applyDamage(100, DiceRules.calcDamage([6, 6, 6])).ko, false);
}
print(`単体テスト ${n - fail}/${n} 合格`);
