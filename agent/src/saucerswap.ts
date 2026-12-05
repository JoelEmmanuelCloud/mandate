import {
  AccountAllowanceApproveTransaction,
  ContractExecuteTransaction,
  Hbar,
  TokenAssociateTransaction,
} from "@hashgraph/sdk";
import { decodeFunctionResult, encodeFunctionData, hexToBytes, parseAbi, toHex, type Hex } from "viem";
import type { Config } from "./config.ts";
import { evmToId, idToEvm, submit, tokenEvm, type Hedera } from "./hedera.ts";

const pairAbi = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function lpToken() view returns (address)",
  "function totalSupply() view returns (uint256)",
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
]);

const routerAbi = parseAbi([
  "function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)",
  "function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)",
  "function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)",
  "function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) payable returns (uint256 amountToken, uint256 amountETH, uint256 liquidity)",
  "function removeLiquidityETH(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) returns (uint256 amountToken, uint256 amountETH)",
]);

const GAS = {
  swap: 1_500_000,
  addLiquidity: 3_200_000,
  removeLiquidity: 3_200_000,
} as const;

export const USDC_DECIMALS = 6;
const USDC_UNIT = 10 ** USDC_DECIMALS;

export type Pool = {
  id: string;
  lpTokenId: string;
  usdcReserve: bigint;
  hbarReserve: bigint;
  lpTotalSupply: bigint;
};

export type Position = {
  pool: Pool;
  lpBalance: bigint;
  valueUsdc: number;
};

export type ExecutedStep = { label: string; transactionId: string };

export function toUnits(usdc: number): bigint {
  return BigInt(Math.floor(usdc * USDC_UNIT));
}

export function fromUnits(units: bigint): number {
  return Number(units) / USDC_UNIT;
}

export class SaucerSwap {
  private readonly hedera: Hedera;
  private readonly config: Config;
  private readonly router: Hex;
  private readonly usdc: Hex;
  private readonly whbar: Hex;
  private selfAddress: Promise<Hex> | null = null;

  constructor(hedera: Hedera, config: Config) {
    this.hedera = hedera;
    this.config = config;
    this.router = idToEvm(config.SAUCERSWAP_ROUTER_ID);
    this.usdc = tokenEvm(config.USDC_TOKEN_ID);
    this.whbar = tokenEvm(config.WHBAR_TOKEN_ID);
  }

  private self(): Promise<Hex> {
    this.selfAddress ??= this.hedera.mirror.evmAddress(this.hedera.accountId.toString()).catch((e: unknown) => {
      this.selfAddress = null;
      throw e;
    });
    return this.selfAddress;
  }

  private raw(pair: Hex, functionName: "token0" | "token1" | "lpToken" | "totalSupply" | "getReserves"): Promise<Hex> {
    return this.hedera.mirror.call(pair, encodeFunctionData({ abi: pairAbi, functionName }));
  }

  async readPool(poolId: string): Promise<Pool> {
    const pair = idToEvm(poolId);
    const [t0Raw, t1Raw, lpRaw, supplyRaw, reservesRaw] = await Promise.all([
      this.raw(pair, "token0"),
      this.raw(pair, "token1"),
      this.raw(pair, "lpToken"),
      this.raw(pair, "totalSupply"),
      this.raw(pair, "getReserves"),
    ]);
    const t0 = decodeFunctionResult({ abi: pairAbi, functionName: "token0", data: t0Raw }).toLowerCase();
    const t1 = decodeFunctionResult({ abi: pairAbi, functionName: "token1", data: t1Raw }).toLowerCase();
    const lpToken = decodeFunctionResult({ abi: pairAbi, functionName: "lpToken", data: lpRaw });
    const totalSupply = decodeFunctionResult({ abi: pairAbi, functionName: "totalSupply", data: supplyRaw });
    const reserves = decodeFunctionResult({ abi: pairAbi, functionName: "getReserves", data: reservesRaw });
    const usdc = this.usdc.toLowerCase();
    const whbar = this.whbar.toLowerCase();
    let usdcReserve: bigint;
    let hbarReserve: bigint;
    if (t0 === usdc && t1 === whbar) {
      usdcReserve = reserves[0];
      hbarReserve = reserves[1];
    } else if (t0 === whbar && t1 === usdc) {
      usdcReserve = reserves[1];
      hbarReserve = reserves[0];
    } else {
      throw new Error(`Pool ${poolId} is not a USDC/HBAR pool`);
    }
    if (usdcReserve === 0n || hbarReserve === 0n) throw new Error(`Pool ${poolId} has no liquidity`);
    return { id: poolId, lpTokenId: evmToId(lpToken), usdcReserve, hbarReserve, lpTotalSupply: totalSupply };
  }

  positionOf(pool: Pool, lpBalance: bigint): Position {
    if (lpBalance === 0n || pool.lpTotalSupply === 0n) return { pool, lpBalance, valueUsdc: 0 };
    const usdcSide = (pool.usdcReserve * lpBalance) / pool.lpTotalSupply;
    return { pool, lpBalance, valueUsdc: fromUnits(usdcSide * 2n) };
  }

  hbarPerUsdc(pool: Pool): number {
    return Number(pool.hbarReserve) / 1e8 / (Number(pool.usdcReserve) / USDC_UNIT);
  }

  async quote(amountIn: bigint, path: Hex[]): Promise<bigint> {
    const data = encodeFunctionData({ abi: routerAbi, functionName: "getAmountsOut", args: [amountIn, path] });
    const result = await this.hedera.mirror.call(this.router, data);
    const amounts = decodeFunctionResult({ abi: routerAbi, functionName: "getAmountsOut", data: result });
    return amounts[amounts.length - 1];
  }

  private minOut(amount: bigint): bigint {
    return (amount * BigInt(10_000 - this.config.SLIPPAGE_BPS)) / 10_000n;
  }

  private deadline(): bigint {
    return BigInt(Math.floor(Date.now() / 1000) + 600);
  }

  async ensureAssociated(tokenIds: string[]): Promise<ExecutedStep[]> {
    const held = await this.hedera.mirror.tokenBalances(this.hedera.accountId.toString());
    const missing = tokenIds.filter((id) => !held.has(id));
    if (missing.length === 0) return [];
    const tx = new TokenAssociateTransaction().setAccountId(this.hedera.accountId).setTokenIds(missing);
    const { id } = await submit(this.hedera, tx);
    return [{ label: `associate ${missing.join(", ")}`, transactionId: id }];
  }

  private async approve(tokenId: string, amount: bigint): Promise<ExecutedStep> {
    const tx = new AccountAllowanceApproveTransaction().approveTokenAllowance(
      tokenId,
      this.hedera.accountId,
      this.config.SAUCERSWAP_ROUTER_ID,
      amount,
    );
    const { id } = await submit(this.hedera, tx);
    return { label: `allow router to spend ${tokenId}`, transactionId: id };
  }

  private async execute(data: Hex, gas: number, payableTinybar = 0n): Promise<{ id: string; result: Hex }> {
    const tx = new ContractExecuteTransaction()
      .setContractId(this.config.SAUCERSWAP_ROUTER_ID)
      .setGas(gas)
      .setFunctionParameters(hexToBytes(data));
    if (payableTinybar > 0n) tx.setPayableAmount(Hbar.fromTinybars(payableTinybar.toString()));
    const response = await tx.execute(this.hedera.client);
    const record = await response.getRecord(this.hedera.client);
    const status = record.receipt.status.toString();
    if (status !== "SUCCESS") throw new Error(`Router call ${response.transactionId} ended with ${status}`);
    const bytes = record.contractFunctionResult?.bytes;
    if (!bytes) throw new Error(`Router call ${response.transactionId} returned no result`);
    return { id: response.transactionId.toString(), result: toHex(bytes) };
  }

  async swapUsdcForHbar(usdcUnits: bigint): Promise<{ hbarOut: bigint; steps: ExecutedStep[] }> {
    const path = [this.usdc, this.whbar];
    const expected = await this.quote(usdcUnits, path);
    const steps = [await this.approve(this.config.USDC_TOKEN_ID, usdcUnits)];
    const data = encodeFunctionData({
      abi: routerAbi,
      functionName: "swapExactTokensForETH",
      args: [usdcUnits, this.minOut(expected), path, await this.self(), this.deadline()],
    });
    const { id, result } = await this.execute(data, GAS.swap);
    const amounts = decodeFunctionResult({ abi: routerAbi, functionName: "swapExactTokensForETH", data: result });
    steps.push({ label: `swap ${fromUnits(usdcUnits)} USDC for HBAR`, transactionId: id });
    return { hbarOut: amounts[amounts.length - 1], steps };
  }

  async swapHbarForUsdc(tinybar: bigint): Promise<{ usdcOut: bigint; steps: ExecutedStep[] }> {
    const path = [this.whbar, this.usdc];
    const expected = await this.quote(tinybar, path);
    const data = encodeFunctionData({
      abi: routerAbi,
      functionName: "swapExactETHForTokens",
      args: [this.minOut(expected), path, await this.self(), this.deadline()],
    });
    const { id, result } = await this.execute(data, GAS.swap, tinybar);
    const amounts = decodeFunctionResult({ abi: routerAbi, functionName: "swapExactETHForTokens", data: result });
    const usdcOut = amounts[amounts.length - 1];
    return { usdcOut, steps: [{ label: `swap HBAR for ${fromUnits(usdcOut)} USDC`, transactionId: id }] };
  }

  async deposit(pool: Pool, usdcUnits: bigint): Promise<ExecutedStep[]> {
    const steps = await this.ensureAssociated([this.config.USDC_TOKEN_ID, pool.lpTokenId]);
    const half = usdcUnits / 2n;
    const swap = await this.swapUsdcForHbar(half);
    steps.push(...swap.steps);
    const tokenSide = usdcUnits - half;
    steps.push(await this.approve(this.config.USDC_TOKEN_ID, tokenSide));
    const data = encodeFunctionData({
      abi: routerAbi,
      functionName: "addLiquidityETH",
      args: [this.usdc, tokenSide, this.minOut(tokenSide), this.minOut(swap.hbarOut), await this.self(), this.deadline()],
    });
    const { id } = await this.execute(data, GAS.addLiquidity, swap.hbarOut);
    steps.push({ label: `add ${fromUnits(usdcUnits)} USDC of liquidity to ${pool.id}`, transactionId: id });
    return steps;
  }

  async withdraw(position: Position, usdcValue: number): Promise<ExecutedStep[]> {
    const { pool } = position;
    const share = Math.min(1, usdcValue / position.valueUsdc);
    const liquidity =
      share >= 1 ? position.lpBalance : (position.lpBalance * BigInt(Math.floor(share * 1e6))) / 1_000_000n;
    if (liquidity === 0n) throw new Error("Withdrawal is too small to burn any pool shares");
    const expectedUsdc = (pool.usdcReserve * liquidity) / pool.lpTotalSupply;
    const expectedHbar = (pool.hbarReserve * liquidity) / pool.lpTotalSupply;
    const steps = [await this.approve(pool.lpTokenId, liquidity)];
    const data = encodeFunctionData({
      abi: routerAbi,
      functionName: "removeLiquidityETH",
      args: [this.usdc, liquidity, this.minOut(expectedUsdc), this.minOut(expectedHbar), await this.self(), this.deadline()],
    });
    const { id, result } = await this.execute(data, GAS.removeLiquidity);
    const [, hbarOut] = decodeFunctionResult({ abi: routerAbi, functionName: "removeLiquidityETH", data: result });
    steps.push({ label: `remove liquidity worth about ${usdcValue.toFixed(2)} USDC from ${pool.id}`, transactionId: id });
    const swap = await this.swapHbarForUsdc(hbarOut);
    steps.push(...swap.steps);
    return steps;
  }
}
