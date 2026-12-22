/*
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Kairos Rails Contributors
 *
 * Kairos Demurrage v1.0.0 — Portable ISO C11 Reference Implementation.
 * Zero external dependencies. Compiles cleanly with:
 *   cc -std=c11 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined
 */

#include <inttypes.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#define KAIROS_BPS_DENOMINATOR 10000
#define KAIROS_DEFAULT_DEMURRAGE_BPS 50

typedef enum {
    KAIROS_DEMURRAGE_OK = 0,
    KAIROS_DEMURRAGE_ERR_NULL_ARG = 1,
    KAIROS_DEMURRAGE_ERR_NEGATIVE_BALANCE = 2,
    KAIROS_DEMURRAGE_ERR_INVALID_BPS = 3,
    KAIROS_DEMURRAGE_ERR_WEALTH_MISMATCH = 4
} KairosDemurrageStatus;

typedef struct {
    int64_t liquid;
    int64_t escrowed;
} KairosAccountBalance;

typedef struct {
    int64_t new_liquid;
    int64_t new_escrowed;
    int64_t burned_liquid;
    int64_t burned_escrowed;
    int64_t burned;
} KairosDemurrageResult;

typedef struct {
    int64_t total_new_liquid;
    int64_t total_new_escrowed;
    int64_t total_burned_liquid;
    int64_t total_burned_escrowed;
    int64_t total_burned;
    size_t account_count;
} KairosBatchDemurrageTotals;

typedef struct {
    KairosDemurrageResult whale;
    KairosBatchDemurrageTotals split;
    int64_t ideal_burn_floor;
    int64_t rounding_gap;
    int64_t max_theoretical_gap;
    bool within_rounding_bound;
    bool zero_evasion;
} KairosSybilSplitAnalysis;

/* Portable unsigned 128-bit accumulator for exact wealth conservation checks. */
typedef struct {
    uint64_t hi;
    uint64_t lo;
} KairosU128;

static KairosU128 u128_zero(void) {
    KairosU128 z = {0ULL, 0ULL};
    return z;
}

static KairosU128 u128_add_u64(KairosU128 acc, uint64_t v) {
    uint64_t next_lo = acc.lo + v;
    if (next_lo < acc.lo) {
        acc.hi += 1ULL;
    }
    acc.lo = next_lo;
    return acc;
}

static bool u128_eq(KairosU128 a, KairosU128 b) {
    return a.hi == b.hi && a.lo == b.lo;
}

static int32_t gcd_i32(int32_t a, int32_t b) {
    int32_t x = a;
    int32_t y = b;
    while (y != 0) {
        int32_t t = x % y;
        x = y;
        y = t;
    }
    return x;
}

/* Signed 64-bit saturating addition without signed integer overflow UB. */
static int64_t kairos_sat_add_i64(int64_t a, int64_t b) {
    if (b > 0 && a > INT64_MAX - b) {
        return INT64_MAX;
    }
    if (b < 0 && a < INT64_MIN - b) {
        return INT64_MIN;
    }
    return a + b;
}

/* Overflow-free quotient/remainder basis-point scaling: floor(x * bps / 10000). */
static KairosDemurrageStatus kairos_mul_div_bps(int64_t x, int32_t bps, int64_t *out) {
    if (out == NULL) {
        return KAIROS_DEMURRAGE_ERR_NULL_ARG;
    }
    if (x < 0) {
        return KAIROS_DEMURRAGE_ERR_NEGATIVE_BALANCE;
    }
    if (bps < 0 || bps > KAIROS_BPS_DENOMINATOR) {
        return KAIROS_DEMURRAGE_ERR_INVALID_BPS;
    }
    if (x == 0 || bps == 0) {
        *out = 0;
        return KAIROS_DEMURRAGE_OK;
    }
    if (bps == KAIROS_BPS_DENOMINATOR) {
        *out = x;
        return KAIROS_DEMURRAGE_OK;
    }
    int64_t q = x / KAIROS_BPS_DENOMINATOR;
    int64_t r = x % KAIROS_BPS_DENOMINATOR;
    int64_t b = (int64_t)bps;
    *out = q * b + (r * b) / KAIROS_BPS_DENOMINATOR;
    return KAIROS_DEMURRAGE_OK;
}

static KairosDemurrageStatus kairos_rounding_granularity(int32_t demurrage_bps, int32_t *out) {
    if (out == NULL) {
        return KAIROS_DEMURRAGE_ERR_NULL_ARG;
    }
    if (demurrage_bps < 0 || demurrage_bps > KAIROS_BPS_DENOMINATOR) {
        return KAIROS_DEMURRAGE_ERR_INVALID_BPS;
    }
    if (demurrage_bps == 0) {
        *out = 1;
        return KAIROS_DEMURRAGE_OK;
    }
    *out = KAIROS_BPS_DENOMINATOR / gcd_i32(demurrage_bps, KAIROS_BPS_DENOMINATOR);
    return KAIROS_DEMURRAGE_OK;
}

static KairosDemurrageStatus kairos_apply_flat_sybil_invariant_demurrage(
    int64_t liquid_cents,
    int64_t escrowed_cents,
    int32_t demurrage_bps,
    KairosDemurrageResult *out
) {
    if (out == NULL) {
        return KAIROS_DEMURRAGE_ERR_NULL_ARG;
    }
    if (liquid_cents < 0 || escrowed_cents < 0) {
        return KAIROS_DEMURRAGE_ERR_NEGATIVE_BALANCE;
    }
    if (demurrage_bps < 0 || demurrage_bps > KAIROS_BPS_DENOMINATOR) {
        return KAIROS_DEMURRAGE_ERR_INVALID_BPS;
    }
    if (demurrage_bps == 0) {
        out->new_liquid = liquid_cents;
        out->new_escrowed = escrowed_cents;
        out->burned_liquid = 0;
        out->burned_escrowed = 0;
        out->burned = 0;
        return KAIROS_DEMURRAGE_OK;
    }
    int64_t burn_liq = 0;
    int64_t burn_esc = 0;
    KairosDemurrageStatus st = kairos_mul_div_bps(liquid_cents, demurrage_bps, &burn_liq);
    if (st != KAIROS_DEMURRAGE_OK) {
        return st;
    }
    st = kairos_mul_div_bps(escrowed_cents, demurrage_bps, &burn_esc);
    if (st != KAIROS_DEMURRAGE_OK) {
        return st;
    }
    out->new_liquid = liquid_cents - burn_liq;
    out->new_escrowed = escrowed_cents - burn_esc;
    out->burned_liquid = burn_liq;
    out->burned_escrowed = burn_esc;
    out->burned = kairos_sat_add_i64(burn_liq, burn_esc);
    return KAIROS_DEMURRAGE_OK;
}

static KairosDemurrageStatus kairos_apply_batch_demurrage(
    const KairosAccountBalance *accounts,
    size_t count,
    int32_t demurrage_bps,
    KairosDemurrageResult *per_account_out,
    KairosBatchDemurrageTotals *totals_out
) {
    if (totals_out == NULL) {
        return KAIROS_DEMURRAGE_ERR_NULL_ARG;
    }
    if (count > 0 && accounts == NULL) {
        return KAIROS_DEMURRAGE_ERR_NULL_ARG;
    }
    if (demurrage_bps < 0 || demurrage_bps > KAIROS_BPS_DENOMINATOR) {
        return KAIROS_DEMURRAGE_ERR_INVALID_BPS;
    }

    KairosBatchDemurrageTotals totals = {0, 0, 0, 0, 0, count};
    for (size_t i = 0; i < count; ++i) {
        KairosDemurrageResult r = {0, 0, 0, 0, 0};
        KairosDemurrageStatus st = kairos_apply_flat_sybil_invariant_demurrage(
            accounts[i].liquid,
            accounts[i].escrowed,
            demurrage_bps,
            &r
        );
        if (st != KAIROS_DEMURRAGE_OK) {
            return st;
        }
        if (per_account_out != NULL) {
            per_account_out[i] = r;
        }
        totals.total_new_liquid = kairos_sat_add_i64(totals.total_new_liquid, r.new_liquid);
        totals.total_new_escrowed = kairos_sat_add_i64(totals.total_new_escrowed, r.new_escrowed);
        totals.total_burned_liquid = kairos_sat_add_i64(totals.total_burned_liquid, r.burned_liquid);
        totals.total_burned_escrowed = kairos_sat_add_i64(totals.total_burned_escrowed, r.burned_escrowed);
        totals.total_burned = kairos_sat_add_i64(totals.total_burned, r.burned);
    }

    *totals_out = totals;
    return KAIROS_DEMURRAGE_OK;
}

static KairosDemurrageStatus kairos_analyze_sybil_split(
    int64_t whale_liquid,
    int64_t whale_escrowed,
    const KairosAccountBalance *split_accounts,
    size_t count,
    int32_t demurrage_bps,
    KairosSybilSplitAnalysis *out
) {
    if (out == NULL) {
        return KAIROS_DEMURRAGE_ERR_NULL_ARG;
    }
    if (count > 0 && split_accounts == NULL) {
        return KAIROS_DEMURRAGE_ERR_NULL_ARG;
    }
    if (whale_liquid < 0 || whale_escrowed < 0) {
        return KAIROS_DEMURRAGE_ERR_NEGATIVE_BALANCE;
    }
    if (demurrage_bps < 0 || demurrage_bps > KAIROS_BPS_DENOMINATOR) {
        return KAIROS_DEMURRAGE_ERR_INVALID_BPS;
    }

    KairosU128 whale_wealth = u128_add_u64(u128_add_u64(u128_zero(), (uint64_t)whale_liquid), (uint64_t)whale_escrowed);
    KairosU128 split_wealth = u128_zero();
    for (size_t i = 0; i < count; ++i) {
        if (split_accounts[i].liquid < 0 || split_accounts[i].escrowed < 0) {
            return KAIROS_DEMURRAGE_ERR_NEGATIVE_BALANCE;
        }
        split_wealth = u128_add_u64(split_wealth, (uint64_t)split_accounts[i].liquid);
        split_wealth = u128_add_u64(split_wealth, (uint64_t)split_accounts[i].escrowed);
    }
    if (!u128_eq(whale_wealth, split_wealth)) {
        return KAIROS_DEMURRAGE_ERR_WEALTH_MISMATCH;
    }

    KairosDemurrageResult whale = {0, 0, 0, 0, 0};
    KairosDemurrageStatus st = kairos_apply_flat_sybil_invariant_demurrage(
        whale_liquid, whale_escrowed, demurrage_bps, &whale);
    if (st != KAIROS_DEMURRAGE_OK) {
        return st;
    }

    KairosBatchDemurrageTotals split = {0, 0, 0, 0, 0, 0};
    st = kairos_apply_batch_demurrage(split_accounts, count, demurrage_bps, NULL, &split);
    if (st != KAIROS_DEMURRAGE_OK) {
        return st;
    }

    int64_t total_wealth_i64 = kairos_sat_add_i64(whale_liquid, whale_escrowed);
    int64_t ideal_burn_floor = 0;
    st = kairos_mul_div_bps(total_wealth_i64, demurrage_bps, &ideal_burn_floor);
    if (st != KAIROS_DEMURRAGE_OK) {
        return st;
    }

    int64_t rounding_gap = ideal_burn_floor - split.total_burned;
    int64_t max_gap = 0;
    if (count > 0 && demurrage_bps > 0) {
        int32_t g = gcd_i32(demurrage_bps, KAIROS_BPS_DENOMINATOR);
        int64_t k2 = (int64_t)count * 2;
        int64_t num_factor = (int64_t)(KAIROS_BPS_DENOMINATOR - g);
        int64_t q = k2 / KAIROS_BPS_DENOMINATOR;
        int64_t r = k2 % KAIROS_BPS_DENOMINATOR;
        max_gap = q * num_factor + (r * num_factor) / KAIROS_BPS_DENOMINATOR;
    }

    out->whale = whale;
    out->split = split;
    out->ideal_burn_floor = ideal_burn_floor;
    out->rounding_gap = rounding_gap;
    out->max_theoretical_gap = max_gap;
    out->within_rounding_bound = (rounding_gap >= 0 && rounding_gap <= max_gap);
    out->zero_evasion = (whale.burned == split.total_burned);
    return KAIROS_DEMURRAGE_OK;
}

static void must_check(bool cond, const char *msg) {
    if (!cond) {
        fprintf(stderr, "C11 kairos-demurrage self-test failed: %s\n", msg);
        exit(1);
    }
}

int main(void) {
    KairosDemurrageResult whale = {0, 0, 0, 0, 0};
    must_check(kairos_apply_flat_sybil_invariant_demurrage(600000, 400000, 50, &whale) == KAIROS_DEMURRAGE_OK, "whale");
    must_check(whale.burned_liquid == 3000 && whale.burned_escrowed == 2000 && whale.burned == 5000, "whale vals");
    must_check(whale.new_liquid == 597000 && whale.new_escrowed == 398000, "whale post");

    KairosAccountBalance sybil_accts[10] = {
        {60000, 40000}, {60000, 40000}, {60000, 40000}, {60000, 40000}, {60000, 40000},
        {60000, 40000}, {60000, 40000}, {60000, 40000}, {60000, 40000}, {60000, 40000}
    };
    KairosDemurrageResult sybil_per[10] = {{0}};
    KairosBatchDemurrageTotals sybil10 = {0, 0, 0, 0, 0, 0};
    must_check(kairos_apply_batch_demurrage(sybil_accts, 10, 50, sybil_per, &sybil10) == KAIROS_DEMURRAGE_OK, "sybil10");
    must_check(sybil10.total_burned == 5000 && sybil_per[0].burned == 500, "sybil10 vals");

    KairosDemurrageResult escrow100 = {0, 0, 0, 0, 0};
    must_check(kairos_apply_flat_sybil_invariant_demurrage(0, 1000000, 50, &escrow100) == KAIROS_DEMURRAGE_OK, "escrow100");
    must_check(escrow100.burned == 5000 && escrow100.new_escrowed == 995000, "escrow100 vals");

    KairosDemurrageResult max50 = {0, 0, 0, 0, 0};
    KairosDemurrageResult max1 = {0, 0, 0, 0, 0};
    KairosDemurrageResult max9999 = {0, 0, 0, 0, 0};
    KairosDemurrageResult max10000 = {0, 0, 0, 0, 0};
    KairosDemurrageResult both5000 = {0, 0, 0, 0, 0};
    KairosDemurrageResult both5001 = {0, 0, 0, 0, 0};

    must_check(kairos_apply_flat_sybil_invariant_demurrage(INT64_MAX, 0, 50, &max50) == KAIROS_DEMURRAGE_OK, "max50");
    must_check(kairos_apply_flat_sybil_invariant_demurrage(INT64_MAX, 0, 1, &max1) == KAIROS_DEMURRAGE_OK, "max1");
    must_check(kairos_apply_flat_sybil_invariant_demurrage(INT64_MAX, 0, 9999, &max9999) == KAIROS_DEMURRAGE_OK, "max9999");
    must_check(kairos_apply_flat_sybil_invariant_demurrage(INT64_MAX, 0, 10000, &max10000) == KAIROS_DEMURRAGE_OK, "max10000");
    must_check(kairos_apply_flat_sybil_invariant_demurrage(INT64_MAX, INT64_MAX, 5000, &both5000) == KAIROS_DEMURRAGE_OK, "both5000");
    must_check(kairos_apply_flat_sybil_invariant_demurrage(INT64_MAX, INT64_MAX, 5001, &both5001) == KAIROS_DEMURRAGE_OK, "both5001");

    must_check(max50.burned == INT64_C(46116860184273879), "max50 burn");
    must_check(max50.new_liquid == INT64_C(9177255176670501928), "max50 new");
    must_check(max1.burned == INT64_C(922337203685477), "max1 burn");
    must_check(max9999.burned == INT64_C(9222449699651090329), "max9999 burn");
    must_check(max9999.new_liquid == INT64_C(922337203685478), "max9999 new");
    must_check(max10000.burned == INT64_MAX && max10000.new_liquid == 0, "max10000");
    must_check(both5000.burned == INT64_C(9223372036854775806), "both5000");
    must_check(both5001.burned == INT64_MAX, "both5001 sat");

    must_check(kairos_sat_add_i64(INT64_MAX, 1) == INT64_MAX, "sat max");
    must_check(kairos_sat_add_i64(INT64_MIN, -1) == INT64_MIN, "sat min");
    must_check(kairos_sat_add_i64(INT64_MAX, INT64_MIN) == -1, "sat cancel");

    KairosDemurrageResult zero_bps = {0, 0, 0, 0, 0};
    KairosDemurrageResult full_bps = {0, 0, 0, 0, 0};
    must_check(kairos_apply_flat_sybil_invariant_demurrage(600000, 400000, 0, &zero_bps) == KAIROS_DEMURRAGE_OK, "zero_bps");
    must_check(kairos_apply_flat_sybil_invariant_demurrage(600000, 400000, 10000, &full_bps) == KAIROS_DEMURRAGE_OK, "full_bps");
    must_check(zero_bps.burned == 0 && full_bps.burned == 1000000, "boundary rates");

    KairosDemurrageResult odd37_single = {0, 0, 0, 0, 0};
    must_check(kairos_apply_flat_sybil_invariant_demurrage(999999, 1234567, 37, &odd37_single) == KAIROS_DEMURRAGE_OK, "odd37");
    KairosAccountBalance odd37_accts[3] = {
        {333333, 411522}, {333333, 411522}, {333333, 411523}
    };
    KairosBatchDemurrageTotals odd37_split3 = {0, 0, 0, 0, 0, 0};
    must_check(kairos_apply_batch_demurrage(odd37_accts, 3, 37, NULL, &odd37_split3) == KAIROS_DEMURRAGE_OK, "odd37_split3");
    must_check(odd37_single.burned == 8266 && odd37_split3.total_burned == 8265, "odd37 vals");

    KairosAccountBalance adv_accts[10] = {
        {199, 199}, {199, 199}, {199, 199}, {199, 199}, {199, 199},
        {199, 199}, {199, 199}, {199, 199}, {199, 199}, {199, 199}
    };
    KairosSybilSplitAnalysis adv10 = {{0}, {0}, 0, 0, 0, false, false};
    must_check(kairos_analyze_sybil_split(3980, 0, adv_accts, 10, 50, &adv10) == KAIROS_DEMURRAGE_OK, "adv10");
    must_check(adv10.split.total_burned == 0 && adv10.within_rounding_bound && adv10.rounding_gap == 19, "adv10 bound");

    int32_t gran50 = 0;
    int32_t gran37 = 0;
    must_check(kairos_rounding_granularity(50, &gran50) == KAIROS_DEMURRAGE_OK && gran50 == 200, "gran50");
    must_check(kairos_rounding_granularity(37, &gran37) == KAIROS_DEMURRAGE_OK && gran37 == 10000, "gran37");

    KairosDemurrageResult dummy = {0, 0, 0, 0, 0};
    bool reject_neg_liquid = (kairos_apply_flat_sybil_invariant_demurrage(-1, 0, 50, &dummy) == KAIROS_DEMURRAGE_ERR_NEGATIVE_BALANCE);
    bool reject_neg_escrowed = (kairos_apply_flat_sybil_invariant_demurrage(0, -1, 50, &dummy) == KAIROS_DEMURRAGE_ERR_NEGATIVE_BALANCE);
    bool reject_bps_neg = (kairos_apply_flat_sybil_invariant_demurrage(1000, 0, -1, &dummy) == KAIROS_DEMURRAGE_ERR_INVALID_BPS);
    bool reject_bps_over = (kairos_apply_flat_sybil_invariant_demurrage(1000, 0, 10001, &dummy) == KAIROS_DEMURRAGE_ERR_INVALID_BPS);
    must_check(reject_neg_liquid && reject_neg_escrowed && reject_bps_neg && reject_bps_over, "rejections");

    KairosSybilSplitAnalysis bad_split = {{0}, {0}, 0, 0, 0, false, false};
    must_check(kairos_analyze_sybil_split(999, 0, adv_accts, 10, 50, &bad_split) == KAIROS_DEMURRAGE_ERR_WEALTH_MISMATCH, "mismatch");

    fprintf(stderr, "[ISO C11] kairos-demurrage v1.0.0 self-tests & canonical conformance PASS\n");
    printf(
        "{\"spec\":\"kairos-demurrage-v1\""
        ",\"bps_denominator\":%d"
        ",\"whale_burned_liquid\":%" PRId64
        ",\"whale_burned_escrowed\":%" PRId64
        ",\"whale_burned\":%" PRId64
        ",\"whale_new_liquid\":%" PRId64
        ",\"whale_new_escrowed\":%" PRId64
        ",\"sybil10_burned_liquid\":%" PRId64
        ",\"sybil10_burned_escrowed\":%" PRId64
        ",\"sybil10_burned\":%" PRId64
        ",\"sybil10_new_liquid\":%" PRId64
        ",\"sybil10_new_escrowed\":%" PRId64
        ",\"sybil10_evasion_zero\":%s"
        ",\"escrow100_burned_liquid\":%" PRId64
        ",\"escrow100_burned_escrowed\":%" PRId64
        ",\"escrow100_burned\":%" PRId64
        ",\"escrow100_new_escrowed\":%" PRId64
        ",\"i64max_50bps_burned\":%" PRId64
        ",\"i64max_50bps_new_liquid\":%" PRId64
        ",\"i64max_1bps_burned\":%" PRId64
        ",\"i64max_9999bps_burned\":%" PRId64
        ",\"i64max_9999bps_new_liquid\":%" PRId64
        ",\"i64max_10000bps_burned\":%" PRId64
        ",\"i64max_both_5000bps_burned\":%" PRId64
        ",\"i64max_both_5001bps_sat_burned\":%" PRId64
        ",\"zero_bps_burned\":%" PRId64
        ",\"full_bps_burned\":%" PRId64
        ",\"full_bps_new_liquid\":%" PRId64
        ",\"full_bps_new_escrowed\":%" PRId64
        ",\"odd_37bps_single_burned\":%" PRId64
        ",\"odd_37bps_split3_burned\":%" PRId64
        ",\"odd_adv10_burned\":%" PRId64
        ",\"odd_adv10_bound_ok\":%s"
        ",\"granularity_50bps\":%" PRId32
        ",\"granularity_37bps\":%" PRId32
        ",\"reject_neg_liquid\":%s"
        ",\"reject_neg_escrowed\":%s"
        ",\"reject_bps_neg\":%s"
        ",\"reject_bps_over\":%s}\n",
        KAIROS_BPS_DENOMINATOR,
        whale.burned_liquid,
        whale.burned_escrowed,
        whale.burned,
        whale.new_liquid,
        whale.new_escrowed,
        sybil10.total_burned_liquid,
        sybil10.total_burned_escrowed,
        sybil10.total_burned,
        sybil10.total_new_liquid,
        sybil10.total_new_escrowed,
        (whale.burned == sybil10.total_burned) ? "true" : "false",
        escrow100.burned_liquid,
        escrow100.burned_escrowed,
        escrow100.burned,
        escrow100.new_escrowed,
        max50.burned,
        max50.new_liquid,
        max1.burned,
        max9999.burned,
        max9999.new_liquid,
        max10000.burned,
        both5000.burned,
        both5001.burned,
        zero_bps.burned,
        full_bps.burned,
        full_bps.new_liquid,
        full_bps.new_escrowed,
        odd37_single.burned,
        odd37_split3.total_burned,
        adv10.split.total_burned,
        (adv10.within_rounding_bound && adv10.rounding_gap == 19) ? "true" : "false",
        gran50,
        gran37,
        reject_neg_liquid ? "true" : "false",
        reject_neg_escrowed ? "true" : "false",
        reject_bps_neg ? "true" : "false",
        reject_bps_over ? "true" : "false"
    );
    return 0;
}
