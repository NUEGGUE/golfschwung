// Sucht den Schlägerschaft im Bild: von den Händen aus wird in alle Richtungen geprüft,
// ob dort eine dünne, gerade Linie verläuft (heller oder dunkler als beide Seiten).
export const DIRS = 120; // Schritte von 3°

const gray = (px, i) => px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11;

// Leerer Hintergrund: Median aus mehreren über den Clip verteilten Bildern. Darin fehlt der Schläger,
// Rasenkanten und Gebäude bleiben stehen und lassen sich so vom Schaft unterscheiden.
export function backdrop(images) {
  const n = images[0].data.length / 4, out = new Uint8Array(n), v = new Array(images.length);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < images.length; k++) v[k] = gray(images[k].data, i);
    v.sort((a, b) => a - b);
    out[i] = v[v.length >> 1];
  }
  return out;
}

// Liefert je Richtung die Deutlichkeit nah an den Händen (c) und weiter außen (o). So weit reicht kein Arm: Liegen Arm und
// Schaft im Bild auf einer Linie, verrät nur der äußere Teil, ob dort wirklich der Schläger ist
export function clubProfile(ctx, hand, torso, still) {
  const R = Math.ceil(torso * 1.75), x0 = Math.max(0, Math.floor(hand[0] - R)), y0 = Math.max(0, Math.floor(hand[1] - R));
  const w = Math.min(ctx.canvas.width - x0, 2 * R), h = Math.min(ctx.canvas.height - y0, 2 * R);
  if (w < 20 || h < 20) return null;
  const px = ctx.getImageData(x0, y0, w, h).data, lum = new Float32Array(w * h);
  for (let i = 0; i < lum.length; i++) lum[i] = gray(px, i);
  const at = (x, y) => {
    const xi = Math.round(x - x0), yi = Math.round(y - y0);
    return xi < 0 || yi < 0 || xi >= w || yi >= h ? NaN : lum[yi * w + xi];
  };
  // Was auch im leeren Hintergrund so aussieht, zählt nur zu einem Teil.
  const weight = (x, y, m) => (still && Math.abs(still[Math.round(y) * ctx.canvas.width + Math.round(x)] - m) < 9 ? 0.4 : 1);
  const out = new Array(DIRS).fill(0), gap = Math.max(2.5, torso * 0.026);
  const step = Math.max(1, torso * 0.012);
  // Zweite, kürzere Suche: Am höchsten Punkt zeigt der Schläger oft teilweise zur Kamera und wirkt kurz.
  // Sie braucht mehr Versatz und zählt weniger, weil kurze Linien öfter Zufall sind.
  const far = new Array(DIRS).fill(0), reach = new Array(DIRS).fill(0);
  const passes = [{ r0: torso * 0.32, r1: torso * 1.5, side: 4, worth: 1, into: out }, { r0: torso * 0.24, r1: torso * 0.68, side: 8, worth: 0.75, into: out }, { r0: torso * 1.05, r1: torso * 1.6, side: 6, worth: 1, into: far }];
  for (const { r0, r1, side, worth, into } of passes)
  for (let k = 0; k < DIRS; k++) {
    const base = (k / DIRS) * Math.PI * 2;
    let best = 0, line = null;
    // Feine Winkel und kleiner Versatz, weil die Handmitte nicht genau auf dem Schaft liegt.
    for (const da of [-0.017, 0, 0.017]) for (let off = -side; off <= side; off++) {
      const c = Math.cos(base + da), s = Math.sin(base + da), o = off * torso * 0.018;
      let pos = 0, neg = 0, n = 0;
      for (let r = r0; r < r1; r += step) {
        const x = hand[0] + c * r - s * o, y = hand[1] + s * r + c * o;
        const m = at(x, y), a = at(x - s * gap, y + c * gap), b = at(x + s * gap, y - c * gap);
        if (Number.isNaN(m + a + b)) continue;
        n++;
        // Linie: Mitte dunkler (oder heller) als BEIDE Seiten. Kanten zählen dadurch nicht.
        const dark = Math.min(a, b) - m, light = m - Math.max(a, b);
        if (dark > 6) pos += Math.min(1, dark / 26) * weight(x, y, m);
        if (light > 6) neg += Math.min(1, light / 26) * weight(x, y, m);
      }
      if (n > 12 && Math.max(pos, neg) / ((r1 - r0) / step) > best) { best = Math.max(pos, neg) / ((r1 - r0) / step); line = [c, s, o, pos > neg]; }
    }
    // Wie weit reicht die Linie im Bild? Daran ist zu sehen, wie stark der Schaft in die Tiefe zeigt
    if (into === out && line && Math.round(best * worth * 100) > into[k] && best > 0.2) {
      const [c, s, o, dark] = line, hits = [];
      for (let r = r0; r < torso * 1.7; r += step) {
        const x = hand[0] + c * r - s * o, y = hand[1] + s * r + c * o, m = at(x, y), a = at(x - s * gap, y + c * gap), b = at(x + s * gap, y - c * gap);
        hits.push(dark ? Math.min(a, b) - m > 6 : m - Math.max(a, b) > 6);
        if (hits.length >= 8 && hits.slice(-8).filter(Boolean).length < 3) break;
      }
      let end = hits.length; while (end > 0 && !hits[end - 1]) end--;
      reach[k] = Math.round(((r0 + end * step) / ctx.canvas.height) * 1000);
    }
    into[k] = Math.max(into[k], Math.round(best * worth * 100));
  }
  return { c: out, o: far, l: reach };
}

// Oben sind die Hände oft hinter dem Kopf versteckt und nur geschätzt, manchmal eine Handbreit daneben. Ist von dort kein
// Schaft zu sehen, wird ringsum nach der Stelle gesucht, von der die deutlichste lange Linie ausgeht
const AROUND = [0.2, 0.38].flatMap((r) => Array.from({ length: 10 }, (_, k) => [r * Math.cos(k * Math.PI / 5), r * Math.sin(k * Math.PI / 5)]));
export function clubNear(ctx, hand, torso, still, first) {
  const best = (q) => (q ? Math.max(...q.c.map((v, k) => Math.min(v, q.o[k] * 1.2))) : 0);
  let top = best(first), out = first;
  if (top >= 45) return first;
  const spots = AROUND.map(([x, y]) => [hand[0] + x * torso, hand[1] + y * torso]).map((h) => [clubGlance(ctx, h, torso, still), h]).sort((a, b) => b[0] - a[0]).slice(0, 3);
  for (const [seen, h] of spots) if (seen > 0.3) { const q = clubProfile(ctx, h, torso, still), v = best(q); if (v > Math.max(45, top + 12)) { top = v; out = { ...q, h: [h[0] - hand[0], h[1] - hand[1]].map((d) => Math.round((d / torso) * 100) / 100) }; } }
  return out;
}
// Schneller Blick von einer Stelle aus: Wie deutlich ist die beste lange dünne Linie? 0 bis 1
function clubGlance(ctx, hand, torso, still) {
  const R = Math.ceil(torso * 1.6), x0 = Math.max(0, Math.floor(hand[0] - R)), y0 = Math.max(0, Math.floor(hand[1] - R)), w = Math.min(ctx.canvas.width - x0, 2 * R), h = Math.min(ctx.canvas.height - y0, 2 * R);
  if (w < 20 || h < 20) return 0;
  const px = ctx.getImageData(x0, y0, w, h).data, W = ctx.canvas.width, gap = Math.max(2.5, torso * 0.026), step = Math.max(1, torso * 0.03);
  const at = (x, y) => { const a = Math.round(x) - x0, b = Math.round(y) - y0; return a < 0 || b < 0 || a >= w || b >= h ? NaN : gray(px, b * w + a); };
  let best = 0;
  for (let k = 0; k < DIRS * 1.5; k++) {
    const u = (k / (DIRS * 1.5)) * Math.PI * 2, c = Math.cos(u), s = Math.sin(u);
    for (let off = -5; off <= 5; off++) {
      const o = off * torso * 0.02; let pos = 0, neg = 0, n = 0;
      for (let r = torso * 0.35; r < torso * 1.5; r += step) {
        const x = hand[0] + c * r - s * o, y = hand[1] + s * r + c * o, m = at(x, y), a = at(x - s * gap, y + c * gap), b = at(x + s * gap, y - c * gap);
        n++;
        if (Number.isNaN(m + a + b)) continue;
        const dark = Math.min(a, b) - m, light = m - Math.max(a, b), q = dark > 6 || light > 6 ? (still && Math.abs(still[Math.round(y) * W + Math.round(x)] - m) < 9 ? 0.4 : 1) : 0;
        if (dark > 6) pos += Math.min(1, dark / 26) * q; else if (light > 6) neg += Math.min(1, light / 26) * q;
      }
      best = Math.max(best, Math.max(pos, neg) / n);
    }
  }
  return best;
}

// Genaue Lage des Putterschafts, von vorne gefilmt: die beste dünne Linie von den Händen nach unten.
// Zurück kommt der Punkt der Linie ein Stück unter den Händen: [x, y, Steigung dx/dy, Deutlichkeit 0 bis 1].
export function shaftLine(ctx, hand, torso) {
  const R = Math.ceil(torso * 1.7), x0 = Math.max(0, Math.floor(hand[0] - R * 0.8)), y0 = Math.max(0, Math.floor(hand[1]));
  const w = Math.min(ctx.canvas.width - x0, Math.ceil(R * 1.6)), h = Math.min(ctx.canvas.height - y0, R);
  if (w < 20 || h < torso * 0.8) return null;
  const px = ctx.getImageData(x0, y0, w, h).data, lum = new Float32Array(w * h);
  for (let i = 0; i < lum.length; i++) lum[i] = gray(px, i);
  const at = (x, y) => { // zwischen den Bildpunkten mitteln
    const u = x - x0, v = y - y0, a = Math.floor(u), b = Math.floor(v);
    if (a < 0 || b < 0 || a >= w - 1 || b >= h - 1) return NaN;
    const f = u - a, g = v - b, i = b * w + a;
    return (lum[i] * (1 - f) + lum[i + 1] * f) * (1 - g) + (lum[i + w] * (1 - f) + lum[i + w + 1] * f) * g;
  };
  const gap = Math.max(2.5, torso * 0.026), from = torso * 0.35, to = Math.min(torso * 1.45, h - 2), dy = Math.max(1, torso * 0.014), low = hand[1] + torso * 1.1;
  const score = (x, k) => {
    let light = 0, dark = 0, n = 0;
    for (let r = from; r < to; r += dy) {
      const y = hand[1] + r, X = x + (y - low) * k, m = at(X, y), a = at(X - gap, y), b = at(X + gap, y);
      if (Number.isNaN(m + a + b)) continue;
      n++;
      light += Math.min(1, Math.max(0, m - Math.max(a, b)) / 26); dark += Math.min(1, Math.max(0, Math.min(a, b) - m) / 26);
    }
    return n > 10 ? Math.max(light, dark) / ((to - from) / dy) : 0;
  };
  let best = [0, 0, -1];
  const seek = (cx, ck, rx, rk, sx, sk) => { for (let k = ck - rk; k <= ck + rk + 1e-9; k += sk) for (let x = cx - rx; x <= cx + rx + 1e-9; x += sx) { const q = score(x + (rx > torso * 0.05 ? (low - hand[1]) * k : 0), k); if (q > best[2]) best = [x + (rx > torso * 0.05 ? (low - hand[1]) * k : 0), k, q]; } };
  seek(hand[0], 0, torso * 0.14, 0.5, Math.max(1, gap * 0.4), 0.025);
  seek(best[0], best[1], gap * 0.5, 0.02, 0.25, 0.005);
  return [best[0], low, best[1], best[2]];
}
