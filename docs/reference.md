# Surety reference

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

Keep these directories separate and relative to the project. Put specs under an `h.` directory. Use regular files without links. For logic-only projects, omit both `[screens]` and `[site]`.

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

Save the output of `surety pin` before assigning work. It covers the config and the names and contents of all participating specs and screens. Review any changes before approving a new digest. Keep the verifier, digest and validation process under the reviewer’s control.

`surety validate` checks the digest before running the project. It writes bindings when the specs are readable and publishes WASM after acceptance. Use only artifacts from a successful validation.

Surety runs checks in offline OS sandboxes. Page scripts run in QuickJS with a limited DOM interface and no rendering or layout. Every intent must run at least once in each required mode. A pass leaves other inputs, longer sequences and browser-specific behavior untested.

## Development

The build proves [Gate](../h.specs/logic/Gate.lean), compares [its implementation](../impl/logic/Gate.lean) against the compiled WASM and embeds the result in the CLI. Gate requires complete stages, unchanged inputs and intact artifacts. Only a pinned run can be accepted.

In a trusted checkout, set `SURETY_GATE_PIN` to the previously reviewed digest before running the tests and self-check.

```sh
bun run typecheck
bun test
bun run self-check --expect "$SURETY_GATE_PIN"
```

For independent review, run `surety validate --expect "$SURETY_GATE_PIN"` with a previously trusted binary before building the candidate.
