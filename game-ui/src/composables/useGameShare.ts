import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { show_popup } from '@/pop_components';
import { loadPng } from '@/utils';

/**
 * 【补充说明】分享三件事（合作平台 / 复制地址 / 系统分享）抽出来共用。
 * 使用说明：顶部的「更多」选单与剪刀石头布专用的分享按钮都走这里，分享文案与图只在这份表里维护。
 */
const shareMetadata: Record<string, { description: string; image: string }> = {
  home: { description: '分享游戏大厅简介', image: loadPng('lobby_a1_poker_coming_soon') },
  singlePlayer: { description: '分享单人游戏简介', image: loadPng('lobby_a1_header_ornament') },
  niuniuHome: { description: '经典斗牛，马上开局', image: loadPng('lobby_a1_bull') },
  rockPaperScissors: { description: '经典玩法', image: loadPng('lobby_a1_scissors') },
  nineThirty: { description: '九点半，最高9点半', image: loadPng('lobby_a1_nine_point') },
  winGoDemo: { description: '幸运数字，轻松猜大小', image: loadPng('lobby_a1_lucky_number') },
  headsOrTails: { description: '抛硬币，猜正面还是反面', image: loadPng('lobby_a1_heads_tails') },
  k3Demo: { description: '经典骰宝玩法', image: loadPng('lobby_a1_dice') },
  blackjack: { description: '二十一点，体验经典牌局', image: loadPng('lobby_a1_blackjack') },
  fruitMachine: { description: '四喜送福，开火车连奖', image: loadPng('lobby_a1_fruit_machine') },
  paiGow: { description: '两张定胜负，体验小牌九', image: loadPng('lobby_a1_pai_gow') },
  threeCard: { description: '三张决胜，暗牌加注斗智', image: loadPng('lobby_a1_poker_coming_soon') },
};

/**
 * 【补充说明】合作平台的显示名称：`VITE_PARTNER_SHARE_NAME` 可以是纯文字，或按语系的 JSON
 *   （如 `{"zh-cn":"…","en-us":"…"}`，缺的语系用 zh-cn）。
 */
function partnerName(locale: string): string {
  const raw = import.meta.env.VITE_PARTNER_SHARE_NAME?.trim() || '';
  if (!raw.startsWith('{')) return raw;
  try {
    const names = JSON.parse(raw) as Record<string, string>;
    return names[locale] || names['zh-cn'] || Object.values(names)[0] || '';
  } catch {
    return '';
  }
}

export function useGameShare() {
  const { t, locale } = useI18n();
  const router = useRouter();

  const shareTitle = computed(() => {
    const titleKey = router.currentRoute.value.meta.i18nTitleKey;
    return typeof titleKey === 'string' ? t(titleKey) : t('游戏大厅');
  });
  const currentShareMetadata = computed(() => {
    const routeName = router.currentRoute.value.name;
    return (typeof routeName === 'string' && shareMetadata[routeName]) || shareMetadata.home!;
  });
  const shareDescription = computed(() => t(currentShareMetadata.value.description));

  /** 在安全上下文剪贴板不可用时，回退到浏览器复制命令。 */
  async function copyText(value: string) {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }
    const field = document.createElement('textarea');
    field.value = value;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    if (!copied) throw new Error('无法复制游戏链接');
  }

  /** 用应用现有轻提示反馈分享结果。 */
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

  async function copyGameAddress() {
    try {
      await copyText(window.location.href);
      notify(t('游戏链接已复制'));
    } catch {
      notify(t('分享失败，请重试'));
    }
  }

  /** 跳到合作平台的通用游戏分享页；平台根地址按 Vite 构建环境配置。 */
  function shareToPartner() {
    try {
      const baseUrl = import.meta.env.VITE_PARTNER_SHARE_BASE_URL?.trim();
      if (!baseUrl) {
        notify(t('分享失败，请重试'));
        return;
      }
      const destination = new URL(`${baseUrl.replace(/\/+$/, '')}/share/game`);
      if (import.meta.env.DEV || import.meta.env.MODE === 'pre') {
        destination.searchParams.set('showVConsole', 'true');
      }
      destination.searchParams.set('title', shareTitle.value);
      destination.searchParams.set('description', shareDescription.value);
      destination.searchParams.set('image', currentShareMetadata.value.image);
      destination.searchParams.set('url', window.location.href);
      window.open(destination.toString(), '_blank', 'noopener,noreferrer');
    } catch {
      notify(t('分享失败，请重试'));
    }
  }

  /** 将当前游戏深链交给系统分享面板；不支持或分享失败时提示，不自动改做复制。 */
  async function shareGame() {
    const url = window.location.href;
    if (!navigator.share) { notify(t('此设备不支持系统分享')); return; }
    try { await navigator.share({ title: document.title, url }); }
    catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) notify(t('分享失败，请重试')); }
  }

  /** 没配合作平台地址与名称（如通用包）就不显示这个选项。 */
  const canShareToPartner = Boolean(import.meta.env.VITE_PARTNER_SHARE_BASE_URL?.trim() && partnerName('zh-cn'));
  const shareToPartnerLabel = computed(() => t('分享到{name}', { name: partnerName(locale.value) }));
  return { canShareToPartner, copyGameAddress, shareToPartner, shareToPartnerLabel, shareGame };
}
