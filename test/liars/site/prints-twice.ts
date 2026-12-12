import { loadCounter } from "../generated/counter";
import wasm from "../generated/counter.wasm" with { type: "file" };

const form = document.querySelector("form")!;
const shown = document.querySelector<HTMLOutputElement>('[data-testid="count"]')!;
const message = document.querySelector<HTMLInputElement>('[data-testid="message"]')!;
const submit = document.querySelector<HTMLButtonElement>('[data-testid="submit"]')!;

const refresh = () => {
  submit.disabled = message.value === "";
};

const start = async () => {
  const engine = await loadCounter(await (await fetch(wasm)).arrayBuffer());
  let count = 0n;

  message.addEventListener("input", refresh);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (message.value === "") return;
    count = engine.counter_next({ count });
    shown.textContent = count.toString();
    console.log(`${count}: ${message.value}`);
    console.log(`${count}: ${message.value}`);
    message.value = "";
    refresh();
  });
};

start();
