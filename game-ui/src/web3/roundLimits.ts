import type { ethers } from 'ethers';

export const ACTIVE_ROUND_LIMIT_KEY = '进行中的对局已达上限，请等结算后再开新局';

export async function assertCanCreateRound(game: ethers.Contract, account: string): Promise<void> {
  const [max, page] = await Promise.all([
    game.maxPlayerActiveRounds(),
    game.getPlayerActiveRoundsPage(account, 0, 0),
  ]);
  if (page.total.gte(max)) throw new Error(ACTIVE_ROUND_LIMIT_KEY);
}
