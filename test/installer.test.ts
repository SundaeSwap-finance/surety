import { afterEach, expect, test } from "bun:test";
import { chmod, readdir } from "node:fs/promises";
import { join } from "node:path";
import { cleanProjects, temporaryProject } from "./project";

afterEach(cleanProjects);

const installer = join(import.meta.dir, "..", "docs", "install.sh");
const working = '#!/bin/sh\n[ "$1" = --help ]\n';

const tool = async (file: string, source: string) => {
  await Bun.write(file, "#!/bin/sh\nset -eu\n" + source);
  await chmod(file, 0o755);
};

const install = async ({ binary = working, corrupt = false, tag = "" } = {}) => {
  const home = await temporaryProject();
  const bin = join(home, ".local", "bin");
  const release = tag ? `download/${tag}` : "latest/download";
  const archive = "surety-linux-arm64.gz";
  const bytes = Bun.gzipSync(Buffer.from(binary));
  const checksum = Bun.SHA256.hash(bytes, "hex");
  const downloaded = corrupt ? Bun.gzipSync(Buffer.from("#!/bin/sh\nexit 0\n")) : bytes;
  await Bun.write(join(home, release, archive), downloaded);
  await Bun.write(join(home, release, "SHA256SUMS"), `${checksum}  ${archive}\n`);
  await Bun.write(join(bin, "surety"), "previous install");
  await tool(join(home, "uname"), 'case "$1" in -s) echo Linux ;; -m) echo aarch64 ;; esac');
  await tool(join(home, "curl"), `
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --output) output=$2; shift ;;
        https://github.com/SundaeSwap-finance/surety/releases/*) url=$1 ;;
      esac
      shift
    done
    cp "$HOME/\${url#*/releases/}" "$output"
  `);
  const result = Bun.spawnSync(["/bin/sh", installer], {
    cwd: home,
    env: { HOME: home, PATH: `${home}:/usr/bin:/bin`, SURETY_VERSION: tag },
  });
  expect(await readdir(bin)).toEqual(["surety"]);
  return { success: result.success, installed: await Bun.file(join(bin, "surety")).text() };
};

test.each(["", "v1.2.3"])("installer selects the platform archive for tag %j", async (tag) => {
  expect(await install({ tag })).toEqual({ success: true, installed: working });
});

test("installer preserves the current binary on checksum failure", async () => {
  expect(await install({ corrupt: true })).toEqual({ success: false, installed: "previous install" });
});

test("installer preserves the current binary if the new binary cannot start", async () => {
  expect(await install({ binary: "#!/bin/sh\nexit 1\n" })).toEqual({ success: false, installed: "previous install" });
});
