# Markdown Outline

A lightweight, Obsidian-inspired VS Code extension providing two synchronized outline surfaces for Markdown documents:

1. **Preview Floating Outline** — an upper-right floating panel inside VS Code's built-in Markdown Preview.
2. **Source Outline View** — a compact `Markdown Outline` sidebar view synchronized with active Markdown editors and previews.

## Features

- **Obsidian-style UI & Icons**:
  - Tree hierarchy with vertical indentation guides, natural multi-line heading wrapping, and clean per-branch collapse chevrons.
  - **Pin Toggle** in the floating outline (unpinned by default: clicking Markdown content outside the panel automatically collapses it; pinned: stays open).
  - One-click **Collapse All / Expand All** using Obsidian's Lucide `chevrons-down-up` / `chevrons-up-down` icons (placed inline with the top heading in the sidebar view to avoid duplicate headers).
  - One-click **Hide / Show** in preview mode using the same `list` icon in a fixed upper-right position without layout shift.
- **Bidirectional Resizing & Scroll Isolation**:
  - Drag the left edge to adjust width (`200px`–`560px`), the bottom edge to adjust height (`140px`–`960px`), or the bottom-left corner for both (double-click to reset).
  - Full wheel isolation so scrolling inside the floating outline never leaks or latches onto the underlying Markdown document.
- **In-Place Preview Navigation & Synchronization**:
  - Clicking headings in the sidebar `Markdown Outline` scrolls the active Markdown Preview directly in place without switching out of Preview mode into Source Code mode (and jumps to the line when in Source Code mode).
- **Clean Heading Text**:
  - Displays rendered heading text without `#` prefixes, preserving inline code (`snake_case`, `<T>`), KaTeX/MathJax math without duplication, and Obsidian `[[wikilinks]]`.
- **Zero Telemetry & Offline**:
  - Runs 100% locally with strict Content Security Policy and no runtime network requests.

## Build & Install via GitHub Actions

Dependency installation, TypeScript compilation, automated tests, and `.vsix` packaging run in GitHub Actions so no local `node_modules` or build artifacts are needed on the development machine:

1. Push commits to `main`.
2. Open the latest **Build** workflow run in GitHub Actions.
3. Download the `markdown-outline-vsix` artifact.
4. Install via `Extensions: Install from VSIX...` (or `code --install-extension <file>.vsix --force`).
