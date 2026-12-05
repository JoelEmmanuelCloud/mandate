# Mandate

A treasury agent on Hedera that manages risk under rules anyone can read in its ENS name.

A small business or DAO keeps money in USDC. Most of it sits idle, but some is needed for bills. Mandate puts spare USDC into a SaucerSwap pool and pulls it back when cash runs low or prices swing too much. The rules it follows are not hidden in code. They are text records on its ENS name, so anyone can read them and only the owner can change them. Every decision, with its reason, goes to a public log on Hedera.

## How it works

1. The agent has an ENS name on Sepolia, for example `treasury.mandate.eth`.
2. The owner writes the rules as text records on that name (list below).
3. Every few minutes the agent reads the rules, its balances on Hedera, the pool's live reserves, and the last 24 hours of HBAR prices.
4. It proposes a move, then runs fixed checks against the rules. A move that breaks a rule is refused or made smaller. A move above the approval limit waits for the owner.
5. If the move passes, the agent makes it on SaucerSwap (testnet) from its own Hedera account.
6. It writes the decision and the reason to a Hedera Consensus Service topic that only its key can write to.
7. It updates its own status records on the ENS name. It cannot change the rule records.

The checks decide. The AI only explains the decision in plain words after it is made, and if the AI call fails the decision still stands.

## The rules (text records on the ENS name)

| Record | Meaning | Example |
|---|---|---|
| `mandate.reserveDays` | Days of bills to keep in cash | `14` |
| `mandate.dailyBills` | Bills per day, in USDC | `50` |
| `mandate.maxTrade` | Largest single move, in USDC | `500` |
| `mandate.maxPoolShare` | Most of the treasury one pool may hold, in percent | `60` |
| `mandate.maxVolatility` | Largest daily HBAR price swing allowed, in percent | `15` |
| `mandate.approvalAbove` | Deposits above this many USDC wait for the owner | `1000` |
| `mandate.pools` | Pools the agent may use, comma separated SaucerSwap pool IDs | `0.0.2661044` |
| `mandate.paused` | `true` stops all moves | `false` |
| `mandate.approve` | The owner writes a waiting move's ID here to approve it | `3f9a0c1d2e` |

If any required rule is missing or unreadable, the agent makes no moves and logs which rule is the problem. There are no built-in defaults for rules.

Status records the agent writes:

| Record | Example |
|---|---|
| `mandate.status.lastAction` | `2026-12-05T14:03Z deposited 50 USDC into 0.0.2661044` |
| `mandate.status.balance` | `cash 812.40 USDC, pooled 300.00 USDC` |

The agent only writes a status record when its value changes, to save gas.

## How the agent decides

Each round, in this order:

1. **Paused?** Do nothing.
2. **Enough HBAR for fees?** If not, do nothing.
3. **Holding a pool that is no longer allowed?** Pull it back.
4. **Prices swinging more than `maxVolatility`?** Pull money back from the biggest pool.
5. **Cash below `reserveDays` of bills?** Pull back the shortfall from the biggest pool.
6. **Otherwise propose a deposit:** fill the allowed pool with the most room, up to `maxPoolShare` of the treasury. Then:
   - If prices swing too much, refuse.
   - If the deposit would leave less than `reserveDays` of bills, make it smaller. If nothing is spare, refuse and say how many days would be left.
   - If it is bigger than `maxTrade`, make it `maxTrade`.
   - If it is bigger than `approvalAbove`, wait. The log and status show an ID. When the owner writes that ID to `mandate.approve`, the agent checks the rules again and makes the move.

Withdrawals that protect cash do not wait for approval, but they still follow `maxTrade`.

Example log reasons:

- `Refused: only 2.6 days of bills would be left; the rule on treasury.mandate.eth says keep 14.`
- `Deposit 50.00 USDC into 0.0.2661044, made smaller from 1200.00 USDC by the rules on treasury.mandate.eth (largest trade 50.00 USDC); 39 days of bills stay in cash.`

**Price swings:** the agent takes the last 24 hours of HBAR/USD prices, keeps one price per hour, and measures how much they move from hour to hour. That figure, scaled to a day, is compared to `maxVolatility`.

**Deposits:** half the USDC is swapped to HBAR, then both go into the USDC/HBAR pool with `addLiquidityETH`. **Withdrawals:** pool shares are burned with `removeLiquidityETH`, then the HBAR is swapped back to USDC. Every swap is quoted first and has a 1% slippage limit by default.

## The public log

Each decision is one JSON message on the topic in `HCS_TOPIC_ID`. Read it from the mirror node:

```
https://testnet.mirrornode.hedera.com/api/v1/topics/<HCS_TOPIC_ID>/messages?order=desc
```

Messages are base64. Large ones can be split into chunks (see `chunk_info`), so join chunks with the same `initial_transaction_id` before parsing.

```json
{
  "v": 1,
  "at": "2026-12-05T14:03:12.000Z",
  "ens": "treasury.mandate.eth",
  "id": "3f9a0c1d2e",
  "action": "deposit",
  "status": "done",
  "pool": "0.0.2661044",
  "proposed": 1200,
  "amount": 50,
  "reduced": true,
  "reason": "Deposit 50.00 USDC into 0.0.2661044, made smaller ...",
  "explanation": "Plain words from the AI, or null",
  "checks": [{ "rule": "mandate.maxTrade", "passed": false, "note": "move of 1200.00 USDC, largest allowed 50.00 USDC" }],
  "state": { "cash": 1950, "pooled": 50, "days": 39, "volatility": 4.2, "hbarUsd": 0.0434 },
  "txs": ["0.0.1234@1764943392.123456789"]
}
```

`status` is one of `done`, `failed`, `refused`, `awaiting_approval`, `hold`. A round is only logged when the decision changes, or when a move is made.

## Setup

Needs Node.js 24 or newer.

```
cd agent
npm install
cp .env.example .env
```

Fill in `.env`:

| Setting | What to put |
|---|---|
| `HEDERA_ACCOUNT_ID`, `HEDERA_PRIVATE_KEY` | A testnet account from portal.hedera.com. `HEDERA_KEY_TYPE` is `ecdsa` or `ed25519`. |
| `SAUCERSWAP_ROUTER_ID`, `WHBAR_TOKEN_ID`, `USDC_TOKEN_ID` | SaucerSwap testnet IDs. The example file has the current ones. |
| `ENS_NAME` | The agent's name, for example `treasury.mandate.eth` |
| `ENS_STATUS_NAME` | Leave empty to write status on `ENS_NAME`. Set it to a subname such as `status.treasury.mandate.eth` if the agent gets its own subname instead. |
| `SEPOLIA_RPC_URL` | Any Sepolia RPC URL |
| `AGENT_EVM_PRIVATE_KEY` | The Sepolia key the owner gave status-only write rights. Leave empty to skip status writes. |
| `ANTHROPIC_API_KEY` | For the plain-words explanation. Set `EXPLAIN_WITH_AI=false` to turn it off. |

Then:

```
npm run swap -- 200                   # swap 200 HBAR for test USDC
npm run setup:topic                   # create the log topic, then put its ID in HCS_TOPIC_ID
npm run setup:associate -- 0.0.2661044  # link USDC and the pool's share token to the account
npm start                             # run the agent
```

Checks:

```
npm run check   # type check
npm test        # risk check tests
```

### Running it all the time

The agent is a plain Node.js process with no web server. On Railway or Render, create a worker (background) service with root directory `agent`, start command `npm start`, and the settings above as environment variables.

## Giving the agent status-only rights on ENS (ENSv2)

On the ENSv2 permissioned resolver the owner grants a separate address the right to write one text record key. For each status key, the owner calls `grantSetterRoles(setter, agentAddress)`, where `setter` is the encoded call `setText(0x, "mandate.status.lastAction", "")`. The agent's key then cannot write any `mandate.*` rule records. The agent detects the ENSv2 resolver and calls `setText(bytes name, string key, string value)`. On an older resolver it calls `setText(bytes32 node, string key, string value)`.

If limited rights are not available, give the agent its own subname (for example `status.treasury.mandate.eth`) and set `ENS_STATUS_NAME`.

## Code layout

```
agent/
  src/config.ts      settings, checked at start
  src/ens.ts         reads rules, writes status records
  src/prices.ts      HBAR prices and daily swing
  src/hedera.ts      Hedera client and mirror node reads
  src/saucerswap.ts  pool reads, quotes, swaps, deposits, withdrawals
  src/risk.ts        the checks and the decision
  src/explain.ts     plain-words explanation
  src/log.ts         decision log on Hedera
  src/agent.ts       one round: read, decide, act, log, update status
  src/index.ts       runs a round every LOOP_INTERVAL_SECONDS
  scripts/           one-off setup: topic, token links, test swap
  test/              risk check tests
docs/Mandate_Plan.pdf  the plan we wrote before starting
```

## Libraries

- `@hashgraph/sdk` for Hedera transactions and the log topic
- `viem` for ENS on Sepolia and for encoding SaucerSwap contract calls
- `@anthropic-ai/sdk` for the plain-words explanation
- `zod` for checking settings

Price history comes from the public CoinGecko API. Pool data is read from the Hedera mirror node.

## AI tools used

- The agent code in `agent/` (all of `src/`, `scripts/` and `test/`) and this README were written with Claude Code, from the plan in `docs/Mandate_Plan.pdf`. We reviewed and tested the code.
- At run time the agent calls Claude (`claude-opus-5-5`) in `agent/src/explain.ts` only to write a plain-words explanation of a decision that the checks in `agent/src/risk.ts` already made.
