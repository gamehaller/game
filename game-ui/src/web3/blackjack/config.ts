import { ethers } from 'ethers';
import { isLockedBuild, requireRuntimeRouter } from '@/web3/runtimeConfig';

/**
 * 【补充说明】二十一点 router 地址。
 * 使用说明：顺序与其他 V2 游戏一致：网址 `?router=` → 设置里填的地址 → `config.json`
 *   的 `routersV2.blackjack`。主网包与通用包不接受覆盖，避免把真钱打到别人的合约。
 */
export function getBlackjackRouter(): string {
  if (!isLockedBuild) {
    const query = new URLSearchParams(window.location.search).get('router');
    if (query && ethers.utils.isAddress(query)) return ethers.utils.getAddress(query);
    try {
      const custom = JSON.parse(localStorage.getItem('blackjack_v2_settings') || '{}').router;
      if (custom && ethers.utils.isAddress(custom)) return ethers.utils.getAddress(custom);
    } catch { /* use the deployment configuration */ }
  }
  return requireRuntimeRouter('blackjack');
}
