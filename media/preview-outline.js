(() => {
  'use strict';

  const ROOT_ID = 'markdown-outline-floating-root';
  const WIDTH_STORAGE_KEY = 'markdown-outline.preview-width';
  const HIDDEN_STORAGE_KEY = 'markdown-outline.preview-hidden';
  const DEFAULT_WIDTH = 272;
  const MIN_WIDTH = 200;
  const MAX_WIDTH = 560;
  const ACTIVE_OFFSET_PX = 120;

  let root;
  let app;
  let observer;
  let refreshTimer;
  let startTimer;
  let scrollRafId;
  let manualLockTimer;
  let manualActiveId;
  let cachedHeadings = [];
  let started = false;

  function readStoredWidth() {
    try {
      const value = Number.parseFloat(window.localStorage.getItem(WIDTH_STORAGE_KEY) || '');
      return Number.isFinite(value) ? Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value)) : undefined;
    } catch {
      return undefined;
    }
  }

  function readStoredHidden() {
    try {
      return window.sessionStorage.getItem(HIDDEN_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  function writeStoredHidden(hidden) {
    try {
      window.sessionStorage.setItem(HIDDEN_STORAGE_KEY, hidden ? '1' : '0');
    } catch {
      // Storage may be restricted in sandboxed preview contexts.
    }
  }

  function setWidth(width, persist = false) {
    if (!root) {
      return;
    }
    const bounded = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width));
    root.style.setProperty('--outline-preview-width', `${Math.round(bounded)}px`);
    if (persist) {
      try {
        window.localStorage.setItem(WIDTH_STORAGE_KEY, String(Math.round(bounded)));
      } catch {
        // Ignore storage write failure.
      }
    }
  }

  function installResizeHandle() {
    const handle = root?.querySelector('[data-action="resize"]');
    if (!handle || !root) {
      return;
    }

    handle.addEventListener('dblclick', (event) => {
      event.preventDefault();
      setWidth(DEFAULT_WIDTH, true);
    });

    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) {
        return;
      }
      event.preventDefault();
      const rightEdge = root.getBoundingClientRect().right;
      root.classList.add('is-resizing');

      try {
        handle.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture can fail for synthetic events.
      }

      const onMove = (moveEvent) => {
        setWidth(rightEdge - moveEvent.clientX, false);
      };

      const onEnd = () => {
        root.classList.remove('is-resizing');
        setWidth(root.getBoundingClientRect().width, true);
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onEnd);
        handle.removeEventListener('pointercancel', onEnd);
      };

      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onEnd);
      handle.addEventListener('pointercancel', onEnd);
    });

    handle.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
        return;
      }
      event.preventDefault();
      const delta = event.key === 'ArrowLeft' ? 20 : -20;
      setWidth(root.getBoundingClientRect().width + delta, true);
    });
  }

  function extractHeadingText(element) {
    // Avoid duplicated math text from KaTeX/MathJax assistive MathML and strip permalink anchor glyphs.
    if (!element.querySelector('.katex-mathml, .MJX_Assistive_MathML, mjx-assistive-mml, .header-anchor, a.anchor')) {
      return (element.textContent || '').replace(/\s+/g, ' ').trim();
    }
    const clone = element.cloneNode(true);
    clone
      .querySelectorAll('.katex-mathml, .MJX_Assistive_MathML, mjx-assistive-mml, .header-anchor, a.anchor')
      .forEach((ignored) => ignored.remove());
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function collectHeadings() {
    const seen = new Map();
    return Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'))
      .filter((element) => !root || !root.contains(element))
      .map((element) => {
        const level = Number(element.tagName.slice(1));
        const text = extractHeadingText(element);
        if (!text) {
          return null;
        }
        const baseKey = `${level}:${text}`;
        const occurrence = (seen.get(baseKey) || 0) + 1;
        seen.set(baseKey, occurrence);
        return {
          id: `p:${baseKey}#${occurrence}`,
          level,
          text,
          element
        };
      })
      .filter(Boolean);
  }

  function computeActiveId() {
    if (!cachedHeadings.length) {
      return undefined;
    }
    if (manualActiveId && cachedHeadings.some((item) => item.id === manualActiveId)) {
      return manualActiveId;
    }

    let active = cachedHeadings[0];
    let foundPassed = false;

    for (const heading of cachedHeadings) {
      if (!heading.element.isConnected) {
        continue;
      }
      const top = heading.element.getBoundingClientRect().top;
      if (top <= ACTIVE_OFFSET_PX) {
        active = heading;
        foundPassed = true;
      } else {
        break;
      }
    }

    // If near the very bottom of the document and the last heading cannot scroll up to ACTIVE_OFFSET_PX:
    const docEl = document.documentElement;
    const atBottom = window.innerHeight + window.scrollY >= docEl.scrollHeight - 12;
    if (atBottom) {
      for (let i = cachedHeadings.length - 1; i >= 0; i -= 1) {
        const rect = cachedHeadings[i].element.getBoundingClientRect();
        if (rect.top >= 0 && rect.bottom <= window.innerHeight) {
          return cachedHeadings[i].id;
        }
      }
    }

    return foundPassed ? active?.id : (window.scrollY <= 16 ? cachedHeadings[0]?.id : active?.id);
  }

  function updateActive() {
    app?.setActive(computeActiveId());
  }

  function scheduleUpdateActive() {
    if (scrollRafId) {
      return;
    }
    scrollRafId = window.requestAnimationFrame(() => {
      scrollRafId = undefined;
      updateActive();
    });
  }

  function ensureMounted() {
    if (!document.body) {
      return false;
    }
    if (root && app) {
      if (!root.isConnected) {
        document.body.appendChild(root);
      }
      return true;
    }

    document.getElementById(ROOT_ID)?.remove();
    root = document.createElement('div');
    root.id = ROOT_ID;
    root.className = 'markdown-outline-host markdown-outline-preview';

    const storedWidth = readStoredWidth();
    if (storedWidth !== undefined) {
      setWidth(storedWidth, false);
    }

    document.body.appendChild(root);
    app = window.MarkdownOutline.createOutlineApp(root, {
      mode: 'preview',
      initialHidden: readStoredHidden(),
      onHiddenChange: writeStoredHidden,
      onNavigate: (heading) => {
        manualActiveId = heading.id;
        app?.setActive(heading.id);
        if (manualLockTimer) {
          window.clearTimeout(manualLockTimer);
        }
        heading.element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        manualLockTimer = window.setTimeout(() => {
          manualLockTimer = undefined;
          manualActiveId = undefined;
          scheduleUpdateActive();
        }, 420);
      }
    });
    installResizeHandle();
    return true;
  }

  function refresh() {
    if (!ensureMounted()) {
      return;
    }
    cachedHeadings = collectHeadings();
    app?.setHeadings(cachedHeadings);
    updateActive();
  }

  function scheduleRefresh() {
    if (refreshTimer) {
      return;
    }
    refreshTimer = window.setTimeout(() => {
      refreshTimer = undefined;
      refresh();
    }, 60);
  }

  function start() {
    if (started) {
      return;
    }
    if (!document.body || !window.MarkdownOutline) {
      if (!startTimer) {
        startTimer = window.setTimeout(() => {
          startTimer = undefined;
          start();
        }, 40);
      }
      return;
    }

    started = true;
    refresh();

    window.addEventListener('scroll', scheduleUpdateActive, { passive: true });
    window.addEventListener('resize', scheduleUpdateActive, { passive: true });
    window.addEventListener('vscode.markdown.updateContent', scheduleRefresh);

    observer = new MutationObserver((records) => {
      const externalChange = records.some(
        (record) => !root || (!root.contains(record.target) && record.target !== root)
      );
      if (externalChange || (root && !root.isConnected)) {
        scheduleRefresh();
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
