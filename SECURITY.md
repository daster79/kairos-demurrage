# Security Policy

## Supported Versions

| Release Line | Status | Security Fixes |
| --- | --- | --- |
| `1.x` (`kairos-demurrage` v1.0.0) | Active | Supported |

## Threat Model & In-Scope Security Properties

`kairos-demurrage` provides deterministic, zero-dependency flat demurrage arithmetic across 7 programming languages. Any bypass of the following invariants is treated as a high- or critical-severity vulnerability:

1. **Sybil Split & Escrow Neutrality**: Splitting wealth $W = L + E$ across $k$ accounts or moving balances between `liquid` and `escrowed` must never yield systematic evasion beyond the proven floor-truncation bound $0 \le \lfloor W \cdot r / 10{,}000 \rfloor - \sum_{i=1}^k (b_{L,i} + b_{E,i}) \le \lfloor 2k(1 - \gcd(r, 10{,}000)/10{,}000) \rfloor < 2k$, with identically `0` rounding drift on multiples of `10,000 / gcd(r, 10,000)`.
2. **Overflow-Free 64-Bit Arithmetic (`INT64_MAX`)**: Quotient/remainder decomposition `(x / 10000) * bps + ((x % 10000) * bps) / 10000` must never overflow signed 64-bit integers or trigger signed-overflow UB for any $0 \le x \le 2^{63} - 1$ and $0 \le \text{bps} \le 10{,}000$.
3. **Saturating 64-Bit Aggregation (`satAddI64`)**: Combining `burnedLiquid + burnedEscrowed` or multi-account totals in 64-bit engines must saturate cleanly at `INT64_MAX` (and `INT64_MIN` for negative operands) without wraparound; JS `Number` helpers must throw `RangeError` rather than silently losing IEEE-754 precision above `Number.MAX_SAFE_INTEGER`.
4. **Strict Input Validation**: Every implementation must strictly reject negative balances, `bps < 0`, `bps > 10,000`, wealth-conservation mismatches in split analysis, and (in JS/Python) non-integer, boolean, `NaN`, `Infinity`, or unsafe numeric values.
5. **7-Language Cross-Runtime Parity**: JavaScript/TypeScript ESM, Java 21, ISO C11, ISO C++20, Go, Rust, and Python 3 must emit byte-for-byte identical canonical conformance JSON (`diff -u` == `0` bytes).

## Integration Boundaries (Out of Scope)

Host ledgers and protocols embedding `kairos-demurrage` remain responsible for:
- Atomic persistence of post-demurrage balances and burn accounting across crashes or consensus nodes.
- Epoch scheduling, clock synchronization, and replay protection so demurrage is applied exactly once per epoch.
- Anti-dust minimum account balance / account-creation fee policies if the host protocol wishes to neutralize even sub-unit integer truncation across thousands of micro-accounts.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for suspected security vulnerabilities.

1. Prepare a minimal reproduction (input balance tuple, basis-point rate, or cross-language divergence diff) showing expected vs. actual results.
2. Report privately via the repository's GitHub Security Advisories channel (`https://github.com/daster79/kairos-demurrage/security/advisories`).
3. Maintainers aim to acknowledge reports within **72 hours**, confirm impact within **7 days**, and publish a coordinated patch with regression tests across all 7 languages.
