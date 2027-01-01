// Headless tests for the dealer-trap rework. Run: node test.js
// Loads data.js + game.js with a DOM stub, then drives the real functions.
const fs = require('fs');
const vm = require('vm');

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
const localStorageStub = (() => {
  const store = new Map();
  return {
    getItem: k => store.has(k) ? store.get(k) : null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
    _store: store,
  };
})();
const sandbox = {
  document: documentStub, location: { reload() {} }, localStorage: localStorageStub,
  console, Math, JSON, Set, Map, Array, Object, Number, String, Boolean,
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(__dirname + '/data.js', 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(__dirname + '/game.js', 'utf8'), sandbox);

const g = (name) => vm.runInContext(name, sandbox);
let testUid = 100000;
const C = (rank, suit = '♠', mods = []) => ({ rank, suit, mods, uid: ++testUid });
let failures = 0;
function check(name, cond) {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name);
  if (!cond) failures++;
}
function setState(patch) {
  vm.runInContext(`Object.assign(state, ${JSON.stringify(patch)})`, sandbox);
}
function setHand(cards) {
  vm.runInContext(`state.hands = ${JSON.stringify(cards)}`, sandbox);
}
function setDealer(cards) {
  vm.runInContext(`state.dealerHand = ${JSON.stringify(cards)}`, sandbox);
}
function dealerValue() { return g('dealerHandValue(state.dealerHand)'); }
function dealerSoft() { return g('dealerIsSoft(state.dealerHand)'); }
function playDealer() {
  // Reset the dealer shoe to a known order so draw counts are deterministic:
  // the last element is drawn first. The first draw is a 2 (safe), the
  // second is a K (busts from 16+), so a double-draw on 16 ends at 4 cards
  // and a single draw on 15 ends at 3 cards.
  vm.runInContext(`state.inHand = true; state.bet = 10; state.balance = 1000; state.round = 1; state.upgrades = {}; state.dealerRevealed = true; state.poisonDrawn = false; state.doubled = false; state.dealerShoe = Array.from({ length: 12 }, (_, i) => ({ rank: i === 11 ? '2' : i === 10 ? 'K' : '3', suit: '♠', mods: [], uid: 9000 + i }));`, sandbox);
  vm.runInContext('dealerPlay()', sandbox);
  return { value: dealerValue(), cards: g('state.dealerHand.length'), inHand: g('state.inHand') };
}
// Resolve a hand directly (no dealerPlay): sets up a clean state, calls
// resolve(outcome), and returns the resulting balance/message. openDraft
// and nextRound are stubbed out so the payout/message are observable
// (resolve() would otherwise open the draft or advance the round).
function resolveHand(patch = {}) {
  vm.runInContext(`Object.assign(state, { inHand: true, bet: 10, balance: 1000, round: 1, upgrades: {}, doubled: false, dealerRevealed: true, triggered: new Set(), wins: 0, losses: 0, pushes: 0 }, ${JSON.stringify(patch)})`, sandbox);
  vm.runInContext(`(() => { const _od = openDraft, _nr = nextRound; openDraft = () => {}; nextRound = () => {}; resolve(${JSON.stringify(patch.outcome || 'stand')}); openDraft = _od; nextRound = _nr; })()`, sandbox);
  return { balance: g('state.balance'), message: g('state.message') };
}

// --- Dealer value traps ---
setHand([C('2', '♠', ['null'])]); setDealer([C('K'), C('9')]);
check('Null: K+9 = 10 (face = 1)', dealerValue() === 10);
setHand([C('2', '♠', ['royal'])]); setDealer([C('K'), C('9')]);
check('Royal: K+9 = 20', dealerValue() === 20);
setHand([C('2', '♠', ['aceUp'])]); setDealer([C('A'), C('10')]);
check('Ace Up: A+10 = 22 (bust)', dealerValue() === 22);
setHand([C('2', '♠', ['aceUp'])]); setDealer([C('A'), C('7')]);
check('Ace Up: A+7 = 19', dealerValue() === 19);
setHand([C('2', '♠', ['aceLow'])]); setDealer([C('A'), C('9')]);
check('Ace Low: A+9 = 10', dealerValue() === 10);
check('Ace Low: hand is hard', dealerSoft() === false);
setHand([C('2', '♠', ['jinx'])]); setDealer([C('10'), C('9')]);
check('Jinx: 10+9 = 10 (10s = 1)', dealerValue() === 10);
setHand([C('2', '♠', ['jinx'])]); setDealer([C('A'), C('9')]);
check('Jinx: aces unchanged (A+9 = 20)', dealerValue() === 20);
setHand([C('2', '♠', ['poison'])]); setDealer([C('K'), C('9')]);
check('Poison: no longer changes card values (K+9 = 19)', dealerValue() === 19);
setHand([C('2', '♠', ['snare'])]); setDealer([C('10'), C('9')]);
check('Snare: 10+9 = 20 (10s = 11)', dealerValue() === 20);
setHand([C('2', '♠', ['snare'])]); setDealer([C('K'), C('9')]);
check('Snare: face cards unchanged (K+9 = 19)', dealerValue() === 19);
setHand([C('2', '♠', ['aceUp', 'aceLow'])]); setDealer([C('A'), C('9')]);
check('Ace Up + Ace Low: ace = 1 (first trap wins)', dealerValue() === 10);
setHand([C('2', '♠', ['crimson'])]); setDealer([C('4', '♥'), C('8', '♠'), C('7', '♦')]);
check('Crimson: 4♥+8♠+7♦ = 2+8+5 = 15', dealerValue() === 15);
check('Crimson: dealerMath shows trap values', g('dealerMath(state.dealerHand, false)') === '4♥ (2) + 8♠ (8) + 7♦ (5) = 15');
setHand([C('2', '♠', ['crimson'])]); setDealer([C('9', '♥'), C('K', '♦')]);
check('Crimson: red face card counts 1 (9♥+K♦ = 7+1 = 8)', dealerValue() === 8);
setHand([C('2', '♠', ['crimson', 'null'])]); setDealer([C('K', '♥'), C('9')]);
check('Crimson + Null: face trap wins over Crimson (K♥+9 = 1+9 = 10)', dealerValue() === 10);
setHand([C('2', '♠', ['crimson'])]); setDealer([C('A', '♥'), C('9')]);
check('Crimson: red ace stays 11 (A♥+9 = 11+9 = 20)', dealerValue() === 20);
setHand([C('2', '♠', ['royal'])]); setDealer([C('K'), C('9')]);
check('dealerMath shows Royal trap values', g('dealerMath(state.dealerHand, false)') === 'K♠ (11) + 9♠ (9) = 20');
setHand([C('2', '♠', ['aceUp'])]); setDealer([C('A'), C('10')]);
check('dealerMath shows Ace Up bust', g('dealerMath(state.dealerHand, false)') === 'A♠ (12) + 10♠ (10) = 22');
setHand([C('2', '♠', ['crimson'])]); setDealer([C('4', '♥'), C('8', '♠')]);
check('dealerMath hides hole card', g('dealerMath(state.dealerHand, true)') === '4♥ (2) + 🂠 (?) = ?');
check('Crimson is a dealer trap', g('TRAP_MODS.includes("crimson")'));
check('Crimson no longer changes player card values', g('handValue([{rank:"4",suit:"♥",mods:["crimson"],uid:1}])') === 4);

// --- Dealer play rules ---
setHand([C('2', '♠', ['feather'])]); setDealer([C('10'), C('7')]);
let r = playDealer();
check('Low Card: stands on hard 17 (no low card)', r.value === 17 && r.cards === 2 && r.inHand === false);
setHand([C('2', '♠', ['feather'])]); setDealer([C('10'), C('6')]);
r = playDealer();
check('Low Card: stands on 16 with a low card', r.value === 16 && r.cards === 2);
setHand([C('2', '♠', ['feather'])]); setDealer([C('9'), C('7')]);
r = playDealer();
check('Low Card: hits 16 without a low card', r.cards > 2);
setHand([C('2', '♠', ['feather'])]); setDealer([C('10'), C('5'), C('2')]);
r = playDealer();
check('Low Card: hits hard 17 with a low card', r.cards > 3);
setHand([C('2', '♠', ['feather'])]); setDealer([C('A'), C('6')]);
r = playDealer();
check('Low Card: hits soft 17 with a low card', r.cards > 2);
setHand([C('2', '♠', ['heavy'])]); setDealer([C('A'), C('6')]);
r = playDealer();
check('Soft 17: hits soft 17', r.cards > 2);
setHand([C('2', '♠', ['inflate'])]); setDealer([C('10'), C('6')]);
r = playDealer();
check('Inflate: draws 2 cards when hitting on 16', r.cards >= 4);
setHand([C('2', '♠', ['inflate'])]); setDealer([C('10'), C('5')]);
r = playDealer();
check('Inflate: draws 1 card when hitting on 15', r.cards === 3);
check('No boss rounds: dealer stands on hard 17 on round 5', (() => {
  vm.runInContext(`state.round = 5;`, sandbox);
  setHand([C('2', '♠')]); setDealer([C('10'), C('7')]);
  const rr = playDealer();
  vm.runInContext(`state.round = 1;`, sandbox);
  return rr.value === 17 && rr.cards === 2;
})());
setHand([C('2', '♠', ['poison'])]); setDealer([C('10'), C('7')]);
r = playDealer();
check('Poison: forces one extra card on a stand (17 -> 3 cards)', r.cards === 3);
setHand([C('2', '♠', ['deflate'])]); setDealer([C('10'), C('6')]);
r = playDealer();
check('Deflate: stands on 16', r.value === 16 && r.cards === 2);
setHand([C('2', '♠', ['double'])]); setDealer([C('10'), C('5')]);
r = playDealer();
check('Double: draws 2 per hit (15 -> 4 cards)', r.cards === 4);

// --- Draw luck ---
// Force the luck roll to always succeed (Math.random() < chance) by
// stubbing Math.random to 0, then restore it.
function withLuck(fn) {
  return vm.runInContext(`(() => { const _r = Math.random; Math.random = () => 0; try { return (${fn})(); } finally { Math.random = _r; } })()`, sandbox);
}
check('Lucky Draw Lv1: chance is 15%', g('(() => { state.upgrades = { luckyDraw: 1 }; return luckChance(); })()') === 0.15);
check('Lucky mod in hand adds 15%', g('(() => { state.upgrades = {}; state.hands = [{ rank: "2", suit: "♠", mods: ["lucky"], uid: 1 }]; return luckChance(); })()') === 0.15);
check('No luck sources: chance is 0', g('(() => { state.upgrades = {}; state.hands = []; return luckChance(); })()') === 0);
check('Lucky Draw Lv3 + Lucky mod: chance is 60%', g('(() => { state.upgrades = { luckyDraw: 3 }; state.hands = [{ rank: "2", suit: "♠", mods: ["lucky"], uid: 1 }]; return luckChance(); })()') === 0.6);
check('luckCard: 10 + 6 needs a 5', withLuck('() => luckCard([{ rank: "10", suit: "♠", mods: [], uid: 1 }, { rank: "6", suit: "♠", mods: [], uid: 2 }], handValue).rank') === '5');
check('luckCard: 10 + 10 needs an ace', withLuck('() => luckCard([{ rank: "10", suit: "♠", mods: [], uid: 1 }, { rank: "10", suit: "♠", mods: [], uid: 2 }], handValue).rank') === 'A');
check('luckCard: 10 + 9 needs a 2', withLuck('() => luckCard([{ rank: "10", suit: "♠", mods: [], uid: 1 }, { rank: "9", suit: "♠", mods: [], uid: 2 }], handValue).rank') === '2');
check('luckCard: no luck source returns null', g('(() => { state.upgrades = {}; state.hands = []; return luckCard([{ rank: "10", suit: "♠", mods: [], uid: 1 }], handValue); })()') === null);
check('luckCard: bust hand returns null', g('(() => { state.upgrades = { luckyDraw: 3 }; return luckCard([{ rank: "10", suit: "♠", mods: [], uid: 1 }, { rank: "10", suit: "♠", mods: [], uid: 2 }, { rank: "5", suit: "♠", mods: [], uid: 3 }], handValue); })()') === null);
check('luckCard: 21 already returns null', g('(() => { state.upgrades = { luckyDraw: 3 }; return luckCard([{ rank: "10", suit: "♠", mods: [], uid: 1 }, { rank: "A", suit: "♠", mods: [], uid: 2 }], handValue); })()') === null);
check('drawPlayer: luck makes exactly 21', withLuck('() => { state.upgrades = { luckyDraw: 1 }; state.hands = [{ rank: "10", suit: "♠", mods: [], uid: 1 }, { rank: "6", suit: "♠", mods: [], uid: 2 }]; state.shoe = [{ rank: "2", suit: "♠", mods: [], uid: 3 }]; const c = drawPlayer(); return handValue(state.hands) === 21 && c.rank === "5"; }') === true);
check('drawPlayer: no luck source draws from the shoe', g('(() => { state.upgrades = {}; state.hands = [{ rank: "10", suit: "♠", mods: [], uid: 1 }]; state.shoe = Array.from({ length: 12 }, (_, i) => ({ rank: "2", suit: "♠", mods: [], uid: 100 + i })); const c = drawPlayer(); return c.rank === "2" && state.shoe.length === 11; })()') === true);
check('drawDealer: luck is player-only, dealer draws from the shoe', withLuck('() => { state.upgrades = { luckyDraw: 1 }; state.dealerHand = [{ rank: "10", suit: "♠", mods: [], uid: 1 }, { rank: "6", suit: "♠", mods: [], uid: 2 }]; state.dealerFirstDrawn = true; state.dealerShoe = Array.from({ length: 12 }, (_, i) => ({ rank: i === 11 ? "2" : "3", suit: "♠", mods: [], uid: 100 + i })); const c = drawDealer(); return c.rank === "2" && dealerHandValue(state.dealerHand) === 18; }') === true);
check('Double Trouble: second card only when the first leaves 16 or below', vm.runInContext(`(() => {
  const run = (first, second) => {
    state = freshState(); state.upgrades.doubleTrouble = 1;
    state.inHand = true; state.canDouble = true; state.balance = 100; state.bet = 10;
    state.hands = [{ rank: '10', suit: '♠', mods: [], uid: 1 }, { rank: '5', suit: '♠', mods: [], uid: 2 }];
    // Shoe pops from the end: first draw is the first arg, second is the second arg.
    // Keep >= 10 cards so drawFrom does not reshuffle.
    state.shoe = Array.from({ length: 12 }, (_, i) => ({ rank: i === 11 ? first : i === 10 ? second : '3', suit: '♠', mods: [], uid: 100 + i }));
    state.dealerHand = [{ rank: '9', suit: '♠', mods: [], uid: 5 }];
    const orig = openDraft; openDraft = () => {}; const origN = nextRound; nextRound = () => {};
    doubleDown(); openDraft = orig; nextRound = origN;
    return state.hands.length;
  };
  return run('A', '2') === 4 && run('5', '2') === 3 && run('K', '2') === 3;
})()`, sandbox));
check('Safety Net save on hit ends the hand (dealer plays against 21)', vm.runInContext(`(() => {
  state = freshState(); state.upgrades = {}; state.inHand = true; state.canDouble = true;
  state.balance = 990; state.bet = 10; state.round = 1;
  state.hands = [{ rank: '10', suit: '♠', mods: ['safetyNet'], uid: 1 }, { rank: '6', suit: '♠', mods: [], uid: 2 }];
  state.shoe = Array.from({ length: 12 }, (_, i) => ({ rank: i === 11 ? 'K' : '3', suit: '♠', mods: [], uid: 100 + i }));
  state.dealerHand = [{ rank: '9', suit: '♠', mods: [], uid: 5 }, { rank: '7', suit: '♠', mods: [], uid: 6 }];
  state.dealerShoe = Array.from({ length: 12 }, (_, i) => ({ rank: i === 11 ? '2' : '3', suit: '♠', mods: [], uid: 200 + i }));
  const _od = openDraft, _nr = nextRound; openDraft = () => {}; nextRound = () => {};
  hit(); openDraft = _od; nextRound = _nr;
  return !state.inHand && state.safetyNetSaved && state.hands.length === 3 && state.dealerHand.length === 3 && state.balance === 1010;
})()`, sandbox));
check('Safety Net save on double ends the hand (no extra draws)', vm.runInContext(`(() => {
  state = freshState(); state.upgrades = {}; state.inHand = true; state.canDouble = true;
  state.balance = 100; state.bet = 10; state.round = 1;
  state.hands = [{ rank: '10', suit: '♠', mods: ['safetyNet'], uid: 1 }, { rank: '6', suit: '♠', mods: [], uid: 2 }];
  state.shoe = Array.from({ length: 12 }, (_, i) => ({ rank: i === 11 ? 'K' : '3', suit: '♠', mods: [], uid: 100 + i }));
  state.dealerHand = [{ rank: '9', suit: '♠', mods: [], uid: 5 }, { rank: '7', suit: '♠', mods: [], uid: 6 }];
  state.dealerShoe = Array.from({ length: 12 }, (_, i) => ({ rank: i === 11 ? '2' : '3', suit: '♠', mods: [], uid: 200 + i }));
  const _od = openDraft, _nr = nextRound; openDraft = () => {}; nextRound = () => {};
  doubleDown(); openDraft = _od; nextRound = _nr;
  return !state.inHand && state.safetyNetSaved && state.hands.length === 3 && state.balance === 130;
})()`, sandbox));
check('Hitting to exactly 21 ends the hand (dealer plays)', vm.runInContext(`(() => {
  state = freshState(); state.upgrades = {}; state.inHand = true; state.canDouble = true;
  state.balance = 990; state.bet = 10; state.round = 1;
  state.hands = [{ rank: '10', suit: '♠', mods: [], uid: 1 }, { rank: '6', suit: '♠', mods: [], uid: 2 }];
  state.shoe = Array.from({ length: 12 }, (_, i) => ({ rank: i === 11 ? '5' : '3', suit: '♠', mods: [], uid: 100 + i }));
  state.dealerHand = [{ rank: '9', suit: '♠', mods: [], uid: 5 }, { rank: '7', suit: '♠', mods: [], uid: 6 }];
  state.dealerShoe = Array.from({ length: 12 }, (_, i) => ({ rank: i === 11 ? '2' : '3', suit: '♠', mods: [], uid: 200 + i }));
  const _od = openDraft, _nr = nextRound; openDraft = () => {}; nextRound = () => {};
  hit(); openDraft = _od; nextRound = _nr;
  return !state.inHand && state.hands.length === 3 && state.balance === 1010;
})()`, sandbox));
check('Wild filling to 21 ends the hand', vm.runInContext(`(() => {
  state = freshState(); state.upgrades = {}; state.inHand = true; state.canDouble = true;
  state.balance = 990; state.bet = 10; state.round = 1;
  state.hands = [{ rank: '5', suit: '♠', mods: [], uid: 1 }, { rank: '2', suit: '♠', mods: ['wild'], uid: 2 }];
  state.shoe = Array.from({ length: 12 }, (_, i) => ({ rank: i === 11 ? '6' : '3', suit: '♠', mods: [], uid: 100 + i }));
  state.dealerHand = [{ rank: '9', suit: '♠', mods: [], uid: 5 }, { rank: '7', suit: '♠', mods: [], uid: 6 }];
  state.dealerShoe = Array.from({ length: 12 }, (_, i) => ({ rank: i === 11 ? '2' : '3', suit: '♠', mods: [], uid: 200 + i }));
  const _od = openDraft, _nr = nextRound; openDraft = () => {}; nextRound = () => {};
  hit(); openDraft = _od; nextRound = _nr;
  return !state.inHand && state.hands.length === 3 && handValue(state.hands) === 21;
})()`, sandbox));
check('Luck draw leaves the shoe untouched and Peek still shows the top card', withLuck('() => { state.upgrades = { luckyDraw: 1 }; state.hands = [{ rank: "10", suit: "♠", mods: [], uid: 1 }, { rank: "6", suit: "♠", mods: [], uid: 2 }]; state.shoe = Array.from({ length: 12 }, (_, i) => ({ rank: "2", suit: "♠", mods: [], uid: 100 + i })); const c = drawPlayer(); return c.rank === "5" && state.shoe.length === 12 && peekCard("shoe").rank === "2" && state.lastDrawLuck === true; }') === true);
check('Peek shows the next card even with only one card left in the shoe', vm.runInContext(`state = freshState(); state.shoe = [{ rank: '7', suit: '♠', mods: [], uid: 1 }]; peekCard('shoe').rank === '7'`, sandbox));
check('drawFrom draws the last card before reshuffling', vm.runInContext(`(() => { state = freshState(); state.shoe = [{ rank: '7', suit: '♠', mods: [], uid: 1 }]; const drawn = drawFrom(state.deck, 'shoe'); return drawn.rank === '7' && state.shoe.length === 0; })()`, sandbox));
check('A shoe draw clears the luck flag', withLuck('() => { state.upgrades = { luckyDraw: 1 }; state.hands = [{ rank: "10", suit: "♠", mods: [], uid: 1 }, { rank: "6", suit: "♠", mods: [], uid: 2 }]; state.shoe = Array.from({ length: 12 }, (_, i) => ({ rank: "2", suit: "♠", mods: [], uid: 100 + i })); drawPlayer(); const wasLuck = state.lastDrawLuck; state.upgrades = {}; drawPlayer(); return wasLuck === true && state.lastDrawLuck === false; }') === true);
check('Luck chance and picked-on-luck note render on their own line, not Peek', vm.runInContext(`(() => {
  state = freshState(); state.upgrades = { luckyDraw: 1, peek: 1 }; state.inHand = true;
  state.hands = [{ rank: '10', suit: '♠', mods: [], uid: 1 }, { rank: '6', suit: '♠', mods: [], uid: 2 }];
  state.shoe = Array.from({ length: 12 }, (_, i) => ({ rank: '2', suit: '♠', mods: [], uid: 100 + i }));
  state.lastDrawLuck = true;
  render();
  return document.getElementById('playerLuck').innerHTML.includes('15% chance') &&
    document.getElementById('playerLuck').innerHTML.includes('Last card was picked on luck') &&
    !document.getElementById('playerPeek').innerHTML.includes('chance');
})()`, sandbox));
check('Hit and Double are disabled on a 21', vm.runInContext(`(() => {
  state = freshState(); state.inHand = true; state.canDouble = true; state.balance = 1000; state.bet = 10;
  state.hands = [{ rank: '10', suit: '♠', mods: [], uid: 1 }, { rank: '6', suit: '♠', mods: [], uid: 2 }, { rank: '5', suit: '♠', mods: [], uid: 3 }];
  render();
  return document.getElementById('hitBtn').disabled === true && document.getElementById('doubleBtn').disabled === true;
})()`, sandbox));
check('Hit stays enabled below 21', vm.runInContext(`(() => {
  state = freshState(); state.inHand = true; state.canDouble = true; state.balance = 1000; state.bet = 10;
  state.hands = [{ rank: '10', suit: '♠', mods: [], uid: 1 }, { rank: '6', suit: '♠', mods: [], uid: 2 }, { rank: '4', suit: '♠', mods: [], uid: 3 }];
  render();
  return document.getElementById('hitBtn').disabled === false;
})()`, sandbox));
check('Lucky Draw is a rare upgrade at $300', g('(() => { const u = upgradeById("luckyDraw"); return u.tier === "rare" && u.price === 300 && u.max === 3; })()'));
check('Lucky is a rare mod', g('(() => { const m = modById("lucky"); return m.tier === "rare" && m.applies(); })()'));
setHand([C('2', '♠', ['hex'])]); setDealer([C('10'), C('7')]);
r = playDealer();
check('Hex: hits hard 17', r.cards > 2);
setHand([C('2', '♠', ['curse'])]); setDealer([C('10'), C('7')]);
r = playDealer();
check('Curse: dealer busts', r.value > 21);
setHand([C('2', '♠', ['curse'])]); setDealer([C('A'), C('6')]);
r = playDealer();
check('Curse: busts even from soft 17', r.value > 21);

// --- Rigged: first dealer card is 2-6 when player holds Rigged ---
vm.runInContext(`state = freshState(); state.balance = 1000; state.minBet = 10; state.deck = standardDeck();`, sandbox);
vm.runInContext(`state.deck.find(c => c.rank === '2' && c.suit === '♠').mods.push('rigged');`, sandbox);
// Force the player's first draw to be the Rigged 2♠ (drawFrom pops from the end).
vm.runInContext(`const riggedCard = state.deck.find(c => c.rank === '2' && c.suit === '♠'); const filler = state.deck.find(c => c.rank === '3' && c.suit === '♥'); state.shoe = shuffle(state.deck.filter(c => c !== riggedCard && c !== filler)); state.shoe.push(filler, riggedCard); state.dealerShoe = shuffle(standardDeck());`, sandbox);
vm.runInContext('deal()', sandbox);
const firstDealer = g('state.dealerHand[0].rank');
check('Rigged: dealer first card is 2-6 (got ' + firstDealer + ')', ['2', '3', '4', '5', '6'].includes(firstDealer));

// --- Draft: legendary Curse is offered, and all nine reworked mods are traps ---
const trapIds = g('TRAP_MODS');
check('TRAP_MODS includes all nine reworked mods',
  ['heavy', 'feather', 'double', 'null', 'royal', 'aceUp', 'aceLow', 'deflate', 'inflate'].every(id => trapIds.includes(id)));
check('TRAP_MODS includes curse', trapIds.includes('curse'));
check('Curse is legendary', g('modById("curse").tier') === 'legendary');
check('Safety Net is legendary', g('modById("safetyNet").tier') === 'legendary');
check('Double, Rigged, Ace Up, Wild, Bomb, Mirror, Chameleon, Joker, Poison are epic',
  ['double', 'rigged', 'aceUp', 'wild', 'bomb', 'mirror', 'chameleon', 'joker', 'poison']
    .every(id => g(`modById("${id}").tier`) === 'epic'));
check('Null, Ace Low, Gilded, Vampire, Big Spender, Jinx, Snare, Hex, Crimson are rare',
  ['null', 'aceLow', 'gilded', 'vampire', 'bigSpender', 'jinx', 'snare', 'hex', 'crimson']
    .every(id => g(`modById("${id}").tier`) === 'rare'));
check('Soft 17, Low Card, Royal, Deflate, Lucky 7, Marked, Inflate are common',
  ['heavy', 'feather', 'royal', 'deflate', 'lucky7', 'marked', 'inflate']
    .every(id => g(`modById("${id}").tier`) === 'common'));
check('All mods use a valid tier',
  g('MODS.every(m => ["common","rare","epic","legendary"].includes(m.tier))'));
check('All upgrades use a valid tier and price matches tier',
  g(`UPGRADES.every(u => (u.tier === 'common' && u.price === 150) || (u.tier === 'rare' && u.price === 300) || (u.tier === 'epic' && u.price === 600) || (u.tier === 'legendary' && u.price === 1200))`));
check('Second Chance is legendary $1200', g('upgradeById("secondChance").tier') === 'legendary' && g('upgradeById("secondChance").price') === 1200);
check('Greedy, Steady Hand, Insurance, Double Trouble, Dealer\'s Nemesis, Legendary Luck are epic $600',
  ['greedy', 'steadyHand', 'insurance', 'doubleTrouble', 'dealerNemesis', 'legendaryLuck']
    .every(id => g(`upgradeById("${id}").tier`) === 'epic' && g(`upgradeById("${id}").price`) === 600));
check('Rare Hunt and Trap Dealer are rare $300',
  ['rareHunt', 'trapDealer'].every(id => g(`upgradeById("${id}").tier`) === 'rare' && g(`upgradeById("${id}").price`) === 300));
const draftCounts = vm.runInContext(`(() => {
  state = freshState();
  const counts = {};
  for (let n = 0; n < 20000; n++) {
    const m = weightedMod({ rank: '5', suit: '♠', mods: [] });
    counts[m.id] = (counts[m.id] || 0) + 1;
  }
  return counts;
})()`, sandbox);
check('Draft weights: common 16, rare 4, epic 2, legendary 1 (feather > null > double > curse)',
  draftCounts.feather > draftCounts.null && draftCounts.null > draftCounts.double && draftCounts.double > draftCounts.curse);
check('Rare Hunt doubles rare/epic odds (rare share rises)',
  vm.runInContext(`(() => {
    state = freshState();
    const share = () => {
      let rare = 0;
      for (let n = 0; n < 20000; n++) if (weightedMod({ rank: '5', suit: '♠', mods: [] }).tier === 'rare') rare++;
      return rare / 20000;
    };
    const base = share();
    state.upgrades.rareHunt = 1;
    return share() > base * 1.1;
  })()`, sandbox));
check('Legendary Luck doubles legendary odds (legendary share rises)',
  vm.runInContext(`(() => {
    state = freshState();
    const share = () => {
      let leg = 0;
      for (let n = 0; n < 20000; n++) if (weightedMod({ rank: '5', suit: '♠', mods: [] }).tier === 'legendary') leg++;
      return leg / 20000;
    };
    const base = share();
    state.upgrades.legendaryLuck = 1;
    return share() > base * 1.2;
  })()`, sandbox));
check('No self-value mods remain (heavy/feather/double/null/royal/aceUp/aceLow/deflate/inflate are traps)',
  ['heavy', 'feather', 'double', 'null', 'royal', 'aceUp', 'aceLow', 'deflate', 'inflate'].every(id => trapIds.includes(id)));
check('naiveValue ignores trap mods (Soft 17 5 stays 5)',
  vm.runInContext(`naiveValue({rank:'5', suit:'♠', mods:['heavy']}, [{rank:'5', suit:'♠', mods:['heavy']}], 0)`, sandbox) === 5);

// --- Draft spend cap: never drop below the next round's min bet ---
check('nextMinBet: 10 -> 11 at base growth', vm.runInContext(`state = freshState(); nextMinBet()`, sandbox) === 11);
check('nextMinBet: High Roller slows growth (10 -> 11)', vm.runInContext(`state = freshState(); state.upgrades.highRoller = 1; nextMinBet()`, sandbox) === 11);
check('nextMinBet: High Stakes speeds growth (10 -> 13)', vm.runInContext(`state = freshState(); state.upgrades.highStakes = 1; nextMinBet()`, sandbox) === 13);
check('nextRound uses nextMinBet', vm.runInContext(`state = freshState(); state.balance = 1000; nextRound(); state.minBet`, sandbox) === 11);
check('canAfford: spending down to exactly 3x the next min bet is allowed',
  vm.runInContext(`state = freshState(); state.balance = 100; canAfford(67)`, sandbox) === true);
check('canAfford: spending below 3x the next min bet is blocked',
  vm.runInContext(`state = freshState(); state.balance = 100; canAfford(68)`, sandbox) === false);
check('buyDraftUpgrade blocked when it would break the reserve',
  vm.runInContext(`state = freshState(); state.draftOpen = true; state.draftBought = false; state.draftUpgrade = upgradeById('goldRush'); state.balance = 332; buyDraftUpgrade(); state.balance`, sandbox) === 332);
check('buyDraftUpgrade allowed when the reserve survives',
  vm.runInContext(`state = freshState(); state.draftOpen = true; state.draftBought = false; state.draftUpgrade = upgradeById('goldRush'); state.balance = 333; buyDraftUpgrade(); state.balance`, sandbox) === 33);
check('rerollDraft blocked when it would break the reserve',
  vm.runInContext(`state = freshState(); state.draftOpen = true; state.balance = 57; state.rerolls = 0; rerollDraft(); state.balance + ':' + state.rerolls`, sandbox) === '57:0');
check('rerollDraft allowed when the reserve survives',
  vm.runInContext(`state = freshState(); state.draftOpen = true; state.balance = 58; state.rerolls = 0; rerollDraft(); state.balance + ':' + state.rerolls`, sandbox) === '33:1');

// --- Draft odds display ---
check('draftOdds: percentages sum to ~100 and common > rare > epic > legendary',
  vm.runInContext(`(() => { state = freshState(); const o = draftOdds(); const sum = o.pct.common + o.pct.rare + o.pct.epic + o.pct.legendary; return Math.abs(sum - 100) < 0.2 && o.pct.common > o.pct.rare && o.pct.rare > o.pct.epic && o.pct.epic > o.pct.legendary; })()`, sandbox));
check('draftOdds: common is the largest share on a fresh deck (over half)',
  vm.runInContext(`state = freshState(); draftOdds().pct.common`, sandbox) > 50);
check('draftOdds: no modifiers on a fresh run',
  vm.runInContext(`state = freshState(); draftOdds().modifiers.length`, sandbox) === 0);
check('draftOdds: lists active rarity modifiers',
  vm.runInContext(`state = freshState(); state.upgrades.rareHunt = 1; state.upgrades.legendaryLuck = 2; draftOdds().modifiers.join(' ')`, sandbox).includes('Rare Hunt') &&
  vm.runInContext(`state = freshState(); state.upgrades.rareHunt = 1; state.upgrades.legendaryLuck = 2; draftOdds().modifiers.join(' ')`, sandbox).includes('Legendary Luck Lv2'));
check('renderDraft shows the 3x reserve in the spendable line',
  vm.runInContext(`state = freshState(); state.balance = 100; state.draftOpen = true; state.draftOptions = []; state.draftUpgrade = null; renderDraft(); document.getElementById('draftBalance').textContent`, sandbox).includes('Spendable: $67'));
check('renderDraft shows balance and roll odds',
  vm.runInContext(`state = freshState(); state.balance = 500; state.draftOpen = true; state.draftOptions = [{ card: { rank: '5', suit: '♠', mods: [], uid: 1 }, mod: modById('feather') }]; state.draftUpgrade = upgradeById('goldRush'); renderDraft(); document.getElementById('draftBalance').textContent + '|' + document.getElementById('draftOdds').textContent`, sandbox).includes('Balance: $500') &&
  vm.runInContext(`state = freshState(); state.balance = 500; state.draftOpen = true; state.draftOptions = [{ card: { rank: '5', suit: '♠', mods: [], uid: 1 }, mod: modById('feather') }]; state.draftUpgrade = upgradeById('goldRush'); renderDraft(); document.getElementById('draftOdds').textContent`, sandbox).includes('Roll odds:'));

// --- Upgrade max levels: maxed upgrades leave the draft pool ---
check('Every upgrade has a positive integer max level',
  vm.runInContext(`UPGRADES.every(u => Number.isInteger(u.max) && u.max >= 1)`, sandbox));
check('pickDraftUpgrade returns null when every upgrade is maxed',
  vm.runInContext(`state = freshState(); UPGRADES.forEach(u => state.upgrades[u.id] = u.max); pickDraftUpgrade()`, sandbox) === null);
check('pickDraftUpgrade never offers a maxed upgrade',
  vm.runInContext(`state = freshState(); state.upgrades.sharpEye = 1; let bad = 0; for (let i = 0; i < 200; i++) { if (pickDraftUpgrade() && pickDraftUpgrade().id === 'sharpEye') bad++; } bad`, sandbox) === 0);
check('buyDraftUpgrade blocked at max level',
  vm.runInContext(`state = freshState(); state.draftOpen = true; state.draftBought = false; state.draftUpgrade = upgradeById('sharpEye'); state.upgrades.sharpEye = 1; state.balance = 1000; buyDraftUpgrade(); state.balance + ':' + state.upgrades.sharpEye`, sandbox) === '1000:1');
check('buyDraftUpgrade allowed below max level',
  vm.runInContext(`state = freshState(); state.draftOpen = true; state.draftBought = false; state.draftUpgrade = upgradeById('sharpEye'); state.balance = 1000; buyDraftUpgrade(); state.balance + ':' + state.upgrades.sharpEye`, sandbox) === '850:1');

// --- Deck grey-out: played cards tracked until reshuffle ---
check('drawFrom marks the drawn player card as played',
  vm.runInContext(`state = freshState(); state.shoe = state.deck.slice(0, 12); const c = drawFrom(state.deck, 'shoe'); state.played.has(c.uid) && state.played.size === 1`, sandbox));
check('Reshuffling the player shoe clears the played set',
  vm.runInContext(`state = freshState(); state.shoe = state.deck.slice(0, 12); drawFrom(state.deck, 'shoe'); state.shoe = []; const drawn = drawFrom(state.deck, 'shoe'); state.played.size === 1 && state.played.has(drawn.uid)`, sandbox));
check('Dealer shoe reshuffle does not clear the player played set',
  vm.runInContext(`state = freshState(); state.played = new Set([42]); state.dealerShoe = [state.deck[0]]; drawFrom(state.deck, 'dealerShoe'); state.played.has(42)`, sandbox));
check('Rigged Shoe Lv1 nextRound clears played and the shoe',
  vm.runInContext(`state = freshState(); state.upgrades.riggedShoe = 1; state.played = new Set([42]); state.shoe = [state.deck[0]]; state.balance = 1000; nextRound(); state.played.size === 0 && state.shoe.length === 0`, sandbox));

// --- Ace Up: aces locked to 12, so A+6 is hard 18, not soft 17 ---
setHand([C('2', '♠', ['aceUp'])]); setDealer([C('A'), C('6')]);
check('Ace Up: A+6 = 18 and is hard (not soft)', dealerValue() === 18 && dealerSoft() === false);
setHand([C('2', '♠', [])]); setDealer([C('A'), C('6')]);
check('No trap: A+6 = 17 and is soft', dealerValue() === 17 && dealerSoft() === true);
setHand([C('2', '♠', ['aceUp'])]); setDealer([C('A'), C('6')]);
r = playDealer();
check('Ace Up: dealer stands on hard 18 (2 cards)', r.value === 18 && r.cards === 2);
check('Ace Up desc says aces are locked to 12', g('modById("aceUp").desc').includes('locked to 12'));

// --- Wild preview: fills to 21 when safe, 10/1 otherwise ---
check('Wild preview fills to 21 when others total 10',
  vm.runInContext(`modById('wild').preview({rank:'5',suit:'♠',mods:['wild']}, [{rank:'5',suit:'♠',mods:['wild']},{rank:'10',suit:'♥',mods:[]}], 0)`, sandbox) === 'fills your hand to 21 (others total 10)');
check('Wild preview falls back to 10/1 when filling would bust',
  vm.runInContext(`modById('wild').preview({rank:'5',suit:'♠',mods:['wild']}, [{rank:'5',suit:'♠',mods:['wild']},{rank:'K',suit:'♥',mods:[]},{rank:'9',suit:'♦',mods:[]}], 0)`, sandbox) === '10, or 1 if 10 would bust you');
check('Wild preview falls back for a lone card',
  vm.runInContext(`modById('wild').preview({rank:'5',suit:'♠',mods:['wild']}, [{rank:'5',suit:'♠',mods:['wild']}], 0)`, sandbox) === '10, or 1 if 10 would bust you');

// --- Draft flow: picking a card keeps the draft open for the upgrade ---
check('pickDraft keeps the draft open and marks the card picked',
  vm.runInContext(`state = freshState(); state.balance = 1000; state.draftOpen = true; state.draftPicked = false; state.draftPickedIndex = -1; state.draftBought = false;
    state.draftOptions = [{ card: { rank: '5', suit: '♠', mods: [], uid: 1 }, mod: modById('feather') }];
    state.draftUpgrade = upgradeById('goldRush');
    pickDraft(0);
    state.draftOpen + ':' + state.draftPicked + ':' + state.draftPickedIndex + ':' + state.draftOptions[0].card.mods.join(',') + ':' + document.getElementById('draftOverlay').hidden`, sandbox) === 'true:true:0:feather:false');
check('pickDraft cannot pick twice',
  vm.runInContext(`state = freshState(); state.balance = 1000; state.draftOpen = true; state.draftPicked = false; state.draftPickedIndex = -1; state.draftBought = false;
    state.draftOptions = [{ card: { rank: '5', suit: '♠', mods: [], uid: 1 }, mod: modById('feather') }];
    state.draftUpgrade = upgradeById('goldRush');
    pickDraft(0); pickDraft(0);
    state.draftOptions[0].card.mods.length`, sandbox) === 1);
check('rerollDraft is blocked after picking a card',
  vm.runInContext(`state = freshState(); state.balance = 1000; state.draftOpen = true; state.draftPicked = true; state.draftPickedIndex = 0; state.rerolls = 0;
    rerollDraft(); state.balance + ':' + state.rerolls`, sandbox) === '1000:0');
check('buying the upgrade after picking closes the draft',
  vm.runInContext(`state = freshState(); state.balance = 1000; state.draftOpen = true; state.draftPicked = true; state.draftPickedIndex = 0; state.draftBought = false;
    state.draftUpgrade = upgradeById('goldRush');
    buyDraftUpgrade();
    state.draftOpen + ':' + document.getElementById('draftOverlay').hidden + ':' + state.upgrades.goldRush`, sandbox) === 'false:true:1');
check('buying the upgrade before picking keeps the draft open',
  vm.runInContext(`state = freshState(); state.balance = 1000; state.draftOpen = true; state.draftPicked = false; state.draftBought = false;
    state.draftUpgrade = upgradeById('goldRush');
    buyDraftUpgrade();
    state.draftOpen + ':' + state.draftBought`, sandbox) === 'true:true');

// --- Custom tooltip: data-tooltip only, no native title ---
check('cardEl sets data-tooltip and no native title',
  vm.runInContext(`(() => { const el = cardEl({ rank: '5', suit: '♠', mods: ['feather'], uid: 1 }, false, [{ rank: '5', suit: '♠', mods: ['feather'], uid: 1 }], 0); return el.title === undefined && el.dataset.tooltip.includes('value 5'); })()`, sandbox));
check('showTooltip/hideTooltip toggle the tooltip element',
  vm.runInContext(`(() => {
    window.innerWidth = 1024;
    const tip = document.getElementById('tooltip'); tip.offsetWidth = 200; tip.offsetHeight = 80;
    showTooltip({ dataset: { tooltip: 'hello' }, getBoundingClientRect: () => ({ left: 100, top: 200, width: 72 }) });
    const shown = !tip.hidden && tip.textContent === 'hello';
    hideTooltip();
    return shown && tip.hidden;
  })()`, sandbox));

// --- Reference menu: every item carries its tier class ---
const createdEls = [];
const origCreate = documentStub.createElement;
documentStub.createElement = () => { const el = origCreate(); createdEls.push(el); return el; };
vm.runInContext(`state = freshState(); document.getElementById('refSearch').value = ''; document.getElementById('refFilter').value = 'all'; renderReference();`, sandbox);
documentStub.createElement = origCreate;
const refClasses = createdEls.map(el => el.className).filter(c => c.startsWith('ref-item'));
check('Reference mods carry their tier class',
  ['ref-item common', 'ref-item rare', 'ref-item epic', 'ref-item legendary'].every(c => refClasses.some(rc => rc.startsWith(c))));
check('Reference upgrades carry their tier class (common and rare included)',
  ['ref-item upgrade common', 'ref-item upgrade rare', 'ref-item upgrade epic', 'ref-item upgrade legendary'].every(c => refClasses.some(rc => rc.startsWith(c))));

// --- Reference menu: sorted by tier, then name; hand types by multiplier ---
const refOrderEls = [];
const origCreate2 = documentStub.createElement;
documentStub.createElement = () => { const el = origCreate2(); refOrderEls.push(el); return el; };
vm.runInContext(`state = freshState(); document.getElementById('refSearch').value = ''; document.getElementById('refFilter').value = 'all'; renderReference();`, sandbox);
documentStub.createElement = origCreate2;
const parsedRef = refOrderEls.filter(el => el.className.startsWith('ref-item')).map(el => {
  const html = el.innerHTML;
  return {
    kind: html.includes('⬆') ? 'upgrade' : (html.includes('pot ×') ? 'handtype' : 'mod'),
    name: html.match(/<b>[^<]*<\/b>/)[0].replace(/<[^>]+>/g, '').replace(/^[^\w]+/, ''),
    tier: (html.match(/class="tier (common|rare|epic|legendary)"/) || [])[1],
    mult: (html.match(/pot ×([\d.]+)/) || [])[1] ? parseFloat(html.match(/pot ×([\d.]+)/)[1]) : null,
  };
});
const tierRank = { common: 0, rare: 1, epic: 2, legendary: 3 };
const sortedByTierThenName = arr => arr.every((p, i) => i === 0 ||
  tierRank[p.tier] > tierRank[arr[i - 1].tier] ||
  (tierRank[p.tier] === tierRank[arr[i - 1].tier] && p.name.localeCompare(arr[i - 1].name) >= 0));
check('Reference mods sorted by tier, then name', sortedByTierThenName(parsedRef.filter(p => p.kind === 'mod')));
check('Reference upgrades sorted by tier, then name', sortedByTierThenName(parsedRef.filter(p => p.kind === 'upgrade')));
check('Reference hand types sorted by multiplier, descending',
  parsedRef.filter(p => p.kind === 'handtype').every((p, i, a) => i === 0 || a[i - 1].mult >= p.mult));
check('Sorting the reference leaves MODS/UPGRADES order untouched',
  g('MODS[0].id') === 'heavy' && g('UPGRADES[0].id') === 'sharpEye');

// --- Rebalance: Null, Snare, Joker, min-bet growth ---
setHand([C('2', '♠', ['null'])]); setDealer([C('K'), C('9')]);
check('Null: dealerMath shows face = 1', g('dealerMath(state.dealerHand, false)') === 'K♠ (1) + 9♠ (9) = 10');
setHand([C('2', '♠', ['null'])]); setDealer([C('K'), C('Q')]);
check('Null: two face cards = 2 (dealer keeps drawing)', dealerValue() === 2);
setHand([C('2', '♠', ['snare'])]); setDealer([C('10'), C('5')]);
check('Snare: 10+5 = 16 (10s = 11)', dealerValue() === 16);
setHand([C('2', '♠', ['snare'])]); setDealer([C('10'), C('5')]);
r = playDealer();
check('Snare: dealer stands on 10-card 16 (2 cards)', r.value === 16 && r.cards === 2);
setHand([C('2', '♠', ['snare'])]); setDealer([C('K'), C('5')]);
r = playDealer();
check('Snare: dealer still hits a face-card 16', r.cards > 2);
setHand([C('2', '♠', ['snare'])]); setDealer([C('9'), C('7')]);
r = playDealer();
check('Snare: dealer still hits a plain 16', r.cards > 2);
setHand([C('2', '♠', ['snare'])]); setDealer([C('10'), C('6')]);
r = playDealer();
check('Snare: dealer hits hard 17 with a 10 (10+6 = 17)', r.cards > 2);
setHand([C('2', '♠', ['snare'])]); setDealer([C('10'), C('7')]);
r = playDealer();
check('Snare: dealer hits hard 18 with a 10 (10+7 = 18)', r.cards > 2);
setHand([C('2', '♠', ['crimson'])]); setDealer([C('10', '♠'), C('7', '♥')]);
r = playDealer();
check('Crimson: dealer hits hard 17 with a red card (10+7 = 17)', r.cards > 2);
setHand([C('2', '♠', ['crimson'])]); setDealer([C('10', '♠'), C('7', '♠')]);
r = playDealer();
check('Crimson: dealer stands on hard 17 without a red card', r.value === 17 && r.cards === 2);
setHand([C('2', '♠', ['crimson'])]); setDealer([C('10', '♠'), C('8', '♥')]);
r = playDealer();
check('Crimson: dealer hits hard 18 with a red card (10+8 = 18)', r.cards > 2);
setHand([C('2', '♠', ['crimson'])]); setDealer([C('10', '♠'), C('9', '♥')]);
r = playDealer();
check('Crimson: dealer hits hard 19 with a red card (10+9 = 19)', r.cards > 2);
setHand([C('2', '♠', ['jinx'])]); setDealer([C('10'), C('7')]);
r = playDealer();
check('Jinx: dealer hits hard 17 (10s = 1, so 10+7 = 8)', r.cards > 2);
setHand([C('2', '♠', ['jinx'])]); setDealer([C('10'), C('8'), C('9')]);
r = playDealer();
check('Jinx: dealer hits hard 18 (10+8+9 = 18)', r.cards > 3);
check('Joker: value 10, drops to 1 when 10 would bust',
  vm.runInContext(`handValue([{rank:'5',suit:'♠',mods:['joker'],uid:1},{rank:'10',suit:'♥',mods:[],uid:2}])`, sandbox) === 20 &&
  vm.runInContext(`handValue([{rank:'5',suit:'♠',mods:['joker'],uid:1},{rank:'10',suit:'♥',mods:[],uid:2},{rank:'9',suit:'♦',mods:[],uid:3}])`, sandbox) === 20);
check('Joker desc says 10, or 1 if 10 would bust', g('modById("joker").desc').includes('10, or 1 if 10 would bust'));
check('Null and Snare are rare', g('modById("null").tier') === 'rare' && g('modById("snare").tier') === 'rare');
check('Base min-bet growth is 1.07', g('freshState().minGrowth') === 1.07);

// --- Duplicate-card reworks: Vampire, Joker, Marked, Big Spender ---
// Vampire: +25% of pot on any win, +50% instead when the dealer busts.
setHand([C('10', '♠', ['vampire']), C('9')]); setDealer([C('10'), C('7')]);
check('Vampire: +25% on a normal win (20 vs 17, pot 20 -> 25)', resolveHand().balance === 1025);
setHand([C('10', '♠', ['vampire']), C('9')]); setDealer([C('10'), C('9'), C('5')]);
check('Vampire: +50% when dealer busts (pot 20 -> 30)', resolveHand().balance === 1030);
// Joker: +100% only when it dropped to 1 to save the hand.
setHand([C('5', '♠', ['joker']), C('10'), C('9')]); setDealer([C('10'), C('7')]);
check('Joker: +100% when it drops to 1 and you win (20 vs 17, pot 20 -> 40)', resolveHand().balance === 1040);
setHand([C('5', '♠', ['joker']), C('6')]); setDealer([C('10'), C('7')]);
check('Joker: no bonus when it stays at 10 (16 vs 17 loses)', resolveHand().balance === 1000);
setHand([C('10', '♠', ['joker']), C('9')]); setDealer([C('10'), C('7')]);
check('Joker: no bonus at 19 without a drop (pot 20)', resolveHand().balance === 1020);
// Marked: dealer blackjack pushes instead of losing.
setHand([C('10', '♠', ['marked']), C('9')]); setDealer([C('A'), C('10')]);
check('Marked: dealer blackjack pushes (bet returned)', resolveHand().balance === 1010 && g('state.message').includes('Marked'));
setHand([C('10', '♠'), C('9')]); setDealer([C('A'), C('10')]);
check('No Marked: dealer blackjack still loses', resolveHand().balance === 1000 && g('state.message').includes('Dealer wins'));
// Big Spender: doubling makes the dealer stand on 16; no payout bonus.
setHand([C('10', '♠', ['bigSpender']), C('9')]); setDealer([C('10'), C('6')]);
vm.runInContext(`state.inHand = true; state.bet = 10; state.balance = 1000; state.round = 1; state.upgrades = {}; state.dealerRevealed = true; state.doubled = true;`, sandbox);
vm.runInContext('dealerPlay()', sandbox);
check('Big Spender: dealer stands on 16 when doubled', dealerValue() === 16 && g('state.dealerHand.length') === 2);
setHand([C('10', '♠', ['bigSpender']), C('9')]); setDealer([C('10'), C('7')]);
check('Big Spender: no doubled-win bonus (pot 20)', resolveHand({ doubled: true }).balance === 1020);

// --- Spending winning money: draft purchases after a win must leave the
// player able to bet again, and interest/Second Chance must behave ---
check('Post-win draft buy leaves the reserve intact and nextRound survives',
  vm.runInContext(`(() => {
    state = freshState(); state.balance = 110; // won a $10 hand
    state.draftOpen = true; state.draftBought = false;
    state.draftUpgrade = upgradeById('goldRush'); // $300 rare
    buyDraftUpgrade(); // blocked: 110 - 300 < 11
    const blocked = state.balance === 110;
    state.balance = 333; buyDraftUpgrade(); // 333 - 300 = 33 = 3x nextMinBet
    const bought = state.balance === 33 && state.upgrades.goldRush === 1;
    nextRound(); // minBet 11, balance 22 -> survives
    return blocked && bought && !state.gameOver && state.minBet === 11;
  })()`, sandbox));
check('Post-loss draft buy is blocked by the reserve',
  vm.runInContext(`(() => {
    state = freshState(); state.balance = 90; // lost a $10 hand
    state.draftOpen = true; state.draftBought = false;
    state.draftUpgrade = upgradeById('goldRush');
    buyDraftUpgrade(); // blocked: 90 - 300 < 3x nextMinBet
    return state.balance === 90 && !canAfford(58) && canAfford(57);
  })()`, sandbox));
check('Interest: $1 per $100 held, capped at $5',
  vm.runInContext(`(() => {
    state = freshState(); state.balance = 1000; nextRound();
    const capped = state.balance === 1005;
    state = freshState(); state.balance = 250; nextRound();
    const two = state.balance === 252;
    state = freshState(); state.balance = 99; nextRound();
    return capped && two && state.balance === 99;
  })()`, sandbox));
check('Second Chance revives with 2x min bet and consumes a level',
  vm.runInContext(`(() => {
    state = freshState(); state.balance = 5; state.upgrades.secondChance = 1;
    nextRound(); // minBet 11 > 5 -> gameOver() -> revive
    return !state.gameOver && state.balance === 22 && state.upgrades.secondChance === 0;
  })()`, sandbox));
check('No Second Chance: balance below min bet ends the run',
  vm.runInContext(`(() => {
    state = freshState(); state.balance = 5;
    nextRound();
    return state.gameOver === true;
  })()`, sandbox));
check('Game over overlay shows the full stats grid',
  vm.runInContext(`(() => {
    const seen = [];
    const orig = document.createElement;
    document.createElement = () => { const el = orig(); seen.push(el); return el; };
    state = freshState(); state.balance = 5; state.wins = 3; state.losses = 2; state.pushes = 1;
    state.deck = [{ rank: 'K', suit: '♥', mods: ['curse'], uid: 1 }, { rank: '5', suit: '♠', mods: [], uid: 2 }];
    state.upgrades = { highRoller: 2, goldRush: 1 };
    nextRound();
    document.createElement = orig;
    const labels = seen.filter(el => el.className === 'final-stat-label').map(el => el.textContent);
    const values = seen.filter(el => el.className === 'final-stat-value').map(el => el.textContent);
    const rows = labels.map((l, i) => l + '=' + values[i]);
    return $('gameOverOverlay').hidden === false
      && $('finalReason').textContent.includes('$11')
      && rows.includes('Rounds survived=2') && rows.includes('Final balance=$5')
      && rows.includes('Wins=3') && rows.includes('Losses=2') && rows.includes('Pushes=1')
      && rows.includes('Win rate=50%') && rows.includes('Hands played=6')
      && $('finalDeck').textContent.includes('K♥ (Curse)')
      && $('finalUpgrades').textContent.includes('High Roller Lv2')
      && $('finalUpgrades').textContent.includes('Gold Rush');
  })()`, sandbox));
check('Consecutive drafts: upgrade stacks and reserve holds each time',
  vm.runInContext(`(() => {
    state = freshState(); state.balance = 500;
    state.draftOpen = true; state.draftBought = false;
    state.draftUpgrade = upgradeById('highRoller'); buyDraftUpgrade(); // $150 common
    const first = state.balance === 350 && state.upgrades.highRoller === 1;
    nextRound(); // minBet 11 (High Roller), interest +3 -> 353
    state.draftOpen = true; state.draftBought = false;
    state.draftUpgrade = upgradeById('highRoller'); buyDraftUpgrade();
    return first && state.balance === 203 && state.upgrades.highRoller === 2;
  })()`, sandbox));
check('Reroll costs escalate 25 -> 38 -> 57',
  vm.runInContext(`(() => {
    state = freshState(); state.balance = 1000; state.draftOpen = true;
    rerollDraft(); const c1 = state.balance === 975 && state.rerolls === 1;
    rerollDraft(); const c2 = state.balance === 937 && state.rerolls === 2;
    rerollDraft(); const c3 = state.balance === 880 && state.rerolls === 3;
    return c1 && c2 && c3;
  })()`, sandbox));
check('Buying an upgrade after picking a card closes the draft',
  vm.runInContext(`(() => {
    state = freshState(); state.balance = 500;
    state.draftOpen = true; state.draftBought = false; state.draftPicked = true;
    state.draftUpgrade = upgradeById('goldRush');
    buyDraftUpgrade();
    return state.draftOpen === false && state.upgrades.goldRush === 1;
  })()`, sandbox));

// --- Rarity-colored modified cards and draft target visibility ---
check('cardTier picks the highest rarity among a card\'s mods',
  vm.runInContext(`cardTier({ mods: ['feather', 'curse'] }) === 'legendary' && cardTier({ mods: ['feather', 'null'] }) === 'rare' && cardTier({ mods: [] }) === null`, sandbox));
check('cardEl colors modified cards by mod rarity, not gold',
  vm.runInContext(`(() => {
    const mk = mods => cardEl({ rank: '5', suit: '♠', mods, uid: 1 }, false, [{ rank: '5', suit: '♠', mods, uid: 1 }], 0).className;
    return mk(['feather']).includes('modified common') && mk(['null']).includes('modified rare') &&
      mk(['poison']).includes('modified epic') && mk(['curse']).includes('modified legendary') &&
      mk(['feather', 'curse']).includes('modified legendary') && mk([]) === 'card';
  })()`, sandbox));
check('Deck list minis carry the same rarity tier class',
  vm.runInContext(`(() => {
    const seen = [];
    const orig = document.createElement;
    document.createElement = () => { const el = orig(); seen.push(el); return el; };
    state = freshState();
    state.deck = [{ rank: '5', suit: '♠', mods: ['null'], uid: 1 }, { rank: '9', suit: '♥', mods: ['curse'], uid: 2 }, { rank: '2', suit: '♣', mods: [], uid: 3 }];
    state.played = new Set();
    render();
    document.createElement = orig;
    return seen.some(el => el.className === 'mini modified rare') &&
      seen.some(el => el.className === 'mini red modified legendary') &&
      seen.some(el => el.className === 'mini');
  })()`, sandbox));
check('Draft option names the exact card it modifies',
  vm.runInContext(`(() => {
    const seen = [];
    const orig = document.createElement;
    document.createElement = () => { const el = orig(); seen.push(el); return el; };
    state = freshState(); state.balance = 500; state.draftOpen = true;
    state.draftOptions = [{ card: { rank: 'K', suit: '♥', mods: [], uid: 1 }, mod: modById('heavy') }];
    state.draftUpgrade = null;
    renderDraft();
    document.createElement = orig;
    return seen.some(el => el.innerHTML.includes('Modifies: K♥ · base value 10 · unmodified'));
  })()`, sandbox));
const css = fs.readFileSync(__dirname + '/styles.css', 'utf8');
check('Tier palette is defined once as CSS variables', css.includes('--tier-common:#9ca3af') && css.includes('--tier-rare:#c084fc') && css.includes('--tier-epic:#fb923c') && css.includes('--tier-legendary:#ff6b6b'));
check('Every surface uses the tier variables (no hardcoded tier hexes left)', !/#c084fc|#fb923c|#ff6b6b|#9ca3af|#7c3aed|#f97316|#ef4444/.test(css.replace(/:root\{[^}]*\}/, '')));
check('Draft mod cards get a tier border for every tier', css.includes('.draft-card.common{border-color:var(--tier-common-dark)}') && css.includes('.draft-card.rare{border-color:var(--tier-rare-dark)}') && css.includes('.draft-card.epic{border-color:var(--tier-epic-dark)}') && css.includes('.draft-card.legendary{border-color:var(--tier-legendary-dark);'));
check('Played-card X marker is red', /\.deck-list \.mini\.played::after\{[^}]*color:#dc2626/.test(css));
check('Card rank is pinned top-left (not centered)', /\.card \.rank\{[^}]*align-self:flex-start/.test(css));
const rankSize = (css.match(/\.card \.rank\{font-size:([\d.]+)rem/) || [])[1];
check('Card rank and corner share the same font size', !!rankSize && css.includes(`.card .corner{font-size:${rankSize}rem`));
check('Played deck minis get the played class (X marker) without losing their tier class',
  vm.runInContext(`(() => {
    const seen = [];
    const orig = document.createElement;
    document.createElement = () => { const el = orig(); seen.push(el); return el; };
    state = freshState();
    state.deck = [{ rank: '5', suit: '♠', mods: ['null'], uid: 1 }, { rank: '9', suit: '♥', mods: [], uid: 2 }];
    state.played = new Set([1]);
    render();
    document.createElement = orig;
    return seen.some(el => el.className === 'mini modified rare played') &&
      seen.some(el => el.className === 'mini red');
  })()`, sandbox));
check('Draft only ever offers unmodified cards (no overwriting a better card)',
  vm.runInContext(`(() => {
    state = freshState();
    state.deck = [{ rank: 'K', suit: '♥', mods: ['curse'], uid: 1 }, { rank: '5', suit: '♠', mods: [], uid: 2 }];
    const opts = makeDraftOptions();
    return opts.length === 1 && opts[0].card.uid === 2;
  })()`, sandbox));

// --- Persistence: save / load round-trip ---
check('saveGame writes a parseable save with the current version',
  vm.runInContext(`(() => {
    state = freshState(); state.balance = 777; state.round = 5; state.minBet = 42;
    state.upgrades = { peek: 2 }; state.log = ['hello'];
    saveGame();
    const d = JSON.parse(localStorage.getItem(SAVE_KEY));
    return d.version === 1 && d.balance === 777 && d.round === 5 && d.minBet === 42 &&
      d.upgrades.peek === 2 && d.log[0] === 'hello' && d.deck.length === 52;
  })()`, sandbox));
check('loadGame restores balance, round, upgrades, log, and Sets',
  vm.runInContext(`(() => {
    state = freshState(); state.balance = 777; state.round = 5; state.minBet = 42;
    state.upgrades = { peek: 2 }; state.log = ['hello'];
    state.played = new Set([3, 7]); state.triggered = new Set([9]);
    saveGame();
    state = freshState();
    const ok = loadGame();
    return ok && state.balance === 777 && state.round === 5 && state.minBet === 42 &&
      state.upgrades.peek === 2 && state.log[0] === 'hello' &&
      state.played instanceof Set && state.played.has(3) && state.played.has(7) &&
      state.triggered instanceof Set && state.triggered.has(9);
  })()`, sandbox));
check('loadGame restores an in-progress hand and the shoes',
  vm.runInContext(`(() => {
    state = freshState(); state.inHand = true; state.bet = 20; state.balance = 980;
    state.hands = [{ rank: 'K', suit: '♠', mods: ['heavy'], uid: 11 }, { rank: '7', suit: '♥', mods: [], uid: 12 }];
    state.dealerHand = [{ rank: '9', suit: '♦', mods: [], uid: 13 }];
    state.shoe = [{ rank: '2', suit: '♣', mods: [], uid: 14 }];
    state.dealerShoe = [{ rank: '3', suit: '♣', mods: [], uid: 15 }];
    state.dealerRevealed = true; state.canDouble = true;
    saveGame();
    state = freshState();
    return loadGame() && state.inHand && state.bet === 20 && state.balance === 980 &&
      state.hands.length === 2 && state.hands[0].mods[0] === 'heavy' &&
      state.dealerHand.length === 1 && state.shoe[0].uid === 14 && state.dealerShoe[0].uid === 15 &&
      state.dealerRevealed && state.canDouble;
  })()`, sandbox));
check('loadGame re-links draft options to the deck cards by uid',
  vm.runInContext(`(() => {
    state = freshState(); state.balance = 500; state.draftOpen = true;
    state.draftOptions = [{ card: state.deck[0], mod: modById('heavy') }];
    state.draftUpgrade = upgradeById('peek');
    saveGame();
    state = freshState();
    return loadGame() && state.draftOpen && state.draftOptions.length === 1 &&
      state.draftOptions[0].card === state.deck[0] && state.draftOptions[0].mod.id === 'heavy' &&
      state.draftUpgrade && state.draftUpgrade.id === 'peek';
  })()`, sandbox));
check('loadGame rejects a missing or corrupt save',
  vm.runInContext(`(() => {
    localStorage.removeItem(SAVE_KEY);
    const missing = loadGame();
    localStorage.setItem(SAVE_KEY, '{not json');
    const corrupt = loadGame();
    localStorage.setItem(SAVE_KEY, JSON.stringify({ version: 99, deck: [] }));
    const wrongVersion = loadGame();
    return missing === false && corrupt === false && wrongVersion === false;
  })()`, sandbox));
check('clearSave removes the stored save',
  vm.runInContext(`(() => {
    state = freshState(); saveGame();
    const had = localStorage.getItem(SAVE_KEY) !== null;
    clearSave();
    return had && localStorage.getItem(SAVE_KEY) === null;
  })()`, sandbox));
check('restartGame wipes the old save and resets to a fresh run',
  vm.runInContext(`(() => {
    state = freshState(); state.balance = 42; state.round = 9; saveGame();
    restartGame();
    // render() re-saves, so the stored save must be the fresh run, not the old one.
    const d = JSON.parse(localStorage.getItem(SAVE_KEY));
    return state.balance === 1000 && state.round === 1 && state.deck.length === 52 &&
      state.log.length === 0 && d.balance === 1000 && d.round === 1;
  })()`, sandbox));
check('render() persists the current state',
  vm.runInContext(`(() => {
    localStorage.removeItem(SAVE_KEY);
    state = freshState(); state.balance = 1234;
    render();
    return JSON.parse(localStorage.getItem(SAVE_KEY)).balance === 1234;
  })()`, sandbox));

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
