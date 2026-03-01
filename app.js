// ---- State ----
let receipts = JSON.parse(localStorage.getItem('receipts') || '[]');

// ---- DOM refs ----
const viewHome     = document.getElementById('view-home');
const viewReview   = document.getElementById('view-review');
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

// ---- Scan flow ----
document.getElementById('btn-scan').addEventListener('click', () => cameraInput.click());

cameraInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  cameraInput.value = '';
  await handleImage(file);
});

async function handleImage(file) {
  // Show image preview immediately
  const objectUrl = URL.createObjectURL(file);
  previewImg.src = objectUrl;

  // Show processing overlay
  overlayMsg.textContent = 'Reading receipt\u2026';
  overlay.classList.remove('hidden');

  try {
    const { data: { text } } = await Tesseract.recognize(file, 'eng', {
      logger: m => {
        if (m.status === 'recognizing text') {
          overlayMsg.textContent = `Reading\u2026 ${Math.round(m.progress * 100)}%`;
        }
      }
    });
    const parsed = parseReceipt(text);
    fieldStore.value = parsed.store;
    fieldDate.value  = parsed.date;
    fieldTotal.value = parsed.total;
    fieldItems.value = parsed.items;
  } catch (err) {
    console.error('OCR error:', err);
    // Let user fill in fields manually
    fieldStore.value = '';
    fieldDate.value  = '';
    fieldTotal.value = '';
    fieldItems.value = '';
  } finally {
    overlay.classList.add('hidden');
    showView('view-review');
  }
}

// ---- Receipt text parsing ----
function parseReceipt(raw) {
  const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);

  // Store name: first line that looks like text (not a number / address)
  const store = lines.find(l => l.length >= 3 && /[a-zA-Z]{3,}/.test(l)) || '';

  // Date: various formats — MM/DD/YY(YY), DD-MM-YYYY, etc.
  let date = '';
  const dateRe = /\b(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})\b/;
  const dm = raw.match(dateRe);
  if (dm) {
    const year = dm[3].length === 2 ? '20' + dm[3] : dm[3];
    // Assume MM/DD/YYYY format (most common in US receipts)
    date = `${year}-${dm[1].padStart(2, '0')}-${dm[2].padStart(2, '0')}`;
  }

  // Total: find the biggest labeled dollar amount
  let total = '';
  const totalRe = /(?:grand\s+total|total\s+due|amount\s+due|balance\s+due|total)[^$\d\n]*\$?\s*(\d{1,4}\.\d{2})/i;
  const tm = raw.match(totalRe);
  if (tm) {
    total = tm[1];
  } else {
    // Fallback: largest dollar amount in the text
    const amounts = [...raw.matchAll(/\$?\b(\d{1,4}\.\d{2})\b/g)].map(m => parseFloat(m[1]));
    if (amounts.length) total = Math.max(...amounts).toFixed(2);
  }

  // Items: lines that look like "Description  $X.XX" or "Description  X.XX"
  const skipRe = /total|subtotal|tax|change|cash|credit|debit|balance|savings|discount|tender|payment|due|paid/i;
  const itemRe = /^(.{3,40}?)\s{2,}\$?(\d{1,4}\.\d{2})\s*$/;
  const itemLines = [];
  for (const line of lines) {
    const m = line.match(itemRe);
    if (m && !skipRe.test(m[1])) {
      itemLines.push(`${m[1].trim()}  $${m[2]}`);
    }
  }

  return { store, date, total, items: itemLines.join('\n') };
}

// ---- Save ----
document.getElementById('btn-save').addEventListener('click', () => {
  const receipt = {
    id:    Date.now(),
    store: fieldStore.value.trim() || 'Unknown Store',
    date:  fieldDate.value,
    total: fieldTotal.value ? parseFloat(fieldTotal.value).toFixed(2) : '',
    items: fieldItems.value.trim(),
  };
  receipts.unshift(receipt);
  persist();
  renderList();
  showView('view-home');
});

document.getElementById('btn-back').addEventListener('click', () => showView('view-home'));

// ---- List rendering ----
function renderList() {
  if (receipts.length === 0) {
    receiptsList.innerHTML = '<div class="empty-state">No receipts yet.<br>Tap <strong>Scan Receipt</strong> to add one.</div>';
    return;
  }
  receiptsList.innerHTML = receipts.map(r => `
    <div class="receipt-card">
      <div class="card-info">
        <div class="store">${esc(r.store)}</div>
        <div class="date">${fmtDate(r.date)}</div>
        ${r.items ? `<div class="item-count">${r.items.split('\n').filter(Boolean).length} items</div>` : ''}
      </div>
      <div class="card-right">
        <span class="card-total">${r.total ? '$' + r.total : '—'}</span>
        <button class="btn-delete" data-id="${r.id}" title="Delete">&times;</button>
      </div>
    </div>
  `).join('');

  receiptsList.querySelectorAll('.btn-delete').forEach(btn => {
    btn.addEventListener('click', () => {
      if (confirm('Delete this receipt?')) {
        receipts = receipts.filter(r => r.id !== Number(btn.dataset.id));
        persist();
        renderList();
      }
    });
  });
}

// ---- CSV export ----
document.getElementById('btn-export').addEventListener('click', exportCSV);

function exportCSV() {
  if (receipts.length === 0) {
    alert('No receipts to export yet.');
    return;
  }
  const rows = [
    ['Date', 'Store', 'Total', 'Items'],
    ...receipts.map(r => [
      r.date  || '',
      r.store || '',
      r.total ? '$' + r.total : '',
      r.items ? r.items.replace(/\n/g, ' | ') : ''
    ])
  ];
  const csv = rows.map(row =>
    row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')
  ).join('\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const name = `groceries-${new Date().toISOString().slice(0, 10)}.csv`;

  // iOS Safari doesn't support the download attribute — open in new tab instead
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  if (isIOS) {
    window.open(url, '_blank');
  } else {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---- Helpers ----
function persist() {
  localStorage.setItem('receipts', JSON.stringify(receipts));
}

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtDate(dateStr) {
  if (!dateStr) return '—';
  try {
    return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric'
    });
  } catch {
    return dateStr;
  }
}

// ---- Service worker registration ----
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// ---- Init ----
renderList();
