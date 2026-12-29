(() => {
  'use strict';

  const rootId = 'markdown-outline-floating-root';
  let root;
  let app;
  let observer;
  let refreshTimer;

  function collectHeadings() {
    return Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'))
      .filter((element) => !root || !root.contains(element))
      .map((element, index) => ({
        id: `preview-${index}`,
        level: Number(element.tagName.slice(1)),
        text: (element.textContent || '').trim(),
        element
      }))
      .filter((heading) => heading.text.length > 0);
  }

  function updateActive() {
    const headings = collectHeadings();
    let active;
    for (const heading of headings) {
      if (heading.element.getBoundingClientRect().top <= 150) {
        active = heading;
      } else {
        break;
      }
    }
    app?.setActive(active?.id);
  }

  function refresh() {
    if (!root || !root.isConnected) {
      mount();
    }
    app?.setHeadings(collectHeadings());
    updateActive();
  }

  function scheduleRefresh() {
    if (refreshTimer) return;
    refreshTimer = window.setTimeout(() => {
      refreshTimer = undefined;
      refresh();
    }, 80);
  }

  function mount() {
    const oldRoot = document.getElementById(rootId);
    oldRoot?.remove();
    root = document.createElement('div');
    root.id = rootId;
    root.className = 'markdown-outline-host markdown-outline-preview';
    document.body.appendChild(root);
    app = window.MarkdownOutline.createOutlineApp(root, {
      mode: 'preview',
      onNavigate: (heading) => {
        heading.element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        window.setTimeout(updateActive, 250);
      }
    });
  }

  function start() {
    if (!document.body || !window.MarkdownOutline) return;
    mount();
    refresh();
    window.addEventListener('scroll', updateActive, { passive: true });
    window.addEventListener('resize', updateActive, { passive: true });
    observer = new MutationObserver((records) => {
      if (records.some((record) => !root?.contains(record.target))) {
        scheduleRefresh();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
