import fc from "fast-check";
import type { Boundary } from "../boundary";
import type { ScreenConfig, SiteConfig } from "../config";
import { Rejected } from "../run";
import { actionsFor, rejection, type AnyContract } from "./actions";
import { checkOutcome, checkValues, evaluate, namedRule } from "./expectations";
import type { Performed, ProvenEngine, RawCall, Shown } from "./messages";
import { startScreen } from "./process";
import type { Snapshot, Trigger } from "./protocol";
import { standInEngine, type StandInEngine } from "./stand-in";

const matches = (when: Trigger, action: Performed) =>
  "type" in when ? action.kind === "type" && action.element === when.type : action.kind === "click" && action.element === when.click;

const namedCalls = (calls: RawCall[], boundary: Boundary) =>
  calls.map(({ symbol, values, result }) => {
    const { params } = boundary.exports.find((known) => known.symbol === symbol)!;
    return { name: symbol, args: Object.fromEntries(params.map(({ name }, index) => [name, values[index]])), result };
  });

type Observation = {
  engine: StandInEngine;
  shown: Shown;
  change?: { action: Performed; before: Snapshot };
};

export const judgeScreen = (contract: AnyContract, boundary: Boundary) => {
  const { elements, onOpen } = contract;
  const always = Object.entries(contract.always ?? {});
  const intents = Object.entries(contract.intents ?? {});
  const exercised = new Map(intents.map(([name]) => [name, 0]));
  const enginesInUse = new Set<string>();

  const judge = ({ engine: { named: engine, recordInto }, shown, change }: Observation) => {
    shown.enginesInUse.forEach((name) => enginesInUse.add(name));
    const { snapshot: screen, logs } = shown;
    const calls = namedCalls(shown.calls, boundary);
    const state = { screen, engine, calls, logs };
    const compareScreen = (expected: unknown) => checkValues(expected, elements, screen);
    if (!change && onOpen !== undefined) namedRule("onOpen", () => evaluate(onOpen, state, compareScreen));
    for (const [name, rule] of always) {
      namedRule(`always "${name}"`, () => evaluate(rule, state, compareScreen));
    }

    if (!change) return;
    const { before, action } = change;
    for (const [name, intent] of intents) {
      if (!matches(intent.when, action)) continue;
      namedRule(`Intent "${name}"`, () => {
        if (intent.given) {
          const given = intent.given({ before, engine });
          if (typeof given !== "boolean") throw new Rejected("given must return a boolean");
          if (!given) return;
        }
        const required: RawCall[] = [];
        const result = { before, after: screen, engine: typeof intent.expect === "function" ? recordInto(required) : engine, calls, logs };
        const context = action.kind === "type" ? { ...result, value: action.text } : result;
        evaluate(intent.expect, context, (expected) => checkOutcome(expected, elements, state));
        if (required.length) checkOutcome({ calls: namedCalls(required, boundary) }, elements, state);
        exercised.set(name, exercised.get(name)! + 1);
      });
    }
  };

  const summary = (runs: number) => {
    const never = [...exercised].filter(([, count]) => count === 0).map(([name]) => name);
    if (never.length > 0) {
      throw new Rejected(
        `Never exercised in ${runs} sessions: ${never.map((name) => JSON.stringify(name)).join(", ")}. Check the trigger, given condition and input generators.`,
      );
    }
    return { enginesInUse: [...enginesInUse], leastExercised: exercised.size ? Math.min(...exercised.values()) : undefined };
  };
  return { judge, summary };
};

export const checkScreen = async ({
  screen,
  contract,
  site,
  engines,
  boundary,
  workDir,
}: {
  screen: ScreenConfig;
  contract: AnyContract;
  site: SiteConfig;
  engines: ProvenEngine[];
  boundary: Boundary;
  workDir: string;
}) => {
  const elements = Object.fromEntries(
    Object.entries(contract.elements).map(([name, { testId, kind }]) => [name, { testId: testId ?? name, kind }]),
  );
  const sequences = actionsFor(contract);
  const { judge, summary } = judgeScreen(contract, boundary);
  const running = await startScreen({ setup: { output: site.output, page: contract.page ?? "/", elements, engines, boundary }, workDir });
  const holds = fc.asyncProperty(fc.integer(), sequences, async (seed, actions) => {
    const engine = standInEngine({ boundary, seed });
    const opened = await running.ask({ open: { seed } });
    judge({ engine, shown: opened });
    let before = opened.snapshot;

    for (const action of actions) {
      const current = before[action.element];
      if (action.kind === "click" && (typeof current === "string" || !current.enabled)) continue;
      if (action.kind === "type") {
        if (typeof action.text !== "string") throw new Rejected("An input generator must produce strings");
        if (current === action.text) continue;
      }
      const shown = await running.ask({ action });
      if (!shown.skipped) judge({ engine, shown, change: { action, before } });
      before = shown.snapshot;
    }
  });

  const result = await fc.check(holds, { numRuns: screen.runs }).finally(running.stop);
  if (result.failed) throw rejection(result);
  return summary(screen.runs);
};
