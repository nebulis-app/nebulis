# Nebulis design standard

How the Nebulis web app looks, written down so every new screen and component matches it. If your pull request changes
anything a person can see, check it against this file first. [Section 10](#10-checklist-before-you-open-a-pull-request)
is the short version.

The values here come from the running app and from `src/index.css`, which holds the tokens and the themes. If a
component needs a value that is not here, read the app, then add it here.

**These rules apply to every page.** A control's look is decided by what it does, never by which page it is on. Do not
add a rule that names a page as its scope ("the Planner's chips look like this"); if a page seems to need an exception,
change the rule for everyone or change the page. Page and component names below are examples only. Where existing code
breaks a rule, the rule wins: don't copy the exception.

---

## 1. Identity in one paragraph

Nebulis looks like the console next to a telescope at 2 a.m. It is a **neutral graphite** interface with
**one warm amber accent**, dense small type, hairline-bordered rounded cards, and real astrophotography doing all the
colorful work. Headings and numbers are set in **Space Grotesk**; everything else is **Inter**. Chrome stays quiet so the
picture of the object is the loudest thing on screen.

---

## 2. Color

All color is a token. Components use `slate-*` and `accent-*` classes, never raw hexes, so the themes can remap them.

### 2.1 Dark theme (the default, and the one screenshots show)

The base ladder is in `@theme`; the `.dark` class then lifts the middle steps. **Use the "in the app" column.**

| Token | Base (`@theme`) | **In the app (Dark)** | Role |
|---|---|---|---|
| `slate-950` | `#0e0f11` | **`#0e0f11`** | Page canvas, hero banner fill, nav (at 80% with blur) |
| `slate-900` | `#1c1c1e` | **`#191a1d`** | Cards, panels, tables, object tiles |
| `slate-800` | `#2c2c2f` | **`#27282d`** | Inputs, chips, active nav pill, hover fills, card borders |
| `slate-700` | `#3d3e43` | **`#3a3b42`** | Stronger borders, input borders, dividers |
| `slate-600` | `#505158` | **`#565861`** | Disabled, faint dividers |
| `slate-500` | `#74757e` | **`#8b8d96`** | Muted text, small labels (about 5:1 on a card) |
| `slate-400` | `#a3a5ad` | `#a3a5ad` | Secondary text, icons, units |
| `slate-300` | `#c3c5cb` | `#c3c5cb` | Body text on cards, button labels |
| `slate-200` | `#dadbdf` | `#dadbdf` | Default text color (set on `body`) |
| `slate-100` | `#f2f2f4` | `#f2f2f4` | Headings and the one line to read in a panel |

Card border and nav bottom border: `#27282d`.

**Surfaces and text carry almost no hue.** The scale was navy until December 2026; next to a photograph it made the whole
page read blue and purple. A new gray has its red, green and blue within about 10 of each other. Blue, violet and teal
appear only as data (a score band, an object type, a telescope) or in a picture of the sky. Space is the exception: it
keeps the blue-tinted slates, set in its own block.

### 2.2 The accent (amber)

| Token | Hex | Use |
|---|---|---|
| `accent-300` | `#fcd34d` | Light text tint |
| `accent-400` | `#fbbf24` | **Primary button fill** (through the `action` token), active nav text, active tab text, chip text |
| `accent-500` | `#f59e0b` | Focus outline, brand mark highlight, selection ring, wordmark "ulis" |
| `accent-600` | `#d97706` | Hover darken |
| `accent-700` | `#b45309` | Not used on dark surfaces. On Light, `accent-500` `#9a5b00` and `accent-700` `#7d4a00` are the ambers for text |

The primary fill has its own tokens, `--color-action`, `--color-action-hover` and `--color-action-ink` (classes `bg-action`,
`hover:bg-action-hover`, `text-action-ink`), because each theme needs a different fill and ink. Use them, or the shared
`Button`, rather than pairing an accent with white text.

Tints: `accent-500/10` and `/15` for quiet filled chips and buttons, `/30` and `/40` for borders and rings. A quiet
45% `accent-500` tint (`chart-bar-best`) is also allowed on bars that mark the best result of a data comparison, such as
the best stretch, best months or best weeks; it is a data highlight, not an action, so keep it to the best run and keep
the text label.

**Amber Reserve Rule.** Amber means "you can act here" or "this is true right now": the primary button, the active tab,
the focus ring, the selected card ring, the live state. If amber fills more than about a tenth of a screen it has stopped
meaning anything. Never use a second brand color.

### 2.3 Secondary and semantic colors

- **Teal** `teal-400 #2dd4bf`, `teal-500 #14b8a6`, `teal-600 #0d9488`. A scarce marker (the "nebula" dot, storage, capacity). Never a rival to amber.
- **Danger** `danger-500 #ef4444`, `danger-600 #dc2626`. Delete, remove, disconnect, failed. Never decoration.
- **Online / success** pill: emerald text (`~#34d399`) on a 10% emerald fill. Measured on the telescope status pill.
- **Signal scale** (visibility score, planner traffic light). These carry meaning and must not be used as brand colors.

| Band | Hex |
|---|---|
| Ideal | `#34d399` |
| Great | `#10b981` |
| Good | `#60a5fa` |
| Fair | `#fbbf24` |
| Poor | `#f97316` |
| Bad | `#ef4444` |

- **Device state (heater, arm, anything the hardware is doing).** An "on" state that is true right now takes the amber live-state treatment: the status word in `accent-400` (`accent-700` on Light) with a 6px `accent-400` dot before it. Off or unknown stays muted `slate-400`, no dot. The On/Off buttons beside it stay neutral (secondary) and never change fill, so the state is read from the status line, not the buttons. Emerald is for connection and success (the status pill), not for a device that is working. Switches follow section 2.5. Amber is still limited to one or two live states per view; if a screen would show more than two at once, keep only the primary one amber. Example: Dew heater "On" on Setup.

- **Object-type dots** (library cards, catalog chips): galaxies violet, nebulas sky-blue/cyan, clusters amber, other slate.
- **Warning and in-progress statuses** use the semantic `amber-*` steps (warnings, in-progress pills, the Fair score band, cluster dots). These are status colors, not the brand accent: `index.css` remaps them for Light and Night. Never use `amber-*` for buttons, selected states, links or focus; those take `accent-*` and `action`. On Light, status **text** takes one darker shade per hue (`#b91c1c` red, `#047857` emerald, `#92400e` amber); fills and dots keep their colors. Text on a dark surface (a photograph, the sky map, a dark chip) stays bright: put `on-dark` on it or on the box around it.

### 2.4 The other themes

Themes are token remaps of the same classes. Never write `isNight ? x : y` in a component.

| Theme | Canvas | Surfaces | Accent | Notes |
|---|---|---|---|---|
| **Light** | `slate-50` remapped to `#f3f3f5`, cards (`white`) `#ffffff` | slate 50-500 remapped, with 400 and 500 darker so muted text passes AA; 600-900 are the base column | Amber text is accent-500 `#9a5b00`; primary buttons are bright amber `#f5b31b` with dark ink `#1c1c1e`, as in Dark | Hero banners that carry a photograph stay `slate-950`: "the window rule" |
| **Dark** | `#0e0f11` | table above | amber | Optional "Nebula backdrop": Carina frame and violet/teal/pink glows in the side gutters, 22% opacity, never behind content |
| **Dark (classic)** | `#0a0e17` | Dark's navy surfaces of before December 2026: `#141c2f`, `#212b43`, `#2e3b58` | amber | A color variant of Dark, not a design of its own: `<html>` carries `dark dark-classic`, so a `.dark` rule covers both. Design and check in Dark; never add a rule for this one beyond its tokens |
| **Space** | near-black violet `rgba(6,5,15,.96)` | violet-tinted slates | **violet** `#8b5cf6` / `#a78bfa` | Twinkling starfield |
| **Night** | `#000000` | `#0a0000`, `#1a0505` | **red only**. Text `#f04444` to `#cc3434`; fills, borders and tints `#882222` and darker | Red-light mode, images dimmed. Preserves dark adaptation. Text people read or press is 4.5:1 or more, and a sentence of 13px or larger counts as read, even in the muted color; micro-labels, short captions and large figures 3:1 or more (`night-mode-contrast.spec.ts`, `readability-contrast.spec.ts`). Map controls, markers and telescope dots are red too. The text steps come from `--night-text`, `--night-muted` and `--night-label`, so never brighten a fill to make its text readable |


### 2.5 Selected and active states (the one rule set)

First ask what the control does. The answer picks the look. Nothing else does.

| # | The control... | Look | Examples |
|---|---|---|---|
| 1 | **Moves you to another part of the app** | Nav pill: `slate-800` fill, amber text | Top nav, Settings sidebar |
| 2 | **Switches sections of one page**, each with its own content | Underline tab: amber text, 2px amber underline | Discover / Wishlist, All / Imaged / Remaining |
| 3 | **Picks a value or a view that always has one** | **Neutral selected**: `slate-100` fill, `slate-900` text | Segmented controls, choice chips: category, type, duration, grouping |
| 4 | **Narrows a list from inside the filter system**: the Filters button, a pill inside its popover, a toolbar filter toggle (Favorites), a removable active-filter chip | **Amber tint**: `accent-500/15` fill, `accent-400` text, `accent-500/30` inset ring | Filters with a count, a catalog pill in the popover |
| 5 | **Picks one row of a menu or dropdown list** | `slate-800` row fill, trailing check | Sort menu, site picker |
| 6 | **Turns a setting on or off, applied at once** | Switch: amber track when on, `slate-600` when off | Settings rows, tracking |
| 7 | **Ticks an option in a popover, menu or form** | Checkbox: `accent-500` box with a dark check | Not yet imaged |
| 8 | **Marks cards or tiles chosen for a bulk action** | 2px amber ring and a round amber check badge | Library selection |

Deciding between 2 and 3: if choosing it swaps what the page is about, it is a tab. If the same kind of list or panel
stays and only changes what it holds or how it is arranged, it is a choice. A row of links that changes the list (a
category row) is a choice.

Deciding between 3 and 4: **look at where the control lives.** Inside the filter system it is amber, including a
popover's own "All" pill. On the page itself, and in any other popover (View, settings), it is neutral.

Rules for all of them:
- **A filled amber background behind a text label is never a selected state.** That fill belongs to the primary button. A switch track, a checkbox box, a check badge and the numbered dot of a progress indicator are marks, not labeled fills.
- A count inside a selected chip or segment takes the label's ink at 60% opacity. On a white toolbar button (Light) and in Night that fade cannot be read, so `toolbar-count` raises it. A tab's count is a small pill: `slate-800` when idle, `accent-500/15` with the tab's color when active. It is `components/ui/TabCount.tsx`.
- Unselected choice chips are `slate-800` fill with `slate-300` text; unselected segments have no fill.
- State is exposed to assistive tech: `aria-current` (links), `aria-selected` (tabs, options), `aria-pressed` (chips, segments), `aria-checked` (switches, checkboxes, radios).

**Per theme.** The meaning stays the same in all four:

| State | Dark | Light | Space | Night |
|---|---|---|---|---|
| Neutral selected (3) | `slate-100` on `slate-900` ink | Inverted: dark `slate-800` fill, white text | As Dark | Raised red `#2a0808`, `#f04444` text (`chip-selected`) |
| Amber text (1, 2, 4) | `accent-400` | `#7d4a00` (`accent-700`) for tabs, tab counts and filter tints; `#9a5b00` is too faint on a tint | `accent-400` violet | `accent-400` red |
| Amber tint (4) | tint above | same tint, `#7d4a00` text. Not a solid fill | violet tint | red tint |

**Code.** These looks live in `components/filters/selection.ts` (`TAB_ACTIVE`, `TAB_COUNT_ACTIVE`, `choiceSelected`,
`FILTER_ON`, `segmentGroup`, `segment`, `toolbarIdle`) and the shared `Pill` (`kind="filter"` or `"choice"`). Use them;
do not write a selected style out on a page. `choiceSelected` carries `chip-selected`, without which Night turns a
neutral selection almost black.

### How the themes are built

Themes are token overrides in `src/index.css`, not logic in each component. Tailwind compiles every utility to `var(--color-*)`, so one block restyles the whole app.

- `.night` turns every `accent-*` value red, and `.space` turns them violet.
- `.light` redefines `slate-50` to `slate-500`, `white` and the `accent-*` steps with darker values. `slate-600` to `slate-900` stay as they are, because they already read well on a light surface.
- A new light color should come from an existing `slate-*` or `accent-*` token. A hardcoded value misses later tuning. `tests/e2e/light-mode-contrast.spec.ts` checks real contrast.

---

## 3. Typography

Both fonts are self-hosted (the app runs offline on telescope networks).

| Voice | Font | Used for |
|---|---|---|
| **Display** | Space Grotesk (700 titles, 600 section headings) | Page titles, section headings, object names, catalog numbers, big figures, the wordmark |
| **Body** | Inter (400/500/600) | Prose, controls, table cells, form labels |

**Two Voices Rule.** Space Grotesk speaks, Inter works. Never set a paragraph or form label in Space Grotesk. Never set a
catalog number or statistic in Inter. (This is a font-pairing, not a serif: the app has no serif anywhere. Space
Grotesk's quirky `a`, `g` and `1` can look slab-like at small sizes.)

Measured in the running app:

| Element | Font | Size / weight | Color |
|---|---|---|---|
| Hero page title ("Library", "Explore") | Space Grotesk | 20px / 700 | white |
| Object name on hero | Space Grotesk | 42px / 700, leading 1.05, tracking -0.025em | white |
| Big forecast word ("Great") | Space Grotesk | ~44px / 700 | band color |
| Plain page title, no banner (shared header, Explore) | Space Grotesk | 24px / 700 | `slate-100` |
| Section heading ("Best tonight from your site") | Space Grotesk | 18px / 600 | `slate-100` |
| Card title | Space Grotesk | 18px / 600 | `slate-100` |
| Tab (active) | Space Grotesk | 14px / 500 | amber |
| Body, controls, buttons | Inter | 14px / 400-600 | `slate-200`/`300` |
| Panel facts and small body | Inter | 13px | `slate-300` |
| Micro-label | Inter | 10-11px / 500-600, **uppercase**, tracking 0.12-0.16em | `slate-500` |
| Wordmark | Space Grotesk | 24px / 700, tracking -0.025em, "Neb" `slate-100`, "ulis" `accent-500` | |

Rules:
- **Micro-label rule.** Uppercase, 10-11px, wide tracking, muted. It sits above or below its value and never competes with it; the value is body-sized or larger in primary ink.
- **Tabular rule.** Anything that counts, ticks or compares (times, magnitudes, scores, sizes) uses `tabular-nums`.
- Density is the default. 13px body and 11px labels with generous hit areas around them.

---

## 4. Layout

- **One column.** Page content sits in a centered column, `max-width 112.5rem` (1800px), padding `16px` mobile / `24px` sm / `32px` lg, `py-8`. The nav uses the same column so the logo, tabs and status line up. A section that invents its own max-width is a bug.
- **Grids** grow with the screen: 2 columns on a phone for tiles, 3 at `sm`, 4 to 6 on a wide desktop. Library tiles measured 326px wide at 1440.
- **Nav bar:** sticky, 65px tall, `slate-950` at 80% with `backdrop-blur-xl`, 1px bottom border (`slate-800`).
- **Spacing** is a 4px rhythm: `gap-1.5` inside a control cluster, `gap-3`/`gap-4` between facts, `p-5` inside panels, `py-8` between sections. Use rem steps so spacing follows the user's interface scale.
- **Scale:** the root font grows past 1920px (16px up to 20px), so spacing must not be hard-coded in px.
- Banners share one interior floor (`hero-min-h`: 4.5rem on phone, 11rem from `sm`) so all page banners match.

### Sticky elements

The main nav stays on screen (`sticky top-0`, 65px). Anything else that sticks to the window goes at `top-16` or lower, or it slides under the nav; `top-0` is only right inside a scroller of its own, such as a modal body. `html` has `scroll-padding-top` so `scrollIntoView` and anchor links stop clear of the nav. Never set `overflow-x: hidden` or `overflow` on `body` (`clip` is what it has): that makes body a scroll container and silently unsticks everything. The parent of a sticky element limits how far it can travel, so a sticky element in a wrapper of its own height never sticks. `tests/e2e/sticky.spec.ts` pins this.

---

## 5. Shape and depth

**Radius is chosen by role, not box size. Five steps, no in-betweens.**

| Radius | Role |
|---|---|
| 8px (`rounded-lg`) | Small controls, thumbnails |
| **12px (`rounded-xl`)** | **Buttons, inputs, nav pills (including the telescope and location pills), segmented controls** |
| **16px (`rounded-2xl`)** | **Cards, panels, tables, popovers, a collapsed hero banner** |
| 24px (`rounded-3xl`) | An open hero banner, modals |
| full | Chips, status badges and tags, dots, avatars, switches |

- Photography may be square-cornered (mosaic wall tiles). UI chrome never is.
- **Border, not box.** At rest a card is a 1px border plus a tonal step (`slate-900` on `slate-950`). No resting shadow.
- **Shadow only when something floats or lifts:**
  - Hero banner: `0 24px 60px -34px rgba(0,0,0,.9)`.
  - Card hover: lift 2px with `0 12px 40px -8px rgba(0,0,0,.3)`, 0.2s ease (transform and shadow only).
  - Menus and popovers: `shadow-lg`. Modals and the lightbox: `shadow-2xl`.
- Interactive state arrives as a `ring-1 ring-inset` (accent or neutral), never a thicker border, so geometry does not shift.
- Icons: single-weight line icons (Lucide) at 14-20px, muted (`slate-400`) when they head a panel, card, page or dialog, and when inline. An icon that only names a section is not something to act on, so it is never amber.

---

## 6. Components

Start from the shared component when there is one. Most of what follows is already built.

| You need | Use |
|---|---|
| A button, or a link that looks like one | `components/ui/Button.tsx`, `components/ui/buttonClass.ts` |
| A dropdown | `components/ui/Select.tsx` |
| A checkbox | `components/ui/Checkbox.tsx` |
| Tabs, chips, segments, filters that are on | `components/filters/selection.ts` |
| A Sort button and menu | `components/filters/SortMenu.tsx` |
| A settings row, section, switch | `components/settings/SettingsUI.tsx` |
| A card panel | `components/ui/Panel.tsx` |
| A modal | `components/ui/Modal.tsx` |
| A collapsible page banner | `components/ui/CollapsibleHero.tsx` |

### Primary button
`<Button>`: `accent-400` fill (`#fbbf24`) with near-black text (`#141414`) in Dark, `#f5b31b` with `#1c1c1e` on Light, through the `action` tokens (`bg-action text-action-ink`), never an accent class or an inline color. **40px tall, 12px radius**, 16px side padding, 14px / 600, icon plus label with an 8px gap. `size="sm"` is 32px tall with 12px text, for toolbars and cards. Example: Plan my night, Add observation.
Hover darkens (`action-hover`). When it is off, see **Buttons that are off** below.

**One filled primary per view.** A screen carries one filled `accent-400` button, the page's main action (Add observation on an object page). Any other amber action on the same screen, such as a tab's own next step ("Review Nov 20 · 14 frames" on the Subframes tab), is the quiet amber button below, never a second fill. Two filled buttons in two shades of amber read as two competing primaries, and the Amber Reserve Rule is about exactly that. When a tab's task really is the main thing on the page (an empty state with a single call to action), that button may be the filled one; the page's banner button is then quiet.

### Quiet amber button
Fill `accent-400/15`, text `accent-400`, 12px radius, 40px tall, `10px 16px`, 14px / 600, optional 1px `accent-500/30` ring. Example: Add (library), Add image.

### Quiet danger button
Fill none, text `red-300` (`red-700` on Light), 1px `red-500/30` inset ring (`red-200` on Light), 12px radius, 40px tall, 14px / 500 (12px only in a compact row of 32px buttons), leading `Ban` or `Trash2` icon, hover fills `red-500/10`. For an action that changes many things at once but can be undone or is not a delete (Reject N bad frames). It is never filled: a filled red button is the confirm step of the dialog it opens, which names the count and says whether anything is deleted. A real delete uses the `danger-500` text of the Ghost / icon button and its own confirmation.

### Secondary button
Fill `slate-800` at about 70%, text `slate-200`, 12px radius, 40px tall, `10px 16px`, 14px / 500, leading icon. Example: Filters, View.

### Ghost / icon button
No fill, muted text, hover fills `slate-800`. 36-40px hit area, always an `aria-label`.

### Buttons that are off
Change the colors, never the opacity. Fading takes the label down with the fill until it cannot be read: red text at 50%
on a dark card is about 2:1.

| Button | When it is off |
|---|---|
| Primary | Gray fill (`slate-800`, `slate-100` on Light), muted label, 1px inset ring |
| Secondary, quiet amber | No fill, muted label, faint 1px inset ring |
| Ghost with a label | No fill, muted label |
| Danger | No fill, its own red at 75%, faint 1px inset ring |
| Icon only | 65% opacity |

- The muted label is `text-action-off` (`--color-action-off`), which every theme sets for itself.
- The label keeps at least 3:1 against what is behind it, in every theme.
- On a surface that is neither dark nor white, such as the Planner timeline's blue header on Light, an off button keeps a gray fill so its label can be read.
- Nothing is faded twice: no `disabled:opacity-*` on a `Button`, and no fade on a row or panel around buttons that are already off.
- `Button` and `buttonClass` do this by themselves. Older buttons with their own `disabled:opacity-*` move over when they are touched.
- The Mac app follows the same table.

### Tooltips
Tooltips explain or help you find a control. They do not repeat what a control already says. Use `components/ui/Tip.tsx`; do not put a native `title` on a button or link.

- **Icon-only controls** get an `aria-label` and a tooltip. The tooltip may be the same words as the accessible name.
- **Disabled controls** get a tooltip only when there is a reason to explain why they are disabled.
- **Text or icon-plus-text controls** get a tooltip only when it adds something the visible label does not: a keyboard shortcut, the exact scope or count, what will happen to the data, or what an abbreviation or status means.
- **No duplicate tooltips.** If the tooltip says the same thing as the button ("Favorites", "Test", "Rescan", "Refresh", "Select", "Edit", "Run now"), omit it. Visible text plus `aria-label` where the label can hide on narrow screens is enough.
- **Truncated text** may keep a native `title` to expose its full text. That is text overflow, not a control hint.

### Input
Full width, 40px tall, `10px 16px` (left padding 44px when it has a leading search icon), **12px radius**, 14px text, fill `slate-800` at about 70%, 1px border `slate-700`. Placeholder `slate-500`.
Focus: amber border at 40% and an amber ring at 30%; the global `*:focus-visible` is a 2px `accent-500` outline with 2px offset.

**Dropdowns** are inputs: `components/ui/Select.tsx`, never a bare `<select>`. It keeps the native control (keyboard, screen readers, the phone's picker) but turns off the browser's look (`appearance-none`), because Safari otherwise draws it about 22px tall whatever the padding says, and draws a 16px `ChevronDown` in `slate-400` 12px from the right. `size="sm"` is the 32px compact form (12px text) for control panels, toolbars and a choice inside a sentence. `tests/frontend/designRulesGuard.test.ts` fails on a new bare `<select>`.

**Dropdown width** follows where the dropdown sits, not the page:

| Where | Width |
|---|---|
| Settings row, toolbar, or inside a sentence | **As wide as what it shows** (`className="w-auto"`), right aligned in a Settings row. Never a fixed width picked by eye: it leaves an empty stretch inside the box. |
| Form field in a dialog or a stacked form, under its own label | Full width, like any input (the default) |

A native `Select` sizes itself to its longest option. `TimeZonePicker` sizes to the chosen zone, truncating if there is no room; its menu stays at least 320px wide. `tests/e2e/settings.spec.ts` holds the time zone case.

**Time zones** use `components/ui/TimeZonePicker.tsx`: the dropdown look, opening a searchable list (city, region or UTC offset) in a 16px-radius menu, with `TimeZoneNote` for the next clock change.

### Chips (pills)
Full-round, `4px 10px`, 12px / 500. Used two ways, told apart by section 2.5: **choice chips** on the page (neutral selected) and **filter pills** inside a Filters popover or as removable active filters (amber tint). A count inside a chip is one size smaller at 60% opacity.

### Segmented control
For picking exactly one of two or three views of the same list (Explore: Up tonight / Visible from here / Everything). 40px tall, 12px radius, 1px `slate-700` inset ring, 4px inner padding, no fill. Segments are 32px tall with 8px radius, 12px / 500. Selected: neutral selected (section 2.5, row 3). Unselected: `slate-300` text, hover `slate-800`. Buttons are `aria-pressed` or radios. Use choice chips when there are more than three choices or the row has to scroll or wrap. This is the only segmented style, in pages, dialogs and Settings alike.

### Tabbed page header
A page with tabs has one header, `components/ui/TabbedPageHeader.tsx`: title, then tabs, then what belongs to the whole page (figures, search or buttons) at the far right, on one row over one rule. On a phone the title and the right-hand part share the first line and the tabs sit under them. Never stack a title row over a tab row, and never give the tab strip a second rule. On Projects, where View or Sort is the list's only tool, it sits with the page's buttons. Tabs that switch part of a page (a project, an object, a night) are not page tabs and stay where they are.

### List toolbar placement
Left: what is being shown (status tabs or the segmented control), then the result count. Right: the tools that adjust the list, in the order search (when the toolbar has its own), **Filters**, Sort. Filters opens a popover aligned to its right edge.

### Filters and Sort buttons
The two are a matching pair, 8px apart, both secondary buttons: 40px tall, 12px radius, `slate-800` at 70% with a 1px `slate-700` inset ring (white and `slate-200` on Light), 14px / 500, a 16px Lucide icon then text. No label sits outside either button. Never use a native `<select>` for sorting a list.

- **Filters:** `Filter` icon, the word "Filters". When anything inside is on, it takes the amber tint (`accent-500/15` fill, `accent-400` text, `accent-500/30` ring) and a count badge. On a list page the word may be hidden on a phone (Catalogs does); keep it where there is room.
- **View:** the same button with the `SlidersHorizontal` icon.
- None of the three has a chevron.
- **Sort:** `ArrowUpDown` icon, then the **current choice** ("Best", "Catalog order"), never the word "Sort". Icon only on a phone. It never turns amber: an order is always chosen, so it is not a live filter.
- **Sort menu:** 208px wide, 16px radius, aligned to the button's right edge. One 14px row per choice; the selected row has a `slate-800` fill and a trailing check.
- **Keyboard:** opening focuses the selected row; arrow keys, Home and End move; Enter picks; Escape closes. Picking or Escape returns focus to the button.
- **Code:** use `components/filters/SortMenu.tsx` for Sort. Do not rebuild it on a page.
- **When there is a View button:** a list that also has display settings (layout, grouping, tile size) puts them and the sort order together in one **View** popover (`SlidersHorizontal` icon, the word "View"), and has no separate Sort button. A list whose only such setting is the order uses the Sort button. The choices inside View are neutral selected (section 2.5, row 3), because View arranges the list and does not narrow it. The order of buttons is search, Filters, then Sort or View.

### Tabs (underline)
Display font 14px / 500. Inactive `slate-400`; active text and its 2px underline are the amber text color of section 2.5 (`accent-400`; `#7d4a00` on Light), over a 1px `slate-800` rule. A count badge sits beside it as a small pill (section 2.5). Compact tab rows inside a panel may drop to 13px; nothing else changes.

### Navigation
Pills in the nav: 36px tall, `8px 12px`, **12px radius**, 14px / 500 Inter with a 16px icon. Inactive muted text, hover `slate-800`. **Active: `slate-800` fill, amber text.** Right cluster, 8px apart with no dividers: the telescope status pill and the location pill, which share one quiet style (`navPillClass`: 36px tall, 12px radius, 14px / 500 `slate-300`, 16px icon, no outline or fill at rest, `slate-800` fill on hover and while the menu is open; the location picker inside a page keeps an outline and fill), then the Settings ghost button and a round 36px avatar with a 1px ring. The telescope icon alone carries state: emerald when all are online, amber when only some are, muted when none are.

### Object card (library tile)
`slate-900` fill, 1px `slate-800` border, **16px radius**, no resting shadow. Top ~60%: the photograph, with the catalog id in Space Grotesk 20px / 700 white over a bottom gradient, and a small type dot top-left. Below: common name (Space Grotesk 18px / 600), aliases (11px, `slate-500`), then a footer row with the type (dot plus label) left and the observation count (calendar icon and number, "N observations" in the tooltip) right. From `sm` up the footer is always one line and a long type truncates; on phones it wraps and shows "N observations" in full. Hover lifts 2px. A selected or imaged card gets an amber 2px ring and a round amber check badge.

### Hero banner (signature)
`slate-950` panel, **24px radius** open and **16px** when collapsed to a slim bar, `.hero-panel` shadow, a deep-sky photograph bleeding from the right behind a horizontal scrim. Left: small muted icon, then the Space Grotesk title, then a divided row of stats ("68 Objects | 168 Observations | 2 days ago Last Observation") with the value in white/`slate-100` and the caption in `slate-400`. A chevron at the far right collapses it. It stays dark in every theme.

### Score dial (signature)
A circular arc in the score band's own color with a soft bloom, the number in Space Grotesk at about 30% of the dial size, the band name below in 8px uppercase tracked type. Arc sweeps once over 900ms, `cubic-bezier(0.22, 1, 0.36, 1)`.

### Chart bars
Bars that only compare amounts (hours by month, by telescope, by filter) are neutral: the `chart-bar` class, which each theme sets for itself. They are never filled with action amber, because there is nothing to act on. One exception: a bar that marks the best result of the comparison (the best run, best months, best weeks) may take the quiet accent tint `chart-bar-best`, because it marks a result rather than an action. Keep every other bar neutral and keep the text label. All bars of a chart share one scale from zero, and the number sits above the bar or at the end of its row. Two kinds keep a color: a progress bar for something running or a goal being filled is amber, and bars whose color carries a meaning (weather, scores) use section 2.3.

### Planner timeline
Night-sky gradient panel (a picture of the sky, so it may be blue), hourly rows with 11px time labels, a vertical color stripe per hour (emerald visible, blue good, orange/red partial, amber transition), a coral "NOW" line with a pill, dashed outline for the drop zone, and pill chips for suggested targets (full-round, 1px border, name plus "peaks hh:mm" plus a plus icon).

### Target cards (Explore, Wishlist and any card that offers something to image)
240px wide in a carousel, or a grid cell. `slate-900` solid fill, 1px `slate-800` border, 16px radius. Stat labels are micro-labels (section 3: uppercase, tracked, `slate-500`) and their values are Space Grotesk, tabular. Photograph with photo labels (see Overlay chrome) overlaid ("Up tonight" with a green dot, scope and check icons) and the name in white 16px / 600 over a gradient; below, a type line with a small status tag ("Fits", "Mosaic", "Tiny" as 11px `slate-800` pills, "Fits" in green), three small stats (Max alt / Best / Mag in micro-label over value), then a ghost "Wishlist" button and an amber "Plan tonight" button. Category tiles are large photo cards with Space Grotesk 24px / 700 white titles.

### Overlay chrome on photos
Two kinds, the same in every theme, because the picture under them is dark or bright whatever the theme:
- **Text labels** (a visibility label, a time left chip): full-round, `slate-950` at 70%, 1px white at 15% ring, white 11px / 500. Darker than glass so the words stay readable over a bright nebula.
- **Glass controls** (icon buttons, viewer toolbars): `bg-black/30` with `backdrop-blur-sm`.
No scrim per image. A selected choice on dark media is white with `slate-900` text.

### Settings rows
Left sidebar of 36px items with 16px icons (active: `slate-800` fill, amber text), group labels in 11px `slate-500`. Content: section title 14px / 600 white with a 13px muted description, then a 16px-radius `slate-900` panel containing rows divided by 1px `slate-800` lines; toggles are small pill switches, amber when on.

- **Order by where it is saved:** sections kept in this browser and applied at once come first; sections saved for the whole server (they need **Save**) come last. Each section description says which it is. When a person cannot change a server setting, show it disabled and say that only an admin can, never a control that takes the click and cannot be saved.
- **A section is a group:** do not give one row a section of its own when it belongs with a neighbor.
- **Group header:** a strip inside the panel that names the rows under it: 13px / 600, `slate-100` (`slate-900` on Light), sentence case, on a fill slightly darker than the panel. Never smaller or fainter than the row labels it heads. Use `RowGroup` in `components/settings/SettingsUI.tsx`.
- **Row:** 13px / 500 label on the left, its control on the right (stacked on a phone), `14px 20px` padding. Use `Row` in `components/settings/SettingsUI.tsx`.
- **Help** that explains the setting goes behind the (i) beside the label (`description`).
- **Note:** text about the current choice that has to stay in view (a warning, an error, when the clock next changes) sits directly under the label at 12px, 2px below it (`note`). Muted by default, amber for a warning, red for an error. Never give it a row or a strip of its own under a divider: one setting then looks like two.
- **Controls** follow Dropdown width above. A text button beside a control keeps a 36px tall hit area.

---

## 7. Imagery

- Real astrophotography is the color. Never decorate with stock gradients, 3D renders or illustration.
- Photos sit in cards with 16px radius, or full-bleed behind a banner with a scrim that is opaque at the text and thin at the picture.
- Placeholders: `slate-800` to `slate-700` diagonal gradient with a slow 2s pulse.
- No neon sci-fi HUD: no scan lines, cyan glow, gradient beacons or gamified chrome.

## 8. Motion

Short and functional. Colors cross-fade at 150ms; cards lift 2px in 0.2s; the score arc sweeps once in 900ms; the nebula/space backdrops do not animate (space has a slow starfield twinkle). Nothing pulses for decoration. Nothing lifts on touch.

---

## 9. Do and don't

**Do**
- Use `slate-*` and `accent-*` tokens for all color.
- Keep cards flat at rest with a 1px border.
- Pick radius from the role table (12 controls, 16 cards).
- Label with 10-11px uppercase tracked micro-labels above or below larger values.
- Use Space Grotesk for names, numbers and headings; Inter for everything else.
- Use real captures as the only decorative imagery.
- Give icon-only buttons an `aria-label` and a 36-40px hit area.
- Put a tooltip only where it explains an icon-only control, a disabled reason, or something the visible label does not say.

**Don't**
- Hardcode a hex or a second brand color, or use `amber-*` for the brand accent instead of `accent-*` and `action` tokens.
- Set a paragraph in Space Grotesk, or a headline figure in Inter.
- Add a resting shadow to a static card, or a glow to an amber button.
- Invent a radius that is not in the table in section 5, or a new max width.
- Use serif type anywhere. The app has none.
- Use teal or any signal color as decoration.
- Put a tooltip on a text button to repeat its own label.

---

## 10. Checklist before you open a pull request

- [ ] Colors come from section 2 (`slate-*`, `accent-*`, `action` tokens). No hex. `amber-*` only for semantic warning, in-progress and signal colors.
- [ ] One filled primary button per view. A delete is filled red only on its confirm step.
- [ ] Every selected state matches a row of section 2.5, picked by what the control does.
- [ ] Buttons, dropdowns, tabs and switches are the shared components, not a copy.
- [ ] Lists use the toolbar placement and the shared Filters and Sort buttons.
- [ ] Headings and numbers in Space Grotesk, everything else Inter. Figures are tabular.
- [ ] Controls 12px radius, cards 16px, chips and badges full-round.
- [ ] Cards flat with a 1px `slate-800` border; shadow only on hover or float.
- [ ] Icon-only buttons have an `aria-label` and a 36-40px hit area.
- [ ] Tooltips add information or explain an icon; no text button repeats its label in a `Tip`.
- [ ] You looked at it in **Dark, Light, Space and Night**, and at phone width (390px).

`tests/frontend/designRulesGuard.test.ts` and `tests/e2e/design-rules.spec.ts` check some of these automatically.
