import { loadConfig } from "../src/config.ts";
import { connectHedera } from "../src/hedera.ts";
import { fromUnits, SaucerSwap } from "../src/saucerswap.ts";

const hbar = Number(process.argv[2]);
if (!Number.isFinite(hbar) || hbar <= 0) {
  console.error("Usage: npm run swap -- <HBAR amount>");
  process.exit(1);
}
const config = loadConfig();
const hedera = connectHedera(config);
const swap = new SaucerSwap(hedera, config);
const associated = await swap.ensureAssociated([config.USDC_TOKEN_ID]);
for (const s of associated) console.log(`${s.label}: ${s.transactionId}`);
const result = await swap.swapHbarForUsdc(BigInt(Math.round(hbar * 1e8)));
for (const s of result.steps) console.log(`${s.label}: ${s.transactionId}`);
console.log(`Received ${fromUnits(result.usdcOut)} USDC`);
hedera.client.close();
