<template>
  <PopupBox :ui="popupUi" @close="closePopup(popupProps)">
    <!-- 玩法摘要：先给出规则总览，再按规则数组分段展示。 -->
    <div class="space-y-4 px-5 pb-5 pt-3">
      <div class="rounded-3 border border-solid border-#c69d4f/30 bg-#102b4b px-4 py-3 text-3.5 leading-6 text-#e2ded5">
        {{ t(isThreeCard ? '炸金花 · 人机对局' : isPaiGow ? '小牌九 · 两张比大小' : arcade ? arcade.subtitle : isBlackjack ? '二十一点玩法介绍说明' : isK3 ? '骰宝玩法介绍说明' : isNineThirty ? '九点半玩法介绍说明' : isWinGo ? '幸运数字玩法介绍说明' : isRockPaperScissors ? '剪刀石头布玩法介绍说明' : isHeadsOrTails ? '猜正反玩法介绍说明' : isNiu ? '玩法介绍说明' : '') }}
      </div>
      <p v-if="isWinGo || isK3 || isHeadsOrTails || isPaiGow" class="text-3.5 text-#c5d0dc">{{ t('链上每期{duration}秒，开奖前{cutoff}秒停止下注', { duration: props.duration || '—', cutoff: props.cutoff ?? '—' }) }}<br />{{ t('倍率以当前链上面板为准，均含本金') }}</p>
      <!-- 【补充说明】水果机的机率表营运方随时可改，所以这一段一律读链上当前生效的版本。 -->
      <div v-if="fruitOdds" class="rounded-3 border border-solid border-#c69d4f/30 bg-#0a1f38 px-4 py-3 text-3 leading-6 text-#c5d0dc">
        <h3 class="m-0 text-3.5 font-800 text-#f5e6bc">{{ t('本局机率') }} · {{ t('第{version}版', { version: fruitOdds.id }) }}</h3>
        <p class="m-0 mt-1">{{ t('进入LUCK的机率') }} {{ fruitOdds.luck.toFixed(2) }}%</p>
        <p class="m-0 mt-1">{{ t('八种押注的长期返还率') }} {{ fruitOdds.rtp.map(value => `${value.toFixed(2)}%`).join(' · ') }}</p>
        <p class="m-0 mt-1">{{ fruitOdds.modes.map(item => `${t(programLabel(item.mode))} ${item.percent.toFixed(3)}%`).join(' · ') }}</p>
      </div>
      <!-- 规则列表：每一项由标题和说明组成，支持弹窗内滚动阅读。 -->
      <div v-for="(item, index) in rules" :key="`${item.title}-${index}`">
        <h3 class="m-0 text-4 font-800 text-#f5e6bc">{{ t(item.title) }}</h3>
        <p class="m-0 mt-1 text-3.5 leading-6 text-#c5d0dc">{{ t(item.description, item.values ?? {}) }}</p>
      </div>
    </div>
  </PopupBox>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import PopupBox from '@/components/PopupBox/index.vue';
import { closePopup } from '@/pop_components/usePopupClose';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';
import { PAI_GOW_RULES } from '@/utils/paiGow';
import { THREE_CARD_RULES } from '@/utils/threeCard';
import { ARCADE_GAMES } from '@/utils/arcadeGames';
import { ARCADE_PROGRAMS } from '@/utils/arcadePrograms';
import type { ArcadeBonusMode, ArcadeRule } from '@/type';
import type { FruitOdds } from '@/type/fruitMachine';

const popupProps = defineProps<{
  props: Record<string, unknown>;
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();

const { t } = useI18n();
/** 玩法说明弹窗沿用首页的深蓝与金色边框，同时保留调用方的标题和弹窗配置。 */
const popupUi = computed<PopupUiOptions>(() => ({
  ...popupProps.ui,
  panel: {
    ...popupProps.ui?.panel,
    class: [
      popupProps.ui?.panel?.class,
      'border border-solid border-#c69d4f/45 bg-[linear-gradient(155deg,#102b4b_0%,#071a31_70%,#061326_100%)] text-#f8f0de [&>header>h2]:text-#f5e6bc',
    ].filter(Boolean).join(' '),
  },
}));
const isPaiGow = popupProps.props?.gameKey === 'paiGow';
const isThreeCard = popupProps.props?.gameKey === 'threeCard';
const isNineThirty = popupProps.props?.gameKey === 'nineThirty';
const isWinGo = popupProps.props?.gameKey === 'winGoDemo';
const isRockPaperScissors = popupProps.props?.gameKey === 'rockPaperScissors';
const isHeadsOrTails = popupProps.props?.gameKey === 'headsOrTails';
const isBlackjack = popupProps.props?.gameKey === 'blackjack';
const isK3 = popupProps.props?.gameKey === 'k3Demo';
const isNiu = popupProps.props?.gameKey === 'niuniu';
/** 【补充说明】新街机从同一规则定义取说明，首页和游戏内打开时内容保持一致。 */
const arcade = popupProps.props?.gameKey === 'fruitMachine' ? ARCADE_GAMES.fruit : null;
/** 水果机当前生效的机率表；页面还没读到时不显示这一段，不要退回写死的数字。 */
const fruitOdds = computed(() => (popupProps.props?.odds as FruitOdds | null | undefined) ?? null);
function programLabel(mode: ArcadeBonusMode) { return ARCADE_PROGRAMS[mode].label; }

/** 玩法规则分段展示，降低长段落阅读成本并支持弹窗内滚动。 */
const niuRules = [
  { title: '基础规则', description: '使用一副标准扑克牌，共52张；每局玩家与庄家各发5张，不重复。庄家就是游戏合约本身，玩家不做任何决定。' },
  { title: '保证金是5倍', description: '押注金额是「基本押注」，开局时合约先向玩家收5倍保证金（5倍是牛牛的倍率，也就是任一方最多会输的钱），庄家同时锁同样的金额；结算后多的退回。余额检查也以5倍计。' },
  { title: '牌面大小', description: '牌面大小按A、2、3、4、5、6、7、8、9、10、J、Q、K递增，A最小，K最大；无牛结算时也按此顺序比较最大牌，同大小再比花色（黑桃、红心、梅花、方块）。' },
  { title: '凑牛方法', description: '从5张牌中选出3张，使点数之和为10的倍数，即为「牛」；牛点为5张总和取个位数。A算1点，J、Q、K、10都算10点。' },
  { title: '牛点与倍率', description: '牛1至牛6为1倍，牛7为2倍，牛8为3倍，牛9为4倍，牛牛为5倍。赢家用自己牌型的倍率：玩家赢拿玩家的倍率，玩家输付庄家的倍率。' },
  { title: '结算规则', description: '有牛大于无牛；都有牛就比牛点（牛牛最大）；牛点相同或都无牛则比最大牌与花色。同一副牌没有重复的牌，所以永远分得出输赢，不会和局。派彩是含保证金的总额，净输赢等于派彩减保证金。' },
  { title: '牌由区块决定', description: '两手共10张牌全由开局那笔交易所在区块的hash决定，下一个区块就出牌（约1～2秒）。送出时那个hash还不存在，没人能预知；之后任何人都能重算。' },
  { title: '结算与期限', description: '出牌后要有人送结算才会派彩，平常由浏览器里的游戏钱包自动送，每局只跳一次钱包确认（开局）。结算有期限：开局区块的hash还读得到（约61分钟）；过期就没收全部5倍保证金，即使那手牌是赢的——所以等待结算时请勿关闭页面。' },
  { title: '5连发', description: '合约只有单局，5连发是前端连开5局，每局钱包各确认一次；每局之间会等上一局结算完。拒签、余额或庄家额度不足、按下停止连发都会停在那一局，已开的局照常结算并列入合计。' },
  { title: '公平性前提', description: '结果只由区块hash决定，出块的验证者可以在封块前调整区块内容来影响hash，所以公平性等同于「信任验证者不参与下注」。每局出块者最多拿走5倍基本押注，以链上的单局押注上限为界。' },
] as const;

const nineThirtyRules = [
  { title: '九点半基础规则', description: '庄家与闲家各发两张牌，双方点数最高为9点半；闲家点数更高获胜，点数一致则庄家胜。' },
  { title: '九点半点数计算', description: 'A至9按牌面计点，10为0点，J、Q、K各为半点。' },
  { title: '半点规则', description: '两张点数相加只取个位数，保留半点；例如8加7为5点，9点半最大。' },
  { title: '九点半赔率', description: '双方各缴合约规定的保证金。普通输赢为一倍基本押注；赢家9点半且对方较低，或对方逾时未开牌时为两倍。同点庄家胜，双方9点半仍为一倍。净盈亏等于返还减保证金。' },
] as const;

const winGoRules = [
  { title: '幸运数字基础规则', description: '庄家按链上设定连续开期，可押颜色、号码、大小或单双。每一注独立提交，封盘后等待开奖。' },
  { title: '幸运数字颜色玩法', description: '红色对应偶数，绿色对应奇数，紫色对应0或5。0号为红紫组合色，5号为绿紫组合色；倍率以当前面板为准。' },
  { title: '幸运数字单号玩法', description: '从0至9中选择一个号码，开奖结果与所选号码一致即中奖；0也是有效的开奖结果。' },
  { title: '幸运数字大小单双玩法', description: '5至9为大，0至4为小；奇数为单，偶数为双。倍率以当前面板为准。' },
  { title: '幸运数字结算规则', description: '每注派彩按下注时倍率固定，派彩包含本金。中奖后自行领取，未中奖无需交易；流局可领取本金加补偿。' },
] as const;

const rockPaperScissorsRules = [
  { title: '剪刀石头布基础规则', description: '玩家提交出拳承诺，庄家自动加入，双方开牌后链上结算；石头胜剪刀、剪刀胜布、布胜石头，相同出拳各退押注。' },
  { title: '胜负目标', description: '单局即时结算，平局后也可立即开始下一局。' },
  { title: '本场表现说明', description: '本场表现只统计这个浏览器里的对局。' },
] as const;

const headsOrTailsRules = [
  { title: '猜正反基础规则', description: '庄家连续开局，玩家选择正面或反面，以链上开放的代币下注；封盘后等待链上开奖。' },
  { title: '猜正反赔率', description: '猜中按下注时倍率领取派彩，倍率包含本金；猜错不返还。流局可领取本金加补偿。' },
] as const;

const blackjackRules = [
  { title: '目标', description: '比庄家更接近21点，超过21点即爆牌。庄家就是游戏合约本身，每局一副新牌，不放回。' },
  { title: '牌面点数', description: '2到10按牌面计分，JQK为10点，A按1点或11点自动取最优；前两张就是21点才算天生21点（黑杰克）。' },
  { title: '庄家规则', description: '庄家只发一张明牌，没有暗牌。玩家结束（停牌、到21点、爆牌）后，庄家不到17点就补牌，软17也停。' },
  { title: '结算赔率', description: '普通胜利拿回2倍押注，天生21点按3比2（拿回押注加1.5倍），和局退回本金，输不返还。倍率含本金，派彩以链上为准。' },
  { title: '牌由区块决定', description: '每一张牌都由「要这张牌的那笔交易」所在区块的hash决定，所以按下开始、要牌、停牌之后，牌要等下一个区块才出现（约1～2秒）。送出时那个hash还不存在，没人能预知；之后任何人都能重算。' },
  { title: '只跳一次钱包', description: '开局时把浏览器里的游戏钱包登记成这一局的代打者，之后要牌、停牌由它直接送，整手牌只在开局跳一次钱包确认。它只放手续费，碰不到押注与派彩。' },
  { title: '期限与结算', description: '每个决定有期限（目前10分钟，且上一张牌的区块hash还要读得到）。手牌结束后要有人送结算才会派彩，平常由游戏钱包自动送。超过期限没做决定、或一直没人结算到区块hash过期，都判输本金，不退款——所以牌局进行中请勿关闭页面。' },
  { title: '一人一局', description: '同时只能有一局进行中；重新整理页面或换装置后，页面会自动找回那一局继续打。' },
  { title: '公平性前提', description: '结果只由区块hash决定，出块的验证者可以在封块前调整区块内容来影响hash，所以公平性等同于「信任验证者不参与下注」。单局损失以链上的单局押注上限为界。' },
] as const;

const k3Rules = [
  { title: '骰宝基础规则', description: '每局掷出三枚六面骰子，根据三枚骰子的点数、和值和组合结果结算。' },
  { title: '骰宝大小单双', description: '和值11至18为大，和值3至10为小；同时可猜和值单双。出现三枚相同的豹子时，大小单双均不中奖。' },
  { title: '骰宝和值与组合', description: '可猜和值3至18、大小单双、二连、三连、顺子或三不同；赔率以下注面板显示为准。' },
  { title: '骰宝结算规则', description: '整张注单一笔交易提交，派彩按下注时倍率固定且包含本金。中奖后自行领取；流局可领取本金加补偿。' },
] as const;

const rules: readonly ArcadeRule[] = isThreeCard ? THREE_CARD_RULES : isPaiGow ? PAI_GOW_RULES : arcade ? arcade.rules : isBlackjack ? blackjackRules : isK3 ? k3Rules : isNineThirty ? nineThirtyRules : isWinGo ? winGoRules : isRockPaperScissors ? rockPaperScissorsRules : isHeadsOrTails ? headsOrTailsRules : isNiu ? niuRules : [];
</script>
