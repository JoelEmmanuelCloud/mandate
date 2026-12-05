import { TopicMessageSubmitTransaction } from "@hashgraph/sdk";
import type { Hedera } from "./hedera.ts";
import type { Action, Check, Decision } from "./risk.ts";
import type { ExecutedStep } from "./saucerswap.ts";

export type LogEntry = {
  v: 1;
  at: string;
  ens: string;
  agent: string | null;
  id: string;
  action: Decision["action"];
  status: Decision["status"] | "done" | "failed";
  pool: string | null;
  proposed: number;
  amount: number;
  reduced: boolean;
  reason: string;
  proposal: {
    by: "ai" | "rules" | "approval";
    action: Action;
    pool: string | null;
    amount: number;
    reasoning: string | null;
  };
  checks: Check[];
  state: { cash: number; pooled: number; days: number | null; volatility: number; hbarUsd: number };
  txs: string[];
  error?: string;
};

export async function writeLog(hedera: Hedera, topicId: string, entry: LogEntry): Promise<string> {
  const tx = new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(JSON.stringify(entry)).setMaxChunks(5);
  const response = await tx.execute(hedera.client);
  await response.getReceipt(hedera.client);
  return response.transactionId.toString();
}

export function stepsToTxs(steps: ExecutedStep[]): string[] {
  return steps.map((s) => s.transactionId);
}
