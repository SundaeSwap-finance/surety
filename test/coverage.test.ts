import { expect, test } from "bun:test";
import { fraction } from "../src/coverage-report";
import type { AnyContract } from "../src/screen/actions";
import { checkScreen, judgeScreen } from "../src/screen/check";
import { collectCoverage } from "../src/screen/coverage";
import { button, input, text } from "../src/screen/protocol";
import { standInEngine } from "../src/screen/stand-in";

const empty = { exports: [], constants: [] };

test("coverage counts each observation once across overlapping rules and exposes unmatched actions", () => {
  const engine = standInEngine({ boundary: empty, seed: 42 });
  const contract: AnyContract = {
    elements: { message: input(), count: text(), save: button() },
    onOpen: { message: "", count: "0", save: { enabled: true } },
    always: { enabled: { save: { enabled: true } } },
    intents: {
      first: {
        when: { type: "message" },
        given: ({ before }) => before.message === "",
        expect: ({ before }) => ({ screen: { count: before.count, save: { enabled: true } }, calls: [] }),
      },
      quiet: {
        when: { type: "message" },
        given: ({ before }) => before.message === "",
        expect: { calls: [], logs: [] },
      },
    },
  };
  const coverage = collectCoverage(contract);
  const { judge } = judgeScreen(contract, empty, coverage.track("actual"));
  const view = (message: string) => ({
    snapshot: { message, count: "0", save: { enabled: true } },
    calls: [],
    logs: [],
    enginesInUse: [],
  });
  judge({ engine, shown: view("") });
  judge({ engine, shown: view("a"), change: { before: view("").snapshot, action: { kind: "type", element: "message", text: "a" } } });
  judge({ engine, shown: view("b"), change: { before: view("a").snapshot, action: { kind: "type", element: "message", text: "b" } } });
  judge({ engine, shown: view("b"), change: { before: view("b").snapshot, action: { kind: "click", element: "save" } } });

  const { metrics, longest, gaps } = coverage.report();
  expect(metrics.controls).toEqual({ covered: 1, total: 2 });
  expect(metrics.intents).toEqual({ covered: 2, total: 2 });
  expect(metrics.actions).toEqual({ covered: 1, total: 3 });
  expect(metrics.values).toEqual({ covered: 7, total: 12 });
  expect(metrics.calls).toEqual({ covered: 1, total: 3 });
  expect(metrics.logs).toEqual({ covered: 1, total: 3 });
  expect(longest).toBe(3);
  expect(gaps.some((gap) => gap.includes("message") && gap.includes("1/2"))).toBe(true);
});

test("an inferred call is an exact comparison even in a predicate, and intent reach requires both modes", () => {
  const boundary = { exports: [{ symbol: "next", params: [{ name: "n", type: "UInt64" }], result: "UInt64" }], constants: [] };
  const engine = standInEngine({ boundary, seed: 42 });
  const result = engine.named.next({ n: 1n });
  const contract: AnyContract = {
    elements: { save: button() },
    intents: {
      update: {
        when: { click: "save" },
        expect: ({ engine, after }) => engine.next({ n: 1n }) === result && typeof after.save !== "string" && after.save.enabled,
      },
    },
  };
  const coverage = collectCoverage(contract);
  const live = judgeScreen(contract, boundary, coverage.track("actual"));
  const simulated = judgeScreen(contract, boundary, coverage.track("substitute"));
  const snapshot = { save: { enabled: true } };
  const observation = {
    engine,
    shown: { snapshot, calls: [{ symbol: "next", values: [1n], result }], logs: [], enginesInUse: [] },
    change: { action: { kind: "click" as const, element: "save" }, before: snapshot },
  };
  live.judge(observation);
  const first = coverage.report();
  expect(first.metrics.intents).toEqual({ covered: 0, total: 1 });
  expect(first.metrics.values).toEqual({ covered: 0, total: 1 });
  expect(first.metrics.calls).toEqual({ covered: 1, total: 1 });
  expect(first.predicates).toHaveLength(1);
  expect(first.predicates[0][0]).toContain("update");
  expect(first.predicates[0][1]).toBe(1);
  simulated.judge(observation);
  expect(coverage.report().metrics.intents).toEqual({ covered: 1, total: 1 });
});

test("only performed actions count and undeclared controls are visible even without an action", async () => {
  const contract: AnyContract = {
    elements: { save: button({ testId: "submit" }), message: input() },
    onOpen: { save: { enabled: false } },
  };
  const coverage = collectCoverage(contract);
  const html =
    '<button data-testid="submit" disabled></button><input data-testid="message" readonly>' +
    '<button id="forgotten"></button><output data-testid="status"></output><input type="hidden">';
  await checkScreen({
    screen: { contract: "form.ts", name: "form", runs: 10 },
    contract,
    coverage,
    files: new Map([["index.html", Buffer.from(html)]]),
    engines: [],
    boundary: empty,
  });
  const { metrics, gaps, sessions, longest } = coverage.report();
  expect(sessions).toBe(10);
  expect(metrics.native).toEqual({ covered: 20, total: 30 });
  expect(metrics.actions).toEqual({ covered: 0, total: 0 });
  expect(metrics.values).toEqual({ covered: 10, total: 20 });
  expect(longest).toBe(0);
  expect(gaps.some((gap) => gap.includes("forgotten"))).toBe(true);
  expect(gaps.some((gap) => gap.includes("status"))).toBe(true);
});

test("percentages never round a missing comparison up to full coverage", () => {
  expect(fraction({ covered: 9999, total: 10000 })).not.toContain("100%");
  expect(fraction({ covered: 0, total: 0 })).not.toContain("%");
});
