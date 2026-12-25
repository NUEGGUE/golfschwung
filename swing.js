// Ergänzt, was die Körpererkennung nicht liefert: die Schlägerrichtung und die Lage verdeckter Hände.
// Gemessenes hat immer Vorrang. Nur wo nichts zu sehen ist, füllt ein einfaches Schwungmodell die Lücke.
import { J, rad, unit, sub, mid, dist } from './motion.js';
import { DIRS } from './club.js';

// Glatte Kurve durch Stützstellen, ohne Überschwingen.
function curve(keys) {
  // Jede Stelle nur einmal: Endet das Video im Treffmoment, fallen sonst zwei zusammen und es wird durch null geteilt
  const k = [];
  for (const p of keys) if (!k.length || p[0] > k.at(-1)[0]) k.push(p);
  if (k.length === 1) return () => k[0][1];
  const d = k.slice(1).map((p, i) => (p[1] - k[i][1]) / (p[0] - k[i][0]));
  const m = k.map((_, i) => (i === 0 || i === k.length - 1 || d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  return (x) => {
    if (x <= k[0][0]) return k[0][1];
    if (x >= k.at(-1)[0]) return k.at(-1)[1];
    let i = 0;
    while (x > k[i + 1][0]) i++;
    const h = k[i + 1][0] - k[i][0], u = (x - k[i][0]) / h, u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * k[i][1] + (u3 - 2 * u2 + u) * h * m[i] + (3 * u2 - 2 * u3) * k[i + 1][1] + (u3 - u2) * h * m[i + 1];
  };
}
const step = (x, a, b) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
function gauss(xs, sigma) {
  const r = Math.ceil(sigma * 2.5), out = [];
  for (let i = 0; i < xs.length; i++) {
    const acc = xs[0].map(() => 0); let w = 0;
    for (let k = -r; k <= r; k++) {
      const g = Math.exp(-0.5 * (k / sigma) ** 2), q = xs[Math.min(xs.length - 1, Math.max(0, i + k))];
      w += g; q.forEach((v, j) => { acc[j] += g * v; });
    }
    out.push(acc.map((v) => v / w));
  }
  return out;
}

// Ausschlag des Pendels in Grad, aus dem Weg der Hände und ihrem Abstand zu den Schultern
function pendulumTurn(m) {
  const { stroke, ph } = m, arm = m.atAddress((i) => dist(mid(m.world[i][11], m.world[i][12]), mid(m.world[i][15], m.world[i][16])));
  let back = stroke.backCm;
  if (back === null) { // von der Seite nur grob aus der geschätzten Tiefe
    const x = (i) => (m.world[i][15][0] + m.world[i][16][0] - m.world[i][11][0] - m.world[i][12][0]) * 50;
    back = Math.min(16, Math.max(6, Math.abs(x(ph.top) - m.atAddress(x))));
  }
  const full = Math.min(28, (Math.atan2(back / 100, Math.max(0.35, arm)) * 180) / Math.PI);
  return (i) => { const j = Math.min(m.n - 1, Math.max(0, Math.round(i))); return i < ph.start ? 0 : Math.max(-1, Math.min(2.2, stroke.stroke[j])) * full; };
}

// Baumgrenzen und Horizonte sehen aus wie ein Schaft, wenn die Hände gerade auf ihrer Höhe sind. Der echte Schläger
// dreht sich vom Ausholen bis zum Abschwung um mehr als eine halbe Umdrehung: Eine Linie, die dabei fast die ganze
// Zeit in derselben Richtung steht, gehört zum Hintergrund und zählt kaum.
function withoutEdges(frames, m, putt) {
  const a = m.time(m.ph.back), b = m.time(m.ph.down), swing = frames.filter((f) => f.t >= a && f.t <= b);
  if (putt || swing.length < 8) return frames;
  const near = (c, k) => Math.max(c[(k + DIRS - 1) % DIRS], c[k], c[(k + 1) % DIRS]);
  // Ein lange oben gehaltener Schläger steht auch still. Er war aber zu Beginn des Ausholens noch nicht dort
  const early = swing.slice(0, Math.max(3, Math.round(swing.length / 5))), there = (k) => early.filter((f) => near(f.c, k) > 30 || outer(f, k) > 26).length > 0.5 * early.length;
  const fixed = Array.from({ length: DIRS }, (_, k) => there(k) && (swing.filter((f) => near(f.c, k) > 40).length > 0.7 * swing.length || swing.filter((f) => outer(f, k) > 34).length > 0.6 * swing.length));
  if (!fixed.some(Boolean)) return frames;
  return frames.map((f) => (f.t < a || f.t > b ? f : { ...f, c: f.c.map((v, k) => (fixed[k] ? v * 0.35 : v)), ...(f.o ? { o: f.o.map((v, k) => (fixed[k] ? v * 0.35 : v)) } : {}) }));
}

// Deutlichkeit weiter außen, wo kein Arm mehr hinreicht. Ältere gespeicherte Messungen haben sie nicht
const outer = (f, k) => (f.o ? Math.max(f.o[(k + DIRS - 1) % DIRS], f.o[k], f.o[(k + 1) % DIRS]) : 0);

// Ein Ufer, ein Waldrand oder ein Zaun läuft links und rechts der Hände weiter, ein Schläger nur auf einer Seite
function withoutThrough(frames, putt) {
  if (putt) return frames;
  return frames.map((f) => {
    if (!f.o) return f;
    // Hintergrund ist auf beiden Seiten ähnlich deutlich. Ist eine Seite viel klarer, liegt dort der Schläger
    const back = (q, k) => Math.max(...[-2, -1, 0, 1, 2].map((d) => q[(k + DIRS / 2 + d + DIRS) % DIRS]));
    const keep = f.o.map((_, k) => 1 - 0.65 * step(Math.min(outer(f, k), back(f.o, k)), 28, 45) * step(back(f.c, k) / Math.max(1, f.c[k]), 0.38, 0.47));
    return { ...f, c: f.c.map((v, k) => v * keep[k]), o: f.o.map((v, k) => v * keep[k]) };
  });
}

// Auch ein Arm sieht aus wie ein Schaft. Sind die Hände oben, zählen Linien vom Griff zu den Ellbogen und Schultern kaum
function withoutArms(frames, m, putt) {
  if (putt) return frames;
  return frames.map((f) => {
    const i = Math.min(m.n - 1, Math.max(0, Math.round(m.index(f.t)))), p = m.img[i], h = m.hand2[i], up = (p[11][1] + p[12][1]) / 2 + 0.25 * m.torsoPx;
    if (h[1] > up) return f;
    const dirs = [13, 14, 11, 12].filter((j) => p[j][2] > 0.3 && Math.hypot(p[j][0] - h[0], p[j][1] - h[1]) > 0.15 * m.torsoPx).map((j) => (Math.atan2(p[j][1] - h[1], p[j][0] - h[0]) / (2 * Math.PI)) * DIRS);
    return { ...f, c: f.c.map((v, k) => (dirs.some((d) => { const e = Math.abs(k - d) % DIRS; return Math.min(e, DIRS - e) < 3; }) ? v * (0.4 + 0.6 * step(outer(f, k), 25, 50)) : v)) };
  });
}

// Oben und im Finish liegen Arm und Schaft im Bild oft fast aufeinander. Der Schaft verrät sich dadurch, dass er als deutliche
// Linie dorthin wandert: Von jeder sehr deutlichen Linie aus wird deshalb von Bild zu Bild weitergesucht.
// Ein Arm bleibt dagegen die ganze Zeit in Richtung Ellbogen oder Schulter (bare: dort abgeschwächt).
// Zurück kommt je Bild die Richtung des so verfolgten Schafts oder -1
function follow(frames, bare, m, putt, more = 0.02) {
  const got = new Array(frames.length).fill(-1);
  if (putt || frames.length < 8) return got;
  const near = (c, k) => Math.max(c[(k + DIRS - 1) % DIRS], c[k], c[(k + 1) % DIRS]);
  for (const [a, b, seed] of [[m.time(m.ph.back), m.time(m.ph.transition) + more, 66], [m.time(m.ph.impact) + 0.2, Infinity, 56]]) {
    const ids = frames.map((f, j) => j).filter((j) => frames[j].t >= a && frames[j].t <= b);
    if (ids.length < 5) continue;
    const seeds = [];
    for (const j of ids) frames[j].c.forEach((v, k) => { if (v >= seed && v >= near(frames[j].c, k)) seeds.push([v, j, k]); });
    seeds.sort((x, y) => y[0] - x[0]);
    const paths = [];
    const tried = new Set();
    for (const [, j0, k0] of seeds) {
      if (tried.has(`${j0}/${k0}`)) continue;
      const path = new Map([[j0, k0]]);
      let sum = bare[j0].c[k0], free = bare[j0].c[k0] >= 45 ? 1 : 0;
      for (const way of [1, -1]) {
        let k = k0, last = j0, lost = 0, arm = bare[j0].c[k0] < 0.6 * frames[j0].c[k0];
        for (let j = j0 + way; j >= ids[0] && j <= ids.at(-1); j += way) {
          const reach = Math.min(15, Math.round(7 * Math.max(1, Math.abs(frames[j].t - frames[last].t) / m.gap)));
          let v = 0, at = -1;
          for (let d = -reach; d <= reach; d++) { const q = (k + d + DIRS) % DIRS, w = frames[j].c[q] - 1.5 * Math.abs(d); if (w > v) { v = w; at = q; } }
          if (v < 34) { if (++lost > 3) break; continue; }
          // Auf einen Arm darf der Schaft nur stetig zulaufen, nicht dorthin springen
          const hop = Math.abs(((at - k + 1.5 * DIRS) % DIRS) - DIRS / 2), on = bare[j].c[at] < 0.6 * frames[j].c[at];
          if (on && !arm && (lost || hop > 5)) break;
          arm = on; lost = 0; k = at; last = j; path.set(j, k); sum += bare[j].c[k]; if (bare[j].c[k] >= 45) free++; tried.add(`${j}/${k}`);
        }
      }
      // Der Schläger dreht sich, ein Arm steht fast still
      const turns = [...path.values()].map((k) => ((k - k0 + 1.5 * DIRS) % DIRS) - DIRS / 2), span = Math.max(...turns) - Math.min(...turns);
      if (path.size >= 5 && free >= 3 && span >= 9) paths.push({ sum, path });
    }
    for (const { path } of paths.sort((x, y) => y.sum - x.sum)) {
      const open = [...path].filter(([j]) => got[j] < 0);
      if (open.length >= 5) for (const [j, k] of open) got[j] = k;
    }
  }
  return got;
}

// Wann kehrt der Schläger oben um? Nur wo der Schaft davor und danach deutlich zu verfolgen ist, sonst null. Zeit wie in raw.
// Genau oben liegt er oft vor Armen oder Bäumen und ist kurz nicht zu sehen. Dann zählt die Mitte zwischen den beiden
// Augenblicken, in denen er auf dem Hin- und auf dem Rückweg gleich weit gedreht ist
export function turnOfClub(m, raw) {
  const { ph } = m, pace = Math.min(8, Math.max(1, ((ph.impact - ph.transition) * m.dt) / 0.3)), more = 0.2 * pace;
  const clear = withoutThrough(withoutEdges(raw.frames.filter((f) => f.p && f.c), m, false), false), track = follow(clear, withoutArms(clear, m, false), m, false, more);
  const a = m.time(ph.back), b = m.time(ph.transition) + more, list = [];
  clear.forEach((f, j) => { if (track[j] >= 0 && f.t >= a && f.t <= b) list.push([f.t, track[j]]); });
  if (list.length < 7) return null;
  for (let i = 1; i < list.length; i++) list[i][1] = list[i - 1][1] + ((((list[i][1] - list[i - 1][1]) % DIRS) + 1.5 * DIRS) % DIRS) - DIRS / 2; // ohne Sprung bei 360°
  let best = null;
  for (const sign of [1, -1]) {
    const v = list.map((q) => q[1] * sign), top = Math.max(...v), at = v.indexOf(top), last = v.lastIndexOf(top);
    if (top - v[0] < 8 || top - Math.min(...v.slice(last)) < 6 || (best && best.rise > top - v[0])) continue;
    best = { rise: top - v[0], v, top, at, last };
  }
  if (!best) return null;
  const { v, top, at, last } = best, T = (i) => list[i][0], wide = 3.5 * m.gap;
  // Auf dem Weg nach oben und zurück darf er nicht hin und her springen
  for (let i = Math.max(1, at - 5); i < Math.min(v.length, last + 5); i++) if ((i <= at ? v[i - 1] - v[i] : i > last ? v[i] - v[i - 1] : 0) > 3) return null;
  let i = at, j = last, X = top - 1.5, gap = true;
  if (i > 0 && T(i) - T(i - 1) > wide) { X = Math.min(v[i], v[i - 1]); i--; } else if (j < v.length - 1 && T(j + 1) - T(j) > wide) { X = Math.min(v[j], v[j + 1]); j++; } else gap = false;
  while (i > 0 && v[i] > X) i--;
  while (j < v.length - 1 && v[j] > X) j++;
  const cross = (p, q) => (v[p] === v[q] || p === q ? T(p) : T(p) + ((X - v[p]) / (v[q] - v[p])) * (T(q) - T(p))), up = i < at && v[i] < X ? cross(i, i + 1) : T(i), down = j > last && v[j] < X ? cross(j - 1, j) : T(j);
  // Langsam erreicht, schnell verlassen: Der letzte ruhige Augenblick zählt mehr. Über eine Lücke hinweg gilt fast die Mitte
  return down - up < 0.45 * pace ? up + (gap ? 0.55 : 0.7) * (down - up) : null;
}

export function completeSwing(m, raw) {
  const { ph, s, n } = m, side = m.view === 'side', putt = m.kind === 'putt';
  // Drehwinkel um die Schwungachse: 0 = Ansprechen, negativ = Rückschwung, positiv = Durchschwung.
  // Vom Treffen bis zum waagerechten Schläger vergehen rund 75 Millisekunden.
  // Ruhige Schwünge und unerkannte Zeitlupen laufen auch danach langsamer
  const pace = Math.min(2.4, Math.max(0.9, ((ph.impact - ph.transition) * m.dt) / 0.3));
  const level = Math.min(ph.finish - 2, putt ? Math.max(ph.through, ph.impact + Math.round(0.075 / m.dt)) : ph.impact + Math.max(1, Math.round((0.07 * pace) / m.dt)));
  // Etwa 0,16 Sekunden nach dem Treffen zeigt der Schläger auf der anderen Seite nach oben, erst dann fällt er hinter den Rücken
  const up = level + Math.max(2, Math.round((0.08 * pace) / m.dt));
  // Beim Putt pendeln Arme und Schläger zusammen um die Schultern
  const pend = putt && pendulumTurn(m);
  // Der Schläger bleibt im Abschwung lange hinter den Händen (Lag): Waagerecht ist er erst rund 65 Millisekunden vor dem Treffen
  const flatAt = ph.impact - Math.max(1, Math.round(Math.min(0.065 / m.dt, 0.35 * (ph.impact - ph.transition))));
  const clubTurn = putt ? pend : curve([[ph.start, 0], [ph.back, -88], [ph.top, -258], [ph.transition, -258], [flatAt, -92], [ph.impact, 0], [level, 85], ...(up < ph.finish - 2 ? [[up, 172]] : []), [ph.finish, 285]]);
  const armTurn = putt ? pend : curve([[ph.start, 3], [ph.back, -58], [ph.top, -140], [ph.transition, -140], [ph.down, -48], [ph.impact, 8], [ph.through, 62], [ph.finish, 150]]);

  // Bildrichtung -> Szene. cam[0]: Bild nach rechts, cam[1]: Bild nach unten
  const right = side ? [0, 0, m.ballDir] : m.view === 'front' ? [1, 0, 0] : [-1, 0, 0];
  const clear = withoutThrough(withoutEdges(raw.frames.filter((f) => f.p && f.c), m, putt), putt), bare = withoutArms(clear, m, putt), track = follow(clear, bare, m, putt);
  const frames = bare.map((f, j) => (track[j] < 0 ? f : { ...f, c: f.c.map((v, k) => { const e = Math.abs(k - track[j]); return Math.min(e, DIRS - e) < 2 ? Math.max(clear[j].c[k], 78) : v; }) }));

  // Neigung der Schwungebene aus dem Schläger beim Ansprechen (nur von der Seite sichtbar)
  let incl = putt ? 70 : 50;
  const flat = putt ? 52 : 28, steep = putt ? 88 : 72;
  if (side && frames.length) {
    const sum = new Array(DIRS).fill(0), t1 = m.time(ph.start) + 0.05;
    for (const f of frames.filter((q) => q.t <= t1)) f.c.forEach((v, k) => { sum[k] += v; });
    let best = 0;
    for (let k = 0; k < DIRS; k++) {
      const a = (k / DIRS) * 360, below = m.ballDir > 0 ? a : 180 - a;
      if (below > flat && below < steep && sum[k] > best) { best = sum[k]; incl = below; }
    }
  }
  // Oben liegt der Schaft über der Schulter etwas quer zur Ziellinie statt genau in der Ebene
  const over = putt ? () => 0 : (i) => step(i, ph.back, ph.top) * (1 - step(i, ph.transition, (ph.transition + flatAt) / 2));
  const planeDir = (turn) => { const p = rad(turn); return [s * Math.sin(p), -Math.cos(p) * Math.sin(rad(incl)), Math.cos(p) * Math.cos(rad(incl))]; };
  // Im Finish liegt der Schläger hinter Nacken und Schultern: Von vorne zeigt er deshalb von den Händen immer zur Seite des Kopfes
  const wrap = (d, i) => {
    const k = Math.min(n - 1, Math.max(0, Math.round(i))), w = putt || side ? 0 : step(i, up, ph.finish);
    if (!w || !m.img[k]) return d;
    const p = m.img[k], h = m.hand2[k];
    if (h[1] > (p[11][1] + p[12][1]) / 2 + 0.15 * m.torsoPx) return d;
    const x = Math.max(-1, Math.min(1, (p[0][0] - h[0]) / (0.25 * m.torsoPx))) * right[0], flatLen = Math.hypot(d[0], d[2]), to = [flatLen * x, d[1], -flatLen * Math.sqrt(1 - x * x)];
    return unit(d.map((q, a) => q * (1 - w) + to[a] * w));
  };
  const modelDir = (i, turn = clubTurn(i)) => { const d = planeDir(turn), o = over(i); return o ? unit([d[0], d[1] - 0.06 * o, d[2] + 0.2 * o]) : wrap(d, i); };
  const toImage = (d, i) => { const e = m.project(d, i, 1); return [e[0], e[1]]; };

  // Im Ausschwung geht jeder einen anderen Weg. Was dort nah und weiter außen als Linie zu sehen ist, ist der Schläger
  const after = (t) => !putt && t > m.time(level);
  const falling = (t) => !putt && t > m.time(ph.transition) && t < m.time(ph.impact) + 0.02;
  // Beste zusammenhängende Folge von Schaftrichtungen über alle Bilder suchen.
  const found = [];
  if (frames.length > 3) {
    const cost = [], from = [];
    frames.forEach((f, j) => {
      const q = toImage(modelDir(m.index(f.t)), m.index(f.t)), L = Math.hypot(...q), a = Math.atan2(q[1], q[0]);
      // Zeigt der Schläger teilweise zur Kamera, sagt das Modell wenig über die Richtung im Bild: dann entscheidet das Bild.
      // Nach der Endposition nimmt jeder den Schläger anders herunter: Auch dann zählt nur das Bild
      const over2 = !putt && f.t > m.time(ph.finish) - 0.03, trust = over2 ? (side ? 0.02 : 0.1) : after(f.t) ? 0.5 * (0.04 + L * step(L, 0.4, 0.85)) : 0.04 + L * step(L, 0.4, 0.85);
      const unary = f.c.map((v, k) => {
        let e = (k / DIRS) * Math.PI * 2 - a;
        e = Math.abs(e - 2 * Math.PI * Math.round(e / (2 * Math.PI)));
        return -(v + (putt || over2 ? 0 : 0.5 * Math.min(v, outer(f, k)))) / 45 + Math.min(falling(f.t) || track[j] >= 0 ? 1.3 : 2.6, trust * (e / rad(putt ? 22 : 32)) ** 2);
      });
      if (!j) { cost.push(unary); from.push(null); return; }
      const gap = Math.min(3, (f.t - frames[j - 1].t) / m.gap), c = [], b = [], loose = !putt && f.t < m.time(ph.start) + 0.03 ? 4 : 11; // beim Ansprechen ruht der Schläger, eine Hosennaht darf ihn nicht ablösen
      for (let k = 0; k < DIRS; k++) {
        let lo = Infinity, at = 0;
        for (let q2 = 0; q2 < DIRS; q2++) {
          let e = Math.abs(k - q2); e = Math.min(e, DIRS - e);
          const v = cost[j - 1][q2] + Math.min(1.6, (e / (loose * gap)) ** 2 * 0.5);
          if (v < lo) { lo = v; at = q2; }
        }
        c.push(lo + unary[k]); b.push(at);
      }
      cost.push(c); from.push(b);
    });
    let k = cost.at(-1).indexOf(Math.min(...cost.at(-1)));
    for (let j = frames.length - 1; j >= 0; j--) {
      const f = frames[j], q = toImage(modelDir(m.index(f.t)), m.index(f.t)), L = Math.hypot(...q);
      // Einzelne Grad zählen: zwischen den Suchrichtungen mitteln
      const l = f.c[(k + DIRS - 1) % DIRS], c = f.c[k], r = f.c[(k + 1) % DIRS], bow = l - 2 * c + r;
      const a = ((k + (bow < 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * bow))) : 0)) / DIRS) * Math.PI * 2;
      const e = Math.acos(Math.max(-1, Math.min(1, (Math.cos(a) * q[0] + Math.sin(a) * q[1]) / (L || 1))));
      // Sicher nur, wenn die Linie deutlich ist und grob zur Schwungphase passt.
      // Im Abschwung schwingt jeder in einer etwas anderen Ebene: Eine sehr deutliche Linie zählt dort auch weiter weg vom Modell
      // Am höchsten Punkt gilt das nur für sehr deutliche Linien, denn dort liegt auch der Arm
      const wide = falling(f.t) ? 45 * step(f.c[k], 45, 70) : !putt && f.t > m.time(ph.back) && f.t <= m.time(ph.transition) ? 45 * Math.max(step(f.c[k], 58, 74), step(Math.min(f.c[k], outer(f, k)), 40, 60)) : after(f.t) ? 110 * step(Math.min(f.c[k], outer(f, k)), 38, 55) : 0;
      const seen = track[j] >= 0 && Math.min(Math.abs(k - track[j]), DIRS - Math.abs(k - track[j])) < 3;
      found[j] = seen ? { t: f.t, a, conf: 1 } : !putt && f.t > m.time(ph.finish) - 0.03 ? { t: f.t, a, conf: step(f.c[k], 45, 65) } : { t: f.t, a, conf: step(f.c[k], 26, 46) * (1 - step(e, rad((putt ? 30 : 42) + wide), rad((putt ? 45 : 62) + wide)) * step(L, 0.5, 0.85)) };
      if (from[j]) k = from[j][k];
    }
  }

  // Beim Putt ist der Schaft als genaue Linie gemessen: Die gilt, solange sie grob zur Haltung passt
  if (putt) {
    const lined = frames.filter((f) => f.s && f.s[3] > 0.45);
    if (lined.length > 0.6 * frames.length) {
      const near = (i) => { const q = lined.slice(Math.max(0, i - 2), i + 3).map((f) => f.s[2]).sort((a, b) => a - b); return q[q.length >> 1]; };
      found.length = 0;
      lined.forEach((f, i) => {
        const a = Math.atan2(1, near(i)), q = toImage(modelDir(m.index(f.t)), m.index(f.t)), L = Math.hypot(...q) || 1, e = Math.acos(Math.max(-1, Math.min(1, (Math.cos(a) * q[0] + Math.sin(a) * q[1]) / L)));
        found.push({ t: f.t, a, conf: step(f.s[3], 0.4, 0.6) * (1 - step(e, rad(30), rad(45))) });
      });
    }
  }

  // Welche Stelle der Schwungbahn passt zur gesehenen Richtung? Nicht jeder ist im selben Moment gleich weit
  const nearest = (i, u) => {
    const p0 = clubTurn(i), a = Math.atan2(u[1], u[0]);
    let best = null, low = Infinity;
    for (let p = p0 - 90; p <= p0 + 90; p += 5) {
      const d = modelDir(i, p), q = toImage(d, i), L = Math.hypot(...q), e = Math.atan2(q[1], q[0]) - a, miss = Math.abs(e - 2 * Math.PI * Math.round(e / (2 * Math.PI)));
      const c = (miss / rad(18)) ** 2 * step(L, 0.05, 0.5) + ((p - p0) / 40) ** 2 + (L < 0.3 ? 0.5 : 0);
      if (c < low) { low = c; best = d; }
    }
    return best;
  };
  let j = 0;
  const mixed = [];
  for (let i = 0; i < n; i++) {
    const t = m.time(i), d = modelDir(i);
    let conf = 0, u = [0, 0];
    if (found.length) {
      while (j < found.length - 2 && found[j + 1].t <= t) j++;
      const A = found[j], B = found[Math.min(found.length - 1, j + 1)], w = B.t > A.t ? Math.min(1, Math.max(0, (t - A.t) / (B.t - A.t))) : 0;
      const ca = A.conf * (1 - w), cb = B.conf * w;
      conf = ca + cb;
      // Fehlen im schnellen Teil Bilder, weiß dazwischen das Schwungmodell mehr als eine gerade Verbindung
      if (!putt && B.t - A.t > 0.08 * pace && t > m.time(ph.transition) && A.t < m.time(ph.finish)) conf *= 1 - step(Math.min(t - A.t, B.t - t), 0.015, 0.05);
      if (conf > 0.01) u = [(Math.cos(A.a) * ca + Math.cos(B.a) * cb) / (ca + cb), (Math.sin(A.a) * ca + Math.sin(B.a) * cb) / (ca + cb)];
    }
    let v = d;
    if (conf > 0.01) {
      let seen;
      if (side) {
        const d = nearest(i, u);
        // Sichtbar ist die Richtung im Bild. Wie weit der Schläger zum Ziel zeigt, sagt die Schwungphase.
        // Vorher die Perspektive herausrechnen: Ein Schaft, der von der Kamera weg zeigt, läuft im Bild auf den Horizont zu.
        // Eine deutliche Linie heißt auch: Der Schaft ist nicht fast ganz verkürzt, er zeigt also ein gutes Stück quer zur Kamera
        const L = Math.max(Math.sqrt(Math.max(0, 1 - d[0] * d[0])), putt ? 0 : 0.55 * step(conf, 0.3, 0.7)), dx = Math.sign(d[0]) * Math.sqrt(Math.max(0, 1 - L * L)), P = m.persp(i), g = dx * right[2] / P.far, l = Math.hypot(...u) || 1, e = [u[0] / l, u[1] / l], w = [P.at[0] * g, P.at[1] * g];
        const b = (e[0] * w[0] + e[1] * w[1]), r = Math.max(0.02, -b + Math.sqrt(Math.max(0, b * b - (w[0] ** 2 + w[1] ** 2 - L * L)))), v = [e[0] * r + w[0], e[1] * r + w[1]];
        seen = unit([dx, -v[1], v[0] * right[2]]);
      } else {
        // In die Schwungebene legen und so lange nachstellen, bis die Richtung auch mit Perspektive genau auf dem Schläger liegt
        const goal = Math.atan2(u[1], u[0]);
        let turn = goal;
        for (let k = 0; k < 6; k++) {
          const p = Math.atan2(Math.cos(turn) * right[0] * Math.sin(rad(incl)), Math.sin(turn));
          seen = [Math.sin(p), -Math.cos(p) * Math.sin(rad(incl)), Math.cos(p) * Math.cos(rad(incl))];
          const q = toImage(seen, i), miss = goal - Math.atan2(q[1], q[0]);
          turn += 0.8 * (miss - 2 * Math.PI * Math.round(miss / (2 * Math.PI)));
        }
      }
      v = d.map((q, a) => q * (1 - conf) + seen[a] * conf);
    }
    mixed.push([...v, conf]);
  }
  // Wie weit über oder unter der Waagerechten liegt der Schläger am höchsten Punkt? Aus Richtung und sichtbarer Länge,
  // ohne die Perspektive: Was von der Kamera weg zeigt, läuft im Bild auf den Horizont zu
  if (!putt) {
    const len = { driver: 1.08, wood: 1.02, iron: 0.88, wedge: 0.84 }[m.club] ?? 0.96, list = [], drop = [], look = [], round = Math.round(0.04 / m.dt);
    frames.forEach((f, q) => {
      // Verfolgt, oder sicher erkannt und auch weiter außen zu sehen, wo kein Arm hinreicht
      const i = Math.round(m.index(f.t)), sure = found[q]?.conf > 0.8 && Math.round((found[q].a / (2 * Math.PI)) * DIRS + DIRS) % DIRS;
      const k = track[q] >= 0 ? track[q] : sure !== false && outer(clear[q], sure) > 45 ? sure : -1, a = (k / DIRS) * Math.PI * 2;
      if (k < 0 || !clear[q].l || (m.turned ? Math.abs(i - ph.top) > Math.max(round, Math.round((0.06 * pace) / m.dt)) : i < Math.min(ph.top, ph.high ?? ph.top) - round || i > ph.transition + round)) return;
      const px = [-1, 0, 1].map((e) => clear[q].l[(k + e + DIRS) % DIRS]).sort((x, y) => y - x)[0] / 1000 * m.height / m.pxPerM;
      if (!px) return;
      const { far, at } = m.persp(i), I = [Math.cos(a) * px, Math.sin(a) * px];
      let lat = [I[0] / len, I[1] / len];
      if (side) for (let e = 0; e < 8; e++) {
        const deep = Math.sqrt(Math.max(0, 1 - lat[0] ** 2 - lat[1] ** 2)), u = far / (far + len * deep);
        lat = [((I[0] + at[0]) / u - at[0]) / len, ((I[1] + at[1]) / u - at[1]) / len];
      }
      // Im Bild gemessener Winkel. Von vorne zeigt der Schläger oben zum Ziel, also quer durchs Bild: Dort gilt er direkt und hängt
      // nicht davon ab, wie lang der Schläger ist
      const seenAt = (Math.atan2(I[1], Math.abs(I[0])) * 180) / Math.PI; look.push(seenAt);
      if (!side && Math.hypot(...I) > 0.3 * len) list.push(seenAt); else list.push((Math.asin(Math.max(-1, Math.min(1, lat[1]))) * 180) / Math.PI); drop.push((Math.asin(Math.max(-1, Math.min(1, I[1] / len))) * 180) / Math.PI);
    });
    for (const l of [list, drop, look]) l.sort((x, y) => x - y);
    m.topClub = list.length >= 3 ? { below: list[Math.floor(list.length * 0.6)], seen: drop[Math.floor(drop.length * 0.6)], look: look[Math.floor(look.length * 0.6)], spread: list[Math.floor(list.length * 0.85)] - list[Math.floor(list.length * 0.15)], n: list.length } : null;
  }
  const smooth = gauss(mixed, Math.max(1, (m.gap / m.dt) * 0.6, putt ? 0.04 / m.dt : 0));
  const club = smooth.map((q) => unit(q.slice(0, 3))), clubConf = smooth.map((q) => q[3]);

  // Hände: Griffmitte aus beiden Handgelenken, Verdecktes aus dem Armschwung ergänzt.
  const lead = m.lead, trail = m.trail, V = (i, k) => m.img[i][k][2];
  const armLen = m.atAddress((i) => dist(m.world[i][J[lead + 'Sh']], m.world[i][J[lead + 'El']]) + dist(m.world[i][J[lead + 'El']], m.world[i][J[lead + 'Wr']]));
  const reach0 = m.atAddress((i) => { const c = mid(m.world[i][11], m.world[i][12]), g = mid(m.world[i][15], m.world[i][16]); return Math.hypot(g[1] - c[1], g[2] - c[2]); });
  const tilt0 = m.atAddress((i) => { const c = mid(m.world[i][11], m.world[i][12]), g = mid(m.world[i][15], m.world[i][16]); return Math.atan2(g[2] - c[2], c[1] - g[1]); });
  const R = side ? Math.min(armLen, reach0) : armLen * 0.95;
  const hints = [];
  for (let i = 0; i < n; i++) {
    const w = m.world[i], vl = Math.min(V(i, J[lead + 'El']), V(i, J[lead + 'Wr'])), vt = Math.min(V(i, J[trail + 'El']), V(i, J[trail + 'Wr']));
    const a = 0.02 + vl * vl, b = 0.02 + vt * vt, L = w[J[lead + 'Wr']], T = w[J[trail + 'Wr']];
    const measured = L.map((q, k) => (q * a + T[k] * b) / (a + b));
    const p = rad(armTurn(i)), c = mid(w[11], w[12]);
    // Mit dem Driver liegt der Ball weiter vorne, die Hände gehen etwas mit
    const ahead = side && !putt ? { driver: 0.09, wood: 0.06, iron: 0.04 }[m.club] ?? 0.04 : 0.03;
    const model = [(w[23][0] + w[24][0]) / 2 + s * (ahead + R * Math.sin(p)), c[1] - R * Math.cos(p) * Math.cos(tilt0), c[2] + R * Math.cos(p) * Math.sin(tilt0)];
    const seen = step(Math.max(vl, vt), 0.15, 0.55), depth = step(vl, 0.3, 0.8);
    const grip = measured.map((q, k) => {
      // Von der Seite ist die Richtung zum Ziel nur geraten. Unten, wo die Arme hängen, weiß es das Schwungmodell besser
      const trust = side && k === 0 ? Math.min(seen, depth) * (putt ? 0.2 : 1 - step(Math.cos(p), 0.25, 0.8)) : seen;
      return q * trust + model[k] * (1 - trust);
    });
    hints.push([...sub(grip, mid(L, T)), step(vl, 0.3, 0.7), step(vt, 0.3, 0.7)]);
  }
  const h = gauss(hints, Math.max(1, (m.gap / m.dt) * 0.8));
  return {
    club, clubConf, incl,
    hint: (i) => { const q = h[Math.round(i)]; return { gripShift: q.slice(0, 3), leadSeen: q[3], trailSeen: q[4], club: club[Math.round(i)], conf: clubConf[Math.round(i)] }; },
  };
}
