# Backlog

Vorgemerkte Ideen und Rückmeldungen. Status: offen = soll umgesetzt werden,
vorgemerkt = nur festgehalten, nicht umsetzen.

## 1. Mehr Auswertungen

Status: offen, Konzept zuerst.

- Feedback eines Mitreisenden: nur "Mehr Auswertungen". Unklar, ob Dashboard
  oder gamifizierte/lustige grafische Auswertungen statt Tabellen gemeint sind
  (Getränke, Uhrzeit, pro Tag, alkoholisch/alkoholfrei, Zuzahlung).
- Die Daten reichen (Zeitstempel, ID, Preis pro Buchung).
- Auswertung über den Buchungs-Zeitstempel, nicht über `day.date` (in Altdaten
  unzuverlässig).
- Am Reiseende bleibt vorerst alles beim Alten, bis Auswertungen konzipiert sind.
- Grafiken ohne Fremdserver; eine Bibliothek käme nach `vendor/` mit
  Lizenzangabe in `vendor/README.md` (keine GPL).

## 2. Gamification

Status: vorgemerkt (nicht umsetzen).

- Mehr Animationen beim Buchen und bei erreichtem Tagesziel.
- "Tagesziel erreicht" ist heute nur ein Zustand, kein Ereignis
  (`undoLastDrink` kann ihn aufheben). Für einen einmaligen Effekt ist ein
  Vorher-Nachher-Vergleich in `addDrink` (`app.js` ca. Zeilen 147-163) nötig.

## Erledigt

- Suchleiste vor Favoriten (Tag-Reiter).
- Ringe über 100 % (Apple-Aktivitätsringe-Stil): zweite Runde, ungedeckelter
  Prozentwert im Dashboard-Badge.
- Buchungs-Rückmeldung: Kachel-Einfärbung reicht laut Nutzer, nichts weiter zu tun.
- Reisetage / Abreisetag: Abreisetag mit Tag 1 verrechnet (Feld `isDeparture`,
  `DrinkCalc.goalTotal`); Reisetage im Profil sind "laut Paket".
- Scanner-Fenster (Social Sync): Stopp-Button bleibt sichtbar (sticky) und ist
  im aktiven Scan rot. Auf dem iPhone bleibt das Kamerabild hoch (Safari
  ignoriert 4:3); der Button überlappt den Bildrand, vom Nutzer so akzeptiert.
- Zuzahlung einheitlich gekennzeichnet: orange Münze (`toll`) und 3-px-Balken
  links in Favoriten, Liste A–Z, Übersicht und Historie; in Listen zusätzlich
  das orange Wort „Zuzahlung". Ersetzt Stern und „(Zuzahlung)" im Namen.
