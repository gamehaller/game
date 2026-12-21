import type { ArcadeRule } from '@/type';
import { ARCADE_GAMES } from '@/utils/arcadeGames';
import { PAI_GOW_RULES } from '@/utils/paiGow';
import { THREE_CARD_RULES } from '@/utils/threeCard';

/**
 * 【补充说明】玩法介绍弹窗的两种版本。
 * 用途：`simple` 给一般玩家看（不讲 hash、合约名词），`detailed` 给想核对的人看（含链上算法）。
 * 使用场景：`pop_components/gameIntroduction`，首页与各游戏页打开时内容一致。
 * 使用说明：`formula` 是对照 `* V2 对接.md` §3 / §8 写的算式，原样显示、不翻译，所以只用英文识别符；
 *   合约改算法时要一起改这里。标题与说明是 i18n key（中文原文），三语都要补。
 */
export type GameIntroduction = { summary: string; simple: readonly ArcadeRule[]; detailed: readonly ArcadeRule[] };

const FAIRNESS_STAKE_CAP = { title: '公平性前提', description: '结果只由区块hash决定，出块的验证者可以在封块前调整区块内容来影响hash，所以公平性等同于「信任验证者不参与下注」。单局损失以链上的单局押注上限为界。' } as const;
/** 简单版：把「区块指纹决定」的结论说出来。 */
const TRUST_SIMPLE = { title: '为什么可以放心', description: '结果不是谁按出来的：你下注时，决定结果的区块还没产生；公式写死在合约里，营运方没有能偷偷填的数字；同一个区块指纹，任何人都能重算出一模一样的结果。唯一的前提是出块的验证者不参与下注（见详细版）。' } as const;
/** 详细版：玩家、营运方、验证者各自能不能影响结果。 */
const WHO_CAN = { title: '谁能影响结果', description: '玩家：不能，下注时区块还没产生；需要出招的游戏，出招先做成承诺上链，之后改不了。营运方：不能，合约里没有营运方能填的随机数，只能调赔率、每局时间等，而且下注当下的倍率会写进注单。出块的验证者：理论上可以重抽区块hash，所以公平性的前提是验证者不参与下注。' } as const;
const FAIRNESS_HOUSE_CAP = { title: '公平性前提', description: '结果只由区块hash决定，出块的验证者可以在封块前调整区块内容来影响hash，所以公平性等同于「信任验证者不参与下注」。单局损失上限为庄家的可用额度。' } as const;

/** 幸运数字、猜正反、骰宝三款「按期开奖」的游戏共用：怎么走与不要关页。 */
const DRAW_FLOW = { title: '一期怎么走', description: '第一笔下注就开出这一期，停止下注后要有人送「锁定」，记下锁定区块；下一个区块起才能送「开奖」，中奖的注再送「领奖」。这些交易平常由浏览器里的游戏钱包自动送，玩家只在下注时确认一次。' } as const;
const DRAW_KEEP_OPEN = { title: '开奖前请勿关闭页面', description: '开奖、领奖都由这个页面里的游戏钱包自动送。锁定后256个区块内没开奖就流局，所有注都算输，所以开奖前请别关闭页面。' } as const;
const DRAW_FORFEIT = { title: '流局', description: '锁定区块的hash只能读一段时间（256个区块，时间依链的出块速度而定）。过期还没开奖就是流局：不开号码、所有注判输，没有退款也没有补偿。' } as const;

const rockPaperScissors: GameIntroduction = {
  summary: '剪刀石头布玩法介绍说明',
  simple: [
    { title: '怎么玩', description: '选石头、剪刀或布，再选押注金额后开始。你的对手是庄家，也就是游戏合约本身。' },
    { title: '怎么赢', description: '石头赢剪刀、剪刀赢布、布赢石头。赢了拿回2倍押注，平手退回押注，输了押注归庄家。庄家若设了抽水，只从赢的净利扣（费率见下注设置），平手与退款不抽。' },
    { title: '庄家出什么由谁决定', description: '你出的拳会先加密锁好再送出；庄家的拳由你开局那个区块的「指纹」（区块hash）算出来。你下注时这个指纹还不存在，所以你、庄家、营运方都没法偷看或改结果。' },
    TRUST_SIMPLE,
    { title: '请勿关闭页面', description: '开局后约1～2秒会自动开牌结算。10分钟内没开牌会判你输，所以开牌前请别关闭页面。' },
  ],
  detailed: [
    { title: '剪刀石头布基础规则', description: '玩家押注并送出出拳承诺，庄家（合约）从资金池押同样金额，奖池为2倍押注。下一个区块起由游戏钱包自动开牌，同一笔交易算出庄家出拳、比胜负并派彩。赢家拿走奖池，平手各退押注；没有手续费，期望值为0。', formula: 'pot = 2 * bet\nwin -> pot · draw -> bet · lose -> 0' },
    { title: '出拳承诺', description: '你的出拳和一个随机seed先在本机算成承诺上链，seed只存在这个浏览器。开牌时才公开出拳与seed，合约核对承诺一致才算数，所以送出后不能改拳。', formula: 'commitment = keccak256(abi.encode(chainId, router, player, choice, seed))' },
    { title: '庄家出拳怎么算', description: '庄家出拳只由开局交易所在区块的hash与局号决定。你的承诺在同一笔交易写入，那时这个hash还不存在，所以双方都无法预知；结算后任何人都能重算。1是石头、2是布、3是剪刀。', formula: 'HOUSE_DOMAIN = keccak256("game.scissor-stone-paper.v2.house")\nhouseChoice  = 1 + uint256(keccak256(abi.encode(\n                 HOUSE_DOMAIN, blockhash(createBlock), roundId))) % 3\n// 1 Rock · 2 Paper · 3 Scissors\nx beats y  <=>  (x + 3 - y) % 3 == 1' },
    { title: '开牌期限', description: '开牌期限是开局后10分钟，且开局区块的hash还读得到，取较早者。过期判庄家赢，不退款。seed遗失（清除数据、换装置、无痕窗口）就无法开牌，请用「导出备份」保存。' },
    { title: '胜负目标', description: '单局即时结算，平局后也可立即开始下一局。' },
    { title: '本场表现说明', description: '本场表现只统计这个浏览器里的对局。' },
    WHO_CAN,
    FAIRNESS_STAKE_CAP,
  ],
};

const headsOrTails: GameIntroduction = {
  summary: '猜正反玩法介绍说明',
  simple: [
    { title: '怎么玩', description: '选正面或反面后下注。每一期有固定的下注时间，时间到了统一开奖。' },
    { title: '怎么赢', description: '猜中拿回押注×倍率（预设2倍，已含本金）；猜错押注归庄家。' },
    { title: '结果由谁决定', description: '停止下注后，「锁定」那笔交易所在区块的指纹（区块hash）决定这一期的结果。下注时这个区块还没产生，所以没有人能事先知道。' },
    TRUST_SIMPLE,
    DRAW_KEEP_OPEN,
  ],
  detailed: [
    { title: '猜正反基础规则', description: '庄家连续开局，玩家选择正面或反面，以链上开放的代币下注；封盘后等待链上开奖。' },
    { title: '猜正反赔率', description: '猜中按下注时倍率领取派彩，倍率包含本金；猜错不返还。下注后营运方调整倍率，不影响已下的注。', formula: 'payout = win ? bet * multiplierBps / 10000 : 0   // 20000 = 2x' },
    DRAW_FLOW,
    { title: '结果怎么算', description: '取锁定区块的hash，和固定的域名常数一起再做一次keccak256，看最低位：0是正面，1是反面。页面会自动重算并显示验证结果。', formula: 'RESULT_DOMAIN = keccak256("game.guess-coin.result")\nentropy = blockhash(lockBlock)\nbit     = uint256(keccak256(abi.encodePacked(\n            RESULT_DOMAIN, bytes32(0), entropy))) & 1\n// bit 0 = Heads · bit 1 = Tails' },
    DRAW_FORFEIT,
    WHO_CAN,
    FAIRNESS_HOUSE_CAP,
  ],
};

const winGo: GameIntroduction = {
  summary: '幸运数字玩法介绍说明',
  simple: [
    { title: '怎么玩', description: '每一期开出0到9其中一个号码。可以押号码、颜色（红、绿、紫）、大小或单双，也可以同时押好几项。' },
    { title: '怎么赢', description: '押中号码拿9倍，红、绿、大、小、单、双拿2倍，紫拿4倍（都含本金，以面板为准）。0同时算红和紫，5同时算绿和紫。' },
    { title: '号码由谁决定', description: '停止下注后，「锁定」那笔交易所在区块的指纹（区块hash）决定开出的号码。下注时这个区块还没产生，所以没有人能事先知道。' },
    TRUST_SIMPLE,
    DRAW_KEEP_OPEN,
  ],
  detailed: [
    { title: '幸运数字基础规则', description: '庄家按链上设定连续开期，可押颜色、号码、大小或单双。每一注独立提交，封盘后等待开奖。' },
    { title: '幸运数字颜色玩法', description: '红色对应偶数，绿色对应奇数，紫色对应0或5。0号为红紫组合色，5号为绿紫组合色；倍率以当前面板为准。' },
    { title: '幸运数字单号玩法', description: '从0至9中选择一个号码，开奖结果与所选号码一致即中奖；0也是有效的开奖结果。' },
    { title: '幸运数字大小单双玩法', description: '5至9为大，0至4为小；奇数为单，偶数为双。倍率以当前面板为准。' },
    { title: '幸运数字结算规则', description: '每注派彩按下注时倍率固定，派彩包含本金。中奖后由游戏钱包自动领取，未中奖无需交易。', formula: 'payout = win ? bet * multiplierBps[pick] / 10000 : 0\n// default: number 90000 · violet 40000 · red/green/big/small/odd/even 20000' },
    DRAW_FLOW,
    { title: '结果怎么算', description: '取锁定区块的hash，和固定的域名常数一起再做一次keccak256，除以10取余数就是号码，颜色由号码决定。页面会自动重算并显示验证结果。', formula: 'RESULT_DOMAIN = keccak256("game.lucky-number.result")\nentropy = blockhash(lockBlock)\nnumber  = uint256(keccak256(abi.encodePacked(\n            RESULT_DOMAIN, bytes32(0), entropy))) % 10\ncolor   = number == 0 ? Red+Violet\n        : number == 5 ? Green+Violet\n        : number % 2 == 0 ? Red : Green' },
    DRAW_FORFEIT,
    WHO_CAN,
    FAIRNESS_HOUSE_CAP,
  ],
};

const k3: GameIntroduction = {
  summary: '骰宝玩法介绍说明',
  simple: [
    { title: '怎么玩', description: '每一期掷三颗骰子。可以押大小、单双、和值、对子、豹子、顺子等，整张注单一次送出。' },
    { title: '怎么赢', description: '押中拿回押注×倍率（含本金）。大小单双是2倍，越难出现的组合倍率越高，以下注面板为准。三颗骰子一样（豹子）时，大小单双都不中。' },
    { title: '骰子由谁决定', description: '停止下注后，「锁定」那笔交易所在区块的指纹（区块hash）决定三颗骰子的点数。下注时这个区块还没产生，所以没有人能事先知道。' },
    TRUST_SIMPLE,
    DRAW_KEEP_OPEN,
  ],
  detailed: [
    { title: '骰宝基础规则', description: '每局掷出三枚六面骰子，根据三枚骰子的点数、和值和组合结果结算。' },
    { title: '骰宝大小单双', description: '和值11至18为大，和值3至10为小；同时可猜和值单双。出现三枚相同的豹子时，大小单双均不中奖。' },
    { title: '骰宝和值与组合', description: '可猜和值3至18、大小单双、二连、三连、顺子或三不同；赔率以下注面板显示为准。' },
    { title: '骰宝默认赔率', description: '猜中拿回的总额（含本金）：大、小、单、双2倍；二连2.3倍；三连（任一豹子）34.56倍；顺子8.64倍；三不同1.73倍；和值3或18为207.36倍，4或17为69.12倍，5或16为34.56倍，6或15为20.74倍，7或14为13.83倍，8或13为9.88倍，9或12为8.30倍，10或11为7.68倍。以上为合约默认值，营运方可调整，以下注面板为准。' },
    { title: '骰宝结算规则', description: '整张注单一笔交易提交，派彩按下注时倍率固定且包含本金。中奖后由游戏钱包自动领取。', formula: 'sum    = dice[0] + dice[1] + dice[2]\ntriple = dice[0] == dice[1] && dice[1] == dice[2]\nbig = !triple && sum >= 11 · small = !triple && sum <= 10\nodd = !triple && sum % 2 == 1 · even = !triple && sum % 2 == 0\npayout = win ? bet * multiplierBps[kind] / 10000 : 0' },
    DRAW_FLOW,
    { title: '结果怎么算', description: '取锁定区块的hash，和固定的域名常数一起再做一次keccak256得到一个大数，依序除以6取余数加1，就是第一、二、三颗骰子。页面会自动重算并显示验证结果。', formula: 'RESULT_DOMAIN = keccak256("game.sic-bo.result")\nh = uint256(keccak256(abi.encodePacked(\n      RESULT_DOMAIN, bytes32(0), blockhash(lockBlock))))\nfor i in 0..2:\n  dice[i] = h % 6 + 1\n  h = h / 6' },
    DRAW_FORFEIT,
    WHO_CAN,
    FAIRNESS_HOUSE_CAP,
  ],
};

const paiGow: GameIntroduction = {
  summary: '小牌九 · 两张比大小',
  simple: [
    { title: '怎么玩', description: '每局发四张骨牌：闲两张、庄两张。你只能押「闲」，同一局所有玩家押的都是同一手牌，一起赢或一起输。' },
    { title: '怎么赢', description: '闲的牌比庄大就赢，拿回押注×赔率（含本金，以页面为准）；庄大或打平都算输。对子最大，不是对子就看两张点数相加的个位，9点最大。' },
    { title: '牌由谁决定', description: '停止下注后，「锁定」那笔交易所在区块的指纹（区块hash）决定发哪四张牌。下注时这个区块还没产生，所以没有人能事先知道。' },
    TRUST_SIMPLE,
    DRAW_KEEP_OPEN,
  ],
  detailed: [
    ...PAI_GOW_RULES.filter(rule => rule.title !== '公平性前提'),
    { title: '比牌怎么算', description: '对子一律大于非对子；非对子看点数，同点比较大的单牌；分数相同或0点归庄。', formula: 'pairScore    = 256 + pairRank              // 至尊宝 16, 天 15 … 杂五 1\nnonPairScore = points == 0 ? 0 : points * 16 + higherTileRank\npoints       = (pips(a) + pips(b)) % 10   // 丁三/二四 = 3 or 6, the better\nplayerWins   = score(player) > score(banker)   // tie -> banker\npayout = playerWins ? bet * multiplierBps / 10000 : 0   // 19400 = 1.94x' },
    { title: '发牌怎么算', description: '取锁定区块的hash，和固定的域名常数一起再做一次keccak256得到一个大数。每发一张就除以剩余牌数取余数k，从还没发出的牌里按牌号由小到大取第k张。依序是闲1、闲2、庄1、庄2。', formula: 'RESULT_DOMAIN = keccak256("game.pai-gow.result")\nh = uint256(keccak256(abi.encodePacked(\n      RESULT_DOMAIN, blockhash(lockBlock))))\nfor i in 0..3:\n  n = 32 - i\n  k = h % n;  h = h / n\n  tile[i] = k-th unused tile (ascending id, from 0)\n// tile = [player1, player2, banker1, banker2]\n// tile id (pairs of two)\n0-1 天 · 2-3 地 · 4-5 人 · 6-7 和 · 8-9 梅 · 10-11 长三 · 12-13 板凳\n14-15 斧头 · 16-17 红头十 · 18-19 高脚七 · 20-21 铜锤六\n22-23 杂九 · 24-25 杂八 · 26-27 杂七 · 28-29 杂五 · 30 丁三 · 31 二四\npairRank = 15 - (id >> 1)   // 天 15 … 杂五 1, 丁三/二四 0' },
    WHO_CAN,
    FAIRNESS_HOUSE_CAP,
  ],
};

const nineThirty: GameIntroduction = {
  summary: '九点半玩法介绍说明',
  simple: [
    { title: '怎么玩', description: '你和庄家各拿两张牌，比谁更接近9点半。A到9照牌面算，10算0点，J、Q、K各算半点；两张加起来只看个位。' },
    { title: '怎么赢', description: '你的点数比庄家大就赢，同点算庄家赢。赢家是9点半而且对方比较低时赢两倍，其他情况赢一倍。' },
    { title: '牌由谁决定', description: '发牌一半看你浏览器里先锁好的随机数，一半看你开局那个区块的指纹（区块hash）。开局时那个指纹还不存在，所以没有人能事先知道。' },
    TRUST_SIMPLE,
    { title: '请勿关闭页面', description: '开局后约1～2秒会自动开牌。10分钟内没开牌判你输，押下的保证金全归庄家，所以开牌前请别关闭页面。' },
  ],
  detailed: [
    { title: '九点半基础规则', description: '庄家与闲家各发两张牌，双方点数最高为9点半；闲家点数更高获胜，点数一致则庄家胜。' },
    { title: '九点半点数计算', description: 'A至9按牌面计点，10为0点，J、Q、K各为半点。' },
    { title: '半点规则', description: '两张点数相加只取个位数，保留半点；例如8加7为5点，9点半最大。' },
    { title: '九点半赔率', description: '双方各缴合约规定的保证金。普通输赢为一倍基本押注；赢家9点半且对方较低，或对方逾时未开牌时为两倍。同点庄家胜，双方9点半仍为一倍。净盈亏等于返还减保证金。', formula: 'halfPts(c): r = c % 13\n  r <= 8  -> 2 * (r + 1)   // A..9\n  r == 9  -> 0             // 10\n  r >= 10 -> 1             // J Q K\npoints  = (halfPts(a) + halfPts(b)) % 20   // 19 = 9.5\n// 8 + 7: (16 + 14) % 20 = 10 -> 5 points\nplayerWins = playerPoints > housePoints    // tie -> house\nmult    = (winnerPoints == 19 && playerPoints != housePoints) ? 2 : 1\ndeposit = 2 * bet\nwinner gets deposit + bet * mult · loser gets deposit - bet * mult' },
    { title: '开局与开牌', description: '开局时合约收2倍押注作保证金，庄家锁同样金额。你的随机seed先在本机做成承诺上链，只存在这个浏览器。下一个区块起由游戏钱包自动开牌，同一笔交易发牌、比牌、派彩。' },
    { title: '发牌怎么算', description: '庄家的seed由开局区块的hash与局号算出，再和你的seed合成总种子，只洗牌堆前4张：你拿第1、3张，庄家拿第2、4张。点数以半点为单位，19就是9点半。', formula: 'HOUSE_DOMAIN = keccak256("game.nine-and-half.v2.house")\nhouseSeed = keccak256(abi.encode(\n              HOUSE_DOMAIN, blockhash(createBlock), roundId))\nmaster    = keccak256(abi.encodePacked(playerSeed, houseSeed))\ndeck = [0..51]\nfor i in 0..3:\n  j = i + uint256(keccak256(abi.encodePacked(master, i))) % (52 - i)\n  swap(deck[i], deck[j])\nplayer = [deck[0], deck[2]] · house = [deck[1], deck[3]]\npoints = (halfPts(a) + halfPts(b)) % 20   // 19 = 9.5\nrank = c % 13   // 0..8 -> A..9 · 9 -> 10 · 10..12 -> J Q K (suit ignored)' },
    { title: '开牌期限', description: '开牌期限是开局后10分钟，且开局区块的hash还读得到，取较早者。过期判你输，保证金全归庄家，不退款。seed遗失（清除数据、换装置、无痕窗口）就无法开牌，请用「导出备份」保存。' },
    WHO_CAN,
    FAIRNESS_STAKE_CAP,
  ],
};

const blackjack: GameIntroduction = {
  summary: '二十一点玩法介绍说明',
  simple: [
    { title: '怎么玩', description: '和庄家比谁更接近21点，超过21点就爆牌输掉。2到10照牌面算，J、Q、K算10点，A算1点或11点，自动取对你较好的。' },
    { title: '怎么操作', description: '开局后可以「要牌」再拿一张，或「停牌」不拿了。你停牌后，庄家不到17点就一直补牌。' },
    { title: '怎么赢', description: '赢了拿回2倍押注；头两张就是21点（黑杰克）拿回2.5倍；平手退回押注；输了押注归庄家。' },
    { title: '牌由谁决定', description: '每一张牌由你按下按钮那笔交易所在区块的指纹（区块hash）决定，所以按完要等约1～2秒才出牌。没有人能事先知道下一张是什么。' },
    TRUST_SIMPLE,
    { title: '请勿关闭页面', description: '每个决定有10分钟期限，超时判你输，所以牌局进行中请别关闭页面。' },
  ],
  detailed: [
    { title: '目标', description: '比庄家更接近21点，超过21点即爆牌。庄家就是游戏合约本身，每局一副新牌，不放回。' },
    { title: '牌面点数', description: '2到10按牌面计分，JQK为10点，A按1点或11点自动取最优；前两张就是21点才算天生21点（黑杰克）。' },
    { title: '庄家规则', description: '庄家只发一张明牌，没有暗牌。玩家结束（停牌、到21点、爆牌）后，庄家不到17点就补牌，软17也停。' },
    { title: '结算赔率', description: '普通胜利拿回2倍押注，天生21点按3比2（拿回押注加1.5倍），和局退回本金，输不返还。倍率含本金，派彩以链上为准。', formula: 'total = sum(A = 11, J/Q/K = 10, else face)\nwhile total > 21 && softAces > 0: total -= 10\ndealer hits while total < 17               // stands on soft 17\nblackjack -> bet + bet * 3 / 2 · win -> 2 * bet · push -> bet · lose -> 0' },
    { title: '牌由区块决定', description: '每一张牌都由「要这张牌的那笔交易」所在区块的hash决定，所以按下开始、要牌、停牌之后，牌要等下一个区块才出现（约1～2秒）。送出时那个hash还不存在，没人能预知；之后任何人都能重算。' },
    { title: '发牌怎么算', description: '第n张牌（你和庄家合计，从0数起）用对应区块的hash、局号与n算出j，从还没发出的牌里由小到大取第j张。开局区块发你两张、庄家明牌一张；每次要牌用那次要牌的区块；庄家补牌用你最后一个动作的区块。', formula: 'CARD_DOMAIN = keccak256("game.blackjack.v2.card")\nj = uint256(keccak256(abi.encode(\n      CARD_DOMAIN, blockHash, roundId, n))) % (52 - n)\ncard[n] = j-th unused card (ascending, from 0)\n// createBlock: n = 0, 1 -> player · n = 2 -> dealer\n// each hit: the hit\'s block\n// dealer draws: block of the player\'s last action\nrank = c % 13   // 0 A · 1..9 -> 2..10 · 10 J · 11 Q · 12 K\nsuit = c / 13   // 0 ♠ · 1 ♥ · 2 ♦ · 3 ♣' },
    { title: '只跳一次钱包', description: '开局时把浏览器里的游戏钱包登记成这一局的代打者，之后要牌、停牌由它直接送，整手牌只在开局跳一次钱包确认。它只放手续费，碰不到押注与派彩。' },
    { title: '期限与结算', description: '每个决定有期限（目前10分钟，且上一张牌的区块hash还要读得到）。手牌结束后要有人送结算才会派彩，平常由游戏钱包自动送。超过期限没做决定、或一直没人结算到区块hash过期，都判输本金，不退款——所以牌局进行中请勿关闭页面。' },
    { title: '一人一局', description: '同时只能有一局进行中；重新整理页面或换装置后，页面会自动找回那一局继续打。' },
    WHO_CAN,
    FAIRNESS_STAKE_CAP,
  ],
};

const niuniu: GameIntroduction = {
  summary: '玩法介绍说明',
  simple: [
    { title: '怎么玩', description: '你和庄家各拿5张牌，不用做任何决定，按开始就发牌比大小。' },
    { title: '什么是牛', description: '5张里挑3张，加起来是10的倍数就是「有牛」。牛几看5张总和的个位，个位是0叫「牛牛」，最大。A算1点，10、J、Q、K都算10点。' },
    { title: '怎么赢', description: '有牛赢没牛，牛大的赢；一样大就比最大的那张牌，永远分得出输赢。牛7到牛牛赢得更多（2到5倍）。' },
    { title: '牌由谁决定', description: '10张牌全由你开局那个区块的指纹（区块hash）决定。送出时这个指纹还不存在，所以没有人能事先知道。' },
    TRUST_SIMPLE,
    { title: '请勿关闭页面', description: '开局时先押5倍保证金，结算后多的退回。256个区块内没结算会没收全部保证金，所以等待结算时请别关闭页面。' },
  ],
  detailed: [
    { title: '基础规则', description: '使用一副标准扑克牌，共52张；每局玩家与庄家各发5张，不重复。庄家就是游戏合约本身，玩家不做任何决定。' },
    { title: '保证金是5倍', description: '押注金额是「基本押注」，开局时合约先向玩家收5倍保证金（5倍是牛牛的倍率，也就是任一方最多会输的钱），庄家同时锁同样的金额；结算后多的退回。余额检查也以5倍计。' },
    { title: '牌面大小', description: '牌面大小按A、2、3、4、5、6、7、8、9、10、J、Q、K递增，A最小，K最大；无牛结算时也按此顺序比较最大牌，同大小再比花色（黑桃、红心、梅花、方块）。' },
    { title: '凑牛方法', description: '从5张牌中选出3张，使点数之和为10的倍数，即为「牛」；牛点为5张总和取个位数。A算1点，J、Q、K、10都算10点。' },
    { title: '牛点与倍率', description: '牛1至牛6为1倍，牛7为2倍，牛8为3倍，牛9为4倍，牛牛为5倍。赢家用自己牌型的倍率：玩家赢拿玩家的倍率，玩家输付庄家的倍率。', formula: 'pts(c)  = A -> 1 · 2..9 -> face · 10/J/Q/K -> 10\nhasBull = some 3 of 5 cards: sum % 10 == 0\nbullPts = sum(5 cards) % 10                // 0 = 牛牛\nmult    = 牛牛 5 · 牛9 4 · 牛8 3 · 牛7 2 · else 1\ndeposit = 5 * bet\nplayerWins -> deposit + bet * playerMult\nelse       -> deposit - bet * bankerMult' },
    { title: '结算规则', description: '有牛大于无牛；都有牛就比牛点（牛牛最大）；牛点相同或都无牛则比最大牌与花色。同一副牌没有重复的牌，所以永远分得出输赢，不会和局。派彩是含保证金的总额，净输赢等于派彩减保证金。' },
    { title: '牌由区块决定', description: '两手共10张牌全由开局那笔交易所在区块的hash决定，下一个区块就出牌（约1～2秒）。送出时那个hash还不存在，没人能预知；之后任何人都能重算。' },
    { title: '发牌怎么算', description: '10张牌都用开局区块的同一个hash。第n张（0到4给玩家、5到9给庄家）用hash、局号与n算出j，从还没发出的牌里由小到大取第j张。', formula: 'CARD_DOMAIN = keccak256("game.niuniu.v2.card")\nfor n in 0..9:\n  j = uint256(keccak256(abi.encode(\n        CARD_DOMAIN, blockhash(createBlock), roundId, n))) % (52 - n)\n  card[n] = j-th unused card (ascending, from 0)\n// n = 0..4 -> player · n = 5..9 -> banker\nrank = c % 13   // 0..8 -> 2..10 · 9 J · 10 Q · 11 K · 12 A\nsuit = c / 13   // 0 ♦ · 1 ♣ · 2 ♥ · 3 ♠   (compare ♠ > ♥ > ♣ > ♦)' },
    { title: '结算与期限', description: '出牌后要有人送结算才会派彩，平常由浏览器里的游戏钱包自动送，每局只跳一次钱包确认（开局）。结算有期限：开局区块的hash还读得到（256个区块，时间依链的出块速度而定）；过期就没收全部5倍保证金，即使那手牌是赢的——所以等待结算时请勿关闭页面。' },
    { title: '5连发', description: '合约只有单局，5连发是前端连开5局，每局钱包各确认一次；每局之间会等上一局结算完。拒签、余额或庄家额度不足、按下停止连发都会停在那一局，已开的局照常结算并列入合计。' },
    WHO_CAN,
    { title: '公平性前提', description: '结果只由区块hash决定，出块的验证者可以在封块前调整区块内容来影响hash，所以公平性等同于「信任验证者不参与下注」。每局出块者最多拿走5倍基本押注，以链上的单局押注上限为界。' },
  ],
};

const fruitMachine: GameIntroduction = {
  summary: ARCADE_GAMES.fruit.subtitle,
  simple: [
    { title: '怎么玩', description: '选面额后点图案加注，可以同时押好几个图案。按开始后，灯会在盘面上跑一圈再停下。' },
    { title: '怎么赢', description: '灯停在你押的图案就中，拿回押注×格子上的倍率（2到100倍，含本金）。停在LUCK会触发开火车等节目，一次亮好几格。' },
    { title: '结果由谁决定', description: '结果由你下注那笔交易所在区块的指纹（区块hash）决定，送出时这个指纹还不存在，所以没有人能事先知道。跑灯动画只是演出，不会改变结果。' },
    TRUST_SIMPLE,
    { title: '请勿关闭页面', description: '出结果后由游戏钱包自动结算派彩。256个区块内没结算会判输，所以有还没结算的转盘时请别关闭页面。' },
  ],
  detailed: [
    ...ARCADE_GAMES.fruit.rules.filter(rule => rule.title !== '公平性前提'),
    { title: '抽签怎么算', description: '每一转用下注区块的hash、转号与抽签序号i产生一串随机数，依这一转下注时的机率表（权重）依序选出节目与停灯格。合约的computeResult可以直接重算同样的结果。', formula: 'SPIN_DOMAIN = keccak256("game.fruit-machine.v2.spin")\nl(bound) = uint256(keccak256(abi.encode(\n             SPIN_DOMAIN, blockhash(spinBlock), spinId, i++))) % bound\nif l(10000) < luckBps:              // default 3000 = 30%\n  target = l(2) == 0 ? cell 9 : cell 21          // LUCK\n  mode   = weighted(l(modesTotal), modeWeights)\n  lit    = cells picked by the mode (more l() draws)\nelse:\n  target = weighted(l(normalTotal), cellWeights) // 24 cells\n  if symbol(target) == BAR: lit += one BAR of the other size (l())\n// weighted(t, w): first index where running sum of w passes t\n// (mode, target, lit) = computeResult(blockhash(spinBlock), spinId)' },
    WHO_CAN,
    ARCADE_GAMES.fruit.rules.find(rule => rule.title === '公平性前提')!,
  ],
};

const threeCard: GameIntroduction = {
  summary: '炸金花 · 人机对局',
  simple: [
    { title: '怎么玩', description: '你和电脑各拿3张暗牌，先各押1份底注，之后可以跟注、加注，或直接开牌比大小。' },
    { title: '牌型大小', description: '豹子（三张一样）＞顺金（同花顺）＞金花（同花）＞顺子＞对子＞单张。' },
    { title: '怎么赢', description: '开牌时牌大的人拿走整个底池；弃牌就输掉已经投入的积分。' },
    { title: '只用体验积分', description: '只用试玩积分，不连接钱包、不扣代币。牌由浏览器随机发出。' },
  ],
  detailed: [
    ...THREE_CARD_RULES,
    { title: '发牌方式', description: '这是本机试玩，不上链：每局用浏览器的加密随机数（crypto.getRandomValues）把52张牌完整洗一次，取前3张给你、接着3张给电脑。结果只存在这个浏览器，无法像链上游戏那样事后公开验证。' },
  ],
};

export const GAME_INTRODUCTIONS: Record<string, GameIntroduction> = {
  rockPaperScissors, headsOrTails, winGoDemo: winGo, k3Demo: k3, paiGow, nineThirty, blackjack, niuniu, fruitMachine, threeCard,
};
