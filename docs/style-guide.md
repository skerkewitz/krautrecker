# Style guide

This document names the parts the interface is built from: the layout, the colours and the
components. With a name for every part, a request can say "show that as a Tag" or "use secondary for
it" and get exactly that, and a change reuses an existing part instead of inventing a new look. The
live samples are in the app under ☰ → Style guide (`src/ui/StyleGuide.tsx`), and the values are in
the code: colours in `src/ui/palette.ts`, components in `src/ui/kit.tsx` with their CSS in
`src/ui/kit.css`.

## Every area is an island on a dark ground

The window is a set of islands: rounded, bordered panels standing on a darker ground, with a 6-pixel
gap between them. The toolbar, the left sidebar, the editor, the bottom panel and the IR view are each
one island. The activity bar and the status bar stand on the ground itself, because they navigate and
report rather than hold content.

The islands exist because a flat, all-dark layout hides what belongs together. We compared Native
Instruments' Maschine before and after its flat redesign: the newer version reads better, but its
panels run into each other, so you cannot tell where one ends. JetBrains went through the same and
moved its IDEs to an island layout for that reason. Islands keep the readable type and calm colours
of a flat design and bring back the clear borders.

Inside an island, the parts stack in a fixed order:

1. An **IslandHeader** with the island's title or its tabs, and actions such as close at the right.
2. Optionally an **IslandToolbar** with the controls that act on what the island shows.
3. The body. A canvas that draws data (tracker, piano roll, song lanes, IR) sits on the `sunken`
   colour, a shade darker than the island, so the data stands apart from the controls around it.

The gaps between islands are also the resize handles: dragging a gap resizes the islands on either
side, and a `secondary` line shows in the gap while you hover or drag.

## The colour scheme

Every colour has a name, and the code uses only names: CSS reads `var(--primary)`, the canvas views
read `palette.primary` through `theme.ts`. The values live in `src/ui/palette.ts`, which writes them as
CSS custom properties before the app renders, so CSS and canvases cannot drift apart.

### Surfaces and lines, from dark to light

| Name | Used for |
| --- | --- |
| `ground` | The background between the islands |
| `sunken` | Data canvases inside an island: tracker, piano roll, song lanes, IR |
| `inset` | The boxes of editable values: inputs, selects, number fields |
| `surface` | The body of an island |
| `raised` | Island headers, and cards inside an island (scene headers, track labels) |
| `control` | Buttons |
| `hover` | The active tab, and buttons under the pointer |
| `selected` | The selected list item, track or tracker header |
| `border` | The outline of an island |
| `divider` | Lines inside an island, and the borders of controls |
| `dividerStrong` | A control's border under the pointer, bar lines in the piano roll |

### Text

| Name | Used for |
| --- | --- |
| `text` | All normal text |
| `textMuted` | Labels, hints and secondary information. It keeps 4.5:1 contrast on every surface. |
| `textFaint` | Placeholders and decoration only; never for information, because it fails contrast |
| `onAccent` | Text on a filled accent colour, such as a Tag or a lit M or S button |

### Accents

Each accent has one meaning, and that meaning is the same everywhere:

| Name | Means | Examples |
| --- | --- | --- |
| `primary` | What is current or selected | The selected cell and scene, the active tab, the cursor box, solo |
| `secondary` | Information and focus | Keyboard focus, links, comments, the hovered sash |
| `success` | Something is on or playing | Lit Loop and Follow buttons, the playhead, voices in use |
| `warning` | Needs attention | Warnings, a muted track |
| `danger` | An error or a destructive action | Errors, voices over the limit, Delete on hover, edit mode |

Every accent has a `Soft` variant: a dark tint used as the background behind that accent, such as
`primarySoft` behind the current scene. `successBright` and `dangerText` are lighter versions for
small marks and text on dark surfaces, where the base colour would be too dark to read.

### Track colours and data colours

`TRACK_COLORS` in `palette.ts` gives every track position its colour (`--track-1` to `--track-10`).
It is used for the TrackChip, the clips in the scene grid and the song view, and the notes in the
piano roll, so a track has the same colour in every view. Neighbouring colours differ in lightness as
well as hue, so they stay apart for colour-blind eyes.

The tracker draws each field in its own colour (note, volume, pan, delay, effect, chord). These are
data colours, not part of the scheme, and live in `theme.ts` next to the tracker's row colours.

## The components

All components are in `src/ui/kit.tsx`, except MuteSolo, which reads the project and lives in
`src/ui/MuteSolo.tsx`.

| Component | What it is | Where it is used |
| --- | --- | --- |
| **Island** | A rounded, bordered panel; `row` lays its children out in a line | The toolbar, sidebars, editor, panel, IR view |
| **IslandHeader** | The bar on top of an island: a title, tabs, and actions | Every island except the toolbar |
| **IslandToolbar** | A row of controls under the header | The song view's order buttons, the tracker's scene bar, the piano roll bar |
| **TabBar**, **Tab** | Tabs that switch what an island shows | Song, Scenes and Tracker; the panel's tabs |
| **Section** | A titled group of fields, separated from the one above by a line | The device editor, the cell details in the scene grid, the Hardware view |
| **Row** | A form line: a label on the left, its control filling the rest | Device, sample and hardware settings |
| **ValueField** | A short label beside a boxed value; `highlight` shows it in `primary` | BPM, LPB, TPL, Oct and Step in the toolbar; V, P and T |
| **NumberInput**, **Slider**, **NoteInput** | A clamped number field, a slider with its value, a MIDI note with its name | Inside Row and ValueField |
| **List**, **ListItem** | A list with one selected item | Devices, samples, the order list |
| **Button** | A plain `<button>`; `className="danger"` for a destructive action | Everywhere |
| **ToggleButton** | A button that stays lit while its setting is on, in `success` or, with `tone="danger"`, in `danger` | Play, Loop, Follow, Edit |
| **IconButton** | A button that shows only an icon, with an accessible name | Close, the layout toggles |
| **ButtonRow** | Buttons side by side that wrap when space runs out | Under the device and order lists |
| **Divider** | A thin vertical line between groups of controls | Toolbars |
| **Spacer** | Pushes what follows to the right end of a row | Panel header, toolbars |
| **Badge** | A count in a pill, in one of the six tones | Problems and comments on the panel tabs |
| **Tag** | A short filled label, in one of the six tones | LOOP on a scene, a cell's mix override |
| **TrackChip** | The colour mark of a track, `md` or `sm` | Track labels, lanes, cell details, piano roll bar |
| **LinkMark** | ⛓ and the number of scenes a linked clip plays in | Scene grid cells, the piano roll bar |
| **Kbd** | A key or key combination | The shortcuts dialog |
| **Dialog** | A modal box; Escape or a click outside closes it | Keyboard shortcuts, the style guide |
| **MuteSolo** | The M and S buttons of a track | The scene grid, song view and tracker |

The tones of Badge and Tag are `neutral` and the five accents, with the meanings from the colour
table: a warning count is a `warning` Badge, the loop point is a `success` Tag.

## Type and spacing

The interface uses the system font at 13 pixels. Island and section titles are 11-pixel uppercase in
`textMuted`, so they read as labels rather than content. Numbers, note names, hex values and line
numbers use the monospace font (`--font-mono`), so columns of values line up.

Spacing comes from a few CSS variables in `kit.css`: `--gap` (6 pixels) between islands,
`--radius-island` for islands, `--radius` for controls and cards, `--radius-small` for small controls,
and `--header-height` for island headers.

## Rules for changes

- Use a colour by its name. A raw hex value belongs only in `palette.ts`, or in `theme.ts` for a data
  colour. A colour the scheme lacks gets a name in `palette.ts`, a swatch group in `StyleGuide.tsx`
  and a line in this document.
- Reuse a component before styling something new. A new component goes into `kit.tsx` and `kit.css`,
  gets a sample in `StyleGuide.tsx` and a row in the table above.
- Give an accent only the meaning it has in the colour table. For instance, if a new marker needs to
  stand out but is not the current selection, it must not be `primary`.
