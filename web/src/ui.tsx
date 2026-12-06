import type { ReactNode } from "react";
import type { Decision } from "./decisions";

const icons = {
  overview: <><rect x="3" y="3" width="7" height="7" rx="1.3"/><rect x="14" y="3" width="7" height="7" rx="1.3"/><rect x="3" y="14" width="7" height="7" rx="1.3"/><rect x="14" y="14" width="7" height="7" rx="1.3"/></>,
  treasury: <><path d="M3 8h18M6 8v9m6-9v9m6-9v9M3 21h18M3 6l9-4 9 4"/></>,
  decisions: <><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6m-6 4h6m-6 4h4"/></>,
  evidence: <><path d="M10 13a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 4.3l-1.7 1.8m2.7 4.9a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.7-1.8"/></>,
  arrow: <path d="M4 12h15m-6-6 6 6-6 6"/>, external: <path d="M7 17 17 7M7 7h10v10"/>,
  chevron: <path d="m9 6 6 6-6 6"/>, refresh: <><path d="M20 10a8 8 0 1 0-.8 6M20 4v6h-6"/></>,
  sidebarClose: <><rect x="3" y="5" width="18" height="14"/><path d="M9 5v14m7-10-3 3 3 3"/></>,
  sidebarOpen: <><rect x="3" y="5" width="18" height="14"/><path d="M9 5v14m4-10 3 3-3 3"/></>,
  more: <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  pulse: <path d="M2 12h5l3-7 4 14 3-7h5"/>, cash: <><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 12h.1m11.9 0h.1"/></>,
  pool: <><path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5"/></>,
  shield: <><path d="M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10Z"/><path d="m9 12 2 2 4-4"/></>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  pause: <path d="M9 6v12m6-12v12"/>, check: <path d="m5 12 4 4L19 6"/>, alert: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5m0 4h.01"/></>,
  search: <><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/></>, download: <path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4"/>,
  bell: <><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Z"/><path d="M10 21h4"/></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M8 3v4m8-4v4M3.5 10h17"/></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></>,
  sparkle: <path d="M12 3c.6 4.4 2.6 6.4 7 7-4.4.6-6.4 2.6-7 7-.6-4.4-2.6-6.4-7-7 4.4-.6 6.4-2.6 7-7Zm7 11c.3 1.8 1 2.6 2.5 3-1.5.3-2.2 1.1-2.5 3-.3-1.9-1-2.7-2.5-3 1.5-.4 2.2-1.2 2.5-3Z"/>,
  up: <path d="M12 19V5m-6 6 6-6 6 6"/>, down: <path d="M12 5v14m6-6-6 6-6-6"/>,
  dock: <><rect x="3" y="14" width="18" height="6" rx="3"/><path d="M7 10V7m5 3V4m5 6V7"/></>,
  collapse: <path d="m7 14 5 5 5-5M7 5l5 5 5-5"/>,
  globe: <><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.6 5.6 3.6 9s-1.1 6.4-3.6 9c-2.5-2.6-3.6-5.6-3.6-9S9.5 5.6 12 3Z"/></>,
  bot: <><rect x="4" y="8" width="16" height="12" rx="4"/><path d="M12 4v4m-3.5 5.5v1m7-1v1M9 17.5h6"/></>,
  gauge: <><path d="M4 18a8 8 0 1 1 16 0"/><path d="m12 14 4-4"/></>,
  filter: <path d="M4 6h16M7 12h10m-7 6h4"/>,
  fingerprint:<><path d="M4 12a8 8 0 0 1 16 0m-4 6c.7-1.2 1-3.2 1-6a5 5 0 0 0-10 0c0 2-.4 3.7-1.3 5m3.8 3c1.6-2.5 2.5-5.1 2.5-8m1 9c.8-1.3 1.3-2.7 1.6-4.2"/></>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof icons;
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{icons[name]}</svg>;
}

export function Brand() {
  return <><span className="mark" aria-hidden="true"><i /><i /><i /></span><span>Mandate</span></>;
}

export const statusLabels = { done: "Executed", failed: "Execution failed", refused: "Refused", awaiting_approval: "Awaiting approval", hold: "Held" };
export const actionLabels = { deposit: "Deposit", withdraw: "Withdraw", hold: "Hold" };
export const proposalSources = { ai: "AI proposal", rules: "Rule-based proposal", approval: "Approved proposal" };
export const amount = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
export const date = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const fullDate = new Intl.DateTimeFormat("en", { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
export const usdc = (value: number) => `${amount.format(value)} USDC`;
export function statusLabel(decision: Decision) {
  return decision.status === "done" && decision.reduced ? "Reduced and executed" : statusLabels[decision.status];
}
export function Status({ decision }: { decision: Decision }) {
  return <span className={`status status--${decision.status}`}><span />{statusLabel(decision)}</span>;
}
