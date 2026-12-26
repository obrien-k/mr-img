const { chapterStarts, formatTimestamp } = require('./chapters.js');

function attrs(obj) {
  return Object.entries(obj).map(([k, v]) => ` ${k}="${v}"`).join('');
}

// A vob that `continuesChapter` picks up mid-chapter from the previous one (a
// feature encoded in segments, split at the layer break), so it gets no
// chapter mark at its own 0: its first duration is the rest of that chapter.
function vobChapters(vob) {
  const starts = chapterStarts(vob.chapterDurationsMs);
  return (vob.continuesChapter ? starts.slice(1) : starts).map(formatTimestamp).join(',');
}

// One disc plan -> the dvdauthor XML that builds it.
function dvdauthorXml(disc) {
  const lines = [`<dvdauthor dest="${disc.dir}">`, '  <vmgm>'];
  if (disc.fpc) lines.push(`    <fpc>${disc.fpc}</fpc>`);
  lines.push('  </vmgm>');

  for (const ts of disc.titlesets) {
    lines.push('  <titleset>', '    <titles>');
    lines.push(`      <video${attrs(ts.video)}/>`);
    for (const a of ts.audio || []) lines.push(`      <audio${attrs(a)}/>`);
    for (const s of ts.subpicture || []) lines.push(`      <subpicture${attrs(s)}/>`);
    for (const pgc of ts.pgcs) {
      lines.push('      <pgc>');
      for (const vob of pgc.vobs) {
        lines.push(`        <vob file="${vob.file}" chapters="${vobChapters(vob)}"/>`);
      }
      if (pgc.post) lines.push(`        <post>${pgc.post}</post>`);
      lines.push('      </pgc>');
    }
    lines.push('    </titles>', '  </titleset>');
  }

  lines.push('</dvdauthor>');
  return lines.join('\n') + '\n';
}

module.exports = { dvdauthorXml };
