import { homedir } from "node:os";
import { delimiter, join } from "node:path";

// Use the same search order during setup and verification. A fresh install can
// live in the user's tool directory before the shell has reloaded its profile.
const hostPath = [
  process.env.PATH,
  join(process.env.ELAN_HOME || join(homedir(), ".elan"), "bin"),
  join(process.env.BUN_INSTALL || join(homedir(), ".bun"), "bin"),
].filter(Boolean).join(delimiter);

export const findTool = (name: string) => Bun.which(name, { PATH: hostPath });

export type Finished = { ok: boolean; stdout: string; stderr: string };

export const run = async ({ command, cwd }: { command: string[]; cwd: string }): Promise<Finished> => {
  const child = Bun.spawn(command, { cwd, env: { ...process.env, PATH: hostPath }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { ok: code === 0, stdout, stderr };
};

/** Thrown when a stage's claim does not hold. The message is shown to whoever ran the check. */
export class Rejected extends Error {}

export const runOrReject = async (step: { command: string[]; cwd: string; failure: string }): Promise<string> => {
  const { ok, stdout, stderr } = await run(step);
  if (!ok) throw new Rejected(`${step.failure}\n${stdout}${stderr}`.trim());
  return stdout;
};

/** The compiled binary carries its own Bun, so it never depends on the one installed in the project. */
export const ownBun = { command: process.execPath, env: { BUN_BE_BUN: "1" } };
