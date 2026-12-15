// Cihazda saklama: proje verileri localStorage'da, medya dosyaları IndexedDB'de.
import { newProject, sampleProject, generateCalendar, toISODate } from './core.js';

const KEY = 'ssp:v1';
const DB_NAME = 'shorts-studio-pro';
const STORE = 'media';

export function defaultState() {
  const sample = sampleProject();
  return {
    projects: [sample],
    activeProjectId: sample.id,
    calendar: generateCalendar({ startDate: toISODate(new Date()), days: 30 }),
    credits: { dailyLimit: 100, entries: [], costPerClip: 20 },
    settings: { tab: 'proje' },
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultState();
    const s = JSON.parse(raw);
    if (!Array.isArray(s.projects)) return defaultState();
    s.projects = s.projects.map((p) => ({ ...newProject(), ...p, audio: { ...newProject().audio, ...p.audio }, subtitles: { ...newProject().subtitles, ...p.subtitles }, quality: { ...newProject().quality, ...p.quality } }));
    s.calendar ||= [];
    s.credits ||= { dailyLimit: 100, entries: [], costPerClip: 20 };
    s.settings ||= { tab: 'proje' };
    if (!s.projects.length) s.projects.push(newProject());
    if (!s.projects.find((p) => p.id === s.activeProjectId)) s.activeProjectId = s.projects[0].id;
    return s;
  } catch (e) {
    console.error(e);
    return defaultState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch (e) {
    console.error('Kaydedilemedi', e);
    return false;
  }
}

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(mode, fn) {
  return db().then(
    (d) =>
      new Promise((resolve, reject) => {
        const t = d.transaction(STORE, mode);
        const st = t.objectStore(STORE);
        let result;
        Promise.resolve(fn(st)).then((r) => (result = r));
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('İşlem iptal edildi'));
      })
  );
}

const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// Safari bazı sürümlerde Blob'u IndexedDB'ye yazarken sorun çıkarabildiği için ArrayBuffer olarak saklıyoruz.
export async function putMedia(id, file) {
  const buf = await file.arrayBuffer();
  await tx('readwrite', (st) => st.put({ id, name: file.name || id, type: file.type || 'application/octet-stream', size: buf.byteLength, data: buf, createdAt: Date.now() }));
  urlCache.delete(id);
  return id;
}

export async function getMedia(id) {
  if (!id) return null;
  const rec = await tx('readonly', (st) => reqP(st.get(id)));
  if (!rec) return null;
  return { ...rec, blob: new Blob([rec.data], { type: rec.type }) };
}

export async function deleteMedia(id) {
  if (!id) return;
  const u = urlCache.get(id);
  if (u) URL.revokeObjectURL(u);
  urlCache.delete(id);
  await tx('readwrite', (st) => st.delete(id));
}

export async function listMediaMeta() {
  const all = await tx('readonly', (st) => reqP(st.getAll()));
  return (all || []).map(({ id, name, type, size, createdAt }) => ({ id, name, type, size, createdAt }));
}

export async function allMedia() {
  return (await tx('readonly', (st) => reqP(st.getAll()))) || [];
}

export async function clearMedia() {
  for (const u of urlCache.values()) URL.revokeObjectURL(u);
  urlCache.clear();
  await tx('readwrite', (st) => st.clear());
}

const urlCache = new Map();
export async function mediaURL(id) {
  if (!id) return null;
  if (urlCache.has(id)) return urlCache.get(id);
  const m = await getMedia(id);
  if (!m) return null;
  const u = URL.createObjectURL(m.blob);
  urlCache.set(id, u);
  return u;
}

export async function storageInfo() {
  const out = { persisted: null, usage: null, quota: null };
  try {
    if (navigator.storage?.persisted) out.persisted = await navigator.storage.persisted();
    if (navigator.storage?.estimate) {
      const e = await navigator.storage.estimate();
      out.usage = e.usage;
      out.quota = e.quota;
    }
  } catch (_) {}
  return out;
}

export async function requestPersist() {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch (_) {}
  return false;
}

// Yedeğe medya eklemek için ArrayBuffer <-> base64
export function bufToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(bin);
}

export function base64ToBuf(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export async function restoreMedia(items) {
  for (const m of items) {
    if (!m?.id || !m.data) continue;
    const buf = base64ToBuf(m.data);
    await tx('readwrite', (st) => st.put({ id: m.id, name: m.name, type: m.type, size: buf.byteLength, data: buf, createdAt: m.createdAt || Date.now() }));
  }
}
