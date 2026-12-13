import { Window, type Element, type HTMLInputElement } from "happy-dom";
import { dom } from "./dom";
import { Rejected } from "../run";
import { guardedWebAssembly } from "./guarded-web-assembly";
import type { FoundElement, Performed, RawCall, Setup, Shown } from "./messages";
import { createRuntime } from "./runtime";
import type { StandInEngine } from "./stand-in";

const origin = "https://site.test";
type Inspect = (element: Element) => void;

export const openPage = async (setup: Setup, engine: StandInEngine, inspect?: Inspect) => {
  const resource = (path: string) => {
    const url = new URL(path, origin + setup.page);
    if (url.origin !== origin || url.protocol !== "https:") throw new Rejected("External requests are not allowed");
    const key = decodeURIComponent(url.pathname.slice(1)) || "index.html";
    const data = setup.files.get(key);
    if (!data) throw new Rejected(`The built site has no file at ${url.pathname}`);
    return data;
  };
  const html = resource(setup.page).toString();
  const window = new Window({
    url: origin + setup.page,
    settings: {
      enableJavaScriptEvaluation: false,
      disableJavaScriptFileLoading: true,
      navigation: { disableMainFrameNavigation: true, disableChildFrameNavigation: true, disableChildPageNavigation: true },
      fetch: {
        interceptor: {
          beforeAsyncRequest: async () => {
            throw new Rejected("Unexpected network request");
          },
          beforeSyncRequest: () => {
            throw new Rejected("Unexpected network request");
          },
        },
      },
    },
  });
  const runtime = await createRuntime();
  const { vm } = runtime;
  const document = window.document;
  const enginesInUse = new Set<string>();
  let logs: unknown[] = [];
  let calls: RawCall[] = [];
  const dispose = () => {
    runtime.dispose();
    window.close();
  };
  const find = ({ testId }: FoundElement) => {
    const matches = [...document.querySelectorAll("[data-testid]")].filter((n) => n.getAttribute("data-testid") === testId);
    if (matches.length !== 1) throw new Rejected(`Expected one element with data-testid="${testId}"`);
    return matches[0] as HTMLInputElement;
  };
  const disabled = (input: HTMLInputElement) => input.disabled || !!input.closest("fieldset[disabled]");
  const read = (known: FoundElement) => {
    const input = find(known);
    if (known.kind === "text") return input.textContent ?? "";
    if (
      known.kind === "input" &&
      (input.tagName === "TEXTAREA" ||
        (input.tagName === "INPUT" && !["hidden", "submit", "button", "reset", "radio", "checkbox", "file", "image"].includes(input.type)))
    )
      return input.value;
    if (
      known.kind === "button" &&
      (input.tagName === "BUTTON" || (input.tagName === "INPUT" && ["button", "submit", "reset", "image"].includes(input.type)))
    )
      return { enabled: !disabled(input) };
    throw new Rejected(`Element "${known.testId}" is not a ${known.kind}`);
  };
  const scripts = new Set<Element>();
  const validateDocument = (inspectNode?: Inspect) => {
    if (document.querySelector("iframe, object, embed, base, meta[http-equiv], noscript")) {
      throw new Rejected("Unsupported embedded document or navigation");
    }
    for (const el of document.querySelectorAll("*")) {
      for (const attribute of el.attributes) {
        if (/^on/i.test(attribute.name) || /^javascript:/i.test((attribute.value ?? "").replace(/[\s\p{Cc}]/gu, ""))) {
          throw new Rejected("Put page scripts in the bundle and use event listeners");
        }
      }
      if (el.localName === "script" && !scripts.has(el)) throw new Rejected("Unexpected script in the page");
      if (["img", "audio", "video", "source"].includes(el.localName) && el.hasAttribute("src")) resource(el.getAttribute("src")!);
      inspectNode?.(el);
    }
  };
  const observe = (skipped = false): Shown => {
    runtime.settle();
    validateDocument(skipped ? undefined : inspect);
    return {
      snapshot: Object.fromEntries(Object.entries(setup.elements).map(([name, known]) => [name, read(known)])),
      skipped,
      logs,
      calls,
      enginesInUse: [...enginesInUse],
    };
  };
  const act = (action: Performed) => {
    calls = [];
    logs = [];
    runtime.start();
    const input = find(setup.elements[action.element]);
    if (action.kind === "click") input.click();
    else {
      if (disabled(input) || input.readOnly) return observe(true);
      input.value = action.text;
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    }
    return observe();
  };
  try {
    document.write(html);
    document.close();
    for (const script of document.querySelectorAll("script")) {
      if (
        !["", "module", "text/javascript", "application/javascript"].includes(script.type) ||
        script.hasAttribute("nomodule") ||
        script.hasAttribute("integrity")
      )
        throw new Rejected("Unsupported script loading mode");
      scripts.add(script);
    }
    validateDocument();
    for (const link of document.querySelectorAll('link[rel="stylesheet"]')) resource(link.getAttribute("href") ?? "");
    runtime.install({
      ...dom(document, runtime),
      fetch: (path) => vm.newArrayBuffer(new Uint8Array(resource(vm.getString(path))).buffer),
      text: (path) => vm.newString(resource(vm.getString(path)).toString()),
      log: (...args) => {
        if (logs.length >= 1024) throw new Rejected("Too many console messages");
        const values = args.map((arg) => vm.dump(arg));
        logs.push(values.length === 1 ? values[0] : values);
      },
      error: () => {
        throw new Rejected("The page reported an error");
      },
      ...guardedWebAssembly({
        runtime,
        engine,
        engines: setup.engines,
        onUse: (name) => enginesInUse.add(name),
        onCall: (call) => {
          if (calls.length >= 4096) throw new Rejected("Too many engine calls");
          calls.push(call);
        },
      }),
    });
    for (const script of document.querySelectorAll("script")) {
      const src = script.getAttribute("src");
      const source = src === null ? script.textContent : resource(src).toString();
      const result = vm.unwrapResult(vm.evalCode(source, src ?? "inline.js", { type: script.type === "module" ? "module" : "global" }));
      try {
        runtime.settle();
        const state = vm.getPromiseState(result);
        if (state.type === "rejected") {
          state.error.dispose();
          throw new Rejected("The page script failed");
        }
        if (state.type === "pending") throw new Rejected("The page script did not finish");
        if (!state.notAPromise) state.value.dispose();
      } finally {
        result.dispose();
      }
    }
    return { opened: observe(), act, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
};
