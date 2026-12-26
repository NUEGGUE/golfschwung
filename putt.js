// Findet einen Putt: Ansprechen, Umkehrpunkt, Treffmoment und Ende. Anders als beim vollen Schwung
// bleiben die Hände unten und pendeln nur einige Zentimeter. Gesucht wird deshalb diese Pendelbewegung.

function gauss(xs, sigma) {
  const r = Math.max(1, Math.ceil(sigma * 2.5)), g = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / sigma) ** 2));
  return xs.map((_, i) => { let s = 0, w = 0; for (let k = -r; k <= r; k++) { const q = g[k + r]; s += q * xs[Math.min(xs.length - 1, Math.max(0, i + k))]; w += q; } return s / w; });
}
const slope = (xs, dt) => xs.map((_, i) => { const a = Math.max(0, i - 1), b = Math.min(xs.length - 1, i + 1); return (xs[b] - xs[a]) / ((b - a) * dt); });
const middle = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };

// Eine Kurve, die das Pendeln am deutlichsten zeigt. Von vorne ist das der Weg der Hände im Bild (in cm).
// Von der Seite laufen die Hände auf die Kamera zu: Dort zählen Schulterkippen, Schulterdrehung und Tiefe gemeinsam.
function pendulum(img, cam, pxPerM, dt, side) {
  const cm = (v) => (v / pxPerM) * 100, foot = middle(img.map((p) => (p[27][0] + p[28][0]) / 2));
  const hand = img.map((p) => cm((p[15][0] + p[16][0]) / 2 - foot));
  if (!side) return gauss(hand, 0.04 / dt);
  const raw = [hand, img.map((p) => cm(p[11][1] - p[12][1])), img.map((p) => cm(p[11][0] - p[12][0])),
    cam.map((w) => ((w[15][2] + w[16][2] - w[23][2] - w[24][2]) / 2) * 100)];
  const z = raw.map((x) => {
    const s = gauss(x, 0.06 / dt), noise = 0.25 + Math.sqrt(x.reduce((q, v, i) => q + (v - s[i]) ** 2, 0) / x.length) * 3;
    return s.map((v) => v / noise);
  });
  const v = z.map((x) => slope(x, dt));
  let u = z.map(() => 1);
  for (let it = 0; it < 40; it++) {
    const p = v[0].map((_, i) => u.reduce((s, q, k) => s + q * v[k][i], 0));
    u = v.map((x) => x.reduce((s, q, i) => s + q * p[i], 0));
    const L = Math.hypot(...u) || 1; u = u.map((q) => q / L);
  }
  return z[0].map((_, i) => u.reduce((s, q, k) => s + q * z[k][i], 0));
}

// Zusammenhängende Bewegungen in eine Richtung, von der schnellsten Stelle aus nach beiden Seiten verfolgt
function moves(v, dt) {
  const n = v.length, top = Math.max(...v.map(Math.abs)), near = Math.round(0.12 / dt), dip = Math.round(0.07 / dt), out = [];
  for (let i = 1; i < n - 1; i++) {
    const h = Math.abs(v[i]);
    if (h < 0.1 * top) continue;
    let peak = true;
    for (let k = Math.max(0, i - near); k <= Math.min(n - 1, i + near) && peak; k++) if (Math.sign(v[k]) === Math.sign(v[i]) && (Math.abs(v[k]) > h || (Math.abs(v[k]) === h && k < i))) peak = false;
    if (!peak) continue;
    const go = (d) => { let e = i, miss = 0; for (let k = i + d; k >= 0 && k < n; k += d) { if (v[k] * Math.sign(v[i]) > 0.1 * h) { e = k; miss = 0; } else if (++miss > dip || v[k] * Math.sign(v[i]) < -0.05 * h) break; } return e; };
    const a = go(-1), b = go(1), old = out.at(-1);
    if (old && old.a === a && old.b === b) continue;
    if (old && old.sign === Math.sign(v[i]) && a <= old.b) { old.a = Math.min(old.a, a); old.b = Math.max(old.b, b); old.peak = Math.max(old.peak, h); continue; }
    out.push({ a, b, sign: Math.sign(v[i]), peak: h });
  }
  return out;
}

// Ein sehr kurzer Putt geht neben dem, was danach passiert (aufrichten, losgehen), leicht unter.
// Findet sich im ganzen Ausschnitt nichts, wird nur die Zeit kurz vor dem Aufrichten angesehen.
export function findPutt(d) {
  const whole = search(d);
  if (whole) return whole;
  const { img, pxPerM, dt } = d, n = img.length, h = gauss(img.map((p) => (p[27][1] + p[28][1] - p[7][1] - p[8][1]) / 2 / pxPerM), 0.1 / dt);
  let up = Math.round(1.5 / dt);
  const low = (i) => middle(h.slice(Math.max(0, i - Math.round(1.5 / dt)), i));
  while (up < n && !(h[up] > low(up) + 0.03 && h[Math.min(n - 1, up + Math.round(0.5 / dt))] > low(up) + 0.055)) up++;
  if (up >= n) return null;
  for (const [before, after] of [[2, 0.2], [2.4, 0], [1.7, 0.4], [2.8, 0.1]]) {
    const a = Math.max(0, up - Math.round(before / dt)), b = Math.min(n, up + Math.round(after / dt)), cut = (x) => x && x.slice(a, b);
    if (b - a < 1 / dt) continue;
    const r = search({ ...d, near: d.near == null ? null : d.near - a, img: cut(d.img), cam: cut(d.cam), club: cut(d.club), stir: cut(d.stir) });
    if (!r) continue;
    for (const k of Object.keys(r.ph)) if (k !== 'finishSeen') r.ph[k] += a;
    r.stroke = [...new Array(a).fill(0), ...r.stroke, ...new Array(n - b).fill(r.stroke.at(-1))];
    return { ...r, weak: true };
  }
  return null;
}

// Liefert die Phasen oder null. stroke: Lage der Hände, 0 = Ansprechen, -1 = Umkehrpunkt, darüber hinaus der Durchschwung
// Von vorne ist zusätzlich der Schaft messbar. Er schlägt weiter aus als die Hände und zeigt die Zeitpunkte deshalb genauer.
function search(d) {
  const { img, cam, pxPerM, dt, side, club, gap } = d, n = img.length, s = pendulum(img, cam, pxPerM, dt, side), calm = posture(d);
  const meets = (h) => d.near == null || Math.abs(h.impact - d.near) <= 0.24 / dt; // near: Dort ist der Ball verschwunden
  let all = strokes(d, s).filter(calm).filter(meets);
  const quiet = side && d.stir && calmMove(d, calm);
  if (quiet) return quiet;
  if (side && d.stir) all = all.filter((h) => Math.max(...gauss(d.stir, 0.05 / dt).slice(h.top, h.finish + 1)) >= STILL);
  if (!all.length) return null;
  // Nach Probeschwüngen kommt der echte Putt: der letzte, der ähnlich kräftig ist
  const best = Math.max(...all.map((h) => h.peak)), hand = all.filter((q) => q.peak > 0.5 * best).at(-1);
  let h = hand, path = s, precise = false;
  if (club) {
    const steady = club.map((_, i) => middle([club[Math.max(0, i - 2)], club[Math.max(0, i - 1)], club[i], club[Math.min(n - 1, i + 1)], club[Math.min(n - 1, i + 2)]]));
    const line = gauss(steady, 0.04 / dt), near = strokes(d, line).filter((q) => q.sign === hand.sign && Math.abs(q.impact - hand.impact) < 0.15 / dt && Math.abs(q.top - hand.top) < 0.2 / dt && q.back > hand.back).at(0);
    if (near) { h = near; path = line; precise = true; }
  }
  // Wie unsicher ist das Tempo? Ein Lagefehler von 1 bis 1,5 cm geteilt durch die Geschwindigkeit an der jeweiligen Stelle
  const speed = (i) => Math.max(1, Math.abs(path[Math.min(n - 1, i + 1)] - path[Math.max(0, i - 1)]) / (2 * dt)), slip = precise ? 1 : 1.5;
  const early = path.findIndex((q, i) => i > h.start && Math.abs(q - h.rest) > 0.3 * h.back);
  // Von der Seite hat die Kurve keine Einheit cm, dort gilt ein fester Wert aus den Versuchen
  const loose = side ? 0.35 : Math.min(1, (slip / speed(h.impact) + gap / 2 + 0.015) / h.down + slip / speed(early) / (h.down * h.ratio));
  // Knicken die Handgelenke, läuft der Putter weiter als die Hände: das ist kein langer Durchschwung
  const through = [h.through / h.back, hand.through / hand.back].sort((a, b) => Math.abs(Math.log(a)) - Math.abs(Math.log(b)))[0];
  const half = (a, b) => Math.round((a + b) / 2);
  return {
    ph: { start: h.start, top: h.top, transition: h.top, impact: h.impact, finish: h.finish, back: half(h.start, h.top), down: half(h.top, h.impact), through: half(h.impact, h.finish), finishSeen: h.finish < n - 2 },
    stroke: s.map((q) => ((q - hand.rest) * hand.sign) / hand.back), backCm: side ? null : hand.back, through, sign: h.sign, tempo: h.ratio, down: h.down, loose, precise,
  };
}

// Bis zum Ball bleibt man beim Putten in seiner Haltung. Hebt sich der Kopf weit oder richtet sich der Oberkörper auf,
// ist es kein Putt, sondern zum Beispiel das Weggehen danach.
function posture({ img, pxPerM }) {
  const at = (p, a, b, d) => (p[a][d] + p[b][d]) / 2, lean = (p) => Math.atan2(Math.abs(at(p, 11, 12, 0) - at(p, 23, 24, 0)), at(p, 23, 24, 1) - at(p, 11, 12, 1)) * 57.3;
  return (h) => {
    const A = img[h.start], feet = (p, d) => at(p, 27, 28, d);
    let rise = 0, turn = 0;
    for (let i = h.start; i <= h.impact; i++) {
      const p = img[i], move = [0, 1].map((d) => at(p, 7, 8, d) - at(A, 7, 8, d) - (feet(p, d) - feet(A, d)));
      rise = Math.max(rise, -move[1]); turn = Math.max(turn, Math.abs(lean(p) - lean(A)));
      if (Math.hypot(...move) > POSTURE.head * pxPerM || turn > POSTURE.lean) return false;
    }
    // Hebt sich nur der Kopf und der Oberkörper bleibt unten, schaut die Person dem Ball schon nach
    return rise <= POSTURE.rise * pxPerM || turn >= POSTURE.still;
  };
}
// In den Testvideos hob sich der Kopf bis zum Ball höchstens 4 cm, beim Nachschauen danach mindestens 6 cm.
export const POSTURE = { head: 0.13, rise: 0.05, lean: 14, still: 6 }; // Meter und Grad

const STILL = 16;
// Von der Seite: aus der Unruhe im Bild rund um Hände und Schläger. Ein Putt ist dort: still, Bewegung, kurzer Halt, schnellere Bewegung.
function calmMove({ stir, dt, near }, calm) {
  const n = stir.length, w = Math.round(0.05 / dt), e0 = gauss(stir.map((_, i) => middle(stir.slice(Math.max(0, i - w), i + w + 1))), 0.04 / dt), low = [...e0].sort((a, b) => a - b)[Math.floor(n * 0.12)], e = e0.map((q) => Math.max(0, q - low)), hits = [];
  const isTop = (i) => { const r = Math.round(0.14 / dt); for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) if (e[k] > e[i] || (e[k] === e[i] && k < i)) return false; return true; };
  const max = Math.max(...e), peaks = e.map((_, i) => i).filter((i) => e[i] > 0.12 * max && isTop(i));
  for (const f of peaks) for (const b of peaks) {
    if (b >= f || f - b < 0.25 / dt || f - b > 1.3 / dt) continue;
    let top = b; for (let k = b; k <= f; k++) if (e[k] < e[top]) top = k;
    if (e[top] > 0.65 * e[b] || e[top] > 0.5 * e[f] || e[f] < 1.05 * e[b] || peaks.some((q) => q > b && q < f && e[q] > 0.6 * e[b])) continue;
    let start = b; while (start > 0 && e[start - 1] > 0.12 * e[b] && (e[start - 1] < e[start] || e[start] > 0.35 * e[b])) start--;
    let finish = f; while (finish < n - 1 && e[finish + 1] > 0.1 * e[f] && (e[finish + 1] < e[finish] || e[finish] > 0.35 * e[f])) finish++;
    // Treffmoment: Der Durchschwung kommt der Kamera näher und bewegt das Bild stärker. In sechs Videos mit bekanntem
    // Treffmoment lagen bis zum Ball 21 bis 32 % der Unruhe, im Mittel 26 %.
    const cap = 1.5 * middle(e.slice(top, finish + 1)), at = (k) => Math.min(cap, e[k]); // einzelne Spitzen nicht überbewerten
    let half = 0, impact = top; for (let k = top; k <= finish; k++) half += at(k) * 0.26;
    for (let q = 0; impact < finish && q < half; impact++) q += at(impact);
    // Am Umkehrpunkt steht der Putter kurz still: Es gilt die Mitte dieser Ruhe, nicht ihr erstes Bild
    let still = top; while (still < f && e[still + 1] <= e[top] + 0.02 * e[f]) still++;
    top = Math.round((top + still) / 2);
    const ratio = (top - start) / (impact - top);
    if (start < 2 || top - start < 0.25 / dt || ratio < 0.8 || ratio > 6 || finish - impact < 0.1 / dt) continue;
    hits.push({ start, top, impact, finish, peak: e[f], ratio });
  }
  // Kein klarer Halt am Umkehrpunkt, etwa weil sich der Körper mitbewegt: dann die ganze Bewegung
  // zwischen zwei ruhigen Stellen nehmen und nach der üblichen Zeiteinteilung eines Putts aufteilen
  if (!hits.length) {
    const line = 0.2 * middle(e.filter((q) => q > 0.15 * max));
    for (let i = 0; i < n; i++) if (e[i] > line) {
      let b = i, miss = 0, area = 0; for (let k = i; k < n && miss < 0.2 / dt; k++) { if (e[k] > line) { b = k; miss = 0; } else miss++; }
      for (let k = i; k <= b; k++) area += e[k];
      if (i > 0.2 / dt && b < n - 0.08 / dt && b - i > 0.75 / dt && b - i < 2.4 / dt) hits.push({ start: i, top: Math.round(i + 0.5 * (b - i)), impact: Math.round(i + 0.74 * (b - i)), finish: b, peak: area, ratio: 2 });
      i = b + 1;
    }
  }
  // Wer nur still am Ball steht, bewegt das Bild auch ein wenig. In den Testvideos blieb das unter 16, echte Putts lagen über 21
  const real = hits.filter((h) => near == null || Math.abs(h.impact - near) <= 0.24 / dt).filter((h) => Math.max(...e.slice(h.top, h.finish + 1)) >= STILL).filter(calm);
  if (!real.length) return null;
  const best = Math.max(...real.map((h) => h.peak)), h = real.filter((q) => q.peak > 0.5 * best).at(-1), half = (a, b) => Math.round((a + b) / 2);
  // Lage auf dem Pendel: aufsummierte Bewegung, zurück bis -1, danach vor
  const sum = (a, b) => { let q = 0; for (let k = a; k < b; k++) q += e[k]; return q || 1; }, back = sum(h.start, h.top), fore = sum(h.top, h.impact);
  const stroke = e.map(() => 0); let at = 0;
  for (let i = 0; i < n; i++) { stroke[i] = at; if (i >= h.start && i < h.top) at -= e[i] / back; else if (i >= h.top && i < h.finish) at += (e[i] / fore) * (i < h.impact ? 1 : 0.35); } // nach dem Ball bewegt derselbe Weg das Bild etwa dreimal so stark
  return {
    ph: { start: h.start, top: h.top, transition: h.top, impact: h.impact, finish: h.finish, back: half(h.start, h.top), down: half(h.top, h.impact), through: half(h.impact, h.finish), finishSeen: h.finish < n - 2 },
    stroke, backCm: null, through: at, sign: 1, tempo: h.ratio, down: (h.impact - h.top) * dt, loose: 0.5, precise: false,
  };
}

function strokes({ img, torsoPx, dt }, s) {
  const n = s.length, v = slope(s, dt), list = moves(v, dt), hits = [];
  const y = img.map((p) => (p[15][1] + p[16][1]) / 2), hx = img.map((p) => (p[23][0] + p[24][0]) / 2), hy = img.map((p) => (p[23][1] + p[24][1]) / 2);
  list.forEach((F, j) => {
    const B = list.slice(0, j).reverse().find((q) => q.sign !== F.sign);
    if (!B || F.a - B.b > 0.45 / dt) return;
    // Ruhelage: Mittel über den Stand direkt vor dem Rückschwung. Umkehrpunkt: größter Ausschlag dazwischen
    let turn = B.b;
    for (let k = B.b; k <= F.a; k++) if ((s[k] - s[turn]) * F.sign < 0) turn = k;
    // Nach einem Probeschwung geht das Zurückführen fast nahtlos in den Rückschwung über: an der kurzen Pause dazwischen trennen
    let first = B.a;
    const prev = list[list.indexOf(B) - 1];
    if (prev && prev.sign === F.sign && B.a - prev.b < 0.5 / dt) {
      const p = (i) => Math.abs(v[i]), peakAfter = (i) => Math.max(...v.slice(i, turn + 1).map(Math.abs)), low = [];
      let before = 0;
      for (let k = B.a; k < turn - 0.2 / dt; k++) { before = Math.max(before, p(k)); if (p(k) < 0.35 * Math.min(before, peakAfter(k))) low.push(k); }
      if (low.length) first = low.reduce((q, k) => (p(k) <= p(q) ? k : q));
    }
    let calm = first;
    while (calm > 0 && first - calm < 0.35 / dt && Math.abs(v[calm - 1]) < 0.12 * F.peak) calm--;
    const rest = middle(s.slice(calm, first + 1)), back = Math.abs(s[turn] - rest), all = Math.abs(s[F.b] - s[turn]);
    if (back < 2.5 || all < 1.15 * back || all > 6 * back) return;
    const cross = (from, level) => { let k = from; while (k < F.b && Math.abs(s[k] - s[turn]) * (k > turn ? 1 : -1) < level * (k > turn ? 1 : -1)) k++; const a = Math.abs(s[k - 1] - s[turn]), b = Math.abs(s[k] - s[turn]); return k - 1 + Math.max(0, Math.min(1, (level - a) / (b - a || 1))); };
    // Treffmoment: Die Hände sind wieder dort, wo sie beim Ansprechen waren
    const hit = cross(turn + 1, back);
    // Der Beginn ist zu langsam, um ihn direkt abzulesen. Er folgt aus dem gut messbaren Teil dazwischen (20 bis 80 % des Wegs einer Pendelbewegung)
    const a = cross(first + 1, 0.8 * back), b = cross(Math.ceil(a) + 1, 0.2 * back), begin = Math.max(calm, Math.min(a - 1, a - 0.72 * (b - a)));
    const ratio = (turn - begin) / Math.max(1, hit - turn), start = Math.round(begin), impact = Math.min(F.b, Math.round(hit));
    if (impact >= F.b || ratio < 0.8 || ratio > 7) return;
    // Die Hände bleiben dabei unten, und die Person bleibt stehen
    const part = (x) => x.slice(first, F.b + 1), span = (x) => Math.max(...part(x)) - Math.min(...part(x));
    if (span(y) > 0.45 * torsoPx || span(hx) > 0.35 * torsoPx || part(y).some((q, i) => q < part(hy)[i] - 0.15 * torsoPx)) return;
    hits.push({ start, top: turn, impact, finish: F.b, rest, ratio, down: (hit - turn) * dt, back, through: all - back, sign: F.sign, peak: F.peak });
  });
  return hits;
}

// Vom Umkehrpunkt bis zum Ball brauchen gute Spieler rund 0,34 s, fast unabhängig von der Puttlänge (Zeng u. a. 2026).
// Dauert es im Video ein Vielfaches davon, ist es eine Zeitlupe.
export const FORWARD = 0.335;

// Stellen, an denen jemand in Putthaltung steht: Hände zusammen und tief, Oberkörper geneigt, nicht in der Hocke
export function holds(list, D) {
  const ok = (f) => f.high < 0.25 && f.grip < 0.46 && f.lean > 12 && f.knee > 125, runs = [];
  let run = null, miss = 0;
  for (const f of list) {
    const stays = run && Math.abs(f.x - middle(run.map((q) => q.x))) < 0.5 * f.torso;
    if (ok(f) && (!run || stays)) { (run ??= []).push(f); miss = 0; } else if (run && (++miss > 1 || (ok(f) && !stays))) { runs.push(run); run = ok(f) ? [f] : null; miss = 0; }
  }
  if (run) runs.push(run);
  // Kurz aufgeschaut oder nachgefasst: Wer danach an derselben Stelle steht, ist noch beim selben Putt
  for (let i = runs.length - 1; i > 0; i--) {
    const a = runs[i - 1], b = runs[i], x = (r) => middle(r.map((q) => q.x));
    if (b[0].t - a.at(-1).t < 1.6 && Math.abs(x(a) - x(b)) < 0.5 * a[0].torso) runs.splice(i - 1, 2, [...a, ...b]);
  }
  return runs.filter((r) => r.length >= 4 && r.at(-1).t - r[0].t > 1).map((r) => {
    const end = Math.min(D, r.at(-1).t + 0.6), start = Math.max(0, r[0].t - 0.3, end - 20);
    const mid = r[r.length >> 1];
    return { up: start, start, end, slow: 1, at: mid.t, who: mid.who };
  });
}
