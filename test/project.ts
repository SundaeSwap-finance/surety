import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const projects: string[] = [];
export const temporaryProject = async () => {
  const project = await mkdtemp(join(tmpdir(), "surety-test-"));
  projects.push(project);
  return project;
};
export const cleanProjects = async () => {
  await Promise.all(projects.splice(0).map((project) => rm(project, { recursive: true, force: true })));
};

export const bundleScreen = async () => {
  const bundle = Bun.spawn(["bun", "run", "bundle:screen"], { cwd: join(import.meta.dir, ".."), stdout: "ignore" });
  if ((await bundle.exited) !== 0) throw new Error("Screen bundling failed");
};

export const runCheck = async (project: string, ...args: string[]) => {
  const cli = join(import.meta.dir, "..", "src", "cli.ts");
  const run = Bun.spawn([process.execPath, cli, "check", ...args], {
    cwd: project,
    env: { ...process.env, XDG_CACHE_HOME: join(project, ".cache") },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([run.exited, new Response(run.stdout).text(), new Response(run.stderr).text()]);
  return { passed: code === 0, code, output: stdout + stderr, project };
};
