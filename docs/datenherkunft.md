# Datenherkunft

Wo jede Zahl herkommt und **wie die Tabellen zusammenfinden**. Die Frage „woher kommt dieser
Wert" beantwortet man hier von oben nach unten, die Frage „wie verbinde ich zwei Tabellen" im
Abschnitt *Die Schlüssel*.

Ergänzt drei Dateien, ersetzt keine davon:
`lina-api-inventar.md` beschreibt die **Endpunkte** im Detail, `datenmodell.md` die
**Schema-Entscheidungen**, `kennzahlen-mapping.md` die Zuordnung **Excel-Kennzahl → LINA-Feld**.

---

## Die Kette

```
LINA (app.lina.de)  →  raw.api_antwort  →  core.*  →  mart.*  →  Metabase
                       append-only         Upsert     Sichten
                       die Versicherung    ableitbar  hier fängt jede Frage an
```

**`raw` ist die einzige Schicht, die nicht neu erzeugbar ist.** Alles in `core` darf jederzeit aus
`raw` neu aufgebaut werden — deshalb ist `raw` append-only und vollständig, und deshalb hat
Priorität, es tief zu füllen, nicht `core` schön zu machen.

---

## Was aktiv geholt wird

Zehn Berichte und sieben Momentaufnahmen. Das Register steht in `src/lina/endpunkte.ts`; ein
neuer Bericht ist dort ein Eintrag.

### Berichte — abgeschlossene Fakten, rückwirkend holbar

Alle auf **Konzernebene**: eine Antwort enthält alle 141 Betriebe. Das ist der Grund, warum der
Backfill so billig ist — acht Aufrufe je Kalendertag, nicht 8 × 141.

| Endpunkt | Pfad | Takt | landet in |
|---|---|---|---|
| `getUmsatzbericht` | `/intranet/analytics/getUmsatzbericht` | Tag | `core.umsatzbericht_tag` (Gesamtwert) |
| `getUmsatzbericht:speisen` | derselbe, `hauptsparten=10001` | Tag | `core.umsatzbericht_tag` (Hauptsparte) |
| `getUmsatzbericht:getraenke` | derselbe, `hauptsparten=10002` | Tag | `core.umsatzbericht_tag` (Hauptsparte) |
| `getUmsatzbericht:vs_*` (7×, seit `0112`) | derselbe, `verkaufsstellen=<number>` | Tag | `core.umsatzbericht_tag` (**Verkaufsstelle**, `verkaufsstelle_key`) |
| `getZeitzonenbericht` | `/intranet/analytics/getZeitzonenbericht` | Tag | `core.zeitzonenbericht_stunde` |
| `getZeitzonenbericht:speisen` (seit `0137`) | derselbe, `hauptsparten=10001` | Tag | `core.zeitzonenbericht_stunde_sparte` (Hauptsparte) |
| `getZeitzonenbericht:getraenke` (seit `0137`) | derselbe, `hauptsparten=10002` | Tag | `core.zeitzonenbericht_stunde_sparte` (Hauptsparte) |
| `getVordefinierteZeitzonenBericht` | `/intranet/analytics/getVordefinierteZeitzonenBericht` | Tag | `core.zeitzonenbericht_zone` |
| `getArtikelverkaufsbericht` | `/intranet/analytics/getArtikelverkaufsbericht` | Tag | `core.artikelverkauf_tag` **+ `core.artikel` + `core.artikel_stand`** |
| `getPersonalkosten` | `/intranet/analytics/getPersonalkosten` | Tag | `core.personalkosten` **+ `core.schwellenwert_betrieb`** |
| `getPersonalkosten:monat` (seit `0129`) | derselbe, Zeitraum = ein Kalendermonat | **Monat** | `core.personalkosten_monat` — nur hier sind `pek_*` Quoten |
| `getAktionsbericht` | `/intranet/analytics/getAktionsbericht` | Tag | `core.aktionsumsatz_tag` **+ `core.aktion`** |
| `getKennzahlen:absolut` | `/intranet/analytics/getKennzahlen`, `mode=absolut` | **Jahr** | `core.kennzahlen_monat.wert_absolut` **+ `core.betrieb_konzept` + `core.bwa_buchungsstand`** |
| `getKennzahlen:relativ` | derselbe, `mode=relativ` | **Jahr** | `core.kennzahlen_monat.wert_prozent` |

**`getKennzahlen` ist zwei Aufrufe je Jahr, nicht je Tag.** Euro und Prozent kommen getrennt und
landen als **zwei Zeilen** mit unterschiedlichem `abgerufen_am`, jede mit genau einer gefüllten
Spalte. Wer sie zusammenführt, nimmt `mart.kennzahlen_aktuell` — nicht `DISTINCT ON`, siehe
`fehlerkatalog.md`.

**`hauptsparten` erwartet `posId`, nicht `nummer`.** 10001 = Speisen, 10002 = Getränke. Mit
`nummer` kommt kommentarlos 0 € zurück.

**Seit `0112` (22.09.2026) auch je Verkaufsstelle — und der Parameter ist ungeprüft.**
`core.umsatzbericht_tag.verkaufsstelle_key` stand seit `0003` im Schema und war nie gefüllt
(`laden.ts` schrieb fest `null`). Sieben Registereinträge `getUmsatzbericht:vs_<stelle>` senden
jetzt `verkaufsstellen=<number>` (0 Gesamtbetrieb, 1 Ausser Haus, 2 AmadeusGO, 51 Cocktail Casino,
52 Delivery, 53 To Go Lehners, 56 To Go Aktionspreis). Das Format stammt aus dem Vue-Bundle
(`lina-api-inventar.md` §3.1) und ist **nie gegen eine Antwort gemessen** — bei den Hauptsparten
lieferte die naheliegende Lesart kommentarlos 0 €. Ob es stimmt, sagt `mart.verkaufsstelle_abdeckung`
nach der ersten Nacht (Summe der Stellen gegen Gesamtumsatz; 0 % = falsches Format, ~700 % = Filter
ignoriert). Die Zeilen je Tag sind damit **drei Arten**: Gesamt (beide Schlüssel NULL), Hauptsparte,
Verkaufsstelle. Wer die Gesamtzeile will, filtert **beide** Schlüssel auf NULL —
`mart.hauptsparte_abdeckung` tat das nicht und ist in `0112` repariert.

### Betriebsberichte — je Betrieb, seit `0113` (22.09.2026)

**Die 72 Berichte des Report Centers je Betrieb**, über `laden=<encId>` — die `encId` aus dem
Umsatzbericht (`core.betrieb.enc_id`), alle 141 Betriebe mit einer Sitzung. Register:
`src/lina/betriebsberichte.ts`; Lader: `src/sync/betriebsbericht_laden.ts`; Plan:
`plan-lina-vollabzug.md`.

| Bericht | Raster | landet in | was es trägt |
|---|---|---|---|
| 92 Rabattbericht | Tag | `core.rabatt_artikel_tag` | Nachlass je Finanzweg (Hausbon/Rabatt) und Artikel**name**. Seit 27.11.2026 führt LINA zusätzlich „Rabattgrund“ — bis 29.11.2026 in keiner von 11.579 Zeilen gefüllt, deshalb **nicht in core**; ein bekanntes, optionales Feld (`0165`). Der erste Wert erzeugt einmal die Abweichung „Rabattgrund gefuellt“ — dann gehört die Spalte in core |
| ~~88 Finanzwege~~ | ~~Tag~~ | `core.finanzweg_tag` (`bericht = 88`), `core.finanzweg`, `core.finanzweg_stand` | ~~Umsatz und Vorgänge je Finanzweg~~ **Abgeschaltet 23.09.2026** (`0119`): dieselbe Tabelle kommt aus 97. Was bis dahin geladen war, bleibt in `core` und ist Rückfall in `mart.finanzweg_tag` |
| 96 Rechnungsausgangsbuch | Woche | `core.bon` | eine Zeile je Bon: Art, Artikelzahl, Zahlarten, Brutto, Debitor. Die Art steht in der Spalte „Rechnung/Gutschrift“, bis Geschäftstag 17.10.2026 „Rechnung/Butschrift“ (LINA hat den Tippfehler berichtigt, ebenso in 113) — beide Namen gelten (`src/lina/feld_alias.ts`, `0161`). **Seit dem Abruf vom 30.11.2026 auch der Nachlass je Bon** (`0167`): Spalte „Rabatt“, „Betrag“ oder „Betrag (Name)“ (z. B. „17,90 (100% Personal)“) → `core.bon.rabatt_betrag`/`rabatt_name`. LINA liefert sie **rückwirkend** für jeden abgerufenen Geschäftstag, aber nur Bons aus Abrufen ab 30.11. tragen sie — `NULL` heißt „Abruf ohne Spalte“, nicht „kein Nachlass“. Brutto ist **nach** dem Nachlass; der Betrag steht auch bei Gutschriften positiv. „Rabattgrund“ war bis 07.12.2026 überall leer (nicht in core, der erste Wert wird einmal gemeldet). Die Finanzwege eines Bons führen weiter nur Zahlarten |
| 97 Tagesabschluss | Monat, Tageszeilen | `core.tagesabschluss_tag`, `core.finanzweg_tag` (`bericht = 97`), `core.finanzweg`, `core.finanzweg_stand` | je Tag Hauptsparte × Steuersatz **und** die volle Finanzwegtabelle — **seit 23.09.2026 die einzige laufende Quelle der Finanzwege**. ~~Ein Monat steht erst ab Monatsende + 7 Tagen da~~ Der laufende Monat kommt jede Nacht bis zum Vortag, **vorläufig** (`core.betriebsbericht_abruf.vorlaeufig`, `0120`); endgültig ab Monatsende + 7 |
| 39, 90, 108, 99, 60, 61, 53, 57, 68, 69, 112, 71, 75, 76 | Monat | je eine Tabelle, `datenmodell.md` | Stufe B |
| 86, 113 | Woche | `core.debitor_bon`, `core.tischtransfer_bon` | Bons mit Debitor- bzw. Tischfeldern |

**Wie die Schlüssel zusammenfinden:**

* **Betrieb:** über den Posten (`sync.warteschlange.betrieb_enc_id` → `core.betrieb.enc_id`). Die
  Antworten selbst nennen keinen Betrieb — Ausnahme 108 (`Betrieb`, in
  `core.verkaufszahlen_tag.betrieb_name_lina`), eine Gegenprobe der Adressierung.
* **Finanzweg:** Nummer ↔ Name je Betrieb und Zeitraum aus 97 (bis 23.09.2026 auch 88). 92 kennt nur den Namen; die
  Nummer an `core.rabatt_artikel_tag` ist daraus abgeleitet. **Nie über eine Nummernliste
  filtern** — zwei „25 % Glücksrad" (3501 mit Apostroph, 3168 ohne).
* **Artikel:** 92 und 53 tragen Namen bzw. Nummern. 92 wird über `core.artikel_name_norm()`
  gegen die Verkäufe desselben Betriebs und Zeitraums aufgelöst (`artikel_key`, darf NULL sein;
  offen bleibt es in `mart.rabatt_artikel_unaufgeloest`).
* **Kellner:** nur die Kellnernummer (60, 57), und das ist eine Kassennummer je Betrieb. 53 und
  61 nennen den Kellner gar nicht — nur Blöcke in Antwortreihenfolge.

**Was diese Zahlen nicht sagen:**

* 92: der Nachlass gilt für den **ganzen Bon**. „Menge X über 50 % Glücksrad" ist die Menge auf
  Bons mit diesem Nachlass, nicht die Verkaufsmenge.
* 88/97 vs. 92: `anzahl` zählt in den Finanzwegen **Vorgänge**, in 92 **Artikel** — nie addieren.
* 96: keine Uhrzeit, keine Artikel, **keine Nachlass-Finanzwege**. „Bons mit Aktion" ist damit
  nicht beantwortbar.
* 88 und 97 liefern dieselbe Finanzwegzahl aus zwei Berichten — wer summiert, wählt einen
  (`mart.finanzweg_tag` tut es: 97, sonst 88). Nachgewiesen an drei Stichproben bis Januar 2019
  (`lina-api-inventar-1d.md`, Nachtrag 23.09.2026); deshalb ist 88 seitdem abgeschaltet.
* ~~Die Finanzwege eines Monats (Nachlasssummen, Zahlungsmix) fehlen bis etwa zum 7. des
  Folgemonats — 97 ist ein Monatsbericht.~~ Seit `0120` kommen die Finanzwege des laufenden
  Monats jede Nacht bis zum Vortag — **vorläufig**: die letzten fünf bis sieben Tage füllt LINA
  noch, eine Monatssumme ist bis Monatsende + 7 ein Zwischenstand
  (`mart.betriebsbericht_ladestand_monat`: „teilweise", `betriebe_vorlaeufig`).

**Die Gegenprobe:** jeder Abruf trägt LINAs `balanceSumBrutto`, und die muss den Umsatzbericht
desselben Betriebs und Zeitraums treffen (`mart.betriebsbericht_gegenprobe`). Der Weg über
`/finanzen/analytics/getReport?storeId=` lieferte zwei Monate lang leere Gerüste mit plausibler
Größe — eine Antwort beweist nichts, ihre Summe schon.

**Wo man sie liest (seit `0117`, 23.09.2026) — Tabelle → Sicht → Bericht.** Jede Tabelle aus
`0112`–`0115` hat mindestens eine `mart`-Sicht, die `mcp_leser` lesen kann (in `0117` am Ende als
`mcp_leser` mit `SELECT * … LIMIT 1` geprüft). Die Kernfragen stehen zusätzlich als Bericht, den
`berichte_suchen`/`bericht_ausfuehren` finden und der zugleich eine Metabase-Karte ist:

| `core`-Tabelle (Bericht) | `mart`-Sicht | Bericht / Karte |
|---|---|---|
| `rabatt_artikel_tag` (92) | `artikel_nachlass_tag`, `artikel_nachlass_monat`, `rabatt_artikel_unaufgeloest` (0114) | `ka_nachlass_betrieb`, `ka_nachlass_artikel`, `aa_nachlass` |
| `finanzweg_tag` (88, 97) | `finanzweg_tag`, `finanzweg_monat` (über `finanzweg_monat_basis`), `nachlass_monat`, `zahlart_monat`, `finanzweg_88_97_abgleich` (0114) | `ka_nachlass_kosten`, `ka_zahlart_betrieb`, `ka_zahlart_verlauf` |
| `finanzweg`, `finanzweg_stand` | `finanzweg`, `finanzweg_namen` | Auswahlliste „Nachlass (Aktion)" |
| `bon` (96) | `bon_tag`, `bon_zahlart_tag`, `debitor_monat` | `ka_bon_betrieb`, `ka_bon_tag` |
| `tagesabschluss_tag` (97) | `tagesabschluss_tag` | — (Prüfsicht, Plan F11) |
| `monatsaufstellung_tag` (90), `verkaufszahlen_tag` (108) | `monatsaufstellung_tag` | — |
| `storno_artikel_monat` (39) | `storno_artikel_monat`, `storno_grund_monat` | `ka_storno_grund`, `ka_storno_artikel` |
| `kellner_umsatz_monat` (60), `gutschrift_kellner` (57) | `kellner_monat`, `gutschrift` | `ka_kellner` |
| `kellner_umsatz_tag` (61) | `kellner_umsatz_tag` | — |
| `kellner_artikel_monat` (53) | `kellner_artikel_monat` | — |
| `betriebsstelle_umsatz_monat` (68), `betriebsstelle_hauptsparte_monat` (69) | `betriebsstelle_monat`, `betriebsstelle_hauptsparte_monat` | `ka_stellen` |
| `verkaufsstelle_umsatz_monat` (112), `verkaufsstelle_hauptsparte_monat` (71) | `verkaufsstelle_monat`, `verkaufsstelle_hauptsparte_monat` | `ka_stellen` |
| `umsatzbericht_tag` mit `verkaufsstelle_key` (0112) | `verkaufsstelle_tag`, `verkaufsstelle_abdeckung` (0112) | — |
| `zeitzone_hauptsparte_monat` (76), `zeitzone_feinsparte_monat` (75) | `zeitzone_hauptsparte_monat`, `zeitzone_feinsparte_monat` | `ka_zeitzone_sparte` |
| `unbar_zahlung_monat` (99) | `unbar_zahlung_monat` | — |
| `debitor_bon` (86) | `debitorenauswertung_tag` | — |
| `tischtransfer_bon` (113) | `tisch_tag` | — |
| `betriebsbericht_abruf`, `bericht_hinweis` | `betriebsbericht_ladestand`, `…_ladestand_monat`, `betriebsbericht_gegenprobe`, `betriebsbericht_luecke`, `bericht_hinweis` (0114) | `ka_ladestand` |

**Wie die Sichten zusammenfinden:**

* **Betrieb** über `betrieb_key` (in jeder Sicht, dazu `enc_id`, `betrieb`, `marke`). Nie über den
  Namen: „Markt Mainz" heißt in LINA „Gastronomie am Markt Mainz GmbH".
* **Aktion** über `aktion` (Finanzwegname ohne Prozentzahl und Apostroph) und `prozentsatz` —
  in `mart.finanzweg`, `mart.artikel_nachlass_*`, `mart.finanzweg_*`, `mart.nachlass_monat`.
  Die Nummer ist im Rabattbericht NULL, solange 97 (bis 23.09.2026 auch 88) für den Tag fehlt —
  ~~für den laufenden Monat also bis etwa zum 7. des Folgemonats~~ seit `0120` höchstens für die
  jüngsten Tage (97 kommt jede Nacht bis zum Vortag).
* **Artikel** aus 92: `artikel` ist der Kassenname, `artikel_key`/`artikelnummer` nur, wo der Name
  eindeutig einem im selben Betrieb und Zeitraum **verkauften** Artikel entspricht. Wer
  `mart.artikel_nachlass_*` mit `mart.artikel_monat` verbindet, tut es über `artikel_key` und
  verliert die nicht zugeordneten Namen (`mart.rabatt_artikel_unaufgeloest`).
* **Kellner:** `kellnernummer` (60, 57) je Betrieb. 53 und 61 tragen `kellner_block`; die Nummer
  steht dort nur, wo die Monatssumme des Blocks genau einem Kellner aus 60 gleicht.
* **Zeit:** Tagesberichte über `geschaeftstag` (partitioniert, der Filter muss dort liegen),
  Monatsberichte über `monat`. Tagessichten aus 88/92 tragen dazu `zeitraum_bis` und `tage` — ein
  Abruf zählt für einen Zeitraum, wenn er ganz darin liegt.

**Ein fehlender Monat ist keine Null.** Der Backfill läuft rückwärts; wie weit er ist, sagt
`mart.betriebsbericht_ladestand` je Bericht als Satz, und der MCP-Server hängt diesen Satz an jede
Antwort auf eine der Sichten oben (`plan-skybridge.md`).

### Momentaufnahmen — nur „jetzt", kein Backfill

LINA **überschreibt** Stammdaten. Es gibt keine Preishistorie; `prices[].updated` verrät nur, wann
zuletzt geändert wurde, nicht was vorher galt. Ein Aufruf liefert immer den heutigen Stand — 100
Backfill-Posten dafür würden hundertmal dasselbe holen. Deshalb: **eine je Kalendermonat**, auf den
Monatsersten gesetzt, `--historie` überspringt sie.

| Endpunkt | Pfad | landet in |
|---|---|---|
| `analyticsFilterOptions` | `/intranet/api/analyticsFilterOptions` | `core.feinsparte`, `core.konzept` **+ `core.betrieb.lina_betrieb_id`** |
| `articleApi:franchise` | `/wawi/rezept/articleApi?franchise=1` | `core.warengruppe`, `core.artikel_warengruppe_stand` |
| `wawi:units` | `/wawi/api/units` | `core.einheit` |
| `wawi:suppliers` | `/wawi/api/suppliers` | `core.lieferant` — **Feld-Whitelist, siehe unten** |
| `wawi:items` | `/wawi/api/items?archive=0` | ~~`core.ware`, `core.ware_stand`, `core.einkaufspreis_stand`~~ — LINA-WAWI sind Demodaten (Regel 5), die Tabellen hat `0030` abgeräumt; `core.ware_stand` ist seit `0157` FoodNotifys Warenstamm |
| `wawi:orders` | `/wawi/api/orders` | `core.bestellung`, `core.bestellposten` |
| `wawi:inventory` | `/wawi/inventory/inventory` | `core.inventurtermin` |

**Was hier fehlt, ist dauerhaft weg.** Jeder Monat ohne Momentaufnahme ist eine Lücke in der
Margenbetrachtung, die sich nicht nachholen lässt.

### Was bewusst nicht geholt wird

| | Warum |
|---|---|
| ~~Betriebs-Reports (`getReport:*`, 72 Stück)~~ | ~~im Register als `aktiv: false`. Kosten 141 Aufrufe je Zeitraum statt einem.~~ **Seit `0113` geladen**, siehe „Betriebsberichte" oben. Nicht geladen bleiben 38 (in 39 enthalten), 114, 81/82, 56, 70, 64, 87, 73/74, die Artikel-Schnitte 27–49 und die neun mit 500 ohne Rumpf |
| Kassenjournal | ungeprüft, vermutlich HTML statt JSON, um Größenordnungen umfangreicher. **Fachlich seit 11.08.2026 gewollt** — der Personenbezug ist kein Ausschlussgrund mehr, siehe `entscheidungen.md`. Offen ist nur noch Format und Menge; das klärt ein lesender Aufruf. |
| Personalberichte | im Browser verifiziert gesperrt. **Rechtefrage**, kein Verzicht — steht in `offene-punkte.md` bei Concept Family. |
| ~~Storno~~ | ~~wird bei Concept Family offenbar nicht genutzt. Begründung in `entscheidungen.md`.~~ **Widerlegt (KORREKTUR 7):** der Befund „nicht genutzt" kam vom falschen Endpunkt. Bericht 39 wird seit `0115` monatlich geladen (`core.storno_artikel_monat`) |

### Was aus LINA gar nicht kommt

`manual.*` — Online-Bewertungen (YEXT, eigener Sync), OM-Einschätzung, Ursachen, Maßnahmen, und
die Auflösung mehrdeutiger Markenzuordnungen.

#### Online-Bewertungen aus Yext — seit 03.08.2026 automatisch

```
Yext Management API v2  →  core.bewertung_stand  →  mart.bewertung_verlauf  →  Metabase
   /reviews (count +        kumuliert je Betrieb,     Stand + Monatswert
   averageRating je         Monatsende und Portal
   Stichtag)                                       →  manual.online_bewertung  →  Round Table
```

| | |
|---|---|
| Importer | `bun run yext` (täglich, 3 Monate) · `bun run yext --voll` (25 Monate) |
| Zuordnung | `manual.betrieb_fremd_id` (`system = 'yext'`), gepflegt über `bun run yext:zuordnen` |
| Abdeckung | 60 von 65 unserer Yext-Entitäten; 5 ohne LINA-Gegenstück, in `VON_HAND` als offen vermerkt |
| Kennzahl | kumulierter Google-Schnitt bis Monatsende → `manual.online_bewertung.bewertung` |
| `anzahl` | Bewertungen **im** Monat (Differenz zum Vormonat), NULL wenn der Vormonat fehlt |

**Der Zugang ist nicht auf uns begrenzt.** Alle 115 Entitäten des Kontos liegen unter einer
`accountId`; 43 davon sind Standorte fremder Kunden der Family & Friends Marketing (Gimme
Gelato, Pommes Freunde, my Indigo, Soulkitchen). Gefiltert wird über
`manual.betrieb_fremd_id`, nie über Namen oder Ordner. Prüfen mit `bun run yext:pruefen`.

**Zwei Schichten, zwei Zwecke.** Die *Kennzahl* kommt aus `core.bewertung_stand`: Anzahl
und Durchschnitt je Monatsende, Yexts eigenes Aggregat, keine Einzeldaten. Zum *Lesen*
kommt seit dem 03.08.2026 `core.bewertung` dazu — einzelne Bewertungen mit Note, Text,
Autorenname und Link zur Quelle (`mart.bewertung_einzel`), weil eine Zahl zwar sagt, dass
ein Betrieb abrutscht, aber nicht woran.

~~Aus `core.bewertung` wird **nicht gerechnet**: eine gelöschte Bewertung verschwindet bei
Yext sofort aus dem Durchschnitt, unsere Kopie bliebe stehen. Wer daraus einen Schnitt
bildet, bekommt eine andere Zahl als der Round Table — und die falsche.~~

**Seit `0122` (28.09.2026) wird aus `core.bewertung` gerechnet — aber nicht die Ampel.**
`mart.bewertung_tag` zählt die Einzelbewertungen je Betrieb, deutschem Kalendertag und Portal;
daraus kommen alle Kacheln und Listen „im Monat" auf *Online-Bewertungen*, ② und ③. Die
befürchtete Drift ist nachgemessen null: Google-Stand Ende Juli 2026 über 60 Betriebe 137.110
Bewertungen und Schnitt 4,272 — in `core.bewertung_stand` wie in den Einzelbewertungen; je
Betrieb und Monat über 24 Monate ist die Anzahl in UTC-Monaten exakt gleich. Über alle Portale
gegen Yexts `publisher = 'ALLE'`: April 2026 2.008 gegen 2.010 Bewertungen (Schnitt 4,588
gegen 4,592), Mai 1.313 gegen 1.312 (4,395 gegen 4,394). Der Rest ist die Monatsgrenze —
`bewertung_tag` schneidet in deutscher Zeit, Yext in UTC. Die **Ampel** bleibt auf dem
Google-Stand aus `core.bewertung_stand` (Entscheidung Eugene, 28.09.2026).

Drei Zahlen, die man nicht nebeneinanderstellen darf, weil sie Verschiedenes zählen:

| Zahl | Quelle | Was sie ist |
|---|---|---|
| Google-Stand | `mart.bewertung_verlauf.schnitt_stand` | alle Google-Bewertungen seit Beginn, bis Monatsende — die Ampel |
| Im Monat | `mart.bewertung_tag` | nur die Bewertungen des Monats, **alle Portale**; Schnitt = `sum(sterne_summe) / sum(bewertet)` |
| Analytics-Anzahl | `mart.bewertung_note`, `mart.bewertung_antwort` | Yexts Berichtszahl — 2–3 % über den Einzelbewertungen (September 2025: 1.740 gegen 1.698) |

Der Monatsschnitt über alle Portale liegt systematisch **unter** dem Google-Stand, weil
TripAdvisor rund 0,9 Sterne strenger bewertet. Eine Differenz „Monat minus Stand" ist deshalb
nur auf einem Portal eine Aussage — die Frühwarnung `bw_bewegung` und die Tendenz in
`bw_verlauf` rechnen weiter auf Google.

#### Yext Analytics — seit 10.08.2026, ein zweiter Weg zu denselben Bewertungen

```
POST /v2/accounts/me/analytics/reports  →  core.bewertung_thema      →  mart.bewertung_thema
                                        →  core.bewertung_antwort    →  mart.bewertung_antwort
                                        →  core.bewertung_note       →  mart.bewertung_note
                                        →  core.betrieb_sichtbarkeit →  mart.betrieb_sichtbarkeit
GET  /v2/accounts/me/analytics/catalog  →  core.yext_datenstand
```

Ein **anderer Endpunkt als oben**, und der Unterschied ist die Körnung: `/reviews` liefert
Bewertungen und wir rechnen, `/analytics/reports` liefert das fertige Aggregat und wir
speichern. Ein einziger Aufruf bringt alle 60 Betriebe über alle Monate — der komplette
Block kostet **sieben Aufrufe**, gegen rund 3.300 für den Backfill der Stände.

| | |
|---|---|
| Rhythmus | im täglichen `bun run yext`, abschaltbar mit `--ohne-analytics` |
| Fenster | immer 25 Monate — ein Bericht kostet einen Aufruf, unabhängig vom Zeitraum |
| Themen | fünf, **erst ab April 2026**; davor vier handvergebene Alt-Labels |
| Grenzen der API | höchstens 10 Metriken und 10 Dimensionen je Bericht, davon eine Zeit- und eine Ortsdimension; kein `limit`, kein `sortBy` |

Auch hier gilt: **wir können diese Zahlen nicht nachrechnen** — derselbe Satz und derselbe
Grund wie bei `core.bewertung_stand`.

Drei Eigenheiten, die im Code an ihrer Stelle stehen und hier zusammengefasst sind:

- **Die Antwortnamen sind nicht die Metriknamen.** `NEW_REVIEWS` kommt als „Reviews" zurück,
  `LISTINGS_ACCURACY` als `LISTINGS_ACCURACY`, `GOOGLE_LISTINGS_IMPRESSIONS` als
  `LISTINGS_IMPRESSIONS`. `ANTWORTNAME` in `src/yext/client.ts` hält die Abbildung und
  **wirft**, wenn eine angefragte Metrik nicht unter dem erwarteten Namen ankommt — sonst
  hätte eine Umbenennung bei Yext lautlos NULL-Spalten erzeugt.
- **`LISTINGS_IMPRESSIONS` steht nicht im Katalog, wird aber angenommen** — und liefert nur
  Google (1.302.862 statt 1.968.357 im Juni 2026). Der Importer fragt deshalb ausdrücklich
  `TOTAL_LISTINGS_IMPRESSIONS`. Ebenso zwei Namen, die dasselbe zu heißen scheinen:
  `POWERLISTINGS_LIVE` ist der Bestand, `LISTINGS_LIVE` sind die Neuzugänge.
- **Nicht jede Zahl ist gleich frisch.** Bewertungs- und Antwortmetriken sind bis gestern
  vollständig, Sichtbarkeitsmetriken bis zu einer Woche älter, die Google-Suchbegriffe standen
  am 10.08.2026 seit dem 30.06. still. `core.yext_datenstand` hält das je Metrik fest, weil
  der Bericht für angefangene Zeiträume Zahlen liefert, die vollständig aussehen.

Nicht geholt werden `KEYWORD_SENTIMENT` (85 % Nullen), `REVIEW_TOPICS` (ungefilterte
n-Gramme) und `REVIEW_CONTENT` (die Texte haben wir bereits, begründet und begrenzt).
Vollständiger Befund: [`yext-analytics-inventar.md`](yext-analytics-inventar.md).

**Dazu Adressen und Koordinaten der Betriebe.** ~~Am 26.07.2026 wurden alle 489 archivierten
API-Antworten rekursiv nach Adress- und Geofeldern durchsucht — kein einziger Treffer für
Betriebe.~~ Das galt für die Berichtsendpunkte; das Stammdatenblatt der Ladenakte führt die
Anschrift doch — siehe „Betriebsadresse und Koordinate" unten (29.09.2026). `analyticsFilterOptions` liefert `{id, name}`, die Berichtsendpunkte
`{name, encId}` plus Kennzahlen. `core.betrieb.stadt` existiert im Schema und bleibt bei
allen 141 Betrieben `NULL`.

Bemerkenswert: **für Lieferanten liefert LINA sehr wohl Adressen** (`wawi:suppliers` mit
`strasse`, `plz`, `ort`). Das Konzept ist also da, es wird für Betriebe nur nicht geführt.

Deshalb `manual.betrieb_standort` (Migration `0008`) mit ausgewiesener `herkunft`. **Nicht
aus dem Betriebsnamen ableiten** — „Aposto Aalen GmbH" trägt die Stadt, „Alter Kranen GmbH"
nicht, und fünf Betriebe heißen nach derselben Stadt, ohne dieselbe zu sein. Ein Betrieb an
der falschen Stelle auf einer Karte wird nicht hinterfragt, ein fehlender schon.

---

## Die Schlüssel

**Das hier ist der Abschnitt, der schon einmal 7.860 Zeilen gekostet hat.** LINA benutzt für
dieselbe Sache je nach Endpunkt verschiedene Schlüssel, und keiner davon ist überall vorhanden.

### Betrieb — zwei Identitäten, eine Brücke

| Schlüssel | Wo er vorkommt | Wo nicht |
|---|---|---|
| `encId` (40 Hex-Zeichen) | **alle** Berichte; zugleich der `storeId`-Parameter der Betriebs-Reports | `getKennzahlen`, `analyticsFilterOptions` |
| numerische LINA-ID | `getKennzahlen` (`children[].key`), `analyticsFilterOptions.betriebe[].id` | alle Berichte |

Die beiden treffen sich **nirgends in einer einzigen Antwort**. Verbunden werden sie über den
**Namen**, und zwar genau einmal, beim Laden von `analyticsFilterOptions`:

```
Bericht  ──encId──▶  core.betrieb.enc_id
                              │
                     Name (141 von 141 eindeutig, nachgemessen)
                              │
analyticsFilterOptions ──id──▶ core.betrieb.lina_betrieb_id
                              │
getKennzahlen ────────key─────┘
```

Daraus folgt die Reihenfolge im Import: **erst ein Tagesbericht** (legt die Betriebe an), **dann
`analyticsFilterOptions`** (heftet die ID an), **dann `getKennzahlen`**. Kodiert in
`einreihPrioritaet()`, siehe `importer.md`.

**Im eigenen Schema wird ausschließlich über `betrieb_key` gejoint.** `enc_id` und
`lina_betrieb_id` sind Außengrenzen-Schlüssel und haben in einer Auswertung nichts verloren.

### Marke — die Zuordnung steckt nur in `getKennzahlen`

`analyticsFilterOptions.gruppen` kennt die 14 Marken (`{id, name}`), aber nicht, wer dazugehört.
Das steht ausschließlich in `getKennzahlen`, das dreistufig ausliefert:

```
groups[].key = 'group_4'   ──▶  core.konzept.lina_gruppen_id = 4
  └─ children[].key = 4210 ──▶  core.betrieb.lina_betrieb_id = 4210
       └─ children[]         die eigentlichen Kennzahlen
```

**Verbunden wird über Zahlen, nicht über Namen.** Die 4 in `group_4` ist dieselbe `id`, die
`analyticsFilterOptions` meldet — am 26.07.2026 für alle 14 Gruppen gegengeprüft. Passt das Muster
`group_<zahl>` nicht, wird die Gruppe übersprungen statt geraten: eine falsche Markenzuordnung
fährt in jeder Auswertung mit, ohne sich zu zeigen.

Die Zuordnung wird bei jedem Lauf **ersetzt**, nicht ergänzt. LINA ist die Quelle; wird ein Betrieb
umgehängt, soll das ankommen und nicht als zweite Zuordnung danebenstehen — sonst gilt er in
`mart.konzept_zuordnung` als „mehrdeutig" und fällt aus jedem Markenschnitt heraus. Betriebe, die
in der Antwort gar nicht vorkommen, bleiben unangetastet.

Gemessen: **131 Zuordnungen auf 131 Betriebe, keiner in mehreren Gruppen.** Die verbleibenden 10
der 141 sind die Einheiten ohne BWA-Zuordnung; sie erscheinen als „LINA kennt kein Konzept".

> **Der Betriebsname ist NICHT eindeutig.** In `getKennzahlen` liefert die *Gruppe* die Marke, das
> *Kind* nur die Stadt — unter der Gruppe „Enchilada" heißt der Betrieb schlicht „Karlsruhe". Der
> Name erscheint fünfmal. Das sind fünf Restaurants in einer Stadt, nicht ein Restaurant in fünf
> Marken; gegengeprüft am Juniumsatz, der auf den Cent zur Excel-Zeile „Enchilada Karlsruhe" passt.
> Die Namensbrücke oben ist trotzdem tragfähig, weil sie auf den **vollen** Namen aus
> `analyticsFilterOptions` geht, nicht auf den verkürzten aus `getKennzahlen`.

### Artikel und Ware — zwei verschiedene Dinge

| | ist | Schlüssel von LINA | Tabelle |
|---|---|---|---|
| **Artikel** | was **verkauft** wird (6.451) | `artnr` | `core.artikel.artikelnummer` |
| **Ware** | was **eingekauft** wird (898) | `id` | `core.ware.lina_id` |

**`articleApi` verknüpft über `artnr`, nicht über `id`.** Am 25.07.2026 gemessen: `artnr` trifft
die Artikelnummern des Verkaufsberichts, `id` trifft **keine einzige**. Der teuerste denkbare
Fehler an dieser Stelle — es gibt einen eigenen Test dagegen.

Zwischen Artikel und Ware gibt es **keine** Verbindung in den Daten. Die Brücke wäre die Rezeptur;
statt sie aufzulösen, benutzen wir LINAs fertigen `fixed_we` je Artikel.

> **Seit `0132` (15.10.2026)** sind die Rezepturen aus FoodNotify da — Rezept → Zutat → Ware über
> die Lieferanten-Artikelnummer (Abschnitt „FoodNotify: Rezepturen" unten). Die Brücke **Kassenartikel
> → Rezept** ~~fehlt weiter (`core.pos_artikel` leer)~~ wird seit `0155` (19.11.2026) geladen, vorerst nur
> für Wilma Wunder (Abschnitt „FoodNotify: Kassenartikel → Rezept" unten); `fixed_we` bleibt unberührt.
> Erreichbar ist die Zuordnung seit 01.08.2026 mit der Sitzung und seit 18.11.2026 auch mit dem Scope-Token
> (`/api/pos/mapping/{connectionId}/articles`: `plu`, `recipeId`, `isIgnored`) — ~~die Tabelle ist leer, weil sie nie
> gebaut wurde, nicht weil der Zugang fehlt~~.

### Die Stände — über Zeiträume, nie über Monatsgleichheit

`core.artikel_stand` und `core.artikel_warengruppe_stand` bekommen **nur bei Änderung** eine Zeile.
Ein Join über `stand.monat = date_trunc('month', tag)` findet deshalb für die meisten Monate
nichts — und liefert `NULL`, was wie „kein Ansatz hinterlegt" aussieht statt wie „falsch
verknüpft".

Richtig sind die Zeitraumsichten:

```sql
JOIN core.artikel_stand_zeitraum z
  ON z.artikel_key = av.artikel_key
 AND av.geschaeftstag >= z.gilt_ab
 AND (z.gilt_bis IS NULL OR av.geschaeftstag < z.gilt_bis)
```

Ein bewusster Unterschied zwischen den beiden Sichten:

| | rückwirkend gültig? | Warum |
|---|---|---|
| `artikel_stand_zeitraum` (Wareneinsatzansatz) | **nein** | Ein Preis von heute auf 2023 angewandt ist eine konkret falsche Zahl. |
| `artikel_warengruppe_zeitraum` (Einordnung) | **ja**, bis `-infinity` | Die Momentaufnahme läuft nur vorwärts; ohne Rückgriff hätte die gesamte Historie keine Warengruppe. Eine Einordnung ändert sich selten, die älteste bekannte ist die beste Schätzung. Ausgewiesen als `mart.artikelverkauf.warengruppe_geschaetzt`. |

### Aktion — der Spaltenkopf einer Kreuztabelle

`getAktionsbericht` ist als einziger Bericht **nicht zeilenweise, sondern als Kreuztabelle**
aufgebaut: Betriebe in den Zeilen, Aktionen in den Spalten.

```json
{"timeframe":"21.07.2026", "brutto":false,
 "aktionen":[{"id":8,"name":"Mexican Summer","dateFrom":1780264800,"dateTo":1785448800}],
 "rows":[{"name":"…","encId":"…","cells":{"4":null,"12":{"revenue":798.15,"percent":8.73}}}]}
```

Der **Schlüssel einer Zelle ist die `id` aus `aktionen`** — ohne die Liste im Kopf der Antwort
ist `cells` unlesbar. Deshalb wird die Dimension bei jedem Posten mitgeschrieben, auch wenn
keine einzige Zelle gefüllt ist. Die Liste ändert sich dabei: Aktion 12 kam erst später dazu.

Drei Punkte, die man leicht falsch macht:

- **Der Wert einer Zelle ist ein Objekt, keine Zahl.** Das wurde hier schon einmal falsch
  angenommen — gebaut gegen den einzigen Tag im Bestand, an dem alle 423 Zellen auf `null`
  standen. Aus einer leeren Antwort lässt sich die Struktur der gefüllten nicht ablesen.
  `Number({…})` ist `NaN`, also hätte die Transformation für jeden gefüllten Tag null Zeilen
  geschrieben und dabei `ok` gemeldet. Siehe `fehlerkatalog.md`.
- **`percent` wird übernommen, nicht nachgerechnet.** Es ist der Anteil am **Netto-Tagesumsatz**
  des Betriebs; über alle 946 gefüllten Zellen gegen `core.umsatzbericht_tag` geprüft:
  0 Abweichungen. Für den Monatsanteil rechnet `mart.aktionsumsatz_monat` selbst — den gibt
  LINA nicht her.
- **Leere Zellen werden verworfen.** Über 27 Tage gemessen: 15.510 Zellen, davon 946 gefüllt.
  Der Preis ist derselbe wie beim Artikelverkauf: eine fehlende Zeile heißt „keine Aktion an
  diesem Tag" **und** „Tag nicht geholt". Welcher Fall vorliegt, beantwortet `sync.warteschlange`.
- **Netto oder brutto entscheidet `brutto` in der Antwort**, nicht unser Anfrageparameter.
  Wir fragen zwar immer mit `brutto=0`, aber wer sich auf die eigene Anfrage verlässt statt
  auf die Antwort, beschriftet irgendwann Bruttowerte als netto — und das sieht man einer
  Zahl nicht an.

`gueltig_von`/`gueltig_bis` kommen aus `dateFrom`/`dateTo` als Unix-Sekunden und sind
meistens `NULL`: zwei der drei bekannten Aktionen laufen unbefristet. Die *tatsächliche*
Laufzeit steht daneben in `mart.aktion.erster_umsatztag`/`letzter_umsatztag`.

### Buchungsstand — was „keine BWA" jeweils bedeutet

`core.bwa_buchungsstand` hält je Betrieb den jüngsten Monat, für den je eine BWA gebucht war.
Ein **Höchststand**: er sinkt nie. Geschrieben nach jedem `getKennzahlen`-Posten.

Nötig ist er, weil „keine BWA für Juni" drei verschiedene Dinge heißen kann (gemessen am
26.07.2026, 141 Betriebe):

| Zustand | Betriebe | heißt |
|---|---|---|
| `letzter_monat` gesetzt | 69 | hat schon einmal geliefert |
| `letzter_monat IS NULL` | 62 | kam in `getKennzahlen` vor, nie etwas gebucht |
| keine Zeile | 10 | kam in **keiner** `getKennzahlen`-Antwort vor |

Ohne diese Unterscheidung schlägt jede Plausibilitätsprüfung jeden Monatsanfang grundlos an
— eine Null-Quote über 70 % ist hier der Normalzustand. Auswertung: `mart.bwa_rueckstand`.

**„Gebucht" heißt `wert_absolut IS NOT NULL AND <> 0`**, wortgleich mit
`mart.round_table_basis`. Zwei Definitionen wären zwei Wahrheiten.

### Die übrigen Fremdschlüssel

Alle Stammdatentabellen tragen `lina_id` als Außengrenzen-Schlüssel und einen eigenen
`*_key` als Primärschlüssel. **Die Verweise zwischen ihnen sind absichtlich `NULLABLE`:**
Einheiten, Lieferanten und Waren kommen als getrennte Posten in beliebiger Reihenfolge an. Wer
zuerst da ist, wird ohne Verweis gespeichert; die nächste Momentaufnahme hat alles beisammen. Ein
Satz ohne Verweis ist besser als ein gescheiterter Posten, der 20 Minuten später erneut gegen LINA
läuft.

---

## Zwei Zeitbegriffe, die nicht vermischt werden dürfen

| | Typ | Bedeutung |
|---|---|---|
| **Zeitpunkt** | `timestamptz`, intern UTC | `abgerufen_am`, LINAs `from`/`to` als Unix-Epoch. Ein echter Moment. |
| **Geschäftsdatum** | `date`, ohne Zeitzone | `geschaeftstag`, `monat`, LINAs `DD.MM.YYYY`-Parameter. Ein zeitzonenloses Etikett für einen Berliner Abrechnungszeitraum. |

„1. Juni" im Round Table nach UTC umzurechnen wäre ein Kategorienfehler — der Wert hat keine
Uhrzeit.

**Der Geschäftstag läuft 08:00 bis 07:59 des Folgetags.** Belegt durch das `hours`-Array des
Zeitzonenberichts (`8,9,…,23,0,…,7`). ~~Die Stunden 0–7 gehören fachlich zum **Vortag**;
`core.zeitzonenbericht_stunde.geschaeftstag` ist bereits umgerechnet.~~ **Die Antwort für den Tag D
ist der Geschäftstag D:** ihre Stunden 0–7 sind der Morgen von D+1 und stehen auf D, an seinem Ende.
Bis 26.10.2026 zog der Lader sie ein zweites Mal auf D−1 — die Nacht stand einen Tag zu früh
(`0138`, `fehlerkatalog.md`). Nachgemessen: die 24 Stunden eines Tages treffen den Umsatzbericht auf
5 Cent, an 16.309 von 16.309 Betrieb-Tagen 2026. Nach `stunde` zu sortieren ergibt keinen zeitlichen
Verlauf; `(stunde + 16) % 24` tut es.

`Europe/Berlin` steht an genau **zwei** Stellen: `core.geschaefts_zeitzone()` und
`src/lib/time.ts`. Die Umgebungszeitzone ist bewusst nicht tragend. `core.pruefe_lina_epoch()`
prüft laufend, ob LINA noch in Berliner Zeit rechnet, und schreibt Abweichungen nach
`sync.schema_abweichung`.

---

## Was die Zahlen nicht sagen

Vier Eigenheiten, die jede Auswertung betreffen — alle nachgemessen, nicht vermutet.

**Die letzten fünf bis sechs Tage sind unvollständig.** LINAs Konzernberichte füllen sich
nachträglich. Am 26.07.2026: die letzten vier Tage komplett leer, der fünfte zu einem Sechstel.
Deshalb holt der tägliche Lauf ein Fenster von zehn Tagen. Messreihe in `importer.md`.

**Die BWA hinkt ein bis zwei Monate nach** und wird **rückwirkend korrigiert**. Deshalb ist
`core.kennzahlen_monat` append-only mit `abgerufen_am` im Schlüssel, und deshalb weist jede
Round-Table-Zeile mit `bwa_monat` aus, aus welchem Monat ihre Personal- und Wareneinsatzwerte
stammen. Der Buchungsstand ist **je Betrieb verschieden**: am 25.07.2026 waren für Juni erst 22
von 131 Betrieben gebucht, für Mai 59.

**Ungebuchte Monate liefert LINA als `0,00`, nicht als `NULL`.** Wer nur auf `IS NOT NULL` filtert,
holt sie sich als „jüngsten Stand" zurück — und 0 % Personalkosten ist grün.

**Der POS-Artikelumsatz ist NICHT das BWA-Umsatzkonto.** Die beiden weichen systematisch ab. Wer
sie vergleicht, liest vorher den Kommentar an `mart.deckungsbeitrag_warengruppe`.

**Und `fixer_we` ist dafür ein Musterfall:** LINA liefert dort `0.0000` statt `NULL`, weshalb
ein Filter auf `IS NOT NULL` in `mart.pruefung_wareneinsatz` jahrelang 100 % Abdeckung
behauptete, wo 48 % der Betriebsmonate gar keinen Ansatz hatten. Die Sicht ist seit Migration
`0029` stillgelegt — siehe `fehlerkatalog.md`. Es ist derselbe Fehler wie zwei Absätze weiter
oben bei den Personalkosten, nur an anderer Stelle.

---

## Die Lieferanten-Whitelist — was sie ist und was sie nicht ist

`/wawi/api/suppliers` liefert 28 Felder für 540 Geschäftspartner. Übernommen werden **fünf**:
`lina_id`, `name`, `aktiv`, `mindestbestellwert`, `liefertage`.

Nicht gespeichert: `ustid`, `hrb`, `kreditor`, `gegenkonto*`, `tel`, `Fax`, `email`,
`ort`, `strasse`, `hnr`, `plz`, `kdnr`, `partner`, `netz`, `re_def`, `id_general`, `api`,
`einzelp`, `dh_supplier_id`.

**Der Grund ist seit dem 11.08.2026 ein anderer als früher.** Diese Whitelist hieß einmal
„Datenminimierung" und stand für den Grundsatz, personenbezogene Daten gar nicht erst zu holen.
Der Grundsatz ist aufgehoben (siehe `entscheidungen.md`, *Personenbezogene Daten: die Sperre
fällt*). Geblieben ist ein schlichterer Maßstab: **Steuer- und Bankdaten von Geschäftspartnern
beantworten keine der Kennzahlen aus der Round-Table-Map.** Sie bleiben deshalb draußen — nicht
aus Prinzip, sondern mangels Zweck. Braucht eine Kennzahl eines dieser Felder, wird die Whitelist
erweitert; das ist ab jetzt eine fachliche Entscheidung, keine grundsätzliche.

Die Transformation hat eine **explizite Whitelist**, und ein Test weist die Abwesenheit dieser
Spalten in der Datenbank nach. Wer eine Spalte ergänzt, ergänzt beides.

**Anders liegt der Fall bei `getStoreData`:** die Antwort enthält `db_name`, `db_user` und
`db_pass` im Klartext sowie IBAN, BIC und Steuernummer. Das sind **Zugangsdaten**, keine
Analysedaten — sie fallen unter Regel 2 in `AGENTS.md` und bleiben ausgeschlossen. Diese
Ausnahme hat mit der aufgehobenen Regel nichts zu tun und gilt unverändert weiter.

---

## FoodNotify: Inventuren

Diese Datei ist bisher LINA-lastig geschrieben — der ganze FoodNotify-Importer
(`src/foodnotify/`, seit Migration `0030`) fehlt hier noch als eigenes
Kapitel. Der vollständige Ablauf steht bislang nur in
`docs/plan-foodnotify.md`. Dieser Abschnitt deckt nur die **Inventuren**
(B1, Stufe 4, Migration `0044`) ab, den zuletzt gebauten Teil.

```
FoodNotify (my.foodnotify.com)  →  raw.api_antwort  →  core.inventur(position)
   /api/erp/stocktakings            (quelle='foodnotify')   je Kostenstelle
   /api/erp/stocktakings/{uuid}/items
```

**Woher:** `GET /api/erp/stocktakings?erpIds[]=…` (ein Aufruf für alle
Kostenstellen einer Marke), `GET /api/erp/stocktakings/{uuid}/items` für die
Zählung je Inventur. Landet in `core.inventur` (Kopf) und
`core.inventurposition` (Sollbestand, gezählte Menge, Preis je
Basiseinheit).

**Was die Zahl kann:** `(soll_menge - gezaehlt_menge) * preis_je_basiseinheit`
je Position ist der bewertbare Schwund — anders als der theoretische
Wareneinsatz aus Rezepturen (`docs/entscheidungen.md`, „0.2") eine direkt
gezählte, keine gerechnete Größe.

**Was die Zahl NICHT sagt — die Abdeckung ist extrem ungleich.** Gemessen
27.07.–01.08.2026 (`docs/foodnotify-api-inventar.md` §8b):

| Marke | Inventuren | davon signiert |
|---|---|---|
| **Wilma Wunder** | **275** | **154** |
| Enchilada | ~70 | ungeprüft |
| Aposto | 19 | 14 |
| Deutsche Konzepte | 9 | 5 **storniert** |

**Eine inventurgestützte Schwundrechnung ist praktisch nur bei Wilma Wunder
belastbar.** Bei Aposto und Deutsche Konzepte ist die Stückzahl zu klein für
eine Auswertung, und bei Deutsche Konzepte ist über die Hälfte der wenigen
Inventuren storniert — `status = 'canceled'` zählt fachlich nicht als
Zählung und gehört vor jeder Summierung herausgefiltert (dieselbe Lehre wie
bei den Bestellstornos, `0043`).

**Und eine offene Prüfung:** die Hülle von `/api/erp/stocktakings` ist nicht
gemessen, nur aus dem Pfadmuster `/api/erp/*` abgeleitet — siehe den
`hinweis` an `fn:inventuren` in `src/foodnotify/endpunkte.ts` und
`docs/importer.md`. Vor jeder Aussage aus den ersten echten Zahlen prüfen,
ob die Zeilenzahl plausibel ist (siehe `mart.backfill_fortschritt` und
`sync.schema_abweichung`).

---

## Wo man nachsieht, ob die Herkunft noch stimmt

```sql
SELECT * FROM mart.pruefung_uebersicht;      -- rechnet LINAs Aggregate gegen die feinere Ebene
SELECT * FROM mart.betrieb_ohne_lina_id;     -- Betriebe ohne BWA-Brücke, Erwartung: leer
SELECT * FROM sync.schema_abweichung WHERE quittiert_am IS NULL;
SELECT * FROM mart.backfill_fortschritt;     -- welcher Zeitraum ist je Endpunkt abgedeckt
```

Die Prüfsichten kosten **keinen einzigen zusätzlichen LINA-Aufruf** — sie rechnen aus Daten, die
ohnehin da sind. Grundsatz: nichts korrigieren, nur sichtbar machen. Wer automatisch „korrigiert",
verschiebt den Fehler nur dorthin, wo ihn keiner sucht.

---

## Nachtrag 11.08.2026 — drei Felder anders gedeutet, vier neue `manual`-Quellen

### `core.personalkosten`: was die acht Zahlenspalten wirklich sind

| Spalte | Bedeutung | verlässlich? |
|---|---|---|
| `eff_service` | Gesamtumsatz ÷ Servicestunden | ✅ täglich |
| `eff_bar` | **Getränke**umsatz ÷ Barstunden | ✅ täglich |
| `eff_kueche` | **Speisen**umsatz ÷ Küchenstunden | ✅ täglich |
| `eff_gesamt` | Gesamtumsatz ÷ Summe aller drei | ✅ täglich |
| `pek_*` | Personalkosten **seit Monatsanfang** ÷ Umsatz **des Tages** | ❌ als Quote unbrauchbar |
| `persoog_bwa` | Personalkostenquote ohne GF aus der BWA | ✅ monatlich konstant |

**Die Bereichszuordnung ist nachgerechnet, nicht angenommen** — welcher Umsatz im Zähler
steht, unterscheidet sich je Bereich, und nur diese Kombination schließt als Identität
(Median 0,99995 über 16.110 Betriebstage). Wer für alle drei den Gesamtumsatz einsetzt,
bekommt Stunden, die sich zu 153 % der Gesamtstunden addieren, ohne dass etwas auffällt.

Arbeitsstunden entstehen also so:

```sql
-- Stunden je Betrieb und Tag. mart.umsatz_tag, NICHT core.umsatzbericht_tag (siehe unten).
SELECT u.betrieb_key, u.geschaeftstag, u.umsatz_netto / p.eff_gesamt AS stunden
  FROM mart.umsatz_tag u
  JOIN core.personalkosten p ON p.betrieb_key = u.betrieb_key AND p.zeitraum_von = u.geschaeftstag
 WHERE p.eff_gesamt > 0;
```

Abdeckung: 48 der 62 Betriebe mit Umsatz haben an ≥95 % ihrer Umsatztage einen Wert,
konzernweit rund 87 %. Zehn Betriebe haben gar keinen. **Das ist echte Abdeckung, nicht wie
`fixer_we` mit Nullen getarnt** — geprüft.

### `core.personalkosten_monat`: derselbe Bericht über einen Monat (seit `0129`, 29.09.2026)

Über einen ganzen Kalendermonat abgerufen sind `pek_*` **Quoten in Prozent** — mit denselben
Nennern wie die Effektivität: Service gegen den Gesamtumsatz, Küche gegen Speisen, Bar gegen
Getränke, gesamt gegen den Gesamtumsatz. Beleg bisher nur der archivierte Payload: mit diesen
Nennern ergeben sich gleiche Stundensätze je Bereich (18,8 / 22,8 / 19,4 €/h), und
`pekGesamt` liegt neben `persoogBwa` (38,10 gegen 38,27). Gegenprobe nach der ersten Nacht:
`offene-punkte.md`.

Eigene Tabelle, damit keine Tagesauswertung auf `core.personalkosten` eine Monatszeile
mitzählt. Eingereiht werden die drei zuletzt abgeschlossenen Monate jede Nacht (Lohn schließt
spät ab) und ältere bis 25 Monate zurück einmal (`linaNachfuellen()`).

Gelesen wird sie über **`mart.personal_bereich_monat`**: Quote, Euro (Quote × eigener Nenner
aus `core.umsatzbericht_tag`, Hauptsparten 10001/10002) und Stunden (Nenner ÷ Effektivität)
je Bereich. Die Euro der drei Bereiche ergeben **nicht** die Gesamtkosten — der Rest ist
Personal außerhalb von Service, Küche und Bar. Das ist die Kasse, nicht die BWA; die Ampel
„Personal o. GF" hängt weiter an der BWA.

### Rendite: `mart.rendite_monat` (seit `0129`)

EBIT ÷ Umsatz aus `getKennzahlen` (`mart.kennzahlen_aktuell`), je Monat und kumuliert ab
Januar. Aus `getKennzahlen` und nicht aus der BWA-Langzeitreihe der Ladenakte, weil der Round
Table seinen BWA-Monat aus derselben Quelle nimmt. Nachgemessen am 29.09.2026 (Januar bis Juli
2026, 434 Betriebsmonate): Umsatz in 413 identisch, EBIT im Median 8 € auseinander. Monate mit
Umsatz 0 zählen nicht — `getKennzahlen` führt ungebuchte Monate mit Nullen.

### `core.umsatzbericht_tag` hat drei Zeilen je Tag, nicht eine

Je Betrieb und Geschäftstag stehen dort: die **Gesamtzeile** (`hauptsparte_key IS NULL`) und
je eine Zeile für Speisen und Getränke. Ein `sum(umsatz_netto)` über die Tabelle addiert den
Tag zu sich selbst.

**Für Umsatzsummen immer `mart.umsatz_tag`** — die Sicht filtert `hauptsparte_key IS NULL AND
verkaufsstelle_key IS NULL` und ist genau dafür da.

Und: **Speisen + Getränke ergeben nicht den Gesamtumsatz.** 2026 fehlen 29,8 %, weil 4.088
Artikel keiner Warengruppe zugeordnet sind — fast alles davon Deutsche Konzepte (78,2 % ihres
Umsatzes) und Besitos (99,9 %).

### `core.zeitzonenbericht_stunde` ist vollständiger als der Zonenbericht

10.618.992 Zeilen, **alle 24 Stunden besetzt**, 31.12.2017 bis 07.08.2026, alle 141 Betriebe.
Daraus lässt sich jedes Zeitfenster frei schneiden (`mart.umsatz_zeitfenster`, Migration
`0052`); die Summe trifft den Tag auf 100,00 % von 30.597 Betriebstagen exakt.

**Nicht gegen `core.zeitzonenbericht_zone` rechnen:** LINAs Zonen brechen bei 11:30 und
17:30. Eigener Schnitt 11–14 liegt 8,4 % über LINAs Mittagszeit, 12–14 liegt 8,4 % darunter.

**Seit `0137` (23.10.2026) gibt es die Spartenkreuzung: Stunde × Hauptsparte.** Anlass war eine
Fachbereichsfrage nach dem Abendgeschäft (18–20 Uhr, ab 20 Uhr) getrennt nach Speisen und Getränken;
Bericht 76 konnte sie nicht beantworten, weil seine Zonen je Betrieb verschieden und bei sechs
Wilma-Betrieben gar nicht eingerichtet sind (`befunde-datenlage.md`). Der Stundenbericht kennt den
Parameter `hauptsparten` (Messfrage `d5`, `lina-api-inventar.md`); `core.zeitzonenbericht_stunde_sparte`
trägt ihn als eigene Tabelle, gelesen über `mart.umsatz_stunde_sparte` und
`mart.umsatz_zeitfenster_sparte`.

* **Speisen + Getränke ist weniger als die Gesamtzeile.** Es sind nur diese beiden von zehn Sparten
  geholt; Gutscheine, Pfand, Trinkgeld und Sonstiges fehlen.
* **Nie mit `core.zeitzonenbericht_stunde` (bzw. `mart.umsatz_stunde`, `mart.umsatz_zeitfenster`)
  addieren.** Dort steht derselbe Umsatz noch einmal ohne Sparte. Anteile als Verhältnis rechnen.
* **Ein mehrtägiger Zeitraum liefert im Stundenbericht den Durchschnitt je offenem Tag**, keine
  Summe. Der Sync holt tagweise und ist davon nicht betroffen; wer von Hand eine Woche abruft und
  gegen die Tabelle hält, sieht ein Siebtel.
* **Die Historie läuft nach, sie ist nicht da.** Stand 23.10.2026 fängt der Nachtlauf an, neueste
  Tage zuerst; ein Tag ohne Spartenzeile ist bis dahin „nicht geladen", nicht null. Der Ladestand
  steht in `mart.umsatz_stunde_sparte_pruefung` (`befund`), und der Befund `ok` heißt zugleich: die
  Stundensumme trifft den Spartenwert des Umsatzberichts auf fünf Cent.

### Vier neue Quellen im `manual`-Schema (Migrationen 0051 / 0052)

| Tabelle | Herkunft | Stand |
|---|---|---|
| `manual.plz_bundesland` | `api.zippopotam.us`, 44 PLZ einzeln aufgelöst, Koordinaten als Gegenprobe | 11.08.2026 |
| `manual.feiertag` | `openholidaysapi.org`, ab 2020, alle 16 Länder | 20.08.2026 |
| `manual.schulferien` | `openholidaysapi.org`, ab 2017, alle 16 Länder | 20.08.2026 |
| `manual.marktindex` | Eurostat `sts_setu_m`, NACE I56, Quelldaten Destatis | 11.08.2026 |

**Warum zwei Feiertagsquellen:** `openholidaysapi.org` reicht bei den gesetzlichen Feiertagen
nicht vor 2020 zurück, unsere Historie beginnt 2018. Die Spalte `quelle` hält den Bruch je
Zeile fest.

**Warum nicht Genesis:** Der Destatis-REST-Dienst verlangt seit dem Wegfall des Gastzugangs
eine Registrierung und liefert ohne Anmeldung HTML statt Daten (geprüft 11.08.2026). Eurostat
verteilt dieselbe Reihe offen. Begründung in [`entscheidungen.md`](entscheidungen.md).

---

## Nachtrag 13.08.2026 — ein neuer Endpunkt und eine neue Freigabe

### `la:belegzahl` — derselbe Pfad wie die Belegliste, andere Frage

| | |
|---|---|
| Pfad | `/intranet/ladenakte/beleglist?admin=1&storeId=<tok>&typeId=<n>&start=0&length=1` |
| Antwort | DataTables `{data, recordsTotal, recordsFiltered}` — eine Zeile, die verworfen wird |
| schreibt | `core.belegarchiv_bestand` mit `quelle='zaehlung'`, sonst nichts |
| Takt | täglich, je Betrieb und Belegart (131 × 14 = 1.834) |

Gebraucht wird nur `recordsTotal`. Fehlt es, **wirft** der Lader: als 0 gelesen hieße es
„Ordner leer", und der Abgleich holte diesen Ordner nie wieder — genau die Sorte stiller
Fehler, gegen die dieser Endpunkt gebaut ist.

`la:belegliste` ist unverändert und bleibt die einzige Quelle für `core.buchungsbeleg`. Die
Zählung entscheidet nur, **ob** sie läuft.

### Welche Zahl in `core.belegarchiv_bestand` woher kommt

Ab dem 13.08.2026 stehen dort zwei Sorten Zeilen nebeneinander. Wer `records_total` liest,
muss `quelle` mitlesen:

* `quelle='zaehlung'` — täglich, nur die Zahl. Der aktuellste Stand.
* `quelle='abzug'` — nur bei Abweichung, und dabei sind auch die Belege selbst geschrieben
  worden. Der Zeitpunkt, an dem `core.buchungsbeleg` zuletzt stimmte.

`mart.belegarchiv_fehlend` und `mart.belegarchiv_pruefung` nehmen weiterhin die jeweils
jüngste Zeile je Paar, gleich welcher Quelle. Das ist richtig so: die frischeste Zahl ist die
aussagekräftigste. Wer wissen will, wann zuletzt wirklich geholt wurde, nimmt
`mart.belegarchiv_zulauf.zuletzt_abgezogen`.

### `core.belegart.inhalt_holen` — was gezählt und was geholt wird

Alle 14 FiBu-Ordner werden **gezählt**. Geholt werden die acht, die die Erhebung vom
11.08.2026 erfasst hat (`1, 2, 3, 5, 3970, 3974, 3975, 3977`). Für die sechs übrigen — 16
sonstige Dokumente, 3968 sonstige Auswertungen, 3969 USt-Voranmeldungen, 3971 Mahnungen,
3972 Steuerunterlagen, 3976 OPOS-Listen — ist die Entscheidung offen
(`docs/plan-datenvollstaendigkeit.md`, Abschnitt 4 Punkt 3). Was dort liegt, beantwortet ab
dem ersten Lauf `mart.belegarchiv_zulauf` mit dem Zustand `gezaehlt, nicht freigegeben`.

**Die 593.314 aus AGENTS.md bleiben damit eine Untergrenze** — aber ab jetzt eine, deren
Abstand zur Wahrheit messbar ist statt geschätzt.

## Wetter — Bright Sky auf DWD-Messdaten (seit 20.08.2026)

Die vierte externe Quelle neben LINA, FoodNotify und Yext. `api.brightsky.dev`,
**kein Schlüssel, keine Anmeldung**, keine Registrierung.

**Lizenz, und sie ist der Grund für die Wahl.** Bright Sky liefert Messdaten
des Deutschen Wetterdienstes; DWD-Daten stehen unter **GeoNutzV** und sind auch
gewerblich frei — mit Namensnennung. Die steht in `src/wetter/quelle.ts`
(`HERKUNFT`) und gehört in die Kartenbeschreibung des Wetter-Reiters.
Open-Meteo wäre bequemer gewesen, sein kostenloser Zugang ist aber ausdrücklich
auf nicht-gewerbliche Nutzung beschränkt (`entscheidungen.md`, E1).

**Wie die Tabellen zusammenfinden.** Nicht über eine Orts-ID, sondern über die
**auf zwei Nachkommastellen gerundete Koordinate** aus
`manual.betrieb_standort` — rund 1,1 km und damit weit unter dem
Stationsabstand. 48 Gitterpunkte für 60 Betriebe (20.08.2026). Ein
nachgetragener Standort bringt seinen Gitterpunkt ohne Codeeingriff mit.

```
manual.betrieb_standort.breitengrad/laengengrad
  → round(…, 2) → mart.wetter_ort
  → manual.wetter_stunde (breite, laenge, zeitpunkt)
  → mart.wetter_tag → mart.betrieb_wetter_tag → mart.vergleichstag
```

**Zeitbehandlung, und hier liegt die Falle.** `zeitpunkt` ist `timestamptz` und
damit UTC-verankert, **nicht Ortszeit**: in der Nacht zur Winterzeit gibt es
02:00 Ortszeit zweimal, und ein Schlüssel auf der Ortszeit kollidiert dort. Der
Geschäftstag wird beim Lesen über `core.geschaeftstag()` abgeleitet — und
**der beginnt um 08:00 Berliner Zeit**, nicht um Mitternacht. Wer naiv auf den
Kalendertag verdichtet, verschiebt das Wetter um acht Stunden gegen den Umsatz.

**Zwei Eigenheiten der Schnittstelle, am 20.08.2026 nachgemessen:**

| | |
|---|---|
| `last_date` | liefert nur die Stunde **00:00** dieses Tages. Ein Aufruf über 2025-01-01…2025-12-31 bringt **8.737 statt 8.760** Werte — die letzten 23 Stunden fehlen. `hole()` setzt deshalb intern den Folgetag ein; sonst fehlte in jedem Jahr der Silvesterabend |
| `sunshine` | in **5,4 %** der Stunden `NULL`. Bleibt `NULL` und wird nicht zu 0 — eine Messlücke ist keine Bewölkung. Der Sonnenanteil rechnet gegen die *belegten* Stunden |

**Feldabdeckung** über 8.737 Stunden eines Jahres: Temperatur, Niederschlag,
Bewölkung, Wind und Zustand zu 100 %, Sonnenschein zu 94,6 %. Ein Aufruf
liefert ein volles Jahr in 5,1 MB.

**Was die Zahlen nicht sagen.** Die nächste Station lag im Test 5,2 km entfernt;
Bright Sky fällt je *Feld* auf weiter entfernte Stationen zurück, wenn die
nächste es nicht misst. `distanz_m` steht deshalb in jeder Zeile — eine Messung
aus 25 km ist etwas anderes als eine aus 3 km. Und: **81 Betriebe haben keine
Koordinate und bekommen bauartbedingt kein Wetter** (`mart.kalender_fehlend`).


## Bounti — Schulung, Personalstand und Audits (seit 24.08.2026)

Die **fünfte** externe Quelle nach LINA, FoodNotify, Yext und Bright Sky. Sie beantwortet den
Bericht **„E-Learning erfolgreiche Kurse"** aus `examples/Umsetzung Berichte (1).xlsx`.

**Nicht** die „Fluktuationsraten“ aus derselben Liste: die gehört zu LINA, *Team > Mitarbeiter
> Stammdaten* (`/personal/mitarbeiter/manageusers`), wo Eintritt und Austritt stehen — **und das
Blatt ist für unseren Zugang gesperrt** (`type: denied`, nachgemessen im Browser am 29.09.2026,
`lina-api-korrekturen.md`, Korrektur 10). Sie wird hier auch **nicht genähert** — Begründung
unten unter Punkt 3. Was LINA offen liefert, ist die **Kopfzahl** je Betrieb, Monat und
Anstellungsart (*Personalstruktur*, `/intranet/auswertung/persozahl`, HTML, Schlüssel ist der
Betriebsname, Monate nach dem laufenden sind mitgeführt): ein Bestand, kein Ein- und Austritt.
Nicht importiert.

Vollständiges Inventar, alle Fallen und der Abgleich gegen die Anforderung:
`docs/bounti-api-inventar.md`. Hier nur, was man zum Deuten der Zahlen wissen muss.

### Der Schlüssel: Standort → Betrieb

Wie bei Yext über `manual.betrieb_fremd_id`, hier mit `system = 'bounti'`. Und aus demselben
Grund: LINA führt die Rechtsform mit („Enchilada Leipzig GmbH"), die Fachsysteme nicht.
`src/bounti/zuordnen.ts` schlägt über die Namen vor und **schreibt nur, was eindeutig ist** —
passen zwei Betriebe gleich gut, bleibt der Standort offen und steht in
`mart.bounti_ohne_betrieb`. Ein falsch zugeordneter Standort trägt seine Zahlen in ein fremdes
Haus, und das sieht man der Zahl nicht an.

Die Person → Standort-Zuordnung kommt dagegen **mit ID aus Bounti** und muss nicht geraten
werden.

### Drei Dinge, die die Zahlen anders lesbar machen

**1. Eine Person kann an mehreren Standorten stehen.** Bounti liefert `locations` als Liste,
und die eigene Doku zu `/locations/progress` sagt ausdrücklich, sie zähle Mitarbeitende *„in
all their locations"*. Jede über Personen aggregierte Betriebszahl zählt diese Menschen
deshalb **mehrfach**; die Summe über alle Betriebe ist größer als die Kopfzahl des
Unternehmens. Wer die Differenz sucht: `mart.bounti_mehrfachzuordnung`.

**2. Die Zuordnung Person → Standort ist die von HEUTE.** Bounti führt dazu keine Historie.
Wer den Betrieb gewechselt hat, bringt seine alten Zuweisungen in den neuen Betrieb mit. Für
den laufenden Monat ist das richtig, für weit zurückliegende Monate eine Annäherung.

**3. Ein Personalstand steht hier nicht — mit Absicht.** Bounti liefert weder Eintritts- noch
Austrittsdatum; man könnte den Bestand monatlich mitschreiben und daraus Zu- und Abgänge
rechnen. Genau das ist am 24.08.2026 wieder ausgebaut worden, bevor die Migration angewendet
war: es hätte **Konten im Schulungssystem** gezählt und wie die **Fluktuationsrate**
ausgesehen. Die kommt aus LINA — und Bounti liest die Personaldaten selbst von dort (eigener
LINA-API-Schlüssel mit Scope *Personalstammdaten und Kosten*,
`lina-api-inventar-ladenakte.md` §4 e). Welcher LINA-Weg trägt, klärt `bun run lina-fragen d10`.

Was bleibt, ist die **Standortzuordnung** je Person — sie trägt die Schulungsauswertung. Wer
in Bounti keinen Standort hat, fällt aus jeder Betriebszahl heraus; die Prüfung `bounti` in
`/status` führt die Zahl.

### Zwei Prozentskalen in einer Schnittstelle

| Feld | wie es ankommt | wie es gespeichert wird |
|---|---|---|
| `assessmentScore` (Kurs) | **Bruch** — Bountis Doku: *„0.8 is 80%"* | `ergebnis_pct = 80.00` |
| `achievedPercentage` (Audit) | **Prozentzahl** — `85` | `prozent = 85.00`, **nicht** umgerechnet |

`alsProzent()` prüft die Skala mit und meldet, wenn Bounti sie wechselt. Regel 6 gilt auch
hier: in der Datenbank steht `23.64`, nie `0.2364`.

### Was fehlt und wodurch es ersetzt ist

**Ein Pflichtkennzeichen am Kurs gibt es nicht** — `/courses` liefert `{id, name}` und sonst
nichts. Ersatzweg ist die Frist: eine Zuweisung **mit** `dueAt` ist verbindlich gemeint. Das
ist eine Annahme über die Arbeitsweise, keine Zusage der Schnittstelle, und deshalb weist
`mart.bounti_schulung_betrieb_monat` die fristlosen Zuweisungen als eigene Spalte
`ohne_frist` aus, statt sie mitzuzählen.

### Wo man nachsieht, ob es noch läuft

| Frage | Sicht |
|---|---|
| Bekommt die Quelle noch Zulauf? | `mart.quelle_zulauf`, Zeilen `bounti:*` |
| Fällt der Zuweisungsrückstand? | `mart.bounti_zuweisung_stand` — Zeilen mit `zustand = 'nie'` **müssen** weniger werden |
| Fehlt ein Betrieb ganz? | `mart.bounti_ohne_betrieb` |
| Stimmt unsere Rechnung mit Bountis eigener? | `mart.bounti_fortschritt_gegenprobe` |
| Alles zusammen | `mart.pruefung_bounti`, dazu die Prüfung `bounti` in `/status` |

## Betriebsadresse und Koordinate (seit `0125`, 29.09.2026)

| Was | Woher | Wo |
|---|---|---|
| Anschrift laut LINA | Stammdatenblatt der Ladenakte, Zeile „Adresse" (`la:stammdaten`, monatlich) | `core.betrieb_adresse` |
| Standort mit Koordinate | 1. Handpflege `pflege/betrieb_standort.csv` · 2. Yext-Entitäten · 3. LINA-Anschrift + OpenStreetMap/Nominatim | `manual.betrieb_standort` (`herkunft`: `manuell` · `concept_family` · `geocoding`/`lina`) |
| Bundesland zur PLZ | `manual.plz_bundesland`; neue PLZ trägt das Geocoding aus Nominatims `state` nach | Feiertage, Schulferien |

`herkunft = 'lina'` heißt: Adresse aus LINA, Koordinate **nicht** gefunden (`genauigkeit =
'unbekannt'`) — steht in `mart.luecke_monat` als „Betrieb ohne Koordinate". Erneut versucht wird
erst, wenn LINA eine andere Adresse meldet. **Namensnennung:** Koordinaten mit `herkunft =
'geocoding'` stammen aus OpenStreetMap, © OpenStreetMap-Mitwirkende, ODbL.

LINAs Anschrift ist nicht fehlerfrei: 58 von 60 PLZ stimmten mit Yext überein, die zwei
Abweichungen und ein Tippfehler stehen in `lina-api-korrekturen.md` (KORREKTUR 9).

**Betriebe mit fremder Kasse** (`mart.betrieb_status.status = 'fremdkasse'`): nie Umsatz in
LINA, aber FoodNotify-Bestellungen oder gebuchte BWA. ~~Für sie gibt es aus LINA keinen Umsatz und
keine Artikel~~ — Artikel gibt es nicht, das ist kein Ladefehler. BWA und Bewertungen gibt es.
**Umsatz gibt es doch** (28.10.2026): die Betriebe tragen ihn von Hand ins Kassenblatt ein, und
der Ladenakte-Bericht „Die letzten Tage" liefert ihn je Tag, netto, nach Getränke/Essen — vier
der sechs, nicht Aposto Wuppertal. Weg und Messwerte in `lina-api-inventar-ladenakte.md` §2a.

**Seit `0141` importiert**, in dieselbe Tabelle wie LINAs Kasse: `core.umsatzbericht_tag` mit
`quelle = 'kassenblatt'` (sichtbar in `mart.umsatz_tag.quelle`). Nur Nettoumsatz; Brutto,
Rechnungen, Gäste und Bons sind `NULL`. Speisen/Getränke als Hauptsparte, wo die Umsatzgruppe
exakt so heißt. Welche Monate geholt sind und welche fehlen: `mart.kassenblatt_stand`. Die
Betriebe stehen danach in `mart.betrieb_status` als `operativ`, nicht mehr als `fremdkasse`;
`mart.datenstand` führt sie mit Befund `Kassenblatt` und `umsatz_quelle = 'kassenblatt'` — das
ist die Spalte, mit der man sie aus Bon- und Gästekennzahlen nimmt, denn dort haben sie nichts.


## FoodNotify: zwei Zugangswege (Stand 18.11.2026)

Der Importer liest mit **Cookie-Sitzung** gegen `my.foodnotify.com` (`FN_BASE_URL`). Seit dem 09.11.2026 gibt es
**Scope-Tokens** (`Authorization: Bearer`), die nur `api3.foodnotify.com` annimmt — dort auch für interne Pfade.
Gemessen an Wilma Wunder, je Pfad ein Aufruf: `/api/core/business/{userId}/restaurants`,
`/api/{erpId}/shop-order/paginate`, `/api/{erpId}/shop-order/{id}`, `/api/recipes/{id}` mit `/ingredients` und
`/meta`, `/api/recipe-viewer/recipes`, `/api/pos/mapping/{connectionId}/…` und `/api/2.0/pos/accounts/{connectionId}/…`
antworten; `/api/profile`, `/api/erp/all`, `/api/pos/locations`, `/api/recipes` (die Liste),
`/api/{erpId}/shop-order/{id}/change`, `/api/erp/stocktakings` und jedes `/api/1.0/…` nicht. **Zwei Schlüssel neu
belegt:** `accountIdentifier` der öffentlichen API 2.0 ist die `connectionId` (`core.kostenstelle.connection_id`);
`/api/erp/core/{userId}/erps` liefert die Kostenstellen über die Benutzer-ID. Einzelheiten und Vorbehalte:
`foodnotify-api-inventar-offiziell.md`. ~~Kein Endpunkt des Registers ist umgestellt~~ (seit `0160` sind es sechs, Absatz
unten); ~~die Messung derselben Pfade mit der Cookie-Sitzung im Browser läuft.~~

**Sitzung gegen Token (gemessen 18.11.2026, `payloads/foodnotify-2026-11/messung-sitzung-2026-11-18.md`):** Mit der
Cookie-Sitzung antworten 129 von 204 Pfaden (Detailpfade: 45 von 55), mit dem Token 41 von 189; alle Registerpfade
antworten mit der Sitzung (Bestellansicht nicht gemessen). **Nur mit der Sitzung:** Bestellpositionen (`/change`) und
Inventuren samt Positionen. `markedShopOrder.products[]` im Bestellkopf trägt nur `price` und `productId` und ist
kein Ersatz für `/change`. Die Zutaten tragen auch mit Token `artikelId` (ein Rezept, 5 von 6 Zutaten).
`/api/recipes` und `/api/recipe-viewer/recipes` liefern mit der Sitzung dieselbe Antwort, mit `archived` je Eintrag.

**`/api/pos/mapping/{connectionId}/link-targets`** (Sitzung und Token, Anbindung 2052): 13.253 Rezepte mit
`recipeId, title, restaurantId, restaurantName, imagePath, ingredientCount, updatedAt`; 158 davon ohne Zutaten,
17 verschiedene `restaurantId`, `updatedAt` von 19.10.2022 bis 17.11.2026, eine Antwort ohne Seiten, rund 11 s.
Das ist die einzige Stelle mit einem Datum je Rezept. Ob `updatedAt` sich bei jeder Änderung an den Zutaten bewegt,
ist **nicht geprüft** (`offene-punkte.md`, 18.11.2026).

**Seit `0160` (19.11.2026): welcher Eintrag über welchen Zugang.**

| Zugang | Einträge |
|---|---|
| **Token** (`api3`, Bearer), Sitzung als Rückfall je Posten | `fn:rezepte` (Pfad `/api/recipe-viewer/recipes?page=N`), `fn:rezept`, `fn:rezept_zutaten`, `fn:rezept_meta`, `fn:pos_artikel`, `fn:warenstamm` |
| **Sitzung** (`my`, Cookie) | `fn:profil`, `fn:betriebe`, `fn:kostenstellen`, `fn:pos_standorte`, `fn:bestellungen`, `fn:bestellung`, `fn:bestellpositionen`, `fn:bestellansicht`, `fn:inventuren`, `fn:inventurpositionen` |

Am 19.11.2026 lieferten beide Zugänge bei allen vier Marken dieselben Zeilen (23 von 24 Abrufpaaren byteweise gleich,
das 24. nur in der Warenkorbmenge einer Ware, `payloads/foodnotify-2026-11/fn-token-probe-2026-11-19.md`). **Eine
Zahl hängt deshalb nicht am Zugang** — nachprüfbar ist es trotzdem: `raw.api_antwort.zugang` je Antwort,
`sync.aufgabe.zugang`/`zugang_rueckfall` je Aufruf, `mart.fn_zugang_stand` je Marke und Eintrag. Vor `0160` ist
`zugang` NULL und es war immer die Sitzung. Die Rückfallregel: `importer.md`, „FoodNotify: zwei Zugänge, eine Spur".

## FoodNotify: Rezepturen (seit `0132`, 15.10.2026)

**Quelle:** `/api/recipes?page=N` (Liste), `/api/recipes/{id}` (Kopf), `/ingredients`, `/meta` —
je Marke ein FoodNotify-Mandant, ~~also **Rezepte je Marke, nicht je Betrieb**~~ — **jedes Rezept gehört genau
einem Betrieb** (seit `0166` geladen, Abschnitt „Rezepte je Betrieb" unten). Geholt im Nachtlauf
(`importer.md`, „Rezepturen"), Rohantwort in `raw.api_antwort` (`quelle = 'foodnotify'`, Marke in
`parameter->>'markeKey'`), dann `core.rezept` / `core.zutat`, ausgewertet in
`mart.rezept_position`, `mart.artikel_in_rezept`, `mart.rezept_stand`,
`mart.rezept_zuordnung_pruefung`.

**Der Schlüssel ist die Lieferanten-Artikelnummer.** `zutaten[].artikelId` → `core.zutat.artikelnummer`
= `core.bestellposition.lieferanten_nr` (je Marke) = `SellerAssignedID` in ZUGFeRD-Rechnungen. Sie ist
**nicht** `core.ware.fn_id` (FoodNotifys interne Warennummer, `concrete_product`, 866 IDs auf 428
Namen) und **nicht** `core.artikel.artikelnummer` (LINA, das, was verkauft wird).

```
core.rezept (marke_key, fn_id)
  └─ core.zutat.rezept_key
       ├─ art = 'sub_recipe'  → core.rezept über (marke_key, sub_rezept_fn_id)   — Halbfabrikat
       └─ artikelnummer       → core.bestellposition.lieferanten_nr, Bestellung derselben Marke
```

`mart.rezept_position.zuordnung` sagt, ob die Brücke trägt: `eingekauft` (Nummer in einer
Bestellung derselben Marke), `nummer ohne einkauf`, `ohne nummer`, `unterrezept`. Gemessen am
Enchilada-Einzelabzug gegen den Einkauf eines Vollklons (15.10.2026): 4.787 / 446 / 236 / 1.983
der 7.452 Positionen — also 91,5 % der Positionen mit Nummer treffen den Einkauf.

**Was die Zahlen nicht sagen:**

* ~~**Kein Betriebsbezug** am Rezept selbst.~~ Der Betriebsbezug kommt seit `0166` aus `link-targets`
  (`core.rezept_betrieb`, `mart.rezept_betrieb`): **wem das Rezept gehört**. Welcher Betrieb ein Rezept
  **verkauft**, steht in der Kassenzuordnung (`/api/pos/mapping/…`, `core.pos_artikel`) — ~~nicht geladen~~ seit
  `0155` geladen, ~~vorerst nur Wilma Wunder~~ seit 20.11.2026 alle vier Marken (`mart.pos_artikel_rezept`).
  ~~Seit 18.11.2026 bekannt, **nicht geprüft**: … Ob das der Eigentümer oder die Verwendung ist, weiß niemand.~~
  Geklärt am 07.12.2026: der **Eigentümer** — jedes Rezept steht genau einmal da (Abschnitt unten).
* **Keine Effektivmenge.** Mengen gelten je Ebene; über Halbfabrikate wird nicht multipliziert
  (Einheiten Freitext, Ausbeute ungeklärt). `meta.weight.loss` steht roh in `verlust_roh`.
* **Keine Historie vor dem ersten Abruf.** FoodNotify führt keine Fassungen und kein
  Änderungsdatum; der Umlauf (14 Tage) liest jedes Rezept neu, `erstmals_am`/`zuletzt_am` sind
  der beobachtete Zeitraum.
  Dieselbe Antwort trägt `updatedAt` je Rezept — ob ein Änderungsdatum des Rezepts, ist nicht geprüft.
* **Die Liste zählt nicht alle Rezepte auf** (56 Enchilada-Rezepte nur über Verweise,
  `in_liste = false`). Was weder in der Liste steht noch verwiesen wird, sehen wir nicht.
* **Lieferant:** `supplier.id` steht in `lieferant_fn_id`, ist aber nicht gegen
  `core.lieferant.fn_id` gemessen. Dieselbe Nummer bei zwei Lieferanten wird nicht unterschieden.

**Wo man nachsieht, ob es noch läuft:** `SELECT * FROM mart.rezept_stand;` (Zustand je Marke),
`SELECT * FROM mart.quelle_zulauf WHERE quelle LIKE 'fn:rezept%' OR quelle = 'core:rezept';`.

## FoodNotify: Rezepte je Betrieb (seit `0166`, 07.12.2026)

**Quelle:** `/api/pos/mapping/{connectionId}/link-targets` (`fn:betrieb_rezepte`), einmal je Marke und Nacht,
über das Token mit der Sitzung als Rückfall. Die Antwort ist die **ganze Rezeptliste des Kontos** — die
`connectionId` ist nur Pfadbestandteil (gemessen 18./19.11.2026 mit 2052 und der Token-Probe, gleiche Liste).
Je Rezept `recipeId`, `title`, `restaurantId`, `restaurantName`, `ingredientCount`, `updatedAt`. Lader in SQL
(`core.rezept_betrieb_laden()`), Tabelle `core.rezept_betrieb`, Sichten `mart.rezept_betrieb` und
`mart.rezept_betrieb_stand`; dazu drei Spalten am Ende von `mart.pos_artikel_rezept`.

**Gemessen am 07.12.2026** an den Rohantworten der Token-Probe vom 19.11.2026
(`belege/fn-token-probe-2026-11-19-1851/*/07_token_link_targets.json`, nicht in Git):

| Marke | Zeilen | doppelte `recipeId` | Besitzer-Betriebe | Rezepte heute in `core.rezept` (Liste) |
|---|---|---|---|---|
| Wilma Wunder | 13.265 | 0 | 17 (15 + 2 Testbetriebe) | 13.445 |
| Enchilada | 1.972 | 0 | 24 (davon 1 Test) | 2.100 |
| Deutsche Konzepte | 1.992 | 0 | 12 (davon 1 Test) | 2.002 |
| Aposto | 965 | 0 | 5 von 13 | 966 |

* **Ein Rezept gehört genau einem Betrieb.** Die Hypothese „eine Zeile je Rezept und Betrieb"
  (`foodnotify-api-inventar-offiziell.md`) ist widerlegt.
* **Wilma Wunder führt die Markenrezepte je Betrieb als Kopie**: „Aperol Spritz 0,2l" steht 14-mal, mit 14
  Rezept-IDs; 637 bis 1.166 Rezepte je Betrieb. 958 von 2.317 Titeln gibt es nur in einem Betrieb.
  **Aposto** führt alle Rezepte bei Aalen (303), Gera (277), Mainz (216), Aschaffenburg (128) und Karlsruhe (41).
* `restaurantId` ist derselbe Nummernkreis wie `core.kostenstelle.restaurant_id` (7846 = Ballplatz Mainz in
  beiden); jede `restaurant_id` gehört genau einem LINA-Betrieb. Bar und Küche tragen dieselbe.

**Was die Zahlen nicht sagen:**

* **Besitz ist nicht Verkauf.** Gegenprobe gegen die Kasse (MCP, 07.12.2026, 72 Rezepte aus
  `mart.pos_artikel_rezept` bei neun Wilma-Betrieben): meist hängen an der Kasse die eigenen Rezepte, aber
  Dresden verkauft Rezepte von Hannover (3 von 5 der Stichprobe), Bochum, Speyer und Viernheim einzelne von
  Ballplatz oder Passau. `mart.rezept_betrieb.kassenartikel_andere_betriebe` und
  `mart.pos_artikel_rezept.rezept_aus_anderem_betrieb` zeigen das.
* **Rezepte über Betriebe vergleichen geht nur über den Namen**, nicht über `rezept_fn_id` (jede Kopie hat
  ihre eigene). Namen sind nicht eindeutig gepflegt.
* **`updatedAt` (`fn_geaendert_am`) ist ungeprüft** — nicht als Änderungsdatum des Rezepts weitergeben.
* Rezepte von **Testbetrieben** (AAA Testrestaurant, DISTRA TESTBETRIEB) stehen mit `zuordnung = 'ohne betrieb'` da.
* Kein Verlauf vor dem ersten Abruf; ein Besitzerwechsel steht nur als `geaendert_am`, der Verlauf in raw.

**Wo man nachsieht, ob es noch läuft:** `SELECT * FROM mart.rezept_betrieb_stand;` (Erwartung `ok` bei allen
vier Marken), `SELECT * FROM mart.quelle_zulauf WHERE quelle IN ('fn:betrieb_rezepte', 'core:rezept_betrieb');`.

## FoodNotify: Kassenartikel → Rezept (seit `0155`, 19.11.2026)

**Gebaut gegen die Attrappe, in Produktion noch nicht gelaufen.** Vorerst **nur Wilma Wunder**
(`POS_ARTIKEL_MARKEN`, Begründung in `entscheidungen.md`).

**Quelle:** `GET /api/pos/mapping/{connectionId}/articles` (Cookie-Sitzung), ein Aufruf je
Kassenanbindung und Nacht (`fn:pos_artikel`). Die `connectionId` liefert `/api/pos/locations`
(`fn:pos_standorte` → `core.kostenstelle.connection_id`, dort auch `kassensystem`). Gemessen am
19.11.2026 (`payloads/foodnotify-2026-11/fn-probe-2026-11-19.md`): 32 Anbindungen bei Wilma Wunder,
alle `amadeus`; keine Hülle, keine Seiten; 798–1.171 Artikel je Anbindung, 35–58 % mit Rezept.

```text
core.kostenstelle (connection_id, kassensystem, betrieb_key)
  └─ core.pos_artikel (kostenstelle_key, remote_id)
       ├─ plu_zahl      → core.artikel.artikelnummer   NUR bei kassensystem = 'amadeus'
       └─ rezept_fn_id  → core.rezept (marke_key, fn_id)
```

**Wie die Tabellen zusammenfinden:**

* **`plu_zahl = core.artikel.artikelnummer` gilt nur bei `amadeus`** (Aposto Gera 01.08.2026: 99,7 %
  Namensgleichheit gegen 0,3 % Zufall; Wuppertal/`ikentoo`: fremder Nummernkreis, `foodnotify-0-1-nummernraum.md`).
  `mart.pos_artikel_rezept` macht den Join nur dort.
* **Das Rezept über `(marke_key, rezept_fn_id)`**, nie über den Titel — Rezeptnamen sind nicht eindeutig.
  Kommt die Zuordnung vor dem Rezept an, steht `rezept_titel` schon da und `rezept` (aus `core.rezept`) ist NULL.
* **Ein Betrieb hat oft zwei Anbindungen** (Bar, Küche). Ihre Artikellisten überschneiden sich, sind aber
  **nicht gleich**: gemessen 19.11.2026 führt die Bar Ballplatz Mainz Speisenrezepte, und der Küche Düsseldorf
  fehlen die Kaffeegetränke. Je Betrieb gilt ein Artikel als „mit Rezept", wenn er in irgendeiner Anbindung
  eins trägt (`mart.pos_artikel_abdeckung_betrieb`).
* **Schlüssel ist `remoteProductId`**, nicht die PLU (`entscheidungen.md`). Die PLU war in allen drei
  gemessenen Antworten je Anbindung eindeutig; doppelte PLU zählt `plu_doppelt`.

**Was die Zahlen nicht sagen:**

* **Keinen Wareneinsatz.** Die Abdeckung sagt, welcher Umsatzanteil ein Rezept trägt — nicht, was die Ware
  kostete, und nicht, ob das Rezept stimmt. `name_weicht_ab` (FoodNotifys `hasLinkNameMismatch`) markiert
  Zuordnungen, bei denen Artikel- und Rezeptname auseinanderlaufen.
* **Keine Historie vor dem ersten Abruf.** `core` hält den Zustand der letzten erfolgreichen Antwort; was
  vorher zugeordnet war, weiß niemand. Ab dem ersten Abruf liegt jede Antwort in `raw`.
* **Keinen Verkauf aus FoodNotify.** ~~FoodNotifys eigener Verkaufsimport steht seit 31.08.2026 still
  (Leseprobe Abschnitt 4)~~ — widerlegt: das galt für das Testrestaurant; an der echten Kostenstelle 7984 läuft er
  (jüngste Verkäufe 18.11.2026, `payloads/foodnotify-2026-11/fn-probe-2026-11-19-echt.md`). Geladen werden
  FoodNotify-Verkäufe trotzdem nicht; der Umsatz in den Sichten kommt aus LINA (`mart.artikel_monat`).
* **`umsatz_im_feed_pct` liegt unter 100, auch wenn die Brücke trägt.** Auf einem lokalen Klon mit den drei
  echten Antworten gemessen (19.11.2026, LINA-Umsatz Mai–Juli 2026): 81,8–88,5 % des Artikelumsatzes der drei
  Betriebe standen im Feed der einen geladenen Anbindung, 71,6–82,4 % trugen ein Rezept. Was fehlt, sind
  Artikel der anderen Anbindung (Kaffee an der Bar) und Saisonartikel, die FoodNotify vor dem Abruf schon
  gestrichen hatte (Spargel, Sommerbowl). In Produktion mit allen Anbindungen nachmessen.

**Wo man nachsieht, ob es noch läuft:** `SELECT zustand, count(*) FROM mart.pos_artikel_abdeckung GROUP BY 1;`
(Erwartung: nur `ok`, `ohne betrieb`, `marke nicht aktiv`), `SELECT * FROM mart.quelle_zulauf WHERE quelle LIKE
'%pos_artikel';`.

## FoodNotify: Warenstamm und Listenpreis (seit `0157`, 19.11.2026)

**Gebaut gegen die Attrappe, in Produktion noch nicht gelaufen.** Vorerst **nur Wilma Wunder**
(`WARENSTAMM_MARKEN`, Begründung in `entscheidungen.md`).

**Quelle:** `GET /api/{erpId}/products?page=1&page_size=1000` (Cookie-Sitzung), ein Aufruf je Kostenstelle und
Nacht (`fn:warenstamm`); mehr Seiten nur, wenn die Antwort mehr meldet. Gemessen am 19.11.2026
(`payloads/foodnotify-2026-11/fn-probe-2026-11-19-tag.md`): ~~erpId 11035, 746 Produkte in einer Antwort, 1,07 MB,
6,4 s~~ — 11035 ist das „AAA Testrestaurant Wilma Wunder Bar". An der echten Kostenstelle 7984 (Bar Ballplatz,
`fn-probe-2026-11-19-echt.md`): 206 Produkte in einer Antwort, 813 KB, 4,6 s; erp-Hülle mit `current_page`,
`current_page_size`, `page_count`, `total_count`, `data[]`.

```text
core.kostenstelle (erp_id, marke_key, betrieb_key)
  └─ core.ware_stand (kostenstelle_key, produkt_id)              Zustand der letzten Antwort
       ├─ core.listenpreis_beobachtung (… , gesehen_ab)          Verlauf: eine Zeile je neuem Wert
       ├─ lieferant_fn_id → core.lieferant (marke_key, fn_id)     shop.id (7984: 200 von 200 aufgelöst)
       ├─ artikelnummer   → core.bestellposition.lieferanten_nr   NUR zusammen mit dem Lieferanten
       └─ rezept_fn_id    → core.rezept (marke_key, fn_id)        Eigenproduktion
```

**Wie die Tabellen zusammenfinden:**

* **Schlüssel ist die Produkt-`id` der Kostenstelle** (`core.ware_stand.produkt_id`). Dieselbe Ware in Bar und
  Küche sind zwei Produkte. Nicht `core.ware` — die ist je Marke geschlüsselt und kennt den Lieferanten nicht.
* **`artikelnummer` ist die Lieferanten-Artikelnummer**, dieselbe Art wie `core.bestellposition.lieferanten_nr`
  und `core.zutat.artikelnummer` — und **nur mit dem Lieferanten sicher eindeutig**: im Testrestaurant 11035 trägt
  dieselbe Nummer zwei Lieferanten (739 Nummern für 742 Produkte, Lieferant + Nummer 742 von 742); an der echten
  Kostenstelle 7984 sind die 194 Nummern auch allein eindeutig. Wer ohne Lieferanten joint, kann fremde Waren
  treffen. 12 von 206 Produkten bei 7984 haben keine Nummer (Eigenproduktion, Kleinlieferanten mit leerem `artikelId`).
* **`lieferant_fn_id` = `core.lieferant.fn_id`** derselben Marke (Testrestaurant 11 von 11, 7984: 200 von 200
  Produkten mit Lieferant aufgelöst). Aufgelöst wird in den Sichten
  (`mart.listenpreis_aktuell.lieferant_key`); NULL, solange von dem Lieferanten keine Bestellung geladen ist.
* **Der Warenstamm gegen den Einkauf:** am Klon gegen die letzte Bestellung derselben Ware gemessen (Lieferant +
  Nummer): ~~733 von 742 Produkten mit Lieferant gefunden~~ (Testrestaurant gegen ganz Wilma Wunder); echte
  Kostenstelle 7984 gegen ihre eigenen Bestellungen: 163 von 194 Produkten mit Nummer gefunden.

**Was `unitPrice` ist:** der **Preis je Einheit** (`unit.name`: kg, l), nicht je Gebinde, und er **folgt dem Preis
der letzten Bestellung**: bei 7984 treffen 141 von 163 den Preis je Basiseinheit der letzten eigenen Bestellung auf
2 %, 28 den Gebindepreis (bei Inhalt ≠ 1: 111 gegen 2); seit Juni bestellt 99 von 106. ~~438 von 733 … 170 von 181~~
waren Testrestaurant-Zahlen. Der Gebindepreis ist `listenpreis × inhalt × gebinde_menge` (gerechnet).

**Was `pricePerUnit` ist:** ~~in der Antwort immer `null` — das im Inventar genannte `pricePerUnit` trägt keinen
Preis~~ (Testrestaurant ohne Katalog). Bei 7984 der **Preis je Einheit im Lieferantenkatalog**
(`{quantity: 1, unit: KG|L, price}`), nur bei den Waren mit Katalog (`isOrderable`, 110 von 206; 109 mit Preis),
dazu `packagingUnit(s)` mit Bestelleinheit und Gebindepreis. Gleich `unitPrice` bei 105 von 109; die vier anderen
liegen darunter, und dreimal ist `unitPrice` genau die letzte Bestellung — der Katalog bewegt sich zuerst.
Geladen als `katalogpreis` und `katalog_gebinde*`.

**Was die Zahlen nicht sagen:**

* **Keine Preishistorie vor dem ersten Abzug.** ~~`timeModified` ist kein Preisänderungsdatum (650 von 746 tragen
  2024).~~ `timeModified` bewegt sich an der echten Kostenstelle (19.08. bis 19.11.2026; im Testrestaurant meist
  2024), aber was es auslöst, ist nicht gemessen — es steht als `fn_geaendert_am` da, nicht als Preisdatum. Der
  Verlauf entsteht nur aus unseren täglichen Beobachtungen; die erste Zeile je Produkt ist der vorgefundene Stand,
  keine Änderung. Der Tag einer Änderung ist der Tag, an dem wir sie sahen.
* **Kein bezahlter Preis.** Bezahlt wird, was in `core.bestellposition` steht (`mart.einkaufspreis_artikel_monat`).
  Weil der Listenpreis dem Bestellpreis folgt, heißt eine Listenpreisänderung meist „es wurde zu einem neuen Preis
  bestellt"; „der Lieferant hat seinen Katalog geändert" zeigt der Katalogpreis.
* **Kein Bestandsverlauf.** `bestand_menge`/`bestand_wert` sind der letzte Stand; jede Antwort liegt in `raw`.
* **Ein Preis 0 ist kein Preis** (Testrestaurant 4 von 746, 7984 keiner), keine Gratisware. Ein fehlender
  Katalogpreis ist ebenfalls kein Preis, nicht 0.
* **Eine Kostenstelle ist nicht immer ein echter Betrieb:** 11035 und 12066 sind „AAA Testrestaurant Wilma
  Wunder" (Bar, Küche), dazu „CF GASTRO TESTBETRIEB" und „DISTRA TESTBETRIEB". Sie werden mit geladen und stehen
  in `mart.warenstamm_stand` auf `ohne betrieb`; der Kostenstellenvergleich zählt sie nicht mit.

**Bezahlte Preise je Artikelnummer (Teil B, ohne neuen Abruf):** `mart.einkaufspreis_artikel_monat` führt die
Belegpreise aus `core.bestellposition` je Lieferant und `lieferanten_nr` statt je Warenname. Gemessen am Klon
(19.11.2026, 634.175 Positionen): 12.542 Reihen, davon 1.840 mit mehr als einem Namen — Reihen, die in
`mart.einkaufspreis_monat` (nach Name) zerfallen. 2.192 Positionen tragen die leere Nummer `''` und zählen nicht.

## Personal je Stunde — LINAs offizielle Schnittstelle (TPAPI, seit `0149`, 09.11.2026)

Die Quelle nach Bounti, und die erste, die LINA selbst liefert, **ohne** dass der Scraper sie
holt: `api.lina.de`, ein Schlüssel je Betrieb
(`LINA_API_SCHLUESSEL`), Endpunkt `GET /extern/personal/personalkostenprostunde`. Quelle und
Messungen: `lina-third-party-api.md`, Plan und Entscheidungen: `plan-tpapi.md`. Anlass war
Melanies Frage, wie viele Leute sonntags ab 18 Uhr bei Wilma Wunder stehen und was sie je Person
umsetzen — bis dahin nur als Ableitung aus Umsatz und Effektivität zu beantworten.

**Woher die Zahl kommt.** `eff` = Personen in der Stunde, `kost` = Lohnkosten in EUR, beides
aus LINAs Personalplanung (ISP). **`eff` ist eine Kopfzahl, keine Personenstunde** (nachgemessen
09.11.2026: 36.586 von 36.586 Stunden ganzzahlig): wer von 11:45 bis 15:15 arbeitet, zählt in fünf
Stunden als 1. Die Summe über den Tag (`personenstunden` in `mart.personal_tag` und
`_zeitfenster`) ist deshalb eine **Obergrenze**, im Median 26 % über `Umsatz / eff_gesamt` aus dem
Personalkostenbericht, je Betrieb +7 bis +57 %; `kost` ist offenbar genauso verteilt (Oktober
2026: +27 % gegen `pek_gesamt`). Für „wie viele stehen da" richtig, als Arbeitszeit oder Lohnsumme
nicht (`0150`, Fallstrick `personal_kopfzahl_*`). `core.personalkosten_stunde`, eine Zeile je Betrieb,
Geschäftstag und Stunde; die Lohnkosten je Person (`kostUser`) kommen **nirgends** an, auch nicht
in `raw`.

**Der Geschäftstag.** `businessdate` ist LINAs Geschäftstag (08:00 bis 07:59 des Folgetags). Die
Stunden 0–7 der Antwort für Tag D gehören zu D — wie im Stundenbericht seit `0138` (KORREKTUR 11).
Der Lader **rechnet nichts um**. ~~Ob das für die Personalplanung stimmt, ist eine Annahme, bis die
Nachtprobe gelaufen ist~~ **Nachtprobe bestanden am 09.11.2026** (Lauf 195, 1.084 Tage mit
Nachtstunden, 32 Betriebe): die Stunden 0–7 dem Folgetag zugeschlagen passen schlechter zum
Personalkostenbericht (Korrelation 0,918 gegen 0,925, Streuung des Quotienten 0,323 gegen 0,313).
`befund_stunden` selbst taugt dafür nicht — er steht wegen der Kopfzahlen fast überall auf
`weicht ab` (`plan-tpapi.md` §9.1). Für den Verlauf nach
`stunde_folge` sortieren (8 Uhr = 0 … 7 Uhr = 23), nie nach der Uhrzeit.

**Wie die Tabellen zusammenfinden.** `(betrieb_key, geschaeftstag, stunde)` gegen
`core.zeitzonenbericht_stunde` (Umsatz derselben Stunde) — `mart.personal_stunde` tut das schon.
Den Tagesumsatz holen `mart.personal_tag` und die Prüfsicht aus `core.umsatzbericht_tag`
(Gesamtzeile: `hauptsparte_key` und `verkaufsstelle_key` NULL).

**Was die Zahl nicht sagt:**

* **Nur Betriebe mit Schlüssel** — 41 am 09.11.2026. Wer fehlt, hat nicht null Personal;
  `mart.tpapi_zugang` führt alle 141 Betriebe mit Grund (sieben laufende Enchilada, Schlager Cafe
  und die meisten Deutschen Konzepte haben keine Buchung, `offene-punkte.md`).
* **Leer ist nicht null.** Eine Stunde, die LINA nicht liefert, hat keine Zeile; ein Tag ohne
  Stunden (`stunden_geliefert = 0`) heißt „keine Schichten in LINA geplant", nicht „niemand da".
  Ob ein Tag je gefragt wurde, steht in `core.personalkosten_stunde_abruf`.
* **Lohnkosten der Personalplanung sind nicht die Personalkosten der BWA** — anderer Zeitpunkt,
  andere Basis. Quoten nicht gegeneinander rechnen (MCP-Fallstrick `personal_tpapi_gegen_bwa`).
* **Die Historie ist ein Jahr.** `listdays` reichte am 09.11.2026 bis 03.11.2025; was der Backfill
  nicht rechtzeitig holt, ist weg.
* **Schichten werden nachträglich korrigiert.** Ein geholter Tag ist nicht endgültig, deshalb das
  rollierende Fenster von 14 Tagen; `core.personalkosten_stunde_abruf.abgerufen_am` ist der
  Datenstand.
* **`core.personalkosten.pek_gesamt` taugt nicht als Gegenprobe je Tag**: im Tagesabruf ist die
  „Quote" seit Monatsanfang aufgelaufen (`fehlerkatalog.md`, Eintrag zu `pek_*`; nachgemessen
  09.11.2026 auf dem Klon, Median `pek_gesamt × umsatz_netto / 100` nach Monatstag: Tag 1
  2.053 EUR, Tag 8 9.610 EUR, Tag 15 16.664 EUR, Tag 28 31.831 EUR). Deshalb vergleicht die
  Prüfsicht die TPAPI-Monatssumme bis zum Tag — ~~und hat als eigentliche Nachtprobe
  `befund_stunden`~~ und auch der ist seit dem 09.11.2026 kein Fehlerbefund mehr: Kopfzahlen liegen
  immer über den Personenstunden, die Sicht misst den Faktor je Betrieb (`0150`).
* **Ein Schlüssel ohne Schichten ist nicht „ok".** `mart.tpapi_zugang.befund` sagt seit `0150`
  `Schluessel ohne Schichten`, wenn in 14 Tagen mindestens sieben Umsatztage ohne eine Schicht
  liegen (am 09.11.2026: Enchilada Rosenheim, Wilma Wunder Bochum). Diese Betriebe fehlen in jeder
  Besetzungszahl, obwohl sie Umsatz machen.

### TPAPI Stufe 2a: was jetzt roh vorliegt (`0151`, 12.11.2026)

**Gebaut und gegen die Attrappe getestet, nie gegen das echte LINA gelaufen.** Plan:
`plan-tpapi-stufe2.md`. Was hier steht, sagt, **woher** etwas kommt und **was es noch nicht gibt** —
keine Zahl daraus ist an echten Daten gemessen.

**Roh gesichert** (`raw.api_antwort`, Verzeichnis je Betrieb/Endpunkt/Tag in `core.tpapi_abruf`),
für die Betriebe mit Schlüssel, soweit LINA die Tage führt (`revenue/listdays`):

* **Kassenjournal** (`revenue/journal`) — eine Buchungsliste je Betrieb und Geschäftstag, 37 Felder.
* **Bons** (`revenue/journaltables`) — je Tisch, 27 Felder, mit Gästezahlen.
* **Personal je Tag** (`personal/personalkostenprotag`) — **nur als Summe je Betrieb und Tag**
  (Personenzahl und die Summen der sechs Felder). Die Zeilen je Person werden **vor `raw`**
  verdichtet (S5) und kommen nirgends an.
* **Artikelstamm** — die dreizehn Listen `merchandiseman/*`, je Betrieb wöchentlich, in
  `core.tpapi_stammabzug`.

~~**Dafür gibt es noch keine `core`- und keine `mart`-Tabelle**~~ (seit `0153` gibt es sie, siehe
unten) — nur die Verzeichnis- und
Zustandssichten (`mart.tpapi_rueckstand*`, `tpapi_abruf_stand`, `tpapi_zugang_modul`). ~~Wer nach
Kellner, Gästen je Bon, Storno oder Nachlass je Position aus der TPAPI fragt, bekommt
**keine Zeile und keinen Fehler**. Der Lader (Schritt 2b) wird erst nach der Formprobe gebaut: die
Feldwerte (Typ, Datumsformat, Vorzeichen, Leerwert) sind nicht gemessen.~~ Das galt in 2a; die Formprobe vom
12.11.2026 hat die Feldwerte an zwei Betrieben gemessen, der Lader steht seit `0153`. Die Betriebsberichte des
Scrapers (Finanzwege 97, Bons 96, Rabatt 92, Storno 39) bleiben, bis ein Abgleich Journal gegen
Bericht steht (S10); zwei Quellen für dieselbe Zahl sind eine Gegenprobe, solange nicht beide in
dieselbe Sicht laufen.

**Wie das Journal zu lesen sein wird (Messung 07./09.11.2026 an zwei Betrieben, nicht verallgemeinert):**
eine Buchungsliste mit Saldo null, der Betrag steht in `balance`, je Finanzweg auf den Cent gleich
Bericht 97. Daraus folgt die Falle für 2b: nicht über alle Zeilen summieren.

**Bewusst nicht geholt (Plan S4):** `personal/acceptedworkingtimes`, `userdataperday`,
`userdataperdaydelta`, `getPersonalData` — Zeilen je Person mit Arbeitszeiten und Stundenlohn, ohne
Auftrag und ohne Zweck in den Auswertungen. `raw` ist append-only; was dort einmal steht, bleibt.
Wer diese Daten will, entscheidet das eigens. Ebenfalls nicht geholt: ~~`revenue/getforecastperday`
(im Register, aber `aktiv: false`, bis die Formprobe die Schreibweise von `from`/`to` misst)~~ (seit `0153`
aktiv, siehe unten) und alles Schreibende.

**Was in `mart` nie erscheinen wird (S6):** `debitor_text`, `addinfo` und `zip_code` aus Journal und
Bons — Freitext und Postleitzahlen von Gästen gehören nicht in eine Schicht, die Nutzereingaben als
SQL ausführt. Sie gehen vollständig nach `raw` und, in 2b, nach `core`.

**Die Tiefe ist je Betrieb verschieden** (Aalen ab 2019 mit 2.507 Tagen, Nürnberg 362 Tage, gemessen
07./09.11.2026) und wird von LINA in `listdays` selbst genannt. „So weit zurück wie möglich" ist
deshalb eine Zahl je Betrieb, kein fester Horizont. Die Annahme „Aalen ab 22.10.2019" stammt aus
einer Probe, die `businessdate` über UTC rechnete, und kann einen Tag zu früh sein; der Lader rechnet
über die Berliner Wanduhr.

**Mehr Betriebe gibt es nur über Buchungen, nicht über Code:** 22 laufende Betriebe ohne
Daten-API, dazu zwei geschlossene bzw. insolvente mit Buchung (`offene-punkte.md`). **BWA und SuSa**
brauchen die nicht gebuchte BWA Data API.

### TPAPI Stufe 2b: was jetzt in `core` und `mart` steht (`0153`, 12.11.2026)

⚠️ **Gebaut gegen die Attrappe, nie gegen das echte LINA gelaufen.** Kein Wert aus diesen Quellen ist
an echten Journalzeilen nachgemessen; die Feldtypen stammen aus der Formprobe vom 12.11.2026 an zwei
Betrieben. Plan: `plan-tpapi-stufe2.md` §5 (B1–B16) und §8. Wer eine Zahl daraus weitergibt, nennt
das.

**Woher was kommt**, jeweils nur für **Betriebe mit TPAPI-Schlüssel** (41 am 09.11.2026; Journal, Bons
und Prognose nur dort, wo `mart.tpapi_zugang_modul` für `revenue` nicht `nicht lizenziert` sagt —
Saarbrücken und BS Bier & Speisen haben nur Team Data):

| Was | Aus | Nach | Tiefe |
|---|---|---|---|
| Kassenjournal (eine Buchung je Zeile) | `revenue/journal` | `core.kassenjournal`, `mart.kassenjournal_position` | **24 Monate** (`TPAPI_CORE_MONATE`); älter roh |
| Bons (Tisch, Gäste, Kellner) | `revenue/journaltables` | `core.kassenbon`, `mart.kassenbon` | 24 Monate; älter roh |
| Arbeitsstunden, Zuschläge, Bruttolohn, Lohnkosten je Tag | `personal/personalkostenprotag` (vor `raw` zur Summe verdichtet) | `core.personalkosten_tag`, `mart.personalkosten_tag` | so weit LINA liefert, ohne Horizont |
| LINAs Umsatzprognose je Tag | `revenue/getforecastperday` | `core.umsatzprognose_tag`, `mart.umsatzprognose_tag` | ab dem ersten Tag in `listdays` |
| Kassenartikel, Finanzwege, Warengruppen | `merchandiseman/*` | `core.tpapi_artikel` & Co., `mart.kassenartikel` | jüngster Abzug je Betrieb |
| Personal je Stunde | `personal/personalkostenprostunde` | unverändert `core.personalkosten_stunde` | **jetzt so tief wie `listdays`** (vorher 365 Tage), nachgeladen in Phase C |

**Wie die Tabellen zusammenfinden — beides Annahmen, noch nicht gemessen:**

* `core.kassenjournal.artnr` ↔ `core.tpapi_artikel.artikelnummer` (Feld `number` des Kassenstamms, **nicht**
  die interne `id`), je Betrieb. Die Trefferquote misst `mart.kassenjournal_stamm_pruefung`
  (`im_kassenstamm_pct`). Die Migration nennt als zweite Lesart einen Stamm, der zum Monat nicht mehr passt; ein alter
  Journalmonat gegen den jüngsten Stamm kann deshalb niedriger treffen (Vermutung, nicht gemessen).
* `core.kassenjournal.finanzweg` ↔ `core.tpapi_finanzweg.nummer` (nicht `finanzweg_id`), und dieselbe
  Nummer wie in Bericht 97 (`core.finanzweg`). `mart.kassenjournal_finanzweg_stamm` zeigt den Namen
  über Nummer **und** id und gegen Bericht 97 und sagt `nummer trifft` / `id trifft` / `name weicht ab`.
* `core.kassenjournal.tableheader_id` ↔ `core.kassenbon.tableheader_id` (ein Bon, mehrere Zeilen).
* Warengruppe, Kategorie, Hauptgruppe am Kassenartikel über `detailcategory → category →
  grosscategory` (`id`): aus den Wertebereichen der Formprobe abgeleitet, **nicht gemessen**.
* **Nicht** `core.artikel`: das ist der Artikel der Konzernberichte (eine Zeile je Nummer für alle
  Betriebe). Der Kassenstamm ist je Betrieb; nur `mart.kassenartikel_fixedwe_abgleich` legt beide
  nebeneinander, als Messung.

**Was die Zahlen NICHT sagen:**

* **Die Summe über ein Journal ist null.** Umsatz gibt es nur über `zeilenart = 'umsatz'`, und diese
  Deutung (`mart.kassenjournal_zeilenart()`, Finanzweg 1 und 10 und was Bericht 97 in der Gruppe
  „Umsatz“ führt) ist **eine Hypothese aus zwei Stichproben**. Am 01.11.2026 lag „Boniert“
  (7.638,14 EUR) über dem Umsatzbericht (7.291,64 EUR brutto) — Gutscheinverkauf, Nachlässe und
  Sofortstorno sind die Kandidaten. **Ob die Deutung trifft, sagt erst
  `mart.kassenjournal_abgleich_monat`** nach dem ersten echten Lauf. **Bis dahin ist keine
  Umsatzzahl aus dem Journal belastbar**; für Umsatz gilt `mart.umsatz_tag`.
* **Journal und Umsatzbericht sind zwei Quellen für dieselben Verkäufe.** Nicht addieren (Fallstrick
  `kassenjournal_gegen_umsatzbericht`).
* **Ein fehlender Betrieb hat nicht null Bons.** Ohne Schlüssel oder ohne Sales Data gibt es keine
  Zeile; ein Monat vor dem Horizont ist roh vorhanden und nicht in `mart`.
* **Der Nachlass steht im Journal an der Position** (`rabatt_id <> 0`), nicht als eigener Finanzweg. Ob die
  Zeile mit `rabatt_id` der Nachlassbetrag selbst oder die rabattierte Position ist, ist **nicht
  gemessen** (`mart.kassenjournal_nachlass_abgleich`). Glücksrad-Auswertungen bleiben bei den
  Betriebsberichten (`plan-lina-vollabzug.md`), bis das geklärt ist.
* **Ob ein Sofortstorno doppelt steht** (Finanzweg 10 und `cancellationreason`), ist nicht gemessen
  (`mart.kassenjournal_storno_abgleich`).
* **Die Prognose ist LINAs Zahl**, keine eigene. Nur Tage mit `prognose_grundlage = 'vorab'` (letzter
  Wert vor 08:00 des Tages) sind eine Trefferquote; Tage aus der Historie sind `nachtraeglich`, und ob
  LINA ihre Prognose nach dem Tag anpasst, weiß niemand.
  **Seit `0154`** gibt es den Verlauf je Vorlauf (Abschnitt unten).
* **`personalkosten_tag` sind Lohnkosten der Personalplanung**, nicht die Personalkosten der BWA und
  nicht die Quote des Round Table (Fallstrick `personalkosten_tag_nicht_bwa`). Was `h_brutto` ist (mit
  oder ohne Pause), ist nicht gemessen. `personen = 0` heißt „LINA führt dort niemanden“. Die
  Obergrenzen-Aussage aus `0150` (Summe der Personen je Stunde liegt im Median 26 % über LINAs
  Effektivität) lässt sich jetzt endlich an den echten Arbeitsstunden messen
  (`kopfzahl_ueber_arbeitsstunden_pct`).
* **`fixedwe` ist keine Marge.** Es ist der in der Kasse hinterlegte Wareneinsatz je Artikel; ob er
  die Quelle von `core.artikel.fixer_we` ist (Regel 5), sagt `mart.kassenartikel_fixedwe_abgleich`
  (`gleich` fast überall = dieselbe Zahl). Das beantwortet die Herkunft, nicht die Pflege.
* **Der Geschäftstag läuft 08:00 bis 07:59.** Der Lader rechnet nichts um (die Formprobe fand keine Zeile
  außerhalb), sondern zählt Abweichungen. Stunden 0–7 stehen am Ende (`stunde_folge`).

**Was nie in `mart` erscheint (S6):** `debitor_text`, `addinfo`, `zip_code`. Sie stehen in `core` und in
`raw`.

**Die Betriebsberichte des Scrapers bleiben (S10).** Sie decken alle Betriebe und reichen bis 2018, die
TPAPI 41 Betriebe. Der Abgleich je Betrieb und Tag (`mart.kassenjournal_*_abgleich`) ist die Gegenprobe;
erst danach wird über das Abschalten einzelner Berichte entschieden.

### LINAs Umsatzprognose als Vergleichsbasis (`0154`, 12.11.2026)

⚠️ **Gebaut gegen die Attrappe, nie gegen das echte LINA gelaufen.** Wie weit LINA voraus liefert und
ob LINA nachträglich ändert, ist **nicht gemessen** — die Sichten unten messen es ab dem ersten Lauf.

**Woher.** `revenue/getforecastperday`, netto EUR je Betrieb und Tag (Annahme: netto ohne Trinkgeld —
`docs/offene-punkte.md`). Phase A fragt je Betrieb und Nacht ein Fenster ab dem Monatsersten (bzw.
vor sieben Tagen) bis **60 Tage** voraus (`TPAPI_PROGNOSE_TAGE_VORAUS`); Phase C holt jeden
abgeschlossenen Monat ab dem ersten Tag in `listdays` einmal nach — **seit 0154 vor allem anderen**.
Jeder Abzug geht als Beobachtung in `core.umsatzprognose_beobachtung` (eine Zeile je neuem Wert).

**Wie die Zahlen zusammenfinden:**

* **Vorlauf N** heißt: der Wert, der vor dem Stichtag **(Tag − N) 08:00 Berlin** zuletzt neu gesehen
  wurde und bis dahin nicht abgelöst war. N = 0 ist der Stand am Morgen des Tages (= `vorab_netto`
  aus 0153). Eine Sichtung zum Zeitpunkt t zählt für jeden N ≤ Tag − Datum(t + 16 h) — der Abzug um
  05:30 am Vortag zählt für N = 1, einer um 09:00 am Vortag nur für N = 0.
* **Ist** ist `mart.umsatz_tag.umsatz_netto` desselben Betriebs und Geschäftstags (08:00–07:59).
* **Fehler = Prognose − Ist** (positiv = LINA zu hoch), Prozent vom Ist — umgekehrt zu
  `mart.umsatzprognose_tag.abweichung_netto`.

**Was die Zahlen NICHT sagen:**

* **„Nachträglich" ist nicht „vorab".** Für die Zeit vor dem ersten Lauf gibt es nur Werte, die nach
  dem Tag geholt wurden (`grundlage = 'nachtraeglich'`). Ob LINA dann die damals ausgegebene Prognose
  liefert oder neu rechnet, weiß niemand; die Verzerrung kann in beide Richtungen gehen. Erst wenn
  `mart.umsatzprognose_nachher_betrieb` über einige Wochen „unveraendert" zeigt, darf die Historie als
  Vergleichsbasis gelten — und auch dann nur für die Zeitspanne, die gemessen ist (bis gut fünf Wochen
  nach dem Tag), nicht für Jahre.
* **Vorabwerte beginnen mit dem ersten Lauf nach 0154.** Für Vorlauf 28 gibt es den ersten Tag 28
  Tage danach; die Vergleichsbasis wächst jede Nacht um einen Tag je Betrieb
  (`mart.umsatzprognose_horizont.tage_mit_vorab`).
* **Ausgeschlossen aus der Fehlerrechnung** (sichtbar, mit `ausschluss_grund`): Tag nicht vorbei,
  keine Prognose, Betrieb nicht operativ (**Stand heute**, nicht historisch), kein Ist, Ist 0
  (geschlossen — darunter Datenlöcher, die für den Betrieb als 0 stehen), Kassen-Fehleingabe, Ist
  jünger als sieben Tage.
* **Nur Betriebe mit TPAPI-Schlüssel und Sales Data API.**


## Soll-Verbrauch: Verkauf × Rezept (seit `0159`, 19.11.2026)

**Rechenweg.**

```
core.artikelverkauf_tag / mart.artikel_monat_basis   verkaufte Menge je Betrieb, Tag/Monat, LINA-Artikel
   └─ core.artikel.artikelnummer = core.pos_artikel.plu_zahl     NUR kassensystem = 'amadeus'
        └─ mart.soll_rezept_zuordnung                            EIN Rezept je Betrieb und Artikel (Bar/Küche-Regel)
             └─ core.rezept (marke_key, fn_id)
                  └─ mart.rezept_stueckliste                     Menge je Portion, über alle Halbfabrikate
                       └─ artikelnummer (Lieferanten-Nr.) = core.bestellposition.lieferanten_nr   (Soll gegen Ist)
```

Soll-Menge = verkaufte Menge × `menge_je_portion`. `menge_je_portion` = Menge der Ware im Halbfabrikat × Anteil jedes
Halbfabrikats auf dem Weg × Portion des Kassenrezepts. Anteil = Menge der Unterrezept-Zeile in g ÷ `gewicht_gesamt` des
Halbfabrikats (cl/ml/l mit Dichte 1, so rechnet FoodNotify selbst `weight.total`); bei „Portion" × `perPerson ÷ total`.
Gemessen am Enchilada-Einzelabzug: das trifft FoodNotifys eigene Zeilenkosten bei g 82 %, cl 87 %, kg/ml/l 100 %,
„Portion" 98,5 % auf 2 % (`entscheidungen.md`, 19.11.2026).

**Was die Zahl NICHT sagt.**

* **Nicht den ganzen Verbrauch.** Nur Artikel mit zugeordnetem und umrechenbarem Rezept zählen —
  `mart.soll_verbrauch_abdeckung`. Am Kölner Beispiel 3 % des Artikelumsatzes; Wilma Wunder ist nicht gemessen.
* **Nicht, was im Monat im Rezept stand.** Zuordnung und Rezept sind der heutige Stand; deshalb nur 13 Monate.
* **Nicht, was „Portionierer" oder „Stück" eines Halbfabrikats wiegen.** Diese Zeilen haben keine Menge (`grund`).
* **Keinen Schwund.** Einkauf ist nicht Verbrauch (Lager fehlt), und das Soll ist eine Untergrenze.
* **Keine Wareneinsatzquote.** `soll_wert_fn_eur` (FoodNotifys Kalkulation) und `soll_wert_eur` (bezahlter Preis je
  kg/l) gelten nur für den abgedeckten Verkauf; durch den Gesamtumsatz geteilt ergäben sie eine Quote aus dem falschen
  Nenner. `core.artikel.fixer_we` geht nirgends ein (Regel 5).
* **Nicht, ob das Rezept stimmt.** Ein Beispiel aus Köln: „23 Maiskolben Beilage" führt 1 **kg** Maiskolben je Portion
  (vermutlich 1 Stück gemeint) — 98 kg Soll im Juli 2026. Die Rechnung übernimmt, was in FoodNotify steht.
* **Nur amadeus-Kassen**, und nur Marken in `POS_ARTIKEL_MARKEN` (vorerst Wilma Wunder).
