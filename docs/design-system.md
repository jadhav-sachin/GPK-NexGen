# Nivaran OS | Design system 1.4

Restrained Civic Modern visual direction for T02u refresh. Preserve the existing original `nivaran.webp` mark verbatim everywhere; never redesign, recolor, vectorize-simplify, or replace it. Keep the public landing page concise and free of false official affiliation. Authentication uses a single centered white card (`<= 440px`) on `#FAF9FC` with **no side photography or background images**. Legacy `docs/visuals/` captures and UI02B mockups are retired as visual design targets (removed from active source; recoverable from Git history/archive). Route contracts, permission rules, and real API data always take precedence over visual mockups.

## Shared tokens
| Role | Value | Use |
|---|---|---|
| Canvas / surface / subtle | `#FAF9FC` / `#FFFFFF` / `#F4F0F9` | Page ground, elevated cards, muted containers |
| Ink / secondary | `#1B1232` / `#625B72` | Primary and supporting text |
| Action / hover / tint | `#6426B5` / `#501896` / `#F1E9FF` | Primary actions, focus rings, active selections |
| Border / field edge | `#E3DDEC` / `#928B9E` | Hairline rules and interactive field boundaries |
| Success / warning / danger / info | `#086656` (`#E6F4F1`) / `#9A5B00` (`#FEF3C7`) / `#BA1A1A` (`#FFDAD6`) / `#1D4ED8` (`#DBEAFE`) | Semantic status labels and icons distinct from brand purple |

Use shared `--nv-*` CSS variables inside `apps/web/src/style.css`. Pair **Inter** (Latin UI, tabular numerals) with **Noto Sans Devanagari** (Hindi and Marathi) at generous line heights (`1.5–1.65`) so Devanagari matras never clip. Field and standard button radius `8px`, panel radius `12–16px`, hairline `1px solid #E3DDEC` borders, restrained plum-tinted shadow (`rgba(27, 18, 50, 0.06)`). Use a single icon family (Lucide). Avoid AI sparkle flourishes, decorative stats, excessive glassmorphism, or repeated demo footers on auth routes.

## Layout
Below `768px` use `16px` gutters, single-column flow, and `44px+` touch targets. Support safe areas, software keyboards, long Hindi/Marathi words, and `200%` zoom. Keep the language control accessible on every viewport. At `768px+` use `24px` gutters; at `1024px+` support desktop workspaces within `1280px` max content (or full-bleed staff sidebar when staff routes are implemented). Keep auth and single-focus forms within `440px`.

## Interaction contract
Reuse `BrandMark`, `LocaleMenu`, `StatePanel`, `CasePanel`, and shared native form/segmented controls across routes. Every status label includes text and icon. Use visible `2px` primary focus ring with offset (`:focus-visible`), move focus to the first invalid field or active heading, announce live status once, and preserve widths while pending. Motion is brief (`120–220ms`) and respects `prefers-reduced-motion`. Never add fake progress, explanatory subtitles on auth cards, or hardcoded UI copy outside the `en`/`hi`/`mr` dictionaries.
