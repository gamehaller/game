import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { FieldToken } from '@/components/GameTokenField/index.vue';
import type { HouseGameController } from '@/composables/useHouseGame';

/**
 * 【补充说明】开奖类游戏（牌九、猜正反、幸运数字、骰宝）的代币抽屉清单。
 * 使用说明：HouseGameWallet 与下注设置抽屉共用；未开放的照样列出但停用，玩家才知道那一枚不是漏掉而是没开。
 */
export function useHouseFieldTokens(game: HouseGameController) {
  const { t } = useI18n();
  function balanceText(address: string): string {
    if (!game.account) return `${t('余额')} —`;
    const amount = game.state.tokenBalances[address.toLowerCase()];
    if (amount === null) return t('余额查询失败');
    return amount === undefined ? `${t('余额')} …` : `${t('余额')} ${amount} ${game.tokenLabel(address)}`;
  }
  return computed<FieldToken[]>(() => game.state.tokens.map(token => ({
    address: token.address,
    label: token.label,
    balance: balanceText(token.address),
    disabled: game.state.allowedTokens[token.address.toLowerCase()] === false,
  })));
}
