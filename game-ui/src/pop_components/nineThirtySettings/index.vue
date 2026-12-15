<template>
  <PopupBox :ui="popupProps.ui" @close="close(0)">
    <div class="space-y-3 px-5 pb-5 pt-2">
      <GameWalletPanel
        :shadow="shadow"
        :gas-per-round="nineThirtyGasPerRound()"
        :symbol="symbol"
        :can-sign="Boolean(account)"
        @sign="onSign"
      />
    </div>
  </PopupBox>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import PopupBox from '@/components/PopupBox/index.vue';
import GameWalletPanel from '@/components/GameWalletPanel/index.vue';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';
import { useWeb3WalletStore } from '@/store';
import { getNineThirtyShadowWallet, getNineThirtyStakeTokens, nineThirtyGasPerRound } from '@/web3/nineThirty';
import { retryNineThirtyShadowSignatureEvent } from '@/event/nineThirty';
import { getRuntimeNativeSymbol } from '@/web3/runtimeConfig';

const popupProps = defineProps<{
  props?: Record<string, unknown>;
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();

/** 【补充说明】九点半设置弹窗：目前只放游戏钱包（补足 / 转回 / 备份）。 */
const symbol = getNineThirtyStakeTokens()[0]?.label || getRuntimeNativeSymbol();
const account = useWeb3WalletStore().walletAddress;
const shadow = ref(getNineThirtyShadowWallet());

function close(code: number, data?: unknown) {
  popupProps.callback?.(code, data);
  void popupProps.closeSelf?.();
}

/** 玩家先前拒签时，从设置页重新请求签章。 */
async function onSign() {
  try {
    await retryNineThirtyShadowSignatureEvent();
    shadow.value = getNineThirtyShadowWallet();
  } catch {
    // 再次拒签就维持原状，玩家可以再按一次。
  }
}
</script>
