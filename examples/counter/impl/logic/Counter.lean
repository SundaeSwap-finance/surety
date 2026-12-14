import Spec.Counter

namespace Counter

@[export counter_next]
def next (count : UInt64) : UInt64 := count + 1

def verified : Spec where
  next := next
  next_adds_one := by intro count; rfl

end Counter
