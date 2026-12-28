# Screen specifications 1.3

Use the references to understand hierarchy. All data, dates and labels in them are examples. Implement the same components across locales. All eleven references are in visuals/. Their layout instructions below are self-contained.

| Screen | Layout and interaction | Narrow layout / failure | Delivery |
|---|---|---|---|
| Public / | Logo, How it works, Features, FAQ, language, sign in. Left headline “Report a problem. Track every step.” Report and Track actions. Right Indian street illustration with labelled example. Add three steps, capability examples, privacy, FAQ, demo notice and footer. | Actions above illustration. Show connection warning only when useful. | T02u refresh |
| Sign in | Header with folded N and language. 52% left twilight Indian street art with accessible overlay, right centred 440px form. Persistent email/password labels, show password, recovery, full-width sign in and citizen signup. Demo notice below. | Hide artwork before compressing form. Preserve email on error. No staff role selector. | T04/T05b |
| Registration and recovery | Same shell. Provider-backed confirmation and reset flow, resend only where supported. | Generic recovery response and safe expired-link retry. | T04/T05b |
| Citizen home | Profile, language, Report action, pending decisions first, recent status, View all. | Home, Report, My cases, Inbox. Empty state offers Report. | T05b/T09a |
| New grievance | Describe, Review, Submit. Voice or text, editable transcript, follow-up, structured review, confirm exact version, receipt. Replace “Nothing is sent” with “Your grievance is filed only after you confirm.” Explain processing before capture. | Show stop and cancel above keyboard. Denial preserves typing. | T05a–c/T06 |
| Cases and inbox | Filter own cases by status or reference. Show time and department. Inbox opens authorized detail and persists read state. | Reset filters, retry failed reads. Never expose other accounts. | T09a–c |
| Tracking | Back to My cases, title, reference and broad location. Teal panel with resolution version, simulated outcome and receipt. Confirm and Dispute above timeline. Newest events first. Include department, deadline, original report and evidence. | Stack actions full width. Closed version keeps Dispute. Prior decisions remain visible after reopening. | T09a–c |
| Officer queue | Summary filters, priority list, selected preview with factual urgency factors. Use available evidence in place of generated scene. Keep fixed department for single-scope staff. | Stack as cards, preserve selected filters on return. | T09a/T09c |
| Officer and admin detail | Original report where permitted, activity, summary, sentiment, uncertainty, policy, retrieved IDs, incident factors, deadline, work order and next permitted action. | Single column with accessible disclosures. Require reasons for consequential reviews. | T09b/c |
| Admin overview | Rail, scope and date, Open/Unassigned/At risk/Groups, workload and attention links, central queue with review reason and action. Label snapshot time. Show Unassigned in totals. | Stack counts in pairs then one column. Provide table alternative. Zero is distinct from unavailable. | T09b/c |
| Reviews, incidents and alerts | Share staff layout. Compare members before grouping, show separate IDs. Review escalation receipt and acknowledge. Admin can route unknowns. | Scope denied returns safe workspace. Check stale version before retry. | T09b/c,T10,T11 |
| Intelligence | Authorized run list and event detail, evidence, action receipt, duration, approved trace. Completion of a run does not imply resolution. | Vertical event list. Explicit missing or failed step. Advanced visualization after T13. | T12/T12u |
| Account | Avatar menu or settings panel with language, identity, supported recovery, help and sign out. | Close restores focus. Expiry clears private caches. | T04/T05b |

## Handoff corrections
Use one department and policy source. Never copy mock names into the router. A staff role label is informational. The admin Reason column should explain the routing exception, such as ambiguous category. The admin illustration double counts six unassigned cases. For 86 open including six unassigned, assigned departments must total 80. Risk may overlap open cases. Incident counts use a separate unit. Never hardcode this example.
