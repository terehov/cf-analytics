# Metabase

## Der Grundsatz

**Metabase soll nur `mart` sehen müssen.** Alles dort ist so geschnitten, dass eine naive
Summe ein richtiges Ergebnis liefert und die Namen schon dabeistehen. Wer in `core` joinen
muss, um eine Frage zu beantworten, hat eine Lücke in `mart` gefunden — dann gehört dort
eine Sicht hin, nicht eine gespeicherte SQL-Frage in Metabase.

Der Grund ist nicht Ästhetik. Die Fallen in diesen Daten sind still: der Umsatzbericht
enthält Gesamt- und Hauptspartenzeilen in derselben Tabelle, der Wareneinsatzansatz gilt
nur für einen Zeitraum, ein Betrieb kann in mehreren Konzepten hängen. Jede davon
produziert eine plausibel aussehende falsche Zahl. In `mart` sind sie ausgeräumt.

## Einrichtung

### Schemata einschränken

Admin → Datenbanken → *Lina* → **Schemata**: nur diese synchronisieren.

```
core, manual, ampel, mart
```

Ausdrücklich **nicht**:

| Schema | Warum nicht |
|---|---|
| `part` | Enthält ausschließlich Partitionskinder. Über hundert Tabellen, die alle `artikelverkauf_tag_2023_07` heißen und nie direkt abgefragt werden — die Elterntabelle in `core` liest sie mit. |
| `raw` | Die Versicherung. JSONB-Blobs, für Auswertungen wertlos, im Umfang das Größte, was hier liegt. |
| `sync` | Betriebszustand des Importers. Was man davon sehen will, steht in `mart.sync_status` und `mart.backfill_fortschritt`. |

Ohne diese Einschränkung zeigt Metabase rund 150 Tabellen an, davon etwa 110 ohne jede
fachliche Bedeutung.

### Tabellen in `core` ausblenden

`core` bleibt synchronisiert, weil die Fremdschlüssel von dort kommen — Metabase liest sie
aus dem Katalog und bietet daraufhin von selbst den Sprung vom Artikelverkauf zum Betrieb
und zum Artikel an. Für die Suche kann man `core` trotzdem auf **„Nur in Detailansichten"**
stellen: Admin → Tabellenmetadaten → Schema `core` → Sichtbarkeit.

## Wo man anfängt

| Frage | Sicht |
|---|---|
| Round Table, Ampeln, Maßnahmenbedarf | `mart.round_table_monat` — nach `monat` filtern |
| Marken nebeneinander, Ampelverteilung | `mart.konzept_schnitt_monat` — nach `monat` filtern, Prozente sind Mediane |
| Umsatzentwicklung je Betrieb oder Marke | `mart.umsatz_tag` |
| Speisen gegen Getränke | `mart.umsatz_tag_sparte` |
| Stoßzeiten, Tagesverlauf | `mart.umsatz_stunde`, `mart.umsatz_zeitzone` |
| Artikel, Renner und Penner, Deckungsbeitrag | `mart.artikelverkauf` |
| Sortiment nach Warengruppe | `mart.deckungsbeitrag_warengruppe` |
| Einkaufspreise über die Zeit, echte Belegpreise | `mart.einkaufspreis_monat` — löst das stillgelegte `preisentwicklung_ware` ab |
| Einkaufspreise je Lieferant und **Artikelnummer** (eine umbenannte Ware bleibt eine Reihe) | `mart.einkaufspreis_artikel_monat` (seit `0157`); Listen- und Katalogpreis aus dem Warenstamm in `mart.listenpreis_aktuell` / `_aenderung` — je kg/l, nicht bezahlt. Abschnitt „Welche Preissicht wofür“ |
| Welches Rezept steckt hinter einem Kassenartikel, wie viel Umsatz trägt ein Rezept? | `mart.pos_artikel_rezept`, `mart.pos_artikel_abdeckung_betrieb` (seit `0155`) — Reichweite, kein Wareneinsatz |
| An welchen Tagen liefert ein Lieferant, mit wie viel Vorlauf? | `mart.lieferkondition_beobachtet` (seit `0156`) — **beobachtet, nicht vereinbart** |
| Zahlt **dieser Betrieb** mehr als die anderen für dieselbe Ware? | `mart.einkaufspreis_betrieb` — **nur mit `vergleichbar = true` lesen**, und auch dann mit den drei Sperren aus dem Abschnitt zu Migration `0056` |
| Konkrete Bestellungen je Betrieb, inklusive Stornos | `mart.einkauf_beleg` — eine Zeile je Bestellung, `storniert` kennzeichnet statt auszublenden |
| Ist dieser Lieferant überhaupt eingeordnet? | `mart.lieferant_freigabe_stand` — die Arbeitsliste, hier fängt man an; Sortierung nach `fn_netto` selbst setzen |
| Fremdeinkauf: Volumen je Betrieb, Monat und Lieferant | `mart.fremdeinkauf` — **immer auf genau eine `quelle` filtern**, sonst Doppelzählung |
| Inventuren und bewerteter Schwund | `mart.inventur` (je Inventur), `mart.inventur_schwund` (je Betrieb und Monat), `mart.inventurposition` (je gezählte Ware) — belastbar praktisch nur bei Wilma Wunder, siehe Migration `0044`–`0048`. Gefüllt seit dem 09.08.2026 (358 Zählungen, 81.190 Positionen) |
| Was bringen die Marketingaktionen? | `mart.aktionsumsatz_monat` — mit Anteil am Gesamtumsatz |
| Welche Aktionen gibt es, laufen sie noch? | `mart.aktion` — hinterlegte gegen tatsächliche Laufzeit |
| BWA-Kennzahlen, jüngster Stand | `mart.kennzahlen_aktuell` |
| Wer hängt bei der BWA hinterher? | `mart.bwa_rueckstand` — „nie gebucht" ist kein Rückstand |
| Stimmen die Zahlen? | `mart.pruefung_uebersicht` |
| Läuft der Import? | `mart.sync_status`, `mart.backfill_fortschritt` — seit `0116` mit `ableitungen_bis` (wann die Auswertungen frisch waren) und `nachladen_offen` (was der Backfill noch vor sich hat), seit `0130` mit `notiz` (welche Quellen stumm sind — `teilweise` allein ist seit dem 10.09.2026 der Normalfall) |
| Fehlt einem Betrieb die BWA-Brücke? | `mart.betrieb_ohne_lina_id` — Erwartung: leer |
| Ampeln über Bereiche hinweg zählen | `mart.ampel_bereich` — Langformat, eine Zeile je Bereich |
| Umsatz kumuliert, Vorjahresvergleich | `mart.umsatz_ytd` |
| Wer hat sich verschlechtert? | `mart.round_table_trend` |
| Warum steht die Ampel auf rot? | `mart.ursachen_analyse` — nur so gut wie ihre Pflege |
| Maßnahmen-Tracking | `mart.massnahme` |
| Personalkosten und Effektivität je Bereich | `mart.personalkosten` |
| Sind die Zahlen dieses Betriebs überhaupt beurteilbar? | `mart.datenstand` |
| Schwächelt der Betrieb oder seine ganze Marke? | `mart.marke_vergleich` — je Monat, Betrieb und Kennzahl mit Markenmedian, Abstand und Rang |
| Liegt es am Betrieb oder am Standort? | `mart.stadt_vergleich` — dasselbe, aber gegen die Nachbarbetriebe am Ort |
| Wer steht mit wem in einer Stadt? | `mart.nachbarschaft` — die einzige belastbare Stadtangabe |
| Die Stadt als eine Zeile | `mart.stadt_schnitt_monat` — Gegenstück zu `konzept_schnitt_monat`, nur Orte mit mehr als einem laufenden Betrieb |
| Wer fehlt im Stadtvergleich? | `mart.nachbarschaft_fehlend` — Erwartung: für Betriebe mit Umsatz leer |

Jede dieser Sichten trägt einen Tabellenkommentar; Metabase zeigt ihn als Beschreibung an.
Dort steht auch, was man mit ihr **nicht** tun soll.

> **Seit dem 13.09.2026: keine neue `mart`-Sicht ohne Körnung.** Der Kommentar muss
> ausschreiben, wovon die Sicht eine Zeile führt — „eine Zeile je Betrieb und Monat". Der
> Grund ist gemessen: von 188 Kommentaren trugen 114 ein Warnwort, aber nur **23** ihre
> Körnung. Genau die braucht aber jeder, der summiert, zuerst: `mart.umsatz_tag` darf man
> summieren, `mart.umsatz_tag_sparte` nur je Sparte, `mart.round_table_monat` gar nicht.
>
> Gepflegt wird sie in `mcp.sicht.koernung`; `mcp.koernung_in_kommentare()` hängt sie an den
> Tabellenkommentar an, damit Metabase und Postico sie ebenfalls zeigen. Fehlende stehen in
> `mcp.koernung_fehlend`. Siehe `docs/datenmodell.md`, Schema `mcp`.

**Eine Ausnahme, gefunden am 12.08.2026:** der Tabellenkommentar von
`mart.einkaufspreis_betrieb` (Migration `0056`) beschreibt an drei Stellen eine andere Sicht
als die gebaute — Preisbasis, Bezugsgröße von `mehrkosten`, Bedeutung von `preis`. Wer die
Metabase-Beschreibung dieser einen Sicht gegen die Zahl hält, bekommt einen Widerspruch. Was
gilt, steht unten im Abschnitt zu `0056`.

> **Die Spalte `stadt` ist überall NULL.** Sie läuft durch `mart.umsatz_ytd`,
> `mart.round_table_monat`, `mart.ampel_bereich` und ein Dutzend weiterer Sichten, kommt aus
> `core.betrieb.stadt` und ist dort bei **allen 141** Betrieben leer — LINA liefert für
> Betriebe keine Adresse (nachgemessen 26.07.2026, erneut 10.08.2026). Wer danach gruppiert,
> bekommt keine Fehlermeldung, sondern **eine** Gruppe mit allen Betrieben darin. Die
> gepflegte Stadt steht in `mart.nachbarschaft.ort`, gespeist aus `manual.betrieb_standort`.
> Seit Migration `0049` tragen die beiden verlockendsten dieser Spalten einen
> Spaltenkommentar, der das sagt.

## Die Dashboards

Angelegt und gepflegt werden sie aus dem Repository, nicht in der Oberfläche — siehe
`metabase/` und den Abschnitt weiter unten. Drei Sammlungen:

### Drill-Down — hier fängt man an

Eine Kette, in der jeder Klick eine Ebene tiefer führt und den Filter mitnimmt.

| Ebene | Dashboard | Was man sieht | Klick führt zu |
|---|---|---|---|
| ① | **Marken** | Eine Zeile je Marke, alle Metriken, Ampeln gezählt | ② mit gesetzter Marke |
| ② | **Filialen** | Alle Betriebe der Marke über sämtliche Metriken | ③ mit gesetztem Betrieb |
| ③ | **Betrieb** | Das Betriebsblatt: Kennzahlen, Verlauf, Struktur, Personal, Ware, BWA, Einkauf & Inventur, Maßnahmen, Datenstand | das jeweilige Fach-Dashboard |
| ④ | **Zeiträume vergleichen** | Zwei frei wählbare Zeiträume nebeneinander | ③ |
| ⑤ | **Standorte vergleichen** | Mehrere Betriebe über alle Metriken, Verlauf, Tagesprofil, Spartenmix | ③ |

Auf ① sind die Prozentwerte **Mediane**, und die Ampeln werden **gezählt statt gemittelt** —
der Mittelwert zweier Ampeln ist keine Ampel. Der Rückweg ist immer, den Filter oben zu
löschen.

### Round Table — die Excel-Ablösung

`JULI_Round_Table_Ampelsystem.xlsx`, Blatt für Blatt:

| Excel-Blatt | Dashboard |
|---|---|
| `00_Dashboard`, `Eingabe` | Round Table — Übersicht |
| `Trend_2Monate`, `Ampelhistorie` | Round Table — Trend und Ampelhistorie |
| `Ursachenanalyse`, `Massnahmen` | Round Table — Ursachen und Maßnahmen |
| `Regeln` (die offene Schwellenfrage) | Round Table — Regelwerk-Vergleich |

Zwei Dinge sind bewusst **anders** als im Excel:

* Es gibt eine Kachel **„Ohne Urteil"**. Im Excel fiel ein Betrieb ohne BWA unsichtbar unter
  den Tisch und sah aus wie ein Betrieb ohne Befund. Am 26.07.2026 waren das 72 von 141.
* Das Blatt `Ampelhistorie` entfällt ersatzlos. Dort musste man zum Monatsabschluss „Werte
  kopieren und als Werte einfügen"; im Postgres ist die Historie ohne Zutun da.

Die bekannten Excel-Fehler (`#REF!`, der Zeilenversatz in `K6`) sind damit gegenstandslos.

Dazu zwei Seiten, die im Excel keine Entsprechung haben, weil es für 22 Betriebe einer
Marke gebaut war:

| Ebene | Dashboard | Die Frage dahinter |
|---|---|---|
| ⑥ | **Portfolio und Potenzial** | Wo steckt der Umsatz, wovon hängt die Gruppe ab, was kostet der Abstand zum Mittelfeld |
| ⑦ | **Muster im Geschäft** | Wochenrhythmus, Stabilität, und ob Umsatzveränderung von Gästen oder vom Bon kommt |

### Betrieb — die Fachberichte

Umsatz-Entwicklung, Umsatz-Struktur, Personal, Warenwirtschaft, BWA — und
**Datenqualität und Import**, die Seite, die man aufmacht, bevor man einer anderen glaubt.

Dazu **Fremdeinkauf — wer liefert, obwohl er nicht darf** (`db_fremdeinkauf`, seit
12.08.2026). Eigene Seite und kein Reiter auf *Einkauf*, weil die Datenbasis eine andere
ist: *Einkauf* steht auf FoodNotify-Bestellungen, der Fremdeinkauf auf dem **Belegarchiv**.
Genau darin liegt der Punkt — wer bei einem nicht freigegebenen Lieferanten kauft,
bestellt ihn nicht über das Bestellsystem des Konzerns. Verlinkt ist sie von *Einkauf* und
vom Reiter *Einkauf & Inventur* des Betriebsblatts, jeweils über die Kachel
`fe_kachel_verweis`.

Drei Regeln gelten dort für jede Karte, und jede hat einen Anlass
(`docs/befunde-datenlage.md`, 12.08.2026):

* **Nie über `quelle` summieren.** Dieselbe Rechnung steht in FoodNotify *und* im
  Belegarchiv. Tabellen tragen die Spalte und gruppieren danach; Kacheln und Diagramme
  legen die Quelle fest, weil sie keine Spalte dafür haben.
* **Immer `wareneinkauf IS TRUE`.** Das Belegarchiv führt alle Eingangsrechnungen. Ohne den
  Filter zählen Strom, Leasing, Finanzamt und Kartengebühren als Fremdeinkauf — gemessen
  29,8 von 126,6 Mio EUR.
* **`wareneinkauf IS NULL` ist kein Befund, sondern die Arbeitsliste** und steht auf einer
  eigenen Karte. 44 Mio EUR auf 8.292 Namen unsichtbar zu lassen, wäre eine stille Kürzung
  — und die Zahl oben sähe nach einem Ergebnis aus statt nach einer Untergrenze.

Die Kachel `fe_kachel_verweis` trägt bewusst **keinen** Markenfilter: `db_einkauf` filtert
nach dem FoodNotify-Mandanten, `db_fremdeinkauf` nach dem Round-Table-Konzept. Beide Filter
heissen `marke`, und verdrahtet wird nach Namen — eine Karte mit `marke` stünde auf
*Einkauf* dauerhaft leer, ohne Fehlermeldung.

## Drei Zahlen, die man vor der ersten Auswertung kennen sollte

Am 26.07.2026 nachgemessen. Sie ändern, wie jede andere Zahl zu lesen ist.

**Nur 62 der 141 geführten Betriebe machen überhaupt Umsatz.** Die übrigen 79 liefern
206 Tage lang Umsatzberichte über 0 €. Das ist *keine* Datenlücke — die Berichte kommen an
und sind leer. Beteiligungsgesellschaften, geschlossene Betriebe, Testeinträge. Jeder
Mittelwert über „alle Betriebe" ist damit um mehr als die Hälfte verdünnt; die Arbeitsliste
steht auf ⑥ unter „Karteileichen".

**70 % des Umsatzes kommen aus dem stärksten Fünftel.** Ein Prozentpunkt bei einem großen
Betrieb wiegt mehr als eine ganze Sanierung im langen Schwanz. Das gehört in jede Priorisierung.

**Die Personalquote reicht von 0 % bis 1132 %.** Der Extremwert ist „Enchilada Bremen" —
1109 % bei 0 € Umsatz, also eine Division durch fast nichts. Deshalb rechnen alle
Markenschnitte hier mit **Medianen**, nie mit Mittelwerten.

## Wenn eine Visualisierung nicht passt

Die Regeln, nach denen die Diagrammtypen hier gewählt sind — sie haben alle einen Anlass:

* **Keine zwei Y-Achsen.** Euro und Prozent in einem Bild lassen sich beliebig
  gegeneinander verschieben und erfinden eine Beziehung, die in den Daten nicht steht.
  „Umsatz je Monat" und „Veränderung zum Vorjahr" sind deshalb zwei Karten.
* **Balkendiagramme sind gekappt.** 69 Betriebe nebeneinander ergeben einen Balkenwald mit
  überlappenden Namen. Diagramme zeigen die Top 20, die vollständige Reihe steht in einer
  Tabelle daneben — nicht statt ihrer.
* **Lange Namen laufen waagerecht** (`row` statt `bar`). Betriebsnamen wie „Alte Post Aachen
  Gaststättenbetriebs GmbH" sind senkrecht nicht lesbar.
* **Ab etwa sieben Klassen eine Tabelle.** Benachbarte Farbklassen verwischen, und 69 Zeilen
  liest man ohnehin, statt sie zu überfliegen.
* **Ampeln werden gezählt, nicht gemittelt.** Der Mittelwert zweier Ampeln ist keine Ampel.

## Dashboards ändern

Nicht in der Oberfläche, sondern im Repository:

```text
metabase/
  gemeinsam.ts          Monats- und Zeitraum-Ausdrücke, die sich alle Karten teilen
  karten-drilldown.ts   Ebenen ① bis ⑤
  karten-round-table.ts die Excel-Ablösung
  karten-fach.ts        Umsatz, Struktur, Personal, Ware, BWA, Datenqualität
  karten-fremdeinkauf.ts Fremdeinkauf und Preisvergleich zwischen den Betrieben
  dashboards.ts         Anordnung im 24-Spalten-Raster und das Klickverhalten
  uebernehmen.ts        trägt alles nach Metabase ein
```

```bash
bun run metabase/uebernehmen.ts
```

> ⚠️ **Das ist kein Trockenlauf.** Mit `METABASE_USER` und `METABASE_PASSWORD` in der
> Umgebung — so steht es in `.env` — meldet sich das Skript selbst an und schreibt sofort
> gegen `METABASE_URL`, die Produktivinstanz. Ohne die beiden Variablen fällt es auf den
> älteren Weg zurück und startet einen Server auf `:8899`, den man im Browser öffnet und wo
> man „Übernehmen" klickt. Wer nur die Definitionen prüfen will, nimmt
> `bun test metabase/karten.test.ts` — der fasst Metabase nicht an.

Ein zweiter Lauf legt **nichts doppelt an**: jede Karte trägt ihren Schlüssel als
`[key:...]` in der Beschreibung, und danach wird zuerst gesucht. Wer eine Karte in der
Oberfläche umbenennt, verliert sie deshalb nicht — wer sie dort *inhaltlich* ändert, dessen
Änderung wird beim nächsten Lauf überschrieben. Aus derselben Idempotenz folgt, dass ein
abgebrochener Lauf nichts kaputt macht: der nächste stellt alles wieder her.

Der Umweg über `:8899` hat einen Grund: Metabase schickt `connect-src 'self'`, seine eigene
Seite darf also nichts von außen holen. Der Server unter `:8899` liefert deshalb die Seite
*und* reicht `/api/*` an Metabase weiter; die Anmeldung kommt vom Browser selbst, weil
Cookies je Host und nicht je Port gelten. Es entsteht kein zusätzlicher Schlüssel.

**Beim Umzug nach Hetzner:** `site-url` in Metabase auf die künftige Domain setzen (Admin →
Allgemein). Sie bestimmt, wohin Drill-Down-Klicks und Links in Abo-Mails zeigen; steht sie
falsch, führt jeder Klick ins Leere. Aktuell: `http://localhost:3000`.

## Was Metabase nicht kann, und was stattdessen da ist

**Tabellenwertige Funktionen.** `mart.round_table(monat, regelwerk)` lässt sich im
Abfrage-Editor nicht auswählen — dafür bräuchte es jedes Mal eine SQL-Frage mit Parameter.
Deshalb gibt es `mart.round_table_monat` als Sicht über alle Monate, fertig bewertet mit
dem Standardregelwerk. Die Funktion bleibt für den Fall, dass jemand die
betriebsindividuellen LINA-Schwellen braucht; den Unterschied zeigt
`mart.round_table_vergleich()`.

Wer das Regelwerk in Metabase umschaltbar haben will, baut eine SQL-Frage mit einem
Feldfilter auf `mart.regelwerk` — die Sicht existiert genau dafür.

**Beziehungen über Sichten.** Metabase erkennt Fremdschlüssel nur zwischen Tabellen, nicht
zwischen Views. Das ist der Grund, warum die `mart`-Sichten die Namen selbst mitbringen,
statt Schlüssel zum Weiterjoinen anzubieten.

## Fallen, die in `mart` bereits ausgeräumt sind

Der Vollständigkeit halber, falls doch jemand direkt auf `core` geht:

* **`core.umsatzbericht_tag`** enthält Gesamtwerte (`hauptsparte_key IS NULL`) **und**
  Hauptspartenwerte. Eine Summe über alles ergibt den doppelten Umsatz.
* **`core.artikel`** ist der Verkaufskatalog, **`core.artikelverkauf_tag`** sind die
  Verkäufe. Die ähnlichen Namen stehen im Tabellenverzeichnis direkt untereinander.
* **`core.artikel.fixer_we`** ist der **heutige** Wareneinsatzansatz. Für einen vergangenen
  Monat gilt `core.artikel_stand_zeitraum`.
* **`core.betrieb_konzept`** ist n:m. Ein Markenschnitt darüber zählt mehrfach zugeordnete
  Betriebe mehrfach. Dafür ist `mart.konzept_zuordnung.hauptkonzept` da.
* **`core.kennzahlen_monat`** ist append-only mit `abgerufen_am` im Schlüssel. Ohne
  `DISTINCT ON` bekommt man jede Nachbuchung als eigene Zeile. Fertig:
  `mart.kennzahlen_aktuell`.

## Wer eine `mart`-Sicht ergänzt

Vier Regeln, und alle vier haben einen konkreten Fehler als Anlass.

**1. Auf `mart.round_table_basis` aufsetzen, nicht die BWA-Logik neu ableiten.**
Die Sicht liefert eine Zeile je aktivem Betrieb und Monat mit allen Rohgrößen — Umsatz,
Vorjahr, Veränderung, die drei BWA-Quoten, Bewertung, OM-Score — und dazu `bwa_monat`, aus
welchem Monat die BWA-Werte stammen. `mart.round_table_monat` und `mart.round_table()`
setzen bereits darauf auf; alles Weitere (Ampeln im Langformat, Trend, YTD) gehört ebenfalls
dorthin. Sonst liegt dieselbe Regel an fünf Stellen und zerfällt bei der ersten Korrektur.

**2. „Gebucht" heißt: irgendein Wert ungleich null.**
`getKennzahlen` liefert immer das ganze Jahr, ungebuchte Monate als `0,00` — nicht als
`NULL`. Wer `mart.kennzahlen_aktuell` direkt joint und nur auf `IS NOT NULL` filtert, holt
sich diese Monate zurück, und weil sie die jüngsten sind, gewinnen sie. 0 % Personalkosten
ist „niedriger ist besser" und damit grün. Gemessen am 26.07.2026: September bis Dezember
standen für alle 131 Betriebe auf grün. Die Bedingung lautet:

```sql
HAVING count(*) FILTER (WHERE wert_absolut IS NOT NULL AND wert_absolut <> 0) > 0
```

**3. Keine Zukunftsmonate herausfiltern — sie entstehen gar nicht mehr.**
Aus demselben Grund enthielt `mart.round_table_monat` Zeilen für August bis Dezember 2026.
Seit dem 26.07.2026 leitet die Sicht ihre Monatsliste aus POS-Umsatz und *gebuchten*
BWA-Monaten ab. Ein `WHERE monat <= current_date` im Dashboard ist damit überflüssig — und
wäre in einer wiederhergestellten Datenbank ohnehin sofort falsch.

**4. `mart.kennzahlen_aktuell` führt Euro und Prozent zusammen.**
Beide Spalten sind gefüllt. Bis zum 26.07.2026 war das nicht so: die Sicht behielt per
`DISTINCT ON` nur die später geholte der beiden Zeilen und warf die andere Wertspalte weg.
Wer gegen den alten Stand gebaut hat, rechnet jetzt mit anderen Zahlen.

**5. Ein Zeitfilter muss auf der Spalte liegen, die partitioniert ist — nicht in einer
Unterabfrage.** Am 01.08.2026 stand in der Karte „Deckungsbeitrag je Warengruppe":

```sql
WHERE d.monat IN (SELECT DISTINCT monat FROM mart.artikelverkauf WHERE {{zeitraum}})
```

Rechnerisch richtig, und trotzdem der Grund für einen Abbruch nach zwei Minuten: der Zeitraum
wirkt nur in der **inneren** Abfrage. Die äußere Sicht aggregiert vorher die gesamte Historie
und filtert erst danach — 111 Partitionsscans statt der drei gebrauchten. Wer einen Zeitraum
setzt, muss ihn auf `geschaeftstag` der Basissicht legen. Ausführlich in `fehlerkatalog.md`.

**6. Karten lesen nur `mart`, `manual` und `ampel`.** Der MCP-Zugang führt jede Karte als
Bericht aus, als `mcp_leser`, und der sieht nichts anderes. Eine Karte auf `core` oder `sync` läuft
in Metabase und scheitert im Chat — am 04.11.2026 waren es 13 (`fehlerkatalog.md`). Braucht eine
Karte etwas aus `core`, bekommt sie eine schlanke `mart`-Sicht (reine Projektion, keine Joins: so
bleibt das Tempo). `metabase/karten_schema.test.ts` prüft es.

Neue Sichten kommen in eine **neue** Migrationsdatei. ~~`0001` bis `0006` sind angewendet und
werden nicht mehr geändert;~~ der Stand steht in `public.schema_migration`.
(Nachgemessen am 12.08.2026: angewendet sind ~~**58 Dateien bis einschließlich
`0055_lieferantenfreigabe.sql`**~~. Die Regel gilt unverändert, nur die Nummern sind
weitergelaufen — angewendet heißt eingefroren, gleich welche Nummer.)
Erneut nachgemessen am 12.08.2026, 12:29 Uhr: **59 Dateien bis einschließlich
`0056_einkaufspreis_betriebsvergleich.sql`**.

## Tempo

`mart.artikelverkauf` liegt bei rund 20 Millionen Zeilen im Jahr — Stand 01.08.2026 sind es
**27,5 Millionen Zeilen in 108 Monatspartitionen ab Januar 2018, 3,8 GB.** Die Tabelle
darunter ist monatlich partitioniert — **wer nach `geschaeftstag` filtert, liest nur die
betroffenen Monate.** Ohne Zeitfilter wird die ganze Historie gelesen. Beim Anlegen einer
Frage auf dieser Sicht also zuerst den Zeitraum setzen, dann gruppieren.

Für alles andere ist die Datenmenge unkritisch: der Umsatzbericht sind ~150.000 Zeilen im
Jahr, die BWA ~8.000.

### Die eine materialisierte Sicht

`mart.deckungsbeitrag_warengruppe` ist seit dem 01.08.2026 **materialisiert** — als bislang
einziges der `mart`-Objekte. Sie aggregiert die 27,5 Millionen Zeilen auf rund 174.000, und
das Ergebnis ändert sich genau einmal je Importlauf; als reine Sicht wurde es bei jedem
Kartenaufruf neu gerechnet.

Zwei Dinge folgen daraus:

* **Die Zahlen sind so alt wie der letzte Refresh.** Der läuft im Nachlauf jedes Sync-Laufs
  (`src/sync/deckungsbeitrag.ts`). Wie alt genau, steht in `mart.deckungsbeitrag_stand` —
  diese Frage soll beantwortbar sein, ohne jemanden zu fragen.
* **Wer auf ein großes Aggregat aus `artikelverkauf` stößt, das keinen Zeitfilter haben
  kann, setzt darauf auf statt auf die Rohsicht.** Der Musterfall war
  `mart.pruefung_wareneinsatz`: keine Zeitraumfilterung möglich, also nie Pruning — über
  die materialisierte Sicht fiel sie von 61,7 s auf 0,04 s bei identischem Ergebnis.
  (Die Sicht selbst ist seit Migration `0029` stillgelegt, aus fachlichen Gründen; das
  Muster gilt unverändert.)

Von Hand auffrischen:

```sql
REFRESH MATERIALIZED VIEW CONCURRENTLY mart.deckungsbeitrag_warengruppe;
```

`CONCURRENTLY`, damit niemand währenddessen vor einem sperrenden Dashboard sitzt. Der dafür
nötige eindeutige Index liegt in Migration `0027`. Ein Refresh dauert rund 145 Sekunden.

## Berechtigungen

`manual` ist das einzige Schema, in das geschrieben wird — Maßnahmen, OM-Einschätzungen,
Ursachen. Metabase kann das nicht; v1 läuft über CSV-Upload, später über eine kleine
Eingabemaske. Der Metabase-Datenbankbenutzer braucht deshalb nur Lesezugriff.

---

## Kalender, Marktindex, Vergleichstag, Zeitfenster (Migrationen 0051 und 0052, 11.08.2026)

Vier Sichten für vier Kennzahlenbereiche der Round-Table-Map, die als „nicht angebunden"
galten. Alle vier waren offene Daten oder vorhandene Rohdaten, keine Anfragen.

| Sicht | Beantwortet | Falle |
|---|---|---|
| `mart.betrieb_kalender` | Feiertag und Schulferien **im Bundesland des Betriebs**, je Tag | Nur Betriebe mit gepflegter PLZ — am 11.08.2026 sind das 60 von 141 |
| `mart.vergleichstag` | Kapitel 7.1: jeder Tag gegen die letzten vier gleichen Wochentage ohne Feiertag | Rechnet je Zeile vier Nachbartage nach — **immer auf Betrieb oder Zeitraum filtern** |
| `mart.markt_vergleich` | Kapitel 1.1 / 9.2: eigenes Wachstum gegen den Gastronomiemarkt | `delta_pp` vergleicht gegen die **nominale** Reihe. Real steht daneben und dreht das Vorzeichen |
| `mart.umsatz_zeitfenster` | Umsatz je selbst geschnittenem Zeitfenster, ab 2018 | **Nicht** gegen `core.zeitzonenbericht_zone` halten: LINAs Zonen brechen auf halben Stunden |

Dazu zwei Arbeitslisten mit derselben Aufgabe wie `mart.nachbarschaft_fehlend` — eine
unvollständige Auswertung, die sich als vollständig ausgibt, ist schlimmer als keine:

* **`mart.kalender_fehlend`** — Betriebe mit Umsatz im laufenden Jahr, für die kein
  Bundesland ableitbar ist. Am 11.08.2026 neun, angeführt vom umsatzstärksten Betrieb der Gruppe.
* **`mart.zeitfenster_pruefung`** — Stunden, die in keinem oder in mehreren Fenstern liegen.
  Erwartung: leer. Eine Fensterdefinition mit Loch summiert sich plausibel falsch.

**Warum real und nominal beide geführt werden.** Die Entscheidung steht aus, und sie dreht
das Ergebnis um: Mai 2026 gegen Mai 2018 ist nominal +19,4 %, real −20,2 %. Unsere Umsätze sind
nominal; wer sie gegen die reale Reihe hält, misst die Inflation mit und nennt sie Wachstum.

**Warum `ferien_abweichung` in `mart.vergleichstag` steht und nicht bereinigt wird.** Ein
Samstag in den Sommerferien gegen vier Samstage in der Schulzeit ist ein schlechter
Vergleich. Ob er verworfen wird, entscheidet der Fachbereich — wer stillschweigend
bereinigt, verliert genau die Fälle, in denen die Ferien die Erklärung sind.

---

## Lieferantenfreigabe und Fremdeinkauf (Migration 0055, 12.08.2026)

Die Erhebung „GFGH Q2 2026.xlsx" kam fast leer zurück — nachgemessen am 12.08.2026: **607 von
6.952 Preiszellen gefüllt (8,7 %)**, bei 44 der 88 Betriebsspalten stand überhaupt nichts. Statt
nachzufordern wird der Fremdeinkauf aus den Rechnungen abgeleitet; die beiden Sichten sind das
Ergebnis. Warum es drei Zustände sind und nicht zwei, und warum der Getränkefachgroßhändler je
Betrieb gepflegt wird und nicht konzernweit, steht in `entscheidungen.md`; die Tabellen dahinter
stehen in `datenmodell.md`.

| Sicht | Beantwortet | Falle |
|---|---|---|
| `mart.lieferant_freigabe_stand` | Eine Zeile je Lieferanten-Dachname: eingeordnet oder nicht, Volumen beider Quellen nebeneinander, letzter Beleg | Kennt weder `betrieb_status` noch `operativ` und hat kein `ORDER BY` |
| `mart.fremdeinkauf` | Volumen je Betrieb, Monat und Lieferant, mit der Einordnung daneben | Die Spalte `quelle` darf nicht weggruppiert werden |

**Angefangen wird mit `mart.lieferant_freigabe_stand`, nicht mit `mart.fremdeinkauf`.** Die
Volumensicht ist nur so gut wie die Pflegeliste dahinter: solange ein Lieferant nicht eingeordnet
ist, landet sein Umsatz in der Restgruppe, und die Restgruppe ist heute die Mehrheit —
nachgemessen am 12.08.2026 sind **112 von 119 Dachnamen** „nicht eingeordnet". Die Arbeitsliste
sagt, wie belastbar eine Fremdeinkauf-Karte gerade wäre. Erst abarbeiten, dann auswerten.

### Zwei Sätze, die vor jeder Karte stehen

**Die Spalte `quelle` darf nicht weggruppiert werden.** `foodnotify` und `belegarchiv` zeigen
dieselbe Rechnung, sobald sie über FoodNotify bestellt und in LINA gebucht wurde; addiert ergibt
das den doppelten Einkauf. Jede Karte filtert deshalb auf **genau eine** Quelle. Dieselbe Regel
in der Arbeitsliste: `fn_netto` und `beleg_netto` stehen nebeneinander, damit ihr Abstand sichtbar
wird, und werden nie summiert. Heute ist die Falle unsichtbar — nachgemessen am 12.08.2026 hat
`quelle = 'belegarchiv'` **0 Zeilen**, weil `core.buchungsbeleg` noch leer ist. Sie schlägt mit
dem ersten Belegarchiv-Abzug zu, und der startet beim nächsten Sync-Lauf von selbst. Wer bis dahin
ohne Quellenfilter baut, merkt den Bruch nicht an einem Fehler, sondern an einer Zahl, die sich
über Nacht verdoppelt.

**„nicht eingeordnet" ist kein Fremdeinkauf, sondern die Arbeitsliste.** Der Wert heißt: über
diesen Lieferanten hat noch niemand entschieden. Nachgemessen am 12.08.2026 in
`mart.fremdeinkauf`: 6.517.388 EUR über die ganze Historie, in den letzten zwölf Monaten
1.116.877 EUR bei 33 Betrieben und 71 Lieferanten. Darin stehen Brauereien mit Liefervertrag —
Dinkelacker Stuttgart, Höpfner Karlsruhe, Auerbräu Rosenheim — und rund ein Dutzend Winzer. Eine
Karte, die diese Gruppe „Fremdeinkauf" nennt, meldet über hundert Firmen als Befund und ist am
Tag nach der ersten Pflegerunde eine andere Karte. Fremdeinkauf ist allein
`einordnung = 'nicht freigegeben'`.

### Fallen dieser beiden Sichten

| Falle | Nachgemessen am 12.08.2026 | Was man tut |
|---|---|---|
| `einordnung = 'nicht freigegeben'` heißt im Tabellenkommentar „die Verdachtsliste" | **0 von 9.078** Zeilen tragen den Wert, über die gesamte Historie | Eine Karte darauf ist heute dauerhaft leer und sieht aus wie „kein Befund". Der Verdacht kommt vorerst aus der Arbeitsliste |
| `mart.lieferant_freigabe_stand` hat kein `ORDER BY`, obwohl ihr Kommentar „absteigend lesen" sagt | — | Sortierung in der Karte selbst setzen, nach `fn_netto` |
| Dieselbe Sicht trägt weder `betrieb_status` noch `operativ` und zählt geschlossene und verwaltende Betriebe mit | 3.385.426 EUR = **9,7 %** des Volumens stammen aus nicht operativen Betrieben | Alles, was auf laufende Betriebe zielt, aus `mart.fremdeinkauf` bauen — die trägt beide Spalten |
| Die beiden Sichten nennen für denselben Bestand verschiedene Summen: die Arbeitsliste zählt Kostenstellen ohne Betrieb mit, `mart.fremdeinkauf` filtert sie weg | `sum(fn_netto)` **35.894.104 EUR** gegen **34.766.971 EUR**, Differenz 1.127.133 EUR aus 25 Kostenstellen ohne `betrieb_key` | Beide Zahlen sind für ihre Frage richtig. Nicht nebeneinander auf ein Dashboard, ohne den Unterschied dazuzuschreiben |
| `gfgh_des_betriebs` verspricht den Getränkefachgroßhändler des Betriebs | in **9.078 von 9.078** Zeilen NULL | In der Tabellenmetadaten-Ansicht ausblenden, bis sie trägt |
| `warengruppe` bleibt in den Fremdeinkaufzeilen NULL | — | Ein Filter `warengruppe = 'getraenke'` verliert genau die Getränke-Fremdeinkaufzeilen. Stattdessen über `lieferant` filtern |

**`quelle = 'foodnotify'` ist keine Vollerhebung, und der Nenner „141" führt in die Irre.**
Nachgemessen am 12.08.2026: FoodNotify-Bestellungen der letzten zwölf Monate gibt es für 51
Betriebe. Von den 141 geführten sind aber nur **57 operativ** — der Rest ist geschlossen,
verwaltend, ohne Geschäft, inaktiv oder Test. Von den 57 haben **43** FoodNotify und **14 nicht**,
und diese 14 stehen für **30,0 % des operativen Umsatzes** (33.530.901 EUR von 111,9 Mio EUR);
zehn davon sind „Deutsche Konzepte". Der blinde Fleck ist also fast eine ganze Marke und kein
Streuverlust: eine Lieferantenkonzentration aus FoodNotify ist die Konzentration der 43. Die
Aufschlüsselung nach Status und Umsatz steht in `befunde-datenlage.md`.

---

## Einkaufspreis im Betriebsvergleich (Migration 0056, 12.08.2026)

Die andere Hälfte derselben Erhebung. „GFGH Q2 2026.xlsx" wollte je Betrieb und Produkt einen
Preis und daneben Durchschnitt, Höchst- und Tiefstpreis; zurück kamen 8,7 %. Die Zahlen stehen
längst in FoodNotify, nur ohne die Achse, nach der gefragt war: `mart.einkaufspreis_monat`
(`0041`) gruppiert nach Ware, Marke, Einheit und Monat — **ohne Betrieb und ohne Lieferant**.
`mart.einkaufspreis_betrieb` ergänzt genau diese Achse.

Eine Zeile je Ware, Gebinde, Betrieb, Lieferant, Monat **und Bereich** (`bar` / `kueche`). Der
Bereich steht nicht im Tabellenkommentar und ist der Grund für die erste der drei Sperren weiter
unten. Nachgemessen am 12.08.2026 im Fenster `monat >= '2026-04-01'`: 35.587 Zeilen, 2.896 Waren,
49 Betriebe, 4.512.053 EUR Ausgaben; über die ganze Historie 230.350 Zeilen. `betrieb_status`
und `operativ` sind da, gefiltert wird nicht (Falle 12) — geschlossene Betriebe behalten ihre Zeile
und bekommen ihre Abweichung, bilden den Maßstab aber nicht mit.

### Welche der beiden Preissichten — und warum sie verschiedene Zahlen nennen

| Frage | Sicht | Preisbasis |
|---|---|---|
| Was kostet diese Ware im Konzern, wie läuft der Preis über die Zeit? | `mart.einkaufspreis_monat` | Gebindepreis, `summe_preis / menge` |
| Zahlt **dieser Betrieb** mehr als die anderen für dieselbe Ware? | `mart.einkaufspreis_betrieb` | Preis je Basiseinheit, `summe_preis / gesamt_menge` |

Über die Zeit ist der Gebindepreis richtig: derselbe Besteller bucht dieselbe Einheit. Über
Betriebe hinweg nicht — der eine Betrieb bucht den Karton als `menge = 1`, der andere sechs Flaschen
als `menge = 6`. Gleiche Ware, gleiches Geld, Faktor 6.

> Seit `0157` (19.11.2026) gibt es zwei weitere Preissichten — bezahlte Preise je Lieferanten-Artikelnummer
> und den Listenpreis aus dem Warenstamm. Welche wofür: Abschnitt „Welche Preissicht wofür" (Migration `0157`).

**Die beiden Sichten nennen deshalb für dieselbe Ware verschiedene Preise, und das ist kein
Fehler, sondern die Preisbasis.** Nachgemessen am 12.08.2026: von 7.742 eindeutigen
Ware/Einheit/Monat-Zellen weichen **274 (3,5 %)** voneinander ab, im Extremfall um 47.432 EUR.
Nicht nebeneinander auf ein Dashboard, ohne den Unterschied dazuzuschreiben.

Und die Wahl ist schwächer belegt, als der Migrationskopf sagt. Er nennt 979 Waren, über Faktor 3
streuen 119 beim Gebindepreis gegen 67 beim Basispreis. Nachgemessen über die Grundgesamtheit,
die die Sicht tatsächlich verwendet (2.182 Waren mit mindestens vier Betrieben, ohne Zeitfilter):
**286 gegen 337** — dort ist die Basiseinheit nach dem eigenen Maßstab die schlechtere Wahl. Die
Richtung hält nur im jungen `bar`-Bestand.

### Immer auf `vergleichbar` filtern

**Ohne `WHERE vergleichbar` stehen Mengenartefakte als Preisbefunde da.** Die Spalte ist `false`,
solange weniger als drei operative Betriebe dieselbe Ware im selben Monat gekauft haben, oder
solange die Betriebe verschiedene Gebindegrößen buchen. Im Fenster ab April 2026 tragen 24.682 von
35.587 Zeilen `true`: 7.944 fallen an der Drei-Betriebe-Schwelle, 3.144 an `gebinde_uneinheitlich`,
42 an `einheit_verdaechtig`. In allen anderen Zeilen sind `abweichung_pct` und `mehrkosten` NULL,
die Zeile selbst bleibt stehen.

Zwei Nebenbedingungen:

* **Auf `vergleichbar` filtern, nicht auf die Einzelkennzeichen.** `einheit_verdaechtig` ist
  nicht `false`, sondern **NULL**, wo kein Betrieb operativ ist — 3.676 Zeilen der Sicht. Ein
  `WHERE NOT einheit_verdaechtig` verliert sie still; `WHERE vergleichbar` nicht.
* **`mehrkosten` über Betriebe *und* Waren summiert ist kein Einsparpotenzial.** Der Median
  verschiebt sich, sobald jemand günstiger einkauft. Steht so auch im Tabellenkommentar.

### Was `vergleichbar = true` heute trotzdem durchlässt

Drei gemessene Lücken, alle am 12.08.2026 im Fenster ab April 2026. Sie sind der Grund, warum
eine Karte auf dieser Sicht heute noch eine eigene Sperre in der Abfrage braucht.

**1. Der Maßstab zählt Zeilen, nicht Betriebe.** `bereich` gehört zum Korn, `betriebe_operativ`
zählt aber mit `count(*)` darüber. Ein Betrieb, der dieselbe Ware über `bar` **und** `kueche` bucht,
geht zweimal ein. 1.525 Betrieb-Zellen sind so gespalten, 1.077 von 9.519 Gruppen zählen zu hoch,
und **50 Gruppen erreichen die Drei-Betriebe-Schwelle ausschließlich durch die Doppelzählung** —
162 Zeilen, davon **156 mit `vergleichbar = true`** und einer Abweichung, die es nach der
dokumentierten Regel nicht geben dürfte. Gegenprobe in der Karte: `count(DISTINCT betrieb_key)`
je Ware/Einheit/Monat.

**2. `einheit_verdaechtig` prüft nur die teure Richtung.** Geprüft wird, ob
`preis / konzern_median` ein glattes Vielfaches ≥ 2 ist; der Spiegelfall — der Betrieb zählt Liter
statt Kartons, also `konzern_median / preis` ganzzahlig — wird nie angesehen. 79 Zeilen, **66
davon `vergleichbar = true`**, Abweichungen bis **−90,0 %**, in Summe **−37.339 EUR erfundene
„Ersparnis"**.

**3. Bei zwei Mengen-Clustern greift die Heuristik gar nicht.** Liegt der Median zwischen den
Clustern, ist kein Quotient ganzzahlig. „Captain Morgan Dark Rum 40% 1l Karton 12x1l": **jedes
Betrieb zahlt exakt 147,84 EUR je Karton**, und die Sicht meldet für die einen +84,6 % und für die
anderen −84,6 %, beide mit `vergleichbar = true` und `einheit_verdaechtig = false`. 78 solcher
Gruppen, 643 Zeilen, davon 311 vergleichbar, geflaggt nur 34. Aus ihnen stammen **−45.045 EUR von
−55.282 EUR (81 %)** aller negativen `mehrkosten` der Sicht.

Was übrig bleibt, wenn man alle drei zusätzlich sperrt — Betriebe distinct zählen, den Kehrfaktor
mitprüfen, Gruppen mit ganzzahliger Spreizung verwerfen: 24.221 der 24.682 vergleichbaren Zeilen,
und aus **+5.449 / −55.282 EUR** werden **+2.550 / −9.628 EUR**. Als Preisliste je Betrieb ist die
Sicht heute brauchbar; als Einsparpotenzial-Karte erst nach dieser Korrektur.

### Fallen dieser Sicht

| Falle | Nachgemessen am 12.08.2026 | Was man tut |
|---|---|---|
| Der Tabellenkommentar widerspricht der Sicht | Drei Stellen: „DIE PREISBASIS IST DER GEBINDEPREIS (summe_preis / menge)", „mehrkosten ist die Abweichung MAL der bezogenen Gebindezahl", „Median der Gebindepreise" | Gerechnet wird durchgehend auf der **Basiseinheit**. Der Kommentar ist falsch, nicht der Code — die Metabase-Beschreibung dieser Sicht nicht zitieren |
| `preis` ist der Preis je Basiseinheit, nicht der Kartonpreis | Zum Lesen steht `preis_je_gebinde` daneben | Spalte in der Karte entsprechend beschriften. Ein Einkäufer, der „Preis" liest, denkt an den Karton |
| `gesamt_menge` ist der Nenner und stimmt selten | `menge * gebinde_menge` trifft sie in 26 % der Positionen; **5.466** als `menge_unstimmig` markierte Positionen fließen ungeprüft in die Basis, obwohl `core.bestellposition.preis_je_einheit` (Migration `0042`) genau dafür gebaut wurde | Vor jedem Extremwert die Rohposition ansehen. „Idee Entkoffeiniert 50 Pouches A 7G" steht mit **48.400,00 EUR je kg** und `vergleichbar = true` (Februar 2026, drei Betriebe) — `mart.einkaufspreis_monat` nennt für dieselbe Ware 16,94 EUR je Gebinde. Über die ganze Sicht: 330 Zeilen mit `preis > 1.000 EUR` je Basiseinheit, **91 davon vergleichbar**, 19 Waren |
| Gruppiert wird über den Lieferanten-**Klarnamen** (Falle 13) | 162 `lieferant_key` verteilen sich auf **132** Namen; „Layer-Chemie" und „FFD - Frisch Fruchtig Delp" je 5×, „CHEFS CULINAR", „Transgourmet DE", „CF Gastro", „J.J. Darboven" je 4× | Hier ist eine **falsche Zusammenführung** möglich — anders als beim Warennamen, wo der Tabellenkommentar zu Recht nur von Untererfassung spricht |
| Untererfassung über den Warennamen | „…Karton 12x1l" und „…Karton 12X1L" sind zwei Waren mit je eigenem Betriebskreis | Erwartet und im Tabellenkommentar beschrieben. `betriebe_operativ = 1` heißt oft „andere Schreibweise", nicht „nur ein Betrieb kauft das" |
| `mehrkosten` geht gegen `ausgaben` nicht auf | `preis` ist ein Median, `ausgaben` eine Summe: in **134 von 24.682** vergleichbaren Zeilen weicht `preis * menge` um mehr als 1 % von `ausgaben` ab | Nicht als „von X EUR Ausgaben sind Y EUR zu viel" lesen. Beide Zahlen sind für ihre Frage richtig |
| Ohne Monatsfilter stellt die Sicht 2021 neben 2026 | Bestand reicht bis 2020 zurück | Immer auf Monate filtern, so wie die Excel es für Q2 2026 wollte |

**Nur FoodNotify.** Was am Bestellsystem vorbei gekauft wurde, hat hier keine Zeile. Für „zahle
ich zu viel" ist das richtig — verhandelte Preise gibt es nur bei freigegebenen Lieferanten. Wer
wissen will, **wo** überhaupt eingekauft wurde, nimmt `mart.fremdeinkauf` (`0055`); dass
FoodNotify keine Vollerhebung ist, steht im Abschnitt darüber.


---

## Nachtrag 12.08.2026: beide Sichten haben sich vor dem Commit noch geändert

**`mart.fremdeinkauf` führt zwei Zustände, nicht drei.** Der Abschnitt oben beschreibt
`nicht eingeordnet` als eigenen Zustand — den gibt es in der Sicht nicht mehr. Standard ist
`nicht freigegeben`; wer nicht auf der Freigabeliste steht und nicht der GFGH seines Betriebs
ist, gilt als Fremdeinkauf. Die neue Spalte **`grund`** sagt warum: `konzernfreigabe`,
`gfgh des betriebs`, `ausdruecklich gesperrt`, `fremder getraenkehaendler` oder
`steht nicht auf der liste`.

Für Karten heisst das: auf `einordnung = 'nicht freigegeben'` filtern liefert die
Verdachtsliste (12 Monate: 1.116.877 EUR, 71 Lieferanten, 33 Betriebe). Wer die Arbeitsliste
sehen will, filtert zusätzlich auf `grund = 'steht nicht auf der liste'`.

**`mart.einkaufspreis_betrieb` hat jetzt vier Sperren statt drei**, und die im Abschnitt
oben genannten Fallen sind behoben: die `bereich`-Doppelzählung, der umgangene
`menge_unstimmig`-Schutz und die einseitige Heuristik. Neu sind `menge_widerspruechlich` und
`spreizung_zu_gross`; `einheit_verdaechtig` gibt es nicht mehr. Die Regel bleibt dieselbe
und wird dadurch nur wichtiger: **immer auf `vergleichbar = true` filtern.**

Nachgemessen am 12.08.2026: negative `mehrkosten` von −55.282 auf −17.512 EUR gefallen.
Rest-Einschränkung: dicht unter der Dreifach-Grenze stehen weiter glatte Faktoren (150,0 und
200,0 Prozent). Belastbar ist der einstellige bis niedrig zweistellige Bereich.

---

## Materialisierte Einkaufssichten und der Drill-Down in eine Sperre (Migration 0063, 12.08.2026)

**Was sich für Kartenbauer ändert: nichts an den Namen.**
`mart.fremdeinkauf`, `mart.lieferant_freigabe_stand`, `mart.einkaufspreis_monat` und
`mart.einkaufspreis_betrieb` heissen weiter so, tragen dieselben Spalten in derselben
Reihenfolge und liefern dieselben Zeilen. Sie stehen jetzt nur auf drei
materialisierten Sichten statt direkt auf `core`:

| materialisiert | trägt | wird gelesen von |
|---|---|---|
| `mart.einkauf_kreditor_monat` | Volumen je Quelle, Betrieb, Monat, Dachlieferant | `fremdeinkauf`, `lieferant_freigabe_stand` |
| `mart.einkaufspreis_monat_basis` | Preis je Ware und Monat | `einkaufspreis_monat` → `einkaufspreis_veraenderung` |
| `mart.einkaufspreis_betrieb_basis` | Preis je Ware, Betrieb und Monat | `einkaufspreis_betrieb` |
| `mart.einkauf_betrieb_monat_basis` (0064) | Einkaufsvolumen je Betrieb und Monat | `einkauf_betrieb_monat` |
| `mart.einkauf_pruefung_basis` (0064) | auffällige Positionen mit Grund | `einkauf_pruefung` |

Aufgefrischt in `src/sync/einkauf_sichten.ts`, `CONCURRENTLY`, direkt nach
`einkaufspreisNachlauf()` — in dieser Reihenfolge, weil dort
`core.gebinde_vereinheitlichen()` die Preise korrigiert.

**Warum die Einordnung NICHT mitmaterialisiert ist.** Freigabe, GFGH und
Lieferantenart kommen aus `manual.*` und werden bei jedem Kartenaufruf frisch
gejoint. Wer im Einkauf einen Lieferanten in `manual.lieferant_art` einträgt,
sieht das Ergebnis sofort und nicht nach dem nächsten Sync. Das ist die
Trennlinie: **materialisiert wird, was aus der Quelle kommt; live bleibt, was
jemand pflegt.**

**Drei Regeln, wenn jemand diese Sichten ändert:**

1. Die *Logik* steht in der Sicht — dort ändern, wirkt sofort.
2. Die *Aggregation* steht in der materialisierten Sicht — dort ändern heisst
   `DROP MATERIALIZED VIEW ... CASCADE` und alles darüber neu anlegen. `CREATE OR
   REPLACE` gibt es für materialisierte Sichten nicht.
3. Eine neue Spalte in der Basis erscheint **nicht** von selbst oben. Die Sicht
   darüber zählt ihre Spalten auf; `CREATE OR REPLACE VIEW` darf nur anhängen.

**Neu in `mart.einkaufspreis_betrieb`: `sperre` und `gebinde_typisch`.**
`sperre` nennt, welche der vier Sperren greift („zu wenige Betriebe (unter 3)",
„Gebinde uneinheitlich", „Menge widersprüchlich", „Spreizung über Faktor 3") oder
„vergleichbar". Reisst ein Fall mehrere, steht die erste da. Die Spalte ersetzt
den CASE, der bisher in der Zählkarte stand — zwei Kopien derselben
Fallunterscheidung waren zwei Kopien zum Auseinanderlaufen.

**Der Drill-Down.** „Warum eine Ware nicht verglichen wird" ist ab jetzt eine Tür:
ein Klick auf die Spalte **Sperre** öffnet `dd_sperre` mit den Waren
(`sp_waren`) und den einzelnen Betrieben (`sp_positionen`) hinter dieser einen
Zahl. Nur die Spalte ist klickbar, nicht die Zeile — sonst navigiert ein Klick auf
„Betroffener Einkauf" weg, während man nur lesen wollte. Der Warenfilter auf
`dd_sperre` bringt einen von 300 Zeilen auf eine Ware herunter; dann steht
nebeneinander, was jeder Betrieb für dieselbe Sache gebucht hat.

---

## Betrieb, nicht Haus (12.08.2026)

Vorgabe: durchgehend, über alle Dashboards und Charts, heißt es **Betrieb**.
Ersetzt in allen Karten, Kopftexten und Spaltenüberschriften; „Ausser-Haus-Geschäft"
bleibt als Fachbegriff stehen, ebenso Betriebsnamen wie „Lehners Wirtshaus" und
„hausgenau" als Angabe zur Adressgenauigkeit. Beim Ersetzen ziehen Artikel und
Adjektive mit — „Haus" ist sächlich, „Betrieb" männlich.

Ein Wert stand **in der Datenbank**: `mart.einkaufspreis_betrieb.sperre` trug seit
0063 die Beschriftung `'zu wenige Häuser (unter 3)'`, und der Drill-Down filtert
darauf. **Migration 0065** verschiebt die Fallunterscheidung deshalb aus der
materialisierten Sicht in die Sicht darüber.

### Vier Wege, und der Kartentext ist nur einer

Nachgemessen am Abend des 12.08.2026, nachdem das Wort trotz 0065 weiter auf den
Dashboards stand:

| Weg | Wo es sichtbar wird | Wo es geändert wird |
|---|---|---|
| Kartentext | Titel, Beschreibung, Textkacheln | `metabase/` — wirkt **erst nach** `bun run metabase/uebernehmen.ts` |
| Datenwert | in der Zelle | in der Sicht darüber (0065: `sperre`; 0066: `mart.fremdeinkauf.grund`, `'gfgh des hauses'`) |
| Spaltenname | Filterfeld, Abfrage-Editor, Datenreferenz — Metabase macht aus `haeuser_am_ort` von selbst „Haeuser Am Ort" | `ALTER VIEW … RENAME COLUMN` (0066), dazu die Karten, die die Spalte lesen |
| `COMMENT ON` | Info-Fenster an Tabelle und Spalte | Migration, danach `uebernehmen.ts` |

**Der teuerste Irrtum war der erste.** Die Kartentexte lagen seit dem Nachmittag
umbenannt im Repo und waren committet — übernommen hatte sie niemand. In Metabase
stand deshalb weiter „Alle Häuser der Marke". Ein Commit ändert dort nichts.

**Ein fehlender Kommentar löscht in Metabase nichts.** 0065 hat
`mart.einkaufspreis_betrieb_basis` mit `DROP … CASCADE` neu gebaut; die abhängigen
Sichten entstanden dabei ohne ihre Kommentare (`mart.fremdeinkauf`,
`mart.lieferant_freigabe_stand`, sechs Spalten von `mart.einkaufspreis_betrieb`).
Metabase zeigte darauf weiter den Text vom letzten Sync — mit „Haus" darin, und von
der Datenbank aus nicht mehr erreichbar: ein leerer Kommentar überschreibt nichts.
0066 setzt die verlorenen Texte in der neuen Wortwahl zurück. **Wer eine Sicht mit
CASCADE neu baut, schreibt ihre Kommentare in derselben Migration wieder hin.**

**Und der Sync holt geänderte Kommentare nicht nach.** Metabase liest `COMMENT ON`
nur, wenn es eine Tabelle oder ein Feld zum ersten Mal sieht; ein `sync_schema`
zieht Spaltennamen nach, Beschreibungen nicht. `metabase/uebernehmen.ts` hat deshalb
seit dem 12.08.2026 einen letzten Schritt: es liest die Kommentare über
`/api/dataset` aus derselben Bank, an der Metabase hängt, und schreibt jede
abweichende Beschreibung an Tabelle und Feld zurück (beim ersten Lauf 38 Stück).
Nach einer Migration, die Kommentare ändert, gehört `uebernehmen.ts` also genauso
dazu wie nach einer Kartenänderung.

**Die Regel dahinter, für den nächsten Fall:** in die materialisierte Sicht gehört,
was *gerechnet* werden muss. **Beschriftungen gehören in die Sicht darüber.** Was
jemand irgendwann umbenennt, darf nicht in einer Tabelle festliegen, die man nur
mit `DROP ... CASCADE` ändern kann — sonst kostet ein Wort einen Neuaufbau über
278.054 Zeilen.

Die Migrationen 0055 bis 0064 bleiben unverändert: sie sind angewendet, und die
Datei ist das Protokoll. `docs/` dagegen ist Arbeitsmaterial und wurde am
12.08.2026 durchgehend umgestellt — was hier stehen bleibt, steht beim nächsten
Schreiben wieder in einer Karte.

---

## Zwei Sichten für den Zulauf (Migration `0069`, 13.08.2026)

Beide entstehen aus demselben Satz: **eine Quelle ohne Zulauf ist ein Fehler, kein
Normalzustand.** Am 12. und 13.08.2026 stand das Belegarchiv still, während der Lauf 269 von
269 Aufgaben als „ok" meldete. Ein Log-WARN hätte daran nichts geändert — niemand liest Logs.
Deshalb stehen `differenz` und `zustand` jetzt dort, wo auch die Zahlen stehen.

### `mart.belegarchiv_zulauf`

Eine Zeile je Betrieb und Ordner, 1.834 insgesamt. Die Arbeitsliste steht in **einer** Spalte:

| `zustand` | bedeutet |
|---|---|
| `vollstaendig` | LINAs Zählung und unser Bestand stimmen überein |
| `abzug eingereiht` | Abweichung erkannt, der Abzug steht in der Schlange |
| `abzug fehlt` | Abweichung erkannt, aber **kein** offener Posten — der Befund, auf den man sehen will |
| `gezaehlt, nicht freigegeben` | dort liegen Belege, `core.belegart.inhalt_holen` ist false |
| `nie gezaehlt` | noch keine Zählung |

`differenz` rechnet Zählstand minus Bestand. **Negativ** heißt, wir halten mehr als LINA
zählt — möglich, wenn dort ein Beleg gelöscht wurde. Auch das löst einen Abzug aus, weil die
Bedingung auf ungleich prüft und nicht auf kleiner.

Beide Zählspalten sind auf `integer` gecastet. `count(*)` ist `bigint`, und `bigint` kommt bei
node-postgres als **Zeichenkette** an — in einem Test fällt das auf, in einer Metabase-Kachel
wird daraus stillschweigend eine Textspalte, die sich nicht summieren lässt.

### `mart.inventur_abgeschnitten`

Erwartung: **leer**. Beim Anlegen standen hier neun Zeilen mit zusammen 936 fehlenden
Positionen, alle bei `geladen = 800` — der Seitengrenze von
`/api/erp/stocktakings/{uuid}/items`.

`endet_auf_seitengrenze` trennt die beiden Ursachen: `true` heißt abgeschnittene Paginierung
(ein Fehler bei uns), `false` heißt, dass FoodNotify im Kopf etwas anderes zählt als in den
Zeilen (eine Eigenart der Quelle). Ohne diese Spalte sähe beides gleich aus, und die Sicht
wäre nach der Reparatur nicht mehr von einem Datenfehler zu unterscheiden.

### Vier neue Zeilen in `mart.pruefung_uebersicht`

Die Übersicht ist die Gewohnheit, die es schon gibt („nach jedem größeren Backfill zuerst",
AGENTS.md). **Ein Wächter, der eine eigene Gewohnheit braucht, entsteht nie** — deshalb
kommen die neuen Befunde dorthin und nicht auf eine eigene Seite:

* Belegarchiv: Ordner ohne den fälligen Abzug
* Belegarchiv: seit über 36 h nicht gezählt
* Inventur: Zählung abgeschnitten
* Bestellung: Kopf ohne eine einzige Position
* Warteschlange: aufgegebene Posten

Die 36 Stunden sind bewusst großzügig: der Lauf ist täglich um 05:02, und ein einzelner
ausgefallener Lauf soll die Zeile nicht sofort rot färben. Zwei ausgefallene schon.

Keine dieser Sichten hängt bisher an einer Karte. Das ist Absicht — das Zulauf-Dashboard ist
Phase 4 des Plans, und dieser Commit stellt nur die Zahlen bereit, gegen die es gebaut wird.

## `mart.posten_aufgegeben` (Migration `0070`, 13.08.2026)

Seit dem 13.08.2026 holt der nächtliche Lauf aufgegebene Posten von selbst zurück — höchstens
dreimal. Damit zerfällt „aufgegeben" in zwei Zustände, und nur einer davon ist ein Befund:

| `zustand` | bedeutet |
|---|---|
| `wird erneut versucht` | der Lauf holt ihn zurück, solange `quelle_antwortet` true ist. **Betrieb, kein Befund.** |
| `endgueltig` | der Vorrat ist aufgebraucht. Das ist die Aussage „diese Daten sind aus der Quelle nicht zu bekommen" |

`quelle_antwortet` sagt, ob derselbe Endpunkt in den letzten 24 Stunden überhaupt einmal
geliefert hat. Steht dort false, ruht die Wiederbelebung — sonst verbrauchte ein zweitägiger
Ausfall der Gegenstelle den ganzen Vorrat, ausgerechnet bevor sie wieder da ist.

**Die Zeile in `mart.pruefung_uebersicht` zählt ausdrücklich nur die endgültigen.** Wer beide
Zustände in eine Zahl wirft, bekommt eine Kachel, die immer rot ist — und eine Kachel, die
immer rot ist, sieht sich niemand mehr an. Das ist dieselbe Lehre wie bei der
Wareneinsatz-Prüfung, die 2026 immer grün zeigte (Migration 0029), nur andersherum.

## Prüfsichten-Hygiene (Migration `0071`, 13.08.2026)

Drei Stellen, an denen die Anzeige etwas anderes sagte, als sie meint. Alle drei führen zum
selben Ergebnis: eine Kachel, die dauerhaft rot steht, sieht sich niemand mehr an — derselbe
Verlust wie eine, die dauerhaft grün steht, nur langsamer.

### `mart.belegarchiv_zulauf`: ein Zustand mehr und eine Spalte mehr

Neu ist der Zustand **`kein belegarchiv`** und die Spalte **`zaehlung_status`**.

`belegToken()` wirft ein `KeinBelegarchiv`, wenn der Baumknoten eines Betriebs keinen
einzigen Ordner führt; der Client macht `keine_daten` daraus. Solche Betriebe bekommen nie
eine Zeile in `core.belegarchiv_bestand` und stünden damit für immer auf „nie gezaehlt" — und
für immer in der 36-h-Prüfzeile.

**Nachgemessen nach dem fertigen Lauf 89 am 13.08.2026: es gibt heute keinen solchen
Betrieb.** Alle 1.974 Zählungen über alle 141 Betriebe endeten mit `ok`, auch die zehn, die
die Vollzählung vom 11.08.2026 nicht kannte. Der Zustand ist also **vorbeugend** und nicht
heilend: er greift für einen neu eröffneten Betrieb oder einen, dessen Ladenakte noch nicht
eingerichtet ist. Das gehört dazugesagt, damit niemand aus einer 0 in dieser Zeile schließt,
die Sicht sei kaputt.

`zaehlung_status` ist der Ausgang der jüngsten `la:belegzahl`-Aufgabe **je Betrieb** — nicht
je Ordner, weil das fehlende Belegarchiv eine Eigenschaft des Betriebs ist — und **nur aus
den letzten sieben Tagen**. Das Fenster ist Absicht, die Begründung steht in
`entscheidungen.md`: eine Ausnahme darf ihren Beleg nicht überleben.

Der Zustand ist eng gefasst: nur wo wir auch nichts halten und nie etwas gezählt haben. Ein
Betrieb, der sein Belegarchiv VERLIERT, steht weiter auf „abzug fehlt" und gehört angesehen. (Ausnahme seit `0168`: ein **geschlossener** Betrieb, dessen Zählung `keine_daten` meldet, steht auf `geschlossen, archiv zu`.)

### Zwei Zeilen in `mart.pruefung_uebersicht`, und eine liest sich anders

Die Zeile **„Belegarchiv: Zaehlung ueberfaellig (Takt je Freigabe)"** (bis `0099`: „seit ueber 36 h nicht gezaehlt"; seit dem gestaffelten Takt vom 01.09.2026 misst sie 10 Tage fuer freigegebene und 36 fuer nie geladene Belegarten) klammert `kein belegarchiv` aus —
in `geprueft` wie in `auffaellig`. Sie zählt jetzt nur noch Paare, für die eine Zählung
überhaupt zu erwarten ist.

Neu daneben: **„Belegarchiv: Betrieb ohne Belegarchiv"**. Ihre **Erwartung ist KONSTANZ,
nicht null** — die einzige Zeile der Übersicht, für die das gilt. Die Zahl ist eine
Eigenschaft des Bestands und kein Rückstand; interessant ist allein, wenn sie sich ändert:
nach oben heißt, ein Betrieb hat sein Belegarchiv verloren oder ein neuer ist ohne eines
angelegt worden, nach unten heißt, einer hat eines bekommen und wird ab jetzt gezählt.

Ohne diese Zeile wäre „kein Belegarchiv" ein stiller Zweig, der „nichts zu tun" bedeutet —
genau das, wovor AGENTS.md Regel 10 warnt. Ausklammern allein hätte den Fall unsichtbar
gemacht statt ehrlich.

### `mart.posten_aufgegeben`: gleiche Logik, ehrlicher Kommentar

Die Sicht ist unverändert. Ihr Kommentar nennt jetzt `config.MAX_WIEDERBELEBUNGEN` beim Namen
und den Test, der die 3 festhält (`src/config.test.ts`). Eine Sicht kann keine
Umgebungsvariable lesen; wer die Grenze ändert, ändert damit still die Bedeutung dieser
Spalte und die von `src/status.ts`. Der rote Test führt zur Sicht.

### Und was „abzug fehlt" jetzt wieder heißt

Der Sichtkommentar sagte bis dahin nicht, dass ein Abzug fehlerfrei laufen und trotzdem nichts
ändern konnte. Seit `verschwundeneEntfernen()` (im selben Deploy) löscht der Abzug, was LINA
nicht mehr führt — „abzug fehlt" heißt damit wieder, was es sagt: eine Abweichung ist gemessen
und es steht kein Posten dafür.

## `mart.bestelldetail_stand` und die achte Prüfzeile (Migration `0072`, 13.08.2026)

Bis dahin wurde jede der 66.966 Bestellungen genau einmal im Detail geholt und keine je
erneut. Die Sicht zeigt je Marke, wie frisch die Details sind — über den nicht-finalen
Bestand der letzten zwölf Monate, also genau über den Bestand, den das Auffrischen bearbeitet.

| Spalte | Bedeutung |
|---|---|
| `nicht_final` | Status weder `canceled` noch `finished` |
| `im_fenster` | davon aus den letzten 45 Tagen — die, die **jede** Nacht drankommen |
| `nie_aufgefrischt` | `detail_geholt_am IS NULL`: der Rest des Nachholaufs. **Diese Zahl muss jede Nacht fallen.** Bleibt sie zwei Nächte gleich, reiht das Auffrischen nicht mehr ein |
| `fenster_veraltet` | im Fenster und trotzdem älter als 48 h. **Erwartung 0** nach jedem Nachtlauf |

**Die Prüfzeile zählt nur das Fenster, nicht den Altbestand.** Das ist eine bewusste
Entscheidung: der Altbestand arbeitet sich über zwei Nächte ab und stünde sonst zweimal mit
fünfstelligen Zahlen in der Übersicht. Eine Kachel, die beim Einschalten rot ist, sieht sich
niemand mehr an — und dann ist auch der echte Ausfall unsichtbar. Wie weit der Nachholauf
ist, steht in `nie_aufgefrischt`, wo es hingehört.

**Beim Anlegen stand die Zeile auf 2.981 von 2.981** — dem ganzen Fenster, weil bis dahin
keine Bestellung je erneut geholt wurde. Nach dem ersten Lauf mit 0072 muss sie 0 sein.

## `mart.kostenstelle_ohne_betrieb` (Migration `0073`, 13.08.2026)

Eine Zeile je Restaurant ohne `betrieb_key`, nach Bestellvolumen sortiert. Ihr Einkauf fällt
aus **jeder** betriebsbezogenen Sicht heraus, ohne dass man es einer Zahl ansieht — die Summen
stimmen, sie stehen nur nirgends.

Das ist eine **Entscheidungsliste**, keine Fehlerliste. Die Spalte `grund` sagt, was zu tun
ist: `unsicher` braucht einen Menschen (`manual.betrieb_zuordnung.entscheidung_key` setzen,
der nächste Lauf trägt sie ein), `kein_treffer` ist eine Grenze der Quelle, `testbetrieb`
bleibt so.

**Die Prüfzeile zählt Testbetriebe und Kostenstellen ohne Bestellungen ausdrücklich nicht
mit.** Wer sie mitzählte, bekäme eine Zeile, die nie auf null geht — und die liest dann
niemand mehr. Dieselbe Überlegung wie bei „Betrieb ohne Belegarchiv" (0071) und
„endgueltig aufgegeben" (0070).

## Zwei Sichten, die unser eigenes Hinsehen messen (Migration `0074`, 13.08.2026)

`mart.nachzuegler_tiefe` und `mart.bwa_rueckbuchung` beantworten dieselbe Frage für
Tagesberichte und BWA: **wie lange bucht LINA nach?** Beide zählen echte Änderungen —
verschiedener `payload_hash` bzw. verschiedener Wert bei erneutem Abruf.

Sie sind der ungewöhnliche Fall einer Sicht, die nicht über die Daten spricht, sondern über
das Fenster, durch das wir sie ansehen. `am_rand_noch_aenderungen` ist die Spalte, auf die man
sieht: `true` heißt, dass am äußeren Rand des Abrufsfensters noch Änderungen ankommen — dann
ist es zu kurz, und was dahinter liegt, sehen wir nicht.

Die Prüfzeile „Nachzuegler: Aenderungen am Rand des Fensters" zählt **Endpunkte, nicht
Zeilen** — „zwei Endpunkte sehen zu kurz" ist die Aussage, die jemand braucht.

**Warum das hier steht und nicht in einem Kommentar:** die Zahlen, mit denen der Plan die
Fenster begründen wollte, waren Artefakte der Fenster selbst (`befunde-datenlage.md`,
13.08.2026). Eine Größe, die man nur einmal schätzt und danach nie wieder ansieht, veraltet
still. Diese hier meldet sich.

## Der Ladestand kennt drei Zustände (Migration `0075`, 14.08.2026)

`mart.einkauf_ladestand.liste_vollstaendig` hieß bis dahin „keine offene
`fn:bestellungen`-Seite". Am 14.08.2026 um 00:16 gemessen, während Lauf 90 lief, standen damit
**alle 251 Monatszeilen aller vier Marken** auf unvollständig — nicht die 60, die der Plan
erwartet hatte. Der nächtliche Lauf reiht je Kostenstelle die letzte Bestellseite ein; solange
die abgearbeitet wird, ist „offene Seite" der Regelzustand und keine Aussage.

Die Unterscheidung ist nicht „offen oder nicht", sondern **„hat ein ganzer Lauf sie nicht
weggearbeitet"** — `erstellt_am` gegen den Beginn des letzten beendeten Laufs.

| Spalte | Bedeutung |
|---|---|
| `seiten_offen` | alle offenen Seiten. Während eines Laufs normalerweise > 0 — **keine** Aussage |
| `seiten_rueckstand` | Seiten, die einen ganzen Lauf überlebt haben. **Das** ist die Aussage |
| `seiten_kein_zugriff` | dauerhaft mit 403 verweigert. Kein Ladevorgang, sondern eine Grenze |
| `ohne_positionen` | Bestellungen mit Kopf und ohne eine einzige Position, absolut |
| `zustand` | `laedt` / `kein zugriff` / `vollstaendig` — ein Wert, damit die Karte nicht rechnet |

`ohne_positionen` steht neben `positionen_pct`, weil 99,9 % wie fertig aussieht und
47 fehlende Bestellungen nicht.

**Neu daneben: `mart.posten_ohne_zugriff`.** Erwartung: nur Zeilen mit
`eigener_betrieb = false`. Ein 403 auf einer fremden Kostenstelle ist richtig; einer auf einem
eigenen Betrieb heißt, dass uns dessen Bestellungen fehlen, ohne dass etwas rot wird. Die
Prüfzeile zählt deshalb **nur die eigenen** — eine Zeile, die nie auf null geht, liest niemand
mehr (dieselbe Überlegung wie bei `0070`, `0071` und `0073`).

## `mart.quelle_zulauf` — die Sicht zu Regel 10 (Migration `0076`, 14.08.2026)

> **Seit `0130` (05.10.2026):** neue Spalte `letzter_fehler`, und bei Quellen mit Merker ist
> `wird_noch_gefragt` endlich auch an der Tabelle wahr, wenn gefragt und abgelehnt wurde. Vorher
> meldete die Sicht die abgelehnten Yext-Analytics 17 Tage lang als „wird nicht mehr gefragt".

Bekommt jede Quelle noch Zulauf? Vier Zustände, und der Unterschied zwischen
zweien davon ist der ganze Punkt:

| `zustand` | Bedeutung |
|---|---|
| `ok` | Zulauf innerhalb der erwarteten Kadenz |
| `stumm` | seit länger als `kadenz_stunden` keine Zeile mehr |
| `nie` | es ist noch nie eine Zeile entstanden |
| `nicht erwartet` | liefert bewusst nichts, **mit** Begründung in `bemerkung` |

**Auf `wird_noch_gefragt` sehen, nicht nur auf `zustand`.** `false` heißt, der
Importer holt diese Quelle gar nicht mehr ab — ein Baufehler, und genau der vom
12.08.2026. `true` bei fehlendem Zulauf heißt, die Quelle selbst liefert nichts;
das kann in Ordnung sein (keine Inventuren, keine neuen Belege).

Zwei Prüfzeilen, nicht eine: „Quelle ohne Zulauf in ihrer Kadenz" und „Quelle
wird nicht mehr abgefragt". Gezählt werden nur die **erwarteten** — die bewusst
stillen stehen in der Sicht und in keiner Zahl. Eine Prüfzeile, die nie auf null
geht, liest niemand mehr.

**Die Kadenzen sind großzügig gewählt und je Quelle begründet**
(`src/sync/quellen.ts`): 36 h für alles Tägliche, 8 Tage für alles, was nur bei
Bedarf Zeilen liefert (Belegabzug, Inventuren), 35 Tage für Momentaufnahmen.
Eine Schwelle, die bei jedem normalen Schwanken ausschlägt, wird abgeschaltet;
eine, die nie ausschlägt, wird nicht gelesen. Beides ist derselbe Fehler.

## Drei Sichten zu Datenqualität und Sparten (Migration `0077`, 14.08.2026)

* **`mart.hauptsparte_abdeckung`** — Gesamtumsatz gegen die Summe der Sparten,
  je Monat. `nicht_aufteilbar_pct` ist die Zahl: sie stand vor dem 14.08.2026
  bei 31,8 %, weil zwei von zehn Sparten geholt wurden. Die Gesamtzeile
  (`hauptsparte_key IS NULL`) wird **nicht** durch die Summe der Sparten
  ersetzt — die Differenz ist genau die Aussage.
* **`mart.belegdatum_ausreisser`** — Belege, deren Belegdatum mehr als ein Jahr
  nach ihrem eigenen Upload lag. Sie stehen mit `beleg_datum = NULL` in `core`
  und fallen damit aus allen datumsbezogenen Sichten. **Erwartung ist Konstanz,
  nicht null:** der Rohwert bleibt erhalten, die Zeile bleibt stehen. Wächst
  sie, liefert LINA neue Ausreißer.
* **`mart.inventur_schwund`** rechnet seit `0077` nicht mehr mit Positionen, die
  `mart.inventurposition` selbst `unplausibel` nennt (über 50.000 € je
  Position). Was herausfiel, steht in `positionen_unplausibel` und
  `wert_unplausibel`.

**Die gemeinsame Regel:** was aus einer Summe herausgerechnet wird, bekommt eine
eigene Spalte oder eine eigene Sicht. Eine Bereinigung ohne Anzeige ist derselbe
stille Zweig wie der Fehler davor — und der Befund von übermorgen.

## Zwei Yext-Sichten (Migration `0078`, 14.08.2026)

* **`mart.betrieb_ohne_yext`** — Betriebe ohne Zuordnung. **Erwartung: keine
  Zeile mit `status = 'operativ'` UND `macht_umsatz = true`.** Alles andere ist
  in Ordnung: geschlossene Betriebe, Holdings und Testeinträge haben zu Recht
  keine Yext-Entität, und sie mitzuzählen ergäbe eine Prüfzeile, die nie auf
  null geht.
* **`mart.yext_abgleich`** — wann die drei Yext-Aufgaben zuletzt liefen
  (täglicher Lauf, Vollabgleich, Zuordnung). Sie beantwortet die Frage, die man
  dem Bestand nicht ansieht: `core.bewertung_stand` sah am 14.08.2026
  vollständig aus (25 Monate, 2.819 Zeilen), war aber seit dem 03.08. nicht mehr
  nachgezogen worden.

**Die Prüfzeile zu `eintraege_live`** ist die Gegenprobe zu einem Tippfehler mit
vier Monaten Wirkung: die Spalte stand in allen 1.497 Zeilen auf NULL, weil
`POWERLISTINGS_LIVE` angefordert und `LISTINGS_LIVE` gelesen wurde. Eine leere
Spalte hinter einer grünen Ampel fällt sonst niemandem auf.

## Kalender und Vergleichstag (`0084`, `0085`)

**`mart.vergleichstag_basis` ist materialisiert und wird nachts aufgefrischt**
(`src/sync/vergleichstag.ts`, gemessen 40,9 s über 443.304 Zeilen). Die alte
Sicht `mart.vergleichstag` bleibt als dünne Hülle darüber bestehen — sie
rechnete bis dahin je Zeile vier Nachbartage nach und war nur mit Filter
benutzbar. Genau deshalb hatte sie zwischen `0051` und `0084` **keine einzige
Karte**: geladen, gerechnet, nie gezeigt.

**Vier Regeln für Karten auf diesen Sichten:**

1. **Immer auf `vergleichstage = 4` filtern.** Ein Vergleich aus einem Tag ist
   keiner, und `vergleichstage = 0` ist häufiger als man denkt (17,6 % der
   Zeilen, überwiegend dauerhafte Ruhetage).
2. **Der Nullpunkt liegt bei −3,5 %, nicht bei 0.** Ein einzelner Tag wird
   gegen den *Mittelwert* von vier Tagen gestellt; bei rechtsschiefen
   Tagesumsätzen liegt der darüber. Karten zeigen deshalb
   `median_gegen_basis_pp`, nicht nur `median_pct` — oder stellen die Zeile
   *gewöhnlicher Tag* daneben.
3. **Einen Median nicht weiterverdichten.** Der Median über „alle Betriebe der
   Marke" ist nicht der Median der Betriebs-Mediane. Karten mit Marken- oder
   Zeitraumfilter rechnen auf `mart.kalendertag_lage` mit `percentile_cont`;
   `mart.kalendereffekt_gruppe` ist die fertige Gruppenzahl, richtig gerechnet.
4. **Die drei Effekte nicht addieren.** Feiertag, Ferienlage und Wetter stehen
   *nebeneinander*, nicht gegeneinander verrechnet. Ein Feiertag im Sommer ist
   auch ein warmer Tag.

**`kalender_quelle` gehört in jede Karte, die nach Betrieb aufteilt.**
`bundesweit` heißt: kein gepflegter Standort, nur die neun bundesweiten
Feiertage, keine Schulferien. Das betrifft 81 der 141 Betriebe, davon neun mit
laufendem Umsatz (22 %). Eine Kachel, die 78 % der Gruppe zeigt und wie 100 %
aussieht, ist schlimmer als keine — die Arbeitsliste dazu ist
`mart.kalender_fehlend`.

**`mart.pruefung_kalender` steht bewusst als eigene Sicht** und wird in
`mart.pruefung_uebersicht` mit einer einzigen `UNION`-Zeile eingehängt. Grund:
jede Migration, die eine Prüfzeile ergänzt, erzeugt `pruefung_uebersicht`
komplett neu — arbeiten zwei Sessions parallel, überschreibt die später
angewendete Migration die Zeilen der früheren still. Als eigene Sicht kostet
eine solche Kollision eine Zeile statt drei Prüfungen.

**`mart.pruefung_materialisierung` (`0091`) folgt demselben Muster** und steht
über `mart.materialisierung_stand`: eine Zeile je materialisierter Sicht, mit
der Frage, ob sie so frisch ist wie der letzte Lauf. Die zweite Prüfzeile
vergleicht die Zuordnung Sicht → Nachlauf gegen `pg_matviews` — wer eine neue
materialisierte Sicht anlegt und den Refresh vergisst, sieht es am nächsten
Morgen. Der Vergleichstag steht dort mit drin und hat seit `0084` zusätzlich
seine eigene Zeile in `mart.pruefung_kalender`; wer die Sicht das nächste Mal
ohnehin neu erzeugt, kann sie dort streichen.

**„So frisch wie der letzte Lauf" heißt seit `0116`: aufgefrischt nach dem
Tagesgeschäft.** Der Lauf endet seitdem erst nach dem Nachladen (Phase C),
Stunden nach den Refreshes; gegen `beendet_am` stünde jede Sicht abends auf
„veraltet". Bezug ist `sync.lauf.tagesgeschaeft_bis`, für den Wetter-Merker
der Laufbeginn — der stand vorher seit `0111` jeden Tag grundlos auf
„veraltet" (`fehlerkatalog.md`, 23.09.2026). Die Spalte `letzter_lauf` zeigt
weiter das Laufende.

## Wetter (`0086`, `0087`)

**`mart.wetter_tag` führt zwei Verdichtungen je Tag**, und beide sind auf den
**Geschäftstag** gerechnet — der beginnt um 08:00 Berliner Zeit, nicht um
Mitternacht. `fenster_*` sind die ersten 16 Stunden (08–24, Entscheidung E2,
99,5 % des Umsatzes), `tag_*` ist der volle Geschäftstag. Karten zeigen das
Fenster; der Ganztagssatz steht daneben, damit die Wahl überprüfbar bleibt.

**Drei Regeln für Wetterkarten:**

1. **Die Sonnenklasse ist relativ, Temperatur und Niederschlag sind absolut.**
   Ein absoluter Sonnenanteil im Fenster 08–24 misst die Jahreszeit: im Januar
   wären 71,2 % der Tage „trüb", im Juni 19,6 %. `sonne_abweichung_pp` rechnet
   gegen die letzten 28 Tage am selben Ort.
2. **Die Klassengrenzen stehen in `manual.wetter_klasse`**, gepflegt über
   `pflege/wetter_klasse.csv`. Wer eine Grenze verschiebt, muss die
   Nachbarklasse mitziehen — `mart.wetter_klasse_pruefung` rechnet es nach und
   steht als Prüfzeile in der Übersicht.
3. **Die Namensnennung gehört auf den Wetter-Reiter.** DWD-Daten sind unter
   GeoNutzV frei, aber nicht anonym: *„Wetterdaten: Deutscher Wetterdienst
   (DWD), bezogen über Bright Sky"*. Der Text steht in `src/wetter/quelle.ts`
   als `HERKUNFT`, damit er beim Quellenwechsel mitgeändert wird.

**Was eine Wetterkachel nicht darf: neben einer Feiertagskachel addiert
werden.** Ein Feiertag im Sommer ist auch ein warmer Tag. Die drei Effekte
stehen nebeneinander, nicht gegeneinander verrechnet.

**Die Abdeckung ist kleiner als beim Kalender.** Wetter braucht Koordinaten,
und die haben 60 von 141 Betrieben — der Kalender kommt seit `0084` auch ohne
aus. Eine Wetterkachel zeigt also weniger Betriebe als die Feiertagskachel
daneben, und das gehört in die Beschreibung.

---

## Pflichtartikel-Sichten (Migration `0094`)

Welche Sicht welche Frage beantwortet. Die drei `*_basis`-Sichten sind
Rechenstände und werden **nicht direkt abgefragt** — sie tragen die Erklärung
nicht.

| Sicht | Frage |
|---|---|
| `mart.pflichtartikel_betrieb` | **Die Leitzahl.** Welcher Anteil der Ausgaben läuft an der Liste vorbei, je Betrieb, mit Rang und Datenbasis |
| `mart.pflichtartikel_einkauf` | dasselbe je Monat und Zustand — für Verlauf und Kacheln |
| `mart.pflichtartikel_klassifikation` | je bestelltem Artikel: steht er auf der Liste? Fünf Zustände |
| `mart.pflichtartikel_abseits` | **Der Drilldown.** Welche Artikel genau, nach Ausgaben |
| `mart.pflichtartikel_verdacht` | Arbeitsliste: gleicher Name, andere Nummer → Nachfolgenummer? |
| `mart.pflichtartikel_abdeckung` | Gegenrichtung: welcher Pflichtartikel wurde nicht bezogen — **immer mit `datenbasis` lesen** |
| `mart.pflichtartikel_nicht_pruefbar` | die 112 Positionen ohne Artikelnummer |
| `mart.pflichtartikel_regional` | Auflösung der regionalen Gerichte auf Betriebe |
| `mart.pflichtartikel_stand` | Listenumfang und Laufzeit |
| `mart.pflichtartikel_ueberlappung` | Prüfsicht, Erwartung **leer** |
| `mart.pflichtartikel_regional_offen` | Prüfsicht, Erwartung **leer** |

### Drei Regeln für Karten auf diesen Sichten

**1. `abseits_pct` nie ohne `datenbasis`.** Ein Betrieb mit drei Bestellungen
kommt rechnerisch auf 90 % — richtig gerechnet und trotzdem keine Aussage.
Tabellen tragen die Spalte, Diagramme filtern auf `belastbar` und sagen das in
ihrer Beschreibung.

**2. `namensgleich` ist kein Befund, sondern die Unschärfe.** Diese Ausgaben
zählen weder als erfüllt noch als abseits. Solange die Zahl groß ist, ist
`abseits_pct` eine **Obergrenze**. Sie gehört als eigene Kachel sichtbar
daneben, nie stillschweigend in einen der beiden Töpfe.

**3. Kein Zeitraumfilter.** Der Zeitraum ist die Laufzeit der Liste und wird in
`0094` geschnitten. Ein freier Filter darüber könnte diesen Schnitt nur
aufweichen.

**4. In der Abdeckung gilt dieselbe Regel wie bei der Quote** (seit `0095`):
`bezogen = false` ohne `datenbasis` ist irreführend. Ein Betrieb ohne eine
einzige Bestellung im Laufzeitraum hat *jeden* Pflichtartikel „nicht bezogen" —
am 22.08.2026 waren das 1.503 von 4.669 Fehlmeldungen aus sieben Häusern.
`mart.pflichtartikel_abdeckung` filtert sie **nicht** weg (Regel 10: sichtbar
machen, nicht verschwinden lassen), aber jede Karte darauf muss die Spalte
zeigen oder ausklammern und das sagen.

### Was nachgesehen wird

```sql
-- Erwartung: nichts Auffaelliges. Die dritte Zeile ist die stille — eine
-- ausgelaufene Liste erzeugt keinen Fehler, sondern eine leere Seite.
SELECT * FROM mart.pruefung_uebersicht WHERE pruefung LIKE 'Pflichtartikel%';

-- Die lohnendste Arbeit: bestaetigte Nachfolgenummern machen die Quote genauer.
SELECT * FROM mart.pflichtartikel_verdacht ORDER BY ausgaben DESC LIMIT 20;

-- Und die Rangliste selbst.
SELECT konzept, betrieb, abseits_pct, datenbasis
  FROM mart.pflichtartikel_betrieb
 WHERE datenbasis = 'belastbar' ORDER BY abseits_pct DESC;
```

## Bounti-Sichten (Migration `0096`, 24.08.2026)

Neun Sichten, **keine einzige Karte** — und das ist Absicht: bis zum ersten echten Lauf gibt
es keine Zahl, gegen die man eine Karte prüfen könnte. Ein Dashboard, das auf leeren Tabellen
gebaut wird, sieht fertig aus und ist es nicht.

An der Sichtbarkeit ändert sich nichts: `core.bounti_*` fällt unter die Schemaregel
(`core` versteckt), `mart.bounti_*` ist automatisch sichtbar. `metabase/sichtbarkeit.ts`
braucht keine Zeile.

| Sicht | wofür |
|---|---|
| `mart.bounti_schulung_betrieb_monat` | Erfüllungsquote je Betrieb, Monat und Art (Kurs/Pfad), dazu überfällig und Notenschnitt |
| `mart.bounti_audit_betrieb_monat` | Auditnoten je Betrieb, Monat und Auditart — **nur** `LOCATION_AUDIT` |
| `mart.bounti_standort_betrieb` | die Brücke Standort → Betrieb |
| `mart.bounti_ohne_betrieb` | die Arbeitsliste der Zuordnung, **beide Richtungen** |
| `mart.bounti_mehrfachzuordnung` | Personen an mehreren Standorten — die Erklärung für jede Summendifferenz |
| `mart.bounti_fortschritt_gegenprobe` | unsere Rechnung gegen Bountis eigene Aggregation |
| `mart.bounti_zuweisung_stand` | der Rückstand, der fallen muss |
| `mart.bounti_zuweisung_ohne_mitarbeiter` | Zuweisungen an gelöschte Personen |
| `mart.pruefung_bounti` | **sechs** Prüfzeilen — und sie hängen seit `0096` an `mart.pruefung_uebersicht`, werden also von der bestehenden Karte mitgelesen. Eine Prüfsicht, die niemand liest, ist keine |

**Vier Dinge gehören auf jede Karte, die daraus gebaut wird** — sie sind der Unterschied
zwischen einer Zahl und einer belastbaren Zahl:

1. **Eine Person kann an mehreren Standorten stehen.** Jede über Personen aggregierte
   Betriebszahl zählt sie mehrfach; die Summe über alle Betriebe ist größer als die Kopfzahl
   des Unternehmens.
2. **Es gibt hier keine Fluktuationszahl, und das ist kein Versehen.** Die Kennzahl der
   Berichtsliste kommt aus LINA; eine aus Bounti-Konten gerechnete Näherung stand kurz im
   Entwurf und ist wieder entfernt worden (`entscheidungen.md`, B4). Wer eine Karte
   „Fluktuation“ baut, baut sie auf der LINA-Quelle — ~~sobald `lina-fragen d10` gelaufen ist~~
   und die ist seit 29.09.2026 als **gesperrt** gemessen (`lina-api-korrekturen.md`, Korrektur 10);
   die Kopfzahl je Monat (`persozahl`) gibt es, Ein- und Austritte nicht.
3. **Zuweisungen ohne Frist sind keine Pflichtschulungen.** Die Spalte `ohne_frist` steht
   daneben, weil die Schnittstelle kein Pflichtkennzeichen kennt; ist sie groß, ist
   „überfällig" wertlos.
4. **Solange `mart.bounti_zuweisung_stand` Zeilen mit `zustand = 'nie'` führt, ist der
   Bestand unvollständig.** Eine Erfüllungsquote auf halbem Bestand sieht aus wie eine
   schlechte Quote.

```sql
-- Steht der Bestand schon? Erst wenn hier 0 steht, sind die Quoten belastbar.
SELECT zustand, count(*) FROM mart.bounti_zuweisung_stand GROUP BY zustand;

-- Erfüllung je Betrieb im laufenden Monat.
SELECT b.name, s.zugewiesen, s.abgeschlossen, s.ueberfaellig, s.ohne_frist, s.erfuellung_pct
  FROM mart.bounti_schulung_betrieb_monat s
  JOIN core.betrieb b ON b.betrieb_key = s.betrieb_key
 WHERE s.monat = date_trunc('month', current_date)::date AND s.art = 'kurs'
 ORDER BY s.erfuellung_pct NULLS LAST;
```

---

## Bounti-Auswertungssichten (Migration `0097`, 24.08.2026)

Neun weitere `mart`-Sichten, keine neue Tabelle. Die aus `0096` beantworten, **ob die
Anbindung stimmt**; diese beantworten, **was die Daten über die Betriebe sagen**.

| Sicht | Ebene | Inhalt |
|---|---|---|
| `mart.bounti_schulung_person` | Zuweisung | die unterste Ebene — Person, Lerneinheit, Frist, **vier** Zustände |
| `mart.bounti_person_stand` | Person | die Arbeitsliste: wer muss was nachholen, seit wann |
| `mart.bounti_betrieb_stand` | Betrieb | die **Leitsicht**, Stand heute, **alle 141 Betriebe** |
| `mart.bounti_schulung_verlauf` | Betrieb × Monat | die einzige Zeitachse; Monat = der der **Zuweisung** |
| `mart.bounti_lerneinheit_betrieb` | Lerneinheit | die andere Leserichtung: welche Schulung liegt brach |
| `mart.bounti_auditbericht_liste` | Auditbericht | **einschließlich** der Berichte ohne Betrieb |
| `mart.bounti_rolle_betrieb` | Rolle | Kopfzahl je Bereich — die einzige Strukturaussage ohne LINA |
| `mart.bounti_standort_offen` | Standort | die Zuordnungslücke **mit Gewicht** (Köpfe, Zuweisungen, Audits) |
| `mart.bounti_abdeckung` | je Gegenstand | wie viel überhaupt bei einem Betrieb ankommt |

### Vier Dinge, die man wissen muss, bevor man eine dieser Sichten abfragt

**1. `mart.bounti_betrieb_stand` führt auch Betriebe ohne Bounti.** `in_bounti = false`
heißt „wir wissen nichts über diesen Betrieb", nicht „dort ist nichts offen". Wer nach
`ueberfaellig` sortiert, ohne auf `in_bounti` zu filtern, hält 79 leere Zeilen für
vorbildliche Betriebe.

**2. `operativ` filtern.** 13 der 62 zugeordneten Betriebe sind geschlossen, verwaltend
oder ohne Umsatz; an ihnen hängen 6.330 Zuweisungen. Dieselbe Linie wie `0039` für die
Ampeln — nur ohne den Filter sind sie in jeder Rangliste dabei.

**3. `betrieb_key IS NULL` ist kein Datenfehler, sondern der Befund.**
`mart.bounti_schulung_person` und `mart.bounti_auditbericht_liste` führen absichtlich auch
die Zeilen ohne Betriebszuordnung. Am 24.08.2026 sind das 10.369 Zuweisungen und **alle**
133 Auditberichte. Wer sie herausfiltert, bekommt eine saubere Zahl über einen Ausschnitt.

**4. `ohne_frist` gehört neben jede Erfüllungsquote — und meint „offen und ohne Frist".**
Im `CASE` gewinnt `abgeschlossen` vor `ohne Frist`. Kein Fälligkeitsdatum tragen 29.513 der
74.683 Zuweisungen (39,5 %), aber 21.505 davon sind abgeschlossen; offen bleiben 8.008, in
operativen Betrieben 5.832. Wer die andere Zahl braucht, zählt in `core.bounti_zuweisung`
auf `faellig_am IS NULL`.

### Die Gegenprobe von Hand

```sql
-- Deckt sich die Leitsicht mit der untersten Ebene?
SELECT sum(ueberfaellig) FROM mart.bounti_betrieb_stand WHERE in_bounti AND operativ;
SELECT count(*) FROM mart.bounti_schulung_person
 WHERE betrieb_key IS NOT NULL AND operativ AND zustand = 'ueberfaellig';
-- am 24.08.2026 beide: 12.352

-- Was fällt heraus?
SELECT * FROM mart.bounti_abdeckung;
```

An der Sichtbarkeit ändert sich nichts: `mart.bounti_*` ist über die Schemaregel automatisch
sichtbar, `metabase/sichtbarkeit.ts` braucht keinen Eintrag.

## Nulltage, der Rand des Fensters, das Korn der Pflichtartikel (Migration `0100`, 10.09.2026)

**`mart.umsatztag_luecke`** — je Betrieb und Geschäftstag der letzten 120 Tage: Artikelverkauf
kennt Umsatz, Umsatzbericht steht auf null. Die Spur eines Kassenausfalls, dessen Nachlieferung
erst nach dem kurzen Fenster kam. Gemessen beim Anlegen: Aposto Schwetzingen 04.–14.08. und
Enchilada Aschaffenburg 31.07.–10.08., je elf Tage, zusammen 83.000 € netto. Die Sicht ist
zugleich Arbeitsliste des Laufs (`nulltageNachziehen()` liest `zustand = 'faellig'`) und
Prüfgrundlage: die Prüfübersicht zählt **nur `aufgegeben`** — was fällig ist, holt die nächste
Nacht, das ist Betrieb und kein Befund.

```sql
SELECT * FROM mart.umsatztag_luecke WHERE zustand <> 'im Fenster';   -- Erwartung: leer nach einer Woche
```

**`mart.umsatz_lochtag`** (seit `0101`, 14.09.2026) — dieselbe Bauart für den Fall, den die Lücke
oben nicht sieht: **beide** Berichte leer. Die Sicht aus `0039` (Tage der letzten 120 Tage mit
weniger als 60 % der Betriebe mit Umsatz gegen den 28-Tage-Schnitt davor) trägt jetzt am Ende
`alter_tage`, `nachgeholt`, `offen`, `zuletzt_eingereiht` und `zustand` mit denselben fünf
Werten; `lochtageNachziehen()` liest `faellig`, die Prüfübersicht zählt `aufgegeben`. Die ersten
sechs Spalten sind unverändert (`CREATE OR REPLACE VIEW` kann nur anhängen); die Karte „Tage mit
Datenloch" zeigt den Zustand mit. Anlass: 20.–22.07.2026, sieben Wochen null in beiden Berichten.

```sql
SELECT * FROM mart.umsatz_lochtag WHERE zustand <> 'im Fenster';   -- Erwartung: leer nach einer Woche
```

**`mart.nachzuegler_tiefe`** misst den Rand jetzt am konfigurierten Fenster
(`sync.quelle.nachzuegler_tage`, neue Spalten `rand_konfiguriert`, `aenderungen_pct`). Bis
`0100` war `rand` der größte beobachtete Abstand — 60, weil Lauf 1 am 26.07.2026 Tage mit
Abstand 23–60 einmalig holte — und die Prüfzeile „Änderungen am Rand des Fensters" konnte für
keinen LINA-Bericht anschlagen. `am_rand_noch_aenderungen` verlangt jetzt mehr als jeden zehnten
Abruf mit Änderung an den letzten beiden Fenstertagen. Nach dem Deploy wird die Zeile für
`getPersonalkosten` rot (80 % am Tag 22) — das ist richtig; die monatliche Nachlese
(`nachlese_tage`) ist die Antwort darauf, die Zeile bleibt als Messung stehen.

Zwei Vorbehalte beim Lesen der Sicht stehen in ihrem `COMMENT`: die Kurve des
Artikelverkaufsberichts bis zum 10.09. ist Rauschen (`columns` in Zufallsreihenfolge; seit dem
10.09. kanonischer Hash), und ein Betrieb, der erst nach dem Fenster nachliefert, ist hier nur
ein leises Signal — dafür gibt es `mart.umsatztag_luecke`.

**`mart.pflichtartikel_klassifikation_basis`** hat dasselbe Korn wie zuvor, aber `name_roh`
ist `min()` über alle Schreibweisen. Zwei Rohnamen desselben Artikels („Rapsöl 10L" /
„Rapsoel 10L") ließen den CONCURRENTLY-Refresh vom 25.08. bis 10.09. jede Nacht scheitern;
`mart.materialisierung_stand` führte drei Sichten als „veraltet", das Dashboard zeigte zwei
Wochen alte Zahlen. Die elf abhängigen Sichten wurden mit `0100` wortgleich neu angelegt —
Metabase liest `COMMENT ON` nur beim ersten Mal, deshalb tragen alle ihre Kommentare wieder.

**Neue Prüfzeile:** „Umsatz: Nulltag mit Artikelverkauf ausserhalb des Fensters (3x nachgeholt,
bleibt null)". Erwartung 0; `geprueft` ist die Zahl aller Lücken, auch der fälligen.

## `mart.ampel_schwelle` — das Regelwerk zum Nachlesen (Migration `0107`, 20.09.2026)

Solange eine Schwelle für alle galt, war „welche Schwelle gilt hier eigentlich" eine Frage,
die man aus dem Kopf beantworten konnte. Seit der Wareneinsatz je Marke gilt, nicht mehr —
und sie wird bei jedem roten Feld gestellt.

Die Sicht löst die drei Stufen aus `ampel.bewerte()` auf: eine Zeile je Regelwerk, Bereich
und Marke, dazu je Bereich die Zeile **„(alle übrigen Marken)"** — der Rückfall aus
`ampel.regel`, an dem gemessen wird, wer keinen eigenen Satz hat.

```sql
SELECT bereich_name, konzept, gilt, betriebe_operativ
  FROM mart.ampel_schwelle WHERE ist_standard
 ORDER BY reihenfolge, ist_rueckfall DESC, konzept;
```

Drei Spalten, die man kennen sollte:

* **`gilt`** — die Schwelle als lesbarer Satz („grün bis 17,00 · orange bis 19,00",
  „kein Urteil", „je Betrieb aus LINA"). Das Dezimalkomma wird von Hand gesetzt:
  `to_char()` folgt `lc_numeric`, und das steht auf dem Server auf `C`.
* **`ohne_urteil`** — hier wird bewusst nicht bewertet, der Grund steht in `hinweis`.
* **`betriebe_operativ`** — wen die Zeile heute trifft. Beim Rückfall sind das genau die
  operativen Betriebe, deren Marke in diesem Bereich **keinen** eigenen Satz hat. Eine
  Schwelle ohne Betriebe dahinter ist meist ein Rest und kein Regelwerk.

**Keine Historie.** `ampel.regel` führt immer nur den aktuellen Stand; welche Schwelle im
Mai galt, weiß diese Datenbank nicht. Deshalb hat die Sicht keine Zeitachse und die Karte
darauf keinen Monatsfilter (Ausnahme in `uebernehmen.ts` begründet).

### Zwei Sichten, die eine zweite Ursache dazubekommen haben

`mart.round_table_unvollstaendig` trennt seither `fehlt_*` (die Zahl fehlt) von
`ohne_schwelle_*` (die Zahl ist da, die Marke wird hier bewusst nicht bewertet), dazu
`signale_ohne_schwelle` und `grund_ohne_schwelle`. Die sechs `ohne_schwelle_*`-Spalten
bilden die sechs `fehlt_*` vollständig ab, obwohl heute nur `we_bar` belegt ist — wer
morgen einen Bereich aussetzt, braucht die Spalte schon, sonst verschwindet es wieder still.

`mart.ampel_bereich` kennt in `ampel_text` jetzt drei Fälle statt zwei: ein Urteil schlägt
**„– keine Schwelle"** schlägt **„– keine Daten"**. Dazu die Spalten `ohne_schwelle` und
`ohne_schwelle_hinweis`. `ampel IS NULL` heißt damit nicht mehr eindeutig „keine Daten" —
in keinem der beiden Fälle heißt es „in Ordnung".

## `mart.leserolle_pruefung` — hebt eine Funktion den Schutz ihrer Sicht auf? (Migration `0109`)

**Die Regel, die dahintersteht, gilt für jede neue `mart`-Sicht:**

> Eine **Sicht** greift auf ihre Tabellen mit den Rechten ihres **Eigentümers** zu.
> Ein **Funktionsrumpf** mit denen des **Aufrufers** — auch aus einer Sicht heraus.

`mcp_leser` darf `core`, `raw`, `part` und `sync` nicht sehen (`0105`). Solange eine Sicht
selbst dorthin greift, ist das kein Problem: sie tut es mit den Rechten ihres Eigentümers.
Sobald derselbe Zugriff in eine Funktion wandert, ist die Sicht für die Leserolle tot —
und zwar lautlos, denn als Eigentümer getestet läuft alles. Am 20.09.2026 hat das drei
Sichten gekostet, Hergang in `fehlerkatalog.md`.

Zwei Wege heraus, beide in `0109` vorgeführt:

* **Die Auflösung in die Sicht ziehen.** So macht es `ampel.konzept_je_betrieb`;
  `ampel.hauptkonzept()` ist nur noch eine Hülle darum. Der Vorzugsweg.
* **`SECURITY DEFINER` mit festem `search_path`.** Nur, wenn der erste Weg nicht geht —
  bei `mart.quelle_messen()` etwa, weil deren zweiter Zweig die Abfrage dynamisch aus
  `sync.quelle` zusammenbaut.

`mart.leserolle_pruefung` findet den nächsten Fall, **Erwartung: leer**, und steht in
`mart.pruefung_uebersicht`. Sie ist eine Textsuche im Funktionsrumpf: sie findet keinen
Zugriff über dynamisches SQL und keinen über einen Alias. Leer heißt „nichts
Offensichtliches", nicht „bewiesen sauber" — der harte Nachweis sind die zwei Tests in
`mcp/test/ausfuehren.test.ts`, die gegen die echte Leserolle lesen.

**Und die Probe, die nichts beweist:** `SELECT count(*) FROM <sicht>` wertet die
Spaltenausdrücke der Sicht **nicht** aus. Wer so prüft, ob eine Sicht lesbar ist, bekommt
grün und weiß nichts. `SELECT * FROM <sicht> LIMIT 1` nehmen.

## Drei Wachen für die Lesbarkeit der Schicht (Migration `0110`, 21.09.2026)

Die Wache aus `0109` hat ihren eigenen Nachfolgefall nicht gefunden: sie sucht nur unter den
Funktionen **in** `ampel`/`mart`, und `core.geschaeftstag()` steht im gesperrten Schema
selbst. Ergebnis: elf Sichten unlesbar für `mcp_leser`, darunter alle Wettersichten,
`mart.vergleichstag`, die Prüfliste `mart.pruefung_uebersicht` und die Wache selbst. Hergang
und Messung in `fehlerkatalog.md`, die Schemaseite in `datenmodell.md`.

Seither sehen drei Sichten hin, und sie sehen **verschiedene Dinge** — das ist der Punkt,
nicht Redundanz:

| Sicht | Grundlage | findet | findet nicht |
|---|---|---|---|
| `mart.leserolle_pruefung` | `pg_proc` + `pg_depend` | Funktionen in **jedem** Schema, deren Rumpf `core`/`raw`/`part`/`sync` nennt, samt der Sichten, die daran hängen | Zugriff über dynamisches SQL, über eine zweite Funktion dazwischen, über einen Alias |
| `mart.sicht_ohne_leserecht` | `pg_class` + `has_table_privilege` | Relationen in `mart`/`manual`/`ampel` ohne `SELECT` für `mcp_leser` | alles, was ein Recht hat und trotzdem nicht läuft |
| `mart.sicht_defekt` | `mcp.sicht_gesundheit` | was ein `SELECT * … LIMIT 1` **als `mcp_leser`** wirklich nicht lesen konnte — mit SQLSTATE und Meldung | nichts, solange der Lauf läuft. Genau deshalb steht in der Prüfliste eine Zeile, die anschlägt, wenn er älter als 24 Stunden ist |
| `mart.sicht_unklar` | `mcp.sicht_gesundheit` | Proben **ohne Urteil**: Zeitüberlauf nach fünf Sekunden oder ein Fehler ohne SQLSTATE. Kein Defekt, aber der Prüfer warnt — ohne engen Zeitraum läuft so eine Sicht in die 20-Sekunden-Grenze | ob die Sicht mit engem Zeitraum läuft; das weiß erst die Abfrage |

**Erwartung bei allen vier: leer.** Alle vier stehen in `mart.pruefung_uebersicht`.

**Die dritte hat einen eigenen blinden Fleck**, und deshalb ersetzt sie die ersten zwei
nicht: sie liest jede Sicht mit `LIMIT 1`, und bei einer `UNION ALL`-Kette hört Postgres
nach dem ersten Zweig auf. Ein Fehler in einem späteren Zweig fällt damit nur auf, wenn er
beim **Planen** auffällt — nachgemessen am 21.09.2026: dieselbe kaputte Funktion ergab 8
Befunde, solange der Fehler beim Planen entstand, und nur 6, als er erst beim Lesen entstand
(Messung in `fehlerkatalog.md`). **Leer heißt „was die Probe erreicht, läuft".**

**Die dritte ist trotzdem die einzige, die überhaupt etwas beweist**, und sie ist keine Sicht über den Katalog,
sondern eine Momentaufnahme: der MCP-Server probiert stündlich jede Relation aus und legt
das Ergebnis über `mcp.gesundheit_melden(jsonb)` in `mcp.sicht_gesundheit` ab. Das muss der
Server tun und kann nicht in der Datenbank stehen — eine Sicht kann sich nicht selbst
ausprobieren, und wer es als Eigentümer tut, beweist nichts (die Lehre aus `0107`). Kosten,
nachgemessen über 236 Relationen: 1,3 s warm.

**Für eine neue `mart`-Sicht folgt daraus zweierlei**, und beides gehört in die Migration,
nicht in einen guten Vorsatz:

1. **`SELECT mcp.rechte_auffrischen();` am Ende.** Die Standardrechte aus `0105` gelten
   `FOR ROLE <current_user>` und tragen nicht, wenn eine Migration mit einem anderen Zugang
   eingespielt wird.
2. **Die Wirkung als `mcp_leser` nachweisen**, mit `SELECT * … LIMIT 1` und niemals mit
   `count(*)`. `0110` macht es am eigenen Ende vor.

## `mart.verkaufsstelle_abdeckung` und die dritte Zeilenart im Umsatzbericht (Migration `0112`, 22.09.2026)

Seit `0112` trägt `core.umsatzbericht_tag` je Betrieb und Tag **drei Arten** Zeilen: die
Gesamtzeile (`hauptsparte_key` und `verkaufsstelle_key` NULL), je Hauptsparte eine und — neu — je
Verkaufsstelle eine. Die Gesamtzeile ist die mit **beiden** Schlüsseln NULL. Alle bestehenden
Sichten filtern so; `mart.hauptsparte_abdeckung` filterte nur die Hauptsparte und hätte jede
Verkaufsstellenzeile als zweiten Gesamtumsatz gezählt — in `0112` repariert (Spaltenliste
unverändert).

`mart.verkaufsstelle_abdeckung` (ein Monat je Zeile) ist die Gegenprobe zum **ungeprüften**
Parameter `verkaufsstellen`: die Summe der Stellen muss den Gesamtumsatz treffen. `zustand`
nennt die beiden Fehlbilder ausdrücklich („Filter liefert 0 EUR", „LINA ignoriert den Filter").
Eine Zeile in `mart.pruefung_uebersicht` zählt Monate mit `zustand` außer `ok`. Eine fachliche
`mart`-Sicht „Umsatz je Verkaufsstelle" gibt es noch nicht — erst, wenn die Abdeckung stimmt.

## Prüfsichten zu den Betriebsberichten (Migration `0114`, 22.09.2026)

Fünf `mart`-Sichten, alle zum **Import**, keine davon eine fachliche Auswertung — die baut der
nächste Schritt (M5 in `plan-lina-vollabzug.md`). Alle stehen im Katalog mit Körnung und
`thema = 'import'`.

| Sicht | Körnung | Erwartung |
|---|---|---|
| `mart.betriebsbericht_gegenprobe` | Bericht × Betrieb × Abrufzeitraum | `befund` ok; `nachholen` sagt, was der Lauf damit tut — seit `0119` auch `abgeschaltet` (Bericht wird nicht mehr geholt, etwa 88). Seit `0120` `befund = 'vorlaeufig'`: vor der Reife geholt, nicht geprüft. Seit `0121` `befund = 'umsatzbericht lueckenhaft'`: LINAs Summe liegt über unserem Umsatzbericht, und der hat im Zeitraum einen Lochtag oder Nulltag — der Fehler liegt bei uns, kein Nachholen; die Tage stehen in `umsatzbericht_luecke` (letzte Spalte). Eigene Zeile in `mart.pruefung_uebersicht` („Gegenprobe ausgesetzt, Umsatzbericht lueckenhaft"), Erwartung 0, solange kein Lochtag/Nulltag in 60 Tagen liegt |
| `mart.betriebsbericht_luecke` | Bericht × Betrieb × Tag (9–60 Tage alt) | **leer** ab der zweiten Nacht |
| `mart.finanzweg_88_97_abgleich` | Betrieb × Tag × Finanzweg, wo beide Quellen da sind | kein `weicht ab`. Wächst seit 23.09.2026 nicht mehr (88 abgeschaltet, `0119`) |
| `mart.bericht_hinweis` | Bericht × Betrieb × Zeitraum × Text | LINAs eigene Hinweise, kein Importfehler |
| `mart.rabatt_artikel_unaufgeloest` | Betrieb × Monat × Artikelname | so klein wie möglich — die Auflösungsquote |

Drei Zeilen in `mart.pruefung_uebersicht`: Lücken (9–60 Tage), aufgegebene Gegenproben (60 Tage),
88 gegen 97 (60 Tage). Die dritte läuft seit der Abschaltung von 88 (23.09.2026) mit ihrem
60-Tage-Fenster aus: `geprueft` fällt auf 0 — das ist dort kein Ausfall, sondern das Ende der
zweiten Quelle.

**Zwei Fallen für jede spätere Auswertung auf den neuen `core`-Tabellen:**

* `core.finanzweg_tag` trägt dieselbe Zahl aus zwei Berichten (`bericht` 88 und 97). Eine Summe
  über beide ist doppelt.
* `core.rabatt_artikel_tag` und `core.finanzweg_tag` (Bericht 88) tragen den Abrufzeitraum; im
  Betrieb ist er ein Tag. Wer Tage summiert, filtert `zeitraum_bis = geschaeftstag` — der
  Monatsabruf der Abnahme M1 steht sonst daneben.

`mart.betriebsbericht_gegenprobe` rechnet je Abrufzeile gegen den Umsatzbericht. Über die ganze
Historie ist das teuer; die Prüfzeile liest nur die letzten 60 Tage, wer mehr will, filtert
`zeitraum_bis`.

## Kassensichten aus den Betriebsberichten (Migrationen `0117`/`0118`, 23.09.2026)

Bis `0115` lagen die neuen Kassendaten nur in `core` — für den MCP-Zugang (`mcp_leser`) und für
jede Karte unerreichbar. Die Frage, die das Vorhaben ausgelöst hat (*„Wie viele Stück je Artikel
liefen im August über die Glücksrad-Finanzwege 10/25/50 %, je Betrieb?"*), stand damit weiter nur
per Auftrag. Seit `0117` steht sie in `mart` (M5 in `plan-lina-vollabzug.md`).

**Abnahme am 23.09.2026** (Klon `lina_m5_0923` auf Stand `0118`, echte Antworten der 14
Wilma-Wunder-Betriebe, August 2026, gelesen **als `mcp_leser` über `mcp/src/ausfuehren.ts`**): der
Bericht `ka_nachlass_betrieb` (42 Zeilen, 14 Betriebe) summiert sich je Stufe zu **10 %: 149,
25 %: 1.413, 50 %: 7.335**; `ka_nachlass_artikel` mit „Durchstarter" zu **12 / 107 / 432 = 551**;
`aa_nachlass` und die freie Abfrage auf `mart.artikel_nachlass_monat` liefern dieselben Zahlen.
Dieselbe Prüfung steht als Test in `src/sync/betriebsbericht.test.ts` („M5").

### Die Sichten

Jede fachliche Sicht trägt `betrieb_key`, `enc_id`, `betrieb`, `marke` und am **Ende** `operativ`
(wie die Bounti-Sichten, `CREATE OR REPLACE VIEW` kann nur anhängen).

| Sicht | Körnung | Quelle | worauf man achten muss |
|---|---|---|---|
| `mart.finanzweg` | ein Finanzweg | Stamm aus 97 (bis 23.09.2026 auch 88) | `aktion` = Name ohne Prozentzahl, nur bei Nachlässen |
| `mart.finanzweg_namen` | Finanzweg × Monat × Name | `core.finanzweg_stand` | `namen_im_monat > 1`: die Nummer taugt nicht als Schlüssel |
| `mart.artikel_nachlass_tag` | Betrieb × Abrufzeitraum (ein Tag) × Finanzweg × Artikel | 92 | `menge` = Artikel auf Nachlass-Bons, **nicht** Verkauf; nur Zeilen mit Artikelnamen |
| `mart.artikel_nachlass_monat` | Betrieb × Monat × Finanzweg × Artikel | 92 | die Glücksrad-Tabelle |
| `mart.finanzweg_tag` | Betrieb × Tag × Finanzweg | 97, sonst 88 (88 abgeschaltet 23.09.2026, nur noch Rückfall für schon geladene Tage) | **je Betrieb und Tag eine Quelle** (`quelle_bericht`); ~~ein Monat steht erst ab Monatsende + 7 Tagen da~~ der laufende Monat jede Nacht bis zum Vortag, vorläufig (`0120`) |
| `mart.finanzweg_monat` | Betrieb × Monat × Finanzweg | über `…_basis` (materialisiert) | so frisch wie der letzte Lauf |
| `mart.nachlass_monat` | Betrieb × Monat × Finanzgruppe × Aktion × Prozentsatz | 97 (vorher 88/97) | die zwei 25-%-Wege in **einer** Zeile; vollständiger Betrag |
| `mart.zahlart_monat` | Betrieb × Monat × Zahlart | 97 (vorher 88/97) | Summe aller Zeilen = Bruttoumsatz; Trinkgeld/Rückgeld negativ |
| `mart.bon_tag` | Betrieb × Tag | 96 | keine Uhrzeit, keine Nachlässe; Ø-Bon aus Summen neu rechnen |
| `mart.bon_zahlart_tag` | Betrieb × Tag × Zahlart | 96 | über Zahlarten **nicht** summierbar (ein Bon, mehrere Zahlarten) |
| `mart.debitor_monat` | Betrieb × Monat × Debitor | 96 | Partialindex auf `core.bon` |
| `mart.debitorenauswertung_tag` | Betrieb × Tag × Debitor | 86 | Gegenprobe; 86 lieferte am 15.08. dieselben Bons wie 96 |
| `mart.tisch_tag` | Betrieb × Tag × Tisch | 113 | `tisch_id` ist LINAs Kennung, kein Name |
| `mart.tagesabschluss_tag` | Betrieb × Tag × Hauptsparte × Steuersatz | 97 | brutto |
| `mart.monatsaufstellung_tag` | Betrieb × Tag | 90 + 108 | `zahlungen_je_rechnung` nicht mitteln |
| `mart.storno_artikel_monat` | Betrieb × Monat × Artikel × Typ × Grund | 39 | Storno **positiv** |
| `mart.storno_grund_monat` | Betrieb × Monat × Typ × Grund | 39 | `stornoquote_pct` gegen den Bruttoumsatz nach Storno |
| `mart.kellner_monat` | Betrieb × Monat × Kellnernummer | 60, 57 | kein Name; Summe über Kellner ≠ Betriebsumsatz |
| `mart.kellner_umsatz_tag` | Betrieb × Tag × Kellnerblock | 61 | `kellnernummer` nur bei eindeutiger Monatssumme, sonst NULL |
| `mart.kellner_artikel_monat` | Betrieb × Monat × Kellnerblock × Artikel | 53 | immer mit `monat` filtern (Partitionen) |
| `mart.gutschrift` | eine Gutschrift | 57 | LINAs Vorzeichen |
| `mart.betriebsstelle_monat`, `…_hauptsparte_monat` | Betrieb × Monat × Stelle (× Sparte) | 68, 69 | `netto_je_gast` aus Summen |
| `mart.verkaufsstelle_monat`, `…_hauptsparte_monat` | Betrieb × Monat × Verkaufsstelle (× Sparte) | 112, 71 | die belastbare Verkaufsstellenzahl |
| `mart.verkaufsstelle_tag` | Betrieb × Tag × Verkaufsstelle | Konzern-Umsatzbericht (`0112`) | gilt erst, wenn `mart.verkaufsstelle_abdeckung` „ok" sagt |
| `mart.zeitzone_hauptsparte_monat`, `…_feinsparte_monat` | Betrieb × Monat × Sparte × Zeitzone | 76, 75 | ohne Kopfzeilen; nie beide zusammen summieren |
| `mart.unbar_zahlung_monat` | Betrieb × Monat × Betriebsstelle × Zahlart | 99 | `zahlbetrag` positiv |
| `mart.betriebsbericht_ladestand_monat` | Bericht × Monat | Abrufe + Warteschlange | über `…_basis` (materialisiert); **ohne 88** seit `0119` — für die Finanzwege gilt der Stand von 97. Seit `0120` `betriebe_vorlaeufig` am Ende: ein Monat mit vorläufigem Abruf ist „teilweise", live gelesen |
| `mart.betriebsbericht_ladestand` | ein Bericht | darüber | `aussage` hängt der MCP-Server an jede Kassenantwort. Seit `0121` nennen Tagesberichte (T, W) den **Tag** („vollstaendig vom 20.08.2026 bis 16.09.2026"), Monatsberichte Monate; getrennt „vorlaeufig vom … bis …" (97, live), „teilweise geladen: Monate …", „nicht geladen: N Monate … zwischen … und …", am Ende „Stand: …" (Refresh der Basis). Neue Spalten am Ende: `vollstaendig_ab_tag`, `vollstaendig_bis_tag`, `vorlaeufig_von`, `vorlaeufig_bis`, `stand`. `vollstaendig_ab` ist seit `0121` der Anfang der Strecke, die in `vollstaendig_bis` endet (vorher NULL, sobald danach noch eine Lücke kam); Monatsberichte sind erst reif, wenn ihr letzter Tag 9 Tage zurückliegt |

**Jede core-Tabelle aus `0112`–`0115` hat damit mindestens eine lesbare Sicht** (Vollständigkeitsliste
Tabelle → Sicht → Bericht in `datenherkunft.md`, Abschnitt „Betriebsberichte").

### Sechs Regeln, die in den Sichten stecken

1. **Eine Quelle je Betrieb und Tag.** `core.finanzweg_tag` führt 88 und 97 mit denselben Zahlen.
   `mart.finanzweg_tag` nimmt 97, wo es ihn gibt, sonst 88. Seit dem 23.09.2026 wird nur noch 97
   geholt (`0119`); die Regel bleibt, 88 ist Rückfall für die bis dahin geladenen Tage. Die Prüfsicht
   `mart.finanzweg_88_97_abgleich` führt beide nebeneinander und ist im MCP-Katalog gegen `sum()`
   gesperrt.
2. **Der Abrufzeitraum.** 88 und 92 sind Tagesberichte; ein Mehrtagesabruf (Abnahme, Handabruf)
   steht in der Tagessicht mit `tage > 1` und nur dort, wo der Betrieb im Zeitraum **keinen**
   Tagesabruf hat. Karten filtern deshalb `geschaeftstag >= von AND zeitraum_bis <= bis` — ein
   Abruf zählt, wenn er ganz im Zeitraum liegt — und zusätzlich `geschaeftstag <= bis`, damit
   Postgres nur die betroffenen Monate liest.
3. **Artikel gegen Vorgänge.** 92 zählt Artikel (`menge`), 88/97 zählen Vorgänge
   (`anzahl_vorgaenge`). Die Spalten heißen absichtlich verschieden, keine heißt `anzahl`.
4. **Nur Zeilen mit Artikelnamen** in den Nachlass-Sichten (28 von 8.533 Zeilen im August 2026 ohne
   Namen, die Glücksrad-Zahl zählt sie nicht). Den vollständigen Nachlassbetrag führt
   `mart.nachlass_monat`.
5. **Aktionen über `aktion` + `prozentsatz`,** nie über eine Nummer (3501 **und** 3168 sind 25 %
   Glücksrad). `mart.finanzweg_aktion()` und `mart.finanzweg_prozentsatz()` sind reine Funktionen
   ohne Tabellenzugriff — sie laufen mit den Rechten des Aufrufers und brauchen nichts
   (`sicht-gegen-funktionsrumpf`).
6. **Vorzeichen.** LINA führt Zahlungen, Nachlässe und Stornos negativ; in `mart` sind
   `nachlass_*`, `storno_*`, `zahlbetrag` und `betrag` (bei Zahlarten und Nachlässen) positiv.
   Die Zahlarten eines Tages summieren sich damit zum Bruttoumsatz: Wilma Wunder Düsseldorf, August
   2026, 369.841,09 EUR — nachgerechnet am 23.09.2026.

### Leistung in Produktionsgröße — nachgemessen am 23.09.2026

**Datenmenge.** Klon `lina_m5_last` (24 GB), synthetisch auf den **152.782 echten Betrieb-Tagen**
mit Umsatz (79 Betriebe, 5.382 Betrieb-Monate, 2018 bis Juli 2026) aus `core.umsatzbericht_tag`:
`core.rabatt_artikel_tag` 8,41 Mio. (55 Zeilen je Betrieb-Tag), `core.finanzweg_tag` 10,39 Mio.
(34 Finanzwege aus 88 **und** 97), `core.bon` 30,15 Mio. (eine Zeile je echter Rechnung),
`core.betriebsbericht_abruf` 454.626, `core.storno_artikel_monat` 2,69 Mio. (500 je Betrieb-Monat),
`core.kellner_umsatz_tag` 4,2 Mio., `core.gutschrift_kellner` 2,15 Mio. **Nur 24 Monate in voller
Dichte** (Aug 2024 – Jul 2026, der Rest wäre reine Schreibzeit): `core.kellner_artikel_monat`
9,59 Mio. (6.700 je Betrieb-Monat; hochgerechnet auf alle 5.382 Betrieb-Monate ~36 Mio.),
`core.debitor_bon` und `core.tischtransfer_bon` je 8,2 Mio. (hochgerechnet ~30 Mio. je Tabelle). Da
diese Tabellen nach Monat partitioniert sind bzw. über den Tag gefiltert werden, ist für eine
Monatsabfrage die Dichte je Monat entscheidend, nicht die Zahl der Monate. Die Werte sind nicht
fachlich echt, nur in Menge und Verteilung.

**Gemessen über den MCP-Ausführungsweg** (`abfrageAusfuehren`/`berichtAusfuehren` als `mcp_leser`,
also mit Prüfung, Datenstand, Ladestand-Hinweis und Protokoll). „Erster Lauf" ist der erste
Aufruf nach dem Laden — ein echter Kaltstart (Neustart von Postgres, leerer Dateicache) war nicht
möglich, weil die Instanz mit einer parallelen Sitzung geteilt ist.

| Abfrage | vorher | nachher: erster Lauf / warm (DB-Anteil) | Plan-Stichwort |
|---|---|---|---|
| Glücksrad 14 Betriebe × 1 Monat (Bericht `ka_nachlass_betrieb`) | 11,0 s (DB 0,16 s; 10,4 s Ladestand-Hinweis) | 0,50 / 0,21 s (0,17 s) | Seq Scan nur auf `rabatt_artikel_tag_2026_08` |
| Durchstarter je Stufe (`ka_nachlass_artikel`) | 10,4 s | 0,15 / 0,14 s | wie oben |
| Nachlass alle Betriebe × 1 Monat, Monatssicht | 9,3 s bzw. 2,2 s (ohne Ausdrucksindex, 7,8 Mio. Zeilen) | 0,43 / 0,44 s (0,30 s) | Index Scan `rabatt_artikel_tag_monat_idx` je Partition |
| Zahlungsmix eine Marke × 12 Monate (`ka_zahlart_betrieb`) | 13,9 s (DB 2,7 s) | 0,14 / 0,14 s (5 ms) | Bitmap Heap Scan `finanzweg_monat_basis` |
| Zahlungsmix alle Betriebe × Monat × 12 Monate (frei, 12.155 Zeilen) | — | 0,16 / 0,15 s (15 ms) | wie oben |
| `mart.zahlart_monat` 1 Monat | 1,0 s → 6,5 s (Join auf `core.finanzweg` verdarb die Schätzung) | 0,17 s ohne den Join, danach materialisiert | — |
| Nachlasskosten alle Betriebe × 12 Monate | 4,6 s (1 Monat, mit Join) | 0,17 / 0,17 s (31 ms) | materialisiert |
| Storno je Grund alle Betriebe × 12 Monate (`ka_storno_grund`) | 11,4 s (DB 0,68 s) | 0,99 / 0,39 s (0,71 s) | Bitmap Heap Scan `storno_artikel_monat`, LATERAL je Betrieb-Monat in den Umsatzbericht |
| Bonkennzahlen je Tag, 1 Monat, alle Betriebe (frei) | — | 0,18 / 0,18 s (42 ms) | Seq Scan nur auf `bon_2025_03` (335.229 Bons) |
| Zahlarten je Bon, 1 Monat, alle Betriebe | 10,1 s (6,1 Mio. Bons, Unterabfrage las alle Monate) | 0,21 / 0,21 s (73 ms) | Fensterfunktion über (Tag, Betrieb), eine Partition |
| Kellner-Artikel 1 Betrieb × 1 Monat | — | 0,17 / 0,15 s (31 ms) | eine Monatspartition |
| Debitoren 12 Monate | — | 0,96 / 0,19 s (0,81 s) | Partialindex `bon_debitor_idx` |
| Ladestand je Bericht | 10,9 s | 0,15 / 0,13 s (3 ms) | materialisiert |
| `mart.datenstand` (hängt an jeder Antwort) | 14 ms | 0,13 s gesamt (2 ms) | unverändert |

**Alle 35 gemessenen Abfragen blieben unter 1 s**, die längste im ersten Lauf 0,99 s (Storno über
ein Jahr). Die Grundlast des MCP-Wegs ohne Datenbankzeit liegt bei rund 130 ms (Prüfung,
Datenstand, Ladestand, Protokoll). Die Rohdaten der Messung: `messen.ts` im Arbeitsverzeichnis der
Sitzung, nicht im Repo.

### Was dafür gebaut wurde, und warum

| Maßnahme | wogegen | gemessen |
|---|---|---|
| Ausdrucksindex `(date_trunc('month', geschaeftstag::timestamp)::date, betrieb_key)` auf `core.rabatt_artikel_tag` und `core.finanzweg_tag` | Ein Filter auf den **Monat** einer Sicht schneidet keine Partition weg (er liegt auf einem Ausdruck). Die Sichten bilden den Monat mit **genau** diesem Ausdruck — `date` auf `timestamp`, weil nur so `date_trunc` unveränderlich und indexierbar ist | 9,3 s → 0,17 s |
| „Erst verdichten, dann benennen" in allen Sichten mit Gruppierung | Betrieb, Marke und Status in der Gruppierung ließen Postgres jede Zeile nach elf Schlüsseln sortieren | Teil der obigen Zahlen |
| Kein Join auf `core.finanzweg` in `mart.finanzweg_tag` (`art` aus der Zeile abgeleitet, wie im Lader) | verdorbene Zeilenschätzung, Nested Loops | 6,5 s → 0,17 s |
| Fensterfunktion statt zweiter Gruppierung in `mart.bon_zahlart_tag` | ein Datumsbereich wandert über einen Join **nicht** in eine gruppierte Unterabfrage — sie las alle Bons | 10,1 s → 0,07 s |
| LATERAL je Betrieb-Monat in den Umsatzbericht (`nachlass_monat`, `storno_grund_monat`) | dieselbe Falle mit dem Monatsumsatz | — |
| **Materialisiert:** `mart.finanzweg_monat_basis` (183.022 Zeilen, 33 MB) | jede 88-Zeile prüfte, ob es für ihren Tag 97 gibt | 2,7 s → 5 ms; Refresh 32,9 s nebenläufig |
| **Materialisiert:** `mart.betriebsbericht_ladestand_basis` | der Ladestand hängt an **jeder** Kassenantwort | 10,9 s → 3 ms; Refresh 13,9 s nebenläufig |
| Partialindex `bon_debitor_idx` auf `core.bon (betrieb_key, geschaeftstag) WHERE debitor IS NOT NULL` | Debitoren sind selten, ohne Index läse jede Monatsabfrage alle Bons | 0,19 s warm |

**Nicht gemacht, weil nicht nötig:** BRIN (die Tabellen sind nach dem Tag partitioniert, das leistet
mehr), Statistikziele (keine Fehlschätzung nach dem Umbau gemessen), eine Materialisierung von
`mart.artikel_nachlass_monat` (0,3 s für einen Monat über alle Betriebe) und von `mart.bon_tag`
(eine Partition je Monat).

Beide Materialisierungen frischt `betriebsberichtSichtenNachlauf()` auf — in Phase B und nach
Phase C (`importer.md`, „Drei Phasen"). `mart.materialisierung_stand` führt sie unter
`betriebsbericht_sichten_refresh`; `0117` hängt die Einträge an die Sicht an, statt sie
abzuschreiben (sie wurde in `0116` neu gefasst).

### Die Karten lesen nur `mart`

Der MCP-Zugang führt jede Karte als `mcp_leser` aus. Eine Karte auf `core` läuft in Metabase und
scheitert im Chat mit „permission denied". Die neuen Karten (`ka_*`, `aa_nachlass`) lesen deshalb
nur `mart`; `mcp/test/berichte.test.ts` prüft das. Die älteren Artikelaktion-Karten
(`aa_kopf` … `aa_liste_pruefung`) lesen `core.artikelverkauf_tag` und laufen im Chat **nicht**
(`offene-punkte.md`).

## `mart.bewertung_tag` — Bewertungen je Tag (Migration `0122`, 28.09.2026)

Eine Zeile je Betrieb, deutschem Kalendertag und Portal, gezählt aus den Einzelbewertungen.
Wofür: alles, was „im Monat" oder „im Zeitraum" heißt — die Kacheln, Rangliste und Markenbalken
auf *Online-Bewertungen*, `bw_monate` und `bw_monate_zeitraum`. **Nicht** für die Ampel; die
bleibt auf `mart.bewertung_verlauf.schnitt_stand` (Google, kumuliert).

Drei Regeln, die in der Sicht stecken:

* **Schnitt = `sum(sterne_summe) / sum(bewertet)`**, nicht durch `bewertungen`. `bewertungen`
  zählt auch Facebook-Empfehlungen ohne Sterne; sie wären sonst eine Null-Sterne-Stimme.
* **Nie Tagesschnitte mitteln** — die Sicht führt deshalb gar keinen.
* **Über alle Portale nicht gegen den Google-Stand rechnen.** TripAdvisor bewertet rund 0,9
  Sterne strenger; der Monatsschnitt über alle Portale liegt systematisch unter dem Google-Stand.

Leistung auf dem lokalen Stand (173.823 Einzelbewertungen, Klon am 28.09.2026): ein Monat über
alle Betriebe 79 ms, ein Quartal je Marke 18 ms — keine Materialisierung nötig.

## `mart.artikelverkauf` und `mart.datenstand` schneller (Migration `0124`, 28.09.2026)

Spalten und Zahlen unverändert — nur der Weg dahin. Deshalb auch kein neuer MCP-Katalogabzug:
`test/katalog.json` beschreibt Spalten, und die sind gleich geblieben.

| Abfrage (Produktion, 28.09.2026) | vorher | nachher |
|---|---|---|
| Preise einer Marke, eine Woche (`mcp.zugriff` 615) | 26,7 s | 0,27 s |
| `mart.artikelverkauf`, August 2026, alle Betriebe | 4,7 s | 3,6 s |
| `mart.artikelverkauf`, Jahr 2025, alle Betriebe | 33,9 s | 30,3 s |
| `mart.datenstand` nach Befund | 2,07 s | 1,7 ms (Klon; Produktion nach dem Deploy nachmessen) |

`mart.artikelverkauf` bleibt eine Sicht über 27,7 Mio. Zeilen: ohne Zeitraum ist sie weiter
langsam, und die Warnung `zeitraum_noetig` im MCP-Prüfer bleibt richtig. Für Monate und Artikel
ist `mart.artikel_monat` der schnellere Weg.

**Nachtrag 29.10.2026 (`0142`):** Für eine ganze Marke über ein Jahr reichte `0124` nicht.
Neun MCP-Abfragen lagen zwischen 12 und 20 s; in sieben davon steckte `mart.artikelverkauf`, und dort
gingen 18 von 22 s in die zwei Stand-Nachschläge je Tageszeile. Seit `0142` kommt der Stand je
Artikel und Monat aus `mart.artikel_stand_monat_basis`. Die Sicht bleibt live, Spalten und Zahlen
sind unverändert.

| Abfrage (Klon `lina_av_1029`, Daten bis 12.08.2026) | vorher | nachher |
|---|---|---|
| WE-Quote Enchilada ohne Betrieb 39, 13 Monate | 4,7 s | 1,35 s |
| Menge je Warengruppe Enchilada, 14 Monate | 4,9 s | 2,1 s |
| ein Betrieb, eine Woche | 26 ms | 16 ms |
| Refresh `mart.artikel_stand_monat_basis` (597.454 Zeilen, 53 MB), nebenläufig | — | 6,5 s |

Zeilengleich geprüft (`EXCEPT ALL` in beiden Richtungen): 01.07.2025–12.08.2026 alle Betriebe, dazu
das Jahr 2019, in dem 8.824 Zeilen eine geschätzte Warengruppe tragen. Der Rückfallzweig (Sicht gegen
eine leere Materialisierung) ist für Juli/August 2026 ebenfalls zeilengleich. In Produktion lag
derselbe Fall vorher bei 22,3 s. **Nach dem Deploy nachmessen.** Mit der alten Sicht war der Laptop-Klon
rund fünfmal schneller als der Server, deshalb ist das Verhältnis aussagekräftiger als die Sekunden.
Katalog: Die neue Basis steht in `mcp/test/katalog.json`, `mart.artikelverkauf` ist dort unverändert.

**Nachgemessen in Produktion nach dem Deploy von `0142`:** der WE-Fall 22,3 → 11,0 s, aber
`warengruppe = 'Taco-AF'` für Enchilada ab Juni 2025 lag weiter bei 18,1 s (Markenfilter
verschätzt, `docs/offene-punkte.md`). Seit **`0143`** stehen die Warengruppennamen in der Basis:

| Abfrage (Klon) | `0142` | `0143` |
|---|---|---|
| Enchilada, `warengruppe = 'Taco-AF'`, ab 02.06.2025 (43.087 Zeilen) | 7,7 s (alte Sicht) | 1,0 s |
| WE-Quote Enchilada ohne Betrieb 39 | 1,35 s | 1,14 s |
| Refresh, nebenläufig | 6,5 s | 7,4 s |

Erneut zeilengleich geprüft: dieselben Zeiträume, beide Richtungen, Rückfall eingeschlossen.

**Produktion, 29.10.2026 nach dem Deploy von `0143`** (warm, als `cf`):

| Abfrage | vor `0142` | nach `0142` | nach `0143` |
|---|---|---|---|
| WE-Quote Enchilada ohne Betrieb 39, 08.07.2025–26.10.2026 | 22,3 s | 11,0 s | 7,6 s |
| Enchilada, `warengruppe = 'Taco-AF'`, ab 02.06.2025 | — | 18,1 s | 7,8 s |

~~Was bleibt, ist die Suche je Zeile, die die Markenschätzung erzwingt (`docs/offene-punkte.md`).~~
Behoben mit `0144` (`mart.konzept_zuordnung_basis`); Klon: Enchilada 13 Monate 2,27 → 1,62 s,
Taco-AF 1,56 → 1,22 s, `mart.umsatz_tag` Enchilada ab 2025 52 → 19 ms.

**Produktion, 29.10.2026 nach dem Deploy von `0144`** (warm, als `cf`; Schätzung für den
Markenfilter jetzt 22 Betriebe, Zugriff über den Index auf `hauptkonzept`):

| Abfrage | vor `0142` | nach `0143` | nach `0144` |
|---|---|---|---|
| WE-Quote Enchilada ohne Betrieb 39, 08.07.2025–26.10.2026 | 22,3 s | 7,6 s | 5,1 s |
| Enchilada, `warengruppe = 'Taco-AF'`, ab 02.06.2025 | — | 7,8 s | 5,3 s |
| `mart.umsatz_tag` Enchilada ab 2025 (14.652 Zeilen) | — | — | 36 ms |

Die Zeile `mart.konzept_zuordnung_basis` steht in `mart.materialisierung_stand` bis zum ersten
Nachtlauf auf „nie aufgefrischt" — der Merker entsteht erst dort (oder beim ersten Schreiben in
`manual.betrieb_hauptkonzept`, seit `0145` frischt ein Trigger sofort auf). Was an den 5 s bleibt, ist das
Lesen von 1,3 Mio. Tageszeilen über 16 Partitionen plus ein Index-Nachschlag je Zeile in der
Stand-Materialisierung; weniger ginge nur mit einer Verdichtung, die die Tagesfragen nicht mehr
beantwortet (`mart.artikel_monat` gibt es dafür).
`mart.sicht_defekt` ist leer, der MCP-Katalog hat die Basis nachgeladen (257 Sichten).

## Neu und geändert in `mart` (Migrationen `0125`–`0127`, 29.09.2026)

* **`mart.luecke_monat`** — neu: was je Quelle, Betrieb und Monat fehlt. `thema = 'pruefung'`,
  `fehlend` nie über Einheiten summieren (`nicht_aggregieren`).
* **`mart.betrieb_status`** — neuer Wert `fremdkasse`. Karten, die auf `status = 'operativ'`
  filtern, lassen diese Betriebe weiter weg; wo sie hingehören (Bewertungen, BWA, Standort),
  steht jetzt `IN ('operativ', 'fremdkasse')`.
* **`mart.datenstand`** — `letzter_tag` ist der letzte Tag **mit Umsatz**; zwei Spalten angehängt
  (`letzter_geladener_tag`, `status`), zwei Befunde dazu.
* **`mart.wetter_rueckstand`** — Spalte `fehlende_tage` angehängt.
* **`mart.betriebsbericht_ladestand`** — zählt nur Monate ab `mart.betriebsbericht_historie_ab()`.

Katalogabzug (`cd mcp && bun run katalog:abzug`) **nach dem Deploy** gegen Produktion ziehen:
neue Sicht und neue Spalten.

## Das Management-Regelwerk in `mart` (Migration `0129`, 29.09.2026)

Seit `0129` urteilt das Regelwerk `management` (Entscheidungen: `entscheidungen.md`). Für jede
Sicht, die Ampeln zeigt, heißt das: **Personal und Wareneinsatz werden als Abweichung
bewertet**, nicht als Quote. Wer eine Ampel nachvollziehen will, liest die Abweichung, nicht
den Wert.

| Sicht | neu / geändert | Körnung | Was man wissen muss |
|---|---|---|---|
| `mart.round_table_monat` | neu angelegt (materialisiert) | Betrieb × Monat | Hinten angehängt: `personal_budget_pct`/`_quelle`/`personal_abw_pp`, `we_*_soll_pct`/`we_*_abw_pp`, `pk_service/kueche/bar_pct`/`_vj_pct`/`_abw_pp` mit `ampel_pk_*`, `rendite_monat_pct`, `rendite_ytd_pct`, `ampel_rendite`. `ampel_om` bleibt als Spalte und ist leer. `gesamt` zählt nur Ampeln mit `im_gesamturteil`. |
| `mart.round_table_basis` | Spalten angehängt | Betrieb × Monat | Dieselben Bezugsgrößen, ohne Ampel |
| `mart.ampel_bereich` | neu definiert | Betrieb × Monat × Bereich | Neun Bereiche statt sechs (drei Personalbereiche und die Rendite dazu, OM raus); dahinter `bezugswert`, `bezug_art` (Budget / Soll / Vorjahr), `abweichung`, `im_gesamturteil` |
| `mart.round_table_unvollstaendig` | geändert | Betrieb × Monat | `fehlt_om` immer false; `fehlt_pk_service/kueche/bar` hinten angehängt |
| `mart.ampel_schwelle` | geändert | Regelwerk × Bereich × Marke | Zeilen je Marke jetzt auch für ein eigenes Soll; hinten `bezug`, `soll`, `im_gesamturteil` |
| `mart.personal_bereich_monat` | **neu** (materialisiert) | Betrieb × Monat | Personalkosten je Bereich aus dem Monatsabruf: Quote, Euro, Stunden, Effektivität. Drei verschiedene Nenner — **nie addieren** |
| `mart.rendite_monat` | **neu** | Betrieb × BWA-Monat | EBIT ÷ Umsatz, Monat und YTD, aus `getKennzahlen` |
| `mart.bounti_quote_betrieb` | **neu** | Betrieb, Stand heute | Abschluss- und Teilnahmequote mit Ampel, nur bei `datenbasis = belastbar` |

**Die Sichten, die an `round_table_monat` hängen** (`konzept_schnitt_monat`, `standort`,
`round_table_gesamt_wechsel`, `stadt_schnitt_monat`, `round_table_trend`, `ursachen_analyse`,
`marke_vergleich`, `stadt_vergleich`) hat `0129` aus ihrer eigenen Definition in der
Zieldatenbank neu angelegt — mit Kommentaren, Rechten und Indizes. Hängt dort eines Tages eine
weitere, bricht die Migration ab, statt sie still mitzunehmen.

**Refresh:** `personal_bereich_monat` im Round-Table-Nachlauf VOR `round_table_monat`
(`src/sync/round_table.ts`), eingetragen in `mart.materialisierung_stand`. Der Refresh von
`round_table_monat` dauert auf dem lokalen Klon 7,5 s statt 3,9 s (zehn statt sechs
Bewertungen je Zeile).

**MCP:** alle drei neuen Sichten stehen in `mcp.sicht`, dazu zwei Fallstricke
(`schwellen_seit_0129`, `personal_bereich_nenner`); `schwellen_seit_0107` ist abgeschaltet.
Katalogabzug neu gezogen. Als `mcp_leser` jede Spalte gelesen (nicht nur `count(*)`, siehe
`0109`), dazu `mart.round_table(monat)`.

## `mart.betrieb_schliessung_stand` und `betrieb_status` (Migration `0131`, 11.10.2026)

`mart.betrieb_status` kennt `geschlossen` jetzt auch aus `manual.betrieb_schliessung` — solange es
keinen Umsatz nach dem letzten offenen Tag gibt. Wer auf `status = 'operativ'` filtert, verliert
damit geschlossene Betriebe sofort statt erst nach 60 Tagen. Die neue Sicht `mart.betrieb_schliessung_stand`
(eine Zeile je Handpflegezeile, Spalte `zustand`) ist die Prüfsicht dazu; Erwartung `wirkt`.

## Rezepturen in `mart` (Migration `0132`, 15.10.2026)

Vier Sichten, alle für `mcp_leser` lesbar, Thema `rezept` bzw. `import`/`pruefung` im MCP-Katalog:

| Sicht | Körnung | Wofür |
|---|---|---|
| `mart.rezept_position` | Marke × Rezept × Zutatenposition | Was steht in einem Rezept, mit `zuordnung` |
| `mart.artikel_in_rezept` | Marke × Ware × Rezept × Weg | „In welchen Rezepten steckt Artikelnummer X?" — direkt (`ebene` 1) und über Halbfabrikate (`ebene` 2, 3, …), mit `via_rezept` und `pfad` |
| `mart.rezept_stand` | eine Marke | Ladestand und Zustand je Marke (Regel 10), dazu `nicht_gefunden` (HTTP 404, `fehlt_seit`) und `verweise_ohne_rezept` |
| `mart.rezept_zuordnung_pruefung` | Marke × Zuordnung | Anteil der Zutatenpositionen je Zuordnung, Prozentzahl |

Dazu zwei Spalten am Ende von `mart.datenstand` (`rezepte_marke`, `rezepte_zutaten_seit`) und zwei
Zeilen in `mart.pruefung_uebersicht` („Rezepte: Marke mit FoodNotify-Zulauf, aber ohne frische
Rezeptliste oder ohne Zutaten" — Liste älter als 36 h, keine Rezepte oder Zustand `zutaten leer`;
Erwartung 0; „Rezepte: Zutat mit Artikelnummer, die im Einkauf der Marke nie
vorkommt" — Erwartung **konstant**, nicht 0).

**Fallen, die in den Sichten stecken:**

* **`artikelnummer` ist die Lieferanten-Artikelnummer**, nicht die der Kasse. Gegen den Einkauf
  (`mart.einkauf_position`) verbinden, nie gegen Kassenartikel.
* **Rezepte gelten je Marke, nicht je Betrieb.** Den Betriebsbezug gäbe es nur über die
  Kassenzuordnung (`core.pos_artikel`), ~~die leer ist~~ — seit `0155` geladen, vorerst nur Wilma Wunder
  (`mart.pos_artikel_rezept`).
* **Mengen werden über Ebenen nicht multipliziert.** In `mart.artikel_in_rezept` ist
  `menge`/`einheit` die Menge im Rezept, in dem die Ware **direkt** steht (`direkt_rezept`);
  `via_menge`/`via_einheit` sagt, wie viel vom Halbfabrikat im Rezept der Zeile steht. Einheiten
  sind Freitext („cl", „LT", „Schwarzer Portionierer"). Keine Summe über `menge` ohne Filter auf
  `ebene` und `einheit` — als Fallstrick `rezept_ebenen_menge` im MCP-Katalog.
* **Keine Kennzahlregel auf `menge`, `einheit`, `kosten`:** `mcp.kennzahl` gilt im Prüfer für den
  Spaltennamen über alle Sichten, und `menge` ist in `mart.artikel_nachlass_monat` ausdrücklich
  summierbar. Die Ebenenfalle steht deshalb als Fallstrick und über `summen_erlaubt = false`.
* **`kosten`** ist FoodNotifys Wert; Unterrezept-Zeilen tragen oft 0. Die Summe der Zeilen ist
  nicht die Rezeptkosten. Kein Wareneinsatz aus Rezepten in diesem Schritt.
* **Rezeptnamen sind nicht eindeutig** („Sweet & Sour Mix 20 L" zweimal, ältere Fassungen
  bleiben stehen) — über `rezept_key` verbinden (Fallstrick `rezept_join_ueber_name`). Bei Wilma
  Wunder massiv: 300203 trifft 26 Rezepte unter nur drei Namen („m. Erdbeersoße" 13×,
  „o. Erdbeersoße" 7×, „Wunder Erdbeere" 6×; gemessen 15.10.2026 im Klon `lina_rezept_1015`). In
  einer Liste sehen sie aus wie Duplikate. Deshalb führen `rezept_position` und
  `artikel_in_rezept` `rezept_fn_id` und `rezept_erstellt_am` (`artikel_in_rezept` dazu
  `via_rezept_fn_id` und `direkt_rezept_fn_id`); gezählt und gruppiert wird nach `rezept_fn_id`.
  `count(distinct rezept)` zählt Namen, nicht Rezepte (Fallstricke `rezept_namen_zaehlen_*`).

**Gemessen am Einzelabzug Enchilada (2.111 Rezepte, 7.452 Zutaten), geladen über den echten
Ladepfad in einen Vollklon, 15.10.2026:** eingekauft 64,24 % der Positionen, nummer ohne
einkauf 5,98 %, ohne nummer 3,17 %, unterrezept 26,61 %. Wege bis Ebene 5 (5.469 / 5.109 / 3.044
/ 2.125 / 688 Zeilen). `mart.artikel_in_rezept` mit Filter auf eine Nummer ~~0,22 s~~ — gemessen
ohne Bestellpositionen im Klon; **nachgemessen 19.10.2026, synthetisch in Produktionsgröße mit
echten Bestellpositionen, ~1,5–1,9 s** (97 % im `EXISTS` der Spalte `zuordnung` gegen
`core.bestellposition`; der Filter auf `artikelnummer` greift erst nach der Rekursion),
`mart.rezept_zuordnung_pruefung` 0,19 s, `mart.datenstand` unverändert (~0,05 s für die Spalten,
die der MCP-Zugang liest; ~0,35 s für alle Spalten, vor und nach `0132` gleich).

**Nachtrag nach der Probe (15.10.2026):** `archiviert` (Rezept, Unterrezept, `via`) und
`basis_menge`/`basis_einheit` stehen in `rezept_position` und `artikel_in_rezept`; archivierte
Rezepte zählen mit — sie können in aktiven stecken. `mart.rezept_stand` zeigt den Fortschritt des
ersten Abzugs: `rezepte_fn` (FoodNotifys Zahl aus der Liste), `rezepte` (bekannt, mit Verweisen),
`mit_zutaten`, `ohne_zutaten` (Rest), `abzug_pct` (Prozentzahl, nicht über Marken mitteln).

Noch **keine Dashboard-Karte** — die Sichten sind für Postico und den MCP-Zugang gebaut.

## Rezepte: Datenstand je Rezept (Migration `0134`, 19.10.2026)

**Anlass:** Über den MCP-Zugang beantwortete Claude „in welchen Rezepten steckt 300203" und nannte
als Datenstand den 15.10.2026. Es nahm `mart.rezept_stand.aeltester_zutatenabruf`, weil
`mart.artikel_in_rezept` je Rezept keinen Zeitstempel führte. Diese Zahl ist das Minimum über
**alle** Rezepte der Marke. Die Liste wird täglich geprüft, die Zusammensetzung je Rezept im Umlauf
neu gelesen.

Neue letzte Spalten:

| Sicht | Spalten |
|---|---|
| `mart.rezept_position` | `rezept_zuletzt_gesehen` (`zutaten_geholt_am` gab es schon) |
| `mart.artikel_in_rezept` | `zutaten_geholt_am` (Rezept der Zeile), `rezept_zuletzt_gesehen`, `via_zutaten_geholt_am` (Halbfabrikat), `weg_zutaten_geholt_am` (ältester Abruf über den ganzen Weg: **der Datenstand der Zeile**) |
| `mart.rezept_stand` | `ueberfaellig` (Zusammensetzung älter als Umlauf + 2 Tage, ohne 404), `umlauf_tage`, `umlauf_tage_quelle` |

**Regel für Antworten:** Wer einen Datenstand nennt, nennt `zutaten_geholt_am` der betroffenen
Rezepte. In `mart.artikel_in_rezept` ist das das Minimum von `weg_zutaten_geholt_am` über die
gezeigten Zeilen. `rezept_zuletzt_gesehen` belegt nur, dass das Rezept noch existiert, nicht die
Zusammensetzung. Das steht in den Sichtkommentaren, in der Körnung des MCP-Katalogs und als
Fallstrick `rezept_stand_kein_rezeptstand` (`deutung`, Warnung bei jeder Abfrage auf
`mart.rezept_stand`). Der Kommentar von `mart.datenstand.rezepte_zutaten_seit` sagt dasselbe.

**Prüfzeile:** Die Rezept-Zeile in `mart.pruefung_uebersicht` zählt den neuen Zustand
`umlauf ueberfaellig` mit. Erwartung 0. Mehr als 0 heißt, dass der Umlauf nicht nachkommt
(Notschalter, Budget, Phase C bricht ab).

**Laufzeit:** Die Rekursion in `mart.artikel_in_rezept` trägt eine Spalte mehr (`LEAST` je
Schritt) und keinen zusätzlichen Join. ~~Die Laufzeit aus `0132` (0,22 s mit Filter auf eine
Nummer) sollte deshalb bleiben.~~ Die 0,22 s waren ohne Bestellpositionen gemessen.
**Nachgemessen 19.10.2026, synthetisch in Produktionsgröße, ~1,5–1,9 s** mit Filter auf eine
Nummer — 97 % davon im `EXISTS` der Spalte `zuordnung` gegen `core.bestellposition`, weil der
Filter auf `artikelnummer` erst nach der Rekursion greift. Bewusst nicht optimiert (Review
19.10.2026); für den MCP-Zugang liegt das unter der 20-s-Grenze.

`ueberfaellig` misst gegen den Umlauf, den der Importer meldet (`umlauf_tage`, aus
`sync.merker` `rezept_umlauf_tage`, von `rezepteNachfuellen()` bei jedem Lauf geschrieben), plus
zwei Tage, in Berliner Kalendertagen. Hat der Importer nie gemeldet, gilt 14, und
`umlauf_tage_quelle` sagt „rueckfall 14". ~~Fest 16 Tage in der Sicht.~~

## `mart.betrieb_schliessung_stand.abgegeben` (Migration `0133`, 19.10.2026)

Neue letzte Spalte: der Betrieb gehört nicht mehr zur Gruppe und wird nicht mehr abgefragt. Seine
Daten bis zum letzten offenen Tag bleiben in allen Sichten; was LINA davor schon nicht mehr
geliefert hat, fehlt dauerhaft (Lautenschlager: Betriebsberichte ab etwa 05.10.2026).

## `mart.bestellansicht_stand` (Migration `0135`, 19.10.2026)

Je Kostenstelle: Bestellungen mit gescheitertem Positionsabruf (HTTP 500), davon über die
Bestellansicht geladen, ohne Positionen, ohne Ansichtsnummer, und wie viele Ansicht-Positionen ihren
Inhalt entlehnt haben. Erwartung: `ohne_positionen = 0`. Wer Einkaufsmengen in Kilo oder Liter
auswertet: Ansicht-Positionen ohne Vorbild haben keine Gesamtmenge (`menge_unstimmig`), ihre Summe
in Euro ist aber vollständig.

## Kassen-Fehleingaben in den Finanzwegen (Migration `0136`, 20.10.2026)

`mart.finanzweg_tag` lässt an einem Betrieb-Tag mit erkannter Kassen-Fehleingabe **alle
Zahlart-Zeilen** weg (Nachlässe, Umsatz und Statistik bleiben). Damit fehlen sie auch in
`mart.finanzweg_monat` und `mart.zahlart_monat`. Die Monatssumme eines Betriebs ist dann um diese
Tage zu klein, aber nicht falsch verteilt.

- `mart.zahlart_monat.tage_fehleingabe` (angehängt): so viele Tage fehlen in diesem Monat. Der Wert
  steht an jeder Zeile des Betriebs und Monats gleich, also nicht summieren.
- `mart.finanzweg_fehleingabe`: welche Tage, welche Zeile, welcher Betrag (LINAs Vorzeichen), gegen
  welchen Bezug, nach welcher Regel. `in_auswertung` sagt, ob diese Quelle die gezählte ist.
- `mart.pruefung_uebersicht`: „Finanzwege: Tag mit Kassen-Fehleingabe, Zahlarten ausgeblendet
  (60 Tage)“. Bewusst nur 60 Tage, weil die Altfälle für immer stehen bleiben.

Vorher standen etwa bei Schlager Cafe Düsseldorf im März 2026 „Bar gegeben“ mit 555,6 Mrd. EUR und
100 % Anteil in `mart.zahlart_monat`. Regel und Messung: `befunde-datenlage.md`. Der
MCP-Katalogabzug für die neue Sicht steht noch aus (`offene-punkte.md`).

**Tischübergabe ist keine Zahlart mehr** (ebenfalls `0136`). Wo die Kasse Tischübergabe und
-übernahme unter „Übernahme / Übergabe“ statt „Statistik“ führt, standen sie in
`mart.zahlart_monat`, und ihre positive Hälfte zählte im Nenner von `zahlart_anteil_pct` mit
(2.047 Tage, 5,0 Mio. EUR je Richtung). Jetzt `art = 'statistik'` mit LINAs Vorzeichen. Die
Anteile der betroffenen Betriebe steigen dadurch leicht, die Summe der Zahlarten bleibt gleich,
weil sich das Paar aufhob.

`mart.posten_aufgegeben` führt seit `0136` auch Posten mit `ergebnis = 'ladefehler'`, immer als
`endgueltig`.

## Stunde × Sparte in `mart` (Migration `0137`, 23.10.2026)

Drei Sichten, die Spartenkreuzung zu den Stundensichten. Anlass: Abendgeschäft je Betrieb nach
Speisen und Getränken (Wilma Wunder), das Bericht 76 nicht liefern kann (`befunde-datenlage.md`).

| Sicht | Körnung | Hinweis |
|---|---|---|
| `mart.umsatz_stunde_sparte` | Betrieb × Geschäftstag × Stunde × Hauptsparte (Speisen, Getränke) | Spiegel von `mart.umsatz_stunde`, mit Monat, Konzept und Sparte |
| `mart.umsatz_zeitfenster_sparte` | Betrieb × Geschäftstag × Hauptsparte × Zeitfenster aus `manual.zeitfenster` | Spiegel von `mart.umsatz_zeitfenster`; dieselbe Fensterdefinition, Fenster über Mitternacht mit `OR` geschnitten |
| `mart.umsatz_stunde_sparte_pruefung` | Betrieb × Geschäftstag × Hauptsparte | Stundensumme gegen Spartenwert des Umsatzberichts; `befund`: `ok`, `weicht ab` (mehr als 5 Cent), `nicht geladen`, `ohne Vergleichswert`. **Immer nach `geschaeftstag` filtern.** Abgegebene Betriebe (`manual.betrieb_schliessung.abgegeben`, `0133`) fehlen: LINA liefert sie mit Spartenfilter auch rückwirkend nicht mehr (Lautenschlager fehlte in der d5-Antwort vom 23.10.2026 als einziger von 141), sie stünden sonst für immer auf `nicht geladen` |

Vier Regeln:

1. **Nicht mit `mart.umsatz_stunde` oder `mart.umsatz_zeitfenster` summieren.** Dort steht der
   Gesamtumsatz, hier derselbe Umsatz noch einmal nach Sparte. Speisen + Getränke ist zudem kleiner
   als der Gesamtumsatz (Gutscheine, Pfand, Trinkgeld, Sonstiges fehlen). Anteile als Verhältnis
   rechnen. Der MCP-Prüfer warnt davor (Fallstrick `stunde_gesamt_plus_sparte`).
2. **Die Tagesgrenze liegt bei 08:00.** Die Stunden 0–7 gehören ans Ende des Geschäftstags. „Ab 20
   Uhr" ist `stunde >= 20 OR stunde < 8`, nicht `stunde >= 20`; für einen Verlauf nach
   `((stunde + 16) % 24)` sortieren, nicht nach `stunde` (Fallstrick `stunde_sparte_tagesgrenze`).
3. **Vor jeder Zeitreihe den Ladestand ansehen.** Die Historie läuft nachts nach, neueste Tage
   zuerst. Ein Tag ohne Zeile ist bis dahin nicht null, sondern nicht geladen
   (`befund = 'nicht geladen'`, Fallstrick `stunde_sparte_unvollstaendig`).
4. **Eigene Fenster direkt über `stunde` schneiden**, wenn `manual.zeitfenster` die gewünschten
   Grenzen nicht führt (etwa 18–20 und ab 20 Uhr).

**Zwei Zeilen in `mart.pruefung_uebersicht`**, beide über die letzten 60 Tage, ohne die jüngsten
acht (der Rand, an dem LINA den Stundenbericht noch füllt und das Nachzüglerfenster nachholt):

* „Stunde x Sparte: Tag weicht vom Umsatzbericht ab (60 Tage)" — Erwartung 0. Am 26.10.2026 stand
  sie bei rund einem Drittel der Tage — nicht wegen des Spartenfilters, sondern weil der Lader die
  Stunden 0–7 seit jeher einen Tag zu früh schrieb, in **beiden** Stundentabellen. Behoben mit
  `0138`; alle Sichten auf `zeitzonenbericht_stunde` (`umsatz_stunde`, `umsatz_zeitfenster`, die
  Spartenspiegel) zeigen seitdem andere Tageswerte, Monatswerte bleiben bis auf die Monatsränder gleich.
* „Stunde x Sparte: Tag mit Stundenbericht, aber ohne Spartenstunden (60 Tage)" — Erwartung 0.
  **Während des Backfills bedeutet „nicht geladen" hier nur: noch nicht dran.** Die Historie vor den
  60 Tagen ist bewusst nicht in der Zeile (eine Zeile, die monatelang auf Hunderte steht, liest
  niemand mehr, `0071`); sie steht vollständig in `mart.umsatz_stunde_sparte_pruefung`. Bleibt die
  Zeile im 60-Tage-Fenster dauerhaft über null, ist es kein Rückstand mehr und jemand sieht nach
  (Regel 10).

~~Nicht gebaut ist die Karte auf Dashboard ⑪ Zeitfenster (`offene-punkte.md`).~~ **Gebaut am 23.10.2026**, aber nicht auf einem Dashboard ⑪ — ein solches gibt es in `metabase/dashboards.ts` nicht —, sondern auf „Umsatz — Struktur“ (`db_struktur`), Abschnitt Tageszeit: `st_stunde_sparte`, `st_fenster_sparte`, `st_abend_sparte_betrieb`; dazu der Ladestand `dq_stunde_sparte` auf „Datenqualität und Import“. Begründung der Darstellungen in `dashboards.md`, Abschnitt „Stunde × Sparte auf ‚Umsatz — Struktur‘“. Noch nicht nach Metabase übernommen (`uebernehmen.ts`). Die sechs Wilma-Betriebe
ohne Zonen in LINA brauchen diese Sichten nicht: der Stundenbericht kennt keine Zonen. Ihre
fehlende Zoneneinrichtung bleibt eine LINA-Konfiguration des Fachbereichs. Der MCP-Katalogabzug (`mcp/test/katalog.json`) ist wie nach
jeder neuen `mart`-Sicht nachzuziehen (`cd mcp && bun run katalog:abzug`, gegen eine vollständige
Datenbank).

## Kassenblatt-Umsatz in `mart` (Migration `0141`, 28.10.2026)

- **`mart.umsatz_tag.quelle`** und **`mart.umsatz_tag_sparte.quelle`** (angehängt):
  `kassenblatt` heißt, der Betrieb kassiert nicht über LINA, und der Tagesumsatz ist von Hand
  eingetragen. Rechnungen, Gäste, Bons und Brutto sind dort `NULL`. **Für Bon- und
  Gästekennzahlen auf `quelle = 'umsatzbericht'` einschränken**, sonst stehen Zähler und
  Nenner für verschiedene Betriebe. Das MCP warnt davor (Fallstrick `kassenblatt_ohne_bons`,
  Regelart `spalte_verwendet`).
- **`mart.kassenblatt_stand`** (Betrieb × Monat): Monatswert aus „Die letzten Jahre" gegen
  LINAs Kasse und gegen geladene Kassenblatt-Tage. Zustände: `lina-kasse`, `abweichung`,
  `geladen`, `geladen, juenger`, `faellig`, `kein Umsatz`, `vor Historie`. Zugleich die
  Einreihbedingung des Importers. Erwartung: kein `faellig`, das älter als zwei Nächte ist.
  **`abweichung` ist nach dem ersten Lauf (28.10.2026) dreierlei**, nicht nur Kassenwechsel:
  (a) bei fünf Betrieben liegt die Jahresübersicht **dauerhaft** über dem Konzernbericht
  (Median des LINA-Anteils: Park Cafe München 78,6 %, Schlager Cafe Düsseldorf 80 %, Enchilada
  Freiburg 86,9 %, BS Bier & Speisen 94 %, Hamm 95,1 %) — die Ladenakte zählt dort mehr als den
  einen Konzern-Betrieb, vermutlich auf GmbH-Ebene; (b) einzelne Monate, in denen **unser
  Konzernbericht lückenhaft** ist — Juli 2026 (Lochtage 20.–22.07.) bei rund 40 Betrieben,
  Münster Februar 2026 mit 66 %, Aschaffenburg Juli 2026 mit 6 %; (c) der laufende Monat, weil
  die Jahresübersicht den heutigen Teiltag schon führt. Die Sicht ist damit auch eine
  **Gegenprobe für den Konzernbericht**: wo der LINA-Anteil deutlich unter 100 % liegt, fehlt
  bei uns etwas. Nachgemessen in `befunde-datenlage.md`.
- Gefiltert auf `quelle = 'umsatzbericht'` (aus der Zieldatenbank neu gelesen, nur der Filter
  eingesetzt): `mart.umsatz_lochtag`, `mart.verkaufsstelle_abdeckung`,
  `mart.betriebsbericht_luecke`, `mart.betriebsbericht_ladestand_basis`,
  `mart.gaeste_abdeckung` (Gäste zählt nur LINAs Kasse; am Klon stand Bremen sonst mit 70
  Umsatztagen und 0,0 %) und in `mart.pruefung_uebersicht` der Nenner der Zeile
  „Betriebsberichte: Betrieb-Tage mit Umsatz ohne Bericht" (60 geprüft bei 0 auffällig, alles
  Kassenblatt-Tage). Zusammen mit der materialisierten Sicht neu angelegt:
  `betriebsbericht_ladestand`, `…_monat`, `luecke_monat`, `pruefung_uebersicht`, mit Rechten,
  Kommentaren und Eigentümern.
- **`mart.datenstand`**: Befund `Kassenblatt` zwischen „keine BWA gebucht" und „keine
  Artikeldaten", dazu die angehängte Spalte `umsatz_quelle` (`umsatzbericht` / `kassenblatt` /
  NULL). Ohne den Zweig meldete die Sicht Bremen als „keine Artikeldaten" (am Klon
  nachgemessen): mit Umsatz wird der Betrieb `operativ`, und der Zweig „fremde Kasse" aus
  `0125` greift nur ohne Umsatz. „Umsatz veraltet" bleibt davor — ein acht Tage nicht
  gepflegtes Kassenblatt ist genau die Meldung, die jemand lesen soll. `umsatz_quelle` ist
  der Weg, Kassenblatt-Betriebe aus Bon- und Gästekennzahlen zu nehmen, wo keine
  `quelle`-Spalte mitläuft: `mart.umsatz_ytd` (Fallstrick `kassenblatt_ohne_bons_ytd`:
  `gaeste_abdeckung_pct` steht dort auf 0, `bon_schnitt` auf NULL).
- **Nicht gefiltert, mit Absicht:** Round Table, Betriebsstatus, Lückenmonitor, Bewertungs-
  und Bounti-Abgleiche, Umsatzvergleiche. Dort soll der Kassenblatt-Umsatz zählen. Die vier
  Betriebe wechseln damit von `fremdkasse` auf `operativ` — und tauchen in „Round Table:
  operativer Betrieb ohne vollständige Signale" und „Yext: operativer Betrieb mit Umsatz, aber
  ohne Zuordnung" auf, wo sie hingehören. Aposto Wuppertal (ohne Kassenblatt) bleibt
  `fremdkasse`.
- **Katalogabzug:** `mcp/test/katalog.json` ist von Hand um die 0141-Einträge ergänzt, nicht neu
  gezogen. Ein Abzug aus dem lokalen Klon hätte fremde Abweichungen der lokalen Daten
  mitgebracht. Nach dem Deploy gegen die Produktion neu ziehen.


## Schlanke Sichten für Karten, die `core` lasen (Migration `0146`, 04.11.2026)

| Sicht | Körnung | Wofür |
|---|---|---|
| `mart.yext_datenstand` | Yext-Metrik | Bis wann Yext eine Metrik als vollständig meldet, mit `tage_rueckstand` |
| `mart.yext_lauf` | eine Zeile | Der letzte Yext-Lauf: Ende, Fehler, Betriebe, Zeilen, Aufrufe |
| `mart.bewertung_alle` | Bewertung | **Alle** Bewertungen, auch ohne Text, ohne Sterne und in jedem Status — zum Zählen. `mart.bewertung_einzel` zeigt nur LIVE mit Sternen und Text, zum Lesen. Wer Anteile auf `bewertung_einzel` rechnet, zählt still zu wenig |
| `mart.import_fehler_fall` | gescheiterter Abruf | Jeder Fehlversuch des Importers, ganze Historie — immer nach `beendet_am` filtern. Verdichtet: `mart.import_fehler` |
| `mart.artikelverkauf_tag` | Betrieb × Geschäftstag × Artikel | Ohne Namen und Warengruppe, für Abfragen über eine Artikelliste (Artikelaktion). `mart.artikelverkauf` hängt an jede Zeile Stammdaten und ist dafür zu schwer |
| `mart.artikel_stamm` | Artikel | Nummer und Name aus LINA |

`mart.import_naechste` hat dazu am Ende die Spalte `parameter` (bei FoodNotify-Posten benennen
`erpId`, `orderId` und `seite` den Posten). `mart.luecke_monat` meldet Betriebe aus
`manual.betrieb_ohne_regelbetrieb` nicht mehr als „seit mehr als 8 Tagen ohne Umsatz"
(KUZ Mainz, eine Veranstaltungshalle — Umsatz nur bei Veranstaltungen).


## `mart.kassenblatt_stand`: `luecke` und `ergaenzt` (Migration `0147`, 04.11.2026)

Zwei neue Zustände und die Spalte `lina_quote` (am Ende). `luecke`: LINA-Kasse unter der
Monatsübersicht, der Betrieb trifft sie sonst — der Nachtlauf ergänzt die Tage aus dem Kassenblatt.
`ergaenzt`: danach getroffen. `abweichung` heißt seither: der Betrieb weicht dauerhaft ab
(`lina_quote` < 0,75), das wird nicht automatisch gefüllt. In `mart.umsatz_tag` stehen ergänzte
Tage mit `quelle = 'kassenblatt'` und ohne Rechnungen und Gäste — bei Bon- und Gästekennzahlen auf
`quelle = 'umsatzbericht'` filtern, wie bei fremden Kassen.

## Personal je Stunde in `mart` (Migration `0149`, 09.11.2026)

Sechs Sichten auf LINAs Personalplanung (TPAPI), alle live, alle für `mcp_leser` lesbar (Leseprobe
in der Migration). Quelle und Fallen der Herkunft: `datenherkunft.md`; Plan: `plan-tpapi.md`.

| Sicht | Körnung | Wofür |
|---|---|---|
| `mart.personal_stunde` | Betrieb × Geschäftstag × Stunde | Personen, Lohnkosten, daneben der Nettoumsatz derselben Stunde (`umsatz_je_person`, `personalkostenquote_pct`); `wochentag` deutsch, `wochentag_nr` ISO, `stunde_folge` |
| `mart.personal_zeitfenster` | Betrieb × Geschäftstag × Fenster (`manual.zeitfenster`) | Personenstunden, Lohnkosten, Umsatz je Fenster; geht von den **abgerufenen Tagen** aus — ein Fenster ohne Personal steht mit `stunden_besetzt = 0` da, statt zu fehlen; beide Seiten als `LATERAL` über Primärschlüssel |
| `mart.personal_tag` | Betrieb × Geschäftstag | Personenstunden, Lohnkosten, `stunden_besetzt`, erste/letzte besetzte Stunde (in Geschäftstag-Reihenfolge), Tagesumsatz aus dem Umsatzbericht, `stunden_geliefert`, `abgerufen_am` |
| `mart.personal_rueckstand` | Betrieb × fehlender Tag | Die Arbeitsliste des Backfills. **Die Zahl muss von Nacht zu Nacht fallen und 0 erreichen.** `nicht_lizenziert` fehlt hier, sonst ginge sie nie auf 0; `zugang_zustand` erklärt, warum ein Betrieb stehen bleibt. Horizont 365 fest in der Sicht, zusammen mit `TPAPI_HISTORIE_TAGE` zu ändern. listdays-Tage seit `0161` erst ab 2018 (`mart.tpapi_historie_ab()`) |
| `mart.personal_stunde_pruefung` | Betrieb × abgerufener Tag | Zwei Proben (unten) |
| `mart.tpapi_zugang` | Betrieb (alle 141) | `schluessel`, `zustand`, `zuletzt_gefragt`, `zuletzt_erfolg`, `letzter_fehler`, `tage_geladen`, `rueckstand_tage`, `befund`; seit `0150` `tage_mit_umsatz_14`, `tage_mit_schichten_14`, `letzter_tag_mit_schichten` |

**Die Fallen, die man den Sichten nicht ansieht:**

1. **Quoten aus Summen, nie gemittelt.** `personalkostenquote_pct` und `umsatz_je_person(stunde)`
   sind Prozentzahlen bzw. Euro je Zeile; über mehrere Stunden, Tage oder Betriebe aus
   `sum()/sum()` neu rechnen.
2. **Der Geschäftstag beginnt um 08:00.** „Ab 18 Uhr" ist `stunde >= 18 OR stunde < 8`; sortieren
   nach `stunde_folge`, nie nach `stunde`. `erste_stunde`/`letzte_stunde` stehen in
   Geschäftstag-Reihenfolge: `letzte_stunde = 2` heißt 02:00 der Nacht danach.
3. **Leer ist nicht null.** Eine Stunde ohne Zeile fehlt; `stunden_besetzt = 0` und
   `stunden_geliefert = 0` heißen „LINA führt dort niemanden", nicht „niemand war da".
4. **Nur Betriebe mit Schlüssel.** `mart.tpapi_zugang` sagt, wer fehlt und warum
   (`operativ ohne Schluessel`, `nicht lizenziert`, `abgewiesen`, `gebremst`,
   `Schluessel ohne Zulauf`, `Schluessel ohne Schichten`, `nicht operativ`). „Nicht lizenziert"
   ist ein Zustand, kein Fehler. `Schluessel ohne Schichten` (seit `0150`: in 14 Tagen mindestens
   sieben Umsatztage und keine Schicht) heißt: der Betrieb plant nicht in LINA — er fehlt in
   jeder Besetzungszahl, obwohl er läuft (09.11.2026: Rosenheim, Bochum).
7. **`personen` ist die Kopfzahl, `personenstunden` eine Obergrenze** (`0150`). Wer eine
   Viertelstunde in der Stunde arbeitet, zählt 1; die Tagessumme liegt im Median 26 % über LINAs
   eigener Effektivitätsrechnung. Besetzung und Vergleiche zwischen Betrieben, Tagen, Fenstern sind
   in Ordnung; `umsatz_je_personenstunde` nur relativ lesen, nie als absolute Produktivität.
5. **Lohnkosten der Personalplanung ≠ Personalkosten der BWA.** Nicht gegen
   `mart.personal_bereich_monat` oder `mart.round_table_monat` rechnen.
6. **Ein Jahr Historie.** Vor November 2025 gibt es nichts.

**Zwei Proben in `mart.personal_stunde_pruefung` — seit `0150` eine Messung, keine Prüfung.**
Nach dem ersten Lauf (09.11.2026) stand `weicht ab` bei 1.445 von 2.000 Tagen und 23 von 31
Betrieben im Oktober: die TPAPI liefert Kopfzahlen, die Summe liegt **immer** über den
Personenstunden des Scrapers (Median +26 %, je Betrieb +7 bis +57 %). Zu lesen ist der **Faktor je
Betrieb** und ob er ruhig bleibt — nicht `ok`/`weicht ab`. Was die beiden Spalten rechnen, bleibt:
`befund` vergleicht die TPAPI-Lohnkosten
**vom Monatsersten bis zum Tag** mit `pek_gesamt × Tagesumsatz` — nicht den Tag, weil `pek` im
Tagesabruf seit Monatsanfang aufgelaufen ist (`fehlerkatalog.md`; Plan §3.5 sah noch den
Tagesvergleich vor, er wäre an fast jedem Tag `weicht ab` gewesen). Werte: `ok` (≤ 5 %),
`weicht ab`, `ohne vergleich`, `leer`, und `monat unvollstaendig`, solange ein Tag davor fehlt —
verschwindet mit dem Backfill. `befund_stunden` setzt die Personenstunden des Tages gegen
`Umsatz / eff_gesamt` (`eff` ist je Tag nicht aufgelaufen) und ist **die Nachtprobe**, ob die
Stunden 0–7 am richtigen Tag stehen. Beide Proben können abweichen, ohne dass etwas falsch ist: der
Scraper holt `getPersonalkosten` 21 Tage nach, die TPAPI 14, Schichten werden nachträglich
korrigiert.

**Drei Zeilen in `mart.pruefung_uebersicht`:** „TPAPI: operativer Betrieb ohne Schluessel"
(**konstant, nicht null**, bis die Buchungen nachgezogen sind — `offene-punkte.md`), „TPAPI:
Schluessel ohne Zulauf (48 h)" (Erwartung 0, `nicht_lizenziert` ausgenommen) und ~~„Personal je
Stunde: Tageskosten weichen von LINAs Quote ab (60 Tage)" (ohne die jüngsten acht Tage)~~ seit
`0150` „TPAPI: Schluessel ohne Schichten trotz Umsatz (14 Tage)" (Erwartung 0; am 09.11.2026
zwei). Die Kostenzeile stand nach dem ersten Lauf auf 852 von 949 und wäre nie auf null gegangen
(`fehlerkatalog.md`).

**MCP-Katalog.** Körnung und Thema `personal` je Sicht (Prüfsichten `import`,
`summen_erlaubt = false`). Fallstricke: `personal_nur_mit_schluessel_*`,
`personal_leer_ist_nicht_null_*`, `personal_historie_ein_jahr_*`, seit `0150` `personal_kopfzahl_*`
(`deutung` gilt je Sicht, daher die Endungen `_stunde`/`_zeitfenster`/`_tag`) und
`personal_tpapi_gegen_bwa` (`sichten_mischen`). Schwere
`hinweis` gibt es nicht — `mcp.fallstrick.schwere` erlaubt `sperre`/`warnung`. **Nach dem Deploy
und der ersten vollen Nacht den Katalogabzug neu ziehen** (`cd mcp && MCP_DATABASE_URL=… bun run
katalog:abzug`, gegen die Produktion, Weg wie am 29.10.2026).

**Messung** (09.11.2026, synthetisches Jahr, 41 Betriebe, 284.335 Stunden): `personal_stunde` je
Betrieb und Monat 3,4 ms; Melanies Filter auf `personal_zeitfenster` 5 ms;
`personal_stunde_pruefung` seit Juli 89 ms; `tpapi_zugang` 33 ms. Deshalb keine Materialisierung
(Plan D8) — erst, wenn die echten Daten eine Messung verlangen.

## TPAPI Stufe 2a in `mart` (Migration `0151`, 12.11.2026)

Vier Import-Sichten auf den Rohabzug (Journal, Bons, Personal je Tag, Artikelstamm), alle live, alle
für `mcp_leser` lesbar (Leseprobe in der Migration), im MCP-Katalog mit Körnung und Thema `import`,
`summen_erlaubt = false`. **Gebaut gegen die Attrappe, nie gegen das echte LINA gelaufen.** Es sind
Verzeichnis- und Zustandssichten, **keine fachliche Zahl** — den Inhalt von Journal und Bons gibt es
in `mart` erst mit Schritt 2b (`datenherkunft.md`). Deshalb keine neuen Fallstricke. Plan:
`plan-tpapi-stufe2.md`.

| Sicht | Körnung | Wofür |
|---|---|---|
| `mart.tpapi_rueckstand_tag` | Betrieb × Tagesendpunkt × fehlender Geschäftstag | **Die Arbeitsliste von Phase C** — der Importer liest genau diese Sicht, damit Nachladen und Prüfzeile dieselbe Zahl meinen. Muss auf 0 fallen. Betriebe nur mit Team Data (ohne `listdays`) bekommen für `personalkostenprotag` die letzten 365 Tage (`arbeitsliste = 'horizont 365'`). Nicht lizenzierte Module fehlen, sonst ginge die Zahl nie auf 0 |
| `mart.tpapi_rueckstand` | Betrieb × Tagesendpunkt | Die verdichtete Fassung: `tage_liste`, `tage_geholt`, `tage_fehlend`, ältester/jüngster Tag, `letzter_nachladen`, `bekannt_seit`, `stockt`. **Seit `0161` nur Tage ab 2018** (`mart.tpapi_historie_ab()`): vorher Geholtes zählt nicht mit, liegt aber in raw. Seit `0162` `tage_aufgegeben` am Ende: Tage, die LINA in drei Nächten nicht geliefert hat — sie stehen nicht mehr in `tage_fehlend` |
| `mart.tpapi_fehltag` | Betrieb × Endpunkt × Tag | Tage, die LINA im Nachladen mit 5xx beantwortet (`0162`): `zustand` wird erneut versucht / aufgegeben, `versuche`, `naechte`, `letzter_http`. Je Endpunkt zählen — derselbe Tag steht bei Personal je Tag und je Stunde zweimal |
| `mart.tpapi_abruf_stand` | TPAPI-Endpunkt (`art` = `tag` oder `stamm`) | Wie viel liegt roh, `in_core` (~~bis 2b immer 0~~ seit `0153` der aktuelle Laderstand), `geaendert` (Tage, deren Inhalt sich nach dem ersten Abruf noch änderte — die Messung, ob das Dreitagesfenster reicht), `bytes`, `leer`, `ladefehler` |
| `mart.tpapi_zugang_modul` | Betrieb (alle) × Modul (`personal`, `revenue`, `artikel`) | Schlüssel, Zustand, letzter Erfolg, `befund`. **Neben** `mart.tpapi_zugang`, nicht an seiner Stelle: dort ist `befund` der des Personalmoduls mit „Schluessel ohne Schichten" (`0150`), und Spalten für zwei weitere Module hätten aus einem `befund` drei gemacht. Schwelle für „ohne Zulauf": 48 h für `personal`/`revenue`, 192 h für den wöchentlichen Artikelstamm |

**Fallen, die man den Sichten nicht ansieht:**

1. **Geholt heißt roh gesichert, nicht ausgewertet.** `tage_geholt` und `eintraege` sagen nichts
   darüber, ob ein Tag in einer Auswertung steht (`in_core`, ~~bis 2b immer 0~~ seit `0153` gefüllt).
2. **`tage_fehlend = 0` kann heißen: nichts gefragt.** Ein Betrieb ohne Schlüssel oder ohne
   gebuchtes Modul steht gar nicht in `mart.tpapi_rueckstand`; `mart.tpapi_zugang_modul` sagt warum.
   `arbeitsliste = 'keine liste'` heißt: Sales Data gebucht, `listdays` noch nie erfolgreich.
3. **`bytes` ist nicht der Plattenplatz** — der JSON-Text vor der Kompression, bei `tag` der jüngste
   Rohsatz je Tag.
4. **`stockt`** = es fehlt etwas, die Arbeitsliste ist älter als 48 h, und seit 48 h kam kein Tag
   aus dem Nachladen dazu (erster Abruf eines Tages, der dabei mehr als drei Tage zurücklag). Das
   Nachladen läuft nicht (`TPAPI_NACHLADEN_JE_LAUF = 0`, Zeitgrenze, 429) oder hängt an einem Tag,
   den LINA nicht liefert.
5. Die Endpunktliste steht in beiden Rückstandssichten als `VALUES` (eine Sicht kann das Register
   in `src/tpapi/endpunkte.ts` nicht lesen); `endpunkte.test.ts` prüft, dass beide übereinstimmen.
   Wer einen Tagesendpunkt aktiviert, ändert die Sichten mit.

**Zwei neue Zeilen in `mart.pruefung_uebersicht`**, beide können auf null gehen:

| Zeile | Erwartung |
|---|---|
| „TPAPI: Rohabzug-Rueckstand faellt nicht (48 h)" (`mart.tpapi_rueckstand`) | **0.** `geprueft` = Betrieb-Endpunkte mit Rückstand, `auffaellig` = die mit `stockt`. Gebaut ohne Verlaufstabelle: „fällt nicht" heißt „kein Tag aus dem Nachladen seit 48 h" |
| „TPAPI: Modul Umsatz/Artikel mit Schluessel ohne Zulauf" (`mart.tpapi_zugang_modul`) | **0** (`nicht lizenziert` ausgenommen, das ist ein Zustand). Das Personalmodul steht dort nicht — dafür gibt es seit `0149` „TPAPI: Schluessel ohne Zulauf (48 h)" |

**~~Nicht gebaut, mit Absicht:~~ (seit `0153` gebaut, siehe „TPAPI Stufe 2b in `mart`“)** die Zeile „Rohsätze ohne `core` älter als 48 h" aus Plan §4. In 2a
stünde sie dauerhaft auf „alles" (`0071`: eine Zeile, die nie auf null gehen kann, liest niemand);
sie kommt mit Schritt 2b. Dasselbe gilt für alles Fachliche (Stunde × Artikel × Sparte, Gäste je
Bon, Kellner, Storno, Nachlass je Position, Arbeitsstunden und Zuschläge je Tag).

**Nach dem Deploy:** den MCP-Katalogabzug neu ziehen (`cd mcp && MCP_DATABASE_URL=… bun run
katalog:abzug`, gegen die Produktion), `mcp.achsen_ableiten()` hat die vier Sichten schon
aufgenommen, die Abzugsdatei nicht.

## Speicherwächter in `mart` (Migration `0152`, 12.11.2026)

Die Frage des Betreibers: **wann muss der Server hochskaliert werden?** Zwei Sichten auf
`sync.speicher_messung` (eine Zeile je Nachtlauf, `importer.md`, Abschnitt „Der Speicherwächter"),
beide für `mcp_leser` lesbar, ohne dass er `sync` sieht: eine gewöhnliche Sicht prüft Tabellenrechte
gegen ihren Eigentümer. Funktionen im Rumpf laufen dagegen mit den Rechten des Aufrufers („Sicht
gegen Funktionsrumpf") — deshalb steht die Zeitzone als Text `'Europe/Berlin'` in den Sichten und
nicht als `core.geschaefts_zeitzone()`. Im MCP-Katalog mit Thema `import`, `summen_erlaubt = false`.

| Sicht | Körnung | Wofür |
|---|---|---|
| `mart.speicher_stand` | **eine Zeile, immer** — auch ohne Messung | Der jüngste Stand: frei in GB und %, belegt, Datenbank, `raw`, Verbrauch je Tag über 7 und über 2 Tage, die Prognose, Tage und Datum bis zur Warnschwelle und bis voll, `befund`, `befund_text`, die Schwellen als Spalten, die zehn größten Relationen (`groesste`) und Bytes je Schema. `/status`, die Nachricht nach dem Lauf, die Karte und der MCP-Zugang lesen **diese eine Zeile** |
| `mart.speicher_verlauf` | Messung (eine je Nachtlauf) | frei, belegt, Datenbank, `raw`, dazu die Änderung gegen die Messung davor (`verbrauch_gb`, `db_zuwachs_gb`, `raw_zuwachs_gb`, `tage_seit_vorher`) — für die Verlaufskarte |

**Wie gerechnet wird.**

* **Prozent wie `df -h`:** frei / (belegt + frei). Die Root-Reserve des Dateisystems zählt weder als
  belegt noch als frei; „0 % frei" heißt wirklich, PostgreSQL kann nicht mehr schreiben. GB sind wie
  bei `df -h` 1024³ Bytes. Am 12.11.2026 wären das 99 / (46 + 99) = 68,3 % frei gewesen.
* **Verbrauch = Abnahme des freien Platzes**, nicht Zuwachs der Datenbank: auf der Platte liegen auch
  Images, Build-Cache und Logs, und voll läuft die Platte. Der Datenbankzuwachs steht daneben
  (`db_wachstum_7t_gb_tag`), damit man sieht, wer verbraucht.
* **Zwei Fenster, die Prognose nimmt den größeren Verbrauch.** 7 Tage (Bezugsmessung mindestens 6,5
  Tage alt), 2 Tage (mindestens 36 h); zwölf Stunden Toleranz, weil der Lauf nicht jeden Tag zur
  selben Minute endet. Gibt es noch keine so alte Messung, gilt die älteste, die mindestens 20 h
  zurückliegt. Bei einer einzigen Messung gibt es keinen Verbrauch und kein Datum — der Befund folgt
  dann nur dem Prozentsatz.
* **Kein Wachstum (oder schrumpfend) heißt kein Datum**, `tage_bis_voll` NULL — keine Division durch
  null, kein „in 9.999 Tagen".

**Die Stufen** (Begründung der Zahlen in `entscheidungen.md`, 12.11.2026), schlechteste zuerst:

| `befund` | wann | `/status` |
|---|---|---|
| `keine messung` | keine Messung, die jüngste älter als 48 h, oder die Platte war nicht messbar | Störung; Warnung nur vor der allerersten Messung (nach dem Deploy, endet mit dem nächsten Lauf) |
| `falsche platte` | Datenbank größer als der belegte Teil der gemessenen Platte | Störung — der Wächter ist blind |
| `dringend` | unter 10 % frei, oder voll in unter 10 Tagen | Störung |
| `hochskalieren` | unter 25 % frei, oder voll in unter 30 Tagen | Störung |
| `beobachten` | die Warnschwelle (25 % frei) in unter 60 Tagen | Warnung |
| `ok` | sonst | ok |

**„Voll" heißt 10 % frei, nicht 0 Bytes.** PostgreSQL braucht Luft: `VACUUM FULL` und jede
Tabellenumschreibung legen die Tabelle neben der alten noch einmal an, `REFRESH MATERIALIZED VIEW
CONCURRENTLY` baut die ganze Sicht daneben neu, WAL wächst bei großen Schüben über `max_wal_size`,
große Sortierungen schreiben temporäre Dateien, und jeder Deploy baut ein Image auf derselben
Platte. Läuft die Platte wirklich voll, hält PostgreSQL an.

**Die Schwellen sind Konstanten in der Sicht**, als Spalten mitgeliefert (`voll_pct`,
`warnschwelle_pct`, `voll_gb`, `warnschwelle_gb`) — keine Parametertabelle in `manual`, damit niemand
einen lästigen Alarm in Postico still leiser dreht. Prozentschwellen skalieren mit der Platte: nach
dem Hochskalieren ist nichts anzupassen.

**Prüfzeile in `mart.pruefung_uebersicht`:** „Speicher: hochskalieren, keine Messung oder falsche
Platte" — `geprueft` immer 1, `auffaellig` 1 bei `hochskalieren`, `dringend`, `keine messung`,
`falsche platte`. **Erwartung 0.** `beobachten` zählt bewusst nicht: das ist ein Termin, kein
Befund, und eine Zeile, die den ganzen Rohabzug über auf 1 stünde, liest niemand (`0071`). Auf einer
Datenbank ohne Nachtlauf (lokale Klone) steht sie dauerhaft auf 1 — richtig so, dort misst niemand.

**Nach dem Deploy:** den MCP-Katalogabzug neu ziehen (`cd mcp && MCP_DATABASE_URL=… bun run
katalog:abzug`, gegen die Produktion); `mcp.achsen_ableiten()` hat die zwei Sichten aufgenommen, die
Abzugsdatei nicht.

## TPAPI Stufe 2b in `mart` (Migration `0153`, 12.11.2026)

18 neue und zwei geänderte Sichten auf `core.kassenjournal`, `core.kassenbon`, die Personalkosten je
Tag, die Prognose und den Kassenstamm. Alle live (keine Materialisierung — keine Messung verlangte
eine, Plan §8), alle für `mcp_leser` lesbar (Leseprobe in der Migration als `mcp_leser`, `SELECT * …
LIMIT 1`), im MCP-Katalog mit Körnung und Thema. ⚠️ **Gebaut gegen die Attrappe, nie gegen das echte
LINA gelaufen: keine dieser Sichten ist an echten Journalzeilen gemessen.** **Es gibt noch keine
Karte** (B16: erst, wenn der Abgleich mit echten Daten gemessen ist), und **der MCP-Katalogabzug
(`mcp/test/katalog.json`) ist noch aus der Produktion zu ziehen** (`cd mcp && MCP_DATABASE_URL=… bun
run katalog:abzug`, gegen eine vollständige Datenbank) — `mcp.achsen_ableiten()` hat die Sichten
aufgenommen, die Abzugsdatei nicht. Plan: `plan-tpapi-stufe2.md` §5.

**Gemeinsame Falle aller Sichten dieses Abschnitts:** sie zeigen nur **Betriebe mit TPAPI-Schlüssel**;
Journal- und Bonsichten zusätzlich nur Geschäftstage **im Horizont** (24 Monate,
`mart.tpapi_core_stand.horizont_ab`; Personalkosten je Tag, Prognose und Stamm haben keinen). Ein
fehlender Betrieb oder Monat heißt **nicht** null; wer fehlt, sagt `mart.tpapi_zugang_modul`.

**Die Auswertung**

| Sicht | Körnung | Falle |
|---|---|---|
| `mart.kassenjournal_position` | Betrieb × Geschäftstag × Journalzeile | **Buchungsliste mit Saldo null:** `sum(betrag_brutto)` ohne Filter ist 0, `count(*)` zählt Zahlungen als Positionen. Umsatz nur über `zeilenart = 'umsatz'` — und das ist eine **Hypothese** (Fallstrick `kassenjournal_saldo_null`, **Sperre**, `…_deutung_hypothese_position`, Warnung). Immer einen Bereich auf `geschaeftstag` setzen, **auch** bei Gruppierung nach `monat` (Sperre `kassenjournal_ohne_zeitraum`: der Filter auf `monat` schließt keine Partition aus, 2,6 s gegen 1,2 s bei 5 Mio. Zeilen, mit Historie mehr). Nach `stunde_folge` sortieren (8 Uhr = 0), nicht nach `stunde`. `tag_fehleingabe` an der Zeile: solche Tage aus Zahlungssummen nehmen. Warengruppe/Hauptgruppe aus dem Kassenstamm, **keine Sparte aus dem Umsatzbericht** (Abweichung 19) |
| `mart.kassenbon` | Betrieb × Geschäftstag × Bon | **`abrechnung = 'BILL'`** für Bons und Gäste je Bon, `EMPTY` sind Tische ohne Buchung (Fallstrick `kassenbon_leere_tische`). `gaeste = 0` heißt „nicht eingetragen“. Der Betrag eines Bons steht nicht hier, sondern über `bon_id` aus der Positionssicht. Kein Debitorentext, keine Postleitzahl |
| `mart.personalkosten_tag` | Betrieb × Geschäftstag | **Lohnkosten der Personalplanung, nicht die der BWA** (Fallstrick `personalkosten_tag_nicht_bwa`, Warnung bei Mischung). `tag_leer` = LINA führt niemanden. `lohnkostenquote_pct` und `umsatz_je_arbeitsstunde` über Tage **aus den Summen neu rechnen, nicht mitteln**. `kopfzahl_ueber_arbeitsstunden_pct` misst die Obergrenzen-Aussage aus `0150` |
| `mart.umsatzprognose_tag` | Betrieb × Geschäftstag | LINAs Zahl. **`prognose_grundlage = 'vorab'`** (letzter Wert vor 08:00) ist die einzige Trefferquote; `nachtraeglich` ist nicht als Güte der Prognose zu lesen. `abweichung_pct` nicht mitteln. `tage_voraus_erstmals` misst, ob LINA Zukunftstage liefert |
| `mart.kassenartikel` | Betrieb × Kassenartikel | `fixedwe` ist **keine Marge** (Regel 5, Fallstrick `fixedwe_keine_marge_artikel`). Nicht `core.artikel` |

**Die Abgleichsichten (S10) — das Instrument, an dem sich entscheidet, ob man dem Journal glaubt.**
Alle sind von den **geladenen Journaltagen** getrieben und greifen je Tag über die Primärschlüssel in
die Gegenstücke (ein Datumsfilter wandert bis in die Abrufzeilen, dieselbe Lehre wie `0117`).
**Treffer = höchstens 5 Cent**, `nah` = höchstens 1 %; die **letzten sieben Tage zählen nicht**
(`vorlaeufig`: LINA füllt den Umsatzbericht noch). Immer nach Zeitraum bzw. `monat` filtern.

| Sicht | Körnung | Vergleicht | Falle |
|---|---|---|---|
| `mart.kassenjournal_umsatz_abgleich` | Betrieb × Geschäftstag | Journalumsatz nach der **Deutung** gegen den Umsatzbericht (Gesamtzeile, **nur** `quelle = 'umsatzbericht'`, nicht das Kassenblatt), daneben **zwei Kandidaten** (`kandidat_nur_boniert`, `kandidat_ohne_nachlasszeilen`) | `befund`: trifft / nah / weicht ab / beide leer / ohne umsatzbericht / fehleingabe. `journal_saldo` muss 0 sein. `zeilen_unbekannt > 0` heißt: eine Finanzwegnummer fehlt in `core.finanzweg`, die Umsatzsumme kann unvollständig sein |
| `mart.kassenjournal_finanzweg_abgleich` | Betrieb × Geschäftstag × Finanzweg | Journal gegen Bericht 97 (`core.finanzweg_tag`) | Am 07.11.2026 traf das für Aposto Aalen **jeden** Finanzweg auf den Cent — an einem Betrieb, an einem Tag. `nachlass an der position` ist **kein** Fehler: im Journal steht der Nachlass an der Position |
| `mart.kassenbon_abgleich` | Betrieb × Geschäftstag | abgerechnete Bons und Gäste gegen Bericht 96 und den Umsatzbericht | 96 zählt stornierte Rechnungen getrennt (`trifft mit stornierten`). Ob 96 jeden Bon der Kasse führt und der Umsatzbericht Gäste genauso zählt, ist nicht gemessen |
| `mart.kassenjournal_nachlass_abgleich` | Betrieb × Geschäftstag | Nachlasszeilen gegen 97 und den Rabattbericht 92 | **Nicht gegeneinander addieren:** 97 zählt Vorgänge, 92 Artikel, das Journal Zeilen. Ob die Zeile der Nachlassbetrag oder die rabattierte Position ist, ist offen |
| `mart.kassenjournal_storno_abgleich` | Betrieb × **Monat** | Sofortstorno und Storno mit Grund gegen Bericht 39 | Monatlich, weil 39 nur je Monat geholt wird; ein unvollständiger Monat (`tage_mit_journal`) kann nicht treffen. Ob ein Sofortstorno doppelt zählt, ist offen |
| **`mart.kassenjournal_abgleich_monat`** | Betrieb × Monat | verdichtet: Anteil treffender Tage je Abgleich | **Die Zahl:** `umsatz_trifft_pct` nahe 100 bei allen Betrieben. Steht ein `kandidat_*_pct` höher, ist die Deutung in `mart.kassenjournal_zeilenart()` zu ändern — und nirgends sonst. Immer nach `monat` filtern. Prozentzahlen |

**Messsichten für die Annahmen** (`pruefung`, nach dem ersten Lauf zu lesen): `mart.kassenjournal_finanzweg_stamm`
(Betrieb × Finanzweg: Name im Kassenstamm über Nummer **und** id gegen Bericht 97; `befund`),
`mart.kassenjournal_stamm_pruefung` (Betrieb × Monat; **immer nach `monat` filtern**, die Sicht zählt das
Journal), `mart.kassenartikel_fixedwe_abgleich` (`fixedwe` gegen `fixer_we`; `gleich` / `abweichend` /
`ohne wert` / `nur kasse`; **nur Messung, keine Marge, nicht in Auswertungen verwenden**) und
`mart.kassenjournal_fehleingabe` (Journal: Finanzweg außer Boniert mit mindestens 1 Mio. EUR am Tag,
dazu die Erkennung aus `0136` an Bericht 97).

**Zustand des Imports:** `mart.tpapi_core_stand` (je Endpunkt: `roh_gesichert`, `in_core`,
`ausserhalb_horizont` — **eine Entscheidung, kein Rückstand** —, `wartend`, `wartend_ueber_48h`,
`ladefehler`, `ladefehler_endgueltig`, `auffaellig`, `bytes_ausserhalb_horizont`), `mart.tpapi_core_befund`
(je Rohsatz mit Ladefehler oder Auffälligkeit, ohne Inhalt der Antwort; leer ist der Normalfall) und
`mart.umsatzprognose_rueckstand` (Betrieb × fehlender Monat der Prognose-Historie, muss auf 0 fallen).
Geändert: `mart.tpapi_abruf_stand.in_core` zählt nur den aktuellen Laderstand; `mart.personal_rueckstand`
reicht bis zur Tiefe von `listdays` (Spalte `arbeitsliste`).

**Drei neue Zeilen in `mart.pruefung_uebersicht`**, alle können auf null gehen:

| Zeile | Erwartung |
|---|---|
| „TPAPI: Rohsaetze im Horizont ohne core, aelter als 48 h“ | **0.** Rohsätze **ausserhalb** des Horizonts zählen nicht mit |
| „TPAPI: Ladefehler raw -> core“ | **0** |
| „TPAPI: Journal/Bons mit unerwartetem Feld, Saldo oder Zeitpunkt (14 Tage)“ | **0.** Jeder Treffer ist eine Abweichung von der Formprobe, kein Datenfehler an sich |

**Fallstricke im MCP-Prüfer (12 neue in `mcp.fallstrick`, nur bekannte Regelarten):** Sperren —
`kassenjournal_saldo_null` (Filter auf `zeilenart`), `kassenjournal_ohne_zeitraum` (Bereich auf
`geschaeftstag`); Warnungen — die Deutung als Hypothese, `kassenbon_ohne_zeitraum`,
`kassenbon_leere_tische`, `kassenbon_nur_mit_schluessel`, Journal gegen Umsatzbericht mischen,
`umsatzprognose_ist_lina`, `personalkosten_tag_nicht_bwa`, `personalkosten_tag_planung`, die zwei
`fixedwe_keine_marge_*`. Zwei ältere Fallstricke (`personal_historie_ein_jahr_*`) sind auf „so tief
wie die Kasse, Rückstand wird nachgeladen“ umgeschrieben.

**Karten: keine.** Erst, wenn `mart.kassenjournal_abgleich_monat` an echten Daten sagt, ob die Deutung
trifft. Eine Karte „Umsatz aus dem Journal“ vorher wäre eine plausibel aussehende, ungeprüfte Zahl.

## LINAs Umsatzprognose als Vergleichsbasis in `mart` (Migration `0154`, 12.11.2026)

Sechs neue Sichten auf `core.umsatzprognose_beobachtung` (Verlauf je Betrieb, Tag und Wert). Anlass:
Brainfood will eigene Prognosen gegen LINAs stellen, je Vorlauf (`entscheidungen.md`, 12.11.2026).
Alle live (gemessen auf dem Klon mit ~170.000 Verlaufszeilen: Vorlauf für 30 Tage 0,25 s, Güte eines
Monats 0,95 s), alle für `mcp_leser` lesbar (Leseprobe in der Migration), im MCP-Katalog mit Körnung.
⚠️ **Gebaut gegen die Attrappe, nie gegen das echte LINA gelaufen.** **Keine Karte** — erst, wenn
Vorabwerte über einige Wochen vorliegen. **MCP-Katalogabzug** (`mcp/test/katalog.json`) wie bei 0153
noch aus der Produktion zu ziehen.

| Sicht | Körnung | Falle |
|---|---|---|
| `mart.umsatzprognose_vorlauf` | Betrieb × Geschäftstag × Vorlauf | **Jeder Tag steht bis zu achtmal da** (Vorlauf 0, 1, 2, 3, 7, 14, 28 und einmal `nachtraeglich` mit `vorlauf_tage` NULL) — nie ohne Filter auf `vorlauf_tage` bzw. `grundlage` summieren (Fallstrick `umsatzprognose_vorlauf_mehrfach`). Für Fehlermaße **`vergleichbar = true`** (Fallstrick `…_vergleichbar`), `ausschluss_grund` sagt warum nicht. **`fehler_netto = Prognose − Ist`** (positiv = LINA zu hoch) — die umgekehrte Richtung von `mart.umsatzprognose_tag.abweichung_netto`; `fehler_pct` vom Ist. `grundlage = 'nachtraeglich'` ist bis zur Freigabe keine Aussage über LINAs Prognose (Fallstrick `…_nachtraeglich`) |
| `mart.umsatzprognose_guete` | Betrieb × Monat × Grundlage × Vorlauf | MAE, MAPE, WAPE, Bias über vergleichbare Tage. **Prozente nicht mitteln**: für Marke, Quartal, Gruppe aus `summe_fehler_abs_netto`, `summe_ist_netto`, `summe_fehler_netto`, `summe_ape_pct`, `tage` neu rechnen. WAPE ist das Maß für den Vergleich zweier Prognosen (umsatzgewichtet); MAPE gewichtet jeden Tag gleich und wird von schwachen Tagen getrieben. Über Vorläufe nie summieren (Fallstrick `umsatzprognose_guete_vorlauf`) |
| `mart.umsatzprognose_nachher` | Betrieb × Geschäftstag | Nur Tage mit Vorabwert **und** Beobachtung nach dem Tag: `unveraendert`, `aenderung_netto`, `aenderung_pct` (vom Vorabwert), `wechsel_ab_beginn` (auch hin und zurück) |
| **`mart.umsatzprognose_nachher_betrieb`** | Betrieb | **Die Messung, an der die Historie hängt:** `anteil_unveraendert_pct`, mittlere und größte Änderung, `groesster_abstand_tage`, `befund` (noch keine messung / unveraendert / wechselt, kehrt zurueck / aendert nachtraeglich). **Freigabe** der nachträglichen Werte erst, wenn alle Betriebe über einige Wochen (Vorschlag vier) `unveraendert` zeigen, mit `groesster_abstand_tage` über 28 — eine Entscheidung, in `entscheidungen.md`. Misst nur bis gut fünf Wochen nach dem Tag (Fallstrick `umsatzprognose_nachher_freigabe`) |
| `mart.umsatzprognose_horizont` | Betrieb | Wie weit LINA voraus liefert: `angefragt_bis` gegen `geliefert_bis`, `vorlauf_geliefert_tage`, `groesster_vorlauf_tage`, `tage_mit_vorab`; `befund` |
| `mart.umsatzprognose_verlauf` | Betrieb × Geschäftstag × Wert | Der Verlauf selbst: `gesehen_ab`, `zuletzt_gesehen_am`, `abgeloest_am`, `vor_beginn`, `vorlauf_tage` (größter Vorlauf, für den der Wert zählt; negativ = erst nach Beginn des Tages gesehen) — für jede Vorlauffrage außerhalb der Stützstellen |

**Warum die Stützstellen 0, 1, 2, 3, 7, 14, 28:** 0 = Stand am Morgen (Tagesplanung, = `vorab_netto`),
1 = Vortag (kurzfristige Schicht, Frischware), 2/3 = Bestellrhythmus, 7 = Wochendienstplan, 14 = üblicher
Vorlauf des Dienstplans, 28 = Monatsplanung und sicher innerhalb des 60-Tage-Fensters. Jede weitere
Stützstelle vervielfacht nur die Zeilen; andere Vorläufe gibt `mart.umsatzprognose_verlauf` her.

**Neue Zeile in `mart.pruefung_uebersicht`:** „TPAPI-Prognose: juengster Abzug (48 h) ohne heute oder
Zukunft" — **Erwartung 0**. Steht sie, gibt es für diese Betriebe **keine** Vorabprognose: ein Befund
über LINA, keiner über den Import. **Keine** Zeile für „LINA ändert nachträglich" — das ist eine Messung,
kein Fehler; sie steht in `mart.umsatzprognose_nachher_betrieb`.

**Fallstricke (6 neue, nur bekannte Regelarten):** `umsatzprognose_vorlauf_nachtraeglich`,
`umsatzprognose_guete_nachtraeglich`, `umsatzprognose_nachher_freigabe` (deutung, Warnung);
`umsatzprognose_vorlauf_mehrfach`, `umsatzprognose_guete_vorlauf`, `umsatzprognose_vorlauf_vergleichbar`
(filter_noetig, Warnung — eine Sperre hätte auch das legitime `GROUP BY vorlauf_tage` gesperrt).
`umsatzprognose_ist_lina` aus 0153 verweist jetzt auf die neuen Sichten.


## Kassenartikel → Rezept in `mart` (Migration `0155`, 19.11.2026)

Drei Sichten, live (keine Materialisierung), alle für `mcp_leser` lesbar, im MCP-Katalog. **Gebaut gegen
die Attrappe; in Produktion steht bis zum ersten Lauf nach dem Deploy nichts darin.** Vorerst nur Wilma
Wunder (`POS_ARTIKEL_MARKEN`).

| Sicht | Körnung | Wofür |
|---|---|---|
| `mart.pos_artikel_rezept` | Kassenanbindung × Kassenartikel (`remote_id`) | „Welches Rezept steckt hinter Kassenartikel X?" — mit `artikel_key`/`artikelnummer` (LINA, nur bei amadeus), `rezept_fn_id`, `rezept` (aus `core.rezept`), `hat_rezept`, allen Kennzeichen, `fehlt_seit` |
| `mart.pos_artikel_abdeckung` | eine Kassenanbindung | Artikel gesamt / mit Rezept / `rezept_anteil_pct`, ignoriert, abwesend, Namensabweichung, nicht mehr geliefert, doppelte PLU, `letzter_abruf_am`, **`zustand`** (Regel 10), Umsatzabdeckung über diese Anbindung |
| `mart.pos_artikel_abdeckung_betrieb` | ein Betrieb mit amadeus-Anbindung | **die Umsatzabdeckung**: Anteil des Artikelumsatzes der letzten drei vollen Monate, dessen Artikel in irgendeiner Anbindung des Betriebs ein Rezept trägt |

**`zustand`** in `mart.pos_artikel_abdeckung`, in dieser Reihenfolge: `marke nicht aktiv` (Marke nicht in
`POS_ARTIKEL_MARKEN`, gelesen aus `sync.merker`), `nie geladen`, `veraltet` (letzter erfolgreicher Abruf älter
als 36 h), `leer`, `ohne plu-bruecke` (kein amadeus: Artikel gezählt, Umsatz NULL), `ohne betrieb`
(Kostenstelle keinem LINA-Betrieb zugeordnet, `mart.kostenstelle_ohne_betrieb`), `ok`.

**Prüfzeile** „FoodNotify-Kassenartikel: Anbindung einer aktiven Marke ohne frischen Abruf (36 h) oder leer" in
`mart.pruefung_uebersicht`: geprüft = Anbindungen aktiver Marken, auffällig = `nie geladen`, `veraltet`,
`leer`. **Erwartung 0.** Abgeschaltete Marken zählen nicht — sonst stünde die Zeile dauerhaft auf den drei
anderen Marken.

**Wie gerechnet wird:**

* **Zählungen** über die Artikel der letzten Antwort (`fehlt_seit IS NULL`). `rezept_anteil_pct` =
  mit Rezept (zugeordnet **und nicht ignoriert**) / gesamt — dieselbe Definition wie die Leseprobe
  (2052: 442 / 895 = 49,4 %; ignoriert war dort keiner).
* **Umsatz** aus `mart.artikel_monat_basis` (materialisiert, Artikel × Betrieb × Monat), die drei letzten
  **vollen** Monate (`umsatz_von`, `umsatz_bis`) — nicht die Tagestabelle. „Mit Rezept" über `EXISTS`, damit
  eine doppelte PLU nichts doppelt zählt. Für den Umsatz zählen **alle je gesehenen** Artikel, auch solche
  mit `fehlt_seit`: ein im Zeitraum verkaufter, inzwischen gestrichener Artikel trug damals sein Rezept.
* **`umsatz_im_feed_pct`** ist die Gegenprobe der PLU-Brücke: welcher Umsatzanteil überhaupt eine PLU im Feed
  hat. Unter 100 auch bei intakter Brücke (andere Anbindung, Saisonartikel vor dem ersten Abruf gestrichen).

**Fallen, die in den Sichten stecken:**

* **In `mart.pos_artikel_abdeckung` ist `umsatz_betrieb_3m` ein Betriebswert** und steht bei zwei
  Anbindungen in beiden Zeilen. Nicht über Anbindungen summieren; für den Betrieb die Betriebssicht nehmen
  (Fallstrick `pos_artikel_umsatz_betriebswert`). Der Spaltenname ist absichtlich ein anderer als
  `umsatz_netto_3m` in der Betriebssicht: `mcp.kennzahl` gilt im Prüfer je Spaltenname über alle Sichten,
  und in der Betriebssicht ist die Summe über Betriebe erlaubt.
* **Derselbe Artikel kann je Betrieb zweimal stehen** (Bar und Küche, Fallstrick `pos_artikel_zwei_anbindungen`).
* **`artikelnummer` ist die der Kasse (LINA)**, nicht die Lieferanten-Artikelnummer der Rezeptzutaten.
* **Keine Wareneinsatzquote** (Fallstrick `pos_artikel_kein_wareneinsatz`): die Abdeckung ist die Reichweite
  einer künftigen Rezeptkalkulation, nicht deren Ergebnis.
* **Prozentzahlen** (`49.4`), nie über Anbindungen oder Betriebe mitteln (`mcp.kennzahl`, `nicht_aggregieren`).

**Gemessen auf einem lokalen Klon** (Stand `0129`, LINA-Artikelumsatz bis 12.08.2026), nachdem die drei echten
Antworten der Leseprobe über den echten Lader geladen waren (19.11.2026): Laden 18–45 ms je Antwort;
`mart.pos_artikel_abdeckung` 31 ms, `mart.pos_artikel_abdeckung_betrieb` 98 ms, `mart.pos_artikel_rezept`
3 ms (alle ohne Filter, `EXPLAIN ANALYZE`). Artikelzahlen wie in der Leseprobe (895/442, 798/460,
1.171/410). Umsatzabdeckung über Mai–Juli 2026 (Abfrage von Hand, gleiche Logik wie die Betriebssicht):
Gastronomie am Markt Mainz 82,4 % mit Rezept / 85,7 % im Feed, Ballplatz Mainz 71,6 / 88,5, Düsseldorf
75,6 / 81,8 — je mit nur **einer** der zwei Anbindungen geladen. In Produktion nach der ersten Nacht
nachmessen (`offene-punkte.md`).

~~Noch **keine Dashboard-Karte**.~~ Karten seit 19.11.2026 (noch nicht übernommen): Seite *Rezepturen* (`db_rezept`), `ar_rezept` auf *Artikel — Verlauf und Betriebe*, `im_pos_artikel` auf der Importseite (`dashboards.md`). Der MCP-Katalogabzug aus Produktion steht aus; die Abzugsdatei kennt die Sichten seit 19.11.2026 aus einem Klon (siehe `0158` unten).


## `mart.lieferkondition_beobachtet` — Liefertage, Vorlauf, Bestellwert aus den Bestellungen (Migration `0156`, 19.11.2026)

Eine Sicht auf `core.bestellung`/`core.bestellposition`, live, für `mcp_leser` lesbar, im MCP-Katalog (Thema `einkauf`).
Anlass: der Fachbereich fragt nach Tourenplan, Bestellfrist und Mindestbestellwert je Lieferant und Betrieb. **Die
echten Konditionen sind nicht geladen** (sie stehen am FoodNotify-Warenkorb, `payloads/foodnotify-2026-11/
lieferkonditionen-bundle-2026-11-19.md`); die Sicht zeigt, was die Bestellungen der letzten zwölf Monate **beobachten
lassen**. ~~**Keine Karte** — bis der Fachbereich sagt, in welcher Form er es braucht.~~ Seit 19.11.2026 eine Tabelle auf *Einkauf* (`wa_lieferkondition`, noch nicht übernommen; `dashboards.md`) — Auftrag Eugene, ohne Rückmeldung des Fachbereichs zur Form.

**Die Falle: beobachtet ist nicht vereinbart.** Ein Lieferant, der in zwölf Monaten nie dienstags geliefert hat,
liefert dienstags vielleicht trotzdem — es hat nur niemand dienstags bestellt. Der kleinste beobachtete Bestellwert
ist **nicht** der Mindestbestellwert: FoodNotify warnt bei Unterschreitung und sperrt nicht. Nachgemessen am
19.11.2026 (lokaler Bestand, Stand 04.08.2026): bei den drei meistbestellten Paaren liegt der kleinste Wert bei 1,50
bis 2,82 EUR, das 5-%-Quantil bei 2,49 bis 24,68 EUR, der Median bei 149 bis 195 EUR. Der Fallstrick
`lieferkondition_beobachtet_nicht_vereinbart` (deutung, Warnung) steht im MCP-Katalog.

| Eigenschaft | Festlegung |
|---|---|
| Körnung | **Kostenstelle × Lieferant** (= Betrieb × Bereich Bar/Küche × Lieferant), nicht Betrieb × Lieferant: Bar und Küche werden getrennt beliefert. `betrieb_key` NULL = Kostenstelle ohne LINA-Betrieb (lokal 9 von 449 Zeilen). Über `betrieb_key`/`kostenstelle_key`/`lieferant_key` joinen, nie über Namen. Die Lieferanten-Schlüssel gelten je Marke. |
| Fenster | zwölf Monate bis heute (Bestelltag, Berlin), als `zeitraum_von`/`zeitraum_bis` ausgewiesen; die Sicht rechnet immer gegen heute. Stornos (`status = 'canceled'`) raus, `pending` drin und in `bestellungen_pending` sichtbar. |
| Liefertage | `lieferungen_mo` … `lieferungen_so` zählen **verschiedene Liefertage**, nicht Bestellungen (zwei Bestellungen für denselben Dienstag = eine Lieferung). `liefertage_ueblich` = Wochentage mit ≥ 15 % der Liefertage („Di, Fr"); `liefertage_gesehen` = jeder Tag mit mindestens einer Lieferung. Schwelle begründet: ein regelmäßiger Lieferant liegt je Tag bei 17–50 %, eine Ausnahme bei 1–5 % (CF Gastro Aschaffenburg: Mo 35, Mi 34, Fr 35 gegen Di 1, Do 1, Sa 5 von 111 → „Mo, Mi, Fr"). Wer jeden Tag liefert (je 14 %), fällt durch die Schwelle — dann `liefertage_gesehen`. |
| Vorlauf | Liefertag − Bestelltag in Kalendertagen (Berlin): `vorlauf_min_tage`, `vorlauf_median_tage`, `vorlauf_typisch_tage` (häufigster Wert). Lieferung vor Bestellung (Erfassungsfehler, lokal 6 von 48.489) steht in `lieferung_vor_bestellung`, nicht im Vorlauf. |
| Bestellzeit | nur für Bestellungen mit Vorlauf 1: `bestellzeit_vortag_spaetest` (Maximum) und `bestellzeit_vortag_p95`. Näherung an einen Bestellschluss **von unten**, kein Bestellschluss. |
| Bestellwert | Summe der geladenen Positionen (`summe_preis`, **netto**) je Bestellung — dieselbe Basis, gegen die FoodNotify den Mindestbestellwert prüft. `bestellwert_min_netto`, `bestellwert_p05_netto`, `bestellwert_median_netto`; Bestellungen ohne geladene Positionen fehlen (`bestellungen_mit_wert`). Quantile und Median nicht summieren. |
| Datenbasis | `bestellungen` und `belastbar` (ab 10 Bestellungen; lokal 264 von 449 Zeilen). Das 5-%-Quantil braucht etwa 20. |
| Liefertag-Quelle | `core.bestellung.geliefert_am` — der bei der Bestellung **gewählte** Termin, kein Wareneingang. FoodNotify bietet nur Termine an, die der Lieferant freigegeben hat; deshalb ist er ein brauchbarer Hinweis auf den Tourenplan. Seit `0156` als Berliner Kalendertag (vorher ein Tag zu früh, `fehlerkatalog.md`, 19.11.2026). |

**Leistung** (nachgemessen am 19.11.2026 auf einem Klon des lokalen Bestands, 12.779 Bestellungen im Fenster, 449
Zeilen): `EXPLAIN ANALYZE` 1,5 s kalt, rund 0,1 s warm, mit Markenfilter 40 ms. Keine Materialisierung. In Produktion mehr
Zeilen, nicht Größenordnungen mehr — beim Deploy nachmessen.

**Nebenwirkung: `mart.einkauf_beleg.lieferdatum`** (Karten „Lieferdatum" und „Geliefert am" im Drill-down, `karten-drilldown.ts`)
zeigt ab `0156` den richtigen Tag statt des Tages davor.

**Noch nicht erledigt:** MCP-Katalogabzug aus Produktion (`mcp/test/katalog.json`), siehe `offene-punkte.md`.


## Preisentwicklung: Listenpreis und Artikelnummer-Reihe (Migration `0157`, 19.11.2026)

Vier Sichten und eine Materialisierung, alle für `mcp_leser` lesbar, im MCP-Katalog (Thema `einkauf` bzw.
`pruefung`). **Teil A ist gegen die Attrappe gebaut; in Produktion steht bis zum ersten Lauf nach dem Deploy
nichts darin.** Vorerst nur Wilma Wunder (`WARENSTAMM_MARKEN`). Teil B rechnet auf dem vorhandenen Einkauf.

| Sicht | Körnung | Wofür |
|---|---|---|
| `mart.listenpreis_aktuell` | Kostenstelle × Produkt, heutiger Stand | Was kostet die Ware **laut Warenstamm**, je kg/l, seit wann gilt dieser Preis, dazu rechnerischer Gebindepreis, Bestand, Kostenstellenvergleich |
| `mart.listenpreis_aenderung` | eine beobachtete Änderung | alter/neuer Listenpreis, `aenderung_pct`, `art`, Tag, was sich mitgeändert hat, `vergleichbar` |
| `mart.warenstamm_stand` | Kostenstelle mit `erp_id` | **`zustand`** (Regel 10), Produkte, ohne Preis, ohne Nummer, Eigenproduktion, `reihe_ab`, Preisänderungen 30 Tage |
| `mart.einkaufspreis_artikel_monat` | Marke × Lieferant × `lieferanten_nr` × Monat | **bezahlte** Gebindepreise je Artikelnummer, Vergleich mit dem letzten Monat **mit Bestellung** |
| `mart.einkaufspreis_artikel_monat_basis` | dieselbe | materialisiert, aufgefrischt im Einkaufs-Nachlauf (`einkauf_sichten.ts`), in `mart.materialisierung_stand` |

### Welche Preissicht wofür

| Frage | Sicht | Preis |
|---|---|---|
| Was haben wir für diese Ware **bezahlt**, und wie lief der Preis? | **`mart.einkaufspreis_artikel_monat`** | Beleg, je bestellter Einheit (Gebinde), je Lieferant + Artikelnummer |
| dieselbe Frage, aber nach Warenname gruppiert (älter) | `mart.einkaufspreis_monat` / `_veraenderung` | Beleg, je Gebinde, je **Name** — bricht bei Namens- oder Nummernwechsel, mischt gleichnamige Waren zweier Lieferanten |
| Zahlt **dieser Betrieb** mehr als die anderen? | `mart.einkaufspreis_betrieb` | Beleg, je Basiseinheit, nur mit `vergleichbar` |
| Was steht **heute im Warenstamm**, und wann hat es sich geändert? | `mart.listenpreis_aktuell`, `mart.listenpreis_aenderung` (`preisart = 'listenpreis'`) | **Listenpreis je kg/l**, folgt der letzten Bestellung, kein bezahlter Preis, Reihe erst ab dem ersten Abzug |
| Was verlangt der **Lieferant heute laut Katalog**? | `mart.listenpreis_aktuell.katalogpreis`, `mart.listenpreis_aenderung` (`preisart = 'katalogpreis'`) | **Katalogpreis je kg/l**, nur bei bestellbaren Waren; `katalog_abweichung_pct` zeigt, wo der Katalog sich seit der letzten Bestellung bewegt hat |

**Bezahlt gegen Listenpreis gegen Katalogpreis.** Der Listenpreis folgt nach der Messung vom 19.11.2026 dem Preis
der letzten Bestellung (~~170 von 181~~ — Testrestaurant; an der echten Kostenstelle 7984 gegen ihre eigenen
Bestellungen 141 von 163, seit Juni 99 von 106 auf 2 % gleich dem Preis je Einheit). Er ist also **keine
unabhängige Preisliste** — eine Listenpreisänderung heißt meist „zu neuem Preis bestellt". Die Preisliste des
Lieferanten ist der **Katalogpreis** (`pricePerUnit`): bei 7984 für 109 von 206 Waren, gleich dem Listenpreis bei
105; die vier anderen lagen darunter — der Katalog bewegt sich vor der nächsten Bestellung. Für Teuerung über
Monate ist die bezahlte Reihe die belastbare; der Listenpreis sagt, was FoodNotify **heute** für eine Ware
ansetzt (auch für Waren, die lange nicht bestellt wurden), und seine Reihe wird mit jeder Nacht länger.
Die beiden Sichten nicht nebeneinander auf eine Karte, ohne die Preisbasis dazuzuschreiben: der Listenpreis ist
je kg/l, der bezahlte je Gebinde.

### Teil A: Listenpreis

* **`preis_seit`** ist der erste Tag, an dem der heutige Preis durchgehend stand. Steht
  `preis_seit_erstem_abzug` auf true, gilt er **mindestens** seit dann — die Reihe beginnt mit unserem ersten
  Abzug (`mart.warenstamm_stand.reihe_ab`), FoodNotify kennt keine Preishistorie. `fn_geaendert_am`
  (`timeModified`) steht daneben: ~~kein Änderungsdatum~~ es bewegt sich an der echten Kostenstelle (19.08. bis
  19.11.2026), aber was es auslöst, ist nicht gemessen — nicht als Preisdatum lesen.
* **`mart.listenpreis_aenderung` hat zwei Preisarten** (`preisart`: `listenpreis`, `katalogpreis`). Eine Änderung
  beider steht zweimal da — **immer nach `preisart` filtern**. Fällt eine Ware aus dem Katalog oder kommt hinein,
  steht beim Katalogpreis `kein preis mehr` bzw. `preis neu`.
* **In `mart.listenpreis_aenderung` ist der erste Wert keine Änderung** und steht nicht darin. **Ein Preis 0 ist
  kein Preis:** der Wechsel auf oder von 0 heißt `kein preis mehr` bzw. `preis neu`, ohne Prozent — nie eine
  Senkung auf null. **Nur `vergleichbar = true`** ist eine reine Preisänderung; ändern sich Einheit, Inhalt,
  Gebinde, Artikelnummer oder Lieferant mit, steht es in `auch_geaendert`. Der Tag ist der, an dem wir die
  Änderung sahen (`gueltig_ab`); geändert hat sie sich zwischen `vorher_zuletzt_gesehen_am` und `gesehen_ab`.
* **`listenpreis_gebinde` ist gerechnet** (`listenpreis × inhalt × gebinde_menge`) und hängt an FoodNotifys
  Inhaltsangabe, die im Testrestaurant teils unsinnig gepflegt ist (0,003 kg für eine Kiste mit zehn Rettich). An
  der echten Kostenstelle 7984 trifft er bei 96 von 110 Katalogwaren einen Gebindepreis des Katalogs; der gelieferte
  steht in `katalog_gebinde_preis`.
* **Kostenstellenvergleich** (`kostenstellen_gleiche_ware`, `listenpreis_median_marke`, `abweichung_median_pct`):
  gruppiert über Lieferant + Artikelnummer + Einheit + Inhalt derselben Marke und zählt **nur Kostenstellen mit
  Betrieb** — Testkostenstellen werden mit geladen, setzen aber keinen Maßstab. **Ob Listenpreise über
  Kostenstellen überhaupt auseinanderlaufen, ist nicht gemessen** — die beiden ersten Kostenstellen (11035, 12066)
  waren das Testrestaurant ohne gemeinsame Ware, die echte 7984 ist allein. Die Spalten sind ein Angebot.
* **`zustand`** in `mart.warenstamm_stand`, in dieser Reihenfolge: `marke nicht aktiv`, `kein zugriff` (letzter
  Posten `kein_zugriff`, `0075`), `erp fehlt` (seit `0164`: FoodNotify kennt die Warenwirtschaft der Kostenstelle
  nicht mehr, siehe `mart.kostenstelle_ohne_erp` — kein Befund, nicht auffällig), `quelle defekt` (seit `0167`: HTTP 500
  „NonUniqueResultException“ auf den Warenstamm, ein Datenfehler bei FoodNotify — nicht auffällig), `nie geladen`, `unvollstaendig` (eine Folgeseite meldete eine andere
  Gesamtzahl), `veraltet` (letzter **vollständiger** Abzug älter als 36 h), `leer`, `ohne betrieb`, `ok`.
* **Prüfzeile** „FoodNotify-Warenstamm: Kostenstelle einer aktiven Marke ohne vollstaendigen Abzug (36 h) oder
  leer": geprüft = Kostenstellen aktiver Marken mit Zugriff, auffällig = `nie geladen`, `unvollstaendig`,
  `veraltet`, `leer`. **Erwartung 0.** Die Testkostenstellen (zwei „AAA Testrestaurant Wilma Wunder", „CF GASTRO
  TESTBETRIEB", „DISTRA TESTBETRIEB") werden mit geladen und stehen auf `ohne betrieb`, nicht auffällig.

Gemessen am Klon ~~mit der echten Antwort von 11035~~ mit der Antwort des Testrestaurants 11035 (19.11.2026): Laden
46 ms; `mart.listenpreis_aktuell` 5 ms (746 Zeilen), `mart.listenpreis_aenderung` 1 ms, `mart.warenstamm_stand` 7 ms.
Mit der echten Kostenstelle 7984: Laden 25 ms; `mart.listenpreis_aktuell` 11 ms (206 Zeilen, 109 mit Katalogpreis,
`katalog_abweichung_pct` −8,5 bis 0, 200 Lieferanten aufgelöst), `mart.warenstamm_stand` 3 ms, Zustand `ok`.

### Teil B: bezahlte Preise je Lieferanten-Artikelnummer

* **Schlüssel ist Lieferant + `lieferanten_nr`** (`0094`: 100 % Treffer gegen 10,1 % über `core.ware.fn_id`),
  nicht der Name. Eine Ware, deren Schreibweise wechselte, bleibt **eine** Reihe: `ware` = jüngster Name der
  Reihe, `namen` = Zahl der Schreibweisen, `ware_im_monat` = jüngster Name im Monat. **Wechselt der Lieferant die
  Nummer, beginnt eine neue Reihe** (Cheddar/Gouda Mix: 268 bis 11/2025, 500096 ab 11/2025).
* **Gebindepreis** `summe_preis / menge`, Median, min, max je Monat (wie `0041`) — **nicht** die Basiseinheit.
  Stornos zählen nicht (`0043`). Positionen über Faktor 20 zum Median der Reihe fallen heraus (Reihe mit
  mindestens vier Positionen); wie viele, steht in `ausreisser`. Die leere Nummer `''` zählt nicht (2.192
  Positionen am Klon, bei einem Lieferanten 13 Waren unter derselben leeren Nummer).
* **`veraenderung_pct` gegen den letzten Monat mit Bestellung** (`vorher_monat`, `monate_seit_vorher`), nicht
  gegen den Kalender-Vormonat. 16.868 von 110.142 Zeilen am Klon vergleichen über eine Lücke.
* **`verdaechtig`** wie in `0062`: Wechsel des typischen Gebindes oder der Einheit, mehrere Gebinde oder
  Einheiten im Monat, `baseUnit`, oder Sprung um Faktor 2 in eine der beiden Richtungen. **Für „was ist teurer
  geworden" auf `NOT verdaechtig` filtern** (Fallstrick `einkaufspreis_artikel_vergleich_letzte_bestellung`).
* **Monat** ist der Berliner Kalendermonat des Bestellzeitpunkts — explizit, nicht die Zeitzone der Sitzung.
* `betriebe` zählt LINA-Betriebe; Kostenstellen ohne Betriebszuordnung zählen nur in `kostenstellen`.

**Gemessen am Klon** (Stand `0156`, 634.175 Positionen bis 04.08.2026): Basis 2,5 s (ohne Materialisierung je
Abfrage 3,0–4,3 s — deshalb materialisiert), auf der Sicht 14–36 ms. 110.142 Zeilen, 12.542 Reihen, 1.840 mit
mehr als einem Namen. Drei Waren von Hand geprüft:
„Kerze 36 Stunden" (Distra 14200): Juli 2026 5 Positionen, 350,16 EUR, Median 58,36 — gleich der Rohzählung;
Januar 2026 +2,7 % gegen Dezember. Cheddar/Gouda Mix: zwei Reihen (268, 500096) wie erwartet. Grana Padano
gehobelt 500 g (CHEFS CULINAR 18858570): bei Enchilada eine Reihe, durchgehend 8,82 je Gebinde und
`verdaechtig` (zwei Gebindeangaben im Monat) — `mart.einkaufspreis_monat` springt für dieselbe Ware je nach
Schreibweise zwischen 8,82 und 17,64.

~~Noch **keine Dashboard-Karte**.~~ Karten seit 19.11.2026 (noch nicht übernommen): Seite *Einkaufspreise — je Artikelnummer, Liste und Katalog* (`db_einkaufspreis`), Verweiskachel auf *Einkauf*, `im_warenstamm` auf der Importseite (`dashboards.md`). Der MCP-Katalogabzug aus Produktion steht aus.


## Der MCP-Katalog zu `0155`–`0157` nachgeschärft (Migration `0158`, 19.11.2026)

Keine neue Sicht, keine neue Tabelle — nur `mcp.kennzahl`, `mcp.fallstrick` und drei Spaltenkommentare. Anlass
war der Bau der Karten und der Fallenfragen (`mcp/test/fallen_preise_rezepte.test.ts`). Korrekturen an den
committeten, aber nirgends angewendeten `0155`–`0157` nur hier, damit lokale Klone anderer nicht auseinanderlaufen.

| Was | Neu | Warum |
|---|---|---|
| `pos_artikel_abdeckung.artikel_gesamt`, `artikel_mit_rezept` | `nicht_aggregieren` | Bar und Küche führen viele Kassenartikel doppelt; eine Summe über die Anbindungen eines Betriebs zählt sie zweimal. **Der Hinweis an `rezept_anteil_pct` empfahl bis dahin genau diese Summe** („über Anbindungen aus `artikel_mit_rezept` und `artikel_gesamt` neu rechnen") — korrigiert, ebenso der Spaltenkommentar (`fehlerkatalog.md`, 19.11.2026). Für einen Betrieb: `count(DISTINCT artikel_key)` in `mart.pos_artikel_rezept` |
| `pos_artikel_abdeckung_betrieb.artikel_verkauft`, `_mit_rezept` | `nicht_aggregieren` | Über Betriebe summiert zählt derselbe LINA-Artikel je Betrieb einmal. Für mehrere Betriebe die Euro-Summen |
| `lieferkondition_beobachtet.bestellwert_min/p05/median_netto`, `vorlauf_min/median/typisch_tage` | `nicht_aggregieren` | Minimum, Quantil, Median und Modus je Kostenstelle und Lieferant; `avg()` darüber ist keine gemessene Zahl |
| Fallstrick `lieferkondition_nur_belastbar` | `filter_noetig` (`belastbar = true`), Warnung | Der Fallstrick aus `0156` warnt bei jeder Abfrage gleich; dass Paare mit unter zehn Bestellungen dabei sind, sah er nicht |
| Fallstrick `listenpreis_aenderung_preisart` | `filter_noetig` (`preisart`), Warnung | Eine Änderung beider Preise steht zweimal da. Warnung, nicht Sperre: `GROUP BY preisart` ist richtig, erfüllt die Regel aber nicht |
| Fallstrick `listenpreis_aenderung_vergleichbar` | `filter_noetig` (`vergleichbar = true`), Warnung | Wer selbst `(preis_neu - preis_alt) / preis_alt` rechnet, bekommt beim Wechsel auf 0 „−100 %" — 0 ist „kein Preis mehr" |
| Fallstrick `einkaufspreis_artikel_basis_zwischenstufe` | `deutung`, Warnung | Die Materialisierung führt weder `verdaechtig` noch `veraenderung_pct` noch Namen; Teuerung daraus zählt Gebindewechsel mit |
| Fallstrick `listenpreis_reihe_beginnt_spaet` | Hinweis erweitert | Nennt jetzt auch: je kg/l, **kein bezahlter Preis**. Der Fallstrick `listenpreis_ist_nicht_bezahlt` hängt nur an `listenpreis_aktuell`; wer `listenpreis_aenderung` fragte, erfuhr es nicht |

`mcp.kennzahl` gilt im Prüfer je **Spaltenname** über alle Sichten (die strengere Regel gewinnt); keine andere Sicht
führt eine dieser Spalten (nachgesehen am 19.11.2026 in der Abzugsdatei). Nur Regelarten, die `mcp/src/pruefen.ts`
kennt. Die Migration bricht ab, wenn nicht alle zehn Kennzahlen und vier Fallstricke angekommen sind oder der alte
Hinweis an `rezept_anteil_pct` noch steht.

**Laufzeiten der neuen Karten**, nachgemessen am 19.11.2026 auf einem Klon von `lina_mgmt` (Stand `0129`, Einkauf bis
04.08.2026, Artikelumsatz bis 12.08.2026) mit `0130`–`0158`, die echten Antworten der Leseprobe über den echten Lader
geladen (drei Kassenanbindungen, Warenstamm 7984 und ein zweiter, künstlich veränderter Abzug für die Änderungslisten),
ausgeführt als `mcp_leser` über die MCP-Übersetzung, ohne und mit Filtern: alle Karten unter 0,1 s außer
`wa_lieferkondition` (0,06–0,40 s, keine Materialisierung — wie in `0156` gemessen), `ap_verlauf`/`ap_tabelle` ohne
Filter (0,07–0,10 s) und den `rz_*`-Karten auf der Betriebssicht (0,05 s warm, 0,27 s beim ersten Aufruf).

## Soll-Verbrauch: Verkauf × Rezept (Migration `0159`, 19.11.2026)

Wie viel einer Ware hätte ein Betrieb laut Rezept verbraucht? Verkaufte Portionen aus LINA × Menge je Portion aus dem
aufgelösten Rezept. Rechenweg in `datenherkunft.md`, Regeln in `entscheidungen.md`.

### Welche Sicht wofür

| Frage | Sicht |
|---|---|
| Woraus besteht eine Portion von Rezept X? | `mart.rezept_stueckliste` (nach `rezept_fn_id` filtern) |
| Mit welchem Rezept rechnet das Soll für Artikel Y in Betrieb Z? | `mart.soll_rezept_zuordnung` |
| Welche verkauften Artikel gehen ein, welche nicht und warum? | `mart.soll_artikel_monat` (`soll_zustand`) |
| Wie viel des Verkaufs steckt überhaupt im Soll? | **`mart.soll_verbrauch_abdeckung`** |
| Soll-Menge je Ware im Monat / am Tag | `mart.soll_verbrauch_monat` / `mart.soll_verbrauch_tag` |
| Soll neben dem Einkauf | `mart.soll_ist_monat` |

### Vier Regeln, die in den Sichten stecken

1. **Das Soll ist eine Untergrenze.** Es zählen nur Artikel mit zugeordnetem und umrechenbarem Rezept;
   `abdeckung_umsatz_pct` steht in jeder Soll-Zeile und gehört zu jeder Zahl. Bei „teilweise" gehen die belastbaren
   Zeilen ein, die anderen nicht (`soll_unvollstaendig`, `portionen_nicht_umrechenbar`).
2. **`soll_menge` nur je Ware und Einheit summieren.** Einheit ist `kg` oder `l`, wo metrisch, sonst die Rezepteinheit.
3. **Kein Schwund.** `mart.soll_ist_monat` urteilt nicht; `einkauf_zu_soll_pct` steht nur bei `vergleichbar` und liegt
   bei unvollständiger Abdeckung erwartbar weit über 100.
4. **Ohne geladene Kassenzuordnung keine Prozentzahl.** `zustand` = `marke nicht aktiv` (vorerst alles außer Wilma
   Wunder) oder `bruecke nicht geladen` → Abdeckung NULL, nicht 0 %.

**Keine eigene Prüfzeile (Regel 10):** der Soll-Verbrauch hat keinen eigenen Zulauf. Ob seine Quellen ankommen,
messen `mart.rezept_stand` (Rezepte je Marke), `mart.pos_artikel_abdeckung` (Kassenzuordnung je Anbindung) und
`mart.materialisierung_stand` (Refresh der Stückliste, Merker `einkauf_sichten_refresh`); fehlt die Zuordnung, steht
`zustand` in `mart.soll_verbrauch_abdeckung` nicht auf `ok`.

Sieben Fallstricke im MCP-Prüfer (`soll_verbrauch_untergrenze`, `soll_verbrauch_tag_untergrenze`,
`soll_verbrauch_tag_zeitraum`, `soll_ist_kein_schwund`, `soll_ist_vergleichbar`, `soll_rezeptstand_heute`,
`rezept_stueckliste_belastbar`); `pos_artikel_kein_wareneinsatz` verweist jetzt auf den Soll-Verbrauch. Fallenfragen in
`mcp/test/fallen_soll_verbrauch.test.ts`.

### Gemessen — und was nicht

**Echte Daten:** Klon von `lina_mgmt` (Stand `0129`, Artikelumsatz bis 12.08.2026) mit `0130`–`0159`, darin der echte
Enchilada-Einzelabzug (2.111 Rezepte, 7.452 Zutatenzeilen, 14./15.09.2026) und die 1.046 Kassenartikel der Kölner
Küchenkasse (`connectionId` 1095, 164 mit Rezept) **über den echten Lader** (`fnLaden`). Ergebnis für COYACAN GmbH
(Enchilada Köln), Oktober 2025 bis Juli 2026: **Abdeckung 2,8–3,5 % des Artikelumsatzes**, mit Rezept 8,1–10,0 %; die
Bar hat keine Anbindung (44–49 % des Umsatzes stehen in keinem Feed). 154 Artikel mit Rezept: 123 vollständig umrechenbar,
27 teilweise, 4 ohne Zutaten (Kölsch). Gegenprobe der Mengen: Soll-Menge × bezahlter Preis gegen FoodNotifys eigene
Kalkulation, 238 von 304 Zeilen auf 2 %, 302 auf 10 %. **Wilma Wunder ist an echten Rezepten nicht geprüft** (lokal
keine), ebenso keine Brücke mit zwei Anbindungen.

**Synthetisch:** `src/foodnotify/soll_verbrauch_db.test.ts` (8 Tests, von Hand nachgerechnet: zwei Ebenen, g/cl/kg,
Portion, `baseQuantity`, „Stück", Zyklus, unbekanntes Unterrezept, Rezept ohne Zutaten, Bar/Küche verschieden, Storno,
`baseUnit`, fremde Einheit, Preis der Marke).

**Laufzeiten in Produktionsgröße** (Klon, Enchilada-Rezepte sechsmal unter Wilma Wunder kopiert = 14.777 Rezepte,
115.332 Stücklistenzeilen, 19.461 Kassenartikel an 31 Anbindungen / 19 Betrieben, frische Statistik): Refresh der
Stückliste 1,5 s; Abdeckung ein Betrieb 13 Monate 0,01 s, ein Monat alle Betriebe 0,06 s, alles 0,15 s; Soll je Monat,
ein Monat alle Betriebe (Top 10) 0,12 s, alles 0,46 s; Tag, ein Betrieb ein Monat 0,10 s, ein Tag alle Betriebe 0,05 s;
Soll gegen Ist, ein Betrieb ein Monat 0,05 s, ein Monat alle Betriebe 1,6 s, alles 12 s (der Preis der Marke wird je
Zeile über den Index gesucht). Karten auf `db_rezept`: alle unter 0,25 s außer `sv_soll_ist` (3,9 s ohne Betriebsfilter).
Zwei Planfallen sind dabei behoben: `row_number() = 1` in der Zuordnung schätzte der Planer auf eine Handvoll Zeilen
(Nested Loops, 2,7 s für einen Monat Abdeckung → `DISTINCT ON`, 0,06 s), und ein zweimal gelesener CTE in der
Tagessicht gab den Tagesfilter nicht nach innen (7,2 s → `NOT MATERIALIZED`, 0,1 s).


## FoodNotify: über welchen Zugang? `mart.fn_zugang_stand` (Migration `0160`, 19.11.2026)

Eine Prüfsicht, keine Auswertung: je FoodNotify-Marke und Eintrag mit Token-Weg (Rezeptliste, Rezeptkopf, Zutaten,
Meta, Kassenartikel, Warenstamm) eine Zeile — ob der letzte Lauf über das Token ging oder auf die Sitzung zurückfiel,
und warum. `befund`: `ok` / `rueckfall kein token` (kein Token hinterlegt — ein Zustand, kein Fehler) /
`rueckfall abgewiesen` (401/403, Token prüfen) / `rueckfall ausfall` (api3 technisch ausgefallen) / `nicht gefragt
seit 48 h` / `nie gefragt` (bei Kassenartikeln und Warenstamm: Marke nicht im Schalter). Eine Zeile in
`mart.pruefung_uebersicht` zählt nur Abweisung und Ausfall.

**Die Falle:** Ein Rückfall verliert keine Daten — die Sitzung liefert dieselben Zeilen (gemessen 19.11.2026). Ob
Daten **ankommen**, sagt `mart.quelle_zulauf`, nicht diese Sicht. `abrufe` sind Aufgaben (Posten), nicht Aufrufe: ein
Rückfall ist ein Posten mit zwei Aufrufen; über Zeilen nicht summieren (die Läufe der Zeilen können verschieden
sein). Keine Karte (bewusst: die Prüfzeile steht auf der Prüfübersicht). MCP-Katalog: `thema = pruefung`, von Hand in
`mcp/test/katalog.json` ergänzt; der Abzug aus Produktion steht aus.


## Die Nachtmeldung ohne Rauschen (`0164`, 25.11.2026)

Die Meldungen der Läufe 209–213 standen jede Nacht auf Warnung, und drei der Gründe waren keine. Was sich an den
Sichten geändert hat:

| Sicht | Was neu ist |
|---|---|
| `mart.posten_aufgegeben` | `zustand = 'ueberholt'`: aufgegeben, aber die Daten sind da — derselbe Posten ist **später** gelungen, oder (`fn:bestellung`/`fn:bestellpositionen`) die Bestellung steht in `core`, ihr Detail passt zum jüngsten Listeneintrag (Fingerabdruck, `0098`), und bei Positionen hat sie welche. Die Prüfzeile „Warteschlange: endgueltig aufgegeben" und `src/status.ts` zählen nur noch `endgueltig`. Am 25.11.2026: die zehn „endgültigen" Posten (10262, `fn:bestellpositionen`, 06.09.2026) waren alle überholt |
| `mart.kostenstelle_ohne_erp` | **Neu.** FoodNotify-Kostenstellen, deren erpId nur noch „No Erp Found!" liefert: seit wann, letzte Bestellung, nächste Probe. Kein Befund, sondern eine Arbeitsliste — **steht hier ein laufender Betrieb, fehlen dessen Einkauf und Warenstamm**. Am 25.11.2026 neun Zeilen: Aposto Augsburg Küche/Bar, Aposto Aachen Alte Post (2), Riegele Wirtshaus (2), Aposto Münster (2), Service Enchilada Rosenheim. MCP: `thema = einkauf` |
| `mart.warenstamm_stand` | Zustand `erp fehlt` (oben) |

**Die Falle:** Eine Kostenstelle in `mart.kostenstelle_ohne_erp` hat keine Bestellungen mehr, weil FoodNotify sie
nicht mehr führt — nicht, weil der Betrieb nichts einkauft. Wer Einkaufsmengen je Betrieb vergleicht, sieht bei
Service Enchilada Rosenheim seit dem 20.11.2026 null; ob Rosenheim über eine andere Kostenstelle bestellt, sagt die
Sicht nicht.

## Rezepte je Betrieb: `mart.rezept_betrieb` (`0166`, 07.12.2026)

| Sicht | Inhalt |
|---|---|
| `mart.rezept_betrieb` | je Rezept der Eigentümer-Betrieb (`betrieb_key`, `betrieb`, `fn_betrieb`, `zuordnung` ok / ohne betrieb / betrieb uneindeutig / restaurant unbekannt), Rezeptname, Gruppen, `zutaten_anzahl`, dazu, an wie vielen Kassenartikeln es im eigenen und in anderen Betrieben hängt (`kassenartikel_eigener_betrieb`, `kassenartikel_andere_betriebe`, `kasse_andere_betriebe`). MCP: `thema = rezept` |
| `mart.rezept_betrieb_stand` | je Marke: Zustand (ok / leer / veraltet 36 h / nie geladen / ohne anbindung), Zählungen, wie viele Rezepte einen Betrieb haben und wie viele nicht in der Rezeptliste stehen. Prüfsicht |
| `mart.pos_artikel_rezept` | drei Spalten am Ende: `rezept_betrieb_key`, `rezept_betrieb`, `rezept_aus_anderem_betrieb` |

**Die Falle:** Besitz ist nicht Verkauf. „Welche Rezepte hat Betrieb X?" ist `mart.rezept_betrieb`, „was verkauft
Betrieb X?" ist `mart.pos_artikel_rezept` — Dresden verkauft Rezepte, die Hannover gehören. Zweite Falle: Wilma Wunder
führt jedes Markenrezept je Betrieb als Kopie; Rezepte über Betriebe vergleicht man über den Namen, nicht über
`rezept_fn_id`. Beide als Fallstrick (`rezept_betrieb_besitz_nicht_verkauf`) im Katalog.

**Katalog im selben Zug berichtigt:** Die Kommentare von `rezept_position` und `rezept_stueckliste` sagten
„je Marke, nicht je Betrieb", sieben Sichten und Fallstricke „vorerst nur Wilma Wunder" (seit 20.11.2026 falsch).
`mcp/test/katalog.json` aus einem Klon gezogen — **aus Produktion nach dem Deploy neu ziehen**.

## Nachlass je Bon und Warenstamm mit Datenfehler (`0167`, 08.12.2026)

| Sicht | Was neu ist |
|---|---|
| `mart.bon_tag` | vier Spalten am Ende: `bons_mit_rabattangabe` (Rechnungen aus Abrufen mit der Spalte „Rabatt“, seit 30.11.2026), `bons_mit_nachlass`, `nachlass_brutto` (gewährter Nachlass in EUR), `bons_mit_nachlass_brutto`. Die drei letzten sind **leer**, wenn `bons_mit_rabattangabe = 0` — unbekannt, nicht null |
| `mart.warenstamm_stand` | Zustand `quelle defekt`: FoodNotify antwortet auf den Warenstamm jedes Mal mit HTTP 500 „NonUniqueResultException“ (am 08.12.2026 Bar Enchilada Augsburg, 10262). Kein Befund, nicht auffällig; gefragt wird wöchentlich, der Grund steht in `core.kostenstelle.warenstamm_defekt_grund` |

**Die Falle:** Der Nachlass je Bon ist erst ab dem Abruf vom 30.11.2026 bekannt, und LINA liefert ihn nur für neue
Abrufe — die alten Wochen bleiben ohne. Vollständig ist ein Tag nur bei `bons_mit_rabattangabe = bons`. „Bons mit
Aktion“ vor dem 30.11.2026 ist weiter nicht beantwortbar (Fallstricke `bon_ohne_nachlass`, `bon_deutung`, berichtigt).
`bons_brutto` ist schon nach dem Nachlass: Umsatz plus `nachlass_brutto` ist der Listenwert. In den Finanzwegen eines
Bons steht der Nachlass weiter nicht — die Sperre auf `mart.bon_zahlart_tag` bleibt.

Katalog: `mcp/test/katalog.json` nach dem Deploy aus Produktion neu ziehen.

## Belegarchiv geschlossener Betriebe (`0168`, 10.12.2026)

`mart.belegarchiv_zulauf` kennt den Zustand **`geschlossen, archiv zu`**: der Betrieb steht in
`manual.betrieb_schliessung` und ist entweder abgegeben (wird nicht mehr gefragt, `0133`) oder seine jüngste Zählung
der letzten sieben Tage endete mit `keine_daten` (LINA hat das Belegarchiv geleert). Er steht **vor** `vollstaendig`,
weil die alten Zählungen sonst in die Prüfzeile „Belegarchiv: Zaehlung ueberfaellig" altern; diese Zeile klammert ihn
aus wie `kein belegarchiv`. Die Zeile „Betrieb ohne Belegarchiv" zählt ihn **nicht** — ihre Erwartung (Konstanz)
bleibt unberührt.

Nachgemessen beim Bau (10.12.2026, gegen Produktion gelesen): „Zaehlung ueberfaellig" fällt mit dem Deploy von 22 auf
8 (die 14 Ordner von Wirtshaus Lautenschlager), auf 0, sobald eine Zählung des Wirtshauses am Brühl `keine_daten`
meldet. Geschlossene Betriebe, deren Belege weiter kommen (Aposto Augsburg, Wilma Wunder Recklinghausen — Zählung
`ok`), bleiben in ihren bisherigen Zuständen. Fällt die Zählung des Brühls ganz aus, altert der Befund nach sieben
Tagen heraus und er steht wieder in der Prüfzeile — Absicht.

Katalog: `mart.belegarchiv_zulauf` hat keine Körnung im Katalog; kein Abzug nötig.


## Zulauf je Marke (`0169`, 22.12.2026)

`mart.fn_zulauf_marke`: eine Zeile je Marke und erwarteter FoodNotify-Quelle, Fenster 14 Tage. `ohne zulauf` heißt: seit
über 36 Stunden kein gelungener Abruf und seither mindestens ein gescheiterter. Ergänzt `mart.quelle_zulauf`, das über
alle Marken misst. `kostenstellen_ohne_zugriff` nennt bei den Inventuren, wen FoodNotify verweigert. Keine Karte; in der
Nachtmeldung als „FoodNotify je Marke".

## Vollständigkeit der Inventuren (`0170`, 22.12.2026)

`mart.inventur_vollstaendigkeit`, eine Zeile je Marke: `gemeldet` (FoodNotifys Gesamtzahl aus dem jüngsten Abruf) gegen
`geladen`, dazu `zaehlung_veraltet`. Erwartung nach dem Nachtlauf: `zustand = 'ok'`. **Bis zum ersten Lauf mit `0170`
waren die Schwundzahlen von Wilma Wunder ab August 2026 unvollständig** — 17 Inventuren fehlten, elf abgeschlossene
galten als offen; danach ändern sich diese Monate. `gemeldet` zählt auch Testläufe und abgebrochene Inventuren.
