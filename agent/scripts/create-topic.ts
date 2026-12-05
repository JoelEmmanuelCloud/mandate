import { TopicCreateTransaction } from "@hashgraph/sdk";
import { loadConfig } from "../src/config.ts";
import { connectHedera } from "../src/hedera.ts";

const config = loadConfig();
const hedera = connectHedera(config);
const tx = new TopicCreateTransaction()
  .setTopicMemo(`Mandate decision log for ${config.ENS_NAME}`)
  .setSubmitKey(hedera.key.publicKey);
const response = await tx.execute(hedera.client);
const receipt = await response.getReceipt(hedera.client);
console.log(`Created topic ${receipt.topicId}. Only this agent's key can write to it.`);
console.log(`Set HCS_TOPIC_ID=${receipt.topicId} in .env`);
hedera.client.close();
