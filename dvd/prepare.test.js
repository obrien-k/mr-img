const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('../audio-cd/test/helpers');

test('DVD preparation validates the title, then writes only on request to a suitable blank', () => {
  const bin = tmpdir();
  const log = path.join(bin, 'calls');
  const stub = (name, body) => fs.writeFileSync(path.join(bin, name),
    '#!/bin/sh\necho "' + name + ' $*" >> "$LOG"\n' + body, { mode: 0o755 });
  stub('ffprobe', `case "$*" in
    *show_streams*) echo '{"format":{"duration":"60"},"streams":[{"codec_type":"video","index":0},{"codec_type":"audio","index":1},{"codec_type":"audio","index":2}]}' ;;
    *) echo 60 ;;
  esac`);
  stub('ffmpeg', 'exit 0');
  stub('dvdauthor', '/bin/mkdir -p disc/VIDEO_TS && echo table > disc/VIDEO_TS/VIDEO_TS.IFO');
  stub('hdiutil', `case "$1 $2" in
    'makehybrid -udf') echo image > disc.iso ;;
    'burn -list') echo 'Dell DVD+/-RW DW316 via USB (Unsupported)
    IOService:/PCI@1,2/Dell DVD/IODVDServices' ;;
    'burn -device')
      if [ "$FAIL_VERIFY" = yes ]; then
        if [ -e "$LOG.first" ]; then echo "Verification failed"; exit 1; fi
        echo done > "$LOG.first"
      fi
      exit 0 ;;
    *) exit 99 ;;
  esac`);
  stub('HandBrakeCLI', 'echo "+ duration: $DURATION\n+ size: 720x480\n+ audio tracks:\n  + 1, AC3"');
  stub('drutil', `echo "Type: DVD+R
Write Speeds: 4x, 8x
Space Free: blocks: 2295104 /
Space Used: blocks: 0 /
Writability: $STATE"`);
  function prepare(flags, state = 'blank', duration = '00:01:00', resume, failVerify = 'no') {
    fs.writeFileSync(log, '');
    // Only the stub directory is on PATH. No hardware tool can be reached.
    const work = resume || path.join(tmpdir(), 'new');
    const input = resume ? [work, '--resume'] : ['test.mp4', work, '--audio', '2'];
    const r = spawnSync(process.execPath, [path.resolve(__dirname, '../bin/dvd.js'), 'prepare', ...input, ...flags], {
      env: { PATH: bin, FAIL_VERIFY: failVerify, LOG: log, STATE: state, DURATION: duration }, encoding: 'utf8',
    });
    return { ...r, work, calls: fs.readFileSync(log, 'utf8') };
  }
  const check = prepare([]);
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.calls, /-map 0:0 -map 0:2/);
  assert.doesNotMatch(check.calls, /hdiutil burn|drutil/);
  for (const failed of [prepare(['--burn'], 'used'), prepare(['--burn'], 'blank','00:00:10')]) {
    assert.equal(failed.status, 1);
    assert.doesNotMatch(failed.calls, /burn -device/);
  }
  if (process.platform !== 'darwin') return;
  const three = prepare(['--burn', '--copies', '3']);
  assert.equal(three.status, 0, three.stderr);
  assert.equal(three.calls.match(/makehybrid/g).length, 1);
  assert.equal(three.calls.match(/drutil /g).length, 3);
  const writes = three.calls.match(/^hdiutil burn -device .* -verifyburn -eject .*disc.iso$/gm);
  assert.equal(writes.length, 3);
  assert.equal(new Set(writes).size, 1);
  assert.equal(three.stdout.match(/of 3 written and verified/g).length, 3);
  assert.equal(three.stdout.match(/insert the next blank/g).length, 2);
  const failed = prepare(['--burn', '--copies', '3'], 'blank', '00:01:00', null, 'yes');
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Completed 1 of 3/);
  assert.doesNotMatch(failed.stdout, /Copy 2 of 3 written and verified/);
  const retry = () => prepare(['--burn'], 'blank', undefined, failed.work);
  const resumed = retry();
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.doesNotMatch(resumed.calls, /makehybrid|ffmpeg/);
  assert.equal(resumed.calls.match(/burn -device/g).length, 2);
  fs.appendFileSync(path.join(failed.work, 'disc.iso'), 'tampered');
  const changed = retry();
  assert.match(changed.stderr, /Restore the original master/);
  assert.doesNotMatch(changed.calls, /burn -device/);
  const burn = prepare(['--burn']);
  assert.equal(burn.status, 0, burn.stderr);
  assert.match(burn.calls, /burn -device IOService:.*IODVDServices -speed 4 -verifyburn -eject/);
});
