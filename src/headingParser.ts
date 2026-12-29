export interface MarkdownHeading {
  id: string;
  level: number;
  text: string;
  line: number;
  column: number;
}

function stripInlineMarkdown(value: string): string {
  return value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[\*_~]/g, '')
    .replace(/\\([\\`*_[\]{}()#+\-.!])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSetextCandidate(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0
    && !trimmed.startsWith('#')
    && !trimmed.startsWith('>')
    && !/^[-+*]\s+/.test(trimmed)
    && !/^\d+[.)]\s+/.test(trimmed)
    && !trimmed.includes('`');
}

export function parseMarkdownHeadings(source: string): MarkdownHeading[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const headings: MarkdownHeading[] = [];
  let fenced: string | undefined;
  let inFrontMatter = lines[0]?.trim() === '---';

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();

    if (inFrontMatter) {
      if (index > 0 && trimmed === '---') {
        inFrontMatter = false;
      }
      continue;
    }

    const fence = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence) {
      const marker = fence[1][0];
      if (!fenced) {
        fenced = marker;
      } else if (fenced === marker) {
        fenced = undefined;
      }
      continue;
    }
    if (fenced) {
      continue;
    }

    const atx = line.match(/^\s{0,3}(#{1,6})(?:[ \t]+(.*?)\s*|$)/);
    if (atx) {
      const raw = (atx[2] ?? '').replace(/[ \t]+#+[ \t]*$/, '');
      const text = stripInlineMarkdown(raw);
      if (text) {
        headings.push({
          id: `h-${headings.length}`,
          level: atx[1].length,
          text,
          line: index,
          column: line.indexOf('#')
        });
      }
      continue;
    }

    const underline = lines[index + 1]?.match(/^\s{0,3}(=+|-+)\s*$/);
    if (underline && isSetextCandidate(line)) {
      const text = stripInlineMarkdown(line);
      if (text) {
        headings.push({
          id: `h-${headings.length}`,
          level: underline[1][0] === '=' ? 1 : 2,
          text,
          line: index,
          column: Math.max(0, line.search(/\S|$/))
        });
        index += 1;
      }
    }
  }

  return headings;
}
