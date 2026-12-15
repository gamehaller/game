import { ethers } from 'ethers';
import { getGameReader } from './reader';
import { wallet } from './wallet';
import { RPS_ERC20_ABI } from './rps/abi';
import { isOfficialRuntimeRouter } from './runtimeConfig';

/** Official routers use the documented batch allowance; overrides receive only this stake. */
export async function ensureGameAllowance(token: string, router: string, account: string, amount: ethers.BigNumber): Promise<boolean> {
  if (token.toLowerCase() === ethers.constants.AddressZero) return false;
  const erc20 = new ethers.Contract(token, RPS_ERC20_ABI, getGameReader());
  const allowance: ethers.BigNumber = await erc20.allowance(account, router);
  if (allowance.gte(amount)) return false;
  const official = isOfficialRuntimeRouter(router);
  const decimals = await erc20.decimals();
  const batch = ethers.BigNumber.from(100000).mul(ethers.BigNumber.from(10).pow(Number(decimals)));
  const target = official && batch.gt(amount) ? batch : amount;
  if (!allowance.isZero()) {
    try { await erc20.callStatic.approve!(router, target, { from: account }); }
    catch { await revokeGameAllowance(token, router); }
  }
  await wallet.writeContract({ account, address: token, abi: RPS_ERC20_ABI, method: 'approve', args: [router, target] });
  return true;
}

export async function revokeGameAllowance(token: string, router: string): Promise<void> {
  await wallet.writeContract({ address: token, abi: RPS_ERC20_ABI, method: 'approve', args: [router, 0] });
}
