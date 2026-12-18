<template>
  <!--
    【补充说明】各游戏页首左上角的返回键：统一只放 ‹ 图示（不写「返回」二字），与右侧的图示键同尺寸。
    使用说明：放在 niu-game-header 的第一格。公司 App 内嵌时 App 自己有返回键，这里改放一个空位，
      页首三栏的标题仍然置中。离开前要先做事（例如离桌弃牌）就传 back，否则直接回游戏大厅。
  -->
  <span v-if="inCompanyApp" class="h-11 w-11 justify-self-start" aria-hidden="true" />
  <button
    v-else
    class="niu-game-icon-button justify-self-start"
    type="button"
    :aria-label="t('返回游戏大厅')"
    @click="onClick"
  >
    <span class="i-mdi:chevron-left h-6 w-6" aria-hidden="true" />
  </button>
</template>

<script setup lang="ts">
import { isCompanyApp } from '@yingzhixiaoyi/native-bridge';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

const props = defineProps<{
  /** 离开前要做的事（离桌弃牌等）；不传就直接回游戏大厅。 */
  back?: () => void;
}>();
const { t } = useI18n();
const router = useRouter();
const inCompanyApp = isCompanyApp();

function onClick() {
  if (props.back) { props.back(); return; }
  void router.push({ name: 'home' });
}
</script>
