#!/usr/bin/env bash
# Installs Aether for Codex CLI from this clone: assembles dist/codex and installs that artifact.
#   hosts/codex/install.sh [--dry-run]
# --dry-run assembles and checks the artifact, prints the commands and runs no CLI of codex.
# Running it again replaces an earlier install of the same names, from this clone or another.
set -euo pipefail

dry=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry=1 ;;
    -h|--help) sed -n '2,5s/^# \{0,1\}//p' "$0"; exit 0 ;;
    *) echo "install: unknown option $arg (only --dry-run)" >&2; exit 2 ;;
  esac
done

repo=$(cd -- "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")/../.." && pwd)
dist=${AETHER_DIST:-$repo/dist}
out=$dist/codex

command -v node >/dev/null || { echo "install: node is not on PATH." >&2; exit 127; }
if ((!dry)); then command -v codex >/dev/null || { echo "install: codex is not on PATH." >&2; exit 127; }; fi
node "$repo/scripts/assemble.js" codex --out "$out"

show() { printf '%s' "$1"; shift; printf ' %q' "$@"; echo; }
run() { if ((dry)); then show "$@"; else "$@"; fi; }
# Removing what is not there fails; the install below says if something else is wrong.
remove() { if ((dry)); then show "$@"; else "$@" >/dev/null 2>&1 || true; fi; }

remove codex plugin remove aether-codex@aether-local
remove codex plugin marketplace remove aether-local
run codex plugin marketplace add "$out"
run codex plugin add aether-codex@aether-local

if ((!dry)); then
  echo "Aether is installed for Codex. Start the Lead with: $out/launcher/aeth-codex"
  echo "Note: after an update from an earlier version, Codex may ask you to confirm the plugin's hooks again when you open the first interactive session. Confirm them: until then \`codex exec\` does not run them."
fi
