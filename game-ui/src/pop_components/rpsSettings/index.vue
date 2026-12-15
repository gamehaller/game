<template>
  <PopupBox :ui="popupProps.ui" @close="close(0)">
    <div class="space-y-3 px-5 pb-5 pt-2">
      <label class="block text-3.5 text-#c5d0dc">{{ t('游戏Router地址') }}</label>
      <div class="flex items-center rounded-3 border border-solid border-#8da8c7/30 bg-#07182b">
        <input
          v-model="routerInput"
          class="min-w-0 flex-1 border-none bg-transparent px-3 py-3 font-mono text-3.5 text-white outline-none"
          :placeholder="t('请输入Router地址')"
          spellcheck="false"
        />
      </div>
      <div class="text-3 text-#9eafc2">{{ t('也可用网址参数指定Router') }}</div>

      <button class="niu-button mt-2 w-full" type="button" @click="onSave">{{ t('保存') }}</button>

      <div class="mt-2 border-t border-solid border-#8da8c7/20 pt-3">
        <GameWalletPanel
          :shadow="shadow"
          :gas-per-round="rpsGasPerRound()"
          :symbol="symbol"
          :can-sign="Boolean(account)"
          @sign="onSign"
        />
      </div>
    </div>
  </PopupBox>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import PopupBox from '@/components/PopupBox/index.vue';
import GameWalletPanel from '@/components/GameWalletPanel/index.vue';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';
import { useWeb3WalletStore } from '@/store';
import { getRpsNativeSymbol, getRpsRouterAddress, getRpsShadowWallet, rpsGasPerRound, saveRpsLocalSettings } from '@/web3/rps';
import { retryRpsShadowSignatureEvent } from '@/event/rps';

const popupProps = defineProps<{
  props?: Record<string, unknown>;
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();

const { t } = useI18n();

/**
 * 【补充说明】设置表单：Router 与游戏钱包，保存后由页面 reload。
 * 使用说明：V2 的对手永远是庄家，开局那一笔庄家就入局，所以没有「等待庄家加入」的设定。
 */
const routerInput = ref(getRpsRouterAddress());
const symbol = getRpsNativeSymbol();
const account = useWeb3WalletStore().walletAddress;
const shadow = ref(getRpsShadowWallet());

function close(code: number, data?: unknown) {
  popupProps.callback?.(code, data);
  void popupProps.closeSelf?.();
}

/**
 * 【补充说明】校验并写入本机设置，成功后回调让页面刷新。
 */
function onSave() {
  try {
    saveRpsLocalSettings({ router: routerInput.value.trim() });
    close(1);
  } catch (error) {
    close(0, error);
  }
}

/** 玩家先前拒签时，从设置页重新请求签章。 */
async function onSign() {
  try {
    await retryRpsShadowSignatureEvent();
    shadow.value = getRpsShadowWallet();
  } catch {
    // 再次拒签就维持原状，玩家可以再按一次。
  }
}
</script>
