<template>
  <!--
    【补充说明】这些都是「有事才说」的提示，没事整块不渲染，不要为了放提示常驻一个空盒子。
    使用说明：图示 + 左侧色条让它一眼就是提示而不是又一张卡；底色压得比卡片淡，不跟区块抢层次。
  -->
  <div v-if="hasNotice" class="space-y-2">
    <!-- 截止后 getCurrentRound 立刻换成下一个虚拟局，正在开奖的那一局要单独显示。 -->
    <div v-if="game.state.drawing" class="notice notice-info">
      <span class="i-mdi:progress-clock notice-icon" aria-hidden="true" />
      <span class="min-w-0 flex-1">#{{ game.state.drawing.id }} {{ t(game.drawingLabel) }}</span>
      <button v-if="game.state.shadow?.blocked" class="shrink-0 border-none bg-transparent text-#f7c95d underline" type="button" :disabled="game.state.busy" @click="game.advance()">{{ t('用主钱包推进') }}</button>
    </div>

    <p v-if="game.state.paused" class="notice notice-warn">
      <span class="i-mdi:pause-circle-outline notice-icon" aria-hidden="true" />
      <span class="min-w-0 flex-1">{{ t('游戏暂停中，暂不接受下注') }}</span>
    </p>

    <!-- 黑白名单只挡下注：开奖、领奖照常进行，所以这条只说明为什么不能下注。 -->
    <p v-if="!game.state.playerAllowed" class="notice notice-warn">
      <span class="i-mdi:account-cancel-outline notice-icon" aria-hidden="true" />
      <span class="min-w-0 flex-1">{{ t('此账号暂时不能玩这款游戏') }}</span>
    </p>

    <!-- V2 不开奖就流局、全部判输，没有退款，所以未结算时必须提醒别关页。 -->
    <p v-if="game.hasPendingBets" class="notice" :class="game.state.shadow?.blocked ? 'notice-warn' : 'notice-info'">
      <span class="i-mdi:alert-outline notice-icon" aria-hidden="true" />
      <span class="min-w-0 flex-1">
        {{ t('开奖前请勿关闭页面流局全部判输') }}
        <span v-if="game.state.shadow?.blocked" class="mt-1 block">{{ t('游戏手续费不足，自动开奖已暂停') }}</span>
      </span>
    </p>

    <!-- 庄家抽水（费率不为 0 才出现）：画面上的赔率与可拿回已经是扣完的净额，这条说明为什么比原赔率低。 -->
    <p v-if="game.state.rakeBps > 0" class="notice notice-info">
      <span class="i-mdi:information-outline notice-icon" aria-hidden="true" />
      <span class="min-w-0 flex-1">{{ t('赔率已扣庄家抽水{rate}%（只抽赢的净利）', { rate: rakePercentText(game.state.rakeBps) }) }}</span>
    </p>

    <button v-if="game.state.signatureRefused" class="niu-button w-full" type="button" :disabled="game.state.busy" @click="game.signShadow()">{{ t('确认签章') }}</button>

    <p v-if="game.state.error" class="notice notice-error" role="alert">
      <span class="i-mdi:alert-circle-outline notice-icon" aria-hidden="true" />
      <span class="min-w-0 flex-1 break-words">
        {{ te(game.state.error) ? t(game.state.error) : game.state.error }}
        <button class="border-none bg-transparent text-#f7c95d underline" type="button" @click="game.refresh()">{{ t('重试') }}</button>
      </span>
    </p>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { HouseGameController } from '@/composables/useHouseGame';
import { rakePercentText } from '@/web3/houseRake';
const props = defineProps<{ game: HouseGameController }>();
const { t, te } = useI18n();
const hasNotice = computed(() => Boolean(
  props.game.state.drawing
  || props.game.state.paused
  || !props.game.state.playerAllowed
  || props.game.hasPendingBets
  || props.game.state.rakeBps > 0
  || props.game.state.signatureRefused
  || props.game.state.error,
));
</script>
<style scoped>
.notice { display: flex; align-items: flex-start; gap: .5rem; margin: 0; border-left: 3px solid; border-radius: .5rem; padding: .55rem .75rem; font-size: .78rem; line-height: 1.45; }
.notice-icon { flex: 0 0 auto; width: .95rem; height: .95rem; margin-top: .1rem; }
.notice-info { border-color: rgb(141 168 199 / 55%); background: rgb(10 32 57 / 70%); color: #b9c8d8; }
.notice-warn { border-color: #f0b36a; background: rgb(58 42 18 / 65%); color: #f0b36a; }
.notice-error { border-color: #ef7b7b; background: rgb(58 22 32 / 65%); color: #ef7b7b; }
</style>
