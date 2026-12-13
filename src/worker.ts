import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import bundle from "../build/worker.js" with { type: "file" };
import type { Boundary } from "./boundary";
import type { ScreenConfig } from "./config";
import type { declaredControls, ScreenReport } from "./screen/coverage";
import type { ProvenEngine } from "./screen/messages";
import { ownBun, Rejected, runOrReject } from "./run";

export type Job =
  | { kind: "match"; samples: number; seed: string; boundary: Boundary; wasm: string; output: string }
  | { kind: "contract"; screen: ScreenConfig; coverage?: boolean }
  | { kind: "screen"; screen: ScreenConfig; boundary: Boundary; engines: ProvenEngine[]; files: [string, string][]; coverage?: boolean };

type Results = {
  match: { compared: number };
  contract: { page: string; rules: number; declared?: ReturnType<typeof declaredControls> };
  screen:
    | { runs: number; page: string; enginesInUse: string[]; leastExercised?: number; coverage?: ScreenReport }
    | { failure: string; coverage: ScreenReport };
};

export const runWorker = async <T extends Job>(workDir: string, job: T, read: string[] = []): Promise<Results[T["kind"]]> => {
  const cwd = join(workDir, "worker");
  await mkdir(cwd, { recursive: true });
  const script = join(cwd, "worker.js");
  await Bun.write(script, Bun.file(bundle));
  await Bun.write(join(cwd, "job.json"), JSON.stringify(job));
  const stdout = await runOrReject({
    command: [...ownBun, script],
    cwd,
    read,
    bun: true,
    timeout: job.kind === "screen" ? 120_000 : 30_000,
    failure: `Isolated ${job.kind} check failed`,
  });
  let message;
  try {
    message = JSON.parse(stdout);
  } catch {
    throw new Rejected("Invalid worker response");
  }
  if (message?.kind !== job.kind || !message.result) throw new Rejected("Incomplete worker result");
  return message.result;
};
