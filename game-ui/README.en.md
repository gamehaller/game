[简体中文](README.md)

# Game pages (game-ui)

The player-facing pages: the lobby and tables of nine on-chain games, a static Vue 3 + Vite site.
The chain, RPC, contract addresses and betting tokens are read at runtime from `config.json` at the site root, so switching chains or adding games needs no code change and no rebuild.

Games: guess the coin, lucky number, sic bo (draws); rock paper scissors, nine and a half, blackjack, pai gow, niuniu (versus the house); classic fruit machine.

## One-click deploy

Deploy the contracts with the operator pages first ([deploy page](https://gamehaller.github.io/game/deploy.html)), then copy the one-line `GAME_CONFIG` from the [game page config](https://gamehaller.github.io/game/config.html).
Games deployed in several runs are merged into one config there.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fgamehaller%2Fgame&root-directory=game-ui&project-name=game-hall&env=GAME_CONFIG&envDescription=The%20one-line%20config.json%20from%20the%20game%20page%20config&envLink=https%3A%2F%2Fgamehaller.github.io%2Fgame%2Fconfig.html)
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/gamehaller/game/tree/main/game-ui)

- **Vercel**: enter `GAME_CONFIG` when deploying. To change it later (e.g. after adding games), edit `GAME_CONFIG` under Settings → Environment Variables, then press Redeploy under Deployments.
- **Cloudflare**: enter `GAME_CONFIG` in the secret field when deploying. To change it later, edit `GAME_CONFIG` under the Worker's Settings → Variables and Secrets; saving publishes a new version without a rebuild.

Instead of `GAME_CONFIG` you can set the same separate variables as the game webserver: `GAME_CHAIN_ID`, `GAME_RPC_URL`, `GAME_ROUTER_V2_<GAME>` (e.g. `GAME_ROUTER_V2_COIN`), `GAME_TOKENS` (comma-separated token addresses),
plus the optional `GAME_CHAIN_NAME`, `GAME_NATIVE_SYMBOL`, `GAME_EXPLORER_URL`, `GAME_READ_RPC`. An invalid config fails the build (Vercel), or makes `/config.json` answer 503 and the pages show "not open yet" (Cloudflare).

## Other static hosts

```sh
pnpm install
pnpm build          # writes dist/; with a GAME_CONFIG environment variable also dist/config.json
```

Upload all of `dist/` and put `config.json` next to it (the "config.json" output of the game page config). The pages use relative paths and hash routing, so any subdirectory works.
Keep `config.json` out of long CDN caches (`Cache-Control: no-store` is best) so players see changes right away.

## config.json

See the example and the field table in [README.md](README.md#configjson): `chainId`, `rpcUrl` and `routersV2` are required
(keys `ssp`, `ninehalf`, `coin`, `lucky`, `dice`, `blackjack`, `paigow`, `fruit`, `niuniu`); `tokens` (addresses, `0x000…000` is the native coin),
`chainName`, `nativeSymbol`, `explorerUrl` and `readRpc` are optional.

## Local development

```sh
pnpm install
pnpm dev            # http://localhost:5190
pnpm test
```

Development mode reads `public/config.json` (not committed); missing fields fall back to a local anvil (`http://127.0.0.1:8545`, chain id 31337).
Needs Node.js 20+ and pnpm 10 (`corepack enable`).
