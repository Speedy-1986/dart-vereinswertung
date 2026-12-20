# Dart Vereinswertung

Web-App zum Erfassen von Dart-Spielabenden mit mehreren Boards, Mitgliederverwaltung und Rankings für Tag, Monat, Quartal und aktuelle drei Monate.

## Ablauf

1. Spielabend mit Datum, Spielmodus, Checkout und Spielart anlegen.
2. Spieler des Abends auswählen.
3. Boards nach Bedarf hinzufügen.
4. Pro Board die eigene Board-Seite öffnen, Spielrunden hinzufügen, Spieler in Ausbull-Reihenfolge auswählen und Darts/Average/Gewinner erfassen.

## Start im vorhandenen Portainer Stack

Die App ist für die bereits angelegten Volumes gebaut:

- Backend: `/data/Dart/backend`
- Frontend: `/data/Dart/frontend`
- Postgres: `/data/Dart/postgres`

Der bestehende Stack kann unverändert bleiben. Beim nächsten Start installieren die Node-Container ihre Pakete und starten:

- Frontend: `http://SERVER-IP:8087`
- Backend API: `http://SERVER-IP:8088`

Das Datenbankpasswort wird ausschließlich über `DB_PASSWORD` im Portainer-Stack gesetzt. Es ist nicht im Quellcode hinterlegt. Auch `DB_HOST`, `DB_PORT`, `DB_NAME` und `DB_USER` werden dort konfiguriert.

Wenn Änderungen am Backend nicht sofort sichtbar werden, den Backend-Service in Portainer einmal neu starten. Der Container führt beim Start automatisch die nötigen Datenbank-Migrationen aus.

## Team-Spiel

Unter **Mitglieder → Teams** lassen sich wiederverwendbare Teams mit einer geordneten Mitgliederliste anlegen. Ein Team-Abend startet mit drei Teamplätzen (Team 1 bis Team 3); weitere Teams und zusätzliche Mitglieder können ergänzt werden. Gespeicherte Teams übernehmen ihren Namen und ihre Aufstellung in den Abend. Die Aufstellung des Abends wird separat gespeichert, damit spätere Änderungen an einer Teamvorlage historische Ergebnisse nicht verändern.

Jedes Team spielt auf einen gemeinsamen Restpunktestand. Nach einer Aufnahme ist das nächste Team an der Reihe; bei der nächsten Aufnahme desselben Teams wirft das nächste Mitglied seiner Aufstellung. Beispiel mit zwei Teams: T1/S1 → T2/S1 → T1/S2 → T2/S2. Im nächsten Leg beginnt das nächste Team, jeweils wieder mit seinem ersten Mitglied. Teams mit unterschiedlich großen Aufstellungen rotieren innerhalb ihrer eigenen Mitgliederliste.

Die Board-Auswahl und Ergebnisse beziehen sich auf Teams. Im Scoring wird zusätzlich der tatsächliche Werfer angezeigt. Team-Rankings sind über die Spielart getrennt von Einzelrankings und zeigen die beteiligten Mitglieder unter dem Teamnamen.

## Berechnung des Average

Pro Board und Leg werden Gewinner, Darts und Average gespeichert. Leg-Averages werden auf eine Nachkommastelle gerundet und als `NUMERIC(7, 1)` gespeichert. Scoring und Boardübersicht zeigen eine Nachkommastelle.

Alle Rankings verwenden den Mittelwert der vorhandenen Leg-Averages:

`Summe Leg-Averages / Anzahl Legs mit Average`

Erst das Ranking-Ergebnis wird auf zwei Nachkommastellen gerundet. Fehlende Averages werden nicht als Null gewertet; ein tatsächlich erfasster Average von 0 zählt mit.

Wenn ein Average eingetragen ist, wird er verwendet. Wenn bei einem gewonnenen X01-Spiel nur die Dartzahl eingetragen ist, wird der Average aus dem Zielwert berechnet, zum Beispiel `501 * 3 / Darts`, und ebenfalls auf eine Nachkommastelle gerundet.

Bei der Umstellung sichert die Datenbankmigration die bisherigen Scores einmalig in `scores_before_average_one_decimal`, bevor vorhandene Averages gerundet werden.

## Chips-Sonderwertung

Ein gültiger Wurf aus Single 1, Single 5 und Single 20 (beliebige Reihenfolge, kein Bust) zählt als Chips-Wurf. Die Erfassung erfolgt automatisch im Scoring und wird beim Übernehmen des Legs zusammen mit dem Board gespeichert. Im Board ist der Eintrag nur lesbar, ohne manuelle Eingabe oder Einzel-Löschung.

Das Tagesranking und sein Bildexport zeigen maximal die drei Spieler mit den meisten Chips-Würfen. Alle anderen Zeiträume zeigen sämtliche Spieler mit Chips-Würfen. Bei gleicher Anzahl wird alphabetisch sortiert. Frühere, nicht gespeicherte Chips-Würfe können aus den Leg-Averages nicht nachträglich rekonstruiert werden.

## Live und Gerätewechsel

Im Reiter **Live** können Zuschauer mehrere Boards gleichzeitig auswählen. Restpunkte, Werfer, Leg-Average und die letzten drei Aufnahmen werden alle drei Sekunden abgerufen. Die Ansicht ist nur lesbar und setzt keine Board-Sperre. Ohne neue Aufnahme bleibt der Zeitstempel des zuletzt übertragenen Standes sichtbar.

Beim Scoring-Start und nach jeder mit OK bestätigten Aufnahme wird ein Snapshot in `live_boards` gespeichert. Noch nicht bestätigte Eingaben werden nicht übertragen. Bei Verbindungsproblemen bleibt der neueste zu übertragende Stand in einer lokalen Warteschlange (`dartLiveOutbox`); alle drei Sekunden wird erneut versucht. Die Anzeige im Scoring meldet ausstehende Übertragungen.

Nach einem Geräteausfall: dasselbe Board öffnen, eine vorhandene Sperre bewusst übernehmen, **Scoring starten** wählen und das Fortsetzen des gesicherten Legs bestätigen. Wiederherstellbar ist der letzte erfolgreich übertragene Stand. Nicht übertragene Würfe liegen nur auf dem ursprünglichen Gerät. Revisionsnummern und Leg-Kennungen verhindern, dass verspätete Übertragungen neuere Stände ersetzen; Live-Schreibzugriffe setzen die aktuelle Board-Sperre voraus.

Abgebrochene Legs verschwinden aus der Live-Ansicht; gewonnene/übernommene Legs bleiben bis zum nächsten Leg beziehungsweise Abschluss des Abends sichtbar. Die endgültigen Ranking-Ergebnisse werden weiterhin erst bei **In Board übernehmen** gespeichert.

## Versionierung

Das GitHub-Repository bleibt privat. Quellcode, Tests und Dokumentation werden versioniert. Die PostgreSQL-Daten unter `postgres/`, lokale Zugangsdaten, Backups und `node_modules/` gehören nicht ins Repository. Git ersetzt kein Datenbank-Backup.

Der erste erfasste Stand trägt die App-Version `20261119-10`; frühere Entwicklungsstände lassen sich aus diesem ersten Commit nicht rekonstruieren.

Für eine neue freigegebene Version:

1. Änderungen durchführen und die Tests mit Node.js 22 oder neuer ausführen:
   `node --test frontend/tests/*.test.cjs backend/tests/*.test.cjs`
2. Die Versionskennung in `frontend/public/app.js` und die Asset-Versionen in `frontend/public/index.html` gemeinsam aktualisieren.
3. Mit `git status` und `git diff` die Änderungen prüfen und mit `git add` gezielt aufnehmen.
4. Einen Commit erstellen und die Version als Tag markieren, beispielsweise `git tag -a v20261204-01 -m "Version 20261204-01"`.
5. Den Branch und anschließend den neuen Tag hochladen: `git push origin main` und `git push origin v20261204-01`.

Das Hochladen auf GitHub startet keinen automatischen Rollout. Der laufende Dienst verwendet weiterhin die Dateien aus den Portainer-Volumes.

### Team-Datenbankprüfung

`backend/tests/team-database.integration.cjs` prüft zusätzlich Migration, Teamvorlagen, Abend-Aufstellungen, Schutz bereits gespielter Teams, Rankings, Sonderwertungen und Live-Wiederaufnahme. Nur gegen eine eigens angelegte leere Testdatenbank ausführen; der Test verlangt ausdrücklich `DB_NAME=dart_team_verify_…`. Anschließend die Testdatenbank entfernen. Produktionsdaten werden dafür nicht verwendet.

## PIN für Einstellungen

Die Einstellungen sind über `/admin` erreichbar und nicht in der Menüleiste aufgeführt. Bei jedem Öffnen der Einstellungen wird eine vierstellige PIN abgefragt und vom Backend geprüft. Ohne lokale Konfiguration gilt `0000`. Für eine Installation kann die PIN über `SETTINGS_PIN` oder über die Datei `backend/settings-auth.local.json` mit dem Inhalt `{"pin":"1234"}` gesetzt werden. Die Umgebungsvariable hat Vorrang. Die lokale Datei wird nicht in Git aufgenommen und nicht vom Frontend ausgeliefert. Nach einer Änderung das Backend neu starten.

Die Freigabe für Änderungen der Einstellungen läuft nach 30 Minuten ab. Beim Verlassen des Reiters verwirft der Browser die Freigabe; beim erneuten Öffnen ist wieder die PIN nötig. Nach fünf Fehlversuchen gilt eine einminütige Wartezeit. Die öffentlichen Anzeigeeinstellungen bleiben für die Anwendung lesbar; die PIN wird dabei nicht übertragen.

## Vereinsname und Logo

Unter den PIN-geschützten Einstellungen können Vereinsname und SVG-Logo geändert werden. Der Upload akzeptiert ausschließlich gültige SVG-Dateien bis 512 KB ohne aktive oder externe Inhalte. Name und Logo werden in `app_settings` gespeichert und sind damit Bestandteil der Datenbanksicherung. Sie erscheinen im Seitenkopf und auf geteilten Ranking-Bildern. Ohne gespeicherte Vereinsdaten werden „Mein Verein“ und das neutrale `frontend/public/logo-dummy.svg` verwendet. Hochgeladene Logos liegen als SVG-Text in der Datenbank, nicht in einer Quellcodedatei. Individuelle SVG-Dateien direkt unter `frontend/public/` sind vom Git-Upload ausgeschlossen; nur das Dummy-Logo wird versioniert. Bereits früher veröffentlichte Dateien bleiben in der Git-Historie erhalten.

## Designfarben

Unter `/admin` können dreizehn zentrale Designfarben gewählt und mit den Einstellungen gespeichert werden. Sie liegen als JSON im Datenbankeintrag `app_settings.colors`; Installationen ohne diesen Eintrag verwenden die Standardpalette. Bereits geöffnete Geräte übernehmen die Farben beim nächsten Laden der Einstellungen. „Standardfarben wählen“ setzt die Farbwähler zurück; erst Speichern übernimmt die Auswahl. Spezielle Chalkboard- und Darkmode-Farbtöne bleiben separat gestaltet.

## Turniere

Die Spielarten „Turnier“ und „Teams-Turnier“ nutzen die Teilnehmer bzw. Teamaufstellungen des Abends. Zuerst Teilnehmer speichern und Boards anlegen, dann im Spielabend Gruppen und KO-Start wählen. Jede Gruppe enthält mindestens drei Teilnehmer. Gruppen sind ausgeglichen und zufällig verteilt; vor dem ersten Spiel sind Gruppenzuordnung und erneute Auslosung möglich. Teilnehmeränderungen erfordern vorher „Plan zurücksetzen“.

Jeder spielt einmal gegen jeden seiner Gruppe. Ein Sieg zählt einen Punkt, danach entscheiden Leg-Differenz und direkter Vergleich (bei mehreren Gleichplatzierten die Siege in deren Mini-Tabelle). Ein danach verbleibender Gleichstand wird als offen gekennzeichnet. Die Turnierleitung trägt nach einer sportlichen Entscheidung die Reihenfolge ein. Diese Entscheidung darf keine bereits sportlich feststehenden Plätze verändern.

Die KO-Teilnehmerzahl beträgt 2, 4, 8 usw.; jede Gruppe stellt gleich viele Teilnehmer. Kombinationen mit Freilosen werden nicht angeboten. Pro KO-Runde und für die Gruppenphase werden die erforderlichen gewonnenen Legs eingestellt. Der Plan ist sofort sichtbar; Namen erscheinen erst bei sicherer Platzierung. KO-Spiele beginnen erst nach Abschluss aller Gruppenspiele.

Gruppen werden der Reihe nach den vorhandenen Boards zugeordnet (bei mehr Gruppen als Boards werden Boards wiederverwendet). Einzelne noch nicht gestartete Spiele können verschoben werden. Im Board werden die offenen Spiele angeboten; vor Spielbeginn den Gewinner des Ausbullens auswählen. Der Anwurf wechselt anschließend je Leg. Abgeschlossene Legs wie gewohnt ins Board übernehmen; dadurch aktualisiert sich der Turnierplan. Parallel gestartete Spiele dürfen weder Board noch Teilnehmer teilen. Auf anderen Tablets den Spielplan mit „Spielplan aktualisieren“ nachladen.

Die Daten liegen in `tournaments` und sind Bestandteil der Datenbanksicherung. Der öffentliche Quellcode enthält keine Turnierdaten.

### Automatische GitHub-Releases

Nach dem Merge eines Pull Requests in `main` prüft GitHub Actions die
`APP_VERSION` in `frontend/public/app.js`. Für eine neue Version muss in
`CHANGELOG.md` ein Abschnitt mit der Überschrift `## JJJJMMTT-NN` stehen.
Die Beschreibung enthält alle Einträge seit dem höchsten regulären Release
bis einschließlich dieser Version. Entwürfe und Vorabversionen zählen nicht.

Bei unveränderter Version entfällt das Release. Fehlt der aktuelle Eintrag,
schlägt der Lauf fehl. Nach einer Korrektur lässt sich der Workflow unter
„Actions“ auf `main` auch manuell starten. Direkte Pushes lösen ihn nicht aus.
Die Veröffentlichung ändert weder den Docker-Dienst noch die Live-Daten.

### Optionale Thekenverwaltung

Unter `/admin` → „Theke“ lassen sich die Thekenverwaltung, die Gastabrechnung,
die Getränkepreise, die Empfänger und den gemeinsamen Betreff/Bildtitel der
Monatsabrechnung einstellen. In der Titelvorlage können `[Vereinsname]`,
`[Abteilung]`, `[Monat]` und `[Jahr]` verwendet werden.
Vereins- und Abteilungsname werden in den allgemeinen Einstellungen gepflegt.
Die Theke ist zunächst deaktiviert. Alle Geldbeträge werden als ganze Cent
gespeichert. Jede Getränkebuchung behält ihren ursprünglichen Preis.
Abgeschlossene Abrechnungen sind gesperrt und können für Korrekturen wieder
aufgeschlossen werden. Mitglieder können Beträge
anschreiben lassen, Gäste müssen am selben Abend bezahlen. Guthaben nach
nachträglichen Korrekturen bleiben nachvollziehbar und werden bei Mitgliedern
mit künftigen offenen Beträgen verrechnet. Die Monatsabrechnung trennt den
Verbrauch nach Spielabend von tatsächlichen Zahlungseingängen. Testabende
werden von der regulären Getränkeauswertung und den regulären Forderungen
getrennt gehalten.

Die neuen Tabellen liegen in derselben PostgreSQL-Datenbank und sind in
einer vollständigen Datenbanksicherung enthalten. Für den Integrationstest
`backend/tests/bar.integration.cjs` ist eine separate leere Testdatenbank
mit dem Namen `dart_bar_test` erforderlich.
