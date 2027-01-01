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
  const SHORT_WINDOW = 30; // seconds: a reveal or action window below this is asked about (players may never get in in time)

  // rpc: default for the generated config.json (the game wallet sends through it); the pages
  // themselves talk to the chain through the wallet. rpcs: well-known free public RPCs offered as
  // one-click choices for that field (checked 2026-12-15: answer eth_chainId and allow any origin).
  // Arbitrum is left out on purpose: its block.number is the L1 block, the draw games need L2 blocks.
  // logsApi: a Blockscout whose API a browser can call without a key, asked by gameFinder for the
  // wallet's deployments (checked 2026-12-29; Ethereum's allows 10 requests per window). None for BSC.
  const CHAINS = {
    1: { name: "Ethereum", symbol: "ETH", rpc: "", explorer: "https://etherscan.io", logsApi: "https://eth.blockscout.com",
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
  // The same, or null when it has not come within ms: a node may never answer.
  function genesisWithin(provider, ms) {
    let timer;
    return Promise.race([genesisOf(provider), new Promise((r) => { timer = setTimeout(() => r(null), ms); })]).finally(() => clearTimeout(timer));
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
  // What a page asks before it puts an RPC into a config (deploy.html, config.html). genesis: genesisOf's
  // promise, which may never settle; changed runs after every answer, so the page looks again at
  // what is in its field by then. Answers are kept per URL: a late one never counts for another URL.
  function rpcGate(chainId, genesis, changed) {
    const seen = new Map();
    let ref; // undefined: still to come (the RPC may be another chain's); null: could not be read
    genesis.then((h) => { ref = h; changed(); });
    return {
      waiting: () => ref === undefined,
      // undefined: this RPC has not answered yet; else rpcProblem's sentence or null. While waiting(),
      // null only means that the chain id fits.
      problem(url) {
        const res = seen.get(url);
        if (res) return rpcProblem(res, chainId, ref);
        rpcChainId(url).then((r) => { seen.set(url, r); changed(); });
      },
    };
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
  // Builds of GameFactory and the impls that count as ours when listing a wallet's games (gameFinder),
  // besides the bundled ones; never used to choose what to deploy. Written by tools/known-code.js from
  // the git history of game-v2-bytecode.js (the last column is the commit), not from any chain.
  const KNOWN_CODE = [
    ["ScissorStonePaperV2Impl", "1.0.0", 14964, [[14921, 32]], "0x36c837b72919f0857018662f28e275bad79d70b2901d4af525669040c16eabca", "f6bd193"],
    ["NineAndHalfV2Impl", "1.0.0", 16129, [[16086, 32]], "0x7ffe7e9d91e4c36400b126b1ef78e5d91ea5a390953aa3ffa17fcecbf279a134", "f6bd193"],
    ["GuessCoinV2Impl", "1.0.0", 18103, [[18060, 32]], "0x1dc4bf6751df8ca84e78dbb7aa530e2f618345381afbb515bc45332ff6b4452e", "f6bd193"],
    ["LuckyNumberV2Impl", "1.0.0", 20431, [[20388, 32]], "0x474234874b3dad9adac0eef933fe03b091332584dfb5a4160ea14d6a7ced5295", "f6bd193"],
    ["SicBoV2Impl", "1.0.0", 22303, [[22260, 32]], "0x635cd45dca4c1bf0fc719101b9d6e59694b17c0d42e5ee0bb10c4c105ff96d6c", "f6bd193"],
    ["GameFactory", "", 2943, [[838, 32], [902, 32], [966, 32], [1030, 32], [1069, 32], [2847, 32], [2900, 32]], "0x73d2004690e29059ce2ef4485786db2ea8877d9a753fc2d379641c9e9d53189f", "f6bd193"],
    ["ScissorStonePaperV2Impl", "1.0.1", 15061, [[15018, 32]], "0x5f6d2342b88c955eae44adbbb0245e7771e65eb4ffe8541c872d1efee4217269", "d40b4c1"],
    ["NineAndHalfV2Impl", "1.0.1", 16242, [[16199, 32]], "0x896284efd627f43d3abc36ba7a85593db647f6248ba44bb540ef13b3db6ab7a7", "d40b4c1"],
    ["GuessCoinV2Impl", "1.0.1", 18200, [[18157, 32]], "0x1daf11c29aab5470f26759b866fab101f36feacd32509780900d1a842ba50137", "d40b4c1"],
    ["LuckyNumberV2Impl", "1.0.1", 20528, [[20485, 32]], "0x3bad0a9c48b5d39f15ed4cbf160ae1ee57ee7152244fb45d65e048bf35332b48", "d40b4c1"],
    ["SicBoV2Impl", "1.0.1", 22400, [[22357, 32]], "0xfc14eff0602268a98f55df9e853fa373ad6add4f5cda70cfed5d8c7c56174f56", "d40b4c1"],
    ["GameFactory", "", 3631, [[838, 32], [902, 32], [966, 32], [1030, 32], [1069, 32], [3535, 32], [3588, 32]], "0x817d4a680695062fe2857b0876d14173227d06d3ee06542da0770dfbb00b8dd1", "d40b4c1"],
    ["ScissorStonePaperV2Impl", "1.0.2", 15713, [[15670, 32]], "0xc457730363a97cb6648d1cbd30fde141b7990bd2248b8e4df1ed94a8b7058301", "69dfd03"],
    ["NineAndHalfV2Impl", "1.0.2", 16839, [[16796, 32]], "0x2dd498b0820876d7e581e1ea6f0d2fcf50f6fcfa9f42976ff75af845f17e35a2", "69dfd03"],
    ["BlackjackV2Impl", "1.0.0", 14923, [[14880, 32]], "0xad8262ace8f33dbee1b2765aeeb4b53c18f8648ce440272a6ed49706628cf601", "69dfd03"],
    ["GameFactory", "", 3695, [[838, 32], [902, 32], [966, 32], [1030, 32], [1094, 32], [1133, 32], [3599, 32], [3652, 32]], "0x7a0aa3689a2a7878c0e92025bcac69acd5f8324cd6b85e5b82ff21725945706a", "69dfd03"],
    ["PaiGowV2Impl", "1.0.0", 18101, [[18058, 32]], "0x950909a81311abce6edc1fddc55c3f71ac386556ffc8c46a385f07c2d97b25d9", "50d3e42"],
    ["GameFactory", "", 3759, [[838, 32], [902, 32], [966, 32], [1030, 32], [1094, 32], [1158, 32], [1197, 32], [3663, 32], [3716, 32]], "0x060919fa29103910e5fff7eda61aaa4aa26d3a976cc90997d8eff89292bf3ce2", "50d3e42"],
    ["FruitMachineV2Impl", "1.2.0", 21404, [[21361, 32]], "0x3e4cbc62416c5a6b98929bf6883d15663629162a2ec6680b5a2b17bf9e2ed614", "0fb95f2"],
    ["GameFactory", "", 3823, [[838, 32], [902, 32], [966, 32], [1030, 32], [1094, 32], [1158, 32], [1222, 32], [1261, 32], [3727, 32], [3780, 32]], "0x023a660740a27a5061ef2a03b40cf9903c4111b0fb5a6c7f70d67061699c3975", "0fb95f2"],
    ["ZhaJinHuaV2Impl", "1.0.0", 13924, [[13881, 32]], "0x666aa5bd946ac19eeaec2e93293ed3fb1acfa611c88b225c051139eee4067100", "bd2daef"],
    ["GameFactory", "", 3887, [[838, 32], [902, 32], [966, 32], [1030, 32], [1094, 32], [1158, 32], [1222, 32], [1286, 32], [1325, 32], [3791, 32], [3844, 32]], "0x3e93306909362bf5567c93a537feeda1a1f8a211d7ca855598ce2d568fa63faa", "bd2daef"],
    ["ScissorStonePaperV2Impl", "1.1.0", 16974, [[16931, 32]], "0x7cd2623a5bd9d33651deaee28e9a3b0e4c888e042149e0ed800766619ecb8a99", "3b0ee3c"],
    ["NineAndHalfV2Impl", "1.1.0", 18036, [[17993, 32]], "0x09edadf85a2a991dc5805b697ffcefefa1ecc2f2357d1507f360cc5e79f951ad", "3b0ee3c"],
    ["GuessCoinV2Impl", "1.1.0", 19383, [[19340, 32]], "0x8af987d782ac4147f48364b5d92f2ec10d325b8877b5f20c258331cb2deee277", "3b0ee3c"],
    ["LuckyNumberV2Impl", "1.1.0", 21714, [[21671, 32]], "0x6840c376ab8fb1329b02d31eb28b01f513f8f47bfab6d489d46538cf70b9d318", "3b0ee3c"],
    ["SicBoV2Impl", "1.1.0", 23564, [[23521, 32]], "0x8a74b3fd85b58382c4ca52c11e206f405e00882e01d8b5f0b166469322820ff1", "3b0ee3c"],
    ["BlackjackV2Impl", "1.1.0", 16093, [[16050, 32]], "0x66bde40b4d04d1c5b2d95bee9b1673d8eacc22a602120c17587333fd1467124c", "3b0ee3c"],
    ["PaiGowV2Impl", "1.1.0", 19321, [[19278, 32]], "0x6896b89a8cc2c628b7346a1809e40651b64807fce4d934a55049f68dd08a998c", "3b0ee3c"],
    ["FruitMachineV2Impl", "1.3.0", 22655, [[22612, 32]], "0x79bd1b01434feb4b8ca8568954426e8f9579e248c48adf2d95a6242acc78ac36", "3b0ee3c"],
    ["ZhaJinHuaV2Impl", "1.1.0", 15112, [[15069, 32]], "0xa81af7589a8c3060a55864b73aab3cc02440b86a52017feeea27d664c90b9aa0", "3b0ee3c"],
    ["NiuniuV2Impl", "1.1.0", 14394, [[14351, 32]], "0xfd0f5337c36fd0f039f31ce6fc95c631c64e9d658c21e1114693959640e03064", "6dfa051"],
    ["GameFactory", "", 4280, [[4184, 32], [4237, 32]], "0x98ec0274b7a0fda288826494d2bcedd849dd7629b4afeb74aa33f701bfec4160", "6dfa051"],
    ["ScissorStonePaperV2Impl", "1.2.0", 17383, [[17340, 32]], "0x1a594b6af46effee37876043909adac2c9a2d6c8df3922ab84e4049c83e726c6", "25f8fc0"],
    ["NineAndHalfV2Impl", "1.2.0", 18429, [[18386, 32]], "0xe5cc88e0e8de4c1e4bfecf37dc671614e4abb19131583640ddb5c279e9c43c1d", "25f8fc0"],
    ["GuessCoinV2Impl", "1.2.0", 19754, [[19711, 32]], "0x167d54612aa47cc51e79b72eb0736608f1b5fc5e3c8369abb50b2545f2d75a95", "25f8fc0"],
    ["LuckyNumberV2Impl", "1.2.0", 22085, [[22042, 32]], "0x7af906b360a3ebbf79f84dba06f81be809aeb53d5d5a88d4d5900feecc783e9b", "25f8fc0"],
    ["SicBoV2Impl", "1.2.0", 23935, [[23892, 32]], "0x04bbc78d2751bede2f71605036054fcf937bbe7aa86c25371b542603b6dc52b2", "25f8fc0"],
    ["BlackjackV2Impl", "1.2.0", 16475, [[16432, 32]], "0xd9d64b7c4d4e96d43ff97e35312ff1acd34c843d609eb2b8bacdc3edb066ddeb", "25f8fc0"],
    ["PaiGowV2Impl", "1.2.0", 19692, [[19649, 32]], "0xa83598167fee06d0361fc36023ef5544c54cf4d46ecfdbf3d115ab917bd3460e", "25f8fc0"],
    ["FruitMachineV2Impl", "1.4.0", 23053, [[23010, 32]], "0xc9fcd9c2e41b95c85c5d642b796ea0f0c17d2cbcaffa985647d18a4145f92415", "25f8fc0"],
    ["ZhaJinHuaV2Impl", "1.2.0", 15494, [[15451, 32]], "0xf20a44c675541ec1295fffc51fe2af0f996bdd429809ca0bf3b6153536602203", "25f8fc0"],
    ["NiuniuV2Impl", "1.2.0", 14776, [[14733, 32]], "0xf9fd7356854d348f4a1db313178f29cfc8a3975fb83b235a42481caedf4fd598", "25f8fc0"],
    ["LuckyNumberV2Impl", "1.3.0", 12042, [[441, 32], [721, 32], [11999, 32]], "0x4f15fdf8ec137ded6bdba69518ad825524758425542351c2c95d0d76b6da3c92", "d7e194f", "0x94cd2e9769c028a3a8d3a956ee6f3187ab7b5657e4bc462e89d3c7d2ba979e1a"],
    ["SicBoV2Impl", "1.3.0", 13493, [[333, 32], [645, 32], [13450, 32]], "0xd0aa98d3398179a5cdb277d25dd567bc00b8e832e6fee2ebd25fee82c853fa51", "d7e194f", "0x66b933e1c6a699af725d06b7f8ca833d5db47332cede0851c60a0c2f6c610796"],
    ["FruitMachineV2Impl", "1.5.0", 12743, [[289, 32], [491, 32], [12700, 32]], "0x4548587ca86fef334de55b5a9739d4be29fd0983529893d3bdea8fddf4681523", "d7e194f", "0x93e907e1736d6faf914a0b148d56340c407875222280ae9f9a851c49be6dc0d8"],
    ["LuckyNumberV2Ext", "", 14433, [[14390, 32]], "0x94cd2e9769c028a3a8d3a956ee6f3187ab7b5657e4bc462e89d3c7d2ba979e1a", "d7e194f"],
    ["SicBoV2Ext", "", 15633, [[15590, 32]], "0x66b933e1c6a699af725d06b7f8ca833d5db47332cede0851c60a0c2f6c610796", "d7e194f"],
    ["FruitMachineV2Ext", "", 16804, [[16761, 32]], "0x93e907e1736d6faf914a0b148d56340c407875222280ae9f9a851c49be6dc0d8", "d7e194f"],
    ["ScissorStonePaperV2Impl", "1.3.0", 18455, [[18412, 32]], "0x4a211d15d8803b5c67c2cb9046716053fc5317a380827d537a32d3e38ade5cd7", "b9b615d"],
    ["NineAndHalfV2Impl", "1.3.0", 19476, [[19433, 32]], "0xf59ccfb33f6e01df64daee206d725cf720368ba310fc43c3ded4df433e5b4cfb", "b9b615d"],
    ["GuessCoinV2Impl", "1.3.0", 20889, [[20846, 32]], "0x72dd99329f8d7ec38eb8398109f3dd7b4b4ea136e9947002cf1c91338e2dfa1d", "b9b615d"],
    ["LuckyNumberV2Impl", "1.4.0", 12521, [[441, 32], [721, 32], [12478, 32]], "0x4e4a184b67523ad5a1f97f3bdf58e199fada9b06d586f3ea785b00f5c77ca04d", "b9b615d", "0x17d322998e14d4b68fd87da4c862f048d301dd9142d1f473f0f641874e37622e"],
    ["SicBoV2Impl", "1.4.0", 13973, [[333, 32], [645, 32], [13930, 32]], "0xc6507f46ede13a26991b07e2b8783889cc505122b0a896ace7aaf311b8cd15c3", "b9b615d", "0x4e4badafdd8666a5f0c973ff63b08af2b26126574b0fdd17a59e95080f9aeb7b"],
    ["BlackjackV2Impl", "1.3.0", 17489, [[17446, 32]], "0x074c7d56fe7ca9eb5248b0f9946e096406f7a5b75db2e6389ff7d52eaf525c3b", "b9b615d"],
    ["PaiGowV2Impl", "1.3.0", 20808, [[20765, 32]], "0x22a4bc3f1d853cbbe14d2048a46ba748e71dabca261b187b5f2ed7b7d5038107", "b9b615d"],
    ["FruitMachineV2Impl", "1.6.0", 13148, [[289, 32], [491, 32], [13105, 32]], "0xe60199d2627b22c7d6286a84fea745afd7d9152c7a0ae22fdf0c11d2f41be54b", "b9b615d", "0x1c617267344f6f3947dc023024cc884f417bed4677e2118b44ad105d9c974e34"],
    ["ZhaJinHuaV2Impl", "1.3.0", 16559, [[16516, 32]], "0x20c2303118bdef2f451acdb6cc0ed840188d25e1ba19022d185749cf81a3b097", "b9b615d"],
    ["NiuniuV2Impl", "1.3.0", 15861, [[15818, 32]], "0x52e013e96428a7a773b39ef86bf5c58f2e09327a11f94afc32c1d459b7193434", "b9b615d"],
    ["LuckyNumberV2Ext", "", 15242, [[15199, 32]], "0x17d322998e14d4b68fd87da4c862f048d301dd9142d1f473f0f641874e37622e", "b9b615d"],
    ["SicBoV2Ext", "", 16490, [[16447, 32]], "0x4e4badafdd8666a5f0c973ff63b08af2b26126574b0fdd17a59e95080f9aeb7b", "b9b615d"],
    ["FruitMachineV2Ext", "", 17539, [[17496, 32]], "0x1c617267344f6f3947dc023024cc884f417bed4677e2118b44ad105d9c974e34", "b9b615d"],
    ["GuessCoinV2Impl", "1.3.1", 20900, [[20857, 32]], "0x2c884a2a4d58229a52f9676c66b64a11ca7cf95f4d1220aa9af45de93506514b", "b1a4f6f"],
    ["LuckyNumberV2Impl", "1.4.1", 12524, [[441, 32], [721, 32], [12481, 32]], "0x6be4c627b8b859c1abf574bcca6314245427ac27ec8735b80716c6de84408746", "b1a4f6f", "0x487f5a7f42047bae4df7958f73a9e6783fb74d5ec0b165abf30e4ea409dab2f1"],
    ["LuckyNumberV2Ext", "", 15421, [[15378, 32]], "0x487f5a7f42047bae4df7958f73a9e6783fb74d5ec0b165abf30e4ea409dab2f1", "b1a4f6f"],
  ];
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
  // Whether it was written: a caller that must not lose what it saves (deploy.html's job) checks it.
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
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
    if (isRefused(e)) return "已在钱包取消。";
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

  // Where the 32-byte source hashes of the CBOR metadata are in a runtime of ours (hex). GameFactory has
  // two: its own tail and the one in the GameRouterV2 creation code it embeds. They only hash the
  // sources and never run. Always taken from the bundled code, never from the code being checked.
  function metadataHashes(hex) {
    const re = /a2646970667358221220[0-9a-f]{64}64736f6c6343[0-9a-f]{6}0033/g, out = [];
    for (let m; (m = re.exec(hex));) if (m.index % 2 === 0) out.push(m.index / 2 - 1 + 10); else re.lastIndex = m.index + 1;
    return out;
  }
  // Why a runtime code is not the bundled GameFactory (null when it is).
  function factoryDiff(hex, want) {
    const code = ethers.getBytes(hex), ref = ethers.getBytes(want.runtime);
    if (code.length !== ref.length) return "合约 code 和本页内附的 GameFactory 不同（长度不符）";
    const spliced = new Uint8Array(ref);
    for (const [start, len] of [...(want.immutables || []), ...metadataHashes(want.runtime).map((s) => [s, 32])]) spliced.set(code.subarray(start, start + len), start);
    return ethers.hexlify(spliced) === ethers.hexlify(code) ? null : "合约 code 和本页内附的 GameFactory 不同";
  }

  // A factory is trusted for deploying only if its runtime equals the bundled GameFactory apart from
  // the metadata source hashes (and any immutable slots, none today): then deploy() is exactly the
  // audited code path. It checks only the impl's game, so which impl to deploy behind a router
  // is the page's job (findImpl: bundled code only).
  async function verifyFactory(provider, address) {
    if (!ethers.isAddress(address)) return { ok: false, reason: "地址格式不正确" };
    const bc = await loadBytecode();
    const code = await provider.getCode(address);
    if (code === "0x") return { ok: false, reason: "这个地址在目前的链上没有合约" };
    const reason = factoryDiff(code, bc.contracts.GameFactory);
    if (reason) return { ok: false, reason };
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
  // ---------- fair odds ----------
  // Highest multiplier (basis points, stake included) that leaves the house no worse than even: 1 / chance to
  // win. The others have fairMultiplierBps for it; of these two games only guess coin 1.3.1 and lucky number 1.4.1 on
  // do, contracts before that have no such function.
  // Guess coin: 1 of 2. Lucky number, by Pick: a number wins on 1 of 10, violet on 2, all others on 5.
  const FAIR_BPS = { coin: [20000], lucky: [null, ...Array(10).fill(100000), 20000, 20000, 50000, 20000, 20000, 20000, 20000] };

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
  // decimals null: they could not be read. The amount is then shown as the chain has it, never as if there were 18.
  const units = (v, t) => { if (t.decimals == null) return String(v); const s = ethers.formatUnits(v, t.decimals); return s.endsWith(".0") ? s.slice(0, -2) : s; };
  const fmt = (v, t) => (t.decimals == null ? `${v} 最小单位（${t.symbol}）` : `${units(v, t)} ${t.symbol}`);
  function parseAmount(str, decimals, what) {
    if (decimals == null) throw new Error(`读不到这个代币的小数位，不能换算${what}`);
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
    const w = { eth, sent: new Map() };
    // w.gate: what the page makes sure of last. Here, not before sendTransaction(): ethers waits a few times on
    // the way to the wallet, and a page may be put to sleep at each. It throws when nothing may be sent.
    const provider = new ethers.BrowserProvider({ request: async (x) => {
      if (x.method === "eth_sendTransaction" && w.gate) { try { await w.gate(); } catch (e) { w.held = e; throw e; } }
      return eth.request(x);
    } }, "any");
    const signer = await provider.getSigner();
    const account = await signer.getAddress();
    const chainId = Number((await provider.getNetwork()).chainId);
    Object.assign(w, { provider, signer, account, chainId });
    guardSender(w);
    const changed = () => { w.stale = true; location.reload(); }; // stale: a lookup still running must not write (gameFinder)
    eth.on?.("accountsChanged", changed);
    eth.on?.("chainChanged", changed);
    return w;
  }

  async function hashWindow(provider) {
    return (await provider.getCode(HISTORY)) !== "0x" ? 8191 : 256;
  }

  // ---------- sending ----------
  // Every transaction of these pages goes through w.signer.sendTransaction. Here it
  //   - asks the wallet itself which chain it is on, again right before sending, and names the chain in the
  //     transaction, so a wallet that moved to another chain cannot send it there;
  //   - returns as soon as the wallet gives the hash. ethers' own waits until the node knows the
  //     transaction; a page closed meanwhile would not have the hash.
  // Errors have notSent: true when the wallet certainly sent nothing.
  const txSig = (t) => ethers.id([t.to || "", t.data || "0x", BigInt(t.value || 0)].join("|").toLowerCase());
  function guardSender(w) {
    const { signer, provider, eth, account, chainId } = w;
    const sameChain = async () => {
      const now = Number(await eth.request({ method: "eth_chainId" }));
      if (w.stale || now !== chainId) throw new Error(`钱包现在连的是 chain ${now}，这一页打开时是 chain ${chainId}，没有送出。请把钱包切换回来，或重新整理页面。`);
    };
    signer.sendTransaction = async (tx) => {
      let req, block;
      try {
        await sameChain();
        req = { ...tx, from: account, chainId };
        [block, req.gasLimit] = await Promise.all([provider.getBlockNumber(), provider.estimateGas(req)]);
        await sameChain();
      } catch (e) { throw notSent(e); }
      let hash;
      w.held = null;
      try { hash = await signer.sendUncheckedTransaction(req); }
      catch (e) { if (w.held) throw notSent(w.held); throw isRefused(e) || e?.code === "INSUFFICIENT_FUNDS" ? notSent(e) : e; }
      if (!isHash(hash)) throw new Error("钱包没有回传交易 hash，不确定有没有送出。请先到区块浏览器或钱包的纪录确认，再决定要不要重做。");
      w.sent.set(hash, { sig: txSig(req), block });
      return { hash, from: account, to: req.to ?? null, data: req.data || "0x", value: BigInt(req.value || 0), chainId: BigInt(chainId) };
    };
  }
  const isRefused = (e) => e?.code === "ACTION_REJECTED" || e?.code === 4001 || e?.info?.error?.code === 4001;
  const notSent = (e) => { try { e.notSent = true; return e; } catch { return Object.assign(new Error(errMsg(e)), { notSent: true }); } };
  // The chain has decided: this transaction failed, or can never be mined any more.
  const settled = (msg, more) => Object.assign(new Error(msg), { settled: true, ...more });

  // What became of a transaction the node does not show: a wallet that speeds one up or cancels it sends
  // another with the same nonce. { rc } when that one does the same thing (or it was mined itself),
  // { cancelled } when it does something else, { unsure } when the nonce is used up and the node cannot show by
  // which transaction, null when nothing is known yet. Reads that fail throw, but for those of the past: many
  // nodes keep the state of the newest blocks only. scan: what earlier calls about it found out (used: the nonce is
  // used up).
  const NEAR_BLOCKS = 300; // as many are read one by one; the block among more is found by the account's nonce
  async function replacementOf(w, hash, { nonce, sig, block }, scan = {}) {
    const p = w.provider, used = async (at) => (await p.getTransactionCount(w.account, at)) > nonce;
    if (!(await used("latest"))) {
      // Asked about one block by its number: whichever node answers, the nonce was still free then.
      const at = await p.getBlockNumber();
      if (!(await used(at).catch(() => true))) scan.free = at;
      return null;
    }
    scan.used = true;
    const own = await p.getTransactionReceipt(hash);
    if (own) return { rc: own };
    const last = await headFrom(p), from = scan.next ?? Math.max(0, block, scan.free || 0);
    // What the transaction with this nonce in block n did; false: none there.
    const look = async (n) => {
      const b = await p.getBlock(n, true);
      if (!b) return null; // the node is behind
      const t = b.prefetchedTransactions.find((x) => same(x.from, w.account) && x.nonce === nonce);
      if (!t) return false;
      if (t.hash !== hash && txSig(t) !== sig) return { cancelled: true, hash: t.hash };
      const rc = await p.getTransactionReceipt(t.hash);
      return rc ? { rc } : null;
    };
    if (last - from > NEAR_BLOCKS) {
      const n = await firstBlock(used, Math.max(0, from - 1), last).catch(() => null), hit = n != null && (await look(n));
      if (hit) return hit;
    }
    for (let n = from; n <= last; n++) {
      if ((scan.read = (scan.read || 0) + 1) > NEAR_BLOCKS) return { unsure: true };
      const hit = await look(n);
      if (hit !== false) return hit;
      scan.next = n + 1;
    }
    return null;
  }
  // The first block after lo, up to hi, in which is(block) holds; null when it holds at lo or not at hi.
  async function firstBlock(is, lo, hi) {
    if ((await is(lo)) || !(await is(hi))) return null;
    while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (await is(mid)) hi = mid; else lo = mid; }
    return hi;
  }

  // Waits for a sent transaction, or for the one that replaced it. known: { sig, block, nonce } as far as it
  // is known; onSeen(nonce) once the node shows the transaction. Returns the receipt (its hash may be another
  // one). Errors: settled (failed on the chain, or cancelled), else unsure: the outcome is not known. As long as the
  // node shows the transaction waiting, or another one with its nonce, this waits as well; nowhere to be seen for
  // UNSEEN_MS, whether it was before or not, ends it: a node may drop a transaction for good.
  const UNSEEN_MS = 180e3;
  async function waitTx(w, hash, known = {}, onSeen) {
    const p = w.provider, k = { sig: null, block: 0, nonce: null, ...known }, scan = {};
    const lost = (why) => Object.assign(new Error(`交易 ${hash} 已送出，但查不到结果（${why}）。请先到区块浏览器确认，再决定要不要重做。`), { unsure: true });
    let seen = k.nonce != null, last = Date.now(), fails = 0, unsure = 0;
    for (let n = 0; ; n++) {
      let rc = null;
      try {
        rc = await p.getTransactionReceipt(hash);
        if (!rc) {
          const t = await p.getTransaction(hash);
          // A transaction from another account (a smart wallet's bundler) says nothing about our nonce.
          if (t && !seen) { seen = true; if (same(t.from, w.account)) { k.nonce = t.nonce; k.sig = txSig(t); onSeen?.({ nonce: k.nonce, sig: k.sig }); } }
          if (t && t.blockNumber == null && !scan.used) last = Date.now();
        }
        if (!rc && k.nonce != null && k.sig) {
          const r = await replacementOf(w, hash, k, scan);
          if (r?.cancelled) throw settled(`交易已在钱包取消（被 ${r.hash} 取代）`);
          rc = r?.rc || null;
          if (r?.unsure && ++unsure >= 3) throw Object.assign(lost("同一个 nonce 已经被用掉，但节点查不到是哪一笔交易，分不出是加速成功还是取消"), { final: true });
          if (!rc && !scan.used && Date.now() - last > UNSEEN_MS / 2 && (await p.getTransactionCount(w.account, "pending")) > k.nonce) last = Date.now();
        }
        fails = 0;
      } catch (e) {
        if (e.settled || e.final) throw e;
        if (++fails >= 5) throw lost(errMsg(e));
      }
      if (rc) {
        if (rc.status === 0) throw settled("交易失败（reverted）", { receipt: rc });
        if (rc.status !== 1) throw lost("节点没有说这笔交易成功还是失败");
        return rc;
      }
      if (Date.now() - last > UNSEEN_MS) throw lost(scan.used ? "同一个 nonce 已经被用掉，但节点查不到是哪一笔交易，分不出是加速成功还是取消" : seen ? "节点先前有这笔交易，现在查不到了，可能已经被丢弃" : "节点一直没有这笔交易");
      await new Promise((r) => setTimeout(r, Math.min(3000, 250 + n * 150)));
    }
  }

  // Sends the transaction fn() makes with w.signer and waits for one confirmation; onSent(hash, { sig, block })
  // runs as soon as the wallet returns the hash (callers persist it so a reload can resume).
  async function sendAndWait(w, fn, onSent, onSeen) {
    const { hash } = await fn(), known = w.sent.get(hash) || {};
    onSent?.(hash, known);
    return waitTx(w, hash, known, onSeen);
  }

  // Logs matching filter from a block to the chain's end, in smaller pieces where the node refuses large ones:
  // { logs, to }, `to` the last block searched. Throws when any piece cannot be read, when it would take too
  // many questions, or when the node has not got to block `need` yet: "could not look" must not pass for
  // "nothing there".
  const LOG_REQUESTS = 300;
  async function logsSince(provider, filter, from, need = 0) {
    // send(), not getBlockNumber() and getLogs(): ethers answers those again from memory for a moment
    const to = await headFrom(provider, need), logs = [], hex = ethers.toQuantity;
    let step = 10000, asked = 0, refused = "";
    for (let a = from; a <= to;) {
      if (asked + Math.ceil((to - a + 1) / step) > LOG_REQUESTS) throw new Error(`还有 ${to - a + 1} 个区块要查，节点限制每次能查的区块数，缩到每次 ${step} 个要问太多次。请在钱包换一个限制较宽的 RPC 节点${refused}`);
      const b = Math.min(to, a + step - 1);
      asked++;
      try { logs.push(...await provider.send("eth_getLogs", [{ ...filter, fromBlock: hex(a), toBlock: hex(b) }])); a = b + 1; }
      catch (e) {
        refused = `。节点的回应：${e?.error?.message || e?.info?.error?.message || errMsg(e)}`; // ethers' own message says nothing about the limit
        if (b === a) throw new Error(`节点拒绝查询事件，一次只查 1 个区块也不行${refused}`);
        step = Math.max(1, Math.floor((b - a + 1) / 4));
      }
    }
    return { logs, to };
  }
  // The node's newest block. Throws when it is older than `need`: what was looked for may be in blocks it has not got.
  async function headFrom(provider, need = 0) {
    const answer = await provider.send("eth_blockNumber", []), head = Number(answer);
    if (!/^(0x[0-9a-f]+|\d+)$/i.test(String(answer)) || !Number.isSafeInteger(head)) throw new Error("节点没有回传最新区块");
    if (!(head >= need)) throw new Error(`节点的最新区块是 ${head}，要到 ${need} 以后才查得出来，所以这次还没有查。节点可能落后，请等一下再试`);
    return head;
  }

  // ---------- sending once: a saved record, one tab at a time ----------
  // deploy.html's job and admin.html's deposits. What is about to be sent is written to localStorage (`key`) before the
  // wallet is asked, so that a page opened later knows of it; whatever cannot be told about it stops, and is not
  // counted as "not sent". The record j has: createdAt (which one it is), steps ([{ id, status, tx, asked, ... }], one
  // after the other), from (nothing of it is in this block or before), skip (hashes known to be something else), seq, head.
  // words: what the page calls all this, whole sentences (deploy.html, admin.html).
  const BUSY = {}, sameAddr = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const LEASE_MS = 180e3, LEASE_OWN_MS = 150e3; // timers of a tab in the background run once a minute
  const ANSWER_MS = 5000;
  const HOUSE_IFACE = new ethers.Interface(["function fundHouse(address token, uint256 amount) payable", "event HouseFunded(address indexed from, address indexed token, uint256 amount)"]);
  const locksMissing = () => !navigator.locks?.request;
  // What the promise gives, or an error when it takes longer than ms: a node may never answer.
  const inTime = (promise, ms) => { let t; return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new Error("timeout")), ms); })]).finally(() => clearTimeout(t)); };
  // deploy.html's saved job. null: it writes that itself when one is given up or a new one is begun.
  function isJob(j) {
    const obj = (x) => !!x && typeof x === "object" && !Array.isArray(x), all = (l, f) => Array.isArray(l) && l.every(f);
    return j === null || (obj(j) && ["running", "done"].includes(j.state) && all(j.steps, (s) => obj(s) && typeof s.id === "string") && j.steps.length > 0 && obj(j.impls) && (j.v !== 2 || Number.isSafeInteger(j.from))
      && obj(j.routers) && Object.entries(j.routers).every(([k, a]) => gameByKey(k) && ethers.isAddress(a))
      && obj(j.config) && all(j.config.games, (k) => !!gameByKey(k)) && all(j.config.tokens, (t) => obj(t) && ethers.isAddress(t.address)));
  }
  const currentStep = (j) => j?.steps?.find((x) => x.status !== "done");
  // admin.html's saved deposit into one game (deploy.html looks at it before it pays in).
  const fundKey = (w, router) => `gameops_fund:${w.chainId}:${w.account}:${router}`.toLowerCase();
  const isFund = (w, router) => (j) => {
    const obj = (x) => !!x && typeof x === "object" && !Array.isArray(x), int = (x) => Number.isSafeInteger(x) && x >= 0, maybe = (x, f) => x == null || f(x);
    const hash = (x) => ethers.isHexString(x, 32), hashes = (l) => Array.isArray(l) && l.every(hash);
    const paid = (x) => obj(x.token) && ethers.isAddress(x.token.address) && typeof x.token.symbol === "string" && int(x.token.decimals) && /^[1-9]\d*$/.test(x.amount);
    if (!obj(j) || j.v !== 1 || j.chainId !== w.chainId || !sameAddr(j.account, w.account) || !sameAddr(j.router, router) || !hashes(j.skip)) return false;
    if (!maybe(j.last, (x) => obj(x) && paid(x) && hash(x.tx) && int(x.at))) return false;
    return j.state === "idle" || (j.state === "open" && paid(j) && int(j.createdAt) && int(j.from) && maybe(j.seq, int) && maybe(j.head, int)
      && Array.isArray(j.steps) && j.steps.length > 0 && !!currentStep(j) && j.steps.every((s) => obj(s) && ["approve", "fund"].includes(s.id) && maybe(s.tx, hash) && maybe(s.nonce, int) && maybe(s.first, int) && maybe(s.block, int) && maybe(s.sig, hash)));
  };

  function sendStore(w, key, words) {
    const s = { key, saved: null, holds: null };
    const raw = () => { try { return localStorage.getItem(key); } catch { return undefined; } }; // undefined: it cannot be read, which is not "nothing saved" (null)
    // The record is this page's to write, and its next transaction this page's to send, only while it is still what this
    // page read or wrote last (saved) and the lease, where there is one, is still its own. Asked again after every wait.
    const owns = () => { const text = raw(); return (!s.holds || s.holds()) && text !== undefined && text === s.saved; };
    const lost = () => Object.assign(new Error(words.lost), { lost: true });
    const keep = (j) => { if (!owns()) throw lost(); const ok = lsSet(key, j); if (ok) s.saved = raw(); return ok; };
    // It is what a page opened later goes by: when it cannot be written, nothing may be sent.
    const save = (j) => { if (!keep(j)) throw new Error(words.cannotSave); };
    // null: nothing saved. What is not valid, or cannot be read, is kept as { broken: the text }: it may be all that is left of a
    // transaction under way, so only the operator gives it up.
    // read() makes it this page's own, only inside lock(); parse() is for showing it.
    const read = (valid) => parse(s.saved = raw(), valid);
    const parse = (text, valid) => {
      let j;
      if (text === null) return null;
      if (text === undefined) text = "浏览器现在读不到保存的内容。请检查浏览器的网站存储设置，再重新整理本页。";
      try { j = JSON.parse(text); } catch {}
      return valid(j) ? j : { broken: text, createdAt: text, state: "broken", steps: [] };
    };

    // Runs fn while no other tab of this browser (nor this one) does; BUSY when one does.
    const lock = (fn) => (locksMissing() ? withLease(`gameops_lease:${key}`, fn)
      : navigator.locks.request(`gameops:${key}`, { ifAvailable: true }, (l) => (l ? fn() : BUSY)));
    // Without navigator.locks (old browsers, some wallets' built-in ones): a lease in localStorage, renewed
    // while the work goes on. Two tabs that take it at the same moment both look again after a while: the
    // last one written has it. A tab that slept (another one may take over after LEASE_MS) has lost it for good some time
    // before that. That keeps tabs out of each other's way; that only one of them sends is up to claim().
    async function withLease(name, fn) {
      const id = ethers.hexlify(ethers.randomBytes(12)), at = () => lsGet(name, null), mine = () => { const x = at(); return x?.id === id && Math.abs(Date.now() - x.at) < LEASE_OWN_MS; };
      const write = () => lsSet(name, { id, at: Date.now() });
      const x = at();
      if (x && Math.abs(Date.now() - x.at) < LEASE_MS) return BUSY;
      const free = () => { if (at()?.id === id) localStorage.removeItem(name); }; // never another tab's
      let beat;
      addEventListener("pagehide", free); // before anything is awaited: the page may be left at any time from here on
      try {
        if (!write() || !mine()) throw new Error(words.cannotSave);
        await new Promise((r) => setTimeout(r, 500));
        if (!mine()) return BUSY;
        s.holds = mine;
        beat = setInterval(() => { if (mine()) write(); }, 5000);
        return await fn();
      } finally { clearInterval(beat); removeEventListener("pagehide", free); free(); s.holds = null; }
    }
    // Without navigator.locks: which transaction of the record is the next one, { job, seq } in IndexedDB. A page that slept,
    // or is slow to hear of another one's changes, may read old values from localStorage; reading and writing in one
    // IndexedDB transaction is one step for all tabs. Every transaction needs its own number, taken right before the wallet is
    // asked (sendGate). So no two pages send the same one, and whoever continues knows that one may have been sent.
    // next(value) gives the new value, undefined leaves it. Returns the value before.
    async function claim(next) {
      let db;
      try {
        return await Promise.race([(async () => {
          db = await new Promise((yes, no) => {
            const r = indexedDB.open("gameops_claims", 1);
            r.onupgradeneeded = () => r.result.createObjectStore("claims");
            r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error);
          });
          return new Promise((yes, no) => {
            const tx = db.transaction("claims", "readwrite"), all = tx.objectStore("claims"), r = all.get(key);
            r.onsuccess = () => { const x = next(r.result ?? null); if (x !== undefined) all.put(x, key); };
            tx.oncomplete = () => yes(r.result ?? null); tx.onabort = tx.onerror = () => no(tx.error);
          });
        })(), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 10e3))]);
      } catch (e) {
        throw new Error(`这个浏览器没有办法保证只有一个分页在送出交易，所以没有送出。请用 https 网址打开本页，或换一个新版浏览器（不要用无痕模式）再试。（${errMsg(e)}）`);
      } finally { db?.close(); }
    }
    // The last thing before the wallet gets a transaction of j (connectWallet's w.gate). Nothing may be awaited after claim().
    // For one transaction: what else the page sends later (暂停, 提现) has nothing to do with this record.
    const sendGate = (j, hold) => async () => {
      w.gate = null;
      if (locksMissing()) {
        const seq = j.seq || 0, was = await claim((x) => (x?.job === j.createdAt && x.seq === seq ? { job: x.job, seq: seq + 1 } : undefined));
        if (was?.job !== j.createdAt || was.seq !== seq) throw lost();
        j.seq = seq + 1; save(j);
      }
      if (!owns()) throw lost();
      const why = hold?.();
      if (why) throw new Error(why);
    };
    // A new record: it takes the numbers from here on.
    const begin = async (j) => { if (locksMissing()) await claim(() => (owns() ? { job: j.createdAt, seq: 0 } : undefined)); save(j); };
    // Before a record is gone on with: transactions it does not know of make its current step one that may have been sent.
    async function checkClaims(j) {
      if (!locksMissing()) return;
      const was = await claim((x) => (x ? undefined : { job: j.createdAt, seq: j.seq || 0 }));
      if (was && was.job !== j.createdAt) throw new Error(words.otherRecord);
      if (was?.seq > (j.seq || 0)) { j.seq = was.seq; const c = currentStep(j); if (c) c.asked = true; save(j); }
    }
    // The record is over: a page that still has it may not send any more. When this fails, owns() still keeps it from sending.
    const endClaims = async () => { if (locksMissing()) await claim(() => (owns() ? { job: null, seq: 0 } : undefined)).catch(() => {}); };

    // Sends a step's transaction at most once, however often the record is continued. Money goes with some of
    // them, so whatever cannot be told stops it (nothing is sent) instead of counting as "not sent":
    //   1. there is a hash: that transaction is read and waited for. A failing read stops, the hash stays;
    //   2. the node does not know it, or there is none: find(need) looks for what the step does on the chain.
    //      { rc } or { address }: done, taken over. { other }: something alike that is not it. Without these it
    //      found nothing up to block `to`; no `to`: it has no way to look. A node that is not past the block the
    //      transaction was sent in, or older than what this page has seen, has not looked: that is a failing read;
    //   3. replaced in the wallet, same content: that one counts; cancelled: may be sent again;
    //   4. else, when it may have been sent (tx or asked), or there is { other }: the operator decides (ask).
    // want: { to, data, value } of the step. That a transaction succeeded does not say that it is this one: whichever way its
    // hash got here, it counts only when it is the same in all of them (notOurs, or differs(t, rc) of the page), else the
    // operator decides. Without want the caller checks what came of it (the code of a contract, an allowance).
    // lookOnly: does all of this but never gets to the wallet; null when there is nothing to look for. For what a page does
    // by itself. onSent: the hash is saved. Returns { rc } or { address }.
    // hold(): why nothing may be sent now, "" when it may. Asked before the chain is searched, as what is found there may belong to
    // whatever holds it up, and once more right before the wallet. A transaction known by its hash is looked up all the same.
    async function sendOnce(j, s, { want, find, send, hold, differs = (t, rc) => notOurs(j, want, t, rc?.blockNumber), lookOnly = false, onSent }) {
      const p = w.provider;
      if (s.tx && (j.skip || []).includes(s.tx)) Object.assign(s, { tx: null, asked: true, nonce: null, sig: null, first: null }); // the operator was told that it is another one
      const known = { sig: want ? txSig(want) : s.sig, block: s.block ?? j.from, nonce: s.nonce ?? null };
      const seen = (x) => { Object.assign(s, x); save(j); };
      const forget = () => { Object.assign(s, { tx: null, asked: false, nonce: null, sig: null, first: null }); keep(j); };
      const right = async (hash, t, rc) => {
        if (!want) return;
        if (!t) try { t = await p.getTransaction(hash); if (!t) throw new Error("节点没有回传交易"); }
          catch (e) { throw new Error(words.unread(hash, errMsg(e))); }
        const bad = differs(t, rc);
        if (bad.length) throw Object.assign(new Error(`交易 ${hash} 和这一步不同（${bad.join("、")}），不能当成已经完成，所以停在这里，没有再送出。请先到区块浏览器确认，再决定要不要重新送出这一步。`), { ask: true, other: [hash] });
      };
      const saw = (block) => { j.head = Math.max(j.head || 0, block || 0); }; // the newest block any node has shown this record
      const read = (fn) => fn().catch((e) => { throw new Error(words.readFailed(errMsg(e))); });
      // Another account sent it for this wallet (a smart wallet), and it failed: that says nothing about the step, which may
      // have been done by another transaction. null: looked for and not found, and the operator said to send it again.
      const relayed = async (rc) => {
        const hit = await read(() => find(Math.max((s.block ?? j.from) + 1, j.head || 0, rc.blockNumber))).catch((e) => { throw Object.assign(e, { unsure: true }); });
        saw(hit.to);
        if (hit.rc) { s.tx = hit.rc.hash; return hit; }
        if (s.again && !hit.other) return null;
        throw Object.assign(new Error(`交易 ${s.tx} 是别的账户代送的，没有成功；这一步可能已经由另一笔交易完成，但${hit.to == null ? "这里没有办法从链上查出来" : `链上查到区块 ${hit.to} 为止没有找到`}，所以不确定，也没有重送。请先到区块浏览器和钱包的交易纪录确认，再决定要不要重新送出。`), { ask: true, unsure: true, other: hit.other });
      };
      const outcome = async (fn) => {
        let rc;
        try { rc = await fn(); }
        catch (e) {
          if (e.settled && want && e.receipt && !sameAddr(e.receipt.from, w.account)) return relayed(e.receipt);
          if (e.settled) forget();
          throw e;
        }
        s.tx = rc.hash; saw(rc.blockNumber); await right(rc.hash, null, rc); return { rc };
      };
      if (s.tx) {
        const [rc, t] = await read(() => Promise.all([p.getTransactionReceipt(s.tx), p.getTransaction(s.tx)]));
        if (rc || t) await right(s.tx, t, rc); // also one that failed or waits: it says nothing about this step
        const done = (rc || t) && await outcome(() => waitTx(w, s.tx, known, seen));
        if (done) return done;
        if (rc || t) Object.assign(s, { tx: null, asked: true, nonce: null, sig: null, first: null });
      }
      const why = hold?.();
      if (why) throw new Error(why);
      const need = s.tx || s.asked ? Math.max((s.block ?? j.from) + 1, j.head || 0) : 0;
      const hit = s.old ? {} : await read(() => find(need));
      saw(hit.rc?.blockNumber ?? hit.to);
      if (hit.rc || hit.address) { if (hit.rc) s.tx = hit.rc.hash; return hit; }
      let unsure = false;
      if (s.tx && s.nonce != null) {
        const x = await read(() => replacementOf(w, s.tx, known));
        if (x?.cancelled) { forget(); throw new Error(words.cancelled); }
        if (x?.rc) return outcome(() => waitTx(w, x.rc.hash, known));
        unsure = !!x?.unsure;
      }
      if (!s.again && (hit.other || s.tx || s.asked)) {
        const looked = hit.to == null ? "这里也没有办法从链上查出它的结果" : `链上查到区块 ${hit.to} 为止也没有找到它的结果`;
        const why = hit.other ? words.other(hit.other.join("、"))
          : unsure ? `上一次送出的交易 ${s.tx} 的 nonce 已经被用掉，但节点查不到是哪一笔交易，不确定是加速成功还是取消；${looked}，所以没有重送。`
          : s.tx ? `节点查不到上一次送出的交易 ${s.tx}，${looked}。它可能还在等待，所以没有重送。`
          : `上一次可能已经送出交易，但这里没有它的 hash，${looked}，所以没有重送。`;
        throw Object.assign(new Error(why + "请先到区块浏览器和钱包的交易纪录确认，再决定要不要重新送出。"), { ask: true, other: hit.other });
      }
      if (lookOnly) return null;
      const before = Object.fromEntries(["tx", "asked", "old", "nonce", "sig", "block", "first"].map((k) => [k, s[k] ?? null]));
      const [head, first] = await read(() => Promise.all([headFrom(p), p.send("eth_getTransactionCount", [w.account, "latest"]).then((x) => ethers.getNumber(x))])); // send(): as in logsSince
      saw(head); // what is sent now can only be in a later block than this
      Object.assign(s, { status: "todo", asked: true, again: false, old: false, tx: null, nonce: null, sig: null, block: j.head, first });
      save(j); // before the wallet is asked: closing the page now must not look like "never sent"
      w.gate = sendGate(j, hold);
      return outcome(() => sendAndWait(w, send || (() => w.signer.sendTransaction(want)), (h, k) => { Object.assign(s, { tx: h, status: "sent", sig: k.sig }); save(j); onSent?.(h); }, seen)
        .catch((e) => { if (e.notSent && !e.lost) { Object.assign(s, before); keep(j); } throw e; }) // an earlier transaction is as unknown as it was
        .finally(() => { w.gate = null; }));
    }
    // In what transaction t (mined in `block`, if it is) differs from the one a step makes; [] when it is that one.
    // The block j.from is what a node said, and may have been too high. So one that has the hash of a step is not too early when its nonce
    // was still free when that step was sent (first): no transaction from before can have such a nonce.
    function notOurs(j, want, t, block) {
      const s = j.steps.find((x) => x.tx && x.tx === t.hash), after = s?.first != null && sameAddr(t.from, w.account) && t.nonce >= s.first;
      return [!sameAddr(t.from, w.account) && "送出的钱包", !sameAddr(t.to, want.to) && "送往的合约", t.data.toLowerCase() !== want.data.toLowerCase() && "设置、代币或金额",
        t.value !== BigInt(want.value || 0) && "附带的原生币数量", block != null && !j.old && !after && block <= j.from && words.tooEarly].filter(Boolean);
    }
    // For find() in sendOnce(). A deposit on the chain although the record does not know: HouseFunded of this wallet on this
    // router since the record began, of the same transaction (differs, as above).
    async function findDeposit(j, router, token, want, need, differs = (t, rc) => notOurs(j, want, t, rc.blockNumber)) {
      const p = w.provider, other = [];
      const { logs, to } = await logsSince(p, { address: router, topics: HOUSE_IFACE.encodeFilterTopics("HouseFunded", [w.account, token]) }, j.from + 1, need);
      for (const l of logs) {
        if ((j.skip || []).includes(l.transactionHash)) continue;
        const [tx, rc] = await Promise.all([p.getTransaction(l.transactionHash), p.getTransactionReceipt(l.transactionHash)]);
        if (!tx || !rc) throw new Error("节点查不到注资交易 " + l.transactionHash);
        if (!differs(tx, rc).length) return { rc };
        other.push(l.transactionHash);
      }
      return other.length ? { other, to } : { to };
    }
    // What the chain says now about a step's transaction whose outcome is not known, in words; "" when it certainly failed.
    async function stateOf(s) {
      const p = w.provider;
      const known = async () => {
        if (s.tx) {
          const rc = await p.getTransactionReceipt(s.tx);
          if (rc?.status === 0) return sameAddr(rc.from, w.account) ? "" : `上一次送出的交易 ${s.tx} 是别的账户代送的，没有成功，但这一步可能已经由另一笔交易完成，不确定有没有成功。`;
          if (rc?.status === 1) return `上一次送出的交易 ${s.tx} 已经成功。`;
          if (rc) return `上一次送出的交易 ${s.tx} 已经上链，但节点没有说成功还是失败，不确定有没有成功。`;
          if (await p.getTransaction(s.tx)) return `上一次送出的交易 ${s.tx} 还在等待上链。`;
        }
        const [latest, pending] = await Promise.all(["latest", "pending"].map((at) => p.getTransactionCount(w.account, at)));
        return pending > latest ? `这个钱包有 ${pending - latest} 笔交易还在等待上链，可能包含上一次送出的这一步。` : "上一次可能已经送出交易，节点看不到它在等待，但不确定有没有成功。";
      };
      try { return await inTime(known(), ANSWER_MS); }
      catch { return "现在读不到链上的状态，不确定上一次送出的交易有没有成功。"; }
    }
    return Object.assign(s, { raw, owns, keep, save, read, parse, lock, begin, checkClaims, endClaims, sendOnce, notOurs, findDeposit, stateOf });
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

  // ---------- 找回游戏: the games this wallet owns, without relying on this browser's records ----------
  // One finder per connected wallet, shared by deploy.html, config.html and admin.html: it owns the
  // list, the write-back to localStorage and the rules; pages only render it (SPEC §7.5).
  //
  //   1. Leads (never trusted): this browser's records, one block explorer request, the factories'
  //      CREATE addresses (nonce), addresses typed in.
  //   2. Every lead is read again through the wallet's own RPC. A router is "verified" only when
  //        - its GameDeployed log, in a receipt of that RPC, was emitted by a factory whose code is a
  //          known build, in a transaction this wallet itself sent to that factory, and names this
  //          wallet as owner;
  //        - owner() is this wallet now, and implementation() is a known build.
  //      owner() and today's code alone prove nothing: a genuine router can have been pointed at
  //      another impl, had its storage rewritten, been pointed back and handed over.
  //   3. Anything else this wallet owns is listed as "unconfirmed" with the reason, never picked
  //      automatically. Routers it no longer owns are left out.
  // A failed read never removes anything: it is said in state.problems.
  const T_DEPLOYED = ethers.id("GameDeployed(uint8,address,address,address)");
  const FOUND_TTL = 10 * 60e3;  // one explorer request per chain and wallet in this time (or 重新查询)
  const MAX_LEADS = 300;        // transactions read from an explorer reply, and routers read per factory
  const EXPLORER_ROWS = 1000;   // Blockscout returns at most this many logs
  const FIND_IFACE = new ethers.Interface(ROUTER_ABI);
  const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
  const isHash = (h) => typeof h === "string" && /^0x[0-9a-f]{64}$/i.test(h);
  const topicOf = (a) => ethers.zeroPadValue(a, 32).toLowerCase();
  const addressIn = (topic) => (isHash(topic) && /^0x0{24}/.test(topic) ? ethers.getAddress("0x" + topic.slice(26)) : null);

  // The known build (KNOWN_CODE entry) this runtime code is, or null. What is ignored comes from the
  // entry, not from the code being checked.
  function knownBuild(hex) {
    const size = (hex.length - 2) / 2;
    let bytes;
    for (const e of KNOWN_CODE) {
      if (e[2] !== size) continue;
      bytes ||= ethers.getBytes(hex);
      const b = new Uint8Array(bytes);
      for (const [s, l] of e[3]) b.fill(0, s, s + l);
      if (ethers.keccak256(b) === e[4]) return e;
    }
    return null;
  }

  // The block explorer whose Blockscout-style API is asked for this chain: { url, builtin }, null when
  // there is none, { bad: true } when the address given cannot be used. Chains of CHAINS only use their
  // logsApi; any other chain the explorer typed in, or the one Chainlist gave. Https only (http for this machine).
  function explorerApi(chainId, typed) {
    const c = CHAINS[Number(chainId)], raw = c ? c.logsApi : typed;
    if (!raw) return null;
    try {
      const u = new URL(String(raw).trim()), local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
      if ((u.protocol !== "https:" && !(local && u.protocol === "http:")) || u.username || u.password) return { bad: true };
      return { url: u.origin + u.pathname.replace(/\/+$/, "") + "/", builtin: !!c };
    } catch { return { bad: true }; }
  }
  const isLink = (s) => { try { const u = new URL(String(s).trim()); return /^https?:$/.test(u.protocol) && !u.username && !u.password; } catch { return false; } };
  // One request: the hashes of the transactions whose GameDeployed names `account` as owner. Throws
  // on anything that is not a clear answer (other: true when the reply is not that of such an API at
  // all, else it may work later); an empty answer is only the exact "No logs found" shape. The hashes
  // are leads: nothing else of the reply is used.
  async function askExplorer(api, account) {
    const u = new URL("api", api.url);
    for (const [k, v] of Object.entries({ module: "logs", action: "getLogs", fromBlock: "0", toBlock: "latest", topic0: T_DEPLOYED, topic3: topicOf(account), topic0_3_opr: "and" })) u.searchParams.set(k, v);
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
    const badShape = (other = true) => Object.assign(new Error("区块浏览器回应的格式不对"), { other });
    let j;
    try {
      const r = await fetch(u, { signal: ctl.signal, cache: "no-store", credentials: "omit" });
      if (r.status === 429) throw new Error("区块浏览器限制查询次数，请过几分钟再试");
      if (!r.ok) throw new Error(`区块浏览器回应 HTTP ${r.status}`);
      j = await r.json().catch((e) => { if (e?.name === "AbortError") throw e; throw badShape(); });
    } catch (e) {
      if (e?.name === "AbortError") throw new Error("区块浏览器逾时没有回应");
      throw e instanceof TypeError ? new Error("连不上区块浏览器") : e;
    } finally { clearTimeout(timer); }
    const rows = j?.result;
    if (!Array.isArray(rows)) throw badShape(String(j?.status) !== "0"); // status "0": its own error message, e.g. a rate limit
    if (!rows.length) {
      if (/^no (logs|records) found$/i.test(String(j.message || "").trim())) return { txs: [], full: false };
      throw badShape(String(j.status) !== "0");
    }
    const txs = [...new Set(rows.map((r) => r?.transactionHash).filter(isHash).map((h) => h.toLowerCase()))];
    if (!txs.length) throw badShape();
    return { txs: txs.slice(-MAX_LEADS), full: txs.length > MAX_LEADS || rows.length >= EXPLORER_ROWS };
  }

  // One question to the same API for admin.html's statistics: the reply's JSON, or an Error with a reason to
  // show (timeout: true when nothing came in `ms`; the caller may then ask for less, never repeat it).
  // stop: an AbortSignal of the caller's; the request ends with it.
  async function readExplorer(api, params, stop, ms = 12000) {
    const u = new URL("api", api.url), ctl = new AbortController(), end = () => ctl.abort(), timer = setTimeout(end, ms);
    stop?.addEventListener("abort", end); if (stop?.aborted) end();
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    try {
      const r = await fetch(u, { signal: ctl.signal, cache: "no-store", credentials: "omit" });
      if (r.status === 429) throw new Error("区块浏览器限制查询次数");
      if (!r.ok) throw new Error(`区块浏览器回应 HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (ctl.signal.aborted) throw Object.assign(new Error("区块浏览器逾时没有回应"), { timeout: true });
      throw e instanceof SyntaxError ? new Error("区块浏览器回应的格式不对") : e instanceof TypeError ? new Error("连不上区块浏览器") : e;
    } finally { clearTimeout(timer); stop?.removeEventListener("abort", end); }
  }

  // Whether a failed call looks like the contract's own refusal (the EVM reverted) and not like a node,
  // network or wallet problem. A guess from the nested errors wallets and ethers build, so it only decides
  // whether to ask again, what to say and which reason to show; never whether a game stays listed.
  // Clear evidence is code 3, a message of a failed execution, or revert data that is not empty. A sign of
  // a node problem outweighs all of it, and an error too deep or too large to read to the end is no revert.
  const EVM_FAILED = /execution reverted|transaction reverted|vm exception while processing|vm execution error|invalid opcode|bad instruction|(bad|invalid) jump|stack underflow|out of gas/i;
  const REVERTED_FIRST = /^\W*(error: *)?(vm exception while processing transaction: *)?(execution |transaction )?revert(ed)?\b/i; // a reason given after it may say anything
  const NODE_FAILED = /header not found|missing trie node|block not found|unknown block|pruned|rate.?limit|too many requests|limit exceeded|timed? ?out|aborted|not available|unavailable|connection|network|failed to fetch|overloaded/i;
  function isRevert(error) {
    const get = (o, k) => { try { return o[k]; } catch { return undefined; } };
    const seen = new Set();
    let revert = false, level = [error];
    for (let depth = 0; level.length; depth++) {
      const next = [];
      for (const x of level) {
        const plain = typeof x === "string"; // some wallets give the inner error as text
        if (!plain && (!x || typeof x !== "object" || seen.has(x))) continue;
        if (depth >= 12 || seen.size >= 100) return false; // more than any wallet nests (two of its layers inside ethers' own are 7 deep)
        const code = plain ? undefined : get(x, "code"), data = plain ? undefined : get(x, "data");
        // ethers calls every failed eth_call a CALL_EXCEPTION, a node that is down too: its words are not the node's.
        const message = plain ? x : code === "CALL_EXCEPTION" ? "" : get(x, "message"), text = typeof message === "string" ? message : "";
        if (code === -32005 || code === 429) return false; // limits
        if (REVERTED_FIRST.test(text)) revert = true;
        else if (NODE_FAILED.test(text)) return false;
        else if (EVM_FAILED.test(text)) revert = true;
        if (code === 3 || (typeof data === "string" && /^0x([0-9a-f]{2})+$/i.test(data))) revert = true;
        if (!plain) { seen.add(x); next.push(data, ...["error", "info", "originalError", "cause"].map((k) => get(x, k))); }
      }
      level = next;
    }
    return revert;
  }

  // Reads for one run: at most 6 at a time, each with a time limit and one retry; code is read once
  // per address. Whatever is not the kind of value asked for throws, so nobody can take it for an answer.
  function reader(provider) {
    let busy = 0;
    const queue = [], codes = new Map(), blocks = new Map();
    const slot = async (fn) => {
      if (busy >= 6) await new Promise((r) => queue.push(r)); else busy++;
      try { return await fn(); } finally { if (queue.length) queue.shift()(); else busy--; }
    };
    const once = (method, params, ms) => {
      let timer;
      return Promise.race([provider.send(method, params), new Promise((_, no) => { timer = setTimeout(() => no(new Error("节点逾时没有回应")), ms); })]).finally(() => clearTimeout(timer));
    };
    const send = (method, params) => slot(() => once(method, params, 15000).catch((e) => { if (isRevert(e)) throw e; return once(method, params, 15000); }));
    const memo = (map, k, fn) => { if (!map.has(k)) map.set(k, fn().catch((e) => { map.delete(k); throw e; })); return map.get(k); };
    return {
      provider, send,
      // Logs of the whole chain: many nodes refuse or never answer, so tried once and outside the 6 places.
      allLogs: (address, topics) => once("eth_getLogs", [{ address, fromBlock: "0x0", toBlock: "latest", topics }], 12000),
      code: (a) => memo(codes, a.toLowerCase(), async () => { const c = await send("eth_getCode", [a, "latest"]); if (typeof c !== "string" || !/^0x([0-9a-f]{2})*$/i.test(c)) throw new Error("节点回应的格式不对"); return c; }),
      // The address a view function returns; throws when there is none. `refused` on the error: it was the
      // contract that gave none (it reverted, or returned something else), as far as one can tell.
      async address(to, fn) {
        const refused = () => Object.assign(new Error("合约没有正常回答"), { refused: true });
        let r;
        try { r = await send("eth_call", [{ to, data: FIND_IFACE.encodeFunctionData(fn) }, "latest"]); } catch (e) { throw isRevert(e) ? refused() : e; }
        if (typeof r !== "string") throw new Error("节点回应的格式不对");
        const a = addressIn(r);
        if (!a) throw refused();
        return a;
      },
      time: (n) => memo(blocks, n, async () => Number((await send("eth_getBlockByNumber", ["0x" + n.toString(16), false])).timestamp)),
    };
  }
  // Whether the code at an address is a GameFactory build we know (this page's, or an earlier one).
  async function factoryBuild(rd, a) {
    const code = await rd.code(a);
    if (code === "0x") return { known: false, current: false };
    const current = !factoryDiff(code, (await loadBytecode()).contracts.GameFactory);
    return { known: current || knownBuild(code)?.[0] === "GameFactory", current };
  }
  // { game, version } of an impl whose code is a known build (with the extension it was released with), or null.
  async function implBuild(rd, a) {
    const code = await rd.code(a);
    if (code === "0x") return null;
    const e = knownBuild(code), name = e ? e[0] : await bundledNameOf(rd.provider, code); // a new build is bundled before it is in KNOWN_CODE
    const game = GAMES.find((g) => g.impl === name);
    if (!game) return null;
    if (!e) return { game, version: (await loadBytecode()).contracts[name].version };
    if (e[6]) {
      const words = e[3].slice(0, -1).map(([s, l]) => ethers.dataSlice(code, s, s + l)); // the last ignored range is the metadata hash
      const ext = words.every((w) => w === words[0]) ? addressIn(words[0]) : null;
      if (!ext || knownBuild(await rd.code(ext))?.[4] !== e[6]) return null;
    }
    return { game, version: e[1] };
  }

  // { game, version } when the contract is a build we released (bundled here or before), else null: a version()
  // that says so proves nothing. A failing read throws.
  const knownImpl = (provider, a) => implBuild(reader(provider), a);

  const REASONS = {
    rpc: "节点读取失败，可以重新查询",
    contract: "合约没有正常回答 owner 或 implementation，可以重新查询",
    factory: "建立它的 GameFactory 不是已知版本",
    deployer: "部署当时的 owner 不是这个钱包（是别人转来的）",
    sender: "部署交易不是由这个钱包直接送给 GameFactory",
    missing: "查不到部署纪录，无法确认是不是这个钱包部署的",
    impl: "目前的游戏合约不是已知版本",
  };
  const routersKey = (id) => `gameops_routers:${id}`;
  const factoriesKey = (id) => `gameops_factories:${id}`;
  const validRecords = (id) => { const l = lsGet(routersKey(id), []); return Array.isArray(l) ? l.filter((r) => r && typeof r.router === "string" && ethers.isAddress(r.router)) : []; };
  const validAddresses = (l) => (Array.isArray(l) ? l : [l]).filter((a) => typeof a === "string" && ethers.isAddress(a)).map((a) => ethers.getAddress(a));

  // The game to use for `key` without asking: the newest verified one, or null. Only this decides
  // what config.html picks by itself.
  function pickVerified(games, key) {
    return games.filter((g) => g.key === key && g.status === "verified").sort((a, b) => (b.ts ?? -1) - (a.ts ?? -1))[0] || null;
  }

  // Why a game is left out of admin.html's 全部游戏一起升级 (a REASONS key), null when it goes along:
  // a verified one, or this wallet's own deployment of which only the transaction cannot be found
  // (nodes without old logs). Anything else, one not checked yet included, stays out.
  function upgradeHold(g) {
    if (g.status === "verified" || (g.status === "unconfirmed" && g.own && g.reason === "missing")) return null;
    return g.reason || "rpc";
  }
  // Whether a gameops_routers record is this wallet's own deployment from this browser's deploy.html:
  // that always records its tokens; the lookup marks what it found, and the 从链上查询 of older
  // versions wrote no tokens.
  const ownRecord = (r, me) => !!r && same(r.owner, me) && !r.found && Array.isArray(r.tokens) && r.tokens.length > 0;

  // w: connectWallet's result (or { provider, account, chainId } for reading only).
  // explorer: () => the explorer address in the page's own field, if it has one.
  // state: { loading, done, games, factories, problems, api, empty, explorer }
  //   games: [{ router, key, status: "pending" | "verified" | "unconfirmed", reason, version, factory, tx, block, ts, own }]
  //          own: this wallet deployed it from this browser (ownRecord)
  //   factories: [{ address, current }] known GameFactory builds; problems: why the list may be incomplete.
  //   explorer: { url, chainlist } the address in use (as given; api has it cleaned up), null without
  //     one and on a chain of CHAINS; chainlist: it came from Chainlist and not from the operator. For showing only.
  function gameFinder(w, { explorer = () => "" } = {}) {
    const id = w.chainId, me = ethers.getAddress(w.account), foundKey = `gameops_found:${id}:${me.toLowerCase()}`;
    const subs = [];
    let chosen = ""; // the explorer address typed in on this page
    const displayKey = `gameops_display:${id}`, wrong = new Set(); // addresses found to be another chain's, or unusable
    let lastGood = lsGet(displayKey, {})?.explorerUrl; // what a wrong one typed over it gives way to
    const explorerUrlOf = (u) => explorerApi(id, u)?.url || String(u).trim();
    // Whether an address is the one of a Chainlist entry: fillChainFields puts that into the page's own
    // field too, and config.html keeps it with the config, so the field alone does not tell. This page's
    // entry (metas) was checked against the wallet's chain; the one kept in this browser may be of
    // another chain with this id.
    const isOf = (m, u) => !!u && !!m?.explorer && explorerUrlOf(m.explorer) === explorerUrlOf(u);
    const keptEntry = () => lsGet(`gameops_chainmeta:${id}`, null);
    // To say that it came from Chainlist, block 0 has to agree; without an answer in 3 seconds it is not said.
    async function fromChainlist(u) {
      const m = keptEntry();
      return isOf(metas.get(id), u) || (isOf(m, u) && !!m.genesis && m.genesis === (await genesisWithin(w.provider, 3000)));
    }
    const f = { state: { loading: false, done: false, games: [], factories: [], problems: [], api: null, empty: false, explorer: null }, w, refresh, add, onChange(fn) { subs.push(fn); }, setExplorer,
      wrongExplorer: (u) => wrong.has(explorerUrlOf(u)) };
    // First paint: this browser's records of this wallet, not confirmed yet.
    f.state.games = validRecords(id).filter((r) => same(r.owner, me)).map((r) => ({ router: ethers.getAddress(r.router), key: r.key || null, status: "pending", reason: null,
      block: r.block ?? null, tx: r.tx || null, ts: r.at ? Math.floor(r.at / 1000) : null, own: ownRecord(r, me) }));
    const set = (s) => { f.state = { ...f.state, ...s }; for (const fn of subs) fn(f.state); };
    // The wallet still is on the chain and account this finder was made for. Everything written is
    // written right after this check, under the keys of that chain and account.
    async function sameWallet() {
      if (w.stale) return false;
      if (!w.eth) return true;
      try {
        const [c, a] = await Promise.all([w.eth.request({ method: "eth_chainId" }), w.eth.request({ method: "eth_accounts" })]);
        return !w.stale && Number(c) === id && same(a?.[0], me);
      } catch { return false; }
    }
    let running = null, again = false;
    function refresh({ force = false } = {}) {
      if (running) { again ||= force; return running; }
      set({ loading: true });
      running = (async () => {
        do {
          const f0 = force || again; again = false;
          let next;
          try { next = await run(f0); } catch (e) { console.warn("gameFinder", e); next = { problems: [errMsg(e)] }; }
          set(next);
        } while (again);
      })().finally(() => { running = null; set({ loading: false, done: true }); });
      return running;
    }

    async function run(force) {
      const gone = { explorer: null, empty: false }; // what was said about the last chain's explorer
      if (!(await sameWallet())) return { ...gone, problems: ["钱包或链已经切换，请重新整理页面"] };
      const rd = reader(w.provider), problems = new Set(), events = new Map(); // router -> its GameDeployed logs
      const records = new Map(validRecords(id).map((r) => [r.router.toLowerCase(), r]));
      const before = new Map(f.state.games.map((g) => [g.router.toLowerCase(), g])); // shown now: kept when it cannot be read

      // ---- leads: the explorer (one request), or its last answer ----
      // What the operator typed or saved comes before Chainlist's, wherever that one stands.
      const kept = lsGet(displayKey, {})?.explorerUrl, field = explorer();
      let typed = chosen || (kept && (isOf(metas.get(id), field) || isOf(keptEntry(), field)) ? kept : field) || kept;
      if (!CHAINS[id] && !typed) typed = (await chainMeta(id, { genesis: await genesisWithin(w.provider, 15000) }).catch(() => null))?.explorer;
      let api = explorerApi(id, typed), unusable = false;
      if (api?.bad) { problems.add("区块浏览器网址要是 https 网址"); api = null; unusable = !isLink(typed); }
      const listed = api && !api.builtin && !chosen && !kept ? fromChainlist(typed) : false; // meanwhile the lookup goes on
      const saved = lsGet(foundKey, null), age = Date.now() - (saved?.at ?? 0);
      const savedTxs = (Array.isArray(saved?.txs) ? saved.txs : []).filter(isHash).slice(0, MAX_LEADS);
      let txs = savedTxs, asked = null, empty = false, full = !!(api && saved?.full), verdict = null; // verdict on api's address: "ok" | "wrong" | "other" (not an explorer's answer) | "later" (try again)
      if (api && (force || saved?.api !== api.url || !(age >= 0 && age < FOUND_TTL))) {
        try {
          asked = await askExplorer(api, me);
          const all = [...new Set([...asked.txs, ...savedTxs])];
          txs = all.slice(0, MAX_LEADS); full = asked.full || all.length > MAX_LEADS; verdict = "ok";
        } catch (e) { problems.add(e.message); verdict = e.other ? "other" : "later"; }
      }
      if (full) problems.add("区块浏览器回传的纪录太多，只查了一部分");
      if (api && (asked ? !asked.txs.length : saved?.empty)) empty = true;

      const receipts = new Map();
      const readReceipt = (tx) => {
        const k = tx.toLowerCase();
        if (!receipts.has(k)) receipts.set(k, rd.send("eth_getTransactionReceipt", [k]).then((rc) => {
          if (!rc || Number(rc.status) !== 1 || !Array.isArray(rc.logs)) return false;
          for (const l of rc.logs) {
            if (l.topics?.[0] !== T_DEPLOYED || l.topics.length !== 4) continue;
            const router = addressIn(l.topics[2]), owner = addressIn(l.topics[3]);
            if (!router || !owner) continue;
            const key = router.toLowerCase(), list = events.get(key) || [];
            list.push({ router, owner, factory: ethers.getAddress(l.address), kind: Number(l.topics[1]), tx: k, block: Number(rc.blockNumber), direct: same(rc.from, me) && same(rc.to, l.address) });
            events.set(key, list);
          }
          return true;
        }));
        return receipts.get(k);
      };
      const hits = await Promise.all(txs.map((t) => readReceipt(t).catch(() => { problems.add("部分部署交易读不到"); return null; })));
      const askedHits = asked ? hits.slice(0, asked.txs.length) : []; // asked.txs come first in txs
      const wrongChain = askedHits.length > 0 && askedHits.every((h) => h === false);
      if (!wrongChain && askedHits.includes(false)) problems.add("部分部署交易在钱包的节点上还找不到");
      const answered = askedHits.includes(true) || (saved?.api === api?.url && !!saved?.answered); // this address has named a deployment of this chain
      if (wrongChain) verdict = answered ? "later" : "wrong"; // one that did before: rather the node has lost its old transactions
      if (wrongChain) problems.add("区块浏览器回传的部署纪录在这条链上都找不到，可能是另一条链的浏览器");

      // ---- factories: known builds only, and the routers they created ----
      const manual = validAddresses(lsGet(factoriesKey(id), []));
      const mineEvents = [...events.values()].flat().filter((e) => same(e.owner, me));
      const addrs = [...new Set(validAddresses([KNOWN_FACTORIES[id], lsGet(`gameops_factory:${id}`, null), ...(OLDER_FACTORIES[id] || []), ...manual, ...mineEvents.map((e) => e.factory)]))];
      const builds = new Map();
      const buildOf = async (a) => { const k = a.toLowerCase(); if (!builds.has(k)) builds.set(k, await factoryBuild(rd, a)); return builds.get(k); };
      const parent = new Map(); // router -> factory
      await Promise.all(addrs.map(async (a) => {
        try {
          if (!(await buildOf(a)).known) return;
          const n = Number(await rd.send("eth_getTransactionCount", [a, "latest"])); // contracts start at nonce 1
          if (!Number.isSafeInteger(n)) throw new Error("nonce");
          if (n - 1 > MAX_LEADS) problems.add("GameFactory 建立过的游戏太多，只查了最新的一部分");
          for (let i = n - 1; i >= 1 && i > n - 1 - MAX_LEADS; i--) parent.set(ethers.getCreateAddress({ from: a, nonce: i }).toLowerCase(), a);
        } catch { problems.add("部分 GameFactory 读取失败"); }
      }));

      // ---- every candidate, read through the wallet's RPC ----
      const cands = [...new Set([...records.keys(), ...before.keys(), ...events.keys(), ...parent.keys()])];
      const logsOf = new Map(); // factory -> its GameDeployed logs naming this wallet (whole chain; only when still needed)
      const ownLogs = (a) => {
        if (!logsOf.has(a)) logsOf.set(a, rd.allLogs(a, [T_DEPLOYED, null, null, topicOf(me)])
          .then(async (l) => {
            const all = [...new Set(l.map((x) => x.transactionHash))].filter(isHash);
            if (all.length > MAX_LEADS) problems.add("这个钱包在 GameFactory 的部署纪录太多，只查了最新的一部分");
            await Promise.all(all.slice(-MAX_LEADS).map(readReceipt)); return true;
          }));
        return logsOf.get(a);
      };
      const games = (await Promise.all(cands.map(async (k) => {
        const rec = records.get(k) || before.get(k), router = ethers.getAddress(k), item = { router, key: rec?.key || null, status: "unconfirmed", reason: null, version: null, impl: null,
          factory: parent.get(k) || null, tx: rec?.tx || null, block: rec?.block ?? null, ts: rec?.at ? Math.floor(rec.at / 1000) : rec?.ts ?? null, own: ownRecord(records.get(k), me) };
        const why = (r) => { item.reason ||= r; };
        const unread = (e) => (e?.refused ? "contract" : "rpc");
        // Whether to say that this lead could not be read, when nothing here knows it yet. The routers of a
        // known factory always answer, so for them any failure is said; elsewhere a contract that refuses
        // may be anyone's, named by a fake event, and would leave the warning there for ever.
        const worthSaying = async (e) => !e?.refused || parent.has(k)
          || (await Promise.all((events.get(k) || []).map((v) => buildOf(v.factory).then((b) => b.known, () => true)))).includes(true);
        // Off the list for two facts only: there is no contract, or owner() is another address. A game known
        // to be this wallet's stays whatever else happens, held back; a new lead needs an owner() that answers.
        try {
          if ((await rd.code(router)) === "0x") return null;
          if (!same(await rd.address(router, "owner"), me)) return null;
        } catch (e) {
          const known = before.has(k) || same(rec?.owner, me);
          if (known || (await worthSaying(e))) problems.add("部分游戏读取失败");
          if (!known) return null;
          why(unread(e)); return item;
        }
        try {
          // Where it came from: a GameDeployed log out of a receipt of this RPC, emitted by a GameFactory we
          // know. Anybody can emit one for this router, so another contract's log neither answers the
          // question nor ends the search, and what this browser recorded is always read.
          const deployed = () => events.get(k) || [];
          let from = null, unreadable = null;
          const look = async () => {
            for (const e of deployed()) {
              try { if ((await buildOf(e.factory)).known && (!from || (same(e.owner, me) && e.direct))) from = e; } catch (x) { unreadable = x; }
            }
          };
          if (isHash(rec?.tx)) await readReceipt(rec.tx).catch((e) => { unreadable = e; });
          await look();
          if (!from && Number.isSafeInteger(rec?.block) && rec.block >= 0) {
            const b = "0x" + rec.block.toString(16);
            const l = await rd.send("eth_getLogs", [{ fromBlock: b, toBlock: b, topics: [T_DEPLOYED, null, topicOf(router)] }]).catch(() => []);
            await Promise.all([...new Set(l.map((x) => x.transactionHash))].filter(isHash).slice(0, 5).map(readReceipt));
            await look();
          }
          let searched = false;
          if (!from && parent.has(k)) { searched = await ownLogs(parent.get(k)).catch(() => false); await look(); }
          if (!from && unreadable) throw unreadable;
          const shown = from || (item.own ? null : deployed()[0]);
          if (shown) Object.assign(item, { factory: shown.factory, tx: shown.tx, block: shown.block });
          if (!from) why(shown ? "factory" : searched ? "deployer" : "missing");
          else if (!same(from.owner, me)) why("deployer");
          else if (!from.direct) why("sender");
          // What it runs now.
          item.impl = await rd.address(router, "implementation");
          const b = await implBuild(rd, item.impl);
          if (b) { item.key = b.game.key; item.version = b.version; }
          else {
            if (!item.reason || item.reason === "missing") item.reason = "impl"; // the unknown impl matters more than the missing transaction
            item.key = (await detectGame(w.provider, router).catch(() => null))?.game?.key || item.key || gameByKind(shown?.kind)?.key || null;
          }
          if (item.block != null) item.ts = await rd.time(item.block).catch(() => item.ts);
        } catch (e) {
          if (!rec && !(await worthSaying(e))) return null; // not a game router at all
          problems.add("部分游戏读取失败"); item.reason = unread(e); return item;
        }
        if (!item.reason) item.status = "verified";
        return item;
      }))).filter(Boolean).sort((a, b) => (b.ts ?? -1) - (a.ts ?? -1));

      const inUse = api && !api.builtin ? { url: String(typed).trim(), chainlist: await listed } : null;

      // ---- write back, only for the wallet and chain this run was for ----
      const factories = addrs.filter((a) => builds.get(a.toLowerCase())?.known).map((a) => ({ address: a, current: builds.get(a.toLowerCase()).current }));
      if (!(await sameWallet())) return { ...gone, problems: ["查询途中切换了钱包或链，这次的结果没有采用，请重新整理页面"] };
      const verified = games.filter((g) => g.status === "verified");
      saveRecords(verified);
      const used = [...new Set([...manual, ...verified.map((g) => g.factory)])].filter((a) => builds.get(a.toLowerCase())?.known || manual.includes(a));
      if (used.length) lsSet(factoriesKey(id), used);
      if (!lsGet(`gameops_factory:${id}`, null)) {
        const g = verified.find((x) => builds.get(x.factory.toLowerCase())?.current);
        if (g) lsSet(`gameops_factory:${id}`, g.factory);
      }
      if (!CHAINS[id] && typed) judgeExplorer(typed, unusable ? "wrong" : verdict || "other");
      if (asked && !wrongChain) lsSet(foundKey, { at: Date.now(), api: api.url, txs, full, empty, answered });
      return { games, factories, problems: [...problems], api, empty, explorer: inUse };
    }

    // Adds or completes records in this chain's shared list; never removes one (other wallets use it too).
    function saveRecords(list) {
      const all = validRecords(id);
      for (const g of list) {
        const r = all.find((x) => same(x.router, g.router));
        if (r) { if (!same(r.owner, me)) r.found = true; r.owner = me; r.key ||= g.key; r.block ??= g.block; r.tx ||= g.tx; }
        else all.push({ key: g.key, router: g.router, owner: me, block: g.block, tx: g.tx, tokens: [], ...(g.ts ? { at: g.ts * 1000 } : {}), found: true });
      }
      if (list.length) lsSet(routersKey(id), all);
    }

    // A GameFactory or router address typed in: remembered as a lead, then looked at like the others.
    async function add(address) {
      const a = String(address || "").trim();
      if (!ethers.isAddress(a)) throw new Error("地址格式不正确");
      const addr = ethers.getAddress(a), rd = reader(w.provider);
      if ((await rd.code(addr)) === "0x") throw new Error("这个地址在目前的链上没有合约");
      const isFactory = (await factoryBuild(rd, addr)).known;
      if (!isFactory) {
        const [owner] = await Promise.all([rd.address(addr, "owner"), rd.address(addr, "implementation")])
          .catch((e) => { throw e?.refused ? new Error("这不是已知版本的 GameFactory，也不是游戏 router") : e; });
        if (!same(owner, me)) throw new Error(`这个游戏的 owner 是 ${short(owner)}，不是目前的钱包`);
      }
      const key = isFactory ? null : (await detectGame(w.provider, addr).catch(() => null))?.game?.key || null;
      if (!(await sameWallet())) throw new Error("钱包或链已经切换，请重新整理页面");
      if (isFactory) lsSet(factoriesKey(id), [...new Set([...validAddresses(lsGet(factoriesKey(id), [])), addr])]);
      else saveRecords([{ router: addr, key, block: null, tx: null }]);
      await (running || null);
      await refresh();
      return isFactory ? "factory" : "router";
    }
    // ---- the explorer address of a chain these pages do not list ----
    // It is also the link the generated game page shows, so one that cannot be looked up (http, not a
    // Blockscout) is still a fine address there: only what is proven wrong is taken away.
    // Typed into the panel: used at once, kept for the next time (gameops_display) after the lookup.
    function setExplorer(url) {
      chosen = String(url || "").trim();
      if (!chosen) lsSet(displayKey, { ...lsGet(displayKey, {}), explorerUrl: undefined });
      return refresh({ force: true });
    }
    // Another chain's explorer, or what is no link at all, is taken out of what the pages read next
    // time (gameops_display, config.html's gameops_siteconfig), and the one before it put back. Any
    // other failure costs no address; a new one is then kept only when it may work later and there was none.
    function judgeExplorer(url, verdict) {
      const kept = lsGet(displayKey, {})?.explorerUrl, u = explorerUrlOf(url);
      if (verdict === "wrong") {
        wrong.add(u);
        const good = [kept, lastGood].find((x) => x && !wrong.has(explorerUrlOf(x)));
        for (const k of [displayKey, `gameops_siteconfig:${id}`]) {
          const s = lsGet(k, null);
          if (typeof s?.explorerUrl === "string" && wrong.has(explorerUrlOf(s.explorerUrl))) lsSet(k, { ...s, explorerUrl: good });
        }
        return;
      }
      if (verdict === "ok") { wrong.delete(u); lastGood = url; }
      if (url === chosen && (verdict === "ok" || (verdict === "later" && !kept))) lsSet(displayKey, { ...lsGet(displayKey, {}), explorerUrl: url });
    }
    return f;
  }

  // The part the three pages share: what was looked up, why it may be incomplete, 重新查询, adding an
  // address, and the factories under 进阶. list: also the games themselves (deploy.html).
  function finderPanel(el, f, { list = false, onError = () => {}, onAdded = () => {} } = {}) {
    const listed = !!CHAINS[f.w.chainId];
    el.innerHTML = `<div class="row finder"><span class="hint grow" data-f="status"></span><button type="button" class="ghost" data-f="refresh">重新查询</button></div>
      <div data-f="notes"></div>
      <div data-f="list"></div>
      <div data-f="add">
        ${listed ? "" : `<div class="row" style="margin-top:8px"><input type="text" class="mono grow" data-f="explorer" placeholder="这条链的区块浏览器网址 https://…（Blockscout）" /><button type="button" class="ghost" data-f="explorerBtn">用这个浏览器查询</button></div><div class="hint finderFrom" data-f="explorerNote"></div>`}
        <div class="row" style="margin-top:8px"><input type="text" class="mono grow" data-f="address" placeholder="输入 GameFactory 或游戏 Router 地址 0x…" /><button type="button" class="ghost" data-f="addBtn">加入清单</button></div>
      </div>
      <details class="finderMore" style="margin-top:10px"><summary class="hint">进阶：GameFactory</summary><div data-f="factories"></div></details>`;
    const q = (n) => el.querySelector(`[data-f="${n}"]`);
    q("refresh").onclick = () => f.refresh({ force: true });
    q("addBtn").onclick = async () => {
      q("addBtn").disabled = true;
      try { onAdded(await f.add(q("address").value)); q("address").value = ""; } catch (e) { onError(errMsg(e)); }
      q("addBtn").disabled = false;
    };
    // The explorer field shows the address in use while the operator has nothing in it and is not in it.
    // Showing only: no event, no lookup, nothing saved. filled: what stands there from here, null once edited.
    let filled = null;
    const prefill = (s) => {
      const box = q("explorer");
      if (!box || document.activeElement === box || (box.value.trim() && box.value !== filled)) return;
      filled = s.explorer?.url || null;
      box.value = filled || "";
      q("explorerNote").textContent = filled && s.explorer.chainlist ? "已从 Chainlist 带入" : "";
    };
    if (!listed) {
      q("explorer").oninput = () => { filled = null; q("explorerNote").textContent = ""; };
      q("explorer").onblur = () => prefill(f.state);
      q("explorerBtn").onclick = () => {
        if (filled) return f.refresh({ force: true }); // not the operator's own address: nothing to keep
        const v = q("explorer").value.trim();
        if (!v || explorerApi(f.w.chainId, v)?.bad) return onError("区块浏览器网址要是 https 网址");
        f.setExplorer(v);
      };
    }
    const when = (ts) => (ts ? new Date(ts * 1000).toLocaleString() : "时间不明");
    const card = (g) => `<div class="found${g.status === "unconfirmed" ? " unsure" : ""}" data-found="${esc(g.router)}" data-status="${g.status}">
        <b>${esc(gameByKey(g.key)?.name || "未知游戏")}</b>${g.version ? ` <span class="hint">v${esc(g.version)}</span>` : ""}
        ${g.status === "verified" ? `<span class="ok">✓ 已验证</span>` : g.status === "pending" ? `<span class="hint">确认中…</span>` : `<span class="warn">来源未确认</span>`}
        <div class="mono">${esc(g.router)}</div>
        <div class="hint">${esc(when(g.ts))} · <a href="admin.html?router=${esc(g.router)}">管理</a></div>
        ${g.reason ? `<div class="hint">${esc(REASONS[g.reason])}</div>` : ""}</div>`;
    const render = (s) => {
      const sure = s.games.filter((g) => g.status === "verified").length, unsure = s.games.filter((g) => g.status === "unconfirmed").length;
      const incomplete = s.problems.length > 0;
      q("refresh").disabled = s.loading;
      q("status").textContent = s.loading ? "正在查询这个钱包的游戏…"
        : !s.done ? "" : s.games.length ? (unsure ? `找到 ${sure} 款已验证的游戏，另有 ${unsure} 款来源未确认` : `找到 ${sure} 款已验证的游戏`)
        : incomplete || !s.api ? "目前没有可以列出的游戏" : s.api.builtin ? "没有查到这个钱包经 GameFactory 部署的游戏。刚部署的话，区块浏览器可能要几分钟才会收录。" : "";
      const notes = [];
      if (s.done && incomplete) notes.push(`<div class="banner warn" data-note="problem"><b>清单可能不完整</b>：${s.problems.map(esc).join("；")}。原有的清单都保留着，可以按「重新查询」再试。</div>`);
      if (s.done && s.api && !s.api.builtin && s.empty) notes.push(`<div class="banner warn" data-note="empty">${esc(new URL(s.api.url).host)} 没有查到这个钱包部署的游戏，清单可能不完整。可以在下面输入 GameFactory 或游戏 Router 地址。</div>`);
      if (s.done && !s.api) notes.push(`<div class="banner info" data-note="noapi">${listed ? "这条链没有可以直接查询的区块浏览器，无法自动查出全部游戏。" : "没有这条链的区块浏览器网址，无法自动查出全部游戏。填了网址就能查询。"}这里只列出这个浏览器的纪录，以及从已知的 GameFactory 推算出来的游戏；少了的话，请在下面输入 GameFactory 或游戏 Router 地址。</div>`);
      q("notes").innerHTML = notes.join("");
      if (list) {
        const by = (st) => s.games.filter((g) => (g.status === "unconfirmed") === st).map(card).join("");
        const a = by(false), b = by(true);
        q("list").innerHTML = (a ? `<div class="founds">${a}</div>` : "") + (b ? `<h3 class="sub">来源未确认</h3><p class="hint" style="margin:0 0 8px">这些合约目前的 owner 是这个钱包，可以管理，但不会自动放进游戏页设定。注入资金前请先确认来源。</p><div class="founds">${b}</div>` : "");
      }
      prefill(s);
      q("add").classList.toggle("hidden", !s.done || !(incomplete || !s.api || !s.api.builtin || !s.games.length));
      q("factories").innerHTML = s.factories.length ? s.factories.map((x) => `<div class="hint"><span class="mono">${esc(x.address)}</span> ${x.current ? "✓ 可以用来部署" : "✓ 旧版，只用来查询"}</div>`).join("") : `<div class="hint">还没有找到这条链上的 GameFactory。</div>`;
    };
    f.onChange(render);
    render(f.state);
  }

  window.GameOps = {
    NATIVE, GAMES, OFFERED, CHAINS, rpcPicks, rpcChainId, rpcProblem, rpcGate, watchRpc, genesisOf, chainMeta, fillChainFields, KNOWN_FACTORIES, OLDER_FACTORIES, BATTLE_LIMITS, DRAW_LIMITS, BLACKJACK_LIMITS, SHORT_WINDOW,
    FACTORY_ABI, ROUTER_ABI, COMMON_ABI, ACCESS_ABI, RAKE_ABI, MAX_RAKE_BPS, ACCESS_DENYLIST, ACCESS_ALLOWLIST, BATTLE_ABI, DRAW_ABI, BLACKJACK_ABI, FRUIT_ABI, ZJH_ABI, FRUIT_MAX_MULTIPLIER, ABI_BY_TYPE, ODDS_ABI, ERC20_ABI, ERR_IFACE,
    lsGet, lsSet, esc, short, gameByKey, gameByKind, nativeSymbol, errMsg,
    loadBytecode, implNameOf, verifyFactory, findImpl, findExtension, implCreationData, isBundled, implKey, detectGame, tokenInfo, fmt, units, parseAmount,
    gameById, cmpSemver, describeImpl, knownImpl, FAIR_BPS, releasesOf, latestRelease, releasesBetween, routerChecksUpgrades,
    connectWallet, hashWindow, sendAndWait, waitTx, replacementOf, txSig, logsSince, headFrom, inTime, isJob, isFund, fundKey, sendStore, currentStep, BUSY, sameAddr, HOUSE_IFACE, deployedAddress, rangeHtml,
    gameFinder, finderPanel, pickVerified, upgradeHold, explorerApi, readExplorer, FIND_REASONS: REASONS,
    siteBase, readSite, gameUiChannel, hookPlatform, triggerHook, minGameUiBetween,
    get scriptSrc() { return SCRIPT_SRC; },
  };
})();
