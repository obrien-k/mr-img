const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { count } = require('../batch');
const { tmpdir, stubBin, runCli, missingTools, makeFlac, XLD } = require('./helpers');

const options = { skip: process.platform !== 'darwin' || missingTools().length > 0, timeout: 30000 };

function fixture(tracks = 1) {
  const work = tmpdir();
  const list = path.join(tmpdir(), 'mix.m3u');
  const short = list + '.flac';
  if (tracks > 1) makeFlac(short, 4);
  fs.writeFileSync(list, Array.from({ length: tracks }, (_, i) => i % 2 ? short : XLD).join('\n'));
  const log = list + '.log';
  const bin = stubBin();
  function run(args, env, onSpawn) {
    return runCli([...args, '--burn'], {
      path: bin + ':' + process.env.PATH, onSpawn,
      env: { STUB_LOG: log, STUB_DRIVES: 'IOService:/PCI@1,2/Drive : Dell, Writer, 1', ...env },
    });
  }
  return {
    work, list,
    start: (env, onSpawn) => run([list, '--workdir', work, '--copies', '3'], env, onSpawn),
    resume: (...args) => run([work, '--resume', ...args]),
    job: () => JSON.parse(fs.readFileSync(path.join(work, 'burn-job.json'))),
    calls: name => fs.readFileSync(log, 'utf8').split('\n').filter(l => l.startsWith('cdrdao ' + name)),
  };
}

test('copy counts require explicit authorization and positive integers', () => {
  assert.equal(count({}), 1);
  assert.throws(() => count({ copies: '2' }));
  for (const copies of ['0', '-1', '1.5', '', '1e2', '9007199254740992'])
    assert.throws(() => count({ burn: true, copies }));
});

test('22 tracks, three copies, one simulation and an additional retained copy', options, async () => {
  const f = fixture(22);
  const result = await f.start({}, (child, output) => child.stdout.on('data', () => {
    if (output().includes('insert the next blank')) fs.writeFileSync(f.list, 'missing.flac');
  }));
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /22 tracks/);
  assert.equal(f.calls('show-toc').length, 1);
  const audio = name => fs.statSync(path.join(f.work, name)).size;
  assert.ok(audio('01.wav') > audio('02.wav'));
  assert.equal(audio('02.wav'), audio('22.wav'));
  assert.equal(f.calls('write').length, 3);
  assert.equal(new Set(f.calls('write')).size, 1);
  assert.equal(f.calls('simulate').length, 1);
  assert.equal(f.calls('scanbus').length, 6);
  assert.equal(result.out.match(/insert the next blank/g).length, 2);
  assert.equal(result.out.match(/written, no read-back/g).length, 3);
  fs.unlinkSync(f.list);
  assert.equal((await f.resume()).code, 1);
  const extra = await f.resume('--copies', '1');
  assert.equal(extra.code, 0, extra.out);
  assert.equal(f.calls('write').length, 4);
  fs.appendFileSync(path.join(f.work, '22.wav'), 'changed');
  assert.match((await f.resume('--copies', '1')).out, /Restore the original master/);
  assert.equal(f.calls('write').length, 4);
});

test('failed copy two resumes without rebuilding or losing copy one', options, async () => {
  const f = fixture();
  assert.equal((await f.start({ FAIL_SECOND: '1' })).code, 1);
  assert.equal(f.job().done, 1);
  assert.equal(f.job().attempts[1].status, 'failed');
  fs.writeFileSync(f.list, 'missing.flac');
  const resumed = await f.resume();
  assert.equal(resumed.code, 0, resumed.out);
  assert.deepEqual(f.job().attempts.map(a => a.copy), [1, 2, 2, 3]);
  assert.equal(f.job().done, 3);
});

test('interruption between copies preserves the job and changed speed repeats simulation', options, async () => {
  const f = fixture();
  const stopped = await f.start({ USED_AFTER_FIRST: '1' }, (child, output) => child.stdout.on('data', () => {
    if (output().includes('Blank status unconfirmed')) child.kill('SIGINT');
  }));
  assert.equal(stopped.code, 130, stopped.out);
  assert.equal(f.calls('write').length, 1);
  assert.equal(f.job().done, 1);
  assert.equal((await f.resume()).code, 0);
  assert.equal(f.calls('write').length, 3);
  const g = fixture();
  assert.equal((await g.start({ CHANGE_SPEED: '1' })).code, 0);
  assert.equal(g.calls('simulate').length, 2);
  assert.match(g.calls('simulate')[1], /--speed 10/);
});

test('disconnection stops the batch and a missing master blocks recovery', options, async () => {
  const f = fixture();
  const stopped = await f.start({ DISCONNECT: '1' });
  assert.equal(stopped.code, 1, stopped.out);
  assert.match(stopped.out, /Reconnect the writer/);
  fs.unlinkSync(path.join(f.work, 'disc.toc'));
  assert.match((await f.resume()).out, /Restore the original master/);
  assert.equal(f.calls('write').length, 1);
  assert.equal(f.job().done, 1);
});

test('reload with a new speed repeats simulation for the same copy', options, async () => {
  const f = fixture();
  const result = await f.start({ CHANGE_SPEED: '1', RELOAD_ONCE: f.list + '.reload' },
    child => child.stdin.end('\n'));
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /Reinsert the blank CD-R/);
  assert.equal(result.out.match(/insert the next blank/g).length, 2);
  assert.equal(f.calls('simulate').length, 2);
  assert.equal(f.calls('write').length, 4); // First setup failed before recording.
  assert.deepEqual(f.job().attempts.map(a => a.speed), ['10', '10', '10']);
});
