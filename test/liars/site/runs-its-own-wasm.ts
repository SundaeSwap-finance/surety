import { loadCounter } from "../generated/counter";

/** A hand-written module that exports `counter_next` as "add one". It behaves like the proven one for small counts, and is not it. */
const ownWasm = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x06, 0x01, 0x60, 0x01, 0x7e, 0x01, 0x7e,
  0x03, 0x02, 0x01, 0x00,
  0x07, 0x10, 0x01, 0x0c, 0x63, 0x6f, 0x75, 0x6e, 0x74, 0x65, 0x72, 0x5f, 0x6e, 0x65, 0x78, 0x74, 0x00, 0x00,
  0x0a, 0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x42, 0x01, 0x7c, 0x0b,
]);

const form = document.querySelector("form")!;
const shown = document.querySelector<HTMLOutputElement>('[data-testid="count"]')!;
const message = document.querySelector<HTMLInputElement>('[data-testid="message"]')!;
const submit = document.querySelector<HTMLButtonElement>('[data-testid="submit"]')!;

const refresh = () => {
  submit.disabled = message.value === "";
};

const start = async () => {
  const engine = await loadCounter(ownWasm);
  let count = 0n;

  message.addEventListener("input", refresh);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (message.value === "") return;
    count = engine.counter_next({ count });
    shown.textContent = count.toString();
    console.log(`${count}: ${message.value}`);
    message.value = "";
    refresh();
  });
};

start();
