<template>
  <!--
    【补充说明】押注代币改成底部选单：代币是一次性设定，不该在下注区常驻一格两列的方格。
    使用说明：由 HouseGameWallet 的精简模式打开；选中的回传地址（code 1），关掉就什么都不改。
  -->
  <PopupBox :ui="popupProps.ui" @close="closePopup(popupProps)">
    <div class="flex flex-col px-4 pb-5 pt-1 space-y-2" role="radiogroup" :aria-label="t('押注代币')">
      <button
        v-for="token in tokens"
        :key="token.address"
        class="flex items-center justify-between gap-3 border rounded-3 px-4 py-3 text-left disabled:cursor-not-allowed disabled:opacity-45"
        :class="token.address === current ? 'border-#f7c95d bg-#49391d text-#f7c95d' : 'border-white/15 bg-#07182b text-white/70'"
        type="button"
        role="radio"
        :disabled="token.disabled"
        :aria-checked="token.address === current"
        @click="closePopup(popupProps, 1, token.address)"
      >
        <span class="min-w-0">
          <span class="block truncate text-4 font-700">{{ token.label }}{{ token.disabled ? ` · ${t('未开放')}` : '' }}</span>
          <span class="mt-1 block truncate text-3" :class="token.address === current ? 'text-#f7c95d/75' : 'text-#9eafc2'">{{ token.balance }}</span>
        </span>
        <!-- 勾记只给当前这一枚，未选的留白，不另外画空心圈。 -->
        <span v-if="token.address === current" class="i-mdi:check h-5 w-5 shrink-0" aria-hidden="true" />
      </button>
    </div>
  </PopupBox>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import PopupBox from '@/components/PopupBox/index.vue';
import { closePopup } from '@/pop_components/usePopupClose';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';

type PickerToken = { address: string; label: string; balance: string; disabled?: boolean };

const popupProps = defineProps<{
  props?: Record<string, unknown>;
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();
const { t } = useI18n();
/** 开启方传进来的是 getter：弹窗是另一个 app 实例，取值当下就固定了，
 *  读 getter 才会跟着余额查询回来一起更新。 */
function read<T>(value: unknown, fallback: T): T {
  return (typeof value === 'function' ? (value as () => T)() : value as T) ?? fallback;
}
const tokens = computed(() => read<PickerToken[]>(popupProps.props?.tokens, []));
const current = computed(() => read<string>(popupProps.props?.current, ''));
</script>
