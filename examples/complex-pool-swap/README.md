# Complex example · Sundae v4 pool swap

[Try the pool swap and read the contracts](https://sundaeswap-finance.github.io/surety/examples/swap/). Enter an amount of ADA or SUNDAE to simulate an exact-input swap against a constant-product pool. All funds are fictional. Reset or reload the page to restore the starting balances and reserves.

![A quote for 10 ADA shows 24.67895 SUNDAE and a minimum of 24.555555 SUNDAE at 0.50% slippage.](../../docs/assets/swap.webp)

| Asset | Pool reserve | Wallet balance |
| --- | ---: | ---: |
| ADA | 1,000 | 100 |
| SUNDAE | 2,500 | 250 |

Both tokens have six decimal places. This fixture uses a 0.30% pool fee and starts at 0.50% slippage. The user can set 0–5% in steps of one basis point. The fixture keeps each asset's total below the Lean spec's limit of four billion atomic units.

## Contract boundary

The [Lean spec](verification/logic/h.specs/Swap.lean) follows Sundae v4 at revision `229df12`. See [cp_check_swap](https://github.com/SundaeSwap-finance/sundae-v4/blob/229df12/lib/modules/cp_check.ak) for the fee and output bounds and [check_fill_ratio](https://github.com/SundaeSwap-finance/sundae-v4/blob/229df12/lib/constraints/swap.ak) for the gross minimum on a full fill. The pool keeps the entire input. Only the input remaining after the rounded-down fee determines the output.

```lean
fee : (amount : UInt64) → UInt64
fee_floor : ∀ amount, supported amount →
  (fee amount).toNat = amount.toNat * feeBps.toNat / basisPoints.toNat
fee_invalid : ∀ amount, ¬ supported amount → fee amount = 0
```

The slippage setting, execution rate and curve impact are widget conventions. This simulation omits partial fills, LP fee budgets, service and network fees, wallet connections and on-chain settlement.

The [screen contract](verification/web/h.specs/swap.ts) defines the controls, displayed values, validation order and exact engine calls. Editing a reviewed quote requires a fresh review. Confirmation uses the reviewed terms once. A fill moves both wallet balances and reserves, so the next quote uses the updated pool. Reset restores the fixture.

For a valid order, `expectQuote` requires the page to call the verified functions in this order.

```ts
const { reserveIn, reserveOut } = reserves(order);
const fee = engine.swap_fee({ amount });
const output = engine.swap_quote({ amount, reserveIn, reserveOut });
const minimum = engine.swap_minimum({ output, slippageBps });
const rate = engine.swap_rate({ amount, output });
const impact = engine.swap_impact({ amount, reserveIn });
```

For example, enter 10 ADA at the initial settings. The fee is 0.03 ADA, the quote is 24.67895 SUNDAE and the minimum is 24.555555 SUNDAE. After confirmation the wallet holds 90 ADA and 274.67895 SUNDAE. The pool holds 1,010 ADA and 2,475.32105 SUNDAE.

## Surety coverage

The [Lean implementation](verification/logic/impl/Swap.lean) proves `Swap.verified : Swap.Spec`. The [page module](web/src/main.ts) loads the generated WASM through `loadSwap`. The [quote and fill logic](web/src/swap.ts) keeps the reviewed terms until the user edits, cancels or confirms.

[Install Surety](../../README.md#install), then run these commands from this directory. See [verification](../../docs/reference.md#verification) for the review process.

```sh
surety install
surety check
surety coverage
```

This run exercised all nine intents with actual and substitute answers. Every sampled action had exact comparisons for engine calls and console logs.

![Surety reported 100% across all seven sampled measures, including 6,577 actions and 205,848 element values.](docs/coverage.png)
