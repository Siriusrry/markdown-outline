const assert = require('node:assert/strict');
const { parseMarkdownHeadings, stripInlineMarkdown } = require('../out/headingParser.js');
const { ICONS, buildTree } = require('../media/outline-ui.js');

// 1. Basic ATX, Setext, YAML front matter, and code fences
{
  const source = [
    '---',
    'title: ignored front matter',
    '# yaml comment inside front matter',
    '---',
    '',
    '# Root [link](https://example.com/foo_(bar))',
    '## Child `code_with_underscore<T>`',
    '```md',
    '# Ignored code heading',
    '```',
    '### Grandchild',
    'Setext heading',
    '---------------'
  ].join('\n');

  const headings = parseMarkdownHeadings(source);
  assert.deepEqual(
    headings.map((h) => [h.level, h.text]),
    [
      [1, 'Root link'],
      [2, 'Child code_with_underscore<T>'],
      [3, 'Grandchild'],
      [2, 'Setext heading']
    ]
  );
  assert.equal(headings[0].line, 5);
  assert.equal(headings[2].line, 10);
}

// 2. Horizontal rule `---` at line 0 without YAML front matter MUST NOT swallow document
{
  const source = [
    '---',
    '',
    '# First Section',
    '',
    '---',
    '',
    '## Second Section'
  ].join('\n');

  const headings = parseMarkdownHeadings(source);
  assert.deepEqual(
    headings.map((h) => [h.level, h.text]),
    [
      [1, 'First Section'],
      [2, 'Second Section']
    ]
  );
}

// 3. Nested 4-backtick fence wrapping 3-backtick fence & single-line ```inline``` code
{
  const source = [
    '````markdown',
    '# Not a heading 1',
    '```js',
    '# Not a heading 2',
    '```',
    '# Still inside 4-backtick fence',
    '````',
    '```single-line inline backticks```',
    '# Visible Heading After Fence'
  ].join('\n');

  const headings = parseMarkdownHeadings(source);
  assert.deepEqual(
    headings.map((h) => [h.level, h.text]),
    [[1, 'Visible Heading After Fence']]
  );
}

// 4. HTML comments, snake_case identifiers, math comparisons, Obsidian wikilinks, C# trailing hash
{
  const source = [
    '<!--',
    '# Commented out heading',
    '-->',
    '# G5_SAB vs G3_B & `packet_level` <!-- inline comment -->',
    '## 4. MLP 与 1*1 卷积 (a < b && c > d) ~10ms',
    '### [[01-paper-blueprint#2.2|检测模型三条要求]] and **bold** _italic_ ==highlight== ~~del~~',
    '## Programming in C# ###',
    '# ###'
  ].join('\n');

  const headings = parseMarkdownHeadings(source);
  assert.deepEqual(
    headings.map((h) => [h.level, h.text]),
    [
      [1, 'G5_SAB vs G3_B & packet_level'],
      [2, '4. MLP 与 1*1 卷积 (a < b && c > d) ~10ms'],
      [3, '检测模型三条要求 and bold italic highlight del'],
      [2, 'Programming in C#']
    ]
  );
}

// 5. Stable occurrence-qualified heading IDs across document edits
{
  const before = parseMarkdownHeadings('# Intro\n## Method\n## Results\n## Method');
  const after = parseMarkdownHeadings('# Preface\n# Intro\n## Method\n## Results\n## Method');
  assert.equal(before[0].id, after[1].id);
  assert.equal(before[1].id, after[2].id);
  assert.equal(before[3].id, after[4].id);
  assert.notEqual(before[1].id, before[3].id);
}

// 6. Outline UI tree builder & Obsidian Lucide icon directions
{
  // Collapse All = Lucide chevrons-down-up (inward: top v `m7 4 5 5 5-5`, bottom ^ `m7 20 5-5 5 5`)
  assert.ok(ICONS.collapseAll.includes('m7 20 5-5 5 5') && ICONS.collapseAll.includes('m7 4 5 5 5-5'));
  // Expand All = Lucide chevrons-up-down (outward: top ^ `m7 9 5-5 5 5`, bottom v `m7 15 5 5 5-5`)
  assert.ok(ICONS.expandAll.includes('m7 15 5 5 5-5') && ICONS.expandAll.includes('m7 9 5-5 5 5'));
  // List icon = Lucide list
  assert.ok(ICONS.list.includes('M8 5h13') && ICONS.list.includes('M3 12h.01'));

  const { roots, nodeByKey } = buildTree([
    { id: 'a', level: 1, text: 'Root' },
    { id: 'b', level: 3, text: 'Skipped to H3' },
    { id: 'c', level: 2, text: 'Sibling H2' }
  ]);
  assert.equal(roots.length, 1);
  assert.equal(roots[0].children.length, 2);
  assert.equal(nodeByKey.get('b').parentKey, 'a');
  assert.equal(nodeByKey.get('c').parentKey, 'a');
}

assert.equal(typeof stripInlineMarkdown, 'function');
console.log('all heading parser and outline UI tests passed');
