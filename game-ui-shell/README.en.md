[简体中文](README.md)

# Game pages (one-click deploy, one-click update)

The pages players use. This directory holds only a build script and platform settings: on every build,
`build.mjs` downloads the official **signed** game page release, checks its signature and sha256, and outputs the site.
Updating the game pages needs no code change and no merge: **a rebuild is the update**, and the operator pages can trigger it with one button.

## First setup

1. Deploy the contracts with the operator pages ([deploy page](https://gamehaller.github.io/game/deploy.html)), then copy the one-line `GAME_CONFIG` from [game page settings](https://gamehaller.github.io/game/config.html).
2. Press either button and enter `GAME_CONFIG` while deploying:

   [![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fgamehaller%2Fgame%2Ftree%2Fmain%2Fgame-ui-shell&project-name=my-game-hall&repository-name=my-game-hall&env=GAME_CONFIG&envDescription=The%20one-line%20config.json%20from%20the%20operator%20pages%20%28Game%20page%20settings%29&envLink=https%3A%2F%2Fgamehaller.github.io%2Fgame%2Fconfig.html)
   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/gamehaller/game/tree/main/game-ui-shell)

   Both buttons copy only this directory into your Git account. Rename the project as you like (Vercel asks for another name when one is taken).

   - **Vercel**: enter the environment variable `GAME_CONFIG`. To change it later: Settings → Environment Variables, then Redeploy.
     Vercel's free plan (Hobby) is for personal, non-commercial use only; commercial use needs the Pro plan.
   - **Cloudflare**: enter `GAME_CONFIG` in the Secret field. To change it later: the Worker's Settings → Variables and Secrets; saving applies it, no rebuild needed.
3. **Create a Deploy Hook** (the operator pages use it for one-click updates):
   - Vercel: project → Settings → Git → Deploy Hooks, any name, branch `main` → Create, copy the URL.
   - Cloudflare: Workers & Pages → your Worker → Settings → Builds → Deploy Hooks, pick the branch → Create, copy the URL.
4. Open [Game pages](https://gamehaller.github.io/game/admin.html?view=site) in the operator pages and enter the site URL and the Deploy Hook URL.
   Use the site's **production domain**: on Vercel the first one under the project's Domains (`<project name>.vercel.app` or your own domain); on Cloudflare the Worker's `workers.dev` URL or your own domain.
   Every Vercel deployment also has its own URL; those may sit behind Deployment Protection, so visitors get blocked (401) and the operator pages cannot read them.
   The hook URL stays in your browser. Whoever has it can only make the site rebuild (still an officially signed version); if it leaks, delete it on the platform and create a new one.

## Updating

The operator pages' Game pages view shows the current version (the site's `/version.json`) and the latest stable release. When there is a new one, press Update game pages and wait until it says done.
What changed in each version, and which contract releases need which: see the **release notes** [game-ui/CHANGELOG.md](../game-ui/CHANGELOG.md) (Simplified Chinese).
When the contracts have a new release too, update the game pages first, then upgrade the contracts under Upgrade all games.

Without a Deploy Hook you can rebuild on the platform yourself (Vercel: Deployments → Redeploy; Cloudflare: Deployments → Retry build).

## Pinning a version and rolling back

- **Pin**: add `GAME_UI_VERSION=X.Y.Z` to the platform's environment variables (build variables on Cloudflare) and rebuild. Set it back to `stable` (or remove it) to follow the latest stable release.
- **Following stable (the default)**: every rebuild (a Redeploy after changing settings on Vercel, Retry build on Cloudflare, Update game pages in the operator pages) also updates to the latest stable release; pin a version if you do not want that.
- **Roll back**: the platform's own rollback is fastest, no rebuild needed. Vercel: Deployments → the previous deployment → Instant Rollback (the free plan can only go back one step); Cloudflare: Worker → Deployments → Rollback.
- A release revoked by us is not built; if you pinned one, change the version (or set `GAME_UI_ALLOW_REVOKED=1` to build it anyway for now, not recommended).

## Game pages deployed with the old button

The old button (pointing at `game-ui/`) copied the whole source, which never follows our updates. **Deploy again** with a button above, with the same `GAME_CONFIG`.
Contracts, funds and settings live on chain and are not affected, but **the site URL changes** (unless you move your custom domain to the new project):

- **Players get a new game wallet**: it is derived from the site's address, so the new URL gives another one, and the fees left in the old one do not move by themselves.
- **Finish running rounds on the old URL**: the data to reveal a battle round and the pending draws and claims are kept in the browser on the old URL; an unrevealed round is lost, an expired draw is void.
- Game balances (fruit machine) and unclaimed winnings are kept by the contracts and are not affected.

Suggested steps:

1. Announce the switch time and the new URL.
2. Pause every game in the operator pages (this only stops new bets and new rounds; running rounds still reveal, settle and pay).
3. Wait until the overview shows no running, undrawn or settleable rounds.
4. Ask players to move their game wallet balance back to their main wallet in the old site's settings.
5. Once the new site works, resume the games. Keep the old site for at least 7 days before deleting it.

**With a custom domain**: move the domain from the old project to the new one; the URL stays, so players keep their game wallets and browser data. Pausing until the rounds are settled is still recommended for the switch.

## Security

- Builds accept only releases signed by the two official keys (`OFFICIAL_KEYS` in `build.mjs`); if the signature, the sha256 or the version does not match, the build stops and the platform keeps serving the previous deployment.
- `/config.json` and `/version.json` can be read cross-origin (their content is public anyway); the operator pages read them to show the version.

## Building locally

```sh
GAME_CONFIG='{"chainId":56,"rpcUrl":"https://…","routersV2":{"coin":"0x…"}}' node build.mjs   # writes dist/
```

Needs Node.js 20.1 or later and the system `tar`; no `npm install`. The resulting `dist/` can go to any static host (do not let a CDN cache `config.json` for long).
