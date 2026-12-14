namespace Swap

/-- Six decimal places on both assets. The square of the limit fits in UInt64. -/
def units : UInt64 := 1_000_000
def maxUnits : UInt64 := 4_000_000_000
def basisPoints : UInt64 := 10_000
def feeBps : UInt64 := 30
def maxSlippageBps : UInt64 := 500

def supported (value : UInt64) : Prop := 0 < value ∧ value ≤ maxUnits

structure Spec where
  fee : (amount : UInt64) → UInt64
  fee_floor : ∀ amount, supported amount →
    (fee amount).toNat = amount.toNat * feeBps.toNat / basisPoints.toNat
  fee_invalid : ∀ amount, ¬ supported amount → fee amount = 0

  /-- Sundae v4 cp_check_swap. The two bounds select the unique integer output. -/
  quote : (amount reserveIn reserveOut : UInt64) → UInt64
  quote_bounds : ∀ amount x y, supported amount → supported x → supported y →
    let net := amount.toNat - (fee amount).toNat
    let out := (quote amount x y).toNat
    out * (x.toNat + net) ≤ y.toNat * net ∧
      y.toNat * net < (out + 1) * (x.toNat + net)
  quote_invalid : ∀ amount x y, ¬ (supported amount ∧ supported x ∧ supported y) →
    quote amount x y = 0
  quote_leaves_liquidity : ∀ amount x y, supported amount → supported x → supported y →
    quote amount x y < y
  quote_preserves_product : ∀ amount x y, supported amount → supported x → supported y →
    x.toNat * y.toNat ≤
      (x.toNat + amount.toNat) * (y.toNat - (quote amount x y).toNat)

  /-- Gross output limit for one full fill, rounded down in the output asset. -/
  minimum : (output slippageBps : UInt64) → UInt64
  minimum_floor : ∀ output bps, supported output → bps ≤ maxSlippageBps →
    (minimum output bps).toNat =
      output.toNat * (basisPoints.toNat - bps.toNat) / basisPoints.toNat
  minimum_invalid : ∀ output bps, ¬ (supported output ∧ bps ≤ maxSlippageBps) →
    minimum output bps = 0

  /-- Execution rate per whole input token, including the pool fee. -/
  rate : (amount output : UInt64) → UInt64
  rate_floor : ∀ amount output, supported amount → supported output →
    (rate amount output).toNat = output.toNat * units.toNat / amount.toNat
  rate_invalid : ∀ amount output, ¬ (supported amount ∧ supported output) →
    rate amount output = 0

  /-- Curve impact in basis points, excluding fees and output rounding. -/
  impact : (amount reserveIn : UInt64) → UInt64
  impact_floor : ∀ amount x, supported amount → supported x →
    let net := amount.toNat - (fee amount).toNat
    (impact amount x).toNat = net * basisPoints.toNat / (x.toNat + net)
  impact_invalid : ∀ amount x, ¬ (supported amount ∧ supported x) →
    impact amount x = 0

end Swap
