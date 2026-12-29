import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import { MarkdownHeading, parseMarkdownHeadings } from './headingParser';

interface NavigateMessage {
  type: 'navigate';
  line: number;
  column?: number;
  level?: number;
  text?: string;
  occurrence?: number;
}

interface ReadyMessage {
  type: 'ready';
}

type SourceViewMessage = NavigateMessage | ReadyMessage;

const MARKDOWN_EXT_PATTERN = /\.(?:md|markdown|mdown|mkdn|mkd|mdwn|mdx)$/i;
const PREVIEW_PREFIX_PATTERN = /^(?:\[(?:Preview|预览|預覽)\]\s*|(?:Preview|预览|預覽)\s+)/i;

const FOCUS_GROUP_COMMANDS: Partial<Record<vscode.ViewColumn, string>> = {
  [vscode.ViewColumn.One]: 'workbench.action.focusFirstEditorGroup',
  [vscode.ViewColumn.Two]: 'workbench.action.focusSecondEditorGroup',
  [vscode.ViewColumn.Three]: 'workbench.action.focusThirdEditorGroup',
  [vscode.ViewColumn.Four]: 'workbench.action.focusFourthEditorGroup',
  [vscode.ViewColumn.Five]: 'workbench.action.focusFifthEditorGroup',
  [vscode.ViewColumn.Six]: 'workbench.action.focusSixthEditorGroup',
  [vscode.ViewColumn.Seven]: 'workbench.action.focusSeventhEditorGroup',
  [vscode.ViewColumn.Eight]: 'workbench.action.focusEighthEditorGroup'
};

function getBaseName(fsPathOrUriPath: string): string {
  return fsPathOrUriPath.split(/[\\/]/).pop() ?? '';
}

function escapeGlobSegment(name: string): string {
  return name.replace(/[*?[\]{}]/g, '\\$&');
}

function isMarkdownLanguage(languageId: string): boolean {
  return languageId === 'markdown' || languageId === 'mdx';
}

export class SourceOutlineView implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined;
  private ready = false;
  private pendingRefresh = false;
  private currentUri: vscode.Uri | undefined;
  private currentHeadings: MarkdownHeading[] = [];
  private readonly headingCache = new Map<string, { version: number; headings: MarkdownHeading[] }>();
  private lastPostedDocKey: string | undefined;
  private lastPostedActiveId: string | undefined;
  private lastPostedEmptyMessage: string | undefined;
  private refreshTimer: NodeJS.Timeout | undefined;
  private refreshSeq = 0;
  private navSignalSeq = 0;
  private readonly navSignalUri: vscode.Uri;
  private readonly previewFileCache = new Map<string, vscode.Uri>();
  private readonly disposables: vscode.Disposable[] = [];

  public constructor(private readonly extensionUri: vscode.Uri) {
    this.navSignalUri = vscode.Uri.joinPath(this.extensionUri, 'media', 'nav-signal.css');
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    this.ready = false;
    this.lastPostedDocKey = undefined;
    this.lastPostedActiveId = undefined;
    this.lastPostedEmptyMessage = undefined;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')]
    };
    webviewView.webview.html = this.getHtml(webviewView.webview);

    const messageSubscription = webviewView.webview.onDidReceiveMessage(async (message: SourceViewMessage) => {
      if (!message || typeof message !== 'object') {
        return;
      }
      if (message.type === 'ready') {
        this.ready = true;
        this.pendingRefresh = false;
        this.lastPostedDocKey = undefined;
        this.lastPostedActiveId = undefined;
        this.lastPostedEmptyMessage = undefined;
        await this.refresh();
        return;
      }
      if (message.type === 'navigate' && typeof message.line === 'number' && Number.isFinite(message.line)) {
        await this.navigateToHeading(message);
      }
    });

    const visibilitySubscription = webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible && (this.pendingRefresh || !this.lastPostedDocKey)) {
        this.pendingRefresh = false;
        this.scheduleRefresh();
      }
    });

    const disposeSubscription = webviewView.onDidDispose(() => {
      messageSubscription.dispose();
      visibilitySubscription.dispose();
      disposeSubscription.dispose();
      if (this.view === webviewView) {
        this.view = undefined;
        this.ready = false;
      }
    });

    this.disposables.push(messageSubscription, visibilitySubscription, disposeSubscription);
  }

  public dispose(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    while (this.disposables.length) {
      this.disposables.pop()?.dispose();
    }
    if (this.navSignalUri.scheme === 'file') {
      void fs.writeFile(
        this.navSignalUri.fsPath,
        '#markdown-outline-floating-root { --markdown-outline-nav: ""; }\n',
        'utf8'
      ).catch(() => {});
    }
  }

  public scheduleRefresh(force = false): void {
    if (force) {
      this.lastPostedDocKey = undefined;
    }
    if (!this.view || !this.ready || !this.view.visible) {
      this.pendingRefresh = true;
      return;
    }
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refresh();
    }, 45);
  }

  public async refresh(): Promise<void> {
    if (!this.view || !this.ready) {
      this.pendingRefresh = true;
      return;
    }
    const seq = ++this.refreshSeq;
    const targetUri = await this.resolveTargetUri();
    if (seq !== this.refreshSeq) {
      return;
    }

    this.currentUri = targetUri;
    const document = await this.getDocument(targetUri);
    if (seq !== this.refreshSeq) {
      return;
    }

    if (!document) {
      this.currentHeadings = [];
      this.lastPostedDocKey = undefined;
      this.lastPostedActiveId = undefined;
      const emptyMessage = '打开 Markdown 文件后显示目录';
      if (this.lastPostedEmptyMessage !== emptyMessage) {
        this.lastPostedEmptyMessage = emptyMessage;
        this.post({ type: 'empty', message: emptyMessage });
      }
      return;
    }

    this.lastPostedEmptyMessage = undefined;
    const uriKey = document.uri.toString();
    const docKey = `${uriKey}@${document.version}`;
    const cached = this.headingCache.get(uriKey);
    if (cached && cached.version === document.version) {
      this.currentHeadings = cached.headings;
      // Refresh LRU order.
      this.headingCache.delete(uriKey);
      this.headingCache.set(uriKey, cached);
    } else {
      this.currentHeadings = parseMarkdownHeadings(document.getText());
      this.headingCache.delete(uriKey);
      this.headingCache.set(uriKey, { version: document.version, headings: this.currentHeadings });
      if (this.headingCache.size > 16) {
        const oldestKey = this.headingCache.keys().next().value;
        if (oldestKey !== undefined) {
          this.headingCache.delete(oldestKey);
        }
      }
    }

    if (this.lastPostedDocKey !== docKey) {
      this.lastPostedDocKey = docKey;
      this.lastPostedActiveId = undefined;
      this.post({
        type: 'document',
        uri: document.uri.toString(),
        fileName: getBaseName(document.fileName) || 'Markdown',
        headings: this.currentHeadings
      });
    }

    const matchingEditor = this.findEditorForUri(document.uri);
    if (matchingEditor) {
      this.updateActiveHeading(matchingEditor.selection.active.line);
    }
  }

  public evictDocumentCache(uri: vscode.Uri): void {
    this.headingCache.delete(uri.toString());
    const baseName = getBaseName(uri.path);
    if (baseName) {
      this.previewFileCache.delete(baseName);
    }
  }

  public handleEditorSelection(editor: vscode.TextEditor): void {
    if (!isMarkdownLanguage(editor.document.languageId)) {
      return;
    }
    if (!this.currentUri || editor.document.uri.toString() !== this.currentUri.toString()) {
      this.scheduleRefresh();
      return;
    }
    this.updateActiveHeading(editor.selection.active.line);
  }

  public updateActiveHeading(line?: number): void {
    let activeId: string | undefined;
    if (line !== undefined && this.currentHeadings.length > 0) {
      for (const heading of this.currentHeadings) {
        if (heading.line <= line) {
          activeId = heading.id;
        } else {
          break;
        }
      }
    }

    if (this.lastPostedActiveId !== activeId) {
      this.lastPostedActiveId = activeId;
      this.post({ type: 'active', id: activeId });
    }
  }

  private findEditorForUri(uri: vscode.Uri): vscode.TextEditor | undefined {
    const active = vscode.window.activeTextEditor;
    if (active && active.document.uri.toString() === uri.toString()) {
      return active;
    }
    return vscode.window.visibleTextEditors.find(
      (editor) => editor.document.uri.toString() === uri.toString()
    );
  }

  private isMarkdownUri(uri: vscode.Uri): boolean {
    const openDoc = vscode.workspace.textDocuments.find(
      (doc) => doc.uri.toString() === uri.toString()
    );
    if (openDoc) {
      return isMarkdownLanguage(openDoc.languageId);
    }
    if (uri.scheme === 'output' || uri.scheme === 'debug' || uri.scheme === 'vscode-terminal') {
      return false;
    }
    return MARKDOWN_EXT_PATTERN.test(uri.path);
  }

  private extractTabCandidate(tab: vscode.Tab | undefined): {
    uri?: vscode.Uri;
    previewFileName?: string;
    isPreview: boolean;
  } {
    if (!tab) {
      return { isPreview: false };
    }
    const input = tab.input;
    if (input instanceof vscode.TabInputCustom) {
      const isMdPreviewEditor = /markdown\.preview/i.test(input.viewType);
      return { uri: input.uri, isPreview: isMdPreviewEditor };
    }
    if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputNotebook) {
      return { uri: input.uri, isPreview: false };
    }
    if (input instanceof vscode.TabInputTextDiff || input instanceof vscode.TabInputNotebookDiff) {
      return { uri: input.modified, isPreview: false };
    }
    if (input instanceof vscode.TabInputWebview || (typeof input === 'object' && input !== null && 'viewType' in input)) {
      const viewType = String((input as { viewType?: unknown }).viewType ?? '');
      if (/markdown\.preview/i.test(viewType)) {
        const maybeUri = (input as { uri?: vscode.Uri }).uri;
        if (maybeUri instanceof vscode.Uri) {
          return { uri: maybeUri, isPreview: true };
        }
        const cleaned = tab.label.trim().replace(PREVIEW_PREFIX_PATTERN, '').trim();
        if (cleaned) {
          return { previewFileName: cleaned, isPreview: true };
        }
      }
    }
    const maybeUri = (input as { uri?: vscode.Uri } | undefined)?.uri;
    if (maybeUri instanceof vscode.Uri) {
      return { uri: maybeUri, isPreview: false };
    }
    return { isPreview: false };
  }

  private isTabPreviewForUri(tab: vscode.Tab | undefined, targetUri: vscode.Uri): boolean {
    const candidate = this.extractTabCandidate(tab);
    if (!candidate.isPreview) {
      return false;
    }
    if (candidate.uri) {
      return candidate.uri.toString() === targetUri.toString();
    }
    if (candidate.previewFileName) {
      const base = getBaseName(targetUri.path);
      const stem = base.replace(MARKDOWN_EXT_PATTERN, '');
      return candidate.previewFileName === base || candidate.previewFileName === stem;
    }
    return false;
  }

  private findActivePreviewGroupForUri(targetUri: vscode.Uri): vscode.TabGroup | undefined {
    const activeGroup = vscode.window.tabGroups.activeTabGroup;
    if (this.isTabPreviewForUri(activeGroup.activeTab, targetUri)) {
      return activeGroup;
    }
    // If no source TextEditor for targetUri is currently focused, check split groups for an active preview tab.
    const activeEditorMatches = vscode.window.activeTextEditor?.document.uri.toString() === targetUri.toString();
    if (!activeEditorMatches) {
      for (const group of vscode.window.tabGroups.all) {
        if (this.isTabPreviewForUri(group.activeTab, targetUri)) {
          return group;
        }
      }
    }
    return undefined;
  }

  private async resolvePreviewFileName(fileName: string): Promise<vscode.Uri | undefined> {
    if (this.currentUri && getBaseName(this.currentUri.path) === fileName && this.isMarkdownUri(this.currentUri)) {
      return this.currentUri;
    }

    const orderedGroups = [
      vscode.window.tabGroups.activeTabGroup,
      ...vscode.window.tabGroups.all.filter((group) => group !== vscode.window.tabGroups.activeTabGroup)
    ];
    for (const group of orderedGroups) {
      for (const tab of group.tabs) {
        const { uri } = this.extractTabCandidate(tab);
        if (uri && this.isMarkdownUri(uri) && getBaseName(uri.path) === fileName) {
          this.previewFileCache.set(fileName, uri);
          return uri;
        }
      }
    }

    const exactDocs = vscode.workspace.textDocuments.filter(
      (doc) => isMarkdownLanguage(doc.languageId) && getBaseName(doc.uri.path) === fileName
    );
    if (exactDocs.length === 1) {
      this.previewFileCache.set(fileName, exactDocs[0].uri);
      return exactDocs[0].uri;
    }

    const cached = this.previewFileCache.get(fileName);
    if (cached) {
      const doc = await this.getDocument(cached);
      if (doc) {
        return cached;
      }
      this.previewFileCache.delete(fileName);
    }

    const pattern = MARKDOWN_EXT_PATTERN.test(fileName)
      ? `**/${escapeGlobSegment(fileName)}`
      : `**/${escapeGlobSegment(fileName)}.{md,markdown,mdx}`;
    try {
      const found = await vscode.workspace.findFiles(pattern, '**/{node_modules,.git,out,dist}/**', 5);
      if (found.length > 0) {
        found.sort((a, b) => a.path.length - b.path.length);
        this.previewFileCache.set(fileName, found[0]);
        return found[0];
      }
    } catch {
      // Ignore search failures in untitled/single-file windows.
    }

    return exactDocs[0]?.uri;
  }

  private async resolveTabToMarkdownUri(tab: vscode.Tab | undefined): Promise<vscode.Uri | undefined> {
    const candidate = this.extractTabCandidate(tab);
    if (candidate.uri && this.isMarkdownUri(candidate.uri)) {
      return candidate.uri;
    }
    if (candidate.previewFileName) {
      return this.resolvePreviewFileName(candidate.previewFileName);
    }
    return undefined;
  }

  private async isUriStillOpenInTabs(target: vscode.Uri): Promise<boolean> {
    const targetStr = target.toString();
    const targetBase = getBaseName(target.path);
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        const candidate = this.extractTabCandidate(tab);
        if (candidate.uri && candidate.uri.toString() === targetStr) {
          return true;
        }
        if (candidate.previewFileName && candidate.previewFileName === targetBase) {
          return true;
        }
      }
    }
    return false;
  }

  private async resolveTargetUri(): Promise<vscode.Uri | undefined> {
    const activeTabUri = await this.resolveTabToMarkdownUri(vscode.window.tabGroups.activeTabGroup.activeTab);
    if (activeTabUri) {
      return activeTabUri;
    }

    const activeEditor = vscode.window.activeTextEditor;
    if (activeEditor && isMarkdownLanguage(activeEditor.document.languageId)) {
      return activeEditor.document.uri;
    }

    for (const group of vscode.window.tabGroups.all) {
      if (group === vscode.window.tabGroups.activeTabGroup) {
        continue;
      }
      const splitUri = await this.resolveTabToMarkdownUri(group.activeTab);
      if (splitUri) {
        return splitUri;
      }
    }

    const visibleMarkdown = vscode.window.visibleTextEditors.find((editor) =>
      isMarkdownLanguage(editor.document.languageId)
    );
    if (visibleMarkdown) {
      return visibleMarkdown.document.uri;
    }

    if (this.currentUri && await this.isUriStillOpenInTabs(this.currentUri)) {
      return this.currentUri;
    }

    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        const tabUri = await this.resolveTabToMarkdownUri(tab);
        if (tabUri) {
          return tabUri;
        }
      }
    }

    return undefined;
  }

  private async getDocument(uri: vscode.Uri | undefined): Promise<vscode.TextDocument | undefined> {
    if (!uri) {
      return undefined;
    }
    const openDocument = vscode.workspace.textDocuments.find(
      (candidate) => candidate.uri.toString() === uri.toString()
    );
    if (openDocument) {
      return isMarkdownLanguage(openDocument.languageId) ? openDocument : undefined;
    }
    try {
      const document = await vscode.workspace.openTextDocument(uri);
      return isMarkdownLanguage(document.languageId) ? document : undefined;
    } catch {
      return undefined;
    }
  }

  private async writePreviewNavigationSignal(
    document: vscode.TextDocument,
    safeLine: number,
    message: NavigateMessage
  ): Promise<boolean> {
    if (this.navSignalUri.scheme !== 'file') {
      return false;
    }
    this.navSignalSeq += 1;
    const payload = JSON.stringify({
      seq: this.navSignalSeq,
      uri: document.uri.toString(),
      fileName: getBaseName(document.uri.path),
      line: safeLine,
      level: message.level,
      text: message.text,
      occurrence: message.occurrence ?? 1,
      ts: Date.now()
    });
    const css = `#markdown-outline-floating-root { --markdown-outline-nav: ${JSON.stringify(payload)}; }\n`;
    try {
      await fs.writeFile(this.navSignalUri.fsPath, css, 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  private async focusPreviewGroup(group: vscode.TabGroup): Promise<void> {
    const command = FOCUS_GROUP_COMMANDS[group.viewColumn] ?? 'workbench.action.focusActiveEditorGroup';
    try {
      await vscode.commands.executeCommand(command);
    } catch {
      try {
        await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
      } catch {
        // Ignore focus errors if editor group command is unavailable.
      }
    }
  }

  private async navigateToHeading(message: NavigateMessage): Promise<void> {
    const document = await this.getDocument(this.currentUri);
    if (!document) {
      return;
    }

    const safeLine = Math.max(0, Math.min(Math.trunc(message.line), Math.max(0, document.lineCount - 1)));
    const maxCol = document.lineAt(safeLine).text.length;
    const safeCol = Math.max(0, Math.min(Math.trunc(message.column ?? 0), maxCol));
    const position = new vscode.Position(safeLine, safeCol);

    // If the user is currently viewing this Markdown file in Preview mode, scroll the active preview
    // in-place instead of replacing/switching the preview tab into Source Code mode.
    const previewGroup = this.findActivePreviewGroupForUri(document.uri);
    if (previewGroup) {
      this.updateActiveHeading(safeLine);
      await this.writePreviewNavigationSignal(document, safeLine, message);

      // If a split source editor is ALREADY visible alongside the preview, sync its viewport without stealing focus.
      const visibleSplitEditor = vscode.window.visibleTextEditors.find(
        (editor) => editor.document.uri.toString() === document.uri.toString()
      );
      if (visibleSplitEditor) {
        visibleSplitEditor.selection = new vscode.Selection(position, position);
        visibleSplitEditor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.AtTop);
      }

      await this.focusPreviewGroup(previewGroup);
      return;
    }

    // Source Code mode: jump cursor to the heading line in the text editor.
    const existingEditor = this.findEditorForUri(document.uri);
    const editor = await vscode.window.showTextDocument(document, {
      viewColumn: existingEditor?.viewColumn,
      preview: false,
      preserveFocus: false
    });
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(
      new vscode.Range(position, position),
      vscode.TextEditorRevealType.InCenterIfOutsideViewport
    );
  }

  private post(message: Record<string, unknown>): void {
    if (this.view && this.ready) {
      void this.view.webview.postMessage(message);
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString('hex');
    const css = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'outline.css'));
    const ui = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'outline-ui.js'));
    const source = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'source-view.js'));
    const csp = [
      `default-src 'none'`,
      `style-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
      `font-src ${webview.cspSource}`
    ].join('; ');

    return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${css}">
</head>
<body>
  <div id="markdown-outline-root" class="markdown-outline-host markdown-outline-source"></div>
  <script nonce="${nonce}" src="${ui}"></script>
  <script nonce="${nonce}" src="${source}"></script>
</body>
</html>`;
  }
}
