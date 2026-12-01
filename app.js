{
const { MODULES, BLE_SERVICES, DTC_TEXT } = window.SCANNER_CONFIG;
const $ = id => document.getElementById(id);
const vals = {}, seen = {}, unsupported = new Set();
let metric = false, mode = 'idle', supported = null, isCan = true;
try { metric = localStorage.getItem('units') === 'metric'; } catch (e) {}
$('units').value = metric ? 'metric' : 'us';

const allSensors = () => MODULES.flatMap(m => m.sensors);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------------- logging ---------------- */
const logLines = [];
function log(s) { logLines.push(s); if (logLines.length > 300) logLines.shift(); $('log').textContent = logLines.join('\n'); $('log').scrollTop = 1e9; }
function setStatus(text, cls) { $('statusText').textContent = text; $('dot').className = 'dot ' + (cls || ''); }

/* ---------------- tiles ---------------- */
function buildTiles() {
  for (const m of MODULES) {
    if (m.id === 'tires') continue;
    $(m.target).innerHTML = m.sensors.filter(s => s.tile !== false).map(s =>
      `<div class="tile na" id="t_${s.key}"><div class="k">${esc(metric && s.nameMetric ? s.nameMetric : s.name)}</div><div class="v">--</div></div>`).join('');
  }
  const t = MODULES.find(m => m.id === 'transmission');
  $('transNote').textContent = t.sensors.some(s => s.cmd) ? '' : t.note;
  const tires = MODULES.find(m => m.id === 'tires').sensors;
  const tire = s => `<div class="tire" id="t_${s.key}"><div class="v">--</div><div class="k">${esc(s.name)}, no sensor</div></div>`;
  $('car').innerHTML = tire(tires[0]) +
    `<svg class="body-svg" viewBox="0 0 120 230" aria-hidden="true"><rect x="22" y="8" width="76" height="214" rx="30" fill="#1d242c" stroke="#2f3843"/><rect x="32" y="48" width="56" height="36" rx="8" fill="#0d1014"/><rect x="32" y="150" width="56" height="28" rx="8" fill="#0d1014"/><rect x="10" y="40" width="12" height="34" rx="4" fill="#3a444f"/><rect x="98" y="40" width="12" height="34" rx="4" fill="#3a444f"/><rect x="10" y="160" width="12" height="34" rx="4" fill="#3a444f"/><rect x="98" y="160" width="12" height="34" rx="4" fill="#3a444f"/></svg>` +
    tire(tires[1]) + tire(tires[2]) + tire(tires[3]);
  for (const k in vals) paintTile(k);
}
function fmt(s, v) { return v == null ? '--' : v.toFixed(s.dp ?? 0); }
function paintTile(key) {
  const s = allSensors().find(x => x.key === key); const el = $('t_' + key); if (!s || !el || s.tile === false) return;
  const v = vals[key], u = s.unit ? s.unit[metric ? 'metric' : 'us'] : '';
  if (unsupported.has(key)) { el.className = 'tile na'; el.querySelector('.v').textContent = 'Not supported'; return; }
  el.className = 'tile' + (v == null ? ' na' : '') + (v != null && s.hot && s.hot(v) ? ' hot' : '');
  el.querySelector('.v').innerHTML = esc(fmt(s, v)) + (u && v != null ? `<small>${esc(u)}</small>` : '');
}
setInterval(() => { const now = Date.now(); for (const k in seen) { const el = $('t_' + k); if (el && el.classList.contains('tile')) el.classList.toggle('stale', now - seen[k] > 6000); } }, 1000);

/* ---------------- tachometer ---------------- */
const RPM_MAX = 8000, REDLINE = 6800, CX = 150, CY = 150, R = 118, A0 = 150, SWEEP = 240;
const ang = r => (A0 + SWEEP * Math.min(Math.max(r, 0), RPM_MAX) / RPM_MAX) * Math.PI / 180;
const pt = (a, r) => [CX + r * Math.cos(a), CY + r * Math.sin(a)];
function arc(r0, r1, rad) { const [x0, y0] = pt(ang(r0), rad), [x1, y1] = pt(ang(r1), rad); const big = (r1 - r0) / RPM_MAX * SWEEP > 180 ? 1 : 0; return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${rad} ${rad} 0 ${big} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`; }
function drawTachBase() {
  let ticks = '';
  for (let r = 0; r <= RPM_MAX; r += 500) {
    const major = r % 1000 === 0, a = ang(r), [x0, y0] = pt(a, R - (major ? 16 : 9)), [x1, y1] = pt(a, R - 2);
    ticks += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="${r >= REDLINE ? '#ff4d3d' : '#8d99a6'}" stroke-width="${major ? 3 : 1.5}"/>`;
    if (major) { const [lx, ly] = pt(a, R - 32); ticks += `<text x="${lx}" y="${ly + 6}" text-anchor="middle" fill="${r >= REDLINE ? '#ff4d3d' : '#eef2f5'}" font-family="Barlow Condensed" font-weight="600" font-size="18">${r / 1000}</text>`; }
  }
  $('tach').innerHTML =
    `<path d="${arc(0, RPM_MAX, R + 8)}" fill="none" stroke="#232a33" stroke-width="10" stroke-linecap="round"/>` +
    `<path d="${arc(REDLINE, RPM_MAX, R + 8)}" fill="none" stroke="#ff4d3d" stroke-width="10"/>` +
    `<path id="tArc" d="" fill="none" stroke="#5cc8ff" stroke-width="10" stroke-linecap="round"/>` + ticks +
    `<line id="tNeedle" x1="${CX}" y1="${CY}" x2="${CX}" y2="${CY}" stroke="#eef2f5" stroke-width="4" stroke-linecap="round"/>` +
    `<circle cx="${CX}" cy="${CY}" r="9" fill="#eef2f5"/>` +
    `<text id="tSpeed" x="${CX}" y="${CY + 62}" text-anchor="middle" fill="#eef2f5" font-family="Barlow Condensed" font-weight="700" font-size="58">--</text>` +
    `<text id="tSpeedU" x="${CX}" y="${CY + 84}" text-anchor="middle" fill="#8d99a6" font-family="Barlow" font-size="15">mph</text>` +
    `<text x="${CX}" y="${CY - 40}" text-anchor="middle" fill="#8d99a6" font-family="Barlow" font-size="13">x1000 rpm</text>` +
    `<text id="tRpm" x="${CX}" y="${CY + 112}" text-anchor="middle" fill="#5cc8ff" font-family="Barlow Condensed" font-weight="600" font-size="22">-- rpm</text>`;
}
function paintTach() {
  const rpm = vals.rpm, sp = vals.speed;
  const [nx, ny] = pt(ang(rpm || 0), R - 22);
  $('tNeedle').setAttribute('x2', nx); $('tNeedle').setAttribute('y2', ny);
  $('tArc').setAttribute('d', rpm > 40 ? arc(0, rpm, R + 8) : '');
  $('tArc').setAttribute('stroke', rpm >= REDLINE ? '#ff4d3d' : '#5cc8ff');
  $('tSpeed').textContent = sp == null ? '--' : Math.round(sp);
  $('tSpeedU').textContent = metric ? 'km/h' : 'mph';
  $('tRpm').textContent = rpm == null ? '-- rpm' : Math.round(rpm) + ' rpm';
}

function setVal(key, v) {
  vals[key] = v; seen[key] = Date.now();
  if (key === 'rpm' || key === 'speed') {
    paintTach();
    for (const s of allSensors()) if (s.derived) { vals[s.key] = s.derived(vals); seen[s.key] = Date.now(); paintTile(s.key); }
  } else paintTile(key);
}

/* ---------------- BLE transport (ELM327) ---------------- */
let device = null, rx = null, tx = null, buf = '', pending = null, chain = Promise.resolve();
const enc = new TextEncoder(), dec = new TextDecoder();
// Each reply ends with one '>' prompt. With echo on (ATE1) a reply also starts
// with the command it answers, so a late reply to an earlier, timed-out command
// is recognised and dropped instead of being handed to the next command (which
// would pair every later answer with the wrong request). Without echo, the
// sender waits briefly after a timeout so a late reply lands while nobody waits.
let echoOn = false, drainUntil = 0;
function onData(e) {
  buf += dec.decode(e.target.value);
  let k;
  while ((k = buf.indexOf('>')) >= 0) {
    let r = buf.slice(0, k); buf = buf.slice(k + 1);
    if (!pending) continue;
    if (echoOn) {
      const lines = r.split(/[\r\n]+/).filter(l => l.trim());
      if ((lines[0] || '').replace(/\s/g, '').toUpperCase() !== pending.cmd) continue;
      r = lines.slice(1).join('\r');
    }
    const p = pending; pending = null; p.resolve(r);
  }
}
async function writeRaw(s) {
  const bytes = enc.encode(s);
  for (let i = 0; i < bytes.length; i += 20) {
    const part = bytes.slice(i, i + 20);
    if (tx.properties.writeWithoutResponse && tx.writeValueWithoutResponse) await tx.writeValueWithoutResponse(part);
    else await tx.writeValue(part);
  }
}
function send(cmd, timeout = 3000, quiet = false) {
  const job = chain.then(() => new Promise(async (resolve, reject) => {
    const wait = drainUntil - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait));
    buf = '';
    const t = setTimeout(() => { if (pending) { pending = null; if (!echoOn) drainUntil = Date.now() + 700; reject(new Error('timeout ' + cmd)); } }, timeout);
    pending = { cmd: cmd.toUpperCase(), resolve: r => { clearTimeout(t); resolve(r); } };
    try { await writeRaw(cmd + '\r'); } catch (e) { clearTimeout(t); pending = null; reject(e); }
  })).then(r => { if (!quiet) log('> ' + cmd + '\n' + r.trim()); return r; });
  chain = job.catch(() => {});
  return job;
}

/* ---------------- response parsing ---------------- */
function messages(raw) {
  const out = [];
  for (let l of raw.toUpperCase().split(/[\r\n]+/)) {
    l = l.replace(/\s/g, '');
    if (!l || l.includes('SEARCHING')) continue;
    if (/^[0-9A-F]{3}$/.test(l)) { out.push(''); continue; }          // multi-frame length line
    const m = l.match(/^[0-9A-F]:(.*)$/);
    if (m) { if (!out.length) out.push(''); out[out.length - 1] += m[1]; continue; }
    out.push(l);
  }
  return out;
}
const ERR = /NODATA|UNABLETOCONNECT|\?|STOPPED|CANERROR|BUSINIT|BUSERROR|ERROR/;
function pidBytes(raw, cmd) {
  const echo = (parseInt(cmd.slice(0, 2), 16) + 0x40).toString(16).toUpperCase() + cmd.slice(2);
  for (const m of messages(raw)) {
    if (ERR.test(m)) continue;
    const i = m.indexOf(echo); if (i < 0) continue;
    const hex = m.slice(i + echo.length), b = [];
    for (let j = 0; j + 1 < hex.length; j += 2) b.push(parseInt(hex.slice(j, j + 2), 16));
    return b;
  }
  return null;
}
function dtcStr(a, b) { return 'PCBU'[a >> 6] + ((a >> 4) & 3) + (a & 15).toString(16).toUpperCase() + b.toString(16).toUpperCase().padStart(2, '0'); }
function parseDtcs(raw, modeHex) {
  const echo = (parseInt(modeHex, 16) + 0x40).toString(16).toUpperCase(), codes = new Set();
  for (const m of messages(raw)) {
    if (ERR.test(m) || !m.startsWith(echo)) continue;
    let hex = m.slice(2);
    if (isCan) { const n = parseInt(hex.slice(0, 2), 16); hex = hex.slice(2, 2 + n * 4); }
    for (let j = 0; j + 3 < hex.length; j += 4) {
      const a = parseInt(hex.slice(j, j + 2), 16), b = parseInt(hex.slice(j + 2, j + 4), 16);
      if (a || b) codes.add(dtcStr(a, b));
    }
  }
  return [...codes];
}

/* ---------------- connection ---------------- */
function describe(e) {
  if (e == null) return 'unknown error';
  if (typeof e === 'string') return e;
  const parts = [e.name, e.message, e.code].filter(x => x != null && x !== '');
  if (parts.length) return parts.join(': ');
  try { return JSON.stringify(e) || String(e); } catch (x) { return String(e); }
}
const NAME_PREFIXES = ['OBD', 'obd', 'V-LINK', 'Vgate', 'vgate', 'IOS-Vlink', 'VEEPEAK', 'Veepeak', 'ELM', 'Android-Vlink', 'OBDLink', 'KONNWEI', 'iCar'];
async function pickDevice() {
  try {
    return await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_SERVICES });
  } catch (e) {
    if (e && e.name === 'NotFoundError') throw e;   // user closed the picker
    log('Picker (all devices) failed: ' + describe(e) + '. Retrying with filters.');
    return await navigator.bluetooth.requestDevice({
      filters: BLE_SERVICES.map(s => ({ services: [s] })).concat(NAME_PREFIXES.map(n => ({ namePrefix: n }))),
      optionalServices: BLE_SERVICES,
    });
  }
}
async function connect() {
  stopDemo();
  if (!navigator.bluetooth) { showBtHelp(); return; }
  let step = 'opening device list';
  try {
    setStatus('Choose your dongle in the list…', 'busy');
    device = await pickDevice();
    log('Picked: ' + (device.name || '(no name)') + ' id ' + device.id);
    step = 'watching for disconnect';
    try { device.addEventListener('gattserverdisconnected', onDisconnect); } catch (x) { log('No disconnect events: ' + describe(x)); }
    userClosed = false;
    step = await attach(s => { step = s; });
    readCodes();
  } catch (e) {
    const msg = describe(e);
    log('Error while ' + step + ': ' + msg);
    setStatus(e && e.name === 'NotFoundError' ? 'No device chosen' : 'Failed while ' + step + ': ' + msg, 'err');
    userClosed = true; try { device && device.gatt.disconnect(); } catch (x) {}
  }
}
let userClosed = false, reconnecting = false;
// Connects GATT, finds the serial channel and initialises the ELM327. Used for
// the first connection and for automatic reconnects.
async function attach(stepFn) {
  stepFn('connecting');
  setStatus('Connecting to ' + (device.name || 'adapter') + '…', 'busy');
  const server = await device.gatt.connect();
  stepFn('finding OBD service');
  let chars = null;
  for (const s of BLE_SERVICES) {
    try { const svc = await server.getPrimaryService(s); chars = await svc.getCharacteristics(); log('Service ' + s + ' found'); break; }
    catch (e) { log('Service ' + s.slice(4, 8) + ': ' + describe(e)); }
  }
  if (!chars) throw new Error('No known OBD service on this device. Is this the dongle? Send the log to get its service added.');
  log('Characteristics: ' + chars.map(c => String(c.uuid || '?').slice(4, 8) + ' [' + ['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'].filter(k => c.properties[k]).join(',') + ']').join(' '));
  if (rx) { try { rx.removeEventListener('characteristicvaluechanged', onData); } catch (e) {} }
  rx = chars.find(c => c.properties.notify || c.properties.indicate);
  tx = chars.find(c => c.properties.write || c.properties.writeWithoutResponse);
  if (!rx || !tx) throw new Error('Adapter has no read/write channel');
  stepFn('starting notifications');
  await rx.startNotifications(); rx.addEventListener('characteristicvaluechanged', onData);
  stepFn('talking to adapter');
  buf = ''; echoOn = false; drainUntil = 0; header = '7DF';
  await initElm();
  mode = 'live'; setStatus('Connected to ' + (device.name || 'adapter'), 'on'); setButtons();
  keepAwake(); pollLoop();
  return 'connected';
}
async function onDisconnect() {
  if (mode === 'demo') return;
  mode = 'idle'; setButtons();
  if (userClosed || reconnecting || !device) { setStatus('Disconnected', userClosed ? '' : 'err'); return; }
  reconnecting = true;
  for (let n = 1; n <= 6 && !userClosed; n++) {
    setStatus(`Connection dropped. Reconnecting (try ${n} of 6)…`, 'busy'); log('Reconnect attempt ' + n);
    await sleep(1500 * n);
    try { await attach(() => {}); log('Reconnected'); reconnecting = false; return; } catch (e) { log('Reconnect failed: ' + describe(e)); }
  }
  reconnecting = false;
  if (!userClosed) setStatus('Disconnected. Tap Connect to dongle.', 'err');
}
async function initElm() {
  setStatus('Waking adapter…', 'busy');
  try { await send('ATZ', 5000); } catch (e) { await send('ATZ', 5000); }
  for (const c of ['ATE1', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATSP0']) await send(c);
  try { const r = await send('ATI'); echoOn = (r.split(/[\r\n]+/).find(l => l.trim()) || '').replace(/\s/g, '').toUpperCase() === 'ATI'; } catch (e) {}
  log('Reply matching: ' + (echoOn ? 'echo' : 'timing fallback'));
  if (!echoOn) { try { await send('ATE0'); } catch (e) {} }
  setStatus('Finding car protocol (key must be on)…', 'busy');
  const r = await send('0100', 10000);
  if (!pidBytes(r, '0100')) throw new Error('Car not responding. Turn the key to ON or start the engine.');
  const p = (await send('ATDPN')).replace(/[^0-9A-F]/gi, '').slice(-1).toUpperCase();
  isCan = '6789AB'.includes(p); log('Protocol ' + p + (isCan ? ' (CAN)' : ''));
  supported = new Set();
  for (let base = 0; base <= 0xA0; base += 0x20) {
    const cmd = '01' + base.toString(16).toUpperCase().padStart(2, '0');
    const b = pidBytes(base ? await send(cmd) : r, cmd); if (!b) break;
    for (let i = 0; i < 32; i++) if (b[i >> 3] & (0x80 >> (i & 7))) supported.add(base + i + 1);
    if (!(b[3] & 1)) break;
  }
  for (const s of allSensors()) if (s.cmd && s.cmd.startsWith('01') && !supported.has(parseInt(s.cmd.slice(2), 16))) { unsupported.add(s.key); paintTile(s.key); }
}
let header = '7DF', paused = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function pollLoop() {
  let cycle = 0;
  while (mode === 'live') {
    if (paused) { await sleep(250); continue; }
    for (const s of allSensors()) {
      if (mode !== 'live') return;
      if (paused) break;
      if (!s.cmd || unsupported.has(s.key) || cycle % (s.every || 1)) continue;
      try {
        const want = s.header || '7DF';
        if (isCan && want !== header) { await send('ATSH' + want); header = want; }
        const r = await send(s.cmd);
        const v = s.raw ? s.decode(r.replace(/[^0-9.]/g, ''), metric) : (b => b ? s.decode(b, metric) : null)(pidBytes(r, s.cmd));
        if (v != null && !isNaN(v)) setVal(s.key, v);
      } catch (e) { log('! ' + describe(e)); }
    }
    if (cycle % 25 === 0) await readMil().catch(() => {});
    cycle++;
  }
}

/* ---------------- codes ---------------- */
let codes = { stored: [], pending: [] }, mil = null;
async function readMil() {
  const b = pidBytes(await send('0101'), '0101'); if (!b) return;
  mil = { on: !!(b[0] & 0x80), count: b[0] & 0x7f }; paintMil();
}
function paintMil() {
  if (!mil) return;
  $('milIcon').setAttribute('fill', mil.on ? '#ffb020' : '#3fd68a');
  $('milText').textContent = 'Check engine light: ' + (mil.on ? 'ON' : 'off');
  $('milSub').textContent = mil.count + ' stored code' + (mil.count === 1 ? '' : 's') + ' reported by the engine computer';
}
async function readCodes() {
  if (mode === 'demo') return paintCodes();
  $('btnRead').disabled = true;
  try {
    await readMil();
    codes.stored = parseDtcs(await send('03', 6000), '03');
    codes.pending = parseDtcs(await send('07', 6000), '07');
    paintCodes();
  } catch (e) { log('! ' + describe(e)); }
  setButtons();
}
function paintCodes() {
  const row = (c, p) => `<li><span class="c${p ? ' p' : ''}">${esc(c)}</span><span class="d">${esc(DTC_TEXT[c] || 'Not in built-in list')}${p ? ' (pending, not yet confirmed)' : ''}. <a href="https://www.google.com/search?q=${encodeURIComponent(c + ' 2012 Honda Civic')}">Look it up</a></span></li>`;
  const html = codes.stored.map(c => row(c, false)).join('') + codes.pending.filter(c => !codes.stored.includes(c)).map(c => row(c, true)).join('');
  $('codeList').innerHTML = html;
  $('codeEmpty').hidden = !!html;
  $('codeEmpty').textContent = 'No stored or pending codes.';
}
async function clearCodes() {
  $('clearConfirm').hidden = true;
  if (mode === 'demo') { codes = { stored: [], pending: [] }; mil = { on: false, count: 0 }; paintMil(); return paintCodes(); }
  try { await send('04', 6000); log('Codes cleared'); } catch (e) { log('! ' + describe(e)); }
  readCodes();
}

/* ---------------- demo ---------------- */
let demoTimer = null, demoT = 0;
function startDemo() {
  if (mode === 'live') return;
  mode = 'demo'; setStatus('Demo data (not your car)', 'busy'); setButtons();
  unsupported.clear(); unsupported.add('fuel');
  mil = { on: true, count: 1 }; codes = { stored: ['P0420'], pending: ['P0456'] }; paintMil(); paintCodes();
  demoTimer = setInterval(() => {
    demoT += 0.1; const kmh = Math.max(0, 55 + 35 * Math.sin(demoT / 4));
    const gear = kmh < 18 ? 1 : kmh < 35 ? 2 : kmh < 55 ? 3 : kmh < 75 ? 4 : 5;
    const rpm = 750 + kmh * [0, 95, 58, 40, 31, 26][gear] + 120 * Math.sin(demoT * 3);
    setVal('speed', metric ? kmh : kmh * 0.621371); setVal('rpm', rpm);
    if (Math.round(demoT * 10) % 10 === 0) {
      setVal('coolant', metric ? 90 : 194); setVal('iat', metric ? 24 : 75);
      setVal('load', 20 + 30 * Math.abs(Math.sin(demoT))); setVal('throttle', 14 + 12 * Math.abs(Math.sin(demoT / 2)));
      setVal('timing', 12 + 6 * Math.sin(demoT)); setVal('maf', 4 + rpm / 400); setVal('volts', 14.1);
    }
  }, 100);
}
function stopDemo() { if (demoTimer) clearInterval(demoTimer); demoTimer = null; if (mode === 'demo') mode = 'idle'; }

/* ---------------- UI wiring ---------------- */
function setButtons() {
  const on = mode === 'live' || mode === 'demo';
  $('btnRead').disabled = !on; $('btnClear').disabled = !on; $('consoleSend').disabled = mode !== 'live';
  $('btnConnect').textContent = mode === 'live' ? 'Disconnect' : 'Connect to dongle';
  $('btnDemo').textContent = mode === 'demo' ? 'Stop demo' : 'Demo';
}
function showBtHelp() {
  const b = $('btBanner'); b.hidden = false;
  b.textContent = /iPhone|iPad|iPod/.test(navigator.userAgent)
    ? 'This browser can\'t use Bluetooth. On iPhone, install the free Bluefy browser from the App Store and open this page there.'
    : 'This browser can\'t use Bluetooth here. Use Chrome on Android or desktop, or Bluefy on iPhone, and open this page from its https address (not inside the Claude app).';
}
let wake = null;
async function keepAwake() { try { wake = await navigator.wakeLock.request('screen'); } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && mode === 'live') keepAwake(); });
$('btnConnect').onclick = () => {
  if (mode === 'live' || reconnecting) { userClosed = true; mode = 'idle'; try { device.gatt.disconnect(); } catch (e) {} setStatus('Disconnected'); setButtons(); return; }
  connect();
};
$('btnDemo').onclick = () => { if (mode === 'demo') { stopDemo(); setStatus('Not connected'); setButtons(); } else startDemo(); };
$('btnRead').onclick = readCodes;
$('btnClear').onclick = () => { $('clearConfirm').hidden = false; };
$('btnClearNo').onclick = () => { $('clearConfirm').hidden = true; };
$('btnClearYes').onclick = clearCodes;
$('units').onchange = e => {
  metric = e.target.value === 'metric'; try { localStorage.setItem('units', e.target.value); } catch (x) {}
  for (const k in vals) delete vals[k]; buildTiles(); paintTach();
};
$('consoleForm').onsubmit = async e => {
  e.preventDefault(); const c = $('consoleIn').value.trim().toUpperCase(); if (!c || mode !== 'live') return;
  try { await send(c, 6000); } catch (x) { log('! ' + describe(x)); } $('consoleIn').value = '';
};

// Shared adapter access for add-ons such as finder.js. pause() stops dashboard
// polling and waits for the in-flight command; resume() restores the broadcast header.
window.SCANNER = {
  send, messages, log, describe, keepAwake,
  isLive: () => mode === 'live',
  isReconnecting: () => reconnecting,
  isCan: () => isCan,
  pause: async () => { paused = true; await chain; },
  resume: async () => {
    if (mode === 'live' && isCan) { try { await send('ATSH7DF'); } catch (e) {} }
    header = '7DF'; paused = false;
  },
};

buildTiles(); drawTachBase(); paintTach(); setButtons();
if (!navigator.bluetooth) showBtHelp();
startDemo();
}
