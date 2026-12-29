(() => {
  'use strict';

  const ICONS = {
    collapseAll:
      '<svg class="markdown-outline-svg markdown-outline-svg-fold markdown-outline-fold-icon-collapse" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/></svg>',
    expandAll:
      '<svg class="markdown-outline-svg markdown-outline-svg-fold markdown-outline-fold-icon-expand" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>',
    pin:
      '<svg class="markdown-outline-svg markdown-outline-svg-pin" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
    list:
      '<svg class="markdown-outline-svg markdown-outline-svg-list" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/></svg>',
    triangle:
      '<svg class="markdown-outline-svg markdown-outline-svg-triangle" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8L12 17L21 8"/></svg>'
  };

  const FOLD_DUAL_ICON = `${ICONS.collapseAll}${ICONS.expandAll}`;
  const ACCORDION_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

  function makeKey(heading, index, seen) {
    if (heading.id) {
      return String(heading.id);
    }
    const base = `${heading.level}:${heading.text}`;
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    return `k:${base}#${count}:${index}`;
  }

  function buildTree(headings) {
    const roots = [];
    const stack = [];
    const nodeByKey = new Map();
    const seen = new Map();

    headings.forEach((heading, index) => {
      const key = makeKey(heading, index, seen);
      while (stack.length && stack[stack.length - 1].heading.level >= heading.level) {
        stack.pop();
      }
      const parentKey = stack.length ? stack[stack.length - 1].key : undefined;
      const node = { heading, key, parentKey, children: [] };
      if (stack.length) {
        stack[stack.length - 1].children.push(node);
      } else {
        roots.push(node);
      }
      stack.push(node);
      nodeByKey.set(key, node);
    });

    return { roots, nodeByKey };
  }

  function computeTreeSignature(headings, emptyMessage) {
    if (!headings.length) {
      return `EMPTY:${emptyMessage}`;
    }
    return headings.map((h, i) => `${h.id || i}\t${h.level}\t${h.text}`).join('\n');
  }

  function escapeSelectorValue(value) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(value);
    }
    return String(value).replace(/["\\]/g, '\\$&');
  }

  function createOutlineApp(root, options = {}) {
    const mode = options.mode === 'source' ? 'source' : 'preview';
    const isPreview = mode === 'preview';

    // Suppress transitions during initial construction so initial paint is instant and jump-free.
    root.classList.add('markdown-outline-app', `markdown-outline-${mode}`, 'is-initializing');
    root.innerHTML = `
      <section class="markdown-outline-panel" role="navigation" aria-label="Markdown Outline">
        ${isPreview ? `
          <header class="markdown-outline-header">
            <span class="markdown-outline-title">Outline</span>
            <span class="markdown-outline-actions">
              <button class="markdown-outline-icon-button" data-action="toggle-pin" type="button" aria-pressed="false" aria-label="固定浮窗" title="固定浮窗（未固定时点击外部自动收起）">${ICONS.pin}</button>
              <button class="markdown-outline-icon-button markdown-outline-fold-toggle" data-action="toggle-all" data-state="expanded" type="button" aria-label="全部折叠" title="全部折叠">${FOLD_DUAL_ICON}</button>
              <button class="markdown-outline-icon-button" data-action="toggle-panel" type="button" aria-label="收起目录" title="收起目录">${ICONS.list}</button>
            </span>
          </header>
        ` : ''}
        <div class="markdown-outline-body"></div>
      </section>
      ${isPreview ? `
        <div class="markdown-outline-resize-handle markdown-outline-resize-left" data-action="resize-width" role="separator" aria-orientation="vertical" aria-label="拖动调整目录宽度（双击恢复默认）" tabindex="0"></div>
        <div class="markdown-outline-resize-handle markdown-outline-resize-bottom" data-action="resize-height" role="separator" aria-orientation="horizontal" aria-label="拖动调整目录高度（双击恢复默认）" tabindex="0"></div>
        <div class="markdown-outline-resize-corner" data-action="resize-corner" aria-hidden="true"></div>
        <button class="markdown-outline-pill" data-action="toggle-panel" type="button" aria-label="展开目录" title="展开目录">${ICONS.list}</button>
      ` : ''}
    `;

    const panel = root.querySelector('.markdown-outline-panel');
    const body = root.querySelector('.markdown-outline-body');
    const pinButton = root.querySelector('[data-action="toggle-pin"]');
    const togglePanelButtons = root.querySelectorAll('[data-action="toggle-panel"]');
    const pill = root.querySelector('.markdown-outline-pill');
    const resizeControls = root.querySelectorAll(
      '[data-action="resize-width"], [data-action="resize-height"], [data-action="resize-corner"]'
    );

    const activeAnimations = new WeakMap();
    let pendingRowPress = null;

    const state = {
      headings: [],
      nodes: [],
      nodeByKey: new Map(),
      domByKey: new Map(),
      branchKeys: [],
      collapsed: new Set(Array.isArray(options.initialCollapsed) ? options.initialCollapsed : []),
      activeId: undefined,
      renderedSignature: '',
      emptyMessage: '当前文件没有 Markdown 标题',
      hidden: Boolean(isPreview && options.initialHidden),
      pinned: Boolean(isPreview && options.initialPinned)
    };

    function collectBranchKeys(nodes, result = []) {
      for (const node of nodes) {
        if (node.children.length) {
          result.push(node.key);
          collectBranchKeys(node.children, result);
        }
      }
      return result;
    }

    function isAllCollapsed() {
      return state.branchKeys.length > 0 && state.branchKeys.every((key) => state.collapsed.has(key));
    }

    function updatePinButton() {
      if (!pinButton) {
        return;
      }
      pinButton.classList.toggle('is-active', state.pinned);
      pinButton.setAttribute('aria-pressed', String(state.pinned));
      const label = state.pinned ? '取消固定浮窗' : '固定浮窗（未固定时点击外部自动收起）';
      pinButton.setAttribute('aria-label', label);
      pinButton.setAttribute('title', label);
    }

    function updateToggleAllButtons() {
      const allCollapsed = isAllCollapsed();
      const label = allCollapsed ? '全部展开' : '全部折叠';
      const nextState = allCollapsed ? 'collapsed' : 'expanded';
      root.querySelectorAll('[data-action="toggle-all"]').forEach((btn) => {
        btn.setAttribute('aria-label', label);
        btn.setAttribute('title', label);
        btn.dataset.state = nextState;
        btn.disabled = state.branchKeys.length === 0;
      });
      if (isPreview) {
        root.classList.toggle('is-compact-folded', allCollapsed && state.nodes.length <= 2);
      }
    }

    // Lightweight on-demand WAAPI height+opacity accordion:
    // Zero extra wrapper divs and zero nested CSS Grid layout cost on initial load!
    function setEntryCollapsed(entry, collapsed, animate) {
      const { wrapper, branchButton, childrenEl } = entry;
      const wasCollapsed = wrapper.classList.contains('is-collapsed');
      if (wasCollapsed === collapsed && !activeAnimations.has(childrenEl)) {
        return;
      }

      wrapper.classList.toggle('is-collapsed', collapsed);
      if (branchButton) {
        branchButton.setAttribute('aria-expanded', String(!collapsed));
        branchButton.setAttribute('aria-label', collapsed ? '展开子标题' : '折叠子标题');
      }

      if (!childrenEl) {
        return;
      }

      const running = activeAnimations.get(childrenEl);
      let startHeight = null;
      if (running) {
        startHeight = childrenEl.getBoundingClientRect().height;
        running.cancel();
        activeAnimations.delete(childrenEl);
      }

      const prefersReducedMotion =
        typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      const canAnimate =
        animate
        && !prefersReducedMotion
        && !state.hidden
        && !root.classList.contains('is-initializing')
        && typeof childrenEl.animate === 'function'
        && root.isConnected;

      if (!canAnimate) {
        childrenEl.classList.toggle('is-hidden-children', collapsed);
        childrenEl.style.overflow = '';
        return;
      }

      if (collapsed) {
        const fromHeight = startHeight !== null ? startHeight : childrenEl.offsetHeight;
        if (fromHeight <= 0) {
          childrenEl.classList.add('is-hidden-children');
          return;
        }
        childrenEl.style.overflow = 'hidden';
        const anim = childrenEl.animate(
          [
            { height: `${fromHeight}px`, opacity: 1 },
            { height: '0px', opacity: 0 }
          ],
          { duration: 175, easing: ACCORDION_EASING }
        );
        const finalizeCollapse = () => {
          if (activeAnimations.get(childrenEl) === anim) {
            activeAnimations.delete(childrenEl);
            anim.cancel();
            childrenEl.classList.add('is-hidden-children');
            childrenEl.style.overflow = '';
          }
        };
        activeAnimations.set(childrenEl, anim);
        anim.onfinish = finalizeCollapse;
        window.setTimeout(finalizeCollapse, 195);
        anim.oncancel = () => {
          childrenEl.style.overflow = '';
        };
      } else {
        childrenEl.classList.remove('is-hidden-children');
        const toHeight = childrenEl.offsetHeight;
        if (toHeight <= 0) {
          return;
        }
        const fromHeight = startHeight !== null ? startHeight : 0;
        childrenEl.style.overflow = 'hidden';
        const anim = childrenEl.animate(
          [
            { height: `${fromHeight}px`, opacity: fromHeight > 0 ? 0.6 : 0 },
            { height: `${toHeight}px`, opacity: 1 }
          ],
          { duration: 190, easing: ACCORDION_EASING }
        );
        const finalizeExpand = () => {
          if (activeAnimations.get(childrenEl) === anim) {
            activeAnimations.delete(childrenEl);
            anim.cancel();
            childrenEl.style.overflow = '';
          }
        };
        activeAnimations.set(childrenEl, anim);
        anim.onfinish = finalizeExpand;
        window.setTimeout(finalizeExpand, 210);
        anim.oncancel = () => {
          childrenEl.style.overflow = '';
        };
      }
    }

    function syncCollapseDomState(animate = true, onlyKey = undefined) {
      if (onlyKey) {
        const entry = state.domByKey.get(onlyKey);
        if (entry) {
          setEntryCollapsed(entry, state.collapsed.has(onlyKey), animate);
        }
      } else {
        // When folding/expanding all branches at once, only animate currently visible top-level transitions
        // so deeply nested branches don't schedule redundant simultaneous animations.
        for (const key of state.branchKeys) {
          const entry = state.domByKey.get(key);
          if (!entry) {
            continue;
          }
          const node = state.nodeByKey.get(key);
          const hasCollapsedAncestor = (() => {
            let parentKey = node?.parentKey;
            while (parentKey) {
              const parentEntry = state.domByKey.get(parentKey);
              if (state.collapsed.has(parentKey) || parentEntry?.childrenEl?.classList.contains('is-hidden-children')) {
                return true;
              }
              parentKey = state.nodeByKey.get(parentKey)?.parentKey;
            }
            return false;
          })();
          setEntryCollapsed(entry, state.collapsed.has(key), animate && !hasCollapsedAncestor);
        }
      }
      applyActiveHighlight(false);
      updateToggleAllButtons();
    }

    function resolveVisibleActiveKey(targetId) {
      if (!targetId || !state.nodeByKey.has(targetId)) {
        return undefined;
      }
      const chain = [];
      let cursor = state.nodeByKey.get(targetId);
      while (cursor) {
        chain.push(cursor.key);
        cursor = cursor.parentKey ? state.nodeByKey.get(cursor.parentKey) : undefined;
      }
      chain.reverse();

      let visibleKey = chain[0];
      for (const key of chain) {
        visibleKey = key;
        if (state.collapsed.has(key)) {
          break;
        }
      }
      return visibleKey;
    }

    function scrollRowIntoContainer(row, smooth = true) {
      if (!row || state.hidden || !root.isConnected || !body.clientHeight) {
        return;
      }
      const padding = 10;
      const bodyRect = body.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      if (!bodyRect.height || !rowRect.height) {
        return;
      }
      const topDelta = rowRect.top - bodyRect.top;
      const bottomDelta = rowRect.bottom - bodyRect.bottom;

      let targetTop = null;
      if (topDelta < padding) {
        targetTop = Math.max(0, body.scrollTop + topDelta - padding);
      } else if (bottomDelta > -padding) {
        targetTop = body.scrollTop + bottomDelta + padding;
      }

      if (targetTop !== null) {
        if (smooth && !root.classList.contains('is-initializing') && typeof body.scrollTo === 'function') {
          body.scrollTo({ top: targetTop, behavior: 'smooth' });
        } else {
          body.scrollTop = targetTop;
        }
      }
    }

    function applyActiveHighlight(autoScroll = false) {
      body.querySelectorAll('.markdown-outline-row.is-active').forEach((row) => {
        row.classList.remove('is-active');
      });
      const visibleKey = resolveVisibleActiveKey(state.activeId);
      if (!visibleKey) {
        return;
      }
      const entry = state.domByKey.get(visibleKey);
      const activeRow = entry?.row || body.querySelector(`[data-key="${escapeSelectorValue(visibleKey)}"]`);
      if (activeRow) {
        activeRow.classList.add('is-active');
        if (autoScroll) {
          scrollRowIntoContainer(activeRow, true);
        }
      }
    }

    function notifyCollapsedChange() {
      if (typeof options.onCollapsedChange === 'function') {
        options.onCollapsedChange(Array.from(state.collapsed));
      }
    }

    function toggleBranch(key) {
      if (pendingRowPress) {
        pendingRowPress.handled = true;
      }
      if (state.collapsed.has(key)) {
        state.collapsed.delete(key);
      } else {
        state.collapsed.add(key);
      }
      notifyCollapsedChange();
      syncCollapseDomState(true, key);
    }

    function navigateTo(nodeKey) {
      if (pendingRowPress) {
        pendingRowPress.handled = true;
      }
      const node = state.nodeByKey.get(nodeKey);
      if (node && typeof options.onNavigate === 'function') {
        options.onNavigate(node.heading);
      }
    }

    function toggleAll() {
      if (!state.branchKeys.length) {
        return;
      }
      state.collapsed = isAllCollapsed() ? new Set() : new Set(state.branchKeys);
      notifyCollapsedChange();
      syncCollapseDomState(true);
    }

    function createInlineToggleAllButton() {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'markdown-outline-icon-button markdown-outline-fold-toggle markdown-outline-inline-fold';
      btn.dataset.action = 'toggle-all';
      btn.dataset.state = isAllCollapsed() ? 'collapsed' : 'expanded';
      btn.innerHTML = FOLD_DUAL_ICON;
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        toggleAll();
      });
      return btn;
    }

    function renderNode(node, isFirstSourceRoot = false) {
      const hasChildren = node.children.length > 0;
      const isCollapsed = hasChildren && state.collapsed.has(node.key);

      const wrapper = document.createElement('div');
      wrapper.className = 'markdown-outline-node';
      wrapper.dataset.nodeKey = node.key;
      if (isCollapsed) {
        wrapper.classList.add('is-collapsed');
      }

      const row = document.createElement('div');
      row.className = 'markdown-outline-row';
      row.dataset.key = node.key;
      row.dataset.level = String(node.heading.level);

      let branchButton;
      if (hasChildren) {
        branchButton = document.createElement('button');
        branchButton.type = 'button';
        branchButton.className = 'markdown-outline-branch-button';
        branchButton.innerHTML = ICONS.triangle;
        branchButton.setAttribute('aria-label', isCollapsed ? '展开子标题' : '折叠子标题');
        branchButton.setAttribute('aria-expanded', String(!isCollapsed));
        branchButton.addEventListener('click', (event) => {
          event.stopPropagation();
          toggleBranch(node.key);
        });
        row.appendChild(branchButton);
      } else {
        const spacer = document.createElement('span');
        spacer.className = 'markdown-outline-branch-spacer';
        spacer.setAttribute('aria-hidden', 'true');
        row.appendChild(spacer);
      }

      const textButton = document.createElement('button');
      textButton.type = 'button';
      textButton.className = 'markdown-outline-text-button';
      textButton.textContent = node.heading.text || '(无标题)';
      textButton.addEventListener('click', (event) => {
        event.stopPropagation();
        navigateTo(node.key);
      });
      row.appendChild(textButton);

      row.addEventListener('click', () => navigateTo(node.key));

      if (!isPreview && isFirstSourceRoot) {
        const topRow = document.createElement('div');
        topRow.className = 'markdown-outline-source-top-row';
        topRow.appendChild(row);
        topRow.appendChild(createInlineToggleAllButton());
        wrapper.appendChild(topRow);
      } else {
        wrapper.appendChild(row);
      }

      let childrenEl;
      if (hasChildren) {
        childrenEl = document.createElement('div');
        childrenEl.className = 'markdown-outline-children';
        if (isCollapsed) {
          childrenEl.classList.add('is-hidden-children');
        }
        for (const child of node.children) {
          childrenEl.appendChild(renderNode(child, false));
        }
        wrapper.appendChild(childrenEl);
      }

      state.domByKey.set(node.key, { wrapper, row, branchButton, childrenEl });
      return wrapper;
    }

    function render() {
      const previousScrollTop = root.isConnected ? body.scrollTop : 0;
      state.domByKey.clear();
      body.textContent = '';

      if (!state.headings.length) {
        const empty = document.createElement('div');
        empty.className = 'markdown-outline-empty';
        empty.textContent = state.emptyMessage;
        body.appendChild(empty);
      } else {
        const fragment = document.createDocumentFragment();
        state.nodes.forEach((node, index) => {
          fragment.appendChild(renderNode(node, index === 0));
        });
        body.appendChild(fragment);
      }

      if (previousScrollTop > 0) {
        body.scrollTop = previousScrollTop;
      }
      applyActiveHighlight(false);
      updateToggleAllButtons();
    }

    function applyHiddenState() {
      if (!isPreview) {
        return;
      }
      root.classList.toggle('is-collapsed', state.hidden);
      panel.classList.toggle('is-hidden', state.hidden);
      panel.setAttribute('aria-hidden', String(state.hidden));
      pill?.classList.toggle('is-visible', state.hidden);
      resizeControls.forEach((control) => control.classList.toggle('is-hidden', state.hidden));
    }

    function setPinned(pinned) {
      if (!isPreview) {
        return;
      }
      const next = Boolean(pinned);
      if (state.pinned === next) {
        return;
      }
      state.pinned = next;
      updatePinButton();
      if (typeof options.onPinnedChange === 'function') {
        options.onPinnedChange(state.pinned);
      }
    }

    function togglePin() {
      setPinned(!state.pinned);
    }

    function setHidden(hidden) {
      if (!isPreview) {
        return;
      }
      const next = Boolean(hidden);
      if (state.hidden === next) {
        return;
      }
      state.hidden = next;
      applyHiddenState();
      if (typeof options.onHiddenChange === 'function') {
        options.onHiddenChange(state.hidden);
      }
      if (!state.hidden) {
        applyActiveHighlight(false);
      }
    }

    function togglePanel() {
      setHidden(!state.hidden);
    }

    const headerToggleAll = root.querySelector('.markdown-outline-header [data-action="toggle-all"]');
    headerToggleAll?.addEventListener('click', toggleAll);
    pinButton?.addEventListener('click', togglePin);
    togglePanelButtons.forEach((button) => button.addEventListener('click', togglePanel));

    // Recover fast clicks where a 1-6px pointer micro-slip crosses a row boundary between pointerdown and pointerup
    // (which otherwise causes browser `click` synthesis to target `.markdown-outline-body` and swallow the click).
    body.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) {
        pendingRowPress = null;
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (!target || target.closest('[data-action="toggle-all"]')) {
        pendingRowPress = null;
        return;
      }
      const row = target.closest('.markdown-outline-row');
      if (!row || !row.dataset.key) {
        pendingRowPress = null;
        return;
      }
      pendingRowPress = {
        key: row.dataset.key,
        isBranch: Boolean(target.closest('.markdown-outline-branch-button')),
        startX: event.clientX,
        startY: event.clientY,
        startScrollTop: body.scrollTop,
        time: Date.now(),
        handled: false
      };
    });

    body.addEventListener('click', (event) => {
      const press = pendingRowPress;
      pendingRowPress = null;
      if (!press || press.handled) {
        return;
      }
      if (Date.now() - press.time > 450 || Math.abs(body.scrollTop - press.startScrollTop) > 2) {
        return;
      }
      if (Math.hypot(event.clientX - press.startX, event.clientY - press.startY) <= 7) {
        if (press.isBranch) {
          toggleBranch(press.key);
        } else {
          navigateTo(press.key);
        }
      }
    });

    // Tree keyboard navigation (ArrowUp/Down/Left/Right, Home, End)
    body.addEventListener('keydown', (event) => {
      const targetRow = event.target instanceof Element ? event.target.closest('.markdown-outline-row') : null;
      if (!targetRow) {
        return;
      }
      const currentKey = targetRow.dataset.key;
      if (!currentKey) {
        return;
      }

      const collectVisibleKeys = (nodes, list = []) => {
        for (const node of nodes) {
          list.push(node.key);
          if (node.children.length && !state.collapsed.has(node.key)) {
            collectVisibleKeys(node.children, list);
          }
        }
        return list;
      };

      const focusKey = (key) => {
        const entry = state.domByKey.get(key);
        const btn = entry?.row?.querySelector('.markdown-outline-text-button');
        if (btn) {
          btn.focus();
          scrollRowIntoContainer(entry.row, true);
        }
      };

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
        const visible = collectVisibleKeys(state.nodes);
        if (!visible.length) {
          return;
        }
        event.preventDefault();
        if (event.key === 'Home') {
          focusKey(visible[0]);
          return;
        }
        if (event.key === 'End') {
          focusKey(visible[visible.length - 1]);
          return;
        }
        const idx = visible.indexOf(currentKey);
        const nextIdx = event.key === 'ArrowDown'
          ? Math.min(visible.length - 1, idx + 1)
          : Math.max(0, idx - 1);
        focusKey(visible[nextIdx]);
        return;
      }

      const currentNode = state.nodeByKey.get(currentKey);
      if (!currentNode) {
        return;
      }

      if (event.key === 'ArrowLeft') {
        if (currentNode.children.length && !state.collapsed.has(currentKey)) {
          event.preventDefault();
          toggleBranch(currentKey);
        } else if (currentNode.parentKey) {
          event.preventDefault();
          focusKey(currentNode.parentKey);
        }
        return;
      }

      if (event.key === 'ArrowRight' && currentNode.children.length) {
        event.preventDefault();
        if (state.collapsed.has(currentKey)) {
          toggleBranch(currentKey);
        } else {
          focusKey(currentNode.children[0].key);
        }
      }
    });

    applyHiddenState();
    updatePinButton();
    updateToggleAllButtons();

    let transitionsArmed = false;
    function armTransitions() {
      if (transitionsArmed) {
        return;
      }
      transitionsArmed = true;
      const clearInit = () => root.classList.remove('is-initializing');
      if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
        window.setTimeout(clearInit, 34);
      } else {
        clearInit();
      }
    }

    // If caller didn't ask for manual transition arming, arm automatically after first paint.
    if (!options.deferTransitions) {
      armTransitions();
    }

    function setHeadings(headings, collapsedOverride) {
      const nextHeadings = Array.isArray(headings) ? headings : [];
      const built = buildTree(nextHeadings);
      const nextBranchKeys = collectBranchKeys(built.roots);
      const validBranches = new Set(nextBranchKeys);
      const hasOverride = Array.isArray(collapsedOverride);
      const sourceSet = hasOverride ? collapsedOverride : state.collapsed;
      const nextCollapsed = new Set([...sourceSet].filter((key) => validBranches.has(key)));
      const nextSignature = computeTreeSignature(nextHeadings, state.emptyMessage);

      state.headings = nextHeadings;
      state.nodes = built.roots;
      state.nodeByKey = built.nodeByKey;
      state.branchKeys = nextBranchKeys;
      state.collapsed = nextCollapsed;

      if (nextSignature === state.renderedSignature && (state.domByKey.size > 0 || !nextHeadings.length)) {
        if (hasOverride) {
          syncCollapseDomState(false);
        } else {
          applyActiveHighlight(false);
          updateToggleAllButtons();
        }
        return;
      }

      state.renderedSignature = nextSignature;
      render();
    }

    function setActive(id, autoScroll = true) {
      if (state.activeId === id) {
        return;
      }
      state.activeId = id;
      applyActiveHighlight(autoScroll);
    }

    function setEmpty(message) {
      state.emptyMessage = message || '当前文件没有 Markdown 标题';
      setHeadings([]);
    }

    return {
      setHeadings,
      setActive,
      setEmpty,
      setHidden,
      setPinned,
      toggleAll,
      togglePanel,
      togglePin,
      armTransitions,
      isHidden: () => state.hidden,
      isPinned: () => state.pinned,
      isAllCollapsed,
      getPanelElement: () => panel,
      getBodyElement: () => body
    };
  }

  const exported = { ICONS, buildTree, createOutlineApp };
  if (typeof window !== 'undefined') {
    window.MarkdownOutline = exported;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})();
