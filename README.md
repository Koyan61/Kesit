<p align="center">
  <img src="src-tauri/icons/128x128.png" width="96" alt="Kesit icon">
</p>

<h1 align="center">Kesit</h1>

<p align="center">
  <b>The small, fast video editor. Cut trailers, clips and videos freely: no subscription, no account, no watermark.</b>
</p>

<p align="center">
  <a href="https://github.com/Koyan61/Kesit/releases/latest/download/Kesit.exe"><b>⬇ Download Kesit for Windows</b></a>
  &nbsp;·&nbsp; <a href="https://github.com/Koyan61/Kesit/releases">All versions</a>
</p>

<p align="center">
  <a href="https://github.com/Koyan61/Kesit/releases/latest"><img alt="Latest version" src="https://img.shields.io/github/v/release/Koyan61/Kesit?label=version"></a>
  <img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4">
  <img alt="Size 4 MB" src="https://img.shields.io/badge/size-4%20MB-success">
  <a href="LICENSE"><img alt="License: PolyForm Shield 1.0.0" src="https://img.shields.io/badge/license-PolyForm%20Shield-blue"></a>
</p>

![Kesit in dark mode: media on the left, the preview with a title and a subtitle in the middle, the inspector on the right, and a timeline with named tracks for subtitles, titles, shots, voice, music and effects](docs/screenshot-dark.png)

## Edit video without the weight. For free.

Kesit gives you a real editing timeline in a 4 MB program. It opens in a moment, plays your footage smoothly, and exports
with your graphics card. No sign-in, no trial that runs out, no watermark on your videos. Your footage never leaves your
computer.

| | |
|---|---|
| ✂️ **Cut and trim** | Split clips with the razor, drag an edge to trim, roll a cut between two clips, and close gaps in one move. Drop a clip over what is there, or insert it and push the rest along. Clips snap to each other and to the playhead, so cuts land exactly where you want them. |
| 🎞️ **Layer your tracks** | Stack video, images and sound on as many tracks as you need. Video and its sound stay linked and move together, until you choose to separate them. Group any clips, such as a voice line and its words, and they move as one while each can still be trimmed. |
| 🗂️ **Keep big projects tidy** | Name your tracks, make them taller or shorter, and collapse the ones you don't need right now, or fit them all on the screen. Lock a track so nothing on it changes by accident, or solo it to see or hear it alone. |
| 🔍 **Find your place fast** | Scroll over the time bar to zoom in where you point, or drag the zoom slider. Times are short and clear, like 0:07, down to single frames when you zoom in, and markers have a line of their own. |
| 🎵 **Close gaps, keep the music** | Click an empty gap and press Delete, and the clips after it move up. Music playing across the gap stays whole. If a gap can't close, Kesit tells you why. |
| ▶️ **See it as you work** | Smooth real-time preview with sound. Step frame by frame, or shuttle backward and forward with J, K and L, with sound in both directions. |
| 📥 **Open what you have** | MP4, MOV, WebM, MP3, WAV, PNG and JPG open directly. ProRes, AVI and numbered image sequences from Blender or Unreal Engine are converted for you (with [FFmpeg](https://ffmpeg.org) installed). |
| 🚀 **Export fast** | Ready-made settings for YouTube 4K, YouTube 1080p and Steam trailers, and upright ones for Shorts, Reels and TikTok in 1080×1920 and 2160×3840. Your graphics card does the encoding: a 19-second 1080p test timeline exported in under 5 seconds on a mid-range card. |
| 🎚️ **Adjust every clip** | Size, position, rotation, opacity, crop, blur and volume for each clip, so a logo sits in the corner and the music sits under the voice. |
| 🔤 **Add titles** | Put text on any video track, with your own font, size, colour, alignment, outline and shadow. |
| 🔀 **Blend your cuts** | Cross dissolve, dip to black and audio crossfades between clips, each as long as you like. Every sound clip has fade-in and fade-out handles you can drag. |
| 🎬 **Animate with keyframes** | Position, size, rotation, opacity and volume can change over time, with straight or eased movement, or a sudden jump. |
| ⏩ **Change the speed** | Slow motion, fast forward, reverse and freeze frames, for each clip. The sound keeps its pitch when you slow it down or speed it up, unless you switch that off. |
| 🌈 **Grade the colour** | Exposure, contrast, highlights, shadows, whites, blacks, temperature, tint, saturation, vibrance and hue. Colour wheels for shadows, midtones and highlights, tone curves for all colours or one, a vignette, sharpening, and `.cube` LUT files at any strength. Change just one colour with selective colour, and read the picture on the scopes: waveform, RGB parade, vectorscope and histogram. |
| 🧪 **Combine pictures** | Ten blend modes (multiply, screen, overlay, add and more), a green screen key with spill removal, and rectangle or ellipse masks with a soft edge. An adjustment layer grades or blurs everything under it at once. |
| 📌 **Mark your timeline** | Drop markers with M, give them a name and a colour, and jump between them. Clips snap to them. |
| 💬 **Subtitles** | Open an `.srt` file or type subtitles yourself. They sit on their own track, and the export can burn them into the picture or write an `.srt` file next to the video. |
| 🎧 **Shape the sound** | A three-band equaliser and a compressor for each sound clip, and ducking that turns the music down by itself while someone speaks. |
| 🧩 **Sequences inside sequences** | Turn a group of clips into one clip, use it as often as you like, and double-click it to change what is inside. |
| 💾 **Keep your work safe** | Undo and redo for every edit. Your project is saved in the background every 30 seconds and comes back after a crash. Closing with unsaved changes asks whether to save first. Double-click a project file to open it. |
| 🎨 **Made to be comfortable** | Light and dark mode, English and Turkish, and the keyboard shortcuts editors already know. Every shortcut can be changed. |

## Why Kesit?

- **Free, for good.** No price, no subscription, no ads, no watermark. Free for everyone: at home, at school and at work.
- **Private.** Nothing is uploaded. No account, no tracking.
- **Small.** The whole program is about 4 MB. It uses the browser engine already built into Windows (WebView2), so it doesn't ship one of its own.
- **Fast.** Your graphics card decodes and encodes the video, for the preview and for the export.
- **Familiar.** The tools and shortcuts work the way they do in professional editors, so there is little to relearn.
- **Open source code.** All the code is here. Read it, change it, share it (see [License](#license)).

## What it does today, and what comes next

Kesit is young. Version 0.1.0 was the core editor: import, timeline, preview and export. Version 0.2.0 added the tools
a trailer needs: titles, transitions, keyframes, speed and colour. Version 0.3.0 went through every one of them and
made them behave the way professional editors do: roll and insert edits, sound while shuttling, pitch that stays put
when the speed changes, and many fixes. Version 0.4.0 adds the finishing tools: blend modes, green screen, masks,
adjustment layers, full colour grading with scopes, markers, subtitles, sound effects and nested sequences.
Version 0.5.0 makes big projects easier to handle: tracks you can resize, collapse, name, lock and solo, groups, gaps
that close under music, upright presets and cleaner 4K video. Version 0.5.1 keeps an autosave until you restore it or
delete it. Version 0.6.0 brings a clearer time bar, easier zooming and a toolbar that takes less room. The details are in the [changelog](CHANGELOG.md).

| ✅ In this version | 🔜 Coming next |
|---|---|
| Import, multi-track timeline, cut, trim, ripple, roll, slip and insert | Keyframes for masks, colour and the green screen |
| Track height, collapse, names, lock and solo, groups, zoom slider | Free-form masks drawn on the picture |
| Real-time preview with sound | Dragging keyframes in time, curved movement |
| Titles, transitions, audio fades and crossfades | A slide tool |
| Keyframes, speed, reverse and freeze frames | Finding moved media files again |
| Colour grading, scopes, LUTs, crop and blur | Other subtitle formats and styled subtitles |
| Blend modes, green screen, masks, adjustment layers | |
| Markers, subtitles, nested sequences | |
| Equaliser, compressor and automatic ducking | |
| MP4 export (H.264 or H.265) with presets | |
| Projects, autosave, themes, two languages, custom shortcuts | |

## Get started

1. **[Download Kesit.exe](https://github.com/Koyan61/Kesit/releases/latest/download/Kesit.exe).**
2. Double-click it. There is nothing to install.
   Windows may say "Windows protected your PC" because the program isn't code-signed: click **More info**, then **Run anyway**.

Then, in the program:

1. Bring in your files with **Import** (Ctrl+I), or drag them onto the window.
2. Drag a file from the Media list onto the timeline, or double-click it to add it at the playhead.
3. Cut with the **Razor** (C), trim by dragging a clip's edge, and move clips by dragging them.
4. Press **Space** to play.
5. Select a clip to change it in the **Inspector** on the right: size, colour, speed, transitions and more. The
   diamond next to a value adds a keyframe at the playhead.
6. Click **Make video** (Ctrl+M), pick a preset, and choose where to save the video.

## Keyboard shortcuts

| Action | Key | Action | Key |
|---|---|---|---|
| Play / pause | Space | Select tool | V |
| Shuttle backward / stop / forward | J / K / L | Razor tool | C |
| Previous / next frame | ← / → | Ripple tool | B |
| Five frames back / forward | Shift+← / Shift+→ | Roll tool | N |
| Previous / next cut | ↑ / ↓ | Slip tool | Y |
| Mark in / out | I / O | Snap on or off | S |
| Go to in / out | Shift+I / Shift+O | Zoom in / out / fit | = / - / \ |
| Clear in / out / both | Ctrl+Shift+I / O / X | Import / make video | Ctrl+I / Ctrl+M |
| Split at the playhead / on all tracks | Ctrl+K / Ctrl+Shift+K | Overwrite / insert selected media | . / , |
| Trim start / end to the playhead | Q / W | Paste / paste as an insert | Ctrl+V / Ctrl+Shift+V |
| Delete / delete and close the gap | Del or ⌫ / Shift+Del | Link or unlink picture and sound | Ctrl+L |
| Add a title | Ctrl+T | Speed | Ctrl+R |
| Video / audio transition | Ctrl+D / Ctrl+Shift+D | Freeze frame at the playhead | Ctrl+Shift+F |
| Previous / next keyframe | Alt+← / Alt+→ | Add a marker (again: open it) | M |
| Next / previous marker | Shift+M / Ctrl+Shift+M | Clear the marker here / all markers | Ctrl+Alt+M / Ctrl+Shift+Alt+M |
| Add a subtitle | Ctrl+Alt+C | Paste only the look of the copied clip | Ctrl+Alt+V |
| Taller / shorter tracks | Shift+= / Shift+- | Fit all tracks on the screen | Shift+\ |
| Collapse or open all tracks | Shift+C | Group or ungroup clips | Ctrl+G |

Shortcuts follow the position of the key, not the letter printed on it, so they are in the same place on every keyboard
layout. Change any of them in **Settings** (Ctrl+,).

**Mouse:** hold Ctrl while trimming to close the gap as you go, hold Alt to move a video clip without its sound,
Shift+click to select more clips, and hold Ctrl while dropping a file from the Media list to insert it instead of
overwriting. Scroll over the time bar to zoom in or out where you point, or drag the slider at the bottom left. Over the
tracks, scroll to move along the timeline, Ctrl+scroll or Alt+scroll to zoom, Shift+scroll to move up and down, and Ctrl+Shift+scroll to make the tracks taller or shorter. The small icons above
the track names change the track height and the zoom: hover over one to see its name. Click a gap to pick it. Right-click a
track's name to rename, move or delete the track. Drag the white dots at the top corners of a sound clip to fade it in and out. Double-click a
marker to name it, and double-click a nested sequence to open it. On a colour wheel, drag the dot and double-click
to put it back; on a curve, click the line to add a point and double-click a point to remove it.

## System requirements

| | |
|---|---|
| System | Windows 10 or 11, 64-bit |
| Needs | Microsoft Edge WebView2 Runtime: already part of Windows 11 and updated Windows 10. |
| Optional | [FFmpeg](https://ffmpeg.org) on the `PATH`, for ProRes, AVI, image sequences and other formats that need converting. |
| Disk | About 4 MB for the program. Converted copies of media are cached in `%LOCALAPPDATA%\com.bakkal.kesit`. |

## Good to know

- Kesit never changes your original files. A project file (`.kesit`) only remembers where they are, so keep them in place.
- Playing backward shows fewer pictures a second than playing forward, because video files are made to be read
  forward. Ordinary 1080p footage stays smooth; 4K footage from some recorders drops to a few pictures a second.
  The export is not affected.
- A clip's sound keeps its pitch when you change its speed. Very short clicks can sound doubled at slow speeds;
  turn off **Keep pitch** in the Inspector's Speed section to get the plain speed-up or slow-down sound instead.
- A freeze frame holds the picture only: the clip's sound plays on, so cut or mute it if you want silence.
- A mark out (O) includes the frame you are on. In projects from before 0.3.0 it did not, so their marked range ends
  one frame earlier.
- Music keeps its full length when you close a gap, so it can run on past the last shot. Trim its end if it does.
- Solo also counts for the finished video: tracks that are off in the preview are off in the video too.
- A graphics card can't always make very high bitrates. Above 67 Mbps Kesit uses the processor instead, which is
  slower, and it tells you when a video came out far below the quality you asked for.
- Kesit can make a video without opening its window, for scripts:
  `Kesit.exe export "project.kesit" "video.mp4" --size 1080x1920 --mbps 40`. These videos are H.264, with subtitles
  burned into the picture.
- A transition between two clips uses a little footage from beyond the cut on each side. Where a clip has none left,
  its first or last frame is held instead.
- LUT files must be 3D `.cube` files. A project remembers where the file is, like it does for media.
- H.265 export uses your graphics card where Windows offers an H.265 encoder for it. Where it offers none, Kesit
  exports H.264 and lets FFmpeg convert it to H.265, which takes a little longer and needs
  [FFmpeg](https://ffmpeg.org) installed. H.264 works everywhere, up to 4K.
- Colour, green screen, mask and blend settings are fixed for the length of a clip: they cannot be animated with
  keyframes yet. Cut the clip where a setting should change.
- The green screen removes one colour. Start with the key colour picked from your screen, then raise the tolerance
  until the screen is gone and the softness until the edge looks right.
- An adjustment layer always covers the whole frame; its position, size and rotation are ignored. Crop it or give
  it a mask to limit where it works.
- The compressor and the ducking follow the loudness Kesit measured when the file was imported, in steps of a
  fiftieth of a second. They even out speech and music well; they are not meant to catch single drum hits.
- Ducking reacts to sound on the track you choose, wherever it comes from. Keep speech on a track of its own.
- Subtitles are read from and written to `.srt` files. Italics and other styling in the file are dropped; all
  subtitles are drawn in the style you set in the Inspector.
- Markers stay where they are when a ripple edit moves the clips.
- A nested sequence keeps the frame size and rate it was made with, and its clip cannot change speed. Everything
  that shows the same nested sequence changes when you edit it.
- The scopes measure the preview picture, so set the preview quality to Full for exact readings.
- A single EXR, TGA or TIFF picture cannot be imported yet. Numbered sequences of them can.
- Image sequences lose their transparency when they are converted. PNG pictures keep theirs.

## Versions

Kesit uses [Semantic Versioning](https://semver.org/): **MAJOR.MINOR.PATCH**.
A new feature raises the middle number (0.**2**.0), a fix the last one (0.1.**1**).
Your version is shown under **Menu → About**. Published versions can be downloaded from
**[Releases](https://github.com/Koyan61/Kesit/releases)**.

## Help and contributing

Found a bug or have an idea? [Open an issue](https://github.com/Koyan61/Kesit/issues).
How the program is built is described in the [developer notes](DevNotes/architecture.md).

To build Kesit yourself you need [Node.js](https://nodejs.org) 20 or newer, [Rust](https://rustup.rs) and the Visual
Studio C++ build tools:

```
npm install
npm run tauri dev                     # a version that reloads as you edit
npm run tauri build -- --no-bundle    # the program, at src-tauri/target/release/kesit.exe
```

## License

Copyright (c) 2026 BAKKAL. Kesit is released under the [PolyForm Shield License 1.0.0](LICENSE).

| ✅ You may | ❌ You may not |
|---|---|
| Use Kesit for free, for anything: at home, at school, at work, in a company | Sell Kesit, or a changed version of it |
| Publish and earn money from the videos you make with it | Release Kesit, or a changed version, as your own video editor or service |
| Change the code and make your own version for yourself or your organisation | Remove BAKKAL's name, the copyright notice or the license |
| Share copies of Kesit, with this license and credit to BAKKAL | |

When you share Kesit or a version of it, include the [LICENSE](LICENSE) file with its "Required Notice" line naming
BAKKAL. For anything the license doesn't allow, ask the author by [opening an issue](https://github.com/Koyan61/Kesit/issues).

### Credits and licenses

These components keep their own licenses, which allow this use. Kesit's own license covers only Kesit's own code.
The full list is in [THIRD-PARTY.md](THIRD-PARTY.md).

| Component | License | Use |
|---|---|---|
| [Tauri](https://tauri.app) | MIT / Apache-2.0 | The Windows program and its dialogs |
| [Mediabunny](https://mediabunny.dev) | MPL-2.0 | Reads, decodes, encodes and writes media files |
| [Lucide](https://lucide.dev) | ISC | Interface icons |
| [FFmpeg](https://ffmpeg.org) | LGPL / GPL | Converts formats; a separate program, not included |
| App icon | Drawn for Kesit, same license as Kesit | Interface |

Kesit is an independent project. It is not affiliated with or endorsed by Adobe, Bytedance or any other maker of video
editors.
