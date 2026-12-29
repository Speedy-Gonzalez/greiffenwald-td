# Greiffenwald-TD: Regeln für die Arbeit am Projekt

Spielregeln, Aufbau und Befehle stehen in der `README.md`. Hier steht, wie wir arbeiten.

## Ablauf
1. **Kein Code ohne Issue.** Gibt es zu einer Änderung noch kein GitHub-Issue, zuerst eines anlegen. Ausgenommen sind Tippfehler und reine Doku.
2. **Issues mit Abnahmekriterien.** Aufbau: Problem, gewünschtes Verhalten, „Done when“. Dazu ein Label: `bug`, `enhancement`, `balancing`, `performance` oder `documentation`.
3. **Beifang wird ein neues Issue.** Was nebenbei auffällt, nicht still mit einbauen.
4. **Ein Branch und ein PR pro Issue.** Branch zum Beispiel `issue-13-spells`, im PR `Closes #13`. Mehrere Issues nur dann zusammenfassen, wenn sie eng zusammenhängen.
5. **`main` nur per PR und mit grüner CI.** Den Merge macht immer der Mensch, nie Claude.

## Qualität
6. **Tests gehören dazu.** Bei Bugs zuerst einen Test schreiben, der den Fehler zeigt. Vor jedem PR `npm test` ausführen. Wurden Tests übersprungen (etwa ohne Browser), das im PR sagen.
7. **Balancing nur mit Messung.** `npm run balance` vor und nach der Änderung mit denselben Einstellungen, beide Ergebnisse in den PR.
8. **`sim.js` rechnet überall exakt gleich.** Dort kein `Math.random`, keine Uhrzeit, kein `Math.hypot`. Bei Änderungen an Regeln, Karten oder Protokoll `SIM_VERSION` erhöhen, bei der Einzelkarte (`SOLO_LAND`, `SOLO_POINTS`) auch `MAP_VERSION`.
9. **README im selben PR anpassen**, wenn sich Regeln, Bedienung oder Aufbau ändern.

## Leitplanken
10. **Neue Abhängigkeiten nur nach Rücksprache.** Zur Laufzeit gibt es nur `ws`. Das Spiel muss ohne Internet laufen, also nichts von fremden Servern nachladen. Grafik und Sound entstehen im Code, ohne Bild- und Audiodateien.
11. **Sprache und Zielgerät.** Auf Englisch: Issues, PRs (Titel, Beschreibung, Kommentare), Commit- und Merge-Nachrichten, Branchnamen. README, Kommentare im Code und Spieltexte auf Deutsch. Optimiert wird für Desktop und Laptop, nicht fürs Smartphone.
