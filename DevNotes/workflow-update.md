# Workflow update (0.5.0)

Every marketing video is now a Kesit project that is built by script, edited by hand and exported again. These changes
remove what got in the way. Picked on 2026-12-27: all six open reports, plus "zoom in and out of the timeline
vertically", "collapse the channels I don't need" and "that panel needs a lot more quality of life features".

## Decisions

- **Bitrate** (`exporter.ts`): the web view's hardware H.264 encoder (seen on an AMD RX 6600) wraps the bitrate at 2^26
  bits a second: 72 Mbps asked gave 1.8. The suggestion and the presets stop at 65; a higher number goes to the
  software encoder. An export that comes out far below what was asked says so.
- **Make video**: the command keeps its id `file.export`; only its label changed. Saving offers it.
- **Lock** (`Track.locked`): nothing on the track can be picked, moved, cut, rippled or overwritten.
- **Closing a gap** (`closeRange` in `model.ts`): clips that run across the gap stay whole, everything after it moves up.
  It refuses, with a message, only when that would push two clips of one track together.
- **Q and W**: a sound that starts before and ends after the removed part, with nothing after it on its track, stays whole.
- **Groups** (`Clip.group`): select, move and delete together; trim, razor and slip still act on one clip and its link.
- **Track view**: height is a setting (`trackHeight`), collapsed is stored on the track and is not an undo step.
- **One window**: a lock file in the profile folder. A second start leaves its file name in `open-request` there and
  ends. A run with `WEBVIEW2_USER_DATA_FOLDER` set has its own profile, so scripted copies do not meet the user's window.
- **Command line**: `Kesit.exe export <project> <video>`; hidden window, own profile, log file, exit code, time cap.
- New fields are optional and the file format stays 1, so 0.2.1 still opens the files and ignores them.

## What was found before building (2026-12-27)

On copies of the two marketing projects (Life good animated, My GPS gave up): 0.2.1 and 0.4.0 export the same frames
and the same sound; a file saved by 0.4.0 still opens and exports the same in 0.2.1.

Encoder on the RX 6600, asked and got in Mbps, noise at 4K 60: 40 -> 72, 60 -> 114, 67 -> 115, 68 -> 121, 72 -> 2.4,
80 -> 35, 100 -> 62, 134 -> 128, 136 -> 131, 180 -> 71. Constant bitrate does not help. Software encoder: 80 -> 128.
Real 4K export at 72 (the old suggestion): 1.8 Mbps and blocky; at 65: 57 Mbps and clean.

## Pitfalls met while building

- The web view of a copy that was killed holds its profile folder for up to a minute, and a new start on the same folder
  then fails with 0x800700AA. The window start is therefore tried again for 20 s, and an export closes its window
  instead of just exiting.
- The scroll bar's `scroll` event arrives a frame late. Comparing it with `scrollX` undid scrolling that the timeline had
  done itself in between; `barAt` remembers what the bar was set to.
- A hidden window (`visible: false`) renders and encodes at full speed; nothing in the export needs
  `requestAnimationFrame`.
- Real mouse movement over a test window breaks a drag that is being simulated. That explains at least some of the
  intermittent mouse failures in `testing.md`: move the test window off the screen first (`SetWindowPos` to x = -4000,
  with `CalculateNativeWinOcclusion` disabled so it keeps drawing).

## Known and left as it is

- Closing a gap or using Q or W keeps music at its full length, so it can end later than the picture afterwards. Trim
  its end by hand.
- Solo counts for the exported video too, as in the preview.
- Pasting onto a locked track leaves out the clips that belong there.
- The `.kesit` file type is registered by the program itself for the current user, on a normal start and only when no
  other existing copy has it. `Kesit.exe register` takes it over.
- Command-line exports are H.264 only and always include burned-in subtitles.
