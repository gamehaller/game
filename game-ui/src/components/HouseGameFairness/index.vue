<template>
  <details class="mt-3 rounded-3 border border-white/10 bg-#07182b p-3 text-3 text-#9eafc2">
    <summary class="cursor-pointer">
      {{ t('开奖验证') }} ·
      <span :class="game.state.verified === false ? 'text-#ef7b7b' : 'text-#70d6a3'">{{ t(verdictKey) }}</span>
    </summary>
    <!-- 【补充说明】V2 没有 seed：结果只由锁定区块的 hash 决定，所以不显示恒为 0 的 seed / seedHash。 -->
    <p class="mb-1">{{ t('结果只由锁定区块的hash决定') }}</p>
    <template v-if="latest">
      <p>#{{ latest.id }} · {{ t('锁定区块') }} {{ latest.lockBlock }}</p>
      <p v-if="forfeited" class="text-#f0b36a">{{ t('流局未在期限内开奖') }}</p>
      <p v-else class="break-all">entropy: {{ latest.entropy }}</p>
    </template>
  </details>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { HouseGameController } from '@/composables/useHouseGame';
import { isForfeitRound } from '@/web3/drawRound';
const props = defineProps<{ game: HouseGameController }>();
const { t } = useI18n();
const latest = computed(() => props.game.state.recent[0] ?? null);
const forfeited = computed(() => Boolean(latest.value && isForfeitRound(latest.value)));
const verdictKey = computed(() => {
  if (forfeited.value) return '流局不验证';
  if (props.game.state.verified === null) return '等待开奖';
  return props.game.state.verified ? '验证一致' : '验证不一致';
});
</script>
