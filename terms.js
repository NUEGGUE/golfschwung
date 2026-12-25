// Erklärt Fachwörter: Sie sind im Text unterstrichelt, beim Antippen erscheint unten eine kurze Erklärung.
const TERMS = [
  [/[Dd]ünne[rn]? (?:Treffer|Bälle)/, 'Dünner Treffer', 'Der Schläger trifft den Ball zu weit oben. Er fliegt flach und oft zu weit.'],
  [/[Dd]reh(?:e|st|en)? auf/, 'Aufdrehen', 'Brust und Schultern beim Ausholen vom Ziel wegdrehen, bis der Rücken zum Ziel zeigt.'],
  [/[Dd]reh(?:e|st|en)? durch/, 'Durchdrehen', 'Nach dem Ball weiterdrehen, bis Bauch und Brust zum Ziel zeigen.'],
  [/Early Extension/, 'Early Extension', 'Englischer Ausdruck für: Du richtest dich im Abschwung auf, und die Hüfte kommt näher an den Ball.'],
  [/von der Ferse/, 'Ferse', 'Das innere Ende der Schlagfläche, nah am Schaft. Von dort fliegt der Ball kürzer und zur Seite.'],
  [/Ansprechhaltung|Ansprechen/, 'Ansprechen', 'So stehst du ruhig am Ball, kurz bevor du ausholst.'],
  [/Treffmoments?/, 'Treffmoment', 'Der Augenblick, in dem der Schläger den Ball berührt.'],
  [/Rückschwungs?/, 'Rückschwung', 'Das Ausholen: vom Ansprechen bis der Schläger ganz hinten ist.'],
  [/Abschwungs?/, 'Abschwung', 'Der Weg von ganz oben bis zum Ball.'],
  [/Durchschwungs?/, 'Durchschwung', 'Alles nach dem Ball, bis der Schläger ausgeschwungen ist.'],
  [/Umkehrpunkt/, 'Umkehrpunkt', 'Die Stelle, an der der Putter hinten kurz steht und wieder nach vorne geht.'],
  [/[Hh]öchste[nr]? Punkt/, 'Höchster Punkt', 'Die Stelle, an der du fertig ausgeholt hast und die Hände oben umkehren.'],
  [/Führungsarm/, 'Führungsarm', 'Der Arm, der näher am Ziel ist: bei Rechtshändern der linke, bei Linkshändern der rechte.'],
  [/Finish|Endposition/, 'Finish', 'Die Haltung ganz am Ende, wenn der Schwung ausgelaufen ist.'],
  [/Richtwerte?/, 'Richtwert', 'Der Bereich, mit dem die App vergleicht. Meist stammt er aus Messungen guter Spieler oder aus der Lehre. Wo es keine Zahl gab, hat die App die Grenze selbst gewählt, das steht dann bei der Quelle. Etwas daneben ist noch kein Problem.'],
  [/Balllinie|Puttlinie/, 'Puttlinie', 'Die gedachte Linie, auf der der Ball losrollen soll.'],
  [/Ziellinie/, 'Ziellinie', 'Die gedachte gerade Linie vom Ball zum Ziel.'],
  [/Zielseite/, 'Zielseite', 'Die Körperseite, die näher am Ziel ist: bei Rechtshändern die linke.'],
  [/Schaft/, 'Schaft', 'Der lange Stiel des Schlägers zwischen Griff und Kopf.'],
  [/Schlagfläche/, 'Schlagfläche', 'Die Seite des Schlägerkopfs, die den Ball trifft.'],
  [/Slice/, 'Slice', 'Ein Schlag, der in der Luft stark zur Seite wegdreht, bei Rechtshändern nach rechts.'],
  [/Vorbeugung/, 'Vorbeugung', 'Wie weit dein Oberkörper aus der Hüfte nach vorne geneigt ist. 0° ist aufrecht.'],
  [/Schwungradius/, 'Schwungradius', 'Der Abstand der Hände von den Schultern: die Größe des Kreises, den du schwingst.'],
  [/Down-the-Line/, 'Down-the-Line', 'Englischer Ausdruck für: von der Seite gefilmt, Kamera hinter dir mit Blick zum Ziel.'],
  [/Face-on/, 'Face-on', 'Englischer Ausdruck für: von vorne gefilmt, Kamera schaut auf deine Brust.'],
];
const ALL = new RegExp(TERMS.map(([r]) => `(${r.source})`).join('|'), 'g'), LETTER = /\p{L}/u;
const box = document.getElementById('term');

export function closeTerm() { box.hidden = true; }
// Ein Tipp irgendwohin schließt die Erklärung wieder
document.addEventListener('click', closeTerm);
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTerm(); });

// Text in Stücke zerlegen und Fachwörter antippbar machen. seen: Wörter, die in diesem Abschnitt schon erklärt sind
export function explain(text, seen = new Set()) {
  const out = [];
  let from = 0;
  for (const m of text.matchAll(ALL)) {
    const k = m.slice(1).findIndex((q) => q !== undefined), end = m.index + m[0].length;
    if (seen.has(k) || LETTER.test(text[m.index - 1] ?? '') || LETTER.test(text[end] ?? '')) continue; // nur ganze Wörter
    seen.add(k);
    const b = Object.assign(document.createElement('span'), { role: 'button', tabIndex: 0, className: 'word', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }, textContent: m[0], onclick: (e) => {
      e.stopPropagation();
      document.getElementById('termName').textContent = TERMS[k][1];
      document.getElementById('termText').textContent = TERMS[k][2];
      box.hidden = false;
    } });
    out.push(text.slice(from, m.index), b);
    from = end;
  }
  out.push(text.slice(from));
  return out;
}
