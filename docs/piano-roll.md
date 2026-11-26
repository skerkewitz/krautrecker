# The piano roll

The piano roll edits one clip as notes on a keyboard, with lanes for velocity and pan below. It is the
fourth editor view (see [views.md](views.md)).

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
