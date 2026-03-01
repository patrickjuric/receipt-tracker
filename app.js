// ---- Supabase client ----
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ---- Name setup ----
// Each person sets their name once on first open — shows on shared receipt list
let myName = localStorage.getItem('myName');
if (!myName) {
  myName = (window.prompt('Enter your name (shows on the shared list):') || 'Unknown').trim();
  localStorage.setItem('myName', myName);
}

// ---- DOM refs ----
const overlay      = document.getElementById('overlay');
const overlayMsg   = document.getElementById('overlay-msg');
const cameraInput  = document.getElementById('camera-input');
const receiptsList = document.getElementById('receipts-list');
const previewImg   = document.getElementById('preview-img');
const fieldStore   = document.getElementById('field-store');
const fieldDate    = document.getElementById('field-date');
const fieldTotal   = document.getElementById('field-total');
const fieldItems   = document.getElementById('field-items');

// ---- Navigation ----
function showView(id) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  window.scrollTo(0, 0);
}

// Refresh list whenever the app comes back into focus (picks up partner's scans)
window.addEventListener('focus', loadReceipts);

// ---- Scan flow ----
document.getElementById('btn-scan').addEventListener('click', () => cameraInput.click());

cameraInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  cameraInput.value = '';
  await handleImage(file);
});

async function handleImage(file) {
  previewImg.src = URL.createObjectURL(file);
  showOverlay('Resizing image\u2026');

  try {
    const resized  = await resizeImage(file);
    const base64   = await fileToBase64(resized);

    showOverlay('Reading receipt\u2026');

    const { data, error } = await db.functions.invoke('parse-receipt', {
      body: { imageBase64: base64 }
    });

    if (error) throw error;

    fieldStore.value = data.store || '';
    fieldDate.value  = data.date  || '';
    fieldTotal.value = data.total || '';
    fieldItems.value = Array.isArray(data.items) ? data.items.join('\n') : (data.items || '');

  } catch (err) {
    console.error('Receipt read error:', err);
    fieldStore.value = '';
    fieldDate.value  = '';
    fieldTotal.value = '';
    fieldItems.value = '';
    alert('Could not read the receipt automatically. Fill in the details manually and tap Save.');
  } finally {
    hideOverlay();
    showView('view-review');
  }
}

// ---- Image resize (keeps file small before sending to API) ----
function resizeImage(file, maxDim = 1500) {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale  = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width  = Math.round(img.width  * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob(resolve, 'image/jpeg', 0.88);
    };
    img.src = url;
  });
}

function fileToBase64(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(file);
  });
}

// ---- Save ----
document.getElementById('btn-save').addEventListener('click', async () => {
  showOverlay('Saving\u2026');
  const { error } = await db.from('receipts').insert([{
    scanned_by: myName,
    store:      fieldStore.value.trim() || 'Unknown Store',
    date:       fieldDate.value  || null,
    total:      fieldTotal.value ? parseFloat(fieldTotal.value) : null,
    items:      fieldItems.value.trim() || null,
  }]);
  hideOverlay();

  if (error) {
    console.error('Save error:', error);
    alert('Could not save. Check your connection and try again.');
    return;
  }
  await loadReceipts();
  showView('view-home');
});

document.getElementById('btn-back').addEventListener('click', () => showView('view-home'));

// ---- Load & render ----
async function loadReceipts() {
  const { data, error } = await db
    .from('receipts')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) { console.error('Load error:', error); return; }
  renderList(data || []);
}

function renderList(receipts) {
  if (receipts.length === 0) {
    receiptsList.innerHTML = '<div class="empty-state">No receipts yet.<br>Tap <strong>Scan Receipt</strong> to add one.</div>';
    return;
  }
  receiptsList.innerHTML = receipts.map(r => `
    <div class="receipt-card">
      <div class="card-info">
        <div class="store">${esc(r.store || '—')}</div>
        <div class="date">${fmtDate(r.date)}${r.scanned_by ? ` &middot; ${esc(r.scanned_by)}` : ''}</div>
        ${r.items ? `<div class="item-count">${r.items.split('\n').filter(Boolean).length} items</div>` : ''}
      </div>
      <div class="card-right">
        <span class="card-total">${r.total != null ? '$' + Number(r.total).toFixed(2) : '—'}</span>
        ${r.scanned_by === myName
          ? `<button class="btn-delete" data-id="${r.id}" title="Delete">&times;</button>`
          : '<span style="width:24px"></span>'}
      </div>
    </div>
  `).join('');

  receiptsList.querySelectorAll('.btn-delete').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (confirm('Delete this receipt?')) {
        await db.from('receipts').delete().eq('id', Number(btn.dataset.id));
        await loadReceipts();
      }
    });
  });
}

// ---- CSV export ----
document.getElementById('btn-export').addEventListener('click', async () => {
  showOverlay('Preparing export\u2026');
  const { data } = await db.from('receipts').select('*').order('date', { ascending: false });
  hideOverlay();

  if (!data || data.length === 0) { alert('No receipts to export.'); return; }

  const rows = [
    ['Date', 'Store', 'Total', 'Scanned By', 'Items'],
    ...data.map(r => [
      r.date  || '',
      r.store || '',
      r.total != null ? '$' + Number(r.total).toFixed(2) : '',
      r.scanned_by || '',
      r.items ? r.items.replace(/\n/g, ' | ') : ''
    ])
  ];
  const csv = rows.map(row =>
    row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')
  ).join('\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const name = `groceries-${new Date().toISOString().slice(0, 10)}.csv`;

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  if (isIOS) {
    window.open(url, '_blank');
  } else {
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  }
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});

// ---- Overlay helpers ----
function showOverlay(msg) { overlayMsg.textContent = msg; overlay.classList.remove('hidden'); }
function hideOverlay()    { overlay.classList.add('hidden'); }

// ---- Misc helpers ----
function esc(str) {
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function fmtDate(dateStr) {
  if (!dateStr) return '—';
  try {
    return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch { return dateStr; }
}

// ---- Service worker ----
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

// ---- Init ----
loadReceipts();
