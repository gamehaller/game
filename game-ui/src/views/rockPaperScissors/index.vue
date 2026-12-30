<template>
  <!--
    【补充说明】与其他牌桌游戏同一套：绒布铺满全屏，返回、标题、记录与选单压在桌面上；
      桌面中央是我方与庄家的手势，下方印着三个出拳格；下注与代币交给底栏与「下注设置」，庄家上限印在出拳格下方的绒布上，记录收进抽屉。
  -->
  <section
    class="niu-game-screen relative [&_*:focus-visible]:outline-2 [&_*:focus-visible]:outline-#f2d58d [&_*:focus-visible]:outline-offset-2"
    :style="feltScreenStyle()"
    data-rps-page
    @pointerdown.capture="prepareGameAudio(true)"
    @keydown.capture="prepareGameAudio(true)"
  >
    <header class="niu-game-header relative">
      <GameBackButton />
      <div class="text-center">
        <h1 class="m-0 text-5.5 font-900 tracking-wider text-#f6e7c2 [text-shadow:0_2px_6px_rgba(0,0,0,.6)]">{{ t('剪刀石头布') }}</h1>
      </div>
      <div class="flex items-center justify-self-end space-x-2">
        <button class="niu-game-icon-button" type="button" :aria-label="t('记录')" aria-haspopup="dialog" @click="openHistory">
          <span class="i-mdi:history h-5 w-5" aria-hidden="true" />
        </button>
        <GameHeaderMenu :muted="isMuted" settings trigger-class="niu-game-icon-button" @toggle-mute="toggleMute" @rules="openRules" @settings="openSettings" />
      </div>
    </header>

    <div class="page-scroll relative min-h-0 flex flex-1 flex-col overflow-y-auto px-4 pb-4">
      <!-- 【补充说明】桌面区撑满页首与底栏之间、垂直置中；各行高度固定，换阶段时手势与出拳格不跳。 -->
      <section class="relative flex justify-center flex-1 flex-col pb-2 pt-[clamp(.25rem,3vh,2rem)]" :aria-label="t('剪刀石头布')">
        <!-- 局号一行常驻（h-6）：开局前是空的，开局时版面不被往下推；等待确认时可取消。 -->
        <div class="mb-2 h-6 flex items-center justify-center space-x-3">
          <span v-if="activeRoundId" class="text-3 tabular-nums text-#e0bd72/70">{{ t('第{round}局', { round: activeRoundId }) }}</span>
          <button v-if="pendingUi || (activeRoundId && !finished)" class="border-none bg-transparent p-0 text-3 text-#8ea3b8 underline underline-offset-2" type="button" @click="onBannerAction">{{ t('取消') }}</button>
        </div>

        <!--
          【补充说明】对局区像印在绒布上的一圈椭圆场地：左右各一个出拳圈（虚线金圈），中央印 VS，结算后换成胜 / 负 / 平。
          还没开局时，我方圈先淡淡预览选中的手势，庄家圈印一个问号；赢的一方描金发光，输的一方手势压暗。
        -->
        <div class="rps-arena">
          <div class="rps-seat-col">
            <span class="felt-print whitespace-nowrap">{{ myWhoLabel }}</span>
            <div class="rps-spot" :class="{ 'rps-spot--win': orbTone === 'win', 'rps-spot--lose': orbTone === 'loss' }">
              <img v-if="myHand" :src="handArtwork(myHand)" class="rps-hand" :class="{ 'rps-hand--preview': !myAvatar }" :alt="myWhoLabel" />
            </div>
            <span class="rps-note">{{ myNote }}</span>
          </div>
          <div class="rps-vs" :class="orbClass" aria-live="polite">{{ orbText }}</div>
          <div class="rps-seat-col">
            <span class="felt-print whitespace-nowrap">{{ t('庄家') }}</span>
            <div class="rps-spot" :class="{ 'rps-spot--win': orbTone === 'loss', 'rps-spot--lose': orbTone === 'win' }">
              <img v-if="oppAvatar" :src="handArtwork(oppAvatar)" class="rps-hand" :alt="t('庄家出拳')" />
              <span v-else class="rps-unknown" aria-hidden="true">?</span>
            </div>
            <span class="rps-note">{{ oppNote }}</span>
          </div>
        </div>

        <!-- 结果签一行常驻（h-8）：有结果才出现，不推动下方出拳格。 -->
        <div class="mt-3 h-8 flex items-center justify-center">
          <span v-if="stageTitle || finished" class="rps-result" :class="{ 'rps-result--win': orbTone === 'win' }" aria-live="polite">{{ stageTitle || t(OUTCOME_KEYS[roundMine?.outcome ?? 0] || '已结算') }}</span>
        </div>

        <div class="mt-4 flex items-center justify-center"><span class="felt-print">{{ t('选择你的出拳') }}</span></div>
        <!-- 三个出拳格像印在桌面上的格子：选中的那一格描金。 -->
        <div class="mt-3 grid grid-cols-3 gap-3" role="radiogroup" :aria-label="t('选择你的出拳')">
          <button
            v-for="choice in choices"
            :key="choice.value"
            class="choice-spot"
            :class="{ 'choice-spot--active': selectedChoice === choice.value }"
            type="button"
            role="radio"
            :aria-checked="selectedChoice === choice.value"
            :disabled="formLocked"
            @click="selectedChoice = choice.value"
          >
            <img :src="loadWebp(`rps_hand_${choice.key}_${selectedChoice === choice.value ? 'gold' : 'muted'}`)" class="h-12 w-12 object-contain" alt="" />
            <span class="mt-1.5 text-3.75 font-900">{{ t(choice.label) }}</span>
          </button>
        </div>
        <!-- 押注范围像真的牌桌一样印在绒布上（一行常驻 h-5，资料到了才出字，不推动版面）；底栏右侧太窄放不下。 -->
        <p class="m-0 mt-3 h-5 text-center text-3 leading-5 tabular-nums text-#e0bd72/70">{{ houseLimitText }}</p>
        <!-- 庄家抽水不为 0 才出现：赢了实拿多少（已扣抽水）与费率；平手、退款不抽。 -->
        <p v-if="houseRakeText" class="m-0 mt-1 text-center text-3 leading-5 tabular-nums text-#e0bd72/70">{{ houseRakeText }}</p>
      </section>

      <!-- 用途：开牌前常驻提醒不要关页；内容：判输说明与手续费暂停提示。V2 不开牌判输、押注归庄家、不退款。自动开牌正常时，倒计时只留在上方状态条。 -->
      <div v-if="revealWarning" class="mt-3 border border-solid rounded-3 px-4 py-3 text-center text-3.5" :class="shadowState?.blocked ? 'border-#f0b36a/50 bg-#3a2a12 text-#f0b36a' : 'border-#c69d4f/45 bg-#2a2418 text-#ffe9b0'">
        <!-- 用途：说明不开牌的后果；内容：关页与不退款提醒 -->
        <div>{{ t('开奖前请勿关闭页面不开牌判输') }}</div>
        <!-- 用途：游戏钱包无法自动开牌时补充说明；内容：手续费不足提示与剩余时间。这时要玩家自己开牌，逾时判输，所以倒计时不能省（状态条只写得下原因）。 -->
        <div v-if="shadowState?.blocked" class="mt-1 tabular-nums">{{ revealSecondsLeft === null ? t('游戏手续费不足，自动开牌已暂停') : t('游戏手续费不足自动开牌已暂停剩余{time}', { time: countdownText }) }}</div>
      </div>
      <div v-if="settlementNote" class="mt-3 border border-#c69d4f/45 border-solid rounded-3 bg-#2a2418 px-4 py-3 text-3.5 text-#ffe9b0">{{ settlementNote }}</div>
      <div v-if="houseVerdictText" class="mt-2 px-4 text-3" :class="houseVerdict === 'mismatch' ? 'text-#ef7b7b' : 'text-#8aa3af'">{{ houseVerdictText }}</div>
      <div v-if="missingSeedHint" class="mt-3 border border-#c69d4f/45 border-solid rounded-3 bg-#2a2418 px-4 py-3 text-3.5 text-#ffe9b0">{{ t('本浏览器没有本局的出拳与seed') }}</div>
      <!-- 名单只挡开局：开牌与领取照常，所以这条只说明为什么不能开局。 -->
      <div v-if="!playerAllowed" class="mt-3 px-1 text-3 text-#f0b36a">{{ t('此账号暂时不能玩这款游戏') }}</div>
      <div v-if="account && !shadowState" class="mt-3 px-1 text-3 text-#f0b36a">{{ t('连接钱包后即可开始游戏') }}</div>
      <div v-if="withdrawButtons.length" class="mt-3 flex flex-col space-y-2">
        <button
          v-for="row in withdrawButtons"
          :key="row.token"
          class="nt-rail-button min-h-11 border-#c69d4f/60 rounded-full px-5 py-3 text-3.5 font-800 text-#f2d58d disabled:cursor-not-allowed disabled:opacity-50"
          type="button"
          :disabled="actionLoading || paying"
          @click="onWithdraw(row.token)"
        >{{ actionLoading || paying ? t('处理中') : `${t('领取')} ${row.label}` }}</button>
      </div>
    </div>

    <!-- 下注底栏（共用 GameBetBar）：上行叠筹码，下行「设置」打开下注设置与主操作；需要主钱包兜底时，兜底按钮接替主操作。 -->
    <GameBetBar
      :chips="betChips"
      :counts="chipCounts"
      :amount="createAmount"
      :unit="createTokenLabel"
      :tokens="fieldTokens"
      :token="createToken"
      :token-locked="formLocked"
      @token="token => (createToken = token)"
      :notice="houseBlockedText"
      :can-clear="Number(createAmount || 0) > 0"
      :locked="formLocked"
      :chip-disabled="chip => (chipCounts[chip] ?? 0) >= MAX_CHIPS_PER_DENOMINATION"
      @chip="stepChip"
      @clear="clearChips"
      @more="openBetSheet"
    >
      <template v-if="roundActions.length">
        <button
          v-for="action in roundActions"
          :key="action.key"
          :class="action.primary ? 'bet-bar-primary' : 'bet-bar-secondary'"
          type="button"
          :disabled="actionLoading || paying"
          @click="onRoundAction(action.key)"
        >{{ actionLoading || paying ? t('处理中') : t(action.label) }}</button>
      </template>
      <button v-else class="bet-bar-primary" type="button" :disabled="createDisabled" @click="onCreate"><span v-if="account && startButtonLabel === t('开始')" class="i-mdi:play mr-1 inline-block h-5 w-5 align-[-0.3em]" aria-hidden="true" />{{ !account ? t('连接钱包') : startButtonLabel }}</button>
    </GameBetBar>
  </section>
</template>

<script setup lang="ts">
import { restoreWalletAccount } from '@/web3/wallet';
import { preferredActiveRound } from '@/web3/roundRecovery';
import { getRpsGameReader, createRpsReader } from '@/web3/rps/contract';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ethers } from 'ethers';
import { netPayout, rakePercentText } from '@/web3/houseRake';
import { show_popup } from '@/pop_components';
import GameBackButton from '@/components/GameBackButton/index.vue';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import GameBetBar from '@/components/GameBetBar/index.vue';
import RpsHistory from '@/components/RpsHistory/index.vue';
import { useGameSheets } from '@/composables/useGameSheets';
import {
  connectRpsWalletEvent,
  createRpsRoundEvent,
  recoverRpsPendingEvent,
  retryRpsShadowSignatureEvent,
  revealRpsRoundEvent,
  settleExpiredRpsRoundEvent,
  withdrawRpsPendingEvent,
} from '@/event/rps';
import { useSoundStore, useWeb3WalletStore } from '@/store';
import type { RpsChoice, RpsRoundResult, RpsRoundStatus, RpsTokenInfo } from '@/type';
import {
  ensureRpsShadowWallet,
  fetchRpsHouseLimit,
  fetchRpsPendingWithdrawal,
  fetchRpsRoundResult,
  fetchRpsRoundStatus,
  findRpsCreateBlock,
  formatRpsAmount,
  getRpsShadowWallet,
  getRpsStakeTokens,
  getRpsRouterAddress,
  setRpsRoundCreateBlock,
  setRpsRoundRevealTxHash,
  getRpsTokenBalanceWei,
  getRpsVaultRound,
  loadRpsVault,
  markRpsRoundFinished,
  resolveRpsErrorKey,
  resolveRpsToken,
  rpsGasPerRound,
  rpsRevealSecondsLeft,
  rpsRoundTaskKey,
  verifyRpsHouseChoice,
} from '@/web3/rps';
import type { RpsHouseLimit, RpsHouseVerdict } from '@/web3/rps';
import { SignatureRefusedError, type ShadowWalletState } from '@/web3/shadowWallet';
import { createGameAudioController, GAME_AUDIO_UNLOCK_URL, GAME_AUDIO_URLS, loadMp3, loadRandomWinAudio, feltScreenStyle, loadWebp, loadWoff2 } from '@/utils';

type RoundActionKey = 'revealWithMain' | 'expire';
type OrbTone = '' | 'win' | 'loss' | 'draw';

const { t, locale } = useI18n();
const soundStore = useSoundStore();
const web3Store = useWeb3WalletStore();

/** 【补充说明】出拳选项：value 对齐合约 uint8。 */
const choices = [
  { key: 'rock', value: 1 as RpsChoice, icon: '✊', label: '石头' },
  { key: 'paper', value: 2 as RpsChoice, icon: '✋', label: '布' },
  { key: 'scissors', value: 3 as RpsChoice, icon: '✌️', label: '剪刀' },
] as const;

/** 【补充说明】用途：把现有对局手势映射到原图透明图层；场景：双方头像；不改变合约的 uint8 或 reveal 逻辑。 */
function handArtwork(icon: string) {
  const choice = choices.find(item => item.icon === icon);
  return loadWebp(choice ? `rps_hand_${choice.key}_gold` : 'rps_dealer');
}

/** 【补充说明】用途：按需载入验收原型字体子集，场景：本页挂载。字体按 family/weight 去重，加载失败不阻断业务状态。 */
async function loadRpsFonts() {
  // 字体子集不一定随包提供（授权限制），清单空着就只用系统字体。
  const fonts: { family: string; name: string; weight: string }[] = [  ];
  await Promise.all(fonts.map(async item => {
    if (Array.from(document.fonts).some(face => face.family === item.family && face.weight === item.weight)) return;
    try {
      const face = new FontFace(item.family, `url(${loadWoff2(item.name)})`, { weight: item.weight });
      document.fonts.add(await face.load());
    } catch {
      // 保留系统字体回退，不影响连接钱包或交易。
    }
  }));
}

const choiceMeta = Object.fromEntries(choices.map(item => [item.value, item])) as Record<
  RpsChoice,
  (typeof choices)[number]
>;

/** 【补充说明】下注筹码快捷额，对齐 ssp.html 原型。 */
const betChips = ['10', '50', '100', '200'] as const;

const OUTCOME_KEYS = ['尚未结束', '你赢了', '你输了', '平局', '已退款'] as const;

const stakeTokens = ref(getRpsStakeTokens());
const selectedChoice = ref<RpsChoice>(1);
const createToken = ref(stakeTokens.value[0]?.address || '');
const createAmount = ref('10');
const activeRoundId = ref<string | null>(null);
const roundStatus = ref<RpsRoundStatus | null>(null);
const roundMine = ref<RpsRoundResult | null>(null);
const roundToken = ref<RpsTokenInfo | null>(null);
const playerResults = ref<Array<RpsRoundResult | null>>([]);
/** 各押注代币余额展示文案，key 为小写合约地址。 */
const tokenBalanceText = ref<Record<string, string>>({});
/** 下注表单选中代币的元数据（庄家额度文案用）。 */
const createTokenInfo = ref<RpsTokenInfo | null>(null);
const actionLoading = ref(false);
const pendingUi = ref(false);
/** 授权额度检查完成后，开局流程进入链上交易确认阶段。 */
const createAuthorizationComplete = ref(false);
const mineTick = ref(0);
const settledAudioRoundId = ref<string | null>(null);
const withdrawButtons = ref<Array<{ token: string; label: string }>>([]);

const paying = computed(() => web3Store.paying);
const account = computed(() => web3Store.walletAddress);
/** 游戏钱包状态：没签章时为 null，`blocked` 表示游戏手续费不足、自动开牌暂停。 */
const shadowState = ref<ShadowWalletState | null>(null);
/** 玩家拒签过，下注区维持锁住并提供「确认签章」。 */
const signatureRefused = ref(false);
/** 开牌剩余秒数：`revealDeadline` 与开局区块 hash 过期两者较早者。 */
const revealSecondsLeft = ref<number | null>(null);
/** 当前代币的庄家资金与押注范围。 */
const houseLimit = ref<RpsHouseLimit | null>(null);
/**
 * 【补充说明】`canPlay(account)`：这个账号现在能不能开局（v1.1.0 黑白名单）。
 * 使用说明：规则由合约算好，前端只看布尔值，不要自己组 `accessMode` / `accessListed`。
 *   读失败或还没连钱包时维持 true：合约仍会把关，不要因此把所有人挡住。
 *   只挡开局；开牌、逾时结算、领取暂存款都不看它（被停权的玩家仍要能把已押的钱领回）。
 */
const playerAllowed = ref(true);
/** 结算后庄家出拳的验证结果。 */
const houseVerdict = ref<RpsHouseVerdict | ''>('');
let shadowUnsubscribe: (() => void) | undefined;
const isMuted = computed(() => soundStore.muted);
const gameAudio = createGameAudioController({
  getSettings: () => ({ backgroundMusic: soundStore.backgroundMusic, effects: soundStore.effects, muted: soundStore.muted, mode: soundStore.mode }),
  getComparison: () => roundMine.value?.outcome === 1 ? 1 : roundMine.value?.outcome === 2 ? -1 : 0,
  outcomeAudio: (_mode, comparison) => comparison > 0 ? loadRandomWinAudio() : loadMp3('failure_01'),
  outcomeAudioInAllModes: true,
  speechLines: () => ({ dealing: '', reveal: '', settlement: () => '' }),
});
const finished = computed(() => {
  const status = roundStatus.value?.status;
  return status === 3 || status === 4;
});
const isSettledAndIdle = computed(() => finished.value && !pendingUi.value);
const isActionProcessing = computed(() => !isSettledAndIdle.value && (actionLoading.value || paying.value));

/** 对局未结束或等待确认时，禁止改出拳/押注。 */
const createBusy = computed(() => pendingUi.value || (!!activeRoundId.value && !finished.value));

/** 表单锁定：含钱包写交易 loading，选项须呈现 disabled 样式。 */
/** 代币清单（含余额文案）：底栏的代币选单与下注设置抽屉共用。 */
const fieldTokens = computed(() => stakeTokens.value.map(token => ({
  address: token.address,
  label: token.label,
  balance: tokenBalanceText.value[token.address.toLowerCase()] || (account.value ? `${t('余额')} …` : `${t('余额')} —`),
  disabled: token.disabled,
})));
const formLocked = computed(() => createBusy.value || (isActionProcessing.value && !isSettledAndIdle.value));
/** 开始键停用：对局进行中、名单不允许、交易送出中；没连钱包时不停用（按下去就是连接钱包）。 */
const createDisabled = computed(() => Boolean(account.value) && (createBusy.value || !playerAllowed.value || (isActionProcessing.value && !isSettledAndIdle.value)));
const createTokenLabel = computed(() => stakeTokens.value.find(token => token.address.toLowerCase() === createToken.value.toLowerCase())?.label || createTokenInfo.value?.symbol || '');

/** 单一面额最多 20 枚：角标与合计才不会失控。 */
const MAX_CHIPS_PER_DENOMINATION = 20;
/** 底栏筹码的枚数；下注额一律由枚数算出（预设一枚 10，与原本预设金额相同）。 */
const chipCounts = ref<Record<string, number>>({ [betChips[0]]: 1 });
function stepChip(denomination: string) {
  const counts = { ...chipCounts.value, [denomination]: Math.min((chipCounts.value[denomination] ?? 0) + 1, MAX_CHIPS_PER_DENOMINATION) };
  chipCounts.value = counts;
  createAmount.value = String(betChips.reduce((total, value) => total + Number(value) * (counts[value] ?? 0), 0));
}
function clearChips() { chipCounts.value = {}; createAmount.value = '0'; }

const { openBetSheet: showBetSheet, openHistorySheet } = useGameSheets();
/** 下注设置抽屉：代币、自定义金额与庄家上限；筹码在底栏上点。 */
function openBetSheet() {
  showBetSheet({
    view: () => ({
      tokens: fieldTokens.value,
      selectedToken: createToken.value,
      account: account.value,
      amount: createAmount.value,
      unit: createTokenLabel.value,
      custom: true,
      // 金额由筹码叠出来时输入框留空，免得玩家以为那是手打的。
      customValue: Object.keys(chipCounts.value).length ? '' : createAmount.value,
      locked: formLocked.value,
      notes: [houseLimitText.value || houseBlockedText.value, houseRakeText.value].filter(Boolean),
    }),
    update: (patch) => {
      if (patch.selectedToken !== undefined) createToken.value = patch.selectedToken;
      if (patch.clear) { clearChips(); return; }
      if (patch.amount !== undefined) { chipCounts.value = {}; createAmount.value = patch.amount; }
    },
    connect: () => void onConnect(),
  });
}
/** 对局记录抽屉：传 getter，抽屉开着时有新局结算也会跟着刷新。 */
function openHistory() {
  openHistorySheet(RpsHistory, () => ({ items: mineItems.value, hasAccount: Boolean(account.value) }));
}

const startButtonLabel = computed(() => {
  if (isSettledAndIdle.value) return t('再来一局');
  if (signatureRefused.value) return t('确认签章');
  if (roundStatus.value?.status === 2 && (roundMine.value?.choice ?? 0) === 0 && localVaultRound.value) return t('自动开牌中');
  if (isActionProcessing.value) return t('处理中');
  if (createBusy.value) return t('对局进行中');
  // 游戏钱包余额不足一局时，同一次点击会先用主钱包补足游戏手续费。
  return t('开始');
});

const localVaultRound = computed(() => {
  if (!account.value || !activeRoundId.value) return null;
  return getRpsVaultRound(account.value, activeRoundId.value);
});

const isPlayer = computed(() => {
  const me = account.value?.toLowerCase();
  if (!me || !roundStatus.value) return false;
  return roundStatus.value.players.some(item => item.toLowerCase() === me);
});

const myAvatar = computed(() => {
  if (pendingUi.value && !roundStatus.value) return choiceMeta[selectedChoice.value]?.icon || '';
  const local = localVaultRound.value;
  if (local && (!finished.value || !playerResults.value[0])) return choiceMeta[local.choice]?.icon || '';
  const result = playerResults.value[0];
  if (finished.value && result && result.choice !== 0) return choiceMeta[result.choice as RpsChoice]?.icon || '';
  return '';
});

/** 我方圈显示的手势：对局中用真实出拳；还没开局时淡淡预览目前选中的那一个。 */
const myHand = computed(() => myAvatar.value || (activeRoundId.value || pendingUi.value ? '' : choiceMeta[selectedChoice.value]?.icon || ''));

const oppAvatar = computed(() => {
  const result = playerResults.value[1];
  if (finished.value && result && result.choice !== 0) return choiceMeta[result.choice as RpsChoice]?.icon || '';
  return '';
});

const myWhoLabel = computed(() => {
  const status = roundStatus.value;
  const me = account.value?.toLowerCase();
  if (status && me && status.creator.toLowerCase() !== me) return t('开局者');
  // 座位名印在绒布上，用两个字才不会在窄座位里折行（「庄家」也是两个字）。
  return t('我方');
});

const myNote = computed(() => {
  if (pendingUi.value && !roundStatus.value) {
    return `${t(choiceMeta[selectedChoice.value].label)} · ${t('下注中')}`;
  }
  return sideNote(0);
});

const oppNote = computed(() => sideNote(1));

const orbTone = computed<OrbTone>(() => {
  if (!finished.value || !isPlayer.value || !roundMine.value) return '';
  const outcome = roundMine.value.outcome;
  if (outcome === 1) return 'win';
  if (outcome === 2) return 'loss';
  if (outcome === 3 || outcome === 4) return 'draw';
  return '';
});

const orbText = computed(() => {
  const status = roundStatus.value?.status;
  if (status !== 3 && status !== 4) return 'VS';
  const outcome = roundMine.value?.outcome ?? 0;
  if (outcome === 1) return t('胜');
  if (outcome === 2) return t('负');
  if (outcome === 3 || outcome === 4 || status === 4) return t('平');
  return 'VS';
});

/** 中央 VS 的结算色：胜绿、负红、平金；进行中维持印刷金。 */
const orbClass = computed(() => (orbTone.value ? `rps-vs--${orbTone.value}` : ''));

const stageTitle = computed(() => {
  if (pendingUi.value && !roundStatus.value) {
    return t(createAuthorizationComplete.value ? '开局中等待交易确认' : '下注中等待授权');
  }
  const status = roundStatus.value;
  if (!status || status.status !== 2) return '';
  if (revealSecondsLeft.value !== null && revealSecondsLeft.value <= 0) return t('开牌已逾时判庄家赢');
  if ((roundMine.value?.choice ?? 0) !== 0) return t('已出手等待结算');
  if (shadowState.value?.blocked) return t('游戏手续费不足，自动开牌已暂停');
  // 开局区块的 hash 要到下一个区块才产生，当块还不能开牌。
  if (revealSecondsLeft.value === null) return t('庄家已入局下一个区块开牌');
  return t('自动开牌中剩余{time}', { time: countdownText.value });
});

/** 开牌剩余时间 mm:ss。 */
const countdownText = computed(() => {
  const left = Math.max(0, Math.floor(revealSecondsLeft.value ?? 0));
  return `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
});

/**
 * 游戏钱包做不到自动开牌时，才需要把主钱包的退路显示出来。
 * 使用说明：健康的游戏钱包会在下一个区块就开牌，这时提供按钮只会让玩家多送一笔注定 revert 的交易。
 */
const shadowFallbackNeeded = computed(() => signatureRefused.value || !shadowState.value || shadowState.value.blocked);

/** 进行中的局：必须常驻提醒「不开牌判输、不退款」。 */
const revealWarning = computed(() => Boolean(activeRoundId.value) && roundStatus.value?.status === 2);

/** 结算结果文案（含逾时未开牌的两种情况，见文档 §6.7）。只有确认是输且自己没开牌才显示，避免开奖瞬间用旧结果误报。 */
const settlementNote = computed(() => {
  if (!finished.value || !roundMine.value) return '';
  const mine = roundMine.value;
  const house = playerResults.value[1];
  if (mine.choice !== 0 || mine.outcome !== 2 || !house) return '';
  return house.choice !== 0 ? t('未在期限内开牌判庄家赢') : t('未在期限内开牌庄家没有出拳');
});

/** 庄家出拳的异常验证文案；验证通过不展示，进行中也不显示（这时还没有出拳）。 */
const houseVerdictText = computed(() => {
  if (!finished.value || !houseVerdict.value) return '';
  if (houseVerdict.value === 'expired') return t('开局区块hash已过期庄家没有出拳');
  if (houseVerdict.value === 'mismatch') return t('庄家出拳与区块hash不符');
  return '';
});

/** 押注范围：印在出拳格下方的绒布上，也列在下注设置抽屉里。 */
const houseLimitText = computed(() => {
  const limit = houseLimit.value;
  const token = createTokenInfo.value;
  if (!limit || !token || limit.maxStake.isZero()) return '';
  return `${t('庄家上限')} ${formatRpsAmount(limit.maxStake, token)} · ${t('最低')} ${formatRpsAmount(limit.minStake, token)}`;
});
/** 庄家资金见底时开不了局：放在底栏的提示行（筹码上方、醒目），不是藏在小字里。 */
/**
 * 庄家抽水（结算时扣，只抽净利）：赢了是 2 倍押注，扣「押注 × 费率」后才是实拿；平手退回押注不抽。
 * 开局前用目前费率估；开局后合约用锁定的 rakeBpsOf(id)，派彩以 getRoundResult 为准（已是净额）。
 */
const houseRakeText = computed(() => {
  const limit = houseLimit.value;
  const token = createTokenInfo.value;
  if (!limit?.rakeBps || !token) return '';
  const note = t('已扣庄家抽水{rate}%（只抽赢的净利）', { rate: rakePercentText(limit.rakeBps) });
  let stake: ethers.BigNumber;
  try { stake = ethers.utils.parseUnits(createAmount.value || '0', token.decimals); } catch { return note; }
  if (stake.isZero()) return note;
  return `${t('中奖拿回')} ${formatRpsAmount(netPayout(limit.rakeBps, stake, stake.mul(2)), token)} · ${note}`;
});
const houseBlockedText = computed(() => (houseLimit.value && createTokenInfo.value && houseLimit.value.maxStake.isZero() ? t('庄家资金不足暂时无法开局') : ''));

const missingSeedHint = computed(() => {
  const status = roundStatus.value;
  if (!status || status.status !== 2 || !isPlayer.value) return false;
  if ((roundMine.value?.choice ?? 0) !== 0) return false;
  // 没有 seed（换浏览器、清资料）或 seed 与链上承诺不符，都永远开不了牌。
  return !localVaultRound.value || Boolean(localVaultRound.value.broken);
});

const roundActions = computed(() => {
  const status = roundStatus.value;
  const me = account.value?.toLowerCase();
  if (!status || !me || status.status !== 2) return [] as Array<{ key: RoundActionKey; label: string; primary: boolean }>;
  const actions: Array<{ key: RoundActionKey; label: string; primary: boolean }> = [];
  const left = revealSecondsLeft.value;
  const local = localVaultRound.value;
  // 平常由游戏钱包自动开牌，不该让玩家多按一次（也避免两边同时送，其中一笔白白 revert）。
  // 只有游戏钱包做不到时才给退路：没签章、还没建立，或游戏手续费不足已暂停。
  if (!shadowFallbackNeeded.value) return actions;
  if ((left === null || left > 0) && isPlayer.value && (roundMine.value?.choice ?? 0) === 0 && local && !local.broken) {
    actions.push({ key: 'revealWithMain', label: '用主钱包开牌', primary: false });
  }
  // 逾时后任何人都能送结算，让结果早点出来（判庄家赢，不退款）。
  if (left !== null && left <= 0) actions.push({ key: 'expire', label: '用主钱包结算', primary: false });
  return actions;
});

/** 记录标签色调：按胜负结果区分，保持夜间界面下的文字对比。 */
type RecordTone = 'win' | 'lose' | 'draw' | 'refund' | 'pending' | 'active';

function recordToneFromOutcome(outcome: number | undefined, finished: boolean | undefined): RecordTone {
  if (!finished) return 'active';
  if (outcome === 1) return 'win';
  if (outcome === 2) return 'lose';
  if (outcome === 3) return 'draw';
  if (outcome === 4) return 'refund';
  return 'active';
}

/** 记录盈亏色：赢绿 / 输红 / 平局灰。 */
function profitClassFromDisplay(text: string | undefined): string {
  if (!text) return '';
  if (text.startsWith('+')) return 'text-#70d6a3';
  if (text.startsWith('-')) return 'text-#f07178';
  return 'text-#8aa3af';
}

/**
 * 【补充说明】用 payout 与押注差额生成盈亏文案（如 `+10 ETH`）。
 */
function formatRpsProfitDisplay(
  amountWei: ethers.BigNumberish,
  payoutWei: ethers.BigNumberish,
  token: RpsTokenInfo,
): string {
  const amount = ethers.BigNumber.from(amountWei);
  const payout = ethers.BigNumber.from(payoutWei);
  const diff = payout.sub(amount);
  if (diff.isZero()) return `0 ${token.symbol}`;
  const labeled = formatRpsAmount(diff.abs(), token);
  return `${diff.gt(0) ? '+' : '-'}${labeled}`;
}

const mineItems = computed(() => {
  mineTick.value;
  const addr = account.value;
  if (!addr) return [];
  const vault = loadRpsVault(addr);
  const pending = vault.pending.map((item, index) => ({
    id: `pending-${index}`,
    title: t('确认中的对局'),
    tag: t('等待交易'),
    tone: 'pending' as RecordTone,
    amountDisplay: item.amountDisplay || '',
    txHash: item.txHash || '',
    profitDisplay: '',
    profitClass: '',
    pending: true,
  }));
  const rounds = Object.keys(vault.rounds)
    .sort((a, b) => Number(b) - Number(a))
    .map(id => {
      const round = vault.rounds[id]!;
      const meta = choiceMeta[round.choice];
      const tag = round.finished ? t(OUTCOME_KEYS[round.outcome ?? 0] || '已结算') : t('进行中');
      return {
        id,
        title: `${t('第{round}局', { round: id })} · ${meta?.icon || ''}`,
        tag,
        tone: recordToneFromOutcome(round.outcome, round.finished),
        amountDisplay: round.amountDisplay || '',
        profitDisplay: round.finished ? round.profitDisplay || '' : '',
        profitClass: profitClassFromDisplay(round.profitDisplay),
        txHash: round.txHash || '',
        pending: false,
      };
    });
  return [...pending, ...rounds];
});

let pollTimer: number | null = null;
let polling = false;
const chainClock = ref(Math.floor(Date.now() / 1000));
let clockOffset = 0;
let clockTimer: number | undefined;

/**
 * 【补充说明】座位文案：0 开局者 / 1 庄家；结算前隐藏对方手势。
 */
function sideNote(index: number): string {
  const status = roundStatus.value;
  const result = index === 0 ? roundMine.value : playerResults.value[index];
  const revealed = !!(result && result.choice !== 0);
  const local = index === 0 ? localVaultRound.value : null;
  const choice = revealed ? result!.choice as RpsChoice : local?.choice;
  const note = (hasPlayed: boolean) => {
    const state = t(hasPlayed ? '已出手' : '未出手');
    return choice ? `${t(choiceMeta[choice].label)} · ${state}` : state;
  };
  if (!status) return note(revealed);
  if (!status.players[index]) return note(false);
  // 庄家的出拳由开局区块的 hash 决定，开牌那一笔才算出来，结算前不要显示。
  if (index !== 0 && !finished.value) return t('已入局');
  return note(revealed);
}

function showNotice(message: string) {
  void show_popup('toastNotice', {
    props: { message },
    ui: {
      mode: 'bottom',
      overlay: { closeOnClick: false, class: 'pointer-events-none bg-transparent' },
      header: { visible: false },
      closeButton: { visible: false },
      panel: { class: 'mb-8 w-auto max-w-[calc(100%-2rem)] rounded-full bg-#111827' },
    },
  });
}

/** 设置弹窗：Router 地址与游戏钱包（余额、提取、备份）。 */
function openSettings() {
  void show_popup('rpsSettings', {
    ui: { header: { title: t('游戏钱包') } },
    callback: code => { if (code === 1) window.location.reload(); },
  });
}

function openRules() {
  void show_popup('gameIntroduction', {
    props: { gameKey: 'rockPaperScissors' },
    ui: { header: { title: t('玩法介绍') } },
  });
}

function toggleMute() {
  soundStore.set_item('muted', !soundStore.muted);
  gameAudio.syncSettings();
}

/** 【补充说明】解锁剪刀石头布音效。`silent` 为 true 时只拿播放权限，给牌桌点击用；开始和对局操作仍先停掉上一局声音。 */
function prepareGameAudio(silent = false) {
  if (!silent) gameAudio.stopTransientAudio();
  gameAudio.ensureAudio();
  void gameAudio.unlockAudio([GAME_AUDIO_UNLOCK_URL], silent);
}
/** 【补充说明】已播过亮牌音的局号。使用场景：轮询发现开牌，或一轮询直接从等待跳到结算。 */
let revealedAudioRoundId = '';

/** 授权完成后更新开局阶段文案；此时尚未播放开局音效。 */
function onAuthorizationSuccess() {
  createAuthorizationComplete.value = true;
}

/** 开局交易确认成功后再播放音效。 */
function onCreateTransactionSuccess() {
  gameAudio.stopTransientAudio();
  gameAudio.playStageSound('dealing');
}

async function onConnect(silent = false) {
  try {
    // 静默恢复不锁表单：避免 MetaMask 弹窗未关时「开始」一直处理中。
    if (!silent) actionLoading.value = true;
    if (silent) {
      if (!await restoreWalletAccount()) return;
      // 静默恢复不主动要求签章；已经签过的会直接从 IndexedDB 读回来。
      await attachShadowWallet(true);
    } else {
      await connectRpsWalletEvent();
      await attachShadowWallet(false);
    }
    const game = getRpsGameReader();
    stakeTokens.value = await Promise.all(stakeTokens.value.map(async token => ({ ...token, disabled: !await game.isTokenAllowed(token.address) })));
    await recoverRpsPendingEvent();
    mineTick.value += 1;
    if (!activeRoundId.value && account.value) {
      const id = await preferredActiveRound(getRpsGameReader(), account.value, loadRpsVault(account.value).rounds);
      if (id) openRound(id);
    }
    void refreshWithdraw();
    void refreshPlayerAccess();
    if (!createToken.value && stakeTokens.value[0]) createToken.value = stakeTokens.value[0].address;
    await refreshTokenBalances();
    await refreshHouseLimit();
    if (!silent) showNotice(t('钱包已连接'));
  } catch (error) {
    if (!silent) showNotice(t(resolveRpsErrorKey(error)));
  } finally {
    if (!silent) actionLoading.value = false;
  }
}

/**
 * 【补充说明】开启游戏钱包并订阅状态。
 * 使用说明：拒签时不存任何私钥，下注区维持锁住，由「确认签章」重试。
 */
async function attachShadowWallet(silent: boolean): Promise<void> {
  if (!account.value) return;
  try {
    const shadow = await ensureRpsShadowWallet(account.value);
    signatureRefused.value = false;
    shadowUnsubscribe?.();
    shadowUnsubscribe = shadow.onChange(state => { shadowState.value = state; });
  } catch (error) {
    if (error instanceof SignatureRefusedError) {
      signatureRefused.value = true;
      shadowState.value = null;
      if (!silent) showNotice(t('需要签章才能建立游戏钱包'));
      return;
    }
    if (!silent) showNotice(t(resolveRpsErrorKey(error)));
  }
}

/** 玩家拒签后重新请求签章。 */
async function onSignShadow(): Promise<void> {
  try {
    actionLoading.value = true;
    await retryRpsShadowSignatureEvent();
    await attachShadowWallet(false);
  } catch (error) {
    showNotice(t(resolveRpsErrorKey(error)));
  } finally {
    actionLoading.value = false;
  }
}

/**
 * 【补充说明】读 `canPlay(account)`（连上钱包、切换账号、刷新状态时）。
 * 使用说明：读失败当作可玩，合约仍会把关；未连钱包不用读。
 */
async function refreshPlayerAccess(): Promise<void> {
  const owner = account.value;
  if (!owner) { playerAllowed.value = true; return; }
  try {
    playerAllowed.value = Boolean(await getRpsGameReader().canPlay(owner));
  } catch {
    playerAllowed.value = true;
  }
}

/** 读当前代币的庄家资金与押注范围（开局前、切换代币时）。 */
async function refreshHouseLimit(): Promise<void> {
  const address = createToken.value;
  if (!address) {
    houseLimit.value = null;
    createTokenInfo.value = null;
    return;
  }
  try {
    const [token, limit] = await Promise.all([resolveRpsToken(address), fetchRpsHouseLimit(address)]);
    if (createToken.value !== address) return;
    createTokenInfo.value = token;
    houseLimit.value = limit;
  } catch {
    houseLimit.value = null;
  }
}

/** 余额仅用于展示：四舍五入到两位小数，并用一元 + 去掉无意义的尾随零。 */
function formatBalanceAmount(amount: ethers.BigNumber, token: RpsTokenInfo) {
  let formattedAmount: string;
  if (token.decimals < 2) {
    const scaledAmount = amount.mul(ethers.BigNumber.from(10).pow(2 - token.decimals));
    formattedAmount = ethers.utils.formatUnits(scaledAmount, 2);
  } else {
    const hundredths = ethers.BigNumber.from(10).pow(token.decimals - 2);
    const roundedAmount = amount.add(hundredths.div(2)).div(hundredths);
    formattedAmount = ethers.utils.formatUnits(roundedAmount, 2);
  }
  return +formattedAmount;
}

/** 并行刷新全部押注代币余额，写入各选项卡片。 */
async function refreshTokenBalances() {
  if (!account.value) {
    tokenBalanceText.value = {};
    return;
  }
  const owner = account.value;
  const entries = await Promise.all(
    stakeTokens.value.map(async item => {
      const key = item.address.toLowerCase();
      try {
        const token = await resolveRpsToken(item.address);
        const wei = await getRpsTokenBalanceWei(token, owner);
        return [key, `${t('余额')} ${formatBalanceAmount(wei, token)} ${token.symbol}`] as const;
      } catch {
        return [key, t('余额查询失败')] as const;
      }
    }),
  );
  tokenBalanceText.value = Object.fromEntries(entries);
}

async function onCreate() {
  if (!account.value) return onConnect();
  if (signatureRefused.value || !getRpsShadowWallet()) return onSignShadow();
  if (!createToken.value) {
    showNotice(t('请先选择押注代币'));
    return;
  }
  renderIdle();
  createAuthorizationComplete.value = false;
  prepareGameAudio();
  pendingUi.value = true;
  try {
    actionLoading.value = true;
    const id = await createRpsRoundEvent({
      tokenAddress: createToken.value,
      amountHuman: createAmount.value,
      choice: selectedChoice.value,
      onAuthorizationSuccess,
      onTransactionSuccess: onCreateTransactionSuccess,
    });
    mineTick.value += 1;
    showNotice(t('第{round}局已开', { round: id }));
    openRound(id);
  } catch (error) {
    pendingUi.value = false;
    renderIdle();
    showNotice(t(resolveRpsErrorKey(error)));
  } finally {
    actionLoading.value = false;
    await refreshTokenBalances();
    // 名单可能在钱包确认期间被改动，开局失败后重读一次，按钮状态才跟得上。
    await refreshPlayerAccess();
  }
}

function renderIdle() {
  clearPoll();
  revealSecondsLeft.value = null;
  houseVerdict.value = '';
  activeRoundId.value = null;
  roundStatus.value = null;
  roundMine.value = null;
  roundToken.value = null;
  playerResults.value = [];
  pendingUi.value = false;
  createAuthorizationComplete.value = false;
}

function openRound(id: string) {
  pendingUi.value = false;
  activeRoundId.value = String(id);
  houseVerdict.value = '';
  revealSecondsLeft.value = null;
  roundStatus.value = null;
  roundMine.value = null;
  roundToken.value = null;
  playerResults.value = [];
  clearPoll();
  void pollRound();
  pollTimer = window.setInterval(() => void pollRound(), 1000);
}

function onBannerAction() {
  if (finished.value || !activeRoundId.value) {
    renderIdle();
    return;
  }
  // 进行中点「取消」仅收起详情；链上取消走 roundActions
  renderIdle();
}

function clearPoll() {
  if (pollTimer != null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function pollRound() {
  const id = activeRoundId.value;
  const me = account.value;
  if (!id || !me || polling) return;
  polling = true;
  try {
    const [status, block] = await Promise.all([fetchRpsRoundStatus(id), createRpsReader().getBlock('latest')]);
    clockOffset = Math.max(0, block.timestamp - Math.floor(Date.now() / 1000));
    chainClock.value = Math.floor(Date.now() / 1000) + clockOffset;
    if (activeRoundId.value !== id) return;
    const previousStatus = roundStatus.value?.id === id ? roundStatus.value : null;
    const local = getRpsVaultRound(me, id);
    // 状态和双方结果一起读完再写入，避免局已结算、自己的出拳还停在 0 时闪出「未在期限内开牌」。
    const [mine, token, results] = await Promise.all([
      fetchRpsRoundResult(id, me),
      resolveRpsToken(status.token),
      Promise.all(status.players.map(address => fetchRpsRoundResult(id, address).catch(() => null))),
    ]);
    if (activeRoundId.value !== id) return;

    /** 本轮算出的开牌剩余秒数；Ready 以外清掉。 */
    let nextRevealSeconds: number | null = null;
    if (status.status === 2) {
      // 开局区块号是开牌的前提（要等下一个区块），vault 没记就从日志补回来。
      let createBlock = local?.createBlock ?? null;
      if (createBlock == null) {
        createBlock = await findRpsCreateBlock(id);
        if (createBlock != null && local) setRpsRoundCreateBlock(me, id, createBlock);
      }
      nextRevealSeconds = createBlock == null
        ? null
        : await rpsRevealSecondsLeft({ revealDeadline: status.revealDeadline, createBlock });
      if (activeRoundId.value !== id) return;
      // 交给游戏钱包自动开牌；enqueue 依 key 幂等，每轮重排不会重复送交易。
      const shadow = getRpsShadowWallet();
      if (shadow) {
        shadow.enqueue({ key: rpsRoundTaskKey(id), kind: 'round', args: { id } });
        void shadow.pump();
      }
    }

    if (previousStatus && status.status === 2 && status.revealCount > previousStatus.revealCount) {
      revealedAudioRoundId = id;
      gameAudio.playStageSound('reveal');
    }
    // 游戏钱包可能在两次轮询之间开完并结算，这时补一次亮牌音，再播结算。
    if ((status.status === 3 || status.status === 4) && revealedAudioRoundId !== id && status.revealCount > 0) {
      revealedAudioRoundId = id;
      gameAudio.playStageSound('reveal');
    }
    roundStatus.value = status;
    roundMine.value = mine;
    roundToken.value = token;
    playerResults.value = results;
    revealSecondsLeft.value = nextRevealSeconds;
    if (status.status === 3 || status.status === 4) {
      clearPoll();
      if (settledAudioRoundId.value !== id) {
        settledAudioRoundId.value = id;
        gameAudio.playStageSound('settlement');
      }
      const token = roundToken.value;
      const amountWei = ethers.BigNumber.from(status.amount).toString();
      const payoutWei = ethers.BigNumber.from(roundMine.value?.payout ?? 0).toString();
      markRpsRoundFinished(me, id, roundMine.value?.outcome, {
        amountWei,
        amountDisplay: token ? formatRpsAmount(status.amount, token) : undefined,
        payoutWei,
        profitDisplay: token ? formatRpsProfitDisplay(amountWei, payoutWei, token) : undefined,
      });
      mineTick.value += 1;
      // 结算状态已可展示；余额刷新与验证走后台，避免结算按钮继续停留在“处理中”。
      void refreshWithdraw();
      void refreshTokenBalances();
      void verifyRpsHouseChoice(id, getRpsVaultRound(me, id)?.createBlock)
        .then(verdict => { if (activeRoundId.value === id) houseVerdict.value = verdict; })
        .catch(() => { /* 验证失败不影响结果显示 */ });
    }
  } catch (error) {
    showNotice(t(resolveRpsErrorKey(error)));
  } finally { polling = false; }
}

async function onRoundAction(key: RoundActionKey) {
  const id = activeRoundId.value;
  const me = account.value;
  if (!id || !me) return;
  try {
    prepareGameAudio();
    actionLoading.value = true;
    if (key === 'revealWithMain') {
      const local = getRpsVaultRound(me, id);
      if (!local) throw new Error('本浏览器没有本局的出拳与seed');
      await revealRpsRoundEvent(id, local.choice, local.seed);
    } else if (key === 'expire') {
      await settleExpiredRpsRoundEvent(id);
    }
    await pollRound();
  } catch (error) {
    showNotice(t(resolveRpsErrorKey(error)));
  } finally {
    actionLoading.value = false;
  }
}

async function refreshWithdraw() {
  const me = account.value;
  if (!me) {
    withdrawButtons.value = [];
    return;
  }
  // 暂存款只存在链上，与本机 vault 无关：清掉浏览器资料、换浏览器的玩家也要领得到。
  // 所以查询范围是「可押代币清单」加上本机记录过的代币，而不是只看 vault。
  const vault = loadRpsVault(me);
  const tokens = [...new Set([
    ...stakeTokens.value.map(item => item.address),
    ...Object.values(vault.rounds).map(item => item.token),
  ].filter(Boolean))];
  const rows: Array<{ token: string; label: string }> = [];
  for (const tokenAddress of tokens) {
    try {
      const amount = await fetchRpsPendingWithdrawal(tokenAddress, me);
      if (amount.gt(0)) {
        const token = await resolveRpsToken(tokenAddress);
        rows.push({ token: tokenAddress, label: formatRpsAmount(amount, token) });
      }
    } catch {
      // ignore
    }
  }
  withdrawButtons.value = rows;
}

async function onWithdraw(tokenAddress: string) {
  try {
    actionLoading.value = true;
    await withdrawRpsPendingEvent(tokenAddress);
    showNotice(t('领取成功'));
    await refreshWithdraw();
    await refreshTokenBalances();
  } catch (error) {
    showNotice(t(resolveRpsErrorKey(error)));
  } finally {
    actionLoading.value = false;
  }
}

watch(account, () => { void refreshTokenBalances(); void refreshPlayerAccess(); });
watch(createToken, () => void refreshHouseLimit());

/**
 * 【补充说明】有未开牌的局时关页要确认。
 * 使用说明：游戏钱包只在页面开着时运作；期限内没人开牌就判输、押注归庄家，V2 不退款。
 */
function onBeforeUnload(event: BeforeUnloadEvent) {
  if (!revealWarning.value) return;
  event.preventDefault();
  event.returnValue = '';
}

onMounted(() => {
  gameAudio.preloadAudio(GAME_AUDIO_URLS);
  // 仅在注入钱包已有选中账户时静默恢复，避免一进页就弹出 MetaMask。
  void onConnect(true);
  clockTimer = window.setInterval(() => {
    chainClock.value = Math.floor(Date.now() / 1000) + clockOffset;
    // 倒数就地递减，不必每秒多打一次 RPC；下一轮轮询会重新校准。
    if (revealSecondsLeft.value !== null && revealSecondsLeft.value > 0) revealSecondsLeft.value -= 1;
  }, 1000);
  window.addEventListener('beforeunload', onBeforeUnload);
});

onBeforeUnmount(() => {
  clearPoll();
  shadowUnsubscribe?.();
  window.clearInterval(clockTimer);
  window.removeEventListener('beforeunload', onBeforeUnload);
  gameAudio.stopAudio();
});
</script>

<style scoped>
/* 对局区：不画框，两只手直接放在绒布上，中间印 VS。 */
.rps-arena { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; }
.rps-seat-col { display: flex; min-width: 0; flex-direction: column; align-items: center; }
/* 手势位：没有圈也没有框，只在手下方垫一道椭圆阴影，像摆在桌上的东西。 */
.rps-spot { position: relative; display: grid; width: clamp(5.25rem, 24vw, 6.5rem); height: clamp(5.25rem, 24vw, 6.5rem); margin-top: .5rem; place-items: center; transition: transform 300ms ease; }
.rps-spot::after { content: ''; position: absolute; bottom: .15rem; left: 18%; right: 18%; height: .6rem; border-radius: 50%; background: radial-gradient(ellipse, rgb(0 0 0 / 45%), transparent 70%); }
.rps-spot--win { transform: scale(1.08); }
.rps-spot--win .rps-hand { position: relative; z-index: 1; width: 78%; height: 78%; object-fit: contain; filter: drop-shadow(0 6px 10px rgb(0 0 0 / 45%)); transition: opacity 300ms ease, filter 300ms ease; }
.rps-spot--lose .rps-hand { opacity: .4; filter: grayscale(.6); }
.rps-hand { width: 68%; height: 68%; object-fit: contain; filter: drop-shadow(0 6px 10px rgb(0 0 0 / 45%)); transition: opacity 300ms ease, filter 300ms ease; }
.rps-hand--preview { opacity: .38; }
.rps-unknown { position: relative; z-index: 1; color: rgb(224 189 114 / 40%); font-family: Georgia, "Songti SC", serif; font-size: 2.75rem; font-weight: 700; }
.rps-note { height: 1rem; margin-top: .5rem; color: #a4b0bd; font-size: .75rem; white-space: nowrap; }
/* 中央 VS：直接印在绒布上，结算后换成胜 / 负 / 平并染色。 */
.rps-vs { margin: 1.5rem .25rem 0; color: rgb(224 189 114 / 75%); font-family: Georgia, "Songti SC", serif; font-size: 1.5rem; font-style: italic; font-weight: 900; letter-spacing: .05em; text-shadow: 0 2px 6px rgb(0 0 0 / 55%); }
.rps-vs--win { color: #70d6a3; font-style: normal; } .rps-vs--loss { color: #ef7b7b; font-style: normal; } .rps-vs--draw { color: #f7c95d; font-style: normal; }
/* 结果签：和牌桌的点数签同一款，赢了换金底。 */
.rps-result { white-space: nowrap; border: 1px solid rgb(198 157 79 / 60%); border-radius: 999px; background: #0a2340; color: #f6e7c2; padding: .2rem .9rem; font-size: .875rem; font-weight: 900; box-shadow: 0 4px 10px rgb(0 0 0 / 50%); }
.rps-result--win { border-color: rgb(255 240 195 / 80%); background: linear-gradient(180deg, #f4dc98, #c99a45); color: #2a1c05; }
/* 出拳选项：不加框，平时淡淡一层底；选中的那一个换成金色调底与金字。 */
.choice-spot { display: flex; min-height: 6rem; flex-direction: column; align-items: center; justify-content: center; border: 0; border-radius: 1rem; background: rgb(4 17 31 / 28%); color: #9fb0c0; padding: .75rem .25rem; cursor: pointer; transition: background-color 160ms ease, color 160ms ease; }
.choice-spot--active { background: rgb(224 189 114 / 16%); color: #f2d58d; }
.choice-spot:disabled { cursor: not-allowed; opacity: .55; }
</style>
