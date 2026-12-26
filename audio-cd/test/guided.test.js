const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { tmpdir, stubBin, runCli, missingTools, album, makeFlac } = require('./helpers');
const { parseShowToc } = require('../toc');
const { media } = require('../drive');
const { readWavInfo, cdDaProblems } = require('../audio');
const skip = missingTools().length > 0;

test('the padded final track counts toward actual blank capacity', () => {
  const toc = parseShowToc('TRACK 21 Mode AUDIO:\n END 77:35:32(349157)\nTRACK 22 Mode AUDIO:\n END* 79:07:46(356071)');
  assert.equal(toc.endSectors, 356071);
  const blank = 'Type: CD-R\nSpace Free: blocks: 356221 /\nSpace Used: blocks: 0 /\nWritability: blank\nWrite Speeds: 24x, 10x';
  assert.equal(media(blank, 'CD', toc.endSectors + 150), '10');
  assert.throws(() => media(blank, 'CD', 356222), /larger/);
  for (const wrong of ['', blank.replace('CD-R','DVD-R'), blank.replace('blank','used'), blank.replace('0 /','9 /')])
    assert.throws(() => media(wrong, 'CD', 1));
});

test('playlist review and opt-in repair preserve comments, order and source audio', { skip }, async () => {
  const dir = tmpdir();
  const audio = path.join(dir, 'A - B.flac');
  makeFlac(audio, 338.36);
  const url = pathToFileURL(audio).href;
  const list = path.join(dir, 'fixture.m3u');
  const original = '#EXTM3U\r\n#EXTINF:174,Sedsumting\r\n# comment\r\n' + url.replace('%20-%20','\\ \\-\\ ') + '\r\n';
  fs.writeFileSync(list, original);
  const before = fs.statSync(audio).mtimeMs;
  const review = await runCli([list, '--check']);
  assert.equal(review.code, 0, review.out);
  assert.match(review.out, /Track 1 Sedsumting duration 174 -> 338/);
  assert.equal(fs.readFileSync(list,'utf8'), original);
  const save = await runCli([list, '--check', '--fix-playlist']);
  assert.equal(save.code, 0, save.out);
  assert.equal(fs.readFileSync(list,'utf8'), '#EXTM3U\r\n#EXTINF:338,Sedsumting\r\n# comment\r\n' + url + '\r\n');
  assert.equal((await runCli([list, '--check'])).code, 0);
  assert.equal(fs.statSync(audio).mtimeMs, before);
});

test('mixed playlist decodes relative and absolute paths in order', { skip }, async () => {
  const dir = tmpdir();
  const names = ['1 ü.flac','2.wav','3.mp3','4.m4a'];
  names.forEach((name,i) => execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=sample_rate=48000','-t',String(i+4),
    ...(i === 0 ? ['-sample_fmt','s32'] : []),path.join(dir,name)]));
  const list = path.join(dir,'mixed.m3u');
  fs.writeFileSync(list, names.map((n,i) => i === 1 ? pathToFileURL(path.join(dir,n)).href : encodeURIComponent(n)).join('\n'));
  const work = tmpdir();
  const r = await runCli([list,'--check','--workdir',work,'--keep-workdir']);
  assert.equal(r.code,0,r.out);
  assert.equal(r.out.match(/lossy source/g).length,2);
  names.forEach((_,i) => {
    const w = readWavInfo(path.join(work,'0'+(i+1)+'.wav'));
    assert.deepEqual(cdDaProblems(w),[]);
    assert.ok(Math.abs(w.samples/44100 - i - 4) < 0.1);
  });
});

test('reload once after a setup failure, never after writing starts', { skip: skip || process.platform !== 'darwin', timeout: 15000 }, async () => {
  const device = 'IOService:/PCI0@0/PEG2@1,2/Dell DVD+/-RW Drive DW316/IODVDServices';
  for (const prefix of ['', 'Writing track 01']) {
    const log = path.join(tmpdir(),'log');
    const r = await runCli([album(['a']), '--burn'], {
      path: stubBin() + ':' + process.env.PATH,
      env: { STUB_DRIVES: device + ' : Dell, DVD+/-RW DW316, A1C2', STUB_LOG: log, RELOAD_ONCE: log+'.reload', WRITE_PREFIX: prefix },
      onSpawn: child => child.stdin.end('\n'),
    });
    assert.equal(r.code, prefix ? 1 : 0, r.out);
    const calls = fs.readFileSync(log,'utf8');
    assert.equal(calls.match(/cdrdao simulate/g).length,1);
    assert.equal(calls.match(/cdrdao write/g).length,prefix ? 1 : 2);
    assert.ok(calls.includes('write --device ' + device + ' --speed 4 --eject'));
  }
});

test('two matching local paths require an explicit selection before saving or simulating', { skip }, async () => {
  const dir = tmpdir();
  const list = path.join(dir, 'ambiguous.m3u');
  const raw = '#EXTINF:174,Ambiguous\na%20b.flac\n';
  fs.writeFileSync(list, raw);
  for (const name of ['a b.flac', 'a%20b.flac']) makeFlac(path.join(dir, name));
  const log = path.join(tmpdir(), 'calls');
  const result = await runCli([list, '--fix-playlist', '--burn'], {
    path: stubBin() + ':' + process.env.PATH, env: { STUB_LOG: log },
  });
  assert.equal(result.code, 1);
  assert.match(result.out, /Ambiguous path/);
  assert.equal(fs.existsSync(log), false);
  assert.equal(fs.readFileSync(list, 'utf8'), raw);
});

test('automatically select the only drive with compatible media', { skip: skip || process.platform !== 'darwin' }, async () => {
  const log = path.join(tmpdir(), 'calls');
  const r = await runCli([album(['a']), '--burn'], {
    path: stubBin() + ':' + process.env.PATH,
    env: { STUB_LOG: log, STUB_DRIVES: 'A : Vendor, Reader, 1\nB : Dell, Writer, 2' },
  });
  assert.equal(r.code, 0, r.out);
  const calls = fs.readFileSync(log, 'utf8');
  assert.match(calls, /write --device B --speed 4/);
  assert.doesNotMatch(calls, /--device A/);
});
