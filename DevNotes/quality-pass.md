# Quality pass (0.3.0, 2026-12-09)

Every feature was run in the desktop app with real input and compared with Premiere Pro (the reference, because
the shortcuts follow it), DaVinci Resolve and CapCut. Adobe's help pages were read for the shortcuts, sync lock,
J/K/L, paste and transitions; points the pages do not settle are marked "from use".

## Fixed

| Feature | Standard | Found | Change (file) |
|---|---|---|---|
| Ripple trim | Later clips on all tracks follow; the trim is blocked where clips would collide | Clips on another track overlapped when one of them spanned the edit point | Trim stops at the room there is: `rippleRoom()` in `model.ts`, used by `applyTrim()` in `timeline.ts` |
| Roll | Tool N moves the cut between two clips | Missing | Roll tool, also Ctrl with the ripple tool (`timeline.ts`) |
| Insert edit | Comma inserts, period overwrites; Ctrl+drop inserts | Overwrite only | `insertGap()`, `placeMedia({ insert })`, comma, Ctrl+drop, menu item (`model.ts`, `actions.ts`, `panels.ts`) |
| Paste | At the playhead on the clip's own tracks; playhead moves to the end; Ctrl+Shift+V inserts | Playhead stayed; no insert | `paste()` in `actions.ts` |
| Split | Ctrl+K cuts selected clips under the playhead, else what is under it; Ctrl+Shift+K all tracks | Did nothing when the selection was elsewhere; no Ctrl+Shift+K | `splitAtPlayhead()` |
| Delete | Delete and Backspace both clear | Delete only | Backspace stands in for Delete (`keys.ts`) |
| Marks | Out includes the playhead frame; Shift+I/O go to marks; Ctrl+Shift+I/O clear one | Out left the frame out; no go-to or single clear | `mark()`, `gotoMark()` |
| Playhead | Can sit past the last clip | Clamped to the end, so nothing could be pasted or placed after a gap by playhead | `Player.seek()` |
| Shuttle (J/K/L) | Sound at every speed and backward | Silent except at 1x forward | `rate` in `audio.ts`, `player.ts` |
| Backward playback | Smooth enough to find a frame | 10 pictures/s at 1080p long GOP, 3 at 4K | Batched backward decode: 24 pictures/s at 1080p (`VideoReader.backward()`) |
| Speed and pitch | Option to keep the pitch (Premiere: off by default; Resolve and CapCut: kept) | Pitch always followed speed | "Keep pitch" per clip, on by default (`stretch.ts`, `audio.ts`, inspector) |
| Frame hold | Picture holds, linked sound plays on (Premiere, from use) | Sound was cut and silenced too | Ctrl+Shift+F touches the picture only; the checkbox shows for video clips only |
| Keyframes | Linear, ease, hold (plus bezier kinds) | Linear and ease | `hold` added |
| Zoom | = and - keep the playhead in place | Zoomed around the middle of the view | `zoomBy()`; Shift+wheel scrolls the tracks |
| Media start time | A clip starts at its first frame | A file whose timestamps start at 7 s showed 7 s of black and was 7 s too long | `origin` in `media.ts` |
| Unsaved changes | Save / Don't save / Cancel | Discard / Keep editing; three close requests stacked three prompts | `confirmDiscard()` |
| Crash recovery | Nothing lost without a clear choice | Esc on the restore question deleted the autosave | `askRestore()` |
| One window only | A second request brings up the same one | About opened three times; a second file dialog could open; two shortcuts could wait for one key | `dialogs.ts`, `platform.ts` |

## Checked and left as it was

| Feature | Standard | Result |
|---|---|---|
| Selection | Click selects the linked pair, Alt+click one of them, Shift+click adds, box select, click on nothing clears | Same |
| Move | Overwrites on drop; picture and sound move together; up and down changes the track of the dragged kind | Same |
| Plain trim | Stops at the neighbour and at the end of the source | Same |
| Slip | Dragging right shows earlier frames; stops at the ends of the source | Same |
| Razor | Cuts the clip and its linked sound; Shift cuts all tracks; snaps | Same |
| Ripple delete | Closes the gap unless a clip on another track is in the way | Same (the gap stays when blocked, as in Premiere) |
| Q / W | Trim to the playhead and close the gap on all tracks | Same |
| Snapping | Clip edges, playhead, marks; S toggles; the playhead snaps only with Shift | Same |
| Stepping | Arrows one frame, Shift five; Up/Down cuts; Home/End | Same |
| J/K/L speeds | Premiere steps 1, 2, 3, 4; Resolve doubles | Doubles up to 8x. Left: both exist |
| Track mute and hide | One click per track | Same. It is an undo step here, which Premiere's is not |
| Titles | Five seconds, on a free track above the footage | Same |
| Transitions | Centred on the cut, one second, cross dissolve and constant-power crossfade by default; repeats frames where there are no handles | Same |
| Audio fades | Handles at the clip's top corners, straight lines; crossfade equal power | Same |
| Speed without ripple | The clip changes length and is cut short where the next clip is in the way | Same |
| Colour | Correction first, look LUT after | Same order (Lumetri: basic correction, then creative look) |
| Export | In to out when marked, else everything; sequence frame rate | Same. Frames, length and sync measured: exact cuts, sound within 1 ms |
| Export sound | Premiere's preset uses AAC 320 kbit/s | 192 kbit/s: the Windows AAC encoder takes no more |
| Autosave | Premiere: every 5 minutes, 20 versions | Every 30 s to one file. Left: more often is safer for a small tool |
| Shortcut settings | A key in use asks before it moves | Same |
| Wheel | Premiere: wheel scrolls, Alt+wheel zooms | Same, and Ctrl+wheel zooms too (CapCut's way) |

## Left open, with the reason

- 4K long-GOP footage shows only 3 to 6 pictures a second backward. A decoder cannot run backward; every pass
  decodes from the last keyframe. Footage with short GOPs, and everything Kesit converts itself (GOP 12), is fine.
- The pitch-kept sound doubles very short clicks at slow speeds (grains are 40 ms). Usual for this method.
- Keyframes cannot be dragged in time, and there are no bezier handles.
- No slide tool, no K+J / K+L slow shuttle, no Shift+J / Shift+L small speed steps.
- No track lock, solo, or deleting a track from the interface.
- A missing media file cannot be relinked from the interface.
- No scroll bar under the timeline: the wheel and the playhead move the view.

## Phase 3 features against Premiere Pro (0.4.0, 2026-12-10)

Compared from knowledge of Premiere's behaviour and default keys; Adobe's pages were not read again for this
round, so treat the "Premiere" column as from use.

| Feature | Premiere | Kesit | Difference on purpose |
|---|---|---|---|
| Blend modes | Opacity > Blend Mode, 27 modes | Ten modes, in the Video section under Opacity | Fewer modes; the common ones |
| Green screen | Ultra Key: key colour, matte, spill | One section: key colour, tolerance, softness, spill removal | Simpler matte controls |
| Masks | On any effect: ellipse, rectangle, pen; feather, expansion, invert; tracked and keyed | One mask per clip on its opacity: rectangle or ellipse, feather, invert | No pen, no tracking, no keys |
| Adjustment layer | A project item dragged to a track; its Motion limits the area | A button puts a five-second layer above the footage; position and scale are ignored, crop and mask limit the area | Made in place, like titles |
| Colour | Lumetri: basic, creative, curves, wheels, HSL secondary, vignette; Lumetri scopes | The same groups in the Inspector; scopes as a small panel over the preview | No hue/saturation curves, no colour match |
| Paste Attributes | Ctrl+Alt+V, asks which attributes | Ctrl+Alt+V pastes the whole look at once | No question |
| Markers | M adds, M on a marker opens it; Shift+M next, Ctrl+Shift+M previous; Ctrl+Alt+M clears, Ctrl+Alt+Shift+M clears all | Same keys | Sequence markers only; they do not ripple |
| Subtitles | Captions track; import SRT; export burnt in, sidecar or none; Ctrl+Alt+C adds a caption | Same choices and key | Subtitles are title clips, so they have every clip control |
| Audio effects | Parametric EQ, Dynamics, Essential Sound ducking that writes keyframes | Three-band EQ, compressor, ducking that follows the other track live | No keyframes written; compressor works from measured peaks |
| Nesting | Clip > Nest, asks a name; double click opens it; no default key | Nest button names it by number; rename in the Inspector; double click opens; Back button | No name question |
