/** 单人炸金花：A最大、A23为最小顺子、不比较花色、不设特殊235。 */
export interface ThreeCard { id: number; rank: number; suit: number; label: string }
export const THREE_CARD_NAMES = ['单张', '对子', '顺子', '金花', '顺金', '豹子'] as const;
export function createThreeCardDeck(): ThreeCard[] {
  return Array.from({ length: 52 }, (_, id) => {
    const rank = id % 13 + 1, suit = Math.floor(id / 13);
    return { id, rank, suit, label: `${['♦', '♣', '♥', '♠'][suit]}${['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'][rank - 1]}` };
  });
}
export function randomThreeCardInt(bound: number) {
  const limit = Math.floor(0x100000000 / bound) * bound;
  const bytes = new Uint32Array(1);
  do { crypto.getRandomValues(bytes); } while (bytes[0]! >= limit);
  return bytes[0]! % bound;
}
export function dealThreeCard() {
  const deck = createThreeCardDeck();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomThreeCardInt(i + 1);
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return { player: deck.slice(0, 3), opponent: deck.slice(3, 6) };
}
export function evaluateThreeCard(cards: readonly ThreeCard[]) {
  if (cards.length !== 3 || new Set(cards.map(c => c.id)).size !== 3) throw new Error('Invalid three-card hand');
  const ranks = cards.map(c => c.rank === 1 ? 14 : c.rank).sort((a, b) => b - a);
  const flush = cards.every(c => c.suit === cards[0]!.suit);
  const straightHigh = ranks.join(',') === '14,3,2' ? 3 : ranks[0]! - ranks[1]! === 1 && ranks[1]! - ranks[2]! === 1 ? ranks[0]! : 0;
  const triple = ranks[0] === ranks[2];
  const pair = ranks[0] === ranks[1] ? ranks[0]! : ranks[1] === ranks[2] ? ranks[1]! : 0;
  const category = triple ? 5 : flush && straightHigh ? 4 : flush ? 3 : straightHigh ? 2 : pair ? 1 : 0;
  const kickers = triple ? [ranks[0]!] : straightHigh ? [straightHigh] : pair ? [pair, ranks.find(r => r !== pair)!] : ranks;
  return { category, name: THREE_CARD_NAMES[category]!, kickers };
}
export function compareThreeCard(a: readonly ThreeCard[], b: readonly ThreeCard[]) {
  const left = evaluateThreeCard(a), right = evaluateThreeCard(b);
  if (left.category !== right.category) return Math.sign(left.category - right.category);
  for (let i = 0; i < left.kickers.length; i++) {
    if (left.kickers[i] !== right.kickers[i]) return Math.sign(left.kickers[i]! - right.kickers[i]!);
  }
  return 0;
}
export const THREE_CARD_RULES = [
  { title: '炸金花 · 人机对局', description: '使用52张扑克牌，你与电脑各发3张，先各下1份底注。仅使用体验积分，无需钱包，不扣代币；电脑积分由试玩系统提供。' },
  { title: '牌型顺序', description: '豹子＞顺金＞金花＞顺子＞对子＞单张。A最大，A23是最小顺子，QKA是最大顺子；KA2不是顺子。不设235吃豹子等特殊规则。' },
  { title: '同牌型比较', description: '豹子比点数，顺金和顺子比最大点数，对子先比对子再比单牌；金花与单张按从大到小逐张比较。不比较花色，完全相同时电脑赢。' },
  { title: '全程暗牌', description: '双方在对局结束前均不可看牌，跟注投入当前单注。电脑仅按轮次和随机策略跟注、加注或弃牌，不根据牌力决策。' },
  { title: '跟注、加注与开牌', description: '第一轮即可直接开牌，也可继续跟注或加注。加注把单注翻倍，最高为底注4倍；达到上限后仍可跟注。开牌支付当前单注的2倍，电脑不再跟注；积分不足时可投入全部余额开牌。电脑跟注后满10轮或你的余额耗尽会自动开牌。' },
  { title: '底池与离桌', description: '赢家获得整个底池，无抽水。弃牌只损失已投入积分，未结束时离开或刷新按弃牌处理，不退已投入积分。积分不足10时可免费补充至1000；记录保存在当前浏览器。' },
] as const;
