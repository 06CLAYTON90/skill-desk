import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';
import { lint, commandName, findCollisions, Entry, Kind, TEMPLATES, isValidNewName, Finding } from './lint';
import { findOverlaps, overlapSection } from './overlap';
import { isPro, validateRemote, CONFIG, isConfigured, Store, LicenceState, Fetcher } from './license';

const KEY_SECRET = 'skillDesk.licenseKey';
const STATE_KEY = 'skillDesk.licenseState';
const DISABLED_SUFFIX = '.disabled';

interface Item extends Entry { uri: vscode.Uri; findings: Finding[]; disabled: boolean }

const fetcher: Fetcher = async (url, init) => {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  let body: unknown;
  try { body = await r.json(); } catch { body = undefined; }
  return { status: r.status, body };
};

class Roots {
  static list(): { scope: 'project' | 'user'; uri: vscode.Uri }[] {
    const out: { scope: 'project' | 'user'; uri: vscode.Uri }[] = [];
    for (const f of vscode.workspace.workspaceFolders ?? []) {
      out.push({ scope: 'project', uri: vscode.Uri.joinPath(f.uri, '.claude') });
    }
    if (vscode.workspace.getConfiguration('skillDesk').get<boolean>('includeUserScope', true)) {
      out.push({ scope: 'user', uri: vscode.Uri.file(path.join(os.homedir(), '.claude')) });
    }
    return out;
  }
}

async function exists(u: vscode.Uri): Promise<boolean> {
  try { await vscode.workspace.fs.stat(u); return true; } catch { return false; }
}

async function readText(u: vscode.Uri): Promise<string> {
  return Buffer.from(await vscode.workspace.fs.readFile(u)).toString('utf8');
}

async function scan(): Promise<Item[]> {
  const items: Item[] = [];
  for (const root of Roots.list()) {
    // skills/<name>/SKILL.md (and SKILL.md.disabled)
    const skillsDir = vscode.Uri.joinPath(root.uri, 'skills');
    if (await exists(skillsDir)) {
      for (const [name, type] of await vscode.workspace.fs.readDirectory(skillsDir)) {
        if (type !== vscode.FileType.Directory) continue;
        const dir = vscode.Uri.joinPath(skillsDir, name);
        const files = (await vscode.workspace.fs.readDirectory(dir)).map(([n]) => n);
        const fileName = files.find(n => n === 'SKILL.md')
          ?? files.find(n => n === 'SKILL.md' + DISABLED_SUFFIX)
          ?? files.find(n => n.toLowerCase() === 'skill.md');
        if (!fileName) continue;
        const uri = vscode.Uri.joinPath(dir, fileName);
        const text = await readText(uri);
        const disabled = fileName.endsWith(DISABLED_SUFFIX);
        items.push({
          kind: 'skill', scope: root.scope, label: name, uri, path: uri.fsPath, disabled,
          command: disabled ? null : commandName('skill', name, text),
          findings: lint({ kind: 'skill', fileName: disabled ? 'SKILL.md' : fileName, text }),
        });
      }
    }
    for (const [sub, kind] of [['agents', 'agent'], ['commands', 'command']] as [string, Kind][]) {
      const dir = vscode.Uri.joinPath(root.uri, sub);
      if (!(await exists(dir))) continue;
      for (const uri of await walkMd(dir)) {
        const base = path.basename(uri.fsPath);
        const disabled = base.endsWith('.md' + DISABLED_SUFFIX);
        const rel = path.relative(dir.fsPath, uri.fsPath).replace(/\\/g, '/').replace(/\.md(\.disabled)?$/, '');
        const text = await readText(uri);
        items.push({
          kind, scope: root.scope, label: rel, uri, path: uri.fsPath, disabled,
          command: kind === 'command' && !disabled ? rel.split('/').pop()! : null,
          findings: lint({ kind, fileName: base, text }),
        });
      }
    }
  }
  return items;
}

async function walkMd(dir: vscode.Uri, depth = 0): Promise<vscode.Uri[]> {
  if (depth > 3) return [];
  const out: vscode.Uri[] = [];
  for (const [n, t] of await vscode.workspace.fs.readDirectory(dir)) {
    const u = vscode.Uri.joinPath(dir, n);
    if (t === vscode.FileType.Directory) out.push(...await walkMd(u, depth + 1));
    else if (/\.md(\.disabled)?$/i.test(n)) out.push(u);
  }
  return out;
}

type Node = { type: 'group'; kind: Kind; scope: 'project' | 'user'; items: Item[] } | { type: 'item'; item: Item };

const KIND_LABEL: Record<Kind, string> = { skill: 'Skills', agent: 'Sub-agents', command: 'Commands' };

class Tree implements vscode.TreeDataProvider<Node> {
  private emitter = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  items: Item[] = [];
  collisions = new Set<string>();

  constructor(private diags: vscode.DiagnosticCollection) {}

  async refresh() {
    this.items = await scan();
    this.collisions.clear();
    for (const group of findCollisions(this.items).values()) for (const e of group) this.collisions.add(e.path);
    this.diags.clear();
    for (const it of this.items) {
      const ds = it.findings.map(f => {
        const d = new vscode.Diagnostic(new vscode.Range(f.line, 0, f.line, 200), f.message,
          f.severity === 'error' ? vscode.DiagnosticSeverity.Error
            : f.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information);
        d.source = 'Skill Desk';
        return d;
      });
      if (this.collisions.has(it.path)) {
        const d = new vscode.Diagnostic(new vscode.Range(0, 0, 0, 200),
          `Another ${it.scope} skill or command also registers /${it.command}. Only one of them will be reachable by that name.`,
          vscode.DiagnosticSeverity.Warning);
        d.source = 'Skill Desk';
        ds.push(d);
      }
      if (ds.length) this.diags.set(it.uri, ds);
    }
    this.emitter.fire(undefined);
  }

  getChildren(n?: Node): Node[] {
    if (!n) {
      const groups: Node[] = [];
      for (const scope of ['project', 'user'] as const) {
        for (const kind of ['skill', 'agent', 'command'] as Kind[]) {
          const items = this.items.filter(i => i.scope === scope && i.kind === kind);
          if (items.length) groups.push({ type: 'group', kind, scope, items });
        }
      }
      return groups;
    }
    if (n.type === 'group') {
      return n.items.sort((a, b) => a.label.localeCompare(b.label)).map(item => ({ type: 'item', item }));
    }
    return [];
  }

  getTreeItem(n: Node): vscode.TreeItem {
    if (n.type === 'group') {
      const t = new vscode.TreeItem(`${KIND_LABEL[n.kind]} (${n.scope === 'project' ? 'project' : 'personal'})`, vscode.TreeItemCollapsibleState.Expanded);
      const errs = n.items.reduce((s, i) => s + i.findings.filter(f => f.severity === 'error').length, 0);
      t.description = `${n.items.length}${errs ? ` · ${errs} error${errs > 1 ? 's' : ''}` : ''}`;
      t.contextValue = 'group';
      return t;
    }
    const it = n.item;
    const t = new vscode.TreeItem(it.label, vscode.TreeItemCollapsibleState.None);
    const errs = it.findings.filter(f => f.severity === 'error').length;
    const warns = it.findings.filter(f => f.severity === 'warning').length + (this.collisions.has(it.path) ? 1 : 0);
    t.iconPath = new vscode.ThemeIcon(
      it.disabled ? 'circle-slash' : errs ? 'error' : warns ? 'warning' : 'pass',
      new vscode.ThemeColor(it.disabled ? 'disabledForeground' : errs ? 'errorForeground' : warns ? 'editorWarning.foreground' : 'testing.iconPassed'));
    const parts: string[] = [];
    if (it.command) parts.push('/' + it.command);
    if (it.disabled) parts.push('disabled');
    if (errs) parts.push(`${errs} error${errs > 1 ? 's' : ''}`);
    if (warns) parts.push(`${warns} warning${warns > 1 ? 's' : ''}`);
    t.description = parts.join(' · ');
    t.tooltip = new vscode.MarkdownString(
      `**${it.label}** (${it.kind}, ${it.scope})\n\n${it.findings.map(f => `- ${f.severity}: ${f.message}`).join('\n') || 'No problems found.'}`);
    t.command = { command: 'vscode.open', title: 'Open', arguments: [it.uri] };
    t.resourceUri = it.uri;
    t.contextValue = 'entry-' + it.kind + (it.disabled ? '-disabled' : '');
    return t;
  }
}

export function activate(ctx: vscode.ExtensionContext) {
  const diags = vscode.languages.createDiagnosticCollection('skillDesk');
  const tree = new Tree(diags);
  ctx.subscriptions.push(diags, vscode.window.registerTreeDataProvider('skillDesk.items', tree));

  const store: Store = {
    getKey: async () => ctx.secrets.get(KEY_SECRET),
    setKey: async k => { if (k) await ctx.secrets.store(KEY_SECRET, k); else await ctx.secrets.delete(KEY_SECRET); },
    getState: () => ctx.globalState.get<LicenceState>(STATE_KEY),
    setState: async s => ctx.globalState.update(STATE_KEY, s),
  };

  const requirePro = async (feature: string): Promise<boolean> => {
    if (await isPro(store, fetcher)) return true;
    const pick = await vscode.window.showInformationMessage(
      `${feature} is part of Skill Desk Pro (one-time purchase). Browsing, creating and inline linting stay free.`,
      'Get Pro', 'Enter License Key');
    if (pick === 'Get Pro') vscode.commands.executeCommand('skillDesk.buyPro');
    if (pick === 'Enter License Key') vscode.commands.executeCommand('skillDesk.enterLicense');
    return false;
  };

  let timer: NodeJS.Timeout | undefined;
  const debounced = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => tree.refresh(), 300); };
  const watchers = [
    vscode.workspace.createFileSystemWatcher('**/.claude/{skills,agents,commands}/**'),
  ];
  const userRoot = vscode.Uri.file(path.join(os.homedir(), '.claude'));
  watchers.push(vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(userRoot, '{skills,agents,commands}/**')));
  for (const w of watchers) {
    w.onDidChange(debounced); w.onDidCreate(debounced); w.onDidDelete(debounced);
    ctx.subscriptions.push(w);
  }
  ctx.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument(e => {
      if (/[\\/]\.claude[\\/](skills|agents|commands)[\\/]/.test(e.document.uri.fsPath)) debounced();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(debounced),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('skillDesk')) debounced(); }),
  );

  const pickScopeRoot = async (): Promise<vscode.Uri | undefined> => {
    const roots = Roots.list();
    if (roots.length === 1) return roots[0].uri;
    const p = await vscode.window.showQuickPick(roots.map(r => ({
      label: r.scope === 'project' ? `Project: ${path.basename(path.dirname(r.uri.fsPath))}` : 'Personal (~/.claude)',
      root: r.uri,
    })), { placeHolder: 'Where should it be created?' });
    return p?.root;
  };

  const create = async (kind: Kind) => {
    const root = await pickScopeRoot();
    if (!root) return;
    const name = await vscode.window.showInputBox({
      prompt: `Name for the new ${kind === 'agent' ? 'sub-agent' : kind}`,
      placeHolder: 'lowercase-with-hyphens',
      validateInput: v => isValidNewName(v) ? null : 'Use lowercase letters, digits and single hyphens (max 64).',
    });
    if (!name) return;
    const target = kind === 'skill'
      ? vscode.Uri.joinPath(root, 'skills', name, 'SKILL.md')
      : vscode.Uri.joinPath(root, kind === 'agent' ? 'agents' : 'commands', name + '.md');
    if (await exists(target)) {
      vscode.window.showWarningMessage(`${target.fsPath} already exists.`);
      return;
    }
    await vscode.workspace.fs.writeFile(target, Buffer.from(TEMPLATES[kind](name), 'utf8'));
    await vscode.window.showTextDocument(target);
    await tree.refresh();
  };

  const itemFrom = (n?: Node): Item | undefined => (n && n.type === 'item' ? n.item : undefined);

  ctx.subscriptions.push(
    vscode.commands.registerCommand('skillDesk.refresh', () => tree.refresh()),
    vscode.commands.registerCommand('skillDesk.newSkill', () => create('skill')),
    vscode.commands.registerCommand('skillDesk.newAgent', () => create('agent')),
    vscode.commands.registerCommand('skillDesk.newCommand', () => create('command')),

    vscode.commands.registerCommand('skillDesk.toggleEnabled', async (n?: Node) => {
      const it = itemFrom(n);
      if (!it || !(await requirePro('Disable / enable'))) return;
      const p = it.uri.fsPath;
      const next = it.disabled ? p.slice(0, -DISABLED_SUFFIX.length) : p + DISABLED_SUFFIX;
      const to = vscode.Uri.file(next);
      if (await exists(to)) { vscode.window.showWarningMessage(`${next} already exists.`); return; }
      await vscode.workspace.fs.rename(it.uri, to);
      await tree.refresh();
    }),

    vscode.commands.registerCommand('skillDesk.duplicate', async (n?: Node) => {
      const it = itemFrom(n);
      if (!it || !(await requirePro('Duplicate'))) return;
      const name = await vscode.window.showInputBox({
        prompt: 'Name for the copy', value: path.basename(it.label) + '-copy',
        validateInput: v => isValidNewName(v) ? null : 'Use lowercase letters, digits and single hyphens (max 64).',
      });
      if (!name) return;
      let text = await readText(it.uri);
      text = text.replace(/^(---[\s\S]*?\n)name:\s*.*$/m, `$1name: ${name}`);
      let to: vscode.Uri;
      if (it.kind === 'skill') {
        const srcDir = vscode.Uri.file(path.dirname(it.uri.fsPath));
        const dstDir = vscode.Uri.file(path.join(path.dirname(srcDir.fsPath), name));
        if (await exists(dstDir)) { vscode.window.showWarningMessage(`${dstDir.fsPath} already exists.`); return; }
        await vscode.workspace.fs.copy(srcDir, dstDir);
        const copied = vscode.Uri.joinPath(dstDir, path.basename(it.uri.fsPath));
        to = vscode.Uri.joinPath(dstDir, 'SKILL.md');
        if (copied.fsPath !== to.fsPath) await vscode.workspace.fs.delete(copied);
      } else {
        to = vscode.Uri.file(path.join(path.dirname(it.uri.fsPath), name + '.md'));
        if (await exists(to)) { vscode.window.showWarningMessage(`${to.fsPath} already exists.`); return; }
      }
      await vscode.workspace.fs.writeFile(to, Buffer.from(text, 'utf8'));
      await vscode.window.showTextDocument(to);
      await tree.refresh();
    }),

    vscode.commands.registerCommand('skillDesk.lintReport', async () => {
      if (!(await requirePro('Lint report'))) return;
      await tree.refresh();
      const lines = ['# Skill Desk lint report', '', `Generated ${new Date().toISOString()}`, ''];
      const collisions = findCollisions(tree.items);
      let total = 0;
      for (const it of tree.items) {
        const fs = it.findings;
        if (!fs.length) continue;
        total += fs.length;
        lines.push(`## ${it.kind}: ${it.label} (${it.scope})`, '', `\`${it.path}\``, '');
        for (const f of fs) lines.push(`- **${f.severity}** (line ${f.line + 1}): ${f.message}`);
        lines.push('');
      }
      if (collisions.size) {
        lines.push('## Name collisions', '');
        for (const group of collisions.values()) {
          lines.push(`- /${group[0].command} (${group[0].scope}): ${group.map(g => '`' + g.path + '`').join(', ')}`);
        }
        lines.push('');
      }
      const overlaps = findOverlaps(await Promise.all(tree.items
        .filter(it => it.kind === 'skill' && !it.disabled)
        .map(async it => ({ label: it.label, path: it.path, text: await readText(it.uri) }))));
      lines.push(...overlapSection(overlaps));
      lines.splice(3, 0, `${tree.items.length} files checked, ${total} findings, ${collisions.size} name collisions, ${overlaps.length} overlapping skill pair${overlaps.length === 1 ? '' : 's'}.`, '');
      const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: lines.join('\n') });
      await vscode.window.showTextDocument(doc);
    }),

    vscode.commands.registerCommand('skillDesk.enterLicense', async () => {
      if (!isConfigured()) {
        vscode.window.showInformationMessage('Skill Desk Pro is not on sale yet in this build.');
        return;
      }
      const key = await vscode.window.showInputBox({ prompt: 'Paste your Skill Desk Pro license key', password: true, ignoreFocusOut: true });
      if (!key) return;
      const r = await validateRemote(key, fetcher);
      if (r === 'valid') {
        await store.setKey(key.trim());
        await store.setState({ ok: true, checkedAt: Date.now(), lastOkAt: Date.now() });
        vscode.window.showInformationMessage('Skill Desk Pro activated. Thank you!');
      } else if (r === 'offline') {
        vscode.window.showWarningMessage('Could not reach the licence server. Check your connection and try again.');
      } else {
        vscode.window.showErrorMessage('That license key was not recognised.');
      }
    }),

    vscode.commands.registerCommand('skillDesk.removeLicense', async () => {
      await store.setKey(undefined);
      await store.setState(undefined);
      vscode.window.showInformationMessage('Skill Desk Pro license removed from this machine.');
    }),

    vscode.commands.registerCommand('skillDesk.buyPro', () => {
      if (!isConfigured()) {
        vscode.window.showInformationMessage('Skill Desk Pro is not on sale yet in this build.');
        return;
      }
      vscode.env.openExternal(vscode.Uri.parse(CONFIG.checkoutUrl));
    }),
  );

  tree.refresh();
}

export function deactivate() {}
