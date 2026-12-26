// Liest aus einem Video für jedes Einzelbild 33 Körperpunkte aus (2D im Bild und 3D in Metern).
// Läuft komplett im Browser, das Video wird nirgendwohin geschickt.
import { ballWatcher } from './ball.js';
import { backdrop, clubNear, clubProfile, shaftLine } from './club.js';
import { fileRate } from './fps.js';
import { holds } from './putt.js';
import { FilesetResolver, PoseLandmarker } from './vendor/mediapipe/vision_bundle.mjs';

let landmarkerPromise = null;

async function createLandmarker(delegate) {
  const files = await FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm');
  return PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: './model/pose_landmarker_heavy.task', delegate },
    // Bewusst Einzelbild-Modus: der Video-Modus glättet mit Verzögerung und
    // verschluckt damit genau den schnellen Abschwung.
    runningMode: 'IMAGE',
    numPoses: 3,
    minPoseDetectionConfidence: 0.4,
    minPosePresenceConfidence: 0.4,
  });
}

export function getLandmarker() {
  landmarkerPromise ??= createLandmarker('GPU').catch(() => createLandmarker('CPU'));
  return landmarkerPromise;
}

// Safari meldet einen Sprung manchmal, bevor das neue Bild wirklich da ist.
const SAFARI = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent);

export async function seek(video, t) {
  if (Math.abs(video.currentTime - t) < 1e-4 && video.readyState >= 2) return;
  let shown = null;
  if (SAFARI && video.requestVideoFrameCallback) shown = new Promise((ok) => video.requestVideoFrameCallback(ok));
  // Manchmal bleibt ein Sprung stecken, etwa weil der Browser das Video schlafen gelegt hat: dann neu laden und weitermachen
  for (let left = 2; ; left--) {
    try { await jump(video, t, left === 2 ? 4000 : 8000); break; } catch (e) { if (!left || video.error) throw e; await wake(video); }
  }
  if (shown) await Promise.race([shown, new Promise((ok) => setTimeout(ok, 70))]);
}

const wake = (video) => new Promise((ok) => {
  const done = () => { clearTimeout(timer); video.removeEventListener('loadeddata', done); ok(); }, timer = setTimeout(done, 6000);
  video.addEventListener('loadeddata', done);
  video.load();
});

function jump(video, t, limit) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('Das Video reagiert nicht.')); }, limit);
    const done = () => { cleanup(); resolve(); };
    const cleanup = () => { clearTimeout(timer); video.removeEventListener('seeked', done); };
    video.addEventListener('seeked', done);
    video.currentTime = t;
  });
}

// Bildrate messen, indem das Video kurz stumm läuft.
export async function measureFps(video, start) {
  if (!video.requestVideoFrameCallback) return 30;
  await seek(video, start);
  const times = [];
  const wasMuted = video.muted;
  video.muted = true;
  // Verlangsamt abspielen, sonst zeigt der Bildschirm bei 120 oder 240 Bildern pro Sekunde nur jedes zweite oder vierte
  try { video.playbackRate = 0.25; } catch { /* dann eben in normalem Tempo */ }
  await new Promise((resolve) => {
    const stop = setTimeout(resolve, 1500);
    const tick = (_, meta) => {
      times.push(meta.mediaTime);
      if (times.length >= 16) { clearTimeout(stop); resolve(); } else video.requestVideoFrameCallback(tick);
    };
    video.requestVideoFrameCallback(tick);
    video.play().catch(resolve);
  });
  video.pause();
  video.playbackRate = 1;
  video.muted = wasMuted;
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter((d) => d > 0.002).sort((a, b) => a - b);
  if (gaps.length < 5) return 30;
  const fps = 1 / gaps[Math.floor(gaps.length * 0.25)];
  return Math.min(240, Math.max(15, Math.round(fps * 100) / 100));
}

// Viele Clips enthalten doppelte Bilder (künstliche Zeitlupe). Ein winziges Graustufenbild
// genügt, um sie zu erkennen und auszulassen.
const sig = document.createElement('canvas');
sig.width = 48; sig.height = 84;
const sigCtx = sig.getContext('2d', { willReadFrequently: true });
function signature(source) {
  sigCtx.drawImage(source, 0, 0, sig.width, sig.height);
  const d = sigCtx.getImageData(0, 0, sig.width, sig.height).data;
  const out = new Uint8Array(d.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
  return out;
}
function difference(a, b) {
  // Mittlere Abweichung der 2 % am stärksten geänderten Punkte: reagiert auch auf kleine Personen im Bild.
  const d = a.map((v, i) => Math.abs(v - b[i])).sort();
  const k = Math.ceil(d.length * 0.02);
  let s = 0;
  for (let i = d.length - k; i < d.length; i++) s += d[i];
  return s / k;
}

const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

function boxOf(lm) {
  const xs = lm.map((p) => p.x), ys = lm.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, h: y1 - y0 };
}

// Bei mehreren Personen: zuerst die größte nehmen, danach der gleichen Person folgen.
function pickPerson(poses, prev) {
  let best = -1, bestScore = -Infinity;
  poses.forEach((lm, i) => {
    const b = boxOf(lm);
    const score = prev ? -Math.hypot(b.cx - prev.cx, b.cy - prev.cy) - Math.abs(b.h - prev.h) : b.h;
    if (score > bestScore) { bestScore = score; best = i; }
  });
  return best;
}

// Wie stark ändert sich das Bild rund um Hände und Schläger? Von der Seite ist das die einzige gute Spur eines Putts.
function stirring() {
  const c = document.createElement('canvas'), W = 120, H = 170; c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  let box = null, last = null, when = 0;
  return (canvas, hand, torso, t) => {
    if (!box || Math.hypot(hand[0] - box.x, hand[1] - box.y) > 0.6 * torso) { box = { x: hand[0], y: hand[1], r: torso }; last = null; }
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(canvas, box.x - 0.8 * box.r, box.y - 0.6 * box.r, 1.6 * box.r, 2.27 * box.r, 0, 0, W, H);
    const px = ctx.getImageData(0, 0, W, H).data, now = new Float32Array(W * H);
    for (let i = 0; i < now.length; i++) now[i] = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11;
    let s = 0;
    if (last) for (let i = 0; i < now.length; i++) s += Math.max(0, Math.abs(now[i] - last[i]) - 3);
    const out = last ? s / now.length / Math.max(0.001, t - when) : null;
    last = now; when = t;
    return out;
  };
}
const shaft = (q, c) => q && [round(q[0] / c.width, 5), round(q[1] / c.height, 5), round(q[2], 4), round(q[3], 2)];
export async function extractPoses(video, start, end, onProgress = () => {}, signal, slow = 1, putt = false) {
  const landmarker = await getLandmarker();
  const fps = await fileRate(video.currentSrc) ?? await measureFps(video, start);
  // 60 Bilder je echter Sekunde genügen. Höchstens 400 Bilder, sonst dauert es unnötig lange.
  const step = Math.max(1 / fps, slow / 60, (end - start) / (putt ? 260 : 400));
  const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const refs = [];
  for (let k = 0; k < 7; k++) {
    await seek(video, start + ((k + 0.5) / 7) * (end - start));
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    refs.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
  }
  const still = putt ? null : backdrop(refs); // beim Putt steht auch der Schläger fast still und wäre sonst Teil des Hintergrunds

  const frames = [], stir = putt && stirring(), watch = ballWatcher({ putt }), dim = putt ? null : ballWatcher({ shade: true });
  let prev = null, missed = 0, lastSig = null, skipped = 0;
  const count = Math.max(1, Math.floor((end - start) / step));
  for (let i = 0; i < count; i++) {
    if (signal?.aborted) throw new DOMException('Abgebrochen', 'AbortError');
    const t = start + (i + 0.5) * step;
    await seek(video, t);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const s = signature(canvas), diff = lastSig ? difference(s, lastSig) : 99;
    // Beim Putt bewegt sich fast nichts: Dort gelten nur wirklich gleiche Bilder als doppelt
    if (diff < (putt ? 0.15 : 4.5) && i < count - 1) { skipped++; onProgress((i + 1) / count, canvas, null); continue; }
    lastSig = s;
    const res = landmarker.detect(canvas);
    const k = pickPerson(res.landmarks, prev);
    if (k >= 0) {
      const lm = res.landmarks[k], X = (a, b) => ((lm[a].x + lm[b].x) / 2) * canvas.width, Y = (a, b) => ((lm[a].y + lm[b].y) / 2) * canvas.height;
      const torso = Math.max(Math.hypot(X(11, 12) - X(23, 24), Y(11, 12) - Y(23, 24)), canvas.height * 0.05);
      prev = boxOf(lm);
      watch.feed(ctx, lm, t); dim?.feed(ctx, lm, t);
      frames.push({
        t: round(t, 4),
        p: res.landmarks[k].map((q) => [round(q.x, 5), round(q.y, 5), round(q.visibility ?? 1, 2)]),
        ...((putt || Y(15, 16) > Y(11, 12) + 0.25 * torso ? clubProfile(ctx, [X(15, 16), Y(15, 16)], torso, still) : clubNear(ctx, [X(15, 16), Y(15, 16)], torso, still, clubProfile(ctx, [X(15, 16), Y(15, 16)], torso, still))) ?? { c: null }),
        ...(putt ? { s: shaft(shaftLine(ctx, [X(15, 16), Y(15, 16)], torso), canvas), e: round(stir(canvas, [X(15, 16), Y(15, 16)], torso, t) ?? -1, 3) } : {}),
        w: res.worldLandmarks[k].map((q) => [round(q.x, 4), round(q.y, 4), round(q.z, 4)]),
      });
    } else {
      missed++;
      frames.push({ t: round(t, 4), p: null, w: null });
    }
    onProgress((i + 1) / count, canvas, res.landmarks[k]);
    if (i % 3 === 0) await new Promise((r) => setTimeout(r));
  }
  return oneShot({ fps, width: video.videoWidth, height: video.videoHeight, start, end, missed, skipped, frames, balls: { ...watch.done(canvas.width, canvas.height), scale }, ...(dim ? { shade: { ...dim.done(canvas.width, canvas.height), scale } } : {}) });
}

// Springt die Person von einem Bild zum nächsten an eine andere Stelle und bleibt dort, wurde das Video geschnitten.
// Beide Seiten gehören nicht zum selben Schwung: Es bleibt nur das längste Stück ohne Schnitt.
export function oneShot(raw) {
  const F = raw.frames.filter((f) => f.p), BODY = [11, 12, 23, 24, 27, 28], cuts = [];
  const place = (list) => BODY.map((k) => [0, 1].map((d) => list.map((f) => f.p[k][d]).sort((a, b) => a - b)[list.length >> 1] * (d ? raw.height : raw.width)));
  const jump = (a, b) => a.map((q, k) => Math.hypot(q[0] - b[k][0], q[1] - b[k][1])).sort((x, y) => x - y)[2] / Math.max(...[a, b].map((q) => Math.hypot(q[0][0] - q[2][0], q[0][1] - q[2][1])));
  for (let i = 1; i < F.length - 1; i++) {
    if (F[i].t - F[i - 1].t < 1 && jump(place([F[i - 1]]), place([F[i]])) > 0.32 && jump(place(F.slice(Math.max(0, i - 3), i)), place(F.slice(i, i + 3))) > 0.32) cuts.push(F[i].t);
  }
  if (!cuts.length) return raw;
  const edge = [-Infinity, ...cuts, Infinity], size = (i) => Math.min(edge[i + 1], raw.end) - Math.max(edge[i], raw.start);
  const best = cuts.concat(0).map((_, i) => i).sort((a, b) => size(b) - size(a))[0];
  return { ...raw, cuts, start: Math.max(raw.start, edge[best]), end: Math.min(raw.end, edge[best + 1]), frames: raw.frames.filter((f) => f.t >= edge[best] && f.t < edge[best + 1]) };
}

// ---------- Schwung finden ----------
// Höhe der Hände über der Hüfte in Oberkörperlängen, Schulterdrehung, Ort und Größe der Person
export function stance(t, p, w, W, H) {
  const x = (a, b) => ((p[a][0] + p[b][0]) / 2) * W, y = (a, b) => ((p[a][1] + p[b][1]) / 2) * H;
  const torso = Math.hypot(x(11, 12) - x(23, 24), y(11, 12) - y(23, 24)) || 1;
  const m3 = (a, b) => [0, 1, 2].map((d) => (w[a][d] + w[b][d]) / 2), up = m3(11, 12).map((v, d) => v - m3(23, 24)[d]);
  const bent = (h, k, a) => { const u = [0, 1, 2].map((d) => w[h][d] - w[k][d]), v = [0, 1, 2].map((d) => w[a][d] - w[k][d]); return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v) || 1)))) * 57.3; };
  return { t, grip: Math.hypot(...[0, 1, 2].map((d) => w[15][d] - w[16][d])), lean: Math.atan2(Math.hypot(up[0], up[2]), -up[1]) * 57.3, knee: Math.max(bent(23, 25, 27), bent(24, 26, 28)),
    who: [x(23, 24) / W, y(23, 24) / H, torso / H], high: (y(23, 24) - y(15, 16)) / torso, yaw: Math.atan2(w[11][2] - w[12][2], w[11][0] - w[12][0]), x: x(23, 24), torso };
}

const UP = 0.55, turned = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

// Ein Schwung: Hände oben, dann tief, dann wieder oben, die Schultern dabei weit herumgedreht, die Person bleibt stehen.
export function swingsIn(list) {
  const out = [], step = list.length > 1 ? (list.at(-1).t - list[0].t) / (list.length - 1) : 0;
  for (let b = 1; b < list.length; b++) {
    if (list[b].high <= UP) continue;
    let a = b - 1;
    while (a >= 0 && list[a].high <= UP) a--;
    if (a < 0 || (a === b - 1 && list[b].t - list[a].t < 0.2)) continue;
    // Gedreht wird auch noch kurz vor und nach dem tiefsten Punkt: die größte Drehung zwischen den Nachbarn zählt
    const A = list[a], B = list[b], near = (i, s) => [0, 1, 2].map((k) => list[i + s * k]).filter((q, k, l) => l.slice(0, k + 1).every((v) => v && v.high > UP) && Math.abs(q.t - list[i].t) < 1);
    const turn = Math.max(...near(a, -1).flatMap((p) => near(b, 1).map((q) => turned(p.yaw, q.yaw))));
    if (B.t - A.t > 6 || turn < 1.4) continue;
    if (Math.abs(A.x - B.x) > 1.1 * A.torso || B.torso / A.torso > 1.5 || A.torso / B.torso > 1.5) continue;
    let up = a; while (up > 0 && list[up - 1].high > UP) up--;
    if (up === 0 && list[0].t > 0.5) continue;
    // Zittert die Erkennung am höchsten Punkt, sieht jedes Zittern wie ein eigener Schwung aus. Zu einem Ausholen gehört
    // aber nur einer: der, bei dem die Hände am tiefsten waren
    const low = Math.min(...list.slice(a, b + 1).map((q) => q.high)), one = { up: list[up].t, a: A.t, b: B.t, at: A.t, who: A.who, low, slow: slowBy(B.t - A.t - step) };
    const last = out.at(-1);
    if (last?.up === one.up) { if (low < last.low - 0.1) out[out.length - 1] = one; continue; }
    // Die Endposition eines Schwungs, das neue Ansprechen und das nächste Ausholen sehen ähnlich aus wie ein Schwung,
    // dauern aber viel länger. Hängen zwei Funde so zusammen, ist nur einer echt.
    if (last && one.up <= last.b) {
      const [p, q] = [last, one].map((v) => v.b - v.a), real = [last, one].map((v) => v.low < 0.35);
      if (real[0] === real[1] ? q * 1.7 < p : real[1]) out[out.length - 1] = one;
      continue;
    }
    out.push(one);
  }
  return out;
}

// Von Brusthöhe durch den Ball bis wieder auf Brusthöhe brauchen die Hände etwa 0,3 bis 0,6 Sekunden.
// Dauert es im Video viel länger, ist es eine Zeitlupe. Handys speichern sie meist 4- oder 8-fach verlangsamt.
const slowBy = (d) => (d < 0.95 ? 1 : d < 1.2 ? 2 : d < 2.4 ? 4 : 8);

export function slowness(raw) {
  const found = swingsIn(raw.frames.filter((f) => f.p).map((f) => stance(f.t, f.p, f.w, raw.width, raw.height)));
  return found.length ? found.at(-1).slow : null;
}

// Grob durch das ganze Video gehen und alle Schwünge (oder Stellen mit Putthaltung) mit passendem Ausschnitt zurückgeben.
export async function findSwings(video, onProgress = () => {}, signal, kind = 'swing') {
  const search = kind === 'putt' ? (l) => holds(l, video.duration) : swingsIn;
  const landmarker = await getLandmarker(), D = video.duration, count = Math.round(Math.min(130, Math.max(24, D / 0.17)));
  const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight)), canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext('2d'), list = [];
  // Erster Durchgang grob. Findet er bei langen Videos nichts, werden die Zwischenräume auch noch angesehen.
  const fine = D / count > 0.18, total = fine ? 2 * count : count;
  let found = [], prev = null;
  // Bei großen Abständen gehen einzelne Schwünge verloren: dann immer beide Durchgänge
  for (let i = 0; i < total && (!found.length || (D / count > 0.25 && kind !== 'putt')); i++) {
    signal?.throwIfAborted();
    if (i === count) prev = null;
    const t = i < count ? ((i + 0.5) / count) * D : ((i - count) / count) * D;
    await seek(video, t);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const res = landmarker.detect(canvas), k = pickPerson(res.landmarks, prev);
    if (k >= 0) {
      prev = boxOf(res.landmarks[k]);
      list.push(stance(t, res.landmarks[k].map((q) => [q.x, q.y]), res.worldLandmarks[k].map((q) => [q.x, q.y, q.z]), canvas.width, canvas.height));
    }
    onProgress(i < count ? (i + 1) / count : (i - count + 1) / count, canvas, res.landmarks[k]);
    if (i === count - 1 || i === total - 1) found = search(list.sort((a, b) => a.t - b.t));
    if (i % 2 === 0) await new Promise((r) => setTimeout(r));
  }
  if (kind === 'putt') return Object.assign(found, { full: withRange(swingsIn(list), D).at(-1) }); // full: ein voller Schwung im Video
  return Object.assign(withRange(found, D), { putt: found.length ? [] : holds(list, D) }); // putt: kein Schwung, aber jemand steht über einem Putt
}
// Jeder Ausschnitt endet spätestens auf halbem Weg zum Nachbarn, damit nur ein Schwung darin liegt
const withRange = (list, D) => list.map((s, i) => {
  const lo = i ? (list[i - 1].b + s.up) / 2 : 0, hi = i < list.length - 1 ? (s.b + list[i + 1].up) / 2 : D;
  // Auch lange oben gehaltene Hände verraten eine Zeitlupe. Dann lieber mehr vom Video ansehen
  const wide = Math.min(8, Math.max(s.slow, (s.a - s.up) / 0.5));
  return { ...s, start: Math.max(lo, s.up - 1.6 * wide), end: Math.min(hi, s.b + 1.3 * wide) };
});
