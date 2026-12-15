import type { Card, HandResult } from '@/type';

/** 【补充说明】斗牛牌局通用规则与牌组工具，供不同玩法页面复用。 */
export const DEALING_DURATION = 3000;
export const REVEAL_DURATION = 4000;
export const CARD_SUITS = ['♦', '♣', '♥', '♠'] as const;
export const CARD_RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;

export type HandLabelFormatter = {
  bullBull: string;
  bull: (points: number) => string;
  noBull: string;
};

/**
 * 【补充说明】生成标准 52 张牌。
 * 用途：创建每一局的完整牌堆；应用场景：单人场及后续其他斗牛玩法开局。
 * 使用说明：由调用方传入资源 loader，避免规则工具绑定具体页面资源目录。
 */
export function createDeck(loadImage: (name: string) => string): Card[] {
  return Array.from({ length: 52 }, (_, index) => {
    const slot = index % 13;
    return {
      id: index + 1,
      value: slot < 8 ? slot + 2 : slot < 12 ? 10 : 1,
      rank: slot === 12 ? 1 : slot + 2,
      suit: Math.floor(index / 13),
      label: `${CARD_SUITS[Math.floor(index / 13)]}${CARD_RANKS[slot]}`,
      image: loadImage(`card_${index + 1}`),
    };
  });
}

/** 【补充说明】Fisher-Yates 洗牌，确保每局发牌顺序随机。 */
export function shuffle(cards: Card[]) {
  for (let index = cards.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [cards[index]!, cards[swapIndex]!] = [cards[swapIndex]!, cards[index]!];
  }
  return cards;
}

/** 【补充说明】返回空牌手，避免牌局开始前模板访问未定义数据。 */
export function emptyHand(): HandResult {
  return { left: [], right: [], hasBull: false, highestCard: null, result: { label: '', points: 0, multiplier: 0 } };
}

/** 【补充说明】按牌面等级比较牌；牌面相同再按黑桃、红心、梅花、方块比较花色。 */
export function compareCards(left: Card | null, right: Card | null) {
  if (!left || !right) return left ? 1 : right ? -1 : 0;
  if (left.rank !== right.rank) return left.rank - right.rank;
  if (left.suit !== right.suit) return left.suit - right.suit;
  return left.id - right.id;
}

/**
 * 【补充说明】统一牌手胜负比较。
 * 无牛只比较最大牌，避免 K 按 10 点取个位后错误小于 9；有牛时牛牛优先，再比牛点和最大牌。
 */
export function compareHands(left: HandResult, right: HandResult) {
  if (left.hasBull !== right.hasBull) return left.hasBull ? 1 : -1;
  if (!left.hasBull) return compareCards(left.highestCard, right.highestCard);
  if (left.result.points !== right.result.points) {
    if (left.result.points === 0) return 1;
    if (right.result.points === 0) return -1;
    return left.result.points - right.result.points;
  }
  return compareCards(left.highestCard, right.highestCard);
}

/**
 * 【补充说明】解析五张牌的斗牛牌型并按结算规则拆分左右牌组。
 * 有牛为左三右二；无牛为左四右一，最大牌固定在右侧最后一张。
 */
export function resolveHand(cards: Card[], labels: HandLabelFormatter): HandResult {
  let left = cards.slice(0, 3);
  let right = cards.slice(3);
  let found = false;
  for (let a = 0; a < cards.length - 2 && !found; a += 1) {
    for (let b = a + 1; b < cards.length - 1 && !found; b += 1) {
      for (let c = b + 1; c < cards.length && !found; c += 1) {
        if ((cards[a]!.value + cards[b]!.value + cards[c]!.value) % 10 === 0) {
          const selected = new Set([a, b, c]);
          left = [cards[a]!, cards[b]!, cards[c]!];
          right = cards.filter((_, index) => !selected.has(index));
          found = true;
        }
      }
    }
  }
  const highestCard = cards.reduce<Card | null>((highest, card) => compareCards(card, highest) > 0 ? card : highest, null);
  if (!found && highestCard) {
    left = cards.filter(card => card.id !== highestCard.id);
    right = [highestCard];
  }
  const points = right.reduce((sum, card) => sum + card.value, 0) % 10;
  const label = found ? points === 0 ? labels.bullBull : labels.bull(points) : labels.noBull;
  const multiplier = found ? points === 0 ? 5 : points >= 7 ? points - 5 : points >= 1 ? 1 : 0 : 0;
  return { left, right, hasBull: found, highestCard, result: { label, points, multiplier } };
}

/** 【补充说明】格式化无牛牌型结果，补充显示用于比较的最大牌。 */
export function formatHandResult(hand: HandResult) {
  if (hand.hasBull || !hand.highestCard) return hand.result.label;
  return `${hand.result.label} · ${hand.highestCard.label.slice(0, 1)} ${hand.highestCard.label.slice(1)}`;
}
