import variant from "@jitl/quickjs-singlefile-cjs-release-sync";
import { newQuickJSWASMModuleFromVariant, type QuickJSHandle, type QuickJSWASMModule } from "quickjs-emscripten-core";
import { Rejected } from "../run";
import browser from "./browser.js" with { type: "text" };

type Callback = (...args: QuickJSHandle[]) => QuickJSHandle | void;
export type HostApi = Record<string, Callback>;
let module: Promise<QuickJSWASMModule> | undefined;

export const createRuntime = async () => {
  const quick = await (module ??= newQuickJSWASMModuleFromVariant(variant));
  const vm = quick.newContext();
  const handles: QuickJSHandle[] = [];
  const timers = new Map<number, { fn: QuickJSHandle; at: number }>();
  let deadline = performance.now() + 500;
  let error: unknown;
  let time = 0;
  let nextTimer = 1;
  vm.runtime.setMemoryLimit(32 * 1024 * 1024);
  vm.runtime.setMaxStackSize(512 * 1024);
  vm.runtime.setInterruptHandler(() => performance.now() > deadline);

  const keep = (handle: QuickJSHandle) => {
    if (handles.length > 4096) throw new Rejected("Too many page callbacks");
    const copy = handle.dup();
    handles.push(copy);
    return copy;
  };
  const guard = <T>(operation: () => T) => {
    try {
      return operation();
    } catch (problem) {
      error ??= problem;
      throw problem;
    }
  };
  const bind = (target: QuickJSHandle, name: string, callback: Callback) => {
    const fn = vm.newFunction(name, (...args) => guard(() => callback(...args)));
    vm.setProp(target, name, fn);
    fn.dispose();
  };
  const install = (api: HostApi) => {
    const host = vm.newObject();
    const init = vm.unwrapResult(vm.evalCode(browser));
    try {
      for (const [name, callback] of Object.entries(api)) bind(host, name, callback);
      bind(host, "timeout", (callback, delay) => {
        const id = nextTimer++;
        timers.set(id, { fn: keep(callback), at: time + Math.max(0, vm.getNumber(delay) || 0) });
        return vm.newNumber(id);
      });
      bind(host, "cancel", (id) => {
        timers.delete(vm.getNumber(id));
      });
      vm.unwrapResult(vm.callFunction(init, vm.undefined, host)).dispose();
    } finally {
      init.dispose();
      host.dispose();
    }
  };

  const settle = () => {
    const limit = time + 500;
    for (;;) {
      if (performance.now() > deadline) throw new Rejected("Page exceeded the execution time limit");
      if (error) throw error;
      if (vm.runtime.hasPendingJob()) {
        vm.unwrapResult(vm.runtime.executePendingJobs(100));
        continue;
      }
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) return;
      const [id, { fn, at }] = next;
      if (at > limit) throw new Rejected("The page did not settle within 500 ms");
      timers.delete(id);
      time = at;
      vm.unwrapResult(vm.callFunction(fn, vm.undefined)).dispose();
    }
  };

  return {
    vm,
    keep,
    guard,
    bind,
    install,
    settle,
    start: () => {
      deadline = performance.now() + 500;
    },
    dispose: () => {
      for (const handle of handles) handle.dispose();
      vm.dispose();
    },
  };
};

export type Runtime = Awaited<ReturnType<typeof createRuntime>>;
