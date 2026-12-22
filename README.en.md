![Game Hall](assets/game-haller.png)

# On-chain games and operator console

[简体中文](README.md)

Smart contracts for ten on-chain games, plus static pages for operators: the operator home, the deploy page, the game page config and the admin console.
Results depend on block hashes; starting, drawing and settling rounds all happen in the contracts, with no house server.

| Type | Games |
|---|---|
| Draw | Guess the coin, Lucky number, Sic bo, Pai gow |
| Duel | Rock paper scissors, Nine and a half, Blackjack, Niuniu, Zha Jin Hua |
| Machine | Classic fruit machine |

## Layout

```
contract/              Foundry project: Solidity contracts and tests
  src/GameFactory.sol    deploys, initializes and configures a game in one transaction (deploy(kind, impl, setup))
  src/GameRouterV2.sol   upgradeable proxy in front of each game (upgrades only to the same game)
  src/PlayerAccessV2.sol per-game denylist and allowlist
  src/<game>/            each game's contract (*V2Impl.sol), storage and tests
admin-ui/              operator pages (static, no backend)
  index.html             opens the operator home ops.html
  ops.html               operator home
  deploy.html            deploy page: connect a wallet, pick games, tokens, house money and settings, deploy
  config.html            game page config: merges games deployed in several runs into one config.json (or GAME_CONFIG)
  admin.html             admin console: limits, odds, funds, access lists, upgrades, data
  game-v2-bytecode.js    contract bytecode and changelog used by the pages (built by admin-ui/tools/build-bytecode.sh)
  i18n-dict.js           Traditional Chinese and English for the pages (built by admin-ui/tools/build-i18n.sh)
game-ui/               source of the game pages (Vue 3 + Vite); we build, sign and release it
game-ui-shell/         the game pages operators deploy with one click (Vercel, Cloudflare): each build downloads the signed release; see game-ui-shell/README.en.md
```

Game page versions, what changed in each and which contract releases need which version: see the **release notes** [game-ui/CHANGELOG.md](game-ui/CHANGELOG.md) (Simplified Chinese).

## Contracts

Requires [Foundry](https://book.getfoundry.sh/).

```sh
cd contract
forge install foundry-rs/forge-std@v1.9.6 OpenZeppelin/openzeppelin-contracts@v5.2.0 --no-git
forge build
forge test
```

Deployment builds use the `deploy` profile in `contract/foundry.toml` (solc 0.8.30, optimizer 200, evm paris).
`admin-ui/game-v2-bytecode.js` must match these sources: after changing any contract, run `admin-ui/tools/build-bytecode.sh`.

## Operator pages

Live (GitHub Pages, published by `.github/workflows/pages.yml` on every push to main): https://gamehaller.github.io/game/

`admin-ui/` is a static site; everything goes through the browser wallet, so it can be hosted on Vercel, Cloudflare Pages or any static host.

1. Open `deploy.html`, connect a wallet and switch to the target chain.
   If the chain has no GameFactory yet, it is deployed first (once per chain, usable by anyone afterwards); game contracts the chain lacks are deployed first too.
2. Pick the games, enter each game's house money and limits per token, and press Deploy. Your wallet owns the contracts.
3. When done the page produces a `config.json`; put it at the root of the site hosting the game pages so they find the contracts.
   If you deploy in several runs, open `config.html` (game page config): it finds the games this wallet deployed on chain and merges them into one complete config.
4. Later, sign in to `admin.html` with the owner wallet to change limits, odds, funds and access lists, or upgrade a contract.

The pages come in Simplified Chinese, Traditional Chinese and English (switch at the top right). After changing page text,
run `admin-ui/tools/build-i18n.sh`; it lists sentences that still need English (in `admin-ui/tools/i18n-en.json`).

## Security assumptions

- Results depend only on the hash of a given block. Block producers (validators) could influence results; the design assumes
  they do not bet. Keep this in mind when choosing a chain and setting bet limits.
- The deploy page and admin console only use contracts whose code equals `admin-ui/game-v2-bytecode.js`. GameFactory only checks
  which game a contract is, so anyone can deploy a modified contract through it: "deployed through GameFactory" does not mean "this source".
- The admin console's signature login is only an interface gate; the contracts' `onlyOwner` checks are what stop others from changing a game.

## License

[Apache License 2.0](LICENSE)
