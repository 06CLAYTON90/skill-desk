// End-to-end smoke test of extension.ts against a minimal in-memory mock of the VS Code API,
// using real files in a temporary folder. Exercises activation, scanning, tree, diagnostics and commands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
const Module = require('module');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skilldesk-'));
const home = path.join(tmp, 'home');
const ws = path.join(tmp, 'ws');
process.env.USERPROFILE = home;
process.env.HOME = home;

function write(p: string, s: string) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); }

write(path.join(ws, '.claude/skills/deploy/SKILL.md'), '---\nname: deploy\ndescription: Deploy the app\n---\nSteps');
write(path.join(ws, '.claude/skills/broken/SKILL.md'), '---\nname: broken\ndescription: "unterminated\n---\nx');
write(path.join(ws, '.claude/agents/reviewer.md'), '---\nname: reviewer\ndescription: Reviews code\ncolour: red\n---\nYou review.');
write(path.join(ws, '.claude/agents/nofm.md'), 'no frontmatter');
write(path.join(ws, '.claude/commands/deploy.md'), '---\ndescription: dup name\n---\nx');
write(path.join(ws, '.claude/commands/git/commit.md'), 'Commit $ARGUMENTS');
write(path.join(home, '.claude/skills/personal/SKILL.md'), '---\ndescription: mine\n---\nbody');

// ---- minimal vscode mock ----
const registered: Record<string, (...a: any[]) => any> = {};
const diagnostics = new Map<string, any[]>();
let treeProvider: any;
const inputQueue: (string | undefined)[] = [];
const infoMessages: string[] = [];
let opened: string[] = [];

class Uri {
  constructor(public fsPath: string) {}
  static file(p: string) { return new Uri(path.resolve(p)); }
  static joinPath(u: Uri, ...parts: string[]) { return new Uri(path.join(u.fsPath, ...parts)); }
  static parse(s: string) { return new Uri(s); }
  toString() { return this.fsPath; }
}
class EventEmitter { private l: any[] = []; event = (f: any) => { this.l.push(f); return { dispose() {} }; }; fire(x: any) { this.l.forEach(f => f(x)); } }
class TreeItem { description?: string; tooltip?: any; iconPath?: any; command?: any; contextValue?: string; resourceUri?: any; constructor(public label: string, public collapsibleState: number) {} }
class ThemeIcon { constructor(public id: string, public color?: any) {} }
class ThemeColor { constructor(public id: string) {} }
class MarkdownString { constructor(public value: string) {} }
class Range { constructor(public a: number, public b: number, public c: number, public d: number) {} }
class Diagnostic { source?: string; constructor(public range: Range, public message: string, public severity: number) {} }
class RelativePattern { constructor(public base: any, public pattern: string) {} }
const FileType = { File: 1, Directory: 2 };
const disposable = { dispose() {} };
const watcher = { onDidChange() {}, onDidCreate() {}, onDidDelete() {}, dispose() {} };

const vscodeMock = {
  Uri, EventEmitter, TreeItem, ThemeIcon, ThemeColor, MarkdownString, Range, Diagnostic, RelativePattern, FileType,
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
  workspace: {
    workspaceFolders: [{ uri: Uri.file(ws) }],
    getConfiguration: () => ({ get: (_k: string, d: any) => d }),
    createFileSystemWatcher: () => watcher,
    onDidChangeTextDocument: () => disposable,
    onDidChangeWorkspaceFolders: () => disposable,
    onDidChangeConfiguration: () => disposable,
    openTextDocument: async (o: any) => ({ content: o.content }),
    fs: {
      stat: async (u: Uri) => { fs.statSync(u.fsPath); return {}; },
      readDirectory: async (u: Uri) => fs.readdirSync(u.fsPath, { withFileTypes: true })
        .map(d => [d.name, d.isDirectory() ? FileType.Directory : FileType.File]),
      readFile: async (u: Uri) => fs.readFileSync(u.fsPath),
      writeFile: async (u: Uri, b: Uint8Array) => { fs.mkdirSync(path.dirname(u.fsPath), { recursive: true }); fs.writeFileSync(u.fsPath, b); },
      rename: async (a: Uri, b: Uri) => fs.renameSync(a.fsPath, b.fsPath),
      copy: async (a: Uri, b: Uri) => fs.cpSync(a.fsPath, b.fsPath, { recursive: true }),
      delete: async (u: Uri) => fs.rmSync(u.fsPath, { recursive: true }),
    },
  },
  languages: {
    createDiagnosticCollection: () => ({
      clear: () => diagnostics.clear(),
      set: (u: Uri, d: any[]) => diagnostics.set(u.fsPath, d),
      dispose() {},
    }),
  },
  window: {
    registerTreeDataProvider: (_id: string, p: any) => { treeProvider = p; return disposable; },
    showInputBox: async () => inputQueue.shift(),
    showQuickPick: async (items: any[]) => items[0],
    showInformationMessage: async (m: string) => { infoMessages.push(m); return undefined; },
    showWarningMessage: async (m: string) => { infoMessages.push(m); return undefined; },
    showErrorMessage: async (m: string) => { infoMessages.push(m); return undefined; },
    showTextDocument: async (d: any) => { opened.push(d.fsPath ?? 'untitled'); },
  },
  commands: {
    registerCommand: (id: string, f: any) => { registered[id] = f; return disposable; },
    executeCommand: async (id: string, ...a: any[]) => registered[id]?.(...a),
  },
  env: { openExternal: async () => true },
};

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req: string, ...rest: any[]) {
  if (req === 'vscode') return 'vscode';
  return origResolve.call(this, req, ...rest);
};
require.cache['vscode'] = { id: 'vscode', filename: 'vscode', loaded: true, exports: vscodeMock } as any;

const secrets = new Map<string, string>();
const gstate = new Map<string, any>();
const ctx: any = {
  subscriptions: [],
  secrets: { get: async (k: string) => secrets.get(k), store: async (k: string, v: string) => { secrets.set(k, v); }, delete: async (k: string) => { secrets.delete(k); } },
  globalState: { get: (k: string) => gstate.get(k), update: async (k: string, v: any) => { gstate.set(k, v); } },
};

const ext = require('../src/extension');
const tick = () => new Promise(r => setTimeout(r, 50));

test('activation scans project and personal scopes', async () => {
  ext.activate(ctx);
  await tick();
  const items = treeProvider.items;
  const labels = items.map((i: any) => `${i.scope}/${i.kind}/${i.label}`).sort();
  assert.deepEqual(labels, [
    'project/agent/nofm', 'project/agent/reviewer', 'project/command/deploy', 'project/command/git/commit',
    'project/skill/broken', 'project/skill/deploy', 'user/skill/personal',
  ]);
  const roots = treeProvider.getChildren();
  assert.equal(roots.length, 4); // project skills, agents, commands + personal skills
  const ti = treeProvider.getTreeItem(roots[0]);
  assert.match(ti.label, /Skills \(project\)/);
  assert.match(ti.description, /1 error/);
});

test('diagnostics: errors, typo suggestion, collision', async () => {
  const d = (rel: string) => diagnostics.get(path.join(ws, '.claude', rel)) ?? [];
  assert.equal(d('skills/broken/SKILL.md')[0].severity, 0);
  assert.match(d('agents/reviewer.md').map((x: any) => x.message).join(), /Did you mean "color"/);
  assert.equal(d('agents/nofm.md')[0].severity, 0);
  assert.match(d('commands/deploy.md').map((x: any) => x.message).join(), /also registers \/deploy/);
  assert.match(d('skills/deploy/SKILL.md').map((x: any) => x.message).join(), /also registers \/deploy/);
  assert.equal(d('commands/git/commit.md').length, 0);
});

test('tree item for clean skill shows command and pass icon', async () => {
  const groups = treeProvider.getChildren();
  const personal = groups.find((g: any) => g.scope === 'user');
  const [node] = treeProvider.getChildren(personal);
  const ti = treeProvider.getTreeItem(node);
  assert.equal(ti.description, '/personal');
  assert.equal(ti.iconPath.id, 'pass');
  assert.equal(ti.contextValue, 'entry-skill');
});

test('new skill / agent / command are created from templates and lint clean', async () => {
  inputQueue.push('fresh-skill');
  await registered['skillDesk.newSkill']();
  inputQueue.push('fresh-agent');
  await registered['skillDesk.newAgent']();
  inputQueue.push('fresh-cmd');
  await registered['skillDesk.newCommand']();
  await tick();
  for (const rel of ['skills/fresh-skill/SKILL.md', 'agents/fresh-agent.md', 'commands/fresh-cmd.md']) {
    const p = path.join(ws, '.claude', rel);
    assert.ok(fs.existsSync(p), rel);
    assert.equal(diagnostics.get(p), undefined, rel + ' should lint clean');
  }
});

test('creating over an existing file is refused', async () => {
  const before = fs.readFileSync(path.join(ws, '.claude/skills/deploy/SKILL.md'), 'utf8');
  inputQueue.push('deploy');
  await registered['skillDesk.newSkill']();
  assert.equal(fs.readFileSync(path.join(ws, '.claude/skills/deploy/SKILL.md'), 'utf8'), before);
  assert.match(infoMessages.at(-1)!, /already exists/);
});

test('Pro features are gated when unlicensed and files are untouched', async () => {
  const groups = treeProvider.getChildren();
  const skills = groups.find((g: any) => g.scope === 'project' && g.kind === 'skill');
  const node = treeProvider.getChildren(skills).find((n: any) => n.item.label === 'deploy');
  await registered['skillDesk.toggleEnabled'](node);
  assert.ok(fs.existsSync(path.join(ws, '.claude/skills/deploy/SKILL.md')));
  assert.match(infoMessages.at(-1)!, /Skill Desk Pro/);
  await registered['skillDesk.lintReport']();
  assert.match(infoMessages.at(-1)!, /Skill Desk Pro/);
});

test('with a licence: disable, re-enable, duplicate, lint report', async () => {
  const lic = require('../src/license');
  const saved = { ...lic.CONFIG };
  lic.CONFIG.organizationId = '00000000-0000-4000-8000-000000000000';
  const realFetch = globalThis.fetch;
  (globalThis as any).fetch = async () => ({ status: 200 });
  try {
    inputQueue.push('TEST-KEY');
    await registered['skillDesk.enterLicense']();
    assert.match(infoMessages.at(-1)!, /activated/);
    assert.equal(secrets.get('skillDesk.licenseKey'), 'TEST-KEY');

    const find = (label: string) => {
      const g = treeProvider.getChildren().find((x: any) => x.scope === 'project' && x.kind === 'skill');
      return treeProvider.getChildren(g).find((n: any) => n.item.label === label);
    };
    await registered['skillDesk.toggleEnabled'](find('deploy'));
    const dis = path.join(ws, '.claude/skills/deploy/SKILL.md.disabled');
    assert.ok(fs.existsSync(dis));
    // disabled skill no longer collides with /deploy command
    assert.equal((diagnostics.get(path.join(ws, '.claude/commands/deploy.md')) ?? []).length, 0);
    const n = find('deploy');
    assert.equal(n.item.disabled, true);
    assert.equal(treeProvider.getTreeItem(n).iconPath.id, 'circle-slash');
    await registered['skillDesk.toggleEnabled'](n);
    assert.ok(fs.existsSync(path.join(ws, '.claude/skills/deploy/SKILL.md')));

    inputQueue.push('deploy-staging');
    await registered['skillDesk.duplicate'](find('deploy'));
    const dup = fs.readFileSync(path.join(ws, '.claude/skills/deploy-staging/SKILL.md'), 'utf8');
    assert.match(dup, /^---\nname: deploy-staging\n/);

    const agentGroup = treeProvider.getChildren().find((x: any) => x.scope === 'project' && x.kind === 'agent');
    const rev = treeProvider.getChildren(agentGroup).find((n: any) => n.item.label === 'reviewer');
    inputQueue.push('reviewer-two');
    await registered['skillDesk.duplicate'](rev);
    assert.match(fs.readFileSync(path.join(ws, '.claude/agents/reviewer-two.md'), 'utf8'), /name: reviewer-two/);

    let report = '';
    vscodeMock.workspace.openTextDocument = async (o: any) => { report = o.content; return { content: o.content }; };
    await registered['skillDesk.lintReport']();
    assert.match(report, /files checked/);
    assert.match(report, /broken/);
    assert.match(report, /Name collisions/);
    assert.match(report, /1 overlapping skill pair\./); // the copy made by Duplicate above
    assert.match(report, /\| copy \|/);
    write(path.join(ws, '.claude/skills/api-docs/SKILL.md'), '---\nname: api-docs\ndescription: Helps with API documentation. Use for documenting APIs and endpoints.\n---\nA');
    write(path.join(ws, '.claude/skills/openapi/SKILL.md'), '---\nname: openapi\ndescription: Writes API documentation for endpoints. Use when documenting an API.\n---\nB');
    await registered['skillDesk.lintReport']();
    assert.match(report, /2 overlapping skill pairs\./);
    assert.match(report, /## Overlapping skill descriptions[\s\S]*api-docs[\s\S]*openapi/);
    fs.rmSync(path.join(ws, '.claude/skills/api-docs'), { recursive: true });
    fs.rmSync(path.join(ws, '.claude/skills/openapi'), { recursive: true });

    await registered['skillDesk.removeLicense']();
    assert.equal(secrets.get('skillDesk.licenseKey'), undefined);
  } finally {
    Object.assign(lic.CONFIG, saved);
    (globalThis as any).fetch = realFetch;
  }
});

test('licence command: unconfigured, invalid, offline, revoked, live Polar', async () => {
  const lic = require('../src/license');
  const saved = { ...lic.CONFIG };
  const realFetch = globalThis.fetch;
  const DAY = 24 * 3600 * 1000;
  const find = (label: string) => {
    const g = treeProvider.getChildren().find((x: any) => x.scope === 'project' && x.kind === 'skill');
    return treeProvider.getChildren(g).find((n: any) => n.item.label === label);
  };
  try {
    // unconfigured build: never asks for a key, never calls the network
    lic.CONFIG.organizationId = 'POLAR_ORG_ID_TBD';
    let calls = 0;
    (globalThis as any).fetch = async () => { calls++; return { status: 200 }; };
    await registered['skillDesk.enterLicense']();
    assert.match(infoMessages.at(-1)!, /not on sale yet/);
    await registered['skillDesk.buyPro']();
    assert.match(infoMessages.at(-1)!, /not on sale yet/);
    assert.equal(calls, 0);

    lic.CONFIG.organizationId = '00000000-0000-4000-8000-000000000000';
    // invalid key: error shown, nothing stored, Pro stays locked
    (globalThis as any).fetch = async () => ({ status: 404, json: async () => ({ error: 'ResourceNotFound' }) });
    inputQueue.push('WRONG-KEY');
    await registered['skillDesk.enterLicense']();
    assert.match(infoMessages.at(-1)!, /not recognised/);
    assert.equal(secrets.get('skillDesk.licenseKey'), undefined);
    await registered['skillDesk.lintReport']();
    assert.match(infoMessages.at(-1)!, /part of Skill Desk Pro/);

    // offline while activating: warning, nothing stored
    (globalThis as any).fetch = async () => { throw new TypeError('fetch failed'); };
    inputQueue.push('GOOD-KEY');
    await registered['skillDesk.enterLicense']();
    assert.match(infoMessages.at(-1)!, /Could not reach/);
    assert.equal(secrets.get('skillDesk.licenseKey'), undefined);

    // activate, then go offline 10 days later: still Pro (grace)
    (globalThis as any).fetch = async () => ({ status: 200, json: async () => ({ status: 'granted', organization_id: lic.CONFIG.organizationId }) });
    inputQueue.push('GOOD-KEY');
    await registered['skillDesk.enterLicense']();
    assert.match(infoMessages.at(-1)!, /activated/);
    const st = gstate.get('skillDesk.licenseState');
    gstate.set('skillDesk.licenseState', { ...st, checkedAt: st.checkedAt - 10 * DAY, lastOkAt: st.lastOkAt - 10 * DAY });
    (globalThis as any).fetch = async () => { throw new TypeError('fetch failed'); };
    const before = infoMessages.length;
    let report = '';
    vscodeMock.workspace.openTextDocument = async (o: any) => { report = o.content; return { content: o.content }; };
    await registered['skillDesk.lintReport']();
    assert.match(report, /files checked/);
    assert.equal(infoMessages.length, before);

    // refunded/revoked: next check says 404 -> locked, and stays locked when offline afterwards
    (globalThis as any).fetch = async () => ({ status: 404, json: async () => ({}) });
    await registered['skillDesk.toggleEnabled'](find('deploy'));
    assert.match(infoMessages.at(-1)!, /part of Skill Desk Pro/);
    assert.ok(fs.existsSync(path.join(ws, '.claude/skills/deploy/SKILL.md')));
    (globalThis as any).fetch = async () => { throw new TypeError('fetch failed'); };
    await registered['skillDesk.lintReport']();
    assert.match(infoMessages.at(-1)!, /part of Skill Desk Pro/);
    await registered['skillDesk.removeLicense']();

    // the real Polar endpoint rejects a made-up key (skipped when there is no network)
    (globalThis as any).fetch = realFetch;
    inputQueue.push('SKDP-FAKE-0000-0000');
    await registered['skillDesk.enterLicense']();
    assert.match(infoMessages.at(-1)!, /not recognised|Could not reach/);
    assert.equal(secrets.get('skillDesk.licenseKey'), undefined);
    console.log('# live Polar answer:', infoMessages.at(-1));
  } finally {
    Object.assign(lic.CONFIG, saved);
    (globalThis as any).fetch = realFetch;
  }
});

test('cleanup', () => { fs.rmSync(tmp, { recursive: true, force: true }); });
