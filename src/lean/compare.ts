import { Rejected } from "../run";
import type { Job } from "../worker";

const tag = "SURETY-SAMPLE";
type WasmFunction = (...args: bigint[]) => bigint;

export const compareWasm = async ({ boundary, output, samples, seed, wasm }: Extract<Job, { kind: "match" }>) => {
  const { instance, module } = await WebAssembly.instantiate(new Uint8Array(Buffer.from(wasm, "base64")));
  const allowed = new Set(boundary.exports.map(({ symbol }) => symbol));
  const unexpected = WebAssembly.Module.exports(module).some(
    ({ name, kind }) => !(kind === "memory" && name === "memory") && !(kind === "function" && allowed.has(name)),
  );
  if (WebAssembly.Module.imports(module).length || unexpected) throw new Rejected("Unexpected WASM imports or exports");
  const remaining = new Map(boundary.exports.map(({ symbol, params }) => [symbol, { arity: params.length, count: samples }]));
  const lines = output.split("\n").filter((line) => line.startsWith(`${tag} `));
  for (const line of lines) {
    const [symbol, ...numbers] = line.slice(tag.length + 1).split(" ");
    const target = remaining.get(symbol);
    if (
      !target ||
      target.count === 0 ||
      numbers.length !== target.arity + 1 ||
      numbers.some((n) => !/^\d+$/.test(n) || BigInt(n) >= 1n << 64n)
    ) {
      throw new Rejected(`Unexpected Lean sample: ${line}`);
    }
    target.count--;
    const expected = numbers.pop()!;
    const actual = BigInt.asUintN(64, (instance.exports[symbol] as WasmFunction)(...numbers.map(BigInt))).toString();
    if (actual !== expected) {
      throw new Rejected(`${symbol}(${numbers.join(", ")}) is ${expected} in the proven code but ${actual} in the WASM (seed ${seed})`);
    }
  }
  if (lines.length !== samples * boundary.exports.length)
    throw new Rejected(`Expected ${samples * boundary.exports.length} samples from Lean, got ${lines.length}`);
  return { compared: lines.length };
};
