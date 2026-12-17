Die Knöpfe **+ Einnahme**, **+ Ausgabe** und **⇄ Transfer** findest du in der Übersicht, in der Buchungsliste und in jeder Kontoansicht.

## Einnahme oder Ausgabe

| Feld | Bedeutung |
|------|-----------|
| Datum | Buchungsdatum (vorbelegt mit heute; ein Datum in der Zukunft macht die Buchung zur [vorgemerkten Buchung](#vorgemerkte-buchungen)) |
| Betrag in € | bei **Einnahmen**: immer positiv eingeben. Bei **Ausgaben** wird der Betrag aus den Positionen berechnet |
| Konto | eines deiner Konten (zuletzt verwendetes ist vorausgewählt) |
| Kategorie | nur bei Einnahmen, Pflicht. Ausgaben haben ihre Kategorien [je Position](#positionen-und-kategorien) |
| Geschäft | nur bei Ausgaben: wo eingekauft wurde, z. B. „Edeka“, „Hagebaumarkt“, „C&A“. **Pflicht, sobald eine Position eine 🛒-Kategorie hat** ([Einkaufs-Kategorien](Kategorien#einkaufs-kategorien)), sonst optional |
| Beschreibung | kurzer Text, z. B. „Wocheneinkauf“ |
| Notiz | optional |
| Positionen | nur bei Ausgaben, mindestens eine – siehe [unten](#positionen-und-kategorien) |
| Kassenzettel | nur bei Ausgaben, optional – siehe unten |
| Regelmäßig | siehe [Regelmäßige Buchungen](Regelmäßige-Buchungen) |

Beim Tippen ins Feld **Geschäft** schlägt Haushalt die Geschäfte vor, die du schon einmal eingetragen hast – so bleibt die Schreibweise einheitlich und die Auswertung nach Geschäft stimmt.

- **Speichern** speichert und öffnet die Ansicht des betroffenen Kontos – bei einem Transfer die des Kontos, von dem das Geld abgeht.
- **Speichern & weitere erfassen** speichert und öffnet sofort ein leeres Formular – praktisch zum Nachtragen mehrerer Belege.

## Positionen und Kategorien

Eine Ausgabe besteht aus einer oder mehreren **Positionen**. Jede Position hat eine **Kategorie** – so verteilt sich ein Einkauf auf mehrere Kategorien, z. B. Lebensmittel und Drogerie bei einem Supermarkt-Einkauf. Der **Betrag** der Ausgabe ist die Summe der Positionen und wird beim Tippen angezeigt.

| Spalte | Bedeutung |
|--------|-----------|
| Artikel / Position | Name, z. B. „Milch 1,5 %“. Bei nur **einer** Position darf er leer bleiben – dann heißt sie wie die Beschreibung |
| Kategorie | Pflicht. Unterkategorien stehen mit ihrem Pfad da, z. B. „Mobilität › Auto › Tanken“ |
| Menge | Stückzahl als ganze Zahl, z. B. `2` (leer = 1) |
| Stückpreis € | Preis pro Stück |
| Summe | wird berechnet: Menge × Stückpreis |

- **Einfache Ausgabe** (z. B. Miete): eine Position mit Kategorie und Preis – fertig.
- **Einkauf mit mehreren Kategorien**: je Kategorie eine Position. Du musst nicht jeden Artikel einzeln erfassen – „Lebensmittel 18,40 €“ und „Drogerie 5,07 €“ als zwei Positionen genügen.
- Mit **+ Position** fügst du eine Zeile hinzu, mit **✕** entfernst du sie.
- **Pfand oder Rabatt** trägst du als eigene Zeile mit negativem Preis ein, z. B. „Pfand“ mit `-0,25`.
- **Haushalt merkt sich die Kategorie jedes Artikels.** Hast du „Klopapier“ einmal „Drogerie“ zugeordnet, ist bei der nächsten Eingabe von „Klopapier“ die Kategorie schon vorausgewählt. Änderst du sie, gilt ab dann die neue. Das Gedächtnis gilt für alle Ausgaben, die du siehst – also auch für das, was andere Inhaber auf gemeinsamen Konten eingetragen haben. Beim Tippen schlägt Haushalt bekannte Artikelnamen vor.
- In Listen steht bei einer Ausgabe mit mehreren Kategorien jede Kategorie, z. B. „Lebensmittel · Haushalt › Drogerie“. In der Monatsübersicht und beim Filtern zählt jede Position zu ihrer Kategorie.
- Wie oft du einen Artikel gekauft hast und zu welchem Preis, siehst du in der [Auswertung](Übersicht-und-Auswertung#artikel).

## Kassenzettel

Unter **Kassenzettel** (aufklappen) kannst du ein Foto oder PDF des Belegs anhängen – optional.

- Ein Foto (JPG, PNG, WebP, HEIC) oder ein PDF, höchstens 15 MB. Auf dem Handy kannst du direkt die Kamera wählen.
- In der Buchungsliste zeigt **🧾** an, dass ein Kassenzettel vorhanden ist – ein Klick öffnet ihn.
- Beim Bearbeiten ersetzt eine neue Datei den bisherigen Kassenzettel; mit **Kassenzettel entfernen** löschst du ihn.
- Kassenzettel sehen nur die Inhaber des Kontos. Sie werden mit der Buchung gelöscht.

Bei **regelmäßigen** Ausgaben werden Positionen und Geschäft übernommen; einen Kassenzettel gibt es dort nicht, weil er zu einem einzelnen Einkauf gehört.

## Vorgemerkte Buchungen

Weißt du schon, dass in Zukunft etwas abgebucht wird oder eingeht – z. B. eine einmalige Steuer im nächsten Monat –, erfasse die Buchung einfach mit dem **künftigen Datum**.

- Sie zählt erst **ab ihrem Datum** zum Kontostand, zum Gesamtvermögen und zum Wert einer Anlage. Bis dahin bleibt der Kontostand unverändert.
- In allen Listen steht sie mit dem Hinweis **vorgemerkt**; die Übersicht zeigt sie im Abschnitt **Vorgemerkt**.
- In der Kontoansicht steht unter dem Kontostand, wie viele vorgemerkte Buchungen noch nicht enthalten sind. Die Prognose [Voraussichtlich am Monatsende](Konten#voraussichtlicher-stand-am-monatsende) berücksichtigt die vorgemerkten Buchungen dieses Monats.
- Die Monatsübersicht eines Monats enthält alle Buchungen dieses Monats – auch die noch vorgemerkten.

Für Beträge, die sich regelmäßig wiederholen, sind [regelmäßige Buchungen](Regelmäßige-Buchungen) besser geeignet.

## Buchung bearbeiten oder löschen

Klicke in einer Buchungsliste auf **✎**. Dort kannst du alle Werte ändern oder die Buchung **löschen**.

## Nochmal buchen

Im Bearbeiten-Formular gibt es den Link **↻ Nochmal buchen**. Er öffnet ein neues Formular mit denselben Werten (inklusive Geschäft und Artikeln, ohne Kassenzettel) und dem heutigen Datum – ideal für Buchungen, die sich unregelmäßig wiederholen.

## Buchungsliste und Filter

Unter **Buchungen** in der Navigation findest du die Buchungen eines Monats. Konto, Kategorie, Art und Geschäft sind Mehrfachauswahlen (siehe [Filtern](Bedienung#filtern)):

| Filter | Wirkung |
|--------|---------|
| Monat | welcher Monat angezeigt wird |
| Alle Monate | hebt die Monatsgrenze auf |
| Konto | nur Buchungen der gewählten Konten |
| Kategorie | nur Buchungen der gewählten Kategorien |
| Art | Einnahmen, Ausgaben und/oder Transfers |
| Geschäft | nur Ausgaben bei den gewählten Geschäften |
| Suche | sucht in Beschreibung, Notiz, Gegenseite, Geschäft und Artikeln |

## CSV-Export

**⤓ Als CSV exportieren** lädt genau die gefilterten Buchungen als CSV-Datei herunter. Die Datei öffnet sich direkt in Excel oder LibreOffice (Semikolon als Trenner, Komma als Dezimalzeichen). Spalten: Datum, Konto, Art, Kategorie / Gegenseite, Geschäft, Beschreibung, Notiz, Betrag, Artikel, Kassenzettel (ja/nein), Regelmäßig.

---

[← Kategorien](Kategorien) · [Inhalt](Handbuch) · [Transfers →](Transfers)
