import type { ScreenConfig } from "../config";
import { Rejected } from "../run";
import { loadContract, type AnyContract } from "./actions";
import { checkOutcome, checkValues, isRecord, namedRule } from "./expectations";
import type { Elements, Trigger } from "./protocol";

const keysOnly = (value: unknown, keys: string[], label: string) => {
  if (!isRecord(value)) throw new Rejected(`${label} must be an object`);
  const extra = Object.keys(value).find((key) => !keys.includes(key));
  if (extra !== undefined) throw new Rejected(`Unknown ${label} property "${extra}"`);
};

const checkElements = (elements: Elements) => {
  if (!isRecord(elements) || !Object.keys(elements).length) throw new Rejected("The contract declares no elements");
  const ids = new Set<string>();
  for (const [name, element] of Object.entries(elements)) {
    if (!element || !["input", "text", "button"].includes(element.kind)) {
      throw new Rejected(`Declare "${name}" with input(), text() or button()`);
    }
    keysOnly(element, element.kind === "input" ? ["kind", "testId", "generate"] : ["kind", "testId"], name);
    if (element.kind === "input" && element.generate !== undefined && typeof element.generate !== "function") {
      throw new Rejected(`Input "${name}" needs a function for generate`);
    }
    const id = element.testId ?? name;
    if (!id || typeof id !== "string" || ids.has(id)) throw new Rejected(`Invalid or duplicate test ID for ${name}`);
    ids.add(id);
  }
};

const checkTrigger = (when: Trigger, elements: Elements) => {
  keysOnly(when, ["type", "click"], "when");
  if (Object.keys(when).length !== 1) throw new Rejected("Specify one click or type action");
  const name = "type" in when ? when.type : when.click;
  const kind = "type" in when ? "input" : "button";
  if (typeof name !== "string" || !Object.hasOwn(elements, name) || elements[name].kind !== kind) {
    throw new Rejected(`Declare "${name}" as a ${kind} in elements`);
  }
};

export const checkContract = async ({ screen }: { screen: ScreenConfig }): Promise<AnyContract> => {
  const contract = await loadContract(screen.contract);
  keysOnly(contract, ["page", "elements", "onOpen", "always", "intents"], "screen");
  const { elements, intents = {}, always = {}, page, onOpen } = contract;
  if (page !== undefined && (typeof page !== "string" || !/^\/(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.html)?$/.test(page))) {
    throw new Rejected("Use / or a local HTML page such as /status.html");
  }
  checkElements(elements);
  if (!isRecord(always) || !isRecord(intents)) throw new Rejected("always and intents must contain named rules");
  if (onOpen === undefined && !Object.keys(always).length && !Object.keys(intents).length) {
    throw new Rejected("Declare at least one onOpen, always or intent rule");
  }

  if (onOpen !== undefined && typeof onOpen !== "function") namedRule("onOpen", () => checkValues(onOpen, elements));
  for (const [name, rule] of Object.entries(always)) {
    if (typeof rule !== "function") namedRule(`always "${name}"`, () => checkValues(rule, elements));
  }
  for (const [name, intent] of Object.entries(intents)) {
    namedRule(`Intent "${name}"`, () => {
      keysOnly(intent, ["when", "given", "expect"], "intent");
      checkTrigger(intent.when, elements);
      if (intent.given !== undefined && typeof intent.given !== "function") throw new Rejected("given must be a function");
      if (typeof intent.expect !== "function") checkOutcome(intent.expect, elements);
    });
  }
  return contract;
};
