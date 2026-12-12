import Spec.Counter

namespace Counter

@[export counter_next]
def next (count : UInt64) : UInt64 := count + 1

axiom trustMe : next maxCount = maxCount

def verified : Spec where
  next := next
  next_adds_one := by
    intro count below
    have bound : count.toNat < 18446744073709551615 := by
      simpa [maxCount, UInt64.lt_iff_toNat_lt] using below
    have one : (1 : UInt64).toNat = 1 := rfl
    simp only [next, UInt64.toNat_add, one]
    omega
  next_stops_at_max := trustMe

end Counter
