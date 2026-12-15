<template>
  <!-- 【补充说明】自适应高度：内容矮时贴合内容，超过 maxHeight 后由本容器内部滚动，不把页面撑长。 -->
  <div ref="host" class="min-h-0 w-full" :style="{ height: contentHeight ? `${contentHeight}px` : undefined, maxHeight }">
    <DynamicScroller :items="items" :min-item-size="minItemSize" class="h-full">
      <template #default="{ item, index, active }">
        <DynamicScrollerItem :item="item" :index="index" :active="active">
          <slot :item="item" :index="index" />
        </DynamicScrollerItem>
      </template>
      <template #empty>
        <slot name="empty" />
      </template>
      <template #after>
        <!-- 哨兵：滚到列表末尾时触发 load-more，分页列表无需再放「显示更多」按钮。 -->
        <div ref="sentinel">
          <slot name="footer">
            <div v-if="loading" class="py-3 text-center text-3 text-#9eafc2">{{ t('加载中') }}</div>
          </slot>
        </div>
      </template>
    </DynamicScroller>
  </div>
</template>

<script setup lang="ts" generic="T extends { id: string | number }">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { DynamicScroller, DynamicScrollerItem } from 'vue-virtual-scroller';
import 'vue-virtual-scroller/dist/vue-virtual-scroller.css';

/**
 * 【补充说明】
 * 用途：各游戏记录/注单等长列表的统一虚拟滚动容器，基于 vue-virtual-scroller 的 DynamicScroller。
 * 使用场景：记录条数不设上限的列表（链上注单、本地对局记录）。
 * 使用说明：`items` 每项必须带稳定 `id`；分页列表传 `loading` / `is-end` 并监听 `@load-more`，一次性加载的列表可省略。
 */
const props = withDefaults(defineProps<{
  items: T[];
  /** 行高估值：只影响首屏预估，真实高度由 DynamicScrollerItem 测量后回填。 */
  minItemSize?: number;
  /** 列表槽最大高度；超过后在容器内滚动。 */
  maxHeight?: string;
  loading?: boolean;
  /** 已无更多数据：默认 true，分页列表须显式传入才会触发 load-more。 */
  isEnd?: boolean;
}>(), {
  minItemSize: 56,
  maxHeight: '60vh',
  loading: false,
  isEnd: true,
});

const emit = defineEmits<{ (event: 'load-more'): void }>();
const { t } = useI18n();
const host = ref<HTMLElement | null>(null);
const sentinel = ref<HTMLElement | null>(null);
/** 首帧先用估高占位：高度为 0 时虚拟列表算不出可视窗口，会一次性铺出整份行池。 */
const contentHeight = ref(props.items.length * props.minItemSize);
/** 哨兵是否仍停在可视区：加载完一页后若列表仍未填满，需要再补一次 load-more。 */
const sentinelVisible = ref(false);
let sizeObserver: ResizeObserver | null = null;
let viewObserver: IntersectionObserver | null = null;
/** 列表是否停在顶部；只有用户真的滚过之后才跟随滚动条，默认保持置顶。 */
let pinnedTop = true;
let userScrolled = false;

/** 虚拟列表自己的滚动节点，父容器高度与 IntersectionObserver 都以它为准。 */
function scrollElement() {
  return host.value?.querySelector<HTMLElement>('.vue-recycle-scroller') ?? null;
}

/** 列表总高（含虚拟占位与底部槽）；由它决定容器贴合内容还是转为内部滚动。 */
function measure() {
  const element = scrollElement();
  if (element) contentHeight.value = element.scrollHeight;
  keepPinnedTop();
}

/**
 * 【补充说明】记录都是新局插到最前：容器转为内部滚动或行高回填时，虚拟列表会顺手把视口挪向旧记录。
 * 这里在下一帧把仍该停在顶部的列表按回 0，用户自己滚动过之后不再接管。
 */
function keepPinnedTop() {
  if (!pinnedTop) return;
  requestAnimationFrame(() => {
    const element = scrollElement();
    if (pinnedTop && element && element.scrollTop > 0) element.scrollTop = 0;
  });
}

function requestMore() {
  if (props.loading || props.isEnd || !props.items.length) return;
  emit('load-more');
}

onMounted(() => {
  const element = scrollElement();
  if (!element) return;
  // 观察滚动节点的各个直系槽：虚拟占位高度随测量回填变化，底部槽随加载态变化。
  sizeObserver = new ResizeObserver(() => measure());
  for (const child of Array.from(element.children)) sizeObserver.observe(child);
  measure();

  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    element.addEventListener(type, () => { userScrolled = true; }, { passive: true });
  }
  element.addEventListener('scroll', () => { if (userScrolled) pinnedTop = element.scrollTop <= 1; }, { passive: true });

  if (sentinel.value) {
    viewObserver = new IntersectionObserver(entries => {
      sentinelVisible.value = entries.some(entry => entry.isIntersecting);
      if (sentinelVisible.value) requestMore();
    }, { root: element, rootMargin: '80px' });
    viewObserver.observe(sentinel.value);
  }
});

onBeforeUnmount(() => {
  sizeObserver?.disconnect();
  viewObserver?.disconnect();
  sizeObserver = null;
  viewObserver = null;
});

watch(() => [props.items.length, props.loading, props.isEnd] as const, () => {
  keepPinnedTop();
  if (sentinelVisible.value) requestMore();
});
</script>
