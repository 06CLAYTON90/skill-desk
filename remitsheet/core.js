/* RemitSheet engine: reads a bills export and groups it into one remittance per supplier and currency.
   Pure functions, no network. Works in the browser (window.RemitCore) and in Node (require). */
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.RemitCore = make();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DECIMALS = { BIF: 0, DJF: 0, GNF: 0, KMF: 0, VUV: 0, IQD: 3, LYD: 3, JPY: 0, KRW: 0, VND: 0, CLP: 0, ISK: 0, UGX: 0, XAF: 0, XOF: 0, XPF: 0, PYG: 0, RWF: 0, BHD: 3, KWD: 3, OMR: 3, JOD: 3, TND: 3 };
  const KNOWN = typeof Intl !== 'undefined' && Intl.supportedValuesOf ? new Set(Intl.supportedValuesOf('currency')) : null;
  const isCurrency = c => /^[A-Z]{3}$/.test(c) && (!KNOWN || KNOWN.has(c));
  const decimalsFor = c => (c in DECIMALS ? DECIMALS[c] : 2);

  // ---------- CSV ----------
  function detectDelimiter(text) {
    const counts = { ',': 0, ';': 0, '\t': 0 };
    let quoted = false;
    for (const ch of text) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && (ch === '\n' || ch === '\r')) { if (counts[','] + counts[';'] + counts['\t']) break; }
      else if (!quoted && ch in counts) counts[ch]++;
    }
    return Object.keys(counts).reduce((a, b) => (counts[b] > counts[a] ? b : a));
  }

  function parseCsv(input) {
    const text = String(input).replace(/^\uFEFF/, '');
    const d = detectDelimiter(text);
    const rows = [];
    let row = [], cell = '', quoted = false;
    const endCell = () => { row.push(cell); cell = ''; };
    const endRow = () => { endCell(); if (row.some(c => c.trim() !== '')) rows.push(row); row = []; };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
        else cell += ch;
      } else if (ch === '"' && cell.trim() === '') { quoted = true; cell = ''; }
      else if (ch === d) endCell();
      else if (ch === '\n') endRow();
      else if (ch !== '\r') cell += ch;
    }
    if (quoted) throw new Error('The file has an opening quote mark that is never closed, so the rows cannot be read safely.');
    if (cell !== '' || row.length) endRow();
    return { delimiter: d, rows };
  }

  // ---------- Columns ----------
  const NAMES = {
    supplier: ['contactname', 'supplier', 'suppliername', 'vendor', 'vendorname', 'contact', 'payee', 'name', 'to'],
    email: ['emailaddress', 'email', 'supplieremail', 'vendoremail'],
    number: ['invoicenumber', 'billnumber', 'billno', 'invoiceno', 'billinvoiceno', 'number', 'no', 'num', 'documentnumber', 'reference', 'ref'],
    date: ['invoicedate', 'billdate', 'date', 'documentdate'],
    total: ['total', 'invoicetotal', 'billtotal', 'totalamount', 'grosstotal', 'gross', 'amount', 'originalamount'],
    paid: ['invoiceamountpaid', 'amountpaid', 'paid', 'paidamount', 'paymentamount'],
    due: ['invoiceamountdue', 'amountdue', 'due', 'balance', 'openbalance', 'balancedue', 'outstanding'],
    dueDate: ['duedate'],
    currency: ['currency', 'currencycode', 'curr'],
    type: ['type', 'transactiontype', 'invoicetype', 'source'],
    status: ['status']
  };
  const LINE_COLUMNS = ['lineamount', 'unitamount', 'quantity', 'accountcode', 'inventoryitemcode'];
  const norm = h => String(h).toLowerCase().replace(/[^a-z0-9]/g, '');

  function guessColumns(header) {
    const h = header.map(norm);
    const map = {}, used = new Set();
    for (const field of Object.keys(NAMES)) {
      map[field] = -1;
      for (const n of NAMES[field]) {
        const i = h.indexOf(n);
        if (i >= 0 && !used.has(i)) { map[field] = i; used.add(i); break; }
      }
    }
    return map;
  }

  // Reports often have title rows above the real heading row.
  function findHeader(rows) {
    let best = 0, score = -1;
    rows.slice(0, 15).forEach((r, i) => {
      const m = guessColumns(r);
      const s = ['supplier', 'number', 'total', 'paid', 'due', 'currency', 'date'].filter(k => m[k] >= 0).length;
      if (s > score) { score = s; best = i; }
    });
    return best;
  }

  // ---------- Amounts (kept as whole minor units so totals never drift) ----------
  // Returns '.', ',' or 'ambiguous' for a column of amounts.
  function decimalStyle(values) {
    let dot = 0, comma = 0, unsure = 0;
    for (const v of values) {
      const s = String(v).replace(/[^\d.,]/g, '');
      const d = s.lastIndexOf('.'), c = s.lastIndexOf(',');
      if (d < 0 && c < 0) continue;
      if (d >= 0 && c >= 0) { d > c ? dot++ : comma++; continue; }
      const sep = d >= 0 ? '.' : ',';
      const parts = s.split(sep);
      if (parts.length > 2) { sep === '.' ? comma++ : dot++; continue; }
      if (parts[1].length === 3 && parts[0] !== '0' && parts[0] !== '') { unsure++; continue; }
      sep === '.' ? dot++ : comma++;
    }
    if (dot && comma) return 'ambiguous';
    if (dot) return '.';
    if (comma) return ',';
    return unsure ? 'ambiguous' : '.';
  }

  // null means blank, NaN means unreadable.
  function toMinor(value, style, currency) {
    let s = String(value == null ? '' : value).trim();
    if (s === '' || s === '-') return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/^[A-Z]{3}\s?|\s?[A-Z]{3}$/g, '').replace(/[\s\u00A0\u202F'’$€£¥₹]/g, '').replace(/^A(?=\d)/, '');
    if (/^[-−]/.test(s)) { neg = !neg; s = s.slice(1); } else if (/[-−]$/.test(s)) { neg = !neg; s = s.slice(0, -1); }
    const grouping = style === ',' ? '.' : ',';
    if (s.includes(grouping)) {
      const whole = s.split(style)[0].split(grouping);
      if (!whole.every((g, i) => (i === 0 ? /^\d{1,3}$/.test(g) : /^\d{2,3}$/.test(g))) || whole[whole.length - 1].length !== 3) return NaN;
      s = s.split(grouping).join('');
    }
    if (style === ',') s = s.replace(',', '.');
    if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
    const places = decimalsFor(currency);
    let [w, f = ''] = s.split('.');
    if (/[1-9]/.test(f.slice(places))) return NaN;
    f = f.slice(0, places).padEnd(places, '0');
    const n = Number((w || '0') + f);
    if (!Number.isSafeInteger(n)) return NaN;
    return neg ? -n : n;
  }

  function formatMinor(n, currency) {
    const places = decimalsFor(currency);
    const s = String(Math.abs(n)).padStart(places + 1, '0');
    const whole = (places ? s.slice(0, -places) : s).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (n < 0 ? '-' : '') + whole + (places ? '.' + s.slice(-places) : '');
  }

  // ---------- Dates ----------
  // Spells out a date such as 5/12/2026, but only when the file's other dates show which part is the day.
  const DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/, MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dateSpeller(values) {
    let dayFirst = false, monthFirst = false;
    values.forEach(v => { const m = DATE.exec(v); if (m) { if (m[1] > 12) dayFirst = true; if (m[2] > 12) monthFirst = true; } });
    return v => {
      const m = DATE.exec(v); if (!m || dayFirst === monthFirst) return v;
      const [day, month] = (dayFirst ? [m[1], m[2]] : [m[2], m[1]]).map(Number);
      return day >= 1 && day <= 31 && month >= 1 && month <= 12 ? `${day} ${MONTHS[month - 1]} ${m[3]}` : v;
    };
  }

  // ---------- Bills ----------
  // Joins split accents (e + accent) into one letter and drops invisible characters.
  const clean = v => String(v == null ? '' : v).normalize('NFC').replace(/[\u200B-\u200F\u2060\uFEFF]/g, '').trim();
  function readBills(rows, headerIndex, map, opts) {
    opts = opts || {};
    const header = rows[headerIndex].map(norm);
    const body = rows.slice(headerIndex + 1);
    const at = (r, f) => (map[f] >= 0 ? clean(r[map[f]]) : '');
    const problems = [], notes = [];
    // Xero's aged reports list bills under each supplier's name and carry no currency, so they cannot be read safely.
    if (map.supplier < 0 && header.includes('invoicereference') && header.includes('duedate')) return { bills: [], problems: ['This looks like an aged payables report, which has no supplier or currency column. In Xero, open your bills list and use Export bills instead.'], notes, style: '.' };
    if (map.supplier < 0) problems.push('Choose the column that holds the supplier name.');
    if (map.number < 0) problems.push('Choose the column that holds the bill number.');
    if (map.total < 0 && map.paid < 0 && map.due < 0) problems.push('Choose at least one amount column.');
    if (map.currency < 0 && !opts.currency) problems.push('This file has no currency column. Enter the currency these bills are in.');
    if (problems.length) return { bills: [], problems, notes, style: '.' };

    const amounts = [];
    body.forEach(r => ['total', 'paid', 'due'].forEach(f => { const v = at(r, f); if (v) amounts.push(v); }));
    let style = opts.decimal || decimalStyle(amounts);
    if (style === 'ambiguous') return { bills: [], problems: ['Amounts such as "1.234" can be read two ways. Choose whether this file uses a dot or a comma for decimals.'], notes, style, needDecimal: true };

    const hasLines = LINE_COLUMNS.some(c => header.includes(c));
    const dateAt = (r, f) => at(r, f).replace(/[T ]00:00(:00(\.0+)?)?Z?$/, ''), spell = dateSpeller(body.flatMap(r => [dateAt(r, 'date'), dateAt(r, 'dueDate')]));
    const reused = new Map(), byKey = new Map(), clashes = new Map(), bills = [], skipped = { sales: 0, inactive: 0, blank: 0 }, advances = new Set();
    body.forEach((r, i) => {
      const rowNo = headerIndex + i + 2;
      const supplier = at(r, 'supplier').replace(/\s+/g, ' ');
      const number = at(r, 'number');
      if (/^(sales|accrec|receiv)/i.test(at(r, 'type'))) { skipped.sales++; return; }
      if (/^(draft|voided|deleted|awaiting approval|submitted)$/i.test(at(r, 'status'))) { skipped.inactive++; return; }
      const raw = { total: at(r, 'total'), paid: at(r, 'paid'), due: at(r, 'due') };
      if (!supplier || /^(grand )?total\b/i.test(supplier)) { skipped.blank++; return; }
      // Money already paid to the supplier, not a bill. Xero exports these in the same file.
      if (/pre-?payment|over-?payment/i.test(at(r, 'type'))) { advances.add(supplier); return; }
      const currency = (at(r, 'currency') || opts.currency || '').toUpperCase();
      if (!isCurrency(currency)) { problems.push(`Row ${rowNo}: "${currency}" is not a currency code this tool knows. Use a code such as EUR.`); return; }
      const v = {};
      for (const f of ['total', 'paid', 'due']) {
        v[f] = toMinor(raw[f], style, currency);
        if (Number.isNaN(v[f])) { problems.push(`Row ${rowNo}: the ${f} amount "${raw[f]}" could not be read.`); return; }
      }
      if (v.total === null && v.paid === null && v.due === null) {
        if (!number) { skipped.blank++; return; }
        problems.push(`Row ${rowNo}: bill ${number} has no amount.`); return;
      }
      const credit = /credit/i.test(at(r, 'type'));
      const date = dateAt(r, 'date');
      const bill = { supplier, email: at(r, 'email'), number, date: spell(date), dueDate: spell(dateAt(r, 'dueDate')), currency, total: v.total, paid: v.paid, due: v.due, credit, row: rowNo };
      if (credit) for (const f of ['total', 'paid', 'due']) if (bill[f] > 0) bill[f] = -bill[f];
      // Same supplier and bill number, whatever the currency, spacing or capitals.
      const same = supplier.toLowerCase() + '\u0001' + number.toLowerCase().replace(/\s+/g, '');
      // Xero users reuse references such as RENT every month, and give a credit note its bill's number.
      // In an accounting export another date or type is therefore another document. A plain list still asks.
      const id = hasLines ? [same, date, credit].join('\u0001') : same;
      const full = [currency, date, bill.total, bill.paid, bill.due, credit].join('\u0001');
      if (!byKey.has(id)) byKey.set(id, new Map());
      const seen = byKey.get(id);
      if (hasLines && seen.has(full)) {
        seen.get(full).lines++;
        if (!number) notes.push(`${supplier}: rows without a bill number but with the same date and amounts were read as one bill. Check the total.`);
        return;
      }
      if (seen.size && number) {
        if (!clashes.has(id)) clashes.set(id, { supplier, number, bills: [...seen.values()], choice: null });
        clashes.get(id).bills.push(bill);
      } else if (seen.size) notes.push(`${supplier}: more than one bill has no number. Check that none is a repeat.`);
      if (number) { if (!reused.has(same)) reused.set(same, { supplier, number, ids: new Set() }); reused.get(same).ids.add(id); }
      bill.lines = 1;
      seen.set(full, bill);
      bills.push(bill);
    });
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    if (skipped.sales) notes.push(`Left out ${count(skipped.sales, 'sales invoice row', 'sales invoice rows')}.`);
    if (skipped.inactive) notes.push(`Left out ${count(skipped.inactive, 'draft, unapproved or voided row', 'draft, unapproved or voided rows')}.`);
    if (advances.size) notes.unshift(`Left out prepayments or overpayments for ${[...advances].join(', ')}. They are not bills. If you used one against a bill, change that bill's amount to what you paid.`);
    const shared = [...reused.values()].filter(x => x.ids.size > 1), used = [...new Set(bills.filter(b => b.credit && b.total && !b.paid && !b.due).map(b => b.supplier))];
    if (shared.length) notes.push(`Read as separate bills, because the same number has different dates or one is a credit note: ${shared.map(x => `${x.supplier} (${x.number}, ${x.ids.size})`).join(', ')}. If one is a duplicate, leave it unticked.`);
    if (used.length) notes.push(`Credit notes for ${used.join(', ')} are already used up. Xero has already taken them off the amount paid on the bills they were used against.`);
    if (map.currency < 0 && header.includes('source')) notes.push(`This looks like a Xero report without a currency column. Check that ${String(opts.currency).toUpperCase()} is each bill's own currency, or use Export bills, which lists it.`);
    if (!bills.length && !problems.length) problems.push('No bills were found in this file.');
    return { bills, problems, notes: [...new Set(notes)], style, hasLines, conflicts: [...clashes.values()] };
  }

  // A repeated bill number stays unresolved until the user picks: a row number, 'all' or 'none'.
  function resolve(conflict, choice) {
    conflict.choice = choice;
    conflict.bills.forEach(b => { b.include = choice === 'all' || choice === b.row; });
  }
  const groupKey = b => b.supplier.toLowerCase() + '\u0001' + b.currency;
  // Remittances that must not be made yet, because a repeated bill number in them is unresolved.
  const heldKeys = conflicts => new Set(conflicts.filter(c => c.choice === null).flatMap(c => c.bills.map(groupKey)));

  // Which amount to show: what was paid, what is being paid now, or the bill total.
  function defaultBasis(bills) {
    if (bills.some(b => b.due)) return 'due';
    if (bills.some(b => b.paid)) return 'paid';
    return 'total';
  }
  // An export gives the running total paid on each bill, not separate payments or their dates.
  // So paid amounts are history: they must not be presented as one payment unless the user says so.
  const isHistory = (bills, basis) => basis !== 'due' && bills.some(b => b.paid && (b.total !== null || b.due !== null));
  // Which bills start ticked. Bills with a repeated number keep the user's own choice.
  function startSelection(result, basis) {
    const asked = new Set(result.conflicts.flatMap(c => c.bills)), history = isHistory(result.bills, basis);
    result.bills.forEach(b => { if (!asked.has(b)) b.include = !history; });
    return history;
  }
  const amountFor = (b, basis) => { const v = b[basis]; return v == null ? 0 : v; };

  function group(bills, basis) {
    const m = new Map();
    for (const b of bills) {
      const amount = b.amount != null ? b.amount : amountFor(b, basis);
      if (b.include === false || !amount) continue;
      const k = groupKey(b);
      if (!m.has(k)) m.set(k, { supplier: b.supplier, email: '', currency: b.currency, lines: [], total: 0 });
      const g = m.get(k);
      if (!g.email && b.email) g.email = b.email;
      g.lines.push({ number: b.number, date: b.date, billTotal: b.total, amount });
      g.total += amount;
    }
    return [...m.values()].sort((a, b) => a.supplier.localeCompare(b.supplier) || a.currency.localeCompare(b.currency));
  }

  function emailText(g, info) {
    const out = [`Hello ${g.supplier},`, '', `We have sent ${g.currency} ${formatMinor(g.total, g.currency)}${info.date ? ' on ' + info.date : ''}${info.reference ? ', reference ' + info.reference : ''}.`, '', 'It covers:'];
    g.lines.forEach(l => out.push(`- ${l.number || 'No number'}${l.date ? ' (' + l.date + ')' : ''}: ${g.currency} ${formatMinor(l.amount, g.currency)}`));
    if (info.note) out.push('', info.note);
    out.push('', info.company || '');
    return out.join('\n').trimEnd() + '\n';
  }

  // Stops spreadsheet programs from running supplier text as a formula.
  const cell = v => { let s = String(v == null ? '' : v); if (/^[=+@\t\r]/.test(s) || /^-(?![\d.])/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  function summaryCsv(groups) {
    const rows = [['Supplier', 'Email', 'Currency', 'Bill', 'Bill date', 'Amount paid', 'Remittance total']];
    groups.forEach(g => g.lines.forEach(l => rows.push([g.supplier, g.email, g.currency, l.number, l.date, formatMinor(l.amount, g.currency).replace(/,/g, ''), formatMinor(g.total, g.currency).replace(/,/g, '')])));
    return rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  // Lists every supplier that did not get a PDF, for the ZIP.
  function leftOutText(items) {
    return 'These suppliers did NOT get a remittance PDF:\n\n' + items.map(x => `- ${x.group.supplier}, ${x.group.currency} ${formatMinor(x.group.total, x.group.currency)}: ${x.reason}`).join('\n') + '\n';
  }

  // ---------- Anonymised copy ----------
  // Keeps the headings, currency, type and status. Every other letter and every digit from 1 to 9 is replaced at random.
  // Equal cells stay equal, so repeated rows still match.
  function anonymise(rows, headerIndex, map, delimiter, limit) {
    const keep = new Set(['currency', 'type', 'status'].map(f => map[f]).filter(i => i >= 0)), seen = new Map();
    const pick = n => Math.floor(Math.random() * n);
    const scramble = v => {
      if (!seen.has(v)) seen.set(v, clean(v).replace(/\p{M}/gu, '').replace(/[\p{L}\p{N}]/gu, c => (c === '0' ? '0' : /\p{N}/u.test(c) ? String(1 + pick(9)) : String.fromCharCode((c !== c.toLowerCase() ? 65 : 97) + pick(26)))));
      return seen.get(v);
    };
    const q = v => (/["\n\r]/.test(v) || v.includes(delimiter) ? '"' + v.replace(/"/g, '""') + '"' : v);
    return rows.slice(0, headerIndex + 1 + (limit || 40)).map((r, y) => r.map((c, x) => q(y === headerIndex || (y > headerIndex && keep.has(x)) ? String(c) : scramble(String(c)))).join(delimiter)).join('\r\n') + '\r\n';
  }

  // ---------- Licence ----------
  // reply: 'valid', 'invalid' or 'offline'. saved: { key, ok } where ok is the time of the last successful check.
  const DAY = 864e5, GRACE_DAYS = 7;
  function licenceState(saved, key, reply, now) {
    if (reply === 'valid') return { pro: true, save: { key, ok: now } };
    if (reply === 'invalid') return { pro: false, save: null };
    const known = saved && saved.key === key && saved.ok <= now && now - saved.ok < GRACE_DAYS * DAY;
    return { pro: !!known, save: saved || null, until: known ? saved.ok + GRACE_DAYS * DAY : 0 };
  }
  const licenceStale = (saved, now) => !saved || now - saved.ok > DAY || saved.ok > now;

  // ---------- PDF (A4) ----------
  // Western European text uses the reader's own Helvetica. Other Latin, Greek and Cyrillic text embeds a font.
  const CP = { '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, 'ˆ': 136, '‰': 137, 'Š': 138, '‹': 139, 'Œ': 140, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '˜': 152, '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159 };
  const byteOf = ch => { const c = ch.codePointAt(0); if (c >= 32 && c < 127) return c; if (c >= 160 && c <= 255) return c; return CP[ch] || 0; };
  const LETTERS = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{P}\p{S}\p{N}\p{Zs}]/u;
  // True when the embedded font could help. Scripts that need joining or reordering are not offered.
  const mayPrint = ch => LETTERS.test(ch) && !/\p{M}/u.test(ch);
  const canPrint = (ch, fonts) => ch === '\n' || !!byteOf(ch) || !!(fonts && mayPrint(ch) && fonts.regular.gid(ch.codePointAt(0)) && fonts.bold.gid(ch.codePointAt(0)));
  const unsupported = (s, fonts) => [...String(s)].filter(ch => !canPrint(ch, fonts));
  const needsFonts = s => [...String(s)].some(ch => ch !== '\n' && !byteOf(ch) && mayPrint(ch));
  const WR = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
  const WB = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
  const widthOf = (s, size, bold) => { const W = bold ? WB : WR; let w = 0; for (const ch of s) { const b = byteOf(ch); if (b >= 32 && b < 127) w += W[b - 32]; else { const base = ch.normalize('NFD').charCodeAt(0); w += base >= 32 && base < 127 ? W[base - 32] : 600; } } return w * size / 1000; };
  const pdfStr = s => { let o = ''; for (const ch of s) { const b = byteOf(ch) || 63; o += b === 40 || b === 41 || b === 92 ? '\\' + String.fromCharCode(b) : b < 127 ? String.fromCharCode(b) : '\\' + b.toString(8).padStart(3, '0'); } return '(' + o + ')'; };
  const HELVETICA = { width: widthOf, str: pdfStr };

  // ---------- Embedded TrueType font, cut down to the letters used ----------
  function readFont(buffer) {
    const bytes = new Uint8Array(buffer), d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), t = {};
    for (let i = 0; i < d.getUint16(4); i++) { const p = 12 + i * 16; t[String.fromCharCode(...bytes.subarray(p, p + 4))] = { at: d.getUint32(p + 8), len: d.getUint32(p + 12) }; }
    const cmap = t.cmap.at; let four = 0, twelve = 0;
    for (let i = 0; i < d.getUint16(cmap + 2); i++) { const at = cmap + d.getUint32(cmap + 8 + i * 8), f = d.getUint16(at); if (f === 4) four = at; if (f === 12) twelve = at; }
    const map = new Map();
    if (twelve) for (let i = 0; i < d.getUint32(twelve + 12); i++) { const p = twelve + 16 + i * 12, a = d.getUint32(p), z = d.getUint32(p + 4), g = d.getUint32(p + 8); for (let c = a; c <= z; c++) map.set(c, g + c - a); }
    else {
      const n = d.getUint16(four + 6) / 2, end = four + 14, start = end + n * 2 + 2, delta = start + n * 2, range = delta + n * 2;
      for (let i = 0; i < n; i++) for (let c = d.getUint16(start + i * 2); c <= d.getUint16(end + i * 2) && c < 65535; c++) {
        const ro = d.getUint16(range + i * 2); let g = c;
        if (ro) { g = d.getUint16(range + i * 2 + ro + (c - d.getUint16(start + i * 2)) * 2); if (!g) continue; }
        map.set(c, (g + d.getUint16(delta + i * 2)) & 65535);
      }
    }
    const upm = d.getUint16(t.head.at + 18), long = d.getInt16(t.head.at + 50) === 1, metrics = d.getUint16(t.hhea.at + 34);
    const loca = g => (long ? d.getUint32(t.loca.at + g * 4) : d.getUint16(t.loca.at + g * 2) * 2);
    const k = v => Math.round(v * 1000 / upm);
    return {
      gid: c => map.get(c) || 0,
      advance: g => d.getUint16(t.hmtx.at + Math.min(g, metrics - 1) * 4) * 1000 / upm,
      box: [36, 38, 40, 42].map(o => k(d.getInt16(t.head.at + o))), ascent: k(d.getInt16(t.hhea.at + 4)), descent: k(d.getInt16(t.hhea.at + 6)),
      // Glyph numbers stay the same; glyphs that are not used become empty.
      subset(used) {
        const want = new Set([0, ...used]);
        for (const g of want) { // a Set visits members added while looping
          const p = t.glyf.at + loca(g); if (loca(g + 1) === loca(g) || d.getInt16(p) >= 0) continue;
          for (let q = p + 10, flags = 32; flags & 32;) { flags = d.getUint16(q); want.add(d.getUint16(q + 2)); q += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 64 ? 4 : flags & 128 ? 8 : 0); }
        }
        const count = Math.max(...want) + 1, parts = [], offsets = new DataView(new ArrayBuffer((count + 1) * 4)); let size = 0;
        for (let g = 0; g < count; g++) { offsets.setUint32(g * 4, size); if (!want.has(g)) continue; const a = loca(g), z = loca(g + 1), len = (z - a + 3) & ~3, b = new Uint8Array(len); b.set(bytes.subarray(t.glyf.at + a, t.glyf.at + z)); parts.push(b); size += len; }
        offsets.setUint32(count * 4, size);
        const copy = n => bytes.slice(t[n].at, t[n].at + t[n].len), view = a => new DataView(a.buffer);
        const head = copy('head'), hhea = copy('hhea'), maxp = copy('maxp'), hmtx = new DataView(new ArrayBuffer(count * 4));
        view(head).setInt16(50, 1); view(head).setUint32(8, 0); view(hhea).setUint16(34, count); view(maxp).setUint16(4, count);
        for (let g = 0; g < count; g++) { const m = Math.min(g, metrics - 1); hmtx.setUint16(g * 4, d.getUint16(t.hmtx.at + m * 4)); hmtx.setInt16(g * 4 + 2, g < metrics ? d.getInt16(t.hmtx.at + g * 4 + 2) : d.getInt16(t.hmtx.at + metrics * 4 + (g - metrics) * 2)); }
        const tables = { glyf: join(parts, size), head, hhea, hmtx: new Uint8Array(hmtx.buffer), loca: new Uint8Array(offsets.buffer), maxp };
        for (const n of ['cvt ', 'fpgm', 'prep']) if (t[n]) tables[n] = copy(n);
        const names = Object.keys(tables).sort(), dir = new DataView(new ArrayBuffer(12 + names.length * 16)), log = Math.floor(Math.log2(names.length));
        dir.setUint32(0, 0x10000); dir.setUint16(4, names.length); dir.setUint16(6, 16 << log); dir.setUint16(8, log); dir.setUint16(10, names.length * 16 - (16 << log));
        const sum = a => { let s = 0; for (let i = 0; i < a.length; i++) s = (s + a[i] * 2 ** (24 - 8 * (i % 4))) % 4294967296; return s; };
        let at = 12 + names.length * 16; const chunks = [];
        names.forEach((n, i) => { const a = tables[n], p = 12 + i * 16; for (let j = 0; j < 4; j++) dir.setUint8(p + j, n.charCodeAt(j)); dir.setUint32(p + 4, sum(a)); dir.setUint32(p + 8, at); dir.setUint32(p + 12, a.length); const pad = new Uint8Array((a.length + 3) & ~3); pad.set(a); chunks.push(pad); at += pad.length; });
        return join([new Uint8Array(dir.buffer), ...chunks], at);
      }
    };
  }
  const hex4 = n => n.toString(16).padStart(4, '0');
  const utf16 = s => Array.from({ length: s.length }, (_, i) => hex4(s.charCodeAt(i))).join('');
  function embeddedFace(fonts) {
    const used = [new Map(), new Map()], font = bold => (bold ? fonts.bold : fonts.regular);
    return {
      used,
      width: (s, size, bold) => { let w = 0; for (const ch of s) w += font(bold).advance(font(bold).gid(ch.codePointAt(0))); return w * size / 1000; },
      str: (s, bold) => { let o = ''; for (const ch of s) { const g = font(bold).gid(ch.codePointAt(0)); used[bold ? 1 : 0].set(g, ch); o += hex4(g); } return '<' + o + '>'; }
    };
  }

  function wrap(s, size, max, bold, face) {
    const widthOf = (face || HELVETICA).width;
    const out = [];
    String(s).split('\n').forEach(par => {
      let line = '';
      par.split(/\s+/).forEach(word => {
        while (widthOf(word, size, bold) > max) { let n = word.length - 1; while (n > 1 && widthOf(word.slice(0, n), size, bold) > max) n--; if (line) { out.push(line); line = ''; } out.push(word.slice(0, n)); word = word.slice(n); }
        const next = line ? line + ' ' + word : word;
        if (widthOf(next, size, bold) > max) { out.push(line); line = word; } else line = next;
      });
      out.push(line);
    });
    return out;
  }

  // info: company, address, contact, date, reference, note, footer, logo {bytes(Uint8Array JPEG), w, h}
  function buildPdf(g, info, fonts) {
    const everything = [g.supplier, info.company, info.address, info.contact, info.reference, info.note, info.date, ...g.lines.map(l => (l.number || '') + (l.date || ''))].join('');
    if (unsupported(everything, fonts).length) throw new Error('This remittance contains letters the PDF cannot print.');
    const embed = needsFonts(everything), face = embed ? embeddedFace(fonts) : HELVETICA;
    const PW = 595.28, PH = 841.89, L = 50, R = PW - 50;
    const pages = []; let ops = '', y = 0;
    const text = (s, x, yy, size, bold, align, color) => {
      const w = face.width(s, size, bold);
      const xx = align === 'right' ? x - w : x;
      ops += `BT ${color || '0.11 0.16 0.24'} rg /${bold ? 'F2' : 'F1'} ${size} Tf ${xx.toFixed(2)} ${yy.toFixed(2)} Td ${face.str(s, bold)} Tj ET\n`;
    };
    const rule = (yy, wt) => { ops += `${wt || 0.6} w 0.72 0.76 0.8 RG ${L} ${yy.toFixed(2)} m ${R.toFixed(2)} ${yy.toFixed(2)} l S\n`; };
    const head = () => { text('Bill', L, y, 9, true); text('Bill date', 250, y, 9, true); text('Bill total', 430, y, 9, true, 'right'); text('Amount paid', R, y, 9, true, 'right'); y -= 8; rule(y, 1); y -= 16; };
    const newPage = first => { if (!first) pages.push(ops); ops = ''; y = PH - 60; };
    newPage(true);
    let logoOp = '';
    if (info.logo) { const s = Math.min(130 / info.logo.w, 46 / info.logo.h); const w = info.logo.w * s, h = info.logo.h * s; logoOp = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${(R - w).toFixed(2)} ${(PH - 44 - h).toFixed(2)} cm /Im1 Do Q\n`; ops += logoOp; }
    text('Remittance advice', L, y, 20, true); y -= 30;
    const top = y;
    wrap(info.company || '', 11, 230, true, face).filter(Boolean).forEach(l => { text(l, L, y, 11, true); y -= 14; });
    wrap([info.address, info.contact].filter(Boolean).join('\n'), 9.5, 230, false, face).filter(Boolean).forEach(l => { text(l, L, y, 9.5); y -= 13; });
    let ry = top - (info.logo ? 24 : 0);
    [['Paid to', g.supplier], ['Payment date', info.date], ['Reference', info.reference]].forEach(([k, v]) => {
      if (!v) return; text(k, 320, ry, 9.5, false, null, '0.38 0.43 0.5');
      wrap(v, 9.5, R - 395, true, face).forEach(l => { text(l, 395, ry, 9.5, true); ry -= 13; }); ry -= 3;
    });
    y = Math.min(y, ry) - 20;
    text(`${g.currency} ${formatMinor(g.total, g.currency)}`, L, y - 6, 22, true);
    y -= 24; text(`Total paid across ${g.lines.length} ${g.lines.length === 1 ? 'bill' : 'bills'}`, L, y, 9.5, false, null, '0.38 0.43 0.5');
    y -= 30; head();
    g.lines.forEach(l => {
      const num = wrap(l.number || 'No number', 10, 190, false, face);
      if (y - num.length * 13 < 80) { newPage(); head(); }
      text(l.date || '', 250, y, 10); text(l.billTotal == null ? '' : formatMinor(l.billTotal, g.currency), 430, y, 10, false, 'right'); text(formatMinor(l.amount, g.currency), R, y, 10, false, 'right');
      num.forEach(n => { text(n, L, y, 10); y -= 13; }); y -= 5;
    });
    if (y < 110) newPage();
    rule(y + 6, 1); y -= 10; text(`Total paid (${g.currency})`, L, y, 11, true); text(formatMinor(g.total, g.currency), R, y, 11, true, 'right'); y -= 28;
    if (info.note) wrap(info.note, 9.5, R - L, false, face).forEach(l => { if (y < 70) newPage(); text(l, L, y, 9.5); y -= 13; });
    pages.push(ops);
    const n = pages.length;
    const bin = s => { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a; };
    const chunks = []; let len = 0; const offs = [];
    const put = c => { const a = typeof c === 'string' ? bin(c) : c; chunks.push(a); len += a.length; };
    const obj = (id, parts) => { offs[id] = len; put(`${id} 0 obj\n`); parts.forEach(put); put('\nendobj\n'); };
    put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    const base = info.logo ? 6 : 5;
    obj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
    obj(2, [`<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${base + 1 + i * 2} 0 R`).join(' ')}] >>`]);
    const extra = base + 1 + n * 2; // first number after the pages, used by embedded fonts
    ['Helvetica', 'Helvetica-Bold'].forEach((name, i) => obj(3 + i, [embed
      ? `<< /Type /Font /Subtype /Type0 /BaseFont /REMITA+NotoSans-${i ? 'Bold' : 'Regular'} /Encoding /Identity-H /DescendantFonts [${extra + i * 4} 0 R] /ToUnicode ${extra + i * 4 + 3} 0 R >>`
      : `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`]));
    obj(5, [`<< /Title ${embed ? '<feff' + utf16('Remittance advice: ' + g.supplier) + '>' : pdfStr('Remittance advice: ' + g.supplier)} /Producer (RemitSheet) >>`]);
    if (info.logo) obj(6, [`<< /Type /XObject /Subtype /Image /Width ${info.logo.w} /Height ${info.logo.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${info.logo.bytes.length} >>\nstream\n`, info.logo.bytes, '\nendstream']);
    pages.forEach((p, i) => {
      ops = p; if (n > 1) text(`Page ${i + 1} of ${n}`, R, 36, 8, false, 'right', '0.38 0.43 0.5');
      if (info.footer) text(info.footer, L, 36, 8, false, null, '0.38 0.43 0.5');
      const id = base + 1 + i * 2;
      obj(id, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${info.logo ? ' /XObject << /Im1 6 0 R >>' : ''} >> /Contents ${id + 1} 0 R >>`]);
      obj(id + 1, [`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`]);
    });
    if (embed) face.used.forEach((used, i) => {
      const font = i ? fonts.bold : fonts.regular, name = 'REMITA+NotoSans-' + (i ? 'Bold' : 'Regular'), id = extra + i * 4, glyphs = [...used].sort((a, b) => a[0] - b[0]), file = font.subset(used.keys());
      obj(id, [`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${id + 1} 0 R /CIDToGIDMap /Identity /DW 600 /W [${glyphs.map(([gl]) => `${gl} [${Math.round(font.advance(gl) * 100) / 100}]`).join(' ')}] >>`]);
      obj(id + 1, [`<< /Type /FontDescriptor /FontName /${name} /Flags 32 /FontBBox [${font.box.join(' ')}] /ItalicAngle 0 /Ascent ${font.ascent} /Descent ${font.descent} /CapHeight 714 /StemV ${i ? 140 : 80} /FontFile2 ${id + 2} 0 R >>`]);
      obj(id + 2, [`<< /Length ${file.length} /Length1 ${file.length} >>\nstream\n`, file, '\nendstream']);
      let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n';
      for (let p = 0; p < glyphs.length; p += 100) { const part = glyphs.slice(p, p + 100); cmap += `${part.length} beginbfchar\n${part.map(([gl, ch]) => `<${hex4(gl)}> <${utf16(ch)}>`).join('\n')}\nendbfchar\n`; }
      cmap += 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend';
      obj(id + 3, [`<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`]);
    });
    const xref = len, size = offs.length;
    put(`xref\n0 ${size}\n0000000000 65535 f \n` + offs.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${size} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return join(chunks, len);
  }
  const join = (chunks, len) => { const out = new Uint8Array(len); let p = 0; chunks.forEach(c => { out.set(c, p); p += c.length; }); return out; };

  // ---------- ZIP (stored, UTF-8 names) ----------
  const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc32 = a => { let c = 0xFFFFFFFF; for (const b of a) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(files) {
    const enc = new TextEncoder(), chunks = [], dir = []; let off = 0, dirLen = 0;
    const le = (n, b) => Array.from({ length: b }, (_, i) => Math.floor(n / 2 ** (8 * i)) & 255);
    const add = a => { chunks.push(a); off += a.length; };
    files.forEach(f => {
      const name = enc.encode(f.name), crc = crc32(f.data), at = off;
      const meta = [...le(20, 2), ...le(0x800, 2), ...le(0, 2), ...le(0, 2), ...le(0x21, 2), ...le(crc, 4), ...le(f.data.length, 4), ...le(f.data.length, 4), ...le(name.length, 2), ...le(0, 2)];
      add(new Uint8Array([...le(0x04034b50, 4), ...meta])); add(name); add(f.data);
      const d = new Uint8Array([...le(0x02014b50, 4), ...le(20, 2), ...meta, ...le(0, 2), ...le(0, 2), ...le(0, 2), ...le(0, 4), ...le(at, 4)]);
      dir.push(d, name); dirLen += d.length + name.length;
    });
    const start = off; dir.forEach(add);
    add(new Uint8Array([...le(0x06054b50, 4), ...le(0, 4), ...le(files.length, 2), ...le(files.length, 2), ...le(dirLen, 4), ...le(start, 4), ...le(0, 2)]));
    return join(chunks, off);
  }
  function fileNames(groups) {
    const seen = new Set();
    return groups.map(g => {
      const base = ('Remittance ' + g.supplier + ' ' + g.currency).replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100).replace(/[. ]+$/, '');
      let n = base, i = 2; while (seen.has(n.toLowerCase())) n = `${base} (${i++})`;
      seen.add(n.toLowerCase()); return n + '.pdf';
    });
  }

  return { parseCsv, guessColumns, findHeader, decimalStyle, toMinor, formatMinor, readBills, defaultBasis, isHistory, startSelection, amountFor, group, emailText, summaryCsv, leftOutText, isCurrency, licenceState, licenceStale, buildPdf, zip, fileNames, unsupported, needsFonts, readFont, resolve, heldKeys, groupKey, anonymise, clean, decimalsFor };
});
