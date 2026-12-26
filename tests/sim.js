/* sim.js — 討伐確率の試算（乱数で実際の battle.js を回す）。実行： tests/sim.sh [回数] */
load('rules.js'); load('battle.js');
const B = globalThis.ChiroBattle, N = +(arguments[0] || 200000), d = () => 1 + Math.floor(Math.random() * 6);
for (const oni of Object.keys(B.ONI)) {
  const c = {}; let rounds = 0;
  for (let i = 0; i < N; i++) {
    const s = B.create({ oni });
    while (!s.over) { const k = B.current(s).kind; if (k === 'roll') B.roll(s, [d(), d(), d()]); else B[k](s); }
    const key = s.winner + ':' + s.why; c[key] = (c[key] || 0) + 1; rounds += s.round;
  }
  const p = k => ((c[k] || 0) / N * 100).toFixed(1) + '%';
  print(`${B.ONI[oni].name} HP${B.ONI[oni].hp} 表示${B.ONI[oni].rate}%：討伐 ${(((c['party:ko'] || 0) + (c['party:pinzoro'] || 0)) / N * 100).toFixed(1)}%（HP0 ${p('party:ko')}・ピンゾロ ${p('party:pinzoro')}） 負け：HP0 ${p('oni:wipe')}・赤きびだんご ${p('oni:reddango')}${c['none:flee'] ? `  逃げた ${p('none:flee')}` : ''}  平均${(rounds / N).toFixed(1)}ラウンド`);
}
