import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint, splitFrontmatter, commandName, findCollisions, TEMPLATES, isValidNewName, Entry } from '../src/lint';

const msgs = (f: { message: string }[]) => f.map(x => x.message).join(' | ');

test('templates lint clean', () => {
  assert.deepEqual(lint({ kind: 'skill', fileName: 'SKILL.md', text: TEMPLATES.skill('demo') }), []);
  assert.deepEqual(lint({ kind: 'agent', fileName: 'demo.md', text: TEMPLATES.agent('demo') }), []);
  assert.deepEqual(lint({ kind: 'command', fileName: 'demo.md', text: TEMPLATES.command('demo') }), []);
});

test('CRLF and BOM are handled', () => {
  const t = '\uFEFF---\r\nname: x\r\ndescription: y\r\n---\r\nbody\r\n';
  assert.deepEqual(lint({ kind: 'agent', fileName: 'x.md', text: t }), []);
});

test('agent missing required fields is an error', () => {
  const f = lint({ kind: 'agent', fileName: 'a.md', text: '---\nname: a\n---\nhi' });
  assert.equal(f.filter(x => x.severity === 'error').length, 1);
  assert.match(msgs(f), /description/);
});

test('agent without frontmatter is an error', () => {
  const f = lint({ kind: 'agent', fileName: 'a.md', text: 'just text' });
  assert.equal(f[0].severity, 'error');
});

test('kebab-case agent field gets a camelCase suggestion', () => {
  const f = lint({ kind: 'agent', fileName: 'a.md', text: '---\nname: a\ndescription: d\ndisallowed-tools: Bash\nmax_turns: 3\n---\nx' });
  assert.match(msgs(f), /Did you mean "disallowedTools"/);
  assert.match(msgs(f), /Did you mean "maxTurns"/);
});

test('field line numbers point at the field', () => {
  const f = lint({ kind: 'agent', fileName: 'a.md', text: '---\nname: a\ndescription: d\ncolour: red\n---\nx' });
  const w = f.find(x => x.field === 'colour');
  assert.equal(w?.line, 3);
  assert.match(w!.message, /Did you mean "color"/);
});

test('agent enum checks', () => {
  const f = lint({ kind: 'agent', fileName: 'a.md', text: '---\nname: a\ndescription: d\nmodel: gpt-4\ncolor: magenta\npermissionMode: yolo\nmaxTurns: 0\nisolation: docker\nautoCompactWindow: 5000\n---\nx' });
  const m = msgs(f);
  for (const k of ['Model "gpt-4"', 'color', 'permissionMode', 'maxTurns', 'isolation', 'autoCompactWindow']) assert.match(m, new RegExp(k));
  assert.equal(f.every(x => x.severity === 'warning'), true);
});

test('full model ids are accepted', () => {
  assert.deepEqual(lint({ kind: 'agent', fileName: 'a.md', text: '---\nname: a\ndescription: d\nmodel: claude-opus-5-5\n---\nx' }), []);
});

test('YAML syntax error is reported as error with a line', () => {
  const f = lint({ kind: 'skill', fileName: 'SKILL.md', text: '---\nname: a\ndescription: "unclosed\n---\nx' });
  assert.equal(f[0].severity, 'error');
  assert.match(f[0].message, /YAML/);
});

test('missing closing --- is an error', () => {
  const f = lint({ kind: 'skill', fileName: 'SKILL.md', text: '---\nname: a\ndescription: b\n' });
  assert.equal(f[0].severity, 'error');
});

test('duplicate keys are a YAML error', () => {
  const f = lint({ kind: 'skill', fileName: 'SKILL.md', text: '---\nname: a\nname: b\ndescription: c\n---\nx' });
  assert.equal(f[0].severity, 'error');
});

test('skill name with angle brackets or double spaces is refused', () => {
  assert.equal(lint({ kind: 'skill', fileName: 'SKILL.md', text: '---\nname: a<b\ndescription: d\n---\nx' })[0].severity, 'error');
  assert.equal(lint({ kind: 'skill', fileName: 'SKILL.md', text: '---\nname: "a  b"\ndescription: d\n---\nx' })[0].severity, 'error');
  assert.equal(lint({ kind: 'skill', fileName: 'SKILL.md', text: '---\nname: "a\u200bb"\ndescription: d\n---\nx' })[0].severity, 'error');
});

test('long description warns about the 1536 cap', () => {
  const f = lint({ kind: 'skill', fileName: 'SKILL.md', text: `---\ndescription: ${'x'.repeat(1500)}\nwhen_to_use: ${'y'.repeat(100)}\n---\nbody` });
  assert.match(msgs(f), /1536/);
});

test('boolean fields must be booleans', () => {
  const f = lint({ kind: 'skill', fileName: 'SKILL.md', text: '---\ndescription: d\ndisable-model-invocation: "yes"\n---\nbody' });
  assert.match(msgs(f), /true or false/);
});

test('command files warn on name and paths', () => {
  const f = lint({ kind: 'command', fileName: 'c.md', text: '---\nname: c\npaths: src\ndescription: d\n---\nbody' });
  assert.equal(f.filter(x => /ignored in command files/.test(x.message)).length, 2);
});

test('command without frontmatter is fine', () => {
  assert.deepEqual(lint({ kind: 'command', fileName: 'c.md', text: 'Do the thing with $ARGUMENTS' }), []);
});

test('wrong SKILL.md casing warns', () => {
  assert.match(msgs(lint({ kind: 'skill', fileName: 'skill.md', text: TEMPLATES.skill('x') })), /exactly "SKILL.md"/);
});

test('unreachable skill warns', () => {
  const f = lint({ kind: 'skill', fileName: 'SKILL.md', text: '---\ndescription: d\nuser-invocable: false\ndisable-model-invocation: true\n---\nbody' });
  assert.match(msgs(f), /nothing can ever run this/);
});

test('frontmatter that is not a map is an error', () => {
  const f = lint({ kind: 'skill', fileName: 'SKILL.md', text: '---\n- a\n- b\n---\nbody' });
  assert.equal(f[0].severity, 'error');
});

test('empty frontmatter block parses as empty map', () => {
  const p = splitFrontmatter('---\n---\nbody');
  assert.deepEqual(p.data, {});
});

test('command names and collisions', () => {
  assert.equal(commandName('skill', 'folder', '---\nname: real\n---\n'), 'real');
  assert.equal(commandName('skill', 'folder', 'no fm'), 'folder');
  assert.equal(commandName('command', 'deploy.md', ''), 'deploy');
  const es: Entry[] = [
    { kind: 'skill', scope: 'project', label: 'a', command: 'deploy', path: '1' },
    { kind: 'command', scope: 'project', label: 'b', command: 'Deploy', path: '2' },
    { kind: 'command', scope: 'user', label: 'c', command: 'deploy', path: '3' },
  ];
  const c = findCollisions(es);
  assert.equal(c.size, 1);
  assert.equal([...c.values()][0].length, 2);
});

test('new-name validation', () => {
  assert.equal(isValidNewName('code-reviewer'), true);
  assert.equal(isValidNewName('Code Reviewer'), false);
  assert.equal(isValidNewName('a--b'), false);
});

test('names the right field when skill and sub-agent settings are mixed up', () => {
  const hint = (kind: 'skill' | 'agent', field: string) => lint({
    kind, fileName: kind === 'skill' ? 'SKILL.md' : 'a.md', text: `---\nname: a\ndescription: b\n${field}: Read\n---\nSteps\n`,
  }).find(f => f.field === field)?.message ?? '';
  assert.match(hint('skill', 'tools'), /Did you mean "allowed-tools"/);
  assert.match(hint('skill', 'disallowedTools'), /Did you mean "disallowed-tools"/);
  assert.match(hint('agent', 'allowed-tools'), /Did you mean "tools"/);
  assert.match(hint('agent', 'disallowed-tools'), /Did you mean "disallowedTools"/);
});
