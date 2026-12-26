#!/usr/bin/env node
const fs = require('fs');
const { buildScript } = require('../dvd/script.js');
const { chapterList } = require('../dvd/chapters.js');
const { parseChapterDurations, parseTitleDurations, parseTitleSets } = require('../dvd/parse.js');

const USAGE = `usage: dvd <command> <file>
  prepare MOVIE NEW_FOLDER [--video 1] [--audio 1] [--burn --copies N]   build and optionally burn NTSC DVD-5 on macOS
  prepare JOB_FOLDER --resume --burn [--copies N]   resume or make additional copies
  script <recipe.json>         print the bash script that builds every disc in the recipe
  chapters <handbrake-scan>    dvdauthor chapters="" value from one title's HandBrakeCLI --scan output
  titles <handbrake-scan>      JSON title durations from HandBrakeCLI -t 0 --scan output
  titlesets <dvdbackup-I>      JSON title-set layout from dvdbackup -I output
  (file "-" reads stdin)`;

const [cmd, file] = process.argv.slice(2);
if (cmd === 'prepare') {
  require('../dvd/prepare').prepare(process.argv.slice(3)).catch(e => {
    console.error('dvd:', e.message);
    process.exitCode = 1;
  });
  return;
}
if (!cmd || !file) {
  console.error(USAGE);
  process.exit(2);
}
const input = fs.readFileSync(file === '-' ? 0 : file, 'utf8');

switch (cmd) {
  case 'script':
    process.stdout.write(buildScript(JSON.parse(input)));
    break;
  case 'chapters':
    console.log(chapterList(parseChapterDurations(input)));
    break;
  case 'titles':
    console.log(JSON.stringify(parseTitleDurations(input), null, 2));
    break;
  case 'titlesets':
    console.log(JSON.stringify(parseTitleSets(input), null, 2));
    break;
  default:
    console.error(USAGE);
    process.exit(2);
}
