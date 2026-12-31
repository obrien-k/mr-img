# mr-img

Use mr-img to fit a photo within a box, prepare an audio CD, author a movie DVD, or check a CD rip. Run commands from the project root. Replace example paths with your own. Quote paths containing spaces.

## Setup

Use Node 18.3 or newer and npm. The guided optical drive workflow targets macOS. The development setup used Node 22, FFmpeg 9, cdrdao 1.2.6 and HandBrakeCLI 1.11.2. Install only the tools needed for your task.

```sh
git clone https://github.com/obrien-k/mr-img.git
cd mr-img
npm ci
```

| Task | Tools | macOS setup |
|---|---|---|
| Local photo or rip | FFmpeg | `brew install ffmpeg` |
| Audio CD | FFmpeg, ffprobe, cdrdao, cue2toc | `brew install ffmpeg cdrdao` |
| Movie DVD | FFmpeg, ffprobe, dvdauthor, HandBrakeCLI, macOS hdiutil | `brew install ffmpeg dvdauthor handbrake` |
| Rover demo | Node dependencies and access to NASA | `npm start` |

Check your selected tools with `command -v`, for example `command -v ffmpeg ffprobe cdrdao cue2toc`. Missing names indicate a missing executable or PATH entry. Physical writes require a compatible local recorder and blank media. Use the host terminal. The Docker final stage serves static files with nginx and does not run the Node API or optical drive tools.

## Resize a JPEG or PNG

```sh
node bin/resize.js "photo.jpg" 800 800 "small.jpg"
```

The two numbers are maximum width and height in pixels. A 1600×1200 input becomes 800×600. The command fits the original proportions without cropping or enlarging and prints the saved path and dimensions. Choose a new output filename in an existing folder. The original stays intact.

## Make an audio CD

Try [ALICIA or x from Stellar Playlists](https://korin.pink/wiki/stellar/playlists/). The [portable playlist guide](docs/playlists/README.md) explains how to match the downloads to your audio files and share your own mix.

Start with a local UTF-8 M3U/M3U8 playlist or a CUE sheet with FLAC or CD-ready WAV files. These examples check the layout without accessing a drive.

```sh
node bin/audio-cd.js "mix.m3u" --check
node bin/audio-cd.js "Album/Album.cue" --check
```

Review the track list, conversion notices, proposed corrections, duration and capacity. Playlist tracks may be local paths, relative paths or file URLs. MP3 and AAC retain their original quality limitations. mr-img prepares 44.1 kHz stereo 16-bit PCM automatically. The stricter CUE workflow remains lossless-source only.

- Save proposed M3U corrections explicitly with `node bin/audio-cd.js "mix.m3u" --check --fix-playlist`. Otherwise the playlist stays untouched.
- To keep a prepared master, add `--workdir ../prepared-cd --keep-workdir` with a new folder outside the source directory. Look for disc.cue, disc.toc and WAVs. Reused CUE WAVs can be links to their originals. By default the temporary directory is removed on exit.
- To simulate only, insert a blank CD-R and omit both `--check` and `--burn`.

When ready to write one disc, choose the command for your input. A burn includes preparation and simulation.

```sh
node bin/audio-cd.js "mix.m3u" --burn
node bin/audio-cd.js "Album/Album.cue" --burn
```

The macOS workflow checks the actual blank and selects a supported speed. Pick a numbered drive if prompted. If the drive needs a reset after simulation, reinsert the blank and press Enter in the same terminal. A successful CD write does not include independent read-back. See the [audio CD guide](docs/runbooks/audio-cd.md).

## Make a movie DVD on macOS

Choose a local movie with video, audio and a known duration, such as an MP4. The selected file becomes the single autoplay title. The first video and audio streams are selected by default. The command lists streams and budgets space for a single-layer DVD. Allow room for the MPEG, authored folder and ISO, up to about 15 GB for a full disc.

```sh
node bin/dvd.js prepare "movie.mp4" "dvd-preview"
```

Inspect `dvd-preview/disc.iso` in a DVD player app. The workflow creates an NTSC 16:9 DVD with stereo AC3, checks duration and image size, and scans the authored title for video and sound. To choose another stream, add `--audio 2` or `--video 2` using the listed numbers. Always choose a new output folder.

To prepare, write and verify in one run, insert a blank DVD-R or DVD+R and run

```sh
node bin/dvd.js prepare "movie.mp4" "dvd-final" --burn
```

The command invokes macOS burn verification and requests ejection. Keep the ISO if the drive fails. For multi-title layouts, subtitles, mounted DVD sources or splitting a DVD-9, see the [advanced recipe workflow](docs/runbooks/dvd9-to-two-dvd5.md). The existing `node bin/dvd.js script dvd/recipes/donnie-darko.json` prints a script specific to that recipe.

## Make multiple copies on macOS

Insert the first blank and choose one command. Each prepares one master and authorizes three successful copies. Choose a new CD job folder outside the playlist folder. Without an explicit folder, the CD job uses temporary storage.

```sh
node bin/audio-cd.js "music/mix.m3u" --workdir "mix-job" --burn --copies 3
node bin/dvd.js prepare "movie.mp4" "movie-job" --burn --copies 3
```

When prompted for the next copy, remove the finished disc if necessary and insert a new blank. Writing continues automatically once the drive and blank pass the checks. A CD reload prompt means reinsert the **same blank** and press Enter. The CD simulation carries over while the master, drive, speed and media profile stay the same. Each DVD gets its own verification.

Press Ctrl-C between discs to pause. After a failure or disconnection, check the drive and replace any partially written disc. Resume the remaining count with the corresponding command below. If interrupted during writing, inspect the last disc first. An unknown result does not count as a success.

```sh
node bin/audio-cd.js "mix-job" --resume --burn
node bin/dvd.js prepare "movie-job" --resume --burn
```

After completion, add `--copies 2` to the resume command for two more copies. Keep the entire job folder, including `burn-job.json`, which records each attempt. For a single CD you may want to duplicate later, specify `--copies 1` to retain it. Resuming checks the saved master and starts a fresh CD simulation. Editing the original playlist leaves the job unchanged. Restore missing or changed master files from backup or start a new job.

## Check a CD rip

```sh
node bin/rip-verify.js "Album" --out "album-manifest.json"
```

Use one FLAC per track and a ripper log. Keep the manifest outside the rip. Exit codes are 0 for pass, 1 for failure, 2 for usage errors and 3 for incomplete evidence. See [rip verification](docs/runbooks/rip-verify.md).

## Run the rover demo

Run `npm start`, visit [localhost:8080](http://localhost:8080), and check [API health](http://localhost:8080/api/health) for `API Running`. The demo fetches rover photos from NASA and serves the largest from `server/tmp`. It depends on upstream service availability and defaults to DEMO_KEY. Set NASA_API_KEY if needed. Local resizing works independently.

## Troubleshooting

| Symptom | Next step |
|---|---|
| Missing file or access denied | Check the reported track, mount external storage and grant the terminal access to the specific folder in macOS Privacy & Security. Reopen the terminal if needed. |
| Ambiguous path or unsupported input | Choose the intended local file in the playlist. Check its actual codec and the supported inputs above. |
| No drive or device busy | Connect the writer, close other disc apps and check `drutil list` and `drutil status`. Disconnect duplicate models if macOS cannot distinguish them. |
| Wrong, used or small blank | Insert a compatible unused disc. Shorten the playlist if necessary. The drive's free blocks determine the final fit. |
| Failed simulation or reload | A failed simulation blocks writing. For a reload prompt follow the terminal instructions. Do not retry on a partially written CD-R. |
| Write or verification failed | Inspect the reported stage and media. A successful simulation only tests the write path. A verified DVD requires a successful verification step. |

## Development

Run `npm test` for the Node test suite. Install the media tools above for full coverage. Automated tests use fixtures and fake writers. Physical acceptance is separate. The CLI entry points live in `bin/`, with CD preparation in `audio-cd/`, DVD authoring in `dvd/`, rip evidence in `rip/` and the web demo in `server/` and `public/`. See [ADR 0001](docs/adr/0001-mr-img-checks-media-for-sibling-projects.md). Track physical CD and DVD testing in [#4](https://github.com/obrien-k/mr-img/issues/4).
