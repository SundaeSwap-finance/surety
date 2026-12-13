import { isolate, type Task } from "./sandbox";

export type Finished = { ok: boolean; stdout: string; stderr: string };
export class Rejected extends Error {}

const maxOutput = 16 * 1024 * 1024;

export const run = async (task: Task): Promise<Finished> => {
  const { command, cwd, env } = isolate(task);
  const child = Bun.spawn(command, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const timeout = task.timeout ?? 60_000;
  let remaining = maxOutput;
  const read = async (stream: ReadableStream<Uint8Array>) => {
    const chunks: Uint8Array[] = [];
    const reader = stream.getReader();
    for (;;) {
      const { done, value: bytes } = await reader.read();
      if (done) break;
      remaining -= bytes.byteLength;
      if (remaining < 0) throw new Rejected("Excessive subprocess output");
      chunks.push(bytes);
    }
    return Buffer.concat(chunks).toString();
  };
  let timer: Timer | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Rejected(`Check timed out after ${timeout / 1000} seconds`)), timeout);
  });
  try {
    const [stdout, stderr, code] = await Promise.race([Promise.all([read(child.stdout), read(child.stderr), child.exited]), deadline]);
    return { ok: code === 0, stdout, stderr };
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await child.exited;
  }
};

export const runOrReject = async (step: Task & { failure: string }): Promise<string> => {
  const { ok, stdout, stderr } = await run(step);
  if (!ok) throw new Rejected(`${step.failure}\n${stdout}${stderr}`.trim());
  return stdout;
};

export const ownBun = [process.execPath, "--no-env-file", "--no-install"];
