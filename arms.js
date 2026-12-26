// Arme, Hände und Schläger als ein System. Beide Hände sitzen fest am Griff. Gesucht wird für den ganzen
// Schwung die Bewegung, die zum Video passt und in jedem Bild mit einem menschlichen Körper möglich ist.
import * as THREE from 'three';
import { J, rad, deg, mid, angleAt } from './motion.js';

const V3 = THREE.Vector3, Q = THREE.Quaternion;
const vec = (p) => new V3(p[0], p[1], p[2]);
const smooth = (x, a, b) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
const X = new V3(1, 0, 0), Y = new V3(0, 1, 0), Z = new V3(0, 0, 1);
export const NAME = { l: 'Left', r: 'Right' };

// Bewegungsgrenzen in Grad (übliche Werte aus der Anatomie, für den Golfgriff leicht gedehnt).
export const LIMITS = {
  wristFlex: [-65, 65], // minus: Handrücken zum Unterarm, plus: Handfläche zum Unterarm
  wristSide: [-45, 36], // minus: zur Kleinfingerseite, plus: zum Daumen (mit etwas Spiel des Griffs in den Fingern)
  forearm: [-80, 85], // minus: Handfläche nach unten gedreht, plus: nach oben
  elbow: [3, 145],
  upperArm: [-85, 80], // Drehung des Oberarms um sich selbst: minus nach außen, plus nach innen
};
const SLANT = 0.5; // Der Schaft läuft schräg durch die Hand.

// Winkel eines Arms aus Richtungen: h Oberarm, c Beugeseite des Ellbogens, f Unterarm, F/T/N Hand (Finger, Daumen, Handfläche)
function armAngles(sg, h, c, f, F, T, N, chestInv) {
  // Die Beugeseite dreht sich mit dem Ellbogen mit (sonst kippt der Winkel bei mehr als 90 Grad Beugung um)
  const cf = c.clone().applyQuaternion(new Q().setFromUnitVectors(h, f)), up = new V3().crossVectors(cf, f).multiplyScalar(sg);
  // Handdrehung ohne den Anteil, der nur vom Abknicken des Handgelenks kommt
  const back = new Q().setFromUnitVectors(F, f), t = T.clone().applyQuaternion(back);
  const hc = h.clone().applyQuaternion(chestInv), cc = c.clone().applyQuaternion(chestInv);
  // Neutral: vom hängenden Arm auf kürzestem Weg in die Richtung des Oberarms gedreht
  const c0 = Z.clone().applyQuaternion(new Q().setFromUnitVectors(new V3(0, -1, 0), hc)), side = new V3().crossVectors(hc, c0);
  return {
    wristFlex: deg(Math.atan2(-f.dot(N), f.dot(F))), wristSide: deg(Math.atan2(-f.dot(T), f.dot(F))),
    forearm: deg(Math.atan2(t.dot(up), t.dot(cf))), elbow: deg(h.angleTo(f)),
    upperArm: deg(Math.atan2(cc.dot(side), cc.dot(c0))) * sg, hc,
  };
}

// Alle Gelenkwinkel einer fertigen Haltung, unabhängig vom Rechenweg aus den Knochendrehungen gelesen.
export function anatomy(pose) {
  const q = pose.q, out = {};
  for (const sd of ['l', 'r']) {
    const n = NAME[sd], sg = sd === 'l' ? 1 : -1, ax = X.clone().multiplyScalar(sg), on = (v, b) => v.clone().applyQuaternion(q[n + b]);
    out[sd] = armAngles(sg, on(ax, 'Arm'), on(Z, 'Arm'), on(ax, 'ForeArm'), on(ax, 'Hand'), on(Z, 'Hand'), on(Y, 'Hand').negate(), q.Spine2.clone().invert());
    const inHip = q.Hips.clone().invert().multiply(q[n + 'UpLeg']), th = new V3(0, -1, 0).applyQuaternion(inHip);
    const tw = new Q().setFromUnitVectors(new V3(0, -1, 0), th).invert().multiply(inHip), kx = q[n + 'UpLeg'].clone().invert().multiply(q[n + 'Leg']);
    out[sd].hipFlex = deg(Math.atan2(th.z, -th.y)); out[sd].hipOut = deg(Math.atan2(th.x * sg, Math.hypot(th.y, th.z)));
    out[sd].hipTurn = deg(2 * Math.atan2(tw.y, tw.w)) * sg; if (out[sd].hipTurn > 180) out[sd].hipTurn -= 360; if (out[sd].hipTurn < -180) out[sd].hipTurn += 360;
    out[sd].knee = deg(2 * Math.acos(Math.min(1, Math.abs(kx.w))));
    const fq = q[n + 'Leg'].clone().invert().multiply(q[n + 'Foot']), ff = Z.clone().applyQuaternion(fq);
    out[sd].footTurn = deg(Math.atan2(ff.x * sg, ff.z)); out[sd].ankle = deg(Math.atan2(ff.y, Math.hypot(ff.x, ff.z)));
  }
  const part = (a, b) => { // Drehen, Beugen, Seitneigen von b gegen a
    const r = q[a].clone().invert().multiply(q[b]), up = Y.clone().applyQuaternion(r), tw = new Q().setFromUnitVectors(Y, up).invert().multiply(r);
    let t = deg(2 * Math.atan2(tw.y, tw.w)); if (t > 180) t -= 360; if (t < -180) t += 360;
    return { turn: t, bend: deg(Math.atan2(up.z, up.y)), side: deg(Math.atan2(up.x, up.y)) };
  };
  out.spine = part('Hips', 'Spine2'); out.neck = part('Spine2', 'Head');
  return out;
}

function curve(keys) {
  const k = keys.filter((p, i) => !i || p[0] > keys[i - 1][0]);
  return (x) => { let i = 0; while (i < k.length - 2 && x > k[i + 1][0]) i++; return k[i][1] + (k[i + 1][1] - k[i][1]) * smooth(x, k[i][0], k[i + 1][0]); };
}

// Erhöhen, sobald sich die Berechnung ändert: gespeicherte Bewegungen werden dann neu gerechnet
export const MODEL = 10;

// Wie teuer ein Umklappen der Arme zwischen zwei Stützbildern ist
const JUMP = 3;

export class ArmSolver {
  // rig: Solver (Knochenlängen, Rumpfmaße), bases: Körperhaltung ohne Arme je Bild
  constructor(rig, bases) {
    const m = this.m = rig.m, ph = m.ph;
    this.rig = rig; this.k = rig.k / 0.01; this.sides = [m.lead, m.trail];
    const b = rad(m.base);
    this.right = new V3(Math.cos(b), 0, Math.sin(b)); this.depthAxis = new V3(Math.sin(b), 0, -Math.cos(b));
    // Übliche Ellbogenbeugung (Winkel am Gelenk), nur dort benutzt, wo der Arm verdeckt ist
    this.usual = m.kind === 'putt' ? { l: () => 150, r: () => 145 } : {
      [m.lead]: curve([[ph.start, 168], [ph.top, 160], [ph.impact, 170], [ph.through, 168], [ph.through + (ph.finish - ph.through) * 0.35, 150], [ph.finish, 80]]),
      [m.trail]: curve([[ph.start, 160], [ph.back, 140], [ph.top, 88], [ph.down, 115], [ph.impact, 148], [ph.through, 168], [ph.through + (ph.finish - ph.through) * 0.35, 165], [ph.finish, 115]]),
    };
    this.aims = bases.map((q, i) => this.aim(q, i));
  }

  // Im Treffmoment ist der Schlägerkopf unten am Boden. Im Bild ist er dann verwischt, und wie weit er auf die Kamera zu oder von ihr
  // weg zeigt, ist nur geschätzt. Die Bilder kurz davor und danach drehen sich weich mit
  meet(v) {
    const m = this.m, { start, impact } = m.ph, dir = (x) => Z.clone().applyQuaternion(x.q), a = dir(v[start]);
    const L = Math.min(1.16, Math.max(0.8, (v[start].G.y - 0.03) / Math.max(0.2, -a.y))), deep = -Math.min(0.96, (v[impact].G.y - 0.03) / L);
    // Wie weit die Hände vor dem Schlägerkopf sind, ist von vorne zu sehen. Von der Seite nicht: Dort gilt das Übliche für den Schläger
    const seen = this.bases[impact].hint.club, ahead = m.view === 'side' ? { driver: 0.03, iron: 0.1, wedge: 0.12, bunker: 0.05 }[m.club] ?? 0.07 : Math.min(0.25, Math.max(-0.08, -m.s * seen[0]));
    const to = new V3(-m.s * ahead, deep, Math.sqrt(Math.max(0, 1 - deep * deep - ahead * ahead))).normalize();
    this.pull(v, impact, to, (i) => 1 - smooth(Math.abs(i - impact) * m.dt, 0.012, 0.09), true);
    // Oben gilt der gemessene Winkel zur Waagerechten, sonst zeigt die Figur etwas anderes, als im Befund steht
    if (!m.topClub) return;
    const { top, transition } = m.ph, up = dir(v[top]), side = Math.hypot(up.x, up.z), y = -Math.sin(rad(m.topClub.below)), flat = Math.sqrt(1 - y * y);
    if (side > 0.2) this.pull(v, top, new V3((up.x / side) * flat, y, (up.z / side) * flat), (i) => 1 - smooth(Math.max(top - i, i - transition, 0) * m.dt, 0.01, 0.16));
  }
  // Schläger rund um Bild at zur Richtung to drehen. Zählt, was noch fehlt. Halten Arme und Handgelenke dagegen, hilft weiteres Drehen nichts
  pull(v, at, to, weight, ground = false) {
    const b = Z.clone().applyQuaternion(v[at].q), off = b.angleTo(to), axis = new V3().crossVectors(b, to), aim = this.aims[at].club;
    if (off < 0.02 || axis.length() < 1e-4 || aim.clone().applyAxisAngle(axis.clone().normalize(), off).angleTo(to) > rad(30)) return;
    axis.normalize();
    this.aims.forEach((q, i) => {
      const w = weight(i); if (!w) return;
      q.club.applyAxisAngle(axis, off * w).normalize(); if (ground) q.hit = w;
      q.conf = Math.max(q.conf, 0.7 * w);
    });
  }

  // Was das Bild über dieses Zeitraster sagt
  aim(base, i) {
    const m = this.m, im = m.img[i], w = base.w, hint = base.hint, a = { club: vec(hint.club).normalize(), conf: hint.conf, arm: {} };
    // Lage der Schultermitte vor der Kamera, damit jeder Punkt der Figur ins Bild gerechnet werden kann
    const hipW = mid(w[23], w[24]), h2 = mid(im[23], im[24]), so = vec(mid(w[11], w[12])).sub(vec(hipW));
    a.eye = { u: so.dot(this.right), v: -(h2[1] - m.height / 2) / m.pxPerM + so.y, d: so.dot(this.depthAxis) };
    a.grip = vec(mid(w[15], w[16])).add(vec(hint.gripShift)).sub(vec(mid(w[11], w[12]))).add(base.shoulderMid);
    for (const sd of this.sides) {
      const see = (j) => smooth(im[J[sd + j]][2], 0.3, 0.8);
      const at = (j) => { const p = im[J[sd + j]]; return [(p[0] - h2[0]) / m.pxPerM, -(p[1] - m.height / 2) / m.pxPerM]; };
      const seen = Math.min(see('El'), see('Wr'));
      a.arm[sd] = { wr: at('Wr'), el: at('El'), sWr: see('Wr'), sEl: see('El'), seen,
        elbow: angleAt(w[J[sd + 'Sh']], w[J[sd + 'El']], w[J[sd + 'Wr']]) * seen + this.usual[sd](i) * (1 - seen) };
    }
    // Hängen Arme und Schläger nach unten, steht der Griff mittig vor dem Körper: hier ist die Tiefe gut bekannt
    a.low = (1 - smooth(Math.abs(a.club.dot(this.depthAxis)), 0.15, 0.5)) * smooth(-a.club.y, 0.2, 0.45);
    // Seitlich geneigte Schultern nehmen den Griff nicht mit: beim hängenden Schläger zählt der Abstand zur Hüfte
    if (m.view === 'side') a.grip.addScaledVector(this.depthAxis, (so.dot(this.depthAxis) - base.shoulderMid.clone().sub(vec(hipW)).dot(this.depthAxis)) * a.low);
    // Die Erkennung legt beide Handgelenke oft auf dieselbe Höhe. Am Griff liegt die vordere Hand aber höher als die hintere, sonst
    // werden der Figur beide Arme zu kurz und die Hände rutschen hinter den Ball. Es zählt die Mitte, verteilt entlang des Griffs
    if (m.kind !== 'putt' && a.low > 0) {
      const [l, t] = this.sides.map((sd) => a.arm[sd]), wl = 0.05 + l.sWr, wt = 0.05 + t.sWr, half = 0.044 * this.k, along = [a.club.dot(this.right) * half, a.club.y * half];
      for (const d of [0, 1]) { const c = (l.wr[d] * wl + t.wr[d] * wt) / (wl + wt); l.wr[d] += (c - along[d] - l.wr[d]) * a.low; t.wr[d] += (c + along[d] - t.wr[d]) * a.low; }
    }
    // Wie weit die Hände beim Ansprechen vor dem Schlägerkopf sind, ist von der Seite nicht zu sehen: Dort gilt das Übliche
    if (m.view === 'side' && m.kind !== 'putt') {
      const w = i <= m.ph.start ? 1 : 1 - smooth((i - m.ph.start) * m.dt, 0.02, 0.3), x = -m.s * ({ driver: 0, wood: 0.02 }[m.club] ?? 0.05);
      a.club.addScaledVector(X, (x - a.club.x) * w).normalize();
    }
    // Beim Ansprechen und im Treffmoment steht der Schlägerkopf am Boden, auch wenn ihn das Bild nicht zeigt
    const ph = m.ph, still = i <= ph.start ? 1 : 1 - smooth(Math.min(i - ph.start, Math.abs(i - ph.impact)) * m.dt, 0.02, 0.07);
    a.conf = Math.max(a.conf, 0.5 * still);
    a.still = still;
    a.wind = m.kind === 'putt' ? 0 : smooth(i, ph.back, (ph.back + ph.top) / 2) * (1 - smooth(i, (ph.transition + ph.down) / 2, ph.down));
    a.best = Math.max(a.arm.l.sWr, a.arm.r.sWr);
    return a;
  }

  // Abstand eines Körperpunkts vom gemessenen Bildpunkt in Metern (nach rechts, nach oben)
  miss(base, a, p, t) {
    const e = p.clone().sub(base.shoulderMid), g = 1 + (a.eye.d + e.dot(this.depthAxis)) * this.rig.near;
    return [(a.eye.u + e.dot(this.right)) / g - t[0], (a.eye.v + e.y) / g - t[1]];
  }

  // Aus Griff, Schlägerdrehung und Ellbogenlage die ganze Armkette
  chain(base, ref, sd, G, q, swivel) {
    const k = this.k, rig = this.rig, n = NAME[sd], sg = sd === 'l' ? 1 : -1, lead = sd === this.m.lead;
    const c = Z.clone().applyQuaternion(q), t = Y.clone().applyQuaternion(q), cs = Math.cos(SLANT), sn = Math.sin(SLANT);
    const F = t.clone().multiplyScalar(-cs).addScaledVector(c, sn), T = c.clone().multiplyScalar(cs).addScaledVector(t, sn), N = new V3().crossVectors(F, T).multiplyScalar(sg);
    const hold = lead ? G.clone() : G.clone().addScaledVector(c, 0.088 * k);
    const wr = hold.addScaledVector(F, -0.085 * k).addScaledVector(N, -0.032 * k);
    // Schulterblatt folgt der Hand, bei gestrecktem Arm weiter
    const root = base.p[n + 'Shoulder'], rest = base.clav[n], dir = rest.clone().normalize();
    const far = smooth(wr.distanceTo(root.clone().add(rest)) / (rig.upper + rig.fore), 0.86, 1.04);
    const aim = wr.clone().sub(root).normalize(), full = dir.angleTo(aim), axis = new V3().crossVectors(dir, aim).normalize();
    const lift = dir.clone().applyAxisAngle(axis, Math.min((0.2 + 0.25 * far) * full, rad(26)) * (1 - smooth(full, 2.4, 3.1))), sh = root.clone().addScaledVector(lift, rest.length());
    const d = wr.clone().sub(sh), L = d.length(), l1 = rig.upper, l2 = rig.fore, max = (l1 + l2) * 0.999;
    d.divideScalar(L);
    const Lc = Math.min(max, Math.max(L, 0.12 * k)), along = (l1 * l1 - l2 * l2 + Lc * Lc) / (2 * Lc), h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const pole = ref.clone().addScaledVector(d, -ref.dot(d)).normalize().applyAxisAngle(d, swivel);
    const el = sh.clone().addScaledVector(d, along).addScaledVector(pole, h), hum = el.clone().sub(sh).normalize(), f = wr.clone().sub(el).normalize();
    const crease = pole.clone().negate(); crease.addScaledVector(hum, -crease.dot(hum)).normalize();
    return { sd, sg, n, c, t, F, T, N, wr, sh, el, hum, f, crease, over: L - max, dir, lift, pole };
  }

  armCost(r, base, a, x) {
    const A = a.arm[x.sd], add = (v) => r.push(v), k = this.k, inv = base.chestInv;
    // Bild: Handgelenk und Ellbogen
    const iw = a.free ? 0 : 0.12 + 0.88 * A.sWr, ie = a.free ? 0 : 0.05 + 0.95 * A.sEl;
    const dw = this.miss(base, a, x.wr, A.wr), de = this.miss(base, a, x.el, A.el);
    add(dw[0] / 0.02 * iw); add(dw[1] / 0.02 * iw); add(de[0] / 0.04 * ie); add(de[1] / 0.04 * ie);
    // Gelenke
    const g = armAngles(x.sg, x.hum, x.crease, x.f, x.F, x.T, x.N, inv);
    for (const key of ['wristFlex', 'wristSide', 'forearm', 'upperArm', 'elbow']) {
      const [lo, hi] = LIMITS[key], v = g[key], m = 4; // etwas Abstand zur Grenze halten
      add((v > hi - m ? v - hi + m : v < lo + m ? v - lo - m : 0) / 2.5);
    }
    add(g.wristFlex / 35); add((g.wristSide + 5) / 45); add((g.forearm - 5) / 45); add((g.upperArm - 10) / 50);
    add((180 - g.elbow - A.elbow) / (a.strict ? 2 : (x.sd === this.m.lead ? 5 : 9) * (this.m.kind === 'putt' ? 1.3 : 1)));
    // Am höchsten Punkt ist der vordere Unterarm nach innen gedreht, sonst klappt ein verdeckter Arm falsch herum
    if (a.wind && x.sd === this.m.lead) { add(Math.max(0, g.forearm - 25) / 8 * a.wind); add(Math.max(0, 10 - g.upperArm) / 9 * a.wind); }
    // Oberarm quer vor der Brust bzw. nach hinten
    const inward = -g.hc.x * x.sg; add(Math.max(0, inward - 0.8) / 0.03); add(Math.max(0, -g.hc.z - 0.6) / 0.04);
    add(Math.max(0, x.over) / 0.004);
    // Nicht durch den Körper
    let hit = 0;
    const D = (p, rad2) => this.rig.depth(p, rad2 * k, base.chest).v;
    for (const u of [0.6, 0.8, 1]) hit += D(x.sh.clone().lerp(x.el, u), 0.014 + 0.03 * (u - 0.6)); // Oberarme dürfen anliegen
    add(hit / 0.008); hit = 0;
    for (const u of [0.25, 0.5, 0.75, 1]) hit += D(x.el.clone().lerp(x.wr, u), 0.04);
    hit += D(x.wr.clone().addScaledVector(x.F, 0.07 * k), 0.045);
    add(hit / 0.008); hit = 0;
    // Nicht durch Becken und Oberschenkel
    for (const u of [0, 0.25, 0.5, 0.75, 1]) hit += this.rig.legDepth(x.el.clone().lerp(x.wr, u), (0.042 - 0.012 * u) * k, base.legs);
    hit += this.rig.legDepth(x.wr.clone().addScaledVector(x.F, 0.07 * k), 0.045 * k, base.legs);
    add(hit / 0.01);
  }

  cost(v, i, prev, next, base = this.bases[i], a = this.aims[i]) {
    const r = [], [L, T] = this.sides, k = this.k;
    const xl = this.chain(base, this.refs[L][i], L, v.G, v.q, v.s[0]), xt = this.chain(base, this.refs[T][i], T, v.G, v.q, v.s[1]);
    this.armCost(r, base, a, xl); this.armCost(r, base, a, xt);
    // Schlägerrichtung: im Bild genau, in der Tiefe nur grob bekannt
    const c = xl.c, dc = c.clone().sub(a.club), sure = a.free ? 0.03 : 0.13 + (0.04 - 0.13) * smooth(a.conf, 0.1, 0.65), dep = a.free ? 0.03 : ((0.33 - 0.25 * a.low) * (1 - 0.6 * a.still)) * (1 - (a.hit ?? 0)) + 0.05 * (a.hit ?? 0); // im Treffmoment zeigt der Schläger zum Ball, nicht nach hinten
    r.push(dc.dot(this.right) / sure, dc.y / sure, dc.dot(this.depthAxis) / dep);
    // Hände in der Tiefe, und im Bild falls beide verdeckt sind
    const dg = xl.wr.clone().add(xt.wr).multiplyScalar(0.5).sub(a.grip), seen = Math.max(a.arm.l.seen, a.arm.r.seen);
    const gd = a.free ? 0.012 : this.m.view === 'side' ? 0.2 - 0.168 * a.low : 0.13 - 0.06 * a.arm[L].seen, gi = a.free ? 0.012 : 0.05 + 0.3 * a.best;
    r.push(dg.dot(this.depthAxis) / gd, dg.dot(this.right) / gi, dg.y / gi);
    if (a.free) r.push(v.G.distanceTo(v.G0 ?? v.G) / 0.05);
    // Unterarme dürfen sich nicht durchdringen, Griffende nicht in den Bauch
    let near = 0;
    for (const u of [0, 0.3, 0.6, 0.85]) for (const w of [0, 0.3, 0.6, 0.85]) near += Math.max(0, 0.075 * k - xl.el.clone().lerp(xl.wr, u).distanceTo(xt.el.clone().lerp(xt.wr, w)));
    r.push(near / 0.01, this.rig.depth(v.G.clone().addScaledVector(c, -0.09 * k), 0.03 * k, base.chest).v / 0.008);
    // Der Schaft geht weder durch Kopf und Hals noch durch die Schultern
    let club = 0;
    for (const u of [0.2, 0.32, 0.44, 0.56, 0.7]) {
      const p = v.G.clone().addScaledVector(c, u * k);
      club += this.rig.depth(p, 0.015 * k, base.chest).v + Math.max(0, 0.125 * k - p.distanceTo(base.head)) + Math.max(0, 0.075 * k - p.distanceTo(base.neck))
        + Math.max(0, 0.07 * k - p.distanceTo(xl.sh)) + Math.max(0, 0.07 * k - p.distanceTo(xt.sh));
    }
    r.push(club / 0.01);
    // Hände und Unterarme nicht durch den Kopf
    let face = 0;
    for (const x of [xl, xt]) for (const u of [0.5, 0.8, 1]) face += Math.max(0, 0.145 * k - x.el.clone().lerp(x.wr, u).distanceTo(base.head));
    r.push(face / 0.01);
    // Ruhige Bewegung: jedes Bild liegt nahe der Mitte seiner Nachbarn
    if (prev && next) {
      const e = v.G.clone().addScaledVector(prev.G, -0.5).addScaledVector(next.G, -0.5), z = this.dtScale;
      r.push(e.x / (0.009 * z), e.y / (0.009 * z), e.z / (0.009 * z));
      const h = prev.q.clone().slerp(next.q, 0.5).invert().multiply(v.q), sg = h.w < 0 ? -2 : 2;
      r.push(h.x * sg / (0.028 * z), h.y * sg / (0.028 * z), h.z * sg / (0.028 * z));
      for (const j of [0, 1]) r.push((v.s[j] - (prev.s[j] + next.s[j]) / 2) / (0.03 * z));
    } else if (prev || next) {
      const o = prev || next;
      r.push(v.G.distanceTo(o.G) / 0.015, v.q.angleTo(o.q) / 0.05, (v.s[0] - o.s[0]) / 0.05, (v.s[1] - o.s[1]) / 0.05);
    }
    return r;
  }

  move(v, d) {
    const q = new Q(d[3] / 2, d[4] / 2, d[5] / 2, 1).normalize();
    return { ...v, G: new V3(v.G.x + d[0], v.G.y + d[1], v.G.z + d[2]), q: v.q.clone().multiply(q), s: [v.s[0] + d[6], v.s[1] + d[7]] };
  }

  // Ein Schritt nach Levenberg-Marquardt für ein Bild
  improve(v, i, prev, next, base, a) {
    const f = (x) => this.cost(x, i, prev, next, base, a), r = f(v), n = 8, h = [1e-3, 1e-3, 1e-3, 2e-3, 2e-3, 2e-3, 3e-3, 3e-3];
    const e0 = r.reduce((s, x) => s + x * x, 0), jac = [];
    for (let j = 0; j < n; j++) { const d = new Array(n).fill(0); d[j] = h[j]; const q = f(this.move(v, d)); jac.push(q.map((x, t) => (x - r[t]) / h[j])); }
    const H = jac.map((x) => jac.map((y) => x.reduce((s, u, t) => s + u * y[t], 0))), g = jac.map((x) => x.reduce((s, u, t) => s + u * r[t], 0));
    let lam = v.lam ?? 0.05;
    for (let tr = 0; tr < 4; tr++) {
      const A = H.map((row, y) => [...row.map((x, z) => (y === z ? x * (1 + lam) + 1e-3 : x)), -g[y]]);
      for (let c = 0; c < n; c++) { let p = c; for (let y = c + 1; y < n; y++) if (Math.abs(A[y][c]) > Math.abs(A[p][c])) p = y; [A[c], A[p]] = [A[p], A[c]];
        for (let y = 0; y < n; y++) if (y !== c) { const u = A[y][c] / A[c][c]; for (let x = c; x <= n; x++) A[y][x] -= u * A[c][x]; } }
      const d = A.map((row, y) => row[n] / row[y]), big = Math.max(...d.slice(3).map(Math.abs), ...d.slice(0, 3).map((x) => Math.abs(x) * 5));
      const s = big > 0.4 ? 0.4 / big : 1, w = this.move(v, d.map((x) => x * s)), e = f(w).reduce((q, x) => q + x * x, 0);
      if (e < e0) { w.lam = Math.max(1e-3, lam / 3); w.e = e; return w; }
      lam *= 5;
    }
    return { ...v, lam: Math.min(lam, 50), e: e0 };
  }

  // saved: früher gerechnete Bewegung (siehe pack), spart die Suche
  solve(bases, saved) {
    this.bases = bases;
    // Ein Putt ist ruhig: dort stärker glätten, sonst zittern verdeckte Arme
    this.dtScale = Math.max(1, (this.m.dt * 60) ** 2) * (this.m.kind === 'putt' ? 0.35 : 1);
    // Bezugsrichtungen für die Ellbogen, drehungsarm durch den Schwung geführt
    this.refs = { l: [], r: [] };
    for (const sd of ['l', 'r']) {
      let ref = Z.clone().negate().applyQuaternion(bases[0].q.Spine2);
      bases.forEach((b, i) => { const d = this.aims[i].grip.clone().sub(b.p[NAME[sd] + 'Arm']).normalize(); ref = ref.clone().addScaledVector(d, -ref.dot(d)).normalize(); this.refs[sd].push(ref); });
    }
    const v = this.vars = saved?.length === bases.length
      ? saved.map((a) => ({ G: new V3(a[0], a[1], a[2]), q: new Q(a[3], a[4], a[5], a[6]).normalize(), s: [a[7], a[8]] }))
      : this.search(bases);
    // Schlagfläche: beim Ansprechen gerade zum Ziel, danach fest mit den Händen verbunden
    const s0 = v[this.m.ph.start], c = Z.clone().applyQuaternion(s0.q), toe = new V3().crossVectors(c, X).normalize(), now = Y.clone().applyQuaternion(s0.q);
    this.face = new Q().setFromAxisAngle(Z, Math.atan2(new V3().crossVectors(now, toe).dot(c), now.dot(toe)));
    return v.map((x, i) => this.pose(x, i, bases[i]));
  }

  pack() { return this.vars.map((v) => [v.G.x, v.G.y, v.G.z, v.q.x, v.q.y, v.q.z, v.q.w, ...v.s]); }

  search(bases) {
    const n = bases.length, TAU = Math.PI * 2, k = this.k;
    // Startlösung: Für einzelne Stützbilder von vielen Seiten aus suchen und die möglichen Haltungen sammeln,
    // danach die Folge wählen, die am flüssigsten ineinander übergeht.
    const gapN = Math.max(2, Math.round(this.m.gap / this.m.dt * 0.75)), keys = [];
    for (let i = 0; i < n - 1; i += gapN) keys.push(i);
    keys.push(n - 1);
    const arms = (v, i) => this.sides.map((sd, j) => {
      const x = this.chain(bases[i], this.refs[sd][i], sd, v.G, v.q, v.s[j]);
      x.g = armAngles(x.sg, x.hum, x.crease, x.f, x.F, x.T, x.N, bases[i].chestInv);
      return x;
    });
    const near = (x, y) => x - TAU * Math.round((x - y) / TAU);
    // Von einem Startpunkt zur nächsten möglichen Haltung; Doppelte werden aussortiert
    const refine = (list, i, out) => {
      for (let v of list) {
        if (out.some((o) => o.v.q.angleTo(v.q) < 0.22 && o.v.G.distanceTo(v.G) < 0.05 && Math.abs(o.v.s[0] - near(v.s[0], o.v.s[0])) + Math.abs(o.v.s[1] - near(v.s[1], o.v.s[1])) < 0.5)) continue;
        for (let j = 0; j < 14; j++) { const e = v.e; v = this.improve(v, i, null, null); if (j > 3 && e - v.e < 0.01 * v.e) break; }
        if (!out.some((o) => o.v.q.angleTo(v.q) < 0.2 && o.v.G.distanceTo(v.G) < 0.03 && Math.abs(o.v.e - v.e) < 4)) out.push({ v, x: arms(v, i) });
      }
      out.sort((x, y) => x.v.e - y.v.e).splice(12);
      return out;
    };
    const found = keys.map((i) => {
      const c = this.aims[i].club, t0 = Y.clone().addScaledVector(c, -c.y); if (t0.length() < 0.1) t0.copy(Z).addScaledVector(c, -c.z); t0.normalize();
      const starts = [];
      for (let r = 0; r < 12; r++) {
        const t = t0.clone().applyAxisAngle(c, (r / 12) * TAU), q = new Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new V3().crossVectors(t, c), t, c));
        const F = t.clone().multiplyScalar(-Math.cos(SLANT)).addScaledVector(c, Math.sin(SLANT)), G = this.aims[i].grip.clone().addScaledVector(c, -0.044 * k).addScaledVector(F, 0.085 * k);
        // Je Arm die zwei besten Ellbogenlagen dieser Griffdrehung
        const pick = this.sides.map((sd) => { const u = [];
          for (let y = 0; y < 8; y++) { const e = []; this.armCost(e, bases[i], this.aims[i], this.chain(bases[i], this.refs[sd][i], sd, G, q, (y / 8) * TAU)); u.push([e.reduce((p, x) => p + Math.min(60, x * x), 0), (y / 8) * TAU]); }
          return u.sort((x, y) => x[0] - y[0]).slice(0, 3); });
        for (const l of pick[0]) for (const o of pick[1]) starts.push({ q, G, s: [l[1], o[1]], e: l[0] + o[0] });
      }
      return refine(starts.sort((x, y) => x.e - y.e).slice(0, 40), i, []);
    });
    // Gute Haltungen an die Nachbarbilder weiterreichen, vorwärts und rückwärts
    const carry = (o, i) => o.map(({ v, x }) => {
      const turn = new Q().setFromUnitVectors(x[0].c, this.aims[i].club);
      return { G: v.G.clone(), q: turn.multiply(v.q), s: v.s.slice(), e: 1e9 };
    });
    for (let j = 1; j < keys.length; j++) refine(carry(found[j - 1], keys[j]), keys[j], found[j]);
    for (let j = keys.length - 2; j >= 0; j--) refine(carry(found[j + 1], keys[j]), keys[j], found[j]);
    const step = (A, B) => {
      const carried = new Q().setFromUnitVectors(A.x[0].c, B.x[0].c).multiply(A.v.q);
      return (A.v.G.distanceTo(B.v.G) / 0.12) ** 2 + (carried.angleTo(B.v.q) / 0.35) ** 2 + [0, 1].reduce((s, j) => s + (A.x[j].el.distanceTo(B.x[j].el) / 0.07) ** 2 + (A.x[j].crease.angleTo(B.x[j].crease) / 0.6) ** 2
        // Absichtlich ohne Umlauf bei 180 Grad: Ein Unterarm kann nicht hintenherum weiterdrehen
        + ((A.x[j].g.forearm - B.x[j].g.forearm) / 30) ** 2 + ((A.x[j].g.upperArm - B.x[j].g.upperArm) / 35) ** 2, 0);
    };
    const cost = [found[0].map((c) => c.v.e)], from = [null];
    for (let j = 1; j < keys.length; j++) {
      const c = [], f = [];
      for (const B of found[j]) { let lo = Infinity, at = 0; found[j - 1].forEach((A, y) => { const z = cost[j - 1][y] + step(A, B) * JUMP; if (z < lo) { lo = z; at = y; } }); c.push(lo + B.v.e); f.push(at); }
      cost.push(c); from.push(f);
    }
    let at = cost.at(-1).indexOf(Math.min(...cost.at(-1)));
    const way = [];
    for (let j = keys.length - 1; j >= 0; j--) { way[j] = found[j][at].v; if (from[j]) at = from[j][at]; }
    for (let j = 1; j < way.length; j++) way[j] = { ...way[j], s: way[j].s.map((x, q) => near(x, way[j - 1].s[q])) };
    let v = [];
    for (let j = 0; j < keys.length - 1; j++) for (let i = keys[j]; i < keys[j + 1] || (j === keys.length - 2 && i === n - 1); i++) {
      const u = (i - keys[j]) / (keys[j + 1] - keys[j]), A0 = way[j], B0 = way[j + 1];
      v.push({ G: A0.G.clone().lerp(B0.G, u), q: A0.q.clone().slerp(B0.q, u), s: A0.s.map((x, q) => x + (B0.s[q] - x) * u) });
    }
    const settle = (list, passes) => {
      let live = new Uint8Array(n + 2).fill(1); // nur dort weiterrechnen, wo sich noch etwas bewegt
      for (let pass = 0; pass < passes; pass++) {
        const next = new Uint8Array(n + 2);
        for (let x = 0; x < n; x++) {
          const i = pass % 2 ? n - 1 - x : x;
          if (!(live[i] || live[i + 1] || live[i + 2])) continue;
          const o = list[i], w = list[i] = this.improve(o, i, list[i - 1], list[i + 1]);
          if (w.G.distanceTo(o.G) > 2e-4 || w.q.angleTo(o.q) > 8e-4 || Math.abs(w.s[0] - o.s[0]) + Math.abs(w.s[1] - o.s[1]) > 2e-3) next[i + 1] = live[i + 1] = 1;
        }
        live = next;
      }
      return list;
    };
    const total = (list) => list.reduce((e, x) => e + x.e, 0);
    v = settle(v, 24);
    // Hakt die Bewegung irgendwo, die Stelle aus den guten Nachbarn neu ansetzen und nur bei Gewinn übernehmen
    for (let round = 0; round < 3; round++) {
      const typical = v.map((x) => x.e).sort((x, y) => x - y)[n >> 1], bad = v.map((x) => x.e > Math.max(70, typical * 2.5));
      if (!bad.some(Boolean)) break;
      const w = v.slice(), pad = 2 + round * 2;
      for (let i = 0; i < n; i++) if (bad[i]) {
        let e = i; while (e < n && bad.slice(e, e + pad + 1).some(Boolean)) e++;
        const lo = Math.max(0, i - pad), hi = Math.min(n - 1, e + pad), A0 = v[lo], B0 = v[hi];
        for (let j = lo; j <= hi; j++) {
          const u = hi > lo ? (j - lo) / (hi - lo) : 0, U = lo === 0 && bad[0] ? 1 : hi === n - 1 && bad[n - 1] ? 0 : u;
          w[j] = { G: A0.G.clone().lerp(B0.G, U), q: A0.q.clone().slerp(B0.q, U), s: A0.s.map((x, q) => x + (near(B0.s[q], x) - x) * U) };
        }
        i = hi;
      }
      settle(w, 20);
      if (total(w) < total(v)) v = w;
    }
    if (this.m.kind !== 'putt') for (let round = 0; round < 3; round++) { this.meet(v); v = settle(v, 8); }
    return settle(v, 10);
  }

  // Soll-Haltung: Griff ungefähr am gewünschten Ort, Schlägerrichtung wie jetzt, gleiche Grenzen
  solveTarget(base, i, w0, elbow) {
    const now = this.vars[i], a = this.aim(base, i), shift = vec(mid(base.w[15], base.w[16])).sub(vec(mid(w0[15], w0[16])));
    const [L, T] = this.sides, x = [L, T].map((sd, j) => this.chain(this.bases[i], this.refs[sd][i], sd, now.G, now.q, now.s[j]));
    a.free = true; a.club = x[0].c.clone(); a.grip = x[0].wr.clone().add(x[1].wr).multiplyScalar(0.5).add(shift);
    x.forEach((y) => { a.arm[y.sd].elbow = 180 - deg(y.hum.angleTo(y.f)); });
    if (elbow) { a.arm[L].elbow = elbow; a.strict = true; }
    let v = { G: now.G.clone().add(shift), q: now.q.clone(), s: now.s.slice() };
    v.G0 = v.G;
    for (let j = 0; j < 25; j++) v = this.improve(v, i, null, null, base, a);
    return this.pose(v, i, base);
  }

  pose(v, i, base) {
    const q = { ...base.q };
    this.sides.forEach((sd, j) => {
      const x = this.chain(base, this.refs[sd][i], sd, v.G, v.q, v.s[j]), n = x.n, turn = this.rig.turn, out = X.clone().multiplyScalar(x.sg);
      q[n + 'Shoulder'] = new Q().setFromUnitVectors(x.dir, x.lift).multiply(base.q.Spine2).multiply(base.slide);
      q[n + 'Arm'] = turn(out, Z, x.hum, x.crease);
      const straight = new Q().setFromUnitVectors(x.hum, x.f).multiply(q[n + 'Arm']), back = new Q().setFromUnitVectors(x.F, x.f);
      const t = x.T.clone().applyQuaternion(back), z = Z.clone().applyQuaternion(straight), a = Math.atan2(new V3().crossVectors(z, t).dot(x.f), z.dot(t));
      q[n + 'ForeArm'] = new Q().setFromAxisAngle(x.f, a * 0.5).multiply(straight); // Haut verteilt die Drehung über den Unterarm
      q[n + 'Hand'] = turn(out, Z, x.F, x.T);
    });
    const clubQ = v.q.clone().multiply(this.face);
    return { hips: base.p.Hips, q, grip: v.G.clone(), club: Z.clone().applyQuaternion(v.q), clubQ };
  }
}
