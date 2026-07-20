#!/usr/bin/env bash
# Build finWe3dModule.pod into the FIN install (pod lands in $FIN_HOME/lib/fan).
#
# First-time install also needs a host-level sysMod rec in
# $FIN_HOME/var/host/folio.trio (edit ONLY while the server is stopped):
#
#   id:@finWe3dModule
#   sysMod
#   ---
#
# Then restart the server (bin/fin).

set -euo pipefail

FIN_HOME="${FIN_HOME:-/Users/arantir/workspace/projects/hetan}"
HERE="$(cd "$(dirname "$0")" && pwd)"

if [[ ! -f "$FIN_HOME/bin/fan" ]]; then
  echo "ERROR: no Fantom launcher at $FIN_HOME/bin/fan (set FIN_HOME)" >&2
  exit 1
fi

bash "$FIN_HOME/bin/fan" "$HERE/build.fan"
