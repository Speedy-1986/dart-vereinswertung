# Änderungen nach Version

Für jede neue APP_VERSION einen Abschnitt `## JJJJMMTT-NN` mit einer kurzen,
verständlichen Beschreibung ergänzen. Keine PINs oder installationsbezogenen
Vereinsdaten eintragen. GitHub Actions übernimmt nach einem Merge in main
alle Einträge nach der höchsten bereits veröffentlichten regulären Release-Version bis zur aktuellen
Version. Ein Tag allein gilt nicht als veröffentlichtes Release.

## 20261226-04

- Winter, Weihnachten, Silvester, Ostern und Halloween wechseln automatisch nach dem lokalen Kalender. Weihnachten endet am 27. Dezember. Ab dem 28. Dezember begleiten Feuerwerke den Schnee.
- Saisonale Motive schmücken die Punkteingabe. Die Schneedecke wächst mit der Zeit. Das Hauptmenü bleibt frei von festen Motiven.
- Die Thekenabrechnung zeigt oben rechts die Summe aller Getränkebeträge des Abends einschließlich der Gäste.

## 20261224-02

- Bereits ausgewählte Turnierspiele werden auch bei ungespeicherten manuellen Eingaben automatisch gesperrt, wenn ein Teilnehmer auf einem anderen Board spielt. Der Entwurf bleibt erhalten.

## 20261224-01

- Die Turnierübersicht zeigt gesperrte Paarungen grau an und nennt die bereits spielenden Teilnehmer und ihre Boards.

## 20261223-04

- Die Live-Ansicht folgt einer manuell ausgewählten Turnierpartie bei einer Boardübernahme automatisch zum neuen Board. Veraltete Live-Spielstände werden beim Wechsel ausgeblendet.

## 20261223-03

- Eine Boardübernahme wird zunächst am bisherigen Tablet angefragt. Der Bediener kann zustimmen oder widersprechen. Ohne Antwort ist die Übernahme nach 20 Sekunden möglich. Eine abgelehnte oder abgebrochene Anfrage überträgt keinen Spielstand.

## 20261223-02

- Turniere: optionale freie Boardwahl für den gesamten Spielplan. Laufende Spiele können nach Bestätigung auf ein anderes Board übernommen werden; das bisherige Scoring wird informiert und gesperrt.
- Unabhängige Turnierspiele auf verschiedenen Boards blockieren sich bei Spielstart und Ergebnisübernahme nicht mehr durch die gemeinsame Spielplan-Version.

## 20261223-01

- Team-Spiel und Teams-Turnier: Die Wurfreihenfolge rotiert legübergreifend durch alle Teammitglieder. Das Ausbullen bestimmt das erste Team im Turnier. Live-Ansicht und Wiederaufnahme berücksichtigen die Rotation.

## 20261220-07

- Das geteilte Bild der Theken-Monatsabrechnung verwendet denselben Kopfbereich wie Ranking-Bilder, einschließlich Abteilungsname, Vereinsname und Vereinslogo.

## 20261220-06

- Der Abteilungsname kann in den Einstellungen angepasst werden und erscheint im Seitenkopf und in den Ranking-Bildern.
- E-Mail-Betreff und Titel der teilbaren Theken-Monatsabrechnung verwenden eine gemeinsame einstellbare Vorlage. Platzhalter für Vereinsname, Abteilung, Monat und Jahr werden automatisch ersetzt.

## 20261220-05

- Reguläre Abende ohne wirksame Getränkebuchungen oder Zahlungen können einschließlich vollständig stornierter Thekenhistorie gelöscht werden. Tatsächliche Zahlungen, Guthaben und Getränke bleiben vor Löschung geschützt.

## 20261220-04

- Zahlungshistorie mit Stornierung von Fehlbuchungen. Bereits geleistete Zahlungen werden bei nachträglichen Getränkebuchungen weiterhin auf den Differenzbetrag angerechnet.
- Abende mit Nullsaldo oder Guthaben lassen sich ohne Anschreiben-Dialog abschließen. Guthaben aus Korrekturen werden in der Monatsabrechnung separat ausgewiesen.

## 20261220-03

- Abgeschlossene Getränkeabrechnungen können unabhängig von der Entwicklungsphase wieder aufgeschlossen und korrigiert werden.

## 20261220-02

- Testabende können in der Entwicklungsphase mitsamt Getränkebuchungen, Forderungen, Zahlungen und Korrekturprotokollen gelöscht werden. Abrechnungen anderer Testabende werden bei gemeinsamen Zahlungen entsprechend aktualisiert.
- Geldschein bei bezahlten und Notizzettel bei angeschriebenen Abrechnungen ersetzen das Schloss.

## 20261220-01

- In der Abrechnung steht der Eingabebereich oberhalb der Teilnehmerliste und erhält beim Auswählen und Korrigieren den Fokus.
- In der Entwicklungsphase können Testabende separat in der Monatsabrechnung ausgewertet werden. Testforderungen und reale Abrechnungen bleiben getrennt.

## 20261219-02

- Quickmenü ohne Statusbeschriftungen. Abgeschlossene Teilnehmer sind im Quickmenü ausgegraut und stehen sowohl dort als auch in der Abrechnungsübersicht unter den offenen Teilnehmern.

## 20261219-01

- Optionale Thekenverwaltung mit Getränkepreisen, Quickmenü, Gastabrechnung, Einzelbuchungen und nachvollziehbaren historischen Preisen.
- Zahlungen einschließlich Rückgeld, Anschreiben von Mitgliedern, offene Altbeträge sowie gesperrte und im Entwicklungsmodus korrigierbare Abrechnungen.
- Prüfung offener Abrechnungen beim Abschließen eines Abends. Gäste müssen am selben Abend vollständig bezahlen.
- Monatsauswertung mit getrennten Getränkewerten und Zahlungseingängen sowie Teilen als Bild und vorbereiteter E-Mail.
- Kompaktes Quickmenü mit Bedienleiste unter den Teilnehmern. Die Abendauswahl erscheint nur bei mehreren offenen Abenden. Geldbeträge stehen ausschließlich in der Abrechnungsansicht.

## 20261214-16

- Diese Version testet die automatische Veröffentlichung auf GitHub nach dem Merge. Die Funktionen der Dartsverwaltung bleiben unverändert.

## 20261214-15

- Gesperrte Turnierspiele zeigen Leg-Siege, Darts und Averages im Stil der Trainingsrunden.

## 20261214-14

- Gesperrte Turnierspiele lassen sich am Board schreibgeschützt aufklappen. Leg-Sieger, Darts, Averages und Sonderwertungen bleiben auch nach Abschluss des Abends einsehbar.

## 20261214-13

- Ohne Platzierungsspiel erhalten beide Halbfinalverlierer Bronze. Nur im geteilten Bild entfallen Leg-Differenz und Einzelspiele der Gruppen. Die Abendübersicht bleibt vollständig.

## 20261214-11

- Medaillen im Turnierbaum, Gruppentabellen mit getrennten Spalten und eine eigene Überschrift für die Chips-Top-3 im geteilten Tagesranking.

## 20261214-10

- Im Turnier-Tagesranking und im geteilten Bild stehen bei 180, 171 und High Finish die Gruppe oder KO-Runde und der Gegner.

## 20261214-09

- In allen Turnierarten bleiben KO-Start und Best-of bis zum Start der jeweiligen Phase oder Runde änderbar. Das noch nicht gestartete Spiel um Platz 3 lässt sich bis zum Ende des Finales ein- oder ausschalten.

## 20261214-08

- Die Rankingfilter haben einheitliche Feldhöhen, Schrift und Abstände. Auf schmaleren Bildschirmen verteilen sie sich auf mehrere Zeilen.

## 20261214-07

- Im vierspaltigen Turnierplan steht die Platz-3-Option unter der Gruppenphase auf Höhe des Finalfelds.

## 20261214-06

- „Spiel um Platz 3“ steht direkt links neben der Leg-Auswahl für das Finale.

## 20261214-05

- Beim Wechsel des Boards bleibt die Spielzeile an ihrer Position.
- Optionales Spiel um Platz 3 zwischen den Halbfinalverlierern mit der Legzahl des Finales, inklusive Live-Anzeige und Turnierbild.

## 20261214-04

- Rankings starten mit dem aktuellen Kalenderquartal.
- Beim Übernehmen und Neuauslosen der Gruppen bleibt der Turnierplan an derselben Bildschirmposition.

## 20261214-03

- Aktuelles Kalenderquartal im Ranking mit Monatsangabe auswählbar.
- Quartalsturniere erhalten einen eigenen Titel im Tagesranking und im Bild. Gruppentabellen beginnen je Reihe auf gleicher Höhe.

## 20261214-02

- Unter Rankings ist beim ersten Öffnen das Gesamtranking vorausgewählt.

## 20261214-01

- Quartalsturnier mit Gruppenphase, KO-Runden und Live-Anzeige ergänzt.
- Gesamtranking kombiniert Training und Quartalsturnier für Average, Siege, Spielanzahl und Sonderwertungen.

## 20261213-03

- In der Live-Auswahl stehen bei Turnierspielen Gruppe oder KO-Runde und die Kurzformen der Spielernamen. Teamnamen bleiben vollständig.

## 20261213-02

- Live zeigt pro Turnierboard den gespeicherten Legstand oder das letzte Endergebnis. Laufendes Scoring hat Vorrang.

## 20261213-01

- Turniertabelle aktualisiert nach dem Scoring alle gespeicherten Legs, Sieger, Darts, Averages und Sonderwertungen.
- Veraltete unveränderte Eingabestände werden erneuert; ungespeicherte manuelle Korrekturen bleiben erhalten.

## 20261211-06

- Kompakte Drei-Leg-Turniertabelle für iPad-Hoch- und Querformat ohne horizontalen Überlauf.
- Tabellenbreite und vollständig sichtbares Sonderwertungsmenü bei 768 × 1024 und 1024 × 768 geprüft.

## 20261211-05

- Turniertabelle mit angepassten Spaltenbreiten: drei Legs passen auf breite Displays ohne horizontale Scrollleiste.
- Aktualisierung von Gruppenwertung, KO-Teilnehmern und Tages-Sonderwertungen nach Korrekturen durch Datenbanktest abgesichert.

## 20261211-04

- Abgeschlossene Turnierspiele lassen sich bis zum Start des Folgespiels korrigieren; Gruppenspiele sind ab dem ersten KO-Spiel gesperrt.
- Gemeinsamer Button für Speichern und Scoring sowie kompaktere Boardansicht mit Aktualisieren oben rechts.
- Ergebnisse, Sonderwertungen und Turnierplan werden bei manuellen Korrekturen gemeinsam gespeichert.

## 20261211-03

- Runde Gewonnen-Auswahl im Turnier wie beim Training; erneutes Anklicken entfernt den Sieg weiterhin.

## 20261211-02

- Leg-Spalten der manuellen Turniereingabe korrekt nebeneinander angeordnet.
- Sonderwertungen unter den Gruppenergebnissen im Tagesranking und im geteilten Turnierbild ergänzt.

## 20261211-01

- Manuelle Turniereingabe im Stil der Trainingsansicht mit Sonderwertungsmenü je Spieler.
- 180, 171 und High Finish können ergänzt und entfernt werden; bestehende Chips bleiben erhalten.
- Begrenzungen pro Leg und High Finish nur beim Sieger werden geprüft.

## 20261210-06

- Manuelle Eingabe von Leg-Sieger, Darts und Average beim ausgewählten Turnierspiel.
- Speichern aktualisiert Gruppenwertung und KO-Plan; ungültige Leg-Folgen werden abgefangen.
- Schutz vor Überschreiben laufender Scorings und zwischenzeitlich geänderter Ergebnisse.

## 20261210-05

- Turnierspiele direkt durch Antippen der Zeile auswählen, ohne separaten Auswahlbutton.
- Ausbullen erscheint nur beim ausgewählten Spiel. Andere Spiele sind blasser; abgeschlossene Spiele zusätzlich schwarz-weiß.

## 20261210-04

- Turnierboards: zuerst Spiel auswählen, danach Ausbullen und Scoring starten.
- Bestätigung beim Wechsel der Spielauswahl; gespeicherte Ergebnisse bleiben erhalten.
- Abgeschlossene Spiele werden unter den offenen Spielen angezeigt.
- Board-Zuweisung nur noch im Spielabend, nicht im geöffneten Turnierboard.

## 20261210-03

- Turnier-Tageswertung zeigt oben einen verbundenen KO-Baum mit Leg-Ergebnissen und Sieger.
- Darunter Gruppentabellen und die Ergebnisse aller Gruppenspiele.
- Teilen als Bild übernimmt die Turnierergebnisse statt der Average-Rangliste.

## 20261210-02

- Turnierformate werden als „Best of … Legs“ ausgewählt und im Spielplan angezeigt. Bestehende Gewinnleg-Werte bleiben unverändert.

## 20261210-01

- Spielarten Turnier und Teams-Turnier mit zufälliger, manuell anpassbarer Gruppenverteilung.
- Gruppenspiele jeder gegen jeden; Wertung nach Siegen, Leg-Differenz und direktem Vergleich.
- KO-Start und Legs bis zum Sieg je Phase/Runde einstellbar; Qualifikation ohne Freilose.
- Spielplan mit veränderbarer Board-Zuweisung und Spielauswahl auf dem Tablet.
- Ausbullen bestimmt den ersten Anwurf; danach wechselnder Leg-Anwurf.
- KO-Platzhalter werden erst bei gesicherter Platzierung durch Namen ersetzt.
- Turnierstände dauerhaft gespeichert, Schutz gegen parallele Planänderungen.

## 20261207-08

- Schriftfarbe „Kopfbereich“ ergänzt, auch für den Kopf der Ranking-Bilder.
- Der Vereinsname bleibt mit 74 Prozent Deckkraft dezenter.

## 20261207-07

- Zwölf Designfarben unter Einstellungen über Farbwähler anpassbar.
- Farben werden in der Datenbank gespeichert und beim Laden auf allen Geräten angewendet.
- Standardfarben können wieder ausgewählt werden; Ranking-Bilder übernehmen die zentralen Designfarben.

## 20261207-06

- Neue Änderungsdatei für kurze Beschreibungen jeder Version.
- Der GitHub-Starter sammelt alle Änderungen seit dem letzten veröffentlichten Release und zeigt die Beschreibung vor dem Upload an.
- Fehlende Beschreibungen stoppen den Upload; bestehende Releases bleiben unverändert.

## 20261207-05

- Neutraler Vereinsname und Dummy-Logo als Standard für neue Installationen.
- Individuelle SVG-Dateien im öffentlichen Ordner vom Git-Upload ausgeschlossen.
- Gespeicherter Vereinsname und hochgeladenes Logo bleiben in der Live-Datenbank erhalten.
- Logo-Prüfungen auf das neutrale Standardlogo umgestellt.

## 20261207-04

- Versionsnummer erhöht, ohne Änderungen an der Anwendung.

## 20261207-03

- Manuelle Starter für Datenbanksicherung und GitHub-Veröffentlichung ergänzt.

## 20261207-02

- Vereinslogos ohne weißen Rahmen und mit unverändertem Seitenverhältnis dargestellt.
- Seitenkopf, Logo-Vorschau und geteilte Ranking-Bilder angepasst.

## 20261207-01

- Einstellungen aus der Navigation entfernt und unter /admin mit PIN-Abfrage erreichbar gemacht.

## 20261205-03

- Vereinsname und SVG-Logo in den Einstellungen anpassbar gemacht.

## 20261205-02

- Einstellungen und Änderungen daran durch eine serverseitig geprüfte PIN geschützt.
