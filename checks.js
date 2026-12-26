// Die eigentliche Schwungprüfung. Jede Regel misst etwas, vergleicht es mit einem
// Richtwert und liefert Kommentar, Übung und (wenn sinnvoll) eine Soll-Haltung.
//
// Woher die Richtwerte kommen, steht je Regel in sources.js. Sie haben Spielraum,
// weil eine einzelne Kamera Winkel nur auf etwa 5 bis 10 Grad genau hergibt.
import { J, add, sub, mul, mid, unit, dot, dist, angleAt, deg, rad, clone, solveJoint, reachArm } from './motion.js';
import { SOURCES } from './sources.js';

export const yt = (id, title, by) => ({ id, title, by, url: `https://www.youtube.com/watch?v=${id}` });
const V = {
  setup: yt('JZrsILHBqTk', 'Das Setup: richtig am Ball stehen', 'GOLFSTUN.DE'),
  aufstehen: yt('CVBybubXpIY', 'Early Extension: das Aufstehen im Golfschwung', 'Alexander Marx'),
  winkel: yt('LRn0O_LRlQg', 'Balance und Körperwinkel im Golfschwung', 'GOLFSTUN.DE'),
  drehung: yt('TGF5-jhv7RI', 'Sofort mehr Schulterdrehung für Golfer', 'Athletiktraining für Golfer'),
  arm: yt('MUR7s948Q1Y', 'Streckung des linken Arms verbessern (für zu Hause)', 'GOLFSTUN.DE'),
  weit: yt('i_FvCIvVWd0', 'Überschwingen: drei Hebel im Rückschwung', 'Martina Eberl Coaching'),
  arm2: yt('v4Hmy607en4', 'Linker Arm gestreckt im Golfschwung', 'Bausek Golf DE'),
  aussen: yt('SYHzdfXX7Gc', 'Außen nach innen: endlich weg damit', 'Golfen mit Freude'),
  stick: yt('0R3AG_3IQpg', 'Von außen nach innen? Nutze einen Ausrichtungsstick', 'Vaughan spielt den Platz'),
  tempo: yt('WG-1Pp64ECs', 'Rhythmus im Golfschwung trainieren', 'GOLFSTUN.DE'),
  tempo2: yt('zwUBLQRLMc4', 'Rhythmus und Tempo', 'Golf.de'),
  huefte: yt('LJ5qgBmk5fs', 'Hüftdrehung im Rückschwung: so bleibst du zentriert', 'Golfreich'),
  gewicht: yt('sw4sZP5W08c', 'Gewichtsverlagerung: Übung', 'Golfen mit Freude'),
  kopf: yt('3inypY4S7cI', 'Kopf ruhig halten', 'EINFACH BESSER GOLFEN'),
  finish: yt('WNw-X-uIdLQ', 'Rotation und stabiles Finish', 'GOLFSTUN.DE'),
  balance: yt('uOp_qWSllow', 'Balance im Schwung halten', 'Martina Eberl Coaching'),
  durch: yt('UDlDdEkN6yc', 'Gestreckte Arme durch den Treffmoment', 'Bausek Golf DE'),
};

// ---------- Hilfen für die Soll-Haltungen ----------
export const UPPER = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];
export const HEAD = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export function rotate(w, ids, origin, axis, angle) {
  const k = unit(axis), c = Math.cos(rad(angle)), s = Math.sin(rad(angle)), out = clone(w);
  for (const i of ids) {
    const v = sub(w[i], origin);
    const cross = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
    const d = dot(k, v) * (1 - c);
    out[i] = add(origin, v.map((x, q) => x * c + cross[q] * s + k[q] * d));
  }
  return out;
}
export function shift(w, ids, o) { const out = clone(w); for (const i of ids) out[i] = add(w[i], o); return out; }

export function plantLegs(w, ref) {
  let out = w;
  for (const s of ['l', 'r']) {
    const h = J[s + 'Hip'], k = J[s + 'Kn'], a = J[s + 'An'];
    out = clone(out);
    out[k] = solveJoint(out[h], ref[k], ref[a], dist(ref[h], ref[k]), dist(ref[k], ref[a]));
  }
  return out;
}
export const pelvis = (w) => mid(w[23], w[24]);
const chest = (w) => mid(w[11], w[12]);

function straightLead(w, m) {
  const s = J[m.lead + 'Sh'], h = J[m.lead + 'Wr'], e = J[m.lead + 'El'], t = J[m.trail + 'Wr'];
  const total = (dist(w[s], w[e]) + dist(w[e], w[h])) * 0.992;
  const wrist = add(w[s], mul(unit(sub(w[h], w[s])), total));
  const offset = sub(w[t], w[h]);
  return reachArm(reachArm(w, m.lead, wrist), m.trail, add(wrist, offset));
}

// ---------- Messgrößen ----------
export function measure(m) {
  const { ph, atAddress, s } = m, cm = (px) => (px / m.pxPerM) * 100 * ((m.tall || ADULT) / ADULT);
  // Orte im Bild ohne die Bewegung der Kamera
  const still = (p, i) => [p[0] - m.drift[i][0], p[1] - m.drift[i][1]], img = m.img;
  const hand2 = m.hand2.map(still), hip2 = m.hip2.map(still), sh2 = m.sh2.map(still);
  const headXY = (i) => still(mid(img[i][7], img[i][8]), i);
  const side = m.view === 'side';
  // Im Bild: wo liegt der Ball (Seitenansicht) bzw. das Ziel (Vorder-/Rückansicht)?
  const ballDir = Math.sign(atAddress((i) => hand2[i][0] - hip2[i][0])) || 1;
  const targetDir = (m.view === 'rear' ? -1 : 1) * s;
  const dir = side ? ballDir : targetDir;
  const lean = (i) => deg(Math.atan2((m.sh2[i][0] - m.hip2[i][0]) * dir, m.hip2[i][1] - m.sh2[i][1]));
  const a0 = {
    lean: atAddress(lean), hipX: atAddress((i) => hip2[i][0]),
    headX: atAddress((i) => headXY(i)[0]), headY: atAddress((i) => headXY(i)[1]),
    sh: atAddress((i) => m.shYaw[i]), hip: atAddress((i) => m.hipYaw[i]),
  };
  const elbow = (i, sd = m.lead) => angleAt(m.joints[i][J[sd + 'Sh']], m.joints[i][J[sd + 'El']], m.joints[i][J[sd + 'Wr']]);
  const knee = (i, sd) => angleAt(m.world[i][J[sd + 'Hip']], m.world[i][J[sd + 'Kn']], m.world[i][J[sd + 'An']]);
  const vis = (i, ids) => Math.min(...ids.map((k) => img[i][k][2]));

  // Kleine Leute bewegen sich in cm weniger: Die Grenzen schrumpfen mit, sonst gilt bei Kindern zu viel als in Ordnung
  const size = Math.min(1, (m.tall || ADULT) / ADULT);
  // upto: der größte ganze cm-Wert, der noch kein Fehler ist. Sonst steht da „bis 10 cm“, und 10 cm gelten trotzdem als Fehler
  const upto = (v) => { let k = Math.ceil(v * size) + 1; while (k > 0 && Math.round(k / size) > v) k--; return k; };
  const r = { size, lim: (v) => Math.round(v * size), upto, side, dir, a0, lean, elbow, knee, vis, headXY, cm };
  r.shoulderTurn = Math.abs(m.shYaw[ph.top] - a0.sh);
  r.hipTurn = Math.abs(m.hipYaw[ph.top] - a0.hip);
  // Bei dunkler Kleidung im Gegenlicht verwechselt die Erkennung Brust und Rücken. Dann scheint die Schulter schon vor
  // dem höchsten Punkt weit zurückzudrehen. So ein Wert ist unbrauchbar.
  let most = 0;
  for (let i = ph.start; i <= ph.top; i++) most = Math.max(most, Math.abs(m.shYaw[i] - a0.sh));
  // Mehr als etwa 130° schafft niemand, auch das ist dann ein Lesefehler.
  // Auch eine Drehung in die falsche Richtung gibt es nicht, und wer die Hände über die Schultern hebt, hat auch gedreht.
  const wrong = Math.max(...m.shYaw.slice(ph.start, ph.top + 1).map((q) => (q - a0.sh) * (m.hand === 'right' ? 1 : -1)));
  r.turnLost = most - r.shoulderTurn > 25 || r.shoulderTurn > 140 || wrong > 20 || (r.shoulderTurn < 60 && hand2[ph.top][1] < sh2[ph.top][1]);
  // Die Hüfte dreht oft noch weiter, wenn die Hände schon oben sind: Es zählt die weiteste Stelle bis kurz danach
  r.finishAt = ph.finish;
  for (let i = Math.min(ph.finish, ph.impact + Math.round(0.2 / m.dt)); i <= Math.min(m.n - 1, ph.finish + Math.round(0.7 / m.dt)); i++) if (Math.abs(m.hipYaw[i] - a0.hip) > Math.abs(m.hipYaw[r.finishAt] - a0.hip)) r.finishAt = i;
  r.finishTurn = Math.abs(m.hipYaw[r.finishAt] - a0.hip);
  // Schauen die Schultern ganz zum Ziel, kann die Hüfte nicht weit zurück sein: Im Profil misst die Kamera sie zu klein
  r.finishThrough = side && Math.max(...Array.from({ length: Math.max(1, Math.min(m.n - 1, ph.finish + Math.round(0.7 / m.dt)) - ph.finish + 1) }, (_, k) => Math.abs(m.shYaw[ph.finish + k] - a0.sh))) >= 90;
  // Von vorne gefilmt steht am Ende der Rücken zur Kamera. Die Erkennung hält ihn oft für die Brust, und die Drehung scheint
  // wieder zurückzugehen, obwohl die Hände oben bleiben. In Wahrheit ist der Körper dann über das Profil hinaus gedreht.
  if (m.view === 'front' && ph.finishSeen) {
    const on = Array.from({ length: Math.min(m.n, ph.finish + Math.round(0.7 / m.dt)) - ph.impact }, (_, k) => ph.impact + k);
    const far = on.reduce((a, b) => (Math.abs(m.shYaw[b]) > Math.abs(m.shYaw[a]) ? b : a)), rest = on.filter((i) => i > far);
    const typical = (f) => { const v = rest.map(f).sort((a, b) => a - b); return v[v.length >> 1]; };
    const hips = Math.max(...on.map((i) => Math.abs(m.hipYaw[i])));
    if (Math.abs(m.shYaw[far]) > 80 && hips > 70 && rest.length > 0.15 / m.dt && typical((i) => Math.abs(m.shYaw[i])) < Math.abs(m.shYaw[far]) - 20 && typical((i) => (m.sh2[i][1] - m.hand2[i][1]) / m.torsoPx) > -0.3) r.finishThrough = true;
  }
  r.setupLean = a0.lean;
  r.setupKnee = atAddress((i) => (knee(i, 'l') + knee(i, 'r')) / 2);
  // Der Arm zählt über die ganze Umkehr: Er muss durchgehend zu sehen sein, und es gilt die gestreckteste Stelle
  r.topSpan = Array.from({ length: ph.top - Math.min(ph.top, ph.high ?? ph.top) + 1 }, (_, k) => ph.top - k);
  r.leadArmTop = Math.max(...r.topSpan.map((i) => elbow(i)));
  r.hipShift = (i) => cm((hip2[i][0] - a0.hipX) * dir);
  r.headShift = (i) => cm((headXY(i)[0] - a0.headX) * dir);
  r.headRise = (i) => cm(a0.headY - headXY(i)[1]);
  r.backTime = m.dt * (ph.transition - ph.start);
  r.downTime = m.dt * (ph.impact - ph.transition);
  // Oben kehren Hände und Schläger nicht im selben Bild um. Als Umkehr zählt eine Stelle zwischen „Hände am höchsten Punkt"
  // und „Hände sinken", der Abstand der beiden geht in die Unsicherheit ein.
  const high = Math.max(ph.start + 1, ph.high ?? ph.top);
  r.tempoLow = (high - ph.start) / Math.max(1, ph.impact - high); r.tempoHigh = r.backTime / r.downTime;
  // Der Schläger steht oben einen Augenblick fast still. Die Hälfte davon zählt noch zum Rückschwung, wie beim Zählen der Bilder auf der Tour
  // Ist die Umkehr des Schlägers selbst zu sehen, zählt höchstens ein kurzer Augenblick dazu, auch wenn die Hände noch warten
  const turnAt = Math.min(ph.impact - 1, ph.top + Math.min((Math.max(ph.top, ph.transition) - ph.top) / 2, ph.turned ? 0.06 / m.dt : Infinity));
  r.tempoBack = m.dt * (turnAt - ph.start); r.tempoDown = m.dt * (ph.impact - turnAt); r.tempo = r.tempoBack / r.tempoDown;

  // Steht die Kamera schräg zur Linie der Fersen, sieht jede Bewegung zum Ziel im Bild teils aus wie eine zum Ball.
  // Genau dahinter liegen die Fersen im Bild etwa 5 cm auseinander, bei voller Standbreite von rund 45 cm.
  r.skew = 0;
  if (side) {
    const heel = (sd) => atAddress((i) => img[i][sd === 'l' ? 29 : 30][0]);
    r.skew = Math.min(0.6, Math.max(0, (cm((heel(m.lead) - heel(m.trail)) * ballDir) - 5) / 45));
    if (r.skew < 0.2) r.skew = 0; // so wenig sagt nichts aus, der Stand ist selten ganz gerade
  }
  r.hipGive = Math.round(8 * r.skew); r.handGive = Math.round(12 * r.skew); // so viel cm können davon kommen

  // Von der Seite gefilmt, aber mit Blick vom Ziel her: Dann liegt der Ball im Bild auf der anderen Seite
  r.fromTarget = side && ballDir * s < 0;
  if (side) {
    // Wie weit kommen die Hände im Abschwung näher am Ball zurück als im Rückschwung?
    // Verglichen wird jeweils auf gleicher Höhe zwischen Hüfte und Schulter.
    const pathX = (from, to, y) => {
      const st = Math.sign(to - from);
      for (let i = from; i !== to; i += st) {
        const y0 = hand2[i][1], y1 = hand2[i + st][1];
        if ((y0 - y) * (y1 - y) <= 0 && y0 !== y1) {
          const u = (y - y0) / (y1 - y0);
          return { x: hand2[i][0] + u * (hand2[i + st][0] - hand2[i][0]), i };
        }
      }
      return null;
    };
    const yHip = hip2[ph.top][1], ySh = sh2[ph.top][1], gaps = [];
    for (const f of [0.3, 0.4, 0.5, 0.6, 0.7]) {
      const y = yHip + (ySh - yHip) * f;
      const b = pathX(ph.top, ph.start, y), d = pathX(ph.top, ph.impact, y);
      if (b && d) gaps.push({ gap: cm((d.x - b.x) * dir), i: d.i, back: b.i });
    }
    if (gaps.length) {
      r.loop = gaps.reduce((q, g) => q + g.gap, 0) / gaps.length;
      r.loopAt = gaps[Math.floor(gaps.length / 2)];
    }
  }
  return r;
}

export const n0 = (v) => Math.round(v);
const secs2 = (v) => v.toFixed(2).replace('.', ',');
export const n1 = (v) => (Math.round(v * 10) / 10).toString().replace('.', ',');
export const word = (m, lead) => ((m.hand === 'right') === lead ? 'link' : 'recht');

// level: 0 passt, 1 kleiner Punkt, 2 wichtiger Punkt
export const grade = (v, mild, severe) => (v >= severe ? 2 : v >= mild ? 1 : 0);

// ---------- Schläger ----------
// Bereiche je Schläger. setup: Vorbeugung in Grad und ab wann es zu aufrecht ist, stance: Standbreite in Schulterbreiten,
// sway: Hüfte vom Ziel weg in cm (Richtwert, Fehler ab). any: Schläger nicht angegeben, dann gilt nur als Fehler, was bei jedem einer wäre
export const ADULT = 175; // Körpergröße, mit der ohne Angabe gerechnet wird
export const CLUBS = {
  driver: { name: 'Driver', setup: [20, 45], low: 17, stance: [1.1, 2.2], tight: 1, sway: [9, 9], tour: 'mit dem Driver etwa 2 bis 6 cm' },
  wood: { name: 'Holz/Hybrid', setup: [22, 47], low: 19, stance: [1, 2.1], tight: 1, sway: [8, 8], tour: 'etwa 2 bis 5 cm' },
  iron: { name: 'Eisen', setup: [25, 50], low: 22, stance: [1, 2], tight: 1, sway: [6, 7], tour: 'mit einem mittleren Eisen höchstens etwa 3 cm' },
  wedge: { name: 'Wedge', setup: [25, 53], low: 22, stance: [0.8, 1.8], tight: 0.8, sway: [6, 7], tour: 'mit kurzen Schlägern höchstens etwa 3 cm' },
  bunker: { name: 'Bunkerschlag', setup: [25, 53], low: 22, stance: [0.9, 2.1], tight: 0.85, sway: [6, 7], tour: 'mit kurzen Schlägern höchstens etwa 3 cm' },
};
const ANY = { name: '', setup: [25, 50], low: 17, stance: [1, 2.1], tight: 1, sway: [7, 9], tour: 'je nach Schläger bis etwa 6 cm' };
export const clubOf = (m) => CLUBS[m.club] ?? ANY;
// Was beim jeweiligen Schläger anders ist und die App nicht messen kann
export const CLUB_TIPS = {
  driver: (m) => [`Der Ball liegt weit vorne, auf Höhe der Innenseite der ${word(m, true)}en Ferse.`, 'Tee ihn so hoch auf, dass etwa der halbe Ball über den Schlägerkopf ragt.', 'Steh etwas breiter und aufrechter als mit einem Eisen, der Oberkörper neigt sich leicht vom Ziel weg.', 'Triff den Ball im Aufschwung des Schlägers, nicht von oben.'],
  wood: (m) => [`Der Ball liegt etwas hinter der Driver-Position, knapp innerhalb der ${word(m, true)}en Ferse. Beim Hybrid noch eine Ballbreite weiter zur Mitte.`, 'Lass den Schläger flach über den Boden streichen. Versuch nicht, den Ball anzuheben.'],
  iron: () => ['Der Ball liegt etwa in der Mitte des Stands, bei langen Eisen ein bis zwei Ballbreiten weiter vorne.', 'Triff erst den Ball, dann den Boden: Das Loch im Rasen beginnt etwas vor der Stelle, an der der Ball lag.'],
  wedge: () => ['Der Ball liegt in der Mitte des Stands, die Füße stehen enger.', 'Etwas mehr Gewicht bleibt von Anfang an auf dem vorderen Fuß.', 'Ein kürzerer Schwung ist hier gewollt. Deshalb zählt wenig Drehung mit dem Wedge nicht als Fehler.'],
  bunker: (m) => [`Der Ball liegt weiter vorne als sonst mit dem Wedge, etwa gegenüber der Innenseite der ${word(m, true)}en Ferse.`, 'Dreh die Schlagfläche etwas auf und greif erst dann zu. Grab die Füße leicht in den Sand ein und geh etwas tiefer in die Knie.', 'Das Gewicht bleibt etwas mehr auf dem vorderen Fuß.', 'Triff den Sand etwa 5 cm hinter dem Ball und schwing ganz durch. Der Sand trägt den Ball heraus.', 'Auf der Runde darf der Schläger den Sand vor dem Schlag nicht berühren.'],
};
const kurz = (m) => m.club === 'wedge' || m.club === 'bunker'; // ein kürzerer Schwung ist hier gewollt
const mit = (m) => (CLUBS[m.club] ? ` (${CLUBS[m.club].name})` : '');

// ---------- Regeln ----------
const RULES = [
  {
    id: 'setup', views: ['side'], name: 'Vorbeugung beim Ansprechen',
    run(m, r) {
      const v = r.setupLean, low = v < 30, B = clubOf(m), [from, to] = B.setup, level = low ? grade(B.low - n0(v), 2, 7) : grade(v - to, 0.01, 6), lean = low ? from + 7 : to - 10;
      return {
        level, lean, near: n0(v) < from || n0(v) > to, edge: `unter ${from}° oder über ${to}°`, at: m.ph.start, value: `${n0(v)}° Vorbeugung`, goal: `Richtwert ${from} bis ${to}°${mit(m)}${m.club ? '' : '. Mit dem Driver steht man aufrechter, dort sind auch 20° normal'}`,
        joints: ['spine'], overlay: 'spine',
        title: low ? 'Du stehst zu aufrecht am Ball' : 'Du beugst dich zu weit vor',
        what: low
          ? 'Der Oberkörper ist beim Ansprechen wenig aus der Hüfte geneigt. Die Arme haben dadurch kaum Platz zum freien Hängen, und der Schwung wird schnell flach um den Körper herum.'
          : 'Der Oberkörper hängt weit nach vorne. Das Gewicht rutscht auf die Zehen, und im Treffmoment richtest du dich leicht auf.',
        fix: low
          ? 'Schiebe den Po nach hinten, bis die Arme locker unter den Schultern hängen. Der Rücken bleibt lang, die Knie sind nur leicht gebeugt.'
          : 'Stell dich etwas näher an den Ball und richte die Brust auf, bis du das Gewicht mitten auf den Füßen spürst.',
        drill: ['Schläger an der Wirbelsäule', ['Halte einen Schläger längs hinter dem Rücken: eine Hand hinter dem Nacken, die andere hinter dem Kreuz. Er berührt Hinterkopf, oberen Rücken und Steißbein.', 'Beuge dich aus der Hüfte vor, ohne dass ein Kontaktpunkt abreißt.', 'Bleib so vorgebeugt, nimm den Schläger vom Rücken nach vorne und stell ihn hinter den Ball. 10 Wiederholungen vor dem Training. Bei Rückenschmerzen lass die Übung weg.']],
        video: V.setup,
        ok: v < from + 1 ? `Vorbeugung ${n0(v)}°: ${n0(v) >= from ? 'im Richtwert, eher am aufrechten Ende' : m.club ? 'knapp unter dem Richtwert, aber innerhalb der Messgenauigkeit' : 'für ein Eisen etwas aufrecht, für einen Driver normal. Gib oben den Schläger an, dann passt der Richtwert genau'}.` : `Vorbeugung ${n0(v)}° beim Ansprechen: gute Grundlage.`,
        ghost: (w) => rotate(w, UPPER, pelvis(w), [1, 0, 0], lean - v),
      };
    },
  },
  {
    id: 'knees', views: ['side'], name: 'Kniebeugung beim Ansprechen',
    run(m, r) {
      const v = r.setupKnee, bent = v < 140, level = bent ? grade(140 - v, 0.01, 10) : grade(v - 170, 0.01, 8);
      return {
        level, at: m.ph.start, value: `${n0(180 - v)}° gebeugt`, goal: 'Richtwert 10 bis 40°', joints: ['lKnee', 'rKnee'],
        title: bent ? 'Du gehst zu tief in die Knie' : 'Deine Knie sind durchgedrückt',
        what: bent ? 'Mit stark gebeugten Knien sitzt du eher, als dass du stehst. Die Hüfte kann schlechter drehen, und die Höhe ändert sich im Schwung leicht.' : 'Mit gestreckten Knien fehlt die Stabilität, und die Hüfte dreht schwerer.',
        fix: bent ? 'Richte die Beine auf, bis die Knie über der Mitte der Schuhe stehen.' : 'Löse die Knie ganz leicht, als wolltest du gleich einen Ball fangen.',
        drill: ['Hüpfen und stehen', ['Hüpfe zweimal locker auf der Stelle. Geht das nicht gut, wippe nur leicht in den Knien.', 'Bleib nach der Landung stehen: Das ist deine natürliche Kniebeugung.', 'Beuge dich aus der Hüfte vor und nimm den Schläger dazu.']],
        video: V.setup, ok: m.club === 'bunker' && v > 155 ? 'Kniebeugung passt. Im Bunker darfst du ruhig etwas tiefer stehen, dann triffst du den Sand leichter.' : 'Kniebeugung beim Ansprechen passt.',
      };
    },
  },
  {
    id: 'stance', views: ['front', 'rear'], name: 'Standbreite',
    run(m, r) {
      // Räumlich geschätzt und direkt im Bild gemessen. Bei Kindern und schrägem Blick weicht eines davon oft ab, dann zählt das unauffälligere
      const flat = (i, a, b) => Math.hypot(m.img[i][a][0] - m.img[i][b][0], m.img[i][a][1] - m.img[i][b][1]);
      const both = [m.atAddress((i) => dist(m.world[i][27], m.world[i][28]) / dist(m.world[i][11], m.world[i][12])), m.atAddress((i) => flat(i, 27, 28) / flat(i, 11, 12))];
      // Passen beide zusammen, zählt die Mitte: Sonst käme ein breiterer Stand mal schmaler heraus als ein schmaler
      const v = Math.abs(both[0] - both[1]) < 0.6 ? (both[0] + both[1]) / 2 : both.sort((a, b) => Math.abs(a - 1.5) - Math.abs(b - 1.5))[0];
      const B = clubOf(m), [from, to] = B.stance, narrow = v < from, level = narrow ? grade(B.tight - v, 0.01, 0.25) : grade(v - to - 0.1, 0.01, 0.4);
      return {
        level, near: !level && (+v.toFixed(1) < from || +v.toFixed(1) > to), edge: `knapp außerhalb von ${n1(from)} bis ${n1(to)}`, at: m.ph.start, value: `${n1(v)} × Schulterbreite`, goal: `Richtwert ${n1(from)} bis ${n1(to)} ×${mit(m)}`, joints: ['lShin', 'rShin'],
        title: narrow ? 'Dein Stand ist zu schmal' : 'Dein Stand ist sehr breit',
        what: narrow ? 'Bei schmalem Stand fehlt der Halt für einen schnellen Schwung.' : 'Bei sehr breitem Stand kann die Hüfte kaum drehen, und das Gewicht kommt schwer auf den vorderen Fuß.',
        fix: narrow ? (m.club === 'driver' ? 'Stell die Füße mit dem Driver etwas breiter als schulterbreit.' : m.club ? 'Stell die Füße etwa schulterbreit.' : 'Stell die Füße etwa schulterbreit, mit dem Driver etwas breiter.') : 'Hol die Füße etwas zusammen, bis du im Durchschwung leicht auf den vorderen Fuß kommst.',
        drill: ['Stand prüfen', ['Lege zwei Schläger parallel auf den Boden, so breit wie deine Schultern.', 'Stell die Fußinnenseiten daran.', 'Schlage 10 Bälle und halte jedes Mal das Finish.']],
        video: V.setup, ok: v < from ? 'Dein Stand ist für diesen Schläger eher schmal.' : v > to ? 'Dein Stand ist für diesen Schläger eher breit.' : `Standbreite passt${m.club ? ` zum Schläger${mit(m)}` : ''}.`,
      };
    },
  },
  {
    id: 'turn', views: ['side', 'front', 'rear'], name: 'Schulterdrehung',
    run(m, r) {
      if (r.fromTarget) return { na: 'Die Kamera steht auf der Seite des Ziels. Von dort ist die Drehung nicht sicher messbar. Stelle sie auf die andere Seite, mit Blick zum Ziel.' };
      if (r.turnLost) return { na: 'Brust und Rücken waren im Bild nicht sicher zu unterscheiden. Hilfreich sind Licht von vorne statt Gegenlicht und Kleidung, die sich vom Hintergrund abhebt.' };
      // Die Drehung ist mit einer Kamera nur auf etwa 15° genau (gleiche Person, gleicher Schwung): erst deutlich darunter ist es ein Fehler
      const v = r.shoulderTurn, short = kurz(m), level = short ? 0 : grade(65 - n0(v), 1, 12);
      return {
        level, near: !level && !short && n0(v) < 80, edge: short ? undefined : 'von 65° bis 79°', tol: short ? undefined : 'Ein Fehler erst unter 65°', at: m.ph.top, value: v > 110 ? 'über 110° Schulterdrehung' : `etwa ${n0(v)}° Schulterdrehung`, goal: short ? `Richtwert beim vollen Schwung ab 80°. ${m.club === 'bunker' ? 'Im Bunker' : 'Mit dem Wedge'} ist weniger oft gewollt und kein Fehler` : 'Richtwert ab 80°, Tourspieler etwa 100°. Als Fehler zählt es erst unter 65°, denn eine Kamera misst die Drehung nur auf etwa 15° genau', joints: ['spine', 'shoulders'],
        title: 'Die Schultern drehen zu wenig auf',
        what: 'Am höchsten Punkt fehlt Drehung im Oberkörper. Die Arme müssen die fehlende Bewegung ersetzen, das kostet Kraft und führt oft zu einem Abschwung von außen.',
        fix: `Dreh den Rücken zum Ziel. Die ${word(m, true)}e Schulter wandert dabei unter das Kinn. Die hintere Hüfte darf mitdrehen.`,
        drill: ['Drehen mit Schläger vor der Brust', ['Kreuze die Arme und halte einen Schläger quer vor die Schultern.', 'Geh in deine Ansprechhaltung und dreh auf, bis der Schläger über den Ball hinaus zeigt.', 'Halte 2 Sekunden. 3 × 10 Wiederholungen.']],
        video: V.drehung, ok: short && n0(v) < 80 ? `Die Schultern drehen etwa ${n0(v)}°. Für einen kürzeren Schlag ist das in Ordnung.` : n0(v) < 80 ? `Die Schultern drehen ordentlich auf (etwa ${n0(v)}°). Etwas mehr darf es sein.` : `Volle Schulterdrehung (${v > 100 ? 'über 90°' : `etwa ${n0(v)}°`}), die Hüfte dreht etwa ${n0(r.hipTurn)}° mit.`,
        ghost: (w) => rotate(w, UPPER, pelvis(w), sub(chest(w), pelvis(w)), -m.s * (90 - v)),
      };
    },
  },
  {
    id: 'leadArm', views: ['side', 'front', 'rear'], name: 'Führungsarm am höchsten Punkt',
    run(m, r) {
      if (Math.min(...r.topSpan.map((i) => r.vis(i, [J[m.lead + 'El'], J[m.lead + 'Wr']]))) < 0.35) return { na: `Der ${word(m, true)}e Arm ist am höchsten Punkt verdeckt.` };
      // Von vorne zeigt der Oberarm oben oft in die Tiefe und der Ellbogen liegt hinter dem Kopf. Dann ist seine Beugung nur geraten.
      const top = m.img[m.ph.top], upper = dist(top[J[m.lead + 'Sh']].slice(0, 2), top[J[m.lead + 'El']].slice(0, 2)) / m.pxPerM;
      if (!r.side && upper < 0.22) return { na: `Der ${word(m, true)}e Arm zeigt am höchsten Punkt von der Kamera weg. Von der Seite ist er besser zu messen.` };
      // Liegt der Ellbogen im Bild dort, wo der Kopf ist, sieht man ihn nicht
      const ears = [0, 1].map((k) => (top[J.lEar][k] + top[J.rEar][k]) / 2);
      if (!r.side && dist(top[J[m.lead + 'El']].slice(0, 2), ears) / m.pxPerM < 0.2) return { na: `Der ${word(m, true)}e Ellbogen ist am höchsten Punkt hinter dem Kopf verdeckt. Von der Seite ist er besser zu messen.` };
      const v = r.leadArmTop;
      // Zeigt der Oberarm von der Seite teils zur Kamera, ist er im Bild zu kurz. Der Arm wirkt dann geknickt, obwohl er lang ist
      if (r.side && upper < 0.21 && n0(180 - v) > 35) return { na: `Der ${word(m, true)}e Oberarm zeigt am höchsten Punkt teils zur Kamera. Ob der Arm gebeugt ist, lässt sich so nicht sicher messen. Sieh selbst im Video nach: Von der Hand bis zur Schulter soll er fast eine gerade Linie sein.` };
      const lim = r.side ? 45 : 40, give = r.side ? 5 : 10, level = grade(n0(180 - v) - lim - give, 1, 13), L = word(m, true); // von der Seite zeigt der Arm fast zur Kamera, das ist ungenauer
      return {
        level, near: !level && n0(180 - v) > lim - 6, at: m.ph.top, value: `Ellbogen um ${n0(180 - v)}° gebeugt`, goal: `In Ordnung bis ${lim + give}°, ab ${lim - 5}° schon grenzwertig. Eine Messungenauigkeit von ${give}° ist darin schon enthalten`, joints: ['leadArm'], overlay: 'leadArm',
        title: level === 2 ? `Der ${L}e Arm knickt am höchsten Punkt ein` : `Der ${L}e Arm gibt am höchsten Punkt etwas nach`,
        what: `Der ${L}e Ellbogen ist oben ${level === 2 ? 'deutlich' : 'etwas stärker als der Richtwert'} gebeugt. Dadurch wird der Schwungradius kleiner, und du musst den Arm bis zum Ball genau rechtzeitig wieder strecken. Dann triffst du den Ball mal gut und mal schlecht.`,
        fix: `Halte die Hände im Rückschwung weit weg von der Brust und hol nur so weit aus, wie der ${L}e Arm lang bleibt. Er soll aber nicht verkrampfen. Eine leichte Beugung haben auch Tourspieler.`,
        drill: ['Dreiviertel-Schwung mit langem Arm', [`Ohne Schläger, in der Ansprechhaltung: Führ den ${L}en Arm langsam zurück. Die ${word(m, false)}e Hand stützt ihn am Handgelenk.`, 'Stoppe, sobald der Ellbogen nachgeben will. Das ist dein höchster Punkt.', 'Nimm jetzt den Schläger wie immer in beide Hände. Schlage 15 Bälle mit genau dieser Schwunglänge, Tempo etwa 60 Prozent.']],
        video: V.arm, video2: V.arm2, ok: n0(180 - v) > lim - 6 ? `Der ${L}e Arm ist oben sichtbar gebeugt (${n0(180 - v)}°), aber noch nicht so stark, dass es klar ein Fehler ist.` : n0(180 - v) > 25 ? `Der ${L}e Arm ist oben ${n0(180 - v) > 32 ? 'etwas' : 'leicht'} gebeugt (${n0(180 - v)}°). Das kommt auch bei guten Spielern vor.` : `Der ${word(m, true)}e Arm bleibt am höchsten Punkt lang.`,
        ghost: (w) => straightLead(w, m), ghostElbow: 172,
      };
    },
  },
  {
    id: 'over', views: ['side', 'front', 'rear'], name: 'Schläger am höchsten Punkt',
    run(m) {
      const q = m.topClub;
      if (!q || q.spread > 25) return { na: 'Der Schläger ist am höchsten Punkt im Bild nicht deutlich genug zu sehen. Oft zeigt er dort von der Kamera weg oder liegt vor Kopf und Armen. Stört der Hintergrund, hilft eine ruhige, helle Fläche dahinter.' };
      const v = q.below, five = Math.round(Math.abs(v) / 5) * 5, level = grade(n0(v), 13, 28), fake = m.view === 'side' && !level && q.seen > v + 7 && q.seen > 6;
      return {
        level, tol: 'Ein Fehler erst ab 13° darüber', at: m.ph.top, value: v > 5 ? `Schläger etwa ${five}° über die Waagerechte hinaus` : v > -8 ? 'Schläger etwa waagerecht' : `Schläger etwa ${five}° vor der Waagerechten`, goal: 'Richtwert: höchstens etwa waagerecht. Auf etwa ±10° genau, bis 12° darüber ist deshalb kein Fehler', joints: ['leadArm', 'trailArm'], overlay: 'club',
        title: level === 2 ? 'Du holst deutlich zu weit aus' : 'Du holst etwas zu weit aus',
        what: 'Der Schläger hängt am höchsten Punkt über die Waagerechte hinaus. Einzelne gute Spieler schwingen so. Meistens geben dabei aber der Griff oder der vordere Arm nach, und du musst im Abschwung viel ausgleichen.',
        fix: `Hör auf auszuholen, sobald die Brust fertig gedreht ist. ${m.club === 'driver' ? `Der ${word(m, true)}e Arm darf beim Driver etwas höher als waagerecht stehen, der Schläger geht aber nicht über die Waagerechte.` : `Der ${word(m, true)}e Arm geht höchstens bis zur Waagerechten.`} Für dich fühlt sich das wie ein Dreiviertel-Schwung an.`,
        drill: ['Gefühlter halber Schwung', ['Hol ohne Ball so weit aus, wie es sich nach der Hälfte anfühlt, und halte an.', 'Schau nach oben oder auf ein Video: Der Schläger liegt höchstens waagerecht. Merk dir dieses Gefühl.', 'Schlage 15 Bälle mit genau diesem Gefühl. Film zwischendurch einen und sieh nach.']],
        video: V.weit, video2: V.arm, ok: fake ? 'Der Schläger zeigt im Bild zwar nach unten, ist aber etwa waagerecht. Das liegt am Blickwinkel: Was hoch ist und von der Kamera weg zeigt, sinkt im Bild ab. Ein klarer Überschwung ist es nicht.' : v > 5 ? 'Der Schläger geht oben ein wenig über die Waagerechte hinaus. Das ist noch kein klarer Überschwung.' : v > -8 ? `Der Schläger liegt oben etwa waagerecht.${m.view === 'side' && q.look < v - 12 ? ' Im Bild sieht er steiler aus, weil er teils von der Kamera weg zeigt. Das ist herausgerechnet.' : ''}` : `Der Schläger bleibt oben vor der Waagerechten. Das ist kein Fehler, viele gute Spieler holen so aus.${m.view === 'side' && Math.abs(q.look - v) > 9 ? ` Im Bild sieht er ${q.look > v ? (q.look > -8 ? 'fast waagerecht' : 'flacher') : 'steiler'} aus, weil er teils von der Kamera weg zeigt. Das ist herausgerechnet.` : ''}`,
      };
    },
  },
  {
    id: 'sway', views: ['front', 'rear'], name: 'Hüfte im Rückschwung',
    run(m, r) {
      const v = -r.hipShift(m.ph.top), B = clubOf(m), [goal, bad] = B.sway, level = grade(v / r.size, bad, bad + 4);
      return {
        level, near: !level && n0(v / r.size) >= goal, edge: `ab ${r.lim(goal)} cm`, tol: `Ein Fehler erst ab ${r.lim(bad + 1)} cm`, at: m.ph.top, value: `Hüfte ${n0(Math.max(0, v))} cm vom Ziel weg`, goal: `Richtwert unter ${r.lim(goal)} cm${mit(m)}. Tourspieler: ${B.tour}`, joints: ['pelvis'], overlay: 'hipLine',
        title: 'Die Hüfte schiebt zur Seite, statt zu drehen',
        what: 'Im Rückschwung wandert das Becken deutlich vom Ziel weg. Ein paar Zentimeter sind normal, hier ist es mehr. Du musst es im Abschwung genauso weit zurückschieben, sonst triffst du den Boden vor dem Ball.',
        fix: `Dreh die ${word(m, false)}e Hüfttasche nach hinten. Der Druck bleibt auf der Innenseite des ${word(m, false)}en Fußes.`,
        drill: ['Drehen an der Wand', [`Stell dich so hin, dass die ${word(m, false)}e Hüfte eine Handbreit von einer Wand entfernt ist.`, 'Dreh ohne Schläger auf, ohne die Wand zu berühren.', '20 Wiederholungen, danach 10 langsame Schläge mit demselben Gefühl.', 'Ohne Wand: Steck einen Stab oder Schirm knapp neben die Hüfte in den Boden.']],
        video: V.huefte, ok: n0(v / r.size) >= goal ? 'Die Hüfte wandert im Rückschwung etwas zur Seite. Das ist noch im Rahmen.' : 'Die Hüfte bleibt im Rückschwung zentriert.',
        ghost: (w) => plantLegs(shift(w, [...UPPER, 23, 24], [m.s * (v - 2) / 100, 0, 0]), w),
      };
    },
  },
  {
    id: 'reverse', views: ['front', 'rear'], name: 'Oberkörper am höchsten Punkt',
    run(m, r) {
      const v = r.lean(m.ph.top), level = grade(v, 4, 9);
      return {
        level, soft: level === 1, at: m.ph.top, value: `${n0(Math.abs(v))}° ${v > 0 ? 'zum Ziel' : 'vom Ziel weg'} geneigt`, goal: 'Richtwert: nicht zum Ziel geneigt', joints: ['spine'], overlay: 'spine',
        title: 'Der Oberkörper kippt oben zum Ziel',
        what: 'Am höchsten Punkt lehnt die Wirbelsäule in Richtung Ziel. Im Abschwung fällst du dann nach hinten weg. Auf Dauer belastet das auch den unteren Rücken.',
        fix: 'Dreh um die Wirbelsäule, statt seitlich zu kippen. Die Brust steht oben über dem hinteren Bein.',
        drill: ['Kopf hinter dem Ball', ['Mach den Rückschwung vor einem Spiegel oder mit der Handykamera von vorne.', 'Stoppe oben: Das Brustbein liegt über der Innenseite des hinteren Oberschenkels.', '10 langsame Wiederholungen mit 2 Sekunden Halten.']],
        video: V.huefte, ok: 'Der Oberkörper kippt am höchsten Punkt nicht zum Ziel.',
        ghost: (w) => rotate(w, UPPER, pelvis(w), [0, 0, 1], m.s * (v + 5)),
      };
    },
  },
  {
    id: 'path', views: ['side'], name: 'Weg der Hände im Abschwung',
    run(m, r) {
      if (!r.loopAt) return { na: 'Der Weg der Hände war nicht durchgehend zu sehen.' };
      const v = r.loop, give = r.handGive, level = grade(n0(n0(v) / r.size) - give, 13, 18), edge = r.lim(10);
      return {
        level, near: !level && n0(v) >= edge, at: r.loopAt.i, value: n0(Math.max(0, v)) ? `Hände etwa ${n0(v)} cm weiter vorne als im Rückschwung` : 'Hände auf demselben Weg zurück (0 cm)', goal: `In Ordnung bis ${r.upto(12 + give)} cm, ab ${edge} cm schon grenzwertig.${r.size < 0.9 ? ' Die Grenze ist an die Körpergröße angepasst.' : ''} ${give ? slant(give, r.upto(12)) : 'Eine Messungenauigkeit von 2 cm ist darin schon enthalten'}`, joints: ['leadArm', 'trailArm'], overlay: 'path',
        title: 'Deine Hände schieben im Abschwung nach vorne',
        what: 'Beim Ausholen laufen die Hände nah am Körper, beim Abschwung weiter vorne, Richtung Ball. Golfer sagen dazu „von außen nach innen“: Der Schläger kommt von der falschen Seite der Ziellinie und streift schräg über den Ball. Typische Folgen sind Slice und gezogene Schläge.',
        fix: `Lass die Hände am Anfang des Abschwungs zuerst nach unten fallen, Richtung ${word(m, false)}e Hosentasche. Drück dabei in den ${word(m, true)}en Fuß. Erst danach dreht die Brust zum Ziel.`,
        drill: ['Pumpen von oben', ['Schwing bis zum höchsten Punkt und halte kurz an.', `Senke die Hände zweimal bis auf Hüfthöhe ab. Der ${word(m, false)}e Ellbogen geht dabei vor die ${word(m, false)}e Hüfte, und die Brust zeigt noch vom Ziel weg.`, 'Schwing beim dritten Mal durch und triff den Ball. 3 × 8 Bälle mit halbem Tempo.']],
        video: V.aussen, video2: V.stick, ok: n0(v) >= edge ? 'Die Hände kommen im Abschwung etwas weiter vorne zurück als im Rückschwung. Das liegt noch in der Messgenauigkeit.' : 'Die Hände kommen im Abschwung auf einem guten Weg zurück.',
        ghost: (w) => {
          const back = -(v - 4) / 100;
          const L = J[m.lead + 'Wr'], T = J[m.trail + 'Wr'];
          const o = [0, 0, back];
          return reachArm(reachArm(w, m.lead, add(w[L], o)), m.trail, add(w[T], o));
        },
      };
    },
  },
  {
    id: 'head', views: ['side', 'front', 'rear'], name: 'Kopf',
    run(m, r) {
      let worst = m.ph.start, max = 0;
      for (let i = m.ph.start; i <= m.ph.impact; i++) {
        const d = Math.hypot(r.headShift(i), r.headRise(i));
        if (d > max) { max = d; worst = i; }
      }
      const level = grade(n0(n0(max) / r.size), 13, 17), up = r.headRise(worst), along = r.headShift(worst);
      const vertical = Math.abs(up) > Math.abs(along);
      const where = vertical ? (up > 0 ? 'nach oben' : 'nach unten')
        : r.side ? (along > 0 ? 'zum Ball' : 'vom Ball weg') : (along > 0 ? 'zum Ziel' : 'vom Ziel weg');
      const edge = r.lim(vertical && up < 0 ? 10 : 8);
      // Geht der Kopf schräg, gilt der ganze Weg. Dann beide Richtungen nennen, sonst klingt es nach mehr Höhe, als im Bild zu sehen ist
      const rise = up > 0 ? 'nach oben' : 'nach unten', drift = r.side ? (along > 0 ? 'zum Ball' : 'vom Ball weg') : (along > 0 ? 'zum Ziel' : 'vom Ziel weg');
      const slope = Math.min(Math.abs(up), Math.abs(along)) >= Math.max(4, 0.45 * Math.max(Math.abs(up), Math.abs(along))), both = slope ? `${n0(Math.abs(up))} cm ${rise} und ${n0(Math.abs(along))} cm ${drift}` : '';
      return {
        level, near: !level && n0(max) >= edge, edge: `ab ${r.lim(8)} cm, nach unten ab ${r.lim(10)} cm`, at: worst, value: `Kopf ${n0(max)} cm ${where}${slope ? ` und ${vertical ? drift : rise}` : ''}`, goal: `In Ordnung bis ${r.upto(12)} cm. Gemessen wird vom Ansprechen bis zum Treffmoment. Ab ${r.lim(8)} cm steht der Kopf unter „Grenzwertig“, nach unten erst ab ${r.lim(10)} cm, weil fast jeder etwas in die Knie geht.${r.size < 0.9 ? ' Die Grenze ist an die Körpergröße angepasst.' : ''} Eine Messungenauigkeit von 2 cm ist darin schon enthalten`, joints: ['head'], overlay: 'head',
        title: `Der Kopf wandert ${where}`,
        what: `${both ? `Der Kopf geht ${both}, zusammen sind das ${n0(max)} cm. ` : ''}Etwas Bewegung ist normal, auch Tourspieler halten den Kopf nicht starr. Wandert er vor dem Treffmoment so weit wie hier, verschiebt sich der tiefste Punkt des Schwungs, und du triffst mal den Boden, mal nur die obere Ballhälfte.`,
        fix: vertical ? `Halte den Kopf bis zum Treffmoment auf derselben Höhe. Die Knie bleiben so gebeugt wie beim Ansprechen, und du drehst um die Wirbelsäule, statt ${up > 0 ? 'aufzustehen' : 'dich zu ducken'}.` : 'Dreh dich so, dass der Kopf bis zum Treffmoment ungefähr an seinem Platz bleibt. Ganz stillhalten musst du ihn nicht.',
        // Ob der Kopf steigt oder sinkt, zeigt der Schatten kaum: dafür die Wand
        drill: vertical ? ['Augenhöhe halten vor der Wand', ['Stell dich ohne Schläger mit der Stirn eine Handbreit vor eine Wand und kleb auf Augenhöhe einen Zettel hin.', 'Kreuz die Arme vor der Brust, dreh auf wie beim Ausholen und dann durch bis zum Treffmoment. Die Augen bleiben auf Höhe des Zettels, die Knie so gebeugt wie am Anfang.', '15 langsame Wiederholungen. Danach 10 halbe Bälle mit demselben Gefühl.']] : ['Schatten-Übung', ['Stell dich mit der Sonne im Rücken hin, sodass du den Schatten deines Kopfes siehst. Ohne Sonne: Stell dich mit der Stirn eine Handbreit vor eine Wand, kleb auf Augenhöhe einen Zettel hin, kreuz die Arme vor der Brust und dreh ohne Schläger. Abstand und Augenhöhe bleiben gleich.', 'Lege einen Ball in die Mitte dieses Schattens.', 'Mach 15 langsame Probeschwünge, ohne den Ball zu treffen. Bis zum Treffmoment soll er in deinem Kopfschatten liegen bleiben.']],
        video: V.kopf, ok: n0(max) >= edge ? `Der Kopf bewegt sich etwas (${n0(max)} cm bis zum Treffmoment). Das ist noch im Rahmen.` : n0(max) >= 5 ? `Der Kopf bewegt sich nur wenig (${n0(max)} cm bis zum Treffmoment). Das ist in Ordnung.` : `Der Kopf bleibt ruhig (höchstens ${n0(max)} cm Bewegung bis zum Treffmoment).`,
        ghost: (w) => shift(w, HEAD, r.side ? [0, -up / 100, -along / 100] : [-m.s * along / 100, -up / 100, 0]),
      };
    },
  },
  {
    id: 'posture', views: ['side'], name: 'Körperwinkel im Treffmoment',
    run(m, r) {
      const i = m.ph.impact, loss = r.setupLean - r.lean(i), push = r.hipShift(i), give = push > 0 ? r.hipGive : 0;
      const level = Math.max(grade(n0(loss), 7, 10), grade(n0(n0(push) / r.size) - give, 6, 9)), hipOnly = n0(loss) < 7;
      return {
        level, near: !level && (n0(loss) >= 5 || n0(push) >= r.lim(5)), edge: `ab 5° oder ab ${r.lim(5)} cm`, at: i, value: `${n0(Math.max(0, loss))}° aufgerichtet, Hüfte ${n0(Math.abs(push))} cm ${push >= 0 ? 'zum Ball' : 'vom Ball weg'}${n0(push) < 0 && !level ? ' (das ist kein Fehler)' : ''}`,
        goal: `In Ordnung: höchstens 6° aufgerichtet und die Hüfte höchstens ${r.upto(5 + give)} cm näher am Ball. ${give ? slant(give, r.upto(5)) : 'Genauer misst die Kamera nicht'}`, joints: ['spine', 'pelvis'], overlay: 'spine',
        title: hipOnly ? 'Deine Hüfte schiebt im Treffmoment zum Ball' : 'Du richtest dich im Treffmoment auf',
        what: hipOnly ? 'Die Hüfte rückt im Abschwung näher an den Ball. Den Armen fehlt dann der Platz, und die Hände müssen im letzten Moment ausweichen. Typisch sind Bälle von der Ferse und dünne Treffer.'
          : 'Der Oberkörper verliert vor dem Treffen einen Teil seiner Vorbeugung. Der Abstand zum Ball ändert sich dadurch im letzten Moment, und die Hände müssen das ausgleichen. Typisch sind dünne Treffer und Bälle von der Ferse.',
        fix: `Lass den Po im Abschwung hinten. Stell dir vor, dass zuerst die ${word(m, false)}e und dann die ${word(m, true)}e Pobacke eine Wand hinter dir berührt.`,
        drill: ['Po an der Wand', ['Stell dich in Ansprechhaltung so vor eine Wand, dass der Po sie leicht berührt.', `Dreh auf: Die ${word(m, false)}e Pobacke drückt an die Wand. Dreh durch: Die ${word(m, true)}e übernimmt.`, 'Der Po berührt die Wand die ganze Zeit. 3 × 10 Wiederholungen, an der Wand immer ohne Schläger.', 'Danach geh ein paar Schritte von der Wand weg und schlag 10 langsame Bälle mit demselben Gefühl.', 'Auf der Range ohne Wand: Stell dein Bag so hinter dich, dass der Po es beim Ansprechen gerade berührt, und bleib auf Kontakt.']],
        video: V.aufstehen, video2: V.winkel, ok: loss >= 5 || push >= 5 ? 'Du richtest dich im Treffmoment ein wenig auf. Das ist so wenig, dass es noch nicht als Fehler zählt.' : 'Du hältst deine Vorbeugung bis zum Treffmoment.',
        ghost: (w) => plantLegs(rotate(shift(w, [...UPPER, 23, 24], [0, 0, -Math.max(0, push) / 100]), UPPER, add(pelvis(w), [0, 0, -Math.max(0, push) / 100]), [1, 0, 0], Math.max(0, loss)), w),
      };
    },
  },
  {
    id: 'weight', views: ['front', 'rear'], name: 'Gewicht im Treffmoment',
    run(m, r) {
      const v = r.hipShift(m.ph.impact), level = grade(3 - n0(v / r.size), 1, 4), slide = !level && n0(v / r.size) > 13;
      return {
        level, near: slide, at: m.ph.impact, value: `Hüfte ${n0(Math.abs(v))} cm ${v >= 0 ? 'zum Ziel' : 'vom Ziel weg'}`, goal: `Richtwert mindestens ${r.lim(3)} cm zum Ziel, gute Spieler etwa ${r.lim(4)} bis ${r.lim(12)} cm`, joints: ['pelvis'], overlay: 'hipLine',
        title: 'Das Gewicht bleibt hinten hängen',
        what: 'Im Treffmoment ist das Becken kaum vor seiner Startposition. Der Schläger erreicht seinen tiefsten Punkt dann zu früh: Du triffst Boden vor dem Ball oder löffelst ihn hoch.',
        fix: `Beginne den Abschwung unten: Drück in den ${word(m, true)}en Fuß, bevor die Arme fallen.`,
        drill: ['Schritt-Übung', ['Stell die Füße zusammen und schwing zurück.', `Mach noch während des Rückschwungs mit dem ${word(m, true)}en Fuß einen Schritt zum Ziel.`, 'Schwing erst dann durch. 15 Bälle mit halbem Tempo.']],
        video: V.gewicht, ok: slide ? 'Das Gewicht kommt nach vorne, die Hüfte schiebt dabei aber weit zum Ziel. Gute Spieler drehen sie dann schon.' : 'Das Gewicht kommt rechtzeitig nach vorne.',
        ghost: (w) => plantLegs(shift(w, [...UPPER, 23, 24], [m.s * (6 - v) / 100, 0, 0]), w),
      };
    },
  },
  {
    id: 'chicken', views: ['front'], name: 'Arme nach dem Treffen',
    run(m, r) {
      const i = m.ph.through;
      if (r.vis(i, [J[m.lead + 'El'], J[m.lead + 'Wr']]) < 0.5) return { na: `Der ${word(m, true)}e Arm war nach dem Treffen nicht sicher genug zu erkennen.` };
      const v = r.elbow(i), level = grade(n0(180 - v) - 40, 1, 20), L = word(m, true);
      return {
        level, at: i, value: `Ellbogen um ${n0(180 - v)}° gebeugt`, goal: 'Richtwert bis 40°', joints: ['leadArm'], overlay: 'leadArm',
        title: `Der ${L}e Ellbogen zieht nach dem Treffen weg`,
        what: 'Der Arm knickt gleich nach dem Ball ein („Chicken Wing"). Die Schlagfläche bleibt dadurch oft offen, und Länge geht verloren.',
        fix: 'Lass beide Arme nach dem Ball lang werden und dreh die Brust weiter zum Ziel.',
        drill: ['Handtuch unter den Achseln', ['Klemm ein Handtuch quer unter beide Achseln.', 'Schwing von Hüfthöhe zu Hüfthöhe, ohne dass es herausfällt.', '3 × 10 Bälle mit einem kurzen Eisen.']],
        video: V.durch, ok: 'Die Arme bleiben nach dem Treffen lang.',
        ghost: (w) => straightLead(w, m), ghostElbow: 172,
      };
    },
  },
  {
    id: 'tempo', views: ['side', 'front', 'rear'], name: 'Tempo',
    run(m, r) {
      const v = r.tempo, late = r.side && !m.byHand ? 0.1 : 0, blur = (2.5 * v * m.gap + 0.08 + late / 2) / Math.max(r.tempoDown, 0.01), // der Beginn ist nur auf etwa 0,1 s genau zu sehen
         err = Math.max(m.ph.turned ? 0.2 : 0.2 * v, // ohne sichtbare Umkehr des Schlägers ist auch der höchste Punkt nur geschätzt
           Math.hypot((1.2 * v * m.gap + 0.05) / Math.max(r.tempoDown, 0.01), late / Math.max(r.tempoDown, 0.01), (r.tempoHigh - r.tempoLow) / 4)); // üblicher Fehler, blur ist der größte
      if (r.downTime < 3 * m.gap) return { na: m.byHand ? 'Der von Hand gesetzte Treffmoment liegt so nah am höchsten Punkt, dass sich kein Tempo berechnen lässt.' : 'Zu wenige Bilder im Abschwung. Filme in Zeitlupe (120 oder 240 Bilder pro Sekunde).' };
      if (m.ph.rolling && !m.byHand) return { na: 'Du holst hier aus der Bewegung aus, ohne vorher ruhig am Ball zu stehen. Dann gibt es keinen klaren Beginn.' };
      // Nur bemängeln, wenn der Wert auch mit Messungenauigkeit außerhalb liegt.
      const fast = r.tempoHigh + blur < 2, slow = r.tempoLow - blur > 4.5;
      return {
        level: fast || slow ? 1 : 0, near: v < 2 || v > 4.5, edge: 'unter 2 oder über 4,5', tol: 'Ein Fehler erst, wenn auch die Messungenauigkeit das nicht erklärt', at: m.ph.transition, value: `Rückschwung zu Abschwung ${n1(v)} : 1`, goal: `Üblich sind 2 bis 4,5 : 1, bei Profis etwa 3 : 1. Der Wert ist auf etwa ±${n1(err)} genau, weil sich Beginn und höchster Punkt nicht auf das Bild genau festlegen lassen.${late ? ' Von der Seite kommt der Schläger am Anfang auf die Kamera zu. Der Beginn wird dadurch eher etwas zu spät erkannt und das Tempo etwas zu niedrig, in Zeitlupe manchmal um fast 1. Genauer geht es von vorne, oder du setzt den Beginn über „Korrigieren“.' : ''}${m.slow > 1 ? ` Die Zeiten sind aus etwa ${m.slow}-facher Zeitlupe umgerechnet.` : ''}`, joints: ['leadArm', 'trailArm'],
        title: fast ? 'Der Rückschwung ist kurz für diesen Abschwung' : 'Der Rückschwung ist sehr langsam',
        what: fast ? 'Der Rückschwung ist im Verhältnis zum Abschwung kurz. Entweder ziehst du früh wieder nach unten, oder der Abschwung selbst kommt langsam in Gang.' : 'Der Rückschwung dauert im Verhältnis zum Abschwung lange. Dabei geht leicht die Spannung verloren.',
        fix: fast ? 'Gib dem Rückschwung Zeit und lass den Schläger oben ankommen.' : 'Schwing flüssig zurück, ohne am höchsten Punkt stehen zu bleiben.',
        drill: ['Zählen im Dreiertakt', ['Zähle „eins, zwei, drei" im Rückschwung.', 'Triff den Ball auf „vier".', '10 Schwünge ohne Ball, 10 mit Ball. Das Zählen bleibt gleichmäßig.']],
        video: V.tempo, video2: V.tempo2, ok: `Du holst etwa ${n1(v)}-mal so lange aus, wie du abschwingst. Das ist ${v > 5 || v < 1.7 ? 'außerhalb des Üblichen, aber zu ungenau gemessen, um es als Fehler zu werten' : v < 2 || v > 4.5 ? 'am Rand des Üblichen, bei Profis ist es etwa 3-mal so lang' : v > 2.6 && v < 3.5 ? 'so wie bei Profis' : 'üblich, bei Profis ist es etwa 3-mal so lang'}. Hier: ${secs2(r.tempoBack)} s vom Beginn, bis der Schläger wieder nach unten geht, ${secs2(r.tempoDown)} s von dort bis zum Treffmoment. Tourspieler brauchen ${!m.club || m.club === 'driver' ? 'mit dem Driver ' : ''}etwa 0,8 bis 0,9 s und 0,25 s.${m.slow === 1 && r.tempoDown > 0.4 ? ' Dein Abschwung ist also eher gemächlich. Ein Fehler ist das nicht, mit mehr Zug fliegt der Ball aber weiter.' : ''}`,
      };
    },
  },
  {
    id: 'finish', views: ['side', 'front', 'rear'], name: 'Endposition',
    run(m, r) {
      if (!m.ph.finishSeen) return { na: 'Das Video endet vor der Endposition.' };
      const v = r.finishTurn, ends = [15, 16].map((j) => [m.img[m.ph.finish][j][1], Math.min(m.img[m.ph.finish][j][2], m.img[m.ph.finish][j - 2][2])]).sort((a, b) => b[1] - a[1]), handY = ends[1][1] < 0.5 && ends[0][1] - ends[1][1] > 0.25 ? ends[0][0] : m.hand2[m.ph.finish][1], // eine verdeckte Hand ist nur geraten
        // Kommen die Hände nach dem Treffen nie klar über die Schulter, ist der Schwung abgebrochen, auch wenn die Hüfte weit dreht
        lift = Math.max(...Array.from({ length: m.n - m.ph.impact }, (_, k) => (m.sh2[m.ph.impact + k][1] - m.hand2[m.ph.impact + k][1]) / m.torsoPx)), under = handY > m.sh2[m.ph.finish][1] + 0.1 * m.torsoPx, low = under || (r.side && lift < 0.095), short = kurz(m), full = 60, level = short || r.finishThrough ? 0 : grade((r.side ? 50 : 35) - n0(v), 1, 20);
      if (level && r.turnLost) return { na: 'Die Drehung war im Bild nicht sicher zu erkennen. Hilfreich sind Licht von vorne und Kleidung, die sich vom Hintergrund abhebt.' };
      return {
        level, near: !level && !short && (low || (!r.finishThrough && n0(v) < full)), edge: `unter ${full}° oder wenn die Hände nicht klar höher als die Schultern kommen`, at: Math.max(m.ph.finish, r.finishAt), value: (v > 90 ? 'Hüfte über 90° zum Ziel gedreht' : r.finishThrough && n0(v) < 75 ? `Schultern über 90° zum Ziel gedreht, die Hüfte ist ${r.side ? 'im Profil' : 'am Ende, mit dem Rücken zur Kamera,'} nicht genau zu messen` : `Hüfte ${n0(v)}° zum Ziel gedreht`) + (under ? '. Hände unter der Schulter' : low ? '. Hände nur auf Schulterhöhe' : ''), goal: short ? `Beim vollen Schwung gilt ab ${full}° als erreicht. ${m.club === 'bunker' ? 'Im Bunker' : 'Mit dem Wedge'} ist weniger oft gewollt und kein Fehler` : `Gute Spieler drehen die Hüfte fast ganz zum Ziel. Eine Kamera misst davon oft nur 60 bis 75°, deshalb gilt ab ${full}° als erreicht. Als Fehler zählt es erst unter ${r.side ? 50 : 35}°, denn eine Kamera misst die Drehung nur auf etwa 15° genau. Die Hände sollen dabei klar höher als die Schultern ankommen`, joints: ['pelvis'], overlay: 'hips',
        ghost: (w) => plantLegs(rotate(w, [...UPPER, 23, 24], pelvis(w), [0, 1, 0], m.s * Math.max(0, 85 - v)), w),
        title: 'Du drehst nicht bis ins Finish durch',
        what: 'Die Hüfte bleibt nach dem Treffen stehen, und die Arme schwingen allein weiter. Das kostet Tempo und belastet Rücken und Ellbogen.',
        fix: 'Dreh weiter, bis die Gürtelschnalle zum Ziel zeigt und der hintere Fuß nur noch auf der Spitze steht.',
        drill: ['Finish halten', ['Schwing mit 70 Prozent Tempo.', 'Bleib im Finish stehen, bis der Ball gelandet ist.', 'Wackelst du, schwing ruhiger und bring das Gewicht ganz auf den vorderen Fuß. 15 Bälle.']],
        video: V.finish, video2: V.balance, ok: `${r.finishThrough && n0(v) < 75 ? 'Dein Körper' : 'Deine Hüfte'} dreht ${!r.finishThrough && n0(v) < full ? 'nicht ganz' : 'weit'} zum Ziel durch.${low ? ` Die Hände ${under ? 'bleiben dabei unter der Schulter' : 'kommen dabei nur bis auf Schulterhöhe'}, du schwingst also nicht ganz aus. Nach einem kürzeren Schlag ist das normal.` : ''} Sieh selbst nach, ob der hintere Fuß am Ende nur noch auf der Spitze steht. Das misst die App nicht sicher.`,
      };
    },
  },
];

const OTHER = { side: 'von der Seite (Kamera auf der Ziellinie)', front: 'von vorne', rear: 'von hinten' };

const slant = (n, base) => `Bei gerader Kamera wären es ${base} cm. Dazu kommen hier etwa ${n} cm Reserve: Die Kamera stand schräg zu deinem Stand, dadurch kann der Wert so viel zu groß sein. Die Reserve wird für jeden Schwung einzeln bestimmt, weil du nicht jedes Mal genau gleich stehst`;

export const analyse = (m) => {
  const A = judge(RULES, SOURCES, OTHER, m, measure(m));
  // Das sieht man von vorne am besten, die App misst es aber nicht: sagen, worauf zu achten ist
  if (m.view === 'front') A.open.push({ name: 'Ballposition', why: `misst die App nicht. Sieh selbst nach: Mit dem Driver liegt der Ball auf Höhe der Innenseite der ${word(m, true)}en Ferse, mit dem Eisen etwa in der Mitte. Vor dem ${word(m, true)}en Fuß liegt er nie.` });
  return A;
};

// Alle Regeln anwenden, die aus dieser Perspektive messbar sind
// Diese Werte vergleichen Orte im Bild über die Zeit. Wandert die Kamera weit, ändert sich meist auch der Abstand
// zur Person, und das lässt sich nicht mehr herausrechnen. Dann lieber kein Urteil.
const PLACE = ['head', 'posture', 'path', 'sway', 'weight', 'pHead', 'pPosture', 'pBody'];
export function judge(rules, from, other, m, r) {
  const fix = [], good = [], open = [], far = Math.max(...m.drift.slice(m.ph.start, m.ph.impact + 1).map((d) => Math.hypot(...d))) > 0.17 * m.pxPerM;
  for (const rule of rules) {
    if (!rule.views.includes(m.view)) {
      open.push({ name: rule.name, why: `messbar ${rule.views.map((v) => other[v]).join(' oder ')}` });
      continue;
    }
    const res = far && PLACE.includes(rule.id) ? { na: 'Die Kamera hat sich zu stark bewegt. Stell das Handy beim nächsten Mal fest hin.' } : rule.run(m, r);
    if (res.na) open.push({ name: rule.name, why: res.na });
    else if (res.level > 0) fix.push({ id: rule.id, name: rule.name, source: from[rule.id], ...res, t: m.time(res.at) });
    else good.push({ id: rule.id, name: rule.name, text: res.ok, value: res.value, goal: res.goal, near: Boolean(res.near), edge: res.edge, tol: res.tol, t: m.time(res.at), fix: res.fix, drill: res.drill, video: res.video });
  }
  // Aufrichten und Kopfbewegung gehören fast immer zusammen: als eine Ursache erklären, nicht als zwei Widersprüche
  const rise = fix.find((f) => f.id === 'posture'), head = fix.find((f) => f.id === 'head');
  const shove = +(rise?.value.match(/Hüfte (\d+) cm zum Ball/)?.[1] ?? 0) > 5, up = head && /oben/.test(head.value);
  if (rise && head && (up || (shove && !/unten/.test(head.value)))) head.with = `Das hängt mit „${rise.title}“ zusammen: ${up ? 'Richtet sich der Rücken auf, geht der Kopf mit nach oben.' : 'Schiebt die Hüfte nach vorne, weicht der Kopf aus.'} Übe zuerst das Aufrichten, oft wird der Kopf dann von selbst ruhiger.`;
  // Kommen die Hände weiter vorne herunter, fehlt dort der Platz: Das ist oft der Grund fürs Aufrichten, und hier ist es gemessen
  const reach = [...fix, ...good.filter((g) => g.near)].find((q) => q.id === 'path');
  if (rise && reach) rise.with ??= `Dazu passt ein zweiter Messwert: ${reach.value}. Kommen die Hände weiter vorne herunter, wird es dort eng, und der Körper weicht nach oben aus. Das ist oft der Grund, sicher ist es nicht.`;
  // Kopf tiefer und Rücken aufgerichtet klingt nach einem Widerspruch, sind aber zwei Zeitpunkte
  if (rise && head && !head.with && /unten/.test(head.value) && !/^Deine Hüfte/.test(rise.title)) head.with = `Das widerspricht „${rise.title}“ nicht: Der Kopf sinkt, weil du tiefer in die Knie gehst. Bis zum Treffen richtet sich dann der Rücken auf. Übe zuerst das Aufrichten.`;
  // Von vorne: Rutscht die Hüfte weit zum Ziel, nimmt sie den Kopf oft mit
  const slide = good.find((g) => g.id === 'weight' && g.near);
  if (slide && head && /zum Ziel/.test(head.value)) head.with = `Auch deine Hüfte schiebt weit zum Ziel (${slide.value.replace('Hüfte ', '')}). Wahrscheinlich nimmt sie den Kopf mit. Dreh im Abschwung die Hüfte auf, statt sie zu schieben: Die vordere Hüfttasche geht nach hinten, der Kopf bleibt hinter dem Ball.`;
  const sources = rules.map((rule) => ({ name: rule.name, ...from[rule.id] }));
  fix.sort((a, b) => a.t - b.t || b.level - a.level);
  return { fix, good, open, sources, r };
}
