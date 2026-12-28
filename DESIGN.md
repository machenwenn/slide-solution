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
| **Projector** | light product theme, full-screen, readability-first | projector, lobby, leaderboard |

### Workspace content editing

Use familiar PowerPoint-style direct manipulation for content objects. Keep the Slide Solution visual language, typography, spacing and interaction tokens. Show a thin selection outline with eight square resize handles at the corners and edge midpoints. Keep the visible squares at 10 CSS pixels and provide 44 CSS pixel touch targets with accessible alternatives for crowded objects. A single selected V2 object also has a distinct circular rotation handle, a 14 CSS pixel visible circle inside a 44 CSS pixel target, and an accessible numeric angle field with Reset. Rotation controls stay out of collective selections and read-only surfaces.

V2 objects expose six alignment commands and two distribution commands with a visible Slide/Selection target. Invalid distribution explains its disabled state. Pointer movement may show one dashed guide per axis and snap at CSS-pixel thresholds; Alt and an accessible toggle suspend it. Guides remain editor-only and never intercept pointers. Explicit arrangement and completed gestures remain reversible through the existing history.

Content has one main creation action and a secondary Layouts action with five canonical starting points. Empty zones show small, localized editing invitations simultaneously, never fake persisted text. Activating an empty V2 text zone places a visible text cursor directly on the slide. Desktop creation focuses the title; mobile waits for the first touch. Invitations disappear during editing and return if the zone remains empty. They never appear in thumbnails, player views, projection, exports, or other reading surfaces.

Content authoring has one explicit write capability, separate from media import and association. New creation and active persistence use only canonical V2. When Content writes are enabled, text, layouts, and empty image zones remain editable without media while all references are null. Documents with non-null media references also require the media capability. Explicit Content read-only always wins. Disabled controls explain whether Content or media activation is required; no document-version flag is exposed as a product concept.

Opening a ready V1 document shows its canonical V2 projection without writing; only the first explicit data edit persists that projection, and history remains canonical. Until that edit, the source V1 media capability remains required. Classic content and review sources are read-only in both the stage and the right panel, with a localized fidelity diagnostic and no conversion controls. Structural restoration still uses the raw source. Candidate geometry is a characterization aid, not a claim of classic-layout equivalence.

Let the selection outline and handles extend beyond the slide into the available editing workspace. Keep navigation, toolbars and dialogs usable. Clip slide artwork to the presentation frame. Never render editing controls in thumbnails, player views or projection. Preserve keyboard access, reversible gestures and predictable selection across slide changes. See `apps/web/src/components/content-graphic/gestures/README.md` for the gesture contract.

## 2. Palette (semantic tokens)

Defined as RGB triplets in `globals.css :root`, switched per environment.

| Token | Workspace | Stage variant (defined, currently unused — see §6) | Use |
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
| `--color-on-primary` | `#FFFFFF` | dark ink | text/icons on primary, danger, success fills |
| `--color-accent` | `#7C3AED` | — | brand gradient end (home hero) |
| `--color-scrim` | `#000000` | — | modal/drawer overlay, used with alpha (`bg-scrim/40`) |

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

## 4. Spacing, radii, borders, shadows

Spacing scale (4px base): `4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48 / 64 / 80`.
Roles: **8px** between closely related elements (label↔control, icon↔text),
**12px** between related controls (button clusters, toolbar actions),
**16px** between form fields, panels and list items, **24px** standard card
padding, **32–48px** between independent page sections. Off-scale values
(`gap-1.5`, `py-0.5`, `p-1.5`…) are not allowed. Page outer margins: 24px
desktop, 16px mobile; ~16px between workspace panels.

Radii: **8px** (`rounded-sm`) small nested elements — chips, thumbnails,
result bars; **12px** (`rounded-control`) controls, inputs, answer cards,
list rows, navigation items; **16px** (`rounded-card`) cards, panels,
floating dropdowns; **24px** (`rounded-xl`) dialogs and hero cards;
**pill** (`rounded-pill`) primary action buttons only (primary, destructive,
success variants). Bare `rounded` (4px) is not allowed. The editor preview
frame uses 12px; navigation items use 12px outer with 8px thumbnails.

Borders: `border-line` (subtle) for structural separation and non-interactive
containers; `border-line-strong` only for interactive controls that need the
affordance. Never stack borders on nested containers — inner elements go
borderless or muted-background. Secondary icon actions (move, delete, close,
undo, redo, drag) are **borderless ghost `IconButton`s** with subtle hover and
focus states; destructive ghost actions use `text-danger` with a
`hover:bg-danger/10` tint instead of a permanent red border.

Shadows: `--shadow-raised` only, and only on floating elements — dialogs,
dropdowns, popovers, drawers, drag overlays. Headers, cards and containers
with a structural border carry **no shadow**; never stack shadows.

Control sizes: **36px** (`size="sm"`) compact controls in dense desktop
editing environments (editor forms, toolbars, navigator items); **44px**
(`size="md"`, the default) for regular forms and all player-facing touch
targets (player rules keep ≥44px).

## 5. Components (in `packages/ui`)

Build incrementally; components stay free of Socket.IO/Prisma/business logic.
Presentational components declare React 19 `ref` props. Never override a
component's internal sizing/padding utilities through `className` — two
conflicting utilities resolve by stylesheet order, not class order; use the
dedicated props (`size`, `padding`, `variant`) or a wrapper element instead.

- Actions: `Button` (variants primary/secondary/outline/ghost/destructive/
  success; sizes sm 36 / md 44 / lg 52px — `h-13`; primary-action variants are
  pills, secondary variants use the control radius; no variant carries a
  shadow; states normal/hover/active/focus-visible/disabled/loading — loading
  keeps its size), `IconButton` (borderless ghost, sizes sm 36 / md 44),
  `buttonClassName({variant, size})` — the exact Button class string for
  Link-rendered actions, so link-buttons never duplicate styling.
- Forms: `Input`, `Textarea`, `Select` (sizes sm 36 compact / md 44 standard),
  `Field` (label + control + hint/error, 8px label gap).
- Structure: `Card` (default: border, no shadow; `raised` for floating
  surfaces; explicit `padding` prop none/sm 16/md 24/lg 32), `Panel`,
  `PageHeader`. Navigation: `Sidebar`, `Tabs`, `DropdownMenu`. Feedback:
  `Toast`, `Alert`, `Badge`, `Skeleton`. Windows: `Dialog` +
  `DialogHeader`/`DialogBody`/`DialogFooter` (24px radius, scrim overlay,
  raised shadow, ghost close button; focus trap and Escape stay with the
  caller). Presentation: `SlideCanvas`, `AnswerCard`, `Timer`. Participants:
  `Avatar`, `ParticipantChip`, `ParticipantCount`. Results: `ResultBar`,
  `ScoreDisplay`, `LeaderboardRow`.

## 6. Projector rules

The projector renders in the **light product theme** (`:root` tokens) — a
settled decision (commit `64fed0a`, "light product theme + full-screen
lobby"). The dark `[data-theme="stage"]` palette remains defined in
`globals.css` for a future stage environment but is intentionally unused; do
not re-introduce `data-theme="stage"` without a new decision record. PIN is
always rendered plainly — never scrambled/decrypted animation (late joiners
must read it instantly). The countdown is always server-synced — no `CountUp`
on the timer. Background effects (Aurora, DotGrid…) only on lobby/podium,
tested on modest hardware; pause decorative effects when the tab is hidden;
respect `prefers-reduced-motion`. QR quiet zones stay `bg-white` regardless of
theme (scan contrast) — a documented exception to the semantic-token rule.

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
  raw hex.
- DO keep one saturated accent (primary) per screen.
- DON'T scramble the PIN, animate the countdown with CountUp, or put heavy
  animated backgrounds on the player.
- DON'T change answer colors' order anywhere.
- DON'T modify scores, lock/reveal rules, timer limits (5–300s), snapshots, or
  the Socket.IO protocol without prior validation.
