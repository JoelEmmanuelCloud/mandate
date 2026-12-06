# Mandate

A treasury agent on Hedera that manages risk under rules anyone can read in its ENS name.

A small business or DAO keeps money in USDC. Most of it sits idle, but some is needed for bills. Mandate puts spare USDC into a SaucerSwap pool and pulls it back when cash runs low or prices swing too much. The rules it follows are not hidden in code. They are text records on its ENS name, so anyone can read them and only the owner can change them. Every decision, with its reason, goes to a public log on Hedera.

## How it works

1. The agent has an ENS name on Sepolia, for example `treasury.mandate.eth`.
2. The owner writes the rules as text records on that name (list below).
3. Every few minutes the agent reads the rules, its balances on Hedera, the pool's live reserves, and the last 24 hours of HBAR prices.
4. The AI looks at the treasury, the live market and its own recent decisions, and proposes a move: deposit, withdraw or hold, and how much.
5. Fixed checks then test that move against the rules. A move that breaks a rule is refused or made smaller. A move above the approval limit waits for the owner.
6. If the move passes, the agent makes it on SaucerSwap (testnet) from its own Hedera account.
7. It writes the AI's proposal, its reasoning, the checks and the final decision to a Hedera Consensus Service topic that only its key can write to.
8. It updates its own status records on the ENS name. It cannot change the rule records.

The AI decides what to do. The checks decide how far it may go, and they always have the last word. The AI does not see the limits, so it cannot talk its way around them. If the AI call fails, the agent falls back to a simple rule-based proposal and the same checks still apply.

## The rules (text records on the ENS name)

| Record | Meaning | Example |
|---|---|---|
| `mandate.reserveDays` | Days of bills to keep in cash | `14` |
| `mandate.dailyBills` | Bills per day, in USDC | `10` |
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

Each round the AI (Google Gemini, `gemini-4-hydrogen` by default, in `agent/src/propose.ts`) gets:

- cash, money in pools, and how many days of bills the cash covers
- bills per day
- the HBAR price, its change over 24 hours, and how much it swings in a day
- each pool's size, whether it is allowed, and how much the treasury holds in it
- its last six proposals and what the checks did with them

It answers with one move (deposit, withdraw or hold), an amount in whole USDC, and two or three plain sentences of reasoning. It never sees the limits on the ENS name.

Then the checks run, in this order:

1. **Paused?** Do nothing.
2. **Enough HBAR for fees?** If not, do nothing.
3. **Holding a pool that is no longer allowed?** Pull it back.
4. **Prices swinging more than `maxVolatility`?** Pull money back from the biggest pool.
5. **Cash below `reserveDays` of bills?** Pull back the shortfall from the biggest pool.

Steps 1 to 5 overrule the AI. After them, the AI's move is checked:

- **Hold:** hold.
- **Withdraw:** only from a pool the treasury holds, and no more than `maxTrade`.
- **Deposit:** only into a pool in `mandate.pools`. Then:
   - If it would put more than `maxPoolShare` of the treasury in that pool, make it smaller.
   - If prices swing too much, refuse.
   - If the deposit would leave less than `reserveDays` of bills, make it smaller. If nothing is spare, refuse and say how many days would be left.
   - If it is bigger than `maxTrade`, make it `maxTrade`.
   - If it is bigger than `approvalAbove`, wait. The log and status show an ID. When the owner writes that ID to `mandate.approve`, the agent checks the rules again and makes the move.

Withdrawals do not wait for approval, but they still follow `maxTrade`.

If the AI is turned off (`PROPOSE_WITH_AI=false`) or its call fails, the agent proposes to fill the allowed pool with the most room, and the same checks apply. When the owner approves a waiting move, the agent makes that move instead of asking the AI again.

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
  "agent": "eip155:296:0x8004A818BFB912233c491871b3d84c89A494BD9e:342",
  "id": "3f9a0c1d2e",
  "action": "deposit",
  "status": "done",
  "pool": "0.0.2661044",
  "proposed": 1200,
  "amount": 50,
  "reduced": true,
  "reason": "Deposit 50.00 USDC into 0.0.2661044, made smaller ...",
  "proposal": {
    "by": "ai",
    "action": "deposit",
    "pool": "0.0.2661044",
    "amount": 1200,
    "reasoning": "Cash covers 41 days of bills and HBAR moved only 4% today, so most of the spare cash can earn fees."
  },
  "checks": [{ "rule": "mandate.maxTrade", "passed": false, "note": "move of 1200.00 USDC, largest allowed 50.00 USDC" }],
  "state": { "cash": 1950, "pooled": 50, "days": 39, "volatility": 4.2, "hbarUsd": 0.0434 },
  "txs": ["0.0.1234@1764943392.123456789"]
}
```

`status` is one of `done`, `failed`, `refused`, `awaiting_approval`, `hold`. `proposal.by` is `ai`, `rules` (the AI was off or failed) or `approval` (the owner approved a waiting move). A round is only logged when the decision changes, or when a move is made.

## Live on testnet

| What | Where |
|---|---|
| Agent account on Hedera | `0.0.11729957` ([HashScan](https://hashscan.io/testnet/account/0.0.11729957)) |
| Decision log topic | `0.0.11745271` ([messages](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11745271/messages?order=desc)) |
| SaucerSwap pool (USDC/HBAR) | `0.0.2661044`, share token `0.0.2661045` |
| Agent wallet for ENS status writes (Sepolia) | `0x9bC4e10794B74B75df8D15999e907B74769905E6` |
| On-chain agent identity (ERC-8004) | agent `342` in `eip155:296:0x8004A818BFB912233c491871b3d84c89A494BD9e` |

### First deposit by the agent

On 2026-12-06 at 09:52 UTC the agent deposited 296.25 USDC into pool `0.0.2661044`. Gemini had been holding because HBAR swung 11.3% that day, so this move came from the rule-based proposal (`"by": "rules"` in the log entry). All six checks against the rules on `treasury.mandate.eth` passed first, and the 60% pool share limit set the amount. 19.7 days of bills stayed in cash.

| Step | Transaction |
|---|---|
| Approve USDC for the router | [`0.0.11729957@1796550770.475570706`](https://hashscan.io/testnet/transaction/0.0.11729957@1796550770.475570706) |
| Pool call | [`0.0.11729957@1796550770.739340467`](https://hashscan.io/testnet/transaction/0.0.11729957@1796550770.739340467) |
| Pool call | [`0.0.11729957@1796550770.845559158`](https://hashscan.io/testnet/transaction/0.0.11729957@1796550770.845559158) |
| Reset the USDC allowance | [`0.0.11729957@1796550771.034921399`](https://hashscan.io/testnet/transaction/0.0.11729957@1796550771.034921399) |
| Decision log entry (topic messages 5 and 6) | [`0.0.11729957@1796550771.632055857`](https://hashscan.io/testnet/transaction/0.0.11729957@1796550771.632055857) |
| Status written to ENS (Sepolia) | [`0xf5d07d78…4411`](https://sepolia.etherscan.io/tx/0xf5d07d78b5f6b67e644b677273bfcb9b4df10518a120f3d5946fbbd0f3384411), [`0x35c27a54…272b`](https://sepolia.etherscan.io/tx/0x35c27a54c91b55ffbc0776e3290e37c27994d17722881499141faa545eb4272b) |

## On-chain agent identity (ERC-8004)

The agent is registered in the ERC-8004 identity registry on Hedera testnet (contract `0.0.7919997`, EVM address `0x8004A818BFB912233c491871b3d84c89A494BD9e`) as agent `342`. The agent's own Hedera account owns that identity. Its registration file is stored on-chain as a `data:` URI and lists the ENS name that holds the rules, the Hedera account, and the decision log topic. Every log entry carries the identity in its `agent` field, so each decision points back to the registered agent.

`npm run setup:identity` registers the agent the first time and prints the ID to put in `ERC8004_AGENT_ID`. Run it again later to rewrite the registration file, for example after the ENS name changes.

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
| `GEMINI_API_KEY` | A Gemini API key from aistudio.google.com, for the AI that proposes each move. `GEMINI_MODEL` picks the model. Leave the key empty or set `PROPOSE_WITH_AI=false` to use the rule-based proposal instead. |

Then:

```
npm run swap -- 200                   # swap 200 HBAR for test USDC
npm run setup:topic                   # create the log topic, then put its ID in HCS_TOPIC_ID
npm run setup:associate -- 0.0.2661044  # link USDC and the pool's share token to the account
npm run setup:identity                # register the agent in ERC-8004, then put its ID in ERC8004_AGENT_ID
npm start                             # run the agent
```

Checks:

```
npm run check   # type check
npm test        # risk check tests
```

### Running it all the time

The agent is a plain Node.js process with no web server. Ours runs on a Google Compute Engine e2-micro VM (Debian 12, Node.js 24) as a systemd service named `mandate-agent`. It runs as its own `mandate` user, restarts on crash or reboot, and reads its settings from `/opt/mandate/app/agent/.env`, which only that user can read.

Ship a new version from the repo root:

```
git archive --format=tar.gz -o /tmp/agent.tgz HEAD agent
gcloud compute scp /tmp/agent.tgz mandate-agent:/tmp/ --project=<project> --zone=us-central1-a
gcloud compute ssh mandate-agent --project=<project> --zone=us-central1-a --command='
  sudo cp /opt/mandate/app/agent/.env /tmp/agent.env
  sudo rm -rf /opt/mandate/app && sudo mkdir -p /opt/mandate/app
  sudo tar -xzf /tmp/agent.tgz -C /opt/mandate/app
  sudo mv /tmp/agent.env /opt/mandate/app/agent/.env
  sudo chown -R mandate:mandate /opt/mandate && sudo chmod 600 /opt/mandate/app/agent/.env
  cd /opt/mandate/app/agent && sudo -u mandate npm ci --omit=dev
  sudo systemctl restart mandate-agent'
```

Watch it: `gcloud compute ssh mandate-agent --project=<project> --zone=us-central1-a --command='sudo journalctl -u mandate-agent -f'`

Run only one copy of the agent at a time. Two copies on the same account would both make the same moves.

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
  src/propose.ts     the AI that proposes each move
  src/log.ts         decision log on Hedera
  src/agent.ts       one round: read, decide, act, log, update status
  src/index.ts       runs a round every LOOP_INTERVAL_SECONDS
  scripts/           one-off setup: topic, token links, test swap, ERC-8004 identity
  test/              risk check tests
docs/Mandate_Plan.pdf  the plan we wrote before starting
```

## Libraries

- `@hashgraph/sdk` for Hedera transactions and the log topic
- `viem` for ENS on Sepolia and for encoding SaucerSwap contract calls
- `@google/genai` for the AI that proposes each move
- `zod` for checking settings

Price history comes from the public CoinGecko API. Pool data is read from the Hedera mirror node.

## Changes from the plan

`docs/Mandate_Plan.pdf` is the plan as we wrote it before the event, kept unchanged. What we changed while building:

- **The AI proposes each move instead of only explaining it.** The plan had fixed checks decide and the AI explain afterwards. Now the AI proposes the move and the same checks refuse it or make it smaller. The checks still have the last word.
- **Google Gemini instead of Claude** for the proposals.
- **Status writes use a separate Sepolia wallet** that the owner grants rights to write only the two status records.

## AI tools used

- The agent code in `agent/` (all of `src/`, `scripts/` and `test/`) and this README were written with Claude Code, from the plan in `docs/Mandate_Plan.pdf`. We reviewed and tested the code.
- At run time the agent calls Google Gemini (`gemini-4-hydrogen` by default) in `agent/src/propose.ts` to propose each move and give its reasoning. The checks in `agent/src/risk.ts` then refuse it or make it smaller. The request is sent with `store: false`, so Google does not keep the conversation.
