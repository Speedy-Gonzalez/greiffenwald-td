# Greiffenwald-TD

Tower Defense für einen Spieler oder im Koop für 2 bis 12 Spieler.

## Allein spielen
`index.html` im Browser öffnen. `sim.js`, `net.js`, `sound.js` und `fonts/` müssen daneben liegen.

Im Menü gibt es zwei Spielarten:

- **Schnelles Spiel:** eine Karte mit 30 Wellen in drei Schwierigkeiten, alle Türme von Anfang an, nach dem Sieg endlos weiter.
- **Kampagne:** kurze Level mit eigener Karte, ausgewählt auf einer Levelkarte (Maus oder Pfeiltasten und Eingabe). Ein Sieg öffnet das nächste Level und damit oft einen neuen Turm. Gesperrte Türme zeigt das Baumenü mit einem Schloss. Gewonnene Level lassen sich wiederholen, mit den Türmen dieses Levels.
  Je Level gibt es bis zu drei **Sterne**: für den Sieg, für wenige verlorene Leben und für ein besonderes Ziel, etwa „ohne Klingenturm“ oder „höchstens 6 Türme zugleich“. Stern 2 und 3 lassen sich in verschiedenen Versuchen holen, brauchen aber jeweils einen Sieg. Ein verfehltes Ziel bleibt für den Versuch verfehlt, auch wenn man den Turm wieder verkauft. Sterne gehen nie verloren und machen nicht stärker. Es gibt zwei Kapitel mit je drei Leveln. Das erste Level zeigt beim ersten Mal Hinweise zu Bauen, Labyrinth und Aufwerten.

Beide haben einen eigenen Spielstand. Gespeichert wird im Browser, in der Kampagne ein angefangenes Level, die gewonnenen Level und die Sterne. Wer die Browserdaten löscht, fängt von vorn an.

Escape bricht Bauen, Zielwahl oder Auswahl ab. Ist nichts davon aktiv, öffnet es das Menü, noch einmal Escape setzt das Spiel fort. Das gilt auch im Koop, dort läuft die Partie währenddessen weiter.

## Koop-Server starten
Node.js 20 oder neuer:

    npm ci
    npm start            # http://localhost:8080, anderer Port: PORT=9000 npm start

Der Server zeigt beim Start auch die Adressen, unter denen ihn andere Rechner im selben Netz erreichen.

Oder mit Docker:

    docker build -t greiffenwald-td .
    docker run -d --restart unless-stopped -p 127.0.0.1:8080:8080 greiffenwald-td

Im Spiel „Gemeinsam spielen“ wählen, Raum öffnen und den Einladungslink verschicken. Wer das Spiel über `localhost` oder `127.0.0.1` geöffnet hat, bekommt in der Lobby einen Hinweis: Der Link funktioniert dann nur auf diesem Computer. Der Docker-Befehl oben gibt den Port nur für diesen Computer frei, fürs lokale Netz siehe den nächsten Abschnitt.

## Auf der LAN-Party
Ein Rechner ist der Server, alle anderen brauchen nur einen Browser. Der Server-Rechner kann selbst mitspielen.

**Vorher, solange es Internet gibt:** Node.js 20 oder neuer installieren und im Projektordner `npm ci` ausführen (oder das Docker-Image bauen). Danach läuft alles ohne Internet.

**Vor Ort:**
1. Alle Rechner ins selbe Netz bringen. Gast-WLANs trennen die Geräte oft voneinander, dann klappt die Verbindung nicht.
2. Server starten:

       npm start

   Oder mit Docker, hier ohne `127.0.0.1`, damit der Port im Netz erreichbar ist:

       docker run -d --restart unless-stopped -p 8080:8080 greiffenwald-td

3. Adresse des Server-Rechners ablesen: `npm start` zeigt sie als „Im Netzwerk: http://192.168.1.20:8080“. Stehen dort mehrere, gehören manche oft zu VPN, Docker oder virtuellen Maschinen; richtig ist die aus dem gemeinsamen Netz.

   Mit Docker kennt der Server nur die Adresse des Containers, die im Netz nicht weiterhilft. Dann selbst nachsehen: `ip -4 addr` (Linux), `ipconfig` (Windows), `ipconfig getifaddr en0` (macOS, WLAN meist `en0`). Sie sieht etwa so aus: `192.168.1.20`.
4. Alle öffnen `http://192.168.1.20:8080` mit der eigenen Adresse statt der im Beispiel. **Auch der Gastgeber am Server-Rechner**, nicht `localhost`: Der Einladungslink übernimmt die Adresse aus der Adresszeile. Steht dort `localhost` oder `127.0.0.1`, warnt die Lobby.
5. Einer wählt „Gemeinsam spielen“ und öffnet einen Raum. Die anderen kommen über den Link oder den Raumcode dazu.

Ein Raum fasst 12 Spieler. Sind es mehr, oder wollt ihr in kleineren Gruppen spielen, einfach mehrere Räume öffnen, sie laufen gleichzeitig auf demselben Server.

Für große Runden ein paar Tipps: Der Gastgeber sollte jemand sein, der bis zum Schluss bleibt, denn nur er kann pausieren. Schwächere Mitspieler setzt er in der Lobby am besten neben erfahrene. Ruckelt es auf einem älteren Laptop, senkt das Spiel von selbst die Auflösung und schaltet dann auf einfache Grafik um. Läuft es einige Sekunden lang wieder flüssig, kehrt es Stufe für Stufe zurück. Musste es schon etwa fünfmal herunterschalten, wartet es damit mehrere Minuten, damit die Grafik nicht ständig wechselt. Mit dem Knopf „Grafik“ oben lässt sie sich auch fest ein- oder ausschalten, das gilt nur für den eigenen Bildschirm. Zusätzlich hilft es, näher heranzuzoomen und das Browserfenster zu verkleinern.

**Wenn die Gäste nicht auf die Seite kommen:**
- `http://` mit eintippen, manche Browser versuchen sonst `https://`.
- Firewall auf dem Server-Rechner: unter Windows die Nachfrage für Node.js in privaten Netzwerken erlauben, unter Fedora `sudo firewall-cmd --add-port=8080/tcp` (gilt bis zum Neustart), unter Ubuntu mit aktiver ufw `sudo ufw allow 8080/tcp`.
- Zum Eingrenzen `http://192.168.1.20:8080/health` öffnen: Kommt `ok`, ist der Server erreichbar.

Den Server-Rechner nicht in den Ruhezustand gehen lassen. Wer die Verbindung verliert, kann 2 Minuten lang zurückkehren. Ein Neustart des Servers beendet laufende Partien.

## Ins Internet stellen
Einen Reverse Proxy mit TLS davorsetzen. WebSockets laufen über den Pfad `/ws`.

Caddy (holt das Zertifikat selbst):

    spiel.example.org {
        reverse_proxy 127.0.0.1:8080
    }

nginx:

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 60s;
    }

Ohne Docker mit `HOST=127.0.0.1` starten, damit der Port nur für den Proxy erreichbar ist.
`/health` antwortet mit `ok`. Räume liegen nur im Arbeitsspeicher: Ein Neustart beendet laufende Partien.
Nach Änderungen an Spieldateien den Server neu starten.

## Regeln im Koop
- Die Spielerzahl bestimmt die Karte. Jeder hat ein eigenes Baugebiet mit zwei Portalen. Alle Wege enden am Tor in der Mitte, rund ums Tor dürfen alle bauen.

| Spieler | Karte | Felder | Gebiete |
|---|---|---|---|
| 2 | Herbstfurt | 61 × 33 | links, rechts |
| 3 | Nebelmoor | 71 × 45 | oben links, oben rechts, unten |
| 4 | Frostfeste | 81 × 51 | die vier Ecken |
| 5 bis 8 | Moosgrund | 97 × 77 | oben und unten je vier |
| 9 bis 12 | Dämmerheide | 145 × 77 | oben und unten je sechs |

- Bleiben auf den beiden großen Karten Plätze leer, kommen dort keine Gegner, und alle dürfen dort bauen. Weil die Hilfe der Nachbarn fehlt, haben die Gegner dann etwas weniger Lebenspunkte.
- Die Leben sind gemeinsam. Je Mitspieler kommt die Hälfte der Grundzahl dazu: auf Normal 30 Leben zu zweit, 50 zu viert, 130 zu zwölft.

- Aus dem ersten Portal kommt die angekündigte Welle, aus dem zweiten eine kleinere Begleitwelle mit einer anderen Gegnerart.
- Jeder hat eine Farbe und eine Nummer. Den Platz auf der Karte wählt der Gastgeber in der Lobby in der Liste hinter dem Namen, dabei tauschen zwei Spieler.
- Kopfgeld bekommt, wessen Turm den Gegner erledigt. Das Holz eines Bosses (3 statt 2) bekommt der Spieler, dessen Welle es ist. Wellenbonus und Zinsen bekommt jeder. Startgold und Kopfgeld sind um die Hälfte höher als allein.
- **Spezialisierung:** Ein Turm der höchsten Stufe bekommt für Gold und 1 Holz eine von zwei Spezialisierungen (Tasten 1 und 2), endgültig. Das gibt es nur im Koop.
- **Zauber:** Jeder wählt in der Lobby einen Zauber und wirkt ihn mit C überall auf der Karte, auch in fremden Gebieten (Escape bricht die Zielwahl ab). Er kostet nichts, geht ab der ersten Welle und ist nach 90 Sekunden Spielzeit wieder bereit. Mehrere dürfen denselben nehmen.

| Zauber | Wirkung |
|---|---|
| Frostschlag | verlangsamt alle Gegner im Umkreis 6 Sekunden lang um 60%, Bosse um 30% |
| Meteor | hoher Schaden im Umkreis, Boden und Luft; das Kopfgeld bekommt, wessen Welle es ist |
| Kampfrausch | alle Türme im Umkreis greifen 10 Sekunden lang um 60% schneller an |
| Goldregen | etwas Gold für jeden Spieler |

- **Prüfungen:** Zu den Bosswellen 5, 10, 15, 20 und 25 stimmt das Team ab, ob die nächsten vier Wellen schwerer werden. Zur Wahl stehen „Keine Prüfung“ und zwei zufällig gezogene Prüfungen. Die Stimme lässt sich ändern, bis die nächste Welle startet. Bei Gleichstand oder ohne Stimmen gibt es keine Prüfung, Getrennte zählen nicht. Holz gibt es erst, wenn alle vier Wellen überstanden sind.

| Prüfung | Nachteil | Belohnung |
|---|---|---|
| Eilmarsch | Gegner 25% schneller | 1 Holz für jeden |
| Dickes Fell | Gegner mit 25% mehr Leben | 30% mehr Kopfgeld |
| Große Horde | 30% mehr Gegner mit je 5% weniger Leben | insgesamt etwa 10% mehr Kopfgeld (je Gegner 15% weniger) |

- **Karte bewegen:** Mit gedrückter linker (oder mittlerer) Maustaste ziehen, den Mauszeiger an den Rand des Spielfelds halten, Pfeiltasten oder in die Übersichtskarte klicken. Ziehen geht auch beim Bauen und Zielen: Gebaut und gezaubert wird erst beim Loslassen, und nur, wenn die Karte nicht verschoben wurde. Ein Rechtsklick bricht ab. Mausrad oder + und − zoomen, H springt ins eigene Gebiet. Auf Touch-Geräten mit einem Finger ziehen, mit zwei Fingern zoomen.
- Gold und Holz schicken: Knöpfe neben den Namen der Mitspieler, oben links im Spiel. Ab 5 Spielern erscheinen sie nach einem Klick auf den Namen.
- Aufwerten und verkaufen kann nur der Besitzer.
- Mit Umschalt und gedrückter linker Maustaste lassen sich mehrere eigene Türme markieren und gemeinsam aufwerten (U), ausrichten (T) oder verkaufen (zweimal V). Auch ein einzelner aufgewerteter Turm wird erst beim zweiten V innerhalb von 4 Sekunden verkauft, Türme der Stufe 1 und Palisaden sofort. Ein Doppelklick auf einen eigenen Turm markiert alle eigenen Türme derselben Art und Stufe, bei spezialisierten Türmen nur die mit derselben Spezialisierung. Das geht auch allein, dort braucht der Rahmen kein Umschalt.
- Ein Klick auf einen eigenen Turm wählt ihn auch beim Bauen aus und beendet das Bauen. Ausnahme: Auf eine eigene Palisade wird der gewählte Turm gebaut.
- Die Welle kommt früher, sobald mehr als die Hälfte der verbundenen Spieler bereit ist (N). X setzt eine Markierung am Mauszeiger.
- Pause und Tempo bestimmt der Gastgeber. Verliert er die Verbindung, übernimmt der nächste Spieler, bis er zurück ist.
- Wer die Verbindung verliert, kann 2 Minuten lang zurückkehren. Danach gehen Gold, Türme und Baugebiet an die anderen, und die Wellen dieser Bahn sind nur noch halb so groß.

## Karten
Die Pläne stehen als Text in `sim.js` (`MAPS`, Einzelkarte: `SOLO_LAND` und `SOLO_POINTS`). Darstellung und Server richten sich danach, die Regeln für Änderungen stehen dort im Kommentar. Farben je Karte: `THEMES` in `index.html`. Gegnerstärke: `hp`, Gold: `gold`, Größe der Begleitwellen: `SIDE`, ihre Gegner: `ESCORTS`. Von den Koop-Karten steht nur die linke Hälfte oder das Viertel oben links da, `mirror()` spiegelt den Rest. Zauber: `SPELLS` und `SPELL_CD`, Prüfungen: `TRIALS`. Welche Karte zu wie vielen Spielern gehört, entscheidet `mapFor()`, die Zahl der Leben `livesFor()`.
Nach Änderungen `SIM_VERSION` erhöhen, bei der Einzelkarte auch `MAP_VERSION`; ältere Spielstände bekommen ihre Türme dann erstattet.

## Level
Die Level der Kampagne stehen als reine Daten in `LEVELS` in `sim.js`, in der Reihenfolge, in der sie gespielt werden. Neu freigeschaltet ist, was in `towers` des Levels davor noch fehlt. Der Schlüssel eines Levels steht in Spielständen und im Fortschritt, also nicht umbenennen. Ein Level ist eine Karte wie in `MAPS` für einen Spieler, dazu kommen:

| Feld | Bedeutung |
|---|---|
| `chapter` | Nummer des Kapitels |
| `hints` | `true`: beim ersten Spielen Hinweise zur Bedienung zeigen (`HINTS` in `index.html`) |
| `text` | Geschichte für die Levelkarte, zwei oder drei Sätze |
| `start` | Gold, Holz und Leben zu Beginn |
| `waves` | je Welle Gegnerart (Nummer in `WAVES`) und Stärke (so stark wie diese Welle im normalen Einzelspiel) |
| `towers` | erlaubte Türme, andere lehnt die Simulation ab |
| `stars` | Ziele für Stern 2 und 3. `lost`: so viele Leben dürfen höchstens verloren gehen. `goal`: `{ without: "klinge" }` verbietet einen Turm, `{ towers: 6 }` begrenzt die Türme, die zugleich stehen (ohne Palisaden) |
| `version` | erhöhen, wenn sich `points` oder `land` ändern; ältere Spielstände bekommen ihre Türme dann erstattet |

Die Gegnerstärke insgesamt regelt `hp`. Nach der letzten Welle ist ein Level gewonnen, einen Endlosmodus gibt es dort nicht. `sim.reset("normal", 1, { level: "waldrand" })` startet eines. Nach Änderungen `SIM_VERSION` erhöhen. Die Tests prüfen Karte und Wege jedes Levels.

## Balancing messen
`npm run balance` lässt künstliche Spieler (Bots) mit 1 bis 12 Spielern auf allen Stufen spielen und zeigt, wie weit sie kommen, welche Wellen Leben kosten und wie sich das Kopfgeld im Koop verteilt. Auswahl zum Beispiel mit `npm run balance -- --spieler 1 --stufe normal --bot passend,ohne-frost --partien 10` oder `--spieler 4-9`. Der Bot `ein-schwacher` ist ein Team mit einem Anfänger. Im Koop zaubern die Bots und lehnen Prüfungen ab. `--zauber ohne,gemischt,meteor` und `--pruefung nie,eile,fell,horde` spielen dieselben Partien mit verschiedenen Einstellungen und stellen sie gegenüber. Große Runden rechnen lange: eine Partie zu zwölft mehrere Minuten je Kern.

Level der Kampagne misst `npm run balance -- --level 1-6` (auch einzeln, nach Schlüssel wie `raeuberfurt` oder mit `alle`). Die Bots bauen dort nur die Türme, die das Level erlaubt. Je Level zeigt die Ausgabe Siegquote, verlorene Leben, wie oft Stern 2 und 3 gelingen und die Wellen, in denen Leben verloren gingen. Ohne `--bot` spielen `passend`, `ziel` (spielt auf Stern 3), `früh`, `zufall` und je Turm des Levels einer, der auf ihn verzichtet. Dazu passen `--partien` und `--json`, nicht aber Spielerzahl, Stufe, Zauber und Prüfung.

Bots spielen schlechter als geübte Menschen. Aussagekräftig ist der Vergleich vor und nach einer Änderung, nicht die Siegquote für sich.

## Aufbau
| Datei | Inhalt |
|---|---|
| `sim.js` | Spieldaten, Balancing und Simulation, gleich in Browser und Server. Karten und Gegnerstärke je Spielerzahl: `MAPS`, Level: `LEVELS` |
| `net.js` | Verbindung des Browsers zum Server |
| `sound.js` | Geräusche (`SOUNDS`) und Menümusik (`bar`), berechnet ohne Audiodateien |
| `server.js` | Räume, Prüfung der Aktionen, Takt |
| `index.html` | Darstellung, Menüs, Eingabe |
| `tools/balance.js` | Bots und Auswertung fürs Balancing |
| `index.original.html` | Fassung vor dem Umbau, dient den Tests als Vergleich |

Figuren und Türme entstehen ohne Bilddateien: `bake()` in `index.html` zeichnet sie aus runden Körpern, beleuchtet sie Pixel für Pixel und merkt sich das Ergebnis je Bewegungsphase. Das passiert in Hintergrund-Threads (Web Worker), die denselben Skriptblock `malen` ausführen; dort sind deshalb weder `document` noch Spielvariablen erlaubt. Ohne Worker rechnet die Seite selbst.

Palisaden verbinden sich mit benachbarten Palisaden: `wallLinks()` bestimmt aus den Nachbarn die Form, `palisade()` zeichnet sie. Mit den Regeln hat das nichts zu tun.

`sim.js` muss überall exakt gleich rechnen: dort kein `Math.random`, keine Uhrzeit, kein `Math.hypot`.
Bei Änderungen an Regeln oder Protokoll `SIM_VERSION` erhöhen. Tests: `npm test`

`test/browser.test.js` spielt die Seite in Chromium oder Chrome durch (allein, ohne Server, Koop mit zwei Fenstern, Kamera, Touch). Anderer Pfad: `CHROME_PATH=/pfad/zu/chrome npm test`. Ohne Browser werden diese Tests übersprungen, in der CI (`CI=true`) schlagen sie dann fehl.

GitHub Actions führt alle Tests bei jedem Push auf `main` und bei jedem Pull Request aus, mit Node.js 20 und 22 (`.github/workflows/test.yml`).

## Lizenz
Der Code steht unter der MIT-Lizenz, siehe [LICENSE](LICENSE).
Ausgenommen sind die Schriften Alegreya Sans und Almendra in `fonts/`: Für sie gilt die SIL Open Font License 1.1, die Lizenztexte liegen daneben.
