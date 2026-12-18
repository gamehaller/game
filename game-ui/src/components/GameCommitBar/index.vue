<template>
  <!--
    【补充说明】下注栏钉在视口底部：开奖台与选项再高，确认键也不会被挤到折线以下。
    使用说明：放在 niu-game-screen 里、page-scroll 之后当兄弟节点，靠 shrink-0 占住底部，
      不用 fixed，所以不会盖到弹窗、也不怕手机键盘顶起视口；
      summary 插槽放「押了什么、能拿回多少」，默认插槽放主操作键。
  -->
  <footer class="commit-bar shrink-0" :class="{ 'commit-bar--soft': soft }" :aria-label="t('下注操作')">
    <!-- 渐层只是把滚上来的内容收掉，不接事件。 -->
    <span class="commit-fade" aria-hidden="true" />
    <div v-if="$slots.summary" class="flex items-center justify-between gap-3 text-3.5">
      <slot name="summary" />
    </div>
    <div :class="$slots.summary ? 'mt-2' : ''">
      <slot />
    </div>
  </footer>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';

/** soft：去掉硬边框，改成中间亮、两端淡出的金线；九点半先用，其他游戏改版后再跟进。 */
defineProps<{ soft?: boolean }>();
const { t } = useI18n();
</script>

<style scoped>
/* 底部留白加上 safe-area：iPhone 的小横条不会压在确认键上。 */
.commit-bar { position: relative; z-index: 2; border-top: 1px solid rgb(198 157 79 / 38%); background: linear-gradient(180deg, #0b2338, #061626); padding: .625rem 1rem calc(.625rem + max(env(safe-area-inset-bottom), var(--nav-gap, 0px))); box-shadow: 0 -14px 30px -16px rgb(0 0 0 / 85%), inset 0 1px 0 rgb(255 236 186 / 8%); }
.commit-fade { position: absolute; left: 0; right: 0; top: -1.25rem; height: 1.25rem; background: linear-gradient(to bottom, rgb(6 22 38 / 0%), rgb(6 22 38 / 88%)); pointer-events: none; }
.commit-bar--soft { border-top: 0; background: linear-gradient(180deg, #0a2034, #061626); box-shadow: 0 -18px 28px -10px rgb(4 14 29 / 90%); }
.commit-bar--soft::before { content: ''; position: absolute; top: 0; left: 1rem; right: 1rem; height: 1px; background: linear-gradient(90deg, transparent, rgb(198 157 79 / 30%), transparent); pointer-events: none; }
</style>