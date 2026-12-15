import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { ethers } from 'ethers';
import { buildGameConfig } from '../deploy/game-config.mjs';

const BSC_ROUTER = '0xFc62c07A0118798f5491e22849450CDa14683214';
const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const NATIVE = ethers.constants.AddressZero;

const transpile = (file) => ts.transpileModule(fs.readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('import.meta.env', '__env'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
/** 自家发布包的链设定（src/web3/ownChain.ts），自家包的测试照它比对。 */
const OWN = (() => { const module = { exports: {} }; vm.runInNewContext(transpile('../src/web3/ownChain.ts'), { module, exports: module.exports }); return module.exports; })();

/** 依发布包 MODE 载入 runtimeConfig.ts；fetch 回传指定的 config.json，链上 symbol() 一律回 TT。 */
function loadRuntime(mode, config, symbolCalls = []) {
  const module = { exports: {} };
  const fakeEthers = {
    ...ethers,
    providers: { StaticJsonRpcProvider: class { constructor(url, chainId) { this.url = url; this.chainId = chainId; } } },
    Contract: class { constructor(address) { this.address = address; } symbol() { symbolCalls.push(this.address); return Promise.resolve('TT'); } },
  };
  const fetch = async () => (config === null
    ? { ok: false, status: 404 }
    : { ok: true, json: async () => JSON.parse(JSON.stringify(config)) });
  vm.runInNewContext(transpile('../src/web3/runtimeConfig.ts'),
    { module, exports: module.exports, require: (name) => (name.endsWith('ownChain') ? OWN : { ethers: fakeEthers }), __env: { MODE: mode }, fetch, setTimeout, Number, Promise, URL });
  return module.exports;
}

test('hall build accepts the deploy-page config: any chain, address-string tokens get on-chain labels', async () => {
  const calls = [];
  const runtime = loadRuntime('hall', { chainId: 56, rpcUrl: 'https://bsc.example', routersV2: { coin: BSC_ROUTER, zhajinhua: BSC_ROUTER }, tokens: [NATIVE, TOKEN] }, calls);
  await runtime.loadGameRuntimeConfig();
  assert.equal(runtime.isLockedBuild, true);
  assert.equal(runtime.getRuntimeChainId(), 56);
  assert.equal(runtime.getRuntimeChainName('x'), 'BNB Smart Chain');
  assert.equal(runtime.getRuntimeNativeSymbol(), 'BNB');
  assert.equal(runtime.getRuntimeReadRpcUrl(), 'https://bsc.example');
  assert.equal(runtime.getRuntimeExplorerUrl('https://scan.example'), '');
  assert.equal(runtime.isRuntimeGameAvailable('coin'), true);
  assert.equal(runtime.isRuntimeGameAvailable('dice'), false);
  assert.deepEqual(JSON.parse(JSON.stringify(runtime.getRuntimeStakeTokens([]))), [{ address: NATIVE, label: 'BNB' }, { address: TOKEN, label: 'TT' }]);
  assert.deepEqual(calls, [TOKEN]);
});

test('hall build: optional fields win, null tokens (webserver without GAME_TOKENS) mean native coin only', async () => {
  const runtime = loadRuntime('hall', { chainId: 777777, chainName: 'My Chain', nativeSymbol: 'MYC', explorerUrl: 'https://scan.example/', rpcUrl: 'https://rpc.example', routersV2: { fruit: BSC_ROUTER }, tokens: null });
  await runtime.loadGameRuntimeConfig();
  assert.equal(runtime.getRuntimeChainName('x'), 'My Chain');
  assert.equal(runtime.getRuntimeExplorerUrl('x'), 'https://scan.example');
  assert.deepEqual(JSON.parse(JSON.stringify(runtime.getRuntimeStakeTokens([{ address: TOKEN, label: 'TT' }]))), [{ address: NATIVE, label: 'MYC' }]);
});

test('hall build without config.json: every game unavailable, no own-testnet fallback', async () => {
  const runtime = loadRuntime('hall', null);
  await runtime.loadGameRuntimeConfig();
  assert.equal(runtime.getRuntimeChainId(), 0);
  assert.equal(runtime.isRuntimeGameAvailable('coin'), false);
  assert.throws(() => runtime.getRuntimeWalletRpc(), /暂未开放/);
  assert.throws(() => runtime.requireRuntimeRouter('coin'), /暂未开放/);
});

// 只有带自家主网的版本才有自家包可测（公开版的 ownChain 没有内建链）。
test('own builds keep their rules: mainnet pins its chain, pre keeps object tokens and testnet fallbacks', { skip: !(OWN.OWN_MAINNET.chainId > 0) }, async () => {
  const mainnet = loadRuntime('production', { chainId: 56, rpcUrl: 'https://bsc.example', routersV2: { coin: BSC_ROUTER } });
  await mainnet.loadGameRuntimeConfig();
  assert.equal(mainnet.getRuntimeChainId(), OWN.OWN_MAINNET.chainId);
  assert.equal(mainnet.isRuntimeGameAvailable('coin'), false);

  const calls = [];
  const ownTokens = [{ address: NATIVE, label: OWN.OWN_TESTNET.symbol }, ...OWN.OWN_EXTRA_TOKENS];
  const pre = loadRuntime('pre', { chainId: OWN.OWN_TESTNET.chainId, rpcUrl: OWN.OWN_TESTNET.rpc, routersV2: { coin: BSC_ROUTER }, tokens: ownTokens }, calls);
  await pre.loadGameRuntimeConfig();
  assert.equal(pre.isLockedBuild, false);
  assert.equal(pre.getRuntimeNativeSymbol(), OWN.OWN_TESTNET.symbol);
  assert.equal(pre.getRuntimeExplorerUrl('https://scan.example/'), 'https://scan.example');
  assert.deepEqual([...pre.getRuntimeStakeTokens([]).map(item => item.label)], ownTokens.map(item => item.label));
  assert.deepEqual(calls, []);
});

test('deploy env: GAME_CONFIG or webserver-style GAME_* variables, invalid values rejected', () => {
  assert.equal(buildGameConfig({}), null);
  const whole = { chainId: 56, rpcUrl: 'https://bsc.example', routersV2: { coin: BSC_ROUTER }, tokens: [NATIVE], chainName: 'BSC' };
  assert.deepEqual(buildGameConfig({ GAME_CONFIG: JSON.stringify(whole) }), whole);
  assert.deepEqual(buildGameConfig({ GAME_CHAIN_ID: '56', GAME_RPC_URL: 'https://bsc.example', GAME_ROUTER_V2_COIN: BSC_ROUTER, GAME_TOKENS: `${NATIVE}, ${TOKEN}`, GAME_NATIVE_SYMBOL: 'BNB' }),
    { chainId: 56, rpcUrl: 'https://bsc.example', routersV2: { coin: BSC_ROUTER }, tokens: [NATIVE, TOKEN], nativeSymbol: 'BNB' });
  assert.throws(() => buildGameConfig({ GAME_CONFIG: '{oops' }), /不是有效的 JSON/);
  assert.throws(() => buildGameConfig({ GAME_CHAIN_ID: '56', GAME_ROUTER_V2_COIN: '0x1234' }), /rpcUrl[\s\S]*routersV2\.coin/);
});
