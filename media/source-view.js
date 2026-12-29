(() => {
  'use strict';

  const vscode = acquireVsCodeApi();
  const root = document.getElementById('markdown-outline-root');
  let app;
  let currentUri = '';

  function readSavedCollapsed(uri) {
    const saved = vscode.getState();
    if (saved && saved.collapsedByUri && Array.isArray(saved.collapsedByUri[uri])) {
      return saved.collapsedByUri[uri];
    }
    return undefined;
  }

  function writeSavedCollapsed(uri, collapsedKeys) {
    if (!uri) {
      return;
    }
    const saved = vscode.getState() || {};
    const collapsedByUri = Object.assign({}, saved.collapsedByUri);
    collapsedByUri[uri] = collapsedKeys;

    const uris = Object.keys(collapsedByUri);
    if (uris.length > 30) {
      delete collapsedByUri[uris[0]];
    }
    vscode.setState({ collapsedByUri });
  }

  function boot() {
    app = window.MarkdownOutline.createOutlineApp(root, {
      mode: 'source',
      onNavigate: (heading) =>
        vscode.postMessage({
          type: 'navigate',
          line: heading.line,
          column: heading.column,
          level: heading.level,
          text: heading.text,
          occurrence: heading.occurrence
        }),
      onCollapsedChange: (collapsedKeys) => {
        writeSavedCollapsed(currentUri, collapsedKeys);
      }
    });
    vscode.postMessage({ type: 'ready' });
  }

  window.addEventListener('message', (event) => {
    const message = event.data || {};
    if (!app) {
      return;
    }
    if (message.type === 'document') {
      const nextUri = String(message.uri || '');
      const uriChanged = nextUri !== currentUri;
      currentUri = nextUri;
      const savedCollapsed = uriChanged ? readSavedCollapsed(currentUri) : undefined;
      app.setHeadings(message.headings || [], savedCollapsed);
      return;
    }
    if (message.type === 'active') {
      app.setActive(message.id);
      return;
    }
    if (message.type === 'empty') {
      currentUri = '';
      app.setEmpty(message.message);
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
