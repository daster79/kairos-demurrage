# `kairos-demurrage` v1.0.0

[![CI](https://github.com/daster79/kairos-demurrage/actions/workflows/ci.yml/badge.svg)](https://github.com/daster79/kairos-demurrage/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/kairos-demurrage)](https://www.npmjs.com/package/kairos-demurrage)
[![Release v1.0.0](https://img.shields.io/badge/release-v1.0.0-blue)](https://github.com/daster79/kairos-demurrage/releases/tag/v1.0.0)
[![Go Reference](https://pkg.go.dev/badge/github.com/daster79/kairos-demurrage/go.svg)](https://pkg.go.dev/github.com/daster79/kairos-demurrage/go)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

**Flat Sybil-Invariant Demurrage over `(liquid + escrowed)` balances using overflow-free exact integer & BigInt arithmetic — `0.00%` whale-split or escrow-hiding evasion, zero external runtime dependencies, and 7-language byte-for-byte conformance.**

- **npm package:** [`https://www.npmjs.com/package/kairos-demurrage`](https://www.npmjs.com/package/kairos-demurrage)
- **GitHub release:** [`https://github.com/daster79/kairos-demurrage/releases/tag/v1.0.0`](https://github.com/daster79/kairos-demurrage/releases/tag/v1.0.0)
- **Go module:** `github.com/daster79/kairos-demurrage/go@v1.0.0`
- **Formal specification & proofs:** [`WHITEPAPER.md`](./WHITEPAPER.md)
- **Test report & empirical findings:** [`TESTS_AND_FINDINGS.md`](./TESTS_AND_FINDINGS.md)

---

## Why `kairos-demurrage`?

| Failure Mode in Naive Demurrage | `kairos-demurrage` v1.0.0 Guarantee |
| --- | --- |
| **Progressive tiers exploited by Sybil splitting** | Flat basis-point rate (`BPS_DENOMINATOR = 10,000`): splitting `600k + 400k` into 10 accounts of `60k + 40k` burns identically **`5,000`** (`0.00%` evasion) |
| **Liquid-only demurrage bypassed by escrow parking** | Applied symmetrically to both `liquid` and `escrowed`: moving `100%` into escrow (`0 + 1,000,000`) burns identically **`5,000`** (`0.00%` evasion) |
| **`(x * bps) / 10000` 64-bit signed integer overflow / UB** | Quotient/remainder decomposition `(x / 10000) * bps + ((x % 10000) * bps) / 10000` is provably overflow-free up to `INT64_MAX = 9,223,372,036,854,775,807` (`46,116,860,184,273,879` burned at `50 bps`) |
| **Silent IEEE-754 precision loss / negative-input corruption** | Strict validation rejects negative balances, `bps < 0` or `bps > 10000`, `NaN`, `Infinity`, floats, Python `bool`, and unsafe JS numbers; saturating `satAddI64` prevents 64-bit aggregate wraparound |
| **Cross-client rounding divergence** | **7/7 languages** (JS/TS ESM, Java 21, ISO C11, ISO C++20, Go, Rust, Python 3) emit the exact same `1,180`-byte canonical JSON (`SHA-256 = 36976ede99d3ecf17838d110c9ed0aed3272f3e490ae04288c85c392d5fc3855`) |

---

## Quickstart Across All 7 Languages

### 1. TypeScript / JavaScript (ESM, Node 20+)

```bash
npm install kairos-demurrage
```

```ts
import {
  INT64_MAX,
  analyzeSybilSplit,
  applyBatchDemurrage,
  applyFlatSybilInvariantDemurrage,
  applyFlatSybilInvariantDemurrageBigInt,
  roundingGranularity,
  satAddI64,
} from "kairos-demurrage";

// Consolidated whale: 600,000 liquid + 400,000 escrowed at 50 bps (0.50%) -> 5,000 burned
const whale = applyFlatSybilInvariantDemurrage(600_000, 400_000, 50);
// => { newLiquid: 597000, newEscrowed: 398000, burnedLiquid: 3000, burnedEscrowed: 2000, burned: 5000 }

// 10-way Sybil split: 10 x (60,000 + 40,000) -> identically 5,000 burned (0.00% evasion)
const sybil = Array.from({ length: 10 }, () => ({ liquid: 60_000, escrowed: 40_000 }));
const split = applyBatchDemurrage(sybil, 50);
const check = analyzeSybilSplit(600_000, 400_000, sybil, 50);
console.log(split.totalBurned, check.zeroEvasion, roundingGranularity(50)); // 5000 true 200

// Overflow-free INT64_MAX & arbitrary-precision BigInt
const max50 = applyFlatSybilInvariantDemurrageBigInt(INT64_MAX, 0n, 50);
console.log(max50.burned); // 46116860184273879n
console.log(satAddI64(INT64_MAX, 1n)); // 9223372036854775807n
```

### 2. Java 21 (Zero External JARs)

```java
import java.math.BigInteger;
import org.kairos.demurrage.KairosDemurrage;

var whale = KairosDemurrage.applyFlatSybilInvariantDemurrage(600_000L, 400_000L, 50);
// whale.burned() == 5000L, whale.newLiquid() == 597000L, whale.newEscrowed() == 398000L

var max50 = KairosDemurrage.applyFlatSybilInvariantDemurrage(KairosDemurrage.INT64_MAX, 0L, 50);
// max50.burned() == 46_116_860_184_273_879L

var exactBig = KairosDemurrage.applyFlatSybilInvariantDemurrageBigInt(
    BigInteger.ONE.shiftLeft(128), BigInteger.ZERO, 50);
```

### 3. Go (`go 1.22+`, Zero External Modules)

```bash
go get github.com/daster79/kairos-demurrage/go@v1.0.0
```

```go
package main

import (
	"fmt"
	demurrage "github.com/daster79/kairos-demurrage/go"
)

func main() {
	whale, err := demurrage.ApplyFlatSybilInvariantDemurrage(600_000, 400_000, 50)
	if err != nil {
		panic(err)
	}
	max50, _ := demurrage.ApplyFlatSybilInvariantDemurrage(demurrage.Int64Max, 0, 50)
	fmt.Printf("whale=%d i64max=%d\n", whale.Burned, max50.Burned)
}
```

### 4. Rust (Zero External Crates)

```bash
rustc --test -D warnings rust/kairos_demurrage.rs -o /tmp/kairos_demurrage_test && /tmp/kairos_demurrage_test
```

```rust
let whale = apply_flat_sybil_invariant_demurrage(600_000, 400_000, 50)?;
assert_eq!(whale.burned, 5_000);

let max50 = apply_flat_sybil_invariant_demurrage(INT64_MAX, 0, 50)?;
assert_eq!(max50.burned, 46_116_860_184_273_879);
```

### 5. Python 3 (Stdlib Only)

```python
from kairos_demurrage import (
    INT64_MAX,
    AccountBalance,
    analyze_sybil_split,
    apply_flat_sybil_invariant_demurrage,
    apply_flat_sybil_invariant_demurrage_i64,
)

whale = apply_flat_sybil_invariant_demurrage(600_000, 400_000, 50)
assert whale.burned == 5_000

max50 = apply_flat_sybil_invariant_demurrage_i64(INT64_MAX, 0, 50)
assert max50.burned == 46_116_860_184_273_879

analysis = analyze_sybil_split(600_000, 400_000, [AccountBalance(60_000, 40_000)] * 10, 50)
assert analysis.zero_evasion and analysis.rounding_gap == 0
```

### 6. ISO C11 (`-std=c11 -Wall -Wextra -Werror -fsanitize=address,undefined`)

```bash
cc -std=c11 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined c11/kairos_demurrage.c -o /tmp/kairos_demurrage_c11
/tmp/kairos_demurrage_c11
```

### 7. ISO C++20 (`-std=c++20 -Wall -Wextra -Werror -fsanitize=address,undefined`)

```bash
c++ -std=c++20 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined cpp20/kairos_demurrage.cpp -o /tmp/kairos_demurrage_cpp20
/tmp/kairos_demurrage_cpp20
```

---

## Verification & Reproducible 7-Language Parity

Run the full clean-room verification harness (all 7 languages + MIT hygiene + ASan/UBSan + Go `-race` + `0`-byte `diff -u` parity + `39/39` exact vector validation + `npm pack --dry-run`, leaving zero build artifacts in the working tree):

```bash
bash scripts/verify_all.sh
# or:
make verify
```

Expected canonical conformance JSON digest across all 7 languages (`1,180` bytes):

```text
36976ede99d3ecf17838d110c9ed0aed3272f3e490ae04288c85c392d5fc3855
```

---

## Repository Layout

```text
kairos-demurrage/
├── package.json                                    # Root ESM + TypeScript npm package (`kairos-demurrage`)
├── src/
│   ├── index.mjs                                   # Zero-dependency JS ESM reference implementation
│   └── index.d.ts                                  # Strict TypeScript declarations
├── test/
│   ├── kairos_demurrage.test.mjs                   # Node.js built-in test runner suite
│   └── emit_conformance.mjs                        # Canonical JSON emitter (JS/TS)
├── java21/src/main/java/org/kairos/demurrage/
│   └── KairosDemurrage.java                        # Zero-JAR Java 21 implementation + self-tests + emitter
├── c11/kairos_demurrage.c                          # Portable ISO C11 implementation + self-tests + emitter
├── cpp20/kairos_demurrage.cpp                      # ISO C++20 implementation + self-tests + emitter
├── go/
│   ├── go.mod                                      # module github.com/daster79/kairos-demurrage/go (go 1.22)
│   ├── demurrage.go                                # Stdlib-only Go 64-bit & math/big implementation
│   ├── demurrage_test.go                           # Go -race test suite
│   └── cmd/emit/main.go                            # Canonical JSON emitter (Go)
├── rust/kairos_demurrage.rs                        # Zero-crate Rust i64 & u128 implementation + tests + emitter
├── python/
│   ├── kairos_demurrage.py                         # Stdlib-only Python 3 implementation + emitter
│   └── test_kairos_demurrage.py                    # Python unittest suite
├── vectors/demurrage_vectors.json                  # Canonical conformance vectors & expected output
├── scripts/verify_all.sh                           # 9-gate, 7-language reproducible verification harness
├── .github/workflows/
│   ├── ci.yml                                      # Linux CI (7-language parity + packed tarball tsc --strict)
│   └── publish-npm.yml                             # Automated provenance npm publish workflow
├── WHITEPAPER.md                                   # Formal specification, theorems & proofs
├── TESTS_AND_FINDINGS.md                           # Empirical verification & rounding analysis
├── SECURITY.md                                     # Threat model & security policy
├── CITATION.cff                                    # Machine-readable software citation
├── Makefile                                        # verify / test / clean targets
├── LICENSE                                         # MIT License
└── NOTICE                                          # Clean-room MIT dependency notice
```

---

## License

Licensed under the [MIT License](./LICENSE) (`SPDX-License-Identifier: MIT`). All 7 language implementations carry zero external runtime dependencies.
