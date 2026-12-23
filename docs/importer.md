# Importer

Bun/TypeScript, läuft als Dokploy-Application im Container. Der Container bleibt über `health.ts` oben; die Läufe stößt ein Schedule Job per `docker exec` an (`bun run sync`) — jeder Lauf ist damit ein frisch startender Prozess.

Was hier an Fallstricken steckt und schon einmal zugeschlagen hat, steht gesammelt in
`fehlerkatalog.md` — besonders die Abschnitte zum partiellen Eindeutigkeitsindex und dazu,
warum ein Lauf früher an jedem Verbindungsfehler starb.

## Drei Phasen: erst das Tagesgeschäft, dann die Auswertungen, dann das Nachladen (23.09.2026)

Entscheidung Eugene, wörtlich: *„Erst Tagesgeschäft, dann nachladen — Der Lauf holt zuerst die
Tagesdaten und frischt die Auswertungen morgens auf. Danach lädt er die Historie bis zum
Tagesbudget nach."* Begründung in `entscheidungen.md` (23.09.2026), Migration `0116`.

**Anlass.** Seit `0113` luden die Betriebsberichte mit dem Budget, das nach dem Tagesgeschäft
übrig blieb — verschränkt mit den übrigen LINA-Posten, aber in derselben Phase A. Bei ~5,3 s je
Aufruf füllt eine Nacht das Tagesbudget (10.500) in rund 15,5 Stunden; Phase B (alle
Materialisierungen, Round Table, Zulaufprüfung) wäre erst gegen 20:30 gelaufen, die Dashboards
hätten den ganzen Tag den Vortag gezeigt.

**Das Nachladen hat eine Frist (24.09.2026).** Die erste Nacht mit Phase C lief anders als gedacht:
Lauf 135 (Start 23.09. 10:29, Handstart) war um 15:30 mit A und B fertig und lud dann bis zum
**24.09. 12:03** nach — 25,5 Stunden. Der Grund: das Tagesbudget zählt je **UTC-Tag**
(`budgetTagWechseln()` in `src/lina/client.ts`), wurde also um 02:00 Ortszeit frisch, und Phase C
kannte keine andere Grenze. Sie verbrauchte das Budget des Folgetags, der 05:02-Lauf 136 fand die
Laufsperre belegt und endete `uebersprungen` — kein Tagesgeschäft, die Dashboards standen einen
Tag. ~~Seitdem endet Phase C zur vollen Stunde `NACHLADEN_BIS_STUNDE` (Voreinstellung 23, Ortszeit)
und **nie nach Mitternacht des Tages, an dem sie begann**.~~ (24.–28.09.2026)

**Seit dem 28.09.2026 lädt Phase C bis kurz vor dem nächsten Lauf.** Sie endet beim **nächsten
Erreichen** von `NACHLADEN_BIS` (Voreinstellung ~~`04:30`~~ **`03:30`** seit 19.11.2026, Ortszeit) nach ihrem Beginn — um 08:20
begonnen also um 03:30 am Folgetag, ein Handlauf ab 03:00 um 03:30 desselben Morgens
(`nachladenVorbei()` in `src/sync/worker.ts`, Test `src/sync/nachladen_ende.test.ts`, auch für die
Zeitumstellung). Anlass: zwischen 23:00 und 05:02 stand der Zugang sechs Stunden je Nacht still,
während ~456.000 Posten Historie warten; Lauf 139–141 endeten alle um 23 Uhr, an der Frist oder am
Budget. Die Bedingung aus Lauf 135 gilt unverändert — **das Nachladen darf den nächsten Lauf nie
verdrängen** —, nur sichert sie jetzt die Uhrzeit selbst: ~~04:30 liegt vor 05:02~~, und die halbe
Stunde deckt den Refresh nach Phase C (am 26.09. neun Minuten, 23:00 → 23:09).

**Der Start liegt im Winter um 04:00 (19.11.2026).** Der Schedule Job steht auf 03:00 UTC: 05:00 Ortszeit im
Sommer, 04:00 im Winter. Mit 04:30 lag die Frist ab dem 25.10. hinter dem Start; Lauf 206 lud am 19.11. bis
04:30, der Start 207 um 04:00 wurde übersprungen — kein Tagesgeschäft an dem Tag (`fehlerkatalog.md`). Seitdem
03:30, ganzjährig, Test gegen beide Starts in `src/sync/nachladen_ende.test.ts`. Wer den Zeitplan verschiebt,
prüft die Frist gegen den **Winterstart**. Ein übersprungener Start meldet der Ausfallwächter (`src/meldung.ts`)
seitdem, weil er ab `tagesgeschaeft_bis` misst, nicht ab dem Laufende.

**Das Budget musste mit.** Es zählt je UTC-Tag, also 02:00 bis 02:00 Ortszeit. Ein UTC-Tag trägt
jetzt den Rest des Vorlaufs (02:00–04:30, ~1.450 Posten) und den eigenen Lauf bis 02:00 (~11.800),
zusammen ~13.300; gemessen sind 6,1–6,2 s je Posten, also höchstens ~14.100 in 24 Stunden.
`TAGESBUDGET` steht deshalb auf **15.000** (vorher 10.500 in der Umgebung von Produktion) — wieder
knapp über dem Takt, als Notfallnetz. Der Takt selbst (`TAKT_MIN_MS`/`TAKT_MAX_MS`) ist
unverändert; was LINA je Minute sieht, bleibt gleich, es läuft nur sechs Stunden länger. Das
Tagesgeschäft des Folgelaufs kann dabei nicht zu kurz kommen: der Rest nach 02:00 verbraucht
~1.450 von 15.000, und das Tagesgeschäft läuft vor jedem Nachladen.

```text
  nachfuellen()                     Vorlauf: die Schlange füllen (setzt nachladen je Posten)

  workerOeffnen()                   Sperre + Lauf + EIN LINA-Client für alle Phasen
  ── Phase A ── Tagesgeschäft, nebeneinander ──────────────
     sitzung.tagesgeschaeft()       LINA-Spur: nur nachladen = false ‖ FoodNotify-Spur: alles
     yext · bounti · wetter · pflege · tpapi
  ── Sammelpunkt: Promise.allSettled ── stempelt sync.lauf.tagesgeschaeft_bis ──

  ── Phase B ── die Ableitungen, seriell, unverändert ─────
     zuordnung · deckungsbeitrag · roundTable · auswahllisten · vergleichstag
     einkaufspreis · einkaufSichten · pflichtartikel · zulaufPruefen
  ── sitzung.ableitungenFertig() ── stempelt sync.lauf.ableitungen_bis ──

  ── Phase C ── das Nachladen, nur die LINA-Spur ──────────
     sitzung.nachladen()            alles Fällige, verschränkt, bis Budget/Fenster/Notbremse
                                    und spätestens NACHLADEN_BIS (03:30 am Folgetag)
     wenn Konzern-Historie geladen: deckungsbeitrag · roundTable · vergleichstag
  ── sitzung.abschliessen() ── Status, Notiz, nachladen_posten/_offen, Sperre frei ──
```

**Was „Nachladen" ist, steht am Posten:** `sync.warteschlange.nachladen` (`0116`), gesetzt vom
Einreihweg. Nicht die Uhr (ein Lauf, der um 11:00 startet, hätte sonst kein Tagesgeschäft), und
nicht die Priorität (90 heißt Historie, aber 95 heißt Ladenakte, und die Betriebsberichte stehen
laufend wie historisch auf 85 — ihre Reihenfolge ist das Datum).

| Einreihweg | `nachladen` |
|---|---|
| `historieNachziehen()` (Konzern-Historie, `HISTORIE_JE_LAUF`) | **true** |
| `sync.historie_einreihen()` (`einreihen --historie`) | **true** |
| Betriebsberichte, Klasse T/W, Zeitraum endet in den letzten `BETRIEBSBERICHT_LAUFEND_TAGE` (21) | false |
| Betriebsberichte sonst — ältere T/W, **alle Monatsberichte** (M, M-Tag), auch ihr Nachlauf | **true** |
| Gegenprobe-Nachholung (Priorität 50) | false |
| Nachzügler-Fenster, Jahres-/Momentaufnahmen, Nulltage, Lochtage, Nachlese, Ladenakte, FoodNotify | false (Vorgabe) |
| Fensterteilen im Worker (504) | erbt vom geteilten Posten |

21 Tage = Reife (7) + Nachlauf (14): auch der zweite Abruf eines Tages ist Tagesgeschäft.
Monatsberichte sind **nie** Tagesgeschäft: 15 Berichte × 62 Betriebe werden an einem Tag im Monat
fällig (und noch einmal zum Nachlauf) — 930 Aufrufe, rund 80 Minuten, um die sich an zwei Tagen im
Monat die Dashboards verspätet hätten, für Berichte, die einen Monat Verzug vertragen und aus
denen keine materialisierte Sicht liest. In Phase C kommen sie trotzdem zuerst (`posten_holen`
ordnet nach Datum).

**Phase A.** `sync.posten_holen(lauf, 'lina_br_laufend' | 'lina_sonst_laufend')` — dieselben
Hälften wie seit `0113`, ohne das Nachladen. Verschränkung, Reserve („Betriebsberichte nur, wenn
das Budget danach für alle fälligen übrigen Posten reicht") und Notbremse wie bisher, die Reserve
zählt die übrigen Posten derselben Phase. FoodNotify unverändert. Die LINA-Notiz heißt am Ende
„Tagesgeschaeft erledigt" statt „Schlange leer" — die Schlange ist ja nicht leer.

**Phase C.** Nur die LINA-Spur, `lina_br`/`lina_sonst` (alles Fällige — also auch ein
Tagesgeschäftsposten, der in Phase A in eine Wiedervorlage ging). **Derselbe Client, derselbe
Takt, dasselbe Tagesbudget** (harte Regel 3): Phase A hat es zuerst bekommen, Phase C erhält den
Rest. Phase C startet **nicht**, wenn die LINA-Spur in Phase A abgebrochen ist (Signal,
Zugangssperre, Fehlerserie) — die Notiz sagt es. FoodNotify läuft in Phase C nicht noch einmal
(seine Spur war in Phase A zu Ende, wie vor `0116` am Importende).

**Eine Sitzung, nicht zwei Läufe.** `workerOeffnen()` hält den LINA-Client und die Laufsperre
über alle drei Phasen. Zwei `workerLauf()`-Aufrufe wären eine zweite Anmeldung je Nacht gegen
einen Zugang, den wir nicht besitzen, und die Sperre fiele zwischen A und C: ein Handstart in
Phase B arbeitete neben Phase C. `workerLauf()` bleibt als Zug „A, dann C, ohne B" für Tests und
Handaufrufe.

**Was nach Phase C aufgefrischt wird — und warum nur das.** Gemessen über `pg_depend` am
23.09.2026 (rekursiv über Sichten bis zu den Tabellen): ~~**keine** materialisierte Sicht liest aus
einer Betriebsbericht-Tabelle.~~ **Seit `0117` (23.09.2026, später am Tag) lesen zwei:**
`mart.finanzweg_monat_basis` (Finanzwege je Betrieb und Monat, aus `core.finanzweg_tag`) und
`mart.betriebsbericht_ladestand_basis` (welcher Zeitraum je Bericht geladen ist, aus
`core.betriebsbericht_abruf` und `sync.warteschlange`). Beide frischt
`betriebsberichtSichtenNachlauf()` (`src/sync/betriebsbericht_sichten.ts`) in Phase B auf — direkt
nach dem Round Table — und **nach Phase C noch einmal, sobald C überhaupt Posten bearbeitet hat**
(`c.posten > 0`; auch ein „keine Daten" ändert den Ladestand). `konzernOk` taugt dafür nicht, es
zählt nur Posten ohne `getReport:`. Ohne den zweiten Refresh stünde der Backfill einer Nacht erst
am nächsten Morgen im Ladestand, und jede MCP-Antwort meldete einen Monat als „nicht geladen", der
längst da ist. Gemessen auf einem Klon in Produktionsgröße: 32,9 s + 13,9 s nebenläufig.
**Wie alt der Ladestand sein kann (0121):** zwischen zwei Refreshs — also während Phase C (bis
04:30) und am Morgen bis zum Ende von Phase B — zeigt er den Stand davor. Am 24.09.2026 stand
deshalb der August als nicht geladen da, während er längst lud. Seit `0121` trägt die Basis
`stand` (`now()` beim Refresh), und der Satz endet mit „Stand: TT.MM.JJJJ HH:MM Uhr" (Ortszeit),
ab 36 Stunden mit dem Zusatz, dass er veraltet sein kann. Nur der vorläufige laufende Monat
(97) wird live gelesen. Die Basis rechnet seit `0121` für Tagesberichte je Betrieb-Tag (die
jüngste lückenlose Strecke als Tag) — Refresh mit 454.904 Abrufzeilen 32,2 s statt 24,0 s.
`src/sync/phasen.test.ts` prüft beide Aufrufe. Übrige Aussage unverändert: Die Konzern-Historie schreibt `core.umsatzbericht_tag` und
`core.artikelverkauf_tag`; daraus lesen `mart.deckungsbeitrag_warengruppe`, der Round Table
(`round_table_monat`, `_trend`, seit `0142` `artikel_stand_monat_basis` vor den beiden folgenden,
`artikel_monat_basis`, `artikeltage_basis`) und
`mart.vergleichstag_basis`. Nur wenn Phase C mindestens einen Konzern-Posten `ok` geladen hat
(`PhasenErgebnis.konzernOk`), laufen diese drei Nachläufe noch einmal (gemessen in Produktion am
22.09.2026: 295 + 310 + 45 s). Einkauf, Pflichtartikel und Wetter lesen nichts, was Phase C
schreibt; die Auswahllisten hängen am jüngsten Monat. Misslingt der Refresh nach C, zeigen die
Sichten die nachgeladene Historie einen Tag später — der nächste Lauf holt es in Phase B nach.

**Regel 10: was Phase C geschafft hat, steht in der Datenbank.** `sync.lauf` trägt seit `0116`
`tagesgeschaeft_bis` (Ende A), `ableitungen_bis` (Ende B — **die Frische der Dashboards**),
`nachladen_posten` und `nachladen_offen` (offene Nachlade-Posten nach C; Betriebsberichte zählen
nicht mit, solange die Notbremse sie abschaltet). `mart.sync_status` führt alle vier. Hat Phase C
**nichts** geschafft, obwohl Nachlade-Posten fällig sind (Budget in A verbraucht, Arbeitsfenster
zu, Postenobergrenze), steht der Lauf auf `teilweise` mit „NICHTS nachgeladen, obwohl N fällig"
in der Notiz. Ein Lauf auf `laeuft` mit gesetztem `ableitungen_bis` arbeitet am Nachladen.

**Die Notiz wird seitdem angehängt, nicht überschrieben.** `zulaufPruefen()` (Phase B) trifft den
Lauf jetzt im Zustand `laeuft` an und kann ihn nicht herabstufen; es hängt seine Notiz an, und
`abschliessen({ stummeQuellen })` stuft beim Schließen herab (nur `ok` → `teilweise`, wie bisher).

**Die Frischeprüfungen messen gegen das Ende des Tagesgeschäfts.** `mart.materialisierung_stand`
und `mart.vergleichstag_stand` verglichen den Merker mit `beendet_am - 1 h`. Ab `0116` endet der
Lauf erst nach C — jede Materialisierung stünde abends auf „veraltet". Bezug ist jetzt
`coalesce(tagesgeschaeft_bis, beendet_am)`, für den Wetter-Merker (gesetzt in Phase A) der
Laufbeginn. Dabei fiel ein Fehlalarm seit `0111` auf (`fehlerkatalog.md`, 23.09.2026).

**Wann Phase B im Backfill fertig ist — die Rechnung.** Gemessen an den Läufen 126–133
(15.–22.09.2026, vor den Betriebsberichten): Laufbeginn ~05:13, Import 1 h 33 – 1 h 56 (908–1.214
Aufgaben, beide Spuren), Phase B danach 12,5 min (22.09.: Importende 07:06, letzter Refresh
07:18). Dazu kommen die laufenden Tages- und Wochenberichte: 2 T-Berichte × 62 Betriebe, je Tag
einmal Erstabruf und einmal Nachlauf = ~250 Aufrufe, an Wochentagen mit fälligen Wochen bis ~430,
bei ~5,3 s also 22–38 min — falls die LINA-Spur die bindende ist. **Phase B ist damit gegen
07:20–08:00 fertig statt gegen 20:30.** Nicht gemessen, sondern gerechnet; nachzusehen in
`mart.sync_status.ableitungen_bis`. **Ausnahme: die erste Nacht nach dem Deploy** holt das ganze
21-Tage-Fenster auf einmal (~14 Tage × 124 + 2 Wochen × 186 ≈ 2.100 Aufrufe, ~3 h) — dann gegen
10:30.

**Tests.** `src/sync/phasen.test.ts`: am Quelltext, dass Phase C nach jeder Ableitung steht und
genau die drei Sichten danach auffrischt; mit `TEST_DATABASE_URL` gegen die Attrappe, dass Phase A
kein Nachladen zieht, C erst nach dem Stempel von B beginnt, das Budget respektiert, „nichts
geschafft" nicht `ok` ist, stumme Quellen aus B beim Schließen wirken und die Sperre über B hält.
`src/sync/betriebsbericht.test.ts`: welcher Betriebsbericht Nachladen ist, und dass geteilte
Fenster es erben.

## Zwei Phasen: die Dienste nebeneinander, die Ableitungen danach (24.08.2026)

> **Seit dem 23.09.2026 sind es drei Phasen** (Abschnitt darüber). Was hier steht, gilt für
> Phase A und B unverändert; neu ist, dass die LINA-Spur in Phase A nur das Tagesgeschäft zieht.


`sync.ts` war bis zum 24.08.2026 eine Kette von `await`s: erst der Import, dann
Yext, Handpflege, Bounti, dann alles Materialisierte. **Nur die Warteschlange
lief parallel, und auch die nur zweispurig.**

Nachgemessen an Lauf 101:

| Spur | von | bis | Dauer |
|---|---|---|---|
| FoodNotify | 05:06:52 | 07:03:52 | 1 h 57 |
| LINA (Berichte) | 05:06:51 | 08:30:14 | 3 h 23 |
| LINA (Ladenakte) | 08:30:25 | 15:14:49 | 6 h 44 |

Die FoodNotify-Spur stand nach zwei Stunden still und wartete acht Stunden;
Yext und Bounti warteten bis 15:15, um dann zwanzig Minuten zu arbeiten.

**Faustregel seitdem (Eugene): alle separaten Dienste parallelisieren.**

```text
  nachfuellen()                     Vorlauf: die Schlange füllen

  ── Phase A ── die Dienste, nebeneinander ───────────────
     workerLauf()   LINA-Spur ‖ FoodNotify-Spur
     yextNachlauf()
     bountiNachlauf()
     wetterNachlauf()
     pflegeNachlauf()               Handpflege + Feiertage/Schulferien
  ── Sammelpunkt: Promise.allSettled ─────────────────────

  ── Phase B ── die Ableitungen, seriell ─────────────────
     konzeptZuordnungNachlauf()     Betrieb → Marke (0144, nur wegen der Planerstatistik)
     zuordnungNachlauf()            Kostenstelle → Betrieb
     deckungsbeitrag · roundTable · auswahllisten · vergleichstag
     einkaufspreis · einkaufSichten · pflichtartikel · zulaufPruefen
```

**Was das bringt — und was nicht.** Der Lauf wird dadurch **nicht kürzer**: die
LINA-Spur trägt zehn von zehn Stunden, davon 6 h 40 allein die Belegzählung
*(Stand 24.08.; seit dem 01.09.2026 ist die Zählung gestaffelt und dieser Block
auf gut eine Stunde gefallen — siehe unten)*.
Was sich ändert:

1. Bewertungen, Schulungen, Wetter und Handnoten stehen um **05:30 statt 15:30**.
2. Sie gehen **nicht mehr verloren, wenn der Import abbricht.** 30 der bisher
   101 Läufe stehen auf `abgebrochen`; in jedem davon liefen die vier Dienste
   gar nicht, weil sie dahinter standen.

**Warum die Warteschlange trotzdem zweispurig bleibt.** LINA-Berichte und
Ladenakte sind derselbe Dienst — gleicher Host, gleiche Sitzung, gleiches Tempo
(Regel 3). Eine dritte Spur wäre nicht Parallelität, sondern doppeltes Tempo
gegen einen fremden Zugang. Die Faustregel sagt „separate Dienste", und die
Ladenakte ist keiner.

**Die Grenze zwischen den Phasen ist die Bedingung, an der alles hängt.** Yext
und die Handpflege schreiben Round-Table-Kennzahlen, und `mart.round_table_monat`
ist seit Migration `0039` materialisiert. Liefe der Refresh los, während die
beiden noch schreiben, trüge die Ampel die Note vom Vortag — derselbe Fehler wie
am 14.08.2026, nur als Wettlauf statt als Reihenfolge und damit nicht einmal
verlässlich reproduzierbar. `src/sync/phasen.test.ts` prüft am Quelltext, dass
jede Ableitung hinter dem Sammelpunkt steht und kein Dienst herausfällt.

**Der Preis, ehrlich genannt.** Yext und Bounti gleichen ihre Betriebszuordnung
einmal im Monat ab, und dieser Abgleich sieht `core.betrieb` künftig im Stand
des Laufbeginns statt nach dem Import. Ein Betrieb, der in dieser Nacht zuerst
auftaucht, bekäme seine Zuordnung erst beim nächsten Monatsabgleich. Gemessen:
seit Juli 2026 kam kein neuer Betrieb dazu, und der Fall stünde die ganze Zeit
in `mart.betrieb_ohne_yext` und `mart.bounti_ohne_betrieb` — beide hängen an
`mart.pruefung_uebersicht`.

**Die Verbindungen reichen.** Der Pool steht auf `max: 8`; jeder Zweig greift
seine Abfragen streng nacheinander ab, hält also höchstens eine Verbindung. Zwei
Worker-Spuren plus ~~vier~~ fünf Dienste (seit dem TPAPI-Dienst, `0149`) sind ~~sechs~~ sieben —
eine unter `max`. Ein weiterer Dienst füllt den Pool ganz aus; danach braucht es einen größeren.
Die Verbindung der Laufsperre zählt nicht mit, sie liegt außerhalb des Pools.

---

## Eine Schlange, zwei Schleifen, kein Modus-Unterschied

Es gibt **keinen** getrennten Backfill- und Sync-Modus. Beides sind Einträge in `sync.warteschlange`, die konstant und langsam abgearbeitet werden:

| Priorität | Bedeutung |
|---|---|
| 10 | Tagesberichte (gestern), täglich eingereiht — legen Betriebe und Artikel an |
| 12 | `analyticsFilterOptions` — braucht die Betriebe, liefert deren LINA-ID |
| 14 | `getKennzahlen` — braucht die LINA-ID |
| 20 | übrige Momentaufnahmen — brauchen den Artikelkatalog |
| 50 | Nacharbeit nach Fehlern — auch das Nachholen einer abweichenden Betriebsbericht-Gegenprobe (seit `0113`) |
| 85 | Betriebsberichte (seit `0113`) — konkurrieren **nicht** über die Priorität, siehe „Betriebsberichte" unten |
| 90 | Historie, rückwärts |

Seit `0116` entscheidet **nicht die Priorität**, ob ein Posten vor oder nach den Ableitungen
läuft, sondern `sync.warteschlange.nachladen` — siehe „Drei Phasen" oben. Die Priorität ordnet
weiter innerhalb einer Phase.

Aktuelle Daten können damit nie hinter dem Backfill verhungern, und es gibt nur einen Codepfad statt zweier, die auseinanderlaufen.

**Seit dem 19.08.2026 (Migration `0082`) arbeiten zwei Schleifen an dieser einen Schlange — eine je Anbieter.** LINA (Posten ohne `marke_key`, inklusive der `la:*`-Ladenakte) und FoodNotify (`marke_key IS NOT NULL`) laufen nebenläufig im selben Prozess; `sync.posten_holen(lauf, anbieter)` grenzt jede auf ihre Seite ein, zusammengeführt wird mit `Promise.allSettled`.

Der Grund ist gemessen: in Lauf 95 (18.08.2026) brauchte LINA 10 h 10 und FoodNotify 2 h 12, und weil sie sich eine Schleife teilten, dauerte der Lauf 12 h 17. FoodNotify stand in LINAs Taktpausen still — mit eigenem Takt und eigenem Budget. Aus der Summe wird jetzt das Maximum, der Lauf also rund zwei Stunden kürzer.

**Die Drosselung ändert sich dabei nicht.** Sie hängt an der Client-Instanz (`letzterRequest` ist ein Instanzfeld), und je Anbieter gibt es weiterhin genau eine Instanz mit genau einem Aufrufer. Jedes Anbietersystem sieht denselben Mindestabstand wie vorher. Die Advisory-Sperre bleibt eine je Prozess. **Die Grenze verläuft bei „ein Aufrufer je Client", nicht bei „eine Schleife"** — ein zweiter Worker desselben Anbieters wäre eine echte Ratenerhöhung und ist ausgeschlossen; Begründung in `entscheidungen.md`.

Was je Anbieter getrennt zählt: `fehlerInFolge` (sonst löschten FoodNotifys 20–60 Erfolge je LINA-Abruf LINAs Fehlerserie, und `ABBRUCH_NACH_FEHLERN` löste nie mehr aus), der reservierte Posten, die Notiz und die Tempomessung der Restschätzung. Was gemeinsam bleibt: die Zähler des Laufs, `MAX_POSTEN_PRO_LAUF`, das Arbeitsfenster, die Zugangssperre und ein eigener Zähler für Datenbankfehler beim Ziehen.

Die Restschätzung rechnet seither **je Anbieter das Bindende (Tempo oder Tagesrate) und danach das Maximum beider** — die alte Summenformel setzte voraus, dass beide sich eine Schleife teilen.

**12 und 14 sind keine Feinheit, sondern eine echte Kette.** Ein Tagesbericht legt die Betriebe an — ihr Schlüssel ist LINAs `encId`, und die kommt nur dort vor. `analyticsFilterOptions` heftet ihnen die *numerische* LINA-ID an, verbunden über den Namen, weil `encId` in dieser Antwort fehlt. Und `getKennzahlen` kennt Betriebe ausschließlich über diese Zahl. Reißt die Kette, meldet der Posten trotzdem `ok` und `core.kennzahlen_monat` bleibt leer — am 26.07.2026 sind so 7.860 BWA-Zeilen durchgefallen. Genauso still hängt `articleApi:franchise` am Artikelverkaufsbericht: es ordnet Warengruppen nur Artikeln zu, die `core.artikel` schon kennt.

Die Reihenfolge steht in `einreihPrioritaet()` in `src/lina/endpunkte.ts` und wird dort getestet. Zusätzlich schreibt der Lader es als `error` mit Handlungsanweisung, wenn keine einzige BWA-Zeile zugeordnet werden konnte — die Reihenfolge soll stimmen, aber ihr Bruch darf nicht mehr leise sein.

## Der tägliche Lauf holt ein Fenster, nicht einen Tag

**LINAs Konzernberichte füllen sich über mehrere Tage.** Am 26.07.2026 gegen die echte Instanz gemessen:

| Geschäftstag | Betriebe mit Umsatz | Netto |
|---|---|---|
| 25.07. | 0 | 0 € |
| 24.07. | 0 | 0 € |
| 23.07. | 0 | 0 € |
| 22.07. | 0 | 0 € |
| 21.07. | 21 | 13.268 € |
| 20.07. | 51 | 236.999 € |
| 19.07. | 55 | 351.168 € |
| 18.07. | 56 | 557.031 € |
| 17.07. | 56 | 399.054 € |

Ab dem 17.07. steht die Zahl der Betriebe stabil bei 56 — davor läuft sie hoch. Die Anlaufzeit beträgt also rund fünf bis sechs Tage.

„Gestern" zu holen liefert damit verlässlich Nullen. Und weil der Posten danach als erledigt gilt und `historie_einreihen()` bewusst nichts Erledigtes noch einmal einreiht, bliebe dieser Tag **für immer** auf null. Zahlen dieser Sorte sind schlimmer als fehlende: eine Lücke sieht man, eine Null nicht.

Deshalb reiht `--taeglich` die letzten `NACHZUEGLER_TAGE` (Voreinstellung 10) Geschäftstage ein. Die Zieltabellen sind Upserts, ein zweiter Abruf korrigiert den ersten also einfach. Kosten: 8 Endpunkte × 10 Tage = 80 Aufrufe am Tag, bei einem Tagesbudget von 6.000.

**`ON CONFLICT DO NOTHING` ist hier genau richtig — und zwar aus demselben Grund, aus dem es in `historie_einreihen()` genau falsch war.** Der Eindeutigkeitsindex ist partiell (`WHERE erledigt_am IS NULL`) und blockiert nur noch *offene* Posten. Für den Backfill hieß das: alles Erledigte wird erneut geholt, ein teurer Fehler. Für das Nachlauffenster heißt dasselbe: derselbe Tag wird nicht doppelt eingereiht, solange er noch aussteht, aber sehr wohl erneut, wenn er fertig ist. Genau das soll er.

## Wenn LINA dichtmacht

Der einzige Fall, den man nicht abwarten kann, sondern bauen muss — und der teuerste, wenn er falsch behandelt wird. **Es gibt genau einen Zugang, und eine Kontosperre wäre nicht rückgängig zu machen.**

Vier Signale gelten als Sperre:

| Signal | `art` | Basispause |
|---|---|---|
| HTTP 429 | `http_429` | `SPERRE_PAUSE_STUNDEN` (6) |
| HTTP 403 | `http_403` | 6 |
| HTML-Abwehrseite statt JSON (`captcha`, `cloudflare`, `access denied`, …) | `challenge` | 6 |
| die **Anmeldung** selbst schlägt fehl | `anmeldung` | `SPERRE_ANMELDUNG_STUNDEN` (24) |

**Die Sperre läuft von selbst ab.** Niemand muss etwas freigeben — nach einem Tag versucht es der Importer erneut. Ein Tag ist lang genug, dass eine Tagesbegrenzung bei LINA sicher zurückgesetzt ist, und kurz genug, dass der Rückstand aufholbar bleibt.

Ein `Retry-After`-Header gilt als **Untergrenze**. Die Pause verdoppelt sich je weiterer Sperre der letzten 24 Stunden, höchstens zweimal: 24 → 48 → 96 Stunden. Wer dreimal am Tag gesperrt wird, hat ein anderes Problem als wer einmal gesperrt wird — dann soll ein Mensch hinsehen, und dafür gibt es `/status`.

Was dann passiert:

1. **Der Posten bleibt offen.** Er wird *nicht* als `aufgegeben` quittiert, und sein verbrauchter Versuch wird zurückgegeben. Mit dem Zeitraum ist nichts verkehrt, nur mit dem Zugang — ihn abzuschreiben wäre eine Falschaussage über die Daten.
2. **Der Lauf endet sofort.** Nicht erst nach `ABBRUCH_NACH_FEHLERN`. Zehn weitere Anfragen gegen ein System, das gerade „nein" gesagt hat, sind genau das Gegenteil von dem, was man will.
3. **Die Pause steht in `sync.zugangssperre`**, nicht im Prozess. Sonst wäre sie beim nächsten Prozessstart wieder weg — dieselbe Lektion wie beim Tagesbudget. Bei einem **täglichen** Takt wiegt das schwerer, nicht leichter: was der Prozess vergisst, ist einen ganzen Tag lang vergessen.
4. **Der nächste Lauf nimmt gar keinen Kontakt auf.** Die Prüfung steht vor der Laufsperre und vor jeder Anmeldung: auch ein Login ist Kontakt.

**Beim Anmeldefehler wird in diesem Prozess kein zweites Mal angemeldet.** Bis zum 26.07.2026 tat der Code genau das — zehnmal in Folge, Lauf für Lauf wiederholt, gegen ein sperrbares Konto. Siehe `fehlerkatalog.md`.

Nachsehen und — wenn man nicht warten will — abkürzen:

```sql
SELECT * FROM mart.zugangssperre;          -- Erwartung: leer
SELECT sync.sperre_aufheben('eugene');     -- Abkürzung, nicht Bedingung
```

Das Aufheben ist **nicht nötig**. Wer es trotzdem tut, sollte sich vorher im Browser angemeldet und nachgesehen haben: blind aufzuheben schickt den Importer sofort zurück in dieselbe Sperre — und verlängert sie, weil die Verdopplung greift.

## Was ein Sync-Lauf synchron hält — vollständig aufgezählt

Nachgeprüft am 10.08.2026, weil die Frage gestellt wurde. **Ein** Zeitplan (`bun run sync`)
löst alles hier aus:

| Quelle | Was nachgezogen wird | Wie oft | Wo |
|---|---|---|---|
| **LINA** | jeder aktive Endpunkt mit Schrittweite *Tag*, über das Nachzügler-Fenster | jeder Lauf | `linaNachfuellen` |
| **LINA** | Jahresberichte des laufenden Jahres (BWA wird rückwirkend gebucht) | jeder Lauf | dito |
| **LINA** | Stammdaten-Momentaufnahmen | einmal je Kalendermonat | dito |
| **FoodNotify** | Betriebe, Kostenstellen, POS-Standorte | einmal je Kalendermonat | `foodnotifyNachfuellen` |
| **FoodNotify** | letzte Bestellseite je Kostenstelle → Köpfe und Positionen | jeder Lauf | dito |
| **FoodNotify** | letzte Inventurseite je Marke → Zählungen und Positionen | jeder Lauf | `inventurenNachfuellen` |
| **Yext** | Stände je Betrieb/Monat/Portal, Kennzahl, einzelne Bewertungen | alle 20 h | `yextNachlauf` |
| **Yext** | Themen, Antwortverhalten, Notenverteilung, Sichtbarkeit | alle 20 h | dito, seit 10.08.2026 |
| *abgeleitet* | Auswahllisten, Deckungsbeitrag, Round Table, Einkaufspreis-Prüfung | jeder Lauf | Nachläufe in `sync.ts` |

**LINA ist vollständig per Bauart, nicht per Pflege.** `linaNachfuellen` läuft über
`AKTIVE_ENDPUNKTE` und gruppiert nach Schrittweite — wer einen Endpunkt auf `aktiv: true`
stellt, bekommt das Nachziehen geschenkt. Es gibt hier keine zweite Liste, die man vergessen
könnte.

**FoodNotify und Yext sind es nicht.** Dort steht jeder Abruf einzeln im Quelltext, und
genau daraus ist am 10.08.2026 ein Fehler entstanden (`fehlerkatalog.md`: „Ein Importer, der
die Hälfte des Imports nicht kennt"). Für Yext hält das jetzt ein Test fest
(`src/yext/nachlauf.test.ts`): jede exportierte `*Laden`- oder `*Fuellen`-Funktion muss im
Nachlauf vorkommen, sonst schlägt er fehl.

### Was der Sync ausdrücklich NICHT tut

Die beiden **Backfills** — `einreihen --historie` und `einreihen --foodnotify` — bleiben
Handarbeit. Das ist keine Lücke, sondern eine Entscheidung: sie stellen Zehntausende Posten
ein, und das soll eine Entscheidung sein, kein Nebeneffekt eines Neustarts. Der laufende
Abgleich holt das jeweils neue Ende der Liste; der Backfill holt ihren Anfang.

## Wann jemand hinsehen muss: `/status`

Der Container läuft über `health.ts` und beantwortet zwei **verschiedene** Fragen an zwei Endpunkten. Sie zu vermischen wäre gefährlich:

| Endpunkt | Frage | Wer fragt | 503 wann |
|---|---|---|---|
| `/health` | Lebt der Container, ist die Datenbank da? | Docker/Dokploy-Health-Check | **nur** wenn die Datenbank weg ist |
| `/status` | Läuft der Import, wie er soll? | Monitoring (Uptime Kuma, Better Stack, Dokploy-Benachrichtigung) | wenn ein Mensch hinsehen sollte |

**`/health` darf nur rot werden, wenn ein Neustart hilft.** Bei einer Zugangssperre hilft er nicht — er macht es schlimmer: Dokploy drehte den Container im Kreis, während LINA ohnehin gerade nichts von uns hören will.

`/status` prüft unter anderem diese Dinge (vollständig in `src/status.ts`) und sagt zu jedem, was daraus folgt:

| Prüfung | Stufe | wann |
|---|---|---|
| `zugang` | Warnung / **Störung** | Sperre aktiv. Störung nur beim Anmeldefall — der kann ein gesperrtes Konto bedeuten |
| `fortschritt` | **Störung** | seit `STATUS_STILLSTAND_STUNDEN` (3) kein Posten erledigt, obwohl fällige Arbeit da ist |
| `laeufe` | **Störung** | die letzten drei Läufe sind fehlgeschlagen |
| `aufgegebene_posten` | Warnung | in 24 h wurde ein Zeitraum endgültig aufgegeben — der fehlt dauerhaft |
| `zulauf` | Warnung / **Störung** | eine erwartete Quelle bekommt keinen Zulauf mehr. Störung, wenn der Importer sie gar nicht mehr abfragt — das ist ein Baufehler, kein Ausfall |
| `schema` | Warnung | LINA liefert etwas anderes als erwartet |
| `bwa_bruecke` | Warnung | aktive Betriebe ohne LINA-ID — sie tauchen in keiner BWA-Auswertung auf |
| `bwa_fortschritt` | Warnung | die **Spitze** steht mehr als `STATUS_BWA_RUECKSTAND_MONATE` (3) Monate zurück — Verdacht auf fehlende BWA-Rechte, denn dann liefert `getKennzahlen` kommentarlos Nullen |
| `dashboard_filter` | Warnung | die Auswahllisten der Metabase-Filter kennen nicht mehr alle Betriebe — ein fehlender Betrieb im Dropdown fällt sonst niemandem auf |
| `materialisierung` | Warnung | eine materialisierte Sicht ist älter als der letzte Lauf — oder hängt an gar keinem Nachlauf. Die Refreshes werfen nie, ein gescheiterter sah bis `0091` aus wie ein gelungener Lauf |
| `yext` | Warnung | der Yext-Nachlauf hängt (> 48 h), oder er läuft und die **Analytics-Tabellen sind leer** |
| `speicher` | Warnung / **Störung** | seit `0152`: Warnung bei `beobachten` (Warnschwelle in unter 60 Tagen) und vor der allerersten Messung; Störung bei `hochskalieren`, `dringend`, `falsche platte` und einer Messung, die älter als 48 h ist. Abschnitt „Der Speicherwächter" unten |

`warnung` bleibt bei **HTTP 200**: Dinge, die man wissen sollte, wecken niemanden nachts. Nur `stoerung` gibt 503.

Drei Entwurfsentscheidungen, die den Alarm brauchbar halten:

* **Ruht der Zugang, meldet `fortschritt` keinen Stillstand.** Zwei Alarme für dieselbe Ursache sind einer zu viel.
* **Jede Prüfung liefert `naechster_schritt` mit.** Ein Alarm ohne Handlungsanweisung kostet nur Zeit — meist steht dort direkt das SQL, das man als Nächstes braucht.
* **`bwa_fortschritt` misst die Spitze, nicht die Nachzügler.** Dass einzelne Betriebe hinterherhängen, ist Normalzustand — am 26.07.2026 hatten 62 von 141 nie eine gebuchte BWA, und 38 der 69 buchenden lagen einen Monat zurück. Wer darauf alarmiert, hat eine dauerhaft gelbe Ampel, und die liest nach zwei Wochen niemand mehr. Die Namen stehen in `mart.bwa_rueckstand`, wenn jemand sie sucht.

Einrichten: einen HTTP-Monitor auf `https://<host>/status` legen, Intervall 5–15 Minuten. Er schlägt bei 503 an. Der Rumpf ist JSON und lässt sich in die Benachrichtigung übernehmen.

Alle vier Fälle sind im Ende-zu-Ende-Test nachgestellt — die Attrappe kann auf Kommando sperren (`sperreAb`, `sperreArt`, `retryAfter`). Geprüft wird nicht nur, dass der Lauf endet, sondern **wie oft danach noch angeklopft wird**. Die richtige Antwort ist: kein einziges Mal.

## Die Statusmeldung in den Channel (`src/meldung.ts`, 04.11.2026)

Nach jedem Nachtlauf schickt `bun run sync` den `/status`-Bericht als Nachricht in einen
kChat-Channel (Infomaniak, dahinter Mattermost): Titel mit Ampelzeichen, Laufzeit und ab wann die
Dashboards aktuell sind, eine Tabelle der Befunde (Störung vor Warnung, 🆕 für alles, was in der
letzten Meldung noch nicht stand), darunter „Was zu tun ist" mit dem nächsten Schritt je Befund
und eine Zeile mit allen Prüfungen ohne Befund. Bricht der Lauf ab, kommt die Nachricht trotzdem,
mit dem Fehlertext.

**Dieselben Prüfungen wie `/status`, keine eigenen.** Die Nachricht formatiert nur
(`nachrichtBauen()`, rein und getestet in `src/meldung.test.ts`).

**Der ausgebliebene Lauf.** Den kann der Lauf nicht selbst melden. `health.ts` prüft deshalb
stündlich, ob seit `STATUS_AUSFALL_STUNDEN` (30) kein Lauf abgeschlossen wurde oder einer so lange
arbeitet, und meldet das einmal je Lauf (Merker `status_meldung_ausfall`).

| Variable | Bedeutung |
|---|---|
| `STATUS_WEBHOOK_URL` | Eingehender Webhook des Channels. Fehlt sie, wird nichts gesendet. Wird nie geloggt — wer sie kennt, schreibt in den Channel |
| `STATUS_AUSFALL_STUNDEN` | Ab wann der Wächter einen ausgebliebenen Lauf meldet (Standard 30) |

Probe von Hand im Container: `bun run status-melden` schickt eine als Test gekennzeichnete
Nachricht für den jüngsten Lauf, ohne den Merker für 🆕 zu verändern.

**Warum eine Nachricht und kein öffentlicher Endpunkt** (Eugene, 04.11.2026): Einen Endpunkt muss
jemand aufrufen, eine Nachricht kommt von selbst, und ihr Ausbleiben fällt auf. `/status` von außen
erreichbar zu machen hieße, Betriebszahlen ohne Anmeldung ins Netz zu stellen. Die Dokploy-Adresse
`…sslip.io/status` ist es am 04.11.2026 noch.

## Was ein laufender Import von sich zeigt

Erfolge gingen früher nach `debug`. Zwischen zwei Posten liegen 20 bis 40 Sekunden, ein Backfill war auf `info` also stundenlang vollkommen still und von einem Hänger nicht zu unterscheiden — am 26.07.2026 wurde deshalb ein intakter Lauf für tot gehalten und abgebrochen.

Es gibt jetzt eine Fortschrittszeile mit Endpunkt, Zeitraum, Zeilen, Position im Lauf, offener Schlange und geschätzter Restdauer. `FORTSCHRITT_ALLE` steuert die Häufigkeit; die Voreinstellung unterscheidet lokal von Produktion, ohne dass jemand etwas setzen muss:

| Umgebung | Voreinstellung | Wirkung |
|---|---|---|
| Terminal (TTY) | 1 | jede Zeile — da will jemand zusehen |
| Container | 50 | etwa alle 25 Minuten ein Lebenszeichen |
| `FORTSCHRITT_ALLE=0` | — | aus |

Die Restdauer kommt aus dem **tatsächlich gemessenen** Tempo dieses Laufs, nicht aus dem eingestellten Takt. Sie schwankt deshalb am Anfang und wird nach ein paar Dutzend Posten belastbar — dafür bleibt sie ehrlich, wenn LINA langsamer antwortet als gedacht.

`sync.posten_holen()` reserviert mit `FOR UPDATE SKIP LOCKED` — aktuell läuft nur ein Worker, aber die Sperre kostet nichts und erspart einen späteren Umbau. `sync.haengende_posten_freigeben()` räumt Reservierungen auf, die ein Absturz hinterlassen hat.

## Momentaufnahmen — die dritte Sorte Posten

Berichte und Momentaufnahmen sind fachlich verschiedene Dinge, und der Unterschied ist nicht kosmetisch:

| | Bericht | Momentaufnahme |
|---|---|---|
| Zeitbezug | ein Tag/Monat/Jahr, abgeschlossener Fakt | nur „jetzt" |
| Wiederholung | liefert in fünf Jahren dasselbe | LINA **überschreibt**, alter Stand ist weg |
| Einreihung | täglich bzw. jährlich | monatlich, auf den Monatsersten |
| Backfill | ja | **nein** — rückwärts existiert nichts |

Betroffen sind die sieben Stammdaten-Endpunkte (`schrittweite: 'momentaufnahme'`, `ebene: 'stamm'`): `articleApi:franchise`, `analyticsFilterOptions`, `wawi:items`, `wawi:suppliers`, `wawi:units`, `wawi:orders`, `wawi:inventory`. Zusammen kosten sie sieben Anfragen im Monat.

**Warum das überhaupt gebaut wurde:** Eine Verkaufsmenge ohne den Einkaufspreis und die Warengruppe, die *damals* galten, ist eine Zahl ohne Bedeutung. `prices[].updated` verrät nur, wann zuletzt geändert wurde — nicht, was vorher galt. **Was heute nicht gesichert wird, ist rückwirkend nicht nachholbar.** Genau derselbe Fehler steckte bis `0007` im eigenen Schema, wo `core.artikel` den `fixer_we` überschrieb.

`--historie` überspringt diese Endpunkte ausdrücklich und protokolliert das. Ein Backfill über sie würde hundertmal denselben heutigen Stand holen und die Historie trotzdem nicht herstellen.

Drei Eigenheiten, die beim Bau Zeit gekostet haben und deshalb im Code festgenagelt sind:

- **`artnr`, nicht `id`.** `articleApi` liefert beides; nur `artnr` trifft die Artikelnummern des Verkaufsberichts. Gemessen: 3 von 3 gegen 0 von 3, verschiedene Zahlenräume (`id 19324` vs. `artnr 300213`).
- **`prices` ist mal Objekt, mal leeres Array.** PHPs `json_encode` macht aus einem leeren Array `[]` und erst aus einem gefüllten assoziativen Array `{}`. 594 Waren mit Objekt, 304 mit `[]`, kein einziger gefüllter Array-Fall. Ohne diesen Zweig meldete jede Momentaufnahme eine Schemaabweichung.
- **Inventurtermine kommen mehrfach je Tag** — 11 Sätze auf 4 Tage, teils mit widersprüchlichem `isEditable`. Ohne Zusammenfassung scheitert der `INSERT` an „ON CONFLICT DO UPDATE command cannot affect row a second time". Zusammengefasst wird als „bearbeitbar, wenn irgendeiner es sagt".

**Lieferanten laufen über eine Whitelist.** Die Antwort hat 28 Felder, darunter `ustid`, `hrb`, `kreditor`, `gegenkonto*`, `tel`, `email` und die Anschrift von 540 Geschäftspartnern. Gespeichert werden fünf: ID, Name, aktiv, Mindestbestellwert, Liefertage. Durchgesetzt wird das in `transform.lieferanten()` — namentliches Auslesen, **kein Spread**; ein `...rest` hätte hier den gegenteiligen Effekt. Ein Test in `transform.test.ts` und einer im Ende-zu-Ende-Test nageln es fest, letzterer sogar auf Ebene der Tabellenspalten.

Der Grund ist seit dem 11.08.2026 **nicht mehr Datenminimierung als Grundsatz** (die Regel ist aufgehoben, siehe `entscheidungen.md`), sondern schlicht: Steuer- und Bankdaten von Geschäftspartnern beantworten keine Kennzahl. Braucht eine Auswertung eines dieser Felder, wird die Whitelist erweitert — dann aber Transformation **und** beide Tests gemeinsam.

## Drosselung

Die Drosselung ist keine Höflichkeit, sondern das, was die Integration am Leben hält: kein offizieller Zugang, keine dokumentierten Limits, **keine Rate-Limit-Header** (in Phase 1 geprüft — es gibt schlicht keine).

| Variable | Vorgabe | Wirkung |
|---|---|---|
| `TAKT_MIN_MS` / `TAKT_MAX_MS` | 20.000 / 40.000 | zufällige Pause je Request, kein fester Rhythmus |
| `TAGESBUDGET` | 6.000 | harte Obergrenze je Kalendertag (UTC), **laufübergreifend** |
| `FENSTER_VON_STUNDE` / `_BIS_` | 0 / 24 | durchgehend — das Arbeitsfenster ist entfallen, siehe `entscheidungen.md` |
| `ANFRAGE_TIMEOUT_MS` | 60.000 | Zeitlimit je Anfrage; ohne das hängt ein stummer Server den Worker auf |
| `MAX_VERSUCHE` | 4 | danach wird ein Posten aufgegeben |
| `FN_POSITIONEN_MAX_NAECHTE` | 10 | `fn:bestellpositionen` mit HTTP 500: eine Wiedervorlage je **Nacht**, so viele Nächte (10.09.2026) |
| `NULLTAGE_JE_LAUF` | 30 | Geschäftstage, die ein Lauf höchstens als Nulltage nachholt (`mart.umsatztag_luecke`, 10.09.2026) |
| `LOCHTAGE_JE_LAUF` | 10 | Geschäftstage, die ein Lauf höchstens als Lochtage nachholt (`mart.umsatz_lochtag`, 14.09.2026) — beide Berichte leer, alle Tagesberichte neu |
| `NACHLESE_JE_LAUF` | 100 | Tage, die ein Lauf höchstens als monatliche Nachlese einreiht (10.09.2026) |
| `ABBRUCH_NACH_FEHLERN` | 10 | Fehler in Folge → Lauf stoppt |

**Nicht nachts abschalten.** Die frühere Begründung war, ein Client um drei Uhr früh sei im Log ein Ausreißer. Das stimmt — aber ein Gerät, das jeden Abend schlagartig verstummt und morgens wieder anspringt, ist eine deutlichere Kante als ein gleichmäßiges Rinnsal. Was das Tempo begrenzt, sind `TAKT_*` und `TAGESBUDGET`, nicht die Uhrzeit.

**Das Budget zählt über Läufe hinweg.** `LinaClient.budgetLaden()` holt beim Laufstart die heutigen Zeilen aus `sync.aufgabe`. Bis zum 26.07.2026 lag der Zähler nur im Arbeitsspeicher — und weil jeder Lauf ein frisch startender Prozess ist, begann er bei jedem Start wieder bei null. Die Bremse war wirkungslos, was nur deshalb nicht auffiel, weil der Takt sie ohnehin nie erreichen ließ.

Die tatsächlich gewartete Zeit steht je Aufruf in `sync.aufgabe.wartezeit_ms` — die Drosselung ist damit im Nachhinein prüfbar, nicht nur behauptet. Nachgemessen am 26.07.2026 über 526 Aufrufe: **623 ms Antwortzeit gegen 30.228 ms Warten, also 98 % Leerlauf.** Der Engpass ist ausschließlich die selbst gesetzte Pause; an der Zahl der Anfragen lässt sich nichts sparen, weil eine Antwort bereits alle 141 Betriebe enthält.

**Den Takt zu senken ist eine bewusste Entscheidung, keine Optimierung.** Es gibt genau einen Zugang, und eine Sperre wäre nicht rückgängig zu machen. Für einen beaufsichtigten Backfill ist ein schnellerer Takt vertretbar — dann aber über Umgebungsvariablen für diesen einen Lauf, nicht als neue Vorgabe in `src/config.ts`.

Wiedervorlage nach Fehlern: exponentiell mit Jitter, gedeckelt bei sechs Stunden. Nie im festen Takt nachfassen. **Ausnahme seit 10.09.2026:** HTTP 500 auf `fn:bestellpositionen` wird in der nächsten Nacht wiedervorgelegt, `FN_POSITIONEN_MAX_NAECHTE` Nächte lang — der 500 dieser Ressource hält Tage an (287 von 318 kamen am Tag 9–11), Minuten-Wiedervorlagen verbrauchten nur Versuche.

## Drei Fehlerarten, die auseinandergehalten werden

| | Bedeutung | Reaktion |
|---|---|---|
| `ok` | Daten da | schreiben, quittieren |
| **`keine_daten`** | HTTP 500 **mit leerem Body** — der Betrieb hat für diesen Bericht nichts | quittieren, **kein Retry** |
| `fehler` | alles andere | Wiedervorlage oder aufgeben |

Der mittlere Fall ist der wichtigste: Er sieht wie ein Serverfehler aus, ist aber Normalzustand. Ein Retry darauf läuft in eine Endlosschleife.

Anmeldefehler werden **nie** wiederholt — falsche Zugangsdaten mehrfach zu senden ist der schnellste Weg zu einer Kontosperre.

## Session

LINA kennt keine API-Schlüssel und kein OAuth, nur Formular-Login und ein httpOnly-Sessioncookie. Der Service meldet sich mit `LINA_USER` / `LINA_PASSWORD` an und hält das Cookie **nur im Speicher** — nichts auf Platte, nichts in die Datenbank, nichts ins Log.

### Der Anmeldeablauf

Aus `/js/common/login.js` rekonstruiert, nachdem der erste echte Lauf mit `Login 200, Probe 302` gescheitert war. Das sichtbare Formular führt in drei Punkten in die Irre:

| | Was das Formular nahelegt | Was tatsächlich passiert |
|---|---|---|
| Ziel | POST auf `/login` (kein `action`-Attribut) | POST auf **`/common/index/dologin`** |
| Passwort | Klartext | **MD5-Hex** (`hex_md5(password)`) |
| Felder | `source`, `username`, `password`, `system` | **genau** `username`, `password`, `secret`, `system` |

Das `secret` sind 64 Hex-Zeichen, die als `window.secret` in der Loginseite stehen, je Aufruf neu vergeben und nur einmal akzeptiert werden. Die Loginseite muss deshalb **vor jeder** Anmeldung geholt werden — sie setzt in einem Aufruf das Sessioncookie und liefert das `secret`.

`source` gehört **nicht** in den POST. `login.js` liest es zwar aus dem Formular, benutzt es aber nur, um zu entscheiden, wohin der Browser nach dem Erfolg springt.

#### Die Antwort auf `dologin`

`login.js` fordert `dataType: "json"` an und entscheidet an `response.status === "SUCCESS"`. **LINA antwortet immer mit HTTP 200 und JSON — auch im Fehlerfall.** Der Statuscode taugt hier zu gar nichts:

```json
{"status":"SUCCESS","url":"\/common\/dashboard\/index"}
{"status":"ERROR","message":"Benutzername oder Passwort ist falsch!"}
```

Im Fehlerfall zeigt `login.js` `message` dem Nutzer wörtlich an. **Diese Meldung ist die verlässlichste Auskunft, die es an dieser Stelle gibt, und `src/lina/auth.ts` reicht sie wörtlich in den Fehler durch.** Bis zum 25.07.2026 stand dort nur die Länge der Antwort („Antwort 69 Bytes"), was die eigentliche Ursache als Hash- und Systemproblem getarnt hat.

Zusätzlich geprüft wird danach, ob `/common/api/account` JSON liefert: `status: SUCCESS` heißt nur, dass der Passwortschritt anerkannt wurde, nicht, dass die Sitzung nutzbar ist.

#### Zwei-Faktor-Authentifizierung

`login.js` enthält `one_doTwoFa()`, das einen Code an **`/common/index/dotwofaauth`** postet. Auf der anonym geholten Loginseite ist die Maske nicht enthalten — sie kommt erst nach dem Passwortschritt. Für unseren Zugang war sie bisher nie aktiv.

Falls sie es wird, sieht das so aus: `dologin` meldet `SUCCESS`, `/common/api/account` antwortet trotzdem mit 401. `auth.ts` erkennt genau diese Kombination und sagt es explizit. **Unbeaufsichtigt ist ein zweiter Faktor nicht bedienbar** — der Dienst braucht dann einen Zugang ohne 2FA.

#### Hashverfahren

SHA-256 steht in LINAs Code auskommentiert vorbereitet (`//var passwordHidden = forge_sha256(password);`, die Loginseite lädt `sha256.js` bereits mit). Aktiv ist MD5. Stellt LINA um, reicht `LINA_PASSWORD_HASH=sha256` — Code bleibt unverändert.

`src/lina/mock.ts` bildet diesen Ablauf streng nach und lehnt ab, was das echte LINA ablehnt. Sonst würde der Ende-zu-Ende-Test einen Anmeldeablauf grün melden, den es so nicht gibt — genau der Fall, der zu dem gescheiterten ersten Lauf führte.

**Die Attrappe hatte selbst diesen Fehler:** Sie antwortete auf einen fehlgeschlagenen `dologin` mit HTML und auf einen erfolgreichen mit `302`. Das echte LINA schickt beides nie — es ist immer 200 mit JSON. Der Test war damit grün auf einem Ablauf, den es nicht gibt. Seit dem 25.07.2026 antwortet die Attrappe mit demselben JSON wie das Original.

### Widerlegte Annahmen zum Anmeldeablauf

Der wertvollste Teil dieses Abschnitts. Stand 25.07.2026, nach drei gescheiterten Läufen (`Login 200, Probe 401`):

| Annahme | Befund |
|---|---|
| Der Statuscode von `dologin` sagt etwas aus | **Nein.** Immer 200, Erfolg wie Misserfolg. Nur `status` im JSON zählt. |
| Ein Fehlschlag liefert HTML | **Nein.** JSON, mit einer verwertbaren `message`. Die Attrappe behauptete das Gegenteil. |
| `Probe 401` deutet auf ein Transportproblem | **Nein.** Der Transport war in Ordnung; LINA lehnte die Zugangsdaten ab und sagte das auch. |
| `LINA_PASSWORD_HASH` könnte falsch sein | **Nein.** `login.js` nutzt unverändert `hex_md5`. Eine alte, nicht mehr gelesene Variable `LINA_PASSWORD_SHA256=true` in der `.env` hatte diese Fährte gelegt. |
| Node-MD5 und LINAs `hex_md5` könnten sich unterscheiden | **Hier nicht.** Paul-Johnstons `md5.js` gibt es in einer UTF-8- und einer Latin-1-Variante; für **reines ASCII sind beide byte-identisch** mit Node. Nur bei Zeichen jenseits von ASCII wäre das eine echte Fehlerquelle. |
| `system` könnte falsch sein | **Nein.** `a360` ist korrekt. |
| Die Zugangsdaten in der `.env` sind falsch | **Nein — sie kamen nur nie vollständig an.** Siehe unten. Das war die Ursache. |

#### Die eigentliche Ursache: die `.env` verstümmelte das Passwort

Das Passwort war korrekt. Es erreichte LINA nur nie vollständig.

In der `.env` stand es **unquotiert** und enthielt `$` und `#`. Bun macht daraus zwei Dinge, beide still und ohne Warnung:

1. `$name` wird als Variable **expandiert** — ist sie unbekannt, verschwindet der Ausdruck ersatzlos. Das passiert **auch in einfachen Anführungszeichen**; Quotieren allein genügt bei Bun also nicht.
2. `#` beginnt einen **Kommentar** — alles dahinter fällt weg.

Aus 25 Zeichen wurden so 9. Der Importer schickte brav den MD5 dieses Fragments, und LINA antwortete völlig zu Recht „Benutzername oder Passwort ist falsch!". Die Meldung stimmte die ganze Zeit — nur nicht über das, was vermutet wurde.

Richtig ist **Anführungszeichen und `\$`** (alle vier Werte nachgemessen):

```bash
FALSCH:   LINA_PASSWORD=Ab$cdef1ghi&!jklm#nopqrs2       ->  8 Zeichen
FALSCH:   LINA_PASSWORD='Ab$cdef1ghi&!jklm#nopqrs2'     -> 16 (Quotes allein: $ expandiert doch)
FALSCH:   LINA_PASSWORD=Ab\$cdef1ghi&!jklm#nopqrs2      -> 17 (Maskierung allein: # kommentiert doch)
RICHTIG:  LINA_PASSWORD='Ab\$cdef1ghi&!jklm#nopqrs2'    -> 25
```

Damit das nie wieder tagelang sucht, loggt der Start jetzt `passwortLaenge` (die Länge, nie den Wert). Stimmt die Zahl nicht mit dem tatsächlichen Passwort überein, ist der Wert verstümmelt — sichtbar in der ersten Logzeile statt nach drei Fehlanmeldungen. Am selben Tag hat genau diese Zeile eine kaputte Nachbearbeitung abgefangen, bevor ein Request rausging.

Die Lehre, zweifach:

* Die Ursache stand von Anfang an wörtlich in der Antwort. Sie wurde nur weggeworfen, bevor sie jemand lesen konnte. **Wenn ein Fremdsystem eine Fehlermeldung mitschickt, gehört sie in den eigenen Fehler** — jede selbstgebaute Prüfreihenfolge daneben ist Raterei.
* **Ein Geheimnis, das man nie zu Gesicht bekommt, muss man an seiner Form prüfen.** Länge, Zeichenklassen, Rundreise durch den Parser — das verrät nichts und hätte hier sofort gereicht.

### Neuanmeldung

Es wird nicht vorsorglich neu angemeldet. Erst wenn eine Antwort erkennbar abgelaufen ist (HTML statt JSON, Weiterleitung auf `/login`), wird einmal neu angemeldet und der Aufruf wiederholt. Eine Anmeldung pro Tag fällt nicht auf, Anmeldungen im Minutentakt schon. Parallele Anmeldeversuche teilen sich eine Promise.

### Wie sich der Client ausgibt

Voreingestellt ist **aktuelles Chrome Stable auf Windows 10/11** — die häufigste Kombination in einem deutschen Firmennetz und damit die, die in keinem Log auffällt.

Entscheidend ist nicht die Kennung allein, sondern dass alles zusammenpasst. Chrome schickt auf HTTPS immer Client-Hints (`sec-ch-ua`, `sec-ch-ua-platform`, `sec-ch-ua-mobile`) und Fetch-Metadaten (`sec-fetch-dest/mode/site`) mit. Ein Aufruf mit Chrome-Kennung, aber ohne diese Header, ist auffälliger als einer ganz ohne Kennung — die Kombination gibt es bei keinem echten Browser. `src/lina/auth.ts` unterscheidet deshalb dieselben zwei Fälle wie Chrome: Seitenaufruf (`dokument`, beim Holen der Loginseite) und Hintergrundaufruf (`xhr`, alles andere).

Die Versionsnummer in `sec-ch-ua` wird aus `LINA_USER_AGENT` gelesen, nicht separat gepflegt — sonst widersprächen sich Kennung und Hints nach der ersten Änderung. Wird die Kennung angehoben, ziehen die Hints automatisch nach. **Nicht auf eine ältere Version zurückstellen:** Chrome aktualisiert sich still, eine ein Jahr alte Version fällt mehr auf als gar keine Angabe.

Der `Zugang` (Basis-URL, Benutzer, Passwort, Hashverfahren, System, Kennung) wird der `LinaSession` als Wert übergeben, nicht aus der globalen Konfiguration gelesen. Das macht ihn testbar — und hält die Tür für die Idee offen, dass sich später jeder Nutzer mit seinen eigenen LINA-Zugangsdaten anmeldet.

## Berichtsregister

`src/lina/endpunkte.ts` ist die einzige Stelle, an der steht, welche Berichte geholt werden, wie ihre Parameter aussehen und in welcher Schrittweite sie eingereiht werden. Ein neuer Bericht ist ein Eintrag, kein Codeumbau.

Deaktiviert eingetragen und begründet: `getReport:38` (Stornobericht — wird bei Concept Family nicht genutzt) und `getReport:97`.

Zwei Ebenen mit unterschiedlichem Datumsformat:
- Konzern `/intranet/analytics/…` — alle 141 Betriebe je Antwort, `01.06.2026`
- Betrieb `/finanzen/analytics/…` — ein Betrieb je Antwort (`storeId`), `1.6.2026` **ohne führende Null**

## Transformationen

`src/transform/index.ts` enthält reine Funktionen: JSON rein, Zeilen raus. Kein Datenbankzugriff, keine Uhr, kein Zufall — deshalb testbar. Die Tests laufen gegen die **echten** anonymisierten Antworten aus der Exploration (`docs/payloads/`, identisch mit `src/transform/fixtures/`).

Fallstricke, die dort abgefangen werden:
- **Kennzahlen deduplizieren:** Sicherheitsnetz über den Betriebsschlüssel. Erwartet wird ein Vorkommen je Betrieb; der Name „Karlsruhe" taucht zwar fünfmal auf, das sind aber fünf Restaurants mit fünf Schlüsseln. Käme ein Schlüssel doch doppelt, vervielfachten sich die Werte still.
- ~~**Stunden 0–7 gehören zum Vortag** (Geschäftstag 08:00–07:59).~~ **Alle 24 Stunden gehören zum abgefragten Tag** (seit `0138`, 26.10.2026). LINAs Antwort für den Tag D ist schon der Geschäftstag D (08:00–07:59), die Stunden 0–7 sind sein Ende. Die alte Regel rechnete die Tagesgrenze ein zweites Mal ein und stellte die Nacht einen Tag zu früh.
- **Artikel ohne Verkauf überspringen:** sonst 141 × 6.451 Zeilen pro Tag statt der tatsächlich verkauften.
- **`avgTicket`/`avgGuest` kommen fertig** — nicht selbst aus Umsatz/Rechnungen rechnen, das weicht bei Nullwerten ab.

## Schreiben

`src/sync/laden.ts` schreibt in **einer** Transaktion: erst `raw.api_antwort`, dann Stammdaten, dann `core`. Entweder ein Posten ist ganz da oder gar nicht.

Weicht die Struktur vom zod-Schema ab, wird **nicht verworfen** — die Daten landen trotzdem im Raw-Layer, und die Abweichung geht nach `sync.schema_abweichung`. Nachträglich transformieren geht jederzeit, ohne LINA anzufassen.

## Tests

39 Tests, wiederholbar:

- **Transformationen** gegen die echten Payloads
- **Zeitfunktionen** als Kreuzprobe gegen die SQL-Gegenstücke, inklusive beider Zeitumstellungen und mit absichtlich falsch gesetztem `TZ`
- **Arbeitsfenster** — hier saß ein echter Bug (siehe unten)
- **Ende-zu-Ende** gegen `src/lina/mock.ts`: Warteschlange → Client → Transformation → `core`. Die Attrappe bildet LINAs Eigenheiten nach, nicht ein ideales API: Formular-Login, Sessionablauf mitten im Lauf, HTTP 500 mit leerem Body.

Der Ende-zu-Ende-Test braucht `TEST_DATABASE_URL`; ohne die Variable wird er übersprungen.

### Zwei Bugs, die dieser Test gefunden hat

1. **`Intl.DateTimeFormat` mit `de-DE`** liefert bei reiner Stundenausgabe `"22 Uhr"`. `Number()` darauf ist `NaN`, damit war das Arbeitsfenster dauerhaft geschlossen und der Importer wäre nie gelaufen. Jetzt `formatToParts` mit `en-GB` — und ein eigener Test dafür.
2. **`date`-Spalten kommen als `Date`-Objekt zurück**, nicht als String. Alles, was ein ISO-Datum erwartet, lief in eine Ausnahme, bevor der erste Request rausging. Jetzt `alsIsoDatum()` am Übergang — und in `src/db/pool.ts` ist der DATE-Parser abgeschaltet, damit `pg` daraus gar nicht erst ein Date in Ortszeit baut (das kann den Tag verschieben).

## FoodNotify: Inventuren (`src/foodnotify/inventur.ts`, Stufe 4)

Diese Datei ist bisher LINA-lastig geschrieben; der ganze FoodNotify-Importer (`src/foodnotify/`, seit `0030`) fehlt hier noch als eigenes Kapitel — der vollständige Ablauf steht bislang nur in `docs/plan-foodnotify.md` §6 und in den Kommentaren von `src/foodnotify/laden.ts` selbst. Dieser Abschnitt deckt nur die **Inventuren** (B1) ab, den zuletzt gebauten Teil.

**Zwei neue Endpunkte** in `src/foodnotify/endpunkte.ts`:

| Endpunkt | Pfad | Besonderheit |
|---|---|---|
| `fn:inventuren` | `GET /api/erp/stocktakings?erpIds[]=…&page=N` | bündelt **alle** Kostenstellen einer Marke in einem Aufruf — anders als `fn:bestellungen`, das je Kostenstelle läuft |
| `fn:inventurpositionen` | `GET /api/erp/stocktakings/{uuid}/items` | `shopArticleId` zeigt auf `core.ware`, nicht auf `core.artikel` |

**Der Ablauf steuert sich wie bei Bestellungen selbst**, nur mit einer anderen Wurzel: `bun run einreihen --foodnotify-inventuren` reiht je Marke **einen** `fn:inventuren`-Posten (Seite 1) mit den `erpIds` aller aktuell bekannten Kostenstellen ein. Das Laden der ersten Seite (`src/foodnotify/laden.ts`) reiht dann selbstständig die übrigen Seiten ein (rückwärts, wie bei Bestellungen — neueste zuerst) und je gefundener Inventur einen `fn:inventurpositionen`-Posten. Ein Aufruf genügt, der Rest läuft von selbst.

**Bewusst kein eigener Schalter in `fn:kostenstellen`** — anders als `fn:bestellungen` wird `fn:inventuren` NICHT automatisch angestoßen, wenn die Kostenstellen einer Marke geladen werden. Grund: Inventuren lohnen praktisch nur bei Wilma Wunder (plan-foodnotify.md Stufe 4), ein automatischer Anstoß für alle vier Marken wäre unnötige Last ohne Gegenwert bei drei von vieren.

**Und kein Eintrag im laufenden Abgleich** (`src/sync/nachfuellen.ts`) — anders als Bestellungen, wo in jedem Lauf die jeweils letzte Seite je Kostenstelle nachgezogen wird. Begründung mit Zahlen: `docs/entscheidungen.md`, „Inventuren bleiben ein reiner Backfill".

**Die Antworthülle ist nicht gemessen, nur abgeleitet.** `/api/erp/stocktakings` folgt dem Pfadmuster `/api/erp/*`, für das drei andere Endpunkte die `{code,errors,isError,payload}`-Hülle bestätigt haben — aber der stocktakings-Pfad selbst wurde nie gegen das echte FoodNotify abgefragt (harte Regel, `AGENTS.md`). Mock und Tests bilden die plausibelste Form nach (`payload.data` + `payload.pagination`, dieselbe Schachtelung, an der die Exploration bei Wilma Wunder einmal gescheitert ist — `docs/foodnotify-api-inventar.md` §1). Der erste echte Abruf gehört von Hand geprüft, bevor jemand den geladenen Zeilen traut.

---

## `src/messen.ts` — Einzelmessungen ohne Warteschlange (11.08.2026)

`bun run lina-fragen <d1..d6>` stellt **einen** lesenden Aufruf gegen LINA und druckt Status,
Form, Größe und die ersten Zeichen der Antwort. Kein Schreibvorgang — weder in LINA
(Regel 1) noch in `raw.api_antwort`: `LinaClient.holen()` holt und gibt zurück, das Ablegen
macht `sync/laden.ts`, und das läuft hier nicht.

**Warum ein eigener Einstiegspunkt und kein Eintrag in `ENDPUNKTE`.** Was in `ENDPUNKTE`
steht, reiht `nachfuellen()` automatisch ein. Eine einmalige Messung soll genau das nicht
auslösen. Der Endpunkt wird deshalb ad hoc im Skript gebaut und ist `aktiv: false`.

**Was übernommen wird:** Drosselung, Tagesbudget, Arbeitsfenster und die
Anmelde-Notbremse aus Regel 7 — es ist derselbe `LinaClient` wie im Sync. Ein gescheiterter
Anmeldeversuch beendet den Lauf, statt ihn zu wiederholen.

**Warum die Deutung im Code steht und nicht in der Ausgabe entsteht.** Jede Messung führt
eine Liste „Antwort → Schlussfolgerung", die **vor** dem Aufruf feststeht und danach erneut
gedruckt wird. Wer den Schluss erst nach dem Ergebnis formuliert, findet immer einen.

Läuft nach Regel 7a **nur im Terminal des Nutzers**, nicht aus der Agentenumgebung.

---

## `src/belege.ts` — Belegdateien als Beispieldaten für das PIM (13.08.2026)

`bun run belege-herunterladen` zieht **Dateien** statt Zeilen: die PDFs aus LINAs
Belegarchiv und die darin eingebetteten E-Rechnungs-XML. Zweck ist ein Testkorpus für
die Matching-Pipeline des PIM bei brain.food — **kein Teil des nächtlichen Laufs**, kein
Eintrag in `ENDPUNKTE`, nichts, was `nachfuellen()` je einreiht.

Bis dahin galt der Satz aus `docs/lina-api-inventar-ladenakte.md` wörtlich: *keine einzige
Belegdatei heruntergeladen*. Mit `getBeleg` in `ERLAUBTE_PFADE` gilt er nicht mehr, und
das ist der Grund, warum der Eintrag dort einen längeren Kommentar trägt als die anderen
fünf: er ändert die Größenordnung dessen, was dieser Importer bewegen kann.

**Weg A, nicht Weg B.** Weg B (`/finanzen/document/filelistByBelegart`) lieferte `lineItems`
und `is_xrechnung` fertig strukturiert — Labels frei Haus. Er hängt am aktiven Mandanten,
und ein Mandantenwechsel ist ausgeschlossen: der Zugang steht auf CONCEPT FAMILY
Franchise AG und bleibt dort (Eugene, 13.08.2026). Bleibt Weg A, dieselbe Tür wie täglich.

**Was an die Stelle der Labels tritt.** Der Kopf jedes Belegs steht schon in
`core.buchungsbeleg` — Lieferant, Netto, MwSt-Aufteilung, Kreditor, Sachkonto, DATEV-GUID,
Bar/Küche. Er geht als `manifest.jsonl` mit. Positionen gibt es nur dort, wo eine E-Rechnung
im PDF steckt.

**Die Dateinamen-Heuristik ist eine Untergrenze, keine Erkennung.** 113 Belege heißen
„…zugferd…", aber ein ZUGFeRD-PDF muss das nicht. Erkannt wird deshalb erst nach dem
Laden, an den Bytes: jeder `stream…endstream`-Block wird ausgepackt und auf die
Wurzelelemente `CrossIndustryInvoice` (ZUGFeRD/Factur-X) und `Invoice` im UBL-Namensraum
(XRechnung) geprüft. XMP-Metadaten sind ebenfalls XML und werden ausdrücklich nicht
mitgezählt — sonst hielte der Lauf 300.000 Scans für E-Rechnungen.

**Auswahl aus der Produktion, Dateien von LINA.** Die lokale Datenbank ist ein Torso ohne
Belegarchiv; gelesen wird deshalb über Metabase `/api/dataset`, streng SELECT. Die Auswahl
ist sortiert statt zufällig — derselbe Aufruf liefert morgen denselben Korpus, sonst wäre er
als Testbestand wertlos. Gemessen am 13.08.2026: **1.585 Belege** (542 Lieferscheine,
113 E-Rechnungs-Verdacht, 930 gestreute Eingangsrechnungen).

**Zwei Befehle, kein Schalter.** `bun run belege-vorschau` rechnet nur — Zahl je Topf,
Obergrenze, geschätzte Dauer; `bun run belege-herunterladen` zieht. Zuerst entschied das
eine Umgebungsvariable, was die falsche Bauform ist: sie steht nicht im Befehl, den man
später im Verlauf wiederfindet, sie überlebt in der Shell den nächsten Aufruf, und wer sie
einmal gesetzt hat, zieht beim nächsten Lauf unbeabsichtigt erneut. Ohne Flagge passiert
jetzt das Harmlose. Fortsetzbar ist der Abzug ohnehin — was auf der Platte liegt, wird
übersprungen.

**Läuft nur lokal, nie auf dem Server.** Nichts startet es dort: der Container-CMD ist
`health.ts`, der Dokploy-Job ruft `bun run sync`. Es wäre auch der falsche Ort — die
Dateien sollen bei dem liegen, der die PIM-Pipeline baut, nicht im Container. Ablage ist
`./belege`, gitignoriert wie `examples/`.

Läuft nach Regel 7a **nur im Terminal des Nutzers**. Der Takt ist derselbe wie im Sync;
für den beaufsichtigten Lauf lässt er sich über `TAKT_MIN_MS`/`TAKT_MAX_MS` senken, aber
über Umgebungsvariablen für diesen einen Lauf — es gibt genau einen Zugang.

---

## Der Zulauf des Belegarchivs: zählen, dann holen (13.08.2026)

Bis zum 13.08.2026 hatte das Belegarchiv **einen Abzug und danach nichts mehr**. Was daran
falsch war und wie es aufgefallen ist, steht in `docs/fehlerkatalog.md`; hier steht, wie es
jetzt läuft.

**Zwei Endpunkte auf demselben Pfad.** `/intranet/ladenakte/beleglist` unterscheidet sich
nur durch `length`:

| Endpunkt | `length` | Antwort | schreibt |
|---|---|---|---|
| `la:belegzahl` | 1 | eine Zeile plus `recordsTotal` | eine Zeile `core.belegarchiv_bestand` (`quelle='zaehlung'`) |
| `la:belegliste` | 100.000 | der ganze Ordner | alle Belege plus `quelle='abzug'` |

**Der tägliche Ablauf.**

1. `belegzaehlungEinreihen()` stellt je Betrieb und Belegart eine Zählung ein — als **eine**
   `INSERT … SELECT` über das Kreuzprodukt `core.betrieb × core.belegart`, nicht als
   Schleife. Migration `0059` hat vorgeführt, was 262 Einzelprüfungen kosten: sieben Minuten
   Nachfüllzeit. Das Kreuzprodukt ist siebenmal so groß.
2. Der Worker holt die Zählung. `laLaden()` schreibt den Zählstand und vergleicht ihn mit
   `count(*)` aus `core.buchungsbeleg` für dasselbe Paar.
3. Weicht er ab **und** ist die Belegart freigegeben (`core.belegart.inhalt_holen`), reiht
   dieselbe Transaktion `la:belegliste` mit Priorität 93 nach. Der Worker holt sie im selben
   Lauf, weil 93 vor 95 liegt.

**Warum die Reihenfolge `ORDER BY lina_betrieb_id` zählt.** Der `storeId`-Token gilt je
Betrieb und hält gemessene 172 s (`src/ladenakte/token.ts`). Werden die Ordner eines Betriebs
nacheinander abgearbeitet, kostet er zwei Zusatzaufrufe je Betrieb statt zwei je Ordner —
262 statt 3.668. `posten_holen()` sortiert bei gleicher Priorität nach `posten_id`, also nach
Einreihreihenfolge.

**Die Rechnung gegen das Tagesbudget** (LINA: 10.500, bisher verbraucht 82):

```
131 Betriebe x 14 Belegarten          1.834 Zaehlungen
+ storeId-Token, 2 je Betrieb           262
+ LINA-Tagesberichte wie bisher          82
+ nachgereihte Abzuege                 ~ 60   (296 Paare hatten in 28 Tagen Zulauf)
--------------------------------------------
                                     ~ 2.238 von 10.500
```

Bei dem am 13.08.2026 gemessenen Takt von rund 3 s je Aufruf sind das etwa 1,7 Stunden. Der
Erstabzug brauchte für 621 **volle** Ordner acht Stunden — das ist der Unterschied, den die
Zählung kauft.

**Was sichtbar bleibt.** `mart.belegarchiv_zulauf` führt jedes der 1.834 Paare mit einem
Zustand: `vollstaendig`, `abzug eingereiht`, `abzug fehlt`, `gezaehlt, nicht freigegeben`,
`nie gezaehlt`. Dazu vier Zeilen in `mart.pruefung_uebersicht`. Ein Log-WARN wäre hier
wertlos gewesen — niemand liest Logs, und genau deshalb hat der Stillstand zwei Tage
gedauert.

## FoodNotify: die Zählung einer Inventur blättert (13.08.2026)

`fn:inventurpositionen` trägt seit dem 13.08.2026 `seite` als **Pflichtparameter**. Kein
Vorgabewert: ein stilles `?? '1'` wäre der alte Zustand mit einem Parameter davor, und ein
Posten ohne Seite ist ein Einreihungsfehler, kein HTTP-Fehler.

Die Kette ist dieselbe wie bei `fn:bestellungen` und `fn:inventuren` — Seite 1 reiht die
Seiten 2…n rückwärts ein, in derselben Transaktion, in der sie ihre Positionen schreibt.
**Gelöscht wird nur auf Seite 1**; die Begründung steht im Fehlerkatalog und ist wichtiger
als der Fehler, den sie behebt.

Der Parameter änderte zugleich den Idempotenzschlüssel: alte Posten tragen nur `{uuid}`, neue
`{uuid, seite}`.

## Was der Lauf von selbst repariert (13.08.2026)

Zwei Funktionen in `nachfuellen()`, beide bei **jedem** Sync-Lauf. Sie sind der Grund, warum
es für die Lücken aus Phase 1 keinen Handbefehl gibt — Entscheidung Eugene vom 13.08.2026,
Begründung in `docs/entscheidungen.md`.

### `inventurpositionenNachziehen(markeKey)`

Vergleicht je Inventur `core.inventur.anzahl_positionen` (FoodNotifys
`totalNumberOfItems`) mit den geladenen Zeilen und reiht bei Abweichung **Seite 1** neu ein;
die Folgeseiten reiht das Laden selbst ein.

Gesperrt wird gegen jeden **offenen** Posten derselben Inventur, gleich welcher Seite. Ohne
das stellt der nächste Lauf eine zweite Seite 1, während Seite 2 noch läuft — und Seite 1
löscht beim Laden alles weg, was Seite 2 gerade geschrieben hat.

Selbstbegrenzend, und das ist gemessen: 349 der 358 Inventuren stimmen auf die Position
genau überein, neun waren bei exakt 800 abgeschnitten, null andere Ausreißer. Bliebe eine
dauerhaft ungleich, kostet sie einen Aufruf je Nacht und steht in
`mart.inventur_abgeschnitten` — der bewusste Preis dafür, dass eine echte Lücke nicht
vergessen wird.

### `aufgegebeneWiederbeleben()`

Setzt aufgegebene Posten zurück (`erledigt_am = NULL`, `ergebnis = NULL`, `versuche = 0`) und
zählt `wiederbelebt` hoch. Drei Bedingungen begrenzen sie:

| Bedingung | wogegen |
|---|---|
| `wiederbelebt < MAX_WIEDERBELEBUNGEN` (3) | ein dauerhaft kaputter Posten, der jede Nacht vier Aufrufe kostet |
| letztes Scheitern liegt über 20 h zurück | fünf Sync-Läufe an einem Tag (12.08.2026) kosten sonst fünf Leben |
| derselbe Endpunkt hatte in 24 h ein `ok` | ein zweitägiger Ausfall der Gegenstelle verbraucht sonst den ganzen Vorrat |

Dazu die Sperre gegen einen offenen Zwilling: der Eindeutigkeitsindex ist partiell
(`WHERE erledigt_am IS NULL`), ein Wiederbeleben würde ihn sonst verletzen.

`versuche` und `wiederbelebt` sind **nicht dasselbe**: `versuche` zählt die Anläufe innerhalb
eines Lebens und fängt beim Wiederbeleben bei 0 an, `wiederbelebt` zählt die Leben.

### Die Rechnung

FoodNotify, Tagesbudget 140.000, verbraucht 155 bis 1.000:

```
275 aufgegebene x hoechstens 4 Versuche x 3 Wiederbelebungen
  = hoechstens 3.300 Aufrufe, verteilt auf mehrere Tage        2,4 %
9 abgeschnittene Inventuren, Seite 1 plus Folgeseiten
  = rund 20 Aufrufe, einmalig                                  0,01 %
```

Danach fällt beides auf null zurück, weil die Bedingungen nicht mehr zutreffen. Kein
Dauerverbrauch — und das ist nachprüfbar, nicht behauptet: `mart.posten_aufgegeben` zeigt,
wie viele noch Leben haben.

### Der Statusbericht sagt seit dem 13.08.2026 etwas anderes

`src/status.ts` zählte unter `aufgegebene_posten` alles, was auf `aufgegeben` stand, und
schrieb darüber „diese Zeiträume fehlen dauerhaft". Für Posten, die der Lauf noch bis zu
dreimal zurückholt, ist der Satz schlicht falsch. Gezählt wird deshalb jetzt nur das
**endgültige**; die übrigen erscheinen als Randnotiz („4 werden erneut versucht") und färben
die Ampel nicht.

Eine Warnung, die zu viel behauptet, wird genauso ignoriert wie eine, die nie ausschlägt —
dieselbe Lehre wie bei der Wareneinsatz-Prüfung, die bis Migration `0029` immer grün zeigte.

## Zwei Sperrmodi beim Einreihen von Folgeposten (13.08.2026, Phase 1c)

`folgepostenEinreihen()` in `src/foodnotify/laden.ts` entscheidet, ob ein Folgeposten
entsteht. Bis zum 13.08.2026 kannte es nur eine Antwort: sperren gegen ALLE Posten
derselben Parameter, erledigte eingeschlossen. Seither sind es zwei.

| Modus | Sperrt gegen | Bedeutung | Wer nutzt ihn |
|---|---|---|---|
| `'alle'` (Vorgabe) | jeden Posten derselben Parameter | ein EINMALIGER Abruf: was einmal geholt wurde, wird nicht erneut geholt | `fn:bestellungen`-Seiten, `fn:bestellung`, `fn:bestellpositionen`, `fn:inventuren`-Seiten |
| `'offen'` | nur einen noch offenen Posten | ein WIEDERHOLBARER Abruf: nicht zweimal gleichzeitig, aber sehr wohl ein zweites Mal | die Folgeseiten von `fn:inventurpositionen` |

**Warum der Unterschied sein muss.** Eine Inventur wird nachgezogen, sobald ihr Kopf mehr
Positionen meldet als geladen sind — und das passiert bei JEDER Änderung in FoodNotify, nicht
einmal. Seite 1 löscht dabei den ganzen Bestand und lädt neu, die Folgeseiten müssen also
jedes Mal mitkommen. Mit `'alle'` blockierte ab dem zweiten Zyklus der erledigte Zwilling
`{uuid, seite:'2'}` aus dem ersten. Hergang und Messwerte in `fehlerkatalog.md`.

**Warum `'offen'` innerhalb eines Zyklus genügt.** Seite 1 reiht die Folgeseiten in DERSELBEN
Transaktion ein, in der sie löscht — entweder ist gelöscht UND die Kette steht, oder nichts
von beidem. Bis zur Abarbeitung sind sie offen und damit gesperrt. Ein zweiter Zyklus beginnt
ohnehin erst, wenn der erste durch ist: `inventurpositionenNachziehen()` sperrt gegen jeden
offenen Posten derselben Inventur, gleich welcher Seite.

**Was bewusst bei `'alle'` bleibt.** Die Bestelldetails (`fn:bestellung`,
`fn:bestellpositionen`) sperren absichtlich dauerhaft. Dass sie damit nie nachaltern, ist ein
eigener Befund und bekommt einen eigenen Takt — Punkt 2.6 in
`plan-datenvollstaendigkeit-nachtrag.md`, nicht diese Sperre.

## Der Abzug kann jetzt schrumpfen (13.08.2026, Phase 1c)

`belegeSchreiben()` in `src/ladenakte/laden.ts` war ein reiner Upsert. Ein in LINA gelöschter
Beleg blieb bei uns stehen — und weil der Zulaufabgleich aus 0069 auf GLEICHHEIT prüft, galt
ab dem ersten gelöschten Beleg dauerhaft `gehalten > gezaehlt`. Der Lauf holte den vollen
Ordner jede Nacht neu, bis zu 12.668 Belege, ohne dass sich je etwas änderte.

`verschwundeneEntfernen()` löscht deshalb nach jedem vollen Abzug die Belege des Paars
`(betrieb_key, typ_id)`, deren `lina_id` nicht in der Antwort steht.

* **Nur bei geprüfter Vollständigkeit.** Ohne `recordsTotal` wird nichts gelöscht; mit
  `recordsTotal` hat die Prüfung `zeilen.length === recordsTotal` eine Zeile darüber schon
  geworfen, falls etwas fehlt.
* **`core.buchungsbeleg_steuer` hängt per `ON DELETE CASCADE` dran** (0053) — es bleibt nichts
  verwaist. Der Test prüft genau das, nicht eine Zeilenzahl.
* **Schranke: mehr als 5 % UND mehr als 10 Belege in einer Nacht → werfen statt löschen.**
  Beide Teile sind nötig; die Begründung mit den gemessenen Ordnergrößen steht als Kommentar
  am Konstantenpaar `SCHWUND_ANTEIL` / `SCHWUND_MINDESTZAHL`.
* **Geworfen wird in derselben Transaktion, in der gelöscht wird.** „Nichts gelöscht" ist
  deshalb keine Zusage des Codes, sondern die Folge des Rücklaufs.
* **Unterhalb der Schranke wird geloggt.** Eine Löschung ist die einzige Stelle, an der uns
  Daten absichtlich abhandenkommen; lautlos darf das nicht passieren.

**Ein Beleg, der den Ordner wechselt, geht nicht verloren.** Der Upsert-Schlüssel ist
`(betrieb_key, lina_id)` ohne `typ_id` (0053, Falle 5). Zieht der neue Ordner zuerst ab,
steht der Beleg schon auf der neuen `typ_id` und die Löschbedingung des alten trifft ihn
nicht mehr; zieht der alte zuerst ab, löscht er ihn und der Abzug des neuen schreibt ihn
wieder. Spätestens in der zweiten Nacht steht er richtig.

## Bestelldetails altern nach (13.08.2026, Phase 2.6)

`bestelldetailsAuffrischen()` in `src/sync/nachfuellen.ts` läuft je Marke bei jedem Lauf und
reiht `fn:bestellung` und `fn:bestellpositionen` für nicht-finale Bestellungen neu ein.

| Stellschraube (`src/config.ts`) | Vorgabe | Wofür |
|---|---|---|
| `BESTELLDETAIL_FENSTER_TAGE` | 45 | das rollierende Fenster — so lange wird eine Bestellung noch geliefert, korrigiert und abgerechnet |
| `BESTELLDETAIL_NACHHOLTIEFE_MONATE` | 12 | wie weit der eingefrorene Altbestand nachgeholt wird (Entscheidung 5) |
| `BESTELLDETAIL_JE_LAUF` | 11.000 | Obergrenze je Lauf und Marke — und der ganze „Nachholauf" |

**Der Wiederholtakt hängt an `core.bestellung.detail_geholt_am`, nicht an der
Warteschlange.** Das ist der Kern: die Alle-Posten-Sperre von `folgepostenEinreihen()` ist
genau der Grund, warum bis zum 13.08.2026 keine Bestellung je erneut geholt wurde. Gesperrt
wird hier deshalb nur gegen einen noch **offenen** Zwilling — damit derselbe Abruf nicht
zweimal gleichzeitig läuft, mehr nicht.

**Gestempelt wird nur von `fn:bestellung`.** Der Listen-Upsert bei `fn:bestellungen` frischt
allein den Status auf und darf nicht so tun, als sei das Detail geholt — sonst sähe eine
Bestellung, deren Status sich änderte, aus wie eine, deren Liefermenge frisch ist.

**Jüngste zuerst.** `ORDER BY bestellt_am DESC` sorgt dafür, dass die Obergrenze zuerst das
rollierende Fenster (gemessen 2.981 Bestellungen) und erst danach den Altbestand bedient.
Dieselbe Entscheidung wie beim Bestell-Backfill am 02.08.2026: aktuelle Preise vor der
Historie.

**„Nicht final" heißt: Status weder `canceled` noch `finished`.** `imported` gilt
ausdrücklich als nicht final, solange niemand gemessen hat, ob sich solche Bestellungen noch
ändern — der Nachholauf beantwortet das selbst.

**Priorität 30:** hinter LINAs Tagesdaten (10) und dem Stammdaten-Abgleich (20), klar vor dem
Backfill (89/90).

## Der Wächter über das Berichtsregister (13.08.2026, Phase 2.5/2.7)

Einen Endpunkt zu aktivieren ist ein Einzeiler: `aktiv: false` wird `aktiv: true`. Ob dahinter
etwas passiert, hängt an drei weiteren Stellen — und **jede versagt lautlos**. Der Posten
meldet „ok", die Zieltabelle bleibt leer.

`endpunkteZusichern()` (`src/sync/waechter.ts`) prüft deshalb beim Start jedes Laufs drei
Zusicherungen und **wirft**, statt zu warnen:

| # | Zusicherung | Was sonst passiert |
|---|---|---|
| 1 | Die `schrittweite` hat einen Einreihzweig in `linaNachfuellen()` | `monat` hat keinen. Alle vier `getReport`-Endpunkte tragen ihn — wer einen aktiviert, reiht **null** Posten ein |
| 2 | Der Endpunkt hat einen Fall im Dispatch von `laden.ts` | der stille `default: break`. Schreibt raw, meldet „ok", transformiert nichts — genau daran ist der Aktionsbericht einmal monatelang vorbeigelaufen |
| 3 | `ebene: 'betrieb'` braucht einen Producer für `betrieb_enc_id` | **es gibt keinen.** Nachgesehen am 13.08.2026: kein einziger `INSERT` im Repo setzt die Spalte, sie wird nur gelesen. Der Aufruf liefe ohne `storeId` los |

**Warum er wirft und nicht warnt.** Ein Log-WARN liest niemand. Und anders als die Befunde in
der Datenbank ist das kein Datenzustand, sondern ein Baufehler: er entsteht beim Deploy und
ist beim Deploy behebbar. Der Aufruf steht in `nachfuellen()` ausdrücklich **vor** und
**außerhalb** der `try`-Blöcke — alles andere dort darf scheitern, ohne den Lauf zu
verhindern; hier ist es umgekehrt, weil die Folge genau null Arbeit bei „ok" wäre.

Geprüft wird zweimal: als Test vor dem Deploy (`waechter.test.ts`, mit je einer Verletzung
je Zusicherung) und zur Laufzeit, falls jemand am Test vorbei deployt.

**`TRANSFORMIERTE_ENDPUNKTE` steht in `laden.ts`, neben dem `switch`, den es beschreibt.**
Eine doppelt gepflegte Liste ohne Abgleich wäre nur eine zweite Stelle, an der dasselbe falsch
stehen kann — deshalb liest `waechter.test.ts` die Datei und vergleicht die `case`-Zeilen
gegen die Menge.

## Die Zuordnung Kostenstelle → Betrieb läuft endlich mit (13.08.2026, Phase 2.4)

`manual.betrieb_vorschlaege_berechnen()` und `manual.betrieb_zuordnung_anwenden()` gibt es
seit Migration `0034` — vollständig gebaut, kommentiert und getestet. **In Produktion wurden
sie nie aufgerufen:** der einzige Aufrufer im ganzen Repo war `zuordnung.test.ts`.

`zuordnungNachlauf()` (`src/sync/zuordnung.ts`) ruft jetzt beide bei jedem Lauf, in dieser
Reihenfolge — `anwenden()` arbeitet auf dem, was `berechnen()` schreibt.

**Er steht als ERSTER Nachlauf, direkt hinter dem Worker.** Alle anderen rechnen auf
`betrieb_key`: Auswahllisten, Deckungsbeitrag, Round Table, Einkaufssichten. Liefe die
Zuordnung dahinter, zeigten sie bis zum nächsten Lauf den Stand von gestern — genau die Falle,
in der `yextNachlauf()` bis heute sitzt (Punkt 5.3 des Plans).

**Warum bei jedem Lauf und nicht einmalig.** Ein einmaliger Aufruf hätte denselben Fehler wie
`manual.belegarchiv_soll`: er wäre die Bedingung eines Erstabzugs, und jeder danach angelegte
Betrieb fiele stumm heraus. Seit dem 13.08.2026 kommen die FoodNotify-Stammdaten täglich statt
monatlich, also entstehen neue Kostenstellen auch täglich.

**Er rät nicht.** „unsicher" und „kein_treffer" bleiben NULL. Die offenen Fälle stehen in
`mart.kostenstelle_ohne_betrieb` und als eigene Prüfzeile — Begründung in `entscheidungen.md`.

**Er meldet auch, wenn er nichts tut.** Die Logzeile führt `zugeordnet` **und**
`offen_mit_bestellungen`. „0 zugeordnet" allein liest sich wie „nichts zu tun"; erst mit der
zweiten Zahl steht da, ob wirklich nichts zu tun ist oder ob jemand entscheiden muss.

## Die beiden Rückschaufenster (13.08.2026, Phase 2.1–2.3)

**Je Endpunkt statt global.** `Endpunkt.nachzuegler_tage` überschreibt
`config.NACHZUEGLER_TAGE`. Gesetzt ist es bei `getPersonalkosten` und
`getArtikelverkaufsbericht` (je 21 Tage); alle übrigen bleiben beim globalen Wert. Die
Begründung samt Messreihe steht in `befunde-datenlage.md` — kurz: die drei geprüften
Tagesberichte haben drei völlig verschiedene Kurven, ein gemeinsames Fenster kann für
höchstens einen richtig sein.

**`getKennzahlen` holt laufendes Jahr UND Vorjahr**, das ganze Jahr über. Zwei zusätzliche
Aufrufe je Lauf. Das Vorjahr läuft ausdrücklich nicht nur bis August mit: erst dadurch wird
die Rückbuchungstiefe überhaupt beobachtbar, und ein Fenster, das im September wortlos
schmaler wird, ist wieder eines, dessen Grenze niemand sieht.

**Punkt 2.2 des Plans erledigt sich damit.** Er verlangte einen einmaligen Nachholauf an
`sync.historie_einreihen()` vorbei, weil die Funktion erledigte Zeiträume überspringt. Der
nächtliche Lauf braucht sie gar nicht: sein `ON CONFLICT DO NOTHING` läuft gegen einen
**partiellen** Index (`WHERE erledigt_am IS NULL`), den ein erledigter Posten nicht besetzt.
Das Vorjahr wird also beim nächsten Lauf von selbst geholt — kein Befehl auf dem Server. Ein
Test hält genau das fest.

**Was das an Aufrufen kostet** (LINA-Tagesbudget 10.500, verbraucht ~82):

```
heute        8 Tagesendpunkte × 10 Tage                     80
neu          6 × 10 + 2 × 21 (Personal, Artikel)           102
Kennzahlen   2 Endpunkte × 2 Jahre statt × 1                +2
                                              ~104 von 10.500
```

## Der 403-Zweig hat jetzt ein Ende (Migration `0075`, 14.08.2026)

FoodNotify antwortet auf Kostenstellen, die uns nicht gehören, mit HTTP 403. Das ist kein
Kontoproblem, sondern eine Ressourcengrenze — deshalb ruht seit dem 03.08.2026 nur der eine
Posten und nicht die ganze Marke.

Nur endete das nie. `sync.warteschlange.gesperrt_seit` hält jetzt fest, **seit wann** die
Quelle nein sagt; jeder Erfolg räumt die Spalte wieder ab. Drei Stufen:

| Zustand | Was passiert |
|---|---|
| unter `SPERRE_AUFGEBEN_TAGE` (14) | Posten ruht 24 h, wie bisher |
| darüber, Quelle antwortet sonst | `ergebnis = 'kein_zugriff'`, geschlossen |
| darüber, Quelle antwortet nirgends | Posten bleibt liegen — es ist das Konto |

`kein_zugriff` ist ein eigener Ausgang neben `aufgegeben`, weil
`aufgegebeneWiederbeleben()` nur letzteres anfasst. Sonst holte der nächtliche Lauf einen
403-Posten dreimal zurück, um dreimal dieselbe Antwort zu bekommen — drei Wochen Rauschen für
eine Aussage, die am ersten Tag feststand.

Sichtbar in `mart.posten_ohne_zugriff`, und zwar mit der Frage, auf die es ankommt:
`eigener_betrieb`. Bei einer fremden Kostenstelle ist der 403 richtig und die Sache erledigt;
bei einem eigenen Betrieb fehlen uns dessen Bestellungen.

## `sync.fortschritt` wird geschrieben (Migration `0075`, 14.08.2026)

Die Tabelle hatte seit `0005` vier Leser und keinen Schreiber — 0 Zeilen in Produktion, und
`/health` meldete daraus für immer „null pausierte Endpunkte". `standSchreiben()` in
`worker.ts` schreibt sie jetzt bei jedem Ausgang fort:

| Ausgang | `letzter_erfolg_am` | `fehler_in_folge` | `pausiert_bis` |
|---|---|---|---|
| `ok` | `now()` | 0 | `NULL` |
| `keine_daten` | `now()` | 0 | `NULL` |
| Wiedervorlage | bleibt | +1 | die gerade gesetzte Frist |
| aufgegeben | bleibt | +1 | `NULL` |

`keine_daten` zählt ausdrücklich als Erfolg: ein gelungener Aufruf ohne Inhalt ist kein
Fehler (Regel in `AGENTS.md`), und sonst sähe ein geschlossener Betrieb aus wie einer, den wir
nicht erreichen. `letzter_zeitraum` wird über `greatest()` fortgeschrieben, damit der
rückwärts laufende Historienlauf den erreichten Stand nicht zurückdreht.

Die Funktion **wirft nie**: der Fortschritt ist eine Beobachtung über die Arbeit, nicht die
Arbeit. Ein Fehler beim Notieren darf den Posten nicht mitnehmen, der gerade sauber geladen
wurde.

## Der Wächter über den Zulauf (Migration `0076`, 14.08.2026)

Phase 4 des Plans, und der Punkt, unter dem alle anderen stehen: **Stillstand
sieht aus wie Erfolg.** Zweimal hat das diesem Projekt Tage gekostet, und beide
Male auf verschiedene Weise — deshalb führt die Sicht **zwei** Zahlen:

| | Was ausfiel | Was frisch aussah |
|---|---|---|
| 02.08. / 12.08.2026 | es wurde nicht mehr **gefragt** | 269 von 269 Aufgaben „ok" |
| 10.08.2026 (Yext) | es kamen keine **Zeilen** | der Merker, täglich erneuert |

Eine Zahl allein hätte beide Male beruhigt.

**Drei Teile, mehr nicht** (der Plan verlangt ausdrücklich, es klein zu halten —
ein Wächter, der drei Wochen Arbeit ist, entsteht nie):

1. **`src/sync/quellen.ts`** — das Register: welche Quelle in welchem Takt
   Zulauf haben muss, je Eintrag begründet. In TypeScript und nicht als Seed in
   der Migration, damit es neben den Endpunkten liegt, die es beschreibt, und
   damit `waechter.test.ts` es **ohne Datenbank** gegen `AKTIVE_ENDPUNKTE`
   prüfen kann: kein aktiver Endpunkt kommt ohne Eintrag durch.
2. **`mart.quelle_zulauf`** — die Messung. Über `sync.aufgabe`, wo der Importer
   selbst protokolliert hat; direkt an der Tabelle für Yext, das keine Aufgabe
   schreibt (und dort ist es ohnehin die schärfere Prüfung).
3. **`src/sync/zulauf.ts`** — der Lauf meldet nicht mehr blind „ok". Läuft als
   **letztes**, nach allen Nachläufen: davor wäre Yext noch nicht geladen, und
   vier Quellen stünden in jedem Lauf als stumm da.

**Was der Lauf tut und was ausdrücklich nicht.** Er setzt `sync.lauf.status`
von `ok` auf `teilweise` und schreibt die Namen in die Notiz. Kein
`fehlgeschlagen` und kein Exitcode 1: der Lauf hat getan, was er konnte, und ein
Neustart durch Dokploy löst nichts. Ein Lauf, der schon `abgebrochen` ist,
behält seinen Grund — die erste Ursache ist die wichtigere.

**Zwei Funde beim Anlegen des Registers**, beide vorher unsichtbar:

* **`fn:profil` war ein Einmalposten** — vier Aufgaben, alle vom 02.08.2026,
  danach nie wieder. Es liefert die Benutzer-ID, aus der `fnEndpunkt()` die
  Pfade **aller anderen** FoodNotify-Aufrufe baut. Ändert sie sich, laufen sie
  geschlossen ins Leere. Läuft seit dem 14.08.2026 täglich mit den übrigen
  Stammdaten mit (+4 Aufrufe am Tag gegen 140.000 Budget).
* ~~**Drei `core`-Tabellen haben null Zeilen und keinen Schreiber**:
  `core.rezept`, `core.pos_artikel`, `core.ware_stand`. Sie stehen im Register
  als `erwartet: false` mit Begründung — siehe `offene-punkte.md`.~~ (`core.rezept`
  befüllt seit `0132`, `core.pos_artikel` seit `0155`, `core.ware_stand` seit `0157` — alle drei
  erwartet, die beiden letzten vorerst nur für Wilma Wunder.)

## Zehn Umsatzberichte statt zwei (Migration `0077`, 14.08.2026)

`getUmsatzbericht` wird jetzt zehnmal geholt: einmal ohne Filter (die
Gesamtzeile) und neunmal je Hauptsparte. Der Unterschied ist ein einziges
Query-Feld (`hauptsparten`), und der Loader schlägt daraus die `hauptsparte_key`
nach — alle zehn teilen sich deshalb einen `case`.

**`hauptsparten` erwartet die `posId`, NICHT die `nummer`.** Mit der `nummer`
kommt kommentarlos 0 €. Das steht seit dem 26.07.2026 am Eintrag für Speisen und
gilt für alle. Drei der zehn Sparten tragen zweistellige `posId` (92 Pfand,
94 Trinkgeld, 95 Gutschein) — ein älterer Nummernkreis, aber ebenfalls `posId`.

**Aufrufe:** acht zusätzliche Endpunkte × 10 Nachzügler-Tage = 80 am Tag.

```
vorher       6 × 10 + 2 × 21 (Personal, Artikel) + 2 BWA-Jahre    ~104
Sparten      8 × 10                                                +80
                                                       ~184 von 10.500
```

Ein neuer Spartenendpunkt ist damit ein Registereintrag, eine `case`-Zeile, ein
Schema-Eintrag und eine Zeile im Quellenregister — der Wächter
(`waechter.test.ts`) lässt keinen davon weg.

## Sieben Verkaufsstellen (Migration `0112`, 22.09.2026 — Meilenstein M0)

Dieselbe Bauart wie die zehn Umsatzberichte darüber: `getUmsatzbericht:vs_<stelle>` unterscheidet
sich vom Gesamtbericht durch ein Query-Feld (`verkaufsstellen=<number>`), `laden.ts` schlägt daraus
`core.verkaufsstelle.verkaufsstelle_key` nach, und alle teilen sich den `case` der Umsatzberichte.

**Eine unbekannte Nummer wirft.** Ohne Schlüssel landete die gefilterte Zeile auf
(`hauptsparte_key` NULL, `verkaufsstelle_key` NULL) — und überschriebe per Upsert die Gesamtzeile des
Tages mit dem Umsatz einer einzelnen Stelle. Das ist ein Baufehler im Register, kein Datenzustand.

**Aufrufe:** 7 × 10 Nachzügler-Tage = 70 je Nacht; die Historie (7 × ~3.100 Tage) läuft über
`HISTORIE_JE_LAUF` mit. **Ungeprüft** ist das Parameterformat — `mart.verkaufsstelle_abdeckung`
ist die Gegenprobe, siehe `datenherkunft.md`.

## Stunde × Sparte: zwei Einträge im Register (Migration `0137`, 23.10.2026)

`getZeitzonenbericht:speisen` (`hauptsparten=10001`) und `getZeitzonenbericht:getraenke`
(`hauptsparten=10002`) sind dieselbe Bauart wie die Spartenendpunkte des Umsatzberichts: derselbe
Pfad, ein Query-Feld mehr, Schrittweite Tag, `ebene: 'konzern'`. Der Lader (`src/sync/laden.ts`)
schreibt beide Schlüssel in `core.zeitzonenbericht_stunde_sparte` und schlägt die `hauptsparte_key`
aus dem Parameter des Postens nach (`core.hauptsparte.pos_id`) — nicht aus dem Endpunktschlüssel,
genau wie beim Umsatzbericht. Dazu zwei Einträge im Zulaufregister (`src/sync/quellen.ts`, täglich).

* **`hauptsparten` erwartet die `posId`**, hier 10001 und 10002 — dieselbe Falle wie in `0077`.
* **Ein mehrtägiger Zeitraum liefert den Durchschnitt je offenem Tag.** Der Sync holt tagweise;
  Messungen von Hand müssen es auch (Hinweis am Eintrag in `src/lina/endpunkte.ts`).
* **Aufrufe:** zwei Konzernaufrufe je Tag, rund 700 im Jahr. Die Historie seit 2018 sind rund 6.400
  Aufrufe und läuft ohne Handbefehl über `historieNachziehen()` und `HISTORIE_JE_LAUF`, drei bis vier
  Nächte, neueste Tage zuerst.
* Wie jeder Tagesendpunkt läuft er außerdem im Nachzüglerfenster mit; das sind zusätzliche Aufrufe
  je Nacht, die in den 700 nicht stecken.

## Yext braucht keinen Befehl mehr (Migration `0078`, 14.08.2026)

Drei Dinge hingen bis dahin an einem Menschen oder an der falschen Stelle:

| | vorher | jetzt |
|---|---|---|
| Vollabgleich, 25 Monate | `bun run yext --voll`, zuletzt 03.08.2026 | im Nachlauf, alle 30 Tage |
| Zuordnung Betrieb → Entität | `bun run yext:zuordnen --schreiben`, zuletzt 03.08.2026 | im selben Takt |
| Reihenfolge | letzter Nachlauf, **hinter** dem Round Table | zweiter Nachlauf, **vor** allem Materialisierten |

**Die Zuordnung läuft VOR den Ständen**, und das ist keine Kosmetik:
`staendeLaden()` fragt Yext je *zugeordnetem* Betrieb. Ein Betrieb ohne Eintrag
in `manual.betrieb_fremd_id` wird nicht geholt — kein Fehler, keine leere Zeile,
gar nichts. Liefe die Zuordnung dahinter, bekäme ein neuer Betrieb seine erste
Bewertung einen Monat später.

**Monatlich und nicht täglich**, weil die Namensheuristik dabei entscheidet —
und eine Entscheidung, die sich täglich neu fällt, ist keine. Der Takt hängt an
einem Merker (`yext_letzte_zuordnung`, `yext_letzter_vollabgleich`) und nicht am
Monatsersten: sonst machte der Ausfall eines einzigen Laufs den Ausfall eines
ganzen Monats.

**Aufrufe:** der Vollabgleich kostet rund 3.300 statt 400, einmal im Monat. Das
Stundenlimit der Yext Management API liegt bei 5.000. Der Zuordnungsabgleich
sind zwei Aufrufe (Entitäten und Ordner).

`src/yext_zuordnen.ts` bleibt als **Vorschau** — es rechnet nichts mehr selbst,
sondern ruft denselben Abgleich auf und druckt ihn lesbar aus. Wer eine neue
Entität in `VON_HAND` einträgt, will vor dem Schreiben sehen, was daraus folgt;
der nächtliche Lauf zeigt das nicht, er schreibt.

## Kein Backfill mehr auf Zuruf (14.08.2026)

`bun run einreihen --historie` war der letzte Befehl, den ein Mensch anstoßen
musste. Am 14.08.2026 nachgemessen hatte er nichts mehr zu tun: für die acht
alten Tagesendpunkte fehlt seit dem 01.01.2018 **kein einziger** Geschäftstag.

**Das war Glück und kein Argument.** Mit den acht neuen Hauptsparten (`0077`)
fehlen rund 3.100 Tage je Endpunkt — die es ohne einen automatischen Weg erst
ab heute gäbe, und niemand hätte es der Spartenauswertung angesehen.

`historieNachziehen()` in `src/sync/nachfuellen.ts` vergleicht deshalb bei jedem
Lauf die Abdeckung jedes aktiven Tagesendpunkts gegen `HISTORIE_AB` und reiht
die fehlenden Tage ein — **neueste zuerst** und höchstens `HISTORIE_JE_LAUF`
(2.000) über alle Endpunkte zusammen.

```
laufender Betrieb   ~184
Nachholen          2.000
                   ~2.184 von 10.500
```

Bei diesem Tempo stehen die acht Sparten nach gut zwei Wochen. Danach reiht die
Funktion 0 Posten ein und kostet eine Abfrage je Endpunkt und Nacht.

**Neueste zuerst** ist keine Geschmacksfrage: ein Backfill, der vorne anfängt,
liefert das Nützlichste zuletzt, und bricht er ab, fehlt genau das.

Die vier Schalter in `src/einreihen.ts` bleiben stehen — als Entscheidung über
einen *bestimmten* Zeitraum sind sie weiter brauchbar. Gebraucht werden sie
nicht mehr; `--foodnotify` und `--foodnotify-inventuren` sind seit dem
13.08.2026 ohnehin täglicher Betrieb.

## Die Handpflege hat einen Weg (Migration `0079`, 14.08.2026)

Sechs Tabellen, sechs Wege — und fünf davon führten durch eine Migration. Jetzt
einer: eine Datei in `pflege/`, committet und gepusht, wird vom nächsten Lauf
eingelesen (`pflegeNachlauf()`, vor allem Materialisierten, weil
`manual.om_einschaetzung` in den Round Table eingeht).

> **Nachtrag 10.09.2026:** „vom nächsten Lauf eingelesen" galt vom 14.08. bis zum
> 10.09.2026 nur auf dem Notebook. Das Dockerfile kopierte `pflege/` nicht ins Image,
> der Ordner fehlte im Container, und `pflegeEinlesen()` kehrte auf `debug` still
> zurück — `sync.pflege_import` hatte in Produktion null Zeilen. Seitdem `COPY pflege`,
> `dockerfile.test.ts` und `log.warn` bei fehlendem Ordner.

**Drei Eigenschaften, die weder ein Upload noch ein Formular hätte:** eine
Historie (`git log`), eine Überprüfung vor dem Wirksamwerden (der Commit ist
lesbar), und einen Weg zurück (`git revert`).

**Nur Upsert, nie Löschen.** Eine Zeile, die aus der Datei verschwindet, bleibt
in der Tabelle — eine versehentlich halb gespeicherte Excel-Datei würde sonst
Monate an Noten entfernen, und der Verlust sähe aus wie ein Betrieb ohne
Bewertung.

**Und ganz oder gar nicht.** Ein unbekannter Spaltenname, ein Betriebsname, den
es nicht gibt, eine Zahl, die keine ist: die ganze Datei wird abgewiesen, der
Grund steht in ~~`mart.pflege_stand`~~ `sync.pflege_import` (die Sicht führt nur
acht Tabellen) und seit dem 23.12.2026 in der Nachtmeldung, Zeile „Handpflege".
Betriebe werden seitdem über `lina_nr` (= `core.betrieb.lina_betrieb_id`)
zugeordnet, der Name ist nur Rückfall: LINA benennt geschlossene Betriebe um, und
daran fielen zwei Dateien durch (`fehlerkatalog.md`, 23.12.2026). Der wichtigste
Fall ist der Tippfehler im Betriebsnamen — der einzige, bei dem ein nachsichtiger Importer eine Note
**verschwinden** ließe, ohne dass irgendwo etwas rot wird.

**Die Spaltennamen kommen aus dem Register in `src/pflege/tabellen.ts`, die
Typen aus dem Katalog.** Nie aus der Datei: sonst wäre die Kopfzeile einer CSV
eine Eingabe in SQL.

**Feiertage und Schulferien holt der Lauf selbst** — einmal im Monat von
`openholidaysapi.org`, derselben Quelle, die schon in `manual.feiertag.quelle`
steht. Sie liefert beides über denselben Weg, frei und ohne Schlüssel, und
stellt die Jahre weit im Voraus bereit (am 14.08.2026 nachgesehen: 2029
vollständig). Vorlauf drei Jahre.

**Der Vergleichstag wird nachts materialisiert** (`src/sync/vergleichstag.ts`,
seit Migration `0084`). Er steht **nach `pflegeNachlauf()`** — der schreibt die
Feiertage, aus denen die Sicht liest; andersherum trüge die Materialisierung
den Kalenderstand vom Vortag. Dieselbe Falle, die `yextNachlauf()` bis zum
14.08.2026 hatte.

Gemessen am 20.08.2026: `REFRESH ... CONCURRENTLY` über 443.304 Zeilen in
**40,9 s** — neben den zwei Minuten des Artikel-Refresh (`0068`) unauffällig.
Wirft nie: ein misslungener Refresh bedeutet einen veralteten Vergleichstag,
keine verlorenen Daten.

**Ein Sonderfall:** `REFRESH ... CONCURRENTLY` scheitert, wenn die Sicht **nie
befüllt** wurde — der Normalfall in einer frisch geklonten Datenbank, denn
CONCURRENTLY braucht einen alten Stand, gegen den es abgleicht. Genau daran
hing der Ende-zu-Ende-Test nach `0080`. `sichtAuffrischen()` in
`src/sync/auffrischen.ts` fängt den Fall ab und befüllt einmal ohne
CONCURRENTLY; danach greift der normale Weg. Seit dem 20.08.2026 teilen sich
alle Nachläufe diesen Weg, `round_table.ts` eingeschlossen.

**Und hier stand bis zum 21.09.2026 der falsche Fehlercode.** Es sind zwei
verschiedene Meldungen, nachgemessen auf PostgreSQL 18.4:

| Anweisung | SQLSTATE | Text |
| --- | --- | --- |
| `SELECT` auf eine unbefüllte Sicht | `55000` | materialized view "…" has not been populated |
| `REFRESH … CONCURRENTLY` darauf | `0A000` | CONCURRENTLY cannot be used when the materialized view is not populated |

`auffrischen.ts` prüfte nur auf `55000`, und den wirft der Refresh nie — der
Fallback hat also seit dem 20.08.2026 kein einziges Mal gegriffen.
Unbemerkt, weil die Nachläufe jeden Fehler fangen: ein frisches Deployment
hätte alle Materialisierungen leer gelassen und dabei grün gemeldet. Seit dem
21.09.2026 stehen beide Codes drin, und `src/wetter/wetter_tag.test.ts` fährt
den Fall wirklich (`REFRESH … WITH NO DATA`, dann auffrischen).

**Das Wetter holt der Lauf selbst** (`src/wetter/nachlauf.ts`, seit Migration
`0086`). Zwei Dinge an einer Stelle: ein **rollierendes Fenster** über die
letzten 14 Tage (48 Aufrufe, einer je Gitterpunkt — DWD-Stationen melden nach
und korrigieren) und ein **Backfill mit Obergrenze**
(`WETTER_BACKFILL_JE_LAUF`, Vorgabe 60 Ortsjahre), neueste zuerst. Kein
Handbefehl; auf 0 gesetzt hört das Nachholen auf.

Die Einheit ist das **Ortsjahr, also genau ein Aufruf** — Bright Sky liefert
ein volles Jahr in einer Antwort. Der Plan nannte die Größe
`WETTER_BACKFILL_ORTE_PRO_NACHT`; ein Ort trägt aber neun Jahre, die Zahl im
Namen hätte um den Faktor neun danebengelegen.

Er steht **vor `vergleichstagNachlauf()`**: dessen Hülle liest über
`mart.betrieb_wetter_tag` mit. Wirft nie — ein fehlender Wetterwert ist eine
leere Spalte, kein verlorener Umsatz.

**Gemessen am 20.08.2026:** 48 + 66 Aufrufe, 596.032 Zeilen, 1.024 s. Dabei 30
Fehlschläge, alle in Jahrgängen ab 2024 abwärts — ein Aufruf für 2024 braucht
108 s, das Zeitlimit stand auf 60. Es steht jetzt auf 180 s. Ein gescheitertes
Ortsjahr bleibt in `mart.wetter_rueckstand` als `fehlt` stehen und wird in der
nächsten Nacht erneut geholt.

---

## Was jede Nacht abgefragt wird — und was davon etwas bringt (24.08.2026)

Anlass war eine Frage von Eugene: *„Die Anzahl der Requests scheint mir verrückt
hoch. Wenn alles per Backfill aufgefüllt wurde, muss doch nur ein Tag pro Betrieb
geholt werden."* Nachgemessen an Lauf 101 (24.08., 10 h 08, 10.355 Aufgaben) und
am `raw`-Archiv der letzten zwölf Tage. Die Vermutung stimmt, aber aus zwei
verschiedenen Gründen.

### Die Verteilung

| Anteil | Endpunkt | Aufrufe | Zeilen | Zeit |
|--:|---|--:|--:|--:|
| 55 % | `la:belegzahl` | 1.974 | 1.974 | 6 h 40 |
| 25 % | Historien-Backfill (`getUmsatzbericht:trinkgeld`) | 1.990 | 282.141 | 2 h 57 |
| 16 % | `fn:bestellung` + `fn:bestellpositionen` | 6.002 | 44.991 | 1 h 51 |
| 4 % | alles Übrige | ~390 | 570.000 | ~30 min |

Nur der zweite Block ist Backfill und damit endlich (noch ~9.500 Tage, bei 2.000
je Lauf also rund fünf Nächte). Die beiden anderen laufen **jede Nacht neu**.

### `la:belegzahl`: 1.974 Aufrufe für einen Tag — aber nicht wegen des Tages

Die 1.974 sind **nicht** 1.974 Tage. Es ist **141 Betriebe × 14 Belegarten für
genau einen Stichtag**, und jede Antwort ist eine einzige Zahl (`recordsTotal`).

Der Grund ist kein Versehen, sondern eine bewusste Entscheidung aus dem
13.08.2026: die Ladenakte bietet **kein Delta**. Ein Fenster über Zeilenversatz
(`start=<bekannt>`) wurde verworfen, weil `lina_id` innerhalb eines Ordners nicht
verlässlich mit der Uploadzeit mitläuft — gemessen: Korrelation im Mittel 0,991,
aber acht Ordner unter 0,9, kleinster Wert 0,779. Wird in der Mitte eines Ordners
gelöscht und hinten angehängt, bliebe `recordsTotal` gleich, das Fenster
verschöbe sich, und der neue Beleg fehlte **für immer, lautlos**. Die tägliche
Zählung ist der Ersatz für das fehlende Delta.

**Was sie kostet, und was sie findet:**

| Lauf | Zählproben | daraus volle Abzüge |
|--:|--:|--:|
| 96 | 1.974 | 41 |
| 97 | 1.974 | 34 |
| 98 | 1.974 | 26 |
| 99 | 1.974 | 20 |
| 100 | 1.974 | 17 |
| 101 | 1.974 | 21 |

**Rund ein Prozent.** 1.953 Proben je Nacht à 12,2 s (7,2 s Arbeit, 5,0 s Pause)
stellen fest, dass sich nichts geändert hat — 6 h 37 der Laufzeit.

**Und der Sparmechanismus greift kaum:** eine Zählprobe kostet im Mittel
7.159 ms, ein **voller Ordnerabzug** (`la:belegliste`, derselbe Pfad mit großem
`length`) 8.272 ms. Die Probe spart also **13 % gegenüber dem, was sie vermeiden
soll** — der Preis ist der HTTP-Umlauf gegen eine Weboberfläche, nicht die
Nutzlast. Zum Vergleich: `la:belegliste` holte im selben Lauf **108.839 Zeilen in
21 Aufrufen**.

Daraus folgt: der Hebel ist nicht die Probe, sondern der **Takt**.

> **Umgesetzt am 01.09.2026** (Entscheidung N2 in `entscheidungen.md`, Messungen
> dort): bewegte Ordner täglich, stille am Wochentags-Bucket ihres Betriebs,
> die sechs nie geladenen Belegarten (`inhalt_holen = false` — 846 der 1.974
> Proben, ohne jeden Folgeschritt) am Monatstags-Bucket. Auffangnetze nach 8
> bzw. 32 Tagen, Abweichung Zählung↔Bestand zählt immer täglich. Erwartet
> ~330 Proben je Nacht statt 1.974, der Block fällt von 6 h 40 auf gut eine
> Stunde; der Preis — ein lange stiller Ordner fällt erst am Bucket-Tag auf,
> bis zu 7 Tage — ist die dort begründete fachliche Abwägung. Die Prüfzeile
> heißt seit `0099` „Zaehlung ueberfaellig (Takt je Freigabe)" (10/36 Tage).

### FoodNotify: 2.144 der 2.960 aufgefrischten Bestellungen sind nachweislich eingefroren

`bestelldetailsAuffrischen()` holt jede Bestellung der letzten
`BESTELLDETAIL_FENSTER_TAGE` (45) erneut, sofern ihr Status nicht `canceled` oder
`finished` ist. Gemessen sind das **2.960 Bestellungen × 2 Endpunkte = 5.920
Aufrufe je Nacht**.

**Die Statusbedingung greift praktisch nie.** In Produktion:

| Status | Bestellungen |
|---|--:|
| `imported` | 47.920 |
| `pending` | 16.288 |
| `canceled` | 3.350 |
| `accepted` | 61 |
| **`finished`** | **13** |

13 von 67.632. Eine Bestellung verlässt das Fenster also faktisch nie über ihren
Status, sondern nur, indem sie 45 Tage alt wird.

**Was die Auffrischung tatsächlich einbringt** — `raw.api_antwort` hat
`payload_hash`, die Frage ist also exakt beantwortbar:

*Positionen* (`fn:bestellpositionen`, 400 Bestellungen, 4.026 Abrufe über 12 Tage):
322 der 400 Antworten änderten sich auf Rohebene — **aber 0 von 400 änderten sich
im Inhalt der Bestellung.** Der Unterschied steckt ausschließlich in Feldern, die
FoodNotify mitliefert und die nichts mit der Bestellung zu tun haben:
`concreteProduct.stock` (aktueller Lagerbestand), `timeModified` des
Artikelstamms, `productStockDetails.arrivingOrders`. Position, Menge, Preis,
Status: unverändert. **`payload_hash` ist bei diesem Endpunkt kein
Änderungsmerkmal, sondern das Rauschen des Artikelstamms.**

*Köpfe* (`fn:bestellung`, 3.182 Bestellungen, 31.942 Abrufe): 87,2 % änderten
sich kein einziges Mal. Die 408, die sich änderten, taten es hier:

| Alter der Bestellung bei der Änderung | Änderungen |
|---|--:|
| 0–3 Tage | 277 |
| 4–7 Tage | 189 |
| 8–14 Tage | 6 |
| **älter als 14 Tage** | **0** |

In zwölf Tagen Beobachtung keine einzige Änderung an einer Bestellung, die älter
als 14 Tage war. Das Fenster steht auf 45.

| | Bestellungen | Aufrufe je Nacht |
|---|--:|--:|
| 0–14 Tage — ändert sich noch | 816 | 1.632 |
| **15–45 Tage — nachweislich eingefroren** | **2.144** | **4.288** |

**72 % der FoodNotify-Aufrufe je Nacht holen Daten, die sich nachweislich nicht
mehr ändern.**

> ### Behoben am 25.08.2026 (Migration `0098`) — und zwar anders als hier vorgeschlagen
>
> Der naheliegende Einzeiler wäre gewesen, `BESTELLDETAIL_FENSTER_TAGE` von 45
> auf 14 zu setzen: 4.288 Aufrufe gespart. Er wurde **nicht** gewählt, aus zwei
> Gründen. Erstens bliebe es dabei, dass jede Bestellung im Fenster
> **vierzehnmal** geholt wird, obwohl sie sich im Schnitt einmal ändert.
> Zweitens hinge er an einer Messung über zwölf Tage ohne Monatswechsel —
> genau der Fall, für den die Auffrischung gebaut wurde.
>
> **Stattdessen entscheidet jetzt ein Auslöser statt einer Frist.** Die
> Bestellliste (`fn:bestellungen`) wird ohnehin in jedem Lauf geholt und trägt
> genau die Felder, die sich ändern — `shopOrderStatus`, `shopOrderInvoices`,
> `shopOrderDeliveryNote`, `extDeliveryNoteId`, `billingSyncStatus`, `total`,
> `markedShopOrder`, `comment`. Einen Lagerbestand enthält sie **nicht**; das
> Rauschen, an dem `payload_hash` auf dem Detail scheitert, gibt es hier gar
> nicht.
>
> `core.bestellung` trägt deshalb zwei Spalten:
>
> | Spalte | Bedeutung |
> |---|---|
> | `listen_fingerabdruck` | md5 des kanonisch sortierten Listeneintrags, bei jedem Listenabruf neu |
> | `detail_fingerabdruck` | für welchen Listenstand das Detail geholt wurde |
>
> Gehen beide auseinander, gibt es Arbeit — und zwar **genau einmal je
> Änderung**. Der Zustand steht damit in der Datenbank statt in einer
> Zeitrechnung (Regel 10); `mart.bestelldetail_offen` zählt ihn, und die
> Prüfzeile „FoodNotify: Detail passt nicht zum Listenstand" hängt daran.
>
> **Was dabei mitgehen musste:** die alte Prüfzeile „Bestellung: Details im
> Fenster älter als 48 h" beschreibt ein Verfahren, das es nicht mehr gibt.
> Sie ist aus `mart.pruefung_uebersicht` entfernt worden — ein Prüflabel, das
> etwas anderes sagt als es misst, steht in derselben Tabelle wie die richtigen
> und wird genauso gelesen.
>
> **Der Preis:** die Liste ist jetzt das Auge des Abgleichs, also wird sie
> tiefer gelesen — `BESTELLDETAIL_LISTENSEITEN` (Vorgabe 2) statt nur der
> letzten Seite. Eine Seite fasst 25 Bestellungen; die aktivste Kostenstelle
> hatte in 14 Tagen genau 25, der Median 8. Kosten: rund 300 Listenaufrufe je
> Nacht statt 152, gegen bis zu 5.920 eingesparte Detailaufrufe.
>
> **Einmalig in der ersten Nacht:** alle Bestellungen auf den gelesenen
> Listenseiten haben noch keinen `detail_fingerabdruck` und werden deshalb
> einmal nachgeholt — rund 3.500 Aufrufe, also weniger als bisher jede Nacht.
> Danach fällt der Verbrauch auf die tatsächlichen Änderungen.

**Der Einwand, der die Lösung geformt hat:** die zwölf Tage Beobachtung decken
keine Monatsabrechnung ab. Wenn Rechnungen zum Monatsende gebündelt nachgetragen
werden, träfe eine 14-Tage-Grenze genau den Fall, für den die Auffrischung
gebaut wurde (Phase 2.6). Der Fingerabdruck verfehlt ihn nicht: er sieht die
Änderung, wann immer sie kommt, solange die Bestellung in den gelesenen
Listenseiten steht.

### Und der Lagerbestand?

Er wird **nicht erfasst** — `core.bestellposition` hat keine Lagerspalte, und das
soll so bleiben. Der Wert in der Bestellantwort ist der Bestand **zum
Abrufzeitpunkt**, nicht der zur Bestellung; er taugt deshalb grundsätzlich nicht
dazu, den Verbrauch einer Zutat nachzuvollziehen. Ihn mitzuschreiben ergäbe eine
Zeitreihe, deren Stützstellen davon abhängen, wann wir zufällig abgefragt haben.

Die richtige Quelle dafür gibt es bereits und dieses Projekt lädt sie: die
Inventur (`/api/erp/stocktakings`) mit `theoreticalStockLevelInBaseUnits` und
`countedAmountInBaseUnits` je Position. Sie ist eine echte Zählung zu einem
bekannten Stichtag. Wer den Zutatenverbrauch rechnen will, stellt sie gegen die
Bestellungen — nicht gegen einen Lagerstand, der als Beiwerk in einer
Bestellantwort mitgeliefert wurde.

## Nulltage hinter dem Fenster, Nachlese, Erstfehler (Migration `0100`, 10.09.2026)

Vier Änderungen am Lauf, alle aus der Importprüfung der Läufe 112–120
(`fehlerkatalog.md`, „Vier Befunde aus neun Nächten Import").

**`nulltageNachziehen()` — nach `linaNachfuellen()`.** Liest `mart.umsatztag_luecke`
(`zustand = 'faellig'`): Geschäftstage, an denen `core.artikelverkauf_tag` Umsatz kennt und
`core.umsatzbericht_tag` null steht, älter als das Fenster. Jeder Tag wird für jeden aktiven
Konzern-Tagesbericht eingereiht, dessen eigenes Fenster ihn nicht mehr erreicht — nicht für das
Orakel `getArtikelverkaufsbericht`, nicht für Ladenakte. Priorität `nacharbeit`. Höchstens
`NULLTAGE_JE_LAUF` Tage je Nacht. Die Sicht kennt fünf Zustände: `im Fenster` (holt der Lauf
ohnehin), `faellig`, `eingereiht`, `wartet` (vor weniger als sieben Tagen nachgeholt, immer noch
null), `aufgegeben` (dreimal nachgeholt). Die Prüfübersicht zählt nur `aufgegeben`.

**`nachleseNachziehen()` — danach.** Für Endpunkte mit `nachlese_tage` (heute nur
`getPersonalkosten`, 62) einmal im Monat die Tage zwischen Fensterende und Nachlese-Tiefe,
höchstens `NACHLESE_JE_LAUF` je Lauf. Merker `nachlese:<endpunkt>` trägt den Monat. 41
Aufrufe je Monat.

**Der Status kennt Erstfehler und Wiederholer.** `Anbieterstand` zählt beide getrennt; nur
`erstfehler > 0` macht eine Spur und damit den Lauf `teilweise`. Wiederholer stehen in der
Notiz („(552 Posten, davon 2 bekannte Wiederholer)"). Ein aufgegebener Posten zählt als
`uebersprungen`, nicht mehr zusätzlich als `fehler` — `sync.lauf` und `sync.aufgabe` stimmen
damit wieder überein. `aufgaben_gesamt` bleibt `ok + keine_daten + fehler`.

**Nachttakt für HTTP 500 auf `fn:bestellpositionen`.** `faellig_ab = morgen 00:00 UTC`,
`versuche` zählt Nächte bis `FN_POSITIONEN_MAX_NAECHTE`; danach der bekannte Weg über
`aufgegeben` und Wiederbelebung. Die e2e-Tests im Block „Fehlerhaeufung und die Notbremse"
prüfen Takt, Grenze und Zählung.

**Und der Container hat jetzt `pflege/`.** `COPY pflege ./pflege` im Dockerfile; ohne die Zeile
las `pflegeNachlauf()` in Produktion nie eine Datei (`sync.pflege_import`: 0 Zeilen bis
10.09.2026). Ein fehlender Ordner ist `log.warn`, kein `debug`.

**Für die Tests:** die e2e-Umgebung setzt `HISTORIE_JE_LAUF`, `NULLTAGE_JE_LAUF` und
`NACHLESE_JE_LAUF` auf 0. Ein Lauf holt dort nur, was der Test eingereiht hat; alles andere
lief in das Fünf-Sekunden-Limit des Durchstichs und hielt die Laufsperre für den Rest der Datei.

## Lochtage: wenn beide Berichte leer sind (Migration `0101`, 14.09.2026)

**Der Fall, den `nulltageNachziehen()` nicht sieht.** Es verlangt Artikelverkauf über null bei
Tagesumsatz null — den Kassenausfall mit später Nachlieferung. Am 20.–22.07.2026 stehen aber
**beide** Berichte leer: der erste echte Lauf am 26.07. holte die Tage vier bis sechs Tage nach
dem Geschäftstag, und LINA hatte sie noch nicht (der 23.07. kam im selben Lauf ebenso mit
`columns: 0` zurück und war am 02.08. voll). Das tägliche Fenster begann am 02.08. und reichte
bis zum 23.07.; `historieNachziehen()` hält einen `ok`-Posten für erledigt. Der 22.07. stand
seitdem bei allen 141 Betrieben auf null, in jeder Auswertung, sieben Wochen lang — die Karte
„Tage mit Datenloch" zeigte ihn mit dem Satz „gehören neu eingereiht", und niemand tat es.

**`lochtageNachziehen()` — nach `nulltageNachziehen()`.** Liest `mart.umsatz_lochtag`
(`zustand = 'faellig'`): Geschäftstage, an denen weniger als 60 % der Betriebe Umsatz melden,
die es im 28-Tage-Schnitt davor taten. Das Signal ist der Umsatzbericht selbst, deshalb gibt es
hier kein Orakel und keine Ausnahme: jeder Tag wird für **jeden** aktiven Konzern-Tagesbericht
eingereiht, dessen Fenster ihn nicht mehr erreicht — auch für den Artikelverkauf. Priorität
`nacharbeit`, höchstens `LOCHTAGE_JE_LAUF` (10) Tage je Nacht; ein Tag kostet bis zu 16
Aufrufe. Zustände und Zähler wie bei den Nulltagen: `im Fenster`, `faellig`, `eingereiht`,
`wartet` (eine Woche), `aufgegeben` (dreimal geholt, bleibt leer — dann hat LINA den Tag
wirklich nicht). Die Prüfübersicht zählt nur `aufgegeben`.

Der erste Lauf mit `0101` (14.09.2026) holte den 21. und 22.07. neu — und bekam byte-gleich
dieselben leeren Antworten wie am 26.07. LINA hat die Tage nicht. Sie gehen jetzt den
vorgesehenen Weg: `wartet`, zwei weitere Anläufe, `aufgegeben`. Die 2 in der Prüfübersicht ist
dann eine Aussage über das Kassensystem, keine offene Arbeit (`fehlerkatalog.md`, Nachtrag).

**Für die Tests:** `LOCHTAGE_JE_LAUF` steht in der e2e-Umgebung ebenfalls auf 0.

## Verwaiste Läufe schließen sich beim nächsten Start (14.09.2026)

**Der Fall:** Ein Push auf `main` löst den Deploy aus, und der Containerwechsel beendet den per
`docker exec` gestarteten Sync **ohne Signal** — Lauf 125 am 14.09.2026 um 21:58, mitten in den
Belegarchiv-Zählungen. Die Laufsperre hängt an der Verbindung und ist sofort frei; die Zeile
in `sync.lauf` bleibt auf `laeuft` mit null Zählern, ein reservierter Posten wartet die
Stundengrenze ab. Das Signal-Handling vom 25.07.2026 hilft hier nicht, es bekommt kein Signal.

**`verwaisteLaeufeSchliessen()` — in `workerLauf()`, nach der Sperre, vor der eigenen Zeile.**
Wer die Sperre hält, weiß: kein Lauf auf `laeuft` hat noch einen Prozess. Jeder solche
Vorgänger wird `abgebrochen`, mit den Zählern aus `sync.aufgabe` (gleiche Rechnung wie
`laufFortschreiben`), dem Ende seiner letzten Aufgabe als `beendet_am` und einer Notiz;
reservierte Posten werden freigegeben. Ein übersprungener Start (Sperre belegt) tut das
ausdrücklich nicht — dort lebt der Blockierer.

**Die Regel dazu steht in `AGENTS.md`:** kein Push auf `main`, solange ein Lauf aktiv ist.

## Betriebsberichte: je Betrieb, verschränkt, mit Gegenprobe (Migrationen `0113`–`0115`, 22.09.2026)

Plan und Begründung: `plan-lina-vollabzug.md` (Abschnitte 3–5, Entscheidungen E1–E8). Hier
steht, wie der Importer es tut.

### Das Register und der Endpunkt

`src/lina/betriebsberichte.ts` ist ein **eigenes** Register, nicht Teil von `ENDPUNKTE`. Jeder
aktive Eintrag dort speist die Konzern-Einreihzweige (`linaNachfuellen`, `historieNachziehen`,
Nulltage, Nachlese) — und die kennen keinen Betrieb. Die vier früheren `getReport:*` mit
`/finanzen/analytics/getReport?storeId=` sind aus `ENDPUNKTE` entfernt: dieser Weg liefert für
jeden Betrieb leere Gerüste (KORREKTUR 7). Der richtige:

```
GET /intranet/storeanalytics/getReport?report=<id>&von=1.8.2026&bis=31.8.2026&reltime=custom&interval=<n>&laden=<encId>
```

`laden` setzt der Worker aus `sync.warteschlange.betrieb_enc_id` (`worker.ts`, Parametername aus
`Endpunkt.betriebParameter`). Ein Posten mit Betrieb für einen Endpunkt ohne Betriebsparameter
wirft — er liefe sonst gegen den Sitzungsbetrieb.

| Klasse | Zeitraum eines Postens | Berichte |
|---|---|---|
| T | ein Tag | 92 (~~88~~ abgeschaltet 23.09.2026) |
| W | eine ISO-Woche (Mo–So), nie länger | 96, 86, 113 |
| M-Tag | ein Kalendermonat, Zeilen tragen ihr Datum | 97 (`interval=3`), 90, 108, 61 |
| M | ein Kalendermonat | 39, 99, 60, 53, 57, 68, 69, 112, 71, 75, 76 |

Registriert, aber aus: 38 (steckt in 39), 114 (für Düsseldorf echt leer), 81/82 (Gutscheine, 0
Zeilen — mit `sync.quelle` `erwartet: false`), 107/23 (500 mit leerem Rumpf, auch über `laden=`),
**88 (Finanzwege, abgeschaltet 23.09.2026 — 97 liefert dieselbe Tabelle je Tag; `sync.quelle`
`erwartet: false` mit Begründung, Lader bleibt).**

### Einen Betriebsbericht abschalten (seit `0119`, 23.09.2026)

Erstmals an 88 durchgespielt. Was `aktiv: false` bewirkt und was nicht:

* **Einreihen:** `betriebsberichteNachfuellen()` liest nur `AKTIVE_BETRIEBSBERICHTE` — kein
  Erstabruf, kein Nachlauf, keine Gegenprobe mehr.
* **Schon eingereihte Posten** würde der Worker trotzdem ziehen: er findet den Endpunkt über
  `endpunkt()` im ganzen Register. Deshalb schließt `abgeschalteteBetriebsberichteSchliessen()`
  (am Anfang von `betriebsberichteNachfuellen()`, auch unter der Notbremse) jeden offenen,
  nicht in Arbeit befindlichen Posten eines inaktiven Betriebsberichts mit
  `ergebnis = 'abgeschaltet'`. Das Ergebnis wird nicht wiederbelebt und steht nicht in
  `mart.posten_aufgegeben`. Einen Posten in Arbeit fasst es nicht an; wird er nach einem Abbruch
  freigegeben, schließt ihn der nächste Lauf.
* **Laden** bleibt: der Registereintrag und der Lader stehen weiter, damit `core` aus den
  vorhandenen Rohantworten neu aufbaubar ist (harte Regel 4). Test: „88 und 97" in
  `src/sync/betriebsbericht.test.ts` lädt eine 88-Rohantwort durch den abgeschalteten Eintrag.
* **Sichtbar** bleibt es über `sync.quelle` (`erwartet: false` mit Bemerkung, Eintrag in
  `src/sync/quellen.ts`): `mart.betriebsbericht_luecke` meldet den Bericht nicht mehr,
  `mart.betriebsbericht_gegenprobe.nachholen` sagt `abgeschaltet` statt `faellig`. Den Ladestand
  (`mart.betriebsbericht_ladestand*`) nimmt `0119` für 88 ausdrücklich heraus — nicht über
  `erwartet`, weil unter der Notbremse jeder Bericht auf nicht erwartet steht und der Ladestand
  gerade dann sagen muss, was fehlt. Wer einen weiteren Bericht abschaltet, dessen Sichten aus
  einer anderen Quelle lesen, ergänzt dort die Bedingung.

### Der laufende Monat aus 97 (seit `0120`, 23.09.2026)

Seit 88 abgeschaltet ist, kommen die Finanzwege nur aus 97, einem Monatsbericht. Der Erstabruf holt
einen Monat erst ab Monatsende + `BETRIEBSBERICHT_REIFE_TAGE` (7) — bis zu fünf Wochen hinter dem
Tag. Deshalb holt der Einreihweg 97 (Registerflag `laufenderMonat`) jede Nacht zusätzlich:

* **Schritt 0a — Teilmonat.** Zeitraum Monatserster bis `heute − 1` (`heute` ist der Geschäftstag
  des Laufs, `heute − 1` der letzte abgeschlossene), je Betrieb mit Umsatz darin (Umsatzbericht
  ODER Artikelverkauf), `nachladen = false` → Phase A. Einmal je Schlüssel. Am Monatsersten ist
  `heute − 1` der Monatsletzte: der Posten ist dann der ganze Vormonat.
* **Schritt 0b — vorläufige nachziehen.** Jede Abrufzeile mit `vorlaeufig = true`, die kein offener
  Posten enthält, wird jede Nacht neu eingereiht, bis ein Abruf ab Monatsende + 7 sie endgültig
  macht. Nicht erneut, wenn seit dem letzten Laden schon ein Posten dafür lief (`keine_daten`,
  Fehler — sonst liefe ein leerer Monat 60 Nächte) oder in den letzten 20 Stunden einer
  angelegt wurde.
* **Der Lader** (`src/sync/betriebsbericht_laden.ts`) setzt `core.betriebsbericht_abruf.vorlaeufig`
  (`abrufVorlaeufig()`: Ende weniger als 7 Tage vor dem Geschäftstag des Abrufs), schreibt bei 97
  nur Blöcke im angefragten Zeitraum (andere → `sync.schema_abweichung`, `zeilen_ausserhalb`) und
  **löscht jede Abrufzeile und jeden LINA-Hinweis, deren Zeitraum der neue Abruf ganz enthält**.
  Die Daten löscht er ohnehin je von..bis. So ersetzt 1.–21. den Teilmonat 1.–20., der Vollmonat
  beide, und `mart.finanzweg_tag` sieht jeden Tag genau einmal.
* **Die Prüfsichten** sehen es: `mart.betriebsbericht_gegenprobe.befund = 'vorlaeufig'` (nicht
  gegen den Umsatzbericht gestellt, kein Nachholen), `mart.betriebsbericht_ladestand_monat`
  „teilweise" mit `betriebe_vorlaeufig`, live gelesen statt aus der Materialisierung.
  `mart.betriebsbericht_luecke` fragt 97 ohnehin erst ab Monatsende + 9.
* **Erstabruf und Nachlauf:** der Erstabruf reiht einen Vormonat, der über 0a schon geholt wurde,
  nicht noch einmal ein (derselbe Schlüssel hatte einen Posten) — 0b macht ihn endgültig. Der
  Nachlauf fragt seit `0120` nach dem **letzten** Abruf vor Ende + 14 statt nach „genau einem";
  sonst bekäme ein siebenmal vorläufig geholter Monat nie seinen Nachlauf.
* **Zulauf:** `sync.quelle` erwartet 97 täglich (36 h), nicht mehr monatlich.

Kosten: ≈ 62 Aufrufe je Nacht, in den ersten sieben Tagen eines Monats ≈ 124. Tests:
„laufender Monat: …" und „Einreihen: laufender Monat am Monatsersten …" in
`src/sync/betriebsbericht.test.ts`, die Grenze von `abrufVorlaeufig()` in `src/sync/waechter.test.ts`.

### Der Einreihweg: `betriebsberichteNachfuellen()` (`src/sync/nachfuellen.ts`)

Der **einzige** Schreiber von `betrieb_enc_id` außer dem Fensterteilen im Worker (der Wächtertest
prüft das am Quelltext). ~~Drei~~ Fünf Quellen, in dieser Reihenfolge — 0a und 0b (laufender
Monat, vorläufige nachziehen) siehe oben, seit `0120`:

1. **Gegenprobe nachholen** — `mart.betriebsbericht_gegenprobe.nachholen = 'faellig'`: LINAs
   Summe traf den Umsatzbericht nicht, der letzte Abruf ist über eine Woche her, weniger als
   dreimal nachgeholt, Zeitraum jünger als 60 Tage. Priorität 50, `nachgeholt + 1`.
   **Seit `0121` nicht, wenn der Fehler bei uns liegt:** liegt LINAs Summe über dem
   Umsatzbericht und enthält der Zeitraum einen Lochtag (`mart.umsatz_lochtag`) oder einen
   Nulltag des Betriebs (`mart.umsatztag_luecke`), sagt die Sicht `befund = 'umsatzbericht
   lueckenhaft'` und `nachholen` NULL — der Code hier ist unverändert, er liest nur `faellig`.
   Anlass: 21./22.07.2026, ~1.100 Abrufe, ~2.800 Aufrufe ohne Ertrag (`fehlerkatalog.md`,
   25.09.2026). Gemessen auf dem Klon mit ~16.300 Abrufzeilen: die ganze Sicht 0,28–0,38 s
   (vorher 0,07 s — der Aufschlag ist `mart.umsatztag_luecke`, einmal je Abfrage und nur, wenn
   eine Zeile überhaupt abweicht), der Filter dieses Schritts 49 ms (vorher 40 ms); mit 454.904
   Zeilen beide ~2,1 s.
2. **Nachlauf** — ein Zeitraum, dessen ~~erster~~ **letzter** (seit `0120`) Abruf vor Ende +
   `BETRIEBSBERICHT_NACHLAUF_TAGE` (14) lag, wird einmal neu geholt. Das ist das Nachzügler-Fenster der Betriebsberichte; für
   den Backfill fällt es weg.
3. **Erstabruf** — Monat für Monat rückwärts bis `HISTORIE_AB`. Treiber sind Betrieb-Tage mit
   Umsatz aus **Umsatzbericht ODER Artikelverkauf** (die Vereinigung, Plan 5.2). Daraus je
   Klasse der Zeitraum (Tag, ISO-Woche, Monat); fällig, wenn sein Ende
   `BETRIEBSBERICHT_REIFE_TAGE` (7) zurückliegt. Eingereiht wird, was es für genau diesen
   Zeitraum **je** gab — gleich mit welchem Ausgang (`NOT EXISTS` gegen alle Posten, Index
   `warteschlange_betrieb_einheit`).

**Neueste zuerst über alle Betriebe:** die Monate absteigend, im Monat `ORDER BY von DESC`, und
`sync.posten_holen()` sortiert ebenso. Nach der ersten Nacht ist der jüngste Zeitraum für alle
Betriebe da. Test: „neueste zuerst: bei knapper Obergrenze …" in `src/sync/betriebsbericht.test.ts`.

**Die Obergrenze zählt die offenen mit:** eingereiht werden höchstens
`BETRIEBSBERICHT_JE_LAUF − offene Betriebsbericht-Posten`. Sonst wüchse die Schlange jede Nacht um
das, was der Lauf nicht geschafft hat.

**Gemessen am lokalen Klon (22.09.2026, Daten bis 12.08.2026):** 455.919 Posten für die ganze
Historie seit 2018 (92 und 88 je 153.363, 96/86/113 je 22.821, 15 Monatsberichte je 5.382).
**Ohne 88 (abgeschaltet 23.09.2026) sind es 302.556.**
Eine Nacht mit 10.500 Posten einzureihen dauert 0,3 s. Ist alles eingereiht, prüft jeder Lauf
alle Monate erneut und findet nichts — **27 s je Nacht**. Das ist der Preis dafür, dass ein
nachträglich auftauchender Umsatztag auch in einem alten Monat noch gefunden wird.

### Die Verschränkung: `linaPostenHolen()` (`src/sync/worker.ts`)

Entscheidung E8: *„solange wir das System nicht zuballern und sich über alle API-Aufrufe des
gleichen Systems verteilen."* Die LINA-Spur zieht **abwechselnd**: nach einem Betriebsbericht
zuerst einen übrigen LINA-Posten, nach einem übrigen zuerst einen Betriebsbericht
(`sync.posten_holen(lauf, 'lina_br' | 'lina_sonst')`, `0113`). Ist eine Hälfte leer, kommt die
andere. Test: Folge `BKBKBK`.

**Betriebsberichte bekommen, was übrig ist.** Vor jedem Zug wird gezählt, wie viele übrige
LINA-Posten gerade fällig sind; ein Betriebsbericht wird nur gezogen, wenn das Tagesbudget danach
noch für alle reicht. Test: Budget 5, vier übrige Posten → genau ein Betriebsbericht.
`TAGESBUDGET` bleibt die Obergrenze für **alle** LINA-Aufrufe.

**Das Tempo ändert sich nicht.** Es bleibt eine Schleife mit einem Client (Regel 3). Verschränkt
wird die Reihenfolge, nicht die Rate. Eine Nacht wird dadurch **länger**: bei ~5,3 s je Aufruf
sind 10.500 Aufrufe rund 15,5 Stunden, der Lauf endet ab 05:02 also gegen 20:30. ~~Phase B (die
Materialisierungen) läuft erst danach — siehe `offene-punkte.md`.~~ **Seit dem 23.09.2026
(`0116`) nicht mehr:** die Betriebsbericht-Historie läuft in Phase C, nach den Ableitungen; in
Phase A nur die laufenden Tages- und Wochenberichte. Siehe „Drei Phasen" oben.

**Notbremse:** `BETRIEBSBERICHT_JE_LAUF` (Vorgabe: gleich `TAGESBUDGET`). Auf 0 zieht der Worker
auch schon eingereihte Betriebsberichte nicht mehr, der Producer reiht nichts ein, und
`sync.quelle` führt die Berichte als `nicht erwartet` — die Notiz des Laufs sagt es
(„Betriebsberichte per Notbremse aus").

### Ein Fenster, das zu groß ist, wird geteilt — nicht wiederholt

LINA beantwortet einen zu großen Zeitraum nach ~60 s mit **504** und einer 970-kB-HTML-Seite.
Der Client liest 504 **vor** der Abwehrseiten-Prüfung (eine HTML-Seite mit zufälligem Stichwort
hätte sonst eine 24-Stunden-Zugangssperre ausgelöst). Bei einem Betriebsbericht über mehrere Tage
teilt der Worker den Posten in zwei Hälften (gleiche Priorität), schließt ihn mit dem neuen
Ergebnis `fenster_zu_gross` und zählt ihn als `uebersprungen` plus einen Fehler in Folge (eine
504-Serie soll die Notbremse erreichen, den Lauf aber nicht gelb färben). Unser eigenes
Zeitlimit (`ANFRAGE_TIMEOUT_MS`) zählt wie ein 504. Ein einzelner Tag lässt sich nicht teilen und
geht den gewöhnlichen Fehlerweg.

### Laden: ersetzen statt upserten (`src/sync/betriebsbericht_laden.ts`)

`laden()` legt wie immer zuerst `raw.api_antwort` ab und gibt Betriebsberichte dann an
`betriebsberichtSchreiben()`. Die Zeilen haben keine stabile Kennung (Rechnungsnummer 0 neunmal
an einem Tag, derselbe Artikel zweimal im Rabattbericht), also: DELETE im Zeitraum des Betriebs,
dann INSERT über `jsonb_to_recordset`, Schlüssel ist die laufende Zeile der Antwort. Stufe A hat
eigene Lader (92, 88, 97, 96), Stufe B einen **Spaltenplan** je Bericht (`SPALTENPLAENE`): Feld →
Spalte → Typ, Datum aus einer Zeilenspalte oder dem Monat, Kopfzeilen als Gruppenkontext (53/61:
Kellnerblock, 75/76: Sparte), Verdichten (99).

Jeder Abruf schreibt eine Zeile in `core.betriebsbericht_abruf` — **auch bei null Zeilen** — mit
LINAs `nBillsGesamt` und `balanceSumBrutto`. LINAs `errors` landet in `core.bericht_hinweis`.
Strukturprüfungen, die nicht scheitern lassen, sondern melden (`sync.schema_abweichung`): 92
Gruppenkopf gegen Zeilensumme, 96 Summe der Bons gegen `balanceSumBrutto`, 88/97 doppelte
Finanzwegnummer. Ein Bon außerhalb des angefragten Fensters wirft.

**Die Tagesfrage beantwortet der Posten, nicht die Antwort.** 88 schreibt für einen
Monatsaufruf `businessDate: "01.08.2026"` — nur den Ersten (gemessen beim Bau, 22.09.2026). Nur
97 (je Tag ein Block) trägt seinen Tag im Block; alle anderen Tag-/Zeitraumzuordnungen kommen
aus `zeitraum_von`/`zeitraum_bis` des Postens oder aus einer Datumsspalte der Zeile.

### Die Schemaprüfung je Bericht

`betriebsberichtSchema()` (`src/lina/schemas.ts`): die Hülle, dazu jede erwartete Spalte aus
`tableHead` (über alle Blöcke), keine unbekannte außer den Steuersatzspalten, und das angefragte
`interval` in `possibleIntervals` — LINA ignoriert ein nicht unterstütztes still.

### Doppelt kodiert

Die gespeicherten Rohantworten vom 22.09.2026 sind teils ein JSON-String mit JSON darin. Ob das
die Leitung ist oder die Art, wie sie im Browser gespeichert wurden, lässt sich aus den Dateien
nicht sicher sagen. Der Client packt bei `doppeltKodiert` einen String ein zweites Mal aus, der
Lader nimmt beides an; die Attrappe liefert standardmäßig doppelt kodiert.

### Die Attrappe und die Tests

`src/lina/mock.ts` antwortet auf `/intranet/storeanalytics/getReport` aus den echten Fixtures
(`src/transform/fixtures/betriebsbericht/`), verlangt `laden`, kennt 500-leer (`leer`), 504 ab
einer Fenstergröße (`zuGrossAbTagen`) und liefert auf dem alten Weg ein leeres Gerüst.
`src/transform/betriebsbericht.test.ts` (ohne Datenbank, inkl. Abnahme M1) und
`src/sync/betriebsbericht.test.ts` (mit `TEST_DATABASE_URL`, eigene Testdatenbank, nie mit `-t`).

## Standorte, Wetterlücken und der Rang der Betriebsberichte (29.09.2026)

**`wetterNachlauf()` ergänzt zuerst die Standorte** (`src/standort/ergaenzen.ts`,
`standortNachlauf()`), dann holt es das Wetter. Reihenfolge mit Absicht: eine Koordinate, die
heute Nacht dazukommt, ist heute Nacht ein Gitterpunkt, und `mart.wetter_rueckstand` führt seine
Jahre sofort als `fehlt`.

1. `adressenAusRawLaden()` — liest je Betrieb das jüngste Stammdatenblatt aus `raw`, wenn es
   jünger ist als `core.betrieb_adresse`. Kein Aufruf gegen LINA.
2. `standortErgaenzen()` — für Betriebe im Geschäft (operativ, inaktiv, fremdkasse) ohne
   Standort, oder mit eigenem (`lina`/`geocoding`) und inzwischen anderer LINA-Adresse:
   Nominatim, höchstens 1 Anfrage/s, `GEOCODING_JE_LAUF` (25) je Nacht. Ein Netzfehler schreibt
   nichts (nächste Nacht erneut); „nicht gefunden" schreibt die Adresse ohne Koordinate und wird
   nicht wiederholt. Trägt die PLZ mit Bundesland in `manual.plz_bundesland` nach, falls neu.

**Wetter-Backfill im laufenden Jahr:** seit `0125` kommt das laufende Jahr in den Backfill,
sobald ihm ein Tag fehlt, und wird bis **heute** geholt (nicht bis 31.12. — dahinter lieferte
Bright Sky Vorhersagen). Erste Nacht nach dem Deploy: 48 Aufrufe für 2026, dann die neuen
Gitterpunkte, neueste Jahre zuerst, innerhalb von `WETTER_BACKFILL_JE_LAUF` (60).

**Betriebsberichte: Rang und Grenze** (`0126`). `betriebsberichteNachfuellen()` reiht den
Erstabruf je Rang ein — erst Rang 1 (75, 76) bis zur Grenze, dann Rang 2 (86, 92, 96, 113), dann
Rang 3 — mit Priorität 85/86/87. `HISTORIE_RANG` in `src/lina/betriebsberichte.ts`. Die Grenze
kommt aus `mart.betriebsbericht_historie_ab()` (24 Monate), `HISTORIE_AB` bleibt als untere
Schranke. Tagesgeschäft, laufender Monat von 97, Nachlauf und Gegenprobe sind unverändert.

## Konzernberichte im Monatsschritt (`0129`, 29.09.2026)

Bis `0129` kannte `linaNachfuellen()` Zweige für `tag`, `jahr` und Momentaufnahmen, aber
keinen für `monat` — der Registerwächter (`src/sync/waechter.ts`) meldete jeden aktiven
Monatsendpunkt als Baufehler, und das war Absicht: „Wer den ersten aktiviert, baut ihn."

Der erste ist **`getPersonalkosten:monat`** — derselbe Bericht wie `getPersonalkosten`, nur
über einen ganzen Kalendermonat, weil nur dann `pek_*` Quoten sind (`datenherkunft.md`). Der
Zweig (nur `ebene: 'konzern'`):

* **die drei zuletzt abgeschlossenen Monate jede Nacht**, mit `ON CONFLICT DO NOTHING` — der
  Eindeutigkeitsindex sperrt nur offene Posten, ein erledigter Monat wird also neu geholt. Lohn
  schließt spät ab; der Tagesbericht braucht dafür `nachlese_tage: 62`.
* **ältere Monate bis 25 zurück einmal**: nur, wenn es für den Monatsersten noch gar keinen
  Posten gibt (dieselbe Sperre wie bei den Momentaufnahmen). 25, weil der Vorjahresvergleich
  zwölf Monate Verlauf braucht und jeder davon seinen Vorjahresmonat.
* **der laufende Monat nicht**: ein halber Monat ist gegen den Vorjahresmonat kein Urteil.

Kosten: ein Konzernaufruf deckt alle Betriebe — drei Aufrufe je Nacht, einmalig 25.

`laden.ts` schreibt in `core.personalkosten_monat` (eigener `case`, in
`TRANSFORMIERTE_ENDPUNKTE`), Schema wie der Tagesbericht, Zulauf-Eintrag in `quellen.ts`
(täglich, weil jede Nacht drei Monate kommen). `mart.personal_bereich_monat` wird im
Round-Table-Nachlauf vor `mart.round_table_monat` aufgefrischt.

Getestet gegen die Attrappe (`e2e.test.ts`: ein Monatsposten schreibt in die Monatstabelle und
keine Monatszeile in `core.personalkosten`). **Gegen das echte LINA noch nicht gelaufen** —
Gegenprobe nach der ersten Nacht in `offene-punkte.md`.


## Ein Dienst sagt, wie er ausgegangen ist (05.10.2026)

`sync.ts` schrieb bis hierhin „ok" für jeden Dienst, der nicht warf — und keiner wirft. Ein
Dienst darf jetzt einen Text zurückgeben (`yextNachlauf()`: `ok`, `teilweise`, `fehler`,
`nicht faellig`, `nicht eingerichtet`), und die Zeile `phase a fertig — dienste gelaufen` druckt
ihn. Die Yext-Analytics schreiben ihren Ausgang in den Merker `yext_analytics`; `/status` liest
ihn, statt nur auf leere Tabellen zu prüfen. Eine Entität, die Yext nicht mehr kennt, wird aus
dem Analytics-Filter ausgeklammert und gemeldet, statt den ganzen Bericht zu kippen.
Hergang: `fehlerkatalog.md`, 05.10.2026.

## Rezepturen (`0132`, 15.10.2026)

Vier FoodNotify-Endpunkte (`src/foodnotify/endpunkte.ts`), dieselbe FN-Spur, derselbe Client und
Takt — ~~Phase A~~ seit dem 15.10.2026 Phase A (Tagesgeschäft) **und** Phase C (Nachladen), siehe
„Zwei Wege" unten. Transformation in `src/foodnotify/rezept.ts`, Laden in `src/foodnotify/laden.ts`,
Einreihen in `rezepteNachfuellen()` (`src/sync/nachfuellen.ts`, aufgerufen am Ende von
`foodnotifyNachfuellen()`).

| Endpunkt | Pfad | Priorität | Wann |
|---|---|---|---|
| `fn:rezepte` | `/api/recipes?page=N` | 40 | Seite 1 je Marke jeden Tag; Seite 1 reiht 2…N ein (Sperre `offen`) |
| `fn:rezept` | `/api/recipes/{id}` | 41 | Verweise (`subRecipeId`) auf Rezepte, die wir nicht kennen; im Umlauf für `in_liste = false` |
| `fn:rezept_zutaten` | `/api/recipes/{id}/ingredients` | 41 | neue Rezepte sofort, bekannte im Umlauf |
| `fn:rezept_meta` | `/api/recipes/{id}/meta` | 41 | immer zusammen mit den Zutaten |

~~**Obergrenze und Umlauf, kein Handbefehl.** `REZEPTE_JE_LAUF` (1.500) deckelt Kopf, Zutaten und
Meta je **Kalendertag** über alle Marken; gezählt wird an `sync.warteschlange` (`rezeptBudgetRest()`),
weil an drei Stellen eingereiht wird. Die Listenseiten zählen nicht mit (`entscheidungen.md`,
15.10.2026). `REZEPT_UMLAUF_TAGE` (14): ein Rezept, dessen `zutaten_geholt_am` älter ist, wird neu
gelesen — FoodNotify hat kein Änderungsdatum. Reihenfolge im Nachfüllen: Verweise, dann nie geholte
Rezepte, dann die ältesten; die Marken im Wechsel (`row_number() OVER (PARTITION BY marke_key)`).
Zutaten und Meta werden nur als Paar eingereiht; was nicht mehr passt, steht als `liegenGeblieben`
im Log und kommt in der nächsten Nacht zuerst. `REZEPTE_JE_LAUF = 0` ist die Notbremse: die Liste
läuft weiter, die Detailquellen stehen in `sync.quelle` als „nicht erwartet".~~ Ersetzt am 15.10.2026:

**Zwei Wege, keine Obergrenze je Nacht** (Entscheidung Eugene, `entscheidungen.md` 15.10.2026 —
nach der Probe: rund 17.700 Rezepte, davon 12.655 bei Wilma Wunder). Der Posten entscheidet
(`sync.warteschlange.nachladen`), nicht die Uhr — wie bei LINA seit `0116`.

* **Tagesgeschäft** (`nachladen = false`, Phase A, `sync.posten_holen(…, 'fn_laufend')`):
  `rezepteNachfuellen()` reiht je Marke Seite 1 ein. Die Liste ist nach `createdAt` **absteigend**
  sortiert (Neuestes vorn). Trägt eine Seite ein neues Rezept, holt der Lader die nächste Seite —
  bis eine Seite nur Bekanntes trägt. ~~Ausnahme: kennt die Marke noch kein Rezept, blättert das
  Tagesgeschäft nicht (sonst liefe der ganze erste Abzug in Phase A).~~ **Falsch (Review
  15.10.2026):** kennt eine Marke nach Nacht 1 nur Seite 1, wäre ab Nacht 2 jede Seite „neu" — alle
  507 Wilma-Wunder-Seiten samt Details liefen in Phase A. Seitdem blättert das Tagesgeschäft **nur,
  wenn eine volle Runde die Liste schon einmal ganz gelesen hat** (`rezept_liste_stand.
  volle_runde_fertig_ende`), und höchstens bis `REZEPT_TAGESGESCHAEFT_SEITEN` (10). Vorher holt es
  nur die neuen Rezepte von Seite 1. Wird der Deckel erreicht und trug die Seite noch Neues, steht
  das in `rezept_liste_stand.tagesgeschaeft_gedeckelt_am` und als Zustand `tagesgeschaeft
  gedeckelt` in `mart.rezept_stand` (Prüfzeile). Neue Rezepte reihen Zutaten
  und Meta sofort ein, Verweise ihren Kopf — alles im Tagesgeschäft, ohne Grenze. Seite 1 stempelt
  `core.rezept_liste_stand.seite1_am` und die Gesamtzahl (`totalItems`).
* **Nachladen** (`nachladen = true`, Phase C — die FoodNotify-Spur läuft dort seit `0132` mit,
  derselbe `FnClient`, kein zweiter, Regel 3): die **volle Listenrunde** einmal je Woche
  (`{seite, runde: 'voll'}`; Seite 1 reiht alle übrigen ein), Verweise auf unbekannte Rezepte, der
  **erste Abzug** (alle Rezepte ohne Zutaten, mengenbasiert in einer Anweisung eingereiht) und der
  **Umlauf** (`REZEPT_UMLAUF_TAGE` = 14, **verteilt seit `0134`**, Absatz „Umlauf verteilt" unten;
  Rezepte, die nie in der Liste standen oder ~~seit drei
  Tagen~~ in der letzten **abgeschlossenen** vollen Runde nicht mehr gesehen wurden, mit Kopf — er
  trägt `archived`). Eine Runde gilt als abgeschlossen, wenn keine ihrer Seiten mehr offen ist; der
  Lader stempelt dann `volle_runde_fertig_beginn` (= Beginn der Runde) und `_ende`. Die
  Drei-Tage-Regel setzte eine täglich ganz gelesene Liste voraus, die es seit dem Tagesgeschäft
  nicht mehr gibt (Review 15.10.2026).
  **Runde mit Lücke** (Nachprüfung 15.10.2026, Regel 10): scheitert die letzte offene Seite einer
  Runde dauerhaft, käme der Stempel des Laders nie. `rezepteNachfuellen()` schließt deshalb jede
  begonnene Runde ab, von der keine Seite mehr offen ist — auch wenn einzelne aufgegeben sind; die
  Lücke bleibt in `mart.rezept_stand.liste_noch_unbekannt` und `mart.posten_aufgegeben` sichtbar.
  Hängt eine Seite dagegen offen (Wiedervorlage, Nachladen aus, Budget leer) und ist die Runde
  älter als drei Tage, zeigt `mart.rezept_stand` den Zustand `volle runde nicht abgeschlossen`,
  auffällig in der Prüfzeile. Begrenzt nur durch `FN_TAGESBUDGET` und
  `NACHLADEN_BIS`; was eine Nacht nicht schafft, bleibt offen und wird nicht doppelt eingereiht.
* **Notschalter `REZEPTE_NACHLADEN`** (1/0): 0 reiht kein Nachladen mehr ein und startet die
  FoodNotify-Spur in Phase C nicht; das Tagesgeschäft läuft weiter. `sync.quelle` führt Zutaten
  und Meta dann als „nicht erwartet".
* **Regel 10:** Phase C meldet die FoodNotify-Spur als `teilweise`, wenn sie nichts schafft, obwohl
  Nachlade-Posten fällig sind, und nennt die offenen in der Notiz („Nachladen FoodNotify: …").
  `mart.rezept_stand` zeigt je Marke den Fortschritt (`rezepte_fn`, `rezepte`, `mit_zutaten`,
  `ohne_zutaten`, `abzug_pct`) und `liste veraltet`, wenn Seite 1 länger als 36 h nicht kam.
  ~~„kein FoodNotify-Zulauf" für jede Marke ohne `fn:profil`/`fn:kostenstellen` in sieben Tagen~~ —
  damit fiel eine Marke mit ausgefallenem Zugang aus der Prüfzeile (Review 15.10.2026). Jetzt:
  „kein FoodNotify-Zulauf" nur, wenn die Marke **nie** eine FoodNotify-Aufgabe hatte; liegt der
  letzte erfolgreiche Abruf von `fn:profil`, `fn:kostenstellen` oder `fn:rezepte` länger als 36 h
  zurück, heißt der Zustand `zugang ausgefallen` und zählt als auffällig.
  `sync.lauf.nachladen_posten/_offen` bleiben LINA-Zahlen.

**Umlauf verteilt (`0134`, 19.10.2026).** ~~Fällig ist, wessen Zutaten älter als
`REZEPT_UMLAUF_TAGE` sind.~~ Diese Regel hätte die ~17.700 Rezepte des ersten Abzugs (15./16.10.2026)
um den 29./30.10. alle in einer Nacht fällig gemacht (~35.000 Aufrufe) und danach alle 14 Tage wieder.
Jetzt entscheidet `sync.rezept_umlauf_faellig(fn_id, zutaten_geholt_am, now(), REZEPT_UMLAUF_TAGE)`:
Jedes Rezept hat einen festen Tag (`fn_id mod 14 = Tageszahl mod 14`, Kalendertag in Berlin). An
diesem Tag ist es fällig, wenn der letzte Abruf mindestens einen Tag alt ist. Älter als der Umlauf
ist es immer fällig, damit eine ausgefallene Nacht am nächsten Tag nachgeholt wird. Kein Rezept wird
älter als Umlauf + 1 Tage, solange höchstens eine Nacht ausfällt. In Ruhe sind es ~1.260 Rezepte bzw.
~2.500 Aufrufe je Nacht. Warum ein Tag und nicht ein halber Zyklus: `entscheidungen.md`, 19.10.2026.
Bleibt der Umlauf zurück, zählt `mart.rezept_stand.ueberfaellig` die Rezepte, die älter als Umlauf +
2 Tage sind. Der Zustand heißt dann `umlauf ueberfaellig` und ist in der Prüfzeile auffällig.
Den Umlauf kennt die Sicht nur, weil `rezepteNachfuellen()` den wirksamen `REZEPT_UMLAUF_TAGE` bei
jedem Lauf (auch im Trockenlauf, dort zurückgerollt) nach `sync.merker` schreibt
(`rezept_umlauf_tage`); ohne Merker gilt 14, sichtbar in `umlauf_tage_quelle`. Die Funktion und die
Sicht rechnen in Berliner Ortszeit, nicht in der Sitzungszeitzone: die Verbindungen des Importers
laufen in Produktion unter UTC, und `now() - interval '14 days'` wäre dort um die Zeitumstellung
eine Stunde verschoben — genug, um eine Tagesgruppe einen Tag zu früh „älter als der Umlauf"
werden zu lassen (Review 19.10.2026).
Erster Abzug, neue Rezepte und Tagesgeschäft sind unverändert.

**Sperren.** Gegen einen offenen Zwilling und gegen einen, der innerhalb des Umlaufs schon einmal
eingereiht wurde. Für Zutaten im Umlauf gilt das seit `0134` nur, wenn **nach** diesem Posten keine
Zutaten mehr ankamen (`erstellt_am > zutaten_geholt_am`). Ein erfolgreich gelesenes Rezept sperrt
seinen nächsten Tag also nicht. Sonst fiele es aus seinem Tag, sobald der Posten vor 14 Tagen ein paar
Sekunden später angelegt wurde als heute. Ein 404 sperrt weiter für einen Umlauf. ~~Ein gelöschtes Rezept (HTTP 404) wird so höchstens einmal je Umlauf gefragt.~~
Das stimmte nicht (Review 15.10.2026): ein 404 war `aufgegeben`, `aufgegebeneWiederbeleben()` holte
ihn dreimal zurück (bis zu acht Aufrufe je Umlauf), und er stand für immer in
`mart.posten_aufgegeben`.

**HTTP 404 auf `fn:rezept`, `fn:rezept_zutaten`, `fn:rezept_meta`** schließt der Worker jetzt mit
`ergebnis = 'nicht_gefunden'` (neu in `0132`, nicht wiederbelebbar, zählt nicht als Erstfehler) und
setzt `core.rezept.fehlt_seit`. Ein späterer erfolgreicher Abruf (Liste, Kopf, Zutaten, Meta) setzt
es zurück. Damit wird ein gelöschtes Rezept wirklich höchstens einmal je Umlauf gefragt. Sichtbar:
`mart.rezept_stand.nicht_gefunden`, `mart.rezept_position.fehlt_seit`,
`mart.artikel_in_rezept.rezept_fehlt_seit`; Verweise auf Rezepte, die wir gar nicht kennen, zählt
`mart.rezept_stand.verweise_ohne_rezept`.

~~**HTTP 404 auf `fn:rezept`, `fn:rezept_zutaten`, `fn:rezept_meta`** schließt der Worker mit
`nicht_gefunden`~~ — **nicht jedes 404 (18.11.2026).** FoodNotify antwortet auch auf einen fehlenden
Pflichtparameter mit 404 („Dieser Wert sollte nicht leer sein.", `foodnotify-interna-aus-fehlermeldungen.md`
§4). Ein solches 404 trägt am Ergebnis `anfrageFehler` (siehe „FoodNotify: Fehlertexte und 404" unten)
und ist **kein** gelöschtes Rezept: `alsNichtGefundenVerbuchen()` lässt es durch in den gewöhnlichen
Fehlerpfad (`aufgegeben`, Text in `letzter_fehler`, Erstfehler), `fehlt_seit` bleibt unberührt.

**Antwortform.** `rezeptStrukturFehler()` prüft vor dem Laden die gemessene Form (Zutaten: Liste,
Meta: Objekt mit `weight`, Kopf: Objekt mit `id`, Liste: Liste). Bei einem Befund sichert `fnLaden`
die Rohantwort, schreibt `sync.schema_abweichung` und wirft — der Posten scheitert sichtbar, `core`
bleibt unberührt. Vorher hätte eine fremde Hülle still `[]` geliefert, die Zutaten gelöscht und
`zutaten_geholt_am` gestempelt. Für den Fall, dass doch einmal eine ganze Marke leer läuft, kennt
`mart.rezept_stand` den Zustand `zutaten leer` (Teil der Prüfzeile).

**Laden.** Liste und Einzelkopf: Upsert auf `(marke_key, fn_id)`, `in_liste` wird nur gesetzt, nie
zurückgenommen. Neue Rezepte reihen ihre Zutaten im selben Lauf ein, solange das Budget reicht.
Zutaten: je Rezept `DELETE` + `INSERT` in der Transaktion der Rohantwort; danach Verweise auf
unbekannte Rezepte als `fn:rezept` (Budget). Eine **zweite Seite** bei `/ingredients` wirft — gemessen
sind höchstens 13 Zutaten je Rezept bei 25 je Seite, und ein stilles Abschneiden sähe aus wie ein
kurzes Rezept (die 800er-Inventuren vom 13.08.2026).

**Regel 10.** `sync.quelle`: `fn:rezepte`, `fn:rezept_zutaten`, `fn:rezept_meta` (täglich),
~~`fn:rezept` (wöchentlich)~~ `fn:rezept` (seit dem Review **nicht erwartet**: er läuft nur für
Verweise und im Umlauf, eine Wochenkadenz schlüge dauernd falsch an) und `core:rezept` (jetzt erwartet, gemessen an `zuletzt_am` — vorher
`erstellt_am`, das ist FoodNotifys Anlagedatum). Je **Marke** misst `mart.rezept_stand`; eine
Marke mit FoodNotify-Zulauf und einer Rezeptliste älter als 36 Stunden steht in
`mart.pruefung_uebersicht`.

**Trockenlauf:** `bun run einreihen --rezepte --dry-run` rechnet `rezepteNachfuellen()` in einer
Transaktion und rollt sie zurück; er gibt die Zahlen je Marke aus und schreibt nichts.

**Attrappe und Tests.** `src/foodnotify/mock.ts` liefert sechs echte Enchilada-Rezepte
(`src/foodnotify/fixtures/rezepte.json`): zwei Listenseiten, drei Rezepte nur über Verweise, eine
Kette über drei Ebenen (200004 → Sweet & Sour Mix 20 L → Popcorn Shot Basisartikel → 2cl Popcorn
Shot). `src/foodnotify/rezept.test.ts` ohne, `src/foodnotify/rezept_db.test.ts` mit
`TEST_DATABASE_URL` (Durchstich mit Worker, Idempotenz, Neuaufbau aus `raw`, Umlauf, Obergrenze,
Zyklus, Regel 10).

### Rezept-Probe vor dem ersten echten Lauf: `bun run rezepte-probe` (15.10.2026)

`src/rezepte_probe.ts` liest FoodNotify — **nur GET**, nur die vier Pfade des Importers (dieselben
`fnEndpunkt`-Einträge, derselbe `FnClient`, dieselben FN_*-Variablen) — und belegt, dass die
Antworten die Form haben, die `fnLaden` erwartet. Gedacht für den Schritt vor dem Push von `0132`.

* Je Marke: Listenseite 1 (Rohform, `totalItems`/`totalPages`), Rezept A (erster Listeneintrag:
  Kopf, Zutaten, Meta) und Rezept B mit Unterrezept — hat A eines, ist B dieses Unterrezept (der
  Weg über `/api/recipes/{id}`), sonst werden die Zutaten der nächsten höchstens zwei Einträge
  angesehen. Jede Antwort läuft durch `rezeptStrukturFehler` und die Transformationen des
  Importers; bei Abweichung stehen die obersten Schlüssel im Bericht. Dazu ein Feldabgleich der
  Zutaten gegen die gemessenen Felder (`kind, artikelId, supplier, subRecipeId, quantity, unit,
  cost, group, id, name`).
* **Anmeldung höchstens einmal je Marke**; scheitert sie, wird die Marke übersprungen und gemeldet.
  Zugangsdaten werden nie ausgegeben.
* **Tempo:** mindestens 1 s zwischen zwei Aufrufen (mehr, wenn `FN_TAKT_*` größer ist), höchstens
  32 Rezeptaufrufe insgesamt, dazu je Marke die Anmeldung samt `/api/profile` — zusammen ≤ 40.
* **Nichts in die Datenbank.** Die Rohantworten gehen nach `--aus` (Vorgabe
  `belege/rezepte-probe/<datum>/`); liegt das Verzeichnis nicht unter einem von git ignorierten
  Pfad, bricht die Probe **vor** dem ersten Aufruf ab (Exit 3).
* `--artikel 300203` meldet nur, ob die Nummer in den **geprüften** Rezepten vorkommt — ausdrücklich
  keine vollständige Suche.
* Exit-Code: 0 alles in Form, 1 mindestens eine Form weicht ab, 2 keine Abweichung, aber eine Marke
  ließ sich nicht prüfen (Anmeldung, HTTP-Fehler), 3 Ausgabeverzeichnis nicht ignoriert.
* Test gegen die Attrappe: `src/rezepte_probe.test.ts` (grün, Anmeldefehler, fremde Hülle rot —
  `mock.rezeptHuelleFremd(true)`).
* **Nur im Terminal des Nutzers starten**, wie `lina-fragen` (Regel 7a gilt für LINA; für
  FoodNotify gilt dieselbe Vorsicht: ein Zugang, keine Wiederholung bei Anmeldefehlern).

### Praxislauf: `bun run rezepte-praxis` (15.10.2026)

`src/rezepte_praxis.ts` lässt den **echten Ladepfad** (FnClient → `fnLaden` → raw → core, dieselben
Lader und dieselbe Einreihfunktion `rezepteNachfuellen()`) NUR für FoodNotify-Rezepte gegen eine
**lokale** Datenbank laufen — vor dem Push, mit FoodNotifys echten Antworten, ohne Nachtlauf.

```bash
bun run rezepte-praxis --datenbank postgresql://localhost/lina_rezept_1015 [--marke wilma_wunder] [--max-rezepte 200]
```

* `--datenbank` ist Pflicht und muss auf localhost/127.0.0.1/::1 zeigen; der Server muss es
  bestätigen (`inet_server_addr()`). `DATABASE_URL` aus der `.env` wird nie genommen.
* Gezogen werden nur `fn:rezept*`-Posten der gewählten Marken (erst Tagesgeschäft, dann Nachladen);
  andere Posten der Schlange — LINA, Bestellungen — bleiben liegen. Kein LINA-, Yext-, Bounti- oder
  Wetterclient.
* Dieselbe Laufsperre wie der Worker; ein Anmeldefehler oder eine Sperre (403/429) beendet den Lauf
  ohne zweiten Versuch; nach `ABBRUCH_NACH_FEHLERN` Fehlern in Folge ist Schluss. 404 →
  `nicht_gefunden` wie im Worker (`rezeptNichtGefunden()`), mit derselben Regel
  `alsNichtGefundenVerbuchen()` — ein Validierungs-404 ist ein Fehler (18.11.2026).
* `--max-rezepte N` hört nach N Zutatenlisten auf; der Rest bleibt in der lokalen Schlange, ein
  zweiter Aufruf setzt fort. Ein Eintrag in `sync.lauf` (`manuell`, Notiz „Praxislauf Rezepturen")
  und je Aufruf eine Zeile in `sync.aufgabe`.
* Exit 0 ok, 1 Fehler oder Sperre, 3 Abbruch vor dem Start (Datenbank, Zugang, Sperre).
* Getestet gegen die Attrappe in `src/foodnotify/rezept_db.test.ts`.

## Abgegebene Betriebe (`0133`, 19.10.2026)

Ein Betrieb mit `manual.betrieb_schliessung.abgegeben = true` fällt aus allen betriebsbezogenen
LINA-Einreihwegen heraus: `belegzaehlungEinreihen`, die monatliche Ladenakte (`la:bwa_longterm`,
`la:stammdaten`) und die fünf Wege in `betriebsberichteNachfuellen` (laufender Monat, vorläufig,
Gegenprobe, Nachlauf, Erstabruf). Die Bedingung steht einmal als `NICHT_ABGEGEBEN(alias)`.
`abgegebeneBetriebePostenSchliessen()` läuft in `nachfuellen()` direkt vor
`aufgegebeneWiederbeleben()` und schließt offene und aufgegebene Posten des Betriebs als
`abgeschaltet` — erkannt an `betrieb_enc_id` oder `parameter->>'linaBetriebId'`. Die
Konzernberichte sind nicht betroffen: sie fragen alle Betriebe in einem Aufruf.

Die Pflegedatei wird in Phase A eingelesen, das Nachfüllen läuft davor. Ein neu eingetragener
Betrieb wirkt deshalb erst im **zweiten** Lauf nach dem Commit.

## Der Ersatzweg für Bestellpositionen (`0135`, 19.10.2026)

`fn:bestellansicht` ist der erste HTML-Endpunkt von FoodNotify (`form: 'html'` im Register; der
Client reicht den Text durch). Pfad `/shop/{shopId}/orders/{ansichtNr}` — `ansichtNr` ist
`markedShopOrder.orderId` aus dem Bestellkopf, **nicht** die `fn_id` der Bestellung (451 = fn_id
638090 = Oberfläche 645599). `shopId` ist `core.lieferant.fn_id`. Die Sitzung ist dieselbe
Cookie-Sitzung wie für `/api`, `accept: application/json` stört die Seite nicht (gemessen).

Ablauf:
1. `fn:bestellung` schreibt seit 0135 `ansicht_nr` und `artikel_anzahl` in `core.bestellung`.
2. `bestellansichtenNachziehen()` (in `nachfuellen()`, vor der Ladenakte) sucht Bestellungen, deren
   letzter `fn:bestellpositionen`-Posten mit `HTTP 500` endete und die keine
   Schnittstellen-Positionen haben. Kennt der Kopf die Ansichtsnummer, wird `fn:bestellansicht`
   eingereiht, sonst `fn:bestellung` (höchstens einmal je Woche) — die Ansicht folgt dann eine
   Nacht später. Keine neue Ansicht, solange eine offen oder aufgegeben ist; erneut nur bei
   geändertem Listen-Fingerabdruck.
3. Der Lader (`src/foodnotify/bestellansicht.ts` + Fall in `laden.ts`) prüft die Zeilenzahl gegen
   `artikel_anzahl`, verwirft die Seite, wenn inzwischen Schnittstellen-Positionen da sind, ersetzt
   sonst die Positionen (`quelle = 'ansicht'`), entlehnt Inhalt und Basiseinheit und setzt den
   gescheiterten `/change`-Posten auf `ersatzweg`.

Die Bestellköpfe von vor 0135 tragen keine Ansichtsnummer. Die erste Nacht holt deshalb die Köpfe
neu, die zweite die Ansichten.

**Probe mit dem Importer-Zugang: `bun run bestellansicht-probe`** (`src/bestellansicht_probe.ts`).
Drei GET-Aufrufe über `FnClient` mit `FN_ENCHILADA_USER`, keine Datenbank, nichts gespeichert; nur im
Terminal des Nutzers. **Nachgemessen am 19.10.2026, 16:58:** Bestellkopf 638090 liefert
Ansichtsnummer 645599 und 44 Artikel, `/change` weiter HTTP 500, die Ansicht `/shop/6421/orders/645599`
kommt mit der Importer-Sitzung und ergibt 44 Zeilen — Exit 0. Der Ersatzweg trägt also auch ohne den
Admin-Zugang, mit dem er im Browser gemessen wurde.

## Werte über der Spalte und Rohantworten bei Ladefehlern (`0136`, 20.10.2026)

**Finanzwege (88/97).** `finanzwegeSchreiben()` trennt nach dem Zusammenfassen je Tag und Nummer
jeden Wert mit `ueberlaufTrennen()`: passt er in `numeric(16,4)` bzw. `numeric(14,3)`, steht er in
`umsatz`/`anzahl`, sonst in `umsatz_ueberlauf`/`anzahl_ueberlauf`, und die Spalte ist NULL. Danach
ruft der Lader in derselben Transaktion `core.finanzweg_fehleingabe_pruefen()` für Betrieb, Bericht
und Zeitraum auf. Ein sauberer Neuabruf räumt so seine alte Markierung mit ab.

**Rohantwort bei Ladefehlern.** `laden()` schreibt `raw` und `core` in einer Transaktion. Scheitert
`core`, ist die Rohantwort mit dem Rollback weg. Der Worker ruft deshalb im Fehlerzweig
`rohNachLadefehlerSichern()` auf (`src/sync/laden.ts`): eine eigene Anweisung, Spalte `ladefehler`,
für LINA und FoodNotify. **Nur beim ersten Auftreten** eines Fehlertexts je Posten (Vergleich mit
`letzter_fehler` vor dem Update), sonst wüchse `raw` jede Nacht um dieselbe Antwort. **Nicht für die
Ladenakte**, weil ihr Lader das Stammdatenblatt vor der Rohablage bereinigt. Scheitert die
Sicherung selbst, wird gewarnt und nicht geworfen.

Gefunden an Aposto Aalen (Bericht 97, Juli 2025): 27 Nächte `numeric field overflow`, keine
gesicherte Antwort, die Ursache erst mit einem eigenen Abruf sichtbar (`fehlerkatalog.md`).

**Abbruch nach zehn Ladefehlern** (Entscheidung Eugene, 20.10.2026). Scheitert das Laden, wird der
erste Fehlschlag wie bisher nach Minuten wiederholt (`wiedervorlage()`), jeder weitere erst in der
nächsten Nacht. Bei `versuche >= LADEFEHLER_MAX_VERSUCHE` (Vorgabe 10, `src/config.ts`) schließt der
Worker den Posten mit `ergebnis = 'ladefehler'`. Das Ergebnis ist endgültig: nicht `aufgegeben`,
denn das würde `aufgegebeneWiederbeleben()` dreimal zurückholen, und aus zehn Nächten würden
vierzig. Sichtbar in `mart.posten_aufgegeben` (`zustand = 'endgueltig'`), in der Prüfzeile
„Warteschlange: endgueltig aufgegeben“ und in `/status` (`aufgegebene_posten`). Die Einreihwege der
Betriebsberichte reihen einen so geschlossenen Zeitraum nicht neu ein (sie prüfen jeden Posten,
gleich welches Ergebnis). Wer den Fehler behoben hat, setzt den Posten von Hand zurück:
`UPDATE sync.warteschlange SET erledigt_am = NULL, ergebnis = NULL, versuche = 0, faellig_ab = now() WHERE posten_id = …`.

## Kassenblatt: Umsatz der Betriebe mit fremder Kasse (`0141`, 28.10.2026)

Zwei Ladenakte-Endpunkte, beide `braucht: 'bericht_pfad'`. Der Pfad mit gesalzenem Laden-Hash
kommt aus dem Baumknoten `report_<id>` über die exakte Beschriftung (`berichtTitel`), in
`src/ladenakte/token.ts`, `berichtPfad()`:

| Endpunkt | Bericht | Takt | schreibt |
|---|---|---|---|
| `la:jahresumsatz` | „Die letzten Jahre" | je Betrieb einmal im Monat (`einreihenJeMonat`, Prio 95) | `core.kassenblatt_monat` |
| `la:tagesumsatz` | „Die letzten Tage" `?monat=MM&jahr=JJJJ` | siehe unten | `core.umsatzbericht_tag`, `quelle = 'kassenblatt'` |

**`kassenblattNachfuellen()`** (aus `ladenakteNachfuellen()`) reiht `la:tagesumsatz` in zwei
Teilen ein:
- **laufend** (Prio 12, Tagesgeschäft): der Monat des Vortags für jeden Betrieb mit
  Kassenblatt-Umsatz in den letzten 62 Tagen, einem fälligen Monat in den letzten zwei
  Monaten **oder `mart.betrieb_status.status = 'fremdkasse'`**. Der dritte Weg trägt die erste
  Nacht: die Monatswerte kommen erst in derselben Nacht, `mart.kassenblatt_stand` ist beim
  Einreihen noch leer, und `la:tagesumsatz` hätte am ersten Morgen als „nie gefragt" in
  `mart.quelle_zulauf` gestanden. Danach ist er die Fühlung: ein Betrieb, der anfängt, sein
  Kassenblatt zu pflegen, fällt am nächsten Morgen auf, nicht erst mit dem Monatsabruf. Preis:
  ein Aufruf je Nacht und Betrieb ohne Kassenblatt (Aposto Wuppertal). In den ersten zehn
  Tagen eines Monats zusätzlich der Vormonat, weil das Kassenblatt von Hand nachgetragen wird.
  Einmal je Nacht (`zeitraum_bis = heute`).
- **Historie** (Prio 91, `nachladen = true`, Phase C): `mart.kassenblatt_stand.zustand =
  'faellig'` vor dem laufenden Monat, neueste zuerst, höchstens `KASSENBLATT_JE_LAUF` (400) je
  Nacht. Nach einem Versuch ist der Monat sieben Tage gesperrt, damit ein Monat, der fällig
  bleibt (der Lader warnt dann „kein Tag geschrieben"), nicht jede Nacht wiederkommt. `0`
  stoppt die Historie, der laufende Monat läuft weiter.

**Leere 500 ist hier ein Fehler** (`leerIstFehler`). Bei Konzernberichten heißt HTTP 500 mit
leerem Rumpf „keine Daten" und wird nie wiederholt. Bei diesen Berichten war es am 28.10.2026
ein veralteter Laden-Hash. Der Client wirft den gemerkten Pfad weg und meldet einen
wiederholbaren Fehler.

**Der Parser prüft den gewählten Monat** (`kassenblattTageLesen`): LINA nimmt einen
unbekannten Parameter still nicht an und zeigt dann den laufenden Monat. Dazu kommt ~~„Gesamt
= Summe der Gruppen" je Tag und~~ „Summe der Tage = Monatszeile" (1 Cent je Tag Toleranz; LINA
rundet die Monatszeile getrennt, gemessen 94.044,60 gegen 94.044,61). Die Jahresübersicht
prüft, dass das Filterformular auf „Gesamtumsatz" steht.

**„Gesamt = Summe der Gruppen" wird seit Lauf 182 (28.10.2026) nur gemeldet, nicht geworfen.**
Im ersten Produktionslauf scheiterten daran drei von sechs Betrieben, an je einem Tag, mit
50,01, 79,83 und 100,00 EUR Differenz: LINAs Gesamt führt dort einen Betrag, den keine
angezeigte Umsatzgruppe trägt. Der Lader schreibt das Gesamt (es trifft die Monatszeile und
wurde gegen die BWA gemessen) und loggt `kassenblatt: Gesamt ist nicht die Summe der Gruppen`
mit den Tagen. Eine Tabelle ohne Tageszeilen (ein Betrieb ohne Kassenblatt, derselbe Lauf) ist
ein leerer Monat, kein Fehler, solange die Monatszeile keinen Umsatz nennt. Hergang in
`fehlerkatalog.md`.

**Vorrang** steht in beiden Ladern im `ON CONFLICT … WHERE`. Der Kassenblatt-Lader überschreibt
nur Zeilen mit `quelle = 'kassenblatt'` oder solche ohne Umsatz und ohne Rechnungen. Der
Konzernlader überschreibt ein Kassenblatt nur mit einem echten Wert. Tage ab heute werden nicht
geschrieben.

**Attrappe:** `report_<id>` im Baum, beide Berichte aus den echten Bremen-Seiten. Ein Monat
ohne Vorlage bekommt den laufenden, wie LINA. `berichtLeer500` simuliert den veralteten Hash.
Durchstich: `e2e Ladenakte > Kassenblatt`.


## TPAPI-Dienst: Personal je Stunde (`0149`, 09.11.2026)

Der fünfte Dienst in Phase A (`yext · bounti · wetter · pflege · tpapi`; „sechs" stimmt nur, wenn
man den Import mitzählt). Plan und Entscheidungen D1–D8: `plan-tpapi.md`; Quelle:
`lina-third-party-api.md`; Tabellen: `datenmodell.md`.

**Warum ein eigener Dienst und kein Posten in der Warteschlange.** Anderer Host
(`api.lina.de`), kein Scraper-Zugang, keine Sitzung: ein Header `apikey` je Betrieb und ein
dokumentiertes Limit (100 Anfragen je Laden und 15 Minuten). Die Ladenakte bekam keine eigene Spur,
weil sie **derselbe** Zugang ist wie die Berichte — das hier ist ein anderer. Regel 3 gilt trotzdem.

**Dateien.** `src/tpapi/client.ts` (eigener Client: nur GET, Takt als Pause zwischen zwei
Aufrufen, `redirect: 'manual'`, **kein Retry für keinen Ausgang**, jede Meldung läuft durch
`sauber()`, das jeden konfigurierten Schlüssel ersetzt), `form.ts` (reine Funktionen, Antwort →
Zeilen, Rundung auf Cent; getrennt von `laden.ts`, damit ein Test nicht die `.env` lädt),
`laden.ts` (raw → core in einer Transaktion), `nachlauf.ts` (`tpapiNachlauf()`), `mock.ts`
(Attrappe). `src/sync.ts` ruft sie neben Yext, Bounti, Wetter und Handpflege auf.

**FoodNotify-Tokens.** `FN_API_TOKENS` (JSON `marke → Scope-Token`, seit 19.11.2026) ist die Ablage der
API-Tokens je Marke, geprüft wie `LINA_API_SCHLUESSEL` (`fnApiTokensParsen`, `config.FN_API_TOKEN`). Kein
Importweg liest sie bisher — Begründung und Messung in `foodnotify-api-inventar-offiziell.md`.

**Konfiguration.** `LINA_API_SCHLUESSEL` (JSON `encId → Schlüssel`) wird beim Start zu
`config.TPAPI_SCHLUESSEL` geparst: encId 40 Hex klein, Wert nicht leer; ungültig bricht den Start
ab. Der Rohtext steht **nicht** im `config`-Objekt, `konfigZumLoggen` nennt nur die Anzahl.
`TPAPI_FENSTER_TAGE` (14), `TPAPI_BACKFILL_JE_LAUF` (2.000, 0 schaltet den Backfill ab),
`TPAPI_HISTORIE_TAGE` (365 — die Sicht `mart.personal_rueckstand` trägt die 365 fest und ist
zusammen mit der Variable zu ändern), `TPAPI_TAKT_MS` (1.000, Untergrenze 250),
`TPAPI_AUFRUFE_JE_BETRIEB` (80).

**Ablauf.** Ohne Schlüssel: Zugang trotzdem spiegeln (alle auf `ohne_schluessel`), dann
`uebersprungen`. Sonst: `sync.tpapi_zugang` spiegeln, rollierendes Fenster (die letzten 14 Tage),
dann der Backfill aus `mart.personal_rueckstand`, neueste Tage zuerst, höchstens 2.000
Betrieb-Tage je Nacht — auch der Backfill filtert auf heute aktive Betriebe und
`geschaeftstag >= current_date - TPAPI_HISTORIE_TAGE`. Kein Handbefehl: 41 × 365 sind in rund acht
Nächten durch, und die Frist ist LINAs Jahr.

**Tag außen, Betrieb innen (D6).** Die Schleife läuft über die Tage, darin über die Betriebe: bei 41
Betrieben trifft sie jeden Laden nur etwa alle 41 s, rund 22 Aufrufe je 15 Minuten gegen 100 — auch
wenn Bounti und Sell & Pick am selben Laden mitzählen. Betrieb außen hieße 80 Aufrufe in 80 Sekunden
gegen einen Laden. **Kein `getlimit`:** bei Team-only-Betrieben ist es nicht aufrufbar (403), und
es zählt womöglich fremde Anbieter mit (Nürnberg, 09.11.2026: schon 7 vor unserem zweiten Aufruf).

**Die Ausgänge je Betrieb, für diesen Lauf:**

| Antwort | `sync.tpapi_zugang.zustand` | Folge |
|---|---|---|
| 200 | `ok` | geladen; leere Antwort = `leer`, Tag gilt als geholt (D5) |
| 429 | `gebremst` | Betrieb für diesen Lauf aus, nicht der Dienst |
| 403 „not licensed" | `nicht_lizenziert` | Betrieb aus, sieben Tage nicht gefragt (D7) — **ein Zustand, kein Fehler** |
| 401/403 sonst | `abgewiesen` | Betrieb aus, **kein zweiter Versuch** (Regel 7) |
| 5xx, Netz | `fehler` | Betrieb aus, nächste Nacht wieder |
| 200 in unbekannter Form | `fehler` (`formfehler`) | die Antwort bleibt in `raw`, der Tag wird nicht geladen |
| `TPAPI_AUFRUFE_JE_BETRIEB` erreicht | — | Betrieb aus, **kein** Zustand: die eigene Obergrenze sagt nichts über LINA |

**`teilweise` und `ok`.** Der Dienst gibt `teilweise` zurück bei gebremst/abgewiesen/fehler, bei
einem Schlüssel ohne Betrieb (`core.betrieb.enc_id` unbekannt), oder wenn **kein** Betrieb
erfolgreich war. „not licensed" und die eigene Obergrenze machen den Lauf **nicht** `teilweise`
(D7): ein Alarm, der jede Nacht schlägt, wird abgeschaltet.

**Was nach `raw` geht und was nicht.** Jede Antwort, auch 403 und 429 (Beleg für den Zustand), nach
`raw.api_antwort` mit `quelle = 'tpapi'`. **Vor `raw` wird jedes Feld entfernt, dessen Name auf
`User` endet** (nicht nur `kostUser`); der Hash kommt aus der bereinigten Antwort, damit er sich
nicht mit Umbuchungen zwischen zwei Personen ändert. Bei Nicht-200 werden `roh` und `daten`
gesäubert; bei Netzfehler ohne Antwort gibt es keinen `raw`-Satz. Wertebereiche werden **vor** der
Transaktion geprüft, damit der Rohsatz nicht mit zurückrollt (Lehre aus `0136`).

**Der Merker.** `sync.merker` `tpapi_personal` trägt `{ok, fehler, beendet_am, betriebe, abrufe,
geladen, leer, ohne_betrieb}` und speist `mart.quelle_zulauf` (Register `tpapi:personalkosten_stunde`,
Kadenz 48 Stunden, `erwartet` nur mit Schlüsseln). Neuer Logeintrag `tpapi personal geholt` mit
`sicht: 'mart.tpapi_zugang'`. **Was sichtbar bleibt (Regel 10):** `mart.tpapi_zugang` (jeder Betrieb
mit Zustand), die Zahl in `mart.personal_rueckstand`, die sinken muss, und drei Zeilen in
`mart.pruefung_uebersicht`.

**Verbindungen.** Zwei Worker-Spuren plus fünf Dienste = sieben von `max: 8`.

## TPAPI-Dienst, Stufe 2a: Rohabzug in Phase A und Phase C (`0151`, 12.11.2026)

Plan, Entscheidungen S1–S11 und die Abweichungen des Baus (§8): `plan-tpapi-stufe2.md`. **Gebaut
und gegen die Attrappe getestet, nie gegen das echte LINA gelaufen** (Regel 7a); der erste echte
Lauf ist die Formprobe (`lina-third-party-api.md`) und danach der Nachtlauf. Der Abschnitt davor
beschreibt Stufe 1 und gilt unverändert.

**Dateien.** `src/tpapi/endpunkte.ts` (Register: Pfad, Modul, Art `tage`/`tag`/`stamm`, Fenstertage,
`verdichten`, `aktiv`; reine Datei, ein Wächter in `endpunkte.test.ts` bricht ab, wenn ein
schreibender oder personenbezogener Pfad hineinkommt), `verdichtung.ts` (`personalkostenprotag` →
Summe, `listdays` → Geschäftstage), `roh_laden.ts` (Antwort → `raw.api_antwort` + Abrufzeile in
**einer** Transaktion; kein `core`-Lader), `rohabzug.ts` (Planer für Phase A und C), `zugang.ts`
(Zustand je Modul, aus `nachlauf.ts` herausgezogen).

**Phase A.** Kein zweiter Eintrag in `dienste`: der Rohabzug hängt in `tpapiNachlauf()` **hinter**
Personal je Stunde, mit **demselben Client** — zwei parallele Dienste gegen dieselben Läden wären
doppeltes Tempo (S8). Stufe 1 läuft zuerst, weil ihre feste Grenze an `client.aufrufe()` hängt.
Hinzu kommen je Betrieb und Nacht: `revenue/listdays` (die Arbeitsliste, S2) und das **Fenster der
letzten drei Kalendertage** (gestern bis vor drei Tagen) für Journal, Bons und Personalkosten je Tag
— höchstens 1 + 3 × 3 Aufrufe je Betrieb; dazu einmal die Woche der Artikelstamm (13 Listen,
`TPAPI_STAMM_TAGE`, 7). Das Fenster sind Kalendertage und nicht „die jüngsten drei Einträge aus
`listdays`": um 05:02 steht der gestrige Tag womöglich noch nicht in der Liste, ein geschlossener
Betrieb hätte seine „letzten drei" vor Monaten, und ein Betrieb ohne `revenue` hat gar keine Liste,
braucht das Fenster aber für die Personalkosten. Preis: ein Ruhetag kostet einen Aufruf mit leerer
Antwort (Plan §8, Abweichung 1).

**Phase C: eine zweite Spur neben der LINA-Spur** (`tpapiNachladen()`). Gestartet nach
`ableitungenFertig()` — nichts rutscht vor die Ableitungen (`0116`) —, eingesammelt vor
`abschliessen()`, Fehlerbehandler sofort angehängt. Sie liest den Rückstand aus
`mart.tpapi_rueckstand_tag` (**dieselbe** Sicht, die die Prüfzeile zählt), **neueste Tage zuerst,
Tag außen, Betrieb innen**, höchstens `TPAPI_NACHLADEN_JE_LAUF` Aufrufe (~~10.000~~ 50.000 seit 12.11.2026, Entscheidung Eugene: Vollabzug in rund einer Woche; 0 = aus) und nie
über `NACHLADEN_BIS` hinaus (`nachladenVorbei()`, gemessen ab dem eigenen Beginn). Nach ihr wird
nichts aufgefrischt: keine materialisierte Sicht liest die TPAPI-Rohtabellen. Anderer Host, eigener
Zugang als der Scraper — das „ein Tempo" aus Regel 3 gilt für LINAs Scraper-Zugang, hier gilt die
Grenze je Laden.

**Die gleitende Grenze je Betrieb (S8).** Höchstens `TPAPI_GRENZE_JE_BETRIEB` (~~60~~ 40 seit der Formprobe vom 12.11.2026: `getlimit` stand schon vor unserem ersten Aufruf auf 50 von 100) Aufrufe in
`TPAPI_GRENZE_MINUTEN` (15), gezählt im Client über **alle** TPAPI-Wege zusammen — Personal je
Stunde, Phase A, Phase C teilen **einen** Zähler, weil LINA je Laden zählt und es deshalb je Lauf
nur **einen** Client gibt (`tpapiNachlauf()` legt ihn an, Phase C übernimmt ihn per `laufClient()`).
Dokumentiert sind 100; 60 lässt Reserve für Bounti und Sell & Pick am selben Laden (ob die
mitzählen, ist nicht entschieden). Die feste Grenze `TPAPI_AUFRUFE_JE_BETRIEB` (80 je Lauf) bleibt
für Stufe 1, würde aber den Rückstand auf 80 Aufrufe je Betrieb und Nacht deckeln. Ist ein Betrieb
an der Grenze, wird er übersprungen und kommt wieder dran, sobald sein Fenster einen Platz hat;
gewartet wird erst, wenn **alle** an der Grenze stehen (höchstens 30 s am Stück), und `holen()` im
Client wartet nur als letzte Sicherung. Gezählt wird der **Start** eines Aufrufs. Das Tempo
dazwischen bleibt `TPAPI_TAKT_MS` (1 s).

**Die Ausgänge je Betrieb und Modul** (erweitert die Tabelle aus Stufe 1):

| Antwort | Folge |
|---|---|
| 429 | Betrieb für den **ganzen Lauf** aus, alle Module, auch in Phase C und auch, wenn es Stufe 1 traf (der Client merkt es sich, `gebremst()`) |
| 403 „not licensed" | nur dieses **Modul** aus, sieben Tage nicht gefragt (`LIZENZ_PAUSE_TAGE`), kein `teilweise` |
| 401/403 sonst | der Betrieb ist aus, kein zweiter Versuch (Regel 7) — der Schlüssel selbst |
| 5xx, Netz, Formfehler | das Modul bleibt dran, bis **drei Fehler in Folge** (`FEHLER_IN_FOLGE`) — dann für diesen Lauf aus. Anders als Stufe 1 (dort sofort), weil der Rückstand neueste zuerst läuft: ein einzelner Tag, an dem LINA dauerhaft 500 liefert, hielte ihn sonst Nacht für Nacht an dieser Stelle fest (FoodNotify kennt das, `0135`). Ein Einzelfehler macht den Lauf nicht `teilweise`; der Tag bleibt im Rückstand. Kein Retry desselben Tages |

Die Funktionen werfen nie; ein fehlender Rohsatz ist ein Tag, den die nächste Nacht holt.

**Was nach `raw` geht.** Die Antwort mit sortierten Schlüsseln (`kanonischerJsonText`, wie Stufe 1),
einmal serialisiert, daraus Hash, Bytes und der gesendete Text. Ein als `\u0000` maskiertes NUL
(Freitext im Journal) wird vorher entfernt, sonst lehnte `jsonb` den ganzen Rohsatz ab. Bei
Nicht-200 und Formfehler geht bei `personalkostenprotag` nur die **Meldung** nach `raw`, nie der
Antworttext. Gleicher Hash wie beim letzten Abruf → kein neuer Rohsatz, nur die Abrufzeile
(`datenmodell.md`). Die Partitionen von `raw.api_antwort` werden einmal je Tag und Prozess
außerhalb der Datentransaktion geprüft (13 ms je Aufruf; je Aufruf geprüft wären es bei 10.000
Aufrufen gut zwei Minuten).

**Neue Variablen** (`src/config.ts`, `.env.example`):

| Variable | Vorgabe | Wirkung |
|---|---|---|
| `TPAPI_GRENZE_JE_BETRIEB` | 40 (höchstens 90) | Aufrufe je Betrieb im gleitenden Fenster |
| `TPAPI_GRENZE_MINUTEN` | 15 (mindestens 15) | Breite des Fensters; kürzer zählte Aufrufe heraus, die LINA noch mitzählt |
| `TPAPI_NACHLADEN_JE_LAUF` | 50.000 (bis der Vollabzug durch ist, danach senken) | Aufrufe je Lauf für den Rückstand in Phase C; 0 = aus (Notbremse, kein Handbefehl) |
| `TPAPI_STAMM_TAGE` | 7 | Artikelstamm je Betrieb höchstens alle so viele Tage; `mart.tpapi_zugang_modul` erwartet einen Erfolg binnen 192 h — wer den Wert über 7 setzt, ändert dort die Schwelle mit (Migration) |

**Die Rechnung hinter der Obergrenze** (Annahme, nicht gemessen: `listdays`-Tiefen von zwei
Betrieben, Aalen 2.507 Tage, Nürnberg 362): 41 Betriebe × rund 1.000 Tage × drei Tagesendpunkte ≈
120.000 Aufrufe. Mit 10.000 je Nacht wäre das in rund zwei Wochen durch, solange viele Betriebe
Rückstand haben; zum Schluss bremst für die tiefen Betriebe die gleitende Grenze, nicht die
Obergrenze. Zehntausend Aufrufe bei einem je Sekunde sind knapp drei Stunden.

**Folge, die man wissen muss: der Lauf bleibt länger auf `laeuft`.** Die TPAPI-Spur gehört zu
Phase C, und `abschliessen()` wartet auf sie. Solange es Rückstand gibt, endet der Lauf erst an
`TPAPI_NACHLADEN_JE_LAUF` oder `NACHLADEN_BIS` (04:30), nicht mehr mit dem Ende des
LINA-Nachladens. **Die Regel „kein Push auf `main`, solange ein Lauf aktiv ist" gilt dann
entsprechend länger** — auch für den Zeitraum, in dem Phase A, B und die LINA-Spur schon fertig
sind. Vorher `SELECT lauf_id, status FROM sync.lauf ORDER BY lauf_id DESC LIMIT 1` ansehen.

**Was sichtbar bleibt (Regel 10).** `mart.tpapi_rueckstand` (die Zahl, die fallen muss),
`mart.tpapi_abruf_stand`, `mart.tpapi_zugang_modul`, drei Merker für `mart.quelle_zulauf` und zwei
neue Zeilen in `mart.pruefung_uebersicht` (`metabase.md`, Abschnitt „TPAPI Stufe 2a in `mart`").
`src/sync/phasen.test.ts` prüft am Quelltext, dass die zweite Spur in Phase C steht und nach
`ableitungenFertig()` startet.

## Der Speicherwächter (`0152`, 12.11.2026)

**Anlass.** Eugene will rechtzeitig wissen, wann der Server hochskaliert werden muss. Der Server
(Hetzner CX43) hat **eine** Platte, 150 GB, am 12.11.2026 46 GB belegt, 99 GB frei (`df -h` auf dem
Host). Postgres, Docker-Images, Build-Cache und Logs liegen auf demselben Dateisystem `/dev/sda1`.
Der TPAPI-Rohabzug (`0151`) legt in zwei Wochen geschätzt 12–45 GB dazu, Schritt 2b Tabellen
ähnlicher Größe. Bis dahin stand keine einzige Zahl dazu in der Datenbank.

**Der Nachlauf: `speicherNachlauf()` in `src/sync/speicher.ts`.** Eine Zeile je Lauf in
`sync.speicher_messung`: Platte (gesamt, belegt, frei) per `statfs`, `pg_database_size`,
`raw.api_antwort` mit allen Partitionen, Bytes je Schema (Partitionen beim Schema der
Elterntabelle, nicht bei `part`) und die zehn größten Relationen (Partitionen zusammengefasst) als
jsonb. Lokal gemessen 92 ms gegen den Klon mit 10,6 GB. Wirft nie; scheitert `statfs`, steht die
Datenbankgröße trotzdem da und der Grund in `platte_fehler`.

**Die Stelle: am Laufende, nach Phase C, direkt vor `abschliessen()`** — nicht in Phase B. Phase C
schreibt den TPAPI-Rückstand und die Konzern-Historie, also genau das, was wächst; in Phase B
gemessen, fehlte die halbe Nacht, und die Nachricht nach dem Lauf trüge eine Messung von vor zwanzig
Stunden. Kein Refresh hängt daran (`mart.speicher_stand` ist eine gewöhnliche Sicht), also stört die
Stelle keine Phasenregel. **Auch ein gescheiterter Lauf misst** (beide Fehlerzweige in `sync.ts`,
einmal je Prozess über `speicherGemessen`): 30 von 101 Läufen standen einmal auf `abgebrochen`, und
zwei Abbrüche hintereinander hätten sonst „keine messung" gemeldet, obwohl nur der Import scheiterte.

**Die Annahme zur Platte — bitte im Container nachmessen.** Gemessen wird `statfs(SPEICHER_PFAD)` im
Importer-Container, Vorgabe `/`. Das Overlay-Dateisystem des Containers liegt unter
`/var/lib/docker` auf der Host-Platte, das Postgres-Volume ebenso; im `df -h` des Hosts zeigen alle
`overlay`-Einträge dieselben 150G/46G/99G. Daraus folgt, dass `statfs('/')` im Container die Platte
der Datenbank zeigt. **Gemessen ist das im Container noch nicht.** Prüfen:
`docker exec <importer-container> df -h /` muss dieselbe Zeile zeigen wie `df -h /` auf dem Host.
`frei` ist `bavail` (wie *Avail* in `df`): die Root-Reserve kann PostgreSQL nicht benutzen.

**Wann die Annahme bricht.** Liegt die Datenbank auf einem eigenen Volume (Hetzner Volume, eigener
Mount) oder Server, misst `/` die falsche Platte. Den häufigsten Fall merkt der Wächter selbst: ist
die Datenbank größer als der belegte Teil der gemessenen Platte, heißt der Befund `falsche platte`
(Störung). Nicht bemerkt wird der Fall, dass die gemessene Platte zufällig voller ist, als die
Datenbank groß ist — dann `SPEICHER_PFAD` auf einen Mount der Datenbankplatte setzen.

**Alte Messungen werden nie gelöscht.** Eine Zeile je Tag sind wenige hundert Kilobyte im Jahr, und
die Reihe ist die einzige Antwort auf „seit wann wächst das so?".

**Was daraus wird.** Prognose, Stufen und Begründung stehen in `metabase.md` (Abschnitt
„Speicherwächter") und `entscheidungen.md` (12.11.2026). `/status` liest den Befund über
`speicherPruefung()` (Prüfung `speicher`, Zuordnung in der Tabelle oben), die Nachricht nach dem Lauf
damit auch: bei `ok` steht „Speicherplatz" nur in der Zeile ohne Befund, ab `beobachten` als eigene
Zeile mit frei, Prozent, Verbrauch je Tag, dem Datum und dem Schritt („Server hochskalieren bis
spätestens …").

| Variable | Bedeutung |
|---|---|
| `SPEICHER_PFAD` | Gemessener Pfad im Container, Vorgabe `/`. Nur ändern, wenn die Datenbank auf eine eigene Platte zieht |

Tests: `src/sync/speicher.test.ts` (Prognose an synthetischen Messreihen gegen
`TEST_DATABASE_URL`, jede Stufe, die Messung mit eigenem Client — nie über den Pool —, die
Nachrichtenzeile).


### Fehltage im Nachladen (`0162`, 21.11.2026)

Liefert LINA einen Tag mit HTTP 5xx, während dasselbe Modul im Lauf schon geliefert hat, ist das ein **Fehltag**
(`zaehltAlsFehltag()`): er kommt nach `sync.tpapi_fehltag`, zählt nicht für die drei Fehler in Folge, sondern gegen
`TPAPI_FEHLTAGE_JE_LAUF` (200 je Betrieb und Modul), und steht in der nächsten Nacht am **Ende** der Arbeitsliste.
Nach drei Nächten mit Fehler fällt er aus `mart.tpapi_rueckstand_tag` und `mart.personal_rueckstand`
(`mart.tpapi_fehltag_naechte()`), sichtbar in `mart.tpapi_fehltag`. Ein späterer Erfolg löscht die Zeile. Vorher
hielten drei solche Tage jede Nacht alle älteren Tage eines Betriebs fest (`fehlerkatalog.md`, 21.11.2026).
Seit `0161` holt das Nachladen nur Tage ab 2018 (`mart.tpapi_historie_ab()`).

| Variable | Bedeutung |
|---|---|
| `TPAPI_FEHLTAGE_JE_LAUF` | Höchstens so viele Fehltage je Betrieb und Modul in einem Nachladen, danach ist das Modul für den Lauf aus. Vorgabe 200, 0 = sofort aus |


## TPAPI-Dienst, Stufe 2b: der Lader raw → core (`0153`, 12.11.2026)

Plan, Entscheidungen B1–B16 und die Abweichungen 18–25: `plan-tpapi-stufe2.md` §5 und §8. **Gebaut und
gegen die Attrappe getestet, nie gegen das echte LINA gelaufen** (Regel 7a) — die Attrappe
(`src/tpapi/mock.ts`) bildet die Form der Formprobe vom 12.11.2026 nach, echte Journalzeilen gibt es
lokal nicht. Der Abschnitt davor (Stufe 2a) gilt unverändert; sein Satz „kein `core`-Lader“ ist
~~wahr~~ überholt.

**Datei.** `src/tpapi/core_laden.ts`. Der Lader macht **keinen Aufruf gegen LINA**, nur Datenbank.

**Laderstand je Endpunkt (`LADERSTAND`).** Jeder Endpunkt hat eine Laderversion. Geladen wird, was
`core_stand IS DISTINCT FROM` dieser Version ist — **auch nach einer neuen Laderversion**. Ändert sich
ein Lader, erhöht man die Zahl, und der Bestand lädt sich aus `raw` neu, ohne einen Aufruf (harte
Regel 4, Plan S1: `core` neu aufzubauen ist hier der normale Weg, nicht der Notfall). Version und
Horizont schreibt der Lader zu Beginn jedes Laufs in `sync.tpapi_core_lader`, damit die Sichten
dieselbe Grenze ziehen.

**Direkt in SQL, je Betrieb und Tag eine Transaktion.** Ein Journal hat 1–2 MB und 1.000–2.500 Zeilen;
die zerlegt PostgreSQL selbst (`jsonb_array_elements`), statt sie durch JavaScript zu ziehen. Der Tag
wird gelöscht und neu geschrieben, Journal und `core.kassenjournal_finanzweg_tag` im selben Zug —
idempotent. Gecastet werden nur Zahlenfelder, **nie Freitext** (`addinfo`, `debitor_text`):
PostgreSQL-Fehlermeldungen können einen Feldwert zitieren, und die Meldung landet in `ladefehler`.

**Der Rohsatz wird gesperrt, nicht nur gelesen.** Die Abrufzeile wird mit `FOR UPDATE` gelesen: holt
Phase C denselben Tag gerade neu, wartet das Schreiben des neuen Rohsatzes, bis der Lader fertig ist,
und setzt `core_stand` danach zurück. Ein Lader, der einen alten Rohsatz lädt und den neuen als
geladen markiert, ist damit ausgeschlossen (B8).

**Fehler je Tag.** Scheitert ein Tag, rollt seine Transaktion zurück, die gekürzte Meldung steht in
`core.tpapi_abruf.ladefehler`, der Lauf geht weiter. **Drei Fehlversuche mit derselben Laderversion,
dann versucht der Lader diesen Rohsatz nicht mehr** (`ladefehler endgueltig` in
`mart.tpapi_core_stand`, Prüfzeile) — bis ein neuer Rohsatz oder eine neue Laderversion kommt. **Ein
Lauf versucht jeden Rohsatz höchstens einmal** (`ladefehler_am`). Wie `0136`: nicht endlos, aber
sichtbar. Eine Journalzeile ohne Finanzweg lässt den ganzen Tag scheitern, statt mit einem Platzhalter
zu laden (Abweichung 22).

**Wo er läuft (B9).**

* **Phase A**, `tpapiCoreTagesgeschaeft()`, am Ende von `tpapiNachlauf()` (nach Stufe 1 und dem
  Rohabzug): Artikelstamm, Prognose und die Tagesrohsätze der **letzten sieben Tage** (Fenster des
  Rohabzugs von drei Tagen plus Reserve für eine ausgefallene Nacht). Ohne Obergrenze — das Fenster
  begrenzt sich selbst. Damit stehen die Fenstertage vor Phase B in `core`. Ein Ladefehler macht den
  TPAPI-Dienst `teilweise`; der Rohsatz bleibt und steht in `mart.tpapi_core_stand`.
* **Phase C**, `tpapiCoreNachladen()`, als **dritte Spur** neben der LINA-Spur und der TPAPI-Spur
  (`src/sync.ts`): neueste Tage zuerst, höchstens `TPAPI_CORE_JE_LAUF`, nie über `NACHLADEN_BIS`.
  **Neben** der TPAPI-Spur, nicht dahinter, und mit ihr als `abholung` verbunden: solange sie läuft
  und neue Rohsätze bringt, wartet der Lader auf Nachschub (bis 30 s je Runde), statt sich zu
  beenden — hinter 50.000 Aufrufen bekäme er bis 04:30 keine Minute. Nach ihm wird nichts
  aufgefrischt: keine materialisierte Sicht liest diese Tabellen.

**Horizont (B10).** Journal und Bons nur ab `mart.tpapi_core_ab(TPAPI_CORE_MONATE)` (Standard 24
Monate vor dem laufenden Monat). Was davor liegt, wird nicht geladen und steht als „ausserhalb
horizont“ da — ein Zustand, kein Rückstand, und er löst keine Prüfzeile aus. Personal je Tag,
Prognose und Stamm haben keinen Horizont.

**Prognose als Bereichsabruf (B6, Abweichung 24).** `revenue/getforecastperday` hat die Art `bereich`
(`from`/`to` als `dd.mm.yyyy`, gemessen in der Formprobe): **Phase A** je Betrieb einen Aufruf, Fenster
ab Monatserstem (oder vor 7 Tagen, was früher ist) bis in 14 Tagen (`PROGNOSE_FENSTER`); **Phase C** je
abgeschlossenem Monat ab dem ersten Tag in `listdays` einen Aufruf (`mart.umsatzprognose_rueckstand`,
rund 3.000 insgesamt), unter `TPAPI_NACHLADEN_JE_LAUF` und **nach** allen fehlenden Tagen — Tage
fallen hinten aus `listdays`, eine Prognose nicht, und die nachträgliche ist die schwächere Zahl. Der
Lader verarbeitet **jeden** Abzug in der Reihenfolge der Abrufe als eine Beobachtung. Ob LINA Tage in
der Zukunft liefert und Prognosen nachträglich ändert, ist **nicht gemessen** (`tage_voraus_erstmals`,
`aenderungen` messen es).

**Seit `0154` (12.11.2026):** ~~bis in 14 Tagen (`PROGNOSE_FENSTER`)~~ bis in
`TPAPI_PROGNOSE_TAGE_VORAUS` Tagen (Standard **60**; `PROGNOSE_FENSTER` trägt nur noch `zurueck: 7`,
weil `endpunkte.ts` `config` nicht liest), und ~~**nach** allen fehlenden Tagen~~ die Monate der
Historie in Phase C als **Rang 0 vor** dem Tagesrückstand, neueste zuerst — es ist unbekannt, wie lange
LINA alte Prognosen vorhält, und der Posten ist klein (`entscheidungen.md`, 12.11.2026). Der Lader
(Laderstand **2**) schreibt im selben Zug den **Verlauf** `core.umsatzprognose_beobachtung`
(`prognoseAnwenden()`): je Tag des Abzugs eine neue Zeile bei neuem Wert, sonst rücken
`zuletzt_gesehen_am`/`zuletzt_abzug_id`/`sichtungen` nach. Das setzt voraus, dass der Abzug jünger ist
als alles, was für den Betrieb schon in `core` steht; sonst (`neuAufbauNoetig()`: neue Laderversion,
Ladefehler eines älteren Abzugs, derselbe Abzug noch einmal) löscht `prognoseLaden()` Tageswerte und
Verlauf des Betriebs und schreibt sie aus allen geladenen Abzügen chronologisch neu, in derselben
Transaktion, aus `raw`. Nach dem Deploy trifft das den ältesten Abzug jedes Betriebs einmal; danach
hängen sich alle in der Reihe an. `core_laden.test.ts` prüft, dass beide Wege dieselben Zeilen ergeben.
Zulauf: `sync.quelle` `tpapi:core_prognose_verlauf` (an `aktualisiert_am`, das auch bei
unverändertem Wert nachrückt).

**Personal je Stunde im Nachladen (B11, Abweichung 20, 21).** `personal/personalkostenprostunde`
steht jetzt im Register (Art `stunde`). **Phase A bleibt bei Stufe 1** (Fenster, feste Grenze je
Betrieb, 365 Tage). Den Rest bis zur Tiefe von `listdays` (Aalen bis 2019; rund 65.000 Aufrufe) holt
Phase C in der TPAPI-Spur mit dem Lader aus Stufe 1, **derselbe Client, dieselbe gleitende Grenze,
dasselbe Budget**. `TPAPI_STUNDE_NACHLADEN` = 0 nimmt nur diesen Teil heraus, ohne den übrigen
Rückstand anzuhalten. Der raw-Name bleibt `tpapi:personalkostenprostunde`; der Test aus 2a, der diesen
Namen im Register verbot, prüft jetzt, dass nur dieser eine Eintrag ihn trägt. `TPAPI_HISTORIE_TAGE`
(365) gilt seitdem nur für Phase A.

**Neue Variablen** (`src/config.ts`):

| Variable | Vorgabe | Wirkung |
|---|---|---|
| `TPAPI_CORE_MONATE` | 24 (0 = alles) | Horizont für Journal und Bons in `core`. Gerechnet aus dem Klon (synthetisch): 230 MB je Mio. Journalzeilen mit Index, 24 Monate ~9 GB, alles ~32 GB. **Die Entscheidung „alles oder 24 Monate“ trifft Eugene nach den ersten echten Größen** (`mart.tpapi_core_stand.bytes_ausserhalb_horizont`, `mart.speicher_stand`) |
| `TPAPI_CORE_JE_LAUF` | 150.000 (0 = der Bestand wird nicht nachgeladen; Phase A lädt die Fenstertage trotzdem) | Rohsätze (Betrieb-Tage und Abzüge) je Lauf in Phase C. Gerechnet: 34,8 ms je Journaltag auf dem Klon, im Horizont rund 140.000 Rohsätze ≈ gut eine Stunde — eine Annahme, bis der erste echte Lauf gemessen ist |
| `TPAPI_STUNDE_NACHLADEN` | 1 (0 oder 1) | Personal je Stunde über die 365 Tage von Phase A hinaus |

**Folge: der Lauf bleibt noch etwas länger auf `laeuft`.** Die dritte Spur gehört zu Phase C, und
`abschliessen()` wartet auf sie; sie endet an `TPAPI_CORE_JE_LAUF` oder `NACHLADEN_BIS` (04:30). Die
Regel „kein Push auf `main`, solange ein Lauf aktiv ist“ gilt entsprechend.

**Was sichtbar bleibt (Regel 10).** `mart.tpapi_core_stand` (je Endpunkt: roh gesichert, in core,
ausserhalb Horizont, wartend, Ladefehler), `mart.tpapi_core_befund` (je Rohsatz), drei Zeilen in
`mart.pruefung_uebersicht` („Rohsaetze im Horizont ohne core, aelter als 48 h“, „Ladefehler raw →
core“, „Journal/Bons mit unerwartetem Feld, Saldo oder Zeitpunkt (14 Tage)“), fünf Registereinträge
`tpapi:core_*` in `sync.quelle` (Merker `tpapi_core`, gefragt ist der **Lader**, nicht LINA: ein
Rohabzug, der Nacht für Nacht liefert, während der Lader steht, sähe an den Rohsätzen frisch aus) und
die Prognose als erwartete Quelle. `src/sync/phasen.test.ts` prüft am Quelltext die dritte Spur.

## FoodNotify: Fehlertexte und 404 (18.11.2026)

**Der Antworttext wird mitgelesen.** Bis zum 18.11.2026 schrieb `src/foodnotify/client.ts` bei jeder
Nicht-2xx-Antwort nur `HTTP ${status}` nach `letzter_fehler` und `sync.aufgabe`. Seitdem liest
`fehlerAusAntwort()` (`src/foodnotify/huelle.ts`) eine Meldung aus dem Rumpf — `title`, `message`,
`detail`, `errors`, `violations`; ist er kein JSON, den Rohtext ohne Tags; höchstens 300 Zeichen — und
hängt sie an: `HTTP 500 — NonUniqueResultException: …`. Das Präfix bleibt, und ein leerer Fehlerkörper
ergibt weiter genau `HTTP 500` (`bestellansichtenNachziehen()` und `0135` suchen `LIKE 'HTTP 500%'`). Die
HTML-Bestellansicht (`fn:bestellansicht`) bekommt keinen Auszug: ihre Fehlerseite ist Navigation.

**Anfragefehler.** Sagt der Text, dass die *Anfrage* nicht stimmt, trägt das Ergebnis
`anfrageFehler`, und der Fehlertext nennt es:

| `anfrageFehler` | Muster | gemessen? |
|---|---|---|
| `validierung` | „Dieser Wert sollte…", „Diese Zeichenkette ist zu kurz", „Diese Sammlung sollte…" | ja, 18.11.2026, mit 404 an sieben Pfaden und 422 |
| `validierung` | „This value should…", „This value is too short", „This collection should…", Schlüssel `violations` | nein — Symfonys englische Fassung; die Sprache folgt dem Konto, drei Marken sind nicht gemessen |
| `route` | „No route found for" | nur mit 405; die 404-Fassung ist Symfonys Standard für einen Pfad ohne Route |

**Was ein 404 je Endpunkt bewirkt** (nachgesehen am 18.11.2026):

| Endpunkt | 404 ohne Anfragefehler | 404 mit Anfragefehler |
|---|---|---|
| `fn:rezept`, `fn:rezept_zutaten`, `fn:rezept_meta` | `nicht_gefunden`, `core.rezept.fehlt_seit`, kein Erstfehler, nicht wiederbelebt | `aufgegeben` mit Text, Erstfehler, Rezept unberührt |
| alle übrigen `fn:*` | `aufgegeben` (`wiederholbar: false`), `mart.posten_aufgegeben`, dreimal wiederbelebt | ebenso, jetzt mit Text |
| Hüllenfehler mit HTTP 200 (`{errors:['object not found'], code:404, isError:true}`) | `fehler` mit der Hüllenmeldung, `aufgegeben` — nie `nicht_gefunden`, weil der Status 200 ist | – |

Die Entscheidung steht an **einer** Stelle, `alsNichtGefundenVerbuchen()` in
`src/foodnotify/endpunkte.ts`, für Worker und Praxislauf. Abwägung: ein echtes „gibt es nicht", das
fälschlich als Validierung gilt, steht sichtbar in `mart.posten_aufgegeben`; ein Validierungsfehler, der
als „gibt es nicht" durchgeht, markiert still Rezepte als gelöscht. Deshalb im Zweifel ein Muster mehr.

**Wie es auffällt, wenn FoodNotify einen Pflichtparameter ändert:** jeder Einzelabruf wird zum
Erstfehler. Nach `ABBRUCH_NACH_FEHLERN` (10) in Folge bricht die FoodNotify-Spur ab, der Lauf ist
`teilweise`, die Posten stehen mit „Validierung" in `mart.posten_aufgegeben`, und `mart.quelle_zulauf`
meldet `fn:rezept_zutaten` und `fn:rezept_meta` (täglich erwartet, `src/sync/quellen.ts`) nach ihrer
Frist als stumm — `fn:rezept` nicht, er ist `erwartet: false`. Eine eigene Migration war dafür nicht nötig.

Die Attrappe stellt das Validierungs-404 her (`fnMockStarten().validierungsfehler(pfad)`); Tests in
`src/foodnotify/fehler404.test.ts`, `huelle.test.ts`, `rezept.test.ts` und (mit Datenbank)
`rezept_db.test.ts`.

## FoodNotify: Kassenartikel → Rezept (`fn:pos_artikel`, `0155`, 19.11.2026)

Entscheidung Eugene, 19.11.2026. **Gebaut gegen die Attrappe, in Produktion noch nicht gelaufen.**
Messgrundlage: `payloads/foodnotify-2026-11/fn-probe-2026-11-19.md`, Abschnitt 1.

| Teil | Wo | Was |
|---|---|---|
| Register | `src/foodnotify/endpunkte.ts` | `fn:pos_artikel`, Pfad `/api/pos/mapping/{connectionId}/articles`, Priorität 30 (nach den Tagesbestellungen 20, vor den Rezeptlisten 40), `zeitgrenze: 'lang'` |
| Zeitgrenze | `src/foodnotify/client.ts` (`fnZeitgrenzeMs`) | `FN_ZEITGRENZE_LANG_MS` (180 s), der größere von beiden Werten gegen `ANFRAGE_TIMEOUT_MS` — gemessen 19–39 s je Antwort, je Lauf ein Abbruch (120 s, `ECONNRESET` nach 81 s) |
| Einreihen | `src/sync/nachfuellen.ts` (`posArtikelNachfuellen`, aus `foodnotifyNachfuellen`) | ein Posten je Kostenstelle mit `connection_id`, je Marke aus `POS_ARTIKEL_MARKEN` mit Zugangsdaten; `nachladen = false` → Phase A, FoodNotify-Spur; gesperrt gegen denselben Tag und gegen einen offenen älteren Posten |
| Schalter | `src/config.ts` | `POS_ARTIKEL_MARKEN`, Vorgabe `wilma_wunder`; unbekannter Schlüssel lässt den Start scheitern; der wirksame Wert geht je Lauf nach `sync.merker` (`pos_artikel_marken`) |
| Form | `src/foodnotify/pos_artikel.ts` | zod-Schema der gemessenen Form, `posArtikelStrukturFehler` vor dem Laden |
| Laden | `src/foodnotify/laden.ts` (`case 'fn:pos_artikel'`) | ein Upsert über `jsonb_to_recordset` je Antwort, dann `fehlt_seit` für Nichtgesehenes, dann `core.pos_artikel_abruf` |
| Zulauf | `src/sync/quellen.ts` | `fn:pos_artikel` (`sync.aufgabe`) und `core:pos_artikel` (`zuletzt_gesehen_am`), beide `erwartet`, solange der Schalter eine Marke nennt |

**Die connectionId kommt aus `core.kostenstelle`**, gesetzt von `fn:pos_standorte` (läuft jede Nacht mit,
Priorität 6). Eingereiht wird mit dem Stand der Vornacht: eine neu angebundene Kasse kommt einen Tag später.
Das ist Absicht — fällt `fn:pos_standorte` einmal aus, laufen die bekannten Anbindungen weiter. Der Lader
sucht die Kostenstelle über `(marke_key, connection_id)` und wirft, wenn es nicht genau eine ist (gemessen:
32 Anbindungen, 32 verschiedene `connectionId`).

**Ein Abbruch ist nie „keine Artikel".** Zeitgrenze, Verbindungsabbruch und HTTP 5xx kommen als Fehler aus
dem Client: keine Rohantwort, `core` unberührt, Wiedervorlage nach dem üblichen Takt (`MAX_VERSUCHE`, dann
`aufgegeben`, dann Wiederbelebung). `core.pos_artikel_abruf.abgerufen_am` bleibt stehen, und nach 36 h steht
die Anbindung in `mart.pos_artikel_abdeckung` auf `veraltet`.

**Drei Sperren beim Laden**, alle mit Rohantwort in `raw` und Befund in `sync.schema_abweichung`, `core`
unberührt, Posten scheitert sichtbar:

1. **Form** (zod): `items[]` muss eine Liste sein, je Artikel `remoteProductId` (ganze Zahl), `name`, `plu`
   und **der Schlüssel `recipeId`** (Wert darf null sein). Eine umbenannte `recipeId` sähe sonst aus wie
   „kein Artikel hat ein Rezept". Fehlende Kennzeichen werden null bzw. false, neue Felder stören nicht.
2. **Doppelte `remoteProductId`** in einer Antwort — der Upsert scheiterte sonst unlesbar
   („ON CONFLICT … cannot affect row a second time").
3. **Null Artikel, wo der Bestand noch welche führt.** Die Leere-200er-Regel in `fnLaden` greift hier nicht
   (`zeilenZaehlen` zählt das Antwortobjekt als eine Zeile); ohne diese Sperre stünde jeder Artikel der
   Anbindung ab heute auf „fehlt". Kommt eine Anbindung wirklich leer zurück (Kasse abgemeldet), scheitert
   der Posten jede Nacht — sichtbar in `mart.posten_aufgegeben` und als `veraltet`; ein Mensch entscheidet.

**„Fehlt seit" statt Löschen.** Nach dem Upsert tragen alle gesehenen Zeilen `zuletzt_gesehen_am = now()`
(je Transaktion fest, = `raw.api_antwort.abgerufen_am`); wer älter ist und noch kein `fehlt_seit` hat, bekommt
es. Taucht der Artikel wieder auf, wird `fehlt_seit` geleert. `geaendert_am` rückt nur bei einer fachlichen
Änderung nach (Vergleich als Zeilentupel im `ON CONFLICT`).

**Tempo (Regel 3).** 32 Aufrufe je Nacht für Wilma Wunder, im Takt der FoodNotify-Spur — keine eigene
Spur, keine Erhöhung. Die längere Zeitgrenze ist kein zusätzlicher Aufruf. Bei ~30 s je Antwort hält der
Pfad die FoodNotify-Spur in Phase A rund 16 Minuten länger.

**Tests:** `src/foodnotify/pos_artikel.test.ts` (Form, Pfad, Zeitgrenze, Schalter; ohne Datenbank) und
`src/foodnotify/pos_artikel_db.test.ts` (Nachfüllen → Worker → raw → core → mart gegen die Attrappe:
Schalter je Marke, „fehlt seit" und zurück, Zeitgrenze und HTTP 500 ändern nichts, 1,2 s über
`ANFRAGE_TIMEOUT_MS` gehen dank der langen Grenze durch, fremde Form und leere Antwort, Zulauf). Die
Attrappe (`src/foodnotify/mock.ts`) kennt dafür `posArtikelOhne()`, `posArtikelForm()` und `verzoegern()`
(Verzögerung nur für einen Pfad, damit die Anmeldung nicht mitgebremst wird).

## FoodNotify: der Liefertag ist ein Berliner Kalendertag (`0156`, 19.11.2026)

`bestellkopf()` (`src/foodnotify/transform.ts`) liest `markedShopOrder.deliveryDate` seitdem mit `alsBerlinerDatum`
(`kalendertagInGeschaeftszeitzone`), nicht mehr mit dem UTC-Tag. FoodNotify schickt den Liefertag als Unix-Sekunden der
Berliner Mitternacht (22:00/23:00 UTC); der UTC-Tag war bei 50.014 von 50.050 Bestellungen der Tag **vor** der Lieferung.
`core.bestellung.geliefert_am` ist der bei der Bestellung gewählte Termin, kein Wareneingang. `0156` baut den Bestand aus
`raw` zurück; Hergang und Gegenprobe in `fehlerkatalog.md` (19.11.2026). `invoiceDate` (11:00/12:00 UTC) bleibt beim UTC-Tag.

## FoodNotify: Warenstamm mit Listenpreis (`fn:warenstamm`, `0157`, 19.11.2026)

Entscheidung Eugene, 19.11.2026. **Gebaut gegen die Attrappe, in Produktion noch nicht gelaufen.**
Messgrundlage: `payloads/foodnotify-2026-11/fn-probe-2026-11-19-tag.md`, Abschnitt 2, und
`fn-probe-2026-11-19.md`, Abschnitt 3. Vorbild ist `fn:pos_artikel` (Abschnitt darüber) — dieselben Muster,
mit einem Unterschied: **geladen wird in SQL**.

| Teil | Wo | Was |
|---|---|---|
| Register | `src/foodnotify/endpunkte.ts` | `fn:warenstamm`, Pfad `/api/{erpId}/products?page={seite}&page_size=1000` (genau die gemessene Form, `WARENSTAMM_SEITENGROESSE`), Priorität 32 (nach den Kassenartikeln 30, vor den Rezeptlisten 40), gewöhnliche Zeitgrenze (6,4 s gemessen) |
| Einreihen | `src/sync/nachfuellen.ts` (`warenstammNachfuellen`, aus `foodnotifyNachfuellen`) | Seite 1 je Kostenstelle mit `erp_id`, je Marke aus `WARENSTAMM_MARKEN` mit Zugangsdaten; `nachladen = false` → Phase A, FoodNotify-Spur; gesperrt gegen denselben Tag, gegen einen offenen älteren Posten und gegen eine Kostenstelle, deren letzter Posten `kein_zugriff` war |
| Schalter | `src/config.ts` | `WARENSTAMM_MARKEN`, Vorgabe `wilma_wunder`; unbekannter Schlüssel lässt den Start scheitern (dieselbe Prüfung wie `POS_ARTIKEL_MARKEN`); wirksamer Wert je Lauf nach `sync.merker` (`warenstamm_marken`) |
| Form | `src/foodnotify/warenstamm.ts` | zod-Schema der gemessenen Form, `warenstammStrukturFehler` vor dem Laden — keine Transformation in TypeScript |
| Laden | `src/foodnotify/laden.ts` (`case 'fn:warenstamm'`) → `core.warenstamm_laden()` (0157) | Upsert `core.ware_stand`, Verlauf `core.listenpreis_beobachtung`, Abzug `core.ware_stand_abruf`, `fehlt_seit` nach vollständigem Abzug; Seite 1 reiht Folgeseiten ein |
| Neuaufbau | `core.warenstamm_neu_aufbauen(kostenstelle_key)` | spielt alle Rohantworten in Abrufreihenfolge durch dieselbe Funktion |
| Zulauf | `src/sync/quellen.ts` | `fn:warenstamm` (`sync.aufgabe`) und `core:ware_stand` (`zuletzt_gesehen_am`, vorher `erwartet: false`), beide `erwartet`, solange der Schalter eine Marke nennt; je Kostenstelle `mart.warenstamm_stand` |

**Warum der Lader in SQL steht.** Regel 4 verspricht, dass `core` aus `raw` neu aufbaubar ist. Beim Warenstamm
entsteht der Verlauf des Listenpreises erst aus der **Reihenfolge** der Antworten — ein Neuaufbau braucht also
dieselbe Logik noch einmal. In TypeScript wären es zwei Fassungen (Nachtlauf, Neuaufbau), die auseinanderlaufen.
`fnLaden` sichert die Rohantwort wie immer und ruft in derselben Transaktion
`core.warenstamm_laden(id, abgerufen_am)` auf (gefunden über `abgerufen_am = now()`, dem Spaltenstandard derselben
Transaktion — das trifft die Partition). Zeit ist in der Funktion immer `raw.api_antwort.abgerufen_am`, nie
`now()`; sonst stünde nach einem Neuaufbau jede Preisänderung auf dem Tag des Neuaufbaus.

**Vier Sperren**, alle mit Rohantwort in `raw` und Befund in `sync.schema_abweichung`, `core` unberührt,
Posten scheitert sichtbar:

1. **Form** (zod, `warenstamm.ts`): `payload` mit `current_page`, `current_page_size`, `page_count`,
   `total_count` und `data[]`; je Produkt `id` (ganze Zahl), `name` und **der Schlüssel `unitPrice`** (Wert darf
   null sein). Ein umbenanntes `unitPrice` sähe sonst aus wie „alle Preise entfallen". Die Katalogfelder
   (`pricePerUnit`, `packagingUnit`, `packagingUnits`) dürfen fehlen, aber nur in der an 7984 gemessenen Form
   stehen — ein `pricePerUnit` als Zahl hieße sonst still „kein Katalogpreis". Dazu doppelte `id` und
   Hüllenfehler (`isError`, `errors`). Die SQL-Funktion wiederholt die Untergrenze davon für den Neuaufbau.
2. **Nie still abschneiden** (SQL): eine Seite muss genau `least(current_page_size, total_count − (seite−1) ×
   current_page_size)` Produkte tragen. Kappt FoodNotify die Seitengröße und meldet es, kommen Folgeseiten; kappt
   es, ohne es zu melden, scheitert die Seite.
3. **Seite passt nicht zum Posten** (`current_page` ≠ angefragte Seite).
4. **Null Produkte, wo der Bestand noch welche führt** — sonst stünde das ganze Sortiment ab heute auf „fehlt".
   Die allgemeine Leere-200er-Meldung in `fnLaden` ist für diesen Endpunkt abgeschaltet (sie wäre eine zweite
   Meldung derselben Antwort).

**Folgeseiten.** Heute reicht eine Seite (gemessen: echte Kostenstelle 7984 mit 206, Testrestaurant mit 746
Produkten bei `page_size` 1000). Meldet
FoodNotify `page_count > 1`, reiht Seite 1 die Seiten 2…n ein (Sperre `offen`, gleicher Zeitraum, gleiche
Priorität), im selben Lauf. Ein Abzug gilt erst als vollständig, wenn alle Seiten desselben `zeitraum_von` da
sind und die Zeilen `total_count` treffen; meldet eine Folgeseite eine andere Gesamtzahl, steht `befund` in
`core.ware_stand_abruf` und der Abzug bleibt unvollständig bis zur nächsten Seite 1. **Erst nach einem
vollständigen Abzug** bekommt, was nicht gesehen wurde, `fehlt_seit`. Ungemessen: ob die Sortierung bei
mehreren Seiten stabil ist (gemessen ohne `order_by`, Zeilen nach `id` aufsteigend) — rutscht eine Zeile
zwischen zwei Seiten, steht sie einen Tag auf „fehlt" und kommt am nächsten zurück.

**Ein Abbruch ist nie „keine Produkte".** Zeitgrenze, Verbindungsabbruch und HTTP 5xx kommen als Fehler aus dem
Client: keine Rohantwort, `core` unberührt, `core.ware_stand_abruf` unverändert; nach 36 h steht die
Kostenstelle in `mart.warenstamm_stand` auf `veraltet`.

**403.** Eine Kostenstelle, die FoodNotify dauerhaft verweigert, schließt der Worker nach
`SPERRE_AUFGEBEN_TAGE` als `kein_zugriff` (`0075`). Danach reiht `warenstammNachfuellen()` sie nicht mehr ein —
sonst begänne jeden Tag ein neuer Posten denselben Kreislauf. Sie steht als `kein zugriff` in
`mart.warenstamm_stand` und zählt in der Prüfzeile nicht mit.

**Tempo (Regel 3).** Rund 35 Aufrufe je Nacht für Wilma Wunder (eine Seite je Kostenstelle), im Takt der
FoodNotify-Spur — keine eigene Spur, keine Erhöhung. Bei ~6 s je Antwort hält das die Spur in Phase A gut drei
Minuten länger. Speicher: ~~~118 KB je Antwort in `raw` (gemessen), rund 4 MB je Nacht~~ (Testrestaurant) — die
echte Kostenstelle 7984 belegt 304 KB je Antwort, hochgerechnet ~10 MB je Nacht.

**Testkostenstellen** (Wilma Wunder: zwei „AAA Testrestaurant", „CF GASTRO TESTBETRIEB", „DISTRA TESTBETRIEB" — 4 von
35 mit `erp_id`) reiht `warenstammNachfuellen()` mit ein, ebenso `posArtikelNachfuellen()` die beiden mit Kasse
(Anbindungen 1454, 1616). **Nicht still gefiltert:** sie haben keinen Betrieb und stehen in `mart.warenstamm_stand`
bzw. `mart.pos_artikel_abdeckung` auf `ohne betrieb`; der Kostenstellenvergleich in `mart.listenpreis_aktuell`
zählt nur Kostenstellen mit Betrieb. Kosten: vier bzw. zwei Aufrufe je Nacht.

**Tests:** `src/foodnotify/warenstamm.test.ts` (Form, Pfad, Register, Schalter; ohne Datenbank, 13 Tests) und
`src/foodnotify/warenstamm_db.test.ts` (gegen die Attrappe, 11 Tests: Nachfüllen nur für den Schalter,
raw → core → mart mit allen Feldern, Regel 10, Preisänderung samt „preis neu"/„kein preis mehr", „fehlt seit"
und zurück, Folgeseiten bei gekappter Seitengröße, Zeitgrenze und HTTP 500 ändern nichts, fremde Form/leere/
gekappte Antwort, **Neuaufbau aus raw ergibt denselben Stand, Verlauf und Abzug**, unvollständiger Abzug setzt
kein `fehlt_seit`, dieselbe Antwort zweimal ändert nichts — dazu Teil B, `mart.einkaufspreis_artikel_monat`).
Die Attrappe kennt `warenstammOhne()`, `warenstammPreis()`, `warenstammForm()` und `warenstammSeitenMax()`;
die Fixture `src/foodnotify/fixtures/warenstamm.json` hat die gemessene Form mit erfundenen Werten.

**Einkaufs-Nachlauf.** `src/sync/einkauf_sichten.ts` frischt seit `0157` auch
`mart.einkaufspreis_artikel_monat_basis` auf (2,5 s am Klon), hinter den übrigen Einkaufssichten und damit
nach `core.gebinde_vereinheitlichen()`.

**Einkaufs-Nachlauf, Nachtrag `0159`.** `src/sync/einkauf_sichten.ts` frischt als letzte Sicht
`mart.rezept_stueckliste_basis` auf (das aufgelöste Rezept für den Soll-Verbrauch; liest nur `core.rezept`/`core.zutat`,
1,5 s am Klon mit 14.777 Rezepten). Hier und nicht im Round-Table-Nachlauf, weil Rezepte FoodNotify-Ware sind. Was Phase C
an Rezepten nachlädt, steht ab dem nächsten Lauf in der Stückliste — kein Refresh nach Phase C. Kein neuer Abruf, kein
neuer Schalter.

## FoodNotify: zwei Zugänge, eine Spur (`0160`, 19.11.2026)

**Was über welchen Zugang läuft.** Das Register (`src/foodnotify/endpunkte.ts`) sagt es mit dem Feld `token`: gesetzt
bei `fn:rezepte`, `fn:rezept`, `fn:rezept_zutaten`, `fn:rezept_meta`, `fn:pos_artikel` und `fn:warenstamm` — diese
gehen zuerst **über das Scope-Token** (`Authorization: Bearer`, Host `FN_TOKEN_BASE_URL`, ungesetzt `api3`). Nur
`fn:rezepte` hat einen eigenen Token-Pfad (`/api/recipe-viewer/recipes?page=N`; `/api/recipes?page=N` weist das Token
mit 403 ab). Alles andere — Profil, Betriebe, Kostenstellen, Standorte, Bestellungen, Bestellpositionen,
Bestellansicht, Inventuren — bleibt bei der Cookie-Sitzung. Die Liste `FN_TOKEN_ENDPUNKTE` wird aus dem Register
abgeleitet; die Sicht `mart.fn_zugang_stand` führt sie ein zweites Mal, `src/foodnotify/zugang.test.ts` hält beide
zusammen.

**Ein Client, ein Takt, ein Budget (Regel 3).** Der Token-Weg sitzt in `FnClient`, nicht daneben: derselbe
`letzterRequest`, dieselbe Wartezeit vor jedem Aufruf, dasselbe `FN_TAGESBUDGET`. Ein Rückfall kostet zwei Aufrufe
(Token, dann Sitzung), beide warten den Takt ab und zählen.

**Die Rückfallregel — immer eingebaut.** Vorgabe Eugene, 19.11.2026, wörtlich: *„Behalte immer den Fallback, falls
es mal mit einem Token nicht klappen sollte oder ein Token fehlen sollte."* Je Posten holt der Client denselben
Abruf **einmal über die Sitzung**, wenn

| Grund (`zugang_rueckfall`) | Wann | Danach im selben Lauf |
|---|---|---|
| `kein_token` | für die Marke steht kein Token in `FN_API_TOKENS` | jeder Posten der Marke direkt über die Sitzung (kein Token-Aufruf) |
| `abgewiesen` | 401 oder 403 vom Token-Weg | diese Marke **und dieser Eintrag** nicht mehr mit Token — keine Serie von 403 je Posten |
| `ausfall` | Netzfehler, Zeitgrenze, 429, 5xx, 404 mit Validierungs-/Routentext, jeder andere Nicht-2xx, Antwort kein JSON, Hüllenfehler, fremde Form (`fnStrukturFehler`, dieselbe Prüfung wie im Lader) | nach `FN_TOKEN_AUSFAELLE_BIS_SITZUNG` (3) Ausfällen **in Folge** geht die ganze Marke auf die Sitzung; ein Token-Erfolg setzt den Zähler zurück |

Erst wenn auch die Sitzung scheitert, greift die gewöhnliche Fehlerbehandlung des Workers (Wiedervorlage,
Aufgeben, Sperre). **Kein Rückfall beim fachlichen 404** (Rezept gelöscht, ohne Validierungs- oder Routentext,
`f0fd82a`): das ist eine Antwort; sie kommt in derselben Form wie auf dem Sitzungsweg zurück, und
`alsNichtGefundenVerbuchen()` entscheidet gleich. Der nächste Lauf ist ein neuer Prozess mit neuem Client und
versucht das Token wieder. Ein Abbruch ändert `core` weiterhin nie: geladen wird nur eine vollständige 2xx-Antwort,
gleich über welchen Zugang.

**Warum eine fremde Form auf dem Token-Weg ein Ausfall ist und kein Ladefehler:** Eugene will den Rückfall, „falls
es mal mit einem Token nicht klappen sollte". Liefert api3 eine andere Hülle als `my`, ist das genau dieser Fall —
die Sitzung holt die gemessene Form, und `sync.schema_abweichung` bleibt für den Fall, dass auch sie fremd ist.

**Sichtbar (Regel 10).** `sync.aufgabe` trägt je Aufruf `zugang`, `zugang_bevorzugt`, `zugang_rueckfall` und
`zugang_rueckfall_grund`; `raw.api_antwort.zugang` sagt, über welchen Weg die gesicherte Antwort kam.
`mart.fn_zugang_stand` (je Marke × Eintrag: bevorzugt, im letzten Lauf benutzt, Anzahl, Rückfallgrund, `befund`) und
eine Zeile in `mart.pruefung_uebersicht` (nur `abgewiesen` und `ausfall`; `kein_token` ist ein Zustand). Im Log steht
je Rückfall eine Warnung — gelesen wird die Sicht.

**Der Tokenwert erscheint nirgends.** Er steht nur im Header, nie im Pfad; jeder Text vom Token-Weg läuft durch
`ohneToken()`, auch wenn der Server den Header echot; geprüft in `zugang.test.ts` und gegen die Datenbank in
`zugang_db.test.ts` (`sync.*`, `raw.api_antwort`).

**Der Token-Host wird zur Aufrufzeit gerechnet** (`fnTokenBasis()` in `src/config.ts`): `api3` nur, solange
`FN_BASE_URL` auf `https://my.foodnotify.com` steht, sonst derselbe Host wie die Sitzung. Grund: Tests biegen
`FN_BASE_URL` auf die Attrappe um (teils zur Laufzeit am `config`-Objekt), und Bun lädt die `.env` mit den echten
Tokens auch in `bun test`. Ein beim Laden festgelegter Host schickte echte Tokens an das echte api3
(`fehlerkatalog.md`, 19.11.2026). Die DB-Tests mit Attrappe löschen `FN_API_TOKENS` zusätzlich.

**Zeitgrenze:** `fn:pos_artikel` behält `FN_ZEITGRENZE_LANG_MS` (180 s) auf beiden Wegen. Die schnellen Antworten
vom 19.11.2026 kamen am Abend auch über die Sitzung — kein Grund, die Grenze zu senken.

**Die Probe-Werkzeuge** (`rezepte-probe`, `rezepte-praxis`) nutzen `FnClient` und gehen damit ebenfalls zuerst über
das Token, mit demselben Rückfall; `rezepte-praxis` schreibt die Zugangsspalten mit.


## FoodNotify: Kostenstelle ohne Warenwirtschaft (`0164`, 25.11.2026)

„No Erp Found!" (HTTP 200, Hüllenfehler) ist eine Antwort, kein Fehler: der Worker schließt den Posten als
`erp_fehlt`, markiert die Kostenstelle und zählt es **nicht** als Erstfehler. Bestellliste und Warenstamm reihen eine
markierte Kostenstelle nur noch ein, wenn ihre letzte „No Erp Found"-Antwort älter als `FN_ERP_FEHLT_PROBE_TAGE` (7)
ist — die Probe; die Inventuren (ein Sammelaufruf über alle erpIds der Marke) lassen sie ganz weg. Jeder
erfolgreiche FoodNotify-Abruf mit einer erpId hebt deren Markierung auf. Vorher: rund 50 neue Posten je Nacht, die
nach drei Wiederbelebungen als „fehlt dauerhaft" in der Nachtmeldung standen.

**Token-Weg:** Ein 403 mit „does not support scope-limited tokens" und (seit 26.11.2026) ein 500 mit
„NonUniqueResultException" sind Rückfallgrund `ressource` (`istRessourcenFehler()`) — die Sitzung übernimmt diesen
einen Posten, das Token bleibt für die Marke, und kein Ausfall wird gezählt. Drei **verschiedene** Ressourcen in Folge
ohne Token-Erfolg dazwischen (je Marke × Eintrag; Wiederholungen desselben Postens zählen einmal) sperren den Eintrag
wie `abgewiesen`: dieselbe Meldung kommt, wenn ein Endpunkt das
Token gar nicht trägt (19.11.2026: Bestellpositionen, Inventuren), und dann wäre jeder Posten ein 403 plus Sitzung
(`FN_TOKEN_RESSOURCE_BIS_SPERRE`, `src/foodnotify/client.ts`).

**Bericht 96, Bon-Summe:** `bonsummeAbweichungMelden()` schreibt eine Abweichung nur, wenn es für Betrieb und
Fenster noch keine mit denselben beiden Summen (± 0,5 Cent) gibt — quittiert oder nicht.


## Betriebsberichte: optionale Felder (`0165`, 29.11.2026)

Ein Eintrag im Register kann neben `felder` (Pflicht) jetzt `optional` führen: Spalten, die LINA nachträglich ergänzt
hat. Sie gelten als bekannt (keine „unbekannte Spalte“), fehlen darf sie trotzdem — sonst meldete ein Neuaufbau aus
raw jede ältere Antwort als „Spalte fehlt“. Erster Fall: „Rabattgrund“ in 92. Der Lader zählt gefüllte Werte
(`rabattbericht().rabattgrundGefuellt`) und schreibt beim ersten einmal die Abweichung „Rabattgrund gefuellt“
(`abweichungEinmalMelden()` — je Endpunkt und Hinweis genau eine Zeile, quittiert oder nicht). Bis dahin bleibt die
Spalte nur in raw.

## FoodNotify: Rezepte je Betrieb (`fn:betrieb_rezepte`, `0166`, 07.12.2026)

`/api/pos/mapping/{connectionId}/link-targets` liefert die ganze Rezeptliste eines Kontos mit Eigentümer
(`restaurantId`), ohne Seiten, ohne Hülle — Wilma Wunder rund 3 MB in rund 11 s, deshalb `zeitgrenze: 'lang'`.

* **Einreihen:** `betriebRezepteNachfuellen()` (`src/sync/nachfuellen.ts`), **ein Posten je Marke und Tag**, nach dem
  Warenstamm, Tagesgeschäft (`nachladen = false`). Die Anbindung im Pfad ist beliebig (die Antwort ist dieselbe);
  genommen wird die kleinste `connection_id` einer Anbindung mit Betrieb. Kein Markenschalter: alle Marken mit
  Zugang (Entscheidung 07.12.2026).
* **Zugang:** Token-Eintrag (`token: {}`), Rückfall auf die Sitzung wie bei den anderen (`0160`); der Eintrag steht
  in `mart.fn_zugang_stand` (Markierung `TOKEN-ERGAENZUNG` in `0166`, Test `zugang.test.ts`).
* **Form:** `src/foodnotify/betrieb_rezepte.ts` (Liste, `recipeId`/`restaurantId` ganzzahlig, keine doppelte ID) —
  auf dem Token-Weg ein Ausfall, der den Rückfall auslöst. Der Schlüssel heißt **nicht** `fn:rezept_…`:
  `fnStrukturFehler` leitet alles mit diesem Präfix an die Rezeptprüfung.
* **Laden:** `src/foodnotify/laden.ts` ruft `core.rezept_betrieb_laden()`; ein Befund geht nach
  `sync.schema_abweichung`. Die allgemeine „verdächtig"-Prüfung gilt für diesen Endpunkt nicht.
* **Regel 10:** `sync.quelle` `fn:betrieb_rezepte` (Endpunkt) und `core:rezept_betrieb` (`zuletzt_gesehen_am`),
  Prüfzeile in `mart.pruefung_uebersicht`. Tests: `src/foodnotify/betrieb_rezepte_db.test.ts` gegen die Attrappe.


## Nachtlauf 227: Ladefehler, Kassenblatt, Warenstamm mit Datenfehler (`0167`, 08.12.2026)

* **Ladefehler und die Notbremse.** Ein Ladefehler heißt: die Gegenstelle hat geantwortet, nur das Schreiben
  scheiterte. Ein `ParseFehler` (Ladenakte-Seiten, Bestellansicht) zählt seitdem **nie** als Fehler in Folge — die
  Seite ist bei jedem Abruf dieselbe und sagt nichts über LINAs Erreichbarkeit; eine abgelaufene Sitzung erkennt der
  Client vorher (`sessionAbgelaufen`). Jeder andere Ladefehler zählt wie im Abrufpfad nur beim ersten Auftreten
  (`versuche > 1 || wiederbelebt > 0` gilt als bekannt). Vorher zählte jeder Ladefehler als Erstfehler; in Lauf 227
  brachen zehn Lesefehler desselben Kassenblatts die LINA-Spur ab, das Nachladen lief nicht.
* **Kassenblatt, laufender Monat:** eingereiht wird nicht mehr, solange ein Posten für denselben Betrieb und Monat
  offen ist (vorher nur „nicht zweimal am selben Tag" — bei einem scheiternden Posten kam jede Nacht einer dazu).
* **Kassenblatt eines geschlossenen Betriebs** (Eintrag in `manual.betrieb_schliessung`): eine Seite ohne die Tabelle
  „Nettoumsätze" (`KassenblattOhneTabelle` in `src/ladenakte/html.ts`) ist „keine Daten". Der Lader gibt
  `LA_KEINE_DATEN` zurück statt zu werfen — die Rohantwort bleibt so in derselben Transaktion gesichert —, und der
  Worker verbucht den Posten als `keine_daten`. Bei einem offenen Betrieb bleibt es ein Lesefehler.
* **Rohantwort nach einem Ladefehler auch für die Ladenakte**, aber nur für die beiden Kassenblatt-Seiten
  (`LA_ROH_BEI_LADEFEHLER` in `src/sync/laden.ts`: `la:tagesumsatz`, `la:jahresumsatz`), HTML nach `payload_text`.
  Das Stammdatenblatt bleibt ausgenommen: es wird vor der Rohablage bereinigt.
* **Bericht 96:** „Rabatt“ und „Rabattgrund“ sind optionale Felder; `bons()` liest „Rabatt“ mit `rabattLesen()` nach
  `core.bon.rabatt_betrag`/`rabatt_name`, nur wenn die Antwort die Spalte führt (sonst `NULL`). Ein leerer oder
  unlesbarer Wert bei vorhandener Spalte meldet sich einmal („Rabatt leer oder unlesbar“), ein gefüllter
  „Rabattgrund“ ebenfalls einmal.
* **FoodNotify, Warenstamm mit Datenfehler:** HTTP 500 „NonUniqueResultException“ auf `fn:warenstamm`
  (`istWarenstammDefekt()`, `src/foodnotify/warenstamm_defekt.ts`) wird behandelt wie „No Erp Found“ (`0164`): die
  Kostenstelle bekommt `core.kostenstelle.warenstamm_defekt_seit`/`_zuletzt`/`_grund`, der Posten schließt als
  `quelle_defekt` (nicht wiederbelebt, nicht in `mart.posten_aufgegeben`), zählt nicht als Erstfehler, und der
  Einreihweg fragt den Warenstamm dieser Kostenstelle nur noch je `FN_WARENSTAMM_DEFEKT_PROBE_TAGE` (7). Ein
  gelungener Warenstamm-Abruf hebt die Markierung auf. Nur der Warenstamm — Bestellungen derselben Kostenstelle
  laufen weiter.


## Belegarchiv geschlossener Betriebe (`0168`, 10.12.2026)

* **Ordnerseite ohne Dateiliste.** `belegToken()` wirft `OrdnerOhneDateiliste` (Meldung unverändert „getFilesUrl
  fehlt in der Ordnerseite von Betrieb …"), wenn die Ordnerseite kein eingebettetes `getFilesUrl` führt, und merkt
  sich die Absage wie bei `KeinBelegarchiv` — sonst holte jeder Ordner des Betriebs Baumknoten und Seite neu.
* **`keine_daten` nur für geschlossene Betriebe.** Der Worker setzt zu Beginn des Laufs
  `client.geschlosseneBetriebe` (LINA-IDs aus `manual.betrieb_schliessung`, `geschlosseneLinaBetriebe()`); nur für
  sie macht der `LinaClient` aus `OrdnerOhneDateiliste` ein `keine_daten`. Bei jedem anderen Betrieb bleibt es ein
  Fehler (Regel 10: dann hat LINA die Seite umgebaut). Anlass: Wirtshaus am Brühl, ab Lauf 223 jede Nacht 23–33
  Erstfehler und damit jeder Lauf `teilweise`.


## Inventuren: Kostenstelle ohne Zugriff (`0169`, 22.12.2026)

* **403 im Sammelaufruf.** Seit 17.12.2026 lehnt FoodNotify `fn:inventuren` ganz ab, sobald EINE erpId der Liste uns
  nicht gehört. Der Worker fragt dann einzeln nach (`inventurSammelaufrufReparieren()`), bekannte Fälle zuerst,
  nimmt die gesperrte aus dem Posten und holt ihn im selben Lauf. Sind ALLE gesperrt oder kommt 429, Anmeldung oder
  ein Ausfall dazwischen, bleibt es beim gewöhnlichen 403-Weg.
* **Einreihweg.** `inventurenNachfuellen()` lässt markierte Kostenstellen aus und nimmt sie nach
  `FN_INVENTUR_SPERRE_PROBE_TAGE` (7) wieder auf; ein gelungener Sammelaufruf hebt die Markierung auf.
* **Reihenfolge der Liste, nachgemessen 22.12.2026:** FoodNotify liefert die NEUESTEN Inventuren auf Seite 1, trotz
  `order_direction=ASC`, und die Seitenangabe steht unter `pagination`, nicht unter `payload.pagination`. Der
  Einreihweg holt deshalb immer Seite 1 — im Ergebnis richtig, aber aus anderem Grund, als sein Kommentar sagt.

## Inventurliste: welche Seiten der Lauf holt (`0170`, 22.12.2026)

`fn:inventuren` liefert je Marke 20 Inventuren je Seite, neueste zuerst — unabhängig von `order_direction` (gemessen
22.12.2026, `ASC` und `DESC` gleich). ~~„Die letzte Seite je Marke"~~ war falsch.

| Wann | Was |
|---|---|
| jede Nacht | Seite 1 |
| FoodNotifys `totalItems` > unser Bestand derselben Kostenstellen | alle Seiten |
| eine Seite trägt Neues, einen neuen Status oder ein neues Änderungsdatum | die nächste Seite |
| 6,5 Tage nach der letzten vollen Runde (`runde: 'voll'`) | alle Seiten, rund 31 Aufrufe für alle vier Marken |

Folgeseiten sperren nur gegen **offene** Posten und laufen vorwärts: kommt währenddessen eine Inventur dazu, wird eine
doppelt gelesen statt übersprungen. Die Positionen einer Inventur werden neu geholt, wenn ihr `timeModified` neuer ist
als unser Abruf (sofort beim Laden der Liste, sonst über `inventurpositionenNachziehen()`).
