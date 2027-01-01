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
  // Dealer traps: these don't touch your hand at all. They rig the
  // dealer's draw, so you feel like you're cheating him.
  { id: 'heavy', name: 'Soft 17', tier: 'common', desc: 'The dealer hits on soft 17.',
    applies: () => true,
    preview: () => 'Dealer hits soft 17' },
  { id: 'feather', name: 'Low Card', tier: 'common', desc: 'When the dealer\'s hand has a low card (2–6), he stands on 16 but hits on 17.',
    applies: () => true,
    preview: () => 'Dealer stands on 16, hits 17, with a low card' },
  { id: 'double', name: 'Double Draw', tier: 'epic', desc: 'The dealer draws 2 cards every time he hits.',
    applies: () => true,
    preview: () => 'Dealer draws 2 per hit' },
  { id: 'null', name: 'Null', tier: 'rare', desc: 'The dealer\'s face cards count as 1 instead of 10, and he hits on 17 and 18. His total stays low, so he keeps drawing — right into the danger zone.',
    applies: () => true,
    preview: () => 'Dealer face cards = 1, hits 17 and 18' },
  { id: 'royal', name: 'Royal', tier: 'common', desc: 'The dealer\'s face cards count as 11 instead of 10.',
    applies: () => true,
    preview: () => 'Dealer face cards = 11' },
  { id: 'aceUp', name: 'Ace Up', tier: 'epic', desc: 'The dealer\'s aces are locked to 12 — they never drop to 1. A+10 busts him (22), but A+7 and A+9 help him (19/21).',
    applies: () => true,
    preview: () => 'Dealer aces locked to 12' },
  { id: 'wild', name: 'Wild', tier: 'epic', desc: 'Your card counts as 10, or 1 if 10 would bust you. With 2+ cards in hand, it instead fills your hand to exactly 21 when that doesn\'t bust you.',
    applies: () => true,
    preview: (c, hand, i) => {
      if (hand === undefined || hand.length < 2) return '10, or 1 if 10 would bust you';
      const others = hand.reduce((s, o, j) => s + (j === i ? 0 : naiveValue(o, hand, j)), 0);
      return others + 10 <= 21 ? `fills your hand to 21 (others total ${others})` : '10, or 1 if 10 would bust you';
    } },
  { id: 'bomb', name: 'Bomb', tier: 'epic', desc: 'Value 10. If your hand busts, this card discards itself instead of busting you.',
    applies: () => true,
    preview: () => '→ 10 (saves you from bust)' },
  { id: 'mirror', name: 'Mirror', tier: 'epic', desc: 'Copies the value of the previous card in your hand. If copying would bust you, it uses its face value instead.',
    applies: () => true,
    preview: (c, hand, i) => {
      if (hand === undefined || i === 0) return 'copies the previous card (face value if it would bust)';
      return `copies ${rankLabel(hand[i - 1].rank)} (${baseValue(hand[i - 1].rank)}) — face value if it would bust`;
    } },
  { id: 'chameleon', name: 'Chameleon', tier: 'epic', desc: 'Takes the value of the highest other card in your hand. If that would bust you, it uses its face value instead.',
    applies: () => true,
    preview: (c, hand, i) => {
      if (hand === undefined || hand.length < 2) return 'copies the highest card in hand (face value if it would bust)';
      let m = baseValue(c.rank);
      hand.forEach((o, j) => { if (j !== i) m = Math.max(m, baseValue(o.rank)); });
      return `→ ${m} (highest card) — face value if it would bust`;
    } },
  { id: 'gilded', name: 'Gilded', tier: 'rare', desc: 'On a win, +50% of the pot as a bonus.',
    applies: () => true,
    preview: () => '+50% of pot on win' },
  { id: 'vampire', name: 'Vampire', tier: 'rare', desc: 'On a win, +25% of the pot. When the dealer busts, +50% of the pot instead.',
    applies: () => true,
    preview: () => '+25% of pot on win, +50% on dealer bust' },
  { id: 'joker', name: 'Joker', tier: 'epic', desc: 'Value 10, or 1 if 10 would bust you. If the Joker drops to 1 to save you and you still win, +100% of the pot.',
    applies: () => true,
    preview: () => '10, or 1 if 10 would bust you' },
  { id: 'rigged', name: 'Rigged', tier: 'epic', desc: 'The dealer\'s first card is always a 2–6. He starts weak.',
    applies: () => true,
    preview: () => 'Dealer\'s first card: 2–6' },
  { id: 'hex', name: 'Hex', tier: 'rare', desc: 'The dealer hits on hard 17. He\'s more likely to bust.',
    applies: () => true,
    preview: () => 'Dealer hits hard 17' },
  { id: 'snare', name: 'Snare', tier: 'rare', desc: 'The dealer\'s 10s count as 11 instead of 10. If his hand contains a 10, he stands on 16 but hits on 17 and 18.',
    applies: () => true,
    preview: () => 'Dealer 10s = 11, stands on 16, hits 17 and 18 with a 10' },
  { id: 'jinx', name: 'Jinx', tier: 'rare', desc: 'The dealer\'s 10s count as 1 instead of 10, and he hits on hard 17 and 18. His total stays low, so he keeps drawing.',
    applies: () => true,
    preview: () => 'Dealer 10s = 1, hits hard 17 and 18' },
  { id: 'poison', name: 'Poison', tier: 'epic', desc: 'The dealer is forced to take one extra card, even on a stand. Pushes him toward a bust.',
    applies: () => true,
    preview: () => 'Dealer takes one extra card' },
  { id: 'curse', name: 'Curse', tier: 'legendary', desc: 'The dealer is doomed: he keeps drawing until he busts. Triggers dealer-bust bonuses.',
    applies: () => true,
    preview: () => 'Dealer busts instantly' },
  { id: 'marked', name: 'Marked', tier: 'common', desc: 'You see the dealer\'s hole card this hand. If the dealer has blackjack, you push instead of losing.',
    applies: () => true,
    preview: () => 'See the hole card; dealer blackjack = push' },
  // --- New player mods ---
  { id: 'crimson', name: 'Crimson', tier: 'rare', desc: 'The dealer\'s red cards count −2 (min 1); red face cards count 1. If his hand has a red card, he hits on 17, 18, and 19.',
    applies: c => RED.includes(c.suit),
    preview: () => 'Dealer\'s red cards −2, hits 17–19 with a red card' },
  { id: 'safetyNet', name: 'Safety Net', tier: 'legendary', desc: 'If your hand busts, it drops to 21 and the hand ends — the dealer plays against your 21.',
    applies: () => true,
    preview: () => 'Bust → 21, hand ends' },
  { id: 'lucky7', name: 'Lucky 7', tier: 'common', desc: 'Value 7. If your hand totals exactly 17, +50% of the pot.',
    applies: c => c.rank === '7',
    preview: () => '7, +50% of pot on 17' },
  { id: 'bigSpender', name: 'Big Spender', tier: 'rare', desc: 'Value 10. If you double down, the dealer stands on 16.',
    applies: () => true,
    preview: () => '10; dealer stands on 16 when you double' },
  { id: 'inflate', name: 'Inflate', tier: 'common', desc: 'When the dealer hits on 16, he draws two cards instead of one.',
    applies: () => true,
    preview: () => 'Dealer draws 2 cards when hitting on 16' },
  { id: 'deflate', name: 'Deflate', tier: 'common', desc: 'The dealer stands on 16 (soft or hard).',
    applies: () => true,
    preview: () => 'Dealer stands on 16' },
  { id: 'aceLow', name: 'Ace Low', tier: 'rare', desc: 'The dealer\'s aces count as 1, never 11. Soft hands become hard.',
    applies: () => true,
    preview: () => 'Dealer aces = 1' },
  { id: 'lucky', name: 'Lucky', tier: 'rare', desc: 'While in hand, every one of your draws has a 15% chance to become the exact card that makes 21.',
    applies: () => true,
    preview: () => '15% chance to draw the card that makes 21' },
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
const TRAP_MODS = ['heavy', 'feather', 'double', 'null', 'royal', 'aceUp', 'aceLow', 'deflate', 'inflate', 'rigged', 'hex', 'snare', 'jinx', 'poison', 'curse', 'crimson'];
const DEALER_TRAP_MODS = [...TRAP_MODS, 'marked'];

function modById(id) { return MODS.find(m => m.id === id); }

// Draft-only upgrades. Re-buying stacks (multiplies) the effect, up to
// each upgrade's max level — maxed upgrades leave the draft pool.
// Prices follow tier: common $150, rare $300, epic $600, legendary $1200.
const UPGRADES = [
  { id: 'sharpEye', name: 'Sharp Eye', tier: 'common', price: 150, max: 1,
    desc: 'See the dealer\'s hole card.',
    stack: 'Max level 1.' },
  { id: 'peek', name: 'Peek', tier: 'common', price: 150, max: 2,
    desc: 'See the next card you will draw.',
    stack: 'Level 2: also see the dealer\'s next card. Max level 2.' },
  { id: 'greedy', name: 'Greedy', tier: 'epic', price: 600, max: 3,
    desc: 'Blackjack pays 3:1 instead of 3:2.',
    stack: 'Each level adds +1.5 to the payout (4.5:1, 6:1…). Max level 3.' },
  { id: 'highRoller', name: 'High Roller', tier: 'common', price: 150, max: 3,
    desc: 'Minimum bet grows 15% slower each round.',
    stack: 'Growth multiplier ×0.85 per level. Max level 3.' },
  { id: 'secondChance', name: 'Second Chance', tier: 'legendary', price: 1200, max: 2,
    desc: 'Survive one death (revive with 2× the min bet).',
    stack: '+1 life per level. Max level 2.' },
  { id: 'goldRush', name: 'Gold Rush', tier: 'rare', price: 300, max: 3,
    desc: '+1 draft choice after wins.',
    stack: '+1 choice per level. Max level 3.' },
  { id: 'steadyHand', name: 'Steady Hand', tier: 'epic', price: 600, max: 3,
    desc: 'Dealer hits soft 17.',
    stack: 'Level 2: hits soft 18. Level 3: hits hard 17. Max level 3.' },
  { id: 'luckyCharm', name: 'Lucky Charm', tier: 'common', price: 150, max: 3,
    desc: 'Draft rerolls cost 20% less.',
    stack: '×0.8 cost per level. Max level 3.' },
  { id: 'luckyDraw', name: 'Lucky Draw', tier: 'rare', price: 300, max: 3,
    desc: 'Every one of your draws has a 15% chance per level to become the exact card that makes 21.',
    stack: '+15% chance per level. Max level 3.' },
  { id: 'insurance', name: 'Insurance', tier: 'epic', price: 600, max: 4,
    desc: 'Recover 25% of your bet when you lose.',
    stack: '+25% per level (max 100%). Max level 4.' },
  { id: 'bold', name: 'Bold', tier: 'rare', price: 300, max: 3,
    desc: 'Double-down wins pay +50% of the pot bonus.',
    stack: '+50% of pot per level. Max level 3.' },
  { id: 'riggedShoe', name: 'Rigged Shoe', tier: 'rare', price: 300, max: 2,
    desc: 'Your deck is reshuffled after every hand, so modified cards come back sooner.',
    stack: 'Level 2: also reshuffle the dealer\'s shoe. Max level 2.' },
  { id: 'doubleTrouble', name: 'Double Trouble', tier: 'epic', price: 600, max: 2,
    desc: 'Double down draws a second card if the first leaves you at 16 or below.',
    stack: 'Level 2: double down also pays +50% of the pot. Max level 2.' },
  { id: 'trapDealer', name: 'Trap Dealer', tier: 'rare', price: 300, max: 3,
    desc: 'Dealer traps are twice as likely in the draft.',
    stack: '×2 trap odds per level. Max level 3.' },
  { id: 'highStakes', name: 'High Stakes', tier: 'rare', price: 300, max: 3,
    desc: 'Minimum bet grows 20% faster each round, but wins pay +25% of the pot.',
    stack: '+25% of pot per level. Max level 3.' },
  { id: 'dealerNemesis', name: "Dealer's Nemesis", tier: 'epic', price: 600, max: 3,
    desc: 'Dealer busts pay +50% of the pot.',
    stack: '+50% of pot per level. Max level 3.' },
  { id: 'rareHunt', name: 'Rare Hunt', tier: 'rare', price: 300, max: 3,
    desc: 'Rare and epic mods are twice as likely in the draft.',
    stack: '×2 rare/epic odds per level. Max level 3.' },
  { id: 'legendaryLuck', name: 'Legendary Luck', tier: 'epic', price: 600, max: 3,
    desc: 'Legendary mods are twice as likely in the draft.',
    stack: '×2 legendary odds per level. Max level 3.' },
];

function upgradeById(id) { return UPGRADES.find(u => u.id === id); }
