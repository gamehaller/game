import type { Card } from '@/type';

export type BlackjackCard = Card & { blackjackValue: number };
export type BlackjackHand = { cards: BlackjackCard[]; points: number; soft: boolean; isBust: boolean; isBlackjack: boolean };

const SUITS = ['♦', '♣', '♥', '♠'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export function createBlackjackDeck(): BlackjackCard[] {
  return Array.from({ length: 52 }, (_, index) => {
    const rank = index % 13;
    const suit = Math.floor(index / 13);
    return {
      id: index + 1,
      value: rank === 0 ? 11 : Math.min(rank + 1, 10),
      blackjackValue: rank === 0 ? 11 : Math.min(rank + 1, 10),
      rank: rank + 1,
      suit,
      label: `${SUITS[suit]}${RANKS[rank]}`,
      image: '',
    };
  });
}

export function shuffleBlackjack(cards: BlackjackCard[]) {
  for (let index = cards.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [cards[index]!, cards[swapIndex]!] = [cards[swapIndex]!, cards[index]!];
  }
  return cards;
}

export function resolveBlackjackHand(cards: BlackjackCard[]): BlackjackHand {
  const aces = cards.filter(card => card.rank === 1).length;
  let points = cards.reduce((sum, card) => sum + card.blackjackValue, 0);
  let softAces = aces;
  while (points > 21 && softAces > 0) {
    points -= 10;
    softAces -= 1;
  }
  return {
    cards,
    points,
    soft: softAces > 0,
    isBust: points > 21,
    isBlackjack: cards.length === 2 && points === 21,
  };
}

export function compareBlackjackHands(player: BlackjackHand, dealer: BlackjackHand) {
  if (player.isBust) return -1;
  if (dealer.isBust) return 1;
  if (player.points === dealer.points) return 0;
  return player.points > dealer.points ? 1 : -1;
}
