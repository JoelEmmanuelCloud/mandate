import { setTimeout as sleep } from "node:timers/promises";
import { Agent } from "./agent.ts";
import { loadConfig } from "./config.ts";
import { Ens } from "./ens.ts";
import { connectHedera } from "./hedera.ts";
import { Proposer } from "./propose.ts";
import { SaucerSwap } from "./saucerswap.ts";

const config = loadConfig();
const hedera = connectHedera(config);
const ens = new Ens(config);
const swap = new SaucerSwap(hedera, config);
const proposer =
  config.PROPOSE_WITH_AI && config.GEMINI_API_KEY ? new Proposer(config.GEMINI_API_KEY, config.GEMINI_MODEL) : null;
const agent = new Agent(config, hedera, ens, swap, proposer);

if (!proposer) console.warn("AI proposals are off (PROPOSE_WITH_AI=false or GEMINI_API_KEY not set), so the rule-based proposal is used.");
if (!config.HCS_TOPIC_ID) console.warn("HCS_TOPIC_ID is not set, so decisions are only printed here.");
if (!config.AGENT_EVM_PRIVATE_KEY) console.warn("AGENT_EVM_PRIVATE_KEY is not set, so status records on ENS are not updated.");
console.log(`Mandate agent ${hedera.accountId} following ${config.ENS_NAME}, every ${config.LOOP_INTERVAL_SECONDS}s`);

const controller = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.log(`${signal} received, stopping after this round`);
    controller.abort();
  });
}

while (!controller.signal.aborted) {
  try {
    await agent.tick();
  } catch (e) {
    console.error(`Round failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  }
  await sleep(config.LOOP_INTERVAL_SECONDS * 1000, undefined, { signal: controller.signal }).catch(() => undefined);
}

hedera.client.close();
