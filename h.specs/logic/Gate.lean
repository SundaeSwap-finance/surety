namespace Gate

/-- At least one module or screen is required. Each module needs four successful
    stages. Each screen needs a contract and a run against the single shared site.
    A failed or skipped stage is fatal. -/
def Complete (modules screens bound proven compiled matched declared sites tested
    rejected inputsStable artifactsStable : UInt64) : Prop :=
  (modules ≠ 0 ∨ screens ≠ 0) ∧ bound = modules ∧ proven = modules ∧ compiled = modules ∧ matched = modules ∧
  declared = screens ∧ sites = (if screens = 0 then 0 else 1) ∧ tested = screens ∧
  rejected = 0 ∧ inputsStable = 1 ∧ artifactsStable = 1

structure Spec where
  verdict : (pinned modules screens bound proven compiled matched declared sites tested
    rejected inputsStable artifactsStable : UInt64) → UInt64
  accepted_iff : ∀ pin m s b p c w d site t r i a,
    verdict pin m s b p c w d site t r i a = 2 ↔ pin = 1 ∧ Complete m s b p c w d site t r i a
  preview_iff : ∀ pin m s b p c w d site t r i a,
    verdict pin m s b p c w d site t r i a = 1 ↔ pin = 0 ∧ Complete m s b p c w d site t r i a
  range : ∀ pin m s b p c w d site t r i a, verdict pin m s b p c w d site t r i a ≤ 2

end Gate
