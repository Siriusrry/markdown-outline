(() => {
  'use strict';

  const rootId = 'markdown-outline-floating-root';
  const widthStorageKey = 'markdown-outline.preview-width';
  const minWidth = 220;
  const maxWidth = 560;
  let root;
  let app;
  let observer;
  let refreshTimer;
  let startTimer;
  let started = false;

  function readStoredWidth() {
    try {
      const value = Number.parseFloat(window.localStorage.getItem(widthStorageKey) || '');
      return Number.isFinite(value) ? Math.min(maxWidth, Math.max(minWidth, value)) : undefined;
    } catch {
      return undefined;
    }
  }

  function setWidth(width, persist = false) {
    if (!root) return;
    const bounded = Math.min(maxWidth, Math.max(minWidth, width));
    root.style.setProperty('--outline-preview-width', `${bounded}px`);
    if (persist) {
      try {
        window.localStorage.setItem(widthStorageKey, String(Math.round(bounded)));
      } catch {
        // Storage can be unavailable in restricted preview contexts.
      }
    }
  }

  function installResizeHandle() {
    const handle = root?.querySelector('[data-action="resize"]');
    if (!handle || !root) return;

    const beginResize = (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      const right = root.getBoundingClientRect().right;
      root.classList.add('is-resizing');

      const move = (moveEvent) => {
        setWidth(right - moveEvent.clientX);
      };
      const end = () => {
        root.classList.remove('is-resizing');
        setWidth(root.getBoundingClientRect().width, true);
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', end);
        document.removeEventListener('pointercancel', end);
      };

      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', end, { once: true });
      document.addEventListener('pointercancel', end, { once: true });
    };

    handle.addEventListener('pointerdown', beginResize);
    handle.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const amount = event.key === 'ArrowLeft' ? 20 : -20;
      setWidth(root.getBoundingClientRect().width + amount, true);
    });
  }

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
    const storedWidth = readStoredWidth();
    if (storedWidth !== undefined) {
      setWidth(storedWidth);
    }
    document.body.appendChild(root);
    app = window.MarkdownOutline.createOutlineApp(root, {
      mode: 'preview',
      onNavigate: (heading) => {
        heading.element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        window.setTimeout(updateActive, 250);
      }
    });
    installResizeHandle();
  }

  function start() {
    if (started) return;
    if (!document.body || !window.MarkdownOutline) {
      if (!startTimer) {
        startTimer = window.setTimeout(() => {
          startTimer = undefined;
          start();
        }, 50);
      }
      return;
    }
    started = true;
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
