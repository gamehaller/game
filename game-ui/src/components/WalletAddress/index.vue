<template>
  <!--
    【补充说明】地址有多少空间就显示多少：装得下就整段显示，装不下才省略中段。
    使用说明：尾段用 shrink-0 固定住，省略号只会吃前段，所以任何宽度下都是「开头…结尾」而不是砍掉尾巴；
      纯 CSS 收缩，不量尺寸也不监听 resize，弹窗与侧栏改宽度时自己会跟着变。
      上限 200px：地址再长也不会把同一行的标签挤掉，窄屏则由 min-w-0 继续往下收。
  -->
  <span class="max-w-200px min-w-0 inline-flex" :title="display">
    <span class="truncate">{{ headText }}</span><span class="shrink-0">{{ tailText }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ethers } from 'ethers';

const props = withDefaults(defineProps<{
  /** 钱包地址；允许传入非地址字串（少数注入钱包会回传奇怪的值）。 */
  address: string;
  /** 空间不足时保留的尾码长度。 */
  tail?: number;
}>(), { tail: 4 });

/**
 * 地址按 EIP-55 校验和大小写展示：钱包回传的是全小写 hex，平铺出来既难读也无法与钱包里的地址逐字核对。
 * 非法地址原样显示，不因为格式化而让整块显示不出来。
 */
const display = computed(() => (ethers.utils.isAddress(props.address) ? ethers.utils.getAddress(props.address) : props.address));
const headText = computed(() => display.value.slice(0, -props.tail));
const tailText = computed(() => display.value.slice(-props.tail));
</script>