export type MarketData = {
  hbarUsd: number;
  dailyVolatilityPct: number;
  change24hPct: number;
  samples: number;
};

export async function fetchMarketData(url: string): Promise<MarketData> {
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Price feed answered ${res.status}`);
  const body = (await res.json()) as { prices?: unknown };
  if (!Array.isArray(body.prices)) throw new Error("Price feed sent no price list");
  const points = body.prices
    .filter((p): p is [number, number] => Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number")
    .filter(([, price]) => price > 0)
    .sort((a, b) => a[0] - b[0]);
  if (points.length < 3) throw new Error("Price feed sent too few prices to measure swings");
  return {
    hbarUsd: points[points.length - 1][1],
    dailyVolatilityPct: dailyVolatility(points),
    change24hPct: (points[points.length - 1][1] / points[0][1] - 1) * 100,
    samples: points.length,
  };
}

export function dailyVolatility(points: [number, number][]): number {
  const hourly = new Map<number, number>();
  for (const [ts, price] of points) hourly.set(Math.floor(ts / 3_600_000), price);
  const series = [...hourly.entries()].sort((a, b) => a[0] - b[0]).map(([, price]) => price);
  const prices = series.length >= 3 ? series : points.map(([, price]) => price);
  const returns: number[] = [];
  for (let i = 1; i < prices.length; i++) returns.push(Math.log(prices[i] / prices[i - 1]));
  const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
  const variance = returns.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, returns.length - 1);
  const stepsPerDay = series.length >= 3 ? 24 : (86_400_000 / (points[points.length - 1][0] - points[0][0])) * returns.length;
  return Math.sqrt(variance * stepsPerDay) * 100;
}
