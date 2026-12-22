/**
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Kairos Rails Contributors
 *
 * kairos-demurrage v1.0.0 — Flat Sybil-Invariant Demurrage over (liquid + escrowed)
 * balances using overflow-free exact integer and BigInt arithmetic.
 *
 * Zero external runtime dependencies. Bit-for-bit compatible with Java 21,
 * ISO C11, ISO C++20, Go, Rust, and Python 3.
 */

export const BPS_DENOMINATOR = 10_000;
export const DEFAULT_DEMURRAGE_BPS = 50;
export const INT64_MAX = 9_223_372_036_854_775_807n;
export const INT64_MIN = -9_223_372_036_854_775_808n;

const BIG_BPS_DENOMINATOR = BigInt(BPS_DENOMINATOR);
const BIG_MAX_SAFE_INTEGER = BigInt(Number.MAX_SAFE_INTEGER);

function requireSafeNonNegInt(value, label) {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new RangeError(`kairos-demurrage: ${label} must be a safe integer (got ${String(value)})`);
  }
  if (value < 0) {
    throw new RangeError(`kairos-demurrage: ${label} must be non-negative (got ${value})`);
  }
  return value;
}

function requireValidBps(bps, label = "demurrageBps") {
  if (typeof bps !== "number" || !Number.isSafeInteger(bps)) {
    throw new RangeError(`kairos-demurrage: ${label} must be a safe integer in [0, ${BPS_DENOMINATOR}] (got ${String(bps)})`);
  }
  if (bps < 0 || bps > BPS_DENOMINATOR) {
    throw new RangeError(`kairos-demurrage: ${label} must be in [0, ${BPS_DENOMINATOR}] (got ${bps})`);
  }
  return bps;
}

function requireNonNegBigInt(value, label) {
  if (typeof value !== "bigint") {
    throw new TypeError(`kairos-demurrage: ${label} must be a bigint (got ${typeof value})`);
  }
  if (value < 0n) {
    throw new RangeError(`kairos-demurrage: ${label} must be non-negative (got ${value})`);
  }
  return value;
}

function requireI64BigInt(value, label) {
  if (typeof value !== "bigint") {
    throw new TypeError(`kairos-demurrage: ${label} must be a bigint (got ${typeof value})`);
  }
  if (value < INT64_MIN || value > INT64_MAX) {
    throw new RangeError(`kairos-demurrage: ${label} must be within signed 64-bit range [${INT64_MIN}, ${INT64_MAX}]`);
  }
  return value;
}

function gcdInt(a, b) {
  let x = a;
  let y = b;
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/**
 * Signed 64-bit saturating addition on BigInt values in [INT64_MIN, INT64_MAX].
 * Clamps overflow to INT64_MAX and underflow to INT64_MIN without wrapping.
 */
export function satAddI64(a, b) {
  requireI64BigInt(a, "a");
  requireI64BigInt(b, "b");
  const sum = a + b;
  if (sum > INT64_MAX) return INT64_MAX;
  if (sum < INT64_MIN) return INT64_MIN;
  return sum;
}

/**
 * Overflow-free quotient/remainder basis-point scaling: floor(x * bps / 10000).
 * Strictly validates that x is a non-negative safe integer and bps is in [0, 10000].
 * Every intermediate value remains within [0, Number.MAX_SAFE_INTEGER].
 */
export function mulDivBps(x, bps) {
  requireSafeNonNegInt(x, "x");
  requireValidBps(bps, "bps");
  if (x === 0 || bps === 0) return 0;
  if (bps === BPS_DENOMINATOR) return x;
  const q = Math.floor(x / BPS_DENOMINATOR);
  const r = x % BPS_DENOMINATOR;
  return q * bps + Math.floor((r * bps) / BPS_DENOMINATOR);
}

/**
 * Exact arbitrary-precision basis-point scaling: floor(x * bps / 10000).
 * Uses quotient/remainder decomposition so it mirrors the 64-bit reference formula
 * identically while supporting arbitrarily large non-negative BigInt balances.
 */
export function mulDivBpsBigInt(x, bps) {
  requireNonNegBigInt(x, "x");
  requireValidBps(bps, "bps");
  if (x === 0n || bps === 0) return 0n;
  if (bps === BPS_DENOMINATOR) return x;
  const b = BigInt(bps);
  return (x / BIG_BPS_DENOMINATOR) * b + ((x % BIG_BPS_DENOMINATOR) * b) / BIG_BPS_DENOMINATOR;
}

/**
 * Returns the minimum balance quantum m = 10000 / gcd(bps, 10000) (or 1 when bps == 0)
 * such that any account whose liquid and escrowed balances are multiples of m incurs
 * identically 0 integer rounding error under flat demurrage.
 */
export function roundingGranularity(demurrageBps) {
  requireValidBps(demurrageBps, "demurrageBps");
  if (demurrageBps === 0) return 1;
  return BPS_DENOMINATOR / gcdInt(demurrageBps, BPS_DENOMINATOR);
}

/**
 * Applies flat Sybil-invariant demurrage symmetrically over (liquid + escrowed)
 * using exact arbitrary-precision BigInt arithmetic.
 */
export function applyFlatSybilInvariantDemurrageBigInt(liquid, escrowed, demurrageBps) {
  requireNonNegBigInt(liquid, "liquid");
  requireNonNegBigInt(escrowed, "escrowed");
  requireValidBps(demurrageBps, "demurrageBps");
  if (demurrageBps === 0) {
    return {
      newLiquid: liquid,
      newEscrowed: escrowed,
      burnedLiquid: 0n,
      burnedEscrowed: 0n,
      burned: 0n,
    };
  }
  const burnLiq = mulDivBpsBigInt(liquid, demurrageBps);
  const burnEsc = mulDivBpsBigInt(escrowed, demurrageBps);
  return {
    newLiquid: liquid - burnLiq,
    newEscrowed: escrowed - burnEsc,
    burnedLiquid: burnLiq,
    burnedEscrowed: burnEsc,
    burned: burnLiq + burnEsc,
  };
}

/**
 * Applies flat Sybil-invariant demurrage symmetrically over (liquidCents + escrowedCents)
 * using strict safe-integer validation. Throws RangeError if any input is invalid or if
 * the combined burn exceeds Number.MAX_SAFE_INTEGER.
 */
export function applyFlatSybilInvariantDemurrage(liquidCents, escrowedCents, demurrageBps) {
  requireSafeNonNegInt(liquidCents, "liquidCents");
  requireSafeNonNegInt(escrowedCents, "escrowedCents");
  requireValidBps(demurrageBps, "demurrageBps");
  if (demurrageBps === 0) {
    return {
      newLiquid: liquidCents,
      newEscrowed: escrowedCents,
      burnedLiquid: 0,
      burnedEscrowed: 0,
      burned: 0,
    };
  }
  const burnLiq = mulDivBps(liquidCents, demurrageBps);
  const burnEsc = mulDivBps(escrowedCents, demurrageBps);
  const totalBurnBig = BigInt(burnLiq) + BigInt(burnEsc);
  if (totalBurnBig > BIG_MAX_SAFE_INTEGER) {
    throw new RangeError("kairos-demurrage: total demurrage burn exceeds Number.MAX_SAFE_INTEGER");
  }
  return {
    newLiquid: liquidCents - burnLiq,
    newEscrowed: escrowedCents - burnEsc,
    burnedLiquid: burnLiq,
    burnedEscrowed: burnEsc,
    burned: Number(totalBurnBig),
  };
}

/**
 * Batch multi-account demurrage helper for safe-integer accounts.
 * Applies flat demurrage to each { liquid, escrowed } account and returns per-account
 * results plus exact safe-integer totals.
 */
export function applyBatchDemurrage(accounts, demurrageBps) {
  if (!Array.isArray(accounts)) {
    throw new TypeError("kairos-demurrage: accounts must be an array");
  }
  requireValidBps(demurrageBps, "demurrageBps");

  const results = new Array(accounts.length);
  let totalNewLiquid = 0n;
  let totalNewEscrowed = 0n;
  let totalBurnedLiquid = 0n;
  let totalBurnedEscrowed = 0n;
  let totalBurned = 0n;

  for (let i = 0; i < accounts.length; i++) {
    const acct = accounts[i];
    if (acct === null || typeof acct !== "object") {
      throw new TypeError(`kairos-demurrage: accounts[${i}] must be an object with liquid and escrowed fields`);
    }
    const res = applyFlatSybilInvariantDemurrage(acct.liquid, acct.escrowed, demurrageBps);
    results[i] = res;
    totalNewLiquid += BigInt(res.newLiquid);
    totalNewEscrowed += BigInt(res.newEscrowed);
    totalBurnedLiquid += BigInt(res.burnedLiquid);
    totalBurnedEscrowed += BigInt(res.burnedEscrowed);
    totalBurned += BigInt(res.burned);
  }

  if (
    totalNewLiquid > BIG_MAX_SAFE_INTEGER ||
    totalNewEscrowed > BIG_MAX_SAFE_INTEGER ||
    totalBurnedLiquid > BIG_MAX_SAFE_INTEGER ||
    totalBurnedEscrowed > BIG_MAX_SAFE_INTEGER ||
    totalBurned > BIG_MAX_SAFE_INTEGER
  ) {
    throw new RangeError("kairos-demurrage: batch aggregate exceeds Number.MAX_SAFE_INTEGER; use applyBatchDemurrageBigInt");
  }

  return {
    accounts: results,
    totalNewLiquid: Number(totalNewLiquid),
    totalNewEscrowed: Number(totalNewEscrowed),
    totalBurnedLiquid: Number(totalBurnedLiquid),
    totalBurnedEscrowed: Number(totalBurnedEscrowed),
    totalBurned: Number(totalBurned),
  };
}

/**
 * Batch multi-account demurrage helper for arbitrary-precision BigInt accounts.
 */
export function applyBatchDemurrageBigInt(accounts, demurrageBps) {
  if (!Array.isArray(accounts)) {
    throw new TypeError("kairos-demurrage: accounts must be an array");
  }
  requireValidBps(demurrageBps, "demurrageBps");

  const results = new Array(accounts.length);
  let totalNewLiquid = 0n;
  let totalNewEscrowed = 0n;
  let totalBurnedLiquid = 0n;
  let totalBurnedEscrowed = 0n;
  let totalBurned = 0n;

  for (let i = 0; i < accounts.length; i++) {
    const acct = accounts[i];
    if (acct === null || typeof acct !== "object") {
      throw new TypeError(`kairos-demurrage: accounts[${i}] must be an object with liquid and escrowed bigint fields`);
    }
    const res = applyFlatSybilInvariantDemurrageBigInt(acct.liquid, acct.escrowed, demurrageBps);
    results[i] = res;
    totalNewLiquid += res.newLiquid;
    totalNewEscrowed += res.newEscrowed;
    totalBurnedLiquid += res.burnedLiquid;
    totalBurnedEscrowed += res.burnedEscrowed;
    totalBurned += res.burned;
  }

  return {
    accounts: results,
    totalNewLiquid,
    totalNewEscrowed,
    totalBurnedLiquid,
    totalBurnedEscrowed,
    totalBurned,
  };
}

/**
 * Evaluates a Sybil account-splitting and/or escrow-relocation strategy against a single
 * consolidated balance of identical total wealth using exact BigInt arithmetic.
 */
export function analyzeSybilSplitBigInt(whaleLiquid, whaleEscrowed, splitAccounts, demurrageBps) {
  requireNonNegBigInt(whaleLiquid, "whaleLiquid");
  requireNonNegBigInt(whaleEscrowed, "whaleEscrowed");
  if (!Array.isArray(splitAccounts)) {
    throw new TypeError("kairos-demurrage: splitAccounts must be an array");
  }
  requireValidBps(demurrageBps, "demurrageBps");

  const totalWealth = whaleLiquid + whaleEscrowed;
  let splitWealth = 0n;
  for (let i = 0; i < splitAccounts.length; i++) {
    const acct = splitAccounts[i];
    if (acct === null || typeof acct !== "object") {
      throw new TypeError(`kairos-demurrage: splitAccounts[${i}] must be an object`);
    }
    const l = requireNonNegBigInt(acct.liquid, `splitAccounts[${i}].liquid`);
    const e = requireNonNegBigInt(acct.escrowed, `splitAccounts[${i}].escrowed`);
    splitWealth += l + e;
  }
  if (splitWealth !== totalWealth) {
    throw new RangeError(
      `kairos-demurrage: splitAccounts total wealth (${splitWealth}) must equal consolidated wealth (${totalWealth})`,
    );
  }

  const whale = applyFlatSybilInvariantDemurrageBigInt(whaleLiquid, whaleEscrowed, demurrageBps);
  const split = applyBatchDemurrageBigInt(splitAccounts, demurrageBps);
  const idealBurnFloor = mulDivBpsBigInt(totalWealth, demurrageBps);
  const roundingGap = idealBurnFloor - split.totalBurned;
  const k = BigInt(splitAccounts.length);
  const maxTheoreticalGap =
    k === 0n || demurrageBps === 0
      ? 0n
      : (2n * k * BigInt(BPS_DENOMINATOR - gcdInt(demurrageBps, BPS_DENOMINATOR))) / BIG_BPS_DENOMINATOR;

  return {
    whale,
    split,
    accountCount: splitAccounts.length,
    totalWealth,
    idealBurnFloor,
    roundingGap,
    maxTheoreticalGap,
    withinRoundingBound: roundingGap >= 0n && roundingGap <= maxTheoreticalGap,
    zeroEvasion: whale.burned === split.totalBurned,
  };
}

/**
 * Evaluates a Sybil account-splitting and/or escrow-relocation strategy for safe-integer balances.
 */
export function analyzeSybilSplit(whaleLiquid, whaleEscrowed, splitAccounts, demurrageBps) {
  requireSafeNonNegInt(whaleLiquid, "whaleLiquid");
  requireSafeNonNegInt(whaleEscrowed, "whaleEscrowed");
  if (!Array.isArray(splitAccounts)) {
    throw new TypeError("kairos-demurrage: splitAccounts must be an array");
  }
  requireValidBps(demurrageBps, "demurrageBps");

  const bigAccounts = splitAccounts.map((acct, i) => {
    if (acct === null || typeof acct !== "object") {
      throw new TypeError(`kairos-demurrage: splitAccounts[${i}] must be an object`);
    }
    return {
      liquid: BigInt(requireSafeNonNegInt(acct.liquid, `splitAccounts[${i}].liquid`)),
      escrowed: BigInt(requireSafeNonNegInt(acct.escrowed, `splitAccounts[${i}].escrowed`)),
    };
  });

  const bigRes = analyzeSybilSplitBigInt(BigInt(whaleLiquid), BigInt(whaleEscrowed), bigAccounts, demurrageBps);
  const whale = applyFlatSybilInvariantDemurrage(whaleLiquid, whaleEscrowed, demurrageBps);
  const split = applyBatchDemurrage(splitAccounts, demurrageBps);

  if (
    bigRes.totalWealth > BIG_MAX_SAFE_INTEGER ||
    bigRes.idealBurnFloor > BIG_MAX_SAFE_INTEGER ||
    bigRes.roundingGap > BIG_MAX_SAFE_INTEGER ||
    bigRes.maxTheoreticalGap > BIG_MAX_SAFE_INTEGER
  ) {
    throw new RangeError("kairos-demurrage: Sybil split analysis exceeds Number.MAX_SAFE_INTEGER; use analyzeSybilSplitBigInt");
  }

  return {
    whale,
    split,
    accountCount: bigRes.accountCount,
    totalWealth: Number(bigRes.totalWealth),
    idealBurnFloor: Number(bigRes.idealBurnFloor),
    roundingGap: Number(bigRes.roundingGap),
    maxTheoreticalGap: Number(bigRes.maxTheoreticalGap),
    withinRoundingBound: bigRes.withinRoundingBound,
    zeroEvasion: bigRes.zeroEvasion,
  };
}
