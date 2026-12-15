<template>
  <section class="niu-game-screen relative [&_*:focus-visible]:outline-2 [&_*:focus-visible]:outline-#f2d58d [&_*:focus-visible]:outline-offset-2">
    <!-- 【补充说明】底色沿用大厅的蓝金放射（niu-game-screen），这里只加一层四周暗角，把视线收到牌桌上。 -->
    <div class="pointer-events-none absolute inset-0 bg-[radial-gradient(130%_80%_at_50%_40%,transparent_36%,rgba(0,0,0,0.5)_100%)]" aria-hidden="true" />

    <header class="niu-game-header relative">
      <button class="nt-rail-button justify-self-start px-3 py-2 text-3.5 text-#f2d58d" type="button" :aria-label="t('返回游戏大厅')" @click="router.push({ name: 'home' })">‹ {{ t('返回') }}</button>
      <div class="text-center">
        <h1 class="m-0 text-5.5 font-900 tracking-wider text-#f6e7c2 [text-shadow:0_2px_6px_rgba(0,0,0,.6)]">{{ t('九点半') }}</h1>
        <div class="mx-auto mt-1 h-px w-12 bg-[linear-gradient(90deg,transparent,rgba(224,189,114,0.95),transparent)]" aria-hidden="true" />
      </div>
      <div class="flex items-center justify-self-end">
        <GameHeaderMenu :muted="isMuted" settings trigger-class="nt-rail-button h-9 w-9 text-#f2d58d" @toggle-mute="toggleMute" @rules="openRules" @settings="openSettings" />
      </div>
    </header>
    <div class="relative mx-4 h-px bg-[linear-gradient(90deg,transparent,rgba(198,157,79,0.38),transparent)]" aria-hidden="true" />

    <div class="page-scroll relative px-4 pb-8">
      <!-- 【补充说明】牌桌：绿绒只当纹理，台面颜色由蓝色罩染决定；金边与暗角出自 nt-table 的 inset 阴影链，内边距必须让开 10px 金线。 -->
      <section
        class="nt-table mt-3 px-4 py-5"
        :style="{ backgroundImage: `linear-gradient(180deg,rgba(13,46,78,.78),rgba(5,22,40,.88)),url(${loadPng('nine_thirty_felt')})`, backgroundSize: 'auto, cover', backgroundPosition: 'center' }"
        :aria-label="t('九点半')"
      >
        <div class="relative flex items-center justify-between">
          <div class="flex items-center space-x-1.5">
            <span class="nt-plaque">{{ t('庄家') }}</span>
            <!-- 【补充说明】点数挂在座位牌旁而不压在牌面上：补牌后牌排变宽，绝对定位的点数在窄屏会盖住最右一张牌。 -->
            <span v-if="dealerHandPoints !== null" class="hand-score nt-emboss border border-solid rounded-[0.55rem] px-2.5 py-1 text-3.5 font-900 tabular-nums" :class="scoreClass(dealerHandPoints)">{{ pointLabel(dealerHandPoints) }}</span>
          </div>
          <div v-if="activeRoundId" class="flex items-center space-x-1.5">
            <span class="nt-plaque tabular-nums text-#ffe9b0"><span class="absolute h-px w-px overflow-hidden whitespace-nowrap [clip-path:inset(50%)]">{{ t('当前期号') }}</span>#{{ activeRoundId }}</span>
            <!-- 【补充说明】倒计时读链上截止时间；不进 live region，否则每秒都会被读屏打断。 -->
            <span
              v-if="countdown"
              role="timer"
              class="nt-emboss inline-flex shrink-0 items-center border border-solid rounded-[0.55rem] px-2.5 py-1 text-3 font-800 tabular-nums"
              :class="countdown.urgent ? 'border-#ef7b7b/60 bg-#3a1515 text-#ff9c9c' : 'border-#c69d4f/55 bg-#0a2340 text-#f0dfae'"
              :aria-label="`${t(countdown.label)} ${countdown.text}`"
            >
              <span class="i-mdi:timer-outline mr-1 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{{ countdown.text }}</span>
            </span>
          </div>
        </div>

        <div class="relative mt-3 flex min-h-28 items-center justify-center" :aria-label="t('庄家')">
          <div class="flex flex-wrap items-center justify-center [&>*]:m-1">
            <GameCard
              v-for="(code, index) in dealerCards"
              :key="`dealer-${index}-${code}`"
              class="h-[clamp(68px,21vw,98px)] w-[clamp(46px,14.5vw,67px)] shrink-0 drop-shadow-[0_8px_16px_rgba(0,0,0,.45)]"
              :class="{ 'card-dealing': dealingAnimation && code === null, 'card-revealing': code !== null }"
              :card="code === null ? undefined : toGameCard(code)"
              :back="code === null"
              back-design="poker"
            />
          </div>
        </div>

        <div class="relative my-4 flex flex-col items-center justify-center text-center text-3.5">
          <!-- 【补充说明】只有局势文案进 live region；注码与金额留在外层，避免每次加注都被读一遍。 -->
          <div class="min-h-10 w-full flex flex-col items-center justify-center" role="status" aria-live="polite">
            <span v-if="pendingUi && !roundStatus" class="text-4 font-800 text-#f0dfae">{{ t(createAuthorizationComplete ? '开局中等待交易确认' : '下注中等待授权') }}</span>
            <div v-else-if="(hands && mineResult) || roundStatus?.status === 3 || roundStatus?.status === 4" class="nt-emboss max-w-full border border-solid rounded-[0.7rem] px-4 py-2 text-4.5 font-900" :class="resultChipClass">
              <span class="block">{{ resultTitle }}</span>
              <span v-if="resultProfit" class="mt-1 block break-all text-4 tabular-nums">{{ resultProfit }}</span>
            </div>
            <!-- 【补充说明】V2 只会出现 Ready(2) 与 Settled(3)：庄家在开局那一笔就入局，没有「等待加入」。 -->
            <span v-else-if="roundStatus?.status === 2" class="text-4 font-800 text-#f0dfae">{{ t(revealStatusKey) }}</span>
            <div v-else class="w-full flex items-center justify-center space-x-3">
              <span class="h-px w-14 bg-[linear-gradient(90deg,transparent,rgba(198,157,79,0.75))]" aria-hidden="true" />
              <span class="shrink-0 text-3.5 tracking-[0.28em] text-#cfdcea">{{ t('庄') }} VS {{ t('闲') }}</span>
              <span class="h-px w-14 bg-[linear-gradient(270deg,transparent,rgba(198,157,79,0.75))]" aria-hidden="true" />
            </div>
          </div>

          <!-- 【补充说明】注码落在牌桌中央：筹码只做视觉表达，权威金额始终由下方文字给出。 -->
          <div v-if="potChips.length && !chipsSwept" class="mt-4 flex flex-col items-center">
            <div
              class="relative h-8"
              :style="{ width: `${CHIP_FAN_SIZE + (potChips.length - 1) * CHIP_FAN_OFFSET}px` }"
              aria-hidden="true"
            >
              <GameChip
                v-for="(chip, index) in potChips"
                :key="`pot-${index}-${chip}`"
                class="absolute top-0 h-8 w-8 drop-shadow-[0_2px_3px_rgba(0,0,0,.4)]"
                :class="potSweep ? `chip-swept chip-swept--${potSweep}` : 'chip-tossed'"
                :style="{ left: `${index * CHIP_FAN_OFFSET}px`, zIndex: index, animationDelay: potSweep ? undefined : `${index * 40}ms` }"
                :value="chip"
              />
            </div>
            <span class="mt-2 text-5 font-900 tabular-nums text-#f2d58d [text-shadow:0_2px_10px_rgba(0,0,0,.7)]" :class="potSweep ? `chip-swept chip-swept--${potSweep}` : ''">{{ potLabel }}</span>
          </div>

          <!-- 【补充说明】结算后把开局入口抬到牌桌上：注码收走时下注区还在屏幕外，不该为了再来一局先滚一屏。 -->
          <div v-if="showReplayButton" class="mt-4 w-full max-w-60">
            <button
              class="nt-bet-button min-h-11 px-6 text-3.5"
              type="button"
              :disabled="createDisabled"
              @click="onCreate"
            >{{ startButtonLabel }}</button>
          </div>
        </div>

        <div class="relative flex min-h-28 items-center justify-center" :aria-label="t('闲家')">
          <div class="flex flex-wrap items-center justify-center [&>*]:m-1">
            <GameCard
              v-for="(code, index) in playerCards"
              :key="`player-${index}-${code}`"
              class="h-[clamp(68px,21vw,98px)] w-[clamp(46px,14.5vw,67px)] shrink-0 drop-shadow-[0_8px_16px_rgba(0,0,0,.45)]"
              :class="{ 'card-dealing': dealingAnimation && code === null, 'card-revealing': code !== null }"
              :card="code === null ? undefined : toGameCard(code)"
              :back="code === null"
              back-design="poker"
            />
          </div>
        </div>

        <div class="relative mt-3 flex items-center space-x-1.5">
          <span class="nt-plaque">{{ t('闲家') }}</span>
          <span v-if="playerHandPoints !== null" class="hand-score nt-emboss border border-solid rounded-[0.55rem] px-2.5 py-1 text-3.5 font-900 tabular-nums" :class="scoreClass(playerHandPoints)">{{ pointLabel(playerHandPoints) }}</span>
        </div>
      </section>

      <!-- 【补充说明】V2 不开牌判输、保证金归庄家、不退款，所以这条提醒必须常驻。 -->
      <div v-if="revealWarning" class="mt-3 border border-solid rounded-3 px-4 py-3 text-3.5" :class="shadowState?.blocked ? 'border-#f0b36a/50 bg-#3a2a12 text-#f0b36a' : 'border-#c69d4f/45 bg-#2a2418 text-#ffe9b0'">
        {{ t('开牌前请勿关闭页面不开牌判输') }}
        <span v-if="countdown" class="ml-1 font-700 tabular-nums">{{ countdown.text }}</span>
        <span v-if="shadowState?.blocked" class="mt-1 block">{{ t('游戏手续费不足，自动开牌已暂停') }}</span>
      </div>
      <div v-if="notDealtNote" class="mt-3 border border-#c69d4f/45 border-solid rounded-3 bg-#2a2418 px-4 py-3 text-3.5 text-#ffe9b0">{{ notDealtNote }}</div>
      <div v-if="handsVerdictText" class="mt-2 px-4 text-3" :class="handsVerdict === 'mismatch' ? 'text-#ef7b7b' : 'text-#8aa3af'">{{ handsVerdictText }}</div>

      <BetForm
        class="mt-3"
        variant="nineThirty"
        :account="account"
        :tokens="stakeTokens"
        :balances="tokenBalanceText"
        v-model:selected-token="selectedToken"
        v-model:amount="selectedBet"
        v-model:chip-counts="chipCounts"
        :amounts="betAmounts"
        :locked="formLocked"
        :start-disabled="createDisabled"
        :start-loading="actionLoading || paying"
        :start-label="startButtonLabel"
        wallet-title="钱包"
        token-title="下注代币"
        :show-token-hint="false"
        :show-start-button="!roundActions.length"
        :amount-summary="`${selectedBet} ${selectedTokenLabel}`"
        :amount-unit="selectedTokenLabel"
        @connect="onConnect()"
        @start="onCreate"
      >
        <!-- 【补充说明】庄家也要拿出同额保证金，所以上限由庄家资金决定；玩家实际付的是保证金。 -->
        <div v-if="houseLimitText" class="mt-2 text-3 text-#b9c8d8">{{ houseLimitText }}</div>
        <!-- 【补充说明】名单只挡开局：开牌与领取照常，所以这条只说明为什么不能开局。 -->
        <div v-if="!playerAllowed" class="mt-2 text-3 text-#f0b36a">{{ t('此账号暂时不能玩这款游戏') }}</div>
        <div v-if="account && !shadowState" class="mt-2 text-3 text-#f0b36a">{{ t('连接钱包后即可开始游戏') }}</div>
        <div v-if="roundActions.length || withdrawRows.length" class="mt-3 shrink-0">
          <div v-if="roundActions.length" class="grid -m-1 [&>*]:m-1" :class="roundActions.length > 1 ? 'grid-cols-2' : 'grid-cols-1'">
            <button
              v-for="action in roundActions"
              :key="action.key"
              class="min-h-11 text-3.5"
              :class="action.primary ? 'nt-bet-button' : 'nt-rail-button rounded-full px-5 py-3 font-800 text-#e7dcbe disabled:cursor-not-allowed disabled:opacity-50'"
              type="button"
              :disabled="actionLoading || paying"
              @click="onRoundAction(action.key)"
            >{{ actionLoading || paying ? t('处理中') : t(action.label) }}</button>
          </div>
          <div v-if="withdrawRows.length" class="mt-2 flex flex-col space-y-2">
            <button
              v-for="row in withdrawRows"
              :key="row.token"
              class="nt-rail-button min-h-11 border-#c69d4f/60 rounded-full px-5 py-3 text-3.5 font-800 text-#f2d58d disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
              :disabled="actionLoading || paying"
              @click="onWithdraw(row.token)"
            >{{ t('领取') }} {{ row.label }}</button>
          </div>
        </div>
        <p class="mb-0 mt-3 text-3 text-#c5d0dc">{{ t('每人保证金') }} {{ selectedDepositLabel }} · {{ t('结算净额为返还减保证金') }}</p>
      </BetForm>

      <section class="nt-panel mt-3 px-4 py-4" :aria-label="t('记录')">
        <div class="relative flex items-center justify-between">
          <h2 class="m-0 text-4.5 font-900">{{ t('记录') }}</h2>
          <span class="text-3 text-#9fb6c9">{{ t('共{count}局', { count: recentRounds.length }) }}</span>
        </div>
        <div v-if="recentRounds.length" class="relative mt-3">
          <!-- 【补充说明】汇总条：净额只在同一代币内相加，代币符号随净额一起显示，混币时不会算出一个假的总数。 -->
          <div class="flex items-center justify-between border border-solid border-#c69d4f/28 rounded-3 bg-#0a2039 px-3 py-2.5">
            <div class="min-w-0">
              <div class="text-3.5 font-800 tabular-nums text-#f0dfae">{{ t('{win}胜{lose}负', recentSummary) }}</div>
              <div class="mt-1.5 flex items-center space-x-1" aria-hidden="true">
                <span v-for="item in summaryDots" :key="`dot-${item.round}`" class="h-1.5 w-1.5 rounded-full" :class="item.dotClass" />
              </div>
            </div>
            <div class="shrink-0 pl-2 text-right">
              <div class="text-3 text-#9fb6c9">{{ t('净盈亏') }}</div>
              <div class="text-4.5 font-900 tabular-nums" :class="recentSummary.netClass">{{ recentSummary.net }}</div>
            </div>
          </div>

          <!-- 【补充说明】记录保留全部局数，超过面板高度后由 DScroller 内部滚动；行间距用 padding，margin 不计入虚拟列表测高。 -->
          <DScroller class="mt-2" :items="recentRounds" :min-item-size="42">
            <template #default="{ item }">
              <div class="pb-1.5">
                <div
                  class="flex items-center space-x-1.5 overflow-hidden border border-solid border-#c69d4f/14 rounded-2 bg-#07182b/70 py-2 pr-2.5 text-3"
                  :title="item.title"
                >
                  <span class="h-7 w-0.75 shrink-0 rounded-full" :class="item.barClass" aria-hidden="true" />
                  <strong class="min-w-9 shrink-0 tabular-nums text-#e7dcbe">#{{ item.round }}</strong>
                  <span class="min-w-0 flex-1 truncate tabular-nums text-#cfdcea">{{ item.matchup }}</span>
                  <span v-if="recentTokensMixed" class="shrink-0 text-#8ea3b8">{{ item.tokenLabel }}</span>
                  <span class="shrink-0 font-800 tabular-nums" :class="item.profitClass">{{ item.profit }}</span>
                  <span class="min-w-10 shrink-0 text-right text-#8ea3b8">{{ item.when }}</span>
                  <a
                    v-if="item.txUrl"
                    class="h-3.5 w-3.5 shrink-0 text-#c69d4f"
                    :href="item.txUrl"
                    :aria-label="t('查看交易')"
                    target="_blank"
                    rel="noopener noreferrer"
                  ><span class="i-mdi:open-in-new block h-3.5 w-3.5" aria-hidden="true" /></a>
                  <span v-else class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </div>
              </div>
            </template>
          </DScroller>
        </div>
        <div v-else class="relative mt-3 text-3.5 text-#9fb6c9">{{ t('暂无记录') }}</div>
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
import { restoreWalletAccount } from '@/web3/wallet';
import { preferredActiveRound } from '@/web3/roundRecovery';
import { getNineThirtyGameReader } from '@/web3/nineThirty/contract';
import { getRuntimeNativeSymbol } from '@/web3/runtimeConfig';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ethers } from 'ethers';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { show_popup } from '@/pop_components';
import { useSoundStore, useWeb3WalletStore } from '@/store';
import BetForm from '@/components/BetForm/index.vue';
import GameCard from '@/components/GameCard/index.vue';
import GameChip from '@/components/GameChip/index.vue';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import DScroller from '@/components/DScroller/index.vue';
import { loadPng } from '@/utils';
import type { NineThirtyHands, NineThirtyRoundResult, NineThirtyRoundStatus, NineThirtyToken, NineThirtyVaultRound, RpsStakeTokenConfig } from '@/type';
import {
  createNineThirtyReader, ensureNineThirtyShadowWallet, fetchNineThirtyHands, fetchNineThirtyHouseLimit,
  fetchNineThirtyPendingWithdrawal, fetchNineThirtyRoundResult,
  fetchNineThirtyRoundStatus, findNineThirtyCreateBlock, formatNineThirtyPoints, formatNineThirtyTokenAmount,
  getNineThirtyShadowWallet, getNineThirtyStakeTokens,
  getNineThirtyTokenBalanceWei, getNineThirtyVaultRound, loadNineThirtyVault,
  getNineThirtyExplorerUrl, markNineThirtyRoundFinished, nineThirtyGasPerRound, nineThirtyRevealSecondsLeft,
  nineThirtyRoundTaskKey, resolveNineThirtyErrorKey, resolveNineThirtyToken,
  setNineThirtyRoundCreateBlock, setNineThirtyRoundTxHash, verifyNineThirtyRound,
} from '@/web3/nineThirty';
import type { NineThirtyHouseLimit, NineThirtyVerdict } from '@/web3/nineThirty';
import { SignatureRefusedError, type ShadowWalletState } from '@/web3/shadowWallet';
import {
  connectNineThirtyWalletEvent, createNineThirtyRoundEvent,
  recoverNineThirtyPendingEvent, retryNineThirtyShadowSignatureEvent, revealNineThirtyRoundEvent,
  settleExpiredNineThirtyRoundEvent, withdrawNineThirtyPendingEvent,
} from '@/event/nineThirty';
import { createGameAudioController, GAME_AUDIO_UNLOCK_URL, GAME_AUDIO_URLS, loadMp3, loadWav } from '@/utils';

type RoundActionKey = 'revealWithMain' | 'expire';
const { t } = useI18n();
const router = useRouter();
const soundStore = useSoundStore();
const web3Store = useWeb3WalletStore();
const explorerUrl = getNineThirtyExplorerUrl();
const betAmounts = ['10', '50', '100', '200'];
/** 下注与输注的筹码音效；两者走 playEffect 的独立元素，不与结算音乐抢共享元素。 */
const CHIP_BET_AUDIO = loadMp3('pokerchips_bet');
const CHIP_LOSS_AUDIO = loadMp3('pokerchips_loss');
const stakeTokens = ref<RpsStakeTokenConfig[]>(getNineThirtyStakeTokens());
const selectedToken = ref(stakeTokens.value[0]?.address || '0x0000000000000000000000000000000000000000');
const selectedBet = ref('10');
const depositMultiplier = ref<number | null>(null);
/** 筹码盘组注结果（面额 -> 枚数）；开局默认一枚最小注，保证表单一进来就是可下注状态。 */
const chipCounts = ref<Record<string, number>>({ [betAmounts[0]!]: 1 });
const activeRoundId = ref('');
const roundStatus = ref<NineThirtyRoundStatus | null>(null);
const mineResult = ref<NineThirtyRoundResult | null>(null);
const playerResults = ref<Array<NineThirtyRoundResult | null>>([]);
const hands = ref<NineThirtyHands | null>(null);
const roundToken = ref<NineThirtyToken | null>(null);
const tokenBalanceText = ref<Record<string, string>>({});
/** 已解析的代币元数据（含 decimals / symbol）；记录面板算净额时要用，配置里只有 address 与 label。 */
const tokenInfos = ref<Record<string, NineThirtyToken>>({});
const withdrawRows = ref<Array<{ token: string; label: string }>>([]);
const actionLoading = ref(false);
const pendingUi = ref(false);
/** 标记下注代币授权已完成，等待创建对局交易确认。 */
const createAuthorizationComplete = ref(false);
/** 开局交易确认成功后，仅在暗牌阶段启用的摇牌反馈。 */
const dealingAnimation = ref(false);
/** 牌桌中央的注码：点击下注时按所选金额快照，恢复对局时由链上金额补齐。 */
const potStake = ref(0);
const potLabel = ref('');
/** 下注时玩家实际叠出的筹码；落到牌桌上的就是这一叠，而非按总额重新拆分的结果。 */
const potComposition = ref<number[]>([]);
/**
 * 结算后注码扫向赢家。视图恒把"我"放在下方闲家位、对手放在上方庄家位，
 * 因此 outcome 1（我方获胜）向下、outcome 2（对方获胜）向上；和局与退款无赢家，原地淡出。
 */
const potSweep = ref<'' | 'dealer' | 'player' | 'push'>('');
const refreshKey = ref(0);
const settledAudioRoundId = ref('');
/** 每局只庆祝一次：手动调用 pollRound 可能重入结算分支。 */
const celebratedRoundId = ref('');
const nowSec = ref(Math.floor(Date.now() / 1000));
const account = computed(() => web3Store.walletAddress);
/** 游戏钱包状态：没签章时为 null，`blocked` 表示游戏手续费不足、自动开牌暂停。 */
const shadowState = ref<ShadowWalletState | null>(null);
/** 玩家拒签过，下注区维持锁住并提供「确认签章」。 */
const signatureRefused = ref(false);
/** 开牌剩余秒数：`revealDeadline` 与开局区块 hash 过期两者较早者。 */
const revealSecondsLeft = ref<number | null>(null);
/** 当前代币的庄家资金与押注范围。 */
const houseLimit = ref<NineThirtyHouseLimit | null>(null);
/**
 * 【补充说明】`canPlay(account)`：这个账号现在能不能开局（v1.1.0 黑白名单）。
 * 使用说明：规则由合约算好，前端只看布尔值，不要自己组 `accessMode` / `accessListed`。
 *   读失败或还没连钱包时维持 true：合约仍会把关，不要因此把所有人挡住。
 *   只挡开局；开牌、逾时结算、领取暂存款都不看它（被停权的玩家仍要能把保证金领回）。
 */
const playerAllowed = ref(true);
/** 结算后发牌的验证结果。 */
const handsVerdict = ref<NineThirtyVerdict | ''>('');
let shadowUnsubscribe: (() => void) | undefined;
const paying = computed(() => web3Store.paying);
const isMuted = computed(() => soundStore.muted);
const selectedTokenLabel = computed(() => stakeTokens.value.find(item => item.address.toLowerCase() === selectedToken.value.toLowerCase())?.label || getRuntimeNativeSymbol());
const selectedDepositLabel = computed(() => {
  if (depositMultiplier.value === null) return '—';
  const decimals = tokenInfos.value[selectedToken.value.toLowerCase()]?.decimals ?? 18;
  try {
    const deposit = ethers.utils.parseUnits(selectedBet.value, decimals).mul(depositMultiplier.value);
    return `${ethers.utils.formatUnits(deposit, decimals)} ${selectedTokenLabel.value}`;
  } catch { return '—'; }
});
const isFinished = computed(() => roundStatus.value?.status === 3 || roundStatus.value?.status === 4);
/**
 * 等待期的剩余时间：status 1 看加入截止，status 2 看开牌截止。
 * 原本「逾时结算」按钮出现才是唯一的超时提示，玩家在等待时读不到任何进度；
 * 链上两个截止时间与每秒走动的 nowSec 都已在手，直接读成倒计时即可。
 */
const countdown = computed(() => {
  const status = roundStatus.value;
  if (!status || isFinished.value || status.status !== 2) return null;
  const label = '开牌剩余';
  // 开局那个区块的 hash 还没产生时先不倒数（还不能开牌）。
  const remain = revealSecondsLeft.value;
  if (remain === null) return { label, text: '--:--', urgent: false };
  if (remain <= 0) return { label, text: t('已逾时'), urgent: true };
  return {
    label,
    text: `${String(Math.floor(remain / 60)).padStart(2, '0')}:${String(remain % 60).padStart(2, '0')}`,
    // 最后 10 秒转红：这段时间内没人开牌就判庄家赢，不退款。
    urgent: remain <= 10,
  };
});
/**
 * 本局赔率倍数 = 盈利 / 本金，由链上 payout 推出，而不是按点数硬编码。
 * 加倍规则写在合约里（客户端只拿得到 payout），按实际到账判断才不会在规则调整后错配音效与特效。
 */
const winMultiple = computed(() => {
  const stakeWei = roundStatus.value?.amount;
  const payoutWei = mineResult.value?.payout;
  if (!stakeWei || !payoutWei) return 0;
  const stake = ethers.BigNumber.from(stakeWei);
  if (stake.isZero()) return 0;
  const profit = ethers.BigNumber.from(payoutWei).sub(depositWei.value);
  if (profit.lte(0)) return 0;
  // 先放大 100 倍再整除，保留两位小数的倍数精度。
  return profit.mul(100).div(stake).toNumber() / 100;
});
/**
 * 加倍档按玩法说明判定：九点半（19 个半点）是规则写明的最高牌型。
 * 不用 winMultiple 判定——实测合约在九点半时仍按普通彩池派付，
 * 按到账倍数判断会让这一档永远不触发。倍数只拿去显示，不参与判定。
 */
const isJackpotWin = computed(() => mineResult.value?.outcome === 1 && playerHandPoints.value === 19);
const potChips = computed(() => {
  // 堆不高就照玩家点出的筹码原样显示；过高则换成大额筹码，金额不变——与荷官收筹码的做法一致。
  const composed = potComposition.value;
  const chips = composed.length && composed.length <= MAX_FAN_CHIPS
    ? composed
    : potStake.value > 0 ? toChipStack(potStake.value) : [];
  // 向右摊开时只有最右那枚完整可见，故从小到大排列，让最大面额压在最右端。
  return [...chips].sort((a, b) => a - b);
});
const localRound = computed(() => account.value && activeRoundId.value ? getNineThirtyVaultRound(account.value, activeRoundId.value) : null);
const iRevealed = computed(() => mineResult.value?.choice === 1);
const createDisabled = computed(() => actionLoading.value || paying.value || pendingUi.value || !playerAllowed.value || Number(selectedBet.value) <= 0 || (!!activeRoundId.value && !isFinished.value));
const formLocked = computed(() => actionLoading.value || paying.value || pendingUi.value || (!!activeRoundId.value && !isFinished.value));
const startButtonLabel = computed(() => {
  if (!account.value) return t('连接钱包');
  if (signatureRefused.value) return t('确认签章');
  if (roundStatus.value?.status === 2 && !iRevealed.value) {
    return shadowState.value?.blocked ? t('游戏手续费不足') : t('自动开牌中');
  }
  if (activeRoundId.value && !isFinished.value) return t('对局进行中');
  // 组注模式下可以把筹码清到 0，此时按钮需要说明为什么不能开局。
  if (Number(selectedBet.value) <= 0) return t('请先选择下注筹码');
  // 游戏钱包余额不足一局时，同一次点击会先用主钱包补足游戏手续费。
  return isFinished.value ? t('再来一局') : t('立即开始游戏');
});
/** 与 .chip-swept 的 520ms 对齐并留一点余量：按钮要接替注码的位置，不能和收筹码动画叠在一起。 */
const CHIP_SWEEP_MS = 560;
const chipsSwept = ref(false);
let sweepTimer: number | null = null;
watch(potSweep, sweep => {
  if (sweepTimer != null) window.clearTimeout(sweepTimer);
  sweepTimer = null;
  if (!sweep) { chipsSwept.value = false; return; }
  sweepTimer = window.setTimeout(() => { sweepTimer = null; chipsSwept.value = true; }, CHIP_SWEEP_MS);
});
/** 牌桌上的再来一局：结算且注码已收走才出现；没有注码可收（如刷新后恢复的旧局）直接给。 */
const showReplayButton = computed(() => isFinished.value && !pendingUi.value && (!potChips.value.length || chipsSwept.value));
const currentIsCreator = computed(() => !!account.value && !!roundStatus.value && roundStatus.value.players[0]?.toLowerCase() === account.value.toLowerCase());
const playerHandPoints = computed(() => hands.value ? (currentIsCreator.value ? hands.value.creatorPoints : hands.value.joinerPoints) : null);
const dealerHandPoints = computed(() => hands.value ? (currentIsCreator.value ? hands.value.joinerPoints : hands.value.creatorPoints) : null);
const playerCards = computed(() => hands.value ? (currentIsCreator.value ? hands.value.creatorCards : hands.value.joinerCards) : [null, null]);
const dealerCards = computed(() => hands.value ? (currentIsCreator.value ? hands.value.joinerCards : hands.value.creatorCards) : [null, null]);
/** 庄家对应 joiner，闲家对应 creator；结果数组与链上 players 顺序一致。 */
const dealerRevealed = computed(() => playerResults.value[currentIsCreator.value ? 1 : 0]?.choice === 1);
const playerRevealed = computed(() => playerResults.value[currentIsCreator.value ? 0 : 1]?.choice === 1);
const revealStatusKey = computed(() => {
  if (revealSecondsLeft.value !== null && revealSecondsLeft.value <= 0) return '开牌已逾时判庄家赢';
  if (iRevealed.value) return '已开牌等待结算';
  if (shadowState.value?.blocked) return '游戏手续费不足，自动开牌已暂停';
  // 庄家的牌由开局区块的 hash 决定，要等它的下一个区块才算得出来。
  if (revealSecondsLeft.value === null) return '庄家已入局下一个区块开牌';
  if (!localRound.value || localRound.value.broken) return '本浏览器没有本局的seed';
  return '自动开牌中';
});

/**
 * 游戏钱包做不到自动开牌时，才需要把主钱包的退路显示出来。
 * 使用说明：健康的游戏钱包会在下一个区块就开牌，这时提供按钮只会让玩家多送一笔注定 revert 的交易。
 */
const shadowFallbackNeeded = computed(() => signatureRefused.value || !shadowState.value || shadowState.value.blocked);

/** 进行中的局：必须常驻提醒「不开牌判输、不退款」。 */
const revealWarning = computed(() => Boolean(activeRoundId.value) && roundStatus.value?.status === 2);

/** 逾时结算的局没有发牌，要说清楚而不是显示空牌。 */
const notDealtNote = computed(() => {
  if (!isFinished.value || hands.value) return '';
  return (roundStatus.value?.revealCount ?? 0) >= 2 ? '' : t('未在期限内开牌没有发牌');
});

/** 发牌的验证文案。 */
const handsVerdictText = computed(() => {
  if (!isFinished.value || !handsVerdict.value) return '';
  if (handsVerdict.value === 'ok') return t('发牌已验证');
  if (handsVerdict.value === 'mismatch') return t('发牌与区块hash不符');
  return '';
});

/** 庄家资金与押注范围文案；玩家实际付出的是保证金。 */
const houseLimitText = computed(() => {
  const limit = houseLimit.value;
  const token = tokenInfos.value[selectedToken.value.toLowerCase()];
  if (!limit || !token) return '';
  if (limit.maxStake.isZero()) return t('庄家资金不足暂时无法开局');
  const maxDeposit = limit.maxStake.mul(limit.multiplier);
  return `${t('庄家上限')} ${formatNineThirtyTokenAmount(limit.maxStake, token)}（${t('保证金')} ${formatNineThirtyTokenAmount(maxDeposit, token)}） · ${t('最低')} ${formatNineThirtyTokenAmount(limit.minStake, token)}`;
});
const resultTitle = computed(() => {
  if (mineResult.value?.outcome === 1) return t('我方获胜');
  if (mineResult.value?.outcome === 2) return t('庄家获胜');
  if (mineResult.value?.outcome === 3) return t('平局');
  if (mineResult.value?.outcome === 4) return t('已退款');
  return t('等待开牌');
});
/** 结算提示、记录与庆祝层共用链上净额，扣除实际保证金后再显示盈亏。 */
const resultProfit = computed(() => {
  const result = mineResult.value;
  const token = roundToken.value;
  if (!isFinished.value || !result?.outcome || !token) return '';
  const profit = ethers.BigNumber.from(result.payout).sub(depositWei.value);
  return `${profit.isZero() ? '' : profit.gt(0) ? '+' : '-'}${formatNineThirtyTokenAmount(profit.abs(), token)}`;
});
/**
 * 结算铭牌：胜负用深绿 / 深红实色，退款与待开牌用金棕。
 * 立体感由 nt-emboss 统一给出，这里不再写第二条 box-shadow——同一属性会互相覆盖。
 */
const resultChipClass = computed(() => mineResult.value?.outcome === 1
  ? 'border-#8fe3b5/55 bg-[linear-gradient(180deg,#14543a,#0a3324)] text-#9ff0c4'
  : mineResult.value?.outcome === 2
    ? 'border-#ef9b9b/50 bg-[linear-gradient(180deg,#5a1d1d,#361010)] text-#ffb3b3'
    : 'border-#c69d4f/60 bg-[linear-gradient(180deg,#6a5121,#3a2a12)] text-#ffe9b0');
const roundActions = computed(() => {
  const status = roundStatus.value;
  if (!status || !account.value || isFinished.value || status.status !== 2) {
    return [] as Array<{ key: RoundActionKey; label: string; primary: boolean }>;
  }
  const actions: Array<{ key: RoundActionKey; label: string; primary: boolean }> = [];
  const left = revealSecondsLeft.value;
  const local = localRound.value;
  // 平常由游戏钱包自动开牌，不该让玩家多按一次（也避免两边同时送，其中一笔白白 revert）。
  // 只有游戏钱包做不到时才给退路：没签章、还没建立，或游戏手续费不足已暂停。
  if (!shadowFallbackNeeded.value) return actions;
  if ((left === null || left > 0) && !iRevealed.value && local && !local.broken) {
    actions.push({ key: 'revealWithMain', label: '用主钱包开牌', primary: false });
  }
  // 逾时后任何人都能送结算，让结果早点出来（判庄家赢，不退款）。
  if (left !== null && left <= 0) actions.push({ key: 'expire', label: '用主钱包结算', primary: false });
  return actions;
});
/** 记录条目：本地 vault 里的全部局数，新局在前；display 行与汇总条共用，避免两处各读一遍 vault 后对不上。 */
const recentEntries = computed(() => {
  refreshKey.value;
  if (!account.value) return [] as Array<[string, NineThirtyVaultRound]>;
  return Object.entries(loadNineThirtyVault(account.value).rounds)
    .sort(([a], [b]) => Number(b) - Number(a));
});
/** 窗口里出现多种代币时，每行才补上代币符号——单一代币时那一列只是重复信息。 */
const recentTokensMixed = computed(() => new Set(recentEntries.value.map(([, item]) => item.token.toLowerCase())).size > 1);
const recentRounds = computed(() => recentEntries.value.map(([round, item]) => {
  const outcome = item.outcome ?? 0;
  const tone = !item.finished ? 'pending' : outcome === 1 ? 'win' : outcome === 2 ? 'lose' : 'neutral';
  const tokenLabel = stakeTokens.value.find(token => token.address.toLowerCase() === item.token.toLowerCase())?.label || `${item.token.slice(0, 5)}…`;
  const stake = item.amountDisplay || (item.amountWei ? `${item.amountWei} wei` : '—');
  return {
    // DScroller 以 id 作虚拟列表 key，局号本身已唯一。
    id: round,
    round,
    tone,
    tokenLabel,
    // 点数是本局真正的看点，链上手牌读到后就一直存在本地，之前只存不显示。
    matchup: item.playerPoints !== undefined && item.dealerPoints !== undefined
      ? t('点数对比', { mine: pointShort(item.playerPoints), theirs: pointShort(item.dealerPoints) })
      : '—',
    profit: !item.finished ? t('进行中') : outcome === 4 ? t('已退款') : item.profitDisplay?.split(/\s+/)[0] || '—',
    profitClass: tone === 'win' ? 'text-#70d6a3' : tone === 'lose' ? 'text-#ef7b7b' : 'text-#b9c8d8',
    barClass: RECORD_TONE_BAR[tone],
    dotClass: RECORD_TONE_DOT[tone],
    when: relativeTime(item.at),
    txUrl: explorerUrl && item.revealTxHash ? `${explorerUrl.replace(/\/$/, '')}/tx/${item.revealTxHash}` : '',
    // 密集行放不下本金与代币，挂到 title 上，长按/悬停仍能查到。
    title: `${t('下注金额')} ${stake}`,
  };
}));
/**
 * 汇总条的净额：只在同一代币内相加，取窗口里局数最多的那种代币并连符号一起显示。
 * 跨代币求和会算出一个没有意义的数，缺少 decimals（代币未解析）时宁可显示占位符。
 */
/** 汇总条上的战绩点：只取最近 10 局，记录放开上限后不让点阵铺满整行。 */
const summaryDots = computed(() => recentRounds.value.slice(0, 10));
const recentSummary = computed(() => {
  const entries = recentEntries.value;
  const win = entries.filter(([, item]) => item.finished && item.outcome === 1).length;
  const lose = entries.filter(([, item]) => item.finished && item.outcome === 2).length;
  const settled = entries.filter(([, item]) => item.finished && item.amountWei && item.payoutWei);
  const counts = new Map<string, number>();
  for (const [, item] of settled) {
    const key = item.token.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const dominant = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const token = dominant ? tokenInfos.value[dominant] : undefined;
  if (!dominant || !token) return { win, lose, net: '—', netClass: 'text-#b9c8d8' };
  const net = settled
    .filter(([, item]) => item.token.toLowerCase() === dominant)
    .reduce((total, [, item]) => total.add(ethers.BigNumber.from(item.payoutWei!)).sub(ethers.BigNumber.from(item.depositWei || item.amountWei!)), ethers.BigNumber.from(0));
  return {
    win,
    lose,
    net: `${net.isZero() ? '' : net.gt(0) ? '+' : '-'}${formatNineThirtyTokenAmount(net.abs(), token)}`,
    netClass: net.gt(0) ? 'text-#70d6a3' : net.isZero() ? 'text-#b9c8d8' : 'text-#ef7b7b',
  };
});

let pollTimer: number | null = null;
let clockTimer: number | null = null;
/** 限制开局摇牌动画时长，并在亮牌或卸载时提前清除。 */
let dealingTimer: number | null = null;
/** 等注码扫向赢家后再弹庆祝层，避免盖住收筹码的动画。 */
let celebrationTimer: number | null = null;
let polling = false;
let clockOffset = 0;
const depositWei = ref('0');
let previousRevealCount = 0;
/** 当前正读取明牌的局号，避免一秒轮询重复请求同一手牌。 */
let handsLoadingRoundId = '';

const gameAudio = createGameAudioController({
  getSettings: () => ({ backgroundMusic: soundStore.backgroundMusic, effects: soundStore.effects, muted: soundStore.muted, mode: soundStore.mode }),
  getComparison: () => mineResult.value?.outcome === 1 ? 1 : mineResult.value?.outcome === 2 ? -1 : 0,
  voiceAudio: (_mode, stage, comparison) => stage === 'dealing' ? loadWav('mode1_dealing_voice') : stage === 'reveal' ? loadWav('mode1_reveal_voice') : loadWav(comparison > 0 ? 'mode1_win_voice' : 'mode1_lose_voice'),
  outcomeAudio: () => mineResult.value?.outcome === 1
    ? isJackpotWin.value ? loadMp3('bull_bull_01') : loadMp3('win_01')
    : mineResult.value?.outcome === 2 ? loadMp3('failure_01') : undefined,
  speechLines: () => ({ dealing: t('发牌！'), reveal: t('亮牌，比牌！'), settlement: () => t('九点半！') }),
});

const RECORD_TONE_BAR: Record<string, string> = { win: 'bg-#70d6a3', lose: 'bg-#ef7b7b', neutral: 'bg-#e0bd72', pending: 'bg-#8ea3b8' };
const RECORD_TONE_DOT: Record<string, string> = { win: 'bg-#70d6a3', lose: 'bg-#ef7b7b', neutral: 'bg-#e0bd72', pending: 'bg-#8ea3b8/50' };
/** 记录行按分钟粒度显示“多久以前”，依赖 nowMinute 而不是 nowSec，避免整列每秒重算。 */
const nowMinute = computed(() => Math.floor(nowSec.value / 60));
function relativeTime(atSec: number) {
  const minutes = Math.max(0, nowMinute.value - Math.floor(atSec / 60));
  if (minutes < 1) return t('刚刚');
  if (minutes < 60) return t('{value}分前', { value: minutes });
  if (minutes < 1440) return t('{value}时前', { value: Math.floor(minutes / 60) });
  return t('{value}天前', { value: Math.floor(minutes / 1440) });
}
/** 点数铭牌：九点半（19 个半点）是规则写明的最高牌型，换成金铸底色，其余沿用座位牌的墨绿珐琅。 */
function scoreClass(halfPoints: number) {
  return halfPoints === 19
    ? 'border-#ffe9b0/80 bg-[linear-gradient(180deg,#8a6a2a,#4a3514)] text-#ffeab0'
    : 'border-#c69d4f/55 bg-[linear-gradient(180deg,#123b63,#0a2340)] text-#f0dfae';
}
/** 记录行的点数显示与牌桌统一：整数带“点”，半点写成“X点半”。 */
function pointShort(halfPoints: number) {
  return pointLabel(halfPoints);
}
function pointLabel(halfPoints: number) {
  if (halfPoints === 1) return t('半点');
  const points = halfPoints / 2;
  return Number.isInteger(points) ? `${points}${t('点')}` : t('半点数显示', { point: Math.floor(points) });
}
/** 余额只用于展示：精确到小数点后两位，按第三位四舍五入，不改变链上金额。 */
function formatBalanceAmount(amount: ethers.BigNumber, token: NineThirtyToken) {
  let formattedAmount: string;
  if (token.decimals < 2) {
    const scaledAmount = amount.mul(ethers.BigNumber.from(10).pow(2 - token.decimals));
    formattedAmount = ethers.utils.formatUnits(scaledAmount, 2);
  } else {
    const hundredths = ethers.BigNumber.from(10).pow(token.decimals - 2);
    const roundedAmount = amount.add(hundredths.div(2)).div(hundredths);
    formattedAmount = ethers.utils.formatUnits(roundedAmount, 2);
  }
  // Unary + removes insignificant trailing zeros from this display-only amount.
  return `${+formattedAmount} ${token.symbol}`;
}

const CHIP_DENOMINATIONS = [5000, 1000, 500, 100, 50, 10, 5, 1];
/** 超过这个枚数就换大额筹码；取 14 与 colour up 的最差枚数一致，两条路径宽度上限相同。 */
const MAX_FAN_CHIPS = 14;
/** 筹码向右摊开：单枚 32px（h-8），每多一枚向右露出 8px；最宽 14 枚 = 136px，窄屏牌桌仍放得下。 */
const CHIP_FAN_SIZE = 32;
const CHIP_FAN_OFFSET = 8;
/**
 * 把注额换成大额筹码（真实牌桌的 colour up），返回从大到小的筹码列表。
 * 不设枚数上限——截断会让牌桌画出另一个数（990 曾被截成 900）；
 * 可组出的 721 种注额里最多需要 14 枚（4990），筹码堆高度可控。
 * 以分为单位计算，避免浮点金额累加出误差。
 */
function toChipStack(amount: number) {
  const chips: number[] = [];
  let cents = Math.round(amount * 100);
  for (const denomination of CHIP_DENOMINATIONS) {
    const unit = denomination * 100;
    const count = Math.floor(cents / unit);
    if (!count) continue;
    chips.push(...Array.from({ length: count }, () => denomination));
    cents -= count * unit;
  }
  return chips;
}

function rankLabel(code: number) { return ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'][code % 13] || ''; }
function suitLabel(code: number) { return ['♠︎', '♥︎', '♦︎', '♣︎'][Math.floor(code / 13)] || ''; }
/** 链上牌码按 ♠♥♦♣ 分组，GameCard 的花色索引为 ♦♣♥♠，需按位重映射后复用通用牌面。 */
const GAME_CARD_SUITS = [3, 2, 0, 1];
function toGameCard(code: number) {
  return { label: `${rankLabel(code)}${suitLabel(code)}`, rank: (code % 13) + 1, suit: GAME_CARD_SUITS[Math.floor(code / 13)]! };
}

function showNotice(message: string) {
  void show_popup('toastNotice', { props: { message }, ui: { mode: 'bottom', overlay: { closeOnClick: false, class: 'pointer-events-none bg-transparent' }, header: { visible: false }, closeButton: { visible: false }, panel: { class: 'mb-8 w-auto max-w-[calc(100%-2rem)] rounded-full bg-#111827' } } });
}
function openRules() { void show_popup('gameIntroduction', { props: { gameKey: 'nineThirty' }, ui: { header: { title: t('玩法介绍') } } }); }
/** 设置弹窗：游戏钱包的余额、补足、转回与备份。 */
function openSettings() { void show_popup('nineThirtySettings', { ui: { header: { title: t('游戏钱包') } } }); }

/** 盈利庆祝层：延后到注码扫向闲家之后再出现，让两段动画依次读到。 */
function celebrateWin(amount: string, jackpot: boolean, multiple: number) {
  if (celebrationTimer != null) window.clearTimeout(celebrationTimer);
  celebrationTimer = window.setTimeout(() => {
    celebrationTimer = null;
    void show_popup('winCelebration', {
      props: { amount, jackpot, multiple },
      ui: {
        mode: 'center',
        // 不传 overlay.class：PopupBox 只要在 class 里看到 transparent 就会把遮罩清成全透明。
        overlay: { closeOnClick: false },
        header: { visible: false },
        closeButton: { visible: false },
        panel: { class: '!max-w-none !overflow-visible !bg-transparent !shadow-none' },
        content: { class: '!overflow-visible' },
      },
      // 玩家主动关闭（code 2）才掐掉音效：加倍局的祝贺音长达 67s，不该盖到下一局；
      // 自动收起（code 1）则让 win_01 自然播完，它比弹层存在的时间还长。
      callback: code => { if (code === 2) gameAudio.stopTransientAudio(); },
    });
  }, 720);
}
function toggleMute() { soundStore.set_item('muted', !soundStore.muted); gameAudio.syncSettings(); }
function prepareAudio() { gameAudio.stopTransientAudio(); gameAudio.ensureAudio(); void gameAudio.unlockAudio([GAME_AUDIO_UNLOCK_URL]); }

/** 清空牌桌上的上局展示，并取消其轮询，供开始/再来一局共用。 */
function clearRoundDisplay() {
  clearPoll();
  handsLoadingRoundId = '';
  if (dealingTimer != null) window.clearTimeout(dealingTimer);
  dealingTimer = null;
  dealingAnimation.value = false;
  activeRoundId.value = '';
  roundStatus.value = null;
  mineResult.value = null;
  playerResults.value = [];
  hands.value = null;
  roundToken.value = null;
  createAuthorizationComplete.value = false;
  potStake.value = 0;
  potLabel.value = '';
  potComposition.value = [];
  potSweep.value = '';
}

/** 授权成功后启动暗牌动画与开局音效，避免点击时提前播声。 */
function onAuthorizationSuccess() {
  createAuthorizationComplete.value = true;
}

/** 开局交易确认成功后启动暗牌动画与发牌音效。 */
function onCreateTransactionSuccess() {
  gameAudio.stopTransientAudio();
  gameAudio.playStageSound('dealing');
  dealingAnimation.value = true;
  if (dealingTimer != null) window.clearTimeout(dealingTimer);
  dealingTimer = window.setTimeout(() => {
    dealingAnimation.value = false;
    dealingTimer = null;
  }, 2200);
}

async function onConnect(silent = false) {
  try {
    if (!silent) actionLoading.value = true;
    if (silent) {
      if (!await restoreWalletAccount()) return;
      // 静默恢复不主动要求签章；已经签过的会直接从 IndexedDB 读回来。
      await attachShadowWallet(true);
    } else {
      await connectNineThirtyWalletEvent();
      await attachShadowWallet(false);
    }
    const game = await getNineThirtyGameReader();
    stakeTokens.value = await Promise.all(stakeTokens.value.map(async token => ({ ...token, disabled: !await game.isTokenAllowed(token.address) })));
    await recoverNineThirtyPendingEvent();
    refreshKey.value += 1;
    await refreshTokenBalances();
    if (!activeRoundId.value && account.value) {
      const id = await preferredActiveRound(await getNineThirtyGameReader(), account.value, loadNineThirtyVault(account.value).rounds);
      if (id) openRound(id);
    }
    void refreshWithdraw();
    void refreshPlayerAccess();
    await refreshHouseLimit();
    if (!silent) showNotice(t('钱包已连接'));
  } catch (error) { if (!silent) showNotice(t(resolveNineThirtyErrorKey(error))); }
  finally { if (!silent) actionLoading.value = false; }
}

async function refreshTokenBalances() {
  if (!account.value) { tokenBalanceText.value = {}; return; }
  const owner = account.value;
  const entries = await Promise.all(stakeTokens.value.map(async (item) => {
    const key = item.address.toLowerCase();
    try {
      const token = await resolveNineThirtyToken(item.address);
      tokenInfos.value = { ...tokenInfos.value, [key]: token };
      const amount = await getNineThirtyTokenBalanceWei(token, owner);
      return [key, `${t('余额')} ${formatBalanceAmount(amount, token)}`] as const;
    } catch { return [key, t('余额查询失败')] as const; }
  }));
  tokenBalanceText.value = Object.fromEntries(entries);
}

async function refreshDepositMultiplier() {
  try { depositMultiplier.value = await (await getNineThirtyGameReader()).MAX_MULTIPLIER(); }
  catch { depositMultiplier.value = null; }
}

async function onCreate() {
  if (!account.value) return onConnect();
  if (signatureRefused.value || !getNineThirtyShadowWallet()) return onSignShadow();
  clearRoundDisplay();
  gameAudio.stopTransientAudio();
  gameAudio.ensureAudio();
  pendingUi.value = true;
  createAuthorizationComplete.value = false;
  // 注码先落桌再走钱包流程，让点击立刻有反馈；授权失败时在 catch 中撤回。
  potStake.value = Number(selectedBet.value) || 0;
  potLabel.value = `${selectedBet.value} ${selectedTokenLabel.value}`;
  potComposition.value = betAmounts
    .flatMap(denomination => Array.from({ length: chipCounts.value[denomination] ?? 0 }, () => Number(denomination)));
  gameAudio.playEffect(CHIP_BET_AUDIO, 0.85);
  // 输注声由轮询触发，必须在本次点击手势内先解锁，否则移动端会拦截。
  gameAudio.primeEffect(CHIP_LOSS_AUDIO);
  try {
    actionLoading.value = true;
    const id = await createNineThirtyRoundEvent({ tokenAddress: selectedToken.value, amountHuman: selectedBet.value, onAuthorizationSuccess, onTransactionSuccess: onCreateTransactionSuccess });
    pendingUi.value = false; refreshKey.value += 1; openRound(id);
    showNotice(t('第{round}局已开', { round: id }));
  } catch (error) {
    pendingUi.value = false;
    potStake.value = 0;
    potLabel.value = '';
    potComposition.value = [];
    showNotice(t(resolveNineThirtyErrorKey(error)));
  }
  finally {
    actionLoading.value = false;
    void refreshTokenBalances();
    // 名单可能在钱包确认期间被改动，开局失败后重读一次，按钮状态才跟得上。
    void refreshPlayerAccess();
    if (depositMultiplier.value === null) void refreshDepositMultiplier();
  }
}

function clearPoll() { if (pollTimer != null) window.clearInterval(pollTimer); pollTimer = null; }
function openRound(id: string) {
  activeRoundId.value = String(id); roundStatus.value = null; mineResult.value = null; hands.value = null; playerResults.value = [];
  revealSecondsLeft.value = null;
  handsVerdict.value = '';
  celebratedRoundId.value = '';
  handsLoadingRoundId = '';
  previousRevealCount = 0; settledAudioRoundId.value = ''; clearPoll(); void pollRound(); pollTimer = window.setInterval(() => void pollRound(), 1000);
}

async function pollRound() {
  const id = activeRoundId.value; const me = account.value;
  if (!id || !me || polling) return;
  polling = true;
  try {
    const provider = await createNineThirtyReader();
    const [status, block, deposit] = await Promise.all([fetchNineThirtyRoundStatus(id, provider), provider.getBlock('latest'), (await getNineThirtyGameReader(provider)).getRoundDeposit(id)]);
    clockOffset = Math.max(0, block.timestamp - Math.floor(Date.now() / 1000));
    nowSec.value = Math.floor(Date.now() / 1000) + clockOffset;
    depositWei.value = deposit.toString();
    if (activeRoundId.value !== id) return;
    roundStatus.value = status;
    const local = getNineThirtyVaultRound(me, id);
    const isParticipant = status.players.some(player => player.toLowerCase() === me.toLowerCase());
    if (status.revealCount >= 2 && (status.status === 2 || status.status === 3)) {
      if (status.revealCount > previousRevealCount) gameAudio.playStageSound('reveal');
      previousRevealCount = status.revealCount;
      if (handsLoadingRoundId !== id && !hands.value) {
        handsLoadingRoundId = id;
        void fetchNineThirtyHands(id, provider).then((revealedHands) => {
          if (activeRoundId.value !== id) return;
          hands.value = revealedHands;
          dealingAnimation.value = false;
          if (dealingTimer != null) window.clearTimeout(dealingTimer);
          dealingTimer = null;
          if ((status.status === 3 || status.status === 4) && local?.finished) {
            markNineThirtyRoundFinished(me, id, local.outcome ?? 0, {
              dealerPoints: currentIsCreator.value ? revealedHands.joinerPoints : revealedHands.creatorPoints,
              playerPoints: currentIsCreator.value ? revealedHands.creatorPoints : revealedHands.joinerPoints,
            });
            refreshKey.value += 1;
          }
        }).catch(() => {
          // The next poll retries the hand read without holding up other round state.
        }).finally(() => {
          if (handsLoadingRoundId === id) handsLoadingRoundId = '';
        });
      }
    } else { hands.value = null; }
    const [token, result, results] = await Promise.all([
      resolveNineThirtyToken(status.token, provider),
      fetchNineThirtyRoundResult(id, me, provider),
      Promise.all(status.players.map(address => fetchNineThirtyRoundResult(id, address, provider).catch(() => null))),
    ]);
    if (activeRoundId.value !== id) return;
    roundToken.value = token;
    // 对局代币可能不在下注配置里（恢复旧局），一并缓存，记录面板才算得出净额。
    tokenInfos.value = { ...tokenInfos.value, [status.token.toLowerCase()]: token };
    // 刷新页面后恢复的对局没有本地快照，用链上金额补出牌桌中央的注码。
    if (!potStake.value) {
      potStake.value = Number(ethers.utils.formatUnits(status.amount, token.decimals)) || 0;
      potLabel.value = formatNineThirtyTokenAmount(status.amount, token);
    }
    mineResult.value = result;
    playerResults.value = results;

    if (status.status === 2) {
      // 开局区块号是开牌的前提（要等下一个区块），vault 没记就从日志补回来。
      let createBlock = local?.createBlock ?? null;
      if (createBlock == null) {
        createBlock = await findNineThirtyCreateBlock(id, provider);
        if (createBlock != null && local) setNineThirtyRoundCreateBlock(me, id, createBlock);
      }
      revealSecondsLeft.value = createBlock == null
        ? null
        : await nineThirtyRevealSecondsLeft({ revealDeadline: status.revealDeadline, createBlock, provider });
      if (activeRoundId.value !== id) return;
      // 交给游戏钱包自动开牌；enqueue 依 key 幂等，每轮重排不会重复送交易。
      const shadow = getNineThirtyShadowWallet();
      if (shadow && isParticipant) {
        shadow.enqueue({ key: nineThirtyRoundTaskKey(id), kind: 'round', args: { id } });
        void shadow.pump();
      }
    } else {
      revealSecondsLeft.value = null;
    }
    if (status.status === 3 || status.status === 4) {
      clearPoll();
      if (settledAudioRoundId.value !== id) {
        settledAudioRoundId.value = id;
        if (mineResult.value?.outcome === 1 && playerHandPoints.value === null) {
          try {
            hands.value = await fetchNineThirtyHands(id, provider);
          } catch {
            // 结果音效仍继续播放；手牌读取失败时按普通获胜音效处理。
          }
        }
        if (activeRoundId.value === id) {
          gameAudio.playStageSound('settlement');
          // 注码被庄家收走时补一记筹码声，与下方 potSweep 的上扫动画同时开始。
          if (mineResult.value?.outcome === 2) gameAudio.playEffect(CHIP_LOSS_AUDIO, 0.8);
        }
      }
      potSweep.value = mineResult.value?.outcome === 1 ? 'player'
        : mineResult.value?.outcome === 2 ? 'dealer' : 'push';
      const local = getNineThirtyVaultRound(me, id);
      const amount = ethers.BigNumber.from(status.amount);
      const payout = ethers.BigNumber.from(mineResult.value?.payout ?? 0);
      const profit = payout.sub(depositWei.value);
      const token = roundToken.value;
      const display = resultProfit.value || payout.toString();
      if (token && mineResult.value?.outcome === 1 && profit.gt(0) && celebratedRoundId.value !== id) {
        celebratedRoundId.value = id;
        celebrateWin(display, isJackpotWin.value, winMultiple.value);
      }
      markNineThirtyRoundFinished(me, id, mineResult.value?.outcome, {
        amountWei: status.amount,
        depositWei: depositWei.value,
        amountDisplay: token ? formatNineThirtyTokenAmount(status.amount, token) : undefined,
        payoutWei: payout.toString(),
        profitDisplay: display,
        dealerPoints: hands.value ? (currentIsCreator.value ? hands.value.joinerPoints : hands.value.creatorPoints) : undefined,
        playerPoints: hands.value ? (currentIsCreator.value ? hands.value.creatorPoints : hands.value.joinerPoints) : undefined,
      });
      refreshKey.value += 1; void refreshWithdraw(); void refreshTokenBalances();
      const seed = local?.seed;
      if (seed) {
        void verifyNineThirtyRound({ roundId: id, seed, createBlock: local?.createBlock })
          .then(verdict => { if (activeRoundId.value === id) handsVerdict.value = verdict; })
          .catch(() => { /* 验证失败不影响结果显示 */ });
      }
    }
  } catch (error) { showNotice(t(resolveNineThirtyErrorKey(error))); }
  finally { polling = false; }
}

async function onRoundAction(key: RoundActionKey) {
  const id = activeRoundId.value;
  const me = account.value;
  if (!id || !me) return;
  try {
    prepareAudio(); actionLoading.value = true;
    if (key === 'revealWithMain') {
      const local = getNineThirtyVaultRound(me, id);
      if (!local) throw new Error('本浏览器没有本局的seed');
      await revealNineThirtyRoundEvent(id, local.seed);
    } else {
      await settleExpiredNineThirtyRoundEvent(id);
    }
    await pollRound();
  } catch (error) { showNotice(t(resolveNineThirtyErrorKey(error))); }
  finally { actionLoading.value = false; }
}

/**
 * 【补充说明】开启游戏钱包并订阅状态。
 * 使用说明：拒签时不存任何私钥，下注区维持锁住，由「确认签章」重试。
 */
async function attachShadowWallet(silent: boolean): Promise<void> {
  if (!account.value) return;
  try {
    const shadow = await ensureNineThirtyShadowWallet(account.value);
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
    if (!silent) showNotice(t(resolveNineThirtyErrorKey(error)));
  }
}

/** 玩家拒签后重新请求签章。 */
async function onSignShadow(): Promise<void> {
  try {
    actionLoading.value = true;
    await retryNineThirtyShadowSignatureEvent();
    await attachShadowWallet(false);
  } catch (error) { showNotice(t(resolveNineThirtyErrorKey(error))); }
  finally { actionLoading.value = false; }
}

/**
 * 【补充说明】读 `canPlay(account)`（连上钱包、切换账号、刷新状态时）。
 * 使用说明：读失败当作可玩，合约仍会把关；未连钱包不用读。
 */
async function refreshPlayerAccess(): Promise<void> {
  const owner = account.value;
  if (!owner) { playerAllowed.value = true; return; }
  try {
    playerAllowed.value = Boolean(await (await getNineThirtyGameReader()).canPlay(owner));
  } catch {
    playerAllowed.value = true;
  }
}

/** 读当前代币的庄家资金与押注范围（开局前、切换代币时）。 */
async function refreshHouseLimit(): Promise<void> {
  const address = selectedToken.value;
  if (!address) { houseLimit.value = null; return; }
  try {
    const [token, limit] = await Promise.all([resolveNineThirtyToken(address), fetchNineThirtyHouseLimit(address)]);
    if (selectedToken.value !== address) return;
    tokenInfos.value = { ...tokenInfos.value, [address.toLowerCase()]: token };
    houseLimit.value = limit;
    depositMultiplier.value = limit.multiplier;
  } catch { houseLimit.value = null; }
}

async function refreshWithdraw() {
  if (!account.value) { withdrawRows.value = []; return; }
  // 暂存款只存在链上，与本机 vault 无关：清掉浏览器资料、换浏览器的玩家也要领得到。
  const vault = loadNineThirtyVault(account.value);
  const tokens = [...new Set([
    ...stakeTokens.value.map(item => item.address),
    ...Object.values(vault.rounds).map(round => round.token),
  ].filter(Boolean))];
  const rows: Array<{ token: string; label: string }> = [];
  for (const address of tokens) {
    try {
      const balance = await fetchNineThirtyPendingWithdrawal(address, account.value);
      if (balance.gt(0)) rows.push({ token: address, label: formatNineThirtyTokenAmount(balance, await resolveNineThirtyToken(address)) });
    } catch { /* keep other available withdrawals */ }
  }
  withdrawRows.value = rows;
}

async function onWithdraw(token: string) {
  try { actionLoading.value = true; await withdrawNineThirtyPendingEvent(token); showNotice(t('领取成功')); await refreshWithdraw(); await refreshTokenBalances(); }
  catch (error) { showNotice(t(resolveNineThirtyErrorKey(error))); }
  finally { actionLoading.value = false; }
}

watch(selectedToken, () => void refreshHouseLimit());
watch(account, () => void refreshPlayerAccess());

/**
 * 【补充说明】有未开牌的局时关页要确认。
 * 使用说明：游戏钱包只在页面开着时运作；期限内没人开牌就判输、保证金归庄家，V2 不退款。
 */
function onBeforeUnload(event: BeforeUnloadEvent) {
  if (!revealWarning.value) return;
  event.preventDefault();
  event.returnValue = '';
}

onMounted(() => {
  gameAudio.preloadAudio(GAME_AUDIO_URLS);
  void refreshDepositMultiplier();
  clockTimer = window.setInterval(() => {
    nowSec.value = Math.floor(Date.now() / 1000) + clockOffset;
    // 倒数就地递减，不必每秒多打一次 RPC；下一轮轮询会重新校准。
    if (revealSecondsLeft.value !== null && revealSecondsLeft.value > 0) revealSecondsLeft.value -= 1;
  }, 1000);
  // Nine Thirty should reconnect on entry. Previously authorized wallets return
  // immediately; wallets that need permission show their normal connect prompt.
  void onConnect(true);
  window.addEventListener('beforeunload', onBeforeUnload);
});
onBeforeUnmount(() => { clearPoll(); shadowUnsubscribe?.(); window.removeEventListener('beforeunload', onBeforeUnload); if (clockTimer != null) window.clearInterval(clockTimer); if (dealingTimer != null) window.clearTimeout(dealingTimer); if (celebrationTimer != null) window.clearTimeout(celebrationTimer); if (sweepTimer != null) window.clearTimeout(sweepTimer); gameAudio.stopAudio(); });
</script>

<style scoped>
/* 明牌翻转与暗牌摇晃只保留关键帧；布局、颜色和控件外观由 UnoCSS 与原型素材表达。 */
.card-revealing { animation: nine-thirty-card-reveal 220ms ease-out; }
.card-dealing { animation: nine-thirty-card-shake 180ms ease-in-out infinite alternate; }
/* 牌面摇晃需要 transform 关键帧，Uno utility 无法表达持续往返动画。 */
@keyframes nine-thirty-card-shake { from { transform: rotate(-3deg) translateX(-2px); } to { transform: rotate(3deg) translateX(2px); } }
/* 注码从桌沿外抛入中央，带轻微旋转落定；延迟由内联 animation-delay 逐枚错开。 */
.chip-tossed { animation: nine-thirty-chip-toss 420ms cubic-bezier(.2,.75,.3,1) backwards; }
@keyframes nine-thirty-chip-toss {
  from { opacity: 0; transform: translateY(72px) scale(.68) rotate(-26deg); }
  to { opacity: 1; transform: translateY(0) scale(1) rotate(0); }
}
/* 点数在手牌数据到达时才出现，用短淡入跟上翻牌动作。 */
.hand-score { animation: nine-thirty-score-in 260ms ease-out both; }
@keyframes nine-thirty-score-in {
  from { opacity: 0; transform: scale(.78); }
  to { opacity: 1; transform: scale(1); }
}
/* 结算后注码扫向赢家一侧并被收走；位移量由 --nt-chip-sweep-y 决定，关键帧只需一份。 */
.chip-swept { animation: nine-thirty-chip-sweep 520ms cubic-bezier(.38,0,.68,.42) forwards; }
.chip-swept--dealer { --nt-chip-sweep-y: -82px; }
.chip-swept--player { --nt-chip-sweep-y: 82px; }
.chip-swept--push { --nt-chip-sweep-y: 0; }
@keyframes nine-thirty-chip-sweep {
  from { opacity: 1; transform: translateY(0) scale(1); }
  to { opacity: 0; transform: translateY(var(--nt-chip-sweep-y, 0)) scale(.82); }
}
/* 明牌在手牌数据到达时以短翻牌显现。 */
@keyframes nine-thirty-card-reveal { from { opacity: .55; transform: perspective(500px) rotateY(80deg); } to { opacity: 1; transform: perspective(500px) rotateY(0); } }
@media (prefers-reduced-motion: reduce) {
  /* 暗牌摇晃是无限循环动画，减弱动效时必须停掉；其余动画只是入场，去掉后元素停在终态。 */
  .card-revealing, .card-dealing, .chip-tossed, .hand-score { animation: none; }
  /* 牌桌与下注面板上的状态过渡一并停掉，减弱动效时不该还有东西在渐变。 */
  :deep(.transition-all), :deep(.transition-opacity) { transition: none; }
  /* 注码扫向赢家是“筹码被收走”的唯一表达，去掉动画后需要直接隐藏，避免结算后桌面上还留着一叠筹码。 */
  .chip-swept { animation: none; opacity: 0; }
}
</style>
