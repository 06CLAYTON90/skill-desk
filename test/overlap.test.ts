import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { findOverlaps, overlapSection, fold } from '../src/overlap';
import { lint } from '../src/lint';

const sk = (label: string, description: string, extra = '', body = `Do ${label}.`) =>
  ({ label, path: `/x/${label}/SKILL.md`, text: `---\nname: ${label}\ndescription: ${description}\n${extra}---\n\n${body}\n` });
const others = [
  sk('invoice', 'Creates PDF invoices from a customer order spreadsheet'),
  sk('deploy', 'Ships the web service to staging and checks its health'),
  sk('translate', 'Turns English marketing copy into Hindi and Marathi'),
  sk('photos', 'Resizes and compresses pictures before they go on a website'),
];
const a = sk('api-docs', 'Helps with API documentation. Use for documenting APIs and endpoints.');
const b = sk('openapi-writer', 'Writes API documentation for endpoints. Use when documenting an API.');

test('unrelated skills are not paired', () => assert.deepEqual(findOverlaps(others), []));
test('competing descriptions are found, with readable shared words', () => {
  const o = findOverlaps([...others, a, b]);
  assert.equal(o.length, 1);
  assert.equal(o[0].level, 'high');
  assert.ok(o[0].shared.includes('documentation') && o[0].shared.includes('endpoints'), o[0].shared.join());
});
test('manual-only skills are left out', () => {
  assert.deepEqual(findOverlaps([...others, sk('api-docs', 'Helps with API documentation. Use for documenting APIs and endpoints.', 'disable-model-invocation: true\n'), b]), []);
});
test('identical instructions are a copy, empty bodies are not', () => {
  assert.equal(findOverlaps([sk('p', 'Sorts photographs by date for albums', '', 'Same'), sk('q', 'Prepares tax summaries every quarter', '', 'Same')])[0].level, 'copy');
  assert.deepEqual(findOverlaps([sk('p', 'Sorts photographs by date for albums', '', ''), sk('q', 'Prepares tax summaries every quarter', '', '')]), []);
});
test('broken, empty and CRLF files do not throw', () => {
  const t = (text: string, i: number) => ({ label: `s${i}`, path: 'p', text });
  assert.doesNotThrow(() => findOverlaps(['', '---\nname: x', '---\n: : :\n---\n', '---\n- a\n---\nb', a.text.replace(/\n/g, '\r\n')].map(t)));
  assert.deepEqual(findOverlaps([]), []);
});
test('report text cannot break the table', () => {
  const s = overlapSection([{ level: 'high', score: 50, a: { ...a, label: 'x|`y' }, b, shared: ['q|r'] }]).join('\n');
  assert.ok(!s.includes('x|') && !s.includes('q|r'));
  assert.deepEqual(overlapSection([]), []);
});
test('word forms join', () => { assert.equal(fold('reviews'), fold('reviewing')); assert.equal(fold('access'), 'access'); });
test('unquoted colon gets plain advice', () => {
  const f = lint({ kind: 'skill', fileName: 'SKILL.md', text: sk('x', 'Reviews code: finds bugs').text });
  assert.ok(f.some(x => /needs quotes around it/.test(x.message)));
});
test('web checker: sorts files by kind and finds the example clash', () => {
  const { check, EXAMPLE } = require('../../web/check.main.js');
  const r = check(EXAMPLE);
  assert.equal(r.overlaps.length, 1);
  assert.deepEqual(check([
    { path: '.claude/agents/x.md', text: 'a' }, { path: '.claude/commands/git/c.md', text: 'b' },
    { path: '.claude/skills/a/references/agents/foo.md', text: 'c' }, { path: 'README.md', text: '' },
    { path: '.claude\\skills\\w\\SKILL.md', text: 'd' },
  ]).items.map((i: any) => [i.kind, i.label]), [['agent', 'x'], ['command', 'git/c'], ['skill', 'w']]);
});
