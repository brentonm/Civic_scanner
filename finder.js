// Transmission finder: discovers which manufacturer identifiers (service 22 / 21)
// a module answers, then watches them and records changes with user marks so the
// meaning of each byte can be worked out. Read-only: it sends only 3E (tester
// present) and 21/22 (read data) requests.
{
const S = window.SCANNER;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');

const HEADERS = ['7E0', '7E1', '7E2', '7E3', '7E4', '7E5', '7E6', '7E7'];
const MOD_NAMES = { '7E0': 'engine/trans computer', '7E1': 'transmission', '7E2': 'module 7E2', '7E3': 'module 7E3', '7E4': 'module 7E4', '7E5': 'module 7E5', '7E6': 'module 7E6', '7E7': 'module 7E7' };
const RANGES = [{ svc: '21', from: 0, to: 0xFF, label: 'Service 21, 00 to FF (quick)' }, { svc: '22', from: 0, to: 0xFF, label: 'Service 22, 0000 to 00FF (quick)' }];
for (let h = 0; h < 16; h++) RANGES.push({ svc: '22', from: h * 0x1000, to: h * 0x1000 + 0xFFF, label: `Service 22, ${hex(h, 1)}000 to ${hex(h, 1)}FFF` });
const MARKS = ['P', 'R', 'N', 'D', '1st', '2nd', '3rd', '4th', '5th', 'Accelerating', 'Coasting', 'Stopped', 'Cold', 'Warm'];
const REC_CAP = 8000, WATCH_CAP = 60;

let state = { modules: [], results: {}, progress: {}, rec: [] };
try { const s = JSON.parse(localStorage.getItem('civicFinder') || 'null'); if (s && s.results) state = Object.assign(state, s); } catch (e) {}
const save = () => { try { localStorage.setItem('civicFinder', JSON.stringify(state)); } catch (e) {} };
let busy = null; // 'modules' | 'sweep' | 'watch'
let lastNote = '';
const rangeKey = (hdr, r) => `${hdr}:${r.svc}:${hex(r.from, 4)}`;

function classify(raw, svc, id) {
  const pos = hex(parseInt(svc, 16) + 0x40, 2) + id;
  for (const m of S.messages(raw)) {
    const i = m.indexOf(pos); if (i >= 0) return { ok: true, hex: m.slice(i + pos.length) };
    const n = m.indexOf('7F' + svc); if (n >= 0) return { nrc: m.substr(n + 4, 2) };
  }
  return { none: true };
}
const answered = raw => S.messages(raw).some(m => /^[0-9A-F]{4,}$/.test(m));

/* ---------- step 1: modules ---------- */
async function findModules() {
  busy = 'modules'; sync(); await S.pause();
  const found = [];
  try {
    for (const h of HEADERS) {
      $('fModList').textContent = 'Checking ' + h + '…';
      await S.send('ATSH' + h);
      let r = ''; try { r = await S.send('3E00', 1500); } catch (e) {}
      if (!answered(r)) { try { r = await S.send('22F190', 1500); } catch (e) {} }
      if (answered(r)) found.push(h);
    }
    state.modules = found; save();
  } catch (e) { S.log('! ' + S.describe(e)); }
  busy = null; await S.resume(); renderModules(); sync();
}
function renderModules() {
  const list = state.modules.length ? state.modules : [];
  $('fModList').innerHTML = list.length ? list.map(h => `<span class="chip">${esc(h)} ${esc(MOD_NAMES[h] || '')}</span>`).join('') : '<span class="note">No modules checked yet.</span>';
  const keep = $('fMod').value;
  const opts = Array.from(new Set(['7E0', ...list]));
  $('fMod').innerHTML = opts.map(h => `<option value="${h}">${h} ${esc(MOD_NAMES[h] || '')}</option>`).join('');
  if (opts.includes(keep)) $('fMod').value = keep;
  renderRanges();
}

/* ---------- step 2: sweep ---------- */
function renderRanges() {
  const hdr = $('fMod').value, keep = $('fRange').value || '0';
  $('fRange').innerHTML = RANGES.map((r, i) => {
    const p = state.progress[rangeKey(hdr, r)];
    const tag = p == null ? '' : p > r.to ? ' (done)' : ` (${Math.round((p - r.from) / (r.to - r.from + 1) * 100)}%)`;
    return `<option value="${i}">${esc(r.label + tag)}</option>`;
  }).join('');
  $('fRange').value = keep; showProgress();
}
function countFound(hdr) { return Object.keys(state.results[hdr] || {}).length; }
function showProgress(extra) {
  if (extra != null) lastNote = extra; extra = lastNote;
  const hdr = $('fMod').value, r = RANGES[$('fRange').value || 0], p = state.progress[rangeKey(hdr, r)] ?? r.from;
  const done = Math.min(p, r.to + 1) - r.from, total = r.to - r.from + 1;
  $('fBar').style.width = (done / total * 100) + '%';
  if (!S.isLive() && !busy) { $('fProgress').textContent = 'Connect to the dongle first. ' + countFound(hdr) + ' identifiers saved for ' + hdr + '.'; return; }
  $('fProgress').textContent = `Checked ${done} of ${total}. ${countFound(hdr)} identifiers found on ${hdr} so far.` + (extra ? ' ' + extra : '');
}
async function sweep() {
  const hdr = $('fMod').value, r = RANGES[$('fRange').value], key = rangeKey(hdr, r), w = r.svc === '22' ? 4 : 2;
  busy = 'sweep'; sync(); await S.pause();
  let i = state.progress[key] ?? r.from, silent = 0, note = '';
  const t0 = Date.now(), i0 = i;
  try {
    await S.send('ATSH' + hdr);
    try { await S.send('ATST19'); } catch (e) {}
    for (; i <= r.to && busy === 'sweep' && S.isLive(); i++) {
      const id = hex(i, w);
      let raw; try { raw = await S.send(r.svc + id, 2000); } catch (e) { silent++; if (silent > 40) { note = 'The module stopped answering.'; break; } continue; }
      const res = classify(raw, r.svc, id);
      if (res.ok) { (state.results[hdr] = state.results[hdr] || {})[r.svc + id] = res.hex; silent = 0; renderTable(); }
      else if (res.nrc === '11') { note = `${hdr} doesn't support service ${r.svc}.`; i = r.to + 1; break; }
      else if (res.none) { silent++; if (silent > 40 && countFound(hdr) === 0 && i - i0 > 40) { note = 'No answers from this module. Check the engine is running.'; break; } }
      else silent = 0;
      if (i % 8 === 0) {
        state.progress[key] = i; save();
        const rate = (i - i0 + 1) / ((Date.now() - t0) / 1000), left = Math.round((r.to - i) / rate / 60);
        showProgress(`About ${left} min left.`);
      }
    }
    state.progress[key] = i; save();
    if (i > r.to && !note) note = 'This range is done.';
  } catch (e) { note = 'Stopped: ' + S.describe(e); }
  try { await S.send('ATST32'); } catch (e) {}
  busy = null; await S.resume(); renderRanges(); showProgress(note); sync();
}

/* ---------- step 3: watch ---------- */
let rows = [], t0w = 0;
function buildRows() {
  rows = [];
  for (const hdr in state.results) for (const id in state.results[hdr]) rows.push({ hdr, id, base: state.results[hdr][id], cur: state.results[hdr][id], prev: null, changed: false });
  rows.sort((a, b) => (a.hdr + a.id).localeCompare(b.hdr + b.id));
}
function bytes(h) { const out = []; for (let i = 0; i + 1 < h.length; i += 2) out.push(h.slice(i, i + 2)); return out; }
function rowHtml(r) {
  const b = bytes(r.cur), base = bytes(r.base), prev = r.prev ? bytes(r.prev) : b;
  const cells = b.slice(0, 16).map((x, i) => `<span class="${x !== base[i] ? 'chg' : ''}${x !== prev[i] ? ' new' : ''}">${x}</span>`).join('') + (b.length > 16 ? '<span>…</span>' : '');
  return `<td>${r.hdr}</td><td>${r.id}</td><td class="bytes">${cells || '<span class="dim">no data</span>'}</td>`;
}
function renderTable() {
  if (busy !== 'watch') buildRows();
  const only = $('fChanged').checked;
  const shown = rows.filter(r => !only || r.changed);
  $('fTable').innerHTML = shown.length
    ? '<thead><tr><th>Module</th><th>ID</th><th>Bytes (bright = changed)</th></tr></thead><tbody>' + shown.map((r, i) => `<tr id="fr_${r.hdr}_${r.id}">${rowHtml(r)}</tr>`).join('') + '</tbody>'
    : `<tbody><tr><td class="dim">${rows.length ? 'No rows have changed yet.' : 'Nothing found yet. Run a sweep first.'}</td></tr></tbody>`;
}
function rec(line) {
  if (state.rec.length >= REC_CAP) return false;
  state.rec.push(line); return true;
}
function showRec() {
  const marks = state.rec.filter(l => l.includes(',MARK,')).length;
  $('fRec').textContent = state.rec.length ? `${state.rec.length} lines recorded, ${marks} marks.` + (state.rec.length >= REC_CAP ? ' Recording is full: copy results and clear to record more.' : '') : 'Nothing recorded yet.';
}
async function watch() {
  buildRows();
  if (!rows.length) { $('fRec').textContent = 'Run a sweep first so there is something to watch.'; return; }
  const list = rows.slice(0, WATCH_CAP);
  busy = 'watch'; sync(); await S.pause(); t0w = Date.now();
  rec(`0,START,${new Date().toISOString()}`);
  let curHdr = null, lastSave = Date.now();
  try {
    while (busy === 'watch' && S.isLive()) {
      for (const r of list) {
        if (busy !== 'watch') break;
        if (r.hdr !== curHdr) { await S.send('ATSH' + r.hdr); curHdr = r.hdr; }
        let raw; try { raw = await S.send(r.id, 2000); } catch (e) { continue; }
        const res = classify(raw, r.id.slice(0, 2), r.id.slice(2));
        if (!res.ok || res.hex === r.cur) continue;
        r.prev = r.cur; r.cur = res.hex; if (r.cur !== r.base) r.changed = true;
        rec(`${((Date.now() - t0w) / 1000).toFixed(1)},${r.hdr},${r.id},${res.hex}`);
        const tr = $(`fr_${r.hdr}_${r.id}`);
        if (tr) tr.innerHTML = rowHtml(r); else if ($('fChanged').checked) renderTable();
      }
      if (Date.now() - lastSave > 5000) { save(); showRec(); lastSave = Date.now(); }
    }
  } catch (e) { S.log('! ' + S.describe(e)); }
  save(); busy = null; await S.resume(); showRec(); sync();
}
function mark(label) {
  const t = busy === 'watch' ? ((Date.now() - t0w) / 1000).toFixed(1) : 'idle';
  rec(`${t},MARK,${label}`); save(); showRec();
  const b = [...$('fMarks').children].find(x => x.dataset.m === label);
  if (b) { b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 400); }
}

/* ---------- step 4: export ---------- */
function exportText() {
  const lines = ['CIVIC SCANNER FINDER v1', 'car: 2012 Honda Civic, 5-speed automatic', 'modules: ' + (state.modules.join(' ') || 'not checked'), 'progress: ' + Object.entries(state.progress).map(([k, v]) => k + '@' + hex(v, 4)).join(' '), 'found (module,id,bytes):'];
  for (const hdr in state.results) for (const id in state.results[hdr]) lines.push(`${hdr},${id},${state.results[hdr][id]}`);
  lines.push('recording (seconds,module,id,bytes | seconds,MARK,label):', ...state.rec);
  return lines.join('\n');
}
async function copyOut() {
  const text = exportText(), out = $('fOut');
  try { await navigator.clipboard.writeText(text); $('fCopy').textContent = 'Copied. Paste it to Claude'; setTimeout(() => $('fCopy').textContent = 'Copy results', 3000); out.hidden = true; }
  catch (e) { out.hidden = false; out.value = text; out.focus(); out.select(); $('fCopy').textContent = 'Select all in the box below and copy'; }
}

/* ---------- wiring ---------- */
function sync() {
  const live = S.isLive();
  $('fModules').disabled = !live || !!busy;
  $('fSweep').disabled = !live || !!busy; $('fSweep').hidden = busy === 'sweep'; $('fStop').hidden = busy !== 'sweep';
  $('fWatch').disabled = !live || (busy && busy !== 'watch');
  $('fWatch').textContent = busy === 'watch' ? 'Stop watching' : 'Start watching';
  $('fMod').disabled = $('fRange').disabled = !!busy;
}
$('fMarks').innerHTML = MARKS.map(m => `<button type="button" data-m="${esc(m)}">${esc(m)}</button>`).join('');
$('fMarks').onclick = e => { const b = e.target.closest('button'); if (b) mark(b.dataset.m); };
$('fModules').onclick = findModules;
$('fSweep').onclick = sweep;
$('fStop').onclick = () => { if (busy === 'sweep') busy = 'stopping'; };
$('fWatch').onclick = () => { if (busy === 'watch') busy = 'stopping'; else watch(); };
$('fChanged').onchange = renderTable;
$('fMod').onchange = () => { lastNote = ''; renderRanges(); };
$('fRange').onchange = () => showProgress('');
$('fCopy').onclick = copyOut;
$('fReset').onclick = () => { $('fResetConfirm').hidden = false; };
$('fResetNo').onclick = () => { $('fResetConfirm').hidden = true; };
$('fResetYes').onclick = () => { state = { modules: [], results: {}, progress: {}, rec: [] }; save(); $('fResetConfirm').hidden = true; renderModules(); renderTable(); showRec(); };
setInterval(() => { sync(); if (!busy) showProgress(); }, 1000);
renderModules(); renderTable(); showRec(); sync();
}
