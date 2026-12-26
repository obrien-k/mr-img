# Run log: *The Matrix Reloaded*, disc 1 → one DVD-5

This is a companion to [`dvd9-to-two-dvd5.md`](dvd9-to-two-dvd5.md). It records what was different about this disc and every pitfall we hit, so the next rip and burn can skip them. The recipe is `dvd/recipes/matrix-reloaded-disc-1.json`, and `node bin/dvd.js script <recipe>` regenerates the commands.

The current recipe ends playback with `exit;` because this layout has no menu. The original burn used a menu call. Check end-of-title playback on the next real disc.

Burned and verified on 2026-10-05: one DVD+R (Verbatim `MCC 004`, 4x), with `hdiutil burn` reporting "Burn completed successfully".

## What the disc was

WHV full-screen release, mounted at `/Volumes/MATRIX_RELOADED_DISC_1`, CSS-encrypted (libdvdread handled it).

- **Title 1:** 2:18:09, 36 chapters, 720×480 **4:3**, soft-telecined 23.976 film, 6.71 GB across `VTS_01_1–7.VOB`.
- **Audio:** `0x80` English and `0x81` French, both AC3 5.1 at 448k.
- **Subs:** `0x20` English, `0x21` French and `0x22` Spanish, plus CC.
- **Titles 2 and 3:** 22 s and 32 s. `VTS_02_0.VOB` (391 MB) is menu video. Nothing in this title set is worth a disc.

## What we did

1. Probed the disc with the runbook's tools (`dvdbackup -I`, `HandBrakeCLI --scan`, `ffprobe`).
2. **Re-encoded the movie onto one DVD-5.** The second blank wasn't needed.
3. Kept every audio and subtitle track and set video to **3300k**: 4.45e9 B × 8 / 8289 s ≈ 4.30 Mbps in total, minus 896k of audio, the subs and about 2% overhead.
4. Encoded the feature in **two segments split at the layer break**, then authored both segments as VOBs in one PGC (see pitfall 2).
5. Result: `mr1.iso`, 4,463,589,376 bytes (about 237 MB spare). A HandBrake scan of the ISO shows 2:18:09, 36 chapters and all five tracks.

Timings on this Mac:
- Copying the VOBs took under a minute.
- Pass 1 ran at about 6x and pass 2 at about 4.3x.
- The full two-segment build took about 55 minutes.
- The 4x burn plus verify took about 15–20 minutes.

## Pitfalls, and how to avoid them next time

### 1. The runbook's movie/extras split assumes the disc has extras

The Donnie Darko plan puts the movie on disc A and the extras on disc D2. This disc had no extras worth keeping, so "two blanks" meant choosing between two plans:

- **Split the movie across two discs:** stream copy, no quality loss, and a disc swap mid-film.
- **Re-encode it onto one disc:** we chose this.

**Next time:** probe first, then choose the plan. Don't assume the Donnie Darko shape.

### 2. Timestamps reset at the layer break, and the single-piece encode hung

**Symptom:**
- Pass 2 froze at `frame=144796 time=01:20:31`.
- ffmpeg sat at 100% CPU with slowly rising memory, and `main.mpg` stopped growing.
- The `elapsed=` counter kept ticking, so it looked alive. It stayed that way for 30+ minutes.

Pass 1 (video only) hit the same spot, stalled for about 2 minutes, then recovered. That made the problem easy to miss.

**Cause:** `VTS_01_4.VOB` ends at PTS 4831.6 s and `VTS_01_5.VOB` restarts at 0. ffmpeg logged `timestamp discontinuity (stream id=480): -4831600010`. Our best guess is that the audio and subtitle streams don't get the same correction across the reset, so the muxer waits on them forever. We didn't confirm this.

**Hint during the probe:** a VOB in the middle of the series that's shorter than 1 GB (`VTS_01_4` was 684 MB) is often the layer break.

**Check before encoding.** Print the first video PTS of every feature VOB:

```bash
for f in "$SRC"/VIDEO_TS/VTS_01_[1-9].VOB; do
  printf '%s ' "$(basename "$f")"
  ffprobe -v error -select_streams v:0 -show_entries packet=pts_time -of csv=p=0 -read_intervals '%+#3' "$f" 2>/dev/null | grep -v N/A | head -1
done
```

PTS should keep increasing from file to file. A file after the first that starts near `0.1` marks a reset. The end PTS of the file before it gives the break point, so add that file's `start_time` and `duration` from `ffprobe -show_entries format=start_time,duration`.

**Fix (now supported by the tooling):**

- Use **one `encode-2pass` step per segment**, each with its own `inputs`, `out` and `expectedMs`, and the same bitrate. The steps run one after another, so it's fine that they share `ffmpeg2pass-0.log`.
- Put **both segments as VOBs in the same PGC**:
  - The first VOB's `chapterDurationsMs` ends with the time into the chapter where the break falls (2767 ms here).
  - The second VOB's list starts with the rest of that chapter (135300 − 2767 = 132533), and it sets `"continuesChapter": true`.
  - That flag (in `dvd/author.js`) stops a chapter mark at the second VOB's 0, so the disc keeps exactly the original chapter count.
- **Verify** with `HandBrakeCLI -i <iso> --scan`. The chapter count and duration should match the source.

### 3. Re-running the script fails at the copy step

`cp` copies the disc's read-only file modes, so `src/*.VOB` end up `-r-xr-xr-x`. A second run of the generated script then can't overwrite them.

**Workaround:** run `rm -rf <workdir>/src` before re-running. The copy takes under a minute. **Fix to make:** have the `copy-vobs` step drop existing files first, or `chmod u+w` after copying.

### 4. A hung ffmpeg survives a plain `pkill`

Killing `caffeinate`/`bash mr.sh` and sending SIGTERM to ffmpeg left the hung pass-2 ffmpeg running. It took `kill -9 <pid>`.

**Next time:** after stopping a run, run `pgrep -fl ffmpeg` to confirm it's gone, then delete the partial `.mpg` and `ffmpeg2pass-0.log*`.

### 5. How to tell a stall from a slow encode

ffmpeg's status line keeps printing (`elapsed=` climbs) even when nothing moves. Watch **`frame=`** and the output file's size and mtime instead. If `frame=` hasn't changed for 5 minutes, treat the encode as hung. We ran a small watchdog loop that compared `frame=` every 30 s and flagged 10 identical readings in a row.

### 6. Numbers that look wrong but aren't

- **Pass-2 status shows about 4.27 Mbps against a 3300k target.** The status line counts the whole mux (video plus 896k of audio plus subs), not just video.
- **Segment 2 came out 8.2 s long** (3,465,929 ms vs. 3,457,733). That's inside the 10 s tolerance, and the authored disc still scans at 2:18:09. It's the same final-cell timestamp quirk that left Donnie Darko 6.7 s long.
- The total encoded duration is **8,289,300 ms vs. 8,289,333** on the source.

### 7. Media

The blank was **DVD+R**. The runbook prefers −R for old players, so test a +R disc in the target player before burning more. Run `drutil status` before burning to confirm a blank is loaded and has enough blocks: the ISO size in bytes ÷ 2048 must be ≤ 2,295,104.

## Before the next run

1. Probe the disc, and **run the layer-break PTS check** (pitfall 2).
2. Choose the plan from the probe results (pitfall 1), then write the recipe.
3. Clear `src/` if the work folder has been used before (pitfall 3).
4. Run under `caffeinate -i`, and watch `frame=`, not `elapsed=` (pitfall 5).
5. Check the finished ISO's chapters and duration with HandBrake, then `drutil status`, then `hdiutil burn -speed 4`.
