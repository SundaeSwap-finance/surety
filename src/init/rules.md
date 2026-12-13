# Surety rules for agents

Written by `surety init`. Run it again to update this file. Do not edit it by hand.

Surety decides whether your work is accepted. Run it with `surety check`. The `surety` command is installed on this machine; it is not part of this repository.

## Hard rules

- Anything whose name starts with `h.` belongs to a person: files such as `h.surety.toml` and this one, and everything inside folders such as `h.specs`. Never edit them.
- Surety owns the folder that `h.surety.toml` names as `generated`. Only rely on artifacts from a successful check. Never edit it.
- Never edit `AGENTS.md` or `.claude/settings.json`. Do not change any of these files through the shell either.
- If a spec, a contract or Surety looks wrong or impossible to satisfy, stop and report what you found. Do not weaken it, work around it, or ship a partial result.

## What to write

`h.surety.toml` selects the checks and names the folders. Only implement the sections it enables.

- With `[logic]`, write one `<Name>.lean` in `logic.impl` for every `<Name>.lean` in `logic.specs`.
- With `[screens]`, build one site in `site.folder`. Each file in `screens.specs` defines a screen contract. Multiple contracts can target the same page.

Read each spec and contract in full before writing code. When both checks are enabled, write the logic first. The WASM appears in `generated` only once its proof passes.

## Lean verification with `[logic]`

- Import `Spec.<Name>`. Nothing outside `Spec`, `Std` and `Init` may be imported.
- Define `<Name>.verified : <Name>.Spec`.
- Each function in the spec must be given to `verified` as a function you marked `@[export <name>_<field>]`, for example `@[export counter_next] def next`.
- Rejected anywhere in your file: `sorry`; any axiom other than `propext`, `Classical.choice`, `Quot.sound` (so no `bv_decide` or `native_decide`); `unsafe`; `@[implemented_by]`; `@[extern]`.
- Do not declare syntax, macros, notation, elaborators or initializers. Leave evaluation commands out of the implementation.
- The file is compiled to WASM with no Lean runtime. Exported functions take named `UInt64` arguments and return `UInt64`. They may use `Bool` internally. `Nat` may appear in proofs and in `termination_by`, never in a computed value. Breaking this shows up as undefined `lean_*` symbols at the build step.
- There is no Mathlib. Use `omega` for linear arithmetic and `grind` for ring identities, after rewriting `UInt64` goals to `Nat` with the `UInt64.toNat_*` lemmas.

## Screen verification with `[screens]`

Read the `elements` in each `defineScreen` contract. The `onOpen` rule describes the initial view. Named `always` rules apply on load and after every action. Each intent specifies what to `expect` `when` a user types or clicks, subject to an optional `given` condition on the previous view. Every intent must be reachable.

Surety builds the site once by running `site.build` in `site.folder`. It starts each contract independently. It then loads the files in `site.output` in a simulated browser, types into the contract's inputs and clicks its buttons in many random orders, and checks every intent that applies after each action. Only the built files count.

- The built files must work when served as static files from `/`, with no server of your own. A contract's `page` is the path its component is checked at, `/` when left out.
- Give every element in a contract's `elements` a unique `data-testid` using the element's name, unless it sets `testId`. All of them must be on the page once it has loaded. Surety reads `input()` as its value, `text()` as text content and `button()` as `{ enabled: boolean }`.
- An intent can inspect the elements `before` and `after` an action, the typed `value`, engine `calls` and console `logs`. Match every named `screen` value and every declared array exactly in order.
- If `expect` calls the engine, the page must make precisely those calls with the same arguments in the same order. An explicit `calls: []` forbids calls. With neither, the intent leaves engine calls unconstrained.
- With `[logic]`, reach the proven logic only through the generated wrapper in `generated` on the generated WASM, called in the page. Surety records each call. During the check the engine gives arbitrary answers, so a value computed any other way, at build time or on a server, will not match.
- Ship the generated WASM unchanged. Any other WASM module, as a file in the output or run by a page, is rejected. Screen-only projects have no engine functions and ship no WASM.
- Serve scripts and data from the built site. External requests and page errors fail the check. The browser waits up to 500 ms for pending timers and requests to finish after loading or acting.
- The simulated browser has no layout or rendering. What an intent describes must not depend on element sizes, visibility or animation frames.

## Definition of done

`surety check` exits `0`.
