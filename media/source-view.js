(() => {
  'use strict';

  const vscode = acquireVsCodeApi();
  const root = document.getElementById('markdown-outline-root');
  let app;

  function boot() {
    app = window.MarkdownOutline.createOutlineApp(root, {
      mode: 'source',
      onNavigate: (heading) => vscode.postMessage({ type: 'navigate', line: heading.line })
    });
    vscode.postMessage({ type: 'ready' });
  }

  window.addEventListener('message', (event) => {
    const message = event.data || {};
    if (!app) return;
    if (message.type === 'document') {
      app.setHeadings(message.headings || []);
      return;
    }
    if (message.type === 'active') {
      app.setActive(message.id);
      return;
    }
    if (message.type === 'empty') {
      app.setEmpty(message.message);
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
