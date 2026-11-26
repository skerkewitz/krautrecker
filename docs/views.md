# The editor views

The editor area shows one of four views of the same song. This document describes what each view is
for and how they stay in step; the piano roll has its own document, [piano-roll.md](piano-roll.md).

## Four views share one selection

The editor area switches between four views of the same song. The scene grid shows tracks down and
scenes across, one clip per cell, as Maschine does; it is where clips are linked (drag a clip onto a cell
of its track), copied, emptied and resized. The song view lays the order list out as a timeline, with
every clip block and its dashed repeats, the chords, keys, loop and tempo; it is for seeing and
rearranging the whole song. The tracker edits the cells of one scene, and the piano roll edits one
clip as notes on a keyboard.

None of the views keeps a selection of its own. What is selected is always the tracker's position:
the current scene, the order entry and the cursor track. Clicking a cell in the grid or a block in the
song view moves that position, so the device list follows, and opening the tracker lands exactly
there. Previews are drawn from the written cells (`src/ui/clipNotes.ts`), not from the IR, so they show
what the composer wrote; the song view's tempo lane is the exception, because tempo comes from effects
and only the compiler knows where they land.
