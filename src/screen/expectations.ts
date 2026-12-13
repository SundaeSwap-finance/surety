import { isDeepStrictEqual } from "node:util";
import fc from "fast-check";
import { Rejected } from "../run";
import type { Comparisons } from "./coverage";
import type { Elements, Snapshot } from "./protocol";

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

const compare = (path: string, expected: unknown, actual: unknown) => {
  if (!isDeepStrictEqual(expected, actual)) {
    throw new Rejected(`${path} expected ${fc.stringify(expected)}, received ${fc.stringify(actual)}`);
  }
};

type View = { screen: Snapshot; compared?: Comparisons };

/** Check literal rules before the build. Apply the same checks to computed expectations during each session. */
export const checkValues = (expected: unknown, elements: Elements, actual?: View) => {
  if (!isRecord(expected) || !Object.keys(expected).length) throw new Rejected("Specify at least one screen element");
  for (const [name, value] of Object.entries(expected)) {
    if (!Object.hasOwn(elements, name)) throw new Rejected(`Unknown element "${name}"`);
    if (elements[name].kind === "button") {
      if (!isRecord(value) || Object.keys(value).length !== 1 || typeof value.enabled !== "boolean") {
        throw new Rejected(`Button "${name}" expects { enabled: boolean }`);
      }
    } else if (typeof value !== "string") {
      throw new Rejected(`Element "${name}" expects a string`);
    }
    if (actual) {
      compare(`screen.${name}`, value, actual.screen[name]);
      actual.compared?.values.add(name);
    }
  }
};

type Observed = View & { calls: readonly unknown[]; logs: readonly unknown[] };

export const checkOutcome = (expected: unknown, elements: Elements, actual?: Observed) => {
  if (!isRecord(expected) || !Object.keys(expected).length) throw new Rejected("Specify screen, calls or logs in expect");
  for (const [key, value] of Object.entries(expected)) {
    if (key === "screen") {
      checkValues(value, elements, actual);
      continue;
    }
    if (key !== "calls" && key !== "logs") throw new Rejected(`Unknown expectation "${key}"`);
    if (!Array.isArray(value)) throw new Rejected(`${key} must be an array`);
    if (actual) {
      compare(key, value, actual[key]);
      if (actual.compared) actual.compared[key] = true;
    }
  }
};

export const evaluate = <Context>({
  label,
  rule,
  context,
  check,
  compared,
}: {
  label: string;
  rule: Record<string, unknown> | ((context: Context) => unknown);
  context: Context;
  check: (expected: unknown) => void;
  compared?: Comparisons;
}) => {
  if (typeof rule !== "function") return check(rule);
  const result = rule(context);
  if (result === false) throw new Rejected("Predicate returned false");
  if (result !== true) return check(result);
  compared?.predicates.push(label);
};

export const namedRule = (name: string, run: () => void) => {
  try {
    run();
  } catch (error) {
    throw new Rejected(`${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
};
