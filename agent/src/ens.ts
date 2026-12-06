import { createPublicClient, createWalletClient, http, parseAbi, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { namehash, normalize, packetToBytes } from "viem/ens";
import type { Config } from "./config.ts";

export const RULE_KEYS = {
  reserveDays: "mandate.reserveDays",
  dailyBills: "mandate.dailyBills",
  maxTrade: "mandate.maxTrade",
  maxPoolShare: "mandate.maxPoolShare",
  maxVolatility: "mandate.maxVolatility",
  approvalAbove: "mandate.approvalAbove",
  pools: "mandate.pools",
  paused: "mandate.paused",
  approve: "mandate.approve",
} as const;

export const STATUS_KEYS = {
  lastAction: "mandate.status.lastAction",
  balance: "mandate.status.balance",
} as const;

export type Rules = {
  reserveDays: number;
  dailyBills: number;
  maxTrade: number;
  maxPoolShare: number;
  maxVolatility: number;
  approvalAbove: number;
  pools: string[];
  paused: boolean;
  approvedId: string | null;
};

export type RulesResult = { ok: true; rules: Rules } | { ok: false; problems: string[] };

const PERMISSIONED_RESOLVER_INTERFACE: Hex = "0x8c2427cc";

const resolverAbi = parseAbi([
  "function supportsInterface(bytes4 interfaceId) view returns (bool)",
  "function setText(bytes name, string key, string value)",
]);

const legacyResolverAbi = parseAbi(["function setText(bytes32 node, string key, string value)"]);

export class Ens {
  private readonly config: Config;
  private readonly reader;
  private readonly writer;
  private readonly lastWritten = new Map<string, string>();

  constructor(config: Config) {
    this.config = config;
    const transport = http(config.SEPOLIA_RPC_URL);
    this.reader = createPublicClient({ chain: sepolia, transport });
    this.writer = config.AGENT_EVM_PRIVATE_KEY
      ? createWalletClient({
          chain: sepolia,
          transport,
          account: privateKeyToAccount(withPrefix(config.AGENT_EVM_PRIVATE_KEY)),
        })
      : null;
  }

  get name(): string {
    return this.config.ENS_NAME;
  }

  async readText(name: string, key: string): Promise<string | null> {
    const value = await this.reader.getEnsText({
      name: normalize(name),
      key,
      universalResolverAddress: this.config.ENS_UNIVERSAL_RESOLVER,
    });
    return value && value.trim() !== "" ? value.trim() : null;
  }

  async readRules(): Promise<RulesResult> {
    const entries = await Promise.all(
      Object.entries(RULE_KEYS).map(async ([field, key]) => [field, await this.readText(this.name, key)] as const),
    );
    const raw = Object.fromEntries(entries) as Record<keyof typeof RULE_KEYS, string | null>;
    return parseRules(raw);
  }

  async writeStatus(records: Partial<Record<keyof typeof STATUS_KEYS, string>>): Promise<string[]> {
    if (!this.writer) return [];
    const name = normalize(this.config.statusName);
    const resolver = await this.reader.getEnsResolver({
      name,
      universalResolverAddress: this.config.ENS_UNIVERSAL_RESOLVER,
    });
    const permissioned = await this.reader
      .readContract({
        address: resolver,
        abi: resolverAbi,
        functionName: "supportsInterface",
        args: [PERMISSIONED_RESOLVER_INTERFACE],
      })
      .catch(() => false);

    const hashes: string[] = [];
    for (const [field, value] of Object.entries(records)) {
      const key = STATUS_KEYS[field as keyof typeof STATUS_KEYS];
      if (value === undefined || this.lastWritten.get(key) === value) continue;
      const hash = permissioned
        ? await this.writer.writeContract({
            address: resolver,
            abi: resolverAbi,
            functionName: "setText",
            args: [toHex(packetToBytes(name)), key, value],
          })
        : await this.writer.writeContract({
            address: resolver,
            abi: legacyResolverAbi,
            functionName: "setText",
            args: [namehash(name), key, value],
          });
      const receipt = await this.reader.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error(`ENS status write for ${key} reverted in ${hash}`);
      this.lastWritten.set(key, value);
      hashes.push(hash);
    }
    return hashes;
  }
}

function withPrefix(key: string): Hex {
  return (key.startsWith("0x") ? key : `0x${key}`) as Hex;
}

export function parseRules(raw: Record<keyof typeof RULE_KEYS, string | null>): RulesResult {
  const problems: string[] = [];

  const num = (field: keyof typeof RULE_KEYS, min: number, max = Number.POSITIVE_INFINITY): number => {
    const value = raw[field];
    if (value === null) {
      problems.push(`${RULE_KEYS[field]} is not set`);
      return Number.NaN;
    }
    const n = Number(value);
    if (!Number.isFinite(n) || n < min || n > max) {
      problems.push(`${RULE_KEYS[field]} must be a number from ${min} to ${max}, found "${value}"`);
      return Number.NaN;
    }
    return n;
  };

  const reserveDays = num("reserveDays", 0, 3650);
  const dailyBills = num("dailyBills", 0);
  const maxTrade = num("maxTrade", 0);
  const maxPoolShare = num("maxPoolShare", 0, 100);
  const maxVolatility = num("maxVolatility", 0, 100);
  const approvalAbove = num("approvalAbove", 0);

  const pools = (raw.pools ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p !== "");
  if (pools.length === 0) problems.push(`${RULE_KEYS.pools} is not set`);
  for (const p of pools) {
    if (!/^\d+\.\d+\.\d+$/.test(p)) problems.push(`${RULE_KEYS.pools} has "${p}", which is not a Hedera ID`);
  }

  const pausedRaw = (raw.paused ?? "false").toLowerCase();
  if (pausedRaw !== "true" && pausedRaw !== "false") problems.push(`${RULE_KEYS.paused} must be true or false`);

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    rules: {
      reserveDays,
      dailyBills,
      maxTrade,
      maxPoolShare,
      maxVolatility,
      approvalAbove,
      pools,
      paused: pausedRaw === "true",
      approvedId: raw.approve,
    },
  };
}
