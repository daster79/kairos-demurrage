#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Kairos Rails Contributors
#
# Full 7-Language Verification Suite for kairos-demurrage v1.0.0 (macOS & Linux):
#   1. Clean-room MIT license & hygiene verification
#   2. Node.js 20+ / TypeScript ESM (node --test + npm pack --dry-run + emitter)
#   3. Java 21 (javac --release 21 -Xlint:all -Werror + self-tests + emitter)
#   4. ISO C11 (cc -std=c11 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined)
#   5. ISO C++20 (c++ -std=c++20 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined)
#   6. Go (go vet ./... + go test -race -count=1 ./... + go run ./cmd/emit)
#   7. Rust (rustc --test -D warnings + rustc -O -D warnings)
#   8. Python 3 (zero-dependency unittest + canonical JSON emitter)
#   9. 7-Way Byte-for-Byte Canonical JSON Parity (diff -u == 0 bytes) & Exact Vector Validation

set -euo pipefail

export PYTHONDONTWRITEBYTECODE=1

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

BUILD_DIR="$(mktemp -d "${TMPDIR:-/tmp}/kairos-demurrage-verify.XXXXXX")"
cleanup() {
  rm -rf "$BUILD_DIR" "$ROOT/python/__pycache__"
}
trap cleanup EXIT

CC_BIN="${CC:-cc}"
CXX_BIN="${CXX:-c++}"

# Resolve JDK 21 (JAVA_HOME -> PATH -> standard Homebrew OpenJDK 21 locations)
JAVAC_BIN=""
JAVA_BIN=""
if [[ -n "${JAVA_HOME:-}" && -x "$JAVA_HOME/bin/javac" && -x "$JAVA_HOME/bin/java" ]]; then
  JAVAC_BIN="$JAVA_HOME/bin/javac"
  JAVA_BIN="$JAVA_HOME/bin/java"
elif command -v javac >/dev/null 2>&1 && javac -version >/dev/null 2>&1; then
  JAVAC_BIN="$(command -v javac)"
  JAVA_BIN="$(command -v java)"
else
  for cand in \
    "/opt/homebrew/opt/openjdk@21/bin" \
    "/usr/local/opt/openjdk@21/bin" \
    "/opt/homebrew/opt/openjdk/bin"
  do
    if [[ -x "${cand}/javac" && -x "${cand}/java" ]]; then
      JAVAC_BIN="${cand}/javac"
      JAVA_BIN="${cand}/java"
      break
    fi
  done
fi
if [[ -z "$JAVAC_BIN" || -z "$JAVA_BIN" ]]; then
  echo "ERROR: OpenJDK 21 (javac/java) not found." >&2
  exit 1
fi

echo "=== [1/9] Clean-Room MIT Hygiene & License Verification ==="
test -f LICENSE && grep -q "MIT License" LICENSE
FORBIDDEN_PATTERNS=(
  'Apache-2\.0'
  'Apache License'
  'LicenseRef-'
  'BEGIN .*PRIVATE KEY'
  '/Users/'
  '/home/'
)
for pat in "${FORBIDDEN_PATTERNS[@]}"; do
  if grep -RInEi --exclude-dir=.git --exclude='verify_all.sh' -- "$pat" .; then
    echo "ERROR: Forbidden hygiene or legacy-license pattern matched: $pat" >&2
    exit 1
  fi
done
echo "  [OK] Clean-room MIT hygiene verified (0 local paths, 0 secret leaks, 0 legacy license tags)"

echo ""
echo "=== [2/9] Node.js / TypeScript ESM (node --test + npm pack --dry-run) ==="
node --test "$ROOT/test/"*.test.mjs
node "$ROOT/test/emit_conformance.mjs" > "$BUILD_DIR/js.json"
if command -v npm >/dev/null 2>&1; then
  npm pack --dry-run --pack-destination "$BUILD_DIR" --cache "$BUILD_DIR/npm-cache" 2>&1 | sed 's/^/  [npm] /'
fi

echo ""
echo "=== [3/9] Java 21 (javac --release 21 -Xlint:all -Werror) ==="
mkdir -p "$BUILD_DIR/classes"
"$JAVAC_BIN" --release 21 -Xlint:all -Werror -d "$BUILD_DIR/classes" \
  "$ROOT/java21/src/main/java/org/kairos/demurrage/KairosDemurrage.java"
"$JAVA_BIN" -cp "$BUILD_DIR/classes" org.kairos.demurrage.KairosDemurrage > "$BUILD_DIR/java21.json"

echo ""
echo "=== [4/9] ISO C11 (${CC_BIN} -std=c11 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined) ==="
"$CC_BIN" -std=c11 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined \
  "$ROOT/c11/kairos_demurrage.c" -o "$BUILD_DIR/kairos_demurrage_c11"
"$BUILD_DIR/kairos_demurrage_c11" > "$BUILD_DIR/c11.json"

echo ""
echo "=== [5/9] ISO C++20 (${CXX_BIN} -std=c++20 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined) ==="
"$CXX_BIN" -std=c++20 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined \
  "$ROOT/cpp20/kairos_demurrage.cpp" -o "$BUILD_DIR/kairos_demurrage_cpp20"
"$BUILD_DIR/kairos_demurrage_cpp20" > "$BUILD_DIR/cpp20.json"

echo ""
echo "=== [6/9] Go (go vet ./... + go test -race -count=1 ./... + go run ./cmd/emit) ==="
(
  cd "$ROOT/go"
  go vet ./...
  go test -v -race -count=1 ./...
  go run ./cmd/emit > "$BUILD_DIR/go.json"
)

echo ""
echo "=== [7/9] Rust (rustc --test -D warnings & rustc -O -D warnings) ==="
rustc --test -D warnings "$ROOT/rust/kairos_demurrage.rs" -o "$BUILD_DIR/kairos_demurrage_rs_test"
"$BUILD_DIR/kairos_demurrage_rs_test"
rustc -O -D warnings "$ROOT/rust/kairos_demurrage.rs" -o "$BUILD_DIR/kairos_demurrage_rs"
"$BUILD_DIR/kairos_demurrage_rs" > "$BUILD_DIR/rust.json"

echo ""
echo "=== [8/9] Python 3 (zero-dependency unittest + canonical JSON emitter) ==="
python3 -m unittest discover -s "$ROOT/python" -p 'test_*.py' -v
python3 "$ROOT/python/kairos_demurrage.py" > "$BUILD_DIR/python.json"

echo ""
echo "=== [9/9] 7-Language Byte-for-Byte Canonical JSON Parity & Exact Vector Check ==="
for lang in java21 c11 cpp20 go rust python; do
  if ! diff -u "$BUILD_DIR/js.json" "$BUILD_DIR/${lang}.json"; then
    echo "ERROR: Parity mismatch between js and ${lang}!" >&2
    exit 1
  fi
  echo "  [OK] js.json == ${lang}.json (diff -u: 0 bytes)"
done

python3 -c '
import hashlib, json, sys

with open(sys.argv[1], "r", encoding="utf-8") as f:
    vectors = json.load(f)
with open(sys.argv[2], "rb") as f:
    raw = f.read()

actual = json.loads(raw.decode("utf-8"))
exp = vectors["expected_canonical_conformance_output"]

if set(actual.keys()) != set(exp.keys()):
    missing = sorted(set(exp.keys()) - set(actual.keys()))
    extra = sorted(set(actual.keys()) - set(exp.keys()))
    sys.stderr.write(f"Key set mismatch: missing={missing}, extra={extra}\n")
    sys.exit(1)

for k, v in exp.items():
    av = actual[k]
    if type(av) is not type(v) or av != v:
        sys.stderr.write(
            f"Vector mismatch on {k}: expected={v!r} ({type(v).__name__}), "
            f"actual={av!r} ({type(av).__name__})\n"
        )
        sys.exit(1)

# Cross-check exact arbitrary-precision invariants directly in Python
i64_max = (1 << 63) - 1
assert actual["whale_burned"] == (600_000 * 50) // 10_000 + (400_000 * 50) // 10_000 == 5_000
assert actual["sybil10_burned"] == 10 * ((60_000 * 50) // 10_000 + (40_000 * 50) // 10_000) == 5_000
assert actual["escrow100_burned"] == (1_000_000 * 50) // 10_000 == 5_000
assert actual["i64max_50bps_burned"] == (i64_max * 50) // 10_000
assert actual["i64max_50bps_new_liquid"] == i64_max - actual["i64max_50bps_burned"]
assert actual["i64max_1bps_burned"] == (i64_max * 1) // 10_000
assert actual["i64max_9999bps_burned"] == (i64_max * 9_999) // 10_000
assert actual["i64max_9999bps_new_liquid"] == i64_max - actual["i64max_9999bps_burned"]
assert actual["i64max_10000bps_burned"] == i64_max
assert actual["i64max_both_5000bps_burned"] == 2 * ((i64_max * 5_000) // 10_000)
assert actual["i64max_both_5001bps_sat_burned"] == i64_max

digest = hashlib.sha256(raw).hexdigest()
print(f"  [OK] Canonical JSON matches vectors/demurrage_vectors.json ({len(exp)}/{len(exp)} exact arbitrary-precision fields)")
print(f"  [OK] Canonical JSON SHA-256: {digest} ({len(raw)} bytes)")
' "$ROOT/vectors/demurrage_vectors.json" "$BUILD_DIR/js.json"

echo ""
echo "KAIROS_DEMURRAGE_VERIFY_ALL=PASS (7/7 Languages: JS/TS ESM + Java 21 + C11 + C++20 + Go + Rust + Python 3 — 100% byte-for-byte parity)"
