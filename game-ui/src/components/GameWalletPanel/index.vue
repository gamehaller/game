<template>
  <!-- 【补充说明】界面一律称「游戏钱包」「游戏手续费」，不要出现「影子钱包」。 -->
  <div class="space-y-3" role="group" :aria-label="t('游戏钱包')">
    <template v-if="state">
      <!-- 状态卡：地址、余额、能不能在别的装置还原。 -->
      <div class="border border-#8da8c7/25 border-solid rounded-3 bg-#07182b/85 px-4 py-3">
        <div class="flex items-center justify-between gap-3">
          <span class="shrink-0 text-3 text-#b9c8d8">{{ t('钱包地址') }}</span>
          <WalletAddress class="font-mono text-3.5 text-#f8f0de" :address="state.address" />
        </div>
        <div class="mt-2 flex items-center justify-between gap-3">
          <span class="text-3 text-#b9c8d8">{{ t('游戏手续费余额') }}</span>
          <strong class="text-4 font-800 tabular-nums text-#f5e6bc">{{ balanceText }}</strong>
        </div>
        <!--
          【补充说明】恢复方式暂时不显示，保留实作等后续再接（与「更多」里的备份一起）。
          使用说明：这一行是玩家唯一能看出自己是「可在其他装置恢复」还是「仅限此装置」的地方；
            后者的随机私钥没有备份就拿不回来，开放备份功能时记得一起放出来。
        -->
        <div v-if="SHOW_RECOVERY" class="mt-2 flex items-center justify-between gap-3">
          <span class="text-3 text-#b9c8d8">{{ t('恢复方式') }}</span>
          <span class="text-3.5" :class="state.recoverable ? 'text-#7fd6a2' : 'text-#f0b36a'">
            {{ state.recoverable ? t('可在其他装置恢复') : t('仅限此装置') }}
          </span>
        </div>
      </div>

      <div v-if="state.blocked" class="border border-#f0b36a/50 border-solid rounded-3 bg-#3a2a12 px-4 py-3 text-3 text-#f0b36a">
        {{ t('游戏手续费不足，下次下注会自动补足') }}
      </div>

      <!-- 【补充说明】余额是真的原生币；玩家不玩了要能直接拿回来，所以放在外层。 -->
      <button
        class="w-full border border-#c69d4f/45 border-solid rounded-3 bg-[linear-gradient(180deg,#133253,#0a2039)] px-4 py-3 text-3.5 font-700 text-#f2d58d disabled:cursor-not-allowed disabled:opacity-45"
        type="button"
        :disabled="busy"
        @click="onSweep"
      >{{ t('提取') }}</button>

      <!--
        【补充说明】备份（导出 / 导入）暂时不开放，保留实作等后续再接。
        使用说明：一般主钱包（EOA）的游戏钱包可以用同一段签章重新推导回来，所以先不开放影响不大；
          但「仅限此装置」的随机私钥没有备份就拿不回来，开放前要留意这一点。
      -->
      <details v-if="SHOW_BACKUP" class="border border-#8da8c7/25 border-solid rounded-3 bg-#07182b/85 px-4 py-3">
        <summary class="cursor-pointer text-3 text-#b9c8d8">{{ t('更多') }}</summary>
        <div class="space-y-2 pt-3">
          <div class="flex gap-2">
            <button
              v-for="action in backupActions"
              :key="action.mode"
              class="flex-1 border border-solid rounded-3 px-3 py-2.5 text-3.5 font-700 disabled:cursor-not-allowed disabled:opacity-45"
              :class="mode === action.mode ? 'border-#e0bd72 bg-#49391d/75 text-#f2d58d' : 'border-#8da8c7/25 bg-#0a2039 text-#f8f0de'"
              type="button"
              :disabled="busy"
              :aria-pressed="mode === action.mode"
              @click="mode = mode === action.mode ? '' : action.mode"
            >{{ t(action.label) }}</button>
          </div>

          <!-- 密码只在选了导出 / 导入之后才出现，避免玩家不知道这是做什么用的。 -->
          <template v-if="mode">
            <textarea
              v-if="mode === 'import'"
              v-model="importText"
              class="h-20 w-full border border-#8da8c7/25 border-solid rounded-3 bg-#0d2237 px-3 py-2 font-mono text-3 text-white outline-none"
              spellcheck="false"
              :placeholder="t('粘贴备份JSON或私钥')"
            />
            <input
              v-model="password"
              class="w-full border border-#8da8c7/25 border-solid rounded-3 bg-#0d2237 px-3 py-2 text-3.5 text-white outline-none"
              type="password"
              autocomplete="new-password"
              :placeholder="t('备份密码')"
            />
            <p class="m-0 text-2.5 leading-4 text-#b9c8d8">{{ t('备份密码至少8个字') }}</p>
            <button
              class="niu-button w-full"
              type="button"
              :disabled="busy || (mode === 'import' && !importText.trim())"
              @click="mode === 'export' ? onExport() : onImport()"
            >{{ t(mode === 'export' ? '确认导出' : '确认导入') }}</button>
          </template>
        </div>
      </details>

      <p class="m-0 text-2.5 leading-4 text-#b9c8d8">{{ t('游戏手续费会在下注时自动补足') }}</p>
    </template>

    <template v-else>
      <p class="m-0 text-3.5 text-#b9c8d8">{{ t('连接钱包后即可开始游戏') }}</p>
      <button v-if="canSign" class="niu-button w-full" type="button" :disabled="busy" @click="onSign">{{ t('确认签章') }}</button>
    </template>

    <p v-if="message" class="m-0 text-3" :class="failed ? 'text-#f08a8a' : 'text-#7fd6a2'">{{ message }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ethers } from 'ethers';
import WalletAddress from '@/components/WalletAddress/index.vue';
import type { ShadowBudget, ShadowWallet, ShadowWalletState } from '@/web3/shadowWallet';

const props = defineProps<{
  /** 已开启的游戏钱包；还没签章时为 null。 */
  shadow: ShadowWallet | null;
  /** 一局的 gas 用量，只用来显示余额够玩几局。 */
  gasPerRound: number;
  /** 原生币符号。 */
  symbol: string;
  /** 还没建立游戏钱包时，是否能请玩家重新签章。 */
  canSign?: boolean;
}>();
const emit = defineEmits<{ sign: []; changed: [] }>();

const { t, te } = useI18n();
/** 【补充说明】用途：把游戏钱包操作失败文案翻成当前语言；使用场景：提取、导出、导入失败；使用说明：命中 i18n key 才翻译，库抛出的原文保持原样。 */
function walletErrorText(error: unknown): string {
  const raw = (error as Error)?.message?.slice(0, 120) || '';
  if (!raw) return t('操作失败请重试');
  return te(raw) ? t(raw) : raw;
}
const backupActions = [{ mode: 'export', label: '导出' }, { mode: 'import', label: '导入' }] as const;

/**
 * 【补充说明】暂时不开放的两块：恢复方式与备份（导出 / 导入）。
 * 使用说明：型别写成 boolean（不是字面量 false），否则 vue-tsc 会丢掉外层 `v-if="state"` 的收窄。
 *   一般主钱包（EOA）的游戏钱包可以用同一段签章重新推导回来，所以先不开放影响不大；
 *   但「仅限此装置」的随机私钥没有备份就拿不回来，开放时两块要一起放出来。
 */
const SHOW_RECOVERY: boolean = false;
const SHOW_BACKUP: boolean = false;

const state = ref<ShadowWalletState | null>(null);
const budget = ref<ShadowBudget | null>(null);
const busy = ref(false);
const failed = ref(false);
const message = ref('');
const password = ref('');
const mode = ref<'' | 'export' | 'import'>('');
const importText = ref('');
let unsubscribe: (() => void) | undefined;

watch(() => props.shadow, (shadow) => {
  unsubscribe?.();
  unsubscribe = undefined;
  state.value = null;
  budget.value = null;
  if (!shadow) return;
  unsubscribe = shadow.onChange((next) => { state.value = next; });
  void refreshBudget();
}, { immediate: true });

const amount = (value: ethers.BigNumber) => `${Number(ethers.utils.formatEther(value)).toFixed(6).replace(/0+$/, '').replace(/\.$/, '')} ${props.symbol}`;
const balanceText = computed(() => (budget.value ? amount(budget.value.balance) : '…'));

async function refreshBudget(): Promise<void> {
  if (!props.shadow) return;
  try {
    budget.value = await props.shadow.budget(props.gasPerRound);
  } catch {
    budget.value = null;
  }
}

/** 统一处理忙碌标记与提示，避免每个按钮各写一遍。 */
async function run(action: () => Promise<string>): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  failed.value = false;
  message.value = '';
  try {
    message.value = await action();
    await refreshBudget();
    emit('changed');
  } catch (error) {
    failed.value = true;
    message.value = walletErrorText(error);
  } finally {
    busy.value = false;
  }
}

function onSweep(): void {
  void run(async () => {
    await props.shadow!.sweep();
    return t('已提取到主钱包');
  });
}

function onExport(): void {
  void run(async () => {
    const json = await props.shadow!.exportEncrypted(password.value);
    // 直接下载，避免玩家手动复制时漏字。
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `game-wallet-${props.shadow!.address.slice(0, 8)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    password.value = '';
    mode.value = '';
    return t('已导出备份');
  });
}

function onImport(): void {
  void run(async () => {
    await props.shadow!.importKey(importText.value, password.value);
    importText.value = '';
    password.value = '';
    mode.value = '';
    return t('已导入备份');
  });
}

function onSign(): void {
  emit('sign');
}
</script>
