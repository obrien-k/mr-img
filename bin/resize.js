#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const size = require('image-size').imageSize;

function resize([input, width, height, output, ...extra]) {
  if (!output || extra.length || ![width,height].every(n => /^[1-9]\d*$/.test(n) && Number.isSafeInteger(+n)))
    throw Error('Usage: node bin/resize.js INPUT WIDTH HEIGHT OUTPUT');
  const src = size(input);
  if (!['jpg','png'].includes(src.type) || !/\.(png|jpe?g)$/i.test(output)) throw Error('Choose JPEG or PNG input and output');
  const factor = Math.min(1, width / src.width, height / src.height);
  const w = Math.max(1, Math.round(src.width * factor));
  const h = Math.max(1, Math.round(src.height * factor));
  const dir = fs.mkdtempSync(path.join(path.dirname(output), '.resize-'));
  try {
    const tmp = path.join(dir, 'result' + path.extname(output));
    execFileSync('ffmpeg', ['-v','error','-nostdin','-noautorotate','-i',path.resolve(input),
      '-frames:v','1','-vf','scale=' + w + ':' + h + ':flags=lanczos', '-update','1',tmp]);
    const result = size(tmp);
    if (result.width !== w || result.height !== h) throw Error('Output dimensions failed validation');
    fs.linkSync(tmp, output);
    console.log(path.resolve(output), w + 'x' + h);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
try { resize(process.argv.slice(2)); }
catch (e) {
  console.error(e.code === 'EEXIST' ? 'Output exists. Choose a new filename.' : e.message);
  process.exitCode = 1;
}
