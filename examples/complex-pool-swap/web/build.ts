import { build } from "bun";

const result = await build({
  entrypoints: ["src/index.html"],
  outdir: "dist",
  target: "browser",
});

if (!result.success) throw new AggregateError(result.logs, "Pool swap did not build");
