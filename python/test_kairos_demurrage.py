# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Kairos Rails Contributors
"""Zero-dependency unittest suite for kairos-demurrage Python 3 implementation."""

from __future__ import annotations

import json
import os
import unittest

from kairos_demurrage import (
    BPS_DENOMINATOR,
    DEFAULT_DEMURRAGE_BPS,
    INT64_MAX,
    INT64_MIN,
    AccountBalance,
    analyze_sybil_split,
    apply_batch_demurrage,
    apply_batch_demurrage_i64,
    apply_flat_sybil_invariant_demurrage,
    apply_flat_sybil_invariant_demurrage_i64,
    emit_canonical_json,
    mul_div_bps,
    rounding_granularity,
    sat_add_i64,
)


class KairosDemurrageTest(unittest.TestCase):
    def test_whale_sybil_and_escrow_invariance(self) -> None:
        self.assertEqual(BPS_DENOMINATOR, 10_000)
        self.assertEqual(DEFAULT_DEMURRAGE_BPS, 50)

        whale = apply_flat_sybil_invariant_demurrage(600_000, 400_000, 50)
        self.assertEqual(whale.burned_liquid, 3_000)
        self.assertEqual(whale.burned_escrowed, 2_000)
        self.assertEqual(whale.burned, 5_000)
        self.assertEqual(whale.new_liquid, 597_000)
        self.assertEqual(whale.new_escrowed, 398_000)

        sybil = [AccountBalance(60_000, 40_000)] * 10
        batch = apply_batch_demurrage(sybil, 50)
        self.assertEqual(batch.total_burned, 5_000)
        self.assertEqual(batch.total_new_liquid, 597_000)
        self.assertEqual(batch.total_new_escrowed, 398_000)

        escrow = apply_flat_sybil_invariant_demurrage(0, 1_000_000, 50)
        self.assertEqual(escrow.burned, 5_000)
        self.assertEqual(escrow.new_escrowed, 995_000)

        analysis = analyze_sybil_split(600_000, 400_000, sybil, 50)
        self.assertTrue(analysis.zero_evasion)
        self.assertTrue(analysis.within_rounding_bound)
        self.assertEqual(analysis.rounding_gap, 0)

    def test_int64_max_saturation_and_arbitrary_precision(self) -> None:
        max50 = apply_flat_sybil_invariant_demurrage_i64(INT64_MAX, 0, 50)
        self.assertEqual(max50.burned, 46_116_860_184_273_879)
        self.assertEqual(max50.new_liquid, 9_177_255_176_670_501_928)

        max9999 = apply_flat_sybil_invariant_demurrage_i64(INT64_MAX, 0, 9_999)
        self.assertEqual(max9999.burned, 9_222_449_699_651_090_329)
        self.assertEqual(max9999.new_liquid, 922_337_203_685_478)

        both5000 = apply_flat_sybil_invariant_demurrage_i64(INT64_MAX, INT64_MAX, 5_000)
        self.assertEqual(both5000.burned, 9_223_372_036_854_775_806)

        both5001_sat = apply_flat_sybil_invariant_demurrage_i64(INT64_MAX, INT64_MAX, 5_001)
        self.assertEqual(both5001_sat.burned, INT64_MAX)

        both5001_exact = apply_flat_sybil_invariant_demurrage(INT64_MAX, INT64_MAX, 5_001)
        self.assertEqual(both5001_exact.burned, 9_225_216_711_262_146_762)

        huge = 1 << 256
        huge_res = apply_flat_sybil_invariant_demurrage(huge, huge, 50)
        self.assertEqual(huge_res.burned_liquid, (huge * 50) // 10_000)
        self.assertEqual(huge_res.new_liquid + huge_res.burned_liquid, huge)

        self.assertEqual(sat_add_i64(INT64_MAX, 1), INT64_MAX)
        self.assertEqual(sat_add_i64(INT64_MIN, -1), INT64_MIN)
        self.assertEqual(sat_add_i64(INT64_MAX, INT64_MIN), -1)

        sat_batch = apply_batch_demurrage_i64(
            [AccountBalance(INT64_MAX, 0), AccountBalance(INT64_MAX, 0)], 10_000
        )
        self.assertEqual(sat_batch.total_burned, INT64_MAX)

    def test_rounding_bounds_and_granularity(self) -> None:
        self.assertEqual(rounding_granularity(0), 1)
        self.assertEqual(rounding_granularity(50), 200)
        self.assertEqual(rounding_granularity(37), 10_000)
        self.assertEqual(rounding_granularity(2_500), 4)
        self.assertEqual(rounding_granularity(10_000), 1)

        adv = analyze_sybil_split(3_980, 0, [AccountBalance(199, 199)] * 10, 50)
        self.assertEqual(adv.split.total_burned, 0)
        self.assertEqual(adv.ideal_burn_floor, 19)
        self.assertEqual(adv.rounding_gap, 19)
        self.assertEqual(adv.max_theoretical_gap, 19)
        self.assertTrue(adv.within_rounding_bound)

        for bps in (1, 25, 37, 50, 125, 250, 2_500, 5_000, 9_999, 10_000):
            m = rounding_granularity(bps)
            accts = [AccountBalance((i + 1) * m, (i + 2) * m) for i in range(7)]
            res = analyze_sybil_split(
                sum(a.liquid for a in accts), sum(a.escrowed for a in accts), accts, bps
            )
            self.assertEqual(res.rounding_gap, 0)
            self.assertTrue(res.zero_evasion)

    def test_strict_validation_rejections(self) -> None:
        with self.assertRaises(ValueError):
            apply_flat_sybil_invariant_demurrage(-1, 0, 50)
        with self.assertRaises(ValueError):
            apply_flat_sybil_invariant_demurrage(0, -1, 50)
        with self.assertRaises(ValueError):
            apply_flat_sybil_invariant_demurrage(1_000, 0, -1)
        with self.assertRaises(ValueError):
            apply_flat_sybil_invariant_demurrage(1_000, 0, 10_001)
        with self.assertRaises(ValueError):
            apply_flat_sybil_invariant_demurrage_i64(INT64_MAX + 1, 0, 50)
        with self.assertRaises(ValueError):
            sat_add_i64(INT64_MAX + 1, 0)
        with self.assertRaises(ValueError):
            analyze_sybil_split(999, 0, [AccountBalance(100, 100)], 50)

        # Python bool is a subclass of int; must be strictly rejected alongside float/str
        for bad in (True, False, 1.5, "100", None):
            with self.assertRaises(TypeError):
                apply_flat_sybil_invariant_demurrage(bad, 0, 50)  # type: ignore[arg-type]
            with self.assertRaises(TypeError):
                apply_flat_sybil_invariant_demurrage(0, bad, 50)  # type: ignore[arg-type]
            with self.assertRaises(TypeError):
                apply_flat_sybil_invariant_demurrage(100, 0, bad)  # type: ignore[arg-type]
            with self.assertRaises(TypeError):
                mul_div_bps(bad, 50)  # type: ignore[arg-type]

    def test_canonical_json_matches_vectors(self) -> None:
        vec_path = os.path.abspath(
            os.path.join(os.path.dirname(__file__), "..", "vectors", "demurrage_vectors.json")
        )
        with open(vec_path, "r", encoding="utf-8") as f:
            vectors = json.load(f)
        actual = json.loads(emit_canonical_json())
        self.assertEqual(actual, vectors["expected_canonical_conformance_output"])


if __name__ == "__main__":
    unittest.main()
