// Cihaz üzerinde görüntü işleme: yüksek kaliteli yeniden örnekleme (Lanczos-3) ve netleştirme (unsharp mask).
// DOM kullanmaz; {data: Uint8ClampedArray (RGBA), width, height} nesneleriyle çalışır. Node testlerinde de çalışır.
// Orijinal dosyaya hiçbir zaman dokunulmaz: girdi kopyalanır, sonuç yeni bir tampona yazılır.

export const SHARPEN_LEVELS = {
  off: { label: 'Kapalı' },
  light: { label: 'Hafif', amount: 0.5, sigma: 0.9, threshold: 1.5, overshoot: 3 },
  medium: { label: 'Orta', amount: 0.8, sigma: 1.0, threshold: 1.5, overshoot: 6 },
  high: { label: 'Yüksek', amount: 1.2, sigma: 1.2, threshold: 1.5, overshoot: 10 },
};
export const DEFAULT_SHARPEN = 'light';

function sinc(x) {
  if (x === 0) return 1;
  const p = Math.PI * x;
  return Math.sin(p) / p;
}
function lanczos3(x) {
  x = Math.abs(x);
  return x < 3 ? sinc(x) * sinc(x / 3) : 0;
}

/** Her çıkış koordinatı için örnek konumlarını ve ağırlıklarını önceden hesaplar. */
function buildWeights(srcLen, dstLen) {
  const ratio = srcLen / dstLen;
  const scale = Math.max(1, ratio); // küçültürken filtre genişler (örtüşmeyi önler)
  const support = 3 * scale;
  const starts = new Int32Array(dstLen);
  const counts = new Int32Array(dstLen);
  const near = new Int32Array(dstLen); // halka bastırma için en yakın kaynak pikseli
  const all = [];
  let maxTaps = 0;
  for (let i = 0; i < dstLen; i++) {
    const center = (i + 0.5) * ratio - 0.5;
    const first = Math.floor(center - support) + 1;
    const last = Math.floor(center + support);
    const w = [];
    let sum = 0;
    for (let j = first; j <= last; j++) {
      const v = lanczos3((j - center) / scale);
      w.push(v);
      sum += v;
    }
    for (let k = 0; k < w.length; k++) w[k] /= sum;
    starts[i] = first;
    counts[i] = w.length;
    near[i] = Math.min(srcLen - 1, Math.max(0, Math.floor(center)));
    maxTaps = Math.max(maxTaps, w.length);
    all.push(w);
  }
  const weights = new Float32Array(dstLen * maxTaps);
  all.forEach((w, i) => weights.set(w, i * maxTaps));
  return { starts, counts, near, weights, stride: maxTaps, upscale: ratio < 1 };
}

/**
 * Lanczos-3 yeniden örnekleme (ayrılabilir, iki geçiş).
 * Büyütmede halka (ringing) bozulmasını önlemek için sonuç, en yakın iki kaynak pikselin aralığına sıkıştırılır.
 */
export function resampleLanczos(src, dw, dh) {
  const sw = src.width, sh = src.height, s = src.data;
  if (sw === dw && sh === dh) return { width: dw, height: dh, data: new Uint8ClampedArray(s) };
  const hx = buildWeights(sw, dw);
  const vy = buildWeights(sh, dh);
  // Yatay geçiş: sh × dw
  const tmp = new Uint8ClampedArray(dw * sh * 4);
  for (let y = 0; y < sh; y++) {
    const row = y * sw * 4;
    for (let x = 0; x < dw; x++) {
      const st = hx.starts[x], n = hx.counts[x], wo = x * hx.stride;
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < n; k++) {
        let sx = st + k;
        if (sx < 0) sx = 0; else if (sx >= sw) sx = sw - 1;
        const w = hx.weights[wo + k], p = row + sx * 4;
        r += s[p] * w; g += s[p + 1] * w; b += s[p + 2] * w; a += s[p + 3] * w;
      }
      const o = (y * dw + x) * 4;
      if (hx.upscale) {
        const n0 = hx.near[x], n1 = Math.min(sw - 1, n0 + 1), p0 = row + n0 * 4, p1 = row + n1 * 4;
        r = clampRange(r, s[p0], s[p1]); g = clampRange(g, s[p0 + 1], s[p1 + 1]);
        b = clampRange(b, s[p0 + 2], s[p1 + 2]); a = clampRange(a, s[p0 + 3], s[p1 + 3]);
      }
      tmp[o] = r; tmp[o + 1] = g; tmp[o + 2] = b; tmp[o + 3] = a;
    }
  }
  // Dikey geçiş: dh × dw
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const st = vy.starts[y], n = vy.counts[y], wo = y * vy.stride;
    const n0 = vy.near[y], n1 = Math.min(sh - 1, n0 + 1);
    for (let x = 0; x < dw; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < n; k++) {
        let sy = st + k;
        if (sy < 0) sy = 0; else if (sy >= sh) sy = sh - 1;
        const w = vy.weights[wo + k], p = (sy * dw + x) * 4;
        r += tmp[p] * w; g += tmp[p + 1] * w; b += tmp[p + 2] * w; a += tmp[p + 3] * w;
      }
      const o = (y * dw + x) * 4;
      if (vy.upscale) {
        const p0 = (n0 * dw + x) * 4, p1 = (n1 * dw + x) * 4;
        r = clampRange(r, tmp[p0], tmp[p1]); g = clampRange(g, tmp[p0 + 1], tmp[p1 + 1]);
        b = clampRange(b, tmp[p0 + 2], tmp[p1 + 2]); a = clampRange(a, tmp[p0 + 3], tmp[p1 + 3]);
      }
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
    }
  }
  return { width: dw, height: dh, data: out };
}

function clampRange(v, a, b) {
  const lo = a < b ? a : b, hi = a < b ? b : a;
  return v < lo ? lo : v > hi ? hi : v;
}

function gaussianKernel(sigma) {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k[i + r] = v; sum += v; }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  return { k, r };
}

/**
 * Parlaklık (luma) üzerinde unsharp mask. Renk kanallarına aynı fark eklendiği için renk saçaklanması olmaz.
 * Gürültü eşiği küçük farkları (gren, sıkıştırma kalıntısı) güçlendirmez.
 * Hale sınırlayıcı: sonuç, 3×3 komşuluğun parlaklık aralığını en fazla `overshoot` kadar aşabilir;
 * bu, kenarlarda beyaz/siyah haleleri ve aşırı keskinleştirme bozulmasını engeller.
 */
export function unsharpMask(img, level = DEFAULT_SHARPEN) {
  const opt = SHARPEN_LEVELS[level];
  const { width: w, height: h } = img;
  const src = img.data;
  const out = new Uint8ClampedArray(src);
  if (!opt || !opt.amount) return { width: w, height: h, data: out };
  const n = w * h;
  const Y = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) Y[i] = 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2];
  const { k, r } = gaussianKernel(opt.sigma);
  const tmp = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) {
        let xx = x + i;
        if (xx < 0) xx = 0; else if (xx >= w) xx = w - 1;
        acc += Y[row + xx] * k[i + r];
      }
      tmp[row + x] = acc;
    }
  }
  const { amount, threshold, overshoot } = opt;
  for (let y = 0; y < h; y++) {
    const y0 = y > 0 ? y - 1 : 0, y1 = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      let blur = 0;
      for (let i = -r; i <= r; i++) {
        let yy = y + i;
        if (yy < 0) yy = 0; else if (yy >= h) yy = h - 1;
        blur += tmp[yy * w + x] * k[i + r];
      }
      const idx = y * w + x;
      const yv = Y[idx];
      let d = yv - blur;
      const ad = d < 0 ? -d : d;
      if (ad <= threshold) continue;
      d = d > 0 ? d - threshold : d + threshold; // yumuşak eşik
      let ny = yv + amount * d;
      const x0 = x > 0 ? x - 1 : 0, x1 = x < w - 1 ? x + 1 : w - 1;
      let lo = 255, hi = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const rr = yy * w;
        for (let xx = x0; xx <= x1; xx++) { const v = Y[rr + xx]; if (v < lo) lo = v; if (v > hi) hi = v; }
      }
      if (ny < lo - overshoot) ny = lo - overshoot; else if (ny > hi + overshoot) ny = hi + overshoot;
      const delta = ny - yv;
      const p = idx * 4;
      out[p] = src[p] + delta; out[p + 1] = src[p + 1] + delta; out[p + 2] = src[p + 2] + delta;
    }
  }
  return { width: w, height: h, data: out };
}

/** Kenar gücü (komşu piksel farklarının karesel ortalamasının kökü): test ve teşhis için netlik ölçüsü. */
export function edgeEnergy(img) {
  const { width: w, height: h, data: d } = img;
  let s = 0, c = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    for (let ch = 0; ch < 3; ch++) {
      if (x < w - 1) { const v = d[p + ch] - d[p + 4 + ch]; s += v * v; c++; }
      if (y < h - 1) { const v = d[p + ch] - d[p + w * 4 + ch]; s += v * v; c++; }
    }
  }
  return Math.sqrt(s / c);
}
