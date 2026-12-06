export const treasuryName = "treasury.mandate.eth";
const resolver = "0x85edf8b6b7d4211e2b07aa687506b746357b92cf";
// DNS wire encoding and ENS namehash for treasury.mandate.eth.
const dnsName = "087472656173757279076d616e646174650365746800";
const namehash = "ca019b26456ec29a21d0ca58b3e35a41b04c061f1f7f62121f7d4f1d5bd02411";

export const rules = [
  ["mandate.reserveDays", "Reserve coverage", " days"],
  ["mandate.dailyBills", "Daily bills", " USDC"],
  ["mandate.maxTrade", "Maximum trade", " USDC"],
  ["mandate.maxPoolShare", "Maximum pool share", "%"],
  ["mandate.maxVolatility", "Maximum volatility", "%"],
  ["mandate.approvalAbove", "Owner approval above", " USDC"],
  ["mandate.pools", "Allowed pools", ""],
  ["mandate.paused", "Paused", ""],
] as const;
export const statuses = [
  ["mandate.status.lastAction", "Last action", ""],
  ["mandate.status.balance", "Treasury balance", ""],
] as const;
const records = [...rules, ...statuses];

export const ensAppUrl = (name: string) => `https://sepolia.app.ens.domains/${encodeURIComponent(name)}`;
const word = (value: number) => value.toString(16).padStart(64, "0");
const dynamic = (hex: string) => word(hex.length / 2) + hex.padEnd(Math.ceil(hex.length / 64) * 64, "0");

export function ensTextCall(key: string) {
  const keyHex = Array.from(new TextEncoder().encode(key), (byte) => byte.toString(16).padStart(2, "0")).join("");
  // ABI: resolve(bytes name, bytes data), wrapping text(bytes32 node, string key).
  const name = dynamic(dnsName);
  const request = dynamic(`59d1d43c${namehash}${word(64)}${dynamic(keyHex)}`);
  return `0x9061b923${word(64)}${word(64 + name.length / 2)}${name}${request}`;
}

function readDynamic(hex: string) {
  if (hex.length < 128) throw new Error("Truncated ENS response");
  const start = Number.parseInt(hex.slice(0, 64), 16) * 2;
  const size = Number.parseInt(hex.slice(start, start + 64), 16) * 2;
  const end = start + 64 + size;
  if (!Number.isSafeInteger(end) || start < 64 || start % 64 || end > hex.length) throw new Error("Invalid ENS response");
  return hex.slice(start + 64, end);
}

export async function fetchEnsRecords(endpoint: string, signal: AbortSignal) {
  const response = await fetch(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal,
    body: JSON.stringify(records.map(([key], id) => ({ jsonrpc: "2.0", id, method: "eth_call", params: [{ to: resolver, data: ensTextCall(key) }, "latest"] }))),
  });
  if (!response.ok) throw new Error("Sepolia RPC returned an error");
  const body: unknown = await response.json();
  if (!Array.isArray(body)) throw new Error("Unexpected Sepolia response");
  const result = new Map<string, string | null>();
  for (const item of body) {
    if (!item || !Number.isInteger(item.id) || !records[item.id] || typeof item.result !== "string" || !/^0x(?:[0-9a-f]{2})+$/i.test(item.result)) continue;
    try {
      const payload = readDynamic(readDynamic(item.result.slice(2)));
      const bytes = Uint8Array.from(payload.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
      result.set(records[item.id][0], new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim() || null);
    } catch { /* Leave only the affected record unavailable. */ }
  }
  if (!result.size) throw new Error("No ENS records could be read");
  return result;
}
