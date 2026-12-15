import { ethers } from 'ethers';
import type { HouseGameKind } from '@/type/houseGame';
import { isLockedBuild, requireRuntimeRouter } from '@/web3/runtimeConfig';

export function getHouseRouter(kind: HouseGameKind): string {
  if (!isLockedBuild) {
    const query = new URLSearchParams(window.location.search).get('router');
    if (query && ethers.utils.isAddress(query)) return ethers.utils.getAddress(query);
    try {
      const custom = JSON.parse(localStorage.getItem(`${kind}_v2_settings`) || '{}').router;
      if (custom && ethers.utils.isAddress(custom)) return ethers.utils.getAddress(custom);
    } catch { /* use the deployment configuration */ }
  }
  return requireRuntimeRouter(kind);
}
