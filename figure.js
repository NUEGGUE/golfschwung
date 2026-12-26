// 3D-Szene: Boden, Licht, Kamera, Figur und Wege der Hände.
import * as THREE from 'three';
import { OrbitControls } from './vendor/three/OrbitControls.js';
import { Figure, COL } from './rig.js';

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false });
    this.renderer.shadowMap.enabled = true;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x26302d);
    this.scene.fog = new THREE.Fog(0x26302d, 5, 11);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 40);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.8;
    this.controls.maxDistance = 7;
    this.controls.maxPolarAngle = Math.PI * 0.52;
    this.controls.addEventListener('start', () => { this.flight = null; this.onUserMove?.(); });

    this.scene.add(new THREE.HemisphereLight(0xf3f6ff, 0x55655a, 1.5));
    const sun = new THREE.DirectionalLight(0xfff2dd, 2.3);
    sun.position.set(2.2, 4, 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.015;
    Object.assign(sun.shadow.camera, { left: -2, right: 2, top: 2.4, bottom: -1.5, far: 12 });
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0xcfe3ff, 0.9);
    rim.position.set(-2.5, 2.5, -3);
    this.scene.add(rim);

    const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 64), new THREE.MeshStandardMaterial({ color: 0x3c5040, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    const grid = new THREE.GridHelper(6, 24, 0x5f7566, 0x4a5f50);
    grid.position.y = 0.002;
    this.scene.add(grid);
    this.dynamic = new THREE.Group();
    this.scene.add(this.dynamic);
  }

  load(motion, solver, body) {
    this.dynamic.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); });
    this.dynamic.clear();
    this.m = motion; this.solver = solver;
    this.figure = new Figure(body, solver);
    this.target = new Figure(body, solver, { ghost: true });
    this.target.group.visible = false;
    this.dynamic.add(this.figure.group, this.target.group);

    // Ziellinie mit Pfeil: Sie läuft durch die Stelle, an der der Schlägerkopf beim Ansprechen steht, also durch den Ball
    const at = solver.poses[motion.ph.start], head = at && at.club.y < -0.3 ? at.grip.z + at.club.z * solver.clubLength : NaN;
    const z = Number.isFinite(head) ? Math.min(1.4, Math.max(0.3, head)) : 0.62, s = motion.s;
    const line = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.014), new THREE.MeshBasicMaterial({ color: 0xf3efe2 }));
    line.rotation.x = -Math.PI / 2;
    line.position.set(0, 0.006, z);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 3), new THREE.MeshBasicMaterial({ color: 0xf3efe2 }));
    tip.rotation.z = -s * Math.PI / 2;
    tip.scale.z = 0.1;
    tip.position.set(s * 1.36, 0.01, z);
    this.dynamic.add(line, tip);

    const hands = solver.poses.map((q) => q.grip);
    const tube = (from, to, color) => {
      const pts = [];
      for (let i = from; i <= to; i += 2) pts.push(hands[i]);
      if (pts.length < 3) return null;
      const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 3, 0.008, 8);
      const t = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 }));
      this.dynamic.add(t);
      return t;
    };
    this.trailBack = tube(motion.ph.start, motion.ph.top, COL.back);
    this.trailDown = tube(motion.ph.transition, motion.ph.impact, COL.down);
  }

  setTrails(on) { for (const t of [this.trailBack, this.trailDown]) if (t) t.visible = on; }

  setTarget(pose, now) {
    this.target.group.visible = !!pose;
    if (!pose) return;
    this.target.apply(pose);
    this.target.showOnly(pose, now);
  }

  // Blickrichtungen relativ zum Spieler
  look(name, instant = false) {
    const s = this.m.s, D = 3.9, tall = this.canvas.clientWidth < 0.95 * this.canvas.clientHeight;
    // Auf schmalen Flächen etwas zum Ball und nach unten schauen, damit der Schlägerkopf im Bild bleibt
    const out = tall && name === 'side' ? 0.3 : 0, look = new THREE.Vector3(0, tall && (name === 'side' || name === 'front') ? 0.74 : 0.82, 0.12 + out);
    const pos = {
      side: [(this.m.view === 'side' && this.m.ballDir * s < 0 ? s : -s) * D, 1.25, 0.25 + out], // von derselben Seite wie im Video
      front: [0, 1.2, D], rear: [0, 1.25, -D], top: [-s * 0.01, 4.3, 0.1], free: [-s * 2.5, 1.7, 2.9],
    }[name];
    // Die gefilmte Ansicht zeigt die Figur aus demselben Winkel wie das Video, auch wenn es schräg aufgenommen ist
    const b = (this.m.base * Math.PI) / 180;
    if (name === this.m.view && this.m.offAxis > 25) { pos[0] = -Math.sin(b) * D; pos[2] = Math.cos(b) * D; }
    const to = new THREE.Vector3(...pos);
    if (instant || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.camera.position.copy(to); this.controls.target.copy(look); this.flight = null;
    } else {
      this.flight = { from: this.camera.position.clone(), to, a: this.controls.target.clone(), b: look, t: performance.now() };
    }
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    const r = Math.min(2, devicePixelRatio);
    if (this.canvas.width !== Math.round(w * r) || this.canvas.height !== Math.round(h * r)) {
      this.renderer.setPixelRatio(r);
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      // Bei schmalen Flächen weiter öffnen, damit die ausgestreckten Arme hineinpassen.
      this.camera.fov = w / h < 0.8 ? 32 / Math.max(0.55, w / h / 0.8) : 32;
      // Auf kleinen Flächen verdecken die Knöpfe oben den Kopf: Figur kleiner zeigen und nach unten rücken
      const bar = h < 320 || document.body.dataset.big === 'scene' ? 46 : 0;
      this.camera.fov = (2 * Math.atan(Math.tan((this.camera.fov * Math.PI) / 360) * (h / (h - bar))) * 180) / Math.PI;
      this.camera.setViewOffset(w, h, 0, -bar / 2, w, h);
    }
  }

  render() {
    this.resize();
    if (this.flight) {
      const f = this.flight, u = Math.min(1, (performance.now() - f.t) / 550), e = 1 - (1 - u) ** 3;
      // Auf einem Bogen um den Spieler fliegen statt durch ihn hindurch.
      const a = new THREE.Spherical().setFromVector3(f.from.clone().sub(f.a));
      const b = new THREE.Spherical().setFromVector3(f.to.clone().sub(f.b));
      let dth = b.theta - a.theta;
      dth -= Math.PI * 2 * Math.round(dth / (Math.PI * 2));
      const sp = new THREE.Spherical(a.radius + (b.radius - a.radius) * e, a.phi + (b.phi - a.phi) * e, a.theta + dth * e);
      this.controls.target.lerpVectors(f.a, f.b, e);
      this.camera.position.setFromSpherical(sp).add(this.controls.target);
      if (u >= 1) this.flight = null;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
