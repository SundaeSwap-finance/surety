import { $ } from "bun";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";

const platforms = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"];
const output = "dist/release";
await mkdir(output, { recursive: true });
const stage = await mkdtemp("dist/.release-");
const binary = join(stage, "surety");
const assets = new Map<string, string>();

const addAsset = async (name: string, bytes: Uint8Array) => {
  await Bun.write(join(stage, name), bytes);
  assets.set(name, Bun.SHA256.hash(bytes, "hex"));
};

try {
  for (const platform of platforms) {
    await $`bun run compile --target=bun-${platform} --outfile=${binary}`;
    await addAsset(`surety-${platform}.gz`, Bun.gzipSync(await Bun.file(binary).bytes()));
  }
  await addAsset("install.sh", await Bun.file("docs/install.sh").bytes());
  const checksums = Array.from(assets, ([name, hash]) => `${hash}  ${name}\n`).join("");
  await Bun.write(join(stage, "SHA256SUMS"), checksums);
  for (const name of [...assets.keys(), "SHA256SUMS"]) {
    await rename(join(stage, name), join(output, name));
  }
  console.log(`Release assets ready in ${output}`);
} finally {
  await rm(stage, { recursive: true, force: true });
}
