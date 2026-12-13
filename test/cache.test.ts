import { afterEach, beforeAll, expect, test } from "bun:test";
import { cp, readdir, symlink, unlink } from "node:fs/promises";
import { join } from "node:path";
import { configName } from "../src/config";
import { bundleScreen, cleanProjects, runCheck, temporaryProject } from "./project";

beforeAll(bundleScreen);
afterEach(cleanProjects);

const fixture = join(import.meta.dir, "fixture");

const screenProject = async () => {
  const root = await temporaryProject();
  const config = join(root, configName);
  const page = join(root, "site/dist/status.html");
  const helper = join(root, "h.specs/expected.ts");
  const status = "h.specs/screens/status.ts";
  const settings = `generated = "generated"
[screens]
specs = "h.specs/screens"
runs = 1
[site]
folder = "site"
build = "true"
output = "dist"
`;
  await Bun.write(config, settings);
  await cp(join(fixture, "site/status.html"), page);
  await cp(join(fixture, status), join(root, status));
  await Bun.write(helper, 'export const expected = "Ready";');
  const other = (await Bun.file(join(fixture, status)).text()).replace('"Ready"', "expected");
  await Bun.write(join(root, "h.specs/screens/other.ts"), 'import { expected } from "../expected";\n' + other);
  return { root, config, settings, page, helper };
};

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
  expect(warm).toContain("PASS  site build");

  await Bun.write(helper, 'export const expected = "Wrong";');
  for (const _ of [1, 2]) {
    const result = await runCheck(root);
    expect(result.passed).toBe(false);
    expect(result.output).toContain("FAIL  other screen");
    expect(result.output).toContain("CACHED  status screen");
  }
  await Bun.write(helper, 'export const expected = process.cwd() && "Ready";');
  expect(await pass(root)).toContain("PASS  other screen");
  expect(await pass(root)).toContain("PASS  other screen");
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
  await Bun.write(join(root, "site/dist/hidden.bin"), "\0asm");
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
  const directory = join(root, ".cache/surety");
  const files = await readdir(directory);
  expect(files).toHaveLength(1);
  const cache = join(directory, files[0]);
  await Bun.write(cache, (await Bun.file(cache).text()).replace("sampled", "edited"));
  expect(await pass(root)).not.toContain("CACHED");
  await Bun.write(cache, "invalid JSON");
  expect(await pass(root)).not.toContain("CACHED");
});

test("Lean reuses independent verified modules, checks WASM and invalidates shared specs", async () => {
  const root = await temporaryProject();
  const source = await Bun.file(join(fixture, configName)).text();
  await Bun.write(join(root, configName), source.split("[screens]")[0].replace("[logic]", "[logic]\nsamples = 5"));
  for (const folder of ["h.specs/logic", "impl/logic"]) {
    const original = await Bun.file(join(fixture, folder, "Counter.lean")).text();
    await Bun.write(join(root, folder, "Counter.lean"), original);
    await Bun.write(join(root, folder, "Other.lean"), original.replaceAll("Counter", "Other").replaceAll("counter_next", "other_next"));
  }
  await pass(root);
  const wasm = join(root, "generated/counter.wasm");
  const original = await Bun.file(wasm).bytes();
  const binding = join(root, "generated/counter.ts");
  await unlink(binding);
  const warm = await pass(root);
  expect(warm.match(/CACHED/g)).toHaveLength(8);
  expect(await Bun.file(binding).text()).toContain("counter_next");
  await Bun.write(wasm, "changed");
  const repaired = await pass(root);
  expect(repaired).toContain("PASS  Counter prove");
  expect(repaired).toContain("CACHED  Other prove");
  expect(await Bun.file(wasm).bytes()).toEqual(original);
  const impl = join(root, "impl/logic/Other.lean");
  await Bun.write(impl, "invalid implementation");
  const broken = await runCheck(root);
  expect(broken.output).toContain("CACHED  Counter match");
  expect(broken.output).toContain("FAIL  Other prove");
  await unlink(wasm);
  await symlink(impl, wasm);
  expect((await runCheck(root)).output).toContain("Refusing to follow symbolic link");
  await Bun.write(join(root, "h.specs/logic/Other.lean"), "invalid spec");
  expect((await runCheck(root)).output).toContain("FAIL  Counter bind");
}, 120_000);
