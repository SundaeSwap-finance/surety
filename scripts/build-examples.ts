import { $ } from "bun";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";

const examples = [
  {
    project: "simple-tally",
    page: "tally",
    pin: "4842d8b0881b12acb9c2c4c6cb1c77efc412f39dc1aaa4a1c64c502dcdc149c9",
  },
  {
    project: "complex-pool-swap",
    page: "swap",
    pin: "d596cba045f317add3a78f541a6c9c1e445f1362c47eb57723c4c10966b53987",
  },
];

const stage = await mkdtemp("build/.examples-");
try {
  for (const { project, page, pin } of examples) {
    const config = join("examples", project, "h.surety.toml");
    await $`dist/surety validate --config ${config} --expect ${pin} --out ${join(stage, page)}`;
  }
  for (const { page } of examples) {
    const app = join("docs/examples", page, "app");
    await rm(app, { recursive: true, force: true });
    await rename(join(stage, page), app);
  }
} finally {
  await rm(stage, { recursive: true, force: true });
}
