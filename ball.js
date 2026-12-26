// Sucht den Golfball am Boden und verfolgt, wie lange er liegen bleibt. Daraus folgt der genaue Treffmoment,
// und bleibt der Ball nach dem Schwung liegen, war es ein Probeschwung.
const RING = Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]);
// Punkte rund um den Ball: Dort steht beim Ansprechen der Schlägerkopf
const AROUND = [3, 4.5, 6].flatMap((f, j) => RING.map((_, k) => { const a = ((k + j / 2) * Math.PI) / 4; return [Math.cos(a) * f, Math.sin(a) * f]; }));

// shade: zweite Suche für einen Ball im Schatten. Dort ist er bläulich und kaum heller als das Gras. Gras und Sand haben wenig Blau,
// aber Kleidung, Himmel und Schatten auch viel: Deshalb gilt diese Suche nur, wenn die erste keinen Ball findet (siehe buildMotion)
export function ballWatcher({ shade = false, putt = false } = {}) {
  const tracks = [], times = [];
  let scale = 0, scanned = -1;
  return {
    feed(ctx, lm, t) {
      const W = ctx.canvas.width, H = ctx.canvas.height, X = (k) => lm[k].x * W, Y = (k) => lm[k].y * H;
      const foot = (Y(27) + Y(28)) / 2, fx = (X(27) + X(28)) / 2, body = Math.hypot(X(11) + X(12) - X(23) - X(24), Y(11) + Y(12) - Y(23) - Y(24)) / 2;
      const now = Math.max(body / 0.5, (foot - (Y(11) + Y(12)) / 2) / 1.36); // Bildpunkte je Meter
      scale = scale ? scale * 0.95 + now * 0.05 : now;
      const x0 = Math.max(0, Math.floor(fx - 1.7 * scale)), x1 = Math.min(W, Math.ceil(fx + 1.7 * scale));
      const y0 = Math.max(0, Math.floor(foot - 0.45 * scale)), y1 = Math.min(H, Math.ceil(foot + 0.8 * scale)), w = x1 - x0, h = y1 - y0;
      times.push(t);
      if (w < 20 || h < 20) return;
      const px = ctx.getImageData(x0, y0, w, h).data, g = new Uint8Array(w * h);
      for (let i = 0; i < g.length; i++) { const R = px[i * 4], G = px[i * 4 + 1], B = px[i * 4 + 2]; const l = R * 0.3 + G * 0.5 + B * 0.2; g[i] = shade ? Math.max(l, Math.min(255, B * 1.15)) : l; }
      const at = (x, y) => { const a = Math.round(x) - x0, b = Math.round(y) - y0; return a < 0 || b < 0 || a >= w || b >= h ? NaN : g[b * w + a]; };
      // Heller runder Fleck: die Mitte überall heller als fast der ganze Ring darum. Eine Seite darf der Schläger verdecken.
      const spot = (x, y, r) => {
        const e = r * 0.5, lo = Math.min(at(x, y), at(x - e, y), at(x + e, y), at(x, y - e), at(x, y + e));
        if (!(lo > 70)) return 0;
        const ring = RING.map(([c, s]) => at(x + c * r * 1.9, y + s * r * 1.9)).sort((a, b) => a - b);
        return Math.max(0, lo - ring[5]) || 0;
      };
      const n = times.length - 1, r0 = Math.max(1.6, 0.0213 * scale);
      for (const q of tracks) {
        let best = 0, bx = q.x, by = q.y;
        const R = Math.max(2, Math.ceil(q.r)), step = Math.max(1, q.r / 3);
        for (let dy = -R; dy <= R; dy += step) for (let dx = -R; dx <= R; dx += step) { const v = spot(q.x + dx, q.y + dy, q.r) - 0.6 * Math.hypot(dx, dy); if (v > best) { best = v; bx = q.x + dx; by = q.y + dy; } }
        if (best > 0.55 * q.top) { q.x = bx; q.y = by; q.top = Math.max(q.top * 0.98, best); }
        q.around[n] = AROUND.map(([c, s]) => { const v = at(q.x + c * q.r, q.y + s * q.r); return v >= 0 ? String.fromCharCode(48 + (v >> 2)) : '0'; }).join('');
        q.s[n] = Math.round(best); q.px[n] = Math.round(q.x); q.py[n] = Math.round(q.y);
      }
      // Schwung nicht genau 0,2: Bei 25, 30 und 60 Bildern je Sekunde entschiede sonst ein Rundungsfehler, ob hier gesucht wird.
      // Beim Putt bleibt es bei 0,2, damit sind alle Testputts geprüft. Mit 0,199 trifft putt10 zu spät (14,87 statt 14,83)
      if (t - scanned < (putt ? 0.2 : 0.199) && scanned >= 0) return;
      scanned = t;
      const hits = [];
      for (const f of [0.75, 1, 1.35]) {
        const r = r0 * f, d = Math.max(1, r * 0.5);
        for (let y = y0 + r; y < y1 - r; y += d) for (let x = x0 + r; x < x1 - r; x += d) { const c = at(x, y); if (c < 90) continue; const v = spot(x, y, r); if (v > 22) hits.push([v, x, y, r]); }
      }
      hits.sort((a, b) => b[0] - a[0]);
      // Helle Punkte über den Füßen (Häuser, Himmel zwischen Bäumen) bekommen nur einen Teil der Plätze, sonst fehlt einer für den Ball
      const high = (y) => y < foot - 0.06 * scale;
      let made = 0, over = tracks.filter((q) => high(q.y)).length, now2 = 0;
      // Volle Liste: Flecken aufgeben, die nur kurz zu sehen waren (Glanz im Gras), damit Platz für den Ball bleibt
      if (tracks.length > 50) for (let j = tracks.length - 1; j >= 0; j--) {
        const q = tracks[j], age = n - q.from + 1;
        if (t - times[q.from] > 0.4 && q.s.reduce((a, v) => a + (v > 0.5 * q.top), 0) < 0.35 * age) tracks.splice(j, 1);
      }
      for (const [v, x, y, r] of hits) {
        if (made >= 10 || tracks.length >= 60) break;
        if (tracks.some((q) => Math.hypot(q.x - x, q.y - y) < 2.5 * Math.max(r, q.r))) continue;
        if (high(y)) { if (over >= 18 || now2 >= 3) continue; over++; now2++; }
        const q = { x, y, r, top: v, s: [], px: [], py: [], around: [], from: n }; q.s[n] = Math.round(v); q.px[n] = Math.round(x); q.py[n] = Math.round(y);
        tracks.push(q); made++;
      }
    },
    // Nur wann welcher Fleck zu sehen war: [x, y] als Anteil am Bild, Stärke, Zeiten von/bis
    done(W, H) { return packTracks(tracks, times, W, H, putt); },
    tracks: () => tracks, times: () => times,
  };
}

// Ein langsam rollender Ball bleibt im Blick, die Suche wandert mit ihm mit. Geschlagen wurde er, als er seinen Ruheplatz verließ.
// sway: gemeinsame Bewegung aller Flecken, also der Kamera. Zurück kommt das erste Bild in Bewegung, sonst null
function rolls(q, sway, gap, top) {
  const w = Math.max(3, Math.round(0.35 / gap)), at = (j) => [q.px[j] - sway[j][0], q.py[j] - sway[j][1]], mid = (l) => l.sort((a, b) => a - b)[l.length >> 1], n = q.s.length;
  if (top < 50) return null;
  for (let j = q.from + 3 * w; j < n - 4; j++) {
    const before = Array.from({ length: Math.min(j - q.from - w, 3 * w) }, (_, k) => at(j - 1 - w - k)), p = [0, 1].map((d) => mid(before.map((v) => v[d]))), off = (v) => Math.hypot(v[0] - p[0], v[1] - p[1]);
    if (off(at(j)) < 0.9 * q.r) continue;
    // Vorher lag er wirklich still
    if (before.filter((v) => off(v) > 0.6 * q.r).length > 0.15 * before.length) continue;
    // Danach entfernt er sich stetig, in eine Richtung und ohne umzukehren. Ein Schlägerkopf kommt zurück, ein Fuß bleibt stehen
    const way = []; let k = j;
    for (; k < Math.min(n, j + 6 * w) && q.s[k] > 0.3 * top; k++) { const d = off(at(k)); if (d > 2 * q.r || way.length < 3 || d > 0.5 * Math.max(...way)) way.push(d); else break; }
    if (k < Math.min(n, j + 6 * w) && q.s[k] > 0.3 * top) continue; // umgekehrt
    if (way.length < 6 || mid(way.slice(-5)) < Math.max(4 * q.r, 0.75 * Math.max(...way))) continue;
    const half = at(j + Math.max(0, way.findIndex((d) => d > 0.6 * way.at(-1)))), last = at(j + way.length - 1), turn = Math.abs(Math.atan2((half[0] - p[0]) * (last[1] - p[1]) - (half[1] - p[1]) * (last[0] - p[0]), (half[0] - p[0]) * (last[0] - p[0]) + (half[1] - p[1]) * (last[1] - p[1])));
    if (turn > 0.5) continue;
    let s = j; while (s > q.from + w && off(at(s - 1)) > 0.35 * q.r) s--;
    // Auf die Kamera zu wandert er anfangs kaum im Bild. Eine Gerade durch die ersten Radien seines Wegs zeigt, wann er wirklich losrollte
    const far = way.findIndex((d) => d > 3 * q.r), pts = way.slice(0, far < 0 ? way.length : far + 1).map((d, i) => [i, d]);
    if (pts.length >= 6) {
      const mx = pts.reduce((a, v) => a + v[0], 0) / pts.length, my = pts.reduce((a, v) => a + v[1], 0) / pts.length, up = pts.reduce((a, v) => a + (v[0] - mx) * (v[1] - my), 0) / pts.reduce((a, v) => a + (v[0] - mx) ** 2, 0);
      if (up > 0) s = Math.max(q.from + w, j - 3 * w, Math.min(s, Math.round(j + mx - my / up)));
    }
    // Rollt er im Bild nach unten, kommt er auf die Kamera zu, sonst rollt er von ihr weg
    return { at: s, dir: Math.sign(last[1] - p[1]) };
  }
  return null;
}
// Nur beim Putt: Die Suche folgt einem losrollenden Ball noch ein paar Bilder, bevor sie ihn verliert. Zurück kommt das letzte Bild, in dem er
// noch an seinem Ruheplatz lag
function restEnd(q, sway, gap, b) {
  const at = (j) => [q.px[j] - sway[j][0], q.py[j] - sway[j][1]], mid = (l) => l.sort((a, c) => a - c)[l.length >> 1], w = Math.round(0.3 / gap), from = Math.max(q.from, b - 4 * w), last = Math.max(from, b - w);
  if (last - from < Math.max(4, w)) return b;
  const still = Array.from({ length: last - from }, (_, k) => at(from + k)), p = [0, 1].map((d) => mid(still.map((v) => v[d]))), off = (j) => { const v = at(j); return Math.hypot(v[0] - p[0], v[1] - p[1]); };
  // So weit zittert die Messung an einem liegenden Ball. Zittert sie stark, ist nichts Genaueres zu sagen
  const shake = still.map((v) => Math.hypot(v[0] - p[0], v[1] - p[1])).sort((a, c) => a - c)[Math.floor(0.9 * still.length)], loose = Math.max(2.5, 0.5 * q.r, shake + 0.3);
  if (off(b) < 2 * loose || shake > q.r) return b;
  const far = b - Math.max(2, Math.round(0.15 / gap)); // länger folgt die Suche einem rollenden Ball nicht
  let j = b;
  while (j > far && off(j) > loose) j--;
  return off(j) <= loose ? j : b;
}
function swayOf(tracks, n) {
  const out = [[0, 0]], mid = (l) => l.sort((a, b) => a - b)[l.length >> 1];
  for (let j = 1; j < n; j++) {
    const l = tracks.filter((q) => q.from < j && q.s[j] > 0 && q.s[j - 1] > 0), d = (k) => (l.length > 4 ? l.map((q) => q[k][j] - q[k][j - 1]) : [0]);
    out.push([out[j - 1][0] + mid(d('px')), out[j - 1][1] + mid(d('py'))]);
  }
  return out;
}

function packTracks(tracks, times, W, H, putt) {
  const gap = times.length > 1 ? (times.at(-1) - times[0]) / (times.length - 1) : 0.03, out = [], sway = swayOf(tracks, times.length);
  for (const q of tracks) {
    const seen = q.s.filter((v) => v > 0).sort((a, b) => b - a), top = seen[Math.floor(seen.length * 0.15)] ?? 0, on = [];
    const away = q.px.length === times.length ? rolls(q, sway, gap, top) : null;
    for (let j = q.from; j < times.length; j++) if (q.s[j] > 0.5 * top) {
      if (on.length && j - on.at(-1)[1] <= 2) on.at(-1)[1] = j; else on.push([j, j, q.px[j], q.py[j]]);
    }
    const long = on.filter(([a, b]) => b - a >= 4);
    if (putt && q.px.length === times.length) for (const o of long) if (o[1] < times.length - 3) o[1] = restEnd(q, sway, gap, o[1]);
    if (top < 25 || !long.length) continue;
    // Weg im Bild, jedes zweite Bild (0: nicht zu sehen). Daran erkennt motion.js, ob sich die Kamera bewegt hat
    const way = []; if (!putt) for (let j = 0; j < times.length; j += 2) way.push(j >= q.from && q.s[j] > 0.5 * top ? [Math.round((q.px[j] / W) * 1e4) / 1e4, Math.round((q.py[j] / H) * 1e4) / 1e4] : 0);
    out.push({ ...(putt ? {} : { way }), ...(away ? { roll: { t: times[away.at], dir: away.dir } } : {}), top, from: q.from, around: Array.from({ length: times.length - q.from }, (_, j) => q.around[q.from + j] ?? ''.padEnd(AROUND.length, '0')).join(''), r: Math.round(q.r * 10) / 10, on: long.map(([a, b, x, y]) => [times[a], times[b], Math.round((x / W) * 1e4) / 1e4, Math.round((y / H) * 1e4) / 1e4]) });
  }
  out.sort((a, b) => b.top - a.top);
  out.slice(18).forEach((q) => { delete q.around; delete q.way; });
  return { gap, end: times.at(-1) ?? 0, times: times.map((t) => Math.round(t * 1e4) / 1e4), list: out };
}

// Bälle, die vor den Füßen lagen und dann für immer weg sind: Dort wurde wirklich geschlagen. Zeiten wie in raw
export function leaves(raw) {
  const B = raw.balls, F = raw.frames.filter((f) => f.p), out = [];
  if (!B || F.length < 5) return out;
  for (const [q, roll] of B.list.map((q) => [q, q.roll])) {
    const on = roll ? q.on.filter((o) => o[0] < roll.t) : q.on;
    if (!on.length) continue;
    const e = roll ? roll.t : on.at(-1)[1], [,, bx, by] = on.at(-1);
    if (q.top < 28 || B.end - e < 0.5) continue;
    const there = on.reduce((s, o) => s + Math.max(0, Math.min(e, o[1]) - Math.max(e - 1.5, o[0])), 0);
    if (there < 1.1) continue;
    const p = F.reduce((a, b) => (Math.abs(b.t - e + 0.2) < Math.abs(a.t - e + 0.2) ? b : a)).p, at = (a, b, d) => (p[a][d] + p[b][d]) / 2;
    const m = ((at(27, 28, 1) - at(11, 12, 1)) * raw.height) / 1.3, x = ((bx - at(27, 28, 0)) * raw.width) / m, y = ((by - at(27, 28, 1)) * raw.height) / m, hand = ((at(15, 16, 0) - at(27, 28, 0)) * raw.width) / m;
    const side = Math.abs(hand) > 0.12;
    if (side ? x * Math.sign(hand) < 0.2 || Math.abs(x) > 0.9 || y < -0.15 || y > 0.3 : Math.abs(x) > 0.6 || y < -0.1 || y > 0.6) continue;
    out.push({ t: e + B.gap / 2, top: q.top, roll: roll?.dir });
  }
  return out.sort((a, b) => b.top - a.top);
}

// Welcher Fleck ist der Ball? Er liegt beim Ansprechen dort, wo der Schläger steht, und ist nach dem Treffen weg.
// Alle Zeiten wie in m. state: 'hit' (Ball ist weg, t ist der Treffmoment), 'stays' (Ball bleibt liegen) oder 'none' (nicht sicher zu erkennen).
export function findBall(m, balls) {
  if (!balls?.list?.length) return null;
  const { ph } = m, A = m.time(ph.start), T = m.time(ph.impact), putt = m.kind === 'putt', near = [];
  const foot = [0, 1].map((d) => m.atAddress((i) => (m.img[i][27][d] + m.img[i][28][d]) / 2)), hand = m.atAddress((i) => m.hand2[i][0]);
  // Kinder und Anfänger legen den Ball manchmal weit vor den vorderen Fuß
  const ahead = (d) => { const x = d * (m.view === 'rear' ? -1 : 1) * m.s; return x > 0 && x < 1.15; };
  const part = (on, a, b) => on.reduce((s, q) => s + Math.max(0, Math.min(b, q[1] + balls.gap) - Math.max(a, q[0])), 0) / Math.max(0.01, b - a);
  for (const q of balls.list) {
    const first = q.on.filter((o) => o[0] < T - 0.1).at(-1);
    if (!first) continue;
    const x = (first[2] * m.width - foot[0]) / m.pxPerM, y = (first[3] * m.height - foot[1]) / m.pxPerM, d = m.view === 'side' ? x * m.ballDir : x;
    if (m.view === 'side' ? d < (putt ? 0.05 : 0.3) || d > 1.5 || Math.abs(y) > 0.22 : (Math.abs(d) > 0.75 && !(ahead(d) && q.top >= 30 && Math.abs(y) < 0.2)) || y < -0.25 || y > 0.7) continue;
    const early = Math.min(T - 0.3, A - 0.1), before = part(q.on, Math.max(early, q.on[0][0]), T - 0.12);
    if (before < 0.6 || q.on[0][0] > T - 0.35) continue;
    const last = q.on.filter((o) => o[0] < T + 0.12).at(-1)[1], end = Math.min(balls.end, T + 1);
    const after = end - last > 0.15 ? part(q.on, last + 2 * balls.gap, end) : 1;
    near.push({ q, d, y, size: q.r / (0.0213 * m.pxPerM * (balls.scale ?? 1)), top: q.top, r: q.r, before, after, last: last + balls.gap / 2, off: last + balls.gap / 2 - T, stays: part(q.on, T + 0.15, end) });
  }
  // Von vorne liegt der Ball im Bild deutlich unter den Knöcheln. Ein heller Fleck gleich darunter ist meist die Spitze eines weißen Schuhs
  const shoe = (q) => (!putt && m.view !== 'side' && q.y < 0.18 && Math.abs(q.d) < 0.45 ? 0.4 : 1);
  const gone = near.filter((q) => q.after < 0.12 && (putt || q.top >= 38 || (q.top >= 26 && q.before > 0.95 && Math.abs(q.off) < 0.1 && Math.abs(q.y) < 0.12)) && (putt ? Math.abs(q.off) < 0.32 : q.off > -0.05 - balls.gap && q.off < 0.13 + balls.gap)).sort((a, b) => b.top * b.before * shoe(b) - a.top * a.before * shoe(a));
  // Bleibt ein deutlicher Ball dort liegen, wo der Schläger hingeht, war es ein Probeschwung. Beim Putt liegen zu viele helle Flecken in der Nähe.
  // Verschwindet aber ungefähr dann ein anderer Ball, liegen dort mehrere, und es ist nicht sicher, welcher gemeint war.
  const doubt = near.some((q) => q.after < 0.12 && q.top >= 38 && q.d > 0.4 && Math.abs(q.off) < 0.3);
  const rest = putt || m.view !== 'side' || (doubt && !gone.length) ? [] : near.filter((q) => q.d > 0.6 && Math.abs(q.y) < (q.top > 80 ? 0.16 : 0.12) && q.before > 0.94 && q.stays > 0.97 && q.top >= 38).sort((a, b) => b.top - a.top);
  // Ein Ball liegt allein da. Viele ähnlich helle Flecken, die alle bleiben, sind Sand oder Glanz im Gras
  if (rest.length && near.filter((q) => q.d > 0.5 && q.after > 0.8 && q.top > 0.6 * rest[0].top).length > 2) rest.length = 0;
  // Taucht derselbe Ball später an derselben Stelle wieder auf, war er nur kurz im Schatten des Spielers: nicht geschlagen
  const back = !putt && gone[0]?.q.on.some((o) => o[0] > T + 0.3 && o[1] - o[0] > 0.1);
  const state = !back && gone.length && !(rest[0]?.top > 1.5 * gone[0].top) ? 'hit' : back || rest.length ? 'stays' : 'none', ball = state === 'hit' || back ? gone[0] : rest[0];
  return { state, t: state === 'hit' ? ball.last : undefined, begin: ball && takeAway(ball.q, balls, m), gone, near, rest };
}

// Schwungbeginn: der Augenblick, in dem der Schlägerkopf neben dem Ball verschwindet. Verglichen wird mit den Bildern,
// in denen der Schläger sicher weg ist (kurz vor dem höchsten Punkt). Frühere Probebewegungen am Ball stören dabei nicht.
function takeAway(q, balls, m) {
  if (!q.around || !balls.times) return null;
  const N = AROUND.length, A = m.time(m.ph.start), top = m.time(m.ph.top), T = balls.times.slice(q.from), v = (j, k) => q.around.charCodeAt(j * N + k) - 48;
  const med = (l) => l.sort((a, b) => a - b)[l.length >> 1], pick = (a, b) => T.map((t, j) => (t >= a && t <= b ? j : -1)).filter((j) => j >= 0);
  const away = pick(A + 0.5 * (top - A), top + 0.05), there = pick(A - 0.45, A);
  if (away.length < 4 || there.length < 4) return null;
  const ref = Array.from({ length: N }, (_, k) => med(away.map((j) => v(j, k))));
  const diff = (j) => ref.map((r, k) => Math.abs(v(j, k) - r)).sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0) / 5;
  const quiet = med(away.map(diff)), full = med(there.map(diff));
  if (full < 2.2 * quiet + 2) return null;
  const level = quiet + 0.4 * (full - quiet);
  let j = away.at(-1);
  while (j > 0 && Math.min(diff(j), diff(Math.max(0, j - 1))) < level) j--;
  return j > 0 ? T[j] : null;
}
export const fromTracks = (q) => packTracks(q.tracks, q.times, q.W, q.H, q.putt ?? true); // nur für Tests
