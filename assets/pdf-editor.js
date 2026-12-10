// Adz Mush PDF Editor: runs fully in the browser. PDF rendering by PDF.js, saving by pdf-lib.
import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';

const VENDOR = new URL('./vendor/pdfjs/', import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.min.mjs';
const PL = window.PDFLib;

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
let nid = 1;
const uid = (p) => p + (nid++) + '_' + Math.random().toString(36).slice(2, 6);
const DPR = () => Math.min(window.devicePixelRatio || 1, 2.5);

const FONTS = {
  Helvetica: { label: 'Sans (Helvetica)', css: 'Helvetica, Arial, "Liberation Sans", "Nimbus Sans", sans-serif', std: { n: 'Helvetica', b: 'HelveticaBold', i: 'HelveticaOblique', bi: 'HelveticaBoldOblique' } },
  Times: { label: 'Serif (Times)', css: '"Times New Roman", Times, "Liberation Serif", "Nimbus Roman", serif', std: { n: 'TimesRoman', b: 'TimesRomanBold', i: 'TimesRomanItalic', bi: 'TimesRomanBoldItalic' } },
  Courier: { label: 'Mono (Courier)', css: '"Courier New", Courier, "Liberation Mono", "Nimbus Mono PS", monospace', std: { n: 'Courier', b: 'CourierBold', i: 'CourierOblique', bi: 'CourierBoldOblique' } }
};
const SWATCHES = ['#111111', '#ffffff', '#e0301e', '#f26a1b', '#f2c21b', '#1f8f3a', '#1f4fd1', '#7a3fd1'];
const HL_SWATCHES = ['#ffe14d', '#7cf27c', '#ff8ad8', '#7cd3ff', '#ffb347'];
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const LINE_H = 1.2;

const S = {
  name: 'document.pdf', bytes: null, pdf: null, src: [], pages: [], objects: [], images: new Map(),
  sel: null, tool: 'select', zoom: 1, undo: [], redo: [], forms: [], formValues: {}, editing: null,
  els: new Map(), visible: new Set(), dirty: false, observer: null
};
const D = {
  text: { font: 'Helvetica', size: 14, bold: false, italic: false, color: '#111111', opacity: 1 },
  draw: { color: '#1f4fd1', width: 2.5, opacity: 1 },
  shape: { color: '#e0301e', width: 2, fill: null, opacity: 1 },
  line: { color: '#e0301e', width: 2, opacity: 1 },
  highlight: { color: '#ffe14d', opacity: 0.45 },
  whiteout: { color: '#ffffff' },
  mark: { color: '#1f8f3a', width: 2.5, opacity: 1 },
  image: { opacity: 1 }
};

/* ---------- helpers ---------- */
function toast(msg, ms = 2600) {
  const t = $('#pe-toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms);
}
function showError(msg) { const e = $('#pe-error'); e.textContent = msg; e.hidden = !msg; }
function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgbToHex(r, g, b) { return '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join(''); }
function plColor(h) { const [r, g, b] = hexToRgb(h); return PL.rgb(r / 255, g / 255, b / 255); }
const baseCache = new Map();
function baselineRatio(font, bold, italic) {
  const k = font + bold + italic;
  if (baseCache.has(k)) return baseCache.get(k);
  const d = document.createElement('div');
  d.style.cssText = `position:absolute;left:-9999px;top:0;white-space:pre;line-height:${LINE_H};font:${italic ? 'italic ' : ''}${bold ? 700 : 400} 100px/${LINE_H} ${FONTS[font].css}`;
  d.textContent = 'Hg';
  const m = document.createElement('span');
  m.style.cssText = 'display:inline-block;width:1px;height:0;vertical-align:baseline';
  d.appendChild(m); document.body.appendChild(d);
  const r = (m.getBoundingClientRect().top - d.getBoundingClientRect().top) / 100;
  d.remove();
  const v = r > 0.5 && r < 1.2 ? r : 0.93;
  baseCache.set(k, v);
  return v;
}
function cssFont(o, z = 1) { return `${o.italic ? 'italic ' : ''}${o.bold ? 700 : 400} ${o.size * z}px/${LINE_H} ${FONTS[o.font].css}`; }
function pageById(id) { return S.pages.find((p) => p.id === id); }
function objById(id) { return S.objects.find((o) => o.id === id); }
function snapshot() { return JSON.stringify({ pages: S.pages, objects: S.objects.map(stripObj) }); }
function stripObj(o) { const c = {}; for (const k in o) if (k[0] !== '_') c[k] = o[k]; return c; }
function pushHistory(snap) {
  S.undo.push(snap || snapshot());
  if (S.undo.length > 80) S.undo.shift();
  S.redo = []; S.dirty = true; updateUndoButtons();
}
function restore(snap) {
  const d = JSON.parse(snap);
  const pagesChanged = JSON.stringify(d.pages) !== JSON.stringify(S.pages);
  S.pages = d.pages; S.objects = d.objects; S.sel = null; S.editing = null;
  if (pagesChanged) buildPages(); else renderAllLayers();
  renderProps(); updateUndoButtons();
}
function undo() { if (!S.undo.length) return; finishEditing(); S.redo.push(snapshot()); restore(S.undo.pop()); }
function redo() { if (!S.redo.length) return; finishEditing(); S.undo.push(snapshot()); restore(S.redo.pop()); }
function updateUndoButtons() { $('#pe-undo').disabled = !S.undo.length; $('#pe-redo').disabled = !S.redo.length; }

/* ---------- open ---------- */
async function openFile(file) {
  if (!file) return;
  if (!/pdf/i.test(file.type) && !/\.pdf$/i.test(file.name)) { showError('That file isn\'t a PDF. Please choose a .pdf file.'); return; }
  showError('');
  const label = $('#pe-drop strong'); const old = label.textContent; label.textContent = 'Opening…';
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await loadBytes(bytes, file.name);
  } catch (e) {
    console.error(e);
    showError(e && e.userMessage ? e.userMessage : 'Sorry, this PDF couldn\'t be opened. It may be damaged or use features this editor doesn\'t support.');
    $('#pe-start').hidden = false; $('#pe-editor').hidden = true;
  } finally { label.textContent = old; }
}

async function loadBytes(bytes, name) {
  let lib;
  try { lib = await PL.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }); } catch (e) { throw Object.assign(new Error('pdf-lib'), { userMessage: 'Sorry, this PDF couldn\'t be read. It may be damaged.' }); }
  if (lib.isEncrypted) throw Object.assign(new Error('enc'), { userMessage: 'This PDF is password-protected or locked, so it can\'t be edited here.' });
  const task = pdfjsLib.getDocument({ data: bytes.slice(), cMapUrl: VENDOR + 'cmaps/', cMapPacked: true, standardFontDataUrl: VENDOR + 'standard_fonts/', isEvalSupported: false });
  task.onPassword = () => { task.destroy(); };
  const pdf = await task.promise;
  if (S.pdf) { try { S.pdf.destroy(); } catch (e) { /* ignore */ } }
  Object.assign(S, { name: name || 'document.pdf', bytes, pdf, src: [], pages: [], objects: [], sel: null, editing: null, undo: [], redo: [], formValues: {}, dirty: false });
  for (let i = 1; i <= pdf.numPages; i++) {
    const proxy = await pdf.getPage(i);
    const vp = proxy.getViewport({ scale: 1 });
    S.src.push({ proxy, vp, w: vp.width, h: vp.height, items: null });
    S.pages.push({ id: uid('p'), src: i - 1, w: vp.width, h: vp.height });
  }
  readForms(lib);
  $('#pe-start').hidden = true; $('#pe-editor').hidden = false;
  document.body.classList.add('pe-active');
  setTool('select');
  S.zoom = fitZoom();
  buildPages();
  updateUndoButtons(); renderProps();
  if (window.innerWidth > 760) $('#pe-app').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('#pe-scroll').scrollTop = 0;
}

function readForms(lib) {
  S.forms = [];
  try {
    const form = lib.getForm();
    for (const f of form.getFields()) {
      const name = f.getName();
      try {
        if (f instanceof PL.PDFTextField) S.forms.push({ name, type: 'text', value: f.getText() || '', multiline: f.isMultiline() });
        else if (f instanceof PL.PDFCheckBox) S.forms.push({ name, type: 'check', value: f.isChecked() });
        else if (f instanceof PL.PDFDropdown || f instanceof PL.PDFOptionList) S.forms.push({ name, type: 'select', options: f.getOptions(), value: (f.getSelected() || [])[0] || '' });
        else if (f instanceof PL.PDFRadioGroup) S.forms.push({ name, type: 'select', options: f.getOptions(), value: f.getSelected() || '' });
      } catch (e) { /* skip odd field */ }
    }
  } catch (e) { /* no form */ }
  const btn = $('#pe-forms');
  btn.hidden = !S.forms.length;
  $('#pe-forms-count').textContent = S.forms.length ? String(S.forms.length) : '';
  $('#pe-side').hidden = true;
  renderFields();
}

function renderFields() {
  const box = $('#pe-fields'); box.innerHTML = '';
  for (const f of S.forms) {
    const wrap = document.createElement('label');
    wrap.className = 'pe-field' + (f.type === 'check' ? ' cb' : '');
    const label = document.createElement('span'); label.textContent = f.name;
    let input;
    if (f.type === 'text') {
      input = document.createElement(f.multiline ? 'textarea' : 'input');
      if (!f.multiline) input.type = 'text'; else input.rows = 3;
      input.value = S.formValues[f.name] ?? f.value;
      input.addEventListener('input', () => { S.formValues[f.name] = input.value; S.dirty = true; });
    } else if (f.type === 'check') {
      input = document.createElement('input'); input.type = 'checkbox';
      input.checked = S.formValues[f.name] ?? f.value;
      input.addEventListener('change', () => { S.formValues[f.name] = input.checked; S.dirty = true; });
    } else {
      input = document.createElement('select');
      input.appendChild(new Option('—', ''));
      for (const o of f.options) input.appendChild(new Option(o, o));
      input.value = S.formValues[f.name] ?? f.value;
      input.addEventListener('change', () => { S.formValues[f.name] = input.value; S.dirty = true; });
    }
    if (f.type === 'check') { wrap.append(input, label); } else { wrap.append(label, input); }
    box.appendChild(wrap);
  }
}

/* ---------- layout ---------- */
function fitZoom() {
  const avail = $('#pe-scroll').clientWidth - (window.innerWidth <= 760 ? 18 : 40);
  const maxW = Math.max(...S.pages.map((p) => p.w));
  return clamp(avail / maxW, 0.25, 1.6);
}
function setZoom(z, keepCenter = true) {
  const sc = $('#pe-scroll');
  const ry = sc.scrollHeight ? (sc.scrollTop + sc.clientHeight / 2) / sc.scrollHeight : 0;
  S.zoom = clamp(z, 0.25, 4);
  finishEditing();
  buildPages();
  if (keepCenter) sc.scrollTop = ry * sc.scrollHeight - sc.clientHeight / 2;
}

const ICON = {
  up: '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M12 5v14M6 13l6 6 6-6"/></svg>',
  add: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  del: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>'
};

function buildPages() {
  const host = $('#pe-pages');
  if (S.observer) S.observer.disconnect();
  S.observer = new IntersectionObserver((ents) => {
    for (const en of ents) {
      const id = en.target.dataset.id;
      if (en.isIntersecting) { S.visible.add(id); renderCanvas(id); } else S.visible.delete(id);
    }
  }, { root: $('#pe-scroll'), rootMargin: '600px 0px' });
  const keep = new Set(S.pages.map((p) => p.id));
  for (const [id, r] of S.els) if (!keep.has(id)) { r.wrap.remove(); if (r.task) try { r.task.cancel(); } catch (e) { /* */ } S.els.delete(id); }
  const n = S.pages.length;
  S.pages.forEach((p, i) => {
    let r = S.els.get(p.id);
    if (!r) {
      const wrap = document.createElement('div'); wrap.className = 'pe-pagewrap'; wrap.dataset.id = p.id;
      const head = document.createElement('div'); head.className = 'pe-pagehead';
      const page = document.createElement('div'); page.className = 'pe-page'; page.dataset.id = p.id;
      const canvas = document.createElement('canvas'); canvas.className = 'pdf';
      const layer = document.createElement('div'); layer.className = 'pe-layer'; layer.dataset.id = p.id;
      page.append(canvas, layer); wrap.append(head, page);
      layer.addEventListener('pointerdown', (e) => onDown(e, p.id));
      layer.addEventListener('dblclick', (e) => onDbl(e, p.id));
      r = { wrap, head, page, canvas, layer, renderedZoom: 0, task: null };
      S.els.set(p.id, r);
    }
    r.head.innerHTML = `<span>Page ${i + 1} of ${n}${p.src == null ? ' · blank' : ''}</span><div class="btns">
<button type="button" data-pa="up" title="Move page up" aria-label="Move page ${i + 1} up" ${i === 0 ? 'disabled' : ''}>${ICON.up}</button>
<button type="button" data-pa="down" title="Move page down" aria-label="Move page ${i + 1} down" ${i === n - 1 ? 'disabled' : ''}>${ICON.down}</button>
<button type="button" data-pa="blank" title="Add a blank page after this one">${ICON.add}<span class="lbl">Blank page</span></button>
<button type="button" data-pa="delete" title="Delete this page" aria-label="Delete page ${i + 1}" ${n === 1 ? 'disabled' : ''}>${ICON.del}</button></div>`;
    r.head.onclick = (e) => { const b = e.target.closest('[data-pa]'); if (b && !b.disabled) pageAction(p.id, b.dataset.pa); };
    r.wrap.style.width = Math.round(p.w * S.zoom) + 'px';
    r.page.style.width = Math.round(p.w * S.zoom) + 'px';
    r.page.style.height = Math.round(p.h * S.zoom) + 'px';
    host.appendChild(r.wrap);
    S.observer.observe(r.wrap);
  });
  $('#pe-zoom-label').textContent = Math.round(S.zoom * 100) + '%';
  renderAllLayers();
  for (const id of S.visible) renderCanvas(id);
}

async function renderCanvas(id) {
  const p = pageById(id); const r = S.els.get(id);
  if (!p || !r) return;
  const dpr = DPR();
  if (r.renderedZoom === S.zoom * dpr) return;
  if (p.src == null) { r.renderedZoom = S.zoom * dpr; r.canvas.width = 1; r.canvas.height = 1; return; }
  const s = S.src[p.src];
  let scale = S.zoom * dpr;
  const maxPx = 16e6;
  if (s.w * s.h * scale * scale > maxPx) scale = Math.sqrt(maxPx / (s.w * s.h));
  const vp = s.proxy.getViewport({ scale });
  if (r.task) { try { r.task.cancel(); } catch (e) { /* */ } }
  const c = document.createElement('canvas');
  c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
  const want = S.zoom * dpr;
  r.renderedZoom = want;
  const task = s.proxy.render({ canvasContext: c.getContext('2d'), viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE });
  r.task = task;
  try {
    await task.promise;
    if (r.renderedZoom !== want) return;
    c.className = 'pdf';
    r.canvas.replaceWith(c); r.canvas = c; r.task = null;
  } catch (e) { if (e && e.name !== 'RenderingCancelledException') console.error(e); r.renderedZoom = 0; }
}

function pageAction(id, act) {
  finishEditing();
  const i = S.pages.findIndex((p) => p.id === id);
  if (i < 0) return;
  pushHistory();
  if (act === 'up' && i > 0) [S.pages[i - 1], S.pages[i]] = [S.pages[i], S.pages[i - 1]];
  else if (act === 'down' && i < S.pages.length - 1) [S.pages[i + 1], S.pages[i]] = [S.pages[i], S.pages[i + 1]];
  else if (act === 'blank') { const p = S.pages[i]; S.pages.splice(i + 1, 0, { id: uid('p'), src: null, w: p.w, h: p.h }); }
  else if (act === 'delete' && S.pages.length > 1) {
    S.pages.splice(i, 1);
    S.objects = S.objects.filter((o) => o.pageId !== id);
    if (S.sel && !objById(S.sel)) S.sel = null;
    toast('Page deleted. Press Undo to bring it back.');
  }
  buildPages(); renderProps();
}

/* ---------- object geometry ---------- */
function bbox(o) {
  switch (o.type) {
    case 'text': return { x: o.x, y: o.y, w: o._w || Math.max(8, o.size * 0.6 * Math.max(1, (o.text || '').length)), h: o._h || o.size * LINE_H * Math.max(1, (o.text || '').split('\n').length) };
    case 'line': case 'arrow': return { x: Math.min(o.x1, o.x2), y: Math.min(o.y1, o.y2), w: Math.abs(o.x2 - o.x1), h: Math.abs(o.y2 - o.y1) };
    case 'path': {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of o.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      const h = o.width / 2;
      return { x: x0 - h, y: y0 - h, w: x1 - x0 + 2 * h, h: y1 - y0 + 2 * h };
    }
    default: return { x: o.x, y: o.y, w: o.w, h: o.h };
  }
}
function moveObj(o, dx, dy) {
  if (o.type === 'line' || o.type === 'arrow') { o.x1 += dx; o.x2 += dx; o.y1 += dy; o.y2 += dy; }
  else if (o.type === 'path') o.pts = o.pts.map(([x, y]) => [x + dx, y + dy]);
  else { o.x += dx; o.y += dy; }
}
function arrowHead(o) {
  const ang = Math.atan2(o.y2 - o.y1, o.x2 - o.x1);
  const L = Math.max(8, o.width * 4.5), A = Math.PI / 7;
  return [[o.x2 - L * Math.cos(ang - A), o.y2 - L * Math.sin(ang - A)], [o.x2, o.y2], [o.x2 - L * Math.cos(ang + A), o.y2 - L * Math.sin(ang + A)]];
}
function markPts(o) {
  const { x, y, w, h } = o;
  if (o.type === 'check') return [[[x + w * 0.08, y + h * 0.55], [x + w * 0.38, y + h * 0.85], [x + w * 0.92, y + h * 0.15]]];
  return [[[x + w * 0.12, y + h * 0.12], [x + w * 0.88, y + h * 0.88]], [[x + w * 0.88, y + h * 0.12], [x + w * 0.12, y + h * 0.88]]];
}
function ellipsePts(o, n = 72) {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2, rx = o.w / 2, ry = o.h / 2; const out = [];
  for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
  return out;
}
const ptsToD = (pts, close) => pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join(' ') + (close ? ' Z' : '');
function smoothD(pts) {
  if (pts.length < 3) return ptsToD(pts.length === 1 ? [pts[0], [pts[0][0] + 0.01, pts[0][1]]] : pts);
  let d = `M${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q${pts[i][0].toFixed(2)} ${pts[i][1].toFixed(2)} ${mx.toFixed(2)} ${my.toFixed(2)}`;
  }
  const l = pts[pts.length - 1];
  return d + ` L${l[0].toFixed(2)} ${l[1].toFixed(2)}`;
}

/* ---------- layer rendering ---------- */
const SVGNS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs) { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; }

function renderAllLayers() { for (const p of S.pages) renderLayer(p.id); }

function renderLayer(pageId) {
  const r = S.els.get(pageId); const p = pageById(pageId);
  if (!r || !p) return;
  const z = S.zoom; const L = r.layer;
  if (S.editing) {
    const eo = objById(S.editing);
    const ee = eo && eo.pageId === pageId && L.querySelector(`.pe-obj.txt.editing[data-id="${eo.id}"]`);
    if (ee) eo.text = ee.innerText.replace(/\u00a0/g, ' ').replace(/\r/g, '').replace(/\n$/, '');
  }
  L.innerHTML = '';
  L.className = 'pe-layer' + (['draw', 'rect', 'ellipse', 'line', 'arrow', 'highlight', 'whiteout', 'check', 'cross'].includes(S.tool) ? ' drawing' : '') + (S.tool === 'text' || S.tool === 'date' ? ' texting' : '') + (S.tool === 'edittext' ? ' edittext' : '');
  const used = new Set(S.objects.filter((o) => o.srcKey).map((o) => o.srcKey));
  // existing text boxes for "Edit text"
  if (S.tool === 'edittext' && p.src != null) {
    const s = S.src[p.src];
    if (!s.items) { loadTextItems(p.src).then(() => renderLayer(pageId)); }
    else {
      s.items.forEach((it, idx) => {
        const key = p.src + ':' + idx; if (used.has(key)) return;
        const b = document.createElement('div'); b.className = 'pe-textbox'; b.dataset.item = idx;
        b.title = 'Click to edit';
        Object.assign(b.style, { left: (it.x - 1) * z + 'px', top: (it.top - 1) * z + 'px', width: (it.w + 2) * z + 'px', height: (it.bottom - it.top + 2) * z + 'px' });
        L.appendChild(b);
      });
    }
  }
  const pick = S.tool === 'select' || S.tool === 'edittext';
  for (const o of S.objects) {
    if (o.pageId !== pageId) continue;
    if (o.type === 'text') {
      if (o.cover) {
        const c = document.createElement('div'); c.className = 'pe-cover';
        Object.assign(c.style, { left: o.cover.x * z + 'px', top: o.cover.y * z + 'px', width: o.cover.w * z + 'px', height: o.cover.h * z + 'px', background: o.cover.color });
        L.appendChild(c);
      }
      const t = document.createElement('div'); t.className = 'pe-obj txt'; t.dataset.id = o.id;
      t.textContent = o.text;
      Object.assign(t.style, { left: o.x * z + 'px', top: o.y * z + 'px', font: cssFont(o, z), color: o.color, opacity: o.opacity, minWidth: (o.text ? 0 : 6 * z) + 'px', minHeight: o.size * LINE_H * z + 'px', pointerEvents: pick ? 'auto' : 'none' });
      L.appendChild(t);
      o._w = t.offsetWidth / z; o._h = t.offsetHeight / z;
    } else if (o.type === 'image') {
      const d = document.createElement('div'); d.className = 'pe-obj img'; d.dataset.id = o.id;
      Object.assign(d.style, { left: o.x * z + 'px', top: o.y * z + 'px', width: o.w * z + 'px', height: o.h * z + 'px', opacity: o.opacity, pointerEvents: pick ? 'auto' : 'none' });
      const im = document.createElement('img'); im.alt = ''; im.draggable = false;
      const rec = S.images.get(o.img); if (rec) im.src = rec.url;
      d.appendChild(im); L.appendChild(d);
    } else {
      const svg = svgEl('svg', { class: 'shapes', viewBox: `0 0 ${p.w} ${p.h}`, preserveAspectRatio: 'none' });
      if (o.type === 'highlight') svg.style.mixBlendMode = 'multiply';
      const g = svgEl('g', { 'data-id': o.id });
      const stroke = { fill: 'none', stroke: o.color, 'stroke-width': o.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: o.opacity ?? 1 };
      if (o.type === 'rect') g.appendChild(svgEl('rect', { x: o.x, y: o.y, width: o.w, height: o.h, ...stroke, fill: o.fill || 'none' }));
      else if (o.type === 'ellipse') g.appendChild(svgEl('ellipse', { cx: o.x + o.w / 2, cy: o.y + o.h / 2, rx: o.w / 2, ry: o.h / 2, ...stroke, fill: o.fill || 'none' }));
      else if (o.type === 'highlight') g.appendChild(svgEl('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: o.color, opacity: o.opacity }));
      else if (o.type === 'whiteout') g.appendChild(svgEl('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: o.color }));
      else if (o.type === 'line' || o.type === 'arrow') {
        g.appendChild(svgEl('line', { x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2, ...stroke }));
        if (o.type === 'arrow') g.appendChild(svgEl('path', { d: ptsToD(arrowHead(o)), ...stroke }));
        if (pick) g.appendChild(svgEl('line', { x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2, stroke: 'transparent', 'stroke-width': Math.max(o.width, 14 / z), 'data-id': o.id, style: 'pointer-events:stroke;cursor:move;touch-action:none' }));
      } else if (o.type === 'path') {
        g.appendChild(svgEl('path', { d: smoothD(o.pts), ...stroke, class: 'live' }));
        if (pick) g.appendChild(svgEl('path', { d: smoothD(o.pts), fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(o.width, 14 / z), 'data-id': o.id, style: 'pointer-events:stroke;cursor:move;touch-action:none' }));
      } else if (o.type === 'check' || o.type === 'cross') {
        for (const pts of markPts(o)) g.appendChild(svgEl('path', { d: ptsToD(pts), ...stroke }));
      }
      svg.appendChild(g); L.appendChild(svg);
      if (pick && !['line', 'arrow', 'path'].includes(o.type)) {
        const h = document.createElement('div'); h.className = 'pe-obj hit'; h.dataset.id = o.id;
        Object.assign(h.style, { left: o.x * z + 'px', top: o.y * z + 'px', width: Math.max(o.w * z, 6) + 'px', height: Math.max(o.h * z, 6) + 'px' });
        L.appendChild(h);
      }
    }
  }
  // selection
  const so = S.sel && objById(S.sel);
  if (so && so.pageId === pageId && S.editing !== so.id) drawSelection(L, so);
  if (so && so.pageId === pageId && S.editing === so.id) {
    const el = L.querySelector(`.pe-obj.txt[data-id="${so.id}"]`);
    if (el) makeEditable(el, so);
  }
}

function drawSelection(L, o) {
  const z = S.zoom;
  if (o.type === 'line' || o.type === 'arrow') {
    for (const [k, x, y] of [['p1', o.x1, o.y1], ['p2', o.x2, o.y2]]) {
      const h = document.createElement('div'); h.className = 'pe-handle pt'; h.dataset.h = k;
      Object.assign(h.style, { left: x * z + 'px', top: y * z + 'px' }); L.appendChild(h);
    }
    return;
  }
  const b = bbox(o); const pad = 3;
  const box = document.createElement('div'); box.className = 'pe-sel';
  Object.assign(box.style, { left: b.x * z - pad + 'px', top: b.y * z - pad + 'px', width: b.w * z + pad * 2 + 'px', height: b.h * z + pad * 2 + 'px' });
  const hs = (o.type === 'text' || o.type === 'path') ? ['se'] : ['nw', 'ne', 'sw', 'se'];
  for (const k of hs) { const h = document.createElement('div'); h.className = 'pe-handle'; h.dataset.h = k; box.appendChild(h); }
  L.appendChild(box);
}

/* ---------- text editing ---------- */
function makeEditable(el, o) {
  el.classList.add('editing');
  try { el.contentEditable = 'plaintext-only'; } catch (e) { el.contentEditable = 'true'; }
  if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
  el.spellcheck = true;
  el.style.pointerEvents = 'auto';
  el.addEventListener('input', () => { o._w = el.offsetWidth / S.zoom; o._h = el.offsetHeight / S.zoom; });
  el.addEventListener('paste', (e) => {
    e.preventDefault();
    const t = (e.clipboardData || window.clipboardData).getData('text/plain');
    document.execCommand('insertText', false, t);
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); finishEditing(); renderProps(); }
    e.stopPropagation();
  });
  el.addEventListener('blur', () => { setTimeout(() => { if (el.isConnected && S.editing === o.id && document.activeElement !== el) { finishEditing(); renderProps(); } }, 0); });
  el.focus({ preventScroll: true });
  if (window.matchMedia('(pointer:coarse)').matches) setTimeout(() => { if (el.isConnected) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' }); }, 350);
  if (!o.text) return;
  requestAnimationFrame(() => {
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    const sel = window.getSelection(); const range = document.createRange();
    if (S._caret) {
      const { x, y } = S._caret; S._caret = null;
      let rr = null;
      if (document.caretRangeFromPoint) rr = document.caretRangeFromPoint(x, y);
      else if (document.caretPositionFromPoint) { const cp = document.caretPositionFromPoint(x, y); if (cp) { rr = document.createRange(); rr.setStart(cp.offsetNode, cp.offset); } }
      if (rr && el.contains(rr.startContainer)) { sel.removeAllRanges(); sel.addRange(rr); return; }
    }
    range.selectNodeContents(el); range.collapse(false);
    sel.removeAllRanges(); sel.addRange(range);
  });
}
function startEditing(o, caret) {
  if (o.type !== 'text') return;
  S._editSnap = snapshot();
  S.editing = o.id; S.sel = o.id; S._caret = caret || null;
  renderLayer(o.pageId); renderProps();
}
function finishEditing() {
  if (!S.editing) return;
  const o = objById(S.editing); const r = o && S.els.get(o.pageId);
  S.editing = null;
  if (!o || !r) return;
  const el = r.layer.querySelector(`.pe-obj.txt[data-id="${o.id}"]`);
  if (el) {
    let t = el.innerText.replace(/ /g, ' ').replace(/\r/g, '');
    if (t.endsWith('\n') && !o.text.endsWith('\n')) t = t.replace(/\n$/, '');
    o.text = t;
  }
  const before = S._editSnap; S._editSnap = null;
  if (!o.text.trim() && !o.cover) { S.objects = S.objects.filter((x) => x !== o); S.sel = null; }
  if (before && before !== snapshot()) pushHistory(before);
  renderLayer(o.pageId);
}

/* ---------- edit existing text ---------- */
async function loadTextItems(srcIdx) {
  const s = S.src[srcIdx];
  if (s.items) return s.items;
  if (s._loading) return s._loading;
  s._loading = (async () => {
    const tc = await s.proxy.getTextContent();
    const raw = [];
    for (const it of tc.items) {
      if (typeof it.str !== 'string' || !it.str.length) continue;
      const tx = pdfjsLib.Util.transform(s.vp.transform, it.transform);
      const fh = Math.hypot(tx[2], tx[3]);
      if (fh < 2) continue;
      if (Math.abs(Math.atan2(tx[1], tx[0])) > 0.02) continue;
      const st = tc.styles[it.fontName] || {};
      const asc = st.ascent && st.ascent > 0.4 ? st.ascent : 0.85;
      const desc = st.descent && st.descent < 0 ? st.descent : -0.22;
      const w = Math.abs(it.width) * s.vp.scale;
      raw.push({ str: it.str, x: tx[4], base: tx[5], w, fh, top: tx[5] - fh * asc, bottom: tx[5] - fh * desc, fontName: it.fontName, family: st.fontFamily || '' });
    }
    raw.sort((a, b) => (Math.abs(a.base - b.base) < a.fh * 0.3 ? a.x - b.x : a.base - b.base));
    const lines = [];
    for (const it of raw) {
      const prev = lines[lines.length - 1];
      const end = prev ? prev.x + prev.w : 0;
      if (prev && prev.fontName === it.fontName && Math.abs(prev.base - it.base) < it.fh * 0.3 && Math.abs(prev.fh - it.fh) < it.fh * 0.2 && it.x >= end - it.fh * 0.5 && it.x - end < it.fh * 0.9) {
        const gap = it.x - end;
        prev.str += (gap > it.fh * 0.15 && !prev.str.endsWith(' ') && !it.str.startsWith(' ') ? ' ' : '') + it.str;
        prev.w = Math.max(end, it.x + it.w) - prev.x;
        prev.top = Math.min(prev.top, it.top); prev.bottom = Math.max(prev.bottom, it.bottom);
      } else lines.push({ ...it });
    }
    s.items = lines.filter((l) => l.str.trim() && l.w > 0.5).map((l) => ({ ...l, str: l.str.replace(/\s+$/, '') }));
    return s.items;
  })();
  return s._loading;
}

function fontInfo(srcIdx, it) {
  let name = '', bold = false, italic = false;
  try {
    const px = S.src[srcIdx].proxy;
    if (px.commonObjs.has(it.fontName)) { const f = px.commonObjs.get(it.fontName); name = f.name || ''; bold = !!(f.bold || f.black); italic = !!f.italic; }
  } catch (e) { /* */ }
  const n = name.replace(/^[A-Z]{6}\+/, '');
  bold = bold || /bold|black|heavy|semibold|demi/i.test(n);
  italic = italic || /italic|oblique/i.test(n);
  let font = 'Helvetica';
  if (/courier|mono|consol|menlo/i.test(n) || it.family === 'monospace') font = 'Courier';
  else if ((/times|georgia|garamond|cambria|minion|palatino|baskerville|caslon|didot|bookman|century|roman|serif/i.test(n) && !/sans/i.test(n)) || (!n && it.family === 'serif') || (it.family === 'serif' && !/sans|arial|helvet|calibri|verdana|tahoma|segoe|roboto|inter|open/i.test(n))) font = 'Times';
  return { font, bold, italic };
}

function sampleColors(pageId, it) {
  const r = S.els.get(pageId); const p = pageById(pageId);
  const out = { bg: '#ffffff', fg: '#111111' };
  if (!r || !r.canvas || r.canvas.width < 4) return out;
  try {
    const c = r.canvas; const k = c.width / p.w;
    const ctx = c.getContext('2d');
    const x0 = Math.max(0, Math.floor((it.x - 3) * k)), x1 = Math.min(c.width - 1, Math.ceil((it.x + it.w + 3) * k));
    const y0 = Math.max(0, Math.floor((it.top - 3) * k)), y1 = Math.min(c.height - 1, Math.ceil((it.bottom + 3) * k));
    const W = x1 - x0 + 1, H = y1 - y0 + 1;
    if (W < 3 || H < 3) return out;
    const data = ctx.getImageData(x0, y0, W, H).data;
    const px = (x, y) => { const i = (y * W + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
    const ring = [];
    const m = Math.max(1, Math.round(1.5 * k));
    for (let x = 0; x < W; x++) for (let y = 0; y < m; y++) { ring.push(px(x, y)); ring.push(px(x, H - 1 - y)); }
    for (let y = 0; y < H; y++) for (let x = 0; x < m; x++) { ring.push(px(x, y)); ring.push(px(W - 1 - x, y)); }
    const buckets = new Map();
    for (const [a, b, cc] of ring) { const key = (a >> 4) + ',' + (b >> 4) + ',' + (cc >> 4); const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 }; e.n++; e.r += a; e.g += b; e.b += cc; buckets.set(key, e); }
    let best = null; for (const e of buckets.values()) if (!best || e.n > best.n) best = e;
    const bg = [best.r / best.n, best.g / best.n, best.b / best.n];
    out.bg = rgbToHex(...bg);
    let maxD = 0; const dist = [];
    for (let y = m; y < H - m; y++) for (let x = m; x < W - m; x++) { const q = px(x, y); const d = Math.hypot(q[0] - bg[0], q[1] - bg[1], q[2] - bg[2]); dist.push([d, q]); if (d > maxD) maxD = d; }
    if (maxD > 40) {
      let n = 0, rr = 0, gg = 0, bb = 0;
      for (const [d, q] of dist) if (d >= maxD * 0.85) { n++; rr += q[0]; gg += q[1]; bb += q[2]; }
      if (n) out.fg = rgbToHex(rr / n, gg / n, bb / n);
    }
  } catch (e) { /* tainted or not ready */ }
  return out;
}

function editExisting(pageId, idx, ev) {
  const p = pageById(pageId); const it = S.src[p.src].items[idx];
  const info = fontInfo(p.src, it);
  const col = sampleColors(pageId, it);
  const size = Math.round(it.fh * 10) / 10;
  const pad = Math.max(0.8, it.fh * 0.06);
  pushHistory();
  const o = {
    id: uid('o'), pageId, type: 'text', text: it.str, font: info.font, bold: info.bold, italic: info.italic, size, color: col.fg, opacity: 1,
    x: it.x, y: it.base - baselineRatio(info.font, info.bold, info.italic) * size,
    cover: { x: it.x - pad, y: it.top - pad, w: it.w + pad * 2, h: it.bottom - it.top + pad * 2, color: col.bg }, srcKey: p.src + ':' + idx
  };
  S.objects.push(o);
  S._editSnap = null;
  S.editing = o.id; S.sel = o.id; S._caret = ev ? { x: ev.clientX, y: ev.clientY } : null;
  S._editSnap = snapshot();
  renderLayer(pageId); renderProps();
}

/* ---------- pointer interaction ---------- */
function localPt(e, pageId) {
  const r = S.els.get(pageId).page.getBoundingClientRect();
  return { x: (e.clientX - r.left) / S.zoom, y: (e.clientY - r.top) / S.zoom };
}
function onDbl(e, pageId) {
  const t = e.target.closest('[data-id]');
  if (!t || !t.classList.contains('txt')) return;
  const o = objById(t.dataset.id);
  if (o && S.editing !== o.id) startEditing(o, { x: e.clientX, y: e.clientY });
}

function onDown(e, pageId) {
  if (e.button !== undefined && e.button !== 0) return;
  if ((e.pointerType === 'touch' && !e.isPrimary) || S.gesture) { abortDrags(); return; }
  const t = e.target;
  if (S.editing) {
    const ed = objById(S.editing);
    if (ed && t.closest(`.pe-obj.txt[data-id="${ed.id}"]`)) return;
    finishEditing();
  }
  const pt = localPt(e, pageId);
  const handle = t.closest('.pe-handle');
  if (handle && S.sel) { e.preventDefault(); startResize(e, objById(S.sel), handle.dataset.h, pt); return; }

  if (S.tool === 'select' || S.tool === 'edittext') {
    if (S.tool === 'edittext') {
      const tb = t.closest('.pe-textbox');
      if (tb) { e.preventDefault(); editExisting(pageId, +tb.dataset.item, e); return; }
    }
    const hit = t.closest('[data-id]');
    const o = hit && hit.dataset.id && objById(hit.dataset.id);
    if (o && o.pageId === pageId) {
      e.preventDefault();
      const wasSel = S.sel === o.id;
      S.sel = o.id; renderLayer(pageId); renderProps();
      startMove(e, o, pt, () => { if ((wasSel || S.tool === 'edittext') && o.type === 'text') startEditing(o, { x: e.clientX, y: e.clientY }); });
      return;
    }
    if (S.sel) { const old = objById(S.sel); S.sel = null; if (old) renderLayer(old.pageId); renderProps(); }
    return;
  }
  e.preventDefault();
  const tool = S.tool;
  if (tool === 'text' || tool === 'date') {
    pushHistory();
    const d = { ...D.text };
    const text = tool === 'date' ? new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    const o = { id: uid('o'), pageId, type: 'text', text, ...d, x: pt.x, y: pt.y - d.size * 0.6 };
    S.objects.push(o);
    if (tool === 'date') { S.sel = o.id; setTool('select'); renderLayer(pageId); renderProps(); }
    else { S.editing = o.id; S.sel = o.id; S._editSnap = null; renderLayer(pageId); renderProps(); S._editSnap = S.undo.pop(); updateUndoButtons(); }
    return;
  }
  if (tool === 'check' || tool === 'cross') {
    pushHistory();
    const s = 16; const o = { id: uid('o'), pageId, type: tool, x: pt.x - s / 2, y: pt.y - s / 2, w: s, h: s, ...D.mark };
    S.objects.push(o); S.sel = o.id; renderLayer(pageId); renderProps();
    return;
  }
  if (tool === 'draw') { startDraw(e, pageId, pt); return; }
  if (['rect', 'ellipse', 'highlight', 'whiteout', 'line', 'arrow'].includes(tool)) { startShape(e, pageId, pt, tool); }
}

const DRAGS = new Set();
function abortDrags() { for (const a of Array.from(DRAGS)) a(); }
function dragLoop(e, onMove, onUp, onCancel) {
  const id = e.pointerId;
  const stop = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); DRAGS.delete(abort); };
  const abort = () => { stop(); if (onCancel) onCancel(); };
  const mv = (ev) => { if (ev.pointerId !== id) return; ev.preventDefault(); onMove(ev); };
  const up = (ev) => { if (ev.pointerId !== id) return; stop(); onUp(ev); };
  DRAGS.add(abort);
  window.addEventListener('pointermove', mv, { passive: false });
  window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}

function startMove(e, o, pt0, onClick) {
  const snap = snapshot(); let moved = false; let last = pt0;
  const sx = e.clientX, sy = e.clientY;
  dragLoop(e, (ev) => {
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
    moved = true;
    const pt = localPt(ev, o.pageId);
    moveObj(o, pt.x - last.x, pt.y - last.y); last = pt;
    renderLayer(o.pageId);
  }, () => {
    if (moved) { pushHistory(snap); renderProps(); }
    else if (onClick) onClick();
  }, () => { if (moved) restore(snap); });
}

function startResize(e, o, h, pt0) {
  if (!o) return;
  const snap = snapshot(); const b0 = bbox(o); const o0 = JSON.parse(JSON.stringify(stripObj(o)));
  let moved = false;
  dragLoop(e, (ev) => {
    moved = true;
    const pt = localPt(ev, o.pageId); const dx = pt.x - pt0.x, dy = pt.y - pt0.y;
    if (o.type === 'line' || o.type === 'arrow') {
      if (h === 'p1') { o.x1 = o0.x1 + dx; o.y1 = o0.y1 + dy; } else { o.x2 = o0.x2 + dx; o.y2 = o0.y2 + dy; }
    } else if (o.type === 'text') {
      const f = clamp((b0.w + dx) / b0.w, 0.1, 20);
      o.size = clamp(Math.round(o0.size * f * 10) / 10, 4, 300);
    } else if (o.type === 'path') {
      const fx = Math.max(0.05, (b0.w + dx) / b0.w), fy = Math.max(0.05, (b0.h + dy) / b0.h);
      o.pts = o0.pts.map(([x, y]) => [b0.x + (x - b0.x) * fx, b0.y + (y - b0.y) * fy]);
    } else {
      let x = o0.x, y = o0.y, w = o0.w, hh = o0.h;
      if (h.includes('e')) w = o0.w + dx; if (h.includes('s')) hh = o0.h + dy;
      if (h.includes('w')) { w = o0.w - dx; x = o0.x + dx; } if (h.includes('n')) { hh = o0.h - dy; y = o0.y + dy; }
      const keep = o.type === 'image' || o.type === 'check' || o.type === 'cross';
      if (keep && !ev.shiftKey) {
        const ratio = o0.w / o0.h;
        if (Math.abs(w / o0.w) > Math.abs(hh / o0.h)) hh = w / ratio; else w = hh * ratio;
        if (h.includes('w')) x = o0.x + o0.w - w; if (h.includes('n')) y = o0.y + o0.h - hh;
      }
      if (w < 4) { if (h.includes('w')) x -= 4 - w; w = 4; }
      if (hh < 4) { if (h.includes('n')) y -= 4 - hh; hh = 4; }
      Object.assign(o, { x, y, w, h: hh });
    }
    renderLayer(o.pageId);
  }, () => { if (moved) { pushHistory(snap); renderProps(); } }, () => { if (moved) restore(snap); });
}

function startDraw(e, pageId, pt) {
  const snap = snapshot();
  const o = { id: uid('o'), pageId, type: 'path', pts: [[pt.x, pt.y]], ...D.draw };
  S.objects.push(o); renderLayer(pageId);
  const r = S.els.get(pageId);
  let live = r.layer.querySelector(`g[data-id="${o.id}"] path.live`);
  dragLoop(e, (ev) => {
    const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
    for (const ce of (evs.length ? evs : [ev])) {
      const q = localPt(ce, pageId); const l = o.pts[o.pts.length - 1];
      if (Math.hypot(q.x - l[0], q.y - l[1]) > 0.6 / S.zoom) o.pts.push([q.x, q.y]);
    }
    if (!live || !live.isConnected) live = r.layer.querySelector(`g[data-id="${o.id}"] path.live`);
    if (live) live.setAttribute('d', smoothD(o.pts));
  }, () => {
    if (o.pts.length === 1) o.pts.push([o.pts[0][0] + 0.1, o.pts[0][1] + 0.1]);
    pushHistory(snap); renderLayer(pageId);
  }, () => { S.objects = S.objects.filter((x) => x !== o); renderLayer(pageId); });
}

function startShape(e, pageId, pt, tool) {
  const snap = snapshot();
  let o;
  if (tool === 'line' || tool === 'arrow') o = { id: uid('o'), pageId, type: tool, x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, ...D.line };
  else {
    const d = tool === 'highlight' ? D.highlight : tool === 'whiteout' ? D.whiteout : D.shape;
    o = { id: uid('o'), pageId, type: tool, x: pt.x, y: pt.y, w: 0, h: 0, ...d };
  }
  S.objects.push(o);
  const p = pageById(pageId);
  dragLoop(e, (ev) => {
    const q = localPt(ev, pageId);
    q.x = clamp(q.x, 0, p.w); q.y = clamp(q.y, 0, p.h);
    if (o.type === 'line' || o.type === 'arrow') {
      o.x2 = q.x; o.y2 = q.y;
      if (ev.shiftKey) { const a = Math.round(Math.atan2(q.y - o.y1, q.x - o.x1) / (Math.PI / 4)) * (Math.PI / 4); const L = Math.hypot(q.x - o.x1, q.y - o.y1); o.x2 = o.x1 + L * Math.cos(a); o.y2 = o.y1 + L * Math.sin(a); }
    } else {
      o.x = Math.min(pt.x, q.x); o.y = Math.min(pt.y, q.y); o.w = Math.abs(q.x - pt.x); o.h = Math.abs(q.y - pt.y);
      if (ev.shiftKey && (tool === 'rect' || tool === 'ellipse')) { const s = Math.max(o.w, o.h); o.w = s; o.h = s; if (q.x < pt.x) o.x = pt.x - s; if (q.y < pt.y) o.y = pt.y - s; }
    }
    renderLayer(pageId);
  }, () => {
    const small = (o.type === 'line' || o.type === 'arrow') ? Math.hypot(o.x2 - o.x1, o.y2 - o.y1) < 3 : (o.w < 3 || o.h < 3);
    if (small) {
      if (o.type === 'line' || o.type === 'arrow') { o.x2 = o.x1 + 100; o.y2 = o.y1; }
      else if (tool === 'highlight') { o.w = Math.max(o.w, 120); o.h = Math.max(o.h, 16); o.y -= o.h / 2; }
      else if (tool === 'whiteout') { o.w = Math.max(o.w, 80); o.h = Math.max(o.h, 20); o.y -= o.h / 2; }
      else { o.w = Math.max(o.w, 100); o.h = Math.max(o.h, 60); }
    }
    pushHistory(snap);
    S.sel = o.id;
    if (!['highlight', 'whiteout'].includes(tool)) setTool('select');
    else { renderLayer(pageId); renderProps(); }
  }, () => { S.objects = S.objects.filter((x) => x !== o); renderLayer(pageId); });
}

/* ---------- tools ---------- */
function setTool(tool) {
  if (tool === 'image') { $('#pe-image-file').click(); return; }
  if (tool === 'signature') { openSig(); return; }
  finishEditing();
  S.tool = tool;
  $$('.pe-tools > button').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.tool === tool)); if (b.dataset.tool === tool && window.innerWidth <= 760) b.scrollIntoView({ inline: 'nearest', block: 'nearest' }); });
  if (S.railFade) setTimeout(S.railFade, 60);
  $$('.pe-menu [data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
  const inMenu = ['rect', 'ellipse', 'line', 'arrow', 'check', 'cross', 'date'].includes(tool);
  $('.pe-more-btn').classList.toggle('active', inMenu);
  $('.pe-menu').hidden = true; $('.pe-more-btn').setAttribute('aria-expanded', 'false');
  if (tool !== 'select' && tool !== 'edittext' && S.sel) { S.sel = null; }
  if (tool === 'edittext') S.src.forEach((s, i) => { if (!s.items) loadTextItems(i).then(() => { if (S.tool === 'edittext') renderAllLayers(); }); });
  renderAllLayers(); renderProps();
}

function kindOf(x) {
  const t = typeof x === 'string' ? x : x.type;
  if (t === 'text' || t === 'date' || t === 'edittext') return 'text';
  if (t === 'draw' || t === 'path') return 'draw';
  if (t === 'rect' || t === 'ellipse') return 'shape';
  if (t === 'line' || t === 'arrow') return 'line';
  if (t === 'check' || t === 'cross') return 'mark';
  return t;
}

/* ---------- properties bar ---------- */
function myColors() { try { return JSON.parse(localStorage.getItem('pe-colors') || '[]'); } catch (e) { return MYCOL_MEM; } }
const MYCOL_MEM = [];
function setMyColors(a) { a = a.slice(0, 12); MYCOL_MEM.splice(0, MYCOL_MEM.length, ...a); try { localStorage.setItem('pe-colors', JSON.stringify(a)); } catch (e) { /* storage blocked */ } }
function addMyColor(c) { c = c.toLowerCase(); if (SWATCHES.includes(c) || HL_SWATCHES.includes(c)) return; const a = myColors().filter((x) => x !== c); a.unshift(c); setMyColors(a); }
function normHex(v) {
  v = String(v || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(v)) v = v.split('').map((x) => x + x).join('');
  return /^[0-9a-f]{6}$/i.test(v) ? '#' + v.toLowerCase() : null;
}
function swatchHtml(prop, cur, list = SWATCHES) {
  cur = (cur || '').toLowerCase();
  const sw = (c, mine) => `<button type="button" data-set="${prop}" data-val="${c}" style="background:${c}" class="${mine ? 'mine' : ''}" title="${c.toUpperCase()}" aria-label="Colour ${c}" aria-pressed="${String(cur === c)}">${mine ? '<span class="x" data-rm="' + c + '" title="Remove this colour">×</span>' : ''}</button>`;
  const mine = myColors();
  return `<span class="sw">${list.map((c) => sw(c)).join('')}</span>`
    + (mine.length ? `<span class="sw mycol" title="Your colours">${mine.map((c) => sw(c, true)).join('')}</span>` : '')
    + `<label class="addcol" title="Add your own colour">+<input type="color" data-addcol="${prop}" value="${cur || '#000000'}" aria-label="Pick your own colour"></label>`
    + `<input type="text" class="hex" data-hex="${prop}" value="${cur.toUpperCase()}" maxlength="7" spellcheck="false" aria-label="Colour code" title="Type a colour code, e.g. #F26A1B">`;
}
function renderProps() {
  const bar = $('#pe-props');
  const o = S.sel && objById(S.sel);
  const kind = o ? kindOf(o) : kindOf(S.tool);
  const v = o || D[kind] || {};
  let h = '';
  const hints = {
    select: 'Click an item to select it. Drag to move. Click selected text again (or double-click it) to type.',
    edittext: 'Click any highlighted text on the page to edit it.',
    text: 'Click on the page where you want to type.',
    date: 'Click on the page to place today\'s date.',
    draw: 'Draw on the page with your mouse, pen or finger.',
    highlight: 'Drag over the text you want to highlight.',
    whiteout: 'Drag over anything you want to hide. Pick a colour that matches the page.',
    rect: 'Drag to draw a rectangle. Hold Shift for a square.',
    ellipse: 'Drag to draw a circle or oval. Hold Shift for a perfect circle.',
    line: 'Drag to draw a line. Hold Shift for straight angles.',
    arrow: 'Drag to draw an arrow. Hold Shift for straight angles.',
    check: 'Click to place a tick.', cross: 'Click to place a cross.'
  };
  if (!o && (S.tool === 'select')) { bar.innerHTML = `<span class="hint">${hints.select}</span>`; return; }
  if (kind === 'text') {
    h += `<label>Font <select data-prop="font">${Object.keys(FONTS).map((k) => `<option value="${k}" ${v.font === k ? 'selected' : ''}>${FONTS[k].label}</option>`).join('')}</select></label>`;
    h += `<label>Size <input type="number" data-prop="size" min="4" max="300" step="0.5" value="${v.size}"></label>`;
    h += `<button type="button" class="tog" data-prop="bold" aria-pressed="${!!v.bold}" title="Bold"><b>B</b></button>`;
    h += `<button type="button" class="tog" data-prop="italic" aria-pressed="${!!v.italic}" title="Italic"><i>I</i></button>`;
    h += `<span class="grp">${swatchHtml('color', v.color)}</span>`;
    if (o && o.cover) h += `<span class="grp"><label title="Colour of the box that hides the original text">Background <input type="color" data-prop="coverColor" value="${o.cover.color}"></label></span>`;
  } else if (kind === 'draw' || kind === 'line' || kind === 'mark') {
    h += swatchHtml('color', v.color);
    h += `<label class="grp">Thickness <input type="range" data-prop="width" min="0.5" max="16" step="0.5" value="${v.width}"></label>`;
  } else if (kind === 'shape') {
    h += `<span>Line</span>${swatchHtml('color', v.color)}`;
    h += `<label class="grp">Thickness <input type="range" data-prop="width" min="0" max="16" step="0.5" value="${v.width}"></label>`;
    h += `<span class="grp"><button type="button" class="tog" data-prop="fillOn" aria-pressed="${!!v.fill}">Fill</button><input type="color" data-prop="fill" value="${v.fill || '#ffffff'}" title="Fill colour"></span>`;
  } else if (kind === 'highlight') {
    h += swatchHtml('color', v.color, HL_SWATCHES);
  } else if (kind === 'whiteout') {
    h += `<span>Colour</span>${swatchHtml('color', v.color, ['#ffffff', '#f5f5f5', '#fffbea', '#111111'])}`;
  }
  if (['text', 'draw', 'shape', 'line', 'mark', 'highlight', 'image', 'signature'].includes(kind)) {
    h += `<label class="grp">Opacity <input type="range" data-prop="opacity" min="0.1" max="1" step="0.05" value="${v.opacity ?? 1}"></label>`;
  }
  if (o) {
    h += `<span class="grp">`;
    if (o.type === 'text' && S.editing !== o.id) h += `<button type="button" class="act" data-act="edit">Edit text</button>`;
    h += `<button type="button" class="act" data-act="dup">Duplicate</button><button type="button" class="act" data-act="front" title="Bring to front">Front</button><button type="button" class="act" data-act="back" title="Send to back">Back</button><button type="button" class="act danger" data-act="delete">Delete</button></span>`;
  } else if (hints[S.tool]) h += `<span class="hint">${hints[S.tool]}</span>`;
  bar.innerHTML = h;
}

let propSnap = null;
function applyProp(prop, val) {
  const o = S.sel && objById(S.sel);
  const kind = o ? kindOf(o) : kindOf(S.tool);
  const target = o || D[kind];
  if (!target) return;
  if (prop === 'coverColor') { if (o && o.cover) o.cover.color = val; }
  else if (prop === 'fillOn') target.fill = val ? (target._lastFill || '#ffffff') : null;
  else if (prop === 'fill') { target.fill = val; target._lastFill = val; }
  else target[prop] = val;
  if (o && D[kind] && prop !== 'coverColor' && prop in D[kind]) D[kind][prop] = target[prop];
  if (o) renderLayer(o.pageId);
}
function initProps() {
  const bar = $('#pe-props');
  bar.addEventListener('pointerdown', (e) => { if (S.editing && e.target.closest('button')) e.preventDefault(); }, true);
  bar.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.addcol) { if (S.sel && !propSnap) propSnap = snapshot(); applyProp(t.dataset.addcol, t.value); return; }
    if (t.dataset.hex) { t.classList.toggle('bad', !normHex(t.value) && t.value.trim().length > 0); return; }
    const prop = t.dataset.prop; if (!prop) return;
    if (S.sel && !propSnap) propSnap = snapshot();
    let val = t.value; if (t.type === 'number' || t.type === 'range') val = parseFloat(val); if (Number.isNaN(val)) return;
    applyProp(prop, val);
  });
  bar.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.addcol || t.dataset.hex) {
      const prop = t.dataset.addcol || t.dataset.hex; const c = normHex(t.value);
      if (!c) { t.classList.add('bad'); return; }
      if (S.sel && !propSnap) propSnap = snapshot();
      applyProp(prop, c); addMyColor(c);
      if (propSnap) { pushHistory(propSnap); propSnap = null; }
      renderProps(); return;
    }
    const prop = t.dataset.prop; if (!prop) return;
    if (t.tagName === 'SELECT') { if (S.sel && !propSnap) propSnap = snapshot(); applyProp(prop, t.value); }
    if (propSnap) { pushHistory(propSnap); propSnap = null; }
  });
  bar.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset && e.target.dataset.hex) { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); } e.stopPropagation(); });
  bar.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { e.stopPropagation(); setMyColors(myColors().filter((x) => x !== rm.dataset.rm)); renderProps(); return; }
    const b = e.target.closest('button'); if (!b) return;
    const o = S.sel && objById(S.sel);
    if (b.dataset.prop) {
      const on = b.getAttribute('aria-pressed') !== 'true';
      if (o) pushHistory();
      applyProp(b.dataset.prop, on); renderProps(); if (S.editing) refocusEditing(); return;
    }
    if (b.dataset.set) {
      if (o) pushHistory();
      applyProp(b.dataset.set, b.dataset.val); renderProps(); if (S.editing) refocusEditing(); return;
    }
    if (b.dataset.act && o) objAction(o, b.dataset.act);
  });
}
function refocusEditing() {
  const o = S.editing && objById(S.editing); if (!o) return;
  const el = S.els.get(o.pageId).layer.querySelector(`.pe-obj.txt[data-id="${o.id}"]`);
  if (el && document.activeElement !== el) { S.editing = null; startEditing(o); }
}
function objAction(o, act) {
  finishEditing();
  if (act === 'edit') { startEditing(o); return; }
  pushHistory();
  const i = S.objects.indexOf(o);
  if (act === 'delete') { S.objects.splice(i, 1); S.sel = null; }
  else if (act === 'dup') { const c = JSON.parse(JSON.stringify(stripObj(o))); c.id = uid('o'); delete c.srcKey; delete c.cover; moveObj(c, 10, 10); S.objects.push(c); S.sel = c.id; }
  else if (act === 'front') { S.objects.splice(i, 1); S.objects.push(o); }
  else if (act === 'back') { S.objects.splice(i, 1); S.objects.unshift(o); }
  renderLayer(o.pageId); renderProps();
}

/* ---------- images & signatures ---------- */
function loadImg(url) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; }); }
function fileToDataUrl(f) { return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(f); }); }
async function storeImage(url) {
  let im = await loadImg(url);
  let mime = /^data:image\/jpe?g/i.test(url) ? 'jpg' : /^data:image\/png/i.test(url) ? 'png' : null;
  if (!mime || im.naturalWidth * im.naturalHeight > 12e6) {
    const sc = Math.min(1, Math.sqrt(12e6 / (im.naturalWidth * im.naturalHeight)));
    const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * sc); c.height = Math.round(im.naturalHeight * sc);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    url = c.toDataURL('image/png'); mime = 'png'; im = await loadImg(url);
  }
  const id = uid('img');
  S.images.set(id, { url, mime, w: im.naturalWidth, h: im.naturalHeight });
  return S.images.get(id) && { id, w: im.naturalWidth, h: im.naturalHeight };
}
function visiblePage() {
  const sc = $('#pe-scroll').getBoundingClientRect(); let best = null, bestA = -1;
  for (const p of S.pages) {
    const r = S.els.get(p.id).page.getBoundingClientRect();
    const a = Math.max(0, Math.min(r.bottom, sc.bottom) - Math.max(r.top, sc.top)) * Math.max(0, Math.min(r.right, sc.right) - Math.max(r.left, sc.left));
    if (a > bestA) { bestA = a; best = { p, r, sc }; }
  }
  return best;
}
function placeImage(info, kind, at) {
  const vis = at ? { p: pageById(at.pageId) } : visiblePage(); if (!vis) return;
  const p = vis.p;
  const maxW = kind === 'signature' ? p.w * 0.3 : p.w * 0.5;
  let w = Math.min(maxW, info.w * 0.5), h = w * info.h / info.w;
  if (h > p.h * 0.5) { h = p.h * 0.5; w = h * info.w / info.h; }
  let cx, cy;
  if (at) { cx = at.x; cy = at.y; } else {
    const r = vis.r, sc = vis.sc;
    cx = ((Math.max(r.left, sc.left) + Math.min(r.right, sc.right)) / 2 - r.left) / S.zoom;
    cy = ((Math.max(r.top, sc.top) + Math.min(r.bottom, sc.bottom)) / 2 - r.top) / S.zoom;
  }
  pushHistory();
  const o = { id: uid('o'), pageId: p.id, type: 'image', kind, img: info.id, x: clamp(cx - w / 2, 0, p.w - w), y: clamp(cy - h / 2, 0, p.h - h), w, h, opacity: 1 };
  S.objects.push(o); S.sel = o.id;
  setTool('select');
}

function trimCanvas(c, pad = 6) {
  const ctx = c.getContext('2d'); const { width: W, height: H } = c;
  const d = ctx.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
  const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
  o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
  return o;
}

const SIG = { tab: 'draw', color: '#111111', font: 'Dancing Script', ink: false, upload: null, strokes: [] };
const SIG_COLORS = ['#111111', '#1f3fb0', '#0b6b2e', '#b0201a'];
const SIG_FONTS = ['Dancing Script', 'Great Vibes', 'Caveat', 'Sacramento'];
function savedSigs() { try { return JSON.parse(localStorage.getItem('pe-signatures') || '[]'); } catch (e) { return []; } }
function setSavedSigs(a) { try { localStorage.setItem('pe-signatures', JSON.stringify(a.slice(0, 6))); } catch (e) { /* storage full or blocked */ } }
function openSig() {
  finishEditing();
  const m = $('#pe-sig'); m.hidden = false;
  renderSaved(); sigTab('draw'); clearSigCanvas();
  $('#pe-sig-colors').innerHTML = SIG_COLORS.map((c) => `<button type="button" data-c="${c}" style="background:${c}" aria-label="Ink colour" aria-pressed="${c === SIG.color}"></button>`).join('')
    + `<label class="addcol" title="Pick your own ink colour" ${SIG_COLORS.includes(SIG.color) ? '' : `style="background:${SIG.color};border-style:solid"`}>+<input type="color" id="pe-sig-own" value="${SIG.color}" aria-label="Pick your own ink colour"></label>`;
  renderTypeFonts();
  setTimeout(() => $('#pe-sig .pe-tabs button').focus(), 30);
}
function closeSig() { $('#pe-sig').hidden = true; }
function renderSaved() {
  const list = savedSigs(); const box = $('#pe-saved'); box.hidden = !list.length;
  const host = $('#pe-saved-list'); host.innerHTML = '';
  list.forEach((url, i) => {
    const b = document.createElement('div'); b.className = 'pe-saved-item'; b.tabIndex = 0; b.setAttribute('role', 'button'); b.setAttribute('aria-label', 'Use saved signature ' + (i + 1));
    b.innerHTML = `<img src="${url}" alt=""><button type="button" class="del" aria-label="Forget this signature">×</button>`;
    b.addEventListener('click', async (e) => {
      if (e.target.classList.contains('del')) { const a = savedSigs(); a.splice(i, 1); setSavedSigs(a); renderSaved(); return; }
      closeSig(); placeImage(await storeImage(url), 'signature');
    });
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter') b.click(); });
    host.appendChild(b);
  });
}
function sigTab(t) {
  SIG.tab = t;
  $$('#pe-sig .pe-tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
  $$('#pe-sig .pe-tab').forEach((p) => { p.hidden = p.dataset.panel !== t; });
}
function clearSigCanvas() {
  const c = $('#pe-sig-canvas'); c.width = 1200; c.height = 440;
  const ctx = c.getContext('2d'); ctx.setTransform(2, 0, 0, 2, 0, 0); ctx.clearRect(0, 0, 600, 220);
  SIG.ink = false; SIG.strokes = [];
}
function renderTypeFonts() {
  const name = $('#pe-sig-name').value.trim() || 'Your name';
  $('#pe-type-fonts').innerHTML = SIG_FONTS.map((f) => `<button type="button" data-f="${f}" style="font-family:'${f}',cursive;color:${SIG.color}" aria-pressed="${f === SIG.font}"></button>`).join('');
  $$('#pe-type-fonts button').forEach((b) => { b.textContent = name; });
}
function initSig() {
  const m = $('#pe-sig');
  m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) closeSig(); });
  m.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSig(); e.stopPropagation(); });
  $$('#pe-sig .pe-tabs button').forEach((b) => b.addEventListener('click', () => sigTab(b.dataset.tab)));
  $('#pe-sig-colors').addEventListener('click', (e) => {
    const b = e.target.closest('[data-c]'); if (!b) return; SIG.color = b.dataset.c;
    $$('#pe-sig-colors button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    redrawSig(); renderTypeFonts();
  });
  $('#pe-sig-colors').addEventListener('input', (e) => {
    if (e.target.id !== 'pe-sig-own') return; SIG.color = e.target.value;
    $$('#pe-sig-colors button').forEach((x) => x.setAttribute('aria-pressed', 'false'));
    const l = e.target.parentElement; l.style.background = SIG.color; l.style.borderStyle = 'solid';
    redrawSig(); renderTypeFonts();
  });
  $('#pe-sig-clear').addEventListener('click', clearSigCanvas);
  $('#pe-sig-width').addEventListener('input', redrawSig);
  const c = $('#pe-sig-canvas');
  c.addEventListener('pointerdown', (e) => {
    e.preventDefault(); c.setPointerCapture(e.pointerId);
    const pos = (ev) => { const r = c.getBoundingClientRect(); return [(ev.clientX - r.left) * 600 / r.width, (ev.clientY - r.top) * 220 / r.height]; };
    const stroke = [pos(e)]; SIG.strokes.push(stroke); SIG.ink = true; redrawSig();
    const mv = (ev) => { const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev]; for (const ce of (evs.length ? evs : [ev])) stroke.push(pos(ce)); redrawSig(); };
    const up = () => { c.removeEventListener('pointermove', mv); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', up); };
    c.addEventListener('pointermove', mv); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
  });
  $('#pe-sig-name').addEventListener('input', renderTypeFonts);
  $('#pe-type-fonts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]'); if (!b) return; SIG.font = b.dataset.f;
    $$('#pe-type-fonts button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });
  $('#pe-sig-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    SIG.upload = await loadImg(await fileToDataUrl(f)); showUploadPreview();
  });
  $('#pe-sig-clean').addEventListener('change', showUploadPreview);
  $('#pe-sig-use').addEventListener('click', useSig);
}
function redrawSig() {
  const c = $('#pe-sig-canvas'); const ctx = c.getContext('2d');
  ctx.setTransform(2, 0, 0, 2, 0, 0); ctx.clearRect(0, 0, 600, 220);
  ctx.strokeStyle = SIG.color; ctx.fillStyle = SIG.color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.lineWidth = +$('#pe-sig-width').value;
  for (const s of SIG.strokes) {
    ctx.beginPath();
    if (s.length < 3) { ctx.arc(s[0][0], s[0][1], ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill(); continue; }
    ctx.moveTo(s[0][0], s[0][1]);
    for (let i = 1; i < s.length - 1; i++) { const mx = (s[i][0] + s[i + 1][0]) / 2, my = (s[i][1] + s[i + 1][1]) / 2; ctx.quadraticCurveTo(s[i][0], s[i][1], mx, my); }
    ctx.lineTo(s[s.length - 1][0], s[s.length - 1][1]); ctx.stroke();
  }
}
function cleanCanvas(im, clean) {
  const sc = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * sc); c.height = Math.round(im.naturalHeight * sc);
  const ctx = c.getContext('2d'); ctx.drawImage(im, 0, 0, c.width, c.height);
  if (clean) {
    const id = ctx.getImageData(0, 0, c.width, c.height); const d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (l > 200) d[i + 3] = 0; else if (l > 120) d[i + 3] = Math.round(d[i + 3] * (200 - l) / 80);
    }
    ctx.putImageData(id, 0, 0);
  }
  return c;
}
function showUploadPreview() {
  const box = $('#pe-sig-preview'); box.innerHTML = '';
  if (!SIG.upload) return;
  const c = cleanCanvas(SIG.upload, $('#pe-sig-clean').checked);
  const im = new Image(); im.src = c.toDataURL('image/png'); im.alt = 'Signature preview'; box.appendChild(im);
}
async function useSig() {
  let out = null;
  if (SIG.tab === 'draw') {
    if (!SIG.ink) { toast('Draw your signature in the white box first.'); return; }
    out = trimCanvas($('#pe-sig-canvas'));
  } else if (SIG.tab === 'type') {
    const name = $('#pe-sig-name').value.trim(); if (!name) { toast('Type your name first.'); $('#pe-sig-name').focus(); return; }
    try { await document.fonts.load(`120px "${SIG.font}"`, name); } catch (e) { /* */ }
    const c = document.createElement('canvas'); const ctx = c.getContext('2d');
    ctx.font = `120px "${SIG.font}", cursive`; const w = Math.ceil(ctx.measureText(name).width) + 80;
    c.width = Math.min(4000, w); c.height = 260;
    ctx.font = `120px "${SIG.font}", cursive`; ctx.fillStyle = SIG.color; ctx.textBaseline = 'middle'; ctx.fillText(name, 40, 135);
    out = trimCanvas(c);
  } else {
    if (!SIG.upload) { toast('Choose an image first.'); return; }
    out = trimCanvas(cleanCanvas(SIG.upload, $('#pe-sig-clean').checked));
  }
  if (!out) { toast('That signature looks empty. Please try again.'); return; }
  const url = out.toDataURL('image/png');
  if ($('#pe-sig-remember').checked) { const a = savedSigs().filter((x) => x !== url); a.unshift(url); setSavedSigs(a); }
  closeSig();
  placeImage(await storeImage(url), 'signature');
}

/* ---------- export ---------- */
async function buildPdf() {
  finishEditing();
  const { PDFDocument, StandardFonts, degrees, BlendMode, LineCapStyle } = PL;
  const doc = await PDFDocument.load(S.bytes, { ignoreEncryption: true, updateMetadata: false });
  const touchedForms = Object.keys(S.formValues).length > 0;
  if (touchedForms) {
    const form = doc.getForm();
    for (const f of S.forms) {
      if (!(f.name in S.formValues)) continue;
      const v = S.formValues[f.name];
      try {
        const fld = form.getField(f.name);
        if (f.type === 'text') fld.setText(String(v));
        else if (f.type === 'check') { if (v) fld.check(); else fld.uncheck(); }
        else if (f.type === 'select') { if (v) fld.select(v); else if (fld.clear) fld.clear(); }
      } catch (e) { console.warn('field', f.name, e); }
    }
  }
  const orig = doc.getPages();
  const same = S.pages.length === orig.length && S.pages.every((p, i) => p.src === i);
  if (!same) {
    for (let i = orig.length - 1; i >= 0; i--) doc.removePage(i);
    for (const p of S.pages) { if (p.src == null) doc.addPage([p.w, p.h]); else doc.addPage(orig[p.src]); }
  }
  const out = doc.getPages();
  const fonts = new Map();
  const getFont = async (k) => { if (!fonts.has(k)) fonts.set(k, await doc.embedFont(StandardFonts[k])); return fonts.get(k); };
  const imgs = new Map();
  const getImg = async (id) => {
    if (imgs.has(id)) return imgs.get(id);
    const rec = S.images.get(id); if (!rec) return null;
    const bytes = await (await fetch(rec.url)).arrayBuffer();
    const e = rec.mime === 'jpg' ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
    imgs.set(id, e); return e;
  };
  for (let i = 0; i < S.pages.length; i++) {
    const p = S.pages[i]; const page = out[i];
    const objs = S.objects.filter((o) => o.pageId === p.id);
    if (!objs.length) continue;
    let toPdf;
    if (p.src == null) toPdf = (x, y) => [x, p.h - y];
    else { const vp = S.src[p.src].vp; toPdf = (x, y) => vp.convertToPdfPoint(x, y); }
    const o0 = toPdf(0, 0), o1 = toPdf(1, 0);
    const ang = Math.atan2(o1[1] - o0[1], o1[0] - o0[0]) * 180 / Math.PI;
    const rot = degrees(Math.round(ang * 1000) / 1000);
    page.pushOperators(PL.setLineJoin(PL.LineJoinStyle.Round));
    const svgPts = (pts) => pts.map((q) => { const [X, Y] = toPdf(q[0], q[1]); return [X, -Y]; });
    const poly = (pts, close) => ptsToD(svgPts(pts), close);
    const box = (b) => [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
    for (const o of objs) {
      const op = o.opacity ?? 1;
      if (o.type === 'text') {
        if (o.cover) page.drawSvgPath(poly(box(o.cover), true), { x: 0, y: 0, color: plColor(o.cover.color) });
        if (!o.text) continue;
        const key = FONTS[o.font].std[o.bold && o.italic ? 'bi' : o.bold ? 'b' : o.italic ? 'i' : 'n'];
        const font = await getFont(key);
        const lines = o.text.split('\n');
        let ok = true;
        try { for (const l of lines) font.encodeText(l); } catch (e) { ok = false; }
        const bo = baselineRatio(o.font, o.bold, o.italic) * o.size; const lh = o.size * LINE_H;
        if (ok) {
          lines.forEach((l, li) => {
            if (!l) return;
            const [x, y] = toPdf(o.x, o.y + bo + li * lh);
            page.drawText(l, { x, y, size: o.size, font, color: plColor(o.color), opacity: op, rotate: rot });
          });
        } else {
          const png = rasterText(o);
          const e = await doc.embedPng(png.bytes);
          const [x, y] = toPdf(o.x, o.y + png.h);
          page.drawImage(e, { x, y, width: png.w, height: png.h, rotate: rot, opacity: op });
        }
      } else if (o.type === 'image') {
        const e = await getImg(o.img); if (!e) continue;
        const [x, y] = toPdf(o.x, o.y + o.h);
        page.drawImage(e, { x, y, width: o.w, height: o.h, rotate: rot, opacity: op });
      } else if (o.type === 'whiteout') {
        page.drawSvgPath(poly(box(o), true), { x: 0, y: 0, color: plColor(o.color) });
      } else if (o.type === 'highlight') {
        page.drawSvgPath(poly(box(o), true), { x: 0, y: 0, color: plColor(o.color), opacity: op, blendMode: BlendMode.Multiply });
      } else {
        const st = { x: 0, y: 0, borderColor: plColor(o.color), borderWidth: o.width, borderOpacity: op, borderLineCap: LineCapStyle.Round };
        if (o.type === 'rect' || o.type === 'ellipse') {
          const pts = o.type === 'rect' ? box(o) : ellipsePts(o);
          const opt = { ...st }; if (o.fill) { opt.color = plColor(o.fill); opt.opacity = op; }
          if (!o.width) { delete opt.borderColor; delete opt.borderWidth; }
          if (opt.borderColor || opt.color) page.drawSvgPath(poly(pts, true), opt);
        } else if (o.type === 'line' || o.type === 'arrow') {
          page.drawSvgPath(poly([[o.x1, o.y1], [o.x2, o.y2]]), st);
          if (o.type === 'arrow') page.drawSvgPath(poly(arrowHead(o)), st);
        } else if (o.type === 'path') {
          const d = smoothD(svgPts(o.pts));
          page.drawSvgPath(d, st);
        } else if (o.type === 'check' || o.type === 'cross') {
          for (const pts of markPts(o)) page.drawSvgPath(poly(pts), st);
        }
      }
    }
  }
  let bytes;
  try { bytes = await doc.save({ updateFieldAppearances: touchedForms }); } catch (e) { console.warn(e); bytes = await doc.save({ updateFieldAppearances: false }); }
  return bytes;
}
function rasterText(o) {
  const k = 4; const lines = o.text.split('\n');
  const c = document.createElement('canvas'); const ctx = c.getContext('2d');
  ctx.font = cssFont(o, k);
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 2 * k;
  const h = o.size * LINE_H * lines.length * k;
  c.width = Math.ceil(w); c.height = Math.ceil(h);
  ctx.font = cssFont(o, k); ctx.fillStyle = o.color; ctx.textBaseline = 'alphabetic';
  const bo = baselineRatio(o.font, o.bold, o.italic) * o.size * k;
  lines.forEach((l, i) => ctx.fillText(l, 0, bo + i * o.size * LINE_H * k));
  const url = c.toDataURL('image/png');
  const bin = atob(url.split(',')[1]); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, w: c.width / k, h: c.height / k };
}
async function download() {
  const btn = $('#pe-download'); const old = btn.innerHTML;
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const bytes = await buildPdf();
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = S.name.replace(/\.pdf$/i, '') + '-edited.pdf';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    S.dirty = false;
    toast('Your PDF has been downloaded.');
  } catch (e) {
    console.error(e); toast('Sorry, something went wrong while saving this PDF.', 4000);
  } finally { btn.disabled = false; btn.innerHTML = old; }
}
window.__peBuildPdf = buildPdf;
window.__peState = S;

/* ---------- touch: pinch to zoom, two-finger scroll ---------- */
function initGestures() {
  const sc = $('#pe-scroll'); const pages = $('#pe-pages'); let g = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const mid = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
  sc.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2 || !S.pdf) return;
    e.preventDefault(); S.gesture = true; abortDrags();
    const m = mid(e.touches); const r = sc.getBoundingClientRect(); const pr = pages.getBoundingClientRect();
    g = { d0: dist(e.touches), m0: m, last: m, z0: S.zoom, f: 1, ox: sc.scrollLeft + m.x - r.left, oy: sc.scrollTop + m.y - r.top };
    pages.classList.add('pinching'); pages.style.transformOrigin = `${m.x - pr.left}px ${m.y - pr.top}px`;
  }, { passive: false });
  sc.addEventListener('touchmove', (e) => {
    if (!g || e.touches.length < 2) return;
    e.preventDefault();
    const m = mid(e.touches); g.f = clamp(dist(e.touches) / g.d0, 0.25 / g.z0, 4 / g.z0); g.last = m;
    pages.style.transform = `translate(${m.x - g.m0.x}px, ${m.y - g.m0.y}px) scale(${g.f})`;
  }, { passive: false });
  const end = (e) => {
    if (!g || e.touches.length >= 2) return;
    const r = sc.getBoundingClientRect(); const { f, z0, ox, oy, last } = g; g = null;
    pages.style.transform = ''; pages.classList.remove('pinching');
    const nz = clamp(z0 * f, 0.25, 4); const k = nz / z0;
    if (Math.abs(k - 1) > 0.02) { S.zoom = nz; finishEditing(); buildPages(); }
    sc.scrollLeft = ox * (Math.abs(k - 1) > 0.02 ? k : 1) - (last.x - r.left);
    sc.scrollTop = oy * (Math.abs(k - 1) > 0.02 ? k : 1) - (last.y - r.top);
    setTimeout(() => { S.gesture = false; }, 80);
  };
  sc.addEventListener('touchend', end); sc.addEventListener('touchcancel', end);
}

/* ---------- wiring ---------- */
function init() {
  const file = $('#pe-file');
  file.addEventListener('change', () => { const f = file.files[0]; file.value = ''; openFile(f); });
  const drop = $('#pe-drop');
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); } });
  drop.tabIndex = 0;
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { dragDepth++; document.body.classList.add('pe-dragging'); } });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('pe-dragging'); });
  window.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    const f = e.dataTransfer && e.dataTransfer.files[0];
    dragDepth = 0; document.body.classList.remove('pe-dragging');
    if (!f) return;
    e.preventDefault();
    if (/^image\//.test(f.type) && S.pdf) {
      const pg = e.target.closest && e.target.closest('.pe-page');
      let at = null;
      if (pg) { const id = pg.dataset.id; const r = pg.getBoundingClientRect(); at = { pageId: id, x: (e.clientX - r.left) / S.zoom, y: (e.clientY - r.top) / S.zoom }; }
      placeImage(await storeImage(await fileToDataUrl(f)), 'image', at); return;
    }
    openFile(f);
  });
  $$('.pe-tools [data-tool], .pe-menu [data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  const more = $('.pe-more-btn'); const menu = $('.pe-menu');
  document.body.appendChild(menu);
  more.addEventListener('click', (e) => {
    e.stopPropagation(); menu.hidden = !menu.hidden; more.setAttribute('aria-expanded', String(!menu.hidden));
    if (!menu.hidden) {
      const r = more.getBoundingClientRect(); const narrow = window.innerWidth <= 760;
      const mh = menu.offsetHeight, mw = menu.offsetWidth;
      let left = narrow ? r.left : r.right + 8, top = narrow ? r.top - mh - 6 : r.top;
      left = Math.max(8, Math.min(left, window.innerWidth - mw - 8)); top = Math.max(8, Math.min(top, window.innerHeight - mh - 8));
      menu.style.left = left + 'px'; menu.style.top = top + 'px';
    }
  });
  $('#pe-scroll').addEventListener('scroll', () => { if (!menu.hidden) { menu.hidden = true; more.setAttribute('aria-expanded', 'false'); } }, { passive: true });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.pe-more') && !e.target.closest('.pe-menu')) { menu.hidden = true; more.setAttribute('aria-expanded', 'false'); } });
  $('#pe-undo').addEventListener('click', undo);
  $('#pe-redo').addEventListener('click', redo);
  $('#pe-zoom-in').addEventListener('click', () => setZoom(ZOOMS.find((z) => z > S.zoom + 0.001) || 4));
  $('#pe-zoom-out').addEventListener('click', () => setZoom([...ZOOMS].reverse().find((z) => z < S.zoom - 0.001) || 0.25));
  $('#pe-zoom-label').addEventListener('click', () => setZoom(fitZoom(), false));
  $('#pe-open').addEventListener('click', () => file.click());
  let closeArmed = 0;
  $('#pe-close').addEventListener('click', () => {
    finishEditing();
    if (S.dirty && Date.now() - closeArmed > 4000) { closeArmed = Date.now(); toast('You have unsaved changes. Tap × again to close without saving, or tap Save first.', 4000); return; }
    closeArmed = 0; S.dirty = false;
    $('#pe-editor').hidden = true; $('#pe-start').hidden = false; $('#pe-side').hidden = true;
    document.body.classList.remove('pe-active');
  });
  initGestures();
  const rail = $('.pe-rail');
  const railFade = () => { rail.classList.toggle('more-right', rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 4); rail.classList.toggle('more-left', rail.scrollLeft > 4); };
  rail.addEventListener('scroll', railFade, { passive: true }); window.addEventListener('resize', railFade); setTimeout(railFade, 50);
  S.railFade = railFade;
  $('#pe-download').addEventListener('click', download);
  $('#pe-forms').addEventListener('click', () => { const s = $('#pe-side'); s.hidden = !s.hidden; });
  $('#pe-side-close').addEventListener('click', () => { $('#pe-side').hidden = true; });
  $('#pe-image-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { placeImage(await storeImage(await fileToDataUrl(f)), 'image'); } catch (err) { toast('Sorry, that image couldn\'t be opened.'); }
  });
  initProps(); initSig();
  document.addEventListener('keydown', (e) => {
    if (!S.pdf || $('#pe-editor').hidden || !$('#pe-sig').hidden) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (/INPUT|TEXTAREA|SELECT/.test(tag) || (document.activeElement && document.activeElement.isContentEditable)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    const o = S.sel && objById(S.sel);
    if (mod && e.key.toLowerCase() === 'd' && o) { e.preventDefault(); objAction(o, 'dup'); return; }
    if (o && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); objAction(o, 'delete'); return; }
    if (o && e.key === 'Enter' && o.type === 'text') { e.preventDefault(); startEditing(o); return; }
    if (o && e.key.startsWith('Arrow')) {
      e.preventDefault(); const s = e.shiftKey ? 10 : 1;
      pushHistory(); moveObj(o, e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0, e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0);
      renderLayer(o.pageId); return;
    }
    if (e.key === 'Escape') { if (S.sel) { S.sel = null; renderAllLayers(); renderProps(); } else setTool('select'); return; }
    if (mod || e.altKey) return;
    const map = { v: 'select', e: 'edittext', t: 'text', s: 'signature', i: 'image', d: 'draw', h: 'highlight', w: 'whiteout' };
    const tool = map[e.key.toLowerCase()];
    if (tool) { e.preventDefault(); setTool(tool); }
  });
  window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (S.pdf) for (const id of S.visible) renderCanvas(id); }, 200); });
}
init();
