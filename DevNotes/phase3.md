# Phase 3 (0.4.0, 2026-12-10)

Blend modes, green screen, masks, adjustment layers, colour grading with scopes, markers, subtitles, audio effects
and nested sequences. Colour grading was not in the first plan: the user asked for it while the work was running
("I want color grading also. anything that color subject has for a video editing, add that also"), and it went in
after adjustment layers because both use the same grading path. Notes are by file and symbol. What differs from
Premiere Pro on purpose is in [quality-pass.md](quality-pass.md); how it is tested is in [testing.md](testing.md).

## `src/render.ts`

- `Renderer.draw` / `drawTracks`: a frame is still drawn straight to the canvas when no visible clip blends and
  none is an adjustment layer, so older projects render exactly as before (multisampled edges included). When one
  does, the whole frame is put together in an off-screen RGBA8 target (`frame`) and copied to the canvas at the
  end. Reading the canvas itself back was avoided on purpose: an `alpha: false`, antialiased default framebuffer
  has format and multisample rules for `blitFramebuffer` / `copyTexImage2D` that differ between drivers. The cost
  is the known one from dissolves: no multisampling on such frames.
- `BLEND` shader, `BLEND_MODES` (in `model.ts`): normal, darken, multiply, lighten, screen, add, overlay, soft
  light, hard light, difference. The track's picture is drawn into `layer<depth>`, the picture so far is copied
  (`snapshot`, `under<depth>`), and the shader writes the combination back. Formulas are the W3C compositing ones,
  on gamma-encoded values, with the general alpha form so they also work inside a see-through nested sequence.
  During a cross dissolve the pair is blended with the mode of the clip that is more than half in.
- Green screen (`uKey` in the `CLIP` shader): distance from the key colour in the CbCr plane (BT.709);
  alpha = (distance - tolerance) / softness, clamped. Spill removal takes out the part of a pixel's chroma that
  points the key colour's way. Tolerance 100 is a chroma distance of 1; pure green lies 0.60 from grey, a typical
  screen green about 0.42, so with a darker key colour the default 30 + 10 already reaches into neutral tones
  (found by the test: white came out 7% see-through). The key runs on what the clip shader samples, so with blur
  on the same clip the key works on the blurred picture and gives a soft matte.
- Masks (`uMask`): signed distance to a rectangle or ellipse in picture pixels, so the feather is the same width
  all round and the mask moves, scales and rotates with the picture. Feather is centred on the edge; a hard mask
  still gets one pixel of smoothing. Centre and size are in percent of the picture, feather in sequence pixels at
  100% scale (the same unit as blur).
- Adjustment layers (`backdrop`): the picture so far is copied and drawn back through the normal clip shader as
  the layer's own picture, so colour, LUT, blur, crop, mask, opacity and blend mode all work without extra code.
  Position, scale and rotation are ignored (`place()` in `drawLayer`): with this method they would move a copy of
  the picture instead of limiting the area. The green screen is off for them.
- Grading order in the `CLIP` shader: sharpen (on the sampled texels), key, exposure, temperature, tint,
  contrast, tone ranges, saturation, vibrance, hue, wheels, curves, selective colour, LUT (mixed in by
  `lutMix`), vignette, mask. The four older controls give bit-identical results when the new ones are at rest.
  - Tone ranges: `c += 0.5 * (sh*4*d*d*l + hi*4*l*l*d + bl*d^3 + wh*l^3)` with l the luma and d = 1 - l.
  - Wheels (`wheelTint` in `model.ts`): hue in degrees with red at 0, turning the way the hue does; the three
    channel offsets are cosines 120 degrees apart, so they add up to zero. lift = tint*0.2 + level*0.25,
    gain = 1 + tint*0.3 + level*0.5, gamma exponent = 2^-(tint*0.5 + level); `c = c*gain + lift*(1-c)`, then the
    power.
  - Curves (`curveTexture`, `curveValue` in `model.ts`): monotone cubic through the points (harmonic-mean
    tangents, so no overshoot), baked into a 256x1 texture per clip, the master curve applied after each
    channel's own. Eight-bit steps.
  - Selective colour: hue angle in the plane across the grey axis; weight falls from 1 to 0 between range and
    range + softness, and to 0 for near-greys. Inside it: hue turn, saturation, lightness.
  - Sharpen: four neighbours one picture pixel away. In a reduced-quality preview an adjustment layer's pixel is
    smaller than a texel, so its sharpening looks weaker there than in the export.
- Subtitles use the title path; `Title.wrap` breaks lines wider than 90% of the frame (`titleCanvas`).
- Nested sequences (`nested`): the nested frame is drawn by `drawTracks` into `nest:<key>` at the nested size
  times the preview scale, cleared see-through, and used as the clip's picture. Scratch targets carry the depth in
  their name because a nest is drawn while the level above is in the middle of a track. `Source` now gets a key
  (`<nest clip id>/<clip id>`) so the same clip shown through two nest clips at once gets two decoded frames.

## `src/scopes.ts`, `src/player.ts`

- `scopes.read()` is called at the end of `Player.draw`, the only moment the WebGL canvas can be read without
  `preserveDrawingBuffer`. It samples the picture at 192x108. Waveform, RGB parade, vectorscope (Cb right, Cr up)
  and a histogram with square-root height so small amounts still show.
- `syncReaders` works from `visibleLeaves()`, one reader per key.

## `src/model.ts`, `src/store.ts`

- New clip fields all sit in `CLIP_LOOK` or `makeClip`, so `normalizeProject` fills them for older files (checked
  with the 0.1.0 file in `check.mjs oldproject`). The file format number is still 1.
- `copyLook` (Ctrl+Alt+V) copies everything in `CLIP_LOOK` except speed, volume and the sound effects, plus the
  keys of the picture properties.
- Markers: `Sequence.markers`, kept in order of time. `store.load` now runs `normalizeProject` itself, because
  the test tools load bare projects.
- Subtitles are title clips on a video track flagged `subs`. `addTrack` keeps that track above the others and
  `placeAbove` skips it, so titles and adjustment layers go under the subtitles. Footage can still be dropped on
  the subtitle track by hand; nothing stops it.
- Nested sequences live in `Sequence.nests` of the main sequence only (a flat registry by id), and a clip names
  one in `nest`. Every clip that names it shows the same sequence, as in Premiere. `store.seq` is the sequence
  being edited (main or the open nest), `store.root` the main one, `store.view` the open one with the registry
  attached for drawing and export. Undo snapshots are the whole main sequence, so undo works across levels.
  `normalizeProject` drops nests no clip shows. `nestUses` stops a nest being pasted into itself; the renderer
  and the sound also stop at `NEST_DEPTH`.
- `soundingClips`: the sound of a nest is laid out on the outer timeline as copies of the inner clips, cut to the
  nest clip's range with `carve`, on track ids prefixed with the nest clip's id; the nest clip's own volume, keys
  and fades come in as `scale`. Equaliser, compressor and ducking set on the nest clip itself are not applied
  (the Inspector hides them).

## `src/audio.ts`, `src/dynamics.ts`, `src/exporter.ts`

- Equaliser: low shelf at 150 Hz, peak at `eqMidFreq` (Q 1), high shelf at 6 kHz, as BiquadFilter nodes after the
  clip's gain. The export mixes sound in 10 s chunks, each in a new offline context, and a filter starting from
  rest would click at every chunk; `renderAudio` therefore renders 0.25 s of lead-in and drops it, only when a
  clip uses the equaliser.
- Compressor (`compressCurve`): not a DynamicsCompressor node. That node delays its input by about 6 ms, adds a
  make-up gain of its own and starts from rest in every export chunk. Instead the gain reduction is worked out
  from the file's measured peaks (50 a second, `MediaItem.peaks`) as part of the clip's gain curve: threshold and
  ratio on the peak level after the clip's volume, 10 ms attack, 200 ms release, then make-up gain. It is the same
  wherever playback or a chunk starts. It cannot react faster than the peaks are measured.
- Ducking (`duckCurve`): the clips on the chosen track count as sounding where their peak times their volume is
  above 0.03; pauses under half a second are bridged; the fade is finished when the sound starts and begins when
  it ends. No keyframes are written. The test's sine tone was found 3 dB quieter than assumed (FFmpeg's mono to
  stereo), which is why the compressor check reads the level from the app.
- `MediaItem.measured` settles when the peaks are complete; `exportVideo` waits for it (`measuredMedia`) for the
  files the two curves read. In the preview, a file still being measured counts as silent there.
- Subtitle export modes (`ExportOptions.subtitles`): burn (default), side file (`<video name>.srt`, times counted
  from the first exported frame, range cut to the export), none.

## Not done

- No keyframes for colour, key, mask or blend values.
- Masks: no free-form shapes, no on-picture handles; numbers only.
- Scopes are not shown during export and have no settings (scale, brightness).
- The Inspector's Reset also resets the sound effects of a sound clip.
- Nest clips: no speed change, no thumbnails or waveform on the timeline; the nested sequence cannot be opened from
  a list, only through a clip that shows it.
- The README screenshot was retaken for 0.5.1, with drawn sample footage (no game footage): 1400x860 at twice the density.
