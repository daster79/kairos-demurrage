# Kairos Demurrage: Formal Specification of Flat Sybil-Invariant Demurrage Over `(liquid + escrowed)` Balances

**Version:** `1.0.0` (`kairos-demurrage-v1`)  
**License:** MIT (`SPDX-License-Identifier: MIT`)  
**Date:** December 2026  

---

## Abstract

Demurrage—a periodic holding fee applied to idle ledger balances—encourages monetary velocity and deters passive rent-seeking in decentralized credit, compute, and mutual-credit networks. Yet naive demurrage mechanisms routinely fail against rational adversaries in three concrete ways: (1) **progressive or bracketed demurrage schedules** allow wealthy accounts ("whales") to split balances across $k$ Sybil identities and drop into lower fee brackets; (2) **liquid-only demurrage** allows holders to park funds inside escrow, staking, or pending-settlement contracts to avoid holding fees entirely; and (3) **naive 64-bit multiplication (`x * bps / 10000`) or IEEE-754 floating-point math** overflows signed 64-bit integers well below `INT64_MAX` or silently rounds away low-order units above $2^{53} - 1$, causing cross-client consensus splits.

This specification defines **`kairos-demurrage` v1.0.0**, a zero-dependency flat demurrage primitive applied symmetrically across both `liquid` and `escrowed` balances using exact quotient/remainder integer decomposition and saturating 64-bit / arbitrary-precision BigInt arithmetic. We prove two foundational theorems: (i) **Sybil & Escrow Neutrality with Tight Rounding Bounds**, establishing that arbitrary $k$-way splitting and liquid/escrow reshuffling of wealth $W$ satisfies $W r / 10{,}000 - 2k < \sum_{i=1}^k (b_{L,i} + b_{E,i}) \le W r / 10{,}000$, with identically `0` rounding error whenever balances are multiples of $10{,}000 / \gcd(r, 10{,}000)$; and (ii) **Complete 64-Bit Overflow Freedom**, proving every intermediate value in `(x / 10000) * r + ((x % 10000) * r) / 10000` stays strictly inside $[0, 2^{63} - 1]$ for all $0 \le x \le 2^{63} - 1$ and $0 \le r \le 10{,}000$ without 128-bit emulation or floating-point arithmetic. We validate the specification with a **7-language byte-for-byte conformance suite** across JavaScript/TypeScript (ESM), Java 21, ISO C11 (ASan/UBSan), ISO C++20 (ASan/UBSan), Go (`-race`), Rust (`-D warnings`), and Python 3 achieving `0`-byte `diff -u` parity across `39/39` exact fields (`SHA-256 = 36976ede99d3ecf17838d110c9ed0aed3272f3e490ae04288c85c392d5fc3855`, `1,180` bytes).

---

## 1. Threat Model & Adversarial Failure Modes

Consider an economically rational adversary controlling total ledger wealth $W = L + E \in \mathbb{Z}_{\ge 0}$ denominated in smallest indivisible units (e.g., cents or micro-credits). In an open permissionless or semi-permissioned network, creating additional accounts has negligible marginal cost relative to large balance holdings. We analyze three primary attack vectors:

### 1.1 Whale Account Splitting (Sybil Tax Arbitrage)

Suppose a protocol implements progressive demurrage where balances up to threshold $\theta$ pay rate $r_1$ and excess balances pay $r_2 > r_1$. A whale holding $W \gg \theta$ spawns $k = \lceil W / \theta \rceil$ Sybil accounts, each holding $\le \theta$, reducing its effective marginal rate from $r_2$ down to $r_1$. Even a modest spread (e.g., $r_1 = 0\text{ bps}, r_2 = 50\text{ bps}$) yields up to **100% fee evasion** at near-zero Sybil creation cost.

### 1.2 Escrow Parking (Balance-Bucket Arbitrage)

Suppose a protocol applies demurrage only to `liquid` balances while exempting funds held in `escrowed` settlement buckets. A rational holder cycles funds through self-addressed or collusive long-lived escrow contracts (setting $L' = 0, E' = W$), achieving **100% demurrage evasion** while keeping capital constructively controlled and polluting the escrow state table.

### 1.3 Integer Overflow, Signed-Overflow UB & IEEE-754 Precision Drift

1. **64-Bit Intermediate Overflow**: Computing `(x * bps) / 10000` directly in signed 64-bit arithmetic overflows `INT64_MAX = 9,223,372,036,854,775,807` whenever $x > \lfloor (2^{63} - 1) / \text{bps} \rfloor$:
   - At `50 bps`, naive multiplication overflows for any $x > 184{,}467{,}440{,}737{,}095{,}516$ ($\approx 2\%$ of `INT64_MAX`).
   - At `9,999 bps`, naive multiplication overflows for any $x > 922{,}429{,}446{,}630{,}140$ ($\approx 0.01\%$ of `INT64_MAX`).
   In C and C++, signed overflow is undefined behavior (UB), permitting silent wraparound to negative burns (effectively **minting coins** via `x - burn`!) or aggressive compiler misoptimization. In Java, Go, and Rust (release mode), signed two's-complement wraparound likewise yields negative burns or corrupted ledger totals.
2. **Combined Burn Overflow (`burnLiq + burnEsc`)**: Even when each individual burn fits in signed 64-bit integers, if both `liquid` and `escrowed` approach `INT64_MAX` and $\text{bps} \ge 5{,}001$, their sum `burnLiq + burnEsc` exceeds `INT64_MAX` (for example, at `5,001 bps`, `4,612,608,355,631,073,381 * 2 = 9,225,216,711,262,146,762 > INT64_MAX`).
3. **JavaScript `Number` Precision Loss**: IEEE-754 binary64 numbers lose integer exactness above `Number.MAX_SAFE_INTEGER = 2^{53} - 1 = 9,007,199,254,740,991`. Computing `Math.floor((x * bps) / 10000)` in JS silently rounds `x * bps` whenever $x \cdot \text{bps} > 2^{53} - 1$ (at `50 bps`, precision loss begins at $x > 1.80 \times 10^{14}$, well inside `Number.MAX_SAFE_INTEGER`!).
4. **Silent Clamping of Corrupted Inputs**: Accepting negative balances, out-of-range basis points (`< 0` or `> 10000`), `NaN`, `Infinity`, floats, or Python `bool` values masks upstream ledger corruption instead of failing fast.

---

## 2. Formal Specification

Let $\mathcal{B} = 10{,}000$ denote `BPS_DENOMINATOR` (`1 bps = 0.01%`), $M_{64} = 2^{63} - 1 = 9{,}223{,}372{,}036{,}854{,}775{,}807$ denote `INT64_MAX`, and $m_{64} = -2^{63} = -9{,}223{,}372{,}036{,}854{,}775{,}808$ denote `INT64_MIN`.

### 2.1 Strict Input Validation Contract

Every conforming implementation MUST reject (by throwing an exception or returning an explicit error status) any invocation violating:

1. $L \in \mathbb{Z}_{\ge 0}$ and $E \in \mathbb{Z}_{\ge 0}$ (and for fixed-width 64-bit APIs, $L, E \le M_{64}$; for JS `Number` APIs, `Number.isSafeInteger(v)`).
2. $r \in \mathbb{Z} \cap [0, \mathcal{B}]$ (`0 <= demurrageBps <= 10000`).
3. In dynamic languages: reject `NaN`, `±Infinity`, non-integer floats, strings, `null`/`undefined`/`None`, and (in Python) `bool` instances (`isinstance(x, bool)`).
4. In Sybil split analysis (`analyzeSybilSplit`): reject if $\sum_{i=1}^k (L_i + E_i) \ne L + E$.

### 2.2 Core Primitives

**Definition 1 (Overflow-Free Basis-Point Scaling `mulDivBps`).** For integer $x \ge 0$ and rate $r \in [0, \mathcal{B}]$:

$$
\operatorname{mulDivBps}(x, r) =
\begin{cases}
0 & \text{if } x = 0 \lor r = 0 \\
x & \text{if } r = \mathcal{B} \\
\left\lfloor \dfrac{x}{\mathcal{B}} \right\rfloor \cdot r + \left\lfloor \dfrac{(x \bmod \mathcal{B}) \cdot r}{\mathcal{B}} \right\rfloor & \text{if } 1 \le r \le \mathcal{B} - 1
\end{cases}
$$

**Definition 2 (Signed 64-Bit Saturating Addition `satAddI64`).** For $a, b \in [m_{64}, M_{64}]$:

$$
\operatorname{satAddI64}(a, b) = \min\!\big(M_{64},\; \max(m_{64},\; a + b)\big)
$$

implemented without triggering signed overflow:

$$
\operatorname{satAddI64}(a, b) =
\begin{cases}
M_{64} & \text{if } b > 0 \land a > M_{64} - b \\
m_{64} & \text{if } b < 0 \land a < m_{64} - b \\
a + b & \text{otherwise}
\end{cases}
$$

**Definition 3 (Flat Sybil-Invariant Demurrage).** For valid balances $(L, E)$ and rate $r \in [0, \mathcal{B}]$:

$$
b_L = \operatorname{mulDivBps}(L, r), \qquad b_E = \operatorname{mulDivBps}(E, r)
$$

$$
L' = L - b_L, \qquad E' = E - b_E
$$

with combined burn:
- **64-bit integer engines** (C11, C++20, Java `long`, Go `int64`, Rust `i64`, Python `*_i64`): $b_{\text{tot}} = \operatorname{satAddI64}(b_L, b_E)$.
- **Arbitrary-precision engines** (JS/TS `BigInt`, Java `BigInteger`, Go `*big.Int`, Rust `u128`, Python `int`): $b_{\text{tot}} = b_L + b_E$.
- **JS safe-integer `Number` API**: computes exact $b_L + b_E$ and throws `RangeError` if $b_L + b_E > 2^{53} - 1$ rather than silently losing precision.

Note that per-bucket conservation holds unconditionally for every single account in every engine:

$$
L' + b_L = L, \qquad E' + b_E = E, \qquad 0 \le b_L \le L, \qquad 0 \le b_E \le E
$$

**Definition 4 (Zero-Rounding Granularity `roundingGranularity`).** For $r \in [0, \mathcal{B}]$:

$$
m(r) =
\begin{cases}
1 & \text{if } r = 0 \\
\dfrac{\mathcal{B}}{\gcd(r, \mathcal{B})} & \text{if } 1 \le r \le \mathcal{B}
\end{cases}
$$

---

## 3. Formal Theorems & Proofs

### 3.1 Theorem 1 — Quotient/Remainder Exactness & 64-Bit Overflow Freedom

**Theorem 1.** *For every integer $x \ge 0$ and every $r \in [0, 10{,}000]$:*
1. *(Exactness)* $\operatorname{mulDivBps}(x, r) = \left\lfloor \dfrac{x \cdot r}{10{,}000} \right\rfloor$ *identically.*
2. *(64-Bit Overflow Freedom)* *If $0 \le x \le 2^{63} - 1$, then every intermediate arithmetic operand and result in $\operatorname{mulDivBps}(x, r)$ lies strictly in $[0, 2^{63} - 1]$, incurring zero signed overflow and zero undefined behavior.*
3. *(JS Safe-Integer Exactness)* *If $0 \le x \le 2^{53} - 1$, then every intermediate value in $\operatorname{mulDivBps}(x, r)$ lies strictly in $[0, 2^{53} - 1]$ and is represented exactly in IEEE-754 binary64.*

**Proof.**

*Part 1 (Exactness):* For $x = 0$ or $r = 0$, both sides equal $0$. For $r = 10{,}000$, both sides equal $x$. For $x \ge 1$ and $1 \le r \le 9{,}999$, apply Euclidean division of $x$ by $\mathcal{B} = 10{,}000$ to write $x = \mathcal{B} q + \rho$ with $q = \lfloor x / \mathcal{B} \rfloor \in \mathbb{Z}_{\ge 0}$ and $\rho = x \bmod \mathcal{B} \in \{0, 1, \dots, \mathcal{B} - 1\}$. Then:

$$
\frac{x \cdot r}{\mathcal{B}} = \frac{(\mathcal{B} q + \rho) r}{\mathcal{B}} = q \cdot r + \frac{\rho \cdot r}{\mathcal{B}}
$$

Because $q \cdot r \in \mathbb{Z}$, the integer translation identity of the floor function ($\lfloor n + y \rfloor = n + \lfloor y \rfloor$ for all $n \in \mathbb{Z}, y \in \mathbb{R}$) yields:

$$
\left\lfloor \frac{x \cdot r}{\mathcal{B}} \right\rfloor = q \cdot r + \left\lfloor \frac{\rho \cdot r}{\mathcal{B}} \right\rfloor = \operatorname{mulDivBps}(x, r).
$$

*Part 2 (64-Bit Bounds):* Assume $0 \le x \le M_{64} = 2^{63} - 1 = 9{,}223{,}372{,}036{,}854{,}775{,}807$ and $1 \le r \le 9{,}999$.
- Quotient bound: $0 \le q = \lfloor x / 10{,}000 \rfloor \le \lfloor M_{64} / 10{,}000 \rfloor = 922{,}337{,}203{,}685{,}477$.
- First product:
  $$0 \le q \cdot r \le 922{,}337{,}203{,}685{,}477 \times 9{,}999 = 9{,}222{,}449{,}699{,}651{,}084{,}523 < 9{,}223{,}372{,}036{,}854{,}775{,}807 = M_{64}.$$
- Remainder product: since $0 \le \rho \le 9{,}999$ and $1 \le r \le 9{,}999$,
  $$0 \le \rho \cdot r \le 9{,}999^2 = 99{,}980{,}001 < 10^8 < 2^{31} - 1 < M_{64},$$
  and $\lfloor (\rho \cdot r) / 10{,}000 \rfloor \le 9{,}998$.
- Final sum: by Part 1,
  $$0 \le q \cdot r + \left\lfloor \frac{\rho \cdot r}{10{,}000} \right\rfloor = \left\lfloor \frac{x \cdot r}{10{,}000} \right\rfloor \le x \le M_{64}.$$

Hence every single division, modulo, multiplication, and addition remains non-negative and $\le M_{64}$.

*Part 3 (IEEE-754 Safe-Integer Bounds):* Assume $0 \le x \le M_{53} = 2^{53} - 1 = 9{,}007{,}199{,}254{,}740{,}991$ and $1 \le r \le 9{,}999$. Then $q \le 900{,}719{,}925{,}474$, so $q \cdot r \le 900{,}719{,}925{,}474 \times 9{,}999 = 9{,}006{,}298{,}534{,}814{,}526 < M_{53}$, $\rho \cdot r \le 99{,}980{,}001 \ll M_{53}$, and the sum $\le x \le M_{53}$. Every intermediate integer is represented exactly with zero mantissa rounding. $\blacksquare$

---

### 3.2 Theorem 2 — Sybil & Escrow Neutrality and Tight Rounding-Error Bounds

**Theorem 2.** *Let an adversary allocate total integer wealth $W \in \mathbb{Z}_{\ge 0}$ arbitrarily across $k \ge 1$ accounts $(L_1, E_1), \dots, (L_k, E_k) \in \mathbb{Z}_{\ge 0}^2$ satisfying $\sum_{i=1}^k (L_i + E_i) = W$, under any flat demurrage rate $r \in [0, 10{,}000]$. Let $B_{\text{split}} = \sum_{i=1}^k \left( \operatorname{mulDivBps}(L_i, r) + \operatorname{mulDivBps}(E_i, r) \right)$ and $g = \gcd(r, 10{,}000)$. Then:*

1. *(Universal Sybil & Escrow Neutrality Bound)*
   $$
   \frac{W \cdot r}{10{,}000} - 2k \;<\; B_{\text{split}} \;\le\; \frac{W \cdot r}{10{,}000}
   $$
2. *(Sharp Integer Gap Bound against $\lfloor W r / 10{,}000 \rfloor$)* For $r \ge 1$:
   $$
   0 \;\le\; \left\lfloor \frac{W \cdot r}{10{,}000} \right\rfloor - B_{\text{split}} \;\le\; \left\lfloor 2k \left(1 - \frac{g}{10{,}000}\right) \right\rfloor \;\le\; 2k - 1
   $$
   *(and $0$ identically when $r = 0$).*
3. *(Exact Zero-Rounding-Error Corollary)* *If every $L_i$ and $E_i$ is an integer multiple of $m(r) = 10{,}000 / \gcd(r, 10{,}000)$, then rounding error is identically `0` regardless of $k$ and regardless of how wealth is divided between liquid and escrowed buckets:*
   $$
   B_{\text{split}} = \frac{W \cdot r}{10{,}000} = \operatorname{mulDivBps}(W, r).
   $$

**Proof.**

*Part 1:* By Theorem 1, $b_{L,i} = \lfloor L_i r / \mathcal{B} \rfloor$ and $b_{E,i} = \lfloor E_i r / \mathcal{B} \rfloor$. For every real number $u$, $u - 1 < \lfloor u \rfloor \le u$. Applying this to all $2k$ terms $u \in \{L_1 r / \mathcal{B}, E_1 r / \mathcal{B}, \dots, L_k r / \mathcal{B}, E_k r / \mathcal{B}\}$ and summing over $i = 1, \dots, k$:

$$
\sum_{i=1}^k \left( \frac{L_i r}{\mathcal{B}} - 1 + \frac{E_i r}{\mathcal{B}} - 1 \right) \;<\; \sum_{i=1}^k (b_{L,i} + b_{E,i}) \;\le\; \sum_{i=1}^k \left( \frac{L_i r}{\mathcal{B}} + \frac{E_i r}{\mathcal{B}} \right)
$$

Using $\sum_{i=1}^k (L_i + E_i) = W$ immediately yields:

$$
\frac{W \cdot r}{10{,}000} - 2k \;<\; B_{\text{split}} \;\le\; \frac{W \cdot r}{10{,}000}.
$$

*Part 2:* For $r = 0$, $B_{\text{split}} = \lfloor W r / \mathcal{B} \rfloor = 0$. For $1 \le r \le \mathcal{B}$, let $g = \gcd(r, \mathcal{B}) \ge 1$. For any integer $x \ge 0$, $g \mid x r$ and $g \mid \mathcal{B}$, so $(x r \bmod \mathcal{B})$ is a multiple of $g$ in $\{0, g, 2g, \dots, \mathcal{B} - g\}$. Consequently the fractional truncation of each term satisfies:

$$
0 \;\le\; \frac{x r}{\mathcal{B}} - \left\lfloor \frac{x r}{\mathcal{B}} \right\rfloor = \frac{x r \bmod \mathcal{B}}{\mathcal{B}} \;\le\; \frac{\mathcal{B} - g}{\mathcal{B}} = 1 - \frac{g}{10{,}000}.
$$

Summing over all $2k$ bucket terms:

$$
0 \;\le\; \frac{W \cdot r}{10{,}000} - B_{\text{split}} \;\le\; 2k \left(1 - \frac{g}{10{,}000}\right).
$$

Because $B_{\text{split}} \in \mathbb{Z}$ and $B_{\text{split}} \le W r / 10{,}000$, we have $B_{\text{split}} \le \lfloor W r / 10{,}000 \rfloor$. Furthermore, since $\lfloor W r / 10{,}000 \rfloor - B_{\text{split}}$ is a non-negative integer bounded above by $W r / 10{,}000 - B_{\text{split}} \le 2k(1 - g / 10{,}000)$, taking the floor of the upper bound gives:

$$
0 \;\le\; \left\lfloor \frac{W \cdot r}{10{,}000} \right\rfloor - B_{\text{split}} \;\le\; \left\lfloor 2k \left(1 - \frac{g}{10{,}000}\right) \right\rfloor.
$$

Finally, since $g \ge 1$ and $k \ge 1$, $2k(1 - g/10{,}000) < 2k$, so its floor is always $\le 2k - 1$.

*Tightness Witness:* Take $r = 50$ ($g = 50$, $m(50) = 200$), $k = 10$, and $L_i = E_i = 199$ for all $i$. Then $W = 3{,}980$, $\lfloor W r / 10{,}000 \rfloor = \lfloor 19.9 \rfloor = 19$, while every bucket burns $\lfloor 199 \cdot 50 / 10{,}000 \rfloor = 0$, giving $B_{\text{split}} = 0$ and gap $19 = \lfloor 20(1 - 50/10{,}000) \rfloor = 2k - 1$.

*Part 3 (Zero-Rounding Corollary):* Suppose $m(r) = \mathcal{B} / g$ divides $L_i$ and $E_i$ for every $i$. Write $L_i = c_i (\mathcal{B} / g)$ and $r = d g$ with $c_i, d \in \mathbb{Z}_{\ge 0}$. Then:

$$
\frac{L_i r}{\mathcal{B}} = \frac{c_i (\mathcal{B} / g) (d g)}{\mathcal{B}} = c_i d \in \mathbb{Z},
$$

so the fractional part is identically $0$ (and identically for $E_i$). Summing over all $2k$ buckets gives $B_{\text{split}} = \sum_{i=1}^k (L_i + E_i) r / \mathcal{B} = W r / 10{,}000$ with **zero** rounding drift. $\blacksquare$

### 3.3 Economic Consequence

Under `kairos-demurrage`, splitting a whale balance of `1,000,000` cents (`600,000` liquid + `400,000` escrowed) at `50 bps` (`m(50) = 200`) into 10 Sybil accounts (`60,000` liquid + `40,000` escrowed each) or parking 100% into escrow (`0` liquid + `1,000,000` escrowed) burns identically **`5,000` cents** (`0.00%` evasion). Even if an adversary deliberately constructs $k$ odd micro-accounts to exploit integer floor truncation, the maximum possible saving is strictly $< 2$ base units (cents) per Sybil account per epoch—independent of total wealth $W$—which is dominated by any trivial account-creation cost, minimum balance, or anti-dust policy.

---

## 4. Empirical 7-Language Verification Summary

All 7 zero-dependency reference implementations are verified automatically by `bash scripts/verify_all.sh` (locally on macOS and on Linux `ubuntu-latest` in [`.github/workflows/ci.yml`](./.github/workflows/ci.yml)):

| Language | Implementation File | Compiler / Runtime Verification Flags | Sanitizers / Safety | Canonical JSON Parity |
| --- | --- | --- | --- | --- |
| **JavaScript / TypeScript (ESM)** | `src/index.mjs`, `src/index.d.ts` | `node --test test/*.test.mjs` + `npm pack` + `tsc --strict --noEmit` (CI) | Safe-int + BigInt strict validation | `0`-byte `diff -u` (reference) |
| **Java 21** | `java21/src/main/java/org/kairos/demurrage/KairosDemurrage.java` | `javac --release 21 -Xlint:all -Werror` | `long` + `BigInteger`, zero external JARs | `0`-byte `diff -u` (`PASS`) |
| **ISO C11** | `c11/kairos_demurrage.c` | `cc -std=c11 -O2 -Wall -Wextra -Werror` | `-fsanitize=address,undefined` (`0` issues) | `0`-byte `diff -u` (`PASS`) |
| **ISO C++20** | `cpp20/kairos_demurrage.cpp` | `c++ -std=c++20 -O2 -Wall -Wextra -Werror` | `-fsanitize=address,undefined` (`0` issues) | `0`-byte `diff -u` (`PASS`) |
| **Go** | `go/demurrage.go`, `go/cmd/emit/main.go` | `go vet ./...` + `go test -v -race -count=1 ./...` | Race detector (`-race`) + `math/big` | `0`-byte `diff -u` (`PASS`) |
| **Rust** | `rust/kairos_demurrage.rs` | `rustc --test -D warnings` + `rustc -O -D warnings` | Zero crates, `i64` + `u128`, `0` warnings | `0`-byte `diff -u` (`PASS`) |
| **Python 3** | `python/kairos_demurrage.py` | `python3 -m unittest discover -s python -p 'test_*.py' -v` | Strict `int` (rejects `bool`/float), stdlib only | `0`-byte `diff -u` (`PASS`) |

- **Canonical Conformance Vector Fields Verified:** **`39 / 39`** exact arbitrary-precision matches against [`vectors/demurrage_vectors.json`](./vectors/demurrage_vectors.json).
- **Canonical Conformance JSON Length:** **`1,180` bytes**.
- **Canonical Conformance JSON SHA-256:**
  ```text
  36976ede99d3ecf17838d110c9ed0aed3272f3e490ae04288c85c392d5fc3855
  ```

---

## 5. Honest Scope & Deployment Guidance

1. **Dust-Splitting Economics**: Theorem 2 proves floor-truncation gain is strictly $< 2$ base units per Sybil account per epoch. Protocols operating with near-zero account creation fees should pair flat demurrage with either a minimum balance quantum ($m(r)$), a nominal account deposit, or rounding-up (`ceil`) for dust balances if sub-cent truncation across millions of micro-accounts is within their threat model.
2. **64-Bit Total Saturation vs. Unbounded Ledgers**: Single-bucket burns `burnLiq` and `burnEsc` are always exact up to `INT64_MAX`. When *both* `liquid` and `escrowed` exceed `INT64_MAX / 2` simultaneously at rates $\ge 5{,}001\text{ bps}$, 64-bit fixed-width APIs saturate the *combined* `burned` field via `satAddI64` while keeping `burnedLiquid`, `burnedEscrowed`, `newLiquid`, and `newEscrowed` exact. Ledgers whose aggregate supply can exceed `INT64_MAX` should use the provided arbitrary-precision `BigInt` / `BigInteger` / `*big.Int` / `u128` / Python `int` entry points.
3. **Host Ledger Responsibilities**: `kairos-demurrage` is a pure deterministic arithmetic kernel; host ledgers remain responsible for epoch scheduling, atomic persistence, and consensus state replication.

---

## 6. Citation

See [`CITATION.cff`](./CITATION.cff) for machine-readable citation metadata.

```bibtex
@software{kairos_demurrage_2026,
  title   = {kairos-demurrage: Flat Sybil-Invariant Demurrage Over (Liquid + Escrowed) Balances with 7-Language Exact Conformance},
  author  = {{Kairos Rails Contributors}},
  year    = {2026},
  version = {1.0.0},
  license = {MIT},
  url     = {https://github.com/daster79/kairos-demurrage}
}
```
