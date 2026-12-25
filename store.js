// Merkt sich ausgewertete Videos im Speicher des Browsers (IndexedDB). Sie bleiben auf dem Gerät.
// swings: Messwerte, Vorschaubild und Ergebnis, videos: die Videodateien, cache: fertig gerechnete Beispiele
const STORES = ['swings', 'videos', 'cache'];
let opening = null;

function open() {
  opening ??= new Promise((ok, fail) => {
    const q = indexedDB.open('golfschwung', 1);
    q.onupgradeneeded = () => { for (const s of STORES) q.result.createObjectStore(s, { keyPath: 'id' }); };
    q.onsuccess = () => {
      // Safari trennt die Verbindung manchmal, wenn die App lange im Hintergrund war
      q.result.onclose = () => { opening = null; };
      q.result.onversionchange = () => { q.result.close(); opening = null; };
      ok(q.result);
    };
    q.onerror = () => { opening = null; fail(q.error); };
  });
  return opening;
}

async function run(stores, mode, work) {
  const go = async () => {
    const db = await open();
    return new Promise((ok, fail) => {
      const t = db.transaction(stores, mode), q = work(...stores.map((s) => t.objectStore(s)));
      t.oncomplete = () => ok(q?.result);
      t.onabort = t.onerror = () => fail(t.error ?? new Error('Speichern abgebrochen'));
    });
  };
  try { return await go(); } catch (e) {
    if (e.name !== 'InvalidStateError') throw e;
    opening = null; // Verbindung war getrennt: einmal neu öffnen
    return go();
  }
}

export const all = async () => (await run(['swings'], 'readonly', (s) => s.getAll())).sort((a, b) => b.added - a.added || a.order - b.order);
// Mehrere Schwünge aus einem Video teilen sich eine Datei: src nennt sie. Ältere Einträge haben kein src.
const fileOf = (r) => r.src ?? r.id;
export const video = async (r) => (await run(['videos'], 'readonly', (s) => s.get(fileOf(r))))?.blob;
export const update = (record) => run(['swings'], 'readwrite', (s) => { s.put(record); });
export const one = (id) => run(['swings'], 'readonly', (s) => s.get(id));
export async function remove(r) {
  const shared = (await all()).some((q) => q.id !== r.id && fileOf(q) === fileOf(r));
  return run(['swings', 'videos'], 'readwrite', (s, v) => { s.delete(r.id); if (!shared) v.delete(fileOf(r)); });
}
export const cached = (id) => run(['cache'], 'readonly', (s) => s.get(id));
export const cache = (record) => run(['cache'], 'readwrite', (s) => { s.put(record); });

export async function add(record, blob) {
  const put = (b) => run(['swings', 'videos'], 'readwrite', (s, v) => { s.put(record); v.put({ id: fileOf(record), blob: b }); });
  if (await video(record)) return update(record);
  try { await put(blob); } catch (e) {
    if (e.name === 'QuotaExceededError') throw e;
    // Manche Safari-Fassungen nehmen Dateien aus der Fotos-App nur als Kopie an
    await put(new Blob([await blob.arrayBuffer()], { type: blob.type }));
  }
  navigator.storage?.persist?.().catch(() => {});
}
