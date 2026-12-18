<template>
  <div class="mt-2 flex min-w-0 items-center space-x-2 text-3 text-white/55">
    <span class="shrink-0">{{ t('交易哈希') }}</span>
    <a
      v-if="explorerUrl"
      class="min-w-0 flex-1 truncate text-right font-mono text-#8bd6d4 hover:underline"
      :href="transactionUrl"
      :title="hash"
      target="_blank"
      rel="noopener noreferrer"
    >{{ displayHash }}</a>
    <span v-else class="min-w-0 flex-1 truncate text-right font-mono" :title="hash">{{ displayHash }}</span>
    <button
      class="shrink-0 border-none bg-transparent p-0 text-#8bd6d4"
      type="button"
      :aria-label="t('复制交易哈希')"
      @click="copyHash"
    >
      {{ t('复制') }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { copy } from '@/utils';

const props = defineProps<{ hash: string; explorerUrl?: string }>();
const { t } = useI18n();
/** 保留交易哈希首尾，避免长哈希挤占记录布局。 */
const displayHash = computed(() => props.hash.length > 24
  ? `${props.hash.slice(0, 10)}…${props.hash.slice(-8)}`
  : props.hash);
const transactionUrl = computed(() => props.explorerUrl ? `${props.explorerUrl.replace(/\/$/, '')}/tx/${props.hash}` : '');

/** 复制完整交易哈希，记录中只截断显示；公司 App 内走原生剪贴板。 */
function copyHash() {
  copy(props.hash, { message: '已复制' });
}

</script>
