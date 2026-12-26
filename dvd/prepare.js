const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { DVD5_BYTES } = require('./script');
const { run } = require('../audio-cd/run');
const { batch, count } = require('../audio-cd/batch');

async function tool(stage, cmd, args, cwd, stream = false) {
  console.log(stage);
  const result = await run(cmd, args, { cwd, stream, echo: false }).catch(e => {
    throw Error(stage + ' failed. Check that ' + cmd + ' is installed and accessible. ' + e.message);
  });
  if (result.code) throw Error(stage + ' failed. ' + result.out.slice(-1500));
  return result.out;
}

async function prepare(args) {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
    copies: { type: 'string' }, resume: { type: 'boolean' },
    burn: { type: 'boolean' }, audio: { type: 'string' }, video: { type: 'string' },
    device: { type: 'string' }, speed: { type: 'string' },
  } });
  count(values);
  if (values.resume) {
    if (!values.burn || positionals.length !== 1 || values.video || values.audio)
      throw Error('Use dvd prepare JOB_FOLDER --resume --burn');
    return batch(path.resolve(positionals[0]), 'DVD', values);
  }
  if (positionals.length !== 2) throw Error('Usage: dvd prepare MOVIE NEW_FOLDER [--audio 1] [--video 1] [--burn]');
  const [input, work] = positionals.map(p => path.resolve(p));
  const probe = JSON.parse(await tool('Inspecting movie', 'ffprobe',
    ['-v','error','-protocol_whitelist','file','-show_format','-show_streams','-of','json',input]));
  function select(type, choice = '1') {
    const streams = probe.streams.filter(s => s.codec_type === type && !s.disposition?.attached_pic);
    streams.forEach((s,i) => console.log(type, i+1, s.codec_name, s.tags?.language || '', s.tags?.title || ''));
    const selected = streams[Number(choice)-1];
    if (!selected) throw Error('Choose a listed ' + type + ' stream from a movie with sound.');
    return '0:' + selected.index;
  }
  const video = select('video', values.video);
  const audio = select('audio', values.audio);
  const seconds = Number(probe.format.duration);
  const rate = Math.min(7500, Math.floor(DVD5_BYTES * 8 * 0.92 / seconds / 1000 - 192));
  if (!(seconds >= 1 && rate >= 1500)) throw Error('Choose a shorter movie of known duration (at least 1 second) for DVD-5.');
  console.log('Title 1', path.basename(input), seconds, 'seconds, video', rate, 'kbps, selected streams', video, audio);
  if (fs.existsSync(work)) throw Error('Choose a new output folder to preserve existing files.');
  fs.mkdirSync(work);
  await tool('Encoding NTSC DVD', 'ffmpeg', ['-nostdin','-v','error','-protocol_whitelist','file','-i',input,
    '-map',video,'-map',audio,'-target','ntsc-dvd','-b:v',rate+'k','-aspect','16:9',
    '-vf','scale=854:480:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=854:480:(ow-iw)/2:(oh-ih)/2,scale=720:480,setsar=32/27',
    '-ac','2','-b:a','192k','movie.mpg'], work);
  const duration = Number(await tool('Checking duration', 'ffprobe',
    ['-v','error','-show_entries','format=duration','-of','csv=p=0','movie.mpg'], work));
  if (!(Math.abs(duration - seconds) < 2)) throw Error('Encoded movie duration mismatch. Check selected streams.');
  const xml = '<dvdauthor dest="disc" format="ntsc"><vmgm/><titleset><titles><video format="ntsc" aspect="16:9"/><pgc><vob file="movie.mpg"/></pgc></titles></titleset></dvdauthor>';
  fs.writeFileSync(path.join(work, 'disc.xml'), xml);
  await tool('Authoring', 'dvdauthor', ['-x','disc.xml'], work);
  fs.accessSync(path.join(work,'disc/VIDEO_TS/VIDEO_TS.IFO'));
  const iso = path.join(work,'disc.iso');
  await tool('Building DVD image', 'hdiutil', ['makehybrid','-udf','-udf-volume-name','MOVIE','-o',iso,'disc/'], work);
  const bytes = fs.statSync(iso).size;
  if (!bytes || bytes > DVD5_BYTES) throw Error('Invalid image size. Choose a shorter movie.');
  const scan = await tool('Checking authored title', 'HandBrakeCLI', ['-i',iso,'-t','1','--scan','--min-duration','0'], work);
  const time = /\+ duration: (\d+):(\d+):(\d+)/.exec(scan);
  if (!/\+ size: 720x480/.test(scan) || !/\+ audio tracks:\s*\+ 1,/.test(scan) ||
      !time || Math.abs(time[1]*3600 + time[2]*60 + Number(time[3]) - seconds) > 2)
    throw Error('DVD image failed title validation. Check HandBrakeCLI scan. ' + scan.slice(-500));
  console.log('Validated', iso, bytes, 'bytes');
  if (!values.burn) return;
  await batch(work, 'DVD', values, { blocks: Math.ceil(bytes / 2048), contents: path.basename(input) + ', ' + seconds + ' seconds, ' + bytes + ' bytes' });
}
module.exports = { prepare };
