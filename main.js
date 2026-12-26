import { extractPoses, findSwings, slowness, getLandmarker, seek } from './pose.js';
import { explain, closeTerm } from './terms.js';
import { buildMotion, fitSlow, realTime, sampleAt, SwingError } from './motion.js';
import { analyse, CLUBS, CLUB_TIPS } from './checks.js';
import { analysePutt } from './putt-checks.js';
import { locate, trim } from './locate.js';
import { KINDS } from './sources.js';
import { Stage } from './figure.js';
import { completeSwing } from './swing.js';
import { Solver, loadBody } from './rig.js';
import { MODEL } from './arms.js';
import { startOffline } from './offline.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const player = $('player'), film = $('film'), fctx = film.getContext('2d');
let stage = null, S = null, abort = null;
let clips = [], current = null; // alle gewählten Videos und das gerade gezeigte

// ---------- Schwung oder Putt ----------
let kind = 'swing';
try { if (localStorage.getItem('golf-art') === 'putt') kind = 'putt'; } catch { /* ohne Speicher gilt der Schwung */ }
const isPutt = (c) => c?.opts.kind === 'putt';
function setKind(k) {
  kind = k;
  try { localStorage.setItem('golf-art', k); } catch { /* dann eben nur für diesmal */ }
  document.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.kind === k));
  document.querySelectorAll('[data-for]').forEach((n) => { n.hidden = n.dataset.for !== k; });
  // Nummer 1 in der Zeichnung ist immer die beste Perspektive, passend zur Liste darunter
  const rank = k === 'putt' ? { front: 1, side: 2, rear: 3 } : { side: 1, front: 2, rear: 3 };
  document.querySelectorAll('[data-cam]').forEach((g) => { g.querySelector('text').textContent = rank[g.dataset.cam]; g.classList.toggle('one', rank[g.dataset.cam] === 1); });
}
// Schläger für die nächsten Videos. Noch einmal antippen: keine Angabe
let club = '';
try { club = localStorage.getItem('golf-schlaeger') ?? ''; } catch { /* dann ohne Vorauswahl */ }
function setClub(k) {
  club = CLUBS[k] ? k : '';
  try { localStorage.setItem('golf-schlaeger', club); } catch { /* dann eben nur für diesmal */ }
  document.querySelectorAll('[data-club]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.club === club));
  document.querySelector('#drop [data-for=swing]').textContent = club ? `Schwungvideos auswählen: ${CLUBS[club].name}` : 'Schwungvideos auswählen';
  $('clubsHint').textContent = club ? `${clubTold ? 'Gilt' : `Vom letzten Mal übernommen: ${CLUBS[club].name}. Stimmt das nicht, tipp einen anderen an. Gilt`} für die nächsten Videos. Im Ergebnis kannst du es ändern.${clubTold ? ' Noch einmal antippen: keine Angabe.' : ''}` : 'Freiwillig. Damit passen die Richtwerte genauer, und verglichen wird nur mit demselben Schläger.';
}
document.querySelectorAll('[data-club]').forEach((b) => { b.onclick = () => { const own = clubTold; clubTold = true; setClub(own && b.dataset.club === club ? '' : b.dataset.club); /* war er nur vorgeschlagen, bestätigt das erste Antippen ihn. Gemerkt wird er erst mit dem Video: Oft wird der Name danach noch geändert */ }; });
const clubOf = () => { try { return JSON.parse(localStorage.getItem('golf-schlaeger-je')) ?? {}; } catch { return {}; } }; // zuletzt gewählt, je Person
const keepClub = (who, k) => { try { localStorage.setItem('golf-schlaeger-je', JSON.stringify({ ...clubOf(), [who]: k })); } catch (e) { console.error(e); } };
let clubTold = false; // auf der Startseite gerade selbst gewählt
setClub(club);
const CARE = 'Wärm dich vorher locker auf und halte Abstand zu anderen. Tut etwas weh, hör auf. Nach einer OP an Gelenk oder Rücken und mit einem künstlichen Gelenk frag vorher in deiner Arztpraxis.';
const clubName = (r) => (isPutt(r) ? '' : CLUBS[r?.opts?.club]?.name ?? ''), sameClub = (a, b) => clubName(a) === clubName(b), golfer = (r) => r?.opts?.player ?? '', alike = (a, b) => sameClub(a, b) && golfer(a) === golfer(b);
// Körpergröße je Spieler, damit sie nur einmal einzutragen ist
const heights = () => { try { return JSON.parse(localStorage.getItem('golf-groessen')) ?? {}; } catch { return {}; } };
const setHeight = (who, h) => { try { localStorage.setItem('golf-groessen', JSON.stringify({ ...heights(), [who]: h })); } catch (e) { console.error(e); } };
// Wer operiert ist oder Schmerzen kennt, bekommt je Punkt eine sanftere Übung, wo es eine braucht. Gilt je Person
const softs = () => { try { return JSON.parse(localStorage.getItem('golf-schonen')) ?? {}; } catch { return {}; } };
const setSoft = (who, on) => { try { localStorage.setItem('golf-schonen', JSON.stringify({ ...softs(), [who]: on })); } catch (e) { console.error(e); } };
// Zu jeder Übung: womit, und woran man selbst merkt, dass es klappt. Bei den sanften Fassungen passt das nicht immer, dort fehlt es
const careOf = (putt, gentle) => (putt ? `Tut dabei etwas weh, hör auf.${gentle ? ' Nach einer OP und mit einem künstlichen Gelenk frag vorher in deiner Arztpraxis. Bück dich nicht nach den Bällen: Ein Saugnapf am Ende des Griffs hebt sie auf, oder lass dir helfen.' : ''}` : gentle ? CARE : 'Vorher locker aufwärmen, Abstand zu anderen halten. Tut etwas weh, hör auf.');
// Direkt bei der Übung: sanfte Fassung ein- und ausschalten
const easier = (c, f, gentle) => (!c || c.demo || !SOFT[f.id] || isKid(c.S.m) ? [] : [el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: gentle, onchange: (e) => {
  setSoft(golfer(c), e.target.checked);
  if (golfer(c) === person) $('personSoft').checked = e.target.checked;
  const k = c.S.A.fix.indexOf(f), { t } = S, flat = document.body.classList.contains('textonly'); present(c.S); if (t != null) goTo(t); if (k >= 0) activate(k, true); textOnly(flat);
} }), 'Rücken oder Gelenke empfindlich? Sanfte Übung zeigen')]);
const HOW = {
  setup: ['ein mittleres Eisen', 'Der Rücken bleibt gerade, und die Arme hängen locker nach unten.'],
  knees: ['ein mittleres Eisen', 'Du stehst federnd und könntest sofort loslaufen.'],
  stance: ['zuerst Eisen 7, später Driver', 'Du hältst das Finish drei Sekunden, ohne zu wackeln.'],
  turn: ['egal welcher, du schlägst keinen Ball', 'Dein Rücken zeigt oben zum Ziel, ohne dass du zur Seite rutschst.'],
  leadArm: ['Eisen 8 oder 9', 'Die Hände sind oben so weit von der Brust weg wie beim Ansprechen, und du triffst öfter die Mitte der Schlagfläche.'],
  over: ['Eisen 8 oder 9', 'Der Schwung fühlt sich zu kurz an, der Ball fliegt aber genauso weit.'],
  sway: ['Eisen 8 oder 9', 'Oben spürst du den Druck auf der Innenseite des hinteren Fußes, nicht außen.'],
  reverse: ['Eisen 8 oder 9', 'Oben steht mehr Druck auf dem hinteren Fuß als auf dem vorderen.'],
  path: ['Eisen 8 oder 9, noch nicht der Driver', 'Der Ellbogen streift beim Abschwung fast deine Hüfte, und die Bälle starten gerader.'],
  head: ['für die Bälle Eisen 8 oder 9, an der Wand keiner', 'Dein Kopf bleibt an seinem Platz: im Schatten über dem Ball oder vor der Wand auf Höhe des Zettels.'],
  posture: ['für die Bälle Eisen 8 oder 9, an der Wand keiner', 'Du spürst den Kontakt am Po vom Ausholen bis zum Treffmoment.'],
  weight: ['Eisen 8 oder 9', 'Am Ende ist der hintere Fuß so leicht, dass du ihn kurz anheben kannst.'],
  chicken: ['Wedge oder Eisen 9', 'Das Handtuch bleibt bei allen 10 Bällen an seinem Platz.'],
  tempo: ['Eisen 7', 'Du triffst den Ball zehnmal hintereinander genau auf „vier“.'],
  finish: ['Eisen 7', 'Du stehst ruhig, bis der Ball gelandet ist.'],
  pEyes: ['', 'Der fallende Ball trifft dreimal hintereinander die richtige Stelle.'], pHang: ['', 'Die Schultern sind locker, und der Putter liegt flach auf dem Boden.'],
  pPlane: ['', 'Unterarme und Schaft bilden im Spiegel eine Linie.'], pStance: ['', 'Unterhalb der Hüfte bewegt sich beim Putten nichts.'],
  pHead: ['', 'Du hörst den Ball fallen, bevor du ihn siehst.'], pBody: ['', 'Beine und Hüfte bleiben bei allen 10 Putts still.'],
  pArms: ['', 'Der Schläger unter den Achseln bewegt sich nur zusammen mit der Brust.'], pTempo: ['', 'Kurze und lange Putts dauern gleich lang.'],
  pWrist: ['', 'Der Ball rollt gerade los, ohne zu hüpfen.'], pLength: ['', 'Der Putter kommt nach vorne genauso weit wie nach hinten.'], pPosture: ['', 'Die Stirn verliert den Kontakt bis nach dem Treffmoment nicht.'],
};
// Woher so ein Fehler oft kommt, nach gängiger Golflehre. Messen lässt sich das nicht
const CAUSE = {
  setup: 'Du stehst zu nah am Ball oder zu weit weg, oder die Schlägerlänge passt nicht zu dir.', knees: 'Meist ist es Gewohnheit. Manchmal stimmt der Abstand zum Ball nicht.',
  turn: 'Rücken oder Hüfte sind wenig beweglich, oder nur die Arme heben den Schläger.', leadArm: 'Die Arme holen weiter aus, als die Schultern drehen, oder du hältst den Griff sehr fest.',
  over: 'Die Schultern sind fertig gedreht, aber die Arme schwingen weiter, oder der Griff lockert sich oben.', sway: 'Der hintere Fuß rollt nach außen, oder die Hüfte lässt sich schwer drehen.',
  reverse: 'Du willst den Kopf ganz stillhalten, oder das Gewicht bleibt beim Ausholen vorne.', path: 'Schultern und Arme beginnen den Abschwung vor der Hüfte, oft beim Versuch, besonders fest zu schlagen.',
  head: 'Die Hüfte schiebt, statt zu drehen, oder du gehst im Schwung in die Knie und kommst wieder hoch.', posture: 'Du stehst zu nah am Ball, Hüfte oder hintere Oberschenkel sind steif, oder der Schläger kommt steil herunter und du machst dir Platz.',
  weight: 'Du willst dem Ball in die Luft helfen, oder die Arme beginnen vor den Beinen.', chicken: 'Die Brust dreht nach dem Ball nicht weiter, oder du willst die Schlagfläche gerade halten.', finish: 'Das Gewicht bleibt hinten, oder du bremst nach dem Ball ab.',
  pEyes: 'Du stehst zu nah am Ball oder zu weit weg, oder der Putter hat nicht die passende Länge.', pHead: 'Du willst schon sehen, wohin der Ball rollt.', pWrist: 'Du willst den Ball anschubsen, oder der Griff ist sehr locker.', pLength: 'Du holst weit aus und bremst vor dem Ball ab.', pBody: 'Der Stand ist sehr schmal, oder der Körper hilft bei längeren Putts mit.',
};
const HOWSOFT = {
  setup: ['Eisen 8 oder 9', 'Du stehst vorgebeugt, und im Rücken zieht nichts.'], knees: ['Eisen 8 oder 9', 'Du könntest so eine Minute stehen, ohne dass es anstrengt.'], turn: ['', 'Die Brust zeigt hinten vom Ziel weg, und im Rücken zieht nichts.'],
  leadArm: ['Eisen 8 oder 9', 'Der Arm ist oben lang, ohne dass du ihn durchdrücken musst.'], over: ['Eisen 8 oder 9', 'Der Schläger zeigt oben noch nach oben und nicht zum Boden.'], sway: ['', 'Die Hüfte berührt den Stuhl nicht.'], reverse: ['', 'Der Kopf steht oben eher über dem hinteren Bein als über dem vorderen.'],
  path: ['Eisen 8 oder 9', 'Der Ellbogen streift beim Abschwung fast deine Hüfte.'], head: ['für die Bälle Eisen 8 oder 9, an der Wand keiner', 'Augenhöhe und Abstand zur Wand bleiben gleich.'], posture: ['für die Bälle Eisen 8 oder 9, an der Wand keiner', 'Du spürst den Kontakt am Po vom Ausholen bis zum Treffmoment.'],
  weight: ['Eisen 8 oder 9', 'Am Ende spürst du mehr Druck im vorderen Fuß als im hinteren.'], chicken: ['Wedge oder Eisen 9', 'Beide Arme sind kurz nach dem Ball lang.'], finish: ['Eisen 8 oder 9', 'Du stehst am Ende ruhig, ohne dich festzuhalten.'], pBody: ['', 'Der Druck am Po bleibt bei allen Putts gleich.'], pHead: ['', 'Du weißt nach jedem Putt, ob Kopf oder Zahl oben lag.'],
};
const howTo = (f) => { const soft = f.drill !== f.own, q = (soft ? HOWSOFT : HOW)[f.id]; return q ? [el('div', { className: 'how' }, ...(q[0] ? [el('p', {}, el('b', { textContent: 'Schläger: ' }), `${q[0]}. ${['driver', 'wood'].includes(S?.m.club) && !soft && !/noch nicht/.test(q[0]) ? `Klappt es zehnmal, nimm ${S.m.club === 'driver' ? 'den Driver' : 'dein Holz oder Hybrid'} dazu. ` : ''}`)] : []), el('p', {}, el('b', { textContent: 'So merkst du, dass es klappt: ' }), ...explain(`${q[1]} `)), el('p', {}, el('b', { textContent: 'Wie oft: ' }), soft ? 'zwei- bis dreimal pro Woche fünf Minuten, nur solange nichts wehtut.' : softs()[golfer(current)] ? 'zwei- bis dreimal pro Woche höchstens fünf Minuten. Richte dich nach jedem dritten Ball auf und mach eine Pause.' : 'dreimal pro Woche etwa zehn Minuten.'))] : []; };
const SOFT = {
  setup: ['Po zur Wand', ['Stell dich mit dem Rücken eine Handbreit vor eine Wand.', 'Schieb den Po nach hinten, bis er die Wand berührt. Der Rücken bleibt lang, die Knie sind locker.', 'Nimm den Schläger dazu. 5 ruhige Wiederholungen.']],
  knees: ['Wippen und stehen', ['Stell dich schulterbreit hin und halte dich an einer Stuhllehne fest.', 'Gib in den Knien ganz leicht nach, nur so weit, wie es angenehm ist.', 'Bleib so stehen, beuge dich aus der Hüfte vor und nimm den Schläger dazu.']],
  turn: ['Drehen mit offenem Fuß', ['Stell den hinteren Fuß etwas nach außen, dann dreht die Hüfte leichter mit.', 'Kreuze die Arme vor der Brust und dreh auf, so weit es angenehm ist. Die vordere Ferse darf sich heben.', '2 × 5 langsame Wiederholungen, ohne oben zu halten.']],
  leadArm: ['Halber Schwung mit langem Arm', ['Halt den Griff nur so fest, dass der Schläger nicht rutscht.', 'Hol bis Schulterhöhe aus. Weiter muss es nicht sein, dann bleibt der Arm von selbst lang.', '5 Schwünge ohne Ball, dann 5 Bälle mit halber Kraft.']],
  over: ['Halber Schwung', ['Hol ohne Ball nur bis Schulterhöhe aus und halt an.', 'Der Griff bleibt oben so fest wie unten.', '5 Schwünge ohne Ball, dann 5 Bälle mit halber Kraft.']],
  sway: ['Drehen neben dem Stuhl', ['Stell einen Stuhl eine Handbreit neben die hintere Hüfte und halte dich an der Lehne fest.', 'Dreh halb auf, ohne den Stuhl mit der Hüfte zu berühren.', '2 × 5 langsame Wiederholungen.']],
  reverse: ['Halb aufdrehen vor dem Spiegel', ['Stell dich ohne Schläger vor einen Spiegel und kreuze die Arme vor der Brust.', 'Dreh nur halb auf. Der Kopf darf dabei ein wenig vom Ziel weg wandern.', '2 × 5 langsame Wiederholungen, ohne oben zu halten.']],
  head: ['Ruhiger Kopf vor der Wand', ['Stell dich ohne Schläger mit der Stirn eine Handbreit vor eine Wand. Ein Zettel auf Augenhöhe hilft.', 'Kreuze die Arme vor der Brust und dreh halb auf und halb durch. Augenhöhe und Abstand bleiben gleich.', '2 × 5 langsame Wiederholungen, danach weg von der Wand 5 halbe Bälle.']],
  chicken: ['Kleiner Schwung mit langen Armen', ['Schwing von Hüfthöhe zu Hüfthöhe.', 'Nach dem Ball zeigen beide Arme lang zum Ziel, und die Brust dreht mit.', '5 Schwünge ohne Ball, dann 5 Bälle mit halber Kraft.']],
  path: ['Hände fallen lassen', ['Hol nur bis Hüfthöhe aus und halte kurz an.', 'Lass die Hände nach unten fallen. Erst danach dreht die Brust zum Ziel.', '10 langsame Schwünge ohne Ball, dann 5 Bälle mit halber Kraft.']],
  posture: ['Po an der Wand, halber Schwung', ['Stell dich ohne Schläger in Ansprechhaltung so vor eine Wand, dass der Po sie leicht berührt.', 'Dreh nur halb auf und halb durch. Der Po bleibt an der Wand. 2 × 5 langsame Wiederholungen.', 'Danach geh ein paar Schritte von der Wand weg und schlag 5 halbe Bälle mit demselben Gefühl.']],
  weight: ['Druck verlagern', ['Stell dich etwas schmaler hin als sonst. Einen Schritt brauchst du nicht.', 'Schwing langsam bis Hüfthöhe zurück und durch und spür, wie der Druck in den vorderen Fuß wandert.', '10 Wiederholungen ohne Ball, dann 5 Bälle mit halber Kraft.']],
  finish: ['Locker auslaufen', ['Schwing mit halber Kraft und etwas schmalerem Stand.', 'Lass den hinteren Fuß mitkommen, bis nur noch die Spitze am Boden ist. Das nimmt die Drehung aus dem Knie.', 'Dreh nur so weit, wie es angenehm ist. 10 Bälle.']],
  pHead: ['Münze unter dem Ball', ['Leg eine Münze unter den Ball und stell dich bequem hin.', 'Putte und schau weiter auf die Münze, bis du bis zwei gezählt hast.', '5 Putts aus einem Meter, dann eine Pause.']],
  pBody: ['Leicht anlehnen', ['Lehn dich mit dem Po leicht an dein Bag oder eine Wand.', 'Putte 10 Bälle aus 2 Metern.', 'Der Kontakt bleibt die ganze Zeit gleich.']],
};
// Woran die gewählte Person gerade übt, steht schon auf der Startseite
function drawGoals() {
  let all = {}; try { all = JSON.parse(localStorage.getItem('golf-ziel')) ?? {}; } catch { /* dann ohne Ziel */ }
  const list = [['swing', 'Schwung'], ['putt', 'Putt']].map(([k, art]) => [all[`${k}|${person}`], art]).filter(([z]) => z);
  $('goals').hidden = !list.length;
  const small = isKid({ tall: heights()[person] }); // ein Kind liest hier mit: ohne Zahlen
  $('goals').replaceChildren(...list.map(([z, art]) => el('p', {}, el('b', { textContent: `${person ? `Ziel von ${person}` : 'Dein Ziel'} (${art}): ` }), small ? `${KID[z.rule] ?? `${z.label ?? z.name}.`} Das Spiel dazu steht beim letzten Video.` : `${z.label ?? z.name}. Start: ${z.fact[1]}. ${z.goal}.`)));
}
// Wer in den nächsten Videos zu sehen ist
let person = '';
try { person = localStorage.getItem('golf-person') ?? ''; } catch { /* dann du selbst */ }
// fresh: im Ergebnis oder in der Rückfrage gewählt. Dann gilt der Schläger dieser Person, nicht der auf der Startseite angetippte
function setPerson(who, fresh = false) {
  if (who !== person && (fresh || !clubTold)) { clubTold = false; setClub(clubOf()[who] ?? ''); }
  person = who;
  try { localStorage.setItem('golf-person', who); } catch { /* dann eben nur für diesmal */ }
  const h = heights()[who];
  $('personSoft').checked = Boolean(softs()[who]);
  $('personHead').textContent = `Zu sehen: ${who || 'du'}${h ? `, ${h} cm groß` : ', Größe angeben'}`;
  drawGoals();
  $('persons').replaceChildren(...Object.keys(heights()).filter(Boolean).map((value) => el('option', { value })));
}
$('personSoft').onchange = (e) => setSoft(person, e.target.checked);
$('personName').value = person; $('personTall').value = heights()[person] || '';
let told = false; // Name eben erst eingetragen: dann nicht noch einmal fragen
$('personName').oninput = (e) => { told = true; const who = e.target.value.trim(); $('personTall').value = heights()[who] || ''; setPerson(who); };
// Schon beim Tippen merken: Wer gleich danach ein Video wählt, hat das Feld noch gar nicht verlassen
const heightSay = (bad) => { $('personSay').hidden = !bad; $('personSay').textContent = bad ? 'Das kann nicht stimmen. Bitte die Größe in Zentimetern eingeben, zum Beispiel 175.' : ''; };
$('personTall').oninput = (e) => { heightSay(false); const h = Math.round(+e.target.value) || 0; if (h >= 80 && h <= 230) { setHeight(person, h); setPerson(person); } };
$('personTall').onchange = (e) => { const h = Math.round(+e.target.value) || 0; if (h && (h < 80 || h > 230)) return heightSay(true); setHeight(person, h); setPerson(person); };
const artOf = (r) => (isPutt(r) ? 'Putt' : clubName(r) || 'Schwung');
document.querySelectorAll('[data-kind]').forEach((b) => { b.onclick = () => setKind(b.dataset.kind); });
setKind(kind);

// Große Schrift: gilt für alle Texte, Bilder und Regler bleiben gleich
function largeText(on, save = true) {
  document.body.classList.toggle('large', on); $('largeBtn').setAttribute('aria-pressed', on); $('largeText').checked = on;
  if (save) try { localStorage.setItem('golf-schrift', on ? 'gross' : ''); } catch { /* dann eben nur für diesmal */ }
}
$('largeBtn').onclick = () => largeText(!document.body.classList.contains('large'));
$('largeText').onchange = () => largeText($('largeText').checked);
try { largeText(localStorage.getItem('golf-schrift') === 'gross', false); } catch { /* normale Schrift */ }

// Die Zurück-Taste (oder das Wischen vom Rand) führt eine Ansicht zurück, statt die App zu verlassen
let guarded = false;
function guard(on) {
  if (on && !guarded) { guarded = true; history.pushState({ golf: 1 }, ''); } else if (!on && guarded) { guarded = false; if (history.state?.golf) history.back(); }
}
addEventListener('popstate', () => {
  if (!guarded) return;
  guarded = false;
  const view = document.body.dataset.view, stay = () => guard(true);
  if (!$('term').hidden) { closeTerm(); return stay(); }
  if ($('dialog').open) { closeAsk(''); if (view !== 'start') stay(); return; }
  if (document.body.dataset.big) { setBig(''); placeTrack(); return stay(); }
  if (view === 'compare') { if ($('compare').dataset.solo) setSolo(''); else endDuel(); return stay(); }
  if (view === 'prep' && (current?.S || current?.prev)) { $('prepBack').click(); return stay(); }
  if (view === 'work') return stay(); // eine laufende Auswertung nur über „Abbrechen“ beenden
  if (view !== 'start') reset();
});
function show(name) {
  for (const v of ['start', 'work', 'pick', 'prep', 'result', 'compare']) $(v).hidden = v !== name;
  setBig(''); closeTerm();
  if (name !== 'result') { textOnly(false); document.body.classList.remove('reading', 'fixing'); }
  $('again').hidden = name === 'start' || name === 'work'; $('largeBtn').hidden = name !== 'start';
  document.body.dataset.view = name;
  drawTabs(name);
  if (name === 'start') { drawSaved(); drawGoals(); }
  guard(name !== 'start');
  scrollTo(0, 0);
}
// Kleines Fenster mit Text und Knöpfen. Liefert den Wert des gedrückten Knopfs oder null.
// Die Antwort kommt sofort vom Knopf. Das close-Ereignis des Browsers trifft manchmal erst ein, wenn schon das nächste Fenster offen ist
let answer = null;
function closeAsk(value) {
  const ok = answer; answer = null;
  if ($('dialog').open) $('dialog').close();
  ok?.(value || null);
  setTimeout(() => { if (!$('dialog').open) guard(document.body.dataset.view !== 'start'); }, 60);
}
$('dialog').addEventListener('cancel', (e) => { e.preventDefault(); closeAsk(''); });
$('dialog').querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); closeAsk(e.submitter?.value ?? 'ok'); });
function ask(title, body, buttons) {
  const d = $('dialog');
  closeAsk('');
  closeTerm();
  $('dlgTitle').textContent = title;
  $('dlgBody').replaceChildren(...(typeof body === 'string' ? [el('p', { textContent: body })] : body));
  $('dlgButtons').replaceChildren(...buttons.map(([text, value], i) => el('button', { value, textContent: text, className: i ? '' : 'primary', type: value ? 'submit' : 'button', onclick: value ? null : () => closeAsk('') })));
  guard(true); // auch auf der Startseite schließt „Zurück“ zuerst das Fenster
  d.showModal();
  return new Promise((ok) => { answer = ok; });
}
const breathe = () => new Promise((ok) => setTimeout(ok, 30)); // damit die Anzeige vor einer langen Rechnung noch erscheint

// Video in ein Element laden, bis ein Bild da ist. iPhones laden erst, wenn das Video kurz (stumm) angespielt wird.
async function loadVideo(v, url) {
  if (v.dataset.url === url) return;
  delete v.dataset.url;
  await new Promise((ok, fail) => {
    const no = () => fail(new SwingError('Dieses Video lässt sich nicht öffnen. Spiele es zuerst in der Fotos-App ab, damit es ganz auf dem Gerät liegt, und wähle es dann neu aus. Sonst speichere es als MP4 (H.264).'));
    const late = setTimeout(() => (v.readyState >= 1 ? ok() : no()), 20000);
    const done = () => { clearTimeout(late); ok(); };
    v.onloadeddata = done;
    v.onseeked = done;
    v.onloadedmetadata = () => {
      // iPhones halten das Abspielen unsichtbarer Videos manchmal zurück. Deshalb nie darauf warten: ein kleiner Sprung holt das Bild auch.
      v.play().then(() => v.pause(), () => {});
      v.currentTime = 0.001;
      setTimeout(done, 1200);
    };
    v.onerror = () => { clearTimeout(late); no(); };
    v.src = url;
    v.load();
  });
  v.pause();
  v.onerror = v.onloadeddata = v.onloadedmetadata = v.onseeked = null;
  v.dataset.url = url;
}

// ---------- Videos auswählen und auswerten ----------
const secs1 = (t) => `${t.toFixed(1).replace('.', ',')} s`;
const secs = (t) => `${t.toFixed(2).replace('.', ',')} s`;
const VIEW = { side: 'von der Seite', front: 'von vorne', rear: 'von hinten' };
const SHORT = { side: 'Seite', front: 'Vorne', rear: 'Hinten' };

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
async function addFiles(files, art = kind) {
  const video = (f) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(f.name), good = [...files].filter(video), bad = [...files].filter((f) => !video(f));
  if (bad.length) await ask('Das ist kein Video', `${bad.map((f) => `„${f.name}“`).join(', ')} ${bad.length === 1 ? 'kann' : 'können'} nicht ausgewertet werden. Wähle ein Video, zum Beispiel aus deiner Fotos-App (MP4 oder MOV).`, [['Verstanden', 'ok']]);
  if (!good.length) return;
  good.sort((a, b) => a.lastModified - b.lastModified); // das zuerst gefilmte zuerst
  const stored = await store.all().catch(() => []), known = (f) => stored.find((r) => r.size === f.size && (!r.fileName || r.fileName === f.name) && r.result);
  const twice = good.length > 1 ? good.filter(known) : [];
  if (twice.length) {
    const fresh = good.length - twice.length, say = await ask(twice.length === 1 ? 'Ein Video hast du schon' : `${twice.length} Videos hast du schon`, `Schon ausgewertet: ${twice.map((f) => `„${f.name}“`).join(', ')}. Die Ergebnisse stehen in deiner Liste.`, [...(fresh ? [[fresh === 1 ? 'Nur das neue auswerten' : 'Nur die neuen auswerten', 'fresh']] : []), ['Alle neu auswerten', 'all'], ['Abbrechen', '']]);
    if (!say) return;
    if (say === 'fresh') good.splice(0, good.length, ...good.filter((f) => !twice.includes(f)));
  }
  let again = null; // noch einmal dasselbe Video: vermutlich auch dieselbe Person
  if (good.length === 1 && !twice.length) {
    const f = good[0], old = known(f); again = old || null;
    const say = old && await ask('Dieses Video hast du schon', `Ausgewertet: ${when(old.added)}${old.name ? ` („${old.name}“)` : ''}. Willst du das Ergebnis ansehen oder das Video noch einmal auswerten? Das alte Ergebnis bleibt in jedem Fall erhalten.`, [['Ergebnis ansehen', 'old'], ['Neu auswerten', 'new'], ['Abbrechen', '']]);
    if (old && !say) return;
    if (say === 'old') { if (clips[0]?.demo) reset(); return clips.length ? addOld(old) : reopen(old); }
  }
  // Gibt es schon jemanden mit Namen, einmal nachfragen: Sonst landet das nächste Video leicht bei der falschen Person
  const base = again && !told ? golfer(again) : current && !current.demo ? golfer(current) : person;
  let who = base;
  const shown = person; // für wen der Schläger auf der Startseite stand
  if (current && !current.demo || !told) {
    const all = new Set([base, ...Object.keys(heights()), ...stored.map(golfer), ...clips.filter((c) => !c.demo).map(golfer)]), known = [...all].filter(Boolean).slice(0, 5);
    if (current && !current.demo ? all.size > 1 || isKid({ tall: heights()[base] }) : known.length) { // nach dem Video eines Kindes ist oft wieder der Erwachsene dran
      const say = await ask(good.length > 1 ? 'Wer ist in den Videos zu sehen?' : 'Wer ist im Video zu sehen?', 'Verlauf, Fazit und Bestschwung zählen je Person getrennt. ', [...(base ? [...known.map((n) => [n, `n:${n}`]), ...([...stored, ...clips].some((c) => !c.demo && !golfer(c)) ? [['Ohne Namen (du selbst)', 'me']] : [])] : [['Ich (ohne Namen)', 'me'], ...known.map((n) => [n, `n:${n}`])]), ['Jemand Neues', 'new'], ['Abbrechen', '']]);
      if (!say) return;
      let chosen = say === 'me' || say === 'new' ? '' : say.slice(2);
      if (say === 'new') {
        const name = el('input', { type: 'text', maxLength: 30, placeholder: 'Name' }), tall = el('input', { type: 'number', inputMode: 'numeric', min: 80, max: 230, placeholder: 'freiwillig' }), easy = el('input', { type: 'checkbox', checked: !base && $('personSoft').checked });
        if (await ask('Wer ist neu?', [el('label', {}, 'Name', name), el('label', {}, 'Größe in cm', tall), el('label', { className: 'check' }, easy, 'Rücken oder Gelenke empfindlich? Sanfte Übungen zeigen')], [['Weiter', 'ok'], ['Abbrechen', '']]) !== 'ok') return;
        chosen = name.value.trim(); const h = Math.round(+tall.value) || 0; if (chosen && h >= 80 && h <= 230) setHeight(chosen, h);
        if (chosen) setSoft(chosen, easy.checked);
      }
      $('personName').value = chosen; $('personTall').value = heights()[chosen] || ''; setPerson(chosen, Boolean(current && !current.demo)); who = chosen;
    }
  }
  told = false;
  // Zusammen gezeigte Videos bleiben auch in der Liste zusammen
  if (clips[0]?.demo) clips = [];
  const group = clips[0]?.group ?? newId();
  // Fortlaufende Nummer je Video, damit zwei ohne Namen nicht gleich heißen
  const top = Math.max(0, ...[...(await store.all().catch(() => [])), ...clips].map((r) => r.nr ?? 0));
  // Der Schläger der gerade gezeigten Person gilt nicht für eine andere: Dort zählt, was sie zuletzt hatte
  // Auf der Startseite selbst angetippt: Das gilt, wie es dort steht, für die nächsten Videos
  const picked = clubTold && who === person, mineNow = picked || (clubTold && !(current && !current.demo)) ? null : current && !current.demo && !isPutt(current) && golfer(current) === who ? current : [...stored].filter((r) => who !== base && !isPutt(r) && golfer(r) === who && r.opts?.club).sort((a, b) => b.added - a.added)[0], same = !clubTold && again && !isPutt(again) && golfer(again) === who ? again.opts?.club : '', wish = same || (picked ? club : mineNow ? mineNow.opts.club ?? '' : current && !current.demo && who !== base ? '' : club);
  // Angetippt, als noch jemand anderes dort stand, und diese Person hatte zuletzt einen anderen: ihren vorschlagen und nachfragen
  const his = again && golfer(again) === who && again.opts?.club || clubOf()[who], swap = Boolean(picked && who !== shown && his && his !== club), lent = swap ? his : wish, unsure = Boolean(lent && !same && (mineNow || swap));
  if (art !== 'putt' && !unsure && (clubTold || lent)) keepClub(who, lent);
  clips.push(...good.map((f, i) => { const id = newId(); return { id, src: id, nr: top + i + 1, group, added: Date.now(), order: i, file: f, fileName: f.name, name: '', note: '', saved: false, times: {}, url: URL.createObjectURL(f), opts: { kind: art, ...(art === 'putt' ? {} : { club: lent, ...(unsure ? { clubGuess: true } : {}) }), ...(who ? { player: who } : {}), ...(heights()[who] ? { tall: heights()[who] } : {}) }, range: null, swings: [], pick: null, state: 'wait', S: null, error: null }; }));
  clubTold = false; if (swap) setClub(lent);
  work();
}

// Ein weiterer Schwung aus demselben Video: eigener Eintrag, dieselbe Datei
function sibling(c, i) {
  const { hit, top, begin, end, auto, real, lines, ...opts } = c.opts, s = c.swings[i];
  const n = { ...c, id: newId(), src: c.src ?? c.id, order: c.order + (i + 1) / 100, saved: false, stored: false, full: false, name: '', note: '', times: {}, opts, range: [s.start, s.end], pick: i, state: 'wait', S: null, prev: null, error: null, thumb: null };
  clips.push(n);
  return n;
}
// Einen anderen Schwung aus demselben Video zeigen, wenn nötig erst auswerten
function openSwing(c, i) { if (i === c.pick) return; pause(); const done = twinOf(c, i); if (done) select(done); else { sibling(c, i); work(); } }
const twinOf = (c, i) => clips.find((x) => (x.src ?? x.id) === (c.src ?? c.id) && x.pick === i && x.S);
const piece = (c) => (isPutt(c) ? 'Stelle' : 'Schwung');

function reset() {
  abort?.abort(); pause();
  clips.forEach((c) => URL.revokeObjectURL(c.url));
  clips = []; current = null; S = null;
  show('start');
}

// Der Name steht dabei, sobald jemand eingetragen ist
const nameOf = (c) => (golfer(c) || clips.some((x) => golfer(x) !== golfer(c)) ? `${golfer(c) || 'Du'}, ` : '') + plainName(c);
const plainName = (c) => {
  if (c.name) return c.name;
  const nr = c.nr && clips.some((x) => (x.src ?? x.id) !== (c.src ?? c.id)) ? `Video ${c.nr}: ` : '';
  if (c.S && c.swings.length > 1 && c.pick != null && clips.some((x) => x !== c && x.src === c.src)) return `${nr}${clubName(c) ? `${clubName(c)} ` : ''}${SHORT[c.S.m.view]}, ${piece(c)} ${c.pick + 1}`;
  if (c.S && nr) return `${nr}${isPutt(c) ? 'Putt ' : clubName(c) ? `${clubName(c)} ` : ''}${SHORT[c.S.m.view]}`;
  const same = clips.filter((x) => !x.name && x.S && c.S && x.S.m.view === c.S.m.view && isPutt(x) === isPutt(c) && alike(x, c));
  return c.S ? (isPutt(c) ? 'Putt ' : clubName(c) ? `${clubName(c)} ` : '') + SHORT[c.S.m.view] + (same.length > 1 ? ` ${same.indexOf(c) + 1}` : '') : c.pick != null && c.swings.length > 1 && !isPutt(c) ? `Schwung ${c.pick + 1}` : `Video ${c.nr ?? clips.indexOf(c) + 1}`;
};

function drawTabs(name) {
  const on = ['result', 'prep', 'pick'].includes(name) && clips.length > 0 && !clips[0].demo;
  $('tabs').hidden = !on;
  if (!on) return;
  const add = el('label', { className: 'add', title: 'Weiteres Video hinzufügen' }, '+ Video', el('input', { type: 'file', accept: 'video/*', multiple: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ''; addFiles(f, current?.opts.kind ?? 'swing'); } }));
  $('tabs').replaceChildren(...clips.map((c) => {
    const b = el('button', { onclick: () => { if (c !== current || document.body.dataset.view !== 'result') select(c); } }, ...(c.thumb && clips.length > 1 ? [el('img', { src: c.thumb, alt: '', width: 21, height: 28 })] : []), el('span', { className: 'tabName', textContent: nameOf(c).replace(/^(.*), ((?:Schwung|Stelle) \d+)$/, '$2, $1') }), el('span', { className: `count${!c.S ? ' bad' : c.S.m.ball?.state === 'stays' ? ' probe' : c.S.A.fix.length ? '' : ' fine'}`, textContent: c.S?.m.ball?.state === 'stays' ? 'Probe' : c.S ? c.S.A.fix.length || '✓' : c.state === 'pick' ? '?' : '!' }));
    b.setAttribute('aria-current', c === current);
    b.setAttribute('aria-label', c.S ? `${nameOf(c)}, ${c.S.A.fix.length === 1 ? '1 Punkt' : `${c.S.A.fix.length} Punkte`}` : `${nameOf(c)}, nicht ausgewertet`);
    return b;
  }), add);
  const center = () => { const on2 = $('tabs').querySelector('[aria-current=true]'); if (on2) $('tabs').scrollLeft = Math.max(0, on2.offsetLeft - $('tabs').offsetLeft - ($('tabs').clientWidth - on2.offsetWidth) / 2); };
  center(); requestAnimationFrame(center); // beim ersten Zeichnen steht die Breite noch nicht fest
}

async function select(c) {
  pause(); current = c;
  if (!c.S) return c.state === 'pick' ? choose(c) : adjust(c);
  const t0 = performance.now();
  await loadVideo(player, c.url);
  c.times.show ??= performance.now() - t0;
  if (current === c) present(c.S);
}

// Alle wartenden Videos der Reihe nach auswerten
async function work() {
  const mine = abort = new AbortController(), { signal } = mine, todo = clips.filter((c) => c.state === 'wait');
  pause(); show('work'); only = 'all'; // danach sollen alle Videos in der Liste stehen, auch die neuen
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* nicht überall erlaubt */ }
  const list = () => $('jobs').replaceChildren(...(todo.length < 2 ? [] : todo.map((c) => el('li', { className: c.state, textContent: `${nameOf(c)}: ${{ wait: 'wartet', busy: 'läuft …', done: 'fertig', fail: 'braucht deine Hilfe', pick: 'mehrere Schwünge, du wählst gleich' }[c.state]}` }))));
  const report = (text, p) => { $('workText').textContent = text; if (p === null) $('bar').removeAttribute('value'); else $('bar').value = p; };
  for (const c of todo) await park(c);
  for (const c of todo) {
    if (signal.aborted) return;
    c.state = 'busy'; c.error = null; list();
    $('workTitle').textContent = todo.length > 1 ? `Auswertung ${todo.indexOf(c) + 1} von ${todo.length}` : golfer(c) ? `${isPutt(c) ? 'Putt' : 'Schwung'} von ${golfer(c)} wird ausgewertet` : isPutt(c) ? 'Dein Putt wird ausgewertet' : 'Dein Schwung wird ausgewertet';
    try { await analyseClip(c, signal, report); c.state = 'done'; c.old = c.prev ?? c.old; c.prev = null; } catch (e) {
      if (signal.aborted || e.name === 'AbortError') { lock?.release(); return; }
      if (e === CHOOSE) { c.state = 'pick'; await keep(c); continue; }
      if (!(e instanceof SwingError)) console.error(e);
      c.state = 'fail'; c.error = e instanceof SwingError ? e.message : `Die Auswertung ist fehlgeschlagen: ${e.message}`;
    }
    if (c.S || !c.stored) await keep(c); // Schlägt ein neuer Versuch fehl, bleibt das alte Ergebnis gespeichert
    if (signal.aborted) { lock?.release(); return; }
  }
  list(); lock?.release();
  // Zuerst das aussagekräftigste Video zeigen: Schwung von der Seite, Putt von vorne, sonst das erste fertige
  // Ein Probeschwung kommt erst dran, wenn es nichts anderes gibt
  const done = todo.filter((c) => c.S), real = done.filter((c) => c.S.m.ball?.state !== 'stays'), fresh = real.length ? real : done;
  await select(todo.find((c) => c.state === 'pick') ?? fresh.find((c) => c.S.m.view === (isPutt(c) ? 'front' : 'side')) ?? fresh[0] ?? todo[0]);
}

const LIVE = $('live');
function live(canvas, lm) {
  LIVE.width = canvas.width; LIVE.height = canvas.height;
  const g = LIVE.getContext('2d');
  g.drawImage(canvas, 0, 0);
  if (lm) skeleton(g, lm.map((q) => [q.x * canvas.width, q.y * canvas.height, q.visibility ?? 1]), 'l', canvas.height / 260);
}

const CHOOSE = new Error('Mehrere Schwünge'); // kein Fehler: erst soll die Person wählen

// Kleine Bilder der gefundenen Stellen, auf die Person zugeschnitten
async function shots(c, v) {
  const g = document.createElement('canvas').getContext('2d'), vw = v.videoWidth, vh = v.videoHeight;
  g.canvas.width = 120; g.canvas.height = 160;
  for (const s of c.swings) {
    if (s.img || !s.who) continue;
    const [x, y, torso] = s.who, h = Math.min(vh, vw / 0.75, torso * vh * 5), w = h * 0.75, fit = (p, size, max) => Math.min(max - size, Math.max(0, p - size / 2));
    await seek(v, Math.min(s.at, v.duration - 0.05));
    g.drawImage(v, fit(x * vw, w, vw), fit(y * vh - 0.2 * torso * vh, h, vh), w, h, 0, 0, 120, 160);
    s.img = g.canvas.toDataURL('image/jpeg', 0.75);
  }
}

async function analyseClip(c, signal, report) {
  const v = $('reader');
  LIVE.width = LIVE.width;
  let from = performance.now();
  const lap = (k) => { const now = performance.now(); c.times[k] = (c.times[k] ?? 0) + now - from; from = now; };
  c.times = {};
  report('Video wird geöffnet …', null);
  await loadVideo(v, c.url);
  lap('open');
  if (!Number.isFinite(v.duration)) throw new SwingError('Die Länge des Videos ist nicht lesbar. Speichere es als MP4 und versuche es noch einmal.');
  report('Körpererkennung wird geladen …', null);
  await getLandmarker();
  lap('load');
  signal.throwIfAborted();
  let guess = c.swings[c.pick]?.slow ?? 1, spare = [], most = 0;
  if (!c.range) {
    c.swings = await findSwings(v, (p, canvas, lm) => { most = Math.max(most, p); report(`${isPutt(c) ? 'Putt' : 'Schwung'} wird gesucht: ${Math.round(most * 35)} %`, most * 0.35); live(canvas, lm); }, signal, c.opts.kind);
    if (c.swings.length > 1) await shots(c, v);
    lap('find');
    const last = c.swings.at(-1), full = c.swings.full; // nach Probeschwüngen kommt der echte Schlag
    if (full && (!last || (full.up > last.start && full.up < last.end + 1.5 * full.slow))) {
      // „Putt“ war gewählt, zu sehen ist aber ein voller Schwung: gleich so auswerten und es im Ergebnis sagen
      c.opts = { ...c.opts, kind: 'swing' }; c.swings = []; c.switched = true; setKind('swing');
      return analyseClip(c, signal, report);
    }
    if (c.swings.putt?.length) {
      // Umgekehrt genauso: „Voller Schwung" war gewählt, zu sehen ist nur ein Putt
      const back = c.opts, tries = c.swings.putt;
      c.opts = { ...c.opts, kind: 'putt' }; c.swings = tries; c.switched = true;
      $('workTitle').textContent = $('workTitle').textContent.replace('Dein Schwung', 'Dein Putt');
      for (let i = tries.length - 1; i >= 0; i--) {
        c.range = [tries[i].start, tries[i].end]; c.pick = i;
        try { c.S = await readClip(c, v, 1, signal, report, lap); if (tries.length > 1) await shots(c, v); setKind('putt'); return; } catch (e) { if (!(e instanceof SwingError)) throw e; }
      }
      c.opts = back; c.swings = []; c.range = null; c.pick = null; c.switched = false;
    }
    if (!isPutt(c) && c.swings.length > 1) throw CHOOSE;
    if (last) { c.range = [last.start, last.end]; c.pick = c.swings.length - 1; guess = last.slow; spare = c.swings.slice(0, -1); } else if (v.duration <= (isPutt(c) ? 30 : 5)) c.range = [0, v.duration];
    else throw new SwingError(isPutt(c) ? 'Ich habe in diesem Video keinen Putt gefunden. Stelle unten Anfang und Ende selbst ein.' : 'Ich habe in diesem Video keinen vollen Schwung gefunden. War es ein Putt, stelle das unten bei „Art“ um. Sonst stelle Anfang und Ende selbst ein.');
  }
  for (;;) {
    try { c.S = await readClip(c, v, guess, signal, report, lap); return; } catch (e) {
      // Der letzte Schwung war doch keiner oder ist abgeschnitten: den davor nehmen
      const next = e instanceof SwingError && spare.pop();
      if (!next) throw e;
      c.range = [next.start, next.end]; c.pick = spare.length; guess = next.slow;
    }
  }
}

async function readClip(c, v, guess, signal, report, lap) {
  const fixed = +c.opts.slow || 0;
  if (isPutt(c)) return readPutt(c, v, fixed, signal, report, lap);
  const raw = await extractPoses(v, c.range[0], c.range[1], (p, canvas, lm) => { report(`Bewegung wird ausgelesen: ${Math.round(35 + p * 60)} %`, 0.35 + p * 0.6); if (lm) live(canvas, lm); }, signal, fixed || guess);
  report('3D-Modell wird berechnet …', 0.97);
  lap('read');
  await breathe();
  const fit = fixed || fitSlow(raw, slowness(raw) || guess, { ...c.opts, hit: undefined, top: undefined, begin: undefined, end: undefined });
  // Schwünge aus demselben Video sind fast immer gleich stark verlangsamt
  const twin = !fixed && fit >= 4 && clips.find((x) => x !== c && x.src === c.src && x.S?.slow >= 4 && !isPutt(x));
  const made = await build(raw, c.opts, null, twin ? twin.S.slow : fit);
  lap('model');
  return made;
}

// Beim Putt wird zuerst der ganze Ausschnitt gelesen, darin der Putt gesucht und dann nur dieser genau gelesen.
async function readPutt(c, v, fixed, signal, report, lap) {
  const read = (a, b, from, size, text) => extractPoses(v, a, b, (p, canvas, lm) => { report(`${text}: ${Math.round((from + p * size) * 100)} %`, from + p * size); if (lm) live(canvas, lm); }, signal, fixed || 1, true);
  let raw = await read(...c.range, 0.35, 0.35, 'Bewegung wird ausgelesen'), hit = locate(raw, c.opts, fixed);
  const from = Math.max(c.range[0], hit.start - 0.8 * hit.slow), to = Math.min(c.range[1], hit.end + 0.6 * hit.slow);
  const gap = (c.range[1] - c.range[0]) / Math.max(1, raw.frames.length + raw.skipped);
  if (gap > 1.4 / Math.min(raw.fps, 60) && to - from < 0.75 * (c.range[1] - c.range[0])) {
    const fine = await read(from, to, 0.7, 0.26, 'Putt wird genau ausgelesen');
    // War im ersten Durchgang zu sehen, wann der Ball verschwindet, muss der zweite denselben Putt zeigen
    try { const again = locate(fine, c.opts, fixed); if (hit.ballAt == null || Math.abs(again.hit - hit.hit) < 0.25 * hit.slow) { hit = again; raw = fine; } } catch (e) { if (!(e instanceof SwingError)) throw e; } // dann bleibt es beim ersten Durchgang
  }
  raw = trim(raw, hit, c.opts);
  report('3D-Modell wird berechnet …', 0.97);
  lap('read');
  await breathe();
  const made = await build(raw, c.opts, null, hit.slow);
  c.range = [raw.frames[0].t, raw.frames.at(-1).t];
  lap('model');
  return made;
}

// ---------- Gemerkte Videos ----------
// Kleines Bild vom höchsten Punkt des Schwungs, auf die Person zugeschnitten
async function preview(c) {
  const v = $('reader'), g = document.createElement('canvas').getContext('2d');
  g.canvas.width = 144; g.canvas.height = 192;
  const vw = v.videoWidth, vh = v.videoHeight;
  let x = 0, y = 0, w = vw, h = vh;
  if (c.S) {
    const { m, box, slow } = c.S;
    await seek(v, m.time(m.ph.top) * slow);
    w = (box[2] - box[0]) * 1.25; h = (box[3] - box[1]) * 1.2; x = (box[0] + box[2] - w) / 2; y = (box[1] + box[3] - h) / 2;
  }
  if (w / h < 0.75) { x -= (h * 0.75 - w) / 2; w = h * 0.75; } else { y -= (w / 0.75 - h) / 2; h = w / 0.75; }
  // Nie über den Bildrand hinaus, sonst entstehen schwarze Balken
  const k = Math.min(1, vw / w, vh / h);
  x += (w * (1 - k)) / 2; y += (h * (1 - k)) / 2; w *= k; h *= k;
  x = Math.min(vw - w, Math.max(0, x)); y = Math.min(vh - h, Math.max(0, y));
  g.fillStyle = '#0d1211'; g.fillRect(0, 0, 144, 192);
  g.drawImage(v, 0, 0, vw, vh, (-x / w) * 144, (-y / h) * 192, (vw / w) * 144, (vh / h) * 192);
  return g.canvas.toDataURL('image/jpeg', 0.8);
}

// Schon vor der Auswertung merken: Schließt das Handy die Seite mittendrin, ist das Video nicht weg
async function park(c) {
  if (c.demo || c.saved) return;
  await keep(c, true);
  c.parked = c.saved;
}
// Messwerte in Kurzform, damit der Verlauf ohne neues Rechnen gezeigt werden kann
// „Führungsarm“ ist ein Fachwort. In der Anzeige steht einfach, welcher Arm es ist
const plain = (name, m) => name.replace('Führungsarm', m.lead === 'l' ? 'Linker Arm' : 'Rechter Arm').replace('Körperwinkel im', 'Aufrichten und Hüfte im');
// Was der Fehler für den Ball bedeutet, in einem Satz. Steht oben neben dem Tipp
const SO = {
  knees: 'Dadurch stehst du weniger stabil.', turn: 'Das kostet Länge.', leadArm: 'Dann triffst du den Ball mal gut und mal schlecht.', over: 'Dann musst du im Abschwung viel ausgleichen.',
  sway: 'Dann triffst du leicht den Boden vor dem Ball.', reverse: 'Das belastet auf Dauer den unteren Rücken.', path: 'Der Ball dreht dann oft stark zur Seite weg.', head: 'Dann triffst du mal den Boden und mal nur den oberen Teil des Balls.',
  posture: 'Typisch sind dünne Treffer und Bälle von der Ferse.', weight: 'Dann triffst du leicht den Boden vor dem Ball.', chicken: 'Das kostet Länge.', finish: 'Das kostet Tempo.',
  pEyes: 'Das Zielen wird dadurch schwerer.', pHead: 'Dann schwanken Richtung und Länge.', pBody: 'Dann triffst du den Ball mal zu hoch und mal zu tief.', pArms: 'Dann triffst du den Ball mal zu hoch und mal zu tief.',
  pTempo: 'Dann schwankt die Länge deiner Putts.', pWrist: 'Der Ball startet dann leicht neben der Linie.', pLength: 'Dann schwankt die Länge deiner Putts.', pPosture: 'Dann triffst du nicht mehr die Mitte des Putters.',
};
// [Name, Wert, Stufe, grenzwertig]
// Für Kinder (Größe unter 1,50 m eingetragen): derselbe Tipp als Bild oder Spiel, dazu etwas, das schon klappt
const KID = {
  setup: 'Verbeug dich vor dem Ball wie ein Zirkusdirektor.', knees: 'Steh da wie ein Torwart, der gleich den Ball fängt.', stance: 'Stell dich hin wie ein Superheld, beide Füße fest am Boden.',
  turn: 'Zeig dem Ziel beim Ausholen deinen Rücken, als hättest du dort ein Bild auf dem T-Shirt.', leadArm: 'Streck die Arme beim Ausholen weit weg von dir, als wäre ein großer Luftballon dazwischen.', over: 'Hol nur halb so weit aus. Oben sagst du leise „Stopp“, dann geht es los.',
  sway: 'Dreh dich in einem engen Fass: Du darfst den Rand nicht berühren.', reverse: 'Dreh dich wie ein Kreisel, der gerade steht und nicht umkippt.', path: 'Lass die Hände zuerst nach unten plumpsen, wie einen Stein ins Wasser. Dann erst drehst du dich.',
  head: 'Auf deinem Kopf sitzt ein kleiner Vogel. Er soll sitzen bleiben, solange du dich drehst.', posture: 'Dein Po klebt an einer Wand hinter dir, solange du dich drehst.', weight: 'Drück beim Schlagen den Fuß, der dem Ziel näher ist, wie einen Knopf in den Boden.',
  chicken: 'Mach nach dem Schlag beide Arme lang, als wolltest du dem Ball hinterherwinken.', tempo: 'Sprich beim Schwingen mit: „Eis-creme“ beim Ausholen, „weg!“ beim Schlagen.', finish: 'Bleib nach dem Schlag stehen wie eine Statue, dein Bauch schaut zum Ziel.',
  pEyes: 'Schau genau von oben auf den Ball, als würde dir gleich ein Tropfen von der Nase darauf fallen.', pHang: 'Lass die Arme locker hängen wie ein Äffchen.', pPlane: 'Der Schläger ist dein verlängerter Arm.', pStance: 'Stell die Füße so weit auseinander wie deine Hüfte breit ist.',
  pHead: 'Schau weiter auf die Stelle, wo der Ball lag, und zähl leise bis zwei.', pBody: 'Deine Beine sind ein Baumstamm, nur die Arme schaukeln.', pArms: 'Schaukel mit den Schultern wie eine Wippe.', pTempo: 'Lass den Putter schaukeln wie eine Schaukel auf dem Spielplatz.',
  pWrist: 'Tu so, als wären deine Hände eingegipst.', pLength: 'Schaukel nach vorne genauso weit wie nach hinten.', pPosture: 'Bleib klein wie eine Schildkröte, bis der Ball rollt.',
};
// Dasselbe als Spiel in Kindersprache, mit Sternen zum Mitzählen
const PLAY = {
  setup: ['Ohne Schläger: Verbeug dich wie im Zirkus und lass die Arme baumeln.', 'Bleib so stehen und zähl bis drei.', 'Fünfmal. Ist der Rücken gerade wie ein Tisch, gibt es jedes Mal einen Stern.'],
  knees: ['Steh wie ein Torwart, die Knie ganz locker.', 'Ein Erwachsener rollt dir einen Ball zu, du stoppst ihn mit den Händen.', 'Zehn Bälle. Jeder gestoppte Ball gibt einen Stern.'],
  stance: ['Hüpf dreimal auf der Stelle und bleib stehen, wo du landest.', 'So breit ist dein Superhelden-Stand.', 'Schlag fünf Bälle, ohne zu wackeln. Jeder Schlag ohne Wackeln gibt einen Stern.'],
  turn: ['Ohne Schläger: Leg die Hände über Kreuz auf die Schultern.', 'Dreh dich, bis dein Rücken zum Ziel schaut, und wieder zurück.', 'Zehnmal. Sieht ein Erwachsener am Ziel deinen ganzen Rücken, gibt es jedes Mal einen Stern.'],
  leadArm: ['Ohne Schläger: Umarme einen großen Luftballon, den es gar nicht gibt.', 'Dreh dich mit ihm zur Seite, ohne ihn platzen zu lassen.', 'Zehnmal. Bleiben die Arme lang, gibt es jedes Mal einen Stern.'],
  over: ['Hol nur halb aus und sag oben „Stopp“.', 'Schlag dann einen weichen Ball oder einen Pusteball.', 'Zehnmal. Jedes Stopp, bei dem du nicht wackelst, gibt einen Stern.'],
  sway: ['Ohne Schläger: Stell dich mit der Hüfte fast an einen Stuhl.', 'Dreh dich beim Ausholen, ohne den Stuhl anzustoßen.', 'Zehnmal. Jedes Mal ohne Anstoßen gibt einen Stern.'],
  reverse: ['Ohne Schläger: Dreh dich zur Seite wie ein Kreisel, der gerade steht.', 'Heb kurz den Fuß an, der dem Ziel näher ist.', 'Zehnmal. Fällst du nicht um, gibt es jedes Mal einen Stern.'],
  path: ['Ohne Schläger: Halte einen weichen Ball mit beiden Händen und hol aus.', 'Lass die Hände zuerst nach unten plumpsen, dann wirf den Ball zum Ziel.', 'Zehn Würfe. Jeder Wurf Richtung Ziel gibt einen Stern.'],
  head: ['Ohne Schläger: Leg dir ein kleines Kuscheltier oder ein Tuch auf den Kopf.', 'Dreh dich langsam zur Seite und wieder zurück.', 'Zehnmal. Bleibt es liegen, gibt es jedes Mal einen Stern.'],
  posture: ['Ohne Schläger: Stell dich so hin, dass dein Po eine Wand berührt.', 'Dreh dich langsam hin und her. Der Po bleibt kleben.', 'Zehnmal. Jedes Mal ohne Abheben gibt einen Stern.'],
  weight: ['Ohne Schläger: Wirf einen weichen Ball von unten zum Ziel.', 'Mach dabei einen kleinen Schritt nach vorne.', 'Zehn Würfe. Stehst du am Ende auf dem vorderen Fuß, gibt es jedes Mal einen Stern.'],
  chicken: ['Schwing langsam ohne Ball.', 'Bleib nach dem Schwung stehen und wink mit langen Armen zum Ziel.', 'Zehnmal. Jedes Mal mit langen Armen gibt einen Stern.'],
  tempo: ['Schwing ohne Ball und sprich laut „Eis-creme, weg!“', 'Dann mit Ball, genauso laut.', 'Zehn Bälle. Triffst du bei „weg!“, gibt es jedes Mal einen Stern.'],
  finish: ['Schlag einen Ball und werde zur Statue.', 'Zähl bis drei, der Bauch schaut zum Ziel.', 'Zehn Bälle. Jede Statue, die nicht wackelt, gibt einen Stern.'],
  pEyes: ['Stell dich zum Putten hin.', 'Lass einen zweiten Ball von deiner Nase auf den Ball fallen.', 'Zehnmal. Jeder Treffer gibt einen Stern.'],
  pHang: ['Ohne Schläger: Beug dich vor und schüttle die Arme wie ein Äffchen.', 'Dann nimm den Putter genau dort, wo die Hände hängen.', 'Danach fünf Putts. Jeder Putt mit lockeren Armen gibt einen Stern.'],
  pPlane: ['Lass dir den Putter von einem Erwachsenen richtig in die Hände legen.', 'Mal mit dem Putter eine gerade Linie in die Luft.', 'Zehn kurze Putts. Jeder gerade Ball gibt einen Stern.'],
  pStance: ['Stell die Füße so weit auseinander, wie deine Hüfte breit ist.', 'Putte fünf Bälle, ohne die Füße zu bewegen.', 'Jeder Putt mit ruhigen Füßen gibt einen Stern.'],
  pHead: ['Leg eine Münze unter den Ball.', 'Putte und schau weiter auf die Münze. Zähl bis zwei.', 'Zehn Putts. Sagst du danach richtig, ob Kopf oder Zahl oben lag, gibt es jedes Mal einen Stern.'],
  pBody: ['Klemm ein kleines Kuscheltier zwischen die Knie.', 'Putte, ohne dass es herunterfällt.', 'Zehn Putts. Bleibt es oben, gibt es jedes Mal einen Stern.'],
  pArms: ['Leg die Handflächen aneinander und schaukel mit den Schultern wie eine Wippe.', 'Dann dasselbe mit dem Putter.', 'Zehn kurze Putts. Jeder Ball durch ein Tor aus zwei Bechern gibt einen Stern.'],
  pTempo: ['Sag „hin und her“ und schaukel den Putter dazu.', 'Dann mit Ball, genauso ruhig.', 'Zehn Putts. Leg dazu ein Seil als Kreis hin, so groß wie ein Hula-Hoop-Reifen und drei große Schritte weg. Bleibt der Ball darin liegen, gibt es jedes Mal einen Stern.'],
  pWrist: ['Schieb den Ball mit dem Putter an, ohne auszuholen.', 'Die Hände sind dabei steif wie im Gips.', 'Zehn Bälle durch ein Tor aus zwei Bechern. Jedes Tor gibt einen Stern.'],
  pLength: ['Stell je einen Becher gleich weit hinter und vor den Ball, etwas neben die Linie.', 'Schaukel den Putter von Becher zu Becher.', 'Zehnmal. Kommst du vorne genauso weit wie hinten, gibt es jedes Mal einen Stern.'],
  pPosture: ['Mach dich klein wie eine Schildkröte.', 'Putte und bleib so klein, bis der Ball liegt.', 'Zehn Putts. Bist du klein geblieben, gibt es jedes Mal einen Stern.'],
};
// Ein zweites Spiel zum selben Punkt, für Abwechslung
const PLAY2 = {
  turn: ['Ohne Schläger: Stell dich hin wie am Ball. Ein Erwachsener steht hinter dir und hält eine Hand hoch.', 'Dreh dich beim Ausholen so weit, dass du die Hand abklatschen kannst.', 'Zehnmal. Jeder Klatscher gibt einen Stern.'],
  leadArm: ['Ohne Schläger: Halte einen großen, leichten Ball mit beiden langen Armen vor dir.', 'Dreh dich zur Seite und gib ihn einem Erwachsenen, der neben dir steht.', 'Zehnmal. Jede Übergabe mit langen Armen gibt einen Stern.'],
  over: ['Ohne Ball: Hol aus wie in Zeitlupe.', 'Sagt ein Erwachsener „Freeze“, frierst du sofort ein.', 'Zehnmal. Zeigt der Schläger beim Einfrieren noch nach oben, gibt es jedes Mal einen Stern.'],
  path: ['Ohne Schläger: Leg ein Handtuch vor deine Füße.', 'Hol mit einem weichen Ball aus und wirf ihn von oben herunter auf das Handtuch.', 'Zehn Würfe. Jeder Treffer auf dem Handtuch gibt einen Stern.'],
  head: ['Ohne Schläger: Stell dich so in die Sonne, dass du deinen Schatten siehst, und leg etwas auf den Schatten von deinem Kopf.', 'Dreh dich hin und her.', 'Zehnmal. Bleibt der Kopfschatten dort liegen, gibt es jedes Mal einen Stern.'],
  posture: ['Ohne Schläger: Setz dich fast auf einen Stuhl, nur der Po tippt ihn an.', 'Dreh dich langsam hin und her und tipp den Stuhl weiter an.', 'Zehnmal. Jedes Mal ohne Aufstehen gibt einen Stern.'],
  weight: ['Ohne Schläger: Steh auf beiden Füßen und dreh dich zum Ziel.', 'Heb dann den hinteren Fuß hoch wie ein Flamingo.', 'Zehnmal. Stehst du zwei Sekunden still, gibt es jedes Mal einen Stern.'],
  finish: ['Ohne Ball: Schwing und halt am Ende den Schläger über die Schulter.', 'Ein Erwachsener tut so, als würde er ein Foto machen.', 'Zehn Fotos. Jedes Foto, auf dem du nicht wackelst, gibt einen Stern.'],
  tempo: ['Ohne Ball: Summ beim Ausholen einen langen Ton und beim Schlagen einen kurzen.', 'Ein Erwachsener hört zu.', 'Zehnmal. Klingt es wieder genauso, gibt es jedes Mal einen Stern.'],
  pTempo: ['Zwei Erwachsene oder Kinder klatschen langsam: klatsch, klatsch.', 'Beim ersten Klatscher bist du hinten, beim zweiten triffst du den Ball.', 'Zehn Putts. Jeder Putt im Takt gibt einen Stern.'],
  pHead: ['Putte mit geschlossenen Augen einen ganz kurzen Putt.', 'Sag „drin“ oder „daneben“, bevor du schaust.', 'Zehn Putts. Jedes Mal richtig geraten gibt einen Stern.'],
};
// Und ein drittes, wo es sich anbietet
const PLAY3 = {
  turn: ['Ohne Schläger: Halte ein Kissen mit beiden Armen vor dem Bauch.', 'Dreh dich so weit zur Seite, dass du das Kissen hinter dich auf ein Sofa legen könntest.', 'Zehnmal. Jedes Mal mit festen Füßen gibt einen Stern.'],
  head: ['Ohne Schläger: Stell dich vor einen Spiegel und schau dir in die Augen.', 'Dreh dich hin und her und schau dabei weiter hin.', 'Zehnmal. Verlierst du deine Augen nicht, gibt es jedes Mal einen Stern.'],
  posture: ['Ohne Schläger: Ein Erwachsener hält seine flache Hand ein kleines Stück über deinen Kopf.', 'Dreh dich langsam hin und her und stoß nicht an die Hand.', 'Zehnmal. Jedes Mal ohne Anstoßen gibt einen Stern.'],
  finish: ['Ohne Ball: Schwing und bleib am Ende stehen.', 'Ein Erwachsener steht am Ziel und winkt. Wink mit einer Hand zurück.', 'Zehnmal. Jedes Winken ohne Wackeln gibt einen Stern.'],
  pTempo: ['Sing beim Putten leise ein langsames Lied.', 'Schwing den Putter im Takt dazu.', 'Zehn Putts. Jeder Putt im Takt gibt einen Stern.'],
};
// Der Satz zum Vorlesen für das zweite und dritte Spiel
const SAY = {
  turn2: 'Dreh dich so weit herum, dass du hinter dir eine Hand abklatschen kannst.', leadArm2: 'Halte den großen Ball weit weg von dir und bring ihn mit langen Armen zur Seite.', over2: 'Schwing in Zeitlupe und frier sofort ein, wenn jemand „Freeze“ sagt.', path2: 'Wirf den Ball von oben herunter auf das Handtuch vor deinen Füßen.',
  head2: 'Dein Schatten darf mit dem Kopf nicht weglaufen, wenn du dich drehst.', posture2: 'Dein Po tippt die ganze Zeit den Stuhl an, während du dich drehst.', weight2: 'Dreh dich zum Ziel und steh dann auf einem Bein wie ein Flamingo.', finish2: 'Schwing und halt still, bis das Foto fertig ist.', tempo2: 'Summ beim Ausholen einen langen Ton und beim Schlagen einen kurzen.',
  pTempo2: 'Hör auf das Klatschen: Beim ersten Mal bist du hinten, beim zweiten triffst du den Ball.', pHead2: 'Mach die Augen zu, putte und rate: drin oder daneben?',
  turn3: 'Dreh dich mit dem Kissen so weit, als wolltest du es hinter dich legen.', head3: 'Schau dir im Spiegel in die Augen, auch wenn du dich drehst.', posture3: 'Bleib unter der Hand über deinem Kopf, während du dich drehst.', finish3: 'Schwing, bleib stehen und wink dem Menschen am Ziel zu.', pTempo3: 'Sing ein langsames Lied und lass den Putter mitschwingen.',
};
const gameNow = new Map(), saysNow = {}; // welches Spiel gerade offen ist, je Person und Punkt
const PRAISE = { finish: 'Du drehst dich am Ende richtig weit zum Ziel.', turn: 'Du drehst dich beim Ausholen richtig weit auf.', head: 'Dein Kopf bleibt schön ruhig.', stance: 'Du stehst gut und fest da.', weight: 'Du gehst beim Schlagen gut nach vorne mit.', posture: 'Du bleibst beim Schlagen schön unten.', leadArm: 'Dein Arm bleibt beim Ausholen schön lang.', setup: 'Du stehst gut am Ball.', knees: 'Deine Knie sind locker, so wie es sein soll.', tempo: 'Du schwingst mit gutem Tempo.', pHead: 'Dein Kopf bleibt schön ruhig.', pBody: 'Du stehst beim Putten ganz ruhig.', pTempo: 'Du puttest mit gutem Tempo.', pPosture: 'Du bleibst beim Putten schön unten.', pEyes: 'Du schaust gut auf den Ball.' };
const isKid = (m) => m.tall > 0 && m.tall < 150;
// Sterne zum Mitzählen, der Rekord bleibt je Kind und Spiel gespeichert. Der Stand hält, solange die Seite offen ist
const stars = new Map();
const records = () => { try { return JSON.parse(localStorage.getItem('golf-punkte')) ?? {}; } catch { return {}; } };
function score(who, id, next, max = 10) {
  const key = `${who}|${id}`, say = el('b', {});
  let n = stars.get(key) ?? 0, old = Math.min(max, records()[key] ?? 0);
  const draw = () => { stars.set(key, n); say.textContent = `${n} von ${max} Sternen${n >= max ? ', alle geschafft!' : old ? (n > old ? ', neuer Rekord!' : `, Rekord: ${old}`) : ''}`; more.disabled = n >= max; };
  const more = el('button', { textContent: '+ 1 Stern', onclick: () => { n = Math.min(max, n + 1); if (n > (records()[key] ?? 0)) try { localStorage.setItem('golf-punkte', JSON.stringify({ ...records(), [key]: n })); } catch (e) { console.error(e); } draw(); } });
  draw();
  return el('div', { className: 'score' }, say, el('div', { className: 'chips' },
    more,
    el('button', { textContent: 'Neue Runde', onclick: () => { n = 0; old = Math.min(max, records()[key] ?? 0); draw(); } }), ...(next ? [el('button', { textContent: 'Anderes Spiel', onclick: next })] : [])));
}
function kidBox(m, A, f) {
  if (!isKid(m)) return [];
  f ??= { id: m.kind === 'putt' ? 'pTempo' : 'finish' }; // ohne Fehler gibt es trotzdem ein Spiel
  const well = Object.keys(PRAISE).find((id) => id !== f.id && A.good.some((g) => g.id === id && !g.near));
  if (!well && !KID[f?.id]) return [];
  // Gibt es einen Punkt zum Üben, passt jedes Spiel dazu. Zu anderen Punkten kommt man danach, das steht dann dabei
  const ids = [...new Set([f.id, ...(A.fix.length ? A.fix.map((q) => q.id) : m.kind === 'putt' ? ['pTempo', 'pHead', 'pArms'] : ['finish', 'head', 'tempo'])])].filter((id) => PLAY[id] && KID[id]), games = ids.flatMap((id) => [[id, PLAY[id], id], ...(PLAY2[id] ? [[id, PLAY2[id], `${id}2`]] : []), ...(PLAY3[id] ? [[id, PLAY3[id], `${id}3`]] : [])]), slot = `${golfer(current)}|${f.id}`;
  const game = el('div', {}), say = (k) => SAY[games[k][2]] ?? KID[games[k][0]], show = (k) => { gameNow.set(slot, k); saysNow[games[k][0]] = say(k); const stop = document.querySelector('#notes .kidStop p'); if (stop && games[k][0] === f.id) stop.textContent = say(k); game.replaceChildren(el('p', { textContent: `„${[well ? PRAISE[well] : '', `${well ? 'Und jetzt ein Spiel: ' : ''}${say(k)}`].filter(Boolean).join(' ')}“` }), el('b', { textContent: 'So spielt ihr das' }), el('ol', {}, ...games[k][1].map((t) => el('li', { textContent: t }))),
    score(golfer(current), games[k][2], games.length > 1 ? () => show((k + 1) % games.length) : null, /fünf (Bälle|Putts)|Fünfmal/.test(games[k][1].join(' ')) ? 5 : 10), el('p', { className: 'soft', textContent: 'Ein paar Minuten reichen, und nur solange es Spaß macht.' })); };
  if (games.length) show(Math.min(gameNow.get(slot) ?? 0, games.length - 1));
  return [el('div', { className: 'sum kid' }, el('b', { textContent: `Für ${golfer(current) || 'dein Kind'} zum Vorlesen` }), game, el('p', { className: 'soft', textContent: 'Schwingt dein Kind einen Schläger, bleibt ringsum mindestens vier Meter Platz, auch zu dir.' }))];
}
// Beim Tempo steht dahinter noch, wie genau es in genau diesem Schwung gemessen ist
const tolOf = (q) => (q.name === 'Tempo' && +(q.goal?.match(/±([\d,]+)/)?.[1].replace(',', '.') ?? 0) ? [+q.goal.match(/±([\d,]+)/)[1].replace(',', '.')] : []);
const factsOf = ({ A }) => [...A.fix.map((f) => [f.name, f.value, f.level, 0, ...tolOf(f)]), ...A.good.map((g) => [g.name, g.value, 0, g.near ? 1 : 0, ...tolOf(g)])];
// Richtwert in einem Satz, dazu die Reserve bei schräger Kamera und ab wann ein Wert grenzwertig heißt
const limits = (q) => (q ? aim(q.goal) + ((r) => (r ? ` (davon ${r} cm Reserve, weil die Kamera schräg stand)` : ''))(q.goal?.match(/etwa (\d+) cm Reserve/)?.[1]) + (q.edge && !/grenzwertig/.test(aim(q.goal)) ? `. Grenzwertig ${q.edge}` : '') + (q.tol ? `. ${q.tol}` : '') : '');
const goalsOf = ({ A }) => Object.fromEntries([...A.fix, ...A.good].map((q) => [q.name, limits(q)]));
async function keep(c, early = false) {
  if (c.demo) return;
  const open = !early && $('reader').videoWidth && $('reader').dataset.url === c.url;
  if (!open && !early && (c.parked || !c.saved)) { // unlesbare Datei
    if (c.parked) { c.parked = c.saved = false; await store.remove(c).catch((e) => console.error(e)); }
    return;
  }
  c.parked = false;
  try {
    if (open) c.thumb = await preview(c).catch(() => c.thumb ?? null);
    const S = c.S, record = {
      id: c.id, src: c.src ?? c.id, nr: c.nr, group: c.group, added: c.added, order: c.order, name: c.name ?? '', note: c.note ?? '', fileName: c.fileName ?? c.file.name, pick: c.pick ?? null, state: c.state, size: c.file.size, thumb: c.thumb, opts: c.opts, range: c.range, swings: c.swings, error: c.error,
      result: S && { raw: S.raw, slow: S.slow, model: MODEL, moves: S.solver.arms.pack(), view: S.m.view, tilt: Math.round(S.m.offAxis), practice: S.m.ball?.state === 'stays', partial: Boolean(S.m.stroke?.guessed), titles: [...S.A.fix].sort((a, b) => rankOf(b) - rankOf(a)).map((f) => f.title), facts: factsOf(S), goals: goalsOf(S) },
    };
    await (c.saved ? store.update(record) : store.add(record, c.file));
    syncBest(c);
    c.saved = true; c.full = false; c.stored = Boolean(S);
  } catch (e) { console.error(e); c.full = true; }
}

const when = (t) => {
  const d = new Date(t), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5), time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  return days === 0 ? `Heute, ${time}` : days === 1 ? `Gestern, ${time}` : `${d.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}, ${time}`;
};
const megas = (b) => `${b < 1e7 ? (b / 1e6).toFixed(1).replace('.', ',') : Math.round(b / 1e6)} MB`;

const picture = (src, width, height) => el('img', { src: src || 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', alt: '', width, height }); // ohne Bild eine leere Fläche statt eines Fehlersymbols
let only = 'all'; // Filter der Liste
let gone = null; // zuletzt entfernt, bis die Seite geschlossen oder das nächste Video entfernt wird
async function drawSaved() {
  $('undo').hidden = !gone;
  if (gone) $('undo').replaceChildren(el('span', { textContent: `„${gone.title}“ ist entfernt.` }), el('button', { textContent: 'Rückgängig', onclick: async (e) => {
    e.currentTarget.disabled = true;
    const { r, file } = gone; gone = null;
    try { await store.add(r, file); } catch (err) { console.error(err); alert(`Das Zurückholen hat nicht geklappt: ${err.message}`); }
    drawSaved();
  } }));
  let list = [];
  try { list = await store.all(); } catch (e) { console.error(e); }
  const files = new Map(list.map((r) => [r.src ?? r.id, r.size])), putts = list.filter(isPutt).length, mixed = putts && putts < list.length;
  if (!mixed) only = 'all';
  $('saved').hidden = !list.length;
  $('savedInfo').textContent = `Belegt ${megas([...files.values()].reduce((s, n) => s + n, 0))} auf diesem Gerät. Beim Entfernen bleibt das Original in deiner Fotos-App.`;
  $('filter').hidden = !mixed;
  $('filter').replaceChildren(...[['all', 'Alle'], ['swing', 'Schwünge'], ['putt', 'Putts']].map(([k, t]) => { const b = el('button', { textContent: t, onclick: () => { only = k; drawSaved(); } }); b.setAttribute('aria-pressed', only === k); return b; }));
  const groups = new Map(), easier = (s) => s.toLowerCase().replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('ß', 'ss'), word = easier($('find').value.trim());
  $('find').hidden = list.length < 2 && !word;
  const fits = (r) => !word || easier([r.name, r.note, golfer(r), clubName(r), title(r), when(r.added), ...(r.result?.titles ?? [])].join(' ')).includes(word);
  for (const r of list) if ((only === 'all' || isPutt(r) === (only === 'putt')) && fits(r)) groups.set(r.group, [...(groups.get(r.group) ?? []), r]);
  $('savedList').replaceChildren(...(groups.size ? [] : [el('p', { textContent: `Nichts gefunden zu „${$('find').value.trim()}“.` })]), ...[...groups.values()].flatMap((g) => [
    el('h3', { className: 'groupHead' }, when(g[0].added), ...(g.length > 1 ? [el('small', { textContent: `${g.length} zusammen, öffnen sich gemeinsam` })] : [])),
    el('ul', { className: `saved${g.length > 1 ? ' together' : ''}` }, ...g.sort((x, y) => x.added - y.added || x.order - y.order).map((r) => savedItem(r, list.some((q) => golfer(q)))))]));
}

$('find').oninput = () => drawSaved();

function savedItem(r, mixed) {
  const n = r.result?.titles.length, points = n === 0 ? (r.result.partial ? 'nur zum Teil zu beurteilen' : 'keine Fehler') : n === 1 ? '1 Punkt' : `${n} Punkte`;
  const what = `${r.nr ? `Video ${r.nr}: ` : ''}${golfer(r) ? `${golfer(r)}, ` : mixed ? 'Du, ' : ''}${artOf(r)}${r.pick != null && r.swings?.length > 1 && !isPutt(r) ? `${clubName(r) ? ', Schwung' : ''} ${r.pick + 1} von ${r.swings.length}` : ''}${r.result ? `, ${SHORT[r.result.view]}` : ''}${r.result?.practice ? ', Probe' : ''}`;
  const star = Object.values(bests()).some((q) => q.id === r.id);
  const title = r.name || what, state = r.result ? points + (star ? `, ${golfer(r) ? 'Bester' : 'dein'} ${isPutt(r) ? (golfer(r) ? 'Putt' : 'Bestputt') : golfer(r) ? 'Schwung' : 'Bestschwung'}${golfer(r) ? ` von ${golfer(r)}` : ''}` : '') : r.state === 'pick' ? 'Mehrere Schwünge: antippen und einen wählen' : r.state === 'wait' || r.state === 'busy' ? 'Auswertung wurde unterbrochen: antippen, dann beginnt sie neu' : `Nicht ausgewertet: antippen und den ${isPutt(r) ? 'Putt' : 'Schwung'} selbst einstellen`;
  const go = el('button', { className: 'openSaved', onclick: () => reopen(r, go) }, picture(r.thumb, 60, 80),
    el('span', {}, el('b', { textContent: title }), el('small', { className: 'date', textContent: r.name ? `${what}: ${state}` : state }), ...(r.note ? [el('small', { className: 'noteText', textContent: `„${r.note}“` })] : []), ...(n ? [el('small', { textContent: r.result.titles.join('. ') })] : [])));
  const del = el('button', { className: 'del', textContent: 'Entfernen', onclick: async () => {
    if (!await ask('Video entfernen?', `„${title}“ verschwindet aus dieser App. Das Original in deiner Fotos-App bleibt.`, [['Ja, entfernen', 'ok'], ['Nein, behalten', '']])) return;
    del.disabled = true;
    try {
      const file = await store.video(r).catch(() => null);
      await store.remove(r);
      gone = file && { r, file, title };
    } catch (e) { console.error(e); alert(`Das Video lässt sich nicht entfernen: ${e.message}`); }
    drawSaved();
  } });
  del.setAttribute('aria-label', `Entfernen: ${title}, ${when(r.added)}`);
  const pen = el('button', { className: 'del', textContent: r.name ? 'Umbenennen' : 'Benennen', onclick: async () => { const said = await askName(r); if (said) { await store.update({ ...r, ...said }); drawSaved(); } } });
  pen.setAttribute('aria-label', `${pen.textContent}: ${title}, ${when(r.added)}`);
  return el('li', {}, go, el('div', { className: 'acts' }, pen, del));
}

// Gespeicherten Eintrag wieder zu einem Video mit Ergebnis machen
async function revive(x, url) {
  const file = await store.video(x), q = x.result;
  if (!file) return null;
  const c = { ...x, src: x.src ?? x.id, file, saved: true, stored: Boolean(q), times: {}, url: url ?? URL.createObjectURL(file), state: q ? 'done' : ['pick', 'wait'].includes(x.state) ? x.state : x.state === 'busy' ? 'wait' : 'fail', S: null };
  // Ältere Einträge kennen die Nummer des Schwungs noch nicht
  if (c.pick == null && c.range && c.swings?.length > 1) { const i = c.swings.findIndex((s) => { const t = s.at ?? s.a ?? s.up; return t >= c.range[0] && t <= c.range[1]; }); c.pick = i < 0 ? null : i; }
  if (q) {
    c.S = await build(q.raw, x.opts, null, q.slow, q.model === MODEL ? q.moves : null);
    // Hat eine neuere Fassung der App anders geurteilt, zieht die Liste nach
    const result = { ...q, view: c.S.m.view, tilt: Math.round(c.S.m.offAxis), practice: c.S.m.ball?.state === 'stays', partial: Boolean(c.S.m.stroke?.guessed), titles: [...c.S.A.fix].sort((a, b) => rankOf(b) - rankOf(a)).map((f) => f.title), facts: factsOf(c.S), goals: goalsOf(c.S) };
    if (JSON.stringify([q.titles, q.facts, q.practice, q.goals]) !== JSON.stringify([result.titles, result.facts, result.practice, result.goals])) await store.all().then((l) => store.update({ ...x, ...l.find((r) => r.id === x.id), result })).catch((e) => console.error(e)); // inzwischen kann ein Name dazugekommen sein
  }
  return c;
}

// Ein gemerktes Video öffnen, zusammen mit denen, die mit ihm ausgewählt wurden
// Ein gemerktes Video zu den offenen dazulegen
async function addOld(r) {
  const src = (x) => x.src ?? x.id, open = clips.find((c) => c.id === r.id);
  if (open) return select(open);
  try {
    for (const x of (await store.all()).filter((q) => src(q) === src(r)).sort((a, b) => a.order - b.order)) if (!clips.some((c) => c.id === x.id)) { const c = await revive(x, clips.find((q) => src(q) === src(x))?.url); if (c) clips.push(c); }
    const c = clips.find((q) => q.id === r.id);
    if (!c) throw new Error('Die Videodatei fehlt.');
    if (clips.some((q) => q.state === 'wait')) return await work();
    await select(c);
  } catch (e) { console.error(e); await ask('Das hat nicht geklappt', e instanceof SwingError ? e.message : `Das Video lässt sich nicht öffnen: ${e.message}`, [['Verstanden', 'ok']]); }
}
async function reopen(r, button) {
  if (clips.length) return;
  const label = button?.querySelector('.date') ?? el('i'), old = label.textContent;
  label.textContent = 'Wird geöffnet …';
  try {
    await breathe();
    const group = (await store.all()).filter((x) => x.group === r.group).sort((a, b) => a.added - b.added || a.order - b.order), made = [];
    for (const x of group) { const c = await revive(x, made.find((q) => q.src === (x.src ?? x.id))?.url); if (c) made.push(c); }
    if (!made.length) throw new Error('Die Videodatei fehlt.');
    clips = made;
    if (made.some((c) => c.state === 'wait')) return await work();
    await select(made.find((c) => c.id === r.id) ?? made[0]);
  } catch (e) { console.error(e); clips = []; label.textContent = old; alert(e instanceof SwingError ? e.message : `Das Video lässt sich nicht öffnen: ${e.message}`); }
}

$('file').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; addFiles(f); };
const drop = $('drop');
addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
addEventListener('dragleave', () => drop.classList.remove('over'));
addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if ($('work').hidden) addFiles(e.dataTransfer.files); });
$('cancel').onclick = () => {
  abort?.abort();
  clips.filter((c) => c.state === 'wait' || c.state === 'busy').forEach((c) => { goBack(c); c.state = c.S ? 'done' : 'fail'; c.halted = !c.S; c.error = c.S ? null : 'Die Auswertung wurde abgebrochen.'; });
  const c = clips.find((x) => x.S) ?? clips.find((x) => x.saved);
  if (c) select(c); else reset();
};
// Nach einem Abbruch geht es genauso weiter wie beim ersten Mal, mit der Suche nach allen Schwüngen
$('retry').onclick = () => { const c = current; if (c.pick == null) c.range = null; c.halted = false; c.error = null; c.state = 'wait'; work(); };
$('again').onclick = async () => { reset(); await drawSaved(); if (!$('saved').hidden && !$('start').hidden) $('saved').scrollIntoView({ block: 'start' }); };

// ---------- Mehrere Schwünge in einem Video ----------
function choose(c) {
  current = c; show('pick');
  $('pickTitle').textContent = `In diesem Video sind ${c.swings.length} Schwünge`;
  $('pickText').textContent = 'Meist ist der letzte der echte Schlag, davor sind es oft Probeschwünge. Welchen willst du dir ansehen? Die anderen kannst du später noch auswerten und vergleichen.';
  const take = (list) => {
    const [first, ...rest] = list, s = c.swings[first];
    c.pick = first; c.range = [s.start, s.end]; c.state = 'wait'; c.error = null;
    rest.forEach((i) => { const n = sibling(c, i); n.opts.club = clubs[i]; });
    c.opts.club = clubs[first];
    work();
  };
  // In einem Video können verschiedene Schläger vorkommen
  const clubs = c.swings.map(() => c.opts.club), withClub = (i, b) => (isPutt(c) ? b : el('div', { className: 'pickOne' }, b, el('label', {}, 'Schläger', (() => {
    const s = el('select', { onchange: () => { clubs[i] = s.value || undefined; } }, ...[...$('club').options].map((o) => el('option', { value: o.value, textContent: o.textContent })));
    s.value = clubs[i] ?? ''; s.setAttribute('aria-label', `Schläger bei Schwung ${i + 1}`); return s;
  })())));
  $('pickList').replaceChildren(...c.swings.map((s, i) => withClub(i, el('button', { onclick: () => take([i]) }, picture(s.img, 120, 160),
    el('b', { textContent: `Schwung ${i + 1}` }), el('small', { textContent: `bei ${secs1(s.at)}${i === c.swings.length - 1 ? ', der letzte' : ''}` })))));
  $('pickAll').onclick = () => take(c.swings.map((_, i) => i));
  $('pickOwn').onclick = () => adjust(c);
}

// Nach einem misslungenen oder abgebrochenen Versuch zum alten Ergebnis zurück
function goBack(c) {
  if (!c.prev) return;
  Object.assign(c, c.prev, { prev: null, state: 'done', error: null });
}

// ---------- Ausschnitt von Hand ----------
async function adjust(c) {
  current = c; show('prep');
  const v = $('prepVideo'), err = (t) => { $('error').textContent = t ?? ''; $('error').hidden = !t; };
  err(c.error); $('retry').hidden = !(c.halted && c.state === 'fail'); $('go').disabled = true; $('prep').classList.remove('unreadable');
  for (const k of ['view', 'hand', 'slow']) $(k).value = c.opts[k] ?? 'auto';
  $('art').value = c.opts.kind ?? 'swing'; $('club').value = c.opts.club ?? ''; prepTexts();
  $('prepBack').hidden = $('goHint').hidden = !(c.S || c.prev); $('prepDel').hidden = Boolean(c.S || c.prev);
  try {
    await loadVideo(v, c.url);
    if (current !== c) return;
    const d = v.duration;
    if (!Number.isFinite(d)) throw new SwingError('Die Länge des Videos ist nicht lesbar. Speichere es als MP4 und versuche es noch einmal.');
    $('from').max = $('to').max = d;
    $('from').value = c.range?.[0] ?? 0; $('to').value = c.range?.[1] ?? d;
    for (const k of ['from', 'to']) $(k).dataset.was = $(k).value;
    $('swings').hidden = c.swings.length < 2;
    $('swings').replaceChildren(...c.swings.map((s, i) => el('button', { textContent: `${piece(c)} ${i + 1} bei ${secs1(s.at ?? s.up)}`, onclick: () => { $('from').value = s.start; $('to').value = s.end; syncRange('from'); } })));
    syncRange('from');
    $('go').disabled = false;
  } catch (e) { if (current === c) { err(e.message); $('prep').classList.add('unreadable'); } }
}
function syncRange(which) {
  const f = $('from'), t = $('to');
  if (+t.value - +f.value < 0.5) { if (which === 'from') t.value = +f.value + 0.5; else f.value = +t.value - 0.5; }
  $('fromOut').textContent = secs(+f.value);
  $('toOut').textContent = secs(+t.value);
  if (which) $('prepVideo').currentTime = Math.min(+$(which).value, $('prepVideo').duration - 0.05);
}
function prepTexts() {
  const p = $('art').value === 'putt';
  $('clubLabel').hidden = p;
  $('prepTitle').textContent = p ? 'Welcher Teil ist der Putt?' : 'Welcher Teil ist der Schwung?';
  $('prepText').textContent = p ? 'Beginne, wenn du ruhig am Ball stehst, und ende, wenn der Putter ausgependelt ist. Ist mehr als ein Putt zu sehen, wähle nur einen.' : 'Beginne kurz vor dem Rückschwung und ende im Finish. Ist mehr als ein Schwung zu sehen, wähle nur einen.';
  $('go').textContent = p ? 'Putt analysieren' : 'Schwung analysieren';
}
$('art').onchange = () => { prepTexts(); $('error').hidden = true; };
$('prepBack').onclick = () => { const c = current; if (!c.S) goBack(c); select(c); };
$('prepDel').onclick = async () => {
  const c = current, name = nameOf(c);
  if (!await ask('Video entfernen?', `„${name}“ verschwindet aus dieser App. Das Original in deiner Fotos-App bleibt.`, [['Entfernen', 'ok'], ['Behalten', '']])) return;
  if (c.saved) await store.remove(c).catch((e) => console.error(e));
  clips = clips.filter((x) => x !== c);
  if (!clips.some((x) => x.url === c.url)) URL.revokeObjectURL(c.url);
  if (clips.length) select(clips.find((x) => x.S) ?? clips[0]); else reset();
};
$('from').oninput = () => syncRange('from');
$('to').oninput = () => syncRange('to');
$('go').onclick = () => {
  let c = current;
  setKind($('art').value); // das nächste Video ist meist von derselben Art
  const same = ['from', 'to'].every((k) => $(k).dataset.was === $(k).value);
  // Ein anderer Schwung aus demselben Video bekommt seinen eigenen Eintrag. Name und Ergebnis des bisherigen bleiben.
  const hit = c.swings.findIndex((s) => (s.at ?? s.up) >= +$('from').value && (s.at ?? s.up) <= +$('to').value);
  if (c.S && !same && hit >= 0 && c.pick != null && hit !== c.pick && $('art').value === (c.opts.kind ?? 'swing')) current = c = twinOf(c, hit) ?? sibling(c, hit);
  if (c.S) c.prev = { S: c.S, opts: c.opts, range: c.range, swings: c.swings, pick: c.pick };
  // Nur die Art umgestellt: dann soll das Programm die Stelle selbst neu suchen
  c.range = same && $('art').value !== (c.opts.kind ?? 'swing') ? null : [+$('from').value, +$('to').value];
  c.opts = { player: golfer(c), tall: c.opts?.tall ?? 0, kind: $('art').value, club: $('art').value === 'putt' ? '' : $('club').value, view: $('view').value, hand: $('hand').value, slow: $('slow').value };
  // Zu welchem gefundenen Schwung gehört der neue Ausschnitt?
  const i = c.range ? c.swings.findIndex((s) => (s.at ?? s.up) >= c.range[0] && (s.at ?? s.up) <= c.range[1]) : -1;
  if (!same) c.pick = i < 0 ? null : i;
  if (!c.range) { c.swings = []; c.pick = null; }
  if (c.halted && same && c.pick == null) { c.range = null; c.swings = []; } // unverändert nach einem Abbruch: wieder selbst suchen
  c.S = null; c.switched = false; c.halted = false; c.state = 'wait';
  work();
};

if ($('demo')) $('demo').onclick = async () => {
  const b = $('demo'), label = b.textContent;
  b.disabled = true; b.textContent = 'Beispiel wird geladen …';
  const times = {}; let from = performance.now();
  try {
    const [blob, raw] = await Promise.all([
      fetch('./demo/beispiel.mp4').then((r) => { if (!r.ok) throw new Error('Beispielvideo fehlt'); return r.blob(); }),
      fetch('./demo/beispiel.pose.json').then((r) => { if (!r.ok) throw new Error('Beispieldaten fehlen'); return r.json(); })]);
    times.load = performance.now() - from; from = performance.now();
    b.textContent = '3D-Modell wird berechnet …';
    await breathe();
    const known = await store.cached('demo').catch(() => null), made = await build(raw, {}, 'Beispiel', 1, known?.model === MODEL ? known.moves : null);
    if (known?.model !== MODEL) store.cache({ id: 'demo', model: MODEL, moves: made.solver.arms.pack() }).catch(() => {});
    times.model = performance.now() - from;
    const c = { demo: true, times, url: URL.createObjectURL(blob), opts: {}, swings: [], state: 'done', S: made };
    clips = [c];
    await select(c);
  } catch (e) { console.error(e); alert(`Das Beispiel lässt sich nicht öffnen: ${e.message}`); } finally { b.disabled = false; b.textContent = label; }
};

// ---------- Ergebnis ----------
// Messung, Fehlersuche und 3D-Bewegung. Zeiten sind echte Zeit, eine Zeitlupe ist herausgerechnet.
const MARKS = [['begin', 'Beginn', 'Beginn'], ['top', 'Höchster Punkt', 'Umkehrpunkt'], ['hit', 'Treffmoment', 'Treffmoment'], ['end', 'Finish', 'Ende']]; // von Hand setzbare Stellen: Name beim Schwung, Name beim Putt
async function build(source, opts, name, slow, moves) {
  let raw = source;
  raw = realTime(raw, slow);
  const keep = opts.begin == null && opts.auto && (opts.top != null || opts.hit != null) ? opts.auto.begin / slow : undefined;
  const m = buildMotion(raw, { ...opts, keep, ...Object.fromEntries(MARKS.map(([k]) => [k, opts[k] == null ? undefined : opts[k] / slow])) }), body = await loadBody(), swing = completeSwing(Object.assign(m, { club: m.kind === 'putt' ? '' : opts.club ?? '' }), raw);
  m.slow = slow; m.tall = opts.tall || 0;
  if (opts.real && m.ball?.state === 'stays') m.ball.state = 'none'; // die Person hat gesagt: Das war ein echter Schlag
  const A = m.kind === 'putt' ? analysePutt(m, swing) : analyse(m), solver = new Solver(m, swing, body, moves);
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = m.ph.start; i <= m.ph.finish; i++) for (const q of m.img[i]) {
    box[0] = Math.min(box[0], q[0]); box[1] = Math.min(box[1], q[1]); box[2] = Math.max(box[2], q[0]); box[3] = Math.max(box[3], q[1]);
  }
  // Für die Anzeige gehört auch der Schläger ins Bild
  const view = box.slice(), pad = m.torsoPx * 0.3;
  // Nach dem Putt richtet man sich auf: Auch dann bleibt der Kopf im Bild
  if (m.kind === 'putt') for (let i = 0; i < m.n; i++) for (let j = 0; j < 11; j++) view[1] = Math.min(view[1], m.img[i][j][1]);
  let seen = 0;
  // Beim Ansprechen und Treffen gehört der Schlägerkopf mit dem Ball immer dazu, auch wenn der Schaft nur schwach zu sehen ist
  for (let i = m.ph.start; i <= m.ph.finish; i++) if (swing.clubConf[i] >= 0.6 || i === m.ph.start || i === m.ph.impact) { if (swing.clubConf[i] >= 0.6) seen++; const [h, tip] = clubLine({ m, swing, solver }, i), far = i === m.ph.start ? 1.2 : 1, e = [0, 1].map((k) => h[k] + (tip[k] - h[k]) * far); view[0] = Math.min(view[0], e[0]); view[1] = Math.min(view[1], e[1]); view[2] = Math.max(view[2], e[0]); view[3] = Math.max(view[3], e[1]); }
  const more = seen > 5 ? 0.35 : 1.1;
  view[0] -= pad * (0.4 + more); view[2] += pad * (0.4 + more); view[1] -= pad * (m.kind === 'putt' ? 1.4 : more); view[3] += pad * 0.55;
  return { raw: source, m, A, name, swing, solver, body, box, view, slow, active: null, playing: false, t: m.t0, last: m.t0, passed: null };
}

function present(next) {
  S = next;
  Object.assign(S, { active: null, playing: false, passed: null });
  const { m, name, solver, body } = S;
  show('result');
  stage ??= new Stage($('scene'));
  stage.onUserMove = () => markLook(null);
  stage.load(m, solver, body);
  stage.setTrails($('showPath').checked);
  setLook(m.view === 'side' ? 'free' : m.view, true);
  $('legLead').replaceChildren(m.lead === 'l' ? 'Links' : 'Rechts', el('span', { className: 'aimed', textContent: ' (zum Ziel)' }));
  $('legTrail').textContent = m.lead === 'l' ? 'Rechts' : 'Links';
  const putt = m.kind === 'putt';
  $('legDown').textContent = putt ? 'Hände vor' : 'Hände runter';
  $('filmCap').textContent = (current && !current.demo && golfer(current) ? `${golfer(current)}: ` : '') + (putt ? 'Putt, ' : '') + `${name ? `${name}, ` : ''}${VIEW[m.view]} gefilmt, ${m.hand === 'right' ? 'Rechtshänder' : 'Linkshänder'}${S.slow > 1 ? `, Zeitlupe ${S.slow}-fach` : ', keine Zeitlupe'}`;
  updateTarget(); drawNotes(); drawTrack();
  $('seek').min = m.t0; $('seek').max = m.end; $('seek').step = m.dt;
  goTo(m.t0);
  window.golf = S; // für Fehlersuche in der Konsole
}

// Herkunft eines Richtwerts: was die Quellen sagen und wo es steht
const origin = (q) => [el('p', {}, ...explain(q.text)), ...q.links.map((l) => el('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', textContent: l.name }))];

// Wie gleichmäßig sind die offenen Schwünge? Je Messung der kleinste und der größte Wert, gleiche Perspektive, ohne Probeschwünge
function spread(c) {
  const real = once(clips.filter((x) => x.S && isPutt(x) === isPutt(c) && alike(x, c) && x.S.m.view === c.S.m.view && x.S.m.ball?.state !== 'stays'), c);
  const rows = [], num = (v) => String(v).replace('.', ',');
  // Das Tempo lässt sich über Schläger hinweg vergleichen, nicht aber über Perspektiven: Von der Seite wird der Beginn später erkannt
  const beats = isPutt(c) || c.S.m.ball?.state === 'stays' ? [] : once(clips.filter((x) => x.S && !isPutt(x) && golfer(x) === golfer(c) && x.S.m.view === c.S.m.view && x.S.m.ball?.state !== 'stays'), c).map((x) => [x, factsOf(x.S).find((f) => f[0] === 'Tempo')]).filter(([, f]) => f).map(([x, f]) => [x, split(f[1])[1], f]);
  const own = beats.filter(([x]) => alike(x, c)), mixed = own.length < 2; if (!mixed) beats.splice(0, beats.length, ...own);
  const wideBeat = beats.length > Math.max(1, real.length);
  if (wideBeat) {
    const v = beats.map((q) => q[1]), wide = Math.max(...v) - Math.min(...v), ends = [Math.min(...v), Math.max(...v)].map((w) => beats.find((q) => q[1] === w)[2]), sure = apartBy(...ends);
    rows.push(el('li', {}, el('b', { textContent: `Tempo ${VIEW[c.S.m.view]}${mixed && new Set(beats.map(([x]) => clubName(x))).size > 1 ? ', alle Schläger' : ''}` }), el('span', { textContent: `${beats.map(([x, q]) => `${clubName(x) ? `${clubName(x)} ` : ''}${SHORT[x.S.m.view]} ${num(q)}`).join(', ')}: ${wide > sure ? 'schwankt' : wide > sure / 3 ? 'Unterschied zu klein für eine sichere Aussage' : 'gleichmäßig'}` })));
  }
  if (!rows.length && (real.length < 2 || !real.includes(c))) return null;
  if (real.length > 1 && real.includes(c)) for (const [name, value] of factsOf(c.S)) {
    if (name === 'Tempo' && wideBeat) continue; // steht schon darüber
    if (/^(Kopf|Hüfte .*gedreht|Schultern )/.test(value)) {
      const all = real.map((x) => factsOf(x.S).find((f) => f[0] === name)).filter(Boolean);
      if (all.length > 1 && !(/^Kopf/.test(value) && all.some((q) => q[2])) && all.every((p) => all.every((q) => alikeFact(p, q, isPutt(c))))) { rows.push(el('li', {}, el('b', { textContent: plain(name, c.S.m) }), el('span', { textContent: /^Endposition/.test(name) ? `Jedes Mal ${ended(value)}: gleichmäßig` : `${[...new Set(all.map((q) => q[1].replace(/^Kopf /, '')))].join(', ')}: ${/^Kopf/.test(value) && ((v) => Math.max(...v) - Math.min(...v) > 4)(all.map((q) => split(q[1])[1])) ? 'schwankt, aber jedes Mal im Richtbereich' : 'jedes Mal ruhig genug'}` }))); continue; }
    }
    if (/^Kopf/.test(value)) {
      const v = real.map((x) => factsOf(x.S).find((f) => f[0] === name)?.[1]).filter(Boolean), ways = new Set(v.map((q) => split(q)[0])), n = v.map((q) => split(q)[1]);
      if (ways.size > 1) { rows.push(el('li', {}, el('b', { textContent: name }), el('span', { textContent: `Mal ${[...new Set(v.map((q) => q.replace(/^Kopf (\d+ cm) (.*)$/, '$1 $2')))].join(', mal ')}. Er geht nicht immer in dieselbe Richtung, eine feste Gewohnheit ist es also nicht.` }))); continue; }
    }
    const [text] = split(value), list = real.map((x) => factsOf(x.S).find((f) => f[0] === name)).filter(Boolean).map((f) => split(f[1])).filter(([t, v]) => t === text && !Number.isNaN(v)).map(([, v]) => v);
    if (list.length < 2) {
      // Einmal vor, einmal über der Waagerechten: Die Zahlen lassen sich nicht abziehen, gezeigt werden sie trotzdem
      const all = real.map((x) => factsOf(x.S).find((f) => f[0] === name)).filter(Boolean), kinds = [...new Set(all.map((q) => q[1]))];
      if (kinds.length > 1) rows.push(el('li', {}, el('b', { textContent: plain(name, c.S.m) }), el('span', { textContent: `Mal ${kinds.join(', mal ')}: ${all.every((q) => !q[2] === !all[0][2]) ? (all.every((q) => !q[3] === !all[0][3]) ? 'verschieden, aber mit demselben Urteil' : 'verschieden, nicht jedes Mal klar im Richtbereich') : 'schwankt'}` })));
      continue;
    }
    const lo = Math.min(...list), hi = Math.max(...list), capped = real.some((x) => { const q = factsOf(x.S).find((f) => f[0] === name)?.[1]; return q && /über \d/.test(q) && split(q)[1] === hi; }), hips = /aufgerichtet/.test(value) ? real.map((x) => factsOf(x.S).find((f) => f[0] === name)?.[1]).filter(Boolean).map(hipOf) : [], hipGap = hips.length ? Math.max(...hips) - Math.min(...hips) : 0, factAt = (v) => real.map((x) => factsOf(x.S).find((f) => f[0] === name)).find((f) => f && split(f[1])[1] === v), gate = name === 'Tempo' ? apartBy(factAt(lo), factAt(hi), isPutt(c)) : noise(value, isPutt(c)), even = hi - lo <= gate && hipGap <= 4, who = (v) => nameOf(real.find((x) => { const f = factsOf(x.S).find((q) => q[0] === name); return f && split(f[1])[1] === v; }));
    rows.push(el('li', {}, el('b', { textContent: plain(name, c.S.m) }), el('span', { textContent: `${lo === hi ? (capped ? 'über ' : '') + num(lo) : `${num(lo)} bis ${capped ? 'über ' : ''}${num(hi)}`}${unit(value)}${list.length < real.length ? ` (${list.length} Werte)` : ''}${hips.length ? `, Hüfte ${[...new Set([Math.min(...hips), Math.max(...hips)])].map((h) => (h ? `${Math.abs(h)} cm ${h > 0 ? 'zum Ball' : 'vom Ball weg'}` : 'unverändert')).join(' bis ')}` : ''}: ${even ? (hi - lo <= gate / 3 && hipGap <= 2 ? 'gleichmäßig' : 'Unterschied zu klein für eine sichere Aussage') : hipGap > 4 && hi - lo <= noise(value) ? 'die Hüfte schwankt' : `schwankt. Am wenigsten: ${who(lo)}, am meisten: ${who(hi)}`}` })));
  }
  return rows.length ? el('details', { className: 'evenBox' }, el('summary', { textContent: real.length > 1 ? `Wie gleichmäßig? (${real.length} ${isPutt(c) ? 'Putts' : 'Schwünge'})` : `Wie gleichmäßig ist dein Tempo? (${beats.length} Schwünge)` }), el('p', { className: 'soft', textContent: `${real.length > 1 ? `Kleinster und größter Wert über alle offenen Videos aus dieser Perspektive${clubName(c) ? ` mit diesem Schläger (${clubName(c)})` : ''}.` : `Aus dieser Perspektive${clubName(c) ? ` und mit diesem Schläger (${clubName(c)})` : ''} ist nur ein ${isPutt(c) ? 'Putt' : 'Schwung'} offen. Vergleichen lässt sich deshalb nur das Tempo.`} „Schwankt“ heißt: mehr Unterschied, als die Kamera an Ungenauigkeit hat. „Zu klein für eine sichere Aussage“ heißt: Es kann an dir liegen oder an der Messung.` }), el('ul', { className: 'fine even' }, ...rows)) : null;
}

// Ist derselbe Schwung zweimal offen (Video noch einmal ausgewertet), zählt er nur einmal
const hitOf = (x) => x.S.m.time(x.S.m.ph.impact) * x.S.slow;
const once = (list, c) => list.filter((x, i) => x === c || !list.some((y, j) => y !== x && (y === c || j < i) && y.file && x.file && y.file.size === x.file.size && Math.abs(hitOf(y) - hitOf(x)) < 0.3 * x.S.slow));
// Was ist zwischen den Schwüngen klar verschieden, obwohl jeder für sich passt? Nur innerhalb einer Perspektive: Von der Seite wird der Beginn später erkannt als von vorne
function wobble(real, putt) {
  const out = new Map();
  real.forEach((x, i) => real.slice(i + 1).forEach((y) => factsOf(x.S).forEach((p) => {
    const q = factsOf(y.S).find((f) => f[0] === p[0]);
    if (!q || x.S.m.view !== y.S.m.view || split(p[1])[0] !== split(q[1])[0] || alikeFact(p, q, putt)) return;
    out.set(p[0], [...(out.get(p[0]) ?? []), split(p[1])[1], split(q[1])[1]]);
  })));
  return out;
}
// Fazit über alle gerade offenen Videos derselben Art. Probeschwünge zählen nicht mit
// Wie wichtig ein Punkt ist. Kleine Abweichungen, die eine Kamera nur ungenau misst (soft), stehen hinter allen anderen
const rankOf = (f) => f.level - (f.soft ? 0.5 : 0);
function verdict(c) {
  if (!c || c.demo) return null;
  const list = once(clips.filter((x) => x.S && isPutt(x) === isPutt(c) && alike(x, c)), c), real = list.filter((x) => x.S.m.ball?.state !== 'stays'), what = isPutt(c) ? 'Putts' : 'Schwünge';
  if (list.length < 2 || !real.length) return null;
  const left = list.length - real.length, note = left ? ` ${left === 1 ? 'Ein Probeschwung zählt' : `${left} Probeschwünge zählen`} nicht mit.` : '', count = new Map();
  for (const x of real) for (const f of x.S.A.fix) { const key = f.id === 'head' ? f.title : f.id, q = count.get(key) ?? { id: f.id, title: f.title, names: new Set(), n: 0, level: 0, in: nameOf(x), can: real.filter((y) => [...y.S.A.fix, ...y.S.A.good].some((g) => g.id === f.id)).length }; q.n++; q.names.add(f.title); if (q.names.size > 1) q.title = `Es geht jedes Mal um „${plain(f.name, c.S.m)}“`; q.level += rankOf(f); count.set(key, q); }
  const best = [...count.values()].sort((a, b) => b.n - a.n || b.level - a.level)[0];
  // Ist ein Punkt im neuesten Video schon weg, soll das Fazit nicht so tun, als wäre nichts passiert
  const newest = [...real].sort((a, b) => b.added - a.added)[0], past = (q) => { const bad = real.filter((x) => x.S.A.fix.some((f) => f.id === q.id)); return bad.every((x) => newest.added - x.added > 60000) && newest.S.A.good.some((g) => g.id === q.id); };
  const since = (q) => (past(q) ? ` Im neuesten Video („${nameOf(newest)}“) passt das schon. Film noch ein- oder zweimal, dann weißt du, ob es so bleibt.` : '');
  const head = real.length > 1 ? `Fazit über ${real.length} ${what}${clubName(c) ? ` (${clubName(c)})` : ''}` : `Fazit: der echte ${isPutt(c) ? 'Putt' : 'Schwung'}`;
  if (!best) {
    // Wer keine Fehler hat, will wissen, was am ehesten lohnt und was stabil ist
    const near = new Map(); for (const x of real) for (const g of x.S.A.good) if (g.near) near.set(g.name, (near.get(g.name) ?? 0) + 1);
    const top = [...near].sort((a, b) => b[1] - a[1])[0], loose = wobble(real, isPutt(c)), firm = real[0].S.A.good.filter((g) => !loose.has(g.name) && real.every((x) => x.S.A.good.some((q) => q.id === g.id && !q.near))).map((g) => plain(g.name, c.S.m));
    const uneven = [...loose].slice(0, 3).map(([n, v]) => { const lo = Math.min(...v), hi = Math.max(...v), t = (w) => String(w).replace('.', ','); return `${plain(n, c.S.m)}${hi > lo ? ` (${t(lo)} bis ${t(hi)}${unit(factsOf(real[0].S).find((f) => f[0] === n)?.[1] ?? '')})` : ''}`; });
    return { head, beat: loose.has('Tempo'), near: top && top[1] > 1 ? top[0] : null, text: `Kein klarer Fehler.${real.length > 1 && firm.length ? ` In ${real.length === 2 ? 'beiden' : `allen ${real.length}`} im Richtbereich: ${firm.slice(0, 4).join(', ')}.` : ''}${top && top[1] > 1 ? ` Am ehesten lohnt „${plain(top[0], c.S.m)}“: in ${top[1]} von ${real.length} knapp am Rand.` : near.size ? ` Knapp am Rand, aber nur einmal: ${[...near.keys()].slice(0, 3).map((q) => plain(q, c.S.m)).join(', ')}.` : uneven.length ? '' : ' Bleib dabei.'}${uneven.length ? ` Noch nicht gleichmäßig: ${uneven.join(', ')}. ${new Set(real.map((x) => x.S.m.view)).size > 1 ? 'Einzeln passt das. Die Videos sind aus verschiedenen Richtungen, ein Teil des Unterschieds kann allein daran liegen.' : 'Einzeln passt das, von Schwung zu Schwung ist es aber klar verschieden.'}` : ''}${note}` };
  }
  const few = isPutt(c) ? 'Putt' : 'Schwung';
  if (real.length === 1) return { id: best.id, head, text: `Übe zuerst: ${best.title}.${note}` };
  if (best.n > 1) {
    // Kommen mehrere Punkte gleich oft vor, soll klar sein, warum einer davon zuerst dran ist
    const more = [...count.values()].filter((q) => q !== best && q.n > 1).sort((a, b) => b.n - a.n || b.level - a.level).slice(0, 2), next = more[0], many = what === 'Putts' ? 'Putts' : 'Schwüngen';
    const why = !next ? 'Übe zuerst das.' : `Übe zuerst den ersten Punkt: ${next.n < best.n ? 'Er kommt am häufigsten vor' : next.level < best.level ? 'Er weicht am stärksten ab' : 'Beide sind gleich deutlich, und zwei Dinge auf einmal lernt man schlecht'}.`;
    return { id: best.id, many: true, head, text: `In ${best.n} von ${best.can} ${many}: ${best.title}.${more.map((q) => ` In ${q.n} von ${q.can}: ${q.title}.`).join('')} ${why}${since(best)}${note}` };
  }
  // Einmal knapp drüber, einmal knapp drunter ist derselbe Fehler, kein Zufall
  const rim = new Map(); for (const x of real) for (const [f, bad] of [...x.S.A.fix.map((q) => [q, true]), ...x.S.A.good.filter((q) => q.near).map((q) => [q, false])]) { const key = f.name + (/^Kopf/.test(f.value) ? split(f.value)[0] : ''), q = rim.get(key) ?? { id: f.id, name: f.name, n: 0, bad: false, vals: [] }; q.n++; q.bad ||= bad; q.vals.push(f.value); rim.set(key, q); }
  const habit = [...rim.values()].filter((q) => q.n > 1 && q.bad).sort((a, b) => b.n - a.n)[0];
  if (habit) { const single = [...count.values()].filter((q) => q.id !== habit.id).slice(0, 3); return { id: habit.id, many: true, head, text: `„${plain(habit.name, c.S.m)}“ liegt in ${habit.n} von ${real.length} ${what === 'Putts' ? 'Putts' : 'Schwüngen'} am Rand oder darüber (${[...new Set(habit.vals)].slice(0, 3).join('; ')}). Das ist eher eine Gewohnheit als ein Zufall: Übe das zuerst.${single.length ? ` Nur einmal aufgefallen: ${single.map((q) => `${q.title} („${q.in}“)`).join('; ')}.` : ''}${note}` }; }
  // Nur einmal aufgefallen: kein Grund zur Sorge, kein Übungsauftrag
  const lone = [...count.values()].sort((a, b) => b.level - a.level), lead = lone.filter((q, i) => lone.findIndex((x) => x.in === q.in) === i), shown = [...lead, ...lone.filter((q) => !lead.includes(q))].slice(0, Math.max(3, lead.length)), rest = lone.length - shown.length;
  return { id: null, head, text: best.can < 2 ? `Aufgefallen ist in „${best.in}“: ${best.title}. In ${real.length === 2 ? `dem anderen ${few}` : `den anderen ${what === 'Putts' ? 'Putts' : 'Schwüngen'}`} war das nicht zu messen. Achte beim nächsten ${few} darauf, ob es wieder auftaucht.${note}` : `Kein Punkt kommt zweimal vor${new Set(real.map((x) => x.S.m.view)).size > 1 ? '. Von vorne und von der Seite sieht man allerdings Verschiedenes' : ', das ist ein gutes Zeichen'}. Je einmal aufgefallen: ${shown.map((q) => `${q.title} („${q.in}“)`).join('; ')}${rest ? ` und ${rest === 1 ? 'ein weiterer Punkt' : `${rest} weitere Punkte`}` : ''}. ${lone.every(past) ? `Im neuesten Video („${nameOf(newest)}“) passt das schon. Film noch ein- oder zweimal, dann weißt du, ob es so bleibt.` : ((q) => `Übe bis zum nächsten Video den deutlichsten Punkt: ${q.title} („${q.in}“). Film dann noch einen ${few}. Taucht ein anderer Punkt zweimal auf, geht der vor.`)(lone.find((q) => !past(q)))}${note}` };
}

// Nummer 1 ist der Punkt, der zuerst zu üben ist. Abgespielt wird trotzdem in der Reihenfolge im Video
function drawNotes() {
  const { A, m, name } = S, box = $('notes'), putt = m.kind === 'putt', c = current;
  const plane = !putt && m.view === 'side' && planeAt(S) != null; $('showPlane').disabled = !plane; $('planeSay').textContent = plane ? ' (Linie des Schlägers vom Ansprechen)' : putt || m.view !== 'side' ? ' (nur beim Schwung von der Seite)' : ' (hier nicht möglich, der Schläger ist beim Ansprechen nicht sicher zu erkennen)';
  const n = A.fix.length, at = (t) => secs1(t * S.slow), sum = verdict(c), close = A.good.filter((g) => g.near).length;
  // Was sich über mehrere Videos wiederholt, geht vor. Sonst der deutlichste Punkt
  const trial = m.ball?.state === 'stays', again = sum?.many && !trial ? A.fix.findIndex((f) => f.id === sum.id) : -1, aimed = () => mineAim >= 0 && mineAim === top, hint = trial || Boolean(sum && (!sum.id || (sum.many && again < 0))), z = c && !c.demo && !trial ? aims()[aimKey(c)] : null, mineAim = z && c.added >= z.added ? A.fix.findIndex((f) => f.name === z.name && (!sum?.id || sum.id === f.id)) : -1, top = again >= 0 ? again : mineAim >= 0 ? mineAim : A.fix.findIndex((f) => rankOf(f) === Math.max(...A.fix.map(rankOf)));
  const order = A.fix.map((_, i) => i).sort((a, b) => (b === top) - (a === top) || rankOf(A.fix[b]) - rankOf(A.fix[a]) || a - b);
  S.rank = A.fix.map((_, i) => order.indexOf(i) + 1);
  const gentle = Boolean(c && !c.demo && softs()[golfer(c)]);
  for (const f of [...A.fix, ...A.good]) if (f.drill) { f.own ??= f.drill; f.drill = (gentle && SOFT[f.id]) || f.own; }
  const p = (text, seen) => el('p', {}, ...explain(text, seen));
  const kids = [
    el('h2', { textContent: `${name ? `${name}: ` : ''}${n === 0 && m.stroke?.guessed ? 'Nur zum Teil zu beurteilen' : n === 0 ? (close && m.ball?.state !== 'stays' ? `Kein klarer Fehler, ${close === 1 ? 'ein Wert' : `${close} Werte`} knapp am Rand` : m.offAxis > 25 && m.ball?.state !== 'stays' ? 'Kein klarer Fehler, aber schräg gefilmt' : A.good.length > 4 && A.open.length <= A.good.length ? `Sauberer ${putt ? 'Putt' : 'Schwung'}` : m.ball?.state === 'stays' ? `Probe${putt ? 'putt' : 'schwung'}: keine klaren Fehler` : 'Keine klaren Fehler gefunden') : n === 1 ? `1 ${A.fix[0].level < 2 ? 'kleiner ' : ''}Punkt zum Verbessern` : `${n} ${A.fix.every((f) => f.level < 2) ? 'kleine ' : ''}Punkte zum Verbessern`}` }),
    el('p', { className: 'sub lead', textContent: n ? `„Abspielen“ hält an jeder dieser Stellen an.${S.rank.some((r, i) => r !== i + 1) ? ' Die 1 ist am wichtigsten.' : ''}${n && A.fix[top].level < Math.max(...A.fix.map((q) => q.level)) ? (again < 0 ? ' Sie steht vorn, weil sie dein Ziel ist. Rot ist hier zwar stärker, aber eins nach dem anderen.' : ' Sie steht vorn, weil sie in mehreren Videos vorkommt. Rot ist hier zwar stärker, aber nur einmal aufgefallen.') : ''}` : `${close ? `${A.good.length - close} von ${A.good.length} gemessenen Werten passen, ${close === 1 ? 'einer ist' : `${close} sind`} grenzwertig.` : `Alle ${A.good.length} gemessenen Werte liegen im Richtbereich.`} ${m.view === 'side' ? `${putt ? 'Tempo, Pendel und Handgelenke' : 'Standbreite, Hüfte und Gewicht'} siehst du in einem Video von vorne.` : putt ? 'Augen und Haltung siehst du in einem Video von der Seite.' : 'Haltung und Weg der Hände siehst du in einem Video von der Seite.'}${((l) => (l.length ? ` Hier nicht sicher zu messen: ${l.map((q) => plain(q.name, m)).join(', ')}.` : ''))(A.open.filter((q) => !/^(messbar|misst die App)/.test(q.why)))}` }),
  ];
  // Auch ohne Fehler gibt es etwas zu üben: das Knappste, sonst Rhythmus zum Festigen
  if (!n && !isKid(m)) {
    const g = A.good.find((q) => q.near && q.drill && q.name === sum?.near) ?? A.good.find((q) => q.near && q.drill) ?? (putt ? { drill: ['Leiter mit drei Bällen', ['Leg in 2, 3 und 4 Metern je ein Tee neben die Puttlinie.', 'Putte je einen Ball so, dass er auf Höhe des Tees liegen bleibt. Erlaubt ist eine Schlägerlänge Abweichung.', 'Liegen alle drei, beginn von vorn mit 3, 4 und 5 Metern. Verfehlst du einen, beginnt die Leiter neu.']] }
      : sum?.beat ? { drill: ['Im gleichen Takt', ['Nimm eine Metronom-App oder zähl gleichmäßig „eins, zwei, drei, vier“.', 'Hol von eins bis drei aus und triff den Ball auf vier.', 'Schlag 10 Bälle im selben Takt und wechsle nach jedem den Schläger. Film den ersten und den letzten und vergleich das Tempo.']] }
      : m.club === 'driver' ? { drill: ['Gasse auf der Range', ['Such dir auf der Range zwei Ziele, die etwa 25 Meter auseinanderliegen. Das ist dein Fairway.', 'Schlag 10 Bälle mit dem Driver und stell dich vor jedem neu auf.', 'Ziel: 7 von 10 landen in der Gasse. Klappt das, mach sie 5 Meter schmaler.']] }
      : m.club === 'wedge' ? { drill: ['Drei Längen', ['Such dir Ziele in 40, 60 und 80 Metern.', 'Schlag reihum je einen Ball auf jedes Ziel, nie zweimal hintereinander auf dasselbe.', 'Ziel: 6 von 9 Bällen landen höchstens 5 Meter daneben. Klappt das, nimm 50, 70 und 90 Meter.']] }
      : m.club === 'bunker' ? { drill: ['Strich im Sand', ['Zieh im Übungsbunker einen langen Strich quer zum Ziel und stell dich so hin, dass er etwas vor der Mitte deines Stands liegt.', 'Schwing zehnmal ohne Ball. Der Abdruck im Sand soll am Strich beginnen und zum Ziel hin weitergehen.', 'Leg dann den Ball etwa 5 cm vor den Strich, zum Ziel hin, und triff wieder den Strich. Ziel: 7 von 10 Bällen landen auf dem Grün.']] }
      : { drill: ['Trefferbild auf der Schlagfläche', ['Sprüh etwas Trockenshampoo oder Fußspray auf die Schlagfläche. Dann siehst du jeden Abdruck.', 'Schlag 10 Bälle auf dasselbe Ziel und merk dir, wo die Abdrücke liegen.', 'Ziel: 8 von 10 liegen in einem Kreis so groß wie eine 2-Euro-Münze. Klappt das, wechsle nach jedem Schlag Schläger und Ziel.']] });
    if (g) kids.push(el('details', { className: 'sum' }, el('summary', { textContent: `${g.near ? 'Zum Feilen, kein Muss' : 'Zum Festigen'}: ${g.drill[0]}` }), ...(g.near ? [p(g.fix)] : []), el('p', { className: 'care', textContent: careOf(putt, gentle) }), el('ol', {}, ...g.drill[1].map((t) => el('li', {}, ...explain(t)))), ...howTo(g), ...(g.near ? [] : [el('p', { className: 'how' }, el('b', { textContent: 'Wie oft: ' }), 'ein- bis zweimal pro Woche, jeweils etwa zehn Minuten.')]),
      ...(g.video ? [el('a', { className: 'vid', href: g.video.url, target: '_blank', rel: 'noopener noreferrer' }, `▶ ${g.video.title}`, el('span', { textContent: `YouTube, ${g.video.by}` }))] : [])));
  }
  // Wer keinen Fehler hat, will wissen, wo am wenigsten Luft ist
  if (!n && !close && !trial && !isKid(m) && !m.stroke?.guessed) {
    const g = tightest(A);
    if (g) kids.push(el('p', { className: 'soft', textContent: `Am nächsten an der Grenze: ${g.value.startsWith(plain(g.name, m)) ? '' : `${plain(g.name, m)}, `}${g.value}. ${aim(g.goal)}.` }));
  }
  const later = []; // steht unter den Punkten
  if (c && !c.demo && !putt) {
    const pick = el('select', { onchange: () => useClub(c, pick.value) }, ...[['', 'Keine Angabe'], ...Object.entries(CLUBS).map(([k, q]) => [k, q.name])].map(([value, textContent]) => el('option', { value, textContent })));
    pick.value = c.opts.club ?? '';
    const asked = el('label', { className: `clubPick${c.opts.clubGuess ? '' : ' about'}` }, 'Schläger', pick);
    if (!c.opts.clubGuess) kids.push(asked);
    // Ein falscher Schläger verschiebt Richtwerte und Vergleiche: deshalb ganz oben fragen
    else kids.splice(1, 0, asked, el('p', { className: 'warn' }, `„${clubName(c)}“ ist vom vorigen Schwung übernommen. Stimmt das nicht, wähl oben den richtigen Schläger.`, el('span', { className: 'chips' }, el('button', { textContent: 'Stimmt', onclick: async () => { c.opts = { ...c.opts, clubGuess: false }; keepClub(golfer(c), c.opts.club ?? ''); drawNotes(); await keep(c); } }))));
    const others = clips.filter((x) => x !== c && x.src === c.src && x.S && !isPutt(x) && (x.opts.club ?? '') !== (c.opts.club ?? ''));
    if (others.length) kids.push(el('p', { className: 'soft about', textContent: `Gilt nur für diesen Schwung. In diesem Video steht auch: ${[...new Set(others.map((x) => clubName(x) || 'keine Angabe'))].join(', ')}.` }), el('button', { className: 'other about', textContent: `${clubName(c) || 'Keine Angabe'} für alle aus diesem Video`, onclick: () => useClub(c, c.opts.club ?? '', true) }));
    if (CLUB_TIPS[m.club]) later.push(el('details', { className: 'src' }, el('summary', { textContent: `Worauf es mit ${CLUBS[m.club].name} ankommt` }), el('ul', {}, ...CLUB_TIPS[m.club](m).map((t) => el('li', {}, ...explain(t))), ...(gentle ? [el('li', { textContent: 'Für dich gilt: Geh nur so tief in die Knie und dreh nur so weit, wie es angenehm ist. Im Sand reicht es, die Füße leicht einzudrehen. Mit einem künstlichen Gelenk frag vorher in deiner Arztpraxis.' })] : [])), el('p', { className: 'soft', textContent: 'Allgemeine Fachlehre. Ballposition und Treffwinkel misst die App nicht.' })));
  }
  if (c && !c.demo) {
    if (c.note) kids.push(el('p', { className: 'sub noteText', textContent: `„${c.note}“` }));
    const who = whoBox(c); who.open = true; who.classList.add('about'); kids.push(who);
    if (c.swings.length > 1) kids.push(el('div', { className: 'which' }, el('span', { textContent: c.pick == null ? `Dein eigener Ausschnitt. Gefunden waren ${c.swings.length} ${putt ? 'Stellen' : 'Schwünge'}:` : `${piece(c)} ${c.pick + 1} von ${c.swings.length} in diesem Video:` }),
      el('div', { className: 'chips' }, ...c.swings.map((q, i) => {
        const done = i === c.pick ? c : twinOf(c, i), b = el('button', { title: done ? 'Ergebnis zeigen' : 'Diese Stelle auswerten', onclick: () => openSwing(c, i) },
          ...(q.img ? [el('img', { src: q.img, alt: '', width: 30, height: 40 })] : []), el('span', {}, `${i + 1} bei ${secs1(q.at ?? q.up)}`, el('small', { textContent: done?.S?.m.ball?.state === 'stays' ? 'Probe?' : done ? 'fertig' : 'auswerten' })));
        b.setAttribute('aria-pressed', i === c.pick); b.setAttribute('aria-label', `${piece(c)} ${i + 1}${done ? '' : ' auswerten'}`);
        return b;
      }))));
    // Ganz oben in einem Satz, was zu tun ist. Wer wenig Zeit hat, braucht nur das
    const f = A.fix[top], known = new Set();
    if (n) kids.splice(1, 0, el('div', { className: 'sum todo' }, el('b', {}, ...explain(`${hint && !aimed() ? 'Achte darauf' : 'Mach das'}: ${f.fix.match(/^.*?[.!?](?= [A-ZÄÖÜ]|$)/)?.[0] ?? f.fix}`, known)), el('p', {}, ...explain(`Denn: ${f.title}.${SO[f.id] ? ` ${SO[f.id]}` : ''}`, known)), el('div', { className: 'chips' }, el('button', { textContent: 'Zur Übung', title: f.drill[0], onclick: () => activate(top, true) }), el('button', { textContent: 'Stelle zeigen', onclick: () => activate(top) }), ...(trial || aims()[aimKey(c)]?.name === f.name ? [] : [el('button', { textContent: 'Als Ziel merken', onclick: () => setAim(c, f) })]))));
    kids.splice(n ? 3 : 2, 0, ...kidBox(m, A, f), ...aimBox(c, A.fix[top]), el('div', { className: 'sum since', hidden: true }));
    if (sum) kids.push(el('div', { className: 'sum verdict' }, el('b', { textContent: sum.head }), el('p', { textContent: sum.text })));
    const hand = MARKS.filter(([k]) => c.opts[k] != null).map(([, a, b]) => (isPutt(c) ? b : a));
    const far = c.opts.auto ? MARKS.filter(([k]) => c.opts[k] != null && Math.abs(c.opts[k] - c.opts.auto[k]) > 0.15 * S.slow).map(([k, a, b]) => `„${isPutt(c) ? b : a}“ hast du auf ${secs(c.opts[k])} gesetzt, die App hatte ${secs(c.opts.auto[k])} gefunden`) : [];
    if (far.length) kids.splice(1, 0, el('p', { className: 'warn', textContent: `Bitte prüfen: ${far.join('. ')}. Zeigt dein Bild nicht wirklich diese Stelle, stimmen die Werte und das Urteil hier nicht. Zurück geht es über „Korrigieren“, „Alles wieder automatisch“.` }));
    else if (hand.length) kids.push(el('p', { className: 'soft', textContent: `Von Hand gesetzt: ${hand.join(', ')}. Alle Werte richten sich danach. Zurück geht es über „Korrigieren“, „Alles wieder automatisch“.` }));
    if (c.changed && !c.changed.length && !c.changed.club) kids.splice(1, 0, el('p', { className: 'soft', textContent: c.changed.soft ?? (c.changed.back ? 'Wieder automatisch, kein Wert ist anders.' : 'Übernommen. An den Messwerten ändert das nichts.') }));
    else if (c.changed) kids.splice(1, 0, el('details', { className: 'src' }, el('summary', { textContent: c.changed.length ? `${c.changed.back ? `Wieder automatisch: ${c.changed.length === 1 ? 'Ein Wert oder Urteil ist' : `${c.changed.length} Werte oder Urteile sind`} zurückgestellt` : `Durch deine Änderung ${c.changed.length === 1 ? 'ist ein Wert oder Urteil' : `sind ${c.changed.length} Stellen, Werte oder Urteile`} anders`}` : c.changed.back ? 'Wieder automatisch, kein Wert ist anders' : 'Geändert. Alle Werte bleiben gleich' }), ...(c.changed.club ? [el('p', { textContent: 'Mit der Länge des Schlägers rechnet die App aus, wohin er im Raum zeigt. Auch die Richtwerte hängen davon ab.' })] : []), ...(c.changed.length ? [el('ul', {}, ...c.changed.map((t) => el('li', { textContent: t })))] : [])));
    if (c.switched) kids.push(el('p', { className: 'soft', textContent: isPutt(c) ? 'Gewählt war „Voller Schwung“. Zu sehen ist ein Putt, deshalb wurde er so ausgewertet.' : 'Gewählt war „Putt“. Zu sehen ist ein voller Schwung, deshalb wurde er so ausgewertet.' }));
    kids.push(el('p', { className: 'sub capCopy about', textContent: $('filmCap').textContent }), tools(c), ...bestBox(c));
  }
  if (m.ball?.state === 'stays') {
    // Ist ein echter Schlag schon ausgewertet, wird nur der angeboten
    const hits = (c?.swings ?? []).map((_, i) => i !== c.pick && twinOf(c, i)?.S && twinOf(c, i).S.m.ball?.state !== 'stays'), sure = hits.some(Boolean), tried = (i) => (sure ? !hits[i] : i === c.pick || twinOf(c, i)?.S?.m.ball?.state === 'stays'), more = c?.swings.length > 1 && c.swings.some((_, i) => !tried(i));
    kids.splice(1, 0, el('p', { className: 'warn', textContent: `Das war vermutlich ein Probeschwung: Der Ball bleibt danach liegen. Beim Probeschwung bewegt man sich oft lockerer und anders als beim echten Schlag, die Werte gelten nur für diese Bewegung.${!more ? '' : sure ? ' Hier ist der echte Schlag:' : ' Nimm den Schwung, bei dem du den Ball triffst:'}` }, ...(more ? [el('span', { className: 'chips' }, ...c.swings.map((q, i) => (tried(i) ? null : el('button', { textContent: `${piece(c)} ${i + 1} bei ${secs1(q.at ?? q.up)}`, onclick: () => openSwing(c, i) }))).filter(Boolean))] : [])));
    kids.push(el('button', { className: 'other', textContent: 'Nein, das war ein echter Schlag', onclick: async (e) => { e.currentTarget.disabled = true; c.opts = { ...c.opts, real: true }; S.m.ball.state = 'none'; await keep(c); present(S); } }));
  }
  if (c?.opts.real) kids.push(el('p', { className: 'soft', textContent: 'Von dir als echter Schlag markiert.' }), el('button', { className: 'other', textContent: 'Doch ein Probeschwung', onclick: async (e) => { e.currentTarget.disabled = true; c.opts = { ...c.opts, real: false }; S.m.ball.state = 'stays'; await keep(c); present(S); } }));
  if (putt && (m.ball?.state ?? 'none') === 'none' && !c?.demo) kids.push(el('p', { className: 'soft', textContent: 'Den Ball konnte die App hier nicht sicher verfolgen, auch wenn du ihn gut siehst. Meist liegt es an Größe, Licht oder Hintergrund. Der Treffmoment ist deshalb aus der Bewegung bestimmt. Die Werte gelten trotzdem.' }));
  if (m.stroke?.guessed && ['begin', 'top'].some((k) => c?.opts[k] == null)) kids.splice(1, 0, el('p', { className: 'warn', textContent: 'Zu sehen ist, wann der Ball losrollt. Ausholen und Umkehrpunkt waren nicht klar zu erkennen und sind nur geschätzt. Siehst du beides im Video, stell es über „Korrigieren“ ein, dann stimmen auch die Werte für die Bewegung. Beginnt das Video erst mitten im Ausholen, geht das nicht: Film beim nächsten Mal ab dem ruhigen Stand vor dem Ausholen.' }));
  if (m.stroke?.weak) kids.push(el('p', { className: 'warn', textContent: 'Der Putt ist sehr kurz und nur knapp zu erkennen. Prüfe über „Korrigieren“, ob der Treffmoment stimmt.' }));
  // Eigene Einstellungen gelten, auch wenn die Erkennung etwas anderes sieht. Dann aber mit deutlichem Hinweis.
  const odd = [];
  if (m.view !== m.autoView && m.offAxis > 60) odd.push(`„${VIEW[m.view]}“ eingestellt, im Bild sieht es nach „${VIEW[m.autoView]}“ aus`);
  if (!putt && m.hand !== m.autoHand) odd.push(`„${m.hand === 'right' ? 'Rechtshänder' : 'Linkshänder'}“ eingestellt, die Drehung sieht nach „${m.autoHand === 'right' ? 'Rechtshänder' : 'Linkshänder'}“ aus`);
  if (odd.length) kids.push(el('p', { className: 'warn', textContent: `Bitte prüfen: Du hast ${odd.join(', und du hast ')}. Stimmt deine Einstellung nicht, sind alle Werte hier falsch. Über „Korrigieren“ stellst du sie wieder auf „Automatisch“.` }));
  if (!putt && A.r.downTime > 0.6) kids.push(el('p', { className: 'warn', textContent: `Der Abschwung dauert hier ${secs1(A.r.downTime)}, üblich sind etwa 0,3 s. Ist das Video in ${S.slow > 1 ? 'stärkerer ' : ''}Zeitlupe, stell den Faktor über „Korrigieren“ ein. Sonst stimmen einzelne Werte nicht ganz.` }));
  if (!putt && S.slow > 1) kids.push(el('p', { className: 'soft about', textContent: +c?.opts.slow ? `Zeitlupe von dir auf ${S.slow}-fach gestellt.` : `Zeitlupe etwa ${S.slow}-fach, das ist geschätzt. Winkel, Strecken und das Tempo-Verhältnis stimmen trotzdem. Nur die Sekunden können daneben liegen.` }), ...(c && !c.demo ? [el('div', { className: 'chips slowPick about' }, ...[2, 4, 8].map((k) => { const b = el('button', { textContent: `${k}-fach`, onclick: (e) => { if (k === S.slow) return; e.currentTarget.disabled = true; setSlow(c, k); } }); b.setAttribute('aria-pressed', k === S.slow); return b; }))] : []));
  const tilted = !putt && m.view === 'side' && A.r.handGive > 2;
  if (m.offAxis > (putt ? 19 : 25) || tilted) kids.push(el('details', { className: 'warn' }, el('summary', { textContent: `Schräg gefilmt${m.offAxis > 15 ? ` (etwa ${Math.round(m.offAxis / 5) * 5}°)` : ''}: Die Werte sind etwas ungenauer` }), el('p', { textContent: `Die Kamera stand nicht genau ${m.view === 'side' ? 'seitlich' : m.view === 'front' ? 'vorne' : 'hinten'}. ${tilted ? 'Strecken zum Ball können dadurch einige Zentimeter zu groß sein, das ist beim Urteil berücksichtigt. ' : ''}${m.view === 'side' ? `Stell das Handy beim nächsten Mal so hin, dass es genau an deinen Fußspitzen entlang zum ${putt ? 'Loch' : 'Ziel'} schaut.` : 'Stell das Handy beim nächsten Mal genau im rechten Winkel zu dir auf.'}` })));
  order.forEach((i) => {
    const f = A.fix[i], seen = new Set(), head = el('button', { onclick: () => activate(i) }, el('span', { className: 'badge', textContent: S.rank[i] }),
      el('span', {}, ...(i === top && n > 1 && !trial ? [el('em', { className: 'first', textContent: 'Das übst du zuerst' })] : []), el('b', { textContent: f.title }), el('small', { textContent: `${i === top ? (again >= 0 ? 'Kommt mehrmals vor' : f.level === 2 ? 'Wichtig' : 'Kleine Abweichung') : f.level === 2 ? 'Auch wichtig' : 'Nicht dringend'}, im Video bei ${at(f.t)}` })));
    const vids = [f.video, f.video2].filter(Boolean).map((v) => el('a', { className: 'vid', href: v.url, target: '_blank', rel: 'noopener noreferrer' }, `▶ ${v.title}`, el('span', { textContent: `YouTube, ${v.by}` })));
    // Zuerst das Nötigste: was zu tun ist und worauf man im Bild achtet. Übung, Messwert und Begründung auf Antippen
    const body = el('div', { className: 'body', hidden: true },
      p(f.fix, seen), ...(f.overlay ? [el('p', { className: 'lines' }, ...(f.overlay === 'path' ? [el('i', { className: 'w' }), 'Hände beim Ausholen ', el('i', { className: 'd' }), 'Hände beim Abschwung'] : [el('i', { className: 'r' }), 'so ist es ', el('i', { className: 'g' }), el('span', { className: 'gt', textContent: 'so wäre es besser' })]))] : []),
      el('details', { className: 'drill' }, el('summary', { textContent: `Übung${isKid(m) ? ' für Große' : ''}: ${f.drill[0]}` }), el('p', { className: 'care', textContent: careOf(putt, gentle) }), el('ol', {}, ...f.drill[1].map((t) => el('li', {}, ...explain(t, seen)))), ...howTo(f), ...easier(c, f, gentle), ...vids),
      el('div', { className: 'next' }, el('button', { className: 'primary', textContent: i < n - 1 ? `Nächste Stelle: Punkt ${S.rank[i + 1]}` : 'Weiter bis zum Ende', onclick: play })),
      el('details', { className: 'src' }, el('summary', { textContent: `Gemessen: ${f.value}` }), el('p', { className: 'goal' }, ...explain(f.goal, seen)), ...(/ cm/.test(f.value) && !c?.demo ? [el('p', { className: 'goal', textContent: m.tall ? `Gerechnet mit ${m.tall} cm Körpergröße.` : 'Gerechnet mit 175 cm Körpergröße. Bist du deutlich kleiner oder größer, trag deine Größe bei „Angaben ändern“ ein.' })] : []), el('p', { className: 'goal', textContent: `Woher der Richtwert kommt: ${KINDS[f.source.kind]}` }), ...origin(f.source)),
      el('details', { className: 'src', open: Boolean(f.with) }, el('summary', { textContent: 'Warum das wichtig ist' }), ...(f.with ? [el('p', { textContent: f.with })] : []), p(f.what, seen), ...(CAUSE[f.id] ? [el('p', {}, el('b', { textContent: 'Häufige Ursachen: ' }), ...explain(CAUSE[f.id], seen)), el('p', { className: 'soft', textContent: 'Welche davon auf dich zutrifft, sieht die App nicht. Das klärt am besten ein Trainer.' })] : [])));
    const note = el('div', { className: `note lvl${f.level}` }, head, body); note.dataset.i = i;
    kids.push(note);
  });
  // Punkte aus den anderen Videos gleich mit anbieten
  for (const q of clips) if (q.S && q.S !== S && q.S.A.fix.length && golfer(q) === golfer(c)) kids.push(el('button', { className: 'other', onclick: () => select(q) },
    el('b', { textContent: `${nameOf(q)}: ${q.S.A.fix.length === 1 ? '1 Punkt' : `${q.S.A.fix.length} Punkte`}` }), el('small', { textContent: [...q.S.A.fix].sort((a, b) => rankOf(b) - rankOf(a)).map((f) => f.title).join('. ') })));
  for (const [head, list, open] of [['Grenzwertig, noch kein Fehler', A.good.filter((g) => g.near), false], ['Das passt', A.good.filter((g) => !g.near), false]]) if (list.length) kids.push(el('details', { open }, el('summary', { textContent: `${head} (${list.length})` }),
    el('ul', { className: 'fine' }, ...list.map((g) => el('li', {}, el('button', { title: 'Diese Stelle zeigen', onclick: () => { deactivate(); pause(); goTo(g.t); } },
      el('b', { textContent: plain(g.name, m) }), el('span', { textContent: g.text })), el('details', { className: 'src num' }, el('summary', { textContent: 'Messwert' }), el('p', { className: 'goal', textContent: `Gemessen: ${g.value}. ${g.goal}` })),
      ...(g.near && g.drill ? [el('details', { className: 'src' }, el('summary', { textContent: `Zum Feilen${isKid(m) ? ', für Große' : ''}: ${g.drill[0]}` }), p(g.fix), el('p', { className: 'care', textContent: careOf(putt, gentle) }), el('ol', {}, ...g.drill[1].map((t) => el('li', {}, ...explain(t)))), ...howTo(g), ...(g.video ? [el('a', { className: 'vid', href: g.video.url, target: '_blank', rel: 'noopener noreferrer' }, `▶ ${g.video.title}`, el('span', { textContent: `YouTube, ${g.video.by}` }))] : [])), ...(c && !c.demo && !trial && aims()[aimKey(c)]?.name !== g.name ? [el('button', { className: 'other', textContent: 'Als Ziel merken', onclick: () => setAim(c, g) })] : [])] : []))))));
  const even = c && !c.demo && spread(c);
  if (even) { if (n) even.classList.add('deep'); kids.push(even); } // ohne Fehler ist das die nächste Frage
  if (A.fix.length + A.good.length) kids.push(el('details', { className: 'values deep' }, el('summary', { textContent: 'Alle Messwerte' }), el('p', { className: 'soft', textContent: 'Grün: passt. Gelb umrandet: grenzwertig, noch in Ordnung. Gelb und Rot gefüllt: daran lohnt es sich zu arbeiten.' }), el('ul', {}, ...factsOf(S).map(([name, value, level, near]) => el('li', { className: level ? `l${level}` : near ? 'l0 edge' : 'l0' }, el('b', { textContent: plain(name, m) }), el('span', { textContent: `${value}${level ? '' : near ? ' (grenzwertig)' : ''}`, className: level ? 'off' : '' }), ...(MEANS[name] ? [el('small', { textContent: MEANS[name] })] : []), el('small', { textContent: limits([...A.fix, ...A.good].find((g) => g.name === name)) })))), ...(c && !c.demo ? [el('button', { className: 'other', textContent: 'Zahlen als Tabelle kopieren', onclick: () => copyTable(c) })] : [])));
  // Was ein Trainer als Erstes fragt, die App aber nicht sicher sieht: offen sagen und zeigen, wie man selbst nachsieht
  const open = [...A.open, ...(putt ? [] : [{ name: 'Weg des Schlägers', why: `(innen, außen, oben am Ziel vorbei) beurteilt die App nicht. ${m.view === 'side' ? 'Sieh selbst nach: Blende die Schaftebene ein. Sind die Hände im Abschwung auf Hüfthöhe, liegt der Schläger bei guten Spielern an dieser Linie oder knapp darüber. Liegt er weit darüber, kommt er steil von außen.' : 'Das sieht man in einem Video von der Seite.'}`, plane: m.view === 'side' }])];
  if (open.length) kids.push(el('details', { className: 'deep' }, el('summary', { textContent: `Nicht beurteilt (${open.length})` }),
    el('ul', {}, ...open.map((o) => el('li', {}, el('b', { textContent: plain(o.name, m) }), ` ${o.why}`, ...(o.plane && planeAt(S) == null ? [' Die Schaftebene lässt sich hier nicht einzeichnen, weil der Schläger beim Ansprechen nicht sicher zu erkennen ist. Vergrößere das Video mit ⤢ und zieh mit „Linie ziehen“ selbst eine Linie am Schaft entlang.'] : o.plane ? [el('button', { className: 'other', textContent: 'Schaftebene im Video zeigen', onclick: () => { $('showPlane').checked = true; textOnly(false); deactivate(); pause(); goTo(m.time(Math.round((m.ph.transition + 2 * m.ph.impact) / 3))); } })] : []))))));
  kids.push(el('details', { className: 'deep' }, el('summary', { textContent: 'Quellen der Richtwerte' }),
    ...A.sources.map((q) => el('div', { className: 'src' }, el('b', { textContent: q.name }), el('small', { textContent: KINDS[q.kind] }), ...origin(q)))));
  kids.push(el('details', { className: 'deep' }, el('summary', { textContent: 'Wie genau ist das?' }), el('ul', {},
    el('li', { textContent: 'Winkel aus einer einzelnen Kamera sind auf etwa 5 bis 10° genau, Drehungen auf etwa 15°, Strecken auf einige Zentimeter. Zentimeter rechnet die App ohne Angabe mit 175 cm Körpergröße: Bei Kindern fallen sie dann zu groß aus. Die Größe kannst du oben bei „Angaben ändern“ eintragen. Auch die Richtwerte stammen von Erwachsenen, bei Kindern sind sie nur ein Anhalt.' }),
    ...(putt ? [] : [el('li', { textContent: 'Nicht bewertet werden die Schlagfläche, die Füße und der Weg des Schlägerkopfs im Rückschwung. Das ist mit einer Handykamera nicht sicher messbar.' })]),
    ...(m.kind === 'putt' ? [el('li', { textContent: 'Beim Putten geht es um wenige Zentimeter und Grad. Kleine Abweichungen kann die Kamera nicht sicher zeigen, gemeldet wird nur, was deutlich darüber liegt. Wer beim Putten mit Brust und Füßen zum Loch steht (Side-Saddle), bekommt hier keine passenden Werte. Filme ruhig zwei oder drei Putts und achte auf das, was sich wiederholt.' }), el('li', { textContent: m.view === 'side' ? 'Von der Seite läuft der Putter auf die Kamera zu. Der Treffmoment ist dadurch ungenauer als von vorne, und das Tempo wird nicht bewertet.' : 'Der Treffmoment ist dort angenommen, wo die Hände wieder die Stelle vom Ansprechen erreichen. Zielen, Schlagfläche und Tempo des Balls werden nicht gemessen.' })] : []),
    el('li', { textContent: 'Verdeckte Gelenke werden geschätzt. Im Video sind sie blass gezeichnet, ebenso der Schläger im 3D-Modell, wo er nicht zu sehen war.' }),
    ...(m.view === 'side' ? [el('li', { textContent: 'Von der Seite gefilmt ist die Neigung zum Ziel hin nur geschätzt. In der 3D-Ansicht „Vorne" ist das Modell deshalb ungenauer als von der Seite.' })] : []),
    el('li', { textContent: 'Der Schläger wird im Video erkannt. Zeigt er zur Kamera oder ist er verdeckt, wird er aus der Schwungphase ergänzt. Vom Ball sucht die App nur den Moment, in dem er losfliegt oder losrollt. Schlagfläche und Ballflug misst sie nicht.' }),
    el('li', { textContent: 'Die Richtwerte orientieren sich an Messungen von Profis und an Fachlehre. Wo es keine Zahl gab, legt diese App eine Grenze fest, das steht jeweils dabei. Labore messen genauer und teils anders als eine Handykamera. Einen Trainer ersetzt das Programm nicht.' }))));
  if (current?.full) kids.splice(2, 0, el('p', { className: 'warn', textContent: 'Dieses Video konnte nicht auf dem Gerät gemerkt werden. Vermutlich ist der Speicher voll. Nach dem Schließen ist die Auswertung weg.' }));
  const past = el('details', { hidden: true }, el('summary', { textContent: 'Dein Verlauf' }), el('div', { className: 'past' }));
  kids.splice(kids.length - 2, 0, past, ...later);
  if (c && !c.demo) drawPast(c, past).catch((e) => console.error(e));
  // Erst die Punkte, dann alles andere. Was man selten braucht, liegt zusammen unter einer Zeile
  const is = (k, name) => k.classList.contains(name), notes = kids.filter((k) => is(k, 'note')), rest = kids.filter((k) => !is(k, 'note') && !is(k, 'deep')), deep = kids.filter((k) => is(k, 'deep'));
  rest.splice(rest.findIndex((k) => is(k, 'lead')) + 1, 0, ...notes);
  const about = rest.filter((k) => is(k, 'about')), main = rest.filter((k) => !is(k, 'about')), told = c && !c.demo ? [putt ? '' : clubName(c) || 'Schläger nicht angegeben', `${golfer(c) || 'du'}${c.opts.tall ? `, ${c.opts.tall} cm` : ''}`, S.slow > 1 ? `Zeitlupe ${S.slow}-fach` : ''].filter(Boolean).join(', ') : '';
  const kid = main.filter((k) => is(k, 'kid')), extra = main.filter((k) => (is(k, 'best') && !is(k, 'sum')) || later.includes(k)), versus = main.filter((k) => is(k, 'best') && is(k, 'sum')), core = main.filter((k) => ![...kid, ...extra, ...versus].includes(k));
  // Alles, was andere Videos betrifft, liegt zusammen in einem Kasten. Seine Überschrift nennt das Ergebnis (siehe drawSince). Ohne Fehler ist er offen
  const others = [...core.filter((k) => is(k, 'since')), ...core.filter((k) => is(k, 'verdict')), ...versus];
  if (others.some((k) => !k.hidden)) {
    const at = core.findIndex((k) => is(k, 'since') || is(k, 'verdict')), before = core.slice(0, at).filter((k) => !others.includes(k)).length;
    core.splice(0, core.length, ...core.filter((k) => !others.includes(k)));
    const todo = core.findIndex((k) => is(k, 'todo')); // mit Fehlern steht das Ergebnis des Vergleichs gleich unter dem wichtigsten Punkt
    core.splice(todo >= 0 ? todo + 1 : before, 0, el('details', { className: 'others', open: !n }, el('summary', { textContent: `Vergleich mit ${golfer(c) ? 'den' : 'deinen'} anderen ${putt ? 'Putts' : 'Schwüngen'}` }), ...others));
  } else core.splice(core.findIndex((k) => is(k, n ? 'todo' : 'lead')) + 1, 0, ...versus);
  if (kid.length) { // Oben nur, was das Kind angeht. Technik und Zahlen liegen für die Erwachsenen darunter
    const stay = core.filter((k, i) => i && (is(k, 'warn') && k.tagName === 'P' || is(k, 'tools') || is(k, 'which'))), grown = core.filter((k, i) => i && !stay.includes(k));
    core[0].textContent = `Gut gemacht${golfer(c) ? `, ${golfer(c)}` : ''}!`;
    core.splice(1, core.length, ...kid, el('details', { className: 'grown' }, el('summary', { textContent: `Für Erwachsene: ${n ? `${n === 1 ? '1 Punkt' : `${n} Punkte`} zum Verbessern` : 'kein klarer Fehler'}, Zahlen` }), el('p', { className: 'soft', textContent: 'Die Richtwerte stammen von Erwachsenen, bei Kindern sind sie nur ein Anhalt.' }), ...grown), ...stay);
  }
  box.replaceChildren(...core, ...(about.length ? (told ? [el('details', { className: 'aboutBox' }, el('summary', { textContent: `Angaben ändern: ${told}` }), ...about)] : about) : []), el('details', { className: 'more' }, el('summary', { textContent: extra.length ? 'Mehr: Bestschwung, Zahlen und Quellen'.replace('schwung', putt ? 'putt' : 'schwung') : 'Zahlen und Quellen' }), ...extra, ...deep));
  box.scrollTop = 0;
  reading(false);
}

// Messwert in Text und Zahl zerlegen. Nur gleichartige Werte lassen sich vergleichen
const split = (full) => {
  let value = full.replace(' (das ist kein Fehler)', '').replace(/^(Kopf \d+ cm .+?) und (?:nach|zum|vom) .+$/, '$1');
  const q = value.match(/\d+(,\d+)?/);
  // Beim Aufrichten steht die Hüfte als zweite Zahl dahinter (siehe hipOf), der Text soll trotzdem gleich bleiben
  value = value.replace(/^Hände unter den/, 'Hände etwa unter den');
  if (/^Hände auf demselben Weg/.test(value)) value = 'Hände etwa 0 cm weiter vorne als im Rückschwung';
  const plainText = (/aufgerichtet/.test(value) ? value.replace(/ (nach (oben|unten)|(zum|vom) (Ball|Ziel)( weg)?)/g, '') : value).replace(/(^| )(über|etwa) (?=\d)/g, '$1');
  return [plainText.replace(/\d+(,\d+)?/g, '#'), q ? +q[0].replace(',', '.') : NaN];
};
// Hüfte beim Aufrichten in cm: plus zum Ball, minus vom Ball weg
const hipOf = (value) => { const q = value.match(/aufgerichtet, Hüfte (\d+) cm (zum|vom)/); return q ? +q[1] * (q[2] === 'zum' ? 1 : -1) : 0; };
// Einheit hinter der Zahl, und wie genau so ein Wert gemessen ist
const unit = (value) => value.match(/\d ?(°|cm)/)?.[1].replace('cm', ' cm') ?? '';
const noise = (value, putt = S?.m.kind === 'putt') => (/drehung|gedreht/.test(value) ? 15 : /^\D*[\d,]+ ?°/.test(value) ? (putt ? 5 : /aufgerichtet/.test(value) ? 7 : 8) : /cm/.test(value) ? (putt ? 2 : 4) : putt || /×/.test(value) ? 0.3 : beat(split(value)[1]));
// Zwei Messungen [Name, Wert, Stufe, grenzwertig, Genauigkeit]: Beide Ungenauigkeiten zusammen, wenn sie bekannt sind
const apartBy = (p, q, putt) => (p[4] && q[4] ? Math.max(0.6, p[4] + q[4]) : noise(p[1], putt));
const beat = (v) => Math.max(1.2, 0.35 * (v || 0)); // Tempo: Beginn und höchster Punkt sind nur ungefähr zu sehen, das wirkt bei hohen Werten stärker
const plus = (d) => `${Math.abs(d) < 0.05 ? '' : d > 0 ? '+' : '−'}${String(Math.round(Math.abs(d) * 10) / 10).replace('.', ',')}`;
// Eigener Durchschnitt aus den früheren Videos, ab drei gleichartigen Werten
function usual(name, value, all) {
  const [text, now] = split(value), old = all.map((r) => r.result.facts.find((f) => f[0] === name)).filter(Boolean).map((f) => split(f[1])).filter(([t, n]) => t === text && !Number.isNaN(n)).map(([, n]) => n);
  if (old.length < 3 || Number.isNaN(now)) return [];
  const mean = old.reduce((s, n) => s + n, 0) / old.length, d = now - mean;
  return [el('span', { className: 'mean', textContent: `dein Schnitt: ${String(Math.round(mean * 10) / 10).replace('.', ',')} (hier ${Math.abs(d) <= noise(value) ? 'praktisch gleich' : plus(d) + unit(value)})` })];
}

// Was hat sich gegenüber einem früheren Wert getan? prev und mine: [Name, Wert, Stufe]
const LESS = /^(Hände etwa|Kopf|Ellbogen|Augen)|aufgerichtet/; // hier ist weniger besser
function moved(prev, mine) {
  const fine = prev.length < 4 || prev[3] === mine[3] ? (/^Kopf/.test(mine[1]) && /^Kopf/.test(prev[1]) ? 'anders, aber beide Male ruhig genug' : 'anders, weiter in Ordnung') : prev[3] ? 'besser, nicht mehr grenzwertig' : 'schlechter, jetzt knapp am Rand, aber noch in Ordnung';
  const turned = /^Kopf/.test(mine[1]) && /^Kopf/.test(prev[1]) ? ', und er wandert in eine andere Richtung' : '';
  // Kopf in eine andere Richtung, beide Male ruhig genug: Zwei Zentimeter mehr oder weniger sind weder besser noch schlechter
  if (turned && !mine[2] && !prev[2] && Math.abs(split(mine[1])[1] - split(prev[1])[1]) <= apartBy(prev, mine)) return 'kein sicherer Unterschied, er ist kleiner als die Messgenauigkeit';
  if (split(prev[1])[0] !== split(mine[1])[0]) return mine[2] < prev[2] ? `besser${turned}` : mine[2] > prev[2] ? `schlechter${turned}` : mine[2] ? 'anders, aber noch ein Fehler' : fine;
  const d = split(mine[1])[1] - split(prev[1])[1], small = Math.abs(d) <= apartBy(prev, mine) && Math.abs(hipOf(mine[1]) - hipOf(prev[1])) <= 4;
  if (!d && /über \d/.test(mine[1]) && /über \d/.test(prev[1])) return 'beide so groß, dass die Kamera den Unterschied nicht zeigt';
  if (small && prev[2] && mine[2] > prev[2]) return 'nur wenig anders, zählt aber jetzt als wichtig';
  if (small) return !!mine[2] === !!prev[2] ? (mine[3] && prev.length > 3 && !prev[3] && !prev[2] ? 'nur wenig anders, aber jetzt knapp am Rand' : d ? 'kein sicherer Unterschied, er ist kleiner als die Messgenauigkeit' : 'gleich') : mine[2] ? 'nur wenig anders, aber jetzt über der Grenze' : 'nur wenig anders, aber jetzt im Richtbereich';
  if (!mine[2] !== !prev[2]) return mine[2] ? 'schlechter' : 'besser, jetzt im Richtbereich';
  if (!mine[2]) return fine;
  if (/aufgerichtet/.test(mine[1])) { // zwei Messwerte: Nur was über die Messgenauigkeit hinausgeht, zählt, und beide zusammen
    const h = hipOf(mine[1]) - hipOf(prev[1]), way = [Math.abs(d) > noise(mine[1]) ? Math.sign(d) : 0, Math.abs(h) > 4 ? Math.sign(h) : 0], sum = way[0] + way[1];
    return sum < 0 ? `besser${way[0] < 0 ? '' : ' (die Hüfte bleibt weiter hinten)'}, aber noch ein Fehler` : sum > 0 ? 'schlechter' : 'anders, aber noch ein Fehler';
  }
  return LESS.test(mine[1]) && d ? (d < 0 ? 'besser, aber noch ein Fehler' : 'schlechter') : 'anders, aber noch ein Fehler';
}
// Eine Regel für alle Vergleiche: Sagt der Unterschied zwischen zwei Messungen [Name, Wert, Stufe] etwas aus?
const ended = (v) => (/Hände (unter|nur)/.test(v) ? 'nicht ganz ausgeschwungen, die Hände kommen nicht über die Schulter' : 'ganz ausgeschwungen');
function alikeFact(p, q, putt = S?.m.kind === 'putt') {
  if (/^Endposition/.test(p[0])) return ended(p[1]) === ended(q[1]) && !p[2] === !q[2]; // zählt nur, ob ganz ausgeschwungen wird
  const [ta, a] = split(p[1]), [tb, b] = split(q[1]);
  if (!p[2] && !q[2]) {
    if (/^Kopf/.test(p[1]) && /^Kopf/.test(q[1])) return true; // beide ruhig genug, egal in welche Richtung
    if (/^Schläger/.test(p[1]) && /^Schläger/.test(q[1]) && Math.abs((a || 0) - (b || 0)) <= 10) return true;
  }
  return ta === tb && !(Math.abs(a - b) > apartBy(p, q, putt)) && Math.abs(hipOf(p[1]) - hipOf(q[1])) <= 4;
}
// Ganz oben im Ergebnis: Wurde es seit dem letzten Video besser?
function drawSince(c, older) {
  const box = document.querySelector('.since'), r = older.find((q) => (q.src ?? q.id) !== (c.src ?? c.id) && !(q.size && q.size === c.file?.size)); // dasselbe Video noch einmal ausgewertet ist kein Früher
  if (!box || !r) return;
  const mine = factsOf(c.S), was = [...r.result.facts].sort((a, b) => b[2] - a[2]).filter((f) => f[2]).map((f) => f[0]), now = c.S.A.fix.map((f, i) => [c.S.rank[i], f.name]).sort((a, b) => a[0] - b[0]).map((f) => f[1]);
  // Dazu alles, was seitdem neu zum Fehler wurde oder keiner mehr ist
  const turned = mine.filter((f) => { const a = r.result.facts.find((q) => q[0] === f[0]); return a && !a[2] !== !f[2]; }).map((f) => f[0]);
  // Was oben mitgezählt wird, steht unten auch
  const counted = mine.filter((f) => { const a = r.result.facts.find((q) => q[0] === f[0]); return a && /^(besser|schlechter)|jetzt knapp|jetzt als wichtig/.test(moved(a, f)); }).map((f) => f[0]);
  const rows = [...new Set([...was.slice(0, 2), ...now.slice(0, 1), ...turned, ...counted])].map((n) => [n, r.result.facts.find((f) => f[0] === n), mine.find((f) => f[0] === n)]).filter(([, a, b]) => a && b);
  box.hidden = false;
  // Zusammen ausgewählte Videos haben kein Früher und Später
  const pair = r.group === c.group && Math.abs(r.added - c.added) < 60000, all = mine.map((f) => [r.result.facts.find((q) => q[0] === f[0]), f]).filter(([a]) => a).map(([a, b]) => moved(a, b)), up = all.filter((t) => /^besser/.test(t)).length, down = all.filter((t) => /^schlechter/.test(t)).length, rim = all.filter((t) => /jetzt knapp/.test(t)).length, past = all.filter((t) => /^nur wenig.*über der Grenze/.test(t)).length, worse = all.filter((t) => /jetzt als wichtig/.test(t)).length;
  // Kaum anders und trotzdem ein neuer Fehler: Das gehört in den ersten Satz, sonst widerspricht er der Überschrift
  const extra = past ? ` ${past === 1 ? 'Ein Wert liegt' : `${past} Werte liegen`} jetzt knapp über der Grenze.` : worse ? ` ${worse === 1 ? 'Ein Fehler ist' : `${worse} Fehler sind`} aber etwas größer als damals.` : '';
  const total = !all.length ? '' : (!up && !down ? `Insgesamt etwa gleich gut${rim ? `, ${rim === 1 ? 'ein Wert ist' : `${rim} Werte sind`} jetzt knapp am Rand` : ''}.` : up && down ? `Insgesamt gemischt: ${up} besser, ${down} schlechter.` : up && (past || worse) ? `Insgesamt gemischt: ${up === 1 ? 'Ein Wert ist' : `${up} Werte sind`} besser.` : up ? `Insgesamt besser${up > 1 ? ` (${up} Werte)` : ''}.` : `Insgesamt ${mine.some((f) => f[2]) ? '' : 'etwas '}schlechter${down > 1 ? ` (${down} Werte)` : ''}${mine.some((f) => f[2]) ? '' : ', aber alles noch in Ordnung'}.`) + extra;
  const all2 = box.closest('.others')?.querySelector('summary'); if (all2 && total) all2.textContent = `Im Vergleich ${pair ? `mit „${title(r)}“` : 'zum letzten Video'}: ${total.replace(/^Insgesamt gemischt: /, 'gemischt, ').replace(/^Insgesamt /, '').replace(/\.$/, '')}`;
  box.replaceChildren(el('b', { textContent: `${pair ? `Gegenüber „${title(r)}“ (gleichzeitig ausgewählt)` : `Seit dem letzten ${isPutt(c) ? 'Putt' : 'Schwung'} (${when(r.added)})`}${total ? `: ${total}` : ''}` }), ...(rows.length ? [el('details', {}, el('summary', { textContent: 'Was sich geändert hat' }), ...rows.map(([n, a, b]) => el('p', { textContent: `${plain(n, c.S.m)}: ${moved(a, b)}` }, el('small', { textContent: `${pair ? 'dort' : 'damals'} ${a[1]}, ${pair ? 'hier' : 'jetzt'} ${b[1]}` }))))] : [el('p', { textContent: was.length || now.length ? 'Die Punkte von damals lassen sich hier nicht vergleichen.' : 'Damals wie heute kein klarer Fehler.' })]), ...(total && Math.max(c.S.m.offAxis, r.result.tilt ?? 0) > 25 ? [el('p', { textContent: SKEW })] : []));
}
const SKEW = 'Mindestens ein Video ist schräg gefilmt. Kleinere Unterschiede können allein daran liegen.';

// Was die weniger klaren Zahlen bedeuten
const MEANS = {
  'Schläger am höchsten Punkt': 'So weit fehlt dem Schläger oben noch bis zur Waagerechten, oder so weit geht er darüber hinaus.',
  'Weg der Hände im Abschwung': 'So viel näher am Ball kommen die Hände herunter, als sie hochgegangen sind.',
  'Körperwinkel im Treffmoment': 'So viel hast du dich seit dem Ansprechen aufgerichtet, und so weit ist die Hüfte gewandert.',
  Tempo: 'So viel länger dauert das Ausholen als der Weg zurück zum Ball.',
  Endposition: 'So weit schaut die Hüfte am Ende zum Ziel. 90° heißt: ganz.',
  'Unterarme und Schaft': 'So stark knickt es an den Händen zwischen Unterarmen und Putter.',
  'Rück- und Durchschwung': 'So weit läuft der Putter nach dem Ball, verglichen mit dem Ausholen.',
};
// Vom Richtwert nur der erste Satz
const aim = (goal = '') => goal.split(/\. (?=[A-ZÄÖÜ])/)[0];
// Fürs Ziel gilt eine feste Zahl: die Grenze bei gerader Kamera. Die Reserve bei schräger Kamera steht nur dahinter
const steady = (goal = '') => { const q = goal.match(/Bei gerader Kamera wären es (\d+) cm\. Dazu kommen hier etwa (\d+) cm/), t = aim(goal); return q ? t.replace(/(höchstens|bis) \d+ cm/, `$1 ${q[1]} cm`) : t; };
// ---------- Trainingsziel ----------
// Je Person und Art eins: ein Punkt, an dem man ein paar Wochen übt. Jedes neue Video sagt, wie weit man ist
const aims = () => { try { return JSON.parse(localStorage.getItem('golf-ziel')) ?? {}; } catch { return {}; } };
const aimKey = (c) => `${isPutt(c) ? 'putt' : 'swing'}|${golfer(c)}`;
function setAim(c, f) {
  const all = aims();
  if (f) all[aimKey(c)] = { id: c.id, name: f.name, rule: f.id, label: plain(f.name, c.S.m), goal: steady(f.goal), edge: f.near && f.edge ? f.edge : '', fact: factsOf(c.S).find((q) => q[0] === f.name), view: c.S.m.view, club: clubName(c), added: c.added }; else delete all[aimKey(c)];
  try { localStorage.setItem('golf-ziel', JSON.stringify(all)); } catch (e) { console.error(e); }
  const { t } = S; present(c.S); if (t != null) goTo(t);
  if (f) requestAnimationFrame(() => document.querySelector('.aimBox')?.scrollIntoView({ block: 'start' })); // sonst sieht man nicht, dass sich etwas getan hat
}
function aimBox(c, lead) {
  const z = aims()[aimKey(c)];
  if (!z || c.S.m.ball?.state === 'stays' || (c.id !== z.id && c.added < z.added)) return [];
  const now = factsOf(c.S).find((q) => q[0] === z.name), first = c.id === z.id, off = Boolean(now && (now[2] || (now[3] && z.fact?.[3]))), other = Boolean(z.club && clubName(c) && z.club !== clubName(c)), how = first || !now ? '' : moved(z.fact, now), end = el('button', { className: 'other', textContent: now && !off && !first && !other ? 'Geschafft, Ziel abschließen' : 'Ziel beenden', onclick: () => setAim(c, null) });
  // Wurde am Startvideo etwas korrigiert, gilt der neue Startwert
  if (first && now && now[1] !== z.fact[1]) { z.fact = now; try { localStorage.setItem('golf-ziel', JSON.stringify({ ...aims(), [aimKey(c)]: z })); } catch (e) { console.error(e); } }
  // Die Grenze hängt von Kamera, Größe und Schläger ab: Es gilt die von diesem Video
  const full = [...c.S.A.fix, ...c.S.A.good].find((q) => q.name === z.name)?.goal ?? '', goal = steady(full) || z.goal, more = full && steady(full) !== aim(full) ? ' Die Kamera stand hier schräg, deshalb lässt die App bei diesem Video etwas mehr gelten.' : '', urgent = !first && now?.[2] && lead && lead.name !== z.name;
  return [el('div', { className: 'sum aimBox' }, el('b', { textContent: `Dein Ziel: ${plain(z.name, c.S.m)}` }), ...(first
    ? [el('p', { textContent: z.edge ? `Start: ${z.fact[1]}, das ist grenzwertig. ${/^ab \d/.test(z.edge) ? `Dein Ziel: ${z.edge.replace(/ oder (?=\d)/g, ' und unter ').replace(/\bab (?=\d)/g, 'unter ')}` : `Grenzwertig ist es ${z.edge}`}.` : `Start: ${z.fact[1]}. ${z.goal}.${more}` }), el('p', { className: 'soft', textContent: isKid(c.S.m) ? 'Spielt dafür das Spiel von oben, ein paar Minuten und nur solange es Spaß macht. In zwei bis drei Wochen filmt ihr wieder aus derselben Richtung.' : `${softs()[golfer(c)] ? 'Übe zwei- bis dreimal pro Woche fünf Minuten nur das, und nur solange nichts wehtut.' : 'Übe dreimal pro Woche etwa zehn Minuten nur das.'} Film dich nach ein bis zwei Wochen wieder aus derselben Richtung, dann steht hier, wie weit du bist.` })]
    : !now ? [el('p', { textContent: `In diesem Video war das nicht zu messen.${z.view === c.S.m.view ? '' : ` Film dafür wieder ${VIEW[z.view]}.`}` })]
      : [el('p', { textContent: `${now[2] ? 'Noch nicht im Richtbereich' : off ? 'Noch knapp am Rand' : now[3] ? 'Im Richtbereich, aber knapp am Rand' : 'Im Richtbereich'}. Start (${when(z.added)}): ${z.fact[1]}. Hier: ${now[1]}.` }), el('p', { className: 'soft', textContent: `Gegenüber dem Start: ${how}. ${goal}${goal !== z.goal ? ' (beim Start etwas anders, weil Größe oder Schläger anders waren)' : ''}.${more}${urgent ? ' Oben steht ein anderer Punkt zuerst, weil er in deinen Videos mehrmals vorkommt oder deutlicher ist.' : ''}${other ? ` Gestartet bist du mit ${z.club}, hier ist es ${clubName(c)}. Ob das Ziel geschafft ist, zeigt erst ein Video mit demselben Schläger.` : off ? '' : ' Ein guter Versuch kann Zufall sein. Film am besten noch zwei, bevor du das Ziel abschließt.'}` })]), end)];
}
// Die ersten zwei Zahlen eines Werts mit ihrer Einheit und dem, was sie misst (Körperteil und Richtung), für die Tabelle
const numbers = (v) => { const q = v.split(/, |\. | \(/).flatMap((t) => { const n = t.match(/(\d+(?:,\d+)?) ?(°|cm|×|: 1)?/); return n ? [[n[1], n[2] ?? '', t.replace(n[0], '').replace(/\)$/, '').replace(/^über\s+(\S*drehung)$/, '$1 (mindestens)').replace(/\büber (?=zum|$)/, 'mindestens ').replace(/\betwa\b/, '').replace(/\s+/g, ' ').replace(/ um(?= gebeugt|$)/, '').replace(/ über (?=zum)/, ' mindestens so weit ').trim()]] : []; }); return [0, 1].flatMap((i) => q[i] ?? ['', '', '']); };
// Alle Zahlen dieser Person zum Einfügen in eine Tabelle
async function copyTable(c) {
  const list = (await store.all().catch(() => [])).filter((r) => r.result?.facts && isPutt(r) === isPutt(c) && golfer(r) === golfer(c)).sort((a, b) => a.added - b.added || (a.pick ?? 0) - (b.pick ?? 0));
  const text = [['Person', 'Ausgewertet am', 'Uhrzeit', 'Video', 'Perspektive', 'Schläger', 'Art', 'Messung', 'Wert', 'Zahl', 'Einheit', 'Was', 'Zweite Zahl', 'Zweite Einheit', 'Zweites Was', 'Richtwert', 'Urteil'], ...list.flatMap((r) => r.result.facts.map(([n, v, l, near]) => [golfer(r) || 'ich', new Date(r.added).toLocaleDateString('de-DE'), new Date(r.added).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }), r.name ? `${r.name}${r.nr ? ` (Video ${r.nr})` : ''}` : title(r), VIEW[r.result.view], isPutt(r) ? 'Putter' : clubName(r) || 'keine Angabe', r.result.practice ? 'Probe' : 'echter Schlag', plain(n, c.S.m), v, ...numbers(v), r.result.goals?.[n] ?? '', l ? 'zu verbessern' : near ? 'grenzwertig' : 'passt']))].map((q) => q.join('\t')).join('\n');
  try { await navigator.clipboard.writeText(text); await ask('Kopiert', `${list.length === 1 ? (isPutt(c) ? 'Ein Putt' : 'Ein Schwung') : `${list.length} ${isPutt(c) ? 'Putts' : 'Schwünge'}`} mit allen Zahlen. Füg sie in Numbers, Excel oder Notizen ein.`, [['Verstanden', 'ok']]); }
  catch { const box = el('textarea', { className: 'shareText', readOnly: true, rows: 8, value: text }); await ask('Zum Kopieren markieren', [box], [['Fertig', 'ok']]); }
}
// Der Wert, der seiner oberen Grenze am nächsten kommt, ab der Hälfte. Nur wo die Grenze eine einzelne Zahl ist, sonst wäre der Vergleich schief
const tightest = (A) => A.good.map((g) => { const b = band(g.goal), v = split(g.value)[1]; return b && b[0] === 0 && b[1] > 0 && Number.isFinite(b[1]) && !/kein Fehler|jenseits|vom Ball weg/.test(g.value) && v < b[1] ? [g, v / b[1]] : null; }).filter((q) => q && q[1] >= 0.5).sort((a, b) => b[1] - a[1])[0]?.[0];
// Grüner Bereich im Verlauf: die Zahlen aus dem Richtwert
function band(goal) {
  const num = (q) => +q.replace(',', '.'), text = goal ?? '', two = text.match(/(?:Richtwert|Üblich sind) ([\d,]+)-? bis ([\d,]+)/), low = text.match(/Richtwert (?:ab|mindestens) ([\d,]+)/), high = aim(text).match(/(?:Richtwert|In Ordnung|höchstens|unter|bis)[: ]+(?:bis |unter |höchstens )?([\d,]+)/);
  return two ? [num(two[1]), num(two[2])] : low ? [num(low[1]), Infinity] : /jenseits/.test(text) ? null : high ? [0, num(high[1])] : null;
}
// Verlaufslinie, links das älteste Video, rechts das neueste
function trend(name, value, all, newer) {
  // In Worten: gegenüber dem Video direkt davor
  const row = (r) => r?.result.facts.find((f) => f[0] === name), prev = row(all.find((r) => !newer(r) && row(r))), mine = factsOf(S).find((f) => f[0] === name), words = [];
  const goalOf = [...S.A.fix, ...S.A.good].find((g) => g.name === name)?.goal, most = /aufgerichtet/.test(value) ? +(goalOf?.match(/Hüfte höchstens (\d+) cm/)?.[1] ?? 0) : 0, hip = most > 0 && hipOf(value) > most, num = (v) => (hip ? hipOf(v) : split(v)[1]), unitOf = hip ? ' cm' : unit(value);
  if (/aufgerichtet/.test(value)) words.push(el('span', { className: 'mean', textContent: hip ? 'Die Linie zeigt, wie weit die Hüfte zum Ball kommt, denn das fällt hier auf. Das Aufrichten steht in den Zahlen darunter.' : 'Die Linie zeigt nur das Aufrichten. Der Weg der Hüfte steht in den Zahlen darunter.' }));
  const same = (v) => split(v.replace(/\. Hände (unter|nur) .*$/, ''))[0]; // bei der Endposition zeigt die Linie die Hüfte, egal wo die Hände enden
  if (prev && mine && same(prev[1]) === same(value)) words.push(el('span', { className: 'mean', textContent: `gegenüber dem Video davor: ${moved(prev, mine)}` }));
  const text = same(value), now = num(value), side = (late) => all.filter((r) => newer(r) === late).map((r) => r.result.facts.find((f) => f[0] === name)).filter(Boolean).map((f) => [same(f[1]), num(f[1])]).filter(([t, n]) => t === text && !Number.isNaN(n)).map(([, n]) => n).reverse(), good = hip ? [-Infinity, most] : band(goalOf);
  const before = side(false), after = side(true);
  if (!(before.length + after.length) || Number.isNaN(now)) return words;
  const v = [...before, now, ...after], edges = good ? good.filter((q) => Number.isFinite(q)) : [], lo = Math.min(...v, ...edges), hi = Math.max(...v, ...edges), pad = Math.max(0.15 * (hi - lo), noise(value) / 2);
  const W = 320, H = 120, Y = (q) => 14 + ((hi + pad - q) / (hi - lo + 2 * pad)) * (H - 28), X = (i) => 22 + (i * (W - 44)) / (v.length - 1), t = (q) => String(q).replace('.', ',').replace('-', '−');
  const top = good ? Math.max(0, Number.isFinite(good[1]) ? Y(good[1]) : 0) : 0, low = good ? Math.min(H, good[0] > 0 ? Y(good[0]) : H) : 0;
  const box = el('span', { className: 'trend' });
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Verlauf: ${v.map(t).join(', ')}${good ? '. Grün ist der Richtbereich' : ''}">${good ? `<rect x="0" y="${top.toFixed(1)}" width="${W}" height="${Math.max(0, low - top).toFixed(1)}"/>` : ''}<polyline points="${v.map((q, i) => `${X(i).toFixed(1)},${Y(q).toFixed(1)}`).join(' ')}"/>${v.map((q, i) => `<circle class="${good && (q < good[0] || q > good[1]) ? 'out' : ''}" cx="${X(i).toFixed(1)}" cy="${Y(q).toFixed(1)}" r="${i === before.length ? 7 : 4}"/><text x="${X(i).toFixed(1)}" y="${(Y(q) < 34 ? Y(q) + 22 : Y(q) - 11).toFixed(1)}" text-anchor="middle">${t(q)}${unitOf}</text>`).join('')}</svg>`;
  const dates = [...all.filter((q) => row(q)), current].map((q) => q.added).sort((a, b) => a - b), one = new Date(dates[0]).toDateString() === new Date(dates.at(-1)).toDateString(), short = (d) => (one ? new Date(d).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr' : new Date(d).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' }));
  return [box, el('small', { className: 'from ends' }, el('span', { textContent: short(dates[0]) }), el('span', { textContent: after.length ? short(dates.at(-1)) : 'dieses Video' })), ...words];
}

// Dieselben Messungen aus früheren Videos, gleiche Art und gleiche Perspektive
async function drawPast(c, box) {
  const bytes = (r) => r.size ?? r.file?.size, copy = (a, b) => bytes(a) && bytes(a) === bytes(b) && (a.src ?? a.id) !== (b.src ?? b.id) && (a.pick ?? 0) === (b.pick ?? 0); // dasselbe Video noch einmal ausgewertet
  const all = (await store.all()).filter((r) => r.id !== c.id && r.result?.facts && !r.result.practice && isPutt(r) === isPutt(c) && alike(r, c) && r.result.view === c.S.m.view).sort((a, b) => ((a.src ?? a.id) === (b.src ?? b.id) ? 0 : b.added - a.added) || (b.pick ?? 0) - (a.pick ?? 0)).filter((r, i, l) => !copy(r, c) && !l.slice(0, i).some((q) => copy(r, q))).slice(0, 8);
  const newer = (r) => ((r.src ?? r.id) !== (c.src ?? c.id) && r.added !== c.added ? r.added > c.added : (r.pick ?? 0) > (c.pick ?? 0)); // im selben Video zählt, was früher zu sehen ist
  if (current !== c) return;
  const twin = (await store.all()).find((r) => r.id !== c.id && r.result && copy(r, c));
  if (current !== c) return;
  if (twin) document.querySelector('.since')?.before(el('p', { className: 'soft', textContent: `${twin.added > c.added ? 'Dasselbe Video hast du später noch einmal ausgewertet' : 'Dasselbe Video hast du schon einmal ausgewertet'} („${title(twin)}“, ${when(twin.added)}). ${golfer(twin) === golfer(c) ? 'Im Verlauf zählt es nur einmal.' : `Dort steht es unter ${golfer(twin) ? `„${golfer(twin)}“` : 'deinem eigenen Verlauf'}, hier zählt es extra für ${golfer(c) || 'dich'}. Stimmt die Person nicht, ändere sie bei „Angaben ändern“.`}` }));
  if (!all.length) {
    // Sagen, warum nichts verglichen wird, wenn es doch schon andere Videos gibt
    const others = (await store.all()).filter((r) => (r.src ?? r.id) !== (c.src ?? c.id) && !copy(r, c) && r.result?.facts && !r.result.practice && isPutt(r) === isPutt(c) && golfer(r) === golfer(c)), say = document.querySelector('.since');
    if (!others.length || !say || current !== c || twin) return; // der Satz über das doppelte Video reicht
    others.push(...(await store.all()).filter((r) => r.id !== c.id && (r.src ?? r.id) === (c.src ?? c.id) && r.result?.facts && !r.result.practice && isPutt(r) === isPutt(c) && golfer(r) === golfer(c)));
    const turnedTo = others.some((r) => r.result.view === c.S.m.view);
    say.hidden = false; say.classList.remove('sum');
    say.replaceChildren(el('p', { className: 'soft', textContent: turnedTo ? `Kein Abgleich mit deinen anderen Videos: Dort ist ein anderer Schläger eingetragen (${[...new Set(others.filter((r) => r.result.view === c.S.m.view).map((r) => clubName(r) || 'keine Angabe'))].join(', ')}). Den Schläger kannst du unten bei „Angaben ändern“ umstellen.${verdict(c) ? ' Das Fazit zählt nur die Videos mit demselben Schläger.' : ''}` : 'Kein Abgleich mit deinen anderen Videos: Die Kamera stand dort auf einer anderen Seite.' }));
    return;
  }
  if (c.S.m.ball?.state === 'stays') return; // ein Probeschwung ist kein Fortschritt und kein Rückschritt, er hat auch keinen Verlauf
  drawSince(c, all.filter((r) => !newer(r)));
  box.hidden = false;
  // Zuerst das, woran gearbeitet wird: alles, was einmal ein Punkt oder grenzwertig war. Der Rest auf Antippen
  const target = aims()[aimKey(c)]?.name, mine = factsOf(c.S), busy = ([name, , level, near]) => name === target || level || near || all.some((r) => r.result.facts.some((f) => f[0] === name && (f[2] || f[3])));
  const line = ([name, value, level]) => el('div', {}, el('b', { textContent: `${plain(name, c.S.m)}${name === target ? ' (dein Ziel)' : ''}` }), ...usual(name, value, all), ...((q) => (q.length ? q : [el('span', { className: 'mean', textContent: 'Kein Diagramm: In den anderen Videos ging die Bewegung in eine andere Richtung oder war nicht messbar.' })]))(trend(name, value, all, newer)),
    el('details', { className: 'src' }, el('summary', { textContent: 'Alle Werte' }), ...[...all.filter(newer).map((r) => [r, r.result.facts.find((f) => f[0] === name)]), [null, [name, value, level]], ...all.filter((r) => !newer(r)).map((r) => [r, r.result.facts.find((f) => f[0] === name)])].filter(([, f]) => f)
      .map(([r, f]) => el('span', { className: `lvl${f[2]}${r ? '' : ' me'}`, textContent: `${r ? r.name || `${r.nr ? `Video ${r.nr}, ` : ''}${r.swings?.length > 1 && r.pick != null ? `${isPutt(r) ? 'Putt' : 'Schwung'} ${r.pick + 1}, ` : ''}${when(r.added)}` : `dieses Video${c.S.m.ball?.state === 'stays' ? ' (Probe)' : ''}`}: ${f[1]}` }))));
  const first = mine.filter(busy).sort((a, b) => (b[0] === target) - (a[0] === target) || b[2] - a[2]), rest = mine.filter((f) => !busy(f));
  box.querySelector('.past').replaceChildren(el('p', { className: 'soft', textContent: `${isPutt(c) ? 'Putts' : 'Schwünge'} aus derselben Perspektive${clubName(c) ? ` mit demselben Schläger (${clubName(c)})` : ''}. Der grüne Streifen ist der Richtbereich, der große Punkt dieses Video.${all.some((r) => (r.opts?.tall || 0) !== (c.opts.tall || 0)) ? ' Nicht alle sind mit derselben Körpergröße gerechnet, Zentimeter lassen sich dann nur grob vergleichen.' : ''}` }),
    ...first.map(line), ...(rest.length ? [first.length ? el('details', { className: 'src' }, el('summary', { textContent: `Immer in Ordnung (${rest.length})` }), ...rest.map(line)) : el('div', {}, ...rest.map(line))] : []));
}

// Knöpfe unter der Überschrift: korrigieren, vergleichen, benennen
function tools(c) {
  const say = el('p', { className: 'soft', role: 'status' });
  const panel = el('div', { className: 'fixit', hidden: true },
    el('p', { textContent: 'Eine Stelle falsch erkannt? Such mit dem Regler und den Pfeilen ‹ › das richtige Bild. Tippe dann an, was es zeigt:' }),
    el('div', { className: 'row' }, ...MARKS.map(([k, a, b]) => { const n = isPutt(c) ? b : a, q = el('button', { textContent: n, onclick: (e) => setMark(k, S.t * S.slow, say, e.currentTarget) }); q.setAttribute('aria-label', `Dieses Bild ist: ${n}`); return q; })),
    ...(MARKS.some(([k]) => c.opts[k] != null) ? [el('button', { textContent: 'Alles wieder automatisch', onclick: (e) => setMark(null, null, say, e.currentTarget) })] : []), say,
    el('p', { textContent: `Falsche Stelle, Perspektive oder Spielseite?` }),
    el('button', { textContent: 'Ausschnitt und Einstellungen ändern', onclick: () => { pause(); c.error = null; adjust(c); } }));
  const fix = el('button', { textContent: 'Korrigieren', onclick: () => {
    pause(); deactivate();
    panel.hidden = !panel.hidden; fix.setAttribute('aria-expanded', !panel.hidden);
    reading(false, !panel.hidden);
    // Erst wenn die Bilder ihre neue Größe haben, stimmt die Stelle
    if (!panel.hidden) requestAnimationFrame(() => requestAnimationFrame(() => panel.scrollIntoView({ block: 'start' })));
  } });
  // Nach einer neuen Auswertung bleibt das vorige Ergebnis erreichbar, solange die Seite offen ist
  const swap = c.old && el('button', { className: 'other', textContent: 'Voriges Ergebnis zurückholen', onclick: async () => { const now = { S: c.S, opts: c.opts, range: c.range, swings: c.swings, pick: c.pick }, old = c.old; Object.assign(c, old, { old: now }); await keep(c); select(c); } });
  fix.setAttribute('aria-expanded', false);
  return el('div', { className: 'tools' }, el('div', { className: 'row' }, fix, el('button', { textContent: 'Vergleichen', onclick: () => pickRival(c) }), el('button', { textContent: c.name ? 'Umbenennen' : 'Benennen', onclick: () => rename(c) }), el('button', { textContent: 'Teilen', onclick: () => shareResult(c) })), ...(swap ? [swap] : []), panel);
}

// Beginn, höchsten Punkt oder Treffmoment von Hand setzen (Sekunde im Video) oder mit null wieder automatisch suchen
async function setMark(key, t, say, button) {
  const c = current; pause(); button.disabled = true; say.textContent = 'Wird neu berechnet …';
  await breathe();
  try {
    const { hit, top, begin, end, auto, ...rest } = c.opts, found = Object.fromEntries([['begin', 'start'], ['top', 'top'], ['hit', 'impact'], ['end', 'finish']].map(([k, q]) => [k, S.m.time(S.m.ph[q]) * S.slow]));
    // auto: wo die App die Stelle selbst gesehen hat, für den Hinweis bei großer Abweichung
    const opts = key ? { ...c.opts, auto: auto ?? found, [key]: t } : rest;
    const made = await build(S.raw, opts, null, S.slow);
    // Rückt dabei auch eine andere Stelle, soll das dastehen
    const also = MARKS.map(([k, a, b]) => [k, isPutt(c) ? b : a, { begin: 'start', top: 'top', hit: 'impact', end: 'finish' }[k]]).filter(([k, , q]) => k !== key && key && q).map(([, n, q]) => [n, c.S.m.time(c.S.m.ph[q]) * c.S.slow, made.m.time(made.m.ph[q]) * made.slow]).filter(([, x, y]) => Math.abs(x - y) > 0.02 * made.slow).map(([n, x, y]) => `Auch „${n}“ ist verschoben: ${secs(x)} → ${secs(y)}`);
    c.changed = Object.assign([...also, ...shifted(factsOf(c.S), factsOf(made), made.m)], { back: !key }); c.opts = opts; c.S = made;
    await keep(c);
    if (current !== c) return;
    present(made); goTo(key ? t / made.slow : made.m.time(made.m.ph.impact)); // genau das gewählte Bild zeigen
  } catch (e) { if (!(e instanceof SwingError)) console.error(e); say.textContent = e.message; button.disabled = false; say.scrollIntoView({ block: 'nearest' }); }
}

// Wer ist zu sehen, und wie groß? Verlauf und Fazit zählen nur Videos desselben Spielers
function whoBox(c) {
  const known = [...new Set([...Object.keys(heights()), ...clips.map(golfer)])].filter(Boolean);
  const name = el('input', { type: 'text', maxLength: 30, value: golfer(c), placeholder: 'leer: du selbst' }), tall = el('input', { type: 'number', inputMode: 'numeric', min: 80, max: 230, value: c.opts.tall || '', placeholder: 'zum Beispiel 175' });
  name.setAttribute('list', 'players');
  name.oninput = () => { const h = heights()[name.value.trim()]; if (h) tall.value = h; easy.checked = Boolean(softs()[name.value.trim()]); };
  const easy = el('input', { type: 'checkbox', checked: Boolean(softs()[golfer(c)]) });
  const say = el('p', { className: 'soft', role: 'status' });
  const save = el('button', { textContent: 'Übernehmen', onclick: async () => {
    const who = name.value.trim(), h = Math.round(+tall.value) || 0;
    if (h && (h < 80 || h > 230)) { say.textContent = 'Bitte die Größe in Zentimetern eingeben, zum Beispiel 175.'; return; }
    save.disabled = true;
    const eased = Boolean(softs()[who]) !== easy.checked;
    setHeight(who, h); setSoft(who, easy.checked);
    $('personName').value = who; $('personTall').value = h || ''; setPerson(who, true); // Vorschlag für das nächste Video
    // Das Ziel, das mit diesem Video begann, gehört zur richtigen Person
    if (who !== golfer(c)) { const all = aims(); for (const k of ['swing', 'putt']) { const from = `${k}|${golfer(c)}`, z = all[from]; if (z && clips.some((q) => q.src === c.src && q.id === z.id)) { all[`${k}|${who}`] ??= z; delete all[from]; } } try { localStorage.setItem('golf-ziel', JSON.stringify(all)); } catch (e) { console.error(e); } drawGoals(); }
    await rejudge(c, clips.filter((q) => q.src === c.src && q.S), { player: who, tall: h }, eased ? (easy.checked ? 'Du siehst jetzt sanfte Übungen. An den Messwerten ändert das nichts.' : 'Du siehst wieder die normalen Übungen. An den Messwerten ändert das nichts.') : undefined);
  } });
  name.onkeydown = tall.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); save.click(); } };
  return el('details', { className: 'src who' }, el('summary', { textContent: `Zu sehen: ${golfer(c) || 'du'}${c.opts.tall ? `, ${c.opts.tall} cm groß` : ', Größe nicht angegeben'}` }),
    el('p', { className: 'soft', textContent: 'Mit der Körpergröße stimmen die Zentimeter besser, vor allem bei Kindern. Ohne Angabe rechnet die App mit 175 cm. Filmst du mehrere Leute, trag einen Namen ein: Verlauf und Fazit bleiben dann getrennt. Gilt für das ganze Video und als Vorschlag für die nächsten.' }),
    el('label', {}, 'Name', name), el('datalist', { id: 'players' }, ...known.map((value) => el('option', { value }))), el('label', {}, 'Größe in cm', tall), el('label', { className: 'check' }, easy, 'Rücken oder Gelenke empfindlich, künstliches Gelenk? Sanfte Übungen zeigen'), save, say);
}
// Was hat eine Änderung von Hand bewirkt? Nur Werte und Urteile, die jetzt anders sind
function shifted(was, now, m) {
  return [...new Set([...was, ...now].map((f) => f[0]))].map((n) => {
    const a = was.find((f) => f[0] === n), b = now.find((f) => f[0] === n);
    if (a && b && a[1] === b[1] && a[2] === b[2] && !a[3] === !b[3]) return null;
    return `${plain(n, m)}: ${a && b && a[1] === b[1] ? b[1] : `${a ? a[1] : 'nicht gemessen'} → ${b ? b[1] : 'nicht mehr gemessen'}`}${!a?.[2] === !b?.[2] ? '' : !b ? ', also auch nicht beurteilt' : b[2] ? ', jetzt ein Punkt zum Verbessern' : ', jetzt kein Fehler mehr'}${a?.[2] && b?.[2] && a[2] !== b[2] ? (b[2] > a[2] ? ', jetzt ein deutlicher Fehler statt einer kleinen Abweichung' : ', jetzt nur noch eine kleine Abweichung') : ''}${b && !b[2] && !a?.[3] !== !b[3] ? (b[3] ? ', jetzt grenzwertig' : a && !a[2] ? ', jetzt im Richtbereich' : '') : ''}`;
  }).filter(Boolean);
}
// Nur neu beurteilen, die Messung bleibt
async function rejudge(c, list, more, soft) {
  pause(); await breathe();
  try {
    for (const x of list) { const opts = { ...x.opts, ...more }, made = await build(x.S.raw, opts, null, x.S.slow, x.S.solver.arms.pack()); if (x === c) c.changed = Object.assign(shifted(factsOf(c.S), factsOf(made), made.m), { club: 'club' in more, soft }); x.opts = opts; x.S = made; await keep(x); }
    if (current === c) present(c.S);
  } catch (e) { console.error(e); await ask('Das hat nicht geklappt', e.message, [['Verstanden', 'ok']]); }
}
// Anderer Schläger: für diesen Schwung oder für alle offenen aus demselben Video
// Vorschlag für das nächste Video wird er nur, wenn es das neueste dieser Person ist
const useClub = async (c, k, all = false) => { const saved = await store.all().catch(() => []), newest = [...clips, ...saved].every((q) => isPutt(q) || golfer(q) !== golfer(c) || !(q.added > c.added)); if (newest) keepClub(golfer(c), k); if (newest && golfer(c) === person) { clubTold = false; setClub(k); } return rejudge(c, all ? clips.filter((q) => q.src === c.src && q.S && !isPutt(q)) : [c], { club: k, clubGuess: false }); };
// Zeitlupe umstellen, ohne das Video neu auszulesen. Gilt für alle offenen Schwünge aus demselben Video
async function setSlow(c, n) {
  pause(); await breathe();
  try {
    for (const x of clips.filter((q) => q.src === c.src && q.S && !isPutt(q))) { const opts = { ...x.opts, slow: String(n) }, made = await build(x.S.raw, opts, null, n); x.opts = opts; x.S = made; await keep(x); }
    if (current === c) present(c.S);
  } catch (e) { if (!(e instanceof SwingError)) console.error(e); await ask('Das passt nicht', e.message, [['Verstanden', 'ok']]); }
}

async function rename(c) {
  const said = await askName(c);
  if (!said) return;
  Object.assign(c, said);
  await keep(c);
  drawTabs('result'); drawNotes();
}
// Fragt Name und Notiz ab. Liefert beides oder null
async function askName(c) {
  const name = el('input', { type: 'text', maxLength: 40, value: c.name ?? '', placeholder: isPutt(c) ? 'zum Beispiel 3 Meter bergauf' : 'zum Beispiel Eisen 7' }), note = el('textarea', { maxLength: 300, rows: 3, value: c.note ?? '', placeholder: isPutt(c) ? 'zum Beispiel: auf ruhigen Kopf geachtet' : 'zum Beispiel: auf langen linken Arm geachtet' });
  if (!await ask('Name und Notiz', [el('label', {}, 'Name', name), el('label', {}, 'Notiz', note)], [['Speichern', 'ok'], ['Abbrechen', '']])) return null;
  return { name: name.value.trim(), note: note.value.trim() };
}

function drawTrack() {
  const { m, A } = S;
  const ticks = [['Ansprechen', m.time(m.ph.start)], [m.kind === 'putt' ? 'Umkehrpunkt' : 'Höchster Punkt', m.time(m.ph.top)], ['Treffmoment', m.time(m.ph.impact)], [m.kind === 'putt' ? 'Ende' : 'Finish', finishTime(S)]];
  $('ticks').replaceChildren(...ticks.map(([n, t]) => { const b = el('button', { textContent: n, title: 'Zu dieser Stelle', onclick: () => { pause(); deactivate(); goTo(t); } }); b.dataset.short = { 'Höchster Punkt': 'Oben', Umkehrpunkt: 'Umkehr', Treffmoment: 'Treffen', Ansprechen: 'Beginn' }[n] ?? n; b.setAttribute('aria-label', n); b.dataset.at = (t - m.t0) / (m.end - m.t0); return b; }));
  $('marks').replaceChildren(...A.fix.map((f, i) => el('button', { className: `badge lvl${f.level}`, textContent: S.rank?.[i] ?? i + 1, title: f.title, onclick: () => activate(i, false, true) })));
  placeTrack();
}
// Marken und Beschriftungen so verteilen, dass nichts übereinander liegt
function placeTrack() {
  if (!S || $('result').hidden) return;
  const { m, A } = S, W = $('track').clientWidth;
  if (!W) return;
  const spread = (xs, gap, lo, hi) => {
    const x = xs.slice();
    for (let i = 0; i < x.length; i++) x[i] = Math.max(x[i], i ? x[i - 1] + gap(i) : lo(0));
    for (let i = x.length - 1; i >= 0; i--) x[i] = Math.min(x[i], i < x.length - 1 ? x[i + 1] - gap(i + 1) : hi(i));
    return x;
  };
  const marks = [...$('marks').children], size = marks[0]?.offsetWidth ?? 0;
  spread(A.fix.map((f) => ((f.t - m.t0) / (m.end - m.t0)) * W), () => size + 6, () => size / 2, () => W - size / 2).forEach((x, i) => { marks[i].style.left = `${x}px`; });
  const ticks = [...$('ticks').children], half = ticks.map((t) => t.offsetWidth / 2);
  // Kurze Striche zeigen die genaue Stelle, denn die Namen rücken bei wenig Platz auseinander
  // Drängen sie sich, rutscht jeder zweite Name in eine zweite Reihe und bleibt so unter seinem Strich
  const want = ticks.map((t, i) => Math.min(W - half[i], Math.max(half[i], t.dataset.at * W))), row = ticks.map(() => 0);
  for (let i = 1; i < ticks.length; i++) if (!row[i - 1] && want[i] - want[i - 1] < half[i - 1] + half[i] + 2) row[i] = 1;
  $('track').classList.toggle('two', row.includes(1));
  $('ticks').style.background = ticks.map((t, i) => `linear-gradient(var(--soft), var(--soft)) ${Math.round(t.dataset.at * W - 1)}px 0 / 2px ${row[i] ? 24 : 7}px no-repeat`).join(', ');
  for (const k of [0, 1]) { const own = ticks.map((_, i) => i).filter((i) => row[i] === k); spread(own.map((i) => want[i]), (j) => half[own[j - 1]] + half[own[j]] + 2, () => half[own[0]], (j) => W - half[own[j]]).forEach((x, j) => { ticks[own[j]].style.left = `${x}px`; ticks[own[j]].classList.toggle('low', k === 1); }); }
}
addEventListener('resize', placeTrack);

// Video oder 3D-Modell groß zeigen
// Eigene Hilfslinien im vergrößerten Video: ziehen, sie bleiben beim Schwung gespeichert
let penLine = null;
function pens() { const on = $('pen').getAttribute('aria-pressed') === 'true'; film.style.touchAction = on ? 'none' : ''; const have = current?.opts.lines?.length ?? 0; $('penOff').hidden = !have; $('penAll').hidden = have < 2; return on; }
const penAt = (e) => { const r = film.getBoundingClientRect(), q = film.map; return [(e.clientX - r.left) * q.dpr / q.s + q.x, (e.clientY - r.top) * q.dpr / q.s + q.y]; };
$('pen').onclick = () => { pause(); $('pen').setAttribute('aria-pressed', $('pen').getAttribute('aria-pressed') !== 'true'); $('pen').textContent = pens() ? 'Fertig' : 'Linie ziehen'; };
$('penOff').onclick = () => { const c = current; c.opts = { ...c.opts, lines: c.opts.lines.slice(0, -1) }; pens(); keep(c); };
$('penAll').onclick = async () => { const c = current; if (await ask('Alle Linien löschen?', `${c.opts.lines.length} Linien verschwinden aus diesem Video.`, [['Löschen', 'ok'], ['Behalten', '']]) !== 'ok') return; c.opts = { ...c.opts, lines: [] }; pens(); keep(c); };
film.addEventListener('pointerdown', (e) => { if (!pens() || !document.body.dataset.big || !film.map) return; film.setPointerCapture?.(e.pointerId); const p = penAt(e); penLine = [...p, ...p]; });
film.addEventListener('pointermove', (e) => { if (penLine) penLine = [penLine[0], penLine[1], ...penAt(e)]; });
for (const k of ['pointerup', 'pointercancel']) film.addEventListener(k, () => {
  const l = penLine, c = current; penLine = null;
  if (!l || k === 'pointercancel' || Math.hypot(l[2] - l[0], l[3] - l[1]) < 0.1 * S.m.torsoPx) return;
  c.opts = { ...c.opts, lines: [...(c.opts.lines ?? []), [...l.map((v) => Math.round(v * 10) / 10), S.t]] }; pens(); keep(c);
});

// Ergebnis weitergeben, zum Beispiel an den Trainer: kurzer Text und das gerade gezeigte Bild. Verschickt wird erst im Teilen-Menü des Handys
async function shareResult(c) {
  pause();
  const { A, m } = c.S, order = A.fix.map((_, i) => i).sort((a, b) => c.S.rank[a] - c.S.rank[b]);
  const text = [`Golfschwung-Analyse: ${title(c)}${golfer(c) ? `, ${golfer(c)}` : ''}`, ...(c.note ? [`Notiz: ${c.note}`] : []), `Aufgenommen ${VIEW[m.view]}${clubName(c) ? `, ${clubName(c)}` : ''}, ${m.hand === 'left' ? 'Linkshänder' : 'Rechtshänder'}${m.tall ? `, ${m.tall} cm groß` : ''}. Ausgewertet am ${new Date(c.added).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}`,
    ...(m.ball?.state === 'stays' ? ['Vermutlich ein Probeschwung: Der Ball bleibt danach liegen.'] : []), ...(m.offAxis > 25 ? [`Die Kamera stand etwas schräg (etwa ${Math.round(m.offAxis / 5) * 5}°), die Werte sind dadurch ungenauer.`] : []),
    ...(MARKS.some(([k]) => c.opts[k] != null) ? [`Von Hand gesetzt: ${MARKS.filter(([k]) => c.opts[k] != null).map(([, a, b]) => (isPutt(c) ? b : a)).join(', ')}.`] : []),
    ...(isKid(m) ? kidBox(m, A, A.fix[order[0]]).map((b) => [...b.querySelectorAll('b, p, li')].filter((x) => !x.closest('.score')).map((x) => x.textContent).join('\n')).concat('Für Erwachsene:') : []),
    ...(order.length ? order.map((i, k) => { const f = A.fix[i]; return [`${k + 1}. ${f.title}`, `Im Video bei ${secs1(f.t * c.S.slow)}. Gemessen: ${f.value}. ${aim(f.goal)}${/[.!?]$/.test(aim(f.goal)) ? '' : '.'}`, `So geht es besser: ${f.fix}`, ...(isKid(m) ? [] : k ? [`Übung: ${f.drill[0]}`] : [`Übung „${f.drill[0]}“:`, ...f.drill[1].map((t, j) => `${j + 1}) ${t}`), m.kind === 'putt' ? 'Tut dabei etwas weh, hör auf.' : CARE]), ...(f.video ? [`Video dazu: ${f.video.url}`] : [])].join('\n'); }) : ['Kein klarer Fehler.']),
    ...[['Grenzwertig, noch kein Fehler', A.good.filter((g) => g.near)], ['Passt', A.good.filter((g) => !g.near)]].filter(([, l]) => l.length).map(([h, l]) => `${h}:\n${l.map((g) => `${plain(g.name, m)}: ${g.value}`).join('\n')}`)].join('\n\n');
  const blob = await new Promise((r) => film.toBlob(r, 'image/jpeg', 0.9)), files = blob ? [new File([blob], 'schwung.jpg', { type: 'image/jpeg' })] : [];
  if (navigator.share) try { return await navigator.share(files.length && navigator.canShare?.({ files }) ? { text, files } : { text }); } catch (e) { if (e.name === 'AbortError') return; console.error(e); }
  const box = el('textarea', { className: 'shareText', readOnly: true, value: text, rows: 10 });
  setTimeout(() => { box.setSelectionRange(0, 0); box.scrollTop = 0; }, 60);
  if (await ask('Ergebnis weitergeben', [el('p', { textContent: 'Dieses Gerät hat kein Teilen-Menü. Du kannst den Text kopieren und selbst verschicken.' }), box], [['Schließen', ''], ['Text kopieren', 'copy']]) === 'copy') { box.select(); try { await navigator.clipboard.writeText(text); } catch { box.select(); document.execCommand('copy'); } }
}
function setBig(what) {
  document.body.dataset.big = what; openOpts(false);
  if (!what) $('bigNote').hidden = true;
  if (!what && S && document.querySelector('.looks .more[aria-pressed=true]') && S.m.view !== 'rear') setLook('free', true); // „Oben“ und „Hinten“ gibt es nur groß
  $('pen').setAttribute('aria-pressed', false); $('pen').textContent = 'Linie ziehen'; pens();
  document.querySelectorAll('.big').forEach((b) => { const on = b.dataset.big === what; b.textContent = on ? '✕' : '⤢'; b.setAttribute('aria-pressed', on); b.title = on ? 'Verkleinern' : 'Vergrößern'; b.setAttribute('aria-label', `${b.dataset.big === 'film' ? 'Video' : '3D-Modell'} ${on ? 'verkleinern' : 'vergrößern'}`); });
}
document.querySelectorAll('.big').forEach((b) => { b.onclick = () => { setBig(document.body.dataset.big === b.dataset.big ? '' : b.dataset.big); placeTrack(); }; });

function goTo(t) {
  S.t = S.last = Math.min(S.m.end, Math.max(S.m.t0, t));
  player.currentTime = S.t * S.slow;
}
function setRate() {
  // Bei Zeitlupe läuft das Video entsprechend schneller, damit das gewählte Tempo stimmt
  try { player.playbackRate = Math.min(16, Math.max(0.0625, +$('speed').value * S.slow)); } catch { player.playbackRate = 1; }
}
function pause() { player.pause(); if (S) S.playing = false; $('play').textContent = 'Abspielen'; }
function play() {
  if (!S) return;
  // Der gerade gezeigte Punkt soll nicht sofort wieder stoppen.
  S.passed = S.active;
  deactivate();
  reading(false);
  if (S.t >= S.m.end - 0.05) { goTo(S.m.t0); S.passed = null; }
  S.last = S.t;
  S.playing = true;
  $('play').textContent = 'Pause';
  setRate();
  player.play().catch((e) => { if (e.name !== 'AbortError') console.error(e); });
}

// Auf dem hochkant gehaltenen Handy bekommt der Text beim Lesen den meisten Platz, beim Abspielen Video und Modell
let lastRead = 0; // wer im Text wieder ganz nach oben schiebt, will Zeitleiste und Reiter zurück
// „Nur Text“: Bilder und Schalter weg, der ganze Bildschirm zum Lesen
function textOnly(on) { document.body.classList.toggle('textonly', on); $('textOnly').textContent = on ? 'Video zeigen' : 'Nur Text'; $('textOnly').setAttribute('aria-pressed', on); }
$('textOnly').onclick = () => textOnly(!document.body.classList.contains('textonly'));
function reading(on, fix = false) { if (!on || fix) textOnly(false); document.body.classList.toggle('reading', on && !fix); document.body.classList.toggle('fixing', fix); if (S && $('marks').children.length === S.A.fix.length) placeTrack(); }
$('toTop').onclick = () => { deactivate(); textOnly(false); $('notes').scrollTop = 0; lastRead = 0; reading(false); };
$('notes').addEventListener('scroll', () => { closeTerm(); if (document.body.classList.contains('fixing')) return; const y = $('notes').scrollTop, up = lastRead - y > 0; lastRead = y; if (y > 24) { if (!document.body.classList.contains('reading')) openOpts(false); reading(true); } else if (y <= 0 && !document.body.classList.contains('textonly') && (up || S?.active == null)) reading(false); }, { passive: true });

function deactivate() {
  S.active = null;
  stage.setTarget(null); stage.figure.highlight([]);
  $('legTarget').hidden = true; $('bigNote').hidden = true; document.querySelector('.kidStop')?.remove();
  [...document.querySelectorAll('.note')].forEach((n) => { n.classList.remove('open'); n.querySelector('.body').hidden = true; });
  [...$('marks').children].forEach((b) => b.classList.remove('on'));
}
const SEEN = { setup: 'side', knees: 'side', path: 'side', posture: 'side', over: 'side', stance: 'front', sway: 'front', reverse: 'front', weight: 'front', chicken: 'front', pEyes: 'side', pHang: 'side', pPlane: 'side', pPosture: 'side', pStance: 'front', pBody: 'front', pArms: 'front', pWrist: 'front', pLength: 'front' };
function activate(i, drill = false, stay = false) {
  pause(); deactivate();
  const big = stay && document.body.dataset.big; // beim Abspielen in groß bleibt es groß, der Punkt steht als Streifen im Bild
  if (!big) setBig('');
  const f = S.A.fix[i];
  S.active = i;
  if (!drill) textOnly(false);
  goTo(f.t);
  stage.figure.highlight(f.joints);
  if (!S.looked && !big) setLook(SEEN[f.id] ?? (f.id === 'head' || f.id === 'pHead' ? (/Ball|oben|unten/.test(f.value) ? 'side' : 'front') : 'free'));
  updateTarget();
  // Schaut ein Kind zu, steht am Halt sein eigener Satz und nicht die Karte für Erwachsene
  const kid = stay && isKid(S.m) && KID[f.id] ? document.querySelector('#notes .kid') : null;
  if (kid) {
    $('marks').children[i].classList.add('on');
    if (big) { $('bigNote').hidden = false; $('bigNote').replaceChildren(el('b', { textContent: saysNow[f.id] ?? KID[f.id] }), el('button', { textContent: 'Weiter', onclick: play })); return; }
    kid.prepend(el('div', { className: 'kidStop' }, el('b', { textContent: 'Schau genau hin! Beim nächsten Mal:' }), el('p', { textContent: saysNow[f.id] ?? KID[f.id] }), el('div', { className: 'chips' }, el('button', { className: 'primary', textContent: 'Weiter', onclick: play }), el('button', { textContent: 'Erklärung für Große', onclick: () => activate(i) }))));
    reading(true);
    const box = $('notes'); box.scrollTop += kid.getBoundingClientRect().top - box.getBoundingClientRect().top - 8;
    return;
  }
  const note = document.querySelector(`.note[data-i="${i}"]`);
  const grown = note.closest('details.grown'); if (grown) grown.open = true;
  note.classList.add('open'); note.querySelector('.body').hidden = false; note.querySelector('.drill').open = drill;
  $('marks').children[i].classList.add('on');
  reading(true);
  const box = $('notes');
  // Gemessen statt gerechnet: Bei großer Schrift sind die Texte vergrößert, dann stimmen die Abstände aus dem Layout nicht
  const goal = drill ? note.querySelector('.drill') : note;
  if (box.scrollHeight > box.clientHeight) box.scrollTop += goal.getBoundingClientRect().top - box.getBoundingClientRect().top - 8;
  if (big) { $('bigNote').hidden = false; $('bigNote').replaceChildren(el('b', { textContent: `${S.rank[i]}. ${f.title}` }), el('button', { textContent: 'Erklärung', onclick: () => activate(i) })); }
}
function updateTarget() {
  document.body.classList.toggle('noBetter', !$('showTarget').checked);
  const f = S.active === null ? null : S.A.fix[S.active], on = !!f?.ghost && $('showTarget').checked;
  if (on) {
    const i = Math.round(S.m.index(f.t));
    stage.setTarget(S.solver.target(f.ghost(S.m.world[i]), i, { elbow: f.ghostElbow }), S.solver.poses[i]);
  } else stage.setTarget(null);
  $('legTarget').hidden = !on;
}

$('play').onclick = () => S && (S.playing ? pause() : play());
const step = (d) => { pause(); deactivate(); goTo(S.t + d * S.m.gap); };
$('prevF').onclick = () => step(-1);
$('nextF').onclick = () => step(1);
$('speed').onchange = () => { if (S) setRate(); };
$('optBtn').onclick = () => openOpts(!$('opts').classList.contains('open'));
function openOpts(on) { $('opts').classList.toggle('open', on); $('optBtn').setAttribute('aria-expanded', on); }
// Schweben die Schalter über den Bildern (Handy quer), schließt ein Tipp daneben sie wieder
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#opts, #optBtn') && getComputedStyle($('opts')).position === 'absolute') openOpts(false); });
$('seek').oninput = () => { const t = +$('seek').value; pause(); deactivate(); goTo(t); };
$('showTarget').onchange = updateTarget;
$('showPath').onchange = () => { const on = $('showPath').checked; stage.setTrails(on); document.querySelectorAll('.k-path').forEach((n) => { n.hidden = !on; }); };
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setBig('');
  if ($('result').hidden || /^(INPUT|SELECT|BUTTON|A|SUMMARY)$/.test(e.target.tagName)) return;
  if (e.key === ' ') { e.preventDefault(); $('play').click(); }
  if (e.key === 'ArrowLeft') step(-1);
  if (e.key === 'ArrowRight') step(1);
});
function markLook(name) {
  document.querySelectorAll('.looks button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.look === name));
  // Eine Kamera sieht keine Tiefe: Quer zur Aufnahme ist die Figur ungenau, vor allem Hände und Schläger
  $('legGuess').hidden = !S || !(S.m.view === 'side' ? ['front', 'rear'] : ['side']).includes(name);
}
function setLook(name, instant) { stage.look(name, instant); markLook(name); }
document.querySelectorAll('.looks button').forEach((b) => { b.onclick = () => { if (S) S.looked = true; setLook(b.dataset.look); }; }); // selbst gewählt: dann bleibt sie auch beim nächsten Halt

// ---------- Zwei Schwünge vergleichen ----------
const title = (r) => { const v = r.S?.m.view ?? r.result?.view; return r.name || `${r.nr ? `Video ${r.nr}: ` : ''}${artOf(r)}${r.pick != null && r.swings?.length > 1 && !isPutt(r) ? `${clubName(r) ? ', Schwung' : ''} ${r.pick + 1}` : ''}${v ? `, ${SHORT[v]}` : ''}`; };
let duel = null; // { a, b, u, playing }, u: 0 Ansprechen, 1 höchster Punkt, 2 Treffmoment, 3 Ende
// ---------- Eigener Bestschwung als Referenz ----------
// Je Art, Perspektive, Schläger und Person einer. Die Werte werden mit gemerkt, damit der Abgleich auch ohne das Video geht
const bests = () => { try { return JSON.parse(localStorage.getItem('golf-best')) ?? {}; } catch { return {}; } };
const bestKey = (c) => [isPutt(c) ? 'putt' : 'swing', c.S.m.view, clubName(c), golfer(c)].join('|');
function syncBest(c) {
  if (!c.S) return;
  const all = bests(), key = Object.keys(all).find((k) => all[k].id === c.id), now = bestKey(c);
  if (!key) return;
  delete all[key];
  if (!all[now]) all[now] = { id: c.id, name: title(c), added: c.added, facts: factsOf(c.S) };
  try { localStorage.setItem('golf-best', JSON.stringify(all)); } catch (e) { console.error(e); }
}
function setBest(c, on) {
  const all = bests();
  if (on) all[bestKey(c)] = { id: c.id, name: title(c), added: c.added, facts: factsOf(c.S) }; else delete all[bestKey(c)];
  try { localStorage.setItem('golf-best', JSON.stringify(all)); } catch (e) { console.error(e); }
  const { t } = S; present(c.S); if (t != null) goTo(t);
  const box = document.querySelector('#notes details.best, #notes .best'); // dort steht jetzt die Bestätigung
  for (let d = box; d; d = d.parentElement?.closest('details')) if (d.tagName === 'DETAILS') d.open = true;
  if (box?.tagName === 'DETAILS') box.querySelector('summary').after(el('p', { className: 'done', role: 'status', textContent: on ? '✓ Gemerkt.' : '✓ Nicht mehr gemerkt.' }));
  box?.scrollIntoView({ block: 'center' });
}
function bestBox(c) {
  if (!c.S || c.S.m.ball?.state === 'stays') return [];
  const ref = bests()[bestKey(c)], what = isPutt(c) ? 'Bestputt' : 'Bestschwung', who = golfer(c), put = (textContent, on) => el('button', { className: 'other', textContent, onclick: () => setBest(c, on) });
  if (!ref) return [el('details', { className: 'src best' }, el('summary', { textContent: `Als ${what} merken` }), el('p', { className: 'soft', textContent: `Ist ${who || 'dir'} dieser ${isPutt(c) ? 'Putt' : 'Schwung'} gut gelungen? Dann siehst du bei jedem weiteren mit derselben Perspektive${isPutt(c) ? '' : ' und demselben Schläger'}, was davon abweicht.` }), put(`Diesen als ${what} merken`, true))];
  if (ref.id === c.id) return [el('details', { className: 'src best' }, el('summary', { textContent: who ? `Das ist der ${what} von ${who}` : `Das ist dein ${what}` }), el('p', { className: 'soft', textContent: 'Weitere werden damit verglichen.' }), put(`Nicht mehr als ${what} verwenden`, false))];
  const rows = [], same = [];
  for (const [name, value] of factsOf(c.S)) {
    const old = ref.facts.find((f) => f[0] === name)?.[1];
    if (!old) continue;
    const mine = factsOf(c.S).find((q) => q[0] === name), was = ref.facts.find((q) => q[0] === name), near = alikeFact(was, mine, isPutt(c)) && !/^(besser|schlechter)/.test(moved(was, mine));
    if (/^Endposition/.test(name)) { // zählt nur, ob ganz ausgeschwungen wird
      const x = ended(value), y = ended(old);
      if (near) same.push([plain(name, c.S.m), value, old]); else rows.push(el('li', {}, el('b', { textContent: `${plain(name, c.S.m)}: ${moved(was, mine).match(/^(besser|schlechter)/)?.[1] ?? 'anders'}` }), el('span', { textContent: `jetzt ${x === y ? value : x}` }), el('small', { textContent: `im ${what}: ${x === y ? old : y}` })));
      continue;
    }
    if (near) { same.push([plain(name, c.S.m), value, old]); continue; }
    const how = moved(ref.facts.find((f) => f[0] === name), factsOf(c.S).find((f) => f[0] === name)).match(/^(besser|schlechter)/)?.[1];
    rows.push(el('li', {}, el('b', { textContent: `${plain(name, c.S.m)}: ${how ?? 'anders'}` }), el('span', { textContent: `jetzt ${value.replace(/^\D*(?=Kopf|Hüfte)/, '')}` }), el('small', { textContent: `im ${what}: ${old}` })));
  }
  if (!rows.length && !same.length) return [];
  const ways = factsOf(c.S).map((f) => [ref.facts.find((q) => q[0] === f[0]), f]).filter(([q]) => q).map(([a, b]) => moved(a, b)), upN = ways.filter((t) => /^besser/.test(t)).length, downN = ways.filter((t) => /^schlechter/.test(t)).length;
  const sum = `${upN || downN ? [upN && `${upN} besser`, downN && `${downN} schlechter`].filter(Boolean).join(', ') : 'insgesamt gleich gut'}${rows.length > upN + downN ? `, ${rows.length - upN - downN} anders` : ''}`;
  const side = el('button', { className: 'other', textContent: 'Nebeneinander ansehen', onclick: async () => { const r = (await store.all().catch(() => [])).find((x) => x.id === ref.id && x.result); if (r) startDuel(c, r); else await ask(`Das Video vom ${what} fehlt`, 'Es wurde entfernt. Die Werte zum Abgleich sind noch da.', [['Verstanden', 'ok']]); } });
  return [el('details', { className: 'sum best', open: true }, el('summary', { textContent: rows.length ? `${who ? `Gegen den ${what} von ${who}` : `Gegen deinen ${what}`}: ${sum}` : who ? `Wie der ${what} von ${who}` : `Wie dein ${what}` }),
    ...(rows.length ? [el('ul', {}, ...rows)] : []), ...(same.length ? [el('details', { className: 'src' }, el('summary', { textContent: `Etwa gleich, oder beide Male in Ordnung (${same.length}): ${same.slice(0, 3).map((q) => q[0]).join(', ')}${same.length > 3 ? ' …' : ''}` }), el('ul', {}, ...same.map(([n, v, w]) => el('li', {}, el('b', { textContent: n }), el('span', { textContent: `jetzt ${v}` }), el('small', { textContent: `im ${what}: ${w}` })))))] : []), el('p', { className: 'soft', textContent: `Verglichen mit „${ref.name}“, ${when(ref.added)}. Kleinere Unterschiede kann die Kamera nicht sicher zeigen.` }), side, put(`Lieber diesen als ${what} merken`, true))];
}
async function pickRival(c) {
  pause();
  const all = (await store.all().catch(() => [])).filter((r) => r.id !== c.id && r.result), same = all.filter((r) => isPutt(r) === isPutt(c));
  const rank = (r) => (r.result.view === c.S.m.view ? 0 : 2) + (sameClub(r, c) ? 0 : 1) + (golfer(r) === golfer(c) ? 0 : 4);
  if (!same.length) return ask('Noch nichts zum Vergleichen', `Werte noch einen ${isPutt(c) ? 'Putt' : 'Schwung'} aus. Dann kannst du beide nebeneinander ansehen.`, [['Verstanden', 'ok']]);
  let pick = null;
  const list = el('div', { className: 'rivals' }, ...same.sort((a, b) => rank(a) - rank(b) || b.added - a.added).map((r) => el('button', { type: 'button', onclick: () => { pick = r; closeAsk('ok'); } }, picture(r.thumb, 48, 64),
    el('span', {}, el('b', { textContent: title(r) }), el('small', { textContent: `${golfer(c) || same.some((q) => golfer(q)) ? `${golfer(r) || 'Du'}, ` : ''}${when(r.added)}${r.result.view !== c.S.m.view ? ', andere Perspektive' : ''}${rank(r) % 2 ? `, Schläger: ${clubName(r) || 'keine Angabe'}` : ''}${r.result.practice ? ', Probeschwung' : ''}` })))));
  if (!await ask('Womit vergleichen?', [list], [['Abbrechen', '']]) || !pick) return;
  return startDuel(c, pick);
}
async function startDuel(c, pick) {
  pause();
  try {
    const open = clips.find((x) => x.id === pick.id && x.S), older = (pick.added - c.added || (pick.order ?? 0) - (c.order ?? 0) || (pick.pick ?? 0) - (c.pick ?? 0)) < 0; // links steht immer das ältere Video
    // Erst leeren: Sonst stehen beim Laden noch Bilder und Namen des vorigen Vergleichs da
    for (const k of ['cmpPhases', 'cmpTable']) $(k).replaceChildren();
    for (const [k, r] of [['A', older ? pick : c], ['B', older ? c : pick]]) { $(`cmp${k}`).width = $(`cmp${k}`).height; $(`cmpCap${k}`).textContent = `${title(r)} wird geladen …`; }
    $('cmpPlay').disabled = $('cmpSeek').disabled = true; $('cmpSeek').value = 0;
    const d = duel = { a: c, b: null, u: 0, playing: false, own: !open, ready: false };
    show('compare'); setSolo('');
    await breathe();
    const other = open ?? await revive(pick);
    d.b = other;
    if (duel !== d) return d.own && d.b && URL.revokeObjectURL(d.b.url); // inzwischen zurückgegangen
    if (!d.b?.S) throw new Error('Die Videodatei fehlt.');
    if (older) [d.a, d.b] = [other, c];
    d.mine = other;
    await loadVideo(player, d.a.url); if (duel !== d) return;
    await loadVideo($('reader'), d.b.url); if (duel !== d) return;
    d.ready = true; $('cmpPlay').disabled = $('cmpSeek').disabled = false;
    drawDuel(); await duelTo(0);
  } catch (e) { console.error(e); alert(`Der Vergleich lässt sich nicht öffnen: ${e.message}`); endDuel(); }
}
// Das Finish dort zeigen, wo es auch beurteilt wird
const finishTime = ({ m }) => m.time(m.ph.finish);
const duelTime = (c, u) => { const { m } = c.S, k = [...['start', 'top', 'impact'].map((q) => m.time(m.ph[q])), finishTime(c.S)], i = Math.min(2, Math.floor(u)); return k[i] + (k[i + 1] - k[i]) * (u - i); };
async function duelTo(u) {
  const d = duel; d.u = Math.min(3, Math.max(0, u));
  $('cmpSeek').value = d.u;
  if (d.busy) return void (d.again = true); // Springen dauert: nur die letzte Stelle zählt
  d.busy = true;
  do {
    d.again = false;
    const at = [d.a, d.b].map((c) => duelTime(c, d.u));
    await Promise.all([seek(player, at[0] * d.a.S.slow), seek($('reader'), at[1] * d.b.S.slow)]).catch((e) => console.error(e));
    if (duel !== d) return; // schon zurück im Ergebnis: dort gilt eine andere Stelle
    d.a.S.t = at[0]; d.b.S.t = at[1];
  } while (d.again && duel === d);
  d.busy = false;
}
function drawDuel() {
  const { a, b } = duel, putt = isPutt(a), who = golfer(a) === golfer(b) ? () => '' : (c) => `${golfer(c) || 'Du'}, `, long = (c) => `${who(c)}${title(c)}, ${when(c.added)}`;
  // Kurze Namen, solange sie sich unterscheiden: zwei Schwünge aus demselben Video, sonst die Nummer oder der eigene Name
  const twins = a.src === b.src && !a.name && !b.name && a.pick != null && b.pick != null, label = (c) => (golfer(a) !== golfer(b) ? golfer(c) || 'Du' : twins ? `${piece(c)} ${c.pick + 1}` : title(a) !== title(b) ? (c.name || (c.nr && a.nr !== b.nr ? `Video ${c.nr}` : title(c))) : long(c));
  $('compare').classList.toggle('wide', [a, b].every((c) => c.S.m.width > c.S.m.height)); // zwei Querformate: untereinander
  $('cmpCapA').textContent = long(a); $('cmpCapB').textContent = long(b);
  $('cmpPhases').replaceChildren(...['Beginn', putt ? 'Umkehr' : 'Oben', 'Treffen', putt ? 'Ende' : 'Finish'].map((t, i) => el('button', { textContent: t, onclick: () => { stopDuel(); duelTo(i); } })));
  // Gleiche Messungen nebeneinander
  // Von vorne sieht man, ob der Kopf zum Ziel wandert, von der Seite, ob er zum Ball wandert. Das lässt sich nicht gegeneinander werten
  const cross = (n) => n === 'Tempo' && a.S.m.view !== b.S.m.view; // von der Seite wird der Beginn später erkannt
  const apart = (n) => cross(n) || a.S.m.view !== b.S.m.view && /^Kopf/.test(n) && split(A.get(n)?.[0] ?? '')[0] !== split(B.get(n)?.[0] ?? '')[0];
  const values = (c) => new Map([...c.S.A.fix.map((f) => [f.name, [f.value, f.level]]), ...c.S.A.good.map((g) => [g.name, [g.value, 0]])].map(([n, q]) => [n, [...q, 0, ...tolOf([...c.S.A.fix, ...c.S.A.good].find((g) => g.name === n))]])), A = values(a), B = values(b), names = [...new Set([...A.keys(), ...B.keys()])];
  // Unterschied, wenn beide Texte bis auf die Zahl gleich sind
  const gap = (p, q) => {
    if (p && q && /^Kopf/.test(p[0]) && split(p[0])[0] !== split(q[0])[0]) return [el('small', { textContent: 'andere Richtung' })];
    if (p && q && /aufgerichtet/.test(p[0])) {
      const d = split(q[0])[1] - split(p[0])[1], h = hipOf(q[0]) - hipOf(p[0]), small = Math.abs(d) <= noise(p[0], putt) && Math.abs(h) <= 4;
      return [el('small', { textContent: !d && !h ? 'gleich' : `${label(b)}: ${d ? `${Math.abs(d)}° ${d > 0 ? 'mehr' : 'weniger'} aufgerichtet, ` : ''}Hüfte ${Math.abs(h)} cm ${h >= 0 ? 'weiter zum Ball' : 'weiter weg vom Ball'}${small ? ', zu klein, um etwas zu bedeuten' : ''}` })];
    }
    const d = p && q && split(p[0])[0] === split(q[0])[0] ? split(q[0])[1] - split(p[0])[1] : null; return d === null || Number.isNaN(d) ? [] : [el('small', { textContent: Math.abs(d) < 0.05 ? (/über \d/.test(p[0]) && /über \d/.test(q[0]) ? 'beide zu groß für einen genauen Vergleich' : 'gleich') : `${label(b)}: ${String(Math.round(Math.abs(d) * 10) / 10).replace('.', ',')}${unit(p[0])} ${d > 0 ? 'mehr' : 'weniger'}${/über \d/.test(p[0] + q[0]) ? ' (mindestens)' : ''}${Math.abs(d) <= apartBy(['', ...p], ['', ...q], putt) ? ', zu klein, um etwas zu bedeuten' : /^Kopf/.test(p[0]) && !p[1] && !q[1] ? ', beide Male ruhig genug' : ''}` })];
  };
  const two = golfer(a) !== golfer(b); // zwei Personen: nebeneinanderstellen, aber nicht werten
  const FA = factsOf(a.S), FB = factsOf(b.S), wayOf = (n) => { if (two) return null; const p = FA.find((f) => f[0] === n), q = FB.find((f) => f[0] === n); return !apart(n) && p && q ? moved(p, q).match(/^(besser|schlechter)/)?.[1] : null; }, way = (n) => { const w = wayOf(n); return w ? [el('small', { className: w === 'besser' ? 'up' : 'down', textContent: `„${label(b)}“ ist hier ${w}` })] : []; };
  const small = [a, b].some((c) => isKid(c.S.m)), cell = (q) => el('span', { className: q ? `lvl${small ? 0 : q[1]}` : 'none', textContent: q ? q[0] : 'nicht gemessen' });
  // Kurz gesagt: was ist im neueren Video besser, was schlechter?
  // Winkel sind auf etwa 5°, Strecken auf etwa 5 cm genau: Kleinere Unterschiede sagen nichts, auch wenn das Urteil kippt
  const same = (n) => alikeFact([n, ...A.get(n)], [n, ...B.get(n)], putt);
  const both = names.filter((n) => A.has(n) && B.has(n) && !apart(n) && !same(n)), fair = both.filter((n) => split(A.get(n)[0])[0] === split(B.get(n)[0])[0]), better = names.filter((n) => wayOf(n) === 'besser'), worse = names.filter((n) => wayOf(n) === 'schlechter'); // dieselbe Regel wie in den Zeilen darunter
  const easy = (n) => plain(n, b.S.m);
  const other = names.filter((n) => A.has(n) && B.has(n) && !cross(n) && !same(n) && (/^Endposition/.test(n) || split(A.get(n)[0])[0] === split(B.get(n)[0])[0]));
  // Ein Wert knapp unter, einer knapp über der Grenze: Das Urteil kippt, der Unterschied sagt trotzdem nichts
  const edge = names.filter((n) => A.has(n) && B.has(n) && !apart(n) && same(n) && !A.get(n)[1] !== !B.get(n)[1]), still = names.filter((n) => A.get(n)?.[1] && B.get(n)?.[1]);
  // Fehler, die im anderen Video gar nicht gemessen werden konnten
  const lone = [[A, B, b], [B, A, a]].map(([p, q, c]) => [[...p].filter(([n, v]) => v[1] && !q.has(n)).map(([n]) => n), c]).filter(([l]) => l.length).map(([l, c]) => ` ${two ? `Bei ${golfer(c) || 'dir'}` : `In „${label(c)}“`} nicht zu messen: ${l.map(easy).join(', ')}.`).join('');
  const say = [better.length ? `Besser: ${better.map(easy).join(', ')}.` : '', worse.length ? `Schlechter: ${worse.map(easy).join(', ')}.` : ''].filter(Boolean).join(' ')
    || (names.filter((n) => A.has(n) && B.has(n) && split(A.get(n)[0])[0] === split(B.get(n)[0])[0]).length < 3 ? 'Diese beiden lassen sich kaum vergleichen: Es gibt fast keine Messung, die in beiden Videos vorkommt.' : other.length ? `${edge.length || two ? '' : 'Kein Wert wechselt zwischen gut und Fehler. '}Deutlich anders: ${other.map(easy).join(', ')}.` : 'Kein klarer Unterschied: Was sich ändert, liegt im Rahmen der Messgenauigkeit.');
  const hint = edge.length ? ` Bei ${edge.map((n) => `„${easy(n)}“`).join(' und ')} fällt das Urteil verschieden aus, obwohl beide Werte dicht beieinander liegen: Einer ist knapp über einer Grenze, einer knapp darunter.` : '', stays = still.length ? ` In beiden ein Fehler: ${still.map(easy).join(', ')}.` : '';
  const trial = [a, b].some((c) => c.S.m.ball?.state === 'stays') ? ' Achtung: Ein Probeschwung ist dabei, der sieht oft anders aus.' : '', skew = [a, b].some((c) => c.S.m.offAxis > 25) ? ` ${SKEW}` : '';
  $('cmpTable').replaceChildren(el('p', { className: 'cmpSay' }, el('b', { textContent: two ? `${golfer(b) || 'Du'} neben ${golfer(a) || 'dir'}: ` : `„${label(b)}“ gegenüber „${label(a)}“: ` }), say + stays + hint + lone + trial + skew + (two ? ' Hier stehen zwei Personen nebeneinander, deshalb sagt die App nicht, wer besser ist. Kinder schwingen anders als Erwachsene, und jeder Körper hat eigene Maße.' : '')), el('div', { className: 'cmpRow cmpTop' }, el('b', { textContent: 'Messung' }), el('span', { textContent: label(a) }), el('span', { textContent: label(b) })),
    ...names.map((n) => el('div', { className: 'cmpRow' }, el('b', {}, easy(n), ...way(n), ...(cross(n) && A.has(n) && B.has(n) ? [el('small', { textContent: 'aus zwei Richtungen gefilmt, nicht vergleichbar: Von der Seite fällt der Wert niedriger aus' })] : gap(A.get(n), B.get(n)))), cell(A.get(n)), cell(B.get(n)))),
    el('p', { className: 'soft', textContent: `${small ? 'Ohne Farben, weil ein Kind dabei ist: Die Richtwerte stammen von Erwachsenen. Bei kleineren Menschen sind auch die Zentimeter kleiner.' : 'Farbig: außerhalb des Richtwerts.'}${sameClub(a, b) ? '' : ` Verschiedene Schläger: ${clubName(a) || 'keine Angabe'} und ${clubName(b) || 'keine Angabe'}. Unterschiede bei Stand, Vorbeugung und Tempo können allein daran liegen.`}${a.S.m.view !== b.S.m.view ? ' Die Videos sind aus verschiedenen Richtungen gefilmt, deshalb fehlen manche Werte auf einer Seite.' : ''}` }));
}
async function runDuel(d) {
  const both = [[d.a, player], [d.b, $('reader')]];
  while (d.playing && duel === d && d.u < 2.995) {
    const i = Math.min(2, Math.floor(d.u + 1e-3)), from = Math.max(d.u, i);
    await duelTo(from);
    while (d.busy && duel === d) await new Promise((ok) => setTimeout(ok, 20));
    if (!d.playing || duel !== d) return true;
    const left = both.map(([c]) => (duelTime(c, i + 1 - 1e-6) - duelTime(c, from)) * c.S.slow), real = both.map(([c], k) => left[k] / c.S.slow);
    const wall = Math.max(0.15, (real[0] + real[1]) / 2 / +$('cmpSpeed').value);
    for (const [k, [, v]] of both.entries()) v.playbackRate = Math.min(16, Math.max(0.07, left[k] / wall));
    await Promise.all(both.map(([, v]) => v.play()));
    const end = both.map(([c]) => duelTime(c, i + 1 - 1e-6)), limit = performance.now() + 1000 * (4 * wall + 5);
    for (let done = [false, false]; d.playing && duel === d && !(done[0] && done[1]);) {
      both.forEach(([c, v], k) => {
        c.S.t = Math.min(end[k], v.currentTime / c.S.slow);
        if (!done[k] && (c.S.t >= end[k] - 1e-3 || v.ended)) { done[k] = true; v.pause(); }
      });
      d.u = i + Math.min(0.999, Math.min(...both.map(([c], k) => 1 - (end[k] - c.S.t) / Math.max(1e-3, end[k] - duelTime(c, i)))));
      $('cmpSeek').value = d.u;
      if (performance.now() > limit) throw new Error('Das Abspielen im Vergleich hängt.');
      await new Promise((ok) => setTimeout(ok, 16));
    }
    for (const [, v] of both) v.pause();
    if (!d.playing || duel !== d) return true;
    d.u = i + 1;
  }
  if (duel === d && d.playing) await duelTo(3);
  return true;
}
function stopDuel() { if (duel) { duel.playing = false; player.pause(); $('reader').pause(); } $('cmpPlay').textContent = 'Abspielen'; }
// Ein Video des Vergleichs groß zeigen, noch einmal antippen: wieder beide
function setSolo(k) {
  $('compare').dataset.solo = k;
  document.querySelectorAll('.solo').forEach((b) => { const on = b.dataset.solo === k; b.textContent = on ? '✕' : '⤢'; b.setAttribute('aria-pressed', on); b.title = on ? 'Beide zeigen' : 'Vergrößern'; b.setAttribute('aria-label', on ? 'Wieder beide Videos zeigen' : `${b.dataset.solo === 'A' ? 'Linkes' : 'Rechtes'} Video vergrößern`); });
  scrollTo(0, 0);
}
document.querySelectorAll('.solo').forEach((b) => { b.onclick = () => setSolo($('compare').dataset.solo === b.dataset.solo ? '' : b.dataset.solo); });
function endDuel() {
  stopDuel();
  player.pause(); $('reader').pause();
  if (duel?.own && (duel.mine ?? duel.b)) { $('reader').removeAttribute('src'); $('reader').load(); URL.revokeObjectURL((duel.mine ?? duel.b).url); }
  delete $('reader').dataset.url;
  duel = null;
  if (current) select(current); else reset();
}
$('cmpSeek').oninput = () => { stopDuel(); duelTo(+$('cmpSeek').value); };
$('cmpBack').onclick = endDuel;
// Ein Bild weiter oder zurück: Beide Videos bleiben dabei an derselben Stelle des Schwungs
for (const [k, d] of [['cmpPrev', -1], ['cmpNext', 1]]) $(k).onclick = () => { if (!duel?.ready) return; const was = duel.u; stopDuel(); const i = Math.min(2, Math.floor(d < 0 ? Math.max(0, was - 1e-6) : was)), one = Math.min(...[duel.a, duel.b].map((c) => c.S.m.gap / Math.max(1e-3, duelTime(c, i + 1 - 1e-6) - duelTime(c, i)))); duelTo(was + d * Math.min(0.25, one)); };
$('cmpPlay').onclick = async () => {
  if (duel.playing) return stopDuel();
  const d = duel; d.playing = true; $('cmpPlay').textContent = 'Pause';
  if (d.u >= 2.99) d.u = 0;
  // Beide Videos laufen selbst, Abschnitt für Abschnitt. Wer zuerst am Ende eines Abschnitts ist, wartet auf den anderen.
  // So bleiben sie im Gleichschritt, auch wenn Springen in einem langen Video lange dauert
  try { if (await runDuel(d)) { if (duel === d) stopDuel(); return; } } catch (e) { console.error(e); }
  if (duel !== d || !d.playing) return;
  for (let last = performance.now(); d.playing && duel === d && d.u < 3;) {
    const i = Math.min(2, Math.floor(d.u)), long = [d.a, d.b].reduce((s, c) => s + duelTime(c, i + 1) - duelTime(c, i), 0) / 2, now = performance.now();
    await duelTo(d.u + ((Math.min(200, now - last) / 1000) * +$('cmpSpeed').value) / Math.max(0.05, long));
    last = now;
    await new Promise((ok) => setTimeout(ok));
  }
  if (duel === d) stopDuel();
};

// ---------- Zeichnen ----------
const EDGES = [[11, 12], [23, 24], [11, 23], [12, 24], [11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32]];
function skeleton(g, p, lead, w, far) {
  g.lineCap = 'round';
  for (const [a, b] of EDGES) {
    if (far?.(a, b, p)) continue;
    const left = a % 2 && b % 2, right = !(a % 2) && !(b % 2), isLead = lead === 'l' ? left : right;
    g.globalAlpha = Math.min(p[a][2], p[b][2]) > 0.35 ? 1 : 0.35;
    g.strokeStyle = !left && !right ? '#ece8dc' : isLead ? '#5aa5e8' : '#e0a92e';
    g.lineWidth = w;
    g.beginPath(); g.moveTo(p[a][0], p[a][1]); g.lineTo(p[b][0], p[b][1]); g.stroke();
  }
  g.globalAlpha = 1;
}

// Verdeckte Hände rät die Erkennung manchmal weit weg, etwa ans Bag. Ein Arm, der im Bild länger wäre als in echt, wird nicht gezeichnet
const ARMS = [[11, 13], [13, 15], [12, 14], [14, 16]];
function tooFar(m, a, b, p) {
  const k = ARMS.findIndex((q) => q[0] === a && q[1] === b);
  if (k < 0) return false;
  // Beide Hände halten den Schläger. Liegen sie weit auseinander, ist die unsicherere falsch erkannt (Arm hinter dem Körper)
  const low = p[15][2] < p[16][2] ? 1 : 0, torso = Math.hypot(p[11][0] + p[12][0] - p[23][0] - p[24][0], p[11][1] + p[12][1] - p[23][1] - p[24][1]) / 2;
  if (a % 2 === low && Math.hypot(p[15][0] - p[16][0], p[15][1] - p[16][1]) > 0.8 * torso) return true;
  m.reach ??= ARMS.map(([c, d]) => Math.hypot(...[0, 1, 2].map((i) => m.world[0][c][i] - m.world[0][d][i])) * m.pxPerM);
  return Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1]) > 1.45 * m.reach[k];
}
function overlay(g, f, w) {
  const { m, A } = S, p = sampleAt(m.img, m.index(S.t)), r = A.r, [cx, cy] = m.drift[Math.round(m.index(S.t))]; // cx, cy: so weit hat sich die Kamera bewegt
  const plain = !$('showTarget').checked; // „Verbesserung zeigen“ aus: auch im Video keine grünen Linien
  const line = (a, b, c, dash = []) => { if (plain && c === GREEN) return; g.strokeStyle = c; g.lineWidth = w * 1.3; g.setLineDash(dash.map((d) => d * w)); g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); g.setLineDash([]); };
  const hip = [(p[23][0] + p[24][0]) / 2, (p[23][1] + p[24][1]) / 2], sh = [(p[11][0] + p[12][0]) / 2, (p[11][1] + p[12][1]) / 2];
  const RED = '#ff6a4d', GREEN = '#46c48a';
  if (f.overlay === 'spine') {
    const L = Math.hypot(sh[0] - hip[0], sh[1] - hip[1]) * 1.45, goal = (f.id === 'setup' ? f.lean : f.id === 'reverse' ? -5 : r.setupLean) * Math.PI / 180;
    line(hip, [hip[0] + Math.sin(goal) * r.dir * L, hip[1] - Math.cos(goal) * L], GREEN, [3, 2.5]);
    line(hip, [hip[0] + (sh[0] - hip[0]) * 1.45, hip[1] + (sh[1] - hip[1]) * 1.45], RED);
    // Auch die Hüfte rückt vor: senkrechte Linien am Po, grün wo er beim Ansprechen war, rot wo er jetzt ist
    if (f.id === 'posture' && m.view === 'side') {
      const back = -r.dir * m.torsoPx * 0.3, y = [hip[1] - m.torsoPx * 0.35, hip[1] + m.torsoPx * 0.5], was = m.atAddress((i) => m.hip2[i][0] - m.drift[i][0]) + cx + back;
      line([was, y[0]], [was, y[1]], GREEN, [3, 2.5]); line([hip[0] + back, y[0]], [hip[0] + back, y[1]], RED);
    }
  } else if (f.overlay === 'hips') {
    // Gürtellinie: Von der Seite wird sie breiter, je weiter die Hüfte zum Ziel dreht
    const dx = p[23][0] - p[24][0], dy = p[23][1] - p[24][1], full = S.solver.broad[1] * m.pxPerM * 1.5;
    if (m.view === 'side') line([hip[0] - full / 2, hip[1]], [hip[0] + full / 2, hip[1]], GREEN, [3, 2.5]);
    line([hip[0] - dx * 0.75, hip[1] - dy * 0.75], [hip[0] + dx * 0.75, hip[1] + dy * 0.75], RED);
  } else if (f.overlay === 'path') {
    const draw = (a, b, c) => { g.strokeStyle = c; g.lineWidth = w * 1.4; g.beginPath(); for (let i = a; i <= b; i++) g.lineTo(m.hand2[i][0] - m.drift[i][0] + cx, m.hand2[i][1] - m.drift[i][1] + cy); g.stroke(); };
    draw(m.ph.start, m.ph.top, '#f3efe2'); draw(m.ph.transition, m.ph.impact, '#b59cff');
  } else if (f.overlay === 'eyes') {
    // Senkrechte unter den Augen und Lage des Putterkopfs
    const y = r.ball[1] + m.torsoPx * 0.05;
    line([r.ball[0], r.eye[1]], [r.ball[0], y], GREEN, [3, 2.5]); line(r.eye, [r.eye[0], y], RED);
  } else if (f.overlay === 'hang') {
    line(sh, [sh[0], p[27][1]], GREEN, [3, 2.5]); line(sh, [(p[15][0] + p[16][0]) / 2, (p[15][1] + p[16][1]) / 2], RED);
  } else if (f.overlay === 'wrist') {
    const i = Math.round(m.index(S.t)), h = m.hand2[i], arm = m.view === 'side' ? ['l', 'r'] : [m.lead], L = m.torsoPx, a = r.forearm(i, arm) * Math.PI / 180, b = r.shaft(i) * Math.PI / 180;
    // Soll: von der Seite in einer Linie mit den Unterarmen, von vorne derselbe Winkel zum Unterarm wie beim Ansprechen
    const goal = m.view === 'side' ? a : a + m.atAddress((k) => r.shaft(k) - r.forearm(k, arm)) * Math.PI / 180;
    const to = (q, d) => [h[0] + Math.sin(q) * r.dir * d, h[1] + Math.cos(q) * d];
    line(h, to(goal, L), GREEN, [3, 2.5]); line(to(a, -L * 0.55), h, RED); line(h, to(b, L), RED);
  } else if (f.overlay === 'club') {
    const [h, e] = clubLine(S, Math.round(m.index(S.t))), L = Math.max(Math.hypot(e[0] - h[0], e[1] - h[1]), 0.8 * m.torsoPx);
    line(h, [h[0] + Math.sign(e[0] - h[0] || 1) * L, h[1]], GREEN, [3, 2.5]); line(h, e, RED);
  } else if (f.overlay === 'leadArm') {
    const [a, b, c] = m.lead === 'l' ? [11, 13, 15] : [12, 14, 16];
    line(p[a], p[b], RED); line(p[b], p[c], RED); line(p[a], p[c], GREEN, [3, 2.5]);
  } else if (f.overlay === 'hipLine') {
    const y = [p[11][1], p[27][1]];
    line([r.a0.hipX + cx, y[0]], [r.a0.hipX + cx, y[1]], GREEN, [3, 2.5]); line([hip[0], y[0]], [hip[0], y[1]], RED);
  } else if (f.overlay === 'head') {
    const R = m.torsoPx * 0.24, ring = (x, y, c, d) => { if (plain && c === GREEN) return; g.strokeStyle = c; g.lineWidth = w * 1.3; g.setLineDash(d); g.beginPath(); g.arc(x, y, R, 0, 7); g.stroke(); g.setLineDash([]); };
    const h = r.headXY(Math.round(m.index(S.t)));
    ring(r.a0.headX + cx, r.a0.headY + cy, GREEN, [3 * w, 2.5 * w]); ring(h[0] + cx, h[1] + cy, RED, []);
  }
}

// Gegriffen wird mit den Fingern, nicht am Handgelenk
function grip(m, i) {
  const p = m.img[i], h = m.hand2[i];
  if (!p?.[20] || m.kind === 'putt') return h;
  // Ist eine Hand verdeckt und wird weit weg von der anderen geraten, gilt nur die sichtbare
  if (Math.hypot(p[15][0] - p[16][0], p[15][1] - p[16][1]) > 0.35 * m.torsoPx) {
    const see = p[15][2] < p[16][2] ? 16 : 15;
    if (p[31 - see][2] < 0.4 && p[see][2] > 0.7) return [(p[see][0] + p[see + 4][0]) / 2, (p[see][1] + p[see + 4][1]) / 2];
  }
  const d = [(p[19][0] + p[20][0]) / 2 - h[0], (p[19][1] + p[20][1]) / 2 - h[1]], l = Math.hypot(...d), k = l ? Math.min(0.7, (0.2 * m.torsoPx) / l) : 0;
  return [h[0] + d[0] * k, h[1] + d[1] * k];
}

// Griff und Ende des Schlägers im Bild
function clubLine({ m, swing, solver }, i) {
  const e = m.project(swing.club[i], i, solver.clubLength * 0.93), q = m.line?.[i], h = q ? [q[0] + (m.hand2[i][1] - q[1]) * q[2], m.hand2[i][1]] : grip(m, i);
  return [h, [h[0] + e[0] * m.pxPerM, h[1] + e[1] * m.pxPerM]];
}

// Schlägerschaft im Video: kräftig, wo er erkannt wurde, sonst gar nicht.
// Schaftebene: Der Schläger beim Ansprechen, als Linie durch das ganze Bild verlängert
// Das Bild rund ums Ansprechen, in dem der Schläger sicher zu sehen ist, oder nichts
function planeAt(S) {
  const { m, swing } = S, i = m.ph.start, ok = (k) => { if (!(swing.clubConf[k] >= 0.6)) return false; const [h, e] = clubLine(S, k); return Math.hypot(h[0] - e[0], h[1] - e[1]) >= 0.4 * m.torsoPx; };
  // Lieber aus der Ruhe vor dem Beginn, und zwar das Bild mit dem mittleren Winkel: Genau am Beginn ist der Schläger oft schon unterwegs
  const rest = Math.round(0.12 / m.dt), calm = [], tilt = (k) => { const [h, e] = clubLine(S, k); return Math.atan2(e[1] - h[1], Math.abs(e[0] - h[0])); };
  for (let d = rest; d * m.dt <= 0.5; d++) if (ok(i - d)) calm.push(i - d);
  if (calm.length) return calm.map((k) => [tilt(k), k]).sort((a, b) => a[0] - b[0])[calm.length >> 1][1];
  for (let d = rest - 1; d * m.dt >= -0.05; d--) if (ok(i - d)) return i - d;
  return null;
}
function drawPlane(S, g, w) {
  const { m } = S, i = planeAt(S);
  if (i == null) return;
  const [h, e] = clubLine(S, i), len = Math.hypot(h[0] - e[0], h[1] - e[1]), [dx, dy] = panned(m, S.t, m.time(i));
  const far = (3 * m.torsoPx) / len;
  g.strokeStyle = '#7fd4ff'; g.lineWidth = w * 0.9; g.setLineDash([]);
  g.beginPath(); g.moveTo(e[0] + dx, e[1] + dy); g.lineTo(e[0] + (h[0] - e[0]) * far + dx, e[1] + (h[1] - e[1]) * far + dy); g.stroke();
}
function drawClub(S, g, w) {
  const { m, swing } = S, i = Math.round(m.index(S.t)), conf = swing.clubConf[i];
  if (conf < 0.6) return;
  // Nur das Stück ab den Händen: Wie weit der Schläger im Bild reicht, ist bei schrägem Blick geschätzt, und eine Linie über den Schlägerkopf hinaus sähe falsch aus
  const [h, q] = clubLine(S, i), part = Math.min(1, (0.75 * m.torsoPx) / Math.max(1, Math.hypot(q[0] - h[0], q[1] - h[1]))), e = [0, 1].map((k) => h[k] + (q[k] - h[k]) * part);
  g.strokeStyle = '#fff'; g.lineWidth = w; g.setLineDash([3 * w, 2.5 * w]);
  g.beginPath(); g.moveTo(...h); g.lineTo(...e); g.stroke();
  g.setLineDash([]); g.globalAlpha = 1;
}

// Wie viele Rumpflängen hoch ist der Ausschnitt? Beim Vergleichen zeigen beide Bilder gleich viele, dann sind beide Personen gleich groß
const tall = ({ view, m }, W, H) => Math.max(view[3] - view[1], (view[2] - view[0]) * H / W) / m.torsoPx, whole = ({ m }, W, H) => Math.max(m.height, m.width * H / W) / m.torsoPx;
// So viel Höhe braucht die Person selbst, vom Kopf bis zu den Füßen (soweit im Bild)
const feet = ({ box, m }) => Math.min(m.height, box[3] + 0.18 * m.torsoPx), bodyTall = (S) => (feet(S) - Math.max(0, S.box[1] - 0.35 * S.m.torsoPx)) / S.m.torsoPx;

// So weit hat sich das Bild seit dem Zeichnen der Linie verschoben. Beim ruhigen Stativ zählt das Zittern nicht
function panned(m, t, t0) {
  if (t0 == null || !m.drift) return [0, 0];
  m.pans ??= Math.max(...m.drift.map((d) => Math.hypot(...d))) > 0.05 * m.pxPerM;
  if (!m.pans) return [0, 0];
  const at = (q) => m.drift[Math.max(0, Math.min(m.n - 1, Math.round(m.index(q))))], a = at(t), b = at(t0);
  return [a[0] - b[0], a[1] - b[1]];
}

function drawFilm(S, film, fctx, player, comment = true, other = null) {
  const dpr = Math.min(2, devicePixelRatio), W = Math.round(film.clientWidth * dpr), H = Math.round(film.clientHeight * dpr);
  if (!W || !H) return;
  // Beim Springen hat das Video kurz kein Bild: dann das letzte stehen lassen statt Schwarz zu zeigen
  if (player.readyState < 2 && film.dataset.url === player.dataset.url && film.width === W && film.height === H) return;
  if (film.width !== W || film.height !== H) { film.width = W; film.height = H; }
  const { view, m } = S, vw = m.width, vh = m.height;
  // Auf die Person mit Schläger zoomen und an das Format der Fläche anpassen
  let bw = view[2] - view[0], bh = view[3] - view[1];
  if (bw / bh < W / H) bw = bh * (W / H); else bh = bw / (W / H);
  // Nicht weiter weg als nötig: Ist das Video kleiner als die Fläche, füllt es wenigstens eine Seite
  const k = other ? Math.min(Math.max(tall(S, W, H), tall(other, W, H)), Math.max(0.85 * Math.max(whole(S, W, H), whole(other, W, H)), bodyTall(S), bodyTall(other))) * m.torsoPx / bh : Math.min(1, Math.max(vw / bw, vh / bh));
  bw *= k; bh *= k;
  // Querformat im kleinen Feld: lieber seitlich etwas abschneiden als die Person winzig zeigen
  if (!other && bh > vh * 1.05 && document.body.dataset.big !== 'film') { const q = Math.max(vh / bh, 0.7, Math.min(1, ((S.box[2] - S.box[0]) * 1.15) / bw)); bw *= q; bh *= q; }
  const place = (a, b, size, max) => (size >= max ? (max - size) / 2 : Math.min(max - size, Math.max(0, (a + b) / 2 - size / 2)));
  const x = place(view[0], view[2], bw, vw), y0 = place(view[1], view[3], bh, vh), y = bh < vh ? Math.max(y0, Math.min(feet(S) - bh, vh - bh)) : y0, s = W / bw;
  fctx.setTransform(1, 0, 0, 1, 0, 0);
  fctx.fillStyle = '#0d1211'; fctx.fillRect(0, 0, W, H);
  fctx.setTransform(s, 0, 0, s, -x * s, -y * s);
  film.map = { s, x, y, dpr };
  fctx.save(); fctx.beginPath(); fctx.rect(0, 0, vw, vh); fctx.clip(); // nichts über den Bildrand hinaus zeichnen
  if (player.readyState >= 2) { fctx.drawImage(player, 0, 0, vw, vh); film.dataset.url = player.dataset.url; }
  const w = (2.4 * dpr) / s, f = S.active === null || !comment ? null : S.A.fix[S.active];
  fctx.globalAlpha = f ? 0.45 : 1;
  if ($('showBody').checked) skeleton(fctx, sampleAt(m.img, m.index(S.t)), m.lead, w, (a, b, p) => tooFar(m, a, b, p));
  fctx.globalAlpha = 1;
  if (comment && m.view === 'side' && m.kind !== 'putt' && $('showPlane').checked) drawPlane(S, fctx, w);
  drawClub(S, fctx, w);
  // Eigene Linien mit ihrem Winkel zur Waagerechten, ab der zweiten auch zur Linie davor
  const own = [...(current?.opts.lines ?? []), ...(penLine ? [penLine] : [])], steep = (l) => (Math.atan2(l[1] - l[3], l[2] - l[0]) * 180) / Math.PI, fold = (a) => { const q = ((a % 180) + 180) % 180; return Math.round(Math.min(q, 180 - q)); };
  if (comment) for (const [i, l] of own.entries()) { fctx.strokeStyle = '#ffe45c'; fctx.lineWidth = w * 1.2; const [dx, dy] = panned(m, S.t, l[4]); fctx.beginPath(); fctx.moveTo(l[0] + dx, l[1] + dy); fctx.lineTo(l[2] + dx, l[3] + dy); fctx.stroke();
    if (document.body.dataset.big !== 'film') continue;
    const text = `${fold(steep(l))}°${i ? `, ${fold(steep(l) - steep(own[i - 1]))}° zur Linie davor` : ''}`; fctx.font = `600 ${w * (document.body.classList.contains('large') ? 7.5 : 5)}px system-ui, sans-serif`; fctx.textAlign = 'center'; fctx.lineWidth = w * 1.4; fctx.strokeStyle = '#10201a'; fctx.fillStyle = '#ffe45c';
    const len = Math.hypot(l[2] - l[0], l[3] - l[1]) || 1, low = l[1] > l[3] ? 0 : 2, wide = fctx.measureText(text).width / 2, right = l[low] + dx + wide * 2 + w * 6 < x + bw, at = [Math.max(x + wide + w * 2, l[low] + dx + (right ? 1 : -1) * (wide + w * 5)), Math.min(y + bh - w * 3, l[low + 1] + dy)]; if (len) fctx.strokeText(text, ...at); fctx.fillText(text, ...at); }
  if (f) overlay(fctx, f, w);
  fctx.restore();
}

function frame() {
  requestAnimationFrame(frame);
  if (duel && !$('compare').hidden) { if (!duel.ready) return; drawFilm(duel.a.S, $('cmpA'), $('cmpA').getContext('2d'), player, false, duel.b.S); drawFilm(duel.b.S, $('cmpB'), $('cmpB').getContext('2d'), $('reader'), false, duel.a.S); return; }
  if (!S || !stage || $('result').hidden) return;
  if (S.playing) {
    S.t = Math.max(S.last, player.currentTime / S.slow);
    if ($('autostop').checked) {
      const hit = S.A.fix.findIndex((f, i) => i !== S.passed && (S.passed === null || i > S.passed) && f.t > S.last - 1e-3 && f.t <= S.t);
      if (hit >= 0) activate(hit, false, true);
    }
    if (S.playing && (S.t >= S.m.end || player.ended)) { pause(); S.t = S.m.end; player.currentTime = S.m.end * S.slow; }
    S.last = S.t;
  }
  stage.figure.apply(S.solver.at(S.m.index(S.t)));
  stage.figure.clubSeen(S.m.kind === 'putt' || S.swing.clubConf[Math.round(S.m.index(S.t))] >= 0.4);
  stage.render();
  drawFilm(S, film, fctx, player);
  $('seek').value = S.t; $('now').textContent = secs(S.t * S.slow);
}
requestAnimationFrame(frame);

setPerson(person); // erst hier, denn das Ziel eines Kindes braucht die Sätze von oben
show('start');
startOffline($('offline'));
