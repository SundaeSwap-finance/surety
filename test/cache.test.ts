import { afterEach, beforeAll, expect, test } from "bun:test";
import { cp, readdir } from "node:fs/promises";
import { join } from "node:path";
import { configName } from "../src/config";
import { rules } from "../src/snapshot";
import { buildCli, cacheHome, cleanProjects, runCli, temporaryProject } from "./project";

beforeAll(buildCli, 120_000);
afterEach(cleanProjects);

const fixture = join(import.meta.dir, "fixture");

const screenProject = async () => {
  const root = await temporaryProject();
  const config = join(root, configName);
  const page = join(root, "site/status.html");
  const helper = join(root, "h.specs/expected.ts");
  const status = "h.specs/screens/status.ts";
  const settings = `generated = "generated"
[screens]
specs = "h.specs/screens"
runs = 1
[site]
folder = "site"
entries = ["status.html"]
`;
  await Bun.write(config, settings);
  await cp(join(fixture, "site/status.html"), page);
  await cp(join(fixture, status), join(root, status));
  await Bun.write(helper, 'export const expected = "Ready";');
  const other = (await Bun.file(join(fixture, status)).text()).replace('"Ready"', "expected");
  await Bun.write(join(root, "h.specs/screens/other.ts"), 'import { expected } from "../expected";\n' + other);
  return { root, config, settings, page, helper };
};

const runCheck = (root: string, ...args: string[]) => runCli(root, "check", ...args);

const pass = async (root: string, ...args: string[]) => {
  const { passed, output } = await runCheck(root, ...args);
  expect(passed, output).toBe(true);
  return output;
};

test("screen hits follow local imports independently and don't hide failures", async () => {
  const { root, config, helper } = await screenProject();
  expect(await pass(root)).not.toContain("CACHED");
  await Bun.write(join(root, "notes.txt"), "unrelated");
  const warm = await pass(root, "--config", config);
  expect(warm).toContain("CACHED  status screen");
  expect(warm).toContain("CACHED  other screen");
  expect(warm).toContain("OK  site build");

  await Bun.write(helper, 'export const expected = "Wrong";');
  for (const _ of [1, 2]) {
    const result = await runCheck(root);
    expect(result.passed).toBe(false);
    expect(result.output).toContain("FAIL  other screen");
    expect(result.output).toContain("CACHED  status screen");
  }
  await Bun.write(helper, 'export const expected = process.cwd() && "Ready";');
  expect(await pass(root)).toContain("OK  other screen");
  expect(await pass(root)).toContain("OK  other screen");
});

test("screen runs, built bytes and output safety checks stay current", async () => {
  const { root, config, settings, page } = await screenProject();
  await pass(root);
  await Bun.write(config, settings.replace("runs = 1", "runs = 2"));
  const changed = await pass(root);
  expect(changed).not.toContain("CACHED");
  expect(changed).toContain("2 sessions");
  await Bun.write(page, (await Bun.file(page).text()).replace("Ready", "Wrong"));
  const broken = await runCheck(root);
  expect(broken.passed).toBe(false);
  expect(broken.output).toContain("FAIL  status screen");
  await cp(join(fixture, "site/status.html"), page);
  await pass(root);
  await Bun.write(join(root, "site/hidden.bin"), "\0asm");
  await Bun.write(page, (await Bun.file(page).text()).replace("</body>", '<img src="./hidden.bin"></body>'));
  expect((await runCheck(root)).output).toContain("FAIL  site build");
});

test("force fresh samples with either flag order and recover from damaged cache data", async () => {
  const { root, config } = await screenProject();
  await pass(root);
  for (const args of [["--no-cache", "--config", config], ["--config", config, "--no-cache"]]) {
    expect(await pass(root, ...args)).not.toContain("CACHED");
    expect(await pass(root)).toContain("CACHED  status screen");
  }
  expect((await runCheck(root, "--no-cache", "--no-cache")).code).toBe(2);
  const directory = join(await cacheHome(), "surety");
  const files = await readdir(directory);
  expect(files).toHaveLength(1);
  const cache = join(directory, files[0]);
  await Bun.write(cache, (await Bun.file(cache).text()).replace("sampled", "edited"));
  expect(await pass(root)).not.toContain("CACHED");
  await Bun.write(cache, "invalid JSON");
  expect(await pass(root)).not.toContain("CACHED");
});

test("coverage and pinned validation always rerun screen checks and the pin includes helpers", async () => {
  const { root, config, helper } = await screenProject();
  const { pin } = await rules(config);
  await pass(root);
  expect(await pass(root)).toContain("CACHED  status screen");
  const report = await runCli(root, "coverage");
  expect(report.passed, report.output).toBe(true);
  expect(report.output).not.toContain("CACHED");
  expect(report.output).toContain("100% 2/2");
  expect(await Bun.file(join(root, "generated/screen-protocol.ts")).exists()).toBe(false);
  const validation = await runCli(root, "validate", "--expect", pin, "--out", "release");
  expect(validation.passed, validation.output).toBe(true);
  expect(validation.output).toContain("PASS  status screen");
  expect(validation.output).not.toContain("CACHED");
  expect(await Bun.file(join(root, "release/status.html")).exists()).toBe(true);
  await Bun.write(helper, 'export const expected = "Ready";\n');
  expect((await runCli(root, "validate", "--expect", pin)).passed).toBe(false);
  for (const command of ["validate", "coverage", "pin"]) {
    expect((await runCli(root, command, "--no-cache")).code).toBe(2);
  }
});

test("Lean reuses verified modules privately and invalidates changed implementations and shared specs", async () => {
  const root = await temporaryProject();
  const source = await Bun.file(join(fixture, configName)).text();
  await Bun.write(join(root, configName), source.split("[screens]")[0].replace("[logic]", "[logic]\nsamples = 5"));
  for (const folder of ["h.specs/logic", "impl/logic"]) {
    const original = await Bun.file(join(fixture, folder, "Counter.lean")).text();
    await Bun.write(join(root, folder, "Counter.lean"), original);
    await Bun.write(join(root, folder, "Other.lean"), original.replaceAll("Counter", "Other").replaceAll("counter_next", "other_next"));
  }
  await pass(root);
  const warm = await pass(root);
  expect(warm.match(/CACHED/g)).toHaveLength(8);
  expect(await Bun.file(join(root, "generated/counter.wasm")).exists()).toBe(false);
  expect(await Bun.file(join(root, "generated/counter.ts")).exists()).toBe(false);
  const counter = join(root, "impl/logic/Counter.lean");
  await Bun.write(counter, (await Bun.file(counter).text()) + "\n");
  const changed = await pass(root);
  expect(changed).toContain("OK  Counter prove");
  expect(changed).toContain("CACHED  Other prove");
  const impl = join(root, "impl/logic/Other.lean");
  await Bun.write(impl, "invalid implementation");
  const broken = await runCheck(root);
  expect(broken.output).toContain("CACHED  Counter match");
  expect(broken.output).toContain("FAIL  Other prove");
  await Bun.write(join(root, "h.specs/logic/Other.lean"), "invalid spec");
  expect((await runCheck(root)).output).toContain("FAIL  Counter bind");
}, 120_000);
