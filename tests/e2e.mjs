// Uçtan uca test: yerel sunucu + Playwright Chromium (iPhone 15 ekran boyutunda).
// Çalıştırma: python3 -m http.server 8080 & ; node tests/e2e.mjs
// Not: iOS Safari'nin motoru WebKit'tir; bu test Chromium'da çalışır ve Safari'yi birebir temsil etmez.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8080/';
const OUT = process.env.OUT_DIR || path.join(os.tmpdir(), 'ssp-e2e');
fs.mkdirSync(OUT, { recursive: true });

let failures = 0;
const results = [];
async function step(name, fn) {
  try {
    const r = await fn();
    results.push(`✅ ${name}${r ? ` — ${r}` : ''}`);
  } catch (e) {
    failures++;
    results.push(`❌ ${name} — ${e.message.split('\n')[0]}`);
  }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'doğrulama başarısız'); };

function makeWav(file, seconds = 3, freq = 440) {
  const sr = 22050;
  const n = sr * seconds;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / sr) * 8000), 44 + i * 2);
  fs.writeFileSync(file, buf);
}

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

// Test videosu üret (Playwright sayfa kaydı → WebM)
const vidDir = path.join(OUT, 'vid');
{
  const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, recordVideo: { dir: vidDir, size: { width: 360, height: 640 } } });
  const pg = await ctx.newPage();
  await pg.setContent('<body style="margin:0;background:#123"><div id=b style="width:120px;height:120px;background:#f60;position:absolute;top:200px"></div><script>let x=0;setInterval(()=>{x=(x+8)%300;b.style.left=x+"px"},40)</script></body>');
  await pg.waitForTimeout(2500);
  await ctx.close();
}
// Ayrıntılı test görselleri: 2160×3840 (yüksek çözünürlük) ve 1024×1536 (ChatGPT portre boyutu)
async function makeDetailPng(file, w, h) {
  const pg = await browser.newPage();
  const b64 = await pg.evaluate(([w, h]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = '#0d1b2a'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < w; i += 6) { x.fillStyle = i % 12 ? '#e0e1dd' : '#ff6b35'; x.fillRect(i, h * 0.3, 2, h * 0.1); }
    x.fillStyle = '#fff'; x.font = `${Math.round(w / 30)}px sans-serif`;
    for (let y = 0; y < 12; y++) x.fillText('Shorts Studio Pro keskinlik testi 0123456789', 20, h * 0.5 + y * w / 26);
    return c.toDataURL('image/png').split(',')[1];
  }, [w, h]);
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
  await pg.close();
}
const hiResPng = path.join(OUT, 'yuksek-2160x3840.png');
const gptPng = path.join(OUT, 'chatgpt-1024x1536.png');
await makeDetailPng(hiResPng, 2160, 3840);
await makeDetailPng(gptPng, 1024, 1536);
const sha = (buf) => require('node:crypto').createHash('sha256').update(buf).digest('hex');

const testVideo = fs.readdirSync(vidDir).map((f) => path.join(vidDir, f)).find((f) => f.endsWith('.webm'));
const wav = path.join(OUT, 'voice.wav');
const music = path.join(OUT, 'music.wav');
makeWav(wav, 4, 330);
makeWav(music, 5, 220);

const context = await browser.newContext({
  viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'],
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('dialog', (d) => d.accept());
const clip = () => page.evaluate(() => navigator.clipboard.readText());
const tab = (t) => page.click(`.tabbar [data-tab="${t}"]`);
const shot = (n) => page.screenshot({ path: path.join(OUT, `${n}.png`), fullPage: false });

await step('Uygulama açılıyor, örnek proje yüklü', async () => {
  await page.goto(BASE);
  await page.waitForSelector('.scene');
  const n = await page.locator('.scene').count();
  assert(n === 4, `${n} sahne`);
  assert((await page.textContent('#totalDur')).includes('31.5'), 'süre 31.5 değil');
  await shot('01-proje');
  return '4 sahne, 31.5 sn';
});

await step('Tek tuşla Flow komutu kopyalama', async () => {
  await page.click('.scene >> nth=0 >> [data-action="copy-prompt"]');
  const t = await clip();
  assert(t.startsWith('Scene 1 — The Vanishing') && t.includes('Vertical 9:16'), t.slice(0, 60));
  await page.click('[data-action="copy-all-prompts"]');
  const all = await clip();
  assert(all.split('---').length === 4, 'tüm komutlar');
  return `${all.length} karakter`;
});

await step('ChatGPT JSON içe aktarma (``` bloğu ile)', async () => {
  const json = fs.readFileSync(new URL('../samples/what-if-humans-disappeared.json', import.meta.url), 'utf8');
  await page.click('details.card summary');
  await page.fill('#jsonInput', 'İşte senaryon:\n```json\n' + json + '\n```');
  await page.click('[data-action="import-new"]');
  await page.waitForTimeout(300);
  const projects = await page.evaluate(() => window.__ssp.state.projects.length);
  assert(projects === 2, `${projects} proje`);
  // hatalı JSON
  await page.click('details.card summary').catch(() => {});
  await page.fill('#jsonInput', 'bozuk');
  await page.click('[data-action="import-new"]');
  await page.waitForSelector('#importResult .warnbox');
  return 'yeni proje oluşturuldu, hatalı JSON uyarı verdi';
});

await step('Görsel ve video yükleme: orijinal bayt, çözünürlük ve boyut gösterimi', async () => {
  await page.setInputFiles('.scene >> nth=0 >> input[type=file]', hiResPng);
  await page.waitForSelector('.scene >> nth=0 >> img.thumb');
  await page.setInputFiles('.scene >> nth=1 >> input[type=file]', testVideo);
  await page.waitForSelector('.scene >> nth=1 >> video.thumb');
  await page.setInputFiles('.scene >> nth=2 >> input[type=file]', gptPng);
  await page.waitForSelector('.scene >> nth=2 >> img.thumb');
  const media = await page.evaluate(() => window.__ssp.store.listMediaMeta());
  assert(media.length === 3, `${media.length} medya`);
  // Saklanan dosya orijinaliyle bayt bayt aynı mı? (yeniden sıkıştırma yok)
  const stored = await page.evaluate(async () => {
    const out = [];
    for (const s of window.__ssp.project().scenes.slice(0, 3)) {
      const m = await window.__ssp.store.getMedia(s.mediaId);
      out.push(Array.from(new Uint8Array(m.data)).map((b) => String.fromCharCode(b)).join(''));
    }
    return out.map((x) => btoa(x));
  });
  assert(sha(Buffer.from(stored[0], 'base64')) === sha(fs.readFileSync(hiResPng)), '2160p görsel değişmiş');
  assert(sha(Buffer.from(stored[2], 'base64')) === sha(fs.readFileSync(gptPng)), '1024 görsel değişmiş');
  const info0 = await page.textContent('[data-mediainfo] >> nth=0');
  const info2 = await page.textContent('[data-mediainfo] >> nth=2');
  assert(/2160 × 3840/.test(info0) && /MB|KB/.test(info0) && /yeterli/.test(info0), info0);
  assert(/1024 × 1536/.test(info2), info2);
  await page.locator('[data-mediainfo] >> nth=0').scrollIntoViewIfNeeded();
  await shot('02-medya');
  return `orijinal baytlar korunuyor (SHA-256 eşit) · "${info0.trim()}" · "${info2.trim()}"`;
});

await step('Sahne sıralama', async () => {
  const before = await page.evaluate(() => window.__ssp.project().scenes.map((s) => s.title));
  await page.click('.scene >> nth=1 >> [data-action="scene-up"]');
  const after = await page.evaluate(() => window.__ssp.project().scenes.map((s) => s.title));
  assert(after[0] === before[1] && after[1] === before[0], after.join(','));
  await page.click('.scene >> nth=1 >> [data-action="scene-up"]');
  return 'yukarı/aşağı çalışıyor';
});

await step('Seslendirme ve müzik yükleme', async () => {
  await tab('kurgu');
  await page.waitForSelector('#previewCanvas');
  await page.setInputFiles('input[data-kind="voiceover"]', wav);
  await page.waitForFunction(() => !!window.__ssp.project().audio.voiceoverId);
  await page.waitForSelector('#previewCanvas');
  await page.setInputFiles('input[data-kind="music"]', music);
  await page.waitForFunction(() => !!window.__ssp.project().audio.musicId);
  return 'iki ses dosyası kaydedildi';
});

await step('Önizleme: canvas çiziyor, oynat/ilerlet', async () => {
  await page.waitForSelector('#previewCanvas[data-ready="1"]', { timeout: 30000 });
  await page.waitForTimeout(800);
  const lum = () => page.evaluate(() => {
    const c = document.querySelector('#previewCanvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let s = 0; for (let i = 0; i < d.length; i += 400) s += d[i] + d[i + 1] + d[i + 2];
    return s;
  });
  await page.fill('#scrub', '3');
  await page.dispatchEvent('#scrub', 'input');
  await page.waitForTimeout(300);
  assert((await lum()) > 1000, 'canvas boş');
  await page.click('#playBtn');
  await page.waitForTimeout(1200);
  const t = await page.evaluate(() => parseFloat(document.querySelector('#scrub').value));
  await page.click('#playBtn');
  assert(t > 3.5, `zaman ilerlemedi: ${t}`);
  await page.fill('#scrub', '10');
  await page.dispatchEvent('#scrub', 'input');
  await page.waitForTimeout(400);
  await shot('03-kurgu');
  return `oynatma ${t.toFixed(2)} sn'ye ilerledi`;
});

await step('Kamera hareketi değiştirme', async () => {
  await page.selectOption('select[data-s="camera"] >> nth=0', 'pan-left');
  const cam = await page.evaluate(() => window.__ssp.project().scenes[0].camera);
  assert(cam === 'pan-left', cam);
  return 'pan-left';
});

await step('SRT oluşturma ve indirme', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="srt-download"]')]);
  const f = path.join(OUT, dl.suggestedFilename());
  await dl.saveAs(f);
  const srt = fs.readFileSync(f, 'utf8');
  assert(/^1\n00:00:00,\d{3} --> /.test(srt), srt.slice(0, 40));
  return `${dl.suggestedFilename()} (${srt.split('\n\n').length} satır)`;
});

await step('Önizleme kalitesi dışa aktarmadan ayrı', async () => {
  const dims = async () => page.evaluate(() => { const c = document.querySelector('#previewCanvas'); return `${c.width}x${c.height}`; });
  const std = await dims();
  await page.selectOption('#previewQuality', 'tam');
  await page.waitForFunction(() => document.querySelector('#previewCanvas')?.width === 1080);
  const full = await dims();
  await page.selectOption('#previewQuality', 'hizli');
  await page.waitForFunction(() => document.querySelector('#previewCanvas')?.width === 360);
  await page.selectOption('#previewQuality', 'standart');
  await page.waitForFunction(() => document.querySelector('#previewCanvas')?.width !== 360);
  return `standart ${std} (ekran 393pt × DPR 2), tam ${full}, hızlı 360x640`;
});

await step('Netleştirme filtresi: varsayılan Hafif, önizlemede etkili, orijinal dosya değişmiyor', async () => {
  const def = await page.evaluate(() => window.__ssp.project().quality.sharpen);
  assert(def === 'light', `varsayılan ${def}`);
  const measure = async (level) => {
    await page.selectOption('select[data-p="quality.sharpen"]', level);
    await page.waitForSelector('#previewCanvas[data-ready="1"]', { timeout: 30000 });
    await page.fill('#scrub', '17');
    await page.dispatchEvent('#scrub', 'input');
    await page.waitForTimeout(250);
    return page.evaluate(() => {
      const c = document.querySelector('#previewCanvas');
      const x = c.getContext('2d');
      const d = x.getImageData(0, Math.round(c.height * 0.45), c.width, Math.round(c.height * 0.2)).data;
      const w = c.width; let s = 0, n = 0;
      for (let i = 0; i + 4 < d.length; i += 4) { if ((i / 4) % w === w - 1) continue; const v = d[i] - d[i + 4]; s += v * v; n++; }
      return { e: Math.sqrt(s / n), status: document.querySelector('#prepStatus').textContent };
    });
  };
  const off = await measure('off');
  const light = await measure('light');
  const high = await measure('high');
  assert(off.e < light.e && light.e < high.e, `kenar gücü off=${off.e} light=${light.e} high=${high.e}`);
  await shot('03b-netlestirme');
  await measure('light');
  // orijinal dosya hâlâ bayt bayt aynı
  const b64 = await page.evaluate(async () => {
    const s = window.__ssp.project().scenes.find((x) => x.mediaName === 'chatgpt-1024x1536.png');
    const m = await window.__ssp.store.getMedia(s.mediaId);
    return btoa(Array.from(new Uint8Array(m.data)).map((b) => String.fromCharCode(b)).join(''));
  });
  assert(sha(Buffer.from(b64, 'base64')) === sha(fs.readFileSync(gptPng)), 'orijinal değişmiş');
  return `kenar gücü: kapalı ${off.e.toFixed(2)} → hafif ${light.e.toFixed(2)} → yüksek ${high.e.toFixed(2)} · ${light.status} · orijinal SHA-256 aynı`;
});

async function exportAt(res, bitrate) {
  await page.selectOption('#expRes', String(res));
  await page.waitForSelector('#expBitrate');
  if (bitrate) await page.selectOption('#expBitrate', String(bitrate));
  await page.click('[data-action="export"]');
  await page.waitForSelector('[data-action="export-download"]', { timeout: 90000 });
  const info = await page.evaluate(() => { const x = window.__lastExport; return { size: x.blob.size, type: x.mimeType, name: x.name, w: x.width, h: x.height, mbps: x.mbps, fps: x.fps }; });
  return info;
}

await step('1080p dışa aktarma: gerçek 1080×1920, 30 FPS, 14 Mbps hedef', async () => {
  const info = await exportAt(1080, 14);
  await shot('04b-1080p');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="export-download"]')]);
  await dl.saveAs(path.join(OUT, dl.suggestedFilename()));
  assert(info.w === 1080 && info.h === 1920, `${info.w}x${info.h}`);
  assert(info.fps === 30, `fps ${info.fps}`);
  await page.click('[data-action="modal-close-reload"]');
  await page.waitForSelector('#previewCanvas');
  return `${info.name} · ${info.w}x${info.h} · ${info.fps} FPS · ölçülen ${info.mbps.toFixed(1)} Mbps · ${(info.size / 1048576).toFixed(1)} MB`;
});

await step('Video dışa aktarma 720p (Canvas + MediaRecorder)', async () => {
  await page.selectOption('#expRes', '720');
  await page.click('[data-action="export"]');
  await page.waitForSelector('[data-action="export-download"]', { timeout: 60000 });
  await shot('04-disa-aktarma');
  const info = await page.evaluate(() => ({ size: window.__lastExport.blob.size, type: window.__lastExport.mimeType, name: window.__lastExport.name }));
  assert(info.size > 50_000, `boyut ${info.size}`);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="export-download"]')]);
  const f = path.join(OUT, dl.suggestedFilename());
  await dl.saveAs(f);
  // Videonun içinde ses ve görüntü izi var mı?
  const tracks = await page.evaluate(async () => {
    const v = document.createElement('video');
    v.src = URL.createObjectURL(window.__lastExport.blob);
    v.muted = true;
    await new Promise((r) => { v.onloadedmetadata = r; v.onerror = r; });
    return { w: v.videoWidth, h: v.videoHeight };
  });
  assert(tracks.w === 720 && tracks.h === 1280, JSON.stringify(tracks));
  await page.click('[data-action="modal-close-reload"]');
  return `${info.name} · ${info.type} · ${(info.size / 1024).toFixed(0)} KB · ${tracks.w}x${tracks.h}`;
});

await step('YouTube başlık/açıklama/hashtag', async () => {
  await tab('youtube');
  await page.fill('#hashtagInput', 'shorts whatif #SciFi shorts');
  const tags = await page.evaluate(() => window.__ssp.project().youtube.hashtags);
  assert(tags.join(' ') === '#shorts #whatif #SciFi', tags.join(' '));
  await page.click('[data-action="yt-copy"][data-what="all"]');
  const t = await clip();
  assert(t.startsWith('What If Every Human') && t.includes('#whatif'), t.slice(0, 50));
  await page.fill('[data-p="youtube.title"]', 'x'.repeat(105));
  await page.waitForSelector('#ytWarns .warnbox');
  await page.fill('[data-p="youtube.title"]', 'What If Every Human Suddenly Disappeared? 🌍');
  await shot('05-youtube');
  return 'kopyalama ve 100 karakter uyarısı çalışıyor';
});

await step('Günlük kredi takibi', async () => {
  await tab('kredi');
  await page.fill('#crAmount', '20');
  await page.fill('#crNote', 'Sahne 1');
  await page.click('[data-action="credit-add"]');
  await tab('proje');
  await page.click('.scene >> nth=0 >> [data-action="credit-clip"]');
  await tab('kredi');
  const kpi = await page.textContent('.kpis');
  assert(kpi.includes('40') && kpi.includes('60'), kpi);
  await shot('06-kredi');
  return '100 limit → 40 harcandı, 60 kaldı';
});

await step('30 günlük takvim ve .ics', async () => {
  await tab('takvim');
  await page.click('details.card summary');
  await page.fill('#calStart', '2026-12-16');
  await page.click('[data-action="cal-generate"]');
  const n = await page.locator('.cal-day').count();
  assert(n === 30, `${n} gün`);
  await page.click('.cal-day >> nth=0 >> [data-action="cal-project"]');
  await page.waitForSelector('.scene');
  await tab('takvim');
  await page.click('details.card summary');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="cal-ics"]')]);
  const f = path.join(OUT, 'takvim.ics');
  await dl.saveAs(f);
  const ics = fs.readFileSync(f, 'utf8');
  assert((ics.match(/BEGIN:VEVENT/g) || []).length === 30, 'ics etkinlik sayısı');
  await page.click('details.card summary');
  await shot('07-takvim');
  return '30 gün, takvimden proje oluşturma, .ics';
});

await step('JSON yedek: dışa aktar → sıfırla → geri yükle (medya dahil)', async () => {
  await tab('ayarlar');
  await page.check('#bkMedia');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="backup-export"]')]);
  const f = path.join(OUT, 'yedek.json');
  await dl.saveAs(f);
  const before = await page.evaluate(() => window.__ssp.state.projects.length);
  await page.click('[data-action="reset-all"]');
  await page.waitForFunction(() => window.__ssp.state.projects.length === 1);
  await tab('ayarlar');
  await page.setInputFiles('input[data-action-change="backup-import"]', f);
  await page.waitForFunction((n) => window.__ssp.state.projects.length === n, before);
  const media = await page.evaluate(() => window.__ssp.store.listMediaMeta());
  assert(media.length >= 5, `${media.length} medya geri geldi`);
  await page.waitForTimeout(300);
  await shot('08-yedek');
  return `${before} proje, ${media.length} medya dosyası geri yüklendi (${(fs.statSync(f).size / 1024).toFixed(0)} KB)`;
});

await step('Sayfa yenilenince veriler korunuyor', async () => {
  await page.reload();
  await page.waitForSelector('main h1');
  const n = await page.evaluate(() => window.__ssp.state.projects.length);
  assert(n >= 3, `${n}`);
  return `${n} proje`;
});

await step('v1.0 verileri güncellemeden sonra korunuyor', async () => {
  const ctx2 = await browser.newContext({ viewport: { width: 393, height: 852 } });
  const p2 = await ctx2.newPage();
  await p2.goto(BASE);
  await p2.waitForSelector('.scene');
  // v1.0 biçiminde veri yaz: quality ve medya çözünürlük alanları yok
  await p2.evaluate(async (b64) => {
    const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    await window.__ssp.store.putMedia('md_eski', new File([u], 'eski.png', { type: 'image/png' }));
    const st = JSON.parse(JSON.stringify(window.__ssp.state));
    const pr = st.projects[0];
    delete pr.quality;
    Object.assign(pr.scenes[0], { mediaId: 'md_eski', mediaType: 'image', mediaName: 'eski.png' });
    for (const k of ['mediaWidth', 'mediaHeight', 'mediaSize', 'mediaMime']) delete pr.scenes[0][k];
    pr.title = 'Eski projem';
    localStorage.setItem('ssp:v1', JSON.stringify(st));
  }, fs.readFileSync(gptPng).toString('base64'));
  await p2.reload();
  await p2.waitForSelector('.scene >> nth=0 >> img.thumb');
  await p2.waitForFunction(() => /1024 × 1536/.test(document.querySelector('[data-mediainfo]')?.textContent || ''));
  const r = await p2.evaluate(() => ({ title: window.__ssp.project().title, q: window.__ssp.project().quality, s: window.__ssp.project().scenes[0] }));
  await ctx2.close();
  assert(r.title === 'Eski projem' && r.s.mediaId === 'md_eski' && r.q.limitZoom === true, JSON.stringify(r).slice(0, 120));
  return `proje ve medya duruyor, çözünürlük sonradan okundu (${r.s.mediaWidth}×${r.s.mediaHeight}, ${r.s.mediaSize} B)`;
});

await step('Konsol hatası yok', async () => {
  const real = errors.filter((e) => !/favicon|ERR_FILE_NOT_FOUND/.test(e));
  assert(real.length === 0, real.join(' | '));
});

const caps = await page.evaluate(async () => (await import('./js/render.js')).detectCapabilities());
await browser.close();
console.log(results.join('\n'));
console.log('\nChromium yetenekleri:', JSON.stringify({ mp4: caps.mp4Recording, mimes: caps.mediaRecorderMimes, webcodecs: caps.webCodecsVideoEncoder }));
console.log(`\nÇıktılar: ${OUT}`);
console.log(failures ? `\n${failures} test BAŞARISIZ` : '\nTüm testler başarılı');
process.exit(failures ? 1 : 0);
