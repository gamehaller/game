[简体中文](README.md)

# Game pages (game-ui)

The player-facing pages: the lobby and tables of nine on-chain games, a static Vue 3 + Vite site.
The chain, RPC, contract addresses and betting tokens are read at runtime from `config.json` at the site root, so switching chains or adding games needs no code change and no rebuild.

Releases, their dates and which contract releases need which version: see the **release notes** [CHANGELOG.md](CHANGELOG.md) (Simplified Chinese).

Games: guess the coin, lucky number, sic bo (draws); rock paper scissors, nine and a half, blackjack, pai gow, niuniu (versus the house); classic fruit machine.

## One-click deploy

Operators deploy with the buttons in [`game-ui-shell/`](../game-ui-shell/README.en.md): each build there downloads the official **signed** release (built from this directory),
and the operator pages update it with one button, without merging any source. This directory is the game pages' source, for developers who build or change it themselves.

`game-ui-shell` reads `GAME_CONFIG` too (the one line from the operator pages' game page config), or the same separate variables as the game webserver: `GAME_CHAIN_ID`, `GAME_RPC_URL`, `GAME_ROUTER_V2_<GAME>` (e.g. `GAME_ROUTER_V2_COIN`), `GAME_TOKENS` (comma-separated token addresses),
plus the optional `GAME_CHAIN_NAME`, `GAME_NATIVE_SYMBOL`, `GAME_EXPLORER_URL`, `GAME_READ_RPC`. An invalid config fails the build (Vercel), or makes `/config.json` answer 503 and the pages show "not open yet" (Cloudflare).

Game pages deployed earlier with this directory's old buttons do not follow our updates; how to move to `game-ui-shell`, and what changes with the new URL, is in its README.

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
