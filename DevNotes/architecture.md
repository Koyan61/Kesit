# Architecture notes

Decision history and test findings for Kesit. Code comments stay short; the reasons live here.

## Scope (agreed 2026-12-09)

Phase 1 (0.1.0) is the core editor: import, multi-track timeline, razor/trim/ripple/slip, snapping, undo, real-time
preview, waveforms, export presets, autosave, dark/light, EN/TR, rebindable keys. Phase 2 (0.2.0, finished 2026-12-09)
is the trailer tools: titles, transitions, keyframes, speed/reverse/freeze, audio fades, colour and LUTs, crop and
blur. Phase 3 (0.4.0, 2026-12-10: blend modes, masks, chroma key, adjustment layers, colour grading, markers,
nesting, subtitles, audio effects) is described in [phase3.md](phase3.md). Left out on purpose: cloud templates, AI features, multicam, collaboration, VST/OFX plugins.

0.3.0 (2026-12-09) is a quality pass, asked for as "check the features if they actually work correctly or they are
industry standard": every feature was driven in the desktop app with real mouse and key input, compared with
Premiere Pro (first), Resolve and CapCut, and fixed where it was wrong or needlessly different. What was found and
decided is in [quality-pass.md](quality-pass.md); how it is tested is in [testing.md](testing.md).

## Stack

- Tauri 2 shell (Rust) + TypeScript interface without a UI framework. Chosen over Electron (150 MB+) and Qt/C++.
- Mediabunny on top of WebCodecs does all decoding and encoding in the web view, hardware accelerated.
- FFmpeg is a separate program on the PATH, used only to convert what WebCodecs cannot read and to move the MP4
  index to the front after export. It is not bundled yet.
- Version: `src-tauri/Cargo.toml` is the only place. `tauri.conf.json` has no version on purpose, and `package.json`
  has none either.

## One renderer (`src/render.ts` `composite`)

Preview and export both call `composite(renderer, w, h, seq, frame, source)`, so the export matches the preview.
Since 0.2.0 it draws with WebGL2 and lives in its own file (it was Canvas 2D inside `player.ts`). The first argument
is a `Renderer`, which owns one WebGL2 context: the player makes one for the preview canvas, the exporter one for its
OffscreenCanvas (with `preserveDrawingBuffer`, so the encoder can read the frame).

- What a track shows at a frame comes from `videoAt()` in `model.ts`, not from the renderer. It returns one layer, or
  two layers and a mix amount during a cross dissolve. `visibleClips()` is the same question for the player and the
  exporter, so all three agree on which clips need a decoded frame.
- One clip = one textured quad. The vertex shader gets a 3x3 matrix (position, scale, rotation, letterbox) and a
  crop rectangle; the fragment shader does exposure (in gamma-2.2 linear light), temperature, contrast, saturation,
  then the LUT, then opacity and the dip-to-black factor. Textures are premultiplied; the grade un-premultiplies.
- A cross dissolve draws both clips into two off-screen targets and blends those onto the picture. Drawing A and
  then B at part opacity is wrong as soon as the two clips do not cover the same area. Those targets have no
  multisampling, so a rotated clip's edge is not smoothed while it dissolves.
- Blur: the clip is copied to a smaller target (mipmapped when it shrinks a lot) so that sigma is at most 4 texels,
  then blurred across and down with a 25-tap Gaussian. The edge of the picture is repeated, crop comes after blur.
- Titles are drawn with Canvas 2D text into a canvas the size of the output frame and uploaded once per change, so
  text is as sharp as the export size. A title is a normal clip with `media: ''` and a `title` object.
- A video frame is uploaded only when the decoded sample changes. Rotation and flip metadata are undone with a
  texture matrix (`orientation()`); compared with FFmpeg's own decode of a 90-degree file on 2026-12-09.
- Checked 2026-12-09: an ungraded frame through WebGL differs from the old `sample.draw()` path by at most 1/255.
- Not done: nothing recovers from a lost WebGL context.

## Preview (`src/player.ts`)

- `VideoReader`: while playing, one `samples()` stream per visible clip with a 4-frame queue; while paused,
  `getSample()` with only the latest request kept. A reversed clip, a frozen clip and a clip faster than 400% do
  not stream: they fetch frame by frame, which can fall behind real time on long-GOP files.
- Clips starting within one second are opened early so the cut does not stall.
- The clock is the AudioContext whenever it runs, at every shuttle speed and direction, and `performance.now()`
  until the audio device has woken up.
- Audio: per clip, buffers are scheduled about 1.5 s ahead. Any edit during playback restarts scheduling. Since
  0.3.0 sound plays while shuttling too (J/L at 1x to 8x, forward and backward), with the pitch following the
  speed, as Premiere does without its "maintain pitch while shuttling" option.
- Backward (0.3.0): when the source runs backward (J, or a reversed clip), `VideoReader.backward()` decodes a
  stretch of 12 timeline frames before the playhead in one forward pass and shows it last frame first. Each pass
  starts where the playhead will be when the pass is done (the last pass's time times the speed), so slow footage
  skips pictures instead of falling behind. The kept frames are copies (`detached()`, an ImageBitmap at most
  1280 wide wrapped in a VideoSample): holding the decoder's own frames stopped the hardware decoder after about
  eight (found 2026-12-09: the pass never finished). Measured on a Radeon RX 6600: 1080p30 with a 250-frame GOP
  went from 10 to 24 pictures a second; 4K60 with a 250-frame GOP shows 3 to 6. The picture can trail the playhead
  by up to those 12 frames while moving; stopping shows the exact frame.
- The playhead may sit past the last clip (`seek()` no longer clamps to the end), as in every other editor: it is
  how you paste or place something after a gap. Playing from there starts again at the beginning, End goes to the
  end of the last clip.

## Sound (`src/audio.ts`)

`playClip()` schedules one clip on an audio context. The preview (AudioContext) and the export
(OfflineAudioContext) both call it, so sound has one code path just like the picture.

- The gain of a clip is one curve sampled 100 times a second from `envelope()` in `model.ts`: volume keys (in dB),
  fade handles (straight lines), crossfades (equal power, sine and cosine).
- Speed: with `keepPitch` off it is the buffer source's `playbackRate`, so pitch follows speed. With it on (the
  default since 0.3.0) the source is stretched first (`src/stretch.ts`, WSOLA: 40 ms grains, each taken from where
  the source best continues the one before, searched within 12 ms) and then played at rate 1.
  - The stretch works on fixed five-second pieces of the source (`stretchedPiece()`, keyed by media, piece and
    speed, the last 24 kept). The first and last grain of a piece sit exactly on its ends, so pieces join without a
    seam and the preview and the export use the very same buffers wherever the playback or an export chunk starts.
  - Found while measuring (2026-12-09): a coarse search alone (every fourth sample) left a steady drift of about
    0.1% in pitch, which a three-second tone measurement showed as a level drop. A sample-by-sample pass around
    the coarse best fixed it.
  - Measured in exports: 220 Hz stays 220 Hz at 200% and 50%, level within 1 dB, beeps within 10 ms of where the
    speed puts them. A one-frame beep at 50% comes out as two close pulses: grains are longer than the beep.
  - The work yields to the page every 24 grains so the preview does not stall. Not done: a worker thread.
- Reverse: the source is read in one-second windows from the end backwards and each window is flipped.
- `rate` on the job is the shuttle speed; negative plays the timeline backward, and the volume curve then runs
  from the end of the window to its start.
- A frame hold is a picture matter: an audio clip is never frozen (`normalizeProject()` clears the flag on audio
  clips of older files, and Ctrl+Shift+F leaves the linked sound playing, as Premiere's Add Frame Hold does).

## Clip model (`src/model.ts`)

- `normalizeProject()` runs on every project that is opened and fills in fields an older file lacks, through
  `makeClip()`. The file format number is still 1: a 0.1.0 file opens in 0.2.0 (checked with a real 0.1.0 autosave).
  0.1.0 opening a 0.2.0 file ignores the new fields and shows titles as missing media.
- Speed: `offset` is the source frame shown on the clip's first frame, and `stepOf()` is source frames per timeline
  frame (negative when reversed, 0 when frozen). For a reversed clip the offset is therefore the high end of the
  source range. `trimRoom()` says how far a head or tail can still grow.
- Keys live per property in `keys`, with `f` counted from the clip's start. A head trim or a split shifts them, so
  the animation stays where it was on the timeline and continues unchanged across a cut; keys may sit outside the
  clip. A speed change scales them. Only x, y, scale, rotation, opacity and gain can be keyed.
- Transitions: `transIn` and `transOut` on a clip. Where two clips touch, the cut uses the later clip's `transIn`,
  else the earlier clip's `transOut`, centred on the cut. With no neighbour it is a one-sided fade. Clip lengths
  never change: the transition reads source beyond the cut, and holds the first or last frame when there is none.
- Keys have three kinds of movement to the next key: `linear`, `ease` and, since 0.3.0, `hold`.
- Marks: `outPoint` is the frame after the last one in the range, so pressing O includes the frame under the
  playhead (Premiere's Out is inclusive). Before 0.3.0 the playhead frame was left out; a range saved by an older
  version is therefore one frame shorter than Premiere would have made it, and is not converted.
- `rippleRoom()` says how far a ripple may move later clips before one of them would run into a clip that stays;
  `insertGap()` cuts every track at a frame and moves the rest later (insert edits and Paste Insert).
- LUT: `lut` holds the path of a 3D `.cube` file (`src/luts.ts`). In a browser there is no path, so the name is the
  key and the data lives until the page reloads.

## Inspector (`src/panels.ts`)

- Typing or dragging previews through `store.begin()`/`preview()` and becomes one undo step on `change`. The panel
  does not rebuild while that runs. A field that loses focus settles any open preview, and `store.edit()` commits a
  pending preview first, so a stale snapshot can never undo a later edit.
- After a commit the panel rebuilds one tick later and puts the cursor back by `data-k`, so Tab moves on normally.
- The keyframe diamonds are icon-only toggles with a tooltip; every real button still has icon and text.
- New keys take the interpolation last chosen in the Keyframes section.

## Dialogs and prompts (`src/ui.ts`, `src/actions.ts`, `src/dialogs.ts`, `src/platform.ts`)

- `choiceDialog()` gives one button per answer and resolves to null when the dialog is closed without one.
- Unsaved changes: Save, Don't save, Cancel (it was Discard / Keep editing only). `confirmDiscard()` keeps one
  question open: three close requests in a row used to stack three prompts (found 2026-12-09 by sending the
  window three close messages).
- Restore autosave: Esc used to count as "Ignore" and deleted the autosave without a word (found 2026-12-09: the
  leftover autosave vanished at the first start of the test run). Now only the "Delete it" button deletes; closing
  the question keeps the file and asks again next time.
- System file dialogs go through `exclusive()`, so a second key press while one is opening does not open another.
- About waits for the FFmpeg version before it shows, so three quick requests opened three; it now opens once.
- Shortcut settings: asking for a second key while one was waiting left both listening, and one press went to
  both commands. Only one waits now.

## Shortcuts added in 0.3.0

From Premiere's defaults: N roll tool, comma insert and period overwrite from the media list, Ctrl+Shift+V paste
insert, Ctrl+Shift+K cut all tracks, Shift+I / Shift+O go to in / out, Ctrl+Shift+I / Ctrl+Shift+O clear in / out.
Backspace does what Delete does unless the user binds it to something else (`installKeyHandler()`); Backspace
cannot be bound in Settings, where it clears a shortcut.

## Shortcuts added in 0.2.0

Ctrl+T title (Premiere: new text layer), Ctrl+D and Ctrl+Shift+D default video and audio transition, Ctrl+R speed
(Premiere opens Speed/Duration; here it puts the cursor in the inspector's speed field). Not from Premiere, which
has no defaults for them: Ctrl+Shift+F freeze frame, Alt+Left/Right previous and next keyframe.

## Media (`src/media.ts`, `src-tauri/src/main.rs`)

- Time zero (0.3.0): a file's first timestamp is not always zero (MKV and TS from recorders, stream captures).
  `attach()` takes the first video timestamp as the media's start (`MediaItem.origin`) and wraps the sinks
  (`framesFrom()`, `soundFrom()`) so everything else counts from zero. Before, a file starting at 7 s showed 7 s of
  black and was 7 s too long. A media's length is now its video track's length, not the longest track's.
- A file is used directly when Mediabunny can read the container and WebCodecs can decode every track.
  Otherwise `conform` makes an H.264/AAC copy in the app cache (`media/<hash>.mp4`, keyed by path, size and
  modified time). GOP 12 and no B-frames keep scrubbing quick.
- Image sequences: the user picks the first frame; frames are counted upward until one is missing. EXR gets the
  sRGB transfer applied (`-apply_trc iec61966_2_1`).
- Not done: alpha is lost for converted sequences (H.264 has none). Stills keep their alpha.
- Not done: single EXR, TGA and TIFF stills. Stills go through `createImageBitmap`, which reads PNG, JPEG, WebP
  and BMP only.
- Local files reach the web view through Tauri's asset protocol with range requests.

## Export (`src/exporter.ts`)

- Frames are composited to an OffscreenCanvas and encoded with WebCodecs; audio is mixed in 10 s chunks with an
  OfflineAudioContext.
- The Windows AAC encoder only accepts up to 192 kbit/s. 256 kbit/s failed with "encoder configuration is not
  supported" (found 2026-12-09), hence `AUDIO_BITRATE`.
- In the desktop app the file is streamed to `<name>.part` and then remuxed by FFmpeg with the index first
  (`export_finish`); without FFmpeg it is just renamed.
- Preset bitrates sit slightly above YouTube's recommended upload bitrates because hardware encoders are less
  efficient than x264: 4K 45/68 Mbit/s, 1080p 12/18 Mbit/s (up to 30 fps / above). Steam re-encodes uploads, so
  its preset is simply generous: 20/30 Mbit/s.
- Browser test (2026-12-09): 300 frames of 720p with two video layers and three audio clips exported in 2.2 s.
- 4K (2026-12-09, `check.mjs uhd`): a 3840x2160 sequence with a 4K source, title, dissolve, blur and LUT exported as
  H.264 at the YouTube 4K bitrate: 60 frames in about 2.5 s on a Radeon RX 6600, frames and sound match the preview.
- H.265 depends on the computer. On the development machine (WebView2 158, Radeon RX 6600) the web view supports no
  H.265 encoder configuration at any size, with or without hardware acceleration. Windows' own Media Foundation
  H.265 encoder fails there too (`ffmpeg -c:v hevc_mf`), while AMD's encoder works through FFmpeg (`hevc_amf`).
- H.265 through FFmpeg (0.2.1, 2026-12-09). `exportRoute()` answers `direct` when the web view can encode the codec,
  `ffmpeg` when it cannot but the request is H.265 in the desktop app with FFmpeg present, else null (the dialog
  then says "This computer cannot encode that size with the chosen codec"). On the `ffmpeg` route the export is
  written as H.264 at twice the asked bitrate (when the encoder accepts that), then `export_convert` in `main.rs`
  re-encodes the video to the asked bitrate and copies the sound. It tries `hevc_nvenc`, `hevc_amf`, `hevc_qsv`,
  then `libx265`, and takes the first that runs; a missing hardware encoder fails within a moment. If none runs,
  the H.264 file is kept and the user is told. Cancel kills FFmpeg and removes every partial file.
  Checked with `check.mjs hevc uhd`: 720p and 4K files are HEVC Main, tagged `hvc1`, made by `hevc_amf`, with
  frames and sound matching the preview; a cancel during the conversion left no file and no FFmpeg process.
  Not checked: the direct H.265 route (no computer with a web view encoder at hand), the kept-H.264 case, and
  `libx265` inside the app (its FFmpeg arguments were run by hand).

## Timeline (`src/timeline.ts`, `src/model.ts`)

- Times are whole frames at the sequence rate. The first clip sets frame size and rate (`autoSize`).
- Moves and placements overwrite (`carve`). A plain trim stops at the neighbour; a ripple trim moves everything
  that starts after the edit point on every track.
- A ripple trim stops where a later clip on any track would run into a clip that stays (`rippleRoom()`), which is
  what Premiere shows as "trim blocked". Before 0.3.0 the clips overlapped.
- Roll (0.3.0): tool N, or Ctrl with the ripple tool. The clip on the other side of the cut gives or takes the
  same frames; it stops when either source runs out. Ctrl with the select tool is still a ripple trim.
- Insert (0.3.0): comma, Ctrl+drop from the media list and Ctrl+Shift+V open a gap on every track first.
- Ctrl+K cuts the selected clips under the playhead, and every clip under it when none of them is selected (it
  used to do nothing when the selection was somewhere else). Ctrl+Shift+K always cuts every track.
- Paste moves the playhead to the end of what was pasted, so pasting again continues from there.
- Keyboard zoom keeps the playhead where it is on screen when it is in view (it used the middle of the view);
  the wheel zooms at the mouse with Ctrl or Alt and scrolls the tracks up and down with Shift.
- Bin-to-timeline dragging uses mouse events, not HTML drag and drop: Tauri's file-drop handling turns HTML drag
  and drop off on Windows.
- Shortcuts match `KeyboardEvent.code` (physical position), so I/O and the rest work on a Turkish Q layout.

## Testing

See [testing.md](testing.md).
