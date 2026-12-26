(function () {
  'use strict';
  const C = window.RemitCore, CFG = window.REMIT_CONFIG, $ = id => document.getElementById(id);
  const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props || {}); n.append(...kids); return n; };
  const FIELDS = [['supplier', 'Supplier'], ['number', 'Bill number'], ['date', 'Bill date'], ['dueDate', 'Due date'], ['total', 'Bill total'], ['paid', 'Amount paid'], ['due', 'Amount due'], ['currency', 'Currency'], ['email', 'Supplier email'], ['type', 'Type'], ['status', 'Status']];
  let fonts = null, fontState = '', delimiter = ',';
  let rows = null, headerAt = 0, map = {}, result = null, logo = null, selected = '', pro = false, saved = null;
  const keyOf = C.groupKey;

  function load(text, name) {
    result = null; $('work').hidden = true; $('done').textContent = ''; $('fileName').textContent = name; $('currency').value = ''; $('decimal').value = '';
    $('anonymise').disabled = true; $('anonDone').textContent = '';
    try { ({ rows, delimiter } = C.parseCsv(text)); } catch (e) { rows = null; return fail([e.message]); }
    if (rows.length < 2) { rows = null; return fail(['This file has no rows to read. Export your bills as CSV and try again.']); }
    headerAt = C.findHeader(rows); map = C.guessColumns(rows[headerAt]);
    $('columnFields').replaceChildren(...FIELDS.map(([f, label]) => {
      const s = el('select', { onchange: () => { map[f] = Number(s.value); read(true); } }, el('option', { value: -1, textContent: 'Not in this file' }), ...rows[headerAt].map((h, i) => el('option', { value: i, textContent: h || 'Column ' + (i + 1) })));
      s.value = map[f]; return el('label', { textContent: label }, s);
    }));
    $('columns').hidden = false; $('anonymise').disabled = false; read(true);
  }
  function fail(list) {
    const more = list.length > 8 ? `\nand ${list.length - 8} more` : '';
    $('problems').textContent = list.slice(0, 8).join('\n') + more; $('problems').hidden = !list.length;
  }
  function read(resetBasis) {
    if (!rows) return;
    const cur = $('currency').value.trim().toUpperCase();
    result = C.readBills(rows, headerAt, map, { currency: /^[A-Z]{3}$/.test(cur) ? cur : '', decimal: $('decimal').value });
    fail(result.problems);
    if (result.problems.length) { $('columns').open = true; $('work').hidden = true; return; }
    if (resetBasis) $('basis').value = C.defaultBasis(result.bills);
    select();
    $('notes').replaceChildren(...result.notes.slice(0, 12).map(n => el('li', { textContent: n })), ...(result.notes.length > 12 ? [el('li', { textContent: `${result.notes.length - 12} more like these.` })] : []));
    $('work').hidden = false; selected = ''; conflicts(); suppliers(); refresh();
  }

  // Paid amounts are history, so nothing is ticked and no payment date is assumed. Unpaid bills start ticked.
  let history = false;
  function select() {
    history = C.startSelection(result, basis());
    $('date').value = history ? '' : today();
    $('basisNote').textContent = history ? 'Xero gives the total paid on each bill so far. It does not say when, or in how many payments. Tick only the bills covered by one payment, correct any amount that was paid in parts, and enter that payment\'s date above.'
      : basis() === 'due' ? 'These bills are ticked as if you are paying them all now. Untick any this payment does not cover.' : '';
  }

  // A repeated bill number needs a choice. Nothing is chosen for the user.
  function conflicts() {
    const list = result.conflicts; $('conflicts').hidden = !list.length;
    $('conflictList').replaceChildren(...list.map((c, i) => {
      const money = (b, f, label) => (b[f] == null ? '' : `${label} ${C.formatMinor(b[f], b.currency)}`);
      const option = (value, text) => { const r = el('input', { type: 'radio', name: 'conflict' + i }); r.onchange = () => { C.resolve(c, value); suppliers(); refresh(); }; return el('label', { className: 'choice' }, r, el('span', { textContent: text })); };
      return el('fieldset', {}, el('legend', { textContent: `${c.supplier}, bill ${c.number}` }),
        ...c.bills.map(b => option(b.row, `Use only row ${b.row}: ${[b.date, b.credit ? 'credit note' : '', b.currency, money(b, 'total', 'total'), money(b, 'paid', 'paid'), money(b, 'due', 'due')].filter(Boolean).join(', ')}`)),
        option('all', c.bills.length === 2 ? 'Keep both: they are separate bills' : 'Keep all: they are separate bills'), option('none', 'Leave them all out'));
    }));
  }
  async function loadFonts() {
    fontState = 'loading';
    try {
      const get = async n => { const r = await fetch('fonts/NotoSans-' + n + '.ttf'); if (!r.ok) throw new Error(r.status); return C.readFont(await r.arrayBuffer()); };
      const [regular, bold] = await Promise.all([get('Regular'), get('Bold')]); fonts = { regular, bold }; fontState = 'ready';
    } catch { fontState = 'failed'; }
    refresh();
  }

  const basis = () => $('basis').value;
  const amount = b => (b.amount != null ? b.amount : C.amountFor(b, basis()));
  const plain = (n, c) => C.formatMinor(n, c).replace(/,/g, '');
  function suppliers() {
    const by = new Map();
    result.bills.forEach(b => { const k = keyOf(b); if (!by.has(k)) by.set(k, []); by.get(k).push(b); });
    const list = [...by].sort((a, b) => a[1][0].supplier.localeCompare(b[1][0].supplier) || a[1][0].currency.localeCompare(b[1][0].currency));
    if (!by.has(selected)) selected = list[0][0];
    $('suppliers').replaceChildren(...list.map(([k, bills]) => {
      const sum = el('span'), d = el('details', { className: 'supplier' }, el('summary', {}, el('b', { textContent: bills[0].supplier }), sum));
      d.dataset.key = k; d.bills = bills; d.sum = sum;
      d.addEventListener('toggle', () => { if (!d.open) return; if (!d.filled) fill(d); selected = k; slip(); });
      return d;
    }));
  }
  function fill(d) {
    d.filled = true;
    const copied = el('span', { className: 'quiet' }); copied.setAttribute('role', 'status');
    d.append(...d.bills.map((b, i) => {
      const id = 'b' + b.row, tick = el('input', { type: 'checkbox', id, checked: b.include !== false }), clash = result.conflicts.some(c => c.bills.includes(b));
      if (clash) { tick.disabled = true; tick.checked = !!b.include; }
      const inp = el('input', { type: 'text', inputMode: 'decimal', value: plain(amount(b), b.currency) });
      inp.setAttribute('aria-label', `Amount for bill ${b.number || i + 1} in ${b.currency}`);
      tick.onchange = () => { b.include = tick.checked; refresh(d); };
      inp.oninput = () => { const v = C.toMinor(inp.value, '.', b.currency); b.bad = v === null || Number.isNaN(v); inp.setAttribute('aria-invalid', b.bad); if (!b.bad) b.amount = v; refresh(d); };
      return el('div', { className: 'bill' }, tick, el('label', { htmlFor: id }, b.number || 'No number', el('small', { textContent: [b.date, b.dueDate ? 'due ' + b.dueDate : '', b.credit ? 'credit note' : '', b.total == null ? '' : 'bill total ' + C.formatMinor(b.total, b.currency), clash ? 'repeated number, choose above' : ''].filter(Boolean).join(', ') })), inp);
    }), el('div', { className: 'tools' }, ...[['Tick all', true], ['Untick all', false]].map(([label, on]) => el('button', { type: 'button', className: 'plain', textContent: label, onclick: () => d.querySelectorAll('.bill input[type=checkbox]:not(:disabled)').forEach(x => { if (x.checked !== on) { x.checked = on; x.onchange(); } }) })), el('button', { type: 'button', className: 'plain', textContent: 'Copy email text', onclick: async () => {
      if (C.heldKeys(result.conflicts).has(d.dataset.key)) { copied.textContent = 'Settle the repeated bill number first.'; return; }
      const g = groups().find(g => keyOf(g) === d.dataset.key); if (!g) { copied.textContent = 'Tick at least one bill first.'; return; }
      try { await navigator.clipboard.writeText(C.emailText(g, info())); copied.textContent = 'Email text copied.'; } catch { copied.textContent = 'Your browser blocked copying. The text is also in the ZIP.'; }
    } }), copied));
  }
  const groups = () => (result ? C.group(result.bills, basis()) : []);
  const today = () => { const now = new Date(); return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-'); };
  const niceDate = v => { if (!v) return ''; const [y, m, d] = v.split('-').map(Number); return `${d} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} ${y}`; };
  const info = () => ({ company: $('company').value.trim(), address: $('address').value.trim(), contact: $('contact').value.trim(), date: niceDate($('date').value), reference: $('reference').value.trim(), note: $('note').value.trim(), logo, footer: CFG.checkoutUrl && !pro ? 'Made with RemitSheet' : '' });

  let state = {};
  function refresh() {
    if (!result) return;
    const held = C.heldKeys(result.conflicts), all = groups(), byKey = new Map(all.map(g => [keyOf(g), g]));
    document.querySelectorAll('.supplier').forEach(d => { const g = byKey.get(d.dataset.key); d.sum.textContent = held.has(d.dataset.key) ? 'Needs a choice' : g ? `${g.currency} ${C.formatMinor(g.total, g.currency)}` : 'Nothing ticked'; });
    const free = all.filter(g => !held.has(keyOf(g))), ready = free.filter(g => g.total > 0), negative = free.filter(g => g.total <= 0), onSale = !!CFG.checkoutUrl;
    const bad = result.bills.filter(b => b.bad && b.include !== false), over = onSale && !pro && ready.length > CFG.freeSuppliers;
    const waiting = [...held].map(k => { const b = result.bills.find(b => keyOf(b) === k); return all.find(g => keyOf(g) === k) || { supplier: b.supplier, currency: b.currency, total: 0 }; });
    const i = info(), textOf = g => [g.supplier, ...g.lines.map(l => l.number + l.date)].join(''), own = [i.company, i.address, i.contact, i.reference, i.note].join('');
    const wantFonts = C.needsFonts(own + ready.map(textOf).join('')), loading = wantFonts && (fontState === '' || fontState === 'loading');
    if (wantFonts && !fontState) loadFonts();
    const unread = loading ? [] : ready.filter(g => C.unsupported(textOf(g), fonts).length), mine = loading ? [] : C.unsupported(own, fonts);
    const w = [];
    if (waiting.length) w.push(`Not made yet, because a bill number is repeated: ${waiting.map(g => `${g.supplier} (${g.currency})`).join(', ')}. Choose what to do under "Repeated bill numbers".`);
    if (loading) w.push('Loading the letters these names need.');
    if (wantFonts && fontState === 'failed') w.push('The font for some letters could not be loaded. Check your connection and reload the page.');
    if (bad.length) w.push(`Fix the amount on ${bad.length === 1 ? 'bill ' + (bad[0].number || 'without a number') + ' for ' + bad[0].supplier : bad.length + ' bills'} before downloading.`);
    if (unread.length) w.push(`${unread.length} ${unread.length === 1 ? 'supplier' : 'suppliers'} will be left out, because the supplier name or a bill number uses letters the PDF cannot print yet: ${unread.map(g => g.supplier).join(', ')}.`);
    if (mine.length) w.push(`Your details use letters the PDF cannot print yet: ${[...new Set(mine)].join(' ')}. Replace them before downloading.`);
    if (negative.length) w.push(`Credits are equal to or larger than the bills, so there is nothing to remit: ${negative.map(g => g.supplier).join(', ')}.`);
    if (history && !i.date) w.push('Enter the payment date. Xero\'s bills export does not include it.');
    if (!i.company) w.push('Add your company name so suppliers know who paid them.');
    const out = ready.filter(g => !unread.includes(g));
    $('warn').textContent = w.join('\n'); $('warn').hidden = !w.length;
    const totals = new Map(); out.forEach(g => totals.set(g.currency, (totals.get(g.currency) || 0) + g.total));
    $('summary').textContent = out.length ? `${out.length} ${out.length === 1 ? 'remittance' : 'remittances'}, ${[...totals].map(([c, n]) => c + ' ' + C.formatMinor(n, c)).join(', ')}.` : 'No bills are selected.';
    $('download').disabled = !out.length || loading || !!bad.length || !!mine.length || !i.company || (history && !i.date) || over;
    $('pro').hidden = !onSale || pro;
    $('proText').textContent = !over ? `Pro makes any number of remittances per file and removes the footer line${CFG.price ? ', at ' + CFG.price : ''}.` : `The free version covers ${CFG.freeSuppliers} remittances per file and this file has ${ready.length}. Untick some, or use Pro for any number${CFG.price ? ' at ' + CFG.price : ''}.`;
    const leftOut = [...waiting.map(group => ({ group, reason: 'a bill number is repeated and you have not chosen what to do with it. The amount counts every copy' })), ...unread.map(group => ({ group, reason: 'the supplier name or a bill number uses letters the PDF cannot print yet' })), ...negative.map(group => ({ group, reason: 'credits are equal to or larger than the bills' }))];
    state = { out, leftOut }; slip();
  }
  function slip() {
    const g = groups().find(g => keyOf(g) === selected), i = info(), box = $('slip');
    if (result && C.heldKeys(result.conflicts).has(selected)) return box.replaceChildren(el('h3', { textContent: 'Remittance advice' }), el('p', { textContent: 'This remittance has a repeated bill number. Choose what to do with it above, and the remittance appears here.' }));
    if (!g) return box.replaceChildren(el('h3', { textContent: 'Remittance advice' }), el('p', { textContent: 'Tick a bill for this supplier to see its remittance.' }));
    const more = g.lines.length - 12;
    box.replaceChildren(el('h3', { textContent: 'Remittance advice' }), el('p', { textContent: 'From ' + (i.company || 'your company') }), el('p', { textContent: 'To ' + g.supplier }),
      ...(i.date ? [el('p', { textContent: 'Paid ' + i.date })] : []), ...(i.reference ? [el('p', { textContent: 'Reference ' + i.reference })] : []),
      el('p', { className: 'sum', textContent: `${g.currency} ${C.formatMinor(g.total, g.currency)}` }),
      el('table', {}, el('thead', {}, el('tr', {}, el('th', { textContent: 'Bill' }), el('th', { textContent: 'Amount paid' }))), el('tbody', {}, ...g.lines.slice(0, 12).map(l => el('tr', {}, el('td', { textContent: l.number || 'No number' }), el('td', { textContent: C.formatMinor(l.amount, g.currency) }))))),
      ...(more > 0 ? [el('p', { textContent: `and ${more} more ${more === 1 ? 'bill' : 'bills'} in the PDF` })] : []));
  }

  $('download').onclick = async () => {
    if (pro && C.licenceStale(saved, Date.now())) await unlock(saved.key);
    refresh(); if ($('download').disabled) return;
    const out = state.out, i = info(), names = C.fileNames(out), enc = new TextEncoder();
    const files = out.map((g, n) => ({ name: names[n], data: C.buildPdf(g, i, fonts) }));
    files.push({ name: 'Email text.txt', data: enc.encode(out.map(g => `To: ${g.email || '(no address in the file)'}\nSubject: Remittance advice${i.company ? ' from ' + i.company : ''}, ${g.currency} ${C.formatMinor(g.total, g.currency)}\n\n${C.emailText(g, i)}`).join('\n----------\n\n').replace(/\n/g, '\r\n')) });
    files.push({ name: 'Summary.csv', data: enc.encode('\uFEFF' + C.summaryCsv(out)) });
    if (state.leftOut.length) files.push({ name: 'LEFT OUT - read this.txt', data: enc.encode(C.leftOutText(state.leftOut).replace(/\n/g, '\r\n')) });
    const url = URL.createObjectURL(new Blob([C.zip(files)], { type: 'application/zip' }));
    el('a', { href: url, download: `Remittances ${$('date').value || 'undated'}.zip` }).click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
    $('done').textContent = `Made ${out.length} ${out.length === 1 ? 'PDF' : 'PDFs'}. Check your downloads folder.` + (state.leftOut.length ? ` Left out: ${[...new Set(state.leftOut.map(x => x.group.supplier))].join(', ')}. The ZIP says why.` : '');
  };

  async function open(file) {
    if (!file) return;
    if (/\.(xlsx?|pdf|ods)$/i.test(file.name)) { rows = null; result = null; $('anonymise').disabled = true; $('work').hidden = $('columns').hidden = true; $('fileName').textContent = file.name; return fail(['RemitSheet reads CSV files. In Excel, choose Save As and pick CSV UTF-8.']); }
    const buf = await file.arrayBuffer(); let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('windows-1252').decode(buf); }
    load(text, file.name);
  }
  $('anonymise').onclick = () => {
    const url = URL.createObjectURL(new Blob(['\uFEFF' + C.anonymise(rows, headerAt, map, delimiter)], { type: 'text/csv' }));
    el('a', { href: url, download: 'anonymised-export.csv' }).click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
    $('anonDone').textContent = 'Saved as anonymised-export.csv. Open it and check that nothing private is left before you send it.';
  };
  $('forget').onclick = () => { try { Object.keys(localStorage).filter(k => k.startsWith('remit-')).forEach(k => localStorage.removeItem(k)); } catch {} ['company', 'address', 'contact', 'note'].forEach(f => { $(f).value = ''; }); $('forgot').textContent = 'Saved details removed.'; refresh(); };
  $('file').onchange = e => { open(e.target.files[0]); e.target.value = ''; };
  ['dragover', 'dragleave', 'drop'].forEach(t => $('drop').addEventListener(t, e => { e.preventDefault(); $('drop').classList.toggle('over', t === 'dragover'); if (t === 'drop') open(e.dataTransfer.files[0]); }));
  $('basis').onchange = () => { result.bills.forEach(b => { delete b.amount; delete b.bad; }); select(); suppliers(); refresh(); };
  $('currency').oninput = () => read(true); $('decimal').onchange = () => read(true);
  ['company', 'address', 'contact', 'reference', 'note', 'date'].forEach(f => { $(f).addEventListener('input', () => { refresh(); try { if (['company', 'address', 'contact', 'note'].includes(f)) localStorage.setItem('remit-' + f, $(f).value); } catch {} }); try { if (f !== 'date') $(f).value = localStorage.getItem('remit-' + f) || ''; } catch {} });
  $('date').value = today();
  $('logo').onchange = async e => {
    logo = null; const f = e.target.files[0]; if (!f) return;
    try {
      const im = await createImageBitmap(f), s = Math.min(1, 800 / Math.max(im.width, im.height)), c = el('canvas', { width: Math.max(1, Math.round(im.width * s)), height: Math.max(1, Math.round(im.height * s)) }), x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92)); logo = { bytes: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height };
    } catch { $('done').textContent = 'That logo could not be read. Use a PNG or JPEG.'; }
  };

  async function check(key) {
    const r = await fetch((CFG.api || 'https://api.polar.sh') + '/v1/customer-portal/license-keys/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000), body: JSON.stringify({ key, organization_id: CFG.organizationId, benefit_id: CFG.benefitId }) });
    if (r.status === 200) return (await r.json()).status === 'granted';
    if ([400, 403, 404, 422].includes(r.status)) return false;
    throw new Error('unreachable');
  }
  async function unlock(key) {
    let reply; try { reply = (await check(key)) ? 'valid' : 'invalid'; } catch { reply = 'offline'; }
    const had = saved && saved.key === key, r = C.licenceState(saved, key, reply, Date.now());
    pro = r.pro; saved = r.save;
    try { saved ? localStorage.setItem('remit-licence', JSON.stringify(saved)) : localStorage.removeItem('remit-licence'); } catch {}
    $('keyState').textContent = reply === 'valid' ? 'Pro is on.'
      : reply === 'invalid' ? (had ? 'Your Pro licence is no longer active. If you did not cancel, check your payment method in the Polar customer portal.' : 'That key was not accepted. Copy it again from your purchase email.')
      : pro ? `The licence service could not be reached. Pro stays on until ${new Date(r.until).toLocaleDateString()}.` : 'The licence service could not be reached. Check your connection and try again.';
    refresh();
  }
  if (CFG.checkoutUrl) {
    $('buy').href = CFG.checkoutUrl;
    $('activate').onclick = () => { const k = $('key').value.trim(); if (k) unlock(k); };
    try { saved = JSON.parse(localStorage.getItem('remit-licence')); } catch {}
    if (saved && saved.key) unlock(saved.key); else saved = null;
  }

  $('sample').onclick = () => load(`ContactName,EmailAddress,InvoiceNumber,Reference,InvoiceDate,DueDate,Total,TaxTotal,InvoiceAmountPaid,InvoiceAmountDue,Description,Quantity,UnitAmount,LineAmount,Currency,Type,Sent,Status
Harbour Textiles GmbH,accounts@harbour.example,HT-2041,,02/12/2026,31/12/2026,1840.00,0.00,0.00,1840.00,Linen,40,36.00,1440.00,EUR,Bill,,Awaiting Payment
Harbour Textiles GmbH,accounts@harbour.example,HT-2041,,02/12/2026,31/12/2026,1840.00,0.00,0.00,1840.00,Freight,1,400.00,400.00,EUR,Bill,,Awaiting Payment
Harbour Textiles GmbH,accounts@harbour.example,HT-2057,,09/12/2026,08/01/2027,612.50,0.00,0.00,612.50,Cotton,25,24.50,612.50,EUR,Bill,,Awaiting Payment
Harbour Textiles GmbH,accounts@harbour.example,HT-CN88,,11/12/2026,11/12/2026,120.00,0.00,0.00,120.00,Returned roll,1,120.00,120.00,EUR,Bill credit note,,Awaiting Payment
Kestrel Print Co,pay@kestrel.example,8812,,04/12/2026,03/01/2027,288.00,48.00,0.00,288.00,Labels,1,240.00,240.00,GBP,Bill,,Awaiting Payment
Kestrel Print Co,pay@kestrel.example,8840,,15/12/2026,14/01/2027,96.00,16.00,0.00,96.00,Swing tags,1,80.00,80.00,GBP,Bill,,Awaiting Payment
Mori Buttons,,MB-310,,07/12/2026,06/01/2027,48500,0,0,48500,Shell buttons,1,48500,48500,JPY,Bill,,Awaiting Payment
`, 'Sample bills (invented)');
})();
