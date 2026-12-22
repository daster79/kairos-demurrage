// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Kairos Rails Contributors

package demurrage

import (
	"errors"
	"math/big"
	"testing"
)

func TestWhaleSybilEscrowInvariance(t *testing.T) {
	t.Parallel()

	whale, err := ApplyFlatSybilInvariantDemurrage(600_000, 400_000, 50)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if whale.BurnedLiquid != 3_000 || whale.BurnedEscrowed != 2_000 || whale.Burned != 5_000 {
		t.Fatalf("unexpected whale burn: %+v", whale)
	}
	if whale.NewLiquid != 597_000 || whale.NewEscrowed != 398_000 {
		t.Fatalf("unexpected whale post-balances: %+v", whale)
	}

	sybil := make([]AccountBalance, 10)
	for i := range sybil {
		sybil[i] = AccountBalance{Liquid: 60_000, Escrowed: 40_000}
	}
	batch, err := ApplyBatchDemurrage(sybil, 50)
	if err != nil {
		t.Fatalf("unexpected batch error: %v", err)
	}
	if batch.TotalBurned != 5_000 || batch.TotalBurnedLiquid != 3_000 || batch.TotalBurnedEscrowed != 2_000 {
		t.Fatalf("unexpected sybil10 batch: %+v", batch)
	}

	escrow100, err := ApplyFlatSybilInvariantDemurrage(0, 1_000_000, 50)
	if err != nil {
		t.Fatalf("unexpected escrow100 error: %v", err)
	}
	if escrow100.Burned != 5_000 || escrow100.NewEscrowed != 995_000 {
		t.Fatalf("unexpected escrow100 result: %+v", escrow100)
	}

	analysis, err := AnalyzeSybilSplit(600_000, 400_000, sybil, 50)
	if err != nil {
		t.Fatalf("unexpected analysis error: %v", err)
	}
	if !analysis.ZeroEvasion || !analysis.WithinRoundingBound || analysis.RoundingGap.Sign() != 0 {
		t.Fatalf("expected 0 evasion and 0 gap: %+v", analysis)
	}
}

func TestInt64MaxAndBigIntOverflowFree(t *testing.T) {
	t.Parallel()

	max50, err := ApplyFlatSybilInvariantDemurrage(Int64Max, 0, 50)
	if err != nil {
		t.Fatalf("max50 error: %v", err)
	}
	if max50.Burned != 46_116_860_184_273_879 || max50.NewLiquid != 9_177_255_176_670_501_928 {
		t.Fatalf("max50 mismatch: %+v", max50)
	}

	max9999, err := ApplyFlatSybilInvariantDemurrage(Int64Max, 0, 9_999)
	if err != nil {
		t.Fatalf("max9999 error: %v", err)
	}
	if max9999.Burned != 9_222_449_699_651_090_329 || max9999.NewLiquid != 922_337_203_685_478 {
		t.Fatalf("max9999 mismatch: %+v", max9999)
	}

	both5000, err := ApplyFlatSybilInvariantDemurrage(Int64Max, Int64Max, 5_000)
	if err != nil || both5000.Burned != 9_223_372_036_854_775_806 {
		t.Fatalf("both5000 mismatch: %+v, err=%v", both5000, err)
	}

	both5001, err := ApplyFlatSybilInvariantDemurrage(Int64Max, Int64Max, 5_001)
	if err != nil || both5001.Burned != Int64Max {
		t.Fatalf("both5001 saturation mismatch: %+v, err=%v", both5001, err)
	}

	big5001, err := ApplyFlatSybilInvariantDemurrageBigInt(big.NewInt(Int64Max), big.NewInt(Int64Max), 5_001)
	if err != nil {
		t.Fatalf("big5001 error: %v", err)
	}
	wantExact, _ := new(big.Int).SetString("9225216711262146762", 10)
	if big5001.Burned.Cmp(wantExact) != 0 {
		t.Fatalf("big5001 exact mismatch: got %s want %s", big5001.Burned, wantExact)
	}

	if SatAddI64(Int64Max, 1) != Int64Max {
		t.Fatalf("SatAddI64 positive overflow failed")
	}
	if SatAddI64(Int64Min, -1) != Int64Min {
		t.Fatalf("SatAddI64 negative underflow failed")
	}
	if SatAddI64(Int64Max, Int64Min) != -1 {
		t.Fatalf("SatAddI64 cancellation failed")
	}
}

func TestRoundingBoundsAndStrictValidation(t *testing.T) {
	t.Parallel()

	g50, err := RoundingGranularity(50)
	if err != nil || g50 != 200 {
		t.Fatalf("granularity(50) mismatch: %d, %v", g50, err)
	}
	g37, err := RoundingGranularity(37)
	if err != nil || g37 != 10_000 {
		t.Fatalf("granularity(37) mismatch: %d, %v", g37, err)
	}

	adv := make([]AccountBalance, 10)
	for i := range adv {
		adv[i] = AccountBalance{Liquid: 199, Escrowed: 199}
	}
	res, err := AnalyzeSybilSplit(3_980, 0, adv, 50)
	if err != nil {
		t.Fatalf("adv10 error: %v", err)
	}
	if res.Split.TotalBurned != 0 || !res.WithinRoundingBound || res.RoundingGap.Int64() != 19 {
		t.Fatalf("adv10 mismatch: %+v", res)
	}

	if _, err := ApplyFlatSybilInvariantDemurrage(-1, 0, 50); !errors.Is(err, ErrNegativeBalance) {
		t.Fatalf("expected ErrNegativeBalance for negative liquid, got %v", err)
	}
	if _, err := ApplyFlatSybilInvariantDemurrage(0, -1, 50); !errors.Is(err, ErrNegativeBalance) {
		t.Fatalf("expected ErrNegativeBalance for negative escrowed, got %v", err)
	}
	if _, err := ApplyFlatSybilInvariantDemurrage(1_000, 0, -1); !errors.Is(err, ErrInvalidBps) {
		t.Fatalf("expected ErrInvalidBps for negative bps, got %v", err)
	}
	if _, err := ApplyFlatSybilInvariantDemurrage(1_000, 0, 10_001); !errors.Is(err, ErrInvalidBps) {
		t.Fatalf("expected ErrInvalidBps for bps > 10000, got %v", err)
	}
	if _, err := ApplyFlatSybilInvariantDemurrageBigInt(nil, big.NewInt(0), 50); !errors.Is(err, ErrNilBigInt) {
		t.Fatalf("expected ErrNilBigInt, got %v", err)
	}
	if _, err := AnalyzeSybilSplit(999, 0, adv, 50); !errors.Is(err, ErrWealthMismatch) {
		t.Fatalf("expected ErrWealthMismatch, got %v", err)
	}
}
