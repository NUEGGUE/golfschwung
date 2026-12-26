// Bildrate direkt aus der Videodatei (MP4, MOV). Messen durch Abspielen klappt nicht, wenn der Tab verdeckt ist oder das
// Handy Strom spart: Dann käme 30 heraus, und bei 24 oder 25 Bildern würden manche doppelt gelesen und andere ausgelassen.
const TYPE = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

// Größe und Kopflänge eines Blocks; 0 heißt bis zum Ende
function head(v, o, left) {
  let size = v.getUint32(o), skip = 8;
  if (size === 1) { size = v.getUint32(o + 8) * 2 ** 32 + v.getUint32(o + 12); skip = 16; }
  return { type: TYPE(v, o + 4), size: size || left, skip };
}
function* boxes(v, from, to) {
  for (let o = from; o + 8 <= to;) {
    const b = head(v, o, to - o);
    if (b.size < b.skip || o + b.size > to) return;
    yield { type: b.type, from: o + b.skip, to: o + b.size };
    o += b.size;
  }
}
const find = (v, box, ...path) => path.reduce((b, type) => b && [...boxes(v, b.from, b.to)].find((q) => q.type === type), box);

// Manche Programme legen die Zeiten nicht vorn ab, sondern stückweise zwischen die Bilder (moof)
function pieces(v, id, usual) {
  const list = [];
  for (const traf of [...boxes(v, 0, v.byteLength)].filter((b) => b.type === 'traf')) {
    const tf = find(v, traf, 'tfhd');
    if (!tf || v.getUint32(tf.from + 4) !== id) continue;
    const flags = v.getUint32(tf.from) & 0xffffff, at = tf.from + 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0), each = flags & 8 ? v.getUint32(at) : usual;
    for (const run of [...boxes(v, traf.from, traf.to)].filter((b) => b.type === 'trun')) {
      const f = v.getUint32(run.from) & 0xffffff, n = v.getUint32(run.from + 4), size = [0x100, 0x200, 0x400, 0x800].filter((k) => f & k).length * 4;
      let o = run.from + 8 + (f & 1 ? 4 : 0) + (f & 4 ? 4 : 0);
      if (!(f & 0x100)) list.push([each, n]); else for (let i = 0; i < n && o + 4 <= run.to; i++, o += size) list.push([v.getUint32(o), 1]);
    }
  }
  return list;
}

export function rateOf(v, moofs = []) {
  for (const trak of [...boxes(v, 0, v.byteLength)].filter((b) => b.type === 'trak')) {
    const mdia = find(v, trak, 'mdia'), hdlr = find(v, mdia, 'hdlr'), mdhd = find(v, mdia, 'mdhd'), stts = find(v, mdia, 'minf', 'stbl', 'stts');
    if (!hdlr || !mdhd || !stts || TYPE(v, hdlr.from + 8) !== 'vide') continue;
    const scale = v.getUint32(mdhd.from + (v.getUint8(mdhd.from) === 1 ? 20 : 12)), n = v.getUint32(stts.from + 4), list = [];
    for (let i = 0, o = stts.from + 8; i < n && o + 8 <= stts.to; i++, o += 8) list.push([v.getUint32(o + 4), v.getUint32(o)]);
    if (!list.length) {
      const tk = find(v, trak, 'tkhd'), id = tk && v.getUint32(tk.from + (v.getUint8(tk.from) === 1 ? 20 : 12)), ex = [...boxes(v, 0, v.byteLength)].filter((b) => b.type === 'mvex').flatMap((b) => [...boxes(v, b.from, b.to)]).find((b) => b.type === 'trex' && v.getUint32(b.from + 4) === id);
      for (const m of moofs) list.push(...pieces(m, id, ex ? v.getUint32(ex.from + 12) : 0));
    }
    const real = list.filter(([d]) => d > 0.002 * scale).sort((a, b) => a[0] - b[0]), total = real.reduce((s, [, c]) => s + c, 0);
    if (total < 5) continue;
    // Handys filmen mit leicht schwankendem Abstand: das untere Viertel zählt, dann geht kein Bild verloren
    let seen = 0;
    for (const [d, c] of real) { seen += c; if (seen >= total * 0.25) return Math.min(240, Math.max(15, Math.round((scale / d) * 100) / 100)); }
  }
  return null;
}

// WebM: Abstand der ersten Bilder aus den Zeitmarken der Blöcke, in Millisekunden
export function webmRate(u8) {
  const num = (o, raw) => { let n = 1, m = 0x80; while (n < 9 && !(u8[o] & m)) { n++; m >>= 1; } let v = raw ? u8[o] : u8[o] & (m - 1); for (let i = 1; i < n; i++) v = v * 256 + u8[o + i]; return [v, n]; };
  const times = [], INSIDE = new Set([0x18538067, 0x1F43B675, 0xA0, 0x1654AE6B, 0xAE]); let base = 0, track = null, one = null;
  for (let o = 0; o + 12 < u8.length && times.length < 120;) {
    const [id, a] = num(o, true), [size, b] = num(o + a), at = o + a + b;
    if (a > 4 || b > 8) break;
    if (INSIDE.has(id)) { if (id === 0xAE) one = null; o = at; continue; }
    const uint = () => { let v = 0; for (let i = 0; i < size && i < 8; i++) v = v * 256 + u8[at + i]; return v; };
    if (id === 0xD7) one = uint();
    if (id === 0x83 && u8[at] === 1) track ??= one;
    if (id === 0xE7) base = uint();
    if ((id === 0xA3 || id === 0xA1) && (track === null || num(at)[0] === track)) { const p = at + num(at)[1]; times.push(base + (((u8[p] << 8) | u8[p + 1]) << 16 >> 16)); }
    o = at + size;
  }
  times.sort((a, b) => a - b);
  if (times.length < 12) return null;
  // Die Marken sind auf ganze Millisekunden gerundet, deshalb der Durchschnitt über alle
  const gaps = times.slice(1).map((t, i) => t - times[i]), mid = [...gaps].sort((a, b) => a - b)[gaps.length >> 1], even = gaps.filter((g) => Math.abs(g - mid) <= 2);
  return mid > 0 ? Math.min(240, Math.max(15, Math.round((1e5 * even.length) / even.reduce((s, g) => s + g, 0)) / 100)) : null;
}

export async function fileRate(url) {
  try {
    const file = await (await fetch(url)).blob();
    if (new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0) === 0x1A45DFA3) return webmRate(new Uint8Array(await file.slice(0, 2e7).arrayBuffer()));
    let moov = null; const moofs = [], read = async (b, o) => new DataView(await file.slice(o + b.skip, o + b.size).arrayBuffer());
    for (let o = 0; o + 8 <= file.size;) {
      const b = head(new DataView(await file.slice(o, o + 16).arrayBuffer().then((a) => (a.byteLength < 16 ? new Uint8Array([...new Uint8Array(a), ...new Uint8Array(16)]).buffer : a))), 0, file.size - o);
      if (b.size < b.skip) break;
      if (b.type === 'moov' && b.size < 6e7) { moov = await read(b, o); const f = rateOf(moov); if (f) return f; }
      if (b.type === 'moof' && b.size < 6e6 && moofs.push(await read(b, o)) > 5) break;
      o += b.size;
    }
    return moov && rateOf(moov, moofs);
  } catch (e) { console.warn('Bildrate nicht aus der Datei zu lesen', e); }
  return null;
}
