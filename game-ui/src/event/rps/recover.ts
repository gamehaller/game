import { useWeb3WalletStore } from '@/store';
import {
  adoptRpsPending,
  createRpsReader,
  dropRpsPending,
  getRpsGameReader,
  loadRpsVault,
  roundIdFromReceipt,
} from '@/web3/rps';

/**
 * 【补充说明】恢复「确认中」的 pending：用收据或近期 `RoundCreated` 日志绑定 roundId 与开局区块。
 *
 * 用途：开局交易送出后、钱包回传前关页时，局可能已经开了；重开页面要找回局号才能自动开牌。
 * 使用场景：`views/rockPaperScissors` 连接钱包后、打开「我的对局」时。
 * 使用说明：有 txHash 就查回执；没有就用 `RoundCreated(creator = 自己)` 的日志比对 commitment。
 */
export async function recoverRpsPendingEvent(): Promise<void> {
  const account = useWeb3WalletStore().walletAddress;
  if (!account) return;
  const provider = createRpsReader();
  const game = getRpsGameReader(provider);
  const vault = loadRpsVault(account);

  for (const pending of [...vault.pending]) {
    try {
      if (pending.txHash) {
        const receipt = await provider.getTransactionReceipt(pending.txHash);
        if (receipt?.status === 1) {
          adoptRpsPending(account, pending.commitment, roundIdFromReceipt(receipt, game), receipt.blockNumber);
        } else if (receipt) {
          // 交易确定失败（status 0）：押注没被扣，seed 不必留。
          dropRpsPending(account, pending.commitment);
        }
        continue;
      }

      const head = await provider.getBlockNumber();
      const from = Math.max(0, head - 5000);
      const roundCreated = game.filters.RoundCreated;
      if (!roundCreated) continue;
      const logs = await game.queryFilter(roundCreated(null, account), from, head);
      for (const log of logs) {
        const id = log.args?.id?.toString();
        if (!id) continue;
        const onChain = await game.getRoundCommitment(id, account);
        if (String(onChain).toLowerCase() === pending.commitment.toLowerCase()) {
          adoptRpsPending(account, pending.commitment, id, log.blockNumber);
          break;
        }
      }
    } catch (error) {
      console.warn('[rps] recover pending', error);
    }
  }
}
