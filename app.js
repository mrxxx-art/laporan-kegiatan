/* ==========================================================================
   SISTEM PEMBUATAN LAPORAN KEGIATAN UMUM + DAFTAR HADIR + DAFTAR BAYAR (V2.1)
   ========================================================================== */

const API_URL = 'https://script.google.com/macros/s/AKfycbyX3bVtMGhQE3gYne279OR9VClJ5QYa6cQtGA7flw5WCJN2tSxchxkPYMLmhVieSNZZ/exec';
const IDLE_LIMIT_MS = 20 * 60 * 1000; // 20 Menit
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB
const CHUNK_CHAR_SIZE = 1200000;

const STORAGE_KEY_SESSION = 'unima_lapkeg_session_v2';
const STORAGE_KEY_IDLE = 'unima_lapkeg_last_activity_v2';

const STATE = {
  token: null,
  user: null,
  coverLogoId: '',
  coverLogoDataUrl: '',
  reportsCache: [],
  skMedia: [],
  lampiranMedia: [],
  idleInterval: null
};

const HARI_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BULAN_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

const GOLONGAN_OPTIONS = [
  'IV/e', 'IV/d', 'IV/c', 'IV/b', 'IV/a',
  'III/d', 'III/c', 'III/b', 'III/a',
  'II/d', 'II/c', 'II/b', 'II/a',
  'I/d', 'I/c', 'I/b', 'I/a',
  'PPPK', 'Honorer'
];

// ==================== INDEXEDDB MEDIA CACHE ====================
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

function formatTanggalIndo(dateStr, withDay = true) {
  if (!dateStr) return '';
  const parts = String(dateStr).split('-');
  if (parts.length !== 3) return dateStr;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (isNaN(d.getTime())) return dateStr;
  const tgl = `${d.getDate()} ${BULAN_ID[d.getMonth()]} ${d.getFullYear()}`;
  return withDay ? `${HARI_ID[d.getDay()]}, ${tgl}` : tgl;
}

function formatRupiah(n) {
  return Number(n || 0).toLocaleString('id-ID');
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

// ==================== PAJAK GOLONGAN OTOMATIS ====================
function getTaxRate(pangkat, golongan) {
  const combined = `${pangkat || ''} ${golongan || ''}`.toUpperCase();
  if (/(HONORER|NON[\s-]?PNS|PPPK|PPK|KONTRAK)/.test(combined)) return 0;
  if (/(^|[^A-Z])IV(\s*\/\s*[A-E]|[^A-Z]|$)/.test(combined)) return 0.15;
  if (/(^|[^A-Z])III(\s*\/\s*[A-D]|[^A-Z]|$)/.test(combined)) return 0.05;
  return 0;
}

// ==================== PDF JUSTIFY & WORD-WRAP HELPERS (TRUE JUSTIFY) ====================
function wrapParagraphLines(doc, text, firstLineW, otherLineW) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let current = '';
  let maxW = firstLineW;

  for (const w of words) {
    const candidate = current ? (current + ' ' + w) : w;
    if (doc.getTextWidth(candidate) <= maxW) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = w;
        maxW = otherLineW;
      } else {
        // Kata sangat panjang -> potong dengan splitTextToSize
        const parts = doc.splitTextToSize(w, maxW);
        for (let i = 0; i < parts.length - 1; i++) {
          lines.push(parts[i]);
          maxW = otherLineW;
        }
        current = parts[parts.length - 1];
      }
    }
  }
  if (current) lines.push(current);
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
  const gap = (maxWidth - wordsWidth) / (words.length - 1);
  if (gap <= 0 || gap > 10) {
    doc.text(line, x, y);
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
  STATE.reportsCache = [];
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
}

function enterAppShell() {
  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  updateUserSidebar();
  startIdleWatcher();
  preloadCoverLogo();
  loadReportsList(true);
  if (STATE.user.role === 'admin') loadUsersList(true);
}

function updateUserSidebar() {
  if (!STATE.user) return;
  document.getElementById('sidebar-username').textContent = STATE.user.namaLengkap || STATE.user.username;
  document.getElementById('sidebar-unit').textContent = STATE.user.unitKerja || '-';
  document.getElementById('sidebar-role-label').textContent = STATE.user.role === 'admin' ? 'Administrator' : 'User';
  document.querySelectorAll('.admin-only').forEach(el => {
    el.classList.toggle('hidden', STATE.user.role !== 'admin');
  });
  const unitInput = document.getElementById('rep-unit-kerja');
  if (unitInput && !unitInput.value && STATE.user.unitKerja) {
    unitInput.value = STATE.user.unitKerja;
  }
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

// ==================== NAVIGASI SPA ====================
function switchView(viewName) {
  document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
  const target = document.getElementById('view-' + viewName);
  const btn = document.querySelector(`.nav-item[data-view="${viewName}"]`);
  if (target) target.classList.add('active');
  if (btn) btn.classList.add('active');

  const titles = {
    'buat-laporan': document.getElementById('rep-id').value ? 'Edit Laporan Kegiatan' : 'Buat Laporan Kegiatan',
    'daftar-laporan': 'Daftar Laporan Kegiatan',
    'admin-users': 'Kelola Akun Pengguna (Admin)',
    'ganti-password': 'Ganti Password Akun'
  };
  document.getElementById('page-title').textContent = titles[viewName] || 'Laporan Kegiatan';
  document.getElementById('sidebar').classList.remove('open');

  if (viewName === 'daftar-laporan') {
    renderReportsTable();
    loadReportsList(true);
  }
  if (viewName === 'admin-users' && STATE.user && STATE.user.role === 'admin') {
    loadUsersList(true);
  }
}

// ==================== FORM DINAMIS ====================
function addSimpleItem(containerId, placeholder, value = '') {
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
}

function renumberList(containerId) {
  const rows = document.querySelectorAll(`#${containerId} > .dyn-row`);
  rows.forEach((r, idx) => {
    const n = r.querySelector('.dyn-num');
    if (n) n.textContent = (idx + 1) + '.';
  });
}

function addWaktuItem(item = {}) {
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
        <input type="date" class="w-tgl-mulai" value="${escapeHtml(item.tanggalMulai || '')}">
      </div>
      <div>
        <small class="muted">Tanggal Selesai (jika >1 hari)</small>
        <input type="date" class="w-tgl-selesai" value="${escapeHtml(item.tanggalSelesai || '')}">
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
}

function addDiagramItem(item = {}) {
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
  row.querySelector('.btn-del').onclick = () => { row.remove(); renumberList('list-diagram'); renderFlowchartPreview(); };
  box.appendChild(row);
  renumberList('list-diagram');
  renderFlowchartPreview();
}

function addSectionBlock(containerId, item = {}) {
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
}

function addPesertaRow(p = {}) {
  const tbody = document.getElementById('peserta-tbody');
  const defaultNominal = document.getElementById('rep-nominal-default').value || '';
  const tr = document.createElement('tr');
  const dlId = 'gol-dl-' + Math.random().toString(36).slice(2, 8);
  const opts = GOLONGAN_OPTIONS.map(g => `<option value="${g}">`).join('');
  tr.innerHTML = `
    <td class="p-no center"></td>
    <td><input type="text" class="p-nama" placeholder="Nama lengkap & gelar" value="${escapeHtml(p.nama || '')}"></td>
    <td><input type="text" class="p-jabatan" placeholder="Mis: Ketua / Anggota" value="${escapeHtml(p.jabatan || '')}"></td>
    <td><input type="text" class="p-pangkat" placeholder="Mis: Pembina" value="${escapeHtml(p.pangkat || '')}"></td>
    <td>
      <input type="text" class="p-golongan" list="${dlId}" placeholder="Mis: IV/a" value="${escapeHtml(p.golongan || '')}">
      <datalist id="${dlId}">${opts}</datalist>
    </td>
    <td><input type="number" class="p-satuan" min="0" placeholder="Rp" value="${escapeHtml(p.satuan !== undefined && p.satuan !== '' ? p.satuan : defaultNominal)}"></td>
    <td class="p-tax center"><span class="badge badge-blue">0%</span></td>
    <td class="center"><button type="button" class="btn-del" style="padding:4px 7px;">✕</button></td>
  `;
  const updateTaxBadge = () => {
    const rate = getTaxRate(tr.querySelector('.p-pangkat').value, tr.querySelector('.p-golongan').value);
    const pct = Math.round(rate * 100);
    const b = tr.querySelector('.p-tax span');
    b.textContent = pct + '%';
    b.className = 'badge ' + (pct === 15 ? 'badge-red' : pct === 5 ? 'badge-blue' : 'badge-green');
  };
  tr.querySelector('.p-pangkat').addEventListener('input', updateTaxBadge);
  tr.querySelector('.p-golongan').addEventListener('input', updateTaxBadge);
  tr.querySelector('.btn-del').onclick = () => { tr.remove(); renumberPeserta(); };
  tbody.appendChild(tr);
  updateTaxBadge();
  renumberPeserta();
}

function renumberPeserta() {
  document.querySelectorAll('#peserta-tbody tr').forEach((tr, i) => {
    tr.querySelector('.p-no').textContent = i + 1;
  });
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
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return { dataUrl, mimeType: 'image/jpeg', width: w, height: h };
}

async function uploadDataUrlToDrive(dataUrl, filename, mimeType, category, onProgress) {
  const base64 = dataUrl.split(',')[1];
  const reportId = document.getElementById('rep-id').value || 'draft';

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

async function handleSkFileUpload(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  for (const f of files) {
    if (f.size > MAX_UPLOAD_BYTES) {
      showToast(`File ${f.name} melebihi batas 100 MB.`, 'error');
      return;
    }
  }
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
          setLoading(true, `Mengurai PDF "${file.name}" halaman ${p}/${pdf.numPages}...`, Math.round((p / pdf.numPages) * 45));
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
          setLoading(true, `Mengunggah halaman ${p}/${pdf.numPages} ke Drive...`, 50 + Math.round((p / pdf.numPages) * 50));
          const fileId = await uploadDataUrlToDrive(dataUrl, pageName, 'image/jpeg', 'sk');
          STATE.skMedia.push({ fileId, name: pageName, dataUrl });
          renderMediaList('sk');
        }
        URL.revokeObjectURL(objUrl);
      } else if (file.type.startsWith('image/')) {
        setLoading(true, `Mengoptimalkan gambar "${file.name}"...`, 30);
        const opt = await optimizeImageFile(file, 1550, 0.85);
        setLoading(true, `Mengunggah "${file.name}" ke Drive...`, 70);
        const fileId = await uploadDataUrlToDrive(opt.dataUrl, file.name, opt.mimeType, 'sk');
        STATE.skMedia.push({ fileId, name: file.name, dataUrl: opt.dataUrl });
        renderMediaList('sk');
      }
      processedCount++;
    }
    showToast(`Berhasil mengunggah ${processedCount} file SK.`, 'success');
  } catch (err) {
    showToast('Gagal memproses SK: ' + err.message, 'error');
  } finally {
    setLoading(false);
    document.getElementById('input-sk-files').value = '';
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
  const list = type === 'sk' ? STATE.skMedia : STATE.lampiranMedia;
  const container = document.getElementById(type === 'sk' ? 'sk-preview-list' : 'lampiran-preview-list');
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

function buildFlowchartSVG(items, layout = 'vertical') {
  if (!items || !items.length) return null;

  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let svgWidth = 680;
  let boxes = [];
  let arrowsSvg = '';
  let totalHeight = 20;

  if (layout === 'vertical') {
    // Ukuran kotak proporsional & tidak terlalu besar
    const boxW = 520, x = (svgWidth - boxW) / 2, gapY = 28;
    const headH = 26, lineH = 15.5;
    let y = 10;
    items.forEach((it, idx) => {
      const descLines = wrapSvgText(it.deskripsi, 68);
      const bodyH = Math.max(24, descLines.length * lineH + 14);
      const boxH = headH + bodyH;
      boxes.push({ x, y, w: boxW, h: boxH, headH, lineH, judul: it.judul, descLines });
      if (idx < items.length - 1 && it.arrow !== 'none') {
        const cx = x + boxW / 2;
        const y1 = y + boxH + 2;
        const y2 = y + boxH + gapY - 5;
        const dash = it.arrow === 'dashed' ? 'stroke-dasharray="5,3"' : '';
        const markerStart = it.arrow === 'both' ? 'marker-start="url(#arr-up)"' : '';
        arrowsSvg += `<line x1="${cx}" y1="${y1}" x2="${cx}" y2="${y2}" stroke="#1e3a8a" stroke-width="2.4" ${dash} ${markerStart} marker-end="url(#arr-dn)" />`;
      }
      y += boxH + gapY;
    });
    totalHeight = y - gapY + 12;
  } else {
    svgWidth = 680;
    const boxW = 290, gapX = 52, gapY = 32, marginX = (svgWidth - (boxW * 2 + gapX)) / 2;
    const headH = 25, lineH = 15;
    const rows = Math.ceil(items.length / 2);
    let y = 10;
    for (let r = 0; r < rows; r++) {
      const i1 = r * 2;
      const i2 = r * 2 + 1;
      const leftToRight = (r % 2 === 0);
      const d1 = items[i1] ? wrapSvgText(items[i1].deskripsi, 36) : [];
      const d2 = items[i2] ? wrapSvgText(items[i2].deskripsi, 36) : [];
      const rowH = headH + Math.max(28, Math.max(d1.length, d2.length) * lineH + 14);

      if (items[i1]) {
        const bx = leftToRight ? marginX : marginX + boxW + gapX;
        boxes[i1] = { x: bx, y, w: boxW, h: rowH, headH, lineH, judul: items[i1].judul, descLines: d1 };
      }
      if (items[i2]) {
        const bx = leftToRight ? marginX + boxW + gapX : marginX;
        boxes[i2] = { x: bx, y, w: boxW, h: rowH, headH, lineH, judul: items[i2].judul, descLines: d2 };
      }
      y += rowH + gapY;
    }
    totalHeight = y - gapY + 12;

    for (let idx = 0; idx < items.length - 1; idx++) {
      const it = items[idx];
      if (it.arrow === 'none') continue;
      const a = boxes[idx], b = boxes[idx + 1];
      if (!a || !b) continue;
      const dash = it.arrow === 'dashed' ? 'stroke-dasharray="5,3"' : '';
      const sameRow = Math.abs(a.y - b.y) < 5;
      if (sameRow) {
        const midY = a.y + a.h / 2;
        if (b.x > a.x) {
          arrowsSvg += `<line x1="${a.x + a.w + 2}" y1="${midY}" x2="${b.x - 6}" y2="${midY}" stroke="#1e3a8a" stroke-width="2.4" ${dash} marker-end="url(#arr-dn)" />`;
        } else {
          arrowsSvg += `<line x1="${a.x - 2}" y1="${midY}" x2="${b.x + b.w + 6}" y2="${midY}" stroke="#1e3a8a" stroke-width="2.4" ${dash} marker-end="url(#arr-dn)" />`;
        }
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
    const bodyTop = b.y + b.headH;
    const bodyH = b.h - b.headH;
    const textBlockH = b.descLines.length * b.lineH;
    const firstLineY = bodyTop + (bodyH - textBlockH) / 2 + b.lineH * 0.78;

    boxesSvg += `
      <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="7" fill="#f8fafc" stroke="#1e3a8a" stroke-width="1.8"/>
      <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.headH}" rx="7" fill="#1e3a8a"/>
      <rect x="${b.x}" y="${b.y + b.headH - 8}" width="${b.w}" height="8" fill="#1e3a8a"/>
      <text x="${cx}" y="${b.y + b.headH * 0.67}" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">${esc(b.judul.toUpperCase())}</text>
    `;
    // Deskripsi RATA TENGAH (horizontal & vertikal)
    b.descLines.forEach((ln, li) => {
      boxesSvg += `<text x="${cx}" y="${firstLineY + li * b.lineH}" text-anchor="middle" fill="#1e293b" font-family="Arial, sans-serif" font-size="11">${esc(ln)}</text>`;
    });
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${totalHeight}" viewBox="0 0 ${svgWidth} ${totalHeight}">
    <defs>
      <marker id="arr-dn" markerWidth="9" markerHeight="9" refX="6.5" refY="3.2" orient="auto">
        <polygon points="0 0, 8 3.2, 0 6.4" fill="#1e3a8a"/>
      </marker>
      <marker id="arr-up" markerWidth="9" markerHeight="9" refX="1.5" refY="3.2" orient="auto">
        <polygon points="8 0, 0 3.2, 8 6.4" fill="#1e3a8a"/>
      </marker>
    </defs>
    <rect width="100%" height="100%" fill="#ffffff"/>
    ${arrowsSvg}
    ${boxesSvg}
  </svg>`;
  return { svg, width: svgWidth, height: totalHeight };
}

function renderFlowchartPreview() {
  const items = getDiagramItemsFromForm();
  const layout = document.getElementById('rep-diagram-layout').value;
  const box = document.getElementById('flowchart-preview-box');
  if (!items.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  const built = buildFlowchartSVG(items, layout);
  box.innerHTML = built.svg;
  box.classList.remove('hidden');
}

function svgToPngDataUrl(svgObj) {
  return new Promise((resolve) => {
    if (!svgObj) return resolve(null);
    const scale = 2.5;
    const img = new Image();
    const svgBlob = new Blob([svgObj.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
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

// ==================== KOLEKSI & POPULASI DATA FORM ====================
function collectSimpleList(containerId) {
  const out = [];
  document.querySelectorAll(`#${containerId} > .dyn-row textarea`).forEach(t => {
    if (t.value.trim()) out.push(t.value.trim());
  });
  return out;
}

function collectSectionBlocks(containerId) {
  const out = [];
  document.querySelectorAll(`#${containerId} > .dyn-row`).forEach(r => {
    const judul = r.querySelector('.sec-judul').value.trim();
    const subItems = [];
    r.querySelectorAll('.sec-sub').forEach(t => {
      if (t.value.trim()) subItems.push(t.value.trim());
    });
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
    if (subKegiatan || tanggalMulai || tempat) {
      waktuTempat.push({ subKegiatan, tanggalMulai, tanggalSelesai, tempat });
    }
  });

  const peserta = [];
  document.querySelectorAll('#peserta-tbody tr').forEach(tr => {
    const nama = tr.querySelector('.p-nama').value.trim();
    const jabatan = tr.querySelector('.p-jabatan').value.trim();
    const pangkat = tr.querySelector('.p-pangkat').value.trim();
    const golongan = tr.querySelector('.p-golongan').value.trim();
    const satuan = Number(tr.querySelector('.p-satuan').value || 0);
    if (nama) peserta.push({ nama, jabatan, pangkat, golongan, satuan });
  });

  return {
    id: document.getElementById('rep-id').value || '',
    unitKerja: document.getElementById('rep-unit-kerja').value.trim(),
    nomorSk: document.getElementById('rep-nomor-sk').value.trim(),
    tanggalSk: document.getElementById('rep-tanggal-sk').value,
    judulSk: document.getElementById('rep-judul-sk').value.trim(),
    judulLaporan: document.getElementById('rep-judul-laporan').value.trim(),
    skFiles: STATE.skMedia.map(m => ({ fileId: m.fileId, name: m.name })),
    latarBelakang: document.getElementById('rep-latar-belakang').value.trim(),
    dasarIntro: document.getElementById('rep-dasar-intro').value.trim(),
    dasarKegiatan: collectSimpleList('list-dasar'),
    tujuanIntro: document.getElementById('rep-tujuan-intro').value.trim(),
    tujuanKegiatan: collectSimpleList('list-tujuan'),
    manfaatIntro: document.getElementById('rep-manfaat-intro').value.trim(),
    manfaatKegiatan: collectSimpleList('list-manfaat'),
    sasaranIntro: document.getElementById('rep-sasaran-intro').value.trim(),
    sasaranKegiatan: collectSimpleList('list-sasaran'),
    waktuTempat,
    diagramLayout: document.getElementById('rep-diagram-layout').value,
    diagramAlur: getDiagramItemsFromForm(),
    kegiatanIntro: document.getElementById('rep-kegiatan-intro').value.trim(),
    kegiatanDilaksanakan: collectSectionBlocks('list-kegiatan'),
    konseptualIntro: document.getElementById('rep-konseptual-intro').value.trim(),
    konseptual: collectSectionBlocks('list-konseptual'),
    hasilKegiatan: collectSectionBlocks('list-hasil'),
    kesimpulan: document.getElementById('rep-kesimpulan').value.trim(),
    rekomendasiIntro: document.getElementById('rep-rekomendasi-intro').value.trim(),
    rekomendasiKebijakan: collectSimpleList('list-rekomendasi'),
    lampiranFiles: STATE.lampiranMedia.map(m => ({ fileId: m.fileId, name: m.name, caption: m.caption || '' })),
    nominalDefault: Number(document.getElementById('rep-nominal-default').value || 0),
    namaPpk: document.getElementById('rep-nama-ppk').value.trim(),
    nipPpk: document.getElementById('rep-nip-ppk').value.trim(),
    namaBendahara: document.getElementById('rep-nama-bendahara').value.trim(),
    nipBendahara: document.getElementById('rep-nip-bendahara').value.trim(),
    peserta
  };
}

function resetReportForm() {
  document.getElementById('report-form').reset();
  document.getElementById('rep-id').value = '';
  document.getElementById('edit-mode-badge').textContent = 'Laporan Baru';
  document.getElementById('page-title').textContent = 'Buat Laporan Kegiatan';
  if (STATE.user && STATE.user.unitKerja) {
    document.getElementById('rep-unit-kerja').value = STATE.user.unitKerja;
  }
  ['list-dasar', 'list-tujuan', 'list-manfaat', 'list-sasaran', 'list-waktu', 'list-diagram', 'list-kegiatan', 'list-konseptual', 'list-hasil', 'list-rekomendasi'].forEach(id => {
    document.getElementById(id).innerHTML = '';
  });
  document.getElementById('peserta-tbody').innerHTML = '';
  STATE.skMedia = [];
  STATE.lampiranMedia = [];
  renderMediaList('sk');
  renderMediaList('lampiran');
  renderFlowchartPreview();
  addWaktuItem();
  addPesertaRow();
}

async function populateFormForEdit(report) {
  resetReportForm();
  document.getElementById('rep-id').value = report.id || '';
  document.getElementById('edit-mode-badge').textContent = 'Mode Edit: ' + (report.judulLaporan || report.id);
  document.getElementById('rep-unit-kerja').value = report.unitKerja || '';
  document.getElementById('rep-nomor-sk').value = report.nomorSk || '';
  document.getElementById('rep-tanggal-sk').value = report.tanggalSk || '';
  document.getElementById('rep-judul-sk').value = report.judulSk || '';
  document.getElementById('rep-judul-laporan').value = report.judulLaporan || '';
  document.getElementById('rep-latar-belakang').value = report.latarBelakang || '';
  document.getElementById('rep-dasar-intro').value = report.dasarIntro || '';
  document.getElementById('rep-tujuan-intro').value = report.tujuanIntro || '';
  document.getElementById('rep-manfaat-intro').value = report.manfaatIntro || '';
  document.getElementById('rep-sasaran-intro').value = report.sasaranIntro || '';
  document.getElementById('rep-diagram-layout').value = report.diagramLayout || 'vertical';
  document.getElementById('rep-kegiatan-intro').value = report.kegiatanIntro || '';
  document.getElementById('rep-konseptual-intro').value = report.konseptualIntro || '';
  document.getElementById('rep-kesimpulan').value = report.kesimpulan || '';
  document.getElementById('rep-rekomendasi-intro').value = report.rekomendasiIntro || '';
  document.getElementById('rep-nominal-default').value = report.nominalDefault || '';
  document.getElementById('rep-nama-ppk').value = report.namaPpk || '';
  document.getElementById('rep-nip-ppk').value = report.nipPpk || '';
  document.getElementById('rep-nama-bendahara').value = report.namaBendahara || '';
  document.getElementById('rep-nip-bendahara').value = report.nipBendahara || '';

  (report.dasarKegiatan || []).forEach(v => addSimpleItem('list-dasar', '', v));
  (report.tujuanKegiatan || []).forEach(v => addSimpleItem('list-tujuan', '', v));
  (report.manfaatKegiatan || []).forEach(v => addSimpleItem('list-manfaat', '', v));
  (report.sasaranKegiatan || []).forEach(v => addSimpleItem('list-sasaran', '', v));

  document.getElementById('list-waktu').innerHTML = '';
  if ((report.waktuTempat || []).length) (report.waktuTempat || []).forEach(w => addWaktuItem(w));
  else addWaktuItem();

  (report.diagramAlur || []).forEach(d => addDiagramItem(d));
  (report.kegiatanDilaksanakan || []).forEach(s => addSectionBlock('list-kegiatan', s));
  (report.konseptual || []).forEach(s => addSectionBlock('list-konseptual', s));
  (report.hasilKegiatan || []).forEach(s => addSectionBlock('list-hasil', s));
  (report.rekomendasiKebijakan || []).forEach(v => addSimpleItem('list-rekomendasi', '', v));

  document.getElementById('peserta-tbody').innerHTML = '';
  if ((report.peserta || []).length) (report.peserta || []).forEach(p => addPesertaRow(p));
  else addPesertaRow();

  STATE.skMedia = (report.skFiles || []).map(f => ({ fileId: f.fileId, name: f.name, dataUrl: '' }));
  STATE.lampiranMedia = (report.lampiranFiles || []).map(f => ({ fileId: f.fileId, name: f.name, caption: f.caption || '', dataUrl: '' }));
  renderFlowchartPreview();
  switchView('buat-laporan');

  await ensureMediaDataUrls([...STATE.skMedia, ...STATE.lampiranMedia]);
  renderMediaList('sk');
  renderMediaList('lampiran');
}

// ==================== DAFTAR LAPORAN & KELOMPOK SK (MULTI-KEGIATAN) ====================
async function loadReportsList(silent = false) {
  if (!silent) setLoading(true, 'Memuat daftar laporan...');
  try {
    const res = await apiCall('listReports', {}, silent);
    STATE.reportsCache = res.reports || [];
    renderReportsTable();
    populateGroupDropdowns();
  } catch (e) {
    if (!silent) showToast('Gagal memuat daftar laporan.', 'error');
  } finally {
    if (!silent) setLoading(false);
  }
}

function populateGroupDropdowns() {
  const groupsMap = new Map();
  const nomorSet = new Set();
  const judulSet = new Set();

  STATE.reportsCache.forEach(r => {
    if (r.nomorSk) nomorSet.add(r.nomorSk);
    if (r.judulSk) judulSet.add(r.judulSk);
    if (r.nomorSk || r.judulSk) {
      // Kelompokkan utama berdasarkan Nomor SK (atau Judul SK jika Nomor SK kosong) agar banyak kegiatan dalam 1 SK pasti menyatu
      const groupKey = r.nomorSk ? ('NO:' + normKey(r.nomorSk)) : ('JD:' + normKey(r.judulSk));
      if (!groupsMap.has(groupKey)) {
        groupsMap.set(groupKey, {
          nomorSk: r.nomorSk || '',
          judulSk: r.judulSk || '',
          tanggalSk: r.tanggalSk || '',
          sampleReportId: r.id,
          count: 1
        });
      } else {
        const g = groupsMap.get(groupKey);
        g.count++;
        if (!g.judulSk && r.judulSk) g.judulSk = r.judulSk;
        if (!g.tanggalSk && r.tanggalSk) g.tanggalSk = r.tanggalSk;
      }
    }
  });

  document.getElementById('datalist-nomor-sk').innerHTML = Array.from(nomorSet).map(v => `<option value="${escapeHtml(v)}">`).join('');
  document.getElementById('datalist-judul-sk').innerHTML = Array.from(judulSet).map(v => `<option value="${escapeHtml(v)}">`).join('');

  // Dropdown Cetak Daftar Bayar Per Kelompok
  const sel = document.getElementById('select-kelompok-bayar');
  const prev = sel.value;
  sel.innerHTML = '<option value="">-- Pilih Kelompok SK --</option>';
  groupsMap.forEach((g) => {
    const opt = document.createElement('option');
    opt.value = `${g.nomorSk}|||${g.judulSk}`;
    opt.textContent = `[${g.count} Kegiatan] SK: ${g.nomorSk || '-'} — ${g.judulSk || '(Tanpa Judul SK)'}`;
    sel.appendChild(opt);
  });
  if (prev) sel.value = prev;

  // Dropdown Salin Cepat Kelompok SK pada form Buat Laporan
  const copySel = document.getElementById('select-copy-group');
  if (copySel) {
    const prevCopy = copySel.value;
    copySel.innerHTML = '<option value="">-- Buat Kelompok SK Baru / Pilih Kelompok Tersimpan --</option>';
    groupsMap.forEach((g) => {
      const opt = document.createElement('option');
      opt.value = g.sampleReportId;
      opt.textContent = `SK: ${g.nomorSk || '-'} — ${g.judulSk || '(Tanpa Judul SK)'} (${g.count} kegiatan)`;
      copySel.appendChild(opt);
    });
    if (prevCopy) copySel.value = prevCopy;
  }
}

function renderReportsTable() {
  const q = (document.getElementById('search-reports').value || '').toLowerCase();
  const tbody = document.getElementById('reports-tbody');
  const filtered = STATE.reportsCache.filter(r =>
    (`${r.judulLaporan} ${r.unitKerja} ${r.nomorSk} ${r.judulSk} ${r.createdBy}`).toLowerCase().includes(q)
  );
  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="center muted">Belum ada laporan tersimpan.</td></tr>';
    return;
  }
  tbody.innerHTML = '';
  filtered.forEach((r, idx) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="center">${idx + 1}</td>
      <td>
        <b>${escapeHtml(r.judulLaporan)}</b><br>
        <small class="muted">${escapeHtml(r.unitKerja || '-')}</small>
      </td>
      <td>
        <div>${escapeHtml(r.judulSk || '-')}</div>
        <small class="muted">SK: ${escapeHtml(r.nomorSk || '-')}</small>
      </td>
      <td><small>${escapeHtml(r.createdBy)}</small></td>
      <td>
        <div class="action-stack">
          <button class="btn btn-xs btn-primary" onclick="exportReportById('${r.id}','word')">Word</button>
          <button class="btn btn-xs btn-danger" onclick="exportReportById('${r.id}','pdf')">PDF</button>
          <button class="btn btn-xs btn-success" onclick="exportReportById('${r.id}','excel')">Excel</button>
        </div>
      </td>
      <td>
        <div class="action-stack">
          <button class="btn btn-xs btn-secondary" onclick="exportAttendanceById('${r.id}','pdf')">Hadir PDF</button>
          <button class="btn btn-xs btn-outline" onclick="exportAttendanceById('${r.id}','excel')">Hadir XLS</button>
          <button class="btn btn-xs btn-warn" onclick="exportPayrollSingleById('${r.id}','pdf')">Bayar PDF</button>
          <button class="btn btn-xs btn-outline" onclick="exportPayrollSingleById('${r.id}','excel')">Bayar XLS</button>
        </div>
      </td>
      <td>
        <div class="action-stack">
          <button class="btn btn-xs btn-outline" onclick="editReportById('${r.id}')">Edit</button>
          <button class="btn btn-xs btn-del" onclick="deleteReportById('${r.id}')">Hapus</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

async function fetchFullReport(id) {
  const res = await apiCall('getReport', { id });
  return res.report;
}

window.editReportById = async function (id) {
  setLoading(true, 'Membuka data laporan...');
  try {
    const rep = await fetchFullReport(id);
    await populateFormForEdit(rep);
  } catch (e) {} finally {
    setLoading(false);
  }
};

window.deleteReportById = async function (id) {
  if (!confirm('Hapus laporan ini secara permanen?')) return;
  setLoading(true, 'Menghapus laporan...');
  try {
    await apiCall('deleteReport', { id });
    showToast('Laporan dihapus.', 'success');
    await loadReportsList(true);
  } catch (e) {} finally {
    setLoading(false);
  }
};

// ==================== VALIDASI CETAK & STRUKTUR KONDISIONAL BAB ====================
function validateBeforePrint(report) {
  const validWaktu = (report.waktuTempat || []).filter(w => w.tanggalMulai && w.tempat);
  if (!validWaktu.length) {
    showToast('Gagal mencetak! Waktu dan Tempat Pelaksanaan WAJIB diisi (minimal 1 tanggal & lokasi).', 'error');
    return false;
  }
  return true;
}

function buildDynamicChapters(report) {
  const chapters = [];
  const letters = ['A', 'B', 'C', 'D', 'E'];

  const b1 = [];
  if (report.latarBelakang) b1.push({ key: 'latar', title: 'Latar Belakang', type: 'paragraphs', text: report.latarBelakang });
  if ((report.dasarKegiatan || []).length) b1.push({ key: 'dasar', title: 'Dasar Kegiatan', type: 'list', intro: report.dasarIntro, items: report.dasarKegiatan });
  if ((report.tujuanKegiatan || []).length) b1.push({ key: 'tujuan', title: 'Tujuan Kegiatan', type: 'list', intro: report.tujuanIntro, items: report.tujuanKegiatan });
  if ((report.manfaatKegiatan || []).length) b1.push({ key: 'manfaat', title: 'Manfaat Kegiatan', type: 'list', intro: report.manfaatIntro, items: report.manfaatKegiatan });
  if (b1.length) chapters.push({ title: 'PENDAHULUAN', subs: b1 });

  const b2 = [];
  if ((report.sasaranKegiatan || []).length) b2.push({ key: 'sasaran', title: 'Sasaran Kegiatan', type: 'list', intro: report.sasaranIntro, items: report.sasaranKegiatan });
  const validWaktu = (report.waktuTempat || []).filter(w => w.tanggalMulai || w.tempat);
  if (validWaktu.length) b2.push({ key: 'waktu', title: 'Waktu dan Tempat Pelaksanaan', type: 'waktu', items: validWaktu });
  if ((report.diagramAlur || []).length) b2.push({ key: 'diagram', title: 'Diagram Alur', type: 'diagram', items: report.diagramAlur, layout: report.diagramLayout || 'vertical' });
  if (b2.length) chapters.push({ title: 'PELAKSANAAN KEGIATAN', subs: b2 });

  const b3 = [];
  if ((report.kegiatanDilaksanakan || []).length) b3.push({ key: 'kegiatan', title: 'Kegiatan Yang Dilaksanakan', type: 'blocks', intro: report.kegiatanIntro, blocks: report.kegiatanDilaksanakan });
  if ((report.konseptual || []).length) b3.push({ key: 'konseptual', title: 'Konseptual', type: 'blocks', intro: report.konseptualIntro, blocks: report.konseptual });
  if ((report.hasilKegiatan || []).length) b3.push({ key: 'hasil', title: 'Hasil Kegiatan', type: 'blocks', intro: '', blocks: report.hasilKegiatan });
  if (b3.length) chapters.push({ title: 'HASIL PELAKSANAAN KEGIATAN', subs: b3 });

  const b4 = [];
  if (report.kesimpulan) b4.push({ key: 'kesimpulan', title: 'Kesimpulan', type: 'paragraphs', text: report.kesimpulan });
  if ((report.rekomendasiKebijakan || []).length) b4.push({ key: 'rekomendasi', title: 'Rekomendasi Kebijakan', type: 'list', intro: report.rekomendasiIntro, items: report.rekomendasiKebijakan });
  if (b4.length) chapters.push({ title: 'PENUTUP', subs: b4 });

  chapters.forEach((ch, ci) => {
    ch.babLabel = 'BAB ' + toRomanUpper(ci + 1);
    ch.subs.forEach((s, si) => { s.letter = letters[si] || String(si + 1); });
  });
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
    await ensureMediaDataUrls([...skList, ...lampList]);

    const diagSvg = (report.diagramAlur || []).length ? buildFlowchartSVG(report.diagramAlur, report.diagramLayout || 'vertical') : null;
    const diagPng = diagSvg ? await svgToPngDataUrl(diagSvg) : null;

    if (format === 'pdf') {
      await generateReportPDF(report, skList, lampList, diagPng);
    } else if (format === 'word') {
      await generateReportDOCX(report, skList, lampList, diagPng);
    } else if (format === 'excel') {
      await generateReportExcel(report);
    }
    showToast(`Laporan berhasil diekspor ke ${format.toUpperCase()}.`, 'success');
  } catch (err) {
    showToast('Gagal mengekspor laporan: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
};

// -------------------- 1. GENERATOR PDF A4 (SPASI 1,5 | TRUE JUSTIFY | HALAMAN i | DIAGRAM FIT) --------------------
async function generateReportPDF(report, skList, lampList, diagPng) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210, pageH = 297, mL = 25.4, mR = 25.4, mT = 25.4, mB = 25.4;
  const contentW = pageW - mL - mR;
  const maxY = pageH - mB - 8;
  const LINE_H = 6.8;          // Spasi 1,5 untuk Times New Roman 12pt
  const FIRST_INDENT = 10.0;   // Indentasi baris pertama paragraf (1 cm ke dalam)

  const chapters = buildDynamicChapters(report);
  const tocEntries = [];
  const pageFooters = {}; // Cover (halaman 1) sengaja TIDAK diisi agar tanpa nomor halaman

  // === HALAMAN 1: COVER (TANPA NOMOR HALAMAN) ===
  doc.setFont('times', 'bold');
  doc.setFontSize(18);
  doc.text('LAPORAN KEGIATAN', pageW / 2, 48, { align: 'center' });

  doc.setFontSize(15);
  const judulCover = `“${report.judulLaporan || 'NAMA KEGIATAN'}”`;
  const judulLines = doc.splitTextToSize(judulCover, contentW - 10);
  doc.text(judulLines, pageW / 2, 62, { align: 'center' });

  if (STATE.coverLogoDataUrl) {
    const dim = await getImageDimensions(STATE.coverLogoDataUrl);
    const maxLogo = 78;
    const ratio = Math.min(maxLogo / dim.w, maxLogo / dim.h);
    const lw = dim.w * ratio, lh = dim.h * ratio;
    const fmt = STATE.coverLogoDataUrl.includes('image/png') ? 'PNG' : 'JPEG';
    doc.addImage(STATE.coverLogoDataUrl, fmt, (pageW - lw) / 2, 102, lw, lh);
  }

  doc.setFontSize(14);
  doc.text('KEMENTERIAN PENDIDIKAN TINGGI,', pageW / 2, 232, { align: 'center' });
  doc.text('SAINS, DAN TEKNOLOGI', pageW / 2, 240, { align: 'center' });
  doc.text('UNIVERSITAS NEGERI MANADO', pageW / 2, 248, { align: 'center' });
  const tahun = (report.waktuTempat[0] && report.waktuTempat[0].tanggalMulai)
    ? report.waktuTempat[0].tanggalMulai.slice(0, 4)
    : new Date().getFullYear();
  doc.text(String(tahun), pageW / 2, 256, { align: 'center' });

  // Halaman setelah cover langsung dimulai dari 'i'
  let romanCounter = 1;

  // === SURAT KEPUTUSAN (1 GAMBAR = 1 HALAMAN, AMAN DARI NOMOR HALAMAN) ===
  const validSk = skList.filter(s => s.dataUrl);
  if (validSk.length) {
    const skStartRoman = toRoman(romanCounter);
    tocEntries.push({ label: 'SURAT KEPUTUSAN', pageLabel: skStartRoman, bold: true, indent: 0 });
    for (let i = 0; i < validSk.length; i++) {
      doc.addPage();
      const curPage = doc.internal.getNumberOfPages();
      pageFooters[curPage] = toRoman(romanCounter++);

      let imgTop = 14;
      if (i === 0) {
        doc.setFont('times', 'bold');
        doc.setFontSize(12);
        doc.text('SURAT KEPUTUSAN', pageW / 2, 16, { align: 'center' });
        imgTop = 21;
      }
      const availW = pageW - 24;
      const availH = pageH - imgTop - 22;
      const dim = await getImageDimensions(validSk[i].dataUrl);
      const scale = Math.min(availW / dim.w, availH / dim.h);
      const iw = dim.w * scale, ih = dim.h * scale;
      const fmt = validSk[i].dataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      doc.addImage(validSk[i].dataUrl, fmt, (pageW - iw) / 2, imgTop + (availH - ih) / 2, iw, ih);
    }
  }

  // === PLACEHOLDER DAFTAR ISI ===
  doc.addPage();
  const tocPageNum = doc.internal.getNumberOfPages();
  const tocRoman = toRoman(romanCounter++);
  pageFooters[tocPageNum] = tocRoman;
  tocEntries.push({ label: 'DAFTAR ISI', pageLabel: tocRoman, bold: true, indent: 0 });

  // === HALAMAN ISI (ANGKA ARAB MULAI 1) ===
  let arabicCounter = 0;
  let curY = mT;

  const newArabicPage = () => {
    doc.addPage();
    arabicCounter++;
    pageFooters[doc.internal.getNumberOfPages()] = String(arabicCounter);
    curY = mT;
  };

  const ensureSpace = (needed) => {
    if (curY + needed > maxY) newArabicPage();
  };

  // Helper Paragraf Justify + Indentasi Baris Pertama + Spasi 1,5
  const writeJustifiedParagraphs = (text, indentLeft = 0, useFirstLineIndent = true) => {
    const paras = String(text || '').split(/\n+/).map(p => p.trim()).filter(Boolean);
    doc.setFont('times', 'normal');
    doc.setFontSize(12);
    const fIndent = useFirstLineIndent ? FIRST_INDENT : 0;

    paras.forEach(p => {
      const firstW = contentW - indentLeft - fIndent;
      const otherW = contentW - indentLeft;
      const lines = wrapParagraphLines(doc, p, firstW, otherW);
      lines.forEach((ln, li) => {
        ensureSpace(LINE_H);
        const isFirst = li === 0;
        const isLast = li === lines.length - 1;
        const xPos = mL + indentLeft + (isFirst ? fIndent : 0);
        const wAvail = isFirst ? firstW : otherW;
        if (isLast) doc.text(ln, xPos, curY);
        else drawJustifiedLine(doc, ln, xPos, curY, wAvail);
        curY += LINE_H;
      });
      curY += 2.2;
    });
  };

  // Helper Item Bernomor / Bullet Justify + Spasi 1,5
  const writeJustifiedListItem = (marker, text, markerX, textX) => {
    doc.setFont('times', 'normal');
    doc.setFontSize(12);
    const wAvail = (pageW - mR) - textX;
    const lines = wrapParagraphLines(doc, text, wAvail, wAvail);
    ensureSpace(Math.min(lines.length, 2) * LINE_H);
    doc.text(marker, markerX, curY);
    lines.forEach((ln, li) => {
      ensureSpace(LINE_H);
      const isLast = li === lines.length - 1;
      if (isLast) doc.text(ln, textX, curY);
      else drawJustifiedLine(doc, ln, textX, curY, wAvail);
      curY += LINE_H;
    });
    curY += 1.2;
  };

  for (const ch of chapters) {
    newArabicPage();
    tocEntries.push({ label: `${ch.babLabel} ${ch.title}`, pageLabel: String(arabicCounter), bold: true, indent: 0 });

    doc.setFont('times', 'bold');
    doc.setFontSize(13);
    doc.text(ch.babLabel, pageW / 2, curY, { align: 'center' });
    curY += 6.8;
    doc.text(ch.title, pageW / 2, curY, { align: 'center' });
    curY += 10;

    for (const sub of ch.subs) {
      // Khusus Diagram Alur: pastikan jika ruang tersisa terlalu kecil (<62mm), judul ikut pindah bersama diagram agar tidak ada ruang kosong di bawah judul
      if (sub.type === 'diagram' && diagPng) {
        if (maxY - curY < 62) newArabicPage();
      } else {
        ensureSpace(18);
      }

      tocEntries.push({ label: `${sub.letter}. ${sub.title}`, pageLabel: String(arabicCounter), bold: false, indent: 6 });

      doc.setFont('times', 'bold');
      doc.setFontSize(12);
      doc.text(`${sub.letter}. ${sub.title}`, mL, curY);
      curY += 7.2;

      if (sub.type === 'paragraphs') {
        writeJustifiedParagraphs(sub.text, 0, true);
      } else if (sub.type === 'list') {
        if (sub.intro) writeJustifiedParagraphs(sub.intro, 0, true);
        sub.items.forEach((it, idx) => {
          writeJustifiedListItem(`${idx + 1}.`, it, mL + 3, mL + 10);
        });
        curY += 2;
      } else if (sub.type === 'waktu') {
        doc.setFontSize(12);
        sub.items.forEach((w, idx) => {
          ensureSpace(22);
          if (w.subKegiatan) {
            doc.setFont('times', 'bold');
            const sLines = wrapParagraphLines(doc, `${idx + 1}. ${w.subKegiatan}`, contentW - 4, contentW - 4);
            sLines.forEach(ln => { doc.text(ln, mL + 2, curY); curY += LINE_H; });
          }
          doc.setFont('times', 'normal');
          const tglText = (w.tanggalSelesai && w.tanggalSelesai !== w.tanggalMulai)
            ? `${formatTanggalIndo(w.tanggalMulai)} s.d. ${formatTanggalIndo(w.tanggalSelesai)}`
            : formatTanggalIndo(w.tanggalMulai);
          doc.text('Hari/Tanggal', mL + 7, curY);
          doc.text(`: ${tglText}`, mL + 38, curY);
          curY += LINE_H;
          doc.text('Lokasi', mL + 7, curY);
          const locLines = wrapParagraphLines(doc, `: ${w.tempat}`, contentW - 38, contentW - 38);
          locLines.forEach(ln => { doc.text(ln, mL + 38, curY); curY += LINE_H; });
          curY += 2.5;
        });
      } else if (sub.type === 'diagram' && diagPng) {
        // Skala proporsional agar langsung pas di bawah judul C. Diagram Alur (tidak loncat ke halaman baru)
        const availH = Math.max(55, maxY - curY - 4);
        const naturalScale = (contentW * 0.86) / diagPng.width;
        let iw = diagPng.width * naturalScale;
        let ih = diagPng.height * naturalScale;
        if (ih > availH) {
          const fitScale = availH / diagPng.height;
          ih = availH;
          iw = diagPng.width * fitScale;
        }
        doc.addImage(diagPng.dataUrl, 'PNG', mL + (contentW - iw) / 2, curY, iw, ih);
        curY += ih + 6;
      } else if (sub.type === 'blocks') {
        if (sub.intro) writeJustifiedParagraphs(sub.intro, 0, true);
        sub.blocks.forEach((blk, bi) => {
          ensureSpace(14);
          if (blk.judul) {
            doc.setFont('times', 'bold');
            doc.setFontSize(12);
            const jLines = wrapParagraphLines(doc, `${bi + 1}. ${blk.judul}`, contentW - 4, contentW - 4);
            jLines.forEach((ln, li) => {
              ensureSpace(LINE_H);
              const isLast = li === jLines.length - 1;
              if (isLast) doc.text(ln, mL + 2, curY);
              else drawJustifiedLine(doc, ln, mL + 2, curY, contentW - 4);
              curY += LINE_H;
            });
          }
          (blk.subItems || []).forEach((st) => {
            writeJustifiedListItem('•', st, mL + 8, mL + 13);
          });
          curY += 2;
        });
      }
      curY += 2.5;
    }
  }

  // === LAMPIRAN ===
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
      const maxW = contentW - 8, maxImgH = slotH - 12;
      const scale = Math.min(maxW / dim.w, maxImgH / dim.h);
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
        doc.text(`Gambar ${i + 1}. ${item.caption}`, pageW / 2, curY, { align: 'center', maxWidth: contentW });
        curY += 7;
      } else {
        curY += 6;
      }
    }
  }

  // === RENDER DAFTAR ISI OTOMATIS ===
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
    const labelText = ent.label;
    const pageText = ent.pageLabel;
    doc.text(labelText, xStart, ty);
    doc.text(pageText, pageW - mR, ty, { align: 'right' });

    const labelW = doc.getTextWidth(labelText);
    const pageWNum = doc.getTextWidth(pageText);
    const dotStart = xStart + labelW + 2;
    const dotEnd = pageW - mR - pageWNum - 2;
    if (dotEnd > dotStart + 4) {
      doc.setFont('times', 'normal');
      let dots = '';
      while (doc.getTextWidth(dots + '.') < (dotEnd - dotStart)) dots += '.';
      doc.text(dots, dotStart, ty);
    }
    ty += ent.bold ? 7.5 : 6.8;
  });

  // === RENDER NOMOR HALAMAN (COVER = TANPA NOMOR, HALAMAN 2 = i) ===
  const totalPages = doc.internal.getNumberOfPages();
  for (let p = 2; p <= totalPages; p++) {
    if (!pageFooters[p]) continue;
    doc.setPage(p);
    doc.setFont('times', 'normal');
    doc.setFontSize(10.5);
    doc.text(pageFooters[p], pageW / 2, pageH - 12, { align: 'center' });
  }

  const safeTitle = (report.judulLaporan || 'Laporan_Kegiatan').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60);
  doc.save(`Laporan_${safeTitle}.pdf`);
}

// -------------------- 2. GENERATOR WORD (.DOCX ASLI A4 | SPASI 1,5 | JUSTIFY | HALAMAN i) --------------------
async function generateReportDOCX(report, skList, lampList, diagPng) {
  const {
    Document, Packer, Paragraph, TextRun, ImageRun, AlignmentType,
    PageBreak, Footer, PageNumber, NumberFormat, SectionType, TabStopType
  } = window.docx;

  const A4_PROPS = {
    page: {
      size: { width: 11906, height: 16838 },
      margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 }
    }
  };
  const makeFooter = () => ({
    default: new Footer({
      children: [new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ children: [PageNumber.CURRENT], font: 'Times New Roman', size: 22 })]
      })]
    })
  });

  const chapters = buildDynamicChapters(report);
  const validSk = skList.filter(s => s.dataUrl);
  const validLamp = lampList.filter(l => l.dataUrl);
  const sections = [];

  // SECTION 1: COVER (TANPA FOOTER / TANPA NOMOR HALAMAN)
  const coverChildren = [
    new Paragraph({ spacing: { before: 1000, after: 200 }, alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'LAPORAN KEGIATAN', bold: true, size: 36, font: 'Times New Roman' })] }),
    new Paragraph({ spacing: { after: 900 }, alignment: AlignmentType.CENTER, children: [new TextRun({ text: `“${report.judulLaporan || 'NAMA KEGIATAN'}”`, bold: true, size: 30, font: 'Times New Roman' })] })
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
    ? report.waktuTempat[0].tanggalMulai.slice(0, 4)
    : new Date().getFullYear();
  ['KEMENTERIAN PENDIDIKAN TINGGI,', 'SAINS, DAN TEKNOLOGI', 'UNIVERSITAS NEGERI MANADO', String(tahun)].forEach(txt => {
    coverChildren.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 80 }, children: [new TextRun({ text: txt, bold: true, size: 28, font: 'Times New Roman' })] }));
  });
  sections.push({ properties: A4_PROPS, children: coverChildren });

  // SECTION 2: SURAT KEPUTUSAN + DAFTAR ISI (HALAMAN ROMAWI MULAI i)
  const frontChildren = [];
  let romanEst = 1;
  const tocItems = [];

  if (validSk.length) {
    tocItems.push({ label: 'SURAT KEPUTUSAN', pg: toRoman(romanEst), bold: true, indent: 0 });
    for (let i = 0; i < validSk.length; i++) {
      if (i > 0) frontChildren.push(new Paragraph({ children: [new PageBreak()] }));
      if (i === 0) {
        frontChildren.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: 'SURAT KEPUTUSAN', bold: true, size: 24, font: 'Times New Roman' })] }));
      }
      const dim = await getImageDimensions(validSk[i].dataUrl);
      const maxW = 580, maxH = i === 0 ? 780 : 820;
      const s = Math.min(maxW / dim.w, maxH / dim.h);
      frontChildren.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new ImageRun({ data: dataUrlToUint8Array(validSk[i].dataUrl), transformation: { width: Math.round(dim.w * s), height: Math.round(dim.h * s) } })]
      }));
      romanEst++;
    }
    frontChildren.push(new Paragraph({ children: [new PageBreak()] }));
  }

  tocItems.push({ label: 'DAFTAR ISI', pg: toRoman(romanEst), bold: true, indent: 0 });
  chapters.forEach((ch, ci) => {
    tocItems.push({ label: `${ch.babLabel} ${ch.title}`, pg: String(ci + 1), bold: true, indent: 0 });
    ch.subs.forEach(s => tocItems.push({ label: `${s.letter}. ${s.title}`, pg: String(ci + 1), bold: false, indent: 360 }));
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
    properties: {
      type: SectionType.NEXT_PAGE,
      page: { ...A4_PROPS.page, pageNumbers: { start: 1, formatType: NumberFormat.LOWER_ROMAN } }
    },
    footers: makeFooter(),
    children: frontChildren
  });

  // SECTION 3: ISI LAPORAN (SPASI 1,5 = 360 TWIPS, SEMUA JUSTIFY, PARAGRAF INDENT 1 CM)
  const bodyChildren = [];
  const pText = (txt, opts = {}) => new Paragraph({
    alignment: opts.align || AlignmentType.JUSTIFIED,
    indent: opts.indent,
    keepNext: !!opts.keepNext,
    spacing: { after: opts.after !== undefined ? opts.after : 100, line: 360 },
    children: [new TextRun({ text: txt, bold: !!opts.bold, italics: !!opts.italic, size: opts.size || 24, font: 'Times New Roman' })]
  });

  for (let ci = 0; ci < chapters.length; ci++) {
    const ch = chapters[ci];
    if (ci > 0) bodyChildren.push(new Paragraph({ children: [new PageBreak()] }));
    bodyChildren.push(pText(ch.babLabel, { align: AlignmentType.CENTER, bold: true, size: 26, after: 20, keepNext: true }));
    bodyChildren.push(pText(ch.title, { align: AlignmentType.CENTER, bold: true, size: 26, after: 200, keepNext: true }));

    for (const sub of ch.subs) {
      // keepNext = true agar judul sub-bab (termasuk C. Diagram Alur) tidak terpisah dari isinya
      bodyChildren.push(pText(`${sub.letter}. ${sub.title}`, { align: AlignmentType.LEFT, bold: true, size: 24, after: 100, keepNext: true }));
      if (sub.type === 'paragraphs') {
        String(sub.text || '').split(/\n+/).map(x => x.trim()).filter(Boolean)
          .forEach(para => bodyChildren.push(pText(para, { indent: { firstLine: 567 } })));
      } else if (sub.type === 'list') {
        if (sub.intro) bodyChildren.push(pText(sub.intro, { indent: { firstLine: 567 } }));
        sub.items.forEach((it, idx) => bodyChildren.push(pText(`${idx + 1}. ${it}`, { indent: { left: 420, hanging: 240 } })));
      } else if (sub.type === 'waktu') {
        sub.items.forEach((w, idx) => {
          if (w.subKegiatan) bodyChildren.push(pText(`${idx + 1}. ${w.subKegiatan}`, { bold: true, align: AlignmentType.JUSTIFIED, after: 40, keepNext: true }));
          const tglText = (w.tanggalSelesai && w.tanggalSelesai !== w.tanggalMulai)
            ? `${formatTanggalIndo(w.tanggalMulai)} s.d. ${formatTanggalIndo(w.tanggalSelesai)}`
            : formatTanggalIndo(w.tanggalMulai);
          bodyChildren.push(pText(`Hari/Tanggal\t: ${tglText}`, { align: AlignmentType.LEFT, indent: { left: 360 }, after: 20 }));
          bodyChildren.push(pText(`Lokasi\t\t: ${w.tempat}`, { align: AlignmentType.LEFT, indent: { left: 360 }, after: 120 }));
        });
      } else if (sub.type === 'diagram' && diagPng) {
        // Proporsional & ringkas agar tetap berada di halaman yang sama di bawah C. Diagram Alur
        const s = Math.min(500 / diagPng.width, 390 / diagPng.height);
        bodyChildren.push(new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 80, after: 160 },
          children: [new ImageRun({ data: dataUrlToUint8Array(diagPng.dataUrl), transformation: { width: Math.round(diagPng.width * s), height: Math.round(diagPng.height * s) } })]
        }));
      } else if (sub.type === 'blocks') {
        if (sub.intro) bodyChildren.push(pText(sub.intro, { indent: { firstLine: 567 } }));
        sub.blocks.forEach((blk, bi) => {
          if (blk.judul) bodyChildren.push(pText(`${bi + 1}. ${blk.judul}`, { bold: true, align: AlignmentType.JUSTIFIED, after: 40, keepNext: true }));
          (blk.subItems || []).forEach(st => bodyChildren.push(pText(`• ${st}`, { indent: { left: 540, hanging: 240 } })));
        });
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
      if (validLamp[i].caption) {
        bodyChildren.push(pText(`Gambar ${i + 1}. ${validLamp[i].caption}`, { align: AlignmentType.CENTER, italic: true, size: 21, after: 180 }));
      }
    }
  }

  sections.push({
    properties: {
      type: SectionType.NEXT_PAGE,
      page: { ...A4_PROPS.page, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } }
    },
    footers: makeFooter(),
    children: bodyChildren
  });

  const doc = new Document({ sections });
  const blob = await Packer.toBlob(doc);
  const safeTitle = (report.judulLaporan || 'Laporan_Kegiatan').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60);
  downloadBlob(blob, `Laporan_${safeTitle}.docx`);
}

// -------------------- 3. GENERATOR EXCEL RINGKASAN LAPORAN --------------------
async function generateReportExcel(report) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Laporan Kegiatan');
  ws.columns = [{ width: 28 }, { width: 85 }];
  const addRow = (k, v, bold = false) => {
    const r = ws.addRow([k, v]);
    r.getCell(1).font = { bold: true };
    r.getCell(2).font = { bold };
    r.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    r.eachCell(c => { c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } }; });
  };

  addRow('Judul Laporan', report.judulLaporan || '-', true);
  addRow('Unit Kerja (Internal)', report.unitKerja || '-');
  addRow('Kelompok SK', `${report.judulSk || '-'} (No. SK: ${report.nomorSk || '-'}, Tgl: ${formatTanggalIndo(report.tanggalSk, false) || '-'})`);
  if (report.latarBelakang) addRow('Latar Belakang', report.latarBelakang);
  if ((report.dasarKegiatan || []).length) addRow('Dasar Kegiatan', report.dasarKegiatan.map((x, i) => `${i + 1}. ${x}`).join('\n'));
  if ((report.tujuanKegiatan || []).length) addRow('Tujuan Kegiatan', report.tujuanKegiatan.map((x, i) => `${i + 1}. ${x}`).join('\n'));
  if ((report.manfaatKegiatan || []).length) addRow('Manfaat Kegiatan', report.manfaatKegiatan.map((x, i) => `${i + 1}. ${x}`).join('\n'));
  if ((report.sasaranKegiatan || []).length) addRow('Sasaran Kegiatan', report.sasaranKegiatan.map((x, i) => `${i + 1}. ${x}`).join('\n'));
  addRow('Waktu & Tempat', (report.waktuTempat || []).map((w, i) => `${i + 1}. ${w.subKegiatan ? w.subKegiatan + ' | ' : ''}${formatTanggalIndo(w.tanggalMulai)}${w.tanggalSelesai && w.tanggalSelesai !== w.tanggalMulai ? ' s.d. ' + formatTanggalIndo(w.tanggalSelesai) : ''} | ${w.tempat}`).join('\n'));
  if ((report.kegiatanDilaksanakan || []).length) addRow('Kegiatan Yang Dilaksanakan', report.kegiatanDilaksanakan.map((b, i) => `${i + 1}. ${b.judul}\n   - ${(b.subItems || []).join('\n   - ')}`).join('\n'));
  if ((report.konseptual || []).length) addRow('Konseptual', report.konseptual.map((b, i) => `${i + 1}. ${b.judul}\n   - ${(b.subItems || []).join('\n   - ')}`).join('\n'));
  if ((report.hasilKegiatan || []).length) addRow('Hasil Kegiatan', report.hasilKegiatan.map((b, i) => `${i + 1}. ${b.judul}\n   - ${(b.subItems || []).join('\n   - ')}`).join('\n'));
  if (report.kesimpulan) addRow('Kesimpulan', report.kesimpulan);
  if ((report.rekomendasiKebijakan || []).length) addRow('Rekomendasi Kebijakan', report.rekomendasiKebijakan.map((x, i) => `${i + 1}. ${x}`).join('\n'));

  const buf = await wb.xlsx.writeBuffer();
  const safeTitle = (report.judulLaporan || 'Laporan_Kegiatan').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60);
  downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `Laporan_${safeTitle}.xlsx`);
}

// ==================== EKSPOR DAFTAR HADIR (MULTI-HARI | HEADER & FOOTER RAPI) ====================
function extractUniqueActivityDays(waktuTempat) {
  const dateSet = new Set();
  (waktuTempat || []).forEach(w => {
    if (!w.tanggalMulai) return;
    const start = new Date(w.tanggalMulai + 'T00:00:00');
    const end = w.tanggalSelesai ? new Date(w.tanggalSelesai + 'T00:00:00') : start;
    if (isNaN(start.getTime())) return;
    const finalEnd = (!isNaN(end.getTime()) && end >= start) ? end : start;
    let cur = new Date(start);
    let safety = 0;
    while (cur <= finalEnd && safety < 60) {
      const yyyy = cur.getFullYear();
      const mm = String(cur.getMonth() + 1).padStart(2, '0');
      const dd = String(cur.getDate()).padStart(2, '0');
      dateSet.add(`${yyyy}-${mm}-${dd}`);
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
    if (!peserta.length) {
      showToast('Daftar peserta masih kosong. Tambahkan peserta di form edit terlebih dahulu.', 'warn');
      return;
    }
    const days = extractUniqueActivityDays(report.waktuTempat);
    if (format === 'pdf') {
      generateAttendancePDF(report, days, peserta);
    } else {
      await generateAttendanceExcel(report, days, peserta);
    }
    showToast(`Daftar Hadir (${days.length} hari) berhasil dicetak ke ${format.toUpperCase()}.`, 'success');
  } catch (e) {
    showToast('Gagal mencetak Daftar Hadir: ' + e.message, 'error');
  } finally {
    setLoading(false);
  }
};

function generateAttendancePDF(report, days, peserta) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const mL = 15, tableW = 180;
  const judul = `DAFTAR HADIR KEGIATAN ${(report.judulLaporan || '').toUpperCase()}`;

  days.forEach((dayStr, dIdx) => {
    if (dIdx > 0) doc.addPage();
    const startPageForDay = doc.internal.getNumberOfPages();
    const tglLabel = `Hari/Tanggal : ${formatTanggalIndo(dayStr, true)}`;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    const yAfterTitle = drawJustifiedBlock(doc, judul, mL, 16, tableW, 5.4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(tglLabel, mL, yAfterTitle + 2.5);

    const rows = peserta.map((p, idx) => {
      const no = idx + 1;
      const isOdd = (no % 2 === 1);
      return [String(no), p.nama, isOdd ? `${no}.` : '', !isOdd ? `${no}.` : ''];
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
      margin: { top: 18, left: mL, right: mL, bottom: 16 },
      didDrawPage: (data) => {
        // Header ringkas di halaman lanjutan untuk hari yang sama
        if (data.pageNumber > startPageForDay) {
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(8.5);
          doc.text(`Lanjutan Daftar Hadir — ${formatTanggalIndo(dayStr, true)}`, mL, 12);
        }
      }
    });
  });

  // Footer seragam di seluruh halaman Daftar Hadir
  const totalPages = doc.internal.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(`Halaman ${p} dari ${totalPages}`, 210 - mL, 289, { align: 'right' });
  }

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
        margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.55, header: 0.25, footer: 0.25 }
      },
      headerFooter: { oddFooter: '&RHalaman &P dari &N' }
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
      const rIdx = 6 + idx;
      const row = ws.getRow(rIdx);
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

// ==================== EKSPOR DAFTAR BAYAR (PER KEGIATAN & PER KELOMPOK) ====================
function computePayrollRows(reportsList, isGroupMode) {
  if (!isGroupMode) {
    const rep = reportsList[0];
    return (rep.peserta || []).map(p => {
      const satuan = Number(p.satuan || rep.nominalDefault || 0);
      const jumlahKegiatan = 1;
      const kotor = satuan * jumlahKegiatan;
      const rate = getTaxRate(p.pangkat, p.golongan);
      const pajak = Math.round(kotor * rate);
      return {
        nama: p.nama,
        jabatan: p.jabatan || '',
        pangkat: p.pangkat || '',
        golongan: p.golongan || '',
        satuan,
        jumlahKegiatan,
        kotor,
        rate,
        pajak,
        bersih: kotor - pajak
      };
    });
  }

  // Per Kelompok: hitung berapa kali nama peserta muncul per laporan (kegiatan), bukan per hari kerja
  const map = new Map();
  reportsList.forEach(rep => {
    const seenInThisReport = new Set();
    (rep.peserta || []).forEach(p => {
      const key = normKey(p.nama);
      if (!key || seenInThisReport.has(key)) return;
      seenInThisReport.add(key);

      const satuan = Number(p.satuan || rep.nominalDefault || 0);
      if (!map.has(key)) {
        map.set(key, {
          nama: p.nama.trim(),
          jabatan: p.jabatan || '',
          pangkat: p.pangkat || '',
          golongan: p.golongan || '',
          satuan: satuan,
          jumlahKegiatan: 1
        });
      } else {
        const cur = map.get(key);
        cur.jumlahKegiatan += 1;
        if (!cur.satuan && satuan) cur.satuan = satuan;
      }
    });
  });

  return Array.from(map.values()).map(item => {
    const kotor = item.satuan * item.jumlahKegiatan;
    const rate = getTaxRate(item.pangkat, item.golongan);
    const pajak = Math.round(kotor * rate);
    return { ...item, kotor, rate, pajak, bersih: kotor - pajak };
  });
}

window.exportPayrollSingleById = async function (id, format) {
  setLoading(true, 'Menyiapkan Daftar Bayar Per Kegiatan...');
  try {
    const report = await fetchFullReport(id);
    const rows = computePayrollRows([report], false);
    if (!rows.length) {
      showToast('Daftar peserta masih kosong.', 'warn');
      return;
    }
    const meta = {
      judulTim: report.judulSk || report.judulLaporan || '',
      nomorSk: report.nomorSk || '-',
      tanggalSk: formatTanggalIndo(report.tanggalSk, false) || '-',
      namaPpk: report.namaPpk || '(Nama PPK)',
      nipPpk: report.nipPpk || '-',
      namaBendahara: report.namaBendahara || '(Nama Bendahara)',
      nipBendahara: report.nipBendahara || '-',
      filePrefix: 'Daftar_Bayar_' + (report.judulLaporan || 'Kegiatan').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 45)
    };
    if (format === 'pdf') generatePayrollPDF(meta, rows);
    else await generatePayrollExcel(meta, rows);
    showToast(`Daftar Bayar Per Kegiatan berhasil dicetak (${format.toUpperCase()}).`, 'success');
  } catch (e) {
    showToast('Gagal mencetak Daftar Bayar: ' + e.message, 'error');
  } finally {
    setLoading(false);
  }
};

async function exportPayrollGroup(format) {
  const val = document.getElementById('select-kelompok-bayar').value;
  if (!val) {
    showToast('Pilih Kelompok SK terlebih dahulu.', 'warn');
    return;
  }
  const [nomorSk, judulSk] = val.split('|||');
  setLoading(true, 'Mengakumulasi Daftar Bayar Per Kelompok...');
  try {
    const res = await apiCall('getReportsByGroup', { nomorSk, judulSk });
    const reports = res.reports || [];
    if (!reports.length) {
      showToast('Tidak ada laporan dalam kelompok tersebut.', 'warn');
      return;
    }
    const rows = computePayrollRows(reports, true);
    if (!rows.length) {
      showToast('Belum ada peserta pada laporan-laporan dalam kelompok ini.', 'warn');
      return;
    }
    const refRep = reports.find(r => r.namaPpk || r.namaBendahara || r.tanggalSk) || reports[0];
    const meta = {
      judulTim: judulSk || nomorSk || 'KELOMPOK KEGIATAN',
      nomorSk: nomorSk || '-',
      tanggalSk: formatTanggalIndo(refRep.tanggalSk, false) || '-',
      namaPpk: refRep.namaPpk || '(Nama PPK)',
      nipPpk: refRep.nipPpk || '-',
      namaBendahara: refRep.namaBendahara || '(Nama Bendahara)',
      nipBendahara: refRep.nipBendahara || '-',
      filePrefix: 'Daftar_Bayar_Kelompok_' + (judulSk || nomorSk || 'Tim').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40)
    };
    if (format === 'pdf') generatePayrollPDF(meta, rows);
    else await generatePayrollExcel(meta, rows);
    showToast(`Daftar Bayar Kelompok (${reports.length} kegiatan) berhasil dicetak.`, 'success');
  } catch (e) {
    showToast('Gagal mencetak Daftar Bayar Kelompok: ' + e.message, 'error');
  } finally {
    setLoading(false);
  }
}

// GENERATOR PDF DAFTAR BAYAR: JUDUL SEJAJAR & JUSTIFY, HEADER PUTIH, KOLOM PAS, TTD ANTI-TERPISAH
function generatePayrollPDF(meta, rows) {
  const { jsPDF } = window.jspdf;
  const pageW = 297, pageH = 210, mL = 13, mR = 13, tableW = pageW - mL - mR; // 271mm presisi

  let sumKotor = 0, sumPajak = 0, sumBersih = 0;
  const dataBody = rows.map((r, idx) => {
    sumKotor += r.kotor;
    sumPajak += r.pajak;
    sumBersih += r.bersih;
    const no = idx + 1;
    const pgText = r.pangkat && r.golongan ? `${r.pangkat}\n${r.golongan}` : (r.pangkat || r.golongan || '-');
    return [
      String(no),
      r.nama,
      r.jabatan,
      pgText,
      formatRupiah(r.satuan),
      String(r.jumlahKegiatan),
      formatRupiah(r.kotor),
      formatRupiah(r.pajak),
      formatRupiah(r.bersih),
      (no % 2 === 1) ? `${no}.` : '',
      (no % 2 === 0) ? `${no}.` : ''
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
    'Jumlah\nKotor', 'Pajak', 'Jumlah\nBersih',
    { content: 'Tanda Tangan', colSpan: 2 }
  ]];

  // Jumlah total lebar kolom = 9+46+30+27+21+21+24+21+24+24+24 = 271mm persis!
  const colStyles = {
    0: { cellWidth: 9, halign: 'center' },
    1: { cellWidth: 46 },
    2: { cellWidth: 30 },
    3: { cellWidth: 27, halign: 'center' },
    4: { cellWidth: 21, halign: 'right' },
    5: { cellWidth: 21, halign: 'center' },
    6: { cellWidth: 24, halign: 'right' },
    7: { cellWidth: 21, halign: 'right' },
    8: { cellWidth: 24, halign: 'right' },
    9: { cellWidth: 24, halign: 'left' },
    10: { cellWidth: 24, halign: 'left' }
  };

  const titleText = `DAFTAR PEMBAYARAN HONORARIUM TIM ${meta.judulTim.toUpperCase()}`;
  const skText = `Sesuai dengan SK Rektor Nomor ${meta.nomorSk} tanggal ${meta.tanggalSk}`;

  const renderAttempt = (splitAtRowIdx, compact) => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

    // Judul & Keterangan SK sejajar kolom No (x = mL), wrap dalam tableW, true justify
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(compact ? 9.5 : 10);
    const yAfterTitle = drawJustifiedBlock(doc, titleText, mL, compact ? 12 : 14, tableW, compact ? 4.4 : 4.8);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(compact ? 8.8 : 9.2);
    const yAfterSk = drawJustifiedBlock(doc, skText, mL, yAfterTitle + 0.8, tableW, compact ? 4.0 : 4.4);

    const tblOpts = {
      showHead: 'everyPage',
      head: headDef,
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: compact ? 8.0 : 8.4,
        cellPadding: compact ? 1.6 : 2.1,
        textColor: 20,
        lineColor: 60,
        lineWidth: 0.22,
        valign: 'middle'
      },
      // HEADER TABEL PUTIH BERSIH (BUKAN BIRU)
      headStyles: { fillColor: [255, 255, 255], textColor: 15, fontStyle: 'bold', halign: 'center' },
      columnStyles: colStyles,
      margin: { top: 15, left: mL, right: mR, bottom: 13 },
      didDrawPage: (data) => {
        if (data.pageNumber > 1) {
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(8);
          doc.text(`Lanjutan Daftar Pembayaran Honorarium — SK No. ${meta.nomorSk}`, mL, 10.5);
        }
      }
    };

    if (splitAtRowIdx === null) {
      doc.autoTable({ ...tblOpts, startY: yAfterSk + 2, body: fullBody });
    } else {
      doc.autoTable({ ...tblOpts, startY: yAfterSk + 2, body: fullBody.slice(0, splitAtRowIdx) });
      doc.addPage();
      doc.autoTable({ ...tblOpts, startY: 15, body: fullBody.slice(splitAtRowIdx) });
    }

    return {
      doc,
      finalY: doc.lastAutoTable.finalY,
      pages: doc.internal.getNumberOfPages(),
      compact
    };
  };

  const safeBottom = pageH - 11; // 199mm (sisakan ruang footer)
  let res = renderAttempt(null, false);
  let sigBlockH = 34;

  // 2-Pass Anti-Orphan: pastikan PPK & Bendahara TIDAK pernah terpisah di halaman kosong sendiri
  if (res.finalY + sigBlockH > safeBottom) {
    if (res.pages === 1) {
      // Coba mode compact agar 1 halaman muat penuh beserta TTD
      const compactRes = renderAttempt(null, true);
      if (compactRes.finalY + 30 <= safeBottom) {
        res = compactRes;
        sigBlockH = 30;
      } else {
        // Bawa 2 peserta terakhir + TOTAL bersama TTD ke halaman berikutnya
        const splitIdx = Math.max(1, dataBody.length - 2);
        res = renderAttempt(splitIdx, true);
        sigBlockH = 30;
      }
    } else {
      // Multi-halaman: tarik 2 peserta terakhir + TOTAL ke halaman terakhir bersama TTD
      const splitIdx = Math.max(1, dataBody.length - 2);
      res = renderAttempt(splitIdx, false);
      if (res.finalY + sigBlockH > safeBottom) {
        res = renderAttempt(splitIdx, true);
        sigBlockH = 30;
      }
    }
  }

  const doc = res.doc;
  const sigY = res.finalY + (res.compact ? 5.5 : 8);
  const ttdGap = res.compact ? 17 : 20;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(res.compact ? 8.6 : 9);
  doc.text('Setuju Dibayar:', 34, sigY);
  doc.text('Pejabat Pembuat Komitmen', 34, sigY + 4.3);
  doc.setFont('helvetica', 'bold');
  doc.text(meta.namaPpk, 34, sigY + ttdGap);
  doc.setFont('helvetica', 'normal');
  doc.text(`NIP. ${meta.nipPpk}`, 34, sigY + ttdGap + 4.3);

  doc.text('Lunas Dibayar', 192, sigY);
  doc.text('Bendahara,', 192, sigY + 4.3);
  doc.setFont('helvetica', 'bold');
  doc.text(meta.namaBendahara, 192, sigY + ttdGap);
  doc.setFont('helvetica', 'normal');
  doc.text(`NIP. ${meta.nipBendahara}`, 192, sigY + ttdGap + 4.3);

  // Footer seragam seluruh halaman
  const totalPages = doc.internal.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`Halaman ${p} dari ${totalPages}`, pageW - mR, pageH - 5.5, { align: 'right' });
  }

  doc.save(`${meta.filePrefix}.pdf`);
}

async function generatePayrollExcel(meta, rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('DB', {
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: rows.length <= 13 ? 1 : 0, // <=13 peserta otomatis muat 1 lembar beserta TTD
      printTitlesRow: '1:4',
      margins: { left: 0.35, right: 0.35, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.2 }
    },
    headerFooter: {
      oddHeader: `&L&I&8Daftar Pembayaran Honorarium — SK No. ${meta.nomorSk}`,
      oddFooter: '&R&8Halaman &P dari &N'
    }
  });
  const thin = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };

  ws.columns = [
    { width: 5 }, { width: 30 }, { width: 20 }, { width: 18 }, { width: 14 },
    { width: 15 }, { width: 16 }, { width: 14 }, { width: 16 }, { width: 13 }, { width: 13 }
  ];

  // Judul & SK sejajar kolom No (A1:K1), wrap rapi, rata kiri/justify
  ws.mergeCells('A1:K1');
  ws.getCell('A1').value = `DAFTAR PEMBAYARAN HONORARIUM TIM ${meta.judulTim.toUpperCase()}`;
  ws.getCell('A1').font = { bold: true, size: 10.5 };
  ws.getCell('A1').alignment = { horizontal: 'justify', vertical: 'middle', wrapText: true };
  ws.getRow(1).height = 28;

  ws.mergeCells('A2:K2');
  ws.getCell('A2').value = `Sesuai dengan SK Rektor Nomor ${meta.nomorSk} tanggal ${meta.tanggalSk}`;
  ws.getCell('A2').font = { size: 9.5 };
  ws.getCell('A2').alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  ws.getRow(2).height = 18;

  ws.mergeCells('J4:K4');
  const headers = ['No', 'Nama', 'Jabatan', 'Pangkat/Golongan', 'Satuan', 'Jumlah Kegiatan', 'Jumlah Kotor', 'Pajak', 'Jumlah Bersih', 'Tanda Tangan'];
  headers.forEach((h, i) => { ws.getCell(4, i + 1).value = h; });
  ws.getRow(4).height = 28;
  for (let c = 1; c <= 11; c++) {
    const cell = ws.getCell(4, c);
    cell.font = { bold: true, size: 9.5 };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    // HEADER PUTIH BERSIH
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    cell.border = thin;
  }

  const startRow = 5;
  rows.forEach((r, idx) => {
    const rn = startRow + idx;
    const no = idx + 1;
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
    [5, 7, 8, 9].forEach(ci => {
      row.getCell(ci).numFmt = '#,##0';
      row.getCell(ci).alignment = { horizontal: 'right', vertical: 'middle' };
    });
    row.getCell(10).alignment = { vertical: 'middle' };
    row.getCell(11).alignment = { vertical: 'middle' };
    for (let c = 1; c <= 11; c++) row.getCell(c).border = thin;
  });

  const endRow = startRow + rows.length - 1;
  const totRow = endRow + 1;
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

  // Jika peserta sangat banyak (>13), sisipkan page break sebelum 2 baris terakhir agar TTD tidak terpisah di halaman kosong sendiri
  if (rows.length > 13) {
    ws.getRow(endRow - 2).addPageBreak();
  }

  const sig = totRow + 2;
  ws.getCell(`B${sig}`).value = 'Setuju Dibayar:';
  ws.getCell(`B${sig + 1}`).value = 'Pejabat Pembuat Komitmen';
  ws.getCell(`B${sig + 5}`).value = meta.namaPpk;
  ws.getCell(`B${sig + 5}`).font = { bold: true };
  ws.getCell(`B${sig + 6}`).value = `NIP. ${meta.nipPpk}`;

  ws.getCell(`G${sig}`).value = 'Lunas Dibayar';
  ws.getCell(`G${sig + 1}`).value = 'Bendahara,';
  ws.getCell(`G${sig + 5}`).value = meta.namaBendahara;
  ws.getCell(`G${sig + 5}`).font = { bold: true };
  ws.getCell(`G${sig + 6}`).value = `NIP. ${meta.nipBendahara}`;

  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${meta.filePrefix}.xlsx`);
}

// ==================== ADMIN KELOLA USER & GANTI PASSWORD ====================
async function loadUsersList(silent = false) {
  if (!silent) setLoading(true, 'Memuat daftar akun...');
  try {
    const res = await apiCall('getUsers', {}, silent);
    const tbody = document.getElementById('users-tbody');
    tbody.innerHTML = '';
    (res.users || []).forEach(u => {
      const tr = document.createElement('tr');
      const isActive = u.status === 'active';
      tr.innerHTML = `
        <td><b>${escapeHtml(u.username)}</b></td>
        <td>${escapeHtml(u.namaLengkap)}</td>
        <td>${escapeHtml(u.unitKerja || '-')}</td>
        <td><span class="badge badge-blue">${escapeHtml(u.role)}</span></td>
        <td><span class="badge ${isActive ? 'badge-green' : 'badge-red'}">${isActive ? 'Aktif' : 'Nonaktif'}</span></td>
        <td>
          <div class="action-stack">
            <button class="btn btn-xs btn-warn" onclick="adminResetPassword('${u.username}')">Reset 123456</button>
            ${u.username !== 'eric' ? `<button class="btn btn-xs ${isActive ? 'btn-danger' : 'btn-success'}" onclick="adminToggleUser('${u.username}')">${isActive ? 'Nonaktifkan' : 'Aktifkan'}</button>` : ''}
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    });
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

// ==================== INITIALIZATION & EVENT BINDINGS ====================
document.addEventListener('DOMContentLoaded', () => {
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
      enterAppShell();
      resetReportForm();
      showToast(`Selamat datang, ${res.user.namaLengkap}!`, 'success');
    } catch (err) {
      alertBox.textContent = err.message || 'Login gagal.';
      alertBox.classList.remove('hidden');
    } finally {
      setLoading(false);
    }
  });

  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.getElementById('btn-toggle-sidebar').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('open');
  });
  document.getElementById('btn-logout').addEventListener('click', () => forceLogout('Anda telah keluar dari aplikasi.'));

  document.getElementById('btn-reset-form').addEventListener('click', () => {
    resetReportForm();
    showToast('Form dibersihkan untuk laporan baru.');
  });

  // Tombol 1-Klik Salin SK + PPK + Bendahara + Peserta dari Kelompok SK yang Sudah Ada
  const btnCopyGroup = document.getElementById('btn-copy-group-data');
  if (btnCopyGroup) {
    btnCopyGroup.addEventListener('click', async () => {
      const sampleId = document.getElementById('select-copy-group').value;
      if (!sampleId) return showToast('Pilih kelompok SK terlebih dahulu.', 'warn');
      setLoading(true, 'Menyalin data SK, PPK, Bendahara & Peserta...');
      try {
        const ref = await fetchFullReport(sampleId);
        document.getElementById('rep-nomor-sk').value = ref.nomorSk || '';
        document.getElementById('rep-tanggal-sk').value = ref.tanggalSk || '';
        document.getElementById('rep-judul-sk').value = ref.judulSk || '';
        document.getElementById('rep-nominal-default').value = ref.nominalDefault || '';
        document.getElementById('rep-nama-ppk').value = ref.namaPpk || '';
        document.getElementById('rep-nip-ppk').value = ref.nipPpk || '';
        document.getElementById('rep-nama-bendahara').value = ref.namaBendahara || '';
        document.getElementById('rep-nip-bendahara').value = ref.nipBendahara || '';
        if ((ref.peserta || []).length) {
          document.getElementById('peserta-tbody').innerHTML = '';
          ref.peserta.forEach(p => addPesertaRow(p));
        }
        // Ikut salin file SK jika laporan baru belum punya file SK
        if (!STATE.skMedia.length && (ref.skFiles || []).length) {
          STATE.skMedia = ref.skFiles.map(f => ({ fileId: f.fileId, name: f.name, dataUrl: '' }));
          await ensureMediaDataUrls(STATE.skMedia);
          renderMediaList('sk');
        }
        showToast('Data SK, PPK, Bendahara, Peserta & file SK berhasil disalin!', 'success');
      } catch (err) {} finally {
        setLoading(false);
      }
    });
  }

  const saveHandler = async () => {
    const report = collectReportFromForm();
    setLoading(true, 'Menyimpan laporan ke Spreadsheet...');
    try {
      const res = await apiCall('saveReport', { report });
      document.getElementById('rep-id').value = res.id;
      document.getElementById('edit-mode-badge').textContent = 'Tersimpan (' + (report.judulLaporan || res.id) + ')';
      showToast('Laporan berhasil disimpan!', 'success');
      loadReportsList(true);
    } catch (e) {} finally {
      setLoading(false);
    }
  };
  document.getElementById('btn-save-report').addEventListener('click', saveHandler);
  document.getElementById('btn-save-report-bottom').addEventListener('click', saveHandler);

  document.getElementById('input-sk-files').addEventListener('change', e => handleSkFileUpload(e.target.files));
  document.getElementById('input-lampiran-files').addEventListener('change', e => handleLampiranFileUpload(e.target.files));

  document.getElementById('btn-apply-nominal').addEventListener('click', () => {
    const val = document.getElementById('rep-nominal-default').value;
    document.querySelectorAll('#peserta-tbody .p-satuan').forEach(inp => { inp.value = val; });
    showToast('Nominal satuan diterapkan ke semua peserta.', 'success');
  });

  document.getElementById('search-reports').addEventListener('input', renderReportsTable);
  document.getElementById('btn-refresh-reports').addEventListener('click', () => loadReportsList(false));
  document.getElementById('btn-group-pay-excel').addEventListener('click', () => exportPayrollGroup('excel'));
  document.getElementById('btn-group-pay-pdf').addEventListener('click', () => exportPayrollGroup('pdf'));

  document.getElementById('form-add-user').addEventListener('submit', async (e) => {
    e.preventDefault();
    setLoading(true, 'Menambahkan akun...');
    try {
      const res = await apiCall('addUser', {
        username: document.getElementById('new-u-username').value,
        password: document.getElementById('new-u-password').value,
        namaLengkap: document.getElementById('new-u-nama').value,
        unitKerja: document.getElementById('new-u-unit').value,
        role: document.getElementById('new-u-role').value
      });
      showToast(res.message, 'success');
      e.target.reset();
      document.getElementById('new-u-password').value = '123456';
      loadUsersList(true);
    } catch (err) {} finally { setLoading(false); }
  });

  document.getElementById('btn-refresh-users').addEventListener('click', () => loadUsersList(false));

  document.getElementById('btn-upload-logo').addEventListener('click', async () => {
    const file = document.getElementById('input-admin-logo').files[0];
    if (!file) return showToast('Pilih file gambar logo UNIMA terlebih dahulu.', 'warn');
    setLoading(true, 'Menyimpan logo cover UNIMA...');
    try {
      const opt = await optimizeImageFile(file, 800, 0.92);
      const b64 = opt.dataUrl.split(',')[1];
      const res = await apiCall('saveCoverLogo', { base64: b64, mimeType: opt.mimeType });
      STATE.coverLogoId = res.fileId;
      STATE.coverLogoDataUrl = opt.dataUrl;
      await MediaCacheDB.set(res.fileId, opt.dataUrl);
      updateAdminLogoPreview(opt.dataUrl);
      showToast('Logo cover UNIMA berhasil disimpan untuk seluruh user!', 'success');
    } catch (e) {} finally { setLoading(false); }
  });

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

  resetReportForm();
  initAuthUI();
});
