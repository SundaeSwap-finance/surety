# Surety reference

## Set up a repository

Run `surety init` in the project root. Choose the checks with the arrow keys and press Enter, or use the numbered list in a basic terminal. Ctrl+C cancels the selection. Use `surety init --help` to preview the starter config.

| Command | What Surety checks |
| --- | --- |
| `surety init --verify lean` | Lean proofs and generated WASM |
| `surety init --verify screen` | A static site against screen contracts, without Lean or engine functions |
| `surety init --verify both` | Logic, screens and the calls between them |

Setup inspects the configured folders, reports missing files and asks before installing missing tools. Press Enter to skip installation. Run it again to refresh agent rules while keeping the existing config. Without a terminal, setup skips prompts and installations and defaults to both checks for a new config.

The compiled verifier includes Bun for site builds. Logic checks use `leanprover/lean4:v4.36.0` under `~/.elan`. Run `surety install` to install missing tools without prompts or changes to project files. It uses the configured checks, defaults to both without a config and accepts the same `--verify` options as `init`. The [Elan installer](https://github.com/leanprover/elan) may update your shell profile.

## Project settings

Run commands beside [`h.surety.toml`](../src/init/starter.toml) or pass `--config path/to/h.surety.toml` to `pin`, `check`, `coverage` or `validate`.

| Setting | Default | Purpose |
| --- | --- | --- |
| `logic.specs` | `h.specs/logic` | Lean specs, one module per file |
| `logic.impl` | `impl/logic` | Implementations with matching filenames |
| `logic.samples` | 10,000 | WASM comparisons per export, up to 100,000 |
| `screens.specs` | `h.specs/screens` | TypeScript screen contracts |
| `screens.runs` | 1,000 | Action sequences per contract, up to 10,000 |
| `site.folder` | `site` | HTML, scripts, styles and local assets |
| `site.entries` | `["index.html"]` | HTML filenames to build |
| `generated` | `generated` | TypeScript bindings, screen types and WASM |

Keep these directories separate and relative to the project. Put specs under an `h.` directory. Use regular files without links. Each enabled spec directory needs at least one spec. For logic-only projects, omit both `[screens]` and `[site]`. For screen-only projects, omit `toolchain` and `[logic]`. Keep `generated` in every mode.

Surety bundles HTML entries offline. It skips dotfiles, `node_modules`, `bunfig.toml` and `dist` directories. Every built HTML page needs a contract.

## Screen contracts

Export a `contract` from each `.ts` or `.tsx` file in `screens.specs`. Set `page` to a local path such as `/status.html`. It defaults to `/`. Multiple contracts can cover the same page. Each starts fresh, so keep interacting controls together.

See the [message form](../test/fixture/h.specs/screens/messages.ts), [status page](../test/fixture/h.specs/screens/status.ts) and [TypeScript API](../src/screen/protocol.ts).

| Declaration | What Surety reads |
| --- | --- |
| `text()` | Text content |
| `input()` | Current value |
| `button()` | `{ enabled: boolean }` |

Each element name matches a unique `data-testid`. Override it with `button({ testId: "save-button" })`. Customize typed values with `input({ generate: ({ string }) => string({ maxLength: 20 }) })`.

| Rule | When it runs |
| --- | --- |
| `onOpen` | Once when a session opens |
| `always` | On open and after each performed action |
| `intent.when` | Matches a click or typing action |
| `intent.given` | Optionally filters matches using the previous state |
| `intent.expect` | Checks each matching action that passes the filter |

Use synchronous rules. A function can return expected values or a boolean. Only named screen values are compared. Supplied `calls` and `logs` arrays must match in full and in order. Use `[]` to require none.

Calling the engine in `expect` requires the page to make those exact calls in order. An explicit call list must also match. Engine calls in `given`, `onOpen` and `always` only compute values.

## Repeat a check

`surety check` labels reused results **CACHED**. Run `surety check --no-cache` to repeat every stage, draw fresh samples and refresh the cache. Coverage and validation always run fresh.

Changing an implementation reruns that module’s proof, WASM build and comparisons. Changing a Lean spec invalidates every module because modules can share specs. Surety verifies cached WASM against its digest before staging it in a private workspace.

Surety checks the contracts, rebuilds the site and inspects the output on every run. Changing the built bytes or generated bindings invalidates all screen sessions. Changing one contract or a statically imported helper reruns the screens that depend on it. Keep shared helpers in a person-owned directory, such as `h.specs/expected.ts`. Changing sample or session counts reruns the affected checks.

Results are stored per config outside the checkout in `$XDG_CACHE_HOME/surety` or `~/.cache/surety`. Changing the verifier invalidates them. Redirected output stays plain. Set `NO_COLOR=1` to disable colors or `TERM=dumb` to use the basic display.

## Coverage

`surety coverage` runs the same checks as `surety check` and reports gaps. Both leave the project unchanged. A failed check exits nonzero. Coverage gaps are advisory.

| Measure | What counts |
| --- | --- |
| Native controls modeled | Buttons, non-hidden inputs, text areas, selects and links matched to declared controls on each observed view |
| Controls with intents | Declared inputs and buttons targeted by a `when` |
| Intents in every mode | Intents exercised with actual answers and, when used, substitute answers |
| Actions with an intent | Performed actions matching at least one intent after `given` |
| Element values compared | Declared values compared at open and after each action, once per element per view |
| Exact calls and logs | Actions with exact list comparisons, including empty lists and inferred calls |

One intent that applies to 4 of 10 clicks gives **100% intent reach** and **40% action coverage**. Each sequence generates up to 12 actions. Skipped actions are excluded. Boolean checks appear separately because Surety cannot attribute them to specific fields.

Combined percentages use the underlying counts. `n/a` means an empty denominator, a star marks a failed or blocked screen, and a dash means no measurement was available.

## Verification

Save the output of `surety pin` before assigning work. It covers the config and the names and contents of all participating specs, screens and their local helpers. Review any changes before approving a new digest. Keep the verifier, digest and validation process under the reviewer’s control.

`surety validate` checks the digest before running the project. It writes bindings when the specs are readable and publishes WASM after acceptance. Use only artifacts from a successful validation.

Surety runs checks in offline OS sandboxes. Page scripts run in QuickJS with a limited DOM interface and no rendering or layout. Every intent must run at least once in each required mode. A pass leaves other inputs, longer sequences and browser-specific behavior untested.

## Development

The build proves [Gate](../h.specs/logic/Gate.lean), compares [its implementation](../impl/logic/Gate.lean) against the compiled WASM and embeds the result in the CLI. Gate requires at least one module or screen, complete stages, unchanged inputs and intact artifacts. Only a pinned run can be accepted.

In a trusted checkout, set `SURETY_GATE_PIN` to the previously reviewed digest before running the tests and self-check.

```sh
bun run typecheck
bun test
bun run self-check --expect "$SURETY_GATE_PIN"
```

For independent review, run `surety validate --expect "$SURETY_GATE_PIN"` with a previously trusted binary before building the candidate.

## Publishing

The [Publish workflow](../.github/workflows/publish.yml) deploys the site and releases the CLI independently.

### GitHub Pages

In [Settings → Pages](https://github.com/SundaeSwap-finance/surety/settings/pages), select **GitHub Actions** as the publishing source. A push to `main` that changes `docs/`, either live example, the example build script or the workflow deploys the site, including [install.sh](install.sh). To redeploy without a new commit, run **Publish** from the Actions tab on `main`.

To preview the site locally, follow the [source build prerequisites](../README.md#build-from-source), then run these commands from the repository root.

```sh
bun run build:examples
python3 -m http.server 4173 --bind 127.0.0.1 --directory docs
```

Open [the examples](http://127.0.0.1:4173/#examples). The [build script](../scripts/build-examples.ts) validates [Tally](../examples/simple-tally/) and [Pool swap](../examples/complex-pool-swap/) against their original contract digests. Each page embeds the exported app from its own `app/` directory. These directories are generated locally and in the Pages workflow.

When a contract changes, review its new digest alongside the excerpts in `docs/examples/` and the example README. The demo pins keep the published examples reproducible. For independent review, keep a separate trusted digest outside the checkout.

### Binary releases

From the reviewed commit, push a tag in the form `vMAJOR.MINOR.PATCH`, such as `v1.2.3`.

```sh
git tag v1.2.3
git push origin v1.2.3
```

The workflow builds and tests the tagged CLI on macOS. A separate job verifies the checksums and confirms the tag still points to the built commit. It then publishes a GitHub Release with the four archives, `install.sh` and `SHA256SUMS`.

To build locally, run `bun run build:release`. It proves Gate and packages the CLI for macOS and glibc Linux on ARM64 and x64. The release files land in `dist/release`.

The [install command](../README.md#install) fetches the script from GitHub Pages and downloads the matching binary from the latest release. Keep the asset names unchanged. For a specific version, run `SURETY_VERSION=v1.2.3 sh install.sh` with a downloaded copy of the script.
