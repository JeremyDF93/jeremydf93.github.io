// Difficulty simulator. Run: node difficulty.js [runsPerCombo] [roundCap]
// Unlike sim.js isolation (mod pre-loaded on every card), every run here
// starts from a plain deck and mods/upgrades only enter through the real
// draft RNG (makeDraftOptions / weightedMod / pickDraftUpgrade).
//
// Draft policies isolate the levers that matter:
//   random     — random card pick, buy any affordable upgrade (sim.js greedy)
//   card-smart — best tier (trap tie-break) card pick, buy any affordable upgrade
//   saver      — best card pick, never buy upgrades
//   no-draft   — skip every draft (plain-deck economy control)
//
// Levers are swept one at a time around the current config
// (minGrowth 1.07, start $1000, pot x1.0): growth 1.05/1.15, start
// $500/$2000, pot x0.8/x1.25. Pot scaling adjusts the balance by
// (scale - 1) * net win on winning hands only, before the draft opens,
// so it also scales bonus payouts — a lever approximation, not a
// resolve() change. Same seeds for every config (paired comparison).
const fs = require('fs');
const vm = require('vm');

// --- DOM stub (same pattern as sim.js / test.js) ---
const els = {};
function makeEl() {
  return {
    hidden: false, textContent: '', innerHTML: '', disabled: false, value: '',
    style: {}, dataset: {}, classList: { add() {}, remove() {}, contains() { return false; } },
    appendChild() {}, addEventListener() {}, querySelectorAll() { return []; },
    querySelector() { return null; },
  };
}
const documentStub = {
  getElementById(id) { return els[id] || (els[id] = makeEl()); },
  createElement() { return makeEl(); },
  addEventListener() {},
};

// --- Seeded RNG (mulberry32) so runs are reproducible ---
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const sandbox = {
  document: documentStub, location: { reload() {} },
  console, JSON, Set, Map, Array, Object, Number, String, Boolean,
  Math,
};
sandbox.Math.random = mulberry32(1);
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(__dirname + '/data.js', 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(__dirname + '/game.js', 'utf8'), sandbox);
const g = (name) => vm.runInContext(name, sandbox);
const run = (code) => vm.runInContext('(() => { ' + code + ' })();', sandbox);
function reseed(seed) { sandbox.Math.random = mulberry32(seed); }

// --- Bot: basic strategy on visible info only (dealer upcard) ---
vm.runInContext(`
function simShouldDouble(v, up, soft) {
  if (v === 11) return true;
  if (v === 10 && up <= 9) return true;
  if (v === 9 && up >= 3 && up <= 6) return true;
  if (soft && v >= 13 && v <= 18 && (up === 5 || up === 6)) return true;
  return false;
}
function simPlayHand() {
  deal();
  let guard = 0;
  while (state.inHand && guard++ < 25) {
    const v = handValue(state.hands);
    const up = state.dealerHand.length ? baseValue(state.dealerHand[0].rank) : 10;
    const soft = isSoft(state.hands);
    if (v >= 17 && !(soft && v === 18 && up >= 9)) { stand(); break; }
    if (state.canDouble && state.balance >= state.bet && simShouldDouble(v, up, soft)) { doubleDown(); break; }
    if (v <= 11 || (v <= 16 && up >= 7) || (soft && v <= 17)) hit();
    else stand();
  }
  if (state.inHand) stand();
}
`, sandbox);
function playHand() { run('simPlayHand()'); }

// --- Draft policies ---
const TIER_RANK = { common: 1, rare: 2, epic: 3, legendary: 4 };
function bestOptionIndex() {
  const opts = g('state.draftOptions.map(o => ({ id: o.mod.id, tier: o.mod.tier, trap: TRAP_MODS.includes(o.mod.id) }))');
  let best = -1, bestScore = -1;
  opts.forEach((o, i) => {
    const score = TIER_RANK[o.tier] * 10 + (o.trap ? 1 : 0);
    if (score > bestScore) { bestScore = score; best = i; }
  });
  return best;
}
function handleDraft(policy, picks, buys) {
  if (policy === 'no-draft') {
    if (g('state.draftOpen')) run('skipDraft()');
    return;
  }
  let guard = 0;
  while (g('state.draftOpen') && guard++ < 10) {
    const n = g('state.draftOptions.length');
    if (n) {
      const i = policy === 'random' ? Math.floor(Math.random() * n) : bestOptionIndex();
      const opt = g('state.draftOptions[' + i + ']');
      picks[opt.mod.id] = (picks[opt.mod.id] || 0) + 1;
      run('pickDraft(' + i + ')');
    }
    const up = g('state.draftUpgrade ? state.draftUpgrade.id : null');
    const affordable = !up ? false : policy === 'smart-buyer'
      ? g('state.balance - state.draftUpgrade.price >= nextMinBet() * 3')
      : g('canAfford(state.draftUpgrade.price)');
    if (up && policy !== 'saver' && affordable) {
      buys[up] = (buys[up] || 0) + 1;
      run('buyDraftUpgrade()');
    }
    if (g('state.draftOpen')) run('skipDraft()');
  }
}

function runFull(seed, cap, policy, config) {
  reseed(seed);
  run(`state = freshState(); state.balance = ${config.startBalance}; state.minGrowth = ${config.growth};`);
  const picks = {}, buys = {};
  let drafts = 0;
  while (!g('state.gameOver') && g('state.round') <= cap) {
    const before = g('state.balance');
    const countsBefore = g('state.wins + state.losses + state.pushes');
    playHand();
    const after = g('state.balance');
    // Pot lever: scale only the net win (payout - bet), before the draft.
    if (config.potScale !== 1 && after > before) {
      run(`state.balance += ${((config.potScale - 1) * (after - before)).toFixed(2)}`);
    }
    if (g('state.draftOpen')) { drafts++; handleDraft(policy, picks, buys); }
    if (g('state.wins + state.losses + state.pushes') === countsBefore) break;
  }
  return {
    rounds: g('state.round'), finalBalance: g('state.balance'),
    survived: !g('state.gameOver'), minBet: g('state.minBet'),
    wins: g('state.wins'), losses: g('state.losses'), pushes: g('state.pushes'),
    picks, buys, drafts,
  };
}

// --- Sweep: one lever at a time around the current config ---
const BASE = { name: 'current (1.07, $1000, pot x1.0)', growth: 1.07, startBalance: 1000, potScale: 1.0 };
const CONFIGS = [
  BASE,
  { name: 'growth 1.05', growth: 1.05, startBalance: 1000, potScale: 1.0 },
  { name: 'growth 1.08', growth: 1.08, startBalance: 1000, potScale: 1.0 },
  { name: 'growth 1.10', growth: 1.10, startBalance: 1000, potScale: 1.0 },
  { name: 'growth 1.15', growth: 1.15, startBalance: 1000, potScale: 1.0 },
  { name: 'start $500', growth: 1.07, startBalance: 500, potScale: 1.0 },
  { name: 'start $2000', growth: 1.07, startBalance: 2000, potScale: 1.0 },
  { name: 'pot x0.8', growth: 1.07, startBalance: 1000, potScale: 0.8 },
  { name: 'pot x1.25', growth: 1.07, startBalance: 1000, potScale: 1.25 },
];
const POLICIES = ['random', 'card-smart', 'smart-buyer', 'saver', 'no-draft'];
const MILESTONES = [10, 25, 50, 100, 200];

const RUNS = parseInt(process.argv[2] || '200', 10);
const CAP = parseInt(process.argv[3] || '200', 10);
const SEED_BASE = 1000;

console.log(`Difficulty sim: ${RUNS} runs per config x policy, cap ${CAP} rounds, seeds ${SEED_BASE}+ (paired across configs)...`);

const median = (arr) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const pct = (n, d) => d ? (100 * n / d).toFixed(1) : '0.0';
const pad = (s, n) => String(s).padEnd(n);

const report = { runsPerCombo: RUNS, roundCap: CAP, seedBase: SEED_BASE, configs: [] };

for (const config of CONFIGS) {
  console.log(`\n== ${config.name} ==`);
  console.log(pad('Policy', 12) + pad('Median', 8) + pad('Mean', 7) + pad('Surv@10', 9) + pad('Surv@25', 9) +
    pad('Surv@50', 9) + pad('Surv@100', 10) + pad('Surv@200', 9) + pad('Win%', 7) + pad('MedBal', 9) + pad('Drafts', 8) + 'Mods/run');
  const cfgReport = { name: config.name, growth: config.growth, startBalance: config.startBalance, potScale: config.potScale, policies: {} };
  for (const policy of POLICIES) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) runs.push(runFull(SEED_BASE + i, CAP, policy, config));
    const rounds = runs.map(r => r.rounds);
    const surv = MILESTONES.map(m => pct(runs.filter(r => r.rounds >= m).length, RUNS));
    const hands = runs.reduce((a, r) => a + r.wins + r.losses + r.pushes, 0);
    const wins = runs.reduce((a, r) => a + r.wins, 0);
    const modsPerRun = runs.reduce((a, r) => a + Object.values(r.picks).reduce((x, y) => x + y, 0), 0) / RUNS;
    const buysPerRun = runs.reduce((a, r) => a + Object.values(r.buys).reduce((x, y) => x + y, 0), 0) / RUNS;
    const draftsPerRun = runs.reduce((a, r) => a + r.drafts, 0) / RUNS;
    const tierCounts = {};
    for (const r of runs) for (const [id, n] of Object.entries(r.picks)) {
      const tier = g(`modById(${JSON.stringify(id)}).tier`);
      tierCounts[tier] = (tierCounts[tier] || 0) + n;
    }
    const line = pad(policy, 12) + pad(median(rounds), 8) + pad(Math.round(rounds.reduce((a, b) => a + b, 0) / RUNS), 7) +
      MILESTONES.map((m, k) => pad(surv[k] + '%', m === 100 ? 10 : 9)).join('') +
      pad(pct(wins, hands), 7) + pad('$' + Math.round(median(runs.map(r => r.finalBalance))), 9) +
      pad(draftsPerRun.toFixed(1), 8) + modsPerRun.toFixed(2);
    console.log(line);
    cfgReport.policies[policy] = {
      medianRounds: median(rounds), meanRounds: Math.round(rounds.reduce((a, b) => a + b, 0) / RUNS),
      survival: Object.fromEntries(MILESTONES.map((m, k) => [m, parseFloat(surv[k])])),
      winPct: pct(wins, hands), medianFinalBalance: Math.round(median(runs.map(r => r.finalBalance))),
      draftsPerRun: +draftsPerRun.toFixed(2), modsPerRun: +modsPerRun.toFixed(2), buysPerRun: +buysPerRun.toFixed(2),
      pickTiers: tierCounts,
    };
  }
  report.configs.push(cfgReport);
}

fs.writeFileSync(__dirname + '/difficulty-report.json', JSON.stringify(report, null, 2));
console.log('\nReport written to difficulty-report.json');
