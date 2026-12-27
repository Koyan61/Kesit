# Changelog

## 0.6.0

**Time bar**
- Times are short: 0:07 instead of 00:00:07:00. When you zoom in, the frames between two seconds are marked as 5f, 10f, 15f.
- Markers have a line of their own under the times, and a long name no longer runs into the next marker.
- The part after the end of the video is darker, and dragging in the time bar shows the exact time beside the playhead.
- Scrolling over the time bar zooms in and out around the mouse. There is also a zoom slider at the bottom left.

**Toolbar**
- The buttons for track height, collapsing and zoom are icons over the track names now, which frees a row for the preview
  and the tracks. Their names are in the tooltips.
- The timeline toolbar stays on one row at every window width: in a narrower window the buttons show only their icons.

## 0.5.2

- The program file no longer contains folder names from the computer it was built on. Nothing else changed.

## 0.5.1

- Fixed: closing the window deleted an autosave from an earlier session that had not been restored yet. It is now kept
  until you restore it or delete it.

## 0.5.0

**Making the video**
- The Export button is now called "Make video", and saving a project offers it.
- New presets for Shorts, Reels and TikTok: 1080×1920 and 2160×3840.
- Fixed: 4K videos could come out at a fraction of the bitrate that was asked for, with a blocky picture. Presets and
  suggestions stay in the range the graphics card can do, and higher bitrates are made in another way.
- A video that comes out far below the chosen bitrate says so.

**Timeline**
- Tracks can be made taller and shorter: Ctrl+Shift+wheel, Shift++ and Shift+-, or the buttons. "Fit tracks" shows them all.
- Tracks can be collapsed, one at a time or all together (Shift+C).
- Tracks can be locked. Nothing on a locked track can be picked or changed.
- Tracks can be soloed, named, moved up and down, and deleted.
- Ctrl+G groups clips. A group is picked, moved and deleted together, and each clip can still be trimmed on its own.
- A gap can be picked with a click and closed with Delete.
- Closing a gap works while music plays across it, and leaves the music whole. When it cannot close, a message says why.
- Q and W no longer cut music that runs on past the edit.
- The ruler stays in view when the tracks are scrolled, and there is a bar to move along the timeline.

**Windows**
- Double-clicking a `.kesit` file opens it, in the window that is already open if there is one.
- `Kesit.exe export project.kesit video.mp4` makes a video without a window, with a log and an exit code.

Project files from 0.2.1 and later open unchanged. 0.2.1 opens files from 0.5.0 and ignores what it does not know.

## 0.4.0

Blend modes, green screen, masks, adjustment layers, colour grading with wheels, curves and scopes, markers, subtitles
with SRT import and export, equaliser, compressor and ducking, nested sequences.
