# Markdown Outline

A lightweight, Obsidian-inspired VS Code extension providing two synchronized outline surfaces for Markdown documents:

1. **Preview Floating Outline** — an upper-right floating panel inside VS Code's built-in Markdown Preview.
2. **Source Outline View** — a compact `Markdown Outline` sidebar view synchronized with active Markdown editors and previews.

## Features

- **Obsidian-style UI & Icons**:
  - Tree hierarchy with vertical indentation guides, natural multi-line heading wrapping, and per-branch collapse chevrons.
  - One-click **Collapse All / Expand All** using Obsidian's Lucide `chevrons-down-up` / `chevrons-up-down` icons.
  - One-click **Hide / Show** in preview mode using the same `list` icon in a fixed upper-right position without layout shift.
- **Clean Heading Text**:
  - Displays rendered heading text without `#` prefixes.
  - Preserves inline code identifiers (`snake_case`, generics `<T>`), math expressions (KaTeX/MathJax without duplication), comparisons, and Obsidian `[[wikilinks]]`.
  - Skips YAML front matter, HTML comments, and nested fenced code blocks.
- **Resizable Floating Panel**:
  - Drag the left edge of the floating outline (`200px`–`560px`) or double-click the edge to restore the default width.
- **Seamless Synchronization**:
  - Source Outline automatically tracks both Markdown editors and Markdown Preview tabs across split editor groups, reuses open editors on navigation, and preserves folded branches across edits.
- **Zero Telemetry & Offline**:
  - Runs 100% locally with strict Content Security Policy and no runtime network requests.

## Build & Install via GitHub Actions

Dependency installation, TypeScript compilation, automated tests, and `.vsix` packaging run in GitHub Actions so no local `node_modules` or build artifacts are needed on the development machine:

1. Push commits to `main`.
2. Open the latest **Build** workflow run in GitHub Actions.
3. Download the `markdown-outline-vsix` artifact.
4. Install via `Extensions: Install from VSIX...` (or `code --install-extension <file>.vsix --force`).
