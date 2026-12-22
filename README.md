![游戏大厅](assets/game-haller.png)

[English](README.en.md)

# 九款链上游戏，一个后台轻松管理

连接钱包，一次部署九款游戏。每款游戏的管理权都在你的钱包里，赔率怎么设、每局能下多少、何时更新版本，都由你决定。

游戏在链上运行。部署页、管理后台和游戏页面都可以直接放在静态网站上，无需自建服务器，也不用让电脑一直开着。

## 大厅里有哪些游戏？

| 类型 | 游戏 |
| --- | --- |
| 开奖类 | 猜正反、幸运数字、骰宝 |
| 对战类 | 剪刀石头布、九点半、二十一点、牌九、斗牛 |
| 机台类 | 经典水果机 |

九款游戏都支持用所在链的原生币或代币下注。每款游戏的说明中都列出了赔率和庄家优势。经典水果机还可以调整中奖概率，返还率上限为 100%。

## 怎么上线？

1. **连接钱包。** 打开部署页，选择要使用的区块链，例如以太坊或币安智能链。
2. **部署游戏。** 如果这条链上还没有可共用的部署工具，需要先用一笔交易创建工具，再用一笔交易部署九款游戏。已有工具时，只需后一笔交易。
3. **发布页面。** 在游戏页设定复制一行设定，一键把游戏页面部署到 Vercel 或 Cloudflare（见 [game-ui-shell/README.md](game-ui-shell/README.md)）。之后官方发布新版，在管理后台按一下就能更新游戏页。如果你已有自己的游戏大厅，也可以按照对接说明接入这九款游戏。
4. **设置游戏。** 用刚才的钱包登录管理后台，设置每款游戏的赔率和下注限额，准备好赔付资金。

## 日常运营能做什么？

- **调整规则。** 每款游戏的赔率和下注限额都可以单独设置。
- **选择版本。** 在后台查看新旧版本有哪些变化，再决定升级还是退回旧版。
- **管理参与资格。** 每款游戏都有独立的黑名单和白名单，同时在两份名单中时，以黑名单为准。限制只影响下注、开局等操作，玩家仍可领奖和提现。

每局开始前，系统都会检查可用资金。**如果资金不够支付这一局可能产生的最高奖金，游戏就不会开局。**

## 玩家只需在下注时确认

玩家用自己的钱包确认下注后，浏览器会自动提交开奖和领奖请求，无需每一步都打开钱包。玩家需要提前预留这些操作所需的链上手续费。

换设备后，玩家可以用原来的钱包再次签署同一条消息。只要签名与之前一致，就能恢复自动操作功能。

玩经典水果机时，玩家可以先存入游戏余额，之后连续转动，无需每次都确认。

## 开奖结果可以查验

游戏规则、赔率和每一局的结果都能在链上查看。游戏根据指定区块的哈希值计算结果。

**负责生成区块的人有可能影响开奖结果。** 这套开奖方式的前提是这些人不参与下注。选择区块链和设置下注上限时，请把这一风险考虑在内。

---

# 技术说明

### 目录

```
contract/              Foundry 项目：Solidity 合约与测试
  src/GameFactory.sol    一笔交易部署、初始化、设置一款游戏（deploy(kind, impl, setup)）
  src/GameRouterV2.sol   每款游戏前面的可升级代理（只允许升级到同一款游戏的合约）
  src/PlayerAccessV2.sol 每款游戏各自的黑名单与白名单
  src/<游戏>/            各游戏的合约（*V2Impl.sol）、storage 与测试
admin-ui/              运营端网页（纯静态，不需要后端）
  index.html             转到运营首页 ops.html
  ops.html               运营首页
  deploy.html            部署页：连接钱包，选择游戏、代币、庄家资金与参数后部署
  config.html            游戏页设定：把分批部署的游戏合并成一份 config.json（或 GAME_CONFIG）
  admin.html             管理后台：限额、赔率、资金、黑白名单、版本升级、数据
  game-v2-bytecode.js    部署页使用的合约 bytecode 与版本纪录（由 admin-ui/tools/build-bytecode.sh 产生）
  i18n-dict.js           网页的繁体中文与英文（由 admin-ui/tools/build-i18n.sh 产生）
game-ui/               游戏页面的原始码（Vue 3 + Vite），官方由它建置、签章后发布
game-ui-shell/         营运方一键部署（Vercel、Cloudflare）的游戏页：建置时下载官方签章的发布包，见 game-ui-shell/README.md
```

游戏页的版本、各版变更与合约相容关系见**发布说明** [game-ui/CHANGELOG.md](game-ui/CHANGELOG.md)。

### 合约

需要 [Foundry](https://book.getfoundry.sh/)。

```sh
cd contract
forge install foundry-rs/forge-std@v1.9.6 OpenZeppelin/openzeppelin-contracts@v5.2.0 --no-git
forge build
forge test
```

部署用的编译设置在 `contract/foundry.toml` 的 `deploy` profile（solc 0.8.30、optimizer 200、evm paris）。
`admin-ui/game-v2-bytecode.js` 必须和这份原始码一致：改了任何合约后执行 `admin-ui/tools/build-bytecode.sh` 重新产生。

### 运营端网页

线上版本（GitHub Pages，由 `.github/workflows/pages.yml` 在每次推送 main 时发布）：https://gamehaller.github.io/game/

`admin-ui/` 是纯静态网页，所有操作都经由浏览器钱包完成，可以直接放到 Vercel、Cloudflare Pages 等任何静态主机。

1. 打开 `deploy.html`，连接钱包并切到要部署的链。
   这条链上还没有 GameFactory 时，会先部署它（每条链一次，之后任何人都能用）；用到的游戏合约链上还没有时也会先部署。
2. 选择游戏，依游戏填写各代币的庄家资金与限额，按「部署」。合约 owner 是你的钱包。
3. 完成后页面会产生 `config.json`，放到游戏页面网站的根目录，游戏页就能找到这些合约。
   分几次部署的话，打开 `config.html`（游戏页设定）：它从链上找出这个钱包部署过的游戏，合并成一份完整的设定。
4. 之后到 `admin.html` 用 owner 钱包签名登录，调整限额、赔率、资金、黑白名单，或升级合约版本。

网页支持简体中文、繁体中文与英文（右上角切换）。修改网页文字后执行 `admin-ui/tools/build-i18n.sh`，
它会列出还没有英文翻译的句子（翻译在 `admin-ui/tools/i18n-en.json`）。

### 安全前提

- 结果只由指定区块的 hash 决定。负责产生区块的人（validator）有可能影响结果，这套机制的前提是他们不参与下注；
  选择区块链与设置下注上限时请把这一风险考虑在内。
- 部署页与管理后台只使用 code 与 `admin-ui/game-v2-bytecode.js` 相同的合约。GameFactory 只检查合约是哪一款游戏，
  任何人都能经由它部署自己修改过的合约，所以「经由 GameFactory 部署」不代表是这份原始码。
- 管理后台的签名登录只是界面上的门槛；真正挡住他人修改游戏的是合约的 `onlyOwner` 检查。

### 授权

[Apache License 2.0](LICENSE)
