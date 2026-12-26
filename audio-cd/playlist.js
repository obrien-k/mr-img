const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { run } = require('./run');
const { CD_RATE } = require('./msf');
const { parseCue } = require('./cue');

function resolveEntry(dir, raw) {
  const url = /^file:/i.test(raw);
  if (!url && /^[a-z]+:/i.test(raw)) throw Error('Use a local file or file URL');
  const candidates = new Set();
  for (const ref of new Set([raw, raw.replace(/\\([ -])/g, '$1')])) {
    if (!url) {
      const literal = path.resolve(dir, ref);
      if (fs.existsSync(literal) && fs.statSync(literal).isFile()) candidates.add(literal);
    }
    const file = url ? fileURLToPath(ref.replaceAll('\\', '%5C'))
      : path.resolve(dir, decodeURIComponent(ref.replace(/%(?![a-f0-9]{2})/gi, '%25')));
    try {
      if (fs.statSync(file).isFile()) {
        fs.accessSync(file, fs.constants.R_OK);
        candidates.add(file);
      }
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  if (!candidates.size) throw Error('File missing. Check the path and mounted volumes: ' + raw);
  if (candidates.size > 1) throw Error('Ambiguous path. Select one file in the playlist: ' + [...candidates].map(f => pathToFileURL(f).href).join(' or '));
  return [...candidates][0];
}

async function playlist(file) {
  const original = fs.readFileSync(file, 'utf8');
  const lines = original.split(/(\r\n|\n|\r)/);
  const entries = [];
  let meta;
  for (let i = 0; i < lines.length; i += 2) {
    const raw = lines[i].trim();
    if (/^#EXTINF:/i.test(raw)) meta = i;
    if (!raw || raw.startsWith('#')) continue;
    const number = entries.length + 1;
    const match = meta == null ? null : lines[meta].match(/#EXTINF:([-+]?\d+(?:\.\d+)?),(.*)/i);
    const label = 'Track ' + number + ' ' + (match?.[2] || raw);
    try {
      const from = resolveEntry(path.dirname(file), raw);
      const probe = await run('ffprobe', ['-v','error','-protocol_whitelist','file','-select_streams','a:0',
        '-show_streams','-of','json', from], { echo: false });
      if (probe.code) throw Error(probe.out);
      const s = JSON.parse(probe.out).streams[0];
      if (!s || !/^(flac|mp3|aac|pcm_\w+)$/.test(s.codec_name)) throw Error('Choose FLAC, PCM WAV, MP3 or AAC');
      console.log(label, s.codec_name, s.sample_rate + ' Hz', s.channels + ' ch',
        s.bits_per_raw_sample || s.bits_per_sample || '', /^(mp3|aac)$/.test(s.codec_name) ? 'lossy source' : 'bits',
        '-> 44100 Hz stereo 16-bit PCM');
      if (/^file:/i.test(raw) && raw.includes('\\')) {
        lines[i] = lines[i].replace(raw, () => pathToFileURL(from).href);
        console.log(label, 'suggested URL', lines[i]);
      }
      entries.push({ from, label, meta, duration: match?.[1] });
    } catch (e) { throw Error(label + ': ' + e.message + ' (check file permissions and format)'); }
    meta = undefined;
  }
  if (!entries.length || entries.length > 99) throw Error('Choose 1 to 99 playlist tracks');
  const cue = parseCue(entries.map((_, i) => {
    const n = String(i + 1).padStart(2, '0');
    return 'FILE "' + n + '.wav" WAVE\n  TRACK ' + n + ' AUDIO\n    INDEX 01 00:00:00';
  }).join('\n'));
  function review(plans, save) {
    entries.forEach(({ label, duration, meta }, i) => {
      const seconds = Math.floor(plans[i].samples / CD_RATE);
      if (duration == null || Number(duration) === seconds) return;
      console.log(label, 'duration', duration, '->', seconds, 'seconds');
      lines[meta] = lines[meta].replace(/(#EXTINF:)[^,]+/i, (_, prefix) => prefix + seconds);
    });
    if (lines.join('') === original) return;
    if (!save) return console.log('Use --fix-playlist to save corrections.');
    if (fs.readFileSync(file, 'utf8') !== original) throw Error('Playlist changed during preparation. Run again.');
    const temp = fs.mkdtempSync(path.join(path.dirname(file), '.playlist-'));
    try {
      const next = path.join(temp, 'fixed');
      fs.writeFileSync(next, lines.join(''), { mode: fs.statSync(file).mode });
      fs.renameSync(next, file);
      console.log('Saved', file);
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  }
  return { cue, entries, review };
}

module.exports = { playlist };
