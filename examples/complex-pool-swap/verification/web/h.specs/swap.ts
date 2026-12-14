import {
  button, defineScreen, input, text, type Engine, type Snapshot,
} from "../../../generated/screen-protocol";
import { feeBps, maxSlippageBps, units } from "../../../generated/swap";

const elements = {
  pool: text(),
  feeRate: text(),
  payAsset: text(),
  receiveAsset: text(),
  payBalance: text(),
  receiveBalance: text(),
  reserveIn: text(),
  reserveOut: text(),
  amount: input({
    generate: ({ oneof, bigInt, constantFrom }) => oneof(
      bigInt({ min: 1n, max: 100n * units }).map(tokens),
      constantFrom("0.000001", "0.000002", "0.000333", "0.000334", "1.", ".5", "100", "100.000001", "250"),
      constantFrom("", "0", "-1", "0.0000001", "1e2", " 10", "1,000", ".", "18446744073709551616"),
    ),
  }),
  slippage: input({
    generate: ({ oneof, integer, constantFrom }) => oneof(
      integer({ min: 0, max: Number(maxSlippageBps) }).map(bps => percent(BigInt(bps))),
      constantFrom("0", ".1", "0.50", "1", "5.00", "5.01", "0.001", "-1", "", "2%", "abc"),
    ),
  }),
  fee: text(),
  output: text(),
  rate: text(),
  impact: text(),
  minimum: text(),
  status: text(),
  receipt: text(),
  half: button(),
  max: button(),
  reverse: button(),
  review: button(),
  cancel: button(),
  confirm: button(),
  reset: button(),
};

type View = Snapshot<typeof elements>;
type Draft = Pick<View, "payAsset" | "receiveAsset" | "payBalance" | "receiveBalance" | "amount" | "slippage">;

const blank = { output: "", fee: "", rate: "", impact: "", minimum: "", receipt: "" };
const initial = {
  payAsset: "ADA", receiveAsset: "SUNDAE",
  payBalance: "100", receiveBalance: "250",
  amount: "", slippage: "0.50", status: "Enter amount", ...blank,
};
const silent = { calls: [], logs: [] };

function decimal(raw: string, places: number) {
  if (!/^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(raw)) return;
  const [whole, fraction = ""] = raw.split(".");
  if (fraction.length > places) return;
  return BigInt(whole + fraction.padEnd(places, "0"));
}

function tokens(value: bigint) {
  const fractional = (value % units).toString().padStart(6, "0").replace(/0+$/, "");
  return String(value / units) + (fractional ? "." + fractional : "");
}

function percent(bps: bigint) {
  return `${bps / 100n}.${String(bps % 100n).padStart(2, "0")}`;
}

function draft({ payAsset, receiveAsset, payBalance, receiveBalance, amount, slippage }: View): Draft {
  return { payAsset, receiveAsset, payBalance, receiveBalance, amount, slippage };
}

function reserves({ payAsset, payBalance, receiveBalance }: Draft) {
  const [payTotal, receiveTotal] = payAsset === "ADA" ? [1100n, 2750n] : [2750n, 1100n];
  return {
    reserveIn: payTotal * units - decimal(payBalance, 6)!,
    reserveOut: receiveTotal * units - decimal(receiveBalance, 6)!,
  };
}

function expectQuote(order: Draft, engine: Engine) {
  const invalid = (status: string) => ({ screen: { ...order, ...blank, status }, ...silent });
  if (order.amount === "") return invalid("Enter amount");
  const amount = decimal(order.amount, 6);
  if (!amount) return invalid("Invalid amount");
  if (amount > decimal(order.payBalance, 6)!) return invalid("Insufficient balance");
  const slippageBps = decimal(order.slippage, 2);
  if (slippageBps === undefined || slippageBps > maxSlippageBps) return invalid("Invalid slippage");

  const { reserveIn, reserveOut } = reserves(order);
  const fee = engine.swap_fee({ amount });
  const output = engine.swap_quote({ amount, reserveIn, reserveOut });
  const minimum = engine.swap_minimum({ output, slippageBps });
  const rate = engine.swap_rate({ amount, output });
  const impact = engine.swap_impact({ amount, reserveIn });
  return {
    screen: {
      ...order, fee: tokens(fee), output: tokens(output), minimum: tokens(minimum),
      rate: tokens(rate), impact: percent(impact) + "%", receipt: "",
      status: output === 0n || minimum === 0n ? "Amount too small" : "Ready",
    },
    logs: [],
  };
}

function keepQuote(before: View, status: "Review" | "Ready") {
  const { output, fee, rate, impact, minimum } = before;
  return {
    screen: { ...draft(before), output, fee, rate, impact, minimum, status, receipt: "" },
    ...silent,
  };
}

function expectFill(before: View) {
  const order = draft(before);
  const amount = decimal(order.amount, 6)!;
  const output = decimal(before.output, 6)!;
  const minimum = decimal(before.minimum, 6)!;
  if (output < minimum || output >= reserves(order).reserveOut) {
    return { screen: { ...order, ...blank, status: "Fill rejected" }, ...silent };
  }
  return {
    screen: {
      ...order, ...blank, amount: "", status: "Filled",
      payBalance: tokens(decimal(order.payBalance, 6)! - amount),
      receiveBalance: tokens(decimal(order.receiveBalance, 6)! + output),
      receipt: `${tokens(amount)} ${order.payAsset} → ${tokens(output)} ${order.receiveAsset}`,
    },
    ...silent,
  };
}

export const contract = defineScreen({
  elements,
  onOpen: ({ calls, logs }) => calls.length === 0 && logs.length === 0 && initial,
  always: {
    "The simulation identifies the pool and its fee": {
      pool: "Sundae v4 · Constant product · Simulation",
      feeRate: percent(feeBps) + "%",
    },
    "The wallet and pool conserve each asset, including the fee": ({ screen }) => {
      const { reserveIn, reserveOut } = reserves(screen);
      return { reserveIn: tokens(reserveIn), reserveOut: tokens(reserveOut) };
    },
    "Only a reviewed order can be confirmed or cancelled": ({ screen }) => ({
      half: { enabled: decimal(screen.payBalance, 6)! >= 2n },
      max: { enabled: decimal(screen.payBalance, 6)! > 0n },
      reverse: { enabled: true },
      review: { enabled: screen.status === "Ready" },
      cancel: { enabled: screen.status === "Review" },
      confirm: { enabled: screen.status === "Review" },
      reset: { enabled: true },
    }),
  },
  intents: {
    "Editing the amount replaces the entire quote": {
      when: { type: "amount" },
      expect: ({ before, value, engine }) => expectQuote({ ...draft(before), amount: value }, engine),
    },
    "Editing tolerance invalidates any previous approval": {
      when: { type: "slippage" },
      expect: ({ before, value, engine }) => expectQuote({ ...draft(before), slippage: value }, engine),
    },
    "Half rounds down to a whole atomic unit": {
      when: { click: "half" },
      expect: ({ before, engine }) => expectQuote({
        ...draft(before), amount: tokens(decimal(before.payBalance, 6)! / 2n),
      }, engine),
    },
    "Max quotes the current spendable balance": {
      when: { click: "max" },
      expect: ({ before, engine }) => expectQuote({ ...draft(before), amount: before.payBalance }, engine),
    },
    "Reversing the pair reprices the same typed amount": {
      when: { click: "reverse" },
      expect: ({ before, engine }) => expectQuote({
        ...draft(before),
        payAsset: before.receiveAsset, receiveAsset: before.payAsset,
        payBalance: before.receiveBalance, receiveBalance: before.payBalance,
      }, engine),
    },
    "Review preserves the quoted terms and moves no funds": {
      when: { click: "review" },
      expect: ({ before }) => keepQuote(before, "Review"),
    },
    "Cancel returns to the same quote without a fill": {
      when: { click: "cancel" },
      expect: ({ before }) => keepQuote(before, "Ready"),
    },
    "Confirmation fills the reviewed amount once or rejects it atomically": {
      when: { click: "confirm" },
      expect: ({ before }) => expectFill(before),
    },
    "Reset restores both sides of the original pool and wallet": {
      when: { click: "reset" },
      expect: { screen: initial, ...silent },
    },
  },
});
