const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { execFileSync } = require('child_process');
const path = require('path');
const { dvdauthorXml } = require('./author.js');
const {
  encodePass1Argv, encodePass2Argv, remuxArgv, extractTitleArgv, isoArgv, buildScript,
} = require('./script.js');
const recipe = require('./recipes/donnie-darko.json');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const disc = (id) => recipe.discs.find((d) => d.id === id);
const steps = (run) => recipe.steps.filter((s) => s.run === run);

// Every expected value below is the argv / file that actually ran to produce
// the two burned discs (enc.sh, remux.sh, dvd1.xml, dvd2.xml), as bash expanded it.
const IN = 'concat:src/VTS_01_1.VOB|src/VTS_01_2.VOB|src/VTS_01_3.VOB|src/VTS_01_4.VOB|src/VTS_01_5.VOB|src/VTS_01_6.VOB';
const VID = ['-vf', 'fps=24000/1001,telecine=pattern=23', '-c:v', 'mpeg2video', '-b:v', '4600k', '-maxrate', '8000k',
  '-bufsize', '1835k', '-g', '18', '-bf', '2', '-flags', '+ilme+ildct', '-alternate_scan', '1', '-mbd', 'rd',
  '-trellis', '1', '-cmp', '2', '-subcmp', '2', '-aspect', '16:9', '-pix_fmt', 'yuv420p'];
const PROBE = ['-fflags', '+genpts', '-analyzeduration', '200M', '-probesize', '200M'];

test('disc A XML is byte-identical to the dvd1.xml that was authored', () => {
  assert.equal(dvdauthorXml(disc('A')), fixture('dvd1.xml'));
});

test('disc D2 XML is byte-identical to the dvd2.xml that was authored', () => {
  assert.equal(dvdauthorXml(disc('D2')), fixture('dvd2.xml'));
});

test('encode pass 1 matches enc.sh pass1', () => {
  assert.deepEqual(encodePass1Argv(steps('encode-2pass')[0]),
    ['ffmpeg', '-y', ...PROBE, '-i', IN, '-map', '0:v:0', ...VID, '-pass', '1', '-f', 'null', '-']);
});

test('encode pass 2 matches enc.sh pass2 (all three audio tracks + subs)', () => {
  assert.deepEqual(encodePass2Argv(steps('encode-2pass')[0]), [
    'ffmpeg', '-y', ...PROBE, '-i', IN, '-map', '0:v:0',
    '-map', '0:i:0x80', '-map', '0:i:0x81', '-map', '0:i:0x82', '-map', '0:i:0x20?',
    ...VID, '-pass', '2', '-c:a', 'copy', '-c:s', 'copy', '-f', 'dvd', 'main.mpg',
  ]);
});

test('title extraction and remux match remux.sh', () => {
  assert.deepEqual(extractTitleArgv(steps('extract-title')[0]), ['dvdbackup', '-i', '$SRC', '-o', 't', '-t', '2', '-n', 'T2']);
  assert.deepEqual(remuxArgv(steps('remux')[0]), [
    'ffmpeg', '-y', '-hide_banner', '-loglevel', 'warning', ...PROBE,
    '-i', 'concat:t/T2/VIDEO_TS/VTS_02_1.VOB|t/T2/VIDEO_TS/VTS_02_2.VOB',
    '-map', '0:v:0', '-map', '0:a', '-c', 'copy', '-f', 'dvd', 't2.mpg',
  ]);
});

test('ISO commands match what built the burned images', () => {
  assert.deepEqual(isoArgv(disc('D2')),
    ['hdiutil', 'makehybrid', '-udf', '-udf-volume-name', 'DONNIE_DARKO_D2', '-o', 'dd2.iso', 'dvd2/']);
  // Disc A's folder was renamed dvd1 -> dvd1-movieonly by hand before this ran; same contents.
  assert.deepEqual(isoArgv(disc('A')),
    ['hdiutil', 'makehybrid', '-udf', '-udf-volume-name', 'DONNIE_DARKO_A', '-o', 'dd1-movieonly.iso', 'dvd1/']);
});

test('generated script is valid bash and verifies every output', () => {
  const script = buildScript(recipe);
  assert.match(script, /^set -euo pipefail$/m);
  assert.match(script, /^check_field_order main\.mpg tt$/m);
  assert.match(script, /^check_duration main\.mpg 6788600 10000$/m);
  assert.match(script, /^check_fits dd2\.iso 4700372992$/m);
  assert.match(script, /^\[ -f dvd1\/VIDEO_TS\/VIDEO_TS\.IFO \]/m);
  assert.ok(!/^hdiutil burn/m.test(script), 'the script never burns on its own');
  execFileSync('bash', ['-n'], { input: script }); // throws on a syntax error
});

test('a vob that continues a chapter gets no mark at its own start', () => {
  const xml = dvdauthorXml({
    dir: 'out',
    titlesets: [{
      video: { format: 'ntsc', aspect: '4:3' },
      pgcs: [{
        vobs: [
          { file: 'a.mpg', chapterDurationsMs: [60000, 2767] },
          { file: 'b.mpg', chapterDurationsMs: [57233, 30000], continuesChapter: true },
        ],
      }],
    }],
  });
  assert.match(xml, /<vob file="a\.mpg" chapters="0,1:00\.000"\/>/);
  assert.match(xml, /<vob file="b\.mpg" chapters="0:57\.233"\/>/);
});

test('extractTitleArgv supports start/end chapters and custom name', () => {
  assert.deepEqual(
    extractTitleArgv({ run: 'extract-title', title: 1, start: 1, end: 11, name: 'D1' }),
    ['dvdbackup', '-i', '$SRC', '-o', 't', '-t', '1', '-s', '1', '-e', '11', '-n', 'D1']
  );
});

test('remuxArgv supports selective stream maps', () => {
  assert.deepEqual(
    remuxArgv({ run: 'remux', out: 'part1.mpg', inputs: ['t/D1/VIDEO_TS/VTS_01_1.VOB'], maps: ['0:i:0x82', '0:i:0x20?'] }),
    ['ffmpeg', '-y', '-hide_banner', '-loglevel', 'warning', ...PROBE, '-i', 'concat:t/D1/VIDEO_TS/VTS_01_1.VOB', '-map', '0:v:0', '-map', '0:i:0x82', '-map', '0:i:0x20?', '-c', 'copy', '-f', 'dvd', 'part1.mpg']
  );
});

test('both encoding passes apply the same custom filter', () => {
  const step = { ...steps('encode-2pass')[0], filter: 'fps=24000/1001,setpts=N/(24000/1001)/TB,telecine=pattern=23' };
  for (const args of [encodePass1Argv(step), encodePass2Argv(step)]) {
    assert.equal(args[args.indexOf('-vf') + 1], step.filter);
  }
});

test('a home-relative source expands only the home prefix', () => {
  const script = buildScript({ ...recipe, source: '~/Downloads/Film $1' });
  assert.ok(script.includes(`SRC="$HOME"/'Downloads/Film $1'`));
});

test('Matrix Reloaded keeps 36 chapters across the layer break and exits without a menu', () => {
  const matrix = require('./recipes/matrix-reloaded-disc-1.json');
  const script = buildScript(matrix);
  execFileSync('bash', ['-n'], { input: script });
  const chapters = [...script.matchAll(/chapters="([^"]+)"/g)].map(m => m[1].split(','));
  assert.deepEqual(chapters.map(c => c.length), [21, 15]);
  assert.equal(chapters[1][0], '2:12.533');
  assert.match(script, /<post>exit;<\/post>/);
  assert.match(script, /^check_fits mr1\.iso /m);
});

test('Back to the Future splits all 20 chapters across two checked images', () => {
  const future = require('./recipes/back-to-the-future.json');
  const script = buildScript(future);
  execFileSync('bash', ['-n'], { input: script });
  assert.match(script, /^SRC="\$HOME"\/Downloads\//m);
  assert.match(script, /-t 1 -s 1 -e 11 -n D1/);
  assert.match(script, /-t 1 -s 12 -e 20 -n D2/);
  assert.deepEqual([...script.matchAll(/chapters="([^"]+)"/g)].map(m => m[1].split(',').length), [11, 9]);
  assert.match(script, /^check_fits bttf1\.iso /m);
  assert.match(script, /^check_fits bttf2\.iso /m);
});
