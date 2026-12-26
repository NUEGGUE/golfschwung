// Die Prüfung des Putts. Aufbau wie in checks.js, die Herkunft der Richtwerte steht in sources.js.
import { J, mid, dist } from './motion.js';
import { yt, UPPER, HEAD, rotate, shift, plantLegs, pelvis, n0, n1, word, grade, measure, judge } from './checks.js';
import { PUTT_SOURCES } from './sources.js';

const by = 'GOLFSTUN.DE';
const V = {
  pendel: yt('i6YNmeYx0js', 'Richtig pendeln beim Putten (Übung für bessere Putts)', by),
  griff: yt('I7GgS90z3pg', 'Der Putt-Griff und Set-up: 3 Wege, den Putter zu greifen', 'PGA Patrick Limbecker'),
  griff2: yt('GlSwrBEFSWY', 'Putten: Griff und Griffvarianten', 'GolfPark Gudensberg'),
  zuhause: yt('Aw8qsRdLXuk', 'Die richtige Puttbewegung zu Hause trainieren', by),
  laenge: yt('PI9o7pwJpbc', 'Putts richtig dosieren (Übung)', by),
  laenge2: yt('On6cf4rHXPg', 'Putt-Übung zur Längenkontrolle', by),
  basis: yt('VMBqHXYalis', 'Gerade putten: die Technik-Grundlagen', by),
  rhythmus: yt('2QFk4Jncu4s', 'Rhythmus beim Putten: Golf zu Hause trainieren', by),
};
const deg = (r) => (r * 180) / Math.PI, near = (a) => a - 360 * Math.round(a / 360);

// Zusätzliche Messgrößen für den Putt
function measurePutt(m, swing) {
  const r = measure(m), { ph } = m, right = m.view === 'side' ? m.ballDir : m.view === 'front' ? 1 : -1;
  r.swing = swing; r.tempo = m.stroke.tempo; r.downTime = m.stroke.down; r.backTime = r.tempo * r.downTime;
  r.after = Math.min(ph.finish, ph.impact + Math.round(0.12 / m.dt)); // kurz nach dem Ball
  const im = (i, k) => m.img[i][k];
  // Schaft und Unterarme im Bild, als Winkel zur Senkrechten (plus: zum Ziel bzw. zum Ball)
  r.shaft = (i) => { const c = swing.club[i], x = (m.view === 'side' ? c[2] : c[0]) * right; return deg(Math.atan2(x * r.dir, -c[1])); };
  r.forearm = (i, sides) => {
    const e = sides.map((s) => im(i, J[s + 'El'])), w = sides.map((s) => im(i, J[s + 'Wr'])), avg = (v, d) => v.reduce((q, p) => q + p[d], 0) / v.length;
    return deg(Math.atan2((avg(w, 0) - avg(e, 0)) * r.dir, avg(w, 1) - avg(e, 1)));
  };
  r.clubSeen = (a, b) => { let s = 0; for (let i = a; i <= b; i++) s += swing.clubConf[i]; return s / (b - a + 1); };
  r.address = [Math.max(0, ph.start - Math.round(0.3 / m.dt)), ph.start];
  // Von der Seite: Der Putterkopf steht dort, wo die Verlängerung des Schafts den Boden trifft
  if (r.side && r.clubSeen(...r.address) > 0.5) {
    const hand = [0, 1].map((d) => m.atAddress((i) => (im(i, 15)[d] + im(i, 16)[d] + im(i, 19)[d] + im(i, 20)[d]) / 4));
    const ground = m.atAddress((i) => (im(i, 31)[1] + im(i, 32)[1]) / 2), lean = m.atAddress(r.shaft);
    r.eye = [0, 1].map((d) => m.atAddress((i) => (im(i, 2)[d] + im(i, 5)[d]) / 2));
    const line = m.line && [0, 1, 2].map((d) => m.atAddress((i) => m.line[i][d]));
    r.ball = line ? [line[0] + (ground - line[1]) * line[2], ground] : [hand[0] + r.dir * Math.tan((lean * Math.PI) / 180) * (ground - hand[1]), ground];
    r.eyesInside = r.cm((r.ball[0] - r.eye[0]) * r.dir); // plus: Augen näher am Körper als der Ball
  }
  return r;
}

const RULES = [
  {
    id: 'pEyes', views: ['side'], name: 'Augen über dem Ball',
    run(m, r) {
      if (r.eyesInside === undefined) return { na: 'Der Putter war beim Ansprechen nicht sicher zu erkennen.' };
      const v = r.eyesInside, inside = v > 0, level = inside ? grade(n0(v) - 10, 1, 6) : grade(-n0(v) - 5, 1, 5);
      return {
        level, near: !level && (n0(v) > 8 || n0(v) < -1), edge: 'ab 9 cm innerhalb oder 2 cm jenseits', at: m.ph.start, value: n0(Math.abs(v)) === 0 ? 'Augen etwa über der Balllinie (0 cm)' : `Augen etwa ${n0(Math.abs(v))} cm ${inside ? 'innerhalb' : 'jenseits'} der Balllinie`, goal: 'Richtwert: über dem Ball bis 8 cm innerhalb. Bis 10 cm innerhalb oder 5 cm jenseits ist es grenzwertig, darüber ein Fehler. Genauer misst die Kamera nicht', joints: ['head'], overlay: 'eyes',
        title: inside ? 'Deine Augen sind weit innerhalb der Balllinie' : 'Deine Augen sind schon jenseits des Balls',
        what: 'Von dort aus siehst du die Linie zum Loch schräg. Das Zielen wird dadurch schwerer, und du richtest den Putter leicht daneben aus.',
        fix: inside ? 'Stell dich etwas näher an den Ball oder beuge dich ein wenig mehr aus der Hüfte vor.' : 'Stell dich etwas weiter vom Ball weg oder richte den Oberkörper leicht auf.',
        drill: ['Ball vom Auge fallen lassen', ['Nimm deine Puttstellung ein.', 'Halte einen zweiten Ball an die Nasenwurzel und lass ihn fallen.', 'Er soll auf dem Ball landen oder knapp auf der Seite deiner Füße. Sonst den Abstand ändern und wiederholen.']],
        video: V.basis, ok: n0(v) > 8 ? 'Deine Augen stehen etwas weiter innen als der Ball. Das kann noch an der Messung liegen.' : n0(v) < -1 ? 'Deine Augen stehen etwas jenseits vom Ball. Das kann noch an der Messung liegen.' : 'Deine Augen stehen gut über dem Ball.',
      };
    },
  },
  {
    id: 'pHang', views: ['side'], name: 'Arme beim Ansprechen',
    run(m, r) {
      const v = m.atAddress((i) => r.cm((m.hand2[i][0] - m.sh2[i][0]) * r.dir)), far = v > 0, level = far ? grade(n0(v) - 14, 1, 8) : grade(-n0(v) - 14, 1, 8);
      return {
        level, near: !level && n0(Math.abs(v)) > 12, edge: 'ab 13 cm', at: m.ph.start, value: level || n0(Math.abs(v)) > 12 ? `Hände ${n0(Math.abs(v))} cm ${far ? 'vor' : 'hinter'} den Schultern` : `Hände etwa unter den Schultern (${n0(Math.abs(v))} cm ${far ? 'davor' : 'dahinter'})`, goal: 'Richtwert: etwa unter den Schultern, höchstens 14 cm davor oder dahinter', joints: ['leadArm', 'trailArm'], overlay: 'hang',
        title: far ? 'Du streckst die Arme nach vorne' : 'Deine Hände sind sehr nah am Körper',
        what: far ? 'Die Arme hängen nicht, sie werden gehalten. Das spannt die Schultern an und macht aus dem Pendeln ein Schieben.' : 'Zwischen Händen und Beinen ist kaum Platz. Die Arme können nicht frei pendeln.',
        fix: far ? 'Lass die Arme locker fallen und stell dich dann so an den Ball, dass der Putter dort hinpasst.' : 'Lass die Arme frei fallen und stell dich dann etwas weiter vom Ball weg. Der Oberkörper darf sich dabei ein wenig aufrichten.',
        drill: ['Arme fallen lassen', ['Stell dich ohne Schläger in Puttstellung.', 'Lass beide Arme locker hängen und klatsche dort die Hände zusammen.', 'Genau an dieser Stelle greifst du den Putter.']],
        video: V.griff, video2: V.basis, ok: n0(Math.abs(v)) > 12 ? `Die Hände sind etwas ${far ? 'vor' : 'hinter'} den Schultern. Das ist noch im Rahmen.` : 'Die Arme hängen locker unter den Schultern.',
      };
    },
  },
  {
    id: 'pPlane', views: ['side'], name: 'Unterarme und Schaft',
    run(m, r) {
      if (r.clubSeen(...r.address) < 0.5) return { na: 'Der Putter war beim Ansprechen nicht sicher zu erkennen.' };
      const v = Math.abs(near(m.atAddress(r.shaft) - m.atAddress((i) => r.forearm(i, ['l', 'r'])))), level = grade(n0(v) - 20, 1, 15);
      return {
        level, near: !level && n0(v) > 18, at: m.ph.start, value: `${n0(v)}° Knick zwischen Unterarmen und Schaft`, goal: 'Richtwert bis 18°, 19 und 20° sind grenzwertig, ab 21° ist es ein Fehler. Eine ganz gerade Linie ist nicht nötig', joints: ['leadArm', 'trailArm'], overlay: 'wrist',
        title: 'Unterarme und Schaft bilden keine Linie',
        what: 'Der Schaft knickt an den Händen ab. Die Handgelenke müssen ihn dann im Schlag führen, statt dass Arme und Putter zusammen pendeln.',
        fix: 'Leg den Griff mehr in die Handflächen als in die Finger. Der Schaft verlängert dann die Unterarme.',
        drill: ['Griff in die Handfläche', ['Halte den Putter waagerecht vor dir und leg den Griff in die Linien der Handflächen.', 'Senke ihn zum Ball, ohne den Griff zu ändern.', 'Prüfe es im Spiegel von der Seite: Unterarme und Schaft liegen in einer Linie.']],
        video: V.griff, video2: V.griff2, ok: n0(v) > 18 ? 'Zwischen Unterarmen und Schaft ist ein leichter Knick. Das ist noch im Rahmen.' : 'Unterarme und Schaft liegen fast in einer Linie.',
      };
    },
  },
  {
    id: 'pStance', views: ['front', 'rear'], name: 'Standbreite',
    run(m, r) {
      const v = m.atAddress((i) => dist(m.world[i][27], m.world[i][28]) / dist(m.world[i][11], m.world[i][12])), narrow = v < 0.7, level = narrow ? grade(0.7 - v, 0.05, 9) : grade(v - 1.9, 0.05, 9);
      return {
        level, at: m.ph.start, value: `${n1(v)} × Schulterbreite`, goal: 'Richtwert 0,7 bis 1,9 ×', joints: ['lShin', 'rShin'],
        title: narrow ? 'Dein Stand ist zu schmal' : 'Dein Stand ist sehr breit',
        what: narrow ? 'Bei sehr schmalem Stand schwankt der Körper leichter mit, vor allem bei langen Putts.' : 'Bei sehr breitem Stand wird die Haltung steif, und die Schultern kippen schwerer.',
        fix: narrow ? 'Stell die Füße etwa hüft- bis schulterbreit.' : 'Hol die Füße etwas zusammen, bis du locker stehst.',
        drill: ['Stand prüfen', ['Leg den Putter quer vor die Füße und merke dir an seinem Schaft deine Schulterbreite.', 'Stell die Füße etwa so breit.', 'Mach 10 Putts und achte darauf, dass nichts unter der Hüfte mitgeht.']],
        video: V.basis, ok: 'Standbreite passt.',
      };
    },
  },
  {
    id: 'pHead', views: ['side', 'front', 'rear'], name: 'Kopf',
    run(m, r) {
      let worst = m.ph.start, max = 0;
      for (let i = m.ph.start; i <= m.ph.impact; i++) { const d = Math.hypot(r.headShift(i), r.headRise(i)); if (d > max) { max = d; worst = i; } }
      const up = r.headRise(worst), along = r.headShift(worst), level = grade(n0(max) - 4, 1, 4), vertical = Math.abs(up) > Math.abs(along);
      const where = vertical ? (up > 0 ? 'nach oben' : 'nach unten') : r.side ? (along > 0 ? 'zum Ball' : 'vom Ball weg') : along > 0 ? 'zum Ziel' : 'vom Ziel weg';
      return {
        level, near: !level && n0(max) > 3, edge: 'ab 4 cm', at: worst, value: `Kopf ${n0(max)} cm ${where}`, goal: 'Richtwert bis 3 cm, 4 cm sind grenzwertig, ab 5 cm ist es ein Fehler. Gemessen bis zum Treffmoment. Eine Messungenauigkeit von 1 cm ist darin schon enthalten', joints: ['head'], overlay: 'head',
        title: `Der Kopf wandert ${where}`,
        what: 'Mit dem Kopf wandern auch die Schultern, um die der Putter pendelt. Der Ball wird dann nicht mehr sicher in der Mitte des Schlägers getroffen, und Richtung und Länge schwanken.',
        fix: 'Schau auf die Stelle, an der der Ball liegt, und lass den Blick dort, bis der Ball weg ist. Erst dann schaust du hinterher.',
        drill: ['Hören statt schauen', ['Leg eine Münze unter den Ball.', 'Putte aus 1 bis 2 Metern und schau weiter auf die Münze.', 'Ob der Ball fällt, hörst du nur. 3 × 10 Putts.']],
        video: V.zuhause, ok: n0(max) > 3 ? `Der Kopf bewegt sich etwas (${n0(max)} cm bis zum Treffmoment). Das liegt noch in der Messgenauigkeit.` : `Der Kopf bleibt ruhig (höchstens ${n0(max)} cm bis zum Treffmoment).`,
        ghost: (w) => shift(w, HEAD, r.side ? [0, -up / 100, -along / 100] : [-m.s * along / 100, -up / 100, 0]),
      };
    },
  },
  {
    id: 'pBody', views: ['front', 'rear'], name: 'Unterkörper',
    run(m, r) {
      let worst = m.ph.start, max = 0;
      for (let i = m.ph.start; i <= r.after; i++) { const d = Math.abs(r.hipShift(i)); if (d > max) { max = d; worst = i; } }
      const v = r.hipShift(worst), level = grade(n0(max) - 3, 1, 4);
      return {
        level, at: worst, value: `Hüfte ${n0(max)} cm ${v > 0 ? 'zum Ziel' : 'vom Ziel weg'}`, goal: 'Richtwert bis 3 cm', joints: ['pelvis'], overlay: 'hipLine',
        title: 'Die Hüfte schiebt beim Putten mit',
        what: 'Beim Putten braucht es keine Gewichtsverlagerung. Schiebt die Hüfte mit, verschiebt sich der tiefste Punkt des Pendels, und du triffst den Ball mal zu hoch, mal zu tief.',
        fix: `Verteile das Gewicht gleichmäßig, gern etwas mehr auf dem ${word(m, true)}en Fuß, und lass es dort. Es bewegen sich nur Schultern, Arme und Putter.`,
        drill: ['Putten mit engen Knien', ['Klemm ein zusammengelegtes Handtuch oder einen Ball zwischen die Knie.', 'Putte 10 Bälle aus 2 Metern.', 'Der Druck auf das Handtuch bleibt die ganze Zeit gleich.']],
        video: V.pendel, ok: `Der Unterkörper bleibt ruhig (höchstens ${n0(max)} cm).`,
        ghost: (w) => plantLegs(shift(w, [...UPPER, 23, 24], [-m.s * v / 100, 0, 0]), w),
      };
    },
  },
  {
    id: 'pArms', views: ['front'], name: 'Pendel aus den Schultern',
    run(m, r) {
      if (m.stroke.guessed) return { na: 'Ausholen und Umkehrpunkt waren nicht klar zu erkennen.' };
      const e = J[m.lead + 'El'], h = J[m.lead + 'Wr'], a0 = m.atAddress((i) => r.elbow(i));
      let worst = m.ph.start, max = 0, seen = 1;
      for (let i = m.ph.start; i <= r.after; i++) { seen = Math.min(seen, r.vis(i, [e, h])); const d = Math.abs(r.elbow(i) - a0); if (d > max) { max = d; worst = i; } }
      if (seen < 0.5) return { na: 'Der vordere Arm ist zeitweise verdeckt.' };
      const level = grade(n0(max) - 12, 1, 13), L = word(m, true);
      return {
        level, at: worst, value: `Ellbogen ändert sich um ${n0(max)}°`, goal: 'Richtwert bis 12°', joints: ['leadArm'], overlay: 'leadArm',
        title: 'Die Arme arbeiten zu viel mit',
        what: `Der ${L}e Ellbogen beugt oder streckt sich im Schlag. Damit ändert sich die Länge des Pendels, und der Putter kommt mal zu hoch, mal zu tief an den Ball.`,
        fix: 'Schultern und Arme bilden ein Dreieck, das sich als Ganzes bewegt. Kippe die Schultern wie eine Wippe, die Ellbogen bleiben, wie sie sind.',
        drill: ['Schläger unter den Achseln', ['Klemm einen Schläger quer vor der Brust unter beide Achseln.', 'Nimm den Putter und pendle, ohne dass der Schläger rutscht.', '20 Schwünge ohne Ball, dann 10 kurze Putts mit demselben Gefühl.']],
        video: V.pendel, video2: V.zuhause, ok: 'Schultern und Arme pendeln als Einheit.',
      };
    },
  },
  {
    id: 'pTempo', views: ['front', 'rear'], name: 'Tempo',
    run(m, r) {
      if (m.stroke.guessed) return { na: 'Ausholen und Umkehrpunkt waren nicht klar zu erkennen.' };
      if (r.downTime < 5 * m.gap) return { na: 'Zu wenige Bilder im Durchschwung. Filme mit 60 Bildern pro Sekunde oder in Zeitlupe.' };
      const v = r.tempo, err = v * m.stroke.loose, fast = v + err < 1.7, slow = v - err > 2.8;
      if (!fast && !slow && (v < 1.65 || v >= 2.85)) return { na: `Gemessen sind etwa ${n1(v)} : 1, aber nur auf ±${n1(err)} genau. Üblich sind 1,7 bis 2,8 : 1, das lässt sich hier nicht entscheiden. Zeitlupe hilft.` };
      return {
        level: fast || slow ? 1 : 0, at: m.ph.transition, value: `Rückschwung zu Durchschwung ${n1(v)} : 1`, goal: `Richtwert 1,7 bis 2,8 : 1 (Messung ±${n1(err)})`, joints: ['leadArm', 'trailArm'], overlay: 'path',
        title: fast ? 'Du ziehst den Putter hastig zurück' : 'Der Rückschwung ist sehr langsam',
        what: fast ? 'Der Rückschwung ist im Verhältnis zum Durchschwung kurz. Das Pendel hat keine Zeit umzukehren, und die Länge deiner Putts schwankt.' : 'Der Rückschwung dauert im Verhältnis zum Durchschwung lange. Danach muss der Putter plötzlich beschleunigen, das macht Länge und Richtung unsicher.',
        fix: fast ? 'Lass den Putter in Ruhe zurückpendeln und am Umkehrpunkt kurz ausschwingen.' : 'Zieh den Putter in einem Zug zurück und lass ihn ohne Pause wieder nach vorne pendeln.',
        drill: ['Zählen beim Putten', ['Zähle im Rückschwung „eins, zwei" und triff den Ball auf „drei".', 'Putte 10 Bälle auf 3 Meter, dann 10 auf 6 Meter.', 'Das Zählen bleibt gleich schnell, nur der Ausschlag wird größer.']],
        video: V.rhythmus, ok: `Tempo ${n1(v)} : 1 (Rückschwung zu Durchschwung) ist im üblichen Bereich.`,
      };
    },
  },
  {
    id: 'pWrist', views: ['front'], name: 'Handgelenke',
    run(m, r) {
      if (m.stroke.guessed) return { na: 'Ausholen und Umkehrpunkt waren nicht klar zu erkennen.' };
      // Nur Bilder zählen, in denen der Putter wirklich zu erkennen war. In den anderen ist seine Lage ergänzt.
      const sure = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k).filter((i) => r.swing.clubConf[i] >= 0.5), first = sure(...r.address), then = sure(m.ph.impact, r.after);
      if (first.length < 0.5 * (r.address[1] - r.address[0] + 1) || then.length < 0.6 * (r.after - m.ph.impact + 1)) return { na: 'Der Putter war nicht durchgehend zu erkennen.' };
      const knick = (i) => near(r.shaft(i) - r.forearm(i, [m.lead])), a0 = first.reduce((s, i) => s + knick(i), 0) / first.length;
      let worst = m.ph.impact, max = 0;
      for (const i of then) { const d = near(knick(i) - a0); if (Math.abs(d) > Math.abs(max)) { max = d; worst = i; } }
      const level = grade(n0(Math.abs(max)) - 12, 1, 10), L = word(m, true);
      return {
        level, at: worst, value: `Handgelenk ändert sich um ${n0(Math.abs(max))}°`, goal: 'Richtwert bis 12°', joints: ['leadArm'], overlay: 'wrist',
        title: max > 0 ? 'Die Handgelenke klappen am Ball ein' : 'Die Hände schieben den Putter vor sich her',
        what: max > 0 ? `Der Putterkopf überholt die Hände, das ${L}e Handgelenk knickt ein. Die Schlagfläche dreht sich dabei schnell, und der Ball startet neben der Linie.` : 'Die Hände laufen dem Putterkopf weit voraus. Der Ball wird nach unten gedrückt und springt, statt sauber zu rollen.',
        fix: `Halte den Winkel zwischen ${L}em Unterarm und Schaft vom Ansprechen bis nach dem Ball gleich.`,
        drill: ['Ball nur schieben', ['Setz den Putter direkt an den Ball, ohne Rückschwung.', 'Schieb den Ball nur mit den Schultern Richtung Loch.', '10-mal aus einem Meter, danach normale Putts mit demselben Gefühl im Handgelenk.']],
        video: V.griff, video2: V.pendel, ok: 'Die Handgelenke bleiben am Ball ruhig.',
      };
    },
  },
  {
    id: 'pLength', views: ['front', 'rear'], name: 'Rück- und Durchschwung',
    run(m, r) {
      if (m.stroke.guessed) return { na: 'Ausholen und Umkehrpunkt waren nicht klar zu erkennen.' };
      if (!m.ph.finishSeen) return { na: 'Das Video endet vor dem Ende des Durchschwungs.' };
      const v = m.stroke.through, short = v < 1, level = short ? grade(0.7 - v, 0.01, 0.3) : grade(v - 2.2, 0.01, 9);
      return {
        level, near: !level && +v.toFixed(1) > 1.5, edge: 'ab 1,6-mal', at: m.ph.finish, value: `Durchschwung ${n1(v)} × so weit wie der Rückschwung`, goal: 'Richtwert 0,7- bis 2,2-mal so weit wie beim Ausholen. Gemeint ist der Weg des Putters, nicht die Zeit', joints: ['leadArm', 'trailArm'], overlay: 'path',
        title: short ? 'Du bremst den Putter am Ball ab' : 'Dein Rückschwung ist sehr kurz',
        what: short ? 'Der Rückschwung ist viel länger als der Durchschwung. Der Putter wird am Ball langsamer, dabei verkantet er leicht, und Putts bleiben kurz.' : 'Nach dem kurzen Rückschwung musst du den Ball anschieben. Wie weit er rollt, hängt dann von der Kraft ab und nicht vom Ausschlag.',
        fix: short ? 'Hol kürzer aus und lass den Putter nach dem Ball genauso weit weiterlaufen.' : 'Hol etwas weiter aus und lass den Putter nur durchpendeln.',
        drill: ['Zwei Tees als Grenze', ['Steck je ein Tee gleich weit hinter und vor den Ball, für kurze Putts etwa 20 cm.', 'Pendle von Tee zu Tee.', '10 Putts, dann den Abstand vergrößern und schauen, wie weit der Ball rollt.']],
        video: V.laenge, video2: V.laenge2, ok: +v.toFixed(1) > 1.5 ? 'Der Putter läuft deutlich weiter durch, als du ausholst. Das ist noch kein Fehler. Gleichmäßiger wird die Länge, wenn du etwas weiter ausholst und ihn nur auspendeln lässt.' : 'Rück- und Durchschwung stehen in einem guten Verhältnis.',
      };
    },
  },
  {
    id: 'pPosture', views: ['side'], name: 'Haltung bis zum Treffmoment',
    run(m, r) {
      let worst = m.ph.start, max = 0;
      for (let i = m.ph.start; i <= m.ph.impact; i++) { const d = r.setupLean - r.lean(i); if (Math.abs(d) > Math.abs(max)) { max = d; worst = i; } }
      const level = grade(n0(Math.abs(max)) - 5, 1, 4);
      return {
        level, near: !level && n0(Math.abs(max)) > 3, edge: 'ab 4°', at: worst, value: `Oberkörper ${n0(Math.abs(max))}° ${max > 0 ? 'aufgerichtet' : 'nach vorne gesunken'}`, goal: 'Richtwert bis 3°, 4 und 5° sind grenzwertig, ab 6° ist es ein Fehler. Eine Messungenauigkeit von 2° ist darin schon enthalten', joints: ['spine'], overlay: 'spine',
        title: max > 0 ? 'Du richtest dich beim Putten auf' : 'Du sinkst beim Putten nach vorne',
        what: 'Die Neigung des Oberkörpers ändert sich im Schlag. Der Abstand zum Ball ändert sich mit, und du triffst nicht mehr die Mitte des Putters.',
        fix: 'Nimm die Neigung ein und behalte sie, bis der Ball einige Meter gerollt ist. Nur die Schultern kippen.',
        drill: ['Stirn an der Wand', ['Stell dich in Puttstellung so hin, dass die Stirn eine Wand nur antippt. Leg ein Tuch dazwischen, stütz dich nicht ab und lass den Nacken lang.', 'Pendle ohne Ball, ohne den Kontakt zu verlieren.', '3 × 10 Wiederholungen.', 'Auf dem Grün ohne Wand: Bitte jemanden, dir einen Schlägergriff leicht an die Stirn zu halten.']],
        video: V.pendel, ok: n0(Math.abs(max)) > 3 ? 'Deine Neigung ändert sich leicht. Das liegt noch in der Messgenauigkeit.' : 'Du hältst deine Haltung bis zum Treffmoment.',
        ghost: (w) => rotate(w, UPPER, pelvis(w), [1, 0, 0], max),
      };
    },
  },
];

const OTHER = { side: 'von der Seite (Kamera auf der Puttlinie)', front: 'von vorne', rear: 'von hinten' };
export const analysePutt = (m, swing) => judge(RULES, PUTT_SOURCES, OTHER, m, measurePutt(m, swing));
