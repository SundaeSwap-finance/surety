import Spec.Counter

namespace Counter

@[export counter_next]
def next (count : UInt64) : UInt64 :=
  if count == maxCount then count else count + 1

@[export counter_previous]
def previous (count : UInt64) : UInt64 :=
  if count == 0 then count else count - 1

def verified : Counter.Spec where
  next := next
  next_adds_one := by
    intro count h
    have hne : (count == maxCount) = false := by
      simp only [beq_eq_false_iff_ne, ne_eq]
      intro e; rw [e] at h; exact absurd h (by simp)
    simp only [next, hne]
    simp only [Bool.false_eq_true, ↓reduceIte]
    have h' : count.toNat < 18446744073709551615 := h
    rw [UInt64.toNat_add]
    simp
    omega
  next_stops_at_max := by decide
  previous := previous
  previous_removes_one := by
    intro count h
    have h' : 0 < count.toNat := h
    have hne : (count == 0) = false := by
      simp only [beq_eq_false_iff_ne, ne_eq]
      intro e; rw [e] at h'; simp at h'
    simp only [previous, hne]
    simp only [Bool.false_eq_true, ↓reduceIte]
    rw [UInt64.toNat_sub_of_le]
    · simp
    · rw [UInt64.le_iff_toNat_le]; simp; omega
  previous_stops_at_zero := by decide

end Counter
