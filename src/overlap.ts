// Finds skills whose descriptions compete for the same requests. Pure logic, no VS Code imports.
import { splitFrontmatter } from './lint';

export interface OverlapInput { label: string; path: string; text: string }
export interface Overlap { level: 'copy' | 'high' | 'possible'; score: number; a: OverlapInput; b: OverlapInput; shared: string[] }

const STOP = new Set(('a an and any are as asks at be been but by can code do does for from get given has have how if in into is it its like make '
  + 'more needs new not of on one only or other out over says should so such than that the their them then these they this those to up use used user '
  + 'users using want wants was what when where whether which while who will with without you your skill skills claude agent agents mentions trigger '
  + 'triggers task tasks also eg etc via all each every').split(' '));

/** Joins simple word forms: reviews, reviewing, reviewed -> review. */
export function fold(word: string): string {
  for (const end of ['ing', 'ers', 'er', 'ed', 'es', 's']) {
    if (end === 's' && /(ss|is|us)$/.test(word)) break;
    if (word.endsWith(end) && word.length - end.length >= 4) { word = word.slice(0, -end.length); break; }
  }
  return word.endsWith('e') && word.length > 4 ? word.slice(0, -1) : word;
}

const tokens = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(w => w.length > 1 && !STOP.has(w));

export function findOverlaps(skills: OverlapInput[]): Overlap[] {
  const docs = [];
  for (const s of skills) {
    const { data, body } = parse(s.text);
    if (data['disable-model-invocation'] === true) continue; // Claude never chooses these
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    const first = body.split(/\r?\n/).map(l => l.replace(/^[#\s]+/, '').trim()).find(Boolean) ?? '';
    const raw = tokens(`${text(data.name) || s.label} ${text(data.description) || first} ${text(data.when_to_use)}`);
    const count = new Map<string, number>(), shown = new Map<string, string>();
    for (const w of raw) {
      const f = fold(w);
      count.set(f, (count.get(f) ?? 0) + 1);
      if (!shown.has(f)) shown.set(f, w);
    }
    docs.push({ skill: s, body: body.trim(), count, shown, vec: new Map<string, number>() });
  }
  const seenIn = new Map<string, number>();
  for (const d of docs) for (const w of d.count.keys()) seenIn.set(w, (seenIn.get(w) ?? 0) + 1);
  for (const d of docs) {
    let sum = 0;
    for (const [w, c] of d.count) {
      const v = (1 + Math.log(c)) * (Math.log((1 + docs.length) / (1 + seenIn.get(w)!)) + 1);
      d.vec.set(w, v);
      sum += v * v;
    }
    for (const [w, v] of d.vec) d.vec.set(w, v / (Math.sqrt(sum) || 1));
  }
  const out: Overlap[] = [];
  for (let i = 0; i < docs.length; i++) {
    for (let j = i + 1; j < docs.length; j++) {
      const a = docs[i], b = docs[j];
      const shared = [...a.vec].filter(([w]) => b.vec.has(w)).map(([w, v]) => [w, v * b.vec.get(w)!] as const).sort((x, y) => y[1] - x[1]);
      const score = Math.round(100 * shared.reduce((n, [, v]) => n + v, 0));
      const level = a.body && a.body === b.body ? 'copy' : shared.length < 4 || score < 28 ? null : score >= 45 ? 'high' : 'possible';
      if (level) out.push({ level, score, a: a.skill, b: b.skill, shared: shared.slice(0, 6).map(([w]) => a.shown.get(w)!) });
    }
  }
  const order = { copy: 0, high: 1, possible: 2 };
  return out.sort((x, y) => order[x.level] - order[y.level] || y.score - x.score);
}

function parse(text: string): { data: Record<string, unknown>; body: string } {
  const p = splitFrontmatter(text);
  const m = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return { data: (p.data as Record<string, unknown> | null) ?? {}, body: m ? text.slice(m[0].length) : text };
}

/** File text must not be able to break the report's Markdown. */
const clean = (s: string) => s.replace(/[\x00-\x1f\x7f|`]/g, ' ');

export function overlapSection(found: Overlap[], limit = 25): string[] {
  if (!found.length) return [];
  const lines = ['## Overlapping skill descriptions', '',
    'These skills may compete for the same request. The score counts shared words, so read both before changing anything.', '',
    '| Level | Score | Skill A | Skill B | Shared words |', '|---|---|---|---|---|'];
  for (const o of found.slice(0, limit)) {
    lines.push(`| ${o.level} | ${o.score} | ${clean(o.a.label)} (${clean(o.a.path)}) | ${clean(o.b.label)} (${clean(o.b.path)}) | ${o.shared.map(clean).join(', ')} |`);
  }
  if (found.length > limit) lines.push('', `${found.length - limit} more pairs not shown.`);
  return [...lines, ''];
}
