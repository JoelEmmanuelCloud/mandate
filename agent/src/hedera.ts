import {
  AccountId,
  Client,
  PrivateKey,
  TokenId,
  type Transaction,
  type TransactionReceipt,
} from "@hashgraph/sdk";
import type { Hex } from "viem";
import type { Config } from "./config.ts";

export type Hedera = {
  client: Client;
  accountId: AccountId;
  key: PrivateKey;
  mirror: Mirror;
};

export function connectHedera(config: Config): Hedera {
  const accountId = AccountId.fromString(config.HEDERA_ACCOUNT_ID);
  const key = parseKey(config.HEDERA_PRIVATE_KEY, config.HEDERA_KEY_TYPE);
  const client = config.HEDERA_NETWORK === "mainnet" ? Client.forMainnet() : Client.forTestnet();
  client.setOperator(accountId, key);
  return { client, accountId, key, mirror: new Mirror(config.mirrorUrl) };
}

function parseKey(raw: string, type: "ecdsa" | "ed25519"): PrivateKey {
  const value = raw.trim();
  if (/^30[0-9a-fA-F]+$/.test(value) && value.length > 64) return PrivateKey.fromStringDer(value);
  return type === "ecdsa" ? PrivateKey.fromStringECDSA(value) : PrivateKey.fromStringED25519(value);
}

export async function submit(hedera: Hedera, tx: Transaction): Promise<{ id: string; receipt: TransactionReceipt }> {
  const response = await tx.execute(hedera.client);
  const receipt = await response.getReceipt(hedera.client);
  return { id: response.transactionId.toString(), receipt };
}

export function idToEvm(id: string): Hex {
  const [shard, realm, num] = id.split(".").map((p) => BigInt(p));
  const hex =
    shard.toString(16).padStart(8, "0") + realm.toString(16).padStart(16, "0") + num.toString(16).padStart(16, "0");
  return `0x${hex}`;
}

export function evmToId(address: string): string {
  const clean = address.toLowerCase().replace(/^0x/, "").padStart(40, "0");
  const shard = BigInt(`0x${clean.slice(0, 8)}`);
  const realm = BigInt(`0x${clean.slice(8, 24)}`);
  const num = BigInt(`0x${clean.slice(24)}`);
  return `${shard}.${realm}.${num}`;
}

export function tokenEvm(id: string): Hex {
  return `0x${TokenId.fromString(id).toEvmAddress()}`;
}

type TokenBalance = { token_id: string; balance: number };

export class Mirror {
  readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  private async get<T>(path: string): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`Mirror node ${path} answered ${res.status}`);
    return (await res.json()) as T;
  }

  async call(to: Hex, data: Hex, from?: Hex): Promise<Hex> {
    const res = await fetch(`${this.baseUrl}/api/v1/contracts/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to, data, from, block: "latest" }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json()) as { result?: Hex; _status?: { messages?: { message: string }[] } };
    if (!res.ok || !body.result) {
      const reason = body._status?.messages?.map((m) => m.message).join("; ") ?? `status ${res.status}`;
      throw new Error(`Contract read on ${to} failed: ${reason}`);
    }
    return body.result;
  }

  async evmAddress(accountId: string): Promise<Hex> {
    const body = await this.get<{ evm_address?: string | null }>(`/api/v1/accounts/${accountId}`);
    if (!body.evm_address || !/^0x[0-9a-fA-F]{40}$/.test(body.evm_address)) {
      throw new Error(`Mirror node has no EVM address for ${accountId}`);
    }
    return body.evm_address.toLowerCase() as Hex;
  }

  async hbarBalance(accountId: string): Promise<bigint> {
    const body = await this.get<{ balance: { balance: number } }>(`/api/v1/accounts/${accountId}`);
    return BigInt(body.balance.balance);
  }

  async tokenBalances(accountId: string): Promise<Map<string, bigint>> {
    const balances = new Map<string, bigint>();
    let next: string | null = `/api/v1/accounts/${accountId}/tokens?limit=100`;
    while (next) {
      const page: { tokens: TokenBalance[]; links: { next: string | null } } = await this.get(next);
      for (const t of page.tokens) balances.set(t.token_id, BigInt(t.balance));
      next = page.links.next;
    }
    return balances;
  }

  async tokenTotalSupply(tokenId: string): Promise<bigint> {
    const body = await this.get<{ total_supply: string }>(`/api/v1/tokens/${tokenId}`);
    return BigInt(body.total_supply);
  }
}
