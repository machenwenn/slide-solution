# DESIGN.md — Slide Solution design system

Single source of truth for the visual identity. **Every agent touching any UI
must read this file first** (referenced from `AGENTS.md`). Base reference:
the Quizlet design system (Refero), adapted into our own identity. Stack
remains React 19 / Next.js / **Tailwind CSS v3** — tokens are CSS custom
properties exposed through `tailwind.config.ts`; do NOT migrate to Tailwind v4
during the redesign.

## 1. Philosophy

"Quizlet to work, AhaSlides to present, Kahoot to play." Calm and professional
in the workspace, playful and high-contrast on stage. Three environments, one
design system:

| Environment | Look | Screens |
|---|---|---|
| **Workspace** | light, clean, professional | home, decks, editor, profile |
| **Player** | light, colorful, touch-first | join, answering |
| **Stage** | dark, immersive, high contrast (`data-theme="stage"`) | projector, lobby, leaderboard |

### Workspace content editing

Use familiar PowerPoint-style direct manipulation for content objects. Keep the Slide Solution visual language, typography, spacing and interaction tokens. Show a thin selection outline with eight square resize handles at the corners and edge midpoints. Keep the visible squares at 10 CSS pixels and provide 44 CSS pixel touch targets with accessible alternatives for crowded objects. A single selected V2 object also has a distinct circular rotation handle, a 14 CSS pixel visible circle inside a 44 CSS pixel target, and an accessible numeric angle field with Reset. Rotation controls stay out of collective selections and read-only surfaces.

V2 objects expose six alignment commands and two distribution commands with a visible Slide/Selection target. Invalid distribution explains its disabled state. Pointer movement may show one dashed guide per axis and snap at CSS-pixel thresholds; Alt and an accessible toggle suspend it. Guides remain editor-only and never intercept pointers. Explicit arrangement and completed gestures remain reversible through the existing history.

Content has one main creation action and a secondary Layouts action with five canonical starting points. Empty zones show small, localized editing invitations simultaneously, never fake persisted text. Activating an empty V2 text zone places a visible text cursor directly on the slide. Desktop creation focuses the title; mobile waits for the first touch. Invitations disappear during editing and return if the zone remains empty. They never appear in thumbnails, player views, projection, exports, or other reading surfaces.

Content authoring has one explicit write capability, separate from media import and association. New creation and active persistence use only canonical V2. When Content writes are enabled, text, layouts, and empty image zones remain editable without media while all references are null. Documents with non-null media references also require the media capability. Explicit Content read-only always wins. Disabled controls explain whether Content or media activation is required; no document-version flag is exposed as a product concept.

Opening a ready V1 document shows its canonical V2 projection without writing; only the first explicit data edit persists that projection, and history remains canonical. Until that edit, the source V1 media capability remains required. Classic content and review sources are read-only in both the stage and the right panel, with a localized fidelity diagnostic and no conversion controls. Structural restoration still uses the raw source. Candidate geometry is a characterization aid, not a claim of classic-layout equivalence.

Let the selection outline and handles extend beyond the slide into the available editing workspace. Keep navigation, toolbars and dialogs usable. Clip slide artwork to the presentation frame. Never render editing controls in thumbnails, player views or projection. Preserve keyboard access, reversible gestures and predictable selection across slide changes. See `apps/web/src/components/content-graphic/gestures/README.md` for the gesture contract.

A primary click or short touch on the workspace background outside the slide clears single and collective selections without changing the active slide, document or history. Object gestures, portals, handles, panels, menus and dialogs never count as background clicks. A second background click is a no-op. Text entry and IME composition keep their existing commit and Escape behavior.

The rotation circle, its 44 CSS pixel target and its SVG connector share the rotated north normal within 0.5 CSS pixels. The visible circle remains 14 CSS pixels, fractional coordinates are preserved, and the one-pixel connector is centered on its axis rather than rotated around a corner.

## 2. Palette (semantic tokens)

Defined as RGB triplets in `globals.css :root`, switched per environment.

| Token | Workspace | Stage (`data-theme="stage"`) | Use |
|---|---|---|---|
| `--color-canvas` | `#F6F7FB` | `#10132B` | page background |
| `--color-surface` | `#FFFFFF` | `#1B2044` | cards, panels |
| `--color-surface-muted` | `#EEF0F8` | `#282F59` | secondary zones |
| `--color-ink` | `#282E3E` | `#FFFFFF` | primary text |
| `--color-ink-muted` | `#586380` | `#C4CAE6` | secondary text |
| `--color-line` | `#D9DDE8` | dark variant | **decorative only** (1.36:1) |
| `--color-line-strong` | `#75809A` | `#75809A` | functional borders |
| `--color-primary` | `#4255FF` | `#94A0FF` | primary action, links |
| `--color-primary-hover` / `-active` | `#3345DB` / `#2838BB` | lighter | button states |
| `--color-primary-soft` | `#EDEFFF` | `#282F59` | selection, tints |
| `--color-success` | `#157347` | — | validation |
| `--color-danger` | `#C52D46` | — | errors, delete |
| `--color-warning` | `#915500` | — | warnings |
| `--color-on-primary` | `#FFFFFF` | `#10132B` | text and icons on primary, danger and success fills |
| `--color-accent` | `#7C3AED` | inherited | secondary brand-gradient accent |
| `--color-scrim` | `#000000` | `#000000` | dialog and drawer overlays, used with alpha |

Contrast: `#4255FF` on white ≈ 5.28:1 (OK for text). `#D9DDE8` on white is
1.36:1 — never use it for a functional border, only decoration.

**Answer colors (fixed order, never change across editor/preview/host/
projector/player):** A `#F5B82E` triangle, B `#3973E8` diamond, C `#20A678`
circle, D `#E95069` square (light variants for fills). Polls with >4 options
extend with letters E–H. Every answer is identifiable by letter + shape +
color; color alone never signals correctness.

## 3. Typography

**DM Sans** (self-hosted woff2 in `apps/web/public/fonts/`, `@font-face` in
`globals.css`, latin subset only — CJK falls back to PingFang SC / Hiragino /
Microsoft YaHei). Never load fonts from a remote host. Tabular figures for
scores, PINs and timers (`font-variant-numeric: tabular-nums`).

| Role | Size | Weight |
|---|---:|---:|
| caption | 12px | 500 |
| body-sm | 14px | 400 |
| body | 16px | 400 |
| button | 16px | 600 |
| card title | 18px | 600 |
| subtitle | 22px | 600 |
| page title | 32px | 700 |
| hero | 48–64px | 700 |
| projector question | 40–72px (`clamp()`) | 700 |
| projector PIN | 80–144px (`clamp()`) | 700 |

## 4. Spacing, radii, shadows

Spacing uses a 4px base: `4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48 / 64 / 80`.
Use 8px between icon and label, 12px between linked controls, 16px between
form groups, and 24–32px between sections. General pages use 16px side margins
on mobile and 32px on desktop. The editor and grid use 16px then 24px. Inspectors
use 16px padding and standard cards 24px. Avoid nested padding compensation and
negative margins.

Radii are 12px for controls, 16px for standard cards, 24px for large dialogs,
and pill for primary actions. `rounded-stage` is a dedicated **2px maximum**
for the central slide frame and its visible thumbnails in every slide type.
It does not change application cards. The inner slide remains 16:9 with no
added content padding and at most one discrete 1px border. Fullscreen projection
keeps square corners.

Shadows are reserved for genuinely floating surfaces through `--shadow-raised`.
Static cards, headers, docks and the slide frame use structural borders instead.
Never stack shadows or retain a default card shadow.

### Editor workspace and slide navigators

The editor header remains 64px high with 16px between columns. From 1200px,
the columns are `clamp(220px, 17vw, 280px) minmax(0, 1fr) clamp(320px, 26vw, 400px)`.
From 900–1199px the slides stay in a drawer; below 900px the dedicated mobile
view remains active. Local scrolling, selection and the single active browser
view are preserved across thresholds. Canvas space is checked at 1366×768.

In the slide list, the `li` itself is the thumbnail rectangle: `min(100%, 192px)`
wide with a 16:9 ratio, centered, without padding or a second action row. The
selection button and preview fill 100% of its width and height. Use 192×108px
in the column, drawer and mobile view when space allows, shrink proportionally
below 192px, and never stretch a thumbnail to the phone width. Items have 8px
separation and inset selection/focus rings that do not change geometry or clip
against the scrollbar. Number, warnings and timers are discrete overlays.
Actions stay outside the selection button in the DOM; their compact menu is
portaled so it can extend beyond the item. Dragging, keyboard alternatives and
move/delete commands keep their existing behavior.

Grid View keeps its own fluid columns, normally four to five on large screens,
and never inherits the list's fixed 192px width. Its animation, reduced-motion
behavior, two-dimensional ordering, explicit close and immediate return to the
editor are preserved.

## 5. Components (in `packages/ui`)

Build incrementally; components stay free of Socket.IO/Prisma/business logic.

- Actions: `Button` (variants primary/secondary/outline/ghost/destructive/
  success; sizes sm 36 / md 44 / lg 52px; states normal/hover/active/
  focus-visible/disabled/loading — loading keeps its size), `IconButton` and
  the server-safe `buttonClassName()` helper for Link-rendered actions. Action
  touch targets remain at least 44px, including compact controls.
- Forms: `Input`, `Textarea`, `Select` and `Field`, with compact 36px and
  standard 44px sizes, native attributes, accessible names and React 19 refs.
- Structure: `Card` and `Panel` with explicit `none` / 16px / 24px / 32px
  padding, plus `Dialog`, `DialogHeader`, `DialogBody` and `DialogFooter`.
  Focus trapping, Escape and focus restoration remain with the dialog owner;
  native media dialogs keep their existing modal behavior. Navigation: `Sidebar`, `Tabs`,
  `DropdownMenu`. Feedback: `Toast`, `Alert`, `Badge`, `Skeleton`. Windows:
  `ConfirmDialog`, `Drawer`. Presentation: `SlideCanvas`,
  `AnswerCard`, `Timer`. Participants: `Avatar`, `ParticipantChip`,
  `ParticipantCount`. Results: `ResultBar`, `ScoreDisplay`, `LeaderboardRow`.

## 6. Projector ("stage") rules

Dark theme via `[data-theme="stage"]` on the projector root. PIN is always
rendered plainly — never scrambled/decrypted animation (late joiners must read
it instantly). The countdown is always server-synced — no `CountUp` on the
timer. Background effects (Aurora, DotGrid…) only on lobby/podium, tested on
modest hardware; pause decorative effects when the tab is hidden; respect
`prefers-reduced-motion`.

## 7. Player rules

Touch-first: every drag&drop interaction must have a tap alternative and a
keyboard alternative (see `matchpairs` / `correctorder`). Tactile targets ≥
44px. No heavy WebGL on phones. Never show success before the server ack; no
double submit while a request is in flight.

## 8. Animations

Prefer `transform` + `opacity`; never delay a business action for an animation.
Durations: press 80ms, hover 120ms, select 150ms, menu 180ms, modal 220ms,
panel 200ms, participant join 250ms, slide change 250–350ms, results reveal
600–900ms, score 700–1000ms, final celebration 1.5–2.5s. A reconnect during a
reveal must not replay a fake score attribution. React Bits is allowed
selectively (FadeContent, AnimatedContent, CountUp for scores, AnimatedList
for leaderboard/lobby, ClickSpark for reactions) — CSS first when equivalent.

## 9. Accessibility & i18n

WCAG 2.2 AA: text contrast ≥ 4.5:1, visible keyboard focus, full keyboard
navigation, focus trap + restore in modals, `aria-live` for key info, no
hover-only content, no color-only information, `prefers-reduced-motion`
honored, drag&drop alternatives. All UI copy goes through the i18n locale
tables (`en`, `fr`, `de`, `zh-CN`) — never hardcoded strings.

## 10. Performance constraints

Zero runtime external calls (fonts, CDN, analytics) — enforced by
`pnpm audit:external`. Player critical path stays light; lobby with 200
participants must not jank; cap simultaneous reaction animations; keep the
1×200 and 5×40 load tests green. Dynamic-import heavy effects; never add a
Socket.IO message for a purely local animation.

## 11. Do / Don't

- DO use the semantic tokens (`bg-surface`, `text-ink`, `rounded-card`…), not
  raw hex. Use `rounded-stage` for slide frames and thumbnails, not `rounded-card`.
- DO keep one saturated accent (primary) per screen.
- DO keep QR quiet zones pure white (`bg-white`) as a documented scan-contrast
  exception, without rounding the projected slide itself.
- DON'T scramble the PIN, animate the countdown with CountUp, or put heavy
  animated backgrounds on the player.
- DON'T change answer colors' order anywhere.
- DON'T modify scores, lock/reveal rules, timer limits (5–300s), snapshots, or
  the Socket.IO protocol without prior validation.
