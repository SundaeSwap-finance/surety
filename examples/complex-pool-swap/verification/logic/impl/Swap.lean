import Spec.Swap

namespace Swap

def valid (value : UInt64) : Bool :=
  decide (0 < value ∧ value ≤ maxUnits)

@[export swap_fee]
def fee (amount : UInt64) : UInt64 :=
  if valid amount then amount * feeBps / basisPoints else 0

@[export swap_quote]
def quote (amount reserveIn reserveOut : UInt64) : UInt64 :=
  if valid amount && (valid reserveIn && valid reserveOut) then
    let net := amount - fee amount
    reserveOut * net / (reserveIn + net)
  else 0

@[export swap_minimum]
def minimum (output slippageBps : UInt64) : UInt64 :=
  if valid output && slippageBps ≤ maxSlippageBps then
    output * (basisPoints - slippageBps) / basisPoints
  else 0

@[export swap_rate]
def rate (amount output : UInt64) : UInt64 :=
  if valid amount && valid output then output * units / amount else 0

@[export swap_impact]
def impact (amount reserveIn : UInt64) : UInt64 :=
  if valid amount && valid reserveIn then
    let net := amount - fee amount
    net * basisPoints / (reserveIn + net)
  else 0

theorem valid_iff {a : UInt64} : valid a = true ↔ supported a := by
  simp [valid, supported]

theorem mul_exact {a b : UInt64} (ha : a ≤ maxUnits) (hb : b ≤ maxUnits) :
    (a * b).toNat = a.toNat * b.toNat := by
  rw [UInt64.toNat_mul]
  apply Nat.mod_eq_of_lt
  exact Nat.lt_of_le_of_lt
    (Nat.mul_le_mul (UInt64.le_iff_toNat_le.mp ha) (UInt64.le_iff_toNat_le.mp hb)) (by decide)

theorem add_exact {a b : UInt64} (ha : a ≤ maxUnits) (hb : b ≤ maxUnits) :
    (a + b).toNat = a.toNat + b.toNat := by
  rw [UInt64.toNat_add]
  apply Nat.mod_eq_of_lt
  exact Nat.lt_of_le_of_lt
    (Nat.add_le_add (UInt64.le_iff_toNat_le.mp ha) (UInt64.le_iff_toNat_le.mp hb)) (by decide)

theorem fee_exact {a : UInt64} (ha : supported a) :
    (fee a).toNat = a.toNat * feeBps.toNat / basisPoints.toNat := by
  rw [fee, ite_eq_left (valid_iff.mpr ha), UInt64.toNat_div, mul_exact ha.2 (by decide)]

theorem fee_le {a : UInt64} (ha : supported a) : fee a ≤ a := by
  rw [UInt64.le_iff_toNat_le, fee_exact ha]
  change a.toNat * 30 / 10000 ≤ a.toNat
  omega

theorem net_le {a : UInt64} (ha : supported a) : a - fee a ≤ maxUnits :=
  UInt64.le_trans (UInt64.sub_le (fee_le ha)) ha.2

theorem quote_exact {a x y : UInt64} (ha : supported a) (hx : supported x) (hy : supported y) :
    let net := a.toNat - (fee a).toNat
    (quote a x y).toNat = y.toNat * net / (x.toNat + net) := by
  simp only [quote, Bool.and_eq_true, valid_iff, ha, hx, hy, and_self, ite_true]
  rw [UInt64.toNat_div, mul_exact hy.2 (net_le ha), add_exact hx.2 (net_le ha),
      UInt64.toNat_sub_of_le _ _ (fee_le ha)]

theorem bounds {a x y : UInt64} (ha : supported a) (hx : supported x) (hy : supported y) :
    let net := a.toNat - (fee a).toNat
    let out := (quote a x y).toNat
    out * (x.toNat + net) ≤ y.toNat * net ∧
      y.toNat * net < (out + 1) * (x.toNat + net) := by
  dsimp only
  rw [quote_exact ha hx hy]
  constructor
  · exact Nat.div_mul_le_self _ _
  · exact (Nat.div_lt_iff_lt_mul (Nat.add_pos_left hx.1 _)).mp (Nat.lt_succ_self _)

theorem preserves_product {a x y : UInt64} (ha : supported a) (hx : supported x) (hy : supported y) :
    x.toNat * y.toNat ≤
      (x.toNat + a.toNat) * (y.toNat - (quote a x y).toNat) := by
  let net := a.toNat - (fee a).toNat
  let out := (quote a x y).toNat
  calc
    x.toNat * y.toNat ≤ (x.toNat + net) * (y.toNat - out) := by
      rw [Nat.mul_sub, Nat.add_mul, Nat.mul_comm net, Nat.mul_comm (x.toNat + net)]
      exact Nat.le_sub_of_add_le (Nat.add_le_add_left (bounds ha hx hy).1 _)
    _ ≤ (x.toNat + a.toNat) * (y.toNat - out) :=
      Nat.mul_le_mul_right _ (Nat.add_le_add_left (Nat.sub_le _ _) _)

def verified : Swap.Spec where
  fee := fee
  fee_floor := fun _ ha => fee_exact ha
  fee_invalid := by
    intro a h
    simp only [fee, valid_iff, h, ite_false]
  quote := quote
  quote_bounds := fun _ _ _ ha hx hy => bounds ha hx hy
  quote_invalid := by
    intro a x y h
    simp only [quote, Bool.and_eq_true, valid_iff, h, ite_false]
  quote_leaves_liquidity := by
    intro a x y ha hx hy
    rw [UInt64.lt_iff_toNat_lt, quote_exact ha hx hy]
    apply (Nat.div_lt_iff_lt_mul (Nat.add_pos_left hx.1 _)).mpr
    exact Nat.mul_lt_mul_of_pos_left (Nat.lt_add_of_pos_left hx.1) hy.1
  quote_preserves_product := fun _ _ _ ha hx hy => preserves_product ha hx hy
  minimum := minimum
  minimum_floor := by
    intro output bps ho hb
    have h : bps ≤ basisPoints := UInt64.le_trans hb (by decide)
    simp only [minimum, Bool.and_eq_true, valid_iff, decide_eq_true_eq, ho, hb, and_self, ite_true]
    rw [UInt64.toNat_div, mul_exact ho.2 (UInt64.le_trans (UInt64.sub_le h) (by decide)),
        UInt64.toNat_sub_of_le _ _ h]
  minimum_invalid := by
    intro output bps h
    simp only [minimum, Bool.and_eq_true, valid_iff, decide_eq_true_eq, h, ite_false]
  rate := rate
  rate_floor := by
    intro a output ha ho
    simp only [rate, Bool.and_eq_true, valid_iff, ha, ho, and_self, ite_true]
    rw [UInt64.toNat_div, mul_exact ho.2 (by decide)]
  rate_invalid := by
    intro a output h
    simp only [rate, Bool.and_eq_true, valid_iff, h, ite_false]
  impact := impact
  impact_floor := by
    intro a x ha hx
    simp only [impact, Bool.and_eq_true, valid_iff, ha, hx, and_self, ite_true]
    rw [UInt64.toNat_div, mul_exact (net_le ha) (by decide), add_exact hx.2 (net_le ha),
        UInt64.toNat_sub_of_le _ _ (fee_le ha)]
  impact_invalid := by
    intro a x h
    simp only [impact, Bool.and_eq_true, valid_iff, h, ite_false]

end Swap
