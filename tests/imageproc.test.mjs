import test from 'node:test';
import assert from 'node:assert/strict';
import { resampleLanczos, unsharpMask, edgeEnergy, SHARPEN_LEVELS, DEFAULT_SHARPEN } from '../js/imageproc.js';

function makeImg(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = fn(x, y);
    const p = (y * w + x) * 4;
    data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = 255;
  }
  return { width: w, height: h, data };
}
const edge = (x) => (x < 20 ? [40, 40, 40] : [200, 200, 200]);

test('seviyeler ve varsayılan', () => {
  assert.deepEqual(Object.keys(SHARPEN_LEVELS), ['off', 'light', 'medium', 'high']);
  assert.equal(DEFAULT_SHARPEN, 'light');
});

test('yeniden örnekleme: boyut doğru, düz renk korunur, girdi değişmez', () => {
  const src = makeImg(31, 47, () => [120, 60, 200]);
  const before = new Uint8ClampedArray(src.data);
  for (const [w, h] of [[62, 94], [40, 60], [15, 23]]) {
    const out = resampleLanczos(src, w, h);
    assert.equal(out.width, w);
    assert.equal(out.data.length, w * h * 4);
    for (let i = 0; i < out.data.length; i += 4) {
      assert.ok(Math.abs(out.data[i] - 120) <= 1 && Math.abs(out.data[i + 2] - 200) <= 1, `piksel ${i}`);
    }
  }
  assert.deepEqual(src.data, before, 'orijinal veri değişmemeli');
});

test('büyütmede halka (ringing) yok: değerler kaynak aralığında kalır', () => {
  const src = makeImg(40, 8, edge);
  const out = resampleLanczos(src, 52, 10); // ×1.3 büyütme
  for (let i = 0; i < out.data.length; i += 4) assert.ok(out.data[i] >= 40 && out.data[i] <= 200, `${out.data[i]}`);
});

test('netleştirme: kapalı = aynı, düz alan değişmez, girdi değişmez', () => {
  const src = makeImg(30, 30, edge);
  const before = new Uint8ClampedArray(src.data);
  assert.deepEqual(unsharpMask(src, 'off').data, src.data);
  const flat = makeImg(20, 20, () => [90, 100, 110]);
  assert.deepEqual(unsharpMask(flat, 'high').data, flat.data);
  unsharpMask(src, 'high');
  assert.deepEqual(src.data, before);
});

test('netleştirme: seviye arttıkça kenar güçlenir', () => {
  // yumuşak (bulanık) kenar
  const src = makeImg(60, 20, (x) => { const v = 40 + 160 / (1 + Math.exp(-(x - 30) / 1)); return [v, v, v]; });
  const e0 = edgeEnergy(src);
  const e = ['light', 'medium', 'high'].map((l) => edgeEnergy(unsharpMask(src, l)));
  assert.ok(e0 < e[0] && e[0] < e[1] && e[1] < e[2], `${e0} ${e}`);
});

test('aşırı keskinleştirme engeli: hale sınırı ve eşik', () => {
  const src = makeImg(40, 10, edge);
  for (const l of ['light', 'medium', 'high']) {
    const out = unsharpMask(src, l).data;
    const os = SHARPEN_LEVELS[l].overshoot;
    for (let i = 0; i < out.length; i += 4) assert.ok(out[i] >= 40 - os - 1 && out[i] <= 200 + os + 1, `${l} ${out[i]}`);
  }
  // eşik altındaki küçük gürültü güçlendirilmez
  const noise = makeImg(30, 30, (x, y) => { const v = 120 + ((x * 7 + y * 13) % 3) - 1; return [v, v, v]; });
  const out = unsharpMask(noise, 'light');
  assert.deepEqual(out.data, noise.data);
});

test('renk saçaklanması yok: kanallar aynı miktarda değişir', () => {
  const src = makeImg(40, 10, (x) => (x < 20 ? [200, 50, 50] : [50, 50, 200]));
  const out = unsharpMask(src, 'high').data;
  for (let i = 0; i < out.length; i += 4) {
    const dr = out[i] - src.data[i], dg = out[i + 1] - src.data[i + 1];
    // kırpılmayan pikselde değişim eşit olmalı
    if (out[i] > 0 && out[i] < 255 && out[i + 1] > 0 && out[i + 1] < 255) assert.ok(Math.abs(dr - dg) <= 1, `${dr} ${dg}`);
  }
});
