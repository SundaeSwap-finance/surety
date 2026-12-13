import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const projects: string[] = [];
export const temporaryProject = async () => {
  const project = await mkdtemp(join(tmpdir(), "surety-test-"));
  projects.push(project);
  return project;
};
let cache: string | undefined;
export const cacheHome = async () => (cache ??= await temporaryProject());

export const cleanProjects = async () => {
  cache = undefined;
  await Promise.all(projects.splice(0).map((project) => rm(project, { recursive: true, force: true })));
};

const build = async () => {
  const bundle = Bun.spawn(["bun", "run", "build"], { cwd: join(import.meta.dir, ".."), stdout: "ignore" });
  if ((await bundle.exited) !== 0) throw new Error("CLI build failed");
};

let built: Promise<void> | undefined;
export const buildCli = () => (built ??= build());

export const cli = join(import.meta.dir, "..", "dist", "surety");
export const runCli = async (project: string, ...args: string[]) => {
  const run = Bun.spawn([cli, ...args], {
    cwd: project,
    env: { ...process.env, XDG_CACHE_HOME: await cacheHome() },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([run.exited, new Response(run.stdout).text(), new Response(run.stderr).text()]);
  return { passed: code === 0, code, output: stdout + stderr, project };
};
