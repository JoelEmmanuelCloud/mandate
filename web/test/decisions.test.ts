import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeMessages, fetchDecisions, transactionUrl } from "../src/decisions.ts";

const sample = {
  v: 1,
  id: "decision",
  at: "2026-12-06T09:00:00Z",
  ens: "treasury.mandate.eth",
  action: "deposit",
  status: "done",
  pool: "0.0.2661044",
  amount: 50,
  reduced: true,
  reason: "The proposal was reduced — within the trade limit.",
  proposal: { by: "ai", action: "deposit", amount: 100 },
  checks: [{ rule: "mandate.maxTrade", passed: false, note: "Limited to 50 USDC" }],
  state: { cash: 300, pooled: 10, days: 30, volatility: 3, hbarUsd: 0.05 },
  txs: ["0.0.1234@1764943392.123456789"],
};
const bytes = Buffer.from(JSON.stringify(sample));
const split = bytes.indexOf(Buffer.from("—")) + 1;

function message(sequence: number, payload: Buffer, chunk_info: unknown = null) {
  return {
    sequence_number: sequence,
    consensus_timestamp: `1796547600.${String(sequence).padStart(9, "0")}`,
    message: payload.toString("base64"),
    chunk_info,
  };
}

const chunk = (number: number) => ({
  total: 2, number,
  initial_transaction_id: { account_id: "0.0.1234", transaction_valid_start: "1796547600.123456789" },
});
const first = message(20, bytes.subarray(0, split), chunk(1));
const second = message(22, bytes.subarray(split), chunk(2));

test("reassembles interleaved chunks before UTF-8 decoding and uses the first sequence", () => {
  const entries = decodeMessages([second, message(21, bytes), first, first]);
  assert.deepEqual(entries.map(({ sequence, reason }) => [sequence, reason]), [
    [21, sample.reason], [20, sample.reason],
  ]);
  assert.equal(entries[1].amount, 50);
  assert.equal(entries[1].proposal.amount, 100);
  assert.equal(entries[1].ens, "treasury.mandate.eth");
  assert.deepEqual(entries[1].sequences, [20, 22]);
  assert.deepEqual(entries[1].messages, ["1796547600.000000020", "1796547600.000000022"]);
  assert.equal(entries[1].id, "decision");
});

test("ignores incomplete, malformed and unsupported entries and blanks placeholder snapshots", () => {
  const hold = { ...sample, ens: undefined, id: "rules", action: "hold", status: "hold", amount: 0 };
  const unsupported = { ...sample, v: 2 };
  const records = decodeMessages([
    second,
    message(23, Buffer.from("broken JSON")),
    message(24, Buffer.from(JSON.stringify(unsupported))),
    message(25, Buffer.from(JSON.stringify(hold))),
  ]);
  assert.equal(records.length, 1);
  assert.equal(records[0].state, null);
  assert.equal(records[0].ens, null);
});

test("loads a second mirror page for a multipart decision", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch");
  fetch.mock.mockImplementationOnce(async () => Response.json({
    messages: [second], links: { next: "/api/v1/topics/0.0.7/messages?sequencenumber=lt:22" },
  }));
  fetch.mock.mockImplementationOnce(async () => Response.json({ messages: [first], links: { next: null } }), 1);
  const records = await fetchDecisions("0.0.7", new AbortController().signal);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(records[0].sequence, 20);
});

test("normalizes Hedera SDK transaction IDs for HashScan", () => {
  assert.equal(transactionUrl(sample.txs[0]), "https://hashscan.io/testnet/transaction/0.0.1234@1764943392.123456789");
  assert.equal(transactionUrl("invalid"), null);
});
