import Spec.Gate

namespace Gate

@[export gate_verdict]
def verdict (pinned modules screens bound proven compiled matched declared sites tested
    rejected inputsStable artifactsStable : UInt64) : UInt64 :=
  if (modules ≠ 0 ∨ screens ≠ 0) ∧ bound = modules ∧ proven = modules ∧ compiled = modules ∧ matched = modules ∧
      declared = screens ∧ sites = (if screens = 0 then 0 else 1) ∧ tested = screens ∧
      rejected = 0 ∧ inputsStable = 1 ∧ artifactsStable = 1 then
    if pinned = 1 then 2 else if pinned = 0 then 1 else 0
  else 0

def verified : Spec where
  verdict := verdict
  accepted_iff := by
    intros
    unfold verdict Complete
    grind
  preview_iff := by
    intros
    unfold verdict Complete
    grind
  range := by
    intros
    unfold verdict
    repeat' split
    all_goals decide

end Gate
