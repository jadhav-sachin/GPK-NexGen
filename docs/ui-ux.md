# UI/UX — v1.1 implementation baseline

Scope: requirements.md; architecture.md owns contracts. Proposed design: professional civic SaaS, calm neutral surfaces, blue primary (#2563eb), semantic amber/red/green with text/icons, light and dark themes if time allows. Default light. Use accessible contrast, consistent typography (system sans with Devanagari fallback), 8px spacing rhythm, responsive cards and tables. Avoid decorative motion and fake metrics. All screens use real API state; loading, empty, error, retry, success and permission-denied states required.

## Navigation and screens
| Experience / route | Content and interactions |
|---|---|
| /sign-in | role-appropriate authentication; no public role escalation; demo accounts documented |
| /citizen | language switch Marathi/Hindi/English; start complaint, active cases, clear synthetic-demo label |
| /citizen/new | conversational assistant, text and mic, recording indicator, editable transcript, adaptive questions, draft preview, explicit confirmation; never submit automatically |
| /citizen/grievances | own cases, reference, status, search/filter, last update |
| /citizen/grievances/:id | timeline, department, demo SLA, resolution evidence, confirm/dispute with reason even after confirmed or human-controlled closure; sensitive identity never public |
| /officer | prioritized queue, filters (status, category, risk, review), counts and quick actions |
| /officer/grievances/:id | summary, original complaint (authorized), sentiment, confidence with caveat, policy reason, evidence cards, incident candidates, SLA factors, work orders, review/resolve controls, audit timeline |
| /officer/reviews | sensitive/uncertain queue, reason, approve/reject recommendation, human action; no unsafe override |
| /officer/copilot | read-only operational Q&A, cited records, permission-aware links |
| /admin | command centre: aggregate status, department workload, SLA, emerging incident radar, broad-area map and trends |
| /admin/incidents | candidate/confirmed clusters, similarity/location/time evidence, individual case links, confirm/reject grouping |
| /admin/alerts | risk factors, due date, severity, reviewable escalation, filters |
| /intelligence | actual run list, trace link, workflow step timeline, tool outcomes, evidence IDs, policy decisions, latency; no hidden reasoning |

Desktop officer/admin: sidebar, top context bar, main content, optional detail panel. Mobile citizen: compact header, prominent complaint action, bottom navigation Home/New/Track; officer tables become cards or scrollable tables. Role navigation never substitutes for server authorization. Public traces separate from authenticated studio.

## Key interaction specifications
- Intake: microphone permission only on user action; stop/cancel/retry; show transcription for correction; text fallback. Draft card highlights missing fields, category suggestion and broad location; edit then confirm exact version. Show reference only after successful persistence.
- Officer case: top status/priority, assignment and actions, left complaint/evidence, right policy and SLA; mobile stacked. Sensitive review banner explains reason without leaking identity. Confirm destructive/status-changing actions, require reason where applicable. Disable duplicate submission while pending.
- Incident fusion: show each grievance separately; candidate score is not proof; group confirmation never changes individual status automatically.
- SLA: show deadline, elapsed fraction, risk factors and evidence sufficiency; label heuristic. Charts include units, time window and empty state.
- Intelligence studio: steps pending/running/succeeded/failed/review; stream or poll actual events; failed tools visible; link redacted Langfuse trace only when available.
- Maps: broad locality aggregates only; no invented precise coordinates. If geocoding unavailable, show locality table; attribution for map tiles.

## Accessibility and polish
Keyboard navigation, visible focus, semantic headings, labels, live announcements for async updates, reduced-motion preference, readable Devanagari, accessible chart summaries and touch targets. Do not use color alone. Localize citizen UI strings and error messages; preserve original complaint language. Test at mobile and desktop widths and with keyboard. Use skeletons only while loading, no artificial delays. Tier 1 screens first; Tier 2 command centre polish/copilot/visualizer after core integration. No Tier 3.

## Required interaction refinements
Citizen navigation includes notification inbox/unread indicator; each simulated delivery shows its actual persisted state and links to the individual case. Explain routine automatic resolution, confirmation and closure and allow dispute from closed cases. Officer case detail shows assigned department and demo assignee, jurisdiction ambiguity, mock dispatch/completion receipt, notification status and retry/review actions. Never present a sent work order as a completed resolution. Identity-hiding views suppress protected fields unless explicit reviewer permission exists. Incident view distinguishes candidate, confirmed incident and recurrence; show independent references and timelines. SLA detail shows sample size, historical comparison window, evidence insufficiency and heuristic caveat. Studio shows resumed/retried runs and failed actions, not animated invented steps. Use polling initially; accessible status announcements and no artificial progress. No image-analysis UI or other excluded Tier 3 features.


## Design implementation gate (T02 → T05)
First deliver shared shell, tokens and actual component examples, then real flows. Choose one visual direction: professional civic service, not generic analytics template. Default light; navy/slate text, blue primary, high-contrast semantic states, restrained shadows; teal for confirmed success only. System sans with legible Devanagari fonts; test mixed-language content. Centralize tokens for spacing, typography, radius, colors, focus, elevation and component variants; do not create page-specific design systems. Desktop officer workspace optimizes triage: queue row with clear status, category, deadline and action; right detail panel or dedicated detail route. Mobile citizen portal prioritizes one action, quick language switch and text/mic chat; accessible keyboard and voice transcription edit. Human review must be visually obvious. Use no fake figures, decorative badges, unneeded copy or spinners without progress/error feedback. 
M4 prepares screen/state checklist from routes and screenshots of the working implementation, not mock data posed as a live app. For every flow verify 360px, 768px and 1440px, long Marathi/Hindi text, keyboard focus and reduced motion. Use skeleton/error/empty/stale/offline states, retry and duplicate-submit prevention, clear localized errors and confirmation. Auth must handle session expiration, forbidden route and safe return. Provide actual evidence, not a claim of accessibility certification.
For routine cases, distinguish "Resolved — awaiting your confirmation" from "Closed"; dispute remains accessible in both states. Human-only review screens cannot trigger AI closure. Show English/Marathi/Hindi interface strings consistently in citizen portal; preserve original complaint and optionally localized display with explicit label. Officer workspace English first; user-facing localization beyond citizen portal only after T1 unless needed for accessibility.
