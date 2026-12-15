import { useWeb3WalletStore } from '@/store';
import {
  adoptNineThirtyPending, dropNineThirtyPending, loadNineThirtyVault,
} from '@/web3/nineThirty/vault';
import {
  createNineThirtyReader, getNineThirtyGameReader, nineThirtyRoundIdFromReceipt,
} from '@/web3/nineThirty/contract';
import { ensureNineThirtyConfig } from '@/web3/nineThirty/config';

export async function recoverNineThirtyPendingEvent(): Promise<void> {
  await ensureNineThirtyConfig();
  const account = useWeb3WalletStore().walletAddress;
  if (!account) return;
  const provider = await createNineThirtyReader();
  const game = await getNineThirtyGameReader(provider);
  const vault = loadNineThirtyVault(account);
  for (const pending of [...vault.pending]) {
    try {
      if (pending.txHash) {
        const receipt = await provider.getTransactionReceipt(pending.txHash);
        if (receipt?.status === 1) {
          adoptNineThirtyPending(account, pending.commitment, nineThirtyRoundIdFromReceipt(receipt, game), receipt.blockNumber);
        } else if (receipt) {
          // 交易确定失败（status 0）：保证金没被扣，seed 不必留。
          dropNineThirtyPending(account, pending.commitment);
        }
        continue;
      }
      const head = await provider.getBlockNumber();
      const roundCreated = game.filters.RoundCreated;
      if (!roundCreated) continue;
      const filter = roundCreated(null, account);
      const logs = await game.queryFilter(filter, Math.max(0, head - 5000), head);
      for (const log of logs) {
        const id = log.args?.id?.toString();
        if (!id) continue;
        const onChain = await game.getRoundCommitment(id, account);
        if (String(onChain).toLowerCase() === pending.commitment.toLowerCase()) {
          adoptNineThirtyPending(account, pending.commitment, id, log.blockNumber);
          break;
        }
      }
    } catch (error) {
      console.warn('[nine-thirty] recover pending', error);
    }
  }
}
