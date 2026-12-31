let state;
let uidCounter = 0;

function freshState() {
  return {
    balance: 1000, round: 1, minBet: 10, minGrowth: 1.15,
    wins: 0, losses: 0, pushes: 0,
    deck: standardDeck(), shoe: [], dealerShoe: [],
    hands: [], dealerHand: [], bet: 0, inHand: false, canDouble: false, doubled: false,
    rerolls: 0, upgrades: {},
    draftOptions: [], draftUpgrade: null,
    gameOver: false, draftSize: 3, draftOpen: false, draftBought: false,
    log: [], triggered: new Set(),
    message: 'Place your bet to start the run.',
    dealerRevealed: false,
    poisonPending: false, dealerFirstDrawn: false,
  };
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
  if (state[shoeKey].length < 10) state[shoeKey] = shuffle([...deck]);
  return state[shoeKey].pop();
}

function drawPlayer() {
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
// Returns the dealer's effective hand value (Jinx: aces = 1; Poison: the
// dealer's last card counts +2 until he draws again).
function dealerEffects() {
  const traps = new Set();
  state.hands.forEach(c => c.mods.forEach(m => traps.add(m)));
  return traps;
}

function dealerHandValue(hand) {
  const traps = dealerEffects();
  if (!traps.has('jinx') && !traps.has('poison')) return handValue(hand);
  const values = hand.map((card, i) => {
    let v = baseValue(card.rank);
    if (traps.has('jinx') && card.rank === 'A') v = 1;
    if (traps.has('poison') && i === hand.length - 1) v += 2;
    return v;
  });
  return adjustedTotal(values, hand);
}

function dealerIsSoft(hand) {
  if (dealerEffects().has('jinx')) return false;
  return isSoft(hand);
}

function naiveValue(card, hand, i) {
  const base = baseValue(card.rank);
  if (card.mods.includes('joker')) return 0;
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
  if (card.mods.includes('double')) return base * 2;
  if (card.mods.includes('halve')) return Math.max(Math.floor(base / 2), 1);
  if (card.mods.includes('heavy')) return Math.min(base + 1, 11);
  if (card.mods.includes('feather')) return Math.max(base - 1, 1);
  if (card.mods.includes('inflate')) return Math.min(base + 2, 11);
  if (card.mods.includes('deflate')) return Math.max(base - 2, 1);
  if (card.mods.includes('crimson') && RED.includes(card.suit)) return Math.min(base + 1, 11);
  if (card.mods.includes('lucky7') && card.rank === '7') return 7;
  if (card.mods.includes('bigSpender')) return 10;
  if (card.mods.includes('royal') && ['J', 'Q', 'K'].includes(card.rank)) return 11;
  if (card.mods.includes('aceUp') && card.rank === 'A') return 12;
  if (card.mods.includes('aceLow') && card.rank === 'A') return 1;
  return base;
}

function adjustedTotal(values, hand) {
  let sum = 0, aces = 0, wilds = 0;
  hand.forEach((card, i) => {
    sum += values[i];
    if (values[i] === 11 && card.rank === 'A') aces++;
    if (card.mods.includes('wild')) wilds++;
  });
  while (sum > 21 && aces > 0) { sum -= 10; aces--; }
  while (sum > 21 && wilds > 0) { sum -= 9; wilds--; }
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

function peekCard(shoeKey) {
  const shoe = state[shoeKey];
  // drawFrom pops from the end; below 10 cards the shoe reshuffles, so the
  // next card is unknowable.
  return shoe.length >= 10 ? shoe[shoe.length - 1] : null;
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
  if (handValue(state.hands) === 21) {
    const jokers = countMod(state.hands, 'joker');
    if (jokers) {
      const raw = base * 1.0 * jokers;
      const bonus = Math.round(raw);
      total += bonus;
      parts.push(`Joker ×${jokers} (at 21) +100% of pot $${base} = +$${bonus}${raw !== bonus ? ` (rounded from $${raw.toFixed(2)})` : ''}`);
    }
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
  if (state.doubled && hasMod(state.hands, 'bigSpender')) {
    const raw = base * 1.0;
    const bonus = Math.round(raw);
    total += bonus;
    parts.push(`Big Spender (doubled win) +100% of pot $${base} = +$${bonus}`);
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
    const raw = base * 0.5 * vamp;
    const bonus = Math.round(raw);
    text += ` · if dealer busts: Vampire ×${vamp} +50% of pot $${base} = +$${bonus}${raw !== bonus ? ` (rounded from $${raw.toFixed(2)})` : ''} → $${total + bonus}`;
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
  state.poisonPending = false;
  state.message = isBossRound() ? '⚠ BOSS ROUND — the dealer hits 17 and stands on 16.' : 'Your move.';

  drawDealer();
  drawDealer();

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

// Safety Net: a busting hand drops to exactly 21 instead of losing.
// Returns true if the hand was saved.
function trySafetyNet() {
  if (handValue(state.hands) <= 21) return false;
  if (!hasMod(state.hands, 'safetyNet')) return false;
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
    if (trySafetyNet()) { state.message = 'Safety Net saved you — 21!'; render(); return; }
    resolve('bust');
    return;
  }
  render();
}

function doubleDown() {
  if (!state.inHand || !state.canDouble || state.draftOpen || state.gameOver || state.balance < state.bet) return;
  state.balance -= state.bet;
  state.bet *= 2;
  state.doubled = true;
  state.canDouble = false;
  const draws = level('doubleTrouble') >= 1 ? 2 : 1;
  for (let n = 0; n < draws; n++) drawPlayer();
  if (handValue(state.hands) > 21) {
    if (tryBombSave()) { state.message = 'Bomb absorbed the bust!'; render(); return; }
    if (trySafetyNet()) { state.message = 'Safety Net saved you — 21!'; render(); return; }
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

function isBossRound() { return state.round % 5 === 0; }

function dealerPlay() {
  state.dealerRevealed = true;
  const lvl = level('steadyHand');
  const traps = dealerEffects();
  const boss = isBossRound();
  while (true) {
    const v = dealerHandValue(state.dealerHand);
    const soft = dealerIsSoft(state.dealerHand);
    if (v === 16 && traps.has('snare')) break;
    if (v < 17) { drawDealer(); continue; }
    if (v === 17 && soft && lvl >= 1) { drawDealer(); continue; }
    if (v === 18 && soft && lvl >= 2) { drawDealer(); continue; }
    if (v === 17 && !soft && (lvl >= 3 || traps.has('hex') || boss)) { drawDealer(); continue; }
    if (v === 17 && soft && boss) { drawDealer(); continue; }
    break;
  }
  resolve('dealerDone');
}

function resolve(outcome) {
  state.inHand = false;
  state.canDouble = false;
  state.dealerRevealed = true;
  const pv = handValue(state.hands);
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
    result = 'lose';
    state.message = `Dealer wins ${dv} vs ${pv}.`;
    log(`Round ${state.round}: ${pv} loses to ${dv} — lost $${state.bet}.`);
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
    if (dv > 21) {
      const vamp = countMod(state.hands, 'vampire');
      if (vamp) {
        const bonus = Math.round(basePot * 0.5 * vamp);
        payout += bonus;
        notes.push(`Vampire +$${bonus}`);
        state.hands.forEach(c => { if (c.mods.includes('vampire')) state.triggered.add(c.uid); });
      }
    }
    if (pv === 21) {
      const jokers = countMod(state.hands, 'joker');
      if (jokers) {
        const bonus = Math.round(basePot * 1.0 * jokers);
        payout += bonus;
        notes.push(`Joker +$${bonus}`);
        state.hands.forEach(c => { if (c.mods.includes('joker')) state.triggered.add(c.uid); });
      }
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
    if (state.doubled && hasMod(state.hands, 'bigSpender')) {
      const bonus = Math.round(basePot * 1.0);
      payout += bonus;
      notes.push(`Big Spender +$${bonus}`);
    }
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

function nextRound() {
  state.round++;
  state.bet = 0;
  const factor = Math.pow(0.85, level('highRoller')) * (level('highStakes') ? 1.2 : 1);
  // Guarantee at least +$1: ceil() alone stalls (and can even shrink) the
  // bet at low values once High Roller slows the growth factor.
  state.minBet = Math.max(state.minBet + 1, Math.ceil(state.minBet * state.minGrowth * factor));
  // Interest: $1 per $100 held, capped at $5 — Balatro-style breathing room.
  const interest = Math.min(5, Math.floor(state.balance / 100));
  if (interest > 0) {
    state.balance += interest;
    log(`💰 Interest: +$${interest} (balance $${state.balance}).`);
  }
  if (level('riggedShoe') >= 1) state.shoe = [];
  if (level('riggedShoe') >= 2) state.dealerShoe = [];
  state.message = isBossRound()
    ? `⚠ Round ${state.round} — BOSS ROUND. The dealer hits 17 and stands on 16. Minimum bet $${state.minBet}.`
    : `Round ${state.round} — minimum bet is now $${state.minBet}.`;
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
  $('finalStats').textContent =
    `Rounds survived: ${state.round} · Wins: ${state.wins} · Losses: ${state.losses} · Pushes: ${state.pushes} · Final balance: $${state.balance}`;
  render();
}

function weightedMod(card) {
  const pool = MODS.filter(m => m.applies(card));
  if (!pool.length) return null;
  const trapBoost = Math.pow(2, level('trapDealer'));
  const weighted = [];
  pool.forEach(m => {
    const w = m.tier === 'rare' ? 2 : 1;
    const extra = TRAP_MODS.includes(m.id) ? trapBoost : 1;
    for (let n = 0; n < w * extra; n++) weighted.push(m);
  });
  return weighted[Math.floor(Math.random() * weighted.length)];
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

function openDraft() {
  state.draftSize = 3 + level('goldRush');
  state.draftOptions = makeDraftOptions();
  state.draftUpgrade = UPGRADES[Math.floor(Math.random() * UPGRADES.length)];
  state.rerolls = 0;
  state.draftOpen = true;
  state.draftBought = false;
  $('draftOverlay').hidden = false;
  renderDraft();
}

function renderDraft() {
  const grid = $('draftGrid');
  grid.innerHTML = '';
  state.draftOptions.forEach((opt, i) => {
    const el = document.createElement('div');
    el.className = 'draft-card';
    el.dataset.index = i;
    const preview = opt.mod.preview(opt.card, [opt.card], 0);
    el.innerHTML = `
      <div class="tag ${opt.mod.tier}">${opt.mod.tier}</div>
      <div class="big">${cardLabel(opt.card)}</div>
      <div class="base">Base value: ${baseValue(opt.card.rank)}</div>
      <div class="arrow">▼</div>
      <div class="modname">✦ ${opt.mod.name}</div>
      <p>${opt.mod.desc}</p>
      <p class="current">Effect: ${preview}</p>`;
    grid.appendChild(el);
  });

  const up = state.draftUpgrade;
  const upEl = document.createElement('div');
  upEl.className = 'draft-card upgrade';
  upEl.id = 'draftUpgradeCard';
  const owned = level(up.id);
  const bought = state.draftBought;
  const affordable = state.balance >= up.price;
  if (bought) upEl.classList.add('bought');
  if (!affordable || bought) upEl.classList.add('disabled');
  upEl.innerHTML = `
    <div class="tag ${up.tier}">${up.tier} upgrade</div>
    <div class="big">⬆</div>
    <div class="modname">${up.name}</div>
    <p>${up.desc}</p>
    <p class="current">${up.stack}</p>
    ${owned ? `<div class="owned">Owned ×${owned} — buying again stacks</div>` : ''}
    ${bought ? `<div class="owned">✓ Bought — pick a card to continue</div>` : `<div class="price">$${up.price}</div>`}`;
  if (!bought && affordable) upEl.addEventListener('click', buyDraftUpgrade);
  grid.appendChild(upEl);

  $('rerollBtn').disabled = state.balance < rerollCost();
  $('rerollBtn').textContent = `Reroll ($${rerollCost()})`;
  $('skipBtn').disabled = false;
  $('skipBtn').textContent = 'Skip (no mod)';
}

function pickDraft(i) {
  if (!state.draftOpen) return;
  const opt = state.draftOptions[i];
  if (!opt) return;
  opt.card.mods.push(opt.mod.id);
  log(`✦ ${cardLabel(opt.card)} is now ${opt.mod.name}.`);
  state.draftOpen = false;
  $('draftOverlay').hidden = true;
  nextRound();
}

function skipDraft() {
  if (!state.draftOpen) return;
  log('Skipped the draft — no card modified.');
  state.draftOpen = false;
  $('draftOverlay').hidden = true;
  nextRound();
}

function buyDraftUpgrade() {
  if (!state.draftOpen || state.draftBought) return;
  const up = state.draftUpgrade;
  if (!up || state.balance < up.price) return;
  state.balance -= up.price;
  state.upgrades[up.id] = level(up.id) + 1;
  state.draftBought = true;
  log(`⬆ Bought ${up.name} (level ${state.upgrades[up.id]}).`);
  renderDraft();
  render();
}

function rerollDraft() {
  if (!state.draftOpen) return;
  const cost = rerollCost();
  if (state.balance < cost) return;
  state.balance -= cost;
  state.rerolls++;
  state.draftOptions = makeDraftOptions();
  state.draftUpgrade = UPGRADES[Math.floor(Math.random() * UPGRADES.length)];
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

function cardEl(card, hidden, hand, i) {
  const el = document.createElement('div');
  if (hidden) {
    el.className = 'card back';
    el.textContent = '🂠';
    return el;
  }
  el.className = 'card' + (RED.includes(card.suit) ? ' red' : '') + (card.mods.length ? ' modified' : '');
  if (state.triggered.has(card.uid)) el.classList.add('triggered');
  const modName = card.mods.map(id => modById(id).name).join(' + ');
  el.innerHTML = `
    <div class="rank">${rankLabel(card.rank)}</div>
    <div class="suit">${card.suit}</div>
    <div class="corner">${rankLabel(card.rank)}</div>
    ${card.mods.length ? `<div class="mod">✦ ${modName}</div>` : ''}`;
  el.title = cardTooltip(card, hand, i);
  el.dataset.tooltip = cardTooltip(card, hand, i);
  return el;
}

function render() {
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
    ? handMath(state.dealerHand, hideHole) : '';
  const traps = dealerEffects();
  $('dealerTraps').textContent = state.dealerHand.length && traps.size
    ? `🪤 Dealer trapped: ${[...traps].map(id => modById(id).name).join(', ')}` : '';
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

  $('dealBtn').disabled = state.inHand || state.gameOver || state.draftOpen || state.balance < state.minBet;
  $('hitBtn').disabled = !state.inHand;
  $('standBtn').disabled = !state.inHand;
  $('doubleBtn').disabled = !state.inHand || !state.canDouble || state.balance < state.bet;

  const deckList = $('deckList');
  deckList.innerHTML = '';
  state.deck.forEach(card => {
    const mini = document.createElement('span');
    mini.className = 'mini' + (RED.includes(card.suit) ? ' red' : '') + (card.mods.length ? ' modified' : '');
    const modName = card.mods.map(id => modById(id).name).join(' + ');
    mini.textContent = cardLabel(card) + (card.mods.length ? ` ✦ ${modName}` : '');
    mini.title = cardTooltip(card);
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
      chip.innerHTML = `<b>⬆ ${up.name}</b> <span class="lvl">Lv ${lvl}</span>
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
  MODS.forEach(mod => {
    if (filter === 'upgrades' || filter === 'handtypes') return;
    if (filter === 'traps' && !DEALER_TRAP_MODS.includes(mod.id)) return;
    if (!matches(mod.name, mod.desc)) return;
    const el = document.createElement('div');
    el.className = 'ref-item' + (DEALER_TRAP_MODS.includes(mod.id) ? ' trap' : '');
    el.innerHTML = `<b>${DEALER_TRAP_MODS.includes(mod.id) ? '🪤 ' : '✦ '}${mod.name}</b>
      <span class="tier">${mod.tier}</span>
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
  UPGRADES.forEach(up => {
    if (filter === 'mods' || filter === 'traps' || filter === 'handtypes') return;
    if (!matches(up.name, up.desc + ' ' + up.stack)) return;
    const el = document.createElement('div');
    el.className = 'ref-item upgrade';
    el.innerHTML = `<b>⬆ ${up.name}</b>
      <span class="tier">${up.tier} · $${up.price}</span>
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
  HAND_TYPES.forEach(ht => {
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
$('restartBtn').addEventListener('click', () => location.reload());
$('refBtn').addEventListener('click', openReference);
$('refCloseBtn').addEventListener('click', closeReference);
$('refOverlay').addEventListener('click', e => { if (e.target === $('refOverlay')) closeReference(); });
$('refSearch').addEventListener('input', renderReference);
$('refFilter').addEventListener('change', renderReference);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeReference(); });

state = freshState();
render();
