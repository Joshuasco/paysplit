import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeRequestedMinor } from "../allocation-preview.ts";
import {
  formatMoney,
  formatMoneyExact,
  formatOrdinalDay,
  formatRuleValue,
  maskAccount,
} from "../format.ts";

describe("PaySplit frontend allocation & formatting helpers", () => {
  it("computes fixed and basis-point percentage allocations accurately with floor rounding", () => {
    assert.equal(computeRequestedMinor(85_000_000, "fixed", 5_000_000), 5_000_000);
    // 20% = 2000 bps of NGN 850,000 (85,000,000 kobo) = 17,000,000 kobo (NGN 170,000)
    assert.equal(computeRequestedMinor(85_000_000, "percentage", 2000), 17_000_000);
    // Odd value rounds down in minor units so it never over-allocates
    assert.equal(computeRequestedMinor(10_001, "percentage", 3333), 3333);
  });

  it("formats currency, rule values, masked account numbers, and ordinal days", () => {
    assert.equal(formatMoney(85_000_000, "NGN"), "₦850,000");
    assert.equal(formatMoneyExact(125_50, "NGN"), "₦125.50");
    assert.equal(formatRuleValue("percentage", 1500, "NGN"), "15%");
    assert.equal(formatRuleValue("fixed", 5_000_000, "NGN"), "₦50,000");
    assert.equal(maskAccount("1029384756"), "******4756");
    assert.equal(formatOrdinalDay(25), "25th of month");
  });
});
