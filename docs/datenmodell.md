# Datenmodell

Sieben Schemata statt eines großen `public`. In Postico sieht man damit sofort, ob man auf Rohdaten, abgeleitete Daten oder Handgepflegtes schaut, und Metabase bekommt nur die vier zu sehen, die etwas bedeuten.

```
raw     unveränderte API-Antworten, append-only          nicht in Metabase
part    ausschließlich Partitionskinder                  nicht in Metabase
core    Stammdaten und Bewegungsdaten, benannt nach den LINA-Berichten
manual  OM-Einschätzung, Ursachen, Maßnahmen, YEXT-Bewertungen
ampel   Regelwerke
sync    Betriebszustand des Importers                    nicht in Metabase
mart    Sichten für Metabase — hier fängt jede Frage an
mcp     semantischer Katalog für den Chat-Zugang          nicht in Metabase
```

Welche Schemata Metabase synchronisieren soll und warum: `metabase.md`.
Woher die Daten kommen und ueber welche Schluessel die Tabellen zusammenfinden: `datenherkunft.md`.
Welche Fehler beim Bauen dieses Modells gemacht wurden: `fehlerkatalog.md`.

## Die acht Entscheidungen

**1. `raw.api_antwort` speichert die komplette Antwort als JSONB, append-only.**
LINAs API ist undokumentiert und unversioniert. Ändert sich eine Struktur oder war eine Semantik falsch verstanden — was in Phase 1 dreimal passiert ist — muss rückwirkend neu transformiert werden können, ohne 141 Betriebe × Jahre neu zu ziehen. Kostet wenig: die Konzern-Endpunkte packen alle 141 Betriebe in *eine* Antwort. `payload_hash` erkennt unveränderte Antworten und macht BWA-Nachbuchungen sichtbar.

**2. `core.kennzahlen_monat` ist append-only mit `abgerufen_am` im Schlüssel.** Siehe `architektur.md`, Abschnitt Time Travel.

**3. Beide BWA-Modi in einer Zeile: `wert_absolut` und `wert_prozent`.**
`mode=absolut` liefert Euro, `mode=relativ` die fertigen Prozentwerte — zwei Aufrufe je Jahr. Der Spaltenkommentar warnt explizit davor, `wert_prozent` selbst aus den POS-Hauptsparten zu rechnen: das ergibt nachweislich falsche Werte (45,90 statt 23,64).

**4. Prozentwerte durchgängig als Prozentzahl, nie als Bruch.**
Das Excel speichert `0,2364`, LINA liefert `23.64`. Solche Uneinheitlichkeiten produzieren stille Faktor-100-Fehler.

**5. Ampel-Regelwerke als Daten, nicht als Code.**
`ampel.regelwerk` + `ampel.regel`. Eine Regel hat eine `richtung` (`hoeher_ist_besser` für Umsatz, Bewertung, OM; `niedriger_ist_besser` für Personal und Wareneinsatz) und eine `schwellenquelle`:

- `fest` → Schwellen aus dem Excel-Blatt „Regeln"
- `lina_betrieb` → betriebsindividuelle Schwellen aus `core.schwellenwert_betrieb`, die LINA in `getPersonalkosten.pekThreshold` mitliefert

Umschalten ist ein Funktionsargument, kein Deploy. In Metabase wird daraus ein Dropdown mit `mart.regelwerk` als Werteliste. `mart.round_table_vergleich()` zeigt beide nebeneinander plus `weicht_ab` — die fachlich interessantere Sicht, weil sie zeigt, **wo die Wahl der Schwellen überhaupt ein anderes Urteil ergibt**.

**6. Der BWA-Versatz wird sichtbar gemacht, nicht versteckt.**
`mart.round_table()` nimmt den Umsatz aus dem POS für den Berichtsmonat und für Personal und Wareneinsatz **den jüngsten verfügbaren BWA-Monat bis einschließlich des Berichtsmonats — je Betrieb einzeln**. `bwa_monat` weist aus, welcher das war. Im Excel steckt derselbe Versatz (Juni-Umsatz, Mai-BWA), aber nur als Kopfzeile erkennbar. Weil der Buchungsstand je Betrieb unterschiedlich ist (Juni 2026: am 25.07. erst 22 von 131 gebucht), ist die Angabe pro Betrieb nötig.

**7. `sync` ist bewusst flach und in Postico lesbar.**
Der gesamte Zustand des Importers liegt in der Datenbank, nicht im Container — ein Absturz kostet damit nichts, und „warum fehlen Betrieb 47 die Junidaten?" beantwortet ein `SELECT`.

**8. Stände werden über Zeiträume aufgelöst, nicht über Monatsgleichheit.**
Die `*_stand`-Tabellen bekommen nur bei einer **Änderung** eine Zeile — ein unveränderter Artikel braucht keine 60 identischen Einträge. Wer daraufhin `stand.monat = date_trunc('month', tag)` schreibt, bekommt für die meisten Monate `NULL` und merkt es nicht: ein theoretischer Wareneinsatz von `NULL` sieht aus wie „kein Ansatz hinterlegt", nicht wie „falsch verknüpft". Genau dieser Fehler steckte in der ersten Fassung von `mart.deckungsbeitrag_warengruppe`. `core.artikel_stand_zeitraum` und `core.artikel_warengruppe_zeitraum` übersetzen die Punktfolge einmal in Gültigkeitszeiträume; danach ist der Join ein Bereichsvergleich und kann nicht mehr danebengehen.

Ein bewusster Unterschied zwischen den beiden: die **Warengruppe** gilt rückwirkend bis `-infinity`, der **Wareneinsatzansatz** nicht. Die Warengruppenmomentaufnahme läuft nur vorwärts, LINA führt keine Historie — ohne Rückgriff hätte die gesamte Vergangenheit gar keine Warengruppe. Eine Einordnung ändert sich selten, und die älteste bekannte ist die beste verfügbare Schätzung; `mart.artikelverkauf.warengruppe_geschaetzt` weist aus, wo geschätzt wurde. Ein Preis dagegen ist eine konkrete Zahl, und ein Preis von heute auf 2023 angewandt ist eine konkret falsche.

## Partitionierung

`core.artikelverkauf_tag` (~20 Mio. Zeilen/Jahr) und `raw.api_antwort` sind monatlich partitioniert, BRIN auf der Zeitachse. `core.partition_anlegen()` legt fehlende Partitionen an — der Importer ruft das vor dem Schreiben auf, damit es keinen Wartungsjob gibt, den man vergessen kann.

**Die Kinder liegen im Schema `part`, nicht neben der Elterntabelle.** Postgres legt sie standardmäßig daneben; bei monatlicher Partitionierung über acht Jahre stehen dann rund hundert Tabellen namens `artikelverkauf_tag_2023_07` in `core` und die fünf, um die es geht, gehen darin unter. Am 26.07.2026 waren es 84 von 110 Tabellen. In Postico ist das lästig, in Metabase unbenutzbar. Ein Test in `src/sync/e2e.test.ts` hält die Regel fest, weil sie bei der nächsten Änderung an `partition_anlegen()` lautlos kaputtginge.

**Was bewusst *nicht* partitioniert ist.** `core.aktionsumsatz_tag` ist ebenfalls eine Tagesfaktentabelle, bleibt aber eine einzige Tabelle: 141 Betriebe × drei Aktionen, und davon ist fast alles leer — am 25.07.2026 waren *alle* 423 Zellen `null`. Eine Partitionierung wäre hier reine Verwaltung ohne Gegenwert, und jede Partition, die niemand braucht, ist genau die Tabelle zu viel, um die es beim Aufräumen von `core` ging.

**BRIN braucht `autosummarize = on`.** Ohne das bleiben frisch angehängte Blöcke bis zum nächsten VACUUM unsummiert — also genau die Zeilen, die eine Round-Table-Auswertung am häufigsten liest. Bei append-only-Tabellen ist das der Normalfall.
**Und:** Storage-Parameter lassen sich **nicht** auf dem partitionierten Index setzen (`This operation is not supported for partitioned indexes`), nur je Kindindex. Deshalb legt `partition_anlegen()` den BRIN gleich richtig an.

**Seit `0083` verträgt `partition_anlegen()` zwei gleichzeitige Anrufer** (`CREATE TABLE IF NOT EXISTS` plus `EXCEPTION WHEN duplicate_table OR duplicate_object OR unique_violation`). Nötig geworden mit `0082`: seither laufen zwei Importschleifen nebenläufig, und beide rufen die Funktion als erste Handlung ihrer Ladetransaktion. Am letzten Tag jedes Monats trafen sie sich im Fenster zwischen Prüfung und `CREATE`, und die Verliererin brach ihre ganze Transaktion ab — nachgestellt auf PostgreSQL 18.4, Einzelheiten in `fehlerkatalog.md`. Der BRIN-Index bekommt seither seinen Namen ausgeschrieben (`<tabelle>_<spalte>_idx`, genau der, den Postgres selbst vergeben hätte), weil es ohne Namen kein `IF NOT EXISTS` gibt und sonst ein zweiter BRIN auf derselben Spalte entstünde.

`sync.posten_holen()` heißt seit `0082` `posten_holen(lauf, anbieter)` — `'lina'` (`marke_key IS NULL`), `'fn'` (`marke_key IS NOT NULL`), `NULL` = alles. Ein unbekannter Wert **wirft**, statt still die ganze Schlange zu liefern: der Filter ist die Drosselung, nicht eine Optimierung. Dazu zwei Teilindizes (`warteschlange_naechster_lina` / `_fn`) mit derselben Spaltenfolge wie die Sortierung — ein Prädikat auf `marke_key` allein filterte erst nach dem Indexscan, und der LINA-Zweig scannte quer durch den weit größeren FoodNotify-Block.

## Markenebene (Konzepte)

LINA kennt die Marken selbst — im Filter heißen sie **Konzepte**, in der API `gruppen`, 14 Stück (`id: 1 = Enchilada`). `getKennzahlen` liefert sogar dreistufig aus: Konzept → Betrieb → Kennzahl. Es muss also nichts aus Betriebsnamen geraten werden. Die Dimension liegt seit `0000` in `core.konzept` und `core.betrieb_konzept`.

**Erwartung: faktisch 1:n.** Ein Aposto ist ein Aposto. Die früher hier notierte Mehrfachzuordnung („Karlsruhe hängt in fünf Konzepten") war die richtige Beobachtung mit der falschen Schlussfolgerung: In `getKennzahlen` liefert die **Gruppe** die Marke, das **Kind** trägt nur die Stadt. Unter der Gruppe *Enchilada* heißt der Betrieb schlicht `Karlsruhe`. Der Name erscheint deshalb fünfmal — das sind fünf Restaurants in einer Stadt, nicht ein Restaurant in fünf Marken. Die Gegenprobe aus den Zahlen stützt das: der verifizierte Juniumsatz von „Karlsruhe" unter Enchilada beträgt 136.612,46 € und stimmt auf den Cent mit der Excel-Zeile *Enchilada Karlsruhe*; ein über fünf Marken geteilter Betrieb müsste ein Vielfaches ausweisen.

**Am 26.07.2026 an echten Daten bestätigt:** 131 Zuordnungen auf 131 Betriebe, **keiner in mehreren Gruppen**. Die Prüfabfrage unten meldet für alle `anzahl_konzepte = 1`. Geladen wird die Zuordnung aus `getKennzahlen` (`groups[].key = 'group_4'` → `children[].key`), die Markenliste aus `analyticsFilterOptions.gruppen` — verbunden über Zahlen, nicht über Namen. Bis dahin war die Ebene **gar nicht geladen**: Schema, Sichten und Dashboard standen, die Tabellen waren leer (siehe `fehlerkatalog.md`).

**Trotzdem als n:m modelliert.** Erstens ist es endgültig erst mit echten Daten prüfbar — die anonymisierten Fixtures enthalten nur eine Gruppe. Zweitens gibt es mit *Eat Tasty* mindestens einen Fall, bei dem eine Mehrfachzuordnung fachlich plausibel ist. Eine n:m-Tabelle mit lauter 1:1-Zeilen kostet nichts; eine 1:n-Spalte, die einen echten Mehrfachfall nicht abbilden kann, kostet eine Migration unter Zeitdruck. Das Hauptkonzept aus `0004` füllt sich im 1:n-Fall vollständig von selbst.

Prüfung, sobald Betriebe geladen sind — eine einzige Zeile mit `anzahl_konzepte = 1` bestätigt die Annahme:

```sql
SELECT anzahl_konzepte, count(*) AS betriebe
  FROM mart.konzept_zuordnung GROUP BY 1 ORDER BY 1;
```

**Praktische Folge, unabhängig vom Ausgang: der Betriebsname ist nicht eindeutig.** Fünf Betriebe heißen „Karlsruhe". Joins laufen deshalb ausschließlich über `core.betrieb.enc_id`; für die Anzeige gehören Konzept und Name zusammen. Genau dafür führt `mart.round_table()` seit `0004` die Spalte `konzept` mit — im Excel steht dort „Enchilada Karlsruhe", in LINAs Rohdaten nur „Karlsruhe".

Deshalb der Umweg über ein **Hauptkonzept** — eine saubere 1:1-Sicht (`0004`):

| Fall | Hauptkonzept | `herkunft` |
|---|---|---|
| genau ein Konzept in LINA | automatisch dieses | `aus LINA eindeutig` |
| mehrere Konzepte | keins, bis jemand entscheidet | `mehrdeutig - Entscheidung fehlt` |
| Eintrag in `manual.betrieb_hauptkonzept` | dieser, immer | `manuell gesetzt` |
| gar kein Konzept | keins | `LINA kennt kein Konzept` |

Die Mehrdeutigen verschwinden nicht, sie laufen als `(nicht zugeordnet)` mit. `mart.konzept_zuordnung` ist die Arbeitsliste dazu. Das ist Absicht: eine stillschweigend geratene Markenzuordnung wäre schlimmer als eine sichtbare Lücke, weil sie in jeder Auswertung mitfährt, ohne sich zu zeigen.

**Median statt Mittelwert** in `mart.konzept_schnitt()` und `mart.round_table_marke()`. Bei 141 Betrieben reicht ein einzelner Ausreißer — ein Neubau im Anlaufjahr, ein Betrieb im Umbau — um einen Mittelwert so zu verziehen, dass die halbe Marke unterdurchschnittlich aussieht. Nur `umsatz_ist` ist eine echte Summe.

`mart.round_table_marke()` stellt beide Maßstäbe nebeneinander: Abweichung zum Median **aller** Betriebe und zum Median der **eigenen Marke**. Damit ist unterscheidbar, ob ein Betrieb schwach ist oder ob seine ganze Marke schwächelt — der Fall, in dem eine Maßnahme beim einzelnen Betrieb ins Leere läuft.

Vorsicht beim Vorzeichen: bei Umsatz ist mehr besser, bei Personal- und Wareneinsatzquoten weniger. Ein positiver Abweichungswert ist also nicht automatisch ein guter.

## FoodNotify: Inventuren (`0044`, 04.08.2026)

`core.inventur` und `core.inventurposition` — der letzte Baustein aus `docs/plan-foodnotify.md` (B1, Stufe 4). Schlüssel und Modellierung folgen bewusst `core.bestellung`/`core.bestellposition` (`0030`), nicht einem neuen Muster:

- **Hängt an `core.kostenstelle`, nicht direkt an `core.marke`.** Wie bei Bestellungen ergibt sich die Marke über `kostenstelle.marke_key` — eine zusätzliche Mandantenspalte auf `core.inventur` wäre eine redundante zweite Wahrheit.
- **`fn_uuid` ist `text`, nicht `uuid`.** FoodNotify liefert hier laut Inventar UUIDv7, trotzdem der konservativere Typ: derselbe Grundsatz wie bei `core.zutat.ware_fn_id` — ein einzelner Wert außerhalb des erwarteten Formats soll keine Transaktion abbrechen. Die Eindeutigkeit trägt der `UNIQUE`-Index, nicht der Spaltentyp.
- **`art` und `status` ohne `CHECK`-Constraint.** Das Vokabular (`signed | counting | canceled`) steht nur im Inventar, nicht an einer echten Antwort gemessen — der Endpunkt wurde nie gegen das echte FoodNotify abgefragt (harte Regel: nie gegen das echte FoodNotify laufen, siehe `AGENTS.md`). Ein `CHECK`, der ein fünftes Wort nicht kennt, ließe die ganze Transaktion scheitern; das ist genau der Fehler, den `core.bestellung.status` schon einmal (`0043`) mit einem zu engen *Parser* gemacht hat, hier vorsorglich auch im Schema vermieden.
- **`core.inventurposition.ware_key` zeigt über `shopArticleId` auf `core.ware` mit `quelle = 'lieferant'`.** Die Falle steht wörtlich in `docs/plan-foodnotify.md` (Zeile 146): `shopArticleId` ist eine Lieferanten-Artikelnummer, keine FoodNotify-eigene Warennummer, und erst recht keine `core.artikel.artikelnummer`. Derselbe Nummernraum wie `core.zutat.ware_fn_id` und `core.bestellposition.lieferanten_nr` — deshalb dieselbe `quelle`-Markierung (`0042`) statt eines neuen Felds.
- **Ersetzen statt Upsert bei den Positionen.** Wie `core.bestellposition`: die Antwort ist der vollständige Stand der Zählung, `DELETE`+`INSERT` je Inventur in einer Transaktion verhindert einen halb sichtbaren Zwischenstand.
- **Kein Eintrag in `sync/nachfuellen.ts`.** Anders als Bestellungen bleibt der Import ein reiner, manueller Backfill (`bun run einreihen --foodnotify-inventuren`) — Begründung mit Zahlen in `docs/entscheidungen.md`.

Unverifiziert bleibt die Antworthülle von `/api/erp/stocktakings` selbst — abgeleitet aus dem Pfadmuster `/api/erp/*`, nie am echten Endpunkt gemessen (`docs/foodnotify-api-inventar.md` §1). Der erste echte Abruf gehört von Hand geprüft.

## Verifikation

`migrations/pruefung.sql` rechnet `mart.round_table()` gegen die Zeile „Enchilada Bayreuth" aus `JULI_Round_Table_Ampelsystem.xlsx` nach. Alle zehn Werte stimmen:

| | berechnet | Excel |
|---|---|---|
| BWA-Monat | 2026-05-01 | Mai (Kopfzeile) |
| Umsatz % | −6,29 | −6,29 |
| Personal / Ampel | 24,79 · grün | 0,2479 · 🟢 |
| WE Bar / Ampel | 23,64 · orange | 0,2364 · 🟠 |
| WE Küche / Ampel | 31,08 · rot | 0,3108 · 🔴 |
| Bewertung / OM | 4,00 · orange / 3 · orange | 🟠 / 🟠 |
| Gesamt / Intensität | rot / Sofort eskalieren | 🔴 / Sofort eskalieren |
| Maßnahme / Priorität | Ja / Hoch | Ja / Hoch |

---

## Kalender, Marktindex und Zeitfenster (Migrationen 0051 / 0052, 11.08.2026)

Fünf Tabellen im `manual`-Schema. Alle fünf tragen **Referenzdaten von außen**, keine
importierten Bewegungsdaten — deshalb `manual` und nicht `core`: der Sync fasst sie nicht an,
und ein Backfill kann sie nicht überschreiben.

| Tabelle | Schlüssel | Warum so |
|---|---|---|
| `manual.plz_bundesland` | `plz` | Die Zuordnung hängt an der PLZ, nicht am Betrieb. Zieht ein Betrieb um, folgt das Bundesland von selbst |
| `manual.feiertag` | `(kuerzel, datum, name)` | Der Name gehört in den Schlüssel: an einem Datum können in einem Land zwei Feiertage zusammenfallen |
| `manual.schulferien` | `(kuerzel, von, name)` | Als **Zeitraum** geführt, wie die Quelle es liefert — ein Zeitraum lässt sich nicht versehentlich halb laden |
| `manual.marktindex` | `monat` | Zwei Reihen nebeneinander (`index_nominal`, `index_real`), plus `stand`: die Reihe wird rückwirkend revidiert |
| `manual.zeitfenster` | `name` | Stammdaten, kein `CASE` in einer Sicht. Eine Fenstergrenze zu ändern ist Pflege, keine Migration |

**Warum `manual.plz_bundesland` und keine Spalte an `manual.betrieb_standort`.** Eine Spalte
am Betrieb müsste bei jedem neuen Standort erneut gefüllt werden und wäre bei zwei Betrieben
in derselben Stadt zweimal gepflegt — mit der Möglichkeit, dass sie sich widersprechen.

**Warum `stand` in `manual.marktindex` Pflicht ist.** Statistikreihen werden nachträglich
revidiert. Ohne Abrufdatum ist nicht nachvollziehbar, gegen welche Fassung ein alter Report
gerechnet hat, und ein Zahlenunterschied sieht dann aus wie ein Fehler.

**Warum `manual.zeitfenster.stunde_bis` ausschließlich ist.** 11 bis 14 sind die Stunden 11,
12, 13. Läuft `stunde_bis <= stunde_von`, geht das Fenster über Mitternacht (22 bis 1 =
Stunden 22, 23, 0) — der Geschäftstag endet um 07:59, Late Night gehört noch dazu.
`mart.zeitfenster_pruefung` findet Löcher und Überlappungen in der Definition; Erwartung leer.

## Lieferantenfreigabe und GFGH (Migration 0055, 12.08.2026)

Zwei Tabellen, und sie liegen aus demselben Grund in `manual` wie die fünf aus `0051`/`0052`:
was eingekauft werden **darf**, steht in keinem Quellsystem. Das ist eine
Einkaufsentscheidung, kein Bericht — der Sync fasst sie nicht an, ein Backfill kann sie nicht
überschreiben. Anlass, Rücklaufzahlen der Erhebung und die Wirkung auf die Auswertung stehen
in `befunde-datenlage.md` und `entscheidungen.md`; hier steht nur, warum das Schema so
aussieht.

| Tabelle | Schlüssel | Warum so |
|---|---|---|
| `manual.lieferant_freigabe` | `dach_name` | Freigegeben wird eine **Firma**, kein Datensatz eines Quellsystems |
| `manual.gfgh_betrieb` | `betrieb_key` | Der Getränkefachgroßhandel ist je Betrieb ein anderer, und die Erhebung fragt nach genau einem |

Beide Tabellen kennen **drei** Zustände, weil keine Zeile erzwungen wird: freigegeben,
ausdrücklich gesperrt (`freigegeben = false`) und — die Abwesenheit einer Zeile — nicht
eingeordnet. Ein `DEFAULT false` wäre hier kein Bequemlichkeitsdetail, sondern eine Behauptung
über Firmen, die nie jemand angesehen hat; die Begründung mit Zahlen in `entscheidungen.md`.

**Warum der Schlüssel `dach_name` ist und kein Surrogat auf `core.lieferant`.**
Ein `lieferant_key` gilt je FoodNotify-Mandant — Distra steht dort viermal, weil vier Mandanten
bei derselben Firma bestellen. Entscheidender ist aber die andere Richtung: die Freigabe soll
auch für Rechnungen gelten, die **nie durch FoodNotify liefen**, und genau die sind der
interessante Fall. Nachgemessen am 12.08.2026: FoodNotify deckt in den letzten zwölf Monaten 51
der 141 Betriebe ab; ein Fremdschlüssel auf `core.lieferant` könnte über den Rest gar nichts
sagen, weil es die Zeile dort nicht gibt. Der Schlüssel ist deshalb dieselbe Textachse wie
`mart.kreditor_konzern` (`0053`): gepflegter Dachname aus `manual.kreditor_gruppe`, ersatzweise
`core.kreditor_name_norm(Verkäufername)`. Die tragen beide Quellen, FoodNotify wie Belegarchiv.

Kein `FOREIGN KEY` auf `manual.kreditor_gruppe.dach_name`: der Dachname ist dort kein Schlüssel,
sondern ein **Zielwert** — 18 Namensvarianten zeigen auf ihn (nachgemessen am 12.08.2026) —, und
eine Freigabe darf vor der ersten Rechnung eines Lieferanten stehen. Der Preis dafür ist ein
Tippfehler, der nichts trifft und sich nicht von selbst meldet; `mart.lieferant_freigabe_stand`
weist ihn als `trifft_nichts` aus, statt ihn zu verhindern.

**Warum der `CHECK` `'getraenke'` verbietet.**
`warengruppe IN ('food', 'nonfood', 'kaffee_tee', 'sonstiges')` — die Lücke in der Aufzählung
ist der Zweck, nicht ein Vergessen. Eine Zeile in `manual.lieferant_freigabe` gilt konzernweit,
ein GFGH aber ist konzernweit weder erlaubt noch verboten. Ohne die Sperre landet der erste
eingetragene Getränkehändler in der konzernweiten Tabelle und ist damit in Aalen freigegeben,
obwohl er nach Heilbronn liefert. Nachgemessen am 12.08.2026: die 13 Zeilen in
`manual.gfgh_betrieb` nennen **zehn verschiedene** Händler — bei einem konzernweiten Schlüssel
hätten neun davon den zehnten überschrieben oder wären am Primärschlüssel gescheitert.

**Warum `gebunden` und `verräumt` dreiwertig sind.**
Beide sind `boolean` ohne `NOT NULL` und ohne `DEFAULT`. Die Erhebung fragt „Bist du am GFGH
gebunden?" und „verräumt der GFGH?"; 44 der 88 Betriebsspalten haben dazu nichts gesagt
(nachgemessen am 12.08.2026 an der Datei selbst). Ein `DEFAULT false` hätte aus „nicht
beantwortet" ein „nicht gebunden" gemacht und damit eine Verhandlungsposition behauptet, die
niemand geprüft hat — und zwar genau falsch herum, denn eine Bindung ist der Grund, warum ein
Preisvergleich folgenlos bleibt. Dasselbe Muster wie beim Hauptkonzept weiter oben: eine
sichtbare Lücke ist besser als ein geratener Wert, der in jeder Auswertung stumm mitfährt.
Nachgemessen am 12.08.2026: in den 13 gesäten Zeilen ist keine der beiden Spalten `NULL` (3 ×
gebunden, 9 × verräumt) — die Dreiwertigkeit ist bisher unbenutzt und steht für die
unbeantworteten Spalten bereit, für die es noch gar keine Zeile gibt.

**Warum `roh_eintrag` neben `dach_name` steht und nicht darunter.**
`roh_eintrag` ist der Zellinhalt verbatim, `dach_name` unsere Deutung davon — zwei Spalten
nebeneinander, kein Feld, das beim Auflösen ersetzt wird. Grund: die Deutung wird besser, die
Aussage des Betriebs nicht. Nachgemessen am 12.08.2026: 13 Zeilen tragen einen Rohtext, **5
davon einen `dach_name`**. Zwei der acht unaufgelösten nennen zwei Händler in einer Zelle
(„Getränke Staude / Team Bev.", „Trinkkartell/Tucher") und sind gar nicht eindeutig auflösbar;
von allen acht trifft nur bei zweien der normalisierte Rohtext überhaupt einen Lieferanten im
Bestand (`Getränke Keller`, `Getränke Weidlich`), die übrigen sechs liefern auf Rechnungen, die
das System noch nicht kennt. Läge der Rohtext unter dem Dachnamen, wären das acht verlorene
Betriebsaussagen und die einzige Spur, an der sich später weiterarbeiten lässt. Dieselbe
Trennung wie bei `core.buchungsbeleg.netto_split_roh` (`0053`). `NULL` in `dach_name` ist damit
ein **zulässiger Endzustand**, keine halbfertige Zeile.

**Die eine harte Bindung: `betrieb_key REFERENCES core.betrieb`.** Die Saat schreibt keine
Schlüsselzahl hinein, sondern löst den Betrieb über `core.betrieb.name` auf — eine falsche Zahl
lädt klaglos und zeigt danach auf den falschen Betrieb. Nachgemessen am 12.08.2026: der `JOIN` in
der Saat ist ein `INNER JOIN` und lässt einen unbekannten Namen ebenso still fallen (14
`VALUES`-Zeilen mit einem absichtlich falschen Namen ergaben 13 Zeilen, keine Meldung). Die
Absicherung, die der Migrationskommentar an dieser Stelle behauptet („bricht am `NOT NULL` des
Primärschlüssels laut ab"), gibt es also nicht; bei einem abweichenden Betriebsnamen fehlt der
GFGH lautlos, und `mart.fremdeinkauf` ordnet dessen Getränke dauerhaft als „nicht eingeordnet"
ein.

### Welcher Preis verglichen wird (Migration 0056, 12.08.2026)

Dieselbe Erhebung, die `0055` ausgelöst hat, wollte je Betrieb und Produkt einen Preis. `0056`
liefert ihn als `mart.einkaufspreis_betrieb` — **keine Schemaänderung, nur eine Sicht**. Sie
steht trotzdem hier, weil sie eine Modellfrage entscheidet: welche Größe „der Preis" ist.

**Zwei Sichten, zwei Preisbasen, und das ist Absicht.** `mart.einkaufspreis_monat` (`0041`)
rechnet `summe_preis / menge` — den **Gebindepreis**. Dort wird eine Ware über die Zeit
verglichen, und derselbe Besteller bucht dieselbe Gebindeeinheit; der Kartonpreis ist die Zahl,
in der ein Einkäufer denkt. `mart.einkaufspreis_betrieb` rechnet `summe_preis / gesamt_menge` —
den Preis je **Basiseinheit**. Hier wird über *Betriebe* verglichen, und dort bucht der eine Betrieb
einen Karton als `menge = 1` und das andere sechs Flaschen als `menge = 6`: dieselbe Ware,
dasselbe Geld, Faktor 6 im Gebindepreis. Die erste Fassung der Sicht rechnete mit dem Gebinde
und meldete genau das als Befund („Grana Padano" 147,90 gegen 14,79, Faktor 10,00).

**Der Beleg für den Wechsel trägt nur im jungen `bar`-Bestand.** Der Migrationskopf begründet
ihn damit, dass die Basiseinheit am Rand enger streut (979 Waren, über Faktor 3: 119 Gebinde
gegen 67 Basis — gemessen über `bar`-Positionen der letzten zwölf Monate). Nachgemessen am
12.08.2026 über die Grundgesamtheit, die die Sicht **tatsächlich** verwendet (alle Bereiche,
ohne Zeitfilter): 2.182 Waren mit mindestens vier Betrieben, Median der Spanne 1,06 gegen 1,07,
über Faktor 3 streuen **286 Waren beim Gebindepreis und 337 bei der Basiseinheit**. Nach dem
eigenen Maßstab der Migration ist die Basiseinheit dort die *schlechtere* Wahl. Die
Entscheidung bleibt richtig — über Betriebe hinweg ist der Gebindepreis schlicht keine
vergleichbare Größe —, aber nicht mit dieser Begründung.

**Was das über `gesamt_menge` sagt: die Basiseinheit ist nicht die saubere Größe, nur eine
andere schmutzige.** Alle Zahlen nachgemessen am 12.08.2026 auf `localhost/lina`:

| gemessen | Zahl |
|---|---|
| Positionen, in denen `gesamt_menge = menge × gebinde_menge` gilt | 162.477 von 634.175 (**25,6 %**) |
| Positionen in der Basis der Sicht | 603.941 |
| davon als `menge_unstimmig` markiert (`0042`) | 5.466 |
| davon ohne `preis_je_einheit` aus `0042` (dort bewusst `NULL`) | 4.985 |
| davon mit abweichendem `preis_je_einheit` (> 0,005) | 7.346 |

Woher die Abweichung kommt, ist ungeklärt; gefüllt ist die Spalte praktisch immer (4 Positionen
mit `gesamt_menge = 0`, keine `NULL`). Genau dafür hat `0042` die Spalte
`core.bestellposition.preis_je_einheit` gebaut und setzt dort `NULL`, wo die Gesamtmenge nicht
belastbar ist — „eine fehlende Zahl ist besser als eine erfundene". `0056` rechnet sie neu und
ungeprüft und umgeht damit die einzige Stelle, an der die Prüfung steht. Folge: der
48.400-EUR-Kaffee aus dem Kopf von `0042` steht wieder in einer Auswertung — `Idee
Entkoffeiniert 50 Pouches A 7G` mit `preis` = 48.400,0000 EUR/kg, im Februar 2026 sogar mit
`vergleichbar = true` und 0,0 Prozent Abweichung, weil alle drei beteiligten Betriebe dasselbe
Artefakt tragen.

**Und die Verpackung ist damit nicht wegnormalisiert, sondern nur verschoben.** Buchen einige
Betriebe die Gesamtmenge in Kartons und andere in Litern, spaltet sich der Preis je Basiseinheit
in zwei Cluster. „Captain Morgan Dark Rum 40% 1l Karton 12x1l": **jeder Betrieb zahlt exakt 147,84
EUR je Gebinde**, die Sicht meldet +84,6 Prozent für die einen und −84,6 Prozent für die
anderen, `vergleichbar = true`. Die Heuristik `einheit_verdaechtig` greift nicht, weil der
Median (6,6733) zwischen den Clustern liegt und kein Quotient ganzzahlig wird. Nachgemessen am
12.08.2026 für Monate ab 2026-04: 78 Gruppen mit auf 0,001 ganzzahliger Spreizung, 643 Zeilen,
davon **311 trotzdem vergleichbar**, geflaggt nur 34 — aus ihnen stammen **45.045 der 55.282
EUR** negativer `mehrkosten` der ganzen Sicht (81 Prozent der gemeldeten „Ersparnis").

Die Regel, die daraus folgt: **die belastbare Preisgröße liegt in `core` (`0042`), nicht in der
Sicht.** Solange `mart.einkaufspreis_betrieb` `summe_preis / gesamt_menge` selbst bildet, gibt
es für dieselbe Ware zwei Preise je Basiseinheit — den geprüften in `core.bestellposition` und
den ungeprüften in der Sicht. Der nächste Eingriff dort ersetzt die eigene Formel durch
`preis_je_einheit` und lässt die unstimmigen Positionen fallen, statt sie mitzurechnen.


### Nachtrag 12.08.2026: zwei Änderungen vor dem Commit

**`mart.fremdeinkauf`:** zwei Zustände statt drei, Standard `nicht freigegeben`. Die
Unterscheidung, die der dritte Zustand trug, steht in der Spalte `grund`. Begründung in
[`entscheidungen.md`](entscheidungen.md).

**`mart.einkaufspreis_betrieb`:** die Sicht rechnet den Preis je Basiseinheit **nicht mehr
selbst**, sondern nimmt `core.bestellposition.preis_je_einheit` aus `0042`. Der oben
beschriebene Befund — 5.466 als `menge_unstimmig` markierte Positionen liefen mit, und der
48.400-EUR-Kaffee war zurück — ist damit behoben. Die Regel dahinter ist allgemein und
gehört hierher: **wer eine geprüfte Größe nachrechnet, verliert die Prüfung.** `0042` hat
`preis_je_einheit` genau dafür gebaut und setzt sie auf NULL, wo die Gesamtmenge nicht
belastbar ist; eine Sicht, die die Formel wiederholt, umgeht diesen NULL-Wert.

---

## Belegarchiv-Zulauf (Migration `0069`, 13.08.2026)

Zwei Spalten und zwei Sichten. Der Anlass steht in `docs/fehlerkatalog.md`, die Mechanik in
`docs/importer.md` — hier die Schemaentscheidungen und ihre Begründung.

### `core.belegart.inhalt_holen` — die Freigabe steht in der Datenbank, nicht im Code

Ob der **Inhalt** eines Ordners geholt wird, ist eine fachliche Frage. Für sechs der
vierzehn Belegarten (16, 3968, 3969, 3971, 3972, 3976) ist sie offen und gehört Eugene
(Punkt 3 in Abschnitt 4 von `docs/plan-datenvollstaendigkeit.md`). Stünde sie als Konstante
im Quelltext, wäre das Umschalten ein Commit, ein Build und ein Deployment; so ist es ein
`UPDATE` auf eine Zeile.

**Gezählt werden alle vierzehn**, auch die nicht freigegebenen. Das ist kein Widerspruch,
sondern die Entscheidungsgrundlage: erst die Zählung sagt, ob dort überhaupt etwas liegt,
das die Aufrufe lohnt. Was dabei herauskommt, steht in `mart.belegarchiv_zulauf` als
Zustand `gezaehlt, nicht freigegeben` — sichtbar statt still.

Gesetzt wird die Spalte **aus der Zählung abgeleitet** (`WHERE EXISTS … belegarchiv_soll`)
und nicht als Liste hingeschrieben. Eine hingeschriebene Liste kann von dem abweichen, was
tatsächlich geholt ist; eine abgeleitete nicht.

### `core.belegarchiv_bestand.quelle` — Zählung und Abzug auseinanderhalten

`zaehlung` kommt täglich, `abzug` nur bei Abweichung. Ohne die Trennung wäre die Tabelle nach
wenigen Tagen überwiegend voll mit Zählungen, und niemand könnte mehr sagen, wann ein Ordner
zuletzt wirklich **geholt** wurde. Die 621 vorhandenen Zeilen vom 12.08.2026 stammen
ausnahmslos aus vollen Abzügen und bekommen deshalb den Vorgabewert `abzug`.

Die Tabelle bleibt eine Zeitreihe (`gemessen_am` im Primärschlüssel). Das kostet 1.834 Zeilen
am Tag und ist genau das, was Phase 4 des Plans für den Zulauf-Wächter braucht: eine
tagesgenaue Kurve je Ordner. Der Index `(betrieb_key, typ_id, quelle, gemessen_am DESC)`
trägt die Frage „letzter Abzug", die der Index aus `0053` ohne `quelle` nicht beantwortet.

### Warum `manual.belegarchiv_soll` stehen bleibt

Sie ist als Tor abgesetzt, aber nicht gelöscht: `mart.belegarchiv_fehlend` führt sie als
dritte Zahl neben Bestand und Ist, und **wer nur zwei davon hat, kann „LINA hat weniger"
nicht von „wir haben weniger geholt" unterscheiden**. Als Handzählung vom 11.08.2026 bleibt
sie außerdem der einzige Beleg dafür, wie der Bestand vor dem ersten Abzug aussah.

### Die Bedingung ist `<>`, nicht `<`

Nachgemessen am 13.08.2026 in Produktion: für **alle 621** abgezogenen Ordner stimmten
`count(*)` aus `core.buchungsbeleg` und `records_total` auf den Beleg genau überein, kein
einziger Ausreißer. Die Gleichheit ist damit eine belastbare Invariante — und Ungleichheit
fängt drei Fälle, die ein „ist er gewachsen?" durchließe: den abgebrochenen Abzug, den in
LINA gelöschten Beleg und den nie geholten Ordner.

## Wiederbelebung aufgegebener Posten (Migration `0070`, 13.08.2026)

### `sync.warteschlange.wiederbelebt` — die Leben, nicht die Versuche

Zwei Zähler nebeneinander, und sie zu verwechseln wäre teuer:

| Spalte | zählt | wird zurückgesetzt |
|---|---|---|
| `versuche` | Anläufe **innerhalb** eines Lebens, Grenze `MAX_VERSUCHE` (4) | beim Wiederbeleben auf 0 |
| `wiederbelebt` | die **Leben**, Grenze `MAX_WIEDERBELEBUNGEN` (3) | nie |

Ohne den zweiten Zähler gäbe es keine Obergrenze: `versuche` fängt bei jedem Rückholen neu
an, ein dauerhaft kaputter Posten liefe also unbegrenzt weiter. Genau das tut der 403-Zweig
in `src/sync/worker.ts` heute — `posten_holen()` zählt hoch, der Zweig zählt herunter, netto
±0 seit neun Tagen. Ein zweiter Zähler ist die kleinste Änderung, die das ausschließt.

`smallint`, nicht `integer`: der Wertebereich ist 0 bis 3.

**Der Index ist partiell** (`WHERE ergebnis = 'aufgegeben'`). Am 13.08.2026 sind das 275 von
168.725 erledigten Zeilen — ein vollständiger Index wäre hier 600-mal so groß wie nötig, und
die Tabelle wächst mit jedem Lauf.

### Warum die Inventuren keine Schemaänderung brauchten

Sie haben ihre Invariante schon: `core.inventur.anzahl_positionen` kommt aus FoodNotifys
`totalNumberOfItems` und sagt, wie viele Positionen die Zählung hat. Ein Zähler wie
`wiederbelebt` wäre dort überflüssig — die Quelle sagt selbst, wann es reicht.

`core.bestellung` hat kein Gegenstück dazu (nachgesehen am 13.08.2026: die Spalte existiert
schlicht nicht). Deshalb der Unterschied in der Behandlung, und nicht aus Laune.

## Prüfsichten-Hygiene (Migration `0071`, 13.08.2026)

**Keine Schemaänderung an einer Tabelle.** 0071 ändert drei Sichten (`metabase.md`) und legt
genau einen Index an.

### `aufgabe_belegzahl_betrieb` — der Zugriffspfad für „war die letzte Zählung keine_daten?"

```sql
CREATE INDEX aufgabe_belegzahl_betrieb
    ON sync.aufgabe ((parameter->>'linaBetriebId'), beendet_am DESC)
 WHERE endpunkt = 'la:belegzahl';
```

`mart.belegarchiv_zulauf` muss je Betrieb die jüngste `la:belegzahl`-Aufgabe finden. Der
vorhandene Index aus 0005 — `(endpunkt, betrieb_enc_id, beendet_am DESC)` — trägt die Frage
nicht: `betrieb_enc_id` ist bei allen `la:`-Zeilen NULL, der Betrieb steckt im
`parameter`-JSON.

**Partiell auf den einen Endpunkt**, weil das die einzige Frage ist, die diesen Pfad braucht —
und weil `sync.aufgabe` seit 0069 um 1.834 Zeilen am Tag wächst, rund 670.000 im Jahr. Ein
voller Index wäre hier deutlich größer als nötig. Es ist derselbe Grund wie bei
`warteschlange_aufgegeben` in 0070.

## Bestelldetails altern nach (Migration `0072`, 13.08.2026)

### `core.bestellung.detail_geholt_am` — warum eine Spalte und keine Abfrage

„Wann wurde diese Bestellung zuletzt im Detail geholt?" ließe sich aus `sync.aufgabe`
beantworten. Das wäre aber je Nacht eine Gruppierung über 66.966 `orderId`-Parameter in einer
Tabelle, die seit 0069 um 1.834 Zeilen am Tag wächst. Die Spalte beantwortet dieselbe Frage
mit einem Indexzugriff — und sie steht dort, wo auch die Bestellung steht, also sieht sie
jeder, der die Zeile ansieht.

**`NULL` heißt „seit Einführung dieser Spalte nicht geholt", nicht „nie".** Alle 66.966
vorhandenen Zeilen starten auf NULL, und genau das ist gewollt: sie **sind** der eingefrorene
Altbestand, den der Nachholauf abarbeitet. Die Spalte braucht keinen Backfill, weil ihr
Anfangswert die Wahrheit sagt.

**Gestempelt wird nur von `fn:bestellung`**, nicht vom Listen-Upsert bei `fn:bestellungen` —
der frischt allein den Status auf. Sonst sähe eine Bestellung, deren Status sich änderte, aus
wie eine, deren Liefermenge frisch ist.

### `bestellung_detail_faellig` — partiell auf die nicht-finalen

```sql
CREATE INDEX bestellung_detail_faellig
    ON core.bestellung (bestellt_am DESC)
 WHERE coalesce(status, '') NOT IN ('canceled', 'finished');
```

`canceled` und `finished` sind 3.362 von 66.966, und um die geht es nie — sie ändern sich
nicht mehr. Derselbe Grund wie bei `warteschlange_aufgegeben` (0070) und
`aufgabe_belegzahl_betrieb` (0071).

## `core.name_norm()`: Apostrophe werden gelöscht (Migration `0073`, 13.08.2026)

Die Funktion faltet Umlaute (`ü` → `ue`) und Akzente (`é` → `e`), damit LINA und FoodNotify
denselben Namen gleich schreiben. Die Apostroph-Zeichen `´`, `` ` `` und `'` standen dabei mit
je einem **Leerzeichen** als Ziel in `translate()`, das typografische `’` fehlte ganz.

```
vorher:  name_norm('Lehner´s Wirtshaus Rastatt GmbH') → 'lehner s wirtshaus rastatt'
         name_norm('Lehners Wirtshaus Rastatt GmbH')  → 'lehners wirtshaus rastatt'
nachher: beide → 'lehners wirtshaus rastatt'
```

`translate()` löscht jedes Quellzeichen ohne Zielzeichen — die fünf Apostroph-Varianten stehen
deshalb am Ende der Quellzeichenkette und haben in der Zielkette keine Entsprechung mehr.

**Gemessen über alle 79 Restaurants × 141 Betriebe:** 59 exakte Treffer vorher, 60 nachher,
**0 verloren**, keine neue Kollision. Apostrophe tragen nur 6 der 79 Restaurantnamen und
keiner der 141 Betriebsnamen. Genau ein Betrieb hing daran.

## Der Vergleichstag als Materialisierung (`0084`)

**Warum die Sicht aus `0051` so nicht materialisierbar war.** Sie holte je
Zeile über `LEFT JOIN LATERAL … ORDER BY geschaeftstag DESC LIMIT 4` ihre vier
Nachbartage. Über den ganzen Bestand wurde der Aufbau **nach zehn Minuten
abgebrochen**; die Fassung mit Fensterfunktion und Kumulierung braucht 33,1 s
kalt und 35,2 s warm (188.640 Zeilen), beziehungsweise 39 s für die
443.304 Zeilen aller 141 Betriebe.

**Wie der Umbau funktioniert.** Der Vergleichsvorrat — kein Feiertag, Umsatz
> 0 — bekommt je Betrieb und Wochentag eine laufende Nummer (`row_number`) und
eine kumulierte Summe. Der Schnitt der letzten vier Vorrats-Tage vor einem
beliebigen Tag ist dann eine **Differenz zweier kumulierter Werte** statt einer
eigenen Suche: zwei Gleichheits-Joins gegen 188.640 Unterabfragen. Feiertage
bleiben außerhalb des Vorrats, bekommen aber weiterhin einen Vergleichswert —
genau die Eigenschaft, um die es fachlich geht.

**Dass das keine Näherung ist, ist ein Test und keine Messung.**
`src/sync/vergleichstag.test.ts` stellt die Logik aus `0051` wörtlich gegen
das, was in der Materialisierung steht, und besteht nur bei null Abweichung in
acht Spalten. Am 20.08.2026 über 9.432 Zeilen, drei Betriebe, volle Historie
2018–2026, 352 Feiertage darin: null.

**Der Kalender deckt seit `0084` alle 141 Betriebe**, nicht mehr nur die 60 mit
gepflegter PLZ. Wer keinen Standort hat, bekommt die neun **bundesweiten**
Feiertage und **keine** Schulferien — `ist_schulferien` ist dort `NULL` und
nicht `false`, weil zwischen Bayern und Bremen sechs Wochen Sommerferien
liegen. `NULL` heißt unbekannt, `false` hieße nachgesehen. Die Herkunft steht
in `kalender_quelle`.

**Zwei Nachschlagewege wurden dabei ersetzt.** Die alte Sicht holte Feiertag
und Ferien je Zeile per `LATERAL … LIMIT 1`; bei 141 Betrieben und vier
Nachschlagen (Feiertag, Ferien, Vortag, Folgetag) wären das 1,8 Mio
Unterabfragen. Stattdessen werden beide einmal auf `(kuerzel, datum)`
vorverdichtet — Schulferien über `generate_series` auf Tageszeilen — und per
Gleichheits-Join angehängt. `min(name)` statt `LIMIT 1`: dieselbe Absicht,
deterministisch.

**Vor- und Folgetag über `datum ± 1`, nicht über `lag`/`lead`.** Die Tagesachse
ist der Bestand selbst, und der ist nicht lückenlos: 3.144 verschiedene
Geschäftstage in 3.146 Kalendertagen (20.08.2026). `lag` spränge über die
beiden Lücken hinweg und behauptete eine Nachbarschaft, die es nicht gibt.

## Feiertagsnamen werden beim Lesen vereinheitlicht (`0084`)

`manual.feiertag_alias` (Tabelle, in `pflege/` erweiterbar) ordnet
Schreibweisen einander zu; `mart.feiertag_normiert` wendet sie an und behält
den Rohwert in `name_roh`. **Normiert wird beim Lesen, nicht beim Import** —
dieselbe Haltung wie bei `raw.api_antwort`: die Rohzeilen bleiben, wie die
Quelle sie geliefert hat. Anlass und Messwerte in `befunde-datenlage.md`.

## Wetter (`0086`, `0087`)

**Der Schlüssel ist die gerundete Koordinate, keine Orts-ID.** Zwei
Nachkommastellen sind rund 1,1 km und damit weit unter dem Stationsabstand
(im Test 5,2 km). 48 Gitterpunkte für 60 Betriebe, keine ID-Verwaltung, und
zwei Betriebe an derselben Adresse bekommen bauartbedingt dasselbe Wetter. Wer
einen Standort nachträgt, bringt seinen Gitterpunkt ohne Codeeingriff mit —
`mart.wetter_ort` ist abgeleitet, nicht gepflegt.

**`manual.wetter_stunde.zeitpunkt` ist `timestamptz` und damit UTC-verankert,
nicht Ortszeit.** In der Nacht zur Winterzeit gibt es 02:00 Ortszeit zweimal;
ein Schlüssel auf der Ortszeit kollidiert dort. Geschäftstag und Stunde werden
beim Lesen über `core.geschaeftstag()` abgeleitet — und der schneidet um 08:00
Berliner Zeit. Wer naiv auf den Kalendertag verdichtet, verschiebt das Wetter
um acht Stunden gegen den Umsatz.

**Stündlich und nicht gleich der Tageswert.** 48 Gitterpunkte × 3.144 Tage ×
24 h sind rund 3,6 Mio Zeilen — neben 27,7 Mio Artikelzeilen nichts. Dafür ist
„wie war das Wetter zur Mittagszeit" später ohne neuen Abruf beantwortbar. Ein
Gewitter um 4 Uhr räumt keine Terrasse; ein Tagesmaximum weiß das nicht.

**Die Klassengrenzen sind Daten, nicht Code** (`manual.wetter_klasse`, gepflegt
über `pflege/wetter_klasse.csv`) — dieselbe Bauart wie das Ampel-Regelwerk.
`von` einschließlich, `bis` ausschließlich, `NULL` offen; jede Kategorie ist
nach unten **und** oben offen, damit ein 42-Grad-Tag in der Randklasse landet
statt herauszufallen. `mart.wetter_klasse_pruefung` findet Lücken und
Überlappungen.

---

## Pflichtartikel (Migration `0094`)

Drei handgepflegte Tabellen und drei Materialisierungen. Die Vorgaben kommen vom
Fachbereich, die Bewegungsdaten aus FoodNotify.

### Die drei `manual`-Tabellen

| Tabelle | Schlüssel | Inhalt |
|---|---|---|
| `manual.pflichtartikel_liste` | Konzept + Bereich + `gueltig_von` | Kopfzeile je Liste: Laufzeit, Quelle |
| `manual.pflichtartikel` | dazu Artikelnummer + Bezeichnung | die 765 Positionen |
| `manual.pflichtartikel_alias` | Konzept + Artikelnummer | Nachfolgenummern |

**`gueltig_von` steht im Schlüssel**, damit eine Folgeliste neben der bisherigen
stehen kann statt sie zu überschreiben. Die Wilma-Wunder-Liste ist eine
Sommerkarte mit Laufzeit bis 04.10.2026; die Winterkarte ist damit absehbar und
soll ein Commit in `pflege/` sein, keine Migration.

**`UNIQUE NULLS NOT DISTINCT` auf `manual.pflichtartikel`.** 112 der 765
Positionen haben keine Artikelnummer — bei GFGH-Getränken hat jeder Betrieb
einen eigenen Nummernkreis. Ohne `NULLS NOT DISTINCT` ließe Postgres beliebig
viele „Pepsi Cola ohne Nummer" nebeneinander zu, und der Pflege-Upsert hätte
keinen Angriffspunkt.

### `core.artikel_name_norm()` — und warum nicht `core.name_norm()`

Eine zweite Normalisierungsfunktion neben der aus `0073`, und das ist kein
Versehen. `core.name_norm()` ist für **Betriebsnamen** gebaut und streicht am
Wortende Rechtsformen — darunter `kg`, weil das dort *Kommanditgesellschaft*
heißt. In einem Artikelnamen ist „2,5Kg" eine **Mengenangabe**, und ein
Vergleich, der sie wegwirft, trifft das falsche Gebinde. Hergang im
`fehlerkatalog.md`.

`core.artikel_name_norm()` faltet Umlaute und Akzente, **löscht** Apostrophe
(der nachgemessene Befund aus `0073`: „Bailey's" → „baileys"), schneidet
FoodNotifys Gebindewiederholung ab dem ersten Doppelpunkt ab
(`"… 2,5Kg:karton 4 X 2,5Kg"`) und macht aus allem Übrigen ein Leerzeichen.
Letzteres hat eine beabsichtigte Nebenwirkung: `LIKE`-Platzhalter können den
Namensvergleich nicht erreichen.

### Der Schlüssel zwischen Liste und Einkauf

**`core.bestellposition.lieferanten_nr`, nicht `core.ware.fn_id`.** Letztere
führt je nach `core.ware.quelle` zwei verschiedene Nummernkreise in derselben
Spalte; über sie gemessen trafen 10,1 % der Aposto-Listennummern, über
`lieferanten_nr` 100 %. Die Spalte ist zu 99,8 % gefüllt. Begründung mit
Messwerten im Kopf von `0094` und im `fehlerkatalog.md`.

**Der Bereich (Küche/Bar) ist beschreibend, nie eine Joinbedingung.** Die
Betriebe buchen Küchenware über die Bar-Kostenstelle und umgekehrt; geprüft wird
je Konzept gegen die Vereinigung beider Listen.

### Die drei Materialisierungen

| Sicht | Korn | Trägt |
|---|---|---|
| `mart.pflichtartikel_klassifikation_basis` | Konzept × Fenster × Artikel | den Zustand je Artikel |
| `mart.pflichtartikel_einkauf_basis` | + Betrieb × Monat × Zustand | Kacheln, Verlauf, Rangliste |
| `mart.pflichtartikel_artikel_basis` | Konzept × Fenster × Betrieb × Artikel | beide Drilldowns |

**Die Klassifikation läuft über Artikel, nicht über Positionen.** Im
Zwölfmonatsfenster stehen 6.852 verschiedene Artikel gegen rund 600.000
Positionen, und der Namensabgleich ist ein Präfixvergleich gegen bis zu 765
Listeneinträge. Über die Positionen gerechnet lief er in einen Zeitausfall
(> 2 min, abgebrochen), über die Artikel sind es Sekunden.

**Die Reihenfolge beim Auffrischen ist bindend**: die beiden unteren lesen die
obere. Steht in `src/sync/pflichtartikel_sichten.ts`, registriert in
`mart.materialisierung_stand` unter dem Merker `pflichtartikel_refresh`.


## Bounti: Schulung und Audits (Migrationen `0096`, `0097`)

Elf Tabellen in `core`, achtzehn Sichten in `mart`. Der Aufbau und jede
gemessene Zahl stehen in [`bounti-api-inventar.md`](bounti-api-inventar.md) —
§ 9 beschreibt die Auswertungsschicht, die Dashboards darauf stehen in
[`dashboards.md`](dashboards.md).

Drei Eigenheiten, die hier festgehalten gehören, weil sie beim Lesen der Sichten
sonst als Fehler erscheinen:

**Eine Person kann an mehreren Standorten stehen.** Jede über Personen
aggregierte Betriebszahl zählt sie mehrfach; die Summe über alle Betriebe ist
deshalb größer als die Kopfzahl des Unternehmens.
`mart.bounti_mehrfachzuordnung` ist keine Fehlerliste, sondern die Erklärung
dafür.

**Die Zuordnung Person → Standort ist die von heute.** Bounti führt dazu keine
Historie. Wer den Betrieb gewechselt hat, bringt seine alten Zuweisungen mit —
weit zurückliegende Monate in `mart.bounti_schulung_verlauf` sind deshalb eine
Annäherung und keine Messung.

**`assessmentScore` ist ein Bruch, `achievedPercentage` nicht.** Bountis eigene
Doku sagt „0.8 is 80%" für das eine und liefert das andere bereits als
Prozentzahl. Beide landen nach Regel 6 als Prozentzahl in der Datenbank; die
Umrechnung passiert in `src/bounti/laden.ts` und warnt, wenn sich die Skala
ändert.

## `core.bestellung`: zwei Fingerabdrücke (Migration `0098`)

| Spalte | Bedeutung |
|---|---|
| `listen_fingerabdruck` | md5 über den kanonisch sortierten Eintrag aus `fn:bestellungen`, bei jedem Listenabruf neu gesetzt |
| `detail_fingerabdruck` | für welchen Listenstand `fn:bestellung` zuletzt geholt wurde |

`listen_fingerabdruck IS DISTINCT FROM detail_fingerabdruck` heißt: das Detail
ist nicht auf dem Stand der Liste, also gibt es Arbeit. Das ersetzt das
rollierende 45-Tage-Fenster, das jede Bestellung vierzehnmal holte, obwohl sie
sich im Schnitt einmal ändert.

**Warum aus der Liste und nicht aus dem Detail.** `raw.payload_hash` auf
`fn:bestellpositionen` ist als Änderungsmerkmal unbrauchbar: 81 % der
Änderungen dort sind `concreteProduct.stock` (der aktuelle Lagerbestand des
Artikels) und `timeModified` des Artikelstamms. Gemessen am 25.08.2026: in 400
Bestellungen über zwölf Tage änderte sich **kein einziges Mal** etwas am Inhalt
der Bestellung, während 322 der 400 Rohantworten verschieden waren. Der
Listeneintrag trägt diese Felder nicht.

**NULL in beiden Spalten** ist der Bestand aus der Zeit vor `0098`. Er gilt
nicht als veraltet — `NULL IS DISTINCT FROM NULL` ist falsch — und bekommt
seinen Vergleichswert, sobald sein Listeneintrag das nächste Mal gelesen wird.

## Nulltage, Fensterrand, Pflichtartikel-Korn (Migration `0100`, 10.09.2026)

**`sync.quelle.nachzuegler_tage`** (integer, NULL für alles außer Tagesberichten): das
konfigurierte Rückschaufenster, gespiegelt aus `src/lina/endpunkte.ts` durch `quellenSpiegeln()`
bei jedem Lauf. Bis zum ersten Lauf nach `0100` NULL; `mart.nachzuegler_tiefe` fällt dann auf
den beobachteten Abstand zurück. Zweck: der Rand des Fensters wird am Sollwert gemessen, nicht
an einem Artefakt aus Lauf 1.

**`mart.umsatztag_luecke`** (Sicht, nicht materialisiert; rund 70 ms lokal, in Produktion
eine Aggregation über 120 Tage `core.artikelverkauf_tag` mit Partitionsbeschneidung): eine
Zeile je Betrieb und Geschäftstag, an dem `sum(artikelverkauf_tag.umsatz_netto) > 0` und die
Gesamtzeile des Umsatzberichts (`hauptsparte_key IS NULL AND verkaufsstelle_key IS NULL`) null
oder fehlend ist. `nachgeholt`/`offen`/`zuletzt_eingereiht` kommen aus `sync.warteschlange`:
Posten für `getUmsatzbericht`, deren `erstellt_am` hinter `zeitraum_von + Fenster + 1` liegt —
also nicht vom täglichen Fenster stammen. Ein Tag ist ein Konzernbericht; die Nachholung gilt
für alle Betriebe des Tages.

**`mart.umsatz_lochtag`** (Sicht seit `0039`, erweitert in `0101`): je Geschäftstag der letzten
120 Tage mit `betriebe_mit_umsatz < 0.6 × betriebe_erwartet` (28-Tage-Schnitt davor). Neu
angehängt: `alter_tage`, `nachgeholt`, `offen`, `zuletzt_eingereiht`, `zustand` — gerechnet wie in
`mart.umsatztag_luecke`, aus denselben `getUmsatzbericht`-Posten hinter dem Fenster. Ein Tag,
der zugleich Nulltag und Lochtag ist, zählt seine Nachholungen deshalb in beiden Sichten — das
ist richtig, es sind dieselben Aufrufe.

**`mart.pflichtartikel_klassifikation_basis`**: das CTE `ist` gruppiert auf
`(konzept, gueltig_von, gueltig_bis, nr, nm)` mit `min(bp.name) AS name_roh`. Vorher stand
der Rohname im DISTINCT, und Umlaut-Varianten sprengten den Unique-Index
`pflichtartikel_klassifikation_korn`. Eine materialisierte Sicht ist nicht änderbar, deshalb
`DROP … CASCADE` und Neuanlage samt elf Abhängigen (aus `pg_get_viewdef` gezogen, daher in
Postgres-Formatierung). `src/sync/pflichtartikel_sichten.test.ts` prüft das Korn mit beiden
Schreibweisen.

**`sync.schema_abweichung`**: fünf Zeilen vom 29.07./01.08.2026 (int4-Überläufe bei `guests`
und `counts`, Wert verworfen und dort abgelegt) sind quittiert. Die Abfrage
`WHERE quittiert_am IS NULL` aus `AGENTS.md` ist wieder leer.

---

## Schema `mcp`: der semantische Katalog (Migrationen 0102/0103, 13.09.2026)

Wissen **über** das Schema, keine Fachdaten — deshalb ein eigenes Schema und nicht ein paar
Tabellen in `manual`. Derselbe Schnitt wie bei `sync`: der Betriebszustand eines Dienstes
gehört nicht zwischen die Zahlen, über die er Auskunft gibt. Der Name ist englisch wie `raw`,
`core` und `mart` — ein Schichtname, kein LINA-Begriff.

Gebraucht wird er vom MCP-Server (`mcp/`, `docs/plan-skybridge.md`), der die Daten aus Claude,
ChatGPT und Copilot befragbar macht.

| Tabelle | Eine Zeile je | Trägt |
|---|---|---|
| `mcp.sicht` | `mart`-Sicht | **Körnung**, Thema, ob eine naive Summe etwas bedeutet |
| `mcp.achse` | Achse | Worüber gruppiert und verbunden wird |
| `mcp.sicht_achse` | Sicht × Achse | Abgeleitet aus dem Katalog, nicht von Hand |
| `mcp.kennzahl` | Sicht × Spalte | Welche Aggregation die Spalte verträgt |
| `mcp.fallstrick` | Regel | Was vor dem Lauf gesperrt oder gewarnt wird |
| `mcp.nutzer` | Nutzer | Mailadresse, argon2id-Hash, Stufe (`lesen`/`fragen`/`gesperrt`), aktiv, `max_verbindungen` (`0139`, NULL = keine Grenze), `verdraengen` (`0140`: an der Grenze älteste trennen statt ablehnen) |
| `mcp.oauth_client` | registriertem Client | ChatGPT, Claude, VS Code — melden sich selbst an |
| `mcp.oauth_code` · `mcp.oauth_token` | Code bzw. Auffrischungstoken | jeweils als Hash. `oauth_token.kette_id` (`0139`): die Verbindung, über Rotationen gleich, lebend = ein Token je Kette. `widerruf_grund` (`0140`): was wir selbst widerrufen haben (`getrennt`/`verdraengt`/`konto`), löst beim erneuten Vorlegen keine Diebstahlserkennung aus |
| `mcp.verbindung_stand` (Sicht) | aktivem Konto | Grenze, lebende Verbindungen, Ablehnungen der letzten 30 Tage — nur für `mcp_anmeldung`, nennt Mailadressen |
| `mcp.nutzer_aktivitaet` (Sicht, `0148`) | Konto | `zuletzt_aktiv`, Aufrufe und aktive Tage der letzten 30 Tage aus `mcp.zugriff` — nur für `mcp_anmeldung`. `mcp.nutzer.letzter_login` ist die letzte Passwortanmeldung, kein Aktivitätsmaß |
| `mcp.nutzung_tag`, `mcp.wiederholte_fragen`, `mcp.anmeldung_tag` (Sichten) | Tag und Werkzeug / Abfrage / Tag | Bis `0148` als `mart.mcp_nutzung`, `mart.mcp_wiederholte_fragen`, `mart.mcp_anmeldung` — für jeden Nutzer lesbar. Seitdem nur für `mcp_anmeldung` |
| `mcp.oauth_schluessel` | Schluessel | das RS256-Paar, mit dem Tokens signiert werden |
| `mcp.anmeldung_protokoll` | Anmeldeversuch | gelungen wie gescheitert |
| `mcp.zugriff` | Anfrage | Das Protokoll. Seit `0148` schreibt und liest es **nur** `mcp_anmeldung`; `mcp_leser` hat kein Recht darauf (vorher sah jeder Nutzer die Abfragen aller). `beleg` (uuid) ist, was der Client als `protokoll_id` bekommt — eine fortlaufende Nummer verriete die Zahl aller Aufrufe. Wer die Nutzung sehen darf: `mcp.nutzer.darf_nutzung`, Werkzeug `nutzung_auswerten` |
| `mcp.einrichtung_offen` | offener Punkt | Was die Migration nicht selbst tun konnte |

### Die Körnung ist das wichtigste Feld

**Gemessen am 13.09.2026:** von 188 Tabellenkommentaren in `mart` tragen 114 ein Warnwort,
aber nur **23** schreiben aus, wovon sie eine Zeile je Einheit führen. Genau das braucht ein
Sprachmodell, bevor es summiert: `mart.umsatz_tag` darf man summieren,
`mart.umsatz_tag_sparte` nur je Sparte, `mart.round_table_monat` gar nicht.

`0103` trägt sie für **158 Sichten** nach. `mcp.koernung_in_kommentare()` hängt sie
zusätzlich an den Tabellenkommentar — damit nützt dieselbe Arbeit dem MCP-Server, Metabase
und jedem Agenten im Repository gleichzeitig. Die Funktion ist idempotent (sie erkennt die
Marke `Koernung:`) und hat beim ersten Lauf 71 Kommentare ergänzt.

`koernung IS NULL` ist deshalb kein Schönheitsfehler: es steht in `mcp.koernung_fehlend` und
erzeugt zur Laufzeit eine Warnung. Eine Lücke, die sich zeigt, ist besser als eine geratene
Angabe, die sich nicht zeigt (harte Regel 10).

### Regeln als Daten, Prädikate als Code

`mcp.fallstrick.art` benennt eine **Regelart**, die Parameter stehen daneben, das Prädikat
steht in `mcp/src/pruefen.ts`. Dasselbe Muster wie bei den Ampelregelwerken (Entscheidung 5):
eine neue Warnung ist eine Migration, kein Deploy.

**Eine Regelart ohne Umsetzung lässt den Server nicht starten.** Sonst könnte eine Migration
eine Wache eintragen, die nicht wacht — genau die Sorte stiller Ausfall, gegen die Regel 10
geschrieben wurde.

### `mcp.achse` ist die Quelle, Metabase der Abnehmer

`metabase/beziehungen.ts` führte seine Achsen bis zum 13.09.2026 als Konstante. Seit der
MCP-Server dieselbe Auskunft braucht — worüber zwei Sichten zusammenfinden —, liest das
Skript sie aus `mcp.achse`. Zwei Listen derselben Beziehungen wären zwei Wahrheiten: eine
Achse, die hier ergänzt und dort vergessen wird, fällt niemandem auf, bis jemand einen Sprung
vermisst, den es in Metabase gibt und im Chat nicht.

Die Tabelle führt **auch** Achsen ohne Dimensionssicht (`monat`, `geschaeftstag`, `konzept`).
Für den Chat sind sie wichtig, für Metabase kein Fremdschlüssel — ein FK braucht ein Ziel.
Der Filter `ziel_sicht IS NOT NULL` hält dieselbe Entscheidung fest wie vorher die Auswahl
der Zeilen im Skript.

### Die Leserolle

`mcp_leser`: `USAGE` nur auf `mart`, `manual`, `ampel`, `mcp`, `SELECT` darauf, und als
einziges Schreibrecht `INSERT` auf `mcp.zugriff`. Dazu
`default_transaction_read_only = on`, `statement_timeout = 20s`.

**Warum die Rolle und nicht ein SQL-Filter im Code:** ein Filter, der `core` verbieten soll,
ist eine Liste von Umgehungen, die man nicht kennt — CTE, Funktion, `search_path`,
Kommentartrick. Postgres hat die Prüfung eingebaut und sie ist vollständig. Der Parser im
Server kommt **dazu**, für die Fallstricke, nicht für die Rechte.

Das Passwort setzt ein Mensch von Hand (harte Regel 2). Bis dahin steht der Fehlstand in
`mcp.einrichtung_offen` und `/status` meldet ihn — die Migration bricht **nicht** ab, das
hielte sonst den Containerstart an.


### Die Anmeldung: zwei Rollen, nicht eine (Migration 0104, 13.09.2026)

Der MCP-Server ist seit dem 13.09.2026 sein **eigener** Autorisierungsserver — kein Entra,
kein WorkOS. Begründung in `entscheidungen.md`; hier steht, was das fürs Schema heißt.

**Die tragende Entscheidung ist die zweite Datenbankrolle.** `mcp_leser` führt
Nutzereingaben als SQL aus, und `mcp` steht auf der Liste der erlaubten Schemata, weil der
Katalog dort liegt. Lägen Passworthashes und Signierschlüssel unter derselben Rolle, wäre

```sql
SELECT privat_jwk FROM mcp.oauth_schluessel;
```

eine gültige Abfrage — und wer sie stellt, kann sich beliebige Tokens ausstellen, also die
Anmeldung ganz umgehen.

| Rolle | Sieht | Sieht nicht |
|---|---|---|
| `mcp_leser` | `mart`, `manual`, `ampel`, den Katalog in `mcp` | `mcp.nutzer`, `mcp.oauth_*`, `mcp.anmeldung_protokoll` |
| `mcp_anmeldung` | genau diese Anmeldetabellen | `mart`, `manual`, `ampel`, `core` |

Beide Richtungen sind gemessen (`psql` als die jeweilige Rolle, und in den Tests), nicht
angenommen. Eingerichtet von `mcp.rechte_anmeldung_auffrischen()`, idempotent.

**Was als Hash gespeichert wird:** Passwörter mit argon2id (`Bun.password`),
Autorisierungscodes und Auffrischungstokens mit SHA-256. Ein Datenbankabzug enthält damit
nichts unmittelbar Verwendbares — die einzige Ausnahme ist der private Signierschlüssel, und
genau deshalb ist er für `mcp_leser` unsichtbar.

## Schwellen je Marke: `ampel.regel_konzept` (Migration `0107`, 20.09.2026)

Seit `0004` lag das Ampelregelwerk als Daten in `ampel.regel` — eine Zeile je Regelwerk und
Bereich, mit **einer** Schwelle für alle 141 Betriebe. Der Wareneinsatz gilt seit `0107` je
Marke, und dafür kam eine Tabelle dazu.

```
ampel.regel_konzept
  (regelwerk_key, bereich)  →  ampel.regel        FK, ON DELETE CASCADE
  konzept_key               →  core.konzept
  schwelle_gruen / _orange
  ohne_urteil  boolean      hier wird BEWUSST nicht bewertet
  hinweis      text         warum — bei ohne_urteil Pflicht
```

Zwei CHECK-Beschränkungen, beide gegen stille Fehler:

* **`regel_konzept_entweder_oder`** — ein Satz ist entweder vollständig oder ausdrücklich
  ausgesetzt. Eine fehlende Schwelle fiele sonst in `ampel.bewerte()` auf den Rückfall
  durch, und niemand sähe, dass die Marke eigentlich einen eigenen Wert haben sollte.
* **`regel_konzept_ausgesetzt_begruendet`** — `ohne_urteil` ohne `hinweis` ist in einem
  Jahr nicht mehr von einem vergessenen Satz zu unterscheiden.

### `ampel.bewerte()` löst jetzt in drei Stufen auf

Von spezifisch nach allgemein. Die Reihenfolge steht fest, damit sie nicht beim ersten
Überschneidungsfall neu erfunden wird — heute überschneiden sich die oberen beiden nirgends:

1. `core.schwellenwert_betrieb`, wenn die Regel `schwellenquelle = 'lina_betrieb'` trägt
   (nur Personal, nur im Regelwerk `lina_betrieb`)
2. `ampel.regel_konzept` für das Hauptkonzept des Betriebs — trägt die Zeile `ohne_urteil`,
   ist das Ergebnis `NULL`
3. die festen Schwellen der Regel selbst

Das `EXISTS` vor Stufe 2 ist kein Zierrat: ohne es kostete jede Bewertung die
Konzeptauflösung, auch in den vier Bereichen ohne Markensätze. `mart.round_table_monat`
ruft die Funktion beim Auffrischen rund **88.000 Mal** auf (141 Betriebe × 104 Monate ×
6 Bereiche).

### Warum die Konzeptauflösung im Schema `ampel` liegt

`ampel.hauptkonzept(betrieb_key)` und `ampel.konzept_je_betrieb` bilden dieselbe Regel ab
wie `mart.konzept_zuordnung.hauptkonzept` (Handentscheidung vor LINA-Eindeutigkeit,
Mehrdeutige bleiben `NULL`), liegen aber bewusst nicht dort: `ampel.bewerte()` hängt an
dieser Auflösung, und `mart` hängt an `ampel.bewerte()`. Ein Blick von `ampel` nach `mart`
wäre ein Ring, der beim nächsten `CREATE OR REPLACE` in `mart` auffliegt. Dass `ampel` nach
`core` sieht, gibt es seit `0004` (`core.schwellenwert_betrieb`).

**Mehrdeutige Betriebe fallen auf den Rückfall** — sie haben kein Hauptkonzept und damit
keinen Markensatz. Wer das ändern will, pflegt `manual.betrieb_hauptkonzept`; die
Arbeitsliste steht in `mart.konzept_zuordnung WHERE hauptkonzept IS NULL`.

## Der Katalog liest Spalten aus `pg_attribute` (Migration `0108`, 20.09.2026)

`mcp.achsen_ableiten()` und `mcp.sicht_katalog` lasen die Spalten aus
`information_schema.columns`. **Dort stehen materialisierte Sichten nicht** — der
SQL-Standard kennt sie nicht, also führt PostgreSQL sie dort auch nicht. Die Folge: die
vierzehn materialisierten `mart`-Sichten hatten seit dem Aufbau des Katalogs keine Spalten
und keine Achsen, darunter `mart.round_table_monat`. Hergang und Auswirkung in
`fehlerkatalog.md`.

Seither aus `pg_attribute`, mit ausgeschriebener Relationsart:

```sql
WHERE n.nspname = 'mart'
  AND c.relkind IN ('r','v','m','p','f')   -- Tabelle, Sicht, materialisiert, Partition, fremd
  AND a.attnum > 0 AND NOT a.attisdropped
```

**Die Liste ist bewusst ausgeschrieben und nicht weggelassen.** Ein `relkind`-Filter, den
es nicht gibt, nimmt alles mit, auch Indizes und Sequenzen; einer, der nur `'v'` nennt,
wiederholt genau den Fehler. Ausgeschrieben fällt der nächste Relationstyp beim Lesen auf.

**Regel für alles, was den Schemakatalog abfragt:** `information_schema` beantwortet Fragen
nach Objekten, die es nicht kennt, mit einer leeren Menge und nicht mit einem Fehler. Wer
über `mart` inventarisiert, nimmt `pg_class`/`pg_attribute`. Die Sichtenliste in `0102`
macht es an einer Stelle schon richtig (`UNION ... pg_matviews`) — nur bei den Spalten
nicht.

## Rechte: Sicht gegen Funktionsrumpf (Migration `0109`, 20.09.2026)

**Die Regel, die `0107` verletzt hat und die für jede künftige Sicht gilt:**

> Eine **Sicht** greift auf ihre Tabellen mit den Rechten ihres **Eigentümers** zu.
> Ein **Funktionsrumpf** greift mit den Rechten des **Aufrufers** zu — auch dann, wenn die
> Funktion aus einer Sicht heraus gerufen wird.

Darauf beruht die ganze Sichtbarkeitsordnung dieses Schemas: `mcp_leser` darf `core`,
`raw`, `part` und `sync` nicht sehen (`0105`), liest aber `mart.konzept_zuordnung`, weil
die Sicht den Zugriff für ihn übernimmt. Wer denselben Zugriff in eine Funktion verlegt,
hebt diesen Schutz auf — und merkt es nicht, weil der Entwickler als Eigentümer testet.

`ampel.konzept_je_betrieb` löst die Marke deshalb seit `0109` selbst auf, und
`ampel.hauptkonzept()` ist nur noch eine Hülle um die Sicht. Dasselbe für
`ampel.bewerte()`: es liest `core.schwellenwert_betrieb` über `ampel.schwelle_je_betrieb`
statt direkt. Das war noch nicht zugeschnappt — die Stufe greift nur im Regelwerk
`lina_betrieb` —, wäre aber beim nächsten Schwellenwechsel derselbe Fehler gewesen.

Wo der erste Weg nicht geht, weil die Abfrage dynamisch entsteht, bleibt **`SECURITY
DEFINER` mit festem `search_path`** — so bei `mart.quelle_messen()`, deren zweiter Zweig
Schema, Tabelle und Zeitspalte aus `sync.quelle` zusammensetzt. Vertretbar dort, weil die
Funktion nichts entgegennimmt, nur liest und drei Zeitstempel zurückgibt; die Bezeichner
stammen aus einer Tabelle, in die nur der Importer schreibt, und gehen durch `format('%I')`.

Gefunden wird der nächste Fall von `mart.leserolle_pruefung`.

## `0110` — die Regel greift auch für Funktionen **in** den gesperrten Schemata (21.09.2026)

Der Abschnitt darüber hat die Regel formuliert und eine Wache dafür gebaut,
`mart.leserolle_pruefung`. Beide waren zu eng gefasst, und das hat elf Sichten gekostet.

Die Wache aus `0109` sucht nur unter den Funktionen **in** `ampel` und `mart`. Der nächste
Fall stand woanders: `mart.wetter_tag` ruft `core.geschaeftstag()`, und deren Rumpf nennt
`core.geschaefts_zeitzone()`. Schon dieser **Name** braucht `USAGE` auf `core`, das
`mcp_leser` nicht hat — also war die Sicht unlesbar, und mit ihr alles, was auf ihr aufbaut:
`mart.betrieb_wetter_tag`, `mart.vergleichstag`, die drei Wettereffektsichten,
`mart.pruefung_kalender` und `mart.pruefung_uebersicht`. Dazu `mart.import_gesamt` über
`sync.sperre_aktiv()`. Die vollständige Liste und die Messung stehen in
`docs/fehlerkatalog.md`.

**Die Regel gilt also in beide Richtungen und ist damit vollständig:**

> Ein Funktionsrumpf erbt die Rechte des Aufrufers — **gleich in welchem Schema die Funktion
> selbst steht.** Eine Funktion aus `core` in einer `mart`-Sicht ist derselbe Fall wie eine
> Funktion aus `mart`, die auf `core` greift.

`core.geschaeftstag()` ist seit `0110` **`SECURITY DEFINER`** mit festem `search_path`. Der
erste Weg — die Auflösung in die Sicht ziehen — hätte hier bedeutet, `'Europe/Berlin'` an
eine vierte Stelle zu schreiben; `core.geschaefts_zeitzone()` gibt es genau dagegen. Was es
kostet, ist nachgemessen und steht im Funktionskommentar: **nichts Messbares** an der
Abfrage, die es gebraucht hat (180–199 ms statt 170–203 ms über 657.334 Stundenwerte). Die
Funktion wird dafür nicht mehr in die Abfrage eingesetzt — wer eine Bedingung der Form
`core.geschaeftstag(spalte) = …` auf eine große Tabelle setzt, sieht besser vorher in den
Plan. Ausdrucksindizes darauf gibt es keine (in `pg_index` nachgesehen).

`mart.import_gesamt` geht den anderen Weg und liest die Zugangssperre selbst.
`sync.sperre_aktiv()` gibt die **ganze** Zeile aus `sync.zugangssperre` zurück — Endpunkt,
HTTP-Status, `lauf_id` —, und die Sicht braucht drei Spalten davon. Eine
SECURITY-DEFINER-Hülle hätte der Leserolle den Rest mitgereicht. **Die Wahl zwischen den
zwei Rezepten hängt also daran, wie viel die Funktion zurückgibt**, nicht nur daran, ob sie
sich auflösen lässt.

### Zwei Dinge, die eine Migration ab jetzt tun muss

**1. `mcp.rechte_auffrischen()` am Ende, wenn sie eine Sicht in `mart`/`manual`/`ampel`
angelegt hat.** `0105` setzt die Standardrechte mit `ALTER DEFAULT PRIVILEGES FOR ROLE
<current_user>` — sie tragen nicht, wenn eine Migration mit einem anderen Zugang eingespielt
wird. Genau so waren `ampel.schwelle_je_betrieb` (aus `0105`) und `mart.leserolle_pruefung`
(aus `0109`) für die Leserolle unsichtbar, während Metabase sie zeigte. Die Gegenprobe ist
`mart.sicht_ohne_leserecht`, Erwartung leer.

**2. Ihre Wirkung nachweisen, und zwar als `mcp_leser`.** `0110` setzt dafür am Ende
`SET LOCAL ROLE mcp_leser` und liest jede der dreizehn betroffenen Sichten mit
`SELECT * … LIMIT 1` — nicht mit `count(*)`, das die Spaltenausdrücke gar nicht auswertet
(die Falle aus `0107`). Liegt eine, bricht die Migration ab. Fehlt dem einspielenden Zugang
die Mitgliedschaft in `mcp_leser`, gibt es eine Warnung statt eines Abbruchs: ein
Deploy-Blocker aus dem falschen Grund wäre schlimmer, und der Gesundheitslauf des
MCP-Servers holt die Probe dann nach.

### Neu in `mcp`: `mcp.sicht_gesundheit`

Eine Momentaufnahme, keine Sicht: was sich beim letzten Gesundheitslauf wirklich lesen ließ,
eine Zeile je Relation in `mart`/`manual`/`ampel`. Geschrieben wird sie nur über
`mcp.gesundheit_melden(jsonb)` — `SECURITY DEFINER`, damit die Leserolle in `mcp` weiter
allein `mcp.zugriff` beschreiben darf (`0105`). **Die Transaktion des Aufrufers muss
trotzdem `READ WRITE` sein:** `default_transaction_read_only` ist eine Eigenschaft der
Transaktion und kein Recht, `SECURITY DEFINER` hilft dagegen nicht. Dieselbe Stelle, an der
das Protokoll in `mcp.zugriff` schon `SET TRANSACTION READ WRITE` braucht.

Warum die Probe nicht in der Datenbank stehen kann: eine Sicht kann sich nicht selbst
ausprobieren, und wer es als Eigentümer tut, beweist nichts. Die Rolle `mcp_leser` trägt
genau ein Prozess — der MCP-Server —, also probiert er.

## `0111` — das Wetter wird über Nacht materialisiert, nicht mehr live gelesen (21.09.2026)

Der Sockel unter jeder Wetterabfrage war `mart.wetter_tag`: eine gewöhnliche Sicht, die bei
jedem Aufruf alle 3,42 Mio. Zeilen aus `manual.wetter_stunde` (48 Gitterpunkte, 2018 bis
heute) nach `core.geschaeftstag(zeitpunkt)` gruppiert — einem Funktionswert, also ohne Index
und ohne Datumsfilter vor der Aggregation. Gemessen in Produktion am 21.09.2026:
`mart.vergleichstag_basis` (materialisiert seit `0084`) ein Jahr **0,08 s**;
`mart.wetter_tag` ein einzelner Tag **4,5 s**; `mart.betrieb_wetter_tag` ein Tag **7,4 s**,
ein Jahr **ebenfalls 7,4 s** — die Kosten liegen vollständig im Gruppieren, nicht im
angefragten Zeitraum. Eine Jahresauswertung über `mart.vergleichstag` mit sechs Faktoren lief
deshalb in die 20-Sekunden-Grenze der Leserolle `mcp_leser` (`57014`); Hergang und Messreihe
in `docs/fehlerkatalog.md`, die Abwägung der Alternativen in `docs/entscheidungen.md`.

**Der Umbau, nach dem Vorbild von `0084`.** `mart.wetter_tag_basis` ist jetzt eine
`MATERIALIZED VIEW` mit genau der bisherigen Abfrage, einem eindeutigen Index auf
`(breite, laenge, geschaeftstag)` und einem zweiten auf `geschaeftstag`. `mart.wetter_tag`
wird eine dünne Hülle darüber — Name und Spalten bleiben, wie bei `mart.vergleichstag` seit
`0084`. `mart.betrieb_wetter_tag`, `mart.vergleichstag`, `mart.wetter_effekt_gruppe` und
`mart.wettertag_lage` erben die Materialisierung unverändert, ohne selbst angefasst zu
werden.

**Aufgefrischt wird am Ende von `wetterNachlauf()`** (`src/wetter/nachlauf.ts`), über
`sichtAuffrischen()` (`src/sync/auffrischen.ts`), mit `REFRESH MATERIALIZED VIEW
CONCURRENTLY`. Nur der Wetter-Nachlauf schreibt `manual.wetter_stunde`, und der läuft einmal
pro Nacht — ein zweiter Auslöser wäre ein Refresh ohne neue Zeilen darunter.

**Das Wetter in `mart.vergleichstag` ist damit Stand des letzten Nachtlaufs, nicht mehr
live.** Der Kommentar in `src/wetter/nachlauf.ts` (20.08.2026) nannte es bewusst live und
hatte damals recht — nur wächst die Tabelle
mit jedem Backfill-Jahr, und der Sockel wächst mit ihr.

**Nachgemessen** auf einem Klon mit einem Fünftel des Bestands (Messreihe in
`fehlerkatalog.md`): `mart.betrieb_wetter_tag` ein Tag von 190 ms auf unter 1 ms,
`mart.wettertag_lage` ein Jahr von 2,9 s auf 93 ms, Refresh 2,1–2,7 s nebenläufig.
`mart.vergleichstag` fällt nur von 310 auf 210 ms: der Rest ist der LEFT JOIN auf
`mart.betrieb_wetter_tag` über die gerundeten Koordinaten, nicht die Aggregation. Die
Produktionswerte nach dem Deploy stehen in `offene-punkte.md` aus. Ob der Refresh
gelaufen ist, zeigt `mart.materialisierung_stand` unter dem Merker `wetter_tag_refresh`.

## Betriebsberichte (Migrationen `0113`–`0115`, 22.09.2026)

Plan: `plan-lina-vollabzug.md`, Abschnitt 4. Was davon so gebaut ist und wo es abweicht:

### Vier Regeln für alle Betriebsbericht-Tabellen

1. **Ersetzen statt upserten.** Die Zeilen haben keine stabile Kennung (Rechnungsnummer 0
   neunmal an einem Tag; derselbe Artikel zweimal im Rabattbericht, +3,50 und −3,50). Der
   Schlüssel ist deshalb die laufende Zeile (`zeile`, bei Bons `laufnummer` je Tag), und jeder
   Abruf ersetzt den Zeitraum des Betriebs. `raw.api_antwort` bleibt append-only; `core` ist
   daraus neu aufbaubar.
2. **Der Tag kommt aus dem Posten oder aus einer Datumsspalte, nie aus `businessDate`** — außer
   bei 97 (je Tag ein Block). 88 meldet für einen Monat nur den Ersten.
3. **Berichte der Klasse T tragen den Abrufzeitraum:** `geschaeftstag = zeitraum_von`, dazu
   `zeitraum_bis`. Im Betrieb ist beides gleich; ein Mehrtagesabruf (Abnahme M1, Handabruf)
   steht mit `zeitraum_bis > geschaeftstag` daneben — wer Tage summiert, filtert
   `zeitraum_bis = geschaeftstag`.
4. **Geldbeträge `numeric(16,4)`** in den neuen Tabellen: LINA liefert Netto mit vielen Stellen.

### Stufe A (`0114`)

| Tabelle | Körnung | Quelle | Anmerkung |
|---|---|---|---|
| `core.betriebsbericht_abruf` | Bericht × Betrieb × Abrufzeitraum | alle | LINAs `nBillsGesamt`/`balanceSumBrutto` je Abruf — die Gegenprobe. `abrufe`, `nachgeholt` |
| `core.bericht_hinweis` | Bericht × Betrieb × Zeitraum × Text | alle | LINAs `errors` |
| `core.finanzweg` | Nummer | 88, 97 | Stamm aus den Berichten; `art`/`prozentsatz` abgeleitet |
| `core.finanzweg_stand` | Nummer × Monat × Name × Gruppe | 88, 97 | Namenshistorie, append-only |
| `core.finanzweg_tag` | Betrieb × Tag × **Quellbericht** × Finanzweg | 88, 97 | partitioniert; **zwei Quellen für dieselbe Zahl** — `bericht` wählen |
| `core.rabatt_artikel_tag` | Betrieb × Tag × Zeile | 92 | partitioniert; `finanzweg_nummer`, `artikel_key` abgeleitet |
| `core.bon` | ein Bon | 96 | partitioniert, GIN auf `finanzwege text[]` |
| `core.tagesabschluss_tag` | Betrieb × Tag × Hauptsparte × Steuersatz | 97 | brutto |

**`core.finanzweg_tag` statt einer Tabelle je Bericht.** 97 liefert je Tag dieselbe
Finanzwegtabelle wie 88 (gemessen: alle 34 Finanzwege über August auf den Cent gleich). Beide
Quellen stehen in einer Tabelle mit `bericht` im Schlüssel — damit der Abgleich
(`mart.finanzweg_88_97_abgleich`) eine Abfrage ist und ein späterer Verzicht auf den Tagesabruf
von 88 keine Umbauten braucht. Der Preis: `sum()` über beide `bericht`-Werte zählt doppelt. Das
steht im Tabellenkommentar. **Der Verzicht kam am 23.09.2026** (`0119`): 88 wird nicht mehr geholt,
und tatsächlich brauchte es keinen Umbau der Tabelle — `bericht = 88` bleibt für die bis dahin
geladenen Tage stehen, neue Zeilen kommen nur noch mit `bericht = 97`.

**`core.rabatt_artikel_tag` Zeile für Zeile, nicht verdichtet.** Gewährt und zurückgenommen
stehen als zwei Zeilen (−3,50 mit Anzahl 1, +3,50 mit Anzahl 1). Die Auswertung vom 22.09.2026
summiert `anzahl` über beide — verdichten hieße, eine Lesart festzulegen, die niemand bestellt
hat. Zeilen **ohne** Artikelnamen sind echt (28 von 8.505 im August) und bleiben; die
Gruppenköpfe sind nicht geladen (sie sind die Summe darunter).

**`finanzweg_nummer` und `artikel_key` sind abgeleitet und dürfen NULL sein.** Die Nummer kommt
aus 88/97 desselben Betriebs und Zeitraums über den Namen (nur bei genau einer Nummer je Name);
beide Seiten tragen nach, wer zuletzt kommt. Der Artikel über `core.artikel_name_norm()` gegen
die Artikel, die der Betrieb im selben Zeitraum verkauft hat, nur bei genau einem Treffer.
`mart.rabatt_artikel_unaufgeloest` zeigt, was offen blieb.

### Stufe B (`0115`)

Je Bericht eine Tabelle mit `betrieb_key`, `monat` bzw. `geschaeftstag`, `zeile`, den
Spalten aus dem Spaltenplan und `raw_id`:

| Tabelle | Bericht | Körnung |
|---|---|---|
| `core.storno_artikel_monat` | 39 | Artikel × Stornotyp × Stornogrund je Monat |
| `core.monatsaufstellung_tag` | 90 | Tag (Steuersätze als `jsonb`) |
| `core.verkaufszahlen_tag` | 108 | Tag, mit `anzahl_zahlungen` und LINAs Betriebsnamen |
| `core.unbar_zahlung_monat` | 99 | Betriebsstelle × Finanzweg je Monat — **verdichtet**, Einzelzahlungen nur in raw |
| `core.kellner_umsatz_monat` | 60 | Kellnernummer je Monat (`kellner_name` von LINA null) |
| `core.kellner_umsatz_tag` | 61 | Kellnerblock × Tag — **ohne** Kellnernummer |
| `core.kellner_artikel_monat` | 53 | Kellnerblock × Artikel je Monat — **ohne** Kellnernummer, nach `monat` partitioniert |
| `core.gutschrift_kellner` | 57 | eine Gutschrift |
| `core.betriebsstelle_umsatz_monat` | 68 | Betriebsstelle je Monat |
| `core.betriebsstelle_hauptsparte_monat` | 69 | Betriebsstelle × Hauptsparte je Monat |
| `core.verkaufsstelle_umsatz_monat` | 112 | Verkaufsstelle je Monat |
| `core.verkaufsstelle_hauptsparte_monat` | 71 | Verkaufsstelle × Hauptsparte je Monat |
| `core.zeitzone_feinsparte_monat` | 75 | Feinsparte × Zeitfenster je Monat (Köpfe `ist_kopf`) |
| `core.zeitzone_hauptsparte_monat` | 76 | Hauptsparte × Zeitfenster je Monat (Köpfe `ist_kopf`) |
| `core.debitor_bon` | 86 | ein Bon (möglicherweise Duplikat von `core.bon`) |
| `core.tischtransfer_bon` | 113 | ein Bon mit `tisch_id` |

Die Felder stammen aus je **zwei Beispielzeilen** der Vermessung an einem Betrieb. Die Struktur
ist an einem zweiten Betrieb zu bestätigen (`offene-punkte.md`); eine umbenannte Spalte fängt
das Schema je Bericht ab.

**Personenbezug (E5).** Die Kellnertabellen tragen eine Namensspalte, LINA füllt sie nicht. Sie
liegen in `core` — für Metabase versteckt (`metabase-sichtbarkeit.md`, ganzes Schema) und für
`mcp_leser` unsichtbar (liest nur `mart`/`manual`/`ampel`). Eine `mart`-Sicht darauf ist eine
eigene Entscheidung.

### Schema der Warteschlange (`0113`)

* `sync.warteschlange.ergebnis` kennt `fenster_zu_gross` (geteilter Posten; wird nicht
  wiederbelebt).
* Seit `0119` (23.09.2026) auch `abgeschaltet`: der Posten wurde **nicht** geholt, weil sein
  Betriebsbericht abgeschaltet ist (`aktiv: false`, erstmals 88). Wird nicht wiederbelebt, zählt
  im Ladestand nicht als geladen (anders als `keine_daten`), steht nicht in
  `mart.posten_aufgegeben`.
* Seit `0120`: `core.betriebsbericht_abruf.vorlaeufig` — der Abruf lag vor der Reife seines
  Zeitraums (Ende weniger als `BETRIEBSBERICHT_REIFE_TAGE` vor dem Abruf), gesetzt vom Lader bei
  jedem Abruf. Teilindex `WHERE vorlaeufig` (höchstens zwei Zeilen je Betrieb). Und: ein Abruf
  **löscht jede Abrufzeile, deren Zeitraum er ganz enthält** — die Tabelle führt je Betrieb nur
  noch die jüngste Teilmonatszeile, bis der Vollmonat sie ersetzt.
* Seit `0121`: `mart.betriebsbericht_ladestand_basis` neu angelegt (DROP/CREATE samt
  `…_monat` und `mart.betriebsbericht_ladestand`), weil eine Materialisierung keine Spalte
  anhängen kann. Neu am Ende: `vollstaendig_ab_tag`, `vollstaendig_bis_tag` (je Bericht, in jeder
  Monatszeile gleich — die jüngste lückenlose Tagesstrecke der T/W-Berichte) und `stand`
  (`now()` beim Refresh). `betrieb_tage_abgedeckt` zählt für T/W nur noch Betrieb-Tage **mit**
  Umsatz. Die Denormalisierung ist Absicht: eine zweite Materialisierung mit Körnung „Bericht"
  bräuchte einen eigenen Eintrag in `mart.materialisierung_stand` und könnte getrennt veralten.
* `sync.posten_holen(lauf, anbieter)` kennt `lina_br` und `lina_sonst` — die beiden Hälften der
  LINA-Spur, mit je einem Teilindex.
* `warteschlange_betrieb_einheit`: `(endpunkt, betrieb_enc_id, zeitraum_von, zeitraum_bis)` für
  den Producer.
* `core.partition_anlegen()` liest die Partitionsspalte aus dem Katalog (bisher fest
  `geschaeftstag`).
* `sync.quelle.fensterklasse` für `mart.betriebsbericht_luecke`.

### Tagesgeschäft und Nachladen (`0116`, 23.09.2026)

* `sync.warteschlange.nachladen boolean NOT NULL DEFAULT false` — true heißt: läuft in Phase C,
  nach den Ableitungen. Gesetzt vom Einreihweg (`importer.md`, „Drei Phasen"); die Vorgabe false
  ist die harmlose Richtung — ein vergessener Einreihweg macht Phase A länger, verliert aber
  nichts. Die Migration hat die offenen Posten eingeordnet (Priorität 90 ohne `la:*`, und
  Betriebsberichte außer laufenden T/W).
* `sync.posten_holen(lauf, anbieter)` kennt zusätzlich `lina_br_laufend` und
  `lina_sonst_laufend` (dieselben Hälften mit `NOT nachladen`), je mit Teilindex.
* `sync.historie_einreihen()` setzt `nachladen = true`.
* `sync.lauf`: `tagesgeschaeft_bis` (Ende Phase A), `ableitungen_bis` (Ende Phase B — die Frische
  der Dashboards), `nachladen_posten`, `nachladen_offen`. `mart.sync_status` hängt alle vier an.
* `mart.materialisierung_stand` und `mart.vergleichstag_stand` messen gegen
  `coalesce(tagesgeschaeft_bis, beendet_am)`, den Wetter-Merker gegen `gestartet_am`.

## Auswertungsschicht der Betriebsberichte (`0117`, `0118`, 23.09.2026)

Die Sichten selbst und ihre Fallen stehen in `metabase.md` („Kassensichten aus den
Betriebsberichten"), die Zuordnung Tabelle → Sicht → Bericht in `datenherkunft.md`. Hier nur, was
das Schema darüber hinaus trägt:

* **Zwei reine Funktionen in `mart`:** `mart.finanzweg_aktion(text)` (Name ohne Prozentzahl und
  Apostroph) und `mart.finanzweg_prozentsatz(text)` (dieselbe Regel wie `prozentAusName()` im
  Lader). `IMMUTABLE`, **ohne Tabellenzugriff** — ein Funktionsrumpf läuft mit den Rechten des
  Aufrufers (0109/0110), und diese beiden brauchen keine.
* **Drei Indizes auf `core`:** `rabatt_artikel_tag_monat_idx` und `finanzweg_tag_monat_idx` auf
  `(date_trunc('month', geschaeftstag::timestamp)::date, betrieb_key)` — der Monatsfilter einer
  Sicht liegt auf einem Ausdruck und schneidet keine Partition weg; die Sichten bilden den Monat
  mit genau diesem Ausdruck. `bon_debitor_idx` auf `core.bon (betrieb_key, geschaeftstag) WHERE
  debitor IS NOT NULL`. Alle drei auf partitionierten Tabellen, also je Partition, auch für
  künftige.
* **Zwei materialisierte Sichten:** `mart.finanzweg_monat_basis` (eindeutiger Index über
  Betrieb, Monat, Nummer, Name, Gruppe, Abschnitt mit `NULLS NOT DISTINCT`) und
  `mart.betriebsbericht_ladestand_basis` (eindeutig über Endpunkt und Monat). Beide ohne Namen
  bzw. mit dem Stand zum Refresh; gelesen werden die dünnen Sichten darüber
  (`mart.finanzweg_monat`, `mart.betriebsbericht_ladestand_monat`). Eingetragen in
  `mart.materialisierung_stand` unter `betriebsbericht_sichten_refresh`, per Anhängen an die
  Sichtdefinition aus `0116` — findet `0117` die Verankerung nicht, bricht die Migration ab.
* **Katalog:** Körnung, Thema (`kasse`, `aktion`, `import`) und Summierbarkeit für alle neuen
  Sichten in `mcp.sicht`; Aggregationsregeln in `mcp.kennzahl` — die Quotienten tragen eigene Namen
  (`bon_durchschnitt`, `stornoquote_pct`, `nachlass_anteil_pct` …), weil der Prüfer die Regel je
  **Spaltenname** über alle Sichten anwendet. Die Prüfsicht `mart.finanzweg_88_97_abgleich` ist über
  `mcp.kennzahl` gegen `sum()`/`avg()` gesperrt. `0118` trägt 14 Fallstricke ein, drei davon mit
  neuen Regelarten (`filter_ueber_spalte`, `wert_muster`, `sichten_mischen`, umgesetzt in
  `mcp/src/pruefen.ts`).


## Teilindizes auf `raw.api_antwort` für die FoodNotify-Seitenstände (`0123`, 28.09.2026)

`raw.api_antwort` hat drei allgemeine Indizes (Endpunkt/Zeitraum, Betrieb/Endpunkt, Primärschlüssel).
Wer nach einem Wert **im** `parameter`-JSON sucht, trifft keinen davon und liest alle Partitionen.
Seit `0123` gibt es deshalb zwei **Teilindizes** genau für die beiden Suchen, die jeder Lauf macht:

| Index | Prädikat | Schlüssel | Leser |
|---|---|---|---|
| `api_antwort_fn_bestellseite_idx` | `endpunkt = 'fn:bestellungen'` und `page_count` vorhanden | `parameter->>'erpId'`, `abgerufen_am DESC` | `bestellungenNachfuellen()` |
| `api_antwort_fn_inventurseite_idx` | `endpunkt = 'fn:inventuren'` und `totalPages` vorhanden | `(parameter->>'markeKey')::int`, `abgerufen_am DESC` | `inventurenNachfuellen()` |

Die Prädikate sind Wort für Wort die Bedingungen der Abfragen — ändert sich eine Abfrage, greift
der Index still nicht mehr. Wer dort etwas umbaut, prüft den Plan (`EXPLAIN`), nicht nur das Ergebnis.

## Stände per `LATERAL`, BWA-Monat per Teilindex (`0124`, 28.09.2026)

**`mart.artikelverkauf`** holt Artikelstand und Warengruppe nicht mehr über die Zeitraum-Sichten
(`core.artikel_stand_zeitraum`, `core.artikel_warengruppe_zeitraum`), sondern je Zeile per
`LATERAL … ORDER BY monat DESC LIMIT 1` über den Primärschlüssel `(artikel_key, monat)`. Die
Zeitraum-Sichten bleiben — für Handabfragen und kleine Joins sind sie richtig; unter einer Sicht
mit Millionen Zeilen rechnet ihr `lead()` im falschen Plan je äußere Zeile neu
(`docs/fehlerkatalog.md`, 28.09.2026). Die Warengruppe folgt der Regel aus `0002`: vor dem
ältesten Stand gilt der älteste, `erfasst_ab` ist dessen Monat.

**`mart.datenstand`** sucht den letzten gebuchten BWA-Monat rückwärts über den Teilindex

```sql
CREATE INDEX kennzahlen_monat_gebucht_idx ON core.kennzahlen_monat (betrieb_key, monat)
 WHERE wert_absolut::numeric(14,2) <> 0;
```

(444.154 von 2,4 Mio. Zeilen). Die Bedingung muss wörtlich der in der Sicht entsprechen, sonst
nimmt der Planer den Index nicht. Die Regel ist die von `mart.kennzahlen_aktuell` — jüngster
Nicht-NULL-Abruf je Kennzahl, auf zwei Stellen gerundet, ungleich 0 —, nur ohne jeden Monat
jedes Betriebs zu gruppieren.

**`pg_stat_statements`** legt `0124` als Erweiterung an, wo das Paket vorhanden ist. Lesbar ist
sie erst, wenn `shared_preload_libraries` sie lädt (`docs/entscheidungen.md`, 28.09.2026).

## Stand je Artikel und Monat materialisiert (`0142`, 29.10.2026)

**`mart.artikel_stand_monat_basis`** führt je `(artikel_key, monat)` den Artikelstand (`name`,
`fixer_we`) und den Warengruppenstand (`warengruppe_vorhanden`, `erfasst_ab`, `gross_key`,
`mec_key`, `detail_key`). Er wird mit genau den LATERALs aus `0124` berechnet, nur mit dem
Monatsanfang statt des Tages. Das ist gleichwertig, weil `core.artikel_stand` und
`core.artikel_warengruppe_stand` nur Monatsanfänge führen (nachgezählt 29.10.2026: keine
Ausnahme). Enthalten sind nur Paare mit Verkäufen und **nur Monate vor dem laufenden**. Der
eindeutige Index `(artikel_key, monat)` trägt den Join und `REFRESH … CONCURRENTLY`.

**`mart.artikelverkauf`** joint darauf über `date_trunc('month', geschaeftstag)`. Die alten LATERALs
stehen weiter in der Sicht, gesperrt mit `WHERE sm.artikel_key IS NULL`. Postgres prüft das als
One-Time Filter vor der Indexsuche: Bei einem Treffer wird der Zweig nie ausgeführt, ohne Treffer
(laufender Monat, neuer Artikel vor dem Refresh) rechnet er wie bisher. Die Zahlen hängen damit nie
am Refresh. Veralten kann nur ein Stand für einen vergangenen Monat, den Phase C nach dem Refresh
einfügt (`src/sync/laden.ts` schreibt den Stand in den Monat des geladenen Tages). Das gilt bis zum
nächsten Refresh, der nach Phase B und nach Phase C läuft (`src/sync/round_table.ts`, vor
`artikel_monat_basis` und `artikeltage_basis`).

**Seit `0143`** stehen statt der drei Warengruppenschlüssel ihre **Namen** in der
Materialisierung (`grosskategorie`, `warengruppe`, `detailkategorie`). Den Rückfall bedienen
skalare Unterabfragen in einem `CASE`, die nur ohne Treffer laufen. Gebaut wurde unter einem
Hilfsnamen, dann wurde die Sicht umgehängt, die alte Materialisierung gelöscht und die neue
umbenannt. Ein `DROP … CASCADE` hätte `mart.artikelverkauf` samt allem darüber mitgenommen.

## Betrieb → Marke materialisiert (`0144`, 29.10.2026)

**`mart.konzept_zuordnung_basis`** ist die Rechnung aus `mart.konzept_zuordnung` (`0002`/`0049`)
als Tabelle, 141 Zeilen, eindeutig auf `betrieb_key`, Index auf `hauptkonzept`. Die Sicht
`mart.konzept_zuordnung` liest nur noch daraus. Der Grund ist allein die Planerstatistik: Der
Join auf `COALESCE(m.konzept_key, CASE …)` hatte keine, jeder Markenfilter wurde auf einen
Betrieb geschätzt. Gemessen auf dem Klon für Enchilada, 13 Monate `mart.artikelverkauf`:
Schätzung 19.539 → 458.296 Zeilen (tatsächlich 1.160.959), Plan von Schleifen auf Hash-Joins,
2,27 → 1,62 s. `REFRESH` schreibt keine Statistik, deshalb `ANALYZE` im Nachlauf. Wer in Postico
`manual.betrieb_hauptkonzept` ändert, ~~muss von Hand auffrischen~~ — seit **`0145`** (selber Tag)
erledigt das ein Statement-Trigger auf der Tabelle: `REFRESH … CONCURRENTLY`, `ANALYZE` und der
Merker `konzept_zuordnung_refresh`, in derselben Transaktion. Scheitert der Refresh, scheitert die
Pflege sichtbar. Nur diese Tabelle hat den Trigger: `core.betrieb`/`core.betrieb_konzept` schreibt
Phase A, und Phase B frischt als Erstes auf — Phase A liest die Sicht nicht.

## Lücken sichtbar machen (`0125`–`0127`, 29.09.2026)

**`core.betrieb_adresse`** — eine Zeile je Betrieb, die Anschrift aus dem jüngsten
Stammdatenblatt (`la:stammdaten`) in `raw`: `name_zeile`, `strasse`, `plz`, `ort`, `roh` (alle
Zeilen), `abgerufen_am`, `raw_id`. Aus `raw` aufbaubar; geschrieben von
`src/standort/adresse.ts` im Nachtlauf, nur wenn der Rohabruf jünger ist als die Zeile. Keine
Koordinate.

**`manual.betrieb_standort`** bekommt Zeilen mit `herkunft = 'geocoding'` (Koordinate aus
Nominatim) und `'lina'` (ohne Koordinate, `genauigkeit = 'unbekannt'`). Beide darf nur
`src/standort/ergaenzen.ts` überschreiben — und Yext (`zuordnen.ts`, seit 0125 `WHERE herkunft IN
('concept_family','lina','geocoding')`). Handgepflegte Zeilen bleiben unberührt.

**`mart.betrieb_status`** kennt `fremdkasse` (nie LINA-Umsatz, aber FoodNotify-Bestellung in 60
Tagen oder gebuchte BWA in vier Monaten), vor `ohne_geschaeft` geprüft. Zehn Bewertungs- und
BWA-Sichten zählen `fremdkasse` als operativ mit; umgeschrieben wurde die gespeicherte
Definition (`replace` auf `status = 'operativ'::text`, mit Probe „genau eine Fundstelle").

**`mart.datenstand`**: `letzter_tag`/`erster_tag`/`umsatztage` nur aus Tagen mit Umsatz > 0;
angehängt `letzter_geladener_tag` und `status`. Befund zusätzlich `kein laufender Betrieb` und
`fremde Kasse`.

**`mart.wetter_rueckstand`**: angehängt `fehlende_tage` (Tage ohne eine einzige Stunde, 24 Monate
bis vorgestern); ein Ortsjahr mit fehlenden Tagen ist `unvollstaendig`, auch das laufende.

**`mart.betriebsbericht_historie_ab()`** — der erste Monat, bis zu dem Betriebsberichte
zurückgeladen werden (24 Monate). In `mart`, nicht in `sync`: `mart.betriebsbericht_ladestand`
ruft sie, und die liest `mcp_leser` — ein Funktionsrumpf läuft mit den Rechten des Aufrufers.

**`mart.luecke_monat`** — eine Zeile je Lücke: `quelle` (Umsatz, Wetter, Kalender, BWA,
Betriebsberichte), `pruefung`, `betrieb_key`/`betrieb` (bei Betriebsberichten der Bericht),
`status`, `monat`, `fehlend` + `einheit`, `hinweis`. 24 Monate, nur Betriebe im Geschäft.
Zusammengefasst als sieben Zeilen „Luecke: …" in `mart.pruefung_uebersicht` (auch bei null) und
als Prüfung `luecken` in `/status`. Auf dem Klon 127 ms.

## Das Regelwerk misst Abweichungen (`0129`, 29.09.2026)

Begründung in `entscheidungen.md`, Sichten in `metabase.md`.

**`ampel.regel`** bekommt drei Spalten:

* `bezug` — `wert` (die Regel bewertet die Kennzahl) oder `abweichung` (sie bewertet den
  Abstand zum Bezug: Budget, Soll, Vorjahr). Welches von beiden an `ampel.bewerte()` geht,
  entscheidet **`ampel.urteil(bereich, wert, abweichung, …)`** — der Einstieg für jede Sicht,
  die mehr als ein Regelwerk kennt. Wer `ampel.bewerte()` direkt ruft, muss es selbst wissen.
* `gruen_ausschliesslich` — grün erst über der Schwelle („> +2 %"), nicht auf ihr.
* `im_gesamturteil` — zählt diese Ampel in `gesamt` und `intensitaet`?
  **`ampel.signale(regelwerk, bereiche[], ampeln[])`** filtert danach; ein Bereich, den das
  Regelwerk gar nicht kennt, fällt heraus (so verlässt OM das Urteil).

**`ampel.soll`** — das Soll je Bereich und Marke (`konzept_key` NULL = Rückfall), mit
`UNIQUE NULLS NOT DISTINCT`. `soll IS NULL` heißt „bewusst kein Soll" und braucht einen
`hinweis`. Aufgelöst je Betrieb in der Sicht **`ampel.soll_je_betrieb`** — eine Sicht und keine
Funktion, weil ein Funktionsrumpf die Rechte des Aufrufers erbt (`0109`). Beim Personal ist
das Soll das Budget, bis eine Plan-BWA gepflegt ist; die Planquote rechnet
`mart.round_table_basis` aus `core.bwa_plan` mit demselben Nenner wie LINAs Ist-Quote.

**`core.personalkosten_monat`** — `getPersonalkosten` über einen Kalendermonat, Schlüssel
(`betrieb_key`, `monat`), `monat` auf den Monatsersten geprüft. Getrennt von
`core.personalkosten`, weil dort Tageszeilen stehen und die Quoten nur hier Quoten sind.

**`mart.round_table_monat` neu angelegt**, weil eine materialisierte Sicht keine Spalten
anhängen kann. Die abhängigen Sichten werden aus ihrer Definition **in der Zieldatenbank**
neu erzeugt (Kommentare, Spaltenkommentare, Rechte, Indizes eingeschlossen), nicht aus einer
Abschrift in der Migration: die Dateien geben den Stand einer Bank nicht zuverlässig wieder.
Eine unbekannte Abhängigkeit lässt die Migration scheitern.


## Gefragt ist nicht geliefert — auch an der Tabelle (`0130`, 05.10.2026)

`sync.quelle.merker` nennt für Quellen, die an ihrer Tabelle gemessen werden, einen Schlüssel in
`sync.merker`, der den letzten **Versuch** stempelt (`wert->>'beendet_am'`) und seinen Ausgang
(`ok`, `fehler`). `mart.quelle_zulauf` nimmt dann den jüngeren von Tabelle und Merker als
`zuletzt_gefragt` und hängt `letzter_fehler` an. Ohne Merker bleibt es wie in `0076`.
Heute tragen ihn die vier Yext-Analytics-Quellen (`yext_analytics`); `core.bewertung_antwort` und
`core.bewertung_note` sind dafür neu ins Register gekommen. `mart.sync_status` zeigt zusätzlich
`notiz`. Anlass und Hergang: `fehlerkatalog.md`, 05.10.2026.

## Geschlossene Betriebe als Handpflege (`0131`, 11.10.2026)

`manual.betrieb_schliessung (betrieb_key, letzter_offener_tag, notiz, gepflegt_am)`, gepflegt
über `pflege/betrieb_schliessung.csv` (Betrieb als LINA-Nummer `lina_nr`, bis 23.12.2026 als Name; Datum ISO). `mart.betrieb_status` bekommt
den Join und eine dritte Bedingung im Zweig `geschlossen`: Zeile vorhanden **und** kein Umsatz
nach `letzter_offener_tag`. Spalten der Sicht unverändert. `mart.betrieb_schliessung_stand`
(neu) nennt je Zeile `wirkt`, `wirkt, aber … weicht vom letzten Umsatztag ab` (kein Fehler: Ruhetag,
Tag mit 0,00 EUR) oder `wirkt nicht` (Umsatz nach dem Tag — wieder offen?). Entscheidung:
`entscheidungen.md`, 11.10.2026.

## Betriebe ohne Regelbetrieb (`0146`, 04.11.2026)

`manual.betrieb_ohne_regelbetrieb (betrieb_key, notiz, gepflegt_am)`, gepflegt über
`pflege/betrieb_ohne_regelbetrieb.csv`. Für Betriebe, die nur bei Gelegenheit Umsatz machen — erster
Eintrag KUZ Mainz, eine Veranstaltungshalle, in der Wilma Ballplatz catert (Daniel, 04.11.2026).
Wirkt an genau einer Stelle: `mart.luecke_monat` meldet sie nicht als „operativer Betrieb seit mehr
als 8 Tagen ohne Umsatz". `mart.betrieb_status` bleibt unberührt — nach 60 Tagen ohne Umsatz wird
auch ein solcher Betrieb `inaktiv`, mit der nächsten Veranstaltung wieder `operativ`. Eine eigene
Tabelle statt einer Spalte an `betrieb_schliessung`: der Betrieb ist nicht geschlossen.

## Rezepturen: `core.rezept` und `core.zutat` befüllt (`0132`, 15.10.2026)

Beide Tabellen stehen seit `0030` im Schema und waren bis hierher leer. `0132` macht sie
befüllbar (Plan und Entscheidungen A–D: `plan-rezepturen.md`):

* **`core.zutat.art`** lässt `product_group` zu. Der alte CHECK hätte 1.855 der 7.452
  Enchilada-Zeilen abgewiesen. Ein vierter Wert scheitert weiter laut am CHECK.
* **`core.zutat.ware_fn_id` heißt jetzt `artikelnummer`.** Die Spalte hält die
  **Lieferanten-Artikelnummer** (`artikelId`) — dieselbe Nummer wie
  `core.bestellposition.lieferanten_nr` — und **nicht** `core.ware.fn_id` (FoodNotifys interne
  Warennummer, 866 IDs auf 428 Namen; in `0094` trafen darüber 10,1 %). Der alte Name lud genau
  zu diesem Join ein. Die Tabelle war leer, nichts las die Spalte.
* Neu in `core.zutat`: `lieferant_fn_id` (`supplier.id`), `gruppe`, `sub_rezept_fn_id`
  (`subRecipeId`); `menge` ohne feste Nachkommastellen (FoodNotify liefert 4,5 ebenso wie 0,448).
* Neu in `core.rezept`: `gewicht_gesamt`, `gewicht_person`, `portion`, `portion_einheit`,
  `verlust_roh` (`meta.weight.loss` **ungedeutet**), `in_liste` (false = nur über einen Verweis
  gefunden), `zutaten_geholt_am`, `meta_geholt_am`, `fehlt_seit` (FoodNotify antwortet mit
  HTTP 404; ein späterer Erfolg setzt es zurück).
* `sync.warteschlange.ergebnis` kennt `nicht_gefunden`: 404 auf einen Rezeptabruf — nicht
  `aufgegeben`, das würde wiederbelebt und stünde dauerhaft in `mart.posten_aufgegeben`.
* **Unterrezepte werden über `(marke_key, sub_rezept_fn_id)` aufgelöst, nicht über
  `sub_rezept_key`.** Das Unterrezept kann später ankommen als der Verweis (56 Enchilada-Rezepte
  stehen in keiner Listenseite). `sub_rezept_key` wird nachgezogen, sobald es da ist, und dient
  Postico und dem Fremdschlüssel.
* **Schreiben:** Rezept per Upsert auf `(marke_key, fn_id)`; die Zutaten eines Rezepts werden in
  derselben Transaktion wie die Rohantwort ersetzt (`DELETE … WHERE rezept_key` + `INSERT`). Aus
  `raw` jederzeit neu aufbaubar — der Test `src/foodnotify/rezept_db.test.ts` leert `core` und
  baut es aus `raw` wieder auf, mit identischem Inhalt.
* **Gültigkeit gibt es nicht.** FoodNotify führt an Rezepten weder Änderungsdatum noch Status noch
  Fassungen. `erstmals_am`/`zuletzt_am` sind der beobachtete Zeitraum; was im März im Rezept stand,
  ist erst ab dem ersten Abruf beantwortbar.
* Index `bestellposition_lieferanten_nr` (Teilindex, `lieferanten_nr IS NOT NULL`): die Zuordnung
  Zutat → Einkauf fragt je Zutat danach.

`core.pos_artikel` (Kassenzuordnung, Betriebsbezug) ist **nicht** Teil dieses Schritts ~~und bleibt leer~~
(befüllt seit `0155`, siehe unten).

### Nachtrag `0132` nach der Probe vom 15.10.2026

* `core.rezept.archiviert` (`archived` aus Liste und Kopf; NULL = unbekannt — der Septemberabzug
  kannte das Feld nicht). Archivierte Rezepte bleiben drin und zählen; sie können in aktiven
  stecken (BA_Horchata-Mix 984639 in Frozen Oreo Dream).
* `core.zutat.basis_menge` / `basis_einheit` (`baseQuantity`/`baseUnit`, meist NULL; 2 Stück Oreo →
  22 g) — neben `menge`/`einheit`, nicht statt ihrer.
* `core.rezept_liste_stand` (marke_key, rezepte_gesamt, seiten, seite1_am, volle_runde_am, dazu nach
  dem Review `volle_runde_fertig_beginn`/`_ende` — die letzte ABGESCHLOSSENE volle Runde, an der
  „verschwunden", der Kopf im Umlauf und das Weiterblättern des Tagesgeschäfts hängen — und
  `tagesgeschaeft_gedeckelt_am`): was die
  Liste über sich sagt — der Nenner für den Fortschritt des ersten Abzugs und der Stempel des
  Tagesgeschäfts.
* `sync.posten_holen(…, 'fn_laufend')` (Zweig ergänzt, Definition aus der Zieldatenbank gelesen)
  und Teilindex `warteschlange_naechster_fn_laufend`: die FoodNotify-Spur zieht im Tagesgeschäft nur
  `nachladen = false`.
* In den Sichten: `rezept_position.archiviert`, `.basis_menge`, `.basis_einheit`,
  `.unterrezept_archiviert`; `artikel_in_rezept.rezept_archiviert`, `.via_archiviert`,
  `.basis_menge`, `.basis_einheit`; `rezept_stand.archiviert`, `.rezepte_fn`,
  `.liste_noch_unbekannt`, `.abzug_pct` (Prozentzahl), `.volle_runde_am`.
* Nach dem Review vom 15.10.2026: `mart.rezept_stand` hängt `volle_runde_abgeschlossen_am` und
  `tagesgeschaeft_gedeckelt_am` an; neue Zustände `zugang ausgefallen` und `tagesgeschaeft
  gedeckelt` (beide in der Prüfzeile). ~~`aus_liste_verschwunden`: drei Tage gegen das zuletzt
  gesehene Rezept~~ → gegen den Beginn der letzten abgeschlossenen vollen Runde. ~~`letzter_fn_abruf`:
  Profil/Kostenstellen in sieben Tagen~~ → letzter erfolgreicher Abruf von Profil, Kostenstellen
  oder Rezeptliste, ohne Zeitfenster.

## Abgegebene Betriebe (`0133`, 19.10.2026)

`manual.betrieb_schliessung.abgegeben boolean NOT NULL DEFAULT false`. `true` heißt: nicht mehr in der
Gruppe; der Importer fragt den Betrieb nicht mehr ab (`NICHT_ABGEGEBEN` in
`src/sync/nachfuellen.ts`). `mart.betrieb_schliessung_stand` führt die Spalte am Ende. Der
Betriebsstatus bleibt `geschlossen` — ein eigener Statuswert hätte jede Karte mit
`status = 'geschlossen'` still verfehlt. Entscheidung: `entscheidungen.md`, 19.10.2026.

## Rezepte: Frische je Rezept, verteilter Umlauf (`0134`, 19.10.2026)

* `mart.rezept_position` hängt `rezept_zuletzt_gesehen` an (`core.rezept.zuletzt_am`: Liste oder
  Kopf). `zutaten_geholt_am` führte die Sicht schon; der Spaltenkommentar sagt jetzt, dass das
  der Datenstand der Zeile ist.
* `mart.artikel_in_rezept` hängt vier Zeitstempel an: `zutaten_geholt_am` (Rezept der Zeile),
  `rezept_zuletzt_gesehen`, `via_zutaten_geholt_am` (das Halbfabrikat `via_rezept`) und
  `weg_zutaten_geholt_am` — das Minimum über alle Rezepte des Wegs, in der Rekursion
  mitgetragen. Bei Ebene 3 stünde sonst für das Rezept, in dem die Ware direkt steht, gar kein
  Stempel in der Zeile.
* `mart.rezept_stand` hängt `ueberfaellig` an (Zusammensetzung älter als Umlauf + 2 Tage, in
  Berliner Kalendertagen, ohne `fehlt_seit`), dazu `umlauf_tage` und `umlauf_tage_quelle`; neuer
  Zustand `umlauf ueberfaellig` (in der Prüfzeile von `mart.pruefung_uebersicht`). ~~Die 16 Tage
  stehen als Zahl in der Sicht; `src/foodnotify/umlauf.test.ts` hält sie gegen den Standardwert
  von `REZEPT_UMLAUF_TAGE`.~~ Der Umlauf kommt aus `sync.merker` (Schlüssel `rezept_umlauf_tage`,
  `wert = {"tage": N}`), den `rezepteNachfuellen()` bei jedem Lauf mit dem wirksamen
  `REZEPT_UMLAUF_TAGE` schreibt — die Sicht kennt die Umgebung nicht, und der alte Test verglich
  nur den Standardwert, nicht den per Umgebung gesetzten. Fehlt der Merker, gilt 14 und
  `umlauf_tage_quelle` sagt „rueckfall 14 (vom importer nie gemeldet)" (Review 19.10.2026).
* `sync.rezept_umlauf_faellig(fn_id, zutaten_geholt_am, jetzt, umlauf)` — die Auswahl im Umlauf
  als Funktion, damit Nachfüllen, Test und Vorausrechnung dieselbe Regel lesen
  (`entscheidungen.md`, 19.10.2026). Alle Vergleiche laufen auf Berliner Ortszeit
  (`AT TIME ZONE 'Europe/Berlin'`) und sind damit unabhängig von der Sitzungszeitzone — die
  Produktion rechnet in UTC (`0001`), lokale Klone erben das per `createdb -T` nicht.
* Abschnitt 0 der Migration vergleicht die Spaltenlisten der drei Sichten in der Zieldatenbank mit
  dem Stand `0133` und bricht bei Abweichung ab — `0132` wurde nach dem ersten Anlegen mehrfach
  nachgebessert, und eine fremde Fassung soll nicht still überschrieben werden.

## Bestellansicht als Ersatzweg (`0135`, 19.10.2026)

`core.bestellung`: `ansicht_nr` (Nummer der Oberfläche), `artikel_anzahl` (Artikel laut Kopf, die
Gegenprobe), `ansicht_fingerabdruck` (für welchen Listenstand die Ansicht-Positionen gelten).
`core.bestellposition`: `quelle` (`schnittstelle` | `ansicht`, Standard `schnittstelle`) und
`inhalt_entlehnt`. Ansicht-Positionen haben keine `fn_id`, kein `neuer_preis`, `preis_abweichend`
und `ersetzt` stehen auf false — die Seite nennt sie nicht. Ohne Vorbild für den Inhalt bleiben
`einheit`, `gesamt_menge` und `preis_je_einheit` leer und `menge_unstimmig` true; die Preissichten
lassen solche Zeilen schon heute aus. `sync.warteschlange.ergebnis` kennt `ersatzweg`.

## Kassen-Fehleingaben (`0136`, 20.10.2026)

`core.finanzweg_tag`: `umsatz_ueberlauf`, `anzahl_ueberlauf`. Gesetzt nur, wenn LINAs Wert
`numeric(16,4)` bzw. `numeric(14,3)` sprengt; die eigentliche Spalte ist dann NULL. Wer in `core`
summiert, liest `coalesce(umsatz, umsatz_ueberlauf)` und weiß, dass er damit eine Fehleingabe
mitzählt.

`core.finanzweg_fehleingabe`: eine Zeile je Finanzwegzeile mit erkannter Kassen-Fehleingabe
(Schlüssel wie `core.finanzweg_tag`, dazu `regel`, `betrag_lina`, `bezug`). Abgeleitet und jederzeit
neu rechenbar mit `core.finanzweg_fehleingabe_pruefen(betrieb, bericht, von, bis)`, NULL heißt alle.
Der Lader ruft die Funktion nach jedem Finanzwegabruf für genau dessen Zeitraum auf.

`raw.api_antwort.ladefehler`: NULL für geladene Antworten. Sonst der Fehler des Laders: die
Antwort kam, `core` scheiterte, und der Worker hat sie danach gesichert. Ein Neuaufbau aus `raw`
trifft diese Zeilen und scheitert dort erneut, und das ist richtig so.

`sync.warteschlange.ergebnis` kennt seit `0136` auch `ladefehler`: die Antwort kam, das Laden
scheiterte zehnmal, der Posten ist endgültig geschlossen und wird nicht wiederbelebt.
`mart.finanzweg_art(gruppe)` ist die eine Regel für die Art eines Finanzwegs (nachlass, umsatz,
statistik, zahlart). Sie ist in `mart` angelegt, damit `mcp_leser` sie in Sichten ausführen darf.
„Übernahme / Übergabe“ (Tischübergabe) zählt dort als `statistik`.

## Stunde × Sparte: `core.zeitzonenbericht_stunde_sparte` (`0137`, 23.10.2026)

Eine Tabelle, ein Zweck: Umsatz je Betrieb, Geschäftstag, Stunde **und Hauptsparte**, aus dem
Stundenbericht mit Spartenfilter. Geholt werden Speisen (`posId` 10001) und Getränke (10002).

**Schlüssel:** `(betrieb_key, geschaeftstag, stunde, hauptsparte_key)`, alle vier `NOT NULL`;
`hauptsparte_key` verweist auf `core.hauptsparte` und wird im Lader aus dem Parameter
`hauptsparten` des Postens nachgeschlagen (`core.hauptsparte.pos_id`), nicht aus dem
Endpunktschlüssel. BRIN auf `geschaeftstag`. `geschaeftstag` ist wie in
`core.zeitzonenbericht_stunde` der abgefragte Tag: er läuft 08:00 bis 07:59, die Stunden 0–7
gehören ans Ende des Tages (seit `0138` auch tatsächlich — vorher standen sie einen Tag zu früh).

**Warum eine eigene Tabelle und keine Spalte an `core.zeitzonenbericht_stunde`.** Die Stundentabelle
hat 10,6 Mio. Zeilen und einen Primärschlüssel über `(betrieb_key, geschaeftstag, stunde)`; ein
Primärschlüssel nimmt kein `NULL` für „gesamt" auf. Der Umweg des Umsatzberichts (`UNIQUE NULLS NOT
DISTINCT` statt Primärschlüssel) hätte bei dieser Größe den Schlüssel beim Deploy neu
gebaut und jede Sicht darauf angefasst. Die Gesamtzeile bleibt, wo sie ist; die Spartenzeilen stehen
daneben. Begründung und verworfene Wege: `entscheidungen.md`, 23.10.2026.

**Beziehung zu `core.umsatzbericht_tag`.** Dort steht die Gesamtzeile derselben Tage mit
`hauptsparte_key` NULL, die Spartenzeilen mit gesetztem Schlüssel — eine Tabelle, drei Zeilenarten
(Gesamt, Hauptsparte, seit `0112` Verkaufsstelle). Hier ist der Schlüssel `NOT NULL`, weil die
Gesamtzeile in `core.zeitzonenbericht_stunde` liegt. Wer beide Tabellen summiert, zählt denselben
Umsatz doppelt; Speisen + Getränke ist außerdem **kleiner** als die Gesamtzeile.

**Gegenprobe:** die Summe der 24 Stunden eines Tages und einer Sparte trifft den Spartenwert in
`core.umsatzbericht_tag` auf fünf Cent (`mart.umsatz_stunde_sparte_pruefung`). ~~Nachgemessen am
23.10.2026 an einer Woche: 44 von 44 Betrieben mit Speisenumsatz (`lina-api-inventar.md`).~~ Die
Wochenmessung vom 23.10.2026 (44 von 44) konnte den Fehler nicht sehen: über eine Woche gleicht
sich eine Nacht, die einen Tag zu früh steht, fast aus. Tageweise wichen am 26.10.2026 29 % der
Zeilen ab; Ursache und Korrektur in `0138`. Erwartung seither: keine Zeile `weicht ab`.

**Historie.** Der Nachtlauf holt sie über `historieNachziehen()` und `HISTORIE_JE_LAUF` (2.000
Aufrufe je Nacht, neueste Tage zuerst): ab 2018 rund 6.400 Aufrufe, drei bis vier Nächte. Laufend
sind es zwei Konzernaufrufe je Tag, rund 700 im Jahr. Bis dahin fehlen Tage; das ist kein
Datenzustand, sondern ein Ladestand.

**Nicht geholt:** die acht übrigen Hauptsparten. Jede weitere Sparte kostet einen Aufruf je Tag über
die ganze Historie; Speisen und Getränke sind, was gefragt war.

## Kassenblatt: `core.umsatzbericht_tag.quelle` und `core.kassenblatt_monat` (`0141`, 28.10.2026)

- **`core.umsatzbericht_tag.quelle`**: `umsatzbericht` (LINAs Konzernbericht, Vorgabe) oder
  `kassenblatt` (Ladenakte-Bericht „Die letzten Tage", Betriebe mit fremder Kasse). **Nicht im
  Schlüssel.** Je Tag gibt es einen Umsatz; welche Quelle eine Zeile überschreiben darf,
  regeln die Lader (echter Wert schlägt Null, Kasse schlägt Kassenblatt). Kassenblatt-Zeilen
  tragen nur `umsatz_netto`. Brutto, Rechnungen, Gäste und Bons sind `NULL`, nicht 0.
  Teilindex `(betrieb_key, geschaeftstag) WHERE quelle = 'kassenblatt'`.
- **`core.kassenblatt_monat`** `(betrieb_key, monat)`: Nettoumsatz je Monat aus „Die letzten
  Jahre", Momentaufnahme je Betrieb (der Lader ersetzt alle Zeilen). Für alle Betriebe geholt.
  Eine leere Zelle ergibt keine Zeile.
- Hauptsparten-Zeilen (`Speisen`, `Getränke`) entstehen aus den Umsatzgruppen `Getränke`,
  `Essen`, `Speisen`, nur nach exaktem Namen. Alles andere bleibt in der Gesamtzeile.

## Personal je Stunde: drei Tabellen (`0149`, 09.11.2026)

**`core.personalkosten_stunde`** — die Fakten. PK `(betrieb_key, geschaeftstag, stunde)`,
`personen numeric(6,2)`, `personalkosten numeric(10,2)` (auf Cent gerundet: LINA liefert
`161.42000000000002`), `raw_id`, `geladen_am`, BRIN auf `geschaeftstag`. Eine Stunde, die LINA
nicht liefert, hat **keine Zeile**; steht sie nur in `eff` oder nur in `kost`, ist die andere
Seite NULL — nicht erfunden. Ein erneuter Abruf **ersetzt den Tag** (`DELETE` je Betrieb und Tag,
dann `INSERT`): ein Upsert je Stunde ließe eine Stunde stehen, die LINA nicht mehr führt, und eine
gestrichene Schicht bliebe für immer eingeplant. `kostUser` (Lohnkosten je Person) wird nicht
gespeichert und kommt auch nicht nach `raw` — `raw.api_antwort` ist append-only, was dort
hineinkommt, bleibt.

**`core.personalkosten_stunde_abruf`** — was gefragt wurde. PK `(betrieb_key, geschaeftstag)`,
`stunden`, `personenstunden`, `personalkosten`, `abgerufen_am`, `abrufe`. **Eigene Tabelle, weil
ein leerer Tag sonst von einem nie gefragten nicht zu unterscheiden wäre** — und der Backfill
Saarbrückens leere Tage bis in alle Ewigkeit neu zöge (Plan D5). Im rollierenden Fenster wird ein
leerer Tag trotzdem neu gefragt. Die Arbeitsliste des Backfills ist `mart.personal_rueckstand`:
Betrieb mit Schlüssel × Tag im Horizont ohne Abrufzeile.

**`sync.tpapi_zugang`** — wer kann was. PK `(betrieb_key, modul)`; `modul` ist `'personal'`, die
Werte `'revenue'` und `'artikel'` sind für Stufe 2 vorgesehen und heute ungenutzt. `enc_id` ist
die Kennung des Betriebs, **nie der Schlüssel**. `zustand` ∈ `ok`, `nicht_lizenziert`,
`abgewiesen`, `gebremst`, `fehler`, `ohne_schluessel`. Dazu `zuletzt_gefragt_am`,
`zuletzt_erfolg_am`, `letzter_http`, `letzter_fehler` (gekürzt, ohne Schlüssel). Lesbar in
`mart.tpapi_zugang`.

Der CHECK `quelle_system_check` auf `sync.quelle` kennt ab hier `'tpapi'`. Die Sichten stehen in `metabase.md`
(Abschnitt „Personal je Stunde in `mart`"). Alles live, keine Materialisierung (Plan D8): rund
360.000 Zeilen im Jahr, der Primärschlüssel reicht.

## TPAPI Stufe 2a: Rohabzug in drei Tabellen (`0151`, 12.11.2026)

Plan und Entscheidungen S1–S11: `plan-tpapi-stufe2.md`. **Gebaut und gegen die Attrappe getestet,
nie gegen das echte LINA gelaufen** (Regel 7a) — alles, was hier über Inhalte steht, ist die Form
der Tabellen, keine Messung an echten Daten.

**Warum erst roh und `core` später (S1).** Die Feldwerte von Journal, Bons und Artikelstamm sind
nicht gemessen, nur ihre Namen (`bun run tpapi-formprobe` misst sie, `lina-third-party-api.md`).
Ein Lader, der sich irrt, kostet bei „Rohsatz zuerst" einen Neuaufbau aus `raw`, keinen zweiten
Abruf. Bei Betrieben mit einem Jahr Tiefe fällt außerdem jeden Tag einer hinten aus `listdays`
heraus: was nicht roh gesichert ist, während die Lader entstehen, ist weg. Regel 4 wird hier der
normale Weg, nicht der Notfall. ~~**Es gibt deshalb noch kein `core.kassenjournal`, keinen
`core.kassenbon`, keinen Artikelstamm in `core`** (Schritt 2b, nach der Formprobe).~~ Seit `0153` gibt es sie
(Abschnitt „TPAPI Stufe 2b“ weiter unten).

**`core.tpapi_geschaeftstag`** — die Arbeitsliste aus `revenue/listdays`. PK `(betrieb_key,
geschaeftstag)`, dazu `erstmals_am`, `gesehen_am`, `raw_id` (die jüngste `listdays`-Antwort, in der
der Tag stand). „Steht in der jüngsten Liste" heißt `gesehen_am = max(gesehen_am)` des Betriebs.
**Ein Tag, der hinten aus der Liste fällt, wird nicht gelöscht**, fällt aber aus dem Rückstand —
sonst fragte das Nachladen jede Nacht Tage, die LINA nicht mehr führt. `geschaeftstag` kommt aus
`businessdate` (Unix-Sekunden) über die **Berliner Wanduhr**; ob der Wert auf Berliner Mitternacht
liegt, ist nicht gemessen (die Formprobe misst es, Log:
`listdays_nicht_berliner_mitternacht`).

**`core.tpapi_abruf`** — was je Betrieb, Endpunkt und Geschäftstag geholt ist (PK
`(betrieb_key, endpunkt, geschaeftstag)`, `endpunkt` als `tpapi:journal`, `tpapi:journaltables`,
`tpapi:personalkostenprotag`). Spalten: `zeilen`, `payload_bytes`, `payload_hash`, `raw_id`,
`erstmals_am`, `abgerufen_am`, `abrufe`, `geaendert_am`, `core_stand`, `ladefehler`. Der Inhalt
steht **nur in `raw.api_antwort`**.

* **Vermerkt wird nur HTTP 200**, auch mit leerer Antwort (`zeilen = 0` — ein Ruhetag gilt als
  geholt, wie D5 in Stufe 1). Fehlversuche stehen in `raw` und `sync.tpapi_zugang`: eine
  Fehlerzeile hier verdrängte sonst den letzten guten Rohsatz.
* **Gleicher Hash, kein neuer Rohsatz.** Das Dreitagesfenster holt jeden Tag dreimal, ein Journal
  hat 1–2 MB (gemessen am 07./09.11.2026 an zwei Betrieben). Bleibt der Hash gleich, zählt nur
  `abrufe` hoch, `abgerufen_am` wird frisch, `raw_id` zeigt weiter auf den vorhandenen Rohsatz.
  Ändert er sich: neuer Rohsatz, `geaendert_am` gesetzt, `core_stand` zurück auf `NULL`. `raw` bleibt
  append-only; es wird nur nichts Gleiches angehängt. `geaendert_am` ist die Messung, ob das
  Dreitagesfenster (S7) reicht — `mart.tpapi_abruf_stand.geaendert`.
* **`core_stand`** ist die Version des Laders, mit der der Rohsatz nach `core` kam; `NULL` = noch
  nicht geladen. ~~In 2a immer `NULL`, `ladefehler` immer `NULL`~~ — beide Spalten gehören dem Lader
  aus 2b; seit `0153` setzt er sie (Abschnitt „TPAPI Stufe 2b“).
* `payload_bytes` ist die Größe des **jüngsten** Rohsatzes vor der Kompression, nicht die Summe
  aller Versionen und nicht der Plattenplatz.
* **`personalkostenprotag` wird vor `raw` zur Summe verdichtet** (S5): eine Zeile je Betrieb und
  Tag mit Personenzahl und den Summen von `h_brutto`, `h_zuschl_25/40/50`, `brutto`, `lohnkosten`.
  `zeilen` ist dort die Zahl der Personen. Die Zeilen je Person (ohne Kennung, aber in kleinen
  Teams rückführbar) kommen nirgends an.

**`core.tpapi_stammabzug`** — die tagfreien Listen: die dreizehn `merchandiseman/*` je Betrieb,
wöchentlich (`TPAPI_STAMM_TAGE`); ~~später die Prognose~~ seit `0153` auch die Prognose (Art `bereich`, mit `von`/`bis`). Eine Zeile je erfolgreichem Abruf
(`abzug_id`, `abgerufen_am`, `zeilen`, `payload_hash`, `raw_id`, `neu`, `core_stand`); `neu = true`
heißt: Hash anders als beim vorigen Abzug derselben Liste, neuer Rohsatz. So bleibt sichtbar,
**wann** gefragt wurde, ohne dreizehn unveränderte Listen je Betrieb und Woche zu verdoppeln.

**`sync.quelle` misst an einem Teil einer Tabelle** (`filter_spalte`, `filter_werte text[]`,
CHECK: beide oder keine, nur mit `tabelle`). **Warum.** Drei Endpunkte schreiben in
`core.tpapi_abruf`. An der ganzen Tabelle gemessen sähe ein Journal, das seit Tagen nichts liefert,
neben laufenden Personalkosten wie „ok" aus — die Signatur von Regel 10. `mart.quelle_messen()`
(weiter `SECURITY DEFINER`, `search_path` wie `0109`) kennt den Filter: der Bezeichner geht durch
`format('%I')`, die Werte als Parameter, kein Bedingungstext in einer `SECURITY-DEFINER`-Funktion.
Registereinträge in `src/sync/quellen.ts`: `tpapi:listdays`, `tpapi:journal`, `tpapi:journaltables`,
`tpapi:personalkostenprotag`, `tpapi:artikelstamm` (alle 13 Listen zusammen, Kadenz 8 Tage) und
`tpapi:getforecastperday` (~~`erwartet = false`~~ seit `0153` erwartet). Merker je **Modul**, nicht je Endpunkt:
`tpapi_revenue`, `tpapi_personal_tag`, `tpapi_artikel`.

**Zustand je Modul.** `sync.tpapi_zugang` führt seit `0149` je Betrieb und Modul eine Zeile
(`personal`, `revenue`, `artikel`); ab `0151` sind alle drei in Gebrauch. Ein „not licensed" schaltet
nur das eine Modul ab (S9): Ratskeller Saarbrücken und BS Bier & Speisen haben nur Team Data, ihr
403 auf `revenue/*` ist ein Zustand, kein Fehler. Die Sichten dazu stehen in `metabase.md`
(Abschnitt „TPAPI Stufe 2a in `mart`").

## Speicherwächter: `sync.speicher_messung` (`0152`, 12.11.2026)

Eine Zeile je Nachtlauf, geschrieben am Laufende (`src/sync/speicher.ts`): `gemessen_am`, `lauf_id`,
`pfad`, Platte (`platte_gesamt`, `platte_belegt`, `platte_frei` — wie Size, Used, Avail in `df`),
`platte_fehler`, `db_bytes`, `raw_bytes`, `je_schema` (jsonb `{schema: bytes}`, Partitionen beim
Schema der Elterntabelle) und `groesste` (jsonb, die zehn größten Relationen, Partitionen
zusammengefasst).

Drei Entscheidungen am Schema:

* **Append-only, nie gelöscht.** ~365 Zeilen im Jahr; die Reihe beantwortet „seit wann wächst das so?".
* **`lauf_id` ohne Fremdschlüssel** auf `sync.lauf`: mehrere Tests leeren `sync.lauf` per `TRUNCATE`
  ohne `CASCADE` (`src/sync/phasen.test.ts`), ein Fremdschlüssel ließe das scheitern; für die Messung
  ist der Lauf nur ein Hinweis.
* **Die Platte darf fehlen** (alle drei Spalten NULL, per `CHECK` nur gemeinsam), wenn `statfs`
  scheitert — die Datenbankgröße steht trotzdem da. Eine halbe Messung ist mehr als keine.

Die Auswertung (`mart.speicher_stand`, `mart.speicher_verlauf`) steht in `metabase.md`.


## TPAPI Stufe 2b: Journal, Bons, Personal je Tag, Prognose, Kassenstamm (`0153`, 12.11.2026)

⚠️ **Gebaut gegen die Attrappe, nie gegen das echte LINA gelaufen.** Kein Wert in diesen Tabellen ist
an echten Journalzeilen gemessen; die Feldtypen stammen aus der Formprobe vom 12.11.2026 an zwei
Betrieben (`docs/payloads/tpapi-formprobe-2026-11-12.txt`). Plan und Entscheidungen B1–B16:
`docs/plan-tpapi-stufe2.md` §5 und §8.

**Der Grundsatz.** `core` wird aus `raw` gebaut, nicht aus einem zweiten Abruf (S1, harte Regel 4).
Welcher Rohsatz schon in `core` ist, steht an `core.tpapi_abruf.core_stand` (Version des Laders); eine
neue Laderversion lädt den Bestand aus `raw` neu, ohne einen Aufruf gegen LINA.

**`core.kassenjournal`** — eine Zeile je Journalzeile (`ID`), PK `(betrieb_key, geschaeftstag,
journal_id)`, **monatlich partitioniert nach `geschaeftstag`** (Partition legt der Lader vor dem
Schreiben an, über `core.partition_anlegen`). Alle gefüllten Felder sind typisiert; Beträge `numeric`
**ohne Grenze** (eine Kassen-Fehleingabe wie in `0136`, −9,2 Bio. EUR, soll nicht das Laden eines
Tages sprengen). Bauentscheidungen, jede mit Grund:

* **`geschaeftstag` aus der Abrufzeile, nicht aus `datum`** — der Geschäftstag läuft 08:00 bis 07:59,
  eine Buchung um 01:30 gehört zum Vortag. Umgerechnet wird nichts: die Formprobe fand keine Zeile
  außerhalb 08:00–07:59 und `refdate` = Berliner Mitternacht; der Lader **zählt Abweichungen**
  (`core.tpapi_abruf.core_auffaellig`) statt sie zu korrigieren. Ein stillschweigendes Umrechnen
  wäre der Fehler von `0138` (Nacht einen Tag zu früh) auf neuer Quelle.
* **Kein `raw_id`, kein `geladen_am` je Zeile.** Beides steht je Tag in `core.tpapi_abruf`. Bei rund
  140 Mio. Zeilen für die ganze Historie wären zwei Spalten 2,2 GB für eine Angabe, die je Tag
  gleich ist.
* **Sieben Felder sind keine Spalten** (`event_number`, `menucard_id`, `price_per_unit`,
  `financeextendedinfo_id`, `provision_free`, `course_price_print`, `coursedefentry_id`): in beiden
  Proben durchgehend leer. Trägt eines einen Wert — oder kommt ein unbekanntes Feld —, steht es in
  `zusatz` (jsonb) und wird je Tag gezählt. Der Lader vergisst keine Information, aber legt keine
  Spalte auf Verdacht an.
* **Ein erneuter Abruf mit neuem Inhalt ersetzt den Tag ganz** (gelöscht und neu geschrieben, eine
  Transaktion je Betrieb und Tag). Keine Zeilenfortschreibung.
* **Das Journal ist eine Buchungsliste mit Saldo null** (Verkäufe positiv, Zahlungen negativ,
  Trinkgeld positiv, Tischübergabe hin und zurück). Was davon Umsatz ist, sagt nicht die Tabelle,
  sondern `mart.kassenjournal_zeilenart()` — **eine Hypothese aus zwei Stichproben**, an einer
  Stelle, damit sie sich an einer Stelle korrigieren lässt (B12).
* `addinfo` (Freitext, zu 98 % leer) steht in `core`, **nie in `mart`** (S6).

**`core.kassenjournal_finanzweg_tag`** — Summen je Betrieb, Tag und Finanzweg (Zeilen, Brutto, Netto,
Artikelzeilen und -menge, Bons, Rabatt- und Stornozeilen), **vom Lader im selben Zug geschrieben**
wie das Journal. **Warum eine Tabelle und keine Sicht oder Materialisierung (B2):** die
Abgleichsichten vergleichen je Betrieb und Tag, über das Journal wären das 1.500 Zeilen je Tag statt
zwölf; eine Materialisierung könnte still veralten (`0091`), eine Tabelle im selben Zug nicht — was im
Journal steht, steht auch hier. **Keine Deutung**: Summen je Finanzweg, wie die Kasse sie führt. Ein
Tag ohne Journalzeilen hat hier keine Zeile; ob er geladen ist, sagt `core.tpapi_abruf`.

**`core.kassenbon`** — ein Bon (Tisch, `journaltables`, `tableheader_id`), PK `(betrieb_key,
geschaeftstag, tableheader_id)`, partitioniert wie das Journal. `accounting_type = 'EMPTY'` ist ein
Tisch ohne Journalzeile (26 von 190 in der Formprobe) — wer Bons zählt, filtert auf `BILL`.
`debitor_text` und `zip_code` (Freitext, Postleitzahl von Gästen) stehen in `core`, **nie in `mart`**.
`transaction_number` und `tablearea_id` waren in beiden Proben leer und stehen nur in `zusatz`, wenn
sie einen Wert tragen.

**`core.personalkosten_tag`** — Betrieb × Geschäftstag, aus dem **schon verdichteten** Rohsatz (S5):
`personen`, `h_brutto`, `h_zuschl_25/40/50`, `brutto`, `lohnkosten`, `unbekannte_felder` (nur Namen).
**Ohne Horizont.** `personen = 0` heißt „LINA führt an dem Tag niemanden“, nicht „niemand da“. Das sind
Lohnkosten der **Personalplanung**, nicht die Personalkosten der BWA (Fallstrick
`personalkosten_tag_nicht_bwa`). Was `h_brutto` ist (mit oder ohne Pause), ist nicht gemessen.

**`core.umsatzprognose_tag`** — LINAs Umsatzprognose (netto) je Betrieb und Tag. **Nichts wird still
überschrieben (B5).** Eine Prognose kann sich ändern, und ob LINA sie nach dem Tag anpasst, ist nicht
gemessen; eine Trefferquote aus nachträglichen Werten wäre geschönt. Deshalb stehen drei Werte
nebeneinander: `erste_prognose_netto` (erster gesehener Wert), `vorab_netto` (letzter Wert **vor
08:00 des Tages** — die Vergleichszahl), `prognose_netto` (jüngster Wert), dazu `aenderungen` und
`geaendert_am`. Tage aus dem Nachladen der Historie haben **keinen Vorabwert** und heißen in `mart`
`nachtraeglich`. Jeder Abzug ist eine Beobachtung, auch ein unveränderter. Die Prognose ist ein
**Bereichsabruf** (`core.tpapi_stammabzug` mit `von`/`bis`, Art `bereich`, keine eigene Tabelle — B6,
Abweichung 24): der Hashvergleich vergleicht nur Abzüge desselben Zeitraums.

**Der Kassenstamm (B7)** — jeweils der **jüngste Abzug je Betrieb**, nicht die Geschichte (die liegt in
`raw`):

* `core.tpapi_artikel` (recipe): `artikel_id` (interne Nummer der Kasse, je Betrieb verschieden),
  `artikelnummer` (Feld `number`), Name, `funktion`, `fixedwe`, Menge, `warengruppe`/`kategorie`/
  `hauptgruppe` (nach jedem Stammladen über `detailcategory → category → grosscategory`
  nachgezogen — der Verweis über `id` ist **aus den Wertebereichen der Formprobe abgeleitet, nicht
  gemessen**; bei doppelter `id` gilt der erste Eintrag, Abweichung 19). **`prices` und `attributes`
  kommen nicht nach `core`**: sie sind fast die gesamten 31,6 MB je Betrieb und stehen in `raw`.
  **Nicht `core.artikel`:** das ist der Artikel der Konzernberichte (eine Zeile je Nummer für alle
  Betriebe), dies der Stamm der Kasse je Betrieb; verbunden werden beide nur in `mart`, nur zur
  Messung.
* `core.tpapi_finanzweg` (financetype): `finanzweg_id`, `nummer`, Kategorie, `ist_trinkgeld`.
* `core.tpapi_finanzkategorie` (financecategory): `typ` (SALES, NONCASH, CAPTIVE_SUPPLY …).
* `core.tpapi_stammliste`: die übrigen zehn Listen, **Schlüssel ist die Position in der Antwort, nicht
  `id`** — `grosscategory` führte 68 Einträge mit 61 verschiedenen `id`.

`UNIQUE (betrieb_key, artikelnummer)` und `UNIQUE (betrieb_key, nummer)` am Finanzweg: **ein doppelter
Eintrag lässt das Laden scheitern, statt Journalzeilen still zu verdoppeln** — das Journal verbindet
über die Nummer. `core.tpapi_artikel.fixedwe` ist der Kandidat für die Herkunft von
`core.artikel.fixer_we` (Regel 5); `mart.kassenartikel_fixedwe_abgleich` **misst nur**, keine Marge.

**`sync.tpapi_core_lader`** — je Endpunkt `stand` (Laderversion) und `horizont_monate` (NULL: ohne
Horizont, 0: alles). Der Importer schreibt es zu Beginn jedes Laders; die Sichten lesen es, damit
„wartend“, „in core“ und „ausserhalb horizont“ dieselbe Grenze meinen wie der Lader — eine Sicht kennt
keine Umgebungsvariable. `mart.tpapi_core_ab(monate)` rechnet die Grenze (Monatserster N Monate vor dem
laufenden Monat) für beide.

**Der Horizont (B10).** `TPAPI_CORE_MONATE` = 24 gilt für **Journal und Bons**; Personal je Tag,
Prognose und Stamm haben keinen. Was davor liegt, bleibt roh und ist ein **eigener Zustand**
(„ausserhalb horizont“ in `mart.tpapi_core_stand`), **kein Rückstand**. Grund: Journal 230 MB je Mio.
Zeilen inklusive Index (Klon, synthetisch) — 24 Monate rund 9 GB, alles rund 32 GB. Die Entscheidung
„alles oder 24 Monate“ trifft Eugene nach den ersten echten Größen.

**Neue Spalten.** `core.tpapi_abruf`: `ladeversuche`, `ladefehler_stand`, `ladefehler_am`,
`core_geladen_am`, `core_zeilen`, `core_auffaellig` (jsonb: unerwartete Felder, Zeitpunkte außerhalb
des Geschäftstags, `refdate`-Abweichung, Journalsaldo ≠ 0, unbekannte Felder), dazu zwei Indizes für
die Arbeitslisten und `sync.quelle`. `core.tpapi_stammabzug`: `von`, `bis`, `ladefehler`,
`ladeversuche`, `ladefehler_stand`, `ladefehler_am`, `core_geladen_am`, `core_auffaellig`.
**Drei Fehlversuche mit derselben Laderversion, dann ruht der Rohsatz** (`ladefehler endgueltig`),
bis ein neuer Rohsatz oder eine neue Laderversion kommt — wie `0136`: nicht endlos, aber sichtbar.
Eine Journalzeile ohne Finanzweg lässt den **ganzen Tag** scheitern (Abweichung 22): sie ist nicht
deutbar, und der Fehler ist sichtbar.

**Personal je Stunde auf der Tiefe von `listdays` (B11).** Keine neue Tabelle:
`mart.personal_rueckstand` = Tage aus `listdays` ∪ letzte 365 Tage (Spalte `arbeitsliste`:
`horizont 365` | `listdays`). Die Vereinigung, nicht nur `listdays`, damit Ruhetage und Betriebe ohne
Sales Data (nur Team Data) nicht zurückfallen.

**`mart.tpapi_abruf_stand.in_core`** zählt seit `0153` nur den **aktuellen** Laderstand; ein mit alter
Laderversion geladener Rohsatz wartet auf den neuen Lader und ist nicht „in core“ (Abweichung 23).

Die `mart`-Sichten dazu stehen in `metabase.md` (Abschnitt „TPAPI Stufe 2b in `mart`“). Die Rechte der
Leserolle repariert `0153` im selben Zug (`docs/fehlerkatalog.md`, 12.11.2026).

## Verlauf der Umsatzprognose: `core.umsatzprognose_beobachtung` (`0154`, 12.11.2026)

**Wozu.** Brainfood will eigene Umsatzprognosen gegen LINAs stellen (Entscheidung 12.11.2026). Fair ist
nur derselbe Vorlauf auf beiden Seiten — dafür reicht `core.umsatzprognose_tag` (drei Werte je Tag)
nicht; es braucht den Verlauf: welcher Wert stand wann da.

**Eine Zeile je Betrieb, Geschäftstag und neuem Wert**, nicht je Abzug. Bei der ersten Sichtung und bei
jeder Wertänderung entsteht eine Zeile (`abzug_id`, `gesehen_ab`, `wert`); bei gleichem Wert rücken nur
`zuletzt_gesehen_am`, `zuletzt_abzug_id` und `sichtungen` nach. Ein Wert galt damit nachweislich von
`gesehen_ab` bis `zuletzt_gesehen_am`; die nächste Zeile desselben Tages löst ihn ab. Geht LINA auf
einen früheren Wert zurück, ist das eine **neue** Zeile (sonst wäre die Reihenfolge verloren).
`vor_beginn` hält beim Schreiben fest, ob die Zeile vor 08:00 Berlin des Tages gesehen wurde (echte
Vorabprognose). Schlüssel `(betrieb_key, geschaeftstag, abzug_id)`.

**Warum nicht jede Sichtung als Zeile:** bei 60 Tagen Fenster und einem Abzug je Nacht stünde jeder Tag
rund 90-mal da, fast immer mit demselben Wert. Was zwischen zwei Sichtungen lag, wüsste man auch dann
nicht; „zuletzt gesehen" trägt dieselbe Information.

**Neu aufbaubar aus `raw`.** Der Verlauf hängt an der Reihenfolge. Der Lader schreibt in der Reihenfolge
der Abrufe; kommt ein Abzug außer der Reihe — nach einer neuen Laderversion, nach einem Ladefehler oder
derselbe Abzug noch einmal —, löscht er Tageswerte **und** Verlauf dieses Betriebs und schreibt sie aus
allen geladenen Abzügen chronologisch neu (eine Transaktion). Der Laderstand der Prognose steht deshalb
auf 2: der erste Lauf nach `0154` baut den Verlauf aus den gesicherten Abzügen auf, ohne einen Aufruf.
`core_laden.test.ts` prüft Zeile für Zeile, dass ein Neuaufbau dieselben Zeilen ergibt wie das Laden in
der Reihe.

Die Auswertung (`mart.umsatzprognose_vorlauf`, `_guete`, `_nachher`, `_nachher_betrieb`, `_horizont`,
`_verlauf`) steht in `metabase.md`.


## Kassenartikel → Rezept: `core.pos_artikel` befüllt (`0155`, 19.11.2026)

`core.pos_artikel` stand seit `0030` leer im Schema. Seit `0155` schreibt `fn:pos_artikel`
(`/api/pos/mapping/{connectionId}/articles`) hinein — vorerst nur für Wilma Wunder
(`POS_ARTIKEL_MARKEN`). **Gebaut gegen die Attrappe, in Produktion noch nicht gelaufen.**

**~~Monatsmomentaufnahme~~ → Zustand.** `0030` legte die Tabelle mit `monat` im Primärschlüssel an,
damit „welches Rezept stand im März hinter dem Artikel" beantwortbar bleibt. Die Frage beantwortet
jetzt `raw`: jede Antwort je Anbindung und Tag liegt append-only in `raw.api_antwort`, `core` ist
daraus neu aufbaubar. In `core` steht der Zustand der letzten **erfolgreichen** Antwort — dazu
`geaendert_am` (letzte fachliche Änderung) und `fehlt_seit`. Begründung in `entscheidungen.md`
(19.11.2026).

**Umbau per `ALTER`** (`0030` bleibt unverändert; die Migration bricht ab, wenn die Tabelle nicht leer
ist):

| Spalte | Quelle | Bemerkung |
|---|---|---|
| `kostenstelle_key`, `remote_id` | Posten, `remoteProductId` | **Primärschlüssel** — nicht `plu` |
| `plu` | `plu` | Text, jetzt nullbar (andere Kassensysteme) |
| `plu_zahl` | berechnet | `plu` als `bigint`, wenn nur Ziffern — der Join gegen `core.artikel.artikelnummer`, **nur bei `kassensystem = 'amadeus'`** |
| `externe_id` | `externalId` | Kennung im Kassensystem (amadeus: `posId`) |
| `name`, `preis`, `mwst` | `name`, `price` (Text „4.4"), `vat` | |
| `rezept_fn_id`, `rezept_titel` | `recipeId`, `recipeTitle` | **ersetzt `rezept_key`**: das Rezept kommt oft erst nach der Zuordnung in `core.rezept` an, ein beim Laden aufgelöster Schlüssel bliebe still NULL. Aufgelöst wird in den Sichten über `(marke_key, rezept_fn_id)` |
| `ist_ignoriert` | `isIgnored` | umbenannt aus `ignoriert` |
| `wird_synchronisiert` | `isSyncing` | Bedeutung nicht gemessen |
| `abwesend_seit` | `absentFromFeedSince` | die **Kasse** meldet ihn nicht mehr — nicht dasselbe wie `fehlt_seit` |
| `name_doppelt`, `name_weicht_ab` | `hasDuplicateName`, `hasLinkNameMismatch` | FoodNotifys eigene Qualitätskennzeichen |
| `fehlt_seit` | Lader | in einer erfolgreichen Antwort nicht mehr enthalten; nie gelöscht, geleert, wenn er zurückkommt |
| `erstmals_am`, `zuletzt_gesehen_am` (umbenannt aus `geladen_am`), `geaendert_am`, `raw_id` | Lader | `zuletzt_gesehen_am` = `abgerufen_am` der Rohantwort (dasselbe `now()` der Transaktion) |

Index `pos_artikel_plu_zahl (kostenstelle_key, plu_zahl)` für die Abdeckungssichten, Teilindex
`pos_artikel_rezept (rezept_fn_id)`.

**Neu: `core.pos_artikel_abruf`** — eine Zeile je Kostenstelle mit Kasse: letzter erfolgreicher Abruf
(`abgerufen_am`), Artikelzahl, `standort` und `restaurant_id` laut Antwort, `kann_rezepte_anlegen`,
`ingest_hinweise` (Länge von `ingestIssues[]`, Inhalt in `raw`), `raw_id`. Ohne sie sähe eine Anbindung,
die erfolgreich null Artikel liefert, aus wie eine, die nie gefragt wurde.

Was die Tabelle **nicht** hat: einen Betriebsbezug am Rezept (Rezepte gelten je Marke; der Betrieb
kommt über `core.kostenstelle.betrieb_key`) und keinen Wareneinsatz. Auswertung in `metabase.md`.


## Lieferkonditionen: beobachtet, nicht geladen (`0156`, 19.11.2026)

**Keine neue Tabelle.** Die Konditionen eines Lieferanten (Tourenplan, Bestellfrist, Mindestbestellwert) stehen in
FoodNotify am Warenkorb und sind nicht importiert (`payloads/foodnotify-2026-11/lieferkonditionen-bundle-2026-11-19.md`).
`mart.lieferkondition_beobachtet` (Beschreibung in `metabase.md`) leitet aus `core.bestellung` ab, was die Bestellungen
zeigen — je Kostenstelle × Lieferant, zwölf Monate, **beobachtet, nicht vereinbart**.

**`core.bestellung.geliefert_am` bedeutet:** der bei der Bestellung **gewählte** Liefertermin
(`markedShopOrder.deliveryDate`), als **Berliner Kalendertag**. Kein Wareneingang. Bis `0156` stand bei 50.014 von
50.050 Bestellungen der Tag davor (UTC-Tag der Berliner Mitternacht); die Migration baut die Spalte aus `raw`
(`fn:bestellung`) zurück, der Lader (`src/foodnotify/transform.ts`, `alsBerlinerDatum`) schreibt seitdem richtig.
`bestellt_am` (`timeCreated`) und `beleg_datum` (`invoiceDate`, 11:00/12:00 UTC) waren nicht betroffen.


## Warenstamm und Listenpreis: `core.ware_stand` befüllt (`0157`, 19.11.2026)

`core.ware_stand` stand seit `0030` leer im Schema. Seit `0157` schreibt `fn:warenstamm`
(`/api/{erpId}/products?page=1&page_size=1000`) hinein — vorerst nur für Wilma Wunder (`WARENSTAMM_MARKEN`).
**Gebaut gegen die Attrappe, in Produktion noch nicht gelaufen.**

**~~Monatsmomentaufnahme je Ware~~ → Zustand je Kostenstelle und Produkt, plus Verlauf.** `0030` hatte
`(ware_key, monat)` mit `preis_je_einheit` und `bestand`. Neu angelegt (`DROP` + `CREATE`, die Migration bricht
ab, wenn die Tabelle nicht leer ist; keine Sicht hing an ihr), weil fast nichts bleibt:

* **Der Warenstamm gehört der Kostenstelle**, nicht der Marke: dieselbe Ware steht in Bar und Küche als zwei
  Produkte mit eigener `id`, eigenem Preis, eigenem Bestand. `core.ware` ist je Marke und Nummernraum
  geschlüsselt (`0042`) und fasst dieselbe Lieferantennummer zweier Lieferanten zu **einer** Ware zusammen.
  Ein `ware_key` wäre genau dort ungenau, wo der Warenstamm genau ist. Deshalb kein `ware_key`.
* **Schlüssel ist die Produkt-`id` der Kostenstelle**, nicht `artikelId`. Gemessen 19.11.2026 ~~(11035)~~ —
  11035 ist das „AAA Testrestaurant Wilma Wunder Bar" (`fehlerkatalog.md`): `id` 746 von 746 eindeutig;
  `artikelId` nur 739 Nummern für 742 Produkte (dieselbe Nummer bei zwei Lieferanten), Lieferant + `artikelId`
  742 von 742; bei Eigenproduktion fehlt `artikelId` (4). **An der echten Kostenstelle 7984 (Bar Ballplatz):** `id`
  206 von 206, 194 Nummern alle eindeutig (auch mit Lieferant), 12 Produkte ohne Nummer (6 Eigenproduktion, 6
  Kleinlieferanten mit leerem `artikelId`). Die Schlüsselwahl hält an beiden. Die `id` bleibt,
  wenn der Lieferant die Nummer wechselt (`0094`: 268 → 500096) — der Wechsel erscheint im Verlauf als
  Änderung, statt die Reihe abzubrechen.
* **Nach Änderung, nicht je Tag.** Der Stand wird überschrieben, der Verlauf des Listenpreises steht in
  `core.listenpreis_beobachtung` (Muster `core.umsatzprognose_beobachtung`, `0154`).

**`core.ware_stand`** — Schlüssel `(kostenstelle_key, produkt_id)`:

| Spalte | Quelle | Bemerkung |
|---|---|---|
| `produkt_id` | `id` | **Primärschlüssel** mit der Kostenstelle |
| `fn_produkt_id` | `productId` (= `ingredient.id`) | FoodNotifys Warennummer hinter dem Produkt; Bedeutung über Kostenstellen nicht gemessen |
| `artikelnummer` | `artikelId` (Rückfall `ingredient.artikelId`, 742 von 742 gleich) | **Lieferanten**-Artikelnummer = `core.bestellposition.lieferanten_nr`; Text, führende Nullen bleiben |
| `lieferant_fn_id`, `lieferant_name` | `shop.id`, `shop.name` | `shop.id` = `core.lieferant.fn_id` (11 von 11 gemessen); aufgelöst wird in den Sichten |
| `einheit`, `inhalt`, `gebinde_menge` | `unit.name`, `unitQuantity`, `packagingQuantity` | Namen wie bei den Bestellpositionen (`transform.ts`) |
| `listenpreis` | `unitPrice` | **Preis je Einheit** (kg, l), nicht je Gebinde, folgt der letzten Bestellung — siehe unten |
| `katalogpreis`, `katalogpreis_einheit` | `pricePerUnit.price`, `.unit` | **Preis je Einheit im Lieferantenkatalog**, nur bei Waren mit Katalog (7984: 109 von 206) |
| `katalog_gebinde`, `katalog_gebinde_menge`, `katalog_gebinde_preis` | `packagingUnit.label`, `.quantity`, `.price.amount` | Bestelleinheit im Katalog mit Preis, wie geliefert |
| `katalog_gebinde_alle` | `packagingUnits` | alle Bestelleinheiten als `jsonb` (meist eine) |
| `katalog_produkt_id` | `productForShow.id` | das Katalogprodukt des Lieferanten |
| `rezept_fn_id` | `recipeProduct.recipe.id` | Eigenproduktion (ohne Lieferant, ohne Nummer) |
| `bestellbar`, `verfuegbar`, `in_inventur` | `isOrderable`, `isAvailable`, `showInStocktaking` | `isOrderable` = Ware hängt an einem Lieferantenkatalog (7984: 110 von 206, genau die mit `productForShow`); ~~am 19.11.2026 bei allen 746 `false` — Bedeutung offen~~ (Testrestaurant ohne Katalog) |
| `bestand_menge`, `bestand_wert`, `bestand_deaktiviert` | `stock.sumAmount`, `.sumPrice`, `.deactivated` | **nur der letzte Stand, kein Bestandsverlauf** (nicht beauftragt) — der Verlauf liegt in `raw` |
| `fn_geaendert_am` | `timeModified` | ~~**kein Preisänderungsdatum** (650 von 746 tragen 2024)~~ — das war das Testrestaurant. Bei 7984 19.08. bis 19.11.2026, es bewegt sich; **was es auslöst, ist nicht gemessen** — deshalb als Spalte geführt, aber nicht als Preisdatum |
| `erstmals_am`, `geaendert_am`, `zuletzt_gesehen_am`, `fehlt_seit`, `raw_id` | Lader | Zeit = `abgerufen_am` der Rohantwort; `fehlt_seit` nur nach einem **vollständigen** Abzug |

~~Nicht gelesen, weil in allen 746 Zeilen `null`: `pricePerUnit`, `packagingUnit`, `packagingUnits`,
`baseUnitQuantity`, `baseUnitUnit`.~~ Das galt im Testrestaurant ohne Katalog; an der echten Kostenstelle 7984 sind
`pricePerUnit` und `packagingUnit(s)` bei den Katalogwaren gefüllt und stehen jetzt in den `katalog*`-Spalten.
Nicht gelesen, weil in beiden gemessenen Kostenstellen immer `null`: `baseUnitQuantity`, `baseUnitUnit`. Zahlen, die nicht in `numeric(14,s)` passen, werden `NULL` statt den Abzug
abzubrechen (wie `PREIS_MAX` in `transform.ts`).

**Was `listenpreis` und `katalogpreis` sind — am Klon gemessen, 19.11.2026.** ~~Gegen die letzte Bestellung
derselben Ware (Lieferant + Lieferantennummer, Wilma Wunder, Bestand bis 04.08.2026): 733 Waren gefunden; `unitPrice`
trifft `preis_je_einheit` bei 438 auf 2 %, den Gebindepreis (`einzelpreis`) nur bei 109 — bei den 579 Waren mit
`inhalt <> 1` sind es 331 gegen 2. Bei den seit Juni 2026 bestellten Waren treffen 170 von 181.~~ (Das war der
Warenstamm des Testrestaurants gegen ganz Wilma Wunder.) **An der echten Kostenstelle 7984 gegen ihre eigenen
Bestellungen** (bis 02.08.2026): 163 Waren gefunden; `unitPrice` trifft den Preis je Einheit der letzten Bestellung
bei 141, den Gebindepreis bei 28 — bei Inhalt ≠ 1 sind es 111 gegen 2; seit Juni bestellt 99 von 106. Also: Preis je
Einheit, und er **folgt dem Preis der letzten Bestellung**. `pricePerUnit` ist dagegen der **Lieferantenkatalog**:
gleich `unitPrice` bei 105 von 109; in den vier anderen liegt der Katalog darunter (−1,6 bis −8,5 %), dreimal ist
`unitPrice` genau die letzte Bestellung. Deshalb beide Preise in `core.ware_stand` und im Verlauf. Der Gebindepreis
ist rechnerisch `listenpreis × inhalt × gebinde_menge` (trifft bei 96 von 110 Katalogwaren einen Gebindepreis aus
`packagingUnits`) und steht nur in `mart.listenpreis_aktuell`; geliefert steht er in `katalog_gebinde_preis`.

**`core.listenpreis_beobachtung`** — eine Zeile je `(kostenstelle_key, produkt_id)` und **neuem Wert** von
`(listenpreis, katalogpreis, einheit, inhalt, gebinde_menge, artikelnummer, lieferant_fn_id)`, Schlüssel
`(kostenstelle_key, produkt_id, gesehen_ab)`, FK auf `core.ware_stand`. `gesehen_ab` = erster Abruf mit diesem
Wert, `gueltig_ab` = dessen **Berliner** Kalendertag, `zuletzt_gesehen_am`, `sichtungen`, `raw_id`,
`zuletzt_raw_id`. Bei gleichem Wert rücken nur `zuletzt_gesehen_am`, `zuletzt_raw_id` und `sichtungen` nach.
**Die Reihe beginnt am Tag des ersten Abzugs** — die erste Zeile je Produkt ist keine Änderung. Die fünf
Begleitfelder gehören in den Wert, weil ein Kilopreis ohne Gebinde, Nummer und Lieferant nicht lesbar ist.

**`core.ware_stand_abruf`** — eine Zeile je Kostenstelle: der laufende bzw. letzte Abzug (`abzug_tag` =
`zeitraum_von` des Postens, `abzug_beginn`, `seiten_gesamt`, `seiten_geladen int[]`, `produkte_gemeldet` =
`total_count`, `produkte_geladen`, `befund`) und der letzte **vollständige** (`vollstaendig_am`, `produkte`).
Vollständig heißt: alle Seiten 1…`page_count` desselben Tages da und Zeilen = `total_count`. Erst dann bekommt,
was nicht gesehen wurde, `fehlt_seit`.

**Der Lader steht in SQL** (`core.warenstamm_laden(raw_id, abgerufen_am)`, `core.warenstamm_zeilen(jsonb)`,
`core.warenstamm_zahl()`), und `core.warenstamm_neu_aufbauen(kostenstelle_key DEFAULT NULL)` spielt alle
Rohantworten in Abrufreihenfolge durch dieselbe Funktion (Regel 4). Begründung in `entscheidungen.md`
(19.11.2026). Der Lader ist wiederholbar: eine schon verarbeitete oder ältere Antwort wird übersprungen.
Am Klon mit der Antwort von 11035 (Testrestaurant) gemessen: 746 Produkte in 46 ms; mit der echten Kostenstelle
7984: 206 Produkte in 25 ms, 109 Katalogpreise, Zustand `ok`. Beide Male ergibt der Neuaufbau denselben Stand.

**Speicher.** ~~Eine Antwort von 11035 sind 1,15 MB Text, als `jsonb` in `raw` 118 KB (pglz). Bei 35
Kostenstellen rund 4 MB je Nacht, gut 1,5 GB im Jahr.~~ (Testrestaurant ohne Katalog, komprimiert gut.) Die echte
Antwort von 7984 sind 885 KB Text, in `raw` **304 KB** (pglz). Bei 35 Kostenstellen grob 10 MB je Nacht, rund
3,7 GB im Jahr — der Bestandsverlauf liegt darin. Hochgerechnet von einer Kostenstelle.

**Testkostenstellen** werden mit abgezogen (Wilma Wunder: zwei „AAA Testrestaurant", „CF GASTRO TESTBETRIEB",
„DISTRA TESTBETRIEB" — 4 von 35 mit `erp_id`). Nicht still gefiltert: sie haben keinen Betrieb und stehen in
`mart.warenstamm_stand` auf `ohne betrieb`; der Kostenstellenvergleich in `mart.listenpreis_aktuell` zählt nur
Kostenstellen mit Betrieb.

**Teil B, ohne neue Tabelle:** `mart.einkaufspreis_artikel_monat_basis` (materialisiert) und
`mart.einkaufspreis_artikel_monat` — bezahlte Gebindepreise je Marke, Lieferant, `lieferanten_nr` und Monat.
Beschreibung in `metabase.md`.

## Soll-Verbrauch aus Kasse × Rezept (`0159`, 19.11.2026)

Keine neue Tabelle — eine Funktion, eine materialisierte Sicht und sieben Sichten. Begründung der Regeln in
`entscheidungen.md` (19.11.2026), Rechenweg in `datenherkunft.md`.

| Objekt | Körnung | Bemerkung |
|---|---|---|
| `core.einheit_metrisch(text)` | Funktion | Einheit → (`kg`/`l`, Faktor). Nur g/gr/gramm/kg/mg und ml/cl/dl/l/ltr/liter; alles andere NULL |
| `mart.rezept_stueckliste_basis` | Rezept (Wurzel) × Weg | **materialisiert**, eindeutiger Index `(rezept_key, weg)` — `weg` = Positionen der Unterrezept-Zeilen und der Ware, eindeutig auch, wenn dasselbe Halbfabrikat zweimal im Rezept steht. Refresh im Einkaufs-Nachlauf, Zeile in `mart.materialisierung_stand` |
| `mart.rezept_stueckliste` | dieselbe | mit Namen, `portion_regel`, `rezept_belastbar` |
| `mart.soll_rezept_zuordnung` | Betrieb × LINA-Artikel | das **eine** Rezept je Betrieb (Regel Bar/Küche), `rezept_zustand`, `rezept_kosten_je_portion` |
| `mart.soll_artikel_monat` | Betrieb × Monat × LINA-Artikel | aus `mart.artikel_monat_basis`, nur Betriebe mit amadeus-Anbindung, letzte 13 volle Monate; `soll_zustand` |
| `mart.soll_verbrauch_abdeckung` | Betrieb × Monat | Umsatz und Menge je `soll_zustand`, Abdeckung in Prozent, `zustand` der Brücke |
| `mart.soll_verbrauch_monat` | Betrieb × Monat × Ware × Einheit | Ware = Lieferanten-Artikelnummer (Freitext ohne Nummer je Name); Abdeckung in jeder Zeile |
| `mart.soll_verbrauch_tag` | Betrieb × Geschäftstag × Ware × Einheit | aus `core.artikelverkauf_tag`, nicht materialisiert |
| `mart.soll_ist_monat` | Betrieb × Monat × Ware | Soll neben Einkauf (kg/l), Preis je kg/l und Quelle |

**Die Stückliste.** Rekursiv wie `mart.artikel_in_rezept` (Zyklusschutz über die Kette der `rezept_key`, Tiefe < 12),
aber von der Wurzel nach unten und mit einem **Faktor**: Wurzel `perPerson ÷ total` (ohne Gewicht 1), je
Unterrezept-Zeile × Anteil (metrisch: Menge in g ÷ `gewicht_gesamt` des Halbfabrikats; „Portion": × `perPerson ÷ total`;
sonst `basis_menge`, wenn metrisch; sonst NULL mit `grund`). `menge_je_portion` = Faktor × Menge der Ware in `kg`/`l`
(oder in ihrer Rezepteinheit), `kosten_je_portion` = Faktor × `cost`. Lücken stehen als eigene Zeilen (`art = 'luecke'`):
Rezept ohne Zutaten / Zutaten nicht geladen / Unterrezept unbekannt / Unterrezept ohne Zutaten / Zyklus / Tiefe.
`rezept_zeilen` und `rezept_zeilen_belastbar` je Wurzel stehen schon in der Materialisierung, damit die Sichten darüber
den Zustand eines Rezepts über den Index lesen statt über eine Gruppierung.

**Was das Modell nicht hat:** eine Rezepthistorie (FoodNotify führt keine Fassungen; auf frühere Monate wird der heutige
Stand angewendet), einen Lagerbestand (deshalb kein Schwund) und einen Betriebsbezug am Rezept (der kommt über die
Kassenzuordnung).

## Zugang je FoodNotify-Aufruf: `sync.aufgabe.zugang*`, `raw.api_antwort.zugang` (`0160`, 19.11.2026)

Seit `0160` holen sechs FoodNotify-Einträge über das Scope-Token, mit der Sitzung als Rückfall (`importer.md`,
„FoodNotify: zwei Zugänge, eine Spur"). Damit ein Rückfall nicht wie ein gelungener Lauf aussieht (Regel 10), steht
der Zugang **in der Datenbank**:

* **`sync.aufgabe`**: `zugang` (`token`/`sitzung`), `zugang_bevorzugt` (was das Register will), `zugang_rueckfall`
  (`kein_token`/`abgewiesen`/`ausfall`, sonst NULL) und `zugang_rueckfall_grund` (Status und Meldung, nie ein
  Tokenwert). An `sync.aufgabe` und nicht in einer eigenen Tabelle, weil dort schon die eine Zeile je Posten und
  Lauf steht, die alle Prüfsichten lesen. CHECK als `NOT VALID` (Altbestand ist NULL), Teilindex
  `aufgabe_fn_zugang` auf `(marke_key, endpunkt, lauf_id DESC) WHERE zugang_bevorzugt IS NOT NULL`. NULL heißt
  LINA oder FoodNotify vor `0160` (damals immer Sitzung).
* **`raw.api_antwort.zugang`**: über welchen Weg die gesicherte Antwort kam. Nur eine neue, leere Spalte — kein
  UPDATE alter Zeilen (Regel 4). Auch die nach einem Ladefehler gesicherte Antwort trägt sie.
* **`mart.fn_zugang_stand`**: je Marke × Token-Eintrag (4 × 6 Zeilen, auch „nie gefragt"). Gezählt wird im
  **letzten Lauf** mit dieser Kombination; `letzter_rueckfall_am` hält den jüngsten Rückfall überhaupt.

Die Sicht kennt die sechs Einträge als feste Liste (`VALUES`), weil sie den Code nicht lesen kann;
`src/foodnotify/zugang.test.ts` vergleicht sie mit `FN_TOKEN_ENDPUNKTE` aus dem Register.

## Fehltage des TPAPI-Nachladens: `sync.tpapi_fehltag` (`0162`, 21.11.2026)

Eine Zeile je Betrieb, Endpunkt und Geschäftstag, an dem LINA im Nachladen mit 5xx antwortete, während das Modul
im selben Lauf geliefert hat: `versuche` (Aufrufe), `naechte` (Berliner Kalendertage mit Fehlversuch),
`letzter_http`, `meldung`. In `sync`, nicht in `core`: es ist Betriebszustand des Importers, keine Aussage über die
Daten — deshalb darf ein Erfolg die Zeile löschen. Ab `mart.tpapi_fehltag_naechte()` (3) Nächten ist der Tag
aufgegeben; die Arbeitslisten schließen ihn aus. Lesbar über `mart.tpapi_fehltag`.


## Kostenstellen ohne Warenwirtschaft und überholte Posten (`0164`, 25.11.2026)

* `core.kostenstelle.erp_fehlt_seit` / `erp_fehlt_zuletzt`: seit wann und zuletzt antwortet FoodNotify für die
  erpId mit „No Erp Found!". Gesetzt und gelöscht vom Worker (`src/foodnotify/erp_fehlt.ts`), beim Deploy aus
  `sync.aufgabe` der letzten 60 Tage nachgetragen (neun Kostenstellen). Keine Historie — die steht in
  `sync.aufgabe`.
* `sync.warteschlange.ergebnis = 'erp_fehlt'`: beantwortet, nicht gescheitert; nicht wiederbelebt, nicht in
  `mart.posten_aufgegeben`.
* `sync.aufgabe.zugang_rueckfall = 'ressource'`: das Token-403 „does not support scope-limited tokens" an einer
  einzelnen Ressource (Constraint `NOT VALID` wie in `0160`).
* `mart.posten_aufgegeben.zustand = 'ueberholt'` ist eine Ableitung, kein gespeicherter Zustand: die Zeile steht
  weiter auf `ergebnis = 'aufgegeben'`.

## Rezepte je Betrieb: `core.rezept_betrieb` (`0166`, 07.12.2026)

* **`core.rezept_betrieb`** — Zustand, Schlüssel `(marke_key, rezept_fn_id)`: je Rezept der **Eigentümer**
  (`restaurant_id`, `restaurant_name` aus FoodNotify), dazu `titel`, `zutaten_anzahl`, `fn_geaendert_am`
  (`updatedAt`, ungeprüft), `erstmals_am`, `zuletzt_gesehen_am`, `geaendert_am` (rückt nur bei Besitzerwechsel oder
  Wiederkehr), `fehlt_seit` (in einem vollständigen Abruf nicht mehr enthalten — nie gelöscht), `raw_id`.
  Index `(marke_key, restaurant_id)`. **Kein Fremdschlüssel auf `core.rezept`**: die Liste kann Rezepte führen, die
  die Rezeptliste (`0132`) noch nicht hat, und umgekehrt — sichtbar in `mart.rezept_betrieb_stand`.
* **`core.rezept_betrieb_abruf`** — letzter geladener Abruf je Marke (Anbindung, Zeitpunkt, Zahl der Rezepte und
  Betriebe). Ein älterer Rohsatz als der zuletzt geladene wird übersprungen.
* **Der Lader steht in SQL** (`core.rezept_betrieb_laden(raw_id, abgerufen_am)`), `core.rezept_betrieb_neu_aufbauen()`
  ist derselbe Weg über alle Rohsätze (Regel 4). Befunde (fremde Form, doppelte `recipeId`, leer bei vorhandenem
  Bestand) ändern `core` nicht.
* Der **Betrieb** wird nicht gespeichert, sondern in `mart.rezept_betrieb` über `core.kostenstelle.restaurant_id`
  abgeleitet — nur, wo die `restaurant_id` genau einem Betrieb gehört (sonst `betrieb uneindeutig`).

## Nachlass je Bon, Warenstamm mit Datenfehler (`0167`, 08.12.2026)

* **`core.bon.rabatt_betrag`** (`numeric(12,2)`) und **`rabatt_name`** (`text`): die Spalte „Rabatt“ von 96, seit dem
  Abruf vom 30.11.2026. **`NULL` = der Bon stammt aus einem Abruf ohne die Spalte** (unbekannt), `0` = kein Nachlass.
  Der Betrag ist positiv, auch bei Gutschriften; `brutto` ist schon nach dem Nachlass. `rabatt_name` ist der
  Klammertext der Kasse, nicht normiert („NeoTaste“, „Neo Taste“), mehrere mit Komma. Für die Abrufe 30.11.–07.12.2026
  aus raw nachgetragen (218.085 Bons, über den Primärschlüssel — `core.bon` hat keinen Index auf `raw_id`; dieselbe
  Nachrechnung der `laufnummer` wie in `0161`).
* **`core.kostenstelle.warenstamm_defekt_seit` / `_zuletzt` / `_grund`**: FoodNotify beantwortet den Warenstamm der
  Kostenstelle mit HTTP 500 „NonUniqueResultException“. Gesetzt und gelöscht vom Worker
  (`src/foodnotify/warenstamm_defekt.ts`), beim Deploy aus `sync.aufgabe` der letzten 60 Tage nachgetragen. Gilt nur
  für den Warenstamm, anders als `erp_fehlt_seit` (`0164`).
* **`sync.warteschlange.ergebnis = 'quelle_defekt'`**: die Quelle beantwortet die Frage jedes Mal mit demselben
  Datenfehler. Beantwortet, nicht gescheitert; nicht wiederbelebt, nicht in `mart.posten_aufgegeben`.

## Belegarchiv geschlossener Betriebe (`0168`, 10.12.2026)

* **`mart.belegarchiv_zulauf.zustand = 'geschlossen, archiv zu'`** — Betrieb in `manual.betrieb_schliessung`, abgegeben
  oder mit jüngster Zählung `keine_daten` (sieben Tage). Kein neues Feld, keine Tabelle; beide Sichten
  (`mart.belegarchiv_zulauf`, `mart.pruefung_uebersicht`) per Textersetzung an der Definition geändert wie in
  `0098`/`0099`.


## `core.kostenstelle.inventur_gesperrt_seit` / `_zuletzt` (`0169`, 22.12.2026)

Markierung wie `erp_fehlt_*` (`0164`) und `warenstamm_defekt_*` (`0167`), aber nur für die Inventuren: 403 gilt je
Endpunkt — der Warenstamm derselben Kostenstelle 11805 antwortet weiter.

## Index `raw.api_antwort_fn_inventurseite_idx` entfernt (`0170`, 22.12.2026)

Aus `0123`. Seine Bedingung suchte `payload.payload.pagination`, die Inventurliste führt `payload.pagination` — er war
immer leer (8 kB je Monat). Die Abfrage, für die er gedacht war, gibt es nicht mehr. `mart.inventur_vollstaendigkeit`
sucht nur in den letzten 30 Tagen und braucht keinen.
