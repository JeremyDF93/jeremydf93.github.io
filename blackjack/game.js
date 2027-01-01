let state;
let uidCounter = 0;

function freshState() {
  return {
    balance: 1000, round: 1, minBet: 10, minGrowth: 1.07,
    wins: 0, losses: 0, pushes: 0,
    deck: standardDeck(), shoe: [], dealerShoe: [], played: new Set(),
    hands: [], dealerHand: [], bet: 0, inHand: false, canDouble: false, doubled: false,
    rerolls: 0, upgrades: {},
    draftOptions: [], draftUpgrade: null,
    gameOver: false, draftSize: 3, draftOpen: false, draftBought: false,
    draftPicked: false, draftPickedIndex: -1,
    log: [], triggered: new Set(),
    message: 'Place your bet to start the run.',
    dealerRevealed: false,
    dealerFirstDrawn: false,
    poisonDrawn: false,
    safetyNetSaved: false,
    lastDrawLuck: false,
  };
}

const SAVE_KEY = 'blackjack-roguelike-save-v1';

// localStorage may be unavailable (private mode, headless harnesses) —
// persistence is best-effort and must never break the game.
function storage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; }
  catch (e) { return null; }
}

function serializeState() {
  return {
    version: 1,
    balance: state.balance, round: state.round, minBet: state.minBet, minGrowth: state.minGrowth,
    wins: state.wins, losses: state.losses, pushes: state.pushes,
    deck: state.deck, shoe: state.shoe, dealerShoe: state.dealerShoe,
    played: [...state.played],
    hands: state.hands, dealerHand: state.dealerHand,
    bet: state.bet, inHand: state.inHand, canDouble: state.canDouble, doubled: state.doubled,
    rerolls: state.rerolls, upgrades: state.upgrades,
    draftOptions: state.draftOptions.filter(o => o.mod).map(o => ({ card: o.card, modId: o.mod.id })),
    draftUpgradeId: state.draftUpgrade ? state.draftUpgrade.id : null,
    gameOver: state.gameOver, draftSize: state.draftSize, draftOpen: state.draftOpen,
    draftBought: state.draftBought, draftPicked: state.draftPicked, draftPickedIndex: state.draftPickedIndex,
    log: state.log, triggered: [...state.triggered],
    message: state.message, dealerRevealed: state.dealerRevealed,
    dealerFirstDrawn: state.dealerFirstDrawn, poisonDrawn: state.poisonDrawn,
    safetyNetSaved: state.safetyNetSaved, lastDrawLuck: state.lastDrawLuck,
    uidCounter,
  };
}

function saveGame() {
  const store = storage();
  if (!store) return;
  try { store.setItem(SAVE_KEY, JSON.stringify(serializeState())); } catch (e) {}
}

function loadGame() {
  const store = storage();
  if (!store) return false;
  let data;
  try { data = JSON.parse(store.getItem(SAVE_KEY)); } catch (e) { return false; }
  if (!data || data.version !== 1 || !Array.isArray(data.deck) || !data.deck.length || !Array.isArray(data.hands)) return false;
  state = Object.assign(freshState(), data, {
    played: new Set(data.played || []),
    triggered: new Set(data.triggered || []),
    draftOptions: [],
    draftUpgrade: data.draftUpgradeId ? upgradeById(data.draftUpgradeId) || null : null,
  });
  delete state.draftUpgradeId;
  // Draft option cards were serialized as copies; re-link them to the
  // deck cards by uid so picking one modifies the real deck card.
  state.draftOptions = (data.draftOptions || []).map(o => {
    const card = state.deck.find(c => c.uid === o.card.uid) || o.card;
    const mod = modById(o.modId);
    return mod ? { card, mod } : null;
  }).filter(Boolean);
  uidCounter = Math.max(uidCounter, data.uidCounter || 0);
  return true;
}

function clearSave() {
  const store = storage();
  if (store) { try { store.removeItem(SAVE_KEY); } catch (e) {} }
}

function restartGame() {
  clearSave();
  state = freshState();
  $('draftOverlay').hidden = true;
  $('gameOverOverlay').hidden = true;
  render();
}

function standardDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ rank, suit, mods: [], uid: ++uidCounter });
    }
  }
  return deck;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function drawFrom(deck, shoeKey) {
  if (state[shoeKey].length === 0) {
    state[shoeKey] = shuffle([...deck]);
    if (shoeKey === 'shoe') state.played = new Set(); // reshuffle: every card is back in play
  }
  const card = state[shoeKey].pop();
  if (shoeKey === 'shoe') state.played.add(card.uid);
  return card;
}

// Draw luck: a chance that a draw becomes the exact card that makes 21.
// Sources: the Lucky Draw upgrade (always on) and the Lucky mod (while in
// hand). The luck card comes from outside the shoe, so Peek still shows
// the true next shoe card — luck only ever replaces a draw, never hides
// what the shoe holds.
function luckChance() {
  let chance = 0.15 * level('luckyDraw');
  if (hasMod(state.hands, 'lucky')) chance += 0.15;
  return chance;
}

function luckCard(hand, valueFn) {
  const needed = 21 - valueFn(hand);
  if (needed < 1 || needed > 11) return null;
  if (Math.random() >= luckChance()) return null;
  const rank = needed === 11 || needed === 1 ? 'A' : String(needed);
  return { rank, suit: SUITS[Math.floor(Math.random() * SUITS.length)], mods: [], uid: ++uidCounter };
}

function drawPlayer() {
  const lucky = luckCard(state.hands, handValue);
  if (lucky) {
    state.lastDrawLuck = true;
    state.hands.push(lucky);
    log(`🍀 Lucky Draw! ${cardLabel(lucky)} makes exactly 21.`);
    refreshTriggered();
    return lucky;
  }
  state.lastDrawLuck = false;
  const card = drawFrom(state.deck, 'shoe');
  state.hands.push(card);
  refreshTriggered();
  return card;
}

function drawDealer() {
  let card;
  if (!state.dealerFirstDrawn && hasMod(state.hands, 'rigged')) {
    // Rigged: the dealer's first card is always a 2–6.
    const low = standardDeck().filter(c => ['2', '3', '4', '5', '6'].includes(c.rank));
    card = low[Math.floor(Math.random() * low.length)];
    log(`🎰 Rigged! The dealer's first card is forced to ${cardLabel(card)}.`);
  } else {
    card = drawFrom(standardDeck(), 'dealerShoe');
  }
  state.dealerFirstDrawn = true;
  state.dealerHand.push(card);
  return card;
}

// Dealer traps: mods in your hand that change how the dealer plays.
// Returns the set of trap ids in your hand.
function dealerEffects() {
  const traps = new Set();
  state.hands.forEach(c => c.mods.forEach(m => traps.add(m)));
  return traps;
}

// The dealer's effective value of a single card, under the traps in your
// hand. Ace traps (Ace Low: 1, Ace Up: 12) and face traps (Null: 1,
// Royal: 11) are mutually exclusive — the first one in your hand wins, so
// a hand with both Ace Low and Ace Up still has a well-defined value.
// Jinx and Snare target only the literal '10' rank, so they never clash
// with the face traps.
function dealerCardValue(card, traps) {
  if (card.rank === 'A') {
    if (traps.has('aceLow')) return 1;
    if (traps.has('aceUp')) return 12;
    return 11;
  }
  if (card.rank === '10') {
    if (traps.has('jinx')) return 1;
    if (traps.has('snare')) return 11;
    return 10;
  }
  if (['J', 'Q', 'K'].includes(card.rank)) {
    if (traps.has('null')) return 1;
    if (traps.has('royal')) return 11;
    // Crimson: red face cards count 1, after the face traps.
    if (traps.has('crimson') && RED.includes(card.suit)) return 1;
    return 10;
  }
  // Crimson: red cards count -2 (min 1), after the ace/face traps above.
  if (traps.has('crimson') && RED.includes(card.suit)) return Math.max(baseValue(card.rank) - 2, 1);
  return baseValue(card.rank);
}

function dealerHandValue(hand) {
  const traps = dealerEffects();
  if (!traps.has('aceLow') && !traps.has('aceUp') &&
      !traps.has('null') && !traps.has('royal') && !traps.has('jinx') &&
      !traps.has('snare') && !traps.has('crimson')) {
    return handValue(hand);
  }
  const values = hand.map(card => dealerCardValue(card, traps));
  return adjustedTotal(values, hand);
}

function dealerIsSoft(hand) {
  const traps = dealerEffects();
  if (dealerHandValue(hand) > 21) return false;
  // Soft means an ace is still counted as 11. Ace Up locks aces to 12 and
  // Jinx/Ace Low lock them to 1, so neither counts as soft.
  return hand.some(card => card.rank === 'A' && dealerCardValue(card, traps) === 11);
}

function naiveValue(card, hand, i) {
  const base = baseValue(card.rank);
  if (card.mods.includes('joker')) return 10;
  if (card.mods.includes('bomb')) return 10;
  if (card.mods.includes('wild')) {
    // Fill to exactly 21 when safe (2+ cards, no bust); otherwise 10 or 1.
    // Only a lone Wild may fill: with 2+ Wilds, count each as 10 and let
    // adjustedTotal drop them to 1 as needed — recursing into another
    // Wild's value would loop forever.
    if (hand.length >= 2 && hand.filter(c => c.mods.includes('wild')).length === 1) {
      const others = hand.reduce((s, o, j) => s + (j === i ? 0 : naiveValue(o, hand, j)), 0);
      if (others + 10 <= 21) return 21 - others;
    }
    return 10;
  }
  if (card.mods.includes('mirror')) {
    if (i === 0) return base;
    return baseValue(hand[i - 1].rank);
  }
  if (card.mods.includes('chameleon')) {
    let m = base;
    hand.forEach((o, j) => { if (j !== i) m = Math.max(m, baseValue(o.rank)); });
    return m;
  }
  if (card.mods.includes('lucky7') && card.rank === '7') return 7;
  if (card.mods.includes('bigSpender')) return 10;
  return base;
}

function adjustedTotal(values, hand) {
  let sum = 0, aces = 0, wilds = 0, jokers = 0;
  hand.forEach((card, i) => {
    sum += values[i];
    if (values[i] === 11 && card.rank === 'A') aces++;
    if (card.mods.includes('wild')) wilds++;
    if (card.mods.includes('joker')) jokers++;
  });
  while (sum > 21 && aces > 0) { sum -= 10; aces--; }
  while (sum > 21 && wilds > 0) { sum -= 9; wilds--; }
  while (sum > 21 && jokers > 0) { sum -= 9; jokers--; }
  return sum;
}

// Mirror/Chameleon anti-bust: if copying would bust the hand (after ace/wild
// adjustments), fall back to the card's face value instead. The face value
// can still bust the hand.
function computeValues(hand) {
  const values = hand.map((card, i) => naiveValue(card, hand, i));
  hand.forEach((card, i) => {
    if (!card.mods.includes('mirror') && !card.mods.includes('chameleon')) return;
    const face = baseValue(card.rank);
    if (values[i] > face && adjustedTotal(values, hand) > 21) values[i] = face;
  });
  return values;
}

function effectiveValue(card, hand, i) {
  return computeValues(hand)[i];
}

// How many Jokers actually drop from 10 to 1 to avoid a bust, mirroring
// adjustedTotal's order (aces, then Wilds, then Jokers). A Joker that
// never drops is just a 10 and earns no bonus.
function jokerDrops(hand) {
  const values = computeValues(hand);
  let sum = values.reduce((a, b) => a + b, 0);
  let aces = hand.filter((c, i) => values[i] === 11 && c.rank === 'A').length;
  let wilds = hand.filter(c => c.mods.includes('wild')).length;
  while (sum > 21 && aces > 0) { sum -= 10; aces--; }
  while (sum > 21 && wilds > 0) { sum -= 9; wilds--; }
  let drops = 0;
  const jokers = hand.filter(c => c.mods.includes('joker')).length;
  while (sum > 21 && drops < jokers) { sum -= 9; drops++; }
  return drops;
}

function handValue(hand) {
  return adjustedTotal(computeValues(hand), hand);
}

function isSoft(hand) {
  const values = computeValues(hand);
  let sum = values.reduce((a, b) => a + b, 0);
  let aces = hand.filter((c, i) => c.rank === 'A' && values[i] === 11).length;
  while (sum > 21 && aces > 0) { sum -= 10; aces--; }
  return aces > 0;
}

function handMath(hand, hideLast) {
  if (!hand.length) return '';
  const values = computeValues(hand);
  const parts = hand.map((c, i) => (hideLast && i === 1 ? '🂠 (?)' : `${cardLabel(c)} (${values[i]})`));
  if (hideLast) return parts.join(' + ') + ' = ?';
  const raw = values.reduce((a, b) => a + b, 0);
  const total = handValue(hand);
  return raw === total ? parts.join(' + ') + ` = ${total}` : parts.join(' + ') + ` = ${raw} → ${total}`;
}

// Dealer math: same format as handMath, but each card uses its trap-aware
// dealer value so the line matches the dealer's actual total.
function dealerMath(hand, hideLast) {
  if (!hand.length) return '';
  const traps = dealerEffects();
  const values = hand.map(card => dealerCardValue(card, traps));
  const parts = hand.map((c, i) => (hideLast && i === 1 ? '🂠 (?)' : `${cardLabel(c)} (${values[i]})`));
  if (hideLast) return parts.join(' + ') + ' = ?';
  const raw = values.reduce((a, b) => a + b, 0);
  const total = dealerHandValue(hand);
  return raw === total ? parts.join(' + ') + ` = ${total}` : parts.join(' + ') + ` = ${raw} → ${total}`;
}

// Peek display: label plus whether the card is modified, which mods it
// carries, and what they do (static preview — the card isn't in hand yet).
function peekHtml(card, label) {
  const mods = card.mods.map(id => modById(id)).filter(Boolean);
  const modText = mods.length
    ? ` <span class="peek-mod">✦ ${mods.map(m => m.name).join(' + ')}</span>`
    : ' <span class="peek-plain">(unmodified)</span>';
  const preview = mods.length ? ` — ${mods.map(m => m.preview(card)).join(' · ')}` : '';
  return `👁 ${label}: <b>${cardLabel(card)}</b>${modText}${preview}`;
}

// Luck display, on its own line below Peek. The chance is what the next
// draw can roll; the picked note reports whether the last draw was a
// luck card (luck cards come from outside the shoe, so Peek still shows
// the true next shoe card).
function luckNote() {
  const chance = luckChance();
  const parts = [];
  if (chance > 0) parts.push(`🍀 ${Math.round(chance * 100)}% chance to draw the card that makes 21`);
  if (state.lastDrawLuck) parts.push('🍀 Last card was picked on luck!');
  return parts.length ? `<span class="peek">${parts.join(' · ')}</span>` : '';
}

function peekCard(shoeKey) {
  const shoe = state[shoeKey];
  // drawFrom pops from the end and only reshuffles when the shoe is empty,
  // so the top card is always the true next card.
  return shoe.length > 0 ? shoe[shoe.length - 1] : null;
}

function isBlackjack(hand) { return hand.length === 2 && handValue(hand) === 21; }

// Live pot preview: what a win would pay right now, and the math behind it.
// Mirrors resolve()'s payout rules. Returns '' when no hand is in progress.
// Guaranteed bonuses (Gilded, Joker, Bold) go into the headline total;
// Vampire is conditional on the dealer busting, so it is shown separately
// as a possible extra rather than baked into the total.
function potText() {
  if (!state.inHand || !state.bet) return '';
  const bet = state.bet;
  const parts = [];
  let base;
  if (isBlackjack(state.hands)) {
    const mult = 1.5 + level('greedy') * 1.5;
    base = Math.round(bet * (1 + mult));
    parts.push(`blackjack ${mult}:1 → $${base}`);
  } else {
    base = bet * 2;
    parts.push(`win $${bet} × 2 = $${base}`);
  }
  // Bonuses are % of the base pot (not the bet), all off the same base so
  // they stack additively. Guaranteed ones go into the headline total;
  // Vampire is conditional on the dealer busting, so it is shown separately.
  let total = base;
  const gilded = countMod(state.hands, 'gilded');
  if (gilded) {
    const raw = base * 0.5 * gilded;
    const bonus = Math.round(raw);
    total += bonus;
    parts.push(`Gilded ×${gilded} +50% of pot $${base} = +$${bonus}${raw !== bonus ? ` (rounded from $${raw.toFixed(2)})` : ''}`);
  }
  const jd = jokerDrops(state.hands);
  if (jd) {
    const raw = base * 1.0 * jd;
    const bonus = Math.round(raw);
    total += bonus;
    parts.push(`Joker ×${jd} (dropped to 1) +100% of pot $${base} = +$${bonus}${raw !== bonus ? ` (rounded from $${raw.toFixed(2)})` : ''}`);
  }
  if (state.doubled && level('bold')) {
    const raw = base * 0.5 * level('bold');
    const bonus = Math.round(raw);
    total += bonus;
    parts.push(`Bold Lv${level('bold')} +50% of pot $${base} = +$${bonus}${raw !== bonus ? ` (rounded from $${raw.toFixed(2)})` : ''}`);
  }
  const ht = handType(state.hands);
  if (ht) {
    const bonus = Math.round(base * (ht.mult - 1));
    total += bonus;
    parts.push(`${ht.name} ×${ht.mult} = +$${bonus}`);
  }
  if (handValue(state.hands) === 17) {
    const lucky = countMod(state.hands, 'lucky7');
    if (lucky) {
      const raw = base * 0.5 * lucky;
      const bonus = Math.round(raw);
      total += bonus;
      parts.push(`Lucky 7 ×${lucky} (at 17) +50% of pot $${base} = +$${bonus}${raw !== bonus ? ` (rounded from $${raw.toFixed(2)})` : ''}`);
    }
  }
  if (level('highStakes')) {
    const raw = base * 0.25 * level('highStakes');
    const bonus = Math.round(raw);
    total += bonus;
    parts.push(`High Stakes Lv${level('highStakes')} +25% of pot $${base} = +$${bonus}${raw !== bonus ? ` (rounded from $${raw.toFixed(2)})` : ''}`);
  }
  if (level('dealerNemesis')) {
    const raw = base * 0.5 * level('dealerNemesis');
    const bonus = Math.round(raw);
    total += bonus;
    parts.push(`Dealer's Nemesis Lv${level('dealerNemesis')} +50% of pot $${base} = +$${bonus}${raw !== bonus ? ` (rounded from $${raw.toFixed(2)})` : ''}`);
  }
  let text = `Pot: $${total} (${parts.join(' · ')})`;
  const vamp = countMod(state.hands, 'vampire');
  if (vamp) {
    const raw = base * 0.25 * vamp;
    const bonus = Math.round(raw);
    text += ` · Vampire ×${vamp} +25% of pot $${base} = +$${bonus}${raw !== bonus ? ` (rounded from $${raw.toFixed(2)})` : ''} → $${total + bonus}`;
    const bustRaw = base * 0.5 * vamp;
    const bustBonus = Math.round(bustRaw);
    text += ` · if dealer busts: +$${bustBonus} instead (50% total) → $${total + bustBonus}`;
  }
  return text;
}

function refreshTriggered() {
  state.triggered = new Set();
  state.hands.forEach((card, i) => {
    if (card.mods.length && effectiveValue(card, state.hands, i) !== baseValue(card.rank)) {
      state.triggered.add(card.uid);
    }
  });
}

function hasMod(hand, id) { return hand.some(c => c.mods.includes(id)); }
function countMod(hand, id) { return hand.filter(c => c.mods.includes(id)).length; }
function level(id) { return state.upgrades[id] || 0; }

function log(msg) {
  state.log.unshift(msg);
  state.log = state.log.slice(0, 30);
}

function rerollCost() {
  return Math.ceil(25 * Math.pow(1.5, state.rerolls) * Math.pow(0.8, level('luckyCharm')));
}

function deal() {
  if (state.inHand || state.gameOver || state.draftOpen || state.balance < state.minBet) return;
  state.bet = state.minBet;
  state.balance -= state.bet;
  state.inHand = true;
  state.canDouble = true;
  state.doubled = false;
  state.hands = [];
  state.dealerHand = [];
  state.triggered = new Set();
  state.dealerRevealed = false;
  state.dealerFirstDrawn = false;
  state.poisonDrawn = false;
  state.safetyNetSaved = false;
  state.lastDrawLuck = false;
  state.message = 'Your move.';

  // Deal the player first: dealer traps (Rigged, Curse, …) only apply once
  // the player's hand is known, so the dealer's cards must come after.
  // Initial deal: exactly two cards. If modifiers bust the opening pair,
  // re-deal so the player always gets a decision.
  let attempts = 0;
  do {
    state.hands = [];
    drawPlayer();
    drawPlayer();
    if (tryBombSave()) state.message = 'Bomb absorbed the bust!';
    attempts++;
  } while (handValue(state.hands) > 21 && attempts < 5);
  if (attempts > 1) log(`Initial deal busted — re-dealt ${attempts} times.`);
  if (handValue(state.hands) > 21) { resolve('bust'); return; }

  drawDealer();
  drawDealer();

  const playerBJ = isBlackjack(state.hands);
  const dealerBJ = isBlackjack(state.dealerHand);
  if (hasMod(state.hands, 'marked')) {
    state.dealerRevealed = true;
    log('👁 Marked! You see the dealer\'s hole card.');
  }
  if (playerBJ && dealerBJ) { resolve('push'); return; }
  if (playerBJ) { resolve('blackjack'); return; }
  // Dealer blackjack stays hidden: let the player play. Reaching 21 pushes
  // (handled in resolve via dealerDone), busting loses, standing below 21
  // loses. The hole card is revealed when the hand resolves.
  if (dealerBJ) state.message = 'Your move — the dealer may be hiding something.';
  render();
}

function tryBombSave() {
  let saved = false;
  while (handValue(state.hands) > 21) {
    const idx = state.hands.findIndex(c => c.mods.includes('bomb'));
    if (idx === -1) break;
    const [bomb] = state.hands.splice(idx, 1);
    state.triggered.add(bomb.uid);
    log(`💣 ${cardLabel(bomb)} absorbed the bust and discarded itself!`);
    saved = true;
  }
  if (saved) refreshTriggered();
  return saved;
}

// Safety Net: a busting hand drops to exactly 21 instead of losing, and
// the hand ends immediately — the dealer plays against the saved 21.
// Returns true if the hand was saved.
function trySafetyNet() {
  if (handValue(state.hands) <= 21) return false;
  if (!hasMod(state.hands, 'safetyNet')) return false;
  state.safetyNetSaved = true;
  state.hands.forEach(c => { if (c.mods.includes('safetyNet')) state.triggered.add(c.uid); });
  log('🛟 Safety Net! Your busting hand drops to 21.');
  return true;
}

function hit() {
  if (!state.inHand || state.draftOpen || state.gameOver) return;
  state.canDouble = false;
  drawPlayer();
  if (handValue(state.hands) > 21) {
    if (tryBombSave()) { state.message = 'Bomb absorbed the bust!'; render(); return; }
    if (trySafetyNet()) { state.message = 'Safety Net saved you — 21!'; dealerPlay(); return; }
    resolve('bust');
    return;
  }
  // Any 21 (Wild fill, luck draw, plain draw) ends the hand: the dealer
  // plays against it instead of letting the player hit again.
  if (handValue(state.hands) === 21) { state.message = '21! The dealer plays.'; dealerPlay(); return; }
  render();
}

function doubleDown() {
  if (!state.inHand || !state.canDouble || state.draftOpen || state.gameOver || state.balance < state.bet) return;
  state.balance -= state.bet;
  state.bet *= 2;
  state.doubled = true;
  state.canDouble = false;
  drawPlayer();
  if (level('doubleTrouble') >= 1 && handValue(state.hands) <= 16) drawPlayer();
  if (handValue(state.hands) > 21) {
    if (tryBombSave()) { state.message = 'Bomb absorbed the bust!'; render(); return; }
    if (trySafetyNet()) { state.message = 'Safety Net saved you — 21!'; dealerPlay(); return; }
    resolve('bust');
    return;
  }
  dealerPlay();
}

function stand() {
  if (!state.inHand || state.draftOpen || state.gameOver) return;
  state.canDouble = false;
  dealerPlay();
}

function dealerPlay() {
  state.dealerRevealed = true;
  const lvl = level('steadyHand');
  const traps = dealerEffects();
  const cursed = traps.has('curse');
  if (cursed) log('💀 Curse! The dealer is doomed — he keeps drawing until he busts.');
  while (true) {
    const v = dealerHandValue(state.dealerHand);
    const soft = dealerIsSoft(state.dealerHand);
    if (cursed && v <= 21) { drawDealer(); continue; }
    // Deflate: stand on 16. Snare: 10s count as 11, so a 16 built on a
    // 10 is really 16 — stand; a plain 16 still hits. Big Spender: when
    // you doubled, stand on 16. Low Card: stand on 16 when the hand has a
    // low card (2–6).
    if (v === 16 && (traps.has('deflate') ||
        (traps.has('snare') && state.dealerHand.some(c => c.rank === '10')) ||
        (state.doubled && traps.has('bigSpender')) ||
        (traps.has('feather') && state.dealerHand.some(c => ['2', '3', '4', '5', '6'].includes(c.rank))))) break;
    // Poison: the dealer is forced to take one extra card, even on a stand.
    if (traps.has('poison') && !state.poisonDrawn) {
      state.poisonDrawn = true;
      drawDealer();
      continue;
    }
    if (v < 17) {
      // Double Draw: 2 cards per hit. Inflate: 2 cards when hitting on 16.
      if (traps.has('double') || (traps.has('inflate') && v === 16)) { drawDealer(); drawDealer(); }
      else drawDealer();
      continue;
    }
    if (v === 17 && soft && (lvl >= 1 || traps.has('heavy') || traps.has('null') ||
        (traps.has('feather') && state.dealerHand.some(c => ['2', '3', '4', '5', '6'].includes(c.rank))))) { drawDealer(); continue; }
    if (v === 18 && soft && (lvl >= 2 || traps.has('null'))) { drawDealer(); continue; }
    if (v === 17 && !soft && (lvl >= 3 || traps.has('hex') || traps.has('null') ||
        (traps.has('snare') && state.dealerHand.some(c => c.rank === '10')) ||
        (traps.has('feather') && state.dealerHand.some(c => ['2', '3', '4', '5', '6'].includes(c.rank))) ||
        (traps.has('crimson') && state.dealerHand.some(c => RED.includes(c.suit))))) { drawDealer(); continue; }
    if (v === 18 && !soft && (traps.has('null') || traps.has('jinx') ||
        (traps.has('snare') && state.dealerHand.some(c => c.rank === '10')) ||
        (traps.has('crimson') && state.dealerHand.some(c => RED.includes(c.suit))))) { drawDealer(); continue; }
    if (v === 19 && !soft && traps.has('crimson') && state.dealerHand.some(c => RED.includes(c.suit))) { drawDealer(); continue; }
    break;
  }
  resolve('dealerDone');
}

function resolve(outcome) {
  state.inHand = false;
  state.canDouble = false;
  state.dealerRevealed = true;
  // A Safety Net save counts as exactly 21 for the comparison, even
  // though the raw hand value is over.
  const pv = state.safetyNetSaved ? 21 : handValue(state.hands);
  const dv = dealerHandValue(state.dealerHand);
  let result, payout = 0, notes = [];

  if (outcome === 'bust') {
    result = 'lose';
    state.message = `Bust! You had ${pv}.`;
    log(`Round ${state.round}: bust with ${pv} — lost $${state.bet}.`);
  } else if (outcome === 'blackjack') {
    result = 'win';
    const mult = 1.5 + level('greedy') * 1.5;
    payout = Math.round(state.bet * (1 + mult));
    state.message = `Blackjack! Paid ${mult}:1.`;
    log(`Round ${state.round}: blackjack — won $${payout - state.bet} (paid ${mult}:1).`);
  } else if (outcome === 'push') {
    result = 'push';
    payout = state.bet;
    state.message = 'Push — bet returned.';
    log(`Round ${state.round}: push — $${state.bet} returned.`);
  } else if (dv > 21) {
    result = 'win';
    payout = state.bet * 2;
    state.message = `Dealer busts with ${dv}! You win.`;
    log(`Round ${state.round}: dealer busts with ${dv} — won $${state.bet}.`);
  } else if (pv > dv) {
    result = 'win';
    payout = state.bet * 2;
    state.message = `You win ${pv} vs ${dv}!`;
    log(`Round ${state.round}: ${pv} beats ${dv} — won $${state.bet}.`);
  } else if (pv < dv) {
    // Marked: a seen dealer blackjack pushes instead of losing.
    if (dv === 21 && state.dealerHand.length === 2 && hasMod(state.hands, 'marked')) {
      result = 'push';
      payout = state.bet;
      state.message = 'Marked! You saw the dealer\'s blackjack — push.';
      log(`Round ${state.round}: Marked — dealer blackjack pushes.`);
    } else {
      result = 'lose';
      state.message = `Dealer wins ${dv} vs ${pv}.`;
      log(`Round ${state.round}: ${pv} loses to ${dv} — lost $${state.bet}.`);
    }
  } else {
    result = 'push';
    payout = state.bet;
    state.message = 'Push — bet returned.';
    log(`Round ${state.round}: push at ${pv} — $${state.bet} returned.`);
  }

  if (result === 'win') {
    // Bonuses are % of the base pot (payout before bonuses), all off the
    // same base so they stack additively.
    const basePot = payout;
    const gilded = countMod(state.hands, 'gilded');
    if (gilded) {
      const bonus = Math.round(basePot * 0.5 * gilded);
      payout += bonus;
      notes.push(`Gilded +$${bonus}`);
      state.hands.forEach(c => { if (c.mods.includes('gilded')) state.triggered.add(c.uid); });
    }
    const vamp = countMod(state.hands, 'vampire');
    if (vamp) {
      const bonus = Math.round(basePot * (dv > 21 ? 0.5 : 0.25) * vamp);
      payout += bonus;
      notes.push(`Vampire +$${bonus}`);
      state.hands.forEach(c => { if (c.mods.includes('vampire')) state.triggered.add(c.uid); });
    }
    // Joker pays only when it actually dropped to 1 to save the hand.
    const jd = jokerDrops(state.hands);
    if (jd) {
      const bonus = Math.round(basePot * 1.0 * jd);
      payout += bonus;
      notes.push(`Joker +$${bonus}`);
      state.hands.forEach(c => { if (c.mods.includes('joker')) state.triggered.add(c.uid); });
    }
    if (state.doubled && level('bold')) {
      const bonus = Math.round(basePot * 0.5 * level('bold'));
      payout += bonus;
      notes.push(`Bold +$${bonus}`);
    }
    const ht = handType(state.hands);
    if (ht) {
      const bonus = Math.round(basePot * (ht.mult - 1));
      payout += bonus;
      notes.push(`${ht.name} ×${ht.mult} +$${bonus}`);
    }
    if (pv === 17) {
      const lucky = countMod(state.hands, 'lucky7');
      if (lucky) {
        const bonus = Math.round(basePot * 0.5 * lucky);
        payout += bonus;
        notes.push(`Lucky 7 +$${bonus}`);
      }
    }
    // Big Spender no longer pays a bonus: doubling makes the dealer stand
    // on 16 (see dealerPlay), which is its whole effect.
    if (level('highStakes')) {
      const bonus = Math.round(basePot * 0.25 * level('highStakes'));
      payout += bonus;
      notes.push(`High Stakes +$${bonus}`);
    }
    if (dv > 21 && level('dealerNemesis')) {
      const bonus = Math.round(basePot * 0.5 * level('dealerNemesis'));
      payout += bonus;
      notes.push(`Dealer's Nemesis +$${bonus}`);
    }
    if (state.doubled && level('doubleTrouble') >= 2) {
      const bonus = Math.round(basePot * 0.5);
      payout += bonus;
      notes.push(`Double Trouble +$${bonus}`);
    }
    state.balance += payout;
    state.wins++;
    if (notes.length) log(`Bonuses: ${notes.join(', ')}.`);
  } else if (result === 'lose') {
    const ins = Math.min(level('insurance'), 4);
    if (ins) {
      const refund = Math.round(state.bet * 0.25 * ins);
      state.balance += refund;
      log(`Insurance refunded $${refund}.`);
    }
    state.losses++;
  } else {
    state.balance += payout;
    state.pushes++;
  }

  render();
  if (result === 'win') openDraft();
  else nextRound();
}

// The min bet the next round will demand, before interest is credited.
// Guarantee at least +$1: ceil() alone stalls (and can even shrink) the
// bet at low values once High Roller slows the growth factor.
function nextMinBet() {
  const factor = Math.pow(0.85, level('highRoller')) * (level('highStakes') ? 1.2 : 1);
  return Math.max(state.minBet + 1, Math.ceil(state.minBet * state.minGrowth * factor));
}

// Draft spending must never drop the balance below the next round's min
// bet — the player has to be able to bet again after the draft closes.
function canAfford(cost) {
  return state.balance - cost >= nextMinBet() * 3;
}

function nextRound() {
  state.round++;
  state.bet = 0;
  state.minBet = nextMinBet();
  // Interest: $1 per $100 held, capped at $5 — Balatro-style breathing room.
  const interest = Math.min(5, Math.floor(state.balance / 100));
  if (interest > 0) {
    state.balance += interest;
    log(`💰 Interest: +$${interest} (balance $${state.balance}).`);
  }
  if (level('riggedShoe') >= 1) { state.shoe = []; state.played = new Set(); }
  if (level('riggedShoe') >= 2) state.dealerShoe = [];
  state.message = `Round ${state.round} — minimum bet is now $${state.minBet}.`;
  if (state.balance < state.minBet) gameOver();
  render();
}

function gameOver() {
  if (level('secondChance') > 0) {
    state.upgrades.secondChance--;
    state.balance = state.minBet * 2;
    state.message = `Second Chance! You survive with $${state.balance}.`;
    log(`💀 Death averted by Second Chance — revived with $${state.balance}.`);
    render();
    return;
  }
  state.gameOver = true;
  $('gameOverOverlay').hidden = false;
  $('finalReason').textContent =
    `You couldn't cover the $${state.minBet} minimum bet.`;
  const total = state.wins + state.losses + state.pushes;
  const winRate = total ? Math.round(state.wins / total * 100) : 0;
  const rows = [
    ['Rounds survived', state.round],
    ['Final balance', `$${state.balance}`],
    ['Minimum bet', `$${state.minBet}`],
    ['Wins', state.wins],
    ['Losses', state.losses],
    ['Pushes', state.pushes],
    ['Win rate', `${winRate}%`],
    ['Hands played', total],
  ];
  const statsEl = $('finalStats');
  statsEl.innerHTML = '';
  rows.forEach(([label, value]) => {
    const row = document.createElement('div');
    row.className = 'final-stat';
    const k = document.createElement('span');
    k.className = 'final-stat-label';
    k.textContent = label;
    const v = document.createElement('span');
    v.className = 'final-stat-value';
    v.textContent = value;
    row.appendChild(k);
    row.appendChild(v);
    statsEl.appendChild(row);
  });
  const modified = state.deck.filter(c => c.mods.length);
  $('finalDeck').textContent = modified.length
    ? `Deck: ${modified.length} modified card${modified.length > 1 ? 's' : ''} — ` +
      modified.map(c => `${cardLabel(c)} (${c.mods.map(id => modById(id).name).join(' + ')})`).join(', ')
    : 'Deck: no cards modified.';
  const owned = Object.entries(state.upgrades).filter(([, lvl]) => lvl > 0);
  $('finalUpgrades').textContent = owned.length
    ? `Upgrades: ${owned.map(([id, lvl]) => `${upgradeById(id).name}${lvl > 1 ? ` Lv${lvl}` : ''}`).join(', ')}`
    : 'Upgrades: none.';
  render();
}

// Draft odds by tier: common 16, rare 4, epic 2, legendary 1. Rare Hunt
// doubles rare/epic odds, Legendary Luck doubles legendary odds, and
// Trap Dealer doubles dealer traps (any tier).
function modWeight(m) {
  let w = m.tier === 'legendary' ? 1 : m.tier === 'epic' ? 2 : m.tier === 'rare' ? 4 : 16;
  if (m.tier === 'rare' || m.tier === 'epic') w *= Math.pow(2, level('rareHunt'));
  if (m.tier === 'legendary') w *= Math.pow(2, level('legendaryLuck'));
  if (TRAP_MODS.includes(m.id)) w *= Math.pow(2, level('trapDealer'));
  return w;
}

function weightedMod(card) {
  const pool = MODS.filter(m => m.applies(card));
  if (!pool.length) return null;
  const weighted = [];
  pool.forEach(m => {
    for (let n = 0; n < modWeight(m); n++) weighted.push(m);
  });
  return weighted[Math.floor(Math.random() * weighted.length)];
}

// Per-tier roll odds over the cards actually eligible right now, using
// the same weights as weightedMod(), plus the active modifier list.
function draftOdds() {
  const eligible = state.deck.filter(c => c.mods.length === 0);
  const cards = eligible.length ? eligible : [{ rank: '5', suit: '♠', mods: [] }];
  const totals = { common: 0, rare: 0, epic: 0, legendary: 0 };
  cards.forEach(card => {
    MODS.filter(m => m.applies(card)).forEach(m => { totals[m.tier] += modWeight(m); });
  });
  const sum = totals.common + totals.rare + totals.epic + totals.legendary || 1;
  const pct = {};
  for (const tier of Object.keys(totals)) pct[tier] = Math.round((totals[tier] / sum) * 1000) / 10;
  const modifiers = [];
  if (level('trapDealer')) modifiers.push(`Trap Dealer Lv${level('trapDealer')}: dealer traps ×${Math.pow(2, level('trapDealer'))}`);
  if (level('rareHunt')) modifiers.push(`Rare Hunt Lv${level('rareHunt')}: rare/epic ×${Math.pow(2, level('rareHunt'))}`);
  if (level('legendaryLuck')) modifiers.push(`Legendary Luck Lv${level('legendaryLuck')}: legendary ×${Math.pow(2, level('legendaryLuck'))}`);
  return { pct, modifiers };
}

function makeDraftOptions() {
  const eligible = shuffle(state.deck.filter(c => c.mods.length === 0));
  const options = [];
  for (const card of eligible) {
    if (options.length >= state.draftSize) break;
    const mod = weightedMod(card);
    if (!mod) continue;
    options.push({ card, mod });
  }
  return options;
}

function pickDraftUpgrade() {
  const pool = UPGRADES.filter(u => level(u.id) < u.max);
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}

function openDraft() {
  state.draftSize = 3 + level('goldRush');
  state.draftOptions = makeDraftOptions();
  state.draftUpgrade = pickDraftUpgrade();
  state.rerolls = 0;
  state.draftOpen = true;
  state.draftBought = false;
  state.draftPicked = false;
  state.draftPickedIndex = -1;
  $('draftOverlay').hidden = false;
  renderDraft();
}

function renderDraft() {
  saveGame();
  const next = nextMinBet();
  $('draftBalance').textContent =
    `Balance: $${state.balance} · Next round min bet: $${next} · Spendable: $${Math.max(0, state.balance - next * 3)}`;
  const odds = draftOdds();
  const pctLine = `Roll odds: Common ${odds.pct.common.toFixed(1)}% · Rare ${odds.pct.rare.toFixed(1)}% · Epic ${odds.pct.epic.toFixed(1)}% · Legendary ${odds.pct.legendary.toFixed(1)}%`;
  $('draftOdds').textContent = odds.modifiers.length
    ? `${pctLine} — ${odds.modifiers.join(' · ')}`
    : `${pctLine} — no modifiers`;

  const grid = $('draftGrid');
  grid.innerHTML = '';
  state.draftOptions.forEach((opt, i) => {
    const el = document.createElement('div');
    el.className = 'draft-card ' + opt.mod.tier + (state.draftPicked ? (i === state.draftPickedIndex ? ' bought' : ' disabled') : '');
    el.dataset.index = i;
    const preview = opt.mod.preview(opt.card, [opt.card], 0);
    el.innerHTML = `
      <div class="tag ${opt.mod.tier}">${opt.mod.tier}</div>
      <div class="big">${cardLabel(opt.card)}</div>
      <div class="target">Modifies: ${cardLabel(opt.card)} · base value ${baseValue(opt.card.rank)} · unmodified</div>
      <div class="arrow">▼</div>
      <div class="modname">✦ ${opt.mod.name}</div>
      <p>${opt.mod.desc}</p>
      <p class="current">Effect: ${preview}</p>`;
    grid.appendChild(el);
  });

  const up = state.draftUpgrade;
  const upEl = document.createElement('div');
  upEl.id = 'draftUpgradeCard';
  if (!up) {
    upEl.className = 'draft-card upgrade disabled';
    upEl.innerHTML = `
      <div class="tag">upgrades</div>
      <div class="big">⬆</div>
      <div class="modname">All upgrades maxed</div>
      <p>Every upgrade has reached its max level.</p>`;
    grid.appendChild(upEl);
  } else {
    upEl.className = 'draft-card upgrade ' + up.tier;
    const owned = level(up.id);
    const bought = state.draftBought;
    const affordable = canAfford(up.price);
    const blockedByReserve = !bought && state.balance >= up.price && !affordable;
    if (bought) upEl.classList.add('bought');
    if (!affordable || bought) upEl.classList.add('disabled');
    upEl.innerHTML = `
      <div class="tag ${up.tier}">${up.tier} upgrade</div>
      <div class="big">⬆</div>
      <div class="modname">${up.name}</div>
      <p>${up.desc}</p>
      <p class="current">${up.stack}</p>
      ${owned ? `<div class="owned">Owned ×${owned} / ${up.max} — buying again stacks</div>` : ''}
      ${blockedByReserve ? `<div class="owned">⚠ Would leave less than the next round's min bet ($${next})</div>` : ''}
      ${bought ? `<div class="owned">✓ Bought</div>` : `<div class="price">$${up.price}</div>`}`;
    if (!bought && affordable) upEl.addEventListener('click', buyDraftUpgrade);
    grid.appendChild(upEl);
  }

  $('rerollBtn').disabled = state.draftPicked || !canAfford(rerollCost());
  $('rerollBtn').textContent = state.draftPicked ? 'Reroll (locked)' : `Reroll ($${rerollCost()})`;
  $('skipBtn').disabled = false;
  $('skipBtn').textContent = state.draftPicked ? 'Continue →' : 'Skip (no mod)';
}

function pickDraft(i) {
  if (!state.draftOpen || state.draftPicked) return;
  const opt = state.draftOptions[i];
  if (!opt) return;
  opt.card.mods.push(opt.mod.id);
  state.draftPicked = true;
  state.draftPickedIndex = i;
  log(`✦ ${cardLabel(opt.card)} is now ${opt.mod.name}.`);
  renderDraft();
  render();
}

function skipDraft() {
  if (!state.draftOpen) return;
  if (!state.draftPicked) log('Skipped the draft — no card modified.');
  state.draftOpen = false;
  $('draftOverlay').hidden = true;
  nextRound();
}

function buyDraftUpgrade() {
  if (!state.draftOpen || state.draftBought) return;
  const up = state.draftUpgrade;
  if (!up || level(up.id) >= up.max || !canAfford(up.price)) return;
  state.balance -= up.price;
  state.upgrades[up.id] = level(up.id) + 1;
  state.draftBought = true;
  log(`⬆ Bought ${up.name} (level ${state.upgrades[up.id]}).`);
  if (state.draftPicked) skipDraft();
  else { renderDraft(); render(); }
}

function rerollDraft() {
  if (!state.draftOpen || state.draftPicked) return;
  const cost = rerollCost();
  if (!canAfford(cost)) return;
  state.balance -= cost;
  state.rerolls++;
  state.draftOptions = makeDraftOptions();
  state.draftUpgrade = pickDraftUpgrade();
  state.draftBought = false;
  renderDraft();
  render();
}

// Live tooltip text for a card in a hand: its effective value right now
// (after mods and ace/wild adjustments) plus each mod's current effect.
// hand === undefined means the card isn't in a hand (deck view), so only
// static info is shown.
function cardTooltip(card, hand, i) {
  const lines = [];
  const base = baseValue(card.rank);
  if (hand) {
    const eff = effectiveValue(card, hand, i);
    lines.push(`${cardLabel(card)} — value ${eff}${eff !== base ? ` (base ${base})` : ''}`);
  } else {
    lines.push(`${cardLabel(card)} — base value ${base}`);
  }
  if (!card.mods.length) {
    lines.push('No mods. Win a hand to modify this card.');
    return lines.join('\n');
  }
  card.mods.forEach(id => {
    const mod = modById(id);
    if (!mod) return;
    lines.push(`✦ ${mod.name}: ${mod.desc}`);
    if (hand) {
      const preview = mod.preview(card, hand, i);
      if (preview) lines.push(`   → ${preview}`);
    }
  });
  return lines.join('\n');
}

// Highest rarity among a card's mods, or null when unmodified. A card
// with several mods is colored by its rarest one.
const TIER_ORDER = ['common', 'rare', 'epic', 'legendary'];
// Sort by rarity (common → legendary), then alphabetically by name.
function byTierThenName(a, b) {
  return (TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier)) ||
    a.name.localeCompare(b.name);
}
function cardTier(card) {
  let best = null;
  card.mods.forEach(id => {
    const mod = modById(id);
    if (mod && (best === null || TIER_ORDER.indexOf(mod.tier) > TIER_ORDER.indexOf(best))) best = mod.tier;
  });
  return best;
}

function cardEl(card, hidden, hand, i) {
  const el = document.createElement('div');
  if (hidden) {
    el.className = 'card back';
    el.textContent = '🂠';
    return el;
  }
  el.className = 'card' + (RED.includes(card.suit) ? ' red' : '') + (card.mods.length ? ' modified ' + cardTier(card) : '');
  if (state.triggered.has(card.uid)) el.classList.add('triggered');
  const modName = card.mods.map(id => modById(id).name).join(' + ');
  el.innerHTML = `
    <div class="rank">${rankLabel(card.rank)}</div>
    <div class="suit">${card.suit}</div>
    <div class="corner">${rankLabel(card.rank)}</div>
    ${card.mods.length ? `<div class="mod">✦ ${modName}</div>` : ''}`;
  el.dataset.tooltip = cardTooltip(card, hand, i);
  return el;
}

function render() {
  saveGame();
  $('balance').textContent = `$${state.balance}`;
  $('round').textContent = state.round;
  $('minBet').textContent = `$${state.minBet}`;
  $('pot').textContent = potText();
  $('record').textContent = `${state.wins}W · ${state.losses}L · ${state.pushes}P`;
  $('message').textContent = state.message;

  const dealerRow = $('dealerHand');
  dealerRow.innerHTML = '';
  (state.dealerHand || []).forEach((card, i) => {
    const hide = i === 1 && !state.dealerRevealed && level('sharpEye') < 1 && state.inHand;
    dealerRow.appendChild(cardEl(card, hide, state.dealerHand, i));
  });
  const hideHole = state.inHand && !state.dealerRevealed && level('sharpEye') < 1;
  $('dealerValue').textContent = state.dealerHand && state.dealerHand.length
    ? (state.dealerRevealed || level('sharpEye') >= 1 ? `(${dealerHandValue(state.dealerHand)})` : '(?)')
    : '';
  $('dealerMath').textContent = state.dealerHand && state.dealerHand.length
    ? dealerMath(state.dealerHand, hideHole) : '';
  const traps = dealerEffects();
  $('dealerTraps').textContent = state.dealerHand.length && traps.size
    ? `🪤 Dealer trapped: ${[...traps].filter(id => TRAP_MODS.includes(id)).map(id => modById(id).name).join(', ')}` : '';
  const dealerPeek = level('peek') >= 2 ? peekCard('dealerShoe') : null;
  $('dealerPeek').innerHTML = dealerPeek ? peekHtml(dealerPeek, "Dealer's next card") : '';

  const playerRow = $('playerHand');
  playerRow.innerHTML = '';
  state.hands.forEach((card, i) => playerRow.appendChild(cardEl(card, false, state.hands, i)));
  $('playerValue').textContent = state.hands.length ? `(${handValue(state.hands)})` : '';
  $('playerMath').textContent = state.hands.length ? handMath(state.hands, false) : '';
  const ht = handType(state.hands);
  $('playerHandType').textContent = ht ? `✦ ${ht.name} — pot ×${ht.mult}` : '';
  const playerPeek = level('peek') >= 1 ? peekCard('shoe') : null;
  $('playerPeek').innerHTML = playerPeek ? peekHtml(playerPeek, 'Your next card') : '';
  $('playerLuck').innerHTML = luckNote();

  $('dealBtn').disabled = state.inHand || state.gameOver || state.draftOpen || state.balance < state.minBet;
  // A 21 (or a Safety Net save) ends the hand — no more hits or doubles.
  const handDone = state.inHand && (handValue(state.hands) >= 21 || state.safetyNetSaved);
  $('hitBtn').disabled = !state.inHand || handDone;
  $('standBtn').disabled = !state.inHand || handDone;
  $('doubleBtn').disabled = !state.inHand || !state.canDouble || state.balance < state.bet || handDone;

  const deckList = $('deckList');
  deckList.innerHTML = '';
  state.deck.forEach(card => {
    const mini = document.createElement('span');
    mini.className = 'mini' + (RED.includes(card.suit) ? ' red' : '') + (card.mods.length ? ' modified ' + cardTier(card) : '') + (state.played.has(card.uid) ? ' played' : '');
    const modName = card.mods.map(id => modById(id).name).join(' + ');
    mini.textContent = cardLabel(card) + (card.mods.length ? ` ✦ ${modName}` : '');
    mini.dataset.tooltip = cardTooltip(card);
    deckList.appendChild(mini);
  });

  const upEl = $('upgrades');
  upEl.innerHTML = '';
  const owned = Object.entries(state.upgrades).filter(([, lvl]) => lvl > 0);
  if (!owned.length) {
    const p = document.createElement('p');
    p.textContent = 'No upgrades yet — win a hand and buy one from the draft screen.';
    upEl.appendChild(p);
  } else {
    owned.forEach(([id, lvl]) => {
      const up = upgradeById(id);
      if (!up) return;
      const chip = document.createElement('div');
      chip.className = 'upgrade-chip ' + up.tier;
      chip.innerHTML = `<b>⬆ ${up.name}</b> <span class="lvl">Lv ${lvl}${lvl >= up.max ? ' (max)' : ` / ${up.max}`}</span>
        <span class="tier">${up.tier}</span>
        <span class="effect">${up.desc} ${up.stack}</span>`;
      upEl.appendChild(chip);
    });
  }

  const logEl = $('log');
  logEl.innerHTML = '';
  state.log.forEach(entry => {
    const li = document.createElement('li');
    li.textContent = entry;
    logEl.appendChild(li);
  });
}

// --- Reference overlay: every mod, upgrade, and hand type ---
function renderReference() {
  const grid = $('refGrid');
  grid.innerHTML = '';
  const q = ($('refSearch').value || '').trim().toLowerCase();
  const filter = $('refFilter').value;
  const matches = (name, desc) => !q || (name + ' ' + desc).toLowerCase().includes(q);

  const modSection = document.createElement('div');
  modSection.className = 'ref-section';
  modSection.innerHTML = '<h3>Card Mods</h3>';
  const modList = document.createElement('div');
  modList.className = 'ref-list';
  [...MODS].sort(byTierThenName).forEach(mod => {
    if (filter === 'upgrades' || filter === 'handtypes') return;
    if (filter === 'traps' && !DEALER_TRAP_MODS.includes(mod.id)) return;
    if (!matches(mod.name, mod.desc)) return;
    const el = document.createElement('div');
    el.className = 'ref-item ' + mod.tier;
    el.innerHTML = `<b>${DEALER_TRAP_MODS.includes(mod.id) ? '🪤 ' : '✦ '}${mod.name}</b>
      <span class="tier ${mod.tier}">${mod.tier}</span>
      <span class="effect">${mod.desc}</span>`;
    modList.appendChild(el);
  });
  modSection.appendChild(modList);
  grid.appendChild(modSection);

  const upSection = document.createElement('div');
  upSection.className = 'ref-section';
  upSection.innerHTML = '<h3>Upgrades</h3>';
  const upList = document.createElement('div');
  upList.className = 'ref-list';
  [...UPGRADES].sort(byTierThenName).forEach(up => {
    if (filter === 'mods' || filter === 'traps' || filter === 'handtypes') return;
    if (!matches(up.name, up.desc + ' ' + up.stack)) return;
    const el = document.createElement('div');
    el.className = 'ref-item upgrade ' + up.tier;
    el.innerHTML = `<b>⬆ ${up.name}</b>
      <span class="tier ${up.tier}">${up.tier} · $${up.price} · max Lv ${up.max}</span>
      <span class="effect">${up.desc}</span>
      <span class="effect stack">${up.stack}</span>`;
    upList.appendChild(el);
  });
  upSection.appendChild(upList);
  grid.appendChild(upSection);

  const htSection = document.createElement('div');
  htSection.className = 'ref-section';
  htSection.innerHTML = '<h3>Hand Types</h3>';
  const htList = document.createElement('div');
  htList.className = 'ref-list';
  [...HAND_TYPES].sort((a, b) => b.mult - a.mult || a.name.localeCompare(b.name)).forEach(ht => {
    if (filter !== 'all' && filter !== 'handtypes') return;
    if (!matches(ht.name, ht.desc)) return;
    const el = document.createElement('div');
    el.className = 'ref-item handtype';
    el.innerHTML = `<b>✦ ${ht.name}</b>
      <span class="tier">pot ×${ht.mult}</span>
      <span class="effect">${ht.desc}</span>`;
    htList.appendChild(el);
  });
  htSection.appendChild(htList);
  grid.appendChild(htSection);

  const empty = grid.querySelectorAll('.ref-list').length === 0 ||
    [...grid.querySelectorAll('.ref-list')].every(l => l.children.length === 0);
  if (empty) {
    const p = document.createElement('p');
    p.className = 'ref-empty';
    p.textContent = 'No matches — try a different search or filter.';
    grid.appendChild(p);
  }
}

function openReference() { $('refOverlay').hidden = false; renderReference(); }
function closeReference() { $('refOverlay').hidden = true; }

function $(id) { return document.getElementById(id); }

// Custom tooltip: a single positioned element fed by data-tooltip, instead
// of the browser's native title popup. Positioned above the hovered card,
// clamped to the viewport so it never clips off-screen.
function showTooltip(el) {
  const tip = $('tooltip');
  tip.textContent = el.dataset.tooltip;
  tip.hidden = false;
  const r = el.getBoundingClientRect();
  tip.style.left = Math.max(8, Math.min(r.left + r.width / 2 - tip.offsetWidth / 2, window.innerWidth - tip.offsetWidth - 8)) + 'px';
  tip.style.top = Math.max(8, r.top - tip.offsetHeight - 8) + 'px';
}
function hideTooltip() { $('tooltip').hidden = true; }
document.addEventListener('mouseover', e => {
  const el = e.target.closest('[data-tooltip]');
  if (el) showTooltip(el);
});
document.addEventListener('mouseout', e => {
  if (e.target.closest('[data-tooltip]')) hideTooltip();
});
document.addEventListener('scroll', hideTooltip, true);

$('dealBtn').addEventListener('click', deal);
$('hitBtn').addEventListener('click', hit);
$('standBtn').addEventListener('click', stand);
$('doubleBtn').addEventListener('click', doubleDown);
$('rerollBtn').addEventListener('click', rerollDraft);
$('skipBtn').addEventListener('click', skipDraft);
$('draftGrid').addEventListener('click', e => {
  const card = e.target.closest('.draft-card[data-index]');
  if (card) pickDraft(Number(card.dataset.index));
});
$('restartBtn').addEventListener('click', restartGame);
function openClearSave() { $('clearSaveOverlay').hidden = false; $('clearSaveCancelBtn').focus(); }
function closeClearSave() { $('clearSaveOverlay').hidden = true; }
$('clearSaveBtn').addEventListener('click', openClearSave);
$('clearSaveCancelBtn').addEventListener('click', closeClearSave);
$('clearSaveConfirmBtn').addEventListener('click', () => { closeClearSave(); restartGame(); });
$('clearSaveOverlay').addEventListener('click', e => { if (e.target === $('clearSaveOverlay')) closeClearSave(); });
$('refBtn').addEventListener('click', openReference);
$('refBtnFooter').addEventListener('click', openReference);
$('refCloseBtn').addEventListener('click', closeReference);
$('refOverlay').addEventListener('click', e => { if (e.target === $('refOverlay')) closeReference(); });
$('refSearch').addEventListener('input', renderReference);
$('refFilter').addEventListener('change', renderReference);
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeReference(); closeClearSave(); } });

state = freshState();
if (!loadGame()) state = freshState();
if (state.draftOpen) $('draftOverlay').hidden = false;
if (state.gameOver) $('gameOverOverlay').hidden = false;
render();
