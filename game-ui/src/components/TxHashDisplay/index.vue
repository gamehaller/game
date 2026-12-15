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
import { show_popup } from '@/pop_components';

const props = defineProps<{ hash: string; explorerUrl?: string }>();
const { t } = useI18n();
/** 保留交易哈希首尾，避免长哈希挤占记录布局。 */
const displayHash = computed(() => props.hash.length > 24
  ? `${props.hash.slice(0, 10)}…${props.hash.slice(-8)}`
  : props.hash);
const transactionUrl = computed(() => props.explorerUrl ? `${props.explorerUrl.replace(/\/$/, '')}/tx/${props.hash}` : '');

/** 复制完整交易哈希，记录中只截断显示。 */
async function copyHash() {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(props.hash);
    } else {
      const field = document.createElement('textarea');
      field.value = props.hash;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.append(field);
      field.select();
      const copied = document.execCommand('copy');
      field.remove();
      if (!copied) throw new Error('无法复制交易哈希');
    }
    notify(t('已复制'));
  } catch {
    notify(t('复制失败，请重试'));
  }
}

/** 通过应用统一轻提示显示复制结果。 */
function notify(message: string) {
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
</script>
