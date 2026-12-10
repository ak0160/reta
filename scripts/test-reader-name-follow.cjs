const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.resolve(__dirname, '../app/reader-name-badges.tsx'), 'utf8');
assert.match(source, /area\.addEventListener\("scroll",\s*schedule,\s*\{\s*passive:\s*true\s*\}\)/, 'name positions listen directly to the reading scroller');
assert.match(source, /area\.removeEventListener\("scroll",\s*schedule\)/, 'the scroller listener is cleaned up');
assert.match(source, /\}, \[mounted\]\)/, 'participant child updates do not repeatedly replace position listeners');
assert.match(source, /rect\.bottom\s*<=\s*viewport\.top/, 'badges above the reading viewport are hidden');
assert.match(source, /rect\.top\s*>=\s*viewport\.bottom/, 'badges below the reading viewport are hidden');
console.log('PASS reader name positioning: direct scroll tracking, stable listeners, and viewport clipping (5 assertions).');
