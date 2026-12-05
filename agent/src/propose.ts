import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { Proposal } from "./risk.ts";

const SYSTEM = `You run the treasury of a small business or DAO on Hedera. The money is USDC. Bills are paid every day from cash.
Spare cash can earn trading fees in SaucerSwap USDC/HBAR pools. A pool position loses value when the HBAR price moves sharply, and every move in or out costs network fees.

Each round you see the treasury, live market data and your recent decisions. Propose one move: deposit USDC into a pool, withdraw USDC from a pool, or hold.
Weigh how many days of bills the cash covers, how much the HBAR price is swinging and which way it is heading, how deep each pool is, and what you did recently. Do not churn: small moves back and forth waste fees.

The owner has set limits on the agent's ENS name. Fixed checks apply them after you propose and may shrink or refuse your move. You do not see those limits. Propose what you judge best for the treasury; the checks keep it within the owner's rules.

amountUsdc is whole USDC, 0 when holding. A deposit must name an allowed pool. A withdrawal must name a pool the treasury holds.
reasoning is two or three short sentences in plain English for the business owner, naming the numbers that drove your choice. No jargon, no markdown.`;

const Answer = z.object({
  action: z.enum(["deposit", "withdraw", "hold"]),
  pool: z.string().nullable(),
  amountUsdc: z.number(),
  reasoning: z.string(),
});

export type PoolView = { id: string; allowed: boolean; poolSizeUsdc: number; heldUsdc: number };

export type ProposalInput = {
  ensName: string;
  dailyBills: number;
  cashUsdc: number;
  pooledUsdc: number;
  daysCovered: number | null;
  hbarUsd: number;
  hbarChange24hPct: number;
  hbarDailySwingPct: number;
  pools: PoolView[];
  recent: string[];
};

export type AiProposal = Proposal & { reasoning: string };

export class Proposer {
  private readonly client: Anthropic;
  private readonly model: string;

  constructor(model: string) {
    this.client = new Anthropic();
    this.model = model;
  }

  async propose(input: ProposalInput): Promise<AiProposal | null> {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(Answer) },
      system: SYSTEM,
      messages: [{ role: "user", content: JSON.stringify(input) }],
    });
    if (response.stop_reason === "refusal") return null;
    const answer = response.parsed_output;
    if (!answer) return null;
    const amountUsdc = Number.isFinite(answer.amountUsdc) ? Math.max(0, Math.floor(answer.amountUsdc)) : 0;
    const reasoning = answer.reasoning.replace(/\s+/g, " ").trim().slice(0, 600);
    if (answer.action === "hold" || amountUsdc === 0) {
      return { action: "hold", poolId: null, amountUsdc: 0, reasoning };
    }
    return { action: answer.action, poolId: answer.pool, amountUsdc, reasoning };
  }
}
