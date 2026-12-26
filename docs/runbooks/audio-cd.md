# Runbook: `audio-cd`

This runbook covers installing and using `audio-cd`, which burns a FLAC + CUE rip back onto a physical Audio CD. Design and safety guarantees: `docs/prd/audio-cd.md`.

## Install (macOS)

```bash
brew install node ffmpeg cdrdao
```

The tested Homebrew cdrdao 1.2.6 installation includes cue2toc. Check with `command -v cue2toc` before running.

Then put `audio-cd` on your PATH:

```bash
git clone https://github.com/obrien-k/mr-img && cd mr-img
npm link                   # installs the `audio-cd` command (and `dvd`)
# or, without npm link:
alias audio-cd="node $PWD/bin/audio-cd.js"
```

The tool needs Node 18.3 or newer and has no npm dependencies.

## Use

```bash
audio-cd "./Album [FLAC]/" --check      # validate + build the TOC; drive not touched
audio-cd "./Album [FLAC]/"              # ...plus cdrdao simulate (needs a blank in the drive)
audio-cd "./Album [FLAC]/" --burn       # ...plus cdrdao write, only after the simulation passes
```

| Option | |
|---|---|
| `--device DEV` | cdrdao device. Default: the only drive `cdrdao scanbus` lists. On macOS it looks like `IOCompactDiscServices` or `IOCompactDiscServices/1`. |
| `--speed N` | write and simulate speed. Burning audio slower than the drive's maximum is the safer bet for old players. |
| `--capacity MIN` | blank capacity, default `80`. Use `74` for 650 MB blanks. |
| `--cue NAME` | which CUE to use when the folder has several (for example a gaps-appended and a gaps-prepended CUE). You can also pass the `.cue` path directly. |
| `--appended-gaps` | needed for EAC/XLD "gaps appended to previous track" CUEs. The audio is unchanged, but the INDEX 00 markers are dropped. |
| `--keep-workdir` | keep `disc.cue`, `disc.toc`, the WAVs and `commands.sh`, and print where they are |
| `--workdir PATH` | use a new or empty directory instead of `$TMPDIR/audio-cd-XXXX` |
| `--verbose` | also print the ffmpeg commands and MD5 confirmations |

What a normal run prints:

```
CUE: /Users/kai/Music/Album [FLAC]/Album.cue
Tracks: 13 in 13 FILE(s)
Workdir: /var/folders/…/audio-cd-Xk2p1Q
  decode 01 Track.flac -> 01 Track.wav
  …
$ cue2toc -o …/disc.toc …/disc.cue
$ cdrdao show-toc …/disc.toc

Disc: 13 tracks
Total: 54:02
Capacity: 80:00
Remaining: 25:58
Status: FITS

$ cdrdao scanbus
Drive: IOCompactDiscServices (…)
$ cdrdao simulate --device IOCompactDiscServices …/disc.toc
Simulation OK.
No disc written. Re-run with --burn to write it.
```

`Total` includes the 2-second pregap before track 1 that every Audio CD has.

## When it stops

| Message | Meaning / fix |
|---|---|
| `N .cue files … pick one with --cue` | The folder has several CUEs. Pick one. |
| `CUE references "X", which does not exist` | The CUE and the files disagree. The tool also tries `X.flac` and `X.wav`; fix the CUE in a copy, never in place. |
| `unsupported audio source` | Only a lossy file (MP3 and so on) was found for that track. Burning it would be lossy, so the tool refuses. |
| `… gaps appended to previous track …` | Use `--appended-gaps`, or the rip's other CUE if it has a "gaps prepended" or "noncompliant" one. |
| `ignoring existing X.wav (…)` | A WAV sits next to the FLAC but doesn't match it. It's left alone and the FLAC is decoded instead. |
| `decoded audio does not match the FLAC's MD5` | The decode wasn't bit-exact. Don't burn; check the FLAC with `flac -t`. |
| `no optical drive found` | The drive isn't connected, or macOS hasn't released it. Run `cdrdao scanbus` yourself. |
| `simulation failed … not burning` | Usually the blank (missing, used, too small) or the drive. Nothing was written. |

## What it never does

- Edit source audio. Only --fix-playlist explicitly saves playlist corrections.
- Write without --burn, a passing simulation and successful media checks on macOS.
- Add 2-second gaps, or otherwise change the CUE's track layout (except `--appended-gaps`, when you ask for it).
- Call the result an ISO. An Audio CD is CD-DA; there's no filesystem on it.

## Playlist and capacity checks

See the [README](../../README.md) for M3U input, codec support and opt-in fixes. Track lengths use complete seconds of decoded audio. The CD capacity check rounds each file up to 588 stereo samples per sector and includes explicit gaps and the 150-sector opening pregap.

Reproduced with the 22-track x master. The penultimate track ended at 349157 sectors. The last line was `END* 79:07:46(356071)`. The old parser missed the asterisk and reported 77:37 with pregap. Counting the final track yields 356221 sectors with pregap, or 79:09.61. The CLI displays whole seconds. The observed 359843-block blank had 3622 blocks to spare.

## Investigating a reload after simulation

The original Dell DVD+/-RW DW316 (firmware A1C2, USB) runs used a blank CD-R at 10x. The current investigation host reports macOS 26.5.2 (25F84), DiscRecording 9.0.3b5, cdrdao 1.2.6 and FFmpeg 9.0.2. Exact software versions at the earlier burns were not recorded.

1. For an intended CD burn, capture `sw_vers`, `drutil version`, `cdrdao version`, `drutil list` and `drutil status`. Record the selected drive, speed and free blocks. The original blank had zero blocks used.
2. Run `node bin/audio-cd.js mix.m3u --burn --keep-workdir`. After a passing simulation the original write setup reported “Disk seems to be written”, attempted a reload, then failed with “Cannot load tray”. The drive subsequently reported no media. There was no write-start message.
3. If prompted, reinsert the same blank, check `drutil status` in a second terminal, then press Enter. The earlier manual recovery showed the same zero used blocks and successfully wrote the prepared master. The new workflow rechecks media and allows one recovery in the same process. A drive that remains ready needs no intervention. A failure after writing starts stops the job.
4. Record results on a second supported drive using the same master and comparable media. Compare the post-simulation state, whether manual reload was needed and the final result.

The installed cdrdao manual describes the purpose of --reload as resetting disk status after simulation. Automatic tray loading failed on this drive. The exact firmware, OS or tool interaction is unresolved. Passing --reload would still require a working tray mechanism. Subsequent writes from the retained master on the same Dell succeeded without a preceding simulation. Fake-drive tests cover both ready and reload-required cases. Physical comparison on another setup and a live run of the new recovery path remain pending.
