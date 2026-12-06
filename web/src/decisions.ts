const mirror = "https://testnet.mirrornode.hedera.com";
const hashscan = "https://hashscan.io/testnet";
const actions = ["deposit", "withdraw", "hold"] as const;
const statuses = ["done", "failed", "refused", "awaiting_approval", "hold"] as const;
const sources = ["ai", "rules", "approval"] as const;

export type Decision = {
  sequence: number;
  sequences: number[];
  /** Consensus timestamp of each HCS message, in the same order as sequences. */
  messages: string[];
  id: string | null;
  consensus: string;
  at: string;
  agent: string | null;
  ens: string | null;
  action: (typeof actions)[number];
  status: (typeof statuses)[number];
  pool: string | null;
  amount: number;
  reduced: boolean;
  reason: string;
  proposal: {
    by: (typeof sources)[number];
    action: (typeof actions)[number];
    pool: string | null;
    amount: number;
    reasoning: string | null;
  };
  checks: Array<{ rule: string; passed: boolean; note: string }>;
  state: { cash: number; pooled: number; days: number | null; volatility: number; hbarUsd: number } | null;
  txs: string[];
  error: string | null;
};

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const number = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const nullableString = (value: unknown) => (typeof value === "string" ? value : null);
const member = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === "string" && values.some((item) => item === value);

export function topicUrl(topic: string) {
  return new URL(`/api/v1/topics/${encodeURIComponent(topic)}/messages?order=desc&limit=50`, mirror);
}

export function explorerUrl(topic: string) {
  return `${hashscan}/topic/${encodeURIComponent(topic)}`;
}

/** HashScan opens the exact HCS message from its consensus timestamp. */
export function messageUrl(consensus: string) {
  return /^\d+\.\d{1,9}$/.test(consensus) ? `${hashscan}/transaction/${consensus}` : null;
}

export function transactionUrl(id: string) {
  const match = /^(\d+\.\d+\.\d+)[@-](\d+)[.-](\d{9})$/.exec(id);
  return match ? `${hashscan}/transaction/${match[1]}@${match[2]}.${match[3]}` : null;
}

function parseDecision(bytes: Uint8Array, sequences: number[], messages: string[]): Decision | null {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (!record(value) || value.v !== 1 || typeof value.at !== "string" ||
      !Number.isFinite(Date.parse(value.at)) || !member(actions, value.action) ||
      !member(statuses, value.status) || !number(value.amount) || typeof value.reason !== "string") {
    return null;
  }
  const { proposal, state } = value;
  if (!record(proposal) || !member(sources, proposal.by) ||
      !member(actions, proposal.action) || !number(proposal.amount)) {
    return null;
  }
  // The agent writes an all-zero placeholder with id "rules" when it cannot take a snapshot.
  const snapshot = value.id !== "rules" && record(state) && number(state.cash) && number(state.pooled) &&
    number(state.volatility) && number(state.hbarUsd)
    ? { cash: state.cash, pooled: state.pooled, days: number(state.days) ? state.days : null,
        volatility: state.volatility, hbarUsd: state.hbarUsd }
    : null;

  return {
    sequence: sequences[0],
    sequences,
    messages,
    id: nullableString(value.id),
    consensus: messages[0],
    at: value.at,
    agent: nullableString(value.agent),
    ens: nullableString(value.ens)?.trim() || null,
    action: value.action,
    status: value.status,
    pool: nullableString(value.pool),
    amount: value.amount,
    reduced: value.reduced === true,
    reason: value.reason,
    proposal: {
      by: proposal.by,
      action: proposal.action,
      pool: nullableString(proposal.pool),
      amount: proposal.amount,
      reasoning: nullableString(proposal.reasoning),
    },
    checks: Array.isArray(value.checks) ? value.checks.flatMap((check: unknown) =>
      record(check) && typeof check.rule === "string" && typeof check.passed === "boolean" &&
      typeof check.note === "string" ? [{ rule: check.rule, passed: check.passed, note: check.note }] : []) : [],
    state: snapshot,
    txs: Array.isArray(value.txs) ? value.txs.filter((id): id is string => typeof id === "string") : [],
    error: nullableString(value.error),
  };
}

type Chunk = { sequence: number; consensus: string; payload: string };
type ChunkGroup = { total: number; parts: Map<number, Chunk> };

function decode(chunks: Chunk[]) {
  const first = chunks[0];
  if (!first) return null;
  let parts: Uint8Array[];
  try {
    parts = chunks.map(({ payload }) => Uint8Array.from(atob(payload), (character) => character.charCodeAt(0)));
  } catch {
    return null;
  }
  const bytes = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return parseDecision(bytes, chunks.map(({ sequence }) => sequence), chunks.map(({ consensus }) => consensus));
}

export function decodeMessages(messages: unknown[]): Decision[] {
  const decisions = new Map<number, Decision>();
  const groups = new Map<string, ChunkGroup>();
  for (const item of messages) {
    if (!record(item) || !number(item.sequence_number) || !Number.isSafeInteger(item.sequence_number) ||
        typeof item.consensus_timestamp !== "string" || typeof item.message !== "string") continue;
    const part = { sequence: item.sequence_number, consensus: item.consensus_timestamp, payload: item.message };
    const info = item.chunk_info;
    if (!info || (record(info) && info.total === 1)) {
      const decision = decode([part]);
      if (decision) decisions.set(decision.sequence, decision);
      continue;
    }
    if (!record(info) || !number(info.number) || !Number.isInteger(info.number) ||
        !number(info.total) || !Number.isInteger(info.total) ||
        info.number < 1 || info.number > info.total) continue;
    const id = info.initial_transaction_id;
    const account = record(id) ? nullableString(id.account_id) ?? nullableString(id.account) : null;
    const start = record(id) ? nullableString(id.transaction_valid_start) ?? nullableString(id.valid_start_timestamp) : null;
    const key = typeof id === "string" ? id :
      account && start && record(id) ? `${account}/${start}/${id.nonce ?? 0}/${id.scheduled ?? false}` : null;
    if (!key) continue;
    const group = groups.get(key) ?? { total: info.total, parts: new Map<number, Chunk>() };
    if (group.total !== info.total) continue;
    group.parts.set(info.number, part);
    groups.set(key, group);
  }
  for (const { total, parts } of groups.values()) {
    if (parts.size !== total) continue;
    const ordered = Array.from(parts.entries()).sort(([a], [b]) => a - b).map(([, part]) => part);
    const decision = decode(ordered);
    if (decision) decisions.set(decision.sequence, decision);
  }
  return Array.from(decisions.values()).sort((a, b) => b.sequence - a.sequence);
}

export async function fetchDecisions(topic: string, signal: AbortSignal): Promise<Decision[]> {
  const endpoint = topicUrl(topic);
  let pageUrl: URL | null = endpoint;
  const messages: unknown[] = [];
  let decisions: Decision[] = [];

  for (let page = 0; pageUrl && page < 4; page++) {
    const response = await fetch(pageUrl, { signal, cache: "no-store" });
    if (!response.ok) throw new Error(`Hedera mirror node returned ${response.status}.`);
    const data: unknown = await response.json();
    if (!record(data) || !Array.isArray(data.messages)) throw new Error("Unexpected topic response.");
    messages.push(...data.messages);
    decisions = decodeMessages(messages);
    if (decisions.length >= 12) break;
    const next = record(data.links) ? nullableString(data.links.next) : null;
    pageUrl = next ? new URL(next, endpoint) : null;
    if (pageUrl && (pageUrl.origin !== endpoint.origin || pageUrl.pathname !== endpoint.pathname)) break;
  }
  if (!decisions.length && messages.length) throw new Error("No supported Mandate decisions in the topic response.");
  return decisions.slice(0, 12);
}
