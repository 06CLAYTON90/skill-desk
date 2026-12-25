// Pure lint logic for Claude Code skills, sub-agents and slash commands.
// No VS Code imports here so it can be unit-tested with node:test.
import { parseDocument, isMap } from 'yaml';

export type Kind = 'skill' | 'agent' | 'command';
export type Severity = 'error' | 'warning' | 'info';

export interface Finding {
  severity: Severity;
  message: string;
  line: number; // 0-based line in the file
  field?: string;
}

export interface Parsed {
  hasFrontmatter: boolean;
  data: Record<string, unknown> | null;
  body: string;
  bodyStartLine: number;
  yamlErrors: { message: string; line: number }[];
  fieldLines: Record<string, number>;
  notAMap: boolean;
}

// Field lists from the Claude Code docs (code.claude.com/docs/en/claude-directory), read 21 Dec 2026.
export const SKILL_FIELDS = [
  'name', 'description', 'when_to_use', 'argument-hint', 'arguments', 'disable-model-invocation',
  'user-invocable', 'allowed-tools', 'disallowed-tools', 'model', 'effort', 'context', 'agent',
  'background', 'hooks', 'paths', 'shell', 'metadata', 'license', 'compatibility',
];
export const COMMAND_FIELDS = SKILL_FIELDS.filter(f => f !== 'name' && f !== 'paths');
export const AGENT_FIELDS = [
  'name', 'description', 'tools', 'disallowedTools', 'model', 'permissionMode', 'maxTurns',
  'autoCompactWindow', 'skills', 'mcpServers', 'hooks', 'memory', 'background', 'effort',
  'isolation', 'color', 'initialPrompt', 'omitClaudeMd', 'experimental',
];

const SKILL_BOOLEANS = ['disable-model-invocation', 'user-invocable', 'background'];
const AGENT_BOOLEANS = ['background', 'omitClaudeMd'];
const AGENT_MODELS = ['sonnet', 'opus', 'haiku', 'fable', 'inherit'];
const PERMISSION_MODES = ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions', 'plan', 'manual'];
const COLORS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const MEMORY_SCOPES = ['user', 'project', 'local'];
const LISTING_CAP = 1536;

export function splitFrontmatter(text: string): Parsed {
  const src = text.replace(/^\uFEFF/, '');
  const lines = src.split(/\r?\n/);
  const empty: Parsed = {
    hasFrontmatter: false, data: null, body: src, bodyStartLine: 0,
    yamlErrors: [], fieldLines: {}, notAMap: false,
  };
  if (lines.length === 0 || lines[0].trim() !== '---') return empty;
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') { end = i; break; }
  }
  if (end === -1) {
    return { ...empty, yamlErrors: [{ message: 'Frontmatter starts with --- but has no closing --- line.', line: 0 }] };
  }
  const yamlText = lines.slice(1, end).join('\n');
  const doc = parseDocument(yamlText, { prettyErrors: false, uniqueKeys: true });
  const yamlErrors = doc.errors.map(e => ({
    message: e.message.split('\n')[0],
    line: 1 + (e.linePos?.[0]?.line ? e.linePos[0].line - 1 : 0),
  }));
  const fieldLines: Record<string, number> = {};
  let data: Record<string, unknown> | null = null;
  let notAMap = false;
  if (yamlErrors.length === 0) {
    if (doc.contents === null) {
      data = {};
    } else if (isMap(doc.contents)) {
      data = doc.toJS() as Record<string, unknown>;
      for (const item of doc.contents.items) {
        const key = String((item.key as { value?: unknown })?.value ?? item.key);
        const range = (item.key as { range?: number[] })?.range;
        if (range) {
          fieldLines[key] = 1 + yamlText.slice(0, range[0]).split('\n').length - 1;
        }
      }
    } else {
      notAMap = true;
    }
  }
  return {
    hasFrontmatter: true, data, body: lines.slice(end + 1).join('\n'), bodyStartLine: end + 1,
    yamlErrors, fieldLines, notAMap,
  };
}

function badNameReason(name: string): string | null {
  if (name.length > 256) return 'is over 256 characters';
  if (/[<>]/.test(name)) return 'contains < or >';
  // control characters, zero-width, bidi controls, private use
  if (/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\ue000-\uf8ff]/.test(name)) {
    return 'contains a hidden, control or direction-changing character';
  }
  if (/[\u00a0\u2000-\u200a\u3000]/.test(name)) return 'contains a non-standard blank such as a no-break space';
  if (/^ | $/.test(name)) return 'starts or ends with a space';
  if (/  /.test(name)) return 'contains two spaces in a row';
  return null;
}

// Skills and sub-agents use different names for the same tool lists.
const OTHER_KIND: Record<string, string> = { tools: 'allowed-tools', 'allowed-tools': 'tools' };

function suggestField(field: string, known: string[]): string | null {
  if (known.includes(OTHER_KIND[field])) return OTHER_KIND[field];
  const norm = (s: string) => s.toLowerCase().replace(/[-_]/g, '');
  const hit = known.find(k => norm(k) === norm(field));
  if (hit && hit !== field) return hit;
  let best: string | null = null;
  let bestD = 3;
  for (const k of known) {
    const dist = editDistance(norm(k), norm(field));
    if (dist < bestD) { bestD = dist; best = k; }
  }
  return best;
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

export interface LintInput {
  kind: Kind;
  fileName: string; // base name, e.g. SKILL.md or reviewer.md
  text: string;
}

export function lint(input: LintInput): Finding[] {
  const out: Finding[] = [];
  const p = splitFrontmatter(input.text);
  const at = (field: string) => p.fieldLines[field] ?? 0;

  if (input.kind === 'skill' && input.fileName !== 'SKILL.md') {
    out.push({ severity: 'warning', line: 0, message: `Skill file is named "${input.fileName}". Claude Code looks for exactly "SKILL.md" in each skill folder.` });
  }

  for (const e of p.yamlErrors) {
    const hint = /nested mappings/i.test(e.message) ? '. A value that contains a colon followed by a space needs quotes around it.' : '';
    out.push({ severity: 'error', line: e.line, message: `Frontmatter YAML error: ${e.message}${hint}` });
  }
  if (p.yamlErrors.length) return out;

  if (p.notAMap) {
    out.push({ severity: 'error', line: 1, message: 'Frontmatter must be a set of "key: value" fields.' });
    return out;
  }

  if (!p.hasFrontmatter) {
    if (input.kind === 'agent') {
      out.push({ severity: 'error', line: 0, message: 'Sub-agent has no frontmatter. Claude Code needs at least "name" and "description" or it will not load this file.' });
    } else if (input.kind === 'skill') {
      out.push({ severity: 'warning', line: 0, message: 'No frontmatter. Claude Code will use the first non-empty line as the description; add a "description" so Claude knows when to use this skill.' });
    }
    if (!p.body.trim()) out.push({ severity: 'info', line: 0, message: 'File is empty.' });
    return out;
  }

  const d = p.data ?? {};
  const known = input.kind === 'agent' ? AGENT_FIELDS : input.kind === 'command' ? COMMAND_FIELDS : SKILL_FIELDS;

  for (const key of Object.keys(d)) {
    if (known.includes(key)) continue;
    if (input.kind === 'command' && (key === 'name' || key === 'paths')) {
      out.push({ severity: 'warning', line: at(key), field: key, message: `"${key}" is ignored in command files (.claude/commands). Move this to a skill folder if you need it.` });
      continue;
    }
    const s = suggestField(key, known);
    out.push({
      severity: 'warning', line: at(key), field: key,
      message: s ? `Unknown field "${key}". Did you mean "${s}"? Claude Code ignores unrecognised fields without an error.`
        : `Unknown field "${key}". Claude Code ignores unrecognised fields without an error.`,
    });
  }

  const str = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : undefined);

  if (input.kind === 'agent') {
    for (const req of ['name', 'description']) {
      if (d[req] === undefined || d[req] === null || (typeof d[req] === 'string' && !(d[req] as string).trim())) {
        out.push({ severity: 'error', line: 0, field: req, message: `Required field "${req}" is missing or empty. Claude Code skips sub-agents without it.` });
      }
    }
    const name = str('name');
    if (name && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) {
      out.push({ severity: 'warning', line: at('name'), field: 'name', message: `Sub-agent name "${name}" should use lowercase letters, digits and hyphens (e.g. code-reviewer).` });
    }
    const model = str('model');
    if (d.model !== undefined && !(model && (AGENT_MODELS.includes(model) || /^claude-[a-z0-9.-]+$/.test(model)))) {
      out.push({ severity: 'warning', line: at('model'), field: 'model', message: `Model "${String(d.model)}" is not one of ${AGENT_MODELS.join(', ')} or a full model ID such as claude-opus-5-5.` });
    }
    checkEnum(d, 'permissionMode', PERMISSION_MODES, at, out);
    checkEnum(d, 'color', COLORS, at, out);
    checkEnum(d, 'effort', EFFORTS, at, out);
    checkEnum(d, 'memory', MEMORY_SCOPES, at, out);
    if (d.isolation !== undefined && d.isolation !== 'worktree') {
      out.push({ severity: 'warning', line: at('isolation'), field: 'isolation', message: 'isolation only accepts "worktree".' });
    }
    if (d.maxTurns !== undefined && !(Number.isInteger(d.maxTurns) && (d.maxTurns as number) > 0)) {
      out.push({ severity: 'warning', line: at('maxTurns'), field: 'maxTurns', message: 'maxTurns should be a positive whole number.' });
    }
    if (d.autoCompactWindow !== undefined && !(typeof d.autoCompactWindow === 'number' && d.autoCompactWindow >= 100000)) {
      out.push({ severity: 'warning', line: at('autoCompactWindow'), field: 'autoCompactWindow', message: 'autoCompactWindow must be a token count of 100000 or more.' });
    }
    for (const k of ['tools', 'disallowedTools']) {
      if (typeof d[k] === 'string' && !(d[k] as string).trim()) {
        out.push({ severity: 'warning', line: at(k), field: k, message: `"${k}" is empty. Remove it, or list tools such as "Read, Grep, Glob".` });
      }
    }
    for (const b of AGENT_BOOLEANS) checkBool(d, b, at, out);
    if (!p.body.trim()) {
      out.push({ severity: 'info', line: p.bodyStartLine, message: 'No system prompt below the frontmatter. The sub-agent will run with no instructions of its own.' });
    }
  } else {
    // skills and commands
    if (input.kind === 'skill') {
      const name = str('name');
      if (name !== undefined) {
        const why = badNameReason(name);
        if (why) out.push({ severity: 'error', line: at('name'), field: 'name', message: `Skill name ${why}; Claude Code refuses names like this.` });
      }
    }
    const desc = str('description');
    if (d.description === undefined) {
      out.push({ severity: input.kind === 'skill' ? 'warning' : 'info', line: 0, field: 'description', message: 'No "description". Claude uses the description to decide when to apply it; the first line of the body is used instead.' });
    } else if (desc !== undefined && !desc.trim()) {
      out.push({ severity: 'warning', line: at('description'), field: 'description', message: '"description" is empty.' });
    }
    const listing = (desc ?? '') + (str('when_to_use') ?? '');
    if (listing.length > LISTING_CAP) {
      out.push({ severity: 'warning', line: at('description'), field: 'description', message: `description + when_to_use is ${listing.length} characters. Claude Code truncates it at ${LISTING_CAP} in the skill listing, so put the key use case first.` });
    }
    if (desc && /[<>]/.test(desc)) {
      out.push({ severity: 'info', line: at('description'), field: 'description', message: 'Angle brackets in the description are shown escaped (&lt; &gt;) in the skill listing.' });
    }
    for (const b of SKILL_BOOLEANS) checkBool(d, b, at, out);
    if (d.metadata !== undefined && (typeof d.metadata !== 'object' || d.metadata === null || Array.isArray(d.metadata))) {
      out.push({ severity: 'warning', line: at('metadata'), field: 'metadata', message: '"metadata" must be a map of key: value pairs; Claude Code drops other values.' });
    }
    if (d.effort !== undefined) checkEnum(d, 'effort', EFFORTS, at, out);
    if (d['user-invocable'] === false && d['disable-model-invocation'] === true) {
      out.push({ severity: 'warning', line: at('user-invocable'), field: 'user-invocable', message: 'Both user-invocable: false and disable-model-invocation: true are set, so nothing can ever run this.' });
    }
    if (!p.body.trim()) {
      out.push({ severity: 'info', line: p.bodyStartLine, message: 'No instructions below the frontmatter.' });
    }
  }
  return out;
}

function checkEnum(d: Record<string, unknown>, key: string, allowed: string[], at: (k: string) => number, out: Finding[]) {
  if (d[key] === undefined) return;
  if (typeof d[key] !== 'string' || !allowed.includes(d[key] as string)) {
    out.push({ severity: 'warning', line: at(key), field: key, message: `"${key}" should be one of: ${allowed.join(', ')}.` });
  }
}

function checkBool(d: Record<string, unknown>, key: string, at: (k: string) => number, out: Finding[]) {
  if (d[key] === undefined) return;
  if (typeof d[key] !== 'boolean') {
    out.push({ severity: 'warning', line: at(key), field: key, message: `"${key}" should be true or false (got ${JSON.stringify(d[key])}).` });
  }
}

/** The command name a skill or command file registers. */
export function commandName(kind: Kind, folderOrFile: string, text: string): string | null {
  if (kind === 'agent') return null;
  if (kind === 'skill') {
    const p = splitFrontmatter(text);
    const n = p.data && typeof p.data.name === 'string' ? (p.data.name as string).trim() : '';
    return n || folderOrFile;
  }
  return folderOrFile.replace(/\.md$/i, '');
}

export interface Entry { kind: Kind; scope: 'project' | 'user'; label: string; command: string | null; path: string }

/** Two skills/commands in the same scope that register the same /command. */
export function findCollisions(entries: Entry[]): Map<string, Entry[]> {
  const groups = new Map<string, Entry[]>();
  for (const e of entries) {
    if (!e.command) continue;
    const key = `${e.scope}:${e.command.toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  for (const [k, v] of groups) if (v.length < 2) groups.delete(k);
  return groups;
}

export const TEMPLATES = {
  skill: (name: string) => `---
name: ${name}
description: One sentence on what this skill does and when Claude should use it. Put the key use case first.
---

# ${name}

Step-by-step instructions for Claude go here.
`,
  agent: (name: string) => `---
name: ${name}
description: When Claude should delegate to this sub-agent.
tools: Read, Grep, Glob
model: inherit
---

You are a specialist. Describe the sub-agent's role, how it should work and what it should return.
`,
  command: (_name: string) => `---
description: What this command does.
argument-hint: [optional-argument]
---

Instructions for Claude. Use $ARGUMENTS for anything typed after the command.
`,
};

export function isValidNewName(n: string): boolean {
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(n) && n.length <= 64;
}
