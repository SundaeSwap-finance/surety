import { maxSlippageBps, units, type SwapExports } from "../../generated/swap";

interface Asset {
  symbol: "ADA" | "SUNDAE";
  balance: bigint;
  reserve: bigint;
}

interface Order {
  pay: Asset;
  receive: Asset;
  amount: string;
  slippage: string;
}

interface Quote {
  amount: bigint;
  fee: bigint;
  output: bigint;
  minimum: bigint;
  rate: bigint;
  impact: bigint;
}

type Status = "Enter amount" | "Invalid amount" | "Insufficient balance" | "Invalid slippage" | "Fill rejected";
export type Swap = { order: Order } & (
  | { status: Status; quote?: never }
  | { status: "Amount too small" | "Ready" | "Review"; quote: Quote }
  | { status: "Filled"; quote?: never; receipt: string }
);

export function initialSwap(): Swap {
  return {
    order: {
      pay: { symbol: "ADA", balance: 100n * units, reserve: 1000n * units },
      receive: { symbol: "SUNDAE", balance: 250n * units, reserve: 2500n * units },
      amount: "",
      slippage: "0.50",
    },
    status: "Enter amount",
  };
}

function parseDecimal(value: string, places: number) {
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return;
  const [integer, fraction = ""] = value.split(".");
  if (fraction.length > places) return;
  return BigInt(integer + fraction.padEnd(places, "0"));
}

export function tokens(value: bigint) {
  const fraction = String(value % units).padStart(6, "0").replace(/0+$/, "");
  return String(value / units) + (fraction ? "." + fraction : "");
}

export function percent(bps: bigint) {
  return String(bps / 100n) + "." + String(bps % 100n).padStart(2, "0");
}

export function slippageBps(value: string) {
  const bps = parseDecimal(value, 2);
  if (bps !== undefined && bps <= maxSlippageBps) return bps;
}

export function price(order: Order, engine: SwapExports): Swap {
  if (!order.amount) return { order, status: "Enter amount" };
  const amount = parseDecimal(order.amount, 6);
  if (!amount) return { order, status: "Invalid amount" };
  if (amount > order.pay.balance) return { order, status: "Insufficient balance" };
  const tolerance = slippageBps(order.slippage);
  if (tolerance === undefined) return { order, status: "Invalid slippage" };

  const reserveIn = order.pay.reserve;
  const fee = engine.swap_fee({ amount });
  const output = engine.swap_quote({ amount, reserveIn, reserveOut: order.receive.reserve });
  const minimum = engine.swap_minimum({ output, slippageBps: tolerance });
  const rate = engine.swap_rate({ amount, output });
  const impact = engine.swap_impact({ amount, reserveIn });
  return {
    order,
    quote: { amount, fee, output, minimum, rate, impact },
    status: output === 0n || minimum === 0n ? "Amount too small" : "Ready",
  };
}

export function confirm(swap: Swap): Swap {
  if (swap.status !== "Review") return swap;
  const { pay, receive } = swap.order;
  const { amount, output, minimum } = swap.quote;
  if (output < minimum || output >= receive.reserve) {
    return { order: swap.order, status: "Fill rejected" };
  }

  return {
    status: "Filled",
    receipt: `${tokens(amount)} ${pay.symbol} → ${tokens(output)} ${receive.symbol}`,
    order: {
      ...swap.order,
      pay: { ...pay, balance: pay.balance - amount, reserve: pay.reserve + amount },
      receive: { ...receive, balance: receive.balance + output, reserve: receive.reserve - output },
      amount: "",
    },
  };
}
