const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { imageSize } = require('image-size');
const { tmpdir, HAVE } = require('../audio-cd/test/helpers');

test('fit JPEG and PNG within bounds and refuse to overwrite', { skip: !HAVE.ffmpeg }, () => {
  const dir = tmpdir();
  for (const ext of ['jpg','png']) {
    const src = path.join(dir, 'original.' + ext);
    const dst = path.join(dir, 'copy.' + ext);
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:size=1600x1200','-frames:v','1',src]);
    const before = fs.readFileSync(src);
    const resize = () => execFileSync(process.execPath, [path.resolve(__dirname,'../bin/resize.js'),src,'800','800',dst], { stdio: 'pipe' });
    assert.match(resize().toString(), /800x600/);
    const { width, height } = imageSize(dst);
    assert.deepEqual([width,height], [800,600]);
    assert.throws(resize, /Output exists/);
    assert.deepEqual(fs.readFileSync(src), before);
  }
});
