// Shorts Studio Pro — saf (DOM içermeyen) iş mantığı.
// Bu dosya hem tarayıcıda hem de Node testlerinde çalışır.

export const APP_VERSION = '1.2.0';

export const CAMERA_MOVES = {
  none: 'Sabit',
  'zoom-in': 'Yakınlaş (Ken Burns)',
  'zoom-out': 'Uzaklaş',
  'pan-left': 'Sola kaydır',
  'pan-right': 'Sağa kaydır',
  'pan-up': 'Yukarı kaydır',
  'pan-down': 'Aşağı kaydır',
};

const CAMERA_PROMPT_EN = {
  none: 'locked-off static camera',
  'zoom-in': 'slow cinematic push-in (dolly in)',
  'zoom-out': 'slow cinematic pull-back (dolly out) revealing the scale',
  'pan-left': 'slow lateral tracking shot moving left',
  'pan-right': 'slow lateral tracking shot moving right',
  'pan-up': 'slow upward tilt / crane up',
  'pan-down': 'slow downward tilt / crane down',
};

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function num(v, fallback) {
  const n = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function str(...vals) {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number') return String(v);
  }
  return '';
}

function normCamera(v) {
  const s = str(v).toLowerCase();
  if (!s) return 'zoom-in';
  if (CAMERA_MOVES[s]) return s;
  if (/(zoom|push|dolly)[ -]?in|yakınlaş|yakinlas/.test(s)) return 'zoom-in';
  if (/(zoom|pull|dolly)[ -]?(out|back)|uzaklaş|uzaklas/.test(s)) return 'zoom-out';
  if (/left|sola/.test(s)) return 'pan-left';
  if (/right|sağa|saga/.test(s)) return 'pan-right';
  if (/up|crane up|tilt up|yukarı|yukari/.test(s)) return 'pan-up';
  if (/down|tilt down|aşağı|asagi/.test(s)) return 'pan-down';
  if (/static|locked|sabit/.test(s)) return 'none';
  return 'zoom-in';
}

export function normalizeHashtags(input) {
  const list = Array.isArray(input) ? input : String(input || '').split(/[\s,]+/);
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    let t = String(raw || '').trim().replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '');
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push('#' + t);
  }
  return out;
}

export function newScene(partial = {}) {
  return {
    id: uid('sc'),
    title: '',
    duration: 8,
    narration: '',
    visual: '',
    onScreenText: '',
    flowPrompt: '',
    camera: 'zoom-in',
    cameraIntensity: 1,
    sfx: '',
    mediaId: null,
    mediaType: null,
    mediaName: '',
    videoStart: 0,
    ...partial,
  };
}

export function newProject(partial = {}) {
  return {
    id: uid('pr'),
    title: 'Yeni proje',
    language: 'en',
    aspectRatio: '9:16',
    targetDuration: 30,
    style: 'cinematic, photorealistic, documentary',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    scenes: [],
    youtube: { title: '', description: '', hashtags: [], tags: [] },
    audio: {
      voiceoverId: null, voiceoverName: '', voiceoverVolume: 1, voiceoverOffset: 0,
      musicId: null, musicName: '', musicVolume: 0.25, musicFadeOut: 2,
      videoAudio: false,
    },
    subtitles: { enabled: true, maxWords: 4, position: 0.72, fontSize: 64, uppercase: false },
    quality: { limitZoom: true, sharpen: 'light' },
    status: 'taslak',
    ...partial,
  };
}

/** ChatGPT'nin döndürdüğü metinden JSON'u çıkarır (``` blokları, ön/son yazılar vb.). */
export function extractJSON(text) {
  if (typeof text !== 'string') throw new Error('Metin bekleniyordu.');
  let t = text.trim().replace(/^﻿/, '');
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  // Akıllı tırnakları düzelt
  t = t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  try {
    return JSON.parse(t);
  } catch (_) {
    const start = t.search(/[[{]/);
    const endObj = t.lastIndexOf('}');
    const endArr = t.lastIndexOf(']');
    const end = Math.max(endObj, endArr);
    if (start >= 0 && end > start) {
      const slice = t.slice(start, end + 1).replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(slice);
    }
    throw new Error('Geçerli JSON bulunamadı. ChatGPT çıktısını eksiksiz yapıştırdığınızdan emin olun.');
  }
}

/** Farklı JSON şekillerini standart proje yapısına dönüştürür. */
export function normalizeScenario(data) {
  if (Array.isArray(data)) data = { scenes: data };
  if (!data || typeof data !== 'object') throw new Error('JSON bir nesne veya sahne listesi olmalı.');
  const root = data.project && typeof data.project === 'object' ? { ...data, ...data.project } : data;
  const rawScenes = root.scenes || root.sahneler || root.shots || root.storyboard || [];
  if (!Array.isArray(rawScenes) || rawScenes.length === 0) {
    throw new Error('JSON içinde "scenes" listesi bulunamadı.');
  }
  const scenes = rawScenes.map((s, i) => {
    s = s || {};
    let duration = num(s.duration ?? s.duration_seconds ?? s.durationSec ?? s.sure ?? s.seconds, NaN);
    if (!Number.isFinite(duration) && s.start != null && s.end != null) duration = num(s.end, 0) - num(s.start, 0);
    if (!Number.isFinite(duration) || duration <= 0) duration = 8;
    return newScene({
      title: str(s.title, s.name, s.baslik, `Sahne ${i + 1}`),
      duration: clamp(Math.round(duration * 10) / 10, 0.5, 60),
      narration: str(s.narration, s.voiceover, s.voice_over, s.vo, s.script, s.anlatim, s.seslendirme),
      visual: str(s.visual, s.visual_description, s.description, s.scene, s.gorsel, s.aciklama),
      onScreenText: str(s.onScreenText, s.on_screen_text, s.text_overlay, s.overlay, s.ekran_yazisi),
      flowPrompt: str(s.flowPrompt, s.flow_prompt, s.video_prompt, s.prompt, s.veo_prompt),
      camera: normCamera(s.camera ?? s.camera_movement ?? s.kamera),
      sfx: str(s.sfx, s.sound, s.audio, s.ses_efekti),
    });
  });
  const yt = root.youtube || root.metadata || {};
  const project = newProject({
    title: str(root.title, root.baslik, yt.title, 'İçe aktarılan proje'),
    language: str(root.language, root.dil, 'en'),
    aspectRatio: str(root.aspectRatio, root.aspect_ratio, root.format, '9:16'),
    style: str(root.style, root.visual_style, root.stil, 'cinematic, photorealistic, documentary'),
    scenes,
  });
  project.targetDuration = Math.round(num(root.targetDuration ?? root.target_duration ?? root.duration, totalDuration(scenes)));
  project.youtube = {
    title: str(yt.title, root.youtubeTitle, project.title),
    description: str(yt.description, root.description),
    hashtags: normalizeHashtags(yt.hashtags || root.hashtags || []),
    tags: (Array.isArray(yt.tags) ? yt.tags : String(yt.tags || '').split(',')).map((x) => String(x).trim()).filter(Boolean),
  };
  return project;
}

export function parseScenario(text) {
  return normalizeScenario(extractJSON(text));
}

export function totalDuration(scenes) {
  return Math.round(scenes.reduce((a, s) => a + (Number(s.duration) || 0), 0) * 1000) / 1000;
}

export function sceneStarts(scenes) {
  const starts = [];
  let t = 0;
  for (const s of scenes) {
    starts.push(t);
    t += Number(s.duration) || 0;
  }
  return starts;
}

export function sceneAtTime(scenes, t) {
  let start = 0;
  for (let i = 0; i < scenes.length; i++) {
    const d = Number(scenes[i].duration) || 0;
    if (t < start + d || i === scenes.length - 1) {
      return { index: i, scene: scenes[i], local: clamp(t - start, 0, d), start, progress: d ? clamp((t - start) / d, 0, 1) : 0 };
    }
    start += d;
  }
  return null;
}

export function moveItem(arr, from, to) {
  const a = arr.slice();
  if (from < 0 || from >= a.length || to < 0 || to >= a.length) return a;
  const [x] = a.splice(from, 1);
  a.splice(to, 0, x);
  return a;
}

const easeInOut = (p) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);

/** Ken Burns kamera hareketi: p=0..1 → ölçek ve kaydırma (kare boyutunun oranı olarak). */
export function cameraTransform(move, p, intensity = 1) {
  const e = easeInOut(clamp(p, 0, 1));
  const k = clamp(Number(intensity) || 1, 0, 3);
  const zoom = 0.18 * k;
  const pan = 0.08 * k;
  switch (move) {
    case 'zoom-in': return { scale: 1 + zoom * e, dx: 0, dy: 0 };
    case 'zoom-out': return { scale: 1 + zoom * (1 - e), dx: 0, dy: 0 };
    case 'pan-left': return { scale: 1 + pan * 2.2, dx: pan * (1 - 2 * e), dy: 0 };
    case 'pan-right': return { scale: 1 + pan * 2.2, dx: -pan * (1 - 2 * e), dy: 0 };
    case 'pan-up': return { scale: 1 + pan * 2.2, dx: 0, dy: pan * (1 - 2 * e) };
    case 'pan-down': return { scale: 1 + pan * 2.2, dx: 0, dy: -pan * (1 - 2 * e) };
    default: return { scale: 1, dx: 0, dy: 0 };
  }
}

/** Kamera hareketinin ulaşacağı en büyük ölçek. */
export function maxCameraScale(move, intensity = 1) {
  if (!move || move === 'none') return 1;
  let m = 1;
  for (const p of [0, 0.5, 1]) m = Math.max(m, cameraTransform(move, p, intensity).scale);
  return m;
}

/** Dışa aktarma ön ayarları (gerçek piksel boyutları ve hedef bit hızları, Mbps). */
export const EXPORT_PRESETS = {
  720: { w: 720, h: 1280, label: '720p (720 × 1280)', bitrates: [6, 8, 10], defaultBitrate: 8 },
  1080: { w: 1080, h: 1920, label: '1080p (1080 × 1920)', bitrates: [12, 14, 16], defaultBitrate: 14 },
};

/**
 * Görselin belirli bir çıkış boyutu için yeterli olup olmadığını hesaplar.
 * upscale > 1 ise kaynak pikseller büyütülür (bulanıklık riski).
 */
export function imageQualityInfo(srcW, srcH, outW = 1080, outH = 1920, move = 'zoom-in', intensity = 1) {
  if (!srcW || !srcH) return null;
  const cover = Math.max(outW / srcW, outH / srcH);
  const upscale = cover * maxCameraScale(move, intensity);
  return { cover, upscale, ok: upscale <= 1.05, level: upscale <= 1.05 ? 'ok' : upscale <= 1.3 ? 'warn' : 'bad' };
}

/**
 * Netlik koruması: kaynak çözünürlüğü yetmiyorsa kamera şiddetini, görüntü büyütülmeyecek
 * (veya en az büyütülecek) seviyeye düşürür. Hareketin tamamen kaybolmaması için alt sınır vardır.
 */
export function effectiveIntensity(move, intensity, srcW, srcH, outW, outH, limit = true, floor = 0.25) {
  const k = Number(intensity ?? 1);
  if (!limit || !srcW || !srcH || !move || move === 'none') return k;
  const cover = Math.max(outW / srcW, outH / srcH);
  const allowedScale = 1 / cover; // kaynak piksel / çıkış pikseli
  if (maxCameraScale(move, k) <= allowedScale) return k;
  // ikili arama: maxCameraScale(move, x) <= allowedScale olan en büyük x
  let lo = 0, hi = k;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (maxCameraScale(move, mid) <= allowedScale) lo = mid; else hi = mid;
  }
  return Math.max(Math.min(floor, k), lo);
}

/** Ölçülen video bit hızı (Mbps). */
export function measuredMbps(bytes, seconds) {
  return seconds > 0 ? (bytes * 8) / seconds / 1e6 : 0;
}

/** Görseli kareyi dolduracak şekilde (cover) yerleştirir. */
export function coverRect(srcW, srcH, dstW, dstH) {
  const s = Math.max(dstW / srcW, dstH / srcH);
  const w = srcW * s;
  const h = srcH * s;
  return { x: (dstW - w) / 2, y: (dstH - h) / 2, w, h };
}

export function buildFlowPrompt(scene, project = {}, index = 0) {
  const style = str(project.style, 'cinematic, photorealistic, documentary');
  const parts = [];
  const ar = str(project.aspectRatio, '9:16');
  const vertical = ar === '9:16' ? 'Vertical 9:16 format' : `${ar} format`;
  parts.push(`${vertical}, ${style}.`);
  if (scene.flowPrompt) parts.push(scene.flowPrompt.replace(/\s+$/, '').replace(/([^.!?])$/, '$1.'));
  else if (scene.visual) parts.push(scene.visual.replace(/([^.!?])$/, '$1.'));
  parts.push(`Camera: ${CAMERA_PROMPT_EN[scene.camera] || CAMERA_PROMPT_EN['zoom-in']}.`);
  const dur = Math.min(8, Math.max(4, Math.round(Number(scene.duration) || 8)));
  parts.push(`Shot length about ${dur} seconds, single continuous shot.`);
  parts.push('Lighting: dramatic, volumetric, high dynamic range. Ultra-detailed, 4K, film grain, shallow depth of field.');
  if (scene.sfx) parts.push(`Audio: ${scene.sfx.replace(/([^.!?])$/, '$1.')}`);
  parts.push('No on-screen text, no subtitles, no captions, no logos, no watermark.');
  return `Scene ${index + 1}${scene.title ? ` — ${scene.title}` : ''}\n${parts.join(' ')}`;
}

/** Anlatımı kısa altyazı parçalarına böler ve zamanlarını sahne süresine orantılı dağıtır. */
export function buildCaptionCues(scenes, opts = {}) {
  const maxWords = clamp(Math.round(opts.maxWords || 4), 1, 12);
  const pad = opts.pad ?? 0.15;
  const cues = [];
  let start = 0;
  for (const s of scenes) {
    const d = Number(s.duration) || 0;
    const words = String(s.narration || '').trim().split(/\s+/).filter(Boolean);
    if (words.length && d > 0) {
      const chunks = [];
      let cur = [];
      for (const w of words) {
        cur.push(w);
        if (cur.length >= maxWords || /[.!?…]$/.test(w) || (/[,;:]$/.test(w) && cur.length >= 2)) {
          chunks.push(cur.join(' '));
          cur = [];
        }
      }
      if (cur.length) chunks.push(cur.join(' '));
      const winStart = start + Math.min(pad, d / 4);
      const winEnd = start + d - Math.min(pad, d / 4);
      const total = chunks.reduce((a, c) => a + c.length + 4, 0);
      let t = winStart;
      chunks.forEach((c, i) => {
        const len = ((c.length + 4) / total) * (winEnd - winStart);
        const end = i === chunks.length - 1 ? winEnd : t + len;
        cues.push({ start: round3(t), end: round3(end), text: c });
        t = end;
      });
    }
    start += d;
  }
  return cues;
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

export function formatSrtTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
}

export function buildSRT(cues) {
  return cues
    .map((c, i) => `${i + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}\n${c.text}\n`)
    .join('\n');
}

export function cueAtTime(cues, t) {
  for (const c of cues) if (t >= c.start && t < c.end) return c;
  return null;
}

export function toISODate(d) {
  const x = new Date(d);
  const p = (n) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}

export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return toISODate(dt);
}

export const DEFAULT_IDEAS = [
  'What If Every Human Suddenly Disappeared?',
  'What If the Moon Disappeared?',
  'What If Earth Stopped Spinning for One Second?',
  'What If You Fell Into a Black Hole?',
  'What If the Sun Went Out for 24 Hours?',
  'What If Oxygen Doubled Overnight?',
  'What If Antarctica Melted Completely?',
  'What If We Found Life on Europa?',
  'What If Gravity Reversed for 5 Seconds?',
  'What If the Internet Shut Down Forever?',
  'What If a Rogue Planet Passed Earth?',
  'What If Humans Could Hibernate?',
  'What If Earth Had Rings Like Saturn?',
  'What If the Oceans Disappeared?',
  'What If Mars Were Terraformed?',
];

/** 30 günlük (veya N günlük) yayın takvimi oluşturur. */
export function generateCalendar({ startDate, days = 30, ideas = DEFAULT_IDEAS, time = '18:00', perDay = 1 } = {}) {
  const start = startDate || toISODate(new Date());
  const list = (ideas || []).map((x) => String(x).trim()).filter(Boolean);
  const out = [];
  let k = 0;
  for (let i = 0; i < days; i++) {
    for (let j = 0; j < perDay; j++) {
      out.push({
        id: uid('cal'),
        date: addDays(start, i),
        time,
        title: list.length ? list[k % list.length] : `Shorts #${k + 1}`,
        status: 'fikir',
        projectId: null,
        note: '',
      });
      k++;
    }
  }
  return out;
}

export const CAL_STATUSES = {
  fikir: 'Fikir',
  senaryo: 'Senaryo hazır',
  uretim: 'Üretimde',
  kurgu: 'Kurguda',
  hazir: 'Yayına hazır',
  yayinda: 'Yayınlandı',
};

export function validateYouTube(meta = {}) {
  const w = [];
  const title = meta.title || '';
  const desc = meta.description || '';
  const tags = meta.hashtags || [];
  if (!title.trim()) w.push('Başlık boş.');
  if (title.length > 100) w.push(`Başlık ${title.length} karakter; YouTube sınırı 100.`);
  if (/[<>]/.test(title) || /[<>]/.test(desc)) w.push('Başlık ve açıklamada < veya > kullanılamaz.');
  if (desc.length > 5000) w.push(`Açıklama ${desc.length} karakter; YouTube sınırı 5000.`);
  if (tags.length > 15) w.push(`${tags.length} hashtag var; 15'i aşarsa YouTube tüm hashtagleri yok sayar.`);
  if (!tags.some((t) => t.toLowerCase() === '#shorts')) w.push('İpucu: #Shorts hashtagi eklenebilir.');
  return w;
}

export function buildYouTubeText(meta = {}) {
  const tags = (meta.hashtags || []).join(' ');
  return `${meta.title || ''}\n\n${meta.description || ''}${tags ? `\n\n${tags}` : ''}`.trim();
}

/** Kredi özeti: belirli bir gün için harcanan/kalan. */
export function creditSummary(credits, dateISO) {
  const limit = Number(credits?.dailyLimit) || 0;
  const entries = (credits?.entries || []).filter((e) => e.date === dateISO);
  const used = entries.reduce((a, e) => a + (Number(e.amount) || 0), 0);
  return { limit, used, remaining: limit - used, entries, over: limit > 0 && used > limit };
}

export function creditHistory(credits, endISO, days = 7) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(endISO, -i);
    out.push({ date: d, used: creditSummary(credits, d).used });
  }
  return out;
}

export const BACKUP_KIND = 'shorts-studio-pro-backup';

export function makeBackup(state, media = []) {
  return {
    kind: BACKUP_KIND,
    version: 1,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    state,
    media,
  };
}

export function readBackup(obj) {
  if (!obj || obj.kind !== BACKUP_KIND || !obj.state) throw new Error('Bu dosya bir Shorts Studio Pro yedeği değil.');
  const s = obj.state;
  if (!Array.isArray(s.projects)) throw new Error('Yedekte proje listesi bulunamadı.');
  return { state: s, media: Array.isArray(obj.media) ? obj.media : [] };
}

export function formatTime(sec) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = (s - m * 60).toFixed(1).padStart(4, '0');
  return `${m}:${r}`;
}

export function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function slugify(s) {
  return String(s || 'proje')
    .toLowerCase()
    .replace(/[ğ]/g, 'g').replace(/[ü]/g, 'u').replace(/[ş]/g, 's').replace(/[ı]/g, 'i').replace(/[ö]/g, 'o').replace(/[ç]/g, 'c')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'proje';
}

export const CHATGPT_INSTRUCTIONS = `Aşağıdaki formatta SADECE geçerli JSON döndür (açıklama yazma):
{
  "title": "Video başlığı",
  "language": "en",
  "aspectRatio": "9:16",
  "targetDuration": 31,
  "style": "cinematic, photorealistic, sci-fi documentary",
  "scenes": [
    {
      "title": "Sahne adı",
      "duration": 8,
      "narration": "İngilizce anlatım metni (sahne başına en fazla ~20 kelime)",
      "visual": "Sahnenin görsel tarifi (İngilizce)",
      "flowPrompt": "Google Flow / Veo için ayrıntılı İngilizce video komutu",
      "camera": "zoom-in | zoom-out | pan-left | pan-right | pan-up | pan-down | none",
      "onScreenText": "Ekranda kısa yazı (isteğe bağlı)",
      "sfx": "Ortam sesleri (isteğe bağlı)"
    }
  ],
  "youtube": {
    "title": "YouTube başlığı (en fazla 100 karakter)",
    "description": "Açıklama",
    "hashtags": ["#Shorts", "#WhatIf"]
  }
}`;

/** İlk örnek proje: What If Every Human Suddenly Disappeared? */
export const SAMPLE_SCENARIO = {
    title: 'What If Every Human Suddenly Disappeared?',
    language: 'en',
    aspectRatio: '9:16',
    targetDuration: 31.5,
    style: 'cinematic, photorealistic, sci-fi documentary, moody color grade',
    scenes: [
      {
        title: 'The Vanishing',
        duration: 7,
        narration: 'What if, in a single heartbeat, every human on Earth simply vanished?',
        visual: 'Empty Times Square at dusk, giant billboards still glowing, abandoned cars frozen mid-street, loose papers drifting in the wind, no people anywhere.',
        flowPrompt: 'An eerily empty Times Square at dusk. Giant digital billboards still glow and flicker, abandoned yellow taxis and cars sit frozen mid-intersection with doors open, newspapers drift across the asphalt in the wind. Not a single person anywhere. Cold blue hour light mixed with neon reflections on wet pavement.',
        camera: 'zoom-in',
        onScreenText: 'DAY 0',
        sfx: 'distant wind, buzzing neon signs, a car alarm fading out',
      },
      {
        title: 'Lights Out',
        duration: 8,
        narration: 'Within hours, power plants fail. For the first time in a century, the cities go dark.',
        visual: 'Aerial night view of a megacity, lights blinking out block by block until only moonlight remains.',
        flowPrompt: 'High aerial night shot over a vast megacity skyline. City lights shut off block by block in waves, spreading outward until the whole city is dark and only cold moonlight outlines the skyscrapers. Clouds drift slowly overhead.',
        camera: 'zoom-out',
        onScreenText: '48 HOURS',
        sfx: 'deep electrical hum powering down, then silence',
      },
      {
        title: 'Nature Returns',
        duration: 8,
        narration: 'Within years, nature takes back the streets. Roots crack the asphalt, and wolves roam silent highways.',
        visual: 'Overgrown multi-lane highway, rusted cars covered in vines, trees breaking through asphalt, a grey wolf walking between the cars.',
        flowPrompt: 'A wide multi-lane city highway overgrown with wild grass and young trees breaking through cracked asphalt. Rusted abandoned cars are wrapped in vines. A lone grey wolf walks calmly between the cars toward the camera. Golden morning light, mist, birds flying.',
        camera: 'pan-right',
        onScreenText: '20 YEARS',
        sfx: 'birdsong, rustling leaves, soft wolf footsteps',
      },
      {
        title: 'Our Last Footprint',
        duration: 8.5,
        narration: 'In a thousand years, our cities are forests. The last proof we ever existed... waits on the Moon.',
        visual: 'Forest covering the skeletal ruins of skyscrapers, camera rises to the Moon where an old flag and astronaut footprints remain.',
        flowPrompt: 'Dense forest swallowing the skeletal, moss-covered ruins of skyscrapers. The camera rises above the canopy into the night sky toward a bright full Moon, then a close view of the lunar surface: astronaut bootprints and a faded flag, untouched and silent, Earth glowing in the black sky behind.',
        camera: 'pan-up',
        onScreenText: '1,000 YEARS',
        sfx: 'swelling cinematic drone, then total silence',
      },
    ],
    youtube: {
      title: 'What If Every Human Suddenly Disappeared? 🌍',
      description:
        'What would happen to Earth if every human vanished in an instant? From dark cities to wolves on highways — here is what the planet would look like after us.\n\nSubscribe for more "What If" sci-fi documentaries.',
      hashtags: ['#Shorts', '#WhatIf', '#SciFi', '#Earth', '#Documentary', '#Space', '#Science'],
    },
};

export function sampleProject() {
  return normalizeScenario(JSON.parse(JSON.stringify(SAMPLE_SCENARIO)));
}
