"use strict";
/* Greiffenwald-TD: Spieldaten und Simulation.
   Läuft unverändert im Browser (klassisches Skript) und in Node (Server, Tests).
   Alles hier muss auf jedem Rechner bitgenau gleich rechnen: kein Math.random, keine Uhrzeit,
   kein Math.hypot. Optik, Ton und Oberfläche hängen über Ereignisse (hooks) daran. */
const SIM_VERSION = 13;    // erhöhen, wenn sich Regeln oder Protokoll ändern
/* ============================ Spieldaten ============================ */
// Route: Portal -> Rune I -> Rune II -> Rune III -> Tor. Jeder Abschnitt braucht freie Bahn auf der geraden Linie,
// denn dort malt index.html den Pfad (Test: „Ohne Türme folgt der Weg dem gemalten Pfad“).
const SOLO_POINTS = [[0, 2], [21, 2], [4, 11], [21, 11], [25, 7]];
// Gelände: . frei, ~ Fluss, = Brücke (begehbar, nicht bebaubar), o Fels, t Eiche, r Ruine
const SOLO_LAND = [
  "...........~~.............",
  "...........~~.............",
  "...........==.............",
  "...........~~.............",
  "......oo....~~........o...",
  ".......o....~~........oo..",
  "............==............",
  "...tt.......==............",
  "...t........~~....rr......",
  ".............~~...r.......",
  ".............~~...........",
  ".............==...........",
  ".............~~...........",
  ".............~~...........",
];
const MAP_VERSION = 2;     // erhöhen, wenn sich SOLO_POINTS oder SOLO_LAND ändern: alte Spielstände bekommen dann ihre Türme erstattet
const SOLO_HP = 1.1;
/* Karten nach Zahl der Plätze; mapFor() wählt zur Spielerzahl die kleinste passende. Bleiben Plätze leer, kommen dort keine Gegner,
   und ihr Land gehört allen. Im Koop hat jeder Spieler ein Gebiet mit zwei Portalen, alle Wege enden am Tor in der Mitte.
   Der Plan ist spiegelgleich, damit es alle gleich schwer haben: land enthält nur die linke Hälfte oder das Viertel oben links,
   einschließlich der mittleren Spalte und Zeile. mirror() ergänzt den Rest.
   lanes: owner = Spieler, side = zweites Portal mit gemischter Begleitwelle, share = Größe der Wellen, points = Portal, Runen, Tor
   zones: Baugebiete je Spieler als Rechtecke [links, oben, rechts, unten], beide Ränder eingeschlossen. Der Rest gehört allen.
   hp: Lebenspunkte der Gegner (im Koop 5% mehr als Ausgleich für die Zauber), gold: Faktor für Startgold und Kopfgeld, wood: Holz je Boss.
   empty: Neben leeren Plätzen fehlt die Hilfe der Nachbartürme. Um diesen Anteil, mal Anteil leerer Plätze, haben die Gegner weniger Lebenspunkte.
   lanes sind nach Spielern geordnet: Die ersten Plätze sind die, die auch bei wenigen Spielern besetzt sind.
   Jede Zeile von land braucht gleich viele Flüsse. Beim Ändern SIM_VERSION erhöhen. */
const flipRow = l => [...l].reverse().join("");
const mirror = (land, down) => { const full = land.map(l => l + flipRow(l.slice(0, -1))); return down ? [...full, ...full.slice(0, -1).reverse()] : full; };
const SIDE = 0.6;             // Größe der Begleitwelle am zweiten Portal
// Bahnen eines Spielers: Hauptweg und Weg vom zweiten Portal, bei Bedarf gespiegelt (W, H: Kartengröße)
const pair = (owner, main, side, W = 0, H = 0) => [main, side].map((pts, k) => ({ owner, side: !!k, share: k ? SIDE : 1, points: pts.map(([x, y]) => [W ? W - 1 - x : x, H ? H - 1 - y : y]) }));
const zoneBox = ([a, b, c, d], W = 0, H = 0) => [W ? W - 1 - c : a, H ? H - 1 - d : b, W ? W - 1 - a : c, H ? H - 1 - b : d];
const HERBST = [[[0, 4], [14, 4], [5, 10], [24, 10], [10, 16], [30, 16]], [[0, 28], [14, 28], [5, 22], [24, 22], [10, 16], [30, 16]]];
const NEBEL = [[[0, 4], [15, 4], [5, 10], [26, 10], [32, 4], [28, 16], [35, 22]], [[0, 20], [13, 20], [26, 10], [32, 4], [28, 16], [35, 22]]];
const NEBEL_S = [[[0, 41], [16, 41], [6, 33], [26, 33], [35, 41], [35, 29], [35, 22]], [[70, 41], [54, 41], [64, 33], [44, 33], [35, 41], [35, 29], [35, 22]]];
const FROST = [[[0, 4], [15, 4], [5, 10], [28, 10], [36, 5], [30, 17], [40, 25]], [[0, 20], [15, 20], [28, 10], [36, 5], [30, 17], [40, 25]]];
const FROST_ZONE = [[1, 1, 39, 18], [1, 19, 28, 24]], NEBEL_ZONE = [[1, 1, 34, 16], [1, 17, 25, 24]];
/* Karten für 8 und 12: Jeder Platz ist ein 23 Felder breiter Streifen am oberen oder unteren Rand, dazwischen liegt das gemeinsame Band mit dem Tor.
   Alle Streifen haben denselben Aufbau. STRIP: Hauptweg und Weg vom zweiten Portal im Streifen ganz links, ohne Tor.
   Ganz außen auf der Zwölferkarte ist es weiter bis zum Tor, dafür ist der Weg im Streifen kürzer (STRIP_FAR). */
const STRIP = [[[20, 0], [18, 6], [6, 11], [18, 16], [6, 22], [20, 31]], [[2, 0], [3, 14], [6, 22], [20, 31]]];
const STRIP_FAR = [[[14, 0], [18, 8], [6, 22], [20, 31]], [[0, 19], [6, 22], [20, 31]]];
// k-ter Streifen von links, am Tor (Spalte gate) gespiegelt und mit der letzten Rune weiter außen: So sind die Wege von dort nicht kürzer
const strip = (k, gate, from = STRIP) => { const turn = (k + 1) * 24 === gate; return from.map(pts => [...pts.slice(0, -1).map(([x, y]) => [turn ? gate - x : k * 24 + x, y]), turn ? [gate - 23, 31] : [k * 24 + 20, 31], [gate, 38]]); };
// seats: [Streifen, rechts, unten] je Spieler
const strips = (gate, seats) => {
  const W = 2 * gate + 1, H = 77, last = gate / 24 - 1;
  return { lanes: seats.flatMap(([k, right, down], p) => pair(p, ...strip(k, gate, last > 1 && !k ? STRIP_FAR : STRIP), right ? W : 0, down ? H : 0)),
    zones: seats.map(([k, right, down]) => [zoneBox([k * 24 + 1, 1, k * 24 + 23, 33], right ? W : 0, down ? H : 0)]) };
};
const four = k => [[k, 0, 0], [k, 1, 0], [k, 0, 1], [k, 1, 1]], far = [[0, 0, 0], [0, 1, 1], [0, 1, 0], [0, 0, 1]];     // außen zuerst schräg gegenüber
const MAPS = {
  1: { name: "Greiffenwald", theme: 0, hp: SOLO_HP, gold: 1, wood: 2, land: SOLO_LAND, zones: null, lanes: [{ owner: 0, side: false, share: 1, points: SOLO_POINTS }] },
  2: { name: "Herbstfurt", theme: 1, hp: 1.05, gold: 1.5, wood: 3,
    lanes: [...pair(0, ...HERBST), ...pair(1, ...HERBST, 61)],
    zones: [[[1, 1, 23, 31]], [zoneBox([1, 1, 23, 31], 61)]],
    land: mirror([
      "..................~~...........",
      "..................~~.....r.....",
      "........oo........~~...........",
      "..................~~.......tt..",
      "..................~~...........",
      "...................~~..........",
      "...................~~oo........",
      "..tt............t..~~..........",
      "...................~~..........",
      "..................==...........",
      "..................==...........",
      "..................==...........",
      "..................==...........",
      ".............r....==......r....",
      "....o.............~~...........",
      "..................==...........",
      "..................==...........",
    ], true) },
  3: { name: "Nebelmoor", theme: 2, hp: 1.05, gold: 1.5, wood: 3,
    lanes: [...pair(0, ...NEBEL), ...pair(1, ...NEBEL, 71), ...pair(2, ...NEBEL_S)],
    zones: [NEBEL_ZONE, NEBEL_ZONE.map(b => zoneBox(b, 71)), [[1, 28, 69, 43]]],
    land: mirror([
      "..................~~................",
      "..................~~................",
      "........oo........~~......tt........",
      "..................~~................",
      "..................~~..o.............",
      "...................~~.o.............",
      "...................~~...............",
      "..tt...............~~...............",
      "..................~~................",
      "..................==................",
      "..................==................",
      "..................==............tt..",
      "..................~~................",
      "............rr....~~................",
      "..................==................",
      "......oo..........==................",
      "..................==................",
      "..................==................",
      "..................~~................",
      "..................~~...r............",
      "..................~~...r............",
      "..................~~................",
      "..................~~................",
      "..................~~................",
      "..................~~................",
      ".....o.............~~...............",
      "...................~~...............",
      "...................~~...............",
      "............tt.....~~.o.............",
      "..................~~................",
      "..................~~................",
      "..................~~..........r.....",
      "..................==................",
      "..................==................",
      "..................==................",
      "..................~~................",
      "...r..............~~................",
      "...r..............~~..oo............",
      "..................~~................",
      "..................~~................",
      "..................~~................",
      "..................~~.....o..........",
      "..................~~........tt......",
      "..................~~................",
      "..................~~................",
    ]) },
  4: { name: "Frostfeste", theme: 3, hp: 1.05, gold: 1.5, wood: 3,
    lanes: [...pair(0, ...FROST), ...pair(1, ...FROST, 81), ...pair(2, ...FROST, 0, 51), ...pair(3, ...FROST, 81, 51)],
    zones: [FROST_ZONE, FROST_ZONE.map(b => zoneBox(b, 81)), FROST_ZONE.map(b => zoneBox(b, 0, 51)), FROST_ZONE.map(b => zoneBox(b, 81, 51))],
    land: mirror([
      "...................~~....................",
      ".........o.........~~....................",
      "........oo.........~~.......tt...........",
      "...................~~....................",
      "....................~~.oo................",
      "....................~~..o................",
      "....................~~...................",
      "..tt................~~...................",
      "..t................~~....................",
      "...................==.................r..",
      "...................==.................r..",
      "...................==....................",
      "...................~~....................",
      ".............rr....~~....................",
      "...................~~...............tt...",
      ".......oo..........==....................",
      "...................==....................",
      "...................==.................t..",
      "...................==....................",
      "...................~~....................",
      "...................~~...r................",
      "...................~~...r................",
      "...................~~....................",
      "....tt......o......~~.....o..............",
      "...................~~.............o......",
      "...................~~....................",
    ], true) },
  8: { name: "Moosgrund", theme: 0, hp: 1.05, empty: 0.5, gold: 1.5, wood: 3, ...strips(48, [...four(1), ...far]),
    land: mirror([
      "...........~~.......................~~...........",
      "........oo.~~.......................~~.oo........",
      ".........o.~~.......................~~.o.........",
      "...........~~.......................~~...........",
      "...........~~.......................~~...........",
      "...........~~.......................~~...........",
      "...........~~.......................~~...........",
      "...........~~.......................~~...........",
      "...........==.......................==...........",
      "............==.....................==............",
      "............~~.....................~~............",
      "............~~.....................~~............",
      "............~~.....................~~............",
      "............==.....................==............",
      "............==.....................==............",
      "........o...==.......r.....r.......==...o........",
      "............~~.......r.....r.......~~............",
      "...........~~.......................~~...........",
      "...........==.......................==...........",
      "...........==.......................==...........",
      "...........==....oo...........oo....==...........",
      "...........~~.......................~~...........",
      "...........~~.......................~~...........",
      "...........~~.......................~~...........",
      "...........==.......................==...........",
      "...........==.........t...t.........==...........",
      "..tt.......==.......................==.......tt..",
      "..t.........==.....................==.........t..",
      "............==.....................~~............",
      "........rr..~~.....................~~..rr........",
      "............~~.....................~~............",
      "............~~.....................~~............",
      "............~~.....................~~............",
      "............~~.....................==............",
      "............~~.....................==............",
      "............~~.....................==............",
      "............~~.....................==............",
      "............~~.....................~~............",
      "............~~.....................~~............",
    ], true) },
  12: { name: "Dämmerheide", theme: 1, hp: 1.05, empty: 0.35, gold: 1.5, wood: 3, ...strips(72, [...four(2), ...four(1), ...far]),
    land: mirror([
      "...........~~......................~~.......................~~...........",
      "........oo.~~...................oo.~~.......................~~.oo........",
      ".........o.~~....................o.~~.......................~~.o.........",
      "...........~~......................~~.......................~~...........",
      "...........~~......................~~.......................~~...........",
      "...........~~......................~~.......................~~...........",
      "...........~~......................~~.......................~~...........",
      "...........~~......................~~.......................~~...........",
      "...........~~..tt..................==.......................==...........",
      "............~~......................==.....................==............",
      "............~~......................~~.....................~~............",
      "............~~......................~~.....................~~............",
      "............==......................~~.....................~~............",
      "............==......................==.....................==............",
      "............==......................==.....................==............",
      "........o...==.......r..........o...==.......r.....r.......==...o........",
      "............==.......r..............~~.......r.....r.......~~............",
      "...........==......................~~.......................~~...........",
      "...........==......................==.......................==...........",
      "...........~~......................==.......................==...........",
      "...........~~....oo................==....oo...........oo....==...........",
      "...........~~......................~~.......................~~...........",
      "...........~~......................~~.......................~~...........",
      "...........~~......................~~.......................~~...........",
      "...........==......................==.......................==...........",
      "...........==.........t............==.........t...t.........==...........",
      "..tt.......==.............tt.......==.......................==.......tt..",
      "..t.........==............t.........==.....................==.........t..",
      "............==......................==.....................~~............",
      "........rr..~~..................rr..~~.....................~~..rr........",
      "............~~......................~~.....................~~............",
      "............~~......................~~.....................~~............",
      "............~~......................==.....................~~............",
      "............~~......................==.....................==............",
      "............~~......................==.....................==............",
      "............~~......................~~.....................==............",
      "............~~......................~~.....................==............",
      "............~~......................~~.....................==............",
      "............~~......................~~.....................~~............",
    ], true) },
};
/* Level der Kampagne, nur für einen Spieler. Ein Level ist eine Karte wie in MAPS (name, theme, hp, gold, wood, land, zones: null, lanes: eine Bahn je Portal, alle mit owner 0 und side false), dazu:
   start: Gold, Holz und Leben zu Beginn. Schwierigkeitsstufen gibt es im Level nicht, es zählt immer „Normal“; die Gegnerstärke steht in hp
   waves: je Welle [Gegnerart, Stärke]. Gegnerart: Nummer in WAVES ab 1. Stärke: so viel Leben und Kopfgeld wie in dieser Welle des Schnellen Spiels, ohne Angabe die laufende Nummer
   towers: erlaubte Türme. version: erhöhen, wenn sich points oder land ändern, alte Spielstände bekommen ihre Türme dann erstattet
   stars: Ziele für Stern 2 und 3, Stern 1 ist der Sieg. lost: so viele Leben dürfen höchstens verloren gehen. goal: { without: Turm } diesen Turm nie bauen,
     { towers: Zahl } nie mehr Türme zugleich, Palisaden zählen nicht
   chapter: Kapitel. hints: true zeigt beim ersten Mal kurze Hinweise zur Bedienung (HINTS in index.html)
   text: Geschichte für die Levelkarte. Die Reihenfolge hier ist die der Kampagne; neue Türme ergeben sich daraus, was im Level davor noch nicht in towers stand
   Der Schlüssel ist der Name in S.map und im Spielstand, keine Zahl, damit er sich nicht mit MAPS überschneidet. Beim Ändern SIM_VERSION erhöhen. */
const LEVELS = {
  waldrand: { name: "Am Waldrand", chapter: 1, version: 1, theme: 0, hp: 3, gold: 1, wood: 1, zones: null,
    text: "Am Rand des Greiffenwalds regt sich etwas. Waldwichte und Graupelzwölfe kommen aus einem alten Portal und ziehen zum Tor. Halte sie mit Pfeiltürmen auf und verstelle ihnen mit Palisaden den Weg.",
    start: { gold: 100, wood: 0, lives: 20 }, waves: [[1], [1], [2], [1], [2], [1], [2], [2]], towers: ["pfeil", "wall"], stars: { lost: 0, goal: { towers: 4 } }, hints: true,
    lanes: [{ owner: 0, side: false, share: 1, points: [[0, 3], [15, 3], [4, 8], [19, 8]] }],
    land: [
      "....................",
      "....................",
      "....................",
      "....................",
      ".....o............t.",
      ".tt..oo..........tt.",
      "..t..............t..",
      "....................",
      "....................",
      "....................",
      ".........rr.........",
      "....................",
    ] },
  raeuberfurt: { name: "Räuberfurt", chapter: 1, version: 1, theme: 1, hp: 2.1, gold: 1, wood: 1, zones: null,
    text: "An der Furt lauern Wegelagerer. Ihre Rüstung hält Pfeile ab, gegen Klingen hilft sie wenig. Der neue Klingenturm trifft alles, was dicht an ihm vorbeiläuft: Stell ihn in die Biegungen.",
    start: { gold: 120, wood: 0, lives: 20 }, waves: [[1], [2], [3], [1], [3], [2], [3], [1], [3]], towers: ["pfeil", "klinge", "wall"], stars: { lost: 0, goal: { without: "klinge" } },
    lanes: [{ owner: 0, side: false, share: 1, points: [[0, 9], [16, 9], [16, 3], [4, 3], [4, 6], [21, 6]] }],
    land: [
      "..........~~..........",
      "..........~~..........",
      "..........~~..........",
      "..........==..........",
      "..........~~..........",
      ".t........~~.......o..",
      "..........==..........",
      "..........~~..........",
      "..........~~......rr..",
      "..........==..........",
      "..tt......~~..........",
      "..........~~..........",
      "..........~~..........",
    ] },
  fledermoor: { name: "Fledermoor", chapter: 1, version: 1, theme: 2, hp: 1.4, gold: 1, wood: 1, zones: null,
    text: "Über dem Moor kreisen Flederratten. Sie fliegen geradewegs von Rune zu Rune und kümmern sich nicht um dein Labyrinth, und Klingen erreichen sie nicht. Am Ende kommt der Ogerhäuptling selbst.",
    start: { gold: 140, wood: 0, lives: 20 }, waves: [[1], [4], [3], [2], [4], [3], [4], [2], [4], [5]], towers: ["pfeil", "klinge", "wall"], stars: { lost: 2, goal: { towers: 6 } },
    lanes: [{ owner: 0, side: false, share: 1, points: [[0, 2], [6, 2], [12, 10], [18, 2], [22, 6]] }],
    land: [
      ".......................",
      ".......................",
      ".......................",
      "...........tt..........",
      "...........t...........",
      "..r.........o..........",
      "...........oo..........",
      ".....t.................",
      "....tt..............t..",
      ".................rr.tt.",
      ".................r.....",
      ".......................",
      ".......................",
    ] },
  steinbruch: { name: "Alter Steinbruch", chapter: 2, version: 1, theme: 1, hp: 1.9, gold: 1, wood: 1, zones: null,
    text: "Zwischen den Felsen ist kaum Platz zum Bauen. Die Steinrücken sind gepanzert wie Mauern, an ihnen prallt fast alles ab. Der Kanonenturm knackt sie: Such ihm einen Platz, von dem er mehrere Wege erreicht.",
    start: { gold: 150, wood: 0, lives: 20 }, waves: [[1], [3], [7], [2], [7], [3], [4], [7], [2], [7]], towers: ["pfeil", "klinge", "kanone", "wall"], stars: { lost: 0, goal: { without: "wall" } },
    lanes: [{ owner: 0, side: false, share: 1, points: [[0, 2], [17, 2], [17, 10], [4, 10], [4, 6], [21, 6]] }],
    land: [
      "ooooooooooooooooooooo.",
      "oo.oooo..ooooo..oooor.",
      "..................ooo.",
      "..................o.o.",
      "ooo.oo..ooo.oo.o..oor.",
      "rooo..............oo..",
      "......................",
      "oo................oo..",
      "oo....oo.ooo.oo...or..",
      "ooo...............ooo.",
      "oo................oo..",
      "oor.oooo.oooo.ooo.ooo.",
      "oooooooooooooooooooooo",
    ] },
  zwillingspfad: { name: "Zwillingspfad", chapter: 2, version: 1, theme: 3, hp: 0.85, gold: 1, wood: 1, zones: null,
    text: "Oben in den Bergen haben sich gleich zwei Portale geöffnet, und erst am Tor treffen sich ihre Wege. Eisenritter fürchten vor allem Magie. Der Frostturm schadet ihnen und bremst alles, was er trifft.",
    start: { gold: 280, wood: 0, lives: 20 }, waves: [[1], [2], [8], [3], [8], [7], [2], [8], [4], [3], [8]], towers: ["pfeil", "klinge", "kanone", "frost", "wall"], stars: { lost: 1, goal: { towers: 8 } },
    lanes: [{ owner: 0, side: false, share: 0.5, points: [[0, 3], [19, 3], [23, 7]] }, { owner: 0, side: false, share: 0.5, points: [[0, 11], [19, 11], [23, 7]] }],
    land: [
      "........................",
      "........................",
      "........................",
      "........................",
      "........................",
      ".....tt..........o......",
      ".....t......r...........",
      "............rr..........",
      "...oo.............t.....",
      ".........o........t.....",
      "........................",
      "........................",
      "........................",
      "........................",
      "........................",
    ] },
  spinnenschlucht: { name: "Spinnenschlucht", chapter: 2, version: 1, theme: 2, hp: 1.4, gold: 1, wood: 1, zones: null,
    text: "Tief in der Schlucht haust die Spinnenmutter. Harpyien bewachen den Weg zu ihr aus der Luft, und ihre Haut hält Pfeile ab. Der Giftturm wirkt am Boden wie in der Luft und sucht sich immer neue Opfer.",
    start: { gold: 220, wood: 0, lives: 20 }, waves: [[1], [9], [3], [8], [9], [7], [2], [9], [4], [8], [9], [10]], towers: ["pfeil", "klinge", "kanone", "frost", "gift", "wall"], stars: { lost: 2, goal: { without: "pfeil" } },
    lanes: [{ owner: 0, side: false, share: 1, points: [[0, 2], [22, 2], [22, 7], [3, 7], [3, 11], [25, 11]] }],
    land: [
      "........~~.......~~.......",
      "........~~.......~~.......",
      "........==.......==.......",
      "........~~.......~~.......",
      "....tt..~~...r...~~.....t.",
      ".....t..~~...r...~~.....t.",
      "........~~.......~~.......",
      "........==.......==.......",
      "........~~.......~~.......",
      ".o......~~..oo...~~...r...",
      "........~~.......~~.......",
      "........==.......==.......",
      "........~~.......~~.......",
      "........~~.......~~.......",
    ] },
};
const mapOf = key => Object.hasOwn(LEVELS, key) ? LEVELS[key] : MAPS[key];
const mapVersion = level => level === undefined ? MAP_VERSION : LEVELS[level].version;      // level: Schlüssel in LEVELS, ohne Angabe die Einzelkarte
const LAST_WAVE = 30;         // im Schnellen Spiel und im Koop; mit Leveln siehe sim.lastWave
const BUILD_TIME = 20;

const ARMOR = { leicht: "Leicht", mittel: "Mittel", schwer: "Schwer", fest: "Befestigt", held: "Held" };
const ATTACK = { normal: "Normal", stich: "Stich", belag: "Belagerung", magie: "Magie", chaos: "Chaos" };
const VERSUS = {
  normal: { leicht: 1,    mittel: 1.5,  schwer: 1, fest: 0.7,  held: 1 },
  stich:  { leicht: 2,    mittel: 0.75, schwer: 1, fest: 0.35, held: 0.5 },
  belag:  { leicht: 1,    mittel: 0.5,  schwer: 1, fest: 1.5,  held: 0.5 },
  magie:  { leicht: 1.25, mittel: 0.75, schwer: 2, fest: 0.35, held: 0.5 },
  chaos:  { leicht: 1,    mittel: 1,    schwer: 1, fest: 1,    held: 1 },
};

const LEVEL_COST = [1, 1.5, 3, 6];
const LEVEL_DMG = [1, 2.6, 6, 14.5];
const TOWERS = {
  pfeil:   { key: "Q", name: "Pfeilturm", gold: 15, dmg: 10, cd: 0.7, range: 3.6, atk: "stich", air: true, ground: true, proj: 13, col: "#e8d9a0",
             text: "Schnell und günstig. Stark gegen leichte Rüstung und Flieger." },
  klinge:  { key: "W", name: "Klingenturm", gold: 25, dmg: 13, cd: 0.8, range: 1.6, atk: "normal", ground: true, col: "#cfd8dc",
             text: "Trifft alle Bodengegner direkt um sich herum. Gehört in die Biegungen deines Labyrinths." },
  kanone:  { key: "E", name: "Kanonenturm", gold: 40, dmg: 26, cd: 1.7, range: 4, splash: 1.1, atk: "belag", ground: true, proj: 8, col: "#ffa64d",
             text: "Flächenschaden mit großer Reichweite. Trifft keine Flieger." },
  frost:   { key: "R", name: "Frostturm", gold: 40, dmg: 11, cd: 1.1, range: 3.2, splash: 0.9, slow: [0.3, 0.38, 0.46, 0.54], atk: "magie", air: true, ground: true, proj: 10, col: "#9fe4ff",
             text: "Verlangsamt alle Gegner im Einschlag." },
  gift:    { key: "A", name: "Giftturm", gold: 35, dmg: 7, dot: 7, cd: 1, range: 3.4, atk: "normal", air: true, ground: true, proj: 10, col: "#a6e04a",
             text: "Vergiftet das Ziel vier Sekunden lang und sucht sich bevorzugt unvergiftete Gegner." },
  blitz:   { key: "S", name: "Blitzturm", gold: 70, dmg: 30, cd: 1.4, range: 3.8, chain: 4, atk: "magie", air: true, ground: true, col: "#b9c8ff",
             text: "Der Blitz springt auf bis zu drei weitere Gegner über. Stark gegen schwere Rüstung." },
  trommel: { key: "D", name: "Kriegstrommel", gold: 60, range: 2.2, aura: [0.15, 0.25, 0.35, 0.5], col: "#ff9d7a",
             text: "Greift nicht an. Türme in Reichweite schießen schneller, mehrere Trommeln addieren sich nicht." },
  chaos:   { key: "F", name: "Chaosobelisk", gold: 130, wood: 1, dmg: 125, cd: 1.5, range: 4.5, atk: "chaos", air: true, ground: true, proj: 12, col: "#d58bff",
             text: "Voller Schaden gegen jede Rüstung. Das Mittel gegen Bosse." },
  wall:    { key: "Y", name: "Palisade", gold: 5, wall: true, col: "#a57a48",
             text: "Billiges Labyrinth-Stück ohne Angriff. Türme lassen sich direkt darüber bauen." },
};
const TYPES = Object.keys(TOWERS);
/* Spezialisierungen im Koop: Ein Turm der höchsten Stufe bekommt eine von zweien, endgültig.
   dmg, cd, dot, splash sind Faktoren, range ein Zuschlag, alles andere ersetzt den Wert des Turms.
   multi: Ziele gleichzeitig, boss: Schadensfaktor gegen Bosse */
const SPECS = {
  pfeil:   [{ name: "Salve", text: "Schießt auf drei Gegner gleichzeitig.", multi: 3 },
            { name: "Scharfschütze", text: "Doppelter Schaden und deutlich mehr Reichweite.", dmg: 2, range: 1.5 }],
  klinge:  [{ name: "Wirbel", text: "Größerer Umkreis und mehr Schaden.", range: 0.8, dmg: 1.3 },
            { name: "Runenklinge", text: "Doppelter Schaden, der jede Rüstung voll trifft.", dmg: 2, atk: "chaos" }],
  kanone:  [{ name: "Großkaliber", text: "Viel größere Explosion und mehr Schaden.", splash: 1.6, dmg: 1.4 },
            { name: "Erschütterung", text: "Getroffene Gegner werden stark verlangsamt.", slow: [0.45, 0.45, 0.45, 0.45], dmg: 1.4 }],
  frost:   [{ name: "Schneesturm", text: "Verlangsamt in viel größerem Umkreis.", splash: 2 },
            { name: "Eislanze", text: "Vierfacher Schaden an einem einzelnen Ziel.", dmg: 4, splash: 0 }],
  gift:    [{ name: "Seuche", text: "Vergiftet alle Gegner im Einschlag.", newSplash: 1.1 },
            { name: "Ätzgift", text: "Doppelt so starkes Gift.", dot: 2 }],
  blitz:   [{ name: "Kettensturm", text: "Der Blitz trifft bis zu acht Gegner.", chain: 8 },
            { name: "Überladung", text: "Zweieinhalbfacher Schaden, trifft höchstens zwei Gegner.", dmg: 2.5, chain: 2 }],
  trommel: [{ name: "Kriegsruf", text: "Noch schnellerer Takt für Türme in Reichweite.", aura: [0.8, 0.8, 0.8, 0.8] },
            { name: "Weiter Schall", text: "Der Trommelschlag reicht viel weiter.", range: 1.6 }],
  chaos:   [{ name: "Königsmörder", text: "Doppelter Schaden gegen Bosse.", boss: 2 },
            { name: "Zwillingsstrahl", text: "Schießt auf zwei Gegner gleichzeitig.", multi: 2 }],
};
const FORMS = Object.fromEntries(Object.entries(SPECS).map(([type, list]) => [type, list.map(o => {
  const d = { ...TOWERS[type] };
  for (const k of ["multi", "boss", "atk", "slow", "chain", "aura"]) if (o[k]) d[k] = o[k];
  for (const k of ["dmg", "cd", "dot", "splash"]) if (o[k] !== undefined) d[k] *= o[k];
  if (o.range) d.range += o.range; if (o.newSplash) d.splash = o.newSplash;
  return d;
})]));
const formOf = t => t.spec === undefined ? TOWERS[t.type] : FORMS[t.type][t.spec];    // Werte des Turms samt Spezialisierung
const specCost = t => t.lvl === 3 && t.spec === undefined && SPECS[t.type] ? { gold: TOWERS[t.type].gold * 6, wood: 1 } : null;

/* Zauber im Koop: Jeder wählt in der Lobby einen und wirkt ihn überall auf der Karte, auch bei Mitspielern.
   aim: braucht ein Zielfeld, r: Radius in Feldern, time: Wirkdauer in Spielsekunden. Stärke von Meteor und Goldregen: meteorDmg(), rainGold() */
const SPELL_CD = 90;          // Spielsekunden bis zum nächsten Zauber
const SPELLS = {
  frost:  { name: "Frostschlag", short: "Frost", aim: true, r: 4.5, time: 6, slow: 0.6, col: "#8fdcff", text: "Verlangsamt alle Gegner im Umkreis 6 Sekunden lang um 60%, Bosse um 30%. Wirkt auch auf magieimmune Gegner." },
  meteor: { name: "Meteor", short: "Meteor", aim: true, r: 3, col: "#ff8a3c", text: "Hoher Schaden an allen Gegnern im Umkreis, am Boden und in der Luft. Das Kopfgeld bekommt, wessen Welle es ist." },
  rausch: { name: "Kampfrausch", short: "Rausch", aim: true, r: 4.5, time: 10, haste: 0.6, col: "#ff5a45", text: "Alle Türme im Umkreis greifen 10 Sekunden lang um 60% schneller an, egal wem sie gehören." },
  gold:   { name: "Goldregen", short: "Gold", aim: false, col: "#f4c542", text: "Etwas Gold für jeden Spieler, mit jeder Welle mehr. Braucht kein Ziel." },
};
const FIRST_SPELL = Object.keys(SPELLS)[0];      // für alle, die nichts wählen
/* Prüfungen im Koop: Zu jeder Bosswelle stimmt das Team ab, ob die nächsten TRIAL_WAVES Wellen schwerer werden.
   speed, hp, count, gold sind Faktoren für die Gegner, wood: Holz für jeden, sobald alle diese Wellen überstanden sind.
   Bei horde bringt jeder zusätzliche Gegner Kopfgeld: Ohne gold unter 1 hilft die Prüfung mehr, als sie schadet */
const TRIAL_WAVES = 4;
const TRIALS = {
  eile:  { name: "Eilmarsch", speed: 1.25, wood: 1, bad: "Gegner 25% schneller", good: "1 Holz für jeden" },
  fell:  { name: "Dickes Fell", hp: 1.25, gold: 1.3, bad: "Gegner mit 25% mehr Leben", good: "30% mehr Kopfgeld" },
  horde: { name: "Große Horde", count: 1.3, hp: 0.95, gold: 0.85, bad: "30% mehr, je 5% schwächer", good: "etwa 10% mehr Kopfgeld" },
};

// Name, Gestalt, Rüstung, Anzahl, HP-Faktor, Tempo, Farbe, Merkmale
const WAVES = [
  ["Waldwichte", "man", "leicht", 10, 1, 1.5, "#7fae52"],
  ["Graupelzwölfe", "beast", "leicht", 10, 0.8, 2.3, "#8d8f93"],
  ["Wegelagerer", "man", "mittel", 12, 1, 1.5, "#a8683f"],
  ["Flederratten", "air", "leicht", 10, 0.75, 1.7, "#7a5a86"],
  ["Ogerhäuptling", "boss", "held", 1, 0.8, 1.1, "#b98a56"],
  ["Knochenschar", "man", "mittel", 24, 1, 1.6, "#d9d5c0"],
  ["Steinrücken", "beast", "fest", 10, 1.05, 1.2, "#77766b"],
  ["Eisenritter", "man", "schwer", 12, 1.1, 1.5, "#8ea0b3"],
  ["Harpyien", "air", "mittel", 12, 0.75, 1.8, "#c08a62"],
  ["Spinnenmutter", "boss", "held", 1, 0.85, 1.3, "#5d4a72"],
  ["Hetzhunde", "beast", "mittel", 14, 0.8, 2.6, "#8c4a35"],
  ["Runengolems", "brute", "fest", 8, 0.9, 1.2, "#5f86a0", { immune: true }],
  ["Mooshexen", "man", "leicht", 14, 1, 1.5, "#4f8f6a", { regen: 0.03 }],
  ["Jungdrachen", "air", "schwer", 10, 0.75, 1.7, "#b0483c"],
  ["Kriegsfürst Harrok", "boss", "held", 1, 0.9, 1.2, "#9a3d34"],
  ["Rattenflut", "beast", "leicht", 34, 1, 1.9, "#6d6257"],
  ["Lanzenreiter", "beast", "schwer", 14, 0.85, 2.5, "#7f8fb5"],
  ["Rammböcke", "brute", "fest", 10, 1.1, 1.1, "#7a5b3c"],
  ["Sturmkrähen", "air", "leicht", 20, 0.8, 2, "#3f4a5c"],
  ["Frostwyrm", "boss", "held", 1, 0.62, 1.2, "#8fd0ea", { fly: true }],
  ["Grabwächter", "man", "mittel", 18, 1.05, 1.5, "#93a37b", { regen: 0.03 }],
  ["Obsidiangolems", "brute", "fest", 10, 0.9, 1.2, "#4b4458", { immune: true }],
  ["Schattenwölfe", "beast", "leicht", 20, 0.85, 2.8, "#4a4f66"],
  ["Plattenträger", "brute", "schwer", 14, 1.15, 1.3, "#aab4bd"],
  ["Hexenkönigin Yrsa", "boss", "held", 1, 0.9, 1.3, "#8a4f9e", { regen: 0.004 }],
  ["Gargylen", "air", "fest", 14, 0.65, 1.8, "#7d8790"],
  ["Blutreiter", "beast", "mittel", 20, 0.9, 2.6, "#a03838"],
  ["Ahnengeister", "man", "leicht", 26, 1, 1.7, "#a9e0d3", { immune: true }],
  ["Eisenkolosse", "brute", "schwer", 10, 1.2, 1.2, "#6f7f8c"],
  ["Der Greiffenkönig", "boss", "held", 1, 1.15, 1.1, "#c08a30", { regen: 0.003 }],
];
const DIFFS = {
  leicht: { name: "Leicht", hp: 0.72, lives: 30, gold: 160, note: "30 Leben, schwächere Gegner" },
  normal: { name: "Normal", hp: 1, lives: 20, gold: 130, note: "20 Leben" },
  schwer: { name: "Schwer", hp: 1.35, lives: 10, gold: 130, note: "10 Leben, zähe Gegner" },
};
const AIMS = { first: "Vorderster", strong: "Stärkster", near: "Nächster" };

// Lebenspunkte der n-ten Welle, bevor sie auf ihre Gegner verteilt werden
function waveHp(n) {
  let total = 330 + 105 * n + 74 * n * n;
  for (let i = LAST_WAVE; i < n; i++) total *= 1.11;
  return total;
}
const meteorDmg = n => Math.round(waveHp(n) * 0.06);                     // gut die Hälfte eines gewöhnlichen Gegners der Welle
const rainGold = (n, players) => Math.max(1, Math.round((12 + 3 * n) / players));   // je Spieler; geteilt, weil es bei vielen Spielern auch öfter regnet
// Stärke der n-ten Welle; kind: Gegnerart, sonst die der Welle selbst
function waveInfo(n, kind = n) {
  const d = WAVES[(kind - 1) % WAVES.length], o = d[7] || {};
  const boss = d[1] === "boss", total = waveHp(n);
  return {
    n, name: d[0], look: d[1], armor: d[2], count: d[3], speed: d[5], color: d[6], boss,
    fly: d[1] === "air" || !!o.fly, immune: !!o.immune, regen: o.regen || 0,
    hp: Math.round(total * d[4] / d[3] * (boss ? 0.75 : 1)),
    gold: Math.max(1, Math.round((45 + 10 * n) / d[3])),
  };
}

// Begleitwelle am zweiten Portal: zu jeder Welle eine schon bekannte Gegnerart, die andere Türme verlangt als die Hauptwelle
const ESCORTS = [1, 1, 2, 3, 2, 4, 4, 6, 7, 8, 8, 9, 12, 11, 14, 12, 13, 14, 17, 18, 19, 16, 21, 19, 24, 23, 26, 24, 28, 29];
const escortInfo = n => waveInfo(n, ESCORTS[(n - 1) % ESCORTS.length]);

/* ============================ Regeln fürs Zusammenspiel ============================ */
const MAX_PLAYERS = Math.max(...Object.keys(MAPS));
const MAX_XY = Math.max(...Object.values(MAPS).flatMap(m => [m.land[0].length, m.land.length])) - 1;
const mapFor = players => Object.keys(MAPS).map(Number).find(n => n >= players);
// Die Leben sind gemeinsam, aber jeder bringt eigene Wellen mit: je Mitspieler die Hälfte der Grundzahl dazu
const LIVES_EACH = 0.5;
const livesFor = (diff, players) => Math.round(DIFFS[diff].lives * (1 + LIVES_EACH * (players - 1)));
const hpFor = players => { const seats = mapFor(players), m = MAPS[seats]; return m.hp * (1 - (m.empty || 0) * (seats - players) / seats); };
const quorum = players => Math.floor(players / 2) + 1;      // so viele müssen bereit sein, damit die Welle früher kommt
const TICK = 1 / 60;
const DIAG = Math.round(Math.SQRT2 * 2 ** 40) / 2 ** 40;   // schräger Schritt; so gerundet sind Summen exakt, egal in welcher Reihenfolge

/* ============================ Hilfen ============================ */
const NO_BUILD = { "~": "Im Fluss lässt sich nicht bauen.", "=": "Die Brücken müssen frei bleiben.", o: "Dort steht ein Fels.", t: "Dort steht eine alte Eiche.", r: "Dort steht eine Ruine." };
const dist = (dx, dy) => Math.sqrt(dx * dx + dy * dy);   // anders als Math.hypot überall exakt gleich
const upCost = t => t.lvl >= 3 || TOWERS[t.type].wall ? null : { gold: Math.round(TOWERS[t.type].gold * LEVEL_COST[t.lvl + 1]), wood: t.lvl === 2 ? 1 : 0 };
const sellValue = t => Math.floor(t.spent * 0.75);
const dmgOf = t => formOf(t).dmg * LEVEL_DMG[t.lvl];
const rangeOf = t => formOf(t).range + (formOf(t).aura || t.type === "klinge" ? 0 : t.lvl * 0.2);
const cdOf = t => formOf(t).cd / (1 + (t.haste || 0) + (t.rageT > 0 ? SPELLS.rausch.haste : 0));
const mayUse = (p, t) => t.owner === p || t.owner === -1;   // -1: gehört allen
function traits(w) {
  const a = [ARMOR[w.armor] + "e Rüstung"];
  if (w.armor === "held") a[0] = "Heldenrüstung";
  if (w.armor === "leicht") a[0] = "Leichte Rüstung";
  if (w.boss) a.unshift("Boss"); if (w.fly) a.push("fliegt"); if (w.immune) a.push("magieimmun"); if (w.regen) a.push("regeneriert");
  if (w.speed >= 2.2) a.push("schnell");
  return a;
}

// Ist d ein brauchbarer Spielstand aus saveData()? Bei Ständen älterer Karten zählen die Felder nicht, ihre Türme werden erstattet
function validSave(d) {
  if (!d || d.level !== undefined && !(typeof d.level === "string" && Object.hasOwn(LEVELS, d.level))) return false;
  const int = (v, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isInteger(v) && v >= min && v <= max, m = mapOf(d.level ?? 1), { land, lanes: [{ points }] } = m, used = new Set();
  const same = d.map === mapVersion(d.level);
  const free = (x, y) => int(x, 1, land[0].length - 2) && int(y, 1, land.length - 2) && !NO_BUILD[land[y][x]] && !points.some(p => p[0] === x && p[1] === y) && !used.has(`${x},${y}`) && !!used.add(`${x},${y}`);
  if (m.waves && !(d.diff === "normal" && d.wave < m.waves.length && d.endless === false && [undefined, true, false].includes(d.missed))) return false;      // nach der letzten Welle ist ein Level vorbei
  return Object.keys(DIFFS).includes(d.diff) && [d.gold, d.wood, d.kills].every(v => int(v)) && int(d.lives, 1) && int(d.wave, 0, 9999) && typeof d.endless === "boolean" && Array.isArray(d.towers) &&
    d.towers.every(t => Array.isArray(t) && TYPES.includes(t[0]) && int(t[3], 0, 3) && int(t[4]) && int(t[5]) && Object.keys(AIMS).includes(t[6]) && (!same || free(t[1], t[2]) && (!m.towers || m.towers.includes(t[0]))));
}

/* ============================ Simulation ============================ */
function createSim(hooks = {}) {
  let S = null, fields = [], legLen = [];                 // fields[Bahn][Abschnitt]: Entfernung zum Ziel des Abschnitts
  let M = null, W = 0, H = 0, N = 0, LANES = [], points = new Set(), solid = null;
  let onWay = [];                                         // gemerkte Wegfelder je Bahn und Abschnitt, siehe crosses()
  let closed = null, lost = null, stamp = 0, OFF = [];                    // closed: Felder, auf denen niemand läuft, samt Türmen
  let blocked = null, visited = null, straight = null, slanted = null;   // Arbeitsspeicher der Wegsuche
  function setMap(key, count) { M = mapOf(key); W = M.land[0].length; H = M.land.length; N = W * H; LANES = M.lanes.filter(l => l.owner < count); points = new Set(LANES.flatMap(l => l.points.map(p => id(p[0], p[1]))));
    solid = Uint8Array.from({ length: N }, (_, i) => +isSolid(i % W, (i / W) | 0));
    closed = Uint8Array.from(solid); lost = new Int32Array(N); stamp = 0; onWay = []; OFF = [-1, 1, -W, W, -W - 1, -W + 1, W - 1, W + 1]; blocked = new Uint8Array(N); visited = new Uint8Array(N); straight = new Int32Array(4 * N); slanted = new Int32Array(4 * N); }
  const id = (x, y) => y * W + x;
  const isPoint = (x, y) => points.has(id(x, y));
  const isRim = (x, y) => (x <= 0 || y <= 0 || x >= W - 1 || y >= H - 1) && !isPoint(x, y);
  const isSolid = (x, y) => isRim(x, y) || "~otr".includes(M.land[y][x]);   // weder begehbar noch bebaubar
  // Zu welchem Platz gehört das Feld? -1: zu keinem. Freie Plätze liefern Nummern ab S.players.length
  const zoneOf = (x, y) => M.zones ? M.zones.findIndex(z => z.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1)) : -1;
  const emit = (name, ...args) => { if (hooks[name]) hooks[name](...args); };

  const coop = () => S.players.length > 1;                // Koop-Regeln hängen an der Spielerzahl, nicht an der Karte
  const lastWave = () => M.waves ? M.waves.length : LAST_WAVE;
  // Welle n dieser Karte, ohne Schwierigkeit und Prüfung
  function waveOf(n) { if (!M.waves) return waveInfo(n); const [kind, strength = n] = M.waves[n - 1]; return { ...waveInfo(strength, kind), n }; }

  // spells: gewählter Zauber je Spieler, seed: Zufallszahl des Servers, aus der die angebotenen Prüfungen folgen. Beides nur im Koop
  // level: Schlüssel in LEVELS, nur allein
  function reset(diff, count = 1, { spells = [], seed = 1, level } = {}) {
    if (level !== undefined && (count > 1 || !Object.hasOwn(LEVELS, level))) throw new Error(`Level nicht spielbar: ${level}, ${count} Spieler`);
    if (level !== undefined) diff = "normal";
    const map = level ?? mapFor(count); setMap(map, count);
    const start = M.start || { gold: Math.round(DIFFS[diff].gold * M.gold), wood: 0, lives: livesFor(diff, count) };
    S = { diff, map, tick: 0, nextId: 1, hpMul: M.start ? M.hp : hpFor(count), lives: start.lives, wave: 0, timer: 45, towers: [], creeps: [], shots: [], spawn: null,
      alive: {}, grid: new Array(N).fill(null), time: 0, over: false, won: false, endless: false, kills: 0, ...(M.stars && { missed: false }),      // missed: Ziel für Stern 3 verfehlt, das bleibt so
      seed: seed >>> 0, vote: null, trials: [],            // vote: laufende Abstimmung { wave, offer }, trials: beschlossene Prüfungen { k, from, to } bis zur Belohnung
      players: Array.from({ length: count }, (_, p) => ({ gold: start.gold, wood: start.wood, ready: false, here: true, gone: false, spell: count > 1 ? spells[p] || FIRST_SPELL : null, cool: 0, vote: -1 })) };
    repath();
    return S;
  }

  /* ---- Wege ---- */
  // Entfernungsfeld zu einem Ziel; diagonal nur, wenn keine Ecke geschnitten wird
  // Zwei Warteschlangen, eine für gerade und eine für schräge Schritte: Beide sind von selbst sortiert, jedes Feld ist nur einmal dran
  function distField(goal) {
    const d = new Float64Array(N).fill(Infinity), block = blocked, done = visited, start = id(goal[0], goal[1]);
    block.set(solid); done.fill(0);
    for (const t of S.towers) block[t.y * W + t.x] = 1;
    let sh = 0, st = 0, dh = 0, dt = 0;                 // Anfang und Ende beider Schlangen
    d[start] = 0; straight[st++] = start;
    while (sh < st || dh < dt) {
      // Werte in d können seit dem Einreihen nur gesunken sein, dann war das Feld schon dran
      if (sh < st && done[straight[sh]]) { sh++; continue; }
      if (dh < dt && done[slanted[dh]]) { dh++; continue; }
      const c = dh >= dt || (sh < st && d[straight[sh]] <= d[slanted[dh]]) ? straight[sh++] : slanted[dh++];
      done[c] = 1;
      const x = c % W, l = x > 0 && !block[c - 1], r = x < W - 1 && !block[c + 1], u = c >= W && !block[c - W], o = c < N - W && !block[c + W], n1 = d[c] + 1, n2 = d[c] + DIAG;
      if (l && n1 < d[c - 1]) { d[c - 1] = n1; straight[st++] = c - 1; }
      if (r && n1 < d[c + 1]) { d[c + 1] = n1; straight[st++] = c + 1; }
      if (u && n1 < d[c - W]) { d[c - W] = n1; straight[st++] = c - W; }
      if (o && n1 < d[c + W]) { d[c + W] = n1; straight[st++] = c + W; }
      // Schräg nur, wenn keine Ecke geschnitten wird
      if (l && u && !block[c - W - 1] && n2 < d[c - W - 1]) { d[c - W - 1] = n2; slanted[dt++] = c - W - 1; }
      if (r && u && !block[c - W + 1] && n2 < d[c - W + 1]) { d[c - W + 1] = n2; slanted[dt++] = c - W + 1; }
      if (l && o && !block[c + W - 1] && n2 < d[c + W - 1]) { d[c + W - 1] = n2; slanted[dt++] = c + W - 1; }
      if (r && o && !block[c + W + 1] && n2 < d[c + W + 1]) { d[c + W + 1] = n2; slanted[dt++] = c + W + 1; }
    }
    return d;
  }
  // Kleine Halde für Felder, geordnet nach Entfernung
  const heap = [], heapKey = [];
  function push(c, key) {
    let i = heap.length;
    while (i) { const p = (i - 1) >> 1; if (heapKey[p] <= key) break; heap[i] = heap[p]; heapKey[i] = heapKey[p]; i = p; }
    heap[i] = c; heapKey[i] = key;
  }
  function pop() {
    const top = heap[0], c = heap.pop(), key = heapKey.pop(), n = heap.length;
    if (n) { let i = 0; for (let k; (k = 2 * i + 1) < n; i = k) { if (k + 1 < n && heapKey[k + 1] < heapKey[k]) k++; if (heapKey[k] >= key) break; heap[i] = heap[k]; heapKey[i] = heapKey[k]; } heap[i] = c; heapKey[i] = key; }
    return top;
  }
  // Erlaubte Schritte von Feld i als Bits in der Reihenfolge von OFF: schräg nur, wenn keine Ecke geschnitten wird
  function steps(i) {
    const b = closed, x = i % W, l = x > 0 && !b[i - 1], r = x < W - 1 && !b[i + 1], u = i >= W && !b[i - W], o = i < N - W && !b[i + W];
    return (l ? 1 : 0) | (r ? 2 : 0) | (u ? 4 : 0) | (o ? 8 : 0) | (l && u && !b[i - W - 1] ? 16 : 0) | (r && u && !b[i - W + 1] ? 32 : 0) | (l && o && !b[i + W - 1] ? 64 : 0) | (r && o && !b[i + W + 1] ? 128 : 0);
  }
  // Entfernungen d, wenn Feld c zusätzlich belegt ist: rechnet nur Felder neu, deren kürzeste Wege alle über c liefen.
  // Ändert sich nichts, kommt d selbst zurück. from: Nur die Entfernung dieses Felds ist gefragt, dann reicht es, wenn sie gleich bleibt. Der Vergleich darf exakt sein, weil DIAG so gerundet ist, dass Summen keine Rundungsfehler haben.
  function without(d, c, from = -1) {
    if (d[c] === Infinity) return d;
    const list = [c], now = ++stamp, x = c % W; closed[c] = 1; lost[c] = now;
    for (let y = c - W; y <= c + W; y += W) for (let k = x > 0 ? -1 : 0; k <= (x < W - 1 ? 1 : 0); k++) { const i = y + k; if (i >= 0 && i < N && !closed[i] && d[i] < Infinity) push(i, d[i]); }
    while (heap.length) {                                // von nah nach fern: Hat das Feld noch einen gleich kurzen nächsten Schritt?
      const i = pop(), v = d[i]; if (lost[i] === now || v === 0) continue;
      if (from >= 0 && v > d[from] && lost[from] !== now) { heap.length = heapKey.length = 0; closed[c] = 0; return d; }
      const m = steps(i); let ok = false;
      for (let k = 0; k < 8 && !ok; k++) if (m >> k & 1) { const q = i + OFF[k]; ok = lost[q] !== now && d[q] + (k < 4 ? 1 : DIAG) === v; }
      if (ok) continue;
      lost[i] = now; list.push(i);
      for (let k = 0; k < 8; k++) if (m >> k & 1) { const q = i + OFF[k]; if (lost[q] !== now && d[q] > v) push(q, d[q]); }
    }
    let out = d;
    if (list.length > 1) {
      out = d.slice(); for (const i of list) out[i] = Infinity;
      for (const i of list) if (i !== c) {
        const m = steps(i); let v = Infinity;
        for (let k = 0; k < 8; k++) if (m >> k & 1) { const q = i + OFF[k]; if (lost[q] !== now) v = Math.min(v, d[q] + (k < 4 ? 1 : DIAG)); }
        if (v < Infinity) push(i, out[i] = v);
      }
      while (heap.length) {
        const v = heapKey[0], i = pop(); if (v > out[i]) continue;
        const m = steps(i); for (let k = 0; k < 8; k++) if (m >> k & 1) { const q = i + OFF[k], n = v + (k < 4 ? 1 : DIAG); if (lost[q] === now && n < out[q]) push(q, out[q] = n); }
      }
    }
    closed[c] = 0;
    return out;
  }
  // Kann ein Hindernis auf c irgendetwas abschneiden? Nicht, wenn die freien Nachbarn auch ohne c rundherum verbunden sind
  function harmless(c) {
    const x = c % W, y = (c / W) | 0; if (x < 1 || y < 1 || x > W - 2 || y > H - 2) return false;
    const ring = [c - W, c - W + 1, c + 1, c + W + 1, c + W, c + W - 1, c - 1, c - W - 1].map(i => !closed[i]);
    // Abschnitte freier Felder im Ring, die eine der vier Seiten berühren (gerade Nummern); Ecken allein führen nicht weiter
    let parts = 0; if (ring.every(Boolean)) return true;
    for (let i = 0; i < 8; i++) if (ring[i] && !ring[(i + 7) % 8]) { let side = false; for (let k = i; ring[k % 8]; k++) side = side || !(k % 2); if (side) parts++; }
    return parts <= 1;
  }
  // Hängen alle Portale, Runen, das Tor und die Bodengegner noch zusammen, wenn Feld c belegt ist? Schräge Schritte brauchen
  // beide geraden Nachbarn, für den Zusammenhang zählen also nur gerade
  function connected(c) {
    const now = ++stamp, todo = straight, [g] = points; let n = 0; closed[c] = 1; lost[g] = now; todo[n++] = g;
    while (n) {
      const i = todo[--n], x = i % W;
      if (x > 0 && !closed[i - 1] && lost[i - 1] !== now) { lost[i - 1] = now; todo[n++] = i - 1; }
      if (x < W - 1 && !closed[i + 1] && lost[i + 1] !== now) { lost[i + 1] = now; todo[n++] = i + 1; }
      if (i >= W && !closed[i - W] && lost[i - W] !== now) { lost[i - W] = now; todo[n++] = i - W; }
      if (i < N - W && !closed[i + W] && lost[i + W] !== now) { lost[i + W] = now; todo[n++] = i + W; }
    }
    closed[c] = 0;
    for (const p of points) if (lost[p] !== now) return false;
    return S.creeps.every(k => k.fly || k.dead || lost[id(k.nx, k.ny)] === now);
  }
  // Bahnen teilen sich Ziele: jedes Ziel nur einmal rechnen. extra: zusätzlich belegtes Feld, dann nur rechnen, was sich ändert.
  // Unveränderte Entfernungen werden nicht kopiert (teuer auf großen Karten): Dort steht auf dem Feld extra noch der alte Wert, bis repath() ihn sperrt
  function allFields(extra) {
    const done = new Map(), to = (p, k, i) => {
      const g = id(p[0], p[1]);
      if (!done.has(g)) { const f = extra >= 0 ? without(fields[k][i], extra) : distField(p); done.set(g, f); }
      return done.get(g);
    };
    const all = LANES.map((l, k) => l.points.slice(1).map((p, i) => to(p, k, i))); all.extra = extra;
    return all;
  }
  const lengths = f => f.map((legs, k) => legs.map((d, i) => d[id(...LANES[k].points[i])]));
  // Steht Feld c auf dem kürzesten Weg von Abschnitt i der Bahn k, oder schneidet es dort eine Schräge ab? Wenn nicht, bleibt dessen Länge gleich
  function crosses(k, i, c) {
    const d = fields[k][i], pts = LANES[k].points, m = onWay[k] || (onWay[k] = []);
    if (!m[i] || m[i].d !== d) {
      const cells = new Set(); let p = pts[i]; cells.add(id(...p));
      for (let g = 0; g < N && id(...p) !== id(...pts[i + 1]); g++) { const q = stepFrom(p[0], p[1], d, pts[i], pts[i + 1]); if (!q) break; cells.add(id(...q)); cells.add(id(p[0], q[1])); cells.add(id(q[0], p[1])); p = q; }
      m[i] = { d, cells };
    }
    return m[i].cells.has(c);
  }
  // Weglänge der Bahnen ks, wenn Feld c zusätzlich belegt wäre
  function lengthWithout(ks, c) {
    const known = new Map(); let sum = 0;                 // Bahnen eines Spielers teilen sich Abschnitte
    for (const k of ks) { let n = 0; LANES[k].points.slice(1).forEach((_, i) => {
      const d = fields[k][i], from = id(...LANES[k].points[i]), key = `${id(...LANES[k].points[i + 1])},${from}`;
      if (!known.has(key)) known.set(key, crosses(k, i, c) ? without(d, c, from)[from] : legLen[k][i]);
      n += known.get(key);
    }); sum += n; }
    return sum;
  }
  function repath(f = allFields(-1)) { if (f.extra >= 0) { for (const legs of f) for (const d of legs) d[f.extra] = Infinity; for (const m of onWay) if (m) m.forEach((w, i) => { if (w.cells.has(f.extra)) delete m[i]; }); } delete f.extra; fields = f; closed.set(solid); for (const t of S.towers) closed[t.y * W + t.x] = 1; legLen = lengths(fields); }

  // Nächster Schritt auf dem kürzesten Weg. Sind mehrere gleich lang, gewinnt der,
  // der am nächsten am gemalten Pfad (gerade Linie zwischen den Punkten) bleibt.
  function stepFrom(x, y, f, [ax, ay], [bx, by], extra = -1) {
    let best = null, bd = Infinity, bo = Infinity;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      if (id(nx, ny) === extra) continue;
      const v = f[id(nx, ny)] + (dx && dy ? DIAG : 1);
      const off = Math.abs((nx - ax) * (by - ay) - (ny - ay) * (bx - ax));   // ganzzahlig, also überall gleich
      if (!(v < bd - 1e-9 || (v < bd + 1e-9 && off < bo))) continue;
      if (dx && dy && (f[id(x + dx, y)] === Infinity || f[id(x, y + dy)] === Infinity || id(x + dx, y) === extra || id(x, y + dy) === extra)) continue;
      bd = v; bo = off; best = [nx, ny];
    }
    return best;
  }
  function route(fs, lane = 0) {
    const out = [], pts = LANES[lane].points;
    for (let i = 0; i < pts.length - 1; i++) {
      let p = pts[i]; out.push(p);
      for (let g = 0; g < N && id(...p) !== id(...pts[i + 1]); g++) { p = stepFrom(p[0], p[1], fs[lane][i], pts[i], pts[i + 1], fs.extra); if (!p) return []; out.push(p); }
    }
    return out;
  }

  /* ---- Sterne ---- */
  const breaks = ({ without, towers }) => without ? S.towers.some(t => t.type === without) : S.towers.filter(t => t.type !== "wall").length > towers;
  // Sind die Ziele für Stern 2 und 3 noch erreichbar? Nach dem Sieg: geschafft?
  const goals = () => [M.start.lives - S.lives <= M.stars.lost, !S.missed];

  /* ---- Bauen ---- */
  // err: null = erlaubt, sonst Grund. fields: die neuen Wege, falls sie sich ändern würden; erst beim Lesen berechnet.
  function checkBuild(p, type, x, y) {
    const t = TOWERS[type], me = S.players[p], no = err => ({ err, fields: null });
    if (x < 0 || y < 0 || x >= W || y >= H || isRim(x, y)) return no("Dort steht Wald.");
    if (M.towers && !M.towers.includes(type)) return no(`${t.name}: in diesem Level nicht verfügbar.`);
    if (isPoint(x, y)) return no("Runen, Portal und Tor müssen frei bleiben.");
    if (NO_BUILD[M.land[y][x]]) return no(NO_BUILD[M.land[y][x]]);
    const z = zoneOf(x, y);
    if (z >= 0 && z !== p && S.players[z] && !S.players[z].gone) return no("Hier baut ein Mitspieler. Dein Gebiet ist umrandet.");
    const old = S.grid[id(x, y)];
    if (old && !(old.type === "wall" && type !== "wall")) return no("Das Feld ist belegt.");
    if (old && !mayUse(p, old)) return no("Die Palisade gehört einem Mitspieler.");
    let f = null; const c = id(x, y), out = err => ({ err, get fields() { return old ? null : f || (f = allFields(c)); } });
    if (!old) {
      if (S.creeps.some(k => !k.fly && (id(k.cx, k.cy) === c || id(k.nx, k.ny) === c))) return no("Ein Gegner steht im Weg.");
      if (!harmless(c) && !connected(c)) return no("Der Weg darf nicht ganz blockiert werden.");
    }
    if (me.gold < t.gold) return out("Nicht genug Gold.");
    if (me.wood < (t.wood || 0)) return out("Nicht genug Holz. Bosse lassen welches fallen.");
    return out(null);
  }
  function drop(t) {
    S.grid[id(t.x, t.y)] = null; S.towers.splice(S.towers.indexOf(t), 1);
    // Verweise lösen: Beim Übertragen des Stands gingen sie verloren, und das Kopfgeld liefe auseinander
    for (const c of S.creeps) if (c.dotSrc === t) c.dotSrc = null;
    for (const s of S.shots) if (s.src === t) s.src = null;
  }
  function build(p, type, x, y) {
    // Im Koop erst die Kasse, dann die Wege: Aussichtslose Anfragen sollen den Server keine Rechenzeit kosten
    if (coop() && S.players[p].gold < TOWERS[type].gold) return "Nicht genug Gold.";
    if (coop() && S.players[p].wood < (TOWERS[type].wood || 0)) return "Nicht genug Holz. Bosse lassen welches fallen.";
    const check = checkBuild(p, type, x, y);
    if (check.err) return check.err;
    const next = check.fields;
    const t = TOWERS[type], old = S.grid[id(x, y)], me = S.players[p];
    if (old) { me.gold += TOWERS.wall.gold; drop(old); }
    me.gold -= t.gold; me.wood -= t.wood || 0;
    const tw = { id: S.nextId++, owner: p, type, x, y, lvl: 0, cd: 0, ang: -Math.PI / 2, kills: 0, spent: t.gold, aim: "first", kick: 0 };
    S.towers.push(tw); S.grid[id(x, y)] = tw; if (M.stars && breaks(M.stars.goal)) S.missed = true;
    if (next) repath(next); auras(); emit("built", tw); emit("save");
    return null;
  }
  function upgrade(p, t) {
    const c = upCost(t), me = S.players[p];
    if (!c) return "Diese Stufe ist die höchste.";
    if (me.gold < c.gold) return "Nicht genug Gold.";
    if (me.wood < c.wood) return "Nicht genug Holz. Bosse lassen welches fallen.";
    me.gold -= c.gold; me.wood -= c.wood; t.lvl++; t.spent += c.gold;
    auras(); emit("upgraded", t); emit("save");
    return null;
  }
  function specialize(p, t, k) {
    const c = specCost(t), me = S.players[p];
    if (!coop()) return "Spezialisierungen gibt es nur im Koop.";
    if (!c) return "Dafür muss der Turm die höchste Stufe haben.";
    if (me.gold < c.gold) return "Nicht genug Gold.";
    if (me.wood < c.wood) return "Nicht genug Holz. Bosse lassen welches fallen.";
    me.gold -= c.gold; me.wood -= c.wood; t.spec = k; t.spent += c.gold;
    auras(); emit("upgraded", t); emit("save");
    return null;
  }
  function sell(p, t) {
    S.players[p].gold += sellValue(t); drop(t);
    repath(); auras(); emit("sold", t); emit("save");
    return null;
  }
  function auras() {
    for (const t of S.towers) t.haste = 0;
    for (const d of S.towers) if (d.type === "trommel") for (const t of S.towers)
      if (TOWERS[t.type].dmg && dist(t.x - d.x, t.y - d.y) <= formOf(d).range) t.haste = Math.max(t.haste, formOf(d).aura[d.lvl]);
  }

  /* ---- Aktionen: der einzige Weg, auf dem Spieler den Stand ändern ----
     p = Spielernummer, -1 = Server. Liefert null oder den Ablehnungsgrund. */
  function apply(p, cmd) {
    if (p === -1) {
      const q = S.players[cmd.p];
      if (cmd.c === "here") { q.here = cmd.v; if (!cmd.v) q.ready = false; }
      if (cmd.c === "gone") leave(cmd.p);
      checkReady();
      return null;
    }
    const me = S.players[p];
    if (!me || me.gone) return "Du bist nicht mehr in dieser Partie.";
    if (cmd.c === "endless") {
      if (!S.over || !S.won) return "Das geht nur nach einem Sieg.";
      if (M.waves) return "Im Level ist nach der letzten Welle Schluss.";
      S.over = false; S.endless = true; S.timer = BUILD_TIME; emit("resumed"); emit("save");
      return null;
    }
    if (S.over) return "Die Partie ist vorbei.";
    if (cmd.c === "build") return build(p, cmd.t, cmd.x, cmd.y);
    if (cmd.c === "ready") {
      if (cmd.v && (S.spawn || (S.wave >= lastWave() && !S.endless))) return "Gerade lässt sich keine Welle rufen.";
      me.ready = cmd.v; checkReady();
      return null;
    }
    if (cmd.c === "send") return give(p, cmd.to, cmd.gold, cmd.wood);
    if (cmd.c === "cast") return castSpell(p, cmd.x, cmd.y);
    if (cmd.c === "vote") {                    // 0: keine Prüfung, 1 und 2: die angebotenen
      if (!S.vote) return "Gerade wird nicht abgestimmt.";
      me.vote = cmd.k; return null;
    }
    const t = S.towers.find(o => o.id === cmd.id);
    if (!t) return "Der Turm steht nicht mehr.";
    if (!mayUse(p, t)) return "Der Turm gehört einem Mitspieler.";
    if (cmd.c === "up") return upgrade(p, t);
    if (cmd.c === "spec") return specialize(p, t, cmd.k);
    if (cmd.c === "sell") return sell(p, t);
    if (cmd.c === "aim") { t.aim = cmd.aim; emit("save"); return null; }
    return "Unbekannte Aktion.";
  }
  function give(p, to, gold, wood) {
    const me = S.players[p], q = S.players[to];
    if (!q || to === p || q.gone) return "Dieser Mitspieler ist nicht mehr dabei.";
    if (!(gold >= 0 && wood >= 0 && gold + wood > 0)) return "Wähle aus, was du schicken willst.";
    if (me.gold < gold) return "Nicht genug Gold.";
    if (me.wood < wood) return "Nicht genug Holz.";
    me.gold -= gold; me.wood -= wood; q.gold += gold; q.wood += wood; emit("sent", p, to, gold, wood);
    return null;
  }
  function castSpell(p, x, y) {
    const me = S.players[p], z = SPELLS[me.spell];
    if (!z) return "Zauber gibt es nur im Koop.";
    if (S.wave < 1) return "Zaubern geht ab der ersten Welle.";
    if (me.cool > 0) return `${z.name} ist erst in ${Math.ceil(me.cool)} s wieder bereit.`;
    if (z.aim ? !(x >= 0 && y >= 0 && x < W && y < H) : x !== undefined || y !== undefined) return "Dieses Ziel ist ungültig.";
    me.cool = SPELL_CD;
    const near = o => dist(o.x - x, o.y - y) <= z.r, gold = rainGold(S.wave, S.players.length);
    emit("cast", p, me.spell, x, y, gold);
    if (me.spell === "frost") { for (const c of S.creeps) if (!c.dead && near(c)) c.iceT = z.time; }
    else if (me.spell === "meteor") { const dmg = meteorDmg(S.wave); for (const c of [...S.creeps]) if (near(c)) hurt(c, dmg, "chaos", null); }     // ohne Schützen geht das Kopfgeld an den, dessen Welle es ist
    else if (me.spell === "rausch") { for (const t of S.towers) if (near(t)) t.rageT = z.time; }
    else earn(gold);
    return null;
  }
  function checkReady() {
    const on = S.players.filter(q => q.here && !q.gone);
    if (on.filter(q => q.ready).length >= quorum(on.length)) callWave();
  }
  // Endgültig weg: Kasse an die übrigen verteilen, Türme gehören allen
  function leave(p) {
    const q = S.players[p];
    if (q.gone) return;
    q.gone = true; q.here = q.ready = false;
    pay(-1, q.gold, q.wood);
    q.gold = q.wood = 0;
    for (const t of S.towers) if (t.owner === p) t.owner = -1;
  }
  // An einen Spieler, bei -1 möglichst gleich verteilt an alle übrigen
  function pay(p, gold, wood) {
    if (p >= 0) { S.players[p].gold += gold; S.players[p].wood += wood; return; }
    const rest = S.players.filter(q => !q.gone), part = (v, i) => Math.floor(v / rest.length) + (i < v % rest.length ? 1 : 0);
    rest.forEach((q, i) => { q.gold += part(gold, i); q.wood += part(wood, i); });
  }
  const earn = (gold, wood = 0) => { for (const q of S.players) if (!q.gone) { q.gold += gold; q.wood += wood; } };

  /* ---- Prüfungen ---- */
  // Stimmen für „keine“ und die beiden angebotenen; Getrennte und Ausgeschiedene zählen nicht
  const votes = () => { const n = [0, 0, 0]; for (const q of S.players) if (q.here && !q.gone && q.vote >= 0) n[q.vote]++; return n; };
  // Ergebnis nach jetzigem Stand: die meisten Stimmen, bei Gleichstand keine Prüfung
  function leading() { const n = votes(), top = Math.max(...n), i = n.indexOf(top); return i > 0 && n.lastIndexOf(top) === i ? S.vote.offer[i - 1] : null; }
  // Prüfung der n-ten Welle; solange abgestimmt wird, die gerade führende
  function trialAt(n) {
    const t = S.trials.find(o => n >= o.from && n <= o.to); if (t) return t.k;
    return S.vote && n > S.vote.wave && n <= S.vote.wave + TRIAL_WAVES ? leading() : null;
  }
  function openVote() {
    S.seed = (Math.imul(S.seed, 1664525) + 1013904223) >>> 0;
    const all = Object.keys(TRIALS), out = Math.floor(S.seed / 4294967296 * all.length);      // eine bleibt draußen
    S.vote = { wave: S.wave, offer: all.filter((_, i) => i !== out) }; for (const q of S.players) q.vote = -1;
    emit("voteOpen", S.vote);
  }
  function closeVote() {
    const k = leading(), from = S.vote.wave + 1, to = S.vote.wave + TRIAL_WAVES;
    if (k) S.trials.push({ k, from, to });
    S.vote = null; emit("voteDone", k, from, to);
  }
  // Wie viele Wellen der Prüfung sind noch nicht überstanden? Wellen können sich überlappen, deshalb zählt nicht S.wave
  const trialLeft = t => { let n = 0; for (let i = t.from; i <= t.to; i++) if (i > S.wave || S.alive[i]) n++; return n; };
  function payTrials() {
    for (const t of S.trials.filter(o => !trialLeft(o))) {
      const wood = TRIALS[t.k].wood || 0; earn(0, wood); S.trials.splice(S.trials.indexOf(t), 1); emit("trialDone", t.k, wood);
    }
  }

  /* ---- Wellen ---- */
  // Haupt- und Begleitwelle n mit Schwierigkeit, Spielerzahl und Prüfung. many: Faktor für die Anzahl
  function wavesAt(n) {
    const trial = trialAt(n), f = TRIALS[trial] || {};
    const tough = w => ({ ...w, hp: Math.round(w.hp * DIFFS[S.diff].hp * S.hpMul * (f.hp || 1)), gold: Math.max(1, Math.round(w.gold * M.gold * (f.gold || 1))), speed: w.speed * (f.speed || 1), many: f.count || 1 });
    return { w: tough(waveOf(n)), escort: coop() ? tough(escortInfo(n)) : null, trial };
  }
  function callWave() {
    if (S.over || S.spawn) return;
    if (S.wave >= lastWave() && !S.endless) return;
    const early = S.timer !== null && S.wave > 0 ? Math.floor(S.timer / 2) : 0;
    if (early > 0) earn(early);
    for (const q of S.players) q.ready = false;
    if (S.vote) closeVote();
    S.wave++; S.timer = null;
    const { w, escort } = wavesAt(S.wave);
    // Jede Bahn bekommt ihre eigene Welle, bei ausgeschiedenen Spielern halb so groß
    S.spawn = LANES.map((l, lane) => {
      const part = l.share * (S.players[l.owner].gone ? 0.5 : 1), v = { ...(l.side ? escort : w) };
      if (v.boss) { v.hp = Math.round(v.hp * part); v.gold = Math.round(v.gold * part); } else v.count = Math.max(1, Math.round(v.count * part * v.many));
      return { lane, w: v, left: v.count, t: 0, gap: v.boss ? 1 : Math.min(0.9, 14 / v.count) / (v.speed / 1.5) };
    });
    S.alive[S.wave] = S.spawn.reduce((n, j) => n + j.left, 0);
    emit("waveCalled", w, early, escort);
    if (coop() && w.boss && !S.endless && S.wave < lastWave()) openVote();
  }
  function spawnCreep(w, lane) {
    const [x, y] = LANES[lane].points[0], n = S.nextId++;
    const c = { id: n, lane, w: w.n, name: w.name, look: w.look, color: w.color, armor: w.armor, boss: w.boss, fly: w.fly, immune: w.immune, regen: w.regen,
      hp: w.hp, max: w.hp, speed: w.speed, gold: w.gold, x, y, cx: x, cy: y, nx: x, ny: y, leg: 0, slow: 0, slowT: 0, iceT: 0, dots: 0, dotT: 0, dotSrc: null, dir: 1, ph: n * 2.39 % 6, hit: 0, born: S.time };
    S.creeps.push(c); emit("spawned", c);
  }
  function remaining(c) {
    const pts = LANES[c.lane].points;
    let r;
    if (c.fly) {
      r = dist(pts[c.leg + 1][0] - c.x, pts[c.leg + 1][1] - c.y);
      for (let i = c.leg + 1; i < pts.length - 1; i++) r += dist(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    } else {
      r = dist(c.nx - c.x, c.ny - c.y) + fields[c.lane][c.leg][id(c.nx, c.ny)];
      for (let i = c.leg + 1; i < pts.length - 1; i++) r += legLen[c.lane][i];
    }
    return r;
  }
  function moveCreep(c, dt) {
    const pts = LANES[c.lane].points;
    // iceT: Frostschlag, zählt getrennt von den Frosttürmen, sonst würden sie seine Wirkung verkürzen oder endlos verlängern
    const slow = Math.max(c.slowT > 0 ? c.slow : 0, c.iceT > 0 ? SPELLS.frost.slow * (c.boss ? 0.5 : 1) : 0);
    let left = c.speed * (1 - slow) * dt;
    for (let guard = 0; left > 0 && guard < 8; guard++) {
      const [tx, ty] = c.fly ? pts[c.leg + 1] : [c.nx, c.ny];
      const dx = tx - c.x, dy = ty - c.y, d = dist(dx, dy);
      if (Math.abs(dx) > 0.05) c.dir = Math.sign(dx);
      if (d > left) { c.x += dx / d * left; c.y += dy / d * left; return; }
      c.x = tx; c.y = ty; left -= d; c.cx = tx; c.cy = ty;
      const g = pts[c.leg + 1];
      if (tx === g[0] && ty === g[1]) { c.leg++; if (c.leg === pts.length - 1) return leak(c); }
      if (!c.fly) { const n = stepFrom(tx, ty, fields[c.lane][c.leg], pts[c.leg], pts[c.leg + 1]); if (!n) return; c.nx = n[0]; c.ny = n[1]; }
    }
  }
  function leak(c) {
    c.dead = true;
    const cost = c.boss ? 5 : 1;
    S.lives = Math.max(0, S.lives - cost);
    emit("leaked", c, cost);
    gone(c);
    if (S.lives <= 0 && !S.over) finish(false);
  }
  function gone(c) {
    if (--S.alive[c.w] > 0) return;
    delete S.alive[c.w];
    if (S.over || S.lives <= 0) return;
    const bonus = 10 + c.w * 2, interest = S.players.map(q => q.gone ? 0 : Math.min(60, Math.floor(q.gold * 0.05)));
    earn(bonus); S.players.forEach((q, i) => { q.gold += interest[i]; });
    emit("waveDone", c.w, bonus, interest); payTrials();
  }
  function finish(won) { S.over = true; S.won = won; emit("finish", won); }
  function hurt(c, amount, atk, src, vsBoss = 1) {
    if (c.dead) return;
    if (c.boss) amount *= vsBoss;
    const m = c.immune && atk === "magie" ? 0 : VERSUS[atk][c.armor];
    c.hp -= amount * m; if (c.hit < -0.35) c.hit = 0.07;
    if (c.hp > 0) return;
    c.dead = true; S.kills++; if (src) src.kills++;
    // Kopfgeld bekommt, wessen Turm trifft; das Holz eines Bosses der Spieler, dessen Welle es ist
    const here = p => p >= 0 && !S.players[p].gone, home = here(LANES[c.lane].owner) ? LANES[c.lane].owner : -1, who = src && here(src.owner) ? src.owner : home;
    pay(who, c.gold, 0); if (c.boss) pay(home, 0, M.wood);
    emit("killed", c, who);
    gone(c);
  }
  // Gegner nach Kacheln von 4 × 4 Feldern sortiert, einmal je Takt: Türme müssen dann nicht alle Gegner der Karte prüfen
  const TILE = 4; let tiles = [], tw = 0, th = 0;
  let minX = 0, maxX = 0, minY = 0, maxY = 0;    // Rechteck um alle lebenden Gegner: Türme abseits davon suchen gar nicht erst
  function sortCreeps() {
    tw = Math.ceil((W + 1) / TILE); th = Math.ceil((H + 1) / TILE); tiles = new Array(tw * th); minX = minY = Infinity; maxX = maxY = -Infinity;
    S.creeps.forEach((c, i) => {
      if (c.dead) return;
      c.no = i; minX = Math.min(minX, c.x); maxX = Math.max(maxX, c.x); minY = Math.min(minY, c.y); maxY = Math.max(maxY, c.y);
      const k = Math.floor((c.y + 0.5) / TILE) * tw + Math.floor((c.x + 0.5) / TILE); (tiles[k] || (tiles[k] = [])).push(c);
    });
  }
  function pickTarget(t, d, r, not = null) {
    if (t.x - r > maxX + 1 || t.x + r < minX - 1 || t.y - r > maxY + 1 || t.y + r < minY - 1) return null;   // 1 Feld Spielraum gegen Rundungsfehler
    let best = null, bs = -Infinity;
    const at = (v, n) => Math.max(0, Math.min(n - 1, Math.floor((v + 0.5) / TILE))), x0 = at(t.x - r, tw), x1 = at(t.x + r, tw), y1 = at(t.y + r, th);
    for (let ty = at(t.y - r, th); ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
      const list = tiles[ty * tw + tx]; if (!list) continue;
      for (const c of list) {
        if (c.dead || (c.fly ? !d.air : !d.ground) || (not && not.includes(c))) continue;
        const far = dist(c.x - t.x, c.y - t.y);
        if (far > r) continue;
        let s = t.aim === "strong" ? c.hp : t.aim === "near" ? -far : -remaining(c);
        if (c.immune && d.atk === "magie") s -= 1e8;
        if (d.dot && c.dotT > 0.5) s -= 1e7;
        if (s > bs || (s === bs && c.no < best.no)) { bs = s; best = c; }     // bei Gleichstand der ältere, wie ohne Kacheln
      }
    }
    return best;
  }
  function fire(t, dt) {
    const d = formOf(t);
    t.kick = Math.max(0, t.kick - dt * 6);
    if (t.rageT > 0) t.rageT -= dt;
    if (!d.dmg) return;
    t.cd -= dt;
    if (t.cd > 0) return;
    const r = rangeOf(t), c = pickTarget(t, d, r);
    if (!c) { t.cd = 0; return; }
    t.cd += cdOf(t); t.kick = 1; t.ang = Math.atan2(c.y - t.y, c.x - t.x);
    const dmg = dmgOf(t);
    if (t.type === "klinge") {
      for (const k of [...S.creeps]) if (!k.fly && dist(k.x - t.x, k.y - t.y) <= r) hurt(k, dmg, d.atk, t);
      emit("fired", t, "ring", r);
    } else if (d.chain) {
      const hit = [c], pts = [[t.x, t.y - 0.75], [c.x, c.y]];
      let cur = c, power = dmg; hurt(c, power, d.atk, t);
      while (hit.length < d.chain) {
        let nb = null, nd = 2.2;
        for (const k of S.creeps) { const q = dist(k.x - cur.x, k.y - cur.y); if (!k.dead && !hit.includes(k) && q < nd) { nd = q; nb = k; } }
        if (!nb) break;
        power *= 0.75; hit.push(nb); pts.push([nb.x, nb.y]); hurt(nb, power, d.atk, t); cur = nb;
      }
      emit("fired", t, "bolt", pts);
    } else {
      const hit = [c];
      while (d.multi && hit.length < d.multi) { const o = pickTarget(t, d, r, hit); if (!o) break; hit.push(o); }
      for (const o of hit) S.shots.push({ x: t.x, y: t.y - 0.5, c: o, tx: o.x, ty: o.y, src: t, d, type: t.type, spec: t.spec, dmg, lvl: t.lvl });
      emit("fired", t, "shot");
    }
  }
  function moveShot(s, dt) {
    if (!s.c.dead) { s.tx = s.c.x; s.ty = s.c.y; }
    const dx = s.tx - s.x, dy = s.ty - s.y, d = dist(dx, dy), v = s.d.proj * dt;
    s.ang = Math.atan2(dy, dx);
    if (d > v) { s.x += dx / d * v; s.y += dy / d * v; return; }
    s.done = true;
    const hits = s.d.splash ? S.creeps.filter(c => !c.dead && (c.fly ? s.d.air : s.d.ground) && dist(c.x - s.tx, c.y - s.ty) <= s.d.splash) : s.c.dead ? [] : [s.c];
    for (const c of hits) {
      if (s.d.slow && !c.immune) { c.slow = Math.max(c.slowT > 0 ? c.slow : 0, s.d.slow[s.lvl] * (c.boss ? 0.5 : 1)); c.slowT = 2; }
      if (s.d.dot) { c.dots = Math.max(c.dotT > 0 ? c.dots : 0, s.d.dot * LEVEL_DMG[s.lvl]); c.dotT = 4; c.dotSrc = s.src; }
      hurt(c, s.dmg, s.d.atk, s.src, s.d.boss);
    }
    emit("hit", s);
  }
  function step(dt = TICK) {
    if (S.over) return;
    S.tick++; S.time += dt;
    for (const q of S.players) if (q.cool > 0) q.cool = Math.max(0, q.cool - dt);
    if (S.spawn) {
      for (const j of S.spawn) { j.t -= dt; if (j.t <= 0) { j.t += j.gap; spawnCreep(j.w, j.lane); j.left--; } }
      S.spawn = S.spawn.filter(j => j.left); if (!S.spawn.length) S.spawn = null;
    }
    for (const c of [...S.creeps]) {
      if (c.dead) continue;
      if (c.regen) c.hp = Math.min(c.max, c.hp + c.max * c.regen * dt);
      if (c.slowT > 0) c.slowT -= dt;
      if (c.iceT > 0) c.iceT -= dt;
      c.hit -= dt;
      if (c.dotT > 0) { c.dotT -= dt; hurt(c, c.dots * dt, "normal", c.dotSrc); if (c.dead) continue; }
      moveCreep(c, dt);
      if (S.over) return;
    }
    sortCreeps(); for (const t of S.towers) fire(t, dt);
    for (const s of S.shots) moveShot(s, dt);
    emit("step", dt);
    S.shots = S.shots.filter(s => !s.done);
    S.creeps = S.creeps.filter(c => !c.dead);
    if (S.timer !== null) { S.timer -= dt; if (S.timer <= 0) { S.timer = 0; callWave(); } }
    else if (!S.spawn && !S.creeps.length) {
      if (S.wave >= lastWave() && !S.endless) return finish(true);
      S.timer = BUILD_TIME; emit("save");
    }
  }

  /* ---- Übertragen und Vergleichen ---- */
  // Reine Daten; Verweise auf Türme und Gegner werden zu Nummern
  function snapshot() {
    const { grid, towers, creeps, shots, ...rest } = S;
    return { ...rest,
      towers: towers.map(({ born, ...t }) => t),
      creeps: creeps.map(({ face, no, dotSrc, ...c }) => ({ ...c, dotSrc: dotSrc ? dotSrc.id : 0 })),
      shots: shots.map(({ c, src, d, ang, ...s }) => ({ ...s, c: c.dead ? 0 : c.id, src: src ? src.id : 0 })) };
  }
  function restore(data) {
    const d = JSON.parse(JSON.stringify(data)), tw = new Map(d.towers.map(t => [t.id, t])), cr = new Map(d.creeps.map(c => [c.id, c]));
    setMap(d.map, d.players.length); S = { ...d, grid: new Array(N).fill(null) };
    for (const t of S.towers) S.grid[id(t.x, t.y)] = t;
    for (const c of S.creeps) c.dotSrc = tw.get(c.dotSrc) || null;
    for (const s of S.shots) { s.c = cr.get(s.c) || { dead: true }; s.src = tw.get(s.src) || null; s.d = formOf(s); }
    repath(); auras();
    return S;
  }
  const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
  function hash() {
    let h = 0x811c9dc5;
    const add = v => { f64[0] = v + 0; h = Math.imul(h ^ u32[0], 16777619); h = Math.imul(h ^ u32[1], 16777619); h ^= h >>> 15; };
    for (const v of [S.tick, S.nextId, S.lives, S.wave, S.timer ?? -1, S.kills, +S.over, +S.endless, S.seed, S.vote ? S.vote.wave : -1, +!!S.missed]) add(v);
    const trialNo = k => Object.keys(TRIALS).indexOf(k); for (const k of S.vote ? S.vote.offer : []) add(trialNo(k)); for (const t of S.trials) { add(trialNo(t.k)); add(t.from); }
    for (const j of S.spawn || []) { add(j.lane); add(j.left); add(j.t); }
    for (const q of S.players) { add(q.gold); add(q.wood); add(q.ready + q.here * 2 + q.gone * 4); add(Object.keys(SPELLS).indexOf(q.spell)); add(q.cool); add(q.vote); }
    for (const t of S.towers) { add(t.id); add(t.owner); add(t.lvl); add(t.cd); add(id(t.x, t.y)); add(TYPES.indexOf(t.type)); add(t.spec ?? -1); add(t.rageT || 0); add(Object.keys(AIMS).indexOf(t.aim)); }
    for (const c of S.creeps) for (const v of [c.id, c.lane, c.hp, c.x, c.y, c.leg, c.slow, c.slowT, c.iceT, c.dots, c.dotT]) add(v);
    for (const s of S.shots) { add(s.x); add(s.y); add(s.dmg); }
    return h >>> 0;
  }
  // Spielstand des Einzelspielers (Format wie in der ersten Fassung). level steht nur in Spielständen aus Leveln, map ist die Version der Karte
  function saveData() {
    const q = S.players[0], level = M.waves ? S.map : undefined;
    return { ...(level !== undefined && { level, missed: S.missed }), map: mapVersion(level), diff: S.diff, gold: q.gold, wood: q.wood, lives: S.lives, wave: S.wave, endless: S.endless, kills: S.kills,
      towers: S.towers.map(t => [t.type, t.x, t.y, t.lvl, t.kills, t.spent, t.aim]) };
  }
  function loadData(d) {
    reset(d.diff, 1, { level: d.level });
    Object.assign(S, { lives: d.lives, wave: d.wave, endless: d.endless, kills: d.kills, timer: d.wave ? BUILD_TIME : 45 }); if (M.stars) S.missed = !!d.missed;
    Object.assign(S.players[0], { gold: d.gold, wood: d.wood });
    if (d.map !== mapVersion(d.level)) {   // Stand von einer älteren Karte: Türme voll erstatten, Zeit zum Neubau geben
      for (const [, , , lvl, , spent] of d.towers) { S.players[0].gold += spent; if (lvl >= 3) S.players[0].wood++; }
      S.timer = 45; return S;
    }
    for (const [type, x, y, lvl, kills, spent, aim] of d.towers) {
      const t = { id: S.nextId++, owner: 0, type, x, y, lvl, kills, spent, aim, cd: 0, ang: -Math.PI / 2, kick: 0 };
      S.towers.push(t); S.grid[id(x, y)] = t;
    }
    if (M.stars && breaks(M.stars.goal)) S.missed = true;
    repath(); auras();
    return S;
  }

  return { get S() { return S; }, get map() { return M; }, get lanes() { return LANES; }, get fields() { return fields; }, get lastWave() { return lastWave(); }, waveOf, goals, reset, step, apply, checkBuild, route, routes: f => LANES.map((_, k) => route(f, k)), zoneOf, wavesAt, trialAt, trialLeft, votes, lengthWithout, isSolid, snapshot, restore, hash, saveData, loadData };
}

if (typeof module !== "undefined") module.exports = { SIM_VERSION, MAPS, LEVELS, MAP_VERSION, mapVersion, LAST_WAVE, BUILD_TIME, VERSUS, LEVEL_DMG, TOWERS, TYPES, DIFFS, AIMS, MAX_PLAYERS, MAX_XY, mapFor, livesFor, quorum, waveInfo, escortInfo, upCost, specCost, SPECS, FORMS, SPELLS, SPELL_CD, FIRST_SPELL, TRIALS, TRIAL_WAVES, meteorDmg, rainGold, sellValue, validSave, createSim };
