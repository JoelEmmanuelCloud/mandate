import { createHash } from "node:crypto";
import type { Rules } from "./ens.ts";

export type PoolHolding = { poolId: string; valueUsdc: number };

export type Snapshot = {
  cashUsdc: number;
  holdings: PoolHolding[];
  hbarForFees: number;
  dailyVolatilityPct: number;
  hbarUsd: number;
};

export type Limits = {
  minMoveUsdc: number;
  minHbarForFees: number;
};

export type Check = { rule: string; passed: boolean; note: string };

export type Action = "deposit" | "withdraw" | "hold";

export type Status = "execute" | "refused" | "awaiting_approval" | "hold";

export type Decision = {
  id: string;
  action: Action;
  poolId: string | null;
  proposedUsdc: number;
  amountUsdc: number;
  status: Status;
  reduced: boolean;
  checks: Check[];
  reason: string;
};

export type Proposal = { action: Action; poolId: string | null; amountUsdc: number };

export type Approval ={ id: string; action: Action; poolId: string | null; amountUsdc: number };

export type Totals = {
  pooledUsdc: number;
  totalUsdc: number;
  reserveUsdc: number;
  daysCovered: number;
};

export function totals(rules: Rules, s: Snapshot): Totals {
  const pooledUsdc = s.holdings.reduce((sum, h) => sum + h.valueUsdc, 0);
  return {
    pooledUsdc,
    totalUsdc: s.cashUsdc + pooledUsdc,
    reserveUsdc: rules.reserveDays * rules.dailyBills,
    daysCovered: rules.dailyBills > 0 ? s.cashUsdc / rules.dailyBills : Number.POSITIVE_INFINITY,
  };
}

export function decisionId(action: Action, poolId: string | null, amountUsdc: number): string {
  return createHash("sha256")
    .update(`${action}|${poolId ?? "-"}|${amountUsdc.toFixed(2)}`)
    .digest("hex")
    .slice(0, 10);
}

const usd = (n: number) => `${n.toFixed(2)} USDC`;
const days = (n: number) => (Number.isFinite(n) ? `${Math.floor(n * 10) / 10}` : "unlimited");
const pct = (n: number) => `${n.toFixed(1)}%`;

function make(
  action: Action,
  poolId: string | null,
  proposedUsdc: number,
  amountUsdc: number,
  status: Status,
  checks: Check[],
  reason: string,
): Decision {
  const rounded = Math.floor(amountUsdc * 100) / 100;
  return {
    id: decisionId(action, poolId, rounded),
    action,
    poolId,
    proposedUsdc: Math.floor(proposedUsdc * 100) / 100,
    amountUsdc: rounded,
    status,
    reduced: status !== "refused" && rounded < Math.floor(proposedUsdc * 100) / 100,
    checks,
    reason,
  };
}

export function decide(
  rules: Rules,
  s: Snapshot,
  limits: Limits,
  ensName: string,
  approval: Approval | null,
  proposal: Proposal | null = null,
): Decision {
  const t = totals(rules, s);
  const checks: Check[] = [];

  if (rules.paused) {
    return make("hold", null, 0, 0, "hold", checks, `Paused: the owner set mandate.paused on ${ensName}.`);
  }

  const feesOk = s.hbarForFees >= limits.minHbarForFees;
  checks.push({
    rule: "fees",
    passed: feesOk,
    note: `${s.hbarForFees.toFixed(2)} HBAR for network fees, need at least ${limits.minHbarForFees}`,
  });
  if (!feesOk) {
    return make(
      "hold",
      null,
      0,
      0,
      "hold",
      checks,
      `Holding: only ${s.hbarForFees.toFixed(2)} HBAR left to pay network fees.`,
    );
  }

  const largest = [...s.holdings].sort((a, b) => b.valueUsdc - a.valueUsdc)[0];

  const banned = s.holdings.find((h) => !rules.pools.includes(h.poolId) && h.valueUsdc >= limits.minMoveUsdc);
  if (banned) {
    checks.push({ rule: "mandate.pools", passed: false, note: `${banned.poolId} is no longer on the allowed list` });
    return withdraw(
      limits,
      banned,
      banned.valueUsdc,
      rules,
      checks,
      `Pool ${banned.poolId} is no longer allowed by mandate.pools on ${ensName}`,
    );
  }

  const tooVolatile = s.dailyVolatilityPct > rules.maxVolatility;
  checks.push({
    rule: "mandate.maxVolatility",
    passed: !tooVolatile,
    note: `HBAR price swings ${pct(s.dailyVolatilityPct)} a day, limit ${pct(rules.maxVolatility)}`,
  });

  if (tooVolatile && largest && largest.valueUsdc >= limits.minMoveUsdc) {
    return withdraw(
      limits,
      largest,
      largest.valueUsdc,
      rules,
      checks,
      `Prices are swinging ${pct(s.dailyVolatilityPct)} a day; the rule on ${ensName} allows ${pct(rules.maxVolatility)}`,
    );
  }

  const shortOfCash = s.cashUsdc < t.reserveUsdc;
  checks.push({
    rule: "mandate.reserveDays",
    passed: !shortOfCash,
    note: `cash covers ${days(t.daysCovered)} days of bills, rule says keep ${rules.reserveDays}`,
  });

  if (shortOfCash && largest && largest.valueUsdc >= limits.minMoveUsdc) {
    const shortfall = t.reserveUsdc - s.cashUsdc;
    return withdraw(
      limits,
      largest,
      Math.min(shortfall, largest.valueUsdc),
      rules,
      checks,
      `Cash covers only ${days(t.daysCovered)} days of bills; the rule on ${ensName} says keep ${rules.reserveDays}`,
    );
  }

  if (proposal?.action === "hold") {
    return make("hold", null, 0, 0, "hold", checks, "Holding: the agent chose not to move money this round.");
  }

  if (proposal?.action === "withdraw") {
    const holding = s.holdings.find((h) => h.poolId === proposal.poolId);
    if (!holding || holding.valueUsdc < limits.minMoveUsdc) {
      return make(
        "withdraw",
        proposal.poolId,
        proposal.amountUsdc,
        0,
        "refused",
        checks,
        `Refused: the agent asked to pull ${usd(proposal.amountUsdc)} from ${proposal.poolId ?? "no pool"}, but nothing is held there.`,
      );
    }
    return withdraw(
      limits,
      holding,
      Math.min(proposal.amountUsdc, holding.valueUsdc),
      rules,
      checks,
      `The agent chose to pull money back from ${holding.poolId}`,
    );
  }

  if (proposal?.action === "deposit") {
    const target = proposal.poolId;
    const allowed = target !== null && rules.pools.includes(target);
    checks.push({
      rule: "mandate.pools",
      passed: allowed,
      note: `${target ?? "no pool"} ${allowed ? "is" : "is not"} on the allowed list`,
    });
    if (!allowed || target === null) {
      return make(
        "deposit",
        target,
        proposal.amountUsdc,
        0,
        "refused",
        checks,
        `Refused: ${target ?? "no pool"} is not one of the pools mandate.pools on ${ensName} allows.`,
      );
    }
    return deposit(rules, s, t, limits, ensName, approval, checks, target, proposal.amountUsdc, tooVolatile);
  }

  let poolId: string | null = null;
  let room = 0;
  for (const candidate of rules.pools) {
    const held = s.holdings.find((h) => h.poolId === candidate)?.valueUsdc ?? 0;
    const candidateRoom = (rules.maxPoolShare / 100) * t.totalUsdc - held;
    if (candidateRoom > room) {
      room = candidateRoom;
      poolId = candidate;
    }
  }
  if (poolId === null || Math.min(room, s.cashUsdc) < limits.minMoveUsdc) {
    checks.push({
      rule: "mandate.maxPoolShare",
      passed: false,
      note: poolId
        ? `${poolId} can take ${usd(Math.max(0, room))} more before it holds ${pct(rules.maxPoolShare)} of the treasury`
        : `every allowed pool already holds ${pct(rules.maxPoolShare)} of the treasury`,
    });
    return make(
      "hold",
      poolId,
      0,
      0,
      "hold",
      checks,
      `Holding: the allowed pools already hold what the rule on ${ensName} allows (${pct(rules.maxPoolShare)} of the treasury).`,
    );
  }
  return deposit(rules, s, t, limits, ensName, approval, checks, poolId, Math.min(room, s.cashUsdc), tooVolatile);
}

function deposit(
  rules: Rules,
  s: Snapshot,
  t: Totals,
  limits: Limits,
  ensName: string,
  approval: Approval | null,
  checks: Check[],
  poolId: string,
  requested: number,
  tooVolatile: boolean,
): Decision {
  const held = s.holdings.find((h) => h.poolId === poolId)?.valueUsdc ?? 0;
  const room = (rules.maxPoolShare / 100) * t.totalUsdc - held;
  const notes: string[] = [];
  let amount = requested;
  if (amount > s.cashUsdc) {
    amount = s.cashUsdc;
    notes.push(`only ${usd(s.cashUsdc)} in cash`);
  }
  const shareOk = amount <= room;
  checks.push({
    rule: "mandate.maxPoolShare",
    passed: shareOk,
    note: `${poolId} can take ${usd(Math.max(0, room))} more before it holds ${pct(rules.maxPoolShare)} of the treasury`,
  });
  if (!shareOk) {
    if (room < limits.minMoveUsdc) {
      return make(
        "deposit",
        poolId,
        requested,
        0,
        "refused",
        checks,
        `Refused: ${poolId} already holds ${pct(rules.maxPoolShare)} of the treasury, the most the rule on ${ensName} allows.`,
      );
    }
    amount = room;
    notes.push(`at most ${pct(rules.maxPoolShare)} of the treasury in one pool`);
  }

  if (tooVolatile) {
    return make(
      "deposit",
      poolId,
      requested,
      0,
      "refused",
      checks,
      `Refused: prices are swinging ${pct(s.dailyVolatilityPct)} a day; the rule on ${ensName} allows ${pct(rules.maxVolatility)}.`,
    );
  }

  const spare = s.cashUsdc - t.reserveUsdc;
  if (amount > spare) {
    if (spare < limits.minMoveUsdc) {
      const daysAfter =
        rules.dailyBills > 0 ? (s.cashUsdc - amount) / rules.dailyBills : Number.POSITIVE_INFINITY;
      return make(
        "deposit",
        poolId,
        requested,
        0,
        "refused",
        checks,
        `Refused: only ${days(daysAfter)} days of bills would be left; the rule on ${ensName} says keep ${rules.reserveDays}. (Proposed: ${usd(requested)} into ${poolId}.)`,
      );
    }
    amount = spare;
    notes.push(`keep ${rules.reserveDays} days of bills`);
  }
  const overMax = amount > rules.maxTrade;
  checks.push({
    rule: "mandate.maxTrade",
    passed: !overMax,
    note: `move of ${usd(amount)}, largest allowed ${usd(rules.maxTrade)}`,
  });
  if (overMax) {
    amount = rules.maxTrade;
    notes.push(`largest trade ${usd(rules.maxTrade)}`);
  }
  if (amount < limits.minMoveUsdc) {
    return make(
      "deposit",
      poolId,
      requested,
      0,
      "refused",
      checks,
      `Refused: after the limits on ${ensName} the move would be ${usd(amount)}, too small to be worth the fees.`,
    );
  }

  const base =
    notes.length > 0
      ? `Deposit ${usd(amount)} into ${poolId}, made smaller from ${usd(requested)} by the rules on ${ensName} (${notes.join(", ")})`
      : `Deposit ${usd(amount)} into ${poolId}`;
  const keepNote = `${days(rules.dailyBills > 0 ? (s.cashUsdc - amount) / rules.dailyBills : Number.POSITIVE_INFINITY)} days of bills stay in cash`;

  const needsApproval = amount > rules.approvalAbove;
  checks.push({
    rule: "mandate.approvalAbove",
    passed: !needsApproval,
    note: `moves above ${usd(rules.approvalAbove)} need the owner`,
  });
  if (needsApproval) {
    const pendingId = decisionId("deposit", poolId, Math.floor(amount * 100) / 100);
    const approved =
      approval !== null &&
      approval.action === "deposit" &&
      approval.poolId === poolId &&
      rules.approvedId === approval.id;
    if (approved) {
      const finalAmount = Math.min(amount, approval.amountUsdc);
      return make("deposit", poolId, requested, finalAmount, "execute", checks, `${base}, approved by the owner on ${ensName}; ${keepNote}.`);
    }
    return make(
      "deposit",
      poolId,
      requested,
      amount,
      "awaiting_approval",
      checks,
      `${base}: waiting for the owner, because it is above ${usd(rules.approvalAbove)}. To approve, set mandate.approve to ${pendingId} on ${ensName}.`,
    );
  }

  return make("deposit", poolId, requested, amount, "execute", checks, `${base}; ${keepNote}.`);
}

function withdraw(
  limits: Limits,
  holding: PoolHolding,
  wanted: number,
  rules: Rules,
  checks: Check[],
  why: string,
): Decision {
  let amount = wanted;
  const overMax = amount > rules.maxTrade;
  checks.push({
    rule: "mandate.maxTrade",
    passed: !overMax,
    note: `move of ${usd(wanted)}, largest allowed ${usd(rules.maxTrade)}`,
  });
  if (overMax) amount = rules.maxTrade;
  if (amount < limits.minMoveUsdc) {
    return make(
      "withdraw",
      holding.poolId,
      wanted,
      0,
      "refused",
      checks,
      `${why}, but the largest-trade rule (${usd(rules.maxTrade)}) leaves a move too small to make.`,
    );
  }
  const sized = overMax ? `${usd(amount)} (made smaller from ${usd(wanted)} by the largest-trade rule)` : usd(amount);
  return make("withdraw", holding.poolId, wanted, amount, "execute", checks, `${why}. Pulling ${sized} back to cash from ${holding.poolId}.`);
}
