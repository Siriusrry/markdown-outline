(() => {
  'use strict';

  // Authentic Lucide icons used by Obsidian:
  // - Collapse All (shown when expanded): `lucide-chevrons-down-up`
  // - Expand All   (shown when all collapsed): `lucide-chevrons-up-down`
  // - Pin          (floating panel pin toggle): `lucide-pin`
  // - List         (floating panel hide & collapsed pill): `lucide-list`
  // - Triangle     (per-branch fold chevron): Obsidian `right-triangle`
  const ICONS = {
    collapseAll:
      '<svg class="markdown-outline-svg markdown-outline-svg-fold" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/></svg>',
    expandAll:
      '<svg class="markdown-outline-svg markdown-outline-svg-fold" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>',
    pin:
      '<svg class="markdown-outline-svg markdown-outline-svg-pin" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
    list:
      '<svg class="markdown-outline-svg markdown-outline-svg-list" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/></svg>',
    triangle:
      '<svg class="markdown-outline-svg markdown-outline-svg-triangle" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8L12 17L21 8"/></svg>'
  };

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

  function escapeSelectorValue(value) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(value);
    }
    return String(value).replace(/["\\]/g, '\\$&');
  }

  function createOutlineApp(root, options = {}) {
    const mode = options.mode === 'source' ? 'source' : 'preview';
    const isPreview = mode === 'preview';

    root.classList.add('markdown-outline-app', `markdown-outline-${mode}`);
    root.innerHTML = `
      <section class="markdown-outline-panel" role="navigation" aria-label="Markdown Outline">
        ${isPreview ? `
          <header class="markdown-outline-header">
            <span class="markdown-outline-title">Outline</span>
            <span class="markdown-outline-actions">
              <button class="markdown-outline-icon-button" data-action="toggle-pin" type="button" aria-pressed="false" aria-label="固定浮窗" title="固定浮窗（未固定时点击外部自动收起）">${ICONS.pin}</button>
              <button class="markdown-outline-icon-button" data-action="toggle-all" type="button" aria-label="全部折叠" title="全部折叠">${ICONS.collapseAll}</button>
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

    const state = {
      headings: [],
      nodes: [],
      nodeByKey: new Map(),
      branchKeys: [],
      collapsed: new Set(Array.isArray(options.initialCollapsed) ? options.initialCollapsed : []),
      activeId: undefined,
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
      const icon = allCollapsed ? ICONS.expandAll : ICONS.collapseAll;
      root.querySelectorAll('[data-action="toggle-all"]').forEach((btn) => {
        btn.innerHTML = icon;
        btn.setAttribute('aria-label', label);
        btn.setAttribute('title', label);
        btn.dataset.state = allCollapsed ? 'collapsed' : 'expanded';
        btn.disabled = state.branchKeys.length === 0;
      });
      if (isPreview) {
        root.classList.toggle('is-compact-folded', allCollapsed && state.nodes.length <= 2);
      }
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

    function scrollRowIntoContainer(row) {
      if (!row || state.hidden || !body.clientHeight) {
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

      if (topDelta < padding) {
        body.scrollTop = Math.max(0, body.scrollTop + topDelta - padding);
      } else if (bottomDelta > -padding) {
        body.scrollTop = body.scrollTop + bottomDelta + padding;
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
      const activeRow = body.querySelector(`[data-key="${escapeSelectorValue(visibleKey)}"]`);
      if (activeRow) {
        activeRow.classList.add('is-active');
        if (autoScroll) {
          scrollRowIntoContainer(activeRow);
        }
      }
    }

    function notifyCollapsedChange() {
      if (typeof options.onCollapsedChange === 'function') {
        options.onCollapsedChange(Array.from(state.collapsed));
      }
    }

    function toggleBranch(key) {
      if (state.collapsed.has(key)) {
        state.collapsed.delete(key);
      } else {
        state.collapsed.add(key);
      }
      notifyCollapsedChange();
      render();
    }

    function navigateTo(heading) {
      if (typeof options.onNavigate === 'function') {
        options.onNavigate(heading);
      }
    }

    function toggleAll() {
      if (!state.branchKeys.length) {
        return;
      }
      state.collapsed = isAllCollapsed() ? new Set() : new Set(state.branchKeys);
      notifyCollapsedChange();
      render();
    }

    function createInlineToggleAllButton() {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'markdown-outline-icon-button markdown-outline-inline-fold';
      btn.dataset.action = 'toggle-all';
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
      if (isCollapsed) {
        wrapper.classList.add('is-collapsed');
      }

      const row = document.createElement('div');
      row.className = 'markdown-outline-row';
      row.dataset.key = node.key;
      row.dataset.level = String(node.heading.level);

      if (hasChildren) {
        const branchButton = document.createElement('button');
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
        navigateTo(node.heading);
      });
      row.appendChild(textButton);

      row.addEventListener('click', () => navigateTo(node.heading));

      // In Source sidebar mode, omit the redundant "Outline" header and place the Collapse All button
      // directly on the same horizontal row as the first top-level heading.
      if (!isPreview && isFirstSourceRoot) {
        const topRow = document.createElement('div');
        topRow.className = 'markdown-outline-source-top-row';
        topRow.appendChild(row);
        topRow.appendChild(createInlineToggleAllButton());
        wrapper.appendChild(topRow);
      } else {
        wrapper.appendChild(row);
      }

      if (hasChildren && !isCollapsed) {
        const children = document.createElement('div');
        children.className = 'markdown-outline-children';
        for (const child of node.children) {
          children.appendChild(renderNode(child, false));
        }
        wrapper.appendChild(children);
      }

      return wrapper;
    }

    function render() {
      const previousScrollTop = body.scrollTop;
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

      body.scrollTop = previousScrollTop;
      applyActiveHighlight(false);
      updateToggleAllButtons();
    }

    function applyHiddenState() {
      if (!isPreview) {
        return;
      }
      root.classList.toggle('is-collapsed', state.hidden);
      panel.classList.toggle('is-hidden', state.hidden);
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
        render();
        applyActiveHighlight(true);
      }
    }

    function togglePanel() {
      setHidden(!state.hidden);
    }

    const headerToggleAll = root.querySelector('.markdown-outline-header [data-action="toggle-all"]');
    headerToggleAll?.addEventListener('click', toggleAll);
    pinButton?.addEventListener('click', togglePin);
    togglePanelButtons.forEach((button) => button.addEventListener('click', togglePanel));

    applyHiddenState();
    updatePinButton();
    updateToggleAllButtons();

    function setHeadings(headings, collapsedOverride) {
      state.headings = Array.isArray(headings) ? headings : [];
      const built = buildTree(state.headings);
      state.nodes = built.roots;
      state.nodeByKey = built.nodeByKey;
      state.branchKeys = collectBranchKeys(state.nodes);

      const validBranches = new Set(state.branchKeys);
      const sourceSet = Array.isArray(collapsedOverride) ? collapsedOverride : state.collapsed;
      state.collapsed = new Set([...sourceSet].filter((key) => validBranches.has(key)));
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
