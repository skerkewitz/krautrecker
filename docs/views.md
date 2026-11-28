# The editor views

The editor area shows one of three views of the same song, and the piano roll below it in the bottom
panel edits the clip selected in them. This document describes what each view is for and how they stay
in step; the piano roll has its own document, [piano-roll.md](piano-roll.md).

## The views and the piano roll share one selection

The editor area switches between three views of the same song. The scene grid shows tracks down and
scenes across, one clip per cell, as Maschine does; it is where clips are linked (drag a clip onto a cell
of its track), copied, emptied and resized. The song view lays the order list out as a timeline, with
every clip block and its dashed repeats, the chords, keys, loop and tempo; it is for seeing and
rearranging the whole song. The tracker edits the cells of one scene.

The piano roll edits one clip as notes on a keyboard, and it lives in the bottom panel rather than among
the views. That is where Maschine and Ableton put their clip editor, and for the same reason: arranging
and editing happen together. With the grid or the song view above and the roll below, clicking a clip
shows its notes at once, and the tracker and the roll can show the same clip in two notations.

Every track shows an **M** (mute) and an **S** (solo) button in all three views: in the scene grid's
track column, beside the song view's lanes and in the tracker's track header. Ctrl-click on S solos
that track alone. The toolbar's **Unmute all** and **Unsolo all** clear every mute or solo at once and
show how many there are. A silent track fades in every view; why mute and solo work as they do is in
[song-model.md](song-model.md).

None of the views keeps a selection of its own. What is selected is always the tracker's position:
the current scene, the order entry and the cursor track. Clicking a cell in the grid or a block in the
song view moves that position, so the device list follows, and opening the tracker lands exactly
there. Previews are drawn from the written cells (`src/ui/clipNotes.ts`), not from the IR, so they show
what the composer wrote; the song view's tempo lane is the exception, because tempo comes from effects
and only the compiler knows where they land.

The tabs above the editor switch views, and Alt+1 to Alt+3 do the same from the keyboard. The song
view comes first and is where a first visit opens, with every sidebar closed, because a newcomer should
see the whole arrangement before the tools that edit it. Alt+4 shows
the piano roll in the bottom panel and raises the panel to 360 pixels if it is lower, because the
keyboard and the lanes need the room; pressed again, it hides the panel. The full list
of keys is in the app under ☰ → Keyboard shortcuts (`SHORTCUTS` in `src/ui/Workbench.tsx`), so it is
kept in one place.

## The scene grid is where clips are arranged

The grid (`src/ui/SceneGrid.tsx`) has one row per track and one column per scene. Each cell shows the
clip the track plays in that scene as a small preview, with ⛓ and a count when the clip is linked, and a
mark when it is shorter than the scene and loops. The scene's header plays it looped and marks the
scene the song loops back to.

Selecting a cell opens its details on the right, where every edit of a slot happens:

- **Which clip plays.** Pick another clip of the same track, a new empty clip, or none.
  "Empty cell" removes the clip from this scene only; the clip itself stays, listed as unused on the
  track until it is deleted there.
- **The clip itself.** Its name and length. A linked clip lists the scenes it plays in, and "Make
  unique" gives this scene its own copy.
- **The mix in this scene.** Volume, pan and transpose. A value that differs from the track's own is
  highlighted and stored as a slot override (see [song-model.md](song-model.md)).

Dragging a clip onto another cell of the same track links it there; with Alt or Ctrl it copies it
instead. Dropped onto another track, it is always copied, because a clip belongs to one track. Double-click or Enter opens the cell in the tracker, and Delete empties it.

New scenes made here are not part of the song until they are inserted in the order list. A scene's
length can change at any time: clips that fill the scene and play nowhere else follow the new length,
while shorter or linked clips keep theirs and loop or are cut.

## The song view shows the order list as a timeline

The song view (`src/ui/SongView.tsx`) draws each order entry as a section with its clip blocks per
track; repeats of a clip that loops inside its scene are dashed. Above the tracks run the chords, the
keys and a tempo curve, and the loop point is marked. Clicking the ruler plays from that bar, and a
double-click on a section or a block opens it in the tracker.

The buttons above the timeline edit the order list: move the selected section earlier or later, remove
it (the scene itself stays), insert a scene after it, and set it as the loop point. The order list in
the left sidebar edits the same list and also creates, copies and deletes scenes.

## The tracker edits one scene at a time

The tracker (`src/ui/SceneEditor.tsx`) shows the current scene with one column group per song track. It
writes into the clips the scene plays, so typing into a linked clip changes every scene that plays it;
the track header says so with ⛓ and the number of scenes, and clicking ⛓ makes the clip unique. Lines
past the end of a shorter clip repeat its start and are dimmed; typing on them edits the clip's own
line. The header also shows the mix this scene starts the track with, and the scene bar below sets the
scene's length.
