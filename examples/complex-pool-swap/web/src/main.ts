import { feeBps, loadSwap, maxSlippageBps } from "../../generated/swap";
import swapWasm from "../../generated/swap.wasm" with { type: "file" };
import { confirm, initialSwap, percent, price, slippageBps, tokens, type Swap } from "./swap";

function field<T extends HTMLElement = HTMLElement>(name: string) {
  return document.querySelector<T>(`[data-testid="${name}"]`)!;
}

const article = document.querySelector("article")!;
const terms = document.querySelector<HTMLElement>(".terms")!;
const hint = document.querySelector<HTMLElement>("#amount-hint")!;
const amount = field<HTMLInputElement>("amount");
const slippage = field<HTMLInputElement>("slippage");
const half = field<HTMLButtonElement>("half");
const max = field<HTMLButtonElement>("max");
const reverse = field<HTMLButtonElement>("reverse");
const review = field<HTMLButtonElement>("review");
const cancel = field<HTMLButtonElement>("cancel");
const submit = field<HTMLButtonElement>("confirm");
const reset = field<HTMLButtonElement>("reset");
const status = field("status");
const stage = document.querySelector(".stage")!;
const prompt = review.querySelector(".prompt")!;
const receipt = field("receipt");
const output = field("output");
const minimum = field("minimum");
const fee = field("fee");
const rate = field("rate");
const impact = field("impact");
const paySymbols = document.querySelectorAll(".pay-symbol, #pay-symbol");
const receiveSymbols = document.querySelectorAll(".receive-symbol, #receive-symbol");

function render(swap: Swap) {
  const { order, quote } = swap;
  const { pay, receive } = order;
  const reviewing = swap.status === "Review";
  article.setAttribute("data-pay", pay.symbol);
  article.setAttribute("data-status", swap.status);
  paySymbols.forEach((symbol) => { symbol.textContent = pay.symbol; });
  receiveSymbols.forEach((symbol) => { symbol.textContent = receive.symbol; });
  field("payBalance").textContent = tokens(pay.balance);
  field("receiveBalance").textContent = tokens(receive.balance);
  field("reserveIn").textContent = tokens(pay.reserve);
  field("reserveOut").textContent = tokens(receive.reserve);

  if (amount.value !== order.amount) amount.value = order.amount;
  if (slippage.value !== order.slippage) slippage.value = order.slippage;
  amount.setAttribute("aria-invalid", String(swap.status === "Invalid amount" || swap.status === "Insufficient balance"));
  slippage.setAttribute("aria-invalid", String(slippageBps(order.slippage) === undefined));
  hint.hidden = swap.status !== "Invalid amount" && swap.status !== "Amount too small";
  hint.textContent = swap.status === "Amount too small"
    ? "Increase the amount so the minimum received is above zero."
    : "Enter a positive number with up to six decimal places.";

  terms.hidden = !quote;
  output.textContent = quote ? tokens(quote.output) : "";
  amount.style.setProperty("--digits", String(Math.max(1, order.amount.length)));
  output.style.setProperty("--digits", String(Math.max(1, output.textContent.length)));
  fee.textContent = quote ? tokens(quote.fee) : "";
  minimum.textContent = quote ? tokens(quote.minimum) : "";
  rate.textContent = quote ? tokens(quote.rate) : "";
  impact.textContent = quote ? percent(quote.impact) + "%" : "";
  if (status.textContent !== swap.status) {
    status.textContent = swap.status;
    const location = reviewing || swap.status === "Ready" ? stage : prompt;
    location.appendChild(status);
  }
  receipt.textContent = swap.status === "Filled" ? swap.receipt : "";

  half.disabled = pay.balance < 2n;
  max.disabled = pay.balance === 0n;
  review.disabled = swap.status !== "Ready";
  cancel.disabled = submit.disabled = !reviewing;
}

async function start() {
  const response = await fetch(swapWasm);
  const engine = await loadSwap(await response.arrayBuffer());
  let swap = initialSwap();

  function show(next: Swap) {
    swap = next;
    render(swap);
  }

  function edit(changes: Partial<Swap["order"]>) {
    show(price({ ...swap.order, ...changes }, engine));
  }

  function cancelReview() {
    if (swap.status !== "Review") return;
    show({ ...swap, status: "Ready" });
    review.focus?.();
  }

  amount.addEventListener("input", () => edit({ amount: amount.value }));
  slippage.addEventListener("input", () => edit({ slippage: slippage.value }));
  slippage.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const current = slippageBps(slippage.value);
    if (current === undefined) return;
    const next = current + (event.key === "ArrowUp" ? 1n : -1n);
    if (next >= 0n && next <= maxSlippageBps) edit({ slippage: percent(next) });
  });
  half.addEventListener("click", () => edit({ amount: tokens(swap.order.pay.balance / 2n) }));
  max.addEventListener("click", () => edit({ amount: tokens(swap.order.pay.balance) }));
  reverse.addEventListener("click", () => edit({ pay: swap.order.receive, receive: swap.order.pay }));
  review.addEventListener("click", () => {
    if (swap.status !== "Ready") return;
    show({ ...swap, status: "Review" });
    cancel.focus?.();
  });
  cancel.addEventListener("click", cancelReview);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") cancelReview();
  });
  submit.addEventListener("click", () => show(confirm(swap)));
  reset.addEventListener("click", () => show(initialSwap()));

  field("feeRate").textContent = percent(feeBps) + "%";
  render(swap);
  amount.disabled = slippage.disabled = reverse.disabled = reset.disabled = false;
}

start().catch(() => {
  status.textContent = "Unable to load swap. Please refresh.";
});
