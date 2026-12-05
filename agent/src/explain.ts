import Anthropic from "@anthropic-ai/sdk";
import type { Rules } from "./ens.ts";
import type { Decision, Snapshot, Totals } from "./risk.ts";

const SYSTEM = `You explain the decisions of a treasury agent to the business owner who set its rules.
The decision is already final. Fixed rule checks made it, and you must not change, question or add to it.
Write two or three short sentences in plain English that a non-technical owner understands.
Say what the agent did or did not do, the numbers that mattered, and which rule on the ENS name drove it.
No jargon, no markdown, no greetings, no advice.`;

export class Explainer {
  private readonly client: Anthropic;
  private readonly model: string;

  constructor(model: string) {
    this.client = new Anthropic();
    this.model = model;
  }

  async explain(ensName: string, rules: Rules, snapshot: Snapshot, t: Totals, decision: Decision): Promise<string | null> {
    const facts = {
      ensName,
      rules: { ...rules, approvedId: undefined },
      cashUsdc: round(snapshot.cashUsdc),
      pooledUsdc: round(t.pooledUsdc),
      daysOfBillsCovered: Number.isFinite(t.daysCovered) ? round(t.daysCovered) : "unlimited",
      hbarDailySwingPct: round(snapshot.dailyVolatilityPct),
      decision: {
        action: decision.action,
        status: decision.status,
        pool: decision.poolId,
        proposedUsdc: decision.proposedUsdc,
        finalUsdc: decision.amountUsdc,
        madeSmaller: decision.reduced,
        ruleSummary: decision.reason,
        checks: decision.checks,
      },
    };
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 1024,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: SYSTEM,
      messages: [{ role: "user", content: JSON.stringify(facts) }],
    });
    if (response.stop_reason === "refusal") return null;
    const text = response.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    return text === "" ? null : text.slice(0, 600);
  }
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
