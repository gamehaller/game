import { ethers } from 'ethers';

export async function preferredActiveRound(game: ethers.Contract, account: string, rounds: Record<string, { finished?: boolean; seed?: string }>): Promise<string | undefined> {
  const local = Object.keys(rounds).filter(id => !rounds[id]?.finished);
  let active: string[] = [];
  try { active = Array.from(await game.getPlayerActiveRounds(account), String); } catch { /* local recovery still works during RPC failures */ }
  return active.find(id => rounds[id]?.seed) || active[0] || local[0];
}

/** Keep ambiguous sends recoverable; only discard a seed when failure is certain. */
export function definitelyFailed(error: unknown, hash?: string): boolean {
  const err = error as { code?: string | number; receipt?: { status?: number }; error?: { code?: number }; info?: { error?: { code?: number } } };
  if (err?.receipt?.status === 0) return true;
  return !hash && (err?.code === 4001 || err?.code === 'ACTION_REJECTED' || err?.error?.code === 4001 || err?.info?.error?.code === 4001 || err?.code === 'CALL_EXCEPTION');
}
