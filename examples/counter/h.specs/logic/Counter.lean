structure Counter.Spec where
  next : (count : UInt64) → UInt64
  next_adds_one : ∀ count, next count = count + 1
