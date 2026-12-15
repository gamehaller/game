import { ethers } from 'ethers';

/**
 * 【补充说明】游戏钱包私钥推导（文件、变量名用 shadow，界面一律称「游戏钱包」）。
 *
 * 用途：由主钱包对一段固定讯息的签章推导出浏览器里的 gas 钱包。
 * 使用场景：`shadowWallet/index` 开启钱包时；只在第一次需要签章。
 * 使用说明：讯息与推导步骤一个字都不能改，否则同一位玩家会得到不同的游戏钱包地址，
 *   里面的游戏手续费就再也找不回来（换装置、清资料后也靠这段讯息还原）。
 */

/** secp256k1 的群阶 n。 */
const SECP256K1_N = ethers.BigNumber.from('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');

/** 推导用的固定后缀；与讯息同样不可更改。 */
const KEY_SUFFIX = 'shadow-wallet/v1';

/** EIP-7702 委派帐户的 code 前缀；这种地址仍是 EOA，可以签章。 */
const EIP7702_PREFIX = '0xef0100';

/** 签章无法用于推导（合约钱包、ERC-6492 包装等），呼叫方应改用「仅限此装置」的随机私钥。 */
export class NotEoaSignatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotEoaSignatureError';
  }
}

/** 玩家在钱包里拒绝签章。 */
export class SignatureRefusedError extends Error {
  readonly code = 'SIGN_REFUSED';
  constructor(message = '需要签章才能建立游戏钱包') {
    super(message);
    this.name = 'SignatureRefusedError';
  }
}

/**
 * 【补充说明】取得推导讯息用的 domain / URI。
 * 使用说明：非 http(s)（file://、app 容器）一律当成 localhost，否则换个容器就换一把钱包。
 */
export function shadowWalletOrigin(): { domain: string; uri: string } {
  if (typeof window === 'undefined' || !/^https?:$/.test(window.location.protocol)) {
    return { domain: 'localhost', uri: 'http://localhost' };
  }
  return { domain: window.location.host, uri: window.location.origin };
}

/**
 * 【补充说明】组出游戏钱包的 EIP-4361（SIWE）签章讯息。
 * 使用说明：这段文字会出现在钱包的签名画面，**一个字都不能改**。
 */
export function shadowWalletMessage(params: { domain: string; uri: string; account: string; chainId: number }): string {
  return `${params.domain} wants you to sign in with your Ethereum account:\n${ethers.utils.getAddress(params.account)}\n\n`
    + 'Create the game shadow wallet for this site. This signature does not authorize any transfer or transaction.\n\n'
    + `URI: ${params.uri}\nVersion: 1\nChain ID: ${params.chainId}\nNonce: shadowwalletv1\nIssued At: 2026-01-01T00:00:00.000Z`;
}

/**
 * 【补充说明】由签章推导私钥：low-s 正规化 → 验 ecrecover → keccak256(r‖s‖"shadow-wallet/v1")。
 * @throws NotEoaSignatureError 签章不是 65 bytes，或 recover 不回主钱包地址。
 */
export function deriveShadowKey(message: string, signature: string, account: string): string {
  const bytes = ethers.utils.arrayify(signature);
  if (bytes.length !== 65) throw new NotEoaSignatureError('not a 65-byte EOA signature');

  const r = ethers.utils.hexlify(bytes.slice(0, 32));
  let s = ethers.BigNumber.from(ethers.utils.hexlify(bytes.slice(32, 64)));
  let v = bytes[64]! < 27 ? bytes[64]! + 27 : bytes[64]!;
  // low-s：同一笔签章在 s 与 n−s 两种表示下都有效，固定取低的那个，推导才有确定性。
  if (s.gt(SECP256K1_N.div(2))) {
    s = SECP256K1_N.sub(s);
    v = v === 27 ? 28 : 27;
  }
  const sig = { r, s: ethers.utils.hexZeroPad(s.toHexString(), 32), v };
  if (ethers.utils.recoverAddress(ethers.utils.hashMessage(message), sig).toLowerCase() !== account.toLowerCase()) {
    throw new NotEoaSignatureError('signature does not recover to the main wallet');
  }

  // v 不参与推导：它只是 recovery id，不同钱包可能给不同的表示。
  let key = ethers.utils.keccak256(ethers.utils.concat([sig.r, sig.s, ethers.utils.toUtf8Bytes(KEY_SUFFIX)]));
  while (ethers.BigNumber.from(key).isZero() || ethers.BigNumber.from(key).gte(SECP256K1_N)) {
    key = ethers.utils.keccak256(key);
  }
  return key;
}

/**
 * 【补充说明】判断主钱包能不能用来推导（合约钱包不行）。
 * 使用说明：EIP-7702 委派（code 以 0xef0100 开头）仍是 EOA，可以签。
 */
export function canDeriveFromAccount(code: string): boolean {
  if (!code || code === '0x') return true;
  return code.toLowerCase().startsWith(EIP7702_PREFIX);
}

/** 产生「仅限此装置」的随机私钥（合约钱包或签章无法推导时用）。 */
export function randomShadowKey(): string {
  return ethers.utils.hexlify(ethers.utils.randomBytes(32));
}
