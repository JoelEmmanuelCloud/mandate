import { ContractExecuteTransaction, ContractId } from "@hashgraph/sdk";
import { decodeFunctionResult, encodeFunctionData, hexToBytes, parseAbi, toHex } from "viem";
import { agentRegistry, loadConfig } from "../src/config.ts";
import { connectHedera, type Hedera } from "../src/hedera.ts";

const abi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
]);

const config = loadConfig();
const hedera = connectHedera(config);
const registry = agentRegistry(config);
const account = hedera.accountId.toString();

function agentURI(agentId: bigint | null): string {
  const registration = {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "Mandate",
    description: `Treasury agent on Hedera. It proposes moves for a USDC treasury and makes them on SaucerSwap only within the rules written as text records on ${config.ENS_NAME}. Every decision and its reason is logged to Hedera Consensus Service topic ${config.HCS_TOPIC_ID ?? "(not set)"}.`,
    image: "",
    services: [
      { name: "ENS", endpoint: config.ENS_NAME },
      { name: "Hedera account", endpoint: `hedera:${config.HEDERA_NETWORK}:${account}` },
      ...(config.HCS_TOPIC_ID
        ? [{ name: "Decision log", endpoint: `${config.mirrorUrl}/api/v1/topics/${config.HCS_TOPIC_ID}/messages?order=desc` }]
        : []),
    ],
    x402Support: false,
    active: true,
    registrations: agentId === null ? [] : [{ agentId: Number(agentId), agentRegistry: registry }],
  };
  return `data:application/json;base64,${Buffer.from(JSON.stringify(registration)).toString("base64")}`;
}

async function call(h: Hedera, data: `0x${string}`): Promise<{ id: string; result: `0x${string}` }> {
  const tx = new ContractExecuteTransaction()
    .setContractId(ContractId.fromEvmAddress(0, 0, config.ERC8004_REGISTRY))
    .setGas(2_000_000)
    .setFunctionParameters(hexToBytes(data));
  const response = await tx.execute(h.client);
  const record = await response.getRecord(h.client);
  const status = record.receipt.status.toString();
  if (status !== "SUCCESS") throw new Error(`Registry call ${response.transactionId} ended with ${status}`);
  return { id: response.transactionId.toString(), result: toHex(record.contractFunctionResult?.bytes ?? new Uint8Array()) };
}

let agentId = config.ERC8004_AGENT_ID === undefined ? null : BigInt(config.ERC8004_AGENT_ID);
if (agentId === null) {
  const { id, result } = await call(hedera, encodeFunctionData({ abi, functionName: "register", args: [agentURI(null)] }));
  agentId = decodeFunctionResult({ abi, functionName: "register", data: result });
  console.log(`Registered agent ${agentId} in ${registry}: ${id}`);
}
const { id } = await call(hedera, encodeFunctionData({ abi, functionName: "setAgentURI", args: [agentId, agentURI(agentId)] }));
console.log(`Registration file for agent ${agentId} written on-chain: ${id}`);
console.log(`Set ERC8004_AGENT_ID=${agentId} in .env`);
hedera.client.close();
