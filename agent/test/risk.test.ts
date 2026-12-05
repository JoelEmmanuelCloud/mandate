import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseRules, type Rules } from "../src/ens.ts";
import { dailyVolatility } from "../src/prices.ts";
import { decide, type Approval, type Snapshot } from "../src/risk.ts";

const ENS = "treasury.mandate.eth";
const POOL = "0.0.2661044";
const limits = { minMoveUsdc: 1, minHbarForFees: 5 };

function rules(overrides: Partial<Rules> = {}): Rules {
  return {
    reserveDays: 14,
    dailyBills: 50,
    maxTrade: 500,
    maxPoolShare: 60,
    maxVolatility: 15,
    approvalAbove: 10_000,
    pools: [POOL],
    paused: false,
    approvedId: null,
    ...overrides,
  };
}

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return { cashUsdc: 2000, holdings: [], hbarForFees: 50, dailyVolatilityPct: 5, hbarUsd: 0.05, ...overrides };
}

describe("decide", () => {
  it("refuses a deposit that would break the cash reserve and says why", () => {
    const d = decide(rules({ maxPoolShare: 80 }), snapshot({ cashUsdc: 650 }), limits, ENS, null);
    assert.equal(d.status, "refused");
    assert.equal(d.amountUsdc, 0);
    assert.match(d.reason, /^Refused: only 2\.6 days of bills would be left; the rule on treasury\.mandate\.eth says keep 14\./);
  });

  it("shrinks a deposit to the largest-trade rule, and follows the rule when it changes", () => {
    const first = decide(rules({ maxTrade: 500 }), snapshot(), limits, ENS, null);
    assert.equal(first.status, "execute");
    assert.equal(first.proposedUsdc, 1200);
    assert.equal(first.amountUsdc, 500);
    assert.equal(first.reduced, true);

    const second = decide(rules({ maxTrade: 50 }), snapshot(), limits, ENS, null);
    assert.equal(second.status, "execute");
    assert.equal(second.amountUsdc, 50);
    assert.match(second.reason, /largest trade 50\.00 USDC/);
  });

  it("keeps the reserve when spare cash is less than the pool has room for", () => {
    const d = decide(rules({ maxTrade: 5000 }), snapshot({ cashUsdc: 1000 }), limits, ENS, null);
    assert.equal(d.status, "execute");
    assert.equal(d.amountUsdc, 300);
    assert.match(d.reason, /keep 14 days of bills/);
  });

  it("stops at the pool share limit", () => {
    const d = decide(
      rules(),
      snapshot({ cashUsdc: 800, holdings: [{ poolId: POOL, valueUsdc: 1200 }] }),
      limits,
      ENS,
      null,
    );
    assert.equal(d.status, "hold");
    assert.match(d.reason, /60\.0% of the treasury/);
  });

  it("pulls money back when cash runs low, within the largest-trade rule", () => {
    const d = decide(
      rules({ maxTrade: 100 }),
      snapshot({ cashUsdc: 400, holdings: [{ poolId: POOL, valueUsdc: 1000 }] }),
      limits,
      ENS,
      null,
    );
    assert.equal(d.action, "withdraw");
    assert.equal(d.status, "execute");
    assert.equal(d.proposedUsdc, 300);
    assert.equal(d.amountUsdc, 100);
  });

  it("pulls money back when prices swing too much", () => {
    const d = decide(
      rules(),
      snapshot({ dailyVolatilityPct: 20, holdings: [{ poolId: POOL, valueUsdc: 300 }] }),
      limits,
      ENS,
      null,
    );
    assert.equal(d.action, "withdraw");
    assert.equal(d.amountUsdc, 300);
    assert.match(d.reason, /swinging 20\.0% a day/);
  });

  it("refuses deposits while prices swing too much and nothing is pooled", () => {
    const d = decide(rules(), snapshot({ dailyVolatilityPct: 20 }), limits, ENS, null);
    assert.equal(d.status, "refused");
    assert.equal(d.action, "deposit");
  });

  it("leaves a pool the owner removed from the allowed list", () => {
    const d = decide(
      rules({ pools: ["0.0.999"] }),
      snapshot({ holdings: [{ poolId: POOL, valueUsdc: 200 }] }),
      limits,
      ENS,
      null,
    );
    assert.equal(d.action, "withdraw");
    assert.equal(d.poolId, POOL);
  });

  it("waits for the owner on big moves, then acts once the matching approval is on the name", () => {
    const r = rules({ approvalAbove: 100 });
    const waiting = decide(r, snapshot(), limits, ENS, null);
    assert.equal(waiting.status, "awaiting_approval");
    assert.match(waiting.reason, new RegExp(`set mandate.approve to ${waiting.id}`));

    const approval: Approval = {
      id: waiting.id,
      action: waiting.action,
      poolId: waiting.poolId,
      amountUsdc: waiting.amountUsdc,
    };
    const unapproved = decide(r, snapshot(), limits, ENS, approval);
    assert.equal(unapproved.status, "awaiting_approval");

    const approved = decide({ ...r, approvedId: waiting.id }, snapshot(), limits, ENS, approval);
    assert.equal(approved.status, "execute");
    assert.equal(approved.amountUsdc, 500);
  });

  it("does nothing while paused or short of fee money", () => {
    assert.equal(decide(rules({ paused: true }), snapshot(), limits, ENS, null).status, "hold");
    assert.equal(decide(rules(), snapshot({ hbarForFees: 1 }), limits, ENS, null).status, "hold");
  });
});

describe("parseRules", () => {
  const raw = {
    reserveDays: "14",
    dailyBills: "50",
    maxTrade: "500",
    maxPoolShare: "60",
    maxVolatility: "15",
    approvalAbove: "1000",
    pools: "0.0.2661044, 0.0.1",
    paused: null,
    approve: null,
  };

  it("reads complete rules", () => {
    const result = parseRules(raw);
    assert.ok(result.ok);
    assert.deepEqual(result.rules.pools, ["0.0.2661044", "0.0.1"]);
    assert.equal(result.rules.paused, false);
  });

  it("refuses to run on missing or broken rules", () => {
    const result = parseRules({ ...raw, maxTrade: null, maxPoolShare: "150", pools: "abc" });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.problems.length, 3);
      assert.match(result.problems.join(" "), /mandate\.maxTrade is not set/);
    }
  });
});

describe("dailyVolatility", () => {
  it("is zero for a flat price and grows with swings", () => {
    const hour = 3_600_000;
    const flat: [number, number][] = Array.from({ length: 25 }, (_, i) => [i * hour, 1]);
    const swinging: [number, number][] = Array.from({ length: 25 }, (_, i) => [i * hour, i % 2 ? 1.02 : 0.98]);
    assert.equal(dailyVolatility(flat), 0);
    assert.ok(dailyVolatility(swinging) > 10);
  });
});
