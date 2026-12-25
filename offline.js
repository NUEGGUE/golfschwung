// Speichert das ganze Programm auf dem Gerät, damit es auf dem Platz ohne Empfang läuft.
// files.json (vom Bau-Skript erzeugt) nennt jede Datei mit Prüfsumme. Es wird nur geladen, was fehlt oder neu ist.
const CACHE = 'golf', LIST = new URL('files.json', document.baseURI).href;

const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

async function plan() {
  const cache = await caches.open(CACHE), old = await cache.match(LIST).then((r) => r?.json()).catch(() => null);
  let next = null;
  try { const r = await fetch(LIST, { cache: 'no-store' }); if (r.ok) next = await r.json(); } catch { /* kein Empfang */ }
  if (!next) return { cache, old, next: null, todo: [] };
  const known = new Map((old?.files ?? []).map((f) => [f.path, f.hash])), todo = [];
  for (const f of next.files) if (known.get(f.path) !== f.hash || !(await cache.match(new URL(f.path, document.baseURI).href))) todo.push(f);
  return { cache, old, next, todo };
}

async function save({ cache, old, next, todo }, report) {
  const total = todo.reduce((s, f) => s + f.size, 0), ready = [];
  let got = 0;
  report(0);
  for (const f of todo) {
    const url = new URL(f.path, document.baseURI).href, r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(`${f.path}: ${r.status}`);
    const type = r.headers.get('content-type') ?? '', parts = [], reader = r.body.getReader();
    let size = 0;
    for (let c = await reader.read(); !c.done; c = await reader.read()) { parts.push(c.value); size += c.value.length; report(Math.min(1, (got + size) / total)); }
    got += f.size;
    ready.push([url, new Response(new Blob(parts, { type }), { headers: { 'content-type': type } })]);
  }
  // Erst wenn alles da ist, austauschen: so passen die Dateien immer zusammen
  for (const [url, res] of ready) await cache.put(url, res);
  const keep = new Set(next.files.map((f) => f.path));
  for (const f of old?.files ?? []) if (!keep.has(f.path)) await cache.delete(new URL(f.path, document.baseURI).href);
  await cache.put(LIST, new Response(JSON.stringify(next), { headers: { 'content-type': 'application/json' } }));
  navigator.storage?.persist?.().catch(() => {});
}

export async function startOffline(box) {
  // ok: läuft ohne Empfang, no: braucht noch Internet
  const say = (text, button, state = 'no') => { box.hidden = !text && !button; box.dataset.state = state; box.replaceChildren(text ? Object.assign(document.createElement('span'), { textContent: text }) : '', ...(button ? [button] : [])); };
  // Nur die veröffentlichte Fassung hat eine Dateiliste. Beim Entwickeln soll nichts zwischengespeichert werden.
  if (!document.querySelector('meta[name=golf-build]')) return;
  if (!('serviceWorker' in navigator) || !('caches' in window)) return say('Braucht eine Verbindung: Über diese Adresse kann sich die App nicht auf dem Gerät speichern. Dafür muss sie über https geöffnet werden.');
  try {
    await navigator.serviceWorker.register('sw.js');
    const p = await plan();
    const run = async () => {
      try {
        await save(p, (x) => say(`Wird für den Platz gespeichert: ${Math.round(x * 100)} %. Bitte offen lassen.`));
        say(p.old ? 'Neue Fassung gespeichert. Sie gilt ab dem nächsten Öffnen.' : 'Bereit für den Platz: läuft auch ohne Empfang.', null, 'ok');
      } catch (e) {
        console.error(e);
        say('Speichern für den Platz hat nicht geklappt. ', Object.assign(document.createElement('button'), { textContent: 'Noch einmal', onclick: run }));
      }
    };
    if (!p.next) return p.old ? say('Kein Empfang. Die App läuft trotzdem.', null, 'ok') : say('Kein Empfang, und die App ist noch nicht auf dem Gerät gespeichert. Öffne sie einmal im WLAN.');
    if (!p.todo.length) return say('Bereit für den Platz: läuft auch ohne Empfang.', null, 'ok');
    if (standalone() || p.old) return await run();
    if (isApple) return say('Für den Golfplatz: In Safari auf Teilen tippen, dann „Zum Home-Bildschirm“. Öffne die App danach einmal im WLAN, damit sie auch ohne Empfang läuft.');
    const mb = Math.round(p.todo.reduce((s, f) => s + f.size, 0) / 1e6);
    say('Läuft bisher nur mit Internet.', Object.assign(document.createElement('button'), { textContent: `Für den Platz speichern (${mb} MB)`, onclick: run }));
  } catch (e) { console.error(e); say('Ohne Empfang läuft die App hier nicht: Das Speichern auf dem Gerät wurde abgelehnt. Mit Internet funktioniert alles, und deine Videos bleiben gespeichert.'); }
}
