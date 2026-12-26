import { buildMotion, realTime, SwingError } from './motion.js';
import { FORWARD } from './putt.js';
import { leaves } from './ball.js';

// Wo im Ausschnitt ist der Putt, und wie stark ist das Video verlangsamt? Vom Umkehrpunkt bis zum Ball
// dauert es bei fast allen Putts gleich lang, daran lässt sich eine Zeitlupe erkennen.
// Von der Seite ist dieser kurze Weg ungenau zu messen. Dort zählt die ganze Bewegung vom Ausholen bis zum Ausschwingen.
const WHOLE = 1.5, strange = (m) => Math.abs(Math.log2(m.view === 'side' ? ((m.ph.finish - m.ph.start) * m.dt) / WHOLE : m.stroke.down / FORWARD));

export function locate(raw, opts, fixed) {
  let best = null, error = null;
  for (const slow of fixed ? [fixed] : [1, 2, 4, 8]) {
    try {
      const m = buildMotion(realTime(raw, slow), { ...opts, rough: true });
      const off = strange(m);
      if (!best || off < best.off - (m.view === 'side' ? 0.75 : 0.4)) best = { off, slow, hit: m.time(m.ph.impact) * slow, start: m.time(m.ph.start) * slow, top: m.time(m.ph.top) * slow, end: m.time(m.ph.finish) * slow };
    } catch (e) { if (!(e instanceof SwingError)) throw e; error ??= e; }
  }
  // Mehrere Bewegungen am Ball: Der echte Putt ist der, bei dem der Ball danach weg ist
  const gone = [], away = leaves(raw);
  // Verschwinden mehrere Flecken fast gleichzeitig, hat sich die Kamera bewegt oder jemand geht durchs Bild
  const alone = (q) => away.filter((o) => Math.abs(o.t - q.t) < 0.25).length < 4;
  for (const { t } of away.filter((q) => !q.roll && alone(q))) if (gone.length < 8 && gone.every((q) => Math.abs(q - t) > 0.25)) gone.push(t);
  for (const t of gone) {
    if (best && Math.abs(best.hit - t) < 0.12 * best.slow + 0.06) break;
    let found = null;
    for (const slow of fixed ? [fixed] : [1, 2, 4, 8]) for (const [before, after] of [[2.4, 1.2], [1.8, 0.8], [3, 1], [2, 2]]) {
      const cut = { ...raw, frames: raw.frames.filter((f) => f.t > t - before * slow && f.t < t + after * slow) };
      if (cut.frames.length < 20) continue;
      try {
        const m = buildMotion(realTime(cut, slow), { ...opts, rough: true, ballAt: t / slow }), hit = m.time(m.ph.impact) * slow, off = strange(m);
        if ((m.ph.finish - m.ph.impact) * m.dt < 0.15 || Math.abs(hit - t) > 0.25 * slow || off > 1.6 || (found && off > found.off - (slow > found.slow ? 0.4 : 0.05))) continue;
        found = { off, slow, ballAt: t, hit, start: m.time(m.ph.start) * slow, top: m.time(m.ph.top) * slow, end: m.time(m.ph.finish) * slow };
      } catch (e) { if (!(e instanceof SwingError)) throw e; }
    }
    if (found) { best = found; break; }
  }
  // Der Ball rollt sicher los, aber ein Pendeln dazu ist nicht zu erkennen: Dann gilt der Ball. Ein Treffmoment, zu dem er
  // schon weg ist, wäre falsch. Beginn und Umkehrpunkt sind hier nur geschätzt, das sagt die App auch dazu
  const free = away.filter((q) => q.roll), slow = best?.slow > 1 ? 2 : 1;
  // Beginnt genau da die Bewegung oder ihre Umkehr, war es der helle Putterkopf
  const move = free.find((q) => !best || (best.ballAt == null || best.slow > 1) && best.hit > q.t + 0.4 * best.slow && Math.abs(q.t - best.start) > 0.3 * best.slow && Math.abs(q.t - best.top) > 0.3 * best.slow);
  if (move) {
    const { t } = move, forced = { begin: t - 1.05 * slow, top: t - 0.35 * slow, hit: t, end: t + 0.8 * slow };
    if (forced.begin > raw.frames[0].t + 0.1) best = { off: 9, slow, ballAt: t, hit: t, start: forced.begin, end: forced.end, forced };
  }
  if (!best) throw error;
  const roll = free.find((q) => Math.abs(q.t - best.hit) < 0.3 * best.slow)?.roll;
  return roll ? { ...best, roll } : best;
}

// Nur die Bilder rund um den gefundenen Putt. Enger ist genauer, der Putt muss im Ausschnitt aber noch gefunden werden
export function trim(raw, hit, opts) {
  if (hit.ballAt != null) raw = { ...raw, ballAt: hit.ballAt };
  if (hit.roll) raw = { ...raw, roll: hit.roll };
  if (hit.forced) raw = { ...raw, forced: hit.forced };
  for (const [before, after] of [[0.8, 0.6], [0.5, 0.4], [1.2, 1], [0.3, 0.3], [1.8, 1.6]]) {
    const cut = { ...raw, frames: raw.frames.filter((f) => f.t >= hit.start - before * hit.slow - 1e-3 && f.t <= hit.end + after * hit.slow + 1e-3) };
    try { const m = buildMotion(realTime(cut, hit.slow), opts); if (Math.abs(m.time(m.ph.impact) * hit.slow - hit.hit) < 0.25 * hit.slow) return cut; } catch (e) { if (!(e instanceof SwingError)) throw e; }
  }
  return raw;
}
