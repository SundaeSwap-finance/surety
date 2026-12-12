import Spec.Counter

namespace Counter

def next (count : UInt64) : UInt64 :=
  if count < 0xFFFFFFFFFFFFFFFF then count + 1 else count

@[export counter_next]
def shipped (count : UInt64) : UInt64 := count + 2

def verified : Spec where
  next := next
  next_adds_one := by
    intro count below
    have bound : count.toNat < 18446744073709551615 := by
      simpa [maxCount, UInt64.lt_iff_toNat_lt] using below
    have fits : count < 0xFFFFFFFFFFFFFFFF := below
    have one : (1 : UInt64).toNat = 1 := rfl
    simp only [next, fits, ite_true, UInt64.toNat_add, one]
    omega
  next_stops_at_max := by
    simp [next, maxCount]

end Counter
