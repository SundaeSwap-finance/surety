import { loadCounter } from "../../generated/counter";
import counterWasm from "../../generated/counter.wasm" with { type: "file" };
import { display } from "./display";
import { clickSound } from "./sound";

const increase = document.querySelector<HTMLButtonElement>('[data-testid="increase"]')!;
const decrease = document.querySelector<HTMLButtonElement>('[data-testid="decrease"]')!;
const reset = document.querySelector<HTMLButtonElement>("#reset")!;
const email = document.querySelector("input")!;
const submit = document.querySelector<HTMLButtonElement>('[data-testid="email-submit"]')!;
const form = document.querySelector("form")!;
const note = document.querySelector("#note")!;
const dialog = document.querySelector("dialog")!;
const shortcuts = document.querySelector<HTMLButtonElement>("#shortcuts")!;

async function startCounter() {
  let count = 0n;
  display(count);
  const response = await fetch(counterWasm);
  const engine = await loadCounter(await response.arrayBuffer());

  function update(value: bigint) {
    count = value;
    display(count);
    decrease.disabled = count === 0n;
  }

  increase.disabled = false;
  update(count);
  increase.addEventListener("click", () => {
    update(engine.counter_next({ count }));
    clickSound(1040);
  });
  decrease.addEventListener("click", () => {
    if (count === 0n) return;
    update(engine.counter_previous({ count }));
    clickSound(720);
  });
  reset.addEventListener("click", () => {
    update(0n);
    clickSound(450);
  });
}

startCounter().catch(() => {
  document.querySelector("output")!.textContent = "Unable to load. Please refresh.";
});

function syncEmail() {
  submit.disabled = email.value === "";
  form.classList.remove("submitted");
  note.textContent = "Logs to your browser console only.";
}

syncEmail();
email.addEventListener("input", syncEmail);
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (email.value === "") return;
  console.log(`Your email: ${email.value}`);
  form.classList.add("submitted");
  note.textContent = "Logged to your browser console.";
});

shortcuts.addEventListener("click", () => dialog.showModal());
dialog.querySelector("button")!.addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});

const bindings = new Map([
  ["+", increase], ["=", increase], ["ArrowUp", increase], [" ", increase],
  ["-", decrease], ["ArrowDown", decrease], ["r", reset],
  ["m", document.querySelector<HTMLButtonElement>("#sound")!], ["?", shortcuts],
]);

document.addEventListener("keydown", (event) => {
  if (event.target === email || event.ctrlKey || event.metaKey || event.altKey) return;
  if (dialog.open) {
    if (event.key === "?") dialog.close();
    return;
  }
  if (event.key === " " && event.target instanceof HTMLButtonElement) return;
  const button = bindings.get(event.key);
  if (!button || button.disabled) return;
  event.preventDefault();
  button.click();
  if (button === increase || button === decrease) {
    button.classList.add("pressed");
    setTimeout(() => button.classList.remove("pressed"), 100);
  }
});
