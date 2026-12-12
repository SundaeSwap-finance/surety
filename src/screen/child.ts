import { Browser, type BrowserPage } from "happy-dom";
import { guardedWebAssembly } from "./guarded-web-assembly";
import type { FoundElement, RawCall, Reply, Request, Setup, Shown } from "./messages";
import type { Snapshot } from "./protocol";
import { standInEngine } from "./stand-in";

const origin = "http://site.test";
const appearsWithinMs = 5_000;
const settlesWithinMs = 500;

const setup = JSON.parse(process.argv[2]) as Setup;
const checkRequest = (url: string) => {
  const target = new URL(url);
  if (target.protocol !== "data:" && (target.protocol !== "http:" || target.origin !== origin)) {
    const error = `The static site requested an external resource at ${target.origin}`;
    pageErrors.push(error);
    throw new Error(error);
  }
};

let standIn: ReturnType<typeof standInEngine>;

const browser = new Browser({
  settings: {
    enableJavaScriptEvaluation: true,
    enableCSSFileLoading: true,
    suppressInsecureJavaScriptEnvironmentWarning: true,
    navigation: {
      beforeContentCallback: (opened) => {
        Object.defineProperty(opened, "WebAssembly", {
          value: guardedWebAssembly({
            engines: setup.engines,
            standIn,
            onUse: ({ name }) => enginesInUse.add(name),
            onCall: (call) => calls.push(call),
            onForeign: (byteLength) => (foreignWasm = byteLength),
          }),
        });
      },
    },
    fetch: {
      virtualServers: [{ url: origin, directory: setup.output }],
      interceptor: {
        beforeAsyncRequest: async ({ request }) => checkRequest(request.url),
        beforeSyncRequest: ({ request }) => checkRequest(request.url),
      },
    },
  },
});

let page: BrowserPage | undefined;
let logs: unknown[] = [];
let calls: RawCall[] = [];
let pageErrors: string[] = [];
let enginesInUse = new Set<string>();
let foreignWasm: number | undefined;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const document = () => page!.mainFrame.document;
const window = () => page!.mainFrame.window;

const query = <T extends HTMLElement>({ testId }: FoundElement) => {
  const matches = [...document().querySelectorAll("[data-testid]")].filter((node) => node.getAttribute("data-testid") === testId);
  if (matches.length > 1) throw new Error(`Duplicate data-testid="${testId}"`);
  return (matches[0] ?? null) as unknown as T | null;
};

const find = <T extends HTMLElement>(known: FoundElement): T => {
  const found = query<T>(known);
  if (found === null) throw new Error(`Missing element with data-testid="${known.testId}"`);
  return found;
};

const element = (name: string): FoundElement => {
  const known = setup.elements[name];
  if (known === undefined) throw new Error(`The contract has no element named ${name}`);
  return known;
};

/** Sets the value the way a keystroke does, so frameworks that track inputs notice. */
const type = (input: HTMLInputElement, text: string) => {
  const { HTMLInputElement, HTMLTextAreaElement, Event } = window();
  const prototype = input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }) as never);
};

const read = (known: FoundElement): Snapshot[string] => {
  const node = find<HTMLInputElement>(known);
  if (known.kind === "text") return node.textContent ?? "";
  if (
    known.kind === "input" &&
    (node.tagName === "TEXTAREA" ||
      (node.tagName === "INPUT" && !["hidden", "submit", "button", "reset", "radio", "checkbox", "file", "image"].includes(node.type)))
  ) {
    return node.value;
  }
  if (
    known.kind === "button" &&
    (node.tagName === "BUTTON" || (node.tagName === "INPUT" && ["button", "submit", "reset", "image"].includes(node.type)))
  ) {
    return { enabled: !node.disabled && !node.closest("fieldset[disabled]") };
  }
  throw new Error(`Element "${known.testId}" is not a ${known.kind}`);
};

const readSnapshot = (): Snapshot => Object.fromEntries(Object.entries(setup.elements).map(([name, known]) => [name, read(known)]));

/** A `console.log` with one argument prints that value. With several, it prints the list of them. */
const collectConsole = () => {
  for (const { type: level, message } of page!.virtualConsolePrinter.read()) {
    if (String(level) === "log") logs.push(message.length === 1 ? message[0] : message);
    if (String(level) === "error") pageErrors.push(message.map(String).join(" "));
  }
};

const settle = async () => {
  let timer: Timer | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The page did not settle within ${settlesWithinMs} ms`)), settlesWithinMs);
  });
  await Promise.race([page!.waitUntilComplete(), deadline]).finally(() => clearTimeout(timer));
  await pause(0);
};

const untilEveryElementAppears = async () => {
  const deadline = performance.now() + appearsWithinMs;
  const missing = () => Object.values(setup.elements).find((known) => query(known) === null);
  while (missing() !== undefined && performance.now() < deadline) await pause(5);
  const absent = missing();
  if (absent !== undefined) throw new Error(`Missing element with data-testid="${absent.testId}" on ${setup.page}`);
};

const open = async (seed: number) => {
  await page?.close();
  pageErrors = [];
  enginesInUse = new Set();
  foreignWasm = undefined;
  standIn = standInEngine({ boundary: setup.boundary, seed });

  page = browser.newPage();
  const response = await page.goto(origin + setup.page);

  if (response === null || !response.ok) throw new Error(`The built site has no page at ${setup.page}`);
  await settle();
  await untilEveryElementAppears();
};

const perform = async (request: Request) => {
  if ("open" in request) return open(request.open.seed);
  const { action } = request;
  if (action.kind === "type") {
    const input = find<HTMLInputElement>(element(action.element));
    if (input.disabled || input.readOnly || input.closest("fieldset[disabled]")) return "skipped";
    type(input, action.text);
  }
  if (action.kind === "click") find(element(action.element)).click();
  await settle();
};

const withPageErrors = (problem: string) =>
  pageErrors.length === 0 ? problem : `${problem}\nThe page reported:\n${pageErrors.map((line) => `  ${line}`).join("\n")}`;

const answer = async (request: Request): Promise<Reply> => {
  logs = [];
  calls = [];
  try {
    const skipped = (await perform(request)) === "skipped";
    collectConsole();
    if (foreignWasm !== undefined) {
      throw new Error(
        `The page ran a WASM module of ${foreignWasm} bytes that Surety did not generate. Only the files in the generated folder may run, byte for byte.`,
      );
    }
    if (pageErrors.length) throw new Error("The page reported an error");
    return { snapshot: readSnapshot(), skipped, logs, calls, enginesInUse: [...enginesInUse] } satisfies Shown;
  } catch (error) {
    if (page !== undefined) collectConsole();
    return { error: withPageErrors(error instanceof Error ? error.message : String(error)) };
  }
};

process.on("message", async (request: Request) => process.send!(await answer(request)));
process.send!("ready");
