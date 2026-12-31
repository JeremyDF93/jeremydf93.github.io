// Headless gameplay simulation. Run: node sim.js [handsPerMod] [fullRuns] [roundCap]
// Drives the real deal()/hit()/stand()/doubleDown()/draft functions with a
// seeded RNG and a basic-strategy bot, then reports:
//   1. Per-mod isolation: every eligible card carries the mod vs. a plain
//      deck — win rate, dealer/player bust rates, EV, and "dopamine"
//      events (blackjack, dealer bust, hand types, bonuses, saves).
//   2. Full runs: real economy — drafts, upgrades, growing min bets —
//      with random draft picks. Survival, loss causes, what gets picked.
const fs = require('fs');
const vm = require('vm');

// --- DOM stub (same pattern as test.js) ---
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
function shouldDouble(v, up, soft) {
  if (v === 11) return true;
  if (v === 10 && up <= 9) return true;
  if (v === 9 && up >= 3 && up <= 6) return true;
  if (soft && v >= 13 && v <= 18 && (up === 5 || up === 6)) return true;
  return false;
}
// Bot runs inside the vm so a whole hand is one script call, not ~15.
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
  if (state.inHand) stand(); // guard expired (e.g. all-zero Joker hands)
}
`, sandbox);
function playHand() { run('simPlayHand()'); }

// Isolation hands reset the economy each hand, so close any draft that a
// win opened (skipDraft would call nextRound and grow the min bet).
function closeDraft() { run('if (state.draftOpen) { state.draftOpen = false; }'); }

function snapshot() {
  return g('({ wins: state.wins, losses: state.losses, pushes: state.pushes, balance: state.balance })');
}
function capture(before, stats) {
  const after = g(`({
    wins: state.wins, losses: state.losses, pushes: state.pushes, balance: state.balance,
    pv: handValue(state.hands), dv: dealerHandValue(state.dealerHand),
    dealerCards: state.dealerHand.length, playerCards: state.hands.length,
    bj: isBlackjack(state.hands),
    ht: (handType(state.hands) || {}).id || null,
    log: state.log.slice(0, 3).join(' | ')
  })`);
  if (after.wins === before.wins && after.losses === before.losses && after.pushes === before.pushes) return;
  stats.hands++;
  stats.balanceDelta += after.balance - before.balance;
  stats.balanceDeltaSq += (after.balance - before.balance) ** 2;
  stats.playerCards += after.playerCards;
  stats.dealerCards += after.dealerCards;
  if (after.wins > before.wins) {
    stats.wins++;
    if (after.bj) stats.blackjack++;
    if (after.dv > 21) stats.dealerBusts++;
    if (after.ht) stats.handTypes++;
    if (after.log.includes('Bonuses:')) stats.bonusHands++;
    if (after.log.includes('absorbed')) stats.bombSaves++;
    if (after.log.includes('Safety Net')) stats.safetyNetSaves++;
    if (after.log.includes('Curse')) stats.curseHands++;
  } else if (after.losses > before.losses) {
    stats.losses++;
    if (after.pv > 21) stats.lossBust++;
    else if (after.dv === 21 && after.dealerCards === 2) stats.lossDealerBJ++;
    else stats.lossDealerHigher++;
  } else {
    stats.pushes++;
  }
  if (after.dv > 21) stats.dealerBustsAll++;
  if (after.pv > 21) stats.playerBustsAll++;
  if (after.ht) stats.handTypesAll++;
  if (after.log.includes('Bonuses:')) stats.bonusHandsAll++;
  if (after.log.includes('absorbed')) stats.bombSavesAll++;
  if (after.log.includes('Safety Net')) stats.safetyNetSavesAll++;
  if (after.log.includes('Curse')) stats.curseHandsAll++;
  if (after.bj) stats.blackjackAll++;
}
function newStats() {
  return { hands: 0, wins: 0, losses: 0, pushes: 0, balanceDelta: 0, balanceDeltaSq: 0,
    playerCards: 0, dealerCards: 0, blackjack: 0, dealerBusts: 0, handTypes: 0,
    bonusHands: 0, bombSaves: 0, safetyNetSaves: 0, curseHands: 0,
    lossBust: 0, lossDealerBJ: 0, lossDealerHigher: 0,
    dealerBustsAll: 0, playerBustsAll: 0, handTypesAll: 0, bonusHandsAll: 0,
    bombSavesAll: 0, safetyNetSavesAll: 0, curseHandsAll: 0, blackjackAll: 0 };
}
function pct(n, d) { return d ? (100 * n / d).toFixed(1) : '0.0'; }
function stdDev(s) {
  const mean = s.balanceDelta / s.hands;
  return Math.sqrt(Math.max(0, s.balanceDeltaSq / s.hands - mean * mean));
}
function dopamine(s) {
  return s.blackjackAll + s.dealerBustsAll + s.handTypesAll + s.bonusHandsAll +
    s.bombSavesAll + s.safetyNetSavesAll + s.curseHandsAll;
}

// --- 1. Per-mod isolation: mod on every eligible card vs. plain deck ---
function runIsolation(modId, hands, seed) {
  reseed(seed);
  run(`state = freshState(); state.balance = 50; state.minBet = 10; state.minGrowth = 1; state.deck = standardDeck();`);
  if (modId) {
    run(`const m = modById(${JSON.stringify(modId)}); state.deck.forEach(c => { if (m.applies(c)) c.mods.push(${JSON.stringify(modId)}); });`);
  }
  run('state.shoe = shuffle([...state.deck]); state.dealerShoe = shuffle(standardDeck());');
  const stats = newStats();
  for (let h = 0; h < hands; h++) {
    run('state.round = ' + (h + 1) + '; state.minBet = 10; state.balance = 50;');
    const before = snapshot();
    playHand();
    capture(before, stats);
    closeDraft();
  }
  return stats;
}

// --- 1b. Upgrade isolation: one upgrade at max level, plain deck ---
// Measures cost vs. reward: EV gain per $ spent (price × max), and risk
// (std dev of per-hand balance change). Draft-only upgrades (rarity
// boosts, reroll discounts) have no in-hand effect, so they are skipped.
function runUpgradeIsolation(upgradeId, hands, seed) {
  reseed(seed);
  run(`state = freshState(); state.balance = 50; state.minBet = 10; state.minGrowth = 1; state.deck = standardDeck(); state.upgrades = { ${JSON.stringify(upgradeId)}: upgradeById(${JSON.stringify(upgradeId)}).max };`);
  run('state.shoe = shuffle([...state.deck]); state.dealerShoe = shuffle(standardDeck());');
  const stats = newStats();
  for (let h = 0; h < hands; h++) {
    run('state.round = ' + (h + 1) + '; state.minBet = 10; state.balance = 50;');
    const before = snapshot();
    playHand();
    capture(before, stats);
    closeDraft();
  }
  return stats;
}

// --- 1c. Combo isolation: one mod on every eligible card + one upgrade
// at max level. Tests whether mods and upgrades amplify each other. ---
function runComboIsolation(modId, upgradeId, hands, seed) {
  reseed(seed);
  run(`state = freshState(); state.balance = 50; state.minBet = 10; state.minGrowth = 1; state.deck = standardDeck(); state.upgrades = { ${JSON.stringify(upgradeId)}: upgradeById(${JSON.stringify(upgradeId)}).max };`);
  if (modId) {
    run(`const m = modById(${JSON.stringify(modId)}); state.deck.forEach(c => { if (m.applies(c)) c.mods.push(${JSON.stringify(modId)}); });`);
  }
  run('state.shoe = shuffle([...state.deck]); state.dealerShoe = shuffle(standardDeck());');
  const stats = newStats();
  for (let h = 0; h < hands; h++) {
    run('state.round = ' + (h + 1) + '; state.minBet = 10; state.balance = 50;');
    const before = snapshot();
    playHand();
    capture(before, stats);
    closeDraft();
  }
  return stats;
}

// --- 2. Full runs: real economy, random draft picks ---
// Draft strategies: greedy buys any affordable upgrade; saver never buys;
// reroll-first rerolls once when affordable, then buys; card-only never
// buys or rerolls (cards only).
function handleDraft(picks, buys, strategy) {
  let guard = 0;
  while (g('state.draftOpen') && guard++ < 10) {
    if (strategy === 'reroll-first' && g('state.rerolls') === 0 && g('canAfford(rerollCost())')) {
      run('rerollDraft()');
      continue;
    }
    const n = g('state.draftOptions.length');
    if (n) {
      const i = Math.floor(Math.random() * n);
      picks[g('state.draftOptions[' + i + '].mod.id')] = (picks[g('state.draftOptions[' + i + '].mod.id')] || 0) + 1;
      run('pickDraft(' + i + ')');
    }
    const up = g('state.draftUpgrade ? state.draftUpgrade.id : null');
    if (up && strategy !== 'saver' && strategy !== 'card-only' && g('canAfford(state.draftUpgrade.price)')) {
      buys[up] = (buys[up] || 0) + 1;
      run('buyDraftUpgrade()');
    }
    if (g('state.draftOpen')) run('skipDraft()');
  }
}
function runFull(seed, roundCap, strategy) {
  reseed(seed);
  run('state = freshState();');
  const stats = newStats();
  const picks = {}, buys = {};
  while (!g('state.gameOver') && g('state.round') <= roundCap) {
    const before = snapshot();
    playHand();
    capture(before, stats);
    handleDraft(picks, buys, strategy || 'greedy');
    // A hand that didn't resolve (e.g. balance < minBet) ends the run.
    if (g('state.wins') + g('state.losses') + g('state.pushes') === before.wins + before.losses + before.pushes) break;
  }
  return { stats, picks, buys, rounds: g('state.round'), finalBalance: g('state.balance'),
    survived: !g('state.gameOver') };
}

// --- Report ---
const HANDS = parseInt(process.argv[2] || '1500', 10);
const RUNS = parseInt(process.argv[3] || '150', 10);
const CAP = parseInt(process.argv[4] || '200', 10);
const SEED = 20261231;

console.log(`Simulating ${HANDS} hands per mod, ${RUNS} full runs (cap ${CAP} rounds), seed ${SEED}...`);
const baseline = runIsolation(null, HANDS, SEED);
const mods = g('MODS').map(m => ({ id: m.id, name: m.name, tier: m.tier }));
const rows = mods.map(m => ({ ...m, stats: runIsolation(m.id, HANDS, SEED) }));

const baseWin = 100 * baseline.wins / baseline.hands;
const baseEV = baseline.balanceDelta / baseline.hands;
const baseDop = 100 * dopamine(baseline) / baseline.hands;
console.log(`\nBaseline (plain deck): win ${pct(baseline.wins, baseline.hands)}% · push ${pct(baseline.pushes, baseline.hands)}% · ` +
  `dealer bust ${pct(baseline.dealerBustsAll, baseline.hands)}% · player bust ${pct(baseline.playerBustsAll, baseline.hands)}% · ` +
  `EV $${baseEV.toFixed(2)}/hand · dopamine ${baseDop.toFixed(1)}/100 hands`);
console.log(`Loss causes: bust ${baseline.lossBust} · dealer higher ${baseline.lossDealerHigher} · dealer blackjack ${baseline.lossDealerBJ}\n`);

const pad = (s, n) => String(s).padEnd(n);
console.log(pad('Mod', 16) + pad('Tier', 10) + pad('Win%', 8) + pad('Δpp', 7) + pad('DealerBust%', 13) +
  pad('PlayerBust%', 12) + pad('EV/hand', 9) + pad('Dop/100', 8) + 'Verdict');
rows.sort((a, b) => (100 * b.stats.wins / b.stats.hands) - (100 * a.stats.wins / a.stats.hands));
for (const r of rows) {
  const s = r.stats;
  const win = 100 * s.wins / s.hands;
  const dWin = win - baseWin;
  const ev = s.balanceDelta / s.hands;
  const dop = 100 * dopamine(s) / s.hands;
  const verdict = dWin >= 3 || ev - baseEV >= 2 ? 'STRONG' : dWin <= -1 ? 'WEAK' : 'NEUTRAL';
  console.log(pad(r.name, 16) + pad(r.tier, 10) + pad(win.toFixed(1), 8) + pad((dWin >= 0 ? '+' : '') + dWin.toFixed(1), 7) +
    pad(pct(s.dealerBustsAll, s.hands), 13) + pad(pct(s.playerBustsAll, s.hands), 12) +
    pad('$' + ev.toFixed(2), 9) + pad(dop.toFixed(1), 8) + verdict + (dop >= 20 ? ' · SPICY' : ''));
}

// --- Interaction: upgrades at max level, plain deck (cost vs. reward) ---
console.log('\nUpgrades at max level (plain deck, cost vs. reward):');
console.log(pad('Upgrade', 20) + pad('Tier', 10) + pad('Cost', 8) + pad('Win%', 8) + pad('Δpp', 7) + pad('EV/hand', 9) + pad('EV/$', 8) + pad('StdDev', 8) + 'Verdict');
const upgradeRows = [];
for (const u of g('UPGRADES')) {
  if (['rareHunt', 'legendaryLuck', 'trapDealer', 'luckyCharm', 'goldRush'].includes(u.id)) continue; // draft-only
  const s = runUpgradeIsolation(u.id, HANDS, SEED);
  const win = 100 * s.wins / s.hands;
  const ev = s.balanceDelta / s.hands;
  const cost = u.price * u.max;
  const evPerDollar = (ev - baseEV) / cost;
  const verdict = ev - baseEV >= 2 ? 'STRONG' : ev - baseEV <= -1 ? 'WEAK' : 'NEUTRAL';
  upgradeRows.push({ id: u.id, name: u.name, tier: u.tier, price: u.price, max: u.max, cost, stats: s, evPerDollar });
  console.log(pad(u.name, 20) + pad(u.tier, 10) + pad('$' + cost, 8) + pad(win.toFixed(1), 8) + pad((win - baseWin >= 0 ? '+' : '') + (win - baseWin).toFixed(1), 7) +
    pad('$' + ev.toFixed(2), 9) + pad(evPerDollar.toFixed(4), 8) + pad('$' + stdDev(s).toFixed(1), 8) + verdict);
}

// --- Interaction: mod × upgrade combos (synergy check) ---
// Each combo is compared against the mod alone and the upgrade alone:
// synergy = combo EV − (mod EV + upgrade EV − baseline EV).
console.log('\nCombos (mod on every card + upgrade at max):');
console.log(pad('Combo', 34) + pad('Win%', 8) + pad('Δpp', 7) + pad('EV/hand', 9) + pad('Synergy', 9) + 'Verdict');
const comboRows = [];
const combos = [
  ['curse', 'dealerNemesis'], ['curse', 'highStakes'], ['vampire', 'dealerNemesis'],
  ['vampire', 'highStakes'], ['lucky', 'luckyDraw'], ['lucky', 'peek'],
  ['wild', 'peek'], ['bomb', 'peek'], ['heavy', 'steadyHand'], ['null', 'steadyHand'],
  ['feather', 'steadyHand'], ['inflate', 'steadyHand'], ['double', 'doubleTrouble'],
  ['bigSpender', 'bold'], ['gilded', 'highStakes'], ['marked', 'sharpEye'],
  ['rigged', 'riggedShoe'], ['poison', 'dealerNemesis'], ['crimson', 'dealerNemesis'],
];
const modEV = Object.fromEntries(rows.map(r => [r.id, r.stats.balanceDelta / r.stats.hands]));
const upEV = Object.fromEntries(upgradeRows.map(r => [r.id, r.stats.balanceDelta / r.stats.hands]));
for (const [modId, upId] of combos) {
  const s = runComboIsolation(modId, upId, HANDS, SEED);
  const win = 100 * s.wins / s.hands;
  const ev = s.balanceDelta / s.hands;
  const synergy = ev - (modEV[modId] + upEV[upId] - baseEV);
  const verdict = synergy >= 1 ? 'SYNERGY' : synergy <= -1 ? 'CLASH' : 'ADDITIVE';
  comboRows.push({ mod: modId, upgrade: upId, stats: s, synergy });
  console.log(pad(modId + ' + ' + upId, 34) + pad(win.toFixed(1), 8) + pad((win - baseWin >= 0 ? '+' : '') + (win - baseWin).toFixed(1), 7) +
    pad('$' + ev.toFixed(2), 9) + pad((synergy >= 0 ? '+' : '') + synergy.toFixed(2), 9) + verdict);
}

const fulls = [];
for (let i = 0; i < RUNS; i++) fulls.push(runFull(1000 + i, CAP));
const agg = newStats();
const allPicks = {}, allBuys = {};
let roundsSum = 0, survived = 0, finalSum = 0;
for (const f of fulls) {
  for (const k of Object.keys(f.stats)) agg[k] += f.stats[k];
  for (const k of Object.keys(f.picks)) allPicks[k] = (allPicks[k] || 0) + f.picks[k];
  for (const k of Object.keys(f.buys)) allBuys[k] = (allBuys[k] || 0) + f.buys[k];
  roundsSum += f.rounds; finalSum += f.finalBalance;
  if (f.survived) survived++;
}
const median = (arr) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
console.log(`\nFull runs (${RUNS}): avg rounds ${Math.round(roundsSum / RUNS)} · median rounds ${median(fulls.map(f => f.rounds))} · survived to cap ${survived}/${RUNS} · ` +
  `avg final balance $${Math.round(finalSum / RUNS)}`);
console.log(`Overall: win ${pct(agg.wins, agg.hands)}% · push ${pct(agg.pushes, agg.hands)}% · ` +
  `dealer bust ${pct(agg.dealerBustsAll, agg.hands)}% · player bust ${pct(agg.playerBustsAll, agg.hands)}% · ` +
  `dopamine ${pct(dopamine(agg), agg.hands)} per 100 hands`);
console.log(`Loss causes: bust ${agg.lossBust} (${pct(agg.lossBust, agg.losses)}% of losses) · ` +
  `dealer higher ${agg.lossDealerHigher} (${pct(agg.lossDealerHigher, agg.losses)}%) · ` +
  `dealer blackjack ${agg.lossDealerBJ} (${pct(agg.lossDealerBJ, agg.losses)}%)`);
console.log('Most-picked mods:', Object.entries(allPicks).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}×${v}`).join(' '));
console.log('Most-bought upgrades:', Object.entries(allBuys).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}×${v}`).join(' '));

// Spending strategies: same seeds, different draft behavior. Median rounds
// is the honest difficulty metric (mean final balance is inflated by the
// one run that compounds to millions).
console.log('\nSpending strategies (same seeds):');
const strategyAgg = {};
for (const strategy of ['greedy', 'saver', 'reroll-first', 'card-only']) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(runFull(1000 + i, CAP, strategy));
  const sAgg = newStats();
  for (const f of runs) for (const k of Object.keys(f.stats)) sAgg[k] += f.stats[k];
  const surv = runs.filter(f => f.survived).length;
  strategyAgg[strategy] = { medianRounds: median(runs.map(f => f.rounds)), avgRounds: Math.round(runs.reduce((a, f) => a + f.rounds, 0) / runs.length), survived: surv, winPct: pct(sAgg.wins, sAgg.hands) };
  console.log(`  ${strategy.padEnd(13)} median ${strategyAgg[strategy].medianRounds} rounds · avg ${strategyAgg[strategy].avgRounds} · survived ${surv}/${RUNS} · win ${strategyAgg[strategy].winPct}%`);
}

fs.writeFileSync(__dirname + '/sim-report.json', JSON.stringify({
  handsPerMod: HANDS, fullRuns: RUNS, roundCap: CAP, seed: SEED,
  baseline, mods: rows.map(r => ({ id: r.id, name: r.name, tier: r.tier, stats: r.stats })),
  fullRunsAgg: agg, allPicks, allBuys, strategyAgg,
  upgrades: upgradeRows.map(r => ({ id: r.id, name: r.name, tier: r.tier, price: r.price, max: r.max, cost: r.cost, stats: r.stats, evPerDollar: r.evPerDollar })),
  combos: comboRows.map(r => ({ mod: r.mod, upgrade: r.upgrade, stats: r.stats, synergy: r.synergy })),
}, null, 2));
console.log('\nReport written to sim-report.json');
