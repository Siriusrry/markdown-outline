(() => {
  'use strict';

  const collapseAllIcon = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 7 10 3.5 15 7"/><path d="M5 13 10 16.5 15 13"/></svg>';
  const expandAllIcon = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3.5 10 7 15 3.5"/><path d="M5 16.5 10 13 15 16.5"/></svg>';
  const chevronIcon = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7 5 5 5-5 5"/></svg>';
  const closeIcon = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 3.5 16.5 16.5M16.5 3.5 3.5 16.5"/></svg>';
  const listIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></svg>';

  function makeKey(heading, index) {
    return String(heading.id || `${heading.level}:${heading.text}:${heading.line ?? index}`);
  }

  function buildTree(headings) {
    const roots = [];
    const stack = [];
    headings.forEach((heading, index) => {
      const node = { heading, key: makeKey(heading, index), children: [] };
      while (stack.length && stack[stack.length - 1].heading.level >= heading.level) {
        stack.pop();
      }
      if (stack.length) {
        stack[stack.length - 1].children.push(node);
      } else {
        roots.push(node);
      }
      stack.push(node);
    });
    return roots;
  }

  function createOutlineApp(root, options = {}) {
    const mode = options.mode === 'source' ? 'source' : 'preview';
    root.classList.add('markdown-outline-app', `markdown-outline-${mode}`);
    root.innerHTML = `
      <section class="markdown-outline-panel" role="navigation" aria-label="Markdown Outline">
        <header class="markdown-outline-header">
          <span class="markdown-outline-title">Outline</span>
          <span class="markdown-outline-actions">
            <button class="markdown-outline-icon-button" data-action="toggle-all" type="button" aria-label="全部折叠" title="全部折叠">${collapseAllIcon}</button>
            <button class="markdown-outline-icon-button" data-action="toggle-panel" type="button" aria-label="隐藏目录" title="隐藏目录">${closeIcon}</button>
          </span>
        </header>
        <div class="markdown-outline-body"></div>
      </section>
      ${mode === 'preview' ? '<div class="markdown-outline-resize-handle" data-action="resize" role="separator" aria-label="调整目录宽度" tabindex="0"></div>' : ''}
      <button class="markdown-outline-pill" data-action="toggle-panel" type="button" aria-label="显示目录" title="显示目录">${listIcon}</button>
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
      collapsed: new Set(),
      activeId: undefined,
      emptyMessage: '当前文件没有 Markdown 标题',
      hidden: false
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

    function updateToggleAllButton() {
      const keys = collectBranchKeys(state.nodes);
      const allCollapsed = keys.length > 0 && keys.every((key) => state.collapsed.has(key));
      toggleAllButton.innerHTML = allCollapsed ? expandAllIcon : collapseAllIcon;
      toggleAllButton.setAttribute('aria-label', allCollapsed ? '全部展开' : '全部折叠');
      toggleAllButton.setAttribute('title', allCollapsed ? '全部展开' : '全部折叠');
      toggleAllButton.disabled = keys.length === 0;
    }

    function renderNode(node, depth) {
      const wrapper = document.createElement('div');
      wrapper.className = 'markdown-outline-node';
      const row = document.createElement('div');
      row.className = 'markdown-outline-row';
      row.dataset.key = node.key;
      row.style.setProperty('--outline-depth', String(depth));
      row.title = node.heading.text;

      if (node.children.length) {
        const branchButton = document.createElement('button');
        branchButton.type = 'button';
        branchButton.className = 'markdown-outline-branch-button';
        branchButton.innerHTML = chevronIcon;
        branchButton.setAttribute('aria-label', state.collapsed.has(node.key) ? '展开子标题' : '折叠子标题');
        branchButton.setAttribute('aria-expanded', String(!state.collapsed.has(node.key)));
        branchButton.addEventListener('click', (event) => {
          event.stopPropagation();
          if (state.collapsed.has(node.key)) {
            state.collapsed.delete(node.key);
          } else {
            state.collapsed.add(node.key);
          }
          render();
        });
        row.appendChild(branchButton);
      } else {
        const spacer = document.createElement('span');
        spacer.className = 'markdown-outline-branch-spacer';
        row.appendChild(spacer);
      }

      const textButton = document.createElement('button');
      textButton.type = 'button';
      textButton.className = 'markdown-outline-text-button';
      textButton.textContent = node.heading.text || '(无标题)';
      textButton.addEventListener('click', () => {
        if (typeof options.onNavigate === 'function') {
          options.onNavigate(node.heading);
        }
      });
      row.appendChild(textButton);
      wrapper.appendChild(row);

      if (node.children.length) {
        const children = document.createElement('div');
        children.className = 'markdown-outline-children';
        children.hidden = state.collapsed.has(node.key);
        for (const child of node.children) {
          children.appendChild(renderNode(child, depth + 1));
        }
        wrapper.appendChild(children);
      }
      return wrapper;
    }

    function render() {
      body.textContent = '';
      if (!state.headings.length) {
        const empty = document.createElement('div');
        empty.className = 'markdown-outline-empty';
        empty.textContent = state.emptyMessage;
        body.appendChild(empty);
      } else {
        for (const node of state.nodes) {
          body.appendChild(renderNode(node, 0));
        }
      }
      if (state.activeId) {
        const activeRow = body.querySelector(`[data-key="${CSS.escape(state.activeId)}"]`);
        activeRow?.classList.add('is-active');
      }
      updateToggleAllButton();
    }

    function toggleAll() {
      const keys = collectBranchKeys(state.nodes);
      const allCollapsed = keys.length > 0 && keys.every((key) => state.collapsed.has(key));
      state.collapsed = allCollapsed ? new Set() : new Set(keys);
      render();
    }

    function togglePanel() {
      state.hidden = !state.hidden;
      panel.classList.toggle('is-hidden', state.hidden);
      pill.classList.toggle('is-visible', state.hidden);
      if (resizeHandle) {
        resizeHandle.classList.toggle('is-hidden', state.hidden);
      }
      if (!state.hidden) {
        render();
      }
    }

    toggleAllButton.addEventListener('click', toggleAll);
    togglePanelButtons.forEach((button) => button.addEventListener('click', togglePanel));
    pill.addEventListener('click', togglePanel);

    function setHeadings(headings) {
      const previous = state.collapsed;
      state.headings = Array.isArray(headings) ? headings : [];
      state.nodes = buildTree(state.headings);
      state.collapsed = new Set([...previous].filter((key) => collectBranchKeys(state.nodes).includes(key)));
      render();
    }

    function setActive(id) {
      state.activeId = id;
      body.querySelectorAll('.markdown-outline-row.is-active').forEach((row) => row.classList.remove('is-active'));
      if (id) {
        const activeRow = body.querySelector(`[data-key="${CSS.escape(id)}"]`);
        activeRow?.classList.add('is-active');
      }
    }

    function setEmpty(message) {
      state.emptyMessage = message || '当前文件没有 Markdown 标题';
      setHeadings([]);
    }

    return { setHeadings, setActive, setEmpty, toggleAll, togglePanel };
  }

  window.MarkdownOutline = { createOutlineApp };
})();
