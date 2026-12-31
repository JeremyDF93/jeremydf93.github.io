const SUITS = ['♠', '♥', '♦', '♣'];
const RED = ['♥', '♦'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

function rankLabel(rank) { return rank; }

function baseValue(rank) {
  if (rank === 'A') return 11;
  if (['K', 'Q', 'J'].includes(rank)) return 10;
  return parseInt(rank, 10);
}

function cardLabel(card) { return rankLabel(card.rank) + card.suit; }

const MODS = [
  { id: 'heavy', name: 'Heavy', tier: 'common', desc: 'Value +1 (max 11).',
    applies: c => baseValue(c.rank) < 11,
    preview: c => `${baseValue(c.rank)} → ${Math.min(baseValue(c.rank) + 1, 11)}` },
  { id: 'feather', name: 'Feather', tier: 'common', desc: 'Value −1 (min 1). Safer, but weaker.',
    applies: c => baseValue(c.rank) > 1,
    preview: c => `${baseValue(c.rank)} → ${Math.max(baseValue(c.rank) - 1, 1)}` },
  { id: 'double', name: 'Double', tier: 'rare', desc: 'Value ×2. Huge — and huge risk.',
    applies: c => baseValue(c.rank) < 11,
    preview: c => `${baseValue(c.rank)} → ${baseValue(c.rank) * 2}` },
  { id: 'halve', name: 'Halve', tier: 'common', desc: 'Value halved (min 1). A very safe card.',
    applies: () => true,
    preview: c => `${baseValue(c.rank)} → ${Math.max(Math.floor(baseValue(c.rank) / 2), 1)}` },
  { id: 'royal', name: 'Royal', tier: 'rare', desc: 'Face cards count as 11 instead of 10.',
    applies: c => ['J', 'Q', 'K'].includes(c.rank),
    preview: () => '10 → 11' },
  { id: 'aceUp', name: 'Ace Up', tier: 'rare', desc: 'Aces count as 12 instead of 11.',
    applies: c => c.rank === 'A',
    preview: () => '11 → 12' },
  { id: 'wild', name: 'Wild', tier: 'rare', desc: 'Counts as 10, or 1 if 10 would bust you. If you have 2+ cards and it would not bust you, it fills your hand to exactly 21.',
    applies: () => true,
    preview: () => '10 or 1 — fills to 21 if safe' },
  { id: 'bomb', name: 'Bomb', tier: 'rare', desc: 'Value 10. If your hand busts, this card discards itself instead of busting you.',
    applies: () => true,
    preview: () => '→ 10 (saves you from bust)' },
  { id: 'mirror', name: 'Mirror', tier: 'rare', desc: 'Copies the value of the previous card in your hand. If copying would bust you, it uses its face value instead.',
    applies: () => true,
    preview: (c, hand, i) => {
      if (hand === undefined || i === 0) return 'copies the previous card (face value if it would bust)';
      return `copies ${rankLabel(hand[i - 1].rank)} (${baseValue(hand[i - 1].rank)}) — face value if it would bust`;
    } },
  { id: 'chameleon', name: 'Chameleon', tier: 'rare', desc: 'Takes the value of the highest other card in your hand. If that would bust you, it uses its face value instead.',
    applies: () => true,
    preview: (c, hand, i) => {
      if (hand === undefined || hand.length < 2) return 'copies the highest card in hand (face value if it would bust)';
      let m = baseValue(c.rank);
      hand.forEach((o, j) => { if (j !== i) m = Math.max(m, baseValue(o.rank)); });
      return `→ ${m} (highest card) — face value if it would bust`;
    } },
  { id: 'gilded', name: 'Gilded', tier: 'common', desc: 'On a win, +50% of the pot as a bonus.',
    applies: () => true,
    preview: () => '+50% of pot on win' },
  { id: 'vampire', name: 'Vampire', tier: 'common', desc: 'When the dealer busts, +50% of the pot as a bonus.',
    applies: () => true,
    preview: () => '+50% of pot on dealer bust' },
  { id: 'joker', name: 'Joker', tier: 'rare', desc: 'Value 0. If you win with exactly 21, +100% of the pot.',
    applies: () => true,
    preview: () => '0, +100% of pot on 21' },
  // --- Dealer traps: these don't touch your hand at all. They rig the
  // dealer's draw, so you feel like you're cheating him. ---
  { id: 'rigged', name: 'Rigged', tier: 'rare', desc: 'The dealer\'s first card is always a 2–6. He starts weak.',
    applies: () => true,
    preview: () => 'Dealer\'s first card: 2–6' },
  { id: 'hex', name: 'Hex', tier: 'rare', desc: 'The dealer hits on 17 (even hard 17). He\'s more likely to bust.',
    applies: () => true,
    preview: () => 'Dealer hits 17' },
  { id: 'snare', name: 'Snare', tier: 'rare', desc: 'The dealer stands on 16. He\'s stuck with a weak hand.',
    applies: () => true,
    preview: () => 'Dealer stands on 16' },
  { id: 'jinx', name: 'Jinx', tier: 'rare', desc: 'The dealer\'s aces count as 1, never 11. Soft hands become hard.',
    applies: () => true,
    preview: () => 'Dealer aces = 1' },
  { id: 'poison', name: 'Poison', tier: 'rare', desc: 'The dealer\'s next card counts +2. Pushes him toward a bust.',
    applies: () => true,
    preview: () => 'Dealer\'s next card +2' },
  { id: 'marked', name: 'Marked', tier: 'common', desc: 'You see the dealer\'s hole card this hand.',
    applies: () => true,
    preview: () => 'See the hole card' },
  // --- New player mods ---
  { id: 'crimson', name: 'Crimson', tier: 'common', desc: 'Red cards count +1 (max 11). Black cards are unchanged.',
    applies: c => RED.includes(c.suit),
    preview: c => `${baseValue(c.rank)} → ${Math.min(baseValue(c.rank) + 1, 11)}` },
  { id: 'safetyNet', name: 'Safety Net', tier: 'common', desc: 'If your hand busts, it drops to 21 instead of losing.',
    applies: () => true,
    preview: () => 'Bust → 21' },
  { id: 'lucky7', name: 'Lucky 7', tier: 'common', desc: 'Value 7. If your hand totals exactly 17, +50% of the pot.',
    applies: c => c.rank === '7',
    preview: () => '7, +50% of pot on 17' },
  { id: 'bigSpender', name: 'Big Spender', tier: 'rare', desc: 'Value 10. If you double down and win, +100% of the pot.',
    applies: () => true,
    preview: () => '10, +100% of pot on doubled win' },
  { id: 'inflate', name: 'Inflate', tier: 'common', desc: 'Value +2 (max 11).',
    applies: c => baseValue(c.rank) < 11,
    preview: c => `${baseValue(c.rank)} → ${Math.min(baseValue(c.rank) + 2, 11)}` },
  { id: 'deflate', name: 'Deflate', tier: 'common', desc: 'Value −2 (min 1).',
    applies: c => baseValue(c.rank) > 1,
    preview: c => `${baseValue(c.rank)} → ${Math.max(baseValue(c.rank) - 2, 1)}` },
  { id: 'aceLow', name: 'Ace Low', tier: 'common', desc: 'Aces count as 1 instead of 11. Safe, but weak.',
    applies: c => c.rank === 'A',
    preview: () => '11 → 1' },
];

// Hand types: Balatro-style scoring. A hand's type multiplies the pot
// (on top of the base win/blackjack payout). Best type wins.
const HAND_TYPES = [
  { id: 'straightFlush', name: 'Straight Flush', mult: 3.0, desc: '5+ cards, same suit, consecutive ranks. Pot ×3.0' },
  { id: 'flush', name: 'Flush', mult: 2.0, desc: '5+ cards, all the same suit. Pot ×2.0' },
  { id: 'straight', name: 'Straight', mult: 1.5, desc: '5+ cards, consecutive ranks. Pot ×1.5' },
  { id: 'threeKind', name: 'Three of a Kind', mult: 1.5, desc: '3 cards of the same rank. Pot ×1.5' },
  { id: 'pair', name: 'Pair', mult: 1.25, desc: '2 cards of the same rank. Pot ×1.25' },
];

function handType(hand) {
  if (!hand || hand.length < 2) return null;
  const ranks = hand.map(c => c.rank);
  const suits = hand.map(c => c.suit);
  const counts = {};
  ranks.forEach(r => counts[r] = (counts[r] || 0) + 1);
  const maxCount = Math.max(...Object.values(counts));
  const isFlush = hand.length >= 5 && suits.every(s => s === suits[0]);
  const isStraight = hand.length >= 5 && isConsecutive(ranks);
  if (isStraight && isFlush) return HAND_TYPES[0];
  if (isFlush) return HAND_TYPES[1];
  if (isStraight) return HAND_TYPES[2];
  if (maxCount >= 3) return HAND_TYPES[3];
  if (maxCount >= 2) return HAND_TYPES[4];
  return null;
}

function isConsecutive(ranks) {
  const order = { A: 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, J: 11, Q: 12, K: 13 };
  const vals = [...new Set(ranks.map(r => order[r]))].sort((a, b) => a - b);
  if (vals.length < 5) return false;
  return vals.every((v, i) => i === 0 || v === vals[i - 1] + 1);
}

// Dealer traps: mods that change how the dealer plays instead of helping
// you directly. TRAP_MODS is the subset Trap Dealer boosts in the draft;
// Marked is also a dealer trap (it reveals his hole card).
const TRAP_MODS = ['rigged', 'hex', 'snare', 'jinx', 'poison'];
const DEALER_TRAP_MODS = [...TRAP_MODS, 'marked'];

function modById(id) { return MODS.find(m => m.id === id); }

// Draft-only upgrades. Re-buying stacks (multiplies) the effect.
// Common: $150. Rare: $300.
const UPGRADES = [
  { id: 'sharpEye', name: 'Sharp Eye', tier: 'common', price: 150,
    desc: 'See the dealer\'s hole card.',
    stack: 'Level 1 reveals the hole card; further levels have no effect.' },
  { id: 'peek', name: 'Peek', tier: 'common', price: 150,
    desc: 'See the next card you will draw.',
    stack: 'Level 2: also see the dealer\'s next card.' },
  { id: 'greedy', name: 'Greedy', tier: 'rare', price: 300,
    desc: 'Blackjack pays 3:1 instead of 3:2.',
    stack: 'Each level adds +1.5 to the payout (4.5:1, 6:1…).' },
  { id: 'highRoller', name: 'High Roller', tier: 'common', price: 150,
    desc: 'Minimum bet grows 15% slower each round.',
    stack: 'Growth multiplier ×0.85 per level.' },
  { id: 'secondChance', name: 'Second Chance', tier: 'rare', price: 300,
    desc: 'Survive one death (revive with 2× the min bet).',
    stack: '+1 life per level.' },
  { id: 'goldRush', name: 'Gold Rush', tier: 'common', price: 150,
    desc: '+1 draft choice after wins.',
    stack: '+1 choice per level.' },
  { id: 'steadyHand', name: 'Steady Hand', tier: 'common', price: 150,
    desc: 'Dealer hits soft 17.',
    stack: 'Level 2: hits soft 18. Level 3: hits hard 17.' },
  { id: 'luckyCharm', name: 'Lucky Charm', tier: 'common', price: 150,
    desc: 'Draft rerolls cost 20% less.',
    stack: '×0.8 cost per level.' },
  { id: 'insurance', name: 'Insurance', tier: 'rare', price: 300,
    desc: 'Recover 25% of your bet when you lose.',
    stack: '+25% per level (max 100%).' },
  { id: 'bold', name: 'Bold', tier: 'common', price: 150,
    desc: 'Double-down wins pay +50% of the pot bonus.',
    stack: '+50% of pot per level.' },
  { id: 'riggedShoe', name: 'Rigged Shoe', tier: 'rare', price: 300,
    desc: 'Your deck is reshuffled after every hand, so modified cards come back sooner.',
    stack: 'Level 2: also reshuffle the dealer\'s shoe.' },
  { id: 'doubleTrouble', name: 'Double Trouble', tier: 'rare', price: 300,
    desc: 'Double down draws 2 cards instead of 1.',
    stack: 'Level 2: double down also pays +50% of the pot.' },
  { id: 'trapDealer', name: 'Trap Dealer', tier: 'common', price: 150,
    desc: 'Dealer traps (Rigged, Hex, Snare, Jinx, Poison) are twice as likely in the draft.',
    stack: '×2 trap odds per level.' },
  { id: 'highStakes', name: 'High Stakes', tier: 'rare', price: 300,
    desc: 'Minimum bet grows 20% faster each round, but wins pay +25% of the pot.',
    stack: '+25% of pot per level.' },
  { id: 'dealerNemesis', name: "Dealer's Nemesis", tier: 'rare', price: 300,
    desc: 'Dealer busts pay +50% of the pot.',
    stack: '+50% of pot per level.' },
];

function upgradeById(id) { return UPGRADES.find(u => u.id === id); }
