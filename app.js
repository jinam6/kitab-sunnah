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

function snippetFor(text, needle) {
  const { norm, map } = normalizeWithMap(text);
  const at = norm.indexOf(needle);
  if (at < 0) return withHonorifics(escapeHtml(text.slice(0, 220))) + '…';
  const startOrig = map[at];
  const endOrig = map[Math.min(at + needle.length - 1, map.length - 1)] + 1;
  const from = Math.max(0, startOrig - 70);
  const to = Math.min(text.length, endOrig + 110);
  const before = withHonorifics(escapeHtml(text.slice(from, startOrig)));
  const hit = withHonorifics(escapeHtml(text.slice(startOrig, endOrig)));
  const after = withHonorifics(escapeHtml(text.slice(endOrig, to)));
  return (from > 0 ? '…' : '') + before + '<mark>' + hit + '</mark>' + after + (to < text.length ? '…' : '');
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
  return { norm, match: '"' + escaped.join(' ') + '"', prefix: escaped[escaped.length - 1] + '*' };
}

function search(raw, limit = 40) {
  const q = ftsQuery(raw);
  if (!q) return { total: 0, items: [], q: null };
  let total = one('select count(*) c from hadiths_fts where hadiths_fts match ?', [q.match]).c;
  let match = q.match;
  if (!total) {
    // fall back to prefix match on the last word, so typing part of a word still finds it
    const prefixMatch = q.match.slice(0, -1) + q.prefix + '"';
    total = one('select count(*) c from hadiths_fts where hadiths_fts match ?', [prefixMatch]).c;
    if (total) match = prefixMatch;
  }
  const items = rows(
    `select h.id, h.book, h.number, h.kitab_title, h.bab_title, h.text
       from hadiths_fts f join hadiths h on h.rowid = f.rowid
      where hadiths_fts match ? order by rank limit ?`, [match, limit]);
  return { total, items, q };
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
  const books = rows('select id, name_ar, author, hadith_count, sharh_count, sharh_name from books order by order_n');
  view().innerHTML = `
    <h1>الكتب التسعة</h1>
    <p class="sub">${hadithCount(books.reduce((a, b) => a + b.hadith_count, 0))} · بحث في النص كله</p>
    <form class="searchbar" id="search-form">
      <input id="q" type="search" placeholder="ابحث بكلمة أو جملة في الكتب التسعة" autocomplete="off">
      <button type="submit">بحث</button>
    </form>
    <div class="books">
      ${books.map(b => `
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
    <p class="footer-note">النص المعروض غير مشكول. زر الاستماع ينطق نسخة مشكولة من الحديث عبر محرك النطق في هاتفك.</p>
  `;
  document.getElementById('search-form').addEventListener('submit', e => {
    e.preventDefault();
    const q = document.getElementById('q').value.trim();
    if (q) location.hash = '#/search?q=' + encodeURIComponent(q);
  });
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

async function renderHadith(seg) {
  const id = seg[1];
  const h = one('select * from hadiths where id = ?', [id]);
  if (!h) { view().innerHTML = '<p class="empty">لم يُعثر على الحديث.</p>'; return; }
  const book = one('select * from books where id = ?', [h.book]);
  const refNumber = h.book === 'muslim' && h.abd_ref ? h.abd_ref : h.number;
  const sunnahUrl = `https://sunnah.com/${h.book}:${refNumber}`;
  view().innerHTML = `
    <a class="back" href="#/book/${h.book}/${h.kitab_n ?? 0}">← ${escapeHtml(book.name_ar)}</a>
    <article class="hadith">
      <div class="kicker">${escapeHtml(book.name_ar)} · الحديث ${h.number}${h.kitab_title ? ' · ' + escapeHtml(h.kitab_title) : ''}${h.bab_title ? ' · ' + escapeHtml(h.bab_title) : ''}</div>
      <div class="matn" id="matn">${withHonorifics(escapeHtml(h.text))}</div>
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
  const res = search(q);
  const needle = res.q ? res.q.norm : '';
  view().innerHTML = `
    <form class="searchbar" id="search-form">
      <input id="q" type="search" value="${escapeHtml(q)}" autocomplete="off">
      <button type="submit">بحث</button>
    </form>
    <p class="count-line">${res.total ? `${hadithCount(res.total)} فيه «${escapeHtml(q)}»` : 'لا نتائج'}</p>
    ${res.total ? '' : '<p class="empty">لا يوجد حديث فيه هذه الكلمات. جرّب كلمة واحدة، أو صيغة أخرى للجملة.</p>'}
    <div class="results">
      ${res.items.map(h => {
        const b = one('select name_ar from books where id = ?', [h.book]);
        return `<a class="result" href="#/h/${encodeURIComponent(h.id)}">
          <div class="where">${escapeHtml(b.name_ar)} · ${h.number}${h.kitab_title ? ' · ' + escapeHtml(h.kitab_title) : ''}</div>
          <div class="snippet">${snippetFor(h.text, needle)}</div>
        </a>`;
      }).join('')}
    </div>
    ${res.total > res.items.length ? `<p class="footer-note">تُعرض أول ${res.items.length} نتيجة من ${res.total.toLocaleString('en-US')}.</p>` : ''}`;
  document.getElementById('search-form').addEventListener('submit', e => {
    e.preventDefault();
    const v = document.getElementById('q').value.trim();
    location.hash = v ? '#/search?q=' + encodeURIComponent(v) : '#/';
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

/* ---------- listen ---------- */

const TTS_PREF = { rate: 0.82, pitch: 0.9 };
let ttsState = { playing: false, queue: [], index: 0, utter: null };

function arabicVoices() {
  const all = speechSynthesis.getVoices ? speechSynthesis.getVoices() : [];
  return all.filter(v => /^ar/i.test(v.lang));
}

function pickVoice() {
  const ar = arabicVoices();
  if (!ar.length) return null;
  const male = /maged|naayf|shakir|male|رجل/i;
  const rank = v => {
    let s = 0;
    if (/ar-(EG|SA)/i.test(v.lang)) s += 10;
    if (male.test(v.name)) s += 5;
    if (/ar/i.test(v.lang)) s += 1;
    return s;
  };
  return ar.slice().sort((a, b) => rank(b) - rank(a))[0];
}

function sentences(text) {
  return (text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.؟!])\s+|(?<=»)\s+|(?<=،)\s+(?=(?:قال|قالت|ثم|فقال)\b)/)
    .map(s => s.trim())
    .filter(Boolean);
}

function stopSpeech() {
  ttsState.playing = false;
  ttsState.queue = [];
  ttsState.index = 0;
  try { speechSynthesis.cancel(); } catch (e) {}
}

function speakNext(ui) {
  if (!ttsState.playing) return;
  if (ttsState.index >= ttsState.queue.length) {
    ttsState.playing = false;
    if (ui) { ui.status.textContent = 'انتهى الحديث.'; ui.play.textContent = 'إعادة'; }
    return;
  }
  const chunk = ttsState.queue[ttsState.index];
  if (ui) ui.now.textContent = chunk;
  const u = new SpeechSynthesisUtterance(chunk);
  const v = pickVoice();
  if (v) u.voice = v;
  u.lang = v ? v.lang : 'ar-EG';
  u.rate = Number(localStorage.getItem('tts-rate') || TTS_PREF.rate);
  u.pitch = TTS_PREF.pitch;
  u.onend = () => { ttsState.index += 1; speakNext(ui); };
  u.onerror = () => { ttsState.index += 1; speakNext(ui); };
  ttsState.utter = u;
  speechSynthesis.speak(u);
}

function openListen(h) {
  const source = (h.text_tts && h.text_tts.trim()) ? h.text_tts : h.text;
  const chunks = sentences(spoken(source));
  const hasAr = arabicVoices().length > 0;
  const v = pickVoice();
  openSheet('استماع', `
    <div class="listen-now" id="now">${withHonorifics(escapeHtml(chunks[0] || ''))}</div>
    <div class="listen-row">
      <button class="btn primary" id="play">قراءة</button>
      <button class="btn" id="stop">إيقاف</button>
    </div>
    <div class="listen-row">
      <span style="font-size:13px;color:var(--muted)">السرعة</span>
      <input id="rate" type="range" min="0.6" max="1.2" step="0.02" value="${Number(localStorage.getItem('tts-rate') || TTS_PREF.rate)}">
      <span id="rate-val" style="font-size:13px;color:var(--muted)">${Number(localStorage.getItem('tts-rate') || TTS_PREF.rate).toFixed(2)}×</span>
    </div>
    <p class="note" id="status">${hasAr ? `الصوت: ${escapeHtml(v ? v.name : 'صوت عربي')} — من محرك النطق في جهازك.` : 'لا يوجد صوت عربي مثبَّت على هذا الجهاز.'}</p>
    <p class="note">${(h.text_tts && h.text_tts.trim()) ? 'يُقرأ الحديث بنصه المشكول ليخرج النطق صحيحًا، والمعروض على الشاشة بلا تشكيل.' : 'لا يتوفر نص مشكول لهذا الحديث، فيُقرأ النص كما هو.'}</p>
    <p class="note">التطبيق لا يحمل تسجيلات صوتية؛ الصوت من محرك النطق في هاتفك، وجودته تختلف من جهاز لآخر. لو أردت صوتًا أوضح، ثبّت صوتًا عربيًا عالي الجودة من إعدادات النطق في أندرويد (الإعدادات ← إمكانية الوصول ← تحويل النص إلى كلام).</p>
  `);
  const ui = {
    now: document.getElementById('now'),
    play: document.getElementById('play'),
    status: document.getElementById('status'),
  };
  document.getElementById('play').addEventListener('click', () => {
    stopSpeech();
    ttsState = { playing: true, queue: chunks, index: 0, utter: null };
    ui.play.textContent = 'إيقاف مؤقت';
    speakNext(ui);
  });
  document.getElementById('stop').addEventListener('click', () => {
    stopSpeech();
    ui.play.textContent = 'قراءة';
    ui.status.textContent = 'توقف.';
  });
  const rate = document.getElementById('rate');
  rate.addEventListener('input', () => {
    localStorage.setItem('tts-rate', rate.value);
    document.getElementById('rate-val').textContent = Number(rate.value).toFixed(2) + '×';
  });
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
