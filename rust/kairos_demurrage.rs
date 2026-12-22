// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Kairos Rails Contributors
//
// Kairos Demurrage v1.0.0 — Zero-Dependency Rust Reference Implementation.
// Compiles cleanly with zero external crates under:
//   rustc --test -D warnings rust/kairos_demurrage.rs
//   rustc -O -D warnings rust/kairos_demurrage.rs

use std::error::Error;
use std::fmt;

pub const BPS_DENOMINATOR: i64 = 10_000;
pub const BPS_DENOMINATOR_I32: i32 = 10_000;
pub const DEFAULT_DEMURRAGE_BPS: i32 = 50;
pub const INT64_MAX: i64 = i64::MAX;
pub const INT64_MIN: i64 = i64::MIN;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DemurrageError {
    NegativeBalance,
    InvalidBps,
    WealthMismatch,
}

impl fmt::Display for DemurrageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DemurrageError::NegativeBalance => {
                write!(f, "kairos-demurrage: balance must be non-negative")
            }
            DemurrageError::InvalidBps => {
                write!(f, "kairos-demurrage: demurrage_bps must be in [0, 10000]")
            }
            DemurrageError::WealthMismatch => {
                write!(
                    f,
                    "kairos-demurrage: split total wealth does not equal consolidated wealth"
                )
            }
        }
    }
}

impl Error for DemurrageError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AccountBalance {
    pub liquid: i64,
    pub escrowed: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DemurrageResult {
    pub new_liquid: i64,
    pub new_escrowed: i64,
    pub burned_liquid: i64,
    pub burned_escrowed: i64,
    pub burned: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DemurrageResultU128 {
    pub new_liquid: u128,
    pub new_escrowed: u128,
    pub burned_liquid: u128,
    pub burned_escrowed: u128,
    pub burned: u128,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BatchDemurrageResult {
    pub accounts: Vec<DemurrageResult>,
    pub total_new_liquid: i64,
    pub total_new_escrowed: i64,
    pub total_burned_liquid: i64,
    pub total_burned_escrowed: i64,
    pub total_burned: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SybilSplitAnalysis {
    pub whale: DemurrageResult,
    pub split: BatchDemurrageResult,
    pub account_count: usize,
    pub total_wealth: u128,
    pub ideal_burn_floor: u128,
    pub rounding_gap: u128,
    pub max_theoretical_gap: u128,
    pub within_rounding_bound: bool,
    pub zero_evasion: bool,
}

fn gcd_i32(mut a: i32, mut b: i32) -> i32 {
    while b != 0 {
        let t = a % b;
        a = b;
        b = t;
    }
    a
}

pub const fn sat_add_i64(a: i64, b: i64) -> i64 {
    a.saturating_add(b)
}

pub fn mul_div_bps(x: i64, bps: i32) -> Result<i64, DemurrageError> {
    if x < 0 {
        return Err(DemurrageError::NegativeBalance);
    }
    if !(0..=BPS_DENOMINATOR_I32).contains(&bps) {
        return Err(DemurrageError::InvalidBps);
    }
    if x == 0 || bps == 0 {
        return Ok(0);
    }
    if bps == BPS_DENOMINATOR_I32 {
        return Ok(x);
    }
    let q = x / BPS_DENOMINATOR;
    let r = x % BPS_DENOMINATOR;
    let b = bps as i64;
    Ok(q * b + (r * b) / BPS_DENOMINATOR)
}

pub fn mul_div_bps_u128(x: u128, bps: i32) -> Result<u128, DemurrageError> {
    if !(0..=BPS_DENOMINATOR_I32).contains(&bps) {
        return Err(DemurrageError::InvalidBps);
    }
    if x == 0 || bps == 0 {
        return Ok(0);
    }
    if bps == BPS_DENOMINATOR_I32 {
        return Ok(x);
    }
    let denom = BPS_DENOMINATOR as u128;
    let b = bps as u128;
    Ok((x / denom) * b + ((x % denom) * b) / denom)
}

pub fn rounding_granularity(demurrage_bps: i32) -> Result<i32, DemurrageError> {
    if !(0..=BPS_DENOMINATOR_I32).contains(&demurrage_bps) {
        return Err(DemurrageError::InvalidBps);
    }
    if demurrage_bps == 0 {
        return Ok(1);
    }
    Ok(BPS_DENOMINATOR_I32 / gcd_i32(demurrage_bps, BPS_DENOMINATOR_I32))
}

pub fn apply_flat_sybil_invariant_demurrage(
    liquid_cents: i64,
    escrowed_cents: i64,
    demurrage_bps: i32,
) -> Result<DemurrageResult, DemurrageError> {
    if liquid_cents < 0 || escrowed_cents < 0 {
        return Err(DemurrageError::NegativeBalance);
    }
    if !(0..=BPS_DENOMINATOR_I32).contains(&demurrage_bps) {
        return Err(DemurrageError::InvalidBps);
    }
    if demurrage_bps == 0 {
        return Ok(DemurrageResult {
            new_liquid: liquid_cents,
            new_escrowed: escrowed_cents,
            burned_liquid: 0,
            burned_escrowed: 0,
            burned: 0,
        });
    }
    let burn_liq = mul_div_bps(liquid_cents, demurrage_bps)?;
    let burn_esc = mul_div_bps(escrowed_cents, demurrage_bps)?;
    Ok(DemurrageResult {
        new_liquid: liquid_cents - burn_liq,
        new_escrowed: escrowed_cents - burn_esc,
        burned_liquid: burn_liq,
        burned_escrowed: burn_esc,
        burned: sat_add_i64(burn_liq, burn_esc),
    })
}

pub fn apply_flat_sybil_invariant_demurrage_u128(
    liquid: u128,
    escrowed: u128,
    demurrage_bps: i32,
) -> Result<DemurrageResultU128, DemurrageError> {
    if !(0..=BPS_DENOMINATOR_I32).contains(&demurrage_bps) {
        return Err(DemurrageError::InvalidBps);
    }
    if demurrage_bps == 0 {
        return Ok(DemurrageResultU128 {
            new_liquid: liquid,
            new_escrowed: escrowed,
            burned_liquid: 0,
            burned_escrowed: 0,
            burned: 0,
        });
    }
    let burn_liq = mul_div_bps_u128(liquid, demurrage_bps)?;
    let burn_esc = mul_div_bps_u128(escrowed, demurrage_bps)?;
    Ok(DemurrageResultU128 {
        new_liquid: liquid - burn_liq,
        new_escrowed: escrowed - burn_esc,
        burned_liquid: burn_liq,
        burned_escrowed: burn_esc,
        burned: burn_liq.saturating_add(burn_esc),
    })
}

pub fn apply_batch_demurrage(
    accounts: &[AccountBalance],
    demurrage_bps: i32,
) -> Result<BatchDemurrageResult, DemurrageError> {
    if !(0..=BPS_DENOMINATOR_I32).contains(&demurrage_bps) {
        return Err(DemurrageError::InvalidBps);
    }
    let mut results = Vec::with_capacity(accounts.len());
    let mut total_new_liquid: i64 = 0;
    let mut total_new_escrowed: i64 = 0;
    let mut total_burned_liquid: i64 = 0;
    let mut total_burned_escrowed: i64 = 0;
    let mut total_burned: i64 = 0;

    for acct in accounts {
        let r = apply_flat_sybil_invariant_demurrage(acct.liquid, acct.escrowed, demurrage_bps)?;
        results.push(r);
        total_new_liquid = sat_add_i64(total_new_liquid, r.new_liquid);
        total_new_escrowed = sat_add_i64(total_new_escrowed, r.new_escrowed);
        total_burned_liquid = sat_add_i64(total_burned_liquid, r.burned_liquid);
        total_burned_escrowed = sat_add_i64(total_burned_escrowed, r.burned_escrowed);
        total_burned = sat_add_i64(total_burned, r.burned);
    }

    Ok(BatchDemurrageResult {
        accounts: results,
        total_new_liquid,
        total_new_escrowed,
        total_burned_liquid,
        total_burned_escrowed,
        total_burned,
    })
}

pub fn analyze_sybil_split(
    whale_liquid: i64,
    whale_escrowed: i64,
    split_accounts: &[AccountBalance],
    demurrage_bps: i32,
) -> Result<SybilSplitAnalysis, DemurrageError> {
    if whale_liquid < 0 || whale_escrowed < 0 {
        return Err(DemurrageError::NegativeBalance);
    }
    if !(0..=BPS_DENOMINATOR_I32).contains(&demurrage_bps) {
        return Err(DemurrageError::InvalidBps);
    }

    let total_wealth: u128 = (whale_liquid as u128) + (whale_escrowed as u128);
    let mut split_wealth: u128 = 0;
    let mut exact_split_burn: u128 = 0;
    for acct in split_accounts {
        if acct.liquid < 0 || acct.escrowed < 0 {
            return Err(DemurrageError::NegativeBalance);
        }
        split_wealth += (acct.liquid as u128) + (acct.escrowed as u128);
        let br = apply_flat_sybil_invariant_demurrage_u128(
            acct.liquid as u128,
            acct.escrowed as u128,
            demurrage_bps,
        )?;
        exact_split_burn += br.burned;
    }
    if split_wealth != total_wealth {
        return Err(DemurrageError::WealthMismatch);
    }

    let whale = apply_flat_sybil_invariant_demurrage(whale_liquid, whale_escrowed, demurrage_bps)?;
    let split = apply_batch_demurrage(split_accounts, demurrage_bps)?;
    let ideal_burn_floor = mul_div_bps_u128(total_wealth, demurrage_bps)?;
    let rounding_gap = ideal_burn_floor - exact_split_burn;

    let max_theoretical_gap: u128 = if split_accounts.is_empty() || demurrage_bps == 0 {
        0
    } else {
        let g = gcd_i32(demurrage_bps, BPS_DENOMINATOR_I32) as u128;
        let k2 = (split_accounts.len() as u128) * 2;
        (k2 * ((BPS_DENOMINATOR as u128) - g)) / (BPS_DENOMINATOR as u128)
    };

    let within_rounding_bound = rounding_gap <= max_theoretical_gap;
    let zero_evasion = whale.burned == split.total_burned;

    Ok(SybilSplitAnalysis {
        whale,
        split,
        account_count: split_accounts.len(),
        total_wealth,
        ideal_burn_floor,
        rounding_gap,
        max_theoretical_gap,
        within_rounding_bound,
        zero_evasion,
    })
}

fn main() {
    let whale = apply_flat_sybil_invariant_demurrage(600_000, 400_000, DEFAULT_DEMURRAGE_BPS).unwrap();
    let sybil_accts = vec![
        AccountBalance {
            liquid: 60_000,
            escrowed: 40_000,
        };
        10
    ];
    let sybil10 = apply_batch_demurrage(&sybil_accts, DEFAULT_DEMURRAGE_BPS).unwrap();
    let escrow100 = apply_flat_sybil_invariant_demurrage(0, 1_000_000, DEFAULT_DEMURRAGE_BPS).unwrap();

    let max50 = apply_flat_sybil_invariant_demurrage(INT64_MAX, 0, 50).unwrap();
    let max1 = apply_flat_sybil_invariant_demurrage(INT64_MAX, 0, 1).unwrap();
    let max9999 = apply_flat_sybil_invariant_demurrage(INT64_MAX, 0, 9_999).unwrap();
    let max10000 = apply_flat_sybil_invariant_demurrage(INT64_MAX, 0, 10_000).unwrap();
    let both5000 = apply_flat_sybil_invariant_demurrage(INT64_MAX, INT64_MAX, 5_000).unwrap();
    let both5001 = apply_flat_sybil_invariant_demurrage(INT64_MAX, INT64_MAX, 5_001).unwrap();

    let zero_bps = apply_flat_sybil_invariant_demurrage(600_000, 400_000, 0).unwrap();
    let full_bps = apply_flat_sybil_invariant_demurrage(600_000, 400_000, 10_000).unwrap();

    let odd37_single = apply_flat_sybil_invariant_demurrage(999_999, 1_234_567, 37).unwrap();
    let odd37_split3 = apply_batch_demurrage(
        &[
            AccountBalance {
                liquid: 333_333,
                escrowed: 411_522,
            },
            AccountBalance {
                liquid: 333_333,
                escrowed: 411_522,
            },
            AccountBalance {
                liquid: 333_333,
                escrowed: 411_523,
            },
        ],
        37,
    )
    .unwrap();

    let adv_accts = vec![
        AccountBalance {
            liquid: 199,
            escrowed: 199,
        };
        10
    ];
    let adv10 = analyze_sybil_split(3_980, 0, &adv_accts, 50).unwrap();
    assert_eq!(adv10.account_count, 10);
    assert_eq!(adv10.total_wealth, 3_980);
    assert_eq!(adv10.ideal_burn_floor, 19);
    assert_eq!(adv10.whale.burned, 19);
    assert!(!adv10.zero_evasion);
    assert_eq!(sat_add_i64(INT64_MIN, -1), INT64_MIN);

    let gran50 = rounding_granularity(50).unwrap();
    let gran37 = rounding_granularity(37).unwrap();

    let reject_neg_liquid = apply_flat_sybil_invariant_demurrage(-1, 0, 50).is_err();
    let reject_neg_escrowed = apply_flat_sybil_invariant_demurrage(0, -1, 50).is_err();
    let reject_bps_neg = apply_flat_sybil_invariant_demurrage(1_000, 0, -1).is_err();
    let reject_bps_over = apply_flat_sybil_invariant_demurrage(1_000, 0, 10_001).is_err();

    eprintln!("[RUST] kairos-demurrage v1.0.0 canonical conformance PASS");
    println!(
        "{{\"spec\":\"kairos-demurrage-v1\"\
        ,\"bps_denominator\":{}\
        ,\"whale_burned_liquid\":{}\
        ,\"whale_burned_escrowed\":{}\
        ,\"whale_burned\":{}\
        ,\"whale_new_liquid\":{}\
        ,\"whale_new_escrowed\":{}\
        ,\"sybil10_burned_liquid\":{}\
        ,\"sybil10_burned_escrowed\":{}\
        ,\"sybil10_burned\":{}\
        ,\"sybil10_new_liquid\":{}\
        ,\"sybil10_new_escrowed\":{}\
        ,\"sybil10_evasion_zero\":{}\
        ,\"escrow100_burned_liquid\":{}\
        ,\"escrow100_burned_escrowed\":{}\
        ,\"escrow100_burned\":{}\
        ,\"escrow100_new_escrowed\":{}\
        ,\"i64max_50bps_burned\":{}\
        ,\"i64max_50bps_new_liquid\":{}\
        ,\"i64max_1bps_burned\":{}\
        ,\"i64max_9999bps_burned\":{}\
        ,\"i64max_9999bps_new_liquid\":{}\
        ,\"i64max_10000bps_burned\":{}\
        ,\"i64max_both_5000bps_burned\":{}\
        ,\"i64max_both_5001bps_sat_burned\":{}\
        ,\"zero_bps_burned\":{}\
        ,\"full_bps_burned\":{}\
        ,\"full_bps_new_liquid\":{}\
        ,\"full_bps_new_escrowed\":{}\
        ,\"odd_37bps_single_burned\":{}\
        ,\"odd_37bps_split3_burned\":{}\
        ,\"odd_adv10_burned\":{}\
        ,\"odd_adv10_bound_ok\":{}\
        ,\"granularity_50bps\":{}\
        ,\"granularity_37bps\":{}\
        ,\"reject_neg_liquid\":{}\
        ,\"reject_neg_escrowed\":{}\
        ,\"reject_bps_neg\":{}\
        ,\"reject_bps_over\":{}}}",
        BPS_DENOMINATOR,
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
        whale.burned == sybil10.total_burned,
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
        adv10.within_rounding_bound && adv10.rounding_gap == 19,
        gran50,
        gran37,
        reject_neg_liquid,
        reject_neg_escrowed,
        reject_bps_neg,
        reject_bps_over,
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whale_sybil_escrow_invariance() {
        let whale = apply_flat_sybil_invariant_demurrage(600_000, 400_000, 50).unwrap();
        assert_eq!(whale.burned_liquid, 3_000);
        assert_eq!(whale.burned_escrowed, 2_000);
        assert_eq!(whale.burned, 5_000);
        assert_eq!(whale.new_liquid, 597_000);
        assert_eq!(whale.new_escrowed, 398_000);

        let sybil = vec![
            AccountBalance {
                liquid: 60_000,
                escrowed: 40_000,
            };
            10
        ];
        let analysis = analyze_sybil_split(600_000, 400_000, &sybil, 50).unwrap();
        assert!(analysis.zero_evasion);
        assert!(analysis.within_rounding_bound);
        assert_eq!(analysis.rounding_gap, 0);
        assert_eq!(analysis.split.total_burned, 5_000);

        let escrow = apply_flat_sybil_invariant_demurrage(0, 1_000_000, 50).unwrap();
        assert_eq!(escrow.burned, 5_000);
        assert_eq!(escrow.new_escrowed, 995_000);
    }

    #[test]
    fn int64_max_and_u128_overflow_free() {
        let max50 = apply_flat_sybil_invariant_demurrage(INT64_MAX, 0, 50).unwrap();
        assert_eq!(max50.burned, 46_116_860_184_273_879);
        assert_eq!(max50.new_liquid, 9_177_255_176_670_501_928);

        let max9999 = apply_flat_sybil_invariant_demurrage(INT64_MAX, 0, 9_999).unwrap();
        assert_eq!(max9999.burned, 9_222_449_699_651_090_329);
        assert_eq!(max9999.new_liquid, 922_337_203_685_478);

        let both5000 = apply_flat_sybil_invariant_demurrage(INT64_MAX, INT64_MAX, 5_000).unwrap();
        assert_eq!(both5000.burned, 9_223_372_036_854_775_806);

        let both5001 = apply_flat_sybil_invariant_demurrage(INT64_MAX, INT64_MAX, 5_001).unwrap();
        assert_eq!(both5001.burned, INT64_MAX);

        let exact5001 =
            apply_flat_sybil_invariant_demurrage_u128(INT64_MAX as u128, INT64_MAX as u128, 5_001)
                .unwrap();
        assert_eq!(exact5001.burned, 9_225_216_711_262_146_762);

        assert_eq!(sat_add_i64(INT64_MAX, 1), INT64_MAX);
        assert_eq!(sat_add_i64(INT64_MIN, -1), INT64_MIN);
        assert_eq!(sat_add_i64(INT64_MAX, INT64_MIN), -1);
    }

    #[test]
    fn rounding_bounds_and_strict_rejections() {
        assert_eq!(rounding_granularity(0).unwrap(), 1);
        assert_eq!(rounding_granularity(50).unwrap(), 200);
        assert_eq!(rounding_granularity(37).unwrap(), 10_000);
        assert_eq!(rounding_granularity(10_000).unwrap(), 1);

        let adv = vec![
            AccountBalance {
                liquid: 199,
                escrowed: 199,
            };
            10
        ];
        let res = analyze_sybil_split(3_980, 0, &adv, 50).unwrap();
        assert_eq!(res.split.total_burned, 0);
        assert_eq!(res.rounding_gap, 19);
        assert_eq!(res.max_theoretical_gap, 19);
        assert!(res.within_rounding_bound);

        assert_eq!(
            apply_flat_sybil_invariant_demurrage(-1, 0, 50),
            Err(DemurrageError::NegativeBalance)
        );
        assert_eq!(
            apply_flat_sybil_invariant_demurrage(0, -1, 50),
            Err(DemurrageError::NegativeBalance)
        );
        assert_eq!(
            apply_flat_sybil_invariant_demurrage(1_000, 0, -1),
            Err(DemurrageError::InvalidBps)
        );
        assert_eq!(
            apply_flat_sybil_invariant_demurrage(1_000, 0, 10_001),
            Err(DemurrageError::InvalidBps)
        );
        assert_eq!(
            analyze_sybil_split(999, 0, &adv, 50),
            Err(DemurrageError::WealthMismatch)
        );
    }
}
