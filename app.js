import sqlite3InitModule from './vendor/index.mjs';

/* ---------- data ---------- */

let db = null;
let SQL = null;

const BOOK_FALLBACK = [
  ['bukhari', 'صحيح البخاري', 'أبو عبد الله محمد بن إسماعيل البخاري'],
  ['muslim', 'صحيح مسلم', 'مسلم بن الحجاج النيسابوري'],
  ['abudawud', 'سنن أبي داود', 'أبو داود السجستاني'],
  ['tirmidhi', 'جامع الترمذي', 'أبو عيسى الترمذي'],
  ['nasai', 'سنن النسائي', 'أبو عبد الرحمن النسائي'],
  ['ibnmajah', 'سنن ابن ماجه', 'ابن ماجه القزويني'],
  ['malik', 'موطأ مالك', 'مالك بن أنس'],
  ['darimi', 'سنن الدارمي', 'أبو محمد الدارمي'],
  ['ahmad', 'مسند أحمد', 'أحمد بن حنبل'],
];

/* LOADER_START */
async function loadDbBytes(status) {
  const say = t => { if (status) status.textContent = t; };
  let gzResp = null;
  try { gzResp = await fetch('kitab.sqlite.gz'); } catch (e) { gzResp = null; }
  if (gzResp && gzResp.ok && gzResp.body) {
    const total = Number(gzResp.headers.get('content-length') || 0);
    const reader = gzResp.body.getReader();
    const parts = [];
    let got = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      say(total
        ? `جارٍ تنزيل البيانات… ${Math.min(100, Math.round(got / total * 100))}%`
        : `جارٍ تنزيل البيانات… ${Math.round(got / 1048576)} م.ب`);
    }
    const gz = new Uint8Array(got);
    let off = 0;
    for (const part of parts) { gz.set(part, off); off += part.length; }
    say('جارٍ تجهيز قاعدة الأحاديث…');
    const size = new DataView(gz.buffer).getUint32(gz.length - 4, true);   // gzip ISIZE
    const ptr = SQL.wasm.alloc(size);
    const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    let written = 0;
    for (;;) {
      const { value, done } = await stream.read();
      if (done) break;
      SQL.wasm.heap8u().set(value, ptr + written);
      written += value.length;
    }
    if (written !== size) throw new Error('تعذّر فك ضغط البيانات');
    return { ptr, size };
  }
  say('جارٍ تحميل قاعدة الأحاديث…');
  const resp = await fetch('kitab.sqlite');
  if (!resp.ok) throw new Error('تعذّر تحميل قاعدة الأحاديث');
  const bytes = new Uint8Array(await resp.arrayBuffer());
  return { ptr: SQL.wasm.allocFromTypedArray(bytes), size: bytes.length };
}
/* LOADER_END */

async function openDb() {
  const status = document.getElementById('loading-text');
  const t0 = performance.now();
  if (status) status.textContent = 'جارٍ تحميل محرك البحث…';
  SQL = await sqlite3InitModule();
  if (status) status.textContent = 'جارٍ تحميل نصوص الأحاديث… (قد يستغرق أول مرة)';
  const { ptr, size } = await loadDbBytes(status);
  const d = new SQL.oo1.DB();
  const rc = SQL.capi.sqlite3_deserialize(
    d.pointer, 'main', ptr, size, size,
    SQL.capi.SQLITE_DESERIALIZE_FREEONCLOSE | SQL.capi.SQLITE_DESERIALIZE_RESIZEABLE);
  if (rc) throw new Error('sqlite3_deserialize rc=' + rc);
  db = d;
  window.__dbMs = Math.round(performance.now() - t0);
  window.__dbBytes = size;
}

function rows(sql, bind = []) {
  return db.exec({ sql, bind, rowMode: 'object', returnValue: 'resultRows' });
}
function one(sql, bind = []) {
  const r = rows(sql, bind);
  return r.length ? r[0] : null;
}

/* ---------- normalisation (must match scripts/build_db.py) ---------- */

const HARAKAT = /[\u064B-\u0652\u0670\u06D6-\u06ED\u0640]/g;

function normalize(s) {
  return (s || '')
    .replace(HARAKAT, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[^\u0621-\u064A\u0660-\u0669]+/g, ' ')
    .trim();
}

/* normalise while keeping a map back to the original text, for highlighting */
function normalizeWithMap(s) {
  let out = '';
  const map = [];
  let lastSpace = true;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (/[\u064B-\u0652\u0670\u06D6-\u06ED\u0640]/.test(ch)) continue;
    let c = ch;
    if ('أإآٱ'.includes(c)) c = 'ا';
    else if (c === 'ى') c = 'ي';
    else if (c === 'ة') c = 'ه';
    else if (c === 'ؤ') c = 'و';
    else if (c === 'ئ') c = 'ي';
    if (/[\u0621-\u064A\u0660-\u0669]/.test(c)) {
      out += c; map.push(i); lastSpace = false;
    } else if (!lastSpace) {
      out += ' '; map.push(i); lastSpace = true;
    }
  }
  return { norm: out.trim(), map };
}

const HON = {
  '\uFD40': 'رحمه الله', '\uFD41': 'رضي الله عنه', '\uFD42': 'رضي الله عنها',
  '\uFD43': 'رضي الله عنهم', '\uFD44': 'رضي الله عنهما', '\uFD45': 'رضي الله عنهما',
  '\uFD46': 'رحمهما الله', '\uFD47': 'عليه السلام', '\uFD48': 'عليه السلام',
  '\uFD49': 'عليه السلام', '\uFD4A': 'عليه السلام', '\uFD4B': 'عليهم السلام',
  '\uFD4C': 'عليها السلام', '\uFD4D': 'عليها السلام', '\uFD4E': 'تبارك وتعالى',
  '\uFD4F': 'عز وجل', '\uFDFA': 'صلى الله عليه وسلم',
  '\uFDFE': 'سبحانه وتعالى', '\uFDFF': 'عز وجل',
};
const HON_RE = /[\uFD40-\uFD4F\uFDFA\uFDFE\uFDFF]/g;

/* the source text carries the editor's private-use honorific glyphs; spell them out */
function withHonorifics(escapedHtml) {
  return escapedHtml.replace(HON_RE, ch => `<span class="hon">${HON[ch] || ''}</span>`);
}
function spoken(s) {
  return (s || '').replace(HON_RE, ch => ' ' + (HON[ch] || '') + ' ');
}

function hadithCount(n) {
  if (n === 1) return 'حديث واحد';
  if (n === 2) return 'حديثان';
  if (n >= 3 && n <= 10) return n + ' أحاديث';
  return n.toLocaleString('en-US') + ' حديثًا';
}

function escapeHtml(s) {
  return (s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------- search ---------- */

function ftsQuery(raw) {
  const norm = normalize(raw);
  const parts = norm.split(' ').filter(Boolean);
  if (!parts.length) return null;
  const escaped = parts.map(p => p.replace(/"/g, ''));
  return { norm, parts: escaped, match: '"' + escaped.join(' ') + '"' };
}

/* the exact phrase first, then all the words, then the last word as a prefix */
function matchCandidates(q) {
  const out = [q.match];
  const quoted = q.parts.map(p => '"' + p + '"');
  if (q.parts.length > 1) out.push(quoted.join(' AND '));
  out.push(quoted.slice(0, -1).concat('"' + q.parts[q.parts.length - 1] + '"*').join(' AND '));
  return out.filter((v, i, a) => a.indexOf(v) === i);
}

const SCOPE_KEY = 'search-scope';
const SORT_KEY = 'search-sort';
const RESULTS_LIMIT = 50;

function currentScope() {
  const v = localStorage.getItem(SCOPE_KEY);
  return v || 'all';
}
function setScope(id) { localStorage.setItem(SCOPE_KEY, id || 'all'); }
function currentSort() { return localStorage.getItem(SORT_KEY) === 'book' ? 'book' : 'rel'; }
function setSort(v) { localStorage.setItem(SORT_KEY, v === 'book' ? 'book' : 'rel'); }

let booksCache = null;
function bookList() {
  if (!booksCache) {
    booksCache = rows('select id, name_ar, author, hadith_count, order_n from books order by order_n');
  }
  return booksCache;
}
function scopeLabel(id) {
  if (!id || id === 'all') return 'كل الكتب';
  const b = bookList().find(x => x.id === id);
  return b ? b.name_ar : 'كل الكتب';
}

function search(raw, opts = {}) {
  const q = ftsQuery(raw);
  const book = opts.book && opts.book !== 'all' ? opts.book : null;
  const sort = opts.sort === 'book' ? 'book' : 'rel';
  if (!q) return { total: 0, items: [], q: null, match: null, book, sort };
  const where = `from hadiths_fts f join hadiths h on h.rowid = f.rowid join books b on b.id = h.book
                 where hadiths_fts match ?${book ? ' and h.book = ?' : ''}`;
  const scopeBind = book ? [book] : [];
  let match = null;
  let total = 0;
  for (const m of matchCandidates(q)) {
    const c = one(`select count(*) c ${where}`, [m, ...scopeBind]).c;
    if (c) { match = m; total = c; break; }
  }
  if (!match) return { total: 0, items: [], q, match: null, book, sort };
  const order = sort === 'book' ? 'order by b.order_n, h.number' : 'order by rank, b.order_n, h.number';
  const items = rows(
    `select h.id, h.book, h.number, h.kitab_title, b.name_ar, h.text
       ${where} ${order} limit ?`, [match, ...scopeBind, opts.limit || RESULTS_LIMIT]);
  return { total, items, q, match, book, sort };
}

/* ---------- highlighting ----------
   The index and the display text are normalised (no harakat, alef/ya/ta-marbuta
   variants collapsed), so a match has to be found on the normalised copy and then
   mapped back to the original characters. */

function wordRanges(norm, words, allowPrefixLast) {
  const ranges = [];
  words.forEach((w, wi) => {
    if (!w) return;
    const prefixOk = allowPrefixLast && wi === words.length - 1;
    let from = 0;
    while (ranges.length < 120) {
      const at = norm.indexOf(w, from);
      if (at < 0) break;
      const beforeOk = at === 0 || norm[at - 1] === ' ';
      const end = at + w.length;
      const afterOk = end === norm.length || norm[end] === ' ';
      if (beforeOk && (afterOk || prefixOk)) ranges.push([at, end]);
      from = at + w.length;
    }
  });
  return ranges;
}

function mergeRanges(ranges) {
  const out = [];
  for (const r of ranges.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

function toOriginal(ranges, map) {
  return mergeRanges(ranges
    .map(([a, b]) => [map[a], map[Math.min(b - 1, map.length - 1)] + 1])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a));
}

/* wrap every occurrence of the searched words in <mark>, keeping the original text */
function highlightText(text, words) {
  if (!words || !words.length) return withHonorifics(escapeHtml(text));
  const { norm, map } = normalizeWithMap(text);
  if (!norm) return withHonorifics(escapeHtml(text));
  const orig = toOriginal(wordRanges(norm, words, true), map);
  if (!orig.length) return withHonorifics(escapeHtml(text));
  let out = '';
  let pos = 0;
  for (const [s, e] of orig) {
    if (s < pos) continue;
    out += withHonorifics(escapeHtml(text.slice(pos, s))) + '<mark>' + withHonorifics(escapeHtml(text.slice(s, e))) + '</mark>';
    pos = e;
  }
  return out + withHonorifics(escapeHtml(text.slice(pos)));
}

function snippetFor(text, words) {
  const { norm, map } = normalizeWithMap(text);
  const ranges = mergeRanges(wordRanges(norm, words || [], true));
  if (!ranges.length) {
    const head = text.slice(0, 220);
    return withHonorifics(escapeHtml(head)) + (text.length > 220 ? '…' : '');
  }
  const hitOrig = map[ranges[0][0]];
  const from = Math.max(0, hitOrig - 90);
  const to = Math.min(text.length, hitOrig + 260);
  const slice = text.slice(from, to);
  const local = mergeRanges(ranges
    .map(([a, b]) => [map[a] - from, map[Math.min(b - 1, map.length - 1)] + 1 - from])
    .filter(([s, e]) => e > 0 && s < slice.length)
    .map(([s, e]) => [Math.max(0, s), Math.min(slice.length, e)]));
  let out = '';
  let pos = 0;
  for (const [s, e] of local) {
    out += withHonorifics(escapeHtml(slice.slice(pos, s))) + '<mark>' + withHonorifics(escapeHtml(slice.slice(s, e))) + '</mark>';
    pos = e;
  }
  out += withHonorifics(escapeHtml(slice.slice(pos)));
  return (from > 0 ? '…' : '') + out + (to < text.length ? '…' : '');
}

/* ---------- search bar: the book picker lives beside the field ---------- */

const SCOPE_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">'
  + '<path d="M4.5 5.5A1.5 1.5 0 0 1 6 4h4.2v16H6a1.5 1.5 0 0 1-1.5-1.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>'
  + '<path d="M10.2 4H18a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 18 20h-7.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>'
  + '<path d="M13 8.6h3.6M13 12h3.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

function searchBar(q, scope) {
  const on = scope && scope !== 'all';
  return `
    <form class="searchbar" id="search-form">
      <button type="button" class="scope-btn${on ? ' on' : ''}" id="scope-btn" aria-label="اختيار الكتاب" title="اختيار الكتاب">${SCOPE_ICON}</button>
      <input id="q" type="search" placeholder="ابحث بكلمة أو جملة" autocomplete="off" value="${escapeHtml(q || '')}">
      <button type="submit">بحث</button>
    </form>
    ${on ? `<div class="scope-line">تبحث في <strong>${escapeHtml(scopeLabel(scope))}</strong>
      <button type="button" class="scope-clear" id="scope-clear" aria-label="إلغاء التحديد" title="إلغاء التحديد">✕</button></div>` : ''}`;
}

function goSearch(q, scope, sort) {
  const parts = ['q=' + encodeURIComponent(q)];
  if (scope && scope !== 'all') parts.push('b=' + encodeURIComponent(scope));
  if (sort === 'book') parts.push('s=book');
  const h = '#/search?' + parts.join('&');
  if (location.hash === h) render();
  else location.hash = h;
}

function openScopeSheet(scope, onPick) {
  const list = bookList();
  const total = list.reduce((a, b) => a + b.hadith_count, 0);
  const now = scope || 'all';
  const row = (id, name, sub, count) => `
    <button type="button" class="scope-opt${now === id ? ' sel' : ''}" data-id="${id}">
      <span class="so-main">
        <span class="so-name">${escapeHtml(name)}</span>
        ${sub ? `<span class="so-sub">${escapeHtml(sub)}</span>` : ''}
      </span>
      <span class="so-count">${hadithCount(count)}</span>
      <span class="so-check" aria-hidden="true">${now === id ? '✓' : ''}</span>
    </button>`;
  openSheet('البحث في', `
    <p class="note" style="margin-top:0">اختر الكتاب الذي تريد البحث فيه، أو ابحث في الكتب التسعة كلها.</p>
    <div class="scope-list">
      ${row('all', 'كل الكتب', 'الكتب التسعة', total)}
      ${list.map(b => row(b.id, b.name_ar, b.author, b.hadith_count)).join('')}
    </div>`);
  document.querySelectorAll('.scope-opt').forEach(el => {
    el.onclick = () => {
      const id = el.dataset.id;
      setScope(id);
      closeSheet();
      onPick(id);
    };
  });
}

function wireSearchBar(q, scope, onPick) {
  const form = document.getElementById('search-form');
  if (form) {
    form.addEventListener('submit', e => {
      e.preventDefault();
      const v = document.getElementById('q').value.trim();
      if (!v) { location.hash = '#/'; return; }
      goSearch(v, scope, currentSort());
    });
  }
  const btn = document.getElementById('scope-btn');
  if (btn) btn.onclick = () => openScopeSheet(scope, id => {
    if (onPick) onPick(id);
    else {
      const v = (document.getElementById('q') || {}).value || '';
      if (v.trim()) goSearch(v.trim(), id, currentSort());
      else render();
    }
  });
  const clear = document.getElementById('scope-clear');
  if (clear) clear.onclick = () => {
    setScope('all');
    if (onPick) onPick('all');
    else {
      const v = (document.getElementById('q') || {}).value || '';
      if (v.trim()) goSearch(v.trim(), 'all', currentSort());
      else render();
    }
  };
}

/* ---------- routing ---------- */

const view = () => document.getElementById('view');
const routes = [];

function route(pattern, fn) { routes.push({ re: pattern, fn }); }

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, query] = h.split('?');
  const seg = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { seg, params: new URLSearchParams(query || '') };
}

async function render() {
  const { seg, params } = parseHash();
  for (const r of routes) {
    const m = seg.length === r.re.length && r.re.every((p, i) => p === '*' || p === seg[i]);
    if (m) { await r.fn(seg, params); window.scrollTo(0, 0); return; }
  }
  await renderHome();
}

/* ---------- views ---------- */

async function renderHome() {
  const list = bookList();
  const scope = currentScope();
  view().innerHTML = `
    <h1>الكتب التسعة</h1>
    <p class="sub">${hadithCount(list.reduce((a, b) => a + b.hadith_count, 0))} · بحث في النص كله</p>
    ${searchBar('', scope)}
    <div class="books">
      ${list.map(b => `
        <a class="book-card" href="#/book/${b.id}">
          <div>
            <div class="ar">${escapeHtml(b.name_ar)}
              ${b.sharh_count ? `<span class="badge">شرح</span>` : `<span class="badge warn">بلا شرح</span>`}
            </div>
            <div class="meta">${escapeHtml(b.author)}</div>
          </div>
          <div class="count">${hadithCount(b.hadith_count)}</div>
        </a>`).join('')}
    </div>
    <p class="footer-note">النص المعروض غير مشكول. زر الاستماع ينطق نسخة مشكولة من الحديث بصوت يعمل داخل التطبيق بلا إنترنت.</p>
  `;
  wireSearchBar('', scope, () => render());
}

async function renderBook(seg) {
  const id = seg[1];
  const book = one('select * from books where id = ?', [id]);
  if (!book) { await renderHome(); return; }
  const chapters = rows(
    `select kitab_n, kitab_title, count(*) c, min(ord) o from hadiths
      where book = ? group by kitab_n, kitab_title order by o`, [id]);
  view().innerHTML = `
    <a class="back" href="#/">← الكتب</a>
    <h1>${escapeHtml(book.name_ar)}</h1>
    <p class="sub">${escapeHtml(book.author)} · ${hadithCount(book.hadith_count)}${
      book.sharh_count ? ` · شرح متوفر في ${hadithCount(book.sharh_count)}` : ''}</p>
    <div class="chapter-list">
      ${chapters.map(c => `
        <a class="chapter" href="#/book/${id}/${c.kitab_n ?? 0}">
          <span class="n">${c.kitab_n ?? '—'}</span>
          <span class="t">${escapeHtml(c.kitab_title || 'بدون عنوان')}</span>
          <span class="c">${c.c}</span>
        </a>`).join('')}
    </div>`;
}

async function renderChapter(seg, params) {
  const id = seg[1];
  const kitabN = Number(seg[2]);
  const book = one('select * from books where id = ?', [id]);
  const chapter = one('select kitab_title from hadiths where book = ? and kitab_n = ? limit 1', [id, kitabN]);
  const offset = Number(params.get('o') || 0);
  const items = rows(
    `select id, number, text, sharh != '' has_sharh from hadiths
      where book = ? and kitab_n = ? order by ord limit 40 offset ?`, [id, kitabN, offset]);
  const total = one('select count(*) c from hadiths where book = ? and kitab_n = ?', [id, kitabN]).c;
  view().innerHTML = `
    <a class="back" href="#/book/${id}">← ${escapeHtml(book.name_ar)}</a>
    <h1>${escapeHtml(chapter?.kitab_title || 'باب')}</h1>
    <p class="sub">${hadithCount(total)}</p>
    ${items.map(h => `
      <a class="hadith" href="#/h/${encodeURIComponent(h.id)}">
        <div class="kicker">${escapeHtml(book.name_ar)} · ${h.number}${h.has_sharh ? ' · <span class="badge">شرح</span>' : ''}</div>
        <div class="matn">${withHonorifics(escapeHtml(h.text.slice(0, 220)))}${h.text.length > 220 ? '…' : ''}</div>
      </a>`).join('')}
    ${offset + items.length < total ? `<a class="btn" href="#/book/${id}/${kitabN}?o=${offset + 40}">المزيد</a>` : ''}
  `;
}

async function renderHadith(seg, params) {
  const id = seg[1];
  const q = (params && params.get('q')) || '';
  const words = q ? ((ftsQuery(q) || {}).parts || []) : [];
  const h = one('select * from hadiths where id = ?', [id]);
  if (!h) { view().innerHTML = '<p class="empty">لم يُعثر على الحديث.</p>'; return; }
  const book = one('select * from books where id = ?', [h.book]);
  const refNumber = h.book === 'muslim' && h.abd_ref ? h.abd_ref : h.number;
  const sunnahUrl = `https://sunnah.com/${h.book}:${refNumber}`;
  view().innerHTML = `
    <a class="back" href="#/book/${h.book}/${h.kitab_n ?? 0}">← ${escapeHtml(book.name_ar)}</a>
    <article class="hadith">
      <div class="kicker">${escapeHtml(book.name_ar)} · الحديث ${h.number}${h.kitab_title ? ' · ' + escapeHtml(h.kitab_title) : ''}${h.bab_title ? ' · ' + escapeHtml(h.bab_title) : ''}</div>
      <div class="matn" id="matn">${words.length ? highlightText(h.text, words) : withHonorifics(escapeHtml(h.text))}</div>
      <div class="refs">
        <span class="pill">${escapeHtml(book.name_ar)} ${h.number}</span>
        ${h.page ? `<span class="pill">الموضع: ${escapeHtml(h.page)}</span>` : ''}
        ${h.abd_ref ? `<span class="pill">ترقيم عبد الباقي: ${h.abd_ref}</span>` : ''}
      </div>
      <div class="actions">
        <button class="btn primary" id="listen">استماع</button>
        <button class="btn" id="sharh">الشرح${h.sharh ? '' : ' (غير متوفر)'}</button>
        <button class="btn" id="takhrij">التخريج</button>
        <a class="btn" href="${sunnahUrl}" target="_blank" rel="noopener">على sunnah.com</a>
      </div>
    </article>`;
  document.getElementById('listen').addEventListener('click', () => openListen(h));
  document.getElementById('sharh').addEventListener('click', () => openSharh(h, book));
  document.getElementById('takhrij').addEventListener('click', () => openTakhrij(h, book));
}

async function renderSearch(seg, params) {
  const q = params.get('q') || '';
  const scope = params.get('b') || currentScope();
  const sort = params.get('s') === 'book' ? 'book' : currentSort();
  const res = search(q, { book: scope, sort });
  const words = res.q ? res.q.parts : [];
  const scopeNote = (scope && scope !== 'all') ? ` في ${escapeHtml(scopeLabel(scope))}` : '';
  const countLine = !q ? 'اكتب كلمة للبحث'
    : res.total ? `${hadithCount(res.total)} فيه «${escapeHtml(q)}»${scopeNote}`
    : `لا نتائج${scopeNote} لـ«${escapeHtml(q)}»`;
  const sortRow = res.total > 1 ? `
    <div class="sort-row">
      <span class="sort-label">الترتيب</span>
      <button type="button" class="chip${sort === 'rel' ? ' on' : ''}" data-sort="rel">الأكثر صلة</button>
      <button type="button" class="chip${sort === 'book' ? ' on' : ''}" data-sort="book">حسب الكتاب</button>
    </div>` : '';
  view().innerHTML = `
    ${searchBar(q, scope)}
    <p class="count-line">${countLine}</p>
    ${sortRow}
    ${res.total ? '' : (q ? '<p class="empty">لا يوجد حديث فيه هذه الكلمات. جرّب كلمة واحدة، أو صيغة أخرى للجملة.</p>' : '')}
    <div class="results">
      ${res.items.map(h => `
        <a class="result" href="#/h/${encodeURIComponent(h.id)}?q=${encodeURIComponent(q)}">
          <div class="where">${escapeHtml(h.name_ar)} · ${h.number}${h.kitab_title ? ' · ' + escapeHtml(h.kitab_title) : ''}</div>
          <div class="snippet">${snippetFor(h.text, words)}</div>
        </a>`).join('')}
    </div>
    ${res.total > res.items.length ? `<p class="footer-note">تُعرض أول ${res.items.length} نتيجة من ${res.total.toLocaleString('en-US')}، مرتبة ${sort === 'book' ? 'حسب ترتيب الكتب' : 'حسب الأكثر صلة'}.</p>` : ''}`;
  wireSearchBar(q, scope, id => goSearch(q, id, sort));
  document.querySelectorAll('.sort-row .chip').forEach(el => {
    el.onclick = () => {
      const v = el.dataset.sort;
      setSort(v);
      goSearch(q, scope, v);
    };
  });
}

async function renderCredits() {
  const books = rows('select id, name_ar, sharh_name, sharh_count, hadith_count from books order by order_n');
  view().innerHTML = `
    <a class="back" href="#/">← الكتب</a>
    <h1>حول التطبيق</h1>
    <div class="credits">
      <p>تطبيق «كتب السنة» يجمع نصوص الكتب التسعة، مع البحث فيها، والاستماع، وشرح مختار من شروح العلماء المطبوعة.</p>
      <h2>المصادر والرخص</h2>
      <ul>
        <li>نصوص الأحاديث والترقيم والبيانات: <strong>open-hadith-data</strong> (samt-qa) — رخصة CC BY 4.0.
          <div class="src">https://github.com/samt-qa/open-hadith-data</div></li>
        <li>الشروح والنص المشكول للاستماع: <strong>Open-Hadith-Data</strong> — رخصة ODbL 1.0.
          <div class="src">https://github.com/mhashim6/Open-Hadith-Data</div></li>
      </ul>
      <p>نصوص الأحاديث نفسها تراث في الملك العام. أما الشروح فحقوقها لأصحابها، وقد نُقلت من النسخة الرقمية المذكورة أعلاه.</p>
      <p>قاعدة البيانات المشتقة (الشروح المطابقة للأحاديث) متاحة هي أيضًا تحت رخصة ODbL 1.0، عملًا بشرط المشاركة بالمثل في الرخصة.</p>
      <h2>الصوت</h2>
      <ul>
        <li>محرك النطق داخل التطبيق: <strong>Piper</strong> (رخصة MIT) مع <strong>onnxruntime-web</strong> (رخصة MIT) و<strong>espeak-ng</strong> للتحويل الصوتي (رخصة GPL-3.0).
          <div class="src">https://github.com/OHF-Voice/piper1-gpl</div></li>
        <li>الصوت العربي الفصيح: نموذج <strong>ar_JO-clartts-medium</strong>، مدرَّب على تسجيلات قراءة بالعربية الفصحى (CLArTTS)، 22.05 ك.هرتز.
          <div class="src">https://huggingface.co/rhasspy/piper-voices</div></li>
        <li>الصوت البديل: نموذج <strong>ar_JO-kareem-medium</strong> من أصوات Piper العربية.
          <div class="src">https://huggingface.co/rhasspy/piper-voices</div></li>
      </ul>
      <p>الصوت يُركَّب داخل الهاتف عند الطلب، ولا يُرسل أي نص إلى أي خدمة خارجية.</p>
      <h2>الشروح المستخدمة</h2>
      <ul>
        ${books.filter(b => b.sharh_count).map(b => `<li>${escapeHtml(b.name_ar)}: ${escapeHtml(b.sharh_name)} — ${b.sharh_count.toLocaleString('en-US')} من ${b.hadith_count.toLocaleString('en-US')}</li>`).join('')}
        ${books.filter(b => !b.sharh_count).map(b => `<li>${escapeHtml(b.name_ar)}: لا يوجد شرح متاح لهذا الكتاب في النسخة المرفقة</li>`).join('')}
      </ul>
      <h2>مراجع التخريج</h2>
      <p>هذه أعمال يعتمد عليها أهل التخريج، وهي مذكورة هنا كمراجع لا كنصوص مضمَّنة في التطبيق:</p>
      <ul class="refs">
        <li>نصب الراية — الزيلعي</li>
        <li>الدراية — ابن حجر</li>
        <li>التلخيص الحبير — ابن حجر</li>
        <li>إرواء الغليل — الألباني</li>
        <li>المغني عن حمل الأسفار — العراقي</li>
        <li>نتائج الأفكار — ابن حجر</li>
        <li>مناهل الصفا — السيوطي</li>
        <li>تحفة الأشراف — المزي</li>
        <li>صحيح الجامع الصغير وضعيف الجامع — الألباني</li>
        <li>دراسات في علم تخريج الحديث — رستم</li>
      </ul>
      <h2>ملاحظات</h2>
      <ul>
        <li>النص المعروض غير مشكول، لأن التشكيل في الطبعات عمل المحققين.</li>
        <li>زر الاستماع يستخدم محرك النطق الموجود في جهازك، وليس تسجيلًا صوتيًا مرفقًا مع التطبيق.</li>
        <li>لا يُعرض في التطبيق أي شرح مولَّد آليًا؛ الشرح إما من شروح مطبوعة أو لا يكون.</li>
      </ul>
      <p class="footer-note">نسخة تجريبية داخلية، غير منشورة.</p>
    </div>`;
}

/* ---------- listen (offline neural voice: piper + onnxruntime-web, wasm) ---------- */

const TTS = {
  dir: 'tts/',
  cache: 'kitab-tts-v1',
  /* shared by both voices, downloaded once */
  common: [
    ['piper.js', 2428],
    ['piper_worker.js', 6107],
    ['piper_phonemize.js', 120714],
    ['piper_phonemize.wasm', 635212],
    ['piper_phonemize.data', 18077249],
    ['ort.min.js', 540716],
    ['ort-wasm-simd.wasm', 10595041],
  ],
  voices: {
    /* trained on classical Arabic read speech: the formal pronunciation he asked for */
    clartts: {
      label: 'فصحى',
      desc: 'قارئ للعربية الفصحى',
      model: ['ar_JO-clartts-medium.onnx', 63221984],
      config: ['ar_JO-clartts-medium.onnx.json', 6064],
    },
    kareem: {
      label: 'صوت بديل',
      desc: 'نبرة أهدأ وأبطأ',
      model: ['ar_JO-kareem-medium.onnx', 63149190],
      config: ['ar_JO-kareem-medium.onnx.json', 5024],
    },
  },
  ready: new Set(),
  loading: {},
  warm: {},
  libLoaded: false,
};
const TTS_VOICE_KEY = 'tts-voice';
const TTS_RATE_KEY = 'tts-rate';
let audio = { ctx: null, sources: [], playing: false, cancelled: false };
let listenRedraw = null;

function ttsVoice() {
  const v = localStorage.getItem(TTS_VOICE_KEY);
  return TTS.voices[v] ? v : 'clartts';
}
function ttsVoiceFiles(v) {
  const d = TTS.voices[v];
  return [d.model, d.config];
}
function ttsBytes(v) {
  return TTS.common.concat(ttsVoiceFiles(v)).reduce((n, f) => n + f[1], 0);
}
function mb(n) {
  return (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
}
function ttsRate() {
  const r = Number(localStorage.getItem(TTS_RATE_KEY) || 0.82);
  return Math.min(1.2, Math.max(0.6, r));
}
/* length_scale is the inverse of speed: a calm delivery means a larger value */
function ttsLengthScale() {
  return Number((1 / ttsRate()).toFixed(3));
}

async function ttsPrepare(voice, onProgress) {
  if (TTS.ready.has(voice)) return;
  if (TTS.loading[voice]) return TTS.loading[voice];
  TTS.loading[voice] = (async () => {
    const files = TTS.common.concat(ttsVoiceFiles(voice));
    const total = files.reduce((n, f) => n + f[1], 0);
    let done = 0;
    const cache = await caches.open(TTS.cache);
    for (const [name, size] of files) {
      const url = new URL(TTS.dir + name, document.baseURI).href;
      const hit = await cache.match(url);
      if (!hit) {
        const res = await fetch(url);
        if (!res.ok) throw new Error('تعذّر تنزيل ملفات الصوت: ' + name);
        const buf = await res.arrayBuffer();
        await cache.put(url, new Response(buf, {
          headers: {'Content-Type': res.headers.get('Content-Type') || 'application/octet-stream',
                    'Content-Length': String(buf.byteLength)},
        }));
      }
      done += size;
      if (onProgress) onProgress(done / total);
    }
    if (!TTS.libLoaded) {
      await new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = new URL(TTS.dir + 'piper.js', document.baseURI).href;
        s.onload = resolve;
        s.onerror = () => reject(new Error('تعذّر تحميل محرّك الصوت'));
        document.head.appendChild(s);
      });
      TTS.libLoaded = true;
    }
    TTS.ready.add(voice);
  })();
  try { await TTS.loading[voice]; }
  catch (e) { TTS.loading[voice] = null; throw e; }
}

function sentences(text) {
  return (text || '')
    .replace(/[\u200e\u200f\u202a-\u202e]/g, ' ')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.؟!])\s+|(?<=»)\s+|(?<=،)\s+(?=(?:قال|قالت|ثم|فقال)\b)/)
    .map(s => s.trim())
    .filter(Boolean);
}

function chunksFor(text, max) {
  const out = [];
  let cur = '';
  const parts = [];
  for (const s of sentences(text)) {
    if (s.length <= max) { parts.push(s); continue; }
    /* a long sentence with no full stop: split it at commas so audio can start sooner */
    let rest = s;
    while (rest.length > max) {
      let cut = rest.lastIndexOf('، ', max);
      if (cut < max * 0.4) cut = rest.lastIndexOf(' ', max);
      if (cut < max * 0.4) break;
      parts.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) parts.push(rest);
  }
  for (const s of parts) {
    if (cur && (cur.length + s.length) > max) { out.push(cur); cur = s; }
    else cur = cur ? cur + ' ' + s : s;
  }
  if (cur) out.push(cur);
  return out;
}

function stopSpeech() {
  audio.cancelled = true;
  audio.playing = false;
  for (const s of audio.sources) { try { s.stop(); } catch (e) {} }
  audio.sources = [];
  if (audio.ctx) { try { audio.ctx.close(); } catch (e) {} audio.ctx = null; }
}

async function decodeWav(blob) {
  const ab = await blob.arrayBuffer();
  const ctx = audio.ctx || new (window.AudioContext || window.webkitAudioContext)();
  audio.ctx = ctx;
  return ctx.decodeAudioData(ab);
}

/* synthesise chunk by chunk and start playing as soon as the first is ready */
async function speakChunks(chunks, ui, voice) {
  const conf = TTS.voices[voice];
  audio.cancelled = false;
  audio.playing = true;
  audio.sources = [];
  let nextStart = 0;
  for (let i = 0; i < chunks.length; i++) {
    if (audio.cancelled) return;
    if (ui) ui.status.textContent = chunks.length > 1
      ? `جارٍ تحضير الصوت… ${i + 1} من ${chunks.length}`
      : 'جارٍ تحضير الصوت…';
    const out = await window.Piper.synth({
      modelUrl: TTS.dir + conf.model[0],
      configUrl: TTS.dir + conf.config[0],
      text: chunks[i],
      lengthScale: ttsLengthScale(),
    });
    if (audio.cancelled) return;
    const buf = await decodeWav(out.file);
    if (audio.cancelled) return;
    const ctx = audio.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const at = Math.max(ctx.currentTime + 0.08, nextStart);
    src.start(at);
    nextStart = at + buf.duration;
    audio.sources.push(src);
    if (ui) ui.status.textContent = 'جارٍ القراءة…';
  }
  const last = audio.sources[audio.sources.length - 1];
  if (last && ui) {
    last.onended = () => {
      if (audio.cancelled) return;
      audio.playing = false;
      if (ui.status) ui.status.textContent = 'انتهى الحديث.';
      if (ui.play) ui.play.textContent = 'إعادة';
    };
  }
}

/* what the voice is given: the fully vocalised copy when we have it, cleaned of
   the characters the phonemiser trips over, so it reads in formal Arabic */
function ttsText(h) {
  const vocalised = !!(h.text_tts && h.text_tts.trim());
  const raw = vocalised ? h.text_tts : h.text;
  return spoken(raw)
    .replace(/[\u200e\u200f\u202a-\u202e\u0640]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function openListen(h) {
  const vocalised = !!(h.text_tts && h.text_tts.trim());
  const chunks = chunksFor(ttsText(h), 200);
  const sourceNote = vocalised
    ? 'يُقرأ الحديث بنصه المشكول كاملًا، فيخرج النطق بالفصحى، والمعروض على الشاشة بلا تشكيل.'
    : 'لا يتوفر لهذا الحديث نص مشكول، فيُقرأ النص كما هو، وقد يختلف النطق في بعض الحركات.';
  let voice = ttsVoice();

  const draw = () => {
    const rateNow = ttsRate();
    const body = `
      <div class="listen-now" id="now">${withHonorifics(escapeHtml(chunks[0] || ''))}</div>
      <div class="listen-row">
        <button class="btn primary" id="play">قراءة</button>
        <button class="btn" id="stop">إيقاف</button>
      </div>
      <div class="listen-row voice-row">
        <span class="listen-label">الصوت</span>
        <select id="voice-sel" class="voice-sel">
          ${Object.entries(TTS.voices).map(([id, v]) =>
            `<option value="${id}"${id === voice ? ' selected' : ''}>${escapeHtml(v.label)} — ${escapeHtml(v.desc)}</option>`).join('')}
        </select>
      </div>
      <div class="listen-row">
        <span class="listen-label">السرعة</span>
        <input id="rate" type="range" min="0.6" max="1.2" step="0.02" value="${rateNow}">
        <span id="rate-val" class="listen-label" dir="ltr">${rateNow.toFixed(2)}×</span>
      </div>
      <p class="note" id="status">الصوت يعمل داخل التطبيق بلا إنترنت، ولا يحتاج محرك نطق في الهاتف.</p>
      <p class="note">${sourceNote}</p>
      <p class="note" id="dl-note">أول مرة تضغط «قراءة» ينزل ملف الصوت مرة واحدة (${mb(ttsBytes(voice))} م.ب) ويُحفظ في التطبيق، وبعدها يعمل بلا إنترنت.</p>`;
    const host = document.getElementById('listen-body');
    if (!host) return;
    host.innerHTML = body;

    const playBtn = document.getElementById('play');
    const statusEl = document.getElementById('status');
    const stopBtn = document.getElementById('stop');
    const voiceSel = document.getElementById('voice-sel');
    const dlNote = document.getElementById('dl-note');

    if (playBtn) playBtn.onclick = async () => {
      stopSpeech();
      playBtn.disabled = true;
      try {
        if (TTS.warm[voice]) await TTS.warm[voice].catch(() => {});
        if (!TTS.ready.has(voice)) {
          if (statusEl) { statusEl.className = 'note'; statusEl.textContent = 'جارٍ تجهيز الصوت…'; }
          await ttsPrepare(voice, p => {
            if (statusEl) statusEl.textContent = `جارٍ تنزيل الصوت… ${Math.round(p * 100)}% (${mb(ttsBytes(voice))} م.ب، مرة واحدة فقط)`;
          });
        }
        if (statusEl) statusEl.textContent = 'جارٍ تحضير الصوت…';
        playBtn.textContent = 'إعادة من البداية';
        await speakChunks(chunks, {status: statusEl, play: playBtn}, voice);
      } catch (err) {
        stopSpeech();
        if (statusEl) {
          statusEl.className = 'note tts-warn-text';
          statusEl.textContent = 'تعذّر تشغيل الصوت: ' + (err && err.message ? err.message : 'خطأ غير معروف') +
            '. جرّب مرة أخرى، ولو تكرر أغلق التطبيق وافتحه.';
        }
        playBtn.textContent = 'إعادة المحاولة';
      } finally {
        playBtn.disabled = false;
      }
    };

    if (stopBtn) stopBtn.onclick = () => {
      stopSpeech();
      if (playBtn) playBtn.textContent = 'قراءة';
      if (statusEl) { statusEl.className = 'note'; statusEl.textContent = 'توقف.'; }
    };

    if (voiceSel) voiceSel.onchange = () => {
      voice = voiceSel.value;
      localStorage.setItem(TTS_VOICE_KEY, voice);
      stopSpeech();
      if (playBtn) playBtn.textContent = 'قراءة';
      if (dlNote) dlNote.textContent = `أول مرة تضغط «قراءة» ينزل ملف الصوت مرة واحدة (${mb(ttsBytes(voice))} م.ب) ويُحفظ في التطبيق، وبعدها يعمل بلا إنترنت.`;
      if (statusEl) { statusEl.className = 'note'; statusEl.textContent = 'تم اختيار صوت آخر. اضغط «قراءة».'; }
      warmVoice(voice);
    };

    const rate = document.getElementById('rate');
    if (rate) rate.oninput = () => {
      localStorage.setItem(TTS_RATE_KEY, rate.value);
      document.getElementById('rate-val').textContent = Number(rate.value).toFixed(2) + '×';
    };
  };

  const statusOf = () => document.getElementById('status');

  function warmVoice(v) {
    if (TTS.warm[v]) return;
    TTS.warm[v] = (async () => {
      await ttsPrepare(v, p => {
        const e = statusOf();
        if (e) { e.className = 'note'; e.textContent = 'جارٍ تنزيل الصوت… ' + Math.round(p * 100) + '% (' + mb(ttsBytes(v)) + ' م.ب، مرة واحدة فقط)'; }
      });
      const e1 = statusOf();
      if (e1) e1.textContent = 'جارٍ تجهيز محرّك الصوت…';
      const conf = TTS.voices[v];
      await window.Piper.synth({
        modelUrl: TTS.dir + conf.model[0],
        configUrl: TTS.dir + conf.config[0],
        text: 'بسم الله الرحمن الرحيم',
        lengthScale: 1,
      });
      const e2 = statusOf();
      if (e2 && !audio.playing) e2.textContent = 'الصوت جاهز. اضغط «قراءة».';
    })().catch(err => {
      const e = statusOf();
      if (e) { e.className = 'note tts-warn-text'; e.textContent = 'تعذّر تجهيز الصوت: ' + (err && err.message ? err.message : 'خطأ'); }
      TTS.warm[v] = null;
    });
  }

  listenRedraw = draw;
  openSheet('استماع', '<div id="listen-body"></div>');
  draw();

  /* start fetching the chosen voice as soon as the sheet opens, so play is quick */
  warmVoice(voice);
}

/* ---------- sharh ---------- */

function openSharh(h, book) {
  const body = h.sharh
    ? `<div class="sharh-text">${withHonorifics(escapeHtml(h.sharh))}</div>
       <div class="sharh-src">المصدر: ${escapeHtml(book.sharh_name)} — من النسخة الرقمية Open-Hadith-Data (ODbL 1.0)</div>`
    : `<p class="empty">${book.sharh_count
        ? 'لا يتوفر شرح لهذا الحديث بعينه في النسخة المرفقة من الشرح.'
        : 'لا يوجد شرح متاح لهذا الكتاب في النسخة المرفقة.'}</p>`;
  openSheet('الشرح', body);
}

/* ---------- share ---------- */

function appUrl() {
  return location.origin + location.pathname;
}

function toast(message) {
  let el = document.querySelector('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = message;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2200);
}

async function shareApp() {
  const url = appUrl();
  const data = {
    title: 'كتب السنة',
    text: 'كتب السنة: الكتب التسعة مع البحث والاستماع والشرح',
    url,
  };
  if (navigator.share) {
    try {
      await navigator.share(data);
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;   // he closed the sheet, nothing to do
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('تم نسخ رابط التطبيق');
  } catch (e) {
    toast(url);
  }
}

/* ---------- takhrij ---------- */

const GRADER = {
  albani: 'الألباني', tirmidhi: 'الترمذي', arnaout: 'شعيب الأرناؤوط',
  husayn_asad: 'حسين أسد', darussalam: 'دار السلام', shuaib: 'شعيب الأرناؤوط',
};

function linkedRow(id) {
  return one('select h.id, h.number, h.kitab_title, b.name_ar from hadiths h join books b on b.id = h.book where h.id = ?', [id]);
}

function linkLine(id, score) {
  const r = linkedRow(id);
  if (!r) return '';
  const pct = score && score < 1 ? ` <span class="score">${Math.round(score * 100)}%</span>` : '';
  return `<a class="tak-row" href="#/h/${encodeURIComponent(r.id)}">
      <span class="tak-book">${escapeHtml(r.name_ar)}</span>
      <span class="tak-num">${r.number}</span>
      <span class="tak-kitab">${escapeHtml(r.kitab_title || '')}</span>${pct}
    </a>`;
}

function openTakhrij(h, book) {
  let links = {};
  try { links = JSON.parse(h.links || '{}'); } catch (e) { links = {}; }
  let gradings = [];
  try { gradings = JSON.parse(h.gradings || '[]'); } catch (e) { gradings = []; }

  const same = Object.entries(links.same || {}).filter(([id]) => id !== h.id);
  const shahid = (links.shahid || []).filter(id => id !== h.id);

  const hukm = gradings.length
    ? `<ul class="hukm-list">${gradings.map(g => {
        const who = GRADER[g.by] || escapeHtml(g.by || '');
        return `<li><span class="hukm-who">${who}</span> <span class="hukm-text">${escapeHtml(g.text || '')}</span></li>`;
      }).join('')}</ul>`
    : `<p class="empty">لا يتوفر حكم منشور لهذا الحديث في النسخة المرفقة.${
        (h.book === 'bukhari' || h.book === 'muslim') ? ' والحديث من ' + escapeHtml(book.name_ar) + '.' : ''}</p>`;

  openSheet('التخريج', `
    <div class="tak">
      ${links.agreed_upon ? '<p class="badge-agreed">متفق عليه: رواه البخاري ومسلم</p>' : ''}
      <h3 class="tak-h">أين ورد هذا الحديث في الكتب التسعة</h3>
      ${same.length ? `<div class="tak-list">${same.map(([id, sc]) => linkLine(id, sc)).join('')}</div>`
                    : '<p class="empty">لا توجد إحالات إلى هذا الحديث في الكتب الأخرى داخل النسخة المرفقة.</p>'}
      ${shahid.length ? `<h3 class="tak-h">شواهد</h3><div class="tak-list">${shahid.map(id => linkLine(id, null)).join('')}</div>` : ''}
      <h3 class="tak-h">حكم الحديث</h3>
      ${hukm}
      <div class="sharh-src">الروابط والأحكام من open-hadith-data (بياناتها تحت CC BY 4.0). الأحكام منقولة منسوبة إلى أصحابها، ولا تُنشأ آليًا.</div>
    </div>
  `);
}

/* ---------- sheet ---------- */

function openSheet(title, html) {
  const sheet = document.getElementById('sheet');
  document.getElementById('sheet-title').textContent = title;
  document.getElementById('sheet-body').innerHTML = html;
  sheet.hidden = false;
  document.getElementById('sheet-close').onclick = () => closeSheet();
  sheet.onclick = e => { if (e.target === sheet) closeSheet(); };
}

function closeSheet() {
  document.getElementById('sheet').hidden = true;
  listenRedraw = null;
  stopSpeech();
}

/* ---------- boot ---------- */

/* register early so the database download goes through the service worker and
   lands in its cache on the very first visit */
async function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('sw.js');
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise(r => setTimeout(r, 4000)),
    ]);
    await new Promise(r => setTimeout(r, 250));
  } catch (e) { /* it still works offline-installed, it just will not cache */ }
}

function askSwToCacheDb() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.ready
    .then(reg => reg.active && reg.active.postMessage({ type: 'cache-db' }))
    .catch(() => {});
}

route([''], renderHome);
route(['search'], renderSearch);
route(['book', '*'], renderBook);
route(['book', '*', '*'], renderChapter);
route(['h', '*'], renderHadith);
route(['credits'], renderCredits);

window.addEventListener('hashchange', () => { closeSheet(); if (db) render(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
document.getElementById('share').addEventListener('click', shareApp);

(async () => {
  try {
    await setupServiceWorker();
    await openDb();
    await render();
    askSwToCacheDb();
  } catch (err) {
    document.getElementById('view').innerHTML =
      `<p class="empty">تعذّر فتح قاعدة الأحاديث: ${escapeHtml(err.message)}</p>`;
  }
})();
