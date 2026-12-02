#!/usr/bin/env bash
# Every automated test that needs no Docker: unit tests per package and app, the backup tests, then the browser (mock) tests.
cd "$(dirname "$0")/.." || exit 2
rc=0
for d in packages/* apps/*; do [ -f "$d/package.json" ] && ls "$d"/vitest.config.* "$d"/test "$d"/tests >/dev/null 2>&1; [ -d "$d/test" ] || [ -d "$d/tests" ] || continue
  out=$(cd "$d" && timeout 600 pnpm vitest run 2>&1); r=$?; printf '%-22s %s\n' "$d" "$(grep -E '^ +Tests ' <<<"$out" | sed 's/^ *//')"; [ $r -eq 0 ] || { rc=1; grep -E "×|FAIL" <<<"$out" | head -8; }; done
out=$(timeout 600 pnpm vitest run -c vitest.stack.config.ts tests/m13-backup.test.ts 2>&1); r=$?; echo "m13 backup             $(grep -E '^ +Tests ' <<<"$out" | sed 's/^ *//')"; [ $r -eq 0 ] || rc=1
for a in editor admin reader; do grep -q '"e2e"' apps/$a/package.json || continue; out=$(cd apps/$a && timeout 900 pnpm e2e 2>&1); r=$?; echo "e2e $a: $(grep -E '[0-9]+ (passed|failed|flaky)' <<<"$out" | tr -s ' ' | tr '\n' ' ')"; [ $r -eq 0 ] || { rc=1; grep -E "✘|Error" <<<"$out" | head -8; }; done
git checkout -q apps/editor/e2e-screens 2>/dev/null
[ $rc -eq 0 ] && echo "ALL TESTS PASS" || echo "TESTS FAILED"; exit $rc
