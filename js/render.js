// Canvas tabanlı sahne birleştirici, önizleme ve dışa aktarma.
import { sceneAtTime, cameraTransform, coverRect, buildCaptionCues, cueAtTime, totalDuration, maxCameraScale, effectiveIntensity } from './core.js';
import { mediaURL, getMedia } from './store.js';
import { resampleLanczos, unsharpMask, DEFAULT_SHARPEN } from './imageproc.js';

const HUES = [218, 265, 150, 25, 330, 190];

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** iOS Safari, kullanılmayan canvas belleğini ancak boyutu sıfırlanınca hemen bırakır. */
export function releaseCanvas(c) {
  if (c && c.width !== undefined) { c.width = 0; c.height = 0; }
}

// ---------- Görsel hazırlama: yüksek kaliteli yeniden örnekleme + netleştirme ----------
const MAX_UPSCALE = 2.0;          // kaynağı en fazla 2 kat büyüt
const MAX_PREP_PIXELS = 4_500_000; // hazırlanan görsel başına üst sınır (~18 MB RGBA) — iPhone belleği için
const CACHE_LIMIT_BYTES = 160 * 1024 * 1024;
const imageCache = new Map(); // anahtar -> { canvas, w, h, bytes }
let cacheBytes = 0;

export function clearImageCache() {
  for (const v of imageCache.values()) releaseCanvas(v.canvas);
  imageCache.clear();
  cacheBytes = 0;
}
function cachePut(key, val) {
  imageCache.set(key, val);
  cacheBytes += val.bytes;
  for (const [k, v] of imageCache) {
    if (cacheBytes <= CACHE_LIMIT_BYTES || k === key) break;
    releaseCanvas(v.canvas);
    imageCache.delete(k);
    cacheBytes -= v.bytes;
  }
}

let worker = null;
let workerBroken = false;
let jobSeq = 0;
const pending = new Map();
function getWorker() {
  if (worker || workerBroken || typeof Worker === 'undefined') return worker;
  try {
    worker = new Worker(new URL('./imageworker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const job = pending.get(e.data.id);
      if (!job) return;
      pending.delete(e.data.id);
      if (e.data.error) job.reject(new Error(e.data.error));
      else job.resolve({ width: e.data.width, height: e.data.height, data: new Uint8ClampedArray(e.data.buffer) });
    };
    worker.onerror = () => {
      workerBroken = true;
      for (const j of pending.values()) j.reject(new Error('worker'));
      pending.clear();
      try { worker.terminate(); } catch (_) {}
      worker = null;
    };
  } catch (_) {
    workerBroken = true;
    worker = null;
  }
  return worker;
}
function processInline(img, tw, th, level) {
  let out = img;
  if (tw !== img.width || th !== img.height) out = resampleLanczos(out, tw, th);
  if (level && level !== 'off') out = unsharpMask(out, level);
  return out;
}
/** Piksel işlemeyi arka planda yapar; worker yoksa/çalışmazsa ana iş parçacığında yapar. */
export async function processPixels(img, tw, th, level) {
  const w = getWorker();
  if (!w) return processInline(img, tw, th, level);
  const copy = new Uint8ClampedArray(img.data); // yedek için asıl veri korunur
  try {
    return await new Promise((resolve, reject) => {
      const id = ++jobSeq;
      pending.set(id, { resolve, reject });
      w.postMessage({ id, width: img.width, height: img.height, buffer: copy.buffer, tw, th, level }, [copy.buffer]);
    });
  } catch (_) {
    return processInline(img, tw, th, level);
  }
}

/** Hazırlanacak boyutu hesaplar (saf fonksiyon). */
export function prepTarget(sw, sh, outW, outH, maxScale) {
  const cover = Math.max(outW / sw, outH / sh);
  let f = Math.min(MAX_UPSCALE, cover * Math.max(1, maxScale));
  let tw = Math.max(1, Math.round(sw * f));
  let th = Math.max(1, Math.round(sh * f));
  if (tw * th > MAX_PREP_PIXELS) {
    const k = Math.sqrt(MAX_PREP_PIXELS / (tw * th));
    tw = Math.round(tw * k); th = Math.round(th * k); f *= k;
  }
  return { tw, th, factor: f };
}

/**
 * Görseli çıkış boyutuna göre bir kez hazırlar:
 * 1) Çok büyük kaynaklar önce tarayıcıda yarılanarak küçültülür (bellek için),
 * 2) son boyuta Lanczos-3 ile yeniden örneklenir (büyütmede halka bastırmalı),
 * 3) seçilen seviyede netleştirilir (yalnızca parlaklık, eşikli, hale sınırlı).
 * Orijinal dosya ve orijinal görüntü verisi değiştirilmez; sonuç yeni bir canvas'tır.
 */
export async function prepareImageHQ(img, { outW, outH, maxScale = 1, level = DEFAULT_SHARPEN, key = '' } = {}) {
  const sw = img.naturalWidth || img.width;
  const sh = img.naturalHeight || img.height;
  const { tw, th, factor } = prepTarget(sw, sh, outW, outH, maxScale);
  if ((!level || level === 'off') && Math.abs(factor - 1) < 0.04) return { el: img, w: sw, h: sh, prepared: false, cached: false };
  const cacheKey = key ? `${key}|${tw}x${th}|${level}` : '';
  if (cacheKey && imageCache.has(cacheKey)) {
    const c = imageCache.get(cacheKey);
    imageCache.delete(cacheKey); imageCache.set(cacheKey, c); // LRU
    return { el: c.canvas, w: c.w, h: c.h, prepared: true, cached: true };
  }
  // 1) büyük kaynakları yarılayarak indir (yalnızca hedef boyutun en az 2 katıysa)
  let src = img, cw = sw, ch = sh, tmp = null;
  while (cw / 2 >= tw && ch / 2 >= th) {
    const c = makeCanvas(Math.round(cw / 2), Math.round(ch / 2));
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, c.width, c.height);
    if (tmp) releaseCanvas(tmp);
    tmp = c; src = c; cw = c.width; ch = c.height;
  }
  // 2) piksel verisini al
  let pixels;
  if (src === img) {
    const c = makeCanvas(sw, sh);
    c.getContext('2d').drawImage(img, 0, 0);
    pixels = c.getContext('2d').getImageData(0, 0, sw, sh);
    releaseCanvas(c);
  } else {
    pixels = src.getContext('2d').getImageData(0, 0, cw, ch);
  }
  if (tmp) releaseCanvas(tmp);
  // 3) yeniden örnekle + netleştir
  const res = await processPixels({ width: pixels.width, height: pixels.height, data: pixels.data }, tw, th, level);
  const out = makeCanvas(res.width, res.height);
  out.getContext('2d').putImageData(new ImageData(res.data, res.width, res.height), 0, 0);
  if (cacheKey) cachePut(cacheKey, { canvas: out, w: res.width, h: res.height, bytes: res.width * res.height * 4 });
  return { el: out, w: res.width, h: res.height, prepared: true, cached: !!cacheKey };
}

/** Tarayıcının video dışa aktarma yeteneklerini algılar (hiçbir şeyi varsaymaz). */
export function detectCapabilities() {
  const w = typeof window !== 'undefined' ? window : {};
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  const MR = w.MediaRecorder;
  const mimes = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const supported = MR && MR.isTypeSupported ? mimes.filter((m) => { try { return MR.isTypeSupported(m); } catch (_) { return false; } }) : [];
  return {
    canvasCaptureStream: !!(canvas && canvas.captureStream),
    mediaRecorder: !!MR,
    mediaRecorderMimes: supported,
    mp4Recording: supported.some((m) => m.startsWith('video/mp4')),
    webCodecsVideoEncoder: typeof w.VideoEncoder === 'function',
    webCodecsAudioEncoder: typeof w.AudioEncoder === 'function',
    sharedArrayBuffer: typeof w.SharedArrayBuffer === 'function',
    crossOriginIsolated: !!w.crossOriginIsolated,
    webAudio: !!(w.AudioContext || w.webkitAudioContext),
    speechSynthesis: !!w.speechSynthesis,
    getUserMedia: !!(w.navigator && w.navigator.mediaDevices && w.navigator.mediaDevices.getUserMedia),
    webShareFiles: !!(w.navigator && w.navigator.canShare),
    clipboard: !!(w.navigator && w.navigator.clipboard && w.navigator.clipboard.writeText),
    indexedDB: !!w.indexedDB,
    serviceWorker: !!(w.navigator && 'serviceWorker' in w.navigator),
  };
}

export function pickRecorderMime() {
  const caps = detectCapabilities();
  return caps.mediaRecorderMimes[0] || '';
}

export function newAudioContext() {
  const AC = window.AudioContext || window.webkitAudioContext;
  return AC ? new AC() : null;
}

function decode(ctx, buf) {
  return new Promise((resolve, reject) => {
    // Eski Safari geri çağırma (callback) sürümünü de destekle
    const p = ctx.decodeAudioData(buf, resolve, reject);
    if (p && p.then) p.then(resolve, reject);
  });
}

/** Seslendirme + müzik karışımı (Web Audio). */
export class AudioMixer {
  constructor(ctx) {
    this.ctx = ctx;
    this.voice = null;
    this.music = null;
    this.nodes = [];
    this.output = ctx.destination;
  }
  async load(project) {
    const a = project.audio || {};
    const get = async (id) => {
      if (!id) return null;
      const m = await getMedia(id);
      if (!m) return null;
      try { return await decode(this.ctx, m.data.slice(0)); } catch (e) { console.warn('Ses çözülemedi', e); return null; }
    };
    this.voice = await get(a.voiceoverId);
    this.music = await get(a.musicId);
    this.settings = a;
    return { voice: !!this.voice, music: !!this.music };
  }
  get hasAudio() { return !!(this.voice || this.music); }
  start(from, duration) {
    this.stop();
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.05;
    const a = this.settings || {};
    if (this.voice) {
      const off = Number(a.voiceoverOffset) || 0;
      const src = ctx.createBufferSource();
      src.buffer = this.voice;
      const g = ctx.createGain();
      g.gain.value = Number(a.voiceoverVolume ?? 1);
      src.connect(g).connect(this.output);
      const when = now + Math.max(0, off - from);
      const bufOff = Math.max(0, from - off);
      if (bufOff < this.voice.duration) {
        src.start(when, bufOff);
        src.stop(now + Math.max(0, duration - from));
        this.nodes.push(src);
      }
    }
    if (this.music) {
      const src = ctx.createBufferSource();
      src.buffer = this.music;
      src.loop = true;
      const g = ctx.createGain();
      const vol = Number(a.musicVolume ?? 0.25);
      const fade = Math.max(0, Number(a.musicFadeOut) || 0);
      const endAt = now + Math.max(0, duration - from);
      g.gain.setValueAtTime(vol, now);
      if (fade > 0) {
        const fs = Math.max(now, endAt - fade);
        g.gain.setValueAtTime(vol, fs);
        g.gain.linearRampToValueAtTime(0.0001, endAt);
      }
      src.connect(g).connect(this.output);
      src.start(now, from % this.music.duration);
      src.stop(endAt);
      this.nodes.push(src);
    }
    return now;
  }
  stop() {
    for (const n of this.nodes) { try { n.stop(); } catch (_) {} try { n.disconnect(); } catch (_) {} }
    this.nodes = [];
  }
}

/** Sahneleri bir canvas üzerine çizer. */
export class Composer {
  constructor(canvas, project, opts = {}) {
    this.canvas = canvas;
    this.maxPrepScale = opts.maxPrepScale || 1.4;
    this.ctx = canvas.getContext('2d');
    this.project = project;
    this.media = new Map(); // sceneId -> {type, el}
    this.cues = [];
    this.onNeedRedraw = null;
  }

  setProject(project) {
    this.project = project;
    this.cues = buildCaptionCues(project.scenes, { maxWords: project.subtitles?.maxWords || 4 });
  }

  get duration() { return totalDuration(this.project.scenes); }

  async load() {
    this.setProject(this.project);
    // Görseller sırayla işlenir (iPhone'da bellek tepe değerini düşük tutar)
    let chain = Promise.resolve();
    const seq = (fn) => (chain = chain.then(fn, fn));
    const jobs = this.project.scenes.map(async (s) => {
      if (!s.mediaId) return;
      const url = await mediaURL(s.mediaId);
      if (!url) return;
      if (s.mediaType === 'video') {
        const v = document.createElement('video');
        v.muted = true;
        v.playsInline = true;
        v.setAttribute('playsinline', '');
        v.setAttribute('webkit-playsinline', '');
        v.preload = 'auto';
        v.crossOrigin = 'anonymous';
        v.src = url;
        await new Promise((res) => {
          const done = () => res();
          v.addEventListener('loadeddata', done, { once: true });
          v.addEventListener('error', done, { once: true });
          setTimeout(done, 8000);
          v.load();
        });
        v.addEventListener('seeked', () => this.onNeedRedraw && this.onNeedRedraw());
        if (this.destroyed) { v.removeAttribute('src'); v.load(); return; }
        this.media.set(s.id, { type: 'video', el: v });
      } else {
        await seq(() => this.loadImage(s, url));
      }
    });
    await Promise.all(jobs);
    await chain;
  }

  async loadImage(s, url) {
    {
      {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        try { await img.decode(); } catch (_) { await new Promise((r) => { img.onload = r; img.onerror = r; }); }
        const srcW = img.naturalWidth, srcH = img.naturalHeight;
        if (!srcW || !srcH) return;
        const W = this.canvas.width, H = this.canvas.height;
        const limit = this.project.quality?.limitZoom !== false;
        const k = effectiveIntensity(s.camera, s.cameraIntensity ?? 1, srcW, srcH, W, H, limit);
        const maxScale = Math.min(maxCameraScale(s.camera, k), this.maxPrepScale);
        const level = this.project.quality?.sharpen || DEFAULT_SHARPEN;
        let prep;
        try {
          prep = await prepareImageHQ(img, { outW: W, outH: H, maxScale, level, key: s.mediaId });
        } catch (e) {
          console.warn('Görsel hazırlanamadı, orijinal kullanılıyor', e);
          prep = { el: img, w: srcW, h: srcH, prepared: false, cached: false };
        }
        if (prep.prepared) img.removeAttribute('src');
        if (this.destroyed) { if (prep.prepared && !prep.cached) releaseCanvas(prep.el); return; }
        this.media.set(s.id, { type: 'image', el: prep.el, srcW, srcH, w: prep.w, h: prep.h, prepared: prep.prepared, cached: prep.cached });
      }
    }
  }

  /** Yaklaşık görüntü belleği (bayt): canvas + hazırlanmış görseller + video kareleri. */
  memoryEstimate() {
    let b = this.canvas.width * this.canvas.height * 4;
    for (const m of this.media.values()) {
      if (m.type === 'image') b += m.w * m.h * 4;
      else b += (m.el.videoWidth || 1080) * (m.el.videoHeight || 1920) * 4 * 3; // birkaç çözülmüş kare
    }
    return b;
  }

  videoElements() {
    return [...this.media.values()].filter((m) => m.type === 'video').map((m) => m.el);
  }

  syncVideos(t, playing) {
    const cur = sceneAtTime(this.project.scenes, t);
    for (const [sid, m] of this.media) {
      if (m.type !== 'video') continue;
      const v = m.el;
      if (!cur || cur.scene.id !== sid) {
        if (!v.paused) v.pause();
        continue;
      }
      const vd = v.duration && Number.isFinite(v.duration) ? v.duration : 0;
      const startAt = Number(cur.scene.videoStart) || 0;
      let target = startAt + cur.local;
      if (vd && target >= vd - 0.05) target = vd > startAt ? startAt + ((target - startAt) % Math.max(0.1, vd - startAt)) : Math.max(0, vd - 0.1);
      if (playing) {
        if (v.paused) {
          v.currentTime = target;
          const p = v.play();
          if (p && p.catch) p.catch(() => {});
        } else if (Math.abs(v.currentTime - target) > 0.35) {
          v.currentTime = target;
        }
      } else {
        if (!v.paused) v.pause();
        if (Math.abs(v.currentTime - target) > 0.04) v.currentTime = target;
      }
    }
  }

  pauseAll() {
    for (const v of this.videoElements()) if (!v.paused) v.pause();
  }

  draw(t) {
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    const scenes = this.project.scenes;
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (!scenes.length) {
      this.drawCenteredText('Sahne yok', W / 2, H / 2, W * 0.06, '#9aa4b2');
      ctx.restore();
      return;
    }
    const cur = sceneAtTime(scenes, Math.min(t, this.duration - 0.0001));
    const s = cur.scene;
    const m = this.media.get(s.id);
    const limit = this.project.quality?.limitZoom !== false;
    const k = m && m.type === 'image' ? effectiveIntensity(s.camera, s.cameraIntensity ?? 1, m.srcW, m.srcH, W, H, limit) : s.cameraIntensity;
    const cam = cameraTransform(s.camera, cur.progress, k);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    ctx.save();
    ctx.translate(W / 2 + cam.dx * W, H / 2 + cam.dy * H);
    ctx.scale(cam.scale, cam.scale);
    ctx.translate(-W / 2, -H / 2);
    let drawn = false;
    if (m) {
      const el = m.el;
      const sw = m.type === 'video' ? el.videoWidth : m.w;
      const sh = m.type === 'video' ? el.videoHeight : m.h;
      if (sw && sh && (m.type !== 'video' || el.readyState >= 2)) {
        const r = coverRect(sw, sh, W, H);
        try { ctx.drawImage(el, r.x, r.y, r.w, r.h); drawn = true; } catch (_) {}
      }
    }
    if (!drawn) this.drawPlaceholder(cur.index, s, W, H);
    ctx.restore();

    // Sinematik vinyet
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(0,0,0,0.45)');
    g.addColorStop(0.22, 'rgba(0,0,0,0)');
    g.addColorStop(0.6, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    if (s.onScreenText) {
      const a = Math.min(1, cur.local / 0.4);
      ctx.globalAlpha = a;
      this.drawCenteredText(s.onScreenText, W / 2, H * 0.14, W * 0.075, '#ffffff', { letterSpacing: true });
      ctx.globalAlpha = 1;
    }

    const sub = this.project.subtitles || {};
    if (sub.enabled !== false) {
      const cue = cueAtTime(this.cues, t);
      if (cue) {
        const text = sub.uppercase ? cue.text.toUpperCase() : cue.text;
        const fs = (Number(sub.fontSize) || 64) * (W / 1080);
        this.drawCaption(text, W / 2, H * (Number(sub.position) || 0.72), fs, W * 0.86);
      }
    }

    // Sahne geçişi: kısa karartma
    const fadeIn = cur.index > 0 ? Math.max(0, 1 - cur.local / 0.25) : Math.max(0, 1 - cur.local / 0.4);
    const remaining = this.duration - t;
    const fadeOut = remaining < 0.5 ? 1 - remaining / 0.5 : 0;
    const dark = Math.max(fadeIn, fadeOut);
    if (dark > 0) {
      ctx.fillStyle = `rgba(0,0,0,${Math.min(1, dark)})`;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }

  drawPlaceholder(i, s, W, H) {
    const ctx = this.ctx;
    const hue = HUES[i % HUES.length];
    const g = ctx.createRadialGradient(W * 0.5, H * 0.38, W * 0.05, W * 0.5, H * 0.5, H * 0.75);
    g.addColorStop(0, `hsl(${hue} 55% 32%)`);
    g.addColorStop(0.55, `hsl(${hue} 60% 12%)`);
    g.addColorStop(1, `hsl(${hue} 70% 4%)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // Yıldızlar (sabit tohumlu)
    let seed = (i + 1) * 9301;
    const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    for (let k = 0; k < 90; k++) {
      const r = rnd() * 2.2 * (W / 1080) + 0.4;
      ctx.beginPath();
      ctx.arc(rnd() * W, rnd() * H, r, 0, Math.PI * 2);
      ctx.fill();
    }
    this.drawCenteredText(`SAHNE ${i + 1}`, W / 2, H * 0.4, W * 0.05, 'rgba(255,255,255,0.55)');
    this.drawCenteredText(s.title || '', W / 2, H * 0.46, W * 0.065, '#ffffff');
    if (s.visual) this.drawWrapped(s.visual, W / 2, H * 0.52, W * 0.034, W * 0.8, 'rgba(255,255,255,0.6)', 5);
  }

  drawCenteredText(text, x, y, size, color, opts = {}) {
    const ctx = this.ctx;
    ctx.font = `800 ${Math.round(size)}px -apple-system, "SF Pro Display", "Helvetica Neue", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = size * 0.35;
    ctx.fillStyle = color;
    const t = opts.letterSpacing ? String(text).split('').join(' ') : String(text);
    ctx.fillText(t, x, y);
    ctx.shadowBlur = 0;
  }

  wrap(text, size, maxW) {
    const ctx = this.ctx;
    const words = String(text).split(/\s+/);
    const lines = [];
    let line = '';
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
    }
    if (line) lines.push(line);
    return lines;
  }

  drawWrapped(text, x, y, size, maxW, color, maxLines = 4) {
    const ctx = this.ctx;
    ctx.font = `500 ${Math.round(size)}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = color;
    const lines = this.wrap(text, size, maxW).slice(0, maxLines);
    lines.forEach((l, i) => ctx.fillText(l, x, y + i * size * 1.35));
  }

  drawCaption(text, x, y, size, maxW) {
    const ctx = this.ctx;
    ctx.font = `900 ${Math.round(size)}px -apple-system, "SF Pro Display", "Helvetica Neue", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = this.wrap(text, size, maxW);
    const lh = size * 1.18;
    const top = y - ((lines.length - 1) * lh) / 2;
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * 0.16;
    ctx.strokeStyle = 'rgba(0,0,0,0.9)';
    ctx.fillStyle = '#ffffff';
    lines.forEach((l, i) => {
      ctx.strokeText(l, x, top + i * lh);
      ctx.fillText(l, x, top + i * lh);
    });
  }

  destroy() {
    this.destroyed = true;
    for (const m of this.media.values()) {
      if (m.type === 'video') { try { m.el.pause(); m.el.removeAttribute('src'); m.el.load(); } catch (_) {} }
      else if (m.prepared && !m.cached) releaseCanvas(m.el);
      else { try { m.el.removeAttribute('src'); } catch (_) {} }
    }
    this.media.clear();
  }
}

/** Önizleme oynatıcısı. */
export class Player {
  constructor(canvas, project, onTime) {
    this.composer = new Composer(canvas, project, { maxPrepScale: 1.4 });
    this.composer.onNeedRedraw = () => { if (!this.playing) this.composer.draw(this.t); };
    this.t = 0;
    this.playing = false;
    this.onTime = onTime || (() => {});
    this.mixer = null;
    this.audioCtx = null;
  }
  async load() { await this.composer.load(); this.seek(0); }
  get duration() { return this.composer.duration; }
  seek(t) {
    this.t = Math.max(0, Math.min(t, this.duration));
    this.composer.syncVideos(this.t, false);
    this.composer.draw(this.t);
    this.onTime(this.t);
    if (this.playing) this.restartAudio();
  }
  async play() {
    if (this.playing) return;
    if (this.t >= this.duration - 0.05) this.t = 0;
    // iOS: ses bağlamı kullanıcı dokunuşu sırasında oluşturulmalı
    if (!this.audioCtx) this.audioCtx = newAudioContext();
    if (this.audioCtx?.state === 'suspended') this.audioCtx.resume();
    this.playing = true;
    if (this.audioCtx && !this.mixer) {
      this.mixer = new AudioMixer(this.audioCtx);
      await this.mixer.load(this.composer.project);
    }
    this.restartAudio();
    let last = performance.now();
    const loop = (now) => {
      if (!this.playing) return;
      this.t += (now - last) / 1000;
      last = now;
      if (this.t >= this.duration) {
        this.t = this.duration;
        this.composer.draw(this.t - 0.001);
        this.pause();
        this.onTime(this.t);
        return;
      }
      this.composer.syncVideos(this.t, true);
      this.composer.draw(this.t);
      this.onTime(this.t);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }
  restartAudio() { if (this.mixer && this.mixer.hasAudio) this.mixer.start(this.t, this.duration); }
  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.composer.pauseAll();
    this.mixer?.stop();
  }
  async reloadAudio() {
    this.mixer?.stop();
    this.mixer = null;
  }
  destroy() {
    this.pause();
    this.composer.destroy();
    try { this.audioCtx?.close(); } catch (_) {}
  }
}

/**
 * Gerçek zamanlı dışa aktarma: Canvas → captureStream + Web Audio → MediaRecorder.
 * Safari (iOS 14.5+) MediaRecorder ile MP4 (H.264/AAC) üretir; Chrome sürümüne göre MP4 veya WebM üretir.
 * audioCtx kullanıcı dokunuşu içinde oluşturulup verilmelidir (iOS kısıtı).
 */
export async function exportVideo(project, { canvas, audioCtx, width = 1080, height = 1920, fps = 30, bitrate = 14_000_000, onProgress = () => {}, onReady = () => {}, signal } = {}) {
  const caps = detectCapabilities();
  if (!caps.canvasCaptureStream) throw new Error('Bu tarayıcı canvas.captureStream desteklemiyor; video dışa aktarılamaz.');
  if (!caps.mediaRecorder) throw new Error('Bu tarayıcı MediaRecorder desteklemiyor; video dışa aktarılamaz.');
  const mimeType = caps.mediaRecorderMimes[0] || '';
  canvas.width = width;
  canvas.height = height;
  clearImageCache(); // önizleme kopyalarını bellekten at
  const composer = new Composer(canvas, project, { maxPrepScale: 1.4 });
  await composer.load();
  onReady({ memory: composer.memoryEstimate(), mimeType });
  const duration = composer.duration;
  if (!duration) throw new Error('Projede süre yok. Önce sahne ekleyin.');

  let mixer = null;
  let audioTracks = [];
  if (audioCtx) {
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    mixer = new AudioMixer(audioCtx);
    await mixer.load(project);
    const dest = audioCtx.createMediaStreamDestination();
    mixer.output = dest;
    let hasVideoAudio = false;
    if (project.audio?.videoAudio) {
      for (const v of composer.videoElements()) {
        try {
          const src = audioCtx.createMediaElementSource(v);
          src.connect(dest);
          v.muted = false;
          hasVideoAudio = true;
        } catch (e) { console.warn(e); }
      }
    }
    if (mixer.hasAudio || hasVideoAudio) audioTracks = dest.stream.getAudioTracks();
  }

  const vStream = canvas.captureStream(fps);
  const stream = new MediaStream([...vStream.getVideoTracks(), ...audioTracks]);
  const rec = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: bitrate, audioBitsPerSecond: 160000 } : { videoBitsPerSecond: bitrate });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise((res, rej) => { rec.onstop = res; rec.onerror = (e) => rej(e.error || new Error('Kayıt hatası')); });

  composer.syncVideos(0, false);
  composer.draw(0);
  await new Promise((r) => setTimeout(r, 120));
  rec.start(1000);
  if (mixer && mixer.hasAudio) mixer.start(0, duration);
  const t0 = performance.now();
  let aborted = false;
  let lastFrame = -1;
  await new Promise((resolve) => {
    const tick = () => {
      if (signal?.aborted) { aborted = true; resolve(); return; }
      const t = (performance.now() - t0) / 1000;
      if (t >= duration) { composer.draw(duration - 0.001); resolve(); return; }
      composer.syncVideos(t, true);
      // Ekran 60 Hz olsa da yalnızca hedef kare hızında çiz: iPhone'da işlemci/ısı yükünü yarıya indirir.
      const frame = Math.floor(t * fps);
      if (frame !== lastFrame) {
        lastFrame = frame;
        composer.draw(t);
        if (frame % 15 === 0) onProgress(t / duration, t);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await new Promise((r) => setTimeout(r, 150));
  rec.stop();
  await stopped;
  mixer?.stop();
  vStream.getTracks().forEach((tr) => tr.stop());
  composer.destroy();
  clearImageCache(); // dışa aktarma boyutundaki kopyaları bırak
  if (aborted) throw new Error('Dışa aktarma iptal edildi.');
  const type = (rec.mimeType || mimeType || 'video/webm').split(';')[0];
  const blob = new Blob(chunks, { type });
  onProgress(1, duration);
  return { blob, mimeType: rec.mimeType || mimeType, ext: type.includes('mp4') ? 'mp4' : 'webm', duration, width, height, fps, targetBitrate: bitrate };
}
