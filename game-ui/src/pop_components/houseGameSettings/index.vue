<template>
  <PopupBox :ui="popupProps.ui" @close="close(0)">
    <div class="space-y-3 px-5 pb-5 pt-2">
      <GameWalletPanel
        v-if="game"
        :shadow="game.shadowWallet"
        :gas-per-round="game.gasPerRound"
        :symbol="symbol"
        :can-sign="Boolean(game.account)"
        @sign="game.signShadow()"
      />
    </div>
  </PopupBox>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import PopupBox from '@/components/PopupBox/index.vue';
import GameWalletPanel from '@/components/GameWalletPanel/index.vue';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';
import type { ShadowWallet } from '@/web3/shadowWallet';
import { getRuntimeNativeSymbol } from '@/web3/runtimeConfig';

/**
 * 【补充说明】只用到游戏钱包那几个字段，所以用结构型别而不是某一款的 controller：
 *   开奖类、二十一点、斗牛、经典水果机都能直接把自己的 controller 传进来。
 */
type GameWalletHost = {
  shadowWallet: ShadowWallet | null;
  gasPerRound: number;
  account: string | null;
  signShadow: () => unknown;
  state: { tokens: Array<{ label: string }> };
};

const popupProps = defineProps<{
  props?: Record<string, unknown>;
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();

/**
 * 【补充说明】各款 V2 游戏的设置弹窗：只放游戏钱包（余额与备份）。
 * 使用说明：游戏钱包是实作细节，不该占用下注区；游戏手续费也会在下注时自动补足，
 *   所以这里不提供「补足」，只保留导出 / 导入备份与转回主钱包。
 */
const game = computed(() => (popupProps.props?.game as GameWalletHost | undefined) ?? null);
/** 游戏手续费是原生币；取代币清单里的原生币符号。 */
const symbol = computed(() => game.value?.state.tokens[0]?.label || getRuntimeNativeSymbol());

function close(code: number, data?: unknown) {
  popupProps.callback?.(code, data);
  void popupProps.closeSelf?.();
}
</script>
