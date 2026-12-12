# Surety

Surety checks Lean implementations against human-written specs, generates TypeScript bindings and WebAssembly, and tests a built static site against screen contracts.

## Running a check

Run `surety init` in a project to install the rules and starter configuration. Edit `h.surety.toml`, add specs, then run `surety check`. To select another project, use `surety check --config path/to/h.surety.toml`.

Keep project paths under the directory containing the config. Use ordinary files and directories without symlinks. Use a dedicated generated directory and keep specs under an `h.` directory. Omit both `[screens]` and `[site]` for logic-only projects. An enabled spec directory must contain at least one spec.

## Screen contracts

Put one `.ts` or `.tsx` file per screen directly in `screens.specs`. Each exports a `contract` and the filename identifies it in the report. No registry is needed. A [message form](test/fixture/h.specs/screens/messages.ts) at `/` and a [status screen](test/fixture/h.specs/screens/status.ts) at `/status.html` can share one build.

Set `page` to the path to open, defaulting to `/`. Multiple files can target the same page. Each starts fresh and gets its own `screens.runs` sessions. Put controls in the same contract when their interactions matter. Surety validates all contracts before building and runs all screen checks once their shared prerequisites pass. Any failure makes the command fail.

```ts
import { button, defineScreen, input, text } from "../../generated/screen-protocol";

export const contract = defineScreen({
  page: "/",
  elements: {
    count: text(),
    message: input(),
    submit: button(),
  },
  onOpen: { count: "0", message: "" },
  always: {
    "Submit is enabled when the message is nonempty": ({ screen }) => ({
      submit: { enabled: screen.message !== "" },
    }),
  },
  intents: {
    "Typing preserves the message": {
      when: { type: "message" },
      expect: ({ value }) => ({ screen: { message: value }, calls: [], logs: [] }),
    },
    "Submitting a message updates the count and clears the input": {
      given: ({ before }) => before.message !== "",
      when: { click: "submit" },
      expect: ({ before, engine }) => ({
        screen: {
          count: String(engine.counter_next({ count: BigInt(before.count) })),
          message: "",
        },
      }),
    },
  },
});
```

Calling `engine.counter_next` inside `expect` supplies the expected count and requires the page to call that function exactly once with the previous count. If you call the engine several times, Surety checks the entire sequence in order, including repeated calls. Each matching intent checks the same action independently. Calls inside `given`, `onOpen` and `always` only compute values.

Use `text()` for text content, `input()` for a value and `button()` for `{ enabled: boolean }`. Each element name matches a unique `data-testid` unless overridden with `testId`. To narrow the generated input values, use `input({ generate: ({ string }) => string({ maxLength: 20 }) })`.

- `onOpen` checks the initial screen. Each named `always` rule checks it again on load and after each action. Both accept partial screen values or a function of `{ screen, engine, calls, logs }`.
- Each intent describes a `when` action and an optional `given` condition on `{ before, engine }`. An intent that never applies fails the check.
- `expect` accepts an outcome or a function of `{ before, after, engine, calls, logs }`. Typing also supplies `value`. Surety infers the engine functions from the generated logic bindings.
- A supplied `screen` checks only the named elements. Supplied `calls` and `logs` arrays must match exactly, in order. Each call has `name`, `args` and `result`. Each log holds the value passed to `console.log`, or an array for multiple arguments.
- Use `calls: []` to forbid engine calls. Omit `calls` and leave the engine unused in `expect` to allow any calls. If you supply both an explicit list and engine calls in `expect`, both must match the page.
- Use synchronous functions. A rule or expectation may return a boolean for a custom check, such as `expect: ({ before, after }) => after.message.length <= before.message.length`.

### Migrating contracts

Replace `defineElements` and `ComponentContract` with `defineScreen`. Move `when: "opened"` and `when: "always"` into `onOpen` and `always`. Rename `typed` generators to `generate`, `clicked` and `typed` triggers to `click` and `type`, and `then` to `expect`. Use `screen` for displayed values and `logs` for `console.log` output. Read button availability through `.enabled`. Run `surety check` to refresh the generated protocol.

## Interpreting a pass

Lean checks the properties stated in each spec. Surety replays the implementation declarations with `leanchecker`, audits their axioms, and checks that each exported function is the one supplied to `verified`. People still need to review the properties and assumptions.

WASM comparisons and screen checks use sampling. The defaults are 10,000 inputs per export and 1,000 sessions per screen. Set `logic.samples` and `screens.runs` to positive integers to adjust them. Screen checks substitute deterministic responses for the engine, exercise every intent at least once, and check the calls and results described by the contract. They cannot establish behavior for every input, browser, or user interaction. Only use generated files from a successful check.

## Trust and isolation

Run checks only on projects you trust to execute with your account's permissions. Surety loads TypeScript contracts in the CLI, compiles Lean sources, runs the configured shell command, and evaluates site JavaScript in a child process. [Happy DOM documents the limits of JavaScript isolation](https://github.com/capricorn86/happy-dom/wiki/JavaScript-Evaluation-Warning). File checks and WASM fingerprints help catch accidental substitutions. Code with the same operating system privileges can interfere with the check.

For unfamiliar projects, run the entire checkout in a disposable, isolated environment without secrets, host mounts, or access to sensitive networks. Review the inputs separately.

## Development

Use Bun and the Lean toolchain in [the starter config](src/init/starter.toml) with `lean` and `lake` on the path.

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun run build
```

The build writes `dist/surety`. Tests build the browser helper and use temporary projects.
