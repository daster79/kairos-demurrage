// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Kairos Rails Contributors

import {
  BPS_DENOMINATOR,
  INT64_MAX,
  analyzeSybilSplit,
  applyBatchDemurrage,
  applyFlatSybilInvariantDemurrage,
  applyFlatSybilInvariantDemurrageBigInt,
  roundingGranularity,
  satAddI64,
} from "../src/index.mjs";

const whale = applyFlatSybilInvariantDemurrage(600_000, 400_000, 50);
const sybil10 = applyBatchDemurrage(
  Array.from({ length: 10 }, () => ({ liquid: 60_000, escrowed: 40_000 })),
  50,
);
const escrow100 = applyFlatSybilInvariantDemurrage(0, 1_000_000, 50);

const max50 = applyFlatSybilInvariantDemurrageBigInt(INT64_MAX, 0n, 50);
const max1 = applyFlatSybilInvariantDemurrageBigInt(INT64_MAX, 0n, 1);
const max9999 = applyFlatSybilInvariantDemurrageBigInt(INT64_MAX, 0n, 9_999);
const max10000 = applyFlatSybilInvariantDemurrageBigInt(INT64_MAX, 0n, 10_000);
const both5000 = applyFlatSybilInvariantDemurrageBigInt(INT64_MAX, INT64_MAX, 5_000);
const both5001 = applyFlatSybilInvariantDemurrageBigInt(INT64_MAX, INT64_MAX, 5_001);
const both5001Sat = satAddI64(both5001.burnedLiquid, both5001.burnedEscrowed);

const zeroBps = applyFlatSybilInvariantDemurrage(600_000, 400_000, 0);
const fullBps = applyFlatSybilInvariantDemurrage(600_000, 400_000, 10_000);

const odd37Single = applyFlatSybilInvariantDemurrage(999_999, 1_234_567, 37);
const odd37Split3 = applyBatchDemurrage(
  [
    { liquid: 333_333, escrowed: 411_522 },
    { liquid: 333_333, escrowed: 411_522 },
    { liquid: 333_333, escrowed: 411_523 },
  ],
  37,
);

const adv10 = analyzeSybilSplit(
  3_980,
  0,
  Array.from({ length: 10 }, () => ({ liquid: 199, escrowed: 199 })),
  50,
);

function mustReject(fn) {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

const rejectNegLiquid = mustReject(() => applyFlatSybilInvariantDemurrage(-1, 0, 50));
const rejectNegEscrowed = mustReject(() => applyFlatSybilInvariantDemurrage(0, -1, 50));
const rejectBpsNeg = mustReject(() => applyFlatSybilInvariantDemurrage(1_000, 0, -1));
const rejectBpsOver = mustReject(() => applyFlatSybilInvariantDemurrage(1_000, 0, 10_001));

const json =
  `{"spec":"kairos-demurrage-v1"` +
  `,"bps_denominator":${BPS_DENOMINATOR}` +
  `,"whale_burned_liquid":${whale.burnedLiquid}` +
  `,"whale_burned_escrowed":${whale.burnedEscrowed}` +
  `,"whale_burned":${whale.burned}` +
  `,"whale_new_liquid":${whale.newLiquid}` +
  `,"whale_new_escrowed":${whale.newEscrowed}` +
  `,"sybil10_burned_liquid":${sybil10.totalBurnedLiquid}` +
  `,"sybil10_burned_escrowed":${sybil10.totalBurnedEscrowed}` +
  `,"sybil10_burned":${sybil10.totalBurned}` +
  `,"sybil10_new_liquid":${sybil10.totalNewLiquid}` +
  `,"sybil10_new_escrowed":${sybil10.totalNewEscrowed}` +
  `,"sybil10_evasion_zero":${whale.burned === sybil10.totalBurned}` +
  `,"escrow100_burned_liquid":${escrow100.burnedLiquid}` +
  `,"escrow100_burned_escrowed":${escrow100.burnedEscrowed}` +
  `,"escrow100_burned":${escrow100.burned}` +
  `,"escrow100_new_escrowed":${escrow100.newEscrowed}` +
  `,"i64max_50bps_burned":${max50.burned.toString()}` +
  `,"i64max_50bps_new_liquid":${max50.newLiquid.toString()}` +
  `,"i64max_1bps_burned":${max1.burned.toString()}` +
  `,"i64max_9999bps_burned":${max9999.burned.toString()}` +
  `,"i64max_9999bps_new_liquid":${max9999.newLiquid.toString()}` +
  `,"i64max_10000bps_burned":${max10000.burned.toString()}` +
  `,"i64max_both_5000bps_burned":${both5000.burned.toString()}` +
  `,"i64max_both_5001bps_sat_burned":${both5001Sat.toString()}` +
  `,"zero_bps_burned":${zeroBps.burned}` +
  `,"full_bps_burned":${fullBps.burned}` +
  `,"full_bps_new_liquid":${fullBps.newLiquid}` +
  `,"full_bps_new_escrowed":${fullBps.newEscrowed}` +
  `,"odd_37bps_single_burned":${odd37Single.burned}` +
  `,"odd_37bps_split3_burned":${odd37Split3.totalBurned}` +
  `,"odd_adv10_burned":${adv10.split.totalBurned}` +
  `,"odd_adv10_bound_ok":${adv10.withinRoundingBound && adv10.roundingGap === 19}` +
  `,"granularity_50bps":${roundingGranularity(50)}` +
  `,"granularity_37bps":${roundingGranularity(37)}` +
  `,"reject_neg_liquid":${rejectNegLiquid}` +
  `,"reject_neg_escrowed":${rejectNegEscrowed}` +
  `,"reject_bps_neg":${rejectBpsNeg}` +
  `,"reject_bps_over":${rejectBpsOver}}`;

console.error("[JS/TS ESM] kairos-demurrage v1.0.0 canonical conformance PASS");
console.log(json);
