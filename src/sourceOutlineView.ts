import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import { MarkdownHeading, parseMarkdownHeadings } from './headingParser';

interface NavigateMessage {
  type: 'navigate';
  line: number;
  column?: number;
}

interface ReadyMessage {
  type: 'ready';
}

type SourceViewMessage = NavigateMessage | ReadyMessage;

const MARKDOWN_EXT_PATTERN = /\.(?:md|markdown|mdown|mkdn|mkd|mdwn|mdx)$/i;
const PREVIEW_PREFIX_PATTERN = /^(?:\[(?:Preview|预览|預覽)\]\s*|(?:Preview|预览|預覽)\s+)/i;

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
  private currentUri: vscode.Uri | undefined;
  private currentHeadings: MarkdownHeading[] = [];
  private cachedDocKey: string | undefined;
  private lastPostedDocKey: string | undefined;
  private lastPostedActiveId: string | undefined;
  private lastPostedEmptyMessage: string | undefined;
  private refreshTimer: NodeJS.Timeout | undefined;
  private refreshSeq = 0;
  private readonly previewFileCache = new Map<string, vscode.Uri>();
  private readonly disposables: vscode.Disposable[] = [];

  public constructor(private readonly extensionUri: vscode.Uri) {}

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
        this.lastPostedDocKey = undefined;
        this.lastPostedActiveId = undefined;
        this.lastPostedEmptyMessage = undefined;
        await this.refresh();
        return;
      }
      if (message.type === 'navigate' && typeof message.line === 'number' && Number.isFinite(message.line)) {
        await this.navigateToLine(message.line, message.column);
      }
    });

    const visibilitySubscription = webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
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
    void this.refresh();
  }

  public dispose(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    while (this.disposables.length) {
      this.disposables.pop()?.dispose();
    }
  }

  public scheduleRefresh(force = false): void {
    if (force) {
      this.lastPostedDocKey = undefined;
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
      this.cachedDocKey = undefined;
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
    const docKey = `${document.uri.toString()}@${document.version}`;
    if (this.cachedDocKey !== docKey) {
      this.currentHeadings = parseMarkdownHeadings(document.getText());
      this.cachedDocKey = docKey;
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
    this.updateActiveHeading(matchingEditor?.selection.active.line);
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

  private extractTabCandidate(tab: vscode.Tab | undefined): { uri?: vscode.Uri; previewFileName?: string } {
    if (!tab) {
      return {};
    }
    const input = tab.input;
    if (
      input instanceof vscode.TabInputText
      || input instanceof vscode.TabInputCustom
      || input instanceof vscode.TabInputNotebook
    ) {
      return { uri: input.uri };
    }
    if (input instanceof vscode.TabInputTextDiff || input instanceof vscode.TabInputNotebookDiff) {
      return { uri: input.modified };
    }
    if (input instanceof vscode.TabInputWebview || (typeof input === 'object' && input !== null && 'viewType' in input)) {
      const viewType = String((input as { viewType?: unknown }).viewType ?? '');
      if (/markdown\.preview/i.test(viewType)) {
        const cleaned = tab.label.trim().replace(PREVIEW_PREFIX_PATTERN, '').trim();
        if (cleaned) {
          return { previewFileName: cleaned };
        }
      }
    }
    // Structural fallback in case future VS Code versions attach `uri` to preview inputs.
    const maybeUri = (input as { uri?: vscode.Uri } | undefined)?.uri;
    if (maybeUri instanceof vscode.Uri) {
      return { uri: maybeUri };
    }
    return {};
  }

  private async resolvePreviewFileName(fileName: string): Promise<vscode.Uri | undefined> {
    // 1. If the currently tracked URI already has this exact file name, keep it (disambiguates same-named files).
    if (this.currentUri && getBaseName(this.currentUri.path) === fileName && this.isMarkdownUri(this.currentUri)) {
      return this.currentUri;
    }

    // 2. Check open tabs across all tab groups (active group first) for an exact basename match.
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

    // 3. Check open Markdown TextDocuments in memory for an exact basename match.
    const exactDocs = vscode.workspace.textDocuments.filter(
      (doc) => isMarkdownLanguage(doc.languageId) && getBaseName(doc.uri.path) === fileName
    );
    if (exactDocs.length === 1) {
      this.previewFileCache.set(fileName, exactDocs[0].uri);
      return exactDocs[0].uri;
    }

    // 4. Check cached workspace file lookup.
    const cached = this.previewFileCache.get(fileName);
    if (cached) {
      const doc = await this.getDocument(cached);
      if (doc) {
        return cached;
      }
      this.previewFileCache.delete(fileName);
    }

    // 5. Locate the file in the workspace when only a Markdown Preview tab is open.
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
      // Ignore workspace search errors in untitled/single-file windows.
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
    // 1. Active tab in the focused editor group (handles both Markdown source and Markdown Preview tabs).
    const activeTabUri = await this.resolveTabToMarkdownUri(vscode.window.tabGroups.activeTabGroup.activeTab);
    if (activeTabUri) {
      return activeTabUri;
    }

    // 2. Active text editor if it is Markdown (covers untitled files without `.md` extension).
    const activeEditor = vscode.window.activeTextEditor;
    if (activeEditor && isMarkdownLanguage(activeEditor.document.languageId)) {
      return activeEditor.document.uri;
    }

    // 3. Visible Markdown tabs in other split editor groups.
    for (const group of vscode.window.tabGroups.all) {
      if (group === vscode.window.tabGroups.activeTabGroup) {
        continue;
      }
      const splitUri = await this.resolveTabToMarkdownUri(group.activeTab);
      if (splitUri) {
        return splitUri;
      }
    }

    // 4. Visible Markdown text editors.
    const visibleMarkdown = vscode.window.visibleTextEditors.find((editor) =>
      isMarkdownLanguage(editor.document.languageId)
    );
    if (visibleMarkdown) {
      return visibleMarkdown.document.uri;
    }

    // 5. Keep last active Markdown URI sticky if it is still open in any background tab.
    if (this.currentUri && await this.isUriStillOpenInTabs(this.currentUri)) {
      return this.currentUri;
    }

    // 6. Any remaining open Markdown tab across the window.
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

  private async navigateToLine(line: number, column = 0): Promise<void> {
    const document = await this.getDocument(this.currentUri);
    if (!document) {
      return;
    }
    const safeLine = Math.max(0, Math.min(Math.trunc(line), Math.max(0, document.lineCount - 1)));
    const maxCol = document.lineAt(safeLine).text.length;
    const safeCol = Math.max(0, Math.min(Math.trunc(column), maxCol));
    const position = new vscode.Position(safeLine, safeCol);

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
