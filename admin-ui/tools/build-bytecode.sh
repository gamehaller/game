#!/usr/bin/env bash
# Writes admin-ui/game-v2-bytecode.js (window.GAME_V2_BYTECODE): creation bytecode of the
# ten V2 impls, the extensions of the split ones (SPEC D20) and GameFactory, compiled with FOUNDRY_PROFILE=deploy (solc 0.8.30,
# optimizer 200, paris) without auto-detected remappings, keccak256 of each runtime code,
# and GameFactory's full runtime (it has no immutables: impls are a deploy() argument).
# deploy.html / admin.html use it to deploy the factory and impls on a chain that lacks them
# and to check that a factory (or a router's impl) is exactly this version.
# It also embeds tools/releases.json (changelog) and each impl's version, after checking
# that every impl's VERSION_* constants equal its newest release there, plus the runtime
# hash of GameRouterV2 without its metadata tail (tells a router that checks upgrades from an
# older one, whichever checkout compiled it).
# A .js file rather than JSON: a <script> loads from file:// too, fetch() does not.
# Rerun after any change to a V2 impl, GameRouterV2 or GameFactory; commit it with the change.
#
#   admin-ui/tools/build-bytecode.sh
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT=$ROOT/admin-ui/game-v2-bytecode.js
export PATH=$HOME/.foundry/bin:$PATH
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
cd "$ROOT/contract"

NAMES=(ScissorStonePaperV2Impl NineAndHalfV2Impl GuessCoinV2Impl LuckyNumberV2Impl SicBoV2Impl BlackjackV2Impl PaiGowV2Impl FruitMachineV2Impl ZhaJinHuaV2Impl NiuniuV2Impl GameFactory
       LuckyNumberV2Ext SicBoV2Ext FruitMachineV2Ext)
SRCS=(src/scissor-stone-paper/ScissorStonePaperV2Impl.sol src/nine-and-half/NineAndHalfV2Impl.sol
      src/guess-coin/GuessCoinV2Impl.sol src/lucky-number/LuckyNumberV2Impl.sol
      src/sic-bo/SicBoV2Impl.sol src/blackjack/BlackjackV2Impl.sol src/pai-gow/PaiGowV2Impl.sol
      src/fruit-machine/FruitMachineV2Impl.sol src/zha-jin-hua/ZhaJinHuaV2Impl.sol src/niuniu/NiuniuV2Impl.sol src/GameFactory.sol
      src/lucky-number/LuckyNumberV2Ext.sol src/sic-bo/SicBoV2Ext.sol src/fruit-machine/FruitMachineV2Ext.sol)
GAMES=(scissor-stone-paper nine-and-half guess-coin lucky-number sic-bo blackjack pai-gow fruit-machine zha-jin-hua niuniu)   # version() ids, same order
# Impls split into impl + extension (SPEC D20): the impl's constructor takes the extension's address.
declare -A EXTENSION=([LuckyNumberV2Impl]=LuckyNumberV2Ext [SicBoV2Impl]=SicBoV2Ext [FruitMachineV2Impl]=FruitMachineV2Ext)
RELEASES=$ROOT/admin-ui/tools/releases.json

# Release entries: version X.Y.Z, and minGameUi (SPEC D22 §7.4.5) absent or X.Y.Z too.
SEMVER='^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
bad=$(jq -r --arg re "$SEMVER" 'to_entries[] | select(.key != "_comment") | .key as $g | .value.releases[]
  | select((.version | type != "string" or (test($re) | not))
      or (has("minGameUi") and (.minGameUi | type != "string" or (test($re) | not))))
  | "\($g) \(.version): version / minGameUi must be X.Y.Z (got \(.version | tojson) / \(.minGameUi | tojson))"' "$RELEASES")
if [[ -n $bad ]]; then echo "$bad" >&2; exit 1; fi

# Each impl's VERSION_* constants must be its newest release in releases.json.
VERSIONS='{}'
for i in "${!GAMES[@]}"; do
  src=$ROOT/contract/${SRCS[$i]}
  v=$(for part in MAJOR MINOR PATCH; do sed -nE "s/.*uint16 internal constant VERSION_$part = ([0-9]+);.*/\1/p" "$src"; done | paste -sd.)
  want=$(jq -r --arg g "${GAMES[$i]}" '.[$g].releases[0].version // empty' "$RELEASES")
  if [[ $v != "$want" ]]; then
    echo "${NAMES[$i]}: VERSION_* is '$v' but the newest ${GAMES[$i]} release in releases.json is '$want'" >&2; exit 1
  fi
  VERSIONS=$(jq -c --arg n "${NAMES[$i]}" --arg g "${GAMES[$i]}" --arg v "$v" '. + {($n): {game: $g, version: $v}}' <<<"$VERSIONS")
done

# Own out/cache dirs so the default profile's build is left alone. Auto-detected remappings
# include lib/openzeppelin-contracts' nested submodules under the checkout's absolute path, so
# the metadata hash (and every runtime hash here) would depend on where the repo lives;
# remappings.txt alone is enough for these sources.
if ! FOUNDRY_AUTO_DETECT_REMAPPINGS=false FOUNDRY_PROFILE=deploy forge build "${SRCS[@]}" --out "$TMP/out" --cache-path "$TMP/cache" > "$TMP/build.log" 2>&1; then
  cat "$TMP/build.log" >&2; exit 1
fi

# Router code without the CBOR metadata tail (its last 2 bytes are the tail's length).
router=$(jq -r .deployedBytecode.object "$TMP/out/GameRouterV2.sol/GameRouterV2.json")
router=${router:0:${#router}-4-2*16#${router: -4}}

for n in "${NAMES[@]}"; do
  f=$TMP/out/$n.sol/$n.json
  runtime=$(jq -r .deployedBytecode.object "$f")
  # An impl with an extension has one immutable (the extension's address, zero in this runtime):
  # pages compare its code apart from those bytes (runtime + immutables) and check the extension.
  jq -c --arg n "$n" --arg h "$(cast keccak "$runtime")" --argjson vs "$VERSIONS" --arg ext "${EXTENSION[$n]:-}" '{key: $n, value: ({bytecode: .bytecode.object, runtimeHash: $h}
    + ($vs[$n] // {})
    + (if $n == "GameFactory" or $ext != "" then {runtime: .deployedBytecode.object,
         immutables: [(.deployedBytecode.immutableReferences // {})[][] | [.start, .length]]} else {} end)
    + (if $ext != "" then {extension: $ext} else {} end))}' "$f"
done | jq -s --arg c "$(git rev-parse --short HEAD 2>/dev/null || echo source)" --arg router "$(cast keccak "$router")" \
  --slurpfile rel "$RELEASES" '{
  builtAt: $c,
  compiler: "solc 0.8.30, optimizer 200 runs, evm paris (FOUNDRY_PROFILE=deploy FOUNDRY_AUTO_DETECT_REMAPPINGS=false)",
  routerCodeHash: $router,
  releases: ($rel[0] | del(._comment)),
  contracts: from_entries
}' > "$TMP/b.json"
{
  echo "// Generated by admin-ui/tools/build-bytecode.sh. Do not edit."
  printf 'window.GAME_V2_BYTECODE = '; cat "$TMP/b.json"; echo ';'
} > "$OUT.tmp"
mv "$OUT.tmp" "$OUT"
echo "wrote $OUT ($(wc -c < "$OUT") bytes)"
