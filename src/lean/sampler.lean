
section SuretyMatch

private def suretyMix (state : UInt64) : UInt64 :=
  let mixed := (state ^^^ (state >>> 30)) * 0xBF58476D1CE4E5B9
  let mixed := (mixed ^^^ (mixed >>> 27)) * 0x94D049BB133111EB
  mixed ^^^ (mixed >>> 31)

/-- Leans towards small values and the edges of the 63-bit and 64-bit ranges,
  where range checks and overflow live. -/
private def suretySample (i : Nat) (state : UInt64) : UInt64 :=
  if i == 0 then 0 else
  if i == 1 then 18446744073709551615 else
  if i == 2 then 1 else
  if i == 3 then 9223372036854775807 else
  if i == 4 then 9223372036854775808 else
  if i == 5 then 18446744073709551614 else
  let value := suretyMix state
  let kind := value % 8
  let pick := value >>> 8
  if kind == 0 then 0
  else if kind <= 2 then 1 + pick % 16
  else if kind <= 4 then 1 + pick % 10000
  else if kind == 5 then pick % 1099511627776
  else if kind == 6 then value >>> 1
  else if pick % 4 == 0 then suretyMix (state ^^^ 0x9E3779B97F4A7C15)
  else if pick % 4 == 1 then (9223372036854775807 : UInt64) - (pick >>> 2) % 4
  else if pick % 4 == 2 then (9223372036854775808 : UInt64) + (pick >>> 2) % 4
  else (18446744073709551615 : UInt64) - (pick >>> 2) % 4

private def suretyStep : UInt64 := 0x9E3779B97F4A7C15

end SuretyMatch
