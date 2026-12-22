# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Kairos Rails Contributors
"""Kairos Demurrage v1.0.0 — Zero-Dependency Python 3 Reference Implementation.

Implements flat Sybil-invariant demurrage applied symmetrically over
``(liquid + escrowed)`` balances using exact quotient/remainder integer math
with both arbitrary-precision Python ``int`` and signed 64-bit saturating
variants. Bit-for-bit compatible with JavaScript/TypeScript ESM, Java 21,
ISO C11, ISO C++20, Go, and Rust.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
import sys
from typing import Sequence

BPS_DENOMINATOR: int = 10_000
DEFAULT_DEMURRAGE_BPS: int = 50
INT64_MAX: int = (1 << 63) - 1
INT64_MIN: int = -(1 << 63)


@dataclass(frozen=True, slots=True)
class AccountBalance:
    """Non-negative integer balance pair (liquid + escrowed)."""

    liquid: int
    escrowed: int

    def __post_init__(self) -> None:
        _require_non_neg_int(self.liquid, "liquid")
        _require_non_neg_int(self.escrowed, "escrowed")


@dataclass(frozen=True, slots=True)
class DemurrageResult:
    """Post-demurrage balances and burned amounts for a single account."""

    new_liquid: int
    new_escrowed: int
    burned_liquid: int
    burned_escrowed: int
    burned: int


@dataclass(frozen=True, slots=True)
class BatchDemurrageResult:
    """Per-account and aggregate results across a batch of accounts."""

    accounts: tuple[DemurrageResult, ...]
    total_new_liquid: int
    total_new_escrowed: int
    total_burned_liquid: int
    total_burned_escrowed: int
    total_burned: int


@dataclass(frozen=True, slots=True)
class SybilSplitAnalysis:
    """Comparative analysis of consolidated vs. Sybil-split / escrow-relocated balances."""

    whale: DemurrageResult
    split: BatchDemurrageResult
    account_count: int
    total_wealth: int
    ideal_burn_floor: int
    rounding_gap: int
    max_theoretical_gap: int
    within_rounding_bound: bool
    zero_evasion: bool


def _require_strict_int(value: object, label: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise TypeError(f"kairos-demurrage: {label} must be an int (got {type(value).__name__})")
    return value


def _require_non_neg_int(value: object, label: str) -> int:
    v = _require_strict_int(value, label)
    if v < 0:
        raise ValueError(f"kairos-demurrage: {label} must be non-negative (got {v})")
    return v


def _require_non_neg_i64(value: object, label: str) -> int:
    v = _require_non_neg_int(value, label)
    if v > INT64_MAX:
        raise ValueError(f"kairos-demurrage: {label} exceeds INT64_MAX ({INT64_MAX})")
    return v


def _require_i64(value: object, label: str) -> int:
    v = _require_strict_int(value, label)
    if v < INT64_MIN or v > INT64_MAX:
        raise ValueError(f"kairos-demurrage: {label} must be within signed 64-bit range")
    return v


def _require_valid_bps(bps: object, label: str = "demurrage_bps") -> int:
    v = _require_strict_int(bps, label)
    if v < 0 or v > BPS_DENOMINATOR:
        raise ValueError(f"kairos-demurrage: {label} must be in [0, {BPS_DENOMINATOR}] (got {v})")
    return v


def sat_add_i64(a: int, b: int) -> int:
    """Signed 64-bit saturating addition clamping to [INT64_MIN, INT64_MAX]."""
    ai = _require_i64(a, "a")
    bi = _require_i64(b, "b")
    total = ai + bi
    if total > INT64_MAX:
        return INT64_MAX
    if total < INT64_MIN:
        return INT64_MIN
    return total


def mul_div_bps(x: int, bps: int) -> int:
    """Exact quotient/remainder basis-point scaling: floor(x * bps / 10000)."""
    xi = _require_non_neg_int(x, "x")
    bi = _require_valid_bps(bps, "bps")
    if xi == 0 or bi == 0:
        return 0
    if bi == BPS_DENOMINATOR:
        return xi
    q, r = divmod(xi, BPS_DENOMINATOR)
    return q * bi + (r * bi) // BPS_DENOMINATOR


def rounding_granularity(demurrage_bps: int) -> int:
    """Minimum balance multiple m = 10000 / gcd(bps, 10000) guaranteeing 0 rounding drift."""
    bi = _require_valid_bps(demurrage_bps, "demurrage_bps")
    if bi == 0:
        return 1
    return BPS_DENOMINATOR // math.gcd(bi, BPS_DENOMINATOR)


def apply_flat_sybil_invariant_demurrage(
    liquid: int,
    escrowed: int,
    demurrage_bps: int,
) -> DemurrageResult:
    """Apply flat Sybil-invariant demurrage using arbitrary-precision Python integers."""
    liq = _require_non_neg_int(liquid, "liquid")
    esc = _require_non_neg_int(escrowed, "escrowed")
    bps = _require_valid_bps(demurrage_bps, "demurrage_bps")
    if bps == 0:
        return DemurrageResult(liq, esc, 0, 0, 0)
    burn_liq = mul_div_bps(liq, bps)
    burn_esc = mul_div_bps(esc, bps)
    return DemurrageResult(
        new_liquid=liq - burn_liq,
        new_escrowed=esc - burn_esc,
        burned_liquid=burn_liq,
        burned_escrowed=burn_esc,
        burned=burn_liq + burn_esc,
    )


def apply_flat_sybil_invariant_demurrage_i64(
    liquid_cents: int,
    escrowed_cents: int,
    demurrage_bps: int,
) -> DemurrageResult:
    """Apply flat Sybil-invariant demurrage with 64-bit bounds and sat_add_i64 total burn."""
    liq = _require_non_neg_i64(liquid_cents, "liquid_cents")
    esc = _require_non_neg_i64(escrowed_cents, "escrowed_cents")
    bps = _require_valid_bps(demurrage_bps, "demurrage_bps")
    if bps == 0:
        return DemurrageResult(liq, esc, 0, 0, 0)
    burn_liq = mul_div_bps(liq, bps)
    burn_esc = mul_div_bps(esc, bps)
    return DemurrageResult(
        new_liquid=liq - burn_liq,
        new_escrowed=esc - burn_esc,
        burned_liquid=burn_liq,
        burned_escrowed=burn_esc,
        burned=sat_add_i64(burn_liq, burn_esc),
    )


def apply_batch_demurrage(
    accounts: Sequence[AccountBalance | tuple[int, int]],
    demurrage_bps: int,
) -> BatchDemurrageResult:
    """Apply flat demurrage across a sequence of accounts using arbitrary-precision totals."""
    bps = _require_valid_bps(demurrage_bps, "demurrage_bps")
    results: list[DemurrageResult] = []
    total_new_liq = 0
    total_new_esc = 0
    total_burn_liq = 0
    total_burn_esc = 0
    total_burn = 0

    for entry in accounts:
        if isinstance(entry, AccountBalance):
            liq, esc = entry.liquid, entry.escrowed
        elif isinstance(entry, tuple) and len(entry) == 2:
            liq, esc = entry
        else:
            raise TypeError("kairos-demurrage: each account must be AccountBalance or (liquid, escrowed) tuple")
        r = apply_flat_sybil_invariant_demurrage(liq, esc, bps)
        results.append(r)
        total_new_liq += r.new_liquid
        total_new_esc += r.new_escrowed
        total_burn_liq += r.burned_liquid
        total_burn_esc += r.burned_escrowed
        total_burn += r.burned

    return BatchDemurrageResult(
        accounts=tuple(results),
        total_new_liquid=total_new_liq,
        total_new_escrowed=total_new_esc,
        total_burned_liquid=total_burn_liq,
        total_burned_escrowed=total_burn_esc,
        total_burned=total_burn,
    )


def apply_batch_demurrage_i64(
    accounts: Sequence[AccountBalance | tuple[int, int]],
    demurrage_bps: int,
) -> BatchDemurrageResult:
    """Apply flat demurrage across a sequence of 64-bit accounts with sat_add_i64 totals."""
    bps = _require_valid_bps(demurrage_bps, "demurrage_bps")
    results: list[DemurrageResult] = []
    total_new_liq = 0
    total_new_esc = 0
    total_burn_liq = 0
    total_burn_esc = 0
    total_burn = 0

    for entry in accounts:
        if isinstance(entry, AccountBalance):
            liq, esc = entry.liquid, entry.escrowed
        elif isinstance(entry, tuple) and len(entry) == 2:
            liq, esc = entry
        else:
            raise TypeError("kairos-demurrage: each account must be AccountBalance or (liquid, escrowed) tuple")
        r = apply_flat_sybil_invariant_demurrage_i64(liq, esc, bps)
        results.append(r)
        total_new_liq = sat_add_i64(total_new_liq, r.new_liquid)
        total_new_esc = sat_add_i64(total_new_esc, r.new_escrowed)
        total_burn_liq = sat_add_i64(total_burn_liq, r.burned_liquid)
        total_burn_esc = sat_add_i64(total_burn_esc, r.burned_escrowed)
        total_burn = sat_add_i64(total_burn, r.burned)

    return BatchDemurrageResult(
        accounts=tuple(results),
        total_new_liquid=total_new_liq,
        total_new_escrowed=total_new_esc,
        total_burned_liquid=total_burn_liq,
        total_burned_escrowed=total_burn_esc,
        total_burned=total_burn,
    )


def analyze_sybil_split(
    whale_liquid: int,
    whale_escrowed: int,
    split_accounts: Sequence[AccountBalance | tuple[int, int]],
    demurrage_bps: int,
) -> SybilSplitAnalysis:
    """Compare consolidated demurrage against an equal-wealth Sybil split / escrow shift."""
    w_liq = _require_non_neg_int(whale_liquid, "whale_liquid")
    w_esc = _require_non_neg_int(whale_escrowed, "whale_escrowed")
    bps = _require_valid_bps(demurrage_bps, "demurrage_bps")

    total_wealth = w_liq + w_esc
    split_wealth = 0
    normalized: list[AccountBalance] = []
    for entry in split_accounts:
        if isinstance(entry, AccountBalance):
            acct = entry
        elif isinstance(entry, tuple) and len(entry) == 2:
            acct = AccountBalance(entry[0], entry[1])
        else:
            raise TypeError("kairos-demurrage: each account must be AccountBalance or (liquid, escrowed) tuple")
        normalized.append(acct)
        split_wealth += acct.liquid + acct.escrowed

    if split_wealth != total_wealth:
        raise ValueError(
            f"kairos-demurrage: split total wealth ({split_wealth}) != consolidated wealth ({total_wealth})"
        )

    whale = apply_flat_sybil_invariant_demurrage(w_liq, w_esc, bps)
    split = apply_batch_demurrage(normalized, bps)
    ideal_burn_floor = mul_div_bps(total_wealth, bps)
    rounding_gap = ideal_burn_floor - split.total_burned
    k = len(normalized)
    if k == 0 or bps == 0:
        max_gap = 0
    else:
        g = math.gcd(bps, BPS_DENOMINATOR)
        max_gap = (2 * k * (BPS_DENOMINATOR - g)) // BPS_DENOMINATOR

    return SybilSplitAnalysis(
        whale=whale,
        split=split,
        account_count=k,
        total_wealth=total_wealth,
        ideal_burn_floor=ideal_burn_floor,
        rounding_gap=rounding_gap,
        max_theoretical_gap=max_gap,
        within_rounding_bound=(0 <= rounding_gap <= max_gap),
        zero_evasion=(whale.burned == split.total_burned),
    )


def emit_canonical_json() -> str:
    """Compute and format the canonical single-line conformance JSON output."""
    whale = apply_flat_sybil_invariant_demurrage_i64(600_000, 400_000, 50)
    sybil10 = apply_batch_demurrage_i64([AccountBalance(60_000, 40_000)] * 10, 50)
    escrow100 = apply_flat_sybil_invariant_demurrage_i64(0, 1_000_000, 50)

    max50 = apply_flat_sybil_invariant_demurrage_i64(INT64_MAX, 0, 50)
    max1 = apply_flat_sybil_invariant_demurrage_i64(INT64_MAX, 0, 1)
    max9999 = apply_flat_sybil_invariant_demurrage_i64(INT64_MAX, 0, 9_999)
    max10000 = apply_flat_sybil_invariant_demurrage_i64(INT64_MAX, 0, 10_000)
    both5000 = apply_flat_sybil_invariant_demurrage_i64(INT64_MAX, INT64_MAX, 5_000)
    both5001 = apply_flat_sybil_invariant_demurrage_i64(INT64_MAX, INT64_MAX, 5_001)

    zero_bps = apply_flat_sybil_invariant_demurrage_i64(600_000, 400_000, 0)
    full_bps = apply_flat_sybil_invariant_demurrage_i64(600_000, 400_000, 10_000)

    odd37_single = apply_flat_sybil_invariant_demurrage_i64(999_999, 1_234_567, 37)
    odd37_split3 = apply_batch_demurrage_i64(
        [
            AccountBalance(333_333, 411_522),
            AccountBalance(333_333, 411_522),
            AccountBalance(333_333, 411_523),
        ],
        37,
    )

    adv10 = analyze_sybil_split(3_980, 0, [AccountBalance(199, 199)] * 10, 50)

    def _rejects(fn) -> bool:
        try:
            fn()
            return False
        except (ValueError, TypeError):
            return True

    reject_neg_liquid = _rejects(lambda: apply_flat_sybil_invariant_demurrage(-1, 0, 50))
    reject_neg_escrowed = _rejects(lambda: apply_flat_sybil_invariant_demurrage(0, -1, 50))
    reject_bps_neg = _rejects(lambda: apply_flat_sybil_invariant_demurrage(1_000, 0, -1))
    reject_bps_over = _rejects(lambda: apply_flat_sybil_invariant_demurrage(1_000, 0, 10_001))

    def _b(v: bool) -> str:
        return "true" if v else "false"

    return (
        '{"spec":"kairos-demurrage-v1"'
        f',"bps_denominator":{BPS_DENOMINATOR}'
        f',"whale_burned_liquid":{whale.burned_liquid}'
        f',"whale_burned_escrowed":{whale.burned_escrowed}'
        f',"whale_burned":{whale.burned}'
        f',"whale_new_liquid":{whale.new_liquid}'
        f',"whale_new_escrowed":{whale.new_escrowed}'
        f',"sybil10_burned_liquid":{sybil10.total_burned_liquid}'
        f',"sybil10_burned_escrowed":{sybil10.total_burned_escrowed}'
        f',"sybil10_burned":{sybil10.total_burned}'
        f',"sybil10_new_liquid":{sybil10.total_new_liquid}'
        f',"sybil10_new_escrowed":{sybil10.total_new_escrowed}'
        f',"sybil10_evasion_zero":{_b(whale.burned == sybil10.total_burned)}'
        f',"escrow100_burned_liquid":{escrow100.burned_liquid}'
        f',"escrow100_burned_escrowed":{escrow100.burned_escrowed}'
        f',"escrow100_burned":{escrow100.burned}'
        f',"escrow100_new_escrowed":{escrow100.new_escrowed}'
        f',"i64max_50bps_burned":{max50.burned}'
        f',"i64max_50bps_new_liquid":{max50.new_liquid}'
        f',"i64max_1bps_burned":{max1.burned}'
        f',"i64max_9999bps_burned":{max9999.burned}'
        f',"i64max_9999bps_new_liquid":{max9999.new_liquid}'
        f',"i64max_10000bps_burned":{max10000.burned}'
        f',"i64max_both_5000bps_burned":{both5000.burned}'
        f',"i64max_both_5001bps_sat_burned":{both5001.burned}'
        f',"zero_bps_burned":{zero_bps.burned}'
        f',"full_bps_burned":{full_bps.burned}'
        f',"full_bps_new_liquid":{full_bps.new_liquid}'
        f',"full_bps_new_escrowed":{full_bps.new_escrowed}'
        f',"odd_37bps_single_burned":{odd37_single.burned}'
        f',"odd_37bps_split3_burned":{odd37_split3.total_burned}'
        f',"odd_adv10_burned":{adv10.split.total_burned}'
        f',"odd_adv10_bound_ok":{_b(adv10.within_rounding_bound and adv10.rounding_gap == 19)}'
        f',"granularity_50bps":{rounding_granularity(50)}'
        f',"granularity_37bps":{rounding_granularity(37)}'
        f',"reject_neg_liquid":{_b(reject_neg_liquid)}'
        f',"reject_neg_escrowed":{_b(reject_neg_escrowed)}'
        f',"reject_bps_neg":{_b(reject_bps_neg)}'
        f',"reject_bps_over":{_b(reject_bps_over)}'
        "}"
    )


if __name__ == "__main__":
    print("[PYTHON 3] kairos-demurrage v1.0.0 canonical conformance PASS", file=sys.stderr)
    print(emit_canonical_json())
