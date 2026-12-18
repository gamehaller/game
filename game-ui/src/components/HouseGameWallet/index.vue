<template>
  <!--
    【补充说明】开奖类游戏的钱包栏：代币与地址都是一次性设定，不该挡在开奖台与下注选项中间。
    使用说明：代币清单收进底部抽屉（与二十一点、水果机、剪刀石头布同一套）；
      押注范围由各页放到金额区旁边，要查的时候才看得到；
      未连钱包时这里不放「连接钱包」，由钉在底部的下注栏当主操作，同一页不出现两颗。
  -->
  <GameTokenField
    class="mt-3"
    :tokens="fieldTokens"
    :model-value="game.state.token"
    :account="game.account"
    :disabled="game.state.busy"
    @update:model-value="game.state.token = $event"
    @connect="game.connect()"
  />
</template>
<script setup lang="ts">
import GameTokenField from '@/components/GameTokenField/index.vue';
import type { HouseGameController } from '@/composables/useHouseGame';
import { useHouseFieldTokens } from '@/composables/useHouseFieldTokens';
const props = defineProps<{ game: HouseGameController }>();
const fieldTokens = useHouseFieldTokens(props.game);
</script>
