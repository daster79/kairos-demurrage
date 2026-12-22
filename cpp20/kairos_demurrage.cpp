/*
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Kairos Rails Contributors
 *
 * Kairos Demurrage v1.0.0 — Zero-Dependency ISO C++20 Reference Implementation.
 * Compiles cleanly with:
 *   c++ -std=c++20 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined
 */

#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <limits>
#include <numeric>
#include <span>
#include <stdexcept>
#include <string>
#include <vector>

namespace kairos::demurrage {

inline constexpr std::int32_t kBpsDenominator = 10'000;
inline constexpr std::int32_t kDefaultDemurrageBps = 50;
inline constexpr std::int64_t kInt64Max = std::numeric_limits<std::int64_t>::max();
inline constexpr std::int64_t kInt64Min = std::numeric_limits<std::int64_t>::min();

struct AccountBalance {
    std::int64_t liquid = 0;
    std::int64_t escrowed = 0;
};

struct DemurrageResult {
    std::int64_t new_liquid = 0;
    std::int64_t new_escrowed = 0;
    std::int64_t burned_liquid = 0;
    std::int64_t burned_escrowed = 0;
    std::int64_t burned = 0;
};

struct BatchDemurrageResult {
    std::vector<DemurrageResult> accounts;
    std::int64_t total_new_liquid = 0;
    std::int64_t total_new_escrowed = 0;
    std::int64_t total_burned_liquid = 0;
    std::int64_t total_burned_escrowed = 0;
    std::int64_t total_burned = 0;
};

struct SybilSplitAnalysis {
    DemurrageResult whale;
    BatchDemurrageResult split;
    std::size_t account_count = 0;
    std::int64_t ideal_burn_floor = 0;
    std::int64_t rounding_gap = 0;
    std::int64_t max_theoretical_gap = 0;
    bool within_rounding_bound = false;
    bool zero_evasion = false;
};

struct U128Acc {
    std::uint64_t hi = 0;
    std::uint64_t lo = 0;

    constexpr void add_u64(std::uint64_t v) noexcept {
        std::uint64_t next = lo + v;
        if (next < lo) {
            ++hi;
        }
        lo = next;
    }

    constexpr bool operator==(const U128Acc&) const noexcept = default;
};

constexpr std::int64_t sat_add_i64(std::int64_t a, std::int64_t b) noexcept {
    if (b > 0 && a > kInt64Max - b) {
        return kInt64Max;
    }
    if (b < 0 && a < kInt64Min - b) {
        return kInt64Min;
    }
    return a + b;
}

inline std::int64_t mul_div_bps(std::int64_t x, std::int32_t bps) {
    if (x < 0) {
        throw std::invalid_argument("kairos-demurrage: x must be non-negative");
    }
    if (bps < 0 || bps > kBpsDenominator) {
        throw std::invalid_argument("kairos-demurrage: bps must be in [0, 10000]");
    }
    if (x == 0 || bps == 0) {
        return 0;
    }
    if (bps == kBpsDenominator) {
        return x;
    }
    const std::int64_t q = x / kBpsDenominator;
    const std::int64_t r = x % kBpsDenominator;
    const std::int64_t b = static_cast<std::int64_t>(bps);
    return q * b + (r * b) / kBpsDenominator;
}

inline std::int32_t rounding_granularity(std::int32_t demurrage_bps) {
    if (demurrage_bps < 0 || demurrage_bps > kBpsDenominator) {
        throw std::invalid_argument("kairos-demurrage: demurrage_bps must be in [0, 10000]");
    }
    if (demurrage_bps == 0) {
        return 1;
    }
    return kBpsDenominator / std::gcd(demurrage_bps, kBpsDenominator);
}

inline DemurrageResult apply_flat_sybil_invariant_demurrage(
    std::int64_t liquid_cents,
    std::int64_t escrowed_cents,
    std::int32_t demurrage_bps
) {
    if (liquid_cents < 0 || escrowed_cents < 0) {
        throw std::invalid_argument("kairos-demurrage: balances must be non-negative");
    }
    if (demurrage_bps < 0 || demurrage_bps > kBpsDenominator) {
        throw std::invalid_argument("kairos-demurrage: demurrage_bps must be in [0, 10000]");
    }
    if (demurrage_bps == 0) {
        return DemurrageResult{liquid_cents, escrowed_cents, 0, 0, 0};
    }
    const std::int64_t burn_liq = mul_div_bps(liquid_cents, demurrage_bps);
    const std::int64_t burn_esc = mul_div_bps(escrowed_cents, demurrage_bps);
    return DemurrageResult{
        liquid_cents - burn_liq,
        escrowed_cents - burn_esc,
        burn_liq,
        burn_esc,
        sat_add_i64(burn_liq, burn_esc)
    };
}

inline BatchDemurrageResult apply_batch_demurrage(
    std::span<const AccountBalance> accounts,
    std::int32_t demurrage_bps
) {
    if (demurrage_bps < 0 || demurrage_bps > kBpsDenominator) {
        throw std::invalid_argument("kairos-demurrage: demurrage_bps must be in [0, 10000]");
    }
    BatchDemurrageResult out{};
    out.accounts.reserve(accounts.size());
    for (const auto& acct : accounts) {
        const DemurrageResult r = apply_flat_sybil_invariant_demurrage(acct.liquid, acct.escrowed, demurrage_bps);
        out.accounts.push_back(r);
        out.total_new_liquid = sat_add_i64(out.total_new_liquid, r.new_liquid);
        out.total_new_escrowed = sat_add_i64(out.total_new_escrowed, r.new_escrowed);
        out.total_burned_liquid = sat_add_i64(out.total_burned_liquid, r.burned_liquid);
        out.total_burned_escrowed = sat_add_i64(out.total_burned_escrowed, r.burned_escrowed);
        out.total_burned = sat_add_i64(out.total_burned, r.burned);
    }
    return out;
}

inline SybilSplitAnalysis analyze_sybil_split(
    std::int64_t whale_liquid,
    std::int64_t whale_escrowed,
    std::span<const AccountBalance> split_accounts,
    std::int32_t demurrage_bps
) {
    if (whale_liquid < 0 || whale_escrowed < 0) {
        throw std::invalid_argument("kairos-demurrage: whale balances must be non-negative");
    }
    if (demurrage_bps < 0 || demurrage_bps > kBpsDenominator) {
        throw std::invalid_argument("kairos-demurrage: demurrage_bps must be in [0, 10000]");
    }

    U128Acc whale_wealth{};
    whale_wealth.add_u64(static_cast<std::uint64_t>(whale_liquid));
    whale_wealth.add_u64(static_cast<std::uint64_t>(whale_escrowed));

    U128Acc split_wealth{};
    for (const auto& acct : split_accounts) {
        if (acct.liquid < 0 || acct.escrowed < 0) {
            throw std::invalid_argument("kairos-demurrage: split account balances must be non-negative");
        }
        split_wealth.add_u64(static_cast<std::uint64_t>(acct.liquid));
        split_wealth.add_u64(static_cast<std::uint64_t>(acct.escrowed));
    }
    if (whale_wealth != split_wealth) {
        throw std::invalid_argument("kairos-demurrage: split total wealth does not match consolidated wealth");
    }

    const DemurrageResult whale = apply_flat_sybil_invariant_demurrage(whale_liquid, whale_escrowed, demurrage_bps);
    BatchDemurrageResult split = apply_batch_demurrage(split_accounts, demurrage_bps);
    const std::int64_t total_wealth_i64 = sat_add_i64(whale_liquid, whale_escrowed);
    const std::int64_t ideal_burn_floor = mul_div_bps(total_wealth_i64, demurrage_bps);
    const std::int64_t rounding_gap = ideal_burn_floor - split.total_burned;

    std::int64_t max_gap = 0;
    if (!split_accounts.empty() && demurrage_bps > 0) {
        const std::int32_t g = std::gcd(demurrage_bps, kBpsDenominator);
        const std::int64_t k2 = static_cast<std::int64_t>(split_accounts.size()) * 2;
        const std::int64_t factor = static_cast<std::int64_t>(kBpsDenominator - g);
        max_gap = (k2 / kBpsDenominator) * factor + ((k2 % kBpsDenominator) * factor) / kBpsDenominator;
    }

    const bool within_bound = (rounding_gap >= 0 && rounding_gap <= max_gap);
    const bool zero_evasion = (whale.burned == split.total_burned);
    return SybilSplitAnalysis{
        whale,
        std::move(split),
        split_accounts.size(),
        ideal_burn_floor,
        rounding_gap,
        max_gap,
        within_bound,
        zero_evasion
    };
}

}  // namespace kairos::demurrage

namespace {

void check(bool cond, const char* msg) {
    if (!cond) {
        std::cerr << "C++20 kairos-demurrage self-test failed: " << msg << '\n';
        std::exit(1);
    }
}

template <typename Fn>
bool must_reject(Fn&& fn) {
    try {
        fn();
        return false;
    } catch (const std::invalid_argument&) {
        return true;
    }
}

}  // namespace

int main() {
    using namespace kairos::demurrage;

    const DemurrageResult whale = apply_flat_sybil_invariant_demurrage(600'000, 400'000, 50);
    check(whale.burned_liquid == 3'000 && whale.burned_escrowed == 2'000 && whale.burned == 5'000, "whale");
    check(whale.new_liquid == 597'000 && whale.new_escrowed == 398'000, "whale post");

    const std::vector<AccountBalance> sybil_accts(10, AccountBalance{60'000, 40'000});
    const BatchDemurrageResult sybil10 = apply_batch_demurrage(sybil_accts, 50);
    check(sybil10.total_burned == 5'000 && sybil10.accounts.size() == 10, "sybil10");

    const DemurrageResult escrow100 = apply_flat_sybil_invariant_demurrage(0, 1'000'000, 50);
    check(escrow100.burned == 5'000 && escrow100.new_escrowed == 995'000, "escrow100");

    const DemurrageResult max50 = apply_flat_sybil_invariant_demurrage(kInt64Max, 0, 50);
    const DemurrageResult max1 = apply_flat_sybil_invariant_demurrage(kInt64Max, 0, 1);
    const DemurrageResult max9999 = apply_flat_sybil_invariant_demurrage(kInt64Max, 0, 9'999);
    const DemurrageResult max10000 = apply_flat_sybil_invariant_demurrage(kInt64Max, 0, 10'000);
    const DemurrageResult both5000 = apply_flat_sybil_invariant_demurrage(kInt64Max, kInt64Max, 5'000);
    const DemurrageResult both5001 = apply_flat_sybil_invariant_demurrage(kInt64Max, kInt64Max, 5'001);

    check(max50.burned == 46'116'860'184'273'879LL, "max50 burn");
    check(max50.new_liquid == 9'177'255'176'670'501'928LL, "max50 new");
    check(max1.burned == 922'337'203'685'477LL, "max1");
    check(max9999.burned == 9'222'449'699'651'090'329LL, "max9999 burn");
    check(max9999.new_liquid == 922'337'203'685'478LL, "max9999 new");
    check(max10000.burned == kInt64Max && max10000.new_liquid == 0, "max10000");
    check(both5000.burned == 9'223'372'036'854'775'806LL, "both5000");
    check(both5001.burned == kInt64Max, "both5001 sat");

    check(sat_add_i64(kInt64Max, 1) == kInt64Max, "sat max");
    check(sat_add_i64(kInt64Min, -1) == kInt64Min, "sat min");
    check(sat_add_i64(kInt64Max, kInt64Min) == -1, "sat cancel");

    const DemurrageResult zero_bps = apply_flat_sybil_invariant_demurrage(600'000, 400'000, 0);
    const DemurrageResult full_bps = apply_flat_sybil_invariant_demurrage(600'000, 400'000, 10'000);
    check(zero_bps.burned == 0 && full_bps.burned == 1'000'000, "boundary rates");

    const DemurrageResult odd37_single = apply_flat_sybil_invariant_demurrage(999'999, 1'234'567, 37);
    const std::vector<AccountBalance> odd37_accts = {
        {333'333, 411'522},
        {333'333, 411'522},
        {333'333, 411'523}
    };
    const BatchDemurrageResult odd37_split3 = apply_batch_demurrage(odd37_accts, 37);
    check(odd37_single.burned == 8'266 && odd37_split3.total_burned == 8'265, "odd37");

    const std::vector<AccountBalance> adv_accts(10, AccountBalance{199, 199});
    const SybilSplitAnalysis adv10 = analyze_sybil_split(3'980, 0, adv_accts, 50);
    check(adv10.split.total_burned == 0 && adv10.within_rounding_bound && adv10.rounding_gap == 19, "adv10");

    const bool reject_neg_liquid = must_reject([] { (void)apply_flat_sybil_invariant_demurrage(-1, 0, 50); });
    const bool reject_neg_escrowed = must_reject([] { (void)apply_flat_sybil_invariant_demurrage(0, -1, 50); });
    const bool reject_bps_neg = must_reject([] { (void)apply_flat_sybil_invariant_demurrage(1'000, 0, -1); });
    const bool reject_bps_over = must_reject([] { (void)apply_flat_sybil_invariant_demurrage(1'000, 0, 10'001); });
    check(reject_neg_liquid && reject_neg_escrowed && reject_bps_neg && reject_bps_over, "rejections");
    check(must_reject([&] { (void)analyze_sybil_split(999, 0, adv_accts, 50); }), "wealth mismatch");

    std::cerr << "[ISO C++20] kairos-demurrage v1.0.0 self-tests & canonical conformance PASS\n";
    std::cout << std::boolalpha
              << "{\"spec\":\"kairos-demurrage-v1\""
              << ",\"bps_denominator\":" << kBpsDenominator
              << ",\"whale_burned_liquid\":" << whale.burned_liquid
              << ",\"whale_burned_escrowed\":" << whale.burned_escrowed
              << ",\"whale_burned\":" << whale.burned
              << ",\"whale_new_liquid\":" << whale.new_liquid
              << ",\"whale_new_escrowed\":" << whale.new_escrowed
              << ",\"sybil10_burned_liquid\":" << sybil10.total_burned_liquid
              << ",\"sybil10_burned_escrowed\":" << sybil10.total_burned_escrowed
              << ",\"sybil10_burned\":" << sybil10.total_burned
              << ",\"sybil10_new_liquid\":" << sybil10.total_new_liquid
              << ",\"sybil10_new_escrowed\":" << sybil10.total_new_escrowed
              << ",\"sybil10_evasion_zero\":" << (whale.burned == sybil10.total_burned)
              << ",\"escrow100_burned_liquid\":" << escrow100.burned_liquid
              << ",\"escrow100_burned_escrowed\":" << escrow100.burned_escrowed
              << ",\"escrow100_burned\":" << escrow100.burned
              << ",\"escrow100_new_escrowed\":" << escrow100.new_escrowed
              << ",\"i64max_50bps_burned\":" << max50.burned
              << ",\"i64max_50bps_new_liquid\":" << max50.new_liquid
              << ",\"i64max_1bps_burned\":" << max1.burned
              << ",\"i64max_9999bps_burned\":" << max9999.burned
              << ",\"i64max_9999bps_new_liquid\":" << max9999.new_liquid
              << ",\"i64max_10000bps_burned\":" << max10000.burned
              << ",\"i64max_both_5000bps_burned\":" << both5000.burned
              << ",\"i64max_both_5001bps_sat_burned\":" << both5001.burned
              << ",\"zero_bps_burned\":" << zero_bps.burned
              << ",\"full_bps_burned\":" << full_bps.burned
              << ",\"full_bps_new_liquid\":" << full_bps.new_liquid
              << ",\"full_bps_new_escrowed\":" << full_bps.new_escrowed
              << ",\"odd_37bps_single_burned\":" << odd37_single.burned
              << ",\"odd_37bps_split3_burned\":" << odd37_split3.total_burned
              << ",\"odd_adv10_burned\":" << adv10.split.total_burned
              << ",\"odd_adv10_bound_ok\":" << (adv10.within_rounding_bound && adv10.rounding_gap == 19)
              << ",\"granularity_50bps\":" << rounding_granularity(50)
              << ",\"granularity_37bps\":" << rounding_granularity(37)
              << ",\"reject_neg_liquid\":" << reject_neg_liquid
              << ",\"reject_neg_escrowed\":" << reject_neg_escrowed
              << ",\"reject_bps_neg\":" << reject_bps_neg
              << ",\"reject_bps_over\":" << reject_bps_over
              << "}\n";
    return 0;
}
