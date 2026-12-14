import { loadCounter } from "../generated/counter";
import wasm from "../generated/counter.wasm" with { type: "file" };

const start = async () => {
  const counter = await loadCounter(await (await fetch(wasm)).arrayBuffer());
  const output = document.querySelector("output")!;
  document.querySelector("button")!.addEventListener("click", () => {
    const count = BigInt(output.textContent!);
    const next = counter.counter_next({ count });
    output.textContent = String(next);
  });
};
start();
