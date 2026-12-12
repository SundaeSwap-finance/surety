# Surety

Define a one-screen site's behavior in **two short files**. You describe the logic in Lean and the user interactions in TypeScript. A coding agent builds the site, and Surety checks its work against both contracts.

## A simple counter

Run `surety init` in an empty project. Keep the default settings and add these two files.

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
        return { screen: { count: String(next) } };
      },
    },
  },
});
```

### Hand it to your coding agent

> Implement the counter and its site from the contracts in `h.specs`. Run `surety check` and fix any failures in the implementation.

Lean verifies the counter logic for every input. Surety generates TypeScript bindings and WebAssembly, builds the site, and tests it in sampled sessions.

The call to `engine.counter_next` in `expect` tells Surety to check that the page calls the function exactly once with the previous count and displays its result. During screen tests, Surety substitutes different return values to catch pages that just add one in JavaScript.

## Project settings

`surety init` installs the agent rules and a [starter configuration](src/init/starter.toml). Edit `h.surety.toml` to change paths or the build command. To check another project, use `surety check --config path/to/h.surety.toml`.

Keep project paths under the directory containing the config. Use ordinary files and directories without symlinks. Use a dedicated generated directory and keep specs under an `h.` directory. Omit both `[screens]` and `[site]` for logic-only projects. An enabled spec directory must contain at least one spec.

## Screen contracts

Put one `.ts` or `.tsx` file per screen directly in `screens.specs`. Each exports a `contract` and the filename identifies it in the report. No registry is needed. A [message form](test/fixture/h.specs/screens/messages.ts) at `/` and a [status screen](test/fixture/h.specs/screens/status.ts) at `/status.html` can share one build.

Set `page` to the path to open, defaulting to `/`. Multiple files can target the same page. Each starts fresh and gets its own `screens.runs` sessions. Put controls in the same contract when their interactions matter. Surety validates all contracts before building and runs all screen checks once their shared prerequisites pass. Any failure makes the command fail.

Use `text()` for text content, `input()` for a value and `button()` for `{ enabled: boolean }`. Each element name matches a unique `data-testid` unless overridden with `testId`. To narrow the generated input values, use `input({ generate: ({ string }) => string({ maxLength: 20 }) })`.

- `onOpen` checks the initial screen. Each named `always` rule checks it again on load and after each action. Both accept partial screen values or a function of `{ screen, engine, calls, logs }`.
- Each intent describes a `when` action and an optional `given` condition on `{ before, engine }`. An intent that never applies fails the check.
- `expect` accepts an outcome or a function of `{ before, after, engine, calls, logs }`. Typing also supplies `value`. Surety infers the engine functions from the generated logic bindings.
- If you call the engine several times in `expect`, Surety checks the entire sequence in order, including repeated calls. Each matching intent checks the same action independently. Calls inside `given`, `onOpen` and `always` only compute values.
- A supplied `screen` checks only the named elements. Supplied `calls` and `logs` arrays must match exactly, in order. Each call has `name`, `args` and `result`. Each log holds the value passed to `console.log`, or an array for multiple arguments.
- Use `calls: []` to forbid engine calls. Omit `calls` and leave the engine unused in `expect` to allow any calls. If you supply both an explicit list and engine calls in `expect`, both must match the page.
- Use synchronous functions. A rule or expectation may return a boolean for a custom check, such as `expect: ({ before, after }) => after.message.length <= before.message.length`.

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
