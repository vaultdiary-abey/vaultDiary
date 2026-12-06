# Vault Diary design system (web app)

One "paper" theme, polished: warm off-white page, white cards, deep greys in dark mode, one accent
chosen per device (Ink, Sage, Clay, Graphite), an optional dotted background and the system font.
Everything below lives in `src/styles.css` (tokens at the top, then components, then screens) and
in a few React components in `src/ui/`. Change a value in one place: the token.

## Principles

1. **Content first.** The diary text gets the space. Chrome (bars, buttons, labels) is small and
   quiet: no big headers, no duplicate titles, no full-width buttons, no empty bands.
2. **Status as icons, banners only for action.** Sync is an icon in the top bar; lock sits next to
   it. A banner appears only when the user must act (sign in again, recover a recording, back up,
   reload for an update), is compact and can be dismissed.
3. **Metadata as chips.** Date, mood, tags, location and attachment count are one row of small
   chips. Tapping one edits it in a popover (wide screens) or a bottom sheet (phones).
4. **Body first.** The editor opens with the cursor in the text. Attachments live in a slim
   toolbar: above the keyboard on phones, at the foot of the editor on wider screens.
5. **Dense but calm lists.** A row is date · title · one-line preview · small metadata ·
   thumbnail. Rows of one day join into one card; months have sticky headers.

## Tokens

### Spacing

| Token       | px  | Typical use                             |
| ----------- | --- | --------------------------------------- |
| `--space-1` | 4   | icon-to-text, hairline gaps             |
| `--space-2` | 8   | gaps between chips/rows, banner padding |
| `--space-3` | 12  | row and card inner padding (compact)    |
| `--space-4` | 16  | page padding on phones, card padding    |
| `--space-5` | 24  | page padding on tablets and up          |
| `--space-6` | 32  | empty states, bottom of panes           |

A handful of optical values (2 px, 6 px, 10 px) are used inside components where the scale is too
coarse (chip padding, row padding); they stay inside the component rules.

### Radii

`--radius-sm` 8 (buttons, inputs) · `--radius-md` 12 (rows, banners, attachment rows) ·
`--radius-lg` 16 (cards, popovers) · `--radius-pill` (chips, segmented control, toasts).

### Type scale

| Token         | rem / px    | Use                                   |
| ------------- | ----------- | ------------------------------------- |
| `--text-xs`   | 0.75 / 12   | metadata, section labels              |
| `--text-sm`   | 0.8125 / 13 | chips, previews, hints, small buttons |
| `--text-md`   | 0.9375 / 15 | UI text, row titles, buttons          |
| `--text-base` | 1 / 16      | inputs (16 px stops iOS zooming)      |
| `--text-body` | 1.0625 / 17 | diary text (read and write)           |
| `--text-lg`   | 1.25 / 20   | screen title in the top bar           |
| `--text-xl`   | 1.625 / 26  | entry title                           |

Line heights: `--leading-tight` 1.25 (titles), `--leading` 1.5 (UI), `--leading-body` 1.65 (diary
text). Weights: 500 / 600 / 700. Font: `--font-sans` (system), `--font-mono` for code and recovery
words. Sizes are in rem so the browser's text size setting still applies.

### Colour

Defined for light, then for dark (once for "System" with a dark OS, once for the explicit Dark
setting — keep the two dark blocks identical).

| Token                              | Light     | Dark      | Use                             |
| ---------------------------------- | --------- | --------- | ------------------------------- |
| `--bg`                             | `#f6f5f1` | `#131416` | page                            |
| `--surface`                        | `#ffffff` | `#1c1d20` | cards, rows, inputs, popovers   |
| `--surface-2`                      | `#f0eee9` | `#26282c` | hover, segmented track, code    |
| `--surface-hover`                  | `#faf9f6` | `#222327` | row hover                       |
| `--text`                           | `#1d1d1f` | `#ececee` | primary text                    |
| `--text-2`                         | `#636368` | `#a2a3aa` | secondary text, icons           |
| `--text-3`                         | `#6f6f74` | `#8a8b92` | placeholders                    |
| `--border`                         | `#e5e2db` | `#2e3034` | hairlines                       |
| `--border-strong`                  | `#d6d2c9` | `#3b3e43` | blockquote rule, kbd            |
| `--danger`                         | `#b42b26` | `#ff8a80` | destructive actions             |
| `--warn-*`, `--ok-*`, `--error-bg` |           |           | banners, notes, sync icon tones |
| `--inverse-bg/-text`               |           |           | tooltips and toasts             |

Accents (`data-accent` on `<html>`, set per device in Settings):

| Accent   | Light     | Dark      |
| -------- | --------- | --------- |
| Ink      | `#4353d1` | `#8d99ff` |
| Sage     | `#356b4e` | `#7fc49d` |
| Clay     | `#9e4a30` | `#f0a080` |
| Graphite | `#2b2b2e` | `#e6e6e9` |

Derived: `--accent-text` (text on an accent fill), `--accent-ink` (accent used as text),
`--accent-soft` (11 % / 16 % tint for selected states). Sage and Clay are slightly darker than
before Stage A so that accent text passes WCAG AA on the page and on its own soft tint.

Contrast (checked with a script over every mode × accent pair): body and secondary text ≥ 5.1:1,
placeholders ≥ 4.6:1, accent text on page/surface/soft tint ≥ 4.5:1, text on accent fills
≥ 5.4:1, focus ring ≥ 3:1.

The Timeline plant (`--pothos-*`) and the Insights heatmap (`--heat-*`, `--bar`) keep their own
fixed palettes; they are not tied to the accent.

### Shadows, motion, layout, layers

- Shadows: `--shadow-1` (cards, rows), `--shadow-2` (floating toolbar, raised buttons),
  `--shadow-3` (popovers, sheets, toasts, FAB).
- Motion: `--dur-1` 120 ms (hover, press), `--dur-2` 200 ms (fades, popovers), `--dur-3` 320 ms
  (sheets); easing `--ease`. All animation and transition is cut to ~0 under
  `prefers-reduced-motion: reduce`. List rows never animate.
- Layout: `--topbar-h` 52, `--tabbar-h` 60, `--rail-w` 72, `--sidebar-w` 224, `--list-w` 392
  (420 from 1500 px), `--read-w` 700 (reading and writing width), `--control-h` 36,
  `--tap` 36 → 44 on touch screens (`pointer: coarse`), `--group-head-h` 36.
- Layers: `--z-sticky` 5 (sticky month headers), `--z-bar` 20 (bars, toolbar, FAB),
  `--z-overlay` 50 (popovers, sheets, viewer), `--z-toast` 60 (toasts, tooltips).

## Layout

| Width       | Navigation                                                                                         | Content                                                                                          |
| ----------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| < 700 px    | bottom tab bar (Today, Timeline, Calendar, Settings), pill on the active tab, floating "New entry" | full width, 16 px padding                                                                        |
| 700–1100 px | icon rail; labels as tooltips on hover/focus; "New entry" at the top                               | centred, `--read-w`                                                                              |
| > 1100 px   | sidebar with icons and labels                                                                      | Timeline is two panes: list (392–420 px) and the open entry or editor, each scrolling on its own |

It is one `<nav>` restyled by media queries, so nothing re-mounts when the window is resized.
JavaScript only decides whether to render the two-pane Timeline (`useWide()`, read synchronously
on first render: no jump). Calendar and Insights share the third tab, with a segmented control to
switch. On phones the editor is full screen (no tab bar); its toolbar sits above the keyboard
(`--kb-inset`, from `visualViewport`).

## Components

| Component             | Where                                       | Notes                                                                                                                                                                                                  |
| --------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Top bar**           | `Shell.tsx`, `PageBar` in `components.tsx`  | Each screen renders `<PageBar title sub leading actions />`; it portals into the shell's bar. `inline` renders it as the desktop pane's own bar. Sync icon and lock are always at the end.             |
| **Icon button**       | `IconButton`                                | Square, `--tap` size, `aria-label` required, tooltip from the label (`shortcut` adds the key). Variants: ghost (default), primary, quiet.                                                              |
| **Tooltip**           | `data-tip` attribute, CSS only              | Hover (after 450 ms) or keyboard focus; pointer devices only. Uses `content: … / ''` so it never becomes part of the accessible name. `data-tip-end` aligns it to the right edge.                      |
| **Chip**              | `Chip`, `.chip`                             | 30 px (36 px touch) pill. `selected`, `empty` (dashed "add" state), `expanded` when it opens a popover. Used for entry metadata, filters, tags, places.                                                |
| **List row**          | `EntryCard` (`.entry-row`)                  | Date block (or blank to continue a day), title, one-line preview (two lines for search hits), meta line, 48 px thumbnail. `dayFirst`/`dayLast` join rows into one card; `selected` for the open entry. |
| **Card**              | `.card`                                     | White surface, 16 px radius, `--shadow-1`. The Today "Start writing" card stacks sections with hairlines.                                                                                              |
| **Popover / sheet**   | `Popover` inside `.pop-anchor`              | Anchored panel on wide screens, bottom sheet with scrim on phones. Focus moves in, Esc / outside click closes, focus returns to the chip. Modal dialogs use `.sheet-backdrop > .sheet`.                |
| **Segmented control** | `Segmented`                                 | 2–4 options, links (navigation) or buttons (state).                                                                                                                                                    |
| **Banner**            | `Banner`                                    | Icon, one or two lines, actions, close. Tones: info (warm), gentle (green), error.                                                                                                                     |
| **Empty state**       | `EmptyState`                                | Round icon, one line, optional detail and action.                                                                                                                                                      |
| **Toast**             | `toast()` (`toast.ts`) + `<Toasts />`       | Short confirmations ("Entry deleted"); polite live region; never for things that need action.                                                                                                          |
| **List card**         | `.list-card > li > a.list-row`              | Rows of links in one card (Places, Templates): tinted icon, title, one-line subtitle, chevron. 56 px rows.                                                                                             |
| **Setting row**       | `.field.setting`, `.setting`                | Label on the left, select or input on the right; stacks below 380 px. Hints span the full row.                                                                                                         |
| **Switch**            | `label.check.switch > input[type=checkbox]` | A native checkbox drawn as a switch (keyboard and screen readers see a checkbox). Off track `--text-3` (≥ 3:1), on track the accent. Falls back to the plain checkbox in forced-colours mode.          |
| **Section index**     | `SettingsIndex` in `Settings.tsx`           | Wide screens (≥ 1000 px): sticky list of section links beside a long page; moves focus to the section heading.                                                                                         |
| **Icons**             | `icons.tsx`                                 | Inline SVG, 24 grid, 1.75 stroke, `currentColor`, `aria-hidden`. No icon fonts or CDNs (CSP).                                                                                                          |

## Keyboard (desktop)

N new entry · / search · J / K next / previous entry in the list · Esc closes (editor saves
first, entry, sheet) · ⌘/Ctrl+Enter save and close · ⌘/Ctrl+L lock · ? shortcut sheet. Single
keys are ignored while typing in a field; only ⌘/Ctrl combinations and Esc work there. Every
interactive element has a hover state and a visible focus ring (2 px accent, 2 px offset);
there is a "Skip to content" link.

## Rules of thumb

- New value? Add or reuse a token; don't write a one-off colour, size or duration in a rule.
- New control? Reach for the components above before writing CSS.
- Icon-only control: `IconButton` (label + tooltip), never a bare emoji.
- Touch targets: 44 px on touch screens (`--tap`, `pointer: coarse` rules).
- Nothing may need a CSP change: no inline `<style>`, no external fonts, icons or scripts.
- Print stays plain: chrome is hidden in `@media print`; the PDF export has its own print view.

## Accessibility checks

- **Contrast:** token pairs checked by script for every mode × accent (see Colour). axe-core
  (run outside the repo) reports no contrast or naming violations on any screen at 390 and
  1280 px, light and dark, in all four accents.
- **Touch:** on `pointer: coarse` every control is at least 44 × 44 px (`--tap`), except inline
  links inside running text and the cells of the Insights heatmap (a dense chart; every day is
  also one tap away in Calendar).
- **Focus not hidden:** `scroll-padding` keeps focused and scrolled-to elements clear of the
  sticky top bar and, on phones, of the tab bar and the floating New entry button.
- **Landmarks:** skip link, one `nav`, one `main` (the floating button sits inside it), one `h1`
  per screen (visually hidden in the phone editor).
- **No horizontal scroll** on any screen from 320 to 1920 px wide.

## Status

Stage A covered the shell, Today, Timeline (two-pane on desktop), the entry view and the
editor. Stage B moved Calendar, Insights, Settings, Places, Templates, the lock, sign-in and
setup screens, the attachment viewer and the recorder onto the same components; the legacy
token aliases (`--muted`, `--radius`, `--shadow*`) are gone.

## Decisions (confirmed after Stage A)

- The phone editor is full screen: the tab bar is hidden while writing.
- Calendar and Insights share one tab, with a segmented control to switch.
- The darker light-mode Sage (`#356b4e`) and Clay (`#9e4a30`) accents stay.
