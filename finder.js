// Transmission finder: discovers which manufacturer identifiers (service 22 / 21)
// a module answers, then watches them and records changes with user marks so the
// meaning of each byte can be worked out. Read-only: it sends only 3E (tester
// present) and 21/22 (read data) requests.
{
const S = window.SCANNER;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const HEADERS = ['7E0', '7E1', '7E2', '7E3', '7E4', '7E5', '7E6', '7E7'];
const MOD_NAMES = { '7E0': 'engine/trans computer', '7E1': 'transmission', '7E2': 'module 7E2', '7E3': 'module 7E3', '7E4': 'module 7E4', '7E5': 'module 7E5', '7E6': 'module 7E6', '7E7': 'module 7E7' };
const RANGES = [{ svc: '21', from: 0, to: 0xFF, label: 'Service 21, 00 to FF (quick)' }, { svc: '22', from: 0, to: 0xFF, label: 'Service 22, 0000 to 00FF (quick)' }];
for (let h = 0; h < 16; h++) RANGES.push({ svc: '22', from: h * 0x1000, to: h * 0x1000 + 0xFFF, label: `Service 22, ${hex(h, 1)}000 to ${hex(h, 1)}FFF` });
const MARKS = ['P', 'R', 'N', 'D', '1st', '2nd', '3rd', '4th', '5th', 'Accelerating', 'Coasting', 'Stopped', 'Cold', 'Warm'];
const REC_CAP = 8000, WATCH_CAP = 60;

let state = { modules: [], results: {}, progress: {}, rec: [], tune: {}, miss: {} };
try { const s = JSON.parse(localStorage.getItem('civicFinder') || 'null'); if (s && s.results) state = Object.assign(state, s, { tune: s.tune || {}, miss: s.miss || {} }); } catch (e) {}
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

/* ---------- modules ---------- */
async function probeModules() {
  const found = [];
  for (const h of HEADERS) {
    if (!S.isLive()) break;
    $('fProgress').textContent = 'Looking for modules: checking ' + h + '…';
    await S.send('ATSH' + h, 3000, true);
    let r = ''; try { r = await S.send('3E00', 1500, true); } catch (e) {}
    if (!answered(r)) { try { r = await S.send('22F190', 1500, true); } catch (e) {} }
    if (answered(r)) found.push(h);
  }
  state.modules = found; save(); S.log('Modules: ' + (found.join(' ') || 'none'));
  return found;
}
async function findModules() {
  busy = 'modules'; sync(); await S.pause();
  try { await probeModules(); } catch (e) { S.log('! ' + S.describe(e)); }
  busy = null; await S.resume(); renderModules(); showProgress(''); sync();
}
function renderModules() {
  const list = state.modules.length ? state.modules : [];
  $('fModList').innerHTML = list.length ? list.map(h => `<span class="chip">${esc(h)} ${esc(MOD_NAMES[h] || '')}</span>`).join('') : '';
  const keep = $('fMod').value;
  const opts = Array.from(new Set(['7E0', ...list]));
  $('fMod').innerHTML = opts.map(h => `<option value="${h}">${h} ${esc(MOD_NAMES[h] || '')}</option>`).join('');
  if (opts.includes(keep)) $('fMod').value = keep;
  renderRanges();
}

/* ---------- speed tuning ----------
   suffix: ELM327 accepts a trailing digit = number of replies to wait for, so it
           returns as soon as the module answers instead of waiting out a timeout.
   batch:  service 22 may take several identifiers in one request (UDS allows it).
           Verified by putting a known identifier LAST behind unsupported ones. */
async function tune(hdr, svc) {
  const t = state.tune[hdr + svc] = state.tune[hdr + svc] || { suffix: null, batch: 1, batchTested: false };
  const probe = svc === '22' ? 'F190' : '00';
  if (t.suffix === null) {
    let a = { none: true }, b = { none: true };
    try { a = classify(await S.send(svc + probe, 2000, true), svc, probe); } catch (e) {}
    try { b = classify(await S.send(svc + probe + '1', 2000, true), svc, probe); } catch (e) {}
    t.suffix = !a.none && !b.none && (a.ok === b.ok) && (a.nrc === b.nrc);
    S.log(`Reply hint on ${hdr}: ${t.suffix ? 'works' : 'not supported'}`);
  }
  const known = Object.keys(state.results[hdr] || {}).find(k => k.startsWith('22'));
  const miss = state.miss[hdr] || [];
  if (svc === '22' && !t.batchTested && known && miss.length >= 2) {
    const k = known.slice(2), sfx = t.suffix ? '1' : '';
    const ok = async ids => { try { const raw = await S.send('22' + ids.join('') + sfx, 2000, true); return classify(raw, '22', k).ok; } catch (e) { return false; } };
    t.batch = (await ok([miss[0], miss[1], k])) ? 3 : (await ok([miss[0], k])) ? 2 : 1;
    t.batchTested = true;
    S.log(`Identifiers per request on ${hdr}: ${t.batch}`);
  }
  save(); return t;
}

/* ---------- sweeping ---------- */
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
function totals() {
  const mods = state.modules.length ? state.modules : ['7E0'];
  let done = 0, total = 0;
  for (const h of mods) for (const r of RANGES) { const p = state.progress[rangeKey(h, r)] ?? r.from; total += r.to - r.from + 1; done += Math.min(p, r.to + 1) - r.from; }
  return { done, total, found: mods.reduce((n, h) => n + countFound(h), 0), mods };
}
function showProgress(extra) {
  if (extra != null) lastNote = extra; extra = lastNote;
  const t = totals();
  $('fBar').style.width = (t.done / t.total * 100) + '%';
  const head = `Checked ${t.done.toLocaleString()} of ${t.total.toLocaleString()} identifiers (${Math.floor(t.done / t.total * 100)}%). ${t.found} found.`;
  $('fProgress').textContent = (!S.isLive() && !busy ? 'Connect to the dongle first. ' : '') + head + (extra ? ' ' + extra : '');
}
let speed = { n: 0, t0: 0 };
function showSpeed(hdr, svc, r, i) {
  const rate = speed.n / ((Date.now() - speed.t0) / 1000);
  const t = totals(), left = rate > 0 ? Math.round((t.total - t.done) / rate / 60) : null, tn = state.tune[hdr + svc] || {};
  $('fSpeed').textContent = `Now: ${hdr} service ${svc}, ${hex(i, svc === '22' ? 4 : 2)}. ${rate.toFixed(1)} per second` +
    (left != null ? `, about ${left >= 90 ? (left / 60).toFixed(1) + ' hours' : left + ' min'} left for everything.` : '.') +
    ` Fast reply ${tn.suffix ? 'on' : 'off'}, ${tn.batch || 1} per request.`;
}
// Sweeps one range; returns a note. Progress is saved as it goes so it can resume.
async function sweepRange(hdr, r, isRunning) {
  const key = rangeKey(hdr, r), w = r.svc === '22' ? 4 : 2;
  let i = state.progress[key] ?? r.from, silent = 0, sinceSave = 0;
  if (i > r.to) return '';
  await S.send('ATSH' + hdr, 3000, true);
  let t = await tune(hdr, r.svc);
  const q = (ids, sfx) => S.send(r.svc + ids.join('') + (sfx ? '1' : ''), 1500, true);
  const record = (id, h) => { (state.results[hdr] = state.results[hdr] || {})[r.svc + id] = h; renderTable(); };
  const single = async id => {
    let raw; try { raw = await q([id], t.suffix); } catch (e) { return { none: true }; }
    let c = classify(raw, r.svc, id);
    if (c.nrc === '78') { try { c = classify(await q([id], false), r.svc, id); } catch (e) {} }   // "busy, wait": ask again normally
    if (c.ok) record(id, c.hex);
    return c;
  };
  let tries = 0;
  while (i <= r.to && isRunning() && S.isLive()) {
    const n = Math.min(t.batch, r.to - i + 1), ids = [];
    for (let k = 0; k < n; k++) ids.push(hex(i + k, w));
    let c;
    if (n === 1) c = await single(ids[0]);
    else {
      let raw = ''; try { raw = await q(ids, t.suffix); } catch (e) {}
      const pos = S.messages(raw).some(m => m.startsWith('62'));
      if (pos) { for (const id of ids) await single(id); c = { ok: true }; }   // a hit somewhere: check each
      else c = classify(raw, r.svc, ids[0]);
      if (c.nrc === '13') { t.batch = 1; save(); S.log('Combined requests rejected; back to one at a time.'); continue; }   // retry same ids singly
    }
    if (c.nrc === '11') { for (const rr of RANGES) if (rr.svc === r.svc) state.progress[rangeKey(hdr, rr)] = rr.to + 1; save(); return `${hdr} doesn't support service ${r.svc}.`; }
    if (c.nrc === '31' && n === 1 && r.svc === '22') { const m = state.miss[hdr] = state.miss[hdr] || []; if (m.length < 4) m.push(ids[0]); }
    if (c.none) {
      // No answer: ask the same identifiers again rather than skipping them.
      if (++silent > 12) { state.progress[key] = i; save(); return 'no answers for a while'; }
      if (++tries < 3) { await new Promise(res => setTimeout(res, 150 * tries)); continue; }
      (state.skipped = state.skipped || []).push(hdr + ':' + r.svc + ids.join('+'));
    } else silent = 0;
    tries = 0;
    i += n; speed.n += n; sinceSave += n;
    if (c.ok && !t.batchTested && r.svc === '22') { state.progress[key] = i; t = await tune(hdr, r.svc); }   // first hit lets us test batching
    if (sinceSave >= 32) { state.progress[key] = i; save(); sinceSave = 0; showProgress(''); showSpeed(hdr, r.svc, r, i); }
  }
  if (!S.isLive() && i <= r.to) { state.progress[key] = i; save(); return 'disconnected'; }
  state.progress[key] = i; save();
  return '';
}
async function runSweep(jobs) {
  busy = 'sweep'; sync(); await S.pause(); S.keepAwake();
  speed = { n: 0, t0: Date.now() };
  let note = '';
  try {
    try { await S.send('ATST19', 3000, true); } catch (e) {}
    if (jobs === 'all') {
      if (!state.modules.length) await probeModules();
      renderModules();
      if (!state.modules.length) { note = 'No modules answered. Is the engine running?'; }
      const mods = [...state.modules].sort((a, b) => (a === '7E1' ? -1 : b === '7E1' ? 1 : a.localeCompare(b)));
      jobs = [];
      for (const h of mods) for (const r of RANGES) jobs.push([h, r]);
    }
    const waitLive = async ms => { const end = Date.now() + ms; while (!S.isLive() && Date.now() < end && busy === 'sweep') await sleep(500); return S.isLive(); };
    jobs: for (const [h, r] of jobs) {
      let fails = 0;
      while (busy === 'sweep') {
        if (!S.isLive()) {
          $('fSpeed').textContent = 'Bluetooth dropped. Waiting for it to reconnect…';
          if (!(await waitLive(45000))) { note = busy === 'sweep' ? 'Lost the dongle. Reconnect, then tap Continue scan.' : ''; break jobs; }
          await S.pause(); try { await S.send('ATST19', 3000, true); } catch (e) {}
        }
        const key = rangeKey(h, r), before = state.progress[key] ?? r.from;
        let n = '';
        try { n = await sweepRange(h, r, () => busy === 'sweep'); } catch (e) { n = S.describe(e); }
        if (!n || /support/.test(n)) { if (n) S.log(n); break; }
        if ((state.progress[key] ?? r.from) > before) fails = 0; else fails++;
        S.log(`Hiccup on ${h} (${n}), retry ${fails}`);
        if (fails >= 6) { note = `Stopped after repeated problems on ${h}: ${n}. Tap Continue scan to try again.`; break jobs; }
        $('fSpeed').textContent = `Hiccup (${n}). Picking up again in a few seconds…`;
        await sleep(2000 + fails * 2000);
      }
    }
    const t = totals();
    if (!note) note = t.done >= t.total ? 'Scan complete. Copy results and send them to Claude.' : busy === 'sweep' ? '' : 'Paused. Tap Scan everything to continue.';
  } catch (e) { note = 'Stopped: ' + S.describe(e); }
  try { await S.send('ATST32', 3000, true); } catch (e) {}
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
  const lines = ['CIVIC SCANNER FINDER v2', 'car: 2012 Honda Civic, 5-speed automatic', 'modules: ' + (state.modules.join(' ') || 'not checked'), 'tuning: ' + JSON.stringify(state.tune), 'skipped (no answer after 3 tries): ' + ((state.skipped || []).slice(0, 200).join(' ') || 'none'), 'progress: ' + Object.entries(state.progress).map(([k, v]) => k + '@' + hex(v, 4)).join(' '), 'found (module,id,bytes):'];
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
  $('fModules').disabled = $('fSweep').disabled = !live || !!busy;
  $('fAll').disabled = !live || !!busy; $('fAll').hidden = busy === 'sweep'; $('fStop').hidden = busy !== 'sweep';
  const t = totals(); $('fAll').textContent = t.done > 0 && t.done < t.total ? 'Continue scan' : 'Scan everything';
  $('fWatch').disabled = !live || (busy && busy !== 'watch');
  $('fWatch').textContent = busy === 'watch' ? 'Stop watching' : 'Start watching';
  $('fMod').disabled = $('fRange').disabled = !!busy;
}
$('fMarks').innerHTML = MARKS.map(m => `<button type="button" data-m="${esc(m)}">${esc(m)}</button>`).join('');
$('fMarks').onclick = e => { const b = e.target.closest('button'); if (b) mark(b.dataset.m); };
$('fModules').onclick = findModules;
$('fAll').onclick = () => runSweep('all');
$('fSweep').onclick = () => runSweep([[$('fMod').value, RANGES[$('fRange').value]]]);
$('fStop').onclick = () => { if (busy === 'sweep') busy = 'stopping'; };
$('fWatch').onclick = () => { if (busy === 'watch') busy = 'stopping'; else watch(); };
$('fChanged').onchange = renderTable;
$('fMod').onchange = () => renderRanges();
$('fCopy').onclick = copyOut;
$('fReset').onclick = () => { $('fResetConfirm').hidden = false; };
$('fResetNo').onclick = () => { $('fResetConfirm').hidden = true; };
$('fResetYes').onclick = () => { state = { modules: [], results: {}, progress: {}, rec: [], tune: {}, miss: {} }; save(); lastNote = ''; $('fResetConfirm').hidden = true; renderModules(); renderTable(); showRec(); };
setInterval(() => { sync(); if (!busy) showProgress(); }, 1000);
renderModules(); renderTable(); showRec(); sync();
}
