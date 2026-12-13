import type { Element } from "happy-dom";
import type { AnyContract } from "./actions";
import type { Performed } from "./messages";

export type Comparisons = {
  values: Set<string>;
  calls: boolean;
  logs: boolean;
  predicates: string[];
  matched: boolean;
};

type Mode = "actual" | "substitute";
type Ratio = { covered: number; total: number };

const phase = () => ({ states: 0, matched: 0, calls: 0, logs: 0, values: new Map<string, number>() });
const ratio = (covered = 0, total = 0) => ({ covered, total });
const count = (n: number) => n.toLocaleString("en-US");
const quote = (name: string) => JSON.stringify(name);
const actionName = (kind: string, name: string) => `${kind === "button" ? "click" : "type"} ${quote(name)}`;

export const declaredControls = (contract: AnyContract) => {
  const targets = new Set(Object.values(contract.intents ?? {}).map(({ when }) => ("click" in when ? when.click : when.type)));
  const controls = Object.entries(contract.elements).filter(([, element]) => element.kind !== "text");
  const missing = controls.filter(([name]) => !targets.has(name)).map(([name, { kind }]) => actionName(kind, name));
  return { controls: ratio(controls.length - missing.length, controls.length), missing };
};

/** Keep counts, never sampled inputs, snapshots or the values returned by a rule. */
export const collectCoverage = (contract: AnyContract) => {
  const elements = Object.entries(contract.elements);
  const ids = new Map(elements.map(([name, element]) => [element.testId ?? name, element.kind]));
  const { controls, missing } = declaredControls(contract);
  const intents = Object.keys(contract.intents ?? {});
  const modes = new Map<Mode, ReadonlyMap<string, number>>();
  const opened = phase();
  const native = ratio();
  const actions = new Map(elements.filter(([, { kind }]) => kind !== "text").map(([name]) => [name, phase()]));
  const outside = new Set<string>();
  let depth = 0;
  let longest = 0;
  const predicates = new Map<string, number>();

  const inspect = (node: Element) => {
    const id = node.getAttribute("data-testid");
    const tag = node.localName;
    const control =
      tag === "button" ||
      tag === "textarea" ||
      tag === "select" ||
      (tag === "input" && node.getAttribute("type")?.toLowerCase() !== "hidden") ||
      (tag === "a" && node.hasAttribute("href"));
    const kind = id === null ? undefined : ids.get(id);
    if (control) {
      native.total++;
      if (kind === "input" || kind === "button") {
        native.covered++;
        return;
      }
    } else if (kind !== undefined || id === null) return;
    if (outside.size > 20) return;
    const marker = ["data-testid", "id", "aria-label", "name"].find((key) => node.hasAttribute(key));
    const locator = marker ? `${marker}=${quote(node.getAttribute(marker)!.slice(0, 100))}` : "without data-testid";
    outside.add(`${tag.slice(0, 40)} ${locator}`);
  };

  const record = (checked: Comparisons, action?: Performed) => {
    const current = action ? actions.get(action.element)! : opened;
    depth = action ? depth + 1 : 0;
    longest = Math.max(longest, depth);
    current.states++;
    current.matched += Number(checked.matched);
    current.calls += Number(checked.calls);
    current.logs += Number(checked.logs);
    for (const name of checked.values) current.values.set(name, (current.values.get(name) ?? 0) + 1);
    for (const rule of checked.predicates) predicates.set(rule, (predicates.get(rule) ?? 0) + 1);
  };

  const track = (mode: Mode) => ({
    watch: (exercised: ReadonlyMap<string, number>) => modes.set(mode, exercised),
    observe: (action?: Performed) => {
      const compared: Comparisons = { values: new Set(), calls: false, logs: false, predicates: [], matched: false };
      return { compared, finish: () => record(compared, action) };
    },
  });

  const report = () => {
    const gaps: string[] = missing.map((name) => `${name} has no declared intent`);
    for (const node of [...outside].slice(0, 20)) gaps.push(`Outside this contract · ${node}`);
    if (outside.size > 20) gaps.push("More elements outside this contract omitted");
    let reached = 0;
    for (const name of intents) {
      const missed = [...modes].filter(([, exercised]) => !exercised.get(name)).map(([mode]) => mode);
      if (missed.length) gaps.push(`Intent ${quote(name)} never exercised with ${missed.join(" or ")} answers`);
      else if (modes.size) reached++;
    }
    const metrics = {
      native,
      controls,
      intents: ratio(reached, intents.length),
      actions: ratio(),
      values: ratio(),
      calls: ratio(),
      logs: ratio(),
    };
    const summarize = (label: string, current: ReturnType<typeof phase>) => {
      const { states, matched, calls, logs } = current;
      const unchecked: string[] = [];
      const add = (metric: Ratio, checked: number, name: string) => {
        metric.covered += checked;
        metric.total += states;
        if (checked < states) unchecked.push(checked ? `${name} (${count(states - checked)}/${count(states)})` : name);
      };
      for (const [name] of elements) add(metrics.values, current.values.get(name) ?? 0, quote(name));
      if (current !== opened) {
        metrics.actions.covered += matched;
        metrics.actions.total += states;
        if (matched < states && !missing.includes(label)) {
          gaps.push(`${label} · no given condition matched on ${count(states - matched)}/${count(states)} actions`);
        }
        add(metrics.calls, calls, "calls");
        add(metrics.logs, logs, "logs");
      }
      if (unchecked.length) gaps.push(`${label} · missing exact comparisons for ${unchecked.join(", ")}`);
    };
    summarize("On open", opened);
    for (const [name, current] of actions) {
      const label = actionName(contract.elements[name].kind, name);
      if (current.states) summarize(label, current);
      else if (opened.states) gaps.push(`${label} never performed`);
    }
    return { metrics, gaps, longest, predicates: [...predicates], sessions: opened.states, modes: [...modes.keys()] };
  };
  return { track, inspect, report };
};

export type Coverage = ReturnType<typeof collectCoverage>;
export type ScreenReport = ReturnType<Coverage["report"]>;
