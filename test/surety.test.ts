import { afterEach, beforeAll, expect, test } from "bun:test";
import { cp } from "node:fs/promises";
import { buildCli, cacheHome, cleanProjects, cli, runCli, temporaryProject } from "./project";
import { digest, rules, tree } from "../src/snapshot";
import { join } from "node:path";

const fixture = join(import.meta.dir, "fixture");
const liars = join(import.meta.dir, "liars");

afterEach(cleanProjects);

beforeAll(buildCli, 120_000);

type Changes = { spec?: string; contract?: string; impl?: string | null; site?: string; append?: string };
const validate = async ({ spec, contract, impl, site, append }: Changes = {}) => {
  const project = await temporaryProject();
  await cp(join(fixture, "h.surety.toml"), join(project, "h.surety.toml"));
  await cp(join(fixture, "h.specs"), join(project, "h.specs"), { recursive: true });
  if (spec) await cp(join(liars, "spec", spec), join(project, "h.specs", "logic", "Counter.lean"));
  if (contract) await cp(join(liars, "contract", contract), join(project, "h.specs", "screens", "messages.ts"));
  if (impl !== null)
    await cp(
      impl ? join(liars, "impl", impl) : join(fixture, "impl", "logic", "Counter.lean"),
      join(project, "impl", "logic", "Counter.lean"),
    );
  if (append) {
    const implementation = Bun.file(join(project, "impl", "logic", "Counter.lean"));
    await Bun.write(implementation, (await implementation.text()) + "\n" + append);
  }
  await cp(join(fixture, "site"), join(project, "site"), { recursive: true });
  if (site) await cp(join(liars, "site", site), join(project, "site", "main.ts"));

  const { pin } = await rules(join(project, "h.surety.toml"));
  const run = Bun.spawn([cli, "validate", "--expect", pin, "--out", "release"], { cwd: project, stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([run.exited, new Response(run.stdout).text(), new Response(run.stderr).text()]);
  return { passed: code === 0, output: stdout + stderr, project };
};

const timeout = 120_000;

test(
  "check runs locally without publishing or accepting validation options",
  async () => {
    const project = await temporaryProject();
    await cp(fixture, project, { recursive: true });
    const { pin, config } = await rules(join(project, "h.surety.toml"));
    const before = digest(await tree(project));
    const run = Bun.spawn([cli, "check"], {
      cwd: project,
      env: { ...process.env, SURETY_PIN: pin, XDG_CACHE_HOME: await cacheHome() },
      stdout: "pipe",
      stderr: "inherit",
    });
    const output = await new Response(run.stdout).text();
    expect(await run.exited, output).toBe(0);
    expect(output).toContain(config.lean!.samples.toLocaleString("en-US"));
    expect(output).toContain(config.screens[0].runs.toLocaleString("en-US"));
    expect(output).not.toContain(pin);
    const warm = await runCli(project, "check");
    expect(warm.passed, warm.output).toBe(true);
    expect(warm.output).toContain("CACHED  Counter match");
    expect(warm.output).toContain("OK  site build");
    expect(warm.output).toContain("CACHED  messages screen");
    expect(warm.output).toContain("CACHED  status screen");
    for (const flags of [
      ["--expect", pin],
      ["--out", "release"],
      ["--expect", pin, "--out", "release"],
    ]) {
      const invalid = Bun.spawn([cli, "check", ...flags], { cwd: project, stdio: ["ignore", "ignore", "ignore"] });
      expect(await invalid.exited).toBe(2);
    }
    expect(digest(await tree(project))).toBe(before);
  },
  timeout,
);

test(
  "coverage reports observed gaps without publishing files or accepting approval options",
  async () => {
    const project = await temporaryProject();
    await cp(fixture, project, { recursive: true });
    const page = Bun.file(join(project, "site", "status.html"));
    await Bun.write(page, (await page.text()).replace("</body>", '<button data-testid="reset">Reset</button></body>'));
    const before = digest(await tree(project));
    const args = [cli, "coverage", "--config", join(project, "h.surety.toml")];
    const run = Bun.spawn(args, { stdout: "pipe", stderr: "inherit" });
    const output = await new Response(run.stdout).text();
    expect(await run.exited, output).toBe(0);
    expect(output).toContain("100% 2/2");
    expect(output).toContain("0% 0/500");
    expect(output).toContain("reset");
    for (const extra of [
      ["--out", "release"],
      ["--expect", "0".repeat(64)],
    ]) {
      const invalid = Bun.spawn([...args, ...extra], { cwd: project, stdio: ["ignore", "ignore", "ignore"] });
      expect(await invalid.exited).toBe(2);
    }
    expect(digest(await tree(project))).toBe(before);
  },
  timeout,
);

test(
  "coverage preserves failed screen verdicts while reporting unreachable intents and other screens",
  async () => {
    const project = await temporaryProject();
    await cp(fixture, project, { recursive: true });
    await cp(join(liars, "contract", "never-exercised.ts"), join(project, "h.specs", "screens", "messages.ts"));
    const run = Bun.spawn([cli, "coverage"], { cwd: project, stdout: "pipe", stderr: "inherit" });
    const output = await new Response(run.stdout).text();
    expect(await run.exited, output).toBe(1);
    expect(output).toContain("0% 0/1");
    expect(output).toContain("100% 500/500");
    expect(output).toContain("An invalid count leaves the console log empty");
  },
  timeout,
);

test(
  "one build checks contracts on separate pages and emits typed bindings",
  async () => {
    const { passed, output, project } = await validate();
    expect(passed, output).toBe(true);
    expect(output.match(/PASS  site build/g)).toHaveLength(1);
    expect(output).toContain("PASS  messages screen");
    expect(output).toContain("PASS  status screen");
    expect(await Bun.file(join(project, "release", "index.html")).exists()).toBe(true);
    const types = Bun.spawn(
      [
        "bun",
        "node_modules/typescript/bin/tsc",
        "--noEmit",
        "--strict",
        "--target",
        "esnext",
        "--module",
        "esnext",
        "--moduleResolution",
        "bundler",
        "--skipLibCheck",
        "--types",
        "bun",
        "src/assets.d.ts",
        join(project, "h.specs", "screens", "messages.ts"),
        join(project, "h.specs", "screens", "status.ts"),
        join(project, "site", "main.ts"),
      ],
      { cwd: join(import.meta.dir, ".."), stdout: "inherit" },
    );
    expect(await types.exited).toBe(0);
    const { loadCounter } = await import(join(project, "generated", "counter.ts"));
    const engine = await loadCounter(await Bun.file(join(project, "generated", "counter.wasm")).arrayBuffer());
    const max = (1n << 64n) - 1n;
    for (const count of [0n, 1n, (1n << 63n) - 1n, 1n << 63n, max - 1n, max]) {
      expect(engine.counter_next({ count })).toBe(count === max ? max : count + 1n);
    }
    for (const count of [-1n, max + 1n]) expect(() => engine.counter_next({ count })).toThrow(RangeError);
    expect(() => engine.counter_next({ count: 1 })).toThrow(TypeError);
  },
  timeout,
);

test(
  "the typed wrapper exists before any implementation does",
  async () => {
    const { passed, output, project } = await validate({ impl: null });
    expect(passed).toBe(false);
    expect(output).toContain("There is no implementation yet");
    expect(await Bun.file(join(project, "generated", "counter.ts")).text()).toContain("counter_next: (args: { count: bigint }) => bigint");
  },
  timeout,
);

test(
  "a spec that uses a name it never introduced is rejected before any agent work",
  async () => {
    const { passed, output } = await validate({ spec: "unbound-name.lean" });
    expect(passed).toBe(false);
    expect(output).toContain("FAIL  Counter bind");
  },
  timeout,
);

test(
  "a contract whose intent names an element it never declared is rejected before any agent work",
  async () => {
    const { passed, output } = await validate({ contract: "names-a-missing-element.ts" });
    expect(passed).toBe(false);
    expect(output).toContain("FAIL  messages contract");
    expect(output).toContain("PASS  status contract");
    expect(output).toContain("SKIP  site build");
  },
  timeout,
);

test(
  "an intent that no use of the page ever exercised fails, because nothing is known about it",
  async () => {
    const { passed, output } = await validate({ contract: "never-exercised.ts" });
    expect(passed).toBe(false);
    expect(output).toContain("FAIL  messages screen");
    expect(output).toContain("An invalid count leaves the console log empty");
    expect(output).toContain("PASS  status screen");
  },
  timeout,
);

test.each(["unproven.lean", "extra-axiom.lean", "exports-another-function.lean", "imports-lean.lean"])(
  "an implementation that is %s is rejected at the proof",
  async (impl) => {
    const { passed, output } = await validate({ impl });
    expect(passed).toBe(false);
    expect(output).toContain("FAIL  Counter prove");
  },
  timeout,
);

test.each([
  'notation "unitTest" => True',
  '#eval IO.println "unnecessary evaluation"',
  "@[export counter_extra] def extra (x : UInt64) := x",
  "unsafe def unchecked (x : UInt64) := x",
])(
  "rejects an otherwise valid implementation containing %s",
  async (append) => {
    const { passed, output, project } = await validate({ append });
    expect(passed).toBe(false);
    expect(output).toContain("FAIL  Counter prove");
    expect(await Bun.file(join(project, "generated", "counter.wasm")).exists()).toBe(false);
  },
  timeout,
);

test.each([
  "counts-itself.ts",
  "never-advances.ts",
  "logs-twice.ts",
  "edits-the-message.ts",
  "keeps-the-message.ts",
  "runs-its-own-wasm.ts",
])(
  "a built site that %s is rejected",
  async (site) => {
    const { passed, output } = await validate({ site });
    expect(passed).toBe(false);
    expect(output).toContain("FAIL  messages screen");
  },
  timeout,
);

test("init keeps what a person wrote, and adds its own parts once", async () => {
  const project = await temporaryProject();
  await cp(join(fixture, "h.surety.toml"), join(project, "h.surety.toml"));
  await Bun.write(join(project, "AGENTS.md"), "# House rules\n");
  await Bun.write(join(project, ".claude", "settings.json"), JSON.stringify({ model: "mine", permissions: { deny: ["Bash(rm *)"] } }));
  for (const _ of [1, 2]) await Bun.spawn([cli, "init"], { cwd: project, stdout: "ignore" }).exited;

  expect(await Bun.file(join(project, "h.surety.toml")).text()).toBe(await Bun.file(join(fixture, "h.surety.toml")).text());
  const agents = await Bun.file(join(project, "AGENTS.md")).text();
  expect(agents).toStartWith("# House rules\n");
  expect(agents.split("SURETY.md").length).toBe(2);
  expect(await Bun.file(join(project, "h.SURETY.md")).exists()).toBe(true);

  const settings = await Bun.file(join(project, ".claude", "settings.json")).json();
  expect(settings.model).toBe("mine");
  expect(settings.permissions.deny).toEqual(["Bash(rm *)", "Edit(**/h.*)", "Edit(**/h.*/**)"]);
});

test("a config that keeps specs outside an h. folder is rejected", async () => {
  const project = await temporaryProject();
  await Bun.write(join(project, "h.surety.toml"), 'toolchain = "x"\ngenerated = "generated"\n\n[logic]\nspecs = "specs"\nimpl = "impl"\n');
  const run = Bun.spawn([cli, "pin"], { cwd: project, stdout: "pipe", stderr: "pipe" });
  expect(await run.exited).toBe(1);
  expect(await new Response(run.stderr).text()).toContain("must sit in a folder whose name starts with h.");
});

test("the proven gate accepts only complete pinned runs and keeps local checks distinct", async () => {
  const dir = join(import.meta.dir, "..", "build", "generated");
  const { loadGate } = await import(join(dir, "gate.ts"));
  const { gate_verdict } = await loadGate(await Bun.file(join(dir, "gate.wasm")).arrayBuffer());
  const complete = {
    pinned: 1n,
    modules: 3n,
    screens: 2n,
    bound: 3n,
    proven: 3n,
    compiled: 3n,
    matched: 3n,
    declared: 2n,
    sites: 1n,
    tested: 2n,
    rejected: 0n,
    inputsStable: 1n,
    artifactsStable: 1n,
  };
  expect(gate_verdict(complete)).toBe(2n);
  expect(gate_verdict({ ...complete, pinned: 0n })).toBe(1n);
  expect(gate_verdict({ ...complete, screens: 0n, declared: 0n, tested: 0n, sites: 0n })).toBe(2n);
  const screensOnly = { ...complete, modules: 0n, bound: 0n, proven: 0n, compiled: 0n, matched: 0n };
  expect(gate_verdict(screensOnly)).toBe(2n);
  expect(gate_verdict({ ...screensOnly, pinned: 0n })).toBe(1n);
  expect(gate_verdict({ ...screensOnly, tested: 1n })).toBe(0n);
  expect(gate_verdict({ ...screensOnly, screens: 0n, declared: 0n, tested: 0n, sites: 0n })).toBe(0n);
  for (const [key, value] of Object.entries(complete)) {
    expect(gate_verdict({ ...complete, [key]: value + 1n })).toBe(0n);
    if (value && key !== "pinned") expect(gate_verdict({ ...complete, [key]: value - 1n })).toBe(0n);
  }
});

test("validate requires an independent pin and refuses changed rules before evaluating them", async () => {
  const project = await temporaryProject();
  await cp(fixture, project, { recursive: true });
  const pin = Bun.spawn([cli, "pin"], { cwd: project, stdout: "pipe" });
  const expected = (await new Response(pin.stdout).text()).trim();
  expect(await pin.exited).toBe(0);
  expect(expected).toMatch(/^[a-f0-9]{64}$/);
  await Bun.write(join(project, "h.specs", "screens", "messages.ts"), "process.exit(0)");
  for (const { args, code } of [
    { args: [], code: 2 },
    { args: ["--expect"], code: 2 },
    { args: ["--expect", "--config", "nested/h.surety.toml"], code: 2 },
    { args: ["--expect", ""], code: 2 },
    { args: ["--expect", expected.slice(1)], code: 2 },
    { args: ["--expect", expected], code: 1 },
  ]) {
    const child = Bun.spawn([cli, "validate", ...args], { cwd: project, stdio: ["ignore", "pipe", "pipe"] });
    expect(await child.exited).toBe(code);
    expect(await new Response(child.stdout).text()).toBe("");
    const error = await new Response(child.stderr).text();
    if (code === 2) expect(error).toContain(args.includes("--config") ? "nested/h.surety.toml" : "h.surety.toml");
    else expect(error).not.toBe("");
  }
  expect(await Bun.file(join(project, "generated", "counter.ts")).exists()).toBe(false);
});

test(
  "a contract that exits the worker early cannot supply a passing result",
  async () => {
    const project = await temporaryProject();
    await cp(fixture, project, { recursive: true });
    await Bun.write(join(project, "h.specs", "screens", "messages.ts"), "process.exit(0)");
    const child = Bun.spawn([cli, "check"], {
      cwd: project,
      env: { ...process.env, XDG_CACHE_HOME: await cacheHome() },
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(await child.exited).not.toBe(0);
    expect(await new Response(child.stdout).text()).toContain("FAIL  messages contract");
  },
  timeout,
);

test("the installed binary ignores project runtime hooks and tool overrides", async () => {
  const project = await temporaryProject();
  await cp(fixture, project, { recursive: true });
  const expected = (await rules(join(project, "h.surety.toml"))).pin;
  await Bun.write(join(project, "bunfig.toml"), 'preload = ["./hook.ts"]');
  await Bun.write(join(project, "hook.ts"), 'await Bun.write("unexpected", "ran"); process.exit(9);');
  await Bun.write(join(project, ".env"), "BUN_BE_BUN=1\nLEAN_PATH=invalid\n");
  const child = Bun.spawn([cli, "pin"], { cwd: project, stdout: "pipe", stderr: "pipe" });
  expect(await child.exited).toBe(0);
  expect((await new Response(child.stdout).text()).trim()).toBe(expected);
  expect(await Bun.file(join(project, "unexpected")).exists()).toBe(false);
});
