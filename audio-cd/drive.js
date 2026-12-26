const { createInterface } = require('node:readline/promises');
const { run } = require('./run');
const { parseScanbus } = require('./toc');

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await Promise.race([
      rl.question(question),
      new Promise((_, reject) => rl.once('close', () => reject(Error('Input closed. Run in a terminal to continue.')))),
    ]);
  } finally { rl.close(); }
}

function media(status, kind, blocks, requested) {
  const type = /Type:\s*(\S+)/.exec(status)?.[1];
  const free = Number(/Space Free:.*?blocks:\s*(\d+)/.exec(status)?.[1]);
  const speeds = [...(/Write Speeds:([^\n]+)/.exec(status)?.[1] || '').matchAll(/(\d+(?:\.\d+)?)x/g)]
    .map(m => Number(m[1])).filter(n => Number.isInteger(n) && n > 0);
  if (!type || type === 'No') throw Error('No media. Insert a blank ' + kind);
  if (!(kind === 'CD' ? /^CD-RW?$/ : /^DVD[+-]RW?$/).test(type)) throw Error('Replace ' + type + ' with a compatible blank ' + kind);
  if (!/Writability:[ \t]*blank\b/i.test(status) || !/Space Used:.*blocks:\s*0\s*\//.test(status))
    throw Error('Blank status unconfirmed. Insert an unused ' + kind);
  if (!(free >= blocks)) throw Error('Insert a larger blank. Need ' + blocks + ' blocks, available ' + free);
  if (!speeds.length || (requested && !speeds.includes(Number(requested)))) throw Error('Check write speed. Available: ' + speeds.join(', '));
  return String(requested || Math.min(...speeds));
}

async function checkDrive(d, kind, blocks, speed) {
  const status = await run('drutil', ['-drive', d.model, 'status'], { echo: false });
  if (status.code || (status.out.match(/Vendor\s+Product/g) || []).length > 1)
    throw Error('Cannot isolate drive ' + d.model + '. Disconnect other identical drives and retry.');
  let selected;
  try { selected = media(status.out, kind, blocks, speed); }
  catch (e) { e.waitForBlank = true; throw e; }
  d.profile = /Type:\s*(\S+)/.exec(status.out)[1];
  const free = Number(/Space Free:.*?blocks:\s*(\d+)/.exec(status.out)[1]);
  console.log(d.vendor, d.model, selected + 'x, ' + (free - blocks) + ' blocks remaining on inserted ' + kind);
  d.profile += '/' + free;
  return selected;
}

async function chooseDrive(kind, blocks, opts) {
  const dvd = kind === 'DVD';
  const scan = await run(dvd ? 'hdiutil' : 'cdrdao', dvd ? ['burn', '-list'] : ['scanbus'], { echo: !opts.polling });
  const drives = dvd ? [...scan.out.matchAll(/^(.+?) via .+\n[ \t]+(IOService:.+)$/gm)]
    .map(m => ({ vendor: m[1].split(' ')[0], model: m[1].slice(m[1].indexOf(' ') + 1).trim(), device: m[2].trim() }))
    : parseScanbus(scan.out);
  if (scan.code && !drives.length) throw Error('Drive discovery failed. Check for a busy drive. ' + scan.out);
  const mac = process.platform === 'darwin' || dvd;
  if (!mac && opts.device) return { device: opts.device, speed: opts.speed };
  const candidates = [];
  const errors = [];
  for (const d of drives) {
    if (opts.device && d.device !== opts.device) continue;
    if (mac && drives.some(other => other !== d && other.model === d.model)) {
      errors.push(Error('Disconnect duplicate ' + d.model + ' drives so media checks target one device.'));
      continue;
    }
    try {
      if (mac) d.speed = await checkDrive(d, kind, blocks, opts.speed);
      else d.speed = opts.speed;
      candidates.push(d);
    } catch (e) { e.message = d.model + ': ' + e.message; errors.push(e); }
  }
  if (!candidates.length && errors.length === 1) throw errors[0];
  if (!candidates.length) throw Error(errors.join('\n') || 'no optical drive found. Check connection and --device. ' + scan.out);
  if (candidates.length === 1) return candidates[0];
  const list = candidates.map(d => '  ' + d.device + '  ' + d.vendor + ' ' + d.model).join('\n');
  if (!process.stdin.isTTY) throw Error('several drives found; pick one with --device:\n' + list);
  candidates.forEach((d, i) => console.log(i+1, d.vendor, d.model, d.device));
  const chosen = candidates[Number(await ask('Choose drive number: ')) - 1];
  if (!chosen) throw Error('Invalid drive number. Select a listed drive.');
  return chosen;
}

async function writeCD(opts, blocks, toc, cwd, selected, previous, beforeWrite = () => {}, resimulated = false) {
  const d = selected || await chooseDrive('CD', blocks, opts);
  const currentProfile = () => JSON.stringify([d.device, d.vendor, d.model, d.revision, d.speed, d.profile]);
  const profile = currentProfile();
  const args = ['--device', d.device, ...(d.speed ? ['--speed', d.speed] : [])];
  const invoke = mode => run('cdrdao', [mode, ...args, ...(mode === 'write' ? ['--eject'] : []), toc], { cwd, stream: true });
  if (profile !== previous) {
    const sim = await invoke('simulate');
    if (sim.code) throw Error('simulation failed (cdrdao exit ' + sim.code + '); not burning. Check blank and drive.');
    console.log('Simulation OK.');
  } else console.log('Reusing successful simulation for this drive, speed and media.');
  if (!opts.burn) return console.log('No disc written. Re-run with --burn to write it.');
  for (let attempt = 0; attempt < 2; attempt++) {
    let reason;
    if (process.platform === 'darwin') {
      try {
        const checked = await chooseDrive('CD', blocks, { ...opts, device: d.device });
        Object.assign(d, checked);
      } catch (e) {
        if (!e.waitForBlank) throw e;
        reason = e.message;
      }
    }
    if (!reason) {
      if (profile !== currentProfile()) {
        if (resimulated) throw Error('Drive or media keeps changing. Check the drive before retrying.');
        console.log('Drive, speed or media changed. Repeating simulation for this copy.');
        return writeCD(opts, blocks, toc, cwd, d, undefined, beforeWrite, true);
      }
      await beforeWrite(profile === previous ? 'reused' : 'passed');
      const w = await invoke('write');
      if (!w.code) return profile;
      if (!/Disk seems to be written/i.test(w.out) || !/Cannot load (tray|medium)|Cannot load\/unload medium/i.test(w.out)
          || /Starting write|Writing track|Wrote \d+/i.test(w.out))
        throw Error('burn failed (cdrdao exit ' + w.code + '). Disc may be partially written. Inspect it before retrying.');
      reason = 'Drive could not reload the tray.';
    }
    console.log('Write never started.', reason);
    if (attempt || process.platform !== 'darwin') throw Error('Check the blank and reconnect the drive before retrying.');
    if ((await ask('Reinsert the blank CD-R and press Enter to resume, or q to cancel: ')).trim()) throw Error('Cancelled before writing.');
  }
}
module.exports = { media, chooseDrive, writeCD };
