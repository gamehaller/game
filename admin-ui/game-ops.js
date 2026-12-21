// Shared by deploy.html and admin.html (operator pages for the V2 games, SPEC.md §5, §7.2).
// Pure static: no webserver, no config.json; works from any static host or file://.
// Needs window.ethers (v6). Exposes window.GameOps.
(function () {
  "use strict";
  const { ethers } = window;
  const NATIVE = ethers.ZeroAddress;

  // kind = GameFactory.GameKind. id = version() game id without "game." (releases.json key).
  // impl = contract name in game-v2-bytecode.js. revealWindow: false = the impl has no
  // revealWindow() (no V1 ABI to stay compatible with). multiplierBps: what deploy.html sets
  // right after initialize() when the operator's odds differ from the impl's default.
  const GAMES = [
    { key: "ssp", id: "scissor-stone-paper", kind: 0, name: "剪刀石头布", type: "battle", impl: "ScissorStonePaperV2Impl", page: "ssp.html" },
    { key: "ninehalf", id: "nine-and-half", kind: 1, name: "九点半", type: "battle", impl: "NineAndHalfV2Impl", page: "ninehalf.html" },
    { key: "coin", id: "guess-coin", kind: 2, name: "猜正反", type: "draw", impl: "GuessCoinV2Impl", page: "coin.html", roundDuration: 30, betCutoff: 5, maxRevealWindow: 1800 },
    { key: "lucky", id: "lucky-number", kind: 3, name: "幸运数字", type: "draw", impl: "LuckyNumberV2Impl", page: "lucky.html", roundDuration: 180, betCutoff: 15, maxRevealWindow: 1800 },
    { key: "dice", id: "sic-bo", kind: 4, name: "骰宝", type: "draw", impl: "SicBoV2Impl", page: "dice.html", roundDuration: 300, betCutoff: 15, maxRevealWindow: 1800 },
    { key: "blackjack", id: "blackjack", kind: 5, name: "二十一点", type: "blackjack", impl: "BlackjackV2Impl", page: "blackjack.html" },
    { key: "paigow", id: "pai-gow", kind: 6, name: "牌九", type: "draw", impl: "PaiGowV2Impl", page: "paigow.html", roundDuration: 30, betCutoff: 5, revealWindow: false, multiplierBps: 19400 },
    { key: "fruit", id: "fruit-machine", kind: 7, name: "经典水果机", type: "fruit", impl: "FruitMachineV2Impl", page: "fruit.html" },
    // hold: not offered on deploy.html / config.html for now (waiting for the multiplayer version,
    // 2026-12-15); the contract stays and admin.html still manages deployed routers. ?all=1 shows it.
    { key: "zhajinhua", id: "zha-jin-hua", kind: 8, name: "炸金花", type: "zjh", impl: "ZhaJinHuaV2Impl", page: "zhajinhua.html", hold: true },
    { key: "niuniu", id: "niuniu", kind: 9, name: "斗牛", type: "niuniu", impl: "NiuniuV2Impl", page: "niuniu.html" },
  ];
  const BATTLE_LIMITS = { maxRevealWindow: 600, maxJoinWindow: 7 * 86400, maxPlayerActiveRounds: 100 };
  const DRAW_LIMITS = { maxRoundDuration: 86400, maxBetCutoff: 60 };
  const BLACKJACK_LIMITS = { maxActionWindow: 600 };

  // rpc: default for the generated config.json (the game wallet sends through it); the pages
  // themselves talk to the chain through the wallet. rpcs: well-known free public RPCs offered as
  // one-click choices for that field (checked 2026-12-15: answer eth_chainId and allow any origin).
  // Arbitrum is left out on purpose: its block.number is the L1 block, the draw games need L2 blocks.
  const CHAINS = {
    1: { name: "Ethereum", symbol: "ETH", rpc: "", explorer: "https://etherscan.io",
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://1rpc.io/eth", "https://eth.drpc.org"] },
    56: { name: "BNB Smart Chain", symbol: "BNB", rpc: "", explorer: "https://bscscan.com",
      rpcs: ["https://bsc-dataseed.bnbchain.org", "https://bsc-rpc.publicnode.com", "https://1rpc.io/bnb"] },
    137: { name: "Polygon", symbol: "POL", rpc: "", explorer: "https://polygonscan.com",
      rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org"] },
    8453: { name: "Base", symbol: "ETH", rpc: "", explorer: "https://basescan.org",
      rpcs: ["https://mainnet.base.org", "https://base-rpc.publicnode.com", "https://base.drpc.org"] },
    10: { name: "OP Mainnet", symbol: "ETH", rpc: "", explorer: "https://optimistic.etherscan.io",
      rpcs: ["https://mainnet.optimism.io", "https://optimism-rpc.publicnode.com"] },
    43114: { name: "Avalanche C-Chain", symbol: "AVAX", rpc: "", explorer: "https://snowtrace.io",
      rpcs: ["https://api.avax.network/ext/bc/C/rpc", "https://avalanche-c-chain-rpc.publicnode.com"] },
    11155111: { name: "Sepolia", symbol: "ETH", rpc: "", explorer: "https://sepolia.etherscan.io",
      rpcs: ["https://ethereum-sepolia-rpc.publicnode.com", "https://sepolia.drpc.org"] },
    97: { name: "BNB Smart Chain Testnet", symbol: "tBNB", rpc: "", explorer: "https://testnet.bscscan.com",
      rpcs: ["https://data-seed-prebsc-1-s1.bnbchain.org:8545", "https://bsc-testnet-rpc.publicnode.com"] },
    31337: { name: "Anvil", symbol: "ETH", rpc: "" },
  };
  // The operator pages' only direct calls to a node (deploy and admin read and send through the
  // wallet): which chain an RPC URL serves, asked the way the game page will (a browser fetch, so a
  // node without CORS fails here too). Cached per URL: { chainId, genesis } (genesis: block 0's
  // hash, lowercase, or null when the node would not say) or { error }.
  const rpcChecks = new Map();
  function rpcChainId(url) {
    if (!rpcChecks.has(url)) {
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
      const call = (id, method, params) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, signal: ctl.signal,
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) }).then((r) => r.json());
      rpcChecks.set(url, Promise.all([call(1, "eth_chainId", []), call(2, "eth_getBlockByNumber", ["0x0", false]).catch(() => null)])
        .then(([j, b]) => (j && j.result ? { chainId: Number(j.result), genesis: hashOf(b?.result) } : { error: j?.error?.message || "没有回传 chain id" }))
        .catch((e) => ({ error: e.name === "AbortError" ? "逾时" : "浏览器连不上（网址错误，或节点不允许跨网域调用）" }))
        .finally(() => clearTimeout(timer)));
    }
    return rpcChecks.get(url);
  }
  const hashOf = (b) => (b && typeof b.hash === "string" && /^0x[0-9a-f]{64}$/i.test(b.hash) ? b.hash.toLowerCase() : null);
  // Block 0's hash as the wallet's node (or the read-only page's RPC) has it, or null: what tells two
  // chains with the same chain id apart. Asked twice (wallet nodes fail a read now and then); a hash
  // is cached per provider, a failure is asked again next time.
  const genesisCache = new WeakMap();
  function genesisOf(provider) {
    if (!genesisCache.has(provider)) {
      const ask = () => provider.send("eth_getBlockByNumber", ["0x0", false]).then(hashOf, () => null);
      const p = ask().then((h) => h || ask()).then((h) => { if (!h) genesisCache.delete(provider); return h; });
      genesisCache.set(provider, p);
    }
    return genesisCache.get(provider);
  }
  // A problem with rpc for chainId, as one sentence (null when it serves that chain). genesis: the
  // wallet's block 0 hash; when given, the RPC must have the same one (another chain may use the
  // same id). Without it only the chain id is compared.
  function rpcProblem(res, chainId, genesis) {
    if (res.error) return `这个 RPC 无法使用：${res.error}。游戏页的游戏钱包也会连不上，请换一个。`;
    if (res.chainId !== Number(chainId)) {
      const c = CHAINS[res.chainId];
      return `这个 RPC 是 chain ${res.chainId}${c ? `（${c.name}）` : ""}，不是 chain ${Number(chainId)}：游戏页会读不到合约。请换成 chain ${Number(chainId)} 的 RPC。`;
    }
    if (genesis && !res.genesis) return `这个 RPC 读不到创世区块，无法确认它和钱包是同一条链。请换一个。`;
    if (genesis && res.genesis !== genesis) return `这个 RPC 也是 chain ${Number(chainId)}，但创世区块和钱包的节点不同：是另一条用同一个 chain id 的链，游戏页会读不到合约。请换成钱包这条链的 RPC。`;
    return null;
  }
  // Shows under an RPC field whether it serves chainId (and, with genesis, the wallet's chain);
  // reruns on every edit (call the returned function after setting the value from script).
  // genesis: a hash or a promise of one (genesisOf), or null.
  function watchRpc(input, chainId, el, genesis) {
    let seq = 0;
    const run = async () => {
      const url = input.value.trim(), my = ++seq;
      if (!/^https?:\/\//.test(url)) { el.textContent = ""; el.className = "hint"; return; }
      el.textContent = "正在确认这个 RPC 是哪条链…"; el.className = "hint";
      const [res, ref] = await Promise.all([rpcChainId(url), genesis]);
      if (my !== seq) return;
      const bad = rpcProblem(res, chainId, ref);
      el.textContent = bad || `✓ 这个 RPC 是 chain ${Number(chainId)}${ref ? "，和钱包是同一条链" : ""}`;
      el.className = bad ? "banner err" : "hint ok";
    };
    input.addEventListener("input", run);
    run();
    return run;  // for a value set by script (no input event)
  }

  // ---------- chain name, native symbol, explorer and a public RPC for any chain id ----------
  // CHAINS first; a chain not in it is looked up on Chainlist (chainid.network, one small file per
  // chain id). Chainlist is keyed by chain id alone and ids collide: chains of ours share their id
  // with other chains registered there, and a chain can be relaunched under its old id. So a chain
  // in CHAINS never asks Chainlist, and a Chainlist entry counts only once one of its RPCs answers
  // with this chain id and the same block 0 hash as the wallet. Pages put what the operator typed
  // and what this browser saved before these values.
  const CHAINLIST_URL = (id) => `https://chainid.network/chains/eip155-${Number(id)}.json`;
  const META_TTL = 7 * 86400e3; // a verified Chainlist result is reused this long (same block 0 only)
  // Auto-filled RPCs: https only (the game pages run on https), no http:, wss: or ${API_KEY} templates.
  const autoRpc = (u) => typeof u === "string" && /^https:\/\/\S+$/i.test(u) && !u.includes("${");
  const httpsUrl = (u) => (typeof u === "string" && /^https:\/\/\S+$/i.test(u) ? u.replace(/\/?#?$/, "") : undefined);
  const metas = new Map(); // chain id -> the last chainMeta result on this page

  // The Chainlist entry of a chain id: { name, symbol, explorer, rpcs }, null when Chainlist has no
  // such chain (404), undefined when it could not be asked (offline, timeout, bad reply).
  async function chainlistEntry(chainId) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 6000);
    try {
      const r = await fetch(CHAINLIST_URL(chainId), { signal: ctl.signal, cache: "no-cache" });
      if (r.status === 404) return null;
      if (!r.ok) return undefined;
      const j = await r.json();
      if (!j || Number(j.chainId) !== Number(chainId)) return undefined;
      return { name: typeof j.name === "string" ? j.name : undefined, symbol: typeof j.nativeCurrency?.symbol === "string" ? j.nativeCurrency.symbol : undefined,
        explorer: (Array.isArray(j.explorers) ? j.explorers : []).map((e) => httpsUrl(e?.url)).find(Boolean),
        rpcs: (Array.isArray(j.rpc) ? j.rpc : []).map((u) => (typeof u === "string" ? u : u?.url)).filter(autoRpc) };
    } catch { return undefined; } finally { clearTimeout(timer); }
  }
  // The first URL (in order) that serves chainId with block 0 = genesis; tried together, at most 8.
  async function firstSameChain(urls, chainId, genesis) {
    const list = [...new Set(urls.filter(autoRpc))].slice(0, 8);
    const res = await Promise.all(list.map((u) => rpcChainId(u)));
    return list.find((u, i) => !rpcProblem(res[i], chainId, genesis)) || null;
  }
  // { name, symbol, explorer, rpc, from, listed } for chainId; each value may be undefined.
  //   from: "builtin" (CHAINS), "chainlist" (verified as above) or null (nothing known).
  //   listed: for a chain not in CHAINS, true / false = Chainlist has / has no entry, null = could not ask.
  //   rpc: a checked https RPC, or null. genesis: the wallet's block 0 hash (genesisOf); without it
  //   no Chainlist entry can be verified, and a built-in RPC is checked by chain id only.
  async function chainMeta(chainId, { genesis = null } = {}) {
    const id = Number(chainId), c = CHAINS[id];
    let m;
    if (c) {
      m = { name: c.name, symbol: c.symbol, explorer: c.explorer, rpc: await firstSameChain([c.rpc, ...(c.rpcs || [])].filter(Boolean), id, genesis), from: "builtin", listed: undefined };
    } else {
      const key = `gameops_chainmeta:${id}`, saved = lsGet(key, null);
      // Reuse a recent verified result for the same chain while its RPC still checks out.
      if (genesis && saved && saved.genesis === genesis && Date.now() - saved.at < META_TTL && (await firstSameChain([saved.rpc], id, genesis)))
        m = { name: saved.name, symbol: saved.symbol, explorer: saved.explorer, rpc: saved.rpc, from: "chainlist", listed: true };
      else {
        const e = await chainlistEntry(id);
        const rpc = e && genesis ? await firstSameChain(e.rpcs, id, genesis) : null;
        if (rpc) {
          m = { name: e.name, symbol: e.symbol, explorer: e.explorer, rpc, from: "chainlist", listed: true };
          lsSet(key, { genesis, name: e.name, symbol: e.symbol, explorer: e.explorer, rpc, at: Date.now() });
        } else m = { rpc: null, from: null, listed: e === undefined ? null : !!e };
      }
    }
    metas.set(id, m);
    return m;
  }
  // Fills the RPC field and the display fields (chain name, native symbol, explorer) that are still
  // empty when chainMeta answers, and says under the RPC field when nothing usable was found. Nothing
  // is saved here (deploy.html saves only what is typed; config.html saves the config it produces).
  //   fields: { rpc, name, symbol, explorer } inputs; el: where to say what happened.
  //   Resolves to the chainMeta result after the fields are set.
  async function fillChainFields(chainId, provider, fields, el) {
    const empty = (i) => i && !i.value.trim();
    const want = empty(fields.rpc);
    if (want) { el.textContent = "正在查这条链的公开 RPC…"; el.className = "hint"; }
    const m = await chainMeta(chainId, { genesis: await genesisOf(provider) });
    for (const [k, v] of [["name", m.name], ["symbol", m.symbol], ["explorer", m.explorer]]) if (v && empty(fields[k])) fields[k].value = v;
    el.textContent = ""; el.className = "hint";
    if (m.rpc && empty(fields.rpc)) {
      fields.rpc.value = m.rpc;
      el.textContent = m.from === "chainlist" ? `已从 Chainlist 带入，并确认和钱包是同一条链。` : "";
      el.className = "hint ok";
    } else if (want && !m.rpc && m.from !== "builtin") {
      el.textContent = m.listed === false ? "这条链不在 Chainlist，请填节点服务商给的 https 网址与币名。"
        : m.listed ? "Chainlist 上这个 chain id 的 RPC 都连不上，或是另一条用同一个 chain id 的链，请填节点服务商给的 https 网址与币名。"
        : "查不到 Chainlist（网络问题），请填节点服务商给的 https 网址与币名。";
      el.className = "banner warn";
    }
    return m;
  }
  // The public-RPC choices under an RPC field: clicking one fills the input (and fires input);
  // Chainlist lists the rest for any chain id (pick one whose browser access works).
  function rpcPicks(el, chainId, input) {
    const c = CHAINS[chainId], list = [...new Set([c?.rpc, ...(c?.rpcs || [])].filter(Boolean))];
    const more = `<a href="https://chainlist.org/chain/${Number(chainId)}" target="_blank" rel="noopener">在 Chainlist 查这条链的更多 RPC</a>`;
    el.innerHTML = list.length ? `常用公开 RPC：${list.map((u) => `<button type="button" class="rpcpick mono" data-rpc="${esc(u)}">${esc(u.replace(/^https:\/\//, ""))}</button>`).join("")}${more}`
      : `这条链没有内建的公开 RPC：${more}，或填节点服务商给的网址。`;
    el.onclick = (e) => {
      const b = e.target.closest("[data-rpc]");
      if (!b) return;
      input.value = b.dataset.rpc;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
  }
  // Factories this page trusts without asking (their code equals the bundled GameFactory
  // apart from the metadata tail; any other address is still verified the same way before
  // use, verifyFactory). Since the
  // factory takes the impl as a deploy() argument it no longer depends on game versions:
  // one per chain. Add yours: { <chain id>: "0x…" }.
  const KNOWN_FACTORIES = {};
  // Earlier factories: only searched for GameDeployed (admin.html, and findImpl for deployed impls).
  const OLDER_FACTORIES = {};
  // Impls no GameDeployed names (still checked by code hash before use), per chain id.
  const KNOWN_IMPLS = {};
  const HISTORY = "0x0000F90827F1C53a10cb7A02335B175320002935"; // EIP-2935

  const FACTORY_ABI = [
    "function gameId(uint8 kind) view returns (bytes32)",
    "function deploy(uint8 kind, address impl, (bytes data, uint256 value)[] setup) payable returns (address router)",
    "event GameDeployed(uint8 indexed kind, address indexed router, address indexed owner, address implementation)",
  ];
  const ROUTER_ABI = [
    "function owner() view returns (address)",
    "function implementation() view returns (address)",
    "function transferOwnership(address newOwner)",
    "function upgradeTo(address newImplementation)",
  ];
  const VERSION_ABI = ["function version() view returns (bytes32 game, uint16 major, uint16 minor, uint16 patch)"];
  const COMMON_ABI = [
    "function isPaused() view returns (bool)",
    "function pause()",
    "function unpause()",
    "function setTokenAllowed(address token, bool allowed)",
    "function isTokenAllowed(address token) view returns (bool)",
    "function availableLiquidity(address token) view returns (uint256)",
    "function fundHouse(address token, uint256 amount) payable",
    "function withdrawHouse(address token, uint256 amount, address to)",
    "function roundCount() view returns (uint256)",
    // SPEC D19 (every V2 impl from v1.2.0, the fruit machine v1.4.0); reverts on older impls.
    "function tokenList() view returns (address[])",
    "event TokenAllowed(address indexed token, bool allowed)",
  ];
  // House rake (SPEC D21, every V2 impl from the release after D20 / D19); reverts on older impls.
  // Rate in basis points of the player's net win, per token; MAX_RAKE_BPS = 2000 (20%).
  const RAKE_ABI = [
    "function setRakeBps(address token, uint16 bps)",
    "function rakeBps(address token) view returns (uint16)",
    "function rakeTotal(address token) view returns (uint256)",
    "event RakeBpsUpdated(address indexed token, uint16 bps)",
  ];
  const MAX_RAKE_BPS = 2000;
  // Player access lists (SPEC D17, every V2 impl from v1.1.0, the fruit machine v1.3.0);
  // accessMode reverts on older impls. List ids: 1 = denylist, 2 = allowlist.
  const ACCESS_ABI = [
    "function setAccessMode(bool denylistOn, bool allowlistOn)",
    "function setAccessList(uint8 list, address[] players, bool listed)",
    "function accessMode() view returns (bool denylistOn, bool allowlistOn)",
    "function accessListed(address player) view returns (bool denylisted, bool allowlisted)",
    "function canPlay(address player) view returns (bool)",
    "event AccessModeUpdated(bool denylistOn, bool allowlistOn)",
    "event AccessListUpdated(uint8 indexed list, address indexed player, bool listed)",
  ];
  const ACCESS_DENYLIST = 1, ACCESS_ALLOWLIST = 2;
  // Battle games and blackjack: a minimum stake per token, and since v1.0.2 (blackjack v1.0.0)
  // an optional per-round cap; maxStakeCap reverts on older battle impls.
  const STAKE_ABI = [
    "function setMinStake(address token, uint256 minStake)",
    "function minStake(address token) view returns (uint256)",
    "function maxStake(address token) view returns (uint256)",
    "function maxStakeCap(address token) view returns (uint256)",
    "function setMaxStake(address token, uint256 maxStake)",
  ];
  const BATTLE_ABI = [
    ...STAKE_ABI,
    "function revealWindow() view returns (uint64)",
    "function setRevealWindow(uint64)",
    "function maxJoinWindow() view returns (uint64)",
    "function setMaxJoinWindow(uint64)",
    "function maxPlayerActiveRounds() view returns (uint32)",
    "function setMaxPlayerActiveRounds(uint32)",
    "function getActiveRounds() view returns (uint256[])",
    "function activeRoundsCount() view returns (uint256)",
    "function settleRounds(uint256[] ids) returns (uint256)",
  ];
  const DRAW_ABI = [
    "function setBetLimits(address token, uint256 minBet, uint256 maxBet)",
    "function betLimits(address token) view returns (uint256 minBet, uint256 maxBet)",
    "function reservedLiquidity(address token) view returns (uint256)",
    "function pendingWithdrawalTotal(address token) view returns (uint256)",
    "function betCutoff() view returns (uint64)",
    "function setBetCutoff(uint64)",
    "function roundDuration() view returns (uint64)",
    "function setRoundDuration(uint64)",
    "function getOpenRounds() view returns (uint256[])",
    "function getExpiredRounds() view returns (uint256[])",
    "function expireRounds(uint256[] ids) returns (uint256)",
    "function betCount() view returns (uint256)",
    "function revealWindow() view returns (uint64)",
    "function setRevealWindow(uint64)",
  ];
  const BLACKJACK_ABI = [
    ...STAKE_ABI,
    "function actionWindow() view returns (uint64)",
    "function setActionWindow(uint64)",
    "function settleCursor() view returns (uint256)",
    "function getSettleableRounds(uint256 fromId, uint256 limit) view returns (uint256[])",
    "function settleRounds(uint256[] ids) returns (uint256)",
  ];
  // Fruit machine: per-player instant spins. Stake limits like blackjack plus a required
  // per-symbol cap (setTokenAllowed refuses a token without one); spinCount instead of roundCount.
  const FRUIT_ABI = [
    "function setMinStake(address token, uint256 minStake)",
    "function minStake(address token) view returns (uint256)",
    "function maxStakeCap(address token) view returns (uint256)",
    "function setMaxStake(address token, uint256 maxStake)",
    "function maxSymbolStake(address token) view returns (uint256)",
    "function setMaxSymbolStake(address token, uint256 maxSymbolStake)",
    "function spinCount() view returns (uint256)",
    "function settleCursor() view returns (uint256)",
    "function getSettleableSpins(uint256 fromId, uint256 limit) view returns (uint256[])",
    "function settleSpins(uint256[] ids) returns (uint256)",
  ];
  // Zha jin hua: per-player instant rounds settled by anyone, stake limits like blackjack,
  // no time parameter.
  const ZJH_ABI = [
    ...STAKE_ABI,
    "function settleCursor() view returns (uint256)",
    "function getSettleableRounds(uint256 fromId, uint256 limit) view returns (uint256[])",
    "function settleRounds(uint256[] ids) returns (uint256)",
  ];
  // A lone BAR bet can pay 200x (Lightning on the big BAR), so the house locks 199x it.
  const FRUIT_MAX_MULTIPLIER = 200n;
  // Niuniu: the same per-player instant rounds as zha jin hua (stake limits, settleRounds), no odds to set.
  const ABI_BY_TYPE = { battle: BATTLE_ABI, draw: DRAW_ABI, blackjack: BLACKJACK_ABI, fruit: FRUIT_ABI, zjh: ZJH_ABI, niuniu: ZJH_ABI };
  const ODDS_ABI = {
    coin: ["function multiplierBps() view returns (uint32)", "function setMultiplierBps(uint32)"],
    lucky: ["function getMultipliers() view returns (uint32[18])", "function setMultiplierBps(uint8 pick, uint32)"],
    dice: ["function getMultipliers() view returns (uint32[25])", "function setMultiplierBps(uint8 kind, uint8 number, uint32)",
      "function fairMultiplierBps(uint8 kind, uint8 number) view returns (uint32)"],
    paigow: ["function multiplierBps() view returns (uint32)", "function setMultiplierBps(uint32)", "function fairMultiplierBps() view returns (uint32)"],
    zhajinhua: ["function multiplierBps() view returns (uint32)", "function setMultiplierBps(uint32)", "function fairMultiplierBps() view returns (uint32)"],
    // Fruit machine v1.2.0: versioned draw tables (LUCK chance, normal stop weights, LUCK programs).
    fruit: ["function currentOddsId() view returns (uint256)", "function board() view returns (uint8[24], uint8[24])",
      "function odds(uint256 oddsId) view returns (uint16 luckBps, uint32[24] normal, uint16[15] modes, uint256[8] rtpPpm)",
      "function rtpOf(uint16 luckBps, uint32[24] normal, uint16[15] modes) view returns (uint256[8])",
      "function setOdds(uint16 luckBps, uint32[24] normal, uint16[15] modes) returns (uint256)",
      "function MAX_RTP_PPM() view returns (uint256)"],
  };
  const ERC20_ABI = [
    "function symbol() view returns (string)",
    "function decimals() view returns (uint8)",
    "function balanceOf(address) view returns (uint256)",
    "function allowance(address,address) view returns (uint256)",
    "function approve(address,uint256) returns (bool)",
  ];
  // Union of the errors of the V2 impls, GameRouterV2 and GameFactory.
  const ERRORS = [
    "AlreadyInitialized()", "AlreadyJoined()", "AlreadyLocked()", "AlreadyRevealed()", "BetAboveMax(uint256)", "BetBelowMin(uint256)",
    "BetNotFound()", "BettingClosed()", "BettingStillOpen()", "CommitmentAlreadyUsed()", "CommitmentMismatch()", "DirectEthTransferNotAllowed()",
    "EntropyUnavailable()", "GameAlreadyPaused()", "GameNotPaused()", "GamePaused()", "HandsNotDealt()", "InsufficientLiquidity(uint256,uint256)",
    "InvalidAmount()", "InvalidBet()", "InvalidBetCutoff()", "InvalidBetLimits()", "InvalidChoice()", "InvalidCommitment()", "InvalidDeadline()",
    "InvalidDice()", "InvalidDuration()", "InvalidImplementation()", "InvalidJoinWindow()", "InvalidMaxPlayerActiveRounds()", "InvalidMinStake()",
    "InvalidMultiplier()", "InvalidRakeBps()", "InvalidExtension()", "InvalidOwner()", "InvalidPick()", "InvalidRecipient()", "InvalidRevealWindow()", "InvalidSeedHash()", "InvalidSide()", "InvalidTile()",
    "InvalidValue()", "JoinDeadlinePassed()", "MinStakeNotSet(address)", "NativeTransferFailed()", "NoBets()", "NotCreator()", "NothingToWithdraw()",
    "NotInitialized()", "NotLocked()", "NotOperator()", "NotOwner()", "NotPlayer()", "OperatorRoundsDisabled()", "Reentrancy()",
    "RevealDeadlinePassed()", "RevealTooEarly()", "RoundNotExpired()", "RoundNotFound()", "RoundNotOpen()", "RoundNotReady()",
    "RoundStillOpen(uint256)", "SafeERC20FailedOperation(address)", "SeedHashAlreadyUsed()", "SeedMismatch()", "StakeBelowMinimum(uint256)",
    "TokenNotAllowed(address)", "TooManyActiveRounds(uint256)", "UnsupportedToken()", "IncompatibleImplementation(bytes32,bytes32)",
    "StakeAboveMaximum(uint256)", "InvalidMaxStake()", "InvalidActionWindow()", "RoundInProgress(uint256)", "NotPlayerOrDelegate()",
    "CardsNotDealt()", "CardsExpired()", "ActionDeadlinePassed()", "NothingToSettle()", "HandOver()", "StaleAction()", "RoundNotActive()",
    "SymbolStakeAboveMaximum(uint256,uint256)", "MaxSymbolStakeNotSet(address)", "InvalidMaxSymbolStake()", "SpinNotFound()",
    "InsufficientBalance(uint256,uint256)", "InvalidOdds()", "RtpAboveMaximum(uint256,uint256)", "OddsNotFound()",
    "PlayerNotAllowed(address)", "InvalidAccessList()",
  ].map((s) => "error " + s);
  const ERR_IFACE = new ethers.Interface(ERRORS);
  const ERR_TEXT = {
    NotOwner: "目前账号不是这个合约的 owner。",
    InvalidImplementation: "这个地址没有合约 code。",
    InvalidValue: "附带的原生币金额不正确。",
    InvalidAmount: "金额必须大于 0。",
    InvalidMinStake: "最低押注必须大于 0，且不能高于单局上限。",
    MinStakeNotSet: "这个代币还没设最低押注，请先设置再允许。",
    MaxSymbolStakeNotSet: "这个代币还没设单一图案上限，请先设置再允许。",
    InvalidMaxSymbolStake: "单一图案上限必须大于 0。",
    SymbolStakeAboveMaximum: "单一图案押注超过上限。",
    InvalidOdds: "概率表不正确：进 LUCK 概率 0～100%，LUCK 格（第 9、21 格）权重要是 0，会用到的那一组权重不能全是 0。",
    RtpAboveMaximum: "这组概率会让某个图案的长期返还率超过 100%（图案编号, 返还率 ppm）。",
    OddsNotFound: "没有这一版概率表。",
    InvalidBetLimits: "单注下限不能大于上限。",
    InvalidBetCutoff: "停止下注秒数必须小于每局长度，且不超过 60 秒。",
    InvalidDuration: "每局长度必须大于停止下注秒数，且不超过 1 天。",
    InvalidRevealWindow: "开奖期限超出允许范围。",
    InvalidJoinWindow: "加入期限超出允许范围（1 秒～7 天）。",
    InvalidMaxPlayerActiveRounds: "每人同时进行局数必须在 1～100。",
    InvalidMultiplier: "赔率超出允许范围。",
    InvalidRakeBps: "抽水比例超出允许范围（最高 20%）。",
    InvalidExtension: "extension 合约不符。",
    InvalidMaxStake: "单局上限不能低于最低押注（0 = 不限）。",
    StakeAboveMaximum: "押注超过单局上限。",
    InvalidActionWindow: "行动期限必须是 1～600 秒。",
    RoundInProgress: "这个玩家还有一局没结束。",
    NotPlayerOrDelegate: "只有玩家本人或他指定的游戏钱包能要牌、停牌。",
    CardsNotDealt: "牌还没发出来，请等下一个区块。",
    CardsExpired: "这一手牌的区块 hash 已过期，只能结算（判输）。",
    ActionDeadlinePassed: "已超过行动期限，只能结算（判输）。",
    NothingToSettle: "这一局现在不能结算。",
    HandOver: "这一手已经停牌，等待结算。",
    StaleAction: "牌面已经变了，请刷新后再操作。",
    InvalidRecipient: "收款地址不可为 0。",
    InsufficientLiquidity: "庄家可提现的资金不足。",
    GameAlreadyPaused: "游戏已经是暂停状态。",
    GameNotPaused: "游戏没有暂停。",
    InvalidOwner: "新 owner 地址无效。",
    TokenNotAllowed: "这个代币不在允许清单内。",
    IncompatibleImplementation: "新合约不是同一款游戏，router 拒绝升级。",
    SafeERC20FailedOperation: "ERC20 转账失败（余额或授权不足？）。",
    PlayerNotAllowed: "这个地址目前不能玩（在黑名单上，或白名单打开但不在白名单内）。",
    InvalidAccessList: "名单种类不正确（1 = 黑名单、2 = 白名单）。",
  };

  // ---------- small helpers ----------
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const short = (a) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
  const gameByKey = (k) => GAMES.find((g) => g.key === k);
  const gameByKind = (k) => GAMES.find((g) => g.kind === Number(k));
  const SHOW_ALL = new URLSearchParams(location.search).get("all") === "1";
  const OFFERED = GAMES.filter((g) => !g.hold || SHOW_ALL);
  // The native coin's symbol: what the operator typed on deploy.html (saved per chain), CHAINS,
  // then this page's chainMeta result.
  const nativeSymbol = (chainId) => lsGet(`gameops_display:${Number(chainId)}`, {})?.nativeSymbol || CHAINS[chainId]?.symbol || metas.get(Number(chainId))?.symbol || "原生币";

  function errMsg(e) {
    if (e?.code === "ACTION_REJECTED" || e?.code === 4001 || e?.info?.error?.code === 4001) return "已在钱包取消。";
    console.warn("errMsg", e); // the whole error (ethers keeps the wallet's reply in e.info / e.error) for ?debug=1
    let rev = e?.revert;
    if (!rev) {
      const data = e?.data || e?.info?.error?.data || e?.error?.data;
      if (typeof data === "string" && data.length >= 10) { try { rev = ERR_IFACE.parseError(data); } catch {} }
    }
    if (rev?.name) {
      const args = rev.args?.length ? `（${[...rev.args].map(String).join(", ")}）` : "";
      return ERR_TEXT[rev.name] ? ERR_TEXT[rev.name] + args : `合约拒绝：${rev.name}${args}`;
    }
    return e?.shortMessage || e?.message || String(e);
  }

  // ---------- bundled bytecode (game-v2-bytecode.js, loaded on demand) ----------
  const SCRIPT_SRC = document.currentScript?.src; // captured now: currentScript is null later
  let bytecodeLoad = null;
  function loadBytecode() {
    if (window.GAME_V2_BYTECODE) return Promise.resolve(window.GAME_V2_BYTECODE);
    if (!bytecodeLoad) {
      bytecodeLoad = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = new URL("game-v2-bytecode.js", SCRIPT_SRC || location.href).href;
        s.onload = () => (window.GAME_V2_BYTECODE ? resolve(window.GAME_V2_BYTECODE) : reject(new Error("game-v2-bytecode.js 内容不正确")));
        s.onerror = () => { bytecodeLoad = null; reject(new Error("加载 game-v2-bytecode.js 失败：请把它和本页放在同一个目录")); };
        document.head.appendChild(s);
      });
    }
    return bytecodeLoad;
  }

  // Which bundled impl a runtime code is, or null.
  async function implNameOf(provider, address) {
    const code = await provider.getCode(address);
    if (code === "0x") return { name: null, empty: true };
    return { name: await bundledNameOf(provider, code), empty: false };
  }

  // Name of the bundled contract (not GameFactory) this runtime code is, or null: the exact
  // code, or for an impl with an extension (SPEC D20) the code apart from its immutable,
  // which must hold the address of the bundled extension's code (extensionAt).
  async function bundledNameOf(provider, code) {
    const bc = await loadBytecode(), h = ethers.keccak256(code);
    const exact = Object.keys(bc.contracts).find((n) => n !== "GameFactory" && bc.contracts[n].runtimeHash === h);
    if (exact) return exact;
    for (const n of Object.keys(bc.contracts)) if (bc.contracts[n].extension && (await extensionAt(provider, code, n))) return n;
    return null;
  }

  // The extension an impl's code points at, when that code is the bundled impl `name` apart
  // from the immutable and the extension's code is the bundled one; else null. Every
  // immutable reference of these impls is the extension address (GameExtensionHost).
  async function extensionAt(provider, code, name) {
    const bc = await loadBytecode(), want = bc.contracts[name];
    if (!want?.extension || !want.immutables?.length) return null;
    const got = ethers.getBytes(code), ref = ethers.getBytes(want.runtime);
    if (got.length !== ref.length) return null;
    const spliced = new Uint8Array(ref);
    for (const [start, len] of want.immutables) spliced.set(got.subarray(start, start + len), start);
    if (ethers.hexlify(spliced) !== ethers.hexlify(got)) return null;
    const words = want.immutables.map(([start, len]) => ethers.hexlify(got.subarray(start, start + len)));
    if (words.some((w) => w !== words[0])) return null;
    const ext = ethers.getAddress(ethers.dataSlice(words[0], 12));
    return (await codeHash(provider, ext)) === bc.contracts[want.extension].runtimeHash ? ext : null;
  }

  // Whether the contract at address is the bundled `name` (see bundledNameOf).
  async function isBundled(provider, address, name) {
    if (!address || !ethers.isAddress(address)) return false;
    const want = (await loadBytecode()).contracts[name];
    if ((await codeHash(provider, address)) === want.runtimeHash) return true;
    if (!want.extension) return false;
    const code = await provider.getCode(address);
    return code !== "0x" && !!(await extensionAt(provider, code, name));
  }

  // Address of the bundled extension `name` on the chain, or null: this browser's record, then
  // the known impls list (extensions are listed there too).
  async function findExtension(provider, chainId, name) {
    const want = (await loadBytecode()).contracts[name];
    const saved = lsGet(implKey(chainId, want.runtimeHash), null);
    for (const a of [saved, ...(KNOWN_IMPLS[chainId] || [])]) {
      if (a && ethers.isAddress(a) && (await codeHash(provider, a)) === want.runtimeHash) return ethers.getAddress(a);
    }
    return null;
  }

  // Creation data of a bundled impl: with an extension (SPEC D20) its constructor takes the
  // extension's address.
  async function implCreationData(name, extension) {
    const want = (await loadBytecode()).contracts[name];
    if (!want.extension) return want.bytecode;
    if (!extension) throw new Error(`${name} 需要先部署 extension（${want.extension}）`);
    return ethers.concat([want.bytecode, ethers.AbiCoder.defaultAbiCoder().encode(["address"], [extension])]);
  }

  // Runtime code without its CBOR metadata tail (the last 2 bytes are its length). The tail
  // only hashes the sources (any imported file changing changes it) and never runs.
  function withoutMetadata(code) {
    if (code.length < 2) return code;
    const tail = code[code.length - 2] * 256 + code[code.length - 1] + 2;
    return tail <= code.length ? code.subarray(0, code.length - tail) : code;
  }

  // A factory is trusted only if its runtime equals the bundled GameFactory apart from the
  // metadata tail (copying over any immutable slots, none today): then deploy() is exactly the
  // audited code path. It checks only the impl's game, so which impl to deploy behind a router
  // is the page's job (findImpl: bundled code only).
  async function verifyFactory(provider, address) {
    if (!ethers.isAddress(address)) return { ok: false, reason: "地址格式不正确" };
    const bc = await loadBytecode();
    const want = bc.contracts.GameFactory;
    const code = ethers.getBytes(await provider.getCode(address));
    if (!code.length) return { ok: false, reason: "这个地址在目前的链上没有合约" };
    const ref = ethers.getBytes(want.runtime);
    if (code.length !== ref.length) return { ok: false, reason: "合约 code 和本页内附的 GameFactory 不同（长度不符）" };
    const spliced = new Uint8Array(ref);
    for (const [start, len] of want.immutables || []) spliced.set(code.subarray(start, start + len), start);
    if (ethers.hexlify(withoutMetadata(spliced)) !== ethers.hexlify(withoutMetadata(code))) return { ok: false, reason: "合约 code 和本页内附的 GameFactory 不同" };
    return { ok: true, builtAt: bc.builtAt };
  }

  // Address of this game's bundled impl on the chain, or null: this browser's record, the
  // known impls, then the impls named in GameDeployed events of the given factories (any
  // deployer), newest first. Only code equal to the bundled release counts, so whatever is
  // found is exactly the version the page would deploy itself. Code hashes and each factory's
  // events are read once per page (ten games look up at the same time).
  const implKey = (chainId, hash) => `gameops_impl:${chainId}:${hash}`;
  const codeHashes = new Map();
  function codeHash(provider, a) {
    const k = a.toLowerCase();
    if (!codeHashes.has(k)) codeHashes.set(k, provider.getCode(a).then((c) => {
      if (c === "0x") { codeHashes.delete(k); return null; } // may be deployed later
      return ethers.keccak256(c);
    }, (e) => { codeHashes.delete(k); throw e; }));
    return codeHashes.get(k);
  }
  const deployments = new Map();
  function factoryDeployments(provider, factory) {
    const k = factory.toLowerCase();
    if (!deployments.has(k)) deployments.set(k, (async () => {
      const f = new ethers.Contract(factory, FACTORY_ABI, provider);
      return (await f.queryFilter(f.filters.GameDeployed(), 0)).map((l) => ({ kind: Number(l.args.kind), impl: l.args.implementation }));
    })().catch((e) => { deployments.delete(k); throw e; }));
    return deployments.get(k);
  }
  async function findImpl(provider, chainId, game, factories = []) {
    const bc = await loadBytecode(), want = bc.contracts[game.impl];
    const ok = (a) => isBundled(provider, a, game.impl);
    const saved = lsGet(implKey(chainId, want.runtimeHash), null);
    if (await ok(saved)) return saved;
    for (const a of KNOWN_IMPLS[chainId] || []) if (await ok(a)) { rememberImpl(chainId, game, a, want); return ethers.getAddress(a); }
    for (const fa of factories) {
      let list;
      try { list = await factoryDeployments(provider, fa); } catch { continue; }
      const seen = new Set();
      for (const d of [...list].reverse()) {
        if (d.kind !== game.kind || seen.has(d.impl)) continue;
        seen.add(d.impl);
        if (await ok(d.impl)) { rememberImpl(chainId, game, d.impl, want); return d.impl; }
      }
    }
    return null;
  }
  function rememberImpl(chainId, game, address, want) { lsSet(implKey(chainId, want.runtimeHash), ethers.getAddress(address)); }

  // ---------- versions (SPEC §5.3) ----------
  const gameById = (id) => GAMES.find((g) => g.id === id);
  const GAME_BY_HASH = Object.fromEntries(GAMES.map((g) => [ethers.id("game." + g.id), g]));
  function cmpSemver(a, b) {
    const x = a.split(".").map(Number), y = b.split(".").map(Number);
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  }

  // What an impl is: { empty } | { game, version, legacy, bundled, label }. version is
  // "x.y.z" from version(), or for a pre-version() impl (legacy) the release its code hash
  // is listed under in releases.json; null when unknown. label: "v1.0.1" etc.
  async function describeImpl(provider, address) {
    const bc = await loadBytecode();
    const code = await provider.getCode(address);
    if (code === "0x") return { empty: true };
    const hash = ethers.keccak256(code);
    const bundledName = await bundledNameOf(provider, code);
    try {
      const v = await new ethers.Contract(address, VERSION_ABI, provider).version();
      const game = GAME_BY_HASH[v.game] || null;
      const version = `${v.major}.${v.minor}.${v.patch}`;
      return { game, version, legacy: false, bundled: !!bundledName, label: game ? `v${version}` : `未知游戏 ${short(v.game)} v${version}` };
    } catch {}
    for (const [id, r] of Object.entries(bc.releases || {})) {
      const old = (r.unversioned || []).find((u) => u.runtimeHash === hash);
      if (old) return { game: gameById(id), version: old.version, legacy: true, bundled: false, label: `v${old.version}` };
    }
    return { game: null, version: null, legacy: false, bundled: false, label: "未知版本（没有 version()）" };
  }
  async function releasesOf(game) { return (await loadBytecode()).releases?.[game.id]?.releases || []; }
  async function latestRelease(game) { return (await releasesOf(game))[0] || null; }
  // Releases after `from` (null = a pre-version() impl) up to and including `to`, newest first.
  async function releasesBetween(game, from, to) {
    return (await releasesOf(game)).filter((r) => (from == null || cmpSemver(r.version, from) > 0) && cmpSemver(r.version, to) <= 0);
  }
  // Routers deployed from this GameFactory refuse another game's impl on chain; older ones do not.
  // Compared without the CBOR metadata tail (last 2 bytes = its length): a GameRouterV2 built
  // from another checkout differs only there.
  async function routerChecksUpgrades(provider, router) {
    const code = ethers.getBytes(await provider.getCode(router));
    if (code.length < 2) return false;
    const body = withoutMetadata(code);
    return body.length < code.length && ethers.keccak256(body) === (await loadBytecode()).routerCodeHash;
  }

  // Game kind of a router: by its impl's code hash (exact version), else by probing
  // functions only one game has (after an upgrade to an unknown impl), else null.
  async function detectGame(provider, router) {
    const r = new ethers.Contract(router, ROUTER_ABI, provider);
    const impl = await r.implementation();
    const got = await implNameOf(provider, impl);
    if (got.name) return { game: GAMES.find((g) => g.impl === got.name), impl, exact: true };
    const d = await describeImpl(provider, impl);
    if (d.game) return { game: d.game, impl, exact: false };
    const call = async (sig, args = []) => {
      const iface = new ethers.Interface(["function " + sig]);
      const fn = iface.fragments[0];
      try { return { ok: true, data: await provider.call({ to: router, data: iface.encodeFunctionData(fn, args) }) }; }
      catch (e) { const d = e?.data || e?.info?.error?.data; return { ok: false, data: typeof d === "string" ? d : "0x" }; }
    };
    const exists = (r) => r.ok || (r.data && r.data !== "0x"); // missing fn reverts with no data
    if (exists(await call("actionWindow()"))) return { game: gameByKey("blackjack"), impl, exact: false };
    if (exists(await call("maxSymbolStake(address)", [NATIVE]))) return { game: gameByKey("fruit"), impl, exact: false };
    const mult = await call("getMultipliers()");
    if (mult.ok && ethers.dataLength(mult.data) === 25 * 32) return { game: gameByKey("dice"), impl, exact: false };
    if (mult.ok && ethers.dataLength(mult.data) === 18 * 32) return { game: gameByKey("lucky"), impl, exact: false };
    if (exists(await call("computeTiles(bytes32)", [ethers.ZeroHash]))) return { game: gameByKey("paigow"), impl, exact: false };
    if (exists(await call("evaluateHand(uint8[3])", [[0, 1, 2]]))) return { game: gameByKey("zhajinhua"), impl, exact: false };
    if (exists(await call("evaluateHand(uint8[5])", [[0, 1, 2, 3, 4]]))) return { game: gameByKey("niuniu"), impl, exact: false };
    if (exists(await call("multiplierBps()"))) return { game: gameByKey("coin"), impl, exact: false };
    if (exists(await call("getRoundDeposit(uint256)", [1]))) return { game: gameByKey("ninehalf"), impl, exact: false };
    if (exists(await call("maxJoinWindow()"))) return { game: gameByKey("ssp"), impl, exact: false };
    return { game: null, impl, exact: false };
  }

  // ---------- tokens ----------
  const tokenCache = new Map();
  async function tokenInfo(provider, chainId, address) {
    if (address === NATIVE) return { address: NATIVE, symbol: nativeSymbol(chainId), decimals: 18, native: true };
    const k = chainId + ":" + address.toLowerCase();
    if (tokenCache.has(k)) return tokenCache.get(k);
    if ((await provider.getCode(address)) === "0x") throw new Error(`${short(address)} 不是合约`);
    const c = new ethers.Contract(address, ERC20_ABI, provider);
    const [symbol, decimals] = await Promise.all([c.symbol().catch(() => "?"), c.decimals()]);
    const t = { address: ethers.getAddress(address), symbol, decimals: Number(decimals), native: false };
    tokenCache.set(k, t);
    return t;
  }
  const fmt = (v, t) => {
    const s = ethers.formatUnits(v, t.decimals);
    return (s.endsWith(".0") ? s.slice(0, -2) : s) + " " + t.symbol;
  };
  function parseAmount(str, decimals, what) {
    const s = String(str ?? "").trim();
    if (!s) return 0n;
    if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`${what}格式错误：${s}`);
    try { return ethers.parseUnits(s, decimals); } catch { throw new Error(`${what}小数字数过多：${s}`); }
  }

  // ---------- wallet (EIP-6963, then window.ethereum) ----------
  const discovered = new Map();
  window.addEventListener("eip6963:announceProvider", (e) => {
    const d = e.detail;
    if (d?.provider?.request && d.info) discovered.set(d.info.uuid || d.info.rdns, d);
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));

  function pickWallet(lsKey) {
    const all = [...discovered.values()];
    const saved = lsGet(lsKey, null);
    const hit = saved && all.find((d) => d.info.rdns === saved);
    if (hit) return Promise.resolve(hit.provider);
    if (all.length === 1) { lsSet(lsKey, all[0].info.rdns); return Promise.resolve(all[0].provider); }
    if (!all.length) return Promise.resolve(window.ethereum || null);
    return new Promise((resolve) => {
      const dlg = document.createElement("dialog");
      dlg.className = "walletDlg";
      dlg.innerHTML = `<h3>选择钱包</h3>${all.map((d, i) => `<button class="item" data-i="${i}">${d.info.icon ? `<img src="${esc(d.info.icon)}" alt="" width="24" height="24">` : ""}<span>${esc(d.info.name)}</span></button>`).join("")}<button class="ghost" data-x>取消</button>`;
      document.body.appendChild(dlg);
      dlg.onclick = (e) => {
        const b = e.target.closest("[data-i]");
        if (b) { const d = all[Number(b.dataset.i)]; lsSet(lsKey, d.info.rdns); dlg.close(); resolve(d.provider); }
        else if (e.target.closest("[data-x]")) { dlg.close(); resolve(null); }
      };
      dlg.onclose = () => { dlg.remove(); resolve(null); };
      dlg.showModal();
    });
  }

  // Returns { eth, provider, signer, account, chainId } or null (no wallet / cancelled).
  async function connectWallet(lsKey) {
    const eth = await pickWallet(lsKey);
    if (!eth) return null;
    await eth.request({ method: "eth_requestAccounts" });
    const provider = new ethers.BrowserProvider(eth, "any");
    const signer = await provider.getSigner();
    const account = await signer.getAddress();
    const chainId = Number((await provider.getNetwork()).chainId);
    eth.on?.("accountsChanged", () => location.reload());
    eth.on?.("chainChanged", () => location.reload());
    return { eth, provider, signer, account, chainId };
  }

  async function hashWindow(provider) {
    return (await provider.getCode(HISTORY)) !== "0x" ? 8191 : 256;
  }

  // Sends a tx built by fn() and waits for one confirmation; onSent(hash) runs as soon as
  // the wallet returns the hash (callers persist it so a reload can resume).
  async function sendAndWait(provider, fn, onSent) {
    const tx = await fn();
    onSent?.(tx.hash);
    const rc = await provider.waitForTransaction(tx.hash, 1);
    if (!rc || rc.status !== 1) throw Object.assign(new Error("交易失败（reverted）"), { receipt: rc });
    return rc;
  }

  // Address a contract-creation receipt deployed to. Some wallets / chain RPCs leave the
  // receipt's contractAddress empty, so fall back to CREATE(from, nonce) of the transaction;
  // a transaction with a recipient was not a deployment (the wallet rewrote it), so say so.
  async function deployedAddress(provider, rc) {
    if (rc?.contractAddress) return ethers.getAddress(rc.contractAddress);
    const tx = await provider.getTransaction(rc.hash);
    if (!tx) throw new Error("找不到部署交易 " + rc.hash);
    if (tx.to) throw new Error(`钱包把部署交易送成了一般转账（to ${tx.to}），没有部署出合约；请换一个支援部署合约的钱包`);
    const addr = ethers.getCreateAddress({ from: tx.from, nonce: tx.nonce });
    if ((await provider.getCode(addr)) === "0x") throw new Error(`部署交易已确认，但 ${addr} 上没有合约`);
    return addr;
  }

  // A bounded integer as a slider plus a number box kept in sync (the number box carries the
  // id / data-* the page reads). Ranges wider than 1000x use a log scale so small values stay reachable.
  const RNG_STEPS = 1000;
  function rangeHtml({ attrs = "", min, max, value, unit = "" }) {
    const log = min >= 1 && max / min > 1000;
    const v = Number(value);
    const pos = log ? Math.round(RNG_STEPS * Math.log(Math.min(max, Math.max(min, v || min)) / min) / Math.log(max / min)) : v;
    return `<span class="rng"><input type="range" ${log ? `min="0" max="${RNG_STEPS}" data-log="1"` : `min="${min}" max="${max}"`} step="1" value="${pos}" data-rmin="${min}" data-rmax="${max}" aria-hidden="true" tabindex="-1">` +
      `<input type="number" class="rngnum" min="${min}" max="${max}" step="1" ${attrs} value="${esc(String(value ?? ""))}"><span class="rngunit">${esc(unit)}</span></span>` +
      `<span class="rngends"><span>${min}</span><span>${max}</span></span>`;
  }
  function rangeValue(slider) {
    const min = Number(slider.dataset.rmin), max = Number(slider.dataset.rmax), p = Number(slider.value);
    return slider.dataset.log ? Math.round(min * Math.exp(Math.log(max / min) * p / RNG_STEPS)) : p;
  }
  document.addEventListener("input", (e) => {
    const t = e.target, box = t.closest?.(".rng"); if (!box) return;
    const slider = box.querySelector('input[type="range"]'), num = box.querySelector(".rngnum");
    if (t === slider) { num.value = rangeValue(slider); num.dispatchEvent(new Event("input", { bubbles: true })); return; }
    const v = Number(num.value), min = Number(slider.dataset.rmin), max = Number(slider.dataset.rmax);
    if (!Number.isFinite(v) || num.value === "") return;
    const c = Math.min(max, Math.max(min, v));
    slider.value = slider.dataset.log ? Math.round(RNG_STEPS * Math.log(c / min) / Math.log(max / min)) : c;
  });


  // ---------- game pages: thin shell and one-click update (SPEC D22 §7.4) ----------
  // The operator's game site (built by the thin shell) serves /version.json and /config.json, both
  // public and readable from any origin. The newest stable game-ui release is announced next to these
  // pages: game-ui/stable.json and game-ui/releases/X.Y.Z/manifest.json (signed; the shell checks the
  // signatures when it builds, this page only shows them).
  function siteBase(url) {
    let s = String(url || "").trim();
    if (!s) return null;
    if (!/^https?:\/\//i.test(s)) s = "https://" + s;
    try {
      const u = new URL(s);
      if (u.protocol !== "https:" && u.protocol !== "http:") return null;
      u.hash = ""; u.search = "";
      u.pathname = u.pathname.replace(/\/(index\.html|config\.json|version\.json)?$/i, "") + "/";
      return u.href;
    } catch { return null; }
  }
  async function fetchJson(url) {
    const u = new URL(url); u.searchParams.set("t", String(Date.now()));
    const r = await fetch(u, { cache: "no-store", credentials: "omit" });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`HTTP ${r.status}（${url}）`);
    return r.json();
  }
  // { version, config } of a game site; either may be null (missing). Throws when the site cannot be read.
  async function readSite(base) {
    const [version, config] = await Promise.all([fetchJson(new URL("version.json", base)), fetchJson(new URL("config.json", base)).catch(() => null)]);
    return { version: version && typeof version.gameUi === "string" ? version : null, config };
  }
  // { stable, manifest } of the official channel (relative to these pages); stable null when none is published yet.
  async function gameUiChannel() {
    const base = new URL("game-ui/", SCRIPT_SRC || location.href);
    const stable = await fetchJson(new URL("stable.json", base)).catch(() => null);
    if (!stable?.version || !/^\d+\.\d+\.\d+$/.test(stable.version)) return { stable: null, manifest: null };
    const manifest = await fetchJson(new URL(`releases/${stable.version}/manifest.json`, base)).catch(() => null);
    return { stable, manifest };
  }
  // Deploy Hook platforms (SPEC §7.4.4). Vercel's endpoint allows cross-origin requests and its reply
  // can be read; Cloudflare's does not, so it is sent as a simple no-cors POST and the result is only
  // seen through /version.json.
  // Deploy Hook URLs as the platforms hand them out, optionally with a query (Vercel's ?buildCache=false);
  // nothing else: the page POSTs to whatever passes here.
  const HOOKS = [
    { key: "vercel", name: "Vercel", re: /^https:\/\/api\.vercel\.com\/v1\/integrations\/deploy\/[A-Za-z0-9_]+\/[A-Za-z0-9_-]+\/?(\?[A-Za-z0-9_.~%=&-]*)?$/ },
    { key: "cloudflare", name: "Cloudflare", re: /^https:\/\/api\.cloudflare\.com\/client\/v4\/workers\/builds\/deploy_hooks\/[A-Za-z0-9_-]+\/?(\?[A-Za-z0-9_.~%=&-]*)?$/ },
  ];
  const hookPlatform = (url) => HOOKS.find((h) => h.re.test(String(url || "").trim())) || null;
  async function triggerHook(url) {
    const h = hookPlatform(url);
    if (!h) throw new Error("不是 Vercel 或 Cloudflare 的 Deploy Hook 网址");
    if (h.key === "vercel") {
      const r = await fetch(url, { method: "POST", credentials: "omit" });
      const body = await r.json().catch(() => null);
      if (!r.ok) throw new Error(body?.error?.message || `HTTP ${r.status}`);
      return { platform: h, readable: true, job: body?.job || null };
    }
    await fetch(url, { method: "POST", mode: "no-cors", credentials: "omit" });
    return { platform: h, readable: false, job: null };
  }
  // The highest minGameUi among the releases after `from` up to `to` (releases.json, SPEC §7.4.5):
  // the game page version those contract releases need. null when none asks for one.
  async function minGameUiBetween(game, from, to) {
    let need = null;
    for (const r of await releasesBetween(game, from, to)) {
      if (r.minGameUi && (need == null || cmpSemver(r.minGameUi, need) > 0)) need = r.minGameUi;
    }
    return need;
  }

  window.GameOps = {
    NATIVE, GAMES, OFFERED, CHAINS, rpcPicks, rpcChainId, rpcProblem, watchRpc, genesisOf, chainMeta, fillChainFields, KNOWN_FACTORIES, OLDER_FACTORIES, BATTLE_LIMITS, DRAW_LIMITS, BLACKJACK_LIMITS,
    FACTORY_ABI, ROUTER_ABI, COMMON_ABI, ACCESS_ABI, RAKE_ABI, MAX_RAKE_BPS, ACCESS_DENYLIST, ACCESS_ALLOWLIST, BATTLE_ABI, DRAW_ABI, BLACKJACK_ABI, FRUIT_ABI, ZJH_ABI, FRUIT_MAX_MULTIPLIER, ABI_BY_TYPE, ODDS_ABI, ERC20_ABI, ERR_IFACE,
    lsGet, lsSet, esc, short, gameByKey, gameByKind, nativeSymbol, errMsg,
    loadBytecode, implNameOf, verifyFactory, findImpl, findExtension, implCreationData, isBundled, implKey, detectGame, tokenInfo, fmt, parseAmount,
    gameById, cmpSemver, describeImpl, releasesOf, latestRelease, releasesBetween, routerChecksUpgrades,
    connectWallet, hashWindow, sendAndWait, deployedAddress, rangeHtml,
    siteBase, readSite, gameUiChannel, hookPlatform, triggerHook, minGameUiBetween,
    get scriptSrc() { return SCRIPT_SRC; },
  };
})();
