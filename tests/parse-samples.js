// Run: node tests/parse-samples.js   — prints what the parser finds in each sample.
const P = require('../js/parser.js');
const S = require('../js/samples.js');
for (const s of S) {
  const r = P.parse(s.text, { today: '2026-12-08' });
  console.log('\n=====', r.className, '| term', r.termGuess.start, '->', r.termGuess.end, '| stats', JSON.stringify(r.stats));
  for (const it of r.items) console.log(` ${it.include ? '+' : ' '} ${it.date || '----------'} ${it.time ? it.time + '-' + it.endTime : '           '} ${it.type.padEnd(12)} ${String(it.weight ?? '').padEnd(6)} ${it.title}${it.flags.length ? '  ⚠ ' + it.flags.join(' | ') : ''}`);
  console.log(' components:', r.components.map(c => `${c.name}=${c.weight}${c.drop ? ' drop' + c.drop : ''} (matched ${c.matched})`).join('; '));
  console.log(' meetings:', r.meetings.map(m => `${m.label} ${m.days.join('')} ${m.start}-${m.end} @${m.location}${m.flags.length ? ' ⚠' + m.flags : ''}`).join('; '));
  console.log(' breaks:', JSON.stringify(r.breaks.map(b => [b.label, b.start, b.end])));
  console.log(' policies:', JSON.stringify({ abs: r.policies.absAllowed, late: r.policies.latePerDay, note: r.policies.lateNote, drops: r.policies.drops.map(d => d.match + ':' + d.count) }));
  console.log(' notes:', r.notes);
}
