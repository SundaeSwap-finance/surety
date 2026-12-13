import type { Snapshot } from "./protocol";

export const maxActions = 12;

/** One proven module: the file a page may run, and the names it exports. */
export type ProvenEngine = { name: string; digest: string; symbols: string[] };

/** The observer uses these locators independently of the page scripts. */
export type FoundElement = { testId: string; kind: "input" | "text" | "button" };

/** An action as the page's process performs it. */
export type Performed = { kind: "type"; element: string; text: string } | { kind: "click"; element: string };

/** A call into the engine as it crosses the WASM boundary: arguments in order. */
export type RawCall = { symbol: string; values: bigint[]; result: bigint };

export type Setup = {
  files: Map<string, Buffer>;
  page: string;
  elements: Record<string, FoundElement>;
  engines: ProvenEngine[];
};
/** `logs` and `calls` hold what happened since the previous answer. */
export type Shown = { skipped?: boolean; snapshot: Snapshot; logs: unknown[]; calls: RawCall[]; enginesInUse: string[] };
