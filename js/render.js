// Canvas tabanlı sahne birleştirici, önizleme ve dışa aktarma.
import { sceneAtTime, cameraTransform, coverRect, buildCaptionCues, cueAtTime, totalDuration } from './core.js';
import { mediaURL, getMedia } from './store.js';

const HUES = [218, 265, 150, 25, 330, 190];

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
  constructor(canvas, project) {
    this.canvas = canvas;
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
        this.media.set(s.id, { type: 'video', el: v });
      } else {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        try { await img.decode(); } catch (_) { await new Promise((r) => { img.onload = r; img.onerror = r; }); }
        this.media.set(s.id, { type: 'image', el: img });
      }
    });
    await Promise.all(jobs);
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
    const cam = cameraTransform(s.camera, cur.progress, s.cameraIntensity);

    ctx.save();
    ctx.translate(W / 2 + cam.dx * W, H / 2 + cam.dy * H);
    ctx.scale(cam.scale, cam.scale);
    ctx.translate(-W / 2, -H / 2);
    let drawn = false;
    if (m) {
      const el = m.el;
      const sw = m.type === 'video' ? el.videoWidth : el.naturalWidth;
      const sh = m.type === 'video' ? el.videoHeight : el.naturalHeight;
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
    for (const m of this.media.values()) {
      if (m.type === 'video') { try { m.el.pause(); m.el.removeAttribute('src'); m.el.load(); } catch (_) {} }
    }
    this.media.clear();
  }
}

/** Önizleme oynatıcısı. */
export class Player {
  constructor(canvas, project, onTime) {
    this.composer = new Composer(canvas, project);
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
export async function exportVideo(project, { canvas, audioCtx, fps = 30, bitrate = 8_000_000, onProgress = () => {}, signal } = {}) {
  const caps = detectCapabilities();
  if (!caps.canvasCaptureStream) throw new Error('Bu tarayıcı canvas.captureStream desteklemiyor; video dışa aktarılamaz.');
  if (!caps.mediaRecorder) throw new Error('Bu tarayıcı MediaRecorder desteklemiyor; video dışa aktarılamaz.');
  const mimeType = caps.mediaRecorderMimes[0] || '';
  const composer = new Composer(canvas, project);
  await composer.load();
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
  await new Promise((resolve) => {
    const tick = () => {
      if (signal?.aborted) { aborted = true; resolve(); return; }
      const t = (performance.now() - t0) / 1000;
      if (t >= duration) { composer.draw(duration - 0.001); resolve(); return; }
      composer.syncVideos(t, true);
      composer.draw(t);
      onProgress(t / duration, t);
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
  if (aborted) throw new Error('Dışa aktarma iptal edildi.');
  const type = (rec.mimeType || mimeType || 'video/webm').split(';')[0];
  const blob = new Blob(chunks, { type });
  onProgress(1, duration);
  return { blob, mimeType: rec.mimeType || mimeType, ext: type.includes('mp4') ? 'mp4' : 'webm', duration };
}
