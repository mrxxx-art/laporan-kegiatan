/* ==========================================================================
   SISTEM PEMBUATAN LAPORAN KEGIATAN UMUM (V4.0 FINAL)
   - Alur Kelompok -> Kegiatan Manual / Smart Import PDF Multi-Laporan (17+ laporan)
   - Daftar Laporan: Tampilan Kelompok + Total Kotor & Bersih + Tombol Lihat
   - Urutan Kelompok: Paling Awal Dibuat di Atas | Kegiatan: Tanggal Paling Awal di Atas
   - Custom Wrap Dropdown Anti-Overflow | Isolasi Unit Kerja | Berbagi Admin
   - Tanpa "Administrator Pusat" | Avatar 3D Inisial Nama | Anti-Reload Add Unit
   - Fix Spasi Kop Daftar Bayar, Fix Tanggal SK, Tanpa Footer "Halaman X dari Y"
   ========================================================================== */

const API_URL = 'https://script.google.com/macros/s/AKfycbyX3bVtMGhQE3gYne279OR9VClJ5QYa6cQtGA7flw5WCJN2tSxchxkPYMLmhVieSNZZ/exec';
const IDLE_LIMIT_MS = 20 * 60 * 1000; // 20 Menit
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB
const CHUNK_CHAR_SIZE = 1200000;

const STORAGE_KEY_SESSION = 'unima_lapkeg_session_v4';
const STORAGE_KEY_IDLE = 'unima_lapkeg_last_activity_v4';

const STATE = {
  token: null,
  user: null,
  coverLogoId: '',
  coverLogoDataUrl: '',
  unitsCache: [],
  usersCache: [],
  logsCache: [],
  groupsCache: [],
  reportsCache: [],
  activeGroup: null,
  selectedReportGroupKey: null,
  selectedYear: String(new Date().getFullYear()),
  selectedUnitDaftar: '',
  selectedReportIds: new Set(),
  selectedReportGroupKeys: new Set(),
  rekapModalState: null,
   disbModalContext: null,
   groupUnitModalState: null,
  backupSelectedIds: new Set(),
  moveTargetGroupId: '',
  editGroupReturnTo: null,
  pickDbContext: null,
  clearHistGroupId: '',
  participantMatrix: null,
  grpSkMedia: [],
  skMedia: [],
  lampiranMedia: [],
  pendingExcelImport: [],
  lockModalReport: null,
  shareModalIds: [],
  shareTargetsData: null,
   lastFocusedField: null,
  idleInterval: null,
  isSyncingRoute: false,
  lastHandledHash: ''
};

const HARI_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BULAN_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const BULAN_MAP = {
  januari: 1, februari: 2, maret: 3, april: 4, mei: 5, juni: 6,
  juli: 7, agustus: 8, september: 9, oktober: 10, november: 11, desember: 12
};

const GOLONGAN_OPTIONS = [
  'IV/e', 'IV/d', 'IV/c', 'IV/b', 'IV/a',
  'III/d', 'III/c', 'III/b', 'III/a',
  'II/d', 'II/c', 'II/b', 'II/a',
  'I/d', 'I/c', 'I/b', 'I/a',
];

const GOLONGAN_PANGKAT_MAP = {
  'i/a': 'Juru Muda',
  'i/b': 'Juru Muda Tk. I',
  'i/c': 'Juru',
  'i/d': 'Juru Tk. I',
  'ii/a': 'Pengatur Muda',
  'ii/b': 'Pengatur Muda Tk. I',
  'ii/c': 'Pengatur',
  'ii/d': 'Pengatur Tk. I',
  'iii/a': 'Penata Muda',
  'iii/b': 'Penata Muda Tk. I',
  'iii/c': 'Penata',
  'iii/d': 'Penata Tk. I',
  'iv/a': 'Pembina',
  'iv/b': 'Pembina Tk. I',
  'iv/c': 'Pembina Utama Muda',
  'iv/d': 'Pembina Utama Madya',
  'iv/e': 'Pembina Utama'
};

function getPangkatByGolongan(golonganStr) {
  const key = String(golonganStr || '').replace(/\s+/g, '').toLowerCase();
  return GOLONGAN_PANGKAT_MAP[key] || '';
}

// ==================== INDEXEDDB MEDIA CACHE (SUPER CEPAT) ====================
const MediaCacheDB = {
  dbPromise: null,
  open() {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve) => {
      const req = indexedDB.open('LapKegMediaCache', 1);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('media')) db.createObjectStore('media');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    return this.dbPromise;
  },
  async get(key) {
    const db = await this.open();
    if (!db) return null;
    return new Promise((resolve) => {
      const tx = db.transaction('media', 'readonly');
      const r = tx.objectStore('media').get(key);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => resolve(null);
    });
  },
  async set(key, val) {
    const db = await this.open();
    if (!db) return;
    return new Promise((resolve) => {
      const tx = db.transaction('media', 'readwrite');
      tx.objectStore('media').put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }
};

// ==================== API HELPER ====================
async function apiCall(action, payload = {}, silent = false) {
  if (action !== 'login' && action !== 'ping') {
    if (checkIdleExpired()) {
      forceLogout('Sesi Anda telah berakhir karena tidak ada aktivitas selama 20 menit.');
      throw new Error('Sesi berakhir.');
    }
    touchActivity();
  }
  const body = Object.assign({ action, token: STATE.token }, payload);
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!data.ok && data.code === 'UNAUTHORIZED') {
    forceLogout(data.error || 'Sesi berakhir. Silakan login kembali.');
    throw new Error(data.error || 'Unauthorized');
  }
  if (!data.ok) {
    if (!silent) showToast(data.error || 'Terjadi kesalahan.', 'error');
    throw new Error(data.error || 'Request gagal');
  }
  return data;
}

// ==================== UI & FORMAT HELPERS ====================
function showToast(msg, type = 'info') {
  const wrap = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function setLoading(show, text = 'Memproses...', percent = null) {
  const ov = document.getElementById('loading-overlay');
  const tx = document.getElementById('loading-text');
  const pw = document.getElementById('progress-wrap');
  const pb = document.getElementById('progress-bar');
  ov.classList.toggle('hidden', !show);
  tx.textContent = text;
  if (percent !== null) {
    pw.classList.remove('hidden');
    pb.style.width = Math.min(100, Math.max(0, percent)) + '%';
  } else {
    pw.classList.add('hidden');
  }
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function normKey(s) {
  return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function getInitials(fullName) {
  const baseName = String(fullName || '').split(',')[0];
  const cleaned = baseName.replace(/[\(\)\[\]\.]/g, ' ').trim();
  if (!cleaned) return 'LK';
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  return words[0].slice(0, 2).toUpperCase();
}
function normalizeIsoDate(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(2, '0')}-${String(val.getDate()).padStart(2, '0')}`;
  }
  const s = String(val).trim();
  const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymd) return `${ymd[1]}-${String(ymd[2]).padStart(2, '0')}-${String(ymd[3]).padStart(2, '0')}`;
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${String(dmy[2]).padStart(2, '0')}-${String(dmy[1]).padStart(2, '0')}`;
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
  }
  return '';
}

function formatTanggalIndo(dateVal, withDay = true) {
  if (!dateVal) return '';
  const iso = normalizeIsoDate(dateVal);
  if (!iso) return String(dateVal);
  const parts = iso.split('-');
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (isNaN(d.getTime())) return String(dateVal);
  const tgl = `${d.getDate()} ${BULAN_ID[d.getMonth()]} ${d.getFullYear()}`;
  return withDay ? `${HARI_ID[d.getDay()]}, ${tgl}` : tgl;
}

function formatRupiah(n) {
  return Number(n || 0).toLocaleString('id-ID');
}

function parseNumberFormatted(val) {
  if (typeof val === 'number' && !isNaN(val)) return Math.round(val);
  const digits = String(val ?? '').replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

function formatNumberInputVal(val) {
  if (val === null || val === undefined || val === '') return '';
  const digits = String(val).replace(/[^\d]/g, '');
  if (!digits) return '';
  return Number(digits).toLocaleString('id-ID');
}

function bindRupiahInput(el) {
  if (!el || el.dataset.rupiahBound) return;
  el.dataset.rupiahBound = '1';
  el.addEventListener('input', () => {
    const raw = el.value;
    const selStart = el.selectionStart || 0;
    const digitsBeforeCursor = raw.slice(0, selStart).replace(/[^\d]/g, '').length;
    const formatted = formatNumberInputVal(raw);
    el.value = formatted;

    if (document.activeElement === el) {
      let pos = 0;
      let digitCount = 0;
      while (pos < formatted.length && digitCount < digitsBeforeCursor) {
        if (/\d/.test(formatted[pos])) digitCount++;
        pos++;
      }
      el.setSelectionRange(pos, pos);
    }
  });
}

function formatDateTimeIndo(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return formatTanggalIndo(isoStr, false) || String(isoStr);
  const tgl = `${d.getDate()} ${BULAN_ID[d.getMonth()]} ${d.getFullYear()}`;
  const jam = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${tgl}, ${jam}`;
}

function logClientActivity(logAction, targetType, targetId, targetName, details, extra = {}) {
  if (!STATE.token) return Promise.resolve();
  return apiCall('logActivity', Object.assign({
    logAction,
    targetType,
    targetId: String(targetId || ''),
    targetName: String(targetName || ''),
    details: String(details || '')
  }, extra || {}), true).catch(() => {});
}

function toRoman(num) {
  const map = [['x', 10], ['ix', 9], ['v', 5], ['iv', 4], ['i', 1]];
  let n = num, out = '';
  for (const [sym, val] of map) {
    while (n >= val) { out += sym; n -= val; }
  }
  return out;
}

function toRomanUpper(num) {
  return toRoman(num).toUpperCase();
}

function getTaxRate(pangkat, golongan) {
  const combined = `${pangkat || ''} ${golongan || ''}`.toUpperCase();
  if (/(HONORER|NON[\s-]?PNS|PPPK|PPK|KONTRAK)/.test(combined)) return 0;
  if (/(^|[^A-Z])IV(\s*\/\s*[A-E]|[^A-Z]|$)/.test(combined)) return 0.15;
  if (/(^|[^A-Z])III(\s*\/\s*[A-D]|[^A-Z]|$)/.test(combined)) return 0.05;
  return 0;
}

function sortGroupsOldestFirst(arr) {
  return [...(arr || [])].sort((a, b) =>
    String(a.createdAt || '9999').localeCompare(String(b.createdAt || '9999'))
  );
}

function sortReportsByActivityDate(arr) {
  return [...(arr || [])].sort((a, b) => {
    const tA = normalizeIsoDate(a.tanggalMulai) || '9999-99-99';
    const tB = normalizeIsoDate(b.tanggalMulai) || '9999-99-99';
    if (tA !== tB) return tA.localeCompare(tB);
    return String(a.createdAt || '9999').localeCompare(String(b.createdAt || '9999'));
  });
}

// ==================== ISOLASI PER TAHUN ====================
function getGroupYear(g) {
  if (!g) return String(new Date().getFullYear());
  if (g.tahun && /^\d{4}$/.test(String(g.tahun))) return String(g.tahun);
  const tSk = normalizeIsoDate(g.tanggalSk);
  if (tSk) return tSk.slice(0, 4);
  const tCr = normalizeIsoDate(g.createdAt);
  if (tCr) return tCr.slice(0, 4);
  return String(new Date().getFullYear());
}

function getReportYear(r) {
  if (!r) return String(new Date().getFullYear());
  if (r.tahun && /^\d{4}$/.test(String(r.tahun))) return String(r.tahun);
  const tMulai = normalizeIsoDate(r.tanggalMulai);
  if (tMulai) return tMulai.slice(0, 4);
  const tSk = normalizeIsoDate(r.tanggalSk);
  if (tSk) return tSk.slice(0, 4);
  const tCr = normalizeIsoDate(r.createdAt);
  if (tCr) return tCr.slice(0, 4);
  return String(new Date().getFullYear());
}

function getAvailableYears() {
  const curY = String(new Date().getFullYear());
  const set = new Set([curY, STATE.selectedYear]);
  (STATE.groupsCache || []).forEach(g => set.add(getGroupYear(g)));
  (STATE.reportsCache || []).forEach(r => set.add(getReportYear(r)));
  return Array.from(set).filter(y => /^\d{4}$/.test(y)).sort((a, b) => b.localeCompare(a));
}

function populateYearSelectors() {
  const years = getAvailableYears();
  ['filter-year-buat', 'filter-year-daftar', 'filter-year-backup'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    sel.innerHTML = years.map(y => `<option value="${y}">${y}</option>`).join('');
    if (years.includes(STATE.selectedYear)) sel.value = STATE.selectedYear;
    else if (years.length) { STATE.selectedYear = years[0]; sel.value = years[0]; }
  });
}

function setSelectedYear(newYear) {
  if (!newYear || newYear === STATE.selectedYear) return;
  STATE.selectedYear = String(newYear);
  STATE.selectedReportGroupKey = null;
  STATE.selectedReportIds.clear();
   STATE.selectedReportGroupKeys.clear();
  STATE.backupSelectedIds.clear();
  populateYearSelectors();
  renderGroupCards();
  populateGroupBayarDropdown();
  renderDaftarLaporanView();
  renderBackupDataView();
}
function matchesDaftarUnitFilter(g) {
  if (!STATE.user || STATE.user.role !== 'admin') return true;
  const sel = String(STATE.selectedUnitDaftar || '');
  if (!sel) return true;
  const gUnit = normKey(g && g.unitKerja);
  if (sel === '__NO_UNIT__') return !gUnit;
  return gUnit === normKey(sel);
}

function populateDaftarUnitFilter() {
  const sel = document.getElementById('filter-unit-daftar');
  if (!sel) return;

  const unitMap = new Map();
  const addUnit = (u) => {
    const clean = String(u || '').trim();
    const k = normKey(clean);
    if (!k || k === 'administrator pusat' || unitMap.has(k)) return;
    unitMap.set(k, clean);
  };

  (STATE.unitsCache || []).forEach(u => addUnit(u.namaUnit));
  let hasNoUnit = false;
  (STATE.groupsCache || []).forEach(g => {
    const k = normKey(g.unitKerja);
    if (k && k !== 'administrator pusat') addUnit(g.unitKerja);
    else hasNoUnit = true;
  });
  (STATE.reportsCache || []).forEach(r => {
    const k = normKey(r.unitKerja);
    if (k && k !== 'administrator pusat') addUnit(r.unitKerja);
    else hasNoUnit = true;
  });

  const sortedUnits = Array.from(unitMap.values()).sort((a, b) => a.localeCompare(b, 'id'));
  let html = '<option value="">🌐 Semua Unit Kerja</option>';
  sortedUnits.forEach(u => {
    html += `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`;
  });
  if (hasNoUnit) {
    html += '<option value="__NO_UNIT__">— Tanpa Unit Kerja —</option>';
  }
  sel.innerHTML = html;

  const prev = STATE.selectedUnitDaftar || '';
  const validValues = new Set(['', ...sortedUnits, ...(hasNoUnit ? ['__NO_UNIT__'] : [])]);
  if (validValues.has(prev)) {
    sel.value = prev;
  } else {
    STATE.selectedUnitDaftar = '';
    sel.value = '';
  }
}

function setSelectedDaftarUnit(newUnit) {
  STATE.selectedUnitDaftar = String(newUnit || '');
  STATE.selectedReportGroupKeys.clear();
  populateGroupBayarDropdown();
  renderDaftarLaporanGroups();
}
// ==================== PDF TRUE-JUSTIFY (SPASI AMAN, ANTI-DEMPET) ====================
function wrapParagraphLines(doc, text, firstLineW, otherLineW) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const spaceW = Math.max(doc.getTextWidth(' '), 1.15);
  const lines = [];
  let currentWords = [];
  let currentWidth = 0;
  let maxW = firstLineW - 1.5;

  for (const w of words) {
    const ww = doc.getTextWidth(w);
    const nextW = currentWords.length ? (currentWidth + spaceW + ww) : ww;
    if (nextW <= maxW) {
      currentWords.push(w);
      currentWidth = nextW;
    } else {
      if (currentWords.length) {
        lines.push(currentWords.join(' '));
        currentWords = [w];
        currentWidth = ww;
        maxW = otherLineW - 1.5;
      } else {
        const parts = doc.splitTextToSize(w, maxW);
        for (let i = 0; i < parts.length - 1; i++) {
          lines.push(parts[i]);
          maxW = otherLineW - 1.5;
        }
        const tail = parts[parts.length - 1];
        currentWords = [tail];
        currentWidth = doc.getTextWidth(tail);
      }
    }
  }
  if (currentWords.length) lines.push(currentWords.join(' '));
  return lines;
}

function drawJustifiedLine(doc, line, x, y, maxWidth) {
  const words = String(line || '').trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) {
    doc.text(line, x, y);
    return;
  }
  let wordsWidth = 0;
  for (const w of words) wordsWidth += doc.getTextWidth(w);
  const minSpace = Math.max(doc.getTextWidth(' '), 1.1);
  const gap = (maxWidth - wordsWidth) / (words.length - 1);

  if (gap < minSpace || gap > 12) {
    doc.text(words.join(' '), x, y);
    return;
  }
  let cx = x;
  for (const w of words) {
    doc.text(w, cx, y);
    cx += doc.getTextWidth(w) + gap;
  }
}

function drawJustifiedBlock(doc, text, x, startY, maxWidth, lineHeight) {
  const lines = wrapParagraphLines(doc, text, maxWidth, maxWidth);
  let y = startY;
  lines.forEach((ln, idx) => {
    const isLast = idx === lines.length - 1;
    if (isLast) doc.text(ln, x, y);
    else drawJustifiedLine(doc, ln, x, y, maxWidth);
    y += lineHeight;
  });
  return y;
}

// ==================== RICH TEXT INLINE (BOLD & ITALIC) ====================
function parseFormattedRuns(text, baseBold = false, baseItalic = false) {
  const str = String(text ?? '');
  if (!str) return [];
  const regex = /(\*\*\*[\s\S]+?\*\*\*|\*\*[\s\S]+?\*\*|\*[^*\n]+?\*)/g;
  const runs = [];
  let lastIdx = 0;
  let m;
  while ((m = regex.exec(str)) !== null) {
    if (m.index > lastIdx) {
      runs.push({ text: str.slice(lastIdx, m.index), bold: baseBold, italic: baseItalic });
    }
    const tok = m[0];
    if (tok.startsWith('***') && tok.endsWith('***') && tok.length > 6) {
      runs.push({ text: tok.slice(3, -3), bold: true, italic: true });
    } else if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      runs.push({ text: tok.slice(2, -2), bold: true, italic: baseItalic });
    } else if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
      runs.push({ text: tok.slice(1, -1), bold: baseBold, italic: true });
    } else {
      runs.push({ text: tok, bold: baseBold, italic: baseItalic });
    }
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < str.length) {
    runs.push({ text: str.slice(lastIdx), bold: baseBold, italic: baseItalic });
  }
  return runs;
}

function stripFormatMarkers(text) {
  return parseFormattedRuns(text, false, false).map(r => r.text).join('');
}

function hasInlineFormatting(text) {
  return /(\*\*\*[\s\S]+?\*\*\*|\*\*[\s\S]+?\*\*|\*[^*\n]+?\*)/.test(String(text || ''));
}

function getJsPdfFontStyle(bold, italic) {
  if (bold && italic) return 'bolditalic';
  if (bold) return 'bold';
  if (italic) return 'italic';
  return 'normal';
}

function tokenizeRichWords(text, baseBold = false, baseItalic = false) {
  const runs = parseFormattedRuns(text, baseBold, baseItalic);
  const words = [];
  let curParts = [];
  runs.forEach(run => {
    const pieces = run.text.split(/(\s+)/);
    pieces.forEach(p => {
      if (!p) return;
      if (/^\s+$/.test(p)) {
        if (curParts.length) { words.push(curParts); curParts = []; }
      } else {
        curParts.push({ text: p, bold: run.bold, italic: run.italic });
      }
    });
  });
  if (curParts.length) words.push(curParts);
  return words;
}

function measureRichWord(doc, wordParts, fontFamily = 'times') {
  let w = 0;
  for (const p of wordParts) {
    doc.setFont(fontFamily, getJsPdfFontStyle(p.bold, p.italic));
    w += doc.getTextWidth(p.text);
  }
  return w;
}

function wrapRichParagraphLines(doc, text, firstLineW, otherLineW, baseBold = false, baseItalic = false, fontFamily = 'times') {
  const words = tokenizeRichWords(text, baseBold, baseItalic);
  if (!words.length) return [];
  doc.setFont(fontFamily, getJsPdfFontStyle(baseBold, baseItalic));
  const spaceW = Math.max(doc.getTextWidth(' '), 1.15);
  const lines = [];
  let curLine = [];
  let curW = 0;
  let maxW = firstLineW - 1.5;

  for (const word of words) {
    const ww = measureRichWord(doc, word, fontFamily);
    const nextW = curLine.length ? (curW + spaceW + ww) : ww;
    if (nextW <= maxW) {
      curLine.push(word);
      curW = nextW;
    } else if (curLine.length) {
      lines.push(curLine);
      curLine = [word];
      curW = ww;
      maxW = otherLineW - 1.5;
    } else {
      curLine = [word];
      curW = ww;
    }
  }
  if (curLine.length) lines.push(curLine);
  return lines;
}

function drawRichLine(doc, lineWords, x, y, maxWidth, justify = false, align = 'left', fontFamily = 'times') {
  if (!lineWords || !lineWords.length) return;
  doc.setFont(fontFamily, 'normal');
  const normalSpace = Math.max(doc.getTextWidth(' '), 1.15);
  const wordWidths = lineWords.map(w => measureRichWord(doc, w, fontFamily));
  const totalWordsW = wordWidths.reduce((a, b) => a + b, 0);

  let gap = normalSpace;
  let cx = x;
  if (justify && lineWords.length > 1) {
    const calcGap = (maxWidth - totalWordsW) / (lineWords.length - 1);
    if (calcGap >= normalSpace && calcGap <= 12) gap = calcGap;
  } else {
    const totalLineW = totalWordsW + Math.max(0, lineWords.length - 1) * normalSpace;
    if (align === 'center') cx = x + (maxWidth - totalLineW) / 2;
    else if (align === 'right') cx = x + (maxWidth - totalLineW);
  }

  for (let wi = 0; wi < lineWords.length; wi++) {
    for (const part of lineWords[wi]) {
      doc.setFont(fontFamily, getJsPdfFontStyle(part.bold, part.italic));
      doc.text(part.text, cx, y);
      cx += doc.getTextWidth(part.text);
    }
    if (wi < lineWords.length - 1) cx += gap;
  }
}

function buildDocxTextRuns(text, opts = {}) {
  const { TextRun } = window.docx;
  const runs = parseFormattedRuns(text, !!opts.bold, !!opts.italic);
  if (!runs.length) return [new TextRun({ text: '', bold: !!opts.bold, italics: !!opts.italic, size: opts.size || 24, font: 'Times New Roman' })];
  return runs.map(r => new TextRun({
    text: r.text,
    bold: r.bold,
    italics: r.italic,
    size: opts.size || 24,
    font: 'Times New Roman'
  }));
}

function toExcelRichText(text, baseBold = false, baseItalic = false) {
  const str = String(text ?? '');
  if (!hasInlineFormatting(str)) return str;
  const runs = parseFormattedRuns(str, baseBold, baseItalic);
  return {
    richText: runs.map(r => ({
      text: r.text,
      font: { bold: r.bold, italic: r.italic }
    }))
  };
}

function applyInlineFormat(kind) {
  const el = (document.activeElement && document.activeElement.closest('#report-form') && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName))
    ? document.activeElement
    : STATE.lastFocusedField;
  if (!el || el.readOnly || el.disabled || (el.tagName === 'INPUT' && el.type !== 'text')) {
    return showToast('Klik atau blok teks pada kolom isian laporan terlebih dahulu.', 'warn');
  }
  const marker = kind === 'bold' ? '**' : '*';
  const val = el.value || '';
  const start = el.selectionStart ?? val.length;
  const end = el.selectionEnd ?? val.length;
  const selected = val.slice(start, end);

  let nextVal = val;
  let selStart = start;
  let selEnd = end;

  if (!selected) {
    const placeholder = kind === 'bold' ? 'teks tebal' : 'teks miring';
    nextVal = val.slice(0, start) + marker + placeholder + marker + val.slice(end);
    selStart = start + marker.length;
    selEnd = selStart + placeholder.length;
  } else {
    const isAlreadyWrapped =
      kind === 'bold'
        ? (selected.startsWith('**') && selected.endsWith('**') && selected.length > 4)
        : (selected.startsWith('*') && selected.endsWith('*') && !selected.startsWith('**') && selected.length > 2);

    if (isAlreadyWrapped) {
      const inner = selected.slice(marker.length, -marker.length);
      nextVal = val.slice(0, start) + inner + val.slice(end);
      selStart = start;
      selEnd = start + inner.length;
    } else {
      nextVal = val.slice(0, start) + marker + selected + marker + val.slice(end);
      selStart = start + marker.length;
      selEnd = selStart + selected.length;
    }
  }

  el.value = nextVal;
  el.focus();
  el.setSelectionRange(selStart, selEnd);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

// ==================== DYNAMIC TAB TITLE & URL ROUTER ====================
const APP_TITLE_BASE = 'Laporan Kegiatan';

function setPageMeta(titleText, hashPath, replace = false) {
  const cleanTitle = String(titleText || '').trim();
  document.title = cleanTitle ? `${cleanTitle} — ${APP_TITLE_BASE}` : APP_TITLE_BASE;

  if (typeof hashPath === 'string' && hashPath.length) {
    const normalized = hashPath.startsWith('#')
      ? hashPath
      : '#' + (hashPath.startsWith('/') ? hashPath : '/' + hashPath);
    STATE.lastHandledHash = normalized;

    if (window.location.hash !== normalized) {
      STATE.isSyncingRoute = true;
      try {
        if (replace && window.history && window.history.replaceState) {
          window.history.replaceState(null, document.title, normalized);
        } else if (window.history && window.history.pushState) {
          window.history.pushState(null, document.title, normalized);
        } else {
          window.location.hash = normalized;
        }
      } finally {
        setTimeout(() => { STATE.isSyncingRoute = false; }, 0);
      }
    }
  }
}

function slugifyPathPart(text, maxLen = 40) {
  const slug = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
  return slug || 'item';
}

function preActivateViewFromHash() {
  const rawHash = (window.location.hash || '').replace(/^#\/?/, '');
  const parts = rawHash.split('/').filter(Boolean).map(p => {
    try { return decodeURIComponent(p); } catch (e) { return p; }
  });
  const root = (parts[0] || 'buat-laporan').toLowerCase();
  const isAdmin = STATE.user && STATE.user.role === 'admin';

  let targetView = 'buat-laporan';
  let pageHeading = 'Buat Laporan Kegiatan';
  let tabTitle = 'Buat Laporan';

  if (root === 'daftar-laporan') {
    targetView = 'daftar-laporan';
    pageHeading = 'Daftar Kelompok & Laporan Kegiatan';
    tabTitle = 'Daftar Laporan';
  } else if (root === 'kelola-akun' && isAdmin) {
    targetView = 'admin-users';
    pageHeading = 'Kelola Akun & Unit Kerja (Admin)';
    tabTitle = 'Kelola Akun & Unit';
  } else if (root === 'log-aktivitas' && isAdmin) {
    targetView = 'admin-logs';
    pageHeading = 'Log Aktivitas Sistem (Admin)';
    tabTitle = 'Log Aktivitas';
     } else if (root === 'backup-data' && isAdmin) {
    targetView = 'backup-data';
    pageHeading = 'Backup Data Kegiatan (Excel)';
    tabTitle = 'Backup Data';
  } else if (root === 'ganti-password') {
    targetView = 'ganti-password';
    pageHeading = 'Ganti Password Akun';
    tabTitle = 'Ganti Password';
  }

  document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
  const targetEl = document.getElementById('view-' + targetView);
  const navBtn = document.querySelector(`.nav-item[data-view="${targetView}"]`);
  if (targetEl) targetEl.classList.add('active');
  if (navBtn) navBtn.classList.add('active');

  document.getElementById('page-title').textContent = pageHeading;
  document.title = `${tabTitle} — ${APP_TITLE_BASE}`;

  if (targetView === 'buat-laporan') {
    const isStage2 = parts[1] === 'kelompok' || parts[1] === 'kegiatan';
    showStage(isStage2 ? 2 : 1, true, false);
  }

  return targetView;
}

async function applyRouteFromHash() {
  if (!STATE.token || !STATE.user) {
    setPageMeta('Login', '#/login', true);
    return;
  }

  const rawHash = (window.location.hash || '').replace(/^#\/?/, '');
  const parts = rawHash.split('/').filter(Boolean).map(p => {
    try { return decodeURIComponent(p); } catch (e) { return p; }
  });
  const root = (parts[0] || 'buat-laporan').toLowerCase();

  if (root === 'login' || !parts.length) {
    switchView('buat-laporan', { replaceRoute: true });
    return;
  }

  if (root === 'daftar-laporan') {
    if (parts[1] === 'kelompok' && parts[2]) {
      const targetKey = parts[2];
      switchView('daftar-laporan', { skipRoute: true });
      const groups = buildReportGroupsSummary();
      const matched = groups.find(g => g.groupId === targetKey || g.key === targetKey);
      if (matched) {
        window.openReportGroupDetail(matched.key, true);
        return;
      }
    }
    switchView('daftar-laporan', { replaceRoute: true });
    return;
  }

  if (root === 'kelola-akun') {
    if (STATE.user.role === 'admin') switchView('admin-users', { replaceRoute: true });
    else switchView('buat-laporan', { replaceRoute: true });
    return;
  }

   if (root === 'log-aktivitas') {
    if (STATE.user.role === 'admin') {
      switchView('admin-logs', { skipRoute: true });
      setPageMeta('Log Aktivitas', '#/log-aktivitas', true);
    } else {
      switchView('buat-laporan', { replaceRoute: true });
    }
    return;
  }

   if (root === 'backup-data') {
    if (STATE.user.role === 'admin') switchView('backup-data', { replaceRoute: true });
    else switchView('buat-laporan', { replaceRoute: true });
    return;
  }
  if (root === 'ganti-password') {
    switchView('ganti-password', { replaceRoute: true });
    return;
  }

  if (root === 'buat-laporan') {
    if (parts[1] === 'kelompok-baru') {
      switchView('buat-laporan', { skipRoute: true });
      resetGroupForm(true);
      openGroupFormCard();
      showStage(1, true);
      setPageMeta('Buat Kelompok Baru', '#/buat-laporan/kelompok-baru', true);
      return;
    }
    if (parts[1] === 'edit-kelompok' && parts[2]) {
      await window.editGroupById(parts[2], null, true);
      return;
    }
    if (parts[1] === 'kelompok' && parts[2]) {
      await window.selectGroupById(parts[2], true);
      return;
    }
    if (parts[1] === 'kegiatan' && parts[2]) {
      await window.editReportById(parts[2], true);
      return;
    }
    switchView('buat-laporan', { skipRoute: true });
    showStage(1, true);
    return;
  }

  switchView('buat-laporan', { replaceRoute: true });
}

// ==================== AUTH & 20-MINUTE IDLE TIMEOUT ====================
function touchActivity() {
  localStorage.setItem(STORAGE_KEY_IDLE, String(Date.now()));
}

function checkIdleExpired() {
  const last = Number(localStorage.getItem(STORAGE_KEY_IDLE) || 0);
  if (!last) return false;
  return (Date.now() - last) >= IDLE_LIMIT_MS;
}

function startIdleWatcher() {
  touchActivity();
  const events = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click', 'input'];
  let lastThrottle = 0;
  const onActivity = () => {
    const now = Date.now();
    if (now - lastThrottle > 2000) {
      lastThrottle = now;
      touchActivity();
    }
  };
  events.forEach(ev => window.addEventListener(ev, onActivity, { passive: true }));

  if (STATE.idleInterval) clearInterval(STATE.idleInterval);
  STATE.idleInterval = setInterval(() => {
    if (!STATE.token) return;
    const last = Number(localStorage.getItem(STORAGE_KEY_IDLE) || Date.now());
    const remain = Math.max(0, IDLE_LIMIT_MS - (Date.now() - last));
    const mins = Math.floor(remain / 60000);
    const secs = Math.floor((remain % 60000) / 1000);
    const timerEl = document.getElementById('idle-timer');
    if (timerEl) timerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    if (remain <= 0) {
      forceLogout('Anda otomatis keluar karena tidak ada aktivitas selama 20 menit.');
    }
  }, 1000);
}

function forceLogout(reasonMsg) {
  const tok = STATE.token;
  STATE.token = null;
  STATE.user = null;
  STATE.activeGroup = null;
STATE.selectedReportGroupKey = null;
  STATE.selectedUnitDaftar = '';
STATE.selectedReportIds.clear();
   STATE.selectedReportGroupKeys.clear();
  STATE.rekapModalState = null;
   STATE.backupSelectedIds.clear();
  STATE.editGroupReturnTo = null;
  STATE.participantMatrix = null;
   STATE.lockModalReport = null;
  STATE.shareModalIds = [];
  STATE.shareTargetsData = null;
  STATE.reportsCache = [];
  STATE.groupsCache = [];
  STATE.logsCache = [];
  localStorage.removeItem(STORAGE_KEY_SESSION);
  localStorage.removeItem(STORAGE_KEY_IDLE);
  if (tok) {
    fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'logout', token: tok })
    }).catch(() => {});
  }
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('login-view').classList.remove('hidden');
  setPageMeta('Login', '#/login', true);
  if (reasonMsg) showToast(reasonMsg, 'warn');
}

function initAuthUI() {
  const raw = localStorage.getItem(STORAGE_KEY_SESSION);
  if (raw && !checkIdleExpired()) {
    try {
      const saved = JSON.parse(raw);
      if (saved.token && saved.user) {
        STATE.token = saved.token;
        STATE.user = saved.user;
        STATE.coverLogoId = saved.coverLogoId || '';
        enterAppShell();
        apiCall('validateSession', {}, true).then(res => {
          STATE.user = res.user;
          STATE.coverLogoId = res.coverLogoId || '';
          localStorage.setItem(STORAGE_KEY_SESSION, JSON.stringify({
            token: STATE.token, user: STATE.user, coverLogoId: STATE.coverLogoId
          }));
          updateUserSidebar();
          preloadCoverLogo();
        }).catch(() => {});
        return;
      }
    } catch (e) {}
  }
  localStorage.removeItem(STORAGE_KEY_SESSION);
  document.getElementById('login-view').classList.remove('hidden');
  document.getElementById('app-shell').classList.add('hidden');
  setPageMeta('Login', '#/login', true);
}

async function enterAppShell() {
  updateUserSidebar();
  const initialView = preActivateViewFromHash();
  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  startIdleWatcher();
  preloadCoverLogo();

  await Promise.all([
    loadUnitsList(true),
    loadGroupsList(true),
    loadReportsList(true),
    STATE.user.role === 'admin' ? loadUsersList(true) : Promise.resolve(),
    (initialView === 'admin-logs' && STATE.user.role === 'admin') ? loadActivityLogs(false) : Promise.resolve()
  ]);
  resetGroupForm();
  await applyRouteFromHash();
}

function updateUserSidebar() {
  if (!STATE.user) return;
  const fullName = STATE.user.namaLengkap || STATE.user.username;
  const initials = getInitials(fullName);
  const cleanUnit = normKey(STATE.user.unitKerja) === 'administrator pusat' ? '' : (STATE.user.unitKerja || '');
  STATE.user.unitKerja = STATE.user.role === 'admin' ? '' : cleanUnit;

  document.getElementById('sidebar-username').textContent = fullName;
  const unitEl = document.getElementById('sidebar-unit');
  if (unitEl) {
    if (STATE.user.role === 'admin' || !STATE.user.unitKerja) {
      unitEl.textContent = '';
      unitEl.classList.add('hidden');
    } else {
      unitEl.textContent = STATE.user.unitKerja;
      unitEl.classList.remove('hidden');
    }
  }
  document.getElementById('sidebar-role-label').textContent = STATE.user.role === 'admin' ? 'Administrator' : 'User';

  const brandAv = document.getElementById('brand-avatar');
  const topAv = document.getElementById('topbar-avatar');
  const topNm = document.getElementById('topbar-fullname');
  if (brandAv) brandAv.textContent = initials;
  if (topAv) topAv.textContent = initials;
  if (topNm) topNm.textContent = fullName;

  document.querySelectorAll('.admin-only').forEach(el => {
    el.classList.toggle('hidden', STATE.user.role !== 'admin');
  });
}

async function preloadCoverLogo() {
  if (STATE.coverLogoId) {
    const cached = await MediaCacheDB.get(STATE.coverLogoId);
    if (cached) {
      STATE.coverLogoDataUrl = cached;
      updateAdminLogoPreview(cached);
      return;
    }
    try {
      const res = await apiCall('getMediaBatch', { fileIds: [STATE.coverLogoId] }, true);
      if (res.items && res.items[STATE.coverLogoId]) {
        STATE.coverLogoDataUrl = res.items[STATE.coverLogoId];
        await MediaCacheDB.set(STATE.coverLogoId, STATE.coverLogoDataUrl);
        updateAdminLogoPreview(STATE.coverLogoDataUrl);
        return;
      }
    } catch (e) {}
  }
  try {
    const resp = await fetch('logo-unima.png');
    if (resp.ok) {
      const blob = await resp.blob();
      const dataUrl = await blobToDataUrl(blob);
      STATE.coverLogoDataUrl = dataUrl;
      updateAdminLogoPreview(dataUrl);
    }
  } catch (e) {}
}

function updateAdminLogoPreview(src) {
  const img = document.getElementById('admin-logo-preview');
  if (img && src) { img.src = src; img.style.display = 'block'; }
}

// ==================== NAVIGASI SPA & STEPPER ====================
function switchView(viewName, opts = {}) {
  const { skipRoute = false, replaceRoute = false } = opts;
  document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
  const target = document.getElementById('view-' + viewName);
  const btn = document.querySelector(`.nav-item[data-view="${viewName}"]`);
  if (target) target.classList.add('active');
  if (btn) btn.classList.add('active');

  const titles = {
    'buat-laporan': STATE.activeGroup ? 'Kegiatan — ' + (STATE.activeGroup.judulSk || STATE.activeGroup.nomorSk) : 'Buat Laporan Kegiatan',
    'daftar-laporan': 'Daftar Kelompok & Laporan Kegiatan',
    'admin-users': 'Kelola Akun & Unit Kerja (Admin)',
    'admin-logs': 'Log Aktivitas Sistem (Admin)',
    'ganti-password': 'Ganti Password Akun',
    'backup-data': 'Backup Data Kegiatan (Excel)'
  };
  document.getElementById('page-title').textContent = titles[viewName] || 'Laporan Kegiatan';
  document.getElementById('sidebar').classList.remove('open');

  if (viewName === 'daftar-laporan') {
    if (!skipRoute) {
      STATE.selectedReportGroupKey = null;
      STATE.selectedReportIds.clear();
      setPageMeta('Daftar Laporan', '#/daftar-laporan', replaceRoute);
    }
    renderDaftarLaporanView();
    loadGroupsList(true);
    loadReportsList(true);
 } else if (viewName === 'admin-users' && STATE.user && STATE.user.role === 'admin') {
    if (!skipRoute) setPageMeta('Kelola Akun & Unit', '#/kelola-akun', replaceRoute);
    loadUnitsList(true);
    loadUsersList(true);
  } else if (viewName === 'admin-logs' && STATE.user && STATE.user.role === 'admin') {
    if (!skipRoute) setPageMeta('Log Aktivitas', '#/log-aktivitas', replaceRoute);
    loadActivityLogs(false);
     } else if (viewName === 'backup-data' && STATE.user && STATE.user.role === 'admin') {
    if (!skipRoute) setPageMeta('Backup Data', '#/backup-data', replaceRoute);
    renderBackupDataView();
  } else if (viewName === 'ganti-password') {
    if (!skipRoute) setPageMeta('Ganti Password', '#/ganti-password', replaceRoute);
  } else if (viewName === 'buat-laporan' && !skipRoute) {
    const isStage2 = !document.getElementById('stage-activity-wrapper').classList.contains('hidden');
    showStage(isStage2 ? 2 : 1, replaceRoute);
  }
}

function showStage(stageNum, replaceRoute = false, updateMeta = true) {
  const s1 = document.getElementById('stage-group-wrapper');
  const s2 = document.getElementById('stage-activity-wrapper');
  const p1 = document.getElementById('step-pill-1');
  const p2 = document.getElementById('step-pill-2');
  const isBuatActive = document.getElementById('view-buat-laporan')?.classList.contains('active');

  if (stageNum === 1) {
    s1.classList.remove('hidden');
    s2.classList.add('hidden');
    p1.classList.add('active');
    p2.classList.remove('active');
    document.getElementById('page-title').textContent = 'Buat Laporan — Pilih / Buat Kelompok';
    if (isBuatActive && updateMeta) {
      const grpEditId = document.getElementById('grp-id')?.value;
      const grpJudul = document.getElementById('grp-judul-sk')?.value.trim();
      if (grpEditId) {
        setPageMeta(
          `Edit Kelompok: ${grpJudul || grpEditId}`,
          `#/buat-laporan/edit-kelompok/${encodeURIComponent(grpEditId)}/${slugifyPathPart(grpJudul)}`,
          replaceRoute
        );
      } else {
        setPageMeta('Buat Laporan', '#/buat-laporan', replaceRoute);
      }
    }
  } else {
    s1.classList.add('hidden');
    s2.classList.remove('hidden');
    p1.classList.remove('active');
    p2.classList.add('active');
    const grpName = STATE.activeGroup ? (STATE.activeGroup.judulSk || STATE.activeGroup.nomorSk) : '';
    document.getElementById('page-title').textContent = grpName
      ? 'Kegiatan — ' + grpName
      : 'Buat Laporan Kegiatan';
    if (isBuatActive && updateMeta) {
      const repId = document.getElementById('rep-id')?.value;
      const repJudul = document.getElementById('rep-judul-laporan')?.value.trim();
      if (repId) {
        setPageMeta(
          `Edit: ${repJudul || 'Kegiatan'}`,
          `#/buat-laporan/kegiatan/${encodeURIComponent(repId)}/${slugifyPathPart(repJudul)}`,
          replaceRoute
        );
      } else if (STATE.activeGroup && STATE.activeGroup.id) {
        setPageMeta(
          `Kegiatan Baru — ${grpName}`,
          `#/buat-laporan/kelompok/${encodeURIComponent(STATE.activeGroup.id)}/${slugifyPathPart(grpName)}`,
          replaceRoute
        );
      } else {
        setPageMeta('Kegiatan Baru', '#/buat-laporan/kegiatan-baru', replaceRoute);
      }
    }
  }
}

// ==================== UNIT KERJA & PANEL BERBAGI ADMIN ====================
async function loadUnitsList(silent = false) {
  try {
    const res = await apiCall('listUnits', {}, silent);
    STATE.unitsCache = (res.units || []).filter(u => u.namaUnit && normKey(u.namaUnit) !== 'administrator pusat');
    populateUnitDropdowns();
    renderAdminUnitsList();
    renderSharePanels();
  } catch (e) {}
}

function populateUnitDropdowns() {
  const units = (STATE.unitsCache || [])
    .map(u => String(u.namaUnit || '').trim())
    .filter(u => u && normKey(u) !== 'administrator pusat');

  // Dropdown Unit Kerja pada Form Kelompok (hanya tampil untuk Admin)
  const grpSel = document.getElementById('grp-unit-kerja');
  if (grpSel) {
    const prev = grpSel.value;
    grpSel.innerHTML = '<option value="">-- Tanpa Unit Kerja Spesifik (Opsional) --</option>' +
      units.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');
    if (STATE.user && STATE.user.role === 'admin' && prev && units.includes(prev)) {
      grpSel.value = prev;
    }
  }

  // Dropdown Unit Kerja pada Form Tambah User Admin
  const userSel = document.getElementById('new-u-unit');
  if (userSel) {
    const prevU = userSel.value;
    userSel.innerHTML = '<option value="">-- Pilih Unit Kerja --</option>' +
      units.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');
    if (prevU && units.includes(prevU)) userSel.value = prevU;
  }
  window.toggleAddUserUnitField();
   populateDaftarUnitFilter();
}

window.toggleAddUserUnitField = function () {
  const roleSel = document.getElementById('new-u-role');
  const unitGroup = document.getElementById('new-u-unit-group');
  const unitSel = document.getElementById('new-u-unit');
  if (!roleSel || !unitGroup || !unitSel) return;
  const isAdmin = roleSel.value === 'admin';
  unitGroup.classList.toggle('hidden', isAdmin);
  unitSel.required = !isAdmin;
  if (isAdmin) unitSel.value = '';
};

function renderAdminUnitsList() {
  const box = document.getElementById('units-list-box');
  if (!box) return;
  if (!STATE.unitsCache.length) {
    box.innerHTML = '<small class="muted">Belum ada daftar unit kerja.</small>';
    return;
  }
  box.innerHTML = '';
  STATE.unitsCache.forEach(u => {
    const pill = document.createElement('div');
    pill.className = 'unit-pill-item';
    const span = document.createElement('span');
    span.textContent = '🏢 ' + u.namaUnit;
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-xs btn-del';
    delBtn.textContent = '✕';
    delBtn.onclick = () => window.adminDeleteUnit(u.id);
    pill.appendChild(span);
    pill.appendChild(delBtn);
    box.appendChild(pill);
  });
}

window.submitAddUnit = async function (e) {
  if (e && e.preventDefault) e.preventDefault();
  const inp = document.getElementById('new-unit-name');
  const namaUnit = inp ? inp.value.trim() : '';
  if (!namaUnit) {
    showToast('Masukkan nama Unit Kerja terlebih dahulu.', 'warn');
    return false;
  }
  setLoading(true, 'Menambahkan Unit Kerja...');
  try {
    const res = await apiCall('addUnit', { namaUnit });
    showToast(res.message || 'Unit Kerja berhasil ditambahkan.', 'success');
    inp.value = '';
    await loadUnitsList(true);
  } catch (err) {} finally {
    setLoading(false);
  }
  return false;
};

window.adminDeleteUnit = async function (id) {
  if (!confirm('Hapus Unit Kerja ini dari daftar master?')) return;
  setLoading(true, 'Menghapus Unit Kerja...');
  try {
    const res = await apiCall('deleteUnit', { id });
    showToast(res.message, 'success');
    await loadUnitsList(true);
  } catch (e) {} finally { setLoading(false); }
};

function renderSharePanels(selectedGrpUnits = null, selectedGrpUsers = null, selectedRepUnits = null, selectedRepUsers = null) {
  if (!STATE.user || STATE.user.role !== 'admin') return;

  const buildUnitChecks = (containerId, checkedArr) => {
    const el = document.getElementById(containerId);
    if (!el) return;
    const set = new Set((checkedArr || []).map(normKey));
    const items = [{ key: '__ALL__', label: '🌐 Semua Unit Kerja' }]
      .concat(STATE.unitsCache.map(u => ({ key: u.namaUnit, label: u.namaUnit })));
    el.innerHTML = items.map(it => `
      <label class="check-pill">
        <input type="checkbox" value="${escapeHtml(it.key)}" ${set.has(normKey(it.key)) ? 'checked' : ''}>
        <span>${escapeHtml(it.label)}</span>
      </label>
    `).join('');
  };

  const buildUserChecks = (containerId, checkedArr) => {
    const el = document.getElementById(containerId);
    if (!el) return;
    const set = new Set((checkedArr || []).map(normKey));
    const nonAdminUsers = (STATE.usersCache || []).filter(u => u.status === 'active' && u.role !== 'admin');
    if (!nonAdminUsers.length) {
      el.innerHTML = '<small class="muted">Belum ada akun user aktif.</small>';
      return;
    }
    el.innerHTML = nonAdminUsers.map(u => `
      <label class="check-pill">
        <input type="checkbox" value="${escapeHtml(u.username)}" ${set.has(normKey(u.username)) ? 'checked' : ''}>
        <span>${escapeHtml(u.namaLengkap)} (${escapeHtml(u.unitKerja || u.username)})</span>
      </label>
    `).join('');
  };

  if (selectedGrpUnits !== null || !document.querySelector('#grp-share-units input')) buildUnitChecks('grp-share-units', selectedGrpUnits || []);
  if (selectedGrpUsers !== null || !document.querySelector('#grp-share-users input')) buildUserChecks('grp-share-users', selectedGrpUsers || []);
  if (selectedRepUnits !== null || !document.querySelector('#rep-share-units input')) buildUnitChecks('rep-share-units', selectedRepUnits || []);
  if (selectedRepUsers !== null || !document.querySelector('#rep-share-users input')) buildUserChecks('rep-share-users', selectedRepUsers || []);
}

function getCheckedValues(containerId) {
  const out = [];
  document.querySelectorAll(`#${containerId} input[type="checkbox"]:checked`).forEach(cb => out.push(cb.value));
  return out;
}

// ==================== KELOMPOK LAPORAN (TAHAP 1) ====================
async function loadGroupsList(silent = false) {
  try {
    const res = await apiCall('listGroups', {}, silent);
    STATE.groupsCache = sortGroupsOldestFirst(res.groups || []);
     populateYearSelectors();
     populateDaftarUnitFilter();
    renderGroupCards();
    populateGroupBayarDropdown();
    renderDaftarLaporanView();
  } catch (e) {}
}

function renderGroupCards() {
  const grid = document.getElementById('group-cards-grid');
  if (!grid) return;
  const sortedGroups = sortGroupsOldestFirst(STATE.groupsCache)
    .filter(g => getGroupYear(g) === STATE.selectedYear);
  if (!sortedGroups.length) {
    grid.innerHTML = `<div class="muted center" style="grid-column:1/-1;padding:18px;">Belum ada kelompok laporan untuk tahun ${escapeHtml(STATE.selectedYear)}. Klik tombol <b>+ Buat Kelompok Baru</b> di atas atau pilih tahun lain.</div>`;
    return;
  }
  grid.innerHTML = '';
  sortedGroups.forEach((g, idx) => {
    const repCount = STATE.reportsCache.filter(r =>
      (r.groupId && r.groupId === g.id) || (g.nomorSk && normKey(r.nomorSk) === normKey(g.nomorSk))
    ).length;
    const cleanUnit = normKey(g.unitKerja) === 'administrator pusat' ? '' : (g.unitKerja || '');
    const unitInfo = (STATE.user && STATE.user.role === 'admin' && cleanUnit)
      ? `<div><b>Unit:</b> ${escapeHtml(cleanUnit)}</div>` : '';
    const isLocked = !!g.groupLocked;
    const canModify = g.canModifyGroup !== false;
    const canManageLock = !!g.canManageGroupLock;
    const lockBadge = isLocked ? `<span class="badge badge-warn">🔒 Dikunci</span>` : '';

    const card = document.createElement('div');
    card.className = 'group-card' + (isLocked ? ' group-card-locked' : '');
    card.innerHTML = `
      <div class="group-card-top">
        <span class="badge badge-blue">#${idx + 1} • ${repCount} Kegiatan</span>
        <span class="badge badge-green">${g.pesertaCount || (g.peserta || []).length} Peserta</span>
        ${lockBadge}
      </div>
      <h4>${escapeHtml(g.judulSk || '(Tanpa Judul SK)')}</h4>
      <div class="group-card-meta">
        <div><b>No. SK:</b> ${escapeHtml(g.nomorSk || '-')}</div>
        <div><b>Tgl SK:</b> ${escapeHtml(formatTanggalIndo(g.tanggalSk, false) || '-')}</div>
        ${unitInfo}
      </div>
      <div class="group-card-actions"></div>
    `;
    const act = card.querySelector('.group-card-actions');

    if (canModify) {
      const bOpen = document.createElement('button');
      bOpen.type = 'button';
      bOpen.className = 'btn btn-primary btn-sm';
      bOpen.textContent = 'Buka / Tambah Kegiatan ➜';
      bOpen.onclick = () => window.selectGroupById(g.id);

      const bEdit = document.createElement('button');
      bEdit.type = 'button';
      bEdit.className = 'btn btn-outline btn-xs';
      bEdit.textContent = 'Edit';
      bEdit.onclick = () => window.editGroupById(g.id);

      const bSync = document.createElement('button');
      bSync.type = 'button';
      bSync.className = 'btn btn-outline btn-xs';
      bSync.textContent = '🔄 Sinkron Data SK';
      bSync.title = 'Sinkronkan Judul SK, Nomor SK & Tanggal SK kelompok ini ke seluruh kegiatan di dalamnya';
      bSync.onclick = () => window.syncGroupSkById(g.id);

      const bDel = document.createElement('button');
      bDel.type = 'button';
      bDel.className = 'btn btn-del btn-xs';
      bDel.textContent = 'Hapus';
      bDel.onclick = () => window.deleteGroupById(g.id);

      act.append(bOpen, bEdit, bSync, bDel);
    } else {
      const bPrintOnly = document.createElement('button');
      bPrintOnly.type = 'button';
      bPrintOnly.className = 'btn btn-outline btn-sm';
      bPrintOnly.textContent = '👁️ Buka & Cetak di Daftar Laporan';
      bPrintOnly.onclick = () => {
        switchView('daftar-laporan', { skipRoute: true });
        window.openReportGroupDetail('GRP:' + g.id);
      };
      act.appendChild(bPrintOnly);
    }

    if (canManageLock) {
      const bLock = document.createElement('button');
      bLock.type = 'button';
      bLock.className = isLocked ? 'btn btn-warn btn-xs' : 'btn btn-outline btn-xs';
      bLock.textContent = isLocked ? '🔓 Buka Kunci' : '🔒 Kunci';
      bLock.onclick = () => window.toggleGroupLockById(g.id);
      act.appendChild(bLock);
    }

    grid.appendChild(card);
  });
}
function openGroupFormCard() {
  const card = document.getElementById('group-form-card');
  if (card) card.classList.remove('hidden');
}

function closeGroupFormCard() {
  const card = document.getElementById('group-form-card');
  if (card) card.classList.add('hidden');
}

window.toggleGroupLockById = async function (groupId) {
  if (!groupId) return;
  const grp = (STATE.groupsCache || []).find(g => g.id === groupId);
  const currentlyLocked = !!(grp && grp.groupLocked);
  const confirmMsg = currentlyLocked
    ? 'Buka kunci kelompok ini agar pengguna lain dalam unit kerja dapat menambah atau mengubah data kembali?'
    : 'Kunci kelompok ini?\n\nSetelah dikunci, pengguna lain tidak dapat mengedit/menghapus kelompok, menambah kegiatan, maupun mengubah peserta/kegiatan di dalamnya (hanya dapat membuka dan mencetak dokumen).';
  if (!confirm(confirmMsg)) return;

  setLoading(true, currentlyLocked ? 'Membuka kunci kelompok...' : 'Mengunci kelompok...');
  try {
    const res = await apiCall('toggleGroupLock', { id: groupId, groupLocked: !currentlyLocked });
    showToast(res.message || 'Status kunci kelompok diperbarui.', 'success');
    await Promise.all([loadGroupsList(true), loadReportsList(true)]);
  } catch (e) {} finally {
    setLoading(false);
  }
};

function resetGroupForm(keepOpen = false) {
  document.getElementById('group-form').reset();
  document.getElementById('grp-id').value = '';
   const syncWrap = document.getElementById('grp-sync-peserta-order-wrap');
  if (syncWrap) syncWrap.classList.add('hidden');
  STATE.editGroupReturnTo = null;
  document.getElementById('group-form-title').textContent = '✨ Buat Kelompok Laporan Baru';
  const saveBtn = document.getElementById('btn-save-group');
  if (saveBtn) saveBtn.textContent = '💾 Simpan Kelompok & Lanjut Isi Kegiatan ➜';
  populateUnitDropdowns();
  document.getElementById('grp-peserta-tbody').innerHTML = '';
  STATE.grpSkMedia = [];
  renderMediaList('grp-sk');
  window.addGroupPesertaRow();
  renderSharePanels([], [], null, null);
  if (!keepOpen) closeGroupFormCard();
}

window.addGroupPesertaRow = function (p = {}) {
  const tbody = document.getElementById('grp-peserta-tbody');
  const defaultNominal = parseNumberFormatted(document.getElementById('grp-nominal-default').value) || '';
  appendPesertaRowToTbody(tbody, p, defaultNominal);
};

function enableTableRowDragSort(tbody, onSorted = null) {
  if (!tbody || tbody.dataset.dragSortBound) return;
  tbody.dataset.dragSortBound = '1';
  let draggedRow = null;

  tbody.addEventListener('dragstart', (e) => {
    const tr = e.target.closest('tr');
    if (!tr || tr.parentElement !== tbody) return;
    draggedRow = tr;
    tr.classList.add('row-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', 'row');
    }
  });

  tbody.addEventListener('dragover', (e) => {
    if (!draggedRow) return;
    const targetTr = e.target.closest('tr');
    if (!targetTr || targetTr === draggedRow || targetTr.parentElement !== tbody) return;
    e.preventDefault();
    const rect = targetTr.getBoundingClientRect();
    const insertAfter = (e.clientY - rect.top) > (rect.height / 2);
    if (insertAfter) tbody.insertBefore(draggedRow, targetTr.nextElementSibling);
    else tbody.insertBefore(draggedRow, targetTr);
  });

  const finishDrag = () => {
    if (!draggedRow) return;
    draggedRow.classList.remove('row-dragging');
    draggedRow.draggable = false;
    draggedRow = null;
    renumberTbody(tbody);
    if (onSorted) onSorted();
  };

  tbody.addEventListener('drop', (e) => {
    if (!draggedRow) return;
    e.preventDefault();
    finishDrag();
  });
  tbody.addEventListener('dragend', finishDrag);
}

function bindRowDragHandle(tr) {
  const handle = tr.querySelector('.drag-handle');
  if (!handle) return;
  handle.addEventListener('mousedown', () => { tr.draggable = true; });
  handle.addEventListener('mouseup', () => { tr.draggable = false; });
}

function appendPesertaRowToTbody(tbody, p = {}, defaultNominal = '') {
  enableTableRowDragSort(tbody);
  const tr = document.createElement('tr');
  const dlId = 'gol-dl-' + Math.random().toString(36).slice(2, 8);
  const opts = GOLONGAN_OPTIONS.map(g => `<option value="${g}">`).join('');
  const initGol = String(p.golongan || '').trim();
  const initPangkat = initGol ? getPangkatByGolongan(initGol) : '';
  const hasSatuan = p.satuan !== undefined && p.satuan !== '' && parseNumberFormatted(p.satuan) > 0;
  const initSatuan = hasSatuan
    ? formatNumberInputVal(p.satuan)
    : (parseNumberFormatted(defaultNominal) > 0 ? formatNumberInputVal(defaultNominal) : '');

  tr.innerHTML = `
    <td class="p-no center">
      <div class="row-no-wrap">
        <span class="drag-handle" title="Tarik untuk mengubah urutan">⋮⋮</span>
        <span class="p-no-num"></span>
      </div>
    </td>
    <td><input type="text" class="p-nama" placeholder="Nama lengkap & gelar" value="${escapeHtml(p.nama || '')}"></td>
    <td><input type="text" class="p-jabatan" placeholder="Mis: Ketua / Anggota" value="${escapeHtml(p.jabatan || '')}"></td>
    <td>
      <input type="text" class="p-golongan" list="${dlId}" placeholder="Mis: IV/a" value="${escapeHtml(initGol)}">
      <datalist id="${dlId}">${opts}</datalist>
    </td>
    <td><input type="text" class="p-pangkat" placeholder="Otomatis dari Golongan" value="${escapeHtml(initPangkat)}" readonly tabindex="-1" style="background:#f1f5f9;color:#334155;cursor:not-allowed;"></td>
    <td><input type="text" inputmode="numeric" class="p-satuan" placeholder="Rp" value="${escapeHtml(initSatuan)}"></td>
    <td class="p-tax center"><span class="badge badge-blue">0%</span></td>
    <td class="center">
      <div class="row-order-actions">
        <button type="button" class="btn-xs btn-outline p-up" title="Geser ke Atas">↑</button>
        <button type="button" class="btn-xs btn-outline p-dn" title="Geser ke Bawah">↓</button>
        <button type="button" class="btn-del" style="padding:4px 7px;" title="Hapus">✕</button>
      </div>
    </td>
  `;

  const golInp = tr.querySelector('.p-golongan');
  const pangkatInp = tr.querySelector('.p-pangkat');
  const satuanInp = tr.querySelector('.p-satuan');
  bindRupiahInput(satuanInp);
  bindRowDragHandle(tr);

  const syncGolonganAndTax = () => {
    const golVal = golInp.value.trim();
    pangkatInp.value = getPangkatByGolongan(golVal);
    const rate = getTaxRate(pangkatInp.value, golVal);
    const pct = Math.round(rate * 100);
    const b = tr.querySelector('.p-tax span');
    b.textContent = pct + '%';
    b.className = 'badge ' + (pct === 15 ? 'badge-red' : pct === 5 ? 'badge-blue' : 'badge-green');
  };

  golInp.addEventListener('input', syncGolonganAndTax);
  golInp.addEventListener('change', syncGolonganAndTax);
  tr.querySelector('.p-up').onclick = () => {
    if (tr.previousElementSibling) {
      tbody.insertBefore(tr, tr.previousElementSibling);
      renumberTbody(tbody);
    }
  };
  tr.querySelector('.p-dn').onclick = () => {
    if (tr.nextElementSibling) {
      tbody.insertBefore(tr.nextElementSibling, tr);
      renumberTbody(tbody);
    }
  };
  tr.querySelector('.btn-del').onclick = () => { tr.remove(); renumberTbody(tbody); };
  tbody.appendChild(tr);
  syncGolonganAndTax();
  renumberTbody(tbody);
}

function renumberTbody(tbody) {
  const rows = Array.from(tbody.querySelectorAll('tr'));
  rows.forEach((tr, i) => {
    const numSpan = tr.querySelector('.p-no-num');
    if (numSpan) numSpan.textContent = i + 1;
    else {
      const c = tr.querySelector('.p-no');
      if (c) c.textContent = i + 1;
    }
    const btnUp = tr.querySelector('.p-up');
    const btnDn = tr.querySelector('.p-dn');
    if (btnUp) btnUp.disabled = (i === 0);
    if (btnDn) btnDn.disabled = (i === rows.length - 1);
  });
}

function collectPesertaFromTbody(tbodyId) {
  const peserta = [];
  document.querySelectorAll(`#${tbodyId} tr`).forEach(tr => {
    const nama = tr.querySelector('.p-nama').value.trim();
    const jabatan = tr.querySelector('.p-jabatan').value.trim();
    const pangkat = tr.querySelector('.p-pangkat').value.trim();
    const golongan = tr.querySelector('.p-golongan').value.trim();
    const satuan = parseNumberFormatted(tr.querySelector('.p-satuan').value);
    if (nama) peserta.push({ nama, jabatan, pangkat, golongan, satuan });
  });
  return peserta;
}

// ==================== UPLOAD & TEMPLATE EXCEL PESERTA KELOMPOK ====================
function extractExcelCellText(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if (Array.isArray(val.richText)) return val.richText.map(r => r.text || '').join('').trim();
    if (val.result !== undefined && val.result !== null) return String(val.result).trim();
    if (val.text !== undefined) return String(val.text).trim();
  }
  return String(val).trim();
}

function parseRupiahCell(val) {
  if (typeof val === 'number' && !isNaN(val)) return Math.round(val);
  if (val && typeof val === 'object' && typeof val.result === 'number' && !isNaN(val.result)) {
    return Math.round(val.result);
  }
  const s = extractExcelCellText(val).replace(/[.,]00\s*$/, '');
  const digits = s.replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

function splitPangkatGolongan(rawStr) {
  const text = String(rawStr || '').trim();
  if (!text) return { pangkat: '', golongan: '' };

  const m = text.match(/(?:^|[\s,\(\/\-\n])((?:IV|III|II|I)\s*\/\s*[a-eA-E]|PPPK|HONORER|NON[\s-]?PNS)\b/i);
  if (m) {
    let gol = m[1].replace(/\s+/g, '');
    if (/^(IV|III|II|I)\/[a-eA-E]$/.test(gol)) {
      const [rom, ltr] = gol.split('/');
      gol = rom.toUpperCase() + '/' + ltr.toLowerCase();
    } else if (/^pppk$/i.test(gol)) {
      gol = 'PPPK';
    } else if (/^honorer$/i.test(gol)) {
      gol = 'Honorer';
    }
    const pangkat = text
      .replace(m[0], ' ')
      .replace(/[\(\)\n\r]+/g, ' ')
      .replace(/^[\s,\/\-]+|[\s,\/\-]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return { pangkat, golongan: gol };
  }

  const lines = text.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  if (lines.length >= 2) return { pangkat: lines[0], golongan: lines[1] };
  return { pangkat: text, golongan: '' };
}

async function downloadGroupPesertaTemplate() {
  if (!window.ExcelJS) return showToast('Library Excel belum termuat. Refresh halaman.', 'error');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Peserta');
  ws.columns = [
    { header: 'No', width: 6 },
    { header: 'Nama Peserta', width: 34 },
    { header: 'Jabatan', width: 22 },
    { header: 'Golongan', width: 15 }
  ];
  const thin = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
  const head = ws.getRow(1);
  head.height = 24;
  head.eachCell(c => {
    c.font = { bold: true };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    c.border = thin;
  });

  const samples = [
    [1, 'Dr. Contoh : Nama Pertama, M.Pd', 'Ketua', 'IV/a'],
    [2, 'Contoh : Nama Kedua, S.Kom', 'Anggota', 'III/c'],
    [3, 'Contoh : Nama Ketiga', 'Anggota', 'Kosongkan Jika PPPK/Pegawai BLU']
  ];
  samples.forEach(rowVals => {
    const r = ws.addRow(rowVals);
    r.eachCell((c, idx) => {
      c.border = thin;
      if (idx === 1 || idx === 4) c.alignment = { horizontal: 'center' };
    });
  });

  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(
    new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'Template_Peserta_Kelompok.xlsx'
  );
  showToast('Template Excel peserta berhasil diunduh.', 'success');
}

async function handleGroupPesertaExcelUpload(file) {
  if (!file) return;
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    showToast('Gunakan file Excel berformat .xlsx (simpan ulang sebagai Excel Workbook .xlsx).', 'warn');
    document.getElementById('input-grp-peserta-excel').value = '';
    return;
  }
  if (!window.ExcelJS) {
    showToast('Library Excel belum termuat. Refresh halaman.', 'error');
    return;
  }

  setLoading(true, 'Membaca daftar peserta dari file Excel...');
  try {
    const buf = await file.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.worksheets[0];
    if (!ws) throw new Error('Worksheet Excel kosong.');

    // 1. Cari baris header otomatis (cek 15 baris pertama)
    let headerRowIdx = -1;
    let colMap = { nama: -1, jabatan: -1, golongan: -1, pangkatGol: -1 };

    const maxScan = Math.min(15, ws.rowCount);
    for (let r = 1; r <= maxScan; r++) {
      const row = ws.getRow(r);
      const found = { nama: -1, jabatan: -1, golongan: -1, pangkatGol: -1 };
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        const h = extractExcelCellText(cell.value).toLowerCase().replace(/\s+/g, ' ');
        if (!h) return;
        if (found.nama === -1 && /\bnama\b/.test(h)) found.nama = colNumber;
        else if (found.jabatan === -1 && /jabatan|peran|tugas/.test(h)) found.jabatan = colNumber;
        else if (found.pangkatGol === -1 && /pangkat.*gol|gol.*pangkat/.test(h)) found.pangkatGol = colNumber;
        else if (found.golongan === -1 && /golongan|\bgol\b/.test(h)) found.golongan = colNumber;
      });
      if (found.nama !== -1) {
        headerRowIdx = r;
        colMap = found;
        break;
      }
    }

    // Fallback jika file Excel tidak memiliki baris header (No | Nama | Jabatan | Golongan)
    let startDataRow = headerRowIdx + 1;
    if (headerRowIdx === -1) {
      startDataRow = 1;
      const firstRow = ws.getRow(1);
      const c1 = extractExcelCellText(firstRow.getCell(1).value);
      const hasNoCol = /^\d+\.?$/.test(c1);
      colMap = hasNoCol
        ? { nama: 2, jabatan: 3, golongan: 4, pangkatGol: -1 }
        : { nama: 1, jabatan: 2, golongan: 3, pangkatGol: -1 };
    }

    const defaultNominal = parseNumberFormatted(document.getElementById('grp-nominal-default')?.value);
    const imported = [];

    for (let r = startDataRow; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const nama = colMap.nama > 0 ? extractExcelCellText(row.getCell(colMap.nama).value) : '';
      if (!nama) continue;
      if (/^(total|jumlah|setuju dibayar|lunas dibayar|pejabat pembuat|bendahara|nip\.|no\.?)$/i.test(nama)) break;

      const jabatan = colMap.jabatan > 0 ? extractExcelCellText(row.getCell(colMap.jabatan).value) : '';
      let golongan = colMap.golongan > 0 ? extractExcelCellText(row.getCell(colMap.golongan).value) : '';

      if (!golongan && colMap.pangkatGol > 0) {
        const pg = splitPangkatGolongan(extractExcelCellText(row.getCell(colMap.pangkatGol).value));
        golongan = pg.golongan;
      }

      const pangkat = golongan ? getPangkatByGolongan(golongan) : '';
      imported.push({ nama, jabatan, pangkat, golongan, satuan: defaultNominal || '' });
    }

    if (!imported.length) {
      throw new Error('Tidak ditemukan data peserta yang valid. Pastikan ada kolom "Nama" / gunakan Template Excel.');
    }

    const tbody = document.getElementById('grp-peserta-tbody');
    const existing = collectPesertaFromTbody('grp-peserta-tbody');
    if (existing.length > 0) {
      const replaceAll = confirm(
        `Terbaca ${imported.length} peserta dari Excel.\n\n` +
        `Klik OK untuk MENGGANTI seluruh daftar peserta saat ini (${existing.length} orang).\n` +
        `Klik Cancel untuk MENAMBAHKAN ke bawah daftar peserta yang sudah ada.`
      );
      if (replaceAll) tbody.innerHTML = '';
    } else {
      tbody.innerHTML = '';
    }

    imported.forEach(p => window.addGroupPesertaRow(p));
    showToast(`Berhasil mengimpor ${imported.length} peserta dari Excel!`, 'success');
  } catch (err) {
    showToast('Gagal membaca Excel: ' + err.message, 'error');
  } finally {
    setLoading(false);
    document.getElementById('input-grp-peserta-excel').value = '';
  }
}

window.editGroupById = async function (id, returnTo = null, replaceRoute = false) {
  setLoading(true, 'Memuat data kelompok...');
  try {
    const res = await apiCall('getGroup', { id });
    const g = res.group;
    if (g.canModifyGroup === false) {
      showToast('Kelompok ini sedang dikunci oleh pembuat kelompok dan tidak dapat diedit.', 'warn');
      return;
    }
    resetGroupForm(true);
    openGroupFormCard();
    STATE.editGroupReturnTo = returnTo;
    document.getElementById('grp-id').value = g.id || '';
     const syncWrap = document.getElementById('grp-sync-peserta-order-wrap');
    const syncCb = document.getElementById('grp-sync-peserta-order');
    if (syncWrap) syncWrap.classList.remove('hidden');
    if (syncCb) syncCb.checked = true;
    document.getElementById('group-form-title').textContent = '✏️ Edit Kelompok: ' + (g.judulSk || g.nomorSk);
    const saveBtn = document.getElementById('btn-save-group');
    if (saveBtn) {
      saveBtn.textContent = (returnTo === 'daftar-laporan')
        ? '💾 Simpan Perubahan & Kembali ke Daftar Laporan'
        : '💾 Simpan Kelompok & Lanjut Isi Kegiatan ➜';
    }
    const uSel = document.getElementById('grp-unit-kerja');
    const cleanUnit = normKey(g.unitKerja) === 'administrator pusat' ? '' : (g.unitKerja || '');
    if (uSel && STATE.user && STATE.user.role === 'admin') {
      if (cleanUnit && !Array.from(uSel.options).some(o => o.value === cleanUnit)) {
        const opt = document.createElement('option');
        opt.value = cleanUnit;
        opt.textContent = cleanUnit;
        uSel.appendChild(opt);
      }
      uSel.value = cleanUnit;
    }
    document.getElementById('grp-judul-sk').value = g.judulSk || '';
    document.getElementById('grp-nomor-sk').value = g.nomorSk || '';
    document.getElementById('grp-tanggal-sk').value = normalizeIsoDate(g.tanggalSk);
    document.getElementById('grp-nominal-default').value = g.nominalDefault ? formatNumberInputVal(g.nominalDefault) : '';
    document.getElementById('grp-nama-ppk').value = g.namaPpk || '';
    document.getElementById('grp-nip-ppk').value = g.nipPpk || '';
    document.getElementById('grp-nama-bendahara').value = g.namaBendahara || '';
    document.getElementById('grp-nip-bendahara').value = g.nipBendahara || '';

    const tb = document.getElementById('grp-peserta-tbody');
    tb.innerHTML = '';
    if ((g.peserta || []).length) g.peserta.forEach(p => window.addGroupPesertaRow(p));
    else window.addGroupPesertaRow();

    STATE.grpSkMedia = (g.skFiles || []).map(f => ({ fileId: f.fileId, name: f.name, dataUrl: '' }));
    renderSharePanels(g.sharedUnits || [], g.sharedUsers || [], null, null);
    switchView('buat-laporan', { skipRoute: true });
     showStage(1, replaceRoute);
    document.getElementById('group-form-card').scrollIntoView({ behavior: 'smooth' });
    await ensureMediaDataUrls(STATE.grpSkMedia);
    renderMediaList('grp-sk');
  } catch (e) {} finally {
    setLoading(false);
  }
};

window.deleteGroupById = async function (id) {
  const grp = (STATE.groupsCache || []).find(g => g.id === id);
  const grpName = grp ? (grp.judulSk || grp.nomorSk || id) : id;
  const relatedReports = (STATE.reportsCache || []).filter(r =>
    (r.groupId && r.groupId === id) || (!r.groupId && grp && grp.nomorSk && normKey(r.nomorSk) === normKey(grp.nomorSk))
  );
  const confirmMsg = relatedReports.length > 0
    ? `Hapus kelompok "${grpName}" BESERTA seluruh ${relatedReports.length} kegiatan di dalamnya secara permanen?\n\n(Jika tidak ingin menghapus kegiatannya, klik Cancel lalu pindahkan kegiatan ke kelompok lain terlebih dahulu di menu Daftar Laporan.)`
    : `Hapus kelompok laporan "${grpName}"?`;
  if (!confirm(confirmMsg)) return;

  setLoading(true, relatedReports.length > 0 ? `Menghapus kelompok & ${relatedReports.length} kegiatan...` : 'Menghapus kelompok...');
  try {
    const res = await apiCall('deleteGroup', { id, deleteReports: true });
    if (STATE.activeGroup && STATE.activeGroup.id === id) STATE.activeGroup = null;
    if (STATE.selectedReportGroupKey === 'GRP:' + id) STATE.selectedReportGroupKey = null;
    STATE.selectedReportIds.clear();
    showToast(res.message || 'Kelompok berhasil dihapus.', 'success');
    await Promise.all([loadGroupsList(true), loadReportsList(true)]);
  } catch (e) {} finally {
    setLoading(false);
  }
};

window.deleteOrphanGroupReports = async function (groupKey) {
  const grp = buildReportGroupsSummary().find(g => g.key === groupKey);
  if (!grp || !grp.reports.length) return;
  const editableIds = grp.reports.filter(r => r.canEdit !== false).map(r => r.id);
  if (!editableIds.length) {
    return showToast('Tidak ada kegiatan yang dapat dihapus pada kelompok ini (periksa izin akses / kunci).', 'warn');
  }
  const grpName = grp.judulSk || grp.nomorSk || 'Kelompok';
  if (!confirm(`Hapus permanen sisa ${editableIds.length} kegiatan dari kelompok terhapus "${grpName}" agar tidak muncul lagi di Daftar Laporan?`)) return;

  setLoading(true, `Menghapus ${editableIds.length} kegiatan...`);
  try {
    const res = await apiCall('deleteReportsBatch', { ids: editableIds });
    if (STATE.selectedReportGroupKey === groupKey) STATE.selectedReportGroupKey = null;
    STATE.selectedReportIds.clear();
    showToast(res.message || 'Kelompok sisa berhasil dibersihkan.', 'success');
    await Promise.all([loadGroupsList(true), loadReportsList(true)]);
  } catch (e) {} finally {
    setLoading(false);
  }
};
window.syncGroupSkById = async function (groupId) {
  if (!groupId) return;
  const grp = (STATE.groupsCache || []).find(g => g.id === groupId);
  const judulSk = grp ? (grp.judulSk || '-') : '-';
  const nomorSk = grp ? (grp.nomorSk || '-') : '-';
  const tglSk = grp && grp.tanggalSk ? formatTanggalIndo(grp.tanggalSk, false) : '-';

  const confirmMsg =
    `Sinkronkan Data SK kelompok ini ke seluruh kegiatan di dalamnya?\n\n` +
    `• Judul SK : ${judulSk}\n` +
    `• Nomor SK : ${nomorSk}\n` +
    `• Tanggal SK : ${tglSk}\n\n` +
    `Judul SK, Nomor SK & Tanggal SK pada seluruh kegiatan dan Daftar Bayar dalam kelompok ini akan otomatis diperbarui.`;
  if (!confirm(confirmMsg)) return;

  setLoading(true, 'Menyinkronkan data SK ke seluruh kegiatan dalam kelompok...');
  try {
    const res = await apiCall('syncGroupSkData', { id: groupId });
    if (STATE.activeGroup && STATE.activeGroup.id === groupId) {
      STATE.activeGroup.nomorSk = res.nomorSk;
      STATE.activeGroup.judulSk = res.judulSk;
      STATE.activeGroup.tanggalSk = res.tanggalSk;
      const inpNo = document.getElementById('rep-nomor-sk');
      const inpTgl = document.getElementById('rep-tanggal-sk');
      const inpJdl = document.getElementById('rep-judul-sk');
      if (inpNo) inpNo.value = res.nomorSk || '';
      if (inpTgl) inpTgl.value = normalizeIsoDate(res.tanggalSk);
      if (inpJdl) inpJdl.value = res.judulSk || '';
    }
    showToast(res.message || 'Data SK berhasil disinkronkan.', 'success');
    await Promise.all([loadGroupsList(true), loadReportsList(true)]);
  } catch (e) {} finally {
    setLoading(false);
  }
};
window.selectGroupById = async function (id, replaceRoute = false) {
  setLoading(true, 'Membuka ruang kerja kelompok...');
  try {
    const res = await apiCall('getGroup', { id });
    if (res.group && res.group.canModifyGroup === false) {
      showToast('Kelompok ini sedang dikunci. Anda hanya dapat membuka dan mencetak dokumen di Daftar Laporan.', 'warn');
      switchView('daftar-laporan', { skipRoute: true });
      window.openReportGroupDetail('GRP:' + id);
      return;
    }
    await activateGroupWorkspace(res.group, replaceRoute);
  } catch (e) {} finally {
    setLoading(false);
  }
};

async function activateGroupWorkspace(group, replaceRoute = false) {
  STATE.activeGroup = group;
  document.getElementById('active-grp-title').textContent = group.judulSk || '(Tanpa Judul SK)';
  const cleanUnit = normKey(group.unitKerja) === 'administrator pusat' ? '' : (group.unitKerja || '');
  const unitSeg = (STATE.user && STATE.user.role === 'admin' && cleanUnit) ? `<span>🏢 ${escapeHtml(cleanUnit)}</span> • ` : '';
  document.getElementById('active-grp-meta').innerHTML =
    `${unitSeg}<span>📜 SK: ${escapeHtml(group.nomorSk || '-')} (${escapeHtml(formatTanggalIndo(group.tanggalSk, false) || '-')})</span> • ` +
    `<span>👥 ${(group.peserta || []).length} Peserta Default</span>`;
  resetReportFormForActiveGroup();
  switchView('buat-laporan', { skipRoute: true });
  showStage(2, replaceRoute);
  if (STATE.skMedia.length) {
    await ensureMediaDataUrls(STATE.skMedia);
    renderMediaList('sk');
  }
}

// ==================== FORM KEGIATAN DINAMIS (TAHAP 2) ====================
window.addSimpleItem = function (containerId, placeholder, value = '') {
  const box = document.getElementById(containerId);
  const row = document.createElement('div');
  row.className = 'dyn-row';
  row.innerHTML = `
    <span class="dyn-num"></span>
    <textarea rows="2" placeholder="${escapeHtml(placeholder)}">${escapeHtml(value)}</textarea>
    <button type="button" class="btn-del" title="Hapus">✕</button>
  `;
  row.querySelector('.btn-del').onclick = () => { row.remove(); renumberList(containerId); };
  box.appendChild(row);
  renumberList(containerId);
};

function renumberList(containerId) {
  document.querySelectorAll(`#${containerId} > .dyn-row`).forEach((r, idx) => {
    const n = r.querySelector('.dyn-num');
    if (n) n.textContent = (idx + 1) + '.';
  });
}

window.addWaktuItem = function (item = {}) {
  const box = document.getElementById('list-waktu');
  const row = document.createElement('div');
  row.className = 'dyn-row dyn-row-col';
  row.innerHTML = `
    <div class="dyn-row-head">
      <span class="dyn-num"></span>
      <input type="text" class="w-sub" placeholder="Nama Sesi / Sub-Kegiatan (opsional)" value="${escapeHtml(item.subKegiatan || '')}">
      <button type="button" class="btn-del" title="Hapus">✕</button>
    </div>
    <div class="grid-3" style="width:100%;padding-left:26px;">
      <div>
        <small class="muted">Tanggal Mulai *</small>
        <input type="date" class="w-tgl-mulai" value="${escapeHtml(normalizeIsoDate(item.tanggalMulai))}">
      </div>
      <div>
        <small class="muted">Tanggal Selesai (jika >1 hari)</small>
        <input type="date" class="w-tgl-selesai" value="${escapeHtml(normalizeIsoDate(item.tanggalSelesai))}">
      </div>
      <div>
        <small class="muted">Lokasi / Tempat *</small>
        <input type="text" class="w-tempat" placeholder="Contoh: Kampus UNIMA Tondano" value="${escapeHtml(item.tempat || '')}">
      </div>
    </div>
  `;
  row.querySelector('.btn-del').onclick = () => { row.remove(); renumberList('list-waktu'); };
  box.appendChild(row);
  renumberList('list-waktu');
};

window.addDiagramItem = function (item = {}) {
  const box = document.getElementById('list-diagram');
  const row = document.createElement('div');
  row.className = 'dyn-row dyn-row-col';
  const arrowVal = item.arrow || 'down';
  row.innerHTML = `
    <div class="dyn-row-head">
      <span class="dyn-num"></span>
      <input type="text" class="d-judul" placeholder="Judul Tahap (mis: TAHAP PERSIAPAN)" value="${escapeHtml(item.judul || '')}" oninput="renderFlowchartPreview()">
      <select class="d-arrow" style="max-width:210px;" onchange="renderFlowchartPreview()">
        <option value="down" ${arrowVal === 'down' ? 'selected' : ''}>Panah ke Bawah (↓)</option>
        <option value="right" ${arrowVal === 'right' ? 'selected' : ''}>Panah ke Kanan (→)</option>
        <option value="left" ${arrowVal === 'left' ? 'selected' : ''}>Panah ke Kiri (←)</option>
        <option value="both" ${arrowVal === 'both' ? 'selected' : ''}>Panah Dua Arah (↕)</option>
        <option value="dashed" ${arrowVal === 'dashed' ? 'selected' : ''}>Panah Putus-Putus (⇣)</option>
        <option value="none" ${arrowVal === 'none' ? 'selected' : ''}>Tanpa Panah (Selesai)</option>
      </select>
      <button type="button" class="btn-del" title="Hapus">✕</button>
    </div>
    <div style="width:100%;padding-left:26px;">
      <textarea class="d-desc" rows="2" placeholder="Deskripsi singkat tahap ini..." oninput="renderFlowchartPreview()">${escapeHtml(item.deskripsi || '')}</textarea>
    </div>
  `;
  row.querySelector('.btn-del').onclick = () => { row.remove(); renumberList('list-diagram'); window.renderFlowchartPreview(); };
  box.appendChild(row);
  renumberList('list-diagram');
  window.renderFlowchartPreview();
};

window.addSectionBlock = function (containerId, item = {}) {
  const box = document.getElementById(containerId);
  const row = document.createElement('div');
  row.className = 'dyn-row dyn-row-col';
  row.innerHTML = `
    <div class="dyn-row-head">
      <span class="dyn-num"></span>
      <input type="text" class="sec-judul" placeholder="Judul Sub-Bagian..." value="${escapeHtml(item.judul || '')}">
      <button type="button" class="btn btn-xs btn-outline btn-add-sub">+ Sub-Poin</button>
      <button type="button" class="btn-del" title="Hapus">✕</button>
    </div>
    <div class="sub-points-box"></div>
  `;
  const subBox = row.querySelector('.sub-points-box');
  const addSub = (val = '') => {
    const sRow = document.createElement('div');
    sRow.style.display = 'flex';
    sRow.style.gap = '6px';
    sRow.innerHTML = `
      <textarea rows="2" class="sec-sub" placeholder="Tulis sub-judul / rincian uraian...">${escapeHtml(val)}</textarea>
      <button type="button" class="btn-del" style="padding:4px 8px;">✕</button>
    `;
    sRow.querySelector('.btn-del').onclick = () => sRow.remove();
    subBox.appendChild(sRow);
  };
  row.querySelector('.btn-add-sub').onclick = () => addSub('');
  row.querySelector('.btn-del').onclick = () => { row.remove(); renumberList(containerId); };

  const subs = Array.isArray(item.subItems) && item.subItems.length ? item.subItems : [''];
  subs.forEach(s => addSub(s));
  box.appendChild(row);
  renumberList(containerId);
};

// ==================== BAGIAN DINAMIS 5-FORMAT (PARAGRAF, POIN, SUBBAGIAN, TABEL, DIAGRAM) ====================
const DEFAULT_BAB_TITLES = {
  '1': 'PENDAHULUAN',
  '2': 'PELAKSANAAN KEGIATAN',
  '3': 'HASIL PELAKSANAAN KEGIATAN',
  '4': 'PENUTUP'
};

const DEFAULT_BAB_SECTIONS_DEF = {
  '1': [
    { id: 'latar', title: 'Latar Belakang', type: 'paragraphs', placeholder: 'Tulis paragraf latar belakang kegiatan (pisahkan antar paragraf dengan Enter)...' },
    { id: 'dasar', title: 'Dasar Kegiatan', type: 'list', introPlaceholder: 'Kalimat pengantar (opsional), mis: Pelaksanaan kegiatan ini didasarkan pada :' },
    { id: 'tujuan', title: 'Tujuan Kegiatan', type: 'list', introPlaceholder: 'Kalimat pengantar (opsional), mis: Pelaksanaan kegiatan ini bertujuan untuk :' },
    { id: 'manfaat', title: 'Manfaat Kegiatan', type: 'list', introPlaceholder: 'Kalimat pengantar (opsional), mis: Kegiatan ini memberikan manfaat utama sebagai berikut :' }
  ],
  '2': [
    { id: 'sasaran', title: 'Sasaran Kegiatan', type: 'list', introPlaceholder: 'Kalimat pengantar (opsional)...' },
    { id: 'waktu', title: 'Waktu dan Tempat Pelaksanaan', type: 'waktu' },
    { id: 'diagram', title: 'Diagram Alur', type: 'diagram' }
  ],
  '3': [
    { id: 'kegiatan', title: 'Kegiatan Yang Dilaksanakan', type: 'blocks', introPlaceholder: 'Kalimat pengantar (opsional)...' },
    { id: 'konseptual', title: 'Konseptual', type: 'blocks', introPlaceholder: 'Kalimat pengantar (opsional)...' },
    { id: 'hasil', title: 'Hasil Kegiatan', type: 'blocks', introPlaceholder: 'Kalimat pengantar (opsional)...' }
  ],
  '4': [
    { id: 'kesimpulan', title: 'Kesimpulan', type: 'paragraphs', placeholder: 'Tulis paragraf kesimpulan kegiatan...' },
    { id: 'rekomendasi', title: 'Rekomendasi Kebijakan', type: 'list', introPlaceholder: 'Kalimat pengantar (opsional)...' }
  ]
};

const DEFAULT_BAB_ORDER = {
  '1': ['latar', 'dasar', 'tujuan', 'manfaat'],
  '2': ['sasaran', 'waktu', 'diagram'],
  '3': ['kegiatan', 'konseptual', 'hasil'],
  '4': ['kesimpulan', 'rekomendasi']
};

function getSubLetter(idx) {
  return idx < 26 ? String.fromCharCode(65 + idx) + '.' : (idx + 1) + '.';
}

function refreshAllBabSectionLetters() {
  [1, 2, 3, 4].forEach(b => {
    const list = document.getElementById(`bab-${b}-sections`);
    if (!list) return;
    list.querySelectorAll(':scope > .bab-sub-item').forEach((item, idx) => {
      const badge = item.querySelector(':scope > .bab-sub-toolbar .bab-sub-letter');
      if (badge) badge.textContent = getSubLetter(idx);
    });
  });

  document.querySelectorAll('#extra-babs-container > .extra-bab-card').forEach((card, bIdx) => {
    const babLabel = card.querySelector('.extra-bab-roman');
    if (babLabel) babLabel.textContent = 'BAB ' + toRomanUpper(5 + bIdx) + ' —';
    card.querySelectorAll('.extra-bab-sections > .bab-sub-item').forEach((item, idx) => {
      const badge = item.querySelector(':scope > .bab-sub-toolbar .bab-sub-letter');
      if (badge) badge.textContent = getSubLetter(idx);
    });
  });
}

window.moveBabSubItem = function (btn, dir) {
  const item = btn.closest('.bab-sub-item');
  if (!item || !item.parentElement) return;
  const parent = item.parentElement;
  if (dir < 0 && item.previousElementSibling) {
    parent.insertBefore(item, item.previousElementSibling);
  } else if (dir > 0 && item.nextElementSibling) {
    parent.insertBefore(item.nextElementSibling, item);
  }
  refreshAllBabSectionLetters();
};

window.moveExtraBabCard = function (btn, dir) {
  const card = btn.closest('.extra-bab-card');
  if (!card || !card.parentElement) return;
  const parent = card.parentElement;
  if (dir < 0 && card.previousElementSibling) {
    parent.insertBefore(card, card.previousElementSibling);
  } else if (dir > 0 && card.nextElementSibling) {
    parent.insertBefore(card.nextElementSibling, card);
  }
  refreshAllBabSectionLetters();
};

function appendSimpleRowToEl(box, placeholder, value = '') {
  const row = document.createElement('div');
  row.className = 'dyn-row';
  row.innerHTML = `
    <span class="dyn-num"></span>
    <textarea rows="2" placeholder="${escapeHtml(placeholder)}">${escapeHtml(value)}</textarea>
    <button type="button" class="btn-del" title="Hapus">✕</button>
  `;
  const renum = () => {
    box.querySelectorAll(':scope > .dyn-row').forEach((r, i) => {
      const n = r.querySelector('.dyn-num');
      if (n) n.textContent = (i + 1) + '.';
    });
  };
  row.querySelector('.btn-del').onclick = () => { row.remove(); renum(); };
  box.appendChild(row);
  renum();
}

function appendBlockRowToEl(box, item = {}) {
  const row = document.createElement('div');
  row.className = 'dyn-row dyn-row-col';
  row.innerHTML = `
    <div class="dyn-row-head">
      <span class="dyn-num"></span>
      <input type="text" class="sec-judul" placeholder="Judul Sub-Bagian..." value="${escapeHtml(item.judul || '')}">
      <button type="button" class="btn btn-xs btn-outline btn-add-sub">+ Sub-Poin</button>
      <button type="button" class="btn-del" title="Hapus">✕</button>
    </div>
    <div class="sub-points-box"></div>
  `;
  const subBox = row.querySelector('.sub-points-box');
  const addSub = (val = '') => {
    const sRow = document.createElement('div');
    sRow.style.display = 'flex';
    sRow.style.gap = '6px';
    sRow.innerHTML = `
      <textarea rows="2" class="sec-sub" placeholder="Tulis rincian sub-bagian / sub-poin...">${escapeHtml(val)}</textarea>
      <button type="button" class="btn-del" style="padding:4px 8px;">✕</button>
    `;
    sRow.querySelector('.btn-del').onclick = () => sRow.remove();
    subBox.appendChild(sRow);
  };
  const renum = () => {
    box.querySelectorAll(':scope > .dyn-row').forEach((r, i) => {
      const n = r.querySelector('.dyn-num');
      if (n) n.textContent = (i + 1) + '.';
    });
  };
  row.querySelector('.btn-add-sub').onclick = () => addSub('');
  row.querySelector('.btn-del').onclick = () => { row.remove(); renum(); };

  const subs = Array.isArray(item.subItems) && item.subItems.length ? item.subItems : [''];
  subs.forEach(s => addSub(s));
  box.appendChild(row);
  renum();
}

// ===== BUILDER TABEL INTERAKTIF (LEBAR & PERATAAN ISI TIAP KOLOM) =====
function normalizeColAlignVal(val) {
  const v = String(val || '').toLowerCase();
  if (v === 'center' || v === 'mid' || v === 'middle') return 'center';
  if (v === 'right') return 'right';
  if (v === 'justify' || v === 'justified') return 'justify';
  return 'left';
}

function initTableEditorInSection(wrap, tblData = {}) {
  const thead = wrap.querySelector('.cs-tbl-thead');
  const tbody = wrap.querySelector('.cs-tbl-tbody');
  const colInp = wrap.querySelector('.cs-tbl-cols-num');
  const rowInp = wrap.querySelector('.cs-tbl-rows-num');

  let headers = Array.isArray(tblData.headers) && tblData.headers.length
    ? tblData.headers.map(h => String(h ?? ''))
    : ['No', 'Tahapan / Uraian', 'Keterangan'];
  let colModes = Array.isArray(tblData.colModes) && tblData.colModes.length
    ? tblData.colModes.map(m => (m === 'fit' ? 'fit' : 'standar'))
    : headers.map(() => 'standar');
  let colAligns = Array.isArray(tblData.colAligns) && tblData.colAligns.length
    ? tblData.colAligns.map(normalizeColAlignVal)
    : headers.map(() => 'left');
  let rows = Array.isArray(tblData.rows) && tblData.rows.length
    ? tblData.rows.map(r => (Array.isArray(r) ? r.map(c => String(c ?? '')) : []))
    : [['1', '', ''], ['2', '', '']];

  const syncFromDom = () => {
    const hInputs = Array.from(thead.querySelectorAll('.cs-tbl-h-inp'));
    if (hInputs.length) headers = hInputs.map(i => i.value);
    const mSelects = Array.from(thead.querySelectorAll('.cs-tbl-col-mode'));
    if (mSelects.length) colModes = mSelects.map(s => (s.value === 'fit' ? 'fit' : 'standar'));
    const aSelects = Array.from(thead.querySelectorAll('.cs-tbl-col-align'));
    if (aSelects.length) colAligns = aSelects.map(s => normalizeColAlignVal(s.value));
    const bodyTrs = Array.from(tbody.querySelectorAll('tr'));
    if (bodyTrs.length) {
      rows = bodyTrs.map(tr => Array.from(tr.querySelectorAll('.cs-tbl-c-inp')).map(t => t.value));
    }
  };

  const applyColumnAlignPreview = (ci, alignVal) => {
    tbody.querySelectorAll('tr').forEach(tr => {
      const ta = tr.querySelectorAll('.cs-tbl-c-inp')[ci];
      if (ta) ta.style.textAlign = alignVal;
    });
  };

  const renderGrid = () => {
    const numCols = Math.max(1, headers.length);
    while (colModes.length < numCols) colModes.push('standar');
    if (colModes.length > numCols) colModes = colModes.slice(0, numCols);
    while (colAligns.length < numCols) colAligns.push('left');
    if (colAligns.length > numCols) colAligns = colAligns.slice(0, numCols);
    rows = rows.map(r => {
      const copy = r.slice(0, numCols);
      while (copy.length < numCols) copy.push('');
      return copy;
    });
    if (colInp) colInp.value = numCols;
    if (rowInp) rowInp.value = rows.length;

    thead.innerHTML = '';
    const hTr = document.createElement('tr');
    headers.forEach((h, ci) => {
      const modeVal = colModes[ci] === 'fit' ? 'fit' : 'standar';
      const alignVal = normalizeColAlignVal(colAligns[ci]);
      const th = document.createElement('th');
      th.innerHTML = `
        <div class="tbl-head-wrap">
          <input type="text" class="cs-tbl-h-inp" placeholder="Judul Kolom ${ci + 1}" value="${escapeHtml(h)}">
          ${numCols > 1 ? `<button type="button" class="btn-xs btn-del cs-tbl-del-col" data-ci="${ci}" title="Hapus Kolom">✕</button>` : ''}
        </div>
        <select class="cs-tbl-col-mode tbl-col-mode-sel" title="Pengaturan lebar kolom ini saat dicetak">
          <option value="standar" ${modeVal === 'standar' ? 'selected' : ''}>Lebar: Standar</option>
          <option value="fit" ${modeVal === 'fit' ? 'selected' : ''}>Lebar: Sesuai Isi Teks</option>
        </select>
        <select class="cs-tbl-col-align tbl-col-align-sel" data-ci="${ci}" title="Perataan isi teks kolom ini">
          <option value="left" ${alignVal === 'left' ? 'selected' : ''}>Isi: Rata Kiri (Left)</option>
          <option value="center" ${alignVal === 'center' ? 'selected' : ''}>Isi: Rata Tengah (Mid)</option>
          <option value="right" ${alignVal === 'right' ? 'selected' : ''}>Isi: Rata Kanan (Right)</option>
          <option value="justify" ${alignVal === 'justify' ? 'selected' : ''}>Isi: Rata Kiri-Kanan (Justify)</option>
        </select>
      `;
      hTr.appendChild(th);
    });
    const actTh = document.createElement('th');
    actTh.style.width = '42px';
    actTh.textContent = '';
    hTr.appendChild(actTh);
    thead.appendChild(hTr);

    tbody.innerHTML = '';
    rows.forEach((r, ri) => {
      const tr = document.createElement('tr');
      r.forEach((cellVal, ci) => {
        const alignVal = normalizeColAlignVal(colAligns[ci]);
        const td = document.createElement('td');
        td.innerHTML = `<textarea class="cs-tbl-c-inp" rows="2" style="text-align:${alignVal};" placeholder="Isi baris ${ri + 1}, kol ${ci + 1}...">${escapeHtml(cellVal)}</textarea>`;
        tr.appendChild(td);
      });
      const delTd = document.createElement('td');
      delTd.className = 'center';
      delTd.innerHTML = `<button type="button" class="btn-xs btn-del cs-tbl-del-row" data-ri="${ri}" title="Hapus Baris">✕</button>`;
      tr.appendChild(delTd);
      tbody.appendChild(tr);
    });

    thead.querySelectorAll('.cs-tbl-col-align').forEach(sel => {
      sel.addEventListener('change', () => {
        const ci = Number(sel.dataset.ci);
        colAligns[ci] = normalizeColAlignVal(sel.value);
        applyColumnAlignPreview(ci, colAligns[ci]);
      });
    });

    thead.querySelectorAll('.cs-tbl-del-col').forEach(btn => {
      btn.onclick = () => {
        syncFromDom();
        if (headers.length <= 1) return;
        const ci = Number(btn.dataset.ci);
        headers.splice(ci, 1);
        colModes.splice(ci, 1);
        colAligns.splice(ci, 1);
        rows.forEach(r => r.splice(ci, 1));
        renderGrid();
      };
    });
    tbody.querySelectorAll('.cs-tbl-del-row').forEach(btn => {
      btn.onclick = () => {
        syncFromDom();
        if (rows.length <= 1) return;
        rows.splice(Number(btn.dataset.ri), 1);
        renderGrid();
      };
    });
  };

  wrap.querySelector('.btn-tbl-apply-size').onclick = () => {
    syncFromDom();
    const targetCols = Math.min(15, Math.max(1, Number(colInp.value || 1)));
    const targetRows = Math.min(100, Math.max(1, Number(rowInp.value || 1)));
    while (headers.length < targetCols) { headers.push(`Kolom ${headers.length + 1}`); colModes.push('standar'); colAligns.push('left'); }
    if (headers.length > targetCols) { headers = headers.slice(0, targetCols); colModes = colModes.slice(0, targetCols); colAligns = colAligns.slice(0, targetCols); }
    while (rows.length < targetRows) rows.push(Array(targetCols).fill(''));
    if (rows.length > targetRows) rows = rows.slice(0, targetRows);
    renderGrid();
  };
  wrap.querySelector('.btn-tbl-add-col').onclick = () => {
    syncFromDom();
    headers.push(`Kolom ${headers.length + 1}`);
    colModes.push('standar');
    colAligns.push('left');
    rows.forEach(r => r.push(''));
    renderGrid();
  };
  wrap.querySelector('.btn-tbl-add-row').onclick = () => {
    syncFromDom();
    rows.push(Array(headers.length).fill(''));
    renderGrid();
  };

  renderGrid();
}

function readTableFromContainer(wrap) {
  const headers = Array.from(wrap.querySelectorAll('.cs-tbl-thead .cs-tbl-h-inp')).map(i => i.value.trim());
  const colModes = Array.from(wrap.querySelectorAll('.cs-tbl-thead .cs-tbl-col-mode')).map(s => (s.value === 'fit' ? 'fit' : 'standar'));
  const colAligns = Array.from(wrap.querySelectorAll('.cs-tbl-thead .cs-tbl-col-align')).map(s => normalizeColAlignVal(s.value));
  const rows = Array.from(wrap.querySelectorAll('.cs-tbl-tbody tr')).map(tr =>
    Array.from(tr.querySelectorAll('.cs-tbl-c-inp')).map(t => t.value.trim())
  ).filter(r => r.some(c => c !== ''));
  return {
    intro: wrap.querySelector('.cs-tbl-intro')?.value.trim() || '',
    caption: wrap.querySelector('.cs-tbl-caption')?.value.trim() || '',
    captionPos: wrap.querySelector('.cs-tbl-cap-pos')?.value || 'top',
    headers,
    colModes,
    colAligns,
    rows
  };
}

// ===== BUILDER GRAFIK / DIAGRAM STATISTIK (BATANG, LINGKARAN, GARIS, AREA, DONAT, STACKED) =====
const CHART_COLORS = [
  '#2563eb', '#0d9488', '#f59e0b', '#dc2626', '#7c3aed',
  '#16a34a', '#ea580c', '#0284c7', '#db2777', '#4f46e5',
  '#65a30d', '#0891b2'
];

function parseChartNumber(val) {
  if (typeof val === 'number' && !isNaN(val)) return val;
  const s = String(val ?? '').trim().replace(/\s+/g, '');
  if (!s) return 0;
  // Format ribuan Indonesia mis: 1.500 atau 1.250.000
  if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/\./g, '')) || 0;
  // Format ribuan + desimal koma mis: 1.500,25
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.')) || 0;
  return Number(s.replace(',', '.')) || 0;
}

function formatChartNum(n) {
  const num = Number(n || 0);
  if (!isFinite(num)) return '0';
  return num.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

function calcNiceAxisMax(maxVal) {
  if (maxVal <= 0) return 10;
  const exp = Math.floor(Math.log10(maxVal));
  const pow = Math.pow(10, exp);
  const norm = maxVal / pow;
  let nice = 10;
  if (norm <= 1.2) nice = 1.2;
  else if (norm <= 1.5) nice = 1.5;
  else if (norm <= 2) nice = 2;
  else if (norm <= 2.5) nice = 2.5;
  else if (norm <= 3) nice = 3;
  else if (norm <= 4) nice = 4;
  else if (norm <= 5) nice = 5;
  else if (norm <= 6) nice = 6;
  else if (norm <= 8) nice = 8;
  return nice * pow;
}

function buildChartSVG(chartData) {
  if (!chartData) return null;
  const chartType = ['bar', 'hbar', 'stacked_bar', 'line', 'area', 'pie', 'donut'].includes(chartData.chartType)
    ? chartData.chartType : 'bar';
  const series = (Array.isArray(chartData.series) && chartData.series.length ? chartData.series : ['Nilai']).map(s => String(s || 'Seri'));
  const rawRows = Array.isArray(chartData.rows) ? chartData.rows : [];
  const rows = rawRows
    .filter(r => r && (String(r.label || '').trim() !== '' || (Array.isArray(r.values) && r.values.some(v => parseChartNumber(v) !== 0))))
    .map((r, i) => ({
      label: String(r.label || `Data ${i + 1}`).trim(),
      values: series.map((_, si) => Math.max(0, parseChartNumber(r.values && r.values[si])))
    }));
  if (!rows.length) return null;

  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const titleText = String(chartData.title || '').trim();
  const unitLabel = String(chartData.unitLabel || '').trim();
  const showValues = chartData.showValues !== false;

  const W = 720;
  let H = 400;
  let inner = '';
  let topOffset = 22;

  if (titleText) {
    inner += `<text x="${W / 2}" y="28" text-anchor="middle" fill="#0f172a" font-family="Arial, sans-serif" font-size="14.5" font-weight="bold">${renderSvgRichSpans(titleText, true, false)}</text>`;
    topOffset = 46;
  }

  // ===== 1. PIE & DONUT CHART =====
  if (chartType === 'pie' || chartType === 'donut') {
    const vals = rows.map(r => r.values[0] || 0);
    const total = vals.reduce((a, b) => a + b, 0);
    if (total <= 0) return null;

    const legendRows = rows.length;
    H = Math.max(360, topOffset + Math.max(270, legendRows * 26 + 44));
    const cx = 215;
    const cy = topOffset + (H - topOffset) / 2;
    const R = 115;
    const innerR = chartType === 'donut' ? 56 : 0;

    let startAngle = -Math.PI / 2;
    rows.forEach((r, idx) => {
      const v = vals[idx];
      if (v <= 0) return;
      const pct = (v / total) * 100;
      const color = CHART_COLORS[idx % CHART_COLORS.length];
      const frac = v / total;

      if (frac >= 0.9999) {
        inner += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${color}" stroke="#ffffff" stroke-width="2"/>`;
        if (innerR > 0) inner += `<circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#ffffff"/>`;
      } else {
        const angle = frac * Math.PI * 2;
        const endAngle = startAngle + angle;
        const largeArc = angle > Math.PI ? 1 : 0;
        const x1 = cx + R * Math.cos(startAngle), y1 = cy + R * Math.sin(startAngle);
        const x2 = cx + R * Math.cos(endAngle), y2 = cy + R * Math.sin(endAngle);

        if (innerR > 0) {
          const ix1 = cx + innerR * Math.cos(endAngle), iy1 = cy + innerR * Math.sin(endAngle);
          const ix2 = cx + innerR * Math.cos(startAngle), iy2 = cy + innerR * Math.sin(startAngle);
          inner += `<path d="M ${x1} ${y1} A ${R} ${R} 0 ${largeArc} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${innerR} ${innerR} 0 ${largeArc} 0 ${ix2} ${iy2} Z" fill="${color}" stroke="#ffffff" stroke-width="2"/>`;
        } else {
          inner += `<path d="M ${cx} ${cy} L ${x1} ${y1} A ${R} ${R} 0 ${largeArc} 1 ${x2} ${y2} Z" fill="${color}" stroke="#ffffff" stroke-width="2"/>`;
        }

        if (showValues && pct >= 5) {
          const midA = startAngle + angle / 2;
          const lblR = innerR > 0 ? (innerR + R) / 2 : R * 0.64;
          const lx = cx + lblR * Math.cos(midA);
          const ly = cy + lblR * Math.sin(midA) + 4;
          inner += `<text x="${lx}" y="${ly}" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="11" font-weight="bold">${pct.toFixed(1).replace('.', ',')}%</text>`;
        }
        startAngle = endAngle;
      }
    });

    if (chartType === 'donut') {
      inner += `<text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="#64748b" font-family="Arial, sans-serif" font-size="11" font-weight="bold">TOTAL</text>`;
      inner += `<text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="#0f172a" font-family="Arial, sans-serif" font-size="13.5" font-weight="bold">${esc(formatChartNum(total))}${unitLabel ? ' ' + esc(unitLabel) : ''}</text>`;
    }

    // Legenda kanan lengkap dengan nilai & persentase
    const legX = 372;
    let legY = Math.max(topOffset + 18, cy - (rows.length * 25) / 2 + 10);
    rows.forEach((r, idx) => {
      const v = vals[idx];
      const pct = ((v / total) * 100).toFixed(1).replace('.', ',');
      const color = CHART_COLORS[idx % CHART_COLORS.length];
      const valText = `${formatChartNum(v)}${unitLabel ? ' ' + unitLabel : ''} (${pct}%)`;
      inner += `<rect x="${legX}" y="${legY - 10}" width="13" height="13" rx="3" fill="${color}"/>`;
      inner += `<text x="${legX + 20}" y="${legY}" fill="#0f172a" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">${esc(r.label.slice(0, 26))}</text>`;
      inner += `<text x="${legX + 20}" y="${legY + 13}" fill="#475569" font-family="Arial, sans-serif" font-size="10.5">${esc(valText)}</text>`;
      legY += 28;
    });

    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="100%" height="100%" fill="#ffffff"/>${inner}</svg>`,
      width: W,
      height: H
    };
  }

  // ===== 2. DIAGRAM BATANG HORIZONTAL (HBAR) =====
  if (chartType === 'hbar') {
    const showLegend = series.length > 1;
    let legH = 0;
    if (showLegend) {
      legH = 26;
      const itemW = Math.min(145, (W - 60) / series.length);
      const startX = (W - itemW * series.length) / 2;
      series.forEach((s, si) => {
        const lx = startX + si * itemW;
        inner += `<rect x="${lx}" y="${topOffset}" width="12" height="12" rx="2" fill="${CHART_COLORS[si % CHART_COLORS.length]}"/>`;
        inner += `<text x="${lx + 17}" y="${topOffset + 10}" fill="#334155" font-family="Arial, sans-serif" font-size="11" font-weight="bold">${esc(s.slice(0, 18))}</text>`;
      });
    }

    const plotTop = topOffset + legH + 10;
    const plotLeft = 160;
    const plotRight = W - 64;
    const plotW = plotRight - plotLeft;
    const barH = Math.max(12, Math.min(24, Math.floor(32 / series.length)));
    const groupH = Math.max(30, series.length * (barH + 3) + 14);
    const plotH = rows.length * groupH;
    H = plotTop + plotH + 46;

    const maxRaw = Math.max(...rows.flatMap(r => r.values), 0);
    const maxAxis = calcNiceAxisMax(maxRaw);
    const ticks = 5;

    for (let t = 0; t <= ticks; t++) {
      const val = (maxAxis / ticks) * t;
      const x = plotLeft + (val / maxAxis) * plotW;
      inner += `<line x1="${x}" y1="${plotTop}" x2="${x}" y2="${plotTop + plotH}" stroke="#e2e8f0" stroke-width="1"/>`;
      inner += `<text x="${x}" y="${plotTop + plotH + 16}" text-anchor="middle" fill="#475569" font-family="Arial, sans-serif" font-size="10.5">${esc(formatChartNum(val))}</text>`;
    }
    if (unitLabel) {
      inner += `<text x="${plotLeft + plotW / 2}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-family="Arial, sans-serif" font-size="11" font-weight="bold">${esc(unitLabel)}</text>`;
    }

    inner += `<line x1="${plotLeft}" y1="${plotTop}" x2="${plotLeft}" y2="${plotTop + plotH}" stroke="#334155" stroke-width="1.5"/>`;
    inner += `<line x1="${plotLeft}" y1="${plotTop + plotH}" x2="${plotRight}" y2="${plotTop + plotH}" stroke="#334155" stroke-width="1.5"/>`;

    rows.forEach((r, ri) => {
      const gy = plotTop + ri * groupH;
      const lblLines = wrapSvgText(r.label, 21).slice(0, 2);
      const lStartY = gy + (groupH - lblLines.length * 13) / 2 + 10;
      lblLines.forEach((ln, li) => {
        inner += `<text x="${plotLeft - 8}" y="${lStartY + li * 13}" text-anchor="end" fill="#0f172a" font-family="Arial, sans-serif" font-size="11">${esc(ln)}</text>`;
      });

      const barsTotalH = series.length * barH + (series.length - 1) * 3;
      const byStart = gy + (groupH - barsTotalH) / 2;
      r.values.forEach((v, si) => {
        const bw = maxAxis > 0 ? (v / maxAxis) * plotW : 0;
        const by = byStart + si * (barH + 3);
        const color = series.length === 1 ? CHART_COLORS[ri % CHART_COLORS.length] : CHART_COLORS[si % CHART_COLORS.length];
        inner += `<rect x="${plotLeft}" y="${by}" width="${Math.max(0, bw)}" height="${barH}" rx="3" fill="${color}"/>`;
        if (showValues) {
          inner += `<text x="${plotLeft + bw + 5}" y="${by + barH / 2 + 4}" fill="#0f172a" font-family="Arial, sans-serif" font-size="10.5" font-weight="bold">${esc(formatChartNum(v))}</text>`;
        }
      });
    });

    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="100%" height="100%" fill="#ffffff"/>${inner}</svg>`,
      width: W,
      height: H
    };
  }

  // ===== 3. BAR VERTIKAL, STACKED BAR, LINE, & AREA =====
  const showLegend = series.length > 1;
  let legH = 0;
  if (showLegend) {
    legH = 26;
    const itemW = Math.min(150, (W - 60) / series.length);
    const startX = (W - itemW * series.length) / 2;
    series.forEach((s, si) => {
      const lx = startX + si * itemW;
      inner += `<rect x="${lx}" y="${topOffset}" width="12" height="12" rx="2" fill="${CHART_COLORS[si % CHART_COLORS.length]}"/>`;
      inner += `<text x="${lx + 17}" y="${topOffset + 10}" fill="#334155" font-family="Arial, sans-serif" font-size="11" font-weight="bold">${esc(s.slice(0, 18))}</text>`;
    });
  }

  const plotTop = topOffset + legH + 14;
  const plotLeft = 74;
  const plotRight = W - 26;
  const plotBottom = 336;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;
  H = 400;

  let maxRaw = 0;
  if (chartType === 'stacked_bar') {
    maxRaw = Math.max(...rows.map(r => r.values.reduce((a, b) => a + b, 0)), 0);
  } else {
    maxRaw = Math.max(...rows.flatMap(r => r.values), 0);
  }
  const maxAxis = calcNiceAxisMax(maxRaw);
  const ticks = 5;

  // Grid & sumbu Y
  for (let t = 0; t <= ticks; t++) {
    const val = (maxAxis / ticks) * t;
    const y = plotBottom - (val / maxAxis) * plotH;
    inner += `<line x1="${plotLeft}" y1="${y}" x2="${plotRight}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/>`;
    inner += `<text x="${plotLeft - 8}" y="${y + 4}" text-anchor="end" fill="#475569" font-family="Arial, sans-serif" font-size="10.5">${esc(formatChartNum(val))}</text>`;
  }
  if (unitLabel) {
    inner += `<text x="16" y="${plotTop + plotH / 2}" text-anchor="middle" transform="rotate(-90 16 ${plotTop + plotH / 2})" fill="#64748b" font-family="Arial, sans-serif" font-size="11" font-weight="bold">${esc(unitLabel)}</text>`;
  }

  inner += `<line x1="${plotLeft}" y1="${plotTop}" x2="${plotLeft}" y2="${plotBottom}" stroke="#334155" stroke-width="1.5"/>`;
  inner += `<line x1="${plotLeft}" y1="${plotBottom}" x2="${plotRight}" y2="${plotBottom}" stroke="#334155" stroke-width="1.5"/>`;

  const catStep = plotW / rows.length;
  const maxLblChars = Math.max(8, Math.floor(catStep / 7));

  // Label sumbu X
  rows.forEach((r, ri) => {
    const cx = (chartType === 'line' || chartType === 'area')
      ? (rows.length === 1 ? plotLeft + plotW / 2 : plotLeft + 24 + (ri / (rows.length - 1)) * (plotW - 48))
      : (plotLeft + ri * catStep + catStep / 2);
    const lblLines = wrapSvgText(r.label, maxLblChars).slice(0, 2);
    lblLines.forEach((ln, li) => {
      inner += `<text x="${cx}" y="${plotBottom + 16 + li * 13}" text-anchor="middle" fill="#0f172a" font-family="Arial, sans-serif" font-size="10.5">${esc(ln)}</text>`;
    });
  });

  if (chartType === 'bar') {
    const groupPad = Math.max(8, catStep * 0.22);
    const availGroupW = Math.max(12, catStep - groupPad);
    const barGap = series.length > 1 ? 3 : 0;
    const barW = Math.max(6, Math.min(54, (availGroupW - barGap * (series.length - 1)) / series.length));

    rows.forEach((r, ri) => {
      const totalBarsW = series.length * barW + (series.length - 1) * barGap;
      const startX = plotLeft + ri * catStep + (catStep - totalBarsW) / 2;
      r.values.forEach((v, si) => {
        const bh = maxAxis > 0 ? (v / maxAxis) * plotH : 0;
        const bx = startX + si * (barW + barGap);
        const by = plotBottom - bh;
        const color = series.length === 1 ? CHART_COLORS[ri % CHART_COLORS.length] : CHART_COLORS[si % CHART_COLORS.length];
        inner += `<rect x="${bx}" y="${by}" width="${barW}" height="${Math.max(0, bh)}" rx="3" fill="${color}"/>`;
        if (showValues) {
          inner += `<text x="${bx + barW / 2}" y="${Math.max(plotTop - 2, by - 5)}" text-anchor="middle" fill="#0f172a" font-family="Arial, sans-serif" font-size="10" font-weight="bold">${esc(formatChartNum(v))}</text>`;
        }
      });
    });
  } else if (chartType === 'stacked_bar') {
    const barW = Math.max(16, Math.min(56, catStep * 0.56));
    rows.forEach((r, ri) => {
      const bx = plotLeft + ri * catStep + (catStep - barW) / 2;
      let curBottom = plotBottom;
      let sumV = 0;
      r.values.forEach((v, si) => {
        const bh = maxAxis > 0 ? (v / maxAxis) * plotH : 0;
        const by = curBottom - bh;
        const color = CHART_COLORS[si % CHART_COLORS.length];
        inner += `<rect x="${bx}" y="${by}" width="${barW}" height="${Math.max(0, bh)}" fill="${color}" stroke="#ffffff" stroke-width="1"/>`;
        if (showValues && bh >= 16) {
          inner += `<text x="${bx + barW / 2}" y="${by + bh / 2 + 4}" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="9.8" font-weight="bold">${esc(formatChartNum(v))}</text>`;
        }
        curBottom = by;
        sumV += v;
      });
      if (showValues) {
        inner += `<text x="${bx + barW / 2}" y="${Math.max(plotTop - 2, curBottom - 5)}" text-anchor="middle" fill="#0f172a" font-family="Arial, sans-serif" font-size="10.5" font-weight="bold">${esc(formatChartNum(sumV))}</text>`;
      }
    });
  } else if (chartType === 'line' || chartType === 'area') {
    series.forEach((_, si) => {
      const color = CHART_COLORS[si % CHART_COLORS.length];
      const pts = rows.map((r, ri) => {
        const x = rows.length === 1 ? plotLeft + plotW / 2 : plotLeft + 24 + (ri / (rows.length - 1)) * (plotW - 48);
        const y = plotBottom - (maxAxis > 0 ? (r.values[si] / maxAxis) * plotH : 0);
        return { x, y, v: r.values[si] };
      });

      if (chartType === 'area' && pts.length >= 2) {
        const areaPath = `M ${pts[0].x} ${plotBottom} ` + pts.map(p => `L ${p.x} ${p.y}`).join(' ') + ` L ${pts[pts.length - 1].x} ${plotBottom} Z`;
        inner += `<path d="${areaPath}" fill="${color}" fill-opacity="0.18"/>`;
      }
      if (pts.length >= 2) {
        const poly = pts.map(p => `${p.x},${p.y}`).join(' ');
        inner += `<polyline points="${poly}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>`;
      }
      pts.forEach(p => {
        inner += `<circle cx="${p.x}" cy="${p.y}" r="4.5" fill="#ffffff" stroke="${color}" stroke-width="2.5"/>`;
        if (showValues) {
          inner += `<text x="${p.x}" y="${Math.max(plotTop - 2, p.y - 9)}" text-anchor="middle" fill="#0f172a" font-family="Arial, sans-serif" font-size="10" font-weight="bold">${esc(formatChartNum(p.v))}</text>`;
        }
      });
    });
  }

  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="100%" height="100%" fill="#ffffff"/>${inner}</svg>`,
    width: W,
    height: H
  };
}

function initChartEditorInSection(wrap, chartData = {}) {
  const thead = wrap.querySelector('.ch-thead');
  const tbody = wrap.querySelector('.ch-tbody');
  const typeSel = wrap.querySelector('.ch-type-sel');
  const titleInp = wrap.querySelector('.ch-title-inp');
  const unitInp = wrap.querySelector('.ch-unit-inp');
  const showValCb = wrap.querySelector('.ch-show-val');

  let series = Array.isArray(chartData.series) && chartData.series.length
    ? chartData.series.map(s => String(s ?? ''))
    : ['Tahun 2025', 'Tahun 2026'];
  let rows = Array.isArray(chartData.rows) && chartData.rows.length
    ? chartData.rows.map(r => ({
        label: String((r && r.label) ?? ''),
        values: Array.isArray(r && r.values) ? r.values.map(v => String(v ?? '')) : []
      }))
    : [
        { label: 'Triwulan I', values: ['12', '18'] },
        { label: 'Triwulan II', values: ['15', '22'] },
        { label: 'Triwulan III', values: ['20', '27'] }
      ];

  const syncFromDom = () => {
    const sInps = Array.from(thead.querySelectorAll('.ch-series-inp'));
    if (sInps.length) series = sInps.map(i => i.value);
    const trs = Array.from(tbody.querySelectorAll('tr'));
    if (trs.length) {
      rows = trs.map(tr => ({
        label: tr.querySelector('.ch-lbl-inp')?.value ?? '',
        values: Array.from(tr.querySelectorAll('.ch-val-inp')).map(i => i.value)
      }));
    }
  };

  const renderPreview = () => renderSectionChartPreview(wrap);

  const renderGrid = () => {
    const numSeries = Math.max(1, series.length);
    rows = rows.map(r => {
      const vals = (r.values || []).slice(0, numSeries);
      while (vals.length < numSeries) vals.push('');
      return { label: r.label, values: vals };
    });

    thead.innerHTML = '';
    const hTr = document.createElement('tr');
    hTr.innerHTML = `<th style="min-width:155px;">Kategori / Label</th>`;
    series.forEach((s, si) => {
      const th = document.createElement('th');
      th.innerHTML = `
        <div class="tbl-head-wrap">
          <input type="text" class="ch-series-inp" placeholder="Seri ${si + 1}" value="${escapeHtml(s)}">
          ${numSeries > 1 ? `<button type="button" class="btn-xs btn-del ch-del-series" data-si="${si}" title="Hapus Seri">✕</button>` : ''}
        </div>
      `;
      hTr.appendChild(th);
    });
    const actTh = document.createElement('th');
    actTh.style.width = '40px';
    hTr.appendChild(actTh);
    thead.appendChild(hTr);

    tbody.innerHTML = '';
    rows.forEach((r, ri) => {
      const tr = document.createElement('tr');
      let html = `<td><input type="text" class="ch-lbl-inp" placeholder="Mis: Januari / Unit A" value="${escapeHtml(r.label)}"></td>`;
      r.values.forEach((v, si) => {
        html += `<td><input type="text" inputmode="decimal" class="ch-val-inp" placeholder="0" value="${escapeHtml(v)}"></td>`;
      });
      html += `<td class="center"><button type="button" class="btn-xs btn-del ch-del-row" data-ri="${ri}" title="Hapus Baris">✕</button></td>`;
      tr.innerHTML = html;
      tbody.appendChild(tr);
    });

    thead.querySelectorAll('.ch-series-inp').forEach(i => i.addEventListener('input', renderPreview));
    tbody.querySelectorAll('input').forEach(i => i.addEventListener('input', renderPreview));

    thead.querySelectorAll('.ch-del-series').forEach(btn => {
      btn.onclick = () => {
        syncFromDom();
        if (series.length <= 1) return;
        const si = Number(btn.dataset.si);
        series.splice(si, 1);
        rows.forEach(r => r.values.splice(si, 1));
        renderGrid();
      };
    });
    tbody.querySelectorAll('.ch-del-row').forEach(btn => {
      btn.onclick = () => {
        syncFromDom();
        if (rows.length <= 1) return;
        rows.splice(Number(btn.dataset.ri), 1);
        renderGrid();
      };
    });
    renderPreview();
  };

  wrap.querySelector('.btn-ch-add-series').onclick = () => {
    syncFromDom();
    series.push(`Seri ${series.length + 1}`);
    rows.forEach(r => r.values.push('0'));
    renderGrid();
  };
  wrap.querySelector('.btn-ch-add-row').onclick = () => {
    syncFromDom();
    rows.push({ label: `Data ${rows.length + 1}`, values: Array(series.length).fill('0') });
    renderGrid();
  };
  if (typeSel) typeSel.addEventListener('change', renderPreview);
  if (titleInp) titleInp.addEventListener('input', renderPreview);
  if (unitInp) unitInp.addEventListener('input', renderPreview);
  if (showValCb) showValCb.addEventListener('change', renderPreview);

  renderGrid();
}

function readChartFromContainer(wrap) {
  const series = Array.from(wrap.querySelectorAll('.ch-thead .ch-series-inp')).map(i => i.value.trim() || 'Nilai');
  const rows = Array.from(wrap.querySelectorAll('.ch-tbody tr')).map(tr => ({
    label: tr.querySelector('.ch-lbl-inp')?.value.trim() || '',
    values: Array.from(tr.querySelectorAll('.ch-val-inp')).map(i => i.value.trim())
  })).filter(r => r.label !== '' || r.values.some(v => v !== ''));

  return {
    intro: wrap.querySelector('.cs-chart-intro')?.value.trim() || '',
    caption: wrap.querySelector('.cs-chart-caption')?.value.trim() || '',
    captionPos: wrap.querySelector('.cs-chart-cap-pos')?.value || 'bottom',
    chartType: wrap.querySelector('.ch-type-sel')?.value || 'bar',
    title: wrap.querySelector('.ch-title-inp')?.value.trim() || '',
    unitLabel: wrap.querySelector('.ch-unit-inp')?.value.trim() || '',
    showValues: wrap.querySelector('.ch-show-val') ? !!wrap.querySelector('.ch-show-val').checked : true,
    series: series.length ? series : ['Nilai'],
    rows
  };
}

function renderSectionChartPreview(wrap) {
  const prevBox = wrap.querySelector('.cs-chart-preview');
  if (!prevBox) return;
  const data = readChartFromContainer(wrap);
  const svgObj = buildChartSVG(data);
  prevBox.innerHTML = svgObj ? svgObj.svg : '';
  prevBox.classList.toggle('hidden', !svgObj);
}

function getChartEditorBodyHtml(chData = {}) {
  const ct = chData.chartType || 'bar';
  const showVals = chData.showValues !== false;
  return `
    <div class="chart-controls-grid">
      <div>
        <small class="muted"><b>Jenis Grafik / Diagram</b></small>
        <select class="ch-type-sel">
          <option value="bar" ${ct === 'bar' ? 'selected' : ''}>📊 Diagram Batang Vertikal</option>
          <option value="hbar" ${ct === 'hbar' ? 'selected' : ''}>📊 Diagram Batang Horizontal</option>
          <option value="stacked_bar" ${ct === 'stacked_bar' ? 'selected' : ''}>🧱 Diagram Batang Bertumpuk</option>
          <option value="line" ${ct === 'line' ? 'selected' : ''}>📈 Diagram Garis (Pertumbuhan/Tren)</option>
          <option value="area" ${ct === 'area' ? 'selected' : ''}>⛰️ Diagram Area (Pertumbuhan)</option>
          <option value="pie" ${ct === 'pie' ? 'selected' : ''}>🥧 Diagram Lingkaran (Pie / %)</option>
          <option value="donut" ${ct === 'donut' ? 'selected' : ''}>🍩 Diagram Donat (Pie + Total)</option>
        </select>
      </div>
      <div>
        <small class="muted"><b>Judul di Dalam Grafik (Opsional)</b></small>
        <input type="text" class="ch-title-inp" placeholder="Mis: Pertumbuhan Aset BMN 2025–2026" value="${escapeHtml(chData.title || '')}">
      </div>
      <div>
        <small class="muted"><b>Satuan / Sumbu Nilai (Opsional)</b></small>
        <input type="text" class="ch-unit-inp" placeholder="Mis: Unit / Juta Rp / %" value="${escapeHtml(chData.unitLabel || '')}">
      </div>
    </div>
    <div class="chart-toolbar-bar">
      <label class="inline-controls" style="cursor:pointer;font-size:12.5px;font-weight:600;">
        <input type="checkbox" class="bulk-checkbox ch-show-val" ${showVals ? 'checked' : ''}>
        <span>Tampilkan Angka / Persentase di Grafik</span>
      </label>
      <div class="inline-controls">
        <button type="button" class="btn btn-xs btn-secondary btn-ch-add-series">+ Tambah Seri Perbandingan</button>
        <button type="button" class="btn btn-xs btn-secondary btn-ch-add-row">+ Tambah Baris Kategori</button>
      </div>
    </div>
    <div class="table-responsive">
      <table class="data-table compact-table chart-data-table">
        <thead class="ch-thead"></thead>
        <tbody class="ch-tbody"></tbody>
      </table>
    </div>
    <div class="flowchart-preview cs-chart-preview hidden"></div>
  `;
}

// ===== BUILDER DIAGRAM INTERAKTIF PER BAGIAN / SISIPAN =====
function appendDiagramRowToEl(box, item = {}, onUpdate = null) {
  const row = document.createElement('div');
  row.className = 'dyn-row dyn-row-col';
  const arrowVal = item.arrow || 'down';
  row.innerHTML = `
    <div class="dyn-row-head">
      <span class="dyn-num"></span>
      <input type="text" class="d-judul" placeholder="Judul Tahap (mis: Survei Arsip)" value="${escapeHtml(item.judul || '')}">
      <select class="d-arrow" style="max-width:205px;">
        <option value="down" ${arrowVal === 'down' ? 'selected' : ''}>Panah ke Bawah (↓)</option>
        <option value="right" ${arrowVal === 'right' ? 'selected' : ''}>Panah ke Kanan (→)</option>
        <option value="left" ${arrowVal === 'left' ? 'selected' : ''}>Panah ke Kiri (←)</option>
        <option value="both" ${arrowVal === 'both' ? 'selected' : ''}>Panah Dua Arah (↕)</option>
        <option value="dashed" ${arrowVal === 'dashed' ? 'selected' : ''}>Panah Putus-Putus (⇣)</option>
        <option value="none" ${arrowVal === 'none' ? 'selected' : ''}>Tanpa Panah (Selesai)</option>
      </select>
      <button type="button" class="btn-del" title="Hapus">✕</button>
    </div>
    <div style="width:100%;padding-left:26px;">
      <textarea class="d-desc" rows="2" placeholder="Deskripsi singkat tahap ini (opsional)...">${escapeHtml(item.deskripsi || '')}</textarea>
    </div>
  `;
  const renum = () => {
    box.querySelectorAll(':scope > .dyn-row').forEach((r, i) => {
      const n = r.querySelector('.dyn-num');
      if (n) n.textContent = (i + 1) + '.';
    });
  };
  const triggerUpd = () => { if (onUpdate) onUpdate(); };
  row.querySelector('.d-judul').addEventListener('input', triggerUpd);
  row.querySelector('.d-desc').addEventListener('input', triggerUpd);
  row.querySelector('.d-arrow').addEventListener('change', triggerUpd);
  row.querySelector('.btn-del').onclick = () => { row.remove(); renum(); triggerUpd(); };
  box.appendChild(row);
  renum();
  triggerUpd();
}

function readDiagramFromSectionEl(wrap) {
  const layout = wrap.querySelector('.cs-diag-layout')?.value || 'vertical';
  const items = [];
  wrap.querySelectorAll('.cs-diag-box > .dyn-row').forEach(r => {
    const judul = r.querySelector('.d-judul')?.value.trim() || '';
    const deskripsi = r.querySelector('.d-desc')?.value.trim() || '';
    const arrow = r.querySelector('.d-arrow')?.value || 'down';
    if (judul || deskripsi) items.push({ judul, deskripsi, arrow });
  });
  const diagramMeta = {
    rightBoxText: wrap.querySelector('.cs-diag-right-box')?.value.trim() || '',
    bottomCaption: wrap.querySelector('.cs-diag-bottom-cap')?.value.trim() || '',
    caption: wrap.querySelector('.cs-diag-caption')?.value.trim() || '',
    captionPos: wrap.querySelector('.cs-diag-cap-pos')?.value || 'bottom'
  };
  return { layout, items, diagramMeta };
}

function renderSectionFlowchartPreview(wrap) {
  const prevBox = wrap.querySelector('.cs-diag-preview');
  if (!prevBox) return;
  const { layout, items, diagramMeta } = readDiagramFromSectionEl(wrap);
  const branchOpts = wrap.querySelector('.diag-branch-opts');
  if (branchOpts) branchOpts.classList.toggle('hidden', layout !== 'grouped_branch');
  if (!items.length) {
    prevBox.classList.add('hidden');
    prevBox.innerHTML = '';
    return;
  }
  const svgObj = buildFlowchartSVG(items, layout, diagramMeta);
  prevBox.innerHTML = svgObj ? svgObj.svg : '';
  prevBox.classList.toggle('hidden', !svgObj);
}

// ===== SISIPAN GAMBAR, TABEL & DIAGRAM DI DALAM SETIAP BAGIAN =====
function getSectionUnitInfo(sectionWrap) {
  const t = sectionWrap.querySelector('.cs-type')?.value || 'paragraphs';
  if (t === 'paragraphs') {
    const txt = sectionWrap.querySelector('.cs-text')?.value || '';
    const count = txt.split(/\n+/).map(s => s.trim()).filter(Boolean).length;
    return { count, label: 'Paragraf' };
  }
  if (t === 'list') {
    const count = sectionWrap.querySelectorAll('.cs-list-box > .dyn-row').length;
    return { count, label: 'Poin' };
  }
  if (t === 'blocks') {
    const count = sectionWrap.querySelectorAll('.cs-blocks-box > .dyn-row').length;
    return { count, label: 'Sub-Bagian' };
  }
  return { count: 0, label: t === 'table' ? 'Tabel' : (t === 'chart' ? 'Grafik' : 'Diagram') };
}

function refreshSectionEmbedPlacementOptions(sectionWrap) {
  if (!sectionWrap) return;
  const { count, label } = getSectionUnitInfo(sectionWrap);
  sectionWrap.querySelectorAll('.section-embeds-list > .embed-card .emb-placement').forEach(sel => {
    const curVal = sel.value || sel.dataset.savedVal || 'after';
    const opts = [
      { v: 'before', t: count > 0 ? `Di Awal Bagian (Sebelum ${label} 1)` : `Di Awal Bagian (Sebelum ${label} Utama)` }
    ];
    let maxIdx = count;
    if (curVal.startsWith('after_')) {
      const n = Number(curVal.slice(6)) || 0;
      if (n > maxIdx) maxIdx = n;
    }
    for (let i = 1; i <= maxIdx; i++) {
      opts.push({ v: `after_${i}`, t: `Setelah ${label} ${i}` });
    }
    opts.push({ v: 'after', t: 'Di Akhir Bagian (Setelah Semua Isi)' });

    sel.innerHTML = opts.map(o => `<option value="${o.v}">${escapeHtml(o.t)}</option>`).join('');
    sel.value = opts.some(o => o.v === curVal) ? curVal : 'after';
    sel.dataset.savedVal = sel.value;
  });
}

async function handleEmbedImageUpload(file, card) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    return showToast('Pilih file gambar (JPG / PNG / WebP).', 'warn');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return showToast(`File ${file.name} melebihi batas 100 MB.`, 'error');
  }
  setLoading(true, `Mengoptimalkan & mengunggah gambar "${file.name}"...`, 35);
  try {
    const opt = await optimizeImageFile(file, 1450, 0.84);
    const fileId = await uploadDataUrlToDrive(opt.dataUrl, file.name, opt.mimeType, 'section_img');
    card.dataset.fileId = fileId;
    card.dataset.fileName = file.name;
    const img = card.querySelector('.emb-img-preview');
    const lbl = card.querySelector('.emb-img-filename');
    if (img) {
      img.src = opt.dataUrl;
      img.dataset.fileId = fileId;
      img.classList.remove('hidden');
    }
    if (lbl) lbl.textContent = file.name;
    showToast('Gambar sisipan berhasil diunggah.', 'success');
  } catch (err) {
    showToast('Gagal mengunggah gambar: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

function createEmbedCardElement(sectionWrap, emb = {}) {
  const kind = ['image', 'table', 'diagram', 'chart'].includes(emb.kind) ? emb.kind : 'image';
  const eid = emb.id || ('emb_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6));
  const defaultCapPos = kind === 'table' ? 'top' : 'bottom';
  const capPos = emb.captionPos === 'top' || emb.captionPos === 'bottom' ? emb.captionPos : defaultCapPos;
  const placement = emb.placement || 'after';
  const badgeMap = {
    image: '🖼️ Sisipan Gambar',
    table: '📊 Sisipan Tabel',
    diagram: '🔀 Sisipan Diagram Alur',
    chart: '📈 Sisipan Grafik Data'
  };
  const labelKindMap = {
    image: 'Gambar',
    table: 'Tabel',
    diagram: 'Diagram',
    chart: 'Grafik'
  };
  const capPlaceholderMap = {
    image: 'Mis: Gambar 1.1 Gambar Proses (opsional)',
    table: 'Mis: Tabel 1.1 Alur Kegiatan (opsional)',
    diagram: 'Mis: Gambar 2.1 Diagram Alur (opsional)',
    chart: 'Mis: Grafik 3.1 Perbandingan Data (opsional)'
  };

  const card = document.createElement('div');
  card.className = 'embed-card';
  card.dataset.embedId = eid;
  card.dataset.embedKind = kind;
  if (kind === 'image') {
    card.dataset.fileId = emb.fileId || '';
    card.dataset.fileName = emb.name || '';
  }

  let bodyHtml = '';
  if (kind === 'image') {
    const hasImg = !!emb.dataUrl;
    bodyHtml = `
      <div class="embed-img-wrap">
        <img class="embed-img-preview emb-img-preview ${hasImg ? '' : 'hidden'}" data-file-id="${escapeHtml(emb.fileId || '')}" src="${emb.dataUrl || ''}" alt="Preview">
        <div style="flex:1 1 220px;">
          <input type="file" class="emb-img-file" accept="image/*">
          <div class="muted emb-img-filename" style="font-size:12px;margin-top:4px;">${escapeHtml(emb.name || 'Belum ada gambar dipilih')}</div>
        </div>
      </div>
    `;
  } else if (kind === 'table') {
    bodyHtml = `
      <div class="tbl-builder-controls">
        <div class="inline-controls">
          <small><b>Kolom:</b></small>
          <input type="number" class="cs-tbl-cols-num" min="1" max="15" value="3" style="width:62px;padding:4px 7px;">
          <small><b>Baris:</b></small>
          <input type="number" class="cs-tbl-rows-num" min="1" max="100" value="2" style="width:66px;padding:4px 7px;">
          <button type="button" class="btn btn-xs btn-primary btn-tbl-apply-size">Terapkan Ukuran</button>
        </div>
        <div class="inline-controls">
          <button type="button" class="btn btn-xs btn-secondary btn-tbl-add-col">+ Kolom</button>
          <button type="button" class="btn btn-xs btn-secondary btn-tbl-add-row">+ Baris</button>
        </div>
      </div>
      <div class="table-responsive">
        <table class="data-table compact-table tbl-editor-table">
          <thead class="cs-tbl-thead"></thead>
          <tbody class="cs-tbl-tbody"></tbody>
        </table>
      </div>
    `;
  } else if (kind === 'diagram') {
    const dLayout = emb.layout || 'vertical';
    const dMeta = emb.diagramMeta || {};
    bodyHtml = `
      <div class="inline-controls" style="margin-bottom:8px;">
        <select class="cs-diag-layout" style="width:auto;">
          <option value="vertical" ${dLayout === 'vertical' ? 'selected' : ''}>Tata Letak: Vertikal (Atas ke Bawah)</option>
          <option value="zigzag" ${dLayout === 'zigzag' ? 'selected' : ''}>Tata Letak: 2 Kolom Alur Ular (Zig-Zag)</option>
          <option value="grouped_branch" ${dLayout === 'grouped_branch' ? 'selected' : ''}>Tata Letak: Bingkai Putus-Putus + Tujuan Kanan (Model Bagan)</option>
        </select>
        <button type="button" class="btn btn-xs btn-secondary btn-cs-add-diag">+ Tambah Tahap</button>
      </div>
      <div class="diag-branch-opts ${dLayout === 'grouped_branch' ? '' : 'hidden'}">
        <div>
          <small class="muted"><b>Kotak Tujuan Samping Kanan (Opsional)</b></small>
          <input type="text" class="cs-diag-right-box" placeholder="Mis: UPT Kearsipan" value="${escapeHtml(dMeta.rightBoxText || '')}">
        </div>
        <div>
          <small class="muted"><b>Keterangan Kotak Putus-Putus Bawah (Opsional)</b></small>
          <input type="text" class="cs-diag-bottom-cap" placeholder="Mis: Tahapan penyusutan arsip di bagian umum" value="${escapeHtml(dMeta.bottomCaption || '')}">
        </div>
      </div>
      <div class="dynamic-list cs-diag-box"></div>
      <div class="flowchart-preview cs-diag-preview hidden"></div>
    `;
  } else if (kind === 'chart') {
    bodyHtml = getChartEditorBodyHtml(emb.chartData || {});
  }

  card.innerHTML = `
    <div class="embed-card-head">
      <span class="badge badge-blue">${badgeMap[kind]}</span>
      <div class="inline-controls">
        <button type="button" class="btn-xs btn-outline btn-emb-up" title="Geser Sisipan ke Atas">↑</button>
        <button type="button" class="btn-xs btn-outline btn-emb-dn" title="Geser Sisipan ke Bawah">↓</button>
        <button type="button" class="btn-xs btn-del btn-emb-del" title="Hapus Sisipan">✕ Hapus</button>
      </div>
    </div>
    <div class="embed-meta-grid">
      <div>
        <small class="muted"><b>Penempatan</b></small>
        <select class="emb-placement" data-saved-val="${escapeHtml(placement)}"></select>
      </div>
      <div>
        <small class="muted"><b>Judul ${labelKindMap[kind]} (Opsional)</b></small>
        <input type="text" class="emb-caption" placeholder="${capPlaceholderMap[kind]}" value="${escapeHtml(emb.caption || '')}">
      </div>
      <div>
        <small class="muted"><b>Posisi Judul</b></small>
        <select class="emb-cap-pos">
          <option value="top" ${capPos === 'top' ? 'selected' : ''}>Di Atas</option>
          <option value="bottom" ${capPos === 'bottom' ? 'selected' : ''}>Di Bawah</option>
        </select>
      </div>
    </div>
    ${bodyHtml}
  `;

  const placeSel = card.querySelector('.emb-placement');
  placeSel.addEventListener('change', () => { placeSel.dataset.savedVal = placeSel.value; });

  card.querySelector('.btn-emb-up').onclick = () => {
    if (card.previousElementSibling) card.parentElement.insertBefore(card, card.previousElementSibling);
  };
  card.querySelector('.btn-emb-dn').onclick = () => {
    if (card.nextElementSibling) card.parentElement.insertBefore(card.nextElementSibling, card);
  };
  card.querySelector('.btn-emb-del').onclick = () => card.remove();

  if (kind === 'image') {
    const fileInp = card.querySelector('.emb-img-file');
    fileInp.addEventListener('change', e => {
      handleEmbedImageUpload(e.target.files[0], card);
      fileInp.value = '';
    });
  } else if (kind === 'table') {
    initTableEditorInSection(card, emb.tableData || {});
  } else if (kind === 'diagram') {
    const dBox = card.querySelector('.cs-diag-box');
    card.querySelector('.btn-cs-add-diag').onclick = () => appendDiagramRowToEl(dBox, {}, () => renderSectionFlowchartPreview(card));
    card.querySelector('.cs-diag-layout').addEventListener('change', () => renderSectionFlowchartPreview(card));
    card.querySelector('.cs-diag-right-box').addEventListener('input', () => renderSectionFlowchartPreview(card));
    card.querySelector('.cs-diag-bottom-cap').addEventListener('input', () => renderSectionFlowchartPreview(card));
    const dArr = Array.isArray(emb.diagramItems) ? emb.diagramItems : [];
    if (dArr.length) dArr.forEach(di => appendDiagramRowToEl(dBox, di, () => renderSectionFlowchartPreview(card)));
    renderSectionFlowchartPreview(card);
  } else if (kind === 'chart') {
    initChartEditorInSection(card, emb.chartData || {});
  }

  return card;
}

function collectEmbedsFromSectionEl(sectionWrap) {
  const out = [];
  sectionWrap.querySelectorAll('.section-embeds-list > .embed-card').forEach(card => {
    const id = card.dataset.embedId || ('emb_' + Date.now());
    const kind = card.dataset.embedKind || 'image';
    const placement = card.querySelector('.emb-placement')?.value || 'after';
    const caption = card.querySelector('.emb-caption')?.value.trim() || '';
    const captionPos = card.querySelector('.emb-cap-pos')?.value || (kind === 'table' ? 'top' : 'bottom');

    if (kind === 'image') {
      const fileId = card.dataset.fileId || '';
      const name = card.dataset.fileName || '';
      if (fileId) out.push({ id, kind, placement, caption, captionPos, fileId, name });
    } else if (kind === 'table') {
      const tableData = readTableFromContainer(card);
      tableData.caption = caption;
      tableData.captionPos = captionPos;
      if (tableData.rows.length || tableData.headers.some(Boolean)) {
        out.push({ id, kind, placement, caption, captionPos, tableData });
      }
    } else if (kind === 'diagram') {
      const dObj = readDiagramFromSectionEl(card);
      dObj.diagramMeta.caption = caption;
      dObj.diagramMeta.captionPos = captionPos;
      if (dObj.items.length) {
        out.push({
          id, kind, placement, caption, captionPos,
          layout: dObj.layout,
          diagramItems: dObj.items,
          diagramMeta: dObj.diagramMeta
        });
      }
    } else if (kind === 'chart') {
      const chartData = readChartFromContainer(card);
      chartData.caption = caption;
      chartData.captionPos = captionPos;
      if (chartData.rows.length) {
        out.push({ id, kind, placement, caption, captionPos, chartData });
      }
    }
  });
  return out;
}
function collectSectionImageRefs(report) {
  const refs = [];
  const scanSubs = (subs) => {
    (subs || []).forEach(s => {
      (s && Array.isArray(s.embeds) ? s.embeds : []).forEach(emb => {
        if (emb && emb.kind === 'image' && emb.fileId) refs.push(emb);
      });
    });
  };
  if (report && Array.isArray(report.unifiedBabs)) report.unifiedBabs.forEach(b => scanSubs(b.subs));
  if (report && Array.isArray(report.extraBabs)) report.extraBabs.forEach(b => scanSubs(b.subs));
  return refs;
}

function createCustomSectionElement(sec = {}) {
  const sid = sec.id || ('cs_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6));
  const stype = ['paragraphs', 'list', 'blocks', 'table', 'diagram', 'chart'].includes(sec.type) ? sec.type : 'paragraphs';
  const isStd = !!sec.isStandard;
  const tbl = sec.tableData || {};
  const tblCapPos = tbl.captionPos === 'bottom' ? 'bottom' : 'top';
  const dMeta = sec.diagramMeta || {};
  const diagCapPos = dMeta.captionPos === 'top' ? 'top' : 'bottom';
  const dLayout = sec.layout || 'vertical';
  const chData = sec.chartData || {};
  const chartCapPos = chData.captionPos === 'top' ? 'top' : 'bottom';

  const wrap = document.createElement('div');
  wrap.className = 'bab-sub-item' + (isStd ? '' : ' custom-sub-item');
  wrap.dataset.subKey = sid;
  wrap.innerHTML = `
    <div class="bab-sub-toolbar">
      <div class="bab-sub-title-wrap">
        <span class="bab-sub-letter">A.</span>
        <strong class="cs-head-preview">${escapeHtml(stripFormatMarkers(sec.title) || 'Bagian Tambahan Baru')}</strong>
      </div>
      <div class="inline-controls">
        <button type="button" class="btn-xs btn-outline" onclick="moveBabSubItem(this, -1)" title="Geser ke Atas">↑</button>
        <button type="button" class="btn-xs btn-outline" onclick="moveBabSubItem(this, 1)" title="Geser ke Bawah">↓</button>
        <button type="button" class="btn-xs btn-del btn-del-custom-sec" title="Hapus Bagian Ini">✕ Hapus</button>
      </div>
    </div>
    <div class="custom-sub-meta">
      <div>
        <small class="muted"><b>Judul Bagian / Poin *</b></small>
        <input type="text" class="cs-title" placeholder="Contoh: Latar Belakang / Ruang Lingkup / Alur Kegiatan" value="${escapeHtml(sec.title || '')}">
      </div>
      <div>
        <small class="muted"><b>Format Isi Utama</b></small>
        <select class="cs-type">
          <option value="paragraphs" ${stype === 'paragraphs' ? 'selected' : ''}>Paragraf Narasi</option>
          <option value="list" ${stype === 'list' ? 'selected' : ''}>Daftar Poin Bernomor (1, 2, 3)</option>
          <option value="blocks" ${stype === 'blocks' ? 'selected' : ''}>Judul Sub-Bagian &amp; Sub-Poin</option>
          <option value="table" ${stype === 'table' ? 'selected' : ''}>Tabel (Kolom, Baris &amp; Perataan Bebas)</option>
          <option value="diagram" ${stype === 'diagram' ? 'selected' : ''}>Diagram Alur Otomatis</option>
          <option value="chart" ${stype === 'chart' ? 'selected' : ''}>Grafik / Diagram Data (Batang, Lingkaran, Garis, dll.)</option>
        </select>
      </div>
    </div>

    <!-- 1. PARAGRAF NARASI -->
    <div class="cs-body-paragraphs">
      <textarea class="cs-text" rows="4" placeholder="${escapeHtml(sec.placeholder || 'Tulis paragraf uraian (pisahkan antar paragraf dengan Enter)...')}">${escapeHtml(sec.text || '')}</textarea>
    </div>

    <!-- 2. DAFTAR POIN BERNOMOR -->
    <div class="cs-body-list hidden">
      <input type="text" class="intro-input cs-list-intro" placeholder="${escapeHtml(sec.introPlaceholder || 'Kalimat pengantar (opsional)...')}" value="${escapeHtml(stype === 'list' ? (sec.intro || '') : '')}">
      <div class="dynamic-list cs-list-box"></div>
      <div style="margin-top:8px;">
        <button type="button" class="btn btn-xs btn-secondary btn-cs-add-point">+ Tambah Poin</button>
      </div>
    </div>

    <!-- 3. SUB-BAGIAN & SUB-POIN -->
    <div class="cs-body-blocks hidden">
      <input type="text" class="intro-input cs-blocks-intro" placeholder="${escapeHtml(sec.introPlaceholder || 'Kalimat pengantar (opsional)...')}" value="${escapeHtml(stype === 'blocks' ? (sec.intro || '') : '')}">
      <div class="dynamic-list cs-blocks-box"></div>
      <div style="margin-top:8px;">
        <button type="button" class="btn btn-xs btn-secondary btn-cs-add-block">+ Tambah Sub-Bagian</button>
      </div>
    </div>

    <!-- 4. TABEL -->
    <div class="cs-body-table hidden">
      <textarea class="intro-input cs-tbl-intro" rows="2" placeholder="Teks pengantar di atas tabel (opsional)...">${escapeHtml(tbl.intro || (stype === 'table' ? (sec.intro || '') : ''))}</textarea>
      <div class="caption-row-grid">
        <input type="text" class="intro-input cs-tbl-caption" style="margin-bottom:0;" placeholder="Judul Tabel (opsional), mis: Tabel 1.1 Alur Kegiatan" value="${escapeHtml(tbl.caption || '')}">
        <select class="cs-tbl-cap-pos" title="Posisi judul tabel">
          <option value="top" ${tblCapPos === 'top' ? 'selected' : ''}>Posisi Judul: Di Atas Tabel</option>
          <option value="bottom" ${tblCapPos === 'bottom' ? 'selected' : ''}>Posisi Judul: Di Bawah Tabel</option>
        </select>
      </div>
      <div class="tbl-builder-controls">
        <div class="inline-controls">
          <small><b>Kolom:</b></small>
          <input type="number" class="cs-tbl-cols-num" min="1" max="15" value="3" style="width:62px;padding:4px 7px;">
          <small><b>Baris:</b></small>
          <input type="number" class="cs-tbl-rows-num" min="1" max="100" value="2" style="width:66px;padding:4px 7px;">
          <button type="button" class="btn btn-xs btn-primary btn-tbl-apply-size">Terapkan Ukuran</button>
        </div>
        <div class="inline-controls">
          <button type="button" class="btn btn-xs btn-secondary btn-tbl-add-col">+ Kolom</button>
          <button type="button" class="btn btn-xs btn-secondary btn-tbl-add-row">+ Baris</button>
        </div>
      </div>
      <div class="table-responsive">
        <table class="data-table compact-table tbl-editor-table">
          <thead class="cs-tbl-thead"></thead>
          <tbody class="cs-tbl-tbody"></tbody>
        </table>
      </div>
    </div>

    <!-- 5. DIAGRAM ALUR -->
    <div class="cs-body-diagram hidden">
      <textarea class="intro-input cs-diag-intro" rows="2" placeholder="Teks pengantar di atas diagram (opsional)...">${escapeHtml(stype === 'diagram' ? (sec.intro || '') : '')}</textarea>
      <div class="caption-row-grid">
        <input type="text" class="intro-input cs-diag-caption" style="margin-bottom:0;" placeholder="Judul Diagram (opsional), mis: Gambar 2.1 Diagram Alur" value="${escapeHtml(dMeta.caption || '')}">
        <select class="cs-diag-cap-pos" title="Posisi judul diagram">
          <option value="top" ${diagCapPos === 'top' ? 'selected' : ''}>Posisi Judul: Di Atas Diagram</option>
          <option value="bottom" ${diagCapPos === 'bottom' ? 'selected' : ''}>Posisi Judul: Di Bawah Diagram</option>
        </select>
      </div>
      <div class="inline-controls" style="margin-bottom:10px;">
        <select class="cs-diag-layout" style="width:auto;">
          <option value="vertical" ${dLayout === 'vertical' ? 'selected' : ''}>Tata Letak: Vertikal (Atas ke Bawah)</option>
          <option value="zigzag" ${dLayout === 'zigzag' ? 'selected' : ''}>Tata Letak: 2 Kolom Alur Ular (Zig-Zag)</option>
          <option value="grouped_branch" ${dLayout === 'grouped_branch' ? 'selected' : ''}>Tata Letak: Bingkai Putus-Putus + Tujuan Kanan (Model Bagan)</option>
        </select>
        <button type="button" class="btn btn-xs btn-secondary btn-cs-add-diag">+ Tambah Tahap</button>
      </div>
      <div class="diag-branch-opts ${dLayout === 'grouped_branch' ? '' : 'hidden'}">
        <div>
          <small class="muted"><b>Kotak Tujuan Samping Kanan (Opsional)</b></small>
          <input type="text" class="cs-diag-right-box" placeholder="Mis: UPT Kearsipan" value="${escapeHtml(dMeta.rightBoxText || '')}">
        </div>
        <div>
          <small class="muted"><b>Keterangan Kotak Putus-Putus Bawah (Opsional)</b></small>
          <input type="text" class="cs-diag-bottom-cap" placeholder="Mis: Tahapan penyusutan arsip di bagian umum" value="${escapeHtml(dMeta.bottomCaption || '')}">
        </div>
      </div>
      <div class="dynamic-list cs-diag-box"></div>
      <div class="flowchart-preview cs-diag-preview hidden"></div>
    </div>

    <!-- 6. GRAFIK / DIAGRAM DATA STATISTIK -->
    <div class="cs-body-chart hidden">
      <textarea class="intro-input cs-chart-intro" rows="2" placeholder="Teks pengantar di atas grafik (opsional)...">${escapeHtml(chData.intro || (stype === 'chart' ? (sec.intro || '') : ''))}</textarea>
      <div class="caption-row-grid">
        <input type="text" class="intro-input cs-chart-caption" style="margin-bottom:0;" placeholder="Judul Grafik (opsional), mis: Grafik 3.1 Pertumbuhan Data" value="${escapeHtml(chData.caption || '')}">
        <select class="cs-chart-cap-pos" title="Posisi judul grafik">
          <option value="top" ${chartCapPos === 'top' ? 'selected' : ''}>Posisi Judul: Di Atas Grafik</option>
          <option value="bottom" ${chartCapPos === 'bottom' ? 'selected' : ''}>Posisi Judul: Di Bawah Grafik</option>
        </select>
      </div>
      ${getChartEditorBodyHtml(chData)}
    </div>

    <!-- PANEL SISIPAN GAMBAR / TABEL / DIAGRAM / GRAFIK DATA -->
    <div class="section-embeds-box">
      <div class="section-embeds-head">
        <small class="muted"><b>📎 Sisipkan Gambar / Tabel / Diagram / Grafik di bagian ini (atur penempatan):</b></small>
        <div class="inline-controls">
          <button type="button" class="btn btn-xs btn-outline btn-add-emb-img">+ 🖼️ Gambar</button>
          <button type="button" class="btn btn-xs btn-outline btn-add-emb-tbl">+ 📊 Tabel</button>
          <button type="button" class="btn btn-xs btn-outline btn-add-emb-diag">+ 🔀 Diagram Alur</button>
          <button type="button" class="btn btn-xs btn-outline btn-add-emb-chart">+ 📈 Grafik Data</button>
        </div>
      </div>
      <div class="section-embeds-list"></div>
    </div>
  `;

  const titleInp = wrap.querySelector('.cs-title');
  const titlePrev = wrap.querySelector('.cs-head-preview');
  const typeSel = wrap.querySelector('.cs-type');
  const pBody = wrap.querySelector('.cs-body-paragraphs');
  const lBody = wrap.querySelector('.cs-body-list');
  const bBody = wrap.querySelector('.cs-body-blocks');
  const tBody = wrap.querySelector('.cs-body-table');
  const dBody = wrap.querySelector('.cs-body-diagram');
  const cBody = wrap.querySelector('.cs-body-chart');
  const lBox = wrap.querySelector('.cs-list-box');
  const bBox = wrap.querySelector('.cs-blocks-box');
  const dBox = wrap.querySelector('.cs-diag-box');
  const embedsList = wrap.querySelector('.section-embeds-list');

  let tableInitialized = false;
  const ensureTableReady = () => {
    if (!tableInitialized) {
      initTableEditorInSection(tBody, tbl);
      tableInitialized = true;
    }
  };

  let chartInitialized = false;
  const ensureChartReady = () => {
    if (!chartInitialized) {
      initChartEditorInSection(cBody, chData);
      chartInitialized = true;
    }
  };

  const syncPlacements = () => refreshSectionEmbedPlacementOptions(wrap);

  const syncTypeView = () => {
    const t = typeSel.value;
    pBody.classList.toggle('hidden', t !== 'paragraphs');
    lBody.classList.toggle('hidden', t !== 'list');
    bBody.classList.toggle('hidden', t !== 'blocks');
    tBody.classList.toggle('hidden', t !== 'table');
    dBody.classList.toggle('hidden', t !== 'diagram');
    cBody.classList.toggle('hidden', t !== 'chart');
    if (t === 'table') ensureTableReady();
    if (t === 'diagram') renderSectionFlowchartPreview(dBody);
    if (t === 'chart') ensureChartReady();
    syncPlacements();
  };

  titleInp.addEventListener('input', () => {
    titlePrev.textContent = stripFormatMarkers(titleInp.value.trim()) || 'Bagian Tambahan Baru';
  });
  wrap.querySelector('.cs-text').addEventListener('input', syncPlacements);
  typeSel.addEventListener('change', syncTypeView);

  wrap.querySelector('.btn-cs-add-point').onclick = () => {
    appendSimpleRowToEl(lBox, 'Tulis poin...');
    syncPlacements();
  };
  wrap.querySelector('.btn-cs-add-block').onclick = () => {
    appendBlockRowToEl(bBox, {});
    syncPlacements();
  };
  lBox.addEventListener('click', (e) => { if (e.target.classList.contains('btn-del')) setTimeout(syncPlacements, 0); });
  bBox.addEventListener('click', (e) => { if (e.target.classList.contains('btn-del')) setTimeout(syncPlacements, 0); });

  dBody.querySelector('.btn-cs-add-diag').onclick = () => appendDiagramRowToEl(dBox, {}, () => renderSectionFlowchartPreview(dBody));
  dBody.querySelector('.cs-diag-layout').addEventListener('change', () => renderSectionFlowchartPreview(dBody));
  dBody.querySelector('.cs-diag-right-box').addEventListener('input', () => renderSectionFlowchartPreview(dBody));
  dBody.querySelector('.cs-diag-bottom-cap').addEventListener('input', () => renderSectionFlowchartPreview(dBody));
  wrap.querySelector('.btn-del-custom-sec').onclick = () => {
    wrap.remove();
    refreshAllBabSectionLetters();
  };

  const addEmbedOfKind = (kind, data = {}) => {
    const card = createEmbedCardElement(wrap, { ...data, kind });
    embedsList.appendChild(card);
    syncPlacements();
  };
  wrap.querySelector('.btn-add-emb-img').onclick = () => addEmbedOfKind('image');
  wrap.querySelector('.btn-add-emb-tbl').onclick = () => addEmbedOfKind('table');
  wrap.querySelector('.btn-add-emb-diag').onclick = () => addEmbedOfKind('diagram');
  wrap.querySelector('.btn-add-emb-chart').onclick = () => addEmbedOfKind('chart');

  if (Array.isArray(sec.items) && sec.items.length && stype !== 'diagram') {
    sec.items.forEach(it => appendSimpleRowToEl(lBox, 'Tulis poin...', it));
  }
  if (Array.isArray(sec.blocks) && sec.blocks.length) {
    sec.blocks.forEach(bl => appendBlockRowToEl(bBox, bl));
  }
  if (stype === 'table') ensureTableReady();
  if (stype === 'chart') ensureChartReady();
  const diagArr = Array.isArray(sec.diagramItems) ? sec.diagramItems : (stype === 'diagram' && Array.isArray(sec.items) ? sec.items : []);
  if (diagArr.length) {
    diagArr.forEach(di => appendDiagramRowToEl(dBox, di, () => renderSectionFlowchartPreview(dBody)));
  }
  if (Array.isArray(sec.embeds) && sec.embeds.length) {
    sec.embeds.forEach(emb => embedsList.appendChild(createEmbedCardElement(wrap, emb)));
  }

  syncTypeView();
  return wrap;
}
window.addCustomSectionToBab = function (babNum, sec = {}) {
  const list = document.getElementById(`bab-${babNum}-sections`);
  if (!list) return;
  list.appendChild(createCustomSectionElement(sec));
  refreshAllBabSectionLetters();
};

window.addExtraBabCard = function (bab = {}) {
  const container = document.getElementById('extra-babs-container');
  if (!container) return;
  const bid = bab.id || ('bab_extra_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5));

  const card = document.createElement('div');
  card.className = 'card card-3d extra-bab-card';
  card.dataset.extraBabId = bid;
  card.innerHTML = `
    <div class="card-header">
      <div class="inline-controls" style="flex:1 1 280px;">
        <strong class="extra-bab-roman" style="color:#0f766e;">BAB V —</strong>
        <input type="text" class="extra-bab-title extra-bab-head-input" placeholder="JUDUL BAB TAMBAHAN (mis: EVALUASI & TINDAK LANJUT)" value="${escapeHtml(bab.title || '')}">
      </div>
      <div class="inline-controls">
        <button type="button" class="btn btn-sm btn-primary btn-eb-add-sec">+ Tambah Bagian / Poin</button>
        <button type="button" class="btn-xs btn-outline" onclick="moveExtraBabCard(this, -1)" title="Geser BAB ke Atas">↑</button>
        <button type="button" class="btn-xs btn-outline" onclick="moveExtraBabCard(this, 1)" title="Geser BAB ke Bawah">↓</button>
        <button type="button" class="btn-xs btn-del btn-eb-del">✕ Hapus BAB</button>
      </div>
    </div>
    <div class="bab-sections-list extra-bab-sections"></div>
  `;

  const secList = card.querySelector('.extra-bab-sections');
  card.querySelector('.btn-eb-add-sec').onclick = () => {
    secList.appendChild(createCustomSectionElement({}));
    refreshAllBabSectionLetters();
  };
  card.querySelector('.btn-eb-del').onclick = () => {
    if (!confirm('Hapus BAB tambahan ini beserta seluruh bagiannya?')) return;
    card.remove();
    refreshAllBabSectionLetters();
  };

  container.appendChild(card);
  const subs = Array.isArray(bab.subs) && bab.subs.length ? bab.subs : [{}];
  subs.forEach(s => secList.appendChild(createCustomSectionElement(s)));
  refreshAllBabSectionLetters();
};

function readSectionFromEl(el, includeEmptyIfStandard = false) {
  const id = el.dataset.subKey || ('cs_' + Date.now());
  if (id === 'waktu') {
    const title = document.getElementById('rep-waktu-title')?.value.trim() || 'Waktu dan Tempat Pelaksanaan';
    return { id: 'waktu', title, type: 'waktu' };
  }

  const title = el.querySelector('.cs-title')?.value.trim() || '';
  const type = el.querySelector('.cs-type')?.value || 'paragraphs';
  const text = el.querySelector('.cs-text')?.value.trim() || '';
  const intro = type === 'list'
    ? (el.querySelector('.cs-list-intro')?.value.trim() || '')
    : (type === 'blocks'
      ? (el.querySelector('.cs-blocks-intro')?.value.trim() || '')
      : (type === 'diagram'
        ? (el.querySelector('.cs-diag-intro')?.value.trim() || '')
        : (type === 'chart' ? (el.querySelector('.cs-chart-intro')?.value.trim() || '') : '')));

  const items = [];
  el.querySelectorAll('.cs-list-box > .dyn-row textarea').forEach(t => {
    if (t.value.trim()) items.push(t.value.trim());
  });

  const blocks = [];
  el.querySelectorAll('.cs-blocks-box > .dyn-row').forEach(r => {
    const judul = r.querySelector('.sec-judul')?.value.trim() || '';
    const subItems = [];
    r.querySelectorAll('.sec-sub').forEach(t => { if (t.value.trim()) subItems.push(t.value.trim()); });
    if (judul || subItems.length) blocks.push({ judul, subItems });
  });

  let tableData = null;
  if (type === 'table') {
    tableData = readTableFromContainer(el.querySelector('.cs-body-table') || el);
  }

  let diagramItems = [];
  let layout = 'vertical';
  let diagramMeta = { rightBoxText: '', bottomCaption: '', caption: '', captionPos: 'bottom' };
  if (type === 'diagram') {
    const dObj = readDiagramFromSectionEl(el.querySelector('.cs-body-diagram') || el);
    layout = dObj.layout;
    diagramItems = dObj.items;
    diagramMeta = dObj.diagramMeta;
  }

  let chartData = null;
  if (type === 'chart') {
    chartData = readChartFromContainer(el.querySelector('.cs-body-chart') || el);
  }

  const embeds = collectEmbedsFromSectionEl(el);

  const hasContent = (type === 'paragraphs' && !!text)
    || (type === 'list' && items.length > 0)
    || (type === 'blocks' && blocks.length > 0)
    || (type === 'table' && tableData && (tableData.rows.length > 0 || tableData.headers.some(Boolean)))
    || (type === 'diagram' && diagramItems.length > 0)
    || (type === 'chart' && chartData && chartData.rows.length > 0)
    || embeds.length > 0;

  if (!hasContent && !includeEmptyIfStandard) return null;
  return {
    id,
    title: title || 'Bagian Tambahan',
    type,
    text,
    intro,
    items,
    blocks,
    tableData,
    layout,
    diagramItems,
    diagramMeta,
    chartData,
    embeds
  };
}
function collectDynamicBabStructure() {
  const babTitles = {};
  const babSectionOrders = {};
  const customSections = {};
  const unifiedBabs = [];

  ['1', '2', '3', '4'].forEach(b => {
    const titleVal = document.getElementById(`rep-bab-title-${b}`)?.value.trim() || DEFAULT_BAB_TITLES[b];
    babTitles[b] = titleVal;
    const list = document.getElementById(`bab-${b}-sections`);
    if (!list) return;
    const order = [];
    const customs = [];
    const subs = [];

    list.querySelectorAll(':scope > .bab-sub-item').forEach(el => {
      const key = el.dataset.subKey;
      const isStdKey = (DEFAULT_BAB_ORDER[b] || []).includes(key);
      const parsed = readSectionFromEl(el, isStdKey);
      if (parsed) {
        order.push(parsed.id);
        subs.push(parsed);
        if (!isStdKey) customs.push(parsed);
      }
    });

    babSectionOrders[b] = order;
    customSections[b] = customs;
    unifiedBabs.push({ id: b, title: titleVal, subs });
  });

  const extraBabs = [];
  document.querySelectorAll('#extra-babs-container > .extra-bab-card').forEach(card => {
    const id = card.dataset.extraBabId || ('bab_extra_' + Date.now());
    const title = card.querySelector('.extra-bab-title')?.value.trim() || '';
    const subs = [];
    card.querySelectorAll('.extra-bab-sections > .bab-sub-item').forEach(el => {
      const parsed = readSectionFromEl(el, false);
      if (parsed) subs.push(parsed);
    });
    if (title || subs.length) {
      extraBabs.push({ id, title: title || 'BAGIAN TAMBAHAN', subs });
    }
  });

  return { babTitles, babSectionOrders, customSections, unifiedBabs, extraBabs };
}

function convertLegacyReportToUnifiedBabs(report = {}) {
  const csMap = (report.customSections && typeof report.customSections === 'object') ? report.customSections : {};
  const ordMap = (report.babSectionOrders && typeof report.babSectionOrders === 'object') ? report.babSectionOrders : {};
  const titles = (report.babTitles && typeof report.babTitles === 'object') ? report.babTitles : {};

  const stdData = {
    '1': {
      latar: { id: 'latar', title: 'Latar Belakang', type: 'paragraphs', isStandard: true, text: report.latarBelakang || '' },
      dasar: { id: 'dasar', title: 'Dasar Kegiatan', type: 'list', isStandard: true, intro: report.dasarIntro || '', items: report.dasarKegiatan || [] },
      tujuan: { id: 'tujuan', title: 'Tujuan Kegiatan', type: 'list', isStandard: true, intro: report.tujuanIntro || '', items: report.tujuanKegiatan || [] },
      manfaat: { id: 'manfaat', title: 'Manfaat Kegiatan', type: 'list', isStandard: true, intro: report.manfaatIntro || '', items: report.manfaatKegiatan || [] }
    },
    '2': {
      sasaran: { id: 'sasaran', title: 'Sasaran Kegiatan', type: 'list', isStandard: true, intro: report.sasaranIntro || '', items: report.sasaranKegiatan || [] },
      waktu: { id: 'waktu', title: report.waktuTitle || 'Waktu dan Tempat Pelaksanaan', type: 'waktu', isStandard: true },
      diagram: { id: 'diagram', title: 'Diagram Alur', type: 'diagram', isStandard: true, intro: report.diagramIntro || '', layout: report.diagramLayout || 'vertical', diagramItems: report.diagramAlur || [], diagramMeta: report.diagramMeta || {} }
    },
    '3': {
      kegiatan: { id: 'kegiatan', title: 'Kegiatan Yang Dilaksanakan', type: 'blocks', isStandard: true, intro: report.kegiatanIntro || '', blocks: report.kegiatanDilaksanakan || [] },
      konseptual: { id: 'konseptual', title: 'Konseptual', type: 'blocks', isStandard: true, intro: report.konseptualIntro || '', blocks: report.konseptual || [] },
      hasil: { id: 'hasil', title: 'Hasil Kegiatan', type: 'blocks', isStandard: true, intro: '', blocks: report.hasilKegiatan || [] }
    },
    '4': {
      kesimpulan: { id: 'kesimpulan', title: 'Kesimpulan', type: 'paragraphs', isStandard: true, text: report.kesimpulan || '' },
      rekomendasi: { id: 'rekomendasi', title: 'Rekomendasi Kebijakan', type: 'list', isStandard: true, intro: report.rekomendasiIntro || '', items: report.rekomendasiKebijakan || [] }
    }
  };

  return ['1', '2', '3', '4'].map(b => {
    const pool = new Map();
    Object.keys(stdData[b]).forEach(k => pool.set(k, stdData[b][k]));
    (Array.isArray(csMap[b]) ? csMap[b] : []).forEach(s => { if (s && s.id) pool.set(s.id, s); });

    const ordered = [];
    const used = new Set();
    const order = Array.isArray(ordMap[b]) && ordMap[b].length ? ordMap[b] : DEFAULT_BAB_ORDER[b];
    order.forEach(k => { if (pool.has(k) && !used.has(k)) { ordered.push(pool.get(k)); used.add(k); } });
    pool.forEach((v, k) => { if (!used.has(k)) ordered.push(v); });

    return { id: b, title: titles[b] || DEFAULT_BAB_TITLES[b], subs: ordered };
  });
}

function resetDynamicBabSections() {
  const waktuEl = document.querySelector('#bab-2-sections > .bab-sub-item[data-sub-key="waktu"]');
  const waktuTitleInp = document.getElementById('rep-waktu-title');
  if (waktuTitleInp) waktuTitleInp.value = 'Waktu dan Tempat Pelaksanaan';

  ['1', '2', '3', '4'].forEach(b => {
    const titleInp = document.getElementById(`rep-bab-title-${b}`);
    if (titleInp) titleInp.value = DEFAULT_BAB_TITLES[b];
    const list = document.getElementById(`bab-${b}-sections`);
    if (!list) return;
    list.querySelectorAll(':scope > .bab-sub-item').forEach(el => {
      if (el.dataset.subKey !== 'waktu') el.remove();
    });
    (DEFAULT_BAB_SECTIONS_DEF[b] || []).forEach(def => {
      if (def.id === 'waktu' && waktuEl) {
        list.appendChild(waktuEl);
      } else {
        list.appendChild(createCustomSectionElement({ ...def, isStandard: true }));
      }
    });
  });

  const ebCont = document.getElementById('extra-babs-container');
  if (ebCont) ebCont.innerHTML = '';
  refreshAllBabSectionLetters();
}

function applyDynamicBabStructureToForm(report) {
  const waktuEl = document.querySelector('#bab-2-sections > .bab-sub-item[data-sub-key="waktu"]');
  const waktuTitleInp = document.getElementById('rep-waktu-title');
  if (waktuTitleInp) waktuTitleInp.value = (report && report.waktuTitle) || 'Waktu dan Tempat Pelaksanaan';

  const babs = (report && Array.isArray(report.unifiedBabs) && report.unifiedBabs.length)
    ? report.unifiedBabs
    : convertLegacyReportToUnifiedBabs(report || {});

  ['1', '2', '3', '4'].forEach((b, bi) => {
    const bObj = babs.find(x => String(x.id) === b) || babs[bi] || { title: DEFAULT_BAB_TITLES[b], subs: [] };
    const titleInp = document.getElementById(`rep-bab-title-${b}`);
    if (titleInp) titleInp.value = bObj.title || DEFAULT_BAB_TITLES[b];

    const list = document.getElementById(`bab-${b}-sections`);
    if (!list) return;
    list.querySelectorAll(':scope > .bab-sub-item').forEach(el => {
      if (el.dataset.subKey !== 'waktu') el.remove();
    });

    let placedWaktu = false;
    (bObj.subs || []).forEach(s => {
      if (s.id === 'waktu' || s.type === 'waktu') {
        if (waktuTitleInp && s.title) waktuTitleInp.value = s.title;
        if (waktuEl) { list.appendChild(waktuEl); placedWaktu = true; }
      } else {
        const isStd = (DEFAULT_BAB_ORDER[b] || []).includes(s.id);
        list.appendChild(createCustomSectionElement({ ...s, isStandard: isStd }));
      }
    });
    if (b === '2' && !placedWaktu && waktuEl) list.appendChild(waktuEl);
  });

  const ebCont = document.getElementById('extra-babs-container');
  if (ebCont) ebCont.innerHTML = '';
  if (report && Array.isArray(report.extraBabs)) {
    report.extraBabs.forEach(eb => window.addExtraBabCard(eb));
  }
  refreshAllBabSectionLetters();
}

window.addPesertaRow = function (p = {}) {
  const tbody = document.getElementById('peserta-tbody');
  const defaultNominal = parseNumberFormatted(document.getElementById('rep-nominal-default').value) || '';
  appendPesertaRowToTbody(tbody, p, defaultNominal);
};
// ==================== MULTI DAFTAR BAYAR PER 1 LAPORAN ====================
function appendReportPesertaRow(tbody, p = {}, defaultNominal = '', onUpdateCallback = null) {
  enableTableRowDragSort(tbody, onUpdateCallback);
  const tr = document.createElement('tr');
  const dlId = 'gol-dl-' + Math.random().toString(36).slice(2, 8);
  const opts = GOLONGAN_OPTIONS.map(g => `<option value="${g}">`).join('');
  const initGol = String(p.golongan || '').trim();
  const initPangkat = initGol ? getPangkatByGolongan(initGol) : '';
  const hasSatuan = p.satuan !== undefined && p.satuan !== '' && parseNumberFormatted(p.satuan) > 0;
  const initSatuan = hasSatuan
    ? formatNumberInputVal(p.satuan)
    : (parseNumberFormatted(defaultNominal) > 0 ? formatNumberInputVal(defaultNominal) : '');
  const initJml = Math.max(1, Number(p.jumlahKegiatan || 1));

  tr.innerHTML = `
    <td class="p-no center">
      <div class="row-no-wrap">
        <span class="drag-handle" title="Tarik untuk mengubah urutan">⋮⋮</span>
        <span class="p-no-num"></span>
      </div>
    </td>
    <td><input type="text" class="p-nama" placeholder="Nama lengkap & gelar" value="${escapeHtml(p.nama || '')}"></td>
    <td><input type="text" class="p-jabatan" placeholder="Mis: Ketua / Anggota" value="${escapeHtml(p.jabatan || '')}"></td>
    <td>
      <input type="text" class="p-golongan" list="${dlId}" placeholder="Mis: IV/a" value="${escapeHtml(initGol)}">
      <datalist id="${dlId}">${opts}</datalist>
    </td>
    <td><input type="text" class="p-pangkat" placeholder="Otomatis" value="${escapeHtml(initPangkat)}" readonly tabindex="-1" style="background:#f1f5f9;color:#334155;"></td>
    <td><input type="text" inputmode="numeric" class="p-satuan" placeholder="Rp" value="${escapeHtml(initSatuan)}"></td>
    <td><input type="number" class="p-jml-keg" min="1" step="1" value="${initJml}" style="width:68px;text-align:center;"></td>
    <td class="p-tax center"><span class="badge badge-blue">0%</span></td>
    <td class="center">
      <div class="row-order-actions">
        <button type="button" class="btn-xs btn-outline p-up" title="Geser ke Atas">↑</button>
        <button type="button" class="btn-xs btn-outline p-dn" title="Geser ke Bawah">↓</button>
        <button type="button" class="btn-del" style="padding:4px 7px;" title="Hapus">✕</button>
      </div>
    </td>
  `;

  const golInp = tr.querySelector('.p-golongan');
  const pangkatInp = tr.querySelector('.p-pangkat');
  const satuanInp = tr.querySelector('.p-satuan');
  const jmlInp = tr.querySelector('.p-jml-keg');
  bindRupiahInput(satuanInp);
  bindRowDragHandle(tr);

  const syncRow = () => {
    const golVal = golInp.value.trim();
    pangkatInp.value = getPangkatByGolongan(golVal);
    const rate = getTaxRate(pangkatInp.value, golVal);
    const pct = Math.round(rate * 100);
    const b = tr.querySelector('.p-tax span');
    b.textContent = pct + '%';
    b.className = 'badge ' + (pct === 15 ? 'badge-red' : pct === 5 ? 'badge-blue' : 'badge-green');
    if (onUpdateCallback) onUpdateCallback();
  };

  golInp.addEventListener('input', syncRow);
  golInp.addEventListener('change', syncRow);
  satuanInp.addEventListener('input', () => { if (onUpdateCallback) onUpdateCallback(); });
  jmlInp.addEventListener('input', () => { if (onUpdateCallback) onUpdateCallback(); });
  tr.querySelector('.p-up').onclick = () => {
    if (tr.previousElementSibling) {
      tbody.insertBefore(tr, tr.previousElementSibling);
      renumberTbody(tbody);
    }
  };
  tr.querySelector('.p-dn').onclick = () => {
    if (tr.nextElementSibling) {
      tbody.insertBefore(tr.nextElementSibling, tr);
      renumberTbody(tbody);
    }
  };
  tr.querySelector('.btn-del').onclick = () => {
    tr.remove();
    renumberTbody(tbody);
    if (onUpdateCallback) onUpdateCallback();
  };
  tbody.appendChild(tr);
  syncRow();
  renumberTbody(tbody);
}

function updateDaftarBayarCardSubtotal(card) {
  const bar = card.querySelector('.db-subtotal-bar');
  if (!bar) return;
  let kotor = 0, pajak = 0, bersih = 0, count = 0;
  card.querySelectorAll('.db-peserta-tbody tr').forEach(tr => {
    const nama = tr.querySelector('.p-nama')?.value.trim();
    if (!nama) return;
    count++;
    const sat = parseNumberFormatted(tr.querySelector('.p-satuan')?.value);
    const jml = Math.max(1, Number(tr.querySelector('.p-jml-keg')?.value || 1));
    const k = sat * jml;
    const rate = getTaxRate(tr.querySelector('.p-pangkat')?.value, tr.querySelector('.p-golongan')?.value);
    const pj = Math.round(k * rate);
    kotor += k; pajak += pj; bersih += (k - pj);
  });
  bar.innerHTML = `
    <span>👥 <b>${count}</b> Peserta</span>
    <span>💵 Kotor: <b>Rp ${formatRupiah(kotor)}</b></span>
    <span>🧾 Pajak: <b>Rp ${formatRupiah(pajak)}</b></span>
    <span>✅ Bersih: <b>Rp ${formatRupiah(bersih)}</b></span>
  `;
}

function renumberDaftarBayarCards() {
  const cards = document.querySelectorAll('#daftar-bayar-container .db-card');
  cards.forEach((c, idx) => {
    const title = c.querySelector('.db-card-badge');
    if (title) title.textContent = `Daftar Bayar #${idx + 1}`;
    const delBtn = c.querySelector('.btn-del-db');
    if (delBtn) delBtn.classList.toggle('hidden', cards.length <= 1);
  });
}

function addDaftarBayarCard(db = {}) {
  const container = document.getElementById('daftar-bayar-container');
  if (!container) return;
  const idx = container.querySelectorAll('.db-card').length + 1;
  const dbId = db.id || ('DB-' + Date.now() + '-' + idx);
  const defaultNominal = parseNumberFormatted(document.getElementById('rep-nominal-default')?.value) || '';

  const card = document.createElement('div');
  card.className = 'db-card';
  card.dataset.dbId = dbId;
  card.innerHTML = `
    <div class="db-card-head">
      <div class="inline-controls">
        <span class="badge badge-blue db-card-badge">Daftar Bayar #${idx}</span>
      </div>
      <div class="inline-controls">
        <button type="button" class="btn btn-xs btn-secondary btn-add-db-peserta">+ Tambah Peserta</button>
        <button type="button" class="btn btn-xs btn-del btn-del-db">Hapus Daftar Bayar</button>
      </div>
    </div>
    <div class="db-card-meta">
      <div>
        <small class="muted"><b>Nama / Label Daftar Bayar</b></small>
        <input type="text" class="db-nama" placeholder="Contoh: Daftar Bayar 1 / Panitia / Narasumber" value="${escapeHtml(db.nama || ('Daftar Bayar ' + idx))}">
      </div>
      <div>
        <small class="muted"><b>Judul Kop Khusus (Opsional — kosongkan = ikuti SK)</b></small>
        <input type="text" class="db-judul-override" placeholder="Opsional: nama tim khusus daftar bayar ini" value="${escapeHtml(db.judulOverride || '')}">
      </div>
      <div>
        <small class="muted"><b>Set Jml Keg. Semua</b></small>
        <div class="input-with-btn">
          <input type="number" class="db-bulk-jml" min="1" value="1" style="width:68px;text-align:center;">
          <button type="button" class="btn btn-xs btn-outline btn-apply-db-jml">Set</button>
        </div>
      </div>
    </div>
    <div class="table-responsive">
      <table class="data-table compact-table">
        <thead>
          <tr>
            <th style="width:54px" class="center">No</th>
            <th>Nama Peserta</th>
            <th>Jabatan</th>
            <th>Golongan</th>
            <th>Pangkat</th>
            <th style="width:120px">Satuan (Rp)</th>
            <th style="width:76px">Jml Keg</th>
            <th style="width:60px">Pajak</th>
            <th style="width:104px" class="center">Urut / Hapus</th>
          </tr>
        </thead>
        <tbody class="db-peserta-tbody"></tbody>
      </table>
    </div>
    <div class="db-subtotal-bar"></div>
  `;

  const tbody = card.querySelector('.db-peserta-tbody');
  const onUpd = () => updateDaftarBayarCardSubtotal(card);

  card.querySelector('.btn-add-db-peserta').onclick = () => {
    const nom = parseNumberFormatted(document.getElementById('rep-nominal-default')?.value) || '';
    appendReportPesertaRow(tbody, {}, nom, onUpd);
  };
  card.querySelector('.btn-apply-db-jml').onclick = () => {
    const jmlVal = Math.max(1, Number(card.querySelector('.db-bulk-jml').value || 1));
    tbody.querySelectorAll('.p-jml-keg').forEach(inp => { inp.value = jmlVal; });
    onUpd();
    showToast(`Jumlah kegiatan diset menjadi ${jmlVal} untuk seluruh peserta di daftar bayar ini.`, 'success');
  };
  card.querySelector('.btn-del-db').onclick = () => {
    if (container.querySelectorAll('.db-card').length <= 1) return;
    if (!confirm('Hapus Daftar Bayar ini?')) return;
    card.remove();
    renumberDaftarBayarCards();
  };

  container.appendChild(card);
  const rows = Array.isArray(db.peserta) && db.peserta.length ? db.peserta : [{}];
  rows.forEach(p => appendReportPesertaRow(tbody, p, defaultNominal, onUpd));
  renumberDaftarBayarCards();
  onUpd();
}

function collectDaftarBayarFromForm() {
  const list = [];
  document.querySelectorAll('#daftar-bayar-container .db-card').forEach((card, idx) => {
    const peserta = [];
    card.querySelectorAll('.db-peserta-tbody tr').forEach(tr => {
      const nama = tr.querySelector('.p-nama').value.trim();
      const jabatan = tr.querySelector('.p-jabatan').value.trim();
      const pangkat = tr.querySelector('.p-pangkat').value.trim();
      const golongan = tr.querySelector('.p-golongan').value.trim();
      const satuan = parseNumberFormatted(tr.querySelector('.p-satuan').value);
      const jumlahKegiatan = Math.max(1, Number(tr.querySelector('.p-jml-keg').value || 1));
      if (nama) peserta.push({ nama, jabatan, pangkat, golongan, satuan, jumlahKegiatan });
    });
    list.push({
      id: card.dataset.dbId || ('DB-' + (idx + 1)),
      nama: card.querySelector('.db-nama').value.trim() || ('Daftar Bayar ' + (idx + 1)),
      judulOverride: card.querySelector('.db-judul-override').value.trim(),
      peserta
    });
  });
  return list;
}

function mergeUniquePesertaFromDaftarBayar(dbList) {
  const out = [];
  const seen = new Set();
  (dbList || []).forEach(db => {
    (db.peserta || []).forEach(p => {
      const k = normKey(p.nama);
      if (!k || seen.has(k)) return;
      seen.add(k);
      out.push({
        nama: p.nama, jabatan: p.jabatan || '', pangkat: p.pangkat || '',
        golongan: p.golongan || '', satuan: Number(p.satuan || 0),
        jumlahKegiatan: Math.max(1, Number(p.jumlahKegiatan || 1))
      });
    });
  });
  return out;
}

// ==================== UPLOAD MEDIA HINGGA 100MB + PDF SPLITTER ====================
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function optimizeImageFile(file, maxWidth = 1550, quality = 0.84) {
  const bitmap = await createImageBitmap(file);
  let w = bitmap.width, h = bitmap.height;
  if (w > maxWidth) {
    h = Math.round(h * (maxWidth / w));
    w = maxWidth;
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return { dataUrl: canvas.toDataURL('image/jpeg', quality), mimeType: 'image/jpeg', width: w, height: h };
}

async function uploadDataUrlToDrive(dataUrl, filename, mimeType, category, onProgress) {
  const base64 = dataUrl.split(',')[1];
  const reportId = document.getElementById('rep-id').value || document.getElementById('grp-id').value || 'draft';

  if (base64.length <= CHUNK_CHAR_SIZE) {
    if (onProgress) onProgress(50);
    const res = await apiCall('uploadMediaDirect', { base64, filename, mimeType, category, reportId });
    if (onProgress) onProgress(100);
    await MediaCacheDB.set(res.fileId, dataUrl);
    return res.fileId;
  }

  const uploadId = 'UP_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  const totalChunks = Math.ceil(base64.length / CHUNK_CHAR_SIZE);
  const tempIds = [];
  for (let i = 0; i < totalChunks; i++) {
    const chunkBase64 = base64.slice(i * CHUNK_CHAR_SIZE, (i + 1) * CHUNK_CHAR_SIZE);
    const cRes = await apiCall('uploadMediaChunk', { uploadId, chunkIndex: i, chunkBase64 });
    tempIds.push(cRes.tempId);
    if (onProgress) onProgress(Math.round(((i + 1) / (totalChunks + 1)) * 100));
  }
  const fRes = await apiCall('uploadMediaFinalize', { tempIds, filename, mimeType, category, reportId });
  if (onProgress) onProgress(100);
  await MediaCacheDB.set(fRes.fileId, dataUrl);
  return fRes.fileId;
}

async function handleSkFileUpload(fileList, targetType = 'sk') {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  for (const f of files) {
    if (f.size > MAX_UPLOAD_BYTES) {
      showToast(`File ${f.name} melebihi batas 100 MB.`, 'error');
      return;
    }
  }
  const targetArr = targetType === 'grp-sk' ? STATE.grpSkMedia : STATE.skMedia;
  setLoading(true, 'Memproses file Surat Keputusan...', 5);
  try {
    let processedCount = 0;
    for (const file of files) {
      if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        if (!window.pdfjsLib) throw new Error('Library PDF.js belum termuat. Refresh halaman.');
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        const objUrl = URL.createObjectURL(file);
        const pdf = await pdfjsLib.getDocument(objUrl).promise;
        for (let p = 1; p <= pdf.numPages; p++) {
          setLoading(true, `Mengurai PDF "${file.name}" hal. ${p}/${pdf.numPages}...`, Math.round((p / pdf.numPages) * 45));
          const page = await pdf.getPage(p);
          const vp0 = page.getViewport({ scale: 1 });
          const scale = Math.min(2.0, 1450 / vp0.width);
          const vp = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = vp.width;
          canvas.height = vp.height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;

          const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
          const pageName = `${file.name.replace(/\.pdf$/i, '')}_hal_${p}.jpg`;
          setLoading(true, `Mengunggah hal. ${p}/${pdf.numPages} ke Drive...`, 50 + Math.round((p / pdf.numPages) * 50));
          const fileId = await uploadDataUrlToDrive(dataUrl, pageName, 'image/jpeg', 'sk');
          targetArr.push({ fileId, name: pageName, dataUrl });
          renderMediaList(targetType);
        }
        URL.revokeObjectURL(objUrl);
      } else if (file.type.startsWith('image/')) {
        setLoading(true, `Mengoptimalkan "${file.name}"...`, 30);
        const opt = await optimizeImageFile(file, 1550, 0.85);
        setLoading(true, `Mengunggah "${file.name}" ke Drive...`, 70);
        const fileId = await uploadDataUrlToDrive(opt.dataUrl, file.name, opt.mimeType, 'sk');
        targetArr.push({ fileId, name: file.name, dataUrl: opt.dataUrl });
        renderMediaList(targetType);
      }
      processedCount++;
    }
    showToast(`Berhasil mengunggah ${processedCount} file SK.`, 'success');
  } catch (err) {
    showToast('Gagal memproses SK: ' + err.message, 'error');
  } finally {
    setLoading(false);
    const inp = document.getElementById(targetType === 'grp-sk' ? 'input-grp-sk-files' : 'input-sk-files');
    if (inp) inp.value = '';
  }
}

async function handleLampiranFileUpload(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  for (const f of files) {
    if (f.size > MAX_UPLOAD_BYTES) {
      showToast(`File ${f.name} melebihi batas 100 MB.`, 'error');
      return;
    }
  }
  setLoading(true, 'Mengoptimalkan & mengunggah foto lampiran...', 10);
  try {
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file.type.startsWith('image/')) continue;
      setLoading(true, `Memproses lampiran ${i + 1}/${files.length}: ${file.name}`, Math.round(((i + 0.5) / files.length) * 100));
      const opt = await optimizeImageFile(file, 1400, 0.82);
      const fileId = await uploadDataUrlToDrive(opt.dataUrl, file.name, opt.mimeType, 'lampiran');
      STATE.lampiranMedia.push({ fileId, name: file.name, caption: '', dataUrl: opt.dataUrl });
      renderMediaList('lampiran');
    }
    showToast('Foto lampiran berhasil diunggah.', 'success');
  } catch (err) {
    showToast('Gagal unggah lampiran: ' + err.message, 'error');
  } finally {
    setLoading(false);
    document.getElementById('input-lampiran-files').value = '';
  }
}

function renderMediaList(type) {
  const list = type === 'grp-sk' ? STATE.grpSkMedia : (type === 'sk' ? STATE.skMedia : STATE.lampiranMedia);
  const containerId = type === 'grp-sk' ? 'grp-sk-preview-list' : (type === 'sk' ? 'sk-preview-list' : 'lampiran-preview-list');
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = '';
  list.forEach((m, idx) => {
    const card = document.createElement('div');
    card.className = 'media-card';
    card.innerHTML = `
      <img src="${m.dataUrl || ''}" alt="${escapeHtml(m.name)}">
      <div class="media-card-body">
        <div class="media-meta">
          <span>Hal. ${idx + 1}</span>
          <div>
            ${idx > 0 ? `<button type="button" class="btn-xs btn-outline m-up">↑</button>` : ''}
            ${idx < list.length - 1 ? `<button type="button" class="btn-xs btn-outline m-dn">↓</button>` : ''}
            <button type="button" class="btn-xs btn-del m-del">✕</button>
          </div>
        </div>
        ${type === 'lampiran'
          ? `<input type="text" class="m-cap" placeholder="Keterangan foto (opsional)" value="${escapeHtml(m.caption || '')}">`
          : `<small class="muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(m.name)}</small>`}
      </div>
    `;
    const up = card.querySelector('.m-up');
    const dn = card.querySelector('.m-dn');
    if (up) up.onclick = () => { [list[idx - 1], list[idx]] = [list[idx], list[idx - 1]]; renderMediaList(type); };
    if (dn) dn.onclick = () => { [list[idx + 1], list[idx]] = [list[idx], list[idx + 1]]; renderMediaList(type); };
    card.querySelector('.m-del').onclick = () => { list.splice(idx, 1); renderMediaList(type); };
    const cap = card.querySelector('.m-cap');
    if (cap) cap.oninput = (e) => { m.caption = e.target.value; };
    container.appendChild(card);
  });
}

async function ensureMediaDataUrls(mediaRefs) {
  const missingIds = [];
  for (const m of mediaRefs) {
    if (!m.dataUrl && m.fileId) {
      const cached = await MediaCacheDB.get(m.fileId);
      if (cached) m.dataUrl = cached;
      else missingIds.push(m.fileId);
    }
  }
  if (missingIds.length) {
    for (let i = 0; i < missingIds.length; i += 6) {
      const batch = missingIds.slice(i, i + 6);
      const res = await apiCall('getMediaBatch', { fileIds: batch }, true);
      for (const fid of batch) {
        const dUrl = res.items && res.items[fid] ? res.items[fid] : '';
        if (dUrl) await MediaCacheDB.set(fid, dUrl);
        mediaRefs.forEach(m => { if (m.fileId === fid) m.dataUrl = dUrl; });
      }
    }
  }
}

// ==================== SMART IMPORT EXCEL MULTI-LAPORAN + TEMPLATE ====================
function parseIndoDateFromText(s) {
  const m = String(s || '').match(/(\d{1,2})\s+(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember)\s+(\d{4})/i);
  if (!m) return '';
  const d = String(Number(m[1])).padStart(2, '0');
  const mo = String(BULAN_MAP[m[2].toLowerCase()]).padStart(2, '0');
  return `${m[3]}-${mo}-${d}`;
}

function parseExcelFlexibleDate(val) {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(2, '0')}-${String(val.getDate()).padStart(2, '0')}`;
  }
  if (typeof val === 'object' && val.result !== undefined) {
    return parseExcelFlexibleDate(val.result);
  }
  if (typeof val === 'number' && val > 20000 && val < 80000) {
    const dt = new Date(Math.round((val - 25569) * 86400 * 1000));
    if (!isNaN(dt.getTime())) {
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    }
  }
  const str = extractExcelCellText(val);
  if (!str) return '';
  const indo = parseIndoDateFromText(str);
  if (indo) return indo;
  return normalizeIsoDate(str);
}

function parseMultilineListFromCell(text) {
  return String(text || '')
    .split(/\r?\n+/)
    .map(l => l.replace(/^(\d+[\.\)]|[•\-–—\*])\s*/, '').trim())
    .filter(Boolean);
}

function normalizeDiagramLayoutExcel(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (/zigzag|zig-zag|ular/.test(v)) return 'zigzag';
  if (/grouped|branch|bagan|bingkai/.test(v)) return 'grouped_branch';
  return 'vertical';
}

function normalizeCaptionPosExcel(raw, defaultPos = 'top') {
  const v = String(raw || '').trim().toLowerCase();
  if (/atas|top/.test(v)) return 'top';
  if (/bawah|bottom/.test(v)) return 'bottom';
  return defaultPos;
}

function normalizeEmbedPlacementExcel(raw) {
  const v = String(raw || '').trim().toLowerCase().replace(/\s+/g, '_');
  if (!v || v === 'akhir' || v === 'after') return 'after';
  if (v === 'awal' || v === 'before') return 'before';
  const m = v.match(/^(?:setelah|after)_?(\d+)$/);
  if (m) return 'after_' + Number(m[1]);
  return 'after';
}

function formatEmbedPlacementExcel(val) {
  if (val === 'before') return 'awal';
  if (val && val.startsWith('after_')) return 'setelah_' + val.slice(6);
  return 'akhir';
}

function encodeTableCellExcel(str) {
  return String(str ?? '').trim().replace(/\r?\n/g, ' [br] ').replace(/\|/g, '/');
}

function decodeTableCellExcel(str) {
  return String(str ?? '').replace(/\s*\[br\]\s*/gi, '\n').trim();
}

function parseDiagramBlockFromExcelLines(lines, defaultLayout = 'vertical') {
  let intro = '';
  let layout = normalizeDiagramLayoutExcel(defaultLayout);
  const diagramMeta = { rightBoxText: '', bottomCaption: '', caption: '', captionPos: 'bottom' };
  const items = [];
  const validArrows = new Set(['down', 'right', 'left', 'both', 'dashed', 'none']);

  (lines || []).forEach(rawLn => {
    const ln = String(rawLn || '').trim();
    if (!ln) return;
    if (/^pengantar\s*:/i.test(ln)) { intro = ln.replace(/^pengantar\s*:\s*/i, '').trim(); return; }
    if (/^(tata\s*letak|layout)\s*:/i.test(ln)) { layout = normalizeDiagramLayoutExcel(ln.replace(/^(tata\s*letak|layout)\s*:\s*/i, '')); return; }
    if (/^(judul\s*diagram|judul)\s*:/i.test(ln)) {
      const rest = ln.replace(/^(judul\s*diagram|judul)\s*:\s*/i, '').trim();
      const parts = rest.split('|').map(x => x.trim());
      diagramMeta.caption = parts[0] || '';
      if (parts[1]) diagramMeta.captionPos = normalizeCaptionPosExcel(parts[1], 'bottom');
      return;
    }
    if (/^(tujuan\s*kanan|kotak\s*kanan)\s*:/i.test(ln)) { diagramMeta.rightBoxText = decodeTableCellExcel(ln.replace(/^(tujuan\s*kanan|kotak\s*kanan)\s*:\s*/i, '')); return; }
    if (/^(keterangan\s*bawah|caption\s*bawah)\s*:/i.test(ln)) { diagramMeta.bottomCaption = decodeTableCellExcel(ln.replace(/^(keterangan\s*bawah|caption\s*bawah)\s*:\s*/i, '')); return; }

    const clean = ln.replace(/^\d+[\.\)]\s*/, '').trim();
    const parts = clean.split('|').map(x => x.trim());
    if (parts.length >= 2) {
      const lastLower = parts[parts.length - 1].toLowerCase();
      let arrow = 'down';
      let deskripsi = parts[1] || '';
      if (parts.length >= 3 && validArrows.has(lastLower)) {
        arrow = lastLower;
        deskripsi = parts.slice(1, -1).join(' | ').trim();
      } else if (parts.length === 2 && validArrows.has(lastLower)) {
        arrow = lastLower;
        deskripsi = '';
      } else {
        deskripsi = parts.slice(1).join(' | ').trim();
      }
      items.push({ judul: parts[0], deskripsi, arrow });
    } else {
      const dashMatch = clean.match(/^(.+?)\s+[—–]\s+(.+)$/);
      if (dashMatch) items.push({ judul: dashMatch[1].trim(), deskripsi: dashMatch[2].trim(), arrow: 'down' });
      else items.push({ judul: clean, deskripsi: '', arrow: 'down' });
    }
  });

  if (items.length && items[items.length - 1].arrow === 'down') {
    items[items.length - 1].arrow = 'none';
  }
  return { intro, layout, items, diagramMeta };
}

function parseDiagramFromExcelCell(text, defaultLayout = 'vertical') {
  const lines = String(text || '').split(/\r?\n+/);
  return parseDiagramBlockFromExcelLines(lines, defaultLayout);
}

function serializeDiagramBlockForExcel(intro, layout, items, meta = {}, includeMetaHeader = true) {
  const lines = [];
  if (includeMetaHeader) {
    if (intro) lines.push('Pengantar: ' + String(intro).trim());
    if (layout && layout !== 'vertical') lines.push('Tata Letak: ' + layout);
  }
  if (meta && meta.caption) {
    lines.push(`Judul Diagram: ${String(meta.caption).trim()} | ${meta.captionPos === 'top' ? 'atas' : 'bawah'}`);
  }
  if (meta && meta.rightBoxText) lines.push('Tujuan Kanan: ' + encodeTableCellExcel(meta.rightBoxText));
  if (meta && meta.bottomCaption) lines.push('Keterangan Bawah: ' + encodeTableCellExcel(meta.bottomCaption));
  (items || []).forEach((d, idx) => {
    const j = String(d.judul || '').trim();
    const desc = String(d.deskripsi || '').trim();
    const arr = d.arrow || (idx === items.length - 1 ? 'none' : 'down');
    const needArrow = (idx < items.length - 1 && arr !== 'down') || (idx === items.length - 1 && arr !== 'none');
    if (desc && needArrow) lines.push(`${j} | ${desc} | ${arr}`);
    else if (desc) lines.push(`${j} | ${desc}`);
    else if (needArrow) lines.push(`${j} | ${arr}`);
    else if (j) lines.push(j);
  });
  return lines.join('\n');
}

function parseTableBlockFromExcelLines(lines, defaultCaption = '', defaultCapPos = 'top') {
  let intro = '';
  let caption = defaultCaption;
  let captionPos = defaultCapPos;
  let colModes = [];
  let colAligns = [];
  const dataLines = [];

  (lines || []).forEach(rawLn => {
    const ln = String(rawLn || '').trim();
    if (!ln) return;
    if (/^pengantar\s*:/i.test(ln)) { intro = ln.replace(/^pengantar\s*:\s*/i, '').trim(); return; }
    if (/^(judul\s*tabel|judul)\s*:/i.test(ln)) {
      const rest = ln.replace(/^(judul\s*tabel|judul)\s*:\s*/i, '').trim();
      const parts = rest.split('|').map(x => x.trim());
      caption = parts[0] || '';
      if (parts[1]) captionPos = normalizeCaptionPosExcel(parts[1], 'top');
      return;
    }
    if (/^(lebar\s*kolom|kolom)\s*:/i.test(ln)) {
      const rest = ln.replace(/^(lebar\s*kolom|kolom)\s*:\s*/i, '').trim();
      colModes = rest.split('|').map(x => (/fit|sesuai|isi|auto/i.test(x) ? 'fit' : 'standar'));
      return;
    }
    if (/^(perataan\s*kolom|rata\s*kolom|align)\s*:/i.test(ln)) {
      const rest = ln.replace(/^(perataan\s*kolom|rata\s*kolom|align)\s*:\s*/i, '').trim();
      colAligns = rest.split('|').map(x => {
        const k = x.trim().toLowerCase();
        if (/mid|tengah|center/.test(k)) return 'center';
        if (/kanan|right/.test(k)) return 'right';
        if (/justify|kiri[\s-]*kanan/.test(k)) return 'justify';
        return 'left';
      });
      return;
    }
    dataLines.push(ln);
  });

  if (!dataLines.length) {
    return { intro, caption, captionPos, headers: [], colModes: [], colAligns: [], rows: [] };
  }
  const headers = dataLines[0].split('|').map(decodeTableCellExcel);
  const numCols = Math.max(1, headers.length);
  const normModes = Array.from({ length: numCols }, (_, i) => (colModes[i] === 'fit' ? 'fit' : 'standar'));
  const normAligns = Array.from({ length: numCols }, (_, i) => normalizeColAlignVal(colAligns[i]));
  const rows = dataLines.slice(1).map(ln => {
    const cells = ln.split('|').map(decodeTableCellExcel);
    while (cells.length < numCols) cells.push('');
    return cells.slice(0, numCols);
  }).filter(r => r.some(c => c !== ''));

  return { intro, caption, captionPos, headers, colModes: normModes, colAligns: normAligns, rows };
}

function serializeTableBlockForExcel(tbl, includeIntroAndCaption = true) {
  if (!tbl) return '';
  const lines = [];
  if (includeIntroAndCaption) {
    if (tbl.intro) lines.push('Pengantar: ' + String(tbl.intro).trim());
    if (tbl.caption) lines.push(`Judul Tabel: ${String(tbl.caption).trim()} | ${tbl.captionPos === 'bottom' ? 'bawah' : 'atas'}`);
  }
  const headers = tbl.headers || [];
  const modes = Array.isArray(tbl.colModes) ? tbl.colModes : [];
  if (modes.some(m => m === 'fit')) {
    lines.push('Lebar Kolom: ' + headers.map((_, i) => (modes[i] === 'fit' ? 'fit' : 'standar')).join(' | '));
  }
   const aligns = Array.isArray(tbl.colAligns) ? tbl.colAligns : [];
if (aligns.some(a => a && a !== 'left')) {
  lines.push('Perataan Kolom: ' + headers.map((_, i) => normalizeColAlignVal(aligns[i])).join(' | '));
}
  if (headers.length) lines.push(headers.map(encodeTableCellExcel).join(' | '));
  (tbl.rows || []).forEach(r => {
    if (Array.isArray(r) && r.some(c => String(c || '').trim() !== '')) {
      lines.push(r.map(encodeTableCellExcel).join(' | '));
    }
  });
  return lines.join('\n');
}

function parseBlocksFromExcelCell(text) {
  const lines = String(text || '')
    .split(/\r?\n+/)
    .map(l => l.trim())
    .filter(Boolean);
  const blocks = [];

  lines.forEach(ln => {
    const pipeIdx = ln.indexOf('|');
    if (pipeIdx !== -1) {
      const judul = ln.slice(0, pipeIdx).replace(/^\d+[\.\)]\s*/, '').trim();
      const rhs = ln.slice(pipeIdx + 1).trim();
      const subItems = rhs
        ? rhs.split(/\s*;\s*/).map(s => s.replace(/^[•\-–—]\s*/, '').trim()).filter(Boolean)
        : [];
      blocks.push({ judul, subItems });
    } else if (/^[•\-–—\*]\s+/.test(ln) && blocks.length) {
      blocks[blocks.length - 1].subItems.push(ln.replace(/^[•\-–—\*]\s+/, '').trim());
    } else {
      const clean = ln.replace(/^\d+[\.\)]\s*/, '').trim();
      blocks.push({ judul: clean, subItems: [] });
    }
  });
  return blocks;
}

function serializeEmbedsForExcel(embeds) {
  const lines = [];
  (embeds || []).forEach(emb => {
    if (!emb || emb.kind === 'image') return;
    const place = formatEmbedPlacementExcel(emb.placement);
    const cap = String(emb.caption || '').trim();
    const pos = emb.captionPos === 'top' ? 'atas' : 'bawah';
    if (emb.kind === 'table' && emb.tableData) {
      lines.push(`@SISIPAN | tabel | ${place} | ${cap} | ${emb.captionPos === 'bottom' ? 'bawah' : 'atas'}`);
      const tStr = serializeTableBlockForExcel(emb.tableData, false);
      if (tStr) lines.push(tStr);
    } else if (emb.kind === 'diagram' && (emb.diagramItems || []).length) {
      lines.push(`@SISIPAN | diagram | ${place} | ${cap} | ${pos}`);
      const dStr = serializeDiagramBlockForExcel('', emb.layout || 'vertical', emb.diagramItems, {
        rightBoxText: emb.diagramMeta && emb.diagramMeta.rightBoxText,
        bottomCaption: emb.diagramMeta && emb.diagramMeta.bottomCaption
      }, true);
      if (dStr) lines.push(dStr);
    }
  });
  return lines.join('\n');
}

function parseEmbedChunksFromLines(embedGroups) {
  const embeds = [];
  (embedGroups || []).forEach((grp, idx) => {
    if (!grp.length) return;
    const parts = grp[0].split('|').map(x => x.trim());
    const rawKind = (parts[1] || '').toLowerCase();
    const placement = normalizeEmbedPlacementExcel(parts[2] || 'akhir');
    const caption = parts[3] || '';
    const body = grp.slice(1);
    const id = 'emb_xls_' + Date.now() + '_' + idx;

    if (/tabel|table/.test(rawKind)) {
      const captionPos = normalizeCaptionPosExcel(parts[4] || 'atas', 'top');
      const tableData = parseTableBlockFromExcelLines(body, caption, captionPos);
      if (tableData.headers.length || tableData.rows.length) {
        embeds.push({ id, kind: 'table', placement, caption: tableData.caption || caption, captionPos: tableData.captionPos || captionPos, tableData });
      }
    } else if (/diagram|alur|bagan/.test(rawKind)) {
      const captionPos = normalizeCaptionPosExcel(parts[4] || 'bawah', 'bottom');
      const dObj = parseDiagramBlockFromExcelLines(body, 'vertical');
      if (dObj.items.length) {
        dObj.diagramMeta.caption = dObj.diagramMeta.caption || caption;
        dObj.diagramMeta.captionPos = captionPos;
        embeds.push({
          id, kind: 'diagram', placement,
          caption: dObj.diagramMeta.caption, captionPos,
          layout: dObj.layout, diagramItems: dObj.items, diagramMeta: dObj.diagramMeta
        });
      }
    }
  });
  return embeds;
}

function serializeCustomSectionsForExcel(arr) {
  return (arr || []).map((s, idx) => {
    const sid = s.id || (`cs_${idx + 1}`);
    const typeMap = { paragraphs: 'paragraf', list: 'poin', blocks: 'subbagian', table: 'tabel', diagram: 'diagram' };
    const tLabel = typeMap[s.type] || 'paragraf';
    const lines = [`## ${String(s.title || '').trim()} | ${tLabel} | id:${sid}`];
    if (s.type === 'paragraphs') {
      if (s.text) lines.push(String(s.text).trim());
    } else if (s.type === 'list') {
      if (s.intro) lines.push('Pengantar: ' + String(s.intro).trim());
      (s.items || []).forEach(it => { if (String(it || '').trim()) lines.push(String(it).trim()); });
    } else if (s.type === 'blocks') {
      if (s.intro) lines.push('Pengantar: ' + String(s.intro).trim());
      (s.blocks || []).forEach(b => {
        const subs = (b.subItems || []).map(x => String(x || '').trim()).filter(Boolean);
        if (subs.length) lines.push(`${String(b.judul || '').trim()} | ${subs.join(' ; ')}`);
        else if (String(b.judul || '').trim()) lines.push(String(b.judul).trim());
      });
    } else if (s.type === 'table' && s.tableData) {
      const tStr = serializeTableBlockForExcel(s.tableData, true);
      if (tStr) lines.push(tStr);
    } else if (s.type === 'diagram') {
      const dStr = serializeDiagramBlockForExcel(s.intro || '', s.layout || 'vertical', s.diagramItems || s.items || [], s.diagramMeta || {}, true);
      if (dStr) lines.push(dStr);
    }
    const embStr = serializeEmbedsForExcel(s.embeds || []);
    if (embStr) lines.push(embStr);
    return lines.join('\n');
  }).join('\n===\n');
}

function parseCustomSectionsFromExcelCell(cellText, prefix = 'cs') {
  const raw = String(cellText || '').trim();
  if (!raw) return [];
  const chunks = raw.split(/\r?\n\s*===\s*\r?\n/);
  const out = [];
  chunks.forEach((ch, idx) => {
    const lines = ch.split(/\r?\n/);
    while (lines.length && !lines[0].trim()) lines.shift();
    if (!lines.length) return;
    let header = lines[0].trim();
    const restLines = lines.slice(1);
    if (header.startsWith('##')) header = header.slice(2).trim();
    const parts = header.split('|').map(p => p.trim());
    const title = parts[0] || `Bagian Tambahan ${idx + 1}`;
    const rawType = (parts[1] || 'paragraf').toLowerCase();
    let sid = '';
    for (let i = 1; i < parts.length; i++) {
      if (parts[i].toLowerCase().startsWith('id:')) sid = parts[i].slice(3).trim();
    }
    if (!sid) sid = `${prefix}_${idx + 1}`;
    const type = /tabel|table/.test(rawType)
      ? 'table'
      : (/diagram|bagan|alur/.test(rawType)
        ? 'diagram'
        : (/poin|list/.test(rawType)
          ? 'list'
          : (/sub|block/.test(rawType) ? 'blocks' : 'paragraphs')));

    // Pisahkan isi utama & blok @SISIPAN
    const mainLines = [];
    const embedGroups = [];
    let curEmbed = null;
    restLines.forEach(ln => {
      if (/^@SISIPAN\b/i.test(ln.trim())) {
        curEmbed = [ln.trim()];
        embedGroups.push(curEmbed);
      } else if (curEmbed) {
        curEmbed.push(ln);
      } else {
        mainLines.push(ln);
      }
    });

    let bodyLines = mainLines.slice();
    let intro = '';
    if ((type === 'list' || type === 'blocks') && bodyLines.length && /^pengantar\s*:/i.test(bodyLines[0].trim())) {
      intro = bodyLines[0].trim().replace(/^pengantar\s*:\s*/i, '');
      bodyLines = bodyLines.slice(1);
    }

    const obj = {
      id: sid,
      title,
      type,
      text: '',
      intro,
      items: [],
      blocks: [],
      tableData: null,
      layout: 'vertical',
      diagramItems: [],
      diagramMeta: { rightBoxText: '', bottomCaption: '', caption: '', captionPos: 'bottom' },
      embeds: parseEmbedChunksFromLines(embedGroups)
    };

    if (type === 'paragraphs') {
      obj.text = bodyLines.join('\n').trim();
    } else if (type === 'list') {
      obj.items = parseMultilineListFromCell(bodyLines.join('\n'));
    } else if (type === 'blocks') {
      obj.blocks = parseBlocksFromExcelCell(bodyLines.join('\n'));
    } else if (type === 'table') {
      obj.tableData = parseTableBlockFromExcelLines(bodyLines);
    } else if (type === 'diagram') {
      const dObj = parseDiagramBlockFromExcelLines(bodyLines, 'vertical');
      obj.intro = dObj.intro;
      obj.layout = dObj.layout;
      obj.diagramItems = dObj.items;
      obj.diagramMeta = dObj.diagramMeta;
    }
    out.push(obj);
  });
  return out;
}

function serializeExtraBabsForExcel(extraBabs) {
  return (extraBabs || []).map((eb, idx) => {
    const title = String(eb.title || `BAB TAMBAHAN ${idx + 1}`).trim();
    const subsStr = serializeCustomSectionsForExcel(eb.subs || []);
    return `# BAB: ${title}\n${subsStr}`;
  }).join('\n###\n');
}

function parseExtraBabsFromExcelCell(cellText) {
  const raw = String(cellText || '').trim();
  if (!raw) return [];
  const babChunks = raw.split(/\r?\n\s*###\s*\r?\n/);
  const out = [];
  babChunks.forEach((chunk, bi) => {
    const lines = chunk.split(/\r?\n/);
    while (lines.length && !lines[0].trim()) lines.shift();
    if (!lines.length) return;
    let babTitle = `BAB TAMBAHAN ${bi + 1}`;
    let rest = lines;
    if (/^#\s*BAB\s*:/i.test(lines[0].trim())) {
      babTitle = lines[0].trim().replace(/^#\s*BAB\s*:\s*/i, '').trim() || babTitle;
      rest = lines.slice(1);
    }
    const subs = parseCustomSectionsFromExcelCell(rest.join('\n'), `eb${bi + 1}_s`);
    if (babTitle || subs.length) {
      out.push({ id: `bab_extra_${bi + 1}`, title: babTitle, subs });
    }
  });
  return out;
}

function serializeBabOrdersForExcel(orders) {
  if (!orders || typeof orders !== 'object') return '';
  const lines = [];
  ['1', '2', '3', '4'].forEach(k => {
    if (Array.isArray(orders[k]) && orders[k].length) {
      lines.push(`BAB${k}: ${orders[k].join(', ')}`);
    }
  });
  return lines.join('\n');
}

function parseBabOrdersFromExcelCell(cellText) {
  const out = {};
  String(cellText || '').split(/\r?\n/).forEach(ln => {
    const m = ln.trim().match(/^BAB\s*([1-4])\s*:\s*(.+)$/i);
    if (m) {
      out[m[1]] = m[2].split(',').map(x => x.trim()).filter(Boolean);
    }
  });
  return out;
}

function serializeBabTitlesForExcel(babTitles = {}, waktuTitle = '') {
  const lines = [];
  ['1', '2', '3', '4'].forEach(k => {
    const t = String(babTitles[k] || DEFAULT_BAB_TITLES[k] || '').trim();
    if (t) lines.push(`BAB${k}: ${t}`);
  });
  if (waktuTitle && waktuTitle !== 'Waktu dan Tempat Pelaksanaan') {
    lines.push(`WAKTU: ${waktuTitle}`);
  }
  return lines.join('\n');
}

function parseBabTitlesFromExcelCell(cellText) {
  const babTitles = {};
  let waktuTitle = '';
  String(cellText || '').split(/\r?\n/).forEach(ln => {
    const t = ln.trim();
    const mBab = t.match(/^BAB\s*([1-4])\s*:\s*(.+)$/i);
    if (mBab) { babTitles[mBab[1]] = mBab[2].trim(); return; }
    const mWaktu = t.match(/^WAKTU\s*:\s*(.+)$/i);
    if (mWaktu) waktuTitle = mWaktu[1].trim();
  });
  return { babTitles, waktuTitle };
}

async function downloadReportExcelTemplate() {
  if (!window.ExcelJS) return showToast('Library Excel belum termuat. Refresh halaman.', 'error');

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Data_Laporan');
  const thin = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };

  const cols = [
    { header: 'Judul Laporan *', width: 34 },
    { header: 'Tanggal Mulai (YYYY-MM-DD) *', width: 22 },
    { header: 'Tanggal Selesai (Opsional)', width: 20 },
    { header: 'Lokasi / Tempat *', width: 28 },
    { header: 'Nama Sesi / Sub-Kegiatan (Opsional)', width: 24 },
    { header: 'Latar Belakang', width: 42 },
    { header: 'Pengantar Dasar (Opsional)', width: 28 },
    { header: 'Dasar Kegiatan (1 poin/baris)', width: 38 },
    { header: 'Pengantar Tujuan (Opsional)', width: 28 },
    { header: 'Tujuan Kegiatan (1 poin/baris)', width: 38 },
    { header: 'Pengantar Manfaat (Opsional)', width: 28 },
    { header: 'Manfaat Kegiatan (1 poin/baris)', width: 38 },
    { header: 'Pengantar Sasaran (Opsional)', width: 28 },
    { header: 'Sasaran Kegiatan (1 poin/baris)', width: 36 },
    { header: 'Tata Letak Diagram (vertical/zigzag/grouped_branch)', width: 26 },
    { header: 'Diagram Alur (Judul | Deskripsi per baris)', width: 46 },
    { header: 'Pengantar Kegiatan (Opsional)', width: 28 },
    { header: 'Kegiatan Dilaksanakan (Judul | Poin1 ; Poin2)', width: 44 },
    { header: 'Pengantar Konseptual (Opsional)', width: 28 },
    { header: 'Konseptual (Judul | Uraian1 ; Uraian2)', width: 44 },
    { header: 'Hasil Kegiatan (Judul | Hasil1 ; Hasil2)', width: 44 },
    { header: 'Kesimpulan', width: 42 },
    { header: 'Pengantar Rekomendasi (Opsional)', width: 28 },
    { header: 'Rekomendasi Kebijakan (1 poin/baris)', width: 40 },
    { header: 'Bagian Kustom / Tambahan BAB I (Opsional)', width: 48 },
    { header: 'Bagian Kustom / Tambahan BAB II (Opsional)', width: 48 },
    { header: 'Bagian Kustom / Tambahan BAB III (Opsional)', width: 48 },
    { header: 'Bagian Kustom / Tambahan BAB IV (Opsional)', width: 48 },
    { header: 'BAB Tambahan (Setelah BAB IV, Opsional)', width: 48 },
    { header: 'Urutan Bagian BAB I-IV (Opsional)', width: 38 },
    { header: 'Judul BAB I-IV & Waktu (Opsional)', width: 38 }
  ];
  ws.columns = cols;

  const head = ws.getRow(1);
  head.height = 32;
  head.eachCell(c => {
    c.font = { bold: true, size: 10 };
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
    c.border = thin;
  });

  const sampleRow = [
    'Contoh: Pendataan dan Inventarisasi BMN Semester II',
    '2026-12-10',
    '2026-12-11',
    'Kantor Pusat Universitas Negeri Manado',
    '',
    'Pelaksanaan inventarisasi **Barang Milik Negara (BMN)** dilakukan untuk memastikan tertib administrasi dan *tertib fisik* di lingkungan unit kerja.\n\nData hasil pendataan disusun sebagai bahan rekonsiliasi internal pada aplikasi SAKTI dan SIMAN.',
    'Pelaksanaan kegiatan ini didasarkan pada :',
    'Undang-Undang Nomor 1 Tahun 2004 tentang Perbendaharaan Negara.\nSurat Keputusan Rektor Universitas Negeri Manado tentang Tim Pengelola BMN.',
    'Pelaksanaan kegiatan ini bertujuan untuk :',
    'Memastikan kesesuaian catatan pembukuan dengan keberadaan fisik barang.\nMenyusun berita acara hasil pemeriksaan secara akuntabel.',
    'Kegiatan ini memberikan manfaat sebagai berikut :',
    'Tersedianya data aset yang valid dan mutakhir.\nMempermudah penyusunan laporan BMN semesteran.',
    'Sasaran kegiatan ini meliputi :',
    'Seluruh ruangan dan gudang di lingkungan unit kerja.\nOperator BMN dan pengelola barang persediaan.',
    'grouped_branch',
    'Pengantar: Alur pelaksanaan kegiatan digambarkan sebagai berikut:\nJudul Diagram: Gambar 2.1 Bagan Alur Kegiatan | bawah\nTujuan Kanan: Biro Umum & Keuangan\nKeterangan Bawah: Tahapan pendataan BMN di Subbagian Perlengkapan\nSurvei Lapangan\nSeleksi & Pencocokan Data\nPengelompokan Aset\nPelabelan & Dokumentasi\nEntry Data SAKTI\nPenyerahan Berita Acara',
    'Adapun rangkaian kegiatan yang dilaksanakan meliputi :',
    'Persiapan Administrasi | Menyusun jadwal kerja ; Menyiapkan **Daftar Barang Ruangan (DBR)**\nVerifikasi Lapangan | Mencocokkan kondisi fisik aset ; Mendokumentasikan barang *rusak berat*',
    'Landasan konseptual pelaksanaan kegiatan ini mencakup :',
    'Tertib Administrasi | Setiap pencatatan harus didukung dokumen sumber yang sah\nTertib Fisik | Keberadaan dan kondisi barang dipastikan sesuai lokasi tercatat',
    'Rekapitulasi Data | Seluruh aset tercatat telah diverifikasi ; Berita acara ditandatangani\nTindak Lanjut | Pemutakhiran data dilakukan pada sistem pencatatan',
    'Kegiatan telah terlaksana dengan lancar dan seluruh target pendataan berhasil dicapai tepat waktu.',
    'Rekomendasi kebijakan yang disarankan adalah :',
    'Melaksanakan pemutakhiran DBR secara berkala setiap semester.\nMeningkatkan koordinasi antar pengelola barang unit.',
    '## Ruang Lingkup | paragraf | id:cs1_1\nKegiatan mencakup seluruh aset tetap pada semester berjalan.\n@SISIPAN | tabel | setelah_1 | Tabel 1.1 Ringkasan Target Pendataan | atas\nLebar Kolom: fit | standar | standar\nNo | Kategori Aset | Keterangan\n1 | **Peralatan dan Mesin** | Komputer, printer, dan *perangkat jaringan*\n2 | **Meubelair** | Meja kerja, kursi, dan lemari arsip',
    '',
    '## Rekapitulasi Hasil Pemeriksaan | tabel | id:cs3_1\nPengantar: Ringkasan hasil pemeriksaan fisik disajikan pada tabel berikut:\nJudul Tabel: Tabel 3.1 Rekapitulasi Kondisi BMN | atas\nLebar Kolom: fit | standar | fit | standar\nNo | Jenis Barang | Jumlah | Kondisi\n1 | Laptop Dinas | 12 Unit | Baik\n2 | Printer Laser | 4 Unit | 3 Baik [br] 1 Rusak Ringan',
    '',
    '',
    'BAB1: latar, cs1_1, dasar, tujuan, manfaat\nBAB2: sasaran, waktu, diagram\nBAB3: kegiatan, konseptual, hasil, cs3_1\nBAB4: kesimpulan, rekomendasi',
    'BAB1: PENDAHULUAN\nBAB2: PELAKSANAAN KEGIATAN\nBAB3: HASIL PELAKSANAAN KEGIATAN\nBAB4: PENUTUP\nWAKTU: Waktu dan Tempat Pelaksanaan'
  ];
  const r2 = ws.addRow(sampleRow);
  r2.eachCell(c => {
    c.alignment = { vertical: 'top', wrapText: true };
    c.border = thin;
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  // Sheet 2: Petunjuk Pengisian
  const wsHelp = wb.addWorksheet('Petunjuk_Pengisian');
  wsHelp.columns = [{ header: 'Aturan Pengisian Template Import Laporan Kegiatan (Versi Terbaru)', width: 102 }];
  wsHelp.getRow(1).font = { bold: true, size: 11 };
  [
    '1. Isi data laporan pada sheet "Data_Laporan". Satu baris mewakili 1 laporan kegiatan utuh (bisa isi 1 atau banyak baris sekaligus).',
    '2. Hapus baris contoh (baris ke-2) sebelum mengunggah, atau timpa langsung dengan data kegiatan Anda.',
    '3. Kolom bertanda (*) wajib diisi agar laporan siap dicetak: Judul Laporan, Tanggal Mulai, dan Lokasi/Tempat.',
    '4. BOLD & ITALIC: Anda bisa menebalkan teks dengan **teks tebal**, memiringkan dengan *teks miring*, atau keduanya ***tebal miring*** di kolom mana pun.',
    '5. FORMAT TANGGAL: Disarankan YYYY-MM-DD (misal: 2026-12-10) atau format tanggal Excel biasa.',
    '6. DIAGRAM ALUR (Kolom 15–16): Tata letak dapat diisi "vertical", "zigzag", atau "grouped_branch" (model bagan bingkai putus-putus + kotak tujuan kanan + keterangan bawah). Di kolom Diagram Alur Anda dapat menambahkan baris opsional: Pengantar: ..., Judul Diagram: Judul | atas/bawah, Tujuan Kanan: ..., Keterangan Bawah: ... lalu isi tiap tahap per baris (Judul | Deskripsi).',
    '7. BAGIAN KUSTOM / TAMBAHAN BAB I–IV (Kolom 25–28): Format baris 1 adalah "## Judul Bagian | tipe | id:kode". Tipe yang didukung: paragraf, poin, subbagian, tabel, diagram. Pisahkan jika lebih dari 1 bagian dengan baris ===. Anda juga dapat mengubah judul/format bagian standar dengan memakai ID standarnya (latar, dasar, tujuan, manfaat, sasaran, diagram, kegiatan, konseptual, hasil, kesimpulan, rekomendasi).',
    '8. FORMAT TABEL (di kolom Bagian Kustom / BAB Tambahan): Gunakan baris opsional "Pengantar: ...", "Judul Tabel: Tabel 1.1 ... | atas/bawah", "Lebar Kolom: fit | standar | standar" (fit = sesuai isi teks, standar = dibagi rata), lalu baris header dan baris data dipisah tanda | (gunakan [br] untuk baris baru di dalam 1 sel).',
    '9. SISIPAN TABEL / DIAGRAM DI POSISI TERTENTU: Di bawah isi bagian mana pun, tambahkan baris "@SISIPAN | tabel/diagram | awal/setelah_1/setelah_2/akhir | Judul (opsional) | atas/bawah" lalu isi tabel/diagram di bawahnya. (Untuk sisipan gambar, unggah langsung melalui tombol Edit setelah impor.)',
    '10. UBAH NAMA BAB I–IV & WAKTU (Kolom 31): Tulis per baris misal: BAB1: PENDAHULUAN, BAB2: PELAKSANAAN, WAKTU: Jadwal & Lokasi.',
    '11. BAB TAMBAHAN SETELAH BAB IV (Kolom 29): Awali dengan "# BAB: JUDUL BAB", lalu bagian di bawahnya memakai format "## Judul Bagian | tipe". Pisahkan antar BAB tambahan dengan baris ###.'
  ].forEach(txt => {
    const r = wsHelp.addRow([txt]);
    r.getCell(1).alignment = { wrapText: true };
  });

  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(
    new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'Template_Import_Laporan_Kegiatan.xlsx'
  );
  showToast('Template Excel Laporan Kegiatan terbaru berhasil diunduh.', 'success');
}

async function handleExcelAutoImport(file) {
  if (!file) return;
  if (!STATE.activeGroup) {
    document.getElementById('input-excel-auto-import').value = '';
    return showToast('Pilih atau buat Kelompok Laporan terlebih dahulu.', 'warn');
  }
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    document.getElementById('input-excel-auto-import').value = '';
    return showToast('Gunakan file Excel berformat .xlsx sesuai template.', 'warn');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    document.getElementById('input-excel-auto-import').value = '';
    return showToast('Ukuran file melebihi 100 MB.', 'error');
  }
  if (!window.ExcelJS) return showToast('Library Excel belum termuat. Refresh halaman.', 'error');

  setLoading(true, 'Membaca data kegiatan dari file Excel...', 25);
  try {
    const buf = await file.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.worksheets[0];
    if (!ws) throw new Error('Worksheet Excel kosong.');

    // Deteksi baris header (maks. 5 baris awal)
    let headerRowIdx = 1;
    const colMap = {};
    const matchHeaderKey = (h) => {
      if (/judul\s*laporan/.test(h)) return 'judulLaporan';
      if (/tanggal\s*mulai|tgl\s*mulai/.test(h)) return 'tanggalMulai';
      if (/tanggal\s*selesai|tgl\s*selesai/.test(h)) return 'tanggalSelesai';
      if (/lokasi|tempat/.test(h)) return 'tempat';
      if (/sesi|sub[\s-]*kegiatan/.test(h)) return 'subKegiatan';
      if (/latar\s*belakang/.test(h)) return 'latarBelakang';
      if (/pengantar\s*dasar/.test(h)) return 'dasarIntro';
      if (/dasar\s*kegiatan/.test(h)) return 'dasarKegiatan';
      if (/pengantar\s*tujuan/.test(h)) return 'tujuanIntro';
      if (/tujuan\s*kegiatan/.test(h)) return 'tujuanKegiatan';
      if (/pengantar\s*manfaat/.test(h)) return 'manfaatIntro';
      if (/manfaat\s*kegiatan/.test(h)) return 'manfaatKegiatan';
      if (/pengantar\s*sasaran/.test(h)) return 'sasaranIntro';
      if (/sasaran\s*kegiatan/.test(h)) return 'sasaranKegiatan';
      if (/tata\s*letak|layout\s*diagram/.test(h)) return 'diagramLayout';
      if (/diagram\s*alur|alur\s*kegiatan/.test(h)) return 'diagramAlur';
      if (/pengantar\s*kegiatan/.test(h)) return 'kegiatanIntro';
      if (/kegiatan.*dilaksanakan/.test(h)) return 'kegiatanDilaksanakan';
      if (/pengantar\s*konseptual/.test(h)) return 'konseptualIntro';
      if (/konseptual/.test(h)) return 'konseptual';
      if (/hasil\s*kegiatan/.test(h)) return 'hasilKegiatan';
      if (/kesimpulan/.test(h)) return 'kesimpulan';
      if (/pengantar\s*rekomendasi/.test(h)) return 'rekomendasiIntro';
      if (/rekomendasi/.test(h)) return 'rekomendasiKebijakan';
      if (/bagian.*bab\s*(iv|4)\b/i.test(h)) return 'customBab4';
      if (/bagian.*bab\s*(iii|3)\b/i.test(h)) return 'customBab3';
      if (/bagian.*bab\s*(ii|2)\b/i.test(h)) return 'customBab2';
      if (/bagian.*bab\s*(i|1)\b/i.test(h)) return 'customBab1';
      if (/bab\s*tambahan/i.test(h)) return 'extraBabs';
      if (/urutan\s*bagian/i.test(h)) return 'babSectionOrders';
      if (/judul\s*bab/i.test(h)) return 'babTitles';
      return '';
    };

    for (let r = 1; r <= Math.min(5, ws.rowCount); r++) {
      const row = ws.getRow(r);
      let hits = 0;
      const tmp = {};
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        const h = extractExcelCellText(cell.value).toLowerCase().replace(/\s+/g, ' ');
        const key = matchHeaderKey(h);
        if (key && !tmp[key]) {
          tmp[key] = colNumber;
          hits++;
        }
      });
      if (hits >= 2 && tmp.judulLaporan) {
        headerRowIdx = r;
        Object.assign(colMap, tmp);
        break;
      }
    }

    if (!colMap.judulLaporan) {
      throw new Error('Header kolom "Judul Laporan" tidak ditemukan. Pastikan menggunakan Template Excel Laporan.');
    }

    const activeGroup = STATE.activeGroup;
    const cleanUnit = normKey(activeGroup.unitKerja) === 'administrator pusat'
      ? ''
      : (activeGroup.unitKerja || (STATE.user.role === 'admin' ? '' : STATE.user.unitKerja) || '');

    const getCellText = (row, key) => {
      const cIdx = colMap[key];
      return cIdx ? extractExcelCellText(row.getCell(cIdx).value) : '';
    };

    const parsedReports = [];
    for (let r = headerRowIdx + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const judulLaporan = getCellText(row, 'judulLaporan');
      const latarBelakang = getCellText(row, 'latarBelakang');
      if (!judulLaporan && !latarBelakang) continue;

      const tglMulai = colMap.tanggalMulai ? parseExcelFlexibleDate(row.getCell(colMap.tanggalMulai).value) : '';
      const tglSelesai = colMap.tanggalSelesai ? parseExcelFlexibleDate(row.getCell(colMap.tanggalSelesai).value) : '';
      const tempat = getCellText(row, 'tempat');
      const subKegiatan = getCellText(row, 'subKegiatan');
      const waktuTempat = (tglMulai || tempat || subKegiatan)
        ? [{ subKegiatan, tanggalMulai: tglMulai, tanggalSelesai: tglSelesai, tempat }]
        : [];

      const colLayout = normalizeDiagramLayoutExcel(getCellText(row, 'diagramLayout'));
      const diagParsed = parseDiagramFromExcelCell(getCellText(row, 'diagramAlur'), colLayout);
      const titlesParsed = parseBabTitlesFromExcelCell(getCellText(row, 'babTitles'));

      const repObj = {
        groupId: activeGroup.id,
        unitKerja: cleanUnit,
        nomorSk: activeGroup.nomorSk || '',
        tanggalSk: normalizeIsoDate(activeGroup.tanggalSk),
        judulSk: activeGroup.judulSk || '',
        skFiles: (activeGroup.skFiles || []).map(f => ({ fileId: f.fileId, name: f.name })),
        nominalDefault: Number(activeGroup.nominalDefault || 0),
        namaPpk: activeGroup.namaPpk || '',
        nipPpk: activeGroup.nipPpk || '',
        namaBendahara: activeGroup.namaBendahara || '',
        nipBendahara: activeGroup.nipBendahara || '',
        peserta: (activeGroup.peserta || []).map(p => ({ ...p })),
        daftarBayarList: [{
          id: 'DB-1',
          nama: 'Daftar Bayar 1',
          judulOverride: '',
          peserta: (activeGroup.peserta || []).map(p => ({ ...p, jumlahKegiatan: 1 }))
        }],
        sharedUnits: activeGroup.sharedUnits || [],
        sharedUsers: activeGroup.sharedUsers || [],
        judulLaporan: judulLaporan || `Laporan ${parsedReports.length + 1}`,
        waktuTitle: titlesParsed.waktuTitle || 'Waktu dan Tempat Pelaksanaan',
        babTitles: titlesParsed.babTitles,
        latarBelakang,
        dasarIntro: getCellText(row, 'dasarIntro'),
        dasarKegiatan: parseMultilineListFromCell(getCellText(row, 'dasarKegiatan')),
        tujuanIntro: getCellText(row, 'tujuanIntro'),
        tujuanKegiatan: parseMultilineListFromCell(getCellText(row, 'tujuanKegiatan')),
        manfaatIntro: getCellText(row, 'manfaatIntro'),
        manfaatKegiatan: parseMultilineListFromCell(getCellText(row, 'manfaatKegiatan')),
        sasaranIntro: getCellText(row, 'sasaranIntro'),
        sasaranKegiatan: parseMultilineListFromCell(getCellText(row, 'sasaranKegiatan')),
        waktuTempat,
        diagramIntro: diagParsed.intro,
        diagramLayout: diagParsed.layout,
        diagramAlur: diagParsed.items,
        diagramMeta: diagParsed.diagramMeta,
        kegiatanIntro: getCellText(row, 'kegiatanIntro'),
        kegiatanDilaksanakan: parseBlocksFromExcelCell(getCellText(row, 'kegiatanDilaksanakan')),
        konseptualIntro: getCellText(row, 'konseptualIntro'),
        konseptual: parseBlocksFromExcelCell(getCellText(row, 'konseptual')),
        hasilKegiatan: parseBlocksFromExcelCell(getCellText(row, 'hasilKegiatan')),
        kesimpulan: getCellText(row, 'kesimpulan'),
        rekomendasiIntro: getCellText(row, 'rekomendasiIntro'),
        rekomendasiKebijakan: parseMultilineListFromCell(getCellText(row, 'rekomendasiKebijakan')),
        customSections: {
          '1': parseCustomSectionsFromExcelCell(getCellText(row, 'customBab1'), 'cs1'),
          '2': parseCustomSectionsFromExcelCell(getCellText(row, 'customBab2'), 'cs2'),
          '3': parseCustomSectionsFromExcelCell(getCellText(row, 'customBab3'), 'cs3'),
          '4': parseCustomSectionsFromExcelCell(getCellText(row, 'customBab4'), 'cs4')
        },
        extraBabs: parseExtraBabsFromExcelCell(getCellText(row, 'extraBabs')),
        babSectionOrders: parseBabOrdersFromExcelCell(getCellText(row, 'babSectionOrders')),
        lampiranFiles: []
      };

      repObj.unifiedBabs = convertLegacyReportToUnifiedBabs(repObj);
      parsedReports.push(repObj);
    }

    if (!parsedReports.length) {
      throw new Error('Tidak ditemukan baris data kegiatan yang terisi di dalam file Excel.');
    }

    STATE.pendingExcelImport = parsedReports;
    renderExcelImportPreview();
    showToast(`Berhasil membaca ${parsedReports.length} laporan dari Excel! Periksa pratinjau lalu klik Simpan.`, 'success');
  } catch (err) {
    showToast('Gagal membaca Excel: ' + err.message, 'error');
  } finally {
    setLoading(false);
    document.getElementById('input-excel-auto-import').value = '';
  }
}

function renderExcelImportPreview() {
  const wrap = document.getElementById('excel-import-preview');
  const sum = document.getElementById('excel-import-summary');
  const tbody = document.getElementById('excel-import-tbody');
  const list = STATE.pendingExcelImport || [];
  if (!list.length) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  sum.textContent = `Terdeteksi ${list.length} Laporan Utuh (Otomatis masuk ke kelompok: ${STATE.activeGroup.judulSk || STATE.activeGroup.nomorSk})`;
  if (STATE.activeGroup && STATE.activeGroup.id) {
    setPageMeta(
      `Import Excel (${list.length} Laporan)`,
      `#/buat-laporan/kelompok/${encodeURIComponent(STATE.activeGroup.id)}/import-excel`,
      true
    );
  }
  tbody.innerHTML = list.map((r, i) => {
    const wt = r.waktuTempat[0] || {};
    const tgl = wt.tanggalMulai
      ? (wt.tanggalSelesai && wt.tanggalSelesai !== wt.tanggalMulai
        ? `${formatTanggalIndo(wt.tanggalMulai, false)} s.d. ${formatTanggalIndo(wt.tanggalSelesai, false)}`
        : formatTanggalIndo(wt.tanggalMulai, false))
      : '<span class="req">Tanggal belum diisi</span>';

    const allSubs = [
      ...((r.unifiedBabs || []).flatMap(b => b.subs || [])),
      ...((r.extraBabs || []).flatMap(b => b.subs || []))
    ];
    const tblCount = allSubs.filter(s => s.type === 'table').length + allSubs.reduce((a, s) => a + (s.embeds || []).filter(e => e.kind === 'table').length, 0);
    const diagCount = allSubs.filter(s => s.type === 'diagram' && (s.diagramItems || []).length > 0).length + allSubs.reduce((a, s) => a + (s.embeds || []).filter(e => e.kind === 'diagram').length, 0);
    const extraBabCount = (r.extraBabs || []).length;

    return `
      <tr>
        <td class="center">${i + 1}</td>
        <td><b>${escapeHtml(stripFormatMarkers(r.judulLaporan))}</b></td>
        <td>
          <div>${tgl}</div>
          <small class="muted">${escapeHtml(wt.tempat || '-')}</small>
        </td>
        <td>
          <small>
            Dasar: <b>${r.dasarKegiatan.length}</b> |
            Tujuan: <b>${r.tujuanKegiatan.length}</b> |
            Diagram: <b>${diagCount}</b> |
            Tabel: <b>${tblCount}</b> |
            Keg: <b>${r.kegiatanDilaksanakan.length}</b> |
            Hasil: <b>${r.hasilKegiatan.length}</b>
            ${extraBabCount ? ` | BAB+: <b>${extraBabCount}</b>` : ''}
          </small>
        </td>
      </tr>
    `;
  }).join('');
}

async function confirmExcelBatchImport() {
  const list = STATE.pendingExcelImport || [];
  if (!list.length) return;
  setLoading(true, `Menyimpan ${list.length} laporan sekaligus ke database...`, 40);
  try {
    let totalSaved = 0;
    for (let i = 0; i < list.length; i += 10) {
      const batch = list.slice(i, i + 10);
      setLoading(true, `Menyimpan laporan ${i + 1}–${Math.min(i + 10, list.length)} dari ${list.length}...`, 40 + Math.round(((i + batch.length) / list.length) * 55));
      const res = await apiCall('saveReportsBatch', { reports: batch });
      totalSaved += Number(res.count || batch.length);
    }
    STATE.pendingExcelImport = [];
    renderExcelImportPreview();
    showToast(`Sukses! ${totalSaved} laporan berhasil diimpor dari Excel dan tersimpan di Daftar Laporan.`, 'success');
    await loadReportsList(true);
    renderGroupCards();
    switchView('daftar-laporan');
  } catch (err) {
    showToast('Gagal menyimpan batch laporan: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

// ==================== DIAGRAM ALUR OTOMATIS (PROPORSIONAL & RATA TENGAH) ====================
function getDiagramItemsFromForm() {
  const items = [];
  document.querySelectorAll('#list-diagram > .dyn-row').forEach(r => {
    const judul = r.querySelector('.d-judul').value.trim();
    const deskripsi = r.querySelector('.d-desc').value.trim();
    const arrow = r.querySelector('.d-arrow').value;
    if (judul || deskripsi) items.push({ judul, deskripsi, arrow });
  });
  return items;
}

function wrapSvgText(text, maxChars) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      cur = (cur + ' ' + w).trim();
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function renderSvgRichSpans(text, baseBold = false, baseItalic = false) {
  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const runs = parseFormattedRuns(text, baseBold, baseItalic);
  if (!runs.length) return '';
  return runs.map(r => {
    const fw = r.bold ? ' font-weight="bold"' : '';
    const fs = r.italic ? ' font-style="italic"' : '';
    return `<tspan${fw}${fs}>${esc(r.text)}</tspan>`;
  }).join('');
}

function buildFlowchartSVG(items, layout = 'vertical', meta = {}) {
  if (!items || !items.length) return null;
  let svgWidth = 680, boxes = [], arrowsSvg = '', extraSvg = '', totalHeight = 20;

  // ===== MODEL BARU: BINGKAI PUTUS-PUTUS + TUJUAN KANAN + KOTAK CAPTION BAWAH =====
  if (layout === 'grouped_branch') {
    const rightText = String((meta && meta.rightBoxText) || '').trim();
    const bottomCap = String((meta && meta.bottomCaption) || '').trim();
    const hasRight = !!rightText;

    const frameX = hasRight ? 20 : 120;
    const frameY = 18;
    const framePadX = 34;
    const framePadTop = 24;
    const framePadBottom = 22;
    const boxW = hasRight ? 245 : 372;
    const frameW = boxW + framePadX * 2;
    const boxX = frameX + framePadX;
    const gapY = 24;
    const lineH = 17;

    let y = frameY + framePadTop;
    items.forEach((it, idx) => {
      const titleLines = wrapSvgText(it.judul || '', hasRight ? 26 : 40);
      const descLines = it.deskripsi ? wrapSvgText(it.deskripsi, hasRight ? 28 : 42) : [];
      const totalLines = Math.max(1, titleLines.length + descLines.length);
      const boxH = Math.max(44, totalLines * lineH + 20);
      boxes.push({ x: boxX, y, w: boxW, h: boxH, titleLines, descLines, lineH });

      if (idx < items.length - 1 && it.arrow !== 'none') {
        const cx = boxX + boxW / 2;
        const y1 = y + boxH;
        const y2 = y + boxH + gapY - 4;
        const dash = it.arrow === 'dashed' ? 'stroke-dasharray="5,3"' : '';
        const mStart = it.arrow === 'both' ? 'marker-start="url(#arr-blk-up)"' : '';
        arrowsSvg += `<line x1="${cx}" y1="${y1}" x2="${cx}" y2="${y2}" stroke="#000000" stroke-width="1.5" ${dash} ${mStart} marker-end="url(#arr-blk-dn)" />`;
      }
      y += boxH + gapY;
    });

    const lastBox = boxes[boxes.length - 1];
    const frameH = (lastBox.y + lastBox.h - frameY) + framePadBottom;
    extraSvg += `<rect x="${frameX}" y="${frameY}" width="${frameW}" height="${frameH}" fill="none" stroke="#000000" stroke-width="1.4" stroke-dasharray="6,4"/>`;

    let maxBottom = frameY + frameH + 16;

    if (hasRight) {
      const rightX = frameX + frameW + 38;
      const rightW = svgWidth - rightX - 18;
      const rightLines = [];
      rightText.split(/\n+/).forEach(p => rightLines.push(...wrapSvgText(p, 24)));
      const rightH = Math.max(134, rightLines.length * 20 + 50);
      const rightY = frameY + 22;

      extraSvg += `<rect x="${rightX}" y="${rightY}" width="${rightW}" height="${rightH}" fill="#ffffff" stroke="#2b6cb0" stroke-width="1.6"/>`;
      const rCx = rightX + rightW / 2;
      const rFirstY = rightY + (rightH - rightLines.length * 20) / 2 + 15;
      rightLines.forEach((ln, li) => {
        extraSvg += `<text x="${rCx}" y="${rFirstY + li * 20}" text-anchor="middle" fill="#000000" font-family="Times New Roman, Georgia, serif" font-size="15.5">${renderSvgRichSpans(ln, false, false)}</text>`;
      });

      const startX = lastBox.x + lastBox.w + 1;
      const startY = lastBox.y + lastBox.h / 2;
      const endX = rightX + rightW / 2;
      const endY = rightY + rightH + 4;
      if (startY > endY + 8) {
        arrowsSvg += `<polyline points="${startX},${startY} ${endX},${startY} ${endX},${endY}" fill="none" stroke="#000000" stroke-width="1.5" marker-end="url(#arr-blk-dn)" />`;
      } else {
        arrowsSvg += `<line x1="${startX}" y1="${startY}" x2="${rightX - 4}" y2="${startY}" stroke="#000000" stroke-width="1.5" marker-end="url(#arr-blk-dn)" />`;
      }
      maxBottom = Math.max(maxBottom, rightY + rightH + 16);
    }

    if (bottomCap) {
      const capLines = [];
      bottomCap.split(/\n+/).forEach(p => capLines.push(...wrapSvgText(p, 30)));
      const capW = Math.min(frameW - 12, 310);
      const capX = frameX + (frameW - capW) / 2;
      const capY = frameY + frameH + 24;
      const capH = Math.max(82, capLines.length * 19 + 34);
      extraSvg += `<rect x="${capX}" y="${capY}" width="${capW}" height="${capH}" rx="24" ry="24" fill="#ffffff" stroke="#000000" stroke-width="1.4" stroke-dasharray="6,4"/>`;
      const cCx = capX + capW / 2;
      const cFirstY = capY + (capH - capLines.length * 19) / 2 + 14;
      capLines.forEach((ln, li) => {
        extraSvg += `<text x="${cCx}" y="${cFirstY + li * 19}" text-anchor="middle" fill="#000000" font-family="Times New Roman, Georgia, serif" font-size="14.5">${renderSvgRichSpans(ln, false, false)}</text>`;
      });
      maxBottom = Math.max(maxBottom, capY + capH + 16);
    }

    let boxesSvg = '';
    boxes.forEach(b => {
      const cx = b.x + b.w / 2;
      const allLines = [
        ...b.titleLines.map(t => ({ text: t, isDesc: false })),
        ...b.descLines.map(d => ({ text: d, isDesc: true }))
      ];
      const firstY = b.y + (b.h - allLines.length * b.lineH) / 2 + b.lineH * 0.78;
      boxesSvg += `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#ffffff" stroke="#2b6cb0" stroke-width="1.5"/>`;
      allLines.forEach((ln, li) => {
        const fSize = ln.isDesc ? '12.5' : '14';
        boxesSvg += `<text x="${cx}" y="${firstY + li * b.lineH}" text-anchor="middle" fill="#000000" font-family="Times New Roman, Georgia, serif" font-size="${fSize}">${renderSvgRichSpans(ln.text, false, false)}</text>`;
      });
    });

    totalHeight = maxBottom;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${totalHeight}" viewBox="0 0 ${svgWidth} ${totalHeight}">
      <defs>
        <marker id="arr-blk-dn" markerWidth="9" markerHeight="9" refX="7" refY="3.5" orient="auto"><polygon points="0 0, 8 3.5, 0 7" fill="#000000"/></marker>
        <marker id="arr-blk-up" markerWidth="9" markerHeight="9" refX="1" refY="3.5" orient="auto"><polygon points="8 0, 0 3.5, 8 7" fill="#000000"/></marker>
      </defs>
      <rect width="100%" height="100%" fill="#ffffff"/>
      ${extraSvg}${arrowsSvg}${boxesSvg}
    </svg>`;
    return { svg, width: svgWidth, height: totalHeight };
  }

  // ===== MODEL VERTIKAL & ZIGZAG =====
  if (layout === 'vertical') {
    const boxW = 520, x = (svgWidth - boxW) / 2, gapY = 28;
    const headH = 26, lineH = 15.5;
    let y = 10;
    items.forEach((it, idx) => {
      const descLines = wrapSvgText(it.deskripsi, 68);
      const bodyH = Math.max(24, descLines.length * lineH + 14);
      const boxH = headH + bodyH;
      boxes.push({ x, y, w: boxW, h: boxH, headH, lineH, judul: it.judul, descLines });
      if (idx < items.length - 1 && it.arrow !== 'none') {
        const cx = x + boxW / 2, y1 = y + boxH + 2, y2 = y + boxH + gapY - 5;
        const dash = it.arrow === 'dashed' ? 'stroke-dasharray="5,3"' : '';
        const markerStart = it.arrow === 'both' ? 'marker-start="url(#arr-up)"' : '';
        arrowsSvg += `<line x1="${cx}" y1="${y1}" x2="${cx}" y2="${y2}" stroke="#1e3a8a" stroke-width="2.4" ${dash} ${markerStart} marker-end="url(#arr-dn)" />`;
      }
      y += boxH + gapY;
    });
    totalHeight = y - gapY + 12;
  } else {
    const boxW = 290, gapX = 52, gapY = 32, marginX = (svgWidth - (boxW * 2 + gapX)) / 2;
    const headH = 25, lineH = 15;
    const rows = Math.ceil(items.length / 2);
    let y = 10;
    for (let r = 0; r < rows; r++) {
      const i1 = r * 2, i2 = r * 2 + 1, leftToRight = (r % 2 === 0);
      const d1 = items[i1] ? wrapSvgText(items[i1].deskripsi, 36) : [];
      const d2 = items[i2] ? wrapSvgText(items[i2].deskripsi, 36) : [];
      const rowH = headH + Math.max(28, Math.max(d1.length, d2.length) * lineH + 14);
      if (items[i1]) boxes[i1] = { x: leftToRight ? marginX : marginX + boxW + gapX, y, w: boxW, h: rowH, headH, lineH, judul: items[i1].judul, descLines: d1 };
      if (items[i2]) boxes[i2] = { x: leftToRight ? marginX + boxW + gapX : marginX, y, w: boxW, h: rowH, headH, lineH, judul: items[i2].judul, descLines: d2 };
      y += rowH + gapY;
    }
    totalHeight = y - gapY + 12;
    for (let idx = 0; idx < items.length - 1; idx++) {
      const it = items[idx];
      if (it.arrow === 'none') continue;
      const a = boxes[idx], b = boxes[idx + 1];
      if (!a || !b) continue;
      const dash = it.arrow === 'dashed' ? 'stroke-dasharray="5,3"' : '';
      if (Math.abs(a.y - b.y) < 5) {
        const midY = a.y + a.h / 2;
        if (b.x > a.x) arrowsSvg += `<line x1="${a.x + a.w + 2}" y1="${midY}" x2="${b.x - 6}" y2="${midY}" stroke="#1e3a8a" stroke-width="2.4" ${dash} marker-end="url(#arr-dn)" />`;
        else arrowsSvg += `<line x1="${a.x - 2}" y1="${midY}" x2="${b.x + b.w + 6}" y2="${midY}" stroke="#1e3a8a" stroke-width="2.4" ${dash} marker-end="url(#arr-dn)" />`;
      } else {
        const cx = a.x + a.w / 2;
        arrowsSvg += `<line x1="${cx}" y1="${a.y + a.h + 2}" x2="${cx}" y2="${b.y - 6}" stroke="#1e3a8a" stroke-width="2.4" ${dash} marker-end="url(#arr-dn)" />`;
      }
    }
  }

  let boxesSvg = '';
  boxes.forEach(b => {
    if (!b) return;
    const cx = b.x + b.w / 2;
    const bodyTop = b.y + b.headH, bodyH = b.h - b.headH;
    const firstLineY = bodyTop + (bodyH - b.descLines.length * b.lineH) / 2 + b.lineH * 0.78;
    boxesSvg += `
      <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="7" fill="#f8fafc" stroke="#1e3a8a" stroke-width="1.8"/>
      <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.headH}" rx="7" fill="#1e3a8a"/>
      <rect x="${b.x}" y="${b.y + b.headH - 8}" width="${b.w}" height="8" fill="#1e3a8a"/>
      <text x="${cx}" y="${b.y + b.headH * 0.67}" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">${renderSvgRichSpans(String(b.judul || '').toUpperCase(), true, false)}</text>
    `;
    b.descLines.forEach((ln, li) => {
      boxesSvg += `<text x="${cx}" y="${firstLineY + li * b.lineH}" text-anchor="middle" fill="#1e293b" font-family="Arial, sans-serif" font-size="11">${renderSvgRichSpans(ln, false, false)}</text>`;
    });
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${totalHeight}" viewBox="0 0 ${svgWidth} ${totalHeight}">
    <defs>
      <marker id="arr-dn" markerWidth="9" markerHeight="9" refX="6.5" refY="3.2" orient="auto"><polygon points="0 0, 8 3.2, 0 6.4" fill="#1e3a8a"/></marker>
      <marker id="arr-up" markerWidth="9" markerHeight="9" refX="1.5" refY="3.2" orient="auto"><polygon points="8 0, 0 3.2, 8 6.4" fill="#1e3a8a"/></marker>
    </defs>
    <rect width="100%" height="100%" fill="#ffffff"/>
    ${arrowsSvg}${boxesSvg}
  </svg>`;
  return { svg, width: svgWidth, height: totalHeight };
}

window.renderFlowchartPreview = function () {
  document.querySelectorAll('#report-form .bab-sub-item').forEach(el => {
    const t = el.querySelector('.cs-type')?.value;
    if (t === 'diagram') {
      const dBody = el.querySelector('.cs-body-diagram');
      if (dBody) renderSectionFlowchartPreview(dBody);
    } else if (t === 'chart') {
      const cBody = el.querySelector('.cs-body-chart');
      if (cBody) renderSectionChartPreview(cBody);
    }
    el.querySelectorAll('.embed-card[data-embed-kind="diagram"]').forEach(card => {
      renderSectionFlowchartPreview(card);
    });
    el.querySelectorAll('.embed-card[data-embed-kind="chart"]').forEach(card => {
      renderSectionChartPreview(card);
    });
  });
};

function svgToPngDataUrl(svgObj) {
  return new Promise((resolve) => {
    if (!svgObj) return resolve(null);
    const scale = 2.5;
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svgObj.svg], { type: 'image/svg+xml;charset=utf-8' }));
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = svgObj.width * scale;
      canvas.height = svgObj.height * scale;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      resolve({ dataUrl: canvas.toDataURL('image/png'), width: svgObj.width, height: svgObj.height });
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

// ==================== KOLEKSI & POPULASI FORM KEGIATAN ====================
function collectSimpleList(containerId) {
  const out = [];
  document.querySelectorAll(`#${containerId} > .dyn-row textarea`).forEach(t => { if (t.value.trim()) out.push(t.value.trim()); });
  return out;
}

function collectSectionBlocks(containerId) {
  const out = [];
  document.querySelectorAll(`#${containerId} > .dyn-row`).forEach(r => {
    const judul = r.querySelector('.sec-judul').value.trim();
    const subItems = [];
    r.querySelectorAll('.sec-sub').forEach(t => { if (t.value.trim()) subItems.push(t.value.trim()); });
    if (judul || subItems.length) out.push({ judul, subItems });
  });
  return out;
}

function collectReportFromForm() {
  const waktuTempat = [];
  document.querySelectorAll('#list-waktu > .dyn-row').forEach(r => {
    const subKegiatan = r.querySelector('.w-sub').value.trim();
    const tanggalMulai = r.querySelector('.w-tgl-mulai').value;
    const tanggalSelesai = r.querySelector('.w-tgl-selesai').value;
    const tempat = r.querySelector('.w-tempat').value.trim();
    if (subKegiatan || tanggalMulai || tempat) waktuTempat.push({ subKegiatan, tanggalMulai, tanggalSelesai, tempat });
  });

  let unitVal = (STATE.user && STATE.user.role === 'admin')
    ? document.getElementById('rep-unit-kerja').value.trim()
    : (STATE.user ? STATE.user.unitKerja : '');
  if (normKey(unitVal) === 'administrator pusat') unitVal = '';

  const dynBabs = collectDynamicBabStructure();
  const findSub = (babId, subId) => {
    const b = dynBabs.unifiedBabs.find(x => x.id === babId);
    return b ? (b.subs || []).find(s => s.id === subId) : null;
  };
  const sLatar = findSub('1', 'latar');
  const sDasar = findSub('1', 'dasar');
  const sTujuan = findSub('1', 'tujuan');
  const sManfaat = findSub('1', 'manfaat');
  const sSasaran = findSub('2', 'sasaran');
  const sDiagram = findSub('2', 'diagram');
  const sKeg = findSub('3', 'kegiatan');
  const sKonsep = findSub('3', 'konseptual');
  const sHasil = findSub('3', 'hasil');
  const sKesim = findSub('4', 'kesimpulan');
  const sRekom = findSub('4', 'rekomendasi');

  const dbList = collectDaftarBayarFromForm();

  return {
    id: document.getElementById('rep-id').value || '',
    groupId: document.getElementById('rep-group-id').value || (STATE.activeGroup ? STATE.activeGroup.id : ''),
    unitKerja: unitVal,
    nomorSk: document.getElementById('rep-nomor-sk').value.trim(),
    tanggalSk: normalizeIsoDate(document.getElementById('rep-tanggal-sk').value),
    judulSk: document.getElementById('rep-judul-sk').value.trim(),
    judulLaporan: document.getElementById('rep-judul-laporan').value.trim(),
    skFiles: STATE.skMedia.map(m => ({ fileId: m.fileId, name: m.name })),
    waktuTitle: document.getElementById('rep-waktu-title')?.value.trim() || 'Waktu dan Tempat Pelaksanaan',
    waktuTempat,
    // Struktur dinamis penuh (mendukung ubah judul BAB, judul sub-bab, 5 format isi, tabel & diagram)
    babTitles: dynBabs.babTitles,
    babSectionOrders: dynBabs.babSectionOrders,
    customSections: dynBabs.customSections,
    unifiedBabs: dynBabs.unifiedBabs,
    extraBabs: dynBabs.extraBabs,
    // Field kompatibilitas untuk Backup Excel / struktur legacy
    latarBelakang: (sLatar && sLatar.type === 'paragraphs') ? sLatar.text : '',
    dasarIntro: (sDasar && sDasar.type === 'list') ? sDasar.intro : '',
    dasarKegiatan: (sDasar && sDasar.type === 'list') ? sDasar.items : [],
    tujuanIntro: (sTujuan && sTujuan.type === 'list') ? sTujuan.intro : '',
    tujuanKegiatan: (sTujuan && sTujuan.type === 'list') ? sTujuan.items : [],
    manfaatIntro: (sManfaat && sManfaat.type === 'list') ? sManfaat.intro : '',
    manfaatKegiatan: (sManfaat && sManfaat.type === 'list') ? sManfaat.items : [],
    sasaranIntro: (sSasaran && sSasaran.type === 'list') ? sSasaran.intro : '',
    sasaranKegiatan: (sSasaran && sSasaran.type === 'list') ? sSasaran.items : [],
    diagramLayout: (sDiagram && sDiagram.type === 'diagram') ? sDiagram.layout : 'vertical',
    diagramAlur: (sDiagram && sDiagram.type === 'diagram') ? sDiagram.diagramItems : [],
    diagramMeta: (sDiagram && sDiagram.type === 'diagram') ? sDiagram.diagramMeta : {},
    kegiatanIntro: (sKeg && sKeg.type === 'blocks') ? sKeg.intro : '',
    kegiatanDilaksanakan: (sKeg && sKeg.type === 'blocks') ? sKeg.blocks : [],
    konseptualIntro: (sKonsep && sKonsep.type === 'blocks') ? sKonsep.intro : '',
    konseptual: (sKonsep && sKonsep.type === 'blocks') ? sKonsep.blocks : [],
    hasilKegiatan: (sHasil && sHasil.type === 'blocks') ? sHasil.blocks : [],
    kesimpulan: (sKesim && sKesim.type === 'paragraphs') ? sKesim.text : '',
    rekomendasiIntro: (sRekom && sRekom.type === 'list') ? sRekom.intro : '',
    rekomendasiKebijakan: (sRekom && sRekom.type === 'list') ? sRekom.items : [],
    lampiranFiles: STATE.lampiranMedia.map(m => ({ fileId: m.fileId, name: m.name, caption: m.caption || '' })),
    nominalDefault: parseNumberFormatted(document.getElementById('rep-nominal-default').value),
    namaPpk: document.getElementById('rep-nama-ppk').value.trim(),
    nipPpk: document.getElementById('rep-nip-ppk').value.trim(),
    namaBendahara: document.getElementById('rep-nama-bendahara').value.trim(),
    nipBendahara: document.getElementById('rep-nip-bendahara').value.trim(),
    daftarBayarList: dbList,
    peserta: mergeUniquePesertaFromDaftarBayar(dbList),
    sharedUnits: STATE.user && STATE.user.role === 'admin' ? getCheckedValues('rep-share-units') : [],
    sharedUsers: STATE.user && STATE.user.role === 'admin' ? getCheckedValues('rep-share-users') : []
  };
}

function resetReportFormForActiveGroup() {
  document.getElementById('report-form').reset();
  document.getElementById('rep-id').value = '';
  document.getElementById('edit-mode-badge').textContent = 'Kegiatan Baru';
  const lw = document.getElementById('list-waktu');
  if (lw) lw.innerHTML = '';
  resetDynamicBabSections();
  const dbCont = document.getElementById('daftar-bayar-container');
  if (dbCont) dbCont.innerHTML = '';
  STATE.lampiranMedia = [];

  const g = STATE.activeGroup || {};
  const cleanUnit = normKey(g.unitKerja) === 'administrator pusat' ? '' : (g.unitKerja || '');
  document.getElementById('rep-group-id').value = g.id || '';
  document.getElementById('rep-unit-kerja').value = cleanUnit || (STATE.user && STATE.user.role !== 'admin' ? STATE.user.unitKerja : '');
  document.getElementById('rep-nomor-sk').value = g.nomorSk || '';
  document.getElementById('rep-tanggal-sk').value = normalizeIsoDate(g.tanggalSk);
  document.getElementById('rep-judul-sk').value = g.judulSk || '';
  document.getElementById('rep-nominal-default').value = g.nominalDefault ? formatNumberInputVal(g.nominalDefault) : '';
  document.getElementById('rep-nama-ppk').value = g.namaPpk || '';
  document.getElementById('rep-nip-ppk').value = g.nipPpk || '';
  document.getElementById('rep-nama-bendahara').value = g.namaBendahara || '';
  document.getElementById('rep-nip-bendahara').value = g.nipBendahara || '';

  STATE.skMedia = (g.skFiles || []).map(f => ({ fileId: f.fileId, name: f.name, dataUrl: '' }));
  renderMediaList('sk');
  renderMediaList('lampiran');
  window.addWaktuItem();

  addDaftarBayarCard({
    id: 'DB-1',
    nama: 'Daftar Bayar 1',
    judulOverride: '',
    peserta: (g.peserta || []).map(p => ({ ...p, jumlahKegiatan: 1 }))
  });

  renderSharePanels(null, null, g.sharedUnits || [], g.sharedUsers || []);
}

async function populateFormForEdit(report, replaceRoute = false) {
  const matchedGrp = STATE.groupsCache.find(g => g.id === report.groupId || (report.nomorSk && normKey(g.nomorSk) === normKey(report.nomorSk)));
  STATE.activeGroup = matchedGrp || {
    id: report.groupId || '',
    unitKerja: normKey(report.unitKerja) === 'administrator pusat' ? '' : (report.unitKerja || ''),
    nomorSk: report.nomorSk || '',
    tanggalSk: normalizeIsoDate(report.tanggalSk),
    judulSk: report.judulSk || '',
    nominalDefault: report.nominalDefault || 0,
    namaPpk: report.namaPpk || '',
    nipPpk: report.nipPpk || '',
    namaBendahara: report.namaBendahara || '',
    nipBendahara: report.nipBendahara || '',
    peserta: report.peserta || [],
    skFiles: report.skFiles || []
  };

  document.getElementById('active-grp-title').textContent = STATE.activeGroup.judulSk || '(Tanpa Judul SK)';
  const cleanUnit = normKey(STATE.activeGroup.unitKerja) === 'administrator pusat' ? '' : (STATE.activeGroup.unitKerja || '');
  const unitSeg = (STATE.user && STATE.user.role === 'admin' && cleanUnit) ? `<span>🏢 ${escapeHtml(cleanUnit)}</span> • ` : '';
  document.getElementById('active-grp-meta').innerHTML =
    `${unitSeg}<span>📜 SK: ${escapeHtml(STATE.activeGroup.nomorSk || '-')} (${escapeHtml(formatTanggalIndo(STATE.activeGroup.tanggalSk, false) || '-')})</span>`;

  resetReportFormForActiveGroup();
  document.getElementById('rep-id').value = report.id || '';
  document.getElementById('rep-group-id').value = report.groupId || STATE.activeGroup.id || '';
  document.getElementById('edit-mode-badge').textContent = 'Mode Edit: ' + (stripFormatMarkers(report.judulLaporan) || report.id);
  document.getElementById('rep-unit-kerja').value = normKey(report.unitKerja) === 'administrator pusat' ? '' : (report.unitKerja || cleanUnit);
  document.getElementById('rep-nomor-sk').value = report.nomorSk || '';
  document.getElementById('rep-tanggal-sk').value = normalizeIsoDate(report.tanggalSk);
  document.getElementById('rep-judul-sk').value = report.judulSk || '';
  document.getElementById('rep-judul-laporan').value = report.judulLaporan || '';
  document.getElementById('rep-nominal-default').value = report.nominalDefault ? formatNumberInputVal(report.nominalDefault) : '';
  document.getElementById('rep-nama-ppk').value = report.namaPpk || '';
  document.getElementById('rep-nip-ppk').value = report.nipPpk || '';
  document.getElementById('rep-nama-bendahara').value = report.namaBendahara || '';
  document.getElementById('rep-nip-bendahara').value = report.nipBendahara || '';

  document.getElementById('list-waktu').innerHTML = '';
  if ((report.waktuTempat || []).length) report.waktuTempat.forEach(w => window.addWaktuItem(w));
  else window.addWaktuItem();

  applyDynamicBabStructureToForm(report);

  const dbContEdit = document.getElementById('daftar-bayar-container');
  if (dbContEdit) dbContEdit.innerHTML = '';
  if (Array.isArray(report.daftarBayarList) && report.daftarBayarList.length) {
    report.daftarBayarList.forEach(db => addDaftarBayarCard(db));
  } else {
    addDaftarBayarCard({
      id: 'DB-1',
      nama: 'Daftar Bayar 1',
      judulOverride: '',
      peserta: (report.peserta || []).map(p => ({ ...p, jumlahKegiatan: Math.max(1, Number(p.jumlahKegiatan || 1)) }))
    });
  }

  STATE.skMedia = (report.skFiles || []).map(f => ({ fileId: f.fileId, name: f.name, dataUrl: '' }));
  STATE.lampiranMedia = (report.lampiranFiles || []).map(f => ({ fileId: f.fileId, name: f.name, caption: f.caption || '', dataUrl: '' }));
  renderSharePanels(null, null, report.sharedUnits || [], report.sharedUsers || []);
  window.renderFlowchartPreview();
  switchView('buat-laporan', { skipRoute: true });
  showStage(2, replaceRoute);

  const secImgRefs = collectSectionImageRefs(report);
  await ensureMediaDataUrls([...STATE.skMedia, ...STATE.lampiranMedia, ...secImgRefs]);
  renderMediaList('sk');
  renderMediaList('lampiran');
  secImgRefs.forEach(ref => {
    if (!ref.dataUrl) return;
    document.querySelectorAll(`.emb-img-preview[data-file-id="${CSS.escape(ref.fileId)}"]`).forEach(img => {
      img.src = ref.dataUrl;
      img.classList.remove('hidden');
    });
  });
}
// ==================== DAFTAR LAPORAN (KELOMPOK + KOTOR/BERSIH + DETAIL KEGIATAN) ====================
async function loadReportsList(silent = false) {
  if (!silent) setLoading(true, 'Memuat daftar laporan...');
  try {
    const res = await apiCall('listReports', {}, silent);
    STATE.reportsCache = res.reports || [];
     populateYearSelectors();
     populateDaftarUnitFilter();
     renderBackupDataView();
    renderDaftarLaporanView();
    populateGroupBayarDropdown();
    renderGroupCards();
  } catch (e) {
    if (!silent) showToast('Gagal memuat daftar laporan.', 'error');
  } finally {
    if (!silent) setLoading(false);
  }
}

function buildReportGroupsSummary() {
  const groupsByKey = new Map();
  const byId = new Map();
  const byNomor = new Map();

  sortGroupsOldestFirst(STATE.groupsCache)
  .filter(g => getGroupYear(g) === STATE.selectedYear)
  .forEach(g => {
    const key = 'GRP:' + g.id;
    const obj = {
      key,
      groupId: g.id,
      nomorSk: g.nomorSk || '',
      tanggalSk: normalizeIsoDate(g.tanggalSk),
      judulSk: g.judulSk || '',
      unitKerja: normKey(g.unitKerja) === 'administrator pusat' ? '' : (g.unitKerja || ''),
      createdBy: g.createdBy || '',
      createdAt: g.createdAt || '9999',
       groupLocked: !!g.groupLocked,
      canModifyGroup: g.canModifyGroup !== false,
      canManageGroupLock: !!g.canManageGroupLock,
       disbursementStatus: String(g.disbursementStatus || ''),
      disbursementNote: String(g.disbursementNote || ''),
      disbursementUpdatedAt: String(g.disbursementUpdatedAt || ''),
      disbursementUpdatedByName: String(g.disbursementUpdatedByName || ''),
       participantUnitConfig: (g.participantUnitConfig && typeof g.participantUnitConfig === 'object') ? g.participantUnitConfig : null,
      masterPeserta: Array.isArray(g.peserta) ? g.peserta : [],
      reports: []
    };
    groupsByKey.set(key, obj);
    byId.set(g.id, obj);
    if (g.nomorSk) byNomor.set(normKey(g.nomorSk), obj);
  });

  (STATE.reportsCache || [])
  .filter(r => getReportYear(r) === STATE.selectedYear)
  .forEach(r => {
    let target = null;
    if (r.groupId && byId.has(r.groupId)) target = byId.get(r.groupId);
    else if (r.nomorSk && byNomor.has(normKey(r.nomorSk))) target = byNomor.get(normKey(r.nomorSk));
    else {
      const vKey = r.nomorSk ? ('NO:' + normKey(r.nomorSk)) : (r.judulSk ? ('JD:' + normKey(r.judulSk)) : 'UNGROUPED');
      if (!groupsByKey.has(vKey)) {
        const vObj = {
          key: vKey,
          groupId: r.groupId || '',
          nomorSk: r.nomorSk || '',
          tanggalSk: normalizeIsoDate(r.tanggalSk),
          judulSk: r.judulSk || (vKey === 'UNGROUPED' ? 'Laporan Tanpa Kelompok SK' : '(Tanpa Judul SK)'),
          unitKerja: normKey(r.unitKerja) === 'administrator pusat' ? '' : (r.unitKerja || ''),
          createdAt: r.createdAt || '9999',
          reports: []
        };
        groupsByKey.set(vKey, vObj);
        if (r.nomorSk) byNomor.set(normKey(r.nomorSk), vObj);
      }
      target = groupsByKey.get(vKey);
      if (r.createdAt && r.createdAt < target.createdAt) target.createdAt = r.createdAt;
    }
    target.reports.push(r);
  });

  const result = [];
  groupsByKey.forEach(g => {
    g.reports = sortReportsByActivityDate(g.reports);
    const payrollRows = g.reports.length ? computePayrollRows(g.reports, true, g.masterPeserta || []) : [];
    g.totalKotor = payrollRows.reduce((acc, x) => acc + Number(x.kotor || 0), 0);
    g.totalPajak = payrollRows.reduce((acc, x) => acc + Number(x.pajak || 0), 0);
    g.totalBersih = payrollRows.reduce((acc, x) => acc + Number(x.bersih || 0), 0);
    g.pesertaUnik = payrollRows.length;
    result.push(g);
  });

  // Urutan kelompok: paling awal dibuat berada di paling atas
  result.sort((a, b) => String(a.createdAt || '9999').localeCompare(String(b.createdAt || '9999')));
  return result;
}

function canModifyGroupObj(g) {
  if (!g || !g.groupId || !STATE.user) return false;
  if (STATE.user.role === 'admin') return true;
  if (g.createdBy && normKey(g.createdBy) === normKey(STATE.user.username)) return true;
  if (g.groupLocked || g.canModifyGroup === false) return false;
  if (STATE.user.unitKerja && g.unitKerja && normKey(g.unitKerja) === normKey(STATE.user.unitKerja)) return true;
  return false;
}

function populateGroupBayarDropdown() {
  const groups = buildReportGroupsSummary().filter(g => g.reports.length > 0 && matchesDaftarUnitFilter(g));
  const menu = document.getElementById('custom-group-menu');
  const hiddenInput = document.getElementById('select-kelompok-bayar');
  const labelEl = document.getElementById('custom-group-label');
  if (!menu || !hiddenInput || !labelEl) return;

  const prevVal = hiddenInput.value;
  menu.innerHTML = '';

  if (!groups.length) {
    menu.innerHTML = '<div class="muted" style="padding:10px;text-align:center;">Belum ada kelompok yang memiliki kegiatan.</div>';
    hiddenInput.value = '';
    labelEl.textContent = '-- Pilih Kelompok SK --';
    return;
  }

  let matchedPrev = false;
  groups.forEach(g => {
    const val = `${g.groupId}|||${g.nomorSk}|||${g.judulSk}`;
    const text = `[${g.reports.length} Kegiatan] SK: ${g.nomorSk || '-'} — ${g.judulSk || '(Tanpa Judul SK)'}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'custom-select-option' + (val === prevVal ? ' selected' : '');
    btn.textContent = text;
    btn.onclick = () => {
      hiddenInput.value = val;
      labelEl.textContent = text;
      menu.querySelectorAll('.custom-select-option').forEach(el => el.classList.remove('selected'));
      btn.classList.add('selected');
      menu.classList.add('hidden');
    };
    if (val === prevVal) {
      matchedPrev = true;
      labelEl.textContent = text;
    }
    menu.appendChild(btn);
  });

  if (!matchedPrev) {
    hiddenInput.value = '';
    labelEl.textContent = '-- Pilih Kelompok SK --';
  }
}

function renderDaftarLaporanView() {
  const groupsView = document.getElementById('reports-groups-view');
  const itemsView = document.getElementById('reports-items-view');
  if (!groupsView || !itemsView) return;

  if (STATE.selectedReportGroupKey) {
    const groups = buildReportGroupsSummary();
    const active = groups.find(g => g.key === STATE.selectedReportGroupKey);
    if (active) {
      groupsView.classList.add('hidden');
      itemsView.classList.remove('hidden');
      renderReportGroupDetail(active);
      return;
    }
    STATE.selectedReportGroupKey = null;
  }

  groupsView.classList.remove('hidden');
  itemsView.classList.add('hidden');
  renderDaftarLaporanGroups();
}

function renderDaftarLaporanGroups() {
  const grid = document.getElementById('reports-groups-grid');
  if (!grid) return;
  const q = (document.getElementById('search-groups-list')?.value || '').toLowerCase();
  const groups = buildReportGroupsSummary().filter(g =>
    matchesDaftarUnitFilter(g) &&
    (`${g.judulSk} ${g.nomorSk} ${g.unitKerja}`).toLowerCase().includes(q)
  );

  if (!groups.length) {
    const unitLbl = STATE.selectedUnitDaftar === '__NO_UNIT__'
      ? ' tanpa Unit Kerja'
      : (STATE.selectedUnitDaftar ? ` untuk unit "${escapeHtml(STATE.selectedUnitDaftar)}"` : '');
    grid.innerHTML = `<div class="center muted" style="grid-column:1/-1;padding:24px;">Belum ada kelompok kegiatan pada tahun ${escapeHtml(STATE.selectedYear)}${unitLbl}.</div>`;
    updateGroupRekapBar();
    return;
  }

  grid.innerHTML = '';
  groups.forEach((g, idx) => {
    const unitInfo = (STATE.user && STATE.user.role === 'admin' && g.unitKerja)
      ? `<div><b>Unit Kerja:</b> ${escapeHtml(g.unitKerja)}</div>` : '';
    const isOrphanGroup = !g.key.startsWith('GRP:');
    const isChecked = STATE.selectedReportGroupKeys.has(g.key);
    const lockBadge = g.groupLocked ? `<span class="badge badge-warn">🔒 Dikunci</span>` : '';
    const orphanBadge = isOrphanGroup ? `<span class="badge badge-red">Kelompok Terhapus</span>` : '';
    const card = document.createElement('div');
     let grpDisbHtml = '';
    if (g.disbursementStatus === 'dicairkan') {
      grpDisbHtml = `<div class="grp-disb-box grp-disb-yes"><b>✅ Sudah Dicairkan</b>${g.disbursementNote ? `<span class="grp-disb-note">Ket: ${escapeHtml(g.disbursementNote)}</span>` : ''}</div>`;
    } else if (g.disbursementStatus === 'tidak_dicairkan') {
      grpDisbHtml = `<div class="grp-disb-box grp-disb-no"><b>❌ Tidak Dicairkan</b>${g.disbursementNote ? `<span class="grp-disb-note">Ket: ${escapeHtml(g.disbursementNote)}</span>` : ''}</div>`;
    }
    card.className = 'report-group-card'
      + (g.groupLocked ? ' group-card-locked' : '')
      + (isChecked ? ' group-card-selected' : '');
    card.innerHTML = `
      <div class="group-card-top">
        <label class="group-check-label" title="Centang kelompok ini untuk dicetak ke Rekap Excel / PDF">
          <input type="checkbox" class="bulk-checkbox group-rekap-check" data-gkey="${escapeHtml(g.key)}" ${isChecked ? 'checked' : ''}>
          <span class="badge badge-blue">#${idx + 1} • ${g.reports.length} Kegiatan</span>
        </label>
        <div class="inline-controls" style="gap:4px;">
          <span class="badge badge-green">${g.pesertaUnik} Peserta</span>
          ${lockBadge}${orphanBadge}
        </div>
      </div>
      <h4>${escapeHtml(g.judulSk || '(Tanpa Judul SK)')}</h4>
      <div class="group-card-meta">
        <div><b>No. SK:</b> ${escapeHtml(g.nomorSk || '-')}</div>
        <div><b>Tanggal SK:</b> ${escapeHtml(formatTanggalIndo(g.tanggalSk, false) || '-')}</div>
        ${unitInfo}
      </div>
      <div class="rg-money-row">
        <div class="rg-money-box rg-kotor">
          <small>Jumlah Kotor Total</small>
          <strong>Rp ${formatRupiah(g.totalKotor)}</strong>
        </div>
        <div class="rg-money-box rg-bersih">
          <small>Jumlah Bersih Total</small>
          <strong>Rp ${formatRupiah(g.totalBersih)}</strong>
        </div>
      </div>
      ${grpDisbHtml}
      <div class="group-card-actions"></div>
    `;

    const grpCb = card.querySelector('.group-rekap-check');
    if (grpCb) {
      grpCb.addEventListener('change', () => {
        if (grpCb.checked) {
          STATE.selectedReportGroupKeys.add(g.key);
          card.classList.add('group-card-selected');
        } else {
          STATE.selectedReportGroupKeys.delete(g.key);
          card.classList.remove('group-card-selected');
        }
        updateGroupRekapBar();
      });
    }

    const act = card.querySelector('.group-card-actions');
    const bView = document.createElement('button');
    bView.type = 'button';
    bView.className = 'btn btn-primary btn-sm';
    bView.textContent = `👁️ Lihat (${g.reports.length} Kegiatan)`;
    bView.onclick = () => window.openReportGroupDetail(g.key);
    act.appendChild(bView);

    if (canModifyGroupObj(g)) {
      const bEdit = document.createElement('button');
      bEdit.type = 'button';
      bEdit.className = 'btn btn-outline btn-xs';
      bEdit.textContent = '✏️ Edit Kelompok';
      bEdit.onclick = () => window.editGroupById(g.groupId, 'daftar-laporan');
      act.appendChild(bEdit);

      const bSyncSk = document.createElement('button');
      bSyncSk.type = 'button';
      bSyncSk.className = 'btn btn-outline btn-xs';
      bSyncSk.textContent = '🔄 Sinkron Data SK';
      bSyncSk.title = 'Sinkronkan Judul SK & Nomor SK kelompok ke seluruh kegiatan & Daftar Bayar';
      bSyncSk.onclick = () => window.syncGroupSkById(g.groupId);
      act.appendChild(bSyncSk);
       const bDisb = document.createElement('button');
      bDisb.type = 'button';
      bDisb.className = g.disbursementStatus === 'dicairkan'
        ? 'btn btn-success btn-xs'
        : (g.disbursementStatus === 'tidak_dicairkan' ? 'btn btn-danger btn-xs' : 'btn btn-outline btn-xs');
      bDisb.textContent = g.disbursementStatus === 'dicairkan'
        ? '✅ Dicairkan'
        : (g.disbursementStatus === 'tidak_dicairkan' ? '❌ Tdk Cair' : '💸 Pencairan');
      bDisb.onclick = () => openGroupDisbursementModal(g);
      act.appendChild(bDisb);
       const unitAssignedCnt = (g.participantUnitConfig && Array.isArray(g.participantUnitConfig.assignments))
        ? g.participantUnitConfig.assignments.filter(x => x && x.unitKerja).length
        : 0;
      const bUnitP = document.createElement('button');
      bUnitP.type = 'button';
      bUnitP.className = unitAssignedCnt > 0 ? 'btn btn-secondary btn-xs' : 'btn btn-outline btn-xs';
      bUnitP.textContent = unitAssignedCnt > 0 ? `🏢 Unit (${unitAssignedCnt})` : '🏢 Unit Peserta';
      bUnitP.title = 'Edit Unit Kerja & Urutan Peserta (opsional, untuk pengurutan rekap)';
      bUnitP.onclick = () => openGroupUnitPesertaModal(g);
      act.appendChild(bUnitP);
    }
    if (g.canManageGroupLock && g.groupId) {
      const bLockGrp = document.createElement('button');
      bLockGrp.type = 'button';
      bLockGrp.className = g.groupLocked ? 'btn btn-warn btn-xs' : 'btn btn-outline btn-xs';
      bLockGrp.textContent = g.groupLocked ? '🔓 Buka Kunci' : '🔒 Kunci Kelompok';
      bLockGrp.onclick = () => window.toggleGroupLockById(g.groupId);
      act.appendChild(bLockGrp);
    }

    if (g.groupId) {
      const bSk = document.createElement('button');
      bSk.type = 'button';
      bSk.className = 'btn btn-outline btn-xs';
      bSk.textContent = '📜 Cetak SK';
      bSk.onclick = () => window.exportGroupSkPdf(g.groupId, g.nomorSk, g.judulSk);
      act.appendChild(bSk);
    }

    if (g.reports.length) {
      const bXls = document.createElement('button');
      bXls.type = 'button';
      bXls.className = 'btn btn-success btn-xs';
      bXls.textContent = 'Bayar XLS';
      bXls.onclick = () => window.exportPayrollGroupDirect(g.groupId, g.nomorSk, g.judulSk, 'excel');

      const bPdf = document.createElement('button');
      bPdf.type = 'button';
      bPdf.className = 'btn btn-danger btn-xs';
      bPdf.textContent = 'Bayar PDF';
      bPdf.onclick = () => window.exportPayrollGroupDirect(g.groupId, g.nomorSk, g.judulSk, 'pdf');

      act.append(bXls, bPdf);
    }
    if (isOrphanGroup && g.reports.some(r => r.canEdit !== false)) {
      const bClean = document.createElement('button');
      bClean.type = 'button';
      bClean.className = 'btn btn-del btn-xs';
      bClean.textContent = '🗑️ Hapus';
      bClean.onclick = () => window.deleteOrphanGroupReports(g.key);
      act.appendChild(bClean);
    }

    grid.appendChild(card);
  });

  updateGroupRekapBar();
}
window.openReportGroupDetail = function (groupKey, replaceRoute = false) {
  STATE.selectedReportGroupKey = groupKey;
  STATE.selectedReportIds.clear();
  const searchInp = document.getElementById('search-reports');
  if (searchInp) searchInp.value = '';
  renderDaftarLaporanView();
  const grp = buildReportGroupsSummary().find(g => g.key === groupKey);
  if (grp) {
    const routeId = grp.groupId || encodeURIComponent(grp.key);
    const slug = slugifyPathPart(grp.judulSk || grp.nomorSk);
    setPageMeta(
      `${grp.judulSk || grp.nomorSk || 'Detail Kelompok'} — Daftar Laporan`,
      `#/daftar-laporan/kelompok/${routeId}/${slug}`,
      replaceRoute
    );
  }
};

function renderReportGroupDetail(g) {
  document.getElementById('detail-grp-title').textContent = (g.groupLocked ? '🔒 ' : '') + (g.judulSk || '(Tanpa Judul SK)');
  const unitTxt = (STATE.user && STATE.user.role === 'admin' && g.unitKerja) ? ` • 🏢 ${escapeHtml(g.unitKerja)}` : '';
  document.getElementById('detail-grp-meta').innerHTML =
    `📜 SK: ${escapeHtml(g.nomorSk || '-')} (${escapeHtml(formatTanggalIndo(g.tanggalSk, false) || '-')})${unitTxt}`;
  const disbPill = g.disbursementStatus === 'dicairkan'
    ? `<div class="gdb-pill" style="background:rgba(22,163,74,.35);border-color:#86efac;">✅ <b>Sudah Dicairkan</b>${g.disbursementNote ? ' — ' + escapeHtml(g.disbursementNote) : ''}</div>`
    : (g.disbursementStatus === 'tidak_dicairkan'
      ? `<div class="gdb-pill" style="background:rgba(220,38,38,.35);border-color:#fca5a5;">❌ <b>Tidak Dicairkan</b>${g.disbursementNote ? ' — ' + escapeHtml(g.disbursementNote) : ''}</div>`
      : '');
  document.getElementById('detail-grp-totals').innerHTML = `
    <div class="gdb-pill">📋 <b>${g.reports.length}</b> Kegiatan</div>
    <div class="gdb-pill">💵 Total Kotor: <b>Rp ${formatRupiah(g.totalKotor)}</b></div>
    <div class="gdb-pill">🧾 Total Pajak: <b>Rp ${formatRupiah(g.totalPajak)}</b></div>
    <div class="gdb-pill">✅ Total Bersih: <b>Rp ${formatRupiah(g.totalBersih)}</b></div>
    ${disbPill}
  `;

   
   const btnDetailLock = document.getElementById('btn-detail-lock-group');
if (btnDetailLock) {
  if (g.canManageGroupLock && g.groupId) {
    btnDetailLock.classList.remove('hidden');
    btnDetailLock.className = g.groupLocked ? 'btn btn-warn btn-sm' : 'btn btn-outline btn-sm';
    btnDetailLock.textContent = g.groupLocked ? '🔓 Buka Kunci Kelompok' : '🔒 Kunci Kelompok';
    btnDetailLock.onclick = () => window.toggleGroupLockById(g.groupId);
  } else {
    btnDetailLock.classList.add('hidden');
    btnDetailLock.onclick = null;
  }
}
   const btnDetailSk = document.getElementById('btn-detail-print-sk');
  if (btnDetailSk) {
    if (g.groupId) {
      btnDetailSk.classList.remove('hidden');
      btnDetailSk.onclick = () => window.exportGroupSkPdf(g.groupId, g.nomorSk, g.judulSk);
    } else {
      btnDetailSk.classList.add('hidden');
      btnDetailSk.onclick = null;
    }
  }

  const btnDetailEdit = document.getElementById('btn-detail-edit-group');
  if (btnDetailEdit) {
    if (canModifyGroupObj(g)) {
      btnDetailEdit.classList.remove('hidden');
      btnDetailEdit.onclick = () => window.editGroupById(g.groupId, 'daftar-laporan');
    } else {
      btnDetailEdit.classList.add('hidden');
      btnDetailEdit.onclick = null;
    }
  }

  const btnDetailSyncSk = document.getElementById('btn-detail-sync-sk');
  if (btnDetailSyncSk) {
    if (canModifyGroupObj(g)) {
      btnDetailSyncSk.classList.remove('hidden');
      btnDetailSyncSk.onclick = () => window.syncGroupSkById(g.groupId);
    } else {
      btnDetailSyncSk.classList.add('hidden');
      btnDetailSyncSk.onclick = null;
    }
  }

  const btnDetailPeserta = document.getElementById('btn-detail-edit-peserta');
   const btnDetailDisb = document.getElementById('btn-detail-disbursement');
   const btnDetailUnitP = document.getElementById('btn-detail-unit-peserta');
  if (btnDetailUnitP) {
    if (canModifyGroupObj(g)) {
      const uCnt = (g.participantUnitConfig && Array.isArray(g.participantUnitConfig.assignments))
        ? g.participantUnitConfig.assignments.filter(x => x && x.unitKerja).length
        : 0;
      btnDetailUnitP.classList.remove('hidden');
      btnDetailUnitP.className = uCnt > 0 ? 'btn btn-secondary btn-sm' : 'btn btn-outline btn-sm';
      btnDetailUnitP.textContent = uCnt > 0 ? `🏢 Unit Peserta (${uCnt})` : '🏢 Unit Peserta';
      btnDetailUnitP.onclick = () => openGroupUnitPesertaModal(g);
    } else {
      btnDetailUnitP.classList.add('hidden');
      btnDetailUnitP.onclick = null;
    }
  }
  if (btnDetailDisb) {
    if (canModifyGroupObj(g)) {
      btnDetailDisb.classList.remove('hidden');
      btnDetailDisb.className = g.disbursementStatus === 'dicairkan'
        ? 'btn btn-success btn-sm'
        : (g.disbursementStatus === 'tidak_dicairkan' ? 'btn btn-danger btn-sm' : 'btn btn-outline btn-sm');
      btnDetailDisb.textContent = g.disbursementStatus === 'dicairkan'
        ? '✅ Sudah Dicairkan'
        : (g.disbursementStatus === 'tidak_dicairkan' ? '❌ Tidak Dicairkan' : '💸 Status Pencairan');
      btnDetailDisb.onclick = () => openGroupDisbursementModal(g);
    } else {
      btnDetailDisb.classList.add('hidden');
      btnDetailDisb.onclick = null;
    }
  }
  if (btnDetailPeserta) {
    if (canModifyGroupObj(g) && g.reports.length > 0) {
      btnDetailPeserta.classList.remove('hidden');
      btnDetailPeserta.onclick = () => openGroupParticipantsModal(g);
    } else {
      btnDetailPeserta.classList.add('hidden');
      btnDetailPeserta.onclick = null;
    }
  }

document.getElementById('btn-detail-pay-excel').onclick = () => window.exportPayrollGroupDirect(g.groupId, g.nomorSk, g.judulSk, 'excel');
document.getElementById('btn-detail-pay-pdf').onclick = () => window.exportPayrollGroupDirect(g.groupId, g.nomorSk, g.judulSk, 'pdf');

renderReportsTable(g.reports);
}

function formatPrintSummaryHtml(label, icon, info) {
  if (info && Number(info.count || 0) > 0) {
    const printers = Array.isArray(info.printers) ? info.printers : [];
    const whoStr = printers
      .map(p => (p.count > 1 ? `${p.name} (${p.count}x)` : p.name))
      .join(', ');
    return `<div class="ket-item ket-ok">${icon} ${label}: <b>Dicetak ${info.count}x</b>${whoStr ? `<span class="ket-who">oleh ${escapeHtml(whoStr)}</span>` : ''}</div>`;
  }
  return `<div class="ket-item ket-muted">${icon} ${label}: Belum dicetak</div>`;
}

function renderReportsTable(sourceList = null) {
  const tbody = document.getElementById('reports-tbody');
  if (!tbody) return;
  let list = sourceList;
  if (!list && STATE.selectedReportGroupKey) {
    const grp = buildReportGroupsSummary().find(g => g.key === STATE.selectedReportGroupKey);
    list = grp ? grp.reports : [];
  }
  list = sortReportsByActivityDate(list || []);

  const q = (document.getElementById('search-reports')?.value || '').toLowerCase();
  const filtered = list.filter(r =>
    (`${r.judulLaporan} ${r.lokasi || ''} ${r.createdBy} ${r.createdByName || ''} ${r.updatedByName || ''}`).toLowerCase().includes(q)
  );
  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="center muted">Belum ada kegiatan di dalam kelompok ini.</td></tr>';
    updateBulkActionBar();
    return;
  }
  tbody.innerHTML = '';
  filtered.forEach((r, idx) => {
    const hasShare = ((r.sharedUnits || []).length > 0 || (r.sharedUsers || []).length > 0);
    const shareBadge = (r.canManageLock && hasShare)
      ? `<span class="badge badge-green" style="font-size:10px;margin-left:4px;">Dibagikan</span>` : '';
    const tglLabel = r.tanggalMulai
      ? (r.tanggalSelesai && r.tanggalSelesai !== r.tanggalMulai
        ? `${formatTanggalIndo(r.tanggalMulai, false)} s.d. ${formatTanggalIndo(r.tanggalSelesai, false)}`
        : formatTanggalIndo(r.tanggalMulai, false))
      : 'Tanggal belum diisi';

    const canEdit = r.canEdit !== false;
    const canManageLock = !!r.canManageLock;
    const isChecked = STATE.selectedReportIds.has(r.id);
    const creatorFullName = r.createdByName || r.createdBy || '-';
    const editorHtml = r.updatedByName
      ? `<div class="edit-meta-note">(diedit oleh ${escapeHtml(r.updatedByName)} tanggal : ${escapeHtml(formatDateTimeIndo(r.editedAt || r.updatedAt))})</div>`
      : '';

    const lampCount = Number(r.lampiranCount || 0);
    const lampHtml = lampCount > 0
      ? `<div class="ket-item ket-ok">📎 Lampiran: <b>Lengkap (${lampCount} foto)</b></div>`
      : `<div class="ket-item ket-warn">📎 Lampiran: <b>Belum ada lampiran</b></div>`;
    const lapPrintHtml = formatPrintSummaryHtml('Laporan', '📄', r.printLaporan);
    const hadirHtml = formatPrintSummaryHtml('Daftar Hadir', '📋', r.printHadir);
    const bayarHtml = formatPrintSummaryHtml('Daftar Bayar', '💰', r.printBayar);
     let disbHtml = '';
    if (r.disbursementStatus === 'dicairkan') {
      const metaDisb = [r.disbursementUpdatedByName, r.disbursementUpdatedAt ? formatDateTimeIndo(r.disbursementUpdatedAt) : ''].filter(Boolean).join(' • ');
      disbHtml = `<div class="ket-item ket-cair-yes">✅ <b>Sudah Dicairkan</b>${r.disbursementNote ? `<span class="ket-who">Ket: ${escapeHtml(r.disbursementNote)}</span>` : ''}${metaDisb ? `<span class="ket-who">${escapeHtml(metaDisb)}</span>` : ''}</div>`;
    } else if (r.disbursementStatus === 'tidak_dicairkan') {
      const metaDisb = [r.disbursementUpdatedByName, r.disbursementUpdatedAt ? formatDateTimeIndo(r.disbursementUpdatedAt) : ''].filter(Boolean).join(' • ');
      disbHtml = `<div class="ket-item ket-cair-no">❌ <b>Tidak Dicairkan</b>${r.disbursementNote ? `<span class="ket-who">Ket: ${escapeHtml(r.disbursementNote)}</span>` : ''}${metaDisb ? `<span class="ket-who">${escapeHtml(metaDisb)}</span>` : ''}</div>`;
    }
    const lockInfoHtml = r.editLocked
      ? `<div class="ket-item ket-lock">🔒 Edit dikunci${(r.editAllowedNames && r.editAllowedNames.length) ? `<span class="ket-who">Akses: ${escapeHtml(r.editAllowedNames.join(', '))}</span>` : ''}</div>`
      : '';
     let shareInfoHtml = '';
    if (canManageLock && hasShare) {
      const unitLabels = (r.sharedUnitsDisplay || r.sharedUnits || []).map(u => normKey(u) === '__all__' ? 'Semua Unit Kerja' : u);
      const userLabels = (r.sharedUserNames || r.sharedUsers || []);
      const combinedAccess = [...unitLabels, ...userLabels].filter(Boolean);
      if (combinedAccess.length) {
        shareInfoHtml = `<div class="ket-item ket-share">👁️ Dapat diakses oleh:<span class="ket-who">${escapeHtml(combinedAccess.join(', '))}</span></div>`;
      }
    }

    let aksiHtml = '';
    if (canEdit) {
      aksiHtml += `<button type="button" class="btn btn-xs btn-outline" onclick="editReportById('${r.id}')">Edit</button>`;
      aksiHtml += `<button type="button" class="btn btn-xs btn-del" onclick="deleteReportById('${r.id}')">Hapus</button>`;
       const disbBtnCls = r.disbursementStatus === 'dicairkan'
        ? 'btn-success'
        : (r.disbursementStatus === 'tidak_dicairkan' ? 'btn-danger' : 'btn-outline');
      const disbBtnTxt = r.disbursementStatus === 'dicairkan'
        ? '✅ Dicairkan'
        : (r.disbursementStatus === 'tidak_dicairkan' ? '❌ Tdk Cair' : '💸 Pencairan');
      aksiHtml += `<button type="button" class="btn btn-xs ${disbBtnCls}" onclick="openReportDisbursementModal('${r.id}')">${disbBtnTxt}</button>`;
    } else if (r.groupLocked || r.editLocked) {
      aksiHtml += `<span class="badge badge-warn">🔒 Terkunci</span>`;
    } else {
      aksiHtml += `<small class="muted">Lihat Saja</small>`;
    }
    if (canManageLock) {
      aksiHtml += `<button type="button" class="btn btn-xs ${r.editLocked ? 'btn-warn' : 'btn-outline'}" onclick="openReportLockModal('${r.id}')">${r.editLocked ? '🔒 Atur Kunci' : '🔓 Kunci'}</button>`;
    }

    const tr = document.createElement('tr');
    if (isChecked) tr.classList.add('row-selected');
    tr.innerHTML = `
      <td class="center">
        <input type="checkbox" class="bulk-checkbox report-check" data-id="${escapeHtml(r.id)}" ${isChecked ? 'checked' : ''}>
      </td>
      <td class="center">${idx + 1}</td>
      <td>
        <b>${escapeHtml(r.judulLaporan)}</b>${shareBadge}<br>
        <small class="muted">📅 ${escapeHtml(tglLabel)}${r.lokasi ? ' • 📍 ' + escapeHtml(r.lokasi) : ''}</small>
      </td>
      <td>
        <div class="creator-name">${escapeHtml(creatorFullName)}</div>
        ${editorHtml}
      </td>
      <td>
        <div class="ket-stack">
        ${disbHtml}
          ${lampHtml}
          ${lapPrintHtml}
          ${hadirHtml}
          ${bayarHtml}
          ${lockInfoHtml}
          ${shareInfoHtml}
        </div>
      </td>
      <td>
        <div class="action-stack">
          <button type="button" class="btn btn-xs btn-primary" onclick="exportReportById('${r.id}','word')">Word</button>
          <button type="button" class="btn btn-xs btn-danger" onclick="exportReportById('${r.id}','pdf')">PDF</button>
          <button type="button" class="btn btn-xs btn-success" onclick="exportReportById('${r.id}','excel')">Excel</button>
        </div>
      </td>
      <td>
        <div class="action-stack">
          <button type="button" class="btn btn-xs btn-secondary" onclick="exportAttendanceById('${r.id}','pdf')">Hadir PDF</button>
          <button type="button" class="btn btn-xs btn-outline" onclick="exportAttendanceById('${r.id}','excel')">Hadir XLS</button>
          <button type="button" class="btn btn-xs btn-warn" onclick="exportPayrollSingleById('${r.id}','pdf')">Bayar PDF</button>
          <button type="button" class="btn btn-xs btn-outline" onclick="exportPayrollSingleById('${r.id}','excel')">Bayar XLS</button>
        </div>
      </td>
      <td>
        <div class="action-stack">${aksiHtml}</div>
      </td>
    `;

    const cb = tr.querySelector('.report-check');
    if (cb) {
      cb.addEventListener('change', () => {
        if (cb.checked) {
          STATE.selectedReportIds.add(r.id);
          tr.classList.add('row-selected');
        } else {
          STATE.selectedReportIds.delete(r.id);
          tr.classList.remove('row-selected');
        }
        updateBulkActionBar();
      });
    }
    tbody.appendChild(tr);
  });
  updateBulkActionBar();
}
function updateBulkActionBar() {
  const bar = document.getElementById('bulk-actions-bar');
  const countEl = document.getElementById('bulk-selected-count');
  const checkAll = document.getElementById('check-all-reports');
  const lockBtn = document.getElementById('btn-bulk-lock');
  const shareBtn = document.getElementById('btn-bulk-share');
  const removeSkBtn = document.getElementById('btn-bulk-remove-sk');
  const moveBtn = document.getElementById('btn-bulk-move');
  const delBtn = document.getElementById('btn-bulk-delete');
  const count = STATE.selectedReportIds.size;

  if (bar && countEl) {
    bar.classList.toggle('hidden', count === 0);
    countEl.textContent = `${count} kegiatan dipilih`;
  }

  const selectedReps = Array.from(STATE.selectedReportIds)
    .map(id => (STATE.reportsCache || []).find(r => r.id === id))
    .filter(Boolean);

  const editableCount = selectedReps.filter(r => r.canEdit !== false).length;
  const manageableCount = selectedReps.filter(r => !!r.canManageLock).length;

  if (removeSkBtn) removeSkBtn.classList.toggle('hidden', editableCount === 0);
  if (moveBtn) moveBtn.classList.toggle('hidden', editableCount === 0);
  if (delBtn) delBtn.classList.toggle('hidden', editableCount === 0);
   const disbBulkBtn = document.getElementById('btn-bulk-disbursement');
   if (disbBulkBtn) disbBulkBtn.classList.toggle('hidden', editableCount === 0);
  if (lockBtn) lockBtn.classList.toggle('hidden', manageableCount === 0);
  if (shareBtn) shareBtn.classList.toggle('hidden', manageableCount === 0);

  if (checkAll) {
    const visibleChecks = Array.from(document.querySelectorAll('#reports-tbody .report-check:not(:disabled)'));
    const checkedVisible = visibleChecks.filter(c => c.checked).length;
    checkAll.checked = visibleChecks.length > 0 && checkedVisible === visibleChecks.length;
    checkAll.indeterminate = checkedVisible > 0 && checkedVisible < visibleChecks.length;
  }
}

async function handleBulkDeleteReports() {
  const ids = Array.from(STATE.selectedReportIds);
  if (!ids.length) return showToast('Pilih minimal 1 kegiatan terlebih dahulu.', 'warn');
  if (!confirm(`Yakin ingin menghapus ${ids.length} kegiatan yang dipilih secara permanen?`)) return;

  setLoading(true, `Menghapus ${ids.length} kegiatan terpilih...`);
  try {
    const res = await apiCall('deleteReportsBatch', { ids });
    STATE.selectedReportIds.clear();
    showToast(res.message || `${ids.length} kegiatan berhasil dihapus.`, 'success');
    await Promise.all([loadGroupsList(true), loadReportsList(true)]);
  } catch (e) {} finally {
    setLoading(false);
  }
}

function openMoveGroupModal() {
  const ids = Array.from(STATE.selectedReportIds);
  if (!ids.length) return showToast('Pilih minimal 1 kegiatan terlebih dahulu.', 'warn');

  STATE.moveTargetGroupId = '';
  document.getElementById('move-modal-subtitle').textContent =
    `Memindahkan ${ids.length} kegiatan terpilih ke kelompok lain:`;
  const searchInp = document.getElementById('search-move-target');
  if (searchInp) searchInp.value = '';
  renderMoveTargetList();
  document.getElementById('modal-move-group').classList.remove('hidden');

  const grp = buildReportGroupsSummary().find(g => g.key === STATE.selectedReportGroupKey);
  const routeId = grp ? (grp.groupId || encodeURIComponent(grp.key)) : 'kelompok';
  setPageMeta(`Pindah Kelompok (${ids.length} Kegiatan)`, `#/daftar-laporan/kelompok/${routeId}/pindah`, true);
}

function closeMoveGroupModal() {
  document.getElementById('modal-move-group').classList.add('hidden');
  STATE.moveTargetGroupId = '';
  const grp = buildReportGroupsSummary().find(g => g.key === STATE.selectedReportGroupKey);
  if (grp && document.getElementById('view-daftar-laporan')?.classList.contains('active')) {
    const routeId = grp.groupId || encodeURIComponent(grp.key);
    const slug = slugifyPathPart(grp.judulSk || grp.nomorSk);
    setPageMeta(
      `${grp.judulSk || grp.nomorSk || 'Detail Kelompok'} — Daftar Laporan`,
      `#/daftar-laporan/kelompok/${routeId}/${slug}`,
      true
    );
  }
}

function renderMoveTargetList() {
  const box = document.getElementById('move-target-list');
  if (!box) return;
  const q = (document.getElementById('search-move-target')?.value || '').toLowerCase();
  const currentGroupId = (STATE.selectedReportGroupKey || '').startsWith('GRP:')
    ? STATE.selectedReportGroupKey.slice(4)
    : '';

  const candidates = sortGroupsOldestFirst(STATE.groupsCache).filter(g => {
    if (currentGroupId && g.id === currentGroupId) return false;
    return (`${g.judulSk} ${g.nomorSk} ${g.unitKerja}`).toLowerCase().includes(q);
  });

  if (!candidates.length) {
    box.innerHTML = '<div class="muted center" style="padding:18px;">Tidak ada kelompok tujuan lain yang tersedia. Buat kelompok baru terlebih dahulu di menu Buat Laporan.</div>';
    return;
  }

  box.innerHTML = '';
  candidates.forEach(g => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'move-target-item' + (STATE.moveTargetGroupId === g.id ? ' selected' : '');
    const cleanUnit = normKey(g.unitKerja) === 'administrator pusat' ? '' : (g.unitKerja || '');
    const unitSeg = (STATE.user && STATE.user.role === 'admin' && cleanUnit) ? ` • 🏢 ${escapeHtml(cleanUnit)}` : '';
    btn.innerHTML = `
      <strong>${escapeHtml(g.judulSk || '(Tanpa Judul SK)')}</strong>
      <small>📜 SK: ${escapeHtml(g.nomorSk || '-')} (${escapeHtml(formatTanggalIndo(g.tanggalSk, false) || '-')}) • 👥 ${g.pesertaCount || (g.peserta || []).length} Peserta${unitSeg}</small>
    `;
    btn.onclick = () => {
      STATE.moveTargetGroupId = g.id;
      box.querySelectorAll('.move-target-item').forEach(el => el.classList.remove('selected'));
      btn.classList.add('selected');
    };
    box.appendChild(btn);
  });
}

async function confirmBulkMoveGroup() {
  const ids = Array.from(STATE.selectedReportIds);
  if (!ids.length) return showToast('Tidak ada kegiatan yang dipilih.', 'warn');
  if (!STATE.moveTargetGroupId) return showToast('Pilih kelompok tujuan terlebih dahulu.', 'warn');

  const targetObj = STATE.groupsCache.find(g => g.id === STATE.moveTargetGroupId);
  const targetName = targetObj ? (targetObj.judulSk || targetObj.nomorSk) : 'kelompok tujuan';
  if (!confirm(`Pindahkan ${ids.length} kegiatan ke kelompok "${targetName}"?\n\nData SK, PPK, Bendahara, Nominal & Peserta kegiatan terpilih akan disesuaikan dengan kelompok tujuan, sedangkan isi laporan tetap utuh.`)) {
    return;
  }

  setLoading(true, `Memindahkan ${ids.length} kegiatan ke kelompok tujuan...`);
  try {
    const res = await apiCall('moveReportsBatch', {
      ids,
      targetGroupId: STATE.moveTargetGroupId
    });
    closeMoveGroupModal();
    STATE.selectedReportIds.clear();
    showToast(res.message || `${ids.length} kegiatan berhasil dipindahkan.`, 'success');
    await Promise.all([loadGroupsList(true), loadReportsList(true)]);
  } catch (e) {} finally {
    setLoading(false);
  }
}

// ==================== MODAL MATRIKS EDIT PESERTA PER KELOMPOK ====================
function formatShortDateId(isoDate) {
  const iso = normalizeIsoDate(isoDate);
  if (!iso) return 'Tgl?';
  const parts = iso.split('-');
  const moIdx = Number(parts[1]) - 1;
  const monShort = (BULAN_ID[moIdx] || '').slice(0, 3);
  return `${Number(parts[2])} ${monShort}`;
}

async function openGroupParticipantsModal(groupSummary) {
  if (!groupSummary || !groupSummary.reports.length) {
    return showToast('Belum ada kegiatan di dalam kelompok ini.', 'warn');
  }

  setLoading(true, 'Memuat data peserta kelompok & seluruh kegiatan...');
  try {
    const [grpRes, repRes] = await Promise.all([
      groupSummary.groupId ? apiCall('getGroup', { id: groupSummary.groupId }) : Promise.resolve({ group: null }),
      apiCall('getReportsByGroup', {
        groupId: groupSummary.groupId,
        nomorSk: groupSummary.nomorSk,
        judulSk: groupSummary.judulSk
      })
    ]);

    const masterGroup = grpRes && grpRes.group ? grpRes.group : null;
    const masterPeserta = (masterGroup && Array.isArray(masterGroup.peserta) ? masterGroup.peserta : [])
      .filter(p => p && String(p.nama || '').trim())
      .map(p => ({
        nama: String(p.nama || '').trim(),
        jabatan: String(p.jabatan || '').trim(),
        pangkat: String(p.pangkat || '').trim(),
        golongan: String(p.golongan || '').trim(),
        satuan: Number(p.satuan || (masterGroup ? masterGroup.nominalDefault : 0) || 0)
      }));

    const fullMap = new Map();
    (repRes.reports || []).forEach(r => fullMap.set(r.id, r));

    const activities = sortReportsByActivityDate(groupSummary.reports).map((r, idx) => {
      const full = fullMap.get(r.id) || {};
      return {
        index: idx + 1,
        id: r.id,
        judulLaporan: r.judulLaporan || '(Tanpa Judul)',
        tanggalMulai: r.tanggalMulai || '',
        tanggalSelesai: r.tanggalSelesai || '',
        canEdit: r.canEdit !== false,
        nominalDefault: Number(full.nominalDefault || r.nominalDefault || (masterGroup ? masterGroup.nominalDefault : 0) || 0),
        peserta: Array.isArray(full.peserta) ? full.peserta : (Array.isArray(r.peserta) ? r.peserta : [])
      };
    });

    const participants = [];
    const seen = new Set();
    const pushParticipant = (p, fallbackNominal = 0) => {
      const key = normKey(p.nama);
      if (!key || seen.has(key)) return;
      seen.add(key);
      participants.push({
        nama: String(p.nama || '').trim(),
        jabatan: String(p.jabatan || '').trim(),
        pangkat: String(p.pangkat || '').trim(),
        golongan: String(p.golongan || '').trim(),
        satuan: Number(p.satuan || fallbackNominal || 0)
      });
    };

    const grpNom = Number((masterGroup && masterGroup.nominalDefault) || 0);
    masterPeserta.forEach(p => pushParticipant(p, grpNom));
    activities.forEach(act => {
      act.peserta.forEach(p => pushParticipant(p, act.nominalDefault || grpNom));
    });

    const checks = participants.map(p => {
      const pKey = normKey(p.nama);
      return activities.map(act => act.peserta.some(ap => normKey(ap.nama) === pKey));
    });

    // Target default per peserta = jumlah kegiatan editable yang sedang tercentang
    const targets = checks.map(row =>
      row.filter((v, aIdx) => v && activities[aIdx].canEdit).length
    );

    STATE.participantMatrix = {
      groupKey: groupSummary.key,
      groupId: groupSummary.groupId,
      judulSk: groupSummary.judulSk || groupSummary.nomorSk || 'Kelompok Kegiatan',
      nomorSk: groupSummary.nomorSk || '',
      groupNominalDefault: grpNom,
      masterParticipants: masterPeserta,
      activities,
      participants,
      checks,
      targets
    };

    document.getElementById('peserta-modal-subtitle').textContent =
      `${STATE.participantMatrix.judulSk} • ${activities.length} Kegiatan (urut tanggal paling awal)`;

    const legendList = document.getElementById('matrix-legend-list');
    legendList.innerHTML = activities.map(act => {
      const tgl = act.tanggalMulai ? formatTanggalIndo(act.tanggalMulai, false) : 'Tanggal belum diisi';
      return `<li><b>${escapeHtml(act.judulLaporan)}</b> <span class="muted">(${escapeHtml(tgl)})</span></li>`;
    }).join('');
    document.getElementById('matrix-activities-legend').open = false;

    renderParticipantMatrixTable();
    document.getElementById('modal-group-participants').classList.remove('hidden');

    if (typeof setPageMeta === 'function') {
      const routeId = groupSummary.groupId || encodeURIComponent(groupSummary.key);
      setPageMeta(
        `Edit Peserta — ${STATE.participantMatrix.judulSk}`,
        `#/daftar-laporan/kelompok/${routeId}/edit-peserta`,
        true
      );
    }
  } catch (err) {
    showToast('Gagal memuat matriks peserta: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}
function closeGroupParticipantsModal() {
  document.getElementById('modal-group-participants').classList.add('hidden');
  const prevKey = STATE.participantMatrix ? STATE.participantMatrix.groupKey : STATE.selectedReportGroupKey;
  STATE.participantMatrix = null;

  if (typeof setPageMeta === 'function' && prevKey && document.getElementById('view-daftar-laporan')?.classList.contains('active')) {
    const grp = buildReportGroupsSummary().find(g => g.key === prevKey);
    if (grp) {
      const routeId = grp.groupId || encodeURIComponent(grp.key);
      const slug = slugifyPathPart(grp.judulSk || grp.nomorSk);
      setPageMeta(`${grp.judulSk || grp.nomorSk} — Daftar Laporan`, `#/daftar-laporan/kelompok/${routeId}/${slug}`, true);
    }
  }
}

function reloadMatrixFromGroupMaster() {
  const m = STATE.participantMatrix;
  if (!m) return;
  if (!m.masterParticipants.length) {
    return showToast('Daftar peserta pada data Kelompok masih kosong. Isi terlebih dahulu lewat tombol Edit Kelompok.', 'warn');
  }

  const editableCount = m.activities.filter(act => act.canEdit).length;
  m.participants = m.masterParticipants.map(p => ({ ...p }));
  m.checks = m.participants.map(() => m.activities.map(act => act.canEdit));
  m.targets = m.participants.map(() => editableCount);
  renderParticipantMatrixTable();
  showToast(
    `Daftar peserta dimuat ulang (${m.participants.length} orang) dan dicentang untuk seluruh ${m.activities.length} kegiatan.`,
    'success'
  );
}

function toggleAllMatrixChecks(checked) {
  const m = STATE.participantMatrix;
  if (!m) return;
  const editableCount = m.activities.filter(act => act.canEdit).length;
  m.checks = m.participants.map(() => m.activities.map(act => (act.canEdit ? checked : false)));
  m.targets = m.participants.map(() => (checked ? editableCount : 0));
  renderParticipantMatrixTable();
}
function shuffleArrayFisherYates(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function generateRandomBalancedMatrix() {
  const m = STATE.participantMatrix;
  if (!m || !m.participants.length) return;

  const editableIndices = m.activities
    .map((act, idx) => (act.canEdit ? idx : -1))
    .filter(idx => idx !== -1);

  if (!editableIndices.length) {
    return showToast('Semua kegiatan pada kelompok ini terkunci dan tidak dapat diubah.', 'warn');
  }

  const maxKeg = editableIndices.length;

  // Pastikan target terbaru terbaca dari input DOM dan berada di rentang 0..maxKeg
  document.querySelectorAll('#matrix-peserta-tbody .matrix-target-inp').forEach(inp => {
    const pIdx = Number(inp.dataset.pidx);
    const val = Math.max(0, Math.min(maxKeg, Math.round(Number(inp.value || 0))));
    m.targets[pIdx] = val;
    inp.value = val;
  });

  // Reset seluruh centang pada kegiatan yang bisa diedit
  const colLoad = {};
  editableIndices.forEach(aIdx => { colLoad[aIdx] = 0; });
  m.participants.forEach((_, pIdx) => {
    editableIndices.forEach(aIdx => { m.checks[pIdx][aIdx] = false; });
  });

  // 1. Peserta dengan target full langsung mendapat seluruh kegiatan
  const partialList = [];
  m.participants.forEach((_, pIdx) => {
    const t = Math.max(0, Math.min(maxKeg, Number(m.targets[pIdx] || 0)));
    if (t === maxKeg) {
      editableIndices.forEach(aIdx => {
        m.checks[pIdx][aIdx] = true;
        colLoad[aIdx]++;
      });
    } else if (t > 0) {
      partialList.push({ pIdx, target: t });
    }
  });

  // 2. Peserta dengan target sebagian: acak urutan, lalu bagi ke kegiatan dengan beban paling rendah (tie-break acak)
  const shuffledPartials = shuffleArrayFisherYates(partialList)
    .sort((a, b) => b.target - a.target);

  shuffledPartials.forEach(item => {
    const candidates = editableIndices.map(aIdx => ({
      aIdx,
      load: colLoad[aIdx],
      rnd: Math.random()
    }));
    candidates.sort((a, b) => (a.load !== b.load ? a.load - b.load : a.rnd - b.rnd));

    for (let k = 0; k < item.target; k++) {
      const chosenIdx = candidates[k].aIdx;
      m.checks[item.pIdx][chosenIdx] = true;
      colLoad[chosenIdx]++;
    }
  });

  // 3. Sinkronkan tampilan checkbox tanpa menghilangkan nilai Target Keg.
  const tbody = document.getElementById('matrix-peserta-tbody');
  m.participants.forEach((_, pIdx) => {
    editableIndices.forEach(aIdx => {
      const checked = !!m.checks[pIdx][aIdx];
      const cb = tbody.querySelector(`.matrix-cell-cb[data-pidx="${pIdx}"][data-aidx="${aIdx}"]`);
      if (cb) {
        cb.checked = checked;
        cb.closest('td').classList.toggle('is-checked', checked);
      }
    });
  });

  updateMatrixSummaryCounts();
  const loads = editableIndices.map(aIdx => colLoad[aIdx]);
  const minLoad = Math.min(...loads);
  const maxLoad = Math.max(...loads);
  const rangeTxt = minLoad === maxLoad ? `${minLoad} orang` : `${minLoad}–${maxLoad} orang`;
  showToast(
    `Kegiatan berhasil di-generate secara acak dan merata (${rangeTxt} per kegiatan). Anda tetap bisa mengubah centang secara manual.`,
    'success'
  );
}

function moveMatrixParticipant(pIdx, dir) {
  const m = STATE.participantMatrix;
  if (!m) return;
  const nextIdx = pIdx + dir;
  if (nextIdx < 0 || nextIdx >= m.participants.length) return;

  [m.participants[pIdx], m.participants[nextIdx]] = [m.participants[nextIdx], m.participants[pIdx]];
  [m.checks[pIdx], m.checks[nextIdx]] = [m.checks[nextIdx], m.checks[pIdx]];
  [m.targets[pIdx], m.targets[nextIdx]] = [m.targets[nextIdx], m.targets[pIdx]];

  const wrap = document.querySelector('#modal-group-participants .matrix-table-wrap');
  const prevTop = wrap ? wrap.scrollTop : 0;
  const prevLeft = wrap ? wrap.scrollLeft : 0;
  renderParticipantMatrixTable();
  if (wrap) {
    wrap.scrollTop = prevTop;
    wrap.scrollLeft = prevLeft;
  }
}
function renderParticipantMatrixTable() {
  const m = STATE.participantMatrix;
  if (!m) return;
  const thead = document.getElementById('matrix-peserta-thead');
  const tbody = document.getElementById('matrix-peserta-tbody');
  const editableCount = m.activities.filter(act => act.canEdit).length;

  let headHtml = `
    <tr>
      <th class="col-sticky-no">No</th>
      <th class="col-sticky-name">
        Nama Peserta <small class="muted" style="font-weight:500;">(centang = semua keg.)</small>
      </th>
      <th class="col-sticky-target" title="Isi jumlah kegiatan yang diinginkan (0–${editableCount}), lalu klik Generate Kegiatan Acak">
        Target<br>Keg. <small class="muted" style="font-weight:600;">(0–${editableCount})</small>
      </th>
  `;
  m.activities.forEach((act, aIdx) => {
    const tglFull = act.tanggalMulai ? formatTanggalIndo(act.tanggalMulai, false) : 'Tanggal belum diisi';
    const titleTip = `Kegiatan ${act.index}: ${act.judulLaporan} (${tglFull})`;
    headHtml += `
      <th class="matrix-col-head" title="${escapeHtml(titleTip)}">
        <span class="keg-num">Keg. ${act.index}</span>
        <span class="keg-date">${escapeHtml(formatShortDateId(act.tanggalMulai))}</span>
        <span class="keg-cnt" id="matrix-col-cnt-${aIdx}">0 org</span><br>
        <input type="checkbox" class="bulk-checkbox matrix-col-all" data-aidx="${aIdx}" ${act.canEdit ? '' : 'disabled'} title="Centang / hapus centang semua peserta untuk Kegiatan ${act.index}">
      </th>
    `;
  });
  headHtml += '</tr>';
  thead.innerHTML = headHtml;

  if (!m.participants.length) {
    tbody.innerHTML = `<tr><td colspan="${m.activities.length + 3}" class="center muted" style="padding:20px;">Belum ada peserta. Klik Edit Kelompok untuk menambahkan peserta (bisa via Upload Excel).</td></tr>`;
    updateMatrixSummaryCounts();
    return;
  }

  tbody.innerHTML = '';
  m.participants.forEach((p, pIdx) => {
    const tr = document.createElement('tr');
    const infoParts = [p.jabatan, [p.pangkat, p.golongan].filter(Boolean).join(' ')].filter(Boolean);
    const metaLine = infoParts.join(' • ') + (p.satuan ? ` • Rp ${formatRupiah(p.satuan)}` : '');
    const targetVal = Number.isFinite(Number(m.targets && m.targets[pIdx]))
      ? Math.max(0, Math.min(editableCount, Number(m.targets[pIdx])))
      : 0;

    let rowHtml = `
      <td class="col-sticky-no">${pIdx + 1}</td>
      <td class="col-sticky-name">
        <div class="matrix-name-cell">
          <div class="matrix-order-btns">
            <button type="button" class="btn-xs btn-outline matrix-p-up" data-pidx="${pIdx}" ${pIdx === 0 ? 'disabled' : ''} title="Geser peserta ke atas">↑</button>
            <button type="button" class="btn-xs btn-outline matrix-p-dn" data-pidx="${pIdx}" ${pIdx === m.participants.length - 1 ? 'disabled' : ''} title="Geser peserta ke bawah">↓</button>
          </div>
          <div class="matrix-name-meta">
            <strong>${escapeHtml(p.nama)}</strong>
            <small>${escapeHtml(metaLine || '-')}</small>
          </div>
          <div class="matrix-row-ctrl">
            <input type="checkbox" class="bulk-checkbox matrix-row-all" data-pidx="${pIdx}" title="Centang / hapus centang semua kegiatan untuk ${escapeHtml(p.nama)}">
            <span class="matrix-count-pill" id="matrix-row-cnt-${pIdx}">0/${m.activities.length}</span>
          </div>
        </div>
      </td>
      <td class="col-sticky-target">
        <input type="number" class="matrix-target-inp" data-pidx="${pIdx}" min="0" max="${editableCount}" value="${targetVal}" ${editableCount === 0 ? 'disabled' : ''} title="Jumlah kegiatan untuk ${escapeHtml(p.nama)} (maks. ${editableCount})">
      </td>
    `;

    m.activities.forEach((act, aIdx) => {
      const checked = !!(m.checks[pIdx] && m.checks[pIdx][aIdx]);
      const tip = `${p.nama} — Keg. ${act.index}: ${act.judulLaporan}`;
      rowHtml += `
        <td class="matrix-cell-check ${checked ? 'is-checked' : ''}" data-pidx="${pIdx}" data-aidx="${aIdx}" title="${escapeHtml(tip)}">
          <input type="checkbox" class="bulk-checkbox matrix-cell-cb" data-pidx="${pIdx}" data-aidx="${aIdx}" ${checked ? 'checked' : ''} ${act.canEdit ? '' : 'disabled'}>
        </td>
      `;
    });

    tr.innerHTML = rowHtml;
    tbody.appendChild(tr);
  });

   tbody.querySelectorAll('.matrix-p-up').forEach(btn => {
    btn.onclick = () => moveMatrixParticipant(Number(btn.dataset.pidx), -1);
  });
  tbody.querySelectorAll('.matrix-p-dn').forEach(btn => {
    btn.onclick = () => moveMatrixParticipant(Number(btn.dataset.pidx), 1);
  });

  // Event input Target Kegiatan per peserta
  tbody.querySelectorAll('.matrix-target-inp').forEach(inp => {
    const syncTarget = (clampDom = false) => {
      const pIdx = Number(inp.dataset.pidx);
      let v = parseInt(inp.value, 10);
      if (isNaN(v) || v < 0) v = 0;
      if (v > editableCount) v = editableCount;
      m.targets[pIdx] = v;
      if (clampDom) inp.value = v;
    };
    inp.addEventListener('input', () => syncTarget(false));
    inp.addEventListener('change', () => syncTarget(true));
  });

  tbody.querySelectorAll('.matrix-cell-cb').forEach(cb => {
    cb.addEventListener('change', () => {
      const pIdx = Number(cb.dataset.pidx);
      const aIdx = Number(cb.dataset.aidx);
      m.checks[pIdx][aIdx] = cb.checked;
      cb.closest('td').classList.toggle('is-checked', cb.checked);
      updateMatrixSummaryCounts();
    });
  });

  tbody.querySelectorAll('.matrix-cell-check').forEach(td => {
    td.addEventListener('click', (e) => {
      if (e.target.tagName === 'INPUT') return;
      const cb = td.querySelector('.matrix-cell-cb');
      if (cb && !cb.disabled) {
        cb.checked = !cb.checked;
        cb.dispatchEvent(new Event('change'));
      }
    });
  });

  tbody.querySelectorAll('.matrix-row-all').forEach(rowCb => {
    rowCb.addEventListener('change', () => {
      const pIdx = Number(rowCb.dataset.pidx);
      const val = rowCb.checked;
      m.activities.forEach((act, aIdx) => {
        if (!act.canEdit) return;
        m.checks[pIdx][aIdx] = val;
        const cellCb = tbody.querySelector(`.matrix-cell-cb[data-pidx="${pIdx}"][data-aidx="${aIdx}"]`);
        if (cellCb) {
          cellCb.checked = val;
          cellCb.closest('td').classList.toggle('is-checked', val);
        }
      });
      m.targets[pIdx] = val ? editableCount : 0;
      const tInp = tbody.querySelector(`.matrix-target-inp[data-pidx="${pIdx}"]`);
      if (tInp) tInp.value = m.targets[pIdx];
      updateMatrixSummaryCounts();
    });
  });

  thead.querySelectorAll('.matrix-col-all').forEach(colCb => {
    colCb.addEventListener('change', () => {
      const aIdx = Number(colCb.dataset.aidx);
      const val = colCb.checked;
      m.participants.forEach((_, pIdx) => {
        m.checks[pIdx][aIdx] = val;
        const cellCb = tbody.querySelector(`.matrix-cell-cb[data-pidx="${pIdx}"][data-aidx="${aIdx}"]`);
        if (cellCb) {
          cellCb.checked = val;
          cellCb.closest('td').classList.toggle('is-checked', val);
        }
      });
      updateMatrixSummaryCounts();
    });
  });

  updateMatrixSummaryCounts();
}
function updateMatrixSummaryCounts() {
  const m = STATE.participantMatrix;
  if (!m) return;
  const totalActs = m.activities.length;
  const totalParts = m.participants.length;
  let totalChecked = 0;

  m.participants.forEach((_, pIdx) => {
    const rowChecks = m.checks[pIdx] || [];
    const cnt = rowChecks.filter(Boolean).length;
    totalChecked += cnt;

    const pill = document.getElementById(`matrix-row-cnt-${pIdx}`);
    if (pill) {
      pill.textContent = `${cnt}/${totalActs}`;
      pill.classList.toggle('zero', cnt === 0);
    }
    const rowCb = document.querySelector(`#matrix-peserta-tbody .matrix-row-all[data-pidx="${pIdx}"]`);
    if (rowCb) {
      rowCb.checked = totalActs > 0 && cnt === totalActs;
      rowCb.indeterminate = cnt > 0 && cnt < totalActs;
    }
  });

  m.activities.forEach((_, aIdx) => {
    let colCnt = 0;
    m.participants.forEach((__, pIdx) => { if (m.checks[pIdx] && m.checks[pIdx][aIdx]) colCnt++; });
    const colCntEl = document.getElementById(`matrix-col-cnt-${aIdx}`);
    if (colCntEl) colCntEl.textContent = `${colCnt} org`;

    const colCb = document.querySelector(`#matrix-peserta-thead .matrix-col-all[data-aidx="${aIdx}"]`);
    if (colCb) {
      colCb.checked = totalParts > 0 && colCnt === totalParts;
      colCb.indeterminate = colCnt > 0 && colCnt < totalParts;
    }
  });

  const infoEl = document.getElementById('matrix-summary-info');
  if (infoEl) {
    infoEl.textContent = `${totalParts} Peserta × ${totalActs} Kegiatan • Total ${totalChecked} keterlibatan tercentang`;
  }
}

async function saveGroupParticipantsMatrix() {
  const m = STATE.participantMatrix;
  if (!m) return;

  const updates = [];
  m.activities.forEach((act, aIdx) => {
    if (!act.canEdit) return;
    const pesertaList = [];
    m.participants.forEach((p, pIdx) => {
      if (m.checks[pIdx] && m.checks[pIdx][aIdx]) {
        pesertaList.push({
          nama: p.nama,
          jabatan: p.jabatan || '',
          pangkat: p.pangkat || '',
          golongan: p.golongan || '',
          satuan: Number(p.satuan || act.nominalDefault || m.groupNominalDefault || 0)
        });
      }
    });
    updates.push({ reportId: act.id, peserta: pesertaList });
  });

  if (!updates.length) return showToast('Tidak ada kegiatan yang dapat diperbarui.', 'warn');

  setLoading(true, `Menyimpan keterlibatan peserta pada ${updates.length} kegiatan...`);
  try {
    const res = await apiCall('updateGroupParticipantsMatrix', {
      groupId: m.groupId,
      groupTitle: m.judulSk,
      updates,
      groupPesertaOrder: m.participants.map(p => p.nama)
    });
    closeGroupParticipantsModal();
    showToast(res.message || `Daftar peserta berhasil disimpan ke ${updates.length} kegiatan.`, 'success');
    await Promise.all([loadGroupsList(true), loadReportsList(true)]);
  } catch (err) {
    showToast('Gagal menyimpan perubahan peserta: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

async function fetchFullReport(id) {
  const res = await apiCall('getReport', { id });
  return res.report;
}

// ==================== MODAL KUNCI & AKSES EDIT KEGIATAN ====================
function syncLockColleaguesVisibility() {
  const locked = !!document.getElementById('lock-toggle-checkbox')?.checked;
  const sec = document.getElementById('lock-colleagues-section');
  if (sec) sec.classList.toggle('hidden', !locked);
}

window.openReportLockModal = async function (reportId) {
  const rep = (STATE.reportsCache || []).find(r => r.id === reportId);
  if (!rep || !rep.canManageLock) {
    return showToast('Hanya pembuat kegiatan yang dapat mengatur kunci edit.', 'warn');
  }
  STATE.lockModalReport = rep;
  document.getElementById('lock-modal-subtitle').textContent = rep.judulLaporan || rep.id;
  document.getElementById('lock-toggle-checkbox').checked = !!rep.editLocked;
  syncLockColleaguesVisibility();

  const box = document.getElementById('lock-colleagues-list');
  box.innerHTML = '<small class="muted">Memuat daftar rekan satu unit kerja...</small>';
  document.getElementById('modal-report-lock').classList.remove('hidden');

  try {
    const res = await apiCall('getUnitColleagues', {
      unitKerja: rep.unitKerja || '',
      ownerUsername: rep.createdBy || ''
    }, true);
    const colleagues = res.colleagues || [];
    if (!colleagues.length) {
      box.innerHTML = '<small class="muted">Tidak ada pengguna lain pada unit kerja yang sama.</small>';
      return;
    }
    const allowedSet = new Set((rep.editAllowedUsers || []).map(normKey));
    box.innerHTML = colleagues.map(c => `
      <label class="check-pill">
        <input type="checkbox" value="${escapeHtml(c.username)}" ${allowedSet.has(normKey(c.username)) ? 'checked' : ''}>
        <span>${escapeHtml(c.namaLengkap)}</span>
      </label>
    `).join('');
  } catch (err) {
    box.innerHTML = '<small class="muted">Gagal memuat daftar rekan satu unit kerja.</small>';
  }
};

async function openBulkLockModal() {
  const selectedIds = Array.from(STATE.selectedReportIds);
  if (!selectedIds.length) return showToast('Pilih minimal 1 kegiatan terlebih dahulu.', 'warn');

  const lockableReports = selectedIds
    .map(id => (STATE.reportsCache || []).find(r => r.id === id))
    .filter(r => r && r.canManageLock);

  if (!lockableReports.length) {
    return showToast('Hanya pembuat kegiatan yang dapat mengatur kunci edit.', 'warn');
  }

  const skippedCount = selectedIds.length - lockableReports.length;
  STATE.lockModalReport = {
    isBatch: true,
    ids: lockableReports.map(r => r.id)
  };

  document.getElementById('lock-modal-subtitle').textContent =
    `${lockableReports.length} kegiatan terpilih` +
    (skippedCount > 0 ? ` (${skippedCount} kegiatan lain dilewati)` : '');

  // Default tercentang (siap mengunci); jika ingin membuka kunci massal tinggal hapus centangnya
  document.getElementById('lock-toggle-checkbox').checked = true;
  syncLockColleaguesVisibility();

  const box = document.getElementById('lock-colleagues-list');
  box.innerHTML = '<small class="muted">Memuat daftar rekan satu unit kerja...</small>';
  document.getElementById('modal-report-lock').classList.remove('hidden');

  const refUnit = (lockableReports.find(r => r.unitKerja)?.unitKerja)
    || (STATE.user && STATE.user.unitKerja)
    || '';
  const uniqueOwners = Array.from(new Set(lockableReports.map(r => normKey(r.createdBy)).filter(Boolean)));
  const ownerToExclude = uniqueOwners.length === 1
    ? uniqueOwners[0]
    : (STATE.user && STATE.user.role !== 'admin' ? normKey(STATE.user.username) : '');

  try {
    const res = await apiCall('getUnitColleagues', {
      unitKerja: refUnit,
      ownerUsername: ownerToExclude
    }, true);
    const colleagues = res.colleagues || [];
    if (!colleagues.length) {
      box.innerHTML = '<small class="muted">Tidak ada pengguna lain pada unit kerja yang sama.</small>';
      return;
    }

    // Jika semua kegiatan terpilih sebelumnya sudah memberi akses ke rekan yang sama, otomatis tercentang
    const commonAllowed = lockableReports.reduce((acc, r, idx) => {
      const set = new Set((r.editAllowedUsers || []).map(normKey));
      if (idx === 0) return set;
      return new Set(Array.from(acc).filter(u => set.has(u)));
    }, new Set());

    box.innerHTML = colleagues.map(c => `
      <label class="check-pill">
        <input type="checkbox" value="${escapeHtml(c.username)}" ${commonAllowed.has(normKey(c.username)) ? 'checked' : ''}>
        <span>${escapeHtml(c.namaLengkap)}</span>
      </label>
    `).join('');
  } catch (err) {
    box.innerHTML = '<small class="muted">Gagal memuat daftar rekan satu unit kerja.</small>';
  }
}

function closeReportLockModal() {
  document.getElementById('modal-report-lock').classList.add('hidden');
  STATE.lockModalReport = null;
}

async function saveReportLockSettings() {
  const rep = STATE.lockModalReport;
  if (!rep) return;
  const editLocked = !!document.getElementById('lock-toggle-checkbox').checked;
  const editAllowedUsers = editLocked ? getCheckedValues('lock-colleagues-list') : [];

  setLoading(true, rep.isBatch
    ? `Menyimpan pengaturan kunci untuk ${rep.ids.length} kegiatan...`
    : 'Menyimpan pengaturan kunci edit...');
  try {
    if (rep.isBatch) {
      const res = await apiCall('updateReportEditLockBatch', {
        ids: rep.ids,
        editLocked,
        editAllowedUsers
      });
      closeReportLockModal();
      STATE.selectedReportIds.clear();
      showToast(res.message || 'Pengaturan kunci kegiatan terpilih berhasil disimpan.', 'success');
    } else {
      const res = await apiCall('updateReportEditLock', {
        id: rep.id,
        editLocked,
        editAllowedUsers
      });
      closeReportLockModal();
      showToast(res.message || 'Pengaturan kunci edit berhasil disimpan.', 'success');
    }
    await loadReportsList(true);
  } catch (err) {} finally {
    setLoading(false);
  }
}

// ==================== MODAL ATUR AKSES LIHAT (DAPAT DIAKSES / DILIHAT OLEH) ====================
async function openBulkShareModal() {
  const selectedIds = Array.from(STATE.selectedReportIds);
  if (!selectedIds.length) return showToast('Pilih minimal 1 kegiatan terlebih dahulu.', 'warn');

  const manageableReports = selectedIds
    .map(id => (STATE.reportsCache || []).find(r => r.id === id))
    .filter(r => r && r.canManageLock);

  if (!manageableReports.length) {
    return showToast('Hanya pembuat kegiatan yang dapat mengatur akses lihat.', 'warn');
  }

  const skippedCount = selectedIds.length - manageableReports.length;
  STATE.shareModalIds = manageableReports.map(r => r.id);

  document.getElementById('share-modal-subtitle').textContent =
    `${manageableReports.length} kegiatan terpilih` +
    (skippedCount > 0 ? ` (${skippedCount} kegiatan lain dilewati)` : '');

  const searchInp = document.getElementById('search-share-targets');
  if (searchInp) searchInp.value = '';

  const uBox = document.getElementById('bulk-share-units-list');
  const usrBox = document.getElementById('bulk-share-users-list');
  uBox.innerHTML = '<small class="muted">Memuat daftar unit kerja...</small>';
  usrBox.innerHTML = '<small class="muted">Memuat daftar user...</small>';
  document.getElementById('modal-report-share').classList.remove('hidden');

  // Hitung unit & user yang sudah tercentang pada semua kegiatan terpilih
  const commonUnits = manageableReports.reduce((acc, r, idx) => {
    const s = new Set((r.sharedUnits || []).map(normKey));
    if (idx === 0) return s;
    return new Set(Array.from(acc).filter(x => s.has(x)));
  }, new Set());

  const commonUsers = manageableReports.reduce((acc, r, idx) => {
    const s = new Set((r.sharedUsers || []).map(normKey));
    if (idx === 0) return s;
    return new Set(Array.from(acc).filter(x => s.has(x)));
  }, new Set());

  try {
    const res = await apiCall('getShareTargets', {}, true);
    STATE.shareTargetsData = {
      units: res.units || [],
      users: res.users || [],
      selectedUnits: commonUnits,
      selectedUsers: commonUsers
    };
    renderBulkShareTargetPills();
  } catch (err) {
    uBox.innerHTML = '<small class="muted">Gagal memuat daftar unit kerja.</small>';
    usrBox.innerHTML = '<small class="muted">Gagal memuat daftar user.</small>';
  }
}

function renderBulkShareTargetPills() {
  const data = STATE.shareTargetsData;
  if (!data) return;
  const q = (document.getElementById('search-share-targets')?.value || '').toLowerCase();

  const uBox = document.getElementById('bulk-share-units-list');
  const unitItems = [{ key: '__ALL__', label: '🌐 Semua Unit Kerja' }]
    .concat((data.units || []).map(u => ({ key: u.namaUnit, label: u.namaUnit })))
    .filter(it => !q || it.label.toLowerCase().includes(q));

  if (!unitItems.length) {
    uBox.innerHTML = '<small class="muted">Unit kerja tidak ditemukan.</small>';
  } else {
    uBox.innerHTML = unitItems.map(it => {
      const checked = data.selectedUnits.has(normKey(it.key));
      return `
        <label class="check-pill">
          <input type="checkbox" class="share-unit-cb" value="${escapeHtml(it.key)}" ${checked ? 'checked' : ''}>
          <span>${escapeHtml(it.label)}</span>
        </label>
      `;
    }).join('');
    uBox.querySelectorAll('.share-unit-cb').forEach(cb => {
      cb.addEventListener('change', () => {
        const k = normKey(cb.value);
        if (cb.checked) data.selectedUnits.add(k);
        else data.selectedUnits.delete(k);
      });
    });
  }

  const usrBox = document.getElementById('bulk-share-users-list');
  const userItems = (data.users || []).filter(u =>
    !q || (`${u.namaLengkap} ${u.username} ${u.unitKerja}`).toLowerCase().includes(q)
  );

  if (!userItems.length) {
    usrBox.innerHTML = '<small class="muted">User tidak ditemukan.</small>';
  } else {
    usrBox.innerHTML = userItems.map(u => {
      const checked = data.selectedUsers.has(normKey(u.username));
      const label = u.unitKerja ? `${u.namaLengkap} (${u.unitKerja})` : u.namaLengkap;
      return `
        <label class="check-pill">
          <input type="checkbox" class="share-user-cb" value="${escapeHtml(u.username)}" ${checked ? 'checked' : ''}>
          <span>${escapeHtml(label)}</span>
        </label>
      `;
    }).join('');
    usrBox.querySelectorAll('.share-user-cb').forEach(cb => {
      cb.addEventListener('change', () => {
        const k = normKey(cb.value);
        if (cb.checked) data.selectedUsers.add(k);
        else data.selectedUsers.delete(k);
      });
    });
  }
}

function closeBulkShareModal() {
  document.getElementById('modal-report-share').classList.add('hidden');
  STATE.shareModalIds = [];
  STATE.shareTargetsData = null;
}

async function saveBulkShareSettings() {
  const ids = STATE.shareModalIds || [];
  const data = STATE.shareTargetsData;
  if (!ids.length || !data) return;

  // Petakan kembali nilai asli Unit Kerja agar kapitalisasi rapi
  const unitNameByNorm = new Map([['__all__', '__ALL__']]);
  (data.units || []).forEach(u => unitNameByNorm.set(normKey(u.namaUnit), u.namaUnit));

  const sharedUnits = Array.from(data.selectedUnits).map(k => unitNameByNorm.get(k) || k).filter(Boolean);
  const sharedUsers = Array.from(data.selectedUsers).filter(Boolean);

  setLoading(true, `Menyimpan pengaturan akses lihat untuk ${ids.length} kegiatan...`);
  try {
    const res = await apiCall('updateReportShareBatch', { ids, sharedUnits, sharedUsers });
    closeBulkShareModal();
    STATE.selectedReportIds.clear();
    showToast(res.message || 'Pengaturan akses lihat berhasil disimpan.', 'success');
    await loadReportsList(true);
  } catch (err) {} finally {
    setLoading(false);
  }
}

window.editReportById = async function (id, replaceRoute = false) {
  setLoading(true, 'Membuka data laporan...');
  try {
    const rep = await fetchFullReport(id);
    if (rep.canEdit === false) {
      showToast('Kegiatan ini sedang dikunci. Anda tidak memiliki izin untuk mengeditnya.', 'warn');
      return;
    }
    await populateFormForEdit(rep, replaceRoute);
  } catch (e) {} finally {
    setLoading(false);
  }
};

window.deleteReportById = async function (id) {
  if (!confirm('Hapus laporan ini secara permanen?')) return;
  setLoading(true, 'Menghapus laporan...');
  try {
    await apiCall('deleteReport', { id });
    STATE.selectedReportIds.delete(id);
    showToast('Laporan dihapus.', 'success');
    await loadReportsList(true);
  } catch (e) {} finally {
    setLoading(false);
  }
};

// ==================== VALIDASI & STRUKTUR BAB ====================
function validateBeforePrint(report) {
  const validWaktu = (report.waktuTempat || []).filter(w => w.tanggalMulai && w.tempat);
  if (!validWaktu.length) {
    showToast('Gagal mencetak! Waktu dan Tempat Pelaksanaan WAJIB diisi (minimal 1 tanggal & lokasi).', 'error');
    return false;
  }
  return true;
}

function computeTableColumnWidthsMm(headers, rows, colModes, maxTotalMm, doc = null) {
  const numCols = Math.max(headers.length, ...(rows.map(r => r.length)), 1);
  const modes = Array.from({ length: numCols }, (_, i) => (colModes && colModes[i] === 'fit' ? 'fit' : 'standar'));
  const fitIndices = [];
  const stdIndices = [];
  modes.forEach((m, i) => (m === 'fit' ? fitIndices.push(i) : stdIndices.push(i)));

  if (!fitIndices.length) {
    return Array(numCols).fill(maxTotalMm / numCols);
  }

  const widths = Array(numCols).fill(0);
  const measureColFitMm = (ci) => {
    let maxW = 8;
    const hLines = String(headers[ci] || '').split(/\r?\n/);
    const bLines = [];
    rows.forEach(r => {
      String(r[ci] || '').split(/\r?\n/).forEach(ln => bLines.push(ln));
    });

    if (doc) {
      doc.setFontSize(10.5);
      doc.setFont('times', 'bold');
      hLines.forEach(ln => {
        const w = doc.getTextWidth(stripFormatMarkers(ln));
        if (w > maxW) maxW = w;
      });
      doc.setFont('times', 'normal');
      bLines.forEach(ln => {
        const w = doc.getTextWidth(stripFormatMarkers(ln));
        if (w > maxW) maxW = w;
      });
      const padMm = 6.8;
      const capMm = numCols === 1 ? maxTotalMm : maxTotalMm * 0.58;
      return Math.max(9.5, Math.min(capMm, maxW + padMm));
    }

    let maxChars = 2;
    hLines.forEach(ln => { maxChars = Math.max(maxChars, stripFormatMarkers(ln).length * 1.06); });
    bLines.forEach(ln => { maxChars = Math.max(maxChars, stripFormatMarkers(ln).length); });
    const capMm = numCols === 1 ? maxTotalMm : maxTotalMm * 0.58;
    return Math.max(10, Math.min(capMm, maxChars * 2.05 + 6.8));
  };

  let sumFit = 0;
  fitIndices.forEach(ci => {
    const w = measureColFitMm(ci);
    widths[ci] = w;
    sumFit += w;
  });

  if (stdIndices.length > 0) {
    const minStdEach = Math.min(18, maxTotalMm / numCols);
    const maxAllowedFit = Math.max(fitIndices.length * 9, maxTotalMm - stdIndices.length * minStdEach);
    if (sumFit > maxAllowedFit) {
      const ratio = maxAllowedFit / sumFit;
      sumFit = 0;
      fitIndices.forEach(ci => { widths[ci] *= ratio; sumFit += widths[ci]; });
    }
    const remEach = Math.max(10, (maxTotalMm - sumFit) / stdIndices.length);
    stdIndices.forEach(ci => { widths[ci] = remEach; });
  } else if (sumFit > maxTotalMm) {
    const ratio = maxTotalMm / sumFit;
    fitIndices.forEach(ci => { widths[ci] *= ratio; });
  }

  return widths;
}

function getEmbedsForSlot(embeds, slotKey, totalItems = 0) {
  const arr = Array.isArray(embeds) ? embeds : [];
  if (slotKey === 'before') return arr.filter(e => e.placement === 'before');
  if (slotKey === 'after') {
    return arr.filter(e => {
      const p = e.placement || 'after';
      if (p === 'after') return true;
      if (p.startsWith('after_')) {
        const n = Number(p.slice(6)) || 0;
        return n > totalItems || n <= 0;
      }
      return false;
    });
  }
  return arr.filter(e => e.placement === slotKey);
}

function buildDynamicChapters(report) {
  const validWaktu = (report.waktuTempat || []).filter(w => w.tanggalMulai || w.tempat);
  const rawBabs = (Array.isArray(report.unifiedBabs) && report.unifiedBabs.length)
    ? report.unifiedBabs
    : convertLegacyReportToUnifiedBabs(report);

  const normalizeEmbeds = (arr) => (Array.isArray(arr) ? arr : []).filter(e => {
    if (!e) return false;
    if (e.kind === 'image') return !!e.fileId;
    if (e.kind === 'table') return e.tableData && ((e.tableData.rows || []).length > 0 || (e.tableData.headers || []).some(Boolean));
    if (e.kind === 'diagram') return Array.isArray(e.diagramItems) && e.diagramItems.length > 0;
    if (e.kind === 'chart') return e.chartData && Array.isArray(e.chartData.rows) && e.chartData.rows.length > 0;
    return false;
  });

  const normalizeSubForExport = (s) => {
    if (!s) return null;
    if (s.type === 'waktu' || s.id === 'waktu') {
      return validWaktu.length ? { key: 'waktu', title: s.title || report.waktuTitle || 'Waktu dan Tempat Pelaksanaan', type: 'waktu', items: validWaktu, embeds: [] } : null;
    }
    const embeds = normalizeEmbeds(s.embeds);
    if (s.type === 'paragraphs' && (s.text || embeds.length)) {
      return { key: s.id, title: s.title, type: 'paragraphs', text: s.text || '', embeds };
    }
    if (s.type === 'list' && ((Array.isArray(s.items) && s.items.length) || embeds.length)) {
      return { key: s.id, title: s.title, type: 'list', intro: s.intro || '', items: s.items || [], embeds };
    }
    if (s.type === 'blocks' && ((Array.isArray(s.blocks) && s.blocks.length) || embeds.length)) {
      return { key: s.id, title: s.title, type: 'blocks', intro: s.intro || '', blocks: s.blocks || [], embeds };
    }
    if (s.type === 'table') {
      const td = s.tableData || {};
      const headers = Array.isArray(td.headers) ? td.headers : [];
      const colModes = Array.isArray(td.colModes) ? td.colModes : [];
      const colAligns = Array.isArray(td.colAligns) ? td.colAligns.map(normalizeColAlignVal) : [];
      const rows = Array.isArray(td.rows) ? td.rows.filter(r => Array.isArray(r) && r.some(c => String(c || '').trim() !== '')) : [];
      if (headers.some(Boolean) || rows.length || embeds.length) {
        return {
          key: s.id,
          title: s.title,
          type: 'table',
          tableData: (headers.some(Boolean) || rows.length) ? {
            intro: td.intro || '',
            caption: td.caption || '',
            captionPos: td.captionPos === 'bottom' ? 'bottom' : 'top',
            headers,
            colModes,
            colAligns,
            rows
          } : null,
          embeds
        };
      }
    }
    if (s.type === 'diagram') {
      const dItems = Array.isArray(s.diagramItems) ? s.diagramItems : (Array.isArray(s.items) ? s.items : []);
      if (dItems.length || embeds.length) {
        return {
          key: s.id,
          title: s.title,
          type: 'diagram',
          intro: s.intro || '',
          items: dItems,
          layout: s.layout || 'vertical',
          diagramMeta: s.diagramMeta || {},
          embeds
        };
      }
    }
    if (s.type === 'chart') {
      const cd = s.chartData || {};
      const hasRows = Array.isArray(cd.rows) && cd.rows.length > 0;
      if (hasRows || embeds.length) {
        return {
          key: s.id,
          title: s.title,
          type: 'chart',
          intro: cd.intro || s.intro || '',
          chartData: hasRows ? cd : null,
          embeds
        };
      }
    }
    return null;
  };

  const chapters = [];
  rawBabs.forEach(b => {
    const subs = (b.subs || []).map(normalizeSubForExport).filter(Boolean);
    if (subs.length) chapters.push({ title: String(b.title || 'BAB').trim(), subs });
  });

  (Array.isArray(report.extraBabs) ? report.extraBabs : []).forEach(eb => {
    const subs = (Array.isArray(eb.subs) ? eb.subs : []).map(normalizeSubForExport).filter(Boolean);
    if (subs.length) chapters.push({ title: String(eb.title || 'BAGIAN TAMBAHAN').trim(), subs });
  });

  chapters.forEach((ch, ci) => {
    ch.babLabel = 'BAB ' + toRomanUpper(ci + 1);
    ch.subs.forEach((s, si) => {
      s.letter = si < 26 ? String.fromCharCode(65 + si) : String(si + 1);
    });
  });
  return chapters;
}

async function prepareChaptersWithDiagrams(report) {
  const chapters = buildDynamicChapters(report);
  for (const ch of chapters) {
    for (const sub of ch.subs) {
      if (sub.type === 'diagram' && (sub.items || []).length) {
        const svgObj = buildFlowchartSVG(sub.items, sub.layout || 'vertical', sub.diagramMeta || {});
        sub.png = svgObj ? await svgToPngDataUrl(svgObj) : null;
      } else if (sub.type === 'chart' && sub.chartData) {
        const svgObj = buildChartSVG(sub.chartData);
        sub.png = svgObj ? await svgToPngDataUrl(svgObj) : null;
      }
      for (const emb of (sub.embeds || [])) {
        if (emb.kind === 'diagram' && (emb.diagramItems || []).length) {
          const svgObj = buildFlowchartSVG(emb.diagramItems, emb.layout || 'vertical', emb.diagramMeta || {});
          emb.png = svgObj ? await svgToPngDataUrl(svgObj) : null;
        } else if (emb.kind === 'chart' && emb.chartData) {
          const svgObj = buildChartSVG(emb.chartData);
          emb.png = svgObj ? await svgToPngDataUrl(svgObj) : null;
        }
      }
    }
  }
  return chapters;
}
function getImageDimensions(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve({ w: 800, h: 600 });
    img.src = dataUrl;
  });
}

function dataUrlToUint8Array(dataUrl) {
  const b64 = dataUrl.split(',')[1];
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
}

// ==================== EKSPOR LAPORAN: PDF, WORD (.DOCX), EXCEL ====================
window.exportReportById = async function (id, format) {
  setLoading(true, 'Menyiapkan data laporan & media...');
  try {
    const report = await fetchFullReport(id);
    if (!validateBeforePrint(report)) return;

    const skList = (report.skFiles || []).map(f => ({ ...f, dataUrl: '' }));
    const lampList = (report.lampiranFiles || []).map(f => ({ ...f, dataUrl: '' }));
    const secImgRefs = collectSectionImageRefs(report);
    await ensureMediaDataUrls([...skList, ...lampList, ...secImgRefs]);

    const chapters = await prepareChaptersWithDiagrams(report);

    if (format === 'pdf') await generateReportPDF(report, skList, lampList, chapters);
    else if (format === 'word') await generateReportDOCX(report, skList, lampList, chapters);
    else if (format === 'excel') await generateReportExcel(report, chapters);
    await logClientActivity('CETAK_LAPORAN', 'LAPORAN', id, stripFormatMarkers(report.judulLaporan) || id, `Ekspor laporan ke ${format.toUpperCase()}`, { printFormat: format });
    loadReportsList(true);
    showToast(`Laporan berhasil diekspor ke ${format.toUpperCase()}.`, 'success');
  } catch (err) {
    showToast('Gagal mengekspor laporan: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
};

// -------------------- 1. GENERATOR PDF A4 --------------------
async function appendReportToPdfDoc(doc, report, skList, lampList, prebuiltChapters = null, isFirstInDoc = true) {
  if (!isFirstInDoc) doc.addPage();
  const docStartPage = doc.internal.getNumberOfPages();
  const pageW = 210, pageH = 297, mL = 25.4, mR = 25.4, mT = 25.4, mB = 25.4;
  const contentW = pageW - mL - mR;
  const maxY = pageH - mB - 8;
  const LINE_H = 6.8;
  const FIRST_INDENT = 10.0;

  const chapters = Array.isArray(prebuiltChapters) ? prebuiltChapters : await prepareChaptersWithDiagrams(report);
  const tocEntries = [];
  const pageFooters = {};

  // COVER (Tanpa nomor halaman)
  doc.setFont('times', 'bold');
  doc.setFontSize(18);
  doc.text('LAPORAN KEGIATAN', pageW / 2, 48, { align: 'center' });
  doc.setFontSize(15);
  const coverTitleLines = wrapRichParagraphLines(doc, `“${report.judulLaporan || 'NAMA KEGIATAN'}”`, contentW - 10, contentW - 10, true, false, 'times');
  let cyCover = 62;
  coverTitleLines.forEach(lw => {
    drawRichLine(doc, lw, mL + 5, cyCover, contentW - 10, false, 'center', 'times');
    cyCover += 7.2;
  });

  if (STATE.coverLogoDataUrl) {
    const dim = await getImageDimensions(STATE.coverLogoDataUrl);
    const ratio = Math.min(78 / dim.w, 78 / dim.h);
    const lw = dim.w * ratio, lh = dim.h * ratio;
    const fmt = STATE.coverLogoDataUrl.includes('image/png') ? 'PNG' : 'JPEG';
    doc.addImage(STATE.coverLogoDataUrl, fmt, (pageW - lw) / 2, 102, lw, lh);
  }

  doc.setFont('times', 'bold');
  doc.setFontSize(14);
  doc.text('KEMENTERIAN PENDIDIKAN TINGGI,', pageW / 2, 232, { align: 'center' });
  doc.text('SAINS, DAN TEKNOLOGI', pageW / 2, 240, { align: 'center' });
  doc.text('UNIVERSITAS NEGERI MANADO', pageW / 2, 248, { align: 'center' });
  const tahun = (report.waktuTempat[0] && report.waktuTempat[0].tanggalMulai)
    ? normalizeIsoDate(report.waktuTempat[0].tanggalMulai).slice(0, 4)
    : new Date().getFullYear();
  doc.text(String(tahun), pageW / 2, 256, { align: 'center' });

  let romanCounter = 1;

  const validSk = skList.filter(s => s.dataUrl);
  if (validSk.length) {
    tocEntries.push({ label: 'SURAT KEPUTUSAN', pageLabel: toRoman(romanCounter), bold: true, indent: 0 });
    for (let i = 0; i < validSk.length; i++) {
      doc.addPage();
      pageFooters[doc.internal.getNumberOfPages()] = toRoman(romanCounter++);
      let imgTop = 14;
      if (i === 0) {
        doc.setFont('times', 'bold');
        doc.setFontSize(12);
        doc.text('SURAT KEPUTUSAN', pageW / 2, 16, { align: 'center' });
        imgTop = 21;
      }
      const availW = pageW - 24, availH = pageH - imgTop - 22;
      const dim = await getImageDimensions(validSk[i].dataUrl);
      const scale = Math.min(availW / dim.w, availH / dim.h);
      const iw = dim.w * scale, ih = dim.h * scale;
      const fmt = validSk[i].dataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      doc.addImage(validSk[i].dataUrl, fmt, (pageW - iw) / 2, imgTop + (availH - ih) / 2, iw, ih);
    }
  }

  doc.addPage();
  const tocPageNum = doc.internal.getNumberOfPages();
  const tocRoman = toRoman(romanCounter++);
  pageFooters[tocPageNum] = tocRoman;
  tocEntries.push({ label: 'DAFTAR ISI', pageLabel: tocRoman, bold: true, indent: 0 });

  let arabicCounter = 0, curY = mT;
  const newArabicPage = () => {
    doc.addPage();
    arabicCounter++;
    pageFooters[doc.internal.getNumberOfPages()] = String(arabicCounter);
    curY = mT;
  };
  const ensureSpace = (needed) => { if (curY + needed > maxY) newArabicPage(); };

  const writeJustifiedParagraphs = (text, indentLeft = 0, useFirstLineIndent = true, baseBold = false, baseItalic = false) => {
    const paras = String(text || '').split(/\n+/).map(p => p.trim()).filter(Boolean);
    doc.setFontSize(12);
    const fIndent = useFirstLineIndent ? FIRST_INDENT : 0;
    paras.forEach(p => {
      const firstW = contentW - indentLeft - fIndent;
      const otherW = contentW - indentLeft;
      const lines = wrapRichParagraphLines(doc, p, firstW, otherW, baseBold, baseItalic, 'times');
      lines.forEach((ln, li) => {
        ensureSpace(LINE_H);
        const isFirst = li === 0, isLast = li === lines.length - 1;
        const xPos = mL + indentLeft + (isFirst ? fIndent : 0);
        const wAvail = isFirst ? firstW : otherW;
        drawRichLine(doc, ln, xPos, curY, wAvail, !isLast, 'left', 'times');
        curY += LINE_H;
      });
      curY += 2.2;
    });
  };

  const writeJustifiedListItem = (marker, text, markerX, textX) => {
    doc.setFontSize(12);
    const wAvail = (pageW - mR) - textX;
    const lines = wrapRichParagraphLines(doc, text, wAvail, wAvail, false, false, 'times');
    ensureSpace(Math.min(lines.length, 2) * LINE_H);
    doc.setFont('times', 'normal');
    doc.text(marker, markerX, curY);
    lines.forEach((ln, li) => {
      ensureSpace(LINE_H);
      const isLast = li === lines.length - 1;
      drawRichLine(doc, ln, textX, curY, wAvail, !isLast, 'left', 'times');
      curY += LINE_H;
    });
    curY += 1.2;
  };

  const drawCenteredCaptionPdf = (captionText) => {
    if (!captionText) return;
    doc.setFontSize(11);
    const capLines = wrapRichParagraphLines(doc, captionText, contentW, contentW, true, false, 'times');
    capLines.forEach(ln => {
      ensureSpace(6.0);
      drawRichLine(doc, ln, mL, curY, contentW, false, 'center', 'times');
      curY += 5.8;
    });
    curY += 1.5;
  };

  const renderVisualWithCaptionToPdf = (imgObj, caption, captionPos = 'bottom', widthRatio = 0.88, maxBoxH = null) => {
    if (!imgObj || !imgObj.dataUrl) return;
    const capText = String(caption || '').trim();
    const pos = captionPos === 'top' ? 'top' : 'bottom';
    const capNeed = capText ? 10 : 0;
    if (maxY - curY < 58 + capNeed) newArabicPage();

    if (capText && pos === 'top') drawCenteredCaptionPdf(capText);

    const availH = Math.max(45, maxY - curY - (capText && pos === 'bottom' ? 12 : 4));
    const maxH = maxBoxH ? Math.min(availH, maxBoxH) : availH;
    const naturalScale = (contentW * widthRatio) / imgObj.width;
    let iw = imgObj.width * naturalScale, ih = imgObj.height * naturalScale;
    if (ih > maxH) {
      const fit = maxH / imgObj.height;
      ih = maxH;
      iw = imgObj.width * fit;
    }
    const fmt = imgObj.fmt || (imgObj.dataUrl.includes('image/png') ? 'PNG' : 'JPEG');
    doc.addImage(imgObj.dataUrl, fmt, mL + (contentW - iw) / 2, curY, iw, ih);
    curY += ih + 5;

    if (capText && pos === 'bottom') drawCenteredCaptionPdf(capText);
    curY += 2;
  };

const renderCustomTableToPdf = (tbl, overrideCaption = null, overrideCapPos = null) => {
    if (!tbl) return;
    if (tbl.intro) writeJustifiedParagraphs(tbl.intro, 0, true);
    const capText = String(overrideCaption !== null ? overrideCaption : (tbl.caption || '')).trim();
    const capPos = (overrideCapPos || tbl.captionPos) === 'bottom' ? 'bottom' : 'top';
    if (capText && capPos === 'top') {
      ensureSpace(14);
      drawCenteredCaptionPdf(capText);
    }

    const rawHeaders = tbl.headers || [];
    const rawRows = tbl.rows || [];
    const numCols = Math.max(rawHeaders.length, ...(rawRows.map(r => r.length)), 1);
    const normHeaders = Array.from({ length: numCols }, (_, i) => String(rawHeaders[i] || ''));
    const normRows = rawRows.map(r => Array.from({ length: numCols }, (_, i) => String(r[i] || '')));
    const normAligns = Array.from({ length: numCols }, (_, i) => normalizeColAlignVal(tbl.colAligns && tbl.colAligns[i]));

    const widthsMm = computeTableColumnWidthsMm(normHeaders, normRows, tbl.colModes || [], contentW, doc);
    const colStyles = {};
    widthsMm.forEach((w, idx) => {
      const a = normAligns[idx];
      colStyles[idx] = { cellWidth: w, halign: a === 'justify' ? 'left' : a };
    });
    const tableTotalW = widthsMm.reduce((a, b) => a + b, 0);

    // Header selalu rata tengah vertikal & horizontal (tidak tertimpa columnStyles)
    const headRowDef = normHeaders.map(h => ({
      content: stripFormatMarkers(h),
      styles: { halign: 'center', valign: 'middle' }
    }));
    const bodyPlain = normRows.map(r => r.map(c => stripFormatMarkers(c)));

    const pageBefore = doc.internal.getNumberOfPages();
    doc.autoTable({
      startY: curY,
      showHead: 'everyPage',
      head: [headRowDef],
      body: bodyPlain,
      theme: 'grid',
      tableWidth: tableTotalW,
      styles: {
        font: 'times',
        fontSize: 10.5,
        cellPadding: 2.5,
        textColor: 15,
        lineColor: 60,
        lineWidth: 0.25,
        valign: 'top',
        halign: 'left',
        overflow: 'linebreak'
      },
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: 15,
        fontStyle: 'bold',
        halign: 'center',
        valign: 'middle'
      },
      bodyStyles: {
        valign: 'top'
      },
      columnStyles: colStyles,
      margin: { top: mT, left: mL, right: mR, bottom: mB + 6 },
      willDrawCell: (data) => {
        const isHead = data.section === 'head';
        const colIdx = data.column.index;
        const rawText = isHead
          ? normHeaders[colIdx]
          : (normRows[data.row.index] ? normRows[data.row.index][colIdx] : '');
        const cellAlign = isHead ? 'center' : (normAligns[colIdx] || 'left');
        if (hasInlineFormatting(rawText) || (!isHead && cellAlign === 'justify')) {
          data.cell._rawRich = rawText;
          data.cell._cellAlign = cellAlign;
          data.cell.text = [];
        }
      },
      didDrawCell: (data) => {
        const rawText = data.cell._rawRich;
        if (rawText === undefined) return;
        const isHead = data.section === 'head';
        const cellAlign = data.cell._cellAlign || (isHead ? 'center' : 'left');
        const padL = data.cell.padding('left');
        const padR = data.cell.padding('right');
        const padT = data.cell.padding('top');
        const padB = data.cell.padding('bottom');
        const cellW = Math.max(4, data.cell.width - padL - padR);
        const lH = 4.6;
        doc.setFontSize(10.5);
        doc.setTextColor(15);

        const paraLinesList = [];
        String(rawText).split(/\r?\n/).forEach(para => {
          const wLines = wrapRichParagraphLines(doc, para, cellW, cellW, isHead, false, 'times');
          if (wLines.length) {
            wLines.forEach((wl, li) => paraLinesList.push({ words: wl, isLast: li === wLines.length - 1 }));
          } else {
            paraLinesList.push({ words: [], isLast: true });
          }
        });

        const totalH = paraLinesList.length * lH;
        let ty = isHead
          ? (data.cell.y + padT + Math.max(0, (data.cell.height - padT - padB - totalH) / 2) + 3.4)
          : (data.cell.y + padT + 3.4);

        paraLinesList.forEach(item => {
          if (item.words.length) {
            const doJustify = !isHead && cellAlign === 'justify' && !item.isLast;
            const alignMode = cellAlign === 'justify' ? 'left' : cellAlign;
            drawRichLine(doc, item.words, data.cell.x + padL, ty, cellW, doJustify, alignMode, 'times');
          }
          ty += lH;
        });
      }
    });

    const pageAfter = doc.internal.getNumberOfPages();
    for (let p = pageBefore + 1; p <= pageAfter; p++) {
      arabicCounter++;
      pageFooters[p] = String(arabicCounter);
    }
    curY = doc.lastAutoTable.finalY + 5;
    if (capText && capPos === 'bottom') drawCenteredCaptionPdf(capText);
    curY += 2;
  };

  const renderEmbedsAtPdf = async (embeds, slotKey, totalItems = 0) => {
    const matched = getEmbedsForSlot(embeds, slotKey, totalItems);
    for (const emb of matched) {
      if (emb.kind === 'table' && emb.tableData) {
        renderCustomTableToPdf(emb.tableData, emb.caption, emb.captionPos || 'top');
      } else if (emb.kind === 'diagram' && emb.png) {
        renderVisualWithCaptionToPdf(emb.png, emb.caption, emb.captionPos || 'bottom', 0.90);
      } else if (emb.kind === 'chart' && emb.png) {
        renderVisualWithCaptionToPdf(emb.png, emb.caption, emb.captionPos || 'bottom', 0.92, 118);
      } else if (emb.kind === 'image' && emb.dataUrl) {
        const dim = await getImageDimensions(emb.dataUrl);
        renderVisualWithCaptionToPdf({ dataUrl: emb.dataUrl, width: dim.w, height: dim.h }, emb.caption, emb.captionPos || 'bottom', 0.84, 105);
      }
    }
  };

  for (const ch of chapters) {
    newArabicPage();
    const cleanBabTitle = stripFormatMarkers(ch.title).toUpperCase();
    tocEntries.push({ label: `${ch.babLabel} ${cleanBabTitle}`, pageLabel: String(arabicCounter), bold: true, indent: 0 });
    doc.setFont('times', 'bold');
    doc.setFontSize(13);
    doc.text(ch.babLabel, pageW / 2, curY, { align: 'center' });
    curY += 6.8;
    const babTitleLines = wrapRichParagraphLines(doc, ch.title.toUpperCase(), contentW, contentW, true, false, 'times');
    babTitleLines.forEach(ln => {
      drawRichLine(doc, ln, mL, curY, contentW, false, 'center', 'times');
      curY += 6.8;
    });
    curY += 3.5;

    for (const sub of ch.subs) {
      if ((sub.type === 'diagram' || sub.type === 'chart') && sub.png) {
        if (maxY - curY < 62) newArabicPage();
      } else {
        ensureSpace(18);
      }
      tocEntries.push({ label: `${sub.letter}. ${stripFormatMarkers(sub.title)}`, pageLabel: String(arabicCounter), bold: false, indent: 6 });
      doc.setFontSize(12);
      const subHeadLines = wrapRichParagraphLines(doc, `${sub.letter}. ${sub.title}`, contentW, contentW, true, false, 'times');
      subHeadLines.forEach(ln => {
        ensureSpace(LINE_H);
        drawRichLine(doc, ln, mL, curY, contentW, false, 'left', 'times');
        curY += 6.8;
      });
      curY += 0.8;

      if (sub.type === 'paragraphs') {
        const paras = String(sub.text || '').split(/\n+/).map(p => p.trim()).filter(Boolean);
        await renderEmbedsAtPdf(sub.embeds, 'before', paras.length);
        for (let pi = 0; pi < paras.length; pi++) {
          writeJustifiedParagraphs(paras[pi], 0, true);
          await renderEmbedsAtPdf(sub.embeds, `after_${pi + 1}`, paras.length);
        }
        await renderEmbedsAtPdf(sub.embeds, 'after', paras.length);
      } else if (sub.type === 'list') {
        const items = sub.items || [];
        if (sub.intro) writeJustifiedParagraphs(sub.intro, 0, true);
        await renderEmbedsAtPdf(sub.embeds, 'before', items.length);
        for (let idx = 0; idx < items.length; idx++) {
          writeJustifiedListItem(`${idx + 1}.`, items[idx], mL + 3, mL + 10);
          await renderEmbedsAtPdf(sub.embeds, `after_${idx + 1}`, items.length);
        }
        await renderEmbedsAtPdf(sub.embeds, 'after', items.length);
        curY += 2;
      } else if (sub.type === 'waktu') {
        doc.setFontSize(12);
        sub.items.forEach((w, idx) => {
          ensureSpace(22);
          if (w.subKegiatan) {
            const subWLines = wrapRichParagraphLines(doc, `${idx + 1}. ${w.subKegiatan}`, contentW - 4, contentW - 4, true, false, 'times');
            subWLines.forEach(ln => { drawRichLine(doc, ln, mL + 2, curY, contentW - 4, false, 'left', 'times'); curY += LINE_H; });
          }
          doc.setFont('times', 'normal');
          const tglText = (w.tanggalSelesai && w.tanggalSelesai !== w.tanggalMulai)
            ? `${formatTanggalIndo(w.tanggalMulai)} s.d. ${formatTanggalIndo(w.tanggalSelesai)}`
            : formatTanggalIndo(w.tanggalMulai);
          doc.text('Hari/Tanggal', mL + 7, curY);
          doc.text(`: ${tglText}`, mL + 38, curY);
          curY += LINE_H;
          doc.text('Lokasi', mL + 7, curY);
          wrapRichParagraphLines(doc, `: ${w.tempat}`, contentW - 38, contentW - 38, false, false, 'times').forEach(ln => {
            drawRichLine(doc, ln, mL + 38, curY, contentW - 38, false, 'left', 'times');
            curY += LINE_H;
          });
          curY += 2.5;
        });
      } else if (sub.type === 'table') {
        await renderEmbedsAtPdf(sub.embeds, 'before', 0);
        if (sub.tableData) renderCustomTableToPdf(sub.tableData);
        await renderEmbedsAtPdf(sub.embeds, 'after', 0);
      } else if (sub.type === 'diagram') {
        await renderEmbedsAtPdf(sub.embeds, 'before', 0);
        if (sub.intro) writeJustifiedParagraphs(sub.intro, 0, true);
        if (sub.png) {
          renderVisualWithCaptionToPdf(
            sub.png,
            sub.diagramMeta && sub.diagramMeta.caption,
            (sub.diagramMeta && sub.diagramMeta.captionPos) || 'bottom',
            0.90
          );
        }
        await renderEmbedsAtPdf(sub.embeds, 'after', 0);
         } else if (sub.type === 'chart') {
        await renderEmbedsAtPdf(sub.embeds, 'before', 0);
        if (sub.intro) writeJustifiedParagraphs(sub.intro, 0, true);
        if (sub.png) {
          renderVisualWithCaptionToPdf(
            sub.png,
            sub.chartData && sub.chartData.caption,
            (sub.chartData && sub.chartData.captionPos) || 'bottom',
            0.92,
            118
          );
        }
        await renderEmbedsAtPdf(sub.embeds, 'after', 0);
      } else if (sub.type === 'blocks') {
        const blocks = sub.blocks || [];
        if (sub.intro) writeJustifiedParagraphs(sub.intro, 0, true);
        await renderEmbedsAtPdf(sub.embeds, 'before', blocks.length);
        for (let bi = 0; bi < blocks.length; bi++) {
          const blk = blocks[bi];
          ensureSpace(14);
          if (blk.judul) {
            doc.setFontSize(12);
            const jLines = wrapRichParagraphLines(doc, `${bi + 1}. ${blk.judul}`, contentW - 4, contentW - 4, true, false, 'times');
            jLines.forEach((ln, li) => {
              ensureSpace(LINE_H);
              drawRichLine(doc, ln, mL + 2, curY, contentW - 4, li !== jLines.length - 1, 'left', 'times');
              curY += LINE_H;
            });
          }
          (blk.subItems || []).forEach(st => writeJustifiedListItem('•', st, mL + 8, mL + 13));
          curY += 2;
          await renderEmbedsAtPdf(sub.embeds, `after_${bi + 1}`, blocks.length);
        }
        await renderEmbedsAtPdf(sub.embeds, 'after', blocks.length);
      }
      curY += 2.5;
    }
  }

  const validLamp = lampList.filter(l => l.dataUrl);
  if (validLamp.length) {
    newArabicPage();
    tocEntries.push({ label: 'LAMPIRAN', pageLabel: String(arabicCounter), bold: true, indent: 0 });
    doc.setFont('times', 'bold');
    doc.setFontSize(13);
    doc.text('LAMPIRAN', pageW / 2, curY, { align: 'center' });
    curY += 10;
    const slotH = 102;
    for (let i = 0; i < validLamp.length; i++) {
      if (i > 0 && curY + slotH + 12 > maxY) newArabicPage();
      const item = validLamp[i];
      const dim = await getImageDimensions(item.dataUrl);
      const scale = Math.min((contentW - 8) / dim.w, (slotH - 12) / dim.h);
      const iw = dim.w * scale, ih = dim.h * scale;
      const fmt = item.dataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      const xPos = mL + (contentW - iw) / 2;
      doc.setDrawColor(200);
      doc.rect(xPos - 1, curY - 1, iw + 2, ih + 2);
      doc.addImage(item.dataUrl, fmt, xPos, curY, iw, ih);
      curY += ih + 5;
      if (item.caption) {
        doc.setFont('times', 'italic');
        doc.setFontSize(10.5);
        doc.text(`Gambar ${i + 1}. ${stripFormatMarkers(item.caption)}`, pageW / 2, curY, { align: 'center', maxWidth: contentW });
        curY += 7;
      } else curY += 6;
    }
  }

  doc.setPage(tocPageNum);
  doc.setFont('times', 'bold');
  doc.setFontSize(14);
  doc.text('DAFTAR ISI', pageW / 2, mT, { align: 'center' });
  let ty = mT + 14;
  doc.setFontSize(11.5);
  tocEntries.forEach(ent => {
    if (ty > maxY) return;
    doc.setFont('times', ent.bold ? 'bold' : 'normal');
    const xStart = mL + ent.indent;
    doc.text(ent.label, xStart, ty);
    doc.text(ent.pageLabel, pageW - mR, ty, { align: 'right' });
    const dotStart = xStart + doc.getTextWidth(ent.label) + 2;
    const dotEnd = pageW - mR - doc.getTextWidth(ent.pageLabel) - 2;
    if (dotEnd > dotStart + 4) {
      doc.setFont('times', 'normal');
      let dots = '';
      while (doc.getTextWidth(dots + '.') < (dotEnd - dotStart)) dots += '.';
      doc.text(dots, dotStart, ty);
    }
    ty += ent.bold ? 7.5 : 6.8;
  });

  const endPage = doc.internal.getNumberOfPages();
  for (let p = docStartPage + 1; p <= endPage; p++) {
    if (!pageFooters[p]) continue;
    doc.setPage(p);
    doc.setFont('times', 'normal');
    doc.setFontSize(10.5);
    doc.text(pageFooters[p], pageW / 2, pageH - 12, { align: 'center' });
  }
}

async function generateReportPDF(report, skList, lampList, chapters = null) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  await appendReportToPdfDoc(doc, report, skList, lampList, chapters, true);
  const safeTitle = (stripFormatMarkers(report.judulLaporan) || 'Laporan_Kegiatan').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60);
  doc.save(`Laporan_${safeTitle}.pdf`);
}

// -------------------- 2. GENERATOR WORD (.DOCX ASLI A4) --------------------
async function generateReportDOCX(report, skList, lampList, prebuiltChapters = null) {
  const {
    Document, Packer, Paragraph, TextRun, ImageRun, AlignmentType,
    PageBreak, Footer, PageNumber, NumberFormat, SectionType, TabStopType,
    Table, TableRow, TableCell, WidthType, BorderStyle, VerticalAlign, ShadingType
  } = window.docx;

  const A4_PROPS = {
    page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } }
  };
  const makeFooter = () => ({
    default: new Footer({
      children: [new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ children: [PageNumber.CURRENT], font: 'Times New Roman', size: 22 })]
      })]
    })
  });

  const chapters = Array.isArray(prebuiltChapters) ? prebuiltChapters : await prepareChaptersWithDiagrams(report);
  const validSk = skList.filter(s => s.dataUrl);
  const validLamp = lampList.filter(l => l.dataUrl);
  const sections = [];

  const coverChildren = [
    new Paragraph({ spacing: { before: 1000, after: 200 }, alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'LAPORAN KEGIATAN', bold: true, size: 36, font: 'Times New Roman' })] }),
    new Paragraph({ spacing: { after: 900 }, alignment: AlignmentType.CENTER, children: buildDocxTextRuns(`“${report.judulLaporan || 'NAMA KEGIATAN'}”`, { bold: true, size: 30 }) })
  ];
  if (STATE.coverLogoDataUrl) {
    const dim = await getImageDimensions(STATE.coverLogoDataUrl);
    const ratio = Math.min(260 / dim.w, 260 / dim.h);
    coverChildren.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 200, after: 1200 },
      children: [new ImageRun({ data: dataUrlToUint8Array(STATE.coverLogoDataUrl), transformation: { width: Math.round(dim.w * ratio), height: Math.round(dim.h * ratio) } })]
    }));
  }
  const tahun = (report.waktuTempat[0] && report.waktuTempat[0].tanggalMulai)
    ? normalizeIsoDate(report.waktuTempat[0].tanggalMulai).slice(0, 4)
    : new Date().getFullYear();
  ['KEMENTERIAN PENDIDIKAN TINGGI,', 'SAINS, DAN TEKNOLOGI', 'UNIVERSITAS NEGERI MANADO', String(tahun)].forEach(txt => {
    coverChildren.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 80 }, children: [new TextRun({ text: txt, bold: true, size: 28, font: 'Times New Roman' })] }));
  });
  sections.push({ properties: A4_PROPS, children: coverChildren });

  const frontChildren = [];
  let romanEst = 1;
  const tocItems = [];
  if (validSk.length) {
    tocItems.push({ label: 'SURAT KEPUTUSAN', pg: toRoman(romanEst), bold: true, indent: 0 });
    for (let i = 0; i < validSk.length; i++) {
      if (i > 0) frontChildren.push(new Paragraph({ children: [new PageBreak()] }));
      if (i === 0) frontChildren.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: 'SURAT KEPUTUSAN', bold: true, size: 24, font: 'Times New Roman' })] }));
      const dim = await getImageDimensions(validSk[i].dataUrl);
      const s = Math.min(580 / dim.w, (i === 0 ? 780 : 820) / dim.h);
      frontChildren.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ data: dataUrlToUint8Array(validSk[i].dataUrl), transformation: { width: Math.round(dim.w * s), height: Math.round(dim.h * s) } })] }));
      romanEst++;
    }
    frontChildren.push(new Paragraph({ children: [new PageBreak()] }));
  }

  tocItems.push({ label: 'DAFTAR ISI', pg: toRoman(romanEst), bold: true, indent: 0 });
  chapters.forEach((ch, ci) => {
    tocItems.push({ label: `${ch.babLabel} ${stripFormatMarkers(ch.title).toUpperCase()}`, pg: String(ci + 1), bold: true, indent: 0 });
    ch.subs.forEach(s => tocItems.push({ label: `${s.letter}. ${stripFormatMarkers(s.title)}`, pg: String(ci + 1), bold: false, indent: 360 }));
  });
  if (validLamp.length) tocItems.push({ label: 'LAMPIRAN', pg: String(chapters.length + 1), bold: true, indent: 0 });

  frontChildren.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 300 }, children: [new TextRun({ text: 'DAFTAR ISI', bold: true, size: 28, font: 'Times New Roman' })] }));
  tocItems.forEach(t => {
    frontChildren.push(new Paragraph({
      indent: { left: t.indent },
      spacing: { after: 80, line: 360 },
      tabStops: [{ type: TabStopType.RIGHT, position: 9026, leader: 'dot' }],
      children: [
        new TextRun({ text: t.label, bold: t.bold, size: 24, font: 'Times New Roman' }),
        new TextRun({ text: '\t' + t.pg, bold: t.bold, size: 24, font: 'Times New Roman' })
      ]
    }));
  });

  sections.push({
    properties: { type: SectionType.NEXT_PAGE, page: { ...A4_PROPS.page, pageNumbers: { start: 1, formatType: NumberFormat.LOWER_ROMAN } } },
    footers: makeFooter(),
    children: frontChildren
  });

  const bodyChildren = [];
  const pText = (txt, opts = {}) => new Paragraph({
    alignment: opts.align || AlignmentType.JUSTIFIED,
    indent: opts.indent,
    keepNext: !!opts.keepNext,
    spacing: { after: opts.after !== undefined ? opts.after : 100, line: opts.line || 360 },
    children: buildDocxTextRuns(txt, opts)
  });

  const thinBorder = { style: BorderStyle.SINGLE, size: 4, color: '333333' };
  const cellBorders = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

  const pushDocxTable = (tbl, overrideCaption = null, overrideCapPos = null) => {
    if (!tbl) return;
    if (tbl.intro) {
      String(tbl.intro).split(/\n+/).map(x => x.trim()).filter(Boolean).forEach(para => bodyChildren.push(pText(para, { indent: { firstLine: 567 } })));
    }
    const capText = String(overrideCaption !== null ? overrideCaption : (tbl.caption || '')).trim();
    const capPos = (overrideCapPos || tbl.captionPos) === 'bottom' ? 'bottom' : 'top';
    if (capText && capPos === 'top') {
      bodyChildren.push(pText(capText, { align: AlignmentType.CENTER, bold: true, size: 22, after: 80, keepNext: true }));
    }

    const rawH = tbl.headers || [];
    const rawR = tbl.rows || [];
    const numCols = Math.max(rawH.length, ...(rawR.map(r => r.length)), 1);
    const widthsMm = computeTableColumnWidthsMm(rawH, rawR, tbl.colModes || [], 159.2, null);
    const dxaPerMm = 9026 / 159.2;
    const colDxa = widthsMm.map(w => Math.max(480, Math.round(w * dxaPerMm)));
    const tableTotalDxa = Math.min(9026, colDxa.reduce((a, b) => a + b, 0));

    const headerRow = new TableRow({
      tableHeader: true,
      children: Array.from({ length: numCols }, (_, hi) => new TableCell({
        width: { size: colDxa[hi], type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        borders: cellBorders,
        shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
        margins: { top: 80, bottom: 80, left: 100, right: 100 },
        children: String(rawH[hi] || '').split(/\r?\n/).map(ln => new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 0, after: 0, line: 276 },
          children: buildDocxTextRuns(ln, { bold: true, size: 21 })
        }))
      }))
    });

    const docxAlignMap = {
      left: AlignmentType.LEFT,
      center: AlignmentType.CENTER,
      right: AlignmentType.RIGHT,
      justify: AlignmentType.JUSTIFIED
    };
    const normAligns = Array.from({ length: numCols }, (_, i) => normalizeColAlignVal(tbl.colAligns && tbl.colAligns[i]));

    const dataRows = rawR.map(r => new TableRow({
      children: Array.from({ length: numCols }, (_, ci2) => new TableCell({
        width: { size: colDxa[ci2], type: WidthType.DXA },
        verticalAlign: VerticalAlign.TOP,
        borders: cellBorders,
        margins: { top: 80, bottom: 80, left: 100, right: 100 },
        children: String(r[ci2] || '').split(/\r?\n/).map(ln => new Paragraph({
          alignment: docxAlignMap[normAligns[ci2]] || AlignmentType.LEFT,
          spacing: { before: 0, after: 40, line: 276 },
          children: buildDocxTextRuns(ln, { size: 21 })
        }))
      }))
    }));

    bodyChildren.push(new Table({
      width: { size: tableTotalDxa, type: WidthType.DXA },
      columnWidths: colDxa,
      rows: [headerRow, ...dataRows]
    }));

    if (capText && capPos === 'bottom') {
      bodyChildren.push(pText(capText, { align: AlignmentType.CENTER, bold: true, size: 22, after: 120 }));
    } else {
      bodyChildren.push(new Paragraph({ spacing: { after: 140 }, children: [] }));
    }
  };

  const pushDocxVisual = (dataUrl, origW, origH, caption, captionPos = 'bottom', maxW = 520, maxH = 400) => {
    if (!dataUrl) return;
    const capText = String(caption || '').trim();
    const pos = captionPos === 'top' ? 'top' : 'bottom';
    if (capText && pos === 'top') {
      bodyChildren.push(pText(capText, { align: AlignmentType.CENTER, bold: true, size: 22, after: 80, keepNext: true }));
    }
    const s = Math.min(maxW / origW, maxH / origH);
    bodyChildren.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: !!(capText && pos === 'bottom'),
      spacing: { before: 80, after: capText && pos === 'bottom' ? 60 : 160 },
      children: [new ImageRun({ data: dataUrlToUint8Array(dataUrl), transformation: { width: Math.round(origW * s), height: Math.round(origH * s) } })]
    }));
    if (capText && pos === 'bottom') {
      bodyChildren.push(pText(capText, { align: AlignmentType.CENTER, bold: true, size: 22, after: 160 }));
    }
  };

  const pushDocxEmbedsAt = async (embeds, slotKey, totalItems = 0) => {
    const matched = getEmbedsForSlot(embeds, slotKey, totalItems);
    for (const emb of matched) {
      if (emb.kind === 'table' && emb.tableData) {
        pushDocxTable(emb.tableData, emb.caption, emb.captionPos || 'top');
      } else if (emb.kind === 'diagram' && emb.png) {
        pushDocxVisual(emb.png.dataUrl, emb.png.width, emb.png.height, emb.caption, emb.captionPos || 'bottom', 520, 410);
      } else if (emb.kind === 'chart' && emb.png) {
        pushDocxVisual(emb.png.dataUrl, emb.png.width, emb.png.height, emb.caption, emb.captionPos || 'bottom', 520, 380);
      } else if (emb.kind === 'image' && emb.dataUrl) {
        const dim = await getImageDimensions(emb.dataUrl);
        pushDocxVisual(emb.dataUrl, dim.w, dim.h, emb.caption, emb.captionPos || 'bottom', 500, 340);
      }
    }
  };

  for (let ci = 0; ci < chapters.length; ci++) {
    const ch = chapters[ci];
    if (ci > 0) bodyChildren.push(new Paragraph({ children: [new PageBreak()] }));
    bodyChildren.push(pText(ch.babLabel, { align: AlignmentType.CENTER, bold: true, size: 26, after: 20, keepNext: true }));
    bodyChildren.push(pText(ch.title.toUpperCase(), { align: AlignmentType.CENTER, bold: true, size: 26, after: 200, keepNext: true }));

    for (const sub of ch.subs) {
      bodyChildren.push(pText(`${sub.letter}. ${sub.title}`, { align: AlignmentType.LEFT, bold: true, size: 24, after: 100, keepNext: true }));
      if (sub.type === 'paragraphs') {
        const paras = String(sub.text || '').split(/\n+/).map(x => x.trim()).filter(Boolean);
        await pushDocxEmbedsAt(sub.embeds, 'before', paras.length);
        for (let pi = 0; pi < paras.length; pi++) {
          bodyChildren.push(pText(paras[pi], { indent: { firstLine: 567 } }));
          await pushDocxEmbedsAt(sub.embeds, `after_${pi + 1}`, paras.length);
        }
        await pushDocxEmbedsAt(sub.embeds, 'after', paras.length);
      } else if (sub.type === 'list') {
        const items = sub.items || [];
        if (sub.intro) bodyChildren.push(pText(sub.intro, { indent: { firstLine: 567 } }));
        await pushDocxEmbedsAt(sub.embeds, 'before', items.length);
        for (let idx = 0; idx < items.length; idx++) {
          bodyChildren.push(pText(`${idx + 1}. ${items[idx]}`, { indent: { left: 420, hanging: 240 } }));
          await pushDocxEmbedsAt(sub.embeds, `after_${idx + 1}`, items.length);
        }
        await pushDocxEmbedsAt(sub.embeds, 'after', items.length);
      } else if (sub.type === 'waktu') {
        sub.items.forEach((w, idx) => {
          if (w.subKegiatan) bodyChildren.push(pText(`${idx + 1}. ${w.subKegiatan}`, { bold: true, align: AlignmentType.JUSTIFIED, after: 40, keepNext: true }));
          const tglText = (w.tanggalSelesai && w.tanggalSelesai !== w.tanggalMulai)
            ? `${formatTanggalIndo(w.tanggalMulai)} s.d. ${formatTanggalIndo(w.tanggalSelesai)}`
            : formatTanggalIndo(w.tanggalMulai);
          bodyChildren.push(pText(`Hari/Tanggal\t: ${tglText}`, { align: AlignmentType.LEFT, indent: { left: 360 }, after: 20 }));
          bodyChildren.push(pText(`Lokasi\t\t: ${w.tempat}`, { align: AlignmentType.LEFT, indent: { left: 360 }, after: 120 }));
        });
      } else if (sub.type === 'table') {
        await pushDocxEmbedsAt(sub.embeds, 'before', 0);
        if (sub.tableData) pushDocxTable(sub.tableData);
        await pushDocxEmbedsAt(sub.embeds, 'after', 0);
      } else if (sub.type === 'diagram') {
        await pushDocxEmbedsAt(sub.embeds, 'before', 0);
        if (sub.intro) {
          String(sub.intro).split(/\n+/).map(x => x.trim()).filter(Boolean).forEach(para => bodyChildren.push(pText(para, { indent: { firstLine: 567 } })));
        }
        if (sub.png) {
          pushDocxVisual(
            sub.png.dataUrl,
            sub.png.width,
            sub.png.height,
            sub.diagramMeta && sub.diagramMeta.caption,
            (sub.diagramMeta && sub.diagramMeta.captionPos) || 'bottom',
            520,
            410
          );
        }
        await pushDocxEmbedsAt(sub.embeds, 'after', 0);
         } else if (sub.type === 'chart') {
        await pushDocxEmbedsAt(sub.embeds, 'before', 0);
        if (sub.intro) {
          String(sub.intro).split(/\n+/).map(x => x.trim()).filter(Boolean).forEach(para => bodyChildren.push(pText(para, { indent: { firstLine: 567 } })));
        }
        if (sub.png) {
          pushDocxVisual(
            sub.png.dataUrl,
            sub.png.width,
            sub.png.height,
            sub.chartData && sub.chartData.caption,
            (sub.chartData && sub.chartData.captionPos) || 'bottom',
            520,
            380
          );
        }
        await pushDocxEmbedsAt(sub.embeds, 'after', 0);
      } else if (sub.type === 'blocks') {
        const blocks = sub.blocks || [];
        if (sub.intro) bodyChildren.push(pText(sub.intro, { indent: { firstLine: 567 } }));
        await pushDocxEmbedsAt(sub.embeds, 'before', blocks.length);
        for (let bi = 0; bi < blocks.length; bi++) {
          const blk = blocks[bi];
          if (blk.judul) bodyChildren.push(pText(`${bi + 1}. ${blk.judul}`, { bold: true, align: AlignmentType.JUSTIFIED, after: 40, keepNext: true }));
          (blk.subItems || []).forEach(st => bodyChildren.push(pText(`• ${st}`, { indent: { left: 540, hanging: 240 } })));
          await pushDocxEmbedsAt(sub.embeds, `after_${bi + 1}`, blocks.length);
        }
        await pushDocxEmbedsAt(sub.embeds, 'after', blocks.length);
      }
    }
  }

  if (validLamp.length) {
    bodyChildren.push(new Paragraph({ children: [new PageBreak()] }));
    bodyChildren.push(pText('LAMPIRAN', { align: AlignmentType.CENTER, bold: true, size: 26, after: 220, keepNext: true }));
    for (let i = 0; i < validLamp.length; i++) {
      const dim = await getImageDimensions(validLamp[i].dataUrl);
      const s = Math.min(520 / dim.w, 340 / dim.h);
      bodyChildren.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 100, after: 80 },
        children: [new ImageRun({ data: dataUrlToUint8Array(validLamp[i].dataUrl), transformation: { width: Math.round(dim.w * s), height: Math.round(dim.h * s) } })]
      }));
      if (validLamp[i].caption) bodyChildren.push(pText(`Gambar ${i + 1}. ${validLamp[i].caption}`, { align: AlignmentType.CENTER, italic: true, size: 21, after: 180 }));
    }
  }

  sections.push({
    properties: { type: SectionType.NEXT_PAGE, page: { ...A4_PROPS.page, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } } },
    footers: makeFooter(),
    children: bodyChildren
  });

  const doc = new Document({ sections });
  const blob = await Packer.toBlob(doc);
  const safeTitle = (stripFormatMarkers(report.judulLaporan) || 'Laporan_Kegiatan').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60);
  downloadBlob(blob, `Laporan_${safeTitle}.docx`);
}

// -------------------- 3. GENERATOR EXCEL RINGKASAN LAPORAN --------------------
async function generateReportExcel(report, prebuiltChapters = null) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Laporan Kegiatan');
  const thin = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
  ws.columns = [{ width: 32 }, { width: 85 }];
  const addRow = (k, v, bold = false) => {
    const r = ws.addRow([stripFormatMarkers(k), toExcelRichText(v, bold, false)]);
    r.getCell(1).font = { bold: true };
    if (!hasInlineFormatting(v)) r.getCell(2).font = { bold };
    r.getCell(2).alignment = { wrapText: true, vertical: 'top', horizontal: 'left' };
    r.eachCell(c => { c.border = thin; });
  };

  const addExcelTableBlock = (label, tbl, overrideCap = null, overrideCapPos = null) => {
    if (!tbl) return;
    const cap = String(overrideCap !== null ? overrideCap : (tbl.caption || '')).trim();
    const pos = (overrideCapPos || tbl.captionPos) === 'bottom' ? 'bottom' : 'top';
    const topTxt = [tbl.intro, pos === 'top' ? cap : ''].filter(Boolean).join('\n');
    if (label || topTxt) addRow(label || 'Tabel', topTxt || '(Tabel)');

    const headers = tbl.headers || [];
    const rows = tbl.rows || [];
    const hRow = ws.addRow(headers.map(h => toExcelRichText(h, true, false)));
    hRow.height = 24;
    hRow.eachCell((c, colNum) => {
      if (typeof c.value === 'string') c.font = { bold: true };
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      c.border = thin;
      if (colNum > 2) {
        const mode = (tbl.colModes && tbl.colModes[colNum - 1]) || 'standar';
        if (mode === 'fit') {
          const maxLen = Math.max(stripFormatMarkers(headers[colNum - 1] || '').length, ...rows.map(r => stripFormatMarkers(r[colNum - 1] || '').length));
          ws.getColumn(colNum).width = Math.max(ws.getColumn(colNum).width || 12, Math.min(48, maxLen + 5));
        } else {
          ws.getColumn(colNum).width = Math.max(ws.getColumn(colNum).width || 24, 24);
        }
      }
    });
    rows.forEach(rArr => {
      const dRow = ws.addRow(rArr.map(cv => toExcelRichText(cv, false, false)));
      dRow.eachCell((c, colNum) => {
        const alignVal = normalizeColAlignVal(tbl.colAligns && tbl.colAligns[colNum - 1]);
        c.alignment = { horizontal: alignVal, vertical: 'top', wrapText: true };
        c.border = thin;
      });
    });
    if (cap && pos === 'bottom') addRow('', cap, true);
  };

  const addExcelEmbeds = (embeds) => {
    (embeds || []).forEach(emb => {
      if (emb.kind === 'table' && emb.tableData) {
        addExcelTableBlock('Sisipan Tabel', emb.tableData, emb.caption, emb.captionPos || 'top');
      } else if (emb.kind === 'diagram') {
        const body = (emb.diagramItems || []).map((d, i) => `${i + 1}. ${d.judul}${d.deskripsi ? ' — ' + d.deskripsi : ''}`).join('\n');
        addRow('Sisipan Diagram', [emb.caption, body].filter(Boolean).join('\n'));
     } else if (emb.kind === 'image') {
        addRow('Sisipan Gambar', [emb.caption, emb.name].filter(Boolean).join(' — ') || '(Gambar)');
      } else if (emb.kind === 'chart' && emb.chartData) {
        const cd = emb.chartData;
        addExcelTableBlock('Sisipan Grafik', {
          intro: cd.title || '',
          caption: emb.caption || cd.caption || '',
          captionPos: emb.captionPos || 'bottom',
          headers: ['Kategori', ...(cd.series || ['Nilai'])],
          rows: (cd.rows || []).map(r => [r.label || '', ...(r.values || [])])
        });
      }
    });
  };

  addRow('Judul Laporan', report.judulLaporan || '-', true);
  if (report.unitKerja && normKey(report.unitKerja) !== 'administrator pusat') addRow('Unit Kerja (Internal)', report.unitKerja);
  addRow('Kelompok SK', `${report.judulSk || '-'} (No. SK: ${report.nomorSk || '-'}, Tgl: ${formatTanggalIndo(report.tanggalSk, false) || '-'})`);

  const chapters = Array.isArray(prebuiltChapters) ? prebuiltChapters : buildDynamicChapters(report);
  chapters.forEach(ch => {
    addRow(ch.babLabel, ch.title.toUpperCase(), true);
    ch.subs.forEach(sub => {
      const label = `${sub.letter}. ${sub.title}`;
      if (sub.type === 'paragraphs') {
        addRow(label, sub.text || '-');
      } else if (sub.type === 'list') {
        const body = (sub.intro ? sub.intro + '\n' : '') + (sub.items || []).map((x, i) => `${i + 1}. ${x}`).join('\n');
        addRow(label, body || '-');
      } else if (sub.type === 'waktu') {
        addRow(label, sub.items.map((w, i) => `${i + 1}. ${w.subKegiatan ? w.subKegiatan + ' | ' : ''}${formatTanggalIndo(w.tanggalMulai)}${w.tanggalSelesai && w.tanggalSelesai !== w.tanggalMulai ? ' s.d. ' + formatTanggalIndo(w.tanggalSelesai) : ''} | ${w.tempat}`).join('\n'));
      } else if (sub.type === 'diagram') {
        const cap = sub.diagramMeta && sub.diagramMeta.caption ? sub.diagramMeta.caption : '';
        const body = [sub.intro, cap, (sub.items || []).map((d, i) => `${i + 1}. ${d.judul}${d.deskripsi ? ' — ' + d.deskripsi : ''}`).join('\n')].filter(Boolean).join('\n');
        addRow(label, body || '-');
      } else if (sub.type === 'blocks') {
        const body = (sub.intro ? sub.intro + '\n' : '') + (sub.blocks || []).map((b, i) => `${i + 1}. ${b.judul}${b.subItems && b.subItems.length ? '\n   - ' + b.subItems.join('\n   - ') : ''}`).join('\n');
        addRow(label, body || '-');
      } else if (sub.type === 'table' && sub.tableData) {
        addExcelTableBlock(label, sub.tableData);
         } else if (sub.type === 'chart' && sub.chartData) {
        const cd = sub.chartData;
        addExcelTableBlock(label, {
          intro: [sub.intro, cd.title].filter(Boolean).join('\n'),
          caption: cd.caption || '',
          captionPos: cd.captionPos || 'bottom',
          headers: ['Kategori', ...(cd.series || ['Nilai'])],
          rows: (cd.rows || []).map(r => [r.label || '', ...(r.values || [])])
        });
      }
      addExcelEmbeds(sub.embeds);
    });
  });

  const buf = await wb.xlsx.writeBuffer();
  const safeTitle = (stripFormatMarkers(report.judulLaporan) || 'Laporan_Kegiatan').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60);
  downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `Laporan_${safeTitle}.xlsx`);
}

// ==================== EKSPOR DAFTAR HADIR (MULTI-HARI | TANPA FOOTER HALAMAN) ====================
function extractUniqueActivityDays(waktuTempat) {
  const dateSet = new Set();
  (waktuTempat || []).forEach(w => {
    const startIso = normalizeIsoDate(w.tanggalMulai);
    if (!startIso) return;
    const endIso = normalizeIsoDate(w.tanggalSelesai) || startIso;
    const start = new Date(startIso + 'T00:00:00');
    const end = new Date(endIso + 'T00:00:00');
    if (isNaN(start.getTime())) return;
    const finalEnd = (!isNaN(end.getTime()) && end >= start) ? end : start;
    let cur = new Date(start), safety = 0;
    while (cur <= finalEnd && safety < 60) {
      dateSet.add(`${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`);
      cur.setDate(cur.getDate() + 1);
      safety++;
    }
  });
  return Array.from(dateSet).sort();
}

window.exportAttendanceById = async function (id, format) {
  setLoading(true, 'Menyiapkan Daftar Hadir...');
  try {
    const report = await fetchFullReport(id);
    if (!validateBeforePrint(report)) return;
    const peserta = report.peserta || [];
    if (!peserta.length) return showToast('Daftar peserta masih kosong.', 'warn');
    const days = extractUniqueActivityDays(report.waktuTempat);
    if (format === 'pdf') generateAttendancePDF(report, days, peserta);
    else await generateAttendanceExcel(report, days, peserta);
await logClientActivity('CETAK_DAFTAR_HADIR', 'LAPORAN', id, report.judulLaporan || id, `Cetak Daftar Hadir (${days.length} hari) format ${format.toUpperCase()}`, { printFormat: format });
loadReportsList(true);
showToast(`Daftar Hadir (${days.length} hari) berhasil dicetak ke ${format.toUpperCase()}.`, 'success');
  } catch (e) {
    showToast('Gagal mencetak Daftar Hadir: ' + e.message, 'error');
  } finally {
    setLoading(false);
  }
};

function appendAttendanceToDoc(doc, report, days, peserta, isFirstReport = true) {
  const mL = 15, tableW = 180;
  const judul = `DAFTAR HADIR KEGIATAN ${(report.judulLaporan || '').toUpperCase()}`;

  days.forEach((dayStr, dIdx) => {
    if (!isFirstReport || dIdx > 0) doc.addPage();
    const tglLabel = `Hari/Tanggal : ${formatTanggalIndo(dayStr, true)}`;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    const yAfterTitle = drawJustifiedBlock(doc, judul, mL, 16, tableW, 5.4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(tglLabel, mL, yAfterTitle + 2.5);

    const rows = peserta.map((p, idx) => {
      const no = idx + 1;
      return [String(no), p.nama, (no % 2 === 1) ? `${no}.` : '', (no % 2 === 0) ? `${no}.` : ''];
    });

    doc.autoTable({
      startY: yAfterTitle + 7,
      showHead: 'everyPage',
      head: [[
        { content: 'NO.', styles: { halign: 'center' } },
        { content: 'NAMA', styles: { halign: 'center' } },
        { content: 'TANDA TANGAN', colSpan: 2, styles: { halign: 'center' } }
      ]],
      body: rows,
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 9.8, cellPadding: 3.2, minCellHeight: 10.5, textColor: 20, lineColor: 60, lineWidth: 0.25 },
      headStyles: { fillColor: [255, 255, 255], textColor: 15, fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 14, halign: 'center' },
        1: { cellWidth: 96 },
        2: { cellWidth: 35, halign: 'left' },
        3: { cellWidth: 35, halign: 'left' }
      },
      margin: { top: 15, left: mL, right: mL, bottom: 14 }
    });
  });
}

function generateAttendancePDF(report, days, peserta) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  appendAttendanceToDoc(doc, report, days, peserta, true);
  const safeTitle = (report.judulLaporan || 'Kegiatan').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 50);
  doc.save(`Daftar_Hadir_${safeTitle}.pdf`);
}
async function generateAttendanceExcel(report, days, peserta) {
  const wb = new ExcelJS.Workbook();
  const thin = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };

  days.forEach((dayStr, dIdx) => {
    const sheetName = `Hari ${dIdx + 1} (${dayStr.slice(5)})`.slice(0, 31);
    const ws = wb.addWorksheet(sheetName, {
      pageSetup: {
        paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        printTitlesRow: '1:5',
        margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 }
      }
    });
    ws.columns = [{ width: 6 }, { width: 42 }, { width: 18 }, { width: 18 }];

    ws.mergeCells('A1:D1');
    ws.getCell('A1').value = `DAFTAR HADIR KEGIATAN ${(report.judulLaporan || '').toUpperCase()}`;
    ws.getCell('A1').font = { name: 'Calibri', size: 11, bold: true };
    ws.getCell('A1').alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    ws.getRow(1).height = 28;

    ws.mergeCells('A3:D3');
    ws.getCell('A3').value = `Hari/Tanggal : ${formatTanggalIndo(dayStr, true)}`;
    ws.getCell('A3').font = { name: 'Calibri', size: 10.5 };

    ws.mergeCells('C5:D5');
    ws.getCell('A5').value = 'NO.';
    ws.getCell('B5').value = 'NAMA';
    ws.getCell('C5').value = 'TANDA TANGAN';
    ws.getRow(5).height = 24;
    ['A5', 'B5', 'C5', 'D5'].forEach(ref => {
      const c = ws.getCell(ref);
      c.font = { bold: true };
      c.alignment = { horizontal: 'center', vertical: 'middle' };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
      c.border = thin;
    });

    peserta.forEach((p, idx) => {
      const no = idx + 1;
      const row = ws.getRow(6 + idx);
      row.height = 24;
      row.getCell(1).value = no;
      row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(2).value = p.nama;
      row.getCell(2).alignment = { vertical: 'middle' };
      row.getCell(3).value = (no % 2 === 1) ? `${no}.` : '';
      row.getCell(4).value = (no % 2 === 0) ? `${no}.` : '';
      row.getCell(3).alignment = { vertical: 'middle' };
      row.getCell(4).alignment = { vertical: 'middle' };
      for (let c = 1; c <= 4; c++) row.getCell(c).border = thin;
    });
  });

  const buf = await wb.xlsx.writeBuffer();
  const safeTitle = (report.judulLaporan || 'Kegiatan').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 50);
  downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `Daftar_Hadir_${safeTitle}.xlsx`);
}

// ==================== EKSPOR DAFTAR BAYAR (PER KEGIATAN & KELOMPOK) ====================
function computePayrollRowsFromPeserta(pesertaArr, fallbackNominal = 0) {
  return (pesertaArr || []).map(p => {
    const satuan = Number(p.satuan || fallbackNominal || 0);
    const jumlahKegiatan = Math.max(1, Number(p.jumlahKegiatan || 1));
    const kotor = satuan * jumlahKegiatan;
    const rate = getTaxRate(p.pangkat, p.golongan);
    const pajak = Math.round(kotor * rate);
    return {
      nama: p.nama, jabatan: p.jabatan || '', pangkat: p.pangkat || '', golongan: p.golongan || '',
      satuan, jumlahKegiatan, kotor, rate, pajak, bersih: kotor - pajak
    };
  });
}

function computePayrollRows(reportsList, isGroupMode, masterPesertaOrder = []) {
  if (!isGroupMode) {
    const rep = reportsList[0];
    const firstList = (Array.isArray(rep.daftarBayarList) && rep.daftarBayarList.length)
      ? rep.daftarBayarList[0].peserta
      : (rep.peserta || []);
    return computePayrollRowsFromPeserta(firstList, rep.nominalDefault || 0);
  }

  const map = new Map();
  reportsList.forEach(rep => {
    const dbSets = (Array.isArray(rep.daftarBayarList) && rep.daftarBayarList.length)
      ? rep.daftarBayarList.map(db => db.peserta || [])
      : [rep.peserta || []];

    dbSets.forEach(pesertaSet => {
      const seenInSet = new Set();
      pesertaSet.forEach(p => {
        const key = normKey(p.nama);
        if (!key || seenInSet.has(key)) return;
        seenInSet.add(key);
        const satuan = Number(p.satuan || rep.nominalDefault || 0);
        const addQty = Math.max(1, Number(p.jumlahKegiatan || 1));
        if (!map.has(key)) {
          map.set(key, {
            nama: p.nama.trim(), jabatan: p.jabatan || '', pangkat: p.pangkat || '',
            golongan: p.golongan || '', satuan, jumlahKegiatan: addQty
          });
        } else {
          const cur = map.get(key);
          cur.jumlahKegiatan += addQty;
          if (!cur.satuan && satuan) cur.satuan = satuan;
        }
      });
    });
  });

  // Susun urutan sesuai master peserta kelompok (peserta dengan 0 kegiatan tidak masuk)
  const orderedItems = [];
  const addedKeys = new Set();

  (masterPesertaOrder || []).forEach(mp => {
    const key = normKey(mp && mp.nama);
    if (!key || addedKeys.has(key)) return;
    const found = map.get(key);
    if (found && found.jumlahKegiatan > 0) {
      orderedItems.push({
        nama: found.nama || String(mp.nama || '').trim(),
        jabatan: found.jabatan || mp.jabatan || '',
        pangkat: found.pangkat || mp.pangkat || '',
        golongan: found.golongan || mp.golongan || '',
        satuan: found.satuan || Number(mp.satuan || 0),
        jumlahKegiatan: found.jumlahKegiatan
      });
      addedKeys.add(key);
    }
  });

  // Jika ada peserta tambahan di laporan tertentu yang tidak ada di master kelompok, taruh di bawah
  map.forEach((item, key) => {
    if (!addedKeys.has(key) && item.jumlahKegiatan > 0) {
      orderedItems.push(item);
      addedKeys.add(key);
    }
  });

  return orderedItems.map(item => {
    const kotor = item.satuan * item.jumlahKegiatan;
    const rate = getTaxRate(item.pangkat, item.golongan);
    const pajak = Math.round(kotor * rate);
    return { ...item, kotor, rate, pajak, bersih: kotor - pajak };
  });
}
window.exportPayrollSingleById = async function (id, format) {
  setLoading(true, 'Menyiapkan Daftar Bayar...');
  try {
    const report = await fetchFullReport(id);
    const dbList = (Array.isArray(report.daftarBayarList) && report.daftarBayarList.length)
      ? report.daftarBayarList
      : [{ id: 'DB-1', nama: 'Daftar Bayar 1', judulOverride: '', peserta: report.peserta || [] }];

    const validDbs = dbList.filter(db => Array.isArray(db.peserta) && db.peserta.length > 0);
    if (!validDbs.length) return showToast('Daftar peserta masih kosong.', 'warn');

    if (validDbs.length === 1) {
      await printSingleDaftarBayarEntry(report, validDbs[0], format);
      return;
    }

    // Jika lebih dari 1 Daftar Bayar, tampilkan modal pilihan
    STATE.pickDbContext = { report, validDbs, format };
    document.getElementById('pick-db-subtitle').textContent =
      `${report.judulLaporan || report.id} — Format ${format.toUpperCase()} (${validDbs.length} Daftar Bayar)`;
    const box = document.getElementById('pick-db-list');
    box.innerHTML = '';
    validDbs.forEach((db, idx) => {
      const rows = computePayrollRowsFromPeserta(db.peserta, report.nominalDefault || 0);
      const totBersih = rows.reduce((a, x) => a + x.bersih, 0);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'move-target-item';
      btn.innerHTML = `
        <strong>${idx + 1}. ${escapeHtml(db.nama || ('Daftar Bayar ' + (idx + 1)))}</strong>
        <small>👥 ${rows.length} Peserta • ✅ Total Bersih: Rp ${formatRupiah(totBersih)}</small>
      `;
      btn.onclick = async () => {
        closePickDbModal();
        await printSingleDaftarBayarEntry(report, db, format);
      };
      box.appendChild(btn);
    });
    document.getElementById('modal-pick-daftar-bayar').classList.remove('hidden');
  } catch (e) {
    showToast('Gagal mencetak Daftar Bayar: ' + e.message, 'error');
  } finally {
    setLoading(false);
  }
};

function closePickDbModal() {
  document.getElementById('modal-pick-daftar-bayar').classList.add('hidden');
  STATE.pickDbContext = null;
}

async function printSingleDaftarBayarEntry(report, db, format) {
  const rows = computePayrollRowsFromPeserta(db.peserta, report.nominalDefault || 0);
  const safeBase = (report.judulLaporan || 'Kegiatan').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 35);
  const safeDb = (db.nama || 'DB').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 20);
  const meta = {
  judulTim: db.judulOverride || report.judulSk || report.judulLaporan || '',
  nomorSk: report.nomorSk || '-',
  tanggalSk: formatTanggalIndo(report.tanggalSk, false) || '-',
  namaKegiatan: stripFormatMarkers(report.judulLaporan || ''),
    namaPpk: report.namaPpk || '(Nama PPK)',
    nipPpk: report.nipPpk || '-',
    namaBendahara: report.namaBendahara || '(Nama Bendahara)',
    nipBendahara: report.nipBendahara || '-',
    filePrefix: `Daftar_Bayar_${safeBase}_${safeDb}`
  };
  if (format === 'pdf') generatePayrollPDF(meta, rows);
  else await generatePayrollExcel(meta, rows);

  await logClientActivity('CETAK_DAFTAR_BAYAR', 'LAPORAN', report.id, report.judulLaporan || report.id,
    `Cetak ${db.nama} format ${format.toUpperCase()}`, { printFormat: format });
  loadReportsList(true);
  showToast(`${db.nama} berhasil dicetak (${format.toUpperCase()}).`, 'success');
}

async function printAllDaftarBayarEntries() {
  const ctx = STATE.pickDbContext;
  if (!ctx) return;
  const { report, validDbs, format } = ctx;
  closePickDbModal();
  setLoading(true, `Mencetak ${validDbs.length} Daftar Bayar sekaligus...`);
  try {
    for (let i = 0; i < validDbs.length; i++) {
      await printSingleDaftarBayarEntry(report, validDbs[i], format);
    }
  } finally {
    setLoading(false);
  }
}
window.exportPayrollGroupDirect = async function (groupId, nomorSk, judulSk, format) {
  setLoading(true, 'Mengakumulasi Daftar Bayar Per Kelompok...');
  try {
    const [res, grpRes] = await Promise.all([
      apiCall('getReportsByGroup', { groupId, nomorSk, judulSk }),
      groupId ? apiCall('getGroup', { id: groupId }, true).catch(() => null) : Promise.resolve(null)
    ]);
    const reports = res.reports || [];
    if (!reports.length) return showToast('Tidak ada laporan dalam kelompok tersebut.', 'warn');

    const grpObj = (grpRes && grpRes.group)
      || STATE.groupsCache.find(g => g.id === groupId || (nomorSk && normKey(g.nomorSk) === normKey(nomorSk)));
    const masterPeserta = (grpObj && Array.isArray(grpObj.peserta)) ? grpObj.peserta : [];

    const rows = computePayrollRows(reports, true, masterPeserta);
    if (!rows.length) return showToast('Belum ada peserta pada laporan-laporan dalam kelompok ini.', 'warn');

    const refRep = reports.find(r => r.namaPpk || r.namaBendahara || r.tanggalSk) || reports[0];
    const rawTgl = (grpObj && grpObj.tanggalSk) || refRep.tanggalSk || '';
    const meta = {
      judulTim: judulSk || (grpObj && grpObj.judulSk) || nomorSk || 'KELOMPOK KEGIATAN',
      nomorSk: nomorSk || (grpObj && grpObj.nomorSk) || '-',
      tanggalSk: formatTanggalIndo(rawTgl, false) || '-',
      namaKegiatan: '',
      namaPpk: (grpObj && grpObj.namaPpk) || refRep.namaPpk || '(Nama PPK)',
      nipPpk: (grpObj && grpObj.nipPpk) || refRep.nipPpk || '-',
      namaBendahara: (grpObj && grpObj.namaBendahara) || refRep.namaBendahara || '(Nama Bendahara)',
      nipBendahara: (grpObj && grpObj.nipBendahara) || refRep.nipBendahara || '-',
      filePrefix: 'Daftar_Bayar_Kelompok_' + (judulSk || nomorSk || 'Tim').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40)
    };
    if (format === 'pdf') generatePayrollPDF(meta, rows);
    else await generatePayrollExcel(meta, rows);
await logClientActivity('CETAK_DAFTAR_BAYAR_KELOMPOK', 'KELOMPOK', groupId || nomorSk, meta.judulTim, `Cetak Daftar Bayar Kelompok (${reports.length} kegiatan) format ${format.toUpperCase()}`, {
  printFormat: format,
  reportIds: reports.map(r => r.id)
});
loadReportsList(true);
showToast(`Daftar Bayar Kelompok (${reports.length} kegiatan) berhasil dicetak.`, 'success');
  } catch (e) {
    showToast('Gagal mencetak Daftar Bayar Kelompok: ' + e.message, 'error');
  } finally {
    setLoading(false);
  }
};

async function exportPayrollGroup(format) {
  const val = document.getElementById('select-kelompok-bayar').value;
  if (!val) return showToast('Pilih Kelompok SK terlebih dahulu.', 'warn');
  const [groupId, nomorSk, judulSk] = val.split('|||');
  return window.exportPayrollGroupDirect(groupId, nomorSk, judulSk, format);
}

function appendPayrollToDoc(doc, meta, rows, isFirstReport = true) {
  const { jsPDF } = window.jspdf;
  const pageW = 297, pageH = 210, mL = 13, mR = 13, tableW = pageW - mL - mR;

  let sumKotor = 0, sumPajak = 0, sumBersih = 0;
  const dataBody = rows.map((r, idx) => {
    sumKotor += r.kotor; sumPajak += r.pajak; sumBersih += r.bersih;
    const no = idx + 1;
    const pgText = r.pangkat && r.golongan ? `${r.pangkat}\n${r.golongan}` : (r.pangkat || r.golongan || '-');
    return [
      String(no), r.nama, r.jabatan, pgText, formatRupiah(r.satuan), String(r.jumlahKegiatan),
      formatRupiah(r.kotor), formatRupiah(r.pajak), formatRupiah(r.bersih),
      (no % 2 === 1) ? `${no}.` : '', (no % 2 === 0) ? `${no}.` : ''
    ];
  });

  const totalRow = [
    { content: 'TOTAL', colSpan: 6, styles: { halign: 'center', fontStyle: 'bold' } },
    { content: formatRupiah(sumKotor), styles: { halign: 'right', fontStyle: 'bold' } },
    { content: formatRupiah(sumPajak), styles: { halign: 'right', fontStyle: 'bold' } },
    { content: formatRupiah(sumBersih), styles: { halign: 'right', fontStyle: 'bold' } },
    { content: '', colSpan: 2 }
  ];
  const fullBody = [...dataBody, totalRow];

  const headDef = [[
    'No', 'Nama', 'Jabatan', 'Pangkat/\nGolongan', 'Satuan', 'Jumlah\nKegiatan',
    'Jumlah\nKotor', 'Pajak', 'Jumlah\nBersih', { content: 'Tanda Tangan', colSpan: 2 }
  ]];

  const colStyles = {
    0: { cellWidth: 9, halign: 'center' }, 1: { cellWidth: 46 }, 2: { cellWidth: 30 },
    3: { cellWidth: 27, halign: 'center' }, 4: { cellWidth: 21, halign: 'right' },
    5: { cellWidth: 21, halign: 'center' }, 6: { cellWidth: 24, halign: 'right' },
    7: { cellWidth: 21, halign: 'right' }, 8: { cellWidth: 24, halign: 'right' },
    9: { cellWidth: 24, halign: 'left' }, 10: { cellWidth: 24, halign: 'left' }
  };

  const cleanTim = String(meta.judulTim || '').replace(/\s+/g, ' ').trim().toUpperCase();
const titleText = `DAFTAR PEMBAYARAN HONORARIUM ${cleanTim}`;
const skText = `Sesuai dengan SK Rektor Nomor ${meta.nomorSk} tanggal ${meta.tanggalSk}`;
const cleanKeg = stripFormatMarkers(meta.namaKegiatan || '').replace(/\s+/g, ' ').trim();
const kegText = cleanKeg ? `Untuk Kegiatan ${cleanKeg}` : '';

const renderOnTarget = (targetDoc, addPageFirst, splitAtRowIdx, compact) => {
  if (addPageFirst) targetDoc.addPage();
  targetDoc.setFont('helvetica', 'normal');
  targetDoc.setFontSize(compact ? 9.5 : 10);
  const yAfterTitle = drawJustifiedBlock(targetDoc, titleText, mL, compact ? 12 : 14, tableW, compact ? 4.4 : 4.8);

  targetDoc.setFont('helvetica', 'normal');
  targetDoc.setFontSize(compact ? 8.8 : 9.2);
  let yAfterHeader = drawJustifiedBlock(targetDoc, skText, mL, yAfterTitle + 0.8, tableW, compact ? 4.0 : 4.4);
  if (kegText) {
    yAfterHeader = drawJustifiedBlock(targetDoc, kegText, mL, yAfterHeader + 0.6, tableW, compact ? 4.0 : 4.4);
  }

  const tblOpts = {
    showHead: 'everyPage',
    head: headDef,
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: compact ? 8.0 : 8.4, cellPadding: compact ? 1.6 : 2.1, textColor: 20, lineColor: 60, lineWidth: 0.22, valign: 'middle' },
    headStyles: { fillColor: [255, 255, 255], textColor: 15, fontStyle: 'bold', halign: 'center' },
    columnStyles: colStyles,
    margin: { top: 13, left: mL, right: mR, bottom: 10 }
  };

  if (splitAtRowIdx === null) {
    targetDoc.autoTable({ ...tblOpts, startY: yAfterHeader + 2, body: fullBody });
  } else {
    targetDoc.autoTable({ ...tblOpts, startY: yAfterHeader + 2, body: fullBody.slice(0, splitAtRowIdx) });
    targetDoc.addPage();
    targetDoc.autoTable({ ...tblOpts, startY: 15, body: fullBody.slice(splitAtRowIdx) });
  }
  return { finalY: targetDoc.lastAutoTable.finalY, pages: targetDoc.internal.getNumberOfPages() };
};

  // Simulasi ukuran pada scratch doc untuk menentukan split & compact paling pas
  const simulate = (splitIdx, compact) => {
    const tmp = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    return renderOnTarget(tmp, false, splitIdx, compact);
  };

  const safeBottom = pageH - 8;
  let chosenSplit = null;
  let chosenCompact = false;
  let sim = simulate(null, false);
  let sigBlockH = 33;

  if (sim.finalY + sigBlockH > safeBottom) {
    if (sim.pages === 1) {
      const compactSim = simulate(null, true);
      if (compactSim.finalY + 29 <= safeBottom) {
        chosenCompact = true;
        sigBlockH = 29;
      } else {
        chosenSplit = Math.max(1, dataBody.length - 2);
        chosenCompact = true;
        sigBlockH = 29;
      }
    } else {
      const splitIdx = Math.max(1, dataBody.length - 2);
      const splitSim = simulate(splitIdx, false);
      chosenSplit = splitIdx;
      if (splitSim.finalY + sigBlockH > safeBottom) {
        chosenCompact = true;
        sigBlockH = 29;
      }
    }
  }

  const finalRender = renderOnTarget(doc, !isFirstReport, chosenSplit, chosenCompact);
  const sigY = finalRender.finalY + (chosenCompact ? 5.5 : 8);
  const ttdGap = chosenCompact ? 17 : 20;

  // BLOK TANDA TANGAN PPK & BENDAHARA: BOLD SEMUA
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(chosenCompact ? 8.6 : 9);
  doc.text('Setuju Dibayar', 34, sigY);
  doc.text('Pejabat Pembuat Komitmen,', 34, sigY + 4.3);
  doc.text(meta.namaPpk, 34, sigY + ttdGap);
  doc.text(`NIP. ${meta.nipPpk}`, 34, sigY + ttdGap + 4.3);

  doc.text('Lunas Dibayar', 192, sigY);
  doc.text('Bendahara,', 192, sigY + 4.3);
  doc.text(meta.namaBendahara, 192, sigY + ttdGap);
  doc.text(`NIP. ${meta.nipBendahara}`, 192, sigY + ttdGap + 4.3);
}

function generatePayrollPDF(meta, rows) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  appendPayrollToDoc(doc, meta, rows, true);
  doc.save(`${meta.filePrefix}.pdf`);
}
async function generatePayrollExcel(meta, rows) {
const cleanKeg = stripFormatMarkers(meta.namaKegiatan || '').replace(/\s+/g, ' ').trim();
const kegText = cleanKeg ? `Untuk Kegiatan ${cleanKeg}` : '';
const headerRowNum = kegText ? 5 : 4;

const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet('DB', {
  pageSetup: {
    paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1,
    fitToHeight: rows.length <= 13 ? 1 : 0, printTitlesRow: `1:${headerRowNum}`,
    margins: { left: 0.35, right: 0.35, top: 0.4, bottom: 0.45, header: 0.2, footer: 0.2 }
  }
});
const thin = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
ws.columns = [
  { width: 5 }, { width: 30 }, { width: 20 }, { width: 18 }, { width: 14 },
  { width: 15 }, { width: 16 }, { width: 14 }, { width: 16 }, { width: 13 }, { width: 13 }
];

// JUDUL, KETERANGAN SK & NAMA KEGIATAN: TIDAK BOLD SEMUA
ws.mergeCells('A1:K1');
ws.getCell('A1').value = `DAFTAR PEMBAYARAN HONORARIUM ${String(meta.judulTim || '').trim().toUpperCase()}`;
ws.getCell('A1').font = { bold: false, size: 10.5 };
ws.getCell('A1').alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
ws.getRow(1).height = 28;

ws.mergeCells('A2:K2');
ws.getCell('A2').value = `Sesuai dengan SK Rektor Nomor ${meta.nomorSk} tanggal ${meta.tanggalSk}`;
ws.getCell('A2').font = { bold: false, size: 9.5 };
ws.getCell('A2').alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
ws.getRow(2).height = 18;

if (kegText) {
  ws.mergeCells('A3:K3');
  ws.getCell('A3').value = kegText;
  ws.getCell('A3').font = { bold: false, size: 9.5 };
  ws.getCell('A3').alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  ws.getRow(3).height = 20;
}

ws.mergeCells(`J${headerRowNum}:K${headerRowNum}`);
const headers = ['No', 'Nama', 'Jabatan', 'Pangkat/Golongan', 'Satuan', 'Jumlah Kegiatan', 'Jumlah Kotor', 'Pajak', 'Jumlah Bersih', 'Tanda Tangan'];
headers.forEach((h, i) => { ws.getCell(headerRowNum, i + 1).value = h; });
ws.getRow(headerRowNum).height = 28;
for (let c = 1; c <= 11; c++) {
  const cell = ws.getCell(headerRowNum, c);
  cell.font = { bold: true, size: 9.5 };
  cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
  cell.border = thin;
}

const startRow = headerRowNum + 1;
  rows.forEach((r, idx) => {
    const rn = startRow + idx, no = idx + 1;
    const row = ws.getRow(rn);
    row.height = 27;
    row.getCell(1).value = no;
    row.getCell(2).value = r.nama;
    row.getCell(3).value = r.jabatan;
    row.getCell(4).value = r.pangkat && r.golongan ? `${r.pangkat}\n${r.golongan}` : (r.pangkat || r.golongan || '');
    row.getCell(5).value = r.satuan;
    row.getCell(6).value = r.jumlahKegiatan;
    row.getCell(7).value = { formula: `E${rn}*F${rn}`, result: r.kotor };
    row.getCell(8).value = { formula: `ROUND(G${rn}*${r.rate},0)`, result: r.pajak };
    row.getCell(9).value = { formula: `G${rn}-H${rn}`, result: r.bersih };
    row.getCell(10).value = (no % 2 === 1) ? `${no}.` : '';
    row.getCell(11).value = (no % 2 === 0) ? `${no}.` : '';
    row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    row.getCell(2).alignment = { vertical: 'middle', wrapText: true };
    row.getCell(3).alignment = { vertical: 'middle', wrapText: true };
    row.getCell(4).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    row.getCell(6).alignment = { horizontal: 'center', vertical: 'middle' };
    [5, 7, 8, 9].forEach(ci => { row.getCell(ci).numFmt = '#,##0'; row.getCell(ci).alignment = { horizontal: 'right', vertical: 'middle' }; });
    row.getCell(10).alignment = { vertical: 'middle' };
    row.getCell(11).alignment = { vertical: 'middle' };
    for (let c = 1; c <= 11; c++) row.getCell(c).border = thin;
  });

  const endRow = startRow + rows.length - 1, totRow = endRow + 1;
  ws.mergeCells(`A${totRow}:F${totRow}`);
  ws.mergeCells(`J${totRow}:K${totRow}`);
  ws.getCell(`A${totRow}`).value = 'TOTAL';
  ws.getCell(`A${totRow}`).alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getCell(`G${totRow}`).value = { formula: `SUM(G${startRow}:G${endRow})` };
  ws.getCell(`H${totRow}`).value = { formula: `SUM(H${startRow}:H${endRow})` };
  ws.getCell(`I${totRow}`).value = { formula: `SUM(I${startRow}:I${endRow})` };
  ws.getRow(totRow).height = 24;
  for (let c = 1; c <= 11; c++) {
    const cell = ws.getCell(totRow, c);
    cell.font = { bold: true };
    cell.border = thin;
    if (c >= 7 && c <= 9) cell.numFmt = '#,##0';
  }
  if (rows.length > 13) ws.getRow(endRow - 2).addPageBreak();

  // BLOK TANDA TANGAN PPK & BENDAHARA: BOLD SEMUA
  const sig = totRow + 2;
  ws.getCell(`B${sig}`).value = 'Setuju Dibayar';
  ws.getCell(`B${sig + 1}`).value = 'Pejabat Pembuat Komitmen,';
  ws.getCell(`B${sig + 5}`).value = meta.namaPpk;
  ws.getCell(`B${sig + 6}`).value = `NIP. ${meta.nipPpk}`;
  ws.getCell(`G${sig}`).value = 'Lunas Dibayar';
  ws.getCell(`G${sig + 1}`).value = 'Bendahara,';
  ws.getCell(`G${sig + 5}`).value = meta.namaBendahara;
  ws.getCell(`G${sig + 6}`).value = `NIP. ${meta.nipBendahara}`;
  [`B${sig}`, `B${sig + 1}`, `B${sig + 5}`, `B${sig + 6}`, `G${sig}`, `G${sig + 1}`, `G${sig + 5}`, `G${sig + 6}`].forEach(ref => {
    ws.getCell(ref).font = { bold: true };
  });

  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${meta.filePrefix}.xlsx`);
}

// ==================== CETAK SK KELOMPOK (TANPA KOP SURAT KEPUTUSAN) ====================
window.exportGroupSkPdf = async function (groupId, nomorSk = '', judulSk = '') {
  if (!groupId) return showToast('Kelompok ini belum memiliki data SK tersimpan.', 'warn');
  setLoading(true, 'Menyiapkan dokumen Surat Keputusan kelompok...');
  try {
    const res = await apiCall('getGroup', { id: groupId });
    const grp = res.group || {};
    const skFiles = Array.isArray(grp.skFiles) ? grp.skFiles : [];
    if (!skFiles.length) {
      return showToast('Kelompok ini belum memiliki lampiran file Surat Keputusan. Upload melalui Edit Kelompok.', 'warn');
    }

    const skList = skFiles.map(f => ({ fileId: f.fileId, name: f.name, dataUrl: '' }));
    await ensureMediaDataUrls(skList);
    const validSk = skList.filter(s => s.dataUrl);
    if (!validSk.length) {
      return showToast('File Surat Keputusan tidak dapat dimuat dari Drive.', 'error');
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = 210, pageH = 297, margin = 10;
    const availW = pageW - margin * 2;
    const availH = pageH - margin * 2;

    for (let i = 0; i < validSk.length; i++) {
      if (i > 0) doc.addPage();
      const dim = await getImageDimensions(validSk[i].dataUrl);
      const scale = Math.min(availW / dim.w, availH / dim.h);
      const iw = dim.w * scale;
      const ih = dim.h * scale;
      const fmt = validSk[i].dataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      // Tanpa kop tulisan SURAT KEPUTUSAN & tanpa nomor halaman
      doc.addImage(validSk[i].dataUrl, fmt, (pageW - iw) / 2, (pageH - ih) / 2, iw, ih);
    }

    const rawName = judulSk || grp.judulSk || nomorSk || grp.nomorSk || 'Kelompok';
    const safeName = rawName.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 55);
    doc.save(`SK_${safeName}.pdf`);
    showToast(`Surat Keputusan (${validSk.length} halaman) berhasil diunduh.`, 'success');
  } catch (err) {
    showToast('Gagal mengunduh SK Kelompok: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
};

// ==================== CETAK MASSAL & HILANGKAN SK TERPILIH ====================
function getOrderedSelectedReportsMeta() {
  const ids = Array.from(STATE.selectedReportIds);
  if (!ids.length) return [];
  const metas = ids
    .map(id => (STATE.reportsCache || []).find(r => r.id === id))
    .filter(Boolean);
  return sortReportsByActivityDate(metas);
}

async function handleBulkRemoveSkReports() {
  const editableIds = getOrderedSelectedReportsMeta()
    .filter(r => r.canEdit !== false)
    .map(r => r.id);
  if (!editableIds.length) {
    return showToast('Tidak ada kegiatan terpilih yang dapat diubah.', 'warn');
  }
  if (!confirm(`Hilangkan lampiran Surat Keputusan pada ${editableIds.length} kegiatan yang dipilih?`)) return;

  setLoading(true, `Menghilangkan Surat Keputusan pada ${editableIds.length} kegiatan...`);
  try {
    const res = await apiCall('removeReportsSkBatch', { ids: editableIds });
    STATE.selectedReportIds.clear();
    showToast(res.message || 'Surat Keputusan berhasil dihilangkan.', 'success');
    await loadReportsList(true);
  } catch (e) {} finally {
    setLoading(false);
  }
}

async function handleBulkPrintLaporanPdf() {
  const orderedMeta = getOrderedSelectedReportsMeta();
  if (!orderedMeta.length) return showToast('Pilih minimal 1 kegiatan terlebih dahulu.', 'warn');

  setLoading(true, `Mengambil ${orderedMeta.length} laporan terpilih...`, 10);
  try {
    const res = await apiCall('getReportsFullBatch', { ids: orderedMeta.map(r => r.id) });
    const fullMap = new Map((res.reports || []).map(r => [r.id, r]));
    const orderedFull = orderedMeta.map(m => fullMap.get(m.id)).filter(Boolean);
    if (!orderedFull.length) return showToast('Data laporan tidak ditemukan.', 'warn');

    for (let i = 0; i < orderedFull.length; i++) {
      if (!validateBeforePrint(orderedFull[i])) {
        showToast(`Periksa kegiatan ke-${i + 1}: "${orderedFull[i].judulLaporan || orderedFull[i].id}" (Waktu & Tempat wajib diisi).`, 'warn');
        return;
      }
    }

    setLoading(true, 'Memuat lampiran SK & dokumentasi seluruh laporan terpilih...', 35);
    const allMediaRefs = [];
    const prepared = orderedFull.map(rep => {
      const skList = (rep.skFiles || []).map(f => ({ ...f, dataUrl: '' }));
    const lampList = (rep.lampiranFiles || []).map(f => ({ ...f, dataUrl: '' }));
    allMediaRefs.push(...skList, ...lampList, ...collectSectionImageRefs(rep));
      return { rep, skList, lampList };
    });
    await ensureMediaDataUrls(allMediaRefs);

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

    for (let i = 0; i < prepared.length; i++) {
      const { rep, skList, lampList } = prepared[i];
      setLoading(true, `Menyusun PDF laporan ${i + 1}/${prepared.length}: ${rep.judulLaporan || ''}`, 45 + Math.round(((i + 1) / prepared.length) * 50));
      const chaps = await prepareChaptersWithDiagrams(rep);
    await appendReportToPdfDoc(doc, rep, skList, lampList, chaps, i === 0);
      logClientActivity('CETAK_LAPORAN', 'LAPORAN', rep.id, rep.judulLaporan || rep.id, 'Cetak Laporan Terpilih (PDF Gabungan)', { printFormat: 'PDF' });
    }

    const grp = buildReportGroupsSummary().find(g => g.key === STATE.selectedReportGroupKey);
    const tag = grp ? (grp.judulSk || grp.nomorSk || 'Kelompok').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 35) : 'Terpilih';
    doc.save(`Laporan_Terpilih_${tag}_${orderedFull.length}_Kegiatan.pdf`);
    loadReportsList(true);
    showToast(`Berhasil mencetak ${orderedFull.length} laporan berurutan menjadi 1 file PDF!`, 'success');
  } catch (err) {
    showToast('Gagal mencetak laporan terpilih: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

async function handleBulkPrintAttendancePdf() {
  const orderedMeta = getOrderedSelectedReportsMeta();
  if (!orderedMeta.length) return showToast('Pilih minimal 1 kegiatan terlebih dahulu.', 'warn');

  setLoading(true, `Menyiapkan Daftar Hadir ${orderedMeta.length} kegiatan...`, 30);
  try {
    const res = await apiCall('getReportsFullBatch', { ids: orderedMeta.map(r => r.id) });
    const fullMap = new Map((res.reports || []).map(r => [r.id, r]));
    const orderedFull = orderedMeta.map(m => fullMap.get(m.id)).filter(Boolean);
    if (!orderedFull.length) return showToast('Data kegiatan tidak ditemukan.', 'warn');

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    let printedCount = 0;

    for (let i = 0; i < orderedFull.length; i++) {
      const rep = orderedFull[i];
      if (!validateBeforePrint(rep)) {
        showToast(`Periksa kegiatan ke-${i + 1}: "${rep.judulLaporan || rep.id}" (Waktu & Tempat wajib diisi).`, 'warn');
        return;
      }
      const peserta = rep.peserta || [];
      if (!peserta.length) continue;
      const days = extractUniqueActivityDays(rep.waktuTempat);
      appendAttendanceToDoc(doc, rep, days, peserta, printedCount === 0);
      printedCount++;
      logClientActivity('CETAK_DAFTAR_HADIR', 'LAPORAN', rep.id, rep.judulLaporan || rep.id, `Cetak Daftar Hadir Terpilih (${days.length} hari) format PDF`, { printFormat: 'PDF' });
    }

    if (printedCount === 0) {
      return showToast('Daftar peserta masih kosong pada kegiatan-kegiatan yang dipilih.', 'warn');
    }

    const grp = buildReportGroupsSummary().find(g => g.key === STATE.selectedReportGroupKey);
    const tag = grp ? (grp.judulSk || grp.nomorSk || 'Kelompok').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 35) : 'Terpilih';
    doc.save(`Daftar_Hadir_Terpilih_${tag}_${printedCount}_Kegiatan.pdf`);
    loadReportsList(true);
    showToast(`Berhasil mencetak Daftar Hadir (${printedCount} kegiatan berurutan) menjadi 1 file PDF!`, 'success');
  } catch (err) {
    showToast('Gagal mencetak Daftar Hadir terpilih: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

async function handleBulkPrintPayrollPdf() {
  const orderedMeta = getOrderedSelectedReportsMeta();
  if (!orderedMeta.length) return showToast('Pilih minimal 1 kegiatan terlebih dahulu.', 'warn');

  setLoading(true, `Menyiapkan Daftar Bayar ${orderedMeta.length} kegiatan...`, 30);
  try {
    const res = await apiCall('getReportsFullBatch', { ids: orderedMeta.map(r => r.id) });
    const fullMap = new Map((res.reports || []).map(r => [r.id, r]));
    const orderedFull = orderedMeta.map(m => fullMap.get(m.id)).filter(Boolean);
    if (!orderedFull.length) return showToast('Data kegiatan tidak ditemukan.', 'warn');

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    let printedDocs = 0;

    for (let i = 0; i < orderedFull.length; i++) {
      const rep = orderedFull[i];
      const dbList = (Array.isArray(rep.daftarBayarList) && rep.daftarBayarList.length)
        ? rep.daftarBayarList
        : [{ id: 'DB-1', nama: 'Daftar Bayar 1', judulOverride: '', peserta: rep.peserta || [] }];

      const validDbs = dbList.filter(db => Array.isArray(db.peserta) && db.peserta.length > 0);
      if (!validDbs.length) continue;

      for (let d = 0; d < validDbs.length; d++) {
        const db = validDbs[d];
        const rows = computePayrollRowsFromPeserta(db.peserta, rep.nominalDefault || 0);
        const meta = {
        judulTim: db.judulOverride || rep.judulSk || rep.judulLaporan || '',
        nomorSk: rep.nomorSk || '-',
        tanggalSk: formatTanggalIndo(rep.tanggalSk, false) || '-',
        namaKegiatan: stripFormatMarkers(rep.judulLaporan || ''),
          namaPpk: rep.namaPpk || '(Nama PPK)',
          nipPpk: rep.nipPpk || '-',
          namaBendahara: rep.namaBendahara || '(Nama Bendahara)',
          nipBendahara: rep.nipBendahara || '-',
          filePrefix: 'Daftar_Bayar'
        };
        appendPayrollToDoc(doc, meta, rows, printedDocs === 0);
        printedDocs++;
      }

      logClientActivity('CETAK_DAFTAR_BAYAR', 'LAPORAN', rep.id, rep.judulLaporan || rep.id, 'Cetak Daftar Bayar Terpilih (PDF Gabungan)', { printFormat: 'PDF' });
    }

    if (printedDocs === 0) {
      return showToast('Daftar peserta masih kosong pada kegiatan-kegiatan yang dipilih.', 'warn');
    }

    const grp = buildReportGroupsSummary().find(g => g.key === STATE.selectedReportGroupKey);
    const tag = grp ? (grp.judulSk || grp.nomorSk || 'Kelompok').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 35) : 'Terpilih';
    doc.save(`Daftar_Bayar_Terpilih_${tag}_${orderedFull.length}_Kegiatan.pdf`);
    loadReportsList(true);
    showToast(`Berhasil mencetak Daftar Bayar (${orderedFull.length} kegiatan berurutan) menjadi 1 file PDF!`, 'success');
  } catch (err) {
    showToast('Gagal mencetak Daftar Bayar terpilih: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

// ==================== REKAP MULTI-KELOMPOK (CHECKLIST, FUZZY NAMA, URUTAN, EXCEL & PDF) ====================
function updateGroupRekapBar() {
  const count = STATE.selectedReportGroupKeys.size;
  const countEl = document.getElementById('selected-groups-count');
  const btnXls = document.getElementById('btn-rekap-groups-excel');
  const btnPdf = document.getElementById('btn-rekap-groups-pdf');
  const btnClear = document.getElementById('btn-rekap-groups-clear');
  const checkAll = document.getElementById('check-all-report-groups');

  if (countEl) countEl.textContent = `${count} kelompok dipilih`;
  if (btnXls) btnXls.disabled = count === 0;
  if (btnPdf) btnPdf.disabled = count === 0;
  if (btnClear) btnClear.classList.toggle('hidden', count === 0);

  if (checkAll) {
    const visibleCbs = Array.from(document.querySelectorAll('#reports-groups-grid .group-rekap-check'));
    const checkedVisible = visibleCbs.filter(c => c.checked).length;
    checkAll.checked = visibleCbs.length > 0 && checkedVisible === visibleCbs.length;
    checkAll.indeterminate = checkedVisible > 0 && checkedVisible < visibleCbs.length;
  }
}

function stripNameTitlesAndPunct(rawName) {
  let s = String(rawName || '').toLowerCase();
  const commaParts = s.split(',');
  if (commaParts.length > 1 && commaParts[0].trim().length >= 3) {
    s = commaParts[0];
  }
  // Hapus gelar depan (Prof., Dr., Ir., Drs., Dra., Pdt., H., Hj., dll.)
  s = s.replace(/^(?:(?:prof|drs|dra|drg|dr|ir|hj|h|kh|ns|apt|pdt|rm|sr|br|ust|ustadz|ustadzah|bpk|ibu|sdr|sdri)\.?\s+)+/i, ' ');
  // Hapus gelar belakang tanpa koma (S.H., SH, S.Pd., M.Pd., A.Md., dll.) tanpa menghapus inisial tengah seperti "M. G."
  s = s.replace(/(?:\s+(?:s\.?\s*pd\.?\s*i?|s\.?\s*kom|s\.?\s*sos|s\.?\s*si|s\.?\s*ip|s\.?\s*pt|s\.?\s*pi|s\.?\s*km|s\.?\s*kep|s\.?\s*farm|s\.?\s*psi|s\.?\s*hum|s\.?\s*ag|s\.?\s*tr|s\.?\s*ak|s\.?\s*sn|s\.?\s*th|s\.?\s*tp|s\.?\s*hut|s\.?\s*ik|s\.?\s*e|s\.?\s*t|s\.?\s*h|s\.?\s*s|m\.?\s*pd\.?\s*i?|m\.?\s*si|m\.?\s*kom|m\.?\s*sc|m\.?\s*kes|m\.?\s*hum|m\.?\s*ak|m\.?\s*ba|m\.?\s*ed|m\.?\s*fil|m\.?\s*kep|m\.?\s*th|m\.?\s*kn|m\.?\s*sn|m\.?\s*m|m\.?\s*t|m\.?\s*h|m\.?\s*a|m\.?\s*e|ph\.?\s*d|a\.?\s*md|a\.?\s*m\.?\s*e|a\.?\s*m\.?\s*k|a\.?\s*m\.?\s*keb|se|sh|st|mm|mt|mh|ma|spd|mpd|msi|skom|skm|ssos|amd|ame)\.?)+$/i, ' ');
  s = s.replace(/[.,()'"`\-_/]/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

function phoneticFoldIndo(str) {
  return String(str || '')
    .toLowerCase()
    // Diftong & akhiran ejaan Belanda / Indonesia / daerah (-ouw/-ow/-ou, -oe/-u, -ie/-ei/-ey, dll.)
    .replace(/ouw\b/g, 'o')
    .replace(/ow\b/g, 'o')
    .replace(/ou/g, 'o')
    .replace(/oe/g, 'u')
    .replace(/ie/g, 'i')
    .replace(/ei/g, 'i')
    .replace(/ey/g, 'i')
    .replace(/ae/g, 'e')
    .replace(/au/g, 'o')
    .replace(/aw\b/g, 'o')
    .replace(/oy\b/g, 'oi')
    .replace(/ay\b/g, 'ai')
    .replace(/uy\b/g, 'ui')
    // Konsonan bunyi serumpun
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/ch/g, 'k')
    .replace(/c(?=[aoukrlts\s]|$)/g, 'k')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/v/g, 'f')
    .replace(/z/g, 's')
    .replace(/dj/g, 'j')
    .replace(/tj/g, 'c')
    .replace(/sj/g, 's')
    .replace(/sy/g, 's')
    // y sebelum vokal = j (Yohanes/Johanes, Cahyono/Tjahjono, Wijaya/Widjaja)
    .replace(/y(?=[aeiou])/g, 'j')
    .replace(/y/g, 'i')
    // H senyap setelah huruf (Sondakh/Sondak, Pandeiroth/Pandeirot, Achmad/Ahmad, Wehantouw/Weantouw)
    .replace(/([a-z])h/g, '$1')
    // Huruf ganda berurutan (Kalallo/Kalalo, Manoppo/Manopo, Tilaar/Tilar, Robby/Robi)
    .replace(/([a-z])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function softVowelFoldIndo(str) {
  // Menyamakan vokal berdekatan (e/i dan o/u) seperti Wehantouw/Wihantow, Wendy/Windy, Runtuwene/Runtuweni
  return phoneticFoldIndo(str)
    .replace(/[ei]/g, 'i')
    .replace(/[ou]/g, 'u')
    .replace(/([a-z])\1+/g, '$1');
}

function consonantSkeleton(str) {
  const p = phoneticFoldIndo(str);
  if (!p) return '';
  const rest = p.slice(1).replace(/[aeiou]/g, '').replace(/([a-z])\1+/g, '$1');
  return p[0] + rest;
}

function levenshteinDistance(a, b) {
  // Damerau-Levenshtein: huruf tertukar posisi (mis: Jeams/James, Jonanes/Johanes) dihitung 1 langkah
  const s = String(a || '');
  const t = String(b || '');
  const m = s.length, n = t.length;
  if (!m) return n;
  if (!n) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

function stringSimilarity(a, b) {
  const s = String(a || ''), t = String(b || '');
  const maxLen = Math.max(s.length, t.length);
  if (!maxLen) return 1;
  return 1 - (levenshteinDistance(s, t) / maxLen);
}

function areTokensSimilar(t1, t2, mode = 'strict') {
  if (!t1 || !t2) return false;
  if (t1 === t2) return true;

  const p1 = phoneticFoldIndo(t1);
  const p2 = phoneticFoldIndo(t2);
  if (p1 && p1 === p2) return true;

  const sv1 = softVowelFoldIndo(t1);
  const sv2 = softVowelFoldIndo(t2);
  const minP = Math.min(p1.length, p2.length);

  // 1. Soft-vowel identik (cth: Wehantouw <-> Wihantow, Wendy <-> Windy, Runtuwene <-> Runtuweni)
  if (sv1 && sv1 === sv2 && minP >= 4) return true;

  // 2. Kemiripan Damerau-Levenshtein (raw, fonetik, soft-vowel)
  const sRaw = stringSimilarity(t1, t2);
  const sPh = stringSimilarity(p1, p2);
  const sSv = stringSimilarity(sv1, sv2);

  if (minP >= 4) {
    if (sRaw >= 0.78 || sPh >= 0.80 || (minP >= 5 && sSv >= 0.84)) return true;
  }

  // 3. Kerangka konsonan identik (cth: Jems <-> James, Wahantouw <-> Wihantow, Makarawang <-> Makarawung)
  const c1 = consonantSkeleton(t1);
  const c2 = consonantSkeleton(t2);
  const minC = Math.min(c1.length, c2.length);
  if (minP >= 4 && minC >= 3 && c1 === c2 && Math.abs(p1.length - p2.length) <= 2) {
    return true;
  }

  if (mode === 'relaxed' || mode === 'nickname') {
    // 4. Toleransi ekstra saat kata pasangan (nama depan / marga) sudah cocok
    if (minP >= 4 && p1[0] === p2[0]) {
      if (sPh >= 0.72 || sSv >= 0.76) return true;
      if (minC >= 3 && stringSimilarity(c1, c2) >= 0.75 && Math.abs(p1.length - p2.length) <= 2) {
        return true;
      }
    }
    if (minP >= 5 && (sPh >= 0.74 || sSv >= 0.78)) return true;
  }

  if (mode === 'nickname') {
    // 5. Inisial 1 huruf (cth: S. <-> Stifani, J. <-> James)
    if (p1.length === 1 && p2.length >= 2 && p2.startsWith(p1)) return true;
    if (p2.length === 1 && p1.length >= 2 && p1.startsWith(p2)) return true;
    // 6. Awalan fonetik >= 3 huruf (cth: Stief->stif <-> Stifani, Erik <-> Ericson, Chris <-> Kristian)
    if (minP >= 3 && (p1.startsWith(p2) || p2.startsWith(p1) || sv1.startsWith(sv2) || sv2.startsWith(sv1))) {
      return true;
    }
    // 7. Potongan panggilan tengah/belakang >= 4 huruf (cth: Fani <-> Stifani, Vanny <-> Stevani)
    if (minP >= 4 && (p1.includes(p2) || p2.includes(p1) || sv1.includes(sv2) || sv2.includes(sv1))) {
      return true;
    }
    // 8. Kerangka konsonan awalan >= 3 huruf dengan huruf awal sama (cth: Stev->stf <-> Stifani->stfn)
    if (minC >= 3 && c1[0] === c2[0] && (c1.startsWith(c2) || c2.startsWith(c1))) {
      return true;
    }
    // 9. Kemiripan fonetik kuat dengan 2 huruf awal sama
    if (minP >= 4 && (p1.slice(0, 2) === p2.slice(0, 2) || sv1.slice(0, 2) === sv2.slice(0, 2)) && Math.max(sPh, sSv) >= 0.72) {
      return true;
    }
  }

  return false;
}

function areNamesSimilar(rawA, rawB) {
  const baseA = stripNameTitlesAndPunct(rawA);
  const baseB = stripNameTitlesAndPunct(rawB);
  if (!baseA || !baseB) return false;
  if (baseA === baseB) return true;

  const phA = phoneticFoldIndo(baseA);
  const phB = phoneticFoldIndo(baseB);
  if (phA && phA === phB) return true;

  const svA = softVowelFoldIndo(baseA);
  const svB = softVowelFoldIndo(baseB);
  if (svA && svA === svB && Math.min(phA.length, phB.length) >= 5) return true;

  const allA = baseA.split(' ').filter(Boolean);
  const allB = baseB.split(' ').filter(Boolean);
  const toksA = allA.filter(t => t.length >= 2);
  const toksB = allB.filter(t => t.length >= 2);
  if (!toksA.length || !toksB.length) return false;

  // Kasus nama tergabung tanpa spasi (cth: "JamesWehantouw" vs "James Wihantow")
  if (toksA.length !== toksB.length) {
    const compactA = svA.replace(/\s+/g, '');
    const compactB = svB.replace(/\s+/g, '');
    if (Math.min(compactA.length, compactB.length) >= 7 && stringSimilarity(compactA, compactB) >= 0.88) {
      return true;
    }
  }

  // Sama-sama hanya 1 kata bermakna
  if (toksA.length === 1 && toksB.length === 1) {
    if (allA.length === 1 && allB.length === 1) {
      return areTokensSimilar(toksA[0], toksB[0], 'nickname');
    }
    if (allA.length >= 2 && allB.length >= 2) {
      return areTokensSimilar(allA[allA.length - 1], allB[allB.length - 1], 'relaxed')
        && areTokensSimilar(allA[0], allB[0], 'nickname');
    }
    return false;
  }

  const shorter = toksA.length <= toksB.length ? toksA : toksB;
  const longer = toksA.length <= toksB.length ? toksB : toksA;

  // Kasus 1: Salah satu 1 kata bermakna (termasuk inisial "S. Makarawung" / "J. Wehantouw")
  if (shorter.length === 1 && longer.length >= 2) {
    const shAll = toksA.length <= toksB.length ? allA : allB;
    const lgAll = toksA.length <= toksB.length ? allB : allA;
    if (shAll.length >= 2 && shAll[0].length === 1) {
      return areTokensSimilar(shAll[shAll.length - 1], lgAll[lgAll.length - 1], 'relaxed')
        && areTokensSimilar(shAll[0], lgAll[0], 'nickname');
    }
    const single = shorter[0];
    if (single.length >= 4) {
      if (areTokensSimilar(single, longer[longer.length - 1], 'strict') || areTokensSimilar(single, longer[0], 'strict')) {
        return true;
      }
    }
    return false;
  }

  // Kasus 2: Keduanya >= 2 kata bermakna
  if (shorter.length >= 2) {
    const firstStrict = areTokensSimilar(toksA[0], toksB[0], 'strict');
    const lastStrict = areTokensSimilar(toksA[toksA.length - 1], toksB[toksB.length - 1], 'strict');

    // 2a. Marga / nama belakang cocok ketat -> nama depan atau tengah dicek fleksibel (panggilan/singkatan)
    if (lastStrict) {
      if (areTokensSimilar(toksA[0], toksB[0], 'nickname')) return true;
      for (let i = 0; i < longer.length - 1; i++) {
        if (areTokensSimilar(shorter[0], longer[i], 'nickname')) return true;
      }
      for (let i = 0; i < shorter.length - 1; i++) {
        if (areTokensSimilar(longer[0], shorter[i], 'nickname')) return true;
      }
    }

    // 2b. Nama depan cocok ketat -> marga dicek fleksibel (cth: James Wehantouw vs James Wihantow)
    if (firstStrict) {
      if (areTokensSimilar(toksA[toksA.length - 1], toksB[toksB.length - 1], 'relaxed')) return true;
      if (shorter.length >= 2 && longer.length > shorter.length) {
        if (areTokensSimilar(shorter[1], longer[1], 'strict')) return true;
      }
    }

    // 2c. Nama depan & marga sama-sama typo tipis (cth: Jeams Wihantow vs James Wehantouw)
    if (areTokensSimilar(toksA[0], toksB[0], 'relaxed') && areTokensSimilar(toksA[toksA.length - 1], toksB[toksB.length - 1], 'relaxed')) {
      return true;
    }

    // 2d. Subset penuh seluruh kata dari nama lebih pendek (urutan terbalik / nama tengah dihilangkan)
    const used = new Set();
    let matchedCount = 0;
    shorter.forEach((st, idx) => {
      for (let j = 0; j < longer.length; j++) {
        if (used.has(j)) continue;
        const mode = (idx === 0 && j === 0) ? 'nickname' : 'strict';
        if (areTokensSimilar(st, longer[j], mode)) {
          used.add(j);
          matchedCount++;
          break;
        }
      }
    });
    if (matchedCount === shorter.length) return true;
  }

  return false;
}
// ==================== MODAL STATUS PENCAIRAN (KELOMPOK & KEGIATAN) ====================
function syncDisbursementModalUI() {
  const cbYes = document.getElementById('disb-check-yes');
  const cbNo = document.getElementById('disb-check-no');
  const noteWrap = document.getElementById('disb-note-wrap');
  const noteInp = document.getElementById('disb-note');
  if (!cbYes || !cbNo || !noteWrap || !noteInp) return;

  const hasStatus = cbYes.checked || cbNo.checked;
  noteWrap.classList.toggle('hidden', !hasStatus);
  if (cbYes.checked) {
    noteInp.placeholder = 'Tulis keterangan pencairan (mis: Cair tgl 16 Des 2026 / No. SP2D / sudah ditransfer)...';
  } else if (cbNo.checked) {
    noteInp.placeholder = 'Tulis keterangan tidak dicairkan (mis: Anggaran dialihkan / kegiatan tidak dibayarkan)...';
  }
}

function openGroupDisbursementModal(groupObj) {
  if (!groupObj || !groupObj.groupId) return;
  STATE.disbModalContext = {
    mode: 'group',
    groupId: groupObj.groupId,
    title: groupObj.judulSk || groupObj.nomorSk || groupObj.groupId
  };

  document.getElementById('disb-modal-subtitle').textContent = `Kelompok: ${STATE.disbModalContext.title}`;
  document.getElementById('disb-check-yes').checked = groupObj.disbursementStatus === 'dicairkan';
  document.getElementById('disb-check-no').checked = groupObj.disbursementStatus === 'tidak_dicairkan';
  document.getElementById('disb-note').value = groupObj.disbursementNote || '';
  document.getElementById('disb-apply-all-wrap').classList.remove('hidden');
  document.getElementById('disb-apply-all-reports').checked = true;
  syncDisbursementModalUI();
  document.getElementById('modal-disbursement').classList.remove('hidden');
}

window.openReportDisbursementModal = function (reportId) {
  const rep = (STATE.reportsCache || []).find(r => r.id === reportId);
  if (!rep || rep.canEdit === false) {
    return showToast('Anda tidak memiliki izin mengubah status pencairan kegiatan ini.', 'warn');
  }
  STATE.disbModalContext = {
    mode: 'reports',
    ids: [rep.id],
    title: rep.judulLaporan || rep.id
  };

  document.getElementById('disb-modal-subtitle').textContent = `Kegiatan: ${STATE.disbModalContext.title}`;
  document.getElementById('disb-check-yes').checked = rep.disbursementStatus === 'dicairkan';
  document.getElementById('disb-check-no').checked = rep.disbursementStatus === 'tidak_dicairkan';
  document.getElementById('disb-note').value = rep.disbursementNote || '';
  document.getElementById('disb-apply-all-wrap').classList.add('hidden');
  document.getElementById('disb-apply-all-reports').checked = false;
  syncDisbursementModalUI();
  document.getElementById('modal-disbursement').classList.remove('hidden');
};

function openBulkReportDisbursementModal() {
  const editableReps = Array.from(STATE.selectedReportIds)
    .map(id => (STATE.reportsCache || []).find(r => r.id === id))
    .filter(r => r && r.canEdit !== false);

  if (!editableReps.length) {
    return showToast('Pilih minimal 1 kegiatan yang dapat diubah terlebih dahulu.', 'warn');
  }

  STATE.disbModalContext = {
    mode: 'reports',
    ids: editableReps.map(r => r.id),
    title: `${editableReps.length} kegiatan terpilih`
  };

  document.getElementById('disb-modal-subtitle').textContent = `Massal: ${editableReps.length} kegiatan terpilih`;
  document.getElementById('disb-check-yes').checked = false;
  document.getElementById('disb-check-no').checked = false;
  document.getElementById('disb-note').value = '';
  document.getElementById('disb-apply-all-wrap').classList.add('hidden');
  document.getElementById('disb-apply-all-reports').checked = false;
  syncDisbursementModalUI();
  document.getElementById('modal-disbursement').classList.remove('hidden');
}

function closeDisbursementModal() {
  document.getElementById('modal-disbursement').classList.add('hidden');
  STATE.disbModalContext = null;
}

async function saveDisbursementModal() {
  const ctx = STATE.disbModalContext;
  if (!ctx) return;

  const isYes = !!document.getElementById('disb-check-yes').checked;
  const isNo = !!document.getElementById('disb-check-no').checked;
  const status = isYes ? 'dicairkan' : (isNo ? 'tidak_dicairkan' : '');
  const note = status ? document.getElementById('disb-note').value.trim() : '';

  if (status && !note) {
    document.getElementById('disb-note').focus();
    return showToast('Isi Keterangan terlebih dahulu untuk status yang dicentang.', 'warn');
  }

  setLoading(true, 'Menyimpan status pencairan...');
  try {
    if (ctx.mode === 'group') {
      const applyToReports = !!document.getElementById('disb-apply-all-reports').checked;
      const res = await apiCall('updateGroupDisbursement', {
        id: ctx.groupId,
        status,
        note,
        applyToReports
      });
      closeDisbursementModal();
      showToast(res.message || 'Status pencairan kelompok berhasil disimpan.', 'success');
    } else {
      const res = await apiCall('updateReportDisbursementBatch', {
        ids: ctx.ids,
        status,
        note
      });
      closeDisbursementModal();
      STATE.selectedReportIds.clear();
      showToast(res.message || 'Status pencairan kegiatan berhasil disimpan.', 'success');
    }
    await Promise.all([loadGroupsList(true), loadReportsList(true)]);
  } catch (err) {} finally {
    setLoading(false);
  }
}
// ==================== MODAL EDIT UNIT KERJA & URUTAN PESERTA PER KELOMPOK ====================
function collectKnownUnitNames() {
  const map = new Map();
  const add = (nm) => {
    const clean = String(nm || '').replace(/\s+/g, ' ').trim();
    const k = normKey(clean);
    if (!k || k === 'administrator pusat' || map.has(k)) return;
    map.set(k, clean);
  };
  (STATE.unitsCache || []).forEach(u => add(u.namaUnit));
  (STATE.groupsCache || []).forEach(g => {
    const cfg = g && g.participantUnitConfig;
    if (cfg && Array.isArray(cfg.unitOrder)) cfg.unitOrder.forEach(add);
    if (cfg && Array.isArray(cfg.assignments)) cfg.assignments.forEach(a => add(a && a.unitKerja));
  });
  return Array.from(map.values());
}

function findUnitAssignmentForName(rawName, cfg) {
  if (!cfg || !Array.isArray(cfg.assignments) || !cfg.assignments.length) return null;
  const exact = normKey(rawName);
  // 1. Cek cocok persis dulu
  for (let i = 0; i < cfg.assignments.length; i++) {
    const a = cfg.assignments[i];
    if (a && normKey(a.nama) === exact) return a;
  }
  // 2. Cek cocok pintar (typo / gelar / panggilan)
  for (let i = 0; i < cfg.assignments.length; i++) {
    const a = cfg.assignments[i];
    if (a && a.nama && areNamesSimilar(rawName, a.nama)) return a;
  }
  return null;
}

function openGroupUnitPesertaModal(groupObj) {
  if (!groupObj || !groupObj.groupId) {
    return showToast('Kelompok belum tersimpan di database.', 'warn');
  }

  // Kumpulkan seluruh peserta unik dari master kelompok + seluruh kegiatan dalam kelompok ini
  const namesMap = new Map();
  const pushName = (nm) => {
    const clean = String(nm || '').replace(/\s+/g, ' ').trim();
    const k = normKey(clean);
    if (!k || namesMap.has(k)) return;
    namesMap.set(k, clean);
  };

  (groupObj.masterPeserta || []).forEach(p => pushName(p && p.nama));
  (groupObj.reports || []).forEach(r => {
    const dbSets = (Array.isArray(r.daftarBayarList) && r.daftarBayarList.length)
      ? r.daftarBayarList.map(db => db.peserta || [])
      : [r.peserta || []];
    dbSets.forEach(arr => arr.forEach(p => pushName(p && p.nama)));
  });

  if (!namesMap.size) {
    return showToast('Belum ada peserta pada kelompok ini. Tambahkan peserta melalui Edit Kelompok terlebih dahulu.', 'warn');
  }

  const savedCfg = (groupObj.participantUnitConfig && typeof groupObj.participantUnitConfig === 'object')
    ? groupObj.participantUnitConfig
    : { unitOrder: [], assignments: [] };

  const unitOrder = [];
  const unitSeen = new Set();
  const addUnitOrder = (u) => {
    const clean = String(u || '').replace(/\s+/g, ' ').trim();
    const k = normKey(clean);
    if (!k || unitSeen.has(k)) return;
    unitSeen.add(k);
    unitOrder.push(clean);
  };

  (savedCfg.unitOrder || []).forEach(addUnitOrder);

  const participants = [];
  let seq = 0;
  namesMap.forEach((nama, exactKey) => {
    const hit = findUnitAssignmentForName(nama, savedCfg);
    const unitKerja = (hit && hit.unitKerja) ? String(hit.unitKerja).replace(/\s+/g, ' ').trim() : '';
    if (unitKerja) addUnitOrder(unitKerja);
    participants.push({
      id: 'gup_' + (seq++),
      nama,
      exactKey,
      unitKerja,
      orderInUnit: (hit && Number.isFinite(Number(hit.order))) ? Number(hit.order) : seq
    });
  });

  // Rapikan indeks orderInUnit per unit agar berurutan 0, 1, 2, ...
  normalizeGroupUnitOrders(participants);

  STATE.groupUnitModalState = {
    groupId: groupObj.groupId,
    groupKey: groupObj.key,
    title: groupObj.judulSk || groupObj.nomorSk || groupObj.groupId,
    unitOrder,
    participants
  };

  document.getElementById('grp-unit-modal-subtitle').textContent =
    `Kelompok: ${STATE.groupUnitModalState.title} • ${participants.length} Peserta`;

  const dl = document.getElementById('grp-unit-datalist');
  if (dl) {
    dl.innerHTML = collectKnownUnitNames().map(u => `<option value="${escapeHtml(u)}"></option>`).join('');
  }
  const newUnitInp = document.getElementById('grp-unit-new-name');
  if (newUnitInp) newUnitInp.value = '';

  renderGroupUnitModal();
  document.getElementById('modal-group-unit-peserta').classList.remove('hidden');
}

function normalizeGroupUnitOrders(participants) {
  const byUnit = new Map();
  participants.forEach(p => {
    const uk = normKey(p.unitKerja);
    if (!byUnit.has(uk)) byUnit.set(uk, []);
    byUnit.get(uk).push(p);
  });
  byUnit.forEach(list => {
    list.sort((a, b) => a.orderInUnit - b.orderInUnit);
    list.forEach((p, idx) => { p.orderInUnit = idx; });
  });
}

function closeGroupUnitPesertaModal() {
  document.getElementById('modal-group-unit-peserta').classList.add('hidden');
  STATE.groupUnitModalState = null;
}

function addUnitToGroupUnitModal() {
  const st = STATE.groupUnitModalState;
  const inp = document.getElementById('grp-unit-new-name');
  if (!st || !inp) return;
  const clean = inp.value.replace(/\s+/g, ' ').trim();
  if (!clean) return showToast('Ketik atau pilih nama Unit Kerja terlebih dahulu.', 'warn');
  if (st.unitOrder.some(u => normKey(u) === normKey(clean))) {
    inp.value = '';
    return showToast(`Unit "${clean}" sudah ada dalam daftar.`, 'info');
  }
  st.unitOrder.push(clean);
  inp.value = '';
  renderGroupUnitModal();
}

function autoFillUnitsFromOtherGroups() {
  const st = STATE.groupUnitModalState;
  if (!st) return;
  const otherGroups = (STATE.groupsCache || []).filter(g =>
    g.id !== st.groupId && g.participantUnitConfig && Array.isArray(g.participantUnitConfig.assignments) && g.participantUnitConfig.assignments.length
  );
  if (!otherGroups.length) {
    return showToast('Belum ada kelompok lain yang mengatur unit kerja peserta.', 'info');
  }

  let filled = 0;
  st.participants.forEach(p => {
    if (p.unitKerja) return;
    for (let i = 0; i < otherGroups.length; i++) {
      const cfg = otherGroups[i].participantUnitConfig;
      const hit = findUnitAssignmentForName(p.nama, cfg);
      if (hit && hit.unitKerja) {
        const cleanUnit = String(hit.unitKerja).replace(/\s+/g, ' ').trim();
        if (!st.unitOrder.some(u => normKey(u) === normKey(cleanUnit))) {
          st.unitOrder.push(cleanUnit);
        }
        const canonicalUnit = st.unitOrder.find(u => normKey(u) === normKey(cleanUnit)) || cleanUnit;
        p.unitKerja = canonicalUnit;
        p.orderInUnit = Number.isFinite(Number(hit.order)) ? Number(hit.order) : 9999;
        filled++;
        break;
      }
    }
  });

  if (filled === 0) {
    return showToast('Semua peserta sudah memiliki unit kerja atau tidak ditemukan kecocokan di kelompok lain.', 'info');
  }
  normalizeGroupUnitOrders(st.participants);
  renderGroupUnitModal();
  showToast(`Berhasil mengisi otomatis unit kerja untuk ${filled} peserta dari kelompok lain.`, 'success');
}

function renderGroupUnitModal() {
  const st = STATE.groupUnitModalState;
  if (!st) return;

  // 1. Daftar Urutan Unit Kerja
  const unitListEl = document.getElementById('grp-unit-order-list');
  unitListEl.innerHTML = '';
  if (!st.unitOrder.length) {
    unitListEl.innerHTML = '<div class="muted" style="font-size:12.5px;padding:6px 2px;">Belum ada Unit Kerja ditambahkan. Tambahkan nama Unit Kerja di atas (atau klik "Isi Otomatis dari Kelompok Lain").</div>';
  } else {
    st.unitOrder.forEach((uName, uIdx) => {
      const cnt = st.participants.filter(p => normKey(p.unitKerja) === normKey(uName)).length;
      const item = document.createElement('div');
      item.className = 'rekap-order-item';
      item.innerHTML = `
        <div class="rekap-order-item-left">
          <span class="rekap-order-num">${uIdx + 1}</span>
          <div class="rekap-order-title">🏢 ${escapeHtml(uName)} <span class="badge badge-blue" style="font-size:10.5px;margin-left:4px;">${cnt} orang</span></div>
        </div>
        <div class="inline-controls" style="gap:4px;">
          <button type="button" class="btn btn-xs btn-outline btn-u-up" ${uIdx === 0 ? 'disabled' : ''} title="Geser Unit ke Atas">↑</button>
          <button type="button" class="btn btn-xs btn-outline btn-u-dn" ${uIdx === st.unitOrder.length - 1 ? 'disabled' : ''} title="Geser Unit ke Bawah">↓</button>
          <button type="button" class="btn btn-xs btn-del btn-u-del" title="Hapus Unit (peserta dipindah ke Tanpa Unit)">✕</button>
        </div>
      `;
      item.querySelector('.btn-u-up').onclick = () => {
        if (uIdx === 0) return;
        [st.unitOrder[uIdx - 1], st.unitOrder[uIdx]] = [st.unitOrder[uIdx], st.unitOrder[uIdx - 1]];
        renderGroupUnitModal();
      };
      item.querySelector('.btn-u-dn').onclick = () => {
        if (uIdx >= st.unitOrder.length - 1) return;
        [st.unitOrder[uIdx + 1], st.unitOrder[uIdx]] = [st.unitOrder[uIdx], st.unitOrder[uIdx + 1]];
        renderGroupUnitModal();
      };
      item.querySelector('.btn-u-del').onclick = () => {
        st.unitOrder.splice(uIdx, 1);
        st.participants.forEach(p => {
          if (normKey(p.unitKerja) === normKey(uName)) p.unitKerja = '';
        });
        normalizeGroupUnitOrders(st.participants);
        renderGroupUnitModal();
      };
      unitListEl.appendChild(item);
    });
  }

  // 2. Pengelompokan & Urutan Peserta per Unit Kerja
  const container = document.getElementById('grp-unit-members-container');
  container.innerHTML = '';

  const buildUnitOptionsHtml = (selectedUnit) => {
    const selNorm = normKey(selectedUnit);
    return `<option value="">-- Tanpa Unit Kerja --</option>` +
      st.unitOrder.map(u => `<option value="${escapeHtml(u)}" ${normKey(u) === selNorm ? 'selected' : ''}>${escapeHtml(u)}</option>`).join('');
  };

  const renderPanel = (unitName, isUnassigned = false) => {
    const uNorm = isUnassigned ? '' : normKey(unitName);
    const members = st.participants
      .filter(p => (isUnassigned ? !p.unitKerja : normKey(p.unitKerja) === uNorm))
      .sort((a, b) => a.orderInUnit - b.orderInUnit);

    const panel = document.createElement('div');
    panel.className = 'unit-group-panel' + (isUnassigned ? ' unit-group-unassigned' : '');
    panel.innerHTML = `
      <div class="unit-group-panel-head">
        <span>${isUnassigned ? '📋 Belum Diatur / Tanpa Unit Kerja' : '🏢 ' + escapeHtml(unitName)}</span>
        <span class="badge ${isUnassigned ? 'badge-warn' : 'badge-green'}">${members.length} Peserta</span>
      </div>
      <div class="unit-member-list"></div>
    `;

    const listBox = panel.querySelector('.unit-member-list');
    if (!members.length) {
      listBox.innerHTML = `<div class="muted" style="font-size:12px;padding:4px 6px;">Belum ada peserta di unit ini. Pilih unit ini pada dropdown peserta di bawah.</div>`;
    } else {
      members.forEach((p, mIdx) => {
        const row = document.createElement('div');
        row.className = 'unit-member-row';
        row.innerHTML = `
          <div class="unit-member-left">
            <span class="rekap-order-num">${mIdx + 1}</span>
            <strong style="overflow-wrap:anywhere;">${escapeHtml(p.nama)}</strong>
          </div>
          <div class="inline-controls" style="gap:6px;">
            <select class="unit-member-select">${buildUnitOptionsHtml(p.unitKerja)}</select>
            <button type="button" class="btn btn-xs btn-outline btn-pm-up" ${mIdx === 0 ? 'disabled' : ''} title="Naikkan urutan di unit ini">↑</button>
            <button type="button" class="btn btn-xs btn-outline btn-pm-dn" ${mIdx === members.length - 1 ? 'disabled' : ''} title="Turunkan urutan di unit ini">↓</button>
          </div>
        `;

        row.querySelector('.unit-member-select').addEventListener('change', (e) => {
          const nextUnit = e.target.value;
          const curInTarget = st.participants.filter(x => normKey(x.unitKerja) === normKey(nextUnit));
          p.unitKerja = nextUnit;
          p.orderInUnit = curInTarget.length;
          normalizeGroupUnitOrders(st.participants);
          renderGroupUnitModal();
        });

        row.querySelector('.btn-pm-up').onclick = () => {
          if (mIdx === 0) return;
          const prev = members[mIdx - 1];
          const tmp = prev.orderInUnit;
          prev.orderInUnit = p.orderInUnit;
          p.orderInUnit = tmp;
          normalizeGroupUnitOrders(st.participants);
          renderGroupUnitModal();
        };

        row.querySelector('.btn-pm-dn').onclick = () => {
          if (mIdx >= members.length - 1) return;
          const next = members[mIdx + 1];
          const tmp = next.orderInUnit;
          next.orderInUnit = p.orderInUnit;
          p.orderInUnit = tmp;
          normalizeGroupUnitOrders(st.participants);
          renderGroupUnitModal();
        };

        listBox.appendChild(row);
      });
    }
    container.appendChild(panel);
  };

  st.unitOrder.forEach(uName => renderPanel(uName, false));
  renderPanel('', true);

  const assignedCount = st.participants.filter(p => !!p.unitKerja).length;
  const infoEl = document.getElementById('grp-unit-summary-info');
  if (infoEl) {
    infoEl.textContent = `${assignedCount} dari ${st.participants.length} peserta sudah memiliki Unit Kerja (${st.unitOrder.length} Unit Kerja)`;
  }
}

async function saveGroupUnitPesertaModal() {
  const st = STATE.groupUnitModalState;
  if (!st) return;

  normalizeGroupUnitOrders(st.participants);
  const assignments = [];
  st.unitOrder.forEach(uName => {
    const members = st.participants
      .filter(p => normKey(p.unitKerja) === normKey(uName))
      .sort((a, b) => a.orderInUnit - b.orderInUnit);
    members.forEach((p, idx) => {
      assignments.push({ nama: p.nama, unitKerja: uName, order: idx });
    });
  });
  st.participants
    .filter(p => !p.unitKerja)
    .sort((a, b) => a.orderInUnit - b.orderInUnit)
    .forEach((p, idx) => {
      assignments.push({ nama: p.nama, unitKerja: '', order: idx });
    });

  setLoading(true, 'Menyimpan Unit Kerja & Urutan Peserta...');
  try {
    const res = await apiCall('updateGroupParticipantUnits', {
      id: st.groupId,
      participantUnitConfig: {
        unitOrder: st.unitOrder,
        assignments
      }
    });
    closeGroupUnitPesertaModal();
    showToast(res.message || 'Unit kerja peserta berhasil disimpan.', 'success');
    await loadGroupsList(true);
  } catch (err) {} finally {
    setLoading(false);
  }
}

// ==================== REKAP MULTI-KELOMPOK (CLUSTERING, UNIT KERJA & URUTAN) ====================
function resolveUnitInfoForNameVariants(rawNames, selectedGroupsData) {
  const candidates = Array.isArray(rawNames) ? rawNames.filter(Boolean) : [];
  if (!candidates.length) return { unitKerja: '', orderInUnit: 999999, sourceRank: 999999 };

  // 1. Cari di kelompok yang sedang dicentang terlebih dahulu (prioritas sesuai urutan kelompok)
  for (let gi = 0; gi < selectedGroupsData.length; gi++) {
    const cfg = selectedGroupsData[gi].participantUnitConfig;
    if (!cfg || !Array.isArray(cfg.assignments) || !cfg.assignments.length) continue;
    for (let ci = 0; ci < candidates.length; ci++) {
      const hit = findUnitAssignmentForName(candidates[ci], cfg);
      if (hit && hit.unitKerja) {
        return {
          unitKerja: String(hit.unitKerja).replace(/\s+/g, ' ').trim(),
          orderInUnit: Number.isFinite(Number(hit.order)) ? Number(hit.order) : 999999,
          sourceRank: gi
        };
      }
    }
  }

  // 2. Fallback pintar: cari di kelompok lain pada tahun yang sama jika belum diatur di kelompok terpilih
  const selectedIds = new Set(selectedGroupsData.map(g => g.groupId).filter(Boolean));
  const otherGroups = (STATE.groupsCache || []).filter(g =>
    !selectedIds.has(g.id) && g.participantUnitConfig && Array.isArray(g.participantUnitConfig.assignments)
  );
  for (let oi = 0; oi < otherGroups.length; oi++) {
    const cfg = otherGroups[oi].participantUnitConfig;
    for (let ci = 0; ci < candidates.length; ci++) {
      const hit = findUnitAssignmentForName(candidates[ci], cfg);
      if (hit && hit.unitKerja) {
        return {
          unitKerja: String(hit.unitKerja).replace(/\s+/g, ' ').trim(),
          orderInUnit: Number.isFinite(Number(hit.order)) ? Number(hit.order) : 999999,
          sourceRank: selectedGroupsData.length + oi
        };
      }
    }
  }

  return { unitKerja: '', orderInUnit: 999999, sourceRank: 999999 };
}

function buildRekapNameClusters(groupsData) {
  const variantMap = new Map();
  groupsData.forEach((g, gIdx) => {
    g.payrollRows.forEach(pr => {
      const disp = String(pr.nama || '').replace(/\s+/g, ' ').trim();
      const exactKey = disp.toLowerCase();
      if (!exactKey) return;
      if (!variantMap.has(exactKey)) {
        variantMap.set(exactKey, {
          exactKey,
          rawName: disp,
          totalKotor: 0,
          totalBersih: 0,
          groupSet: new Set()
        });
      }
      const v = variantMap.get(exactKey);
      v.totalKotor += Number(pr.kotor || 0);
      v.totalBersih += Number(pr.bersih || 0);
      v.groupSet.add(gIdx);
    });
  });

  const variants = Array.from(variantMap.values());
  const n = variants.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (areNamesSimilar(variants[i].rawName, variants[j].rawName)) {
        union(i, j);
      }
    }
  }

  const clusterGroups = new Map();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    if (!clusterGroups.has(root)) clusterGroups.set(root, []);
    clusterGroups.get(root).push(variants[i]);
  }

  const clusters = [];
  let idx = 0;
  clusterGroups.forEach(list => {
    const sortedPref = list.slice().sort((a, b) => {
      if (b.groupSet.size !== a.groupSet.size) return b.groupSet.size - a.groupSet.size;
      return b.rawName.length - a.rawName.length;
    });
    clusters.push({
      id: 'cl_' + (idx++),
      isDuplicateGroup: list.length > 1,
      merge: true,
      selectedName: sortedPref[0].rawName,
      variants: list
    });
  });

  return clusters;
}

function buildCombinedRekapUnitOrder(groupsData, clusters) {
  const unitOrder = [];
  const seen = new Set();
  const addU = (u) => {
    const clean = String(u || '').replace(/\s+/g, ' ').trim();
    const k = normKey(clean);
    if (!k || seen.has(k)) return;
    seen.add(k);
    unitOrder.push(clean);
  };

  // Urutan unit dari kelompok-kelompok yang dicentang
  groupsData.forEach(g => {
    const cfg = g.participantUnitConfig;
    if (cfg && Array.isArray(cfg.unitOrder)) cfg.unitOrder.forEach(addU);
  });

  // Tambahkan unit yang muncul pada peserta (termasuk fallback dari kelompok lain)
  clusters.forEach(cl => {
    const info = resolveUnitInfoForNameVariants(cl.variants.map(v => v.rawName), groupsData);
    if (info.unitKerja) addU(info.unitKerja);
    cl.variants.forEach(v => {
      const vInfo = resolveUnitInfoForNameVariants([v.rawName], groupsData);
      if (vInfo.unitKerja) addU(vInfo.unitKerja);
    });
  });

  return unitOrder;
}

function openMultiGroupRekapModal(preferredFormat = 'excel') {
  const allGroups = buildReportGroupsSummary();
  const checkedGroups = allGroups.filter(g => STATE.selectedReportGroupKeys.has(g.key));

  if (!checkedGroups.length) {
    return showToast('Centang minimal 1 kelompok kegiatan terlebih dahulu.', 'warn');
  }

  const groupsData = checkedGroups.map(g => {
    const payrollRows = g.reports.length ? computePayrollRows(g.reports, true, g.masterPeserta || []) : [];
    const byExactName = new Map();
    payrollRows.forEach(pr => {
      const k = String(pr.nama || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (!k) return;
      const cur = byExactName.get(k) || { kotor: 0, bersih: 0 };
      cur.kotor += Number(pr.kotor || 0);
      cur.bersih += Number(pr.bersih || 0);
      byExactName.set(k, cur);
    });
    return {
      key: g.key,
      groupId: g.groupId,
      title: g.judulSk || g.nomorSk || '(Tanpa Judul Kelompok)',
      nomorSk: g.nomorSk || '-',
      reportCount: g.reports.length,
      participantUnitConfig: g.participantUnitConfig || null,
      payrollRows,
      byExactName
    };
  });

  const clusters = buildRekapNameClusters(groupsData);
  if (!clusters.length) {
    return showToast('Belum ada data peserta pada kelompok yang dicentang.', 'warn');
  }

  const unitOrder = buildCombinedRekapUnitOrder(groupsData, clusters);

  STATE.rekapModalState = {
    preferredFormat,
    groups: groupsData,
    clusters,
    unitOrder,
    orderedRowIds: []
  };

  rebuildRekapRowOrder(true);
  renderRekapModalAll();
  document.getElementById('modal-rekap-kelompok').classList.remove('hidden');
}

function closeMultiGroupRekapModal() {
  document.getElementById('modal-rekap-kelompok').classList.add('hidden');
  STATE.rekapModalState = null;
}

function computeRekapRowsMap() {
  const st = STATE.rekapModalState;
  if (!st) return new Map();
  const map = new Map();
  let origSeq = 0;

  st.clusters.forEach(cl => {
    if (cl.merge || cl.variants.length === 1) {
      const exactKeys = cl.variants.map(v => v.exactKey);
      let totK = 0, totB = 0;
      const perGroup = st.groups.map(g => {
        let gk = 0, gb = 0;
        exactKeys.forEach(ek => {
          const hit = g.byExactName.get(ek);
          if (hit) { gk += hit.kotor; gb += hit.bersih; }
        });
        totK += gk;
        totB += gb;
        return { kotor: gk, bersih: gb };
      });
      const uInfo = resolveUnitInfoForNameVariants(cl.variants.map(v => v.rawName), st.groups);
      map.set(cl.id, {
        rowId: cl.id,
        name: cl.selectedName,
        perGroup,
        totalKotor: totK,
        totalBersih: totB,
        mergedCount: cl.variants.length,
        unitKerja: uInfo.unitKerja,
        orderInUnit: uInfo.orderInUnit,
        unitSourceRank: uInfo.sourceRank,
        origIdx: origSeq++
      });
    } else {
      cl.variants.forEach((v, vi) => {
        const rid = `${cl.id}__${vi}`;
        let totK = 0, totB = 0;
        const perGroup = st.groups.map(g => {
          const hit = g.byExactName.get(v.exactKey);
          const gk = hit ? hit.kotor : 0;
          const gb = hit ? hit.bersih : 0;
          totK += gk;
          totB += gb;
          return { kotor: gk, bersih: gb };
        });
        const uInfo = resolveUnitInfoForNameVariants([v.rawName], st.groups);
        map.set(rid, {
          rowId: rid,
          name: v.rawName,
          perGroup,
          totalKotor: totK,
          totalBersih: totB,
          mergedCount: 1,
          unitKerja: uInfo.unitKerja,
          orderInUnit: uInfo.orderInUnit,
          unitSourceRank: uInfo.sourceRank,
          origIdx: origSeq++
        });
      });
    }
  });

  return map;
}

function rebuildRekapRowOrder(resetOrder = false) {
  const st = STATE.rekapModalState;
  if (!st) return;
  const rowsMap = computeRekapRowsMap();
  const validIds = Array.from(rowsMap.keys());

  if (resetOrder || !st.orderedRowIds.length) {
    st.orderedRowIds = validIds;
    return;
  }

  const kept = st.orderedRowIds.filter(id => rowsMap.has(id));
  const keptSet = new Set(kept);
  validIds.forEach(id => {
    if (!keptSet.has(id)) kept.push(id);
  });
  st.orderedRowIds = kept;
}

function renderRekapModalAll() {
  const st = STATE.rekapModalState;
  if (!st) return;

  const dupClusters = st.clusters.filter(c => c.isDuplicateGroup);
  document.getElementById('rekap-modal-subtitle').textContent =
    `${st.groups.length} Kelompok terpilih` +
    (dupClusters.length ? ` • ${dupClusters.length} grup nama mirip terdeteksi` : ' • Tidak ada nama mirip/ganda');

  renderRekapDuplicatesSection();
  renderRekapGroupsOrder();
  renderRekapUnitsOrder();
  renderRekapNamesOrder();
}

function renderRekapDuplicatesSection() {
  const st = STATE.rekapModalState;
  const sec = document.getElementById('rekap-duplicates-section');
  const listEl = document.getElementById('rekap-duplicates-list');
  const titleEl = document.getElementById('rekap-dup-alert-title');
  if (!st || !sec || !listEl) return;

  const dupClusters = st.clusters.filter(c => c.isDuplicateGroup);
  if (!dupClusters.length) {
    sec.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }

  sec.classList.remove('hidden');
  titleEl.textContent = `Terdeteksi ${dupClusters.length} grup nama yang mirip / berbeda penulisan!`;
  listEl.innerHTML = '';

  dupClusters.forEach((cl, idx) => {
    const card = document.createElement('div');
    card.className = 'rekap-dup-card';
    card.innerHTML = `
      <div class="rekap-dup-head">
        <strong>Grup Nama Mirip #${idx + 1} (${cl.variants.length} variasi ditemukan)</strong>
        <label class="group-check-label" style="font-size:12px;">
          <input type="checkbox" class="bulk-checkbox dup-merge-cb" ${cl.merge ? 'checked' : ''}>
          <span>Gabungkan menjadi 1 baris</span>
        </label>
      </div>
      <div class="rekap-variant-list ${cl.merge ? '' : 'hidden'}"></div>
    `;

    const varWrap = card.querySelector('.rekap-variant-list');
    cl.variants.forEach(v => {
      const lbl = document.createElement('label');
      lbl.className = 'rekap-variant-opt';
      lbl.innerHTML = `
        <input type="radio" name="rekap_pick_${escapeHtml(cl.id)}" value="${escapeHtml(v.rawName)}" ${cl.selectedName === v.rawName ? 'checked' : ''}>
        <span>${escapeHtml(v.rawName)} <small class="muted">(${v.groupSet.size} klp)</small></span>
      `;
      lbl.querySelector('input').addEventListener('change', () => {
        cl.selectedName = v.rawName;
        renderRekapNamesOrder();
      });
      varWrap.appendChild(lbl);
    });

    card.querySelector('.dup-merge-cb').addEventListener('change', (e) => {
      cl.merge = e.target.checked;
      varWrap.classList.toggle('hidden', !cl.merge);
      rebuildRekapRowOrder(false);
      renderRekapNamesOrder();
    });

    listEl.appendChild(card);
  });
}

function renderRekapGroupsOrder() {
  const st = STATE.rekapModalState;
  const box = document.getElementById('rekap-groups-order-list');
  if (!st || !box) return;
  box.innerHTML = '';

  st.groups.forEach((g, idx) => {
    const row = document.createElement('div');
    row.className = 'rekap-order-item';
    row.innerHTML = `
      <div class="rekap-order-item-left">
        <span class="rekap-order-num">${idx + 1}</span>
        <div>
          <div class="rekap-order-title">${escapeHtml(g.title)}</div>
          <small class="muted">SK: ${escapeHtml(g.nomorSk)} • ${g.reportCount} kegiatan</small>
        </div>
      </div>
      <div class="inline-controls" style="gap:4px;">
        <button type="button" class="btn btn-xs btn-outline btn-grp-up" ${idx === 0 ? 'disabled' : ''} title="Geser ke Kiri / Atas">↑</button>
        <button type="button" class="btn btn-xs btn-outline btn-grp-dn" ${idx === st.groups.length - 1 ? 'disabled' : ''} title="Geser ke Kanan / Bawah">↓</button>
      </div>
    `;
    row.querySelector('.btn-grp-up').onclick = () => {
      if (idx === 0) return;
      [st.groups[idx - 1], st.groups[idx]] = [st.groups[idx], st.groups[idx - 1]];
      renderRekapGroupsOrder();
      renderRekapNamesOrder();
    };
    row.querySelector('.btn-grp-dn').onclick = () => {
      if (idx >= st.groups.length - 1) return;
      [st.groups[idx + 1], st.groups[idx]] = [st.groups[idx], st.groups[idx + 1]];
      renderRekapGroupsOrder();
      renderRekapNamesOrder();
    };
    box.appendChild(row);
  });
}

function renderRekapUnitsOrder() {
  const st = STATE.rekapModalState;
  const sec = document.getElementById('rekap-units-order-section');
  const box = document.getElementById('rekap-units-order-list');
  if (!st || !sec || !box) return;

  const rowsMap = computeRekapRowsMap();
  const activeUnits = (st.unitOrder || []).filter(u => {
    const uk = normKey(u);
    let hasMember = false;
    rowsMap.forEach(r => { if (normKey(r.unitKerja) === uk) hasMember = true; });
    return hasMember;
  });

  if (!activeUnits.length) {
    sec.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  // Pastikan st.unitOrder hanya menjaga unit aktif di bagian atas
  st.unitOrder = activeUnits;
  sec.classList.remove('hidden');
  box.innerHTML = '';

  activeUnits.forEach((uName, uIdx) => {
    let memberCnt = 0;
    rowsMap.forEach(r => { if (normKey(r.unitKerja) === normKey(uName)) memberCnt++; });

    const row = document.createElement('div');
    row.className = 'rekap-order-item';
    row.innerHTML = `
      <div class="rekap-order-item-left">
        <span class="rekap-order-num">${uIdx + 1}</span>
        <div class="rekap-order-title">🏢 ${escapeHtml(uName)} <small class="muted">(${memberCnt} orang)</small></div>
      </div>
      <div class="inline-controls" style="gap:4px;">
        <button type="button" class="btn btn-xs btn-outline btn-ru-up" ${uIdx === 0 ? 'disabled' : ''} title="Geser Unit ke Atas">↑</button>
        <button type="button" class="btn btn-xs btn-outline btn-ru-dn" ${uIdx === activeUnits.length - 1 ? 'disabled' : ''} title="Geser Unit ke Bawah">↓</button>
      </div>
    `;
    row.querySelector('.btn-ru-up').onclick = () => {
      if (uIdx === 0) return;
      [st.unitOrder[uIdx - 1], st.unitOrder[uIdx]] = [st.unitOrder[uIdx], st.unitOrder[uIdx - 1]];
      renderRekapUnitsOrder();
    };
    row.querySelector('.btn-ru-dn').onclick = () => {
      if (uIdx >= st.unitOrder.length - 1) return;
      [st.unitOrder[uIdx + 1], st.unitOrder[uIdx]] = [st.unitOrder[uIdx], st.unitOrder[uIdx + 1]];
      renderRekapUnitsOrder();
    };
    box.appendChild(row);
  });
}

function renderRekapNamesOrder() {
  const st = STATE.rekapModalState;
  const box = document.getElementById('rekap-names-order-list');
  const cntEl = document.getElementById('rekap-names-count');
  const sumEl = document.getElementById('rekap-summary-info');
  if (!st || !box) return;

  const rowsMap = computeRekapRowsMap();
  const rows = st.orderedRowIds.map(id => rowsMap.get(id)).filter(Boolean);

  if (cntEl) cntEl.textContent = String(rows.length);
  const grandKotor = rows.reduce((a, r) => a + r.totalKotor, 0);
  const grandBersih = rows.reduce((a, r) => a + r.totalBersih, 0);
  if (sumEl) {
    sumEl.textContent = `${rows.length} Orang × ${st.groups.length} Kelompok • Total Kotor: Rp ${formatRupiah(grandKotor)} | Bersih: Rp ${formatRupiah(grandBersih)}`;
  }

  box.innerHTML = '';
  rows.forEach((r, idx) => {
    const item = document.createElement('div');
    item.className = 'rekap-order-item';
    const mergeTag = r.mergedCount > 1 ? ` <span class="badge badge-green" style="font-size:10px;">Gabungan ${r.mergedCount}</span>` : '';
    const unitTag = r.unitKerja ? `<span class="rekap-unit-tag" title="Hanya tampilan panduan urutan, tidak tercetak">🏢 ${escapeHtml(r.unitKerja)}</span>` : '';
    item.innerHTML = `
      <div class="rekap-order-item-left">
        <span class="rekap-order-num">${idx + 1}</span>
        <div class="rekap-order-title">${escapeHtml(r.name)}${mergeTag}${unitTag}</div>
      </div>
      <div class="inline-controls" style="gap:8px;">
        <span class="rekap-order-meta">Kotor: <b>Rp ${formatRupiah(r.totalKotor)}</b> • Bersih: <b>Rp ${formatRupiah(r.totalBersih)}</b></span>
        <div class="inline-controls" style="gap:4px;">
          <button type="button" class="btn btn-xs btn-outline btn-nm-up" ${idx === 0 ? 'disabled' : ''} title="Geser ke Atas">↑</button>
          <button type="button" class="btn btn-xs btn-outline btn-nm-dn" ${idx === rows.length - 1 ? 'disabled' : ''} title="Geser ke Bawah">↓</button>
        </div>
      </div>
    `;
    item.querySelector('.btn-nm-up').onclick = () => {
      if (idx === 0) return;
      [st.orderedRowIds[idx - 1], st.orderedRowIds[idx]] = [st.orderedRowIds[idx], st.orderedRowIds[idx - 1]];
      renderRekapNamesOrder();
    };
    item.querySelector('.btn-nm-dn').onclick = () => {
      if (idx >= rows.length - 1) return;
      [st.orderedRowIds[idx + 1], st.orderedRowIds[idx]] = [st.orderedRowIds[idx], st.orderedRowIds[idx + 1]];
      renderRekapNamesOrder();
    };
    box.appendChild(item);
  });
}

function sortRekapNames(mode) {
  const st = STATE.rekapModalState;
  if (!st) return;
  const rowsMap = computeRekapRowsMap();
  if (mode === 'orig') {
    rebuildRekapRowOrder(true);
  } else if (mode === 'az') {
    st.orderedRowIds.sort((a, b) => {
      const ra = rowsMap.get(a), rb = rowsMap.get(b);
      return String(ra ? ra.name : '').localeCompare(String(rb ? rb.name : ''), 'id');
    });
  } else if (mode === 'total') {
    st.orderedRowIds.sort((a, b) => {
      const ra = rowsMap.get(a), rb = rowsMap.get(b);
      return Number(rb ? rb.totalBersih : 0) - Number(ra ? ra.totalBersih : 0);
    });
  } else if (mode === 'unit') {
    const unitIdxMap = new Map();
    (st.unitOrder || []).forEach((u, i) => unitIdxMap.set(normKey(u), i));
    const hasAnyUnit = Array.from(rowsMap.values()).some(r => !!r.unitKerja);
    if (!hasAnyUnit) {
      return showToast('Belum ada peserta yang diatur Unit Kerjanya. Atur lewat tombol "🏢 Unit Peserta" di kelompok terlebih dahulu.', 'warn');
    }
    st.orderedRowIds.sort((a, b) => {
      const ra = rowsMap.get(a), rb = rowsMap.get(b);
      const ua = (ra && ra.unitKerja && unitIdxMap.has(normKey(ra.unitKerja))) ? unitIdxMap.get(normKey(ra.unitKerja)) : 999999;
      const ub = (rb && rb.unitKerja && unitIdxMap.has(normKey(rb.unitKerja))) ? unitIdxMap.get(normKey(rb.unitKerja)) : 999999;
      if (ua !== ub) return ua - ub;
      const oa = ra ? Number(ra.orderInUnit) : 999999;
      const ob = rb ? Number(rb.orderInUnit) : 999999;
      if (oa !== ob) return oa - ob;
      const sa = ra ? Number(ra.unitSourceRank) : 999999;
      const sb = rb ? Number(rb.unitSourceRank) : 999999;
      if (sa !== sb) return sa - sb;
      return (ra ? ra.origIdx : 0) - (rb ? rb.origIdx : 0);
    });
    showToast('Daftar nama diurutkan berdasarkan Unit Kerja & urutan nama di tiap unit. Anda tetap dapat menggeser ↑↓ per peserta.', 'success');
  }
  renderRekapNamesOrder();
}
function colNumToExcelLetter(colNum) {
  let s = '';
  let n = colNum;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

async function executeMultiGroupRekapExport(format) {
  const st = STATE.rekapModalState;
  if (!st) return;
  const rowsMap = computeRekapRowsMap();
  const finalRows = st.orderedRowIds.map(id => rowsMap.get(id)).filter(Boolean);
  if (!finalRows.length) return showToast('Tidak ada data peserta untuk dicetak.', 'warn');

  const exportData = {
    groups: st.groups,
    rows: finalRows
  };

  setLoading(true, `Menyusun Rekap Multi-Kelompok (${format.toUpperCase()})...`);
  try {
    if (format === 'excel') await generateMultiGroupRekapExcel(exportData);
    else generateMultiGroupRekapPDF(exportData);

    await logClientActivity(
      'CETAK_REKAP_KELOMPOK',
      'KELOMPOK',
      '',
      `${st.groups.length} Kelompok (${finalRows.length} Peserta)`,
      `Cetak Rekap Multi-Kelompok format ${format.toUpperCase()}`
    );
    showToast(`Rekap ${st.groups.length} kelompok berhasil dicetak ke ${format.toUpperCase()}!`, 'success');
  } catch (err) {
    showToast('Gagal mencetak Rekap Kelompok: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

async function generateMultiGroupRekapExcel(exportData) {
  if (!window.ExcelJS) throw new Error('Library Excel belum termuat.');
  const { groups, rows } = exportData;
  const K = groups.length;
  const totalCols = 1 + K * 2 + 2;
  const totKotorCol = 2 + K * 2;
  const totBersihCol = 3 + K * 2;
  const lastColLetter = colNumToExcelLetter(totalCols);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Rekap Kegiatan', {
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '1:3',
      margins: { left: 0.35, right: 0.35, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 }
    }
  });

  const thin = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
  const blueFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB4C6E7' } };
  const rpFmt = '_-"Rp"* #,##0_-;\\-"Rp"* #,##0_-;_-"Rp"* "-"_-;_-@_-';

  const colDefs = [{ width: 37 }];
  for (let i = 0; i < K; i++) {
    colDefs.push({ width: 16.5 }, { width: 16.5 });
  }
  colDefs.push({ width: 18 }, { width: 19.5 });
  ws.columns = colDefs;

  ws.mergeCells('A1:A3');
  ws.mergeCells(`B1:${lastColLetter}1`);
  ws.getCell('A1').value = 'NAMA';
  ws.getCell('B1').value = 'KEGIATAN';

  ws.getRow(1).height = 24;
  ws.getRow(2).height = 46;
  ws.getRow(3).height = 30;

  groups.forEach((g, gi) => {
    const c1 = 2 + gi * 2;
    const c2 = c1 + 1;
    ws.mergeCells(2, c1, 2, c2);
    ws.getCell(2, c1).value = g.title;
    ws.getCell(3, c1).value = 'JUMLAH KOTOR';
    ws.getCell(3, c2).value = 'JUMLAH BERSIH';
  });

  ws.mergeCells(2, totKotorCol, 2, totBersihCol);
  ws.getCell(2, totKotorCol).value = 'TOTAL';
  ws.getCell(3, totKotorCol).value = 'JUMLAH KOTOR';
  ws.getCell(3, totBersihCol).value = 'JUMLAH BERSIH';

  for (let r = 1; r <= 3; r++) {
    for (let c = 1; c <= totalCols; c++) {
      const cell = ws.getCell(r, c);
      cell.font = { name: 'Times New Roman', size: 11, bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = thin;
      if (r >= 2 && c >= totKotorCol) {
        cell.fill = blueFill;
      }
    }
  }

  const startRow = 4;
  const colSums = new Array(totalCols + 1).fill(0);

  rows.forEach((rowObj, ri) => {
    const rn = startRow + ri;
    const row = ws.getRow(rn);
    row.height = 22;

    const cName = row.getCell(1);
    cName.value = rowObj.name;
    cName.font = { name: 'Times New Roman', size: 12, bold: false };
    cName.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    cName.border = thin;

    const kotorRefs = [];
    const bersihRefs = [];

    groups.forEach((_, gi) => {
      const c1 = 2 + gi * 2;
      const c2 = c1 + 1;
      const valK = Number((rowObj.perGroup[gi] && rowObj.perGroup[gi].kotor) || 0);
      const valB = Number((rowObj.perGroup[gi] && rowObj.perGroup[gi].bersih) || 0);

      colSums[c1] += valK;
      colSums[c2] += valB;

      const cellK = row.getCell(c1);
      cellK.value = valK;
      cellK.font = { name: 'Times New Roman', size: 11, bold: false };
      cellK.alignment = { vertical: 'middle' };
      cellK.numFmt = rpFmt;
      cellK.border = thin;

      const cellB = row.getCell(c2);
      cellB.value = valB;
      cellB.font = { name: 'Times New Roman', size: 11, bold: false };
      cellB.alignment = { vertical: 'middle' };
      cellB.numFmt = rpFmt;
      cellB.border = thin;

      kotorRefs.push(`${colNumToExcelLetter(c1)}${rn}`);
      bersihRefs.push(`${colNumToExcelLetter(c2)}${rn}`);
    });

    colSums[totKotorCol] += rowObj.totalKotor;
    colSums[totBersihCol] += rowObj.totalBersih;

    const cellTotK = row.getCell(totKotorCol);
    cellTotK.value = { formula: kotorRefs.join('+'), result: rowObj.totalKotor };
    cellTotK.font = { name: 'Times New Roman', size: 11, bold: true };
    cellTotK.alignment = { vertical: 'middle' };
    cellTotK.fill = blueFill;
    cellTotK.numFmt = rpFmt;
    cellTotK.border = thin;

    const cellTotB = row.getCell(totBersihCol);
    cellTotB.value = { formula: bersihRefs.join('+'), result: rowObj.totalBersih };
    cellTotB.font = { name: 'Times New Roman', size: 11, bold: true };
    cellTotB.alignment = { vertical: 'middle' };
    cellTotB.fill = blueFill;
    cellTotB.numFmt = rpFmt;
    cellTotB.border = thin;
  });

  const lastDataRow = startRow + rows.length - 1;
  const totalRowNum = lastDataRow + 1;
  const totRow = ws.getRow(totalRowNum);
  totRow.height = 24;

  const totLblCell = totRow.getCell(1);
  totLblCell.value = 'TOTAL';
  totLblCell.font = { name: 'Times New Roman', size: 12, bold: true };
  totLblCell.alignment = { horizontal: 'left', vertical: 'middle' };
  totLblCell.fill = blueFill;
  totLblCell.border = thin;

  for (let c = 2; c <= totalCols; c++) {
    const colL = colNumToExcelLetter(c);
    const cell = totRow.getCell(c);
    cell.value = { formula: `SUM(${colL}${startRow}:${colL}${lastDataRow})`, result: colSums[c] };
    cell.font = { name: 'Times New Roman', size: 12, bold: true, italic: true };
    cell.alignment = { vertical: 'middle' };
    cell.fill = blueFill;
    cell.numFmt = rpFmt;
    cell.border = thin;
  }

  const buf = await wb.xlsx.writeBuffer();
  const stamp = normalizeIsoDate(new Date()) || STATE.selectedYear;
  downloadBlob(
    new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `Rekap_Kegiatan_${K}_Kelompok_${stamp}.xlsx`
  );
}

function generateMultiGroupRekapPDF(exportData) {
  const { jsPDF } = window.jspdf;
  const { groups, rows } = exportData;
  const K = groups.length;
  const totalCols = 1 + K * 2 + 2;
  const blueRgb = [180, 198, 231];

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const mL = 10, mR = 10;
  const tableW = 297 - mL - mR;

  let fontSize = 8.5;
  let cellPad = 1.8;
  if (K >= 9) { fontSize = 5.6; cellPad = 1.0; }
  else if (K >= 7) { fontSize = 6.3; cellPad = 1.2; }
  else if (K >= 5) { fontSize = 7.2; cellPad = 1.4; }
  else if (K >= 4) { fontSize = 7.8; cellPad = 1.6; }

  const fmtRpPdf = (val) => (Number(val || 0) > 0 ? `Rp ${formatRupiah(val)}` : 'Rp -');

  const headRow1 = [
    { content: 'NAMA', rowSpan: 3, styles: { halign: 'center', valign: 'middle', fontStyle: 'bold', fillColor: [255, 255, 255] } },
    { content: 'KEGIATAN', colSpan: K * 2 + 2, styles: { halign: 'center', valign: 'middle', fontStyle: 'bold', fillColor: [255, 255, 255] } }
  ];

  const headRow2 = [];
  const headRow3 = [];
  groups.forEach(g => {
    headRow2.push({ content: g.title, colSpan: 2, styles: { halign: 'center', valign: 'middle', fontStyle: 'bold', fillColor: [255, 255, 255] } });
    headRow3.push({ content: 'JUMLAH KOTOR', styles: { halign: 'center', valign: 'middle', fontStyle: 'bold', fillColor: [255, 255, 255] } });
    headRow3.push({ content: 'JUMLAH BERSIH', styles: { halign: 'center', valign: 'middle', fontStyle: 'bold', fillColor: [255, 255, 255] } });
  });

  headRow2.push({ content: 'TOTAL', colSpan: 2, styles: { halign: 'center', valign: 'middle', fontStyle: 'bold', fillColor: blueRgb } });
  headRow3.push({ content: 'JUMLAH KOTOR', styles: { halign: 'center', valign: 'middle', fontStyle: 'bold', fillColor: blueRgb } });
  headRow3.push({ content: 'JUMLAH BERSIH', styles: { halign: 'center', valign: 'middle', fontStyle: 'bold', fillColor: blueRgb } });

  const colSums = new Array(totalCols).fill(0);
  const body = [];

  rows.forEach(rowObj => {
    const tr = [
      { content: rowObj.name, styles: { halign: 'left', valign: 'middle', fontStyle: 'normal' } }
    ];
    groups.forEach((_, gi) => {
      const valK = Number((rowObj.perGroup[gi] && rowObj.perGroup[gi].kotor) || 0);
      const valB = Number((rowObj.perGroup[gi] && rowObj.perGroup[gi].bersih) || 0);
      const c1 = 1 + gi * 2;
      const c2 = c1 + 1;
      colSums[c1] += valK;
      colSums[c2] += valB;
      tr.push({ content: fmtRpPdf(valK), styles: { halign: 'right', valign: 'middle' } });
      tr.push({ content: fmtRpPdf(valB), styles: { halign: 'right', valign: 'middle' } });
    });

    const totKIdx = 1 + K * 2;
    const totBIdx = totKIdx + 1;
    colSums[totKIdx] += rowObj.totalKotor;
    colSums[totBIdx] += rowObj.totalBersih;

    tr.push({ content: fmtRpPdf(rowObj.totalKotor), styles: { halign: 'right', valign: 'middle', fontStyle: 'bold', fillColor: blueRgb } });
    tr.push({ content: fmtRpPdf(rowObj.totalBersih), styles: { halign: 'right', valign: 'middle', fontStyle: 'bold', fillColor: blueRgb } });
    body.push(tr);
  });

  const totalTr = [
    { content: 'TOTAL', styles: { halign: 'left', valign: 'middle', fontStyle: 'bold', fillColor: blueRgb } }
  ];
  for (let c = 1; c < totalCols; c++) {
    totalTr.push({
      content: fmtRpPdf(colSums[c]),
      styles: { halign: 'right', valign: 'middle', fontStyle: 'bolditalic', fillColor: blueRgb }
    });
  }
  body.push(totalTr);

  const nameColW = Math.max(36, Math.min(62, tableW * (K >= 7 ? 0.17 : 0.22)));
  const numColsCount = totalCols - 1;
  const numColW = (tableW - nameColW) / numColsCount;
  const columnStyles = { 0: { cellWidth: nameColW } };
  for (let c = 1; c < totalCols; c++) {
    columnStyles[c] = { cellWidth: numColW };
  }

  doc.autoTable({
    startY: 10,
    showHead: 'everyPage',
    head: [headRow1, headRow2, headRow3],
    body,
    theme: 'grid',
    tableWidth: tableW,
    styles: {
      font: 'times',
      fontSize,
      cellPadding: cellPad,
      textColor: 15,
      lineColor: 40,
      lineWidth: 0.22,
      overflow: 'linebreak'
    },
    columnStyles,
    margin: { top: 10, left: mL, right: mR, bottom: 10 }
  });

  const stamp = normalizeIsoDate(new Date()) || STATE.selectedYear;
  doc.save(`Rekap_Kegiatan_${K}_Kelompok_${stamp}.pdf`);
}
// ==================== ADMIN KELOLA USER & GANTI PASSWORD ====================
async function loadUsersList(silent = false) {
  if (!silent) setLoading(true, 'Memuat daftar akun...');
  try {
    const res = await apiCall('getUsers', {}, silent);
    STATE.usersCache = res.users || [];
    const tbody = document.getElementById('users-tbody');
    tbody.innerHTML = '';
    STATE.usersCache.forEach(u => {
      const tr = document.createElement('tr');
      const isActive = u.status === 'active';
      const unitDisplay = (u.role === 'admin' || normKey(u.unitKerja) === 'administrator pusat') ? '-' : (u.unitKerja || '-');
      tr.innerHTML = `
        <td><b>${escapeHtml(u.username)}</b></td>
        <td>${escapeHtml(u.namaLengkap)}</td>
        <td>${escapeHtml(unitDisplay)}</td>
        <td><span class="badge badge-blue">${escapeHtml(u.role)}</span></td>
        <td><span class="badge ${isActive ? 'badge-green' : 'badge-red'}">${isActive ? 'Aktif' : 'Nonaktif'}</span></td>
        <td>
          <div class="action-stack">
            <button type="button" class="btn btn-xs btn-warn" onclick="adminResetPassword('${u.username}')">Reset 123456</button>
            ${u.username !== 'eric' ? `<button type="button" class="btn btn-xs ${isActive ? 'btn-danger' : 'btn-success'}" onclick="adminToggleUser('${u.username}')">${isActive ? 'Nonaktifkan' : 'Aktifkan'}</button>` : ''}
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    });
    renderSharePanels();
  } catch (e) {} finally {
    if (!silent) setLoading(false);
  }
}

window.adminResetPassword = async function (username) {
  if (!confirm(`Reset password user "${username}" menjadi 123456?`)) return;
  setLoading(true, 'Mereset password...');
  try {
    const res = await apiCall('resetPassword', { username });
    showToast(res.message, 'success');
  } catch (e) {} finally { setLoading(false); }
};

window.adminToggleUser = async function (username) {
  setLoading(true, 'Mengubah status akun...');
  try {
    const res = await apiCall('toggleUserStatus', { username });
    showToast(res.message, 'success');
    await loadUsersList(true);
  } catch (e) {} finally { setLoading(false); }
};

// ==================== ADMIN LOG AKTIVITAS ====================
const LOG_ACTION_META = {
  LOGIN: { label: 'Login', badge: 'badge-green', cat: 'AUTH' },
  LOGOUT: { label: 'Logout', badge: 'badge-warn', cat: 'AUTH' },
  GANTI_PASSWORD: { label: 'Ganti Password', badge: 'badge-warn', cat: 'AUTH' },
  BUAT_KELOMPOK: { label: 'Buat Kelompok', badge: 'badge-green', cat: 'KELOMPOK' },
  EDIT_KELOMPOK: { label: 'Edit Kelompok', badge: 'badge-blue', cat: 'KELOMPOK' },
  HAPUS_KELOMPOK: { label: 'Hapus Kelompok', badge: 'badge-red', cat: 'KELOMPOK' },
   KUNCI_KELOMPOK: { label: 'Kunci Kelompok', badge: 'badge-warn', cat: 'KELOMPOK' },
BUKA_KUNCI_KELOMPOK: { label: 'Buka Kunci Kelompok', badge: 'badge-blue', cat: 'KELOMPOK' },
  EDIT_PESERTA_MATRIKS: { label: 'Edit Peserta Kelompok', badge: 'badge-blue', cat: 'KELOMPOK' },
   SINKRON_DATA_SK: { label: 'Sinkron Data SK', badge: 'badge-blue', cat: 'KELOMPOK' },
  BUAT_LAPORAN: { label: 'Buat Laporan', badge: 'badge-green', cat: 'LAPORAN' },
  EDIT_LAPORAN: { label: 'Edit Laporan', badge: 'badge-blue', cat: 'LAPORAN' },
  IMPORT_PDF: { label: 'Import PDF Batch', badge: 'badge-green', cat: 'LAPORAN' },
  IMPORT_EXCEL: { label: 'Import Excel Batch', badge: 'badge-green', cat: 'LAPORAN' },
  KUNCI_EDIT: { label: 'Kunci Edit', badge: 'badge-warn', cat: 'LAPORAN' },
  BUKA_KUNCI_EDIT: { label: 'Buka Kunci Edit', badge: 'badge-blue', cat: 'LAPORAN' },
  KUNCI_EDIT_MASSAL: { label: 'Kunci Edit Massal', badge: 'badge-warn', cat: 'LAPORAN' },
  BUKA_KUNCI_EDIT_MASSAL: { label: 'Buka Kunci Massal', badge: 'badge-blue', cat: 'LAPORAN' },
   ATUR_AKSES_LIHAT: { label: 'Atur Akses Lihat', badge: 'badge-blue', cat: 'LAPORAN' },
   HILANGKAN_SK_LAPORAN: { label: 'Hilangkan SK', badge: 'badge-warn', cat: 'LAPORAN' },
  HAPUS_LAPORAN: { label: 'Hapus Laporan', badge: 'badge-red', cat: 'LAPORAN' },
  HAPUS_LAPORAN_MASSAL: { label: 'Hapus Massal', badge: 'badge-red', cat: 'LAPORAN' },
  PINDAH_KELOMPOK: { label: 'Pindah Kelompok', badge: 'badge-warn', cat: 'LAPORAN' },
  CETAK_LAPORAN: { label: 'Cetak Laporan', badge: 'badge-purple', cat: 'CETAK' },
  CETAK_DAFTAR_HADIR: { label: 'Cetak Daftar Hadir', badge: 'badge-purple', cat: 'CETAK' },
  CETAK_DAFTAR_BAYAR: { label: 'Cetak Daftar Bayar', badge: 'badge-purple', cat: 'CETAK' },
  CETAK_DAFTAR_BAYAR_KELOMPOK: { label: 'Bayar Kelompok', badge: 'badge-purple', cat: 'CETAK' },
   CETAK_REKAP_KELOMPOK: { label: 'Cetak Rekap Kelompok', badge: 'badge-purple', cat: 'CETAK' },
  TAMBAH_UNIT: { label: 'Tambah Unit', badge: 'badge-green', cat: 'ADMIN' },
  HAPUS_UNIT: { label: 'Hapus Unit', badge: 'badge-red', cat: 'ADMIN' },
  TAMBAH_USER: { label: 'Tambah Akun', badge: 'badge-green', cat: 'ADMIN' },
  RESET_PASSWORD: { label: 'Reset Password', badge: 'badge-warn', cat: 'ADMIN' },
  UBAH_STATUS_USER: { label: 'Ubah Status Akun', badge: 'badge-warn', cat: 'ADMIN' },
  UBAH_LOGO: { label: 'Ubah Logo Cover', badge: 'badge-blue', cat: 'ADMIN' },
  BERSIHKAN_LOG: { label: 'Bersihkan Log', badge: 'badge-red', cat: 'ADMIN' },
  STATUS_PENCAIRAN_KELOMPOK: { label: 'Status Pencairan Kelompok', badge: 'badge-green', cat: 'KELOMPOK' },
  STATUS_PENCAIRAN_LAPORAN: { label: 'Status Pencairan Kegiatan', badge: 'badge-green', cat: 'LAPORAN' },
  EDIT_UNIT_PESERTA_KELOMPOK: { label: 'Edit Unit Peserta Kelompok', badge: 'badge-blue', cat: 'KELOMPOK' }
};
function getLogActionInfo(actionCode) {
  return LOG_ACTION_META[actionCode] || { label: actionCode || '-', badge: 'badge-blue', cat: 'ADMIN' };
}

async function loadActivityLogs(silent = false) {
  if (!STATE.user || STATE.user.role !== 'admin') return;
  if (!silent) setLoading(true, 'Memuat log aktivitas...');
  try {
    const res = await apiCall('getActivityLogs', { limit: 500 }, silent);
    STATE.logsCache = res.logs || [];
    populateLogUserFilter();
    renderActivityLogs();
  } catch (e) {} finally {
    if (!silent) setLoading(false);
  }
}

function populateLogUserFilter() {
  const sel = document.getElementById('filter-log-user');
  if (!sel) return;
  const prev = sel.value;
  const userMap = new Map();
  (STATE.logsCache || []).forEach(l => {
    const key = normKey(l.username);
    if (key && !userMap.has(key)) {
      userMap.set(key, l.namaLengkap || l.username);
    }
  });
  const sorted = Array.from(userMap.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  sel.innerHTML = '<option value="">Semua Pengguna</option>' +
    sorted.map(([u, nm]) => `<option value="${escapeHtml(u)}">${escapeHtml(nm)} (${escapeHtml(u)})</option>`).join('');
  if (prev && userMap.has(prev)) sel.value = prev;
}

function getFilteredActivityLogs() {
  const q = (document.getElementById('search-logs')?.value || '').toLowerCase();
  const cat = document.getElementById('filter-log-category')?.value || '';
  const usr = normKey(document.getElementById('filter-log-user')?.value || '');

  return (STATE.logsCache || []).filter(l => {
    const meta = getLogActionInfo(l.action);
    if (cat && meta.cat !== cat) return false;
    if (usr && normKey(l.username) !== usr) return false;
    if (q) {
      const hay = `${l.namaLengkap} ${l.username} ${l.unitKerja} ${l.action} ${meta.label} ${l.targetType} ${l.targetName} ${l.details}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderActivityLogs() {
  const tbody = document.getElementById('logs-tbody');
  const countEl = document.getElementById('logs-count-info');
  if (!tbody) return;

  const filtered = getFilteredActivityLogs();
  if (countEl) {
    countEl.textContent = `Menampilkan ${filtered.length} dari ${STATE.logsCache.length} aktivitas terakhir`;
  }

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="center muted">Tidak ada log aktivitas yang sesuai filter.</td></tr>';
    return;
  }

  tbody.innerHTML = '';
  filtered.forEach((l, idx) => {
    const meta = getLogActionInfo(l.action);
    const subUser = [l.username ? `@${l.username}` : '', l.unitKerja].filter(Boolean).join(' • ');
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="center">${idx + 1}</td>
      <td><small>${escapeHtml(formatDateTimeIndo(l.timestamp))}</small></td>
      <td>
        <b>${escapeHtml(l.namaLengkap || l.username || '-')}</b><br>
        <small class="muted">${escapeHtml(subUser || (l.role === 'admin' ? 'Administrator' : '-'))}</small>
      </td>
      <td><span class="badge ${meta.badge}">${escapeHtml(meta.label)}</span></td>
      <td>
        <div><b>${escapeHtml(l.targetName || '-')}</b></div>
        ${l.targetType ? `<small class="muted">${escapeHtml(l.targetType)}</small>` : ''}
      </td>
      <td><small>${escapeHtml(l.details || '-')}</small></td>
    `;
    tbody.appendChild(tr);
  });
}

async function exportActivityLogsExcel() {
  if (!window.ExcelJS) return showToast('Library Excel belum termuat.', 'error');
  const rows = getFilteredActivityLogs();
  if (!rows.length) return showToast('Tidak ada data log untuk diekspor.', 'warn');

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Log Aktivitas');
  ws.columns = [
    { header: 'No', width: 6 },
    { header: 'Waktu', width: 22 },
    { header: 'Nama Lengkap', width: 26 },
    { header: 'Username', width: 16 },
    { header: 'Unit Kerja', width: 24 },
    { header: 'Aktivitas', width: 22 },
    { header: 'Kategori Objek', width: 14 },
    { header: 'Nama Objek / Target', width: 34 },
    { header: 'Keterangan', width: 40 }
  ];

  const thin = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
  const head = ws.getRow(1);
  head.height = 24;
  head.eachCell(c => {
    c.font = { bold: true };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    c.border = thin;
  });

  rows.forEach((l, idx) => {
    const meta = getLogActionInfo(l.action);
    const r = ws.addRow([
      idx + 1,
      formatDateTimeIndo(l.timestamp),
      l.namaLengkap || l.username,
      l.username,
      l.unitKerja || (l.role === 'admin' ? 'Admin' : '-'),
      meta.label,
      l.targetType || '-',
      l.targetName || '-',
      l.details || '-'
    ]);
    r.eachCell((c, ci) => {
      c.border = thin;
      c.alignment = { vertical: 'middle', wrapText: true, horizontal: ci === 1 ? 'center' : 'left' };
    });
  });

  const buf = await wb.xlsx.writeBuffer();
  const stamp = normalizeIsoDate(new Date()) || 'log';
  downloadBlob(
    new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `Log_Aktivitas_${stamp}.xlsx`
  );
  showToast(`Berhasil mengekspor ${rows.length} baris log aktivitas ke Excel.`, 'success');
}

async function clearActivityLogsAdmin() {
  const selectedUser = document.getElementById('filter-log-user')?.value || '';
  const msg = selectedUser
    ? `Hapus seluruh riwayat Log Aktivitas milik user "@${selectedUser}"?\n(Jika ingin menghapus SEMUA user, ubah filter Pengguna ke "Semua Pengguna" terlebih dahulu.)`
    : 'Yakin ingin menghapus SELURUH riwayat Log Aktivitas semua pengguna? Tindakan ini tidak dapat dibatalkan.';
  if (!confirm(msg)) return;

  setLoading(true, 'Menghapus log aktivitas...');
  try {
    const res = await apiCall('clearActivityLogs', { targetUsername: selectedUser });
    showToast(res.message || 'Log aktivitas berhasil dihapus.', 'success');
    await loadActivityLogs(true);
  } catch (e) {} finally {
    setLoading(false);
  }
}

// ==================== BACKUP DATA KEGIATAN KE EXCEL (SESUAI TEMPLATE UPLOAD) ====================
function renderBackupDataView() {
   if (!STATE.user || STATE.user.role !== 'admin') return;
  const container = document.getElementById('backup-groups-container');
  if (!container) return;

  const q = (document.getElementById('search-backup')?.value || '').toLowerCase();
  const groups = buildReportGroupsSummary().filter(g => g.reports.length > 0);
  const filteredGroups = groups.map(g => {
    const reps = g.reports.filter(r =>
      (`${g.judulSk} ${g.nomorSk} ${r.judulLaporan} ${r.lokasi || ''}`).toLowerCase().includes(q)
    );
    return { ...g, reports: reps };
  }).filter(g => g.reports.length > 0);

  if (!filteredGroups.length) {
    container.innerHTML = `<div class="center muted" style="padding:24px;">Tidak ada kegiatan pada tahun ${escapeHtml(STATE.selectedYear)} yang dapat dibackup.</div>`;
    updateBackupSelectionUI();
    return;
  }

  container.innerHTML = '';
  filteredGroups.forEach(g => {
    const box = document.createElement('div');
    box.className = 'backup-group-box';
    const allInGrpChecked = g.reports.every(r => STATE.backupSelectedIds.has(r.id));
    box.innerHTML = `
      <div class="backup-group-head">
        <label>
          <input type="checkbox" class="bulk-checkbox backup-grp-cb" data-gkey="${escapeHtml(g.key)}" ${allInGrpChecked ? 'checked' : ''}>
          <span>📁 ${escapeHtml(g.judulSk || '(Tanpa Judul SK)')}</span>
        </label>
        <span class="badge badge-blue">${g.reports.length} Kegiatan • SK: ${escapeHtml(g.nomorSk || '-')}</span>
      </div>
      <div class="backup-items-list"></div>
    `;

    const listEl = box.querySelector('.backup-items-list');
    g.reports.forEach((r, idx) => {
      const checked = STATE.backupSelectedIds.has(r.id);
      const tgl = r.tanggalMulai ? formatTanggalIndo(r.tanggalMulai, false) : 'Tanggal belum diisi';
      const row = document.createElement('label');
      row.className = 'backup-item-row';
      row.innerHTML = `
        <input type="checkbox" class="bulk-checkbox backup-item-cb" data-id="${escapeHtml(r.id)}" data-gkey="${escapeHtml(g.key)}" ${checked ? 'checked' : ''}>
        <div>
          <div><b>${idx + 1}. ${escapeHtml(r.judulLaporan)}</b></div>
          <small class="muted">📅 ${escapeHtml(tgl)}${r.lokasi ? ' • 📍 ' + escapeHtml(r.lokasi) : ''}</small>
        </div>
      `;
      row.querySelector('.backup-item-cb').addEventListener('change', (e) => {
        if (e.target.checked) STATE.backupSelectedIds.add(r.id);
        else STATE.backupSelectedIds.delete(r.id);
        updateBackupSelectionUI();
      });
      listEl.appendChild(row);
    });

    box.querySelector('.backup-grp-cb').addEventListener('change', (e) => {
      const val = e.target.checked;
      g.reports.forEach(r => {
        if (val) STATE.backupSelectedIds.add(r.id);
        else STATE.backupSelectedIds.delete(r.id);
      });
      box.querySelectorAll('.backup-item-cb').forEach(cb => { cb.checked = val; });
      updateBackupSelectionUI();
    });

    container.appendChild(box);
  });
  updateBackupSelectionUI();
}

function updateBackupSelectionUI() {
  const countEl = document.getElementById('backup-selected-count');
  const checkAll = document.getElementById('check-all-backup');
  const visibleCbs = Array.from(document.querySelectorAll('#backup-groups-container .backup-item-cb'));
  const checkedVisible = visibleCbs.filter(c => c.checked).length;

  if (countEl) countEl.textContent = `${STATE.backupSelectedIds.size} kegiatan dipilih`;
  if (checkAll) {
    checkAll.checked = visibleCbs.length > 0 && checkedVisible === visibleCbs.length;
    checkAll.indeterminate = checkedVisible > 0 && checkedVisible < visibleCbs.length;
  }
  document.querySelectorAll('#backup-groups-container .backup-grp-cb').forEach(gcb => {
    const key = gcb.dataset.gkey;
    const items = Array.from(document.querySelectorAll(`#backup-groups-container .backup-item-cb[data-gkey="${CSS.escape(key)}"]`));
    const cnt = items.filter(c => c.checked).length;
    gcb.checked = items.length > 0 && cnt === items.length;
    gcb.indeterminate = cnt > 0 && cnt < items.length;
  });
}

async function exportReportsBackupExcel(reportIds, fileLabel = '') {
  if (!STATE.user || STATE.user.role !== 'admin') return;
  if (!window.ExcelJS) return showToast('Library Excel belum termuat.', 'error');
  if (!Array.isArray(reportIds) || !reportIds.length) {
    return showToast('Centang minimal 1 kegiatan terlebih dahulu.', 'warn');
  }

  setLoading(true, `Mengambil ${reportIds.length} data kegiatan untuk backup Excel...`, 35);
  try {
    const res = await apiCall('getReportsFullBatch', { ids: reportIds });
    const fullReports = sortReportsByActivityDate((res.reports || []).map(r => {
      const wt0 = (r.waktuTempat && r.waktuTempat[0]) || {};
      return { ...r, tanggalMulai: wt0.tanggalMulai || '' };
    }));
    if (!fullReports.length) return showToast('Data kegiatan tidak ditemukan.', 'warn');

    setLoading(true, 'Menyusun file Excel sesuai template upload terbaru...', 75);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data_Laporan');
    const thin = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };

    ws.columns = [
      { header: 'Judul Laporan *', width: 34 },
      { header: 'Tanggal Mulai (YYYY-MM-DD) *', width: 22 },
      { header: 'Tanggal Selesai (Opsional)', width: 20 },
      { header: 'Lokasi / Tempat *', width: 28 },
      { header: 'Nama Sesi / Sub-Kegiatan (Opsional)', width: 24 },
      { header: 'Latar Belakang', width: 42 },
      { header: 'Pengantar Dasar (Opsional)', width: 28 },
      { header: 'Dasar Kegiatan (1 poin/baris)', width: 38 },
      { header: 'Pengantar Tujuan (Opsional)', width: 28 },
      { header: 'Tujuan Kegiatan (1 poin/baris)', width: 38 },
      { header: 'Pengantar Manfaat (Opsional)', width: 28 },
      { header: 'Manfaat Kegiatan (1 poin/baris)', width: 38 },
      { header: 'Pengantar Sasaran (Opsional)', width: 28 },
      { header: 'Sasaran Kegiatan (1 poin/baris)', width: 36 },
      { header: 'Tata Letak Diagram (vertical/zigzag/grouped_branch)', width: 26 },
      { header: 'Diagram Alur (Judul | Deskripsi per baris)', width: 46 },
      { header: 'Pengantar Kegiatan (Opsional)', width: 28 },
      { header: 'Kegiatan Dilaksanakan (Judul | Poin1 ; Poin2)', width: 44 },
      { header: 'Pengantar Konseptual (Opsional)', width: 28 },
      { header: 'Konseptual (Judul | Uraian1 ; Uraian2)', width: 44 },
      { header: 'Hasil Kegiatan (Judul | Hasil1 ; Hasil2)', width: 44 },
      { header: 'Kesimpulan', width: 42 },
      { header: 'Pengantar Rekomendasi (Opsional)', width: 28 },
      { header: 'Rekomendasi Kebijakan (1 poin/baris)', width: 40 },
      { header: 'Bagian Kustom / Tambahan BAB I (Opsional)', width: 48 },
      { header: 'Bagian Kustom / Tambahan BAB II (Opsional)', width: 48 },
      { header: 'Bagian Kustom / Tambahan BAB III (Opsional)', width: 48 },
      { header: 'Bagian Kustom / Tambahan BAB IV (Opsional)', width: 48 },
      { header: 'BAB Tambahan (Setelah BAB IV, Opsional)', width: 48 },
      { header: 'Urutan Bagian BAB I-IV (Opsional)', width: 38 },
      { header: 'Judul BAB I-IV & Waktu (Opsional)', width: 38 }
    ];

    const head = ws.getRow(1);
    head.height = 32;
    head.eachCell(c => {
      c.font = { bold: true, size: 10 };
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
      c.border = thin;
    });

    const formatBlocks = (blocks) => (blocks || []).map(b => {
      const subs = (b.subItems || []).filter(Boolean);
      return subs.length ? `${b.judul || ''} | ${subs.join(' ; ')}` : (b.judul || '');
    }).filter(Boolean).join('\n');

    const stdDefMap = {};
    Object.keys(DEFAULT_BAB_SECTIONS_DEF).forEach(bk => {
      (DEFAULT_BAB_SECTIONS_DEF[bk] || []).forEach(d => { stdDefMap[d.id] = d; });
    });

    fullReports.forEach(r => {
      const wt0 = (r.waktuTempat && r.waktuTempat[0]) || {};
      const babs = (Array.isArray(r.unifiedBabs) && r.unifiedBabs.length)
        ? r.unifiedBabs
        : convertLegacyReportToUnifiedBabs(r);

      const babTitlesMap = {};
      const customPerBab = { '1': [], '2': [], '3': [], '4': [] };
      const ordersMap = {};

      ['1', '2', '3', '4'].forEach((bk, bi) => {
        const bObj = babs.find(x => String(x.id) === bk) || babs[bi] || { title: DEFAULT_BAB_TITLES[bk], subs: [] };
        babTitlesMap[bk] = bObj.title || DEFAULT_BAB_TITLES[bk];
        const subs = bObj.subs || [];
        ordersMap[bk] = subs.map(s => s.id).filter(Boolean);

        subs.forEach(s => {
          if (!s || s.id === 'waktu' || s.type === 'waktu') return;
          const def = stdDefMap[s.id];
          if (!def) {
            customPerBab[bk].push(s);
          } else {
            const titleChanged = String(s.title || '').trim() !== def.title;
            const typeChanged = s.type !== def.type;
            const hasEmbeds = Array.isArray(s.embeds) && s.embeds.some(e => e && e.kind !== 'image');
            if (titleChanged || typeChanged || hasEmbeds) {
              customPerBab[bk].push(s);
            }
          }
        });
      });

      const sDiagram = (babs.find(x => String(x.id) === '2')?.subs || []).find(s => s.id === 'diagram');
      const diagLayoutVal = (sDiagram && sDiagram.type === 'diagram') ? (sDiagram.layout || 'vertical') : (r.diagramLayout || 'vertical');
      const diagCellStr = (sDiagram && sDiagram.type === 'diagram')
        ? serializeDiagramBlockForExcel(sDiagram.intro || '', diagLayoutVal, sDiagram.diagramItems || [], sDiagram.diagramMeta || {}, false)
        : serializeDiagramBlockForExcel(r.diagramIntro || '', diagLayoutVal, r.diagramAlur || [], r.diagramMeta || {}, false);

      const row = ws.addRow([
        r.judulLaporan || '',
        normalizeIsoDate(wt0.tanggalMulai) || '',
        normalizeIsoDate(wt0.tanggalSelesai) || '',
        wt0.tempat || '',
        wt0.subKegiatan || '',
        r.latarBelakang || '',
        r.dasarIntro || '',
        (r.dasarKegiatan || []).join('\n'),
        r.tujuanIntro || '',
        (r.tujuanKegiatan || []).join('\n'),
        r.manfaatIntro || '',
        (r.manfaatKegiatan || []).join('\n'),
        r.sasaranIntro || '',
        (r.sasaranKegiatan || []).join('\n'),
        diagLayoutVal,
        diagCellStr,
        r.kegiatanIntro || '',
        formatBlocks(r.kegiatanDilaksanakan),
        r.konseptualIntro || '',
        formatBlocks(r.konseptual),
        formatBlocks(r.hasilKegiatan),
        r.kesimpulan || '',
        r.rekomendasiIntro || '',
        (r.rekomendasiKebijakan || []).join('\n'),
        serializeCustomSectionsForExcel(customPerBab['1']),
        serializeCustomSectionsForExcel(customPerBab['2']),
        serializeCustomSectionsForExcel(customPerBab['3']),
        serializeCustomSectionsForExcel(customPerBab['4']),
        serializeExtraBabsForExcel(r.extraBabs),
        serializeBabOrdersForExcel(ordersMap),
        serializeBabTitlesForExcel(babTitlesMap, r.waktuTitle || '')
      ]);
      row.eachCell(c => {
        c.alignment = { vertical: 'top', wrapText: true };
        c.border = thin;
      });
    });
    ws.views = [{ state: 'frozen', ySplit: 1 }];

    const buf = await wb.xlsx.writeBuffer();
    const stamp = normalizeIsoDate(new Date()) || STATE.selectedYear;
    const tag = fileLabel ? ('_' + fileLabel.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 30)) : ('_' + STATE.selectedYear);
    downloadBlob(
      new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      `Backup_Kegiatan${tag}_${stamp}.xlsx`
    );
    showToast(`Backup berhasil diunduh (${fullReports.length} kegiatan) dalam format Template Upload Excel terbaru.`, 'success');
  } catch (err) {
    showToast('Gagal membuat backup Excel: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}
// ==================== ADMIN: HAPUS RIWAYAT CETAK & EDIT LAPORAN ====================
function openClearReportHistoryModal(groupId = '') {
  if (!STATE.user || STATE.user.role !== 'admin') return;
  STATE.clearHistGroupId = groupId || '';
  const uSel = document.getElementById('clear-hist-user');
  if (uSel) {
    uSel.innerHTML = '<option value="">🌐 Semua Pengguna (Hapus Seluruh Riwayat)</option>' +
      (STATE.usersCache || []).map(u =>
        `<option value="${escapeHtml(u.username)}">${escapeHtml(u.namaLengkap)} (@${escapeHtml(u.username)})</option>`
      ).join('');
  }
  const scopeSel = document.getElementById('clear-hist-scope');
  if (scopeSel) {
    const grpOpt = scopeSel.querySelector('option[value="group"]');
    if (grpOpt) grpOpt.disabled = !groupId;
    scopeSel.value = groupId ? 'group' : 'all';
  }
  ['ch-edit', 'ch-laporan', 'ch-hadir', 'ch-bayar'].forEach(id => {
    const cb = document.getElementById(id);
    if (cb) cb.checked = true;
  });
  document.getElementById('modal-clear-report-history').classList.remove('hidden');
}

function closeClearReportHistoryModal() {
  document.getElementById('modal-clear-report-history').classList.add('hidden');
}

async function confirmClearReportHistory() {
  const targetUsername = document.getElementById('clear-hist-user')?.value || '';
  const scope = document.getElementById('clear-hist-scope')?.value || 'all';
  const groupId = scope === 'group' ? STATE.clearHistGroupId : '';
  const clearEdit = !!document.getElementById('ch-edit')?.checked;
  const clearLaporan = !!document.getElementById('ch-laporan')?.checked;
  const clearHadir = !!document.getElementById('ch-hadir')?.checked;
  const clearBayar = !!document.getElementById('ch-bayar')?.checked;

  if (!clearEdit && !clearLaporan && !clearHadir && !clearBayar) {
    return showToast('Pilih minimal satu jenis riwayat yang akan dihapus.', 'warn');
  }
  const whoText = targetUsername ? `milik user "@${targetUsername}"` : 'SEMUA PENGGUNA';
  if (!confirm(`Yakin ingin menghapus riwayat cetak/edit ${whoText}?`)) return;

  setLoading(true, 'Menghapus riwayat cetak & edit kegiatan...');
  try {
    const res = await apiCall('clearReportHistory', {
      targetUsername, groupId, clearEdit, clearLaporan, clearHadir, clearBayar
    });
    closeClearReportHistoryModal();
    showToast(res.message || 'Riwayat berhasil dihapus.', 'success');
    await loadReportsList(true);
  } catch (e) {} finally {
    setLoading(false);
  }
}

// ==================== INITIALIZATION & EVENT BINDINGS ====================
document.addEventListener('DOMContentLoaded', () => {
  // Login
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertBox = document.getElementById('login-alert');
    alertBox.classList.add('hidden');
    setLoading(true, 'Memverifikasi akun...');
    try {
      const res = await apiCall('login', {
        username: document.getElementById('login-username').value.trim(),
        password: document.getElementById('login-password').value
      }, true);
      STATE.token = res.token;
      STATE.user = res.user;
      STATE.coverLogoId = res.coverLogoId || '';
      localStorage.setItem(STORAGE_KEY_SESSION, JSON.stringify({
        token: res.token, user: res.user, coverLogoId: STATE.coverLogoId
      }));
      touchActivity();
      await enterAppShell();
      showToast(`Selamat datang, ${res.user.namaLengkap}!`, 'success');
    } catch (err) {
      alertBox.textContent = err.message || 'Login gagal.';
      alertBox.classList.remove('hidden');
    } finally {
      setLoading(false);
    }
  });

  // Navigasi
  document.querySelectorAll('.nav-item').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));
  document.getElementById('btn-toggle-sidebar').addEventListener('click', () => document.getElementById('sidebar').classList.toggle('open'));
  document.getElementById('btn-logout').addEventListener('click', () => forceLogout('Anda telah keluar dari aplikasi.'));

  // Tahap 1: Kelompok Laporan
  document.getElementById('btn-new-group-toggle').addEventListener('click', () => {
    resetGroupForm(true);
    openGroupFormCard();
    setPageMeta('Buat Kelompok Baru', '#/buat-laporan/kelompok-baru');
    document.getElementById('group-form-card').scrollIntoView({ behavior: 'smooth' });
  });
  const btnCloseGroupForm = document.getElementById('btn-close-group-form');
  if (btnCloseGroupForm) {
    btnCloseGroupForm.addEventListener('click', () => {
      const returnToDaftar = STATE.editGroupReturnTo === 'daftar-laporan';
      const prevDetailKey = STATE.selectedReportGroupKey;
      resetGroupForm(false);
      if (returnToDaftar) {
        if (prevDetailKey) {
          switchView('daftar-laporan', { skipRoute: true });
          window.openReportGroupDetail(prevDetailKey, true);
        } else {
          switchView('daftar-laporan');
        }
      } else {
        setPageMeta('Buat Laporan', '#/buat-laporan', true);
      }
    });
  }
  document.getElementById('btn-refresh-groups').addEventListener('click', () => loadGroupsList(false));
  document.getElementById('btn-reset-group').addEventListener('click', () => {
    resetGroupForm(true);
    setPageMeta('Buat Kelompok Baru', '#/buat-laporan/kelompok-baru', true);
  });

  bindRupiahInput(document.getElementById('grp-nominal-default'));
  bindRupiahInput(document.getElementById('rep-nominal-default'));

  document.getElementById('btn-grp-apply-nominal').addEventListener('click', () => {
    const val = formatNumberInputVal(document.getElementById('grp-nominal-default').value);
    document.getElementById('grp-nominal-default').value = val;
    document.querySelectorAll('#grp-peserta-tbody .p-satuan').forEach(inp => { inp.value = val; });
    showToast('Nominal satuan diterapkan ke semua peserta kelompok.', 'success');
  });
  document.getElementById('input-grp-sk-files').addEventListener('change', e => handleSkFileUpload(e.target.files, 'grp-sk'));
  document.getElementById('btn-dl-peserta-template').addEventListener('click', downloadGroupPesertaTemplate);
  document.getElementById('input-grp-peserta-excel').addEventListener('change', e => handleGroupPesertaExcelUpload(e.target.files[0]));

  document.getElementById('group-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const group = {
      id: document.getElementById('grp-id').value || '',
      unitKerja: (STATE.user && STATE.user.role === 'admin')
        ? document.getElementById('grp-unit-kerja').value
        : (STATE.user ? STATE.user.unitKerja : ''),
      judulSk: document.getElementById('grp-judul-sk').value.trim(),
      nomorSk: document.getElementById('grp-nomor-sk').value.trim(),
      tanggalSk: normalizeIsoDate(document.getElementById('grp-tanggal-sk').value),
      tahun: (normalizeIsoDate(document.getElementById('grp-tanggal-sk').value) || '').slice(0, 4) || STATE.selectedYear,
      nominalDefault: parseNumberFormatted(document.getElementById('grp-nominal-default').value),
      namaPpk: document.getElementById('grp-nama-ppk').value.trim(),
      nipPpk: document.getElementById('grp-nip-ppk').value.trim(),
      namaBendahara: document.getElementById('grp-nama-bendahara').value.trim(),
      nipBendahara: document.getElementById('grp-nip-bendahara').value.trim(),
      skFiles: STATE.grpSkMedia.map(m => ({ fileId: m.fileId, name: m.name })),
      peserta: collectPesertaFromTbody('grp-peserta-tbody'),
      sharedUnits: STATE.user && STATE.user.role === 'admin' ? getCheckedValues('grp-share-units') : [],
      sharedUsers: STATE.user && STATE.user.role === 'admin' ? getCheckedValues('grp-share-users') : []
    };
    const syncPesertaOrder = !!(group.id && document.getElementById('grp-sync-peserta-order')?.checked);
    setLoading(true, 'Menyimpan Kelompok Laporan...');
    try {
      const res = await apiCall('saveGroup', { group, syncPesertaOrder });
      const returnToDaftar = STATE.editGroupReturnTo === 'daftar-laporan';
      const prevDetailKey = STATE.selectedReportGroupKey;
      STATE.editGroupReturnTo = null;
      const saveBtn = document.getElementById('btn-save-group');
      if (saveBtn) saveBtn.textContent = '💾 Simpan Kelompok & Lanjut Isi Kegiatan ➜';

      showToast(res.message, 'success');
      await Promise.all([
        loadGroupsList(true),
        syncPesertaOrder ? loadReportsList(true) : Promise.resolve()
      ]);
      resetGroupForm(false);

      if (returnToDaftar) {
        if (prevDetailKey) {
          switchView('daftar-laporan', { skipRoute: true });
          window.openReportGroupDetail(prevDetailKey, true);
        } else {
          switchView('daftar-laporan');
        }
      } else {
        await activateGroupWorkspace(res.group);
      }
    } catch (err) {} finally {
      setLoading(false);
    }
  });

  // Tahap 2: Workspace Kegiatan & Smart Excel Import
  document.getElementById('btn-back-to-groups').addEventListener('click', () => {
    STATE.pendingExcelImport = [];
    renderExcelImportPreview();
    resetGroupForm();
    showStage(1);
    loadGroupsList(true);
  });
  document.getElementById('btn-edit-active-group').addEventListener('click', () => {
    if (STATE.activeGroup && STATE.activeGroup.id) window.editGroupById(STATE.activeGroup.id);
    else showStage(1);
  });

  document.getElementById('btn-dl-report-excel-template').addEventListener('click', downloadReportExcelTemplate);
  document.getElementById('input-excel-auto-import').addEventListener('change', e => handleExcelAutoImport(e.target.files[0]));
  document.getElementById('btn-cancel-excel-import').addEventListener('click', () => {
    STATE.pendingExcelImport = [];
    renderExcelImportPreview();
    showStage(2, true);
  });
  document.getElementById('btn-confirm-excel-import').addEventListener('click', confirmExcelBatchImport);

  document.getElementById('btn-reset-form').addEventListener('click', () => {
    resetReportFormForActiveGroup();
    showStage(2);
    showToast('Form disiapkan untuk kegiatan baru dalam kelompok ini.');
  });
  document.getElementById('btn-reload-grp-peserta').addEventListener('click', () => {
    if (!STATE.activeGroup) return;
    const dbCont = document.getElementById('daftar-bayar-container');
    dbCont.innerHTML = '';
    addDaftarBayarCard({
      id: 'DB-1',
      nama: 'Daftar Bayar 1',
      judulOverride: '',
      peserta: (STATE.activeGroup.peserta || []).map(p => ({ ...p, jumlahKegiatan: 1 }))
    });
    showToast('Daftar peserta kelompok dimuat ulang.', 'success');
  });

  const saveHandler = async () => {
    const report = collectReportFromForm();
    setLoading(true, 'Menyimpan laporan ke Spreadsheet...');
    try {
      const res = await apiCall('saveReport', { report });
      document.getElementById('rep-id').value = res.id;
      document.getElementById('edit-mode-badge').textContent = 'Tersimpan (' + (report.judulLaporan || res.id) + ')';
      showStage(2, true);
      showToast('Laporan berhasil disimpan!', 'success');
      loadReportsList(true);
    } catch (e) {} finally {
      setLoading(false);
    }
  };
  document.getElementById('btn-save-report').addEventListener('click', saveHandler);
  document.getElementById('btn-save-report-bottom').addEventListener('click', saveHandler);

  document.getElementById('input-sk-files').addEventListener('change', e => handleSkFileUpload(e.target.files, 'sk'));
  const btnClearRepSk = document.getElementById('btn-clear-rep-sk');
  if (btnClearRepSk) {
    btnClearRepSk.addEventListener('click', () => {
      if (!STATE.skMedia.length) {
        return showToast('Tidak ada lampiran Surat Keputusan pada laporan ini.', 'info');
      }
      if (!confirm('Hilangkan seluruh lampiran Surat Keputusan pada laporan ini?')) return;
      STATE.skMedia = [];
      renderMediaList('sk');
      showToast('Surat Keputusan pada laporan ini dihilangkan. Klik Simpan Laporan untuk menyimpan.', 'success');
    });
  }
   document.getElementById('input-lampiran-files').addEventListener('change', e => handleLampiranFileUpload(e.target.files));
  document.getElementById('btn-apply-nominal').addEventListener('click', () => {
    const val = formatNumberInputVal(document.getElementById('rep-nominal-default').value);
    document.getElementById('rep-nominal-default').value = val;
    document.querySelectorAll('#daftar-bayar-container .p-satuan').forEach(inp => { inp.value = val; });
    document.querySelectorAll('#daftar-bayar-container .db-card').forEach(updateDaftarBayarCardSubtotal);
    showToast('Nominal satuan diterapkan ke semua daftar bayar & peserta.', 'success');
  });

  // View 2: Daftar Laporan (Kelompok -> Detail Kegiatan & Custom Wrap Dropdown)
  document.getElementById('search-groups-list').addEventListener('input', renderDaftarLaporanGroups);
  document.getElementById('search-reports').addEventListener('input', () => renderReportsTable());
  document.getElementById('btn-refresh-reports').addEventListener('click', async () => {
    await loadGroupsList(true);
    await loadReportsList(false);
  });
  document.getElementById('btn-back-report-groups').addEventListener('click', () => {
    STATE.selectedReportGroupKey = null;
    STATE.selectedReportIds.clear();
    renderDaftarLaporanView();
    setPageMeta('Daftar Laporan', '#/daftar-laporan');
  });

  // Checklist Massal, Hapus Massal & Pindah Kelompok
  document.getElementById('check-all-reports').addEventListener('change', (e) => {
    const checked = e.target.checked;
    document.querySelectorAll('#reports-tbody .report-check:not(:disabled)').forEach(cb => {
      cb.checked = checked;
      const id = cb.dataset.id;
      const tr = cb.closest('tr');
      if (checked) {
        STATE.selectedReportIds.add(id);
        if (tr) tr.classList.add('row-selected');
      } else {
        STATE.selectedReportIds.delete(id);
        if (tr) tr.classList.remove('row-selected');
      }
    });
    updateBulkActionBar();
  });

  document.getElementById('btn-bulk-clear').addEventListener('click', () => {
    STATE.selectedReportIds.clear();
    renderReportsTable();
  });
  document.getElementById('btn-bulk-print-laporan').addEventListener('click', handleBulkPrintLaporanPdf);
  document.getElementById('btn-bulk-print-hadir').addEventListener('click', handleBulkPrintAttendancePdf);
  document.getElementById('btn-bulk-print-bayar').addEventListener('click', handleBulkPrintPayrollPdf);
  document.getElementById('btn-bulk-remove-sk').addEventListener('click', handleBulkRemoveSkReports);
  document.getElementById('btn-bulk-lock').addEventListener('click', openBulkLockModal);
   document.getElementById('btn-bulk-share').addEventListener('click', openBulkShareModal);
  document.getElementById('btn-close-share-modal').addEventListener('click', closeBulkShareModal);
  document.getElementById('btn-cancel-share-modal').addEventListener('click', closeBulkShareModal);
  document.getElementById('search-share-targets').addEventListener('input', renderBulkShareTargetPills);
  document.getElementById('btn-clear-share-picks').addEventListener('click', () => {
    if (!STATE.shareTargetsData) return;
    STATE.shareTargetsData.selectedUnits.clear();
    STATE.shareTargetsData.selectedUsers.clear();
    renderBulkShareTargetPills();
  });
  document.getElementById('btn-save-share-settings').addEventListener('click', saveBulkShareSettings);
  document.getElementById('btn-bulk-delete').addEventListener('click', handleBulkDeleteReports);
  document.getElementById('btn-bulk-move').addEventListener('click', openMoveGroupModal);
  document.getElementById('btn-close-move-modal').addEventListener('click', closeMoveGroupModal);
  document.getElementById('btn-cancel-move-modal').addEventListener('click', closeMoveGroupModal);
  document.getElementById('search-move-target').addEventListener('input', renderMoveTargetList);
  document.getElementById('btn-confirm-move-group').addEventListener('click', confirmBulkMoveGroup);

  // Modal Matriks Edit Peserta per Kelompok
  document.getElementById('btn-close-peserta-modal').addEventListener('click', closeGroupParticipantsModal);
  document.getElementById('btn-cancel-peserta-modal').addEventListener('click', closeGroupParticipantsModal);
  document.getElementById('btn-matrix-reload-group').addEventListener('click', reloadMatrixFromGroupMaster);
  document.getElementById('btn-matrix-check-all').addEventListener('click', () => toggleAllMatrixChecks(true));
  document.getElementById('btn-matrix-uncheck-all').addEventListener('click', () => toggleAllMatrixChecks(false));
   // Generator Acak Kegiatan pada Matriks Edit Peserta
  document.getElementById('btn-matrix-generate-random').addEventListener('click', generateRandomBalancedMatrix);

  // Checklist Multi-Kelompok & Modal Rekap Excel / PDF (Daftar Laporan)
  document.getElementById('check-all-report-groups').addEventListener('change', (e) => {
    const val = e.target.checked;
    document.querySelectorAll('#reports-groups-grid .group-rekap-check').forEach(cb => {
      cb.checked = val;
      const gkey = cb.dataset.gkey;
      const card = cb.closest('.report-group-card');
      if (val) {
        STATE.selectedReportGroupKeys.add(gkey);
        if (card) card.classList.add('group-card-selected');
      } else {
        STATE.selectedReportGroupKeys.delete(gkey);
        if (card) card.classList.remove('group-card-selected');
      }
    });
    updateGroupRekapBar();
  });
  document.getElementById('btn-rekap-groups-clear').addEventListener('click', () => {
    STATE.selectedReportGroupKeys.clear();
    renderDaftarLaporanGroups();
  });
  document.getElementById('btn-rekap-groups-excel').addEventListener('click', () => openMultiGroupRekapModal('excel'));
  document.getElementById('btn-rekap-groups-pdf').addEventListener('click', () => openMultiGroupRekapModal('pdf'));
  document.getElementById('btn-close-rekap-modal').addEventListener('click', closeMultiGroupRekapModal);
  document.getElementById('btn-cancel-rekap-modal').addEventListener('click', closeMultiGroupRekapModal);
  document.getElementById('btn-rekap-sort-az').addEventListener('click', () => sortRekapNames('az'));
  document.getElementById('btn-rekap-sort-total').addEventListener('click', () => sortRekapNames('total'));
  document.getElementById('btn-rekap-sort-orig').addEventListener('click', () => sortRekapNames('orig'));
   document.getElementById('btn-rekap-sort-unit').addEventListener('click', () => sortRekapNames('unit'));
  document.getElementById('btn-rekap-apply-unit-order').addEventListener('click', () => sortRekapNames('unit'));

  // Modal Edit Unit Kerja & Urutan Peserta per Kelompok
  document.getElementById('btn-close-grp-unit-modal').addEventListener('click', closeGroupUnitPesertaModal);
  document.getElementById('btn-cancel-grp-unit-modal').addEventListener('click', closeGroupUnitPesertaModal);
  document.getElementById('btn-grp-unit-add').addEventListener('click', addUnitToGroupUnitModal);
  document.getElementById('grp-unit-new-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addUnitToGroupUnitModal(); }
  });
  document.getElementById('btn-grp-unit-autofill').addEventListener('click', autoFillUnitsFromOtherGroups);
  document.getElementById('btn-save-grp-unit-modal').addEventListener('click', saveGroupUnitPesertaModal);
  document.getElementById('btn-rekap-export-excel').addEventListener('click', () => executeMultiGroupRekapExport('excel'));
  document.getElementById('btn-rekap-export-pdf').addEventListener('click', () => executeMultiGroupRekapExport('pdf'));
   document.getElementById('btn-bulk-disbursement').addEventListener('click', openBulkReportDisbursementModal); document.getElementById('btn-close-disb-modal').addEventListener('click', closeDisbursementModal); document.getElementById('btn-cancel-disb-modal').addEventListener('click', closeDisbursementModal); document.getElementById('btn-save-disb-modal').addEventListener('click', saveDisbursementModal); document.getElementById('btn-clear-disb-status').addEventListener('click', () => { document.getElementById('disb-check-yes').checked = false; document.getElementById('disb-check-no').checked = false; document.getElementById('disb-note').value = ''; syncDisbursementModalUI(); }); document.getElementById('disb-check-yes').addEventListener('change', (e) => { if (e.target.checked) document.getElementById('disb-check-no').checked = false; syncDisbursementModalUI(); if (e.target.checked) document.getElementById('disb-note').focus(); });
  document.getElementById('disb-check-no').addEventListener('change', (e) => {
    if (e.target.checked) document.getElementById('disb-check-yes').checked = false;
    syncDisbursementModalUI();
    if (e.target.checked) document.getElementById('disb-note').focus();
  });
   document.getElementById('btn-save-peserta-matrix').addEventListener('click', saveGroupParticipantsMatrix);

   // Modal Kunci & Akses Edit Kegiatan
  document.getElementById('btn-close-lock-modal').addEventListener('click', closeReportLockModal);
  document.getElementById('btn-cancel-lock-modal').addEventListener('click', closeReportLockModal);
  document.getElementById('lock-toggle-checkbox').addEventListener('change', syncLockColleaguesVisibility);
  document.getElementById('btn-save-lock-settings').addEventListener('click', saveReportLockSettings);

  document.getElementById('btn-group-pay-excel').addEventListener('click', () => exportPayrollGroup('excel'));
  document.getElementById('btn-group-pay-pdf').addEventListener('click', () => exportPayrollGroup('pdf'));

  const customTrigger = document.getElementById('custom-group-trigger');
  const customMenu = document.getElementById('custom-group-menu');
  if (customTrigger && customMenu) {
    customTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      customMenu.classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#custom-group-picker')) customMenu.classList.add('hidden');
    });
  }

  // Admin: Tambah User & Logo
  document.getElementById('form-add-user').addEventListener('submit', async (e) => {
    e.preventDefault();
    setLoading(true, 'Menambahkan akun...');
    try {
      const role = document.getElementById('new-u-role').value;
      const res = await apiCall('addUser', {
        username: document.getElementById('new-u-username').value,
        password: document.getElementById('new-u-password').value,
        namaLengkap: document.getElementById('new-u-nama').value,
        unitKerja: role === 'admin' ? '' : document.getElementById('new-u-unit').value,
        role: role
      });
      showToast(res.message, 'success');
      e.target.reset();
      document.getElementById('new-u-password').value = '123456';
      window.toggleAddUserUnitField();
      await loadUsersList(true);
    } catch (err) {} finally { setLoading(false); }
  });

  // Admin: Log Aktivitas
  document.getElementById('btn-refresh-logs').addEventListener('click', () => loadActivityLogs(false));
  document.getElementById('btn-export-logs').addEventListener('click', exportActivityLogsExcel);
  document.getElementById('btn-clear-logs').addEventListener('click', clearActivityLogsAdmin);
  document.getElementById('search-logs').addEventListener('input', renderActivityLogs);
  document.getElementById('filter-log-category').addEventListener('change', renderActivityLogs);
  document.getElementById('filter-log-user').addEventListener('change', renderActivityLogs);

  document.getElementById('btn-upload-logo').addEventListener('click', async () => {
    const file = document.getElementById('input-admin-logo').files[0];
    if (!file) return showToast('Pilih file gambar logo UNIMA terlebih dahulu.', 'warn');
    setLoading(true, 'Menyimpan logo cover UNIMA...');
    try {
      const opt = await optimizeImageFile(file, 800, 0.92);
      const res = await apiCall('saveCoverLogo', { base64: opt.dataUrl.split(',')[1], mimeType: opt.mimeType });
      STATE.coverLogoId = res.fileId;
      STATE.coverLogoDataUrl = opt.dataUrl;
      await MediaCacheDB.set(res.fileId, opt.dataUrl);
      updateAdminLogoPreview(opt.dataUrl);
      showToast('Logo cover UNIMA berhasil disimpan!', 'success');
    } catch (e) {} finally { setLoading(false); }
  });

  // Ganti Password
  document.getElementById('form-change-password').addEventListener('submit', async (e) => {
    e.preventDefault();
    const oldPassword = document.getElementById('cp-old').value;
    const newPassword = document.getElementById('cp-new').value;
    const confirmPass = document.getElementById('cp-confirm').value;
    if (newPassword !== confirmPass) return showToast('Konfirmasi password baru tidak sama.', 'error');
    setLoading(true, 'Memperbarui password...');
    try {
      const res = await apiCall('changePassword', { oldPassword, newPassword });
      showToast(res.message, 'success');
      e.target.reset();
    } catch (err) {} finally { setLoading(false); }
  });

  const onRouteChange = () => {
    if (STATE.isSyncingRoute) return;
    const cur = window.location.hash;
    if (cur === STATE.lastHandledHash) return;
    STATE.lastHandledHash = cur;
    applyRouteFromHash();
  };
  window.addEventListener('hashchange', onRouteChange);
  window.addEventListener('popstate', onRouteChange);

   // Filter Tahun (Sinkron di Buat Laporan, Daftar Laporan & Backup Data)
  ['filter-year-buat', 'filter-year-daftar', 'filter-year-backup'].forEach(id => {
    const sel = document.getElementById(id);
    if (sel) sel.addEventListener('change', (e) => setSelectedYear(e.target.value));
  });
   // Filter Unit Kerja Khusus Admin di Menu Daftar Laporan
  const filterUnitDaftar = document.getElementById('filter-unit-daftar');
  if (filterUnitDaftar) {
    filterUnitDaftar.addEventListener('change', (e) => setSelectedDaftarUnit(e.target.value));
  }

  // Multi Daftar Bayar (Tambah & Modal Pilih Cetak)
  document.getElementById('btn-add-daftar-bayar').addEventListener('click', () => {
    const gPeserta = (STATE.activeGroup && Array.isArray(STATE.activeGroup.peserta))
      ? STATE.activeGroup.peserta.map(p => ({ ...p, jumlahKegiatan: 1 }))
      : [];
    addDaftarBayarCard({ peserta: gPeserta });
  });
  document.getElementById('btn-close-pick-db').addEventListener('click', closePickDbModal);
  document.getElementById('btn-cancel-pick-db').addEventListener('click', closePickDbModal);
  document.getElementById('btn-pick-db-all').addEventListener('click', printAllDaftarBayarEntries);

  // Backup Data (Menu Backup & Tombol Bulk di Daftar Laporan)
  document.getElementById('btn-bulk-backup-excel').addEventListener('click', () => {
    exportReportsBackupExcel(Array.from(STATE.selectedReportIds), 'Terpilih');
  });
  document.getElementById('btn-refresh-backup').addEventListener('click', async () => {
    await loadGroupsList(true);
    await loadReportsList(false);
    renderBackupDataView();
  });
  document.getElementById('search-backup').addEventListener('input', renderBackupDataView);
  document.getElementById('check-all-backup').addEventListener('change', (e) => {
    const val = e.target.checked;
    document.querySelectorAll('#backup-groups-container .backup-item-cb').forEach(cb => {
      cb.checked = val;
      if (val) STATE.backupSelectedIds.add(cb.dataset.id);
      else STATE.backupSelectedIds.delete(cb.dataset.id);
    });
    updateBackupSelectionUI();
  });
  document.getElementById('btn-download-backup-excel').addEventListener('click', () => {
    exportReportsBackupExcel(Array.from(STATE.backupSelectedIds), STATE.selectedYear);
  });

  // Admin: Hapus Riwayat Cetak/Edit Laporan
  document.getElementById('btn-open-clear-report-history').addEventListener('click', () => openClearReportHistoryModal(''));
  document.getElementById('btn-detail-clear-history').addEventListener('click', () => {
    const grp = buildReportGroupsSummary().find(g => g.key === STATE.selectedReportGroupKey);
    openClearReportHistoryModal(grp ? grp.groupId : '');
  });
  document.getElementById('btn-close-clear-hist').addEventListener('click', closeClearReportHistoryModal);
  document.getElementById('btn-cancel-clear-hist').addEventListener('click', closeClearReportHistoryModal);
  document.getElementById('btn-confirm-clear-hist').addEventListener('click', confirmClearReportHistory);

   // Tambah BAB Baru (Setelah BAB IV) & Refresh Daftar Akun
  const btnAddExtraBab = document.getElementById('btn-add-extra-bab');
  if (btnAddExtraBab) btnAddExtraBab.addEventListener('click', () => window.addExtraBabCard({}));
  const btnRefreshUsers = document.getElementById('btn-refresh-users');
  if (btnRefreshUsers) btnRefreshUsers.addEventListener('click', () => loadUsersList(false));

   // Toolbar Bold & Italic + Shortcut Ctrl+B / Ctrl+I di Form Laporan
  const reportFormEl = document.getElementById('report-form');
  if (reportFormEl) {
    reportFormEl.addEventListener('focusin', (e) => {
      if (e.target && (e.target.tagName === 'TEXTAREA' || (e.target.tagName === 'INPUT' && e.target.type === 'text'))) {
        STATE.lastFocusedField = e.target;
      }
    });
    reportFormEl.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'b') { e.preventDefault(); applyInlineFormat('bold'); }
        else if (k === 'i') { e.preventDefault(); applyInlineFormat('italic'); }
      }
    });
  }
  const btnFmtBold = document.getElementById('btn-fmt-bold');
  const btnFmtItalic = document.getElementById('btn-fmt-italic');
  if (btnFmtBold) btnFmtBold.addEventListener('click', () => applyInlineFormat('bold'));
  if (btnFmtItalic) btnFmtItalic.addEventListener('click', () => applyInlineFormat('italic'));
   
  initAuthUI();
});
