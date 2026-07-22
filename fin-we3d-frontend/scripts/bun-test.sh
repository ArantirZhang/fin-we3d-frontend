#!/usr/bin/env bash
# Per-file test runner for `bun test`.
#
# bun test runs every file in ONE process with a shared module registry. The
# Scene Bindings tests (e.g. src/we3d/VlkPropertyPicker.test.tsx,
# src/we3d/BindingModal.test.tsx, src/we3d/useSceneBindings.test.tsx) use
# mock.module(...), which is process-global and cannot be reliably
# un-mocked — a mock installed by one file leaks into every file that runs
# after it in the same process (e.g. a `mock.module("./capi", ...)` leaking
# into the pre-existing src/scene/*.test.ts files, which import the same
# src/we3d/capi.ts). Every test file passes on its own (`bun test <file>`),
# so the fix is process isolation per file — the same approach the sibling
# westack-node repo uses (scripts/bun-test.sh there).
#
# Usage: scripts/bun-test.sh [extra bun test args...]
set -uo pipefail

cd "$(dirname "$0")/.."

files=()
while IFS= read -r f; do
  files+=("$f")
done < <(find src -type f \( -name '*.test.ts' -o -name '*.test.tsx' \) | sort)
total=${#files[@]}
failed=()
i=0

for f in "${files[@]}"; do
  i=$((i + 1))
  printf '\n──[%d/%d] %s\n' "$i" "$total" "$f"
  if ! bun test "$f" "$@"; then
    failed+=("$f")
  fi
done

echo
echo "═══════════════════════════════════════════"
if [ ${#failed[@]} -eq 0 ]; then
  echo "✓ all $total test files passed"
  exit 0
fi
echo "✗ ${#failed[@]}/$total test files failed:"
printf '   %s\n' "${failed[@]}"
exit 1
