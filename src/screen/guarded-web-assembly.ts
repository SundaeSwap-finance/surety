import type { QuickJSHandle } from "quickjs-emscripten-core";
import { Rejected } from "../run";
import type { ProvenEngine, RawCall } from "./messages";
import type { StandInEngine } from "./stand-in";
import type { Runtime } from "./runtime";

export const guardedWebAssembly = ({
  runtime: { vm, bind, keep },
  engines,
  engine,
  onUse,
  onCall,
}: {
  runtime: Runtime;
  engines: ProvenEngine[];
  engine: StandInEngine;
  onUse: (name: string) => void;
  onCall: (call: RawCall) => void;
}) => {
  const compiled: { module: QuickJSHandle; engine: ProvenEngine }[] = [];
  const identify = (source: QuickJSHandle) => {
    const bytes = vm.getArrayBuffer(source);
    try {
      const digest = Bun.SHA256.hash(bytes.value, "hex");
      return engines.findIndex((item) => item.digest === digest);
    } finally {
      bytes.dispose();
    }
  };
  const reject = () => {
    throw new Rejected("Only the generated WASM may run");
  };
  return {
    validate: (source: QuickJSHandle) => (identify(source) !== -1 ? vm.true : vm.false),
    compile: (module: QuickJSHandle, source: QuickJSHandle) => {
      const index = identify(source);
      if (index === -1) return reject();
      compiled.push({ module: keep(module), engine: engines[index] });
    },
    instantiate: (module: QuickJSHandle) => {
      const known = compiled.find((item) => vm.eq(item.module, module))?.engine;
      if (!known) return reject();
      onUse(known.name);
      const exports = vm.newObject();
      for (const symbol of known.symbols) {
        bind(exports, symbol, (...args) => {
          const values = args.map((arg) => {
            if (vm.typeof(arg) !== "bigint") throw new Rejected("Expected a bigint argument");
            return vm.getBigInt(arg);
          });
          const result = engine.positional[symbol](...values);
          onCall({ symbol, values, result });
          return vm.newBigInt(BigInt.asIntN(64, result));
        });
      }
      return exports;
    },
  };
};
