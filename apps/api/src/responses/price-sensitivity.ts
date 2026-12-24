type CurveCounts = [number, number, number, number];

type Quad = [number, number, number, number];

function crossPoint(desc: number[], asc: number[], prices: number[]): number {
  const points: number[] = [];
  let prev = desc[0]! - asc[0]!;
  if (prev === 0) {
    points.push(prices[0]!);
  }
  for (let i = 1; i < prices.length; i += 1) {
    const cur = desc[i]! - asc[i]!;
    if (cur === 0) {
      points.push(prices[i]!);
    } else if (prev > 0 && cur < 0) {
      const t = prev / (prev - cur);
      points.push(prices[i - 1]! + (prices[i]! - prices[i - 1]!) * t);
    }
    prev = cur;
  }
  if (points.length === 0) {
    return Number.NaN;
  }
  return (points[0]! + points[points.length - 1]!) / 2;
}

export function priceSensitivity(rows: number[][]): {
  count: number;
  lower?: number;
  upper?: number;
  optimal?: number;
  indifference?: number;
} {
  const histogram = new Map<number, CurveCounts>();
  let count = 0;
  for (const row of rows) {
    if (row.length !== 4) {
      continue;
    }
    let valid = true;
    for (let i = 0; i < 4; i += 1) {
      const price = row[i]!;
      if (!Number.isSafeInteger(price) || price < 0) {
        valid = false;
        break;
      }
      if (i > 0 && price <= row[i - 1]!) {
        valid = false;
        break;
      }
    }
    if (!valid) {
      continue;
    }
    count += 1;
    for (let curve = 0; curve < 4; curve += 1) {
      const price = row[curve]!;
      let bucket = histogram.get(price);
      if (bucket === undefined) {
        bucket = [0, 0, 0, 0];
        histogram.set(price, bucket);
      }
      bucket[curve] += 1;
    }
  }
  if (count < 3) {
    return { count };
  }
  const prices = Array.from(histogram.keys()).sort((a, b) => a - b);
  const n = prices.length;
  const desc: [number[], number[], number[], number[]] = [[], [], [], []];
  const asc: [number[], number[], number[], number[]] = [[], [], [], []];
  const before: Quad = [0, 0, 0, 0];
  const upto: Quad = [0, 0, 0, 0];
  for (let i = 0; i < n; i += 1) {
    const bucket = histogram.get(prices[i]!)!;
    for (let curve = 0; curve < 4; curve += 1) {
      const c = bucket[curve]!;
      upto[curve] += c;
      desc[curve]!.push(count - before[curve]!);
      asc[curve]!.push(upto[curve]!);
      before[curve] += c;
    }
  }
  return {
    count,
    lower: crossPoint(desc[0], asc[2], prices),
    upper: crossPoint(desc[1], asc[3], prices),
    optimal: crossPoint(desc[0], asc[3], prices),
    indifference: crossPoint(desc[1], asc[2], prices),
  };
}
