// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Kairos Rails Contributors

import test from "node:test";
import assert from "node:assert/strict";
import {
  BPS_DENOMINATOR,
  DEFAULT_DEMURRAGE_BPS,
  INT64_MAX,
  INT64_MIN,
  analyzeSybilSplit,
  analyzeSybilSplitBigInt,
  applyBatchDemurrage,
  applyBatchDemurrageBigInt,
  applyFlatSybilInvariantDemurrage,
  applyFlatSybilInvariantDemurrageBigInt,
  mulDivBps,
  mulDivBpsBigInt,
  roundingGranularity,
  satAddI64,
} from "../src/index.mjs";

test("whale, 10-way Sybil split, and 100% escrow hiding yield identical 5,000-cent burn (0.00% evasion)", () => {
  assert.equal(BPS_DENOMINATOR, 10_000);
  assert.equal(DEFAULT_DEMURRAGE_BPS, 50);

  const whale = applyFlatSybilInvariantDemurrage(600_000, 400_000, 50);
  assert.deepEqual(whale, {
    newLiquid: 597_000,
    newEscrowed: 398_000,
    burnedLiquid: 3_000,
    burnedEscrowed: 2_000,
    burned: 5_000,
  });

  const sybilAccounts = Array.from({ length: 10 }, () => ({ liquid: 60_000, escrowed: 40_000 }));
  const batch = applyBatchDemurrage(sybilAccounts, 50);
  assert.equal(batch.accounts.length, 10);
  assert.equal(batch.totalBurnedLiquid, 3_000);
  assert.equal(batch.totalBurnedEscrowed, 2_000);
  assert.equal(batch.totalBurned, 5_000);
  assert.equal(batch.totalNewLiquid, 597_000);
  assert.equal(batch.totalNewEscrowed, 398_000);

  const escrowHide = applyFlatSybilInvariantDemurrage(0, 1_000_000, 50);
  assert.deepEqual(escrowHide, {
    newLiquid: 0,
    newEscrowed: 995_000,
    burnedLiquid: 0,
    burnedEscrowed: 5_000,
    burned: 5_000,
  });

  const analysis = analyzeSybilSplit(600_000, 400_000, sybilAccounts, 50);
  assert.equal(analysis.zeroEvasion, true);
  assert.equal(analysis.withinRoundingBound, true);
  assert.equal(analysis.roundingGap, 0);
  assert.equal(analysis.totalWealth, 1_000_000);
  assert.equal(analysis.idealBurnFloor, 5_000);
});

test("boundary rates (0 bps, 1 bps, 9999 bps, 10000 bps) and INT64_MAX overflow-free math", () => {
  assert.deepEqual(applyFlatSybilInvariantDemurrage(600_000, 400_000, 0), {
    newLiquid: 600_000,
    newEscrowed: 400_000,
    burnedLiquid: 0,
    burnedEscrowed: 0,
    burned: 0,
  });

  assert.deepEqual(applyFlatSybilInvariantDemurrage(600_000, 400_000, 10_000), {
    newLiquid: 0,
    newEscrowed: 0,
    burnedLiquid: 600_000,
    burnedEscrowed: 400_000,
    burned: 1_000_000,
  });

  const max50 = applyFlatSybilInvariantDemurrageBigInt(INT64_MAX, 0n, 50);
  assert.equal(max50.burnedLiquid, 46_116_860_184_273_879n);
  assert.equal(max50.burned, 46_116_860_184_273_879n);
  assert.equal(max50.newLiquid, 9_177_255_176_670_501_928n);
  assert.equal(max50.newLiquid + max50.burnedLiquid, INT64_MAX);

  assert.equal(mulDivBpsBigInt(INT64_MAX, 1), 922_337_203_685_477n);
  assert.equal(mulDivBpsBigInt(INT64_MAX, 9_999), 9_222_449_699_651_090_329n);
  assert.equal(INT64_MAX - mulDivBpsBigInt(INT64_MAX, 9_999), 922_337_203_685_478n);
  assert.equal(mulDivBpsBigInt(INT64_MAX, 10_000), INT64_MAX);

  const both5000 = applyFlatSybilInvariantDemurrageBigInt(INT64_MAX, INT64_MAX, 5_000);
  assert.equal(both5000.burned, 9_223_372_036_854_775_806n);
  assert.equal(satAddI64(both5000.burnedLiquid, both5000.burnedEscrowed), 9_223_372_036_854_775_806n);

  const both5001 = applyFlatSybilInvariantDemurrageBigInt(INT64_MAX, INT64_MAX, 5_001);
  assert.equal(both5001.burned, 9_225_216_711_262_146_762n);
  assert.equal(satAddI64(both5001.burnedLiquid, both5001.burnedEscrowed), INT64_MAX);

  // Arbitrary precision beyond 64-bit (2^128)
  const huge = 1n << 128n;
  const hugeRes = applyFlatSybilInvariantDemurrageBigInt(huge, huge, 50);
  assert.equal(hugeRes.burnedLiquid, (huge * 50n) / 10_000n);
  assert.equal(hugeRes.burned, 2n * ((huge * 50n) / 10_000n));
  assert.equal(hugeRes.newLiquid + hugeRes.burnedLiquid, huge);
});

test("satAddI64 clamps signed 64-bit overflow and underflow without wrapping", () => {
  assert.equal(satAddI64(INT64_MAX, 1n), INT64_MAX);
  assert.equal(satAddI64(INT64_MAX, INT64_MAX), INT64_MAX);
  assert.equal(satAddI64(INT64_MIN, -1n), INT64_MIN);
  assert.equal(satAddI64(INT64_MIN, INT64_MIN), INT64_MIN);
  assert.equal(satAddI64(INT64_MAX, INT64_MIN), -1n);
  assert.equal(satAddI64(123n, 456n), 579n);

  assert.throws(() => satAddI64(INT64_MAX + 1n, 0n), RangeError);
  assert.throws(() => satAddI64(INT64_MIN - 1n, 0n), RangeError);
  assert.throws(() => satAddI64(/** @type {any} */ (1), 2n), TypeError);
});

test("odd rounding bounds, granularity theorem, and adversarial worst-case split", () => {
  assert.equal(roundingGranularity(0), 1);
  assert.equal(roundingGranularity(50), 200);
  assert.equal(roundingGranularity(37), 10_000);
  assert.equal(roundingGranularity(2_500), 4);
  assert.equal(roundingGranularity(10_000), 1);

  const single37 = applyFlatSybilInvariantDemurrage(999_999, 1_234_567, 37);
  assert.equal(single37.burnedLiquid, 3_699);
  assert.equal(single37.burnedEscrowed, 4_567);
  assert.equal(single37.burned, 8_266);

  const split3 = [
    { liquid: 333_333, escrowed: 411_522 },
    { liquid: 333_333, escrowed: 411_522 },
    { liquid: 333_333, escrowed: 411_523 },
  ];
  const analysis37 = analyzeSybilSplit(999_999, 1_234_567, split3, 37);
  assert.equal(analysis37.split.totalBurned, 8_265);
  assert.equal(analysis37.withinRoundingBound, true);
  assert.ok(analysis37.roundingGap <= analysis37.maxTheoreticalGap);

  // Adversarial worst-case split: 10 accounts each with (199, 199) at 50 bps -> W=3980, floor(W*50/10000)=19, burn=0
  const advAccounts = Array.from({ length: 10 }, () => ({ liquid: 199, escrowed: 199 }));
  const adv = analyzeSybilSplit(3_980, 0, advAccounts, 50);
  assert.equal(adv.split.totalBurned, 0);
  assert.equal(adv.idealBurnFloor, 19);
  assert.equal(adv.roundingGap, 19);
  assert.equal(adv.maxTheoreticalGap, 19);
  assert.equal(adv.withinRoundingBound, true);
  assert.ok(adv.roundingGap < 2 * adv.accountCount);

  // Multiples of roundingGranularity(bps) always incur identically 0 rounding drift
  for (const bps of [1, 25, 37, 50, 125, 250, 2_500, 5_000, 9_999, 10_000]) {
    const m = roundingGranularity(bps);
    const accts = Array.from({ length: 7 }, (_, i) => ({ liquid: (i + 1) * m, escrowed: (i + 2) * m }));
    const totalL = accts.reduce((s, a) => s + a.liquid, 0);
    const totalE = accts.reduce((s, a) => s + a.escrowed, 0);
    const res = analyzeSybilSplit(totalL, totalE, accts, bps);
    assert.equal(res.roundingGap, 0);
    assert.equal(res.zeroEvasion, true);
  }
});

test("Number.MAX_SAFE_INTEGER exactness and strict validation rejections", () => {
  const maxSafe = Number.MAX_SAFE_INTEGER;
  assert.equal(mulDivBps(maxSafe, 50), Number(mulDivBpsBigInt(BigInt(maxSafe), 50)));
  assert.equal(mulDivBps(maxSafe, 9_999), Number(mulDivBpsBigInt(BigInt(maxSafe), 9_999)));
  assert.equal(mulDivBps(maxSafe, 10_000), maxSafe);

  // Combined burn exceeding Number.MAX_SAFE_INTEGER must throw RangeError
  assert.throws(() => applyFlatSybilInvariantDemurrage(maxSafe, maxSafe, 10_000), RangeError);
  assert.throws(() => applyFlatSybilInvariantDemurrage(maxSafe, maxSafe, 5_001), RangeError);

  // Negative balances rejected
  assert.throws(() => applyFlatSybilInvariantDemurrage(-1, 100, 50), RangeError);
  assert.throws(() => applyFlatSybilInvariantDemurrage(100, -1, 50), RangeError);
  assert.throws(() => applyFlatSybilInvariantDemurrageBigInt(-1n, 100n, 50), RangeError);
  assert.throws(() => applyFlatSybilInvariantDemurrageBigInt(100n, -1n, 50), RangeError);
  assert.throws(() => mulDivBps(-1, 50), RangeError);
  assert.throws(() => mulDivBpsBigInt(-1n, 50), RangeError);

  // Out-of-range bps rejected
  assert.throws(() => applyFlatSybilInvariantDemurrage(1_000, 0, -1), RangeError);
  assert.throws(() => applyFlatSybilInvariantDemurrage(1_000, 0, 10_001), RangeError);
  assert.throws(() => applyFlatSybilInvariantDemurrageBigInt(1_000n, 0n, -1), RangeError);
  assert.throws(() => applyFlatSybilInvariantDemurrageBigInt(1_000n, 0n, 10_001), RangeError);
  assert.throws(() => roundingGranularity(-1), RangeError);
  assert.throws(() => roundingGranularity(10_001), RangeError);

  // Non-integer / unsafe / non-numeric JS values rejected
  for (const bad of [NaN, Infinity, -Infinity, 1.5, maxSafe + 1, "100", null, undefined, 10n]) {
    assert.throws(() => applyFlatSybilInvariantDemurrage(/** @type {any} */ (bad), 0, 50), RangeError);
    assert.throws(() => applyFlatSybilInvariantDemurrage(0, /** @type {any} */ (bad), 50), RangeError);
    assert.throws(() => applyFlatSybilInvariantDemurrage(100, 0, /** @type {any} */ (bad)), RangeError);
  }
  assert.throws(() => applyFlatSybilInvariantDemurrageBigInt(/** @type {any} */ (100), 0n, 50), TypeError);
  assert.throws(() => applyFlatSybilInvariantDemurrageBigInt(100n, /** @type {any} */ (0), 50), TypeError);

  // Batch & Sybil split validation
  assert.throws(() => applyBatchDemurrage(/** @type {any} */ (null), 50), TypeError);
  assert.throws(() => applyBatchDemurrageBigInt(/** @type {any} */ (null), 50), TypeError);
  assert.throws(
    () => analyzeSybilSplit(1_000, 0, [{ liquid: 500, escrowed: 0 }], 50),
    RangeError,
  );
  assert.throws(
    () => analyzeSybilSplitBigInt(1_000n, 0n, [{ liquid: 500n, escrowed: 0n }], 50),
    RangeError,
  );

  // BigInt batch & split works seamlessly at INT64_MAX scale
  const bigBatch = applyBatchDemurrageBigInt(
    [
      { liquid: INT64_MAX, escrowed: 0n },
      { liquid: 0n, escrowed: INT64_MAX },
    ],
    50,
  );
  assert.equal(bigBatch.totalBurned, 92_233_720_368_547_758n);
});
