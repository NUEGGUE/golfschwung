// Körpermodell mit echtem Skelett. Aus den Gelenkpunkten wird für jedes Bild eine
// anatomisch mögliche Haltung berechnet: Füße am Boden, beide Hände am Griff, Arme außerhalb des Körpers.
import * as THREE from 'three';
import { GLTFLoader } from './vendor/three/GLTFLoader.js';
import { clone as cloneSkinned } from './vendor/three/SkeletonUtils.js';
import { J, mid, rad, angleAt } from './motion.js';
import { ArmSolver } from './arms.js';

const V = (p) => new THREE.Vector3(p[0], p[1], p[2]);
const Q = THREE.Quaternion;
const bone = (n) => `mixamorig${n}`;
const S = { l: 'Left', r: 'Right' };
export const COL = { lead: 0x3f8fd6, trail: 0xe0a92e, alert: 0xe8472f, ghost: 0x39b27a, back: 0xf3efe2, down: 0xb59cff };

let template = null;
export async function loadBody() {
  template ??= new GLTFLoader().loadAsync('./model/figur.glb').then((g) => g.scene).catch((e) => { template = null; throw e; });
  return template;
}

// Drehung aus zwei Achsen: a exakt, b so nah wie möglich
function basis(a, b) {
  const x = a.clone().normalize(), y = b.clone().addScaledVector(x, -b.dot(x)).normalize();
  return new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y));
}
function turn(a0, b0, a1, b1) {
  return new Q().setFromRotationMatrix(basis(a1, b1).multiply(basis(a0, b0).transpose()));
}
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const NX = X.clone().negate(), NY = Y.clone().negate(), NZ = Z.clone().negate();

const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

function bend(a, c, l1, l2, pole) { // mittleres Gelenk einer Zwei-Knochen-Kette
  const d = c.clone().sub(a), L = THREE.MathUtils.clamp(d.length(), Math.abs(l1 - l2) + 0.01, (l1 + l2) * 0.9995);
  d.normalize();
  const along = (l1 * l1 - l2 * l2 + L * L) / (2 * L), h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const p = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  return a.clone().addScaledVector(d, along).addScaledVector(p, h);
}

export class Solver {
  constructor(motion, swing, scene, saved) {
    this.m = motion; this.swing = swing;
    this.off = {};
    scene.traverse((o) => { if (o.isBone) this.off[o.name.replace('mixamorig', '')] = o.position.clone(); });
    const o = this.off, rigLeg = o.LeftLeg.length() + o.LeftFoot.length();
    const rigTorso = o.Spine.y + o.Spine1.y + o.Spine2.y + o.LeftShoulder.y - o.LeftUpLeg.y;
    const w = motion.world[motion.ph.start];
    const leg = (V(w[23]).distanceTo(V(w[25])) + V(w[25]).distanceTo(V(w[27])));
    const torso = V(mid(w[11], w[12])).distanceTo(V(mid(w[23], w[24])));
    this.k = THREE.MathUtils.clamp((leg + torso) / (rigLeg + rigTorso), 0.0075, 0.0115);
    const k = this.k;
    for (const v of Object.values(this.off)) v.multiplyScalar(k);
    this.near = this.nearness();
    const cb = Math.cos(rad(motion.base)), sb = Math.sin(rad(motion.base)), far = (w2, j) => (w2[j][0] - (w2[23][0] + w2[24][0]) / 2) * sb - (w2[j][2] - (w2[23][2] + w2[24][2]) / 2) * cb;
    // Armlänge der Person: die längsten gut sichtbaren Strecken im Bild (kürzer wirken Arme nur durch die Perspektive)
    const seg = (a, b) => {
      const v = [];
      for (const sd of ['l', 'r']) motion.img.forEach((im, i) => { const w2 = motion.world[i], p = im[J[sd + a]], q = im[J[sd + b]]; if (Math.min(p[2], q[2]) > 0.6) v.push(Math.hypot(p[0] - q[0], p[1] - q[1]) / motion.pxPerM * (1 + (far(w2, J[sd + a]) + far(w2, J[sd + b])) / 2 * this.near)); });
      return v.length > 10 ? v.sort((x, y) => x - y)[Math.floor(v.length * 0.8)] : 0;
    };
    // Ober- und Unterarm getrennt, sonst knickt der Ellbogen der Figur stärker als der im Video
    const fit = (len, bone) => (len ? THREE.MathUtils.clamp(len / this.off[bone].length(), 0.84, 1.14) : 0.96);
    this.armScale = { ForeArm: fit(seg('Sh', 'El'), 'LeftForeArm'), Hand: fit(seg('El', 'Wr'), 'LeftHand') };
    for (const [n, f] of Object.entries(this.armScale)) for (const sd of ['Left', 'Right']) this.off[sd + n].multiplyScalar(f);
    this.upper = this.off.LeftForeArm.length(); this.fore = this.off.LeftHand.length();
    this.thigh = this.off.LeftLeg.length(); this.shin = this.off.LeftFoot.length();
    const flat = (sd) => motion.atAddress((i) => { const q = motion.world[i]; const a = q[J[sd + 'Heel']], b = q[J[sd + 'Toe']]; return Math.atan2(b[1] - a[1], Math.hypot(b[0] - a[0], b[2] - a[2])); });
    this.flat = { l: flat('l'), r: flat('r') };
    const dir = (sd) => [0, 2].map((d) => motion.atAddress((i) => motion.world[i][J[sd + 'Toe']][d] - motion.world[i][J[sd + 'Heel']][d]));
    this.leadFoot = dir(motion.lead);

    // Standpunkt der hinteren Fußspitze beim Ansprechen
    const tr = J[motion.trail + 'Toe'];
    this.trailToe = [0, 2].map((d) => motion.atAddress((i) => motion.world[i][tr][d]));

    // Erst Rumpf und Beine, dann Arme, Hände und Schläger gemeinsam über den ganzen Schwung
    this.turn = turn;
    // Wahre Breite von Schultern und Hüfte: die größte über den Schwung gemessene
    this.broad = [[11, 12], [23, 24]].map(([a, b]) => { const v = motion.world.map((w2) => Math.hypot(...w2[a].map((x, d) => x - w2[b][d]))).sort((x, y) => x - y); return v[Math.floor(v.length * 0.9)]; });
    this.seen = motion.world.map((w2, i) => this.fromImage(w2, i));
    this.kneeAt = motion.world.map((w2, i) => this.knee(w2, i));
    // Beim Putt stehen die Beine still: überall die Beugung vom Ansprechen, für beide Beine
    if (motion.kind === 'putt') { const k0 = motion.atAddress((i) => this.kneeAt[i]); this.kneeBack = motion.atAddress((i) => this.knee(motion.world[i], i, motion.trail)); this.kneeAt = this.kneeAt.map(() => k0); }
    this.bases = this.seen.map((w2, i) => this.body(w2, swing.hint(i), this.kneeAt[i]));
    this.arms = new ArmSolver(this, this.bases);
    this.poses = this.arms.solve(this.bases, saved);
    const a = this.poses[motion.ph.start];
    this.clubLength = THREE.MathUtils.clamp((a.grip.y - 0.03) / Math.max(0.2, -a.club.y), ...(motion.kind === 'putt' ? [0.68, 1] : [0.8, 1.16]));
    // Driver und Hölzer liegen flacher als Eisen
    this.driver = motion.kind !== 'putt' && (motion.club ? ['driver', 'wood'].includes(motion.club) : motion.view === 'side' ? swing.incl < 49 : this.clubLength > 1.02);
  }

  // Haltung für eine veränderte Körperstellung (grüne Verbesserung)
  target(w, i, opts = {}) {
    const now = this.m.world[i], moved = this.seen[i].map((p, j) => p.map((v, d) => v + w[j][d] - now[j][d]));
    const bent = (q) => angleAt(q[J[this.m.lead + 'Hip']], q[J[this.m.lead + 'Kn']], q[J[this.m.lead + 'An']]);
    return this.arms.solveTarget(this.body(moved, this.swing.hint(i), this.kneeAt[i] + bent(w) - bent(now)), i, this.seen[i], opts.elbow);
  }

  // Winkel im vorderen Knie. Von der Seite ist er direkt im Bild zu sehen, sonst gilt allein die 3D-Schätzung.
  knee(w, i, sd = this.m.lead) {
    const ids = ['Hip', 'Kn', 'An'].map((n) => J[sd + n]), deep = angleAt(...ids.map((j) => w[j]));
    if (this.m.view !== 'side') return deep;
    const im = this.m.img[i], see = Math.min(...ids.map((j) => im[j][2])), flat = angleAt(...ids.map((j) => [im[j][0], im[j][1], 0]));
    return deep + (flat - deep) * 0.5 * Math.min(1, see / 0.5);
  }

  // Perspektive: Bei naher Kamera erscheint die ferne Schulter tiefer und der ferne Fuß höher, als sie sind.
  // Beide Füße stehen beim Ansprechen auf gleicher Höhe, daraus folgt der Kameraabstand. Ergebnis: 1/Abstand in 1/m.
  // Gelingt das nicht, gilt fast das übliche Handy-Objektiv: Ganz ohne Perspektive hinge der Figur die hintere Schulter zu hoch
  nearness() {
    const m = this.m; if (m.view !== 'side') return 0;
    const v = [], c = Math.cos(rad(m.base)), s = Math.sin(rad(m.base));
    for (let i = m.ph.start; i <= m.ph.back; i++) {
      const w = m.world[i], im = m.img[i], ox = (w[23][0] + w[24][0]) / 2, oz = (w[23][2] + w[24][2]) / 2, d = (j) => (w[j][0] - ox) * s - (w[j][2] - oz) * c, y = (j) => im[j][1] - m.height / 2;
      if (Math.min(im[27][2], im[28][2]) < 0.4) continue;
      const div = y(27) * d(27) - y(28) * d(28); if (Math.abs(div) > 1) v.push((y(28) - y(27)) / div);
    }
    const most = m.pxPerM / (0.78 * Math.max(m.width, m.height)), f = v.length < 5 ? 0 : v.sort((a, b) => a - b)[v.length >> 1];
    if (m.kind === 'putt') return THREE.MathUtils.clamp(f, 0, most);
    return THREE.MathUtils.clamp(f, 0.75 * most, most); // nicht näher als mit üblichem Handy-Objektiv möglich
  }

  // Was im Bild sichtbar ist, kommt aus dem Bild. Nur die Tiefe stammt aus der 3D-Schätzung.
  fromImage(w, i) {
    const m = this.m, im = m.img[i], h2 = mid(im[23], im[24]), o = mid(w[23], w[24]), c = Math.cos(rad(m.base)), s = Math.sin(rad(m.base));
    const depth = w.map((p) => (p[0] - o[0]) * s - (p[2] - o[2]) * c);
    // Die Schätzung staucht die Tiefe. Schultern und Hüfte sind aber immer gleich breit.
    if (m.view === 'side') [[11, 12], [23, 24]].forEach(([a, b], x) => {
      const flat = Math.hypot(im[a][0] - im[b][0], im[a][1] - im[b][1]) / m.pxPerM, half = (depth[a] - depth[b]) / 2, want = Math.sqrt(Math.max(0, this.broad[x] ** 2 - flat ** 2)) / 2;
      const grow = THREE.MathUtils.clamp(want / Math.max(1e-6, Math.abs(half)), 1, 1.6), c0 = (depth[a] + depth[b]) / 2;
      depth[a] = c0 + half * grow; depth[b] = c0 - half * grow;
    });
    const out = w.map((p, j) => {
      if (j > 26) return p;
      const d = depth[j], g = 1 + d * this.near, cy = m.height / 2, x = (im[j][0] - h2[0]) * g / m.pxPerM, y = -((im[j][1] - cy) * g - (h2[1] - cy)) / m.pxPerM;
      return [o[0] + x * c + d * s, o[1] + y, o[2] + x * s - d * c];
    });
    // Wo die Drehung nur angenommen ist, gilt sie statt der falsch gesehenen Schulter- und Hüftbreite
    if (m.guessed && i > m.ph.start && i < m.ph.impact) for (const [a, b] of [[11, 12], [23, 24]]) {
      const now = mid(out[a], out[b]), was = mid(w[a], w[b]);
      for (const j of [a, b]) out[j] = w[j].map((v, k) => v - was[k] + now[k]);
    }
    return out;
  }

  // Becken, Wirbelsäule, Kopf und Beine, jeweils innerhalb der Gelenkgrenzen
  body(w, hint, knee) {
    const o = this.off, q = {}, p = {}, P = (n) => V(w[J[n]]), M = this.m;
    const hip = V(mid(w[23], w[24])), sh = V(mid(w[11], w[12])), up = sh.clone().sub(hip).normalize();
    const hx = P('lHip').sub(P('rHip')).normalize(), sx = P('lSh').sub(P('rSh')).normalize();
    const hipsUp = up.clone().lerp(Y, 0.22).normalize();
    q.Hips = turn(X, Y, hx, hipsUp);
    // Schulterlinie bestimmt die Drehung, die Wirbelsäule die Neigung
    q.Spine2 = turn(X, Y, sx, up);
    // Die Schultern müssen genau in der gemessenen Richtung über der Hüfte liegen, sonst steht die Figur zu aufrecht.
    // Die Wirbelsäule dreht dabei höchstens etwa 46 Grad gegen das Becken, den Rest holen die Schulterblätter.
    const lim = THREE.MathUtils.clamp, top = o.LeftShoulder.clone().add(o.LeftArm).setX(0);
    // Von der Seite gefilmt ist die Seitneigung des Rumpfs nur geschätzt, die Neigung der Schulterlinie aber im Bild zu sehen: sie hat Vorrang
    const goal = up.clone(), away = new THREE.Vector3(Math.sin(rad(M.base)), 0, -Math.cos(rad(M.base)));
    let girdle = 0;
    for (let it = 0; it < 5; it++) {
      const rel = q.Hips.clone().invert().multiply(q.Spine2), ru = Y.clone().applyQuaternion(rel);
      const tw = new Q().setFromUnitVectors(Y, ru).invert().multiply(rel), twist = wrap(2 * Math.atan2(tw.y, tw.w));
      const extra = twist - lim(twist, -rad(46), rad(46));
      girdle = lim(girdle + extra, -rad(20), rad(20));
      q.Spine2.multiply(new Q().setFromAxisAngle(Y, -extra));
      q.Spine = q.Hips.clone().slerp(q.Spine2, 0.33);
      q.Spine1 = q.Hips.clone().slerp(q.Spine2, 0.7);
      const d = o.LeftUpLeg.clone().setX(0).negate().add(o.Spine).applyQuaternion(q.Hips)
        .add(o.Spine1.clone().applyQuaternion(q.Spine)).add(o.Spine2.clone().applyQuaternion(q.Spine1)).add(top.clone().applyQuaternion(q.Spine2));
      d.normalize();
      if (!it && M.view === 'side') { const t = goal.dot(away), x = d.dot(away); goal.addScaledVector(away, -t).setLength(1).multiplyScalar(Math.sqrt(1 - (x + (t - x) * 0.3) ** 2)).addScaledVector(away, x + (t - x) * 0.3); }
      if (it < 4) q.Spine2.premultiply(new Q().setFromUnitVectors(d, goal));
    }
    // Hängt der Schläger nach unten, steht die hintere Hand tiefer am Griff und mit ihr die hintere Schulter. Von der Seite ist diese
    // Schräge der Schulterlinie zu sehen, aber durch die Perspektive unsicher: Weniger als übliche 9 Grad sind es nicht, sonst reicht
    // der hintere Arm nicht bis vor den Körper. Die Wirbelsäule nimmt sie oben noch auf
    if (M.view === 'side' && M.kind !== 'putt') {
      const c = hint.club, hang = lim((-c[1] - 0.2) / 0.25, 0, 1) * lim((0.5 - Math.abs(c[0])) / 0.35, 0, 1), now = X.clone().applyQuaternion(q.Spine2);
      const lead = M.lead === 'l' ? 1 : -1, want = Math.max(rad(9), lead * Math.asin(lim(sx.y, -1, 1)));
      const miss = lim(lead * want - Math.asin(lim(now.y, -1, 1)), -rad(14), rad(14)) * hang;
      if (Math.abs(miss) > 1e-3) q.Spine2.premultiply(new Q().setFromAxisAngle(new THREE.Vector3(-now.z, 0, now.x).normalize().multiplyScalar(-1), -miss));
    }

    // Füße: der vordere bleibt stehen und dreht erst mit, wenn Hüfte und Knie nicht weiter können.
    // Der hintere geht auf die Spitze, die am Boden bleibt.
    const feet = {}, yawOf = (v) => Math.atan2(v.x, v.z), hipYaw = yawOf(Z.clone().applyQuaternion(q.Hips));
    for (const sd of ['l', 'r']) {
      const sg = sd === 'l' ? 1 : -1, a = P(sd + 'An'), heel = P(sd + 'Heel'), toe = P(sd + 'Toe'), d = toe.clone().sub(heel);
      const el = Math.atan2(d.y, Math.hypot(d.x, d.z)), lead = sd === M.lead;
      const pitch = lead ? 0 : lim((this.flat[sd] - el - 0.12) * 1.1, 0, 1.15);
      const f0 = lead ? new THREE.Vector3(this.leadFoot[0], 0, this.leadFoot[1]) : new THREE.Vector3(d.x, 0, d.z);
      if (f0.length() < 0.03) f0.copy(Z);
      f0.normalize();
      const knee = P(sd + 'Kn').sub(P(sd + 'Hip').add(P(sd + 'An')).multiplyScalar(0.5)).setY(0).multiplyScalar(4).add(f0);
      // positiv = nach außen gedreht
      // Unklare Messung (Fuß auf der Spitze oder Richtung nach hinten): Knie und Fuß folgen dem Becken
      const sure = (v) => v * (1 - THREE.MathUtils.smoothstep(Math.abs(v), rad(100), rad(170))) * (lead ? 1 : 1 - THREE.MathUtils.smoothstep(pitch, 0.35, 0.9));
      const out = lim(sure(sg * wrap(yawOf(knee) - hipYaw)), -rad(36), rad(44)), kneeYaw = hipYaw + sg * out;
      const footYaw = kneeYaw + sg * lim(sure(sg * wrap(yawOf(f0) - kneeYaw)), -rad(14), rad(24));
      const f = new THREE.Vector3(Math.sin(footYaw), 0, Math.cos(footYaw)), pole = new THREE.Vector3(Math.sin(kneeYaw), 0, Math.cos(kneeYaw));
      const yaw = turn(Z, Y, f, Y), side = new THREE.Vector3().crossVectors(Y, f);
      const foot = new Q().setFromAxisAngle(side, pitch).multiply(yaw);
      const toeOff = o.LeftToeBase.clone().applyQuaternion(foot);
      a.y = -(o.LeftToe_End.y + 0) + 0.017 * (this.k / 0.01) - toeOff.y;
      if (!lead) {
        const g = new THREE.Vector2(toe.x - this.trailToe[0], toe.z - this.trailToe[1]), drag = lim(g.length() - 0.04, 0, 0.1);
        g.setLength(drag || 1e-6);
        const ahead = toe.clone().sub(P(sd + 'An')).setY(0), rest = this.trailAhead ??= ahead.length();
        const at = f.clone().multiplyScalar(Math.max(0, rest - Math.hypot(toeOff.x, toeOff.z)) * Math.cos(pitch));
        a.x = this.trailToe[0] + g.x - at.x - toeOff.x; a.z = this.trailToe[1] + g.y - at.z - toeOff.z;
      }
      feet[sd] = { a, foot, yaw, f, pole };
    }
    // Becken so weit senken, dass beide Beine den Boden erreichen
    const leg = (this.thigh + this.shin) * 0.996;
    // Hüftgelenke liegen unter dem Beckenknochen
    const jointMid = o.LeftUpLeg.clone().setX(0).applyQuaternion(q.Hips);
    p.Hips = hip.clone().sub(jointMid);
    // Höhe des Beckens aus der gemessenen Streckung des vorderen Beins
    {
      const lift = (sd, knee) => {
        const h = o[S[sd] + 'UpLeg'].clone().applyQuaternion(q.Hips).add(p.Hips), d = h.clone().sub(feet[sd].a);
        const D2 = this.thigh ** 2 + this.shin ** 2 - 2 * this.thigh * this.shin * Math.cos(rad(Math.min(174, knee))), flat2 = d.x * d.x + d.z * d.z;
        return D2 > flat2 ? Math.sqrt(D2 - flat2) - d.y : 0;
      };
      const front = lift(M.lead, knee);
      p.Hips.y += this.kneeBack ? (front + lift(M.trail, this.kneeBack + knee - this.kneeAt[M.ph.start])) / 2 : front;
    }
    for (let it = 0; it < 4; it++) for (const sd of ['l', 'r']) {
      const h = o[S[sd] + 'UpLeg'].clone().applyQuaternion(q.Hips).add(p.Hips), d = h.clone().sub(feet[sd].a), L = d.length();
      if (L > leg) p.Hips.addScaledVector(d.normalize(), leg - L);
    }
    const put = (n, parent) => { p[n] = o[n].clone().applyQuaternion(q[parent]).add(p[parent]); };
    put('Spine', 'Hips'); put('Spine1', 'Spine'); put('Spine2', 'Spine1'); put('Neck', 'Spine2');
    for (const sd of ['l', 'r']) {
      const n = S[sd], h = o[n + 'UpLeg'].clone().applyQuaternion(q.Hips).add(p.Hips), a = feet[sd].a;
      const { pole } = feet[sd];
      const kn = bend(h, a, this.thigh, this.shin, pole);
      const u = kn.clone().sub(h), f = a.clone().sub(kn), back = f.clone().normalize().sub(u.clone().normalize()).addScaledVector(pole, -0.02);
      q[n + 'UpLeg'] = turn(NY, NZ, u, back); q[n + 'Leg'] = turn(NY, NZ, f, back);
      q[n + 'Foot'] = feet[sd].foot; q[n + 'ToeBase'] = feet[sd].yaw;
    }

    // Kopf
    const ex = P('lEar').sub(P('rEar')).normalize(), look = P('nose').sub(V(mid(w[J.lEar], w[J.rEar])));
    look.addScaledVector(ex, -look.dot(ex)).normalize();
    look.addScaledVector(new THREE.Vector3().crossVectors(look, ex).normalize(), 0.22).normalize();
    const hr = new THREE.Euler().setFromQuaternion(q.Spine2.clone().invert().multiply(turn(Z, X, look, ex)), 'YXZ');
    hr.set(lim(hr.x, -rad(38), rad(42)), lim(hr.y, -rad(68), rad(68)), lim(hr.z, -rad(24), rad(24)), 'YXZ');
    q.Head = q.Spine2.clone().multiply(new Q().setFromEuler(hr));
    q.Neck = q.Spine2.clone().slerp(q.Head, 0.45);

    // Schultergelenke; die Schulterblätter übernehmen den Rest der Drehung
    const clav = {}, shoulderMid = new THREE.Vector3(), slide = new Q().setFromAxisAngle(Y, girdle);
    for (const n of ['Left', 'Right']) {
      put(n + 'Shoulder', 'Spine2');
      clav[n] = o[n + 'Arm'].clone().applyQuaternion(slide).applyQuaternion(q.Spine2);
      p[n + 'Arm'] = p[n + 'Shoulder'].clone().add(clav[n]);
      shoulderMid.addScaledVector(p[n + 'Arm'], 0.5);
    }
    const chest = { q: q.Spine2, c: p.Spine1.clone().lerp(p.Neck, 0.45) };
    // Kopfmitte liegt gut 9 cm über dem Kopfgelenk
    const neck = p.Neck.clone().add(o.Head.clone().applyQuaternion(q.Neck).multiplyScalar(0.5));
    const head = p.Neck.clone().add(o.Head.clone().applyQuaternion(q.Neck)).add(new THREE.Vector3(0, 0.095, 0.02).multiplyScalar(this.k / 0.01).applyQuaternion(q.Head));
    // Oberschenkel: Mittellinie des Muskels liegt etwas vor und außerhalb des Knochens
    const legs = ['Left', 'Right'].map((n) => {
      const sg = n === 'Left' ? 1 : -1, z = this.k / 0.01, on = (x, f) => new THREE.Vector3(sg * x * z, 0, f * z).applyQuaternion(q[n + 'UpLeg']), hip = p.Hips.clone().add(o[n + 'UpLeg'].clone().applyQuaternion(q.Hips));
      return { a: hip.clone().add(on(0.022, 0.012)), b: hip.clone().add(o[n + 'Leg'].clone().applyQuaternion(q[n + 'UpLeg'])).add(on(0, 0.02)) };
    });
    legs.hips = { c: p.Hips, inv: q.Hips.clone().invert() };
    return { q, p, neck, head, legs, clav, slide, shoulderMid, chest, chestInv: q.Spine2.clone().invert(), w, hint };
  }

  // Oberschenkel als Kegel, Becken als Ellipsoid (Maße am Netz der Figur abgenommen): wie tief steckt eine Kugel mit Radius r darin?
  legDepth(pt, r, legs) {
    const k = this.k / 0.01; let v = 0;
    for (const { a, b } of legs) {
      const ab = b.clone().sub(a), u = Math.min(1, Math.max(0, pt.clone().sub(a).dot(ab) / ab.lengthSq()));
      v = Math.max(v, (0.099 - 0.036 * u) * k + r - pt.distanceTo(a.clone().addScaledVector(ab, u)));
    }
    const d = pt.clone().sub(legs.hips.c).applyQuaternion(legs.hips.inv), e = Math.hypot(d.x / (0.166 * k + r), d.y / (0.155 * k + r), (d.z + 0.025 * k) / (0.134 * k + r));
    return Math.max(0, v, (1 - e) * (0.134 * k + r));
  }

  // Rumpf als elliptischer Zylinder: wie tief steckt ein Punkt darin?
  depth(pt, r, chest) {
    const k = this.k / 0.01, d = pt.clone().sub(chest.c).applyQuaternion(chest.q.clone().invert());
    if (d.y > 0.2 * k || d.y < -0.46 * k) return { v: 0, d };
    const a = 0.142 * k + r, b = 0.118 * k + r, z = d.z - 0.012 * k;
    const e = Math.hypot(d.x / a, z / b);
    return { v: e < 1 ? (1 - e) * b : 0, d, e, a, b, z };
  }
  at(idx) {
    const i = Math.floor(idx), u = idx - i, a = this.poses[i], b = this.poses[Math.min(this.poses.length - 1, i + 1)];
    if (u < 1e-3) return a;
    const q = {};
    for (const n in a.q) q[n] = a.q[n].clone().slerp(b.q[n], u);
    const L = (n) => a[n].clone().lerp(b[n], u);
    return { hips: L('hips'), q, grip: L('grip'), club: L('club').normalize(), clubQ: a.clubQ.clone().slerp(b.clubQ, u) };
  }
}

const PARENT = {
  Spine: 'Hips', Spine1: 'Spine', Spine2: 'Spine1', Neck: 'Spine2', Head: 'Neck',
  ...Object.fromEntries(['Left', 'Right'].flatMap((n) => [[n + 'Shoulder', 'Spine2'], [n + 'Arm', n + 'Shoulder'], [n + 'ForeArm', n + 'Arm'], [n + 'Hand', n + 'ForeArm'],
    [n + 'UpLeg', 'Hips'], [n + 'Leg', n + 'UpLeg'], [n + 'Foot', n + 'Leg'], [n + 'ToeBase', n + 'Foot']])),
};
const ORDER = ['Hips', ...Object.keys(PARENT)];
const partOf = (name) => {
  const n = name.replace('mixamorig', '').replace(':', '');
  if (/Hand/.test(n)) return (n.startsWith('Left') ? 'l' : 'r') + (/Hand$/.test(n) ? 'Hand' : 'Finger');
  const m = /^(Left|Right)(Shoulder|Arm|ForeArm|UpLeg|Leg|Foot|Toe)/.exec(n);
  if (m) return (m[1] === 'Left' ? 'l' : 'r') + { Shoulder: 'Shoulder', Arm: 'Upper', ForeArm: 'Fore', UpLeg: 'Thigh', Leg: 'Shin', Foot: 'Foot', Toe: 'Foot' }[m[2]];
  if (/Neck|Head|Eye/.test(n)) return 'head';
  return n === 'Hips' ? 'pelvis' : 'chest';
};
const SKIN = 0xc79a78, SHIRT = 0xe6e1d4, TROUSERS = 0x39444a, SHOE = 0xf4f2ec;
const BASE = { head: SKIN, chest: SHIRT, pelvis: TROUSERS, Shoulder: SHIRT, Upper: SHIRT, Fore: SKIN, Hand: SKIN, Finger: SKIN, Thigh: TROUSERS, Shin: TROUSERS, Foot: SHOE };

// Die Vorlage in neutralere Proportionen bringen (Taille, Hüfte, Brust, kräftigere Arme).
function reshape(g, parts) {
  const pos = g.attributes.position, lerp = (y, keys) => {
    if (y <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) if (y <= keys[i][0]) { const u = (y - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]), e = u * u * (3 - 2 * u); return keys[i - 1][1] + (keys[i][1] - keys[i - 1][1]) * e; }
    return keys.at(-1)[1];
  };
  const wide = [[0.62, 1], [0.86, 0.93], [0.97, 0.92], [1.06, 1.02], [1.15, 1.2], [1.28, 1.08], [1.42, 1]];
  const front = [[0.7, 1], [0.95, 1], [1.08, 0.98], [1.16, 1.12], [1.29, 0.84], [1.4, 1]];
  const back = [[0.7, 1], [0.93, 0.86], [1.1, 1.1], [1.25, 1.04], [1.4, 1]];
  parts.forEach((p, i) => {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (/Upper|Fore/.test(p)) {
      const u = Math.min(1, Math.max(0, (Math.abs(x) - 0.17) / 0.08)) * (1 - Math.min(1, Math.max(0, (Math.abs(x) - 0.6) / 0.08)));
      const cy = 1.436, cz = -0.045; // Achse der Arme in der T-Haltung
      y = cy + (y - cy) * (1 + 0.16 * u); z = cz + (z - cz) * (1 + 0.16 * u);
    } else if (/chest|pelvis|Thigh/.test(p)) {
      x *= lerp(y, wide); z *= lerp(y, z > 0 ? front : back);
    }
    pos.setXYZ(i, x, y, z);
  });
  g.computeVertexNormals();
}

export class Figure {
  constructor(scene, solver, { ghost = false } = {}) {
    this.solver = solver; this.ghost = ghost; this.lead = solver.m.lead;
    this.group = new THREE.Group();
    const body = cloneSkinned(scene);
    this.bones = {}; this.meshes = [];
    body.traverse((o) => {
      if (o.isBone) this.bones[o.name.replace('mixamorig', '')] = o;
      if (o.isSkinnedMesh) this.meshes.push(o);
    });
    this.arm = this.bones.Hips.parent;
    this.arm.scale.setScalar(solver.k); this.arm.position.set(0, 0, 0); this.arm.quaternion.identity();
    this.group.add(body);
    for (const mesh of this.meshes) {
      const g = mesh.geometry = mesh.geometry.clone(), si = g.attributes.skinIndex, sw = g.attributes.skinWeight, count = si.count;
      mesh.userData.parts = Array.from({ length: count }, (_, v) => {
        let b = 0;
        for (let c = 1; c < 4; c++) if (sw.getComponent(v, c) > sw.getComponent(v, b)) b = c;
        return partOf(mesh.skeleton.bones[si.getComponent(v, b)].name);
      });
      reshape(g, mesh.userData.parts);
      mesh.userData.index = Array.from(g.index.array);
      mesh.userData.joints = /Joint/i.test(mesh.name);
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      mesh.material = new THREE.MeshStandardMaterial(ghost
        ? { color: COL.ghost, transparent: true, opacity: 0.55, roughness: 0.7 }
        : { vertexColors: true, roughness: mesh.userData.joints ? 0.5 : 0.78, metalness: 0 });
      mesh.castShadow = !ghost; mesh.receiveShadow = !ghost; mesh.frustumCulled = false;
    }
    for (const [n, f] of Object.entries(solver.armScale)) for (const sd of ['Left', 'Right']) this.bones[sd + n].position.multiplyScalar(f);
    this.curlFingers();
    this.buildCap();
    this.buildClub();
    this.highlight([]);
  }

  curlFingers() {
    for (const [side, sg] of [['Left', -1], ['Right', 1]]) {
      for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) [62, 82, 48].forEach((a, i) => {
        this.bones[`${side}Hand${f}${i + 1}`]?.quaternion.setFromAxisAngle(Z, sg * rad(a));
      });
      // Daumen liegt vorn auf dem Griff und zeigt den Schaft hinunter
      const [t1, t2, t3] = [1, 2, 3].map((i) => this.bones[`${side}HandThumb${i}`]);
      if (!t1 || !t2 || !t3) continue;
      const f = -sg, tip = new THREE.Vector3(f * 10.6, -5.2, 6.4), from = t1.position.clone();
      const q1 = new Q().setFromUnitVectors(t2.position.clone().normalize(), tip.clone().sub(from).add(new THREE.Vector3(-f * 1.5, 0, 1.5)).normalize());
      const at2 = from.clone().add(t2.position.clone().applyQuaternion(q1));
      const q2 = new Q().setFromUnitVectors(t3.position.clone().normalize(), tip.clone().sub(at2).normalize());
      t1.quaternion.copy(q1); t2.quaternion.copy(q1.clone().invert().multiply(q2)); t3.quaternion.identity();
    }
  }

  // Schirmmütze: daran sieht man sofort, wohin der Kopf schaut
  buildCap() {
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (const mesh of this.meshes) {
      const pos = mesh.geometry.attributes.position;
      mesh.userData.parts.forEach((p, i) => { v.fromBufferAttribute(pos, i); if (p === 'head' && v.y > 1.66) box.expandByPoint(v); });
    }
    const c = box.getCenter(new THREE.Vector3()), h = box.getSize(new THREE.Vector3()), at = new THREE.Vector3();
    for (let b = this.bones.Head; b?.isBone; b = b.parent) at.add(b.position);
    const cap = this.cap = new THREE.Group(), top = box.max.y, y = top - 0.095;
    const m = new THREE.MeshStandardMaterial(this.ghost ? { color: COL.ghost, transparent: true, opacity: 0.55 } : { color: 0x232a2d, roughness: 0.85 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 14, 0, Math.PI * 2, 0, Math.PI / 2), m);
    dome.scale.set(h.x * 0.575, 0.11, h.z * 0.575);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.008, 30, 1, false, -Math.PI / 2, Math.PI), m);
    brim.scale.set(h.x * 0.5, 1, 0.085); brim.position.z = h.z * 0.44; brim.rotation.x = 0.12;
    dome.castShadow = brim.castShadow = !this.ghost;
    cap.add(dome, brim);
    cap.rotation.x = -0.06;
    cap.position.set(0, y - at.y / 100, c.z - at.z / 100).multiplyScalar(100);
    cap.scale.setScalar(100);
    this.bones.Head.add(cap);
  }

  buildClub() {
    const g = this.club = new THREE.Group(), L = this.solver.clubLength, ghost = this.ghost;
    const mat = (color, rough, metal) => new THREE.MeshStandardMaterial(ghost ? { color: COL.ghost, transparent: true, opacity: 0.5 } : { color, roughness: rough, metalness: metal });
    const rod = (r0, r1, from, to, m) => {
      const c = new THREE.CylinderGeometry(r1, r0, to - from, 14);
      c.rotateX(Math.PI / 2); c.translate(0, 0, (from + to) / 2); // Schaft läuft entlang +Z
      const o = new THREE.Mesh(c, m); o.castShadow = !ghost; g.add(o);
    };
    rod(0.0135, 0.0105, -0.09, 0.2, mat(0x1d2122, 0.9, 0));
    rod(0.0078, 0.0055, 0.2, L, mat(0xd5dadb, 0.3, 0.75));
    let head;
    if (this.solver.driver) {
      head = new THREE.SphereGeometry(1, 28, 18); head.scale(0.044, 0.056, 0.03); // Tiefe, Breite, Höhe
      head.translate(-0.02, 0.036, 0.004);
    } else if (this.solver.m.kind === 'putt') {
      head = new THREE.BoxGeometry(0.03, 0.105, 0.026); head.translate(-0.008, 0.012, -0.004);
    } else {
      head = new THREE.BoxGeometry(0.016, 0.078, 0.046, 1, 1, 1); head.translate(0, 0.034, -0.006);
    }
    const h = new THREE.Mesh(head, mat(this.solver.driver ? 0x15181a : 0xc4cacc, 0.35, this.solver.driver ? 0.2 : 0.8));
    h.position.z = L; h.castShadow = !ghost;
    g.add(h);
    g.scale.x = this.solver.m.s; // Linkshänder: Schlägerkopf spiegeln
    this.group.add(g);
  }

  highlight(keys) {
    const L = this.lead, T = L === 'l' ? 'r' : 'l', arm = (s) => [s + 'Upper', s + 'Fore'];
    const map = { leadArm: arm(L), trailArm: arm(T), spine: ['chest'], shoulders: ['lShoulder', 'rShoulder'], pelvis: ['pelvis'], head: ['head'], lKnee: ['lShin', 'lThigh'], rKnee: ['rShin', 'rThigh'], lShin: ['lShin'], rShin: ['rShin'] };
    const on = new Set(keys.flatMap((k) => map[k] ?? [])), c = new THREE.Color();
    if (this.ghost) return;
    for (const mesh of this.meshes) {
      const col = mesh.geometry.attributes.color, cache = {};
      mesh.userData.parts.forEach((p, v) => {
        const key = cache[p] ??= (() => {
          const s = /^[lr][A-Z]/.test(p) ? p[0] : null, base = s ? BASE[p.slice(1)] : BASE[p];
          if (on.has(p)) return c.set(COL.alert).multiplyScalar(mesh.userData.joints ? 0.75 : 1).toArray();
          if (p === L + 'Finger') return c.set(SHOE).toArray();
          if (mesh.userData.joints && s && !p.endsWith('Finger')) return c.set(s === L ? COL.lead : COL.trail).toArray();
          if (mesh.userData.joints) return c.set(base).multiplyScalar(0.72).toArray();
          if (p === L + 'Hand') return c.set(SHOE).toArray(); // Handschuh
          return c.set(base).toArray();
        })();
        col.setXYZ(v, key[0], key[1], key[2]);
      });
      col.needsUpdate = true;
    }
  }

  apply(pose) {
    const { bones, solver } = this;
    bones.Hips.position.copy(pose.hips).divideScalar(solver.k);
    for (const n of ORDER) {
      const q = pose.q[n];
      if (!bones[n] || !q) continue;
      bones[n].quaternion.copy(PARENT[n] ? pose.q[PARENT[n]].clone().invert().multiply(q) : q);
    }
    this.club.position.copy(pose.grip);
    this.club.quaternion.copy(pose.clubQ);
  }

  // Schläger durchscheinend, wo er im Video nicht zu sehen war und nur ergänzt ist
  clubSeen(yes) {
    if (this.ghost || this.clubSure === yes) return;
    this.clubSure = yes;
    this.club.traverse((o) => { if (o.isMesh) { o.material.transparent = !yes; o.material.opacity = yes ? 1 : 0.38; o.material.needsUpdate = true; o.castShadow = yes; } });
  }

  // Soll-Haltung: nur Körperteile zeigen, die wirklich woanders sein sollten
  showOnly(pose, now) {
    const differs = (n) => pose.q[n].angleTo(now.q[n]) > 0.035, moved = pose.hips.distanceTo(now.hips) > 0.01, parts = new Set();
    const chest = moved || differs('Spine2');
    if (chest) ['chest', 'pelvis', 'head', 'lShoulder', 'rShoulder'].forEach((p) => parts.add(p));
    if (differs('Head')) parts.add('head');
    let hands = false;
    for (const [s, n] of [['l', 'Left'], ['r', 'Right']]) {
      if (chest || differs(n + 'Arm') || differs(n + 'ForeArm')) { [s + 'Upper', s + 'Fore', s + 'Hand', s + 'Finger'].forEach((p) => parts.add(p)); hands = true; }
      if (moved || differs(n + 'UpLeg') || differs(n + 'Leg')) [s + 'Thigh', s + 'Shin'].forEach((p) => parts.add(p));
    }
    for (const mesh of this.meshes) {
      const src = mesh.userData.index, p = mesh.userData.parts, out = [];
      for (let i = 0; i < src.length; i += 3) if (parts.has(p[src[i]]) && parts.has(p[src[i + 1]]) && parts.has(p[src[i + 2]])) out.push(src[i], src[i + 1], src[i + 2]);
      mesh.geometry.setIndex(out);
    }
    this.club.visible = hands;
    this.cap.visible = parts.has('head');
  }
}
