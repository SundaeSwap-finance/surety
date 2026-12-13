import { randomBytes, randomInt } from "node:crypto";
import fc from "fast-check";
import type { Boundary } from "../boundary";
import type { ScreenConfig } from "../config";
import { Rejected } from "../run";
import { actionsFor, rejection, type AnyContract } from "./actions";
import type { Coverage } from "./coverage";
import { checkOutcome, checkValues, evaluate, namedRule } from "./expectations";
import type { Performed, ProvenEngine, RawCall, Setup, Shown } from "./messages";
import { openPage } from "./page";
import type { Snapshot, Trigger } from "./protocol";
import { bindEngine, standInEngine, type StandInEngine } from "./stand-in";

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

export const judgeScreen = (contract: AnyContract, boundary: Boundary, tracker?: ReturnType<Coverage["track"]>) => {
  const { elements, onOpen } = contract;
  const always = Object.entries(contract.always ?? {});
  const intents = Object.entries(contract.intents ?? {});
  const exercised = new Map(intents.map(([name]) => [name, 0]));
  tracker?.watch(exercised);
  const enginesInUse = new Set<string>();

  const judge = ({ engine: { named: engine, recordInto }, shown, change }: Observation) => {
    shown.enginesInUse.forEach((name) => enginesInUse.add(name));
    const { snapshot: screen, logs } = shown;
    const calls = namedCalls(shown.calls, boundary);
    const state = { screen, engine, calls, logs };
    const observation = tracker?.observe(change?.action);
    const compared = observation?.compared;
    const observed = { screen, calls, logs, compared };
    const check = (expected: unknown) => checkValues(expected, elements, observed);
    const screenRule = (label: string, rule: NonNullable<AnyContract["onOpen"]>) =>
      namedRule(label, () => evaluate({ label, rule, context: state, check, compared }));
    if (!change && onOpen !== undefined) screenRule("onOpen", onOpen);
    for (const [name, rule] of always) screenRule(`always "${name}"`, rule);

    if (!change) return observation?.finish();
    const { before, action } = change;
    for (const [name, intent] of intents) {
      if (!matches(intent.when, action)) continue;
      const label = `Intent "${name}"`;
      namedRule(label, () => {
        if (intent.given) {
          const given = intent.given({ before, engine });
          if (typeof given !== "boolean") throw new Rejected("given must return a boolean");
          if (!given) return;
        }
        const required: RawCall[] = [];
        const result = { before, after: screen, engine: typeof intent.expect === "function" ? recordInto(required) : engine, calls, logs };
        const context = action.kind === "type" ? { ...result, value: action.text } : result;
        evaluate({ label, rule: intent.expect, context, check: (expected) => checkOutcome(expected, elements, observed), compared });
        if (required.length) checkOutcome({ calls: namedCalls(required, boundary) }, elements, observed);
        if (compared) compared.matched = true;
        exercised.set(name, exercised.get(name)! + 1);
      });
    }
    observation?.finish();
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

const deliveredEngine = (setup: Setup, boundary: Boundary) => {
  const functions = new Map<string, (...args: bigint[]) => bigint>();
  const allowed: ProvenEngine[] = [];
  for (const bytes of setup.files.values()) {
    if (bytes.subarray(0, 4).toString() !== "\0asm") continue;
    const hash = Bun.SHA256.hash(bytes, "hex");
    const module = setup.engines.find(({ digest }) => digest === hash);
    if (!module) throw new Rejected("Unapproved engine in the site");
    const instance = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes)));
    for (const symbol of module.symbols) {
      const fn = instance.exports[symbol];
      if (typeof fn !== "function") throw new Rejected(`Missing WASM export ${symbol}`);
      functions.set(symbol, fn as (...args: bigint[]) => bigint);
    }
    allowed.push(module);
  }
  setup.engines = allowed;
  return bindEngine(boundary, (symbol, args) => {
    const fn = functions.get(symbol);
    if (!fn) throw new Rejected(`The built site did not include the proven WASM for ${symbol}`);
    return BigInt.asUintN(64, fn(...args));
  });
};

const session = async ({
  setup,
  engine,
  actions,
  judge,
  inspect,
}: {
  setup: Setup;
  engine: StandInEngine;
  actions: Performed[];
  judge: ReturnType<typeof judgeScreen>["judge"];
  inspect?: Coverage["inspect"];
}) => {
  const page = await openPage(setup, engine, inspect);
  try {
    judge({ engine, shown: page.opened });
    let before = page.opened.snapshot;
    for (const action of actions) {
      const current = before[action.element];
      if (action.kind === "click" && (typeof current === "string" || !current.enabled)) continue;
      if (action.kind === "type") {
        if (typeof action.text !== "string") throw new Rejected("An input generator must produce strings");
        if (current === action.text) continue;
      }
      const shown = page.act(action);
      if (!shown.skipped) judge({ engine, shown, change: { action, before } });
      before = shown.snapshot;
    }
  } finally {
    page.dispose();
  }
};

export const checkScreen = async ({
  screen,
  contract,
  files,
  engines,
  boundary,
  coverage,
}: {
  screen: ScreenConfig;
  contract: AnyContract;
  files: Map<string, Buffer>;
  engines: ProvenEngine[];
  boundary: Boundary;
  coverage?: Coverage;
}) => {
  const elements = Object.fromEntries(
    Object.entries(contract.elements).map(([name, { testId, kind }]) => [name, { testId: testId ?? name, kind }]),
  );
  const setup = { files, page: contract.page ?? "/", elements, engines };
  const real = deliveredEngine(setup, boundary);
  const live = judgeScreen(contract, boundary, coverage?.track("actual"));
  const simulated = setup.engines.length ? judgeScreen(contract, boundary, coverage?.track("substitute")) : undefined;
  const holds = fc.asyncProperty(actionsFor(contract), async (actions) => {
    await session({ setup, engine: real, actions, judge: live.judge, inspect: coverage?.inspect });
    if (simulated) {
      const engine = standInEngine({ boundary, seed: randomBytes(32).toString("hex") });
      await session({ setup, engine, actions, judge: simulated.judge, inspect: coverage?.inspect });
    }
  });
  const result = await fc.check(holds, { numRuns: screen.runs, seed: randomInt(2 ** 31), endOnFailure: true });
  if (result.failed) throw rejection(result);
  if (result.interrupted || result.numRuns !== screen.runs) throw new Rejected("Interrupted screen run");
  const actual = live.summary(screen.runs);
  if (!simulated) return actual;
  const sampled = simulated.summary(screen.runs);
  return {
    enginesInUse: [...new Set([...actual.enginesInUse, ...sampled.enginesInUse])],
    leastExercised: actual.leastExercised === undefined ? undefined : Math.min(actual.leastExercised, sampled.leastExercised!),
  };
};
