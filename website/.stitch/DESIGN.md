---
name: InfinityKeys
colors:
  surface: '#ffffff'
  surface-dim: '#e2e5ef'
  surface-bright: '#ffffff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f4f6fa'
  surface-container: '#efeaf8'
  surface-container-high: '#dbe5ff'
  surface-container-highest: '#e2ecfb'
  on-surface: '#17143a'
  on-surface-variant: '#3a3658'
  inverse-surface: '#17143a'
  inverse-on-surface: '#f4f1ea'
  outline: '#c8c6d8'
  outline-variant: '#e2e5ef'
  surface-tint: '#3178e2'
  primary: '#1e4ed8'
  on-primary: '#ffffff'
  primary-container: '#dbe5ff'
  on-primary-container: '#17143a'
  inverse-primary: '#c9d4ff'
  secondary: '#5b21b6'
  on-secondary: '#ffffff'
  secondary-container: '#efeaf8'
  on-secondary-container: '#3c2494'
  tertiary: '#893ad9'
  on-tertiary: '#ffffff'
  tertiary-container: '#e3f3ee'
  on-tertiary-container: '#0f7a5c'
  error: '#b4234a'
  on-error: '#ffffff'
  error-container: '#fff8e8'
  on-error-container: '#3a2a12'
  background: '#ffffff'
  on-background: '#17143a'
  surface-variant: '#f4f6fa'
typography:
  hero-display:
    fontFamily: Bricolage Grotesque
    fontSize: 56.8px
    fontWeight: '800'
    lineHeight: 58px
    letterSpacing: -0.035em
  display-lg:
    fontFamily: Fraunces
    fontSize: 37.6px
    fontWeight: '560'
    lineHeight: 40.6px
    letterSpacing: -0.03em
  headline-md:
    fontFamily: Fraunces
    fontSize: 24px
    fontWeight: '560'
    lineHeight: 27.6px
    letterSpacing: -0.02em
  body-base:
    fontFamily: Source Sans 3
    fontSize: 17px
    fontWeight: '400'
    lineHeight: 26.35px
    letterSpacing: '0'
  body-bold:
    fontFamily: Source Sans 3
    fontSize: 17px
    fontWeight: '600'
    lineHeight: 26.35px
    letterSpacing: '0'
  code-mono:
    fontFamily: IBM Plex Mono
    fontSize: 14.6px
    fontWeight: '400'
    lineHeight: 22px
    letterSpacing: 0.01em
spacing:
  unit: 4px
rounded:
  DEFAULT: 8px
  sm: 6px
  md: 10px
  lg: 14px
  xl: 18px
  full: 999px
---

# Design System: InfinityKeys

## 1. Visual Theme & Atmosphere
InfinityKeys pairs an editorial, human-crafted daylight canvas with deep indigo-ink storytelling rooms. Rather than cold, generic dark-mode SaaS tropes, the marketing site opens on crisp white paper (`#ffffff`) anchored by warm-editorial Fraunces headings, bold Bricolage Grotesque hero display type in royal cobalt (`#4169e1`), and cool indigo-slate body ink (`#17143a`). Sections flow through full-bleed curved SVG transitions—moving from crisp white into soft periwinkle sky (`#dbe5ff`), deep midnight indigo (`#17143a`) with warm alabaster text (`#f4f1ea`), and gentle lavender mist (`#efeaf8`).

Whitespace is generous and deliberate: wide `1120px` containers, `56px–108px` vertical room padding, and `40px` horizontal gutters on desktop. Inside the Web Vault (`/vault`), the atmosphere shifts to a focused, high-contrast utility workspace that supports both crisp daylight (`#ffffff` / `#f4f6fa`) and a rich midnight-violet dark theme (`#14121c` / `#1d1a28`) with warm alabaster typography (`#f4f1ea`) and `IBM Plex Mono` for API keys and universal `ik-` tokens.

## 2. Color Palette & Roles

### Primary Foundation
- **Crisp Paper (`#ffffff`)** — Primary page background and light-mode surface (`--paper`).
- **Cool Mist (`#f4f6fa`)** — Subtle secondary surface for cards, signup steps, and quiet button hover states (`--mist`).
- **Midnight Indigo Ink (`#17143a`)** — Primary text color on light surfaces and full-bleed dark room background (`--ink`, `.room-ink`).
- **Periwinkle Sky (`#dbe5ff`)** — Walkthrough demo room background.
- **Lavender Mist (`#efeaf8`)** — Secondary exploration band background (`.room-mist`) and subtle tag pills.
- **Obsidian Violet (`#14121c`) & Elevated Plum (`#1d1a28`)** — Dark-mode Web Vault canvas and container surfaces.

### Accent & Interactive
- **Cobalt-to-Violet Gradient (`#1e4ed8` → `#5b21b6`)** — Primary CTA button fill (`--button-a` to `--button-b`), shifting to `#1a43c4` → `#4c1d95` on hover.
- **Royal Cobalt (`#4169e1`)** — Hero `<h1>` display wordmark accent.
- **Cobalt Blue (`#3178e2`)** — Active vault navigation pills and selected dropdown options (`--blue`).
- **Electric Violet (`#893ad9`)** — Nav underline accents, warning left-borders, and active toggle rings (`--violet`).
- **Deep Violet Link (`#3c2494` / hover `#2a1870`)** — Inline text links on light surfaces; **Periwinkle Link (`#c9d4ff`)** on dark ink rooms.
- **Focus Indigo (`#4c1d95`) / Soft Lavender (`#e7deff`)** — High-contrast `:focus-visible` outlines on light and dark surfaces respectively.

### Typography & Text Hierarchy
- **Deep Indigo (`#17143a`)** — Primary headings and body copy on light surfaces.
- **Muted Slate-Indigo (`#3a3658`)** — Secondary captions, fine print, and table headers (`--muted`).
- **Warm Alabaster (`#f4f1ea`)** — Primary headings and body text on `.room-ink` and dark-mode Web Vault.
- **Soft Lilac (`#e6e1f4` / `#c9c3d6`)** — Secondary prose and muted labels on dark surfaces.

### Functional States
- **Mint Success (`#e3f3ee` surface / `#0f7a5c` ink / `#bfe3d6` border)** — Verification checks and healthy status.
- **Warm Amber Notice (`#fff8e8` surface / `#3a2a12` ink; dark `#2a2418` / `#f3e6c4`)** — Desktop-only feature notes and cautions.
- **Crimson Error (`#b4234a`)** — Destructive or unavailable state indicators.
- **Hairline Cool Gray (`#e2e5ef` light / `#322e40` dark)** — Subtle dividers, table rules, and container borders (`--line`).

## 3. Typography Rules

### Hierarchy & Weights
- **Hero Display (`Bricolage Grotesque`, 800)**: `clamp(1.9rem, 4.5vw, 3.55rem)`, tight `-0.035em` tracking, `1.02` line-height. Commands immediate architectural presence on the opening screen.
- **Section Headings (`Fraunces`, 560)**: `clamp(1.7rem, 3vw, 2.35rem)` (up to `3.2rem` in `.room-ink`), `-0.03em` letter-spacing, `1.08` line-height. Gives technical security copy an editorial, trustworthy voice.
- **Body & UI (`Source Sans 3`, 400 & 600)**: `1.0625rem` (`17px`), `1.55` line-height, `<= 65ch` measure for readable prose.
- **Code & Secrets (`IBM Plex Mono`, 400 & 500)**: `0.86rem`, `0.01em` tracking, used strictly for `ik-` universal keys, API secrets, and terminal/config snippets.

### Spacing Principles
- Display headings tighten tracking (`-0.02em` to `-0.035em`) and line-height (`1.02`–`1.15`).
- Body copy maintains `1.55` line-height and `<= 40rem` (`~65ch`) max-width.
- Form labels, table headers, and nav links use sentence case with `600` weight.

## 4. Component Stylings

### Buttons
- **Primary (`.button`)**: `min-height: 44px`, `padding: 0 16px`, `border-radius: 8px`, `100deg` cobalt-to-violet gradient, `font-weight: 600`. Subtle elevation/scale press feedback (`scale: 0.98`) and smooth background/shadow transitions.
- **Quiet Secondary (`.button-quiet`)**: Transparent fill with `inset 0 0 0 1.5px #c8c6d8` border; fills with `--mist` on hover.
- **Ghost Utility (`.ghost`)**: `min-height: 36px` (or `44px` on coarse pointers), `border-radius: 6px`, `1px solid var(--line)`, used inside the Web Vault toolbar and table row actions.
- **Walkthrough Pill (`.walkthrough-button`)**: Soft lavender fill (`#f3f0fc`), `1px solid #ded7f4` inset ring, circular gradient play badge, and duration pill.

### Cards & Containers
- **Proof Card (`.proof-card`)**: `border-radius: 18px`, `1px solid rgba(201, 168, 255, 0.35)`, deep ambient shadow (`0 30px 70px -34px rgba(0, 0, 0, 0.8)`), image scales subtly (`1.025`) on hover/focus.
- **Explore Cards (`.explore-card`)**: Clean borderless/hairline cards in `.room-mist` with hover lift and title accent.
- **Window Frame (`.window`)**: Simulated macOS-style window chrome with three status dots (`.dots`) framing video walkthroughs and UI previews.
- **Native Dialogs (`.dialog`)**: Centered modal `<dialog>` (`width: min(460px, calc(100% - 24px))`, `border-radius: 10px`, `padding: 18px`) with dimmed indigo backdrop (`rgba(23, 20, 58, 0.35)`).

### Navigation
- **Sticky Header (`.site-header`)**: `58px` min-height, translucent white (`rgba(255, 255, 255, 0.92)` with subtle backdrop blur), `1px` bottom hairline, wordmark + `InfinityMark` SVG on the left, horizontal links + `Web vault` (violet) and `Download` (blue) pill buttons on the right. Collapses into an accessible `.menu-toggle` drawer below `860px`.
- **Vault Nav (`.vault-nav`)**: Horizontally scrollable pill tabs (`border-radius: 999px`, `min-height: 44px`), active tab highlighted in `--blue` (`#3178e2`).

### Inputs & Forms
- **Standard Controls**: `min-height: 44px` touch-friendly targets, `1px solid var(--line)` borders, `focus-visible` 2px–3px high-contrast outline with `3px` offset.
- **Provider Combobox (`.provider-field`)**: Absolute-positioned `.provider-list` dropdown (`max-height: 240px`, `border-radius: 6px`), `44px` min-height options highlighting in `#3178e2`.

## 5. Layout Principles

### Grid & Structure
- **Container**: `.wrap` (`min(1120px, calc(100% - 40px))`) for marketing pages; `.vault-bar` / `.vault-body` (`min(1080px, calc(100% - 32px))`) for the Web Vault.
- **Hero Grid**: Asymmetric 2-column grid (`minmax(0, 1.12fr) minmax(280px, 0.88fr)`) pairing the `<h1>` and `.hero-body` on the left with the interactive `HeroFailover` canvas on the right.
- **Full-Bleed Curved Rooms**: `.Curve` SVG dividers (`height: 78px`, `margin-top: -54px`) create seamless organic transitions between white, sky, ink, and mist bands.

### Whitespace Strategy
- **4px base unit**, scaling through `8px`, `12px`, `18px`, `24px`, `36px`, `56px`, and `88px–108px` room padding.

### Responsive Behavior & Touch
- **Desktop-first media queries** collapsing grids to single-column at `860px`, `760px`, `720px`, and `560px`.
- Interactive controls enforce `min-height: 44px` for primary actions and `min-height: 24px` (with `44px` on coarse pointers) for secondary controls.

## 6. Design System Notes for Stitch Generation
### Language to Use
- Editorial, approachable developer tool; crisp white paper alternating with deep midnight-indigo storytelling bands; warm serif headings paired with bold grotesk display and clean sans-serif body; tactile window frames and organic curved section dividers.

### Color References
- Crisp Paper `#ffffff`, Cool Mist `#f4f6fa`, Midnight Indigo Ink `#17143a`, Periwinkle Sky `#dbe5ff`, Lavender Mist `#efeaf8`, Primary Cobalt `#1e4ed8`, Secondary Violet `#5b21b6`, Electric Violet `#893ad9`.

### Component Prompts
- "Create a hero section on crisp white `#ffffff` with a bold Bricolage Grotesque headline in `#4169e1` on the left, an interactive provider-failover diagram on the right, and a cobalt-to-violet gradient CTA button (`#1e4ed8` to `#5b21b6`)."
- "Design a dark midnight-indigo (`#17143a`) proof section with warm alabaster (`#f4f1ea`) Fraunces typography and a rounded `18px` video preview card with a frosted circular play button."

### Incremental Iteration
- Preserve the Fraunces + Bricolage Grotesque + Source Sans 3 + IBM Plex Mono typography stack, keep `prefers-reduced-motion` static fallbacks intact, and maintain WCAG AA contrast across both light and dark vault themes.
