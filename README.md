# Markdown Outline

A local VS Code extension with two synchronized outline surfaces for Markdown files.

## Behavior

- The built-in Markdown preview gets a floating outline in the upper-right corner.
- The floating outline does not reserve a right-hand layout column.
- The header button collapses or expands every branch in the outline.
- Individual branches can be folded with their chevrons.
- The panel can be hidden to a small edge pill and restored with one click.
- The outline reads rendered heading text, so `#` markers are not shown.
- The source editor uses an extension-owned `Markdown Outline` view, synchronized with the active Markdown document.
- Clicking a source outline item moves the native editor cursor to that heading.
- No search control is included.

The source view is the custom view from this extension. It does not replace or modify VS Code's built-in Outline view.

## Install from a GitHub Actions artifact

This repository intentionally does not build or install the extension on the development machine. GitHub Actions performs dependency installation, type checking, tests, and VSIX packaging.

1. Push the repository to GitHub.
2. Open the `Build` workflow run.
3. Download the `markdown-outline-vsix` artifact.
4. In VS Code, run `Extensions: Install from VSIX...` and select the downloaded file.

## Development in CI

The workflow runs these checks on GitHub-hosted runners:

```text
npm ci
npm run check
npm test
npm run package
```

The extension has no runtime network dependency and does not collect telemetry.
