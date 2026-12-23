# Fehlerkatalog

Jeder Fehler, der in diesem Projekt gefunden wurde — Symptom, Ursache, und was ihn heute
verhindert. Chronologie steht in `entscheidungen.md`; hier ist nach **Fehlerklasse** sortiert,
weil sich die Klassen wiederholen und die Ursache das ist, was man wiedererkennen können muss.

**Das durchgehende Muster: fast keiner dieser Fehler hat sich gemeldet.** Kein Stacktrace, keine
Warnung, kein roter Test. Nur eine Zahl, die plausibel aussieht und falsch ist, oder eine Tabelle,
die leer bleibt, während der Import „ok" meldet. Wer hier arbeitet, sollte diese Liste einmal
gelesen haben, bevor er einer Zahl glaubt.

> **Neuen Fehler gefunden? Er gehört hier hinein**, bevor der Fix committet wird. Ein Fehler,
> der nur in einer Commit-Nachricht steht, ist für den nächsten Agenten nicht auffindbar —
> genau deshalb gibt es diese Datei seit dem 26.07.2026 überhaupt.

---

## 1. Stille Datenverluste

Die gefährlichste Klasse. Der Posten meldet `ok`, die Zieltabelle bleibt leer oder falsch.

### Die BWA fand ihren Betrieb nicht — 7.860 Zeilen fielen durch

**Symptom.** Erster echter Import: `core.kennzahlen_monat` blieb leer, obwohl beide
`getKennzahlen`-Posten `status = 'ok'` meldeten.

**Ursache.** `getKennzahlen` kennt Betriebe nur über eine **numerische** LINA-ID, alle anderen
Endpunkte nur über `encId`. `core.betrieb.lina_betrieb_id` war bei allen 141 Betrieben `NULL` —
`betriebeSichern()` schreibt nur `enc_id` und `name`, gefüllt hat das Feld niemand. Der Filter
warf jede Zeile weg. Die Transformation selbst war einwandfrei: 7.860 Zeilen, 131 Betriebe,
korrekte Werte.

**Heute.** `analyticsFilterOptions` liefert die Brücke (`{id, name}` für alle 141, im selben
ID-Raum wie `getKennzahlen` — 131 von 131 Schnittmenge nachgemessen). Der Lader füllt
`lina_betrieb_id` beim Laden dieses Endpunkts. `mart.betrieb_ohne_lina_id` ist die Kontrollsicht,
Erwartung: leer. Und der Lader schreibt eine **`error`-Zeile mit Handlungsanweisung**, wenn keine
einzige Zeile zugeordnet werden konnte — die Reihenfolge soll stimmen, aber ihr Bruch darf nicht
mehr leise sein.

### Die Warengruppen liefen zu früh — und wären einen Monat lang weg gewesen

**Symptom.** `core.artikel_warengruppe_stand` war leer. `mart.artikelverkauf.warengruppe`
überall `NULL`, `mart.deckungsbeitrag_warengruppe` ohne Gruppierung.

**Ursache.** `articleApi:franchise` ordnet Warengruppen **nur Artikeln zu, die `core.artikel`
schon kennt** — und der Katalog wird vom Artikelverkaufsbericht gefüllt. Der Posten lief am
26.07.2026 um **10:21**, als `core.artikel` noch leer war: 0 von 9.132 Zuordnungen, Status `ok`.

Die Priorität war korrekt gesetzt (`nachlauf`, nach den Tagesberichten) — nur half sie nicht: der
Tagesbericht des Vortags war selbst leer, weil LINA die letzten Tage noch nicht gefüllt hatte. Die
Artikel kamen erst Stunden später aus dem **historischen** Backfill, und der läuft mit Priorität 90.

**Warum das teuer gewesen wäre.** `articleApi` ist eine **monatliche** Momentaufnahme. Der nächste
Versuch wäre der 1. August gewesen — ein ganzer Monat ohne Sortimentsdimension, und rückwirkend
gibt es dafür keine zweite Chance, weil LINA keine Warengruppenhistorie führt.

**Heute.** Der Lader schreibt eine `error`-Zeile mit Handlungsanweisung, wenn keine einzige
Zuordnung entsteht, und eine Warnung, wenn auffällig wenige entstehen. Nach dem erneuten
Einreihen: **4.170 Zuordnungen**, 68,6 % des Artikelumsatzes haben eine Warengruppe. Die
restlichen 31,4 % sind Artikel, die im heutigen Katalog nicht mehr stehen — dafür ist der
Rückgriff in `core.artikel_warengruppe_zeitraum` da.

> Eine Priorität sichert die Reihenfolge, nicht die Voraussetzung. „Läuft nach X" heißt nicht
> „X hat etwas geliefert".

### Ein Bericht fiel in den `default`-Zweig und landete nur in `raw`

**Symptom.** `getAktionsbericht` wird seit dem ersten Lauf geholt. Posten `ok`, `zeilen: 0`,
und in `core` nichts. Von den 206 Backfill-Posten war einer gelaufen — der auch nichts schrieb.

**Ursache.** Im `switch` über die Endpunkte in `src/sync/laden.ts` gab es keinen `case` dafür.
Der `default`-Zweig ist absichtlich still — „noch keine Transformation, der Raw-Layer hat die
Daten trotzdem" — und genau deshalb sah der Ausfall nach nichts aus.

**Kein Datenverlust.** Der Raw-Layer hatte alles. Nachträglich transformieren ging ohne einen
einzigen LINA-Aufruf: `core.aktion` wurde per SQL aus `raw.api_antwort` gefüllt. Das ist der
Zweck des Raw-Layers, einmal eingelöst.

**Heute.** `transform.aktionsbericht()` löst die Kreuztabelle auf, `core.aktion` +
`core.aktionsumsatz_tag`, drei `mart`-Sichten. Beim ersten Lauf standen 205 von 206 Tagen
noch in der Warteschlange — sie laufen jetzt gegen einen Ladepfad, der sie auch schreibt.

> „Der Raw-Layer hat es ja" ist eine Versicherung, keine Auswertung. Ein Endpunkt ohne
> `case` bleibt still, bis jemand die Tabellen zählt.

### …und die Transformation dafür war aus einer leeren Antwort geraten

**Symptom.** Beim Nachtransformieren aus `raw`: `cannot cast jsonb object to type numeric`.

**Ursache.** Die Transformation nahm an, eine Zelle sei eine Zahl. Sie ist ein Objekt:

```json
"cells": {"12": {"revenue": 798.15, "percent": 8.73}}
```

Gebaut war sie gegen die **einzige** Antwort, die zu dem Zeitpunkt im Bestand lag — den
25.07.2026, an dem alle 423 Zellen auf `null` standen. **Aus einer leeren Antwort lässt sich
die Struktur der gefüllten nicht ablesen.** `Number({…})` ist `NaN`, die Transformation hätte
also jede Zelle verworfen: null Zeilen für jeden gefüllten Tag, Status `ok`. Genau der
Ausfall, den der `case` beheben sollte, eine Ebene tiefer und mit einem grünen Test daneben.

**Die Strukturprüfung hatte recht.** `sync.schema_abweichung` bekam 26 Einträge, geschrieben
in derselben Viertelstunde — das Schema stand auf `z.number()`. Der Mechanismus hat den
Irrtum sofort gemeldet; angesehen hat sie in dem Moment niemand. Gefunden wurde er stattdessen
durch einen Postgres-Fehler beim Nachziehen.

**Nebenbei gewonnen.** LINA liefert den Anteil am Netto-**Tages**umsatz gleich mit. Über alle
946 gefüllten Zellen gegen `core.umsatzbericht_tag` geprüft: **0 Abweichungen**. Gespeichert
wird LINAs Wert, nicht der nachgerechnete — dieselbe Regel wie bei `durchschnittsbon` und
`kennzahlen_monat.wert_prozent`.

**Heute.** Migration `0017`, `anteil_pct` in `core.aktionsumsatz_tag`, das Schema kennt die
Objektform, und die Fixture trägt beide Formen. Aus `raw` nachgezogen: **946 Zeilen, 60.021 €
Aktionsumsatz über 27 Tage** — ohne einen einzigen LINA-Aufruf.

> Eine leere Antwort ist kein Muster. Wer die Struktur aus dem Fall ohne Daten ableitet,
> beschreibt die Verpackung und nicht den Inhalt.

### Eine Tabelle mit Kommentar, mit Zweck — und ohne einen einzigen Schreiber

**Symptom.** `core.bwa_buchungsstand`: 0 Zeilen. `grep -r bwa_buchungsstand src/` ohne Treffer.

**Ursache.** Die Tabelle steht seit `0003` im Schema, mit einem Kommentar, der genau erklärt,
wozu sie da ist, und `docs/lina-api-korrekturen.md` beschreibt seit Phase 1, warum es sie
braucht. Nur schrieb nie jemand hinein. Derselbe Befundtyp wie bei der Markenebene: Absicht
vollständig dokumentiert, Umsetzung fehlt.

**Warum sie gebraucht wird.** `getKennzahlen` liefert ohne volle BWA-Rechte **stillschweigend
Nullen statt eines Fehlers**. Die naheliegende Gegenprobe „Null-Quote über X % ⇒ Alarm" geht
nicht, weil eine hohe Null-Quote der Normalfall ist. Gemessen am 26.07.2026 über 141 Betriebe:

| Zustand | Betriebe |
|---|---|
| auf Höhe der Spitze (Juni 2026) | 23 |
| im Rückstand, davon 8 mehr als einen Monat | 46 |
| nie eine BWA gebucht | 62 |
| in keiner `getKennzahlen`-Antwort aufgetaucht | 10 |

**Beim Bauen selbst hineingetappt.** Die erste Fassung der Kommentare nannte „72 von 141 haben
nie eine BWA". Die Zahl stammte aus einer Abfrage mit `LEFT JOIN`, die NULL für „kam vor, nie
gebucht" **und** für „kam gar nicht vor" liefert — also genau die Unterscheidung nicht machte,
um die es in der Tabelle geht. Richtig sind 62 und 10. Korrigiert in Migration `0016`.

**Heute.** `src/sync/laden.ts` schreibt den Stand nach jedem `getKennzahlen`-Posten,
`mart.bwa_rueckstand` wertet ihn aus, und `/status` prüft die **Spitze** — nicht die Zahl der
Nachzügler. Ein Alarm auf Nachzügler wäre dauerhaft gelb, und eine dauerhaft gelbe Ampel liest
nach zwei Wochen niemand mehr.

> Wer drei Zustände in zwei Werte presst, misst am Ende seinen eigenen Filter. Genau der
> Fehler, den die Tabelle verhindern soll — und er ist beim Bauen dieser Tabelle passiert.

### Die Markenebene war vollständig gebaut — und wurde nie geladen

**Symptom.** `SELECT * FROM mart.konzept_zuordnung` meldete für **alle 141 Betriebe**
„LINA kennt kein Konzept". Jeder Markenschnitt leer, und das Marken-Dashboard ist der Einstieg
der ganzen Drill-Down-Kette.

**Ursache.** `core.konzept` und `core.betrieb_konzept` gibt es seit der ersten Migration, dazu
`mart.konzept_zuordnung`, `mart.konzept_schnitt()`, `mart.round_table_marke()` und ein eigener
Abschnitt in `datenmodell.md` über die n:m-Modellierung. Nur: **kein einziger Ladepfad schrieb je
in diese Tabellen.** Die Dimension war durchdacht, dokumentiert, mit Sichten versehen — und leer.

Die Daten lagen dabei längst da. Beide Endpunkte werden seit dem ersten Tag geholt:

| | liefert | Feld |
|---|---|---|
| `analyticsFilterOptions` | die 14 Marken | `gruppen[] = {id, name}` |
| `getKennzahlen` | **wer dazugehört** | dreistufig: `groups[].key = 'group_4'` → `children[].key` |

**Heute.** `transform.konzepte()` und `transform.betriebKonzepte()`, geladen aus genau diesen
beiden Antworten. Verbunden wird über **Zahlen, nicht über Namen**: `group_4` trägt dieselbe `id`,
die `analyticsFilterOptions` als 4 meldet — für alle 14 Gruppen gegengeprüft. Zeigt eine
Zuordnung ins Leere, wird das als Warnung protokolliert statt still gefiltert; dieselbe Lehre wie
bei der BWA-Brücke.

**Nebenbei beantwortet:** `datenmodell.md` führte seit `0005` die offene Frage, ob die Zuordnung
1:n oder wirklich n:m ist, samt Prüfabfrage „sobald Betriebe geladen sind". Die Messung an der
echten Antwort: **131 Zuordnungen auf 131 Betriebe, keiner in mehreren Gruppen.** Die Annahme
„faktisch 1:n" ist bestätigt. Die n:m-Tabelle bleibt trotzdem — sie kostet nichts, und eine
1:n-Spalte, die einen echten Mehrfachfall nicht abbilden kann, kostet eine Migration unter
Zeitdruck.

> Eine Tabelle, die niemand füllt, sieht genauso aus wie eine, für die es keine Daten gibt.
> Der Unterschied fällt erst auf, wenn jemand die Auswertung öffnet.

### Dieselbe Kette, zweiter Anlauf: die Reihenfolge war Zufall

**Symptom.** Beim ersten Lauf gegen die frisch aufgesetzte Datenbank lag `getKennzahlen` auf
Posten 9 und `analyticsFilterOptions` auf Posten 12 — die Brücke wäre wieder zu spät gekommen.

**Ursache.** Alle Posten hatten dieselbe Priorität, danach entscheidet die `posten_id`, also die
Einfügereihenfolge. Eine harte Abhängigkeit hing an einer Zufälligkeit.

**Zwischenfehler beim Beheben.** Der erste Fix zog `analyticsFilterOptions` ganz nach vorn — und
war damit auch falsch: auf einer leeren Datenbank gibt es noch keinen Betrieb, dem man eine ID
anheften könnte. Ergebnis in Zeile eins des Laufs: 334 Feinsparten geschrieben, **null**
Betriebszuordnungen. Die Kette ist dreistufig, nicht zweistufig.

**Heute.** `einreihPrioritaet()` in `src/lina/endpunkte.ts`, fünf Tests halten sie fest:

| Stufe | Endpunkt | braucht vorher |
|---|---|---|
| 10 | Tagesberichte | — legen die Betriebe an (`encId`) |
| 12 | `analyticsFilterOptions` | die Betriebe; liefert deren numerische ID |
| 14 | `getKennzahlen` | die numerische ID |
| 20 | übrige Momentaufnahmen | `core.artikel` (für `articleApi:franchise`) |

### Der Round Table gab Entwarnung, weil noch nichts gebucht war

**Symptom.** September bis Dezember 2026 standen für alle 131 Betriebe auf **grün**.

**Ursache.** `getKennzahlen` liefert immer das ganze Jahr, auch die Monate, die der Steuerberater
noch nicht gebucht hat. Die kommen mit `0,00` zurück — **nicht** als `NULL`. Der Filter
`wert_prozent IS NOT NULL` ließ sie durch, und weil sie die jüngsten sind, gewannen sie als
„jüngster BWA-Stand". 0 % Personalkosten ist „niedriger ist besser" und damit grün.

**Heute.** „Gebucht" heißt: irgendein Wert ist ungleich null.

```sql
HAVING count(*) FILTER (WHERE wert_absolut IS NOT NULL AND wert_absolut <> 0) > 0
```

### …und dieselben Monate standen trotzdem noch als Zeile da

**Symptom.** `mart.round_table_monat` lieferte August bis Dezember 2026 — 141 Betriebe je Monat,
ohne Umsatz, mit dem BWA-Stand vom Mai. Niemand sieht so einer Zeile an, dass sie in der Zukunft
liegt.

**Ursache.** Der Fix darüber verhinderte, dass diese Monate zum *Maßstab* werden, nicht dass sie
überhaupt erscheinen. Die Monatsliste kam ungefiltert aus `core.kennzahlen_monat`.

**Heute.** Die Monatsliste kommt aus POS-Umsatz und **gebuchten** BWA-Monaten. Bewusst kein
Vergleich gegen `current_date`: das wäre eine zweite Wahrheit neben den Daten und in einer per
`pg_dump` wiederhergestellten Datenbank sofort falsch — und genau dieser Weg ist für den Umzug
nach Hetzner geplant.

### `mart.kennzahlen_aktuell` warf alle Euro-Beträge weg

**Symptom.** 7.860 Zeilen, davon 7.860 mit Prozentwert und **null** mit Euro-Betrag.
`mart.pruefung_wareneinsatz` war damit still wirkungslos — sie rechnet mit Euro.

**Ursache.** LINA liefert Euro und Prozent aus zwei Aufrufen (`mode=absolut`, `mode=relativ`), die
als zwei Zeilen mit unterschiedlichem `abgerufen_am` ankommen, jede mit genau **einer** gefüllten
Spalte. `DISTINCT ON (…) ORDER BY abgerufen_am DESC` nahm davon nur eine, nämlich die später
geholte. `relativ` lief 35 Sekunden nach `absolut`.

**Heute.** Je Spalte der jüngste nicht-leere Wert. Die Rohtabelle bleibt unangetastet, die
Zeitreise über `abgerufen_am` also erhalten.

### Der Wareneinsatzansatz wurde nie gefunden

**Symptom.** `wareneinsatz_theoretisch` wäre für die allermeisten Monate `NULL` geblieben — und
ein `NULL` sieht dort aus wie „kein Ansatz hinterlegt", nicht wie „falsch verknüpft".

**Ursache.** `mart.deckungsbeitrag_warengruppe` suchte den Artikelstand mit
`stand.monat = date_trunc('month', tag)`. Geschrieben wird der Stand aber **nur bei Änderung** —
ein unveränderter Artikel braucht keine 60 identischen Zeilen.

**Heute.** `core.artikel_stand_zeitraum` und `core.artikel_warengruppe_zeitraum` übersetzen die
Punktfolge in Gültigkeitszeiträume. Der Join ist ein Bereichsvergleich und kann nicht mehr
danebengehen. Begründung und Join-Muster: `datenmodell.md`, Entscheidung 8.

### „Gestern" holen heißt Nullen holen

**Symptom.** Die letzten vier Geschäftstage lieferten für alle 141 Betriebe glatt 0 €.

**Ursache.** LINAs Konzernberichte füllen sich über rund fünf bis sechs Tage. Gemessen am
26.07.2026: 22.–25.07. leer, 21.07. für 21 Betriebe, ab 17.07. stabil für 56. `--taeglich` holte
genau einen Tag — gestern. Und weil der Posten danach als erledigt gilt und `historie_einreihen()`
bewusst nichts Erledigtes noch einmal einreiht, wäre dieser Tag **für immer** auf null geblieben.
In der Umsatzkurve ein dauerhafter Einbruch der letzten Woche, jeden Tag aufs Neue.

**Heute.** Gleitendes Fenster über `NACHZUEGLER_TAGE` (10). Die Zieltabellen sind Upserts, der
zweite Abruf korrigiert den ersten. Messreihe und Rechnung: `importer.md`.

---

### Ein Rückfallmonat für alle Karten zeigte leere EBIT-Zahlen

**Symptom.** Die EBIT-Karte blieb leer, während die Karten daneben Zahlen zeigten. Kein
Fehler, keine Meldung — nur „No results".

**Ursache.** Alle Karten fielen ohne gesetzten Filter auf denselben Monat zurück: den
jüngsten mit einem Round-Table-Urteil, also Juli. Der Round Table trägt aber den jüngsten
*gebuchten* BWA-Monat in spätere Berichtsmonate nach (`bwa_monat`) und hat deshalb für Juli
ein Urteil, obwohl der Steuerberater den Juli noch nicht gebucht hat. Eine EBIT-Karte kann
das nicht — sie zeigt den Monat selbst, und der endet im Juni.

**Warum das gefährlich ist.** Eine leere Karte neben gefüllten liest sich als **„kein
EBIT"**, nicht als „noch nicht gebucht". Der Unterschied entscheidet, ob jemand beim
Steuerberater nachfragt oder eine Zahl für bare Münze nimmt.

**Heute.** Vier getrennte Rückfälle in `metabase/gemeinsam.ts`, je nach Datenreihe:
`MONAT_CTE` (Round Table), `MONAT_CTE_UMSATZ`, `MONAT_CTE_BWA` (nur gebuchte Monate),
`MONAT_CTE_WECHSEL`. Jede Karte nimmt den, der zu ihrer Quelle passt.

---

## 2. Der partielle Eindeutigkeitsindex — drei Fehler, eine Wurzel

```sql
CREATE UNIQUE INDEX warteschlange_offen_uq
    ON sync.warteschlange (endpunkt, coalesce(betrieb_enc_id,''), zeitraum_von, zeitraum_bis)
 WHERE erledigt_am IS NULL;
```

**Das `WHERE` ist der Punkt: ein ERLEDIGTER Posten blockiert nichts.** Wer sich beim Einreihen auf
`ON CONFLICT DO NOTHING` verlässt, reiht damit alles Erledigte erneut ein. Das hat dreimal
zugeschlagen, jedes Mal mit anderem Vorzeichen:

| Fall | Folge | Richtig ist |
|---|---|---|
| **Momentaufnahmen** liefen täglich statt monatlich | 7 Endpunkte × 30 Tage statt 7 Aufrufe im Monat | `WHERE NOT EXISTS` gegen **alle** Posten |
| **`historie_einreihen()`** war nicht idempotent | beim Umzug nach Hetzner wären alle 1.650 bereits geholten Posten aus 2026 ein zweites Mal gegen LINA gelaufen | `WHERE NOT EXISTS` gegen **alle** Posten |
| **Nachlauffenster** des täglichen Laufs | — | `ON CONFLICT DO NOTHING` ist hier **genau richtig** |

Der dritte Fall sieht aus wie ein Widerspruch und ist keiner: Für das Nachlauffenster *soll* ein
erledigter Tag erneut geholt werden, ein noch offener aber nicht doppelt eingereiht. Genau das
leistet der partielle Index. Dieselbe Mechanik, entgegengesetzte Absicht — wer eine der beiden
Stellen anfasst, muss wissen, welche der beiden Absichten dort gilt.

Nachgemessen statt angenommen, beide Male: erste Einreihung 1, Wiederholung 0, **nach Erledigung
1** — das letzte hätte 0 sein müssen. Fünf Tage einreihen, erledigen, erneut einreihen ergab
**zehn** Posten statt fünf.

Beide Regressionstests stehen im Ende-zu-Ende-Test, weil sich der Fehler **nur an einem bereits
erledigten Posten** zeigt. Eine Prüfung gegen einen frischen Posten hätte ihn nie gefunden.

---

## 3. Der Lauf stirbt, statt weiterzumachen

Voraussetzung für einen unbeaufsichtigten Backfill: ein einzelner Posten darf scheitern, der Lauf
nicht.

### Zehn wiederbelebte Posten brachen drei Nächte in Folge den Lauf ab (01.09.2026)

**Symptom.** Die Läufe 108, 109 und 110 endeten alle auf `abgebrochen`, Exitcode 1, Notiz
„FoodNotify: 10 Fehler in Folge". Jede Nacht dieselben zehn `fn:bestellpositionen` — die zehn
verbliebenen HTTP-500-Bestellungen aus `docs/foodnotify-http500.md`.

**Ursache.** Drei Bauteile, jedes für sich richtig, zusammen ein Uhrwerk:
`aufgegebeneWiederbeleben()` holte **alle** fälligen aufgegebenen Posten zurück — zufällig
zehn. `sync.posten_holen()` sortiert `zeitraum_von DESC`, und wiederbelebte Posten tragen die
ältesten Daten: sie laufen **zwangsläufig hintereinander am Spurende**, wenn nichts mehr
dazwischen liegt. Und `ABBRUCH_NACH_FEHLERN` stand auf zehn — exakt die Zahl der Posten. Die
Notbremse, gebaut gegen ein FoodNotify im Ausnahmezustand, feuerte auf zehn Bestellungen, die
mit dem Zustand der Gegenstelle nichts zu tun hatten. Kein Zufall übrigens, dass es zehn
waren: es waren *alle*, die die Wiederbelebung hergab, und jede Zahl ≥ 10 hätte denselben
Effekt gehabt.

**Heute.** Zweifach, Gürtel und Hosenträger. Erstens zählt ein **Wiederholungsfehler nicht
mehr als „Fehler in Folge"** (`worker.ts`): ein Posten, den die Schlange schon als gescheitert
kennt (`versuche > 1` oder `wiederbelebt > 0`), beweist mit seinem nächsten Scheitern nichts
Neues über den Anbieter — dieselbe Unterscheidung, die der 403-Zweig längst traf. Ein echter
Ausfall erzeugt massenhaft **Erst**fehler und erreicht die Bremse weiterhin; der e2e-Test
prüft beide Richtungen. Zweitens weckt ein Lauf höchstens `WIEDERBELEBUNGEN_JE_LAUF` Posten
(Vorgabe 3), älteste zuerst, und `config.laden()` erzwingt, dass diese Zahl unter
`ABBRUCH_NACH_FEHLERN` liegt.

**Die Lehre.** Eine Notbremse und ein Nachschubmechanismus, die dieselbe Zahl teilen, sind
kein Zufall, der auf sich warten lässt. Und: „Fehler in Folge" ist nur dann ein Signal über
die *Gegenstelle*, wenn jeder Fehler eine *neue* Frage war.

### Ein stummer Server legte den Worker still

**Symptom.** `getUmsatzbericht:speisen` stand über zehn Minuten „in Arbeit", während der Posten
davor 614 ms gebraucht hatte.

**Ursache.** Vier ungeschützte `fetch`-Aufrufe. `fetch` wartet von sich aus **unbegrenzt**.
Besonders übel im Zusammenspiel mit der Laufsperre: der hängende Lauf hält sie, jeder folgende
wird abgewiesen, und `sync.haengende_posten_freigeben()` läuft nur beim **Start** eines Laufs —
der nie zustande kommt. Der Importer wäre dauerhaft still, ohne dass es jemand merkt.

**Heute.** `ANFRAGE_TIMEOUT_MS` (60 s) auf jedem Aufruf. Ein Abbruch ist ein wiederholbarer
Fehler, der Posten kommt mit Wiedervorlage zurück.

### Ein Verbindungsfehler beim Quittieren tötete den Lauf

**Symptom.** Nach 16 erfolgreichen Posten: `Connection terminated due to connection timeout`, Lauf
tot. Bei zwölf Tagen Backfill ein täglicher Abbruch.

**Ursache.** Geschützt war nur `laden()`. Jeder andere Datenbankzugriff — die Statusschreibungen,
`protokoll()`, sogar der Fehlerpfad selbst — konnte den ganzen Lauf beenden.

**Heute.** Vier Ebenen, jede einzeln nachgewiesen:

* `pool.ts` wiederholt **transiente** Verbindungsfehler dreimal (250/500 ms) — bewusst nur Fälle,
  in denen die Anweisung den Server nie erreicht hat. Ein Constraint-Verstoß muss durchschlagen,
  sonst wird aus einem klaren Fehler ein langsamer.
* In `inTransaktion` wird nur das **Holen** der Verbindung wiederholt, nie der Transaktionsinhalt:
  der könnte schon geschrieben haben, und ein zweiter Durchlauf machte daraus stille Dubletten.
* Jeder Posten ist einzeln gekapselt; nach `ABBRUCH_NACH_FEHLERN` (10) stoppt der Lauf bewusst.
* Auch `posten_holen` selbst darf scheitern, ohne den Lauf mitzunehmen.

Nachgewiesen durch einen Test, der dem laufenden Worker mitten im Betrieb die Verbindungen
abschießt (`pg_terminate_backend`).

### `numeric(6,2)` war für eine Quote zu schmal — und riss den Raw-Layer mit

**Symptom.** 33 Posten `getPersonalkosten` scheiterten mit `numeric field overflow`.

**Ursache.** Die Quotenspalten standen auf `numeric(6,2)`, fassen also höchstens 9.999,99. Das ist
keine Reserve, sondern eine falsche Annahme über die Kennzahl: eine Quote ist Kosten durch Umsatz,
und der Umsatz geht bei den Karteileichen im Bestand gegen null — **79 der 141 geführten Betriebe
machen überhaupt keinen Umsatz** (`befunde-datenlage.md`).

**Und beinahe wäre die Begründung selbst ein Zirkelschluss geworden.** Als Beleg stand zuerst
„höchster Wert 9.079,37" in der Migration — das war aber der höchste Wert der *überlebenden*
Zeilen, also genau der Auswahl, die nicht am Überlauf gescheitert war. Nachdem die reparierten
Posten durchgelaufen waren, lag der tatsächliche Höchstwert bei **316.576,50 %**: Enchilada
Würzburg am 15.06.2026 bei **6,05 € Umsatz**. Das 35-Fache der alten Spaltengrenze.

> Wer aus den Daten argumentiert, die den Fehler überlebt haben, misst den Fehler nicht — er
> misst seinen Filter.

**Warum das schlimmer ist, als es aussieht.** `laden()` schreibt Rohantwort und `core` in *einer*
Transaktion. Scheitert die Transformation, rollt der Raw-Layer mit zurück — die Versicherung greift
also ausgerechnet dann nicht, wenn man sie bräuchte. Der überzählige Wert ließ sich hinterher
nicht einmal mehr nachsehen.

Und der Posten geht in Wiedervorlage: nach `MAX_VERSUCHE` (4) wäre er `aufgegeben` gewesen — 33
Tage Personalkosten dauerhaft weg, ohne Alarm, nur eine Lücke. Rechtzeitig aufgefallen, alle 33
standen erst bei Versuch 1.

**Heute.** `numeric(12,2)` für alle `pek_*`, `persoog_bwa` und `eff_*`, dazu für die
betriebsindividuellen Schwellen aus derselben Antwort. Die 33 Posten wurden mit `versuche = 0`
zurückgestellt: sie sind an uns gescheitert, nicht an LINA.

> Der Raw-Layer ist die Versicherung — aber nur gegen Fehler, die *nach* dem Commit auffallen.
> Gegen einen Constraint-Verstoß in derselben Transaktion schützt er nicht.

### Ein Anmeldefehler lief in einer Schleife — direkt gegen harte Regel 6

**Der teuerste Fehler, den dieser Code machen konnte.** Gefunden am 26.07.2026 beim Bauen der
Sperrbehandlung, nicht im Betrieb — er ist nie ausgelöst worden.

**Ursache.** `client.holen()` fing `AnmeldungFehlgeschlagen` ab und gab einen *gewöhnlichen*
Fehler zurück. Der Worker verbuchte den Posten als aufgegeben und ging zum nächsten. Dort war
`session.istAngemeldet` immer noch `false`, also wurde **erneut angemeldet** — bis
`ABBRUCH_NACH_FEHLERN` (10) erreicht war. Und der stündliche Zeitplan begann von vorn.

Zehn falsche Anmeldungen in Folge, stündlich, gegen ein Konto, das sich sperren lässt — bei genau
einem Zugang, den Concept Family bewusst nicht offiziell bekommt. Regel 6 verbietet exakt das,
und der Code tat es trotzdem.

**Heute.** Ein gescheiterter Anmeldeversuch setzt `anmeldungGescheitert`; jeder weitere Aufruf im
selben Prozess gibt sofort `gesperrt` zurück, ohne das Netz anzufassen. Der Lauf endet, und die
Sperre wird mit 24 Stunden Basisdauer in `sync.zugangssperre` geschrieben — hier hilft kein
Abwarten, sondern nur ein Mensch, der sich im Browser anmeldet und nachsieht. Ein Test misst
`mock.anmeldungen === 1`.

### Eine Sperre kostete zehn Posten je Lauf

**Ursache.** HTTP 403 galt als „nicht wiederholbar", also wurde der Posten als **`aufgegeben`**
quittiert. Das ist eine Falschaussage über die Daten: mit dem Zeitraum ist nichts verkehrt, nur
mit dem Zugang. Zehn Posten pro Lauf waren so dauerhaft verloren, und der nächste Lauf eine
Stunde später schickte dieselben zehn Anfragen gegen ein System, das gerade „nein" gesagt hatte.

**Heute.** 429, 403 und HTML-Abwehrseiten sind eine eigene Ergebnisart. Der Posten bleibt offen,
sein verbrauchter Versuch wird zurückgegeben (`versuche - 1`), der Lauf endet sofort, und die
Pause steht in der **Datenbank** — sonst wäre sie beim stündlichen Neustart wieder weg.

### `istTransient` kannte die Abschiedsmeldung des Servers nicht

**Symptom.** Der Ausfalltest schlug plötzlich fehl, nachdem eine Abfrage im Lauf weiter nach vorn
gerückt war — mit `terminating connection due to administrator command`.

**Ursache.** Die Liste der wiederholbaren Fehler kannte `Connection terminated` (die Meldung des
*Treibers*), aber nicht `terminating connection due to …` (die Meldung des **Servers**, etwa nach
`pg_terminate_backend`). Aufgefallen ist das nie, weil der erste Datenbankzugriff eines Laufs
zufällig spät genug kam: der Pool hatte die tote Verbindung bis dahin selbst aussortiert.

**Heute.** `/terminating connection/i` ist mit in der Liste. Semantisch unbedenklich: wenn der
Server die Verbindung abräumt, lief die Anweisung nicht zu Ende, ein Commit kann es nicht gegeben
haben.

> Ein Test, der nur bei bestimmter Reihenfolge grün ist, hat nichts bewiesen.

### Ein `error`-Ereignis ohne Zuhörer ist in Node ein Absturz

**Ursache.** `pg.Pool` gibt `error` aus, wenn eine gerade **unbenutzte** Verbindung wegbricht —
Netzhänger, Datenbankneustart, ein `pg_terminate_backend` vom Administrator. Ohne Zuhörer beendet
das den Prozess, und zwar an einer Stelle, die mit dem gerade bearbeiteten Posten nichts zu tun hat.

**Heute.** Zuhörer auf dem Pool **und** auf der eigenen Verbindung der Laufsperre.

### Ein abgestürzter Lauf wurde als `ok` verbucht

**Ursache.** Die Zeile, die den Status auf `teilweise` hochstuft, wird beim Werfen übersprungen,
und das `finally` schrieb den Anfangswert weg. In `mart.sync_status` stand ein Lauf mit
`status = 'ok'` und `aufgaben_fehler = 1`, obwohl er an einem Datenbankfehler gestorben war.

**Heute.** `fehlgeschlagen` mit Grund.

### `workerLauf` war nur einmal je Prozess aufrufbar

**Ursache.** `pool.end()` stand im `finally` des Workers. Der zweite Aufruf lief gegen einen
geschlossenen Pool.

**Heute.** Der Pool gehört dem Prozess, nicht dem Lauf — `pool.end()` steht in `sync.ts`.

---

## 4. Werkzeugfallen

Fehler, die nicht in der Fachlichkeit liegen, sondern im Verhalten von Bun, Postgres oder
JavaScript. Alle haben echte Zeit gekostet.

### Bun expandiert `$` in der `.env` — auch in einfachen Anführungszeichen

**Symptom.** `Login 200, Probe 401`. Drei Fehlanmeldungen, bei genau einem Zugang, der sich sperren
lässt.

**Ursache.** Das Passwort enthält `$` und `#`. Bun expandiert `$name` **auch in einfachen
Anführungszeichen** und behandelt `#` als Kommentaranfang. Aus 25 Zeichen wurden stillschweigend
9, und LINA meldete völlig zu Recht „Benutzername oder Passwort ist falsch!".

Empirisch für alle vier Schreibweisen gemessen:

| Schreibweise | ankommende Länge |
|---|---|
| unquotiert | 8 |
| quotiert | 16 |
| unquotiert, `\$` maskiert | 17 |
| **quotiert UND `\$` maskiert** | **25 — richtig** |

**Heute.** `konfigZumLoggen()` meldet die **Länge** des Passworts (nie den Wert). Eine Länge, die
nicht zum tatsächlichen Passwort passt, zeigt das Problem sofort.

### Komma-Join bindet schwächer als `LEFT JOIN`

**Symptom.** `ERROR: invalid reference to FROM-clause entry for table "r"` in sechs
Dashboard-Karten gleichzeitig, nachdem eine gemeinsame CTE ergänzt wurde.

**Ursache.** Bei

```sql
FROM mart.round_table_monat r, gewaehlt g
LEFT JOIN ampel.beschriftung a ON a.status = r.gesamt
```

gehört das `LEFT JOIN` zu `gewaehlt`, nicht zur ganzen Liste davor — `r` ist in der
`ON`-Klausel unsichtbar. Der Komma-Join bindet schwächer als jeder explizite Join.

**Heute.** Alle Karten benutzen `CROSS JOIN gewaehlt g`; das bindet gleich stark. Der Fehler
ist laut, nicht still — er kostet trotzdem Zeit, weil die Meldung auf die falsche Stelle
zeigt.

### `percentile_cont` liefert `double precision`

**Symptom.** `ERROR: function round(double precision, integer) does not exist`.

**Ursache.** Postgres kennt `round(numeric, int)`, aber nicht `round(double, int)`.
`percentile_cont` gibt `double precision` zurück — anders als `avg` über `numeric`.

**Heute.** Vor jedem `round()` ein `::numeric`. Betrifft jeden Median in `mart`.

### Metabase nimmt überlappende Kacheln klaglos an

**Symptom.** Im Browser überlagerten sich Dashboard-Kacheln, Texte waren abgeschnitten. Die
API hatte jede einzelne Anfrage mit `200` quittiert.

**Ursache.** Von Hand gepflegte `y`-Koordinaten. Sie halten genau bis zur ersten
Höhenänderung weiter oben; danach schiebt sich alles darunter ineinander. Metabase prüft das
nicht.

**Warum das schlimmer ist als es aussieht.** Der Fehler erscheint als Darstellungsproblem,
nicht als falsche Definition — man sucht ihn im CSS statt in den Zahlen.

**Heute.** `metabase/layout.ts` rechnet die Positionen aus Reihen; `dashboards.ts` enthält
keine Koordinaten mehr. `uebernehmen.ts` bricht ab, wenn zwei Kacheln überlappen, eine über
das Raster hinausragt oder unter ihr Mindestmaß fällt. Die Prüfung fand beim ersten Lauf
sofort eine echte Überlappung.

### `Number(null)` ist `0` und damit endlich

**Symptom.** Ein Satz ohne ID wäre als „Betrieb 0" durchgerutscht und hätte den Namen eines echten
Betriebs beansprucht. Gefunden vom eigenen Test.

**Heute.** Geprüft wird auf `> 0`, nicht auf `Number.isFinite`. LINAs Betriebs-IDs beginnen bei 1
(beobachtet: 1 bis 5891).

### `ON CONFLICT DO UPDATE cannot affect row a second time`

**Ursache.** `wawi:inventory` lieferte 11 Zeilen für 4 Tage — mehrere Einträge je Kalendertag.
Postgres verbietet, dieselbe Zeile in **einer** Anweisung zweimal zu treffen.

**Heute.** Die Transformation dedupliziert je Tag („bearbeitbar, wenn irgendeiner es ist").

### Enum-Cast in einer `VALUES`-Liste

**Ursache.** In einem `VALUES` ohne explizite Typen hält Postgres die Parameter für `text` und
findet den Enum-Typ nicht.

**Heute.** `unnest($1::text[], $2::int[], …)` mit typisierten Arrays. Dasselbe Muster löst
nebenbei die Blockaufteilung.

### `pg` parst `DATE` in Ortszeit

**Ursache.** Ohne Eingriff baut `pg` aus `DATE` ein `Date`-Objekt in **Ortszeit**. Läuft der
Container westlich von UTC, kippt der Geschäftstag um einen Tag zurück.

**Heute.** Der Parser für OID 1082 ist in `src/db/pool.ts` abgeschaltet — `DATE` kommt als
`'YYYY-MM-DD'`-Text.

### Ein Test, der zu prüfen schien und nichts prüfte

**Ursache.** Die Datenminimierungs-Prüfung suchte heikle Feldnamen als **Teilzeichenkette**.
`"tel"` steckt in `"mindestbestellwert"` — der Test war grün, weil er falsch fragte.

**Heute.** Verglichen werden JSON-Schlüsselmengen, nicht Teilzeichenketten.

---

## 5. Im Betrieb selbst verursacht

### Die Produktivdatenbank wurde durch einen Testlauf geleert

**Was passiert ist.** `TEST_DATABASE_URL` zeigte auf `lina`. Der Ende-zu-Ende-Test macht
`TRUNCATE` über `core`, `raw` und `sync` — ein einziger Lauf kostete die Daten des ersten echten
LINA-Imports.

**Heute.** Zwei Notbremsen in `src/sync/e2e.test.ts`:

1. `TEST_DATABASE_URL` darf nicht gleich `DATABASE_URL` sein.
2. Die wichtigere: geprüft wird, wohin der Worker **tatsächlich** schreibt. `bun test` teilt die
   Modulregistrierung über Testdateien hinweg, `config` wird **einmal** geladen und friert die
   Umgebung der zuerst gelaufenen Datei ein. Im Gesamtlauf ist das die `.env` — dann trunkiert der
   Test die Testdatenbank, während der Worker in die Produktivdatenbank schreibt. Der Namensvergleich
   aus (1) greift dabei nicht, weil die URLs ja verschieden sind.

### Die Laufsperre verklemmte den Pool

**Ursache.** Die Advisory-Sperre lag auf einer **gepoolten** Verbindung. `pool.end()` wartet auf
ausgecheckte Verbindungen — der Testlauf lief in sein 60-Sekunden-Zeitlimit.

**Heute.** Eine eigene `pg.Client`-Verbindung, nicht aus dem Pool.

### Ein gesunder Lauf sah aus wie ein hängender

**Symptom.** Ein völlig intakter Lauf wurde für tot gehalten und abgebrochen. Dass er die ganze
Zeit gearbeitet hatte, zeigte erst ein Neustart mit `LOG_LEVEL=debug`.

**Ursache.** Erfolge gingen nach `debug`, und zwischen zwei Posten liegen 20 bis 40 Sekunden. Auf
`info` war ein Backfill stundenlang vollkommen still.

**Heute.** Eine Fortschrittszeile mit Position, offener Schlange und geschätzter Restdauer.
`FORTSCHRITT_ALLE`: am Terminal jede, im Container jede fünfzigste. Details in `importer.md`.

> Ein Betriebszustand, den man nur durch Neustart feststellen kann, ist keiner.

### Das Tagesbudget hat nie gebremst

**Symptom.** Keins — und das ist der Punkt. `TAGESBUDGET` ist als Notfallnetz gedacht, für den
Fall, dass ein Fehler das Tempo aushebelt. Es hat nie ausgelöst, weil es nie auslösen *konnte*.

**Ursache.** Der Zähler `heuteVerbraucht` lag im Arbeitsspeicher des Prozesses. Jeder Lauf ist
aber ein frisch startender Prozess (`docker exec … bun run sync`, stündlich per Zeitplan) — der
Zähler begann also stündlich wieder bei null. Bei 20–40 s Takt fiel das nicht auf: der Takt selbst
hält bei rund 2.880 Aufrufen am Tag, die Grenze von 3.000 wurde ohnehin nie erreicht. Die Bremse
war wirkungslos, solange sie nicht gebraucht wurde.

**Aufgefallen** beim Senken des Takts auf 5–12 s für den Backfill. Genau dann ist das Budget die
einzige Grenze, die überhaupt noch bliebe — und genau dann hätte es versagt.

**Heute.** `LinaClient.budgetLaden()` zählt beim Laufstart die heutigen Zeilen aus
`sync.aufgabe`. Damit gilt das Budget laufübergreifend und übersteht einen Neustart.

> Ein Sicherheitsnetz, das nie ausgelöst hat, ist nicht bewiesen — es ist ungeprüft.

### `core` war mit 84 Partitionen zugestellt

**Symptom.** 110 Tabellen in `core`, davon 84 namens `artikelverkauf_tag_2023_07`. In Postico
lästig, in Metabase unbenutzbar.

**Ursache.** Postgres legt Partitionskinder standardmäßig neben die Elterntabelle.

**Heute.** Alle Kinder liegen im Schema `part`, die Elterntabellen bleiben in `core` und `raw`.
Drei Tests halten das fest, weil es bei der nächsten Änderung an `partition_anlegen()` lautlos
kaputtginge.

---

## Was diese Liste über das Projekt sagt

Drei Muster, die sich durchziehen:

1. **Der partielle Index hat dreimal zugeschlagen.** Nicht weil er falsch wäre, sondern weil
   „blockiert Duplikate" und „blockiert *offene* Duplikate" beim Lesen gleich aussehen.
2. **Ein Kommentar ist kein Beweis.** Zweimal behauptete ein Kommentar das Gegenteil dessen, was
   der Code tat — beide Male hat erst eine Messung es aufgedeckt. Deshalb steht in diesem Projekt
   an vielen Stellen „nachgemessen am …" statt „sollte".
3. **Die Attrappe kann nicht alles.** Vier der schwersten Fehler (BWA-Brücke, ungebuchte Monate,
   Euro/Prozent, die leeren letzten Tage) brauchen genau die Konstellation, die nur echte Daten
   liefern. Nach jeder Schemaänderung gehört ein Blick in `mart.pruefung_uebersicht` und
   `mart.betrieb_ohne_lina_id` dazu.

---

## Freitextfilter statt Auswahlliste — der lautlose Leerbefund

**Symptom.** Der Filter „Betrieb" auf allen Dashboards war ein Freitextfeld.

**Warum das schlimmer ist als es klingt.** Ein Tippfehler oder eine abweichende
Schreibweise — „Enchilada Bremen" gegen „Enchilada Bremen GmbH" — führt nicht zu einer
Fehlermeldung, sondern zu einem **vollständig aufgebauten, leeren Dashboard**. Das ist optisch
nicht davon zu unterscheiden, dass dieser Betrieb kein Geschäft macht. Und da 79 der 141
Betriebe tatsächlich dauerhaft 0 € melden, ist der Leerbefund hier sogar plausibel.

**Erster, wirkungsloser Versuch.** `values_source_config` mit `value_field` auf die Feld-ID
von `mart.betrieb.betrieb` — im Browser nachgemessen: unverändert ein Freitextfeld. Grund:
die Karten sind natives SQL, ihre Filter hängen an einer *Variablen* statt an einer Spalte,
und ein Feld-Dropdown bietet Metabase nur an, wo es die Spalte kennt.

**Lösung.** `values_source_type: 'static-list'` mit den beim Übernehmen aus der Datenbank
gelesenen Werten. Nachgewiesen: 141 Einträge, alphabetisch, als Auswahlliste im Browser.

**Regel.** Ein Textfilter ohne hinterlegte Auswahlliste ist ein Fehler, keine Vereinfachung.

---

## Zwei Zeitfilter, die verschiedene Teile derselben Seite bewegen

**Symptom.** Auf *Warenwirtschaft* standen „Monat" und „Zeitraum" nebeneinander.

**Befund.** Sie waren nicht redundant, sondern **schlimmer**: der Zeitraum wirkte auf zwei
Karten, der Monat auf genau eine, und zwei weitere Karten lasen keinen von beiden. Wer den
Monat umstellte, sah drei von fünf Karten unverändert stehenbleiben — ohne Hinweis, warum.

**Lösung.** Eine Zeitangabe je Seite. Da der Deckungsbeitrag nur je Monat vorliegt, nimmt er
jetzt alle Monate, die der gewählte Zeitraum berührt; dass ein halber Monat ganz zählt, steht
im Kopftext.

**Prüfung, die das findet.** Karten-Variablen — einschließlich der aus `gemeinsam.ts`
geerbten, sonst meldet die Prüfung `monat` überall fälschlich als tot — gegen die Filterliste
des Dashboards halten.

---

## Division durch null bei einer Marke ohne Umsatz

**Symptom.** *Wochenprofil je Marke* scheiterte mit `ERROR: division by zero`.

**Ursache.** Der Wochenanteil wird als `umsatz / sum(umsatz) OVER (PARTITION BY konzept)`
gerechnet. Eine Marke, deren Betriebe durchgehend 0 € melden, hat eine Wochensumme von 0.

**Lösung.** `nullif(…, 0)` — die Marke erscheint ohne Linie, statt die ganze Karte scheitern
zu lassen.

**Warum das hier lauert.** Die 79 umsatzlosen Betriebe sind kein Sonderfall, sondern über die
Hälfte des Bestands. Jede Division durch eine Umsatzsumme braucht einen Schutz. Die übrigen
drei Stellen im Kartenbestand waren bereits über `HAVING sum(...) > 0` bzw. `CASE WHEN > 0`
abgesichert; nachgeprüft am 26.07.2026.

---

## JSONB doppelt kodiert — der Merker, der immer NULL war

**Symptom.** `sync.merker.wert` enthielt `"{\"anzahl_betriebe\":141}"` statt
`{"anzahl_betriebe": 141}`. `wert->>'anzahl_betriebe'` lieferte NULL.

**Ursache.** `${JSON.stringify(objekt)}::jsonb` — der Treiber reicht den JSON-String als
**String-Literal** weiter, und `::jsonb` macht daraus einen JSON-String statt eines Objekts.
Syntaktisch gültiges JSONB, nur eine Ebene zu tief.

**Warum das gefährlich ist.** Nichts schlägt fehl. Das `INSERT` läuft, der Wert steht da und
sieht in `psql` fast richtig aus. Erst der Lesezugriff liefert NULL — und die Prüfung in
`/status` hätte daraufhin **für immer** „noch nie abgeglichen" gemeldet, also genau die
Beruhigung ausgegeben, gegen die sie gebaut wurde.

**Lösung.** `jsonb_build_object('anzahl_betriebe', $1::int)` — die Struktur entsteht in
Postgres, nicht im JavaScript.

**Regel.** JSONB aus dem Code nie über `JSON.stringify` + Cast schreiben. Entweder
`jsonb_build_object` oder den Wert als typisierte Spalte führen. Und: **jede Prüfung, die
einen Wert liest, einmal gegen einen echten Datensatz gegenprüfen** — hier fiel es nur auf,
weil der Merker nach dem Schreiben nochmals gelesen wurde.

---

## Nachtrag zum Überlauf der Personalquoten: die Warnung stand im falschen Fenster

**Anlass.** Das neue Import-Dashboard zeigte am 26.07.2026 „33 × numeric field overflow bei
`getPersonalkosten`". Nachgegangen — und der Befund ist ein doppelter.

**Der Überlauf selbst war bereits behoben.** Migration `0010` hat die Quotenspalten von
`numeric(6,2)` auf `numeric(12,2)` geweitet, `0012` den Beleg dazu korrigiert. Zeitlich
nachgemessen:

| | |
|---|---|
| letzter Überlauf-Fehler | 26.07.2026 **16:46** |
| Migration 0010 angewendet | 26.07.2026 **17:22** |

36 Minuten nach dem letzten Fehler. Seither keiner mehr. Von den 33 betroffenen Tagen sind
**32 inzwischen geladen**, der 33. (15.07.2026) steht mit 0 Versuchen in der Warteschlange und
kommt beim nächsten Lauf. Nichts ist verloren gegangen.

**Bestätigt: 20 Zeilen tragen heute Werte, die die alte Spalte abgewiesen hätte**, Höchstwert
316.576,50 % — Enchilada Würzburg am 15.06.2026 bei **6,05 € Tagesumsatz**. Genau der Fall, den
`0010` vorhergesagt hatte.

**Der eigentliche Befund war der zweite.** `0012` hat die Warnung über die Größenordnung als
Kommentar an `core.personalkosten` geschrieben — mit der ausdrücklichen Begründung, dass
Metabase Tabellenkommentare als Beschreibung anzeigt und wer dort mittelt, die Warnung sehen
soll.

Nur ist `core` seit demselben Tag **vollständig ausgeblendet**. Sichtbar in Metabase ist
`mart.personalkosten`, und deren Kommentar erklärte sorgfältig, dass man nicht über Zeiträume
summieren darf — sagte aber nichts über die Größenordnung. Die Warnung existierte, sie stand
nur dort, wo sie niemand liest.

**Wie groß der Unterschied ist**, über alle Tageswerte mit Umsatz gemessen:

| Rechenweg | Ergebnis |
|---|---|
| Mittelwert ungefiltert | **610,7 %** |
| Median | **383,4 %** |
| Mittelwert bei `pek_gesamt <= 200` | **113,0 %** |

Bemerkenswert: **selbst der Median ist unbrauchbar.** Der übliche Rat „nimm den Median statt
des Mittelwerts" reicht hier nicht, weil über die Hälfte der geführten Betriebe keinen
nennenswerten Umsatz macht — der mittlere Wert liegt dann selbst schon im Unsinn. Es braucht
zusätzlich einen Umsatzfilter.

**Behoben** mit `0020_mart_personalkosten_warnung.sql`: die Warnung steht jetzt am Kommentar
der Sicht, die Metabase tatsächlich zeigt, samt der drei Zahlen oben.

**Regel.** Ein Kommentar, der eine Falle erklärt, gehört an das Objekt, das der Lesende
**sieht** — nicht an das, aus dem die Daten stammen. Nach jeder Änderung an der Sichtbarkeit
prüfen, ob eine Warnung dadurch unsichtbar geworden ist.

---

## Der Backfill lief endpunktweise — ein Abbruch hätte alles wertlos gemacht

**27.07.2026.** Frage von Eugene: „Wie weit ist er schon gekommen?" Die Antwort war
unangenehm:

| Endpunkt | erledigt | reicht zurück bis |
|---|---|---|
| `getUmsatzbericht` | 3.123 | **2018** — fertig |
| `getUmsatzbericht:speisen` | 969 | 2023-12 |
| sechs weitere | je ~205 | **nur 2026** |

Ein Endpunkt war acht Jahre weit, sechs andere kamen über das laufende Jahr nicht hinaus.

**Ursache.** `sync.posten_holen()` sortierte `ORDER BY prioritaet, faellig_ab, posten_id`.
Innerhalb einer Priorität entschied damit die **Einreihungsreihenfolge** — und eingereiht
wurde endpunktweise. Der erste Endpunkt lief komplett durch, bevor der zweite anfing.

**Warum das ein Risiko war und nicht nur unschön.** Es gibt genau einen Zugang, und eine
Sperre wäre nicht rückgängig zu machen. Bei einem Abbruch — Sperre, Vertragsende,
Abschaltung — wäre der Bestand ein vollständiger Endpunkt neben sieben leeren gewesen.
Damit lässt sich **kein einziger Monatsbericht rechnen**: der Round Table braucht Umsatz
UND Personal UND Ware. Acht Jahre Umsatzdaten ohne Personaldaten sind für den Zweck des
Projekts genau so wertlos wie gar keine Daten.

**Behoben** mit `0021_historie_datumsweise.sql`: `ORDER BY prioritaet, zeitraum_von DESC,
endpunkt, posten_id`. Alle Endpunkte arbeiten denselben Tag ab, bevor einer den nächsten
anfängt. `faellig_ab` bleibt als Filter für die Wiedervorlage, fällt aber als Sortierschlüssel
weg. Der Index wurde mitgezogen — sonst hätte Postgres die gesamte offene Warteschlange
sortiert.

Die Menge der Aufrufe ändert sich dadurch **nicht**. Nur ihre Reihenfolge.

**Sichtbar gemacht** in `mart.historie_stand`: je Endpunkt, wie weit er zurückreicht und wie
viele Tage er hinter dem tiefsten liegt. Ohne diese Sicht war die Schieflage nur mit einer
von Hand geschriebenen Abfrage zu sehen — und deshalb wochenlang niemandem aufgefallen.

**Regel.** Bei einem Backfill, der Wochen läuft und jederzeit enden kann, ist die Reihenfolge
eine fachliche Entscheidung, keine technische. Frage dabei immer: *Was ist da, wenn es morgen
aufhört?* Tiefe verlieren ist verschmerzbar, Breite verlieren nicht.

---

## Drei Milliarden Gäste — und beinahe ein `bigint`, das sie geschluckt hätte

**27.07.2026.** Vier Tage im Oktober 2018 scheiterten reproduzierbar:

```
2018-10-10   value "3010725105" is out of range for type integer
2018-10-12   value "3303587892" ...
2018-10-13   value "3875603054" ...
2018-10-14   value "3648014052" ...
```

**Die erste Diagnose war falsch, und zwar auf die gefährliche Art.** Sie lautete: die Werte
liegen knapp über 2^31, sehen nach IDs aus, die Spalte ist zu schmal — dieselbe Klasse wie
`numeric(6,2)` bei den Personalkosten, also eine Migration auf `bigint`.

Nachgesehen: die Werte landen in `rechnungen` und `gaeste`, gespeist aus LINAs `bills` und
`guests`. Das sind **Anzahlen**. Ein Betrieb hat an einem Tag keine drei Milliarden Gäste.

Die Werte liegen alle zwischen 3,0 und 3,9 Milliarden — im oberen Bereich von uint32, also im
Muster einer ID. Was LINA dort schickt, ist keine Anzahl, sondern Datenmüll.

**Warum `bigint` der schlechteste denkbare Fix gewesen wäre.** Der Wert hätte danach gepasst,
wäre als Gästezahl in `core.umsatzbericht_tag` gelandet und hätte jeden Durchschnitt in `mart`
über den Haufen geworfen — still, und rückwirkend kaum noch erkennbar. Die zu schmale Spalte
war nicht das Problem. Sie war der einzige Grund, warum es überhaupt aufgefallen ist.

**Behoben** im Transform: `anzahl()` nimmt nur ganze Zahlen von 0 bis 2.147.483.647. Alles
andere wird `null`, der verworfene Wert wandert nach `sync.schema_abweichung`. Der Umsatz des
Tages bleibt erhalten — ein kaputtes Feld kostet nicht den ganzen Tag.

**Regel.** Ein Datentyp-Überlauf ist eine Frage, keine Antwort. Sie lautet nicht „wie mache ich
die Spalte breiter", sondern **„kann dieser Wert überhaupt das sein, was die Spalte behauptet?"**
Bei `numeric(6,2)` und den Personalkosten war die Antwort ja — 316.576 % sind bei 6,05 €
Tagesumsatz rechnerisch korrekt. Hier ist sie nein. Dieselbe Fehlermeldung, entgegengesetzte
Reparatur.

---

## Filter, die oben stehen und nichts tun

**Symptom, vom Nutzer gemeldet (27.07.2026).** „Der Drill-Down vom Round Table funktioniert
nicht. Ebenso scheint der Markenfilter dort nicht zu funktionieren."

**Befund, weit größer als die Meldung.** Nachgemessen über alle 18 Dashboards:

| | |
|---|---|
| Dashboards mit Drill-Down | **5 von 18** — die gesamte Round-Table-Sammlung und alle Fachseiten hatten keinen |
| Filter, die nur teilweise wirkten | **21 Fälle** |
| Schlimmster Fall | *Round Table — Übersicht*, Markenfilter: **10 von 11 Karten** lasen ihn nicht |

**Warum das die gefährlichste Fehlerklasse dieses Systems ist.** Ein Filter, der nichts tut,
meldet sich nicht. Er steht oben, lässt sich bedienen, die Seite lädt neu — und zeigt dieselben
Zahlen. Wer „Aposto" wählt und **9 rote Betriebe** abliest, hält das für die Zahl dieser Marke.
Tatsächlich stand dort vorher **70** — die Zahl aller 141 Betriebe. Nichts daran sieht falsch
aus.

Gegenprobe nach der Reparatur, gegen die Datenbank gehalten:

| | rot | ohne Urteil | Betriebe |
|---|---|---|---|
| alle Marken | 70 | 64 | 141 |
| nur Aposto | **9** | **2** | **11** |

**Zwei Ursachen.**

1. **Namensspaltung.** Das Round-Table-Dashboard führte den Filter als `konzept`, die Karten
   lasen `marke`. Zwei Namen für dieselbe Sache — der Filter fand nie einen Abnehmer.
   Vereinheitlicht auf `marke`.
2. **Nie vollständig verdrahtet.** Bei den übrigen Karten fehlte schlicht die
   `[[AND … = {{…}}]]`-Klausel. Sie liefen korrekt, nur eben ungefiltert.

**Behoben:** 30 SQL-Klauseln ergänzt, 15 Drill-Down-Klicks gesetzt (Round Table, Trend,
Ursachen, Regelwerk, Umsatz, Struktur, Personal, BWA, Portfolio, Muster).

### Die eigentliche Lehre: zwei Prüfungen im Provisionieren

Beide Fehler waren **statisch erkennbar** — es hätte nie ein Nutzer melden müssen. Deshalb
scheitert `uebernehmen.ts` jetzt, bevor irgendetwas angelegt wird:

**Filterprüfung.** Für jedes Dashboard: liest jede Karte jeden Filter?
- *tot* — keine einzige Karte liest ihn
- *taub* — nur ein Teil liest ihn. **Das ist schlimmer als tot**, weil die Seite halb antwortet
  und dadurch funktionierend aussieht.

**Klickprüfung.** Führt jeder Drill-Down zu einem Dashboard, das den übergebenen Parameter
kennt? Ein Klick auf ein Ziel ohne passenden Filter öffnet die Seite **ungefiltert** — man
landet auf ③ Betrieb und sieht irgendeinen Betrieb, meist den zuletzt gewählten.

**Ausnahmen werden begründet, nicht geduldet.** `FILTER_AUSNAHME` in `uebernehmen.ts` nennt je
Karte und Filter den fachlichen Grund — etwa: eine Verlaufskurve darf keinen Stichmonat haben,
sonst bleibt ein Punkt übrig. Wer eine Karte ergänzt, die einen Filter ignoriert, muss diese
Entscheidung hinschreiben.

**Regel.** Ein Filter am Dashboard ist ein Versprechen. Wird es nur von der Hälfte der Karten
eingelöst, ist das kein halber Erfolg, sondern eine falsche Auskunft.

## Die Punktkarte kann nicht nach Ampel färben — nachgemessen, nicht vermutet

**Symptom.** Gemeldet am 27.07.2026: „Die Marker sind alle blau, da sollten ja die Ampeln hin."

**Was gemessen wurde.** Metabase v0.63.1.6 kennt für `map.type: pin` genau drei
Ausprägungen von `map.pin_type` — abgelesen am Auswahlfeld der Oberfläche:
`tiles`, `markers`, `grid`. Keine davon nimmt eine Farbdimension entgegen.

- **`markers`** zeichnet jeden Punkt als `<img src="app/assets/img/pin.png">` — eine
  statische PNG-Datei. 48 Marker, 48-mal dasselbe Bild. Es gibt nichts einzufärben.
- **`tiles`** rendert serverseitig. Die ausgelieferten Kacheln wurden Pixel für Pixel
  ausgezählt: **zwei Farben**, weiß für den Rand und `rgb(76,157,230)` für alle Punkte.
  Ebenfalls keine Dimension.
- **`grid`** verdichtet zu Flächen und verliert den einzelnen Standort.

**Nebenbefund.** `map.metric_column` stand auf der Karte gesetzt, wirkte aber nie: das Feld
ist ausgeblendet, solange `pin_type` nicht `heat` oder `grid` ist. Eine Einstellung, die
gespeichert wird und nichts tut — dieselbe Sorte Falle wie `table.column_formatting` auf
Zahlkacheln und `parameterMapping` mit `source: null`.

**Regel.** Bei Metabase-Visualisierungseinstellungen gilt: gespeichert heißt nicht gewirkt.
Was nicht im Browser nachgemessen ist, ist nicht belegt. Die drei bisher gefundenen Fälle
haben alle klaglos angenommen und stillschweigend ignoriert.

## 37 Betriebe mit Umsatz fehlen auf der Karte

**Symptom.** Gemeldet am 27.07.2026: „Lehners in Karlsruhe fehlt. Aposto, Enchilada und
Wilma Wunder sind da."

**Ursache.** Kein Kartenfehler. `manual.betrieb_standort` hat 48 Zeilen, alle mit
Koordinaten — sie stammen aus dem Yext-Abgleich. Wer keinen Yext-Eintrag hat, hat auch
keine Adresse, und Lehners Karlsruhe ist so ein Fall.

**Warum das mehr ist als eine Lücke.** Von den 93 Betrieben ohne Koordinaten machen **37
Umsatz**. Die Marke „Deutsche Konzepte" ist praktisch vollständig unsichtbar, obwohl sie die
umsatzstärksten Betriebe der Gruppe stellt — Wirtshaus am Schlossplatz (61 Mio. €), Alter
Kranen (23 Mio. €), Lehners Heilbronn (22 Mio. €), Lehners Karlsruhe (22 Mio. €).

**Warum das gefährlich ist.** Die Karte zeigt 48 Punkte und sieht vollständig aus. Wer die
räumliche Verteilung der Gruppe daraus abliest, liest die Verteilung der Yext-Kunden ab.
Deshalb steht die Liste `mart.standort_fehlend` unter der Karte und nicht in einem Anhang.

## Klick auf einen Balken führte zu „We're experiencing server issues"

**Symptom.** Gemeldet am 27.07.2026: ein Klick auf die Balken des Round Table landete auf
`/question/46-ampeln-nach-bereich?monat=2026-05&marke=Enchilada` und zeigte dort statt eines
Diagramms die Meldung „We're experiencing server issues. Try refreshing the page after waiting
a minute or two."

**Warum die Meldung in die Irre führt.** Sie liest sich wie ein überlasteter Server und legt
nahe, es später nochmal zu versuchen. Der Server war in Ordnung; dieselbe Karte lief auf dem
Dashboard einwandfrei. Was tatsächlich zurückkam, stand nur im Netzwerkprotokoll:

> `Invalid parameter value type :date/month-year for parameter "monat" with widget type :date.
> Parameter value must be one of: :category, :date, :date/single`

**Ursache.** Eine Variable in nativem SQL ist für Metabase vom Typ `date` — feiner geht es
nicht. Die Karte meldete ihren Parameter aber als `date/month-year`, weil dort derselbe Typ
stand wie beim Dashboardfilter.

Auf einem **Dashboard** fällt das nie auf: dort gleicht Metabase Filter und Karte ab. Wird die
Karte **allein** ausgeführt — und genau das tut jeder Klick auf einen Balken —, prüft Metabase
streng und lehnt ab.

**Nachgemessen**, indem alle vier Varianten gegen dieselbe Karte geschickt wurden:

| Typ im Aufruf | Antwort |
|---|---|
| `date/single` | 202, 6 Zeilen |
| `date` | 202, 6 Zeilen |
| `category` | 202, 6 Zeilen |
| `date/month-year` | **500** |

**Behoben.** `kartenParameterTyp()` in `uebernehmen.ts` bildet Datumstypen auf das ab, was
Metabase durchlässt. Feldfilter (`dimension`) sind ausgenommen — sie hängen an einer echten
Spalte statt an einer Variablen und vertragen `date/range`; auch das nachgemessen (202, 50
Zeilen). Das Bedienfeld bleibt unverändert, weil dafür `widget-type` am template-tag zuständig
ist und dort weiterhin `date/month-year` steht.

**Betroffen waren 50 der 120 Karten** — praktisch jede mit Monatsfilter. Der Fehler war die
ganze Zeit da und fiel nur nicht auf, weil Karten fast immer über ein Dashboard geöffnet werden.

**Regel.** Was auf dem Dashboard läuft, muss auch allein laufen. Jeder Drill-Down auf eine
Diagrammfläche öffnet die Karte einzeln, und dieser Weg wird beim Bauen nie getestet.

## Ein Klick auf ein Balkensegment kann die Farbe nur mitgeben, wenn sie ein Wert ist

**Symptom.** Gemeldet am 27.07.2026: „Wenn ich bei Ampeln nach Bereich auf Umsatz grün klicke,
möchte ich alle Filialen sehen, in denen der Umsatz grün ist — nicht die Balken nochmals in groß."

**Erster Versuch, und warum er zur Hälfte scheiterte.** Der Klick gab den Bereich mit
(`bereich=Umsatz`), die Farbe blieb leer (`ampel=`). Man landete auf allen 22 Umsatzzeilen
statt auf den 4 grünen — und die Liste begann mit den roten.

**Ursache: die Form der Abfrage.** Die Karte stand in der **Breitform**:

```sql
SELECT bereich_name AS "Bereich",
       count(*) FILTER (WHERE ampel = 'rot')   AS "Rot",
       count(*) FILTER (WHERE ampel = 'gruen') AS "Grün", ...
```

Damit ist die Ampel ein **Spaltenname**, kein Wert. Metabase kann beim Klick nur den Inhalt
einer Spalte weitergeben, nicht ihren Namen — die Farbe des angeklickten Segments ist für die
Übergabe schlicht nicht vorhanden. Nachgeprüft an der gespeicherten `result_metadata`: die
Karte kennt die Spalten `Bereich, Rot, Orange, Grün, Keine Daten`, und keine davon enthält
„grün" als Wert.

**Behoben durch die Langform** — eine Zeile je Bereich UND Ampel:

```sql
SELECT bereich_name              AS "Bereich",
       coalesce(b.bezeichnung, 'Keine Daten') AS "Bewertung",
       count(*)                  AS "Betriebe",
       coalesce(a.ampel, 'ohne') AS "Ampelwert"   -- technischer Wert für den Klick
```

Das Diagramm sieht unverändert aus (`graph.dimensions: ['Bereich', 'Bewertung']` stapelt
genauso), aber jetzt trägt jede Zeile beide Angaben. Der Klick gibt `bereich=Umsatz` **und**
`ampel=gruen` weiter.

**Zwei Spalten für dasselbe, mit Absicht.** „Bewertung" trägt die lesbare Beschriftung für die
Legende, „Ampelwert" den technischen Wert (`rot`, `gruen`, `ohne`) für den Filter. Die
Zielseite filtert auf `gruen`, nicht auf `🟢 Grün`.

**Betroffen und umgestellt:** `rt_treiber`, `dd_filialen_metrikvergleich`, `rt_historie`.

**Die Zielkarte fehlte ganz.** Ein Balkensegment meint eine EINZELAMPEL, die große
Filialtabelle filtert aber auf die GESAMTAMPEL — und das sind verschiedene Mengen, weil die
Gesamtampel ein Oder über alle sechs Bereiche ist. Wer das verwechselt, landet bei 43 statt 19
Betrieben. Deshalb `dd_filialen_bereich` auf `mart.ampel_bereich`, die je Betrieb und Bereich
eine Zeile führt — genau die Körnung eines Segments.

**Regel.** Was ein Klick weitergeben soll, muss als **Wert** in einer Spalte stehen. Eine
Kennzahl, die zur Spaltenüberschrift geworden ist, lässt sich nicht mehr filtern.

## Relative Datumsvorgaben wirken bei SQL-Variablen nicht

**Anlass.** Gewünscht am 27.07.2026: „standardmäßig soll der letzte Monat ausgewählt sein".

**Der naheliegende Weg — und warum er falsch ist.** Metabase kennt relative Vorgaben wie
`thismonth` oder `past1months`. Gesetzt, gespeichert, Status 200. Im Browser meldeten daraufhin
**alle 15 Kacheln** „There was a problem displaying this chart".

Nachgemessen an einer einzelnen Karte:

| Wert im Aufruf | Antwort |
|---|---|
| `2026-07` | 202, 16 Zeilen |
| `thismonth` | **500** — `Text 'thismonth' could not be parsed, unparsed text found at index 1` |

Der Grund ist derselbe wie beim Parametertyp weiter oben: Eine Variable in nativem SQL bekommt
den Wert **unverändert** eingesetzt, und `'thismonth'::date` ist kein gültiges Datum. Relative
Vorgaben funktionieren nur bei Feldfiltern, die an einer echten Spalte hängen und deren Klausel
Metabase selbst baut.

**Gelöst über einen berechneten festen Wert.** Der voreingestellte Monat wird beim
Provisionieren aus `mart.round_table_monat` gelesen — der jüngste Monat mit einem Urteil — und
als `default` eingetragen. Ein fester Wert veraltet am Monatsersten, deshalb setzt
`src/sync/auswahllisten.ts` ihn nach **jedem Import** neu. Was von selbst aktuell bleibt, kann
nicht vergessen werden.

**Warum überhaupt eine Vorgabe.** Ohne sie zeigte das Dashboard trotzdem Zahlen: `MONAT_CTE`
fällt auf denselben Monat zurück. Richtig gerechnet, aber unsichtbar — der Filter stand leer,
und niemand konnte sehen, welcher Monat da beantwortet wird.

**Nebenbei aufgeräumt.** Metabases mitgeliefertes Beispiel-Dashboard „E-commerce Insights"
(Sammlung „Examples", erfundene Verkaufszahlen) wird jetzt mitarchiviert. Es belegt die
Dashboard-ID 1 — deshalb heißt der Round Table `/dashboard/2-round-table` und nicht `1-`. Die
Nummer ist Metabases Datenbank-ID, kein Titel; sie wird nie neu vergeben und lässt sich ohne
Neuaufsetzen der Metabase-Datenbank nicht ändern.

## Eine Vorgabe für alle Seiten leerte die EBIT-Karte

**Symptom.** Gemeldet am 27.07.2026: „Warum ist EBIT je Betrieb auf dem BWA-Dashboard leer?"
Die URL zeigte es: `/dashboard/10-bwa-kennzahlen-und-buchungsstand?betrieb=Aposto+Augsburg&monat=2026-07`.

**Ursache — selbst verursacht, eine Stunde zuvor.** Der neu eingeführte Vorgabemonat setzte
überall denselben Wert: den jüngsten Monat mit einem Round-Table-Urteil, also Juli 2026. Für
Juli hat der Steuerberater aber **noch nichts gebucht** — 0 von 131 EBIT-Zeilen.

Der Kommentar an `MONAT_CTE_BWA` beschreibt genau diesen Fall, seit dem 26.07.2026:

> *„Wer hier den Round-Table-Rückfall nimmt, landet auf Juli und bekommt eine leere Karte …
> Eine leere Karte neben gefüllten liest sich als ‚kein EBIT', nicht als ‚noch nicht gebucht',
> und das ist der teurere der beiden Irrtümer."*

Der Rückfall im SQL war richtig; die Dashboard-Vorgabe hat ihn überschrieben. Und der Irrtum
trat genau so ein wie vorhergesagt — die Verlaufskarte darüber zeigte Zahlen bis Juni, die
EBIT-Karte darunter blieb leer.

**Behoben mit zwei Vorgaben:**

| Seiten | Vorgabe | Wert am 27.07.2026 |
|---|---|---|
| alle übrigen | jüngster Monat mit Urteil | 2026-07 |
| BWA | jüngster **gebuchter** Monat | 2026-06 |

**Welche Seite welche bekommt, wird abgeleitet, nicht gepflegt.** Kriterium: benutzen *alle*
Monatskarten der Seite den BWA-Rückfall (erkennbar an `kennzahlen_aktuell` mit
`wert_absolut <> 0`)? Eine Namensliste wäre beim nächsten Umbau still veraltet, und der Fehler
sähe wieder aus wie fehlende Daten. Nachgemessen trifft es genau ein Dashboard.

Bewusst streng — nur wenn *alle* Karten daran hängen. Eine gemischte Seite bekommt die
Standardvorgabe: eine einzelne leere BWA-Karte ist der kleinere Schaden als eine ganze Seite,
die einen Monat zu weit zurückliegt.

**Regel.** Ein Vorgabewert ist eine Behauptung darüber, welcher Ausschnitt sinnvoll ist. Wo
verschiedene Datenquellen verschieden weit reichen, gibt es diese eine Antwort nicht.

## Eine Ausnahme, die das Filtern verhinderte

**Symptom.** Gemeldet am 28.07.2026: „Wenn ich auf dem Round Table nach einer Marke filtere,
wird der Markenbereich nicht gefiltert."

**Ursache — falsch herum gedacht.** Beim Verschieben der Markenkarten in den Round Table hatte
ich sie als Filterausnahme eingetragen, mit der Begründung: *„Eine Zeile JE MARKE — der Filter
ließe genau eine übrig."* Das stimmt, ist aber kein Argument gegen den Filter, sondern seine
Funktion. Wer Enchilada wählt, will Enchilada sehen.

Behoben durch Zurücknehmen der Ausnahme und `[[AND konzept = {{marke}}]]` in den drei Karten.

**Regel.** Eine Ausnahme braucht einen Grund, warum der Filter *nicht wirken kann* — keine
fehlende Spalte, keine Kreisbezüge. „Es bliebe wenig übrig" ist der Zweck des Filterns.

## Die Warenwirtschaft lud ohne Eingrenzung 14 Millionen Zeilen

**Symptom.** Gemeldet am 28.07.2026: „Wenn ich mich per Drill-Down bis zur Warenwirtschaft
durchklicke, werden keine Filter übernommen, sodass sie nicht lädt."

**Nachgemessen.** `mart.artikelverkauf` hat **14.024.161 Zeilen** über dreieinhalb Jahre; ein
bloßes `count(*)` darauf braucht **20 Sekunden**. Die Seite hatte keinen Vorgabezeitraum und
keinen Markenfilter — wer über den Drill-Down dorthin kam, sah eine hängende Seite.

**Zwei Änderungen:**

1. **Markenfilter ergänzt.** Vier der fünf Karten lesen ihn jetzt; `mart.artikelverkauf` und
   `mart.deckungsbeitrag_warengruppe` führen `konzept` direkt, `mart.pruefung_wareneinsatz`
   bekommt es über `mart.konzept_zuordnung` — dieselbe Quelle, aus der die Auswahlliste stammt.
   `wa_preise` bleibt ausgenommen: der Einkauf läuft über die Gruppe, nicht je Konzept.

2. **Vorgabezeitraum „letzte 3 Monate".** Nachgemessen: 50 Zeilen in **2 Sekunden** statt 20+.

**Warum hier ein relativer Wert geht und beim Monat nicht.** `zeitraum` ist ein **Feldfilter** —
er hängt an `mart.artikelverkauf.geschaeftstag`, und Metabase baut die WHERE-Klausel selbst,
inklusive Auflösung von `past3months`. Der Monatsfilter ist dagegen eine SQL-Variable; dort käme
das Wort unverändert an und `'past3months'::date` scheiterte. Beide Fälle nachgemessen.

**Es ist eine Vorgabe, keine Grenze.** Wer weiter zurück will, stellt den Filter um.

## Ohne Betriebsfilter stapelten sechs Karten anonyme Zeilen

**Symptom.** Gemeldet am 28.07.2026: „Wenn ich den Betriebs-Filter entferne, weiß ich nicht,
welche Betriebe gemeint sind in ‚Betrieb — Kennzahlen des Monats'."

**Nachgemessen — es war schlimmer als eine fehlende Beschriftung.** Die Karte ist für EINEN
Betrieb gedacht: sechs Zeilen, je eine Kennzahl. Ohne Filter liefert dieselbe Abfrage **846
Zeilen** — 141 Betriebe mal sechs Bereiche, unaggregiert und ohne jede Kennung. Man sah
sechsmal „Umsatz" untereinander mit verschiedenen Werten und hielt es für die Kennzahlen eines
Betriebs.

**Sechs Karten auf ③ Betrieb hatten dieselbe Schwäche**, gefunden über eine Prüfung: liest die
Karte den Betriebsfilter, gibt sie ihn aber weder als Spalte aus noch aggregiert sie über
alle Betriebe?

| Karte | Behoben durch |
|---|---|
| `dd_betrieb_kopf` | Spalte „Betrieb" + Sortierung nach Handlungsdruck |
| `dd_betrieb_personal` | Spalte „Betrieb" |
| `dd_betrieb_massnahmen` | Spalte „Betrieb" |
| `dd_betrieb_datenstand` | Spalte „Betrieb" |
| `dd_betrieb_ampelverlauf` | Median je Monat und Bereich |
| `dd_betrieb_verlauf` | war bereits summiert — in Ordnung |

**Warum beim Ampelverlauf ein Median und keine Spalte.** Es ist ein Liniendiagramm; eine
Betriebsspalte ergäbe 91 Linien. Ohne Filter lagen dort 10.746 Punkte übereinander, die
Metabase zu einem unlesbaren Knäuel verband. Der Median statt der Summe, weil es
**Prozentwerte** sind: die Summe zweier Personalquoten ist keine Personalquote. Bei einem
gewählten Betrieb ändert der Median nichts — ein Wert je Gruppe bleibt er selbst; nachgemessen
an Aposto Augsburg (32,64 → 32,6).

**Regel.** Eine Karte, die für eine Einheit gedacht ist, muss auch ohne Filter lesbar bleiben —
entweder sagt sie, von wem jede Zeile stammt, oder sie fasst ehrlich zusammen. Was sie nicht
darf: mehrere Einheiten so stapeln, dass es wie eine aussieht.

## Tabellen scrollten waagerecht, und die erste Prüfung dagegen mass nichts

**Symptom.** Gemeldet am 28.07.2026: „Viele Tabellen sind zu eng und brauchen viel
horizontales Scrollen." Genannt wurde „Betrieb — Kennzahlen des Monats" auf ③ Betrieb: neun
Spalten auf sechzehn Rastereinheiten, daneben die Standortkarte.

**Warum das mehr ist als ein Schönheitsfehler.** Wer scrollen muss, um die dritte Spalte zu
sehen, vergleicht sie nicht mehr mit der ersten — und Vergleichen ist der Zweck einer Tabelle.
Auf ② Filialen standen zwanzig Spalten auf fünfzehn Einheiten; sechs Ampeln lagen außerhalb
des Bildes.

**Drei Fehlversuche, bis die Messung stimmte.** Der Reihe nach, weil jeder etwas anderes
falsch machte:

| Ansatz | Warum er scheiterte |
|---|---|
| `LIMIT 0`, Spalten aus `Object.keys(zeile[0])` | Bei null Zeilen gibt es keine erste Zeile — überall NULL Spalten gemessen und **„alle Tabellen haben genug Breite"** gemeldet, während vier zu schmal waren |
| Spalten **zählen** | „Datenstand" hat zehn Spalten und braucht 368 Zeichen, „Maßnahmen" hat elf und braucht 83. Was scrollt, ist die Summe der Inhalte |
| Zeichen linear in Pixel | Metabase gibt jeder Spalte eine **Mindestbreite** von rund 70 Pixeln. Tabellen mit vielen kurzen Spalten wurden dadurch unterschätzt und gingen durch |

Die vierte Fassung rechnet in Pixeln mit Mindestbreite je Spalte, Aufschlag je Zeichen und
Obergrenze — alle drei Werte am gerenderten Ergebnis abgelesen, nicht hergeleitet.

**Eine Prüfung, die durchgeht, weil sie nichts gemessen hat, ist schlimmer als gar keine.**
Sie meldet Entwarnung. Deshalb wirft `tabellenbreite.ts` jetzt, wenn eine Karte null Spalten
oder der Lauf null Kacheln meldet.

**Ein Messfehler sah aus wie ein Kartenfehler.** Der `pg`-Treiber macht aus einem `date` ein
JavaScript-`Date`; `String()` daraus ist `2022-09-07T00:00:00.000Z` — 62 Zeichen für einen Tag,
den Metabase als `2022-09-07` zeigt. Ein `::date` im SQL sah dadurch wirkungslos aus, obwohl es
genau richtig war. Erst ein `setTypeParser`, der Datumswerte als Text liefert, mass das, was
im Browser steht.

**Zwei Hebel, in dieser Reihenfolge:** erst die breitesten Spalten schmaler machen — ein
Zeitstempel mit Mikrosekunden, wo ein Datum genügt, kostet 50 Pixel ohne Aussage —, dann die
Kachel breiter legen. Umgesetzt: `dd_betrieb_kopf`, `dd_filialen_tabelle`, `rt_marke`,
`rt_massnahmen_offen`, `dq_konzept`, `pf_konzentration`, `pf_marken_matrix`,
`dq_umsatz_abweichung`, `dq_pruefung`, `wa_renner`/`wa_penner` und
`dd_betrieb_artikel`/`dd_betrieb_bwa` auf volle Breite; Standortkarte auf ③ und ② jeweils
neben eine Karte gerückt, die keine waagerechte Ausdehnung braucht. Bei `dq_konzept` half
keine Breite: `string_agg` schrieb **131 Betriebsnamen und 3.693 Zeichen in EINE Zelle** —
gekürzt auf Anzahl plus Stichprobe.

## „Zeitraum" fehlte, also hörten die Verläufe auf gar keine Zeit

**Symptom.** Gemeldet am 28.07.2026: „Wenn ich bei Betrieb oben einen Monat auswähle, erwarte
ich, dass die Karten im Bereich Struktur auch nur die ausgewählte Periode anzeigen."

**Die Ursache war eine falsche Antwort auf eine richtige Beobachtung — meine.** ③ Betrieb
führte nur einen **Monatsfilter**. Der wählt einen Stichmonat, und den kann ein Verlauf nicht
lesen: es bliebe ein Punkt übrig. Genau deshalb standen „Speisen und Getränke", Zeitzonen und
Tagesverlauf in `FILTER_AUSNAHME`, begründet mit „über die gesamte Historie". Fachlich
vertretbar, praktisch falsch: wer oben einen Monat einstellt, erwartet darunter nicht
dreieinhalb Jahre.

**Die Lösung ist nicht, dem Verlauf einen Stichmonat aufzuzwingen, sondern der Seite einen
Zeitraum zu geben, den ein Verlauf lesen kann.** ③ Betrieb, Personal, BWA und ⑤ Standorte
vergleichen führen jetzt beide: **Monat** für die Ampeln und Stichmonatstabellen, **Zeitraum**
für die Verläufe darunter. Der Unterschied steht im Kopftext der Seite.

Nachgemessen an der Zeitzonen-Karte von Aposto Augsburg: **9,6 Mio. €** ohne Zeitraum,
**1,06 Mio. €** für den 1.1.–30.6.2026 — und dieser Wert stimmt auf den Euro mit der
YTD-Kachel derselben Seite überein.

**Wo ein Zeitraum wirklich nicht passt, steht es begründet in `FILTER_AUSNAHME`** — bei
Kennzahlkacheln eines Monats, bei „bis wann hat der Steuerberater gebucht" (eine Frage an die
Gegenwart) und bei offenen Maßnahmen (eine fällige Maßnahme aus dem März verschwindet nicht
dadurch, dass man auf den Juni schaut).

## Ein Feldfilter auf eine Tabelle mit Alias scheitert erst, wenn jemand ihn setzt

**Symptom.** Nach dem Einbau des Zeitraumfilters zeigten „Betrieb — Umsatz je Tag" und
„Betrieb — BWA im Verlauf" auf dem Dashboard *There was a problem displaying this chart* —
während beide Karten einzeln aufgerufen tadellos liefen.

**Ursache.** Metabase baut die Klausel eines Feldfilters aus dem **Tabellennamen**:

```
bwa_kennzahl.monat BETWEEN … AND …
```

Steht die Tabelle im SQL unter einem Alias (`FROM mart.bwa_kennzahl k`), ist dieser Name an
der Stelle nicht mehr gültig:

```
ERROR: invalid reference to FROM-clause entry for table "bwa_kennzahl"
  Hint: Perhaps you meant to reference the table alias "k".
```

**Warum es so spät auffällt.** Ohne gesetzten Wert fällt der optionale Block `[[…]]` weg und
die Abfrage läuft. Der Fehler erscheint erst, wenn jemand den Filter **wirklich benutzt** —
also genau dann, wenn niemand mehr mit einem Einbaufehler rechnet.

**Vier Karten an einem Nachmittag.** Zwei fielen im Browser auf; die anderen beiden fand eine
Regel: *hat eine Karte einen Feldfilter auf eine Tabelle, die im SQL einen Alias trägt?* Sie
steht jetzt als Prüfung in `uebernehmen.ts` und bricht das Übernehmen ab — geprüft, indem ein
Alias absichtlich wieder eingesetzt wurde.

**Derselbe Fehler in einer Unterabfrage.** `dd_betrieb_verlauf` referenzierte `{{zeitraum}}`
ein zweites Mal in einer Unterabfrage über die CTE `tage`, wo `umsatz_tag` nicht mehr in
Reichweite ist. Die Eingrenzung steht jetzt nur noch in der CTE.

**Und ein Fehler, der ohne Fehlermeldung ausgegangen wäre.** `vg_ort_profil` rechnet Anteile
am Tagesumsatz. Der Nenner kam aus einer LATERAL-Unterabfrage über die **gesamte** Historie.
Hätte man dort nur den Filter ergänzt, wäre der Zähler auf drei Monate geschrumpft und der
Nenner nicht: die Anteile hätten sich statt auf 100 % auf **5,55 %** summiert — flachere
Kurven, keine Fehlermeldung. Nachgemessen, bevor es passieren konnte; der Nenner rechnet
jetzt als Fenster über genau die Zeilen, die der Filter übrig lässt.

## Metabase lässt Achsenbeschriftungen weg, ohne es zu sagen

**Symptom.** Gemeldet am 28.07.2026: „Beim ‚Betrieb — Tagesverlauf' sieht man keine Stunden auf
der x-Skala."

**Nachgemessen im Browser.** Das Diagramm enthielt **acht** Textelemente: den Achsentitel
„Stunde", sieben Werte der y-Achse — und **keine einzige Uhrzeit**. Die Kachel war 345 Pixel
breit, das Diagramm hat vierundzwanzig Balken; das sind rund 14 Pixel je Balken, und eine
Beschriftung wie „08:00" braucht mit Abstand etwa 40. Metabase lässt sie dann weg. Ohne
Hinweis, ohne Fehlermeldung, einfach ohne Text unter den Balken.

**Das ist schlimmer als eine fehlende Achse**, denn der Achsentitel bleibt stehen. Man sieht
ein Muster, liest darüber „Stunde" und kann keinen einzigen Balken einer Tageszeit zuordnen.

**Der Unterschied zur Zeitachse ist wesentlich.** Bei 103 Monaten auf einer Linie setzt
Metabase jede fünfte Beschriftung, und die Kurve bleibt lesbar — eine ausgelassene Jahreszahl
kostet nichts. Bei einer **kategorialen** Achse ist jede ausgelassene Beschriftung ein Balken,
den man nicht mehr zuordnen kann. Die Prüfung unterscheidet deshalb nach Achsentyp.

**Vier Diagramme betroffen**, drei davon gefunden, bevor jemand sie meldete:

| Diagramm | vorher | jetzt |
|---|---|---|
| `dd_betrieb_stunde` | 24 Stunden auf 8 Einheiten (14 px) | volle Breite (44 px) |
| `vg_ort_profil` | 24 Stunden auf 12 Einheiten (22 px) | volle Breite |
| `st_stunde` | 24 Stunden auf 14 Einheiten (26 px) | volle Breite |
| `im_wartezeit` | 19 Stunden auf 10 Einheiten (23 px) | volle Breite |
| `dq_backfill_balken` | 17 Endpunkte auf 14 Einheiten (36 px) | volle Breite |

Nachgemessen nach der Änderung: **24 von 24 Uhrzeiten** stehen an der Achse, in der Reihenfolge
des Geschäftstags von 08:00 bis 07:00.

**Die Prüfung steht jetzt in `tabellenbreite.ts`** neben der Spaltenbreite — dasselbe Muster:
die Kachel ist zu schmal für ihren Inhalt, und Metabase löst das, indem es still etwas
weglässt. Ausnahmen brauchen einen Grund; die Lorenzkurve auf dem Portfolio-Dashboard hat
einen (ihre Aussage steckt in der Krümmung, nicht in einzelnen Punkten).

## „Personal %" zeigte Werte über 1.000, und es waren tatsächlich Prozent

**Symptom.** Gemeldet am 28.07.2026 zur Tabelle „Betrieb — Personal je Bereich": „einzeltage
sind nicht so aussagekräftig und warum wird da ein zeitraum angezeigt, wenn es nur ein tag
ist?" Im Screenshot standen unter „Personal %" die Werte 777, 908, 1.262 — daneben in
derselben Zeile „o. GF %" mit 32,6.

**Beides zutreffend, und dahinter lag ein größerer Fehler.**

`mart.personalkosten` führt **ausschließlich Tageszeilen** — 233.778 Stück, alle mit
`zeitraum_bis = zeitraum_von`. Die Karte zeigte sie roh: 91 Zeilen für einen Betrieb, jede
mit einer „Von–Bis"-Spanne über genau einen Tag. Die Spanne war meine Änderung vom selben
Vormittag; ich hatte zwei Datumsspalten zu einer zusammengefasst, ohne zu prüfen, was die
Zeilen eigentlich sind.

**Der eigentliche Fehler stand seit Monaten im Kommentar der Sicht.** Diese Quoten haben den
**Umsatz im Nenner**, und der geht bei einem Tag ohne Geschäft gegen null:

> Gemessen am 26.07.2026: `pek_gesamt` bis 316.576,50 Prozent — Enchilada Würzburg am
> 15.06.2026 bei 6,05 EUR Tagesumsatz. Das ist keine Anomalie in den Daten, sondern die
> Bauart der Kennzahl.
>
> Für Auswertungen deshalb: den **Median** nehmen **und** Betriebe ohne Umsatz ausschließen.

Die Karte tat weder das eine noch das andere. Über alle Tageswerte liegt der Median bei
383 Prozent; in der Tabelle standen solche Zahlen unter der Überschrift „Personal %" neben
einem BWA-Wert von 32,6. **Wer die vergleicht, vergleicht Unvergleichbares** — und nichts an
der Darstellung sagte, dass man das nicht darf.

**Jetzt eine Zeile je Monat**, mit dem belastbaren BWA-Wert zuerst, dem Median der plausiblen
Tageswerte dahinter und der Zahl dieser Tage daneben. Bei Aposto Augsburg sind das 7 bis 11
von 30 — und diese Ehrlichkeit gehört in die Tabelle: steht dort eine kleine Zahl, ist der
Median wenig wert.

**Regel.** Wo eine Sicht in ihrem Kommentar vorschreibt, wie ihre Werte zu lesen sind, ist das
keine Empfehlung. `PLAUSIBEL` und `MEDIAN` stehen deshalb als gemeinsame Bausteine in
`karten-drilldown.ts` — damit keine Karte nur die Hälfte der Vorschrift befolgt.

## Ein Zeitfilter in einer Unterabfrage sieht aus wie ein Zeitfilter und wirkt nicht

**Symptom.** Gemeldet am 01.08.2026, nach dem abgeschlossenen Lina-Import: „Metabase ist auf
einzelnen Dashboards langsam." Verdacht des Melders war die Datenmenge — die Historie reicht
weiter zurück, als irgendjemand abfragt.

**Nachgemessen, und zuerst gegen den Verdacht.** Der Round Table (Dashboard 2), auf den die
Meldung verwies, war **nicht** betroffen: alle 17 Karten zusammen 3,9 s mit Markenfilter,
5,3 s ohne — und Metabase lädt sie parallel. Betroffen war die Seite **Warenwirtschaft**, mit
ihrer eigenen Voreinstellung „letzte 3 Monate":

| Karte | vorher | nachher |
|---|---|---|
| `wa_db_warengruppe` | **>120 s (Abbruch)** | 2,0 s |
| `wa_we_pruefung` | **63,2 s** | 0,2 s |
| `pf_karteileichen` | 23,9 s | unverändert |
| `wa_renner` | 7,0 s | 2,4 s |

**Ursache 1 — der Filter, der nur innen wirkt.** In `wa_db_warengruppe` stand:

```sql
FROM mart.deckungsbeitrag_warengruppe d
WHERE d.monat IN (SELECT DISTINCT monat FROM mart.artikelverkauf WHERE {{zeitraum}})
```

Das ist rechnerisch richtig und liefert die richtigen Zahlen — deshalb ist es nie aufgefallen.
Nur wirkt der Zeitraum ausschließlich in der **inneren** Abfrage. Die äußere Sicht aggregiert
vorher die gesamte Historie und filtert erst danach: **111 Partitionsscans** auf
`core.artikelverkauf_tag` statt der drei gebrauchten. Genau die Falle, vor der der Kommentar
an `mart.artikelverkauf` seit jeher warnt („in Metabase immer nach `geschaeftstag` filtern,
dann greift das Partition Pruning").

Behoben, indem der Zeitraum direkt auf `geschaeftstag` liegt und die Aggregation je
Warengruppe in der Karte passiert. Gegengeprüft über alle 194 Warengruppen: Menge, Umsatz und
Abdeckung stimmen auf die Stelle überein.

**Ursache 2 — ein Aggregat, das gar nicht filtern kann.** `wa_we_pruefung` war noch langsamer
und hat **keinen Zeitraumfilter**: `mart.pruefung_wareneinsatz` stellt Monate absichtlich
nebeneinander. Pruning ist dort grundsätzlich unerreichbar — die Sicht las bei jedem Aufruf
alle 27,5 Mio. Zeilen.

Dagegen hilft kein Filter, sondern nur, das Ergebnis **einmal** zu rechnen:
`mart.deckungsbeitrag_warengruppe` ist seit Migration `0027` materialisiert, und
`pruefung_wareneinsatz` summiert seit `0028` darauf auf statt auf die Rohsicht. Das gesuchte
Aggregat (Betrieb × Monat) ist eine Stufe gröber als das materialisierte
(Betrieb × Monat × Warengruppe), lässt sich also exakt daraus ableiten. Gegengeprüft über alle
**5.068 Zeilen: null Abweichungen.**

**Eine Falle dabei, die fast durchgerutscht wäre.** `abdeckung_pct` ist ein **Prozentwert** und
damit nicht wieder aufsummierbar — aus Prozenten lässt sich der zugrunde liegende Betrag nicht
zurückrechnen. Deshalb führt die materialisierte Sicht `umsatz_mit_we` als eigene Summenspalte.
Dass die Werte im aktuellen Bestand zufällig nur `NULL` oder `100` sind (139.823 zu 34.129,
kein einziger Teilwert), hätte die Rückrechnung heute funktionieren lassen und beim ersten
teilweise hinterlegten Monat still falsche Zahlen ergeben.

**Zwei Regeln.**

1. **Ein Zeitfilter muss auf der partitionierten Spalte liegen.** Steht er in einer
   Unterabfrage, ist er Dekoration. Ob er wirkt, sagt nicht das Ergebnis, sondern
   `EXPLAIN` — die Zahl der Partitionsscans.
2. **Wo kein Zeitfilter möglich ist, hilft nur Materialisieren.** Eine Aggregation über
   Millionen Zeilen, die sich einmal je Import ändert, gehört nicht in jeden Kartenaufruf.
   Der Preis ist ein Stand statt Echtzeit — deshalb `mart.deckungsbeitrag_stand`, damit
   „wie alt ist das?" beantwortbar bleibt.

**Offen geblieben.** `pf_karteileichen` (23,9 s) auf der Portfolio-Seite ist unverändert. Sie
lag außerhalb dessen, was hier beauftragt war.

---

## Ein Filter auf `IS NOT NULL`, wo die Quelle `0` liefert (01.08.2026)

**Der Wächter, der nie ausgelöst hat.**

`mart.pruefung_wareneinsatz` trug seit `0006` eine ausdrückliche Warnung in ihrem
Kommentar: *„abdeckung_pct sagt, welcher Anteil des Artikelumsatzes überhaupt einen
hinterlegten Ansatz hat. UNTER ETWA 90 PROZENT IST DER VERGLEICH NICHT
AUSSAGEKRÄFTIG."* Die Übersichtssicht zählte die Fälle darunter als Arbeitsliste.

Gemessen am 01.08.2026: **5.068 Zeilen, davon 0 unter 90 %, Durchschnitt 100,0.**

Kein einziger Fall — über Jahre. Der Grund stand in der Aggregation:

```sql
sum(umsatz_netto) FILTER (WHERE fixer_we IS NOT NULL)
```

**`fixer_we` ist nie `NULL`.** LINA liefert `0.0000`. In `core.artikel_stand`:
591.464 Zeilen, davon **0 mit `NULL`**, 574.254 mit dem Wert `0` (97,1 %), nur
17.210 positiv. Der Filter griff also nie, `umsatz_mit_we` war identisch mit
`umsatz_netto_pos`, und `abdeckung_pct` stand per Konstruktion auf 100.

**Was das anrichtete.** 2.590 der 5.364 Betrieb-Monat-Kombinationen (48 %) haben
einen theoretischen Wareneinsatz von exakt null. Die Sicht wies deren Lücke in
voller Höhe des BWA-Wareneinsatzes aus — und meldete daneben 100 % Abdeckung:

```
BS Bier & Speisen Gastro GmbH   2023-05   Lücke 235.900,27 €   Abdeckung 100 %
Wirtshaus am Schlossplatz GmbH  2023-12   Lücke 197.452,41 €   Abdeckung 100 %
```

Das sind keine Schwundwerte. Das ist ein **fehlender Ansatz, der als Schwund
gelesen wird** — genau der Fehler, vor dem der Kommentar warnte. Unbemerkt, weil
der Wächter selbst defekt war.

**Der Befund lag schon im Katalog, ungedeutet.** Der Eintrag darüber notiert, die
Werte seien „zufällig nur `NULL` oder `100`, kein einziger Teilwert". Das war kein
Zufall, sondern die Signatur des Fehlers — eine Verteilung ohne Zwischenwerte
entsteht nicht durch Daten, sondern durch eine Bedingung, die immer oder nie
greift. Die Beobachtung war da; sie wurde als Kuriosität abgelegt statt als Frage.

**Behoben in `0029`:** `FILTER (WHERE fixer_we > 0)`. Seither meldet
`mart.deckungsbeitrag_warengruppe` bei 173.952 Zeilen **25.608 unter 90 %** und
109.565 ganz ohne Ansatz, Durchschnitt 79,0 %. `mart.pruefung_wareneinsatz` ist
im selben Zug stillgelegt (Stufe 0.3 aus `docs/plan-foodnotify.md`) — reparieren
allein hätte sie nur ehrlich schweigen lassen, die Herkunft von `fixer_we` bleibt
ungeklärt.

**Drei Regeln.**

1. **`IS NOT NULL` ist keine Prüfung auf „vorhanden".** Fremdsysteme liefern
   Abwesenheit als `0`, `''`, `'-'` oder `1970-01-01`. Wer auf `NULL` filtert,
   muss belegen, dass die Quelle `NULL` überhaupt schreibt — sonst prüft er nichts.
   Ein `count(*) FILTER (WHERE x IS NULL)` gegen die Rohtabelle kostet Sekunden.
2. **Ein Wächter, der immer grün zeigt, ist schlimmer als keiner.** Er erzeugt
   Vertrauen statt Aufmerksamkeit. **Jede Warnschwelle braucht einen Testfall, der
   sie auslöst** — sonst ist unbewiesen, dass sie überhaupt auslösen kann.
   Der Test in `e2e.test.ts` prüft deshalb die Ursache, nicht das Symptom:
   solange `fixer_we` nie `NULL` ist, darf keine Sicht auf `IS NOT NULL` filtern.
3. **Eine Verteilung ohne Zwischenwerte ist ein Befund, keine Kuriosität.** Nur
   `NULL` und `100`, nie `73` — das ist kein Datenmuster, sondern eine Bedingung,
   die nicht diskriminiert. Wer so etwas notiert, hat den Fehler schon gesehen und
   muss ihn nur noch als solchen lesen.

## Ein Spalten-Default beschriftet fremde Daten mit dem falschen Absender (02.08.2026)

**Symptom.** In `raw.api_antwort` standen 232 FoodNotify-Antworten mit
`quelle = 'lina'`. Wer nach Quelle filterte, sah: FoodNotify liefert nichts —
dabei lief der Backfill seit Stunden fehlerfrei.

**Ursache.** Die Spalte hat `DEFAULT 'lina'`, gesetzt zu einer Zeit, als es nur
eine Quelle gab. Das Insert in `fnLaden` zählte die Spalte nicht auf — der
Default griff stillschweigend und beschriftete jede FoodNotify-Antwort als LINA.

**Behebung.** Insert nennt `quelle` jetzt explizit (`'foodnotify'`); die
Bestandszeilen wurden am Präfix `fn:` erkannt und umetikettiert — eine Reparatur
der eigenen Metadaten, die Payloads blieben unangetastet. Der e2e-Test prüft
seither, dass jede `fn:`-Zeile `quelle = 'foodnotify'` trägt.

**Regel.** Ein `DEFAULT`, der einen konkreten Absender benennt, ist eine
Falle für jede spätere zweite Quelle. Defaults dürfen Unwissen ausdrücken
(`NULL`, `now()`), aber keine Herkunft behaupten. Beim Anschluss einer neuen
Quelle gehört jede Spalte mit Default auf die Prüfliste: Wer setzt sie — ich
oder die Tabelle?

## Namensvergleich: die beste Ähnlichkeit ist nicht der richtige Betrieb (02.08.2026)

**Aufgabe.** 79 FoodNotify-Restaurants auf 141 LINA-Betriebe abbilden. Es gibt
keinen gemeinsamen Schlüssel, nur Namen. Ohne die Brücke ist keine gemeinsame
Kennzahl möglich: Wareneinsatz kommt von FoodNotify, Umsatz von LINA.

**Drei Fallen, alle gemessen — keine hypothetisch.**

1. **Trigramm allein ordnet falsch zu.** `Enchilada Halle` ist nach reiner
   Trigramm-Ähnlichkeit dem **falschen** Betrieb `Enchilada Hamm` ähnlicher
   (0,63) als dem richtigen (0,53). Behoben durch doppelt gewichtete
   Wortüberschneidung: gemeinsame ganze Wörter wiegen bei Ortsnamen schwerer
   als gemeinsame Buchstabenfolgen.

2. **Der beste Name ist ein schon vergebener Betrieb.** `Aposto Wuppertal II`
   passt namentlich am besten auf `Aposto Wuppertal GmbH` — belegt durch
   `Aposto Wuppertal`. Daneben steht der Zweitstandort `Alter Papierfabrik`.
   Kein Ähnlichkeitsmaß bemerkt das, denn es vergleicht **Paare, nicht die
   Gesamtverteilung**. Wer den schwächeren Treffer auf einen belegten Betrieb
   hat, wird deshalb `unsicher`.

3. **Zwei Normalisierungsfehler, die still danebengreifen.**
   * Rechtsformen *stapeln* sich: `Alte Post Aachen Gaststättenbetriebs GmbH`
     trägt zwei. Ein einzelner Durchlauf entfernt nur `GmbH` — der **aktive**
     Betrieb verlor dadurch 0,4 zu 0,8 gegen `GESCHLOSSEN Alte Post Aachen
     GmbH`, also gegen die stillgelegte Gesellschaft.
   * `translate()` faltet `ü` auf **ein** Zeichen: aus `Münster` wird
     `munster`, aus LINAs `Muenster` bleibt `muenster` — die beiden treffen
     sich nicht. Umlaute müssen **zweistellig** gefaltet werden (ae, oe, ue).

**Regeln.**

1. **Eine falsche Zuordnung ist schlimmer als gar keine.** Sie rechnet den
   Wareneinsatz eines Betriebs gegen den Umsatz eines anderen, und niemand
   sieht es der Kennzahl an. Ein NULL-Wert meldet sich; eine stille
   Fehlzuordnung nicht. Deshalb: der Automat **schlägt vor**, der Mensch
   entscheidet, und `unsicher` bleibt sichtbar offen statt geraten.
2. **„Kein Gegenstück" und „noch nicht angeschaut" brauchen verschiedene
   Felder.** `NULL` kann beides heißen — und dieser Unterschied entscheidet,
   ob eine Lücke eine Aufgabe ist oder ein Ergebnis.
3. **Trefferquoten sind kein Qualitätsmaß.** Eine Quote steigt auch, wenn man
   falscher wird. Getestet werden deshalb die benannten Fallen
   (`src/foodnotify/zuordnung.test.ts`), nicht die Prozentzahl.

## Eine Priorität, die eine Warteschlange in zwei Hälften teilt (02.08.2026)

**Symptom.** Nach Stunden Backfill standen 17.077 Bestellungen in
`core.bestellung` — und **null Positionen**. Kein Lieferant, keine Summe,
kein einziger Preis. Die Abrufe liefen fehlerfrei durch, der Fortschritt
sah gesund aus.

**Ursache.** `sync.posten_holen` sortiert primär nach `prioritaet`. Die
Bestellseiten hatten 90, die Detailabrufe (Kopf und Positionen) 91. Das
heißt nicht „etwas später", sondern **danach** — alle ~30.000 Seiten aller
vier Marken hätten abgearbeitet sein müssen, bevor die erste Bestellung im
Detail geholt worden wäre. Die Liste liefert nur Nummer und Datum; der
gesamte Zweck der Anbindung — Einkaufspreise — steckt im Detail.

**Behebung.** Details auf 89, also **vor** weitere Seiten. Eine Seite bringt
25 Bestellungen, die vollständig geladen werden, dann folgt die nächste.
Bereits eingereihte Posten wurden mit umgestellt.

**Regeln.**

1. **Eine Priorität ist keine Reihenfolge, sondern eine Sperre.** Solange
   ein Posten niedrigerer Zahl offen ist, kommt kein höherer dran. Wer
   zwei Sorten Posten in dieselbe Schlange legt, entscheidet damit nicht
   „erst A, dann B", sondern „B **nie**, solange A nachwächst" — und
   selbsterzeugende Ketten wachsen nach.
2. **Ein fehlerfreier Fortschritt ist kein vollständiger Fortschritt.**
   17.077 Zeilen ohne Inhalt zählen in jeder Fortschrittsanzeige als
   Erfolg. Nach dem Start eines Backfills gehört geprüft, ob die Felder
   gefüllt sind, die den Zweck tragen — nicht nur, ob Zeilen entstehen.

## `tsconfig.json` prüfte ein ganzes Verzeichnis nie (02.08.2026)

**Symptom.** `bun run typecheck` meldete „grün", während in
`metabase/karten-fach.ts` eine doppelte Klammer stand — ein Syntaxfehler,
der die Datei unlesbar machte. Erst ein Test, der die Datei importierte,
brachte ihn ans Licht.

**Ursache.** `"include": ["src"]`. Das Verzeichnis `metabase/` mit 220
Kartendefinitionen und der gesamten Dashboard-Provisionierung lag außerhalb
und wurde nie geprüft. Dabei kamen zwei echte Typfehler zum Vorschein, die
seit Längerem dort standen (`'scatter'` fehlte im Typ `Anzeige`, obwohl die
Anzeige benutzt wird).

**Behebung.** `"include": ["src", "metabase"]`, `Anzeige` um `'scatter'`
ergänzt. Zusätzlich `metabase/karten.test.ts`: jede Kartenabfrage läuft
einmal per `EXPLAIN` gegen die Datenbank — einmal ohne Filter und einmal
**mit** gesetztem Filter, denn der optionale Block `[[...]]` fällt ohne
Wert weg und verbirgt genau die Fehler, die den Benutzer treffen.

**Regeln.**

1. **Ein grüner Typcheck sagt nur etwas über das, was er ansieht.** Bei
   jeder Prüfung gehört die Frage dazu, welchen Teil des Projekts sie
   überhaupt erfasst. `include`/`exclude` sind Teil des Prüfergebnisses,
   nicht Konfigurationsdetail.
2. **Was der Benutzer erst durch Klicken auslöst, muss der Test auslösen.**
   Ein optionaler Filterblock ist im Ruhezustand unsichtbar; geprüft
   werden muss der gesetzte Zustand.

## Ein Importer ohne Arbeit sieht aus wie einer, der fertig ist (02.08.2026)

**Symptom.** Der Importer lief stündlich, fehlerfrei, ohne eine einzige
Fehlermeldung. LINAs Umsatzdaten endeten trotzdem am 25.07. — acht Tage
Rückstand, während im Log alles grün war.

**Ursache.** Einreihen und Abarbeiten waren zwei getrennte Zeitpläne:
`einreihen --taeglich` füllte die Warteschlange, `sync` leerte sie. Der
erste lief seit dem 01.08. nicht mehr. Der zweite lief weiter, fand nichts
zu tun und meldete genau das, was er immer meldet, wenn er fertig ist.

**Aufgefallen ist es nur, weil jemand fragte**, ob auch LINA weiterläuft.
Kein Wächter hätte angeschlagen: die Anzahl der Fehler war null, die
Laufzeit normal, die Warteschlange leer — leer ist im Erfolgsfall genau
das, was man sehen will.

**Behebung.** `sync` füllt die Warteschlange jetzt zu Beginn jedes Laufs
selbst (`src/sync/nachfuellen.ts`). Ein Zeitplan statt zweier, ein
Ausfallpunkt statt zweier. Das Nachfüllen wirft nie — ein Fehler dabei darf
das Abarbeiten nicht verhindern.

**Regeln.**

1. **Zwei Zeitpläne, die voneinander abhängen, sind ein Ausfall, der sich
   als Erfolg meldet.** Wo der eine den anderen mit Arbeit versorgt,
   gehören sie in denselben Prozess. Wer sie trennt, braucht einen
   Wächter auf *Datenaktualität* — nicht auf Fehlerfreiheit.
2. **„Nichts zu tun" und „nichts bekommen" sehen im Log identisch aus.**
   Eine leere Warteschlange ist erst dann ein gutes Zeichen, wenn jemand
   nachweislich versucht hat, sie zu füllen.
3. **Was bei jedem Lauf passiert, muss idempotent sein — und zwar gegen
   ERLEDIGTE Posten.** Der partielle Eindeutigkeitsindex greift nur bei
   offenen. Momentaufnahmen prüfen deshalb ausdrücklich gegen alle Posten
   des Zeitraums; Nachzügler-Tage sollen umgekehrt gerade nachwachsen.
   Beide Fälle haben je einen Test, der genau das festhält.

## Die Attrappe bildete ein plausibleres Schema nach als die echte API (02.08.2026)

**Symptom.** 13.027 Bestellpositionen in `core.bestellposition`, alle mit
Namen, Menge in der Rohantwort, Summe — und **ausnahmslos
`einzelpreis = NULL`**. Damit war die Sicht `mart.einkaufspreis_monat`,
also der ganze Zweck der FoodNotify-Anbindung, ohne Inhalt.

**Ursache.** Die Transformation las die Menge aus `amount`. Dieses Feld ist
in FoodNotifys echten Antworten **immer 0** — die tatsächliche Menge steht
in `adjustedQuantity` (an 13.126 Positionen ohne eine einzige Ausnahme
gemessen). Der Stückpreis ist Summe je Menge; die Division durch 0 wurde
sauber abgefangen und lieferte `NULL`. Nichts fiel um, es fehlte nur alles.

**Warum kein Test das fand.** Die Attrappe in `mock.ts` füllte `amount`,
weil das Feld im API-Inventar so notiert war. Sie bildete damit ein
Schema nach, das plausibler ist als das echte — und prüfte gegen die
eigene Annahme statt gegen das fremde System. Alle Tests waren grün,
während im Bestand jeder Preis fehlte.

Gleiches Muster beim zweiten Feld: `isSubstituted` ist in allen 13.155
Positionen `null`. Was tatsächlich unterscheidet, ist `status`
(`'not arrived'`).

**Behebung.** `adjustedQuantity` mit `amount` als Rückfall; `ersetzt` aus
`status`. Die Attrappe trägt jetzt `amount: 0`, so wie das Original.
**Die 13.254 bestehenden Positionen wurden aus `raw.api_antwort` neu
gerechnet** — ohne einen einzigen erneuten Abruf bei FoodNotify. Genau
dafür ist der Raw-Layer da (AGENTS.md Regel 4).

**Regeln.**

1. **Eine Attrappe, die man aus der Dokumentation baut, prüft die
   Dokumentation.** Fixtures gehören aus einer echten Antwort abgeleitet —
   notfalls aus `raw.api_antwort`, das genau dafür jede Antwort aufbewahrt.
2. **Ein Feld, das es gibt, ist kein Feld, das gefüllt ist.** `amount`
   existiert in jeder Antwort und ist überall 0. Vor dem Verlassen auf ein
   Feld gehört ein `count(*) FILTER (WHERE feld > 0)` gegen den Rohbestand.
3. **Eine sauber abgefangene Division durch 0 verbirgt den Fehler, statt
   ihn zu melden.** `NULL` ist hier kein Schutz, sondern eine stille
   Niederlage: die Zeile entsteht, die Zahl fehlt, niemand merkt es. Wo
   ein Wert IMMER berechenbar sein muss, gehört das geprüft — nicht
   umgangen.

## Eine Grenze, die für zwei Anbieter gleichzeitig gilt (02.08.2026)

**Lage.** Der Importer spricht mit zwei Firmen: LINA und FoodNotify. Beide
Clients lasen dieselbe Drosselung (`TAKT_MIN_MS`/`TAKT_MAX_MS`) und —
schwerwiegender — dasselbe `TAGESBUDGET`, gezählt über **alle** Zeilen in
`sync.aufgabe`, gleich von welchem Anbieter.

**Was daraus folgte.** Ein FoodNotify-Backfill mit 36.000 Posten hätte das
gemeinsame Budget aufgebraucht und LINAs Tagesdaten mit gedeckelt. Im
Worker stand zudem `if (budgetLina === 0 || budgetFn === 0) break` — ein
erschöpftes Budget beendete den **ganzen** Lauf, auch für den Anbieter,
dessen Grenze unberührt war.

Das ist kein Fehler, den man an einer falschen Zahl erkennt: beide Grenzen
waren korrekt eingehalten. Falsch war, dass sie überhaupt eine gemeinsame
Grenze waren.

**Behebung.** `FN_TAKT_MIN_MS` / `FN_TAKT_MAX_MS` / `FN_TAGESBUDGET`, ohne
Angabe auf die LINA-Werte zurückfallend. Die Zähler filtern jetzt auf
`endpunkt LIKE 'fn:%'` beziehungsweise `NOT LIKE`. Der Worker bricht erst
ab, wenn **beide** Budgets leer sind; Posten des erschöpften Anbieters
werden zurückgelegt und auf den Folgetag vertagt — ohne Fehlereintrag, denn
eine Budgetgrenze ist eine gewollte Entscheidung und kein Zwischenfall.

**Regeln.**

1. **Eine Ratenbegrenzung gehört dem Gegenüber, nicht dem eigenen
   Prozess.** Wer zwei Fremdsysteme anspricht, braucht zwei Zähler. Eine
   geteilte Grenze bedeutet, dass ein Anbieter den Zugang zu einem anderen
   verbrauchen kann.
2. **Ein Standardwert darf nie riskanter sein als der Rückfall.** Wer
   `FN_*` nicht setzt, bekommt LINAs vorsichtige Werte — nicht den
   schnelleren Takt, nur weil FoodNotify ihn verträgt.
3. **Bei zusammengesetzten Grenzen auf den EFFEKTIVEN Werten prüfen.** Ein
   einzeln gesetztes `FN_TAKT_MIN_MS` muss gegen den *geerbten* Höchstwert
   geprüft werden, sonst entsteht still eine Spanne, die es nicht gibt.

## Ein Test, der bei Misserfolg die Umgebung kaputt hinterlässt (02.08.2026)

**Symptom.** Nach einem fehlgeschlagenen Testlauf scheiterte plötzlich
**jede** Suite gegen die Testdatenbank mit `relation "sync.warteschlange"
does not exist` — auch die, die zuvor grün waren.

**Ursache.** Ein Test prüfte, dass ein Fehler beim Nachfüllen den Lauf
nicht abbricht. Er erzeugte den Fehler über
`ALTER TABLE sync.warteschlange RENAME TO warteschlange_weg` und benannte
im `finally` zurück. Schlug eine Zusicherung davor fehl, brach der Test ab
— und je nach Ablauf blieb die Tabelle umbenannt zurück. Ab da war die
Datenbank für alle folgenden Läufe unbrauchbar, und die Fehlermeldungen
zeigten auf Stellen, die nichts damit zu tun hatten.

**Behebung.** Der Fehler wird jetzt über eine `CHECK`-Bedingung erzeugt,
die jedes INSERT zurückweist. Selbst wenn das Aufräumen misslingt, bleibt
nur eine Regel zurück statt einer fehlenden Tabelle — reparierbar, ohne
dass man erst herausfinden muss, welcher Test wann was umbenannt hat.

**Regeln.**

1. **Ein Test darf keine Struktur verändern, deren Wiederherstellung er
   selbst garantieren muss.** `finally` läuft nicht, wenn der Prozess
   stirbt. Was die Umgebung für andere Tests zerstören kann, gehört in
   eine Transaktion mit `ROLLBACK` oder in eine Form, deren Rückstand
   harmlos ist.
2. **Fehlermeldungen nach einem beschädigten Testlauf zeigen auf die
   Symptome, nicht auf die Ursache.** Wenn plötzlich viele Suiten
   scheitern, die nichts gemeinsam haben außer der Datenbank, ist die
   erste Frage nicht „was ist am Code kaputt", sondern „was hat der letzte
   Lauf hinterlassen".

## Eine Restlaufzeit, die Arbeit mitzählt, die dieser Lauf nicht anfassen kann (03.08.2026)

**Symptom.** Ein Lauf meldete eine Viertelstunde lang „rest: 4 h 06 min", die Zahl bewegte
sich kaum — und dann endete er schlagartig nach elf Minuten mit `status: 'ok'`, `ok: 82`,
`notiz: 'Schlange leer'`. Beides stimmte. Nur beschrieben sie nicht dasselbe.

**Ursache — zwei Fehler übereinander.**

1. `offen` zählte **alle** unerledigten Posten. `sync.posten_holen()` nimmt aber nur, was
   `faellig_ab <= now()` erfüllt (Migration 0021). An dem Abend lagen 1.778
   FoodNotify-Posten auf den Folgetag vertagt, weil deren Tagesbudget schon **vor** dem
   Start erschöpft war (40.003 von 40.000). Dieser Lauf konnte sie per Definition nicht
   anfassen — die Schätzung rechnete sie trotzdem mit.
2. Die Budgetgrenze war `config.TAGESBUDGET`, also **LINAs**. Seit dem 02.08.2026 hat jeder
   Anbieter sein eigenes (10.500 gegen 40.000). Die „4 h 06 min" waren exakt
   `1.795 / 10.500 × 24 h`: FoodNotify-Posten, geteilt durch LINAs Tagesbudget. Eine Zahl
   über zwei Systeme, von denen keines so arbeitet.

Weil der Budget-Term den Tempo-Term überstieg, hing die Anzeige allein an einer Zahl, die
sich je Posten um eins verringerte — daher die Unbeweglichkeit. Real zu tun hatte der Lauf
82 LINA-Posten; nach elf Minuten war er fertig.

**Und derselbe Fehler noch einmal, eine Ebene tiefer.** Nach dem Fix stand da wieder
„4 h 05 min" — diesmal aus dem **Tempo**-Term. Der maß **ein** gemitteltes Tempo für beide
Anbieter: die ersten 50 Posten des Laufs waren LINA (8 s je Posten, die Personalkosten
allein 20 s), und diese Zahl wurde auf eine Schlange angewandt, die zu 98 % aus FoodNotify
bestand — dort sind es 1,2 s. Ein Sechstel der Wahrheit, mit derselben Selbstsicherheit
vorgetragen. Dass die Zahl beide Male fast gleich herauskam, ist Zufall und war das
Verwirrendste daran.

**Und ein drittes Mal, im Fix selbst.** Die erste Fassung des getrennten Tempos lieh einem
Anbieter ohne eigene Messung das Tempo des anderen — „eine geliehene Zahl ist besser als
keine". Der nächste Lauf führte es sofort vor: wieder elf Minuten „4 h 06 min", weil
FoodNotify **1.794 der 1.809 fälligen Posten** stellte und noch keinen einzigen gemessen
hatte. Eine geliehene Zahl ist eben keine Messung. Hat ein Anbieter fällige Arbeit, aber
keine eigene Messung, gibt es jetzt **gar keine** Schätzung — dieselbe Entscheidung, die
schon für den allerersten Posten galt.

**Behebung.** `fortschritt` zählt jetzt getrennt nach Anbieter und **nur Fälliges**
(`marke_key IS NULL` = LINA, wie in der Schleife). Der Budget-Term nimmt je Anbieter seine
eigene Grenze und den langsameren von beiden — sie teilen sich eine Schleife. Der
Tempo-Term misst ebenfalls je Anbieter und rechnet als Summe: LINA-Posten mal LINA-Tempo
plus FoodNotify-Posten mal dessen Tempo. Was vertagt ist, steht als eigenes Feld `vertagt` daneben: die
Zahl ist richtig, sie ist nur keine Restlaufzeit.

Dazu heißt „Schlange leer" nur noch dann so, wenn die Schlange leer ist. Liegt Arbeit
vertagt herum, sagt die Notiz das mit Anzahl und Datum.

**Regeln.**

1. **Eine Fortschrittsanzeige muss dieselbe Auswahl treffen wie der Arbeiter.** Wer
   `faellig_ab` beim Holen filtert und beim Zählen nicht, zählt Arbeit, die es für diesen
   Lauf nicht gibt. Der Filter gehört an beide Stellen oder an keine.
2. **Getrennte Grenzen brauchen getrennte Rechnungen.** Als LINA und FoodNotify sich ein
   Budget teilten, war eine Zahl richtig. Seit sie es nicht mehr tun, ist dieselbe Zahl
   eine Vermischung — und sie fällt nicht auf, weil sie plausibel aussieht. Das gilt für
   jede Grenze, die sich getrennt hat: Budget **und** Takt. Wer nur die eine nachzieht,
   hat den Fehler halb behoben und merkt es an einer Zahl, die sich kaum bewegt hat.
3. **Eine geliehene Zahl ist keine Messung.** Ein Rückfall auf einen fremden Messwert ist
   dort vertretbar, wo er eine Kleinigkeit überbrückt — nicht dort, wo der ungemessene Teil
   die Mehrheit stellt. Dann ist er eine Erfindung mit Nachkommastelle. Lieber kein Wert:
   ein fehlendes Feld liest sich als „weiß ich noch nicht", eine falsche Zahl nicht.
4. **Ein Lauf, der nichts Fälliges findet, ist nicht fertig.** „Leer" und „nichts fällig"
   sehen im Log gleich aus und bedeuten das Gegenteil: einmal ist die Arbeit getan, einmal
   liegt sie noch da. Wer den Unterschied nicht schreibt, sucht am nächsten Tag nach
   verlorenen Daten.

## 4,44e-16 ist keine Menge — und riss eine ganze Bestellung mit (03.08.2026)

**Symptom.** Vier `fn:bestellpositionen`-Posten hingen mit bis zu **neun** Versuchen im
Backoff, HTTP-Status 200, Fehlertext `error: numeric field overflow`. Die Antwort war in
Ordnung, das Schreiben nicht.

**Ursache.** FoodNotify bildet `adjustedQuantity` offenbar als Differenz zweier
Fließkommazahlen. Kommt glatt null heraus, steht in der Antwort nicht `0`, sondern der Rest
der Rundung: `4.4408920985006262e-16`. In JavaScript ist dieser Wert **truthy** — er rutschte
durch die `menge &&`-Prüfung des Stückpreises. Danach: `156,44 / 4,44e-16 = 3,5 · 10^17`.
`numeric(14,6)` trägt acht Vorkommastellen, Postgres bricht ab.

Und es fiel nicht die Position um, sondern die **ganze Bestellung samt Kopf** — Laden ist
eine Transaktion. Eine einzelne Zahl aus dem Rundungsrauschen kostete vier vollständige
Bestellungen.

Ein zweiter Weg in denselben Überlauf lag daneben: aus derselben Menge wurde
`menge × Gebinde × Inhalt` gerechnet, und war das Ergebnis knapp über null, galt es als
Gesamtmenge — dann wäre auch `preis_je_einheit` explodiert.

**Behebung.** Beträge unter `1e-6` gelten beim Lesen der Menge als null (`nullFalls0`);
darunter liegt keine Bestellmenge, die jemand aufgibt, und so weit rundet die Datei ohnehin.
Zweite Verteidigungslinie ist `jeEinheit()`: ein Quotient, der nicht in `numeric(14,6)`
passt, wird **nicht geschrieben**. Eine fehlende Zahl ist besser als ein abgebrochener
Import, und die Position steht mit ihrer Menge weiterhin da.

**Regeln.**

1. **`x &&` prüft nicht auf „ungleich null", sondern auf „truthy".** Jede Zahl aus einer
   fremden Fließkommarechnung kann numerisch null sein und trotzdem durchkommen. Wer damit
   dividiert, braucht eine Schranke, keine Wahrheitsprüfung.
2. **Ein Ausreißer darf nur seine eigene Zeile kosten.** Steht das Laden in einer
   Transaktion, nimmt ein Spaltenüberlauf alles mit, was daneben stand. Was nicht in die
   Spalte passt, gehört vorher abgefangen — im Transformer, nicht in Postgres.
3. **Die Spaltenbreite ist eine Zusicherung, die der Transformer einhalten muss.**
   `numeric(14,6)` heißt „unter 10^8". Wer das nur in der Migration weiß und nicht im Code,
   erfährt es beim ersten echten Beleg.

## Ein 403 auf einer Kostenstelle legte eine ganze Marke still (03.08.2026)

**Symptom.** 584 offene FoodNotify-Posten der Marke Enchilada lagen 24 Stunden auf
Wiedervorlage. Auslöser: **zwei** Aufrufe mit HTTP 403.

**Ursache.** Der Client stuft 403 wie 429 als Sperre ein, und der Worker vertagt bei einer
Sperre **alle** offenen Posten der Marke. Das ist für 429 richtig („zu schnell" gilt für den
Zugang) und für 403 falsch: nachgemessen am 03.08.2026 antwortet Kostenstelle 11805 dem
Enchilada-Zugang mit 403, während **dieselbe Anmeldung** 10059 und 10064 unmittelbar danach
fehlerfrei liefert. FoodNotify betreibt in einem Mandanten auch Betriebe, die uns nicht
gehören — 403 heißt dort „diese Kostenstelle nicht", nicht „dieser Zugang nicht".

Ein einzelner fehlender Anspruch hielt damit einen ganzen Backfill an.

**Behebung.** Ein 403 vertagt nur noch **seinen** Posten (24 h, nicht aufgeben: ein Anspruch
kann nachgetragen werden, und ein Aufruf am Tag kostet nichts). Die Marke arbeitet weiter.
Die Gegenprobe ist `fehlerInFolge++`: sagt der Zugang wirklich überall nein, stoppt der Lauf
nach `ABBRUCH_NACH_FEHLERN` — dann liegt es am Konto und nicht an einer Kostenstelle.
429 und Anmeldefehler bleiben marken-weit.

**Regeln.**

1. **403 und 429 sind verschiedene Antworten.** „Du darfst das nicht" gilt für eine
   Ressource, „du bist zu schnell" für den Zugang. Wer beide gleich behandelt, macht aus
   einer fehlenden Berechtigung einen Betriebsausfall.
2. **Bevor eine Sperre auf viele Posten wirkt, muss die Gegenprobe im Code stehen.** Ob der
   Zugang oder die Ressource gemeint ist, entscheidet der nächste Aufruf auf eine andere
   Ressource — nicht die Vermutung beim Schreiben der Fehlerbehandlung.

## Eine Zeile, die in sich stimmt und trotzdem falsch ist (03.08.2026)

**Symptom.** Die Karte „Einkaufspreise im Verlauf" zeigte **48.400 €/kg
für Kaffee**. Nicht als Ausreißer weit unten, sondern ganz oben, wo man
zuerst hinsieht.

**Erste Ursache, behoben.** `totalUnitQuantity` entspricht normalerweise
`menge × packagingQuantity × unitQuantity` — an 310.032 von 310.761
Positionen bestätigt. Bei 2.116 von 20.750 Waren weicht es ab. Die
Transformation rechnet die Menge seither selbst und verweigert den Preis,
wo beides sich widerspricht.

**Zweite Ursache, die schwerere.** Das reichte nicht. FoodNotify liefert
für dieselbe Ware *beide* Felder falsch — und dann ist die Zeile **in sich
stimmig**:

```
packagingQuantity 50, unitQuantity 0,007    →  0,35 kg  →     38 €/kg
packagingQuantity  1, unitQuantity 0,00035  →  0,00035 kg → 48.400 €/kg
```

`1 × 1 × 0,00035 = 0,00035`. Die Rechnung geht auf. Für sich betrachtet
ist keine der beiden Zeilen widerlegbar — erst **nebeneinander**: dieselbe
Ware, derselbe Lieferant, Faktor 1.275 im Preis.

**Warum auch das nicht reichte.** Der Vergleich muss über den *Namen*
laufen, nicht über die Warennummer: derselbe Kaffee trägt acht
verschiedene `ware_key`, und innerhalb einer Nummer ist der Fehler
konsistent — alle elf Zeilen bei 48.400 €/kg, der Median genauso hoch,
nichts fällt auf. Und selbst dann bleibt ein Rest: „Entcoffeiniert" gegen
„Ent**k**offeiniert" sind zwei Namen, und in der kleineren Gruppe ist der
Fehler durchgängig.

**Die Lösung war, die Kennzahl zu wechseln.** Der Preis **je Gebinde**
braucht nur `sumPrice` und `adjustedQuantity` — beide sauber. Median
14,36 € über 310.496 Positionen, dreizehn Werte über 1.000 €. Der Preis je
Kilo hängt an einer Stammdatenangabe, die der Lieferant pflegt und
niemand prüft; der Gebindepreis hängt an dem, was auf der Rechnung steht.

**Regeln.**

1. **Eine Zeile, die in sich stimmt, kann trotzdem falsch sein.** Wo alle
   Felder zueinander passen, aber gegen ihresgleichen nicht, hilft keine
   Zeilenprüfung — nur der Vergleich mit der Verteilung.
2. **Die Prüfung gehört dorthin, wo der Vergleich möglich ist.** Beim
   Laden einer einzelnen Position ist die Verteilung noch nicht bekannt.
   Deshalb Nachlauf (`src/sync/einkaufspreis.ts`), nicht Ladepfad.
3. **Wenn eine Kennzahl an einem unzuverlässigen Feld hängt, wechsle die
   Kennzahl — nicht den Filter.** Man kann lange an Schwellen feilen. Die
   bessere Frage ist, ob es eine Zahl gibt, die dasselbe beantwortet und
   weniger fremde Annahmen braucht. „Was kostet ein Karton?" ist ohnehin
   die Frage, die im Einkauf gestellt wird.
4. **Was ausgeschlossen wird, muss sichtbar bleiben.**
   `mart.einkauf_pruefung` zeigt jede verworfene Position mit Grund und
   dem üblichen Preis daneben. Eine stille Kürzung liest sich wie
   Vollständigkeit.

## 320 Bestellungen mit Kopf und ohne eine einzige Position (03.08.2026)

**Symptom.** Ab 21:00 UTC stieg der Anteil HTTP 500 bei `fn:bestellpositionen` von 0 auf
30 %, im Log lief „posten aufgegeben" im Minutentakt. Nach vier Versuchen gibt der Worker
einen Posten endgültig auf — 266 Stück, und in `core.bestellung` stehen jetzt **320 von
28.047 Bestellungen (1,1 %) mit Kopf, aber ohne eine einzige Position**.

**Ursache — und die falsche Fährte zuerst.** Der Anstieg sah nach Überlastung aus: er kam
plötzlich, mitten in einem Backfill, der seit Stunden lief. Die naheliegende Reaktion wäre
gewesen, den Takt zu drosseln. Nachgemessen ist es das Gegenteil einer Lastfrage:

| in 6 Stunden gemessen | |
|---|---|
| Bestellungen, die nach einem 500 doch noch geladen wurden | **0** |
| Bestellungen, die bei allen vier Versuchen 500 lieferten | **271** |
| Bestellungen ohne einen einzigen 500 | 3.821 |

Ein 500 ist hier **bestellungsbezogen und deterministisch**. Bestimmte Bestellungen bringen
FoodNotifys `/change`-Endpunkt zu Fall, gleich wie langsam man fragt. Der Sprung um 21:00
war kein Lastsignal, sondern eine Zeitregion der Historie mit vielen solcher Bestellungen —
der Backfill läuft rückwärts durch die Jahre, und 2023 und 2025 sind besonders betroffen
(74 und 88 Fälle, fast alle bei Enchilada).

**Was daraus folgt.** Zwei Dinge, die sich widersprechen könnten und es nicht tun:

1. Der Takt darf schneller werden — das Fehlerbild sagt nichts über Belastbarkeit.
2. Die 266 Bestellungen sind **endgültig weg**, und zwar leise: `core.bestellung` trägt
   Nummer, Datum, Lieferant und Summe, nur die Positionen fehlen. Eine Auswertung über
   Warenpreise sieht 27.727 Bestellungen und merkt nicht, dass 320 fehlen.

**Offen.** Ein erneuter Versuch kostet vier Aufrufe je Bestellung und liefert nach heutigem
Stand nichts — deshalb bleiben sie aufgegeben. Was fehlt, ist eine **Prüfsicht**, die
Bestellungen ohne Positionen sichtbar macht, statt sie nur im Log zu haben. Ohne die ist es
genau der Fehler, vor dem dieser Katalog oben warnt: eine Zahl, die plausibel aussieht und
unvollständig ist.

**Regeln.**

1. **Bevor man wegen einer Fehlerhäufung drosselt, prüft man, ob der Fehler wiederholbar
   ist.** „Klappt beim zweiten Versuch" und „klappt nie" sehen in einer Fehlerquote gleich
   aus und bedeuten das Gegenteil. Eine Quote je Zeit misst Last, eine Quote je *Objekt*
   misst Daten.
2. **Ein aufgegebener Posten ist ein Datenverlust und gehört nicht nur ins Log.** Der Lauf
   meldet danach weiterhin „ok" — die Lücke steht in einer Tabelle, die niemand ansieht.

## Von Grund auf migriert bricht die Kette — obwohl der laufende Server sauber ist (04.08.2026)

**Symptom.** Bei der Arbeit an Migration `0044` sollte der Ende-zu-Ende-Test einmal gegen
eine wirklich frische Datenbank laufen, nicht gegen den laufenden Entwicklungsserver.
`createdb` plus `bun run migrate` bricht ab:

```
error: column p.gebinde does not exist
Migration 0039_betriebsstatus_und_plausibilitaet.sql fehlgeschlagen
```

**Ursache.** `migrations/0039_betriebsstatus_und_plausibilitaet.sql` liest eine Spalte
`gebinde`, die erst `migrations/0041_einkaufspreis_gebinde.sql` einführt — numerisch
SPÄTER, aber der Migrations-Runner wendet Dateien in alphabetischer Namensreihenfolge an
(`db/migrate.ts`, dieselbe Regel, die AGENTS.md schon für die `0009`-Kollision
dokumentiert). Auf einer leeren Datenbank angewendet, sieht `0039` also eine Spalte, die es
in dieser Reihenfolge noch nicht gibt.

Der laufende Entwicklungsserver (`lina`) ist davon **nicht betroffen** — dort wurden beide
Dateien seinerzeit in der Reihenfolge angewendet, in der sie tatsächlich entstanden sind
(vermutlich nicht die heutige alphabetische), und `public.schema_migration` merkt sich nur
„angewendet ja/nein" je Dateiname, nicht die Reihenfolge. Der Fehler zeigt sich ausschließlich
beim **Nachspielen der ganzen Historie auf einer leeren Datenbank** — also genau bei einem
Restore, einem neuen Dokploy-Deployment oder einer neuen CI-Datenbank.

**Wie diese Migration trotzdem verifiziert wurde.** Nicht durch Reparatur der alten Kette
(„Bereits angewendete Dateien nie ändern", AGENTS.md) — stattdessen ein `pg_dump
--schema-only` vom laufenden `lina`-Server in eine Wegwerf-Datenbank, `schema_migration`
kopiert, `bun run migrate` meldet „aktuell", der Ende-zu-Ende-Test läuft grün. Das prüft die
NEUE Migration `0044` gegen den echten Zielzustand, umgeht aber bewusst das eigentliche
Problem.

**Was offen bleibt.** Ein `dropdb && createdb && bun run migrate` — der Weg, den ein echter
Restore oder ein frischer Server nehmen würde — funktioniert heute nicht. Das betrifft direkt
den Punkt „Restore testen, nicht nur das Backup" in `docs/offene-punkte.md`. Reparieren
hieße entweder die betroffenen Dateien inhaltlich zusammenlegen (wie am 26.07.2026 schon
einmal für zehn ältere Migrationen gemacht) oder eine der beiden 0039-Dateien so
umzunummerieren, dass die alphabetische und die tatsächliche Abhängigkeitsreihenfolge wieder
übereinstimmen — beides nur mit Blick auf `public.schema_migration` der echten Datenbank,
nicht blind.

## Ein Befehl, der laut Dokumentation nur einen Server startet, schrieb sofort nach Produktion (10.08.2026)

**Symptom.** Ein Agent rief `bun run metabase/uebernehmen.ts` auf, um die neu gebauten
Kartendefinitionen prüfen zu lassen — die Prüfungen (Überlappung, Mindesthöhe, tote und
taube Filter, Klickziele) laufen ganz am Anfang und werfen, bevor irgendetwas angelegt wird.
Erwartet wurde nach `docs/dashboards.md` ein Server auf `:8899` und ein Browserschritt.
Stattdessen meldete die erste Zeile:

```text
Übernahme direkt gegen https://cf-analytics.brainfood.technology als importer@brain.food
```

Der Lauf schrieb rund vierzig Karten in die Produktivinstanz, bevor er abgebrochen wurde.

**Ursache.** `uebernehmen.ts` hat seit einer späteren Änderung zwei Betriebsarten: sind
`METABASE_USER` und `METABASE_PASSWORD` gesetzt, meldet sich das Skript selbst an und
überträgt ohne Browser; nur ohne diese Variablen startet es den Server auf `:8899`. In
`.env` sind beide gesetzt. `docs/dashboards.md`, `docs/metabase.md` und `AGENTS.md`
beschrieben ausschließlich den älteren Weg.

**Warum es folgenlos blieb — und warum das kein Verdienst ist.** Die Übertragung ist
idempotent (jede Karte wird über ihren `[key:...]` gefunden und überschrieben), und die
vierzig betroffenen Karten hatten sich nicht geändert: sie wurden mit ihrer eigenen
Definition überschrieben. Ein abgebrochener Lauf hinterlässt deshalb keinen kaputten Stand,
sondern einen unvollständigen — der nächste vollständige Lauf stellt ihn her. Wäre in
derselben Änderung eine bestehende Karte umgebaut worden, stünde die Produktivinstanz jetzt
halb auf dem alten und halb auf dem neuen Stand.

**Was ihn künftig verhindert.** Die Warnung steht jetzt an beiden Stellen, an denen der
Befehl dokumentiert ist (`docs/dashboards.md`, `docs/metabase.md`), und `AGENTS.md` nennt
`uebernehmen.ts` nicht mehr „braucht Browser". Wer nur die Definitionen prüfen will, nimmt
`bun test metabase/karten.test.ts` — der lässt Postgres über jede Karte urteilen, einmal
ohne und einmal mit gesetzten Filtern, und fasst Metabase nicht an.

**Die allgemeine Lehre.** Ein Befehl, dessen Dokumentation einen Zwischenschritt verspricht
(„dann im Browser klicken"), wird als ungefährlich gelesen. Fällt der Zwischenschritt später
weg, ist die veraltete Zeile in der Dokumentation nicht nur ungenau — sie ist eine
Einladung.

## Ein Importer, der die Hälfte des Imports nicht kennt (10.08.2026)

**Symptom.** Keins. Der Sync-Lauf meldete „ok", die Bewertungen waren tagesaktuell, der
Container lief. Aufgefallen ist es nur, weil jemand fragte, ob der Sync die neuen
Yext-Auswertungen synchron hält.

Nachgemessen auf der Produktivdatenbank:

| Tabelle | Zeilen |
|---|---|
| `core.bewertung` | 174.115 |
| `core.bewertung_stand` | 2.819 |
| `core.bewertung_thema` | **0** |
| `core.bewertung_antwort` | **0** |
| `core.bewertung_note` | **0** |

**Ursache.** Migration `0050` brachte den Analytics-Import (Themen, Antwortverhalten,
Notenverteilung, Sichtbarkeit). `analyticsLaden` wurde in `src/yext.ts` eingehängt — dem
Befehl von Hand — und nirgends sonst. `src/yext/nachlauf.ts`, das der Sync ausführt, kannte
die Funktion nicht. Es gab damit keinen Pfad, auf dem diese vier Auswertungen jemals von
selbst geladen worden wären.

**Warum es niemandem auffiel.** Die Karten dazu waren gerade erst provisioniert; eine leere
Karte kurz nach dem Bau liest sich als „läuft noch an". Und der Zeitstempel des Yext-Laufs
war frisch — der Nachlauf lief ja, er lud nur die Hälfte.

**Der teurere Fall wäre der gewesen, der beinahe eintrat.** Hätte jemand `bun run yext`
einmal von Hand ausgeführt, stünden dort Zahlen — und sie wären dort stehen geblieben,
während die Bewertungen daneben weiterliefen. **Ein eingefrorener Wert sieht aus wie ein
gepflegter.** Eine leere Tabelle stellt wenigstens eine Frage.

**Was ihn künftig verhindert.** Drei Dinge, weil eines zu wenig ist:

1. `analyticsLaden` hängt jetzt am Nachlauf — in eigenem `try` und nach `laufMerken`, damit
   ein Fehler dort nicht die rund 400 bereits erfolgreichen Stand-Aufrufe entwertet.
2. `src/yext/nachlauf.test.ts` prüft **statisch**, dass jede exportierte `*Laden`- oder
   `*Fuellen`-Funktion aus `laden.ts` und `analytics.ts` im Nachlauf vorkommt — und dass der
   Nachlauf selbst in `sync.ts` aufgerufen wird. Gegen den Stand vor der Reparatur
   ausprobiert: der Test wäre rot gewesen und hätte `analyticsLaden` beim Namen genannt.
3. `/status` hat eine Prüfung `yext` bekommt. Vorher meldete sie zu Yext **gar nichts** — ein
   abgelaufener Schlüssel oder eine geänderte Antwortstruktur hätte sich nur durch eine
   Bewertungsampel gezeigt, die sich nicht mehr bewegt. Die bewegt sich ohnehin träge.

**Die allgemeine Lehre — es ist dieselbe wie am 02.08.2026, eine Ebene tiefer.** Damals war
es ein zweiter Zeitplan, der ausfiel und LINA acht Tage stillstehen ließ. Diesmal ein
zweiter *Einstiegspunkt*: ein Importer mit einem Weg für Menschen und einem für die
Automatik, und neue Arbeit landete nur auf dem ersten. **Ein Importer ohne Arbeit sieht
genauso aus wie einer, der fertig ist** — und ein Importer, der nur die Hälfte seiner Arbeit
kennt, ebenfalls.

---

## 11.08.2026 — drei Fallen, die beim Nachmessen der Round-Table-Lücken auffielen

Alle drei haben eines gemeinsam: sie melden sich nicht. Es gibt keinen Stacktrace, nur eine
Zahl, die plausibel aussieht.

### `sum(umsatz_netto)` auf `core.umsatzbericht_tag` zählt doppelt

**Symptom.** Zurückgerechnete Arbeitsstunden waren rund doppelt so hoch wie plausibel; der
daraus abgeleitete Stundenlohn lag bei 10,93 € — unter dem Mindestlohn. Die Zahl sah nur
*etwas* zu niedrig aus, nicht offensichtlich falsch.

**Ursache.** Die Tabelle führt je Betrieb und Tag **drei** Zeilen: die Gesamtzeile
(`hauptsparte_key IS NULL`) und je eine für Speisen und Getränke. Ein `sum()` über die
Tabelle addiert den Tag zu sich selbst.

```sql
SELECT CASE WHEN hauptsparte_key IS NULL THEN 'GESAMT' ELSE 'Sparte' END, count(*), sum(umsatz_netto)
  FROM core.umsatzbericht_tag WHERE geschaeftstag >= DATE '2026-01-01' GROUP BY 1;
-- GESAMT  30456  66.950.204
-- Sparte  60771  46.971.209   <- addiert sich mit dazu
```

**Was ihn verhindert.** `mart.umsatz_tag` filtert `hauptsparte_key IS NULL AND
verkaufsstelle_key IS NULL` und ist dafür da. **Für Umsatzsummen immer die `mart`-Sicht
nehmen, nie die `core`-Tabelle.** Nach der Korrektur lag der implizite Stundenlohn bei
21,12 € im Median.

**Verschärfend:** Speisen + Getränke ergeben *nicht* den Gesamtumsatz — 2026 fehlen 29,8 %,
weil 4.088 Artikel keiner Warengruppe zugeordnet sind. Beide Fallen zusammen können sich
gegenseitig verdecken.

### `core.personalkosten.pek_*` ist auf Tagesebene keine Quote

**Symptom.** `pek_gesamt` erreicht Werte bis 717 — als Prozentsatz sinnlos, aber die
Spalte heißt wie eine Quote und die zugehörigen Schwellen (29/35/50) sind Prozentwerte.

**Ursache.** Wir fragen `getPersonalkosten` je Tag ab. LINA bildet den Zähler
(Personalkosten) offenbar **seit Monatsanfang kumuliert**, den Nenner aber aus dem
angefragten Tag. Damit wächst der Wert linear mit dem Monatstag:

| Monatstag | Median `pek_gesamt` | Median `eff_gesamt` |
|---:|---:|---:|
| 1 | 43,8 | 55,7 |
| 15 | 422,8 | 52,3 |
| 31 | 717,6 | 60,1 |

`eff_*` bleibt flach — das ist die Kontrolle, die zeigt, dass nicht der ganze Abruf kaputt
ist, sondern genau dieses Feld.

**Was ihn verhindert.** Für die Personalquote **`persoog_bwa`** nehmen: er stimmt mit dem
BWA-Prozentwert exakt überein (Median-Abweichung 0,000 pp). `pek_*` je Tag nur benutzen, wer
die Kumulation ausdrücklich mitrechnet — `pek(d)/100 × Umsatz(d)` ergibt die aufgelaufenen
Personalkosten des Monats, mit rund 15 % Streuung gegen die BWA. `eff_*` ist von alldem
nicht betroffen und trägt die Stundenrechnung.

**Nachtrag 29.09.2026 — der Befund stand hier, die Karten zeigten ihn trotzdem.** Zwei Karten
lasen die Tageszeilen weiter als Quote: `pe_bereich` auf *Personal — Kosten und Effektivität*
roh (im Klon `lina_mgmt`, 177.913 Tageszeilen: „Service %" im Mittel **206**, Maximum 20 Mio.),
und `dd_betrieb_personal` auf ③ Betrieb als Median über Tage mit `pek_gesamt <= 200`. Der
Filter ließ bei aufgelaufenem Zähler praktisch nur die ersten Monatstage durch — der Median
war der des Monatsanfangs, und der Kommentar darüber nannte noch die widerlegte Ursache
(„Tagesumsatz im Nenner"). Beide lesen jetzt `mart.personal_bereich_monat` (Monatsabruf,
`0129`), die Ampeln fertig aus `round_table_monat`. **Lehre:** Ein Befund über eine Spalte ist
erst erledigt, wenn `grep -rn "<spalte>" metabase/ mcp/src` keine Karte mehr zeigt, die sie
anders liest. Aufgefallen beim Suchen nach direkten `ampel.bewerte()`-Aufrufen nach `0129`.

### Vierzehn Gästezahlen sind keine Gästezahlen

**Symptom.** „Umsatz je Gast" und jede Bewertungsquote lagen konzernweit um Größenordnungen
daneben, während die Mediane je Betrieb stimmten.

**Ursache.** Einzelne Zeilen tragen im Feld `gaeste` einen Betrag statt einer Anzahl:

```sql
SELECT b.name, u.geschaeftstag, u.gaeste, round(u.umsatz_netto), u.rechnungen
  FROM mart.umsatz_tag u JOIN core.betrieb b USING (betrieb_key)
 WHERE u.geschaeftstag >= DATE '2026-01-01' AND u.gaeste > 100000;
-- Aposto Aalen, 27.07.2026: 46.126.263 Gaeste bei 331 Rechnungen
```

Vierzehn Zeilen 2026, sieben Betriebe. Es sind zu wenige, um in einer Zählung aufzufallen,
und sie zerstören jede Summe.

**Was ihn verhindert.** Bei jeder Gästeauswertung `gaeste BETWEEN 1 AND 10000` filtern und
den Ausschluss benennen. Ein Median hätte den Fehler nie gezeigt — deshalb bei
Gästekennzahlen **immer auch die Summe gegenrechnen**.

---

## 11.08.2026 — fünf Fallen aus dem Bau des Ladenakte-Imports

Vier davon hat erst das Testen gezeigt, eine hat mich beim Arbeiten selbst erwischt.

### `bun run migrate` liest `DATABASE_URL` — auch wenn `TEST_DATABASE_URL` davorsteht

**Symptom.** `TEST_DATABASE_URL=postgresql://…/lina_test bun run migrate` meldete
„apply 0053, apply 0054". Angewendet wurden sie auf **`lina`**, die Produktivdatenbank.

**Ursache.** Der Migrationsrunner liest `config.DATABASE_URL`. `TEST_DATABASE_URL` kennt
nur die e2e-Testdatei. Eine Umgebungsvariable davorzuschreiben, die niemand liest, sieht
aus wie eine Absicherung und ist keine.

**Folgen hier: keine.** Beide Migrationen legen nur an. Der Bestand war unverändert
(1.327.233 Umsatzzeilen, 141 Betriebe), die neuen Tabellen leer, `payload_text` überall
NULL. Es war genau das, was der Deploy ohnehin getan hätte — aber es war nicht die Absicht,
und bei einer Migration mit `UPDATE` oder `DROP` wäre es teuer geworden.

**Was ihn verhindert.** Wer eine Migration gegen eine andere Datenbank fahren will, setzt
`DATABASE_URL` — nichts anderes wirkt:

```bash
DATABASE_URL=postgresql://postgres@localhost/lina_test bun run migrate
```

Und vorher hinsehen, wohin es geht: `psql -tAd <db> -c "select current_database()"`.

### Eine leere Testdatenbank ist nicht dasselbe wie ein Schema-Klon

**Symptom.** `createdb lina_test && bun run migrate` bricht ab. Danach: sechs e2e-Tests
scheitern, obwohl der Code stimmt.

**Ursache, zwei Schichten.** Erstens lassen sich die Migrationen auf einer leeren Datenbank
nicht abspielen (bekannt seit `0039`). Der Ausweg ist ein Schema-Klon:

```bash
dropdb --if-exists lina_test && createdb lina_test
pg_dump --schema-only --no-owner --no-privileges lina | psql -q -d lina_test -v ON_ERROR_STOP=1
```

Zweitens — und das ist die eigentliche Falle — bringt `--schema-only` die **Seed-Zeilen der
Migrationen nicht mit**. `core.marke` hat in der Produktivdatenbank vier Zeilen und im Klon
null; dasselbe gilt für `core.belegart` und `manual.belegarchiv_soll`. Tests, die auf
Stammdaten aufsetzen, scheitern dann an der Umgebung und sehen aus wie Codefehler.

**Was ihn verhindert.** Ein Test, der Stammdaten braucht, **legt sie selbst an**, statt sie
in der Datenbank vorauszusetzen — so macht es die Ladenakte-Suite mit `core.belegart`.
Und wer sechs rote Tests sieht, prüft zuerst gegen den unveränderten Stand
(`git stash`), bevor er den eigenen Code verdächtigt.

### Die zweite Attrappe in derselben Testdatei redet ins Leere

**Symptom.** Vier Ladenakte-Tests liefen einzeln grün und meldeten im Dateilauf drei Fehler.

**Ursache.** `config` wird beim **ersten** Import eingefroren; im Dateilauf ist das die
Attrappe der ersten Suite. Eine spätere Suite startet ihre eigene auf einem anderen Port,
der Client zeigt aber weiter auf den alten. Alle Aufrufe laufen ins Leere — und weil sie
als gewöhnliche Postenfehler ankommen, sieht es nach einem kaputten Lader aus.

**Was ihn verhindert.** Jede Suite, die eine eigene Attrappe startet, zieht die Basis-URL
ausdrücklich nach:

```ts
;(config as { LINA_BASE_URL: string }).LINA_BASE_URL = mock.url
```

Dieselbe Wurzel wie die bekannte `-t`-Falle weiter oben: **eine eingefrorene Konfiguration
und mehrere Testdateien in einem Prozess.**

### LINA schreibt „nicht zugeordnet" auf zwei Arten in dasselbe Feld

**Symptom.** `kreditor_konto IS NOT NULL` zählte 61 von 61 Belegen — obwohl nur 20 ein
Kreditorenkonto haben.

**Ursache.** `kreditor_account` kommt **im selben Ordner gemischt** als leere Zeichenkette
und als Zahl `0`: 33-mal Text, 28-mal Zahl. Dasselbe bei `seller_id`, `cost_account`,
`cost_account7` und `cost_account0`. Wer nur auf `null` prüft, speichert `""` und `"0"` als
Werte.

**Warum das teuer wäre.** `"0"` ist ein Konto, das es nicht gibt. Jede Gruppierung nach
Kreditor bekäme einen erfundenen Sammelposten, der bei 394.552 Eingangsrechnungen der
grösste von allen wäre — und völlig plausibel aussähe.

**Was ihn verhindert.** `kontoZuNull()` in `src/ladenakte/laden.ts`: leer, `-` und `0`
werden NULL. Der e2e-Test prüft die Zahl (20), nicht bloss „nicht leer".

### Ein Tausenderpunkt zu viel, und die Zahl ist um Faktor 1000 daneben

**Symptom.** Im eigenen Test aufgefallen, bevor etwas lief: `deutscheZahl('1.234.56')`
lieferte `123456`.

**Ursache.** Das erste Muster war `^-?[\d.]+(,\d+)?$` — es akzeptiert beliebig viele Punkte
und wirft sie beim Umwandeln weg. Aus einer verstümmelten Zahl wird so eine plausible.

**Was ihn verhindert.** Tausenderpunkte müssen echte Dreiergruppen sein:
`^-?(\d{1,3}(\.\d{3})*|\d+)(,\d+)?$`. Was nicht passt, wird **NULL statt geraten** — und
NULL fällt in einer Geldspalte auf, eine falsche Zahl nicht.

## 12.08.2026 — drei Fehler, die der erste Ladenakte-Lauf ans Licht brachte

Der Erstlauf im Container (Lauf 83, 03:02–05:16 Uhr) meldete 1240 erledigte Posten und
17 Fehler. Alle drei Ursachen lagen im eigenen Code. Zwei davon standen im Protokoll, die
dritte nicht — sie hätte sich erst im September gezeigt, und dann als Zahl, die stehen
bleibt.

### Ein einziges NUL-Zeichen nimmt einen ganzen Belegordner mit

**Symptom.** 14-mal `la:belegliste` mit `error: unsupported Unicode escape sequence`.
Nicht ein Beleg dieser Ordner ist angekommen.

**Wie viele Ordner das sind, weiss niemand.** Vierzehn Fehlerzeilen sind nicht vierzehn
Ordner: der Fehlerweg setzt `faellig_ab` auf 2,5 bis 7,5 Minuten, und der Lauf dauerte
2 h 14 min — derselbe Ordner ist also mehrfach drangekommen. `src/sync/worker.ts:576`
loggt als einzige der drei Fehlerzeilen weder `postenId` noch `versuche`, deshalb ist die
Zahl aus dem Protokoll nicht zu gewinnen. Sie steht in der Warteschlange des Containers
(Abschnitt 3 von `docs/ladenakte-lauf-pruefen.sql`). **Was hier zunaechst als „14 Ordner"
formuliert war, ist eine Obergrenze und vermutlich deutlich zu hoch.**

**Ursache.** PostgreSQL nimmt U+0000 weder in `text` noch in `jsonb`. Irgendwo in diesen
Ordnern trägt ein Beleg ein NUL im Namen oder in einem Textfeld. Weil `laLaden()` einen
Ordner in **einer Transaktion** schreibt — erst `raw.api_antwort`, dann `core` —, reisst
dieses eine Zeichen den ganzen Ordner mit.

**Warum es kein Ladenakte-Problem ist.** `raw.api_antwort.payload` ist `jsonb`, und dort
landet **jede** JSON-Antwort dieses Projekts. LINA, FoodNotify und Yext hatten dieselbe
Falle; getreten hat sie bisher nur die Ladenakte, weil dort zum ersten Mal Dateinamen aus
eingescannten Belegen durchlaufen. Der wahrscheinlichste NUL-Träger im ganzen Projekt ist
aber ein anderer: Google-Rezensionen über `src/yext/client.ts` — Text, den Fremde tippen und
durch fremde Systeme schicken.

**Was ihn verhindert — und was ihn im ersten Anlauf NICHT verhindert hat.** Es gibt zwei
Wege, auf denen ein NUL in einer JSON-Antwort steckt, und sie verlangen verschiedene
Gegenmittel. Der erste Anlauf hat nur den falschen der beiden behandelt; das steht als
eigener Abschnitt weiter unten, weil es die lehrreichere Hälfte ist.

Heute greifen beide, in `src/lib/text.ts`:

| Weg | im Antworttext steht | PostgreSQL meldet | gefangen von |
|---|---|---|---|
| rohes Byte | `0x00` | `invalid byte sequence for encoding "UTF8": 0x00` | `ohneNullzeichen()` |
| Escape-Folge | die sechs Zeichen `\u0000` | `unsupported Unicode escape sequence` | `jsonOhneNullzeichen()` |

Entfernt wird **ausschliesslich U+0000**: andere Steuerzeichen sind in PostgreSQL zulässig,
und was hier mehr wegputzt als nötig, verfälscht Daten, die hinterher niemand mehr nachsehen
kann (`raw` ist append-only, Regel 4). Und es wird geloggt — eine stille Bereinigung findet
man ein halbes Jahr später in keiner Zahl wieder.

**Nachzuholen ist nichts von Hand.** Auf dem Fehlerweg in `src/sync/worker.ts` bleibt
`erledigt_am` NULL und es greift keine Versuchsgrenze; die Posten stehen mit Wiedervorlage
in der Schlange und werden nach dem Deploy von selbst geholt.

### Die Löschsperre stolperte über einen Hash, der zufällig `add` enthielt

**Symptom.** Dreimal `la:stammdaten` mit
`VerbotenerPfad: … Segment "<85 Hexzeichen, darin irgendwo add>" sieht schreibend aus`.
Drei Betriebe ohne Stammdatenblatt.

**Ursache.** `pfadPruefen()` verglich jedes Pfadsegment per `includes()` gegen
`VERBOTENE_SEGMENTE`. Der Laden-Hash im Stammdatenpfad ist **Hex**, und `add` besteht
ausschliesslich aus Hexziffern. In 85 Hexstellen taucht die Folge mit rund zwei Prozent
Wahrscheinlichkeit auf — bei 131 Betrieben rechnerisch dreimal. Es waren exakt drei.

**Die Ironie steht im selben File.** Der Kommentar über `ERLAUBTE_PFADE` begründet die
Positivliste damit, dass sich eine Sperrliste nicht dicht bekommen lässt — und nennt als
Beispiel `addgesell` gegen `addresse`. Die Sperrliste blieb trotzdem als zweiter Gürtel
stehen, mit derselben Teilstring-Prüfung, und hat als Einzige noch Schaden angerichtet.

**Was ihn verhindert.** Verglichen wird auf **Gleichheit des ganzen Segments**. Das
verliert nichts: der einzige variable Teil eines erlaubten Pfades ist der Hex-Hash, und der
kann kein Schreibsegment *sein*. Dazu ein Test, der jedes Verbotswort, das aus Hexziffern
besteht, in einen Hash einbettet und durchlässt — wer künftig `dead`, `beef` oder `face`
auf die Liste setzt, bekommt sofort einen roten Test statt in acht Monaten drei fehlende
Betriebe.

### Die Monatsauffrischung, die nie wiedergekommen wäre

**Symptom.** Keines. Das ist der Punkt.

**Ursache.** `einreihenWennNeu()` prüfte `NOT EXISTS (… endpunkt = $1 AND parameter = $4)`
ohne jeden Zustandsvergleich. Ein einziger erledigter Posten sperrte damit seinen Platz für
immer. BWA-Historie und Stammdatenblatt sind aber Momentaufnahmen, die
`ladenakteNachfuellen()` ausdrücklich einmal im Kalendermonat erneuern will — die Prüfung
`schonDiesenMonat` steht extra dafür da.

**Was passiert wäre.** Ab September hätte `schonDiesenMonat` korrekt „diesen Monat noch
nicht geholt" gesagt, und das Einreihen wäre wortlos ins Leere gelaufen. Der Lauf hätte
weiter „ok" gemeldet, die Warteschlange wäre leer geblieben, kein Fehler, keine
Schema-Abweichung — und die BWA-Zahlen wären auf dem Stand vom 12.08.2026 eingefroren.
Genau die Sorte Ausfall, die dieses Projekt schon zweimal hatte: ein Lauf, der „ok" meldet
und nichts tut.

**Nachgespielt statt hergeleitet**, in `BEGIN … ROLLBACK` gegen die lokale Datenbank: alter
Code 0 neu eingereihte Posten, korrigierter Code 1.

**Was ihn verhindert.** Drei Zustände, drei Antworten — offen: nicht noch einmal, er kommt
ohnehin dran. `aufgegeben`: nicht noch einmal, sonst wächst die Schlange jede Nacht um
denselben kaputten Posten. `ok` und `keine_daten`: wieder einreihen, wenn der Aufrufer
fragt. Ob überhaupt gefragt wird, entscheidet weiterhin der Aufrufer — beim Belegarchiv
`core.belegarchiv_bestand`, bei den Momentaufnahmen `schonDiesenMonat`.

**Die allgemeine Lehre.** Eine Existenzprüfung ohne Zustandsvergleich ist bei allem, was
sich wiederholen soll, ein stiller Totalausfall auf Zeit. Wer „schon mal dagewesen" prüft,
wo „gerade offen" gemeint ist, baut eine Sperre, die erst nach dem ersten Erfolg zuschnappt
— also dann, wenn niemand mehr hinsieht.


### Nachtrag vom selben Tag: die Korrektur sass an der falschen Stelle

**Symptom.** Keines. Typecheck grün, 586 Tests grün, committet. Erst eine adversarische
Nachprüfung hat gezeigt, dass die Bereinigung den Fall aus dem Protokoll gar nicht berührt.

**Ursache.** Zwei verschiedene Dinge heissen „ein NUL in der Antwort", und ich habe das
falsche behandelt. `ohneNullzeichen()` prüfte den Rohtext auf ein echtes `0x00`. Der Rohtext
enthielt aber keines: LINA liefert die sechs gewöhnlichen ASCII-Zeichen `\u0000`, und erst
`JSON.parse` macht daraus ein U+0000. `JSON.stringify` schreibt es anschliessend wieder als
Escape-Folge — genau die, die PostgreSQL ablehnt.

Nachgemessen, in dieser Reihenfolge:

```
Rohtext enthaelt echtes NUL?      false     ← die Reinigung greift nicht
nach JSON.parse echtes NUL?       true
JSON.stringify erzeugt wieder:    {"name":"Rechnung\u0000.pdf"}
```

**Was der Beleg war, dass es nicht das rohe Byte sein KANN.** Ein rohes `0x00` im JSON-Rumpf
lässt `JSON.parse` scheitern („Unterminated string"). Der Client fängt das ab und meldet
„Antwort ist kein JSON" — der Lader bekommt die Daten nie zu sehen, und die Meldung im
Protokoll wäre eine ganz andere gewesen. Die beobachtete Meldung konnte also nur aus der
Escape-Folge kommen. Die zwei PostgreSQL-Meldungen auseinanderzuhalten war der ganze
Schlüssel; sie stehen in der Tabelle weiter oben.

**Was ihn verhindert.** `jsonOhneNullzeichen()` liest das JSON mit einem Reviver, der die
Zeichenketten beim Parsen säubert. Wichtiger als die Funktion ist der Test:
`src/lib/text.test.ts` prüft nicht „die Funktion tut etwas", sondern die Eigenschaft, auf die
es ankommt — **nach der Reinigung enthält `JSON.stringify` des Ergebnisses kein `\u0000`
mehr**. Gegengeprüft per Mutation: schaltet man die Reinigung aus, fallen vier Tests um.

**Die eigentliche Lehre.** Der erste Anlauf war nicht falsch, weil ich zu wenig nachgedacht
hätte, sondern weil er nirgends widerlegbar war: im ganzen Repository kam kein einziges NUL
vor, also war jede Fassung grün — auch eine, die nichts tut. Ein Fix ohne Test, der ohne ihn
rot wäre, ist eine Vermutung mit Commit-Nachricht. Und schlimmer als wirkungslos war er
beinahe irreführend: die WARN-Zeile „NUL-Zeichen entfernt" wäre nie erschienen, und wer nach
der Wirkung gesucht hätte, hätte Stille gefunden und daraus geschlossen, es habe keine NUL
gegeben.

### Und die Korrektur daneben zog einen neuen Fehler nach

**Symptom.** Ebenfalls keines, ebenfalls erst in der Nachprüfung aufgefallen.

**Ursache.** Die Lockerung an `einreihenWennNeu()` liess ab sofort jeden Posten wieder
einreihen, der weder offen noch aufgegeben war. Der Monatstakt hing aber weiterhin an einer
Prüfung auf `status = 'ok'`. Ein Posten, der mit `keine_daten` endet — bei LINA der
dokumentierte Normalfall, HTTP 500 mit leerem Rumpf —, fiel damit durch beide Netze: er galt
als „diesen Monat noch nicht geholt" und wurde in **jeder** Nacht neu eingereiht. 365 Aufrufe
im Jahr statt zwölf, und in der Statistik sieht es aus wie eine monatliche Momentaufnahme.

**Was ihn verhindert.** Der Wiederholtakt hängt jetzt am **Zeitraum** des Postens und nicht
an seinem Ausgang (`einreihenJeMonat()`) — derselbe Bau, den die LINA-Momentaufnahmen seit
dem 02.08.2026 verwenden. Ein Zeitraum kennt das Problem nicht, weil er nichts über den
Ausgang weiss; er deckt nebenbei auch `aufgegeben` ab, das sonst dauerhaft gesperrt hätte.

**Die allgemeine Lehre, und es ist dieselbe wie eine Ebene höher.** Ein Wiederholtakt, der an
einem Ergebniswert hängt, kennt immer einen Ausgang, an den niemand gedacht hat. Erst war es
„erledigt", dann `keine_daten`, beim nächsten Mal wäre es `aufgegeben` gewesen. Die Frage
„wann ist das wieder fällig?" beantwortet ein Kalender, kein Statusfeld.

---

## 13.08.2026 — drei Quellen ohne Zulauf, und alle drei meldeten „ok"

Gefunden beim Audit zu `docs/plan-datenvollstaendigkeit.md`, alle Zahlen in Produktion
nachgemessen. Die drei Fehler haben nichts miteinander zu tun außer der Form: **keiner
davon hat sich gemeldet.** Kein Stacktrace, kein Fehlerzähler, kein roter Lauf. Lauf 88
meldete am 13.08. um 05:07 genau 269 von 269 Aufgaben erledigt, null Fehler — während
zwei Quellen still standen und eine still abschnitt.

### Das Belegarchiv fror ein, als der Abzug fertig war

**Symptom.** `core.buchungsbeleg` bekam am 12. und 13.08.2026 **null** neue Belege. Die 28
Tage davor lagen im Mittel bei 331 am Tag (Minimum 43, Maximum 702). Der Anteil des
Belegarchivs in `mart.fremdeinkauf` — der Sicht an 18 Kartenstellen — fiel von stabil 76–82 %
auf 52,3 % im August. Fehlende Fremdrechnungen sehen dort aus wie gesunkener Fremdeinkauf.

**Ursache.** `ladenakteNachfuellen()` reihte `la:belegliste` nur für solche Paare aus Betrieb
und Ordner ein, für die es **noch keinen** Bestandssatz mit `records_total > 0` gab. Das ist
die Bedingung eines EINMALIGEN Abzugs, nicht die eines laufenden Abgleichs. Der Abzug lief am
12.08. um 13:25 fertig — von da an lieferte die Bedingung 0 Zeilen. Nachgemessen: die Läufe
85 bis 88 hatten je **null** `la:*`-Aufgaben, alle 621 Posten standen auf „ok".

Torwächter war `manual.belegarchiv_soll`: 1.048 Zeilen, `gemessen_am` durchgehend
2026-08-11, einmal von Hand aus `docs/ladenakte-bestand.csv` in Migration `0053` geschrieben
und seither **von keinem Code fortgeschrieben**. Daraus folgten zwei weitere Lücken, die
niemand als Lücke sah: 6 der 14 Belegarten hatten null Soll-Zeilen und konnten bauartbedingt
nie geholt werden, und 10 Betriebe hatten überhaupt keine Soll-Zeile.

**Was ihn verhindert.** Der Torwächter ist jetzt die **Messung** und keine Liste. Ein neuer
Endpunkt `la:belegzahl` zählt täglich jeden Ordner mit `length=1` — eine Zeile statt bis zu
8,2 MB —, und `laLaden()` reiht den vollen Abzug nach, sobald `records_total` von dem
abweicht, was `core.buchungsbeleg` für dieses Paar hält. Die Menge entsteht als Kreuzprodukt
aus `core.betrieb` und `core.belegart`, beide live gelesen: neue Betriebe und neue Ordner
kommen von selbst dazu.

Geprüft wird auf **ungleich**, nicht auf **gewachsen**. Das ist keine Vorsicht, sondern
gemessen: für alle 621 abgezogenen Ordner stimmten `count(*)` und `records_total` am
13.08.2026 auf den Beleg genau überein, kein einziger Ausreißer. Damit fängt dieselbe
Bedingung auch den mittendrin abgebrochenen Abzug und den in LINA gelöschten Beleg.

**Warum kein Delta-Fenster (`start=<bekannt>`).** Naheliegend und falsch: `start` ist eine
Zeilennummer, keine Beleg-ID. Wird in der Mitte eines Ordners einer gelöscht und einer
angehängt, bleibt `recordsTotal` gleich, das Fenster verschiebt sich, und der neue Beleg
fehlt für immer. Die Gegenprobe dazu ist gemessen: `lina_id` läuft innerhalb eines Ordners
nicht verlässlich mit der Uploadzeit (Korrelation im Mittel 0,991, aber acht Ordner unter
0,9, kleinster Wert 0,779). Die Annahme trägt nicht.

**Die allgemeine Lehre.** Ein Zustand, der „einmal fertig" bedeutet, darf nicht die Bedingung
für „läuft weiter" sein. Der Unterschied fällt genau an dem Tag auf, an dem es fertig wird —
und dann sieht Stillstand aus wie Erfolg.

### Jede Inventur endete bei genau 800 Positionen

**Symptom.** Keines. HTTP 200, kein Fehler, kein Log. Nur: keine der 358 Inventuren in
Produktion hatte mehr als 800 Positionen, und das Maximum war **exakt** 800.

**Ursache.** `/api/erp/stocktakings/{uuid}/items` ist paginiert und sagt es auch —
`{perPage: 800, totalItems: 817, totalPages: 2}`. Der Pfadbau in
`src/foodnotify/endpunkte.ts` kannte keinen `page`-Parameter, und beim Laden gab es keine
Folgeseiten-Kette wie bei `fn:bestellungen`. `auspacken()` las die Seitenangabe die ganze
Zeit korrekt aus; `inventurpositionen()` warf sie im Rückgabewert weg.

**Was gefehlt hat.** Neun Inventuren, zusammen **936 Positionen**, vom 02.02. bis 03.08.2026.
Betroffen waren die größten Inventuren, also die mit dem höchsten Warenwert —
`mart.inventur_schwund` rechnete für sie einen zu kleinen Bestand. Der Kopf wusste es besser
als die Zeilen: `core.inventur.anzahl_positionen` geht bis 1.426.

**Was ihn verhindert.** Der Pfad trägt `page` als **Pflichtparameter** (kein stiller Rückfall
auf 1 — das wäre der alte Zustand mit einem Parameter davor), `inventurpositionen()` gibt die
Seitenangabe mit zurück, und Seite 1 reiht die Folgeseiten rückwärts ein, genauso gebaut wie
bei `fn:bestellungen` und `fn:inventuren`. Dazu `mart.inventur_abgeschnitten` mit der
Erwartung „leer".

**Und was die 936 zurückholt, ohne dass jemand etwas tippt.**
`inventurpositionenNachziehen()` läuft bei jedem Sync-Lauf und vergleicht
`core.inventur.anzahl_positionen` mit den geladenen Zeilen — dieselbe Bauart wie beim
Belegarchiv, eine gemessene Invariante statt einer Liste. Sie ist belastbar: 349 der 358
Inventuren stimmen auf die Position genau überein, neun sind abgeschnitten, **null** andere
Ausreißer, keine einzige Inventur ohne Positionen. Die Bedingung feuert also für genau die
neun und danach für keine mehr.

**Die Falle in der Reparatur, und sie wäre teurer gewesen als der Fehler.** Das Laden ersetzt
die Zählung einer Inventur vollständig (`DELETE`, dann `INSERT`) — richtig, solange eine
Antwort der ganze Stand ist. Sobald geblättert wird, ist sie das nicht mehr: ein `DELETE` je
Seite ließe am Ende nur die LETZTE Seite stehen. Bei der 817er-Inventur wären das 17 statt
817 Positionen, und es sähe aus wie eine sehr kleine Inventur. Gelöscht wird deshalb nur auf
Seite 1, in derselben Transaktion, in der die Folgeseiten eingereiht werden.

**Was die Attrappe nicht konnte.** Sie lieferte für `/items` eine nackte Liste ohne
Seitenangabe. Eine Attrappe, die den Fehlerfall nicht herstellen kann, beweist nichts —
`inv-1` hat jetzt zwei Seiten zu je einer Position.

### 275 aufgegebene Posten, die niemand je wieder ansieht

**Symptom.** 322 Bestellungen über **686.535,93 €** standen mit Kopf, aber ohne eine einzige
Position in der Datenbank. Sie zählen in `mart.einkauf_beleg` voll mit und fehlen in jeder
Positions- und Preissicht.

**Ursache.** `ergebnis = 'aufgegeben'` setzt `erledigt_am`. Der Posten gilt damit als
erledigt, und **kein Code sieht ihn je wieder an** — weder das Nachfüllen noch der Worker.
Gemessen: 275 Posten, ausnahmslos `fn:bestellpositionen`, alle mit HTTP 500 nach vier
Versuchen zwischen dem 02. und 04.08.2026, also im großen Backfill. 1.100 Versuche insgesamt,
keine einzige Rohantwort gespeichert. Die restlichen 47 der 322 sind mit `ok` geladene,
tatsächlich leere Bestellungen — das ist kein Fehler.

**Was ihn verhindert.** `aufgegebeneWiederbeleben()` läuft bei jedem Sync-Lauf und holt
aufgegebene Posten zurück (`versuche = 0`, `erledigt_am = NULL`) — höchstens
`MAX_WIEDERBELEBUNGEN` mal, mitgezählt in `sync.warteschlange.wiederbelebt`, und nur, wenn
derselbe Endpunkt in den letzten 24 Stunden mindestens einmal `ok` geliefert hat. Was danach
noch steht, ist eine Grenze der Quelle und steht als `endgueltig` in
`mart.posten_aufgegeben`; `mart.pruefung_uebersicht` zählt genau diese. Vorher standen sie
nur in `src/status.ts`, das niemand liest, wenn nichts weh tut.

**Warum Wiedervorlage und nicht „Quellengrenze".** HTTP 500 ist eine Aussage über den Server,
nicht über die Bestellung: derselbe Endpunkt hat für 66.000 andere Bestellungen geliefert,
und die Fehler ballen sich auf zwei Tage schwerer Backfill-Last. Eine Quellengrenze sähe
anders aus — 404 oder 403, gleichmäßig verteilt. Zu FoodNotify gibt es keinen Kontakt, die
Frage lässt sich also nur durch einen erneuten Versuch beantworten.

**Warum mit Obergrenze und nicht einfach immer wieder.** Ohne sie wäre der nächtliche
Rücklauf derselbe Bau wie der 403-Zweig in `src/sync/worker.ts`, der seit neun Tagen bei
netto ±0 Versuchen steht: ein dauerhaft kaputter Posten kostete jede Nacht `MAX_VERSUCHE`
Aufrufe und käme nie zur Ruhe.

**Nachtrag vom selben Tag.** Zuerst stand hier ein Handbefehl
(`bun run einreihen --aufgegebene`) mit genau dieser Begründung. Der Einwand stimmte, die
Schlussfolgerung nicht: nicht „dann eben von Hand", sondern „dann eben mit Obergrenze". Ein
Handbefehl ist keine Reparatur, sondern eine Verabredung — und die beiden teuersten Ausfälle
dieses Projekts (02.08. und 12.08.2026) waren ausgefallene Verabredungen. Entscheidung
Eugene, 13.08.2026: kein Befehl auf dem Server.

## 13.08.2026 (abends) — das Review der Reparatur findet die Fehler der Reparatur

Phase 1 lief, war deployt und gemessen (0069/0070 in Produktion, Lauf 89 bestätigte die
Wirkung: 0 abgeschnittene Inventuren, Bestellungen ohne Position von 322 auf 47, 0 endgültig
aufgegebene Posten). Ein unabhängiges Review derselben Implementierung fand trotzdem drei
Fehler — und alle drei sind **von der Reparatur selbst mitgebracht** worden. Das ist die
eigentliche Lehre dieses Abschnitts: eine Reparatur ist neuer Code und verdient dieselbe
Skepsis wie der Code, den sie ersetzt.

### Die Folgeseiten-Sperre hätte die zweite Inventur-Reparatur verhungern lassen

**Symptom.** Keines — noch nicht. Der Fehler war gestellt und hätte beim nächsten Auslöser
zugeschlagen, lautlos wie sein Vorgänger.

**Ursache.** `inventurpositionenNachziehen()` sperrt richtig nur gegen OFFENE Posten. Die
Folgeseiten ab 2 laufen aber über `folgepostenEinreihen()`, und das sperrte gegen ALLE
Posten, erledigte eingeschlossen. `sync.warteschlange` wird nie aufgeräumt — die Sperre ist
also dauerhaft. Beim ZWEITEN Reparaturzyklus einer Inventur mit mehr als 800 Positionen
hätte Seite 1 den ganzen Bestand gelöscht, 800 zurückgeschrieben, und Seite 2 wäre nie wieder
eingereiht worden: der erledigte Zwilling `{uuid, seite:'2'}` aus dem ersten Zyklus blockiert.

**Wie weit es gestellt war.** Am 13.08.2026 in Produktion gemessen: 9 Inventuren über 800
Positionen (Maximum 1.426) — und für **alle neun** stand der erledigte Seite-2-Posten schon
in der Warteschlange. Der zweite Zyklus hätte exakt die **936 Positionen** wieder verloren,
die der erste gerade zurückgeholt hatte, und der Lauf hätte Seite 1 danach jede Nacht neu
gelöscht und geladen. Ausgelöst hätte ihn jede Kopfänderung in FoodNotify — eine ergänzte
oder gelöschte Position genügt.

**Warum der erste Zyklus gut ging.** Reiner Zufall: die alten Posten trugen `{uuid}`, die
neuen `{uuid, seite}`. Der Formatwechsel machte sie zu verschiedenen Idempotenzschlüsseln,
also griff die Sperre einmalig nicht. Ein einmaliger Umstand, kein Schutz — und genau so
etwas liest sich hinterher wie Absicht.

**Was ihn verhindert.** `folgepostenEinreihen()` hat einen Sperrmodus: `'alle'` (Vorgabe, wie
bisher — die Sperre eines EINMALIGEN Abrufs) und `'offen'` (die Sperre eines WIEDERHOLBAREN).
Die Folgeseiten von `fn:inventurpositionen` nutzen `'offen'`; das reicht, weil Seite 1 sie in
DERSELBEN Transaktion einreiht, in der sie löscht. Alles andere bleibt bei `'alle'`. Dazu ein
Test, der den zweiten Zyklus wirklich fährt (`e2e.test.ts`, „der ZWEITE Reparaturzyklus holt
die Folgeseiten wieder mit") — ohne den Fix ist er rot, nachgeprüft.

### Ein in LINA gelöschter Beleg machte den Ordner unheilbar

**Symptom.** Keines im Bestand — aber ein Ordner, der jede Nacht ganz neu geholt wird, ohne
dass sich je etwas ändert.

**Ursache.** Die Abzugsbedingung aus 0069 prüft bewusst auf UNGLEICH und nicht auf KLEINER,
damit sie auch den abgebrochenen Abzug fängt. Nur konnte der Abzug einen geschrumpften Ordner
gar nicht reparieren: `belegeSchreiben()` war ein reiner Upsert, in LINA gelöschte Belege
blieben bei uns stehen. Ab dem ersten gelöschten Beleg galt damit dauerhaft
`gehalten > gezaehlt`, und `mart.belegarchiv_zulauf` pendelte zwischen „abzug eingereiht" und
„abzug fehlt" — Letzteres sagte dabei das Falsche: der Abzug fehlte nicht, er war wirkungslos.

**Gemessen.** Unter 1.645 fertig gezählten Paaren am 13.08.2026 noch **kein einziger Fall**.
Eine Frage der Zeit, kein Akutproblem — LINA löscht selten, aber es kommt vor, und 0069 nennt
den Fall selbst als Auslöser. Der größte freigegebene Ordner hält 12.668 Belege; ein einziger
dort gelöschter Beleg hätte diese Menge jede Nacht neu über die Leitung geschickt.

**Was ihn verhindert.** `verschwundeneEntfernen()` löscht nach einem vollen Abzug die Belege
des Paars `(betrieb_key, typ_id)`, deren `lina_id` nicht in der Antwort steht — in derselben
Transaktion wie der Upsert. Dieselbe Logik wie bei `core.bestellposition` und
`core.inventurposition`: ersetzen statt ewig anhäufen. Sicher ist das, weil die Antwort der
VOLLSTÄNDIGE Ordner ist (`length=100000`, und die Prüfung `zeilen.length === recordsTotal`
lässt nichts anderes durch); archivierte Belege stehen mit in der Liste. Ohne `recordsTotal`
wird nichts gelöscht — aus „unbekannt" darf kein Löschbefehl werden.

**Die Schranke, und warum sie zwei Teile hat.** Mehr als **5 %** eines Ordners UND mehr als
**10 Belege** in einer Nacht sind keine Pflege mehr, sondern ein Befund: dann wirft der Abzug,
die Transaktion läuft zurück, und es wird nichts gelöscht. Der Anteil allein wäre bei kleinen
Ordnern eine Dauerwarnung (Belegart 3970 führt 17 Ordner mit im Schnitt 32 Belegen — dort ist
ein gelöschter Beleg schon über 3 %); die absolute Zahl allein wäre bei den großen blind. Was
die Schranke abfangen soll, ist nicht die Pflege, sondern der Ausfall — LINA räumt einen
Ordner ab, oder die Antwort war trotz `recordsTotal` unvollständig. Im zweiten Fall wäre
unser Löschen der eigentliche Datenverlust.

### „Seit über 36 h nicht gezählt" zählte Betriebe mit, die gar kein Belegarchiv haben

**Symptom.** Eine Kachel, die nie auf null geht — und die deshalb niemand mehr ansieht. Das
ist derselbe Verlust wie eine Kachel, die immer grün ist, nur langsamer.

**Ursache.** Die Ladenakte kennt Betriebe, deren Baumknoten keinen einzigen Ordner führt.
`belegToken()` wirft dafür `KeinBelegarchiv`, der Client macht `keine_daten` daraus — gefragt,
nichts da, kein Retry. Richtig so. Nur bekommen sie damit **nie** eine Zeile in
`core.belegarchiv_bestand`, standen also für immer auf „nie gezaehlt" und für immer in der
Prüfzeile.

**Gemessen — und die erste Messung war zu früh.** Mitten in Lauf 89 (1.645 von 1.974 Paaren)
war kein einziges `keine_daten` dabei. ~~Die ausstehenden 329 Paare gehören zu den 23 noch
nicht gezählten Betrieben — und darunter sind genau die zehn, die die Vollzählung vom
11.08.2026 nicht kannte (drei geschlossene, sechs ohne Geschäft, einer Test). Dort werden sie
auftauchen.~~

**Nach dem fertigen Lauf 89 (18:02) ist das widerlegt:** 1.974 von 1.974 Zählungen, alle 141
Betriebe, **alle mit Status `ok`** — und die 36-h-Zeile steht bei 0. Auch die zehn
Unbekannten haben ein Belegarchiv. Es gibt heute **keinen** Betrieb, der in diese Zeile
fällt.

**Die Reparatur bleibt trotzdem, aber sie ist vorbeugend und nicht heilend.** Der Zweig
existiert im Code und ist erreichbar: ein neu eröffneter Betrieb, oder einer, dessen Ladenakte
noch nicht eingerichtet ist, läuft genau hier hinein, und seine vierzehn Paare stünden dann
für immer in der 36-h-Zeile. Das ist dieselbe Bauform, die 0069 für die Ordner gelöst hat,
eine Ebene höher. Der Unterschied zu 0069 gehört dazugesagt: **dort war der Schaden gemessen,
hier ist er nur möglich.** Wer diesen Eintrag später liest, soll daraus keine Dringlichkeit
ableiten, die die Messung nicht hergibt.

**Was ihn verhindert.** Migration `0071`. `mart.belegarchiv_zulauf` bekommt den Zustand
`kein belegarchiv` und die Spalte `zaehlung_status`; die 36-h-Zeile klammert ihn aus und
führt ihn als eigene Zeile „Belegarchiv: Betrieb ohne Belegarchiv" — Erwartung dort ist
**konstant**, nicht null. Der Zustand ist eng gefasst: nur wo wir auch nichts halten und nie
etwas gezählt haben. Ein Betrieb, der sein Belegarchiv VERLIERT, steht weiter auf „abzug
fehlt" und gehört angesehen.

**Warum die Ausklammerung ein Zeitfenster hat (7 Tage).** Sie stützt sich auf einen Befund,
und ein Befund veraltet. Ohne Fenster nähme ein einziges `keine_daten` aus dem März einen
Betrieb für immer aus der Überwachung — und fiele die Zählung ganz aus, wäre ausgerechnet die
Zeile still, die den Ausfall melden soll. Mit Fenster altert die Ausnahme heraus und der
Betrieb fällt zurück in die 36-h-Zeile. **Eine Ausnahme darf ihren Beleg nicht überleben.**

### Jede Bestellung wurde genau einmal im Detail geholt — und nie wieder

**Symptom.** Keines. In den Einkaufssichten standen Bestellmengen, wo Liefermengen stehen
sollten, und niemand konnte das an der Zahl sehen.

**Ursache.** Dieselbe wie bei allen Befunden dieses Plans: die Detailposten
(`fn:bestellung`, `fn:bestellpositionen`) entstehen aus der Bestellliste über
`folgepostenEinreihen()` — mit der Sperre gegen ALLE Posten, also der Sperre eines
**einmaligen** Abrufs. Für den Backfill war das richtig. Als laufender Abgleich ist es falsch,
und niemand hat den Übergang bemerkt.

**Gemessen am 13.08.2026 in Produktion:**

```sql
SELECT count(*), count(DISTINCT parameter->>'orderId')
  FROM sync.aufgabe WHERE endpunkt = 'fn:bestellung' AND status = 'ok';
-- 66.966 | 66.966   → mehrfach geholt: 0
```

**66.966 Bestellungen, 66.966 verschiedene `orderId`, null Wiederholungen.** 32.812 der
Abrufe stammen vom 04.08.2026 und 6.942 vom 05.08. — das war der Backfill. Danach kam nur
noch dazu, was neu war. Der Bestand: `imported` 47.340, `pending` 16.203, `canceled` 3.350,
`accepted` 61, `finished` 12.

**Was daran hing.** Liefermenge (`adjustedQuantity`), Lieferdatum, Belegnummer und alle
Preisstände kommen aus dem Detail. Der Listen-Upsert frischt nur `status` auf — und auch das
nur, solange die Bestellung auf der **letzten** Seite ihrer Kostenstelle steht. Der Transform
liest `adjustedQuantity` längst korrekt (`transform.ts`); es fehlte allein der erneute Abruf.

**Was ihn verhindert.** `bestelldetailsAuffrischen()` läuft bei jedem Sync-Lauf und reiht
nicht-finale Bestellungen neu ein — an der Alle-Posten-Sperre vorbei, weil die genau das
Problem ist. Der Wiederholtakt hängt stattdessen an
`core.bestellung.detail_geholt_am`, also an einer gemessenen Eigenschaft der Bestellung und
nicht an einem Zustand der Warteschlange. Das ist dieselbe Lehre wie am 12.08.2026: **ein
Wiederholtakt gehört an eine Tatsache, nicht an einen Warteschlangenzustand.**

**Der Nachholauf ist kein Befehl.** Der Nachtrag sah ihn als Handbefehl neben dem Nachtlauf
vor, wie `--historie` und `--foodnotify`. Die Entscheidung vom 13.08.2026 gilt aber weiter
und ist stärker: kein Befehl auf dem Server. Der Nachholauf ist deshalb nur eine
**Obergrenze** (`BESTELLDETAIL_JE_LAUF`, 11.000) im normalen Lauf, **jüngste zuerst**. Damit
ist das rollierende Fenster immer zuerst bedient, der Altbestand arbeitet sich über zwei
Nächte ab, und der Verbrauch fällt danach von selbst auf das Fenster zurück — es muss nichts
abgeschaltet werden.

**Sichtbar, nicht nur getan.** `mart.bestelldetail_stand.nie_aufgefrischt` ist der Rest des
Nachholaufs und muss jede Nacht fallen; `mart.pruefung_uebersicht` führt „Bestellung: Details
im Fenster aelter als 48 h" mit der Erwartung 0. Ohne beides sähe ein stiller Ausfall des
neuen Einreihens wieder genauso aus wie „nichts zu tun".

**Was der Nachholauf nebenbei beantwortet.** Ob `imported` als final gelten darf, weiß
niemand — zu FoodNotify gibt es keinen Kontakt. Bis dahin gilt es als **nicht** final
(konservativ). Der Nachholauf holt diese Bestellungen einmal neu, und der Vergleich vorher
gegen nachher sagt, ob sich alte Bestellungen überhaupt noch ändern. Erst danach lässt sich
entscheiden, ob der lange Schwanz jenseits von 45 Tagen einen Wochentakt braucht oder Ruhe
hat.

### Drei Wege, einen Endpunkt zu aktivieren, ohne dass etwas passiert

**Symptom.** Keines — bisher. Alle drei sind gestellt und noch nicht ausgelöst, weil die
betroffenen Endpunkte auf `aktiv: false` stehen.

**Die drei Lücken** (alle am 13.08.2026 am Code nachgesehen):

1. **`linaNachfuellen()` hat keinen Zweig für `schrittweite: 'monat'`.** Es kennt `tag`,
   `jahr` und Momentaufnahmen. Alle vier `getReport`-Endpunkte tragen `monat`. Wer einen davon
   auf `aktiv: true` setzt, reiht **null** Posten ein und bekommt keinen Fehler.
2. **Der Dispatch in `laden.ts` hat einen stillen `default: break`.** Was dort durchrutscht,
   schreibt raw, meldet „ok" und transformiert nichts.
3. **`sync.warteschlange.betrieb_enc_id` hat keinen Producer.** Der Worker liest die Spalte,
   um daraus `storeId` zu setzen (`worker.ts`) — aber **kein einziger `INSERT` im ganzen Repo
   schreibt sie**. Ein aktivierter Betriebs-Endpunkt liefe ohne `storeId` los, ohne Fehler.

**Warum das zusammengehört.** Es sind drei verschiedene Dateien, aber ein Fehler: das Register
sagt „aktiv", und der Code drumherum hat davon nichts mitbekommen. Wer nur eine der drei
Lücken schließt, steht bei der nächsten wieder da.

**Was ihn verhindert.** `endpunkteZusichern()` prüft alle drei beim Start jedes Laufs und
wirft — mit einer Meldung je Verstoß, nicht nur der ersten. Gegengeprüft: `getReport:97` auf
`aktiv: true` gesetzt liefert alle drei Meldungen auf einmal. Details in `importer.md`.

### Die Ladestandskarte meldete an jedem Abend „… lädt" — für alles

**Symptom.** `mart.einkauf_ladestand.liste_vollstaendig` stand am 14.08.2026 um 00:16 in
**allen 251 Monatszeilen aller vier Marken** auf falsch. Die Karte „Wie vollständig sind die
Einkaufsdaten?" ist als Vertrauensanker deklariert und sagte damit über den gesamten Bestand
seit 2021: unvollständig.

| Marke | Monatszeilen | davon „… lädt" |
|---|---|---|
| Aposto | 60 | 60 |
| Deutsche Konzepte | 56 | 56 |
| Enchilada | 60 | 60 |
| Wilma Wunder | 75 | 75 |

**Ursache.** Die Spalte zählte offene `fn:bestellungen`-Posten je Marke — einen **momentanen
Warteschlangenzustand** — und behauptete damit etwas über die **Daten**. Der nächtliche Lauf
reiht je Kostenstelle die letzte Bestellseite ein; solange die abgearbeitet wird, ist „offene
Seite" der Regelzustand.

**Der Plan hatte hier etwas anderes gemessen** und nannte 60 Enchilada-Zeilen, verursacht vom
hängenden Posten 28629. Das war eine Messung ohne laufenden Lauf. Beide Zahlen stimmen, sie
beschreiben verschiedene Momente — und die schlechtere ist der Normalfall.

**Was ihn verhindert.** Seit Migration `0075` unterscheidet die Sicht nicht mehr „offen oder
nicht", sondern „hat ein ganzer Lauf sie nicht weggearbeitet": `erstellt_am` gegen den Beginn
des letzten beendeten Laufs. Das ist ein Fakt an der Sache statt eines Zustands an der
Schlange — dieselbe Lehre wie bei `detail_geholt_am` (`0072`) und der täglichen Zählung
(`0069`). Ein Test in `src/foodnotify/mart_einkauf.test.ts` hält alle drei Zustände fest.

### Der 403-Zweig hatte kein Ende

**Symptom.** Posten 28629 (`fn:bestellungen`, Enchilada, `erpId` 11805, „Layer-Chemie
Testbetrieb") lag vom 02.08. bis zum 14.08.2026 in der Warteschlange und stand nach zwölf
Tagen immer noch auf `versuche = 0`. Er kostete einen Aufruf am Tag und färbte die
Ladestandskarte.

**Ursache.** `sync.posten_holen()` zählt `versuche` hoch, der 403-Zweig in `worker.ts` zählt
mit `greatest(0, versuche - 1)` wieder herunter und springt per `continue` am Aufgeben-Zweig
vorbei. Netto ±0 pro Tag. Das ist **bewusst so gebaut** — ein fehlender Anspruch kann
nachgetragen werden — hatte aber keine Obergrenze.

**Was ihn verhindert.** `sync.warteschlange.gesperrt_seit` (Migration `0075`) hält den Fakt
fest, der fehlte: seit wann sagt die Quelle nein. Nach `SPERRE_AUFGEBEN_TAGE` (14) wird der
Posten mit `ergebnis = 'kein_zugriff'` geschlossen — **nicht** mit `aufgegeben`, sonst holte
ihn `aufgegebeneWiederbeleben()` dreimal zurück, um dreimal dasselbe 403 zu bekommen.

**Die Gegenprobe gehört dazu:** geschlossen wird nur, wenn derselbe Endpunkt derselben Marke
in den letzten 24 Stunden irgendwo ein `ok` hatte. Sagt der Zugang überall nein, ist es das
Konto und keine Ressourcengrenze — dann bleibt der Posten liegen. Ohne diese Bedingung
räumte ein abgelaufenes Passwort nach vierzehn Tagen den halben Bestand als „Quellengrenze"
weg. Der Ende-zu-Ende-Test prüft beide Ausgänge.

### Eine Tabelle mit vier Lesern und keinem Schreiber

**Symptom.** `sync.fortschritt` stand seit Migration `0005` (26.07.2026) auf **0 Zeilen**.
`src/health.ts` liest daraus `pausierteKombinationen` und meldete strukturbedingt für immer
„null pausierte Endpunkte". Ebenso `mart.sync_status` und zwei Sichten aus `0019`/`0039`.

**Ursache.** Kein einziger `INSERT` im Repo schrieb sie. Der Name kollidiert dabei mit einer
lokalen Hilfsfunktion `fortschritt()` in `worker.ts`, die nur ins Log schreibt — wer danach
greppt, findet Treffer und hört auf zu suchen.

**Warum das die gefährlichste Sorte Prüfung ist.** Sie schlägt nie aus. Eine Prüfung, die
nicht ausschlagen kann, wird nicht hinterfragt, sondern geglaubt.

**Was ihn verhindert.** `standSchreiben()` in `worker.ts` (Migration `0075`) schreibt sie bei
jedem Ausgang fort: Erfolg, `keine_daten`, Wiedervorlage, Aufgeben. `pausiert_bis` trägt dabei
genau die Wiedervorlage, die der Worker gerade gesetzt hat — die Selbstdrosselung sitzt seit
langem als `faellig_ab` am Posten und nicht als Pause an der Kombination. Ein Ende-zu-Ende-Test
prüft nach einem echten Lauf, dass alle sechs Endpunkte dastehen.

### Der Schwund rechnete mit dem, was er selbst unplausibel nennt

**Symptom.** `mart.inventur_schwund` wies für den Februar 2026 **minus 2,97 Mio €**
aus — aus einer einzigen Zeile.

**Ursache.** `mart.inventurposition` kennzeichnet seit Migration `0062` jede
Position über 50.000 € als `unplausibel`. `mart.inventur_schwund` liest dieselbe
Basistabelle, hat das Kennzeichen aber nie ausgewertet. Am 14.08.2026 in
Produktion: **123 von 82.126 Positionen**, verteilt auf 53 Inventuren.

**Die allgemeine Form:** eine Kennzeichnung, die nur eine von zwei Sichten
kennt, ist keine. Sie beruhigt an der einen Stelle und wirkt an der anderen
weiter.

**Was ihn verhindert.** Seit `0077` filtert `mart.inventur_schwund` genauso —
und nennt in `positionen_unplausibel` und `wert_unplausibel`, was dabei
herausfiel. Ein Ende-zu-Ende-Test baut den Fall nach: zwei normale Positionen
(1.100 € Soll, 100 € Schwund) und eine über 3 Mio €; erwartet werden 1.100 und
100, nicht 3.001.100.

### Ein Beleg aus 2038 machte vier Frischeangaben unbrauchbar

**Symptom.** `max(monat)` stand in `mart.einkauf_kreditor_monat`,
`mart.fremdeinkauf`, `mart.buchungsbeleg_monat` und
`mart.wareneinsatz_beleg_monat` auf **2038-01**. 20 Lieferanten trugen ein
Zukunftsdatum als „letzter Beleg".

**Ursache.** 13 von 605.835 Belegen tragen ein Belegdatum, das mehr als ein Jahr
NACH ihrem eigenen Hochladedatum liegt — vier davon auf 2038-01-19, hochgeladen
2025. Ein Erfassungsfehler in LINA, und dorthin reicht niemand von uns.

**Was ihn verhindert.** `belegDatum()` in `src/ladenakte/laden.ts` setzt
`beleg_datum` in diesem Fall auf NULL und hebt den Rohwert nach
`beleg_datum_roh` — dieselbe Behandlung wie bei unglaubhaften Beträgen (`0058`).
Alle vier Sichten filtern ohnehin auf `beleg_datum IS NOT NULL`; die Zeilen
fallen also von selbst heraus, ohne dass eine Sicht geändert werden musste.

**Die Grenze hängt am Upload und nicht an einer Jahreszahl.** Eine feste
Schranke („nach 2030 ist falsch") veraltet still und wird irgendwann selbst zum
Fehler. Ein Jahr Toleranz, weil Voraus- und Dauerrechnungen regulär in der
Zukunft liegen: 39 Belege liegen mehr als 30 Tage voraus, aber nur 13 mehr als
ein Jahr. Rückwärts wird nicht gefiltert — 6.802 Belege datieren mehr als zehn
Jahre vor ihrem Upload, das sind nachgereichte Altbelege.

**Und was verworfen wird, bleibt lesbar:** `mart.belegdatum_ausreisser`. Eine
Bereinigung ohne eigene Anzeige wäre derselbe stille Zweig wie der Fehler davor.

### `eintraege_live` war vier Monate leer — ein Wort daneben

**Symptom.** `core.betrieb_sichtbarkeit.eintraege_live` stand in **allen 1.497
Zeilen** auf NULL, während die neun übrigen Metriken derselben Antwort gefüllt
waren (`impressionen_google` 1497, `klicks` 1497, `genauigkeit` 1497). Die
Spalte hängt an 6 Kartenstellen und zeigte dort eine dauerhaft leere Spalte
hinter einer grünen Statusampel.

**Ursache.** Angefordert wird `POWERLISTINGS_LIVE`, gelesen wurde
`LISTINGS_LIVE` (`src/yext/analytics.ts`). `zahl()` liefert für eine unbekannte
Metrik `null` statt zu werfen — richtig so, denn Yext lässt Metriken für
einzelne Betriebe weg. **Genau diese Nachsicht hat den Tippfehler getragen.**

**Der Plan hatte hier die falsche Frage gestellt:** „erst prüfen, ob Yext das
Feld überhaupt liefert — wenn nicht, gehört die Spalte aus der Karte". Yext
liefert es. Die Spalte bleibt.

**Was ihn verhindert.** Ein Test in `src/yext/nachlauf.test.ts` vergleicht, was
`bericht(...)` **anfordert**, mit dem, was `zahl()`/`text()` **liest** — ein
Name auf nur einer der beiden Seiten ist der Fehler. Gegengeprüft: mit
`LISTINGS_LIVE` fällt er sofort mit genau diesem Namen aus.

### Zwei Handbefehle, die zuletzt am 03.08.2026 liefen

**Symptom.** Zwei Zustände, die man den Daten nicht ansieht:

* Alle `core.bewertung_stand`-Zeilen vor Mai 2026 tragen denselben
  `geladen_am` — den 03.08.2026. Der Bestand sieht vollständig aus (25 Monate,
  2.819 Zeilen, 60 Betriebe) und altert still: **gelöschte** Bewertungen ändern
  auch alte Stände, und die sieht das Drei-Monats-Fenster des täglichen Laufs
  nie.
* **Sieben operative Betriebe** haben keine Yext-Zuordnung: B+L Pforzheim,
  BS Bier & Speisen, Gastronomie Wilsdruffer Straße, SCHAFFERONE,
  WHK Gastronomie, Wirtshaus am Schlossplatz, Wirtshaus Lautenschlager. Sie
  fehlen in jeder Bewertungstabelle — und zwar lautlos: `staendeLaden()` fragt
  je zugeordnetem Betrieb, ein nicht zugeordneter erzeugt keine leere Zeile,
  sondern gar keine.

**Ursache.** Beides hing an `bun run yext --voll` bzw.
`bun run yext:zuordnen --schreiben`. Dieselbe Signatur wie überall in diesem
Projekt: **eine Reparatur, die ein Mensch anstoßen muss, ist keine Reparatur,
sondern eine Verabredung.**

**Was ihn verhindert.** Beides läuft seit dem 14.08.2026 im nächtlichen Lauf,
alle `YEXT_VOLLABGLEICH_TAGE` (30). Der Takt hängt an einem Merker und nicht am
Monatsersten — sonst machte der Ausfall eines einzigen Laufs den Ausfall eines
ganzen Monats. Sichtbar in `mart.yext_abgleich` und `mart.betrieb_ohne_yext`,
mit je einer Prüfzeile.

### Die Bewertungsnote in der Ampel war einen Tag alt

**Symptom.** Zwei Betriebe trugen im Round Table dauerhaft eine Bewertungsnote
aus dem Vortag.

**Ursache.** `yextNachlauf()` war der **letzte** Nachlauf in `src/sync.ts`,
hinter `roundTableNachlauf()` — und `mart.round_table_monat` ist seit Migration
`0039` materialisiert. Die Note kam an, nachdem die Sicht schon aufgefrischt war.

**Die allgemeine Form:** ein Nachlauf, der hinter seinem eigenen Leser steht,
ist einen Tag alt, ohne dass es jemandem auffällt. Dieselbe Falle wie bei
`zuordnungNachlauf()`, die am 13.08.2026 dieselbe Antwort bekommen hat.

**Was ihn verhindert.** `yextNachlauf()` steht jetzt als zweiter Nachlauf, vor
allem Materialisierten. Ein Test in `src/yext/nachlauf.test.ts` vergleicht die
beiden Positionen in `sync.ts`.

---

## 14.08.2026 — der übersprungene Lauf sah aus wie ein erfolgreicher

**Symptom.** Der 05:00-Start füllte die Warteschlange, übersprang den Import (Lauf 90
hielt die Laufsperre bis zu seinem Abbruch um 08:00) und lief danach 15 Minuten
Nachläufe und Yext. In Dokploy: grün, flott, unauffällig. Genau so wurde er gelesen —
als durchgelaufener Sync. Dass kein einziger Posten importiert wurde, stand in einer
einzigen Logzeile (`lauf übersprungen — es läuft bereits einer`) und sonst nirgends;
in `sync.lauf` fehlte der Start komplett.

**Warum das mehr ist als ein Schönheitsfehler.** Es ist zum dritten Mal dieselbe
Signatur (02.08.: Einreihen als eigener Zeitplan fiel aus; 12.08.: Belegarchiv fror
hinter „269 von 269 ok" ein): ein Zweig, der „nichts zu tun" bedeutet, war nur im Log
sichtbar — und Logs liest niemand (AGENTS.md Regel 10). Eine Kette übersprungener
Starts während eines langen Backfills sieht in der Lauf-Historie aus wie ein Loch im
Zeitplan.

**Fix (`0081`, `worker.ts`).** Jeder Start, der nicht arbeitet, hinterlässt eine
sofort beendete Zeile in `sync.lauf`: `uebersprungen` (Notiz nennt den blockierenden
Lauf) oder `gesperrt` (Notiz nennt Art und Ablauf der Zugangssperre). Sichtbar in
`mart.sync_status` und `mart.import_lauf`.

**Die Falle im Fix.** Zwei Leser meinen „letzter echter Lauf" und müssen die neuen
Zustände ausklammern, sonst kippt der Fix ins Gegenteil: `status.ts` prüft die letzten
drei beendeten Läufe auf „alle fehlgeschlagen" — drei Skips verdeckten drei echte
Fehlschläge; `health.ts` misst „veraltet" am jüngsten `beendet_am` — ein Tag voller
Skips hielte `/health` ewig frisch, während der Import steht. Beide filtern jetzt,
beide Tests dazu in `e2e.test.ts` („Sperre gegen parallele Worker").

---

## 19.08.2026 — was der Umbau auf zwei Schleifen ans Licht brachte

Drei Befunde. Der erste bestand schon, der zweite entstand durch den Umbau
und wurde vorher behoben, der dritte ist die Sorte, die man dreimal sucht.

### 1. Ein Kommentar behauptete das Gegenteil dessen, was der Code tat

**Symptom.** In `src/sync/worker.ts` stand über dem FoodNotify-Client:
„Eigener Takt (anderes Zielsystem), **aber dasselbe Tagesbudget aus derselben
Zählung** — der eine Worker bleibt die eine Bremse."

**Befund.** Falsch seit dem 02.08.2026. Der Satz kam am 04.08.2026 herein und
beschrieb den Stand davor. `src/foodnotify/client.ts` zählt seither
`endpunkt LIKE 'fn:%'` gegen `FN_TAGESBUDGET` — zwei Budgets, nicht eines.

**Warum das teuer war.** Der Satz war das einzige geschriebene Argument gegen
genau den Umbau, der jetzt gemacht wurde. Wer ihn las, hielt die Serialität
für eine tragende Entscheidung. Sie war ein Überbleibsel.

**Was ihn verhindert.** Der Kommentar steht jetzt durchgestrichen mit Datum
darüber, nicht gelöscht — sonst stellt der Nächste dieselbe Annahme neu auf.
Das ist der dritte Fall dieser Klasse in diesem Projekt.

### 2. `core.partition_anlegen` vertrug keine zwei gleichzeitigen Anrufer

**Symptom (nachgestellt, PostgreSQL 18.4).** Zwei gleichzeitige Aufrufe für
dieselbe noch fehlende Partition, mit einem `pg_sleep` im Fenster zwischen
`IF NOT EXISTS` und `EXECUTE`:

```
[B] COMMIT
[A] ERROR:  relation "p_2026_10" already exists
[A] CONTEXT: SQL statement "CREATE TABLE part.p_2026_10 PARTITION OF ..."
```

Das reißt die ganze Ladetransaktion mit.

**Wann es aufgetreten wäre.** Alle drei Ladepfade rufen `partition_anlegen`
als erste Handlung ihrer Transaktion, mit
`unnest(ARRAY[current_date, current_date + 1])`. Das Fenster ist also der
**letzte Tag jedes Monats**, beim ersten gleichzeitigen Ladepaar. Ein Fehler,
der an einem Tag im Monat auftritt, wie ein zufälliger Ladefehler aussieht und
danach durch die Wiedervorlage verschwindet.

**Behebung.** Migration `0083`: `CREATE TABLE IF NOT EXISTS` **plus**
`EXCEPTION WHEN duplicate_table OR duplicate_object OR unique_violation THEN
NULL`. Zwei Gürtel, weil `IF NOT EXISTS` das Fenster nicht vollständig
schließt. Der BRIN-Index bekommt dabei seinen Namen ausgeschrieben — ohne
Namen gibt es kein `IF NOT EXISTS`, und der Fall „CREATE TABLE hat
übersprungen" legte sonst einen **zweiten** BRIN-Index auf dieselbe Spalte an:
erlaubt, still, und dauerhaft doppelte Schreiblast.

**Bleibt offen:** `CREATE TABLE ... PARTITION OF` hält eine
`AccessExclusiveLock` auf die *Eltern*tabelle bis zum COMMIT. Solange eine
Ladetransaktion offen ist, warten die INSERTs der anderen Schleife in
`raw.api_antwort`. Einmal im Monat, Dauer einer Ladetransaktion. Siehe
`offene-punkte.md`.

### 3. Ein Test, der grün war, ohne etwas zu zeigen

**Symptom.** Der erste Entwurf des Tests „beide Schleifen arbeiten
verschränkt" zählte die Herkunftswechsel in `sync.aufgabe` und verlangte
`> 1`. Er war grün — **auch gegen den alten, seriellen Worker**, gemessen in
einem Arbeitsbaum auf `HEAD`.

**Ursache.** Der Aufbau benutzte die vier FoodNotify-A1-Posten, die mitten im
Lauf Folgeposten mit anderer Priorität nachreihen. Auch seriell entstanden so
zwei Blöcke und damit zwei Wechsel. Der Test maß die Priorisierung, nicht die
Nebenläufigkeit.

**Behebung.** Der Aufbau ist jetzt der Test: beide Anbieter auf derselben
Priorität, FoodNotify auf `current_date`, LINA im Juni 2026 — eine Schleife
arbeitet damit erst den einen, dann den anderen Block ab, also genau **ein**
Wechsel. Dazu eine künstliche Antwortverzögerung in beiden Attrappen
(`langsamMs` bzw. `fnMock.langsam()`), weil bei Takt 0 sonst die eine Schlange
fertig ist, bevor die andere ihre erste Antwort hat. Gegengeprüft: rot auf
`HEAD`, grün nach dem Umbau.

**Die Lehre, und sie ist die alte.** Ein neuer Test muss gegen den
zurückgebauten Fix **rot** sein. Sonst ist er die Sorte Prüfung, die nie
ausschlägt und deshalb nie hinterfragt wird — dieselbe Klasse wie „grün hieß
nichts gefunden, nicht geprüft".

## Eine Gegenprobe, die den ganzen Bestand nicht gesehen hat (20.08.2026)

**Symptom.** Der Umbau von `mart.vergleichstag` von `LATERAL`-je-Zeile auf
Fensterfunktionen war am 14.08.2026 mit „null Abweichung" gegengeprüft worden.
Der Entwurf verlor trotzdem Zeilen, und eine Spalte war falsch.

**Ursache.** Die Gegenprobe lief über **einen Betrieb und 222 Tage in 2026**.
In diesem Ausschnitt kommen beide Fehler nicht vor:

1. `WHERE vorher > 0` im Entwurf warf die Zeilen am **Anfang der Historie**
   weg — dort gibt es noch keinen vergleichbaren Vortag. Die `LATERAL`-Fassung
   behält sie mit `vergleichstage = 0`. In 2026 gibt es keine solche Zeile.
2. `ferien_abweichung` ist bei `vergleichstage = 0` eine Zählung über die
   **leere Menge**, also `0` und nicht `NULL`. Der Entwurf lieferte `NULL`.
   Betroffen: **1.661 von 9.432 Zeilen (17,6 %)** — weit überwiegend
   dauerhafte Ruhetage, denn ein Betrieb, der montags schließt, hat für jeden
   Montag einen leeren Vorrat. In einem Ausschnitt aus 2026 über einen Betrieb,
   der täglich öffnet: null Fälle.

**Was ihn heute verhindert.** `src/sync/vergleichstag.test.ts` schneidet über
**Betriebe** zu, nicht über den Zeitraum: drei Betriebe mit *voller* Historie,
rund 9.400 Zeilen. Zwei Zusicherungen im Test sorgen dafür, dass ein leeres
oder verkürztes Ergebnis nicht als „null Abweichung" durchgeht — die Probe muss
mehr als 1.000 Zeilen haben **und** mindestens eine mit `vergleichstage = 0`.

**Die Lehre.** Bei einer Rechnung, die je Betrieb und Wochentag über die
gesamte Historie läuft, ist ein Zeitausschnitt keine Stichprobe, sondern eine
andere Rechnung. Zuschneiden über die Entität, nie über die Zeitachse.

## Ein Filter, der nicht durchgereicht wird (20.08.2026)

**Symptom.** `SELECT * FROM mart.vergleichstag WHERE betrieb_key = 42` sah nach
einer billigen Abfrage aus. Eine Gegenprobe über sechs Betriebe lief nach
zwanzig Minuten noch, und ein `pkill` auf den `psql`-Client beendete den
Serverprozess nicht — die Abfrage hielt weiter eine Sperre, an der die nächste
Migration hängenblieb.

**Ursache.** Die Sicht referenziert ihre CTE `basis` **zweimal** (als `b` und
als `r2` in der `LATERAL`). Postgres inlined nur **einfach** referenzierte
CTEs; `basis` wird also materialisiert, und der Filter auf `betrieb_key` wird
nicht hineingereicht. Die Sicht baute für jede Abfrage alle 188.640 Zeilen auf
und scannte sie je Ergebniszeile erneut.

**Was ihn heute verhindert.** Die Sicht liest seit `0084` eine
Materialisierung; der Filter trifft einen Index. Für Gegenproben wird die
**Basis** klein gemacht, nicht das Ergebnis gefiltert.

**Zwei Lehren.** Ein `WHERE` auf einer Sicht ist keine Zusicherung, dass
weniger gerechnet wird — bei mehrfach referenzierten CTEs ist es das Gegenteil.
Und: `pkill` beendet den Client, nicht die Abfrage. Wer eine lange Abfrage
loswerden will, braucht `pg_terminate_backend`, sonst arbeitet sie weiter und
sperrt.

## Der Nullpunkt lag nicht bei null (20.08.2026)

**Symptom.** In der ersten Fassung der Effektsichten sah fast jede Kategorie
leicht negativ aus. Ein *gewöhnlicher* Tag stand bei −3,5 %, und damit hätten
die Kacheln der Reihe nach gemeldet, die Gruppe liege unter ihrem eigenen
Schnitt.

**Ursache.** Kein Fehler in den Daten, sondern die Bauart des Vergleichs: ein
einzelner Tag wird gegen den **Mittelwert** von vier Tagen gestellt.
Tagesumsätze sind rechtsschief — ein paar sehr starke Tage, viele mittlere —,
und bei einer rechtsschiefen Verteilung liegt der Mittelwert über dem Median.
Der typische Tag liegt also unter dem Schnitt seiner vier Vorgänger, ohne dass
irgendetwas schiefgelaufen wäre.

**Was ihn heute verhindert.** `mart.kalendereffekt` und
`mart.kalendereffekt_gruppe` führen `basis_pct` (der gewöhnliche Tag dieses
Betriebs) und `median_gegen_basis_pp` (die Zahl, die man eigentlich meint). Die
Kategorie `brueckentag` enthält dafür ausdrücklich eine Zeile *gewöhnlicher
Tag*, und die Kategorie `wochentag` bleibt stehen, obwohl sie bauartbedingt
nichts misst — beide sind der Maßstab, an dem man einen echten Effekt erkennt.

**Die Lehre.** Wenn eine Kennzahl einen impliziten Nullpunkt hat, muss er
gemessen und danebengestellt werden. Sonst liest jeder gegen die Null, und die
ist hier um dreieinhalb Punkte verschoben.

## Ein Etikett, das für die Hälfte der Zeilen falsch war (20.08.2026)

**Symptom.** Die Zeile „Tag in den Ferien, Vergleichstage nicht" zählte 12.494
Tage. Nachgerechnet waren es 6.430.

**Ursache.** Die Einordnung fragte nur `ferien_abweichung <> 0` — also *irgendein*
Unterschied unter den vier Vergleichstagen. Die Beschriftung behauptet aber
etwas Stärkeres: dass **alle vier** anders liegen. 6.064 Tage mit ein bis drei
abweichenden Vergleichstagen liefen unter einem Etikett, das für sie nicht galt,
und zogen den Median mit.

**Was ihn heute verhindert.** `mart.kalendertag_lage` verlangt
`ferien_abweichung = 4` für die beiden klaren Lagen und führt die Mischfälle als
eigene Zeile *gemischte Ferienlage*.

**Die Lehre.** Eine Klassengrenze, die weicher ist als ihre Beschriftung, ist
eine falsche Zahl mit einer richtigen Überschrift — und niemand liest die
Definition nach, wenn die Überschrift plausibel klingt.

## Ein Join auf einem Ausdruck, und der Plan kippte bei mehr Daten (20.08.2026)

**Symptom.** Der Refresh von `mart.vergleichstag_basis` brauchte 40,9 s. Ohne
jeden Codeeingriff lief er am selben Tag **ins Zeitlimit** — Abbruch nach
1.075 s.

**Ursache.** Dazwischen hatte eine zweite Session den Kalender-Nachlauf
repariert. Der Bestand wurde vollständiger: 10 Bundesländer wurden 16, 1.127
Feiertagszeilen wurden 1.760, 591 Ferienzeiträume wurden 1.268. Damit kippte
der Ausführungsplan von `mart.betrieb_kalender`:

```
Merge Cond:  (p.kuerzel = ftf.kuerzel)
Join Filter: (ftf.datum = (u.geschaeftstag + 1))
```

Vor- und Folgetag wurden als **Ausdruck** im Join gesucht
(`t.geschaeftstag + 1`). Postgres nahm nur das Bundesland als
Verbundbedingung und prüfte das Datum je Zeile als Filter — also für jede der
443.304 Zeilen alle Feiertage dieses Landes, dreimal. Bei zehn Ländern ging das
gerade noch durch.

**Was ihn heute verhindert.** Migration `0088`: Vor- und Folgetag sind Spalten
der Tagesachse statt Ausdrücke im Join, damit ist es eine Gleichheit auf zwei
Spalten und Postgres darf hashen. Die kleinen Verbundtabellen stehen zusätzlich
auf `MATERIALIZED`. Gemessen: **22,0 s** für die Sicht über alle 141 Betriebe,
Wertgleichheit gegen die alte Fassung über 15.720 Zeilen mit null Abweichung
geprüft.

**Die Lehre, und sie ist die teure.** Eine Sicht, die mit dem heutigen Bestand
schnell ist, ist damit nicht schnell. Dieser Plan kippte, weil eine **andere
Baustelle Daten vervollständigte** — die Reparatur war richtig, und trotzdem
war die Folge ein Ausfall. Ein Join auf einem Ausdruck ist die Stelle, an der
so etwas zuerst nachgibt.

## Ein `w.*` in einer Sicht wächst nicht mit (20.08.2026)

**Symptom.** `mart.betrieb_wetter_tag` war als `SELECT s.betrieb_key, b.name,
w.*` gebaut. Nachdem `mart.wetter_tag` in `0087` fünf Spalten dazubekam, fehlten
sie in der Sicht darüber — ohne Fehlermeldung.

**Ursache.** Postgres schreibt die Spaltenliste eines `*` beim Anlegen der
Sicht fest. Was danach in der Quelltabelle entsteht, kommt nie an. Das `*`
sieht mitwachsend aus und ist das Gegenteil.

**Was ihn heute verhindert.** Die Sicht schreibt ihre Spalten aus. Wer eine
`mart`-Sicht auf einer anderen aufbaut, die noch wachsen wird, nennt die
Spalten — oder erzeugt sie in derselben Migration neu.

## Sechzig Sekunden waren zu wenig für ein altes Jahr (20.08.2026)

**Symptom.** Ein Wetter-Backfill über 96 Ortsjahre schrieb 596.032 Zeilen und
meldete **30 Fehler** — alle in den Jahren 2024 und älter, keiner in 2025/2026.

**Ursache.** Nicht die Quelle, sondern das Zeitlimit im Client. Nachgestellt
braucht ein Bright-Sky-Aufruf für 2024 **108 Sekunden**, während die jüngsten
Jahrgänge in wenigen Sekunden kommen; das Archiv wird für alte Jahre spürbar
langsamer. Das Limit stand auf 60 s.

**Was ihn heute verhindert.** Das Limit steht auf 180 s, mit der Messung als
Begründung daneben. Wichtiger noch: ein gescheitertes Ortsjahr ist kein
Verlust — `mart.wetter_rueckstand` führt es weiter als `fehlt`, und die nächste
Nacht holt es erneut. Genau dafür ist der Rückstand eine Zahl, die fallen muss
(Regel 10).

**Nebenbefund, gleicher Tag:** die erste Fassung des Schreibers stapelte 500
Zeilen je `INSERT` und brauchte damit 18 Rundreisen für ein Ortsjahr. Bei 60
Ortsjahren je Nacht wäre der Nachlauf allein eine Stunde gelaufen — für Daten,
die in einer einzigen Antwort ankommen. Jetzt ein `unnest` über zwölf Arrays,
ein Aufruf.

## Ein Test, der die Frische maß statt der Logik (20.08.2026)

**Symptom.** `src/sync/vergleichstag.test.ts` wurde rot, ohne dass jemand die
Logik angefasst hatte.

**Ursache.** Er stellte die `LATERAL`-Fassung gegen die **Materialisierung**.
Als die zweite Session den Feiertagsbestand austauschte, rechnete die eine
Seite mit dem neuen Kalender und die andere mit dem alten. Der Test maß damit
die Frische der Sicht, nicht die Gleichwertigkeit des Umbaus — und schlug für
etwas an, wofür er nicht zuständig ist.

**Was ihn heute verhindert.** Zwei getrennte Zusicherungen: *Ist der Umbau
wertgleich?* prüft der Test live gegen live. *Ist die Sicht frisch?* prüft die
Zeile über `mart.vergleichstag_stand` in `mart.pruefung_uebersicht`. Ein dritter
Test hält Materialisierung und Fensterfassung gegeneinander — aber erst, nachdem
er nachgesehen hat, ob der Kalender überhaupt derselbe ist; sonst sagt er es
laut und prüft nicht.

**Die Lehre.** Ein Test, der zwei Eigenschaften gleichzeitig prüft, schlägt bei
der einen an und meint die andere. Wer ihn dann „repariert", repariert die
falsche.

## Die Sicht, die nach vorn schaut, schaute auf eine Achse ohne Zukunft (20.08.2026)

**Symptom.** `mart.feiertag_kalender` — laut Plan „die einzige Sicht, die nach
vorn schaut, und der Grund, warum jemand das Dashboard zweimal öffnet" —
lieferte **null Zeilen**. Fehlerfrei, schnell, leer. Seit ihrer Entstehung in
`0085`.

**Ursache.** Sie baute auf `mart.betrieb_kalender`, und dessen Tagesachse ist
`SELECT DISTINCT geschaeftstag FROM mart.umsatz_tag` — also ausschließlich
Tage, an denen es bereits Umsatz **gab**. Ein `WHERE geschaeftstag >
current_date` darauf kann nichts finden.

**Wie es aufgefallen ist, und das ist der eigentliche Punkt.** Weder der
Kartentest noch die Prüfsichten haben angeschlagen: das SQL war gültig, die
Sicht existierte, die Karte lief. Gefunden wurde es erst, als **jede einzelne
Karte gegen die Produktivinstanz ausgeführt und ihre Zeilenzahl angesehen**
wurde. 15 von 16 trugen Daten oder waren erklärbar leer (Wetter-Backfill läuft
noch); diese eine war es nicht.

**Was ihn heute verhindert.** `0092`: die Tagesachse kommt aus
`manual.feiertag`, nicht aus dem Umsatz. Dazu `mart.feiertag_vorausschau` als
Prüfzeile — eine Vorausschau, die still leer läuft, sieht aus wie „keine
Feiertage in Sicht" und ist von „kaputt" nicht zu unterscheiden.

**Die Lehre.** „Läuft ohne Fehler" ist bei einer Auswertung keine Aussage. Eine
Karte, die null Zeilen liefert, ist von einer richtigen nur durch **Hinsehen**
zu unterscheiden — und zwar auf dem Bestand, für den sie gebaut wurde. Nach
jeder Übernahme jede neue Karte einmal ausführen und die Zeilenzahl lesen.

## Ein Feldfilter auf eine Tabelle mit Alias, zum zweiten Mal (20.08.2026)

**Symptom.** `uebernehmen.ts` brach ab: zwölf der sechzehn neuen Karten trugen
einen Feldfilter `{{zeitraum}}` auf `mart.kalendertag_lage` bzw.
`mart.wettertag_lage`, führten die Tabelle im SQL aber unter dem Alias `l`
beziehungsweise `w`.

**Ursache.** Dieselbe wie am 28.07.2026: Metabase erzeugt aus einem Feldfilter
`WHERE mart.kalendertag_lage.geschaeftstag BETWEEN …` mit dem **Tabellennamen**.
Steht die Tabelle unter einem Alias, findet Postgres die Referenz nicht — und
zwar erst, wenn jemand den Filter setzt.

**Warum der Kartentest es nicht fand.** `metabase/karten.test.ts` ersetzt den
Platzhalter durch eine einfache Bedingung, nicht durch die
tabellenqualifizierte Form, die Metabase generiert. Der statische Prüfer in
`uebernehmen.ts` fand es dagegen sofort — und **vor** dem ersten Schreibzugriff.

**Ein dritter Fall im selben Durchgang, den der Prüfer nicht sehen konnte:**
`kw_tagesliste` ließ den Feldfilter auf `mart.vergleichstag_basis` zeigen,
während das SQL aus `mart.vergleichstag` las. Die Tabelle kam im SQL gar nicht
vor, also gab es auch keinen Alias zu bemängeln. Wer einen Feldfilter setzt,
prüft **beides**: dass die Tabelle im SQL vorkommt, und dass sie ohne Alias
dasteht.

**Zum dritten Mal (29.09.2026), und diesmal lag es am Test.** `pe_bereich` und
`dd_betrieb_personal` bekamen beim Umbau auf die Monatsquoten `JOIN mart.round_table_monat r`
und einen Feldfilter auf `round_table_monat.monat`. Der Kartentest war grün (598/598), erst
`uebernehmen.ts` brach ab. Grund: `karten.test.ts` ersetzte jeden Feldfilter durch `true` —
damit war er für genau diese Falle blind, obwohl sein Kopfkommentar sie als Anlass nennt. Er
setzt jetzt `tabelle.spalte` ein wie Metabase, und Postgres meldet den Alias selbst
(„missing FROM-clause entry").


## Eine Division, die nur in Produktion durch null ging (21.08.2026)

**Symptom.** `dd_betrieb_effektivitaet` auf ③ Betrieb meldete in Metabase
`ERROR: division by zero`. Lokal lief die Karte, `metabase/karten.test.ts` war
grün, `uebernehmen.ts` hatte sie ohne Beanstandung übernommen.

**Ursache.** Die Karte rechnet Umsatz je Personalstunde. Die inneren Divisionen
sind mit `eff_gesamt > 0` abgesichert, die **äußeren fünf** waren es nicht:

```sql
round(s.umsatz / s.personalstunden, 1)
```

`personalstunden` ist `sum(e.umsatz / p.eff_gesamt)`. Ergibt diese Summe exakt
0 — ein Tag mit null Umsatz und erfassten Stunden —, dividiert die Karte durch
null. Im lokalen Bestand gibt es keinen solchen Tag, im produktiven schon.

**Warum keine der drei Prüfungen es fand.** `karten.test.ts` fährt `EXPLAIN`:
Postgres prüft damit Syntax, Tabellen, Spalten und Typen, **führt aber nicht
aus** — eine Division durch null entsteht erst beim Rechnen. Der statische
Prüfer in `uebernehmen.ts` sucht nach Aliasfallen und wirkungslosen Filtern,
nicht nach Laufzeitfehlern. Und der lokale Bestand kannte den auslösenden Fall
nicht.

**Was ihn heute verhindert.** `nullif(s.personalstunden, 0)` an allen fünf
Stellen. Der Wert kann dadurch nichts Richtiges verändern — er macht aus einem
Absturz eine leere Zelle.

**Die Lehre, und sie ist dieselbe wie eine Seite weiter oben.** Nach jeder
Übernahme jede berührte Karte einmal **ausführen**, nicht nur übernehmen. Ein
grüner Provisionierungslauf sagt, dass die Karte angelegt wurde — nicht, dass
sie rechnet. Zwei von achtzehn Karten dieses Durchgangs waren fehlerfrei
angelegt und trotzdem unbrauchbar: eine lieferte still null Zeilen
(`mart.feiertag_kalender`), eine stürzte ab.

---

## Pflichtartikel: vier Fehler, die alle eine plausible Zahl erzeugt hätten (22.08.2026)

Beim Bau der Pflichtartikelauswertung (Migration `0094`). Keiner der vier hat
sich gemeldet — jeder lieferte ein Ergebnis, das man hätte weitergeben können.

### 1. Der falsche Schlüssel: `core.ware.fn_id` statt `bestellposition.lieferanten_nr`

**Symptom.** Die Pflichtartikellisten nennen Lieferanten-Artikelnummern (Distra
`300047`, Chefs Culinar `60038400`). Der naheliegende Join geht über
`core.ware.fn_id` — und traf bei Enchilada **100 %**, bei Aposto **10,1 %** und
bei Wilma Wunder **18,2 %**.

**Ursache.** `core.ware.fn_id` führt **zwei verschiedene Nummernkreise in
derselben Spalte**, unterschieden durch `core.ware.quelle`:

| `quelle` | Bedeutung | Aposto | Enchilada | Wilma Wunder |
|---|---|---:|---:|---:|
| `concrete_product` | interne FoodNotify-ID | 9.449 | 3.114 | 12.609 |
| `lieferant` | Lieferanten-Artikelnummer | 29 | 3.032 | 184 |

Enchilada traf zu 100 %, weil dort zufällig 3.032 Waren mit `quelle =
'lieferant'` stehen. Bei Aposto sind es 29. Die interne ID ist zudem nicht
einmal je Ware eindeutig: derselbe Aperol steht bei Aposto unter **zwanzig**
`concrete_product`-IDs, eine je Gebinde und Shop-Zuordnung.

**Was ihn heute verhindert.** Der Abgleich läuft über
`core.bestellposition.lieferanten_nr` — die Spalte ist über alle vier Marken zu
**99,8 %** gefüllt (591.590 von 634.175 Positionen), und die Trefferquote der
Listennummern liegt bei 96,9 bis 100 %.

**Die Lehre.** Eine Trefferquote von 100 % bei einer Marke und 10 % bei der
nächsten ist kein Datenproblem der zweiten Marke, sondern ein Hinweis auf den
falschen Schlüssel. Die erste Zahl hat es fast verdeckt.

### 2. Die Bereichsbindung, die kein Mensch hinterfragt hätte

**Symptom.** Aposto stand mit **80,7 %** Einkauf abseits der Bar-Pflichtliste
da — ein Wert, der nach einem schweren Befund aussieht.

**Ursache.** Die Listen sind nach Küche und Bar gegliedert, und
`core.kostenstelle.art` kennt genau dieselben zwei Werte. Der Join lag also auf
der Hand. Er ist trotzdem falsch: die größten „abseits"-Posten der Aposto-**Bar**
waren Mozzarella (48.382 €), Pizzateigkugeln, Spaghettinester und Rumpsteak.
**Die Betriebe buchen nicht so, wie die Liste gegliedert ist** — Küchenware
läuft über die Bar-Kostenstelle und umgekehrt.

**Was ihn heute verhindert.** Geprüft wird je Konzept gegen die **Vereinigung**
beider Listen. Der Bereich bleibt als beschreibende Spalte erhalten, nie als
Bedingung. Aposto fiel damit von 80,7 auf **34,1 %**.

**Die Lehre.** Zwei Felder mit denselben Ausprägungen sind noch keine
gemeinsame Dimension. Hier hieß beides „Küche" und „Bar" und meinte einmal die
Gliederung einer Karte und einmal die Buchungsstelle einer Bestellung.

### 3. `core.name_norm()` auf einem Artikelnamen — `kg` ist dort kein `kg`

**Symptom.** Der Namensabgleich zwischen Listenposition und Bestellposition traf
Artikel mit Gebindeangabe nicht.

**Ursache.** `core.name_norm()` stammt aus `0073` und ist für **Betriebsnamen**
gebaut. Sie streicht am Wortende Rechtsformen — `gmbh`, `ohg`, `ug` und `kg`,
weil das dort **Kommanditgesellschaft** heißt. In einem Artikelnamen sind
dieselben zwei Buchstaben eine **Mengenangabe**:

```
core.name_norm('Cheddar / Gouda Mix Karton 4 X 2,5Kg')
  -> 'cheddar / gouda mix karton 4 x 2,5'
```

„2,5Kg" und „2,5" sind nicht dasselbe Produkt. Ein Vergleich, der die Menge
wegwirft, trifft das falsche Gebinde und meldet sich nicht.

**Was ihn heute verhindert.** `core.artikel_name_norm()` (Migration `0094`) —
faltet Umlaute und Akzente, löscht Apostrophe (der nachgemessene Befund aus
`0073`: „Bailey's" → „baileys", nicht „bailey s"), schneidet FoodNotifys
Gebindewiederholung ab dem Doppelpunkt ab und streicht **keine** Wortendungen.

**Die Lehre.** Eine Normalisierungsfunktion trägt die Annahmen ihres
Gegenstands. Sie auf einen anderen Gegenstand anzuwenden ist keine
Wiederverwendung, sondern ein stiller Bedeutungswechsel.

### 4. Drei materialisierte Sichten, fehlerfrei angelegt und leer

**Symptom.** Migration `0094` lief ohne Fehler durch. `mart.pflichtartikel_stand`
zeigte alle sechs Listen mit 765 Positionen — und
`mart.pflichtartikel_klassifikation` gab **null Zeilen** zurück.

**Ursache.** `CREATE MATERIALIZED VIEW ... AS SELECT` füllt **sofort**, mit dem
Stand dieses Augenblicks. Die Sichten entstehen in Abschnitt 7, 8 und 10 der
Migration, die Listen kommen aber erst in Abschnitt 18 dazu. Zwischen beiden lag
die gesamte Auswertung — auf einer leeren Tabelle.

**Was ihn heute verhindert.** Abschnitt 19 der Migration frischt alle drei am
Ende ausdrücklich auf, absichtlich ohne `CONCURRENTLY` (das braucht einen
vorhandenen Stand — dieselbe Falle wie in `0084`; der SQLSTATE dafür ist
`0A000` und nicht `55000`, berichtigt am 21.09.2026, siehe `importer.md`).

**Die Lehre — und es ist die dritte Wiederholung derselben.** Reihenfolge in
einer Migration ist Fachlogik, nicht Formatierung. Eine leere materialisierte
Sicht erzeugt keinen Fehler, sondern eine leere Seite, und eine leere Seite
sieht aus wie „keine Beanstandungen" (Regel 10). Genau wie
`mart.feiertag_kalender` in `0092`: fehlerfrei, schnell, leer.

### Nachtrag: derselbe Fehler zweimal in einer Ortsauflösung

Die 24 regionalen Gerichte der Wilma-Wunder-Küchenliste („Sauerbraten (Dresden,
Köln, Düsseldorf)") sollten auf Betriebe aufgelöst werden. Sieben von 24 blieben
ohne Treffer — und zwar aus **zwei** Gründen gleichzeitig:

* **Umlaute nur auf einer Seite gefaltet.** Die Vorlage schreibt „Nürnberg",
  `core.name_norm` macht aus dem Betriebsnamen „wilma wunder nuernberg". Ein
  Vergleich, der nur eine Seite faltet, findet nichts — und liefert dabei keinen
  Fehler, sondern eine leere Menge.
* **Wortreihenfolge.** Die Vorlage sagt „Mainz Ballplatz", der Betrieb heißt
  „Wilma Wunder **Ballplatz Mainz** GmbH". Jeder Teilstringvergleich über die
  ganze Angabe scheitert daran.

Heute laufen **beide** Seiten durch `core.name_norm`, und getroffen wird
**wortweise**: jedes Wort der Ortsangabe muss im Betriebsnamen vorkommen, die
Reihenfolge ist egal. Vorher 7 von 24 ohne Betrieb, danach 0.
`mart.pflichtartikel_regional_offen` führt die Zahl weiter, denn sie darf nicht
still wieder wachsen.


## Eine Messung, die etwas anderes fragte, als ihr Begleittext sagte (24.08.2026)

**Symptom.** `bun run lina-fragen d10` sollte klären, ob LINAs Personalstammdaten je
Betrieb erreichbar sind — die Frage, an der die Kennzahl „Fluktuationsraten" hängt. Der
Begleittext lautete *„Die Mitarbeiterverwaltung einmal MIT Betriebskontext abrufen (Weg A,
wie die Ladenakte)"*. Ergebnis: **HTTP 200, 0 Bytes.**

**Ursache.** Der Aufruf ging als `GET /personal/mitarbeiter/manageusers?admin=1` hinaus.
`admin=1` ist **kein Betriebskontext** — es ist ein Schalter, den fast jeder Ladenakte-Pfad
ohnehin trägt. Der Betriebsweg (Weg A) läuft über `/…/laden/<hash>/admin/1/` oder über einen
`storeId`-Token, den man sich in zwei Schritten holt (`belegarchivToken()` in `messen.ts`
macht genau das). Die Messung hat also die Konzernebene ein zweites Mal gefragt und sich als
Betriebsebene ausgegeben.

**Warum das gefährlich ist und nicht nur schlampig.** Das Ergebnis war nicht offensichtlich
falsch, sondern *unauffällig*: ein leerer 200er hätte sich mühelos als „auch je Betrieb
nichts" lesen lassen — und damit hätte eine Kennzahl auf Grundlage einer Messung als
unerreichbar gegolten, **die nie stattgefunden hat**. Genau die Bauart Fehler, die dieses
Projekt sonst in den Daten hat: eine plausible Antwort auf eine ungestellte Frage.

**Was ihn künftig verhindert.** `d10` ist dreischrittig und benennt jeden Schritt einzeln:
Rechtelage aus `/common/api/menu` (dieselbe Quelle, aus der der `access:false`-Befund vom
25.07.2026 stammt), die Seite als **HTML** statt als JSON, und der Ladenakte-Baum des
Betriebs — der zeigt, ob es je Betrieb überhaupt einen Personalknoten gibt, statt es
anzunehmen. Dazu ein Deutungseintrag für „200 mit leerem Body", der vorher fehlte.

**Die stehengebliebene Lehre für die anderen Messungen:** Wo `aufruf:` einen Weg behauptet,
muss `pfad:` und `parameter:` diesen Weg auch gehen. Bei `d2` steht `ebene: 'betrieb'` als
Parameter — **ungeprüft, ob LINA den kennt.** Wer `d2` fährt, sieht sich das vorher an.

## Vier Fehler in der Bounti-Anbindung, gefunden vor dem ersten Deploy (24.08.2026)

Gefunden durch eine adversariale Vorab-Prüfung des Änderungssatzes (48 Befunde, 27 überlebten
die Gegenrede) und durch das Nachfahren des Laufs. **Keiner davon hätte einen Fehler geworfen** —
alle vier enden mit „bounti-nachlauf fertig".

### 1. Das Aufräumen ohne Gegenstück löschte ALLE Zuordnungen

**Symptom (nachgestellt, nicht vermutet).** Antwortet `GET /locations` einmal ohne die
`rows`-Hülle — oder bricht der Seitenlauf ab —, ist `core.bounti_mitarbeiter_standort`
danach **leer**, während `core.bounti_standort` unverändert gefüllt aussieht. Jede
Betriebszahl ist ab da leer, der Lauf meldet Erfolg.

**Ursache.** Der `INSERT` hing an `if (msM.length > 0)`, das `DELETE` daneben an
`if (alleIds.length > 0)` — **zwei verschiedene Bedingungen aus zwei unabhängigen Quellen.**
Ist `msM` leer, liefert `unnest('{}','{}')` null Zeilen, `NOT EXISTS` ist damit für jede Zeile
wahr, und die Anweisung räumt sämtliche Zuordnungen der geladenen Personen ab. Lokal
nachgemessen: 5 von 5 Zeilen getroffen.

**Was ihn künftig verhindert.** Beide `DELETE` hängen jetzt am selben Wächter wie ihr `INSERT`.
Zusätzlich bricht `stammdatenLaden()` ab, wenn Bounti **null Standorte** liefert — eine leere
Stammliste ist nie ein gültiger Zustand, und ein Abbruch ist sichtbar (Merker bleibt stehen,
`/status` meldet nach 48 h), ein leergeräumter Bestand nicht. `src/bounti/schutz.test.ts`
prüft beides.

### 2. Eine doppelte Zeile kippte den ganzen Sammel-INSERT

**Symptom.** `ON CONFLICT DO UPDATE command cannot affect row a second time` (SQLSTATE 21000)
— und zwar nicht für die doppelte Zeile, sondern für **alle** Zeilen der Anweisung.

**Ursache.** Bountis Cursor zeigt auf die ID des ersten Elements der nächsten Seite.
Verschiebt sich das Fenster während des Blätterns (jemand legt eine Person an), erscheint eine
Zeile auf zwei Seiten. Bei 4.796 Mitarbeitenden über 48 Seiten ist das kein theoretischer Fall.

**Was ihn künftig verhindert.** `ohneDoppel()` vor jedem Sammel-INSERT. Derselbe Fehler,
dieselbe Antwort wie bei `einmalig()` in `src/pflege/kalender.ts`.

### 3. Der zweite Lauf meldete „offen: 81", wo nichts offen war

**Symptom.** Erster Zuordnungslauf: 62 von 88 zugeordnet. Zweiter Lauf gegen dieselbe
Datenbank: **7 zugeordnet, 81 offen.**

**Ursache.** Der Schutz gegen Doppelvergabe schließt jeden Betrieb aus, der schon einem
Bounti-Standort gehört. Beim zweiten Lauf gilt das auch für **seinen eigenen** Standort — der
findet dann keinen Kandidaten mehr und fällt auf „offen".

**Warum das gefährlich ist.** Der Schreibvorgang blieb korrekt; falsch war nur die Meldung.
Genau das ist die teurere Sorte: ein nächtliches Protokoll mit „offen: 81" führt dazu, dass
die Zahl nicht mehr gelesen wird — und dann fehlen auch die echten Fälle.

**Was ihn künftig verhindert.** `zuordnungRechnen()` bekommt die bestehenden Zuordnungen als
Parameter; ein Standort, der schon zugeordnet ist, ist ein Treffer (`art = 'bereits
zugeordnet'`) und keine offene Frage. Drei Tests, einer davon für den Zustand von vorher.

### 4. Sechs Prüfzeilen, die niemand las

`mart.pruefung_bounti` stand als eigene Sicht da — gelesen wurde sie von nichts.
`mart.pruefung_uebersicht` dagegen hängt an einer Metabase-Karte und an den
Ende-zu-Ende-Tests. Eine Messung, die niemanden erreicht, ist genau das, wovor Regel 10 warnt.
Die Zeilen werden jetzt angehängt — mit demselben `pg_get_viewdef`-Verfahren wie in `0094`,
das die Sicht ergänzt statt sie neu zu schreiben.

**Die gemeinsame Lehre der vier:** drei davon standen in Code, der bereits einmal gegen die
echte Schnittstelle gelaufen war und dabei 15.804 Zuweisungen korrekt geladen hat. **Ein
gelungener Lauf beweist nicht, dass der nächste gelingt** — er beweist nur, dass die
Bedingungen dieses einen Laufs günstig waren.

---

## „Rund 40 %" neben einer Kachel, die 5.832 zeigt (24.08.2026)

**Symptom.** Die Kachel `bo_kachel_ohne_frist` zeigt für die operativen Betriebe **5.832**.
Ihre Beschreibung sagte: *„Ist die Zahl groß — konzernweit sind es rund 40 % —…"*. Dieselbe
Angabe stand in vier Dokumenten und im Kopfkommentar der Kartendatei.

**Beide Zahlen stimmen.** 29.513 der 74.683 Zuweisungen tragen kein Fälligkeitsdatum, das
sind 39,5 %. Nur zählt die Kachel etwas anderes: Im `CASE` von
`mart.bounti_schulung_person` gewinnt `abgeschlossen` vor `ohne Frist` — und **21.505 der
29.513 sind längst abgeschlossen**. Offen und ohne Frist bleiben 8.008, in operativen
Betrieben 5.832 von 57.984, also **10,1 %**.

**Warum das die gefährlichere Sorte Fehler ist.** Nichts stürzt ab, keine Prüfung schlägt
an, und beide Zahlen halten einer Einzelprüfung stand. Der Fehler entsteht erst durch die
Nachbarschaft: Wer die Kachel liest und den Satz daneben, rechnet 5.832 gegen 40 % und
schließt auf einen Gesamtbestand von 14.500 Zuweisungen. Der ist frei erfunden.

**Gefunden beim Gegenrechnen**, nicht beim Testen — `SELECT sum(ohne_frist) … WHERE
in_bounti AND operativ` gegen `count(*) … WHERE faellig_am IS NULL`. Die 521 Kartentests
prüfen, ob eine Abfrage läuft; ob ihre Beschreibung dasselbe meint wie ihr Ergebnis, prüft
nichts.

**Was ihn künftig verhindert.** Keine Prüfung — die gibt es hier nicht. Stattdessen eine
Regel, die jetzt im Kopf von `karten-bounti.ts` steht: **eine Prozentangabe in einer
Beschreibung muss denselben Nenner haben wie die Karte selbst, oder ihren Nenner
ausdrücklich nennen.** Die Kachel heißt jetzt „Offen, ohne Frist" statt „Zuweisungen ohne
Frist", und die Beschreibung nennt beide Zahlen mit ihrem jeweiligen Bezug.

Dieselbe Falle wie bei den zwei Personalkosten-Größen auf einer Seite (`dashboards.md`):
zwei richtige Zahlen nebeneinander, die niemand auseinanderhält, weil niemand dazuschreibt,
dass es zwei sind.

---

## „Der Sync-Lauf ist stündlich" — er ist täglich (24.08.2026)

**Symptom.** Achtzehn Stellen im Code und in den Dokumenten begründen eine
Entscheidung mit „der Zeitplan startet stündlich": die Laufsperre, das
Tagesbudget in `LinaClient`, die Zugangssperre in der Datenbank, die
20-Stunden-Fenster von Yext und Bounti.

**Gemessen.** In `sync.lauf` steht seit dem 15.08.2026 **genau ein Lauf je Tag**,
täglich zwischen 05:03 und 05:08. Und — das ist der schlagende Teil — **keine
einzige Zeile mit `status = 'uebersprungen'`**. Migration `0081` legt diese Zeile
seit dem 14.08.2026 für jeden Start an, der die Laufsperre belegt findet. Ein
Lauf dauert zehn Stunden; bei einem stündlichen Zeitplan wären das rund **neun
übersprungene Zeilen pro Tag**. Es gibt null.

**Was daran folgenlos ist.** Die Entscheidungen selbst bleiben alle richtig. Die
Laufsperre schützt weiterhin — nur nicht gegen 24 Läufe am Tag, sondern gegen
einen von Hand ausgelösten **zweiten** Lauf desselben Tages; am 14.08.2026 gab es
genau das (00:14 und 09:26). Das Tagesbudget in der Datenbank statt im Speicher
ist bei einem täglichen Takt sogar zwingender, nicht weniger.

**Was daran nicht folgenlos ist.** Bei einem täglichen Takt bekommt ein
Nachlauf, dessen Lauf abbricht, **an diesem Tag keine zweite Gelegenheit** —
30 der bisher 101 Läufe stehen auf `abgebrochen`. Bei stündlichem Takt hätte er
sie. Das ändert nichts an der Bauweise, aber an der Erwartung: „läuft morgen
wieder" heißt hier wirklich morgen und nicht in einer Stunde.

**Warum die Annahme so lange stand.** Sie war einmal richtig — die frühen
Kommentare stammen aus dem Juli 2026, als der Zeitplan tatsächlich stündlich
lief. Geändert wurde er in Dokploy, also außerhalb des Repositorys, und ein
Kommentar altert nicht mit. Die Prämisse ist danach von Datei zu Datei
weitergereicht worden, weil sie als „bekannt" galt: `bounti/nachlauf.ts` zitiert
`yext/nachlauf.ts`, `config.ts` zitiert beide.

**Korrigiert sind die drei Bounti-Stellen** (`bounti/nachlauf.ts`,
`bounti/laden.ts`, `config.ts` bei `BOUNTI_ABSTAND_STUNDEN`) — jeweils mit der
Messung und der Begründung, warum die Sperre trotzdem bleibt. **Offen sind
fünfzehn weitere** in `yext/nachlauf.ts`, `sync/worker.ts`, `lina/client.ts`,
`foodnotify/client.ts`, `sync/e2e.test.ts`, `docs/importer.md` und
`docs/entscheidungen.md`. Sie sind hier aufgeführt statt stillschweigend
mitgeändert, weil jede von ihnen ein eigenes Argument trägt, das man einzeln
nachlesen muss — eine Sammelersetzung von „stündlich" durch „täglich" würde
mindestens zwei davon in eine falsche Aussage verwandeln.

**Die Lehre.** Eine Tatsache über die Umgebung, die außerhalb des Repositorys
eingestellt wird, gehört nicht in achtzehn Kommentare, sondern an **eine** Stelle,
auf die die anderen verweisen. Und sie gehört gemessen: `sync.lauf` wusste die
Antwort die ganze Zeit.

## Vier Befunde aus neun Nächten Import — alle still (10.09.2026)

Die Läufe 112 bis 120 (02.–10.09.2026) liefen je rund zwei Stunden, jede Quelle hatte
Zulauf, der Backfill stand auf 100 %, keine Zugangssperre. Alles grün — und darunter vier
Fehler, zwei davon mit fehlenden Zahlen im Round Table. Gemessen gegen Produktion über die
Metabase-API; Migration `0100` und der zugehörige Commit beheben alle vier.

### 1. `pflege/` war nie im Container

**Symptom.** `sync.pflege_import` hat in Produktion **0 Zeilen**. `mart.pflege_stand` führt
`manual.marktindex` (Stand 05/2026) und `manual.om_einschaetzung` (06/2026) als „veraltet",
`mart.round_table_unvollstaendig` alle 56 operativen Betriebe mit `fehlt_om = true` — in
jedem Monat seit Juli.

**Ursache.** Das Dockerfile kopierte `src` und `migrations`, nicht `pflege`. `pflegeEinlesen()`
prüft `existsSync(PFLEGE_ORDNER)` und kehrt bei Fehlen mit `log.debug` zurück — in Produktion
läuft `LOG_LEVEL=info`, die Zeile erschien also nie. Was in `manual.*` steht, kam von einem
Lauf vom Notebook aus (25.08.2026, 12:00, derselbe Zeitstempel wie der letzte gelungene
Pflichtartikel-Refresh). Der Kommentar in `tabellen.ts` versprach „mit dem Container
ausgerollt"; niemand hatte geprüft, ob der Container den Ordner hat.

**Verhindert durch.** `COPY pflege ./pflege` und `chmod` im Dockerfile;
`src/pflege/dockerfile.test.ts` liest das Dockerfile und hält beides fest (derselbe Stil wie
`phasen.test.ts`); der fehlende Ordner ist jetzt `log.warn` mit Hinweis auf die COPY-Zeile.

### 2. Zwei Kassen lieferten elf Tage später — der Umsatzbericht blieb bei null

**Symptom.** `core.umsatzbericht_tag` führt Aposto Schwetzingen vom 04. bis 14.08. und
Enchilada Aschaffenburg vom 31.07. bis 10.08. mit 0 Rechnungen und 0 € — je elf Tage.
`core.artikelverkauf_tag` kennt für dieselben Tage 45.486 € bzw. 37.570 € netto. Beide
Betriebe standen so im August-Round-Table.

**Ursache.** Beide Kassen lieferten erst nach elf oder mehr Tagen an LINA. Der Umsatzbericht
wird `NACHZUEGLER_TAGE = 10` Tage lang erneut geholt, der Artikelverkaufsbericht 21 Tage. Als
die Nachlieferung kam, war das kurze Fenster zu; das lange sah sie noch. Kein Mechanismus
holte jenseits des Fensters nach — `historieNachziehen()` prüft, ob je ein Posten existierte,
nicht, ob er etwas brachte. Beweis je Tag: der letzte Roh-Abruf von
`getArtikelverkaufsbericht` (`rows[encId].netto`) gegen `core.umsatzbericht_tag`.

**Verhindert durch.** `mart.umsatztag_luecke` (Artikelverkauf > 0, Umsatzbericht = 0, älter
als das Fenster) und `nulltageNachziehen()`, das diese Tage für jeden Konzern-Tagesbericht mit
kurzem Fenster neu einreiht — höchstens `NULLTAGE_JE_LAUF` je Nacht, drei Anläufe je Tag im
Wochenabstand, danach `aufgegeben` und in der Prüfübersicht gezählt. Die 22 bekannten Tage
holt der erste Lauf nach dem Deploy. Grenze: ein Ausfall, der länger dauert als das Fenster
des Artikelverkaufs (21 Tage), ist für beide Berichte unsichtbar.

### 3. Der Wächter über das Fenster war blind, und die Messung, die ihn begründete, war Rauschen

**Symptom.** `mart.pruefung_uebersicht` meldete „Nachzügler: Änderungen am Rand des Fensters"
nur für Ladenakte-Momentaufnahmen (Rand 0, trivial) — nie für einen LINA-Tagesbericht.
Dabei änderten sich `getUmsatzbericht` an Tag 10 noch 3 von 63 Abrufen (die beiden
Kassenausfälle aus Punkt 2) und `getPersonalkosten` an Tag 22 noch **24 von 30**.

**Ursache, zweifach.** `mart.nachzuegler_tiefe` setzte `rand` auf den größten je beobachteten
Abstand — und Lauf 1 (26.07.2026) hatte 38 Tage mit Abstand 23 bis 60 einmalig geholt. Der
Rand stand also für jeden Bericht bei 60, die Prüfung verglich gegen ein Fenster, das es nicht
gibt. Und die Kurve für `getArtikelverkaufsbericht` (bis Tag 21 „rund 30 Änderungen je Tag",
die Begründung der 21 Tage vom 13.08.) war kein Nachbuchen: LINA liefert das Feld `columns`
in zufälliger Reihenfolge (2.466 von 3.414 Positionen vertauscht, Inhalt gleich), der Hash des
Rohtexts unterschied sich bei jedem Abruf. Die echten Änderungen an Tag 20 waren sieben
Betriebe mit drei Preisen und ein paar Null-Einträgen.

**Verhindert durch.** `sync.quelle.nachzuegler_tage` trägt das konfigurierte Fenster
(`quellenSpiegeln()`), die Sicht misst den Rand daran und schlägt an, wenn dort mehr als jeder
zehnte Abruf noch eine Änderung bringt. Der LINA-Client hasht eine kanonische Form (sortierte
Schlüssel, `columns` nach `artnr`; `lib/text.ts`, `Endpunkt.kanonisch`). Für
`getPersonalkosten` gibt es eine monatliche Nachlese über 62 Tage (`nachlese_tage`), weil Lohn
monatlich schließt und ein 62-Tage-Fenster bei 20 Sekunden je Aufruf nicht tragbar wäre.

### 4. Der Pflichtartikel-Refresh scheiterte sechzehn Nächte lang an „Rapsöl"

**Symptom.** `mart.materialisierung_stand`: die drei `pflichtartikel_*`-Sichten „veraltet",
zuletzt aufgefrischt 25.08.2026 12:00. Das Pflichtartikel-Dashboard zeigte zwei Wochen alte
Zahlen, ohne dass es jemand sah.

**Ursache.** `REFRESH MATERIALIZED VIEW CONCURRENTLY` braucht den Unique-Index
`(konzept, gueltig_von, nr, nm)`. Das CTE `ist` in `0094` führte `name_roh` im DISTINCT;
seit Ende August kommen Bestellpositionen als „Rapsöl 10L" **und** „Rapsoel 10L" (dazu
„Milchaufschäumer"/„Milchaufschaeumer", „rahmkä"/„rahmkae") — gleiche Nummer, gleicher
normalisierter Name, zwei Zeilen. Der Refresh warf, `pflichtartikelSichtenNachlauf()` fing
und schrieb `log.warn`. Gefunden, indem die Sichtdefinition in einem DO-Block gegen Produktion
gerechnet und das Korn gezählt wurde: 4.478 Zeilen, 6 Dubletten.

**Verhindert durch.** `0100` legt die Klassifikation mit `min(name_roh)` je Korn neu an (und
mit ihr die elf abhängigen Sichten, wortgleich); `src/sync/pflichtartikel_sichten.test.ts`
bestellt beide Schreibweisen und verlangt einen durchlaufenden CONCURRENTLY-Refresh mit einer
Zeile. Ein gescheiterter Refresh ist in allen fünf Nachläufen jetzt `log.error`.

### Nebenbefund: neun Läufe „teilweise", und die Zahl stimmte auch nicht

Alle neun Läufe standen auf `teilweise` — wegen 1 bis 11 `fn:bestellpositionen` mit HTTP 500,
alle aus einer Kostenstelle (Bar Enchilada Augsburg, DISTRA). `fehler++` zählte auch bekannte
Wiederholer, und ein aufgegebener Posten zählte als Fehler **und** als übersprungen: Lauf 112
meldete 11 Fehler und 11 Übersprungene für dieselben elf Posten, `sync.aufgabe` führte null
Fehler. Seit 10.09. färben nur Erstfehler den Lauf; Wiederholer stehen in der Notiz, Aufgegebene
zählen als übersprungen. Zu den 500ern selbst: 287 von 318 kamen später doch — alle am Tag 9
bis 11, nach drei Fehlnächten plus Wiederbelebung, also im Takt unseres Zeitplans. Liefer- und
Belegdatum erklären sie nicht (gleiche Quote davor und danach). Jetzt eine Wiedervorlage je
Nacht, zehn Nächte lang (`FN_POSITIONEN_MAX_NAECHTE`).

### Und ein Test, der die Sperre hielt

Die neuen Nachfüllschritte reihten in der e2e-Datei Dutzende LINA-Posten ein (auf einem Klon
mit Artikelverkauf, aber ohne Umsatzbericht sogar Hunderte). Der „Durchstich"-Test lief in
sein Zeitlimit von fünf Sekunden, der Lauf hielt die Laufsperre weiter, und fünfzehn spätere
Tests endeten als `lauf_uebersprungen`. Die e2e-Umgebung setzt seither `HISTORIE_JE_LAUF`,
`NULLTAGE_JE_LAUF` und `NACHLESE_JE_LAUF` auf 0: ein Lauf holt dort nur, was der Test
eingereiht hat.

## Die Migrationen laufen aus dem Nichts nicht durch (13.09.2026)

**Symptom.** Auf einer leeren Datenbank bricht `bun run migrate` — und jede Nachbildung
davon, nummerierte Dateien alphabetisch, jede in ihrer Transaktion — bei der 40. Datei ab:
`0039_betriebsstatus_und_plausibilitaet.sql` meldet `column p.gebinde does not exist`.
Stellt man diese Datei hinter `0041` zurück, scheitert als nächstes
`0039_einkaufspreis_belastbar.sql` mit `column bp.preis_je_einheit does not exist`. Die
Spalten entstehen in `0041_einkaufspreis_gebinde` und `0042_bestellposition_preis`.

**Ursache.** Zwei Dateien tragen eine Nummer, die kleiner ist als die der Migrationen,
auf die sie sich stützen. In Produktion hat das nie gestört: `public.schema_migration`
merkt sich Dateinamen, und angewendet wird, was beim jeweiligen Deploy neu war — die
Reihenfolge war die des Erscheinens, nicht die der Nummer. Die Nummer beschreibt also
nicht die Anwendungsreihenfolge, und nur die Produktionsdatenbank weiß sie noch.

**Nachgemessen 13.09.2026** auf PostgreSQL 16 in der Agentenumgebung (18 stand nicht zur
Verfügung; die Fehler sind fehlende Spalten, keine Versionsmerkmale). Ein Versuch, die
verbleibenden 62 Dateien in Wiederholungsrunden anzuwenden, kam auf 64 von 101 und blieb
dann an `cannot drop columns from view` hängen — `CREATE OR REPLACE VIEW` verträgt keine
Reihenfolge, in der eine spätere Fassung vor einer früheren läuft.

**Was das heute bedeutet.** Eine frische Testdatenbank nach `docs/`-Anleitung
(`createdb lina_test && TEST_DATABASE_URL=…`) lässt sich mit dem Repository allein nicht
aufbauen; die DB-Tests setzen stillschweigend eine Datenbank voraus, die die Migrationen in
Produktionsreihenfolge gesehen hat. Ein neuer Rechner braucht ein `pg_dump --schema-only`
aus Produktion.

**Was ihn künftig verhindert — noch nichts.** Zwei Wege, beide nicht entschieden: die
beiden Dateien umnummerieren (bricht `schema_migration` in Produktion, außer man trägt die
Umbenennung dort nach) oder ein Test, der die Migrationen gegen eine leere Datenbank
laufen lässt und damit jede künftige Rückwärtsnummer sofort meldet. Der zweite ist der
Test, der diesen Fehler am 12.08.2026 gefunden hätte. Eingetragen in `offene-punkte.md`.


## Der MCP-Zugang im Review — elf Umgehungen und ein Generalschluessel (13.09.2026)

Ein Review des frisch gebauten MCP-Servers, mit Angriffen statt Lesen. Alles hier ist
**gemessen**: jede Abfrage lief tatsaechlich durch den Pruefer, jeder Rechtefehler stand
tatsaechlich in `psql`. Keine der Luecken war im Betrieb — der Server ist nie ausgerollt
worden —, und genau deshalb steht der Review vor dem Ausrollen.

### 1. `rechte_auffrischen()` gab den Signierschluessel zurueck

**Symptom.** Nach Migration `0104` war `mcp.oauth_schluessel` fuer `mcp_leser` unsichtbar.
Ein Aufruf von `SELECT mcp.rechte_auffrischen()` — laut Kommentar und README „idempotent,
nach jeder Migration aufrufbar" — und als `mcp_leser`: `SELECT count(*) FROM
mcp.oauth_schluessel` → **1**.

**Ursache.** `0102` vergab `SELECT ON ALL TABLES IN SCHEMA mcp` pauschal, weil es damals nur
den Katalog gab. `0104` entzog die Anmeldetabellen — aber die Funktion vergab beim naechsten
Aufruf wieder pauschal. Ein Routineaufruf haette einem Nutzer mit Stufe `fragen` den privaten
Schluessel gegeben: `SELECT privat_jwk FROM mcp.oauth_schluessel`, und ab dann stellt er sich
Tokens selbst aus.

Dieselbe Wurzel: `ALTER DEFAULT PRIVILEGES ... IN SCHEMA mcp GRANT SELECT` machte **jede neue
Tabelle** in `mcp` sofort lesbar. Gemessen mit `CREATE TABLE mcp._probe(x int)`.

**Was ihn verhindert.** Migration `0105`: im Schema `mcp` wird **namentlich** vergeben, nie
pauschal; die Standardvergabe fuer `mcp` ist zurueckgenommen; die Migration bricht ab, wenn
`mcp_leser` nach dem Lauf doch an `oauth_schluessel` oder `nutzer` kaeme; und
`mart.mcp_rechte_pruefung` (Erwartung: leer) meldet es, falls es je wieder kippt.

**Die Lehre.** *Pauschal* und *sicher* schliessen sich aus, sobald ein Schema zwei Arten von
Tabellen traegt. Eine neue Tabelle, die niemand lesen kann, faellt sofort auf; eine, die jeder
lesen kann, faellt nie auf.

### 2. Der Pruefer sah Sichten ohne Schema nicht

**Symptom.** `SELECT betrieb, sum(netto) FROM fremdeinkauf GROUP BY betrieb` — ohne `mart.`
— lief durch. Mit `mart.` war es gesperrt (Doppelzaehlung ohne Filter auf `quelle`).

**Ursache.** Die Regel prueft `z.sichten.has('mart.fremdeinkauf')`; im Baum stand nur
`fremdeinkauf`. Die Rolle hat `mart` im `search_path`, also lief die Abfrage — und zaehlte
doppelt. Dieselbe Luecke oeffnete `pg_stat_activity` und alles aus `pg_catalog`, das ohne
Schema erreichbar ist.

**Was ihn verhindert.** Ein Name ohne Schema wird auf `mart.<name>` normiert, wenn es die
Sicht im Katalog gibt — und ist sonst gesperrt. Nicht geraten, nicht durchgelassen.

### 3. `set_config` ueberlebte die Abfrage — auf der Pool-Verbindung

**Symptom.** `SELECT set_config('statement_timeout','0',false)` lief durch den Pruefer. Auf
derselben Verbindung danach `SHOW statement_timeout` → **0**. Der Pool reicht diese Verbindung
an die naechste Abfrage weiter — die dann ohne Zeitgrenze lief.

**Was ihn verhindert.** Zwei Riegel. Der Pruefer sperrt `set_config`, `pg_sleep`, Advisory
Locks, Datei- und Netzfunktionen namentlich. Und jede Abfrage laeuft in einer eigenen
Transaktion `BEGIN READ ONLY` + `SET LOCAL statement_timeout` + `ROLLBACK`: Postgres nimmt
bei ROLLBACK jede Sitzungseinstellung zurueck, die in der Transaktion gesetzt wurde. Der
zweite Riegel haelt auch, wenn der erste eine Luecke hat — im Test wird er deshalb ohne den
Pruefer geprueft.

### 4. Alias-Waesche

`SELECT sum(x.pek) FROM (SELECT pek_gesamt AS pek FROM mart.personalkosten) x` — die
Kennzahlregel kannte `pek_gesamt`, sah aber `pek`. Der Baum merkt sich seither `spalte AS
alias` und loest Aggregate, Gruppierungen und Filter durch den Alias hindurch auf. Was er
**nicht** aufloest: Ausdruecke (`pek_gesamt * 2 AS pek`). Das ist eine bewusste Grenze, keine
Luecke, die niemand kennt.

### 5. Kleinere, alle gemessen

| Abfrage | vorher | Ursache |
|---|---|---|
| `WHERE geschaeftstag BETWEEN a AND b` | Warnung „ohne Zeitraum" | `BETWEEN` ist im Baum kein Operator `>=`, sondern `kind = AEXPR_BETWEEN` |
| `WHERE vergleichbar = false`, `WHERE NOT vergleichbar` | galten als Filter | die Regel sah nur, DASS verglichen wurde, nicht womit |
| `we_bar_pct * 100.0`, `* 100::numeric` | nicht erkannt | nur `ival` gelesen; `fval` und `TypeCast` uebersehen |
| `SELECT * INTO neu FROM …` | ein SELECT wie jeder | `intoClause` nicht geprueft; die Rolle haette es verweigert, mit unverstaendlicher Meldung |
| gesperrte Abfrage | „wurde nicht ausgefuehrt" | der Grund steckte im Objekt und wurde nie zugestellt (siehe `entscheidungen.md`) |

### 6. Die Anmeldung: zwei Loecher, ein Aergernis

* **Kein Limit je Herkunft.** Die Sperre nach Fehlversuchen hing am Konto; erfundene Adressen
  trafen keines und kosteten trotzdem je 120 ms argon2 (mit Absicht: Zeitangleich). Ein
  Rechenzeit-Loch mit einer Zeile Skript. `/register` fuellte ohne Limit die Clienttabelle.
  Jetzt: 10 Anmeldungen und 5 Registrierungen je Minute und Adresse.
* **Wiederverwendung war immer Diebstahl.** Ein Client, dessen Tokenantwort in der Leitung
  verloren ging, legte den alten Token erneut vor — und verlor die ganze Kette. Jede
  Netzstoerung haette in einer Neuanmeldung geendet. Jetzt: 60 Sekunden Gnadenfrist — aber
  nur fuer einen Token, der durch ROTATION ersetzt wurde und dessen Nachfolger noch unbenutzt
  ist (haette der Client ihn erhalten, haette er ihn benutzt). Dann wird der nie zugestellte
  Nachfolger widerrufen und ein frischer ausgestellt. Alles andere ist ein Konflikt, und die
  Familie faellt. **Die erste Fassung der Frist war selbst ein Loch**, gefunden im Test: sie
  liess jeden kuerzlich widerrufenen Token wiederholen — auch die, die die
  Diebstahlserkennung gerade widerrufen hatte. Ein Dieb mit einem Geschwistertoken haette
  die Erkennung damit selbst aufgehoben.
* Ein totes Express-Middleware fuer Werkzeugfehler, das nie erreicht wurde.

## Drei Tage im Juli wurden zu früh geholt und nie wieder — sieben Wochen null in beiden Berichten (14.09.2026)

**Symptom.** Der 22.07.2026 steht in `core.umsatzbericht_tag` bei allen 141 Betrieben auf 0 €
und in `core.artikelverkauf_tag` ohne eine einzige Zeile; der 21.07. mit Umsatz bei 21 statt
rund 55 Betrieben (13.268 € statt rund 300.000), der 20.07. mit 3.244 statt rund 3.500
Artikeln. Aufgefallen am 10.09.2026 beim Bau der Artikelaktion, als ein Juli-Vergleich auf 30
Tagen stand — und zunächst falsch gedeutet: der Umsatzbericht „führte 141 Zeilen", also galt er
als vollständig. **Zeilen sind keine Umsätze.**

**Ursache.** Der erste echte Lauf am 26.07.2026 holte die Tage 20.–23.07. genau einmal, vier
bis sechs Tage nach dem Geschäftstag. LINA hatte sie noch nicht: der 23.07. kam mit
`columns: 0` (19 KB) zurück und war beim nächsten Abruf am 02.08. voll (3.503 Artikel, 1,1 MB)
— LINA füllt den Artikelverkaufsbericht erst nach fünf bis sieben Tagen. Das tägliche
Nachzügler-Fenster begann am 02.08. und reichte zehn Tage zurück, genau bis zum 23.07. Die drei
Tage davor blieben stehen: `historieNachziehen()` prüft, ob je ein Posten existierte, nicht,
was er brachte; `nulltageNachziehen()` (`0100`) verlangt Artikelumsatz über null. Beide
Berichte leer ist für beide unsichtbar. Dieselbe Signatur wie Regel 10 — kein Fehler, nur eine
Zeile weniger. Und die Karte „Tage mit Datenloch" zeigte den Tag seit dem 03.08. mit dem Satz
„gehören neu eingereiht": ein Auftrag ohne Mechanismus.

**Was ihn heute verhindert.** `mart.umsatz_lochtag` ist seit `0101` eine Arbeitsliste mit
Zustand, und `lochtageNachziehen()` reiht jeden fälligen Tag für **alle** Konzern-Tagesberichte
neu ein — höchstens `LOCHTAGE_JE_LAUF` je Nacht, dreimal, dann `aufgegeben` und in der
Prüfübersicht. Die Karte zeigt den Zustand mit. Gemessen mit:

```sql
SELECT geschaeftstag, betriebe_mit_umsatz, betriebe_erwartet, zustand FROM mart.umsatz_lochtag;
```

**Nachtrag 14.09.2026, nach dem ersten Lauf mit `0101`.** Der Lauf (20:41) holte die drei Tage
für alle 16 Tagesberichte neu. Die Antworten sind byte-gleich mit denen vom 26.07.:
Artikelverkauf 22.07. `columns: 0` (19.402 Bytes), 21.07. 369 Artikel, 20.07. 3.244;
Umsatzbericht 21.07. 32.265 Bytes, 22.07. 31.865 Bytes, alle Betriebe null. **LINA hat die Tage
nicht** — sieben Wochen später genauso wenig wie damals. Der zu frühe Abruf war also nur die
halbe Ursache: für den 21. und 22.07. gab es bei LINA nie etwas nachzuholen (der 23.07. dagegen
kam am 02.08., und der 20.07. ist mit 3.244 Artikeln vollständig, so wie LINA ihn hat). Die
Sicht führt beide Tage jetzt als `wartet`; nach zwei weiteren Anläufen stehen sie als
`aufgegeben` in der Prüfübersicht — und das ist der richtige Endzustand: die 2 dort ist die
Aussage „das Kassensystem hat diese Tage nicht", keine offene Arbeit. Von unserer Seite ist
das nicht nachholbar.

## Ein Push auf main beendete den laufenden Sync — und die Zeile blieb auf „läuft" (14.09.2026)

**Symptom.** Lauf 125 (manuell um 20:41 gestartet, um die Lochtage aus `0101` nachzuholen)
erledigte bis 21:58:24 946 Aufgaben und verstummte. `mart.sync_status` führte ihn Stunden
später noch als `laeuft` mit null Zählern, ein `la:belegzahl`-Posten hing auf `in_arbeit_seit`,
335 Posten blieben offen, Phase B (alle Refreshes) lief nicht. Dokploy zeigte den Schedule-Job
als fehlgeschlagen.

**Ursache.** Um 21:58:23 wurde ein Commit auf `main` gepusht. Der Push löst den Deploy aus, der
Container wird neu gebaut, und ein per `docker exec` gestarteter Prozess stirbt mit dem alten
Container — **ohne Signal**. Das Signal-Handling aus dem Fall vom 25.07.2026 (Ctrl-C,
Containerstopp) konnte deshalb nichts schreiben. Die Laufsperre hängt an der Verbindung und
war sofort frei; nur die Zeile in `sync.lauf` wusste nichts davon. Sekundengenau nachgemessen:
letzte Aufgabe 21:58:24.61, Reservierung 21:58:24.62, danach kein einziger Aufruf.

**Was ihn heute verhindert.** Zwei Dinge. `verwaisteLaeufeSchliessen()` in `worker.ts`: wer die
Sperre bekommt, schließt jeden Vorgänger auf `laeuft` als `abgebrochen` — mit den Zählern aus
`sync.aufgabe`, dem Ende seiner letzten Aufgabe als `beendet_am` und einer Notiz — und gibt
reservierte Posten frei, bevor er seine eigene Zeile anlegt. Und die Regel in `AGENTS.md`:
**kein Push auf `main`, solange ein Lauf aktiv ist.** Vorher nachsehen:

```sql
SELECT lauf_id, status, gestartet_am FROM sync.lauf ORDER BY lauf_id DESC LIMIT 1;
```

Was der abgeschossene Lauf bis dahin geschafft hatte, blieb: LINA und FoodNotify waren
vollständig, es fehlten nur die Belegarchiv-Zählungen. Der nächste Nachtlauf holt sie nach und
rechnet Phase B.

## Der MCP-Katalog sah vierzehn Sichten nicht an — darunter die wichtigste (20.09.2026)

**Symptom.** Keins. Genau das ist der Punkt.

```
-- in Produktion, 20.09.2026
SELECT count(*) FROM mcp.sicht_achse WHERE sicht = 'mart.round_table_monat';
--> 0
```

Null Achsen für die meistgenutzte Sicht des Hauses. Dasselbe für `round_table_trend`,
`deckungsbeitrag_warengruppe`, `vergleichstag_basis` und zehn weitere — **genau die
vierzehn materialisierten Sichten, und nur die.** Sie standen im Katalog, mit Körnung, mit
Fallstricken, und ohne eine einzige Spalte.

**Ursache.** `mcp.achsen_ableiten()` und `mcp.sicht_katalog` (beide `0102`) lasen die
Spalten aus `information_schema.columns`. Dort stehen materialisierte Sichten **nicht** —
der SQL-Standard kennt sie nicht, also führt PostgreSQL sie dort nicht. Keine Fehlermeldung,
keine leere Tabelle, nur eine leere Ergebnismenge. Die Sichten**liste** war nie betroffen:
sie zieht `pg_matviews` ausdrücklich mit dazu. Nur die Spalten nicht.

**Was das im Betrieb bedeutete**, seit dem Aufbau des Katalogs am 13.09.2026:

| | |
|---|---|
| `achsen_zeigen` | schlug für diese vierzehn **keinen einzigen Join** vor |
| `sicht_beschreiben` | nannte **keine Spalte** — das Modell riet sie aus dem Namen |
| `summe_ungeprueft` | konnte auf ihnen **nie** anschlagen. `SELECT sum(om_score) FROM mart.round_table_monat` — eine Summe über Schulnoten — lief ungewarnt durch |

Der Kommentar an `mcp.sicht_katalog` sagt es selbst: „Die Spaltenliste trägt die Prüfung."
Ohne sie ist die Prüfung auf diesen Sichten blind.

**Behoben** in Migration `0108`: `pg_attribute` statt `information_schema.columns`, mit
ausgeschriebener `relkind IN ('r','v','m','p','f')` — damit der nächste Relationstyp
auffällt, statt still herauszufallen. Dieselbe Änderung in `mcp/src/katalog_export.ts`.
Danach: `round_table_monat` 3 Achsen, `round_table_trend` 4, 375 Zuordnungen statt 331.

**Was ihn künftig verhindert.** `katalog_abzug.test.ts` vergleicht seither auch die
Sichtenliste, und die Abzugsdatei führt die Spalten — eine leere Spaltenliste bei einer
Sicht, die welche hat, fällt damit beim nächsten Abgleich auf.

**Die Lehre ist älter als dieser Fehler und steht schon in Regel 10:** eine Abfrage, die
„nichts gefunden" bedeutet, sieht aus wie eine, die nichts zu finden hatte.
`information_schema` ist genau so eine Quelle — sie antwortet auf Fragen nach Objekten,
die sie nicht kennt, mit Schweigen statt mit einem Fehler.

## Die Abzugsdatei des MCP-Katalogs stammte aus einer unvollständigen Datenbank (20.09.2026)

**Symptom.** `mcp/test/katalog.json` führte **159** Sichten, `mcp.sicht` in Produktion
**196**. Und **77** der 159 hatten keine Spaltenliste, wo es in einer vollständigen
Datenbank 14 sind. Gefallen ist nichts: die zehn Fallenfragen laufen gegen diese Datei und
waren grün.

**Ursache.** Die Datei wurde von Hand gezogen (`bun run katalog:abzug`), und zwar gegen
eine Entwicklungsdatenbank, der ein Großteil der `mart`-Sichten fehlte — vermutlich der
Schema-Klon `lina_mcp_0915`. Die Fallenfragen prüften seither gegen einen Katalog, den es
so nie gegeben hat.

**Dazu driftet sie von selbst:** `mcp.achsen_ableiten()` trägt jede neue `mart`-Sicht
selbsttätig ein, und der nächtliche Lauf ruft sie auf. Die Liste wächst also ohne
Migration, ohne Commit, ohne dass etwas meldet.

**Warum es niemandem auffiel.** `katalog_abzug.test.ts` vergleicht genau das — aber nur,
wenn `MCP_DATABASE_URL` gesetzt ist, sonst `describe.skip`. Der Skip ist im Testlauf
sichtbar (`3 pass, 2 skip`), nur setzt die Variable im Alltag niemand. Und selbst wer sie
setzte, kam nicht weiter — siehe den nächsten Eintrag.

**Behoben:** Datei am 20.09.2026 gegen einen vollständigen Klon auf Stand `0108` neu
gezogen, vorher gegen Produktion abgeglichen (fünf Inhaltsprüfsummen über `mcp.sicht`,
`mcp.achse`, `mcp.kennzahl`, `mcp.fallstrick`, `mcp.sicht_achse` — alle identisch). Der
Test vergleicht seither auch die Sichtenliste.

**Was ihn künftig verhindert.** Die Zeile in AGENTS.md unter *Dokumentationspflicht*: wer
eine `mart`-Sicht baut, zieht den Abzug neu. **Gegen eine vollständige Datenbank**, nicht
gegen einen Teilklon.

## Derselbe Test hätte gegen Produktion nie bestehen können — die Kollation (20.09.2026)

**Symptom.** `katalog_abzug.test.ts` vergleicht mit `toEqual` zwei Arrays, deren
Reihenfolge aus dem `ORDER BY` der Abfrage kam. Die hängt an der Kollation der Datenbank:

```
lokal (Postgres.app, en_US.UTF-8)   … kalender_fehlend, kalender_zeitraum, kalendereffekt …
Produktion (Linux, glibc)           … kalendereffekt, kalender_fehlend, kalendertag_lage …
```

Beide heißen `en_US.UTF-8` und meinen Verschiedenes: glibc übergeht den Unterstrich auf der
ersten Vergleichsstufe, macOS nicht. Bei **vollkommen gleichem Inhalt** ist die Reihenfolge
eine andere, und `toEqual` auf Arrays vergleicht der Reihe nach.

**Der Test war damit doppelt wirkungslos:** er lief nicht, und wenn er gelaufen wäre, hätte
er über eine Sortierung gemeldet, die niemanden interessiert — mit einem Diff, der wie
Inhaltsdrift aussieht.

**Behoben:** `mcp/src/katalog_ordnung.ts` sortiert nach UTF-16-Code-Einheiten, in
JavaScript. Abzug und Test benutzen dieselbe Funktion; das `ORDER BY` in SQL bleibt der
Lesbarkeit halber stehen, verlassen tut sich niemand mehr darauf.

**Die Lehre:** ein Vergleich über Datenbankgrenzen hinweg darf seine Reihenfolge nicht aus
der Datenbank nehmen. `en_US.UTF-8` ist kein Versprechen, sondern ein Name.

## Drei Sichten liefen für Metabase und waren für die Leserolle unlesbar (20.09.2026, eine halbe Stunde nach dem Deploy)

**Symptom.** `mart.ampel_schwelle`, `mart.ampel_bereich` und
`mart.round_table_unvollstaendig` gaben über den MCP-Zugang nur noch
`current transaction is aborted` zurück. In Metabase lief alles. Direkt als `mcp_leser`
gefragt, steht da, was wirklich los ist:

```
ERROR:  permission denied for schema core
LINE 8:   FROM core.betrieb_konzept bk
CONTEXT:  SQL function "hauptkonzept" during inlining
```

**Ursache — die Regel, an der es hängt:**

> Eine **Sicht** greift auf ihre Tabellen mit den Rechten ihres **Eigentümers** zu.
> Ein **Funktionsrumpf** greift mit den Rechten des **Aufrufers** zu — auch dann, wenn die
> Funktion aus einer Sicht heraus gerufen wird.

Deshalb liest `mcp_leser` seit jeher `mart.konzept_zuordnung`, obwohl darunter
`core.betrieb_konzept` liegt, das `0105` ihm ausdrücklich entzieht. Migration `0107` hat
dieselbe Auflösung in `ampel.hauptkonzept()` gelegt — und damit den Schutz der Sicht
aufgehoben, lautlos.

**Warum es durch alle Prüfungen kam:**

* Lokal getestet wurde als **Eigentümer**. Da läuft es.
* Die 391 MCP-Tests liefen gegen die echte `mcp_leser`-Rolle — aber keiner davon las eine
  der drei Sichten.
* Und die Probe, mit der ich es nach dem Deploy prüfen wollte, war untauglich:
  **`SELECT count(*) FROM <sicht>` wertet die Spaltenausdrücke der Sicht gar nicht aus.**
  Die Funktion wurde nie gerufen, die Probe war grün, und ich habe daraufhin eine halbe
  Stunde lang eine Laufzeitursache gesucht, die es nicht gab.

**Ein zweiter Fall, älter und gleich mitbehoben.** `mart.quelle_zulauf` ruft
`mart.quelle_messen()`, und die liest `sync`. Die Sicht steht seit `0102` im MCP-Katalog
und war für die Leserolle **seit `0076` nie lesbar** — ausgerechnet die Zulaufprüfung, die
nach Regel 10 sichtbar machen soll, wenn eine Quelle stillsteht.

**Behoben** in `0109`, mit zwei Wegen, je nach Fall:

| | |
|---|---|
| Auflösung in die **Sicht** ziehen | `ampel.konzept_je_betrieb` löst jetzt selbst auf, `ampel.hauptkonzept()` ist nur noch eine Hülle darum. Dasselbe für `ampel.bewerte()` über die neue Sicht `ampel.schwelle_je_betrieb` |
| **SECURITY DEFINER** mit festem `search_path` | `mart.quelle_messen()` — dort geht der erste Weg nicht, der zweite Zweig baut die Abfrage dynamisch aus `sync.quelle` zusammen |

**Was ihn künftig verhindert.** `mart.leserolle_pruefung` (Erwartung: leer) findet jede
Funktion in `ampel`/`mart`, deren Rumpf in ein gesperrtes Schema greift, und steht in
`mart.pruefung_uebersicht`. Dazu zwei Tests in `mcp/test/ausfuehren.test.ts`, die **gegen
die echte Leserolle** laufen: einer liest die vier betroffenen Sichten mit `SELECT *` —
ausdrücklich nicht mit `count(*)` —, der andere hält die Prüfsicht auf leer.

## Die echte Fehlermeldung des MCP-Servers wird vom Datenstand verdeckt (20.09.2026)

**Symptom.** Jeder Fehler in einer Abfrage kommt als `current transaction is aborted,
commands ignored until end of transaction block` zurück. Die Ursache — hier
`permission denied for schema core`, ebenso gut ein `statement timeout` — steht nirgends.

**Ursache.** ~~Der Server hängt an jede Antwort den Datenstand. Scheitert die eigentliche
Abfrage, läuft diese zweite auf derselben, bereits abgebrochenen Transaktion und meldet
den Folgefehler. Der wird zurückgegeben, der erste ist weg.~~

> **Widerlegt am 21.09.2026.** `datenstandHolen()` benutzt `pool.query`, also eine **andere**
> Verbindung, und wird auf dem Fehlerweg überhaupt nicht erreicht. Die wirkliche Ursache ist
> das verschluckte `EXPLAIN` in `zeilenSchaetzen()` — siehe den Eintrag vom 21.09.2026,
> Abschnitt 2. Dort auch behoben.

**Folge im Alltag:** Ich habe deshalb zuerst auf einen Zeitüberschreitung getippt, lokal
65 ms gemessen und nichts gefunden. Die Diagnose stand erst, als ich die Abfrage direkt als
`mcp_leser` gegen die Datenbank gestellt habe, am Server vorbei.

~~**Noch nicht behoben** — steht in `docs/offene-punkte.md`. Der Fix gehört in
`mcp/src/db.ts`: bei einem Fehler zuerst zurückrollen, den Datenstand auf einer frischen
Verbindung holen oder ganz weglassen, und die ursprüngliche Meldung durchreichen.~~
**Behoben am 21.09.2026** — in `mcp/src/ausfuehren.ts` und `mcp/src/pg_fehler.ts`, nicht in
`db.ts`: ein `SAVEPOINT` um das `EXPLAIN` und die vollständige Postgres-Meldung in der
Antwort.

## Elf `mart`-Sichten waren für die Leserolle unlesbar — und jeder Fehler sah gleich aus (21.09.2026)

Eine Analysesitzung, vier Befunde. Der erste ist der aus `0109` noch einmal, eine Schicht
tiefer; der zweite ist der Grund, warum der erste drei Wochen unentdeckt blieb.

### 1. `core.geschaeftstag()` sperrt acht Sichten aus — darunter alles Wetter

**Symptom.** Jede Abfrage über `abfrage_ausfuehren`, die `mart.wetter_tag`,
`mart.betrieb_wetter_tag`, `mart.vergleichstag` oder `mart.wetter_effekt_gruppe` berührt,
antwortet `current transaction is aborted, commands ignored until end of transaction block`.
`mart.umsatz_tag`, `mart.betrieb`, `mart.nachbarschaft` laufen. Für Metabase läuft alles.

**Die echte Meldung**, nachgemessen als `mcp_leser` in `psql` — am Server vorbei, weil der
Server sie verschluckt:

```
SET ROLE mcp_leser;
SELECT geschaeftstag, count(*) FROM mart.wetter_tag WHERE geschaeftstag = DATE '2026-08-15' GROUP BY 1;
ERROR:  permission denied for schema core
LINE 2: SELECT ((p_zeitpunkt AT TIME ZONE core.geschaefts_zeitzone()) ...
CONTEXT:  SQL function "geschaeftstag" during inlining
```

**Ursache.** Dieselbe Regel wie in `0109` — ein Funktionsrumpf erbt die Rechte des
**Aufrufers**, eine Sicht die ihres **Eigentümers** —, aber ein Fall, den `0109` nicht
abgedeckt hat: `mart.wetter_tag` ruft `core.geschaeftstag()`, und deren Rumpf nennt
`core.geschaefts_zeitzone()`. Schon dieser **Name** braucht `USAGE` auf dem Schema `core`,
und `0105` entzieht es der Leserolle ausdrücklich.

**Warum `mart.leserolle_pruefung` nichts gemeldet hat.** Die Wache aus `0109` sucht nur
unter den Funktionen **in** `ampel` und `mart`. `core.geschaeftstag()` steht im gesperrten
Schema selbst und fiel durch das Raster. Am 21.09. war die Prüfsicht leer, während elf
Sichten lagen — und sie selbst war eine davon.

**Die vollständige Messung.** `SELECT * … LIMIT 1` als `mcp_leser` gegen jede der 200
Sichten in `mart`/`manual`/`ampel` (`count(*)` taugt dafür nicht, siehe der Eintrag vom
20.09.):

| Ursache | Sichten |
|---|---|
| `core.geschaeftstag()` → `permission denied for schema core` | `mart.wetter_tag`, `mart.betrieb_wetter_tag`, `mart.vergleichstag`, `mart.wetter_effekt`, `mart.wetter_effekt_gruppe`, `mart.wettertag_lage`, `mart.pruefung_kalender`, `mart.pruefung_uebersicht` |
| `sync.sperre_aktiv()` → `permission denied for schema sync` | `mart.import_gesamt` |
| kein `SELECT`-Recht für `mcp_leser` | `ampel.schwelle_je_betrieb` (aus `0105`), `mart.leserolle_pruefung` (aus `0109`) |

Zwei davon wiegen über ihre eigene Zeile hinaus: `mart.pruefung_uebersicht` **ist** die
Prüfliste, `mart.leserolle_pruefung` **ist** die Wache. Beide standen hinter der Tür, die
sie aufmachen sollten. Und das Dashboard-Klickziel `kw_tagesliste` hängt an
`mart.vergleichstag`, war also für ChatGPT und Claude ebenfalls tot.

**Der dritte Fall — fehlende Rechte — hat eine eigene Wurzel.** `0105` setzt die
Standardrechte mit `ALTER DEFAULT PRIVILEGES FOR ROLE <current_user>`. Wer eine Migration
mit einem anderen Zugang einspielt, legt Sichten an, die niemand lesen darf. Das fällt nicht
auf: die Sicht ist da, Metabase zeigt sie, nur die Leserolle sieht sie nicht.

**Behoben** in `0110`, mit beiden Rezepten aus `0109`:

| | |
|---|---|
| **SECURITY DEFINER** mit festem `search_path` | `core.geschaeftstag()`. Nicht auflösbar, ohne `'Europe/Berlin'` an eine vierte Stelle zu schreiben — `core.geschaefts_zeitzone()` gibt es genau dagegen |
| Auflösung in die **Sicht** ziehen | `mart.import_gesamt` liest die Zugangssperre selbst. `sync.sperre_aktiv()` gibt die **ganze** Zeile zurück, mit Endpunkt, HTTP-Status und `lauf_id`; eine SECURITY-DEFINER-Hülle hätte der Leserolle den Rest mitgereicht |
| `mcp.rechte_auffrischen()` am Ende der Migration | vergibt `SELECT` namentlich nach; steht jetzt als Pflicht im Funktionskommentar |

**Was `SECURITY DEFINER` kostet**, nachgemessen an `mart.wetter_tag` über 657.334
Stundenwerte: **nichts Messbares.** 180–199 ms statt 170–203 ms. Die Funktion wird nicht
mehr in die Abfrage eingesetzt — im Plan steht danach `core.geschaeftstag(zeitpunkt)` statt
des Ausdrucks —, aber die Kosten dieser Abfrage liegen im Seq Scan und im Hash Aggregate,
nicht im Aufruf. Zum Vergleich, was Inlining überhaupt wert ist: 4,5 Mio. Aufrufe ohne
jede Arbeit daneben (`generate_series`) brauchen 1,26 s eingesetzt und 3,23 s als Aufruf.
Ausdrucksindizes auf `geschaeftstag()` gibt es keine — nachgesehen in `pg_index`.

**Was es künftig verhindert** — drei Wachen, die verschiedene Dinge sehen, und das ist
Absicht: die ersten zwei lesen den Katalog, die dritte probiert aus.

| Sicht | findet | Erwartung |
|---|---|---|
| `mart.leserolle_pruefung` | Funktionen in **jedem** Schema, deren Rumpf ein gesperrtes Schema nennt — über `pg_depend`, nicht über eine Textsuche im Sichtkörper | leer |
| `mart.sicht_ohne_leserecht` | Relationen in `mart`/`manual`/`ampel` ohne `SELECT` für `mcp_leser` | leer |
| `mart.sicht_defekt` | was ein `SELECT * … LIMIT 1` **als `mcp_leser`** wirklich nicht lesen konnte, mit SQLSTATE und Meldung | leer |

Alle drei stehen in `mart.pruefung_uebersicht`, dazu eine vierte Zeile, die anschlägt, wenn
die Momentaufnahme älter als 24 Stunden ist — ohne die sähe ein stehengebliebener
Gesundheitslauf aus wie eine gesunde Schicht, weil `mart.sicht_defekt` dann leer ist
(Regel 10). Die Migration `0110` fährt ihre Gegenprobe selbst: sie setzt `ROLE mcp_leser`
und bricht ab, wenn eine der dreizehn Sichten noch liegt.

### 2. Der Server gab auf **jeden** Fehler dieselbe Meldung zurück

**Das ist der schwerere Befund**, denn er hat den ersten verdeckt — und nicht nur ihn.

**Symptom.** `abfrage_ausfuehren` antwortet `current transaction is aborted` (SQLSTATE
`25P02`), gleich woran es liegt. Nachgemessen am 21.09. gegen die echte Datenbank:

| SQL | zurück kam | zurück kommen müsste |
|---|---|---|
| `SELECT gibtsnicht FROM mart.betrieb` | `25P02` | `42703: column "gibtsnicht" does not exist` |
| `SELECT … FROM mart.wetter_tag …` | `25P02` | `42501: permission denied for schema core` |
| `SELECT … FROM mart.nachbarschaft` mit erfundener Spalte `bundesland` | `25P02` | `42703` |

Ein Tippfehler, eine defekte Sicht und eine falsch geratene Spalte waren **nicht
unterscheidbar**. Ein Modell kann darauf nur eines tun: dieselbe Abfrage noch einmal anders
formulieren — genau das Verhalten, gegen das der Prüfer geschrieben wurde. Die dritte Zeile
der Tabelle ist mir selbst passiert, während ich den ersten Befund nachmaß.

**Ursache — nicht die, die hier am 20.09. stand.**

> ~~Der Server hängt an jede Antwort den Datenstand. Scheitert die eigentliche Abfrage,
> läuft diese zweite auf derselben, bereits abgebrochenen Transaktion und meldet den
> Folgefehler.~~ Falsch. `datenstandHolen()` benutzt `pool.query`, also eine **andere**
> Verbindung, und wird auf dem Fehlerweg gar nicht erreicht.

Die Ursache steht in `mcp/src/ausfuehren.ts`, in `zeilenSchaetzen()`:

```ts
try {
  const r = await c.query(`EXPLAIN (FORMAT JSON) ${sql}`, werte)   // scheitert
  …
} catch {
  return null            // <- und hier war der echte Fehler weg
}
```

Ein gescheitertes Statement bricht in Postgres die **Transaktion** ab, nicht nur sich
selbst. Das leere `catch` fing den Fehler des `EXPLAIN` und ließ die Transaktion
abgebrochen zurück; die eigentliche Abfrage lief hinein und bekam `25P02`. Der Kommentar
darüber behauptete das Gegenteil — „derselbe Fehler kommt gleich mit einer besseren Meldung
aus der Ausführung selbst" — und war damit die zweite falsche Erklärung an derselben
Stelle.

**Die zweite Hälfte des Symptoms — „die nächste Abfrage schlägt auch fehl" — ließ sich
nicht reproduzieren**, weder gegen die Produktion noch lokal: der Fehlerweg rollt zurück,
bevor er die Verbindung in den Pool zurückgibt. In der Sitzung sah es nur so aus, weil
**alle vier** probierten Sichten aus demselben Grund lagen — jeder Versuch scheiterte
erneut, und ein `SELECT 1` dazwischen lief.

**Behoben** in `mcp/src/ausfuehren.ts` und `mcp/src/pg_fehler.ts`:

* **`SAVEPOINT` um das `EXPLAIN`.** `ROLLBACK TO SAVEPOINT` nimmt nur die Schätzung zurück,
  die Transaktion lebt weiter, und der Fehler der Abfrage ist ihr eigener.
* **`pgFehlerText()`** legt SQLSTATE, Meldung, `detail`, `hint`, `where` und `position` in
  **eine** Meldung. `where` ist die Zeile, ohne die am 21.09. nicht zu sehen war, dass der
  Fehler aus einem Funktionsrumpf kommt und nicht aus der Sicht. Dazu eine Deutung je
  Klasse: dass `42501` ein Rechteproblem ist und Umformulieren **nicht** hilft, steht in
  keiner Postgres-Meldung.
* **`Abfragefehler`** kommt als gewöhnliche Antwort zurück, nicht als Werkzeugfehler —
  dieselbe Lehre wie bei der Sperre am 16.09.: Skybridge macht aus einer Ausnahme
  `isError`, und Claude zeigt dazu „Failed to load this connector".
* Der echte Fehler steht jetzt auch in `mcp.zugriff.fehler`. Nachgezählt in der
  Produktion am 21.09.: von 32 protokollierten Fehlern trugen **25** die Folgemeldung und
  damit keine Ursache.

**Was es künftig verhindert.** Vier Tests in `mcp/test/ausfuehren.test.ts` gegen die echte
Datenbank — der SQLSTATE muss `42703` sein und darf nicht `25P02` sein; die nächste Abfrage
muss **ohne einen Aufruf dazwischen** laufen; drei Fehler hintereinander dürfen die
Verbindung nicht vergiften; der Protokolleintrag muss den echten Fehler tragen. Dazu
`mcp/test/pg_fehler.test.ts` ohne Datenbank für die Form der Meldung.

### 3. `abfrage_pruefen` meldete „Läuft" für SQL, das nicht laufen kann

**Symptom.** Für die Abfrage auf `mart.vergleichstag` + `mart.betrieb_wetter_tag` —
beides defekte Sichten — antwortete `abfrage_pruefen` „Laeuft, mit 1 Hinweis(en)".

**Ursache.** Die Prüfung war rein katalogbasiert. Sie kennt Körnung, Achsen und Fallstricke,
also die **Bedeutung** — und nicht den **Zustand**: nicht, ob es die Spalte gibt, und nicht,
ob die Sicht läuft.

**Behoben**, zweigleisig, weil die beiden Wege verschiedene Fragen beantworten:

* **`EXPLAIN` gegen die Datenbank**, sobald der Katalog nichts gesperrt hat. Ohne `ANALYZE`
  wird nichts ausgeführt — es wird geplant, und beim Planen fällt der falsche Spaltenname,
  die fehlende Sicht und der Rechtefehler aus dem Funktionsrumpf auf. `erlaubt` heißt danach
  „würde laufen" — Katalog **und** Postgres sagen ja; was Postgres allein sagt, steht
  zusätzlich im neuen Feld `laeuft`.
* **Der Gesundheitslauf** (`mcp/src/gesundheit.ts`) probiert stündlich jede Sicht aus und
  legt das Ergebnis in `mcp.sicht_gesundheit` ab. Eine berührte defekte Sicht wird damit als
  Befund `sicht_defekt` **gesperrt**, mit der Postgres-Meldung darin — und `sichten_suchen`
  liefert sie weiter mit, aber als defekt gekennzeichnet. Sie wegzulassen wäre die bequemere
  und schlechtere Antwort: das Modell suchte weiter und wiche auf eine Sicht mit anderer
  Körnung aus.

Zwei Feinheiten, beide aus dem Fehler selbst gelernt:

* **Gesperrt wird nur auf einer frischen Messung** (jünger als sechs Stunden). Eine
  reparierte Sicht darf nicht an einem alten Messwert hängen bleiben; danach bleibt der
  Befund, wird aber eine Warnung.
* **Ein Zeitüberlauf ist kein Defekt.** `57014` und die Klassen `08`/`53`/`57`/`58` sagen
  nichts darüber, ob die Sicht lesbar **ist** — sonst stünde nach einer langsamen Nacht die
  halbe Schicht in `mart.sicht_defekt` und der Befund wäre nichts mehr wert. **Aber er
  verschwindet auch nicht:** eine Probe ohne Urteil steht in `mart.sicht_unklar`, hat eine
  eigene Prüfzeile, und der Prüfer gibt sie als **Warnung** `sicht_unklar` mit — eine Sicht,
  die als `mcp_leser` in fünf Sekunden keine Zeile liefert, läuft ohne engen Zeitraum in die
  20-Sekunden-Grenze. Dasselbe für einen Fehler ohne SQLSTATE (Verbindung, Client): sagt
  nichts über die Sicht, zählt aber nicht mehr still als gesund. Die erste Fassung vom
  selben Tag hatte beides stumm als „läuft" verbucht.

**Was auch der Gesundheitslauf nicht sieht**, nachgemessen am 21.09.2026 an derselben
kaputten Funktion in zwei Zuständen: ob ein Fehler beim **Planen** oder erst beim **Lesen**
auffällt, hängt daran, ob Postgres die Funktion in die Abfrage einsetzt — und eine
SQL-Funktion mit einer `SET`-Klausel (`proconfig`) wird **nicht** eingesetzt.

| Zustand von `core.geschaeftstag()` | Probe findet |
|---|---|
| `SECURITY INVOKER`, kein `search_path` | **8** Sichten (Fehler beim Planen) |
| `SECURITY INVOKER`, mit `search_path` | **6** Sichten (Fehler erst beim Lesen) |

Die zwei, die verschwinden, sind `mart.pruefung_kalender` und `mart.pruefung_uebersicht` —
`UNION ALL`-Ketten, bei denen `LIMIT 1` nach dem ersten Zweig aufhört; der Zweig mit dem
Fehler wird nie gelesen. Kaputt wären sie trotzdem, sobald jemand die ganze Liste abfragt.
**Eine leere `mart.sicht_defekt` heißt also „was die Probe erreicht, läuft" — nicht „jede
Zeile jeder Sicht läuft".** Genau deshalb stehen die zwei Katalogwachen daneben und nicht
davor.

**Was der Lauf kostet**, nachgemessen über 236 Relationen: 1,3 s warm, 15,1 s gegen einen
Klon mit vollen Daten und kaltem Cache, 24,3 s beim ersten Lauf gegen einen frisch gefüllten
Klon. Der kalte Lauf hing mit 23,5 s an einer einzigen
Sicht (`mart.wettertag_lage`) — **obwohl `SET LOCAL statement_timeout = '5s'` gesetzt war
und in der Gegenprobe nachweislich greift** (dieselbe Sicht mit 100 ms Grenze: nach 103 ms
abgebrochen, `57014`; `pg_sleep(5)` mit 2 s Grenze: nach 2.009 ms). Woran dieser eine Lauf
vorbeikam, ist **nicht geklärt** und steht in `docs/offene-punkte.md`. Bis dahin hält eine
zweite Grenze den Lauf im Zaum, die nicht in Postgres hängt, sondern in der Schleife:
`LAUF_BUDGET_MS = 120_000`, danach bricht er ab und sagt es laut.

### 4. `datenstand` ohne Parameter lieferte drei Zeilen und dokumentierte „alle"

**Symptom.** Der Parameter war als „leer = alle" beschrieben, die Antwort waren drei
Aggregatzeilen: vollständig 75, keine BWA 36, keine Artikeldaten 30. **Welche** 36 das sind,
stand nirgends — man musste Betrieb für Betrieb nachfragen.

**Behoben** ohne die 141-Zeilen-Liste, die die Übersicht gerade vermeidet: die Antwort
trägt jetzt beides, die Übersicht nach Befund **und** jeden Betrieb namentlich, der
**nicht** vollständig ist, die schwersten Rückstände zuerst. Die vollständigen bleiben weg;
über die ist nichts zu sagen. Die Werkzeugbeschreibung sagt das jetzt auch.

## Der Prüfer sperrte nach dem Deploy gesunde Sichten — auf einem Messwert von vor der Migration (21.09.2026, abends)

**Symptom.** Eine Stunde nach dem Deploy von `0110` und dem neuen Server meldete Claude
weiter `mart.vergleichstag ist DEFEKT … permission denied for schema core` — als Sperre des
Prüfers, nicht als Postgres-Fehler. Dabei war `mart.sicht_defekt` **leer**, und
`mcp.sicht_gesundheit` hatte **0 Zeilen, nie geschrieben**.

**Ursache — die Reihenfolge beim Deploy.** Dokploy startet MCP-Server und Importer aus
demselben Push; die Migration läuft im Importer. Der erste Gesundheitslauf des Servers kam
**vor** `0110`: acht Sichten defekt, gemessen, korrekt. Ablegen scheiterte —
`mcp.gesundheit_melden()` gab es noch nicht —, aber der Stand blieb im Speicher, frisch
datiert. Eine Minute später lief die Migration, die Sichten waren gesund, und der Prüfer
sperrte trotzdem: bis zum nächsten Stundenlauf, auf einem Messwert, den die Datenbank
längst nicht mehr deckte.

Meine Zusicherung vom selben Tag — „höchstens ~10 s bis zum ersten Lauf" — galt nur für
Migration **vor** Serverstart. Die Reihenfolge ist nicht steuerbar, also war die Sperre
falsch gebaut: sie vertraute einem Messwert.

**Behoben**, zweifach:

* **Nachprobe vor der Sperre** (`gesundheit.ts`, `nachpruefen`; `ausfuehren.ts`,
  `pruefenMitNachprobe`). Was die Momentaufnahme als defekt oder unklar führt **und** die
  Abfrage berührt, wird jetzt sofort probiert — ein `SELECT * … LIMIT 1` je verdächtiger
  Sicht, 5 s Grenze. Was läuft, fliegt aus dem Stand; gesperrt wird nur, was **jetzt** nicht
  läuft. Ein Messwert ist ein Anlass zu prüfen, kein Urteil. Kostet nur, wenn ein Verdacht
  besteht — also praktisch nie. Probiert werden ausschließlich Namen, die schon im Stand
  stehen (aus `pg_catalog`), nie ein Name aus der Nutzerabfrage.
* **Wiederholung nach fünf Minuten**, wenn das Ablegen scheitert (`gesundheitBeobachten`).
  Damit hinkt auch `mart.sicht_defekt` nach so einem Deploy nur Minuten hinterher, nicht
  eine Stunde.

**Sofortmaßnahme in Produktion**, ohne Deploy: MCP-Container neu starten. Beim Start liest
er die leere Tabelle, sperrt nichts, und der erste Lauf nach 10 s legt den gesunden Stand ab.

**Was es künftig verhindert:** zwei Tests in `mcp/test/ausfuehren.test.ts` stellen den Fall
nach — ein erfundener, frisch datierter Defekt an einer gesunden Sicht; die Abfrage muss
laufen, der Eintrag muss danach weg sein, und ein Eintrag zu einer Sicht, die die Abfrage
nicht berührt, muss bleiben.

## Eine Jahresauswertung über `mart.vergleichstag` lief in die 20-Sekunden-Grenze — der Sockel steckte im Wetter (21.09.2026, vormittags)

**Symptom.** Nach der Reparatur der Leserechte (`0110`, derselbe Tag) stellte Claude über den
MCP-Server eine Jahresauswertung auf `mart.vergleichstag` für alle operativen Betriebe: sechs
Faktoren per `LATERAL VALUES` und ein Rückjoin auf die Basis. Die Abfrage lief in die
`statement_timeout`-Grenze der Leserolle `mcp_leser`: `57014` nach 20,1 s.

**Diagnoseweg.** Vier Zugriffe im Protokoll `mcp.zugriff`, dieselbe Sitzung:

| Zugriff | Abfrage | Dauer | Ergebnis |
|---|---|---|---|
| 301 | Jahr, sechs Faktoren, Rückjoin | 20,1 s | Timeout `57014` |
| 302 | Zählung als Vorprobe | 6,7 s | lief |
| 303 | CTE `MATERIALIZED`, Filter vor dem Aggregieren | 11,1 s | 6 Zeilen |
| 304 | dieselbe Abfrage, zusätzlich nach Marke | 12,2 s | 14 Zeilen |

Der Server verhielt sich wie seit heute vorgesehen (Abschnitt „Der Server gab auf **jeden**
Fehler dieselbe Meldung zurück" weiter oben): die echte Meldung mit Deutung statt `25P02`,
die Sitzung blieb sauber, und Claude berichtigte die Abfrage selbst, ohne dieselbe
Formulierung zu wiederholen.

**Ursache.** `mart.wetter_tag` (`0086`) gruppiert bei jedem Aufruf alle 3,42 Mio. Zeilen aus
`manual.wetter_stunde` (48 Gitterpunkte, 2018 bis heute) nach `core.geschaeftstag(zeitpunkt)`
— einem Funktionswert, also ohne Index und ohne Datumsfilter vor der Aggregation. Gemessen in
Produktion:

| Sicht | Zeitraum | Dauer |
|---|---|---|
| `mart.vergleichstag_basis` (materialisiert seit `0084`) | ein Jahr | 0,08 s |
| `mart.wetter_tag` | ein Tag | 4,5 s |
| `mart.betrieb_wetter_tag` | ein Tag | 7,4 s |
| `mart.betrieb_wetter_tag` | ein Jahr | 7,4 s |

Die letzten beiden Zeilen zeigen den Befund: der Zeitraum ändert an der Dauer nichts, weil
`mart.wetter_tag` unabhängig vom Filter erst den ganzen Bestand gruppiert und danach erst
gefiltert wird. Derselbe Grund lässt die drei Wettereffektsichten
(`mart.betrieb_wetter_tag`, `mart.wetter_effekt_gruppe`, `mart.wettertag_lage`) im
stündlichen Gesundheitslauf als „unklar" stehen (`mart.sicht_unklar`): in 5 s keine Zeile.
Der Kommentar in `src/wetter/nachlauf.ts` (20.08.2026) nannte das Wetter bewusst „live" —
das stimmte damals, aber die Tabelle wächst mit jedem Backfill-Jahr und der Sockel mit ihr.

**Behebung**, Migration `0111`: `mart.wetter_tag_basis` als `MATERIALIZED VIEW` mit
eindeutigem Index auf `(breite, laenge, geschaeftstag)` und einem zweiten auf
`geschaeftstag`; `mart.wetter_tag` wird eine dünne Hülle darüber, nach dem Vorbild von
`0084`. `mart.betrieb_wetter_tag`, `mart.vergleichstag`, `mart.wetter_effekt_gruppe` und
`mart.wettertag_lage` erben das unverändert. Aufgefrischt wird am Ende von
`wetterNachlauf()` über `sichtAuffrischen()`, mit `REFRESH MATERIALIZED VIEW CONCURRENTLY` —
nur der Wetter-Nachlauf schreibt `manual.wetter_stunde`, und der läuft einmal pro Nacht.
Folge: das Wetter in `mart.vergleichstag` ist ab jetzt Stand des letzten Nachtlaufs, nicht
mehr live. Schemaseite in `docs/datenmodell.md`, Abwägung der Alternativen in
`docs/entscheidungen.md`.

**Nachher-Messwerte**, auf einem Klon von `lina` (657.334 Stundenwerte, ein Fünftel des
Produktionsbestands), als `mcp_leser`, drei Läufe:

| Abfrage | vorher | nachher |
|---|---|---|
| `mart.wetter_tag`, ein Tag | 183–187 ms | 0,3–0,4 ms |
| `mart.betrieb_wetter_tag`, ein Tag | 187–201 ms | 0,4–0,8 ms |
| `mart.wettertag_lage`, ein Jahr | 2.881 ms | 93 ms |
| `mart.wetter_effekt_gruppe`, ganz | 1.673 ms | 700 ms |
| `mart.vergleichstag`, ein Jahr mit Wetter | 300–315 ms | 209–213 ms |
| `REFRESH … CONCURRENTLY` | — | 2,1–2,7 s (der allererste nach der Migration 15,2 s) |

Zeilenzahlen vorher gleich nachher. Zwei Dinge daran: `mart.vergleichstag` fällt nur um
ein Drittel, denn was bleibt, ist der LEFT JOIN auf `mart.betrieb_wetter_tag` über die
gerundeten Koordinaten, nicht die Aggregation (`mart.vergleichstag_basis` allein liefert
dasselbe Jahr in 1–2 ms) — eine andere Baustelle. Und der Klon trägt ein Fünftel der
Produktionszeilen; die Abfrage danach wächst damit nicht mit, der Refresh schon. Die
Produktionswerte stehen in `offene-punkte.md` aus.

**Nebenbefund derselben Sitzung:** `sichtAuffrischen()` in `src/sync/auffrischen.ts` fing
den Fall „nie befüllt" an SQLSTATE `55000` ab — den wirft aber nur ein `SELECT` auf die
leere Materialisierung; `REFRESH … CONCURRENTLY` wirft `0A000`. Der Fallback „einmal ohne
CONCURRENTLY" hat damit seit dem 20.08.2026 nie gegriffen, für alle Nachläufe, unbemerkt,
weil die Nachläufe jeden Fehler fangen. Gefunden vom neuen Refresh-Test in
`src/wetter/wetter_tag.test.ts`, nachgestellt in psql, berichtigt (beide Codes), Details in
`importer.md`.

## Der Betriebsbericht-Endpunkt lieferte zwei Monate lang leere Gerüste und galt als „gelöst" (22.09.2026)

**Symptom:** Rabattbericht (92), Storno (38/39) und jeder andere Betriebsbericht kamen seit dem
25.07.2026 mit `200` und `nBillsGesamt: 0` zurück, auch für den umsatzstärksten Betrieb. Daraus
entstanden zwei falsche Befunde: der Rabattbericht greife „auf eine leere Datenquelle" zu, und
Concept Family buche keine Rabatte. Der Tagesabschluss (97) lieferte 55 kB und galt deshalb als
Beweis, dass der Weg funktioniert.

**Ursache:** Der Weg war falsch. `/finanzen/analytics/getReport?storeId=<encId>` ignoriert
`storeId` und liefert Gerüste. Der echte Weg lautet
`/intranet/storeanalytics/getReport?laden=<encId>`, gefunden über die Netzwerkspur eines
echten Klicks im Report Center. Die 55 kB bestanden aus 62 Tageszeilen mit lauter Nullen,
und derselbe Aufruf lieferte für zwei Betriebe und zwei Monate byte-genau 65.830 Byte.
**Die Größe einer Antwort ist kein Beleg für Inhalt.**

**Was es künftig verhindert:** Jeder Betriebsbericht wird vor dem Aktivieren gegen
`getUmsatzbericht` gegengeprüft. `balanceSumNetto` des Berichts muss den Nettoumsatz des
Betriebs im selben Zeitraum treffen, für Wilma Wunder Düsseldorf im August 2026 auf den Cent
330.080,34 €. Eine Antwort mit `nBillsGesamt: 0` bei einem Betrieb, der laut Umsatzbericht
Umsatz hat, ist ein Fehler und kein „keine Daten". So steht es als Anforderung für Phase 2 in
`plan-lina-kassendaten.md`. Hergang in `lina-api-korrekturen.md`, KORREKTUR 7.

**Nebenbefund:** Wilma Wunder Markt Mainz heißt in LINA `Gastronomie am Markt Mainz GmbH`.
Eine Suche nach „Wilma" im Namen findet 13 von 14 Betrieben.

## Drei Fallen beim Bau der Betriebsberichte, bevor sie Daten kosteten (22.09.2026)

Keine davon hat Daten gekostet — alle drei sind beim Bau aufgefallen. Sie stehen hier, weil jede
beim nächsten Umbau wiederkommen kann.

**1. Eine Sicht hätte die Verkaufsstellen als zweiten Gesamtumsatz gezählt.**
*Symptom (wäre gewesen):* `mart.hauptsparte_abdeckung.umsatz_gesamt` nach der ersten Nacht mit
`0112` um die Verkaufsstellenumsätze zu hoch, `nicht_aufteilbar_pct` sprunghaft größer.
*Ursache:* die Gesamtzeile wurde als `hauptsparte_key IS NULL` gelesen; seit `0112` gibt es auch
Zeilen mit NULL-Hauptsparte und gesetzter Verkaufsstelle. *Verhindert durch:* `0112` filtert beide
Schlüssel; vorher alle Sichten und Materialisierungen über `core.umsatzbericht_tag` im Katalog
geprüft (`pg_views`/`pg_matviews`). **Regel:** wer eine neue Zeilenart in eine Tabelle mit
NULL-als-Gesamtwert bringt, sucht vorher jeden Leser der NULL.

**2. Das Blockdatum von 88 ist kein Tag.**
*Symptom:* im Test „duplicate key … finanzweg_tag_2026_08_pkey" beim Tagesabruf, nachdem ein
Monatsabruf geladen war. *Ursache:* 88 schreibt für einen Monatsaufruf `businessDate:
"01.08.2026"`; die erste Fassung nahm das als Tag und buchte den Monat auf den Ersten
(KORREKTUR 8). *Verhindert durch:* nur 97 liefert Tagesblöcke (`finanzwege(h, proTag)`), sonst
kommt der Tag aus dem Posten; Test „88: das Blockdatum ist kein Tag".

**3. Ein 504 hätte als Zugangssperre enden können.**
*Ursache (wäre gewesen):* LINA beantwortet einen zu großen Betriebsbericht mit 504 und einer
970-kB-HTML-Seite. Der Client prüfte eine Antwort erst auf Abwehrseiten-Stichwörter und dann auf
den Statuscode — ein Treffer im Seitengerüst hätte eine 24-Stunden-Sperre des einzigen Zugangs
ausgelöst. *Verhindert durch:* 504 wird vor der Abwehrprüfung gelesen (`src/lina/client.ts`), und
der Worker teilt ein mehrtägiges Fenster statt es zu wiederholen (`importer.md`, „Betriebsberichte").

## Der Wetter-Refresh stand seit `0111` jeden Tag auf „veraltet" — ohne veraltet zu sein (23.09.2026)

*Symptom:* `mart.materialisierung_stand` meldete `mart.wetter_tag_basis` als `veraltet`, und die
Prüfzeile „Materialisierung: aelter als der letzte Lauf" in `mart.pruefung_materialisierung`
stand auf 1. Gemessen in Produktion am 23.09.2026: aufgefrischt 22.09. 03:14 UTC, Laufende 05:06
UTC. *Ursache:* die Sicht vergleicht jeden Merker mit dem Laufende minus eine Stunde. Der
Wetter-Refresh läuft seit `0111` am Ende von `wetterNachlauf()`, also in Phase A neben dem Import
— und der dauert fast zwei Stunden. Der Merker war also immer „älter als der Lauf", obwohl der
Refresh gelungen war. Eine Prüfzeile, die jeden Tag schlägt, liest niemand mehr — und dann auch
nicht an dem Tag, an dem ein Refresh wirklich scheitert. *Verhindert durch:* `0116` misst jeden
Merker gegen das, worauf sein Refresh wartet: der Wetter-Merker gegen den Laufbeginn, alle anderen
gegen das Ende des Tagesgeschäfts (`sync.lauf.tagesgeschaeft_bis`). Dieselbe Änderung war mit den
drei Phasen ohnehin nötig: ab `0116` endet der Lauf erst nach dem Nachladen, und gegen
`beendet_am` stünde dann **jede** Materialisierung abends auf „veraltet".
**Regel:** eine Frischeprüfung vergleicht mit dem Zeitpunkt, nach dem der Refresh laufen MUSS —
nicht mit dem Ende von irgendetwas, das zufällig danach kommt.

## Ein Datumsbereich wandert nicht über einen Join in eine gruppierte Unterabfrage (23.09.2026, beim Bau von `0117`)

*Symptom:* `mart.bon_zahlart_tag` brauchte für EINEN Monat 10,1 s (6,1 Mio. synthetische Bons),
obwohl der Plan nur eine Monatspartition las — für den Hauptzweig. *Ursache:* die Zahl der Bons je
Tag kam aus einer zweiten, gruppierten Unterabfrage, die über `(betrieb_key, geschaeftstag)`
verbunden war. Postgres überträgt eine **Gleichheit** über einen Join in die andere Seite
(Äquivalenzklassen), einen **Bereich** (`BETWEEN`, `>=`) nicht — die Unterabfrage las alle Bons
aller Monate. Dieselbe Falle stand in zwei Sichten mit dem Monatsumsatz aus dem Umsatzbericht.
*Verhindert durch:* die Zahl je Tag als Fensterfunktion über `(geschaeftstag, betrieb_key)` — ein
Filter auf eine Spalte der Partitionierung darf in eine Fensterfunktion hinein — bzw. LATERAL je
Betrieb und Monat über den Index. Danach 73 ms auf 30 Mio. Bons.

Zwei Verwandte aus derselben Messung, beide vor dem ersten Einsatz behoben:
* **Ein Monatsfilter auf einer Sicht schneidet keine Partition weg,** wenn der Monat ein Ausdruck
  über der Partitionsspalte ist (9,3 s für einen Monat Rabattbericht). Behoben mit einem
  Ausdrucksindex, den die Sicht mit **genau demselben** Ausdruck anspricht —
  `date_trunc('month', geschaeftstag::timestamp)::date`; über `timestamptz` wäre `date_trunc` nicht
  unveränderlich und nicht indexierbar.
* **Ein Join, der nur eine abgeleitete Spalte liefert, kann die Schätzung verderben:** der Join auf
  `core.finanzweg` für die Spalte `art` machte aus 1,0 s 6,5 s (Nested Loops). `art` kommt jetzt aus
  der Zeile selbst, mit derselben Regel wie im Lader.

**Regel:** Wer eine Sicht mit Zeitfilter baut, misst sie mit dem Zeitfilter in Produktionsgröße
und liest im Plan nach, WELCHE Partitionen und welche Unterabfragen angefasst werden — die
Gesamtzeit allein verrät nicht, welcher Zweig alles liest.

## Der Ladestand hätte jede MCP-Antwort um elf Sekunden verlängert (23.09.2026, beim Bau von `0117`)

*Symptom:* in der Leistungsmessung brauchte jeder Kassenbericht über den MCP-Weg 10–14 s, obwohl
seine Abfrage in 9–2.700 ms lief. *Ursache:* `ladestandHolen()` hängt an jede Antwort den Satz aus
`mart.betriebsbericht_ladestand`, und die Sicht rechnete über 454.626 Abrufzeilen (Größe nach
vollständigem Backfill) 10,9 s. Gegen die leeren Tabellen des Abnahmeklons: 0,1 s — unauffällig.
*Verhindert durch:* `mart.betriebsbericht_ladestand_basis` (materialisiert, 3 ms). **Regel:** was an
JEDER Antwort hängt, wird in Produktionsgröße gemessen, bevor es an jede Antwort gehängt wird —
dieselbe Lehre wie `0106` (`mart.datenstand`).

## Das Nachladen lief über Mitternacht und verdrängte den nächsten Lauf (24.09.2026)

**Symptom.** Lauf 135 (Handstart 23.09. 10:29) endete erst am 24.09. um 12:03. Der reguläre
05:02-Lauf 136 stand in `mart.sync_status` als `uebersprungen` mit 0 Aufgaben: an diesem Tag lief
kein Tagesgeschäft, die Dashboards zeigten den Vortag.

**Ursache.** Phase C (Nachladen, seit `0116`) endete nur an Budget, Arbeitsfenster (0–24) oder
Notbremse. Das Tagesbudget zählt je UTC-Tag und wurde um 02:00 Ortszeit frisch — Phase C lief mit
dem Budget des Folgetags weiter und hielt die Laufsperre. Keine Prüfung hatte den Fall eines Laufs
über den nächsten Start hinweg: die Phasentests prüften Reihenfolge und Budget, nicht die Uhr.

**Was es künftig verhindert.** `NACHLADEN_BIS_STUNDE` (Voreinstellung 23 Uhr Ortszeit) und das
harte Ende am Tageswechsel (`nachladenVorbei()`, `src/sync/worker.ts`), getestet in
`src/sync/nachladen_ende.test.ts`. Sichtbar bleibt der Fall über `sync.lauf.status =
'uebersprungen'` — eine Zeile, die man nach jeder langen Nacht ansehen sollte.


## Die Gegenprobe holte nach, obwohl das Loch in UNSEREM Umsatzbericht lag (25.09.2026)

**Symptom.** Über den MCP-Zugang gemessen: `mart.betriebsbericht_gegenprobe` zeigte 952
`abweichung / wartet`, 190 `abweichung / historisch` und einige `leer trotz Umsatz`. Fast alle
betrafen Zeiträume mit dem 21.07. oder 22.07.2026 — 97 Juli bei 57 Betrieben, 96/86/113 in der
Woche 20.–26.07. bei 56, 92/88 am 21.07. bei 21, jeder Monatsbericht der Stufe B im Juli bei 62.
Die „wartet"-Zeilen wären eine Woche nach ihrem letzten Abruf `faellig` geworden, und
`betriebsberichteNachfuellen()` hätte jede bis zu dreimal neu geholt: rund 2.800 Aufrufe gegen
LINA, die nichts ändern können (harte Regel 3).

**Ursache.** Die Gegenprobe stellt LINAs Summe gegen **unseren** Konzern-Umsatzbericht und nahm
stillschweigend an, dass dieser stimmt. Genau diese beiden Tage führt `mart.umsatz_lochtag` (`0101`):
der 21.07. „lückenhaft" (21 von 55 Betrieben), der 22.07. „komplett leer", dreimal nachgeholt, LINA
liefert den Konzernbericht für diese Tage nicht mehr. Die Betriebsberichte hatten recht. Dass auch
die 21 Betriebe mit Umsatz am 21.07. abwichen, zeigt: ihr Umsatz war dort ebenfalls zu klein, ein
Lochtag gilt also für alle Betriebe, nicht nur für die mit null.

**Was es künftig verhindert.** `0121`: `befund = 'umsatzbericht lueckenhaft'`, wenn LINAs Summe
**über** dem Umsatzbericht liegt und der Zeitraum einen Lochtag (`mart.umsatz_lochtag`, alle
Betriebe) oder einen Nulltag dieses Betriebs (`mart.umsatztag_luecke`) enthält. Kein Nachholen, die
Zeile bleibt stehen und nennt die Tage in `umsatzbericht_luecke`; die Prüfübersicht zählt sie in
einer eigenen Zeile. Die Richtung ist Absicht: ein Loch macht den Umsatzbericht nur kleiner — liegt
der Betriebsbericht darunter oder ist er leer, erklärt das Loch nichts, und es bleibt beim
Nachholen. Test: „Gegenprobe: ein Loch im Umsatzbericht wird benannt, nicht nachgeholt" in
`src/sync/betriebsbericht.test.ts`. **Regel:** eine Gegenprobe braucht zwei Seiten, und jede kann
die falsche sein — bevor eine Abweichung Arbeit auslöst, fragt sie, ob die eigene Seite ein
bekanntes Loch hat.

## Der Ladestand-Satz sagte „vollständig bis 09/2026" — geladen war bis zum 16.09. (24.09.2026)

**Symptom.** Der Hinweis, den der MCP-Server jeder Kassen-Antwort anhängt, lautete für 92: „geladen
09/2026 bis 09/2026, vollstaendig bis 09/2026". Geladen und reif waren die Tagesberichte bis zum
16.09., und der August war zu dem Zeitpunkt schon teilweise da.

**Ursache, dreifach.** (1) Monate sind für Tagesberichte zu grob: „vollständig 09/2026" hieß „jeder
Tag bis heute − 9 ist abgedeckt". (2) Die Basis zählte für T/W jeden abgedeckten Betrieb-Tag, auch
Tage ohne Umsatz — ein fehlender Umsatztag konnte durch einen geladenen Tag ohne Umsatz aufgewogen
werden. (3) Die Basis ist materialisiert und wird in Phase B und nach Phase C aufgefrischt. Während
Phase C (bis 23 Uhr) und am nächsten Morgen bis Phase B steht dort der Stand davor — der geladene
August war schlicht noch nicht aufgefrischt, und nichts im Satz verriet das. Dazu für Monatsberichte:
ein Monat galt ab dem 10. als „reif", der laufende stand damit als „nicht geladen" in der Zählung,
obwohl ihn der Erstabruf erst ab Monatsende + 7 holt.

**Was es künftig verhindert.** `0121`: Tagesberichte nennen den Tag („vollstaendig vom 20.08.2026
bis 16.09.2026", die jüngste lückenlose Strecke je Betrieb-Tag mit Umsatz), Monatsberichte Monate,
dazu getrennt „vorlaeufig vom … bis …" (97), „teilweise geladen: Monate …" und „nicht geladen: N
Monate … zwischen … und …", und am Ende „Stand: TT.MM.JJJJ HH:MM Uhr" (Zeitpunkt des Refresh, älter
als 36 Stunden mit Warnung). Ein Monatsbericht ist reif, wenn sein **letzter** Tag 9 Tage
zurückliegt. Test: „Ladestand: Tagesberichte auf den Tag …" in `src/sync/betriebsbericht.test.ts`,
dazu `mcp/test/ausfuehren.test.ts` als `mcp_leser`.

## „Ø Bewertung" war der Stand seit 2010, nicht der gewählte Monat (28.09.2026)

**Symptom.** Gemeldet von Eugene: die Bewertungszahlen weichen von den Werkzeugen ab, mit denen
bisher gearbeitet wurde, und zwei Monate lassen sich nicht vergleichen. Auf *Online-Bewertungen*
stand bei „Mai 2026" als erste Kachel „Ø Bewertung 4,27", bei „April 2026" ebenfalls 4,27. Die
Bewertungen des Monats lagen bei 4,40 und 4,59.

**Ursache.** Die Kachel, die Rangliste und der Markenbalken lasen
`mart.bewertung_verlauf.schnitt_stand` — den kumulierten Google-Schnitt aller Bewertungen bis
Monatsende, rund 137.000 Stimmen. Der Monatsfilter wählte also den **Stichtag** eines Stands,
nicht den Monat. Die Monatszahl gab es, als zweite Kachel „Ø der neuen Bewertungen" — neben
einer größeren, die „Ø Bewertung" hieß und damit wie die Antwort aussah. Kein Fehler im SQL,
eine richtige Zahl unter einem Namen, der eine andere versprach.

**Was es künftig verhindert.** `0122` (`mart.bewertung_tag`) und die umgebauten Karten: die
Kacheln, die Rangliste und der Markenbalken zeigen den Monat, über alle Portale; der Stand
heißt „Google-Stand (Ampel)". **Regel:** eine kumulierte Zahl trägt ihr „seit Beginn" oder
„Stand" im Namen. Wer unter einem Monatsfilter eine Zahl zeigt, die sich von Monat zu Monat
nicht bewegen kann, zeigt nicht den Monat.

## Nach dem Serverneustart erreichte Metabase die Datenbank nicht (28.09.2026)

**Symptom.** Nach dem Hochskalieren auf CX43 meldete jede Metabase-Abfrage „The connection attempt
failed". Importer und MCP liefen weiter, Postgres auch.

**Ursache.** Metabase (auf Cloudron) kommt per SSH-Tunnel an `127.0.0.1:55432` auf dem Server. Diesen
Port veröffentlicht der Container **`pg-bruecke`**, nicht der Postgres-Container (der gibt nur intern
5432 frei). `pg-bruecke` hatte keine Neustartregel und stand nach dem Neustart auf `Exited (255)`.
Importer und MCP sprechen Postgres im Docker-Netz direkt an und merkten nichts.

**Was es künftig verhindert.** `docker update --restart unless-stopped pg-bruecke`. **Regel:** nach
jedem Serverneustart `ss -ltnp | grep 55432` prüfen — ein Dienst, der nur für Metabase und Postico
existiert, fällt keinem Lauf und keiner Prüfsicht auf.

## Die FoodNotify-Vorbereitung las jeden Morgen 9 GB Rohdaten (28.09.2026)

**Symptom.** Die Läufe begannen um 05:14 statt 05:02 — zwölf Minuten, bevor `sync.lauf` überhaupt
eine Zeile bekam. Nach dem Serverneustart am 28.09. stand ein Handlauf noch länger in dieser Phase.

**Ursache.** `bestellungenNachfuellen()` sucht je Kostenstelle die jüngste `fn:bestellungen`-Antwort
in `raw.api_antwort`, um die letzte Bestellseite zu kennen. Kein Index trifft `parameter->>'erpId'`:
Postgres las je Kostenstelle alle Monatspartitionen und entpackte die Antworten, um `page_count` zu
prüfen. In Produktion gemessen: 84,7 s für die 27 Kostenstellen einer Marke, 3,1 s je Kostenstelle,
4,3 Mio. Puffer — für 152 Kostenstellen rund 8 Minuten. Gesucht waren 18.218 von mehreren
Hunderttausend Zeilen. Die Abfrage war beim Bau schnell, weil `raw` damals klein war; sie wurde mit
jedem Monat Rohdaten langsamer, ohne dass sich etwas meldete.

**Was es künftig verhindert.** `0123`: zwei Teilindizes nur über die FoodNotify-Seitenantworten
(`fn:bestellungen` je `erpId`, `fn:inventuren` je `markeKey`), mit den Bedingungen der Abfragen als
Prädikat. Auf einer Kopie mit künstlichen Daten über neun Monatspartitionen nachgeprüft: der Planer
liest die jüngste Partition per Index und hört nach der ersten Zeile auf (0,12 ms für 27
Kostenstellen), ältere Partitionen „never executed". **Regel:** eine Abfrage, die in `raw` nach
einem Wert IM `parameter`-JSON sucht, braucht einen Ausdrucksindex — `raw` wächst unbegrenzt
(Regel 4), und was heute eine Sekunde kostet, kostet im nächsten Jahr zehn.

## `mart.artikelverkauf` rechnete die Artikelhistorie je Betrieb neu (28.09.2026)

**Symptom.** Die zwölf langsamsten MCP-Abfragen der letzten 30 Tage standen alle an der
20-s-Grenze, elf davon auf `mart.artikelverkauf` — Preisvergleiche einer Woche für eine Marke,
also wenige tausend Zeilen. Mehr Speicher nach dem Wechsel auf CX43 änderte nichts.

**Ursache.** Die Sicht holte den Stand eines Artikels (Name, `fixer_we`) per Bereichsjoin auf
`core.artikel_stand_zeitraum`, und diese Sicht rechnet ihre Zeiträume mit `lead()` über alle
591.665 Zeilen von `core.artikel_stand`. Der Planer schätzte „ein Betrieb" (22 waren es: die
Filter auf Marke und Kategorie laufen durch zwei weitere Sichten, und die Schätzung fiel dabei auf
1 Zeile) und legte die Fensterfunktion auf die Innenseite einer Nested Loop. `EXPLAIN ANALYZE`
in Produktion (`mcp.zugriff` 615): 26,7 s, davon 22 × 1,0 s dieselbe WindowAgg. JIT war es nicht,
Speicher auch nicht — der Plan war falsch, und er wäre auf jedem Server falsch gewesen.

**Was es künftig verhindert.** `0124`: der Stand eines Tages ist der jüngste, dessen Monat nicht
danach liegt — `LATERAL … ORDER BY monat DESC LIMIT 1` über den Primärschlüssel, ohne
Fensterfunktion; die Warengruppe genauso (vor dem ältesten Stand gilt der älteste). 26,7 s →
0,27 s; ein Monat aller Betriebe 4,7 → 3,6 s, das Jahr 2025 33,9 → 30,3 s. Ergebnis in beiden
Richtungen zeilengleich (Produktion: die Preisabfrage; Klon: Juli 2026 und März 2019, 533.776
Zeilen). Der Kommentar an `core.artikel_stand_zeitraum` warnt jetzt davor, sie unter einer großen
Sicht zu joinen. **Regel:** eine Sicht mit Fensterfunktion gehört nicht auf die rechte Seite eines
Joins in einer Sicht, die über Millionen Zeilen gefiltert wird — der Planer wiederholt sie, sobald
er die linke Seite unterschätzt, und er unterschätzt sie, sobald der Filter durch andere Sichten läuft.

## `datenstand` gruppierte je Betrieb die ganze BWA-Historie (28.09.2026)

**Symptom.** Das MCP-Werkzeug `datenstand` brauchte im Median 2,8 s, bis zu 9,3 s; dieselbe Sicht
hängt `datenstandHolen()` an jede Abfrageantwort.

**Ursache.** Der letzte gebuchte BWA-Monat kam aus `max(monat)` über `mart.kennzahlen_aktuell` —
und die gruppiert für jeden der 141 Betriebe alle ~17.000 Zeilen aus `core.kennzahlen_monat`
nach Monat und Kennzahl, um den jüngsten Abruf je Kennzahl zu finden: 1,73 von 2,07 s, 2,4 Mio.
Puffer. Weitere 0,31 s JIT, weil die Schätzkosten über `jit_above_cost` lagen.

**Was es künftig verhindert.** `0124`: rückwärts über die Monate, die überhaupt einen Wert ungleich
0 haben (Teilindex `kennzahlen_monat_gebucht_idx`), und der erste, in dem der jüngste Abruf einer
Kennzahl einen trägt. Dieselbe Regel, zeilengleich nachgeprüft (Produktion und Klon, beide
Richtungen). Ohne den Teilindex war die Rückwärtssuche in Produktion nur halb so schnell (1,0 s) —
die 36 Betriebe ohne gebuchte BWA gingen jeden Monat einzeln durch. Mit ihm auf dem Klon 1,7 ms,
Schätzkosten unter der JIT-Schwelle.

## Sieben Monate Wetter fehlten, und die Rückstandsprüfung stand auf 0 (29.09.2026)

**Symptom.** Eine Auswertung über den MCP-Zugang (Stand 23.09.2026) fand `mart.betrieb_wetter_tag`
leer für Januar bis Juli 2026. Nachgezählt in `manual.wetter_stunde`: alle 48 Gitterpunkte
vollständig von 2018-01 bis 2025-12, im Januar 2026 nur 96 Stunden, dann nichts bis zum 06.08.
Die Prüfzeile „Wetter: Backfill-Rueckstand in Ortsjahren" stand auf **0**.

**Ursache.** `mart.wetter_rueckstand` gab dem laufenden Jahr den eigenen Zustand
`laufendes Jahr`, und `wetterHolen()` holt nur `fehlt` und `unvollstaendig`. Beim ersten Lauf
am 20.08.2026 hatte 2026 schon Stunden aus dem 14-Tage-Fenster — es war nie `fehlt` und wurde
nie als Ganzes geholt. Dazu: ein vergangenes Jahr galt ab 8.000 Stunden als vollständig; eine
fehlende Woche (168 Stunden) wäre nie aufgefallen.

**Was es künftig verhindert.** `0125`: die Sicht zählt fehlende **Tage** je Gitterpunkt über
24 Monate bis vorgestern, auch im laufenden Jahr (`fehlende_tage`). Ein Ortsjahr mit einem
fehlenden Tag ist `unvollstaendig` und wird neu geholt — das laufende Jahr bis heute, nicht bis
Silvester (danach lieferte Bright Sky Vorhersagen). Fehlend heißt: keine einzige Stunde; einzelne
fehlende Stunden sind Messlücken des DWD und kämen auch beim nächsten Abruf nicht. Dazu
`mart.luecke_monat` (`0127`). **Regel:** eine Rückstandsprüfung, die einen Zeitraum per Zustand
ausnimmt, prüft ihn nicht. „Laufend" ist kein Grund, nicht nachzusehen, ob etwas fehlt.

## Geschlossene Betriebe standen auf „geladen bis gestern" — und verdeckten zwei operative (29.09.2026)

**Symptom.** In `mart.datenstand` hatte jeder geschlossene Betrieb `letzter_tag` = gestern.
Dieselbe Signatur verdeckte zwei operative Fälle: **Enchilada Aalen ohne Umsatz seit
02.08.2026**, Aposto Augsburg seit 13.09.2026 — beide „bis gestern".

**Ursache.** LINAs Konzern-Umsatzbericht führt alle 141 Betriebe jeden Tag, auch mit 0,00 €
(in 30 Tagen 1.131 solche Zeilen, alle genau null, keine NULL). `mart.datenstand` nahm
`max(geschaeftstag)` über alle Zeilen. `mart.betrieb_status` rechnete schon seit `0039` mit
`umsatz_netto > 0` — die beiden Sichten sagten Verschiedenes über dieselbe Frage.

**Was es künftig verhindert.** `0125`: `letzter_tag`, `erster_tag` und `umsatztage` nur aus
Tagen mit Umsatz > 0; der Ladestand steht daneben als `letzter_geladener_tag`. Der Befund kennt
den Status (`kein laufender Betrieb`, `fremde Kasse`). `mart.luecke_monat` führt „operativer
Betrieb seit mehr als 8 Tagen ohne Umsatz" als eigene Zeile. **Regel:** „geladen" und „hatte
Umsatz" sind zwei Fragen. Eine Quelle, die für jeden Schlüssel jeden Tag eine Zeile liefert,
beantwortet die zweite nie.

## Sechs arbeitende Betriebe hießen „ohne Geschäft" (29.09.2026)

**Symptom.** Enchilada Bremen, Leipzig, Minden, Aposto Wuppertal, Ratskeller Augsburg und
Wilma Wunder Ballplatz Mainz standen in `mart.datenstand` als „keine Artikeldaten" und in
`mart.betrieb_status` als `ohne_geschaeft`. Die Frage war, ob unser Importer ihre Artikel
nicht lädt.

**Ursache.** Nein — sie haben in LINA **nie** Umsatz gemeldet, auch keinen Umsatzbericht. Sie
arbeiten aber: FoodNotify-Bestellungen bis in die letzte Woche, gebuchte BWA bis 07/08-2026,
aktuelle Bewertungen. Ihre Kasse läuft nicht über LINA/Amadeus (Wuppertal: ikentoo).
`mart.betrieb_status` kannte nur LINA-Umsatz als Lebenszeichen.

**Was es künftig verhindert.** `0125`: Status `fremdkasse` — kein LINA-Umsatz je, aber
FoodNotify-Bestellung in 60 Tagen oder gebuchte BWA in vier Monaten. Vorab in Produktion
geprüft: trifft genau diese sechs. Sie zählen in Bewertungs- und BWA-Sichten und -Karten, nicht
in Umsatzvergleichen. Die übrigen 24 Betriebe mit „keine Artikeldaten" waren geschlossen,
verwaltend oder ohne jedes Geschäft — kein Importfehler.

## Ein Zeitstempel durch JavaScript verlor die Mikrosekunden — und traf nie mehr (29.09.2026, beim Bau gefunden)

**Symptom.** Auf dem Klon schrieb `adressenAusRawLaden()` beim ersten Versuch nichts, obwohl der
Rohabruf da war — und hätte in Produktion jede Nacht alle 141 Stammdatenblätter neu gelesen.

**Ursache.** Der Abrufzeitpunkt ging als JavaScript-`Date` zurück in die Abfrage. Ein `Date`
kennt Millisekunden, `timestamptz` Mikrosekunden — `abgerufen_am = $2` traf nie, und „jünger
als gespeichert" war immer wahr.

**Was es künftig verhindert.** Der Zeitpunkt wird als Text (`::text`) gelesen und als
`::timestamptz` zurückgegeben. **Regel:** einen Zeitstempel, der wieder als Schlüssel in
Postgres dient, nicht durch ein JS-`Date` schleusen.

## `datenstand` wurde durch 0125 wieder langsam — erst JIT, dann eine Aggregation zu viel (29.09.2026)

**Symptom.** Gleich nach dem Deploy von `0125` brauchte `mart.datenstand` nach Befund 2,6 s statt
der 0,09 s aus `0124`.

**Ursache.** Zwei, übereinander. (1) Der neue Join auf `mart.betrieb_status` hob die Schätzkosten
auf 2,9 Mio. — Postgres übersetzte die Abfrage per JIT, 1,8 s. (2) Ohne JIT blieben 1,4 s: die neue
Umsatz-Unterabfrage aggregierte je Betrieb die ganze Historie mit `FILTER (umsatz_netto > 0)`,
~3.200 Zeilen × 141, auch wenn nur `letzter_tag` gefragt war. Auf dem Klon fiel beides nicht auf
(1,7 ms): wenig Daten, andere Schätzung. Um 14:57 in Produktion ohne laufenden Import 66 ms, mit
Import 1,4 s.

**Was es künftig verhindert.** JIT aus (`entscheidungen.md`, 29.09.2026). `0128`: skalare
Unterabfragen über den Index statt einer Aggregation — 0,26 s mit laufendem Import, zeilengleich.
**Regel:** eine Sicht, die an jeder MCP-Antwort hängt, in Produktion nachmessen, nicht auf dem
Klon — und eine Spalte, die niemand liest, soll nichts kosten: skalare Unterabfrage statt
Aggregation in einem LATERAL.

## Zwei Fallen beim Umstellen des Regelwerks, vor dem ersten Lauf gefunden (29.09.2026)

Beide hätten keinen Fehler geworfen, sondern still falsche Ampeln gezeigt.

**1. Ein Aufrufer, der den Wert übergibt, wo die Regel die Abweichung erwartet.** Mit `0129`
bewerten Personal- und Wareneinsatzregeln den Abstand zu Budget, Soll oder Vorjahr.
`mart.round_table(monat)` und `mart.round_table_monat` riefen `ampel.bewerte()` mit der Quote
selbst — ein Getränkeeinsatz von 21,4 gegen die Schwelle +0,5 wäre bei jedem Betrieb rot.
**Was es heute verhindert:** `ampel.urteil()` bekommt Wert und Abweichung und wählt nach
`ampel.regel.bezug`; alle Sichten und die Funktion rufen nur noch sie. `ampel.bewerte()` sagt
es in ihrem Kommentar.

**2. Kartenhelfer mit fest verdrahtetem Regelwerk.** `SCHWELLE()` in `metabase/gemeinsam.ts` und
`SCHWELLE_GRUEN` in `karten-bewertung.ts` lasen `ampel.regel WHERE regelwerk_key =
'round_table_global'`. Nach dem Umschalten des Standards hätten die Karten „Δ Schwelle" und
„Ampel kippt" gegen ein Regelwerk gerechnet, das nicht mehr urteilt — die Karte hätte etwas
anderes gesagt als die Ampel daneben. **Was es heute verhindert:** `SCHWELLE()` ist entfernt
(die Karte liest `personal_abw_pp` aus der Sicht), `SCHWELLE_GRUEN` liest das Regelwerk mit
`ist_standard`. Wer eine Schwelle braucht, liest `mart.ampel_schwelle WHERE ist_standard`.

**Und eine, in die der Bau beinahe gelaufen wäre:** die Personalquoten je Bereich zunächst aus
`core.personalkosten` gerechnet — also aus den Tageswerten, die dieser Katalog seit August als
unbrauchbar führt. Aufgefallen erst an Monatsquoten um 400 %. **Lehre:** bevor eine Spalte
aus `core` in eine neue Rechnung geht, im Katalog nach ihrem Namen suchen. Heute kommen die
Bereichsquoten aus dem Monatsabruf (`core.personalkosten_monat`).

## Eine widerlegte Aussage kam über eine nicht nachgezogene Datei zurück (29.09.2026)

**Symptom.** Beim Bau von `0129` stand an vier Stellen (Migration, Karte, Entscheidungsprotokoll,
offene Punkte) und in einem Mailentwurf an Daniel: „die Mitarbeiter-Stammdaten sind für unseren
LINA-Zugang gesperrt". Das ist seit dem 24.08.2026 widerlegt (`lina-api-korrekturen.md`,
Korrektur 6: `access=true` für Mitarbeiter, Lohnbuchhaltung, Personalstruktur).

**Ursache.** Die Korrektur stand in `lina-api-korrekturen.md` und `offene-punkte.md`, aber
`kennzahlen-mapping.md`, `datensicherung.md`, `bounti-api-inventar.md` und
`lina-api-inventar-1b.md` führten weiter `access:false` als aktuellen Stand. Übernommen wurde
die Aussage aus `kennzahlen-mapping.md` — der Datei, die man für eine Kennzahl zuerst liest.

**Was es heute verhindert.** Alle vier Stellen sind durchgestrichen und verweisen auf
Korrektur 6. **Lehre:** wer eine Annahme in `lina-api-korrekturen.md` widerlegt, sucht im
selben Commit alle Dateien nach der alten Aussage (`grep -rn "access:false" docs/`) — eine
Korrektur, die nur an einer Stelle steht, wird an der anderen wieder abgeschrieben.

> **Nachtrag 29.09.2026, später am Tag:** auch Korrektur 6 selbst war falsch — `access=true` galt dem
> Ordner, das Blatt ist `denied`. Der nächste Eintrag erklärt, wie das zustande kam.


## Ein Ordner wurde für sein Blatt gehalten — Korrektur 6 war selbst falsch (29.09.2026)

**Symptom.** Am 24.08.2026 stand in `lina-api-korrekturen.md`, alle fünf Personal-Einträge
seien `access=true`; daraus wurde „keine Rechtefrage, sondern der Datenweg", und der Satz wanderte in
`kennzahlen-mapping.md`, `datensicherung.md`, `bounti-api-inventar.md`, `offene-punkte.md`,
`entscheidungen.md`, die Migration `0129` und (am 29.09.) in die Nachzieh-Runde dazu. Im Browser
nachgemessen: das Blatt *Team > Mitarbeiter > Stammdaten* ist **`type: denied`, `access: false`**;
`true` war der **Ordner** *Mitarbeiter*. Die ursprüngliche Aussage vom 25.07.2026 war richtig.

**Ursache.** Zwei Fehler in einem. (1) `d10` suchte im Menübaum nach einem Namensmuster und
druckte **Ordner und Blätter gleichrangig**, gekürzt auf 25 Treffer; die Korrektur las die
Zeile mit dem Namen „Mitarbeiter" und nicht die mit der Route `manageusers`. (2) Die
0-Byte-Antwort passte nicht zu `access=true` und wurde stattdessen mit einer Hypothese erklärt
(„Hülle wie beim Belegarchiv"), statt sie als Beleg gegen die eigene Aussage zu nehmen. Die
Korrektur selbst hatte den Zweifel notiert (Punkt 3: „ob Mitarbeiter derselbe Knoten ist wie
manageusers — nicht gemessen") und ihn trotzdem in der Überschrift nicht vorbehalten.

**Was es verhindert.** Korrektur 6 ist durchgestrichen und verweist auf Korrektur 10; alle
Fundstellen sind nachgezogen. `d10` gibt jetzt **jedes Personalblatt einzeln mit `type`,
`data` und `access`** aus und nennt Ordner ausdrücklich als solche. **Lehre:** ein Menüknoten
mit `access=true` ist erst dann ein Recht, wenn es der Knoten mit der Route ist; und eine
Antwort, die nicht zur eigenen Aussage passt, ist ein Befund gegen die Aussage — keine Lücke im
Wissen, die man mit einer plausiblen Hypothese füllt.

**Fundstellen nachgezogen** (`grep -rn "Korrektur 6\|access=true" docs/ migrations/0129* metabase/
src/`): `lina-api-korrekturen.md`, `lina-api-inventar.md`, `lina-api-inventar-1b.md`,
`lina-api-inventar-1c.md`, `datenherkunft.md`, `datensicherung.md`, `kennzahlen-mapping.md`,
`bounti-api-inventar.md`, `offene-punkte.md`, `entscheidungen.md`, `metabase.md`, `dashboards.md`,
`migrations/0129_management_regelwerk.sql`. Frühere Einträge dieser Datei über Korrektur 6
(24.08. und 29.09.) bleiben stehen: sie beschreiben, wie es zu dem Zustand kam.


## Eine gelöschte Yext-Entität legte alle Analytics still — siebzehn Nächte, und überall stand „ok" (05.10.2026)

**Symptom.** `mart.quelle_zulauf` führte `yext:bewertung_thema` und `yext:betrieb_sichtbarkeit`
als `stumm`, seit dem 18.09.2026 ohne Zeile, mit `wird_noch_gefragt = false`. Der Lauf meldete
`yext: ok`, `/status` meldete „Yext aktuell, Analytics gefüllt". Bewertungen und Stände liefen
normal weiter. Aufgefallen erst bei einer Nachfrage, wie die Läufe stehen.

**Ursache.** Im Log jeder Nacht seit dem 18.09.:
`yext-analytics fehlgeschlagen — HTTP 400 — 5063 FATAL_ERROR Validation error: The entityId "A_03" does not exist`.
`A_03` ist **Aposto Augsburg**, in Yext gelöscht (der Betrieb macht seit dem 13.09.2026 keinen
Umsatz mehr). Die Zuordnung in `manual.betrieb_fremd_id` stand noch. Die Analytics stellen
**alle Betriebe in einen Filter**, und Yext lehnt den ganzen Bericht ab, wenn eine ID fehlt.
Weil `themenLaden()` der erste Block ist, fielen Themen, Antworten, Noten und Sichtbarkeit für
alle 60 Betriebe aus. Die Stände (ein Aufruf je Betrieb) gaben für `A_03` stumm `— (0)` zurück.

**Warum es niemand sah — vier Stellen, jede für sich plausibel:**

1. `yextNachlauf()` fing den Fehler ab und schrieb ihn **nur ins Log**. Der Kommentar daneben
   versprach, `/status` sehe ihn „an den leeren Tabellen".
2. `/status` prüfte nur **leer**. Nach dem ersten Lauf waren die Tabellen nie mehr leer.
   Gefüllt ist nicht frisch.
3. `sync.ts` schrieb `ok`, wenn ein Dienst **nicht warf**. Kein Dienst wirft.
4. `mart.quelle_zulauf` setzte bei Tabellenquellen „gefragt = geliefert" und meldete deshalb
   **„wird nicht mehr gefragt"**, also einen Baufehler, wo ein abgelehnter Aufruf war. Die
   Herabstufung des Laufs auf `teilweise` änderte nichts, weil seit dem 10.09. **jeder** Lauf
   `teilweise` ist (Postenfehler bei FoodNotify), und die Notiz mit den Namen zeigte
   `mart.sync_status` nicht. `core.bewertung_antwort` und `core.bewertung_note` standen gar
   nicht im Quellenregister.

Die einzigen Stellen, die korrekt anschlugen, waren die Prüfung `zulauf` in `/status`
(`stoerung`, HTTP 503) und die Kachel „Quellen ohne Zulauf" im Import-Dashboard — und auf
`/status` ist kein Monitor eingerichtet (`docs/offene-punkte.md`).

**Was es heute verhindert** (Migration `0130`):

* `analyticsLaden()` erkennt genau diese Ablehnung (`unbekannteEntitaet()`, getestet), klammert
  die ID aus und fragt neu — höchstens fünf Runden. Die ID steht im Ergebnis als `verworfen`.
* Der Nachlauf schreibt den Ausgang in den Merker `yext_analytics` (Zeitpunkt, `ok`, Fehlertext,
  ausgeklammerte IDs) und gibt `ok`/`teilweise`/`fehler` zurück. `sync.ts` druckt diesen Ausgang.
* `sync.quelle.merker`: bei Tabellenquellen stempelt der Merker den **Versuch**.
  `mart.quelle_zulauf` trennt damit „fragt nicht mehr" von „fragt, wird abgelehnt" und zeigt
  `letzter_fehler`. Antwort und Note stehen jetzt im Register.
* `/status` warnt bei gescheitertem Merker, bei Analytics älter als 48 h und bei ausgeklammerten
  Entitäten — mit dem Betriebsnamen als nächstem Schritt.
* `mart.sync_status` zeigt die Notiz des Laufs.

**Lehre.** Ein `catch`, das nur loggt, ist ein Ort, an dem Regel 10 still bricht — auch dann,
wenn der Kommentar daneben eine Prüfung verspricht. Wer einen Fehler auffängt, schreibt ihn in
die Datenbank. Und: eine Prüfung auf „leer" schützt nur den ersten Lauf.

## Der MCP-Server kannte die Rezeptur-Sichten nicht — er hielt den Katalog von vor der Migration (19.10.2026)

**Symptom.** Nach dem Deploy von `0132` standen `mart.rezept_position`, `mart.artikel_in_rezept`,
`mart.rezept_stand` und `mart.rezept_zuordnung_pruefung` in Produktion korrekt in `mcp.sicht`, mit
Körnung. Der laufende MCP-Server kannte sie nicht: `sichten_suchen("rezept")` fand nur
`deckungsbeitrag_warengruppe`, `sicht_beschreiben("mart.artikel_in_rezept")` meldete „steht nicht
im Katalog", und in Antworten von `abfrage_ausfuehren` blieb `koernung` leer, die Fallstricke
fehlten. Claude antwortete Nutzern, es gebe keine Rezeptdaten — bei 17.638 geladenen Rezepten.
Kein Fehler, kein Log, `/status` auf `ok`.

**Ursache.** `katalogLaden()` lief genau einmal, in `setup` beim Start (`mcp/src/server.ts`), und
`setup` reichte den Katalog an den Handler weiter, wo jedes Werkzeug ihn bis zum Ende des
Prozesses benutzte. Der Kommentar in `katalog.ts` begründete das: „Ein Neustart nach einer
Migration ist ohnehin fällig — Dokploy macht ihn beim Deploy." Der Neustart kommt, nur in der
falschen Reihenfolge: Importer und MCP-Dienst deployen aus demselben Push **gleichzeitig**, die
Migration läuft im Importer-Container, und der MCP-Server war vorher oben. Dieselbe Signatur wie
der Deploy-Fall vom 21.09.2026 beim Gesundheitsstand (Eintrag „Der Prüfer sperrte nach dem
Deploy gesunde Sichten"): ein Stand von vor der Migration, der danach weiter galt. Damals wurde
der Gesundheitsstand repariert, der Katalog daneben nicht.

**Behoben** in `mcp/src/katalog_nachladen.ts`:

* **Fingerabdruck jede Minute.** `md5` über die ganzen Zeilen von `mcp.sicht_katalog`,
  `mcp.achse` und `mcp.fallstrick` — genau die drei Relationen, die geladen werden, also auch
  Spalten (aus `pg_attribute`), Kommentare, Achsen und Kennzahlen. Eine Zeile statt ~200 kB,
  nachgemessen am 19.10.2026 an zwei lokalen Klonen: 30–35 ms kalt, 3–4 ms warm. Nur bei
  Änderung wird voll geladen.
* **Fehltreffer.** Findet `sichten_suchen` nichts oder kennen `sicht_beschreiben`,
  `achsen_zeigen`, `abfrage_pruefen`, `abfrage_ausfuehren`, `bericht_ausfuehren` oder
  `round_table` eine angesprochene `mart`-Sicht nicht, wird einmal sofort nachgesehen —
  höchstens alle 30 s, damit ein Modell, das Namen rät, keine Abfrageflut auslöst.
* **Ein Halter statt einer Kopie.** `setup` gibt den Katalog nicht mehr an den Handler weiter.
  Jedes Werkzeug holt `aktuellerKatalog()` (bzw. `katalogFuer()`) zu Beginn seines Aufrufs und
  reicht diesen Stand an Prüfer, Ausführung, Befund-Anhang und Spalteninfo weiter. Der Austausch
  ist eine Zuweisung, kein Umbau in place: ein laufender Aufruf sieht nie die Sichten des neuen
  Katalogs mit den Fallstricken des alten.
* **Die harte Regel gilt auch beim Nachladen.** Nennt der neue Katalog eine Regelart, die
  `pruefen.ts` nicht umsetzt, wird er **nicht** übernommen — der alte bleibt vollständig in
  Kraft. Log mit `stufe: 'error'` bei jedem Versuch, `/status` auf 503 mit `katalog.gesperrt`,
  und jeder Takt versucht es erneut. Beim Start bleibt es beim harten Abbruch. Ebenfalls 503:
  zehn Minuten ohne gelungene Fingerabdruck-Prüfung — ein Wächter, der nicht mehr wacht, sieht
  sonst aus wie ein ruhiger (harte Regel 10).
* Jedes Nachladen steht im Log (`Katalog nachgeladen`, mit `anlass`, `sichten`, `mit_koernung`,
  `fallstricke`, `neue_sichten`, `entfallene_sichten`).

**Sofortmaßnahme in Produktion**, ohne Deploy: MCP-Container neu starten.

**Was es künftig verhindert:** `mcp/test/katalog_nachladen.test.ts` — eine Katalogänderung wird
übernommen (vom Takt und vom Aufruf), ein Fehltreffer lädt nach und ist gedrosselt, eine
unbekannte Regelart lässt den alten Katalog stehen und meldet, der Start bricht dabei weiter
hart ab. Ohne Datenbank gegen eine Attrappe (läuft bei jedem `bun test`), dazu derselbe Ablauf
gegen einen lokalen Klon als `mcp_leser` (`MCP_DATABASE_URL` + `MCP_TEST_SCHREIB_URL`; der Test
bricht ab, wenn die Schreibadresse nicht auf einen lokalen Klon zeigt).

**Lehre.** „Ist nach dem Deploy ohnehin neu" gilt nur, wenn der Deploy die Reihenfolge
garantiert. Hier garantiert er sie nicht — also darf kein Stand, der aus der Datenbank kommt,
nur beim Start gelesen werden. Die übrigen Startwerte des Servers sind Code (`alleKarten` aus
`metabase/karten-*.ts`) und kommen mit dem Container; der Gesundheitsstand hat seit dem
21.09.2026 seine Nachprobe, der Katalog seit heute seinen Takt.

## Ein Datenstand der Marke wurde als Datenstand eines Rezepts genannt (19.10.2026)

**Symptom.** Claude beantwortete über den MCP-Zugang „in welchen Rezepten steckt 300203“ und
nannte als Datenstand den 15.10.2026. Die Rezeptliste wird aber täglich geprüft, und die
Zusammensetzung jedes Rezepts wird im 14-Tage-Umlauf neu gelesen. Der genannte Tag war der
älteste Zutatenabruf aller Wilma-Wunder-Rezepte, nicht der Stand der gezeigten Rezepte.

**Ursache.** `mart.artikel_in_rezept` führte je Zeile keinen Zeitstempel. Die einzige Zeitangabe,
die das Modell fand, war `mart.rezept_stand.aeltester_zutatenabruf`, ein Minimum je Marke, das zum
Umlauf gehört. Kein Kommentar und kein Fallstrick sagte, dass sie nicht als Datenstand taugt.

**Was es künftig verhindert (`0134`).** `artikel_in_rezept` führt `zutaten_geholt_am`,
`via_zutaten_geholt_am`, `weg_zutaten_geholt_am` (ältester Abruf über den Weg) und
`rezept_zuletzt_gesehen`, `rezept_position` dazu `rezept_zuletzt_gesehen`. Kommentare und Körnung
sagen, welcher Wert der Datenstand ist. Der Fallstrick `rezept_stand_kein_rezeptstand` (`deutung`)
warnt bei jeder Abfrage auf `mart.rezept_stand`.

## Der Rezept-Umlauf hätte den ersten Abzug für immer im Gleichschritt gehalten (19.10.2026, vor dem Eintreten)

**Symptom (gerechnet, nicht eingetreten).** Alle ~17.700 Rezepte kamen am 15./16.10.2026. Mit der
Regel „Zutaten älter als 14 Tage“ wären sie um den 29./30.10. alle in einer Nacht fällig geworden
(~35.000 Aufrufe), danach dreizehn Nächte nichts, und das alle 14 Tage wieder.

**Ursache.** Eine reine Altersgrenze verteilt nichts. Sie behält die Verteilung des ersten Abrufs
bei, und der erste Abzug war ein Block.

**Was es künftig verhindert (`0134`).** Jedes Rezept hat einen festen Tag im Zyklus
(`sync.rezept_umlauf_faellig`). Die Altersgrenze dient nur noch als Netz für ausgefallene Nächte.
`src/foodnotify/umlauf.test.ts` simuliert 140 gleich alte Rezepte (je Nacht 10, keines älter als
Umlauf + 1) und eine ausgefallene Nacht (am Folgetag nachgeholt). Bleibt der Umlauf zurück, zeigt
`mart.rezept_stand` den Zustand `umlauf ueberfaellig`, und die Prüfzeile schlägt an. Nebenbei
gefunden: Die Sperre „innerhalb des Umlaufs schon einmal eingereiht“ hätte jedes Rezept einen Tag
verschoben, dessen Posten vor 14 Tagen ein paar Sekunden später angelegt wurde. Seit `0134` sperrt
sie nur noch Posten, nach denen keine Zutaten ankamen.

## Der Umlauf rechnete in der Sitzungszeitzone, und sein Test lief nur dort, wo er grün war (19.10.2026, vor dem Deploy)

**Symptom (im Review gefunden, nicht eingetreten).** `src/foodnotify/umlauf.test.ts` war auf der
lokalen Datenbank grün. Unter Sitzungszeitzone UTC — so steht die Produktion — fielen zwei der
vier Tests durch: an Tag 14 (29.10., nach dem Ende der Sommerzeit) 20 statt 10 fällige Rezepte und
an Tag 15 null. Der zweite Test meldete danach 140 statt 20 — eine Folge: er läuft auf dem Stand
weiter, an dem der erste abbrach (nachgemessen 19.10.2026: für sich simuliert holt auch die alte
Fassung die ausgefallene Nacht mit 20 nach).

**Ursache.** `sync.rezept_umlauf_faellig` rechnete `p_jetzt - make_interval(days => N)` auf
`timestamptz`. Das ist Kalenderarithmetik in der Sitzungszeitzone: unter Europe/Berlin
14 Kalendertage, unter UTC 14 × 24 Stunden. Über die Zeitumstellung liegt dazwischen eine
Stunde, und der Abzug um 06:00 MESZ galt am 29.10. um 05:02 MEZ schon als „älter als der
Umlauf“. Die Produktion steht auf UTC (`0001`), lokale Klone erben das per `createdb -T` nicht —
der Test lief also genau in der Zeitzone, in der der Fehler nicht auftritt.

**Was es künftig verhindert (`0134`, vor dem ersten Anwenden berichtigt).** Funktion und
`mart.rezept_stand.ueberfaellig` vergleichen auf Berliner Ortszeit (`AT TIME ZONE
'Europe/Berlin'`), das Ergebnis hängt nicht mehr an der Sitzung. Der Test läuft jeden Block
zweimal, unter `SET TIME ZONE 'UTC'` und `'Europe/Berlin'`. Wer einen Testklon baut, setzt
`ALTER DATABASE … SET timezone TO 'UTC'` wie in Produktion.

## Die Grenze für „überfällig“ war fest verdrahtet, obwohl der Umlauf per Umgebung änderbar ist (19.10.2026, vor dem Deploy)

**Symptom (im Review gefunden).** `mart.rezept_stand.ueberfaellig` zählte fest gegen 16 Tage.
`REZEPT_UMLAUF_TAGE` ist eine Umgebungsvariable; mit 28 wäre jede Marke dauerhaft „umlauf
ueberfaellig“ gewesen, mit 7 hätte die Prüfung erst nach dem Doppelten angeschlagen. Der Test
verglich die 16 mit dem **Standardwert** in `src/config.ts` — also genau den Fall, der nicht
schiefgeht.

**Ursache.** Die Sicht kennt die Umgebung nicht, und niemand gab sie ihr.

**Was es künftig verhindert (`0134`).** `rezepteNachfuellen()` schreibt den wirksamen Wert bei
jedem Lauf nach `sync.merker` (`rezept_umlauf_tage`), die Sicht misst gegen ihn + 2 und zeigt ihn
in `umlauf_tage`; fehlt er, gilt 14 und `umlauf_tage_quelle` sagt es. Der Test prüft das
Verhalten: gemeldet 7 → ein zehn Tage altes Rezept ist überfällig, gemeldet 28 → nicht.

## Ein Monat Finanzwege scheiterte 27 Nächte am Spaltenüberlauf, und keine Antwort blieb liegen (20.10.2026)

**Symptom.** Bericht 97 (Tagesabschluss) für Aposto Aalen, Juli 2025, endete seit dem 02.10.2026
jede Nacht mit `numeric field overflow`. 27 Versuche, der Posten blieb offen. In `raw.api_antwort`
lag **keine einzige** dieser Antworten, obwohl LINA jedes Mal sauber geantwortet hatte.

**Ursache, zweiteilig.**
1. An der Kasse hatte jemand am 19.07.2025 einen Bon über rund 17,98 EUR mit „Bar gegeben“
   −9.223.372.043.271,11 EUR abgeschlossen (fast genau 2⁶³ / 10⁶). Die Kasse buchte ein Rückgeld
   derselben Größe. `core.finanzweg_tag.umsatz` ist `numeric(16,4)`, der Insert scheiterte.
2. `laden()` schreibt Rohantwort und `core` in **einer** Transaktion. Scheitert `core`, wird die
   Rohantwort mit zurückgerollt. „Der Raw-Layer ist die Versicherung“ galt also genau dann nicht,
   wenn man ihn gebraucht hätte. Gefunden wurde der Wert erst mit einem eigenen Abruf im
   Terminal des Nutzers.

**Was es künftig verhindert (`0136`).** Werte über der Spalte stehen in `umsatz_ueberlauf` bzw.
`anzahl_ueberlauf`, die Spalte ist dann NULL (`ueberlaufTrennen()` in
`src/transform/betriebsbericht.ts`). Scheitert ein Lader trotzdem, sichert der Worker die Antwort
danach mit `raw.api_antwort.ladefehler` (`rohNachLadefehlerSichern()`), je Posten beim ersten
Auftreten eines Fehlers. Getestet in `src/sync/betriebsbericht.test.ts`.

**Und er bricht ab:** nach `LADEFEHLER_MAX_VERSUCHE` (10) mit `ergebnis = 'ladefehler'`, statt
unbegrenzt vertagt zu werden; sichtbar in `mart.posten_aufgegeben`.

## Kassen-Fehleingaben standen als Milliarden in den Zahlarten (20.10.2026)

**Symptom.** `mart.zahlart_monat` zeigte für Schlager Cafe Düsseldorf im März 2026 „Bar gegeben“
mit 555,6 Mrd. EUR und 100 % Anteil, für Aposto Gera im August 2026 EC-Karte und Trinkgeld mit je
11,1 Mrd. EUR, für Wilma Wunder Mainz im Dezember 2025 340.484 EUR Trinkgeld bei 8.245 EUR
Tagesumsatz. Kein Fehler, keine Prüfung schlug an.

**Ursache.** Dieselbe Art Fehleingabe wie in Aalen (oben), nur klein genug für die Spalte. Wer
einen absurden Betrag als „gegeben“ eintippt, bekommt den Rest als Rückgeld oder Trinkgeld
gebucht. Die beiden Hälften heben sich in der Tagessumme auf, deshalb fiel keiner Summenprüfung
etwas auf. Je Zahlart gelesen ist es Unsinn.

**Was es künftig verhindert (`0136`).** `core.finanzweg_fehleingabe_pruefen()` erkennt solche Tage
nach jedem Finanzwegabruf. `mart.finanzweg_tag` lässt an diesen Tagen alle Zahlarten des Betriebs
weg, sichtbar in `mart.finanzweg_fehleingabe`, `mart.zahlart_monat.tage_fehleingabe` und einer
Zeile in `mart.pruefung_uebersicht`. Regel und Messung: `befunde-datenlage.md`, 20.10.2026.

## Die Nacht stand im Stundenbericht einen Tag zu früh (26.10.2026)

**Symptom.** Die Gegenprobe aus `0137` (`mart.umsatz_stunde_sparte_pruefung`) meldete nach dem
Backfill 75.950 Zeilen `weicht ab` gegen 186.042 `ok`, im letzten Monat 35 %. Fast nur Abweichungen
in Höhe der Umsätze nach Mitternacht, gehäuft an Freitagen und Samstagen, mit wechselndem
Vorzeichen. Über einen Monat fast null.

**Ursache.** Der Lader zog die Stunden 0–7 jeder Antwort auf den Vortag. Die Antwort für den Tag D
ist aber schon der Geschäftstag D (08:00–07:59), die Stunden 0–7 sind sein Ende. Die Tagesgrenze
war damit zweimal eingerechnet. Das betraf nicht nur die neue Spartentabelle, sondern seit dem
ersten Abruf auch `core.zeitzonenbericht_stunde` (10,9 Mio. Zeilen): von 16.309 Betrieb-Tagen 2026
trafen 8.254 den Umsatzbericht, mit der Nacht am richtigen Tag alle 16.309. Die Regel stand als
„gehören zum Vortag" in sechs Dokumenten, in zwei Tests und im Tabellenkommentar. Die Tests
prüften die Regel, nicht das Ergebnis gegen eine zweite Quelle.

**Warum es keiner sah.** Jede frühere Prüfung lief über Wochen oder Monate; dort gleicht sich eine
verschobene Nacht fast aus. Die Messung `d5` vom 23.10.2026 verglich eine Woche (44 von 44 Treffer)
und konnte es deshalb nicht sehen.

**Was es künftig verhindert.**
* `0138` verschiebt die Stunden 0–7 beider Tabellen um einen Tag nach vorn und bricht ab, wenn
  danach nicht mindestens 99 % der Betrieb-Tage 2026 den Umsatzbericht treffen. Der Lader schreibt
  den abgefragten Tag unverändert; `geschaeftstagFuerStunde()` ist entfernt.
* Der Test in `transform.test.ts` prüft, dass alle 24 Stunden auf dem abgefragten Tag landen, der
  e2e-Test, dass kein Vortag entsteht.
* Die Prüfzeile „Stunde x Sparte: Tag weicht vom Umsatzbericht ab" misst tageweise und steht ab
  jetzt auf 0. Eine Gegenprobe gegen eine zweite Quelle muss in der **kleinsten** Körnung messen,
  die die Daten haben — über eine Woche summiert verschwinden Verschiebungen.

## `DROP … CASCADE` löscht auch, was zwei Ebenen höher steht (28.10.2026, vor dem Deploy)

**Symptom.** Die erste Fassung von `0141` legte `mart.betriebsbericht_ladestand_basis` neu an
und stellte die beiden direkt abhängigen Sichten wieder her. Danach fehlten
`mart.luecke_monat` und `mart.pruefung_uebersicht`, ohne Fehlermeldung und ohne Warnung. Die
Migration lief durch.

**Ursache.** `DROP MATERIALIZED VIEW … CASCADE` nimmt die ganze Kette mit. Die Abhängigkeit
war aber nur eine Ebene tief erhoben (`pg_depend` direkt), nicht rekursiv.

**Aufgefallen** am Klon, weil die Metabase-Karte `dq_pruefung` scheiterte
(`bun test metabase` gegen den Klon).

**Was es heute verhindert.** `0141` erhebt die Abhängigen rekursiv, wie `0129`. Die erwartete
Liste ist eine harte Prüfung in beide Richtungen: Unbekanntes oder Fehlendes bricht ab.
Eigentümer, Rechte, Kommentare und Indizes werden mitgenommen, und ein Vorher-Nachher-Vergleich
aller Relationen gehört zur Abnahme. **Wer eine materialisierte Sicht neu anlegt: rekursiv
erheben, nie nur `pg_depend` eine Ebene.**

## Eine Grenze aus den Daten, die von den eigenen Daten verschoben wird (28.10.2026, vor dem Deploy)

**Symptom.** Im Durchstich-Test stand der gerade aus dem Kassenblatt geladene August in
`mart.kassenblatt_stand` auf „vor Historie".

**Ursache.** Die Grenze war der erste Tag mit `quelle = 'umsatzbericht'`. Jeder mit
Kassenblatt-Werten überschriebene Monat zog sie nach vorn. In Produktion wäre das nicht
aufgefallen (andere Betriebe halten die Grenze bei 2018), bei einem neuen Bestand schon.

**Was es heute verhindert.** Die Grenze ist der erste Tag über alle Quellen. Kassenblatt-Zeilen
entstehen nur ab dieser Grenze und können sie nicht verschieben. Der Durchstich-Test prüft genau
diesen Fall.

## Ein Status, der an „hat Umsatz" hängt, und Sichten, die aus dem Status auf die Kasse schließen (28.10.2026, vor dem Deploy)

**Symptom.** Am Klon mit 70 simulierten Kassenblatt-Tagen für Enchilada Bremen meldete
`mart.datenstand` den Betrieb als „keine Artikeldaten", `mart.gaeste_abdeckung` führte ihn mit
70 Umsatztagen und 0,0 % Gästen, und die Prüfzeile „Betriebsberichte: Betrieb-Tage mit Umsatz
ohne Bericht" stand auf 60 geprüft bei 0 auffällig. Keine der drei Zahlen war falsch
gerechnet, alle drei waren falsch gemeint.

**Ursache.** `mart.betrieb_status` leitet `operativ` aus „Umsatz in den letzten 60 Tagen" ab;
`fremdkasse` (`0125`) gibt es nur **ohne** Umsatz. Mit Kassenblatt-Zeilen hat der Betrieb
Umsatz, wird `operativ`, und drei Sichten schließen aus `operativ` + Umsatztag, dass LINAs
Kasse lief — und erwarten Artikel, Gäste und Betriebsberichte, die es dort nie geben kann. Die
erste Fassung von `0141` hatte vier solche Sichten gefunden und diese drei übersehen, weil sie
nur die Sichten durchgesehen hatte, die `umsatzbericht_tag` **direkt** lesen und
Betriebsberichte meinen. `gaeste_abdeckung` meint Gäste, `datenstand` meint den Status.

**Aufgefallen** erst beim Nachstellen am Klon: Kassenblatt-Zeilen für einen Betrieb einspielen
und **jede** Sicht mit diesem Betrieb vorher/nachher lesen — nicht nur die, die man geändert
hat. Ein `grep` nach `umsatzbericht_tag` findet die Sichten, die aus dem **Status** auf die
Kasse schließen, nicht.

**Was es heute verhindert.** `0141` filtert auch `mart.gaeste_abdeckung` und den Nenner der
Prüfzeile auf `quelle = 'umsatzbericht'`, und `mart.datenstand` hat den Befund `Kassenblatt`
samt Spalte `umsatz_quelle`. **Wer eine Sicht baut, die aus `status = 'operativ'` ableitet,
was ein Betrieb liefern müsste, liest `umsatz_quelle` dazu**; `operativ` heißt seit `0141`
„macht Umsatz", nicht mehr „kassiert über LINA".

## Eine Parser-Invariante, die eine Datenannahme war (28.10.2026, Lauf 182)

**Symptom.** Im ersten Produktionslauf von `0141` scheiterten vier der sechs
`la:tagesumsatz`-Posten mit `ParseFehler`, sichtbar in `mart.import_naechste` und als
`zustand = 'Fehler'` in `mart.import_bericht`. Drei: „Gesamt 13.130,23 ist nicht die Summe
der Gruppen (13.050,40)" — an je einem Tag, Differenzen 79,83, 50,01 und 100,00 EUR. Einer:
„keine Tageszeilen für Oktober 2026". Nur Bremen und KUZ Mainz kamen durch.

**Ursache.** Der Parser hatte „Gesamt = Summe der Umsatzgruppen" je Tag als Wache gegen eine
verrutschte Spalte eingebaut. Die Gleichung galt an zwei Betrieben und drei Monaten aus dem
Browser, und sie war plausibel. Sie ist aber keine Eigenschaft der Tabelle, sondern eine der
Daten: LINAs Gesamt kann einen Betrag führen, den keine angezeigte Gruppe trägt (vermutlich
eine inaktive oder ausgeblendete Umsatzgruppe). Und ein Betrieb ohne Kassenblatt bekommt eine
Tabelle ohne Zeilen, kein HTTP 500.

**Was es heute verhindert.** Die Abweichung wird als `abweichende_tage` zurückgegeben, der
Lader loggt sie, `netto` bleibt das Gesamt. Die Tabelle ohne Tage ist ein leerer Monat,
solange die Monatszeile keinen Umsatz nennt. Was als Wache bleibt: Kopfzeile „Gesamt" an erster
Stelle, jede Zelle eine Zahl, Summe der Tage = Monatszeile. **Eine Invariante, die man an drei
Beispielen gesehen hat, ist eine Beobachtung.** Wer sie zur Abbruchbedingung macht, braucht
eine Begründung aus der Struktur der Seite, nicht aus den Zahlen darin.

## Ein Katalogabzug mit null Bytes ging nach `main` (29.10.2026)

**Symptom.** Commit `93cb4f1` „MCP: Katalogabzug nach 0141 aus der Produktion" enthielt
`mcp/test/katalog.json` mit **0 Bytes** — 8.097 Zeilen gelöscht. Im Terminal stand davor
`connect ECONNREFUSED 127.0.0.1:55432`, und trotzdem lief `git commit && git push` durch.

**Ursache.** Zwei Dinge zusammen. Erstens die Befehlsfolge: `ssh -N -L … &` im Hintergrund,
unmittelbar danach `bun run katalog:abzug` — der Tunnel lauschte noch nicht, als der Export
verbinden wollte. Zweitens das npm-Skript `bun run src/katalog_export.ts > test/katalog.json`:
**die Shell öffnet und leert die Zieldatei, bevor das Skript startet.** Der Fehler des Skripts
ändert daran nichts; die Datei ist dann leer, `git add` nimmt sie, und der Commit sieht wie ein
Abzug aus. Weil `&&` nur die Befehle in derselben Zeile verkettet, stoppte der Fehlschlag des
Abzugs den Commit in der nächsten Zeile nicht.

**Folgen.** Der laufende MCP-Server liest den Katalog aus der Datenbank, nicht aus der Datei
(`src/katalog_nachladen.ts`); der Deploy war deshalb harmlos. Die Datei brauchen die Tests
(`gesundheit.test.ts`, `katalog_nachladen.test.ts`, die Fallenfragen) — sie wären beim nächsten
`bun test` mit einem Parse-Fehler gescheitert, ohne dass jemand die Ursache in `93cb4f1`
gesucht hätte.

**Was es heute verhindert.** Das Skript schreibt nach `test/katalog.json.neu` und ersetzt die
Datei erst nach erfolgreichem Export; scheitert er, bleibt der alte Stand und die Hilfsdatei
wird entfernt. `mcp/README.md` nennt die Tunnelprüfung (`nc -z 127.0.0.1 55432`) vor dem
Abzug. Was bleibt: **ein Abzug, der nach `main` geht, wird vorher angesehen** —
`git diff --stat` mit „8.097 Deletionen" an einer Datei, die wachsen sollte, ist die Zahl, die
den Fehler verraten hätte.

## Dreizehn Karten liefen in Metabase und scheiterten im Chat (04.11.2026)

**Symptom.** Im MCP-Zugriffsprotokoll stand am 01.11.2026 `bericht:yx_datenstand` mit
„permission denied for schema core". In Metabase lief dieselbe Karte fehlerfrei.

**Ursache.** Der MCP-Zugang führt jede Metabase-Karte als Bericht aus, aber als `mcp_leser` — und
der sieht nur `mart`, `manual` und `ampel`. Metabase liest mit voller Leserolle, also fiel eine Karte
auf `core` oder `sync` dort nie auf. Ein Durchgang über alle 328 Karten mit SQL fand 13 davon:
`yx_datenstand`, `bw_anteil_schlecht`, `bw_portalvergleich`, `pf_stillgelegt`, `im_naechste`,
`im_yext`, `imf_faelle` und die sechs Karten der Artikelaktion (`aa_*`). Die Artikelaktion las
`core` mit Absicht (Tempo, siehe `metabase/karten-artikelaktion.ts`) — die Folge für den Chat hatte
niemand bedacht. Im Protokoll stand nur der eine Fehlschlag; die übrigen Karten hatte im Chat noch
niemand aufgerufen.

**Was es künftig verhindert.**
* `0146` legt schlanke `mart`-Sichten an (reine Projektionen, damit die Filter der Karten bis auf
  die Tabelle durchgehen) und stellt die 13 Karten darauf um. Gemessen in Produktion: Artikelaktion
  `aa_kopf` 1,2 s und `aa_betrieb` 2,0 s, vorher wie nachher, Ergebnis zeilengleich.
* `metabase/karten_schema.test.ts` prüft ohne Datenbank, dass keine Karte ein Schema außerhalb von
  `mart`, `manual`, `ampel` liest. Er läuft in jedem `bun test`.

## Lückenmonate im Kassenumsatz blieben stehen, obwohl die Ladenakte den richtigen Wert kannte (04.11.2026)

**Symptom.** `mart.kassenblatt_stand` führte 657 abgeschlossene Monate als `abweichung`: LINAs
Konzernbericht und die Monatsübersicht der Ladenakte („Die letzten Jahre") trafen sich nicht. Gegen
die BWA (Umsatz, 628 Monate mit gebuchter BWA) traf die Monatsübersicht in 425 Fällen auf 1 %, der
Konzernbericht in 29. Unsere Zahlen waren also die falschen — Enchilada Münster Februar 2026 mit
80.708 statt 122.662 EUR, die Lochtage vom 20.–22.07.2026 bei rund 40 Betrieben.

**Ursache.** `0141` hatte entschieden, dass Kassenblatt und Kasse sich nicht mischen: das Kassenblatt
durfte nur Tage füllen, an denen LINA 0,00 meldet. Fehlte bei uns ein Teil eines Tages, oder kam ein
Lochtag nie nach, blieb der Monat zu niedrig — sichtbar in der Prüfsicht, aber ohne Weg zur Korrektur.

**Was es künftig verhindert (`0147`).** Neuer Zustand `luecke`: LINA-Kasse unter der Monatsübersicht
bei einem Betrieb, der sie sonst trifft (`lina_quote` ≥ 0,75). Der Importer holt dann „Die letzten
Tage" mit `ergaenzen` und hebt jeden Tag an, an dem das Kassenblatt mehr führt — nie nach unten, und
nur, wenn die Tage des Kassenblatts selbst den Monatswert treffen. Danach `ergaenzt`. Gemessen: 188 Monate bei
61 Betrieben, 2,26 Mio. EUR. Zwölf Betriebe mit zu niedriger Quote (402 Monate, 19,2 Mio. EUR)
bleiben `abweichung`: dort zählt die Ladenakte vermutlich mehr als den einen LINA-Betrieb, und
Anheben zählte doppelt (`offene-punkte.md`).

## Ein Platzhalter im Kommentar brach einen Bericht im Chat (06.11.2026)

**Symptom.** `bericht:dd_betrieb_verlauf` (Betrieb — Umsatz je Tag) scheiterte im MCP-Zugang bei
jedem Aufruf mit Zeitraum: „bind message supplies 5 parameters, but prepared statement "" requires
3". Im Zugriffsprotokoll dreimal, bei drei Nutzern (24.09., 21.10., 28.10.2026). In Metabase lief die
Karte fehlerfrei. Gefunden bei einer Auswertung der MCP-Nutzung über `mcp.zugriff`.

**Ursache.** Der Kommentar der Karte erklärt einen alten Fehler und zitiert dabei `{{zeitraum}}`.
`uebersetzen()` (`mcp/src/berichte.ts`) ersetzte Platzhalter auch in Kommentaren: zwei Werte mehr in
der Parameterliste, deren `$4`/`$5` im auskommentierten Rest der Zeile standen. Postgres zählt
übergebene Werte gegen Platzhalter und lehnt ab. Der Test „ergibt gültiges SQL" sah nichts — ein
Kommentar ist gültiges SQL. Und der Test „Feldfilter ohne Wert wird zu true" war **nur wegen dieses
Fehlers grün**: er griff die erste Karte mit Feldfilter, und deren einziges `{{zeitraum}}` außerhalb
eines optionalen Blocks stand im Kommentar.

**Was es künftig verhindert.**
* `kommentareEntfernen()` entfernt `--`- und `/* */`-Kommentare (geschachtelt, Zeichenketten und
  Bezeichner unberührt), bevor Platzhalter ersetzt werden. Damit darf ein Kartenkommentar Platzhalter
  zitieren.
* `mcp/test/berichte.test.ts` prüft je Karte, ohne und mit Werten, dass der höchste `$n` genau der
  Zahl der Werte entspricht. Nachgemessen am 06.11.2026: vorher wich nur `dd_betrieb_verlauf` ab (1 von
  328 Karten), nachher keine.
* Der Feldfilter-Test nutzt eine abgeleitete Karte, weil heute keine Karte ihren Feldfilter außerhalb
  eines optionalen Blocks führt.

## Jeder MCP-Nutzer konnte das Zugriffsprotokoll aller Nutzer lesen (06.11.2026)

**Symptom.** Gefunden bei der Frage, ob Nutzer über ihren Chat die Nutzungsauswertung sehen
können: Ja. `mcp_leser`, die Rolle, unter der das SQL der Nutzer läuft, hatte SELECT auf
`mcp.zugriff`, und der Prüfer ließ das Schema `mcp` zu. Alle 16 Konten stehen auf `fragen`. Ein
`SELECT anzeige, zeitpunkt, sql FROM mcp.zugriff` lieferte jedem die Namen, Uhrzeiten und Abfragen
aller Kollegen. Ebenfalls für jeden lesbar: `mart.mcp_nutzung` (Aufrufe und Zahl der Nutzer je
Tag), `mart.mcp_wiederholte_fragen` (Beispiel-SQL anderer), `mart.mcp_anmeldung`
(Anmeldeversuche). Benutzt hat das laut Protokoll bis dahin niemand außer Eugene (acht Abfragen,
zuletzt 26.10.).

**Ursache.** `0105` hat die Rechte der Leserolle in `mcp` „namentlich vergeben" und dabei
`mcp.zugriff` mit auf die SELECT-Liste gesetzt, `0110` hat die Liste wiederholt. Der Plan sah nur
das Schreiben vor (`plan-skybridge.md`: „das Einzige, was geschrieben wird"), der Server selbst las
nie — nur `RETURNING zugriff_id` brauchte eine Spalte. Der Prüfer führte eine **Sperrliste** der
Anmeldetabellen, und `mcp.zugriff` stand nicht darauf. `mart.mcp_rechte_pruefung` erwartete für
`mcp.zugriff` ausdrücklich `nur_leser`, prüfte also das Falsche. Und eine fortlaufende
`protokoll_id` ging in jeder Antwort an den Client: auch die verrät die Zahl aller Aufrufe.

**Was es künftig verhindert (`0148`).**
* Das Protokoll gehört der Verwaltungsrolle `mcp_anmeldung`: sie schreibt es (`protokollieren()`)
  und liest es. `mcp_leser` hat **kein** Recht mehr darauf, auch nicht auf die Sequenz. Ein
  INSERT-Recht hätte nicht gereicht: `RETURNING` braucht SELECT, und mit USAGE auf der Sequenz
  liefert `currval()` auf einer geteilten Poolverbindung die Nummer des letzten fremden Eintrags.
* Der Client bekommt einen zufälligen `beleg` statt `zugriff_id`.
* Die drei `mart.mcp_*`-Sichten liegen jetzt in `mcp` (`mcp.nutzung_tag`,
  `mcp.wiederholte_fragen`, `mcp.anmeldung_tag`). In `mart` hätte sie jedes künftige
  `GRANT SELECT ON ALL TABLES IN SCHEMA mart` wieder geöffnet, und `mcp.achsen_ableiten()` hätte
  sie wieder in den Katalog getragen.
* Der Prüfer führt für `mcp` eine **Positivliste** (`MCP_KATALOG` in `mcp/src/pruefen.ts`): eine
  neue Tabelle dort ist gesperrt, bis jemand sie freigibt.
* `mart.mcp_rechte_pruefung` prüft alle betroffenen Objekte mit `has_any_column_privilege` (ein
  Spaltenrecht reicht für `count(*)`) und die Sequenz. `/status` des MCP-Servers steht auf 503,
  sobald dort eine Zeile steht.
* `mcp/test/nutzung.test.ts` schlägt fehl, wenn eine Migration ab `0148` der Leserolle eines der
  Objekte wieder gibt — der Weg, auf dem `0110` den Fehler wiederholt hat.
* Wer die Nutzung sehen darf, steht in `mcp.nutzer.darf_nutzung` (Eugene und Daniel); nur diese
  Konten bekommen das Werkzeug `nutzung_auswerten`.

## `letzter_login` sah aus wie „zuletzt aktiv" und war es nicht (06.11.2026)

**Symptom.** In `bun run nutzer liste` stand `letzter_login` bei allen 15 genutzten Konten vor dem
31.10.2026 (Daniel Gantenberg: 19.10.), obwohl laut `mcp.zugriff` alle bis zum 05.11. Abfragen
gestellt hatten. Wer die Liste las, um zu entscheiden, wer den Zugang noch braucht, hätte aktive
Konten für ruhend gehalten — und ein nie benutztes Konto (Stefan Hackl, 0 Aufrufe) nicht von einem
benutzten unterscheiden können, sobald es sich einmal angemeldet hätte.

**Ursache.** Die Spalte schreibt nur die Passwortanmeldung (`src/anmeldung/speicher.ts`). Ein
verbundener Client frischt danach bis zu 30 Tage seinen Token auf, ohne sich anzumelden. Die
Aktivität steht nur im Zugriffsprotokoll.

**Was es künftig verhindert (`0148`).** `mcp.nutzer_aktivitaet` verdichtet das Protokoll je Konto
(`zuletzt_aktiv`, Aufrufe und aktive Tage der letzten 30 Tage), lesbar nur für `mcp_anmeldung`.
`nutzer liste` zeigt `zuletzt_aktiv` vor `letzter_login`, und der Spaltenkommentar sagt, was
`letzter_login` misst.

## `uebernehmen.ts` brach an einem Layout ab, das Absicht war (09.11.2026)

**Symptom.** `bun run metabase/uebernehmen.ts` endete mit `db_management: Kachel mg_umsatz ist
zu niedrig (hoehe=2, noetig fuer scalar: 4)`, bevor es sich anmeldete. Nichts wurde übertragen —
weder die sechs neuen Personal-Karten aus `0149` noch irgendeine Änderung seit dem 27.10.2026.
Dreizehn Tage lang war die Übernahme blockiert, und niemand hat es gemerkt, weil niemand sie in der
Zeit gestartet hat.

**Ursache.** Am 27.10.2026 wurde das Management-Layout aus der Oberfläche abgelesen und mit zehn
Höhen **unter** der Mindesthöhe aus `layout.ts` eingetragen — ausdrücklich so gewollt, der Kommentar
in `dashboards.ts` und an `Teil.hoehe` sagt es. Die Höhenprüfung in `uebernehmen.ts` (seit Juli) kannte
diese Ausnahme nicht und warf. Zwei Stellen beschrieben dieselbe Regel gegensätzlich, und kein Test
führt die Layoutprüfung aus: `karten.test.ts` prüft Karten, nicht Dashboards.

**Was es künftig verhindert.** Die Mindesthöhe wird gemeldet, nicht erzwungen (`console.warn` je
Kachel). Eine gerechnete Höhe liegt durch `auslegen()` nie darunter; unterschreiten kann sie nur ein
von Hand gesetztes `hoehe`, und das ist seit dem 27.10. die dokumentierte Form, ein abgelesenes
Live-Layout festzuhalten. Überlappung und Rasterbreite werfen weiterhin — das sind Fehler, keine
Entscheidungen. Offen bleibt, dass die Layoutprüfung nur im Übernahmelauf läuft; wer das Layout
ändert, startet ihn — oder bemerkt den Fehler erst, wenn jemand anderes ihn startet.

## Eine Prüfzeile, die eine Erwartung maß, die die Quelle nicht erfüllen kann (09.11.2026, Lauf 195)

**Symptom.** Nach dem ersten echten TPAPI-Lauf stand „Personal je Stunde: Tageskosten weichen von
LINAs Quote ab (60 Tage)" in `mart.pruefung_uebersicht` auf **852 von 949**, und
`mart.personal_stunde_pruefung.befund_stunden` sagte für 1.445 von 2.000 Tagen `weicht ab`. Die
Karte `im_personal_pruefung` war mit 500 Zeilen voll. Gelesen als Fehler hätte das die Nachtprobe
(Stunden 0–7 am falschen Tag?) bejaht und eine KORREKTUR ausgelöst, die falsch gewesen wäre.

**Ursache.** LINAs `eff` je Stunde ist die **Kopfzahl** der eingeplanten Personen, keine
Personenstunde: `personen` ist in allen 36.586 Stunden ganzzahlig, wer eine Viertelstunde da ist,
zählt 1. Die Summe über den Tag liegt damit im Median 26 % über `Umsatz / eff_gesamt` aus dem
Personalkostenbericht, je Betrieb zwischen +7 und +57 %, und die Monatskosten ebenso (+27 %). Die
Probe hatte eine 5-%-Toleranz für eine Größe, die systematisch ein Viertel daneben liegt. Die
eigentliche Nachtfrage ist mit einem anderen Maß beantwortet: die Nacht dem Folgetag zugeschlagen
passt **schlechter** (Korrelation 0,918 gegen 0,925) — die Zuordnung stimmt.

**Was es künftig verhindert (`0150`).** Die Prüfzeile ist durch eine ersetzt, die auf null gehen
kann („Schluessel ohne Schichten trotz Umsatz"); die Messsicht bleibt, ihr Kommentar nennt den
Normalfall `weicht ab` und den Faktor je Betrieb als das, was zu lesen ist. Spaltenkommentare
(`personen`, `personenstunden`) und die Fallstricke `personal_kopfzahl_*` sagen „Obergrenze" im
Katalog, die Karte zeigt Faktor und Spanne je Betrieb. Die Lehre steht schon in `0071`: eine
Kachel, die nie auf null geht, liest niemand mehr — hier kam sie als Erwartung in einen Plan, der
die Quelle noch nicht gesehen hatte. Ein Plan, der vor der ersten Messung Toleranzen festlegt,
braucht nach der ersten Messung einen Termin.

## Ein Schlüssel ohne Schichten stand auf „ok" (09.11.2026, Lauf 195)

**Symptom.** `mart.tpapi_zugang` meldete Enchilada Rosenheim und Wilma Wunder Bochum als `ok`.
Rosenheim hatte an 64 geholten Tagen keine einzige Schicht, 54 davon mit Umsatz; Bochum seit dem
25.09.2026 keine mehr (49 Umsatztage). In jeder Besetzungskarte fehlten beide stillschweigend, und
nichts sagte, dass dort etwas fehlt — die Zugangssicht prüfte nur, ob LINA antwortet.

**Ursache.** Der Befund hing an HTTP 200 innerhalb von 48 Stunden. Eine leere Antwort ist eine
Antwort. Dieselbe Signatur wie am 12.08.2026 (Belegarchiv „269 von 269 ok, null Belege"): die
Quelle wird gefragt, liefert nichts, und der Lauf ist zufrieden.

**Was es künftig verhindert (`0150`).** `mart.tpapi_zugang` zählt je Betrieb die Umsatz- und die
Schichttage der letzten 14 Tage (`tage_mit_umsatz_14`, `tage_mit_schichten_14`,
`letzter_tag_mit_schichten`); mindestens sieben Umsatztage ohne eine Schicht ergeben den Befund
`Schluessel ohne Schichten`, dazu die Prüfzeile. Wer keinen Umsatz hat (Aposto Wuppertal GmbH, Park
Cafe München), bleibt `ok` — dort ist nichts zu erwarten. Was die beiden Betriebe tun sollen, ist
eine Frage an Daniel (`offene-punkte.md`), keine an den Importer.

## `mcp.rechte_auffrischen()` gab der Leserolle das Zugriffsprotokoll zurück (12.11.2026)

**Symptom.** Beim Bau von `0153` stand `mart.mcp_rechte_pruefung` auf einem Klon nach `0152` auf
zwei Zeilen: `mcp.zugriff` und `mcp.zugriff_zugriff_id_seq`, beide mit `leser_darf = true`. In
Produktion am 12.11.2026 **nachgemessen: dieselben zwei Zeilen**. Das ist genau der Zustand, den
`0148` am 06.11.2026 beseitigt hatte (Fehler „Jeder MCP-Nutzer konnte das Zugriffsprotokoll aller
Nutzer lesen"): `mcp_leser`, die Rolle, unter der das SQL der Nutzer läuft, durfte das Protokoll
wieder lesen und die Sequenz wieder benutzen. In Produktion vermutlich seit dem 09.11.2026 (Deploy von `0149`/`0150`) — abgeleitet aus dem Deploy-Datum, nicht nachgemessen; nachgemessen ist der Zustand am 12.11.2026.

**Ursache.** Der Funktionsrumpf von `mcp.rechte_auffrischen()` stammt aus `0110` und vergibt
`SELECT` und `INSERT` auf `mcp.zugriff` samt Sequenz. `0148` hat die Rechte **entzogen**, den Rumpf
aber **nicht geändert**. `0149`, `0150` und `0151` rufen die Funktion am Ende auf (Pflicht seit
`0110`, damit neue `mart`-Sichten lesbar werden) — und jeder Aufruf vergab das Entzogene neu. Zwei
Migrationen, die dasselbe Recht gegensätzlich setzen, über eine Funktion, die in einer dritten
steht und die niemand beim Entziehen als Quelle des Rechts betrachtet hat.

**Was die zweite Sperre gehalten hat.** Der Prüfer (`mcp/src/pruefen.ts`, Sperre
`verwaltungsdaten`, Positivliste `MCP_KATALOG`) lehnt Abfragen auf `mcp.zugriff` weiterhin ab. Die
Abfrage über den Server wäre also gescheitert; offen war das **Datenbankrecht**, die erste der zwei
Sperren, nicht die zweite. Ob jemand es ausgenutzt hat, ist nicht nachgesehen.

**Warum es nicht auffiel.** `mcp/test/nutzung.test.ts` prüft den **Text der Migrationen** ab `0148`
auf ein `GRANT` an die Leserolle — der Rumpf der Funktion steht in `0110`, davor, und die
aufrufenden Migrationen enthalten kein `GRANT`. Der Test konnte nicht anschlagen. Die Prüfsicht
`mart.mcp_rechte_pruefung` hätte es gezeigt, und der MCP-Server meldet bei einer Zeile dort `/status`
503 — **ob jemand am 09.11. oder danach `/status` gelesen hat und ob er auf 503 stand, ist nicht
nachgeprüft.** Dieselbe Lehre wie Regel 10: eine Wache, die niemand liest, wacht nicht.

**Was es künftig verhindert (`0153`).**
* `0153` schreibt den Rumpf **neu**: im Schema `mcp` wird erst alles entzogen und dann namentlich
  nur der Katalog vergeben (`mcp.sicht`, `achse`, `sicht_achse`, `kennzahl`, `fallstrick`,
  `sicht_katalog`, `koernung_fehlend`, `einrichtung_offen`, `sicht_gesundheit`), das Protokoll
  nicht. Danach entzieht die Migration `mcp.zugriff`, die Sequenz und die Nutzungssichten
  ausdrücklich noch einmal — auf jeder Datenbank, auf der `0149` bis `0151` es schon vergeben haben.
* Die Migration **bricht ab**, wenn `mart.mcp_rechte_pruefung` danach nicht leer ist, und prüft als
  `mcp_leser`, dass `SELECT * FROM mcp.zugriff` scheitert. Kann der Migrationsnutzer nicht entziehen
  (`insufficient_privilege`), steht `mcp_nutzung_rechte` in `mcp.einrichtung_offen` mit der
  Anweisung, die Blöcke als Administrator auszuführen.
* `mcp/test/nutzung.test.ts` prüft jetzt den **letzten** Rumpf von `mcp.rechte_auffrischen()` über
  alle Migrationen: kein `GRANT` auf `mcp.zugriff` oder `zugriff_zugriff_id_seq`.
* Wer die Funktion je wieder ändert, ändert sie vollständig: ein Entzug in einer Migration hält nur,
  solange keine Funktion die Rechte neu setzt. **Rechte, die eine Funktion vergibt, werden dort
  entzogen, wo die Funktion steht** — nicht in einer späteren Migration daneben.

**Nicht belegt.** Dass in Produktion zwischen dem 09.11. und dem Einspielen von `0153` jemand das
Protokoll gelesen hat, ist weder behauptet noch ausgeschlossen. `0153` ist zur Stunde nicht
committet und nicht angewendet; bis dahin steht die Lücke offen (`docs/offene-punkte.md`).

## Ein Seitendurchgang in FoodNotify hat einen GET mit Wirkung ausgelöst (18.11.2026)

**Symptom.** Beim Durchgang durch die neue FoodNotify-Oberfläche (Konto Wilma Wunder, nur Öffnen, nichts angeklickt;
`docs/payloads/foodnotify-2026-11/menue-durchgang-2026-11-18.md`) stand in der Abrufliste der Seite `/brew/erp/7984`
der Aufruf `GET /api/erp/last-used/7984` — einer der 14 GETs, die etwas verändern. Folge: Das Konto führt seitdem den
Betrieb mit `erpId` 7984 statt 11035 als zuletzt benutzten. Sonst keine Änderung; dieselbe Wirkung wie ein Klick
eines Benutzers auf den Betrieb. Kein Fehler, keine Warnung — sichtbar nur in der mitgeschriebenen Abrufliste.

**Ursache.** Die Sicherheitsliste (`docs/payloads/foodnotify-2026-11/messliste-token.md` §4) sperrte die 14 Pfade
für **direkte** Aufrufe, in Messschleifen und Proben. Ein Seitendurchgang ruft keine Pfade, er öffnet Seiten — und
die Seite `/erp/{erpId}` setzt den GET beim Laden selbst ab. Die Liste war richtig, aber für die falsche Art Werkzeug
geschrieben. Dass die Oberfläche Wirkung per GET auslöst, stand dort sogar („Der Name ist bei FoodNotify kein Hinweis
auf die Methode"); nicht bedacht war, dass sie es ungefragt beim Öffnen tut.

**Was es künftig verhindert.**
* Die Route `/erp/{erpId}` **ohne Unterseite** wird nie automatisch geöffnet. Die Unterseiten (`/erp/{erpId}/order`
  usw.) lösen den Aufruf laut Durchgang nicht aus; `/erp` leitet auf `/erp/{zuletzt benutzt}/…` weiter, und
  `/dashboard` zeigt `erp/last-used/{erpId}` beim ersten Laden ebenfalls in der Abrufliste.
* **Vor jedem Seitendurchgang werden die Seiten gegen die Sicherheitsliste geprüft**, nicht nur die direkten
  Aufrufe: welche Abrufe eine Seite beim Öffnen auslöst, steht für 68 Seiten im Menü-Durchgang; für ungeöffnete Seiten
  aus `intern/brew-routen.csv` und den Chunks der Route.
* Nachgetragen in der Sicherheitsliste selbst (`messliste-token.md` §4, `docs/foodnotify-api-inventar-intern-2026-11.md`
  §6) und in `docs/entscheidungen.md` (18.11.2026).

**Nicht belegt.** Mit welcher ID `/dashboard` den Aufruf beim ersten Laden abgesetzt hat (vermutlich mit dem damals
gemerkten Betrieb, dann ohne Wirkung) — die Abrufliste nennt die ID nicht. Ob FoodNotify den gemerkten Betrieb
irgendwo auswertet außer als Startseite der Warenwirtschaft, ist nicht bekannt.

## Ein 404 von FoodNotify hätte ausgesehen wie die Löschung aller Rezepte (18.11.2026)

**Symptom.** Keins — der Fehler ist nie eingetreten, er war angelegt. Gefunden bei der Durchsicht
(offene-punkte 18.11.2026, Punkt 16), nachdem die Messung vom selben Tag gezeigt hatte, dass FoodNotifys
neue Code-Generation einen fehlenden Pflichtparameter mit **HTTP 404** und „Dieser Wert sollte nicht leer
sein." beantwortet, nicht mit 400/422 (`foodnotify-interna-aus-fehlermeldungen.md` §4; gemessen an
sieben Pfaden, `payloads/foodnotify-2026-11/fehlermeldungen-2026-11-18.csv`). Hätte FoodNotify an
`/api/recipes/{id}`, `…/ingredients` oder `…/meta` einen Pflichtparameter eingeführt, wäre jeder
Einzelabruf als `nicht_gefunden` geschlossen worden, jedes Rezept hätte `core.rezept.fehlt_seit`
bekommen, und der Posten zählte bewusst **nicht** als Fehler. Lauf `ok`, keine Notbremse, nur
`mart.rezept_stand.nicht_gefunden` wäre gewachsen — als stünden die Rezepte nicht mehr in FoodNotify.

**Ursache.** Zwei Stellen zusammen:
* `src/foodnotify/client.ts` verbuchte jede Nicht-2xx-Antwort als `fehler: 'HTTP ${status}'` — der
  Antworttext wurde zwar gelesen, aber verworfen. Damit war ausgerechnet der Text weg, der ein
  Validierungs-404 von einem echten „gibt es nicht" unterscheidet. Das betraf jeden FoodNotify-Fehler:
  auch beim 500 auf `/change` (`NonUniqueResultException`) stand in `letzter_fehler` nur „HTTP 500".
* `src/sync/worker.ts` (und gleichlautend `src/rezepte_praxis.ts`) machte aus **jedem** 404 auf die drei
  Rezept-Einzelabrufe `nicht_gefunden` (0132, Review 15.10.2026) — richtig gedacht gegen die dreifache
  Wiederbelebung gelöschter Rezepte, aber unter der Annahme „404 heißt Datensatz fehlt".

Andere `fn:*`-Einträge waren nicht betroffen: dort führt ein 404 (`wiederholbar: false`) zu `aufgegeben`
und steht in `mart.posten_aufgegeben` — sichtbar, nur ohne Text. Ein Hüllenfehler mit HTTP 200
(`{errors:['object not found'], code:404, isError:true}`) ging schon immer diesen Weg.

**Was es künftig verhindert.**
* `fehlerAusAntwort()` (`src/foodnotify/huelle.ts`) liest aus jeder Nicht-2xx-Antwort eine Meldung
  (`title`, `message`, `detail`, `errors`, `violations`; sonst der Rohtext ohne Tags, höchstens 300
  Zeichen) und erkennt den **Anfragefehler**: `validierung` bei „Dieser Wert sollte…", „Diese
  Zeichenkette ist zu kurz", „Diese Sammlung sollte…" (gemessen), bei Symfonys englischen Fassungen und
  einem Schlüssel `violations` (nicht gemessen); `route` bei „No route found for" (gemessen nur mit 405).
* Der Client schreibt `HTTP 404 (Validierung: die Anfrage stimmt nicht, kein fehlender Datensatz) — Dieser
  Wert sollte nicht leer sein.` und setzt `anfrageFehler` am Ergebnis. Das Präfix „HTTP NNN" bleibt, ein
  leerer Fehlerkörper ergibt weiter genau „HTTP 500" (`nachfuellen.ts` und `0135` suchen
  `LIKE 'HTTP 500%'`). Die HTML-Bestellansicht bleibt ohne Textauszug.
* `alsNichtGefundenVerbuchen()` (`src/foodnotify/endpunkte.ts`) ist die eine Regel für Worker und
  Praxislauf: nur 404 **ohne** Anfragefehler auf `fn:rezept`, `fn:rezept_zutaten`, `fn:rezept_meta` wird
  `nicht_gefunden`. Ein Validierungs-404 geht den gewöhnlichen Fehlerpfad: `aufgegeben` mit dem Text in
  `letzter_fehler`, Zeile in `mart.posten_aufgegeben`, Erstfehler (Lauf `teilweise`, nach
  `ABBRUCH_NACH_FEHLERN` in Folge Abbruch der FoodNotify-Spur), das Rezept bleibt unberührt. Keine
  Migration nötig — die vorhandenen Sichten zeigen es.
* Tests: `src/foodnotify/huelle.test.ts` (gemessene Texte), `src/foodnotify/fehler404.test.ts` (Client
  gegen die Attrappe: echtes 404 gegen Validierungs-404, leerer 500, Hüllenfehler),
  `src/foodnotify/rezept.test.ts` (die Regel), `src/foodnotify/rezept_db.test.ts` (Worker bis
  `fehlt_seit`, nur mit `TEST_DATABASE_URL`). Die Attrappe kann das Validierungs-404 jetzt herstellen
  (`validierungsfehler(pfad)`).

**Nicht belegt.** Wie ein **echtes** 404 auf `/api/recipes/{id}` aussieht, ist nicht gemessen (die
Abzüge haben nur „HTTP 404" protokolliert). Die genaue Hülle des Validierungs-404 auch nicht — nur Text,
Status und Länge (98 Bytes); deshalb prüft die Erkennung jede Zeichenkette der Antwort. Der beaufsichtigte
Einzelabzug `src/rezepte.ts` (Handwerkzeug, schreibt Dateien, nicht `core`) verbucht 404 weiterhin ohne
Textprüfung als `nicht_gefunden` in `nachgeholt.json`.

## Der gewählte Liefertag stand bei fast jeder Bestellung einen Tag zu früh (19.11.2026)

**Symptom.** Beim Bau von `mart.lieferkondition_beobachtet` (Liefertage je Wochentag) lagen 139 von 48.489 nicht
stornierten Bestellungen mit ihrem Liefertag **vor** der Bestellung, und 18.218 am selben Kalendertag. Auffällig war nichts
vorher: die Spalte `core.bestellung.geliefert_am` war gefüllt, plausibel und stand auf der Drill-down-Karte „Geliefert am".

**Ursache.** FoodNotify liefert `markedShopOrder.deliveryDate` als Unix-Sekunden der **Berliner Mitternacht** (22:00 UTC im
Sommer, 23:00 UTC im Winter; 29.792 + 20.226 von 50.050 Köpfen, nur 36 um 00:00 UTC). Der Lader schnitt mit `alsDatum`
den **UTC**-Tag ab (`z.slice(0, 10)`) und schrieb damit den Tag davor. Die Testfixture (`1634428800` = 00:00 UTC) traf den
Fehler nicht: dort fällt der UTC-Tag mit dem Berliner Tag zusammen. Die zweite Datumsspalte (`beleg_datum`, `invoiceDate`
um 11:00/12:00 UTC) war nie betroffen. Nachgemessen am 19.11.2026 am lokalen Bestand: der alte Wert traf in 36 von 50.050
Fällen den Berliner Tag, in 50.014 den Berliner Tag minus 1.

**Warum es nicht auffiel.** Kein Schreiber und keine Sicht rechnete mit der Differenz zum Bestelltag; `mart.einkauf_beleg`
zeigt das Datum nur an. Eine Spalte, die nur angezeigt wird, kann ohne Fehler um einen Tag falsch stehen.

**Was ihn künftig verhindert.** `src/foodnotify/transform.ts`: `geliefertAm` über `alsBerlinerDatum`
(`kalendertagInGeschaeftszeitzone`), mit Test auf Sommer- und Winterzeit. Migration `0156` baut `geliefert_am` aus
`raw` (`fn:bestellung`, jüngster Abruf) zurück und bricht ab, wenn danach eine Zeile vom Rohsatz abweicht. Nach dem
Rückbau auf dem Klon: Lieferung vor Bestellung 6 (vorher 139), am selben Tag 134. Verbleibende 6 sind Erfassungsfehler und
stehen in `mart.lieferkondition_beobachtet.lieferung_vor_bestellung`.

**Allgemeine Lehre.** Ein Zeitstempel, der an der Grenze zu einem Kalendertag liegt, wird mit dem Tag der **Zone** gelesen,
in der das Geschäft arbeitet, nie mit dem UTC-Tag — dieselbe Klasse wie die Nachtstunden von `0138`.

## Die Leseprobe maß ein Testrestaurant, und der Befund „Verkaufsimport steht" ging an den Nutzer (19.11.2026)

**Symptom.** Die nächtliche Leseprobe (`bun run fn-probe --marke wilma_wunder`, 19.11.2026 00:48–01:15) meldete für
Warenstamm, Verkäufe und Food Waste: **„der Verkaufsimport steht seit 31.08.2026"** (jüngster Verkauf bei beiden
gemessenen Kostenstellen vom 31.08.), `pricePerUnit`/`packagingUnit(s)` **immer null**, `isOrderable` überall `false`,
`timeModified` meist aus 2024. Der Befund steht in Commit `72756c5` (`docs/payloads/foodnotify-2026-11/
fn-probe-2026-11-19.md`, `docs/offene-punkte.md`, 18.11., Punkt 13) und wurde dem Nutzer gemeldet; die Tagesprobe
(`ad96de6`) und der Bau von `0157` (Formvorlage, Fixture, Sichtkommentare) übernahmen die Füllgrade als allgemeingültig.
Aufgefallen ist es erst, als beim Bau von `0157` die erpId in `core.kostenstelle` nachgeschlagen wurde:
11035 = „AAA Testrestaurant Wilma Wunder Bar", 12066 = „… Küche".

**Ursache.** `src/fn_probe.ts` wählte ohne `--erp` die **ersten** Kostenstellen aus `/api/erp/all` (mit amadeus-Anbindung
zuerst) — und das „AAA" im Namen sortiert die Testbetriebe nach vorn. Die Zusammenfassung nannte nur erpIds, keine Namen;
niemand konnte der Messdatei ansehen, woran gemessen war. Ein Testrestaurant hat keinen Lieferantenkatalog (deshalb
`pricePerUnit` null, `isOrderable` false), wird kaum gepflegt (`timeModified` 2024) und verkauft nichts (deshalb „steht seit
31.08."). Jede einzelne Zahl stimmte; nur die Kostenstelle war die falsche.

**Was nachgemessen ist.** Eine echte Kostenstelle, 7984 (Bar Ballplatz Mainz, 19.11.2026 07:29 UTC, 9 GET, alle 200,
`fn-probe-2026-11-19-echt.md`): 21.362 Verkäufe, die jüngsten vom 18.11.2026, alle `finish` — **der Verkaufsimport läuft**.
`pricePerUnit`/`packagingUnit(s)` bei den 110 Waren mit Katalog gefüllt, `timeModified` August bis November 2026.
`0157` ist daraufhin geändert (Katalogpreis in `core.ware_stand` und im Verlauf, Kommentare, Fixture); die falschen
Aussagen sind in den Messdateien und `offene-punkte.md` durchgestrichen, nicht gelöscht.

**Was ihn künftig verhindert.** `src/fn_probe.ts`:
* Die automatische Auswahl überspringt Kostenstellen und Anbindungen mit **„test" im Kostenstellen- oder Restaurantnamen**
  (`istTestName`, ohne Groß/Klein) und listet sie unter „Automatisch übersprungen". Mit `--erp`/`--anbindung` ausdrücklich
  gewählt bleibt alles erlaubt.
* Die Zusammenfassung nennt **immer den Namen** jeder gemessenen Kostenstelle und Anbindung („Gemessen an — …"). Dafür
  holen auch Läufe mit festen IDs `/api/erp/all` und `/api/pos/locations` (zwei kleine GET).
* Tests in `src/fn_probe.test.ts`: eine vorn sortierte Testkostenstelle mit amadeus-Anbindung wird übersprungen, die
  Namen stehen in Zusammenfassung und JSON.

**Was es im Importer heißt.** Die Nachtläufe `fn:warenstamm` und `fn:pos_artikel` ziehen Testkostenstellen weiter mit ab
(Wilma Wunder: 4 von 35 mit `erp_id`, 2 von 32 Anbindungen) — **nicht still gefiltert**, sondern sichtbar: sie haben keinen
Betrieb und stehen in `mart.warenstamm_stand` bzw. `mart.pos_artikel_abdeckung` auf `ohne betrieb`. Der
Kostenstellenvergleich in `mart.listenpreis_aktuell` zählt nur Kostenstellen mit Betrieb.

**Allgemeine Lehre.** Eine Messung, deren Datei nicht sagt, **woran** gemessen wurde, ist keine Messung über die Marke.
Wer automatisch auswählt, schreibt den Namen des Gewählten dazu — und eine Stichprobe von zwei ist keine Stichprobe, wenn
beide aus demselben Ende einer sortierten Liste kommen.

## Die Warenkorb-Probe las einen Entwurf — und verschob dessen Liefertermin (19.11.2026)

**Symptom.** Die freigegebene Messung der Lieferkonditionen las `GET /api/shop/567/cart/draft/28093` (Distra GmbH, Bar
Hannover, ein Entwurf vom 01.03.2026). Die Antwort kam mit 200 und `deliveryDateUpdated: true`; die Warenkorb-Liste
zeigte danach für **genau diesen** Warenkorb `timeUpdated` = Lesezeitpunkt (19.11.2026 10:09:56 Berliner Zeit, zwei
Sekunden nach dem GET) statt 01.03.2026 08:40:53. Alle anderen 36 Einträge waren unverändert. `deliveryDate` im Detail:
20.11.2026, der frühestmögliche Termin. Kein Fehlerstatus, kein Hinweis in der Antwort.

**Ursache.** Der Server prüft beim **Lesen** den gespeicherten Liefertermin des Warenkorbs, setzt ihn bei Ablauf auf den
frühestmöglichen und speichert das. Die Oberfläche zeigt dafür den Hinweis „Lieferdatum wurde auf das Ehestmögliche
verschoben"; im Quelltext stand der Pfad als reiner Lesepfad (`getCart`/`x=…r(\`/api/shop/…\`)`), und die Bundle-Analyse
vom selben Tag hatte das Risiko ausdrücklich benannt, aber als „nicht beweisbar" stehen lassen. Es ist der **fünfzehnte
GET mit Wirkung** neben den 14 aus `foodnotify-api-inventar-intern-2026-11.md` §6 — und der erste, der nicht aus dem Code,
sondern aus einer Messung stammt.

**Warum es kein Fehler der Probe war, aber eine Lücke ihrer Vorsicht.** Die Probe war in Stufen gebaut (Liste, ein
Warenkorb, Liste danach, Stopp bei Veränderung; ältester Entwurf eines geschlossenen Betriebs) — und genau diese Stufen
haben den Schaden auf **einen** Warenkorb begrenzt. Bei einem Entwurf, den jemand bearbeitet, wäre der Termin im offenen
Warenkorb verschoben worden. Nicht erfasst: der Liefertermin **vor** dem Lesen (die Liste trägt ihn nicht, ein Vorabruf
des Details wäre derselbe Schreibzugriff). Keine Bestellung, keine Positionen, keine Preise verändert.

**Was ihn künftig verhindert.** `src/fn_probe.ts`: `/\/shop\/\d+\/cart\//i` steht in `GESPERRTE_TEILE` (auch in anderer
Schreibweise und mit Query gesperrt), das Muster ist aus der Erlaubtliste entfernt, die Frage `warenkorb` liest nur noch die
**Liste** (`/api/carts/{all|active}?page=1&limit=50`). Tests in `src/fn_probe.test.ts`. Die Auswertung der gemessenen
Rohantwort (`warenkorbAuswerten`) bleibt für die gespeicherte Datei, nicht für einen neuen Abruf.
`foodnotify-api-inventar-intern-2026-11.md` §6 führt ihn als Nr. 15.

**Was es für die Konditionen heißt.** Mindestbestellwert, wählbare Liefertermine und Bestellfrist stehen nur in dieser
einen Antwort. Wer sie weiter lesen will, schreibt dabei in einen Warenkorb: nur mit einem Entwurf, den ohnehin jemand
bearbeitet, und mit ausdrücklichem Ja (`docs/offene-punkte.md`, „Lieferkonditionen").

**Allgemeine Lehre.** Ein Lesepfad, dessen Antwort ein Feld wie `…Updated` trägt, ist nicht beweisbar lesend, solange
niemand an einem Wegwerf-Objekt nachgesehen hat. Stufen mit Vorher/Nachher-Vergleich sind keine Übervorsicht: sie sind
der Unterschied zwischen einem verschobenen Termin und fünfzig.

## Ein Katalog-Hinweis empfahl genau die Summe, die doppelt zählt (19.11.2026)

**Symptom.** Beim Schreiben der Fallenfragen zu `0155` fiel auf: die Frage „Artikelabdeckung je Betrieb" als
`sum(artikel_mit_rezept) / sum(artikel_gesamt)` aus `mart.pos_artikel_abdeckung`, gruppiert nach Betrieb, kam im
MCP-Prüfer mit einer allgemeinen Warnung durch — und der Hinweis an `rezept_anteil_pct` (in `mcp.kennzahl` und im
Spaltenkommentar) empfahl sie sogar: „über Anbindungen aus `artikel_mit_rezept` und `artikel_gesamt` neu rechnen".

**Ursache.** Die Sicht hat eine Zeile je **Kassenanbindung**, und ein Betrieb hat oft zwei (Bar und Küche), deren
Artikellisten sich überschneiden (gemessen 19.11.2026: die Bar Ballplatz führt Speisenrezepte). Eine Summe über die
Anbindungen eines Betriebs zählt jeden Artikel, den beide führen, zweimal — der Anteil liegt dann zwischen zwei
richtigen Zahlen und sieht plausibel aus. Für die Umsatzspalten war die Falle erkannt (Fallstrick
`pos_artikel_umsatz_betriebswert`), für die Artikelzählung nicht.

**Warum es nicht auffiel.** Nicht angewendet: `0155` war committet, lief aber nirgends. Ein Hinweis im Katalog wird
nur gelesen, wenn jemand ihn befolgt.

**Was ihn künftig verhindert.** Migration `0158`: `artikel_gesamt`, `artikel_mit_rezept` (und `artikel_verkauft*` in
der Betriebssicht) sind `nicht_aggregieren` — eine Summe ist gesperrt, die Sperre nennt den Weg über
`count(DISTINCT artikel_key)` in `mart.pos_artikel_rezept`. Hinweis und Spaltenkommentar sind berichtigt, die Migration
bricht ab, wenn der alte Hinweis noch steht. Fallenfrage 9 in `mcp/test/fallen_preise_rezepte.test.ts`.

**Allgemeine Lehre.** Jeder Hinweis „aus den Summen neu rechnen" setzt voraus, dass die Zeilen sich nicht überschneiden.
Bei einer Körnung unterhalb des Betriebs (Anbindung, Kostenstelle) ist das zu prüfen, bevor der Satz in den Katalog geht.

## Die Nachladefrist lag seit der Zeitumstellung hinter dem Start — ein Nachtlauf fiel aus (19.11.2026)

**Symptom.** Lauf 207 (19.11.2026, 04:00) endete sofort mit `uebersprungen`: „Lauf 206 läuft noch". Lauf 206 hatte am
18.11. um 04:00 begonnen und lud bis zur Frist `NACHLADEN_BIS` um 04:30 nach. Am 19.11. gab es damit kein
Tagesgeschäft, die Dashboards blieben auf dem Stand vom 18.11. — und nichts meldete es: `/status` und der
Ausfallwächter (`ausfallMelden()`) sahen einen Lauf, der vor wenigen Minuten fertig geworden war.

**Ursache.** Zwei Zeitzonen. Der Schedule Job in Dokploy steht auf **03:00 UTC** (nachgemessen an `sync.lauf`: bis
24.10. Start 05:00 Ortszeit, ab 25.10. 04:00). Die Frist rechnet in **Ortszeit** und stand auf 04:30, begründet mit
„vor dem 05:02-Lauf" — so lag der Zeitplan im August (05:05), und im Sommer stimmte es. Seit der Zeitumstellung am
25.10.2026 lag die Frist eine halbe Stunde nach dem Start. Aufgefallen ist es erst nach drei Wochen, weil die Läufe bis
dahin vor Mitternacht an ihrer Aufrufgrenze endeten; Lauf 206 war der erste, der bis an die Frist lief — nach 23 Uhr
holte nur noch eine Spur Personal je Tag für einen einzigen Betrieb (Enchilada Aalen, ~80 Aufrufe je Stunde) und hielt
Phase C fünf Stunden offen. Warum die übrigen Betriebe um 23 Uhr stehen blieben, ist nicht geklärt
(`docs/offene-punkte.md`).

**Warum es niemand sah.** Der Ausfallwächter maß ab `beendet_am` des jüngsten Laufs. Ein Lauf, der bis zum Morgen
nachlädt, ist danach frisch — auch wenn sein Tagesgeschäft 22 Stunden zurückliegt und das nächste erst in 46 Stunden
kommt. Das ist Regel 10 in neuer Form: ein Lauf ohne Tagesgeschäft sah aus wie einer, der gerade fertig war.

**Was ihn künftig verhindert.**
* `NACHLADEN_BIS` steht auf **03:30** — vor dem früheren der beiden Starts (04:00 im Winter). Begründung an der
  Variablen in `src/config.ts`. `src/sync/nachladen_ende.test.ts` prüft die Voreinstellung gegen den Start um 03:00 UTC
  in Sommer **und** Winter.
* Der Ausfallwächter misst ab `tagesgeschaeft_bis` (für Läufe ohne den Stempel weiter ab `beendet_am`), meldet „Kein
  Tagesgeschäft seit … Stunden", nennt die übersprungenen Starts danach und den Weg dorthin. Am 19.11. hätte er um
  12:18 gemeldet.

**Allgemeine Lehre.** Eine Uhrzeit, die „vor dem nächsten Lauf" liegen soll, ist nur so gut wie die Zeitzone des
Zeitplans. Dokploys Zeitplan kennt keine Sommerzeit; jede Frist in Ortszeit muss gegen den **Winterstart** geprüft werden.


## Ein Test schickte echte Tokens an das echte FoodNotify (19.11.2026)

**Symptom:** Beim Bau von `0160` lief `src/foodnotify/fehler404.test.ts` rot: „Validierungs-404 auf ein vorhandenes
Rezept" bekam `ok` statt des erwarteten 404 der Attrappe. Die Antwort kam nicht von der Attrappe, sondern vom echten
`api3.foodnotify.com` — mit dem echten Enchilada-Token aus der `.env`. Zwei Testläufe, je zwei GET auf
`/api/recipes/{id}/ingredients` (999998 und 1032008), also **vier lesende Aufrufe** gegen das echte FoodNotify, ohne
dass sie jemand beauftragt hatte. Nichts geschrieben, kein Pfad mit Wirkung.

**Ursache:** Der Token-Host wurde zuerst **beim Laden** von `config` abgeleitet (`FN_BASE_URL` = `my.foodnotify.com`
aus der `.env` → `api3`). Drei Tests stellen `config.FN_BASE_URL` erst **zur Laufzeit** auf die Attrappe um
(`fehler404`, `rezepte_probe`, `fn_probe`) — der Token-Host blieb dabei auf `api3` stehen. Und Bun lädt die `.env`
auch in `bun test`, mit `FN_API_TOKENS`. Die Sitzung landete bei der Attrappe, das Token beim Original.

**Was es künftig verhindert:** `fnTokenBasis()` rechnet den Host **zur Aufrufzeit** und folgt jeder Umstellung von
`FN_BASE_URL` (`src/config.ts`; Test in `config.test.ts`). Die Tests, die `config` umstellen, leeren zusätzlich
`FN_API_TOKEN`, die DB-Tests mit Attrappe löschen `FN_API_TOKENS` vor dem ersten Import, und die Attrappe zählt
Token-Aufrufe getrennt (`tokenZaehler`). **Die Lehre:** Jeder neue Host, den der Importer anspricht, gehört an
dieselbe Umbiegung wie die alten — ein zweiter Host, der beim Laden feststeht, ist für Tests ein Weg ins Echte.

## LINA hat eine Spalte umbenannt — die Bon-Art stand fünf Wochen auf NULL (21.11.2026)

**Symptom.** Ab dem Geschäftstag 18.10.2026 trug jeder Bon in `core.bon` (Bericht 96) und `core.tischtransfer_bon`
(113) `art = NULL` — am 21.11. je 223.097 Zeilen bei 55 Betrieben, davor keine einzige. Die Bon-Sichten aus `0117`
zählen nur `art = 'Rechnung'` (Bons, Bonumsatz, Median, Artikel je Bon) und zeigten für diese Wochen **null Bons**.
Kein Fehler, kein Abbruch, eine plausible Null.

**Ursache.** LINA hat den Tippfehler in der Spaltenüberschrift berichtigt: „Rechnung/Butschrift" heißt jetzt
„Rechnung/Gutschrift" (Rohantworten seit dem 09.11.2026, 219 je Bericht). Der Lader las den alten Namen und bekam
`undefined`.

**Warum es fünf Wochen dauerte.** Die Prüfung hat funktioniert: jede Antwort stand in `sync.schema_abweichung`
(„Spalte fehlt: Rechnung/Butschrift", 438 Zeilen), `/status` stand auf Warnung. Gelesen hat es niemand, bis die
erste Statusmeldung in kChat am 21.11. die 442 offenen Abweichungen nannte. Eine Wache, die nur ein Endpunkt
anzeigt, den niemand aufruft, ist Regel 10 in anderer Form.

**Was ihn behebt und künftig verhindert.**
* `src/lina/feld_alias.ts`: je aktueller Spaltenname die früheren. Die Schemaprüfung nimmt beide an, der Lader
  (`feld()`) liest unter beiden — alte Rohantworten laden weiter (Regel 4), neue auch. 96 und 113 führen den neuen
  Namen; Test in `src/transform/betriebsbericht.test.ts`.
* Migration `0161` trägt die Art aus raw nach (Zeilenschlüssel des Laders nachgerechnet, Rechnungsnummer als
  Gegenprobe, Abbruch, wenn mehr als 1 % offen bleibt) und quittiert die 438 Abweichungen. Am Klon gegen die
  Originalwerte geprüft: 1.557 von 1.557 Bons, 2 von 2 Tischbons, aus alten und umbenannten Antworten.
* Die Statusmeldung nach jedem Lauf (`src/meldung.ts`, seit 19.11.) bringt offene Schemaabweichungen in den Channel.

**Allgemeine Lehre.** Eine Spalte, die LINA umbenennt, ist kein Formatfehler, sondern eine Aussage über LINA: in
`feld_alias.ts` festhalten, nicht im Spaltenplan überschreiben — sonst lädt die Historie nicht mehr.

## Drei Tage, die LINA nicht liefert, hielten jeden älteren Tag fest (21.11.2026)

**Symptom.** Nach dem TPAPI-Vollabzug blieben 528 Tage Personal (je Tag und je Stunde) bei drei Betrieben offen
— Wilsdruffer Straße 391 (2018-11 bis 2019-11), Freiburg 136, Gera 1 —, `mart.tpapi_rueckstand` stand auf
`stockt`. Jede Nacht wurden genau drei Tage je Betrieb gefragt, keiner davon geholt.

**Ursache.** Das Nachladen geht neueste zuerst, und drei Fehler in Folge schalten ein Modul für den Lauf ab
(`FEHLER_IN_FOLGE`, gedacht gegen einen Serverausfall). Liefert LINA für einen ganzen Zeitraum HTTP 500, sind die
drei jüngsten offenen Tage jede Nacht dieselben, und kein älterer kommt je dran. Der Kommentar an
`FEHLER_IN_FOLGE` hatte genau diesen Fall beschrieben und mit „drei statt einer" für gelöst gehalten — drei
kaputte Tage am Stück blockieren genauso wie einer.

**Was ihn künftig verhindert.** `0162` und `zaehltAlsFehltag()` in `src/tpapi/rohabzug.ts`: ein 5xx an einem
Tag im Nachladen, während das Modul im selben Lauf geliefert hat, ist ein **Fehltag** (`sync.tpapi_fehltag`),
kein Ausfall — er schaltet nichts ab (Bremse `TPAPI_FEHLTAGE_JE_LAUF`, 200), kommt ans Ende der Arbeitsliste und
ist nach drei Nächten aufgegeben, sichtbar in `mart.tpapi_fehltag` und `mart.tpapi_rueckstand.tage_aufgegeben`.
Test `src/tpapi/fehltag.test.ts`.

**Allgemeine Lehre.** Eine Abbruchregel „n Fehler in Folge" in einer Liste, die immer in derselben Reihenfolge
läuft, trifft jede Nacht dieselben n Einträge. Wer abbricht, muss die Reihenfolge ändern, sonst wird aus dem
Schutz eine Blockade.

## Zwei Migrationen ohne Katalogschritt — eine neue Sicht ohne Körnung, drei Kommentare ohne Anhang (21.11.2026)

**Symptom.** Beim Katalogabzug aus Produktion nach dem Deploy von `0161`/`0162` fehlte `mart.tpapi_fehltag` in
`mcp/test/katalog.json`, und bei `mart.tpapi_rueckstand`, `mart.tpapi_rueckstand_tag` und
`mart.personal_rueckstand` war der Anhang „Koernung: …" aus dem Kommentar verschwunden. Kein Fehler, kein Test
rot — die Leserolle durfte die neue Sicht über die Standardrechte des Schemas schon lesen.

**Ursache.** Beide Migrationen legten Sichten an bzw. schrieben ihre Kommentare neu (`COMMENT ON VIEW`
ersetzt den ganzen Text, also auch den Anhang aus `mcp.koernung_in_kommentare()`), aber ohne den Katalogschritt,
den jede Migration mit neuer oder neu kommentierter `mart`-Sicht seit `0129` trägt: `mcp.achsen_ableiten()`,
Körnung und Thema in `mcp.sicht`, `mcp.koernung_in_kommentare()`, `mcp.rechte_auffrischen()`, Gegenprobe als
`mcp_leser`.

**Was ihn künftig verhindert.** `0163` holt den Schritt nach und bricht ab, wenn eine der vier Sichten danach
ohne Körnungsanhang dasteht. Dauerhaft fängt es nur der Katalogabzug nach dem Deploy (Dokumentationspflicht in
`AGENTS.md`) — **ihn ziehen und den Unterschied lesen**, nicht nur committen: ein entfernter „Koernung:"-Anhang
ist dort die einzige Spur.


## Die Nachtmeldung war jede Nacht gelb, und drei der Gründe stimmten nicht (25.11.2026)

**Symptom.** Die Statusmeldungen der Läufe 209–213 standen alle auf Warnung: „10 Posten endgültig aufgegeben —
diese Zeiträume fehlen dauerhaft, 222 weitere werden noch erneut versucht", offene Schemaabweichungen, dazu in
`mart.fn_zugang_stand` bei drei Marken „Token abgewiesen — Token in FoodNotify prüfen". Nichts davon war ein
Datenverlust.

**Ursachen.** Drei getrennte:

1. **Überholte Posten.** Die zehn „endgültigen" waren Positionsabrufe der Kostenstelle 10262 vom 06.09.2026. Alle
   zehn Bestellungen standen vollständig in `core` (geholt 24./25.08.2026, Fingerabdruck von Liste und Detail bis
   heute gleich) — gescheitert war ein späterer Nachabruf. Die Zählung kannte nur „aufgegeben" und „wiederbelebt",
   nicht „die Daten sind trotzdem da".
2. **Kostenstellen ohne Warenwirtschaft.** 218 der 222 Posten stammten von neun FoodNotify-Kostenstellen, die seit
   dem 12./13.11.2026 (13131 seit 20.11.) mit HTTP 200 und „No Erp Found!" antworten — Aposto Augsburg, Aposto Aachen
   Alte Post, Riegele Wirtshaus, Aposto Münster, Service Enchilada Rosenheim. Der Hüllenfehler lief in den
   gewöhnlichen Fehlerpfad: jede Nacht neue Posten, nach drei Wiederbelebungen „fehlt dauerhaft". Dieselben
   Kostenstellen antworten dem **Token** beim Warenstamm mit 403 „does not support scope-limited tokens" — und
   `0160` sperrte nach dem ersten 403 das Token für den ganzen Eintrag der Marke. Daher „Token prüfen", obwohl das
   Token bei allen lebenden Kostenstellen lieferte.
3. **Dieselbe Abweichung, jede Woche neu.** Bericht 96, Betrieb 55, Woche 26.10.–01.11.2026: Bon-Summe 21.109,40
   gegen `balanceSumBrutto` 21.505,30. Das Nachzügler-Fenster holt die Woche wieder, und jeder Abruf schrieb eine
   neue Zeile (09., 16., 24.11.). Am 21.11. war entschieden, sie stehen zu lassen — quittieren hätte eine Woche
   gehalten.

**Was es künftig verhindert.** `0164`: `zustand = 'ueberholt'` in `mart.posten_aufgegeben`, `src/status.ts` zählt
aus der Sicht. „No Erp Found!" schließt den Posten als `erp_fehlt` und markiert die Kostenstelle
(`core.kostenstelle.erp_fehlt_seit`); der Einreihweg fragt sie nur noch je `FN_ERP_FEHLT_PROBE_TAGE`, ein Erfolg
hebt die Markierung auf, sichtbar in `mart.kostenstelle_ohne_erp`. Das Token-403 mit genau dieser Meldung ist
Rückfallgrund `ressource` und sperrt erst nach drei in Folge (dieselbe Meldung kommt auch, wenn ein Endpunkt das
Token gar nicht trägt). Der Lader von 96 meldet eine Bon-Summen-Abweichung nur, wenn Betrieb, Fenster oder eine der
Summen neu sind. Tests: `src/foodnotify/erp_fehlt.test.ts`, `src/foodnotify/zugang.test.ts`.

**Allgemeine Lehre.** Eine Warnung, die jede Nacht kommt, liest nach einer Woche niemand mehr — auch nicht an dem
Tag, an dem sie stimmt. Jeder Zweig, der „nicht geklappt" zählt, muss auch „ist trotzdem da" und „Quelle hat
geantwortet: gibt es nicht" kennen.

## Die Reparatur vom Vortag legte einen zweiten Rückfall frei: Enchilada ganz auf der Sitzung (26.11.2026)

**Symptom.** In Lauf 214, dem ersten nach `0164`, lief bei Enchilada ab 04:16 alles über die Sitzung statt über
das Token — auch Rezepte, Zutaten und Meta mit je rund 140 Abrufen. `mart.fn_zugang_stand` zeigte für alle
Enchilada-Einträge „rueckfall ausfall". Kein Datenverlust: die Sitzung liefert dieselben Zeilen.

**Ursache.** Der Warenstamm von 10262 (Bar Enchilada Augsburg) antwortet seit Wochen mit HTTP 500
„NonUniqueResultException", über beide Wege. `0160` wertet jeden 5xx des Token-Wegs als Ausfall, und drei Ausfälle in
Folge schalten die **ganze Marke** für den Lauf auf die Sitzung. Die Wiederholungen desselben Postens kamen
hintereinander (04:07, 04:11, 04:16) — das reichte. Bis `0164` war es verdeckt: die tote Kostenstelle 13131 hatte den
Warenstamm-Eintrag der Marke vorher schon gesperrt, so dass 10262 gar nicht erst über das Token ging.

**Was es künftig verhindert.** `istRessourcenFehler()` in `src/foodnotify/client.ts`: ein 500 mit
„NonUniqueResultException" ist wie das 403 „scope-limited" Rückfallgrund `ressource` — zählt nicht als Ausfall der
Marke. Gesperrt wird ein Eintrag erst nach drei **verschiedenen** Ressourcen in Folge ohne Token-Erfolg; Wiederholungen
desselben kaputten Postens zählen einmal. Test `src/foodnotify/zugang.test.ts` („500 NonUniqueResultException an
einer Kostenstelle").

**Allgemeine Lehre.** Wer eine Sperre lockert, muss nachsehen, was sie bisher verdeckt hat. Und: ein Zähler „n in
Folge" muss Wiederholungen derselben Sache von verschiedenen Sachen unterscheiden — sonst zählt er die eigene
Wiedervorlage.

## Der Katalog sagte „kein Betriebsbezug" und „nur Wilma Wunder" — beides falsch (07.12.2026)

**Symptom.** Laura fragte über den MCP-Zugang nach den Rezepten je Betrieb. Ihr Claude antwortete, Rezepte ließen
sich keinem Betrieb zuordnen; an anderer Stelle hieß es, die Kassenzuordnung gebe es nur für Wilma Wunder.

**Ursache.** Zwei Kommentare (`mart.rezept_position`, `mart.rezept_stueckliste`) und ihre Körnung in `mcp.sicht`
sagten „je Marke, nicht je Betrieb" — geschrieben am 15.10.2026, als `link-targets` noch unbekannt war, und nie
nachgezogen, als am 18.11.2026 `restaurantId` darin auftauchte. Sieben Kommentare und Fallstricke sagten „vorerst nur
Wilma Wunder", obwohl `POS_ARTIKEL_MARKEN` und `WARENSTAMM_MARKEN` seit 20.11.2026 alle vier Marken führen. Der
Schalter wurde umgelegt, der Katalog nicht. Keiner der Fallstricke verwies auf die Sicht, die die Frage beantwortet.

**Was es künftig verhindert.** `0166` berichtigt alle Stellen und lädt den Betriebsbezug. Allgemein: **wer einen
Schalter oder eine Einschränkung aufhebt, sucht im Katalog nach dem Satz, der sie beschreibt**
(`grep -r "vorerst nur" migrations/` und `mcp.sicht`, `mcp.fallstrick`). Ein Hinweis „geht nicht" ohne die
Gegenfrage „womit dann?" schickt jedes Modell in eine Sackgasse.

## Zehn Lesefehler desselben Kassenblatts brachen die LINA-Spur ab (08.12.2026)

**Symptom.** Lauf 227 endete als `abgebrochen`: „LINA: 10 Fehler in Folge — abgebrochen … Nachladen: nicht
gestartet". Die zehn Fehler (04:45–04:46) waren alle `la:tagesumsatz` mit „ParseFehler: Kassenblatt: keine Tabelle
mit ‚Nettoumsätze‘ gefunden" — für zwei Monate eines einzigen Betriebs, Wirtshaus am Brühl (LINA-ID 26).

**Ursache.** Drei Dinge zusammen:
1. Der Betrieb ist seit 04.10.2026 geschlossen; LINAs Seite „Die letzten Tage" zeigt seit dem 03.12.2026 für November
   und Dezember keine Umsatztabelle mehr. Der Parser warf, zu Recht für einen offenen Betrieb.
2. Der Einreihweg für den laufenden Monat schloss nur einen Posten **desselben Tages** aus, nicht einen offenen von
   gestern. Jeder scheiternde Posten bekam jede Nacht einen Bruder: am 08.12.2026 standen zwölf offene Posten für
   zwei Monate da, und die Warteschlange gab sie hintereinander aus.
3. Der Worker zählte jeden **Ladefehler** als Erstfehler — auch bei Posten im siebten Versuch. Im Abrufpfad galt seit
   10.09.2026 „bekannt kaputt zählt nicht", im Ladepfad nie.
Dazu: die Rohantwort war nicht gesichert. `rohNachLadefehlerSichern()` nahm die Ladenakte ganz aus (wegen des
Stammdatenblatts), und der Ladenakte-Lader legt raw in derselben Transaktion ab, die der Wurf zurückrollt — die Seite
war nicht nachzusehen.

**Was es künftig verhindert.** `0167`: ein `ParseFehler` zählt nie als Fehler in Folge, andere Ladefehler nur beim
ersten Auftreten; der Einreihweg reiht nicht neu ein, solange ein Posten desselben Monats offen ist (die Migration
löscht die Doppelten); bei einem Betrieb in `manual.betrieb_schliessung` ist die Seite ohne Umsatztabelle „keine
Daten"; die Rohantwort der beiden Kassenblatt-Seiten wird auch nach einem Ladefehler gesichert. Tests:
`src/sync/nachtlauf_227.test.ts`, `src/ladenakte/kassenblatt.test.ts`.

**Allgemeine Lehre.** Eine Notbremse muss zwischen „die Gegenstelle antwortet nicht" und „sie antwortet etwas, das wir
nicht verstehen" unterscheiden. Und ein Einreihweg, der seine Sperre am Datum festmacht, verdoppelt jeden Posten, der
länger als einen Tag scheitert.

## Der Warenstamm von 10262: jede Nacht ein neuer „endgültiger" Posten (08.12.2026)

**Symptom.** Die Nachtmeldung nannte am 08.12.2026 sechs endgültig aufgegebene und vier wieder versuchte Posten, alle
`fn:warenstamm` von Bar Enchilada Augsburg (erpId 10262), alle HTTP 500 „NonUniqueResultException".

**Ursache.** Ein Datenfehler in FoodNotifys Datenbank (dieselbe Kostenstelle zeigt ihn seit 31.08.2026 an einzelnen
Bestellpositionen, `docs/foodnotify-http500.md`), seit mindestens 21.11.2026 auch am Warenstamm. Der Einreihweg legt
je Kostenstelle und Tag einen Posten an; jeder scheiterte, wurde aufgegeben und dreimal wiederbelebt. Am 25.11.2026
war entschieden, ihn „zu Recht endgültig" werden zu lassen — übersehen, dass jeden Tag ein neuer dazukommt.

**Was es künftig verhindert.** `0167`: HTTP 500 „NonUniqueResultException" auf `fn:warenstamm` markiert die
Kostenstelle (`core.kostenstelle.warenstamm_defekt_seit`), schließt den Posten als `quelle_defekt`, und der
Warenstamm wird nur noch wöchentlich geprobt (`FN_WARENSTAMM_DEFEKT_PROBE_TAGE`). Sichtbar als Zustand
`quelle defekt` in `mart.warenstamm_stand`. Test: `src/foodnotify/erp_fehlt.test.ts`.

**Allgemeine Lehre.** „Endgültig aufgegeben" ist nur dann ein Endzustand, wenn nichts nachkommt. Ein täglicher
Einreihweg macht aus einem dauerhaften Fehler eine tägliche Meldung.

## Belegarchiv eines geschlossenen Betriebs: jeder Lauf „teilweise" (10.12.2026)

**Symptom.** Die Läufe 223 bis 229 standen alle auf „teilweise" (227 abgebrochen, `0167`). Nach `0167` blieb ein
Grund übrig: `la:belegzahl` von Wirtshaus am Brühl (LINA 26, geschlossen seit 04.10.2026), 23–33 Fehler je Nacht,
„getFilesUrl fehlt in der Ordnerseite von Betrieb 26". Daneben stand die Prüfzeile „Belegarchiv: Zaehlung
ueberfaellig" dauerhaft auf 22: 14 Ordner von Wirtshaus Lautenschlager (abgegeben, `0133`, wird nicht mehr gezählt)
und 8 vom Brühl.

**Ursache.** LINA hat das Belegarchiv des Brühls ab dem 03.12.2026 geleert: der Baumknoten führt noch Ordner, deren
Seite aber kein `getFilesUrl` mehr. BWA, Stammdaten und Jahresumsatz kommen weiter. `belegToken()` warf dafür einen
gewöhnlichen Fehler — jeder Ordner ein neuer Posten, jeder ein Erstfehler. Der Zustand `kein belegarchiv` griff nicht,
weil er nur Betriebe ohne jede frühere Zählung meint; die alten Zählungen alterten in die Prüfzeile. Lautenschlager
stand dort seit `0133`, weil „abgegeben" den Einreihweg abschaltete, aber nicht die Prüfung.

**Was es künftig verhindert.** `0168`: `OrdnerOhneDateiliste` in `src/ladenakte/token.ts` (negativ gemerkt), und der
`LinaClient` macht daraus `keine_daten` — **nur** für Betriebe in `manual.betrieb_schliessung`; bei einem laufenden
Betrieb bleibt es ein Fehler, weil es dann heißt, LINA hat die Seite umgebaut. Neuer Zustand `geschlossen, archiv zu`
in `mart.belegarchiv_zulauf` (abgegeben, oder jüngste Zählung der letzten sieben Tage `keine_daten`), aus der
Prüfzeile ausgeklammert. Test: `src/ladenakte/token_ohne_dateiliste.test.ts`.

**Allgemeine Lehre.** Wer einen Betrieb aus dem Einreihweg nimmt, muss ihn auch aus der Erwartung nehmen — sonst
wird aus „wir fragen nicht mehr" eine Prüfzeile, die für immer rot steht.

## Sechs Nächte keine Inventuren für Enchilada, und keine Meldung (22.12.2026)

**Symptom.** Keines. Die Nachtmeldungen 236 bis 241 führten „Zulauf der Quellen" unter ✅. Aufgefallen beim
Durchsehen der übersprungenen Aufgaben: `fn:inventuren` für Enchilada seit 17.12.2026 jede Nacht HTTP 403.

**Ursache.** `fn:inventuren` fragt alle Kostenstellen einer Marke in einem Aufruf (`erpIds[]`). Eine von 58, erpId
11805 „Layer-Chemie Testbetrieb", gehört uns nicht (für `fn:bestellungen` seit 03.08.2026 bekannt). FoodNotify
überging sie im Sammelaufruf bis zum 16.12.; seit dem 17.12. scheitert der ganze Aufruf mit „You do not have access
to this ERP." Am 22.12.2026 einzeln nachgemessen: 57 × 200, nur 11805 × 403, ohne sie 200. Von selbst wäre es nie
vorbeigegangen: die Schließregel aus `0075` verlangt einen Erfolg desselben Endpunkts derselben Marke, und den gab es
nicht mehr. Unsichtbar war es, weil `mart.quelle_zulauf` je Quelle misst und die anderen drei Marken lieferten. Dazu
verwarf der Client bei 403 den Antworttext — im Protokoll stand nur „HTTP 403".

**Was es künftig verhindert.** `0169`: Bei 403 fragt der Lauf einzeln nach, markiert die gesperrte Kostenstelle
(`core.kostenstelle.inventur_gesperrt_seit`) und holt denselben Posten sofort ohne sie
(`src/foodnotify/inventur_zugriff.ts`). `mart.fn_zulauf_marke` misst den Zulauf je Marke UND Quelle, die Nachtmeldung
führt ihn als „FoodNotify je Marke". Der Grund eines 403 steht jetzt im Protokoll. Tests:
`src/foodnotify/inventur_zugriff.test.ts` und der Durchstich in `src/sync/e2e.test.ts`.

**Allgemeine Lehre.** Eine Zulaufprüfung muss so fein messen, wie die Quelle ausfallen kann. Vier Mandanten in einer
Zahl heißt: drei dürfen den vierten verdecken.

## Dieselbe leere Bestellung meldet sich immer wieder (22.12.2026)

**Symptom.** Drei offene Schemaabweichungen für eine einzige Bestellung (699298, Küche Bochum, 74,12 EUR).
**Ursache.** FoodNotify liefert sie ohne Positionen; bei jeder Änderung ihres Listeneintrags wird sie neu geholt und
jedes Mal neu gemeldet. **Was es künftig verhindert.** `fn:bestellpositionen` meldet dieselbe Bestellung nur einmal,
auch nach dem Quittieren (`src/foodnotify/laden.ts`). Listen, die jede Nacht kommen, melden weiter jedes Mal.

## 17 Inventuren fehlten, 43 Zählungen waren veraltet (22.12.2026)

**Symptom.** Keines. FoodNotify meldete für Wilma Wunder 423 Inventuren, `core.inventur` hielt 406. Die 17 lagen alle an
Monatsenden: 31.08. (11), 30.09. (4), 31.10. (1), 30.11. (1). Beim Vergleich der ganzen Liste kamen zwei Befunde dazu:
16 vorhandene Inventuren standen auf einem alten Status (elf davon bei FoodNotify abgeschlossen, bei uns offen oder in
Prüfung — sie fehlten damit in `mart.inventur_schwund`), und 43 über alle Marken trugen eine Zählung, die nach unserem
Abruf noch geändert worden war (Küche Karlsruhe September: 14.013 statt 14.039 EUR).

**Ursache, drei Teile.** (1) Die Liste kommt neueste zuerst, 20 je Seite. Der Nachtlauf holte Seite 1; Folgeseiten reihte
der Lader mit Sperre gegen **alle** früheren Posten ein, also je Seitenzahl genau einmal — Seite 2 zuletzt am 09.08.2026.
Entstehen an einem Tag mehr als 20 Inventuren, fällt der Rest durch. (2) Dieselbe Sperre galt für die Positionen: wer nach
dem ersten Abruf weiterzählte, wurde nicht neu geholt, denn die Nachholung verglich nur die **Anzahl** der Zeilen, und die
bleibt gleich. (3) Der Einreihweg hielt die **letzte** Seite für die neueste und suchte die Seitenzahl unter
`payload.payload.pagination`; sie steht unter `payload.pagination`. Der Fehlgriff ergab still Seite 1 — zufällig die
richtige. Der Test dazu war grün, weil er die falsche Hülle selbst ablegte.

**Was es künftig verhindert.** `0170`: Seite 1 zieht alle Seiten nach, wenn FoodNotify mehr meldet als wir halten; sonst
wird geblättert, solange eine Seite Neues oder Geändertes trägt; einmal je Woche kommt die ganze Liste. Ein neues
Änderungsdatum holt die Zählung neu. `mart.inventur_vollstaendigkeit` vergleicht FoodNotifys Gesamtzahl mit unserem
Bestand, die Nachtmeldung führt es als „Inventuren vollständig". Test: `src/foodnotify/inventur_seiten_db.test.ts`.

**Allgemeine Lehre.** Zulauf ist nicht Vollständigkeit. Nennt eine Quelle ihre eigene Gesamtzahl, gehört sie gegen den
Bestand gehalten — sie stand hier in jeder Antwort seit August.

## Pflegedateien abgewiesen, weil LINA Betriebe umbenennt (23.12.2026)

**Symptom.** Der Hinweis „Lücken bei Umsatz (1 Betriebe)" blieb nach Lauf 242 stehen, obwohl `betrieb_schliessung.csv`
den Brühl seit dem 22.12. mit letztem offenen Tag 30.11. führt. In `manual.betrieb_schliessung` stand weiter der 04.10.;
der Umsatz vom 27. bis 30.11. hob die Schließung damit auf, und der Betrieb galt als operativ.

**Ursache.** Die Dateien ordneten Betriebe über den exakten Namen zu. LINA hat drei geschlossene umbenannt: „Aposto
Augsburg" → „Geschlossen Aposto Augsburg", „Wilma Wunder Recklinghausen GmbH" → „Geschlossen Wilma Wunder …", „Enchilada
Leipzig GmbH" → „Wirtshaus am Brühl GmbH". Ein unbekannter Name weist die ganze Datei ab (Absicht), also fielen
`betrieb_schliessung.csv` und `om_einschaetzung.csv` durch. Unsichtbar, weil die alten Werte stehen bleiben,
`mart.pflege_stand` nur acht Tabellen führt (`betrieb_schliessung` nicht) und die Nachtmeldung die Handpflege nicht kannte.

**Was es künftig verhindert.** Zuordnung über `lina_nr` = `core.betrieb.lina_betrieb_id` (141 von 141 gesetzt, eindeutig,
gemessen 23.12.2026), der Name ist Lesehilfe (`src/pflege/tabellen.ts`). Die Prüfung `pflege` in `src/status.ts` meldet
jede abgewiesene Datei als „Handpflege" und auch, wenn seit 48 h nichts eingelesen wurde.

**Allgemeine Lehre.** Ein Name ist kein Schlüssel, auch nicht der einer Datei, die Menschen pflegen. Und eine Korrektur
ist erst fertig, wenn der Wert in der Zieltabelle steht, nicht wenn der Commit steht.
