/*
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Kairos Rails Contributors
 */
package org.kairos.demurrage;

import java.math.BigInteger;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;

/**
 * Kairos Demurrage v1.0.0 — Zero-Dependency Java 21 Reference Implementation.
 *
 * <p>Implements flat Sybil-invariant demurrage applied symmetrically over
 * {@code (liquid + escrowed)} balances using overflow-free exact 64-bit integer
 * quotient/remainder decomposition up to {@link Long#MAX_VALUE} and arbitrary-precision
 * {@link BigInteger} arithmetic for unbounded ledgers.
 *
 * <p>Bit-for-bit compatible with JavaScript/TypeScript ESM, ISO C11, ISO C++20,
 * Go, Rust, and Python 3.
 */
public final class KairosDemurrage {
    /** 100.00% expressed in basis points (10,000). */
    public static final int BPS_DENOMINATOR = 10_000;

    /** Default Kairos demurrage rate in basis points (50 bps = 0.50%). */
    public static final int DEFAULT_DEMURRAGE_BPS = 50;

    /** Maximum signed 64-bit integer (2^63 - 1). */
    public static final long INT64_MAX = Long.MAX_VALUE;

    /** Minimum signed 64-bit integer (-2^63). */
    public static final long INT64_MIN = Long.MIN_VALUE;

    private static final BigInteger BIG_BPS_DENOMINATOR = BigInteger.valueOf(BPS_DENOMINATOR);

    private KairosDemurrage() {}

    /** 64-bit integer balance pair (liquid + escrowed). */
    public record AccountBalance(long liquid, long escrowed) {
        public AccountBalance {
            requireNonNegLong(liquid, "liquid");
            requireNonNegLong(escrowed, "escrowed");
        }
    }

    /** Arbitrary-precision balance pair (liquid + escrowed). */
    public record BigAccountBalance(BigInteger liquid, BigInteger escrowed) {
        public BigAccountBalance {
            requireNonNegBigInt(liquid, "liquid");
            requireNonNegBigInt(escrowed, "escrowed");
        }
    }

    /** Result of applying flat Sybil-invariant demurrage to 64-bit integer balances. */
    public record DemurrageResult(
        long newLiquid,
        long newEscrowed,
        long burnedLiquid,
        long burnedEscrowed,
        long burned
    ) {}

    /** Result of applying flat Sybil-invariant demurrage to arbitrary-precision balances. */
    public record BigDemurrageResult(
        BigInteger newLiquid,
        BigInteger newEscrowed,
        BigInteger burnedLiquid,
        BigInteger burnedEscrowed,
        BigInteger burned
    ) {}

    /** Aggregate result of batch demurrage across multiple 64-bit accounts. */
    public record BatchDemurrageResult(
        List<DemurrageResult> accounts,
        long totalNewLiquid,
        long totalNewEscrowed,
        long totalBurnedLiquid,
        long totalBurnedEscrowed,
        long totalBurned
    ) {}

    /** Aggregate result of batch demurrage across multiple BigInteger accounts. */
    public record BigBatchDemurrageResult(
        List<BigDemurrageResult> accounts,
        BigInteger totalNewLiquid,
        BigInteger totalNewEscrowed,
        BigInteger totalBurnedLiquid,
        BigInteger totalBurnedEscrowed,
        BigInteger totalBurned
    ) {}

    /** Comparative evaluation of consolidated vs. Sybil-split / escrow-relocated balances. */
    public record SybilSplitAnalysis(
        DemurrageResult whale,
        BatchDemurrageResult split,
        int accountCount,
        BigInteger totalWealth,
        BigInteger idealBurnFloor,
        BigInteger roundingGap,
        BigInteger maxTheoreticalGap,
        boolean withinRoundingBound,
        boolean zeroEvasion
    ) {}

    private static void requireNonNegLong(long value, String label) {
        if (value < 0L) {
            throw new IllegalArgumentException(
                "kairos-demurrage: " + label + " must be non-negative (got " + value + ")");
        }
    }

    private static void requireNonNegBigInt(BigInteger value, String label) {
        Objects.requireNonNull(value, "kairos-demurrage: " + label + " must not be null");
        if (value.signum() < 0) {
            throw new IllegalArgumentException(
                "kairos-demurrage: " + label + " must be non-negative (got " + value + ")");
        }
    }

    private static void requireValidBps(int bps, String label) {
        if (bps < 0 || bps > BPS_DENOMINATOR) {
            throw new IllegalArgumentException(
                "kairos-demurrage: " + label + " must be in [0, " + BPS_DENOMINATOR + "] (got " + bps + ")");
        }
    }

    private static int gcdInt(int a, int b) {
        int x = a;
        int y = b;
        while (y != 0) {
            int t = x % y;
            x = y;
            y = t;
        }
        return x;
    }

    /**
     * Signed 64-bit saturating addition: clamps overflow to {@link Long#MAX_VALUE}
     * and underflow to {@link Long#MIN_VALUE} without wraparound.
     */
    public static long satAddI64(long a, long b) {
        if (b > 0L && a > Long.MAX_VALUE - b) {
            return Long.MAX_VALUE;
        }
        if (b < 0L && a < Long.MIN_VALUE - b) {
            return Long.MIN_VALUE;
        }
        return a + b;
    }

    /**
     * Overflow-free quotient/remainder basis-point scaling: {@code floor(x * bps / 10000)}.
     * Strictly validates {@code x >= 0} and {@code 0 <= bps <= 10000}.
     */
    public static long mulDivBps(long x, int bps) {
        requireNonNegLong(x, "x");
        requireValidBps(bps, "bps");
        if (x == 0L || bps == 0) {
            return 0L;
        }
        if (bps == BPS_DENOMINATOR) {
            return x;
        }
        long q = x / BPS_DENOMINATOR;
        long r = x % BPS_DENOMINATOR;
        long b = bps;
        return q * b + (r * b) / BPS_DENOMINATOR;
    }

    /**
     * Exact arbitrary-precision basis-point scaling: {@code floor(x * bps / 10000)}.
     * Strictly validates {@code x >= 0} and {@code 0 <= bps <= 10000}.
     */
    public static BigInteger mulDivBpsBigInt(BigInteger x, int bps) {
        requireNonNegBigInt(x, "x");
        requireValidBps(bps, "bps");
        if (x.signum() == 0 || bps == 0) {
            return BigInteger.ZERO;
        }
        if (bps == BPS_DENOMINATOR) {
            return x;
        }
        BigInteger[] qr = x.divideAndRemainder(BIG_BPS_DENOMINATOR);
        BigInteger b = BigInteger.valueOf(bps);
        return qr[0].multiply(b).add(qr[1].multiply(b).divide(BIG_BPS_DENOMINATOR));
    }

    /**
     * Returns the minimum balance quantum {@code m = 10000 / gcd(bps, 10000)} (or {@code 1} when
     * {@code bps == 0}) guaranteeing identically zero integer rounding error on multiples of {@code m}.
     */
    public static int roundingGranularity(int demurrageBps) {
        requireValidBps(demurrageBps, "demurrageBps");
        if (demurrageBps == 0) {
            return 1;
        }
        return BPS_DENOMINATOR / gcdInt(demurrageBps, BPS_DENOMINATOR);
    }

    /**
     * Applies flat Sybil-invariant demurrage symmetrically over {@code (liquidCents + escrowedCents)}
     * using overflow-free 64-bit arithmetic and saturating total burn accumulation.
     */
    public static DemurrageResult applyFlatSybilInvariantDemurrage(
        long liquidCents,
        long escrowedCents,
        int demurrageBps
    ) {
        requireNonNegLong(liquidCents, "liquidCents");
        requireNonNegLong(escrowedCents, "escrowedCents");
        requireValidBps(demurrageBps, "demurrageBps");
        if (demurrageBps == 0) {
            return new DemurrageResult(liquidCents, escrowedCents, 0L, 0L, 0L);
        }
        long burnLiq = mulDivBps(liquidCents, demurrageBps);
        long burnEsc = mulDivBps(escrowedCents, demurrageBps);
        long totalBurn = satAddI64(burnLiq, burnEsc);
        return new DemurrageResult(
            liquidCents - burnLiq,
            escrowedCents - burnEsc,
            burnLiq,
            burnEsc,
            totalBurn
        );
    }

    /**
     * Applies flat Sybil-invariant demurrage symmetrically over {@code (liquid + escrowed)}
     * using exact arbitrary-precision {@link BigInteger} arithmetic.
     */
    public static BigDemurrageResult applyFlatSybilInvariantDemurrageBigInt(
        BigInteger liquid,
        BigInteger escrowed,
        int demurrageBps
    ) {
        requireNonNegBigInt(liquid, "liquid");
        requireNonNegBigInt(escrowed, "escrowed");
        requireValidBps(demurrageBps, "demurrageBps");
        if (demurrageBps == 0) {
            return new BigDemurrageResult(liquid, escrowed, BigInteger.ZERO, BigInteger.ZERO, BigInteger.ZERO);
        }
        BigInteger burnLiq = mulDivBpsBigInt(liquid, demurrageBps);
        BigInteger burnEsc = mulDivBpsBigInt(escrowed, demurrageBps);
        return new BigDemurrageResult(
            liquid.subtract(burnLiq),
            escrowed.subtract(burnEsc),
            burnLiq,
            burnEsc,
            burnLiq.add(burnEsc)
        );
    }

    /**
     * Applies flat demurrage across a batch of 64-bit accounts, accumulating totals with
     * {@link #satAddI64(long, long)}.
     */
    public static BatchDemurrageResult applyBatchDemurrage(
        List<AccountBalance> accounts,
        int demurrageBps
    ) {
        Objects.requireNonNull(accounts, "kairos-demurrage: accounts must not be null");
        requireValidBps(demurrageBps, "demurrageBps");
        List<DemurrageResult> results = new ArrayList<>(accounts.size());
        long totalNewLiq = 0L;
        long totalNewEsc = 0L;
        long totalBurnLiq = 0L;
        long totalBurnEsc = 0L;
        long totalBurn = 0L;

        for (AccountBalance acct : accounts) {
            Objects.requireNonNull(acct, "kairos-demurrage: account entry must not be null");
            DemurrageResult r = applyFlatSybilInvariantDemurrage(acct.liquid(), acct.escrowed(), demurrageBps);
            results.add(r);
            totalNewLiq = satAddI64(totalNewLiq, r.newLiquid());
            totalNewEsc = satAddI64(totalNewEsc, r.newEscrowed());
            totalBurnLiq = satAddI64(totalBurnLiq, r.burnedLiquid());
            totalBurnEsc = satAddI64(totalBurnEsc, r.burnedEscrowed());
            totalBurn = satAddI64(totalBurn, r.burned());
        }
        return new BatchDemurrageResult(
            Collections.unmodifiableList(results),
            totalNewLiq,
            totalNewEsc,
            totalBurnLiq,
            totalBurnEsc,
            totalBurn
        );
    }

    /**
     * Applies flat demurrage across a batch of arbitrary-precision {@link BigInteger} accounts.
     */
    public static BigBatchDemurrageResult applyBatchDemurrageBigInt(
        List<BigAccountBalance> accounts,
        int demurrageBps
    ) {
        Objects.requireNonNull(accounts, "kairos-demurrage: accounts must not be null");
        requireValidBps(demurrageBps, "demurrageBps");
        List<BigDemurrageResult> results = new ArrayList<>(accounts.size());
        BigInteger totalNewLiq = BigInteger.ZERO;
        BigInteger totalNewEsc = BigInteger.ZERO;
        BigInteger totalBurnLiq = BigInteger.ZERO;
        BigInteger totalBurnEsc = BigInteger.ZERO;
        BigInteger totalBurn = BigInteger.ZERO;

        for (BigAccountBalance acct : accounts) {
            Objects.requireNonNull(acct, "kairos-demurrage: account entry must not be null");
            BigDemurrageResult r = applyFlatSybilInvariantDemurrageBigInt(acct.liquid(), acct.escrowed(), demurrageBps);
            results.add(r);
            totalNewLiq = totalNewLiq.add(r.newLiquid());
            totalNewEsc = totalNewEsc.add(r.newEscrowed());
            totalBurnLiq = totalBurnLiq.add(r.burnedLiquid());
            totalBurnEsc = totalBurnEsc.add(r.burnedEscrowed());
            totalBurn = totalBurn.add(r.burned());
        }
        return new BigBatchDemurrageResult(
            Collections.unmodifiableList(results),
            totalNewLiq,
            totalNewEsc,
            totalBurnLiq,
            totalBurnEsc,
            totalBurn
        );
    }

    /**
     * Evaluates a Sybil split / escrow relocation strategy against a single consolidated balance
     * of identical total wealth and verifies the theoretical rounding bound.
     */
    public static SybilSplitAnalysis analyzeSybilSplit(
        long whaleLiquid,
        long whaleEscrowed,
        List<AccountBalance> splitAccounts,
        int demurrageBps
    ) {
        requireNonNegLong(whaleLiquid, "whaleLiquid");
        requireNonNegLong(whaleEscrowed, "whaleEscrowed");
        Objects.requireNonNull(splitAccounts, "kairos-demurrage: splitAccounts must not be null");
        requireValidBps(demurrageBps, "demurrageBps");

        BigInteger totalWealth = BigInteger.valueOf(whaleLiquid).add(BigInteger.valueOf(whaleEscrowed));
        BigInteger splitWealth = BigInteger.ZERO;
        BigInteger exactSplitBurn = BigInteger.ZERO;
        for (AccountBalance acct : splitAccounts) {
            Objects.requireNonNull(acct, "kairos-demurrage: account entry must not be null");
            splitWealth = splitWealth.add(BigInteger.valueOf(acct.liquid())).add(BigInteger.valueOf(acct.escrowed()));
            BigDemurrageResult br = applyFlatSybilInvariantDemurrageBigInt(
                BigInteger.valueOf(acct.liquid()),
                BigInteger.valueOf(acct.escrowed()),
                demurrageBps
            );
            exactSplitBurn = exactSplitBurn.add(br.burned());
        }
        if (!splitWealth.equals(totalWealth)) {
            throw new IllegalArgumentException(
                "kairos-demurrage: splitAccounts total wealth (" + splitWealth
                    + ") must equal consolidated wealth (" + totalWealth + ")");
        }

        DemurrageResult whale = applyFlatSybilInvariantDemurrage(whaleLiquid, whaleEscrowed, demurrageBps);
        BatchDemurrageResult split = applyBatchDemurrage(splitAccounts, demurrageBps);
        BigInteger idealBurnFloor = mulDivBpsBigInt(totalWealth, demurrageBps);
        BigInteger roundingGap = idealBurnFloor.subtract(exactSplitBurn);
        BigInteger maxGap = (splitAccounts.isEmpty() || demurrageBps == 0)
            ? BigInteger.ZERO
            : BigInteger.valueOf(2L * splitAccounts.size())
                .multiply(BigInteger.valueOf(BPS_DENOMINATOR - gcdInt(demurrageBps, BPS_DENOMINATOR)))
                .divide(BIG_BPS_DENOMINATOR);

        boolean withinBound = roundingGap.signum() >= 0 && roundingGap.compareTo(maxGap) <= 0;
        boolean zeroEvasion = whale.burned() == split.totalBurned();
        return new SybilSplitAnalysis(
            whale,
            split,
            splitAccounts.size(),
            totalWealth,
            idealBurnFloor,
            roundingGap,
            maxGap,
            withinBound,
            zeroEvasion
        );
    }

    private static void check(boolean cond, String msg) {
        if (!cond) {
            throw new AssertionError("KairosDemurrage self-test failed: " + msg);
        }
    }

    private static boolean mustReject(Runnable fn) {
        try {
            fn.run();
            return false;
        } catch (IllegalArgumentException ex) {
            return true;
        }
    }

    /** Runs full built-in conformance self-tests and emits canonical JSON to stdout. */
    public static void main(String[] args) {
        DemurrageResult whale = applyFlatSybilInvariantDemurrage(600_000L, 400_000L, 50);
        check(whale.burnedLiquid() == 3_000L && whale.burnedEscrowed() == 2_000L && whale.burned() == 5_000L, "whale");
        check(whale.newLiquid() == 597_000L && whale.newEscrowed() == 398_000L, "whale post");

        List<AccountBalance> sybilAccounts = new ArrayList<>(10);
        for (int i = 0; i < 10; i++) {
            sybilAccounts.add(new AccountBalance(60_000L, 40_000L));
        }
        BatchDemurrageResult sybil10 = applyBatchDemurrage(sybilAccounts, 50);
        check(sybil10.totalBurned() == 5_000L, "sybil10");

        DemurrageResult escrow100 = applyFlatSybilInvariantDemurrage(0L, 1_000_000L, 50);
        check(escrow100.burned() == 5_000L && escrow100.newEscrowed() == 995_000L, "escrow100");

        DemurrageResult max50 = applyFlatSybilInvariantDemurrage(INT64_MAX, 0L, 50);
        DemurrageResult max1 = applyFlatSybilInvariantDemurrage(INT64_MAX, 0L, 1);
        DemurrageResult max9999 = applyFlatSybilInvariantDemurrage(INT64_MAX, 0L, 9_999);
        DemurrageResult max10000 = applyFlatSybilInvariantDemurrage(INT64_MAX, 0L, 10_000);
        DemurrageResult both5000 = applyFlatSybilInvariantDemurrage(INT64_MAX, INT64_MAX, 5_000);
        DemurrageResult both5001 = applyFlatSybilInvariantDemurrage(INT64_MAX, INT64_MAX, 5_001);

        check(max50.burned() == 46_116_860_184_273_879L, "max50");
        check(max50.newLiquid() == 9_177_255_176_670_501_928L, "max50 newLiquid");
        check(max1.burned() == 922_337_203_685_477L, "max1");
        check(max9999.burned() == 9_222_449_699_651_090_329L, "max9999");
        check(max9999.newLiquid() == 922_337_203_685_478L, "max9999 newLiquid");
        check(max10000.burned() == INT64_MAX && max10000.newLiquid() == 0L, "max10000");
        check(both5000.burned() == 9_223_372_036_854_775_806L, "both5000");
        check(both5001.burned() == INT64_MAX, "both5001 sat");

        // Arbitrary-precision BigInteger verification beyond Long.MAX_VALUE
        BigDemurrageResult big5001 = applyFlatSybilInvariantDemurrageBigInt(
            BigInteger.valueOf(INT64_MAX), BigInteger.valueOf(INT64_MAX), 5_001);
        check(big5001.burned().equals(new BigInteger("9225216711262146762")), "big5001 exact");
        BigInteger huge = BigInteger.ONE.shiftLeft(128);
        BigDemurrageResult hugeRes = applyFlatSybilInvariantDemurrageBigInt(huge, huge, 50);
        check(hugeRes.newLiquid().add(hugeRes.burnedLiquid()).equals(huge), "big128 conservation");

        // Signed 64-bit saturation edge checks
        check(satAddI64(INT64_MAX, 1L) == INT64_MAX, "satAddI64 max");
        check(satAddI64(INT64_MIN, -1L) == INT64_MIN, "satAddI64 min");
        check(satAddI64(INT64_MAX, INT64_MIN) == -1L, "satAddI64 cancel");

        DemurrageResult zeroBps = applyFlatSybilInvariantDemurrage(600_000L, 400_000L, 0);
        DemurrageResult fullBps = applyFlatSybilInvariantDemurrage(600_000L, 400_000L, 10_000);
        check(zeroBps.burned() == 0L && zeroBps.newLiquid() == 600_000L, "zeroBps");
        check(fullBps.burned() == 1_000_000L && fullBps.newLiquid() == 0L && fullBps.newEscrowed() == 0L, "fullBps");

        DemurrageResult odd37Single = applyFlatSybilInvariantDemurrage(999_999L, 1_234_567L, 37);
        List<AccountBalance> odd37Accts = List.of(
            new AccountBalance(333_333L, 411_522L),
            new AccountBalance(333_333L, 411_522L),
            new AccountBalance(333_333L, 411_523L)
        );
        BatchDemurrageResult odd37Split3 = applyBatchDemurrage(odd37Accts, 37);
        check(odd37Single.burned() == 8_266L && odd37Split3.totalBurned() == 8_265L, "odd37");

        List<AccountBalance> advAccts = new ArrayList<>(10);
        for (int i = 0; i < 10; i++) {
            advAccts.add(new AccountBalance(199L, 199L));
        }
        SybilSplitAnalysis adv10 = analyzeSybilSplit(3_980L, 0L, advAccts, 50);
        check(adv10.split().totalBurned() == 0L, "adv10 burn");
        check(adv10.withinRoundingBound() && adv10.roundingGap().equals(BigInteger.valueOf(19L)), "adv10 bound");

        boolean rejectNegLiquid = mustReject(() -> applyFlatSybilInvariantDemurrage(-1L, 0L, 50));
        boolean rejectNegEscrowed = mustReject(() -> applyFlatSybilInvariantDemurrage(0L, -1L, 50));
        boolean rejectBpsNeg = mustReject(() -> applyFlatSybilInvariantDemurrage(1_000L, 0L, -1));
        boolean rejectBpsOver = mustReject(() -> applyFlatSybilInvariantDemurrage(1_000L, 0L, 10_001));
        check(rejectNegLiquid && rejectNegEscrowed && rejectBpsNeg && rejectBpsOver, "rejections");

        String json = "{\"spec\":\"kairos-demurrage-v1\""
            + ",\"bps_denominator\":" + BPS_DENOMINATOR
            + ",\"whale_burned_liquid\":" + whale.burnedLiquid()
            + ",\"whale_burned_escrowed\":" + whale.burnedEscrowed()
            + ",\"whale_burned\":" + whale.burned()
            + ",\"whale_new_liquid\":" + whale.newLiquid()
            + ",\"whale_new_escrowed\":" + whale.newEscrowed()
            + ",\"sybil10_burned_liquid\":" + sybil10.totalBurnedLiquid()
            + ",\"sybil10_burned_escrowed\":" + sybil10.totalBurnedEscrowed()
            + ",\"sybil10_burned\":" + sybil10.totalBurned()
            + ",\"sybil10_new_liquid\":" + sybil10.totalNewLiquid()
            + ",\"sybil10_new_escrowed\":" + sybil10.totalNewEscrowed()
            + ",\"sybil10_evasion_zero\":" + (whale.burned() == sybil10.totalBurned())
            + ",\"escrow100_burned_liquid\":" + escrow100.burnedLiquid()
            + ",\"escrow100_burned_escrowed\":" + escrow100.burnedEscrowed()
            + ",\"escrow100_burned\":" + escrow100.burned()
            + ",\"escrow100_new_escrowed\":" + escrow100.newEscrowed()
            + ",\"i64max_50bps_burned\":" + max50.burned()
            + ",\"i64max_50bps_new_liquid\":" + max50.newLiquid()
            + ",\"i64max_1bps_burned\":" + max1.burned()
            + ",\"i64max_9999bps_burned\":" + max9999.burned()
            + ",\"i64max_9999bps_new_liquid\":" + max9999.newLiquid()
            + ",\"i64max_10000bps_burned\":" + max10000.burned()
            + ",\"i64max_both_5000bps_burned\":" + both5000.burned()
            + ",\"i64max_both_5001bps_sat_burned\":" + both5001.burned()
            + ",\"zero_bps_burned\":" + zeroBps.burned()
            + ",\"full_bps_burned\":" + fullBps.burned()
            + ",\"full_bps_new_liquid\":" + fullBps.newLiquid()
            + ",\"full_bps_new_escrowed\":" + fullBps.newEscrowed()
            + ",\"odd_37bps_single_burned\":" + odd37Single.burned()
            + ",\"odd_37bps_split3_burned\":" + odd37Split3.totalBurned()
            + ",\"odd_adv10_burned\":" + adv10.split().totalBurned()
            + ",\"odd_adv10_bound_ok\":" + (adv10.withinRoundingBound() && adv10.roundingGap().equals(BigInteger.valueOf(19L)))
            + ",\"granularity_50bps\":" + roundingGranularity(50)
            + ",\"granularity_37bps\":" + roundingGranularity(37)
            + ",\"reject_neg_liquid\":" + rejectNegLiquid
            + ",\"reject_neg_escrowed\":" + rejectNegEscrowed
            + ",\"reject_bps_neg\":" + rejectBpsNeg
            + ",\"reject_bps_over\":" + rejectBpsOver
            + "}";

        System.err.println("[JAVA 21] kairos-demurrage v1.0.0 self-tests & canonical conformance PASS");
        System.out.println(json);
    }
}
