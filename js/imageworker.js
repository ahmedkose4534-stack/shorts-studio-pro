// Arka plan iş parçacığı: görüntü işleme ana iş parçacığını (arayüzü) dondurmasın.
import { resampleLanczos, unsharpMask } from './imageproc.js';

self.onmessage = (e) => {
  const { id, width, height, buffer, tw, th, level } = e.data;
  try {
    let img = { width, height, data: new Uint8ClampedArray(buffer) };
    if (tw !== width || th !== height) img = resampleLanczos(img, tw, th);
    if (level && level !== 'off') img = unsharpMask(img, level);
    self.postMessage({ id, width: img.width, height: img.height, buffer: img.data.buffer }, [img.data.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
