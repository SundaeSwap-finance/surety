namespace Counter

/-- The largest count. The counter stops here instead of wrapping back to zero. -/
def maxCount : UInt64 := 0xFFFFFFFFFFFFFFFF

structure Spec where
  next : (count : UInt64) -> UInt64
  next_adds_one : forall count, count < maxCount -> (next count).toNat = count.toNat + 1
  next_stops_at_max : next maxCount = maxCount
  previous : (count : UInt64) -> UInt64
  previous_removes_one : forall count, count > 0 -> (previous count).toNat = count.toNat - 1
  previous_stops_at_zero : previous 0 = 0

end Counter
