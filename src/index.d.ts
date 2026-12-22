/**
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Kairos Rails Contributors
 *
 * TypeScript declarations for kairos-demurrage v1.0.0.
 */

/** 100.00% expressed in basis points (10,000). */
export declare const BPS_DENOMINATOR: 10000;

/** Default Kairos demurrage rate in basis points (50 bps = 0.50%). */
export declare const DEFAULT_DEMURRAGE_BPS: 50;

/** Maximum signed 64-bit integer (2^63 - 1 = 9,223,372,036,854,775,807n). */
export declare const INT64_MAX: 9223372036854775807n;

/** Minimum signed 64-bit integer (-2^63 = -9,223,372,036,854,775,808n). */
export declare const INT64_MIN: -9223372036854775808n;

/** Safe-integer account balance pair (liquid + escrowed). */
export interface AccountBalance {
  readonly liquid: number;
  readonly escrowed: number;
}

/** Arbitrary-precision BigInt account balance pair (liquid + escrowed). */
export interface BigAccountBalance {
  readonly liquid: bigint;
  readonly escrowed: bigint;
}

/** Result of applying flat Sybil-invariant demurrage to safe-integer balances. */
export interface DemurrageResult {
  readonly newLiquid: number;
  readonly newEscrowed: number;
  readonly burnedLiquid: number;
  readonly burnedEscrowed: number;
  readonly burned: number;
}

/** Result of applying flat Sybil-invariant demurrage to arbitrary-precision BigInt balances. */
export interface BigDemurrageResult {
  readonly newLiquid: bigint;
  readonly newEscrowed: bigint;
  readonly burnedLiquid: bigint;
  readonly burnedEscrowed: bigint;
  readonly burned: bigint;
}

/** Aggregate result of applying flat demurrage across multiple safe-integer accounts. */
export interface BatchDemurrageResult {
  readonly accounts: readonly DemurrageResult[];
  readonly totalNewLiquid: number;
  readonly totalNewEscrowed: number;
  readonly totalBurnedLiquid: number;
  readonly totalBurnedEscrowed: number;
  readonly totalBurned: number;
}

/** Aggregate result of applying flat demurrage across multiple BigInt accounts. */
export interface BigBatchDemurrageResult {
  readonly accounts: readonly BigDemurrageResult[];
  readonly totalNewLiquid: bigint;
  readonly totalNewEscrowed: bigint;
  readonly totalBurnedLiquid: bigint;
  readonly totalBurnedEscrowed: bigint;
  readonly totalBurned: bigint;
}

/** Comparative analysis of consolidated vs. Sybil-split / escrow-relocated balances. */
export interface SybilSplitAnalysis {
  readonly whale: DemurrageResult;
  readonly split: BatchDemurrageResult;
  readonly accountCount: number;
  readonly totalWealth: number;
  readonly idealBurnFloor: number;
  readonly roundingGap: number;
  readonly maxTheoreticalGap: number;
  readonly withinRoundingBound: boolean;
  readonly zeroEvasion: boolean;
}

/** Arbitrary-precision BigInt comparative analysis of consolidated vs. Sybil-split balances. */
export interface BigSybilSplitAnalysis {
  readonly whale: BigDemurrageResult;
  readonly split: BigBatchDemurrageResult;
  readonly accountCount: number;
  readonly totalWealth: bigint;
  readonly idealBurnFloor: bigint;
  readonly roundingGap: bigint;
  readonly maxTheoreticalGap: bigint;
  readonly withinRoundingBound: boolean;
  readonly zeroEvasion: boolean;
}

/**
 * Signed 64-bit saturating addition over BigInt values in [INT64_MIN, INT64_MAX].
 * Clamps overflow to INT64_MAX and underflow to INT64_MIN.
 */
export declare function satAddI64(a: bigint, b: bigint): bigint;

/**
 * Overflow-free quotient/remainder basis-point scaling: floor(x * bps / 10000).
 * Strictly validates that x is a non-negative safe integer and bps is an integer in [0, 10000].
 */
export declare function mulDivBps(x: number, bps: number): number;

/**
 * Exact arbitrary-precision basis-point scaling: floor(x * bps / 10000).
 * Strictly validates that x >= 0n and bps is an integer in [0, 10000].
 */
export declare function mulDivBpsBigInt(x: bigint, bps: number): bigint;

/**
 * Returns the minimum balance multiple m = 10000 / gcd(demurrageBps, 10000) (or 1 when bps == 0)
 * guaranteeing identically zero integer rounding drift under flat demurrage.
 */
export declare function roundingGranularity(demurrageBps: number): number;

/**
 * Applies flat Sybil-invariant demurrage symmetrically over (liquid + escrowed)
 * using exact arbitrary-precision BigInt arithmetic.
 */
export declare function applyFlatSybilInvariantDemurrageBigInt(
  liquid: bigint,
  escrowed: bigint,
  demurrageBps: number,
): BigDemurrageResult;

/**
 * Applies flat Sybil-invariant demurrage symmetrically over (liquidCents + escrowedCents)
 * using strict safe-integer validation.
 */
export declare function applyFlatSybilInvariantDemurrage(
  liquidCents: number,
  escrowedCents: number,
  demurrageBps: number,
): DemurrageResult;

/**
 * Applies flat demurrage across a batch of safe-integer accounts and returns
 * per-account results plus exact safe-integer aggregates.
 */
export declare function applyBatchDemurrage(
  accounts: readonly AccountBalance[],
  demurrageBps: number,
): BatchDemurrageResult;

/**
 * Applies flat demurrage across a batch of arbitrary-precision BigInt accounts.
 */
export declare function applyBatchDemurrageBigInt(
  accounts: readonly BigAccountBalance[],
  demurrageBps: number,
): BigBatchDemurrageResult;

/**
 * Compares consolidated whale demurrage against an equal-wealth Sybil split and/or
 * escrow relocation using exact BigInt arithmetic and verifies the rounding bound.
 */
export declare function analyzeSybilSplitBigInt(
  whaleLiquid: bigint,
  whaleEscrowed: bigint,
  splitAccounts: readonly BigAccountBalance[],
  demurrageBps: number,
): BigSybilSplitAnalysis;

/**
 * Compares consolidated whale demurrage against an equal-wealth Sybil split and/or
 * escrow relocation for safe-integer balances.
 */
export declare function analyzeSybilSplit(
  whaleLiquid: number,
  whaleEscrowed: number,
  splitAccounts: readonly AccountBalance[],
  demurrageBps: number,
): SybilSplitAnalysis;
