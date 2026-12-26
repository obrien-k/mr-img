// One prepared local master per job. Only an explicit --burn starts or resumes it.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { chooseDrive, writeCD } = require('./drive');
const { run } = require('./run');
const { tocAudioFiles } = require('./toc');

function count(opts) {
  if (opts.copies === undefined) return 1;
  if (!opts.burn || !/^[1-9]\d*$/.test(opts.copies) || !Number.isSafeInteger(Number(opts.copies)))
    throw Error('Use --copies with --burn and a positive whole number.');
  return Number(opts.copies);
}

async function fingerprint(dir, job) {
  const hash = createHash('sha256');
  hash.update(JSON.stringify([job.kind, job.blocks, job.contents]));
  const files = job.kind === 'DVD' ? ['disc.iso'] : ['disc.toc',
    ...tocAudioFiles(fs.readFileSync(path.join(dir, 'disc.toc'), 'utf8'))];
  for (const name of new Set(files)) {
    if (name !== path.basename(name)) throw Error('Unexpected master path');
    const file = path.join(dir, name);
    const stat = fs.lstatSync(file);
    if (!stat.isFile()) throw Error('Expected a regular master file: ' + name);
    hash.update(JSON.stringify([name, stat.size]));
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  }
  return hash.digest('hex');
}

async function writeDVD(dir, drive) {
  const result = await run('hdiutil', ['burn', '-device', drive.device, '-speed', drive.speed,
    '-verifyburn', '-eject', path.join(dir, 'disc.iso')], { cwd: dir, stream: true });
  if (result.code) throw Error('DVD write or verification failed. Inspect this disc before retrying.');
  console.log('DVD written and verified.');
}

async function batch(dir, kind, opts, master) {
  const total = count(opts);
  if (process.platform !== 'darwin' && (total > 1 || opts.resume))
    throw Error('Batch writing and resume require macOS drive and media checks.');
  const file = path.join(dir, 'burn-job.json');
  if (!master && !fs.existsSync(file)) throw Error('Missing burn-job.json. Select a retained burn folder or prepare a new job.');
  const job = master ? { kind, ...master, total, done: 0, run: 1, attempts: [] } : JSON.parse(fs.readFileSync(file, 'utf8'));
  if (job.kind !== kind || !Number.isSafeInteger(job.total) || job.total < 1 ||
      !Number.isSafeInteger(job.done) || job.done < 0 || job.done > job.total ||
      !Number.isSafeInteger(job.blocks) || job.blocks < 1 || !Array.isArray(job.attempts))
    throw Error('Invalid burn job. Prepare a new master.');
  const save = () => {
    const tmp = file + '.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(job, null, 2) + '\n', { flag: 'wx' });
    fs.renameSync(tmp, file);
  };
  const validate = async () => {
    try {
      const id = await fingerprint(dir, job);
      if (master && !job.id) job.id = id;
      if (id !== job.id) throw Error('Content changed');
    } catch (e) { throw Error('Restore the original master or prepare a new job. ' + e.message); }
  };
  await validate();
  if (!master && job.done === job.total) {
    if (!opts.copies) throw Error('Job complete. Specify --copies N to request additional copies.');
    job.run++;
    job.done = 0;
    job.total = total;
  } else if (!master && opts.copies) throw Error('Omit --copies to resume the unfinished job.');
  if (job.attempts.at(-1)?.status === 'writing') {
    job.attempts.at(-1).status = 'interrupted, outcome unknown';
    console.log('Previous write interrupted. Check the disc. It was not counted.');
  }
  save();
  console.log(kind, job.contents, 'master', job.id.slice(0, 12), 'in', dir);
  let simulation;
  let device = opts.device;
  while (job.done < job.total) {
    console.log('Copy ' + (job.done + 1) + ' of ' + job.total + ' (' + (job.total - job.done) + ' remaining)');
    let drive, lastMessage;
    for (;;) {
      try {
        drive = await chooseDrive(kind, job.blocks, { ...opts, device, polling: !!lastMessage });
        break;
      } catch (e) {
        if (!job.done || !e.waitForBlank) {
          if (job.done) e.message += ' Reconnect the writer and use --resume --burn with ' + dir + '.';
          throw e;
        }
        if (lastMessage !== e.message) console.log(e.message);
        lastMessage = e.message;
        await delay(2500);
      }
    }
    device = drive.device;
    console.log('Drive', drive.vendor || '', drive.model || drive.device, drive.speed ? drive.speed + 'x' : '');
    if (kind === 'DVD' && job.done) await validate();
    const attempt = { run: job.run, copy: job.done + 1, device, speed: drive.speed, status: 'preparing' };
    job.attempts.push(attempt);
    const writing = () => { attempt.status = 'writing'; save(); };
    try {
      if (kind === 'DVD') {
        writing();
        await writeDVD(dir, drive);
      } else {
        simulation = await writeCD(opts, job.blocks, path.join(dir, 'disc.toc'), dir, drive, simulation,
          async result => {
            attempt.speed = drive.speed;
            attempt.simulation = result;
            await validate();
            writing();
          });
      }
      attempt.status = kind === 'DVD' ? 'written and verified' : 'written, no read-back';
      job.done++;
    } catch (e) {
      attempt.status = 'failed';
      attempt.error = e.message;
      save();
      if (kind === 'DVD' || opts.keepWorkdir || opts.resume)
        e.message += ' Completed ' + job.done + ' of ' + job.total + '. Use --resume --burn with ' + dir + ' after resolving the problem.';
      throw e;
    }
    save();
    console.log('Copy ' + job.done + ' of ' + job.total + ' ' + attempt.status);
    if (job.done === job.total) console.log('Job complete. Remove the last disc manually if needed.');
    else console.log('Remove the finished disc if needed and insert the next blank. Ctrl-C pauses this job.');
  }
}

module.exports = { batch, count };
