import { ethers } from 'ethers';
import { getRuntimeChainId, getRuntimeReadRpcUrl } from './runtimeConfig';

let reader: ethers.providers.StaticJsonRpcProvider | undefined;
let readerKey = '';

/** Reads and receipt polling use the deployment RPC, independently of wallet block caches. */
export function getGameReader(fallbackRpc?: string): ethers.providers.StaticJsonRpcProvider {
  const url = getRuntimeReadRpcUrl(fallbackRpc);
  const chainId = getRuntimeChainId();
  const key = `${chainId}:${url}`;
  if (!reader || readerKey !== key) {
    reader = new ethers.providers.StaticJsonRpcProvider(url, chainId);
    reader.pollingInterval = 1000;
    readerKey = key;
  }
  return reader;
}
