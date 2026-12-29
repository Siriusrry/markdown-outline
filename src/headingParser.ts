export interface MarkdownHeading {
  id: string;
  level: number;
  text: string;
  line: number;
  column: number;
}

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' '
};

export function stripInlineMarkdown(value: string): string {
  const codeSpans: string[] = [];

  // 1. Protect inline code spans first so characters like `_`, `*`, `<T>` inside backticks stay intact.
  let result = value.replace(/(`+)([\s\S]*?)\1/g, (_match, _ticks: string, code: string) => {
    const trimmed = code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim().length > 0
      ? code.slice(1, -1)
      : code;
    const index = codeSpans.push(trimmed) - 1;
    return `\u0000CODE${index}\u0000`;
  });

  // 2. Strip inline HTML comments.
  result = result.replace(/<!--[\s\S]*?-->/g, '');

  // 3. Convert Obsidian embeds/wikilinks: ![[target|alias]] or [[target#heading|alias]].
  result = result.replace(/!?\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g, (_m, target: string, section?: string, alias?: string) => {
    if (alias && alias.trim()) {
      return alias.trim();
    }
    return section ? `${target.trim()}#${section.trim()}` : target.trim();
  });

  // 4. Convert standard Markdown images and links (supporting one level of balanced parentheses in URLs).
  result = result
    .replace(/!\[([^\]]*)\]\((?:[^()\\]|\\.|\([^()]*\))*\)/g, '$1')
    .replace(/\[([^\]]+)\]\((?:[^()\\]|\\.|\([^()]*\))*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/<(https?:\/\/[^>\s]+)>/gi, '$1');

  // 5. Strip real HTML tags while preserving `<` / `>` in comparisons like `a < b && c > d`.
  result = result.replace(/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[^<>]*?)?\/?>/g, '');

  // 6. Strip paired emphasis, strikethrough, and highlight markers without mangling snake_case or math.
  for (let pass = 0; pass < 2; pass += 1) {
    result = result
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/==([^=]+)==/g, '$1')
      .replace(/\*([^\s*](?:[^*]*[^\s*])?)\*/g, '$1')
      .replace(/(^|[^\p{L}\p{N}_])_([^\s_](?:[^_]*[^\s_])?)_(?=$|[^\p{L}\p{N}_])/gu, '$1$2');
  }

  // 7. Unescape Markdown backslash escapes and common HTML entities.
  result = result
    .replace(/\\([\\`*_[\]{}()#+\-.!|~<>])/g, '$1')
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/gi, (entity) => HTML_ENTITIES[entity.toLowerCase()] ?? entity);

  // 8. Restore protected inline code spans.
  result = result.replace(/\u0000CODE(\d+)\u0000/g, (_match, rawIndex: string) => codeSpans[Number(rawIndex)] ?? '');

  return result.replace(/\s+/g, ' ').trim();
}

function findFrontMatterEnd(lines: string[]): number {
  const first = lines[0]?.replace(/^\uFEFF/, '').trim();
  if (first !== '---') {
    return -1;
  }

  const maxScan = Math.min(lines.length, 250);
  let hasYamlEntry = false;

  for (let index = 1; index < maxScan; index += 1) {
    const trimmed = lines[index].trim();
    if (trimmed === '---' || trimmed === '...') {
      return index === 1 || hasYamlEntry ? index : -1;
    }
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    if (/^(?:[A-Za-z0-9_"'-][^:]*:|-\s+)/.test(trimmed) || /^\s+/.test(lines[index])) {
      hasYamlEntry = true;
    } else if (!hasYamlEntry) {
      // Non-YAML prose right after an opening `---` means it was a thematic break, not front matter.
      return -1;
    }
  }

  return -1;
}

function isSetextCandidate(value: string): boolean {
  if (!/^\s{0,3}\S/.test(value)) {
    return false;
  }
  const trimmed = value.trim();
  return trimmed.length > 0
    && !trimmed.startsWith('#')
    && !trimmed.startsWith('>')
    && !trimmed.startsWith('|')
    && !trimmed.endsWith('|')
    && !trimmed.startsWith('<!--')
    && !/^<\/?[A-Za-z]/.test(trimmed)
    && !/^(?:[-*_]\s*){3,}$/.test(trimmed)
    && !/^[-+*]\s+/.test(trimmed)
    && !/^\d{1,9}[.)]\s+/.test(trimmed);
}

export function parseMarkdownHeadings(source: string): MarkdownHeading[] {
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const headings: MarkdownHeading[] = [];
  const seenKeys = new Map<string, number>();

  const frontMatterEnd = findFrontMatterEnd(lines);
  let startIndex = frontMatterEnd >= 0 ? frontMatterEnd + 1 : 0;

  let fenced: { marker: string; length: number } | undefined;
  let inHtmlComment = false;

  const pushHeading = (level: number, text: string, line: number, column: number): void => {
    const baseKey = `${level}:${text}`;
    const occurrence = (seenKeys.get(baseKey) ?? 0) + 1;
    seenKeys.set(baseKey, occurrence);
    headings.push({
      id: `h:${baseKey}#${occurrence}`,
      level,
      text,
      line,
      column
    });
  };

  for (let index = startIndex; index < lines.length; index += 1) {
    const rawLine = lines[index];

    // Fenced code blocks (CommonMark §4.5).
    if (fenced) {
      const closeFence = rawLine.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (closeFence && closeFence[1][0] === fenced.marker && closeFence[1].length >= fenced.length) {
        fenced = undefined;
      }
      continue;
    }

    const openFence = rawLine.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (openFence) {
      const marker = openFence[1][0];
      const info = openFence[2] ?? '';
      // Backtick code fences cannot contain backticks in their info string (e.g. ```inline``` is not a fence).
      if (marker === '~' || !info.includes('`')) {
        fenced = { marker, length: openFence[1].length };
        continue;
      }
    }

    // Multi-line HTML comments.
    let line = rawLine;
    if (inHtmlComment) {
      const endComment = line.indexOf('-->');
      if (endComment === -1) {
        continue;
      }
      line = line.slice(endComment + 3);
      inHtmlComment = false;
    }

    line = line.replace(/<!--[\s\S]*?-->/g, '');
    const unclosedComment = line.indexOf('<!--');
    if (unclosedComment !== -1) {
      line = line.slice(0, unclosedComment);
      inHtmlComment = true;
    }

    // ATX headings (CommonMark §4.2): 1-6 `#` followed by whitespace or end-of-line.
    const atx = line.match(/^\s{0,3}(#{1,6})(?:[ \t]+(.*)|[ \t]*)$/);
    if (atx) {
      const rawContent = (atx[2] ?? '')
        .replace(/[ \t]+#+[ \t]*$/, '')
        .replace(/^#+[ \t]*$/, '');
      const text = stripInlineMarkdown(rawContent);
      if (text) {
        pushHeading(atx[1].length, text, index, Math.max(0, rawLine.indexOf('#')));
      }
      continue;
    }

    // Setext headings (CommonMark §4.3).
    const nextLine = lines[index + 1];
    const underline = nextLine?.match(/^\s{0,3}(=+|-+)\s*$/);
    if (underline && isSetextCandidate(line)) {
      const text = stripInlineMarkdown(line);
      if (text) {
        pushHeading(
          underline[1][0] === '=' ? 1 : 2,
          text,
          index,
          Math.max(0, rawLine.search(/\S|$/))
        );
        index += 1;
      }
    }
  }

  return headings;
}
