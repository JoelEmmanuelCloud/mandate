import { loadConfig } from "../src/config.ts";
import { connectHedera } from "../src/hedera.ts";
import { SaucerSwap } from "../src/saucerswap.ts";

const config = loadConfig();
const hedera = connectHedera(config);
const swap = new SaucerSwap(hedera, config);
const poolIds = process.argv.slice(2);
const pools = await Promise.all(poolIds.map((id) => swap.readPool(id)));
const steps = await swap.ensureAssociated([config.USDC_TOKEN_ID, ...pools.map((p) => p.lpTokenId)]);
if (steps.length === 0) console.log("All tokens are already linked to the account.");
for (const s of steps) console.log(`${s.label}: ${s.transactionId}`);
hedera.client.close();
