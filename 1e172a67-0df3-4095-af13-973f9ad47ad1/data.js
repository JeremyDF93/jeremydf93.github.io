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
  { id: 'wild', name: 'Wild', tier: 'rare', desc: 'Counts as 10, or 1 if 10 would bust you.',
    applies: () => true,
    preview: () => '10 or 1' },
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
  { id: 'magnet', name: 'Magnet', tier: 'rare', desc: 'When drawn, immediately draw one extra card for free — no Hit needed.',
    applies: () => true,
    preview: () => 'Draws an extra card when drawn' },
  { id: 'gilded', name: 'Gilded', tier: 'common', desc: 'On a win, +25% of the pot as a bonus.',
    applies: () => true,
    preview: () => '+25% of pot on win' },
  { id: 'vampire', name: 'Vampire', tier: 'common', desc: 'When the dealer busts, +25% of the pot as a bonus.',
    applies: () => true,
    preview: () => '+25% of pot on dealer bust' },
  { id: 'joker', name: 'Joker', tier: 'rare', desc: 'Value 0. If you win with exactly 21, +50% of the pot.',
    applies: () => true,
    preview: () => '0, +50% of pot on 21' },
];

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
    desc: 'Double-down wins pay +25% of the pot bonus.',
    stack: '+25% of pot per level.' },
];

function upgradeById(id) { return UPGRADES.find(u => u.id === id); }
