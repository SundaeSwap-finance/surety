import { afterEach, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { Rejected } from "../src/run";
import { checkContract } from "../src/screen/consistency";
import { standInEngine } from "../src/screen/stand-in";
import { bundleScreen, cleanProjects, temporaryProject } from "./project";

beforeAll(bundleScreen);
afterEach(cleanProjects);

const button = '<button data-testid="save">Save</button>';
const inspect = async ({ html = button, rules = "onOpen: { save: { enabled: true } }", runs = 1, css = "" } = {}) => {
  const { checkScreen } = await import("../src/screen/check");
  const root = await temporaryProject();
  const screen = { name: "form", contract: join(root, "form.ts"), runs };
  const site = { folder: root, build: "true", output: join(root, "dist") };
  if (css) await Bun.write(join(site.output, "page.css"), css);
  await Bun.write(join(site.output, "index.html"), `<!doctype html><body>${html}</body>`);
  await Bun.write(screen.contract, `export const contract = { elements: { save: { kind: "button" } }, ${rules} };`);
  const contract = await checkContract({ screen });
  return checkScreen({ screen, contract, site, engines: [], boundary: { exports: [], constants: [] }, workDir: root });
};

const onClick = (expectation: string) => `intents: { save: { when: { click: "save" }, expect: ${expectation} } }`;

test("screens load linked stylesheets from the build and reject missing stylesheets", async () => {
  const html = `<link rel="stylesheet" href="page.css">${button}`;
  await inspect({ html, css: "button { color: green }" });
  await expect(inspect({ html })).rejects.toBeInstanceOf(Rejected);
});

test("a real click exercises its intent, a disabled button does not", async () => {
  const options = { rules: onClick("({ before, after }) => before.save.enabled && after.save.enabled"), runs: 20 };
  expect((await inspect(options)).leastExercised).toBeGreaterThan(0);
  await expect(inspect({ ...options, html: '<button data-testid="save" disabled></button>' })).rejects.toThrow(/save/);
});

test("onOpen runs once and always checks both opening and subsequent states", async () => {
  const html = button + '<script>document.querySelector("button").onclick = e => e.target.disabled = true</script>';
  const rules = "onOpen: { save: { enabled: true } }, " + onClick("{ screen: { save: { enabled: false } } }");
  expect((await inspect({ html, rules, runs: 20 })).leastExercised).toBeGreaterThan(0);
  const always = "always: { available: { save: { enabled: true } } }";
  await expect(inspect({ html, rules: always, runs: 20 })).rejects.toThrow(/available.*screen.save.*true.*false/);
  await expect(inspect({ rules: "always: { initial: ({ screen }) => !screen.save.enabled }" })).rejects.toThrow(/initial/);
});

test("omitted fields are unconstrained and declared logs must match in full and in order", async () => {
  const html = button + '<script>document.querySelector("button").onclick = () => { console.log("a"); console.log("b") }</script>';
  const checkLogs = (expectation: string) => inspect({ html, rules: onClick(expectation), runs: 15 });
  await checkLogs('{ logs: ["a", "b"] }');
  await checkLogs("{ calls: [] }");
  for (const logs of ['["b", "a"]', '["a"]', "[]"]) {
    await expect(checkLogs(`{ logs: ${logs} }`)).rejects.toThrow(/save.*logs/);
  }
});

test.each([
  "",
  "onOpen: {}",
  "onOpen: { save: true }",
  "onOpen: { missing: 'test' }",
  "always: { enabled: async () => false }",
  "intents: { save: { when: { click: 'save' }, given: () => 'false', expect: { logs: [] } } }",
  "intents: { save: { when: { click: 'save', type: 'save' }, expect: { logs: [] } } }",
  "intents: { save: { when: { type: 'save' }, expect: { logs: [] } } }",
  onClick("{}"),
  onClick("{ printed: [] }"),
  onClick("async () => false"),
  onClick("() => ({ screen: { missing: 'value' } })"),
])("rejects invalid screen rules %s", async (rules) => {
  await expect(inspect({ rules, runs: 15 })).rejects.toBeInstanceOf(Rejected);
});

test.each([
  button + button,
  '<div data-testid="save"></div>',
  button + '<script>throw new Error("broken")</script>',
  button + "<script>setTimeout(() => {}, 2000)</script>",
])(
  "rejects a broken or unsettled page with %s",
  async (html) => {
    await expect(inspect({ html })).rejects.toBeInstanceOf(Rejected);
  },
  15_000,
);

test("the simulated engine respects the unsigned 64-bit argument range", () => {
  const signature = { symbol: "f", params: [{ name: "n", type: "UInt64" }], result: "UInt64" };
  const { named, positional } = standInEngine({ boundary: { exports: [signature], constants: [] }, seed: 42 });
  expect(named.f({ n: (1n << 64n) - 1n })).toBe(positional.f((1n << 64n) - 1n));
  expect(() => named.f({ n: 1n << 64n })).toThrow(RangeError);
  expect(() => positional.f(-1n)).toThrow(RangeError);
  expect(() => positional.f()).toThrow(TypeError);
});

test("expect requires the exact engine calls even when the displayed value is correct", async () => {
  const { judgeScreen } = await import("../src/screen/check");
  const boundary = {
    exports: ["increase", "decrease"].map((symbol) => ({ symbol, params: [{ name: "count", type: "UInt64" }], result: "UInt64" })),
    constants: [],
  };
  const engine = standInEngine({ boundary, seed: 47 });
  const call = (symbol: string, count: bigint) => ({ symbol, values: [count], result: engine.positional[symbol](count) });
  const first = call("increase", 2n);
  const second = call("decrease", first.result);
  const { judge } = judgeScreen(
    {
      elements: { save: { kind: "button" }, count: { kind: "text" } },
      intents: {
        update: {
          when: { click: "save" },
          expect: ({ engine }) => {
            const count = engine.increase({ count: 2n });
            return { screen: { count: String(engine.decrease({ count })) } };
          },
        },
      },
    },
    boundary,
  );
  const check = (calls: (typeof first)[]) =>
    judge({
      engine,
      shown: { snapshot: { count: String(second.result) }, logs: [], calls, enginesInUse: [] },
      change: { action: { kind: "click", element: "save" }, before: { count: "2" } },
    });

  check([first, second]);
  for (const calls of [
    [],
    [first],
    [first, second, second],
    [second, first],
    [call("decrease", 2n), second],
    [call("increase", 3n), second],
  ]) {
    expect(() => check(calls)).toThrow(Rejected);
  }
});

test("inferred calls belong to one expect, including predicates, and coexist with explicit calls", async () => {
  const { judgeScreen } = await import("../src/screen/check");
  const boundary = { exports: [{ symbol: "next", params: [{ name: "n", type: "UInt64" }], result: "UInt64" }], constants: [] };
  const engine = standInEngine({ boundary, seed: 42 });
  const result = engine.named.next({ n: 1n });
  const { judge } = judgeScreen(
    {
      elements: { save: { kind: "button" } },
      always: { ready: ({ engine }) => engine.next({ n: 0n }) >= 0n },
      intents: {
        predicate: {
          when: { click: "save" },
          given: ({ engine }) => engine.next({ n: 5n }) >= 0n,
          expect: ({ engine }) => engine.next({ n: 1n }) === result,
        },
        explicit: {
          when: { click: "save" },
          expect: ({ engine }) => ({ calls: [{ name: "next", args: { n: 1n }, result: engine.next({ n: 1n }) }] }),
        },
        unrelated: { when: { click: "save" }, expect: { logs: [] } },
      },
    },
    boundary,
  );
  const snapshot = { save: { enabled: true } };
  const change = { action: { kind: "click" as const, element: "save" }, before: snapshot };
  const shown = { snapshot, calls: [{ symbol: "next", values: [1n], result }], logs: [], enginesInUse: [] };
  judge({ engine, shown, change });
  judge({ engine, shown, change });
  expect(() => judge({ engine, shown: { ...shown, calls: [] }, change })).toThrow(/predicate/);
});
