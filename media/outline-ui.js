(() => {
  'use strict';

  // Exact Lucide icons used by Obsidian's Outline view:
  // - Collapse All (shown when expanded): `lucide-chevrons-down-up` (inward vertical chevrons)
  // - Expand All   (shown when all collapsed): `lucide-chevrons-up-down` (outward vertical chevrons)
  // - Outline Toggle (shown on both header hide button and collapsed pill): `lucide-list`
  // - Branch Chevron (per-item fold triangle): Obsidian `right-triangle`
  const ICONS = {
    collapseAll:
      '<svg class="markdown-outline-svg markdown-outline-svg-fold" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/></svg>',
    expandAll:
      '<svg class="markdown-outline-svg markdown-outline-svg-fold" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>',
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
        <header class="markdown-outline-header">
          <span class="markdown-outline-title">Outline</span>
          <span class="markdown-outline-actions">
            <button class="markdown-outline-icon-button" data-action="toggle-all" type="button" aria-label="全部折叠" title="全部折叠">${ICONS.collapseAll}</button>
            ${isPreview ? `<button class="markdown-outline-icon-button" data-action="toggle-panel" type="button" aria-label="收起目录" title="收起目录">${ICONS.list}</button>` : ''}
          </span>
        </header>
        <div class="markdown-outline-body"></div>
      </section>
      ${isPreview ? '<div class="markdown-outline-resize-handle" data-action="resize" role="separator" aria-label="拖动调整目录宽度（双击恢复默认）" tabindex="0"></div>' : ''}
      ${isPreview ? `<button class="markdown-outline-pill" data-action="toggle-panel" type="button" aria-label="展开目录" title="展开目录">${ICONS.list}</button>` : ''}
    `;

    const panel = root.querySelector('.markdown-outline-panel');
    const body = root.querySelector('.markdown-outline-body');
    const toggleAllButton = root.querySelector('[data-action="toggle-all"]');
    const togglePanelButtons = root.querySelectorAll('[data-action="toggle-panel"]');
    const pill = root.querySelector('.markdown-outline-pill');
    const resizeHandle = root.querySelector('[data-action="resize"]');

    const state = {
      headings: [],
      nodes: [],
      nodeByKey: new Map(),
      branchKeys: [],
      collapsed: new Set(Array.isArray(options.initialCollapsed) ? options.initialCollapsed : []),
      activeId: undefined,
      emptyMessage: '当前文件没有 Markdown 标题',
      hidden: Boolean(isPreview && options.initialHidden)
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

    function updateToggleAllButton() {
      const allCollapsed = isAllCollapsed();
      toggleAllButton.innerHTML = allCollapsed ? ICONS.expandAll : ICONS.collapseAll;
      const label = allCollapsed ? '全部展开' : '全部折叠';
      toggleAllButton.setAttribute('aria-label', label);
      toggleAllButton.setAttribute('title', label);
      toggleAllButton.dataset.state = allCollapsed ? 'collapsed' : 'expanded';
      toggleAllButton.disabled = state.branchKeys.length === 0;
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
      const rowTop = row.offsetTop;
      const rowBottom = rowTop + row.offsetHeight;
      const viewTop = body.scrollTop;
      const viewBottom = viewTop + body.clientHeight;

      if (rowTop < viewTop + padding) {
        body.scrollTop = Math.max(0, rowTop - padding);
      } else if (rowBottom > viewBottom - padding) {
        body.scrollTop = rowBottom - body.clientHeight + padding;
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

    function renderNode(node) {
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
      wrapper.appendChild(row);

      if (hasChildren && !isCollapsed) {
        const children = document.createElement('div');
        children.className = 'markdown-outline-children';
        for (const child of node.children) {
          children.appendChild(renderNode(child));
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
        for (const node of state.nodes) {
          fragment.appendChild(renderNode(node));
        }
        body.appendChild(fragment);
      }

      body.scrollTop = previousScrollTop;
      applyActiveHighlight(false);
      updateToggleAllButton();
    }

    function applyHiddenState() {
      if (!isPreview) {
        return;
      }
      root.classList.toggle('is-collapsed', state.hidden);
      panel.classList.toggle('is-hidden', state.hidden);
      pill?.classList.toggle('is-visible', state.hidden);
      resizeHandle?.classList.toggle('is-hidden', state.hidden);
    }

    function toggleAll() {
      if (!state.branchKeys.length) {
        return;
      }
      state.collapsed = isAllCollapsed() ? new Set() : new Set(state.branchKeys);
      notifyCollapsedChange();
      render();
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

    toggleAllButton.addEventListener('click', toggleAll);
    togglePanelButtons.forEach((button) => button.addEventListener('click', togglePanel));

    applyHiddenState();
    updateToggleAllButton();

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
      toggleAll,
      togglePanel,
      isHidden: () => state.hidden,
      isAllCollapsed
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
