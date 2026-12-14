<h1><img src="docs/surety.png" width="54" height="54" align="absmiddle" alt=""> Surety</h1>

Give a coding agent **two files**. Surety verifies the logic against your Lean spec and tests the built site against your TypeScript screen contract.

Try the [Tally counter](https://sundaeswap-finance.github.io/surety/examples/tally/) or [pool swap simulation](https://sundaeswap-finance.github.io/surety/examples/swap/) in your browser. Each demo shows the contracts alongside the app. The [example projects](examples/) include the proofs and site source.

## A simple counter

[Run the finished counter example](examples/counter) to see how Surety catches a page that ignores the verified function’s result.

[Install Surety](#install), run `surety init` in an empty project and choose **Both**. Then add these two files. For a project with only one kind of contract, choose **Lean logic** or **Screen contracts** instead.

### `h.specs/logic/Counter.lean`

Each increment adds one. At the `UInt64` limit, the count wraps to zero.

```lean
structure Counter.Spec where
  next : (count : UInt64) → UInt64
  next_adds_one : ∀ count, next count = count + 1
```

### `h.specs/screens/counter.ts`

The counter starts at zero. Each click on **Increase** calls the counter logic and displays the result.

```ts
import { button, defineScreen, text } from "../../generated/screen-protocol";

export const contract = defineScreen({
  elements: { count: text(), increase: button() },
  onOpen: { count: "0" },
  always: { "Increase stays enabled": { increase: { enabled: true } } },
  intents: {
    "Clicking Increase shows the next count": {
      when: { click: "increase" },
      expect: ({ before, engine }) => {
        const next = engine.counter_next({ count: BigInt(before.count) });
        return { screen: { count: String(next) }, logs: [] };
      },
    },
  },
});
```

Surety checks for one `counter_next` call and no console logs per click. It substitutes different return values to catch a page that calculates the answer itself.

Here’s a passing run of `surety check` on a working implementation of the counter.

![Terminal output showing all seven stages passed, including 10,000 WASM comparisons and 1,000 screen sessions.](docs/surety-check.png)

## Hand it to an agent

Review [`h.surety.toml`](src/init/starter.toml) and both contracts. Run `surety pin` and save the digest outside the agent’s workspace as `SURETY_PIN`.

> Implement the counter and its site from the contracts in `h.specs`. Run `surety check` and fix any failures in the implementation.

Local checks [reuse successful results](docs/reference.md#repeat-a-check). Run `surety check --no-cache` for fresh samples or `surety coverage` to find untested controls and missing assertions. Lean proves the stated properties for every input. Screen tests and WebAssembly comparisons use samples.

## Validate the submission

Use a trusted binary in an independent checkout with the digest you saved before handing off the work.

```sh
surety validate --expect "$SURETY_PIN" --out release
```

On success, publish the files in `release` directly. The directory must be new. Omit `--out` to skip the export.

For untrusted submissions, use a disposable VM without secrets or host mounts. Review the site and test it in a real browser before shipping.

## Install

Install the [latest release](https://github.com/SundaeSwap-finance/surety/releases/latest) on macOS or Linux (ARM64 or x64).

```sh
curl -fsSL https://sundaeswap-finance.github.io/surety/install.sh | sh
```

The [installer](docs/install.sh) checks the archive’s SHA-256 checksum, tests the binary and installs it in `~/.local/bin`. Make sure that directory is on your `PATH`. To choose a release tag or an absolute install directory, set `SURETY_VERSION` or `SURETY_INSTALL_DIR` on the `sh` side of the pipe.

Use macOS with `sandbox-exec` or Linux with glibc, `/usr/bin/bwrap` and unprivileged user namespaces enabled. The binary includes Bun. Run `surety init` in your project to choose checks and install Lean if needed.

### Build from source

Install [Bun](https://bun.sh/) and [elan](https://github.com/leanprover/elan), then build from a trusted checkout of Surety.

```sh
elan toolchain install leanprover/lean4:v4.36.0
bun install --frozen-lockfile --ignore-scripts
bun run build
```

Put `dist/surety` on your `PATH`, or run `bun run link` to build and link it into `~/.local/bin`. Run `surety --help` for commands and options.

[Setup and contracts](docs/reference.md) · [Coverage](docs/reference.md#coverage) · [Verification and development](docs/reference.md#verification)
