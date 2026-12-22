[English](README.en.md)

# 游戏页（一键部署、一键更新）

玩家用的游戏页面。这个目录只有一个建置脚本和平台设定：每次建置时，`build.mjs` 会下载官方**已签章**的游戏页发布包，
核对签章与 sha256 后输出网站。所以更新游戏页不必改代码、不必合并任何东西，**重新建置一次就是更新**，
而且可以在运营后台按一个按钮完成。

## 第一次设定

1. 先用运营端网页部署合约（[部署页](https://gamehaller.github.io/game/deploy.html)），再到[游戏页设定](https://gamehaller.github.io/game/config.html)复制一行 `GAME_CONFIG`。
2. 按下面任一个按钮，部署时填入 `GAME_CONFIG`：

   [![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fgamehaller%2Fgame%2Ftree%2Fmain%2Fgame-ui-shell&project-name=my-game-hall&repository-name=my-game-hall&env=GAME_CONFIG&envDescription=%E6%B8%B8%E6%88%8F%E9%A1%B5%E8%AE%BE%E5%AE%9A%E4%BA%A7%E7%94%9F%E7%9A%84%E4%B8%80%E8%A1%8C%20config.json&envLink=https%3A%2F%2Fgamehaller.github.io%2Fgame%2Fconfig.html)
   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/gamehaller/game/tree/main/game-ui-shell)

   两个按钮都只把这个目录复制到你的 Git 帐号。项目名称可以改成你自己的（Vercel 的名称已被用掉时会要你换一个）。

   - **Vercel**：部署时填环境变量 `GAME_CONFIG`。之后改设定：Settings → Environment Variables 改 `GAME_CONFIG`，再 Redeploy。
     Vercel 的免费方案（Hobby）只限个人、非商业用途，商业使用需要 Pro 方案。
   - **Cloudflare**：部署时在 Secret 栏位填 `GAME_CONFIG`。之后改设定：Worker 的 Settings → Variables and Secrets 改 `GAME_CONFIG`，存档即生效，不必重新建置。
3. **建立 Deploy Hook**（之后在运营后台一键更新要用）：
   - Vercel：项目 → Settings → Git → Deploy Hooks，名称随意，分支选 `main` → Create，复制网址。
   - Cloudflare：Workers & Pages → 你的 Worker → Settings → Builds → Deploy Hooks，选分支 → Create，复制网址。
4. 打开运营后台的[游戏页](https://gamehaller.github.io/game/admin.html?view=site)，填入游戏网站网址与 Deploy Hook 网址。
   网址要用**正式网域**：Vercel 是项目 → Domains 列的第一个（`<项目名称>.vercel.app` 或你的网域）；Cloudflare 是 Worker 的 `workers.dev` 网址或你的网域。
   Vercel 每次部署另有一个专属网址，那种网址可能受部署保护（Deployment Protection），外人打开会被挡（401），运营后台也读不到。
   Deploy Hook 网址只存在你的浏览器；拿到它的人只能让网站重新建置（建出来的仍是官方签章的版本），外流时到平台删掉再建一个。

## 日常更新

运营后台「游戏页」会显示目前版本（网站的 `/version.json`）与最新稳定版。有新版时按「更新游戏页」，等它显示完成。
各版本改了什么、合约需要哪一版，见**发布说明** [game-ui/CHANGELOG.md](../game-ui/CHANGELOG.md)。
合约也有新版时，先更新游戏页，再到「全部游戏一起升级」升级合约。

没有设 Deploy Hook 时，也可以到平台后台手动重新建置（Vercel：Deployments → Redeploy；Cloudflare：Deployments → Retry build）。

## 锁定版本与回滚

- **锁定**：在平台的环境变量（Cloudflare 是建置变量）加 `GAME_UI_VERSION=X.Y.Z`，再重新建置。改回 `stable`（或删掉）就跟着最新稳定版。
- **默认跟着稳定版**：每次重新建置（Vercel 改设定后的 Redeploy、Cloudflare 的 Retry build、运营后台的「更新游戏页」）都会顺便更新到最新稳定版；不想这样就锁定版本。
- **回滚**：平台自己的回滚最快，不必重新建置。Vercel：Deployments → 上一个部署 → Instant Rollback（免费方案只能退一步）；Cloudflare：Worker → Deployments → Rollback。
- 官方撤回的版本不会被建置；锁定在被撤回的版本时请改版本号（或设 `GAME_UI_ALLOW_REVOKED=1` 暂时照建，不建议）。

## 以前用旧按钮部署的游戏页

旧按钮（指向 `game-ui/`）复制的是整份原始码，不会跟着官方更新。请用上面的新按钮**重新部署一个**，填同一份 `GAME_CONFIG`。
合约、资金与设定都在链上，不受影响，但要注意**网址会变**（除非你有自订网域并把它移到新项目）：

- **玩家的游戏钱包会换一把**：游戏钱包由网址推导，新网址是另一把，旧网址上那把里的手续费不会自动转过去。
- **进行中的局要在旧网址处理完**：对战类的开牌资料、待送的开奖与领奖都存在旧网址的浏览器里，不开牌会判输，开奖类过期会流局。
- 游戏余额（水果机）与待领的钱记在合约里，换网址不影响。

建议步骤：

1. 公告切换时间与新网址。
2. 在运营后台把各游戏暂停（只挡新的下注与开局，进行中的局照常开奖、结算、领奖）。
3. 等概况页的进行中、未开奖、可结算局数都归零。
4. 请玩家在旧网址的设置里把游戏钱包余额转回主钱包。
5. 新站上线、确认能玩后恢复各游戏。旧站至少保留 7 天再删除。

**有自订网域**：把网域从旧项目移到新项目，网址不变，玩家的游戏钱包与浏览器里的资料都保得住；切换时仍建议先暂停、等局数归零。

## 安全

- 建置时只接受官方两把公钥（`build.mjs` 的 `OFFICIAL_KEYS`）签过的发布包；签章、sha256、版本任一项不符就停止建置，平台继续服务上一次的部署。
- `/config.json` 与 `/version.json` 允许跨网域读取（内容本来就公开），运营后台靠它们显示版本。

## 本机建置

```sh
GAME_CONFIG='{"chainId":56,"rpcUrl":"https://…","routersV2":{"coin":"0x…"}}' node build.mjs   # 产出 dist/
```

需要 Node.js 20.1 以上与系统的 `tar`，不需要 `npm install`。产出的 `dist/` 可以放到任何静态主机（`config.json` 不要被 CDN 长期缓存）。
