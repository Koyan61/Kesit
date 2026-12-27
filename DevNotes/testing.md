# Testing

All of it runs against the desktop app, started with the debugging port:

```
set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223
npx tauri dev
```

Dev builds expose `window.kesit`; a release build does not, so the scripts cannot run against it.

## The tools

- `tools/cdp.mjs`: talks to the app over the debugging port. Besides running JavaScript and taking screenshots it
  sends real input (`Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`), so a drag, a click or a shortcut goes
  through the window the way a hand does. Other scripts import `connect()`.
- `tools/qa-media.mjs`: makes the demanding clips in `test-media/qa` with FFmpeg: 4K 60 fps, variable frame rate,
  first timestamp at 7 s (MKV and TS), 44.1 kHz, mono and MP3 sound, an 11-minute file, a turned portrait clip, a
  PNG with transparency, ProRes, a numbered image sequence. Every picture carries its frame number as a strip of
  black and white cells along the top and a flash cell on the first frame of each second; the sound has a
  one-frame beep on that frame over a 220 Hz tone.
- `tools/qa.mjs`: the real-input checklist (146 checks on 2026-12-09, all passing). Scenarios: `edit` (placing,
  selecting, moving, trims, ripple, roll, insert, razor, delete, copy and paste), `keys` (transport, J/K/L, marks,
  tools, zoom, wheel), `export` (frame numbers and beeps read back from the exported file, pitch and level with
  speed changes), `more` (slip, snapping, scrubbing, Q/W, link, image sequence, frame-rate change, both
  languages), `panels` (dialogs open once, shortcut settings, unsaved-changes prompt, title, transition, frame
  hold, typing in the inspector, keyframes, fade handle, track buttons), `effects` (blend mode, green
  screen, mask, adjustment layer), `grading` (typing, dragging the wheels and the curve, paste attributes, scopes),
  `tracks` (since 0.5.0: gaps, locks, groups, track height, collapse, solo, names, the track menu, presets), `markers`, `subs`, `sound`, `nest` (these since 0.4.0; 205 checks in all on 2026-12-10), `play` (real-time playback, sound while
  shuttling recorded from the app's own audio output, pictures per second backward), `media` (every clip above).
- `tools/check.mjs`: the renderer and exporter (328 checks on 2026-12-10): each effect's exported frame
  against the preview frame and against the value it should have, sound levels, old project files, H.265 and 4K.
  Since 0.4.0 also `blend`, `chroma`, `mask`, `adjust`, `grade`, `subs`, `sound` and `nest`.
- `tools/qa-cli.mjs`: how the built program starts (12 checks): command-line export, exit codes, log, time cap, opening a
  project from Windows, one window. It takes the path of a `kesit.exe`; a debug build works while `npx vite` is running.
- `tools/qa-native.ps1`: PowerShell helpers for what only Windows shows: it fills in the system Open and Save
  dialogs through UI Automation, sends the window a close request, and can drag a file out of Explorer.

## Notes for whoever runs them

- An autosave left behind makes the app ask at start-up and holds `window.kesit` back; `qa.mjs` closes that
  question. Back up `%APPDATA%\com.bakkal.kesit\untitled.kesit.autosave` first if it matters.
- Editing a file under `src/` reloads the page; wait for it before starting a script.
- `color=red` from FFmpeg decodes to (253, 23, 0) in the web view, not pure red, which is why `check.mjs`
  measures against that.
- FFmpeg's `-ac 1` adds the two channels at 0.707 each, so a level read from a downmix is 3 dB high. The scripts
  read the left channel.
- Both tools close a restore-autosave question at start-up themselves, but a script of your own that runs right
  after a page reload must do the same or it finds no `window.kesit`.
- Do not edit anything under `src-tauri/` while a run is going: the dev app rebuilds and restarts.
- The `effects` and `grading` scenarios of `qa.mjs` use the clips `check.mjs` makes (`test-media/check`), so run
  `check.mjs` once first on a fresh checkout.
- In a hidden browser pane `requestAnimationFrame` does not fire; drive `player.tick()` by hand there.
- The `play` scenario records the sound by hooking `AudioNode.connect`; the hook is turned off again before any
  export, which uses an offline context.

## Checked by hand through the system (2026-12-09)

- Save (Ctrl+S, untitled): one system dialog after three presses; the file is written, the title and the dirty
  dot follow, later saves are silent and remove the autosave.
- Open (Ctrl+O), Import (Ctrl+I), Load LUT and the export's save box: all through the real dialogs.
- Export through the dialog: the file plays, 60 of 60 frames, no `.part` file left.
- Close with unsaved changes: the prompt appears, Cancel keeps the app, Save saves and closes.
- Crash: the app was killed once the autosave of an untitled project had been written; the next start offered the autosave and
  Restore brought the project back, marked unsaved.
- Start-up reopens the last project.

## Runs on 2026-12-10 (0.4.0)

- `check.mjs`, everything: 328 passed, 0 failed.
- `qa.mjs`, everything, twice: 202 and 201 of 205. The failures were in older scenarios and different each time
  (first run: a drop with snapping off, Ctrl+L, the ease of a new key; second run: one ripple-tool drag that did
  nothing, and the three roll checks after it that build on it). Each of those scenarios passed when run again
  on its own (`more` and `panels` 42 of 42, `edit` 49 of 49 twice). The ease failure is left-over state: the
  Inspector keeps the last chosen interpolation, and `check.mjs` had just set it. The others look like a real
  mouse press now and then not arriving as sent; the cause was not found. A store change with a clip selected
  takes about 8 to 11 ms now that the Inspector has many more controls, which may play a part.
- All new scenarios passed in both runs.

## Intermittent failures looked into (2026-12-10, after 0.4.0)

- State carried from one run to the next. The page is not reloaded between runs, and the Inspector keeps the last
  chosen keyframe interpolation and curve channel, the scopes their type and whether they are open. `check.mjs`
  and an earlier `qa.mjs` run left them changed, which failed two keyframe checks and the waveform check. `Q.reset`
  in `qa.mjs` now puts them back (the dev-only `window.kesit` exposes `inspector` for this).
- Backward playback, picture against playhead. With the decoder slowed by 700 ms a pass, the picture was up to 37
  frames from the playhead; without, within 5. `VideoReader.backward` is built to skip pictures when a pass is
  slow, so one slow pass under load breaks a single reading. The check takes five readings and needs three within
  12 frames. The app was not changed.
- Backward playback, pictures a second: load-dependent. 4K measured 6.2, 5.9, 4.4, 4.8 and once 0.8 against a
  threshold of 2; 1080p 16 to 24 against 12. Left as it is.
- Mouse failures (a clip landing one track up, a ripple drag that did nothing, Ctrl+L): not seen again in fourteen
  traced runs, so the cause is still unknown. `qa.mjs` now records recent mouse, key, focus and resize events
  with the timeline's position (`window.__trace`) and prints the last 140 under any failed check. In the first
  failure the drop had the right frame and the wrong track, which means the press and the release saw the
  timeline canvas at different heights; look for that in the trace.
- After these changes: two full runs back to back, 205 of 205 each.

## Not verified

- A real drag from Explorer onto the window. The script's drag did not start a drop, and it was not pursued
  because it takes over the mouse; the drop handler itself was checked by sending the app the same drop event
  Tauri sends (the file was imported).
- How it looks and sounds to a person. The pitch-kept sound was measured (pitch, level, timing), not listened to.
- The direct H.265 route, the kept-H.264 case and `libx265` inside the app (unchanged since 0.2.1).
- 0.4.0: the system dialogs for importing and exporting `.srt` files (the functions behind them are checked
  through `kesit.subs`); the equaliser, compressor and ducking in the live preview (they share the code path of
  the export, which is measured); the look of the wheels, curve and scopes beyond one screenshot.
- The installer (`nsis` bundle).

## Runs on 2026-12-27 (0.5.0, test build)

- `qa.mjs`: every scenario passed, `tracks` included (37 checks), with the test window moved off the screen.
- `check.mjs`: 328 of 328. With three copies and a 4K render running at once, two real-time playback checks failed;
  run alone they passed.
- `qa-cli.mjs`: passed. Six exports in a row, 4 to 9 seconds each, all ended with 0.
- Double-click: through a temporary `.kesit` registration, four openings of two projects left one window on the last one.

## Runs on 2026-12-27 (0.5.0, release build)

- `qa-cli.mjs`: all passed, the window count included.
- Life good animated from the command line and from the window: every frame and the sound are identical to the finished
  video. My GPS gave up: every frame is identical to 0.2.1's export, and the sound differs by -83 dB.
- 4K upright: 57 Mbps by default, 86 when asked for 100 (72 used to give 1.8).
- A file saved by 0.5.0 with 51 grouped clips and 11 collapsed tracks opens in 0.2.1 and exports the same frames there.
- Desktop shortcut started three times: one window, version 0.5.0, and it closes normally.
- Closing (`CloseMainWindow`), which no script had tried before: closes in under 0.3 s in 0.2.1, 0.4.0 and 0.5.0, also
  after a move, a resize, sending to the back and with the debugging port open.
- Open: in runs that used the `offscreen.ps1` helper the process stayed after a close request (`destroy` answers "failed
  to send message to the webview"), in 0.2.1 and 0.4.0 too. The cause was not found. The same `SetWindowPos` call made
  directly does not do it. Scripts that use the helper should end the app themselves.
- Closing the window while "Restore autosave" is open deletes that autosave (`confirmClose` removes the file without
  looking at the question). Same in 0.2.1 and 0.4.0. Test runs must keep a copy of
  `%APPDATA%\com.bakkal.kesit\untitled.kesit.autosave`.

## Autosave fix (0.5.1)

- `confirmClose` deleted whatever autosave belonged to the open project, so one that was never answered, was dismissed
  with Escape, or belonged to an untitled project that was not even asked about was lost on a normal close.
  `ownAutosaves` in `actions.ts` now lists the files this session wrote or restored, and only those are removed.
- `qa-cli.mjs autosave` closes real windows through `window.ps1` (test windows go to the second screen). 0.5.0 fails
  "question dismissed"; running it on 0.5.0 or older also deletes the untitled autosave, so keep a copy first.
- Left as it is: an autosave that was dismissed is overwritten once new unsaved work of the same project (or a new
  untitled one) is 30 seconds old.
- Release build of 0.5.1: `qa-cli.mjs` all passed. Life good animated exports the same frames and sound as in 0.5.0. Three
  starts from the Desktop shortcut leave one window, and closing it at the question for an untitled project keeps the
  autosave.

## 0.5.2, release build

- Publish only what `node tools/release.mjs` builds. A plain `tauri build` leaves the user folder in the file (181 library
  paths in 0.2.1 to 0.5.1); the script shortens them and fails when the finished file still has one.
- `qa-cli.mjs` all passed, Life good animated exports the same as in 0.5.0, and the Desktop shortcut leaves one window.

## 0.6.0: buttons over the track names, clearer time bar

- The row of new track buttons was clutter (user feedback), and the corner beside the ruler was empty. Collapse, height, fit
  and zoom are icons there now (`corner` in `timeline.ts`); their hidden words stay for the checks and the tooltips.
- Width the toolbar needs with all words: about 1510 px in English, 1610 in Turkish. Up to 1620 px the tools lose their words,
  up to 1400 all buttons do. Measured at eight widths from 900 to 1920 in both languages: always one row.
- `qa.mjs` tracks (41), edit, keys, panels, more, markers, subs, nest and sound passed, `check.mjs` 328 of 328.
- Time bar: `rulerStep` picks steps that divide a second evenly (so every second gets a label at any frame rate) and at least
  64 px apart; `shortTime` writes them. The ruler is 36 px high, times above and markers under them.
- Zoom slider: logarithmic, from half the fit zoom to `MAX_PPF`; it lets go of the focus after a drag so the arrow keys move
  the playhead again. A plain wheel zooms over the ruler and still scrolls over the tracks.
- "Fit tracks" rounded the height up and could leave 2 px to scroll; it rounds down now.
- Test profiles must start fresh: one ended by force kept Turkish and failed the English checks of the next run.
