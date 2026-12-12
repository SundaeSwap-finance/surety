import { isDeepStrictEqual } from "node:util";
import fc from "fast-check";
import { Rejected } from "../run";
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

/** Check literal rules before the build. Apply the same checks to computed expectations during each session. */
export const checkValues = (expected: unknown, elements: Elements, actual?: Snapshot) => {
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
    if (actual) compare(`screen.${name}`, value, actual[name]);
  }
};

type Observed = { screen: Snapshot; calls: readonly unknown[]; logs: readonly unknown[] };

export const checkOutcome = (expected: unknown, elements: Elements, actual?: Observed) => {
  if (!isRecord(expected) || !Object.keys(expected).length) throw new Rejected("Specify screen, calls or logs in expect");
  for (const [key, value] of Object.entries(expected)) {
    if (key === "screen") {
      checkValues(value, elements, actual?.screen);
      continue;
    }
    if (key !== "calls" && key !== "logs") throw new Rejected(`Unknown expectation "${key}"`);
    if (!Array.isArray(value)) throw new Rejected(`${key} must be an array`);
    if (actual) compare(key, value, actual[key]);
  }
};

export const evaluate = <Context>(
  rule: Record<string, unknown> | ((context: Context) => unknown),
  context: Context,
  check: (expected: unknown) => void,
) => {
  if (typeof rule !== "function") return check(rule);
  const result = rule(context);
  if (result === false) throw new Rejected("Predicate returned false");
  if (result !== true) check(result);
};

export const namedRule = (name: string, run: () => void) => {
  try {
    run();
  } catch (error) {
    throw new Rejected(`${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
};
