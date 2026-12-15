<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { useId } from 'vue';
import type { PaiGowTile } from '@/utils/paiGow';
defineProps<{ tile?: PaiGowTile; hidden?: boolean }>();
/** 【补充说明】用途：骨牌无障碍名称随全局语言切换；使用场景：牌九牌桌；点阵本身不承载翻译文字。 */
const { t } = useI18n();
/** 【补充说明】用途：每张骨牌的SVG凹点渐变独立编号；使用场景：同桌四张牌与牌型预览；使用说明：Vue为组件分配稳定ID，避免重复定义覆盖颜色。 */
const pipFillId = `paigow-pip-${useId()}`;
/** 【补充说明】用途：上下两半的3×3圆点位置；使用场景：PaiGowTile模板；使用说明：只绘制1至6点，不参与牌力计算，红白圆点均算1点。 */
const dots: Record<number, number[]> = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
/** 【补充说明】用途：将点阵位置映射到固定牌面坐标；使用场景：下方SVG圆点；使用说明：19/35/51形成16单位方格，上下半牌相隔64，单张牌的上下左右留白对称。 */
function pipPosition(position: number, half: number) {
  return { cx: 19 + (position - 1) % 3 * 16, cy: 19 + Math.floor((position - 1) / 3) * 16 + half * 64 };
}
</script>

<template>
  <!-- 用途：呈现与封面一致的厚实黑色骨牌；内容：正面点阵、统一牌背或待发牌占位 -->
  <div class="pj-tile box-border h-34 w-18 flex shrink-0 flex-col overflow-hidden rounded-2 border border-solid border-#56564c shadow-[2px_4px_0_#020403,3px_8px_12px_#0006,inset_1px_1px_1px_#ffffff20]" :class="hidden ? 'pj-back bg-[repeating-linear-gradient(45deg,#111716_0_3px,#191f1d_3px_5px)]' : 'bg-[linear-gradient(115deg,#252925_0%,#111512_20%,#080c0a_65%,#181e19_100%)]'" :aria-label="hidden ? t('未翻开的骨牌') : tile ? `${t(tile.name)} ${tile.top} / ${tile.bottom}` : t('等待发牌')" role="img">
    <!-- 用途：只在开牌后展示牌面；内容：上下两半各自独立的圆点数 -->
    <svg v-if="!hidden && tile" class="block h-full w-full" viewBox="0 0 70 134" aria-hidden="true">
      <!-- 用途：为红白圆点提供克制的凹刻反光；内容：每张牌独立命名的两组径向渐变 -->
      <defs>
        <!-- 用途：绘制红色凹点；内容：暗红边缘到暖红反光的过渡 -->
        <radialGradient :id="`${pipFillId}-red`" cx="62%" cy="72%" r="75%">
          <!-- 用途：保留红点的饱和中心；内容：暖红色高光 -->
          <stop offset="0" stop-color="#e04a37" />
          <!-- 用途：建立红点主体；内容：深朱红中间色 -->
          <stop offset=".66" stop-color="#b52d20" />
          <!-- 用途：模拟红点凹槽；内容：暗红色边沿 -->
          <stop offset="1" stop-color="#64180f" />
        </radialGradient>
        <!-- 用途：绘制白色凹点；内容：象牙白到阴影边缘的过渡 -->
        <radialGradient :id="`${pipFillId}-white`" cx="62%" cy="72%" r="75%">
          <!-- 用途：保留白点的柔和亮部；内容：暖象牙白高光 -->
          <stop offset="0" stop-color="#f4ead0" />
          <!-- 用途：建立白点主体；内容：米白色中间色 -->
          <stop offset=".66" stop-color="#d9ccaa" />
          <!-- 用途：模拟白点凹槽；内容：灰褐色边沿 -->
          <stop offset="1" stop-color="#8b8167" />
        </radialGradient>
      </defs>
      <!-- 用途：拉开上下点阵与中缝的距离；内容：12px留白中央的细刻线 -->
      <!-- 【补充说明】上条为旧版间隔块说明；当前按固定坐标对称排布，中缝两侧各留10单位至最近圆点边缘。 -->
      <!-- 用途：保留骨牌上下两半的视觉分隔；内容：金灰色细线 -->
      <path class="pj-divider" d="M11 67H59" stroke="#81704e" stroke-opacity=".65" stroke-width=".75" />
      <!-- 用途：组织骨牌上下点阵并刻出中缝；内容：1到6点的3×3位置 -->
      <g v-for="(count, half) in [tile.top, tile.bottom]" :key="half" class="pj-half">
        <!-- 用途：在固定格位居中绘制点阵；内容：上下两半各自的圆点，不改变点数排列 -->
        <!-- 用途：显示凹刻红白圆点；内容：1点和4点为红色，其余为象牙白，空位保留点阵位置 -->
        <circle v-for="position in dots[count]" :key="position" v-bind="pipPosition(position, half)" r="6" :fill="`url(#${pipFillId}-${count === 1 || count === 4 ? 'red' : 'white'})`" stroke="#020503" stroke-width=".75" :data-pip="count === 1 || count === 4 ? 'red' : 'white'" />
      </g>
    </svg>
    <!-- 用途：发牌期间统一遮住牌面；内容：金色装饰印记，不泄露骨牌身份 -->
    <span v-else class="m-auto border border-solid border-#9b8454/70 px-2 py-1 font-serif text-7 text-#c4a76d" aria-hidden="true">{{ hidden ? '牌' : '九' }}</span>
  </div>
</template>
