Gehalt, Miete, Abos, Versicherungen oder Sparraten erfasst du einmal als regelmäßige Buchung – Haushalt bucht sie danach **automatisch**, ohne Rückfrage.

## Anlegen

Erfasse eine Einnahme, Ausgabe oder einen Transfer wie gewohnt und schalte **Regelmäßig** ein:

| Feld | Bedeutung |
|------|-----------|
| Alle … | Anzahl, z. B. `1`, `3`, `20` |
| Einheit | Tage, Wochen, Monate oder Jahre |
| Am Tag | nur bei Monaten und Jahren: fester Tag, z. B. `20` für „am 20.“ |
| Im Monat | nur bei Jahren: fester Monat, z. B. Oktober für „am 01.10.“ |
| Enddatum | optional – danach wird nicht mehr gebucht |

Das **Datum** oben im Formular ist das **Startdatum**: Der erste Termin ist der erste passende Tag ab diesem Datum.

**Beispiele**

| Gewünscht | Einstellung |
|-----------|-------------|
| Miete jeden Monat am 3. | Alle `1` Monate, am Tag `3` |
| Gehalt jeden Monat am Monatsletzten | Alle `1` Monate, am Tag `31` |
| Versicherung vierteljährlich am 15. | Alle `3` Monate, am Tag `15` |
| Kfz-Versicherung jedes Jahr am 01.10. | Alle `1` Jahre, am Tag `1`, im Monat Oktober |
| Alle 20 Tage | Alle `20` Tage |

- Gibt es den Tag in einem Monat nicht (z. B. der 31. im April), wird der **Monatsletzte** genommen.
- Fällt ein Termin auf einen Tag, an dem Banken nicht buchen, wird er wie bei einem Dauerauftrag am **nächsten Banktag** gebucht. Beispiel: Miete am 1., der 01.11.2026 ist ein Sonntag → gebucht am Montag, 02.11. Die Übersicht zeigt dann „nächster: 02.11.2026 (planmäßig 01.11.)“.
  Keine Banktage sind Samstag, Sonntag, die bundesweiten Feiertage (Neujahr, Karfreitag, Ostermontag, 1. Mai, Christi Himmelfahrt, Pfingstmontag, 3. Oktober, 1. und 2. Weihnachtstag) sowie der 24. und 31. Dezember – so wie Sparkassen und Volksbanken buchen. Regionale Feiertage wie Fronleichnam zählen nicht.
  Der Rhythmus selbst bleibt unverändert: Der Termin danach ist wieder planmäßig der 1.
- Liegt das Startdatum in der Vergangenheit, werden alle bisherigen Termine sofort **rückwirkend** gebucht.
- Lässt du „Am Tag“ leer, gilt der Tag des Startdatums.

## Übersicht

Unter **Regelmäßig** in der Navigation siehst du alle Vorlagen auf einen Blick – praktisch, um die **festen Kosten** im Blick zu behalten.

Oben stehen die Summen **pro Monat**:

| Kachel | Bedeutung |
|--------|-----------|
| Einnahmen pro Monat | z. B. Gehalt, darunter der Wert fürs ganze Jahr |
| Ausgaben pro Monat | z. B. Miete, Abos, Versicherungen |
| Saldo pro Monat | Einnahmen minus Ausgaben minus Gespartes – so viel Geld bleibt nach den festen Posten **frei verfügbar** |
| Gespart pro Monat | Was regelmäßig auf **Sparkonten** und in **Anlagen** fließt, darunter getrennt nach beiden |

Als gespart zählt ein Transfer auf ein Konto vom Typ **Sparkonto** oder in eine Anlage. Eine regelmäßige Entnahme vom Sparkonto auf ein anderes Konto wird davon abgezogen. Umbuchungen zwischen anderen eigenen Konten (z. B. Haushaltsgeld aufs Gemeinsame Konto) sind kein Sparen und ändern den Saldo nicht.

Beträge, die nicht monatlich gebucht werden, rechnet Haushalt auf einen **Durchschnittsmonat** um: Eine Versicherung über 480 € im Jahr zählt mit 40 € pro Monat, 45 € jede Woche mit etwa 195,67 €. In der Tabelle steht der umgerechnete Wert klein unter dem Betrag.

Pausierte und beendete Einträge werden angezeigt (blasser), zählen aber **nicht** in die Summen.

**Filtern**

Alle Filter sind Mehrfachauswahlen – z. B. Turnus „monatlich“ und „jährlich“ zusammen (siehe [Filtern](Bedienung#filtern)).

| Filter | Zeigt |
|--------|-------|
| Konto | Einträge, die eines der gewählten Konten oder eine der gewählten Anlagen betreffen – egal ob als Quelle oder Ziel |
| Turnus | Täglich, wöchentlich, monatlich oder jährlich (auch z. B. „alle 3 Monate“ unter „monatlich“) |
| Art | Einnahmen, Ausgaben, Transfers und/oder Sparen (Sparkonten und Anlagen) |
| Status | Laufend, pausiert oder beendet |

Die Summen oben beziehen sich immer auf die **gefilterte** Liste. So siehst du z. B., was das Gemeinsame Konto jeden Monat an festen Ausgaben trägt.

Wie bei Buchungen gilt die Sicht des jeweiligen Nutzers: Ein Transfer, dessen Gegenkonto du nicht siehst, ist für dich eine Einnahme bzw. Ausgabe (siehe [Transfers](Transfers)).

**Sortieren**

Ein Klick auf eine Spaltenüberschrift sortiert danach, ein zweiter Klick dreht die Reihenfolge um (▲/▼). Sortieren kannst du nach Beschreibung, Konto, Turnus, nächstem Termin, Betrag und **Betrag pro Monat** – absteigend nach „pro Monat“ stehen die größten Posten oben.

## Verwalten

- **✎ Bearbeiten**: Betrag (bei Ausgaben: die Positionen mit ihren Kategorien und das Geschäft), Beschreibung, Notiz, Rhythmus und Enddatum ändern. Änderungen gelten **ab dem nächsten Termin** – bereits gebuchte Termine bleiben unverändert, und im laufenden Monat wird nichts doppelt gebucht.
- **Startdatum ändern** (im Bearbeiten-Formular): wirkt **rückwirkend**, als wäre das neue Datum von Anfang an eingetragen gewesen. Liegt es später, werden die Termine davor gelöscht; liegt es früher, werden die fehlenden Termine nachgebucht. Einzeln geänderte Buchungen bleiben dabei unangetastet, und Termine, die du einzeln gelöscht hast, kommen nicht zurück. Welcher Tag im Monat gebucht wird, bestimmt weiterhin **Am Tag**.
- **⏸ Pausieren / ▶ Fortsetzen**: Während der Pause wird nichts gebucht. Beim Fortsetzen werden die Termine aus der Pause **nicht** nachgeholt.
- **Löschen** (im Bearbeiten-Formular): Die Vorlage verschwindet, bereits gebuchte Termine bleiben erhalten.
- **Einen einzelnen Termin ändern:** Im Bearbeiten-Formular stehen unter **Gebuchte Termine** alle bereits gebuchten Termine. Mit **✎** änderst du Datum, Betrag oder Text **nur dieses einen Termins** – vorherige und folgende bleiben, wie sie sind. Dasselbe geht über ✎ in jeder Buchungsliste; ein Hinweis oben im Formular erinnert daran, dass nur diese eine Buchung geändert wird. Einzeln geänderte Termine erkennst du am Zeichen **↻ ✎**.
- Eine gelöschte Einzelbuchung wird nicht erneut erzeugt.

---

[← Transfers](Transfers) · [Inhalt](Handbuch) · [Anlagen →](Anlagen)
