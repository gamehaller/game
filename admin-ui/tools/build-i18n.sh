#!/usr/bin/env bash
# Regenerates admin-ui/i18n-dict.js (Traditional Chinese and English for the operator pages, see
# tools/i18n-build.js). Rerun after changing any text on ops.html, deploy.html, admin.html, config.html,
# game-ops.js or the releases.json changelog; it fails listing the pieces that still need English
# in tools/i18n-en.json. Commit i18n-dict.js with the change.
#
#   admin-ui/tools/build-i18n.sh      (DEPS=<dir> reuses an npm dir; default: a temp dir)
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
DEPS=${DEPS:-$(mktemp -d)}
if [[ ! -d $DEPS/node_modules/opencc-js || ! -d $DEPS/node_modules/acorn-walk ]]; then
  (cd "$DEPS" && [[ -f package.json ]] || echo '{"private":true}' > "$DEPS/package.json")
  npm install --prefix "$DEPS" --silent --no-audit --no-fund acorn@8.14.0 acorn-walk@8.3.4 opencc-js@1.0.5
fi
NODE_PATH=$DEPS/node_modules node "$HERE/i18n-build.js"
