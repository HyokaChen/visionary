# Visionary — Design System

> A botanist's specimen journal placed beside a developer's terminal:
> warm linen pages, sage ink annotations, black specimen seals, and a single
> literary serif headline against a restrained editorial grid.

This document is the visual and interaction contract for Visionary. It is
derived from the supplied Adaline reference and adapted to the product's three
canvas-native surfaces: **Documents**, **Databases**, and **Presentations**.

The implementation source of truth for tokens is
`apps/web/src/styles.css`. The shared brand mark lives in
`apps/web/src/components/BrandMark.vue`. Motion presets live in
`apps/web/src/motion.ts`.

---

## 1. Product character

Visionary is not a dashboard with a document feature bolted on. It is a working
surface that behaves like paper, a field notebook, and a light table at the same
time.

Principles:

1. **Paper first.** Linen is the room. Bone and Surface Glow are the sheets.
   Borders define separation; shadows do not.
2. **One literary moment per page.** A single display-size Newsreader headline
   anchors a page. All other headings use the workhorse sans.
3. **Field-note metadata.** IDs, status, type chips, counts, shortcuts, and
   micro-labels are Fragment Mono, uppercase, and tracked.
4. **Black is the seal.** The logo and primary action are Forest Ink. Chromatic
   greens, teals, and clays are surfaces, annotations, and category marks — not
   a parade of CTA colors.
5. **Quiet machinery.** Toolbars, menus, and inspectors recede until needed.
   Canvas interactions carry the energy: hover handles, drag guides, spring
   menus, and a living caret.
6. **No decorative emptiness.** Empty space is spatial rhythm, not a place for
   ornamental icons. Empty states use one clear sentence and one next action.

---

## 2. Color tokens

All colors are CSS custom properties on `:root`.

| Name | Value | Token | Role |
|---|---|---|---|
| Forest Ink | `#0a1d08` | `--color-forest-ink` | Body text, logo seal, filled primary action |
| Olive Press | `#2b390a` | `--color-olive-press` | Large headings, secondary strong text, hover on filled action |
| Sage Leaf | `#4a6d47` | `--color-sage-leaf` | Decorative accents, italic display text, badges |
| Deep Teal | `#2b6b5e` | `--color-deep-teal` | Secondary category marks, focus lines, operational status |
| Crimson Specimen | `#991e4b` | `--color-crimson-specimen` | Destructive text and error emphasis; never a status fill |
| Amber Pin | `#80581c` | `--color-amber-pin` | Highlight wash and warm category dot |
| Linen | `#f8f9f5` | `--color-linen` | Page canvas and primary background |
| Bone | `#eff2e8` | `--color-bone` | Toolbars, cards, inset panels |
| Mist | `#e1e6df` | `--color-mist` | Hairline borders, dividers, input outlines |
| Slate Hollow | `#2a332a` | `--color-slate-hollow` | Inverse footer and dark bands |
| Sage Gray | `#6b7860` | `--color-sage-gray` | Secondary copy, supporting labels |
| Sage Mist | `#a5ac9f` | `--color-sage-mist` | Disabled labels, low-emphasis metadata |
| Eucalyptus | `#c9d5c5` | `--color-eucalyptus` | Active tab wash, text selection base, soft hover |
| Lichen | `#c5ccb6` | `--color-lichen` | Outlined control borders, underlines |
| Blush | `#e3c9d0` | `--color-blush` | Decorative specimen surface, error notice border |
| Sand | `#ad9d80` | `--color-sand` | Decorative tertiary surface |
| Sage Foam | `#729d92` | `--color-sage-foam` | Decorative cool surface |
| Rose Clay | `#c27c93` | `--color-rose-clay` | Decorative warm surface |
| Surface Glow | `#fdfefb` | `--color-surface-glow` | Highest surface: paper, menus, popovers |

### Color rules

- The **logo** is Forest Ink with Linen text. It is the same mark on every page.
- The **primary action** is a Forest Ink filled pill with Linen text.
- **Active tabs** use a Eucalyptus wash with Forest Ink text; they do not use a
  filled black pill. Black is reserved for the primary action and the brand seal.
- **Selected text** uses Eucalyptus at low alpha. Selected blocks use the same
  family, never a saturated browser-blue block.
- **Errors** use Crimson Specimen text with a Blush border. A red fill is not a
  status badge.
- **Status dots** may use Deep Teal, Amber Pin, Sage Leaf, Sage Gray, or
  Crimson Specimen, but always paired with a text label.
- Do not use raw blue, purple, rainbow, or neon colors. View dots and category
  marks must come from the palette.

---

## 3. Typography

### Families

| Role | Token | Stack | Usage |
|---|---|---|---|
| Workhorse sans | `--font-sans` / `--font-akkurat` | Inter, IBM Plex Sans, PingFang SC, system sans | UI, body, buttons, section headings |
| Editorial serif | `--font-display` / `--font-newsreader` | Newsreader, Cormorant Garamond, Songti SC, serif | Home display headline, document title, empty-stage headline |
| Field mono | `--font-mono` / `--font-fragment-mono` | Fragment Mono, JetBrains Mono, SFMono-Regular, monospace | IDs, tags, buttons in toolbars, metadata, shortcuts |

Akkurat is substituted by Inter in the running product. Newsreader is loaded
from Google Fonts. Fragment Mono is loaded alongside JetBrains Mono for fallback.

### Scale

| Role | Size | Line height | Letter spacing | Weight | Family |
|---|---:|---:|---:|---:|---|
| Home display | 108px | 0.98 | -0.032em | 300 | Newsreader |
| Document title | 48px | 1.04 | -0.02em | 300 | Newsreader |
| Section heading | 30px | 1.16 | -0.02em | 400 | Sans |
| Card title | 26px | 1.00 | -0.02em | 400 | Sans |
| Subheading / lede | 18px | 1.44 | 0 | 400 | Sans |
| Body | 16px | 1.50 | -0.015em | 400 | Sans |
| Small body | 14px | 1.45 | 0 | 400 | Sans |
| Caption | 12–13px | 1.35 | 0 | 400–500 | Sans |
| Tag / status | 10–11px | 1.33 | 0.04em | 400 | Mono, uppercase |
| Micro tag | 8–9px | 1.20 | 0.04em | 500 | Mono, uppercase |

### Typography rules

- Use **one** 108px serif headline at most per marketing page.
- Do not set 30px section headings in serif. Database titles, form headings,
  popover titles, and editor chrome use sans.
- The document title is the only serif title inside the document canvas. It is
  content, not app chrome, and uses 48/300.
- Mono is reserved for labels, IDs, shortcuts, numeric metadata, and secondary
  navigation. Never set running paragraphs in mono.
- Uppercase tracked mono labels must be genuinely short: 1–4 words.
- Buttons use sans except compact editor tool buttons, which may use mono.
- Numeric table cells should use tabular figures where available.

---

## 4. Spacing, layout, and shape

### Spacing scale

`4, 6, 8, 10, 12, 16, 18, 20, 24, 32, 34, 40, 48, 58, 64, 96` px.

Use 6px for inline element rhythm, 12–20px inside compact panels, 48px for
section breathing room, and 96px between major editorial sections.

### Layout

- Marketing page max-width: **1200px**, centered.
- Desktop outer margin: **48px**; mobile outer margin: **24px**.
- Header height: **64px**, hairline Mist bottom border.
- Editor header: **64px**, same brand, metadata, presence, export.
- Editor canvas is a full-height workspace below the header.
- Document paper: centered, 720–860px wide, Linen stage, Surface Glow paper,
  1px Mist border, 10px radius. No shadow.
- Database panel: centered card on Linen, 10px radius, 1px Mist border. The grid
  card is compact for short datasets and grows to the viewport for long ones.
- Presentation: left slide rail 172px, 16:9 stage, contained with comfortable
  margins; no chrome inside the slide unless authored.

### Radii

| Element | Radius |
|---|---|
| Cards, paper, toolbars, popovers | 10px |
| Small tags / icon buttons | 3–4px |
| Inputs | 4px |
| Buttons | 20px (effectively pill at compact heights) |
| Pills / tags | 9999px |

### Elevation

There are **no cosmetic shadows**.

Separation comes from:

1. Linen → Bone → Surface Glow surface layering.
2. 1px Mist borders.
3. A single functional focus ring if required for accessibility.

Motion may use opacity and translation. Do not fake elevation with a blur.

---

## 5. Brand

### The seal

Every page uses the same compact black seal:

- 24 × 24px
- Forest Ink background
- Linen `V`
- 3px radius
- Newsreader 15px / 300
- No outline-only variant
- No alternate color per route

Implementation: `apps/web/src/components/BrandMark.vue`.

The wordmark is `Visionary` in 14px / 500 sans with -0.01em tracking. The mark
and wordmark are always adjacent with a 10px gap.

### Header

- 64px tall.
- Linen background.
- 1px Mist bottom border.
- Brand left.
- Context breadcrumb / metadata next.
- Presence, connection state, and controls right.
- One primary filled action maximum in the header.
- Secondary actions use outlined ghost buttons or transparent nav pills.

### Primary and secondary actions

- **Primary:** Forest Ink fill, Linen text, 20px radius, 12px × 24px padding.
- **Secondary:** transparent fill, 1px Lichen border, Olive Press text, 20px
  radius.
- **Text action:** no border, Forest Ink or Sage Gray, underline only on hover.
- **Destructive text:** Crimson Specimen.
- Disabled states reduce opacity to 0.35–0.5, never change to a new hue.

---

## 6. Components

### Specimen card

Bone or Surface Glow fill, 1px Mist border, 10px radius, 20px padding. Titles
use sans 26–30px. Metadata uses mono 9–10px uppercase. No shadow.

### Editor toolbar

Bone background, 1px Mist border, 10px radius, compact 28–36px controls. Toolbars
are a single keyboard stop with arrow-key navigation. They are divided into a
stable global header, a mode/view bar, contextual selection actions, and
inspectors/status surfaces.

- Document: a persistent rich-text toolbar above the paper. It directly exposes
  block type, Insert, bold/italic/underline/strikethrough/inline code, link,
  color, left/center/right alignment, bulleted/numbered/to-do lists,
  undo/redo and More.
- Text selection: the same bar stays in place and its controls operate on the
  selection; there is no second floating formatting bar. More contains only
  secondary clipboard, delete and select-all actions.
- Block selection: count, turn-into, indent/outdent, duplicate, delete, More and
  clear. History is not duplicated in the selection bar.
- Database: quick search, filter, sort, group, fields, display and new record.
  Row height and color live in Display; active conditions use badges rather than
  a permanent third row.
- Presentation: Select/Hand, Text, Shape, Image, Media, history, More and
  Present. Slide and object actions stay in their own context surfaces.

### Selection toolbar

Block selections use a contextual Surface Glow bar with a 1px Mist border and
4px motion offset. It appears only for a valid block selection and flips rather
than covering the target. Formatting toggles use `aria-pressed`; all icon-only
actions have accessible names. Tab leaves the toolbar, arrows move within it,
and closing a menu restores focus to the trigger or original editor selection.

### Menus and popovers

Surface Glow background, 1px Mist border, 10px radius, 6–8px interior padding.
Rows are 28–32px tall with 4px radius. Section labels are mono 9px uppercase.
Menus use 120–160ms opacity and at most 4px translation; drag/resize has no
spring, and reduced-motion removes nonessential transitions.

### Slash menu

A focused insert palette:

- width ~320px, max-height ~360px
- section header `BASIC BLOCKS`
- each row: 28px icon tile, 13px label, 9px mono description, mono shortcut
- keyboard selection uses a Bone wash
- no large colored icons
- opens from `/`, closes on Escape or after insertion

### Block hover controls

The left gutter shows two 22px controls on hover:

1. `+` inserts a paragraph after the block.
2. `⋮⋮` drags to reorder or opens the block action menu.

Controls use Surface Glow fill, Mist border, 5px radius. They hide while text is
being selected or dragged.

### Block action menu

Surface Glow popover with mono `BLOCK` label and text actions:
Duplicate, Move up, Move down, Delete. Delete is Crimson Specimen. No icons are
required; clarity beats decoration.

### Input fields

Transparent or Linen fill, 1px Mist border, 4px radius, Olive Press text.
Focus uses a 1px Deep Teal outline/ring. Search and query inputs may use mono.
Placeholder text is Sage Mist.

### Pill tabs / segmented controls

Transparent by default, 30px height, 999px radius, 10–12px horizontal padding.
Active state uses a Eucalyptus wash and Forest Ink text. Do not fill active tabs
with black.

### Database table

- Header row: Bone fill, 12px / 600 sans field names, 8px mono type chip.
- Row height: 36px in the current renderer; cell text 13px.
- Grid lines: 1px Mist; alternating rows may use Linen on Surface Glow.
- Row numbers: 11px mono Sage Mist.
- Selection: Eucalyptus wash + 1px Deep Teal focus outline.
- Hover: Eucalyptus at 16% alpha.
- Column resize: 5px hit area at the header boundary; preview during drag; commit
  to view config on pointer-up.
- New row action is the single black filled action on the page.

### Presentation stage

- 1280 × 720 logical canvas, letterboxed.
- Slide surface uses the page background color with a 1px Mist border.
- Selection outline: 1.5px Deep Teal; handles are 8px Surface Glow squares with
  1.5px Deep Teal border.
- Group handles: corners only, equal scaling.
- Hover: 1px Lichen outline and move cursor.
- Empty stage: mono `EMPTY STAGE`, one serif 38/300 line, one sans 14 hint.
- Inspector: compact Surface Glow/Bone panel with mono labels, animated in/out.

### Notice / toast

Bottom-center Surface Glow panel, 1px Blush border, Crimson Specimen mono text,
4px radius, 10px type. Used for rejected pasted cells. No shadow.

### Status and presence

Connection state is mono uppercase with a 12px Wifi icon:

- connected: Deep Teal / green family
- connecting: Amber Pin
- offline: Crimson Specimen

Peer avatars are 24px circles, Linen border, initials in 10px sans, using the
peer's ephemeral color. Presence never enters durable document state.

---

## 7. Page compositions

### Home

1. 64px header: black seal, wordmark, `Workspaces N ↓`, connection tag,
   `New workspace` primary action.
2. Two-column hero: Newsreader display headline on the left; a rotated specimen
   sheet on the right; one lede paragraph; mono metadata row.
3. `Choose how the page should behave` section with three specimen cards.
4. Workspace library with pill filters and hairline row list.
5. Slate Hollow footer.

The hero is the only place on Home with a display serif headline. Cards use
sans titles.

### Document

- Shell header: same brand, breadcrumb, presence, Export.
- Centered paper with 10px radius and 1px border.
- Document title in Newsreader 48/300.
- Flow content in sans; headings use sans.
- Hover block controls in the left gutter: add-block and drag handle.
- Slash menu and block menu animate over the canvas with short opacity/translate
  transitions; reduced-motion users get immediate state changes.
- Document has a persistent rich-text toolbar above the paper. It exposes block
  type, insert, formatting, history and More; text/block selections swap the
  same bar to contextual actions instead of stacking another toolbar.
- The gutter `+` still opens Slash, and block actions remain in the
  handle/context menus. Global Command, Export and More stay in the shell header.
- Block menu exposes `Turn into` for the nine text-like block types, plus
  duplicate, move and delete actions.
- Mark controls appear only with a text selection and use Lucide icons for
  bold, italic, underline, strikethrough, inline code, link and text color.
- Text color opens a seven-swatch popover; the chosen hex is written as the
  `color` mark and rendered immediately. Alignment controls share the same
  top contextual strip.
- Below the canvas, a compact 30px status line shows block and word totals,
  the selected range summary, the current mode, and composition state. It never
  repeats the full palette or caret coordinate telemetry; those remain editor
  internals.
- The editor chrome is the global header, the persistent rich-text bar and the
  bottom status line; hover block controls live in the paper gutter.
- Click a page margin to select one block; drag the margin to marquee-select a
  range; Shift-click expands from the anchor and Mod-click toggles one block.
- Double-click selects the word; triple-click selects the whole block text.
  Dragging past a block boundary creates a true cross-block text range, and
  Shift-click extends from the active text anchor to the target block.
  Drag-selection auto-scrolls while the pointer is within 52px of a viewport
  edge.
- A block selection shows edit, duplicate, copy, cut, delete, alignment,
  indent/outdent and clear; `⌘A`, arrows, `Tab`, `⇧Tab`, `⌘D`, clipboard keys,
  Backspace/Delete, Enter and Escape operate on the set. Multi-block structural
  changes are single transactions with one-step undo.
- Dragging the grip of a block that belongs to a multi-selection moves the
  selected top-level blocks together, preserving their document order. The
  move is one Loro command, so a single undo restores every moved block.
- Right-click preserves a selection when the pointer is inside it, otherwise
  selects the hit block. The context menu offers block edit/duplicate/copy/cut/
  delete/align/turn-into/select-all or text copy/cut/paste/delete/format/link.
  Opening it focuses the first item; arrows/Home/End navigate, Right opens
  Turn into, Left closes it, and Escape returns focus to the prior surface.
- Cross-block text ranges can receive IME composition directly. The composing
  string is drawn at the focus caret, then commits into the range on
  compositionend; the status strip reports composition while it is in flight.
  Range deletion/replacement is one Loro command, so one undo restores the
  whole cross-block edit. Marks, color, link, alignment and block-type changes
  are batched into one formatting transaction with the same one-step undo.
- Block-level backgrounds, the marquee, cross-block text rectangles, and the
  selection outline are Pixi overlays; text-range selections keep the inline
  green wash and caret.
- The status strip exposes block order (`B3/12`), block range (`B2–B7`),
  anchor/focus offsets (`B2:12 → B4:8`), selected line count, selection
  percentage, direction, scroll percent and IME composition; totals recalculate
  without a document-wide layout pass.

### Database

- Shell header: same brand and crumb.
- View rail: icon + name view tabs at left, `+` and view settings at right.
  Active view uses Eucalyptus wash.
- View command bar below the rail: Filter / Sort / Fields / Height and
  view-specific controls at left; Record / Share / More and the single black
  `+ New record` action at right. This is a configuration bar, not a second copy
  of the view navigation.
- View `+` and settings open the view menu: create any of seven views, rename,
  duplicate, copy link, delete.
- A bottom status line reports record count, visible fields, active filters,
  sorts and row density.
- Search is a real saved Search view with its own large search field; other
  views do not show a search entry that silently has no effect.
- Fields menu lists field types with Lucide icons, visibility toggles, inline
  rename, delete and `Add field`; form views additionally expose required.
- Height writes `rowHeight` (28–96) to the grid view config and persists via
  Loro. Compact 32, Default 36 and Comfortable 48 are offered.
- Record opens a read-only detail drawer for the selected row, listing every
  field with option labels and formatted values.
- Share copies the current URL; feedback appears in a bottom-center toast.
- Compact card: sans 30 database title, mono counts, table body.
- Seven views share the same data and field model:
  Grid, Gallery, Form, Gantt, Kanban, Search, Calendar.
- Grid keeps a wider first column and a Notes column; the last column absorbs
  slack, with saved widths cleared when a view update removes them.
- Gallery uses three columns on desktop, 120px cover wells with the five
  specimen surfaces, a status pill, and mono owner/date metadata.
- Board hides empty status groups while preserving non-empty groups and the
  no-value group when it contains rows. Cards show title, note, and mono meta.
- Form is a centered 780px card. Six fields flow as a full-width first field,
  two-column field pairs, and a full-width final field; labels are mono and the
  submit action is the single black `Add record` pill.
- Calendar puts month navigation in the card header, uses mono weekday tags,
  and tints event rows from the status option color.
- Gantt uses a 300px task column, 64px rows, a day grid, and sage bars with a
  darker progress fill.
- Search uses a large in-card search field and 88px result rows with a matched
  field label, snippet wash, status pill, and open arrow.
- The table is canvas-rendered. DOM is used for field/view/filter popovers,
  calendar controls, and cell selectors.

### Presentation

- Shell header: same brand and crumb.
- One icon command bar for slide add/duplicate/delete, text/shape/image,
  group/ungroup, z-order, history and the single black Present action.
- Left rail of 16:9 thumbnails with a DOM collapse control and `Add slide`;
  active thumbnail uses a Deep Teal border.
- Right inspector is a persistent 278px panel: slide background when nothing
  is selected, text/shape/group/image properties when an object is selected.
  It collapses to a single reopen control; the stage recomputes its fitted area.
- Shape opens a five-item picker from the command bar; slide background lives
  in the inspector and writes through `updateSlide`.
- Empty stage guidance when the page has no children.
- Presentation mode removes the shell header, paints the stage Slate Hollow,
  caps the live slide at 940px wide (72vh tall), and places the mono navigation
  hint near the bottom: `← → TO NAVIGATE · F FULLSCREEN · ESC EXIT`.
- A floating live control clamps previous / next / laser / exit, with the
  current page count; the laser draws a red pointer dot over the stage.

---

## 8. Motion

### Library and presets

Motion for Vue `motion-v` drives DOM chrome. Pixi drives canvas motion.

- `springSnappy`: stiffness 460, damping 34, mass 0.7.
- `springSoft`: stiffness 260, damping 30, mass 0.9.
- Menu enter: opacity 0 → 1, translateY -6 → 0, scale 0.98 → 1.
- Menu exit is faster and subtler than enter.
- Selection toolbar enters above the selection, never covers it when avoidable.
- Home hero enters with a soft upward spring.
- Presentation inspector enters with a short vertical spring.
- Canvas hover does not continuously animate; only state changes trigger overlay
  redraws. Caret blink is 530ms.

### Motion rules

- Motion communicates state, location, or hierarchy. It is not decorative noise.
- Respect reduced-motion at the CSS/canvas level for larger translations; keep
  essential state changes immediate.
- Never animate text layout on every frame.
- Never animate a Pixi `Text` texture for hover. Use Graphics/alpha/outline only.
- Drag previews and drop guides are local-only until pointer-up.
- Menu animations must not delay keyboard selection.

---

## 9. Interaction specification

### Documents

- Click a text block to place a caret.
- Drag inside a block to select text. The top command strip becomes the
  selection strip; no second floating toolbar appears.
- `Cmd/Ctrl+A` selects the current block's text.
- `/` at the start of a line opens the slash menu. `↑↓` navigates, `Enter`
  inserts, `Escape` closes.
- Markdown prefixes convert while typing: `# `, `## `, `### `, `- `, `* `,
  `1. `, `[] `, `> `.
- Hover a block: `+` inserts a paragraph; `⋮⋮` drags/opens actions.
- Drop guides show before/after placement. A failed move must not corrupt the
  document.
- Block actions: Duplicate, Move up, Move down, Delete.
- Keyboard: Enter splits, Backspace merges at start, Tab indents, Shift+Tab
  outdents, `Cmd+B/I/U` marks, `Cmd+Z/Shift+Cmd+Z` undo/redo.
- `Escape` leaves text editing and keeps block selection; empty title restores
  `Untitled`.

### Databases

- Single click selects a cell; it does not start editing.
- Double click or `F2` enters text editing. Printable typing starts editing and
  replaces the current value.
- Arrow keys move the selected cell; Shift+Arrow extends a rectangular range.
- `Cmd/Ctrl+C/X/V` copies, cuts, and pastes TSV across the selected rectangle.
- Invalid typed values are rejected cell-by-cell; valid cells still apply in one
  undoable commit, with a bottom notice summarizing rejected cells.
- Column boundaries have a 5px drag target and a `col-resize` cursor.
- View switching never mutates base rows.
- Filter/Sort/Fields menus are DOM overlays; their actions are core commands.

### Presentations

- Single click selects; drag moves; handles resize/rotate.
- Hover shows a quiet outline and move cursor.
- Double click text (or Enter on a text selection) enters text editing.
- Delete removes selection; `Cmd+D` duplicates; `Cmd+G` groups; `Cmd+Shift+G`
  ungroups; `Cmd+[` / `Cmd+]` changes z-order.
- Presentation mode uses Left/Right, PageUp/PageDown, Space, Home/End, `F`, and
  Escape.
- Empty slide guidance disappears as soon as content exists.

---

## 10. Accessibility and responsiveness

- Maintain at least 4.5:1 contrast for body text and 3:1 for large text.
- Focus states must be visible; use Deep Teal outlines, not removal of outline.
- Interactive targets on canvas should be at least 24 × 24px.
- Keyboard access is required for menus, slash commands, block actions, cell
  selection/editing, and presentation mode.
- Do not rely on color alone: pair select/status colors with labels.
- At ≤900px, Home collapses to one column, decorative nav tags collapse, and
  the primary action remains visible.
- Editors target desktop modern browsers; touch support is best-effort.
- Respect `prefers-reduced-motion` for non-essential DOM transitions.

---

## 11. Do / Don't

### Do

- Use the black seal consistently.
- Use one serif display moment.
- Use mono for metadata and shortcuts.
- Use hairline borders and surface layering.
- Use Eucalyptus for selection and active tabs.
- Use Motion for Vue for DOM overlays and Pixi redraws for canvas.
- Keep the primary action black and singular.
- Make keyboard paths first-class.
- Commit database edits through core commands in one undoable unit when batch
  editing.

### Don't

- Don't use an outline logo on Home and a filled logo elsewhere.
- Don't set section headings in serif.
- Don't add shadows, glassmorphism, or heavy gradients.
- Don't fill tabs with black.
- Don't use rainbow status dots.
- Don't display every formatting control at all times.
- Don't rebuild the whole document on a single character.
- Don't animate text rasterization every frame.
- Don't add icons merely to fill empty space.
- Don't bypass core commands from a renderer.

---

## 12. Implementation map

| Concern | File |
|---|---|
| Tokens, base styles | `apps/web/src/styles.css` |
| Fonts | `apps/web/index.html` |
| Brand seal | `apps/web/src/components/BrandMark.vue` |
| Motion presets | `apps/web/src/motion.ts` |
| Home composition | `apps/web/src/pages/HomePage.vue` |
| App header / export | `apps/web/src/pages/DocumentPage.vue` |
| Document toolbar / slash / selection UI | `apps/web/src/components/DocumentSurface.vue` |
| Document canvas interactions | `apps/web/src/editor/DocumentEditor.ts` |
| Database chrome / menus | `apps/web/src/components/DatabaseSurface.vue` |
| Database canvas | `apps/web/src/editor/DatabaseEditor.ts` |
| Presentation chrome | `apps/web/src/components/PresentationSurface.vue` |
| Presentation canvas | `apps/web/src/editor/PresentationEditor.ts` |
| Text rendering | `apps/web/src/editor/textRender.ts` |
| Pixi setup | `apps/web/src/editor/pixi.ts` |

---

## 13. Visual verification checklist

- [ ] Home and editor headers use the identical black seal.
- [ ] No page has more than one 108px serif headline.
- [ ] Database and section titles use sans.
- [ ] Active tabs are Eucalyptus, not black.
- [ ] No cosmetic `box-shadow` or `backdrop-filter`.
- [ ] Long lists and grids use hairline borders and hover washes.
- [ ] Slash menu, selection toolbar, block menu, export menu, and inspector use
      short reduced-motion-safe transitions and are keyboard-accessible.
- [ ] Text selection is visible; the selection toolbar is positioned above it.
- [ ] Block drag shows a before/after guide.
- [ ] Database single-click selects and F2/double-click edits.
- [ ] Column resizing persists to `fieldWidths` and the last column absorbs slack.
- [ ] Presentation empty state uses one serif sentence and one sans hint.
- [ ] Pixi `Text` is not recreated on hover or caret blink.
