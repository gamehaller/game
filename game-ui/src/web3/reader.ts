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
    // ethers 预设替每个请求加 `cache: 'no-cache'`，浏览器会因此每次都重送跨网域预检；
    // `skipFetchSetup` 只是不加这些，改用 fetch 的预设值（POST 的回应本来就不会被快取）。
    reader = new ethers.providers.StaticJsonRpcProvider({ url, skipFetchSetup: true }, chainId);
    reader.pollingInterval = 1000;
    readerKey = key;
  }
  return reader;
}
