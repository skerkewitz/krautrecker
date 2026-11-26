# Known gaps

## Known gaps in this prototype

These are open on purpose, so that the prototype stays small:

- The compiler runs on the main thread. It takes milliseconds for the demo; move it to a Web Worker when
  songs get long enough to make typing lag.
- Zones can override the envelope in the model, but the device editor does not offer it yet.
- The sample editor sets the loop point but cannot trim.
- Autosave to IndexedDB has no automated test, because Node has no IndexedDB. The file round trip that
  autosave uses is tested.
- The BRR encoder runs on the main thread too. A 10-second sample takes a noticeable moment to import.
- Note lengths are converted to ticks at the base tempo. After a tempo increase the allocator can free a
  one-shot voice before its sample has finished, and after a decrease it holds voices too long. The fix
  is a tempo map in the compiler.
- Pitch slides, vibrato and tremolo freeze when a note is released, because the note leaves stage 2's
  active list at note-off.
- Live play runs at the base tempo with the Hardware view's echo settings; it does not follow tempo or
  echo changes made by effects in the song. A pitch-modulated device played live sounds unmodulated
  unless its source device is also sounding.
- Global events carry no source reference, so the IR view cannot jump from them to their cell.
