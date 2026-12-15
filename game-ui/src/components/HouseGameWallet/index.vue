<template>
  <div class="mt-4 border-b border-white/10 pb-4" role="group" :aria-label="t('钱包')">
    <div class="flex items-center justify-between gap-3">
      <span class="text-3.5 text-#c5d0dc">{{ t('钱包') }}</span>
      <button class="min-w-0 rounded-full border border-#c69d4f/45 bg-#2a2418 px-3 py-2 text-3 text-#f7c95d disabled:opacity-50" type="button" :disabled="game.state.busy" :title="game.account || undefined" @click="game.connect()">
        <WalletAddress v-if="game.account" class="font-mono" :address="game.account" />
        <template v-else>{{ t('连接钱包') }}</template>
      </button>
    </div>
    <div class="mt-3 grid grid-cols-2 gap-2" role="radiogroup" :aria-label="t('押注代币')">
      <button v-for="token in game.state.tokens" :key="token.address" class="min-w-0 flex flex-col justify-center rounded-3 border px-3 py-2.5 text-left disabled:opacity-45" :class="game.state.token === token.address ? 'border-#f7c95d bg-#49391d text-#f7c95d' : 'border-white/15 bg-#07182b text-white/70'" type="button" role="radio" :disabled="game.state.busy || game.state.allowedTokens[token.address.toLowerCase()] === false" :aria-checked="game.state.token === token.address" @click="game.state.token = token.address">
        <span class="block w-full truncate text-3.5 font-700">{{ token.label }}{{ game.state.allowedTokens[token.address.toLowerCase()] === false ? ` · ${t('未开放')}` : '' }}</span>
        <span class="mt-1 block w-full truncate text-3" :class="game.state.token === token.address ? 'text-#f7c95d/75' : 'text-#9eafc2'" :title="balanceText(token.address)">{{ balanceText(token.address) }}</span>
      </button>
    </div>
    <div class="mt-2 flex flex-wrap justify-between gap-2 text-3 text-#9eafc2">
      <span>{{ t('庄家可用额度') }} {{ formatStake(game.state.liquidity, decimals) }}</span>
      <span>{{ t('单注最低') }} {{ formatStake(game.state.minBet, decimals) }}</span>
      <span v-if="game.state.maxBet !== '0'">{{ t('单注最高') }} {{ formatStake(game.state.maxBet, decimals) }}</span>
    </div>

  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import WalletAddress from '@/components/WalletAddress/index.vue';
import type { HouseGameController } from '@/composables/useHouseGame';
import { formatStake } from '@/web3/houseGame/rules';
const props = defineProps<{ game: HouseGameController }>();
const { t } = useI18n();
const decimals = computed(() => props.game.state.tokenInfo?.decimals ?? 18);
function balanceText(address: string): string {
  if (!props.game.account) return `${t('余额')} —`;
  const amount = props.game.state.tokenBalances[address.toLowerCase()];
  if (amount === null) return t('余额查询失败');
  return amount === undefined ? `${t('余额')} …` : `${t('余额')} ${amount} ${props.game.tokenLabel(address)}`;
}
</script>
