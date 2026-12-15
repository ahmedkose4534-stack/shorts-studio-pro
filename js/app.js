import {
  APP_VERSION, CAMERA_MOVES, CAL_STATUSES, CHATGPT_INSTRUCTIONS, newProject, newScene, parseScenario, sampleProject,
  totalDuration, sceneStarts, moveItem, buildFlowPrompt, buildCaptionCues, buildSRT, formatSrtTime, generateCalendar,
  toISODate, addDays, validateYouTube, buildYouTubeText, normalizeHashtags, creditSummary, creditHistory, makeBackup,
  readBackup, formatTime, escapeHTML as h, slugify, uid, DEFAULT_IDEAS, EXPORT_PRESETS, imageQualityInfo, measuredMbps,
  effectiveIntensity,
} from './core.js';
import * as store from './store.js';
import { SHARPEN_LEVELS } from './imageproc.js';
import { Player, detectCapabilities, exportVideo, newAudioContext, releaseCanvas } from './render.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const view = $('#view');

let state = store.loadState();
let player = null;
let recorder = null;
let thumbURLs = new Map();

// ---------- yardımcılar ----------
function project() {
  return state.projects.find((p) => p.id === state.activeProjectId) || state.projects[0];
}
let saveTimer = null;
function save(immediate = false) {
  const p = project();
  if (p) p.updatedAt = new Date().toISOString();
  clearTimeout(saveTimer);
  const run = () => {
    const ok = store.saveState(state);
    $('#saveState').textContent = ok ? 'Cihazda kayıtlı ✓' : 'Kaydedilemedi! Depolama dolu olabilir.';
  };
  if (immediate) run(); else { $('#saveState').textContent = 'Kaydediliyor…'; saveTimer = setTimeout(run, 350); }
}
function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove('show'), ms);
}
async function copyText(text, label = 'Kopyalandı') {
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    ta.remove();
    if (!ok) { toast('Kopyalanamadı. Metni basılı tutup kopyalayın.'); return false; }
  }
  toast(`📋 ${label}`);
  return true;
}
function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
async function shareFile(blob, filename, title) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return true; } catch (e) { if (e.name !== 'AbortError') toast('Paylaşılamadı: ' + e.message); return false; }
  }
  download(blob, filename);
  return true;
}
function openModal(html) {
  $('#modalBody').innerHTML = html;
  const d = $('#modal');
  if (!d.open) d.showModal();
}
function closeModal() {
  const d = $('#modal');
  if (d.open) d.close();
}
function confirmBox(msg) { return window.confirm(msg); }
function fmtBytes(n) {
  if (n == null) return '—';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}
function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]] ??= {};
  o[keys.at(-1)] = value;
}
function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
}
const today = () => toISODate(new Date());

// ---------- üst bar ----------
function renderProjectSelect() {
  const sel = $('#projectSelect');
  sel.innerHTML = state.projects.map((p) => `<option value="${p.id}" ${p.id === state.activeProjectId ? 'selected' : ''}>${h(p.title)}</option>`).join('');
}
$('#projectSelect').addEventListener('change', (e) => {
  state.activeProjectId = e.target.value;
  save(true);
  render();
});

// ---------- sekmeler ----------
const TABS = { takvim: viewCalendar, proje: viewProject, kurgu: viewEdit, youtube: viewYouTube, kredi: viewCredits, ayarlar: viewSettings };
function setTab(tab) {
  if (!TABS[tab]) tab = 'proje';
  state.settings.tab = tab;
  save();
  render();
  window.scrollTo(0, 0);
}
$$('.tabbar button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

function render() {
  if (player) { player.destroy(); player = null; }
  const tab = state.settings.tab || 'proje';
  $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  renderProjectSelect();
  view.innerHTML = TABS[tab]();
  afterRender(tab);
}

async function afterRender(tab) {
  if (tab === 'proje' || tab === 'kurgu') await loadThumbs();
  if (tab === 'kurgu') await initPlayer();
  if (tab === 'ayarlar') fillStorageInfo();
}

async function loadThumbs() {
  for (const el of $$('[data-thumb]')) {
    const id = el.dataset.thumb;
    const type = el.dataset.type;
    const sid = el.dataset.sid;
    const url = await store.mediaURL(id);
    if (!url) { el.outerHTML = '<div class="thumb empty">Medya bulunamadı</div>'; continue; }
    const holder = document.createElement('div');
    holder.innerHTML = type === 'video'
      ? `<video class="thumb" src="${url}#t=0.1" muted playsinline preload="metadata"></video>`
      : `<img class="thumb" src="${url}" alt="" decoding="async">`;
    const media = holder.firstElementChild;
    el.replaceWith(media);
    const s = project().scenes.find((x) => x.id === sid);
    if (!s) continue;
    // Eski projelerde çözünürlük/boyut bilgisi yoksa bir kez hesaplanıp kaydedilir (medya değiştirilmez).
    if (!s.mediaWidth || !s.mediaSize) {
      const onDims = async () => {
        const w = type === 'video' ? media.videoWidth : media.naturalWidth;
        const hgt = type === 'video' ? media.videoHeight : media.naturalHeight;
        if (!w) return;
        const meta = (await store.listMediaMeta()).find((m) => m.id === id);
        Object.assign(s, { mediaWidth: w, mediaHeight: hgt, mediaSize: meta?.size || s.mediaSize || 0, mediaMime: meta?.type || s.mediaMime || '' });
        save();
        fillMediaInfo(s);
      };
      if (type === 'video') media.addEventListener('loadedmetadata', onDims, { once: true });
      else if (media.complete && media.naturalWidth) onDims(); else media.addEventListener('load', onDims, { once: true });
    }
    fillMediaInfo(s);
  }
}

function mediaInfoHTML(s) {
  if (!s.mediaId) return '';
  const parts = [];
  if (s.mediaWidth) parts.push(`<b>${s.mediaWidth} × ${s.mediaHeight}</b> px`);
  if (s.mediaSize) parts.push(fmtBytes(s.mediaSize));
  if (s.mediaMime) parts.push(h(s.mediaMime.replace('image/', '').replace('video/', '').toUpperCase()));
  if (!parts.length) return '<span class="muted">Çözünürlük okunuyor…</span>';
  let q = '';
  if (s.mediaWidth) {
    const info = imageQualityInfo(s.mediaWidth, s.mediaHeight, 1080, 1920, s.mediaType === 'image' ? s.camera : 'none', s.cameraIntensity ?? 1);
    if (s.mediaType === 'image') {
      const limited = project().quality?.limitZoom !== false;
      const k = effectiveIntensity(s.camera, s.cameraIntensity ?? 1, s.mediaWidth, s.mediaHeight, 1080, 1920, limited);
      const eff = imageQualityInfo(s.mediaWidth, s.mediaHeight, 1080, 1920, s.camera, k);
      if (eff.ok) q = `<span class="pill ok">1080p için yeterli${limited && k < (s.cameraIntensity ?? 1) - 0.01 ? ' (netlik koruması açık)' : ''}</span>`;
      else q = `<span class="pill ${eff.level === 'warn' ? 'warn' : 'bad'}">1080p'de ×${eff.upscale.toFixed(2)} büyütülecek</span>`;
    } else {
      q = info.cover <= 1.01 ? '<span class="pill ok">1080p için yeterli</span>' : `<span class="pill warn">${s.mediaHeight}p kaynak, 1080p'de ×${info.cover.toFixed(2)} büyütülür</span>`;
    }
  }
  return `${parts.join(' · ')} ${q}`;
}
function fillMediaInfo(s) {
  const el = $(`[data-mediainfo="${s.id}"]`);
  if (el) el.innerHTML = mediaInfoHTML(s);
}

async function readMediaDims(file, type) {
  const url = URL.createObjectURL(file);
  try {
    if (type === 'video') {
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'metadata'; v.src = url;
      await new Promise((r) => { v.onloadedmetadata = r; v.onerror = r; setTimeout(r, 6000); });
      const d = { w: v.videoWidth, h: v.videoHeight };
      v.removeAttribute('src'); v.load();
      return d;
    }
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch (_) { await new Promise((r) => { img.onload = r; img.onerror = r; }); }
    const d = { w: img.naturalWidth, h: img.naturalHeight };
    img.removeAttribute('src');
    return d;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ================= 1) TAKVİM =================
function viewCalendar() {
  const cal = state.calendar || [];
  const counts = {};
  cal.forEach((c) => (counts[c.status] = (counts[c.status] || 0) + 1));
  const t = today();
  const first = cal[0]?.date || t;
  const ideas = [...new Set(cal.map((c) => c.title))].join('\n') || DEFAULT_IDEAS.join('\n');
  return `
  <h1>📅 İçerik Planı</h1>
  <div class="kpis">
    <div class="kpi"><b>${cal.length}</b><span>Planlı video</span></div>
    <div class="kpi"><b>${counts.yayinda || 0}</b><span>Yayınlandı</span></div>
    <div class="kpi"><b>${cal.filter((c) => c.date >= t && c.status !== 'yayinda').length}</b><span>Bekleyen</span></div>
  </div>
  <details class="card">
    <summary>30 günlük takvim oluştur</summary>
    <div class="grid2">
      <div><label>Başlangıç tarihi</label><input type="date" id="calStart" value="${first}"></div>
      <div><label>Yayın saati</label><input type="time" id="calTime" value="${cal[0]?.time || '18:00'}"></div>
    </div>
    <div class="grid2">
      <div><label>Gün sayısı</label><input type="number" id="calDays" min="1" max="90" value="30"></div>
      <div><label>Günlük video</label><input type="number" id="calPer" min="1" max="5" value="1"></div>
    </div>
    <label>Video fikirleri (her satıra bir tane, sırayla dağıtılır)</label>
    <textarea id="calIdeas" rows="6">${h(ideas)}</textarea>
    <div class="row" style="margin-top:10px">
      <button class="btn primary" data-action="cal-generate">Takvimi oluştur</button>
      <button class="btn" data-action="cal-ics">📆 iPhone Takvimine aktar (.ics)</button>
    </div>
    <p class="muted small" style="margin-top:8px">Yeni takvim oluşturmak mevcut planın yerine geçer. Fikir listesini ChatGPT'den alıp buraya yapıştırabilirsiniz.</p>
  </details>
  <div class="card">
    <h2>Yayın takvimi</h2>
    ${cal.length ? cal.map((c) => calRow(c, t)).join('') : '<p class="muted">Henüz plan yok.</p>'}
  </div>`;
}
function calRow(c, t) {
  const d = new Date(c.date + 'T00:00:00');
  const day = d.toLocaleDateString('tr-TR', { weekday: 'short' });
  const mon = d.toLocaleDateString('tr-TR', { month: 'short' });
  const linked = c.projectId && state.projects.find((p) => p.id === c.projectId);
  return `<div class="cal-day" data-cal="${c.id}">
    <div class="cal-date ${c.date === t ? 'today' : ''}"><b>${d.getDate()}</b><span>${mon} · ${day}</span><span>${h(c.time || '')}</span></div>
    <div>
      <input type="text" data-cal-field="title" value="${h(c.title)}" aria-label="Video başlığı">
      <div class="row" style="margin-top:6px">
        <select data-cal-field="status" style="flex:1">${Object.entries(CAL_STATUSES).map(([k, v]) => `<option value="${k}" ${k === c.status ? 'selected' : ''}>${v}</option>`).join('')}</select>
        ${linked ? `<button class="btn sm blue" data-action="cal-open" data-id="${c.id}">Projeyi aç</button>` : `<button class="btn sm" data-action="cal-project" data-id="${c.id}">+ Proje</button>`}
        <button class="btn sm ghost danger" data-action="cal-del" data-id="${c.id}" aria-label="Sil">✕</button>
      </div>
    </div>
  </div>`;
}
function buildICS() {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shorts Studio Pro//TR', 'CALSCALE:GREGORIAN'];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  for (const c of state.calendar) {
    const [hh, mm] = (c.time || '18:00').split(':');
    const dt = c.date.replace(/-/g, '') + `T${hh}${mm}00`;
    const esc = (s) => String(s).replace(/[\\;,]/g, (m) => '\\' + m).replace(/\n/g, '\\n');
    lines.push('BEGIN:VEVENT', `UID:${c.id}@shorts-studio-pro`, `DTSTAMP:${stamp}`, `DTSTART:${dt}`, 'DURATION:PT30M',
      `SUMMARY:${esc('🎬 Shorts: ' + c.title)}`, `DESCRIPTION:${esc('Durum: ' + (CAL_STATUSES[c.status] || c.status))}`,
      'BEGIN:VALARM', 'TRIGGER:-PT2H', 'ACTION:DISPLAY', 'DESCRIPTION:Shorts yayını yaklaşıyor', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

// ================= 2-5) PROJE =================
function viewProject() {
  const p = project();
  const dur = totalDuration(p.scenes);
  return `
  <h1>🎬 ${h(p.title)}</h1>
  <div class="card">
    <label>Proje başlığı</label>
    <input type="text" data-p="title" value="${h(p.title)}">
    <label>Görsel stil (Flow komutlarına eklenir)</label>
    <input type="text" data-p="style" value="${h(p.style)}">
    <div class="grid3">
      <div><label>Format</label><select data-p="aspectRatio"><option ${p.aspectRatio === '9:16' ? 'selected' : ''}>9:16</option><option ${p.aspectRatio === '16:9' ? 'selected' : ''}>16:9</option><option ${p.aspectRatio === '1:1' ? 'selected' : ''}>1:1</option></select></div>
      <div><label>Dil</label><input type="text" data-p="language" value="${h(p.language)}"></div>
      <div><label>Hedef süre (sn)</label><input type="number" data-p="targetDuration" data-type="number" value="${p.targetDuration}"></div>
    </div>
    <p class="small" style="margin-top:10px">Toplam: <b id="totalDur">${dur.toFixed(1)} sn</b> · ${p.scenes.length} sahne
      ${dur > 60 ? '<span class="pill bad">Shorts için 60 sn üstü riskli</span>' : '<span class="pill ok">Shorts uyumlu</span>'}</p>
    <div class="row">
      <button class="btn sm" data-action="proj-new">+ Yeni proje</button>
      <button class="btn sm" data-action="proj-dup">Çoğalt</button>
      <button class="btn sm" data-action="proj-sample">Örnek projeyi ekle</button>
      <button class="btn sm danger" data-action="proj-del">Projeyi sil</button>
    </div>
  </div>

  <details class="card" ${p.scenes.length ? '' : 'open'}>
    <summary>📥 ChatGPT JSON senaryosu içe aktar</summary>
    <p class="muted small">ChatGPT'ye önce talimatı verin, dönen JSON'u buraya yapıştırın. \`\`\`json blokları ve fazladan yazılar otomatik temizlenir.</p>
    <button class="btn sm" data-action="copy-instructions">📋 ChatGPT talimatını kopyala</button>
    <label>JSON</label>
    <textarea id="jsonInput" class="code" placeholder='{"title": "...", "scenes": [ ... ]}'></textarea>
    <div class="row" style="margin-top:8px">
      <button class="btn primary" data-action="import-new">Yeni proje olarak aktar</button>
      <button class="btn" data-action="import-replace">Bu projeyi değiştir</button>
      <label class="btn sm ghost" style="margin:0">Dosyadan seç<input type="file" accept="application/json,.json,text/plain" class="sr-only" data-action-change="import-file"></label>
    </div>
    <div id="importResult"></div>
  </details>

  <div class="row" style="margin-bottom:12px">
    <button class="btn blue grow" data-action="copy-all-prompts">📋 Tüm Flow komutlarını kopyala</button>
    <button class="btn" data-action="scene-add">+ Sahne</button>
  </div>
  ${p.scenes.map((s, i) => sceneCard(s, i, p)).join('')}
  ${p.scenes.length ? '' : '<p class="muted">Sahne yok. JSON içe aktarın veya sahne ekleyin.</p>'}`;
}
function wordInfo(s) {
  const words = String(s.narration || '').trim().split(/\s+/).filter(Boolean).length;
  const need = words / 2.6; // ~2.6 kelime/sn İngilizce anlatım
  const ok = need <= (Number(s.duration) || 0) + 0.3;
  return `${words} kelime · ~${need.toFixed(1)} sn okunur ${ok ? '' : '<span class="pill warn">sahneye sığmayabilir</span>'}`;
}
function sceneCard(s, i, p) {
  return `<div class="card scene" data-sid="${s.id}">
    <div class="scene-head">
      <h3>Sahne ${i + 1}</h3>
      <div class="row">
        <button class="btn sm" data-action="scene-up" data-sid="${s.id}" ${i === 0 ? 'disabled' : ''} aria-label="Yukarı">↑</button>
        <button class="btn sm" data-action="scene-down" data-sid="${s.id}" ${i === p.scenes.length - 1 ? 'disabled' : ''} aria-label="Aşağı">↓</button>
        <button class="btn sm danger" data-action="scene-del" data-sid="${s.id}" aria-label="Sahneyi sil">✕</button>
      </div>
    </div>
    <div class="row" style="align-items:flex-start;flex-wrap:nowrap">
      ${s.mediaId ? `<div class="thumb" data-thumb="${s.mediaId}" data-type="${s.mediaType}" data-sid="${s.id}"></div>` : '<div class="thumb empty">Medya yok</div>'}
      <div style="flex:1;min-width:0">
        <label>Başlık</label><input type="text" data-s="title" value="${h(s.title)}">
        <div class="grid2">
          <div><label>Süre (sn)</label><input type="number" step="0.5" min="0.5" data-s="duration" data-type="number" value="${s.duration}"></div>
          <div><label>Ekran yazısı</label><input type="text" data-s="onScreenText" value="${h(s.onScreenText)}"></div>
        </div>
      </div>
    </div>
    <div class="row" style="margin-top:8px">
      <label class="btn sm blue" style="margin:0">⬆️ Video / görsel yükle<input type="file" accept="video/*,image/*" class="sr-only" data-action-change="media-upload" data-sid="${s.id}"></label>
      ${s.mediaId ? `<span class="small muted">${h(s.mediaName || '')}</span><button class="btn sm ghost danger" data-action="media-remove" data-sid="${s.id}">Kaldır</button>` : ''}
    </div>
    ${s.mediaId ? `<div class="small" style="margin-top:6px" data-mediainfo="${s.id}">${mediaInfoHTML(s)}</div>` : ''}
    ${s.mediaType === 'video' ? `<label>Videonun başlangıç noktası (sn)</label><input type="number" step="0.1" min="0" data-s="videoStart" data-type="number" value="${s.videoStart || 0}">` : ''}
    <label>Anlatım (seslendirme metni)</label>
    <textarea data-s="narration" rows="3">${h(s.narration)}</textarea>
    <div class="counter" data-wordinfo="${s.id}">${wordInfo(s)}</div>
    <label>Görsel tarif</label>
    <textarea data-s="visual" rows="2">${h(s.visual)}</textarea>
    <label>Flow komutu (ChatGPT'den)</label>
    <textarea data-s="flowPrompt" rows="3">${h(s.flowPrompt)}</textarea>
    <div class="grid2">
      <div><label>Kamera hareketi</label><select data-s="camera">${Object.entries(CAMERA_MOVES).map(([k, v]) => `<option value="${k}" ${k === s.camera ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div><label>Ses efekti / ortam</label><input type="text" data-s="sfx" value="${h(s.sfx)}"></div>
    </div>
    <h3 style="margin-top:12px">🎥 Google Flow komutu</h3>
    <div class="prompt" data-prompt="${s.id}">${h(buildFlowPrompt(s, p, i))}</div>
    <div class="row" style="margin-top:8px">
      <button class="btn primary grow" data-action="copy-prompt" data-sid="${s.id}">📋 Komutu kopyala</button>
      <button class="btn sm" data-action="credit-clip" data-sid="${s.id}" title="Günlük krediye işle">🪙 Krediye işle</button>
    </div>
  </div>`;
}

// ================= 6-9) KURGU =================
function viewEdit() {
  const p = project();
  const dur = totalDuration(p.scenes);
  const sub = p.subtitles;
  const a = p.audio;
  const caps = detectCapabilities();
  const cues = buildCaptionCues(p.scenes, { maxWords: sub.maxWords });
  const colors = ['#3b6cff', '#8f4dff', '#18a874', '#e2742b', '#d43d7c', '#1aa3b8'];
  const exp = exportSettings();
  return `
  <h1>✂️ Kurgu ve Önizleme</h1>
  <div class="card">
    <div class="player"><canvas id="previewCanvas" width="360" height="640"></canvas></div>
    <div class="timeline" id="timeline">${p.scenes.map((s, i) => `<div style="flex:${s.duration};background:${colors[i % colors.length]}" data-seek="${sceneStarts(p.scenes)[i]}">${i + 1}</div>`).join('')}</div>
    <input type="range" id="scrub" min="0" max="${dur}" step="0.01" value="0" aria-label="Zaman">
    <div class="row" style="justify-content:space-between">
      <button class="btn primary" id="playBtn" data-action="play">▶︎ Oynat</button>
      <span id="timeLbl" class="muted">0:00.0 / ${formatTime(dur)}</span>
      <button class="btn sm" data-action="reload-player">↻ Yenile</button>
    </div>
    <div class="grid2" style="margin-top:8px">
      <div><label>Önizleme kalitesi</label><select id="previewQuality">
        ${Object.entries(PREVIEW_QUALITY).map(([k, v]) => `<option value="${k}" ${k === (state.settings.previewQuality || 'standart') ? 'selected' : ''}>${v.label}</option>`).join('')}
      </select></div>
      <div><label>&nbsp;</label><span class="small muted" id="previewRes"></span></div>
    </div>
    <div class="grid2" style="margin-top:8px">
      <div><label>Netleştirme (görseller)</label><select data-p="quality.sharpen">
        ${Object.entries(SHARPEN_LEVELS).map(([k, v]) => `<option value="${k}" ${k === (p.quality?.sharpen || 'light') ? 'selected' : ''}>${v.label}</option>`).join('')}
      </select></div>
      <div><label>&nbsp;</label><span class="small muted" id="prepStatus"></span></div>
    </div>
    <label style="margin-top:8px"><input type="checkbox" data-p="quality.limitZoom" data-type="bool" data-live="1" ${p.quality?.limitZoom !== false ? 'checked' : ''}> Netlik koruması: düşük çözünürlüklü görsellerde yakınlaşmayı sınırla</label>
    <p class="muted small" style="margin-top:4px">Netleştirme cihazda, orijinal dosyaya dokunmadan uygulanır; önizlemede ve dışa aktarmada aynıdır (videolara uygulanmaz). Önizleme kalitesi yalnızca ekrandaki görüntüyü etkiler; dışa aktarma her zaman aşağıda seçtiğiniz çözünürlükte, orijinal medyadan yapılır. Medyası olmayan sahneler yer tutucu kartla gösterilir.</p>
  </div>

  <div class="card">
    <h2>🎞️ Sahne sırası ve kamera hareketleri</h2>
    ${p.scenes.map((s, i) => `<div class="list-item">
      <div style="min-width:0;flex:1">
        <b>${i + 1}. ${h(s.title || 'Sahne')}</b> <span class="muted small">${s.duration} sn · ${s.mediaType === 'video' ? '🎥 video' : s.mediaType === 'image' ? '🖼️ görsel' : 'medya yok'}</span>
        <div class="grid2" style="margin-top:4px">
          <select data-s="camera" data-sid="${s.id}" data-live="1">${Object.entries(CAMERA_MOVES).map(([k, v]) => `<option value="${k}" ${k === s.camera ? 'selected' : ''}>${v}</option>`).join('')}</select>
          <input type="range" min="0" max="2" step="0.1" data-s="cameraIntensity" data-type="number" data-sid="${s.id}" data-live="1" value="${s.cameraIntensity ?? 1}" aria-label="Hareket şiddeti">
        </div>
      </div>
      <div class="row" style="flex-wrap:nowrap">
        <button class="btn sm" data-action="scene-up" data-sid="${s.id}" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button class="btn sm" data-action="scene-down" data-sid="${s.id}" ${i === p.scenes.length - 1 ? 'disabled' : ''}>↓</button>
      </div>
    </div>`).join('')}
    <p class="muted small">Kamera hareketi hem görsellere hem videolara uygulanır. Kaydırıcı hareketin şiddetidir.</p>
  </div>

  <div class="card">
    <h2>💬 Altyazı (SRT)</h2>
    <div class="row"><label style="margin:0"><input type="checkbox" data-p="subtitles.enabled" data-type="bool" data-live="1" ${sub.enabled ? 'checked' : ''}> Videoya yak (burn-in)</label>
      <label style="margin:0"><input type="checkbox" data-p="subtitles.uppercase" data-type="bool" data-live="1" ${sub.uppercase ? 'checked' : ''}> BÜYÜK HARF</label></div>
    <div class="grid3">
      <div><label>Satır başına kelime</label><input type="number" min="1" max="12" data-p="subtitles.maxWords" data-type="number" data-live="1" value="${sub.maxWords}"></div>
      <div><label>Yazı boyutu</label><input type="number" min="24" max="140" data-p="subtitles.fontSize" data-type="number" data-live="1" value="${sub.fontSize}"></div>
      <div><label>Dikey konum</label><input type="range" min="0.3" max="0.9" step="0.01" data-p="subtitles.position" data-type="number" data-live="1" value="${sub.position}"></div>
    </div>
    <details style="margin-top:8px"><summary>${cues.length} altyazı satırı</summary>
      <div class="prompt" id="srtPreview">${h(buildSRT(cues))}</div></details>
    <div class="row" style="margin-top:8px">
      <button class="btn" data-action="srt-download">⬇️ SRT indir</button>
      <button class="btn" data-action="srt-copy">📋 SRT kopyala</button>
    </div>
    <p class="muted small" style="margin-top:6px">Zamanlama, anlatım metninin sahne süresine orantılı dağıtılmasıyla hesaplanır (konuşma tanıma yoktur). Gerçek seslendirmeyle küçük farklar olabilir.</p>
  </div>

  <div class="card">
    <h2>🎙️ Seslendirme ve 🎵 müzik</h2>
    <h3>Seslendirme</h3>
    <div class="row">
      <label class="btn sm blue" style="margin:0">Ses dosyası yükle<input type="file" accept="audio/*,video/mp4,.m4a,.mp3,.wav,.aac" class="sr-only" data-action-change="audio-upload" data-kind="voiceover"></label>
      <button class="btn sm" data-action="mic-record" id="micBtn" ${caps.getUserMedia ? '' : 'disabled'}>⏺ Mikrofonla kaydet</button>
      <button class="btn sm" data-action="tts-preview" ${caps.speechSynthesis ? '' : 'disabled'}>🔊 Metni dinle (TTS)</button>
    </div>
    <p class="small" style="margin-top:6px">${a.voiceoverId ? `✅ ${h(a.voiceoverName)} <button class="btn sm ghost danger" data-action="audio-remove" data-kind="voiceover">Kaldır</button>` : '<span class="muted">Seslendirme yok</span>'}</p>
    <div class="grid2">
      <div><label>Ses seviyesi</label><input type="range" min="0" max="1.5" step="0.05" data-p="audio.voiceoverVolume" data-type="number" data-audio="1" value="${a.voiceoverVolume}"></div>
      <div><label>Başlangıç gecikmesi (sn)</label><input type="number" step="0.1" data-p="audio.voiceoverOffset" data-type="number" data-audio="1" value="${a.voiceoverOffset}"></div>
    </div>
    <div class="infobox">Tarayıcının yerleşik metin okuma (TTS) sesi yalnızca dinlemek içindir; iPhone Safari bu sesi dosyaya kaydetmeye izin vermez. Videoya eklemek için anlatımı mikrofonla kaydedin veya başka bir uygulamada oluşturduğunuz ses dosyasını yükleyin.</div>
    <h3 style="margin-top:12px">Arka plan müziği</h3>
    <label class="btn sm blue" style="margin:0">Müzik yükle<input type="file" accept="audio/*,.m4a,.mp3,.wav,.aac" class="sr-only" data-action-change="audio-upload" data-kind="music"></label>
    <p class="small" style="margin-top:6px">${a.musicId ? `✅ ${h(a.musicName)} <button class="btn sm ghost danger" data-action="audio-remove" data-kind="music">Kaldır</button>` : '<span class="muted">Müzik yok</span>'}</p>
    <div class="grid2">
      <div><label>Müzik seviyesi</label><input type="range" min="0" max="1" step="0.05" data-p="audio.musicVolume" data-type="number" data-audio="1" value="${a.musicVolume}"></div>
      <div><label>Sonda kısılma (sn)</label><input type="number" step="0.5" min="0" data-p="audio.musicFadeOut" data-type="number" data-audio="1" value="${a.musicFadeOut}"></div>
    </div>
    <label style="margin-top:10px"><input type="checkbox" data-p="audio.videoAudio" data-type="bool" ${a.videoAudio ? 'checked' : ''}> Video kliplerin kendi sesini dışa aktarmaya kat</label>
    <p class="muted small">Telif hakkı olmayan müzik kullanın (ör. YouTube Ses Kitaplığı).</p>
  </div>

  <div class="card">
    <h2>📤 Dışa aktar (${caps.mp4Recording ? 'MP4' : caps.mediaRecorder ? 'WebM' : 'desteklenmiyor'})</h2>
    ${exportCapsNote(caps)}
    <div class="grid3">
      <div><label>Çözünürlük</label><select id="expRes">${Object.entries(EXPORT_PRESETS).reverse().map(([k, v]) => `<option value="${k}" ${String(k) === String(exp.res) ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>
      <div><label>Kare hızı</label><select id="expFps">${[30, 24].map((f) => `<option value="${f}" ${f === exp.fps ? 'selected' : ''}>${f} FPS</option>`).join('')}</select></div>
      <div><label>Bit hızı</label><select id="expBitrate">${EXPORT_PRESETS[exp.res].bitrates.map((b) => `<option value="${b}" ${b === exp.bitrate ? 'selected' : ''}>${b} Mbps</option>`).join('')}</select></div>
    </div>
    <p class="small muted" style="margin-top:6px">Tahmini dosya boyutu: ~${Math.round((exp.bitrate * dur) / 8 + 1)} MB. Bit hızı bir hedeftir; tarayıcı kodlayıcısı sahne içeriğine göre daha düşük kullanabilir. Gerçek değer video oluşunca gösterilir.</p>
    <button class="btn primary block" style="margin-top:10px" data-action="export" ${caps.mediaRecorder && caps.canvasCaptureStream ? '' : 'disabled'}>🎬 Videoyu oluştur (${dur.toFixed(1)} sn)</button>
    <p class="muted small" style="margin-top:6px">Kayıt gerçek zamanlı yapılır: ${dur.toFixed(0)} saniyelik video yaklaşık ${Math.ceil(dur + 3)} saniye sürer. Bu sırada ekranı kilitlemeyin ve uygulamadan çıkmayın.</p>
  </div>`;
}
function exportCapsNote(caps) {
  if (!caps.mediaRecorder || !caps.canvasCaptureStream) return '<div class="warnbox">Bu tarayıcı tarayıcı-içi video kaydını desteklemiyor. iOS 14.5 veya üzeri Safari gereklidir.</div>';
  if (caps.mp4Recording) return `<div class="infobox">✅ Bu tarayıcı MP4 kaydını destekliyor (<code>${h(caps.mediaRecorderMimes[0])}</code>).</div>`;
  return `<div class="warnbox">Bu tarayıcı yalnızca WebM kaydedebiliyor (<code>${h(caps.mediaRecorderMimes[0] || '?')}</code>). iPhone Safari MP4 üretir; YouTube WebM dosyalarını da kabul eder.</div>`;
}

const PREVIEW_QUALITY = {
  hizli: { label: 'Hızlı (360 × 640)', w: 360 },
  standart: { label: 'Standart (ekran netliği)', w: 0 },
  tam: { label: 'Tam (1080 × 1920)', w: 1080 },
};
function previewWidth() {
  const q = PREVIEW_QUALITY[state.settings.previewQuality || 'standart'] || PREVIEW_QUALITY.standart;
  if (q.w) return q.w;
  const css = Math.min(320, view.clientWidth - 30 || 320);
  return Math.min(1080, Math.round((css * Math.min(window.devicePixelRatio || 1, 3)) / 2) * 2);
}
function exportSettings() {
  const e = state.settings.export || {};
  const res = EXPORT_PRESETS[e.res] ? Number(e.res) : 1080;
  const preset = EXPORT_PRESETS[res];
  const bitrate = preset.bitrates.includes(e.bitrate) ? e.bitrate : preset.defaultBitrate;
  const fps = [24, 30].includes(e.fps) ? e.fps : 30;
  return { res, fps, bitrate };
}

async function initPlayer() {
  const canvas = $('#previewCanvas');
  if (!canvas) return;
  const p = project();
  const pw = previewWidth();
  canvas.width = pw;
  canvas.height = Math.round((pw * 16) / 9);
  const pr = $('#previewRes');
  if (pr) pr.textContent = `${canvas.width} × ${canvas.height} px`;
  const scrub = $('#scrub');
  const lbl = $('#timeLbl');
  const pl = new Player(canvas, p, (t) => {
    if (player !== pl) return;
    scrub.value = t;
    lbl.textContent = `${formatTime(t)} / ${formatTime(pl.duration)}`;
    const btn = $('#playBtn');
    if (btn) btn.textContent = pl.playing ? '⏸ Duraklat' : '▶︎ Oynat';
  });
  player = pl;
  const ps = $('#prepStatus');
  const hasImages = p.scenes.some((s) => s.mediaType === 'image');
  if (ps && hasImages) ps.textContent = '⏳ Görseller hazırlanıyor…';
  const t0 = performance.now();
  await pl.load();
  // Yükleme sürerken görünüm yenilendiyse bu oynatıcı artık kullanılmıyor
  if (player !== pl) { pl.destroy(); return; }
  if (ps && hasImages) ps.textContent = `✓ Hazır (${((performance.now() - t0) / 1000).toFixed(1)} sn)`;
  canvas.dataset.ready = '1';
  scrub.addEventListener('input', () => pl.seek(parseFloat(scrub.value)));
  $$('#timeline [data-seek]').forEach((el) => el.addEventListener('click', () => pl.seek(parseFloat(el.dataset.seek) + 0.01)));
}
function refreshPreview() {
  if (!player) return;
  player.composer.setProject(project());
  if (!player.playing) player.composer.draw(player.t);
  const pre = $('#srtPreview');
  if (pre) pre.textContent = buildSRT(buildCaptionCues(project().scenes, { maxWords: project().subtitles.maxWords }));
}

async function runExport() {
  const p = project();
  // iOS: ses bağlamı dokunuş anında oluşturulmalı
  const audioCtx = newAudioContext();
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  // Önizleme oynatıcısını tamamen kapat: iPhone'da medyanın iki kopyası aynı anda bellekte durmasın.
  if (player) { player.destroy(); player = null; }
  const { res, fps, bitrate } = exportSettings();
  const W = EXPORT_PRESETS[res].w;
  const H = EXPORT_PRESETS[res].h;
  openModal(`<h2>🎬 Video oluşturuluyor…</h2>
    <div class="player"><canvas id="exportCanvas" width="${W}" height="${H}" style="width:min(60vw,220px)"></canvas></div>
    <div class="progress" style="margin-top:10px"><i id="expBar"></i></div>
    <p id="expLbl" class="muted small" style="margin-top:6px">Hazırlanıyor…</p>
    <p class="small muted">${W} × ${H} · ${fps} FPS · hedef ${bitrate} Mbps</p>
    <p id="expMem" class="small muted"></p>
    <p class="warnbox">Ekranı kilitlemeyin ve Safari'den çıkmayın.</p>
    <button class="btn block" data-action="export-cancel">İptal</button>`);
  const ctrl = new AbortController();
  window.__exportCtrl = ctrl;
  window.__exporting = true;
  let wakeLock = null;
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (_) {}
  try {
    const out = await exportVideo(p, {
      canvas: $('#exportCanvas'), audioCtx, width: W, height: H, fps, bitrate: bitrate * 1_000_000, signal: ctrl.signal,
      onReady: ({ memory }) => {
        const mb = memory / 1048576;
        const el = $('#expMem');
        if (el) el.innerHTML = `Tahmini görüntü belleği: ~${Math.round(mb)} MB ${mb > 350 ? '<span class="pill warn">yüksek: sorun olursa 720p deneyin</span>' : '<span class="pill ok">iPhone için uygun</span>'}`;
      },
      onProgress: (f, t) => { $('#expBar').style.width = `${Math.round(f * 100)}%`; $('#expLbl').textContent = `${formatTime(t)} / ${formatTime(totalDuration(p.scenes))} kaydediliyor`; },
    });
    releaseCanvas($('#exportCanvas'));
    const name = `${slugify(p.title)}-${res}p.${out.ext}`;
    const url = URL.createObjectURL(out.blob);
    // Gerçek çözünürlüğü dosyanın kendisinden oku
    const probe = document.createElement('video');
    probe.muted = true; probe.playsInline = true; probe.preload = 'metadata'; probe.src = url;
    await new Promise((r) => { probe.onloadedmetadata = r; probe.onerror = r; setTimeout(r, 5000); });
    const real = { w: probe.videoWidth, h: probe.videoHeight };
    const mbps = measuredMbps(out.blob.size, out.duration);
    window.__lastExport = { blob: out.blob, name, mimeType: out.mimeType, width: real.w, height: real.h, mbps, fps: out.fps };
    const resOk = real.w === W && real.h === H;
    openModal(`<h2>✅ Video hazır</h2>
      <video src="${url}" controls playsinline style="width:100%;max-height:55dvh;border-radius:12px;background:#000"></video>
      <p class="small"><b>${real.w || '?'} × ${real.h || '?'}</b> ${resOk ? '<span class="pill ok">istenen çözünürlük</span>' : `<span class="pill warn">istenen: ${W} × ${H}</span>`}</p>
      <p class="small muted">${h(out.mimeType)} · ${fmtBytes(out.blob.size)} · ${out.duration.toFixed(1)} sn · ${out.fps} FPS · ortalama ${mbps.toFixed(1)} Mbps (hedef ${out.targetBitrate / 1e6})</p>
      ${out.ext !== 'mp4' ? '<div class="warnbox">Bu tarayıcı MP4 yerine WebM üretti. iPhone Safari MP4 üretir.</div>' : ''}
      <div class="row">
        <button class="btn primary grow" data-action="export-share">📲 Paylaş / Fotoğraflara kaydet</button>
        <button class="btn grow" data-action="export-download">⬇️ İndir</button>
      </div>
      <button class="btn ghost block" style="margin-top:8px" data-action="modal-close-reload">Kapat</button>`);
    p.status = 'kurgu-tamam';
    save();
  } catch (e) {
    console.error(e);
    openModal(`<h2>Dışa aktarma tamamlanamadı</h2><p>${h(e.message || String(e))}</p><button class="btn block" data-action="modal-close-reload">Kapat</button>`);
  } finally {
    window.__exporting = false;
    try { wakeLock?.release(); } catch (_) {}
    try { audioCtx?.close(); } catch (_) {}
  }
}

async function toggleMic(btn) {
  if (recorder) { recorder.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const types = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
    const mimeType = types.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
    recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const type = (recorder.mimeType || 'audio/mp4').split(';')[0];
      const blob = new Blob(chunks, { type });
      recorder = null;
      const file = new File([blob], `seslendirme-${Date.now()}.${type.includes('mp4') ? 'm4a' : 'webm'}`, { type });
      await setAudio('voiceover', file);
      toast('🎙️ Seslendirme kaydedildi');
    };
    recorder.start();
    btn.textContent = '⏹ Kaydı durdur';
    btn.classList.add('primary');
    toast('Kayıt başladı. Anlatım metnini okuyun.');
  } catch (e) {
    toast('Mikrofon açılamadı: ' + e.message);
  }
}
async function setAudio(kind, file) {
  const p = project();
  const key = kind === 'music' ? 'musicId' : 'voiceoverId';
  const nameKey = kind === 'music' ? 'musicName' : 'voiceoverName';
  if (p.audio[key]) await store.deleteMedia(p.audio[key]);
  const id = uid('au');
  await store.putMedia(id, file);
  p.audio[key] = id;
  p.audio[nameKey] = file.name;
  save(true);
  render();
}
function ttsPreview() {
  const p = project();
  const text = p.scenes.map((s) => s.narration).filter(Boolean).join(' ');
  if (!text) return toast('Anlatım metni yok.');
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = p.language === 'tr' ? 'tr-TR' : 'en-US';
  const v = speechSynthesis.getVoices().find((x) => x.lang?.startsWith(u.lang.slice(0, 2)));
  if (v) u.voice = v;
  u.rate = 0.95;
  speechSynthesis.speak(u);
  toast('🔊 Okunuyor (yalnızca önizleme)');
}

// ================= 10) YOUTUBE =================
function viewYouTube() {
  const p = project();
  const y = p.youtube;
  const warns = validateYouTube(y);
  return `
  <h1>▶️ YouTube Bilgileri</h1>
  <div class="card">
    <label>Başlık</label>
    <input type="text" data-p="youtube.title" data-count="100" value="${h(y.title)}">
    <div class="counter" data-counter="youtube.title">${y.title.length}/100</div>
    <button class="btn sm" data-action="yt-copy" data-what="title">📋 Başlığı kopyala</button>
    <label>Açıklama</label>
    <textarea data-p="youtube.description" data-count="5000" rows="7">${h(y.description)}</textarea>
    <div class="counter" data-counter="youtube.description">${y.description.length}/5000</div>
    <div class="row">
      <button class="btn sm" data-action="yt-copy" data-what="description">📋 Açıklamayı kopyala</button>
      <button class="btn sm" data-action="yt-gen-desc">✨ Sahnelerden açıklama oluştur</button>
    </div>
    <label>Hashtagler (boşluk veya virgülle)</label>
    <input type="text" id="hashtagInput" value="${h(y.hashtags.join(' '))}">
    <div class="row" style="margin-top:6px" id="hashtagChips">${y.hashtags.map((t) => `<span class="pill">${h(t)}</span>`).join('')}</div>
    <div class="row" style="margin-top:6px">
      <button class="btn sm" data-action="yt-copy" data-what="hashtags">📋 Hashtagleri kopyala</button>
      <button class="btn sm" data-action="yt-add-shorts">+ #Shorts</button>
    </div>
    <label>Etiketler (YouTube Studio'daki "Etiketler" alanı için, virgülle)</label>
    <input type="text" data-p-tags="1" value="${h((y.tags || []).join(', '))}">
    <div id="ytWarns">${warns.map((w) => `<div class="${w.startsWith('İpucu') ? 'infobox' : 'warnbox'}">${h(w)}</div>`).join('')}</div>
    <button class="btn primary block" style="margin-top:10px" data-action="yt-copy" data-what="all">📋 Hepsini birlikte kopyala</button>
    <a class="btn block" style="margin-top:8px" href="https://studio.youtube.com" target="_blank" rel="noopener">YouTube Studio'yu aç</a>
    <p class="muted small" style="margin-top:8px">Yükleme işlemi YouTube uygulaması veya Studio'dan yapılır; bu uygulama ücretli API kullanmadığı için otomatik yükleme yapmaz.</p>
  </div>`;
}

// ================= 11) KREDİ =================
function viewCredits() {
  const c = state.credits;
  const t = today();
  const sum = creditSummary(c, t);
  const hist = creditHistory(c, t, 7);
  const max = Math.max(1, sum.limit, ...hist.map((x) => x.used));
  const cpc = Number(c.costPerClip) || 0;
  return `
  <h1>🪙 Günlük Kredi Takibi</h1>
  <div class="kpis">
    <div class="kpi"><b>${sum.limit}</b><span>Günlük limit</span></div>
    <div class="kpi"><b>${sum.used}</b><span>Bugün harcanan</span></div>
    <div class="kpi"><b style="color:${sum.remaining < 0 ? 'var(--accent)' : 'var(--ok)'}">${sum.remaining}</b><span>Kalan</span></div>
  </div>
  ${sum.over ? '<div class="warnbox">Günlük limiti aştınız.</div>' : ''}
  ${cpc > 0 ? `<p class="muted">Kalan kredi ile yaklaşık <b>${Math.max(0, Math.floor(sum.remaining / cpc))}</b> klip daha üretebilirsiniz.</p>` : ''}
  <div class="card">
    <h2>Harcama ekle</h2>
    <div class="grid2">
      <div><label>Miktar</label><input type="number" id="crAmount" min="0" value="${cpc || 10}"></div>
      <div><label>Not</label><input type="text" id="crNote" placeholder="ör. Sahne 2 – Veo"></div>
    </div>
    <button class="btn primary block" style="margin-top:10px" data-action="credit-add">+ Ekle</button>
  </div>
  <div class="card">
    <h2>Bugün (${t})</h2>
    ${sum.entries.length ? sum.entries.map((e) => `<div class="list-item"><div><b>${e.amount}</b> <span class="muted small">${h(e.time || '')} · ${h(e.note || '')}</span></div><button class="btn sm ghost danger" data-action="credit-del" data-id="${e.id}">✕</button></div>`).join('') : '<p class="muted">Bugün kayıt yok.</p>'}
  </div>
  <div class="card">
    <h2>Son 7 gün</h2>
    <div class="bars">${hist.map((x) => `<div><i style="height:${(x.used / max) * 90}px;${x.used > sum.limit && sum.limit ? 'background:var(--accent)' : ''}"></i>${x.date.slice(8)}<br><b style="color:var(--text)">${x.used}</b></div>`).join('')}</div>
  </div>
  <div class="card">
    <h2>Ayarlar</h2>
    <div class="grid2">
      <div><label>Günlük kredi limiti</label><input type="number" min="0" data-credit="dailyLimit" value="${c.dailyLimit}"></div>
      <div><label>Klip başına kredi</label><input type="number" min="0" data-credit="costPerClip" value="${cpc}"></div>
    </div>
    <p class="muted small" style="margin-top:8px">Google Flow kredi bakiyenizi otomatik okuyamayız (ücretsiz bir API yok). Harcamaları burada elle veya sahne kartlarındaki "Krediye işle" düğmesiyle kaydedin. Limit ve klip maliyetini hesabınızdaki güncel değerlere göre girin.</p>
  </div>`;
}

// ================= 12) YEDEK & AYARLAR =================
function viewSettings() {
  const caps = detectCapabilities();
  const yes = (v) => (v ? '<span class="pill ok">Var</span>' : '<span class="pill bad">Yok</span>');
  return `
  <h1>⚙️ Yedekleme ve Cihaz</h1>
  <div class="card">
    <h2>💾 Projeleri JSON olarak yedekle</h2>
    <label><input type="checkbox" id="bkMedia"> Video, görsel ve ses dosyalarını da ekle (dosya çok büyüyebilir)</label>
    <div class="row" style="margin-top:8px">
      <button class="btn primary grow" data-action="backup-export">⬇️ Yedeği indir</button>
      <button class="btn grow" data-action="project-export">Sadece aktif proje</button>
    </div>
    <label style="margin-top:12px">Yedekten geri yükle</label>
    <label class="btn block" style="margin:0">📂 Yedek dosyası seç<input type="file" accept="application/json,.json" class="sr-only" data-action-change="backup-import"></label>
    <p class="muted small" style="margin-top:6px">Tüm veriler yalnızca bu cihazdaki Safari depolamasında tutulur, hiçbir sunucuya gönderilmez. Safari geçmişini temizlemek verileri silebilir; düzenli yedek alın.</p>
  </div>
  <div class="card">
    <h2>📦 Depolama</h2>
    <div id="storageInfo" class="small muted">Hesaplanıyor…</div>
    <button class="btn sm" style="margin-top:8px" data-action="persist">Kalıcı depolama iste</button>
    <p class="muted small" style="margin-top:6px">İpucu: Safari'de Paylaş → "Ana Ekrana Ekle" ile uygulama gibi kullanın; ana ekran uygulamalarında depolama daha kalıcıdır.</p>
  </div>
  <div class="card">
    <h2>🧪 Bu cihazın video yetenekleri</h2>
    <table class="caps">
      <tr><th>Özellik</th><th>Durum</th><th>Kullanım</th></tr>
      <tr><td>Canvas captureStream</td><td>${yes(caps.canvasCaptureStream)}</td><td>Sahneleri birleştirme</td></tr>
      <tr><td>MediaRecorder</td><td>${yes(caps.mediaRecorder)}</td><td>Video kaydı</td></tr>
      <tr><td>MP4 kaydı</td><td>${yes(caps.mp4Recording)}</td><td>${h(caps.mediaRecorderMimes[0] || '—')}</td></tr>
      <tr><td>WebCodecs VideoEncoder</td><td>${yes(caps.webCodecsVideoEncoder)}</td><td>Bu sürümde kullanılmıyor</td></tr>
      <tr><td>WebCodecs AudioEncoder</td><td>${yes(caps.webCodecsAudioEncoder)}</td><td>Bu sürümde kullanılmıyor</td></tr>
      <tr><td>SharedArrayBuffer (FFmpeg.wasm çoklu iş parçacığı)</td><td>${yes(caps.sharedArrayBuffer && caps.crossOriginIsolated)}</td><td>GitHub Pages'te yok</td></tr>
      <tr><td>Web Audio</td><td>${yes(caps.webAudio)}</td><td>Ses karışımı</td></tr>
      <tr><td>Mikrofon</td><td>${yes(caps.getUserMedia)}</td><td>Seslendirme kaydı</td></tr>
      <tr><td>Dosya paylaşımı</td><td>${yes(caps.webShareFiles)}</td><td>Fotoğraflara kaydet</td></tr>
    </table>
    <p class="muted small" style="margin-top:8px">Ayrıntılı değerlendirme depodaki <code>docs/VIDEO-EXPORT-ARASTIRMA.md</code> dosyasındadır.</p>
  </div>
  <div class="card">
    <h2>Tehlikeli bölge</h2>
    <button class="btn danger" data-action="reset-all">Tüm verileri sil</button>
    <p class="muted small" style="margin-top:8px">Shorts Studio Pro v${APP_VERSION} · ücretsiz, sunucusuz, GitHub Pages üzerinde çalışır.</p>
  </div>`;
}
async function fillStorageInfo() {
  const el = $('#storageInfo');
  if (!el) return;
  const info = await store.storageInfo();
  let media = [];
  try { media = await store.listMediaMeta(); } catch (_) {}
  const total = media.reduce((a, m) => a + (m.size || 0), 0);
  el.innerHTML = `Medya dosyası: <b>${media.length}</b> (${fmtBytes(total)})<br>Kullanım: ${fmtBytes(info.usage)} / Kota: ${fmtBytes(info.quota)}<br>Kalıcı depolama: ${info.persisted == null ? 'bilinmiyor' : info.persisted ? 'evet' : 'hayır'}`;
}

// ---------- olaylar ----------
view.addEventListener('input', (e) => {
  const el = e.target;
  const p = project();
  const val = el.dataset.type === 'number' ? parseFloat(el.value) : el.dataset.type === 'bool' ? el.checked : el.value;
  if (el.dataset.p) {
    if (el.dataset.type === 'number' && !Number.isFinite(val)) return;
    setPath(p, el.dataset.p, val);
    // Görsellerin yeniden hazırlanması gereken ayarlar: oynatıcıyı yeniden yükle
    if (el.dataset.p === 'quality.sharpen' || el.dataset.p === 'quality.limitZoom') {
      if (el.dataset.p === 'quality.limitZoom') p.scenes.forEach(fillMediaInfo);
      save(true);
      if ($('#previewCanvas')) render();
      return;
    }
    if (el.dataset.p === 'title') renderProjectSelect();
    const c = $(`[data-counter="${el.dataset.p}"]`);
    if (c) { const max = +el.dataset.count; c.textContent = `${el.value.length}/${max}`; c.classList.toggle('bad', el.value.length > max); }
    if (el.dataset.p.startsWith('youtube')) refreshYTWarnings();
    if (el.dataset.p === 'style' || el.dataset.p === 'aspectRatio') p.scenes.forEach((s, i) => updatePrompt(s, i));
    if (el.dataset.p === 'quality.limitZoom') p.scenes.forEach(fillMediaInfo);
    if (el.dataset.audio && player) player.reloadAudio();
    refreshPreview();
    save();
    return;
  }
  if (el.dataset.pTags) {
    p.youtube.tags = el.value.split(',').map((x) => x.trim()).filter(Boolean);
    save();
    return;
  }
  if (el.dataset.s) {
    const sid = el.dataset.sid || el.closest('[data-sid]')?.dataset.sid;
    const i = p.scenes.findIndex((s) => s.id === sid);
    const s = p.scenes[i];
    if (!s) return;
    if (el.dataset.type === 'number' && !Number.isFinite(val)) return;
    s[el.dataset.s] = el.dataset.s === 'duration' ? Math.max(0.5, val) : val;
    updatePrompt(s, i);
    if (el.dataset.s === 'camera' || el.dataset.s === 'cameraIntensity') fillMediaInfo(s);
    const wi = $(`[data-wordinfo="${sid}"]`);
    if (wi) wi.innerHTML = wordInfo(s);
    if (el.dataset.s === 'duration') { const td = $('#totalDur'); if (td) td.textContent = `${totalDuration(p.scenes).toFixed(1)} sn`; }
    refreshPreview();
    save();
    return;
  }
  if (el.id === 'hashtagInput') {
    p.youtube.hashtags = normalizeHashtags(el.value);
    $('#hashtagChips').innerHTML = p.youtube.hashtags.map((t) => `<span class="pill">${h(t)}</span>`).join('');
    refreshYTWarnings();
    save();
    return;
  }
  if (el.dataset.credit) {
    state.credits[el.dataset.credit] = parseFloat(el.value) || 0;
    save();
    return;
  }
  const calRow = el.closest('[data-cal]');
  if (calRow && el.dataset.calField) {
    const c = state.calendar.find((x) => x.id === calRow.dataset.cal);
    if (c) { c[el.dataset.calField] = el.value; save(); }
  }
});
view.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.dataset.credit) { render(); return; }
  if (el.id === 'previewQuality') { state.settings.previewQuality = el.value; save(); render(); return; }
  if (el.id === 'expRes' || el.id === 'expFps' || el.id === 'expBitrate') {
    const cur = exportSettings();
    const next = { res: Number($('#expRes').value), fps: Number($('#expFps').value), bitrate: Number($('#expBitrate').value) };
    if (next.res !== cur.res) next.bitrate = EXPORT_PRESETS[next.res].defaultBitrate;
    state.settings.export = next;
    save();
    render();
    return;
  }
  const action = el.dataset.actionChange;
  if (!action) return;
  const file = el.files && el.files[0];
  if (!file) return;
  try {
    if (action === 'import-file') {
      $('#jsonInput').value = await file.text();
      toast('Dosya okundu. Şimdi "Yeni proje olarak aktar"a dokunun.');
    } else if (action === 'media-upload') {
      const p = project();
      const s = p.scenes.find((x) => x.id === el.dataset.sid);
      const type = file.type.startsWith('video') ? 'video' : file.type.startsWith('image') ? 'image' : /\.(mov|mp4|m4v|webm)$/i.test(file.name) ? 'video' : 'image';
      toast('Yükleniyor…');
      // Dosya olduğu gibi (orijinal bayt, yeniden kodlama/sıkıştırma yok) saklanır.
      const dims = await readMediaDims(file, type);
      if (s.mediaId) await store.deleteMedia(s.mediaId);
      const id = uid('md');
      await store.putMedia(id, file);
      Object.assign(s, { mediaId: id, mediaType: type, mediaName: file.name, videoStart: 0, mediaWidth: dims.w || 0, mediaHeight: dims.h || 0, mediaSize: file.size, mediaMime: file.type || '' });
      save(true);
      render();
      toast(`${type === 'video' ? '🎥 Video' : '🖼️ Görsel'} eklendi · ${dims.w || '?'}×${dims.h || '?'} · ${fmtBytes(file.size)}`, 3500);
    } else if (action === 'audio-upload') {
      await setAudio(el.dataset.kind, file);
      toast('🎵 Ses eklendi');
    } else if (action === 'backup-import') {
      const data = readBackup(JSON.parse(await file.text()));
      if (!confirmBox(`Yedekte ${data.state.projects.length} proje var. Mevcut veriler bu yedekle değiştirilsin mi?`)) return;
      if (data.media.length) await store.restoreMedia(data.media);
      state = { ...store.defaultState(), ...data.state };
      save(true);
      render();
      toast('✅ Yedek geri yüklendi');
    }
  } catch (err) {
    console.error(err);
    toast('Hata: ' + err.message, 4000);
  } finally {
    el.value = '';
  }
});

function updatePrompt(s, i) {
  const el = $(`[data-prompt="${s.id}"]`);
  if (el) el.textContent = buildFlowPrompt(s, project(), i);
}
function refreshYTWarnings() {
  const box = $('#ytWarns');
  if (box) box.innerHTML = validateYouTube(project().youtube).map((w) => `<div class="${w.startsWith('İpucu') ? 'infobox' : 'warnbox'}">${h(w)}</div>`).join('');
}

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const a = btn.dataset.action;
  const p = project();
  const sid = btn.dataset.sid;
  const si = p?.scenes.findIndex((s) => s.id === sid);
  try {
    switch (a) {
      // --- Takvim
      case 'cal-generate': {
        if (state.calendar.length && !confirmBox('Mevcut takvim silinip yenisi oluşturulsun mu?')) return;
        const ideas = $('#calIdeas').value.split('\n').map((x) => x.trim()).filter(Boolean);
        state.calendar = generateCalendar({
          startDate: $('#calStart').value || today(), days: Math.min(90, Math.max(1, parseInt($('#calDays').value, 10) || 30)),
          time: $('#calTime').value || '18:00', perDay: Math.min(5, Math.max(1, parseInt($('#calPer').value, 10) || 1)), ideas,
        });
        save(true); render(); toast('📅 Takvim oluşturuldu');
        break;
      }
      case 'cal-ics': download(new Blob([buildICS()], { type: 'text/calendar' }), 'shorts-takvim.ics'); break;
      case 'cal-del': state.calendar = state.calendar.filter((c) => c.id !== btn.dataset.id); save(); render(); break;
      case 'cal-project': {
        const c = state.calendar.find((x) => x.id === btn.dataset.id);
        const np = newProject({ title: c.title, scenes: [newScene({ title: 'Sahne 1' })] });
        np.youtube.title = c.title;
        np.youtube.hashtags = ['#Shorts'];
        state.projects.push(np);
        state.activeProjectId = np.id;
        c.projectId = np.id;
        if (c.status === 'fikir') c.status = 'senaryo';
        save(true); setTab('proje');
        toast('Proje oluşturuldu. ChatGPT JSON senaryosunu içe aktarın.');
        break;
      }
      case 'cal-open': {
        const c = state.calendar.find((x) => x.id === btn.dataset.id);
        state.activeProjectId = c.projectId; save(true); setTab('proje');
        break;
      }
      // --- Proje
      case 'proj-new': { const np = newProject({ scenes: [newScene({ title: 'Sahne 1' })] }); state.projects.push(np); state.activeProjectId = np.id; save(true); render(); break; }
      case 'proj-dup': {
        const copy = JSON.parse(JSON.stringify(p));
        copy.id = uid('pr'); copy.title = p.title + ' (kopya)';
        copy.scenes.forEach((s) => { s.id = uid('sc'); s.mediaId = null; s.mediaType = null; s.mediaName = ''; });
        copy.audio.voiceoverId = null; copy.audio.musicId = null; copy.audio.voiceoverName = ''; copy.audio.musicName = '';
        state.projects.push(copy); state.activeProjectId = copy.id; save(true); render(); toast('Çoğaltıldı (medya hariç)');
        break;
      }
      case 'proj-sample': { const sp = sampleProject(); state.projects.push(sp); state.activeProjectId = sp.id; save(true); render(); toast('Örnek proje eklendi'); break; }
      case 'proj-del': {
        if (!confirmBox(`"${p.title}" projesi ve medya dosyaları silinsin mi?`)) return;
        for (const s of p.scenes) await store.deleteMedia(s.mediaId);
        await store.deleteMedia(p.audio.voiceoverId); await store.deleteMedia(p.audio.musicId);
        state.projects = state.projects.filter((x) => x.id !== p.id);
        if (!state.projects.length) state.projects.push(newProject({ scenes: [newScene({ title: 'Sahne 1' })] }));
        state.activeProjectId = state.projects[0].id;
        save(true); render();
        break;
      }
      case 'copy-instructions': await copyText(CHATGPT_INSTRUCTIONS, 'Talimat kopyalandı'); break;
      case 'import-new':
      case 'import-replace': {
        const np = parseScenario($('#jsonInput').value);
        if (a === 'import-new') { state.projects.push(np); state.activeProjectId = np.id; }
        else {
          if (!confirmBox('Bu projenin sahneleri JSON ile değiştirilsin mi? (Yüklenen medya sahne sırasına göre korunur)')) return;
          np.scenes.forEach((s, i) => { const old = p.scenes[i]; if (old?.mediaId) Object.assign(s, { mediaId: old.mediaId, mediaType: old.mediaType, mediaName: old.mediaName }); });
          Object.assign(p, { title: np.title, style: np.style, language: np.language, aspectRatio: np.aspectRatio, targetDuration: np.targetDuration, scenes: np.scenes, youtube: np.youtube });
        }
        save(true); render();
        toast(`✅ ${np.scenes.length} sahne içe aktarıldı (${totalDuration(np.scenes).toFixed(1)} sn)`);
        break;
      }
      case 'copy-all-prompts': await copyText(p.scenes.map((s, i) => buildFlowPrompt(s, p, i)).join('\n\n---\n\n'), `${p.scenes.length} komut kopyalandı`); break;
      case 'copy-prompt': await copyText(buildFlowPrompt(p.scenes[si], p, si), `Sahne ${si + 1} komutu kopyalandı`); break;
      case 'scene-add': p.scenes.push(newScene({ title: `Sahne ${p.scenes.length + 1}` })); save(); render(); break;
      case 'scene-up': p.scenes = moveItem(p.scenes, si, si - 1); save(); render(); break;
      case 'scene-down': p.scenes = moveItem(p.scenes, si, si + 1); save(); render(); break;
      case 'scene-del': {
        if (!confirmBox(`Sahne ${si + 1} silinsin mi?`)) return;
        await store.deleteMedia(p.scenes[si].mediaId);
        p.scenes.splice(si, 1); save(); render();
        break;
      }
      case 'media-remove': {
        const s = p.scenes[si];
        await store.deleteMedia(s.mediaId);
        Object.assign(s, { mediaId: null, mediaType: null, mediaName: '' });
        save(); render();
        break;
      }
      case 'credit-clip': {
        const amt = Number(state.credits.costPerClip) || 0;
        if (!amt) { toast('Önce Kredi sekmesinde "klip başına kredi" girin.'); return; }
        addCredit(amt, `${p.title.slice(0, 30)} – Sahne ${si + 1}`);
        const sum = creditSummary(state.credits, today());
        toast(`🪙 ${amt} kredi işlendi · kalan ${sum.remaining}`);
        break;
      }
      // --- Kurgu
      case 'play': if (!player) return; if (player.playing) player.pause(); else await player.play(); btn.textContent = player.playing ? '⏸ Duraklat' : '▶︎ Oynat'; break;
      case 'reload-player': render(); break;
      case 'srt-download': download(new Blob([buildSRT(buildCaptionCues(p.scenes, { maxWords: p.subtitles.maxWords }))], { type: 'application/x-subrip' }), `${slugify(p.title)}.srt`); break;
      case 'srt-copy': await copyText(buildSRT(buildCaptionCues(p.scenes, { maxWords: p.subtitles.maxWords })), 'SRT kopyalandı'); break;
      case 'mic-record': await toggleMic(btn); break;
      case 'tts-preview': ttsPreview(); break;
      case 'audio-remove': {
        const k = btn.dataset.kind === 'music' ? 'music' : 'voiceover';
        await store.deleteMedia(p.audio[k + 'Id']);
        p.audio[k + 'Id'] = null; p.audio[k + 'Name'] = '';
        save(); render();
        break;
      }
      case 'export': await runExport(); break;
      case 'export-cancel': window.__exportCtrl?.abort(); break;
      case 'export-share': { const x = window.__lastExport; if (x) await shareFile(x.blob, x.name, project().title); break; }
      case 'export-download': { const x = window.__lastExport; if (x) download(x.blob, x.name); break; }
      case 'modal-close': closeModal(); break;
      case 'modal-close-reload': closeModal(); render(); break;
      // --- YouTube
      case 'yt-copy': {
        const y = p.youtube;
        const map = { title: [y.title, 'Başlık'], description: [y.description, 'Açıklama'], hashtags: [y.hashtags.join(' '), 'Hashtagler'], all: [buildYouTubeText(y), 'Tümü'] };
        const [txt, lbl] = map[btn.dataset.what];
        await copyText(txt, `${lbl} kopyalandı`);
        break;
      }
      case 'yt-gen-desc': {
        const body = p.scenes.map((s) => s.narration).filter(Boolean).join(' ');
        p.youtube.description = `${body}\n\n🔔 Subscribe for more!`.trim();
        save(); render();
        break;
      }
      case 'yt-add-shorts': p.youtube.hashtags = normalizeHashtags(['#Shorts', ...p.youtube.hashtags]); save(); render(); break;
      // --- Kredi
      case 'credit-add': {
        const amt = parseFloat($('#crAmount').value);
        if (!Number.isFinite(amt) || amt <= 0) { toast('Geçerli bir miktar girin.'); return; }
        addCredit(amt, $('#crNote').value);
        render();
        break;
      }
      case 'credit-del': state.credits.entries = state.credits.entries.filter((x) => x.id !== btn.dataset.id); save(); render(); break;
      // --- Yedek
      case 'backup-export': {
        const withMedia = $('#bkMedia')?.checked;
        let media = [];
        if (withMedia) {
          toast('Medya ekleniyor…');
          media = (await store.allMedia()).map((m) => ({ id: m.id, name: m.name, type: m.type, createdAt: m.createdAt, data: store.bufToBase64(m.data) }));
        }
        const blob = new Blob([JSON.stringify(makeBackup(state, media), null, 2)], { type: 'application/json' });
        download(blob, `shorts-studio-yedek-${today()}.json`);
        toast(`💾 Yedek hazır (${fmtBytes(blob.size)})`);
        break;
      }
      case 'project-export': {
        const blob = new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' });
        download(blob, `${slugify(p.title)}.json`);
        break;
      }
      case 'persist': { const ok = await store.requestPersist(); toast(ok ? 'Kalıcı depolama verildi' : 'Tarayıcı kalıcı depolamayı onaylamadı'); fillStorageInfo(); break; }
      case 'reset-all': {
        if (!confirmBox('TÜM projeler, takvim, kredi kayıtları ve medya dosyaları silinecek. Emin misiniz?')) return;
        await store.clearMedia();
        state = store.defaultState();
        save(true); render();
        break;
      }
    }
  } catch (err) {
    if (!a.startsWith('import')) console.error(err); // içe aktarma hataları kullanıcıya gösterilir
    const target = $('#importResult');
    if (a.startsWith('import') && target) target.innerHTML = `<div class="warnbox">${h(err.message)}</div>`;
    toast('Hata: ' + err.message, 4000);
  }
});

function addCredit(amount, note) {
  const now = new Date();
  state.credits.entries.push({ id: uid('cr'), date: today(), time: now.toTimeString().slice(0, 5), amount, note: note || '' });
  save(true);
}

$('#modal').addEventListener('cancel', (e) => { if (window.__exportCtrl && !window.__exportCtrl.signal.aborted && $('#exportCanvas')) e.preventDefault(); });

// ---------- başlat ----------
render();
store.requestPersist();
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  // Yeni sürüm yayınlandığında: veriler kaydedilip sayfa bir kez yenilenir (dışa aktarma sürerken beklenir).
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    const go = () => { reloaded = true; save(true); location.reload(); };
    if (window.__exporting) { const iv = setInterval(() => { if (!window.__exporting) { clearInterval(iv); go(); } }, 1000); } else go();
  });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
// Test ve hata ayıklama için
window.__ssp = { get state() { return state; }, project, render, setTab, store };
