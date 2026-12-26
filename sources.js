// Woher die Richtwerte in checks.js kommen.
// kind: 'data'  = Messwerte von Profis stützen den Richtwert,
//       'teach' = anerkannte Lehre beschreibt den Fehler oder die Haltung, aber ohne passende Zahl,
//       'own'   = keine veröffentlichte Zahl gefunden, die Grenze ist von dieser App festgelegt.
export const KINDS = { data: 'Messdaten von Profis', teach: 'Fachlehre, genaue Grenze von dieser App festgelegt', own: 'Grenze von dieser App festgelegt', both: 'Messdaten von Profis, genaue Grenze von dieser App festgelegt' };

const S = {
  address: { name: 'Kim u. a. 2018, Journal of Sports Science & Medicine', url: 'https://www.jssm.org/jssm-17-589.xml%3EFulltext' },
  holman: { name: 'Matt Holman 2017, Fotos von 13 PGA-Tour-Spielern', url: 'https://www.mattholmangolf.com/single-post/2017/05/28/Spine-Angle-Analysis' },
  bourgain: { name: 'Bourgain u. a. 2022, Sports (Übersichtsarbeit)', url: 'https://www.mdpi.com/2075-4663/10/6/91' },
  zheng: { name: 'Zheng u. a. 2008, 50 Tour-Profis', url: 'https://doi.org/10.1055/s-2008-1038732' },
  imu: { name: 'Sensors 2023, 36 Profis und Amateure', url: 'https://doi.org/10.3390/s23208433' },
  digest: { name: 'Golf Digest / Sportsbox, Durchschnitt der Tour', url: 'https://www.golfdigest.com/story/useful-golf-swingfacts-sportsbox-ai-graph' },
  elbow: { name: 'Zhang u. a. 2026, 12 Profispielerinnen', url: 'https://doi.org/10.3389/fspor.2026.1867187' },
  amg: { name: 'Athletic Motion Golf, 3D-Daten der Tour', url: 'https://athleticmotiongolf.com/post/shoulder-turn-mistakes-backswing-fix' },
  sway: { name: 'MyGolfSpy, 3D-Daten der Tour', url: 'https://mygolfspy.com/news-opinion/dont-sway-off-the-ball-myth-or-fact-heres-what-tour-players-do/' },
  tempo: { name: 'MyGolfSpy, 3D-Daten der Tour', url: 'https://mygolfspy.com/news-opinion/the-ideal-tempo-is-3-to-1-myth-or-fact-heres-what-tour-players-do/' },
  grober: { name: 'Grober und Cholewicki, Yale University', url: 'https://arxiv.org/abs/physics/0611291' },
  golftec: { name: 'GOLFTEC-Daten auf golf.com', url: 'https://golf.com/instruction/3-differences-pro-golfers-amateurs-impact/' },
  okuda: { name: 'Okuda u. a. 2010, Journal of Sports Science & Medicine', url: 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC3737954/' },
  lindsay: { name: 'Lindsay und Horton 2002, Profis mit und ohne Rückenschmerzen', url: 'https://pubmed.ncbi.nlm.nih.gov/12190279/' },
  motionedge: { name: 'MotionEdge, Hinweise zu Schwungwerten', url: 'https://www.motionedge.ai/help/faq-swing-metrics' },
  lindsayClub: { name: 'Lindsay u. a. 2002, 44 Profis mit Driver und Eisen 7', url: 'https://www.researchgate.net/publication/268206182_Trunk_Motion_of_Male_Professional_Golfers_Using_Two_Different_Golf_Clubs' },
  golfStance: { name: 'golf.com: Stand und Druck mit Driver und Eisen 7', url: 'https://golf.com/instruction/driving/right-way-pressure-shift-longer-drives/' },
  tpiStance: { name: 'Titleist Performance Institute: Standbreite', url: 'https://www.mytpi.com/articles/swing/how-wide-should-my-stance-be' },
  tpiReverse: { name: 'Titleist Performance Institute: Reverse Spine Angle', url: 'https://www.mytpi.com/improve-my-game/swing-characteristics/reverse-spine-angle' },
  tpiTop: { name: 'Titleist Performance Institute: Over the Top', url: 'https://www.mytpi.com/improve-my-game/swing-characteristics/over-the-top' },
  tpiEarly: { name: 'Titleist Performance Institute: Early Extension', url: 'https://www.mytpi.com/articles/swing/early-extension-swing-characteristic' },
  tpiOver: { name: 'Titleist Performance Institute: Überschwung', url: 'https://www.mytpi.com/articles/swing/stop-that-over-swing' },
  monthly: { name: 'Golf Monthly, PGA-Lehrer John Jacobs', url: 'https://golfmonthly.com/tips/are-you-a-victim-of-this-destructive-golf-swing-fault-let-me-help-you-fix-it-before-you-tee-it-up-this-weekend' },
  tpiChicken: { name: 'Titleist Performance Institute: Chicken Winging', url: 'https://www.mytpi.com/improve-my-game/swing-characteristics/chicken-winging' },
};

export const SOURCES = {
  setup: { kind: 'data', links: [S.address, S.holman, S.lindsayClub], text: 'Elf Profis standen im Mittel mit etwa 41° Vorbeugung am Ball, auf Fotos von Tourspielern sind es 41 bis 56°. Dort wird am Rücken gemessen. Dieses Programm misst von der Hüfte zur Schulter und kommt dadurch auf einige Grad weniger. Mit dem Driver standen 44 Profis im Mittel etwa 6° aufrechter als mit dem Eisen 7 (29 gegen 35°). Daraus sind die Bereiche für Driver und Eisen abgeleitet, für Hölzer und Wedges hat diese App sie geschätzt.' },
  knees: { kind: 'data', links: [S.address, S.bourgain], text: 'Die Profis der Studie beugten die Knie beim Ansprechen um etwa 22 bis 24°, Freizeitspieler einer anderen Messung um 17 bis 18°. Der Bereich ist wegen der Messungenauigkeit weiter gefasst.' },
  stance: { kind: 'teach', links: [S.tpiStance, S.golfStance], text: 'Das Titleist Performance Institute rät bei den meisten vollen Schlägen zu höchstens schulterbreitem Stand. Gemeint sind die Außenseiten der Schultern. Hier wird zwischen den Gelenken gemessen, deshalb sind auch Werte über 1 normal. Beim Driver sind sich Fachleute nicht einig: golf.com beschreibt einen 8 bis 15 cm breiteren Stand als mit dem Eisen 7, das Institut bleibt bei schulterbreit. Die Bereiche je Schläger hat diese App festgelegt.' },
  turn: { kind: 'both', links: [S.digest, S.imu, S.zheng], text: 'Tourspieler drehen den Brustkorb bis zum höchsten Punkt um etwa 100°, das Becken um 40 bis 50°. Der Richtwert von 80° lässt Platz für Beweglichkeit. Weil eine Kamera Drehungen nur auf etwa 15° genau misst, meldet die App erst unter 65° einen Fehler.' },
  over: { kind: 'teach', links: [S.tpiOver, S.monthly], text: 'Beide Quellen sprechen von einem Überschwung, wenn der Schläger am höchsten Punkt deutlich über die Waagerechte hinausgeht. Einzelne Spieler schlagen damit sehr weit, bei den meisten leidet aber die Genauigkeit. Eine Gradzahl nennen sie nicht. Weil die Kamera die Neigung nur auf etwa 10° genau zeigt, meldet die App erst mehr als 12°.' },
  leadArm: { kind: 'both', links: [S.amg, S.elbow], text: 'Ganz gestreckt ist der Arm auch bei Profis nicht. Die Quellen widersprechen sich aber: Zwei Toursieger lagen oben bei etwa 17° Beugung, zwölf Profispielerinnen in einer anderen Messung bei etwa 42°. Die Grenze von 50° hat diese App deshalb großzügig gewählt.' },
  sway: { kind: 'data', links: [S.sway], text: 'Am höchsten Punkt steht das Becken der meisten Tourspieler zwischen 4 cm vom Ziel weg und 2 cm zum Ziel hin. Ein wenig Seitbewegung ist also normal, mit dem Driver mehr (etwa 2 bis 6 cm) als mit einem mittleren Eisen (höchstens etwa 3 cm). Dazu kommen einige Zentimeter für die Messung.' },
  reverse: { kind: 'teach', links: [S.tpiReverse, S.lindsay], text: 'Das Titleist Performance Institute wertet jede deutliche Neigung zum Ziel am höchsten Punkt als Fehler. In einer kleinen Studie neigten sich Profis mit Rückenschmerzen im Rückschwung stärker zur Seite. Die Gradzahl ist von dieser App festgelegt.' },
  path: { kind: 'teach', links: [S.tpiTop], text: 'Der Fehler heißt „Over the Top“ und ist laut Titleist Performance Institute (Forschung und Training für Golfer) bei Spielern mit hohem Handicap besonders häufig. Dort zählt der Weg des Schlägers. Für den Weg der Hände in Zentimetern gibt es keine veröffentlichte Zahl, die Grenze ist von dieser App festgelegt.' },
  head: { kind: 'own', links: [S.sway], text: 'Für den Kopf wurde keine veröffentlichte Grenze gefunden. Auch Tourspieler halten ihn nicht starr: Ihr Brustkorb wandert im Rückschwung 3 bis 6 cm vom Ziel weg. Gemeldet wird deshalb nur deutlich mehr Bewegung.' },
  posture: { kind: 'data', links: [S.holman, S.motionedge, S.tpiEarly], text: 'Tourspieler halten ihre Vorbeugung bis zum Treffmoment auf 2 bis 3° genau, auf Fotos beugten sie sich eher noch 2° weiter vor. Amateure verlieren laut MotionEdge 6 bis 10°. Dass die Hüfte zum Ball schiebt, fand das Titleist Performance Institute bei etwa zwei von drei Amateuren.' },
  weight: { kind: 'data', links: [S.golftec, S.sway, S.okuda], text: 'Im Treffmoment ist die Hüfte guter Spieler je nach Messweise 4 bis 12 cm näher am Ziel als beim Ansprechen. Bei Spielern mit Handicap 30 liegt sie im Schnitt gut 1 cm dahinter. Gemessen wird hier die Hüfte, nicht der Druck unter den Füßen. Ab 14 cm weist die App auf seitliches Rutschen hin, diese Grenze ist selbst gesetzt.' },
  chicken: { kind: 'teach', links: [S.tpiChicken, S.amg, S.elbow], text: 'Das Titleist Performance Institute beschreibt den gebeugten Führungsarm beim Treffen als Fehler, nennt aber keine Gradzahl. Bei Profis wurden im Treffmoment im Mittel etwa 20 bis 38° gemessen. Für die Zeit danach ist die Grenze von dieser App festgelegt.' },
  tempo: { kind: 'data', links: [S.grober, S.tempo], text: 'Yale-Forscher maßen bei Tourspielern 2,5 bis 3,5 zu 1, im Mittel etwa 3. Eine neuere Auswertung mit 3D-Daten kommt auf etwa 3,8 zu 1. Der Bereich deckt beide ab. Wichtiger als die Zahl ist, dass dein Tempo gleich bleibt.' },
  finish: { kind: 'own', links: [S.zheng], text: 'Für die Endposition wurde keine veröffentlichte Zahl gefunden. Im Treffmoment ist das Becken von Tourspielern schon 42 bis 52° offen und dreht danach weiter. Die Grenzen sind von dieser App festgelegt: Weil die Kamera ungenau ist, gelten schon 60° als erreicht, gemeldet wird wegen der Messgenauigkeit erst unter 50° (von der Seite) oder unter 35° (von vorne, dort ist die Drehung am Ende schwerer zu sehen).' },
};

const P = {
  trackman: { name: 'TrackMan: Tempo beim Putten', url: 'https://support.trackmangolf.com/hc/en-us/articles/39762233521691-Parameters-Tempo-Putting' },
  zeng: { name: 'Zeng u. a. 2026, 29 Spieler mit niedrigem Handicap', url: 'https://doi.org/10.3389/fbioe.2026.1975815' },
  kinetics: { name: 'Human Kinetics: Putting Techniques (Lehrbuch)', url: 'https://us.humankinetics.com/blogs/excerpt/putting-techniques' },
  setup: { name: 'GolfWRX: Set-up beim Putten, mit Daten von PGA-Tour-Spielern', url: 'https://golfwrx.com/135263/master-these-three-set-up-keys-for-less-three-putts/' },
  head: { name: 'Lee u. a. 2008, McMaster University (Pressemitteilung)', url: 'https://www.eurekalert.org/news-releases/663505' },
  karlsen: { name: 'Karlsen u. a. 2008, 71 sehr gute Spieler', url: 'https://doi.org/10.1080/02640410701530902' },
  gryc: { name: 'Gryc u. a. 2017, Journal of Human Kinetics', url: 'https://doi.org/10.1515/hukin-2017-0113' },
};

export const PUTT_SOURCES = {
  pEyes: { kind: 'teach', links: [P.kinetics, P.setup, P.gryc], text: 'Lehrbücher empfehlen die Augen direkt über dem Ball. Andere Trainer lassen auch eine Stellung etwas innerhalb der Linie zu. Eine Grenze in Zentimetern gibt es nicht, die 8 cm sind von dieser App festgelegt. Der Ball wird nicht erkannt, gemessen wird bis zum Putterkopf.' },
  pHang: { kind: 'teach', links: [P.kinetics], text: 'Das Lehrbuch „Putting Techniques“ verlangt Arme und Hände unter den Schultern. Die Grenze in Zentimetern ist von dieser App festgelegt.' },
  pPlane: { kind: 'teach', links: [P.setup], text: 'Die Verlängerung des Schafts soll beim Ansprechen durch den hinteren Unterarm laufen. Die Gradzahl ist von dieser App festgelegt.' },
  pStance: { kind: 'teach', links: [P.setup, P.kinetics], text: 'Die meisten getesteten Spieler standen mit 28 bis 36 cm Abstand zwischen den Füßen, das Lehrbuch „Putting Techniques“ empfiehlt schulterbreit. Der Bereich deckt beides ab.' },
  pHead: { kind: 'own', links: [P.head, P.kinetics], text: 'Das Lehrbuch „Putting Techniques“ rät, den Kopf stillzuhalten. In einer kleinen Studie bewegten Könner den Kopf aber genauso viel wie Anfänger, nur gegen die Richtung des Putters statt mit ihm. Eine Zahl wurde nicht gefunden, die 3 cm sind von dieser App festgelegt.' },
  pBody: { kind: 'teach', links: [P.kinetics], text: 'Das Lehrbuch „Putting Techniques“ beschreibt einen ruhigen Unterkörper ohne Gewichtsverlagerung. Die 3 cm hat diese App festgelegt, sie liegen knapp über der Messungenauigkeit.' },
  pArms: { kind: 'teach', links: [P.kinetics, P.gryc], text: 'Die Bewegung kommt aus den Schultern, Arme und Handgelenke bewegen sich kaum selbst. Die Gradzahl ist von dieser App festgelegt.' },
  pTempo: { kind: 'data', links: [P.trackman, P.zeng], text: 'Tourspieler liegen laut TrackMan meist zwischen 1,9 und 2,1 zu 1. Bei 29 guten Amateuren wurden je nach Länge des Putts im Mittel 2,2 bis 2,4 zu 1 gemessen. Der Bereich hat Spielraum für Messfehler.' },
  pWrist: { kind: 'teach', links: [P.kinetics, P.karlsen], text: 'Das Lehrbuch „Putting Techniques“ verlangt feste Handgelenke bis zum Ende. Wichtig ist das, weil die Richtung bei guten Spielern zu etwa 80 % an der Stellung der Schlagfläche hängt. Die Gradzahl hat diese App festgelegt, die Schlagfläche selbst misst das Programm nicht.' },
  pLength: { kind: 'teach', links: [P.kinetics], text: 'Das Lehrbuch „Putting Techniques“ empfiehlt einen gleich langen Rück- und Durchschwung, wie bei einem Pendel. Die Grenzen nach oben und unten sind von dieser App festgelegt.' },
  pPosture: { kind: 'teach', links: [P.kinetics], text: 'Die Neigung der Wirbelsäule soll im ganzen Schlag gleich bleiben. Die 3° hat diese App festgelegt, sie liegen nahe an der Messungenauigkeit.' },
};
