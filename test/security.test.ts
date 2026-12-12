import { afterEach, expect, test } from "bun:test";
import { cp, link, mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { loadConfig } from "../src/config";
import { init } from "../src/init/init";
import { protect, settingsFile } from "../src/init/protect";
import { writeProjectFile } from "../src/paths";
import { Rejected } from "../src/run";
import { buildSite } from "../src/site/build";
import { cleanProjects, temporaryProject } from "./project";

afterEach(cleanProjects);

const fixture = join(import.meta.dir, "fixture");
const config = async () => {
  const root = await temporaryProject();
  await cp(fixture, root, { recursive: true });
  return { root, path: join(root, "h.surety.toml") };
};

test.each([
  ["[logic]", "[logic]\nsamples = 0"],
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
  const site = { folder: root, build: "true", output: join(root, "dist") };
  const module = join(root, "generated", "test.wasm");
  const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
  await Bun.write(module, bytes);
  await Bun.write(join(site.output, "nested", "valid.wasm"), bytes);
  return { root, site, artifacts: new Map([[module, Bun.SHA256.hash(bytes, "hex")]]) };
};

test("changing both the reference and the built WASM fails verification", async () => {
  const project = await siteProject();
  expect(await buildSite(project)).toBe(1);
  project.site.build = "printf changed > generated/test.wasm && cp generated/test.wasm dist/nested/valid.wasm";
  await expect(buildSite(project)).rejects.toBeInstanceOf(Rejected);
});

test.each(["other.wasm", "other.WASM", "other.bin"])("rejects unapproved bytes in %s", async (name) => {
  const project = await siteProject();
  const bytes = name.endsWith(".bin") ? "\0asm\u0001\0\0\0\0\u0001\0" : "changed";
  await Bun.write(join(project.site.output, name), bytes);
  await expect(buildSite(project)).rejects.toBeInstanceOf(Rejected);
});

test("rejects a link within the site output", async () => {
  const project = await siteProject();
  await symlink(project.root, join(project.site.output, "outside"));
  await expect(buildSite(project)).rejects.toBeInstanceOf(Rejected);
});
