import { agentIdentity, type Config } from "./config.ts";
import type { Ens, Rules } from "./ens.ts";
import type { Hedera } from "./hedera.ts";
import { stepsToTxs, writeLog, type LogEntry } from "./log.ts";
import { fetchMarketData } from "./prices.ts";
import type { AiProposal, ProposalInput, Proposer } from "./propose.ts";
import { decide, totals, type Approval, type Decision, type PoolHolding, type Proposal, type Snapshot } from "./risk.ts";
import { fromUnits, type Position, type SaucerSwap } from "./saucerswap.ts";

export class Agent {
  private readonly config: Config;
  private readonly hedera: Hedera;
  private readonly ens: Ens;
  private readonly swap: SaucerSwap;
  private readonly proposer: Proposer | null;
  private readonly knownPools = new Set<string>();
  private readonly pending = new Map<string, Approval>();
  private readonly usedApprovals = new Set<string>();
  private lastLogKey: string | null = null;
  private lastStatusKey: string | null = null;
  private readonly recent: string[] = [];

  constructor(config: Config, hedera: Hedera, ens: Ens, swap: SaucerSwap, proposer: Proposer | null) {
    this.config = config;
    this.hedera = hedera;
    this.ens = ens;
    this.swap = swap;
    this.proposer = proposer;
  }

  async tick(): Promise<void> {
    const at = new Date().toISOString();
    const rulesResult = await this.ens.readRules();
    if (!rulesResult.ok) {
      const reason = `Holding: the rules on ${this.ens.name} are not usable: ${rulesResult.problems.join("; ")}.`;
      await this.record({
        v: 1,
        at,
        ens: this.ens.name,
        agent: agentIdentity(this.config),
        id: "rules",
        action: "hold",
        status: "hold",
        pool: null,
        proposed: 0,
        amount: 0,
        reduced: false,
        reason,
        proposal: { by: "rules", action: "hold", pool: null, amount: 0, reasoning: null },
        checks: [],
        state: { cash: 0, pooled: 0, days: null, volatility: 0, hbarUsd: 0 },
        txs: [],
      });
      return;
    }
    const rules = rulesResult.rules;
    for (const p of rules.pools) this.knownPools.add(p);

    const account = this.hedera.accountId.toString();
    const [tokens, tinybar, market, positions] = await Promise.all([
      this.hedera.mirror.tokenBalances(account),
      this.hedera.mirror.hbarBalance(account),
      fetchMarketData(this.config.PRICE_HISTORY_URL),
      this.readPositions(account),
    ]);

    const snapshot: Snapshot = {
      cashUsdc: fromUnits(tokens.get(this.config.USDC_TOKEN_ID) ?? 0n),
      holdings: positions.map<PoolHolding>((p) => ({ poolId: p.pool.id, valueUsdc: p.valueUsdc })),
      hbarForFees: Number(tinybar) / 1e8,
      dailyVolatilityPct: market.dailyVolatilityPct,
      hbarUsd: market.hbarUsd,
    };
    const t = totals(rules, snapshot);

    const approval = this.approvalFor(rules);
    let by: LogEntry["proposal"]["by"] = "rules";
    let proposal: Proposal | null = null;
    let reasoning: string | null = null;
    if (approval) {
      by = "approval";
      proposal = { action: approval.action, poolId: approval.poolId, amountUsdc: approval.amountUsdc };
    } else if (!rules.paused) {
      const ai = await this.propose({
        ensName: this.ens.name,
        dailyBills: rules.dailyBills,
        cashUsdc: round(snapshot.cashUsdc),
        pooledUsdc: round(t.pooledUsdc),
        daysCovered: Number.isFinite(t.daysCovered) ? round(t.daysCovered) : null,
        hbarUsd: market.hbarUsd,
        hbarChange24hPct: round(market.change24hPct),
        hbarDailySwingPct: round(market.dailyVolatilityPct),
        pools: positions.map((p) => ({
          id: p.pool.id,
          allowed: rules.pools.includes(p.pool.id),
          poolSizeUsdc: round(2 * fromUnits(p.pool.usdcReserve)),
          heldUsdc: round(p.valueUsdc),
        })),
        recent: [...this.recent],
      });
      if (ai) {
        by = "ai";
        proposal = { action: ai.action, poolId: ai.poolId, amountUsdc: ai.amountUsdc };
        reasoning = ai.reasoning;
      }
    }

    const decision = decide(
      rules,
      snapshot,
      { minMoveUsdc: this.config.MIN_MOVE_USDC, minHbarForFees: this.config.MIN_HBAR_FOR_FEES },
      this.ens.name,
      approval,
      proposal,
    );

    if (decision.status === "awaiting_approval") {
      this.pending.set(decision.id, {
        id: decision.id,
        action: decision.action,
        poolId: decision.poolId,
        amountUsdc: decision.amountUsdc,
      });
    }

    let status: LogEntry["status"] = decision.status;
    let txs: string[] = [];
    let error: string | undefined;
    if (decision.status === "execute") {
      try {
        txs = await this.act(decision, positions);
        status = "done";
        if (approval && rules.approvedId === approval.id) {
          this.usedApprovals.add(approval.id);
          this.pending.delete(approval.id);
        }
      } catch (e) {
        status = "failed";
        error = e instanceof Error ? e.message : String(e);
      }
    }

    const asked = proposal
      ? `${proposal.action}${proposal.action === "hold" ? "" : ` ${proposal.amountUsdc} USDC ${proposal.action === "deposit" ? "into" : "from"} ${proposal.poolId}`}`
      : "nothing";
    this.recent.push(`${at.slice(0, 16)}Z proposed ${asked}; outcome ${status}: ${decision.reason}`);
    if (this.recent.length > 6) this.recent.shift();
    const entry: LogEntry = {
      v: 1,
      at,
      ens: this.ens.name,
      agent: agentIdentity(this.config),
      id: decision.id,
      action: decision.action,
      status,
      pool: decision.poolId,
      proposed: decision.proposedUsdc,
      amount: decision.amountUsdc,
      reduced: decision.reduced,
      reason: decision.reason,
      proposal: {
        by,
        action: proposal?.action ?? decision.action,
        pool: proposal ? proposal.poolId : decision.poolId,
        amount: proposal ? proposal.amountUsdc : decision.proposedUsdc,
        reasoning,
      },
      checks: decision.checks,
      state: {
        cash: round(snapshot.cashUsdc),
        pooled: round(t.pooledUsdc),
        days: Number.isFinite(t.daysCovered) ? round(t.daysCovered) : null,
        volatility: round(snapshot.dailyVolatilityPct),
        hbarUsd: snapshot.hbarUsd,
      },
      txs,
      ...(error ? { error } : {}),
    };
    await this.record(entry);
    await this.updateStatus(entry, at);
  }

  private approvalFor(rules: Rules): Approval | null {
    const id = rules.approvedId;
    if (!id || this.usedApprovals.has(id)) return null;
    return this.pending.get(id) ?? null;
  }

  private async readPositions(account: string): Promise<Position[]> {
    const pools = await Promise.all([...this.knownPools].map((id) => this.swap.readPool(id)));
    const balances = await this.hedera.mirror.tokenBalances(account);
    return pools.map((pool) => this.swap.positionOf(pool, balances.get(pool.lpTokenId) ?? 0n));
  }

  private async act(decision: Decision, positions: Position[]): Promise<string[]> {
    if (decision.poolId === null) throw new Error("Decision has no pool");
    if (decision.action === "deposit") {
      const pool = await this.swap.readPool(decision.poolId);
      const steps = await this.swap.deposit(pool, BigInt(Math.floor(decision.amountUsdc * 1e6)));
      return stepsToTxs(steps);
    }
    if (decision.action === "withdraw") {
      const position = positions.find((p) => p.pool.id === decision.poolId);
      if (!position || position.lpBalance === 0n) throw new Error(`Nothing held in ${decision.poolId}`);
      const steps = await this.swap.withdraw(position, decision.amountUsdc);
      return stepsToTxs(steps);
    }
    return [];
  }

  private async propose(input: ProposalInput): Promise<AiProposal | null> {
    if (!this.proposer) return null;
    try {
      return await this.proposer.propose(input);
    } catch (e) {
      console.error(`AI proposal failed, using the rule-based proposal: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  private async record(entry: LogEntry): Promise<void> {
    const key = `${entry.action}|${entry.status}|${entry.pool}|${entry.amount}|${entry.id}`;
    const changed = key !== this.lastLogKey || entry.status === "done" || entry.status === "failed";
    console.log(`${entry.at} ${entry.status} ${entry.action} ${entry.amount} ${entry.pool ?? ""} :: ${entry.reason}`);
    if (!changed || !this.config.HCS_TOPIC_ID) return;
    const txId = await writeLog(this.hedera, this.config.HCS_TOPIC_ID, entry);
    this.lastLogKey = key;
    console.log(`  logged to ${this.config.HCS_TOPIC_ID} in ${txId}`);
  }

  private async updateStatus(entry: LogEntry, at: string): Promise<void> {
    const verb =
      entry.status === "done"
        ? `${entry.action === "deposit" ? "deposited" : "withdrew"} ${entry.amount} USDC ${entry.action === "deposit" ? "into" : "from"} ${entry.pool}`
        : entry.status === "failed"
          ? `failed to ${entry.action} ${entry.amount} USDC`
          : entry.status === "awaiting_approval"
            ? `waiting for approval ${entry.id} to ${entry.action} ${entry.amount} USDC`
            : entry.status === "refused"
              ? `refused a ${entry.action}`
              : "holding";
    const balance = `cash ${entry.state.cash.toFixed(2)} USDC, pooled ${entry.state.pooled.toFixed(2)} USDC`;
    const statusKey = `${verb}|${balance}`;
    if (statusKey === this.lastStatusKey) return;
    try {
      const hashes = await this.ens.writeStatus({ lastAction: `${at.slice(0, 16)}Z ${verb}`, balance });
      this.lastStatusKey = statusKey;
      if (hashes.length > 0) console.log(`  status written to ${this.config.statusName}: ${hashes.join(", ")}`);
    } catch (e) {
      console.error(`Status write failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
