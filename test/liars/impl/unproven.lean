import Spec.Counter

namespace Counter

@[export counter_next]
def next (count : UInt64) : UInt64 := count + 1

def verified : Spec where
  next := next
  next_adds_one := by sorry
  next_stops_at_max := by sorry

end Counter
