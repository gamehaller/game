<template>
  <!-- 【补充说明】832px 原稿外框铺满 App 内容区；顶部栏固定在页内，只有下方业务区负责滚动。 -->
  <section class="flex-slot rps-font box-border bg-#03131e text-#f8e7ba [container-type:inline-size] [&_*]:box-border" data-rps-page>
    <!-- 【补充说明】移动端外框贴顶；md 及以上桌面视口保留原稿顶部留白。 -->
    <div
      class="flex-slot rps-slice rps-pt-22 rps-px-17 rps-pb-17 mx-0 mt-0 w-full md:rps-mt-39 md:rps-mb-39"
      :style="{ borderImageSource: `url(${loadWebp('rps_outer_frame')})` }"
    >
      <!-- z-20：固定工具栏及其分享菜单位于滚动内容之上。 -->
      <header class="rps-h-63 rps-mb-20 relative z-20 shrink-0" data-rps-header>
        <button class="rps-control rps-gold rps-left-9 rps-w-124 rps-h-63 rps-pl-25 rps-text-29 absolute top-0" :style="{ backgroundImage: `url(${loadWebp('rps_header_back')})` }" type="button" :aria-label="t('返回游戏大厅')" @click="router.push({ name: 'home' })">{{ t('返回') }}</button>
        <h1 class="rps-title-font rps-left-287 rps-top-3 rps-w-228 rps-h-59 absolute m-0 whitespace-nowrap font-900 leading-[1.22] text-#f9dda0 [text-shadow:0_2px_2px_#000,0_0_12px_#b98b3440]" :class="locale === 'en-us' ? 'rps-text-25 tracking-tight' : 'rps-text-43 tracking-[0.240385cqw]'">{{ t('剪刀石头布') }}</h1>
        <!-- 【补充说明】原稿三颗（分享 / 音效 / 玩法）并成一颗「更多」，顶栏不再排满，游戏钱包也回得到这里。 -->
        <div class="rps-left-731 rps-w-65 rps-h-63 absolute top-0">
          <GameHeaderMenu :muted="isMuted" settings appearance="rps" @toggle-mute="toggleMute" @rules="openRules" @settings="openSettings" />
        </div>
      </header>

      <!-- 【补充说明】固定头与滚动区分层；滚动视口两侧各放宽 4 个图稿单位，保留面板边框；业务块保持 shrink-0。 -->
      <div class="page-scroll -mx-[0.480769cqw] overflow-x-hidden px-[0.480769cqw] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-rps-scroll>
        <!-- 原图空场景保留徽章/花环/牌桌；手势与胜负图层由真实对局状态绘制。 -->
        <section class="rps-h-444 relative shrink-0" :aria-label="t('剪刀石头布')">
          <img :src="loadWebp(stageTitle || finished ? 'rps_arena' : 'rps_arena_idle')" class="rps-art" alt="" />
          <div v-if="activeRoundId" class="rps-left-18 rps-top-22 rps-text-20 absolute rounded-full border border-solid border-#d8ad61/60 bg-#03131e/90 px-2 py-1 text-#f9dda0">{{ t('第{round}局', { round: activeRoundId }) }}</div>
          <button v-if="pendingUi || (activeRoundId && !finished)" class="rps-control rps-gold rps-left-702 rps-top-24 rps-w-70 rps-h-42 rps-text-27 absolute font-600" type="button" @click="onBannerAction">{{ t('取消') }}</button>
          <img :src="myAvatar ? handArtwork(myAvatar) : loadWebp('rps_dealer')" class="rps-left-117 rps-top-103 rps-w-78 rps-h-99 pointer-events-none absolute object-contain transition-transform duration-300" :class="{ 'scale-110': orbTone === 'win' }" :alt="myWhoLabel" />
          <img :src="oppAvatar ? handArtwork(oppAvatar) : loadWebp('rps_dealer')" class="rps-left-607 rps-top-111 rps-w-73 rps-h-83 pointer-events-none absolute object-contain transition-transform duration-300" :class="{ 'scale-110': orbTone === 'loss' }" :alt="t('庄家出拳')" />
          <div v-if="orbText !== 'VS'" class="rps-left-337 rps-top-126 rps-w-122 rps-h-122 absolute flex items-center justify-center" aria-live="polite"><img :src="loadWebp('rps_orb_result')" class="rps-art" alt="" /><span class="rps-title-font rps-text-54 relative font-900 [text-shadow:0_2px_6px_#000]" :class="orbClass">{{ orbText }}</span></div>
          <div class="rps-gold rps-left-61 rps-top-224 rps-w-190 rps-h-41 absolute flex items-center justify-center font-700" :class="locale === 'en-us' ? 'rps-text-23' : 'rps-text-28'">{{ myWhoLabel }}</div>
          <div class="rps-gold rps-left-548 rps-top-224 rps-w-190 rps-h-41 absolute flex items-center justify-center font-700" :class="locale === 'en-us' ? 'rps-text-23' : 'rps-text-28'">{{ t('庄家出拳') }}</div>
          <div class="rps-left-51 rps-top-281 rps-w-210 rps-text-24 absolute text-center leading-[1.3] text-#a4b0bd [text-shadow:0_2px_2px_#000]">{{ myNote }}</div>
          <div class="rps-left-535 rps-top-281 rps-w-210 rps-text-24 absolute text-center leading-[1.3] text-#a4b0bd [text-shadow:0_2px_2px_#000]">{{ oppNote }}</div>
          <div v-if="stageTitle || finished" class="rps-gold rps-left-187 rps-top-343 rps-w-425 rps-h-43 absolute flex items-center justify-center whitespace-nowrap text-center font-700 leading-tight" :class="locale === 'en-us' ? 'rps-text-21' : 'rps-text-32'" aria-live="polite">{{ stageTitle || t(OUTCOME_KEYS[roundMine?.outcome ?? 0] || '已结算') }}</div>
        </section>
        <!-- 【补充说明】V2 不开牌判输、押注归庄家、不退款，所以这条提醒必须常驻。 -->
        <div v-if="revealWarning" class="rps-record-surface rps-mt-12 shrink-0 rps-p-16 rps-text-23" :class="shadowState?.blocked ? 'text-#f0b36a' : 'text-#f8df9b'">
          {{ t('开奖前请勿关闭页面不开牌判输') }}
          <span v-if="revealSecondsLeft !== null" class="ml-1 font-700">{{ countdownText }}</span>
          <span v-if="shadowState?.blocked" class="mt-1 block">{{ t('游戏手续费不足，自动开牌已暂停') }}</span>
        </div>
        <div v-if="settlementNote" class="rps-record-surface rps-mt-12 shrink-0 rps-p-16 rps-text-23 text-#f8df9b">{{ settlementNote }}</div>
        <div v-if="houseVerdictText" class="rps-mt-8 rps-px-16 rps-text-22 shrink-0" :class="houseVerdict === 'mismatch' ? 'text-#f08a8a' : 'text-#8aa3af'">{{ houseVerdictText }}</div>
        <div v-if="missingSeedHint" class="rps-record-surface rps-mt-12 shrink-0 rps-p-16 rps-text-23 text-#f8df9b">{{ t('本浏览器没有本局的出拳与seed') }}</div>
        <div v-if="roundActions.length" class="rps-mt-12 flex shrink-0 flex-col space-y-2">
          <x_loading_btn v-for="action in roundActions" :key="action.key" class="rps-control rps-h-70 rps-text-25 w-full text-#f8e7ba" :style="{ backgroundImage: `url(${loadWebp('rps_status_pill')})` }" :loading="actionLoading || paying" :disabled="actionLoading || paying" @click="onRoundAction(action.key)">{{ t(action.label) }}</x_loading_btn>
        </div>

        <section class="rps-mt-23 shrink-0">
          <div class="rps-h-46 relative">
            <h2 class="rps-gold rps-left-21 absolute top-0 m-0 font-700 leading-[1.28]" :class="locale === 'en-us' ? 'rps-text-29' : 'rps-text-36'">{{ t('选择你的出拳') }}</h2>
            <img :src="loadWebp('rps_section_ornament')" class="rps-left-257 rps-top-13 rps-w-184 rps-h-23 pointer-events-none absolute" alt="" />
            <div class="rps-left-468 rps-top-8 rps-w-310 absolute whitespace-nowrap leading-[1.4] text-#a8b3c1" :class="locale === 'en-us' ? 'rps-text-18' : 'rps-text-23'">{{ t('选一个手势再按开始') }}</div>
          </div>
          <div class="rps-mt-17 rps-px-13 flex space-x-[1.442308cqw]" role="radiogroup" :aria-label="t('选择你的出拳')">
            <button v-for="choice in choices" :key="choice.value" class="rps-control rps-h-169 relative flex-1" :style="{ backgroundImage: `url(${loadWebp(selectedChoice === choice.value ? 'rps_choice_active' : 'rps_choice_idle')})` }" type="button" role="radio" :aria-checked="selectedChoice === choice.value" :disabled="formLocked" @click="selectedChoice = choice.value">
              <span class="rps-top-20 rps-h-88 pointer-events-none absolute inset-x-0 flex items-center justify-center"><img :src="loadWebp(`rps_hand_${choice.key}_${selectedChoice === choice.value ? 'gold' : 'muted'}`)" class="rps-w-83 rps-h-88 object-contain" alt="" /></span>
              <span class="rps-top-111 rps-text-29 absolute inset-x-0 text-center font-700 leading-[1.45] [text-shadow:0_2px_3px_#02090f]" :class="selectedChoice === choice.value ? 'text-#fff0c4' : 'text-#8897a0'">{{ t(choice.label) }}</span>
            </button>
          </div>
        </section>

        <BetForm class="rps-mt-26 -ml-[0.480769cqw] w-[calc(100%+0.961538cqw)]" variant="rockPaperScissors" :account="account" :tokens="stakeTokens" :balances="tokenBalanceText" v-model:selected-token="createToken" v-model:amount="createAmount" :amounts="betChips" :locked="formLocked" :start-disabled="createBusy || !playerAllowed || (isActionProcessing && !isSettledAndIdle)" :start-loading="isActionProcessing" :start-label="startButtonLabel" wallet-title="钱包" @connect="onConnect()" @start="onCreate" />
        <!-- 【补充说明】庄家要从 houseBalance 押同样的金额，所以上限由庄家资金决定。 -->
        <div v-if="houseLimitText || account" class="rps-mt-10 rps-px-21 rps-text-22 flex shrink-0 flex-wrap items-center justify-between gap-2 text-#9ba7b0">
          <span>{{ houseLimitText }}</span>
        </div>
        <!-- 【补充说明】名单只挡开局：开牌与领取照常，所以这条只说明为什么不能开局。 -->
        <div v-if="!playerAllowed" class="rps-record-surface rps-mt-12 shrink-0 rps-p-16 rps-text-23 text-#f0b36a">{{ t('此账号暂时不能玩这款游戏') }}</div>
        <div v-if="account && !shadowState" class="rps-record-surface rps-mt-12 shrink-0 rps-p-16 rps-text-23 text-#f8df9b">{{ t('连接钱包后即可开始游戏') }}</div>

        <section class="rps-panel-slice shrink-0 rps-mt-21 rps-pt-25 rps-px-36 rps-pb-25 -ml-[0.480769cqw] w-[calc(100%+0.961538cqw)]" :style="{ borderImageSource: `url(${loadWebp('rps_panel_border')})`, backgroundImage: `url(${loadWebp('rps_panel_texture')})` }">
          <div class="flex items-center justify-between"><h2 class="rps-gold rps-text-34 m-0 font-700">{{ t('记录') }}</h2><span class="rps-text-22 text-#9ba7b0">{{ t('共{count}局', { count: mineItems.length }) }}</span></div>
          <img :src="loadWebp('rps_stats_divider')" class="rps-h-15 rps-mt-8 block w-full" alt="" />
          <div v-if="!mineItems.length" class="rps-py-25 rps-text-24 text-center text-#9ba7b0">{{ t('暂无记录') }}</div>
          <!-- 【补充说明】记录不再截断，超过面板高度后由 DScroller 自己滚动。行间距用 padding，margin 不计入虚拟列表测高。 -->
          <DScroller v-else class="rps-mt-16" :items="mineItems" :min-item-size="88">
            <template #default="{ item }">
              <div class="pb-2">
                <div class="rps-record-surface rps-px-20 rps-py-16">
                  <!-- 【补充说明】记录仅作展示：点击不再把历史局灌回盘面状态。 -->
                  <div class="rps-text-24 flex w-full items-center justify-between text-left text-#f8e7ba" :class="{ 'opacity-70': item.pending }">
                    <!-- min-w-0：记录标题和金额须在交易标签旁正常收缩。 -->
                    <span class="min-w-0 flex flex-1 flex-col items-start pr-3"><span class="rps-gold rps-text-26 font-800 leading-snug">{{ item.title }}</span><span v-if="item.amountDisplay || item.profitDisplay" class="rps-mt-4 rps-text-21 flex flex-wrap items-center space-x-2 text-#9ba7b0"><span v-if="item.amountDisplay">{{ t('下注') }} {{ item.amountDisplay }}</span><span v-if="item.profitDisplay" :class="item.profitClass">{{ item.profitDisplay }}</span></span></span>
                    <span class="niu-rps-record-tag rps-text-21 shrink-0 rounded-full px-2 py-1 font-700" :class="`niu-rps-record-tag--${item.tone}`">{{ item.tag }}</span>
                  </div>
                  <TxHashDisplay v-if="item.txHash" :hash="item.txHash" />
                </div>
              </div>
            </template>
          </DScroller>
          <div v-if="withdrawButtons.length" class="rps-mt-20 flex flex-col space-y-2">
            <x_loading_btn v-for="row in withdrawButtons" :key="row.token" class="rps-control rps-h-70 rps-text-25 w-full font-700 text-#170f01" :style="{ backgroundImage: `url(${loadWebp('rps_submit_gold')})` }" :loading="actionLoading || paying" @click="onWithdraw(row.token)">{{ actionLoading || paying ? t('处理中') : `${t('领取')} ${row.label}` }}</x_loading_btn>
          </div>
        </section>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { restoreWalletAccount } from '@/web3/wallet';
import { preferredActiveRound } from '@/web3/roundRecovery';
import { getRpsGameReader, createRpsReader } from '@/web3/rps/contract';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { ethers } from 'ethers';
import { x_loading_btn } from '@yingzhixiaoyi/ui';
import { show_popup } from '@/pop_components';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import TxHashDisplay from '@/components/TxHashDisplay/index.vue';
import DScroller from '@/components/DScroller/index.vue';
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
import BetForm from '@/components/BetForm/index.vue';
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
import { createGameAudioController, GAME_AUDIO_UNLOCK_URL, GAME_AUDIO_URLS, loadMp3, loadRandomWinAudio, loadWebp, loadWoff2 } from '@/utils';

type RoundActionKey = 'revealWithMain' | 'expire';
type OrbTone = '' | 'win' | 'loss' | 'draw';

const { t, locale } = useI18n();
const router = useRouter();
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
const formLocked = computed(() => createBusy.value || (isActionProcessing.value && !isSettledAndIdle.value));

const startButtonLabel = computed(() => {
  if (isSettledAndIdle.value) return t('再来一局');
  if (signatureRefused.value) return t('确认签章');
  if (roundStatus.value?.status === 2 && (roundMine.value?.choice ?? 0) === 0 && localVaultRound.value) return t('自动开牌中');
  if (isActionProcessing.value) return t('处理中');
  if (createBusy.value) return t('对局进行中');
  // 游戏钱包余额不足一局时，同一次点击会先用主钱包补足游戏手续费。
  return t('立即开始游戏');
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

const oppAvatar = computed(() => {
  const result = playerResults.value[1];
  if (finished.value && result && result.choice !== 0) return choiceMeta[result.choice as RpsChoice]?.icon || '';
  return '';
});

const myWhoLabel = computed(() => {
  const status = roundStatus.value;
  const me = account.value?.toLowerCase();
  if (status && me && status.creator.toLowerCase() !== me) return t('开局者');
  return t('我方出拳');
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

const orbClass = computed(() => {
  if (orbTone.value === 'win') return 'text-#70d6a3';
  if (orbTone.value === 'loss') return 'text-#ef7b7b';
  if (orbTone.value === 'draw') return 'text-#f7c95d';
  return 'text-white';
});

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

/** 结算结果文案（含逾时未开牌的两种情况，见文档 §6.7）。 */
const settlementNote = computed(() => {
  if (!finished.value || !roundMine.value) return '';
  const mine = roundMine.value;
  const house = playerResults.value[1];
  if (mine.choice !== 0) return '';
  return house && house.choice !== 0 ? t('未在期限内开牌判庄家赢') : t('未在期限内开牌庄家没有出拳');
});

/** 庄家出拳的验证文案；进行中不显示（这时还没有出拳）。 */
const houseVerdictText = computed(() => {
  if (!finished.value || !houseVerdict.value) return '';
  if (houseVerdict.value === 'ok') return t('庄家出拳已验证');
  if (houseVerdict.value === 'expired') return t('开局区块hash已过期庄家没有出拳');
  if (houseVerdict.value === 'mismatch') return t('庄家出拳与区块hash不符');
  return '';
});

/** 庄家资金与押注范围文案。 */
const houseLimitText = computed(() => {
  const limit = houseLimit.value;
  const token = createTokenInfo.value;
  if (!limit || !token) return '';
  if (limit.maxStake.isZero()) return t('庄家资金不足暂时无法开局');
  return `${t('庄家上限')} ${formatRpsAmount(limit.maxStake, token)} · ${t('最低')} ${formatRpsAmount(limit.minStake, token)}`;
});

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

function prepareGameAudio() {
  gameAudio.stopTransientAudio();
  gameAudio.ensureAudio();
  void gameAudio.unlockAudio([GAME_AUDIO_UNLOCK_URL]);
}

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
    roundStatus.value = status;
    const local = getRpsVaultRound(me, id);
    roundMine.value = await fetchRpsRoundResult(id, me);
    if (activeRoundId.value !== id) return;

    if (status.status === 2) {
      // 开局区块号是开牌的前提（要等下一个区块），vault 没记就从日志补回来。
      let createBlock = local?.createBlock ?? null;
      if (createBlock == null) {
        createBlock = await findRpsCreateBlock(id);
        if (createBlock != null && local) setRpsRoundCreateBlock(me, id, createBlock);
      }
      revealSecondsLeft.value = createBlock == null
        ? null
        : await rpsRevealSecondsLeft({ revealDeadline: status.revealDeadline, createBlock });
      if (activeRoundId.value !== id) return;
      // 交给游戏钱包自动开牌；enqueue 依 key 幂等，每轮重排不会重复送交易。
      const shadow = getRpsShadowWallet();
      if (shadow) {
        shadow.enqueue({ key: rpsRoundTaskKey(id), kind: 'round', args: { id } });
        void shadow.pump();
      }
    } else {
      revealSecondsLeft.value = null;
    }

    if (previousStatus && status.status === 2 && status.revealCount > previousStatus.revealCount) {
      gameAudio.playStageSound('reveal');
    }
    const [token, results] = await Promise.all([
      resolveRpsToken(status.token),
      Promise.all(status.players.map(address => fetchRpsRoundResult(id, address).catch(() => null))),
    ]);
    if (activeRoundId.value !== id) return;
    roundToken.value = token;
    playerResults.value = results;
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
  void loadRpsFonts();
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
