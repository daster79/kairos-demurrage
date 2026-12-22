// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Kairos Rails Contributors

// Package demurrage implements Kairos Demurrage v1.0.0 — flat Sybil-invariant
// demurrage over (liquid + escrowed) balances using overflow-free exact 64-bit
// integer and arbitrary-precision math/big arithmetic.
//
// Zero external dependencies. Bit-for-bit compatible with JavaScript/TypeScript
// ESM, Java 21, ISO C11, ISO C++20, Rust, and Python 3.
package demurrage

import (
	"errors"
	"fmt"
	"math"
	"math/big"
)

const (
	// BpsDenominator represents 100.00% expressed in basis points.
	BpsDenominator = 10_000
	// DefaultDemurrageBps is the canonical Kairos demurrage rate (0.50%).
	DefaultDemurrageBps = 50
	// Int64Max is the maximum signed 64-bit integer (2^63 - 1).
	Int64Max int64 = math.MaxInt64
	// Int64Min is the minimum signed 64-bit integer (-2^63).
	Int64Min int64 = math.MinInt64
)

var (
	// ErrNegativeBalance is returned when any liquid or escrowed balance is negative.
	ErrNegativeBalance = errors.New("kairos-demurrage: balance must be non-negative")
	// ErrInvalidBps is returned when demurrageBps is outside [0, 10000].
	ErrInvalidBps = errors.New("kairos-demurrage: demurrage bps must be in [0, 10000]")
	// ErrNilBigInt is returned when a nil *big.Int balance is passed.
	ErrNilBigInt = errors.New("kairos-demurrage: big.Int balance must not be nil")
	// ErrWealthMismatch is returned when split accounts do not conserve consolidated wealth.
	ErrWealthMismatch = errors.New("kairos-demurrage: split total wealth does not equal consolidated wealth")

	bigBpsDenominator = big.NewInt(BpsDenominator)
)

// AccountBalance represents a non-negative 64-bit (liquid, escrowed) balance pair.
type AccountBalance struct {
	Liquid   int64
	Escrowed int64
}

// BigAccountBalance represents a non-negative arbitrary-precision (liquid, escrowed) balance pair.
type BigAccountBalance struct {
	Liquid   *big.Int
	Escrowed *big.Int
}

// DemurrageResult holds post-demurrage balances and burns for a single 64-bit account.
type DemurrageResult struct {
	NewLiquid      int64
	NewEscrowed    int64
	BurnedLiquid   int64
	BurnedEscrowed int64
	Burned         int64
}

// BigDemurrageResult holds post-demurrage balances and burns for an arbitrary-precision account.
type BigDemurrageResult struct {
	NewLiquid      *big.Int
	NewEscrowed    *big.Int
	BurnedLiquid   *big.Int
	BurnedEscrowed *big.Int
	Burned         *big.Int
}

// BatchDemurrageResult aggregates per-account and total 64-bit demurrage results.
type BatchDemurrageResult struct {
	Accounts            []DemurrageResult
	TotalNewLiquid      int64
	TotalNewEscrowed    int64
	TotalBurnedLiquid   int64
	TotalBurnedEscrowed int64
	TotalBurned         int64
}

// BigBatchDemurrageResult aggregates per-account and total arbitrary-precision demurrage results.
type BigBatchDemurrageResult struct {
	Accounts            []BigDemurrageResult
	TotalNewLiquid      *big.Int
	TotalNewEscrowed    *big.Int
	TotalBurnedLiquid   *big.Int
	TotalBurnedEscrowed *big.Int
	TotalBurned         *big.Int
}

// SybilSplitAnalysis compares consolidated demurrage against a multi-account split.
type SybilSplitAnalysis struct {
	Whale               DemurrageResult
	Split               BatchDemurrageResult
	AccountCount        int
	TotalWealth         *big.Int
	IdealBurnFloor      *big.Int
	RoundingGap         *big.Int
	MaxTheoreticalGap   *big.Int
	WithinRoundingBound bool
	ZeroEvasion         bool
}

func gcdInt(a, b int) int {
	for b != 0 {
		a, b = b, a%b
	}
	return a
}

// SatAddI64 performs signed 64-bit saturating addition without wraparound.
func SatAddI64(a, b int64) int64 {
	if b > 0 && a > math.MaxInt64-b {
		return math.MaxInt64
	}
	if b < 0 && a < math.MinInt64-b {
		return math.MinInt64
	}
	return a + b
}

// MulDivBps computes floor(x * bps / 10000) for 0 <= x <= Int64Max and 0 <= bps <= 10000
// using overflow-free quotient/remainder decomposition.
func MulDivBps(x int64, bps int) (int64, error) {
	if x < 0 {
		return 0, fmt.Errorf("%w: got %d", ErrNegativeBalance, x)
	}
	if bps < 0 || bps > BpsDenominator {
		return 0, fmt.Errorf("%w: got %d", ErrInvalidBps, bps)
	}
	if x == 0 || bps == 0 {
		return 0, nil
	}
	if bps == BpsDenominator {
		return x, nil
	}
	q := x / BpsDenominator
	r := x % BpsDenominator
	b := int64(bps)
	return q*b + (r*b)/BpsDenominator, nil
}

// MulDivBpsBigInt computes floor(x * bps / 10000) for arbitrary-precision non-negative *big.Int.
func MulDivBpsBigInt(x *big.Int, bps int) (*big.Int, error) {
	if x == nil {
		return nil, ErrNilBigInt
	}
	if x.Sign() < 0 {
		return nil, fmt.Errorf("%w: got %s", ErrNegativeBalance, x.String())
	}
	if bps < 0 || bps > BpsDenominator {
		return nil, fmt.Errorf("%w: got %d", ErrInvalidBps, bps)
	}
	if x.Sign() == 0 || bps == 0 {
		return big.NewInt(0), nil
	}
	if bps == BpsDenominator {
		return new(big.Int).Set(x), nil
	}
	q, r := new(big.Int).QuoRem(x, bigBpsDenominator, new(big.Int))
	b := big.NewInt(int64(bps))
	q.Mul(q, b)
	r.Mul(r, b)
	r.Quo(r, bigBpsDenominator)
	return q.Add(q, r), nil
}

// RoundingGranularity returns m = 10000 / gcd(demurrageBps, 10000) (or 1 when bps == 0),
// the minimum balance multiple guaranteeing identically 0 integer rounding error.
func RoundingGranularity(demurrageBps int) (int, error) {
	if demurrageBps < 0 || demurrageBps > BpsDenominator {
		return 0, fmt.Errorf("%w: got %d", ErrInvalidBps, demurrageBps)
	}
	if demurrageBps == 0 {
		return 1, nil
	}
	return BpsDenominator / gcdInt(demurrageBps, BpsDenominator), nil
}

// ApplyFlatSybilInvariantDemurrage applies flat demurrage symmetrically over
// (liquidCents + escrowedCents) using overflow-free 64-bit arithmetic and SatAddI64.
func ApplyFlatSybilInvariantDemurrage(liquidCents, escrowedCents int64, demurrageBps int) (DemurrageResult, error) {
	if liquidCents < 0 || escrowedCents < 0 {
		return DemurrageResult{}, ErrNegativeBalance
	}
	if demurrageBps < 0 || demurrageBps > BpsDenominator {
		return DemurrageResult{}, fmt.Errorf("%w: got %d", ErrInvalidBps, demurrageBps)
	}
	if demurrageBps == 0 {
		return DemurrageResult{
			NewLiquid:   liquidCents,
			NewEscrowed: escrowedCents,
		}, nil
	}
	burnLiq, err := MulDivBps(liquidCents, demurrageBps)
	if err != nil {
		return DemurrageResult{}, err
	}
	burnEsc, err := MulDivBps(escrowedCents, demurrageBps)
	if err != nil {
		return DemurrageResult{}, err
	}
	return DemurrageResult{
		NewLiquid:      liquidCents - burnLiq,
		NewEscrowed:    escrowedCents - burnEsc,
		BurnedLiquid:   burnLiq,
		BurnedEscrowed: burnEsc,
		Burned:         SatAddI64(burnLiq, burnEsc),
	}, nil
}

// ApplyFlatSybilInvariantDemurrageBigInt applies flat demurrage symmetrically over
// arbitrary-precision non-negative (liquid + escrowed) balances.
func ApplyFlatSybilInvariantDemurrageBigInt(liquid, escrowed *big.Int, demurrageBps int) (BigDemurrageResult, error) {
	if liquid == nil || escrowed == nil {
		return BigDemurrageResult{}, ErrNilBigInt
	}
	if liquid.Sign() < 0 || escrowed.Sign() < 0 {
		return BigDemurrageResult{}, ErrNegativeBalance
	}
	if demurrageBps < 0 || demurrageBps > BpsDenominator {
		return BigDemurrageResult{}, fmt.Errorf("%w: got %d", ErrInvalidBps, demurrageBps)
	}
	if demurrageBps == 0 {
		return BigDemurrageResult{
			NewLiquid:      new(big.Int).Set(liquid),
			NewEscrowed:    new(big.Int).Set(escrowed),
			BurnedLiquid:   big.NewInt(0),
			BurnedEscrowed: big.NewInt(0),
			Burned:         big.NewInt(0),
		}, nil
	}
	burnLiq, err := MulDivBpsBigInt(liquid, demurrageBps)
	if err != nil {
		return BigDemurrageResult{}, err
	}
	burnEsc, err := MulDivBpsBigInt(escrowed, demurrageBps)
	if err != nil {
		return BigDemurrageResult{}, err
	}
	return BigDemurrageResult{
		NewLiquid:      new(big.Int).Sub(liquid, burnLiq),
		NewEscrowed:    new(big.Int).Sub(escrowed, burnEsc),
		BurnedLiquid:   burnLiq,
		BurnedEscrowed: burnEsc,
		Burned:         new(big.Int).Add(burnLiq, burnEsc),
	}, nil
}

// ApplyBatchDemurrage applies flat demurrage across multiple 64-bit accounts,
// accumulating totals with SatAddI64.
func ApplyBatchDemurrage(accounts []AccountBalance, demurrageBps int) (BatchDemurrageResult, error) {
	if demurrageBps < 0 || demurrageBps > BpsDenominator {
		return BatchDemurrageResult{}, fmt.Errorf("%w: got %d", ErrInvalidBps, demurrageBps)
	}
	out := BatchDemurrageResult{
		Accounts: make([]DemurrageResult, len(accounts)),
	}
	for i, acct := range accounts {
		res, err := ApplyFlatSybilInvariantDemurrage(acct.Liquid, acct.Escrowed, demurrageBps)
		if err != nil {
			return BatchDemurrageResult{}, err
		}
		out.Accounts[i] = res
		out.TotalNewLiquid = SatAddI64(out.TotalNewLiquid, res.NewLiquid)
		out.TotalNewEscrowed = SatAddI64(out.TotalNewEscrowed, res.NewEscrowed)
		out.TotalBurnedLiquid = SatAddI64(out.TotalBurnedLiquid, res.BurnedLiquid)
		out.TotalBurnedEscrowed = SatAddI64(out.TotalBurnedEscrowed, res.BurnedEscrowed)
		out.TotalBurned = SatAddI64(out.TotalBurned, res.Burned)
	}
	return out, nil
}

// ApplyBatchDemurrageBigInt applies flat demurrage across multiple arbitrary-precision accounts.
func ApplyBatchDemurrageBigInt(accounts []BigAccountBalance, demurrageBps int) (BigBatchDemurrageResult, error) {
	if demurrageBps < 0 || demurrageBps > BpsDenominator {
		return BigBatchDemurrageResult{}, fmt.Errorf("%w: got %d", ErrInvalidBps, demurrageBps)
	}
	out := BigBatchDemurrageResult{
		Accounts:            make([]BigDemurrageResult, len(accounts)),
		TotalNewLiquid:      big.NewInt(0),
		TotalNewEscrowed:    big.NewInt(0),
		TotalBurnedLiquid:   big.NewInt(0),
		TotalBurnedEscrowed: big.NewInt(0),
		TotalBurned:         big.NewInt(0),
	}
	for i, acct := range accounts {
		res, err := ApplyFlatSybilInvariantDemurrageBigInt(acct.Liquid, acct.Escrowed, demurrageBps)
		if err != nil {
			return BigBatchDemurrageResult{}, err
		}
		out.Accounts[i] = res
		out.TotalNewLiquid.Add(out.TotalNewLiquid, res.NewLiquid)
		out.TotalNewEscrowed.Add(out.TotalNewEscrowed, res.NewEscrowed)
		out.TotalBurnedLiquid.Add(out.TotalBurnedLiquid, res.BurnedLiquid)
		out.TotalBurnedEscrowed.Add(out.TotalBurnedEscrowed, res.BurnedEscrowed)
		out.TotalBurned.Add(out.TotalBurned, res.Burned)
	}
	return out, nil
}

// AnalyzeSybilSplit evaluates an equal-wealth Sybil split / escrow relocation strategy
// against a single consolidated balance and verifies the exact rounding bound.
func AnalyzeSybilSplit(
	whaleLiquid, whaleEscrowed int64,
	splitAccounts []AccountBalance,
	demurrageBps int,
) (SybilSplitAnalysis, error) {
	if whaleLiquid < 0 || whaleEscrowed < 0 {
		return SybilSplitAnalysis{}, ErrNegativeBalance
	}
	if demurrageBps < 0 || demurrageBps > BpsDenominator {
		return SybilSplitAnalysis{}, fmt.Errorf("%w: got %d", ErrInvalidBps, demurrageBps)
	}

	totalWealth := new(big.Int).Add(big.NewInt(whaleLiquid), big.NewInt(whaleEscrowed))
	splitWealth := big.NewInt(0)
	exactSplitBurn := big.NewInt(0)
	for _, acct := range splitAccounts {
		if acct.Liquid < 0 || acct.Escrowed < 0 {
			return SybilSplitAnalysis{}, ErrNegativeBalance
		}
		splitWealth.Add(splitWealth, big.NewInt(acct.Liquid))
		splitWealth.Add(splitWealth, big.NewInt(acct.Escrowed))
		br, err := ApplyFlatSybilInvariantDemurrageBigInt(big.NewInt(acct.Liquid), big.NewInt(acct.Escrowed), demurrageBps)
		if err != nil {
			return SybilSplitAnalysis{}, err
		}
		exactSplitBurn.Add(exactSplitBurn, br.Burned)
	}
	if splitWealth.Cmp(totalWealth) != 0 {
		return SybilSplitAnalysis{}, ErrWealthMismatch
	}

	whale, err := ApplyFlatSybilInvariantDemurrage(whaleLiquid, whaleEscrowed, demurrageBps)
	if err != nil {
		return SybilSplitAnalysis{}, err
	}
	split, err := ApplyBatchDemurrage(splitAccounts, demurrageBps)
	if err != nil {
		return SybilSplitAnalysis{}, err
	}
	idealBurnFloor, err := MulDivBpsBigInt(totalWealth, demurrageBps)
	if err != nil {
		return SybilSplitAnalysis{}, err
	}
	roundingGap := new(big.Int).Sub(idealBurnFloor, exactSplitBurn)
	maxGap := big.NewInt(0)
	if len(splitAccounts) > 0 && demurrageBps > 0 {
		g := gcdInt(demurrageBps, BpsDenominator)
		num := new(big.Int).Mul(big.NewInt(int64(2*len(splitAccounts))), big.NewInt(int64(BpsDenominator-g)))
		maxGap.Quo(num, bigBpsDenominator)
	}
	withinBound := roundingGap.Sign() >= 0 && roundingGap.Cmp(maxGap) <= 0
	return SybilSplitAnalysis{
		Whale:               whale,
		Split:               split,
		AccountCount:        len(splitAccounts),
		TotalWealth:         totalWealth,
		IdealBurnFloor:      idealBurnFloor,
		RoundingGap:         roundingGap,
		MaxTheoreticalGap:   maxGap,
		WithinRoundingBound: withinBound,
		ZeroEvasion:         whale.Burned == split.TotalBurned,
	}, nil
}
