import type { Boundary } from "../boundary";
import type { Snapshot } from "./protocol";

/** One proven module: the file a page may run, and the names it exports. */
export type ProvenEngine = { name: string; digest: string; symbols: string[] };

/** What the page's process needs to find and read an element. */
export type FoundElement = { testId: string; kind: "input" | "text" | "button" };

/** An action as the page's process performs it. */
export type Performed = { kind: "type"; element: string; text: string } | { kind: "click"; element: string };

/** A call into the engine as it crosses the WASM boundary: arguments in order. */
export type RawCall = { symbol: string; values: bigint[]; result: bigint };

export type Setup = {
  output: string;
  page: string;
  elements: Record<string, FoundElement>;
  engines: ProvenEngine[];
  boundary: Boundary;
};
export type Request = { open: { seed: number } } | { action: Performed };
/** `logs` and `calls` hold what happened since the previous answer. */
export type Shown = { skipped?: boolean; snapshot: Snapshot; logs: unknown[]; calls: RawCall[]; enginesInUse: string[] };
export type Reply = Shown | { error: string };
