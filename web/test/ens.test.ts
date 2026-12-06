import assert from "node:assert/strict";
import { test } from "node:test";
import { ensTextCall, fetchEnsRecords } from "../src/ens.ts";

const word = (value: number) => value.toString(16).padStart(64, "0");
const dynamic = (hex: string) => word(hex.length / 2) + hex.padEnd(Math.ceil(hex.length / 64) * 64, "0");
const result = (value: string) => {
  const resolverResult = word(32) + dynamic(Buffer.from(value).toString("hex"));
  return `0x${word(64)}${word(1)}${dynamic(resolverResult)}`;
};

test("reads ENSv2 rules and statuses by JSON-RPC ID without treating failures as unset", async (t) => {
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    const requests = JSON.parse(String(options.body));
    assert.equal(requests.length, 10);
    assert.ok(requests.every((request: { method: string }) => request.method === "eth_call"));
    assert.equal(requests[2].params[0].data, ensTextCall("mandate.maxTrade"));
    return Response.json([{ id: 9, result: result("197.89 USDC cash") }, { id: 2, result: result("500") }, { id: 7, result: result("") }, { id: 8, error: { code: 3 } }]);
  });
  const records = await fetchEnsRecords("https://example.com", new AbortController().signal);
  assert.equal(records.get("mandate.maxTrade"), "500");
  assert.equal(records.get("mandate.status.balance"), "197.89 USDC cash");
  assert.equal(records.get("mandate.paused"), null);
  assert.equal(records.get("mandate.status.lastAction"), undefined);
});
