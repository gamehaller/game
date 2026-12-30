<template>
  <!-- 用途：展示一笔链上交易的哈希，并提供复制与打开浏览器；内容：截断哈希、复制按钮 -->
  <div class="mt-2 flex min-w-0 items-center space-x-2 text-3 text-white/55">
    <!-- 用途：标明后面是交易哈希；内容：「交易哈希」文案 -->
    <span class="shrink-0">{{ t('交易哈希') }}</span>
    <!-- 用途：点击哈希在新窗口打开区块浏览器交易页；内容：截断后的哈希 -->
    <a
      v-if="transactionUrl"
      class="min-w-0 flex-1 truncate text-right font-mono text-#8bd6d4 hover:underline"
      :href="transactionUrl"
      :title="hash"
      target="_blank"
      rel="noopener noreferrer"
    >{{ displayHash }}</a>
    <!-- 用途：没有浏览器地址时仍展示哈希；内容：截断后的哈希，不可点 -->
    <span v-else class="min-w-0 flex-1 truncate text-right font-mono" :title="hash">{{ displayHash }}</span>
    <!-- 用途：复制完整哈希；内容：「复制」按钮 -->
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
import { explorerTxUrl, gameExplorerUrl } from '@/web3/txLookup';

const props = defineProps<{ hash: string; explorerUrl?: string }>();
const { t } = useI18n();
/** 保留交易哈希首尾，避免长哈希挤占记录布局。 */
const displayHash = computed(() => props.hash.length > 24
  ? `${props.hash.slice(0, 10)}…${props.hash.slice(-8)}`
  : props.hash);
/** 当前网络浏览器上的交易页；调用方没传地址时用运行时 config。 */
const transactionUrl = computed(() => explorerTxUrl(props.hash, props.explorerUrl || gameExplorerUrl()));

/** 复制完整交易哈希，记录中只截断显示；公司 App 内走原生剪贴板。 */
function copyHash() {
  copy(props.hash, { message: '已复制' });
}

</script>
