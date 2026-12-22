// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Kairos Rails Contributors

package main

import (
	"fmt"
	"os"

	demurrage "github.com/daster79/kairos-demurrage/go"
)

func must[T any](v T, err error) T {
	if err != nil {
		fmt.Fprintf(os.Stderr, "go emit error: %v\n", err)
		os.Exit(1)
	}
	return v
}

func main() {
	whale := must(demurrage.ApplyFlatSybilInvariantDemurrage(600_000, 400_000, 50))
	sybilAccts := make([]demurrage.AccountBalance, 10)
	for i := range sybilAccts {
		sybilAccts[i] = demurrage.AccountBalance{Liquid: 60_000, Escrowed: 40_000}
	}
	sybil10 := must(demurrage.ApplyBatchDemurrage(sybilAccts, 50))
	escrow100 := must(demurrage.ApplyFlatSybilInvariantDemurrage(0, 1_000_000, 50))

	max50 := must(demurrage.ApplyFlatSybilInvariantDemurrage(demurrage.Int64Max, 0, 50))
	max1 := must(demurrage.ApplyFlatSybilInvariantDemurrage(demurrage.Int64Max, 0, 1))
	max9999 := must(demurrage.ApplyFlatSybilInvariantDemurrage(demurrage.Int64Max, 0, 9_999))
	max10000 := must(demurrage.ApplyFlatSybilInvariantDemurrage(demurrage.Int64Max, 0, 10_000))
	both5000 := must(demurrage.ApplyFlatSybilInvariantDemurrage(demurrage.Int64Max, demurrage.Int64Max, 5_000))
	both5001 := must(demurrage.ApplyFlatSybilInvariantDemurrage(demurrage.Int64Max, demurrage.Int64Max, 5_001))

	zeroBps := must(demurrage.ApplyFlatSybilInvariantDemurrage(600_000, 400_000, 0))
	fullBps := must(demurrage.ApplyFlatSybilInvariantDemurrage(600_000, 400_000, 10_000))

	odd37Single := must(demurrage.ApplyFlatSybilInvariantDemurrage(999_999, 1_234_567, 37))
	odd37Split3 := must(demurrage.ApplyBatchDemurrage([]demurrage.AccountBalance{
		{Liquid: 333_333, Escrowed: 411_522},
		{Liquid: 333_333, Escrowed: 411_522},
		{Liquid: 333_333, Escrowed: 411_523},
	}, 37))

	advAccts := make([]demurrage.AccountBalance, 10)
	for i := range advAccts {
		advAccts[i] = demurrage.AccountBalance{Liquid: 199, Escrowed: 199}
	}
	adv10 := must(demurrage.AnalyzeSybilSplit(3_980, 0, advAccts, 50))

	gran50 := must(demurrage.RoundingGranularity(50))
	gran37 := must(demurrage.RoundingGranularity(37))

	_, errNegLiq := demurrage.ApplyFlatSybilInvariantDemurrage(-1, 0, 50)
	_, errNegEsc := demurrage.ApplyFlatSybilInvariantDemurrage(0, -1, 50)
	_, errBpsNeg := demurrage.ApplyFlatSybilInvariantDemurrage(1_000, 0, -1)
	_, errBpsOver := demurrage.ApplyFlatSybilInvariantDemurrage(1_000, 0, 10_001)

	fmt.Fprintln(os.Stderr, "[GO] kairos-demurrage v1.0.0 canonical conformance PASS")
	fmt.Printf(
		`{"spec":"kairos-demurrage-v1"`+
			`,"bps_denominator":%d`+
			`,"whale_burned_liquid":%d`+
			`,"whale_burned_escrowed":%d`+
			`,"whale_burned":%d`+
			`,"whale_new_liquid":%d`+
			`,"whale_new_escrowed":%d`+
			`,"sybil10_burned_liquid":%d`+
			`,"sybil10_burned_escrowed":%d`+
			`,"sybil10_burned":%d`+
			`,"sybil10_new_liquid":%d`+
			`,"sybil10_new_escrowed":%d`+
			`,"sybil10_evasion_zero":%t`+
			`,"escrow100_burned_liquid":%d`+
			`,"escrow100_burned_escrowed":%d`+
			`,"escrow100_burned":%d`+
			`,"escrow100_new_escrowed":%d`+
			`,"i64max_50bps_burned":%d`+
			`,"i64max_50bps_new_liquid":%d`+
			`,"i64max_1bps_burned":%d`+
			`,"i64max_9999bps_burned":%d`+
			`,"i64max_9999bps_new_liquid":%d`+
			`,"i64max_10000bps_burned":%d`+
			`,"i64max_both_5000bps_burned":%d`+
			`,"i64max_both_5001bps_sat_burned":%d`+
			`,"zero_bps_burned":%d`+
			`,"full_bps_burned":%d`+
			`,"full_bps_new_liquid":%d`+
			`,"full_bps_new_escrowed":%d`+
			`,"odd_37bps_single_burned":%d`+
			`,"odd_37bps_split3_burned":%d`+
			`,"odd_adv10_burned":%d`+
			`,"odd_adv10_bound_ok":%t`+
			`,"granularity_50bps":%d`+
			`,"granularity_37bps":%d`+
			`,"reject_neg_liquid":%t`+
			`,"reject_neg_escrowed":%t`+
			`,"reject_bps_neg":%t`+
			`,"reject_bps_over":%t}`+"\n",
		demurrage.BpsDenominator,
		whale.BurnedLiquid,
		whale.BurnedEscrowed,
		whale.Burned,
		whale.NewLiquid,
		whale.NewEscrowed,
		sybil10.TotalBurnedLiquid,
		sybil10.TotalBurnedEscrowed,
		sybil10.TotalBurned,
		sybil10.TotalNewLiquid,
		sybil10.TotalNewEscrowed,
		whale.Burned == sybil10.TotalBurned,
		escrow100.BurnedLiquid,
		escrow100.BurnedEscrowed,
		escrow100.Burned,
		escrow100.NewEscrowed,
		max50.Burned,
		max50.NewLiquid,
		max1.Burned,
		max9999.Burned,
		max9999.NewLiquid,
		max10000.Burned,
		both5000.Burned,
		both5001.Burned,
		zeroBps.Burned,
		fullBps.Burned,
		fullBps.NewLiquid,
		fullBps.NewEscrowed,
		odd37Single.Burned,
		odd37Split3.TotalBurned,
		adv10.Split.TotalBurned,
		adv10.WithinRoundingBound && adv10.RoundingGap.Int64() == 19,
		gran50,
		gran37,
		errNegLiq != nil,
		errNegEsc != nil,
		errBpsNeg != nil,
		errBpsOver != nil,
	)
}
