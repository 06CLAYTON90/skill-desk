const { lint, commandName, findCollisions } = require('../out/src/lint');
const { findOverlaps } = require('../out/src/overlap');

/** files: [{ path, text }]. Returns everything the page shows. Pure, so it can be tested without a browser. */
function check(files) {
  const items = [];
  for (const f of files) {
    const parts = f.path.replace(/\\/g, '/').split('/').filter(Boolean);
    const file = parts[parts.length - 1] || '';
    const at = Math.max(parts.lastIndexOf('agents'), parts.lastIndexOf('commands'));
    let kind = null, label = '';
    if (file.toLowerCase() === 'skill.md') { kind = 'skill'; label = parts[parts.length - 2] || 'pasted skill'; }
    else if (at >= 0 && /\.md$/i.test(file) && !parts.includes('skills')) {
      kind = parts[at] === 'agents' ? 'agent' : 'command';
      label = parts.slice(at + 1).join('/').replace(/\.md$/i, '');
    }
    if (!kind) continue;
    items.push({ kind, label, path: f.path, scope: 'project', text: f.text,
      command: kind === 'agent' ? null : kind === 'command' ? label.split('/').pop() : commandName(kind, label, f.text),
      findings: lint({ kind, fileName: file, text: f.text }) });
  }
  const skills = items.filter(i => i.kind === 'skill');
  return { items, overlaps: findOverlaps(skills), collisions: [...findCollisions(items).values()] };
}

const EXAMPLE = [
  ['api-docs', 'name: api-docs\ndescription: Helps with API documentation. Use for documenting APIs and endpoints.'],
  ['openapi-writer', 'name: openapi-writer\ndescription: Writes API documentation for endpoints. Use when documenting an API.'],
  ['invoice', 'name: invoice\ndescription: Creates PDF invoices from a customer order spreadsheet\nallowed-tool: Read'],
  ['release-notes', 'name: release-notes\ndescription: Writes release notes: features, fixes and known problems'],
  ['photos', 'name: photos\ndescription: Resizes and compresses pictures before they go on a website'],
].map(([n, y]) => ({ path: `skills/${n}/SKILL.md`, text: `---\n${y}\n---\n\nSteps for ${n}.\n` }));

if (typeof document === 'undefined') module.exports = { check, EXAMPLE };
else start();

function start() {
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
  const LIMIT = 2000;

  function show(files, note) {
    const r = check(files), out = $('results');
    out.replaceChildren();
    out.hidden = false;
    const problems = r.items.filter(i => i.findings.length);
    if (!r.items.length) {
      out.append(el('h2', 'No skills found'), el('p', 'Choose the .claude folder itself, or a folder that has SKILL.md files inside it.'));
    } else {
      out.append(el('h2', 'Results'));
      const n = (c, one, many) => `${c} ${c === 1 ? one : many}`;
      out.append(el('p', `${n(r.items.length, 'file', 'files')} checked: ${n(r.overlaps.length, 'overlapping pair', 'overlapping pairs')}, ${n(r.collisions.length, 'name clash', 'name clashes')}, ${n(problems.length, 'file', 'files')} with problems.${note ? ' ' + note : ''}`));
      if (r.overlaps.length) {
        out.append(el('h3', 'Skills competing for the same request'));
        const wrap = el('div', '', 'scroll'), t = el('table'), head = el('tr');
        for (const h of ['Level', 'Score', 'Skills', 'Words they share']) { const th = el('th', h); th.scope = 'col'; head.append(th); }
        t.append(head);
        for (const o of r.overlaps.slice(0, 50)) {
          const tr = el('tr');
          tr.append(el('td', o.level), el('td', o.level === 'copy' ? 'same text' : String(o.score)), el('td', `${o.a.label} and ${o.b.label}`), el('td', o.shared.join(', ')));
          t.append(tr);
        }
        wrap.append(t);
        out.append(wrap);
        if (r.overlaps.length > 50) out.append(el('p', `${r.overlaps.length - 50} more pairs not shown.`, 'muted'));
        out.append(el('p', '"Copy" means identical instructions. A high score is a reason to read both, not proof of a problem.', 'muted'));
      }
      if (r.collisions.length) {
        out.append(el('h3', 'Same /name used more than once'));
        const ul = el('ul');
        for (const g of r.collisions) ul.append(el('li', `/${g[0].command}: ${g.map(x => x.path).join(', ')}`));
        out.append(ul);
      }
      if (problems.length) {
        out.append(el('h3', 'Problems inside files'));
        for (const i of problems) {
          out.append(el('p', `${i.label} (${i.kind})`, 'file'));
          const ul = el('ul');
          for (const f of i.findings) { const li = el('li'); li.append(el('strong', f.severity), ` line ${f.line + 1}: ${f.message}`); ul.append(li); }
          out.append(ul);
        }
      }
      if (!r.overlaps.length && !r.collisions.length && !problems.length) out.append(el('p', 'Nothing to fix. If a skill still does not start, try the checklist below.'));
    }
    out.focus();
  }

  $('folder').addEventListener('change', async e => {
    const all = [...e.target.files].filter(f => /\.md$/i.test(f.name) && f.size < 1e6 && !/(^|\/)(node_modules|\.git)\//.test(f.webkitRelativePath))
      .filter(f => /^skill\.md$/i.test(f.name) || /(^|\/)(agents|commands)\//.test(f.webkitRelativePath));
    const files = await Promise.all(all.slice(0, LIMIT).map(async f => ({ path: f.webkitRelativePath || f.name, text: await f.text() })));
    e.target.value = '';
    show(files, all.length > LIMIT ? `Only the first ${LIMIT} files were read.` : '');
  });
  $('example').addEventListener('click', () => show(EXAMPLE, 'This is a made-up example.'));
  $('checkPaste').addEventListener('click', () => {
    const text = $('paste').value;
    if (text.trim()) show([{ path: 'pasted skill/SKILL.md', text }], '');
    else $('paste').focus();
  });
}
