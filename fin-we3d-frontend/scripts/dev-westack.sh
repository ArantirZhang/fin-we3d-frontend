#!/usr/bin/env bash
# Start the frontend dev server wired to the local westack-node.
#
# The westack proxy in server.ts needs a Bearer token (WESTACK_TOKEN) or it
# returns 503 and the Scene Bindings *source* tree can't load. This mints a
# FRESH short-lived dev token from westack-node on every launch and passes it
# through — the token is never written to a file, committed, or printed.
#
#   bash scripts/dev-westack.sh
#
# Overrides:
#   WESTACK_NODE_DIR   where westack-node is checked out
#                      (default: /Users/arantir/workspace/westack-node)
#   WESTACK_URL        upstream westack base URL (server.ts default:
#                      http://localhost:4000)
#   PORT               honoured by server.ts as usual (default 9902)
set -uo pipefail

WESTACK_NODE_DIR="${WESTACK_NODE_DIR:-/Users/arantir/workspace/westack-node}"

# A permanent wat_ token in .env beats minting: the dev JWT lives 15 MINUTES,
# and because a real env var shadows bun's .env loading, launching through
# this script used to reintroduce the expiry cliff .env was added to remove.
if [ -f .env ] && grep -q '^WESTACK_TOKEN=' .env; then
  echo "dev-westack: using the permanent WESTACK_TOKEN from .env (no mint)"
  exec bun run dev
fi

if [ ! -d "$WESTACK_NODE_DIR" ]; then
  echo "dev-westack: westack-node not found at $WESTACK_NODE_DIR (set WESTACK_NODE_DIR)" >&2
  exit 1
fi

# devToken.ts is documented to print only the token, but in this setup the app's
# dotenv banner and a JSON warn line also land on stdout — so isolate the JWT
# (eyJ….eyJ….signature) from the surrounding noise rather than trusting the
# whole stream.
token="$(
  (cd "$WESTACK_NODE_DIR" && bun src/scripts/devToken.ts 2>/dev/null) \
    | grep -oE 'eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+' \
    | tail -1
)" || true

if [ -z "${token:-}" ]; then
  echo "dev-westack: failed to mint a westack dev token — is westack-node seeded and its SQLite DB reachable?" >&2
  exit 1
fi

echo "dev-westack: minted a westack dev token (len ${#token}); starting frontend dev server…"
export WESTACK_TOKEN="$token"
bun run dev
