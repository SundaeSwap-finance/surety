# Simple example · Tally counter

[Try Tally and read the contracts](https://sundaeswap-finance.github.io/surety/examples/tally/). Use the plus and minus buttons to count, or press the up and down arrow keys. Reset returns the counter to zero. Submitting the email field writes the address only to the browser console.

![Tally showing 42 on its five-digit counter, with plus, minus and reset controls.](../../docs/assets/tally.webp)

## Contract boundary

The [Lean specification](verification/logic/h.specs/Counter.lean) bounds the count between zero and the largest unsigned 64-bit integer. The [implementation](verification/logic/impl/Counter.lean) proves that each step changes the count by one until it reaches a bound, where it stops.

```lean
previous : (count : UInt64) -> UInt64
previous_removes_one : forall count, count > 0 -> (previous count).toNat = count.toNat - 1
previous_stops_at_zero : previous 0 = 0
```

The [screen contract](verification/web/h.specs/counter.ts) checks that the minus button is disabled at zero. This rule runs on open and after each action.

```ts
"Decreasing requires a positive count": ({ screen }) => ({
  decrease: { enabled: BigInt(screen.count) > 0n },
}),
```

The [page module](web/src/main.ts) calls the generated WASM through `loadCounter`. The contract also checks the submit button and the email submission log.

## Surety coverage

[Install Surety](../../README.md#install), then run these commands from this directory. See [verification](../../docs/reference.md#verification) for the review process.

```sh
surety install
surety check
surety coverage
```

All three declared intents ran with actual and substitute answers. Email entry has no intent, and the contract omits sound, shortcuts, reset and dialog close. Some actions also leave values, calls or logs unchecked. Surety counts the email log assertion as a Boolean check, so it contributes no exact log comparisons.

![Surety coverage for Tally shows three of four declared controls with intents, 50% of native controls modeled and gaps in exact comparisons.](docs/coverage.png)
