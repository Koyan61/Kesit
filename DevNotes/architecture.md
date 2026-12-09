# Architecture notes

Decision history and test findings for Kesit. Code comments stay short; the reasons live here.

## Scope (agreed 2026-12-09)

Phase 1 is the core editor: import, multi-track timeline, razor/trim/ripple/slip, snapping, undo, real-time preview,
waveforms, export presets, autosave, dark/light, EN/TR, rebindable keys. Phase 2 (titles, transitions, keyframes,
speed, colour, LUTs) and Phase 3 (blend modes, masks, chroma key, markers, nesting, subtitles, audio effects) are not
started. Left out on purpose: cloud templates, AI features, multicam, collaboration, VST/OFX plugins.

## Stack

- Tauri 2 shell (Rust) + TypeScript interface without a UI framework. Chosen over Electron (150 MB+) and Qt/C++.
- Mediabunny on top of WebCodecs does all decoding and encoding in the web view, hardware accelerated.
- FFmpeg is a separate program on the PATH, used only to convert what WebCodecs cannot read and to move the MP4
  index to the front after export. It is not bundled yet.
- Version: `src-tauri/Cargo.toml` is the only place. `tauri.conf.json` has no version on purpose, and `package.json`
  has none either.

## One renderer (`src/player.ts` `composite`)

Preview and export both call `composite()`, so the export matches the preview. It is Canvas 2D for now. Phase 2
colour work will need shaders; keep the `composite(ctx, w, h, seq, frame, source)` shape so only the inside changes.

## Preview (`src/player.ts`)

- `VideoReader`: while playing, one `samples()` stream per visible clip with a 4-frame queue; while paused,
  `getSample()` with only the latest request kept.
- Clips starting within one second are opened early so the cut does not stall.
- The clock is the AudioContext while audio plays (rate 1) and `performance.now()` otherwise. Shuttle at other
  speeds and reverse are silent; reverse decodes frame by frame and is slower than real time on long-GOP files.
- Audio: per clip, buffers are scheduled about 1.5 s ahead. Any edit during playback restarts scheduling.

## Media (`src/media.ts`, `src-tauri/src/main.rs`)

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

## Timeline (`src/timeline.ts`, `src/model.ts`)

- Times are whole frames at the sequence rate. The first clip sets frame size and rate (`autoSize`).
- Moves and placements overwrite (`carve`). A plain trim stops at the neighbour; a ripple trim moves everything
  that starts after the edit point on every track.
- Known limit: a ripple can make clips on other tracks overlap when a clip there spans the edit point.
- Bin-to-timeline dragging uses mouse events, not HTML drag and drop: Tauri's file-drop handling turns HTML drag
  and drop off on Windows.
- Shortcuts match `KeyboardEvent.code` (physical position), so I/O and the rest work on a Turkish Q layout.

## Testing

- `npm run dev` + a browser covers the interface, editing, preview and export. Dev builds expose `window.kesit`.
- In a hidden browser pane `requestAnimationFrame` does not fire; drive `player.tick()` by hand there.
- `tools/cdp.mjs` talks to the running desktop app when it is started with
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223`.
