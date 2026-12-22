# Tests and Empirical Findings — `kairos-demurrage` v1.0.0

**Spec:** `kairos-demurrage-v1`  
**License:** MIT (`SPDX-License-Identifier: MIT`)  
**Canonical Conformance JSON SHA-256:** `36976ede99d3ecf17838d110c9ed0aed3272f3e490ae04288c85c392d5fc3855` (`1,180` bytes)  

---

## 1. Automated Verification Gates (`scripts/verify_all.sh`)

Running `bash scripts/verify_all.sh` (or `make verify`) executes 9 independent verification gates inside an ephemeral temp directory and removes all build artifacts on exit (`PYTHONDONTWRITEBYTECODE=1`):

| Gate | Target | Exact Command / Compiler Flags | Result |
| ---: | --- | --- | --- |
| **1/9** | MIT Clean-Room Hygiene | Checks `LICENSE` + recursive scan rejecting legacy licenses, local paths, private keys | **PASS** (`0` hits) |
| **2/9** | JavaScript / TypeScript ESM | `node --test test/*.test.mjs` (`5/5` tests) + `npm pack --dry-run` + `emit_conformance.mjs` | **PASS** |
| **3/9** | Java 21 | `javac --release 21 -Xlint:all -Werror` + built-in self-tests + emitter | **PASS** (`0` warnings) |
| **4/9** | ISO C11 | `cc -std=c11 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined` | **PASS** (`0` ASan/UBSan faults) |
| **5/9** | ISO C++20 | `c++ -std=c++20 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined` | **PASS** (`0` ASan/UBSan faults) |
| **6/9** | Go | `go vet ./...` + `go test -v -race -count=1 ./...` (`3/3` parallel tests) + `go run ./cmd/emit` | **PASS** (`0` races) |
| **7/9** | Rust | `rustc --test -D warnings` (`3/3` tests) + `rustc -O -D warnings` | **PASS** (`0` warnings) |
| **8/9** | Python 3 | `python3 -m unittest discover -s python -p 'test_*.py' -v` (`5/5` tests) + emitter | **PASS** |
| **9/9** | 7-Way Parity & Vectors | `diff -u` across all 7 JSON outputs + exact Python verification vs `vectors/demurrage_vectors.json` | **PASS** (`0`-byte diff, `39/39` fields) |

In addition, [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) runs `bash scripts/verify_all.sh` on `ubuntu-latest`, packs the root `kairos-demurrage-1.0.0.tgz` tarball into a clean temp stage, installs it alongside `typescript` and `@types/node`, and compiles + executes a strict consumer check (`npx tsc --strict --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --types node check.ts && node check.ts`).

---

## 2. Verified Conformance Vector Results (`39 / 39` Fields)

Every value below is emitted identically (byte-for-byte `diff -u == 0`) by all 7 implementations and cross-checked with exact arbitrary-precision Python integer arithmetic:

| Scenario | Inputs (`liquid`, `escrowed`, `bps`) | Verified Output | Security / Math Invariant |
| --- | --- | --- | --- |
| **Consolidated Whale** | `(600,000, 400,000, 50)` | `burnedLiquid=3,000`, `burnedEscrowed=2,000`, `burned=5,000`, `new=(597,000, 398,000)` | Baseline reference burn |
| **10-Way Sybil Split** | `10 x (60,000, 40,000)` at `50 bps` | `totalBurnedLiquid=3,000`, `totalBurnedEscrowed=2,000`, `totalBurned=5,000`, `evasion_zero=true` | **`0.00%` whale-split evasion** |
| **100% Escrow Parking** | `(0, 1,000,000, 50)` | `burnedLiquid=0`, `burnedEscrowed=5,000`, `burned=5,000`, `newEscrowed=995,000` | **`0.00%` escrow-hiding evasion** |
| **`INT64_MAX` at `50 bps`** | `(9,223,372,036,854,775,807, 0, 50)` | `burned=46,116,860,184,273,879`, `newLiquid=9,177,255,176,670,501,928` | Overflow-free quotient/remainder |
| **`INT64_MAX` at `1 bps`** | `(INT64_MAX, 0, 1)` | `burned=922,337,203,685,477` | Minimal non-zero rate at max int64 |
| **`INT64_MAX` at `9,999 bps`** | `(INT64_MAX, 0, 9999)` | `burned=9,222,449,699,651,090,329`, `newLiquid=922,337,203,685,478` | Worst-case intermediate product `q * 9999 < INT64_MAX` |
| **`INT64_MAX` at `10,000 bps`** | `(INT64_MAX, 0, 10000)` | `burned=9,223,372,036,854,775,807`, `newLiquid=0` | Exact full-balance burn |
| **Dual `INT64_MAX` at `5,000 bps`** | `(INT64_MAX, INT64_MAX, 5000)` | `burned=9,223,372,036,854,775,806` (`INT64_MAX - 1`) | Exact non-saturating dual boundary |
| **Dual `INT64_MAX` at `5,001 bps`** | `(INT64_MAX, INT64_MAX, 5001)` | `64-bit sat=9,223,372,036,854,775,807`; `BigInt exact=9,225,216,711,262,146,762` | Verifies `satAddI64` saturation & BigInt exactness |
| **Zero Rate (`0 bps`)** | `(600,000, 400,000, 0)` | `burned=0`, `new=(600,000, 400,000)` | Exact identity no-op |
| **Full Rate (`10,000 bps`)** | `(600,000, 400,000, 10000)` | `burned=1,000,000`, `new=(0, 0)` | Full balance capture |
| **Odd Prime Rate (`37 bps`)** | `(999,999, 1,234,567, 37)` vs 3-way split | Single `8,266`, 3-way split `8,265` (ideal floor `8,267`, gap `2 <= 5`) | Tight compliance with Theorem 2 |
| **Adversarial Worst-Case Split** | `10 x (199, 199)` at `50 bps` (`W=3,980`) | `totalBurned=0`, `idealBurnFloor=19`, `gap=19 == maxTheoreticalGap < 20` | Proves `2k - 1` bound is exact and tight |
| **Zero-Rounding Granularity** | `50 bps` -> `200`; `37 bps` -> `10,000` | Multiples of `10,000 / gcd(r, 10,000)` yield `roundingGap == 0` across all tested rates | Exact corollary verification |
| **Strict Input Rejections** | `liquid=-1`, `escrowed=-1`, `bps=-1`, `bps=10001` | All 4 rejected (`true` across all 7 languages) + JS non-safe/float/NaN + Python `bool` | Fail-closed input validation |

---

## 3. Key Findings & Hardening Takeaways

1. **Zero 128-Bit Dependency Required for 64-Bit Scaling**: The quotient/remainder identity `q * bps + (r * bps) / 10000` executes in pure signed 64-bit arithmetic with peak intermediate product `9,222,449,699,651,084,523` (at `x = INT64_MAX`, `bps = 9,999`), remaining `922,337,203,691,284` strictly below `INT64_MAX` and passing Clang ASan/UBSan with zero warnings or runtime faults.
2. **Same Identity Prevents Silent IEEE-754 Precision Loss in JavaScript**: Computing `Math.floor((x * bps) / 10000)` in JS silently loses precision for safe integers as small as `1.81e14` at `50 bps`. Applying the exact same quotient/remainder decomposition keeps every JS `Number` intermediate strictly $\le 9{,}006{,}298{,}534{,}814{,}526 < \text{Number.MAX\_SAFE\_INTEGER}$, eliminating precision drift without allocating `BigInt` objects on the hot path.
3. **Python `bool` Subclass Pitfall Neutralized**: Because `isinstance(True, int)` evaluates to `True` in Python, `kairos_demurrage.py` explicitly guards `isinstance(value, bool)` before accepting integer parameters, preventing boolean flags from silently acting as `0` or `1` cents/bps.
4. **Adversarial Dust Bound Is Structurally Bounded by Account Count, Never Wealth**: Even under the worst-case adversarial choice $L_i = E_i = m(r) - 1$, total truncation across $k$ Sybil accounts is strictly $< 2k$ base units regardless of whether total wealth is $\$100$ or $\$100\text{B}$. Setting balances to multiples of $m(r) = 10{,}000 / \gcd(r, 10{,}000)$ (`200` cents at `50 bps`) collapses rounding drift to identically `0`.
