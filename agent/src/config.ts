import { z } from "zod";

const hederaId = z.string().regex(/^\d+\.\d+\.\d+$/, "must look like 0.0.1234");
const hexKey = z.string().regex(/^(0x)?[0-9a-fA-F]{64}$/, "must be a 32-byte hex private key");

const schema = z.object({
  HEDERA_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  HEDERA_ACCOUNT_ID: hederaId,
  HEDERA_PRIVATE_KEY: z.string().min(1),
  HEDERA_KEY_TYPE: z.enum(["ecdsa", "ed25519"]).default("ecdsa"),
  HEDERA_MIRROR_URL: z.url().optional(),
  HCS_TOPIC_ID: hederaId.optional(),
  SAUCERSWAP_ROUTER_ID: hederaId,
  WHBAR_TOKEN_ID: hederaId,
  USDC_TOKEN_ID: hederaId,
  ENS_NAME: z.string().min(3),
  ENS_STATUS_NAME: z.string().min(3).optional(),
  SEPOLIA_RPC_URL: z.url(),
  ENS_UNIVERSAL_RESOLVER: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, "must be a 20-byte hex address")
    .transform((v) => v as `0x${string}`)
    .default("0x85edf8b6b7d4211e2b07aa687506b746357b92cf"),
  AGENT_EVM_PRIVATE_KEY: hexKey.optional(),
  PRICE_HISTORY_URL: z.url().default(
    "https://api.coingecko.com/api/v3/coins/hedera-hashgraph/market_chart?vs_currency=usd&days=1",
  ),
  LOOP_INTERVAL_SECONDS: z.coerce.number().int().min(30).default(180),
  MIN_MOVE_USDC: z.coerce.number().positive().default(1),
  MIN_HBAR_FOR_FEES: z.coerce.number().nonnegative().default(25),
  SLIPPAGE_BPS: z.coerce.number().int().min(1).max(2000).default(100),
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().default("gemini-4-hydrogen"),
  ERC8004_REGISTRY: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, "must be a 20-byte hex address")
    .default("0x8004A818BFB912233c491871b3d84c89A494BD9e"),
  ERC8004_AGENT_ID: z.coerce.number().int().nonnegative().optional(),
  PROPOSE_WITH_AI: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

export type Config = z.infer<typeof schema> & {
  mirrorUrl: string;
  statusName: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const filled = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const parsed = schema.safeParse(filled);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid settings:\n${lines.join("\n")}`);
  }
  const c = parsed.data;
  return {
    ...c,
    mirrorUrl:
      c.HEDERA_MIRROR_URL ??
      (c.HEDERA_NETWORK === "mainnet"
        ? "https://mainnet.mirrornode.hedera.com"
        : "https://testnet.mirrornode.hedera.com"),
    statusName: c.ENS_STATUS_NAME ?? c.ENS_NAME,
  };
}

export function agentRegistry(config: Config): string {
  return `eip155:${config.HEDERA_NETWORK === "mainnet" ? 295 : 296}:${config.ERC8004_REGISTRY}`;
}

export function agentIdentity(config: Config): string | null {
  return config.ERC8004_AGENT_ID === undefined ? null : `${agentRegistry(config)}:${config.ERC8004_AGENT_ID}`;
}
