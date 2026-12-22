[English](README.en.md)

# 游戏页面（game-ui）

玩家用的游戏页面：九款链上游戏的大厅与牌桌，Vue 3 + Vite 的纯静态网站。
链、RPC、合约地址与下注代币都在执行期从网站根目录的 `config.json` 读取，换链或加游戏不必改代码、也不必重新构建。

各发布版本、日期与合约相容关系见**发布说明** [CHANGELOG.md](CHANGELOG.md)。

| 类型 | 游戏 |
| --- | --- |
| 开奖类 | 猜正反、幸运数字、骰宝 |
| 对战类 | 剪刀石头布、九点半、二十一点、牌九、斗牛 |
| 机台类 | 经典水果机 |

## 一键部署

营运方请用 [`game-ui-shell/`](../game-ui-shell/README.md) 的按钮部署：它在每次建置时下载官方**已签章**的发布包（由这个目录建置），
之后在运营后台按一个按钮就能更新，不必合并原始码。这个目录是游戏页的原始码，给开发者自己建置或修改用。

`game-ui-shell` 也读 `GAME_CONFIG`（运营端网页「游戏页设定」那一行），或与游戏 webserver 相同的分项变量：`GAME_CHAIN_ID`、`GAME_RPC_URL`、`GAME_ROUTER_V2_<游戏>`（如 `GAME_ROUTER_V2_COIN`）、`GAME_TOKENS`（逗号分隔的代币地址），
以及选填的 `GAME_CHAIN_NAME`、`GAME_NATIVE_SYMBOL`、`GAME_EXPLORER_URL`、`GAME_READ_RPC`。设定有误时构建会失败（Vercel），或 `/config.json` 回 503、游戏页显示「暂未开放」（Cloudflare）。

以前用这个目录的旧按钮部署的游戏页不会跟着官方更新，换成 `game-ui-shell` 的步骤与换网址的注意事项见它的 README。

## 其他静态主机

```sh
pnpm install
pnpm build          # 产出 dist/；有 GAME_CONFIG 环境变量时一并写入 dist/config.json
```

把 `dist/` 整个上传，并在同一层放 `config.json`（游戏页设定的「config.json」那一份）。页面用相对路径与 hash 路由，可以放在任何子目录。
`config.json` 不要被 CDN 长期缓存（建议 `Cache-Control: no-store`），改设定后玩家才会马上看到。

## config.json

```json
{
  "chainId": 56,
  "chainName": "BNB Smart Chain",
  "nativeSymbol": "BNB",
  "explorerUrl": "https://bscscan.com",
  "rpcUrl": "https://bsc-rpc.example",
  "routersV2": { "coin": "0x…", "ssp": "0x…" },
  "tokens": ["0x0000000000000000000000000000000000000000", "0x…"]
}
```

| 栏位 | 必填 | 说明 |
| --- | --- | --- |
| `chainId` | 是 | 正整数 |
| `rpcUrl` | 是 | http(s)；游戏钱包经由它送出开奖、领奖交易，浏览器要能跨网域调用 |
| `routersV2` | 是 | 每款游戏的 router：`ssp`、`ninehalf`、`coin`、`lucky`、`dice`、`blackjack`、`paigow`、`fruit`、`niuniu`。没列的游戏在大厅显示未开放 |
| `tokens` | 否 | 下注代币地址；`0x000…000` 是原生币。代币名称向链上读取。缺省只开放原生币 |
| `chainName`、`nativeSymbol` | 否 | 缺省按常见链表，未知的链显示 `Chain <id>`、`ETH` |
| `explorerUrl` | 否 | 交易连结；缺省不显示连结 |
| `readRpc` | 否 | 只读查询用的 RPC，缺省用 `rpcUrl` |

## 本机开发

```sh
pnpm install
pnpm dev            # http://localhost:5190
pnpm test
```

开发模式从 `public/config.json` 读设定（不进版本控制），缺的栏位回退到本机 anvil（`http://127.0.0.1:8545`，chain id 31337）。
合约与本机部署方式见仓库根目录的 `contract/` 与 `admin-ui/`。

需要 Node.js 20 以上与 pnpm 10（`corepack enable`）。
