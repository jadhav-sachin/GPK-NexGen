# User journeys | 1.4

## Report and track · R01–04, R09–12, R19
From public Report, `/sign-in` and `/sign-up` open modes of the same unified auth panel (`<= 440px`, no side photography). Switching modes updates the URL, supports browser Back, preserves safe `?returnTo=...`, resets password fields, and renders only the active form. Sign-in redirects to an allowlisted role route; staff roles resolve server-side only. Track opens the citizen's own list. A citizen types or explicitly starts voice. Offer stop, cancel, correction and text when permission fails. Ask only for missing facts. Preserve source wording. Review the structured draft and allow edits. A changed draft requires fresh confirmation. Only explicit confirmation creates a grievance. On timeout reconcile by the same idempotency key. Show a reference after persistence, then assignment only with a receipt. Back, reload and retry must preserve a single case. Never store sensitive drafts in unprotected browser storage.

## Dispatch and review · R03–05, R08–11, R14–16
Evaluate current master flags before every mutation. Unknown department goes to central review. Sensitive, identity-hiding, uncertain or conflicting evidence requires human review. Hide protected data in list, detail, logs and traces. Rejecting a recommendation preserves the complaint. A failed dispatch shows pending/review and an auditable recovery path. A successful dispatch alone leaves the case assigned.

## Resolution · R11–13
After verified simulated completion show the current resolution version and receipt. Ask whether the citizen accepts the outcome. Eligible confirmation can close. Sensitive closure requires a human. Keep Dispute available after closure. Disputing the same version reopens once and preserves both decisions. On 409 reload the current version and ask again. Notify only authorized recipients.

## Operations · R06–08, R14–16, R20
Officer filters queue, opens evidence, acts with a reason, returns to the same filter. Compare semantic, locality and time evidence before grouping. Each citizen retains a separate ID and updates. Review risk factors, deadline, sample size and recurrence before acknowledging an alert. Acknowledgment differs from simulated escalation. Admin selects a department or reviews unassigned cases. Authorized staff can follow a case into its redacted run. Expose only vetted synthetic public traces.

## Rehearsal
Try fresh Marathi voice input, a Hindi ambiguous report and a sensitive English report. Ask a new user to correct an address, locate the receipt, dispute after confirmation and explain what the department actually did. Record first wrong turn, completion, assistance and device. Repeat after fixes.
