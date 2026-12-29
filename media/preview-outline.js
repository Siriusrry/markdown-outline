(() => {
  'use strict';

  const ROOT_ID = 'markdown-outline-floating-root';
  const WIDTH_STORAGE_KEY = 'markdown-outline.preview-width';
  const HEIGHT_STORAGE_KEY = 'markdown-outline.preview-height';
  const HIDDEN_STORAGE_KEY = 'markdown-outline.preview-hidden';
  const PINNED_STORAGE_KEY = 'markdown-outline.preview-pinned';

  const DEFAULT_WIDTH = 272;
  const MIN_WIDTH = 200;
  const MAX_WIDTH = 560;
  const MIN_HEIGHT = 140;
  const MAX_HEIGHT = 960;
  const ACTIVE_OFFSET_PX = 36;
  const STICKY_SCROLL_TOLERANCE_PX = 6;
  const EXTERNAL_SYNC_COOLDOWN_MS = 360;
  const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6';

  const rawWindowScrollTo = window.scrollTo.bind(window);
  const rawWindowScroll = window.scroll.bind(window);

  const ownScriptUrl = (() => {
    if (document.currentScript && document.currentScript.src) {
      return document.currentScript.src;
    }
    const found = Array.from(document.scripts).find((script) =>
      typeof script.src === 'string' && script.src.includes('preview-outline.js')
    );
    return found?.src || '';
  })();
  const navSignalBaseUrl = ownScriptUrl ? new URL('./nav-signal.css', ownScriptUrl).toString() : '';

  let root;
  let app;
  let observer;
  let refreshTimer;
  let startTimer;
  let contentWaitTimer;
  let scrollRafId;
  let cachedHeadings = [];
  let started = false;
  let mountedOnce = false;

  let manualActiveId;
  let stickyClickedId;
  let stickyClickedScrollY = -1;
  let scrollAnimRafId;
  let scrollAnimFallbackTimer;
  let isProgrammaticScroll = false;
  let allowScrollEventThrough = false;
  let suppressExternalSyncUntil = 0;

  let lastPointerX = -1;
  let lastPointerY = -1;
  let lastHandledNavSeq = 0;
  let navProbeCounter = 0;
  let navBlurTimer;
  let navProbing = false;

  function readStoredNumber(key, min, max) {
    try {
      const value = Number.parseFloat(window.localStorage.getItem(key) || '');
      return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined;
    } catch {
      return undefined;
    }
  }

  function readStoredSessionFlag(key, defaultValue = false) {
    try {
      const raw = window.sessionStorage.getItem(key);
      return raw === null ? defaultValue : raw === '1';
    } catch {
      return defaultValue;
    }
  }

  function writeStoredSessionFlag(key, enabled) {
    try {
      window.sessionStorage.setItem(key, enabled ? '1' : '0');
    } catch {
      // Storage may be restricted in sandboxed preview contexts.
    }
  }

  function setWidth(width, persist = false) {
    if (!root) {
      return;
    }
    const maxAllowed = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - 28));
    const bounded = Math.min(maxAllowed, Math.max(MIN_WIDTH, width));
    root.style.setProperty('--outline-preview-width', `${Math.round(bounded)}px`);
    if (persist) {
      try {
        window.localStorage.setItem(WIDTH_STORAGE_KEY, String(Math.round(bounded)));
      } catch {
        // Ignore storage write failure.
      }
    }
  }

  function setHeight(height, persist = false) {
    if (!root) {
      return;
    }
    const panel = app?.getPanelElement();
    const topOffset = panel && root.isConnected ? Math.max(8, panel.getBoundingClientRect().top) : 8;
    const maxAllowed = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, window.innerHeight - topOffset - 12));
    const bounded = Math.min(maxAllowed, Math.max(MIN_HEIGHT, height));
    root.classList.add('has-custom-height');
    root.style.setProperty('--outline-preview-height', `${Math.round(bounded)}px`);
    if (persist) {
      try {
        window.localStorage.setItem(HEIGHT_STORAGE_KEY, String(Math.round(bounded)));
      } catch {
        // Ignore storage write failure.
      }
    }
  }

  function clearCustomHeight() {
    if (!root) {
      return;
    }
    root.classList.remove('has-custom-height');
    root.style.removeProperty('--outline-preview-height');
    try {
      window.localStorage.removeItem(HEIGHT_STORAGE_KEY);
    } catch {
      // Ignore storage write failure.
    }
  }

  function bindDragResize(element, resizeClass, onStart, onDrag, onFinish) {
    if (!element || !root) {
      return;
    }
    element.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();

      const ctx = onStart(event);
      root.classList.add('is-resizing', resizeClass);

      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture may fail on synthetic events.
      }

      const handleMove = (moveEvent) => {
        onDrag(moveEvent, ctx);
      };

      const handleEnd = () => {
        root.classList.remove('is-resizing', resizeClass);
        onFinish(ctx);
        element.removeEventListener('pointermove', handleMove);
        element.removeEventListener('pointerup', handleEnd);
        element.removeEventListener('pointercancel', handleEnd);
      };

      element.addEventListener('pointermove', handleMove);
      element.addEventListener('pointerup', handleEnd);
      element.addEventListener('pointercancel', handleEnd);
    });
  }

  function installResizeHandles() {
    if (!root) {
      return;
    }
    const leftHandle = root.querySelector('[data-action="resize-width"]');
    const bottomHandle = root.querySelector('[data-action="resize-height"]');
    const cornerHandle = root.querySelector('[data-action="resize-corner"]');

    if (leftHandle) {
      leftHandle.addEventListener('dblclick', (event) => {
        event.preventDefault();
        setWidth(DEFAULT_WIDTH, true);
      });
      leftHandle.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
          return;
        }
        event.preventDefault();
        const delta = event.key === 'ArrowLeft' ? 20 : -20;
        setWidth(root.getBoundingClientRect().width + delta, true);
      });
      bindDragResize(
        leftHandle,
        'is-resizing-width',
        () => ({ rightEdge: root.getBoundingClientRect().right }),
        (moveEvent, ctx) => setWidth(ctx.rightEdge - moveEvent.clientX, false),
        () => setWidth(root.getBoundingClientRect().width, true)
      );
    }

    if (bottomHandle) {
      bottomHandle.addEventListener('dblclick', (event) => {
        event.preventDefault();
        clearCustomHeight();
      });
      bottomHandle.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
          return;
        }
        event.preventDefault();
        const panel = app?.getPanelElement();
        if (!panel) {
          return;
        }
        const delta = event.key === 'ArrowDown' ? 24 : -24;
        setHeight(panel.getBoundingClientRect().height + delta, true);
      });
      bindDragResize(
        bottomHandle,
        'is-resizing-height',
        () => {
          const panel = app?.getPanelElement();
          return { topEdge: panel ? panel.getBoundingClientRect().top : root.getBoundingClientRect().top };
        },
        (moveEvent, ctx) => setHeight(moveEvent.clientY - ctx.topEdge, false),
        () => {
          const panel = app?.getPanelElement();
          if (panel) {
            setHeight(panel.getBoundingClientRect().height, true);
          }
        }
      );
    }

    if (cornerHandle) {
      cornerHandle.addEventListener('dblclick', (event) => {
        event.preventDefault();
        setWidth(DEFAULT_WIDTH, true);
        clearCustomHeight();
      });
      bindDragResize(
        cornerHandle,
        'is-resizing-corner',
        () => {
          const panel = app?.getPanelElement();
          return {
            rightEdge: root.getBoundingClientRect().right,
            topEdge: panel ? panel.getBoundingClientRect().top : root.getBoundingClientRect().top
          };
        },
        (moveEvent, ctx) => {
          setWidth(ctx.rightEdge - moveEvent.clientX, false);
          setHeight(moveEvent.clientY - ctx.topEdge, false);
        },
        () => {
          setWidth(root.getBoundingClientRect().width, true);
          const panel = app?.getPanelElement();
          if (panel) {
            setHeight(panel.getBoundingClientRect().height, true);
          }
        }
      );
    }
  }

  function extractHeadingText(element) {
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
    const container = document.querySelector('.markdown-body') || document.body;
    if (!container) {
      return [];
    }
    return Array.from(container.querySelectorAll(HEADING_SELECTOR))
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
        const rawLine = element.getAttribute('data-line');
        const dataLine = rawLine !== null ? Number.parseInt(rawLine, 10) : undefined;
        return {
          id: `p:${baseKey}#${occurrence}`,
          level,
          text,
          occurrence,
          line: Number.isFinite(dataLine) ? dataLine : undefined,
          element
        };
      })
      .filter(Boolean);
  }

  function installProgrammaticScrollGuard() {
    // Block VS Code built-in `index.js` `updateView` -> `window.scroll(x, o)` echo from snapping back
    // an in-flight or just-landed Outline chapter jump.
    window.scroll = function patchedScroll(...args) {
      if (isProgrammaticScroll || Date.now() < suppressExternalSyncUntil) {
        return;
      }
      rawWindowScroll(...args);
    };

    window.scrollTo = function patchedScrollTo(...args) {
      if (isProgrammaticScroll || Date.now() < suppressExternalSyncUntil) {
        return;
      }
      rawWindowScrollTo(...args);
    };
  }

  function cancelProgrammaticScroll(clearSticky = false) {
    if (scrollAnimRafId) {
      window.cancelAnimationFrame(scrollAnimRafId);
      scrollAnimRafId = undefined;
    }
    if (scrollAnimFallbackTimer) {
      window.clearTimeout(scrollAnimFallbackTimer);
      scrollAnimFallbackTimer = undefined;
    }
    isProgrammaticScroll = false;
    allowScrollEventThrough = false;
    manualActiveId = undefined;
    if (clearSticky) {
      suppressExternalSyncUntil = 0;
      stickyClickedId = undefined;
      stickyClickedScrollY = -1;
    }
  }

  function getMaxScrollY() {
    const docEl = document.documentElement;
    const bodyEl = document.body;
    const scrollHeight = Math.max(docEl?.scrollHeight || 0, bodyEl?.scrollHeight || 0);
    return Math.max(0, scrollHeight - window.innerHeight);
  }

  function getHeadingTargetScrollY(element) {
    const rawTarget = element.getBoundingClientRect().top + window.scrollY;
    return Math.max(0, Math.min(getMaxScrollY(), rawTarget));
  }

  function notifyFinalScrollPosition() {
    allowScrollEventThrough = true;
    try {
      window.dispatchEvent(new Event('scroll'));
    } finally {
      allowScrollEventThrough = false;
    }
  }

  function scrollToHeadingItem(heading) {
    if (!heading || !heading.element) {
      return;
    }

    cancelProgrammaticScroll(false);
    manualActiveId = heading.id;
    stickyClickedId = heading.id;
    stickyClickedScrollY = window.scrollY;
    app?.setActive(heading.id);

    const startY = window.scrollY;
    const initialTargetY = getHeadingTargetScrollY(heading.element);
    const initialDistance = Math.abs(initialTargetY - startY);

    const prefersReducedMotion =
      typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion || initialDistance <= 1) {
      suppressExternalSyncUntil = Date.now() + EXTERNAL_SYNC_COOLDOWN_MS;
      allowScrollEventThrough = true;
      rawWindowScrollTo(window.scrollX, initialTargetY);
      allowScrollEventThrough = false;
      stickyClickedScrollY = window.scrollY;
      manualActiveId = undefined;
      if (initialDistance <= 1) {
        notifyFinalScrollPosition();
      }
      scheduleUpdateActive();
      return;
    }

    isProgrammaticScroll = true;
    suppressExternalSyncUntil = Date.now() + 1200;
    const durationMs = Math.min(260, Math.max(150, Math.round(130 + Math.sqrt(initialDistance) * 2.2)));
    const startTime = performance.now();

    const finishAnimation = () => {
      if (!isProgrammaticScroll) {
        return;
      }
      if (scrollAnimRafId) {
        window.cancelAnimationFrame(scrollAnimRafId);
        scrollAnimRafId = undefined;
      }
      if (scrollAnimFallbackTimer) {
        window.clearTimeout(scrollAnimFallbackTimer);
        scrollAnimFallbackTimer = undefined;
      }
      isProgrammaticScroll = false;
      suppressExternalSyncUntil = Date.now() + EXTERNAL_SYNC_COOLDOWN_MS;
      if (heading.element.isConnected) {
        const liveTargetY = getHeadingTargetScrollY(heading.element);
        const prevY = window.scrollY;
        allowScrollEventThrough = true;
        rawWindowScrollTo(window.scrollX, liveTargetY);
        allowScrollEventThrough = false;
        stickyClickedScrollY = window.scrollY;
        if (Math.abs(window.scrollY - prevY) < 0.5) {
          notifyFinalScrollPosition();
        }
      }
      manualActiveId = undefined;
      scheduleUpdateActive();
    };

    const step = (now) => {
      if (!isProgrammaticScroll || !heading.element.isConnected) {
        finishAnimation();
        return;
      }

      const elapsed = Math.max(0, now - startTime);
      const t = Math.min(1, elapsed / durationMs);
      if (t >= 1) {
        finishAnimation();
        return;
      }

      const eased = 1 - Math.pow(1 - t, 3);
      const liveTargetY = getHeadingTargetScrollY(heading.element);
      const nextY = startY + (liveTargetY - startY) * eased;

      rawWindowScrollTo(window.scrollX, nextY);
      stickyClickedScrollY = window.scrollY;
      scrollAnimRafId = window.requestAnimationFrame(step);
    };

    scrollAnimRafId = window.requestAnimationFrame(step);
    scrollAnimFallbackTimer = window.setTimeout(finishAnimation, durationMs + 80);
  }

  function computeActiveId() {
    if (!cachedHeadings.length) {
      return undefined;
    }
    if (manualActiveId && cachedHeadings.some((item) => item.id === manualActiveId)) {
      return manualActiveId;
    }

    if (stickyClickedId) {
      const sticky = cachedHeadings.find((item) => item.id === stickyClickedId);
      if (
        sticky
        && sticky.element.isConnected
        && Math.abs(window.scrollY - stickyClickedScrollY) <= STICKY_SCROLL_TOLERANCE_PX
      ) {
        return sticky.id;
      }
      stickyClickedId = undefined;
      stickyClickedScrollY = -1;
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

  function handleWindowScrollCapture(event) {
    if (isProgrammaticScroll && !allowScrollEventThrough) {
      // Suppress VS Code built-in `index.js` from posting intermediate `revealLine` messages mid-flight,
      // eliminating the 200ms Extension Host `updateView` snap-back loop.
      event.stopImmediatePropagation();
      return;
    }
    scheduleUpdateActive();
  }

  function trackPointerPosition(event) {
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
  }

  function handleGlobalWheel(event) {
    const hasScrollDelta = event.deltaY !== 0 || event.deltaX !== 0;

    if (!app || app.isHidden() || !root || !root.isConnected) {
      if (hasScrollDelta) {
        cancelProgrammaticScroll(true);
      }
      return;
    }
    const panel = app.getPanelElement();
    const body = app.getBodyElement();
    if (!panel || !body) {
      return;
    }

    const rect = panel.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }

    const hasEventCoords =
      Number.isFinite(event.clientX)
      && Number.isFinite(event.clientY)
      && (event.clientX !== 0 || event.clientY !== 0);
    const px = hasEventCoords ? event.clientX : lastPointerX;
    const py = hasEventCoords ? event.clientY : lastPointerY;

    const pointerInsidePanel = px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom;
    const targetInsidePanel = event.target instanceof Node && panel.contains(event.target);

    if (!pointerInsidePanel && !targetInsidePanel) {
      // Ignore macOS trackpad zero-delta finger-rest phase events so clicked parent headings stay sticky.
      if (hasScrollDelta) {
        cancelProgrammaticScroll(true);
      }
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    let dy = event.deltaY;
    if (event.deltaMode === 1) {
      dy *= 16;
    } else if (event.deltaMode === 2) {
      dy *= Math.max(80, body.clientHeight - 24);
    }
    if (dy !== 0) {
      body.scrollTop += dy;
    }
  }

  function handleOutsidePointerDown(event) {
    if (root && event.target instanceof Node && root.contains(event.target)) {
      return;
    }
    cancelProgrammaticScroll(false);
    if (!app || app.isHidden() || app.isPinned() || !root) {
      return;
    }
    app.setHidden(true);
  }

  function handleDocumentKeyDown(event) {
    if (event.key === 'Escape' && app && !app.isHidden() && !app.isPinned()) {
      app.setHidden(true);
      return;
    }
    if (
      event.key === 'PageDown'
      || event.key === 'PageUp'
      || event.key === 'Home'
      || event.key === 'End'
      || ((event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === ' ')
        && !(root && event.target instanceof Node && root.contains(event.target)))
    ) {
      cancelProgrammaticScroll(true);
    }
  }

  function getPreviewSourceInfo() {
    const meta = document.getElementById('vscode-markdown-preview-data');
    const rawSettings = meta?.getAttribute('data-settings');
    if (rawSettings) {
      try {
        const parsed = JSON.parse(rawSettings);
        if (typeof parsed.source === 'string') {
          const fileName = decodeURIComponent(parsed.source.split(/[\\/]/).pop() || '');
          return { uri: parsed.source, fileName };
        }
      } catch {
        // Ignore malformed preview metadata.
      }
    }
    const baseHref = document.querySelector('base')?.getAttribute('href') || '';
    const fallbackName = decodeURIComponent(baseHref.split(/[\\/]/).pop() || '');
    return { uri: '', fileName: fallbackName };
  }

  function applyNavigationSignal(signal) {
    if (!signal || typeof signal !== 'object') {
      return;
    }
    if (!Number.isFinite(signal.seq) || signal.seq <= lastHandledNavSeq) {
      return;
    }
    if (Number.isFinite(signal.ts) && Math.abs(Date.now() - signal.ts) > 8000) {
      lastHandledNavSeq = signal.seq;
      return;
    }

    const sourceInfo = getPreviewSourceInfo();
    if (sourceInfo.uri && signal.uri && sourceInfo.uri !== signal.uri) {
      return;
    }
    if (!sourceInfo.uri && sourceInfo.fileName && signal.fileName && sourceInfo.fileName !== signal.fileName) {
      return;
    }

    lastHandledNavSeq = signal.seq;
    if (!cachedHeadings.length) {
      cachedHeadings = collectHeadings();
    }

    let target =
      cachedHeadings.find(
        (h) =>
          h.level === signal.level
          && h.text === signal.text
          && h.occurrence === (signal.occurrence || 1)
      )
      || (Number.isFinite(signal.line)
        ? cachedHeadings.find((h) => h.line === signal.line)
        : undefined)
      || cachedHeadings.find((h) => h.text === signal.text);

    if (!target && Number.isFinite(signal.line) && cachedHeadings.length) {
      let bestDist = Infinity;
      for (const h of cachedHeadings) {
        if (Number.isFinite(h.line)) {
          const dist = Math.abs(h.line - signal.line);
          if (dist < bestDist) {
            bestDist = dist;
            target = h;
          }
        }
      }
    }

    if (target) {
      scrollToHeadingItem(target);
    }
  }

  function probeNavigationSignal() {
    if (!navSignalBaseUrl || navProbing || document.visibilityState === 'hidden') {
      return;
    }
    navProbing = true;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    navProbeCounter += 1;
    link.href = `${navSignalBaseUrl}?t=${Date.now()}-${navProbeCounter}`;

    const cleanup = () => {
      navProbing = false;
      link.remove();
    };

    link.addEventListener('load', () => {
      try {
        const targetEl = root || document.documentElement;
        const raw = window.getComputedStyle(targetEl).getPropertyValue('--markdown-outline-nav').trim();
        if (raw && raw !== '""' && raw !== "''") {
          const unquoted = JSON.parse(raw);
          const signal = typeof unquoted === 'string' ? JSON.parse(unquoted) : unquoted;
          applyNavigationSignal(signal);
        }
      } catch {
        // Ignore parse errors for empty/default signal values.
      } finally {
        cleanup();
      }
    }, { once: true });

    link.addEventListener('error', cleanup, { once: true });
    (document.head || document.documentElement).appendChild(link);
  }

  function scheduleSingleBlurNavProbe() {
    if (!navSignalBaseUrl) {
      return;
    }
    if (navBlurTimer) {
      window.clearTimeout(navBlurTimer);
    }
    navBlurTimer = window.setTimeout(() => {
      navBlurTimer = undefined;
      probeNavigationSignal();
    }, 120);
  }

  // Check if VS Code's `index.js` has injected `<div class="markdown-body">` yet.
  // Because `previewScripts` use `<script async>`, waiting until `.markdown-body` is present prevents
  // painting a transient 80px empty box that violently snaps open 100ms later!
  function isPreviewBodyReady() {
    if (document.querySelector('.markdown-body')) {
      return true;
    }
    const meta = document.getElementById('vscode-markdown-preview-data');
    if (meta && meta.hasAttribute('data-initial-md-content')) {
      return false;
    }
    return Boolean(document.body);
  }

  // Atomic read-then-write mount: measure headings FIRST, construct & populate full outline tree OFF-DOM,
  // then append `root` once so the browser renders the complete outline in a single frame with zero layout thrash.
  function refresh() {
    if (!document.body) {
      return;
    }

    if (contentWaitTimer) {
      window.clearTimeout(contentWaitTimer);
      contentWaitTimer = undefined;
    }

    // 1. Read phase (before any DOM writes)
    cachedHeadings = collectHeadings();
    const activeId = computeActiveId();

    // 2. Write phase
    if (!root || !app) {
      document.getElementById(ROOT_ID)?.remove();
      root = document.createElement('div');
      root.id = ROOT_ID;
      root.className = 'markdown-outline-host markdown-outline-preview';

      app = window.MarkdownOutline.createOutlineApp(root, {
        mode: 'preview',
        deferTransitions: true,
        initialHidden: readStoredSessionFlag(HIDDEN_STORAGE_KEY, false),
        initialPinned: readStoredSessionFlag(PINNED_STORAGE_KEY, false),
        onHiddenChange: (hidden) => writeStoredSessionFlag(HIDDEN_STORAGE_KEY, hidden),
        onPinnedChange: (pinned) => writeStoredSessionFlag(PINNED_STORAGE_KEY, pinned),
        onNavigate: scrollToHeadingItem
      });

      const storedWidth = readStoredNumber(WIDTH_STORAGE_KEY, MIN_WIDTH, MAX_WIDTH);
      if (storedWidth !== undefined) {
        setWidth(storedWidth, false);
      }
      const storedHeight = readStoredNumber(HEIGHT_STORAGE_KEY, MIN_HEIGHT, MAX_HEIGHT);
      if (storedHeight !== undefined) {
        setHeight(storedHeight, false);
      }

      // Populate full heading tree & active state OFF-DOM before attaching to document.body!
      app.setHeadings(cachedHeadings);
      app.setActive(activeId, false);
      installResizeHandles();

      document.body.appendChild(root);
      mountedOnce = true;
      app.armTransitions();
      return;
    }

    if (!root.isConnected) {
      document.body.appendChild(root);
    }
    app.setHeadings(cachedHeadings);
    app.setActive(activeId);
  }

  function scheduleRefresh() {
    if (!mountedOnce) {
      refresh();
      return;
    }
    if (refreshTimer) {
      return;
    }
    refreshTimer = window.setTimeout(() => {
      refreshTimer = undefined;
      refresh();
    }, 50);
  }

  function nodeTouchesHeading(node) {
    if (!(node instanceof Element)) {
      return false;
    }
    if (/^H[1-6]$/.test(node.tagName) || node.classList.contains('markdown-body')) {
      return true;
    }
    return Boolean(node.closest(HEADING_SELECTOR) || node.querySelector(HEADING_SELECTOR));
  }

  function mutationAffectsHeadings(records) {
    if (!mountedOnce) {
      return isPreviewBodyReady();
    }
    if (root && !root.isConnected) {
      return true;
    }
    for (const record of records) {
      const target = record.target;
      if (!target || target === document.head || (root && (target === root || root.contains(target)))) {
        continue;
      }
      if (record.type === 'characterData') {
        if (target.parentElement?.closest(HEADING_SELECTOR)) {
          return true;
        }
        continue;
      }
      for (const added of record.addedNodes) {
        if (nodeTouchesHeading(added)) {
          return true;
        }
      }
      for (const removed of record.removedNodes) {
        if (nodeTouchesHeading(removed)) {
          return true;
        }
      }
    }
    return false;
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
        }, 16);
      }
      return;
    }

    started = true;
    installProgrammaticScrollGuard();

    window.addEventListener('pointermove', trackPointerPosition, { capture: true, passive: true });
    window.addEventListener('mousemove', trackPointerPosition, { capture: true, passive: true });
    window.addEventListener('wheel', handleGlobalWheel, { capture: true, passive: false });
    window.addEventListener('touchstart', () => cancelProgrammaticScroll(false), { capture: true, passive: true });
    document.addEventListener('pointerdown', handleOutsidePointerDown, { capture: true });
    document.addEventListener('keydown', handleDocumentKeyDown);

    window.addEventListener('scroll', handleWindowScrollCapture, { capture: true, passive: true });
    window.addEventListener('resize', scheduleUpdateActive, { passive: true });
    window.addEventListener('vscode.markdown.updateContent', scheduleRefresh);

    window.addEventListener('focus', probeNavigationSignal);
    window.addEventListener('blur', scheduleSingleBlurNavProbe);

    observer = new MutationObserver((records) => {
      if (mutationAffectsHeadings(records)) {
        scheduleRefresh();
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

    if (isPreviewBodyReady()) {
      refresh();
    } else {
      // Fallback safety timer in case an empty/non-standard preview never injects `.markdown-body`.
      contentWaitTimer = window.setTimeout(() => {
        contentWaitTimer = undefined;
        if (!mountedOnce) {
          refresh();
        }
      }, 220);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
