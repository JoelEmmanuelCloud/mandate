import type { Decision } from "./decisions";

export type Snapshot = {
  sequence: number;
  at: string;
  cash: number;
  pooled: number;
  total: number;
  days: number | null;
  volatility: number;
  hbarUsd: number;
};

/** Treasury snapshots in recording order (oldest first). */
export function snapshotsOf(decisions: Decision[]): Snapshot[] {
  return decisions.flatMap((decision) => decision.state ? [{
    sequence: decision.sequence,
    at: decision.at,
    cash: decision.state.cash,
    pooled: decision.state.pooled,
    total: decision.state.cash + decision.state.pooled,
    days: decision.state.days,
    volatility: decision.state.volatility,
    hbarUsd: decision.state.hbarUsd,
  }] : []).sort((a, b) => a.sequence - b.sequence);
}

export function change(series: number[]) {
  if (series.length < 2) return null;
  const last = series[series.length - 1];
  const previous = series[series.length - 2];
  return { value: last - previous, percent: previous ? (last - previous) / previous * 100 : null };
}

export const periods = [
  { id: "all", label: "All records", ms: Infinity },
  { id: "24h", label: "Last 24 hours", ms: 864e5 },
  { id: "7d", label: "Last 7 days", ms: 7 * 864e5 },
  { id: "30d", label: "Last 30 days", ms: 30 * 864e5 },
] as const;
export type PeriodId = (typeof periods)[number]["id"];

export function inPeriod(decisions: Decision[], period: PeriodId, now = Date.now()) {
  const span = periods.find((item) => item.id === period)?.ms ?? Infinity;
  return span === Infinity ? decisions : decisions.filter((decision) => now - Date.parse(decision.at) <= span);
}

/** A move above the approval limit that is waiting for the owner did not break a rule: it needs a sign-off. */
export function checkResult(decision: Decision, check: Decision["checks"][number]): "pass" | "fail" | "owner" {
  if (check.passed) return "pass";
  return decision.status === "awaiting_approval" && /(^|\.)approvalAbove$/.test(check.rule) ? "owner" : "fail";
}

export function checkStats(decisions: Decision[]) {
  const rules = new Map<string, { rule: string; passed: number; total: number }>();
  let checked = 0;
  let clean = 0;
  for (const decision of decisions) {
    if (!decision.checks.length) continue;
    checked++;
    if (decision.checks.every((check) => checkResult(decision, check) !== "fail")) clean++;
    for (const check of decision.checks) {
      const rule = check.rule.replace(/^mandate\./, "");
      const entry = rules.get(rule) ?? { rule, passed: 0, total: 0 };
      entry.total++;
      if (checkResult(decision, check) !== "fail") entry.passed++;
      rules.set(rule, entry);
    }
  }
  return { checked, clean, rules: [...rules.values()].sort((a, b) => b.total - a.total || a.rule.localeCompare(b.rule)) };
}

export function countBy<T extends string>(decisions: Decision[], pick: (decision: Decision) => T, keys: readonly T[]) {
  return keys.map((key) => ({ key, count: decisions.filter((decision) => pick(decision) === key).length }));
}

export function movements(decisions: Decision[]) {
  const executed = decisions.filter((decision) => decision.status === "done");
  const sum = (action: Decision["action"]) => executed.filter((decision) => decision.action === action).reduce((total, decision) => total + decision.amount, 0);
  return { deposited: sum("deposit"), withdrawn: sum("withdraw"), executed: executed.length, txs: decisions.reduce((total, decision) => total + decision.txs.length, 0) };
}

const relativeFormat = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "narrow" });
export function relative(at: string, now = Date.now()) {
  const seconds = Math.round((Date.parse(at) - now) / 1000);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, size] of units) if (Math.abs(seconds) >= size) return relativeFormat.format(Math.round(seconds / size), unit);
  return "just now";
}

/** A round axis maximum just above the data. */
export function niceMax(value: number) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((factor) => factor * power >= value * 1.08) ?? 10;
  return step * power;
}
