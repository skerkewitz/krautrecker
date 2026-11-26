# The piano roll

The piano roll edits one clip as notes on a keyboard, with lanes for velocity and pan below. It is the
first tab of the bottom panel, under the editor views (see [views.md](views.md) for why).

## What the roll edits and how

The roll shows the clip of the selected slot: the current scene's clip on the cursor track. The bar at
the top switches track and scene, sets the length of newly drawn notes, folds the keyboard and zooms;
"Fit" shows the whole clip in the visible width. When the slot has no clip, the roll offers a new clip
of the scene's length.

| Action | Result |
| --- | --- |
| Click on an empty spot | Draws a note of the set length; dragging stretches it |
| Drag a note | Moves it in time and pitch |
| Drag a note's right edge | Changes its length |
| Double-click a note, or Delete | Removes it |
| Arrow keys | Nudge the selected note by a semitone or a line; with Shift by an octave or the draw length |
| Click or drag in the lower lane | Sets velocity or pan at that line; Alt-click clears the value |
| Double-click an effect tag | Opens that cell in the tracker |

"Fold" shows only the pitches in use. A drum track starts folded and names each row after its zone, so a
kit reads as "Kick", "Snare", "Hat" rather than as note names.

## The piano roll is a view over tracker cells

The piano roll keeps no notes of its own. It reads them from the clip's cells and writes cells back
(`src/ui/rollEdit.ts`), so the tracker and the roll can never disagree and the project format did not
change. A note starts at its cell and holds until the next note, OFF or CUT that ends it: in its own
note column, or in any column on a mono or legato device, which plays one note at a time. A drum hit
has no length, because a drum rings out on its own.

That reading decides how edits write cells. A new note goes into the first note column where it meets
nothing, and a ninth overlapping note is refused, because the tracker has at most eight columns. A note
gets an OFF where its length ends, unless the next note ends it anyway. Deleting or moving a note that
ended the note before it writes an OFF in its place, so that note keeps its length. A drag is computed
from the clip as it was when the drag began, so a note dragged across others leaves them untouched and
one undo takes the whole drag back.

Velocity and pan are the cell's volume and pan columns, drawn as lanes. A hollow stem is a cell without
a value, drawn at what plays: full volume, or on a legato device the volume carried over from the note
before. Effects are shown, not edited: as tags on the note whose cell holds them, and in an effect strip
for cells without a note; a double-click opens the cell in the tracker. Drawing effects as curves, and a
lane with the pitch as played (glides and vibrato from the IR), are the obvious next steps.
