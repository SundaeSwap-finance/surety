import { afterEach, expect, test } from "bun:test";
import { cp, link, mkdir, readdir, symlink, unlink } from "node:fs/promises";
import { join } from "node:path";
import { loadConfig } from "../src/config";
import { init } from "../src/init/init";
import { protect, settingsFile } from "../src/init/protect";
import { commandPath, writeProjectFile } from "../src/paths";
import { printable } from "../src/report";
import { rules, snapshot } from "../src/snapshot";
import { ownBun, Rejected, run } from "../src/run";
import { verifyOutput } from "../src/site/build";
import { cleanProjects, temporaryProject } from "./project";

afterEach(cleanProjects);

const fixture = join(import.meta.dir, "fixture");
const config = async () => {
  const root = await temporaryProject();
  await cp(fixture, root, { recursive: true });
  return { root, path: join(root, "h.surety.toml") };
};

test.each([
  ["[site]", '[site]\nbuild = "true"'],
  ["[logic]", "[logic]\nsamples = 0"],
  ['generated = "generated"', 'generated = ".git"'],
  ['folder = "site"', 'folder = "generated/site"'],
  ['"index.html"', '"../index.html"'],
  ["[logic]", "[logic]\nsamples = -1"],
  ["[logic]", "[logic]\nsamples = 1.5"],
  ["runs = 250", 'runs = "250"'],
  ["runs = 250", "runs = 0"],
  ["h.specs/screens", "h.specs/missing"],
  ["h.specs/screens", "h.specs/../site"],
  ['generated = "generated"', 'generated = "h.specs"'],
  ['generated = "generated"', 'generated = "../generated"'],
])("rejects invalid config replacing %s with %s", async (from, to) => {
  const { path } = await config();
  await Bun.write(path, (await Bun.file(path).text()).replace(from, to));
  await expect(loadConfig(path)).rejects.toBeInstanceOf(Rejected);
});

test("an empty screen folder cannot disable screen checks", async () => {
  const { root, path } = await config();
  await mkdir(join(root, "h.specs", "empty"));
  await Bun.write(path, (await Bun.file(path).text()).replace("h.specs/screens", "h.specs/empty"));
  await expect(loadConfig(path)).rejects.toBeInstanceOf(Rejected);
});

test("spec and generated paths reject links", async () => {
  const { root, path } = await config();
  const target = join(root, "h.specs", "logic");
  await symlink(target, join(root, "generated"));
  await expect(loadConfig(path)).rejects.toBeInstanceOf(Rejected);
  const other = await config();
  await symlink(join(target, "Counter.lean"), join(other.root, "h.specs", "logic", "Another.lean"));
  await expect(loadConfig(other.path)).rejects.toBeInstanceOf(Rejected);
});

test("initialization and generated files leave linked targets intact", async () => {
  const root = await temporaryProject();
  const original = join(root, "original");
  await Bun.write(original, "untouched");
  await symlink(original, join(root, "AGENTS.md"));
  await expect(init(root)).rejects.toBeInstanceOf(Rejected);
  const generated = join(root, "counter.ts");
  await link(original, generated);
  await writeProjectFile(root, generated, "updated");
  expect(await Bun.file(original).text()).toBe("untouched");
  expect(await Bun.file(generated).text()).toBe("updated");
});

test.each(["null", "[]", '{"permissions":{"deny":"invalid"}}'])("leaves invalid settings intact for %s", async (json) => {
  const root = await temporaryProject();
  const file = join(root, settingsFile);
  await Bun.write(file, json);
  expect(await protect(root)).toBe("skipped");
  expect(await Bun.file(file).text()).toBe(json);
});

const siteProject = async () => {
  const root = await temporaryProject();
  const output = join(root, "dist");
  const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
  await Bun.write(join(output, "nested", "valid.wasm"), bytes);
  return { root, output, approved: new Set([Bun.SHA256.hash(bytes, "hex")]) };
};

test("changing the built WASM cannot change the approved digest", async () => {
  const { output, approved } = await siteProject();
  expect((await verifyOutput(output, approved)).size).toBe(1);
  await Bun.write(join(output, "nested", "valid.wasm"), "changed");
  await expect(verifyOutput(output, approved)).rejects.toBeInstanceOf(Rejected);
});

test.each(["other.wasm", "other.WASM", "other.bin"])("rejects unapproved bytes in %s", async (name) => {
  const project = await siteProject();
  const bytes = name.endsWith(".bin") ? "\0asm\u0001\0\0\0\0\u0001\0" : "changed";
  await Bun.write(join(project.output, name), bytes);
  await expect(verifyOutput(project.output, project.approved)).rejects.toBeInstanceOf(Rejected);
});

test("rejects a link within the site output", async () => {
  const project = await siteProject();
  await symlink(project.root, join(project.output, "outside"));
  await expect(verifyOutput(project.output, project.approved)).rejects.toBeInstanceOf(Rejected);
});

test("the approved digest covers the config, Lean specs and the exact set of screens", async () => {
  const { root, path } = await config();
  const { pin } = await rules(path);
  await Bun.write(join(root, "site", "main.ts"), "console.log(42)");
  expect((await rules(path)).pin).toBe(pin);

  for (const name of ["h.surety.toml", "h.specs/logic/Counter.lean", "h.specs/screens/messages.ts"]) {
    const file = join(root, name);
    const original = await Bun.file(file).text();
    await Bun.write(file, original + "\n");
    await expect(snapshot({ configPath: path, expected: pin, workDir: await temporaryProject() })).rejects.toBeInstanceOf(Rejected);
    await Bun.write(file, original);
  }
  await unlink(join(root, "h.specs", "screens", "status.ts"));
  await expect(snapshot({ configPath: path, expected: pin, workDir: await temporaryProject() })).rejects.toBeInstanceOf(Rejected);
});

test("a snapshot excludes stale build output, package hooks, host secrets and agent changes after capture", async () => {
  const { root, path } = await config();
  const workDir = await temporaryProject();
  for (const name of [".env", "bunfig.toml", "dist/index.html", "node_modules/example.js"]) {
    await Bun.write(join(root, "site", name), "not part of the build");
  }
  const { config: staged, unchanged } = await snapshot({ configPath: path, workDir });
  expect(await unchanged()).toBe(true);
  await Bun.write(join(root, "site", "main.ts"), "late change");
  expect(await unchanged()).toBe(false);
  expect(await Bun.file(join(staged.site!.folder, "main.ts")).text()).toBe(await Bun.file(join(fixture, "site", "main.ts")).text());
  expect((await readdir(staged.site!.folder)).sort()).toEqual(["index.html", "main.ts", "status.html"]);
});

test("the OS confines even native worker file access and leaves host variables out", async () => {
  const root = await temporaryProject();
  const canary = join(root, "private");
  const cwd = join(root, "job");
  await mkdir(cwd);
  await Bun.write(canary, "private");
  const previous = process.env.SURETY_TEST_SECRET;
  process.env.SURETY_TEST_SECRET = "private";
  try {
    const code = `
      import { readFileSync, writeFileSync } from "node:fs";
      const blocked = fn => { try { fn(); return false; } catch { return true; } };
      const path = ${JSON.stringify(canary)};
      console.log(JSON.stringify([
        !process.env.SURETY_TEST_SECRET, blocked(() => readFileSync(path)),
        blocked(() => writeFileSync(path, "changed")), blocked(() => writeFileSync("local", "changed")),
      ]));
    `;
    const result = await run({ command: [...ownBun, "-e", code], cwd, bun: true });
    expect(result.ok, result.stderr).toBe(true);
    expect(JSON.parse(result.stdout)).toEqual([true, true, true, true]);
    expect(await Bun.file(canary).text()).toBe("private");
  } finally {
    if (previous === undefined) delete process.env.SURETY_TEST_SECRET;
    else process.env.SURETY_TEST_SECRET = previous;
  }
});

test("a stalled worker times out", async () => {
  await expect(
    run({
      command: [...ownBun, "-e", "setTimeout(() => {}, 30000)"],
      bun: true,
      cwd: await temporaryProject(),
      timeout: 150,
    }),
  ).rejects.toBeInstanceOf(Rejected);
});

test("terminal output cannot inject control or direction changes into the report", () => {
  expect(printable("A\r\x1b[2K\x9b\u202e\u2028B")).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}]/u);
});

test("config and release paths cannot traverse a linked parent", async () => {
  const root = await temporaryProject();
  const outside = await temporaryProject();
  await symlink(outside, join(root, "linked"));
  await expect(commandPath(join(root, "linked", "subdirectory", "release"))).rejects.toBeInstanceOf(Rejected);
});
