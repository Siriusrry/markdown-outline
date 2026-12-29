const assert = require('node:assert/strict');
const { parseMarkdownHeadings } = require('../out/headingParser.js');

const source = [
  '---',
  'title: ignored front matter',
  '---',
  '',
  '# Root [link](https://example.com)',
  '## Child `code`',
  '```md',
  '# Ignored code heading',
  '```',
  '### Grandchild',
  'Setext heading',
  '---------------',
].join('\n');

const headings = parseMarkdownHeadings(source);
assert.deepEqual(headings.map((heading) => [heading.level, heading.text]), [
  [1, 'Root link'],
  [2, 'Child code'],
  [3, 'Grandchild'],
  [2, 'Setext heading']
]);
assert.equal(headings[0].line, 4);
assert.equal(headings[2].line, 9);
console.log(`heading parser passed (${headings.length} headings)`);
