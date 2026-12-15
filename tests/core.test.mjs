// Çalıştırma: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as core from '../js/core.js';

test('örnek proje: 4 sahne, 30-32 sn, 9:16, İngilizce', () => {
  const p = core.sampleProject();
  assert.equal(p.title, 'What If Every Human Suddenly Disappeared?');
  assert.equal(p.scenes.length, 4);
  const d = core.totalDuration(p.scenes);
  assert.ok(d >= 30 && d <= 32, `süre ${d}`);
  assert.equal(p.aspectRatio, '9:16');
  assert.equal(p.language, 'en');
  for (const s of p.scenes) assert.ok(s.narration && s.flowPrompt);
});

test('örnek JSON dosyası içe aktarılabiliyor', () => {
  const txt = fs.readFileSync(new URL('../samples/what-if-humans-disappeared.json', import.meta.url), 'utf8');
  const p = core.parseScenario(txt);
  assert.equal(p.scenes.length, 4);
  assert.equal(core.totalDuration(p.scenes), 31.5);
});

test('ChatGPT çıktısı: ```json bloğu, ön yazı, akıllı tırnak ve sondaki virgül', () => {
  const txt = 'Tabii! İşte senaryo:\n```json\n{ “title”: “Test”, "scenes": [ {"narration": "Hello world.", "duration": "7,5", "camera": "slow push in"}, ], }\n```\nİyi çalışmalar!';
  const p = core.parseScenario(txt);
  assert.equal(p.title, 'Test');
  assert.equal(p.scenes[0].duration, 7.5);
  assert.equal(p.scenes[0].camera, 'zoom-in');
});

test('farklı anahtar adları ve dizi biçimi', () => {
  const p = core.normalizeScenario([{ voiceover: 'A b c', visual_description: 'X', video_prompt: 'P', start: 2, end: 6, camera_movement: 'pan left' }]);
  assert.equal(p.scenes[0].narration, 'A b c');
  assert.equal(p.scenes[0].visual, 'X');
  assert.equal(p.scenes[0].flowPrompt, 'P');
  assert.equal(p.scenes[0].duration, 4);
  assert.equal(p.scenes[0].camera, 'pan-left');
});

test('geçersiz JSON anlaşılır hata verir', () => {
  assert.throws(() => core.parseScenario('merhaba'), /JSON/);
  assert.throws(() => core.parseScenario('{"title":"x"}'), /scenes/);
});

test('SRT zaman biçimi ve içerik', () => {
  assert.equal(core.formatSrtTime(0), '00:00:00,000');
  assert.equal(core.formatSrtTime(61.2345), '00:01:01,235');
  assert.equal(core.formatSrtTime(3725.5), '01:02:05,500');
  const p = core.sampleProject();
  const cues = core.buildCaptionCues(p.scenes, { maxWords: 4 });
  assert.ok(cues.length > 8);
  for (let i = 0; i < cues.length; i++) {
    assert.ok(cues[i].end > cues[i].start, 'süre pozitif');
    if (i) assert.ok(cues[i].start >= cues[i - 1].end - 1e-9, 'çakışma yok');
    assert.ok(cues[i].text.split(' ').length <= 4);
  }
  assert.ok(cues.at(-1).end <= core.totalDuration(p.scenes));
  // tüm kelimeler altyazıda
  const words = p.scenes.map((s) => s.narration).join(' ').split(/\s+/).length;
  assert.equal(cues.map((c) => c.text).join(' ').split(/\s+/).length, words);
  const srt = core.buildSRT(cues);
  assert.match(srt, /^1\n00:00:00,\d{3} --> 00:00:0\d,\d{3}\nWhat if,\n/);
  // sahne 2 altyazıları 7. saniyeden sonra başlar
  const s2 = cues.find((c) => c.text.startsWith('Within hours'));
  assert.ok(s2.start >= 7);
});

test('30 günlük takvim', () => {
  const cal = core.generateCalendar({ startDate: '2026-12-30', days: 30, ideas: ['A', 'B'] });
  assert.equal(cal.length, 30);
  assert.equal(cal[0].date, '2026-12-30');
  assert.equal(cal[2].date, '2027-01-01');
  assert.equal(cal[29].date, '2027-01-28');
  assert.equal(cal[1].title, 'B');
  assert.equal(cal[2].title, 'A');
  assert.equal(core.generateCalendar({ startDate: '2026-01-01', days: 3, perDay: 2 }).length, 6);
});

test('Flow komutu', () => {
  const p = core.sampleProject();
  const prompt = core.buildFlowPrompt(p.scenes[0], p, 0);
  assert.match(prompt, /^Scene 1 — The Vanishing/);
  assert.match(prompt, /Vertical 9:16/);
  assert.match(prompt, /push-in/);
  assert.match(prompt, /No on-screen text/);
});

test('kamera hareketi', () => {
  const a = core.cameraTransform('zoom-in', 0);
  const b = core.cameraTransform('zoom-in', 1);
  assert.equal(a.scale, 1);
  assert.ok(b.scale > 1.1);
  const c = core.cameraTransform('zoom-out', 1);
  assert.equal(c.scale, 1);
  const l0 = core.cameraTransform('pan-left', 0);
  const l1 = core.cameraTransform('pan-left', 1);
  assert.ok(l0.dx > 0 && l1.dx < 0);
  // kaydırma görüntü dışına taşmamalı: |dx| <= (scale-1)/2
  for (const m of ['pan-left', 'pan-right', 'pan-up', 'pan-down']) {
    for (const p of [0, 0.5, 1]) {
      const t = core.cameraTransform(m, p, 1);
      assert.ok(Math.abs(t.dx) <= (t.scale - 1) / 2 + 1e-9 && Math.abs(t.dy) <= (t.scale - 1) / 2 + 1e-9, `${m} ${p}`);
    }
  }
  assert.deepEqual(core.cameraTransform('none', 0.5), { scale: 1, dx: 0, dy: 0 });
});

test('sahne bulma ve sıralama', () => {
  const s = [{ duration: 7 }, { duration: 8 }, { duration: 8 }];
  assert.equal(core.sceneAtTime(s, 0).index, 0);
  assert.equal(core.sceneAtTime(s, 7.01).index, 1);
  assert.equal(core.sceneAtTime(s, 99).index, 2);
  assert.deepEqual(core.moveItem([1, 2, 3], 0, 2), [2, 3, 1]);
  assert.deepEqual(core.moveItem([1, 2, 3], 0, -1), [1, 2, 3]);
});

test('YouTube kontrolleri ve hashtagler', () => {
  assert.deepEqual(core.normalizeHashtags('shorts, #WhatIf #shorts  sci-fi'), ['#shorts', '#WhatIf', '#scifi']);
  const w = core.validateYouTube({ title: 'x'.repeat(101), description: 'a', hashtags: Array.from({ length: 16 }, (_, i) => '#t' + i) });
  assert.ok(w.some((x) => x.includes('100')));
  assert.ok(w.some((x) => x.includes('15')));
  const ok = core.validateYouTube(core.sampleProject().youtube);
  assert.deepEqual(ok, []);
});

test('kredi özeti', () => {
  const c = { dailyLimit: 100, entries: [{ date: '2026-12-15', amount: 20 }, { date: '2026-12-15', amount: 30 }, { date: '2026-12-14', amount: 5 }] };
  const s = core.creditSummary(c, '2026-12-15');
  assert.equal(s.used, 50);
  assert.equal(s.remaining, 50);
  const hist = core.creditHistory(c, '2026-12-15', 7);
  assert.equal(hist.length, 7);
  assert.equal(hist[5].used, 5);
});

test('yedek', () => {
  const b = core.makeBackup({ projects: [core.sampleProject()] });
  const r = core.readBackup(JSON.parse(JSON.stringify(b)));
  assert.equal(r.state.projects.length, 1);
  assert.throws(() => core.readBackup({ foo: 1 }), /yedeği değil/);
});

test('görsel kalite hesabı (ChatGPT 1024×1536 ve büyük fotoğraf)', () => {
  // ChatGPT portre görseli 1080×1920 için büyütülmek zorunda
  const small = core.imageQualityInfo(1024, 1536, 1080, 1920, 'zoom-in', 1);
  assert.ok(small.cover > 1.2 && small.cover < 1.3, `cover ${small.cover}`);
  assert.equal(small.ok, false);
  // 3024×4032 iPhone fotoğrafı yeterli
  const big = core.imageQualityInfo(3024, 4032, 1080, 1920, 'zoom-in', 1);
  assert.equal(big.ok, true);
  assert.ok(core.maxCameraScale('zoom-in', 1) > 1.17 && core.maxCameraScale('none', 1) === 1);
});

test('netlik koruması yakınlaşmayı sınırlar ama yeterli görsellere dokunmaz', () => {
  // Büyük görselde şiddet aynen korunur
  assert.equal(core.effectiveIntensity('zoom-in', 1, 3024, 4032, 1080, 1920, true), 1);
  // Kaynakta 1.3 kat pay varsa, en büyük ölçek 1.3'ü geçmeyecek şekilde düşürülür
  const k = core.effectiveIntensity('zoom-in', 2, 1404, 2496, 1080, 1920, true);
  assert.ok(k < 2 && core.maxCameraScale('zoom-in', k) <= 1.3 + 1e-6, `k=${k}`);
  // Hiç pay yoksa alt sınır (hafif hareket) kalır
  assert.equal(core.effectiveIntensity('zoom-in', 1, 1024, 1536, 1080, 1920, true), 0.25);
  // Koruma kapalıysa dokunulmaz
  assert.equal(core.effectiveIntensity('zoom-in', 1, 1024, 1536, 1080, 1920, false), 1);
});

test('dışa aktarma ön ayarları ve bit hızı', () => {
  assert.deepEqual([core.EXPORT_PRESETS[1080].w, core.EXPORT_PRESETS[1080].h], [1080, 1920]);
  assert.deepEqual([core.EXPORT_PRESETS[720].w, core.EXPORT_PRESETS[720].h], [720, 1280]);
  for (const b of core.EXPORT_PRESETS[1080].bitrates) assert.ok(b >= 12 && b <= 16);
  assert.ok(Math.abs(core.measuredMbps(14e6 / 8 * 30, 30) - 14) < 1e-9);
});
