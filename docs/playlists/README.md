# Portable M3U playlists

The [Stellar Playlists collection](https://korin.pink/wiki/stellar/playlists/) hosts the tracklists and M3U downloads. The M3Us are plain-text templates with track names, timings and relative paths. They contain no audio or links to recordings. Supply your own audio files.

| Mix | Tracks | Listed time | First file |
| --- | ---: | ---: | --- |
| [ALICIA](https://korin.pink/wiki/stellar/playlists/alicia/) | 18 | 75:03 | `tracks/01.mp3` |
| [x](https://korin.pink/wiki/stellar/playlists/x/) | 22 | 78:57 | `tracks/01.flac` |

## Match the tracks

Save each download in its own folder. For example, the first two entries of `x.m3u` look for these files relative to the playlist.

```text
x/
├── x.m3u
└── tracks/
    ├── 01.flac
    └── 02.flac
```

Use the filename column on the wiki or change the path lines to match your files. Keep the actual file extensions. The playlist reader accepts FLAC, PCM WAV, MP3 and AAC. ALICIA uses several formats. Track 6 expects FLAC. If you have that track in Apple Lossless (ALAC), convert a copy with FFmpeg from the folder containing `alicia.m3u`.

```sh
ffmpeg -n -i "track-six.m4a" -map 0:a:0 -c:a flac "tracks/06.flac"
```

## Check the disc

After [installing the audio CD tools](../../README.md#setup), run the following from the mr-img project root. Substitute your playlist location.

```sh
node bin/audio-cd.js "$HOME/Music/x/x.m3u" --check
```

Review the order, any missing files, suggested duration corrections and remaining space. The listed times sum whole seconds. The CD layout uses decoded audio, sector padding and a two-second lead-in gap. Use the reported fit to decide whether to [burn a disc](../../README.md#make-an-audio-cd) or [make copies](../../README.md#make-multiple-copies-on-macos).

## Share your own mix

Start with a UTF-8 text file ending in `.m3u`. For each track, put its duration in seconds and display name on a line beginning with `#EXTINF`, followed by the path on the next line.

```text
#EXTM3U
#EXTINF:210,Artist - Opening Track
tracks/01.flac
#EXTINF:186,Artist - Second Track
tracks/02.wav
```

Work on a copy. Replace absolute paths and file URLs with relative paths, then review the labels and comments for private details. Run `--check` against the new layout. Add `--fix-playlist` to save suggested duration corrections. That option does not sanitize paths. For the Stellar wiki, share only the reviewed tracklist and an M3U with numbered relative paths. Keep recordings, private Stellar links and personal library paths out of the public files.
