# Try the counter

The [Lean specification](h.specs/logic/Counter.lean) says the next count must equal the current count plus 1. The [screen contract](h.specs/screens/counter.ts) says a click must call that function and display its result.

[Install Surety](../../README.md#install), then run these commands from the root of a Surety checkout. The first command inside the example installs any missing tools for its checks, including Lean.

```sh
cd examples/counter
surety install
surety check
```

All seven checks should pass. [Counter A](site/main.ts) displays the value the function returns.

```ts
output.textContent = String(next);
```

## Try the shortcut

To reproduce Counter B, replace just that line in [site/main.ts](site/main.ts). Keep the function call above it.

```ts
output.textContent = String(count + 1n);
```

Run `surety check` again. The first click still shows 1 in a browser. During a screen test, Surety substitutes a different return value. The page ignores it, so the check fails. The substitute varies between runs.

Restore `String(next)` and rerun the check to see it pass.
