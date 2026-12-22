# Offene Punkte

## Blockierend für den ersten echten Lauf

*(nichts mehr — der Login war der letzte Punkt hier und ist geklärt)*

### Erledigt: Login-Flow

Der erste echte Lauf scheiterte mit `Login 200, Probe 302`. Ursache waren drei falsche Annahmen, die aus dem sichtbaren Formular abgeleitet waren; `/js/common/login.js` sagt es anders: POST geht auf `/common/index/dologin`, das Passwort als **MD5-Hex**, und ein per Aufruf neu vergebenes **`secret`** aus der Loginseite muss mit. Umgesetzt in `src/lina/auth.ts`, nachgebildet in `src/lina/mock.ts`, abgedeckt in `src/lina/auth.test.ts`. Details in `docs/importer.md`, Abschnitt „Session".

Damit ist der Ablauf gegen die Attrappe grün, **gegen das echte LINA aber noch nicht gelaufen**. Beim ersten Versuch gilt: `MAX_POSTEN_PRO_LAUF=1`, und bei einem Fehlschlag **nicht wiederholen**, sondern die Meldung lesen — sie nennt die Prüfreihenfolge. Wiederholte Fehlanmeldungen sind der schnellste Weg zu einer Kontosperre.

## Rohdaten, die noch zu holen sind

Am 25.07.2026 im Browser geprüft — Einzelheiten in `docs/lina-api-inventar-1c.md`.

**Erledigt und entschieden:**
- Konzeptzuordnung ist **1:n**, verifiziert: 131 Betriebe, 0 in mehr als einer Gruppe.
- Berichte **107, 118, 23, 8, 7, 9, 24 sind gesperrt** — HTTP 500 auch auf Betriebsebene, während 97 und 114 für denselben Betrieb JSON liefern. `getReport:107` wieder auf `aktiv: false`.
- **Rezepturen gibt es nicht als JSON.** Nur HTML je Artikel, ~12 GB für alle. Nicht verfolgen.

**Noch zu bauen — hoher Wert, minimale Kosten:**
- `wawi/rezept/articleApi?franchise=1` — **Sortimentshierarchie je Artikel** (8 Groß-, 329 MEC-, 278 Detailkategorien für 9.132 Artikel). Ein Aufruf. Ohne sie bleibt der Artikelverkaufsbericht eine Liste von Nummern.
- `wawi/api/items` + `suppliers` + `units` — **Einkaufspreise je Lieferant**. `prices[].updated` zeigt nur die letzte Änderung, es gibt **keine Historie**. Monatliche Momentaufnahmen ab jetzt; rückwirkend nicht nachholbar. Das ist die Voraussetzung für jede Margenbetrachtung über die Zeit.
- 334 Feinsparten aus `analyticsFilterOptions` als Dimension.

**Für Concept Family zu klären:**
- Rechte für Bericht **107 (Gearbeitete Stunden)** und **118 (Wareneinsatz und Deckungsbeitrag)**. Ohne sie sind LINAs Effektivitäten nicht nachrechenbar und die Mitarbeiterstunden nicht zugänglich.
- Wie sich der **Betriebskontext für WAWI und Dienstplan** umschalten lässt — sonst bleiben Einkaufspreise, Bestellungen und Dienstpläne auf die Zentrale beschränkt.

## Stammdaten-Momentaufnahmen (seit 26.07.2026 im Betrieb)

Sieben Endpunkte laufen jetzt monatlich als Momentaufnahme (`schrittweite: 'momentaufnahme'`, kein Backfill). Details in `migrations/0002_stammdaten.sql` und `src/lina/endpunkte.ts`. Drei Punkte bleiben offen:

**Der WAWI-Betriebskontext lässt sich nicht umschalten.** Die Waren-, Lieferanten- und Bestelldaten hängen am aktuell gewählten Betrieb; im Zentral-Kontext kommen 898 Waren, 540 Lieferanten und nur 4 Bestellungen zurück. `storeId` wird von diesen Endpunkten **nicht ausgewertet**. Die gesicherten Einkaufspreise sind damit vorerst die der Zentrale, nicht die der einzelnen Betriebe.
→ **Frage an Concept Family bzw. LINA:** Wie schaltet man den Betriebskontext für WAWI um? Ohne das bleibt die Margenbetrachtung auf die Zentrale beschränkt. Das ist eine Rechte- und Kontextfrage, kein Umsetzungsfehler — es wurde bewusst nicht versucht, sie zu umgehen.

**Der Filterschlüssel der Feinsparten ist ungeprüft.** Feinsparten kommen als `{id, number, name}`, Hauptsparten als `{posId, number, name}`. Bei Hauptsparten erwartet LINA nachweislich `posId` und nicht `number` — mit `number` kommt kommentarlos 0 €. Nach derselben Logik wäre es bei Feinsparten `id`. **Gemessen ist das nicht.** Wir speichern die 334 Feinsparten nur als Dimension und filtern noch nicht danach. Wer sie als Filter benutzt, prüft es vorher gegen eine bekannte Summe, sonst sieht das Ergebnis plausibel aus und ist still falsch.

**Wie oft die Momentaufnahme wirklich laufen sollte, ist eine fachliche Frage.** Monatlich ist gesetzt, weil es billig ist (sieben Anfragen). Ändern sich Einkaufspreise häufiger und will man das sehen, muss der Takt hoch — rückwirkend ist nichts nachholbar, weil LINA keine Preishistorie führt.

## Fachlich

**Konzeptzuordnung: erledigt.** Am 25.07.2026 direkt gegen `getKennzahlen` gemessen — 131 Betriebe, **0 in mehr als einer Gruppe**. Karlsruhe sind fünf eigenständige Betriebe mit fünf Schlüsseln und markenhaltigen Namen („Enchilada Karlsruhe GmbH", „Aposto Karlsruhe GmbH", …). Es ist 1:n. `manual.betrieb_hauptkonzept` bleibt damit voraussichtlich leer.

**Umsatzabweichung Bayreuth und Freiburg.** Karlsruhe stimmt exakt zwischen API und Excel (136.612,46 € vs. 136.612,47 €), Bayreuth (52.712,58 vs. 69.886,44) und Freiburg (125.926,89 vs. 142.090,80) nicht. Vermutlich wurden diese Zeilen manuell aus einer anderen Quelle oder Periode gepflegt. **Vor dem ersten Round Table aus der neuen Datenbank klären**, sonst diskutiert jemand über Zahlen, die aus zwei Welten stammen.

**Fehler im bestehenden Excel.** `Eingabe!K6` referenziert `J7` statt `J6` — die Personal-Ampel ist im JULI-Report um eine Zeile verschoben. Dazu mehrere `#REF!` und `#NAME?` (`_xludf.TEXTJOIN`, LibreOffice-Inkompatibilität). Falls der Juli-Report so kommuniziert wurde, lohnt ein Blick.

**Standorte für die Karte — der Weg ist offen.** Gewünscht ist eine Deutschlandkarte mit
allen Betrieben, eingefärbt nach der Gesamtampel, anklickbar bis ins Betriebsblatt. Die
Struktur steht (`manual.betrieb_standort`, `mart.standort`, Migration `0008`), die
Koordinaten fehlen.

Am 26.07.2026 gemessen: `getStoreData` **hat** Adresse und Geokoordinaten — aber nur für den
Betrieb, in dem die Session steht (die Konzernzentrale). Neun Parametervarianten wirken
nicht, `storeList` kennt zwei Betriebe und keine Geofelder. Details in
`befunde-datenlage.md`, Befund 8.
→ **Drei mögliche Wege, in dieser Reihenfolge:**
1. **Standortliste bei Concept Family anfragen.** Der einzige Weg ohne LINA-Zustandsänderung.
   Sie führen sie mit Sicherheit — Franchiseverträge, Website, Google Business.
2. **Klären, ob sich der aktive Betrieb lesend umschalten lässt.** Dann liefert
   `getStoreData` je Betrieb Adresse, Koordinaten, Sitzplätze und Fläche — Letzteres wäre
   zugleich die Bezugsgröße für „Umsatz je Sitzplatz". Ein Session-Wechsel verändert
   LINA-Zustand und ist durch Regel 1 in `AGENTS.md` **nicht ohne Freigabe erlaubt.**
3. **Geokodieren**, sobald Adressen aus 1 oder 2 vorliegen.

Ausdrücklich **nicht** aus dem Betriebsnamen ableiten — „Alter Kranen GmbH" trägt keine
Stadt, und fünf Betriebe heißen nach derselben Stadt, ohne dieselbe zu sein. Wie viele
fehlen, sagt `mart.standort_fehlend`.

**Stand 10.08.2026: 60 von 141 sind gepflegt** — Weg 1 hat also teilweise funktioniert. Damit
steht die Karte, und seit demselben Tag hängt noch etwas daran: das Dashboard
*⑩ Betrieb gegen die Stadt* vergleicht einen Betrieb mit den Nachbarbetrieben am selben Ort.

**Sieben laufende Betriebe fehlen noch, und dort wiegt es schwerer als auf der Karte.** Auf
einer Karte fällt ein fehlender Punkt auf. In einem Stadtvergleich fällt ein fehlender Betrieb
**nicht** auf — die Stadt sieht dann einfach so aus, als stünde es nicht darin, und der
Vergleich gibt sich als vollständig aus. Wer diese sieben nachträgt, macht mehr als eine
Karte hübscher.

Es sind ausgerechnet große Betriebe (Monatsumsatz im zuletzt bewerteten Monat, 10.08.2026):

| Betrieb | Marke | Umsatz |
|---|---|---|
| Wirtshaus am Schlossplatz GmbH | Deutsche Konzepte | 745.460 € |
| WHK Gastronomie GmbH | Deutsche Konzepte | 428.451 € |
| Wirtshaus Lautenschlager GmbH | Deutsche Konzepte | 359.055 € |
| BS Bier & Speisen Gastro GmbH | Deutsche Konzepte | 246.500 € |
| SCHAFFERONE GmbH | Kooperationspartner | 191.530 € |
| Gastronomie Wilsdruffer Straße GmbH | Enchilada | 146.188 € |
| B+L Pforzheim GmbH | Deutsche Konzepte | 95.351 € |

**Das umsatzstärkste Betrieb der ganzen Gruppe steht nicht in seiner Stadt.** Fünf der sieben
gehören zu „Deutsche Konzepte" — dort lohnt eine Sammelanfrage mehr als sieben Einzelfälle.
„Gastronomie Wilsdruffer Straße" ist zudem ein Enchilada in Dresden, wo bereits zwei Betriebe
gepflegt sind; diese eine Zeile vervollständigt sofort eine bestehende Vergleichsgruppe.

→ Arbeitsliste mit Umsatz und Zustand: `SELECT * FROM mart.nachbarschaft_fehlend WHERE status = 'operativ';`
oder die unterste Karte auf ⑩.

**79 von 141 Betrieben melden dauerhaft 0 € Umsatz.** Sie liefern über 200 Tage lang
Umsatzberichte, alle leer — Beteiligungsgesellschaften, geschlossene Betriebe, Testeinträge.
`core.betrieb.aktiv` steht bei allen 141 auf `true` und trägt die Unterscheidung nicht.
Folge: jeder Mittelwert über „alle Betriebe" ist um mehr als die Hälfte verdünnt, und
`Enchilada Bremen` steht mit 1109 % Personalquote bei 0 € Umsatz als rote Ampel im Round
Table. → **Frage an Concept Family:** Welche dieser Betriebe sind dauerhaft stillzulegen?
Arbeitsliste: Karte *Betriebe ohne laufendes Geschäft* auf Dashboard ⑥, bzw.
`mart.standort_fehlend` und `mart.datenstand`.

**Backfill-Tiefe unbekannt.** Wie weit LINA zurückreicht, ist nicht gemessen. Ein paar lesende Aufrufe klären es.

**`Stornotyp`-Ausprägungen** bleiben unverifiziert, weil kein Betrieb Stornodaten liefert. Struktur ist dokumentiert, Bericht deaktiviert.

### ~~Self-Ordering-Haken je Betrieb: liefert `articleApi` mit `storeId` den Stamm eines Betriebs? (gefunden 13.11.2026)~~ — geklärt 13.11.2026: nein

> **`d11` gelaufen (Terminal Eugene, 13.11.2026):** `storeId` wird ignoriert, beide Aufrufe
> liefern dieselben 1.428 Artikel des Zugangsbetriebs (3 mit `selfordering = 1`). Der Haken je
> Betrieb ist über diesen Weg nicht lesbar. Offen bleibt nur der Hinweis zu Recklinghausen.

`articleApi:franchise` führt `selfordering` nur für die Zentralartikel (223 von 9.144, `shop_ids`
leer). Ob der Haken je Betrieb lesbar ist, misst `bun run lina-fragen d11` — zwei GET, **nur im
Terminal von Eugene** (Regel 7a). Kein Import beschlossen; Laura prüft die Karten selbst mit
Claude in Chrome. Nebenbei an Laura/Daniel: Die Karte von **Recklinghausen (geschlossen) ist noch
online**. Einzelheiten: `amadeusgo-selfordering.md`.

### FoodNotify: Bar Enchilada Augsburg / DISTRA lädt seit 31.08.2026 keine Positionen (gefunden 15.10.2026)

> **Stand 19.10.2026: Ursache gefunden.** Der Artikel „Pickled Onions Gelb 3Kg Eimer“ (DISTRA 500081,
> FoodNotify-`productId` 27826673) steckt in allen 14 kaputten Bestellungen und in keiner der
> funktionierenden; FoodNotify meldet `NonUniqueResultException`. Zu tun: jemand mit FoodNotify-Zugang
> prüft die Artikelzuordnung dieses Artikels in der Bar Enchilada Augsburg (doppelt angelegt?) oder
> meldet es FoodNotify mit der Fehlermeldung und einer Bestell-ID (Oberfläche: 645599).
> Messung in `foodnotify-http500.md`, Nachtrag 19.10.2026. Die beiden Absätze darunter sind damit
> beantwortet.
> **Nachtrag 19.10.2026, abends:** Nicht gemeldet (Eugene: FoodNotify soll die Nutzung der internen
> Schnittstelle nicht erfahren). Stattdessen lädt der Importer diese Bestellungen seit `0135` über die
> Bestellansicht. Nach zwei Nächten prüfen: `SELECT * FROM mart.bestellansicht_stand`.
>
> **Nachtrag 19.10.2026, nachmittags:** In der Bar nachgesehen. Auch die Listen-Seite der Bar
> (`/shop/6421/lists`) stürzt mit HTTP 500 ab; der Artikel steht nicht im Warenstamm und nicht unter
> „Meine Produkte“. Vermutlich hängt er in den Produktlisten der Bar doppelt. Weil die Listen-Seite
> nicht aufgeht, ist das ein Fall für den FoodNotify-Support, nicht für jemanden in Augsburg.

Zwölf der dreizehn DISTRA-Bestellungen der Bar seit dem 31.08. (Bestellnummern 451–461, 463)
stehen ohne Positionen da. Der Abruf `/api/10262/shop-order/{id}/change` antwortet mit HTTP 500,
der Bestellkopf lädt. Sonst ist keine Kostenstelle betroffen. Messung und Verlauf:
`foodnotify-http500.md`, Nachtrag 15.10.2026.

* **Zu klären, von jemandem mit FoodNotify-Zugang:** Lassen sich diese Bestellungen in der
  FoodNotify-Oberfläche öffnen? Wenn sie dort auch scheitern, ist es ein Datenfehler bei
  FoodNotify, vermutlich an einem Artikel, der seit Ende August im DISTRA-Bar-Sortiment steht
  und in 462 fehlt. Dann hilft nur eine Meldung an FoodNotify oder eine Korrektur des Artikels.
* **Auf unserer Seite:** `mart.posten_aufgegeben` sollte Posten, deren Bestellung längst
  Positionen hat, gesondert führen. Zehn von fünfzehn sind solche Nachabrufe; sie sind
  kein Datenverlust. Vorher an `sync.warteschlange` bestätigen.

### Ladestand: Lücken abgegebener Betriebe zählen weiter mit (gefunden 19.10.2026)

Wirtshaus Lautenschlager ist seit `0133` abgegeben und wird nicht mehr abgefragt. Seine Betriebsberichte
für etwa 05.–14.10.2026 hat LINA vor dem Wechsel nicht mehr geliefert; sie sind nicht mehr zu
bekommen. `mart.betriebsbericht_ladestand_basis` zählt die Umsatztage trotzdem als „mit Umsatz,
nicht abgedeckt“ — Oktober 2026 bleibt bei 86, 92, 96, 113 und den Monatsberichten auf
„teilweise“ und steht dauerhaft in `mart.luecke_monat`.

Zu tun: die Basis lässt Betrieb-Tage nach dem letzten erreichbaren Tag eines abgegebenen Betriebs
weg oder führt sie als eigenen Zustand („nicht mehr erreichbar“). Die Sicht ist materialisiert und
trägt `mart.betriebsbericht_ladestand_monat`, `mart.betriebsbericht_ladestand`, `mart.luecke_monat`
und `mart.pruefung_uebersicht` — der Neuaufbau muss diese vier wortgleich aus der Zieldatenbank
wiederherstellen (`pg_get_viewdef`), nicht aus alten Migrationen.

### Lieferkonditionen: echte Konditionen fehlen, beobachtet gibt es sie (gefunden 19.11.2026, `0156`)

Der Fachbereich fragt nach Liefertagen (Tourenplan), Bestellfristen und Mindestbestellwert je Lieferant und
Betrieb. Geladen ist davon nichts. Bundle-Analyse (`payloads/foodnotify-2026-11/lieferkonditionen-bundle-2026-11-19.md`):
**`POST /api/shop/{shopId}/info` trägt keine Konditionen**; sie stehen am Warenkorb, und der ist ein GET
(`GET /api/shop/{shopId}/cart/{type}/{cartId}`: `minimalOrderSum`, `deliveryDates`, `preorderDays`). Bis dahin liefert
`mart.lieferkondition_beobachtet` das **beobachtete** Verhalten — nicht vereinbart.

1. ~~**Die echten Konditionen:** eine lesende Probe auf den Warenkorb-GET, nur im Terminal des Nutzers, mit drei
   Warenkörben zu beginnen (Muster im Bundle-Dokument, Abschnitt 2). Nur dort, wo ein Warenkorb existiert; für den
   Rest bleibt die Lücke. Vorher entscheiden, ob das Risiko `deliveryDateUpdated` (der Server verschiebt beim Lesen
   womöglich den Termin des offenen Warenkorbs) tragbar ist.~~ **Gemessen am 19.11.2026, 09:09 UTC
   (`payloads/foodnotify-2026-11/fn-probe-2026-11-19-warenkorb-verkaeufe.md`): das Risiko ist eingetreten.** Das Lesen
   **eines** Entwurfs (Distra GmbH, Shop 567, Bar Hannover — Betrieb geschlossen) hat `timeUpdated` auf den Lesezeitpunkt
   gesetzt und den Liefertermin auf den frühestmöglichen (20.11.2026) verschoben (`deliveryDateUpdated: true`). Die Probe
   wurde sofort abgebrochen; der Pfad ist in `src/fn_probe.ts` gesperrt, der Warenkorb-GET der **fünfzehnte GET mit
   Wirkung**. **Ihr entscheidet, ob weitere Warenkörbe gelesen werden** (dann einen, den ohnehin jemand bearbeitet, und mit
   ausdrücklichem Ja); sonst bleibt die Lücke. Zu dem einen Lieferanten: Mindestbestellwert 0 EUR, Termine Mo–Sa ab dem
   Folgetag, keine Bestellfrist je Artikel — und **nicht der Tourenplan** (dieselbe Kostenstelle bestellte nur mittwochs).
   Offen: Mindestbestellwert und Fristen bei anderen Lieferanten; ob der Server nur abgelaufene Termine verschiebt.
   **Ob Eugene den verschobenen Termin im Entwurf Bar Hannover prüfen will:** der vorherige Wert ist nicht erfasst.
2. **Der POST bleibt unberührt**, ohne ausdrückliches Ja des Nutzers, und es gibt keinen Anlass: er liefert nichts davon.
3. **Der kundenspezifische Tourenplan als Regel** (Wochentage je Kunde und Lieferant) hat in keinem Bundle einen
   Lesepfad; er liegt serverseitig. Verbindlich beantworten können ihn nur der Lieferant oder FoodNotify; ob und
   wie das angefragt wird, entscheidet Eugene (keine Anfrage empfohlen).
4. **Welche unserer `core.lieferant`-Zeilen sind Havi, GVS, Ultra, Nordmann?** Die Oberfläche kennt vier feste
   Bestellschluss- und Mengenhinweise nach Shop-ID (9243, 8014, 8522, 130036). Abgleich gegen `core.lieferant.fn_id`
   ist eine lokale Abfrage, nicht gemacht.
5. **MCP-Katalogabzug aus Produktion** (`cd mcp && bun run katalog:abzug` gegen die vollständige Datenbank) steht aus:
   `mart.lieferkondition_beobachtet`, ihr Fallstrick `lieferkondition_beobachtet_nicht_vereinbart` und die Körnung
   sind in der Migration, aber noch nicht in `mcp/test/katalog.json`.
6. **Nach dem Deploy von `0156` nachsehen:** `SELECT count(*) FILTER (WHERE geliefert_am < (bestellt_am AT TIME ZONE
   'Europe/Berlin')::date) FROM core.bestellung WHERE status IS DISTINCT FROM 'canceled'` — Erwartung einstellig
   (lokal 6 von 48.489 nach dem Rückbau, vorher 139). Und: die Karten „Lieferdatum" / „Geliefert am" im Drill-down
   (`mart.einkauf_beleg.lieferdatum`) zeigen ab dann den richtigen Tag, nicht den davor.

### Soll-Verbrauch: nach dem Deploy zuerst nachmessen (gebaut 19.11.2026, `0159`)

> **Nachgemessen am 20.11.2026 nach Lauf 208** (`docs/payloads/foodnotify-2026-11/erste-nacht-2026-11-20.md`):
> Punkt 1 erledigt (13 Wilma-Betriebe `ok`, Abdeckung 70,1–96,8 %), Punkt 4 erledigt (25 von 8.323 uneindeutig),
> Punkt 3 **mit Befund**: `mart.soll_verbrauch_tag` braucht für einen Tag 82 s (Klon 0,05 s) — vor einer Karte je Tag
> und für den MCP-Zugang zu beheben. Punkt 5 wieder vorgelegt: an `ru_16`/`ru_66`/„Stück"/Unterrezept ohne Gewicht
> hängen zusammen rund 2 % des Umsatzes; **entschieden 20.11.2026 (Eugene): nicht schätzen** (`docs/entscheidungen.md`). Die Einheit
> „Portionierer" kommt bei Wilma Wunder als unübersetzter Schlüssel `ru_16`. Offen: Punkte 2, 6, 7, 8.
> Ebenfalls nachgemessen: Brücke `0155` (32 Anbindungen, Umsatz mit Rezept 68,5–95,2 %; Biergarten Ballplatz und
> Bar Düsseldorf ohne ein Rezept), Warenstamm `0157` (16.419 Waren, 33 Kostenstellen), Lieferdatum `0156`
> (Sonntagslieferungen 36 von rund 23.800).
>
> ~~**Neu offen (20.11.2026): der Nachtlauf kann sich selbst überspringen.**~~ **Schon behoben** (Commit `c5b925d`,
> `NACHLADEN_BIS` 03:30, `docs/fehlerkatalog.md`); beim Schreiben dieses Absatzes übersehen. Der Hergang bleibt stehen: Lauf 206 lud bis 19.11. 04:30 Uhr nach
> (`NACHLADEN_BIS`), der Start von Lauf 207 um 04:00 Uhr traf auf den laufenden Vorgänger → `uebersprungen`, ein Tag
> ohne Tagesgeschäft, im Status „28 Quellen werden gar nicht mehr abgefragt". Seit der Zeitumstellung liegt der Start
> (04:00 MEZ) vor der Grenze. Vorschlag: `NACHLADEN_BIS` auf 03:30; Entscheidung Eugene.

Gebaut und geprüft am Klon mit dem echten Enchilada-Einzelabzug (Köln) und synthetischen Rezepten; **in Produktion
nicht gelaufen**, Wilma Wunder an echten Rezepten **nicht** geprüft, keine Brücke mit zwei Anbindungen gesehen.

1. **Abdeckung je Betrieb** (erste Nacht nach `0155` + `0159`):
   `SELECT betrieb, zustand, abdeckung_umsatz_pct, rezept_umsatz_pct, umsatz_nicht_im_feed, artikel_rezept_uneindeutig FROM mart.soll_verbrauch_abdeckung WHERE monat = date_trunc('month', current_date - 30)::date ORDER BY 3`.
   Erwartung: Wilma Wunder `zustand = 'ok'`; `rezept_umsatz_pct` in der Größenordnung von `mart.pos_artikel_abdeckung_betrieb.umsatz_rezept_pct`
   (gemessen 35–58 % der Artikel mit Rezept, 19.11.2026). Liegt `abdeckung_umsatz_pct` weit darunter: die Gründe in
   `mart.rezept_stueckliste` (`grund`) für die umsatzstärksten Rezepte lesen — welche Einheiten bei Wilma Wunder nicht umrechenbar sind.
2. **Plausibilität an drei Waren** eines Betriebs mit Inventur (Wilma Wunder): Soll-Menge über drei Monate neben
   Einkauf und Inventurdifferenz (`mart.inventur_schwund`) — Größenordnung, kein Urteil. Kandidaten: eine Ware, die fast nur
   in einem abgedeckten Rezept steckt (in Köln lag so eine bei 112 %).
3. **Laufzeiten in Produktionsgröße:** Refresh `mart.rezept_stueckliste_basis` in `mart.materialisierung_stand`
   (am Klon 1,5 s), die Karte `sv_soll_ist` ohne Filter (am Klon 3,9 s — der Preis der Marke wird je Zeile gesucht;
   wird sie zu langsam: den Preis je Marke, Nummer, Einheit und Monat vorab gruppieren) und
   `SELECT count(*) FROM mart.soll_verbrauch_tag WHERE geschaeftstag = current_date - 1` (am Klon 0,05 s).
4. **Bar/Küche verschieden:** `SELECT count(*) FILTER (WHERE rezept_uneindeutig), count(*) FROM mart.soll_rezept_zuordnung`.
   Sind es viele, die Regel (zuletzt gepflegte Zuordnung gewinnt) mit dem Fachbereich prüfen.
5. **Nicht umrechenbare Einheiten** („Portionierer", „Stück" eines Halbfabrikats): FoodNotify kennt ihr Gewicht, die
   Schnittstelle liefert es nicht. Zwei Wege, beide nicht gebaut: (a) `baseQuantity` füllt sich bei Wilma Wunder auch an
   Unterrezept-Zeilen — dann rechnet die Stückliste es schon (`ueber_basismenge`); (b) den Anteil aus den Kosten lesen
   (`cost` der Zeile ÷ Kosten des Halbfabrikats) — trifft bei g-Zeilen nur in 82 %, weil Kosten veralten; nur als
   gekennzeichnete Schätzung denkbar, Entscheidung Eugene.
   **Entschieden 19.11.2026 (Eugene): zurückgestellt, nicht verworfen** — erst Punkt 1 an Wilma Wunder messen, dann
   **wieder vorlegen**, mit der Zahl dazu: welcher Umsatzanteil hängt an `grund` „Portionierer" bzw. „Stück"
   (`mart.rezept_stueckliste` je `grund`, gewichtet mit `mart.soll_artikel_monat`). Wer Punkt 1 abhakt, ohne diese
   Frage zu stellen, hat sie vergessen.
6. **Plausibilitätsprüfung der Rezepte:** „23 Maiskolben Beilage" führt 1 kg je Portion (Köln). Eine Prüfsicht
   „Kassenrezept mit mehr als x kg je Portion" wäre billig; die Schwelle ist eine fachliche Festlegung.
7. **MCP-Katalogabzug aus Produktion** nach dem Deploy (`cd mcp && bun run katalog:abzug`): die 0159-Einträge in
   `mcp/test/katalog.json` stammen aus dem Klon und sind von Hand eingefügt (nur Neues übernommen).
8. **Vor `uebernehmen.ts`:** Metabase die acht neuen Sichten synchronisieren lassen, `beziehungen.ts --setzen`
   (neue Sichten mit `betrieb_key`). Durch Eugene.

### FoodNotify-Token: nach dem Deploy von `0160` nachsehen (gebaut 19.11.2026)

Gebaut gegen die Attrappe und am Klon geprüft; **in Produktion nicht gelaufen**. Der Vergleich Sitzung gegen Token
ist gemessen (23 von 24 Abrufpaaren gleich), der Token-Weg im Nachtlauf nicht.

1. **Vor dem Deploy: `FN_API_TOKENS` in Dokploy setzen** (Importer-Anwendung, einzeilig in einfachen
   Anführungszeichen, `{"wilma_wunder":"…","aposto":"…","enchilada":"…","deutsche_konzepte":"…"}`). Fehlt die
   Variable, läuft alles wie vor `0160` über die Sitzung — **sichtbar**, nicht still: `mart.fn_zugang_stand` steht
   dann auf `rueckfall kein token`. Der Startlog nennt unter `fnApiTokens` die Marken mit Token und den Host.
2. **Nach der ersten Nacht:** `SELECT marke, endpunkt, befund, zugang_letzter_lauf, abrufe, rueckfall_grund_letzter_lauf
   FROM mart.fn_zugang_stand WHERE befund <> 'nie gefragt' ORDER BY 1, 2`. Erwartung: `ok` bei allen Rezepteinträgen
   der vier Marken und bei Kassenartikeln/Warenstamm von Wilma Wunder; `nie gefragt` bei Kassenartikeln/Warenstamm
   der drei anderen Marken (Schalter). `rueckfall abgewiesen` heißt: das Token trägt dort im Nachtlauf nicht, was es
   in der Probe trug — Grund lesen, Token in FoodNotify prüfen. Die Prüfzeile „FoodNotify: Token abgewiesen oder
   ausgefallen" in `mart.pruefung_uebersicht` muss auf 0 stehen.
3. **Dauer der Kassenartikel** mit Token im Nachtlauf (`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY dauer_ms),
   max(dauer_ms) FROM sync.aufgabe WHERE endpunkt = 'fn:pos_artikel' AND zugang = 'token'`) gegen die 19–39 s mit
   Sitzung. Erst nach mehreren Nächten unter 30 s über eine kürzere `FN_ZEITGRENZE_LANG_MS` nachdenken — am Abend des
   19.11. war auch die Sitzung schnell.
4. **Rezeptliste über `recipe-viewer`, Folgeseiten:** gemessen ist nur Seite 1. Nach der ersten vollen Listenrunde
   (`fn:rezepte` mit `runde = voll`) in `core.rezept_liste_stand` nachsehen, ob die Seitenzahl je Marke zur
   Sitzungszeit passt (`mart.rezept_stand`).
5. **MCP-Katalogabzug aus Produktion** (`cd mcp && bun run katalog:abzug`): `mart.fn_zugang_stand` ist von Hand
   aus dem Klon in `mcp/test/katalog.json` eingefügt.

## Strategisch

**Amadeus 360 ist das führende System, nicht LINA.** Die Oberfläche sagt es selbst („Die Daten sind nur eingeschränkt änderbar, weil Amadeus 360 nicht führendes System ist"), dazu passen `a360isMaster`, `isSynced` und `syncGroups` im Code. Ein Teil dessen, was wir aus LINA ziehen, ist dort selbst nur eine Kopie. Falls die Datenqualitätsprobleme — Stichwort „Doppelte Artikelnummern, unbedingt korrigieren" aus dem `errors`-Feld — aus dieser Synchronisation stammen, wäre das Vorsystem der bessere Anknüpfungspunkt.
→ **Frage an Concept Family:** Welches System ist führend, und gibt es dorthin direkteren Zugang?

## Sicherheitsbefund (an Concept Family melden)

`GET /einstellungen/api/getStoreData` liefert die Stammdaten des aktiven Betriebs — darunter **`db_name`, `db_user`, `db_pass` im Klartext**, dazu IBAN, BIC und Steuernummer. Die Werte wurden bewusst nicht ausgelesen oder gespeichert. Der Endpunkt ist trotzdem als Stammdatenquelle interessant (Adresse, Öffnungszeiten, Geokoordinaten) — dann aber mit strikter Feld-Whitelist.

**Er ist inzwischen der kritische Pfad für die Standortkarte** (siehe „Fachlich"): ohne ihn
gibt es keine belastbaren Koordinaten, und geraten wird ausdrücklich nicht. Die Meldung an
Concept Family und die Erschließung gehören deshalb zusammen — wer den Befund meldet, kann
im selben Zug fragen, ob ein bereinigter Endpunkt oder eine Standortliste bereitgestellt
wird.

## Betrieb

- **Restore testen**, nicht nur das Backup. Dokploys Testfunktion prüft nur den Upload.
  **Konkreter Befund dazu (04.08.2026):** `dropdb && createdb && bun run migrate` schlägt
  auf einer wirklich leeren Datenbank fehl — `0039_betriebsstatus_und_plausibilitaet.sql`
  liest eine Spalte, die erst `0041_einkaufspreis_gebinde.sql` anlegt. Der laufende Server
  ist nicht betroffen (andere historische Anwendungsreihenfolge), aber ein Restore oder ein
  neues Dokploy-Deployment würde genau diesen Weg nehmen. Einzelheiten und mögliche Wege in
  `docs/fehlerkatalog.md`, „Von Grund auf migriert bricht die Kette".
- ~~**Plausibilitätsprüfung** muss „Betrieb hat nie BWA" von „Monat noch nicht gebucht" unterscheiden (`core.bwa_buchungsstand`).~~ **Erledigt am 26.07.2026.** Der Ladepfad schreibt den Stand, `mart.bwa_rueckstand` wertet ihn aus, `/status` prüft die Spitze statt der Nachzügler. Drei Zustände statt zwei — siehe `datenherkunft.md`.
- **Postgres nicht ins Internet exponieren** — Postico über SSH-Tunnel.
- **Speicherwächter (`0152`, 12.11.2026):** ~~die Annahme zur Platte im Container nachmessen~~ **nachgemessen am 12.11.2026:** `docker exec <importer> df -h /` zeigt `overlay 149.9G, 46.4G belegt, 97.3G frei` — dieselbe Platte wie der Host. Offen bleibt nur die Kontrolle nach dem ersten Lauf. Ursprünglicher Text: Der
  Wächter misst `statfs('/')` im Importer-Container und nimmt an, dass das dieselbe Platte ist wie
  die des Postgres-Volumes. Einmal prüfen (Eugene, auf dem Host):
  `docker exec <importer-container> df -h /` muss dieselbe Größe und denselben freien Platz zeigen
  wie `df -h /` (bzw. `/dev/sda1`). Danach nach dem ersten Lauf
  `SELECT befund, befund_text FROM mart.speicher_stand;` — Erwartung `ok` mit „Verbrauch noch nicht
  messbar"; nach dem zweiten Lauf ein Verbrauch je Tag. Und den MCP-Katalogabzug aus der Produktion
  ziehen (zwei neue Sichten). Einzelheiten `importer.md`, „Der Speicherwächter".

## Phase 4

Metabase: zweistufig (Übersicht über alle Marken → Drill-Down je Betrieb), rollenbasierte Rechte über Metabase-Sandboxing plus Postgres-RLS. Der Round-Table-Regelwerk-Schalter wird ein Dropdown mit `mart.regelwerk` als Werteliste.

---

## ~~Cron-Auftrag für die Auswahllisten einrichten~~ — erledigt (26.07.2026)

Nicht nötig geworden. Der Abgleich hängt jetzt als Nachlauf am Sync-Lauf (`src/sync.ts`) und
passiert damit von selbst, sobald der Importer läuft — kein eigener Zeitplan, nichts
einzurichten. Begründung in `docs/entscheidungen.md`, Beschreibung in `docs/dashboards.md`.


---

## Die Testsuite ist nicht isoliert (gefunden 01.08.2026)

**Symptom.** `src/sync/e2e.test.ts` allein gegen eine Datenbank: 47 von 47 grün.
Dieselbe Datenbank, aber `bun test` über alle sechs Dateien: **23 Fehlschläge**,
fast alle in der Suite „Zugangssperre".

**Nachgewiesen unabhängig von den Änderungen vom 01.08.2026** — mit
zurückgestashten Änderungen und frischer Datenbank treten dieselben 23 auf.

**Ursache, soweit erkennbar.** Die Testdateien teilen sich Datenbank *und*
Mock-Port (`config.LINA_BASE_URL`) und laufen nebenläufig. Eine gesetzte
`sync.zugangssperre` aus einer Datei legt Läufe in einer anderen still — genau
das, wovor der `afterAll`-Kommentar in der Sperr-Suite warnt („Nicht liegen
lassen: eine aktive Sperre würde jeden weiteren Lauf stilllegen — auch die
anderer Testdateien"). Der Hinweis ist da, die Isolation nicht.

**Warum es nicht auffiel.** Ohne `TEST_DATABASE_URL` werden alle
datenbankgebundenen Tests übersprungen — im Normallauf sind es 61 von 159. Grün
heißt hier „nicht ausgeführt", nicht „geprüft".

**Was es kostet.** Der teuerste Teil der Suite ist praktisch nie gelaufen. Beim
Aufräumen am 01.08.2026 fanden sich drei Tests, die schon vorher rot waren,
darunter einer mit einem echten Denkfehler: Er las
`sync.warteschlange ORDER BY posten_id LIMIT 1` und nahm an, der Worker greife
den zuerst eingereihten Posten — tatsächlich griff er Posten 5. Behoben; die
anderen beiden fielen mit Migration 0030 ohnehin weg.

**Was zu tun wäre** (nicht Teil von Stufe 1.1):

1. Je Testdatei eine eigene Datenbank oder ein `--concurrency 1`, damit der
   geteilte Zustand nicht mehr zwischen Dateien wandert.
2. Je Testdatei einen eigenen Mock-Port.
3. Danach die Suite einmal vollständig grün sehen — vorher ist unbekannt, wie
   viele der 23 echte Befunde sind und wie viele reine Kollisionen.

**Bis dahin gilt:** Wer an `sync/` arbeitet, lässt `e2e.test.ts` **einzeln**
gegen eine frische Datenbank laufen. Ein grüner Gesamtlauf ohne
`TEST_DATABASE_URL` sagt über diesen Teil nichts aus.

---

## `datenherkunft.md`, `importer.md` und `datenmodell.md` sind noch LINA-lastig (gefunden 04.08.2026)

Beim Dokumentieren der Inventuren (Migration `0044`) aufgefallen: Alle drei zentralen
Dokumente beschreiben weiterhin fast ausschließlich LINA. `datenherkunft.md` listet in der
Momentaufnahmen-Tabelle sogar noch `wawi:items`, `wawi:orders`, `wawi:suppliers`,
`wawi:inventory` als „aktiv geholt" — diese Endpunkte und ihre Zieltabellen sind seit
Migration `0030` (01.08.2026) gelöscht, weil es LINA-Demodaten waren (AGENTS.md Regel 5).
Der komplette FoodNotify-Importer (`src/foodnotify/`, zehn Migrationen, `0030`–`0044`)
kommt in keiner der drei Dateien als eigenes Kapitel vor — nur `docs/plan-foodnotify.md`
und die Kommentare in `src/foodnotify/*.ts` selbst sind aktuell.

Diese Aufgabe hat gezielt nur das ergänzt, was zu den Inventuren gehört (siehe die neuen
Abschnitte „FoodNotify: Inventuren" in allen drei Dateien) — die veraltete WAWI-Zeile in
`datenherkunft.md` unangetastet gelassen, um nicht in einer Migrationsaufgabe fremde
Abschnitte umzuschreiben. **Wer als Nächstes an FoodNotify arbeitet:** ein eigener Durchgang,
der Stufe 1–3 (Bestellungen, Rezepturen, POS-Zuordnung, Einkauf) in diesen drei Dateien
nachträgt und die WAWI-Zeile entfernt, wäre die Dokumentationsschuld los, die dieser Fund
aufgedeckt hat.

---

## Die Ursache des `numeric field overflow` ist nicht messbar (gefunden 10.08.2026)

Im ersten echten Inventurlauf (Lauf 79, 09.08.2026) scheiterten neun Posten an
`numeric field overflow`, vier Inventuren von Wilma Wunder blieben ungeladen.
Migration `0046` verbreiterte daraufhin die Mengenspalten, `0047` den Preis.

**Die auslösende Zahl kennt niemand.** `fnLaden` schreibt `raw.api_antwort` und
`core.inventurposition` in **einer** Transaktion (`inTransaktion`). Scheitert das
core-INSERT, rollt der raw-INSERT mit zurück — von genau den Antworten, die den
Fehler ausgelöst haben, existiert deshalb keine Rohantwort. Nachgemessen an den
79.750 erfolgreich geladenen Positionen passte alles längst in die alten Spalten:

| Feld | max. Vorkommastellen | alte Spalte |
|---|---|---|
| `theoreticalStockLevelInBaseUnits` | 10 | `numeric(16,4)` → 12 möglich |
| `countedAmountInBaseUnits` | 8 | `numeric(16,4)` → 12 möglich |
| `reviewAmountInBaseUnits` | 8 | `numeric(16,4)` → 12 möglich |
| `pricePerBaseUnit` | 2 | `numeric(14,6)` → **nur 8 möglich** |

Der Preis war die mit Abstand engste Spalte und ist damit der wahrscheinlichste
Kandidat — bewiesen ist es nicht.

**Was den Fund abschließen würde:** Die vier Posten stehen bei zwei bis drei
Versuchen (Grenze `MAX_VERSUCHE` = 4) und laufen nach dem Deployment von `0047`
von selbst nach. Bleiben sie danach als Fehler stehen, ist die Ursache eine
andere — und dann lohnt es, den Raw-Schreibvorgang aus der gemeinsamen
Transaktion zu lösen (eigene Transaktion oder `SAVEPOINT`), damit eine Antwort,
die core sprengt, wenigstens im Raw-Layer landet. Genau dafür ist er da
(AGENTS.md Regel 4: „Der Raw-Layer ist die Versicherung"), und aktuell greift
diese Versicherung im Fehlerfall nicht.

### Nachtrag 12.08.2026: er ist wieder da, und diesmal an anderer Stelle

Lauf 83 meldete `einkaufspreis-nachlauf gescheitert … numeric field overflow`
(`src/sync/einkaufspreis.ts:55`). Das ist **nicht** dasselbe wie oben und hat mit
dem Ladenakte-Import nichts zu tun — der Nachlauf rührt keine der neuen Tabellen
an. Er ist damit vorbestehend und unabhängig, aber er ist neu genug hier, um ihn
festzuhalten.

Der Nachlauf setzt zwei Anweisungen ab; nur `core.gebinde_vereinheitlichen()`
schreibt Zahlen (`migrations/0040_preis_ausreisser.sql:77-82`). Zwei Divisionen
sind ungeschützt:

```
inhalt    = gesamt_menge / (menge * gebinde_menge)     -- 0040:56, nullif faengt nur die exakte Null
preis_neu = summe_preis  / gesamt_neu                  -- 0040:79-80
```

`gesamt_neu` ist `round(menge * gebinde_menge * inhalt_soll, 4)` und damit
mindestens **0,0001**. Eine Position über 10.000 EUR sprengt so die acht
Vorkommastellen von `core.bestellposition.preis_je_einheit numeric(14,6)`. Lokal
liegen drei Positionen ≥ 10.000 EUR, die grösste bei 124.500 EUR — geteilt durch
0,0001 sind das 1,2 Milliarden.

**Damit ist es diesmal messbar**, anders als beim Fund vom 10.08.: der Nachlauf
liest vorhandene Zeilen, es gibt also keine verlorene Rohantwort. Die
auslösende Zeile findet:

```sql
SELECT bestellposition_key, menge, gebinde_menge, summe_preis,
       round(menge * gebinde_menge * inhalt_soll, 4) AS gesamt_neu
  FROM core.bestellposition
 WHERE round(menge * gebinde_menge * inhalt_soll, 4) > 0
   AND summe_preis / round(menge * gebinde_menge * inhalt_soll, 4) >= 100000000
 ORDER BY 5 ASC LIMIT 20;
```

Der Nachlauf ist bewusst so gebaut, dass sein Scheitern den Import nicht
entwertet („der Import bleibt gültig", `einkaufspreis.ts:55`) — es eilt also
nicht. Zu entscheiden ist, ob die Spalte breiter wird oder ob ein Ausreisser mit
absurd kleiner Menge gar keinen Einheitspreis bekommen soll. Das Zweite ist
vermutlich richtig: ein Preis je Einheit von 1,2 Milliarden ist keine Zahl,
sondern ein Datenfehler, und ihn zu speichern hiesse, ihn zu glauben.

### Widerruf 12.08.2026: die Erklärung oben ist nachgemessen falsch

~~Eine Position über 10.000 EUR sprengt die acht Vorkommastellen.~~ Der Absatz
darüber bleibt als Irrweg stehen, weil er zweimal geschrieben wurde und beim
dritten Mal wieder plausibel klingen würde. Er ist es nicht.

Lauf 84 meldete denselben Fehler erneut. Nachgemessen auf dem lokalen Bestand:

| Grösse | grösster Wert | Grenze der Spalte | Abstand |
|---|---|---|---|
| `gesamt_neu` → `gesamt_menge numeric(14,4)` | 1.800.000 | 10.000.000.000 | Faktor 5.500 |
| `summe_preis/gesamt_neu` → `preis_je_einheit numeric(14,6)` | 46.200 | 100.000.000 | **Faktor 2.165** |

Kein einziger Satz kommt der Grenze nahe; beide Funktionen laufen hier fehlerfrei
durch (`gebinde_vereinheitlichen()` 50.733 Zeilen, `preis_ausreisser_markieren()`
8.297). Die Vermutung war eine Rechnung auf dem Papier, keine Messung.

**Der Grund, warum sie sich nicht widerlegen liess: es ist nicht dieselbe
Datenbank.** `sync.lauf` endet lokal bei Lauf **74**, die letzte Rohantwort
stammt vom **08.08.2026 17:52**. Lauf 83 und 84 stehen hier nicht. Der Zeitplan
schreibt gegen einen anderen Bestand als den, gegen den in dieser Umgebung
gemessen wird — vgl. `DATABASE_URL` in [[deployment-hetzner-stand]].

**Was daraus folgt, und zwar über diesen Fehler hinaus:** jede Zahl, die in
dieser Umgebung gemessen wird, beschreibt den Stand vom 08.08.2026. Das gilt
auch für die Fremdeinkaufs- und Preiszahlen aus 0055/0056. Die Logik ist davon
unberührt, die Beträge sind es nicht.

**Der eigentliche Mangel ist der `catch`.** `String(e).slice(0, 300)` macht aus
einem Postgres-Fehler die vier Wörter `error: numeric field overflow` und wirft
alles weg, was die Frage beantwortet hätte: `code`, `where` (die PL/pgSQL-Zeile,
also welche der beiden Funktionen und welche Anweisung), `detail`, `table`,
`column`. Zwei Läufe lang wurde deshalb geraten statt gelesen. Solange das so
bleibt, ist der nächste Lauf wieder nur ein Gerücht — hier steht bewusst kein
Fix, weil er ohne Zugriff auf den echten Bestand nicht prüfbar wäre.

---

## Round-Table-Map: was nach der Messreihe vom 11.08.2026 übrig ist

Die Fassung für den Fachbereich steht in `docs/datenlage-round-table.html` (und als PDF
daneben). Hier nur, wer was klären muss. **Sieben Punkte, die zunächst als offen galten, sind
es nicht** — sie haben sich durch Nachmessen und Bauen erledigt, nicht durch Freigaben; siehe
[`befunde-datenlage.md`](befunde-datenlage.md).

### Zuerst: sechs Messaufrufe, die Eugene starten muss

`bun run lina-fragen d1` bis `d6`. Je ein lesender Aufruf, nicht aus der Agentenumgebung
(Regel 7a). Sie entscheiden, **welche der Rechteanfragen überhaupt gestellt werden muss** —
solange sie nicht gelaufen sind, ist jede Aufwandsschätzung geraten.

| | entscheidet |
|---|---|
| `d1` Kassenjournal | Rechtefrage (403) oder Aufwandsfrage (200)? Der einzige Punkt der Rechteliste, bei dem wir nicht wissen, ob es einer ist |
| `d2` Bericht 107 je Betrieb | ob Kapitel 2.3 (Schichtebene) erfüllbar ist. 2.1 hängt nicht mehr daran |
| `d3` Reservierungs-Schnittstelle | wie groß die OpenTable-Anbindung werden muss |
| ~~`d4` Wetteranalyse~~ | **entschieden am 20.08.2026: wird nicht gemessen.** Auch im besten Fall liefert LINA eine *Tages*-Wetterlage — damit kein Stundenraster, kein Gastro-Fenster, keine Historie ab 2018 und ein weiterer undokumentierter HTML-Endpunkt. Die externe Quelle (Bright Sky auf DWD-Messdaten) kann alles davon. Begründung in `entscheidungen.md`, E4 — dort steht auch, warum die im Plan genannte Begründung nicht mit `src/messen.ts` übereinstimmte |
| ~~`d5` Hauptsparten-Filter~~ | **gemessen am 23.10.2026: der Filter greift.** 44 von 44 Betrieben treffen den Speisenumsatz der Woche je offenem Tag exakt (`lina-api-inventar.md`, Abschnitt `hauptsparten`). Der Speisen-/Getränke-Anteil je Stunde ist für zwei Konzernaufrufe am Tag zu haben — ~~offen ist jetzt der **Bau**: `core.zeitzonenbericht_stunde` braucht eine `hauptsparte_key`-Spalte (NULL = gesamt, wie `core.umsatzbericht_tag`), zwei Registereinträge, eine Sicht Stunde × Sparte~~ **gebaut in `0137` am 23.10.2026**, aber als eigene Tabelle `core.zeitzonenbericht_stunde_sparte` und nicht als Spalte (Begründung in `entscheidungen.md`), mit `mart.umsatz_stunde_sparte` und `mart.umsatz_zeitfenster_sparte`. **Offen bleiben:** (1) ~~die Metabase-Karte auf ⑪ Zeitfenster~~ **erledigt am 23.10.2026**: drei Karten auf „Umsatz — Struktur“ (`st_stunde_sparte`, `st_fenster_sparte`, `st_abend_sparte_betrieb`) und der Ladestand `dq_stunde_sparte` auf „Datenqualität und Import“ (`dashboards.md`) — ein Dashboard ⑪ gibt es nicht; nach Metabase übertragen sind sie erst mit dem nächsten `uebernehmen.ts`; (2) die sechs Wilma-Betriebe ohne Zeitzonen in LINA (Bochum, Freudenstadt, Karlsruhe, Nürnberg, Speyer, Viernheim) — eine LINA-Konfiguration des Fachbereichs, nicht unsere; für die Abendfrage nicht nötig, der Stundenbericht kennt keine Zonen; (3) die Antwort an den Fachbereich, sobald der Backfill Januar–September 2026 durch ist — die Historie läuft nachts neueste Tage zuerst, die erste Nacht sollte für 2026 reichen; vorher `mart.umsatz_stunde_sparte_pruefung` für den Zeitraum ansehen (`befund = 'nicht geladen'`), nicht aus der Lücke auf null schließen. Anlass: Fachbereichsfrage Abendgeschäft Wilma 18–20 / ab 20 Uhr nach Speisen und Getränken, mit dem Bestand nicht beantwortbar |
| `d6` Yext `USER_NAME` | ob 3.1 auf Personenebene geht, ohne Bounti |

### An LINA beziehungsweise Concept Family (Rechte)

* ~~**Eigener API-Schlüssel bei LINA anfragen**~~ — **entschieden am 11.08.2026: wird nicht
  angefragt.** Eugene will LINA aus politischen Gründen nicht ansprechen. Die Sache ist
  damit erledigt, nicht offen, und gehört nicht wieder auf die Liste.

  Der Vollständigkeit halber, weil die Erhebung es zutage gefördert hat: es gäbe die
  Schnittstelle. „Sell & Pick" trägt die Scopes *Artikelstammdaten schreiben*,
  *Journaldaten Kasse lesen*, *Personalstammdaten und Kosten lesen* und *BWAs und SuSas
  lesen* — technisch also genau das, wofür wir HTML parsen. **Die Konsequenz ist trotzdem
  keine Anfrage, sondern HTML-Parsing**, und der Parser ist entsprechend gebaut: über
  stabile Zeilennummern statt über Beschriftungen, mit harten Strukturprüfungen, die laut
  scheitern statt still Falsches zu schreiben (siehe `entscheidungen.md`). Regel 7a bleibt
  damit ebenfalls in Kraft — der Lauf gehört ins Terminal des Nutzers oder in den Container.
* **Zwei LINA-API-Schlüssel gehören rotiert** (Sell & Pick, Bounti). Sie stehen im Klartext
  im Stammdatenblatt jedes Betriebs und waren dadurch kurzzeitig in einer Fixture-Datei
  dieses Repositories; die Datei wurde vor dem Commit geschwärzt, die Werte sind nirgends
  persistiert. **Das ist Selbstbedienung, keine Anfrage:** in der Ladenakte unter Stammdaten
  gibt es je Schlüssel „Löschen" und darunter das Formular zum Neuanlegen. Wer rotiert, muss
  vorher wissen, wo die alten Schlüssel im Einsatz sind — Sell & Pick und Bounti laufen
  produktiv, ein Austausch ohne Absprache mit denen legt die Anbindung lahm.
* **Dienstplan freigeben** — Bedarf ist deutlich kleiner geworden: die Ist-Stunden haben wir,
  die **Soll**-Stunden je Tag und Bereich stehen im Tagesbudget der Ladenakte. Der Dienstplan
  bringt nur noch die **Schicht- und Personenzuordnung** für 2.3.
* **Mitarbeiter-Stammdaten** — für 4.2 auf Personenebene und die Fluktuationsrate.
  **Wieder offen seit 29.09.2026, Rechtefrage an Concept Family** (Korrektur 10).
  ~~→ **erledigt am 24.08.2026, es war nie eine Rechtefrage** (oder ist es seit Juli nicht mehr): das Menü meldet für alle fünf
  Personal-Einträge `access=true`, siehe `lina-api-korrekturen.md`, Korrektur 6. Der Punkt
  verlässt diese Liste und steht ab jetzt unter *Bounti → Punkt 4* als **Aufwandsfrage**: die
  Adresse der Datenquelle ist noch zu finden.~~ Betrifft zwei Kennzahlen — „Fluktuationsraten“
  (Ebene Laden) und Kapitel 4.2 auf Personenebene.
* **Bericht 118** — inzwischen der *vierte* Weg zum Wareneinsatz und damit der am wenigsten
  dringende.

~~**Betriebskontext lesend umschalten**~~ — weitgehend erledigt: die Ladenakte adressiert
Betriebe über einen Laden-Hash ohne Mandantenwechsel, und Sitzplätze, Fläche und
Gesellschafter stehen im Stammdatenblatt. Offen bleibt davon nur, ob **Einkaufspreise je
Betrieb** anders zu holen sind — was durch das Belegarchiv ohnehin an Bedeutung verliert.

### An den Steuerberater

* **Gesamtpersonalkosten inklusive GF** als BWA-Position, und ob „Personalkosten ohne GF" die
  Lohnnebenkosten enthält. Letzteres geht auch in unseren zurückgerechneten Stundenlohn ein.

### An Concept Family (Pflege — Listen liegen fertig vor)

* **Neun Betriebe ohne Standort *und* ohne Yext-Zuordnung** (`mart.kalender_fehlend`) —
  es ist dieselbe Liste, angeführt vom umsatzstärksten Betrieb der Gruppe. Ein Arbeitsgang.
* **Aktionsstamm bereinigen** — drei Kampagnen behalten, ein Testeintrag mit 47.500 € und
  ein leerer stillzulegen, sieben umzubenennen.
* **Aktionsartikel bestätigen** — Kandidatenlisten liegen bei, ausgewiesen als **unsicher**.
  Nicht automatisch übernehmen: die Probe gegen LINAs bekannten Aktionsumsatz traf zu 104 %,
  358 % und 61 %.
* **Soll-Wareneinsatz für Deutsche Konzepte und Wilma Wunder** — Enchilada (84,4 %) und
  Aposto (67,0 %) sind gepflegt. Bei Deutsche Konzepte fehlen zusätzlich die Warengruppen
  (78,2 % ohne).
* **Gästezählung in 16 Betrieben** — meist kein Defekt, sondern ein laufender Rollout. Muss
  vor dem ersten Report erklärt sein, sonst wird eine Einführung als Rückgang gelesen.
* **84 Betriebe ohne laufendes Geschäft** (`mart.betrieb_status`) — 39 geschlossen, 18 ohne
  Geschäft, 17 verwaltend, 6 inaktiv, 4 Test.
* **Getränkefachgroßhändler je Betrieb: 13 von 141 gepflegt, ein Erhebungsname ohne Betrieb**
  („Carls Brauhaus"). Die Erhebung „GFGH Q2 2026.xlsx" kam mit 8,7 % gefüllten Preiszellen
  zurück; nachgefordert wird sie nicht, abgeleitet wird aus den Rechnungen. Arbeitslisten und
  die Fragen, die dabei übrig bleiben, stehen im Abschnitt „Die GFGH-Erhebung kam leer
  zurück" am Ende dieser Datei.
* **Eröffnungs- und Schließungsdatum** — fehlen ganz. ~~Fläche, Sitzplätze~~ stehen im
  Stammdatenblatt der Ladenakte (Karlsruhe: 632 Plätze, 339 qm). Zu prüfen bleibt, ob die
  Kapazitätstabelle bei **allen** Betrieben gepflegt ist oder nur bei den zwei gemessenen.

### Fachliche Festlegungen

* **Ziel-Rendite, Zielkorridor Personalkosten, Umsatzplan** — nie festgelegt.
* **Ampelschwelle Personalkosten** — steht seit Phase 1 offen. Bei 28/32 leuchtet fast alles
  rot; im Excel war das genauso. Eine Ampel, bei der alles rot ist, steuert nicht mehr.
* **Marktvergleich real oder nominal** — dreht das Vorzeichen. Läuft vorerst nominal.
* **Die sieben Zeitfenster** — Vorschlag steht in `manual.zeitfenster`, auf vollen Stunden.
* **„Zusatzverkäufe" und „Reklamationen" definieren** — drei gemessene Vorschläge liegen vor.
* **Ist „Betriebsergebnis" derselbe Zähler wie EBIT?** Unsere Rendite ist geprüft
  (EBIT ÷ Umsatz, 6.289 Betriebsmonate, Abweichung 0,003 pp). Der Wilma-Wunder-Report, gegen
  den verglichen werden sollte, **liegt nicht im Repository**.

### Neu auf unserer Seite (keine Anfrage, Arbeit)

Aus der Ladenakte-Erhebung, [`lina-api-inventar-ladenakte.md`](lina-api-inventar-ladenakte.md):

* **Langfrist-BWA holen** — 77 Zeilen über 207 Monatsspalten, ein Aufruf je Betrieb. Bringt
  Miete, Mietnebenkosten, Energie, Abschreibungen, Franchisegebühr, Krankheit/Urlaub
  getrennt, Delivery-Anteil und fünf Ergebniszeilen. Günstigste Quelle im ganzen Projekt.
* **Stammdatenblatt holen** — Sitzplätze, Tische, Fläche je Bereich; Gesellschafter; Plan-BWA
  (77 × 12); **Tagesbudget mit Plan-Stunden je Tag und Bereich** (366 Zeilen/Jahr).
* **Belegmetadaten abziehen** — **mindestens 593.314 Belege** — alle 131 Betriebe gezählt (109 mit Daten,
  22 leer), aber nur acht der vierzehn Belegarten, also eine Untergrenze, davon 394.552 Eingangsrechnungen. 621 der 1.048 (Betrieb, Belegart)-Paare sind
  nicht leer, daraus **3.366 Listenseiten** bei 200 Zeilen je Seite. Laufzeit hängt am Takt:
  bei den 4–6 s der laufenden `.env` rund **4,7 Stunden**, bei 1,5–4 s rund 2,6. Ob `length`
  über 200 hinaus geht, ist **ungemessen** — bei 1.000 wären es 1.099 Seiten.
  Kein PDF nötig; `zuordnungFibu` ist der WE-Split an der Rechnung.
  Einzelwerte je Betrieb: [`ladenakte-bestand.csv`](ladenakte-bestand.csv).
* **Harte Sperre gegen Linkverfolgung einbauen** — im Ladenakte-Baum ist *Löschen ein GET*.
  `delete`, `edit`, `upload`, `add`, `set` als Pfadsegmente verbieten, Positivliste statt
  Crawler. Das gehört in den Code, nicht in einen Kommentar.
* **Lohn-Zweig vom Abzug ausnehmen**, bis Zweck und Freigabe benannt sind — dort liegen
  Ausweisdokumente, Geburtsurkunden, Krankmeldungen und Pfändungen.

### Nicht offen, nur noch nicht dran

* **FoodNotify Stufe 2 und der Inventur-Import** sind gebaut und ungestartet. Sie konnten
  nicht aus der Agentenumgebung gestartet werden (`bun run sync` arbeitet LINA und FoodNotify
  in einem Prozess ab, Regel 7a). Obergrenze gemessen: 42 Amadeus-Kostenstellen in 21
  Betrieben mit 33,9 % des Umsatzes, **davon 31 bei Wilma Wunder** — genau der Marke mit
  6,7 % `fixer_we`. Start: `bun run einreihen --foodnotify`, dann
  `--foodnotify-inventuren`, dann `bun run sync`.
* **BWA-Buchungsverzug** — noch nicht messbar, `core.kennzahlen_monat` führt erst acht Tage
  Momentaufnahmen. Braucht keine Anfrage, nur drei Monate Zeit.
* **Lokale Events** — keine automatisierbare Quelle; dafür sieht die Map ein manuelles
  Freifeld vor. Feiertage und Ferien sind seit Migration `0051` erledigt.

### Ladenakte-Import — was nach dem ersten Lauf zu prüfen ist

Der Lader steht und ist gegen echte Fixtures geprüft. Offen bleibt, was sich erst am
laufenden Bestand zeigt:

* **`sachkonto` ist in allen bisher gesehenen Antworten leer.** `cost_account`,
  `cost_account7` und `cost_account0` waren in fünf geprüften Betrieben durchgängig `0`.
  Entweder pflegt Concept Family sie nicht, oder sie stehen woanders. Solange das so ist,
  bleibt `mart.sachkonto_monat` leer — und die Kostenkontenauswertung, die eines der
  Argumente für den ganzen Abzug war, trägt nicht. **Nach dem ersten Lauf messen:**
  `SELECT count(*) FROM core.buchungsbeleg WHERE sachkonto IS NOT NULL`.
* **Der Lieferant ist nur teilweise erschlossen.** Im Fixture 27 von 61. Was die
  Lieferantenkonzentration aussagt, hängt davon ab, wie hoch die Quote im Gesamtbestand
  ist. Vor der ersten Auswertung zählen, nicht schätzen.
* **Ein Fixture aus einem grossen, vollständig erschlossenen Ordner fehlt.** Die vorhandenen
  Fixtures sind klein (61 Belege) und stammen von einer Beteiligungsgesellschaft. Ob ein
  Ordner mit 12.000 Zeilen dieselbe Struktur liefert, ist gemessen (Feldliste identisch),
  aber nicht als Test abgesichert.
* **Die Token-Obergrenze ist unbekannt.** Gemessen sind 172 s Gültigkeit, angesetzt sind 90 s.
  `bun run lina-fragen d9` misst die Obergrenze über sieben Minuten. Bis dahin gilt: der Client
  holt bei unbrauchbarer Antwort einmal neu, das trägt auch ohne die Messung.
* **Sechs Belegarten wurden nie gezählt** (16, 3968, 3969, 3971, 3972, 3976). Der Abzug holt
  sie, aber `manual.belegarchiv_soll` führt für sie 0 — sie werden deshalb **nicht
  eingereiht**. Nach dem ersten Lauf einmal von Hand zählen und den Sollbestand ergänzen,
  sonst fehlen sie dauerhaft.

### Nach dem ersten Lauf neu dazugekommen (12.08.2026)

* **28 Betriebe lieferten 77 BWA-Zeilen und keinen einzigen Wert** — nichts wurde
  geschrieben. Der Parser ist nicht die Ursache: hätte er eine Kopfzeile falsch gelesen,
  wäre die Spaltenzahl gegenüber den Datenzeilen verstimmt und der Posten an der Prüfung in
  `src/ladenakte/html.ts:197-201` gescheitert. Er ist es nicht, also hatten alle 77 Zeilen
  ebenfalls exakt so viele Wertzellen wie die Kopfzeile Monate nennt.
* **Die 680 Monatsspalten lösen sich auf, und zwar unangenehm sauber.** Von 01/1970 bis
  08/2026 sind es inklusive **genau 680 Monate**. Auch jede andere beobachtete Zahl passt:
  80 = ab 01/2020, 11 = ab 10/2025. Die Spaltenzahl ist also immer die Spanne vom
  Betriebsstart bis heute — und `680` heisst schlicht **„LINA kennt kein Startdatum für
  diesen Betrieb und hat die Unix-Epoche genommen"**. Das betrifft 13 Betriebe.
  Zu klären: ob diese 13 wirklich keine BWA haben (Holding, nie eröffnet, geschlossen) oder
  ob das fehlende Startdatum in LINA auch die BWA-Berechnung selbst lahmlegt. Das Zweite
  wäre ein Pflegethema bei Concept Family, kein Fehler bei uns.
* **Wie viele Belegordner der NUL-Fehler wirklich gekostet hat, ist unbekannt.** 14
  Fehlerzeilen sind nicht 14 Ordner — die Wiedervorlage liegt bei 2,5 bis 7,5 Minuten und
  der Lauf dauerte 2 h 14 min, derselbe Ordner kam also mehrfach dran. `src/sync/worker.ts:576`
  loggt als einzige der drei Fehlerzeilen weder `postenId` noch `versuche`. **Kleine
  Nacharbeit, die das dauerhaft löst:** diese Logzeile um `postenId` und `versuche`
  ergänzen, so wie es die beiden anderen Fehlerwege tun.
* **`zellenMitWert` zählt Nullen nicht mit.** Ein Betrieb, dessen BWA ausschliesslich echte
  gebuchte Nullen enthält, gilt damit als „ohne Werte" und wird gar nicht geschrieben —
  obwohl der Kopfkommentar von `src/ladenakte/laden.ts` die Unterscheidung zwischen „keine
  Zeile", „NULL" und „0,00" ausdrücklich als tragend führt. Praktisch dürfte das niemanden
  treffen (eine BWA aus 5.236 echten Nullen gibt es nicht), aber die Zählung widerspricht
  der eigenen Regel. Beim nächsten Anfassen geradeziehen.

**Die eine Abfrage, die das meiste davon entscheidet** — sie braucht die Datenbank des
Containers, weil der Rohtext dieser Seiten nur dort liegt:

```sql
SELECT (parameter->>'linaBetriebId')::int AS betrieb,
       (length(payload_text) - length(replace(payload_text, '</tr>', ''))) / 5 AS zeilen_im_html,
       payload_text ~ '01/70'                                   AS faengt_bei_der_epoche_an,
       payload_bytes
  FROM raw.api_antwort
 WHERE endpunkt = 'la:bwa_longterm'
 ORDER BY payload_bytes DESC;
```

---

## Die GFGH-Erhebung kam leer zurück — was das offen lässt (12.08.2026)

Nachgemessen am 12.08.2026 an „GFGH Q2 2026.xlsx": 88 Betriebsspalten, 79 Produktzeilen,
**607 von 6.952 Preiszellen gefüllt (8,7 %)**, ein GFGH-Name in 14 von 88 Spalten, 44 Spalten
ganz ohne Angabe. Entschieden ist, nicht nachzufordern, sondern aus den Rechnungen abzuleiten
(Migration `0055_lieferantenfreigabe.sql`; Begründung in [`entscheidungen.md`](entscheidungen.md),
Aufbau in [`datenmodell.md`](datenmodell.md), Messwerte in
[`befunde-datenlage.md`](befunde-datenlage.md)). Hier steht nur, was dabei für andere übrig
bleibt.

### An Concept Family

* **„Carls Brauhaus" gibt es unter diesem Namen nicht in `core.betrieb`.** Es ist der einzige
  der 14 Erhebungseinträge, der nicht geladen werden konnte (Erhebung nennt „Dinkelacker ja/
  GLH nein"). Entweder fehlt der Betrieb in LINA, oder die Erhebung fragt jemanden ab, der
  nicht zum Bestand gehört — das gehört geklärt, nicht geraten. **Es waren zwei Fälle; seit dem
  12.08.2026 ist es einer**: „Wilma Wunder Markt Mainz" ist vom Nutzer als „Gastronomie am
  Markt Mainz GmbH" bestätigt, die Zeile steht jetzt in der Saat und nicht mehr als
  auskommentierter Vorschlag daneben.
* **Drei Betriebe bestellen über FoodNotify, existieren aber nicht in `core.betrieb`** — Riegele
  Wirtshaus (samt Produktionsküche), Zum Augustiner Rosenheim, Enchilada Darmstadt.
* **Zwei Betriebe bestellen gegen ihren eigenen Status.** „Aposto Wuppertal II" bestellt bis
  02.08.2026; der plausible Betrieb 18 („Aposto Wuppertal – Alter Papierfabrik") steht auf
  `ohne_geschaeft`. „Aposto Aachen – Alte Post" zeigt auf die Betriebe 3 und 71, beide
  `geschlossen` — dazu passt der letzte Beleg vom 28.08.2024. Eines von beiden ist falsch,
  der Status oder die Bestellung.

### Auf unserer Seite: 25 Kostenstellen ohne Betrieb

Nachgemessen am 12.08.2026: **25 von 152 Kostenstellen (16,4 %) haben keinen `betrieb_key`**,
18 davon mit Bestellungen. `mart.fremdeinkauf` filtert auf `betrieb_key IS NOT NULL` und
verliert dadurch **1.127.133 €** über die ganze Historie (3,1 % des Bestellvolumens), 313.770 €
davon aus den letzten 12 Monaten. Es sind fast durchweg echte Betriebe (7 Betriebe, 1.095.156 €)
und nur zu einem Rest Testbetriebe (4 Betriebe, 31.977 €).

Für die GFGH-Frage kostet das genau dort am meisten, wo sie gestellt wird: **GLH Getränke
Logistik Heilbronn liegt mit 84.336 € auf nicht zugeordneten gegen 89.442 € auf zugeordneten
Kostenstellen** — knapp die Hälfte des GLH-Volumens fällt aus der Sicht heraus. Drei Lieferanten
sind darin überhaupt nicht sichtbar (abels fruechtewelt 145.391 €, intergast deutschland 307 €,
„test 1" 3 €).

Es fehlen dabei **immer ganze Betriebe, nie einzelne Bar- oder Küchen-Kostenstellen** eines sonst
zugeordneten Betriebs (für alle 15 betroffenen `restaurant_name` gilt: null zugeordnete
Kostenstellen). Zwei davon sind reine Zuordnungslücke und sofort behebbar: **„Lehners
Karlsruhe" (107) und „Lehners Wirtshaus Rastatt GmbH" (108) existieren, sind `operativ` und
haben null Kostenstellen.** Sie zählen deshalb zugleich fälschlich als „nie FoodNotify" — auf
die Zahlen im nächsten Abschnitt wirkt sich das nicht aus, weil ihre letzten Bestellungen von
2023 und 2022 stammen.

### Der blinde Fleck ist kleiner und schlimmer als „51 von 141"

Die 51 ist richtig gezählt, der Nenner führt in die Irre: in den 141 stecken 39 geschlossene,
18 ohne Geschäft, 17 verwaltende, 6 inaktive und 4 Testbetriebe. **Operativ sind 57, davon
haben 43 FoodNotify-Daten der letzten 12 Monate und 14 nicht** (nachgemessen 12.08.2026).
Diese 14 sind 24,6 % der operativen Betriebe, tragen aber **30,0 % des operativen Umsatzes
(33.530.901 € von 111.868.092 €)**, und zehn von ihnen sind „Deutsche Konzepte". Der blinde
Fleck ist damit fast eine ganze Marke und kein Streuverlust — für diese Betriebe ist das
Belegarchiv nicht die zweite Quelle, sondern die einzige.

### Arbeitsliste: die nicht eingeordneten Lieferanten

`mart.lieferant_freigabe_stand` führt am 12.08.2026 **112 Dachnamen ohne Einordnung, zusammen
6.330.827 €** über die ganze Historie; 69 davon haben seit 08/2025 noch eine Bestellung. In
`mart.fremdeinkauf` sind es für die letzten 12 Monate **71 Lieferanten, 33 Betriebe,
1.116.877 € — 8,3 % des Volumens** (die Arbeitsliste zählt zwei weniger, weil GLH und WIGEM
dort als GFGH stehen und nur bei Betrieben ohne hinterlegten GFGH als „nicht eingeordnet"
gelten). Der Betrag sinkt mit jeder nachgetragenen Freigabe: am Vormittag desselben Tages
waren es noch 1.175.609 €.

| Lieferant (Dachname) | Netto gesamt | Betriebe | letzter Beleg |
|---|---|---|---|
| transgourmet de | 2.654.937 € | 27 | 09.01.2025 |
| FFD Frisch Fruchtig Delp | 621.398 € | 41 | 24.07.2026 |
| getraenke keller | 488.072 € | 2 | 02.08.2026 |
| fruchthof nagel | 426.926 € | 4 | 20.03.2026 |
| trinkkontor | 302.816 € | 3 | 03.08.2026 |
| brauhaus pforzheim | 229.625 € | 2 | 03.08.2026 |
| Splendid Drinks | 161.398 € | 2 | 30.07.2026 |
| lisa mai getraenke gmbh und co kg | 151.690 € | 1 | 02.08.2026 |

**Der größte Posten ist vermutlich kein Posten mehr.** Transgourmet steht mit 2,65 Mio. € an
der Spitze, der letzte Beleg ist vom **09.01.2025** — 27 Betriebe, dann nichts mehr. Entweder
abgelöst oder in einen anderen Namen gewandert; das gehört geprüft, bevor jemand die Liste von
oben abarbeitet und die halbe Zeit in einen erledigten Fall steckt.

### Vier der acht offenen GFGH stehen schon in FoodNotify

Der Kommentar in `0055` sagt, die acht Betriebe mit `dach_name IS NULL` hätten „einen Haendler
genannt, der in FoodNotify nicht vorkommt". Nachgemessen am 12.08.2026 stimmt das für vier
nicht — sie sind ohne das Belegarchiv auflösbar, mit je einer Zeile in
`manual.kreditor_gruppe` und einem `dach_name`:

| Betrieb | Erhebung nennt | in FoodNotify als | Netto | letzter Monat |
|---|---|---|---|---|
| Aposto Aalen | Getränke Keller | `getraenke keller` | 355.230 € | 08/2026 |
| Wilma Wunder Dresden | Hubauer Getränkefachgrosshandel | `hubauer getraenke gmbh` | 83.237 € | 08/2026 |
| Wilma Wunder Recklinghausen | Getränke Weidlich | `getraenke weidlich` | 7.138 € | 07/2026 |
| Enchilada Kempten | Allgäuer Getränkeservice & C+C Oberallgäu | `c c oberallgaeu lang steudler gmbh` | 1.608 € | 02/2024 |

Nebenbefund: **Enchilada Aalen kauft ebenfalls bei Getränke Keller** (132.842 €), hat aber
keinen Erhebungseintrag — die Erhebung erfasst weniger, als die Rechnungen zeigen.

Ein Fall ist ausdrücklich **nicht** aufzulösen: Enchilada Nürnberg nennt „Trinkkartell/Tucher",
`trinkkartell` steht in FoodNotify — aber bei **Wilma Wunder Nürnberg** (8.618 €). Gleiche
Stadt, anderer Betrieb. Hermann Wecken, Getränke Staude und Getränke Express kommen gar nicht vor;
diese drei brauchen das Belegarchiv.

### Zwei Wartestände

* **Das Belegarchiv ist noch leer.** `core.buchungsbeleg`: **0 Zeilen** am 12.08.2026. Alles
  oben ist FoodNotify allein — die zweite Hälfte der Ableitung existiert als Sicht, aber nicht
  als Bestand. Der Abzug muss nicht freigeschaltet werden: `aktiv:false` an den
  Ladenakte-Endpunkten ist **keine Sperre** (`AKTIVE_ENDPUNKTE` filtert nur `ENDPUNKTE`;
  eingereiht wird von `ladenakteNachfuellen()` in `src/sync/nachfuellen.ts`, das den Flag nicht
  liest). Er startet beim nächsten Sync-Lauf von selbst; siehe oben „Belegmetadaten abziehen".
* **Weg B entscheidet über die eigentliche Frage der Erhebung.** Die Excel war im Kern eine
  *Preis*erhebung, artikelgenau. Weg A des Belegarchivs liefert Belegkopf, Lieferant, Sachkonto
  und Nettobetrag — **keinen Artikel, keinen Einzelpreis**. Weg B
  (`/finanzen/document/filelistByBelegart`) hätte ihn, wurde am 11.08.2026 wegen 131
  Mandantenwechseln verworfen. Die Wiedervorlage steht ausformuliert in
  [`entscheidungen.md`](entscheidungen.md) („Offen: Weg B des Belegarchivs liegt durch die
  gescheiterte Erhebung wieder auf dem Tisch"). Offen bleibt hier nur, **wer und wann** — es ist
  eine Entscheidung über Regel 1 (Zustandsänderung in LINA), nicht über Laufzeit, und solange
  sie aussteht, gibt es auf die Preisfrage überhaupt keine Antwort.


---

## Nachtrag 12.08.2026: die Arbeitsliste ist jetzt eine Verdachtsliste

Der Block oben beschreibt die nicht eingeordneten Lieferanten als Pflegeaufgabe ohne
Befundcharakter. Seit der Umstellung auf zwei Zustände (Begründung in
[`entscheidungen.md`](entscheidungen.md)) **sind es Befunde**: 71 Lieferanten, 33 Betriebe,
1.116.877 EUR in zwölf Monaten.

An der Arbeit ändert das nichts, an der Dringlichkeit schon. Reihenfolge nach Volumen:

1. **Trinkkontor** (141.753 EUR, 3 Betriebe) und **Getränke Keller** (134.626, 2) — beides
   Getränkehändler. Entweder sie sind der GFGH dieser Betriebe, dann gehören sie nach
   `manual.gfgh_betrieb`, oder sie sind es nicht, dann ist es ein Befund.
2. **GLH** (99.531, 3 Betriebe **ohne** Hinterlegung) — bei zwei anderen Betrieben ist GLH der
   eingetragene GFGH. Hier ist die Frage konkret beantwortbar.
3. **Segafredo Zanetti** (32.153, 7 Betriebe) — Kaffee gegen die Darboven-Freigabe.
4. Brauereien und Winzer eintragen, damit sie aus der Liste verschwinden.

Ausserdem offen und unverändert: „Carls Brauhaus" hat keine Zeile in `core.betrieb`, und
acht der 13 GFGH-Zeilen tragen keinen aufgelösten Dachnamen.

---

## Erledigt 12.08.2026: der `numeric field overflow` ist gefunden — es war die Menge

Der Punkt weiter oben („Die Ursache des `numeric field overflow` ist nicht messbar") ist
abgeschlossen. Er hat **zwei falsche Erklärungen** überlebt, und beide entstanden aus
demselben Grund: gemessen wurde auf der falschen Datenbank. Sobald der Zugang zur
Produktionsdatenbank stand (Tunnel, siehe `deployment-hetzner-stand` im Gedächtnis), war es eine
Abfrage.

**Es ist nicht der Preis.** Der grösste entstehende Preis je Einheit liegt bei 46.200 gegen
eine Spaltengrenze von 100.000.000 — Faktor 2.165 Luft.

**Es sind genau zwei Zeilen, und die Packungsgrösse wird quadriert:**

| Ware | menge | gebinde_menge | inhalt_soll | gesamt_neu |
|---|---|---|---|---|
| Knusperschnitzel Homestyle | 4 | 432.000 | 432.000 | **746.496.000.000** |
| Kalbsschnitzel roh paniert | 2 | 198.000 | 198.000 | 78.408.000.000 |

Dieselbe Ware wird zweierlei gebucht: die meisten Betriebe tragen die Packungsgrösse in
`gesamt_menge` und lassen `gebinde_menge` auf 1 — daraus wird der Modus `inhalt_soll` =
432.000. Diese Zeile trägt sie in `gebinde_menge`. `menge × gebinde_menge × inhalt_soll`
multipliziert sie dann mit sich selbst. `gesamt_menge numeric(14,4)` fasst zehn
Vorkommastellen.

Eine Zeile brachte drei Läufe lang den ganzen Nachlauf zu Fall — **samt
`core.preis_ausreisser_markieren()`, das danach gar nicht mehr lief.** Auf der Produktionsdatenbank
ist die Ausreisserprüfung also seit Lauf 83 nicht mehr durchgelaufen.

**Migration 0060** prüft, ob das Ergebnis in die Spalte passt. Verworfene Korrekturen
gelten als unentscheidbar (`menge_unstimmig = true`, `preis_je_einheit = NULL`), nicht als
unverändert. Gegen die Produktionsdatenbank nachgerechnet: **79.768 Korrekturen werden geschrieben,
2 verworfen.**

**Der `catch` wirft die Beweise nicht mehr weg.** `src/sync/einkaufspreis.ts` protokolliert
jetzt `code`, `where`, `detail`, `table` und `column`. Zwei Läufe lang wurde geraten, weil
aus einem Postgres-Fehler vier Wörter geworden waren.

### Was offen bleibt: 412 unplausible Korrekturen ohne Überlauf

Von 79.770 Korrekturen ändern **414 die Menge um mehr als das Tausendfache oder weniger als
ein Tausendstel**; zwei davon sprengen die Spalte und sind jetzt gefangen, **412 werden
weiterhin geschrieben**. Grösster Faktor ausserhalb der Absturzzeilen: 60.000.

**Bewusst keine Faktorgrenze gezogen.** 0040 beschreibt selbst, dass FoodNotify die
Gebindeangabe derselben Ware zwischen 0,00035 und 50 meldet — Faktor 142.857, und eine
solche Korrektur wäre nach eigener Beschreibung richtig. Eine Grenze bei 1000 verwürfe
Richtiges mit dem Falschen; das ist derselbe Fehler, der in 0056 schon 37.339 EUR Ersparnis
erfunden hat. Zu klären ist, woran sich eine falsche von einer grossen richtigen Korrektur
unterscheiden lässt — die Antwort liegt vermutlich nicht im Faktor, sondern darin, welches
Feld die Packungsgrösse trägt. Der naheliegende Test (`gebinde_menge = inhalt_soll`) taugt
nicht: er trifft 19.568 Zeilen, von denen 19.547 einwandfrei sind.

---

## Erledigt 12.08.2026: sieben Minuten Nachfüllen, bevor der Lauf beginnt

Lauf 85 brauchte von `start` bis `nachgefüllt` **7:06**, Lauf 84 zwei Stunden zuvor noch
2:47 — bei identischem Ergebnis. Im Nachfüllen gibt es kein Netzwerk.

`einreihenJeMonat` fragte vor jedem Einreihen mit `date_trunc('month', w.zeitraum_von) = …`,
ob es den Posten schon gibt. Das rechnet auf der Spalte und ist nicht indexfähig; die
vorhandenen Indexe sind ausserdem **partiell** (`erledigt_am IS NULL` bzw. `IS NOT NULL`)
und für eine Abfrage, die beides umfasst, unbenutzbar. Gemessen auf der Produktionsdatenbank:

```
Parallel Seq Scan on warteschlange   27 ms
Rows Removed by Filter: 56073 x 3    ->  168.218 Zeilen je Prüfung
```

Bei 420 s Nachfüllzeit rund 15.500 Prüfungen, um 237 Posten einzureihen. **Und es wuchs
quadratisch**: die Tabelle hat 168.218 Zeilen, davon 17 offen — der Rest ist Historie, die
jede künftige Prüfung mitschleppt.

Behoben in **0059** (nicht-partieller Index auf `endpunkt, zeitraum_von`) plus dem
Bereichsprädikat in `nachfuellen.ts`. **Beides ist nötig** — mit dem Prädikat allein blieb
es beim Seq Scan. Nachgemessen an 130.407 Zeilen:

| | vorher | nachher |
|---|---|---|
| Plan | Parallel Seq Scan | Bitmap Index Scan |
| gelesene Zeilen | 168.000 | 212 |
| Buffer | 3.415 | 75 |
| Zeit | 27 ms | **0,65 ms** |

Faktor 41. Aus sieben Minuten werden rund zehn Sekunden.

**Beim Einspielen:** `CREATE INDEX` ohne `CONCURRENTLY` sperrt Schreibzugriffe auf
`sync.warteschlange`, solange er baut — nicht während eines laufenden Syncs einspielen.
`CONCURRENTLY` geht nicht, weil `migrate.ts` jede Migration in eine Transaktion fasst.

### Nachtrag desselben Tages: die 412 sind doch gefangen, und meine Begründung war falsch

Der Absatz darüber („Bewusst keine Faktorgrenze gezogen") ist revidiert. Er bleibt stehen,
weil der Denkfehler darin lehrreich ist.

**Der Fehler.** Ich hatte argumentiert, eine Faktorgrenze bei 1000 verwerfe Richtiges mit
dem Falschen, weil 0040 selbst Gebindeangaben zwischen 0,00035 und 50 beschreibt — Faktor
142.857. Darin steckte eine Verwechslung zweier verschiedener Aktionen:

| Aktion | was übrig bleibt | was eine zu enge Grenze kostet |
|---|---|---|
| Korrektur **verwerfen** | der alte Wert — aus derselben widersprüchlichen Menge | Richtigkeit |
| als **unentscheidbar** markieren | gar kein Preis | Abdeckung |

Nur die erste Aktion ist gefährlich. Die zweite ist die Projektregel selbst: aus unbekannt
darf kein Wert werden. Die 1000 bleibt geraten, entscheidet aber nur, **ob** eine Zahl
behalten wird, nicht **welche** — und das ist der Unterschied zu 0056, wo ein geratener
Schwellwert einen Wert bestimmte und 37.339 EUR Ersparnis erfand.

**Die Messung, die den Ausschlag gab.** Ich hatte behauptet, `preis_ausreisser_markieren()`
fange die Folgeschäden ohnehin ab. Nachgemessen fängt seine Faktor-20-Prüfung **173 der 412
— 42 Prozent**. Die übrigen **239** kämen durch beide Netze und fütterten den
Preisvergleich. Die Behauptung war also nur zu zwei Fünfteln richtig.

**Stand jetzt** (0060 für die Spalte, **0061** für den Faktor; gegen die Produktionsdatenbank
gerechnet):

| | Korrekturen |
|---|---|
| werden geschrieben | 79.356 |
| unentscheidbar wegen Spaltengrenze | 2 |
| unentscheidbar wegen Faktor | 412 |

Kosten: 414 von 876.341 Positionen verlieren ihren Preis je Einheit, 0,05 Prozent.

**Und noch ein Nachtrag, derselbe Fehler zum zweiten Mal an einem Tag.** Die Faktorschranke
stand zuerst als Änderung IN 0060 — die aber seit 14:17 auf der Produktionsdatenbank in
`schema_migration` steht. Der Runner hätte sie übersprungen: lokal grün, auf dem Server nie
angekommen. Genau das war am Vormittag schon mit 0056 passiert und hatte 0057 nötig
gemacht; beim zweiten Mal lautete die Ausrede „0060 steht ja nur lokal", und sie stimmte
nicht. Die Schranke ist deshalb **0061**.

**Regel, jetzt zweimal gelernt:** vor jeder Änderung an einer Migration
`SELECT filename FROM public.schema_migration` — auf der Datenbank, die es betrifft, nicht auf
der lokalen. Die beiden sind hier verschieden.

**Was wirklich offen bleibt** ist nicht mehr die Frage, ob die 412 durchrutschen, sondern
die dahinter: woran liesse sich eine falsche von einer grossen richtigen Korrektur
unterscheiden, **ohne eine Zahl zu raten**? Die Antwort liegt vermutlich darin, welches
Feld die Packungsgrösse trägt — der naheliegende Test (`gebinde_menge = inhalt_soll`) ist
aber widerlegt: 19.568 Treffer bei 21 tatsächlichen Fehlern. Bis das geklärt ist, ist die
Faktorgrenze eine Notlösung, die bewusst zu viel verwirft.

---

## Nach dem Deployment von 0063 zu prüfen (offen seit 12.08.2026)

**Reihenfolge, sonst scheitert es.** Erst pushen, damit der Container 0063 einspielt —
`mart.einkaufspreis_betrieb.sperre` und `gebinde_typisch` gibt es vorher nicht. Dann
`POST /api/database/2/sync_schema`, dann `bun run metabase/uebernehmen.ts`. Wer
provisioniert, bevor die Migration steht, bricht mit „Feld nicht gefunden" ab — und die
neuen Karten `sp_waren`/`sp_positionen` stünden angelegt, aber leer.

**Was gegengeprüft werden muss:** der Belegarchiv-Zweig von `mart.fremdeinkauf` ist lokal
nicht prüfbar (die lokale Datenbank führt 0 Buchungsbelege). Die Gegenprobe sind die vier
Summen der letzten zwölf Monate, gemessen vor dem Umbau:

| Quelle | Einordnung | netto |
|---|---|---|
| belegarchiv | freigegeben | 19.979.323 |
| belegarchiv | nicht freigegeben | 7.930.024 |
| foodnotify | freigegeben | 14.502.396 |
| foodnotify | nicht freigegeben | 300.750 |

Weichen sie ab, liegt es am Umbau und nicht an neuen Daten — der Sync lädt zwar weiter,
aber nicht in dieser Grössenordnung.

**Der erste Refresh läuft ohne Netz.** `REFRESH ... CONCURRENTLY` braucht eine gefüllte
Sicht; gefüllt wird sie beim `CREATE` in der Migration, also im Containerstart. Dauert das
zu lange, bricht der Start ab und der Container läuft nicht an. Lokal kostet der Aufbau
6,9 s bei 634.175 Positionen und 0 Belegen; auf der Produktionsdatenbank kommen 394.575
Belege dazu. Falls der Start hängt: `sync.merker` unter `einkauf_sichten_refresh` zeigt
die Dauer des letzten regulären Refreshs.

**Eine verwaiste Abfrage steht noch auf der Produktionsdatenbank** (PID 36368, seit
14:03 UTC, `psql`, `WITH zeile AS (...)` über `core.bestellposition`). Sie stammt aus der
Diagnose am Vormittag: der Client wurde beendet, der Server rechnet weiter. Ein Abbruch
per `pg_cancel_backend(36368)` wurde von der Freigabe der Agentenumgebung abgelehnt und
muss von Hand kommen. Sie schadet nichts ausser Rechenzeit, aber sie hat an den gemessenen
Ladezeiten mitgewirkt.

## Neun Objekte haben ihre Kommentare verloren (gefunden 12.08.2026)

Beim Umbenennen fiel auf, dass `COMMENT ON`-Texte verschwinden, wenn eine Sicht per
`DROP ... CASCADE` neu gebaut wird — die abhängigen Sichten entstehen ohne sie. Für die
Objekte, die davon am 12.08. betroffen waren, holt Migration `0066` die Texte zurück.
Ohne Kommentar sind aber noch:

| Objekt | zuletzt beschrieben in |
|---|---|
| `mart.standort` | Sicht besteht, Text weg |
| `mart.ampel_bereich` | " |
| `mart.round_table_trend` | " |
| `mart.konzept_schnitt_monat` | " |
| `mart.ursachen_analyse` | " |
| `mart.einkaufspreis_veraenderung` | " |
| `core.lieferant.liefertage` | Spalte |
| `core.ware_stand.listenpreis` | Spalte |
| `core.buchungsbeleg.sachkonto_` | Spalte |

**Warum das mehr ist als Kosmetik:** in Metabase steht an diesen Objekten weiter die
Beschreibung vom letzten Sync — eine Konserve, die niemand mehr über die Datenbank
erreicht. Ist der Text seither fachlich falsch geworden, liest ihn trotzdem jeder, der
auf das Info-Zeichen klickt. `uebernehmen.ts` zieht nur nach, wo ein Kommentar *steht*;
ein fehlender überschreibt nichts.

**Reihenfolge beim Aufräumen:** den Text aus der Migration holen, in der er zuletzt
stand, gegen den heutigen Stand der Sicht lesen (er kann veraltet sein), und in einer
neuen Migration setzen. Nicht blind zurückkopieren.

---

## Nach dem Deployment von `0069` zu prüfen (offen seit 13.08.2026)

Phase 1 von `docs/plan-datenvollstaendigkeit.md`. Die Reparaturen sind deployt, aber ihre
Wirkung zeigt sich erst am nächtlichen Lauf.

1. **Der erste Lauf mit `la:belegzahl` ist lang.** 1.834 Zählungen plus 262 Token-Aufrufe bei
   rund 3 s Takt sind etwa 1,7 Stunden — der Lauf davor brauchte 14 Minuten. Das ist
   erwartet. Was **nicht** erwartet ist: dass er die 10.500 reißt. Gegenprobe am Morgen
   danach:
   ```sql
   SELECT lauf_id, count(*), min(beendet_am), max(beendet_am) FROM sync.aufgabe
    WHERE lauf_id = (SELECT max(lauf_id) FROM sync.aufgabe) GROUP BY 1;
   ```
2. **Der erste Lauf reiht viele Abzüge nach**, weil sechs Belegarten und zehn Betriebe nie
   gezählt wurden. Wie viele, sagt `mart.belegarchiv_zulauf` mit `zustand = 'abzug fehlt'`.
   Bleibt diese Zahl über mehrere Tage stehen, greift das Nachreihen nicht — dann hinsehen.
3. **Was in den sechs nicht freigegebenen Belegarten liegt**, ist ab dem ersten Lauf messbar:
   ```sql
   SELECT typ_id, ordner, sum(gezaehlt) AS belege, count(*) FILTER (WHERE gezaehlt > 0) AS betriebe
     FROM mart.belegarchiv_zulauf WHERE NOT inhalt_holen GROUP BY 1,2 ORDER BY 3 DESC;
   ```
   Das ist die Entscheidungsgrundlage für Punkt 3 in Abschnitt 4 des Plans. **Eugene
   entscheidet**, nicht der nächste Agent.
4. **Die beiden Nachläufe brauchen keinen Befehl mehr** (Entscheidung Eugene, 13.08.2026,
   Migration `0070`). Der nächtliche Lauf zieht unvollständige Inventurzählungen selbst nach
   und holt aufgegebene Posten höchstens dreimal zurück. Nachzuprüfen ist deshalb nur, ob es
   auch passiert:
   ```sql
   SELECT count(*), sum(fehlend) FROM mart.inventur_abgeschnitten;   -- Erwartung: 0
   SELECT zustand, count(*) FROM mart.posten_aufgegeben GROUP BY 1;
   SELECT count(*) FROM core.bestellung b WHERE NOT EXISTS
     (SELECT 1 FROM core.bestellposition p WHERE p.bestellung_key = b.bestellung_key);
   ```
   Die letzte Zahl muss von 322 auf **47** fallen — nicht auf 0. Die 47 sind mit `ok`
   geladene, tatsächlich leere Bestellungen und kein Befund.
5. **Ob die 275 wirklich wiederkommen, ist offen.** Sie sind alle mit HTTP 500 gescheitert,
   und zu FoodNotify gibt es keinen Kontakt. Der Lauf versucht es dreimal und hört dann von
   selbst auf; was danach in `mart.posten_aufgegeben` auf `endgueltig` steht, ist eine Grenze
   der Quelle und gehört als solche in `docs/befunde-datenlage.md` — **nicht** ein viertes
   Mal versucht. Wer den Zähler zurücksetzt, ohne die Ursache zu kennen, hat ihn nur
   umgangen.

6. **Die Zulaufsicht führt 1.974 Zeilen, nicht 1.834** — gemessen nach dem Deployment von
   `0069` am 13.08.2026. `core.betrieb` hat **141** Betriebe mit LINA-ID, die Vollzählung vom
   11.08.2026 kannte **131**. Die zehn zusätzlichen sind drei geschlossene, sechs ohne
   Geschäft und ein Testbetrieb, alle mit null Belegen — und alle in der Ladenakte
   erreichbar: `la:bwa_longterm` und `la:stammdaten` liefen für alle 141 mit `ok`.

   Offen ist nur, ob ihr Baumknoten `belegarchiv_<id>` überhaupt Ordner führt. Führt er
   keine, wirft `belegToken()` seit dem 13.08.2026 `KeinBelegarchiv`, und der Client
   quittiert das als `keine_daten` statt als Fehler — kein Retry, kein `aufgegeben`, und die
   negative Antwort wird für 90 s gemerkt, damit nicht alle vierzehn Ordner desselben
   Betriebs dieselbe Absage einzeln abholen. Nach dem ersten Lauf nachsehen:
   ```sql
   SELECT status, count(*) FROM sync.aufgabe
    WHERE endpunkt = 'la:belegzahl' GROUP BY 1;
   ```
   Stehen dort 140 Zeilen `keine_daten`, ist die Vermutung bestätigt und der Preis 20 Aufrufe
   am Tag. Stehen dort 1.974 `ok`, war die Sorge unbegründet.

## Der e2e-Test braucht eine Testdatenbank auf aktuellem Stand (13.08.2026)

`lina_e2e_test` steht auf `0042` und ist damit 27 Migrationen hinter Produktion. Von 0
aufbauen geht nicht: `0039` scheitert, und `0055` scheitert an einem Seed, der Betriebe
voraussetzt (`gfgh_betrieb.betrieb_key` NOT NULL gegen eine leere `core.betrieb`).

Was funktioniert hat, für den nächsten, der davorsteht:

```bash
createdb lina_e2e_0069
pg_dump --schema-only --no-owner --no-privileges lina | psql -q -d lina_e2e_0069
psql -d lina -tAc "COPY (SELECT filename, angewendet_am FROM public.schema_migration) TO STDOUT" \
  | psql -d lina_e2e_0069 -c "COPY public.schema_migration (filename, angewendet_am) FROM STDIN"
pg_dump --data-only --no-owner -t 'core.marke' -t 'core.hauptsparte' -t 'ampel.*' lina \
  | psql -q -d lina_e2e_0069
DATABASE_URL="postgresql://postgres@localhost/lina_e2e_0069" bun run migrate
TEST_DATABASE_URL="postgresql://postgres@localhost/lina_e2e_0069" bun test --timeout 60000 src/sync/e2e.test.ts
```

Zwei Dinge, die dabei Zeit gekostet haben:

* **`--timeout 60000` ist nötig.** Der FoodNotify-Durchstich braucht auf einem frischen
  Schema mehr als die 5 s, die bun voreinstellt; läuft er in den Timeout, hält er die
  Advisory-Sperre und **alle** folgenden Läufe melden `lauf_uebersprungen`. Das sieht dann
  nach fünf kaputten Tests aus und ist einer.
* **Die Datei nie mit `-t` filtern** (AGENTS.md / `docs/fehlerkatalog.md`): der Namensfilter
  umgeht die Notbremse und der Test trifft die Produktivdatenbank.

Fünf Tests scheitern auf einem so gebauten Schema **auch ohne jede Codeänderung** — zwei
BWA-Sichten und eine Mart-Sicht, weil die materialisierten Sichten nie befüllt wurden, und
zwei Budgetgrenzen, weil `config` beim ersten Import einfriert. Wer eine Änderung bewertet,
misst gegen diesen Stand und nicht gegen null.

## Nach dem Deployment von `0071` zu prüfen (offen seit 13.08.2026)

Phase 1c (N1/N2/N3 aus `plan-datenvollstaendigkeit-nachtrag.md`) ist ein Deploy mit einer
Migration. Was danach am nächsten Nachtlauf nachzumessen ist — lesend über die Metabase-API,
`DATABASE_URL` zeigt lokal:

```sql
-- 1. Die 36-h-Zeile muss nach einem FERTIGEN Lauf auf 0 stehen. Vor 0071 war
--    das strukturell unmöglich, sobald ein Betrieb ohne Belegarchiv dabei war.
SELECT * FROM mart.pruefung_uebersicht
 WHERE pruefung LIKE 'Belegarchiv%';

-- 2. Wie viele Betriebe haben kein Belegarchiv? ERWARTUNG: null — nach dem
--    fertigen Lauf 89 am 13.08.2026 haben alle 141 Betriebe eines, alle 1.974
--    Zaehlungen endeten mit ok. Die Zeile ist vorbeugend. Steht hier jemals
--    etwas, ist es ein neuer oder ein noch nicht eingerichteter Betrieb — und
--    genau dann soll er hier stehen und nicht in der 36-h-Zeile.
SELECT betrieb, count(*) FROM mart.belegarchiv_zulauf
 WHERE zustand = 'kein belegarchiv' GROUP BY 1 ORDER BY 1;

-- 3. Schrumpft irgendwo ein Ordner? Erwartung: leer oder kurzlebig. Eine Zeile,
--    die zwei Nächte in Folge steht, heisst, dass das Löschen nicht greift.
SELECT betrieb, typ_id, ordner, gezaehlt, gehalten, differenz, zustand
  FROM mart.belegarchiv_zulauf
 WHERE zuletzt_gezaehlt IS NOT NULL AND differenz < 0;

-- 4. Hat die Schwundschranke ausgelöst? Dann steht der Ordner mit seiner
--    Begründung hier, und ein Mensch entscheidet — es wurde nichts gelöscht.
SELECT * FROM sync.warteschlange
 WHERE endpunkt = 'la:belegliste' AND letzter_fehler LIKE '%nicht mehr in LINAs Liste%';

-- 5. Der zweite Inventur-Reparaturzyklus. Erwartung: leer. Steht hier eine
--    Inventur mit geladen = 800 (oder einem Vielfachen), greift die
--    Folgeseiten-Sperre wieder.
SELECT * FROM mart.inventur_abgeschnitten;
```

**Was die Messung NICHT beweisen kann.** N1 und N2 sind Reparaturen an latenten Fehlern: N1
schlägt erst zu, wenn FoodNotify den Kopf einer der neun großen Inventuren ändert, N2 erst,
wenn LINA einen Beleg löscht. Ein leerer Befund am Tag nach dem Deploy heißt also „noch nicht
eingetreten", nicht „behoben". Der Beweis, dass die Fehler gefangen sind, steht in den Tests
— beide sind gegen den zurückgebauten Fix rot geprüft, nicht nur grün geschrieben.

**Was die fünf verbleibenden e2e-Fehlschläge sind.** Gegen einen frischen Schema-Klon
scheitern fünf Tests aus fremden Suiten, und zwar vor wie nach dieser Änderung identisch:
dreimal „materialized view has not been populated" (der Klon aus `pg_dump --schema-only`
bringt keine aufgefrischten Sichten mit) und zweimal die Budgetgrenzen, die `config` aus der
echten `.env` einfriert statt aus dem Test. Beides sind Artefakte der Testumgebung, keine
Befunde. `bun test` ohne `TEST_DATABASE_URL` ist grün (683 pass, 157 skip, 0 fail,
nachgemessen am 13.08.2026), die 407 Kartentests ebenso.

## Nach dem Deployment von `0072` zu prüfen (offen seit 13.08.2026)

```sql
-- 1. Faellt der Nachholauf? Diese Zahl MUSS jede Nacht kleiner werden, bis
--    nur noch der Bestand jenseits des 45-Tage-Fensters uebrig ist.
--    Erwartung: nach zwei Naechten nahe 0.
SELECT * FROM mart.bestelldetail_stand;

-- 2. Die Pruefzeile. Erwartung: 0 nach JEDEM Nachtlauf. Beim Anlegen stand
--    sie auf 2.981 von 2.981 — dem ganzen Fenster.
SELECT * FROM mart.pruefung_uebersicht
 WHERE pruefung = 'Bestellung: Details im Fenster aelter als 48 h';

-- 3. Wurde wirklich mehrfach geholt? Vorher: 66.966 Aufgaben, 66.966
--    verschiedene orderId, 0 mehrfach.
SELECT count(*) AS aufgaben,
       count(DISTINCT parameter->>'orderId') AS verschiedene,
       count(*) - count(DISTINCT parameter->>'orderId') AS mehrfach
  FROM sync.aufgabe WHERE endpunkt = 'fn:bestellung' AND status = 'ok';

-- 4. Das Budget. FN_TAGESBUDGET ist 140.000; erwartet werden in der
--    Aufholphase rund 22.000 je Nacht, danach rund 6.000.
SELECT count(*) FROM sync.aufgabe
 WHERE endpunkt LIKE 'fn:%' AND beendet_am > current_date;
```

**Und die eigentliche Messung, für die der Nachholauf zugleich das Werkzeug ist:** ändern
sich alte Bestellungen überhaupt noch? Vor dem Lauf steht die Statusverteilung fest
(`imported` 47.340, `pending` 16.203, `canceled` 3.350, `accepted` 61, `finished` 12); danach
sagt der Vergleich, ob `imported` als final gelten darf und ob der lange Schwanz jenseits von
45 Tagen einen Wochentakt braucht. Solange das offen ist, gilt `imported` als **nicht** final.

## Nachprüfung nach dem Deploy von `0075` (Phase 3)

```sql
-- 1. Die Ladestandskarte. VORHER (14.08.2026, 00:16, waehrend Lauf 90):
--    251 von 251 Zeilen auf "… laedt". ERWARTUNG danach: die allermeisten
--    auf 'vollstaendig', Rueckstand nur, wo wirklich etwas haengt.
SELECT zustand, count(*) FROM mart.einkauf_ladestand GROUP BY 1 ORDER BY 2 DESC;

-- 2. Posten 28629 laeuft von selbst aus. Er ist seit dem 02.08.2026
--    gesperrt; mit SPERRE_AUFGEBEN_TAGE = 14 schliesst ihn der Lauf am
--    16.08.2026. Vorher steht er hier mit gesperrt_seit, danach dort.
SELECT posten_id, gesperrt_seit, ergebnis FROM sync.warteschlange WHERE posten_id = 28629;
SELECT * FROM mart.posten_ohne_zugriff;

-- 3. Die Gegenprobe, auf die es ankommt. ERWARTUNG: 0. Steht hier etwas,
--    fehlen uns die Bestellungen eines EIGENEN Betriebs.
SELECT * FROM mart.pruefung_uebersicht
 WHERE pruefung = 'Einkauf: 403 auf einem EIGENEN Betrieb';

-- 4. sync.fortschritt. VORHER: 0 Zeilen, seit Migration 0005.
--    ERWARTUNG nach dem ersten Lauf: eine Zeile je Endpunkt, alle mit
--    letzter_erfolg_am.
SELECT count(*) AS zeilen,
       count(*) FILTER (WHERE letzter_erfolg_am IS NOT NULL) AS mit_erfolg,
       count(*) FILTER (WHERE pausiert_bis > now()) AS pausiert
  FROM sync.fortschritt;
```

## Drei `core`-Tabellen mit null Zeilen und keinem Schreiber (14.08.2026)

Gefunden beim Anlegen des Quellenregisters (Migration `0076`) — vorher stand es
nirgends, weil eine Tabelle ohne Eintrag in keiner Sicht auftaucht.

| Tabelle | Zeilen | Schreiber im Repo | Endpunkt |
|---|---|---|---|
| ~~`core.rezept`~~ | ~~0~~ | ~~keiner~~ | ~~keiner (`src/foodnotify/endpunkte.ts` führt neun, keiner davon)~~ — **seit `0132` (15.10.2026) befüllt**, siehe unten |
| ~~`core.pos_artikel`~~ | ~~0~~ | ~~keiner~~ | ~~keiner~~ — **seit `0155` (19.11.2026) befüllt** über `fn:pos_artikel`, vorerst nur Wilma Wunder; siehe „Kassenartikel → Rezept" (19.11.2026) |
| ~~`core.ware_stand`~~ | ~~0~~ | ~~keiner~~ | ~~keiner~~ — **seit `0157` (19.11.2026) befüllt** über `fn:warenstamm`, vorerst nur Wilma Wunder; siehe „Warenstamm und Listenpreis" (19.11.2026) |

Zum Vergleich: `core.ware` hat 43.271 Zeilen — die Waren kommen über die
Bestellpositionen herein, nicht über einen Stammdatenabruf.

**`core.pos_artikel` ist der unangenehme Fall.** `AGENTS.md` beschreibt ihn als
die Brücke zwischen LINA-Artikel und FoodNotify-Rezept (`plu =
core.artikel.artikelnummer`, gültig nur bei `kassensystem = 'amadeus'`) — als
bestünde sie. ~~Sie besteht nicht. Wer darauf joint, bekommt null Zeilen und
keinen Fehler.~~ Seit `0155` (19.11.2026) wird sie geladen — vorerst nur für Wilma Wunder; für die
anderen drei Marken bleibt der Join leer.

**Wer muss was klären:**

1. ~~**Gibt es bei FoodNotify einen Rezept-Endpunkt?** `docs/foodnotify-api-inventar.md`
   führt 126 Pfade; unser Register nutzt neun. Wenn ja, ist es Stufe 4 desselben
   Plans und keine große Sache. Wenn nein, ist es eine Quellengrenze wie bei
   Warengruppen und Lieferanten (`plan-datenvollstaendigkeit.md`, Abschnitt 5).~~
   **Beantwortet 15.10.2026: ja.** `/api/recipes?page=N`, `/api/recipes/{id}`,
   `/api/recipes/{id}/ingredients` und `/meta`, im Einzelabzug vom 14./15.09.2026
   an 2.111 Enchilada-Rezepten gelesen (`foodnotify-api-inventar.md` §3). Seit
   Migration `0132` holt der Nachtlauf sie für alle vier Marken
   (`docs/plan-rezepturen.md`); `core:rezept` steht im Register als erwartet.
   ~~`core.pos_artikel` (Kassenzuordnung) und `core.ware_stand` bleiben leer und
   `erwartet: false`~~ (`core.pos_artikel` seit `0155`, `core.ware_stand` seit `0157` befüllt und erwartet).
2. **Braucht die Auswertung sie überhaupt?** Der theoretische Wareneinsatz läuft
   heute über `core.artikel.fixer_we`, dessen Herkunft ungeklärt ist (Regel 5).
   Ein echter Rezeptbezug wäre die Ablösung dafür — das ist eine fachliche
   Entscheidung und keine technische.

Bis dahin stehen ~~alle drei~~ die beiden übrigen im Register als `erwartet: false` **mit Begründung**.
Das ist der Unterschied zu vorher: eine leere Tabelle ohne Eintrag ist
unsichtbar, eine leere Tabelle mit Eintrag ist eine Entscheidung.

## Rezepturen (`0132`): was nach dem ersten echten Lauf zu prüfen ist (15.10.2026)

Gebaut und gegen die Attrappe sowie an 2.111 echten Enchilada-Rezepten aus dem
Einzelabzug geprüft — **nie gegen das echte FoodNotify gelaufen**. Nach dem ersten
Nachtlauf mit `0132`:

1. **Abnahme 3 aus `plan-rezepturen.md`:** `select rezept, marke, menge, einheit, ebene,
   via_rezept from mart.artikel_in_rezept where artikelnummer = '300203'` — 300203 ist
   Wilma Wunder und kommt in den Enchilada-Rezepten nicht vor. Erwartung: mindestens eine
   Zeile bei Wilma Wunder.
2. **Stichprobe Wilma Wunder** (Abnahme 2, zweite Hälfte): fünf Rezepte in der
   FoodNotify-Oberfläche gegen `mart.rezept_position` halten.
3. **Die Hülle von `/ingredients`, `/meta` und `/api/recipes/{id}` ist nicht gemessen** —
   der Einzelabzug hat sie ausgepackt gespeichert. `auspacken` kennt alle vier Formen;
   ~~eine fünfte fiele als Leere-200er in `sync.schema_abweichung` auf~~ — **falsch**
   (Review 15.10.2026): `zeilenZaehlen` zählte ein fremdes Objekt als eine Zeile, die
   Leere-Regel griff nicht, und der Lader hätte die Zutaten gelöscht. Seitdem prüft
   `rezeptStrukturFehler()` die gemessene Form (Zutaten: Liste, Meta: Objekt mit `weight`,
   Kopf: Objekt mit `id`) VOR dem Laden; ein Befund steht in `sync.schema_abweichung`, der
   Posten scheitert, `core` bleibt unberührt. Einmal in
   `raw.api_antwort` nachsehen: `SELECT endpunkt, left(payload::text, 120) FROM raw.api_antwort
   WHERE endpunkt LIKE 'fn:rezept%' ORDER BY abgerufen_am DESC LIMIT 8;`
4. ~~**Wie viele Rezepte haben Wilma Wunder und Deutsche Konzepte?** Nicht gemessen. Die
   Obergrenze (1.500 Aufrufe je Tag, Listenseiten nicht mitgezählt) trägt bis rund 10.000
   Rezepte im 14-Tage-Umlauf.~~ **Beantwortet 15.10.2026** (Rezept-Probe, `totalItems`):
   aposto 942, enchilada 2.076, deutsche_konzepte 1.999, wilma_wunder 12.655. Die Obergrenze
   ist daraufhin entfallen (`entscheidungen.md`). ~~`mart.rezept_stand.tage_seit_aeltestem_abruf`
   darf nach dem ersten Abzug nicht über 14 steigen~~ — seit `0134` (verteilter Umlauf) darf
   er bis 15 gehen; was zählt, ist `mart.rezept_stand.ueberfaellig = 0` (Zustand nicht
   `umlauf ueberfaellig`). `abzug_pct` muss Nacht für Nacht steigen.
5. **`zuordnung = 'nummer ohne einkauf'`:** bei Enchilada 446 von 5.233 Positionen mit
   Nummer (8,5 %), 49 verschiedene Nummern, gemessen am Einzelabzug gegen den Einkauf des
   Vollklons. Ob das Altnummern, andere Lieferanten oder Tippfehler sind, ist nicht
   untersucht — eine Liste für jemanden mit Sortimentskenntnis.
6. **`supplier.id` gegen `core.lieferant.fn_id`:** nicht gemessen. Bis dahin verbindet
   die Zuordnung nur über (Marke, Nummer); dieselbe Nummer bei zwei Lieferanten (715,
   200004, 10956) wird nicht unterschieden.
7. **`meta.weight.loss`:** Bedeutung offen (0, 100, 4,42, 60,01 …), steht roh in
   `core.rezept.verlust_roh`. Nicht damit rechnen, bis jemand bei FoodNotify nachsieht.
8. **Verteilter Umlauf nach dem ersten Lauf gegenprüfen (`0134`, 19.10.2026).** Gerechnet: ~1.260
   Rezepte bzw. ~2.500 Aufrufe je Nacht, einmalig bis ~5.000 Rezepte am 30./31.10. (die
   Tagesgruppen, deren Tag zwischen erstem Abzug und Inbetriebnahme lag — jede Nacht spätere
   Inbetriebnahme ab dem 20.10. legt eine Gruppe dazu). Nachsehen:
   `SELECT zeitraum_von, count(*) FROM sync.warteschlange WHERE endpunkt = 'fn:rezept_zutaten'
   AND nachladen GROUP BY 1 ORDER BY 1 DESC LIMIT 20;` — ab Mitte November eine flache Reihe um
   1.260. Dazu `mart.artikel_in_rezept` mit Filter auf eine Nummer einmal timen (mit Daten nicht
   gemessen, der Klon hatte keine Rezepte).
4a. **Zeigt die Liste archivierte Rezepte nicht?** HYPOTHESE, nicht bewiesen: Liste und Kopf tragen
   seit der Probe `archived`; das archivierte BA_Horchata-Mix 984639 wird vom aktiven Frozen Oreo
   Dream verwendet, ist einer der 56 Rezepte, die im Septemberabzug nur über Verweise zu finden
   waren, und steht nicht in der Septemberliste. Auf den vier Probeseiten 1 (100 Einträge) war
   kein einziger Eintrag archiviert. Mehr lässt sich ohne neue Aufrufe nicht prüfen: der
   Septemberabzug kannte das Feld nicht. Nach dem ersten vollen Abzug beantwortbar:
   `SELECT in_liste, archiviert, count(*) FROM core.rezept GROUP BY 1, 2;` — stimmt die
   Hypothese, gibt es keine Zeile `in_liste = true, archiviert = true`.
   **Nachtrag 18.11.2026:** `/api/recipe-viewer/recipes` (neue Oberfläche) führt `archived` je Listeneintrag und
   antwortet dem Scope-Token — bei Wilma Wunder 13.263 Rezepte, 531 Seiten zu 25 (Detailmessung, nur Seite 1).
   Ein Lauf über alle Seiten zeigt, ob diese Liste archivierte Rezepte führt und ob die 56 „nur über Verweise"
   darin stehen — ein zweiter Weg zur Antwort, unabhängig vom ersten vollen Abzug
   (`foodnotify-api-inventar-offiziell.md`).

## Nachprüfung nach dem Deploy von `0076` (Phase 4)

```sql
-- 1. Das Register ist gefuellt. ERWARTUNG: so viele Zeilen wie QUELLEN in
--    src/sync/quellen.ts. Steht hier 0, ist quellenSpiegeln() nicht gelaufen.
SELECT count(*) FROM sync.quelle;

-- 2. Der Waechter selbst. ERWARTUNG nach einem vollen Lauf: alles auf 'ok',
--    ausser den vier bewusst stillen ('nicht erwartet').
SELECT zustand, count(*) FROM mart.quelle_zulauf GROUP BY 1 ORDER BY 2 DESC;
SELECT * FROM mart.quelle_zulauf WHERE erwartet AND zustand <> 'ok';

-- 3. Die schaerfere Frage. ERWARTUNG: leer. Steht hier etwas, fragt der
--    Importer eine Quelle gar nicht mehr ab — der Fehler vom 12.08.2026.
SELECT * FROM mart.quelle_zulauf WHERE erwartet AND NOT wird_noch_gefragt;

-- 4. Und die Gegenprobe am Lauf: meldet er noch 'ok'?
SELECT lauf_id, status, notiz FROM sync.lauf ORDER BY lauf_id DESC LIMIT 3;

-- 5. fn:profil laeuft jetzt taeglich mit. VORHER: vier Aufgaben, alle vom
--    02.08.2026. ERWARTUNG: eine je Marke und Tag.
SELECT beendet_am::date, count(*) FROM sync.aufgabe
 WHERE endpunkt = 'fn:profil' GROUP BY 1 ORDER BY 1 DESC LIMIT 5;
```

## Nachprüfung nach dem Deploy von `0077` und `0078` (Phase 5)

```sql
-- 1. Hauptsparten. VORHER: 31,8 % nicht aufteilbar, 2 von 10 Sparten.
--    ERWARTUNG: der Anteil faellt, sparten_mit_umsatz steigt.
SELECT * FROM mart.hauptsparte_abdeckung LIMIT 6;

-- 2. Belegdatum. VORHER: max(monat) = 2038-01 in vier Sichten.
SELECT max(monat) FROM mart.buchungsbeleg_monat;
SELECT count(*) FROM mart.belegdatum_ausreisser;   -- Erwartung: 13, konstant

-- 3. Schwund. VORHER: Februar 2026 mit minus 2,97 Mio EUR aus EINER Zeile.
SELECT monat, schwund_eur, positionen_unplausibel, wert_unplausibel
  FROM mart.inventur_schwund ORDER BY schwund_eur LIMIT 5;

-- 4. Yext: laeuft der Vollabgleich von selbst? ERWARTUNG nach dem ersten
--    Lauf: drei Zeilen, alle mit tage_her < 1.
SELECT * FROM mart.yext_abgleich;

-- 5. Yext: eintraege_live. VORHER: 0 von 1.497 gefuellt.
SELECT count(*) AS zeilen, count(eintraege_live) AS gefuellt
  FROM core.betrieb_sichtbarkeit;

-- 6. Yext: die sieben Betriebe. ERWARTUNG: unveraendert, bis jemand die drei
--    Verdachtsfaelle in src/yext/zuordnen.ts (VON_HAND) entscheidet.
SELECT betrieb, status, macht_umsatz FROM mart.betrieb_ohne_yext
 WHERE status = 'operativ';
```

**Eine Entscheidung bleibt bei einem Menschen:** drei der sieben Betriebe ohne
Yext-Zuordnung haben einen Verdachtsfall (`L_03` → B+L Pforzheim, `EK_14` → WHK
Gastronomie, `EK_06` → Wirtshaus am Schlossplatz). Sie stehen in
`src/yext/zuordnen.ts` als `null` — ausdrücklich offen. Wer sie bestätigt,
trägt die `betrieb_key` ein; der nächste Lauf holt die Bewertungen dann von
selbst. Geraten wird nicht: eine falsche Note im Round Table löst dieselbe
Eskalationsstufe aus wie eine echte.

## Nachprüfung nach dem Deploy von `0079` und `0080`

```sql
-- 1. Die Handpflege. ERWARTUNG: fehler IS NULL ueberall.
SELECT tabelle, zeilen, letzter_stand, reicht_noch_tage, zustand, fehler
  FROM mart.pflege_stand;

-- 2. Feiertage und Schulferien. VORHER: 1.127 Zeilen bis 2027-12-26 und
--    591 bis 2028-01-11. ERWARTUNG nach dem ersten Monatslauf: beide
--    reichen drei Jahre voraus (KALENDER_VORLAUF_JAHRE).
SELECT max(datum) FROM manual.feiertag;
SELECT max(bis)   FROM manual.schulferien;

-- 3. Die Historie holt sich selbst nach. VORHER: die acht neuen Sparten
--    haben keinen einzigen Tag vor heute. ERWARTUNG: je Nacht bis zu
--    2.000 Posten dazu, neueste zuerst, nach gut zwei Wochen vollstaendig.
SELECT endpunkt, min(zeitraum_von) AS von, count(*) AS posten
  FROM sync.warteschlange WHERE endpunkt LIKE 'getUmsatzbericht:%'
 GROUP BY 1 ORDER BY 1;

-- 4. Die Ampel. VORHER (Juni bis August): 19 gruen, 17 orange, 198 rot.
--    ERWARTUNG: die gruenen wandern nach unvollstaendig, rot und orange
--    bleiben unveraendert.
SELECT gesamt, count(*) FROM mart.round_table_monat
 WHERE monat >= date_trunc('month', current_date) - interval '2 months'
 GROUP BY 1 ORDER BY 2 DESC;

-- 5. Und die Frage dahinter: welches Signal fehlt?
SELECT count(*) FILTER (WHERE fehlt_om)        AS ohne_om,
       count(*) FILTER (WHERE fehlt_bewertung) AS ohne_bewertung,
       count(*) FILTER (WHERE fehlt_umsatz)    AS ohne_umsatz
  FROM mart.round_table_unvollstaendig
 WHERE monat = (date_trunc('month', current_date) - interval '2 months')::date;
```

**Der eine Punkt, der einen Menschen braucht:** die OM-Noten für Juli und August
(Entscheidung 2 des Hauptplans). Ohne sie bleibt `ampel_om` leer, und seit `0080`
heißt das nicht mehr „grün", sondern „unvollständig" — was es ist. Der Weg dafür
ist eine Zeile in `pflege/om_einschaetzung.csv`, committet und gepusht; die
Datei liegt mit den 22 Juni-Noten bereits im Repo.

---

## Nach dem Umbau auf zwei Importschleifen (19.08.2026)

Alle vier bewusst offen gelassen — sie gehören nicht in dieselbe Änderung.

### 1. `la:belegzahl` ist jetzt der kritische Pfad — 6 h 51 von 10 h 10

**Das ist der Punkt mit dem größten Hebel, und der Umbau auf zwei Schleifen
rührt ihn nicht an.** Gemessen an Lauf 95 (18.08.2026): die LINA-Schleife
braucht 10 h 10, davon `la:belegzahl` allein 6 h 51 — 1.974 Posten
(141 Betriebe × 14 FiBu-Ordner) zu je ~12,5 s, **jede Nacht neu**. Der Rest
ist Historie (2 h 57, endlich — sie läuft von selbst leer) und Tagesdaten
(22 min).

Der Kreuzprodukt-Takt ist seit dem 13.08.2026 richtig gebaut: die Messung ist
der Torwächter, keine eingefrorene Liste (`belegzaehlungEinreihen()`). Was
offen ist, ist die **Frequenz**: 1.974 Zählungen je Nacht förderten in Lauf 95
rund 30 Abweichungen zutage.

Naheliegend: die Betriebe über die Woche verteilen — ~20 je Nacht, 282 Posten,
knapp 1 h statt 6 h 51. Das lässt die Entscheidung vom 13.08. unangetastet
(die Messung bleibt der Torwächter, nur die Kadenz ändert sich) und kostet:
ein fehlender Beleg fällt bis zu sieben Tage später auf. **Das ist eine
fachliche Abwägung und keine technische** — jemand muss sagen, ob eine Woche
Verzug tragbar ist.

Rechnung für den ganzen Lauf, wenn beides zusammenkommt:

| Stand | LINA | FoodNotify | Lauf |
|---|---|---|---|
| vor dem Umbau | 10 h 10 | 2 h 12 | **12 h 17** (Summe) |
| nach dem Umbau | 10 h 10 | 2 h 12 | **~10 h 10** (Maximum) |
| + Belegzahl wöchentlich | ~4 h 18 | 2 h 12 | **~4 h 18** |
| + Historie ausgelaufen | ~1 h 21 | 2 h 12 | **~2 h 12** (dann ist FoodNotify der Pfad) |

### 2. `partition_anlegen` gehört vor die Ladetransaktion

`0083` behebt den **Abbruch** bei zwei gleichzeitigen Anrufern, nicht den
**Stau**: `CREATE TABLE ... PARTITION OF` hält eine `AccessExclusiveLock` auf
die Elterntabelle bis zum COMMIT, und solange wartet die andere Schleife mit
ihren INSERTs in `raw.api_antwort`. Einmal im Monat, Dauer einer
Ladetransaktion. Der gründliche Weg ist ein Aufruf **außerhalb** der
Transaktion (autocommit ⇒ die Sperre fällt sofort), einmal je Lauf oder bei
Datumswechsel, und die drei Aufrufe in `sync/laden.ts`, `ladenakte/laden.ts`
und `foodnotify/laden.ts` fallen weg. Eigene Änderung, eigenes Risiko.

### 3. Zugangssperre und Arbeitsfenster gelten weiter für beide Anbieter

`sync.zugangssperre` kennt keine Anbieterspalte, und `sperre_aktiv()` wird beim
Start für beide geprüft. Eine LINA-Sperre beendet deshalb auch die
FoodNotify-Schleife — konsistent mit der Startprüfung, aber fachlich zu grob:
FoodNotifys Daten sind von LINAs Zugang unberührt. Dasselbe beim Arbeitsfenster
(`FENSTER_VON_STUNDE`/`_BIS_STUNDE`): die Begründung („Aufrufe gehen im
Tagesverkehr unter") ist ein LINA-Argument, FoodNotify ist ein bezahlter
REST-Dienst. Beides je Anbieter zu führen kostet eine Migration
(`sperre_aktiv(anbieter)`) und eine bewusste Entscheidung. Fällt heute nicht
auf, weil das Fenster auf 0–24 steht.

### 4. Zahlen, die nach dem ersten echten Lauf nachzumessen sind

* **Die LINA-Abstandsverteilung.** Muss weiter bei ≥ 4.000 ms liegen. Rutscht
  das Minimum darunter, hängen zwei Aufrufer an einer Client-Instanz — dann
  greift der Anbieterfilter nicht.
* **Das LINA-Tagesvolumen** (`count(*) FROM sync.aufgabe WHERE endpunkt NOT
  LIKE 'fn:%'` je Tag, vorher gegen nachher). Bei 8,2 s je Posten sind
  86.400 s ⁄ 8,2 s ≈ **10.550 Aufrufe am Tag** — `TAGESBUDGET` steht auf
  10.500. Bei einem Lauf von ~10 h werden davon nur rund 4.400 gebraucht, das
  Budget bindet also nicht. Es wäre erst dann die tatsächliche Grenze, wenn
  die LINA-Schleife rund um die Uhr Arbeit hätte. Bisher war es unerreichbar,
  jetzt ist es in Sichtweite.
* **`aufgaben_uebersprungen`** hat still die Bedeutung gewechselt: der
  Budget-Zurücklegepfad ist für den Normalfall tot, weil eine Schleife ohne
  Budget gar nichts mehr zieht. Wer die Kennzahl über Läufe hinweg vergleicht,
  sieht einen Knick ohne Störung.
* **`SHOW timezone` auf der Produktionsdatenbank.** `budgetTagWechseln()`
  rechnet nach UTC, `budgetLaden()` nach `date_trunc('day', now())` in der
  Sitzungszeitzone. Lokal stimmen beide überein (UTC). Steht die Produktion
  auf `Europe/Berlin`, laufen Speicher- und Datenbankzähler ein bis zwei
  Stunden auseinander, und ein Lauf über Mitternacht bekommt sein Budget zu
  früh oder zu spät zurück. Besteht unabhängig vom Umbau.

---

## Pflichtartikel (Stand 22.08.2026)

**Für den Fachbereich — vier Fragen, die die Auswertung genauer machen:**

1. **Nachfolgenummern bestätigen.** `mart.pflichtartikel_verdacht` führt 63
   Fälle, in denen ein Artikel mit dem Listennamen unter abweichender Nummer
   bestellt wird — der größte ist „Cheddar / Gouda Mix" (Distra `268` → `500096`,
   105.194 €, 20 Betriebe). Jede bestätigte Zeile geht nach
   `pflege/pflichtartikel_alias.csv`. **Solange sie offen sind, ist jede Quote
   auf der Seite eine Obergrenze.**

2. **Die 112 Positionen ohne Artikelnummer.** Überwiegend GFGH-Getränke, weil
   jeder Betrieb einen eigenen Getränkefachgroßhandel mit eigenem Nummernkreis
   hat. Sie sind nur über den Namen prüfbar. Wer die Nummern je Händler
   nachträgt, macht daraus eine Messung — `mart.pflichtartikel_nicht_pruefbar`
   sagt, welche bisher gar keinen Treffer haben.

3. ~~**Führen die Listen bewusst keinen Kaffee, keine Reinigungsmittel und keine
   Verpackung?**~~ **Beantwortet am 22.08.2026 — und zwar gegensätzlich für die
   beiden Beispiele, was den Punkt erst lehrreich macht.**

   * **Bier und Wein: ausdrücklich die Wahl des Betriebs.** „Augustiner kein
     Muss". Die Wilma-Wunder-Liste sagt das selbst — sie führt „Individueller
     Wein & Bier" als Abschnitt **ohne Artikel**. Diese Einkäufe erscheinen
     zwangsläufig als „abseits" und sind kein Verstoß. Steht jetzt im Textblock
     des Dashboards und in den Kartenbeschreibungen.
   * **Kaffee: Pflicht.** „Hornig muss". Der Artikel stand nur nicht auf der
     Liste, obwohl **14 von 14** aktiven Betrieben ihn bezogen. Nachgetragen
     über `pflege/pflichtartikel.csv` (J.J. Darboven `1913002`, 98.937 € im
     Laufzeitraum); die Wilma-Wunder-Quote fällt damit von 32,0 auf 29,4 %.

   **Offen bleibt:** Reinigungsmittel und Verpackung (Layer-Chemie, Tork
   Falthandtücher) stehen auf keiner Liste und sind nicht entschieden.

   **Und eine Anschlussfrage, die eine Zeile kostet:** neben dem Kaffee laufen
   weitere Darboven-Artikel über alle oder fast alle Betriebe. Gehören sie
   ebenfalls auf die Liste?

   | Artikel | Nummer | Betriebe (von 14) | Ausgaben |
   |---|---|---:|---:|
   | J. Hornig Zuckersticks rot | `14001` | **14** | 3.818 € |
   | JJD Kaffeesahne 240×7,5 g | `13341` | 11 | 915 € |
   | Idee Kaffee entkoffeiniert 250 g | `1017252` | 8 | 6.613 € |
   | J. Hornig Wasserglas | `14008` | 8 | 313 € |
   | JJD Classics Gebäck | `13907` | 7 | 6.570 € |

   Nicht nachgetragen wurde **Hornig Röstmeister Espresso** (`1842001`): nur
   2 von 14 Betrieben — das ist eine örtliche Wahl, kein Pflichtartikel. Ihn
   einzutragen hätte zwölf Fehlmeldungen erzeugt.

4. **28 Listenartikel bezieht kein einziger Betrieb** — bei Enchilada unter
   anderem „Komali Maistortillas Gelb 15cm", „Salsa Tk Karton", „Caesar Dressing
   Schale 1Kg", alle zuletzt 2025 bestellt. Ausgelistet, umnummeriert oder nie im
   Sortiment? `mart.pflichtartikel_abdeckung` (Reiter „Abdeckung") führt sie.

   **Stand 22.08.2026: der Fachbereich klärt das und liefert nach.** Bis dahin
   bleiben die Zeilen stehen — sie als „Verstoß aller Betriebe gleichzeitig" zu
   lesen wäre falsch, sie wegzufiltern wäre eine stille Kürzung.

**Technisch offen:**

5. **Die Wilma-Wunder-Liste läuft am 04.10.2026 aus.** Danach misst
   `db_pflichtartikel` für die Marke **nichts** — fehlerfrei und leer. Die
   Prüfzeile „Liste läuft in weniger als 30 Tagen aus" meldet es ab dem
   04.09.2026. Die Winterkarte kommt als Datei nach `pflege/` und braucht keine
   Migration.

6. **Wilma Wunders Küche läuft überwiegend nicht über FoodNotify** (6 von 15
   Kostenstellen mit Bestellungen im Zwölfmonatsfenster). Die Quote bleibt
   richtig — sie ist ein Anteil an dem, was sichtbar ist —, aber sie sagt für
   diese Marke weniger als für Aposto und Enchilada. Ob die übrigen Küchen
   anders bestellen oder gar nicht erfasst sind, ist ungeklärt.

7. **Deutsche Konzepte hat keine Pflichtartikelliste** und ist deshalb auf der
   Seite gar nicht enthalten. Sobald eine vorliegt, sind es zwei Zeilen in
   `pflege/pflichtartikel_liste.csv` und die Positionen.


## Bounti (angebunden 24.08.2026)

Die Anbindung steht und ist am **24.08.2026 zum ersten Mal gegen die echte Schnittstelle
gelaufen** — Messwerte in `bounti-api-inventar.md` §8. Was hier steht, sind die Fragen, die
danach offen geblieben sind.

### Erledigt durch den ersten Lauf

| Frage | Antwort |
|---|---|
| Sind Rollen als **Bereich** gepflegt? | **Ja** — 28 Rollen: Bar, Küche, Service, Spülküche, Biergarten, Catering, Fahrer, Manager … Die Auswertung je Bereich ist möglich |
| Nimmt Bounti `limit=100`? | Ja, kein Rückfall auf 20 |
| Tragen die Zuweisungen Fristen? | Ja — 203 von 207 in der Stichprobe. „Überfällig" ist berechenbar |
| Wie groß ist der Katalog? | 441 Kurse + 29 Pfade. Die Rotation musste von 40 auf **120** je Nacht |
| Gibt es in `customFields` eine Personalnummer? | **Nein — null Felder konfiguriert.** Es gibt keinen gemeinsamen Schlüssel mit LINA |

**Die letzte Zeile ist die teure:** ohne diesen Schlüssel bleibt Kapitel 4.2 (Kurswirkung je
Person) unerreichbar — es sei denn, die LINA-Personalstammdaten öffnen sich, und dort ist die
~~Rechtefrage seit dem 24.08.2026 **beantwortet** (Korrektur 6). Der
Weg dorthin wird noch gesucht.~~ Die Rechtefrage ist am 29.09.2026 **wieder offen**: das Blatt
*Stammdaten* ist `denied` (`lina-api-korrekturen.md`, Korrektur 10).

### Die Fragen, die `bun run bounti:pruefen` weiterhin beantwortet

| | entscheidet |
|---|---|
| **Sind Rollen als BEREICH gepflegt** (Küche, Service, Bar) — oder stehen dort nur Rechte-Rollen wie „Admin"? | `datenlage-round-table.html` nennt den Bereich den *wichtigsten* Punkt an Bounti: welchem Bereich ein Mensch zugeordnet ist, weiß sonst kein System. Stehen dort nur Rechte, ist die Auswertung je Bereich nicht möglich — und das ist eine Meldung an den Fachbereich, keine Codeänderung |
| **Gibt es in `customFields` eine Personalnummer, die auch LINA führt?** | Ob Kapitel 4.2 (Kurswirkung je Person) überhaupt erreichbar wird. LINAs Mitarbeiterstammdaten sind ~~für unseren Zugang gesperrt~~ ~~seit 24.08.2026 freigegeben, aber noch nicht abgeholt (Korrektur 6)~~ **weiter gesperrt, nachgemessen 29.09.2026 (Korrektur 10)**; ohne einen gemeinsamen Schlüssel gibt es keinen Join zwischen Kursabschluss und Verkaufsverhalten |
| Nimmt Bounti `limit=100`? | nur Aufrufzahlen |
| Ist `assessmentScore` ein Bruch? | eine Quote, die um den Faktor 100 danebenliegt |
| Wie viele Kurse und Pfade gibt es? | ob `BOUNTI_LERNEINHEITEN_JE_LAUF = 40` passt |
| Tragen die Zuweisungen Fristen? | ob „überfällig" berechenbar ist — siehe unten |
| Wie heißen die Standorte? | wie viel von der Zuordnung der Automat schafft |

### Fachliche Festlegungen — Eugene beziehungsweise der Fachbereich

**1. Ersetzt die Auditnote die OM-Einschätzung in der Ampel?**
`manual.om_einschaetzung` ist seit Juli 2026 leer, `ampel_om` damit für alle 141 Betriebe.
Bountis `LOCATION_AUDIT` liefert eine bewertete Begehung mit Punktzahl — die erste objektive
Betriebsnote aus einem Fachsystem. **Bewusst nicht verdrahtet** (Entscheidung B5,
`entscheidungen.md`): eine Auditnote misst etwas anderes als eine Vor-Ort-Einschätzung, sie
hängt an einem Fragenkatalog und daran, wer wie oft auditiert. Drei Möglichkeiten: sie
ersetzt die OM-Note, sie tritt als siebtes Signal daneben, oder sie bleibt eine eigene
Auswertung ohne Ampelwirkung. Die Zahlen dafür stehen ab dem ersten Lauf in
`mart.bounti_audit_betrieb_monat`.

**2. Was ist eine Pflichtschulung?**
Die Schnittstelle kennt **kein Pflichtkennzeichen** — `/courses` liefert `{id, name}` und
sonst nichts. Die Anbindung nimmt ersatzweise an: *eine Zuweisung mit Frist (`dueAt`) ist
verbindlich gemeint, eine ohne nicht.* Das ist eine Annahme über die Arbeitsweise. Zu klären:
werden Pflichtschulungen in Bounti tatsächlich mit Frist zugewiesen? Ist der Anteil ohne
Frist groß (Spalte `ohne_frist` in `mart.bounti_schulung_betrieb_monat`), ist die Kennzahl
„überfällig" wertlos.

> **Nachgemessen am 24.08.2026: 29.513 von 74.683 Zuweisungen (39,5 %) tragen überhaupt
> kein Fälligkeitsdatum — davon sind aber 21.505 längst abgeschlossen.** Offen *und* ohne
> Frist bleiben **8.008**, in operativen Betrieben 5.832 von 57.984 (10,1 %).
>
> Die Kennzahl „überfällig" ist damit **nicht** wertlos: es bleiben 45.170 Zuweisungen mit
> Frist, davon 15.941 überfällig. Die Frage an den Fachbereich bleibt trotzdem stehen, nur
> kleiner als befürchtet — bei jeder zehnten offenen Zuweisung ist „noch nicht gemacht"
> von „zu spät" nicht zu unterscheiden.
>
> Seit Migration `0097` stehen beide Zahlen nebeneinander: `zustand` hat vier Werte statt
> zwei, „ohne Frist" ist ein eigener davon, und auf jeder Seite steht eine eigene Kachel
> dafür (`entscheidungen.md`, B9).

**3. 26 Bounti-Standorte ohne Betrieb — und nur bei sechs fehlt wirklich eine Zuordnung.**
Am 24.08.2026 gegen alle drei Systeme geprüft (LINA `core.betrieb`, FoodNotify
`core.kostenstelle`, Yext über die API). **598 von 2.372 aktiven Mitarbeitenden — jede
vierte Person — hängen an einem dieser Standorte.** Die Liste zerfällt in fünf Gruppen, und
sie verlangen Verschiedenes:

**a) Fremdmandant „Gimme Gelato" (7 Standorte, 6 aktive Personen).** Charlottenburg, Zoo
Berlin, Tierpark Berlin, Park am Gleisdreieck @ Jules, Park am Gleisdreieck BRLO,
Schoenwetter Mauerpark, Norddeich Strand Norden. Sechs davon tragen eine `GG_*`-Entität im
Yext-Ordner *Gimme Gelato* — demselben Ordner, den `src/yext/zuordnen.ts` ausdrücklich als
**fremden Kunden** der Family & Friends Marketing ausschließt. **Hier fehlt nichts:** sie
teilen sich den Bounti-Mandanten, so wie sie sich das Yext-Konto teilen. Zu bestätigen ist
nur, dass das so gewollt ist — dann gehören sie dauerhaft als `null` in `VON_HAND`.

**b) Neun Häuser, die das ganze Projekt nicht kennt (338 aktive Personen).** Wirtshaus am
Münzplatz, Wirtshaus im Park Mönchengladbach, Würzburger Augustiner, Wirtshaus am Platz
Freiburg, Wirtshaus am Dom Würzburg, Augustiner Wirtshaus Rosenheim, Wirtshaus am Markt
Heidelberg, Wirtshaus Tucher-bräu am Opernhaus Nürnberg, Wirtshaus im Heuport Regensburg.
**In keinem der drei Systeme** — nicht in LINA, nicht in FoodNotify, nicht in Yext. Die
Lücke ist also nicht die Bounti-Zuordnung, sondern eine viel größere Frage: *wem gehören
diese Häuser, und warum kennt LINA sie nicht?* Ausgerechnet **drei davon sind die einzigen,
die auditieren** (110, 22 und 1 Bericht) — die gesamte Auditstrecke hängt an dieser Frage.

**c) Fünf Fälle, bei denen dieselbe Entscheidung auch Yext blockiert (219 aktive Personen).**
Riegele Augsburg (`EK_11`), Carls Brauhaus Stuttgart (`EK_06`), Würzburger Hofbräukeller
(`EK_14`), Besitos Würzburg (`B_04`), Lehners Pforzheim (`L_03`) — alle fünf stehen seit dem
03.08.2026 in `src/yext/zuordnen.ts` als **ausdrücklich offen**. **Eine Entscheidung schließt
beide Systeme.** Für drei gibt es einen LINA-Verdacht: Carls Brauhaus → `[138] Wirtshaus am
Schlossplatz`, Hofbräukeller → `[122] WHK Gastronomie`, Lehners Pforzheim → `[21] B+L
Pforzheim`. Alle drei sind operative Betriebe mit Umsatz und stehen auch in der
Gegenrichtung auf der Liste.

**d) Mehrdeutig in LINA (1 Standort, 27 aktive Personen).** „Schlager Cafe" trifft auf drei
Gesellschaften: `[116]` Beteiligungs AG, `[117]` Düsseldorf GmbH, `[118]` Franchise AG. Yext
hat sich entschieden — `SC_01` zeigt auf `[117]`. Ob Bounti dasselbe Haus meint, ist eine
Rückfrage von einer Minute.

**e) Keine Betriebe (4).** LINA TEST, Concept Family, Concept Family Intern, Ops Enchilada —
bereits als `null` eingetragen, erledigt.

**FoodNotify ist bei keinem einzigen der 26 die Lücke.** FN deckt die vier Marken ab
(Aposto, Enchilada, Wilma Wunder, Deutsche Konzepte); Einzelkonzepte und Wirtshäuser sind
dort gar keine Kunden.

**Die Gegenrichtung: 8 operative Betriebe mit Umsatz ohne Bounti-Standort** — B+L Pforzheim,
BS Bier & Speisen, Gastronomie Wilsdruffer Straße, SCHAFFERONE, Schlager Cafe Düsseldorf,
WHK Gastronomie, Wirtshaus am Schlossplatz, Wirtshaus Im Jagdgrund. **Sechs davon haben auch
keine Yext-Zuordnung** — es ist dieselbe Population wie der Yext-Befund vom 14.08.2026, und
sie fällt damit in JEDER externen Auswertung heraus.

> **Seit dem 24.08.2026 ist diese Recherche keine einmalige mehr.** Migration `0097` legt
> `mart.bounti_standort_offen` an: dieselbe Liste, aber mit dem Gewicht dahinter — aktive
> Personen, Zuweisungen, Auditberichte je Standort, nach Gewicht sortiert. Sie steht auf
> „Schulung und Audits — Bounti" (Reiter *Abdeckung*) und auf „Datenqualität und Import",
> zusammen mit `mart.bounti_abdeckung` und der Gegenrichtung
> (`mart.bounti_betrieb_stand WHERE NOT in_bounti`).
>
> Wer die Liste abarbeitet, sieht die Zahl fallen. Vorher hätte man diesen Absatz neu
> schreiben müssen, um dasselbe zu erfahren.

**4. Die Fluktuationsrate kommt aus LINA — und der Weg dorthin ist ungemessen.**
Korrigiert am 24.08.2026 auf Eugenes Rückfrage (Hergang in `entscheidungen.md`, B4). Die aus
Bounti-Konten gerechnete Näherung ist **wieder entfernt**, nicht nur umbenannt: eine fast
richtige Zahl ist teurer als eine fehlende.

**Stand 29.09.2026 — im Browser gemessen, `d10` ist damit beantwortet** (`lina-api-korrekturen.md`,
Korrektur 10; Aufrufe in `lina-api-inventar-1c.md` §8):

* **Die Personenliste ist gesperrt.** `Team > Mitarbeiter > Stammdaten`
  (`/personal/mitarbeiter/manageusers`) steht in `/common/api/menu` auf `type: denied`,
  `access: false`, ebenso `Vorgesetzte`. Die 0-Byte-Antwort ist eine stille Abweisung, keine Hülle.
  Nur der **Ordner** *Mitarbeiter* ist `true`. **Damit ist es wieder eine Rechtefrage an Concept
  Family** (deren Administrator hat den Bounti-Schlüssel mit Scope *Personalstammdaten und
  Kosten* angelegt) — nicht an LINA. Eintritts- und Austrittsdatum und ob Ausgeschiedene
  mitkommen: **ungemessen, solange das Blatt zu ist.**
* **Die Kopfzahl ist offen.** `Stores > Auswertungen > Sonstige > Personalstruktur`
  (`/intranet/auswertung/persozahl`): je Betrieb, Monat und Anstellungsverhältnis der Bestand,
  Jahr wählbar ab 2008. Das ist der **Nenner** für eine Fluktuationsrate, nicht die Rate: der
  Bestand zeigt keine Bewegung, und im selben Monat ein- und ausgetretene Personen heben sich auf.
* **Fluktuation ohne Personenliste ist nicht ableitbar** — auch nicht näherungsweise. Die Regel
  von 24.08.2026 gilt weiter: eine fast richtige Zahl ist teurer als eine fehlende.

~~**Der nächste Schritt ist eine Messung, keine Anfrage: `bun run lina-fragen d10`**~~ — die Messung
ist im Browser gelaufen. `d10` ist auf den neuen Stand umgebaut (Blätter einzeln, `persozahl`
statt `manageusers`). ~~**Nächster Schritt in Eugenes Terminal:** `bun run lina-fragen d10`~~ — **gelaufen am 29.09.2026
17:51 (Eugenes Terminal, Importer-Zugang), Browserbefund bestätigt:** `Stammdaten` und
`Vorgesetzte` `denied`/`access=false` (2 gesperrte Blätter im Personalbereich); `manageusers`
**0 Bytes**; `persozahl` **456.891 Bytes**, 141 `<table`, Jahr 2025, Anstellungsarten gefunden,
Blätter-Hinweis vorhanden. Der Importer-Zugang sieht also dasselbe wie der Browser —
die Berechtigung ist keine Frage des Netzwegs. Offen bleibt die Freigabe durch Concept Family.

~~**Stand 24.08.2026, zweite Messung: es ist KEINE Rechtefrage mehr.** `/common/api/menu`
meldet für *Mitarbeiter, Lohnbuchhaltung, Lohnrechner, Upload Lohndateien* und
**Personalstruktur** durchgängig `access=true` — die Aussage `access:false` vom 25.07.2026 ist
damit widerlegt (Korrektur 6). Der Punkt verlässt die Rechteliste an Concept Family und wird
eine Aufwandsfrage.~~ *(Widerrufen 29.09.2026: `access=true` galt dem Ordner, nicht dem Blatt.)*

~~Offen ist jetzt der **Weg**: `manageusers` antwortet HTTP 200 mit 0 Bytes — Hülle, die ihre
Daten per zweitem Aufruf holt; das Menü nennt die Adresse ohne Route; der Ladenakte-Baum lieferte
kein Array.~~ *(Beantwortet: die Route steht in `data`; 0 Bytes = `denied`; der Baum ist für
Personal nicht der Weg.)*

**Was noch zu prüfen ist, sobald Concept Family die Rolle freigibt:** ob Eintritts- und
Austrittsdatum dabei sind, und ob **ausgeschiedene** Personen mitgeliefert werden. Ohne die letzten
sieht jeder Austritt aus wie ein Verschwinden — dieselbe Falle wie bei Bounti, nur an einer anderen
Quelle.

Die drei möglichen Ausgänge stehen in der Messung selbst. Der ungünstigste — `access: false`
auch je Betrieb — macht daraus eine **Rechtefrage an Concept Family**, deren Administrator die
LINA-API-Schlüssel selbst anlegt (er hat den Bounti-Schlüssel mit Scope *Personalstammdaten
und Kosten* eingerichtet). Das ist keine Anfrage an LINA und berührt die Entscheidung vom
11.08.2026 nicht.

Bis dahin hat die Kennzahl **keine Quelle — und bekommt auch keine geschätzte.**

### Nach dem ersten echten Lauf nachzumessen

* **Fällt der Zuweisungsrückstand?** `mart.bounti_zuweisung_stand`, Zeilen mit
  `zustand = 'nie'`. Die Zahl muss von Nacht zu Nacht kleiner werden und 0 erreichen. Bleibt
  sie stehen, ist `BOUNTI_LERNEINHEITEN_JE_LAUF` zu klein oder das Aufrufbudget geht vorher
  aus.
* **Stimmt unsere Rechnung mit Bountis eigener?** `mart.bounti_fortschritt_gegenprobe`. Die
  beiden sind nicht per Konstruktion gleich (Bounti zählt je Person und Kurs nur die letzte
  Zuweisung), eine große Abweichung ist trotzdem ein Befund.
* **Wie viele Menschen stehen an mehreren Standorten?** `mart.bounti_mehrfachzuordnung`. Sie
  zählen in jedem ihrer Betriebe mit; ist die Zahl groß, muss das neben jeder Betriebszahl
  stehen.
* **Wie viele Personen haben gar keinen Standort?** Sie zählen in **keinem** Betrieb und
  fehlen damit lautlos in der Schulungsquote — die Prüfung `bounti` in `/status` schlägt
  deshalb an, sobald es welche gibt.
* **Werden in Bounti Menschen gelöscht statt archiviert?**
  `mart.bounti_zuweisung_ohne_mitarbeiter`. Wird gelöscht, verlieren die Zuweisungen ihren
  Betriebsbezug und fallen aus der Quote.

### Noch nicht gebaut, bewusst

* **Auditberichte im Detail** (Antworten je Frage): ein Aufruf je Bericht, und keine Kennzahl
  liest sie.
* **Auditpläne** (`/audits/{id}/schedules`): dort steht `completionStatus` mit
  geplant/erledigt/überfällig je Intervall. Das ist eine Soll-Ist-Frage und hat erst Sinn,
  wenn Auditpflichten fachlich festgelegt sind.
* **Keine Metabase-Karten.** Die `mart`-Sichten stehen, das Dashboard nicht — es gibt bis zum
  ersten Lauf keine Zahl, gegen die man eine Karte prüfen könnte.

## Artikelverkaufsbericht: 21. und 22.07.2026 nie vollständig geholt (10.09.2026)

**Erledigt am 14.09.2026 mit Migration `0101`:** `lochtageNachziehen()` reiht Lochtage für alle
Tagesberichte nach; die drei Tage holt der erste Lauf danach. Hergang in `fehlerkatalog.md`
(„Drei Tage im Juli"). Der Text darunter bleibt als Befund stehen.

**Nachtrag 14.09.2026 abends:** Der Nachholversuch brachte byte-gleich leere Antworten — LINA hat
den 21. und 22.07. nicht. Der Juli 2026 bleibt in allen Auswertungen um diese anderthalb Tage
kürzer; von unserer Seite ist das nicht nachholbar. Die Sicht führt die Tage bis `aufgegeben`.

Beim Bau der Artikelaktion aufgefallen: `core.artikelverkauf_tag` hat für den **22.07.2026
keinen einzigen Betrieb** und für den 21.07. nur 21 statt rund 55. **Korrektur vom 14.09.2026:**
Der Umsatzbericht ist an beiden Tagen NICHT vollständig, wie hier zunächst stand — er führt
zwar 141 Zeilen, aber am 22.07. mit 0 EUR bei allen und am 21.07. mit Umsatz bei nur 21
Betrieben (13.268 EUR statt rund 300.000). Beide Berichte wurden für den 20.–22.07. genau
einmal geholt, am 26.07.2026 (Lauf 1 bzw. 3, vier bis sechs Tage nach dem Geschäftstag),
und LINA hatte die Tage da noch nicht: der 23.07. kam im selben Lauf ebenso leer
(`columns: 0`) und war beim nächsten Abruf am 02.08. voll (3.503 Artikel). Das tägliche
Fenster begann am 02.08. und reichte genau bis zum 23.07. zurück. Die Posten in
`sync.warteschlange` für `getArtikelverkaufsbericht` vom 20. bis 22.07. stehen alle auf
`ergebnis = 'ok'`, erledigt am 26.07.2026, **je genau ein Posten** — der 23.07. dagegen hat zehn
Posten (Nachzügler-Fenster) bis zum 14.08. Die drei Tage wurden also einmal geholt, als LINA
sie noch nicht gebucht hatte, und danach nie wieder: das Nachzügler-Fenster reicht heute nicht
mehr dorthin, und `historieNachziehen()` hält einen `ok`-Posten für erledigt. Dieselbe
Signatur wie Regel 10 — kein Fehler, nur eine Zeile weniger. Auch `nulltageNachziehen()` aus
`0100` greift hier nicht: es verlangt Artikelumsatz über null bei Tagesumsatz null, und hier
stehen beide auf null.

Gemessen mit:

```sql
SELECT d::date AS tag,
       (SELECT count(DISTINCT betrieb_key) FROM core.artikelverkauf_tag WHERE geschaeftstag = d::date) AS artikelverkauf,
       (SELECT count(DISTINCT betrieb_key) FROM core.umsatzbericht_tag  WHERE geschaeftstag = d::date) AS umsatzbericht
  FROM generate_series(DATE '2026-07-19', DATE '2026-07-24', interval '1 day') d ORDER BY 1;
```

**Zu entscheiden:** die drei Tage für ALLE Tagesberichte erneut einreihen. `--historie` tut
das nicht (`WHERE NOT EXISTS` gegen alle Posten, auch erledigte); es braucht einen direkten
`INSERT` in `sync.warteschlange`, den der nächste Nachtlauf abarbeitet. Grundsätzlicher: ein
Geschäftstag, an dem deutlich weniger Betriebe Umsatz melden als im 28-Tage-Schnitt
(`dq_lochtage` zeigt ihn), sollte nach Ende des Fensters von selbst neu eingereiht werden —
mit Obergrenze und Zähler, wie `nulltageNachziehen()`, aber am Umsatzbericht selbst gemessen.

## MCP-Zugang für andere Nutzer (Plan: `plan-skybridge.md`)

Der Server soll das BI-Tool ersetzen können — für Nutzer ohne Zugang dorthin sofort. Er
hängt deshalb an nichts, was dem BI-Tool gehört (Karten als gemeinsame Berichtsdefinition,
Beziehungen in `mcp.achse`, eigene Nutzer). Der dort eingebaute MCP-Server (Metabase v0.63,
Admin → AI) ist damit nur eine Vergleichsoption, keine Stufe.

Fünf Punkte, die Eugene entscheiden muss:

* **Welcher Identitätsanbieter?** Gibt es bei Concept Family bereits Microsoft 365 / Entra,
  an das sich der Zugang hängen lässt? Das wäre die beste Antwort — Ausscheiden aus dem
  Unternehmen bedeutet dann von selbst Zugangsverlust. Sonst WorkOS oder Clerk mit
  Allowlist; Skybridge bringt für beide ein Beispiel mit.
* **Wer bekommt freies SQL?** Stufe `fragen` in `mcp.nutzer_stufe`. Die Leitplanken sind
  Technik, kein Urteil — ein richtiges Ergebnis kann falsch gedeutet werden. Vorschlag:
  zunächst nur Eugene und Daniel.
* **Soll ein OM nur seine Betriebe sehen?** Das wäre Row-Level-Security auf `mart`. Das
  BI-Tool kann es heute nicht; eine Alternative muss zuerst gleichziehen. Wenn ja, ein eigener
  Plan — die Zuordnung OM → Betrieb gibt es nirgends als Tabelle.
* **Öffentlicher Hostname und TLS für `mcp.<domain>`.** Claude und ChatGPT verbinden von
  außen; das ist der erste Dienst dieses Projekts, für den das gilt. Die Datenbank ist es
  nicht — und bleibt es.
* **Dürfen Zahlen aus dem Chat weitergegeben werden?** Eine Frage an das Unternehmen, keine
  technische. Der Datenstand-Anhang beantwortet „war die Zahl fertig", nicht „durfte sie
  raus".

## Migrationen aus dem Nichts

Zwei Dateien mit der Nummer `0039` stützen sich auf `0041` und `0042`; eine leere Datenbank
lässt sich mit `bun run migrate` nicht aufbauen (`fehlerkatalog.md`, 13.09.2026). Zu
entscheiden: Umnummerieren mit Nachtrag in `public.schema_migration` der Produktion, oder
ein Test gegen eine leere Datenbank, der Rückwärtsnummern künftig sofort meldet. Bis dahin
braucht ein neuer Rechner ein `pg_dump --schema-only` aus Produktion.


## MCP-Server: was nach dem Bau offen ist

Phasen 1 bis 4 stehen (13.09.2026). Was fehlt, fehlt nicht im Code:

* ~~**Der Identitätsanbieter.**~~ Entfällt: der Server bringt seine eigene Anmeldung mit
  (Migration `0104`). Entra wäre daran gescheitert, dass ChatGPT sich per Dynamic Client
  Registration anmeldet und Entra dafür keinen Endpunkt hat.
* **Wer geht, muss stillgelegt werden.** Das ist der Preis der eigenen Anmeldung: es gibt
  keinen Unternehmensanbieter, der einen Austritt von selbst durchreicht.
  `bun run nutzer sperren <email>` setzt `aktiv = false` und widerruft alle Tokens. Gehört
  in die Abläufe der Personalseite, nicht in eine Erinnerung.
* **Kein zweiter Faktor.** Für drei Menschen mit langen Passwörtern vertretbar, aber es ist
  eine Entscheidung und keine Selbstverständlichkeit. Wenn der Kreis wächst, gehört sie
  neu getroffen.
* **Die Passwörter der beiden Rollen.** `ALTER ROLE mcp_leser LOGIN PASSWORD '...'` und
  dasselbe für `mcp_anmeldung` — einmal von Hand, als Datenbankadministrator. Bis dahin
  steht beides in `mcp.einrichtung_offen` und `/status` meldet es als Störung.
* **Hostname und TLS für `mcp.<domain>`**, plus eine Dokploy-Application aus
  `mcp/Dockerfile` (Build-Kontext ist das Wurzelverzeichnis, weil `metabase/` mit hinein
  muss).
* **Die ersten Nutzer.** Eine Zeile je Person in `mcp.nutzer_stufe`. Wer dort fehlt, kommt
  nicht hinein — dass jemand sich anmelden kann, heißt nicht, dass er die Zahlen sehen darf.
* **Ein Pilot ohne Zugang zum BI-Tool.** Daniel hat beides; ein OM, der nur den Chat hat,
  sagt mehr darüber, ob der Server wirklich eine Alternative ist.
* **Row-Level-Security je Betrieb** — falls ein OM nur seine Betriebe sehen soll. Das
  BI-Tool kann das heute auch nicht, und die Zuordnung OM → Betrieb gibt es nirgends als Tabelle.
  Eigener Plan, wenn es kommt.
* **Die restlichen `mart`-Sichten mit Körnung versehen,** sobald die Migrationen vollständig
  durchlaufen: gepflegt sind 158, gemessen an einer Datenbank mit 64 von 101 Migrationen.
  `mcp.koernung_fehlend` nennt die Lücke in Produktion.

## WE Bar bei den Deutschen Konzepten hat keine Schwelle (offen seit 20.09.2026)

Mit Migration `0107` wird der Getränkeeinsatz der Deutschen Konzepte **bewusst nicht
bewertet** — die Brauereibindungen machen ihn zwischen diesen Betrieben unvergleichbar
(Begründung und Messung in `entscheidungen.md` und `befunde-datenlage.md`). Zwölf operative
Betriebe stehen damit in diesem Bereich ohne Ampel.

**Zu klären, fachlich, nicht technisch:** ob es eine Größe gibt, an der sich der
Getränkeeinsatz dieser Betriebe messen lässt. Drei Wege, die offenstehen:

* eine Schwelle **je Betrieb** statt je Marke — `core.schwellenwert_betrieb` und die Stufe
  `schwellenquelle = 'lina_betrieb'` in `ampel.bewerte()` gäbe es dafür schon, gepflegt
  würde sie aber von Hand.
* den **gebundenen Anteil** des Getränkeeinsatzes herausrechnen und nur den Rest bewerten.
  Dafür bräuchte es die Brauereiverträge als Daten; heute liegen sie nirgends.
* bei „kein Urteil" bleiben und die Betriebe in diesem Bereich über den **Abstand zum
  Markenmedian** statt über eine Ampel führen (`mart.marke_vergleich` kann das bereits).

Solange nichts entschieden ist, ist der Zustand sichtbar und nicht still:
`mart.round_table_unvollstaendig.ohne_schwelle_we_bar` mit `grund_ohne_schwelle`, die Karte
„Was fehlt für ein vollständiges Urteil?" mit ⊘, und `mart.ampel_schwelle` mit „kein Urteil".

**Nebenpunkt derselben Entscheidung:** das Konzept `Lehners` hat eine eigene Zeile in
`ampel.regel_konzept` bekommen, obwohl es heute keinen Betrieb trägt — damit ein umgehängter
Betrieb nicht stillschweigend den Wilma-Satz auf den Getränkeeinsatz bekommt. Das war
**nicht vorgegeben, sondern abgeleitet**; wer es anders will, löscht zwei Zeilen.

## Der Katalogabzug wird von Hand gezogen (offen seit 20.09.2026)

Drei Fehler an `mcp/test/katalog.json` sind am 20.09.2026 behoben (Hergang in
`fehlerkatalog.md`): die Datei stammte aus einer unvollständigen Datenbank, sie driftet,
weil `mcp.achsen_ableiten()` jede neue `mart`-Sicht selbsttätig aufnimmt, und der Test, der
das prüfen soll, verglich kollationsabhängige Reihenfolgen.

**Was bleibt:** die Datei wird weiterhin **von Hand** gezogen, und der Abgleich gegen die
Datenbank läuft nur, wenn jemand `MCP_DATABASE_URL` setzt. Die Routine steht jetzt in
AGENTS.md, aber eine Routine ist kein Mechanismus.

**Zu entscheiden**, wenn es wieder weh tut:

* den Abzug im nächtlichen Lauf schreiben und als Diff sichtbar machen — dann ist eine
  Drift eine Änderung im Arbeitsverzeichnis und kein Zufallsfund.
* oder `MCP_DATABASE_URL` in der Entwicklungsumgebung fest hinterlegen, damit der Abgleich
  bei jedem `bun test` mitläuft. Dann braucht es eine lokale Datenbank auf aktuellem Stand
  — siehe den Punkt zur Testdatenbank weiter oben.

Bis dahin: **nach jeder Migration mit neuer `mart`-Sicht**
`cd mcp && MCP_DATABASE_URL=… bun run katalog:abzug`, gegen eine **vollständige**
Datenbank. Ein Abzug aus einem Teilklon trägt dessen Lücken ein und macht die Drift nur
unauffälliger.

## 37 `mart`-Sichten stehen ohne Körnung im MCP-Katalog (offen seit 20.09.2026)

`mcp.koernung_fehlend` ist die Arbeitsliste, und sie steht bei **37 von 195** Sichten —
fast durchweg Prüfsichten (`mart.pruefung_*`, `mart.belegarchiv_*`, `mart.bounti_*`). Sie
sind dort, weil `mcp.achsen_ableiten()` jede neue `mart`-Sicht aufnimmt; eine Körnung
bekommt sie nur von Hand.

Die zwei gefährlichsten — die mit drei oder mehr Achsen, also den meisten Joins — haben mit
`0108` eine bekommen: `mart.betrieb_sichtbarkeit` und `mart.posten_ohne_zugriff`. Der Rest
ist nicht dringend, aber auch nicht harmlos: ein Modell, das `mart.pruefung_bon` für eine
Bonliste hält, zählt Prüfzeilen und nennt das Ergebnis Bons.

**Erwartung laut `0102`: die Liste wird kleiner, nicht größer.** Derzeit wächst sie mit
jeder Migration, die eine Prüfsicht anlegt.

## ~~Der MCP-Server verdeckt seine eigenen Fehlermeldungen~~ (erledigt 21.09.2026)

Scheitert eine Abfrage, kommt `current transaction is aborted` zurück und nicht die
Ursache. Der Server hängt an jede Antwort den Datenstand; diese zweite Abfrage läuft auf
derselben, bereits abgebrochenen Transaktion und liefert den Folgefehler. Hergang in
`fehlerkatalog.md`.

**Das kostet Zeit, und zwar genau dann, wenn man sie nicht hat.** Am 20.09.2026 sah ein
`permission denied for schema core` wie eine Zeitüberschreitung aus; die Diagnose stand
erst, als die Abfrage am Server vorbei direkt als `mcp_leser` lief.

~~**Zu tun**, in `mcp/src/db.ts`: bei einem Fehler zuerst `ROLLBACK`, den Datenstand auf
einer frischen Verbindung holen oder im Fehlerfall ganz weglassen, und die ursprüngliche
Meldung durchreichen.~~

**Erledigt am 21.09.2026 — und die Ursache oben war die falsche.** Der Datenstand läuft über
`pool.query`, also eine andere Verbindung, und wird auf dem Fehlerweg nie erreicht. Schuld
war das verschluckte `EXPLAIN` in `zeilenSchaetzen()`: ein gescheitertes Statement bricht die
**Transaktion** ab, das leere `catch` ließ sie so zurück, und die eigentliche Abfrage lief
hinein. Behoben mit einem `SAVEPOINT` um das `EXPLAIN` und der vollständigen Postgres-Meldung
(SQLSTATE, `detail`, `hint`, `where`) in der Antwort. Ein Timeout kommt jetzt als Timeout an
und ein Rechtefehler als Rechtefehler. Hergang in `fehlerkatalog.md`, 21.09.2026.

## Acht operative Betriebe haben keinen Standort — darunter der umsatzstärkste (offen seit 21.09.2026)

`manual.betrieb_standort` ist für **60 von 141** Betrieben gepflegt. Das ist bekannt und in
`0086` eingerechnet: 81 Betriebe bekommen bauartbedingt kein Wetter. Neu ist, **wer** in der
Lücke steht. `mart.nachbarschaft_fehlend`, am 21.09.2026 gegen die Produktion gemessen, nach
Umsatz des letzten Monats sortiert:

| Betrieb | Marke | Status | Umsatz 09/2026 |
|---|---|---|---|
| Wirtshaus am Schlossplatz GmbH | Deutsche Konzepte | operativ | **515.628 €** |
| Wirtshaus Lautenschlager GmbH | Deutsche Konzepte | operativ | 260.106 € |
| WHK Gastronomie GmbH | Deutsche Konzepte | operativ | 239.760 € |
| BS Bier & Speisen Gastro GmbH | Deutsche Konzepte | operativ | 170.743 € |
| SCHAFFERONE GmbH | Kooperationspartner | operativ | 137.903 € |
| Gastronomie Wilsdruffer Straße GmbH | Enchilada | operativ | 84.598 € |
| B+L Pforzheim GmbH | Deutsche Konzepte | operativ | 59.572 € |

Die übrigen 19 Zeilen der Sicht sind geschlossen, inaktiv, ein Testladen oder die
Franchisegeber-Gesellschaft — dort fehlt zu Recht nichts.

**Was daran hängt.** Ohne Koordinate kein Gitterpunkt, also kein Wetter (`mart.wetter_tag`
und alles darauf); ohne PLZ kein Bundesland, also kein Feiertag und keine Schulferien
(`mart.vergleichstag.kalender_quelle`). **Der umsatzstärkste Betrieb der Gruppe fehlt in
jeder Wetter- und jeder Bundeslandauswertung** — und weil der Join ein `LEFT JOIN` ist,
fehlt er still: die Zeile ist da, die Wetterspalten sind leer.

**Die Vorlage aus der Analysesitzung hat einen Punkt zu viel.** „Aposto Augsburg (PLZ 86150
vorhanden, aber nicht in `nachbarschaft`)" trifft nicht zu: Aposto Augsburg steht **nicht**
in `mart.nachbarschaft_fehlend`, ist also gepflegt. Sechs von sieben Namen der Vorlage sind
bestätigt, Aposto Augsburg ist keiner.

**Zu tun, und es braucht einen Menschen:** sieben Adressen, sieben Koordinaten. Die
Zuordnung über Yext (`src/yext/zuordnen.ts` schreibt `manual.betrieb_standort` mit
`herkunft = 'concept_family'`) greift hier offenbar nicht — warum, ist nicht nachgesehen.
Bis dahin gilt für jede Wetter- und Bundeslandauswertung: `temp_max IS NOT NULL` filtern und
**dazusagen, dass der größte Betrieb fehlt**.

## Eine Probe kam an ihrer `statement_timeout`-Grenze vorbei (offen seit 21.09.2026)

Der erste Gesundheitslauf gegen einen frisch gefüllten Klon brauchte 24,3 s für 236
Relationen, davon **23,5 s allein für `mart.wettertag_lage`** — obwohl in derselben
Transaktion `SET LOCAL statement_timeout = '5s'` gesetzt war. Warm gelaufen sind es 1,3 s
für alle.

Die Grenze **greift**, zweimal nachgemessen an derselben Verbindung und in derselben Form
(`BEGIN READ ONLY`, `SET LOCAL`, `SAVEPOINT` je Probe):

* `mart.wettertag_lage` mit 100 ms Grenze → nach **103 ms** abgebrochen, `57014`
* `pg_sleep(5)` mit 2 s Grenze → nach **2.009 ms** abgebrochen, `57014`, und die Einstellung
  überlebt `ROLLBACK TO SAVEPOINT`

Der eine Lauf ist damit nicht erklärt. Kalter Cache erklärt die **Dauer**, nicht das
ausgebliebene Abbrechen. Nicht reproduzierbar, weil der Cache inzwischen warm ist.

**Was einstweilen davor steht:** eine zweite Grenze, die nicht in Postgres hängt, sondern in
der Schleife — `LAUF_BUDGET_MS = 120_000` in `mcp/src/gesundheit.ts`. Danach bricht der Lauf
ab, meldet es als Fehler und lässt den Rest ungeprüft; sichtbar daran, dass `geprueft` in
`mcp.sicht_gesundheit` fällt.

**Zu klären:** ob es an einer nicht unterbrechbaren I/O-Folge lag (dann wäre es harmlos und
ein reiner Kaltstart-Effekt) oder daran, dass `SET LOCAL` in irgendeiner Lage doch nicht
greift (dann hängt mehr daran — dieselbe Einstellung ist der zweite Riegel unter jeder
Abfrage in `ausfuehren.ts`). Der Weg dahin: den Lauf gegen einen Klon mit kaltem Cache
wiederholen und `pg_stat_activity` mitschreiben.

## Vorwochenmittel als Prognose: 30 % MAPE am Tag (Befund 21.09.2026)

Kein offener Punkt, sondern eine Messung für den Fall, dass ein Prognosemodul geplant wird.
Backtest September 2025 bis August 2026, Prognose = Mittel des Wochentags der vier
Vorwochen (die Logik, mit der `mart.vergleichstag` seinen Vergleichswert bildet):

| Horizont | MAPE |
|---|---|
| Tag | 30 % |
| Woche | 15 % |
| Monat | 9 % |

Eine additive Kalenderkorrektur je Marke bringt **nichts**: 30,0 % → 29,9 %.

**Was daraus folgt, wenn jemand ein Modul baut:** Effekte **je Betrieb** rechnen, nicht je
Marke, und als Referenz für einen Feiertag den **Vorjahres-Feiertag** nehmen, nicht die vier
Vorwochen. Die Zahlen stammen aus der Analysesitzung vom 21.09.2026; die Abfrage dazu ist
nicht mit überliefert, also vor einer Entscheidung nachrechnen.

## Nachher-Messung zu `0111` fehlt noch (offen seit 21.09.2026)

Migration `0111` materialisiert `mart.wetter_tag_basis` gegen den Sockel, der eine
Jahresauswertung über `mart.vergleichstag` in die 20-Sekunden-Grenze der Leserolle laufen
ließ (Hergang in `fehlerkatalog.md`, Abwägung in `entscheidungen.md`). Die Vorher-Werte sind
gemessen — `mart.betrieb_wetter_tag` 7,4 s je Aufruf, unabhängig vom Zeitraum. Die
Nachher-Werte gibt es bisher nur vom Klon (ein Fünftel des Bestands, Messreihe in
`fehlerkatalog.md`). Nach dem Deploy in Produktion nachmessen und in `fehlerkatalog.md`,
`entscheidungen.md` und `datenmodell.md` nachtragen: dieselben Abfragen über `mcp.zugriff`
(`dauer_ms`), dazu die Refresh-Dauer aus `mart.materialisierung_stand` (`dauer_s`) und ob
die drei Wettersichten aus `mart.sicht_unklar` verschwunden sind.

## Betriebsberichte: was nach dem Bau offen ist (seit 22.09.2026, Migrationen `0112`–`0115`)

Gebaut und offline abgenommen (Glücksrad August 2026 aus den echten Rohantworten genau
reproduziert). **Noch nie gegen das echte LINA gelaufen** — Regel 7a, der erste Lauf ist der
nächste Nachtlauf nach dem Deploy.

### Nach der ersten Nacht nachsehen

* **Verkaufsstellen (M0):** `SELECT * FROM mart.verkaufsstelle_abdeckung;` — der Parameter
  `verkaufsstellen=<number>` ist ungeprüft. `zustand` sagt, ob die Summe den Gesamtumsatz trifft;
  „Filter liefert 0 EUR" heißt falsches Format, „LINA ignoriert den Filter" heißt, jede Stelle
  trägt den Gesamtumsatz. Dann die sieben `vs_*`-Einträge in `src/lina/endpunkte.ts` auf
  `aktiv: false` und nachmessen (Eugene: `bun run lina-fragen`).
* **Gegenprobe und Lücken:** `SELECT befund, count(*) FROM mart.betriebsbericht_gegenprobe GROUP BY 1;`
  und die drei neuen Zeilen in `mart.pruefung_uebersicht`. Die Lückenzeile darf in der ersten
  Nacht über 0 stehen (der Backfill beginnt), ab der zweiten nicht mehr. Ebenso kann der erste
  Lauf `teilweise` enden: `mart.quelle_zulauf` führt jeden Betriebsbericht als `nie`, bis er
  einmal Zeilen geliefert hat, und die Monatsberichte kommen in der Reihenfolge „neueste zuerst"
  erst nach allen Tagesposten ab dem Monatsersten dran (geschätzt ~7.750 Aufrufe bis dorthin,
  bei ~7.800 verfügbaren in der ersten Nacht).
* ~~**Laufdauer:** mit ~5,3 s je Aufruf füllt eine Nacht das Tagesbudget in rund 15,5 Stunden
  (05:02 bis ~20:30). **Phase B (alle Materialisierungen, Round Table) läuft erst danach** — der
  Round Table des Tages steht also abends statt vormittags. Ist das nicht tragbar:
  `BETRIEBSBERICHT_JE_LAUF` senken (nicht den Takt erhöhen, Regel 3), oder Phase B vor die
  Betriebsberichte ziehen — das wäre ein Umbau von `sync.ts`/`phasen.test.ts`.~~
  **Entschieden und gebaut am 23.09.2026 (`0116`):** erst Tagesgeschäft, dann Auswertungen, dann
  Nachladen (`importer.md`, „Drei Phasen"). Der Lauf dauert weiter bis in den Abend, aber
  Phase B ist gerechnet gegen 07:20–08:00 fertig. **Nach der ersten Nacht nachsehen:**
  `SELECT lauf_id, gestartet_am, tagesgeschaeft_bis, ableitungen_bis, beendet_am, nachladen_posten,
  nachladen_offen, status FROM mart.sync_status LIMIT 3;` — `ableitungen_bis` sollte am Vormittag
  liegen (die erste Nacht holt das 21-Tage-Fenster der Tagesberichte auf einmal, dort eher gegen
  10:30), `nachladen_offen` von Nacht zu Nacht fallen. Und
  `SELECT * FROM mart.materialisierung_stand WHERE zustand <> 'aktuell';` — erwartet leer, auch
  der Wetter-Merker.
* **FoodNotify-Backfill als Nachladen?** (offen seit 23.09.2026) Die FoodNotify-Spur läuft
  vollständig in Phase A, auch ein Bestellseiten- oder Inventur-Backfill — gemessen dauerte sie
  zuletzt ~2 Stunden und bindet Phase B damit kaum. Wird ein großer FoodNotify-Backfill nötig, der
  Phase A merklich verlängert, wäre `nachladen` auch dort zu setzen und Phase C um die zweite Spur
  zu erweitern. Eugene entscheidet, wenn es so weit ist.
* **`fenster_zu_gross`:** `SELECT endpunkt, count(*) FROM sync.warteschlange WHERE ergebnis =
  'fenster_zu_gross' GROUP BY 1;` — wie oft Wochen geteilt werden mussten, und bei welchen
  Betrieben. Laufen viele Tagesposten danach auf `aufgegeben`, ist ein Tag für LINA schon zu groß.
* **Plattenplatz:** 53 (1,9 MB je Betrieb-Monat) und 99 (2,1 MB) sind zusammen rund 20 GB raw
  für die Historie, 96/86/113 je Woche bis ~1 MB. E6 hat die 10,8 GB für 99 akzeptiert; 53 kam mit
  E5 dazu, ohne dass die Größe beziffert war. Vor dem Backfill den freien Platz der Managed
  Database prüfen.

### Eugene entscheidet

* ~~**Bericht 88 im Tagesraster verzichtbar?** 97 liefert je Tag dieselbe Finanzwegtabelle aus
  einem Monatsaufruf — gemessen an einem Betrieb und Monat, auf den Cent (KORREKTUR 8). 88 kostet
  152.840 Aufrufe Historie, 97 5.115. Vorschlag: einige Wochen laufen lassen, dann
  `SELECT befund, count(*) FROM mart.finanzweg_88_97_abgleich GROUP BY 1;` — steht dort über
  viele Betriebe nur „gleich", 88 auf `aktiv: false`. Spart rund sechs Wochen Backfill.~~
  **Entschieden 23.09.2026: 88 ist abgeschaltet** (Migration `0119`), nach drei Stichproben statt
  einiger Wochen Abgleich — Düsseldorf August 2026, Markt Mainz 15.08.2026, Düsseldorf Januar
  2019, jede identisch (`entscheidungen.md`, 23.09.2026).
* ~~**Finanzwege des laufenden Monats (Folge aus `0119`).** Seit 88 abgeschaltet ist, kommen die
  Finanzwege nur aus 97, einem Monatsbericht: Nachlasssummen und Zahlungsmix eines Monats stehen
  erst ab dem 7. des Folgemonats da, und so lange trägt der Rabattbericht (92) keine
  Finanzwegnummer. Möglich wäre, 97 zusätzlich für den laufenden Monat zu holen (ein Teilmonat,
  den der Erstabruf nach Monatsende ersetzt; ~62 Aufrufe je Nacht, ein neuer Einreihzweig). Nicht
  gebaut — erst, wenn jemand die Monatssumme vor dem 7. braucht.~~ **Gebaut am 23.09.2026**
  (`0120`): 97 kommt jede Nacht bis zum Vortag, vorläufig; `importer.md`, „Der laufende Monat".
* **Abnahme des laufenden Monats nach der ersten Nacht (`0120`).** Gegen die Attrappe und den
  Klon getestet, nie gegen LINA. Nach dem Deploy nachsehen:
  `SELECT vorlaeufig, count(*) FROM core.betriebsbericht_abruf WHERE endpunkt = 'getReport:97' AND zeitraum_bis >= current_date - 40 GROUP BY 1;`
  — erwartet eine vorläufige Zeile je Betrieb mit Umsatz, und
  `SELECT count(*) FROM sync.schema_abweichung WHERE endpunkt = 'getReport:97' AND tatsaechlich ? 'zeilen_ausserhalb';`
  = 0 (liefert LINA für einen Teilmonat doch Tage außerhalb, stünde es hier). ~~Offen ist auch, ob
  LINA für den laufenden Monat überhaupt Blöcke bis zum Vortag führt oder erst später.~~
  **Gemessen am 23.09.2026 (ein lesender Aufruf im Browser):** 97 für Wilma Wunder Düsseldorf,
  `von=1.9.2026&bis=22.9.2026&interval=3` → 200, 204.014 Byte, 44 Blöcke = zwei je Tag (Hauptsparten
  und Finanzwege) vom 01.09. bis einschließlich 22.09. (dem Vortag), keiner außerhalb,
  `balanceSumBrutto` 248.004,33. LINA führt den Vortag also schon am Folgetag. Die beiden Abfragen
  oben bleiben die Abnahme in Produktion.
* **86 ein Duplikat von 96?** Am 15.08. lieferte die Debitorenauswertung dieselben 519 Bons wie
  96. Ob sie bei Betrieben MIT Debitoren nur deren Bons führt, ist nicht gemessen. Kostet
  22.821 Aufrufe Historie.
* **Kellnernummer für 53 und 61:** beide nennen den Kellner nicht, nur Blöcke. Die Kopfsumme
  eines Blocks gleicht der Zeile des Kellners in 60 (Düsseldorf: 4.628,25 € = Kellner 1000) —
  eine Zuordnung darüber wäre möglich, ist aber nicht gebaut (sie wäre geraten, solange sie an
  einem Betrieb geprüft ist).

### Zu messen, bevor es gebaut wird (lesend, im Terminal des Nutzers)

* **56 (Finanzwege pro Kellner) und 70 (Tische)** stehen nicht in der Vermessungstabelle und
  sind deshalb nicht gebaut. 70 hat eine echte Tagesantwort im Scratchpad der Sitzung vom
  22.09.2026 (159 Tische, 15.08.2026).
* **114 (Kost-Sach-Bezug):** für Düsseldorf echt leer — an drei weiteren Betrieben messen.
* **81/82 (Gutscheine):** registriert mit `erwartet: false`, nicht geholt; an einem Betrieb mit
  LINA-Gutscheinen messen.
* **Stufe-B-Strukturen an einem zweiten Betrieb:** die Spaltenpläne stammen aus je zwei
  Beispielzeilen an Wilma Wunder Düsseldorf. Besonders 75/76 (Sparte und Zeitfenster in einer
  Spalte), 53/61 (Kellnerblöcke), 113 (`Status`/`Versuche`/`Antwort` nur mit Platzhaltern gesehen).
* **Historische Tiefe:** Düsseldorf Januar 2018 leer, 2020/2022 voll. Leere Antworten für Tage
  mit Umsatz stehen als „leer trotz Umsatz" in der Gegenprobe; ältere als 60 Tage werden nicht
  nachgeholt (`historisch`).

### Risiko, bewusst stehen gelassen

* **Ein 403 für EINEN Betrieb sperrt den ganzen Zugang für 24 Stunden** — der LINA-Sperrpfad des
  Workers ist global, anders als bei FoodNotify (dort ruht nur der Posten). Laut Eugene sind alle
  141 Betriebe erreichbar; tritt es doch auf, ist es in `sync.zugangssperre` sichtbar, und die
  Ursache ist eine Rechtefrage.
* **Der Producer prüft nach dem Backfill jede Nacht alle Monate erneut (27 s am Klon).** Eine
  Wassermarke würde das sparen, aber einen nachträglich auftauchenden Umsatztag in einem alten
  Monat übersehen.
* **`src/messen.ts`, Messung `d2` (Bericht 107) nutzt noch den alten Weg**
  `/finanzen/analytics/getReport` — den, der für jeden Betrieb leere Gerüste liefert
  (KORREKTUR 7). Die Frage selbst ist durch die Vermessung vom 22.09.2026 beantwortet (107 liefert
  auch über `laden=` 500 ohne Rumpf); wer `d2` trotzdem startet, bekommt eine Antwort ohne
  Aussage. Nicht umgebaut, weil der Befehl nur im Terminal des Nutzers läuft (Regel 7a).
* ~~**Der Katalogabzug des MCP-Servers** kennt die neuen `mart`-Sichten noch nicht.~~ **Neu
  gezogen am 22.09.2026** gegen einen vollständigen Klon auf Stand `0115` (lokale `lina` +
  `0102`–`0115`): gegenüber dem Abzug davor genau die sechs neuen Sichten aus `0112`/`0114`
  hinzugekommen, keine andere Sicht verändert. `cd mcp && bun test`: 387 grün;
  `katalog_abzug.test.ts` gegen den Klon grün. ~~Wenn die Auswertungsschicht (M5) dazukommt,
  erneut ziehen.~~ **Erneut gezogen am 23.09.2026** gegen den Klon `lina_m5_0923` auf Stand
  `0118`: nur die Sichten, Kennzahlen und Fallstricke aus `0117`/`0118` kamen dazu.


## Gegenprobe und Ladestand genauer: was nach `0121` offen ist (seit 25.09.2026)

### Möglichkeit, nicht gebaut: die Lochtage 21./22.07.2026 aus den Betriebsberichten füllen

Der Konzern-Umsatzbericht hat den 21. und 22.07.2026 nicht (dreimal nachgeholt, LINA liefert
byte-gleich leer, siehe „Artikelverkaufsbericht: 21. und 22.07.2026" oben). Die Betriebsberichte
**haben** diese Tage je Betrieb — genau deshalb wich die Gegenprobe ab (`fehlerkatalog.md`,
25.09.2026). Zwei tragen sie tagesgenau:

* **97 (Tagesabschluss)**: je Tag ein Block, Hauptsparte × Steuersatz, brutto; über einen Monat
  summiert genau `balanceSumBrutto` (Wilma Wunder Düsseldorf, August 2026, auf den Cent). Der Umsatz
  eines Betrieb-Tags steht damit in `core.tagesabschluss_tag`.
* **90 (Monatsaufstellung)**: je Tag Zeilen mit Anzahl, Brutto, Netto und USt
  (`core.monatsaufstellung_tag`) — damit auch Netto ohne Umrechnung.

Man könnte `core.umsatzbericht_tag` für die Lochtage aus 97 (Brutto, Netto über die Steuersätze)
oder 90 (Netto direkt) ergänzen, mit einer Quellenmarke. **Nicht gebaut**, weil (1) der Umsatzbericht mehr trägt als
den Umsatz (Rechnungen, Gäste, Hauptsparten, Verkaufsstellen — 90/97 liefern nicht alles davon),
(2) eine zweite Quelle für dieselbe Zeile genau die Doppelzählung öffnet, die `mart.finanzweg_tag`
mit „je Tag eine Quelle" ausräumt, und (3) das Round Table und der Vergleichstag dann für zwei Tage
auf einer anderen Definition stünden. Wer es baut: erst in Produktion messen, wie weit 97 und der
Umsatzbericht an vollständigen Tagen übereinstimmen (Brutto je Betrieb-Tag, Juni 2026), dann als
eigene Quelle mit Vorrang Umsatzbericht, nie überschreibend. Bis dahin sagt die Gegenprobe
`umsatzbericht lueckenhaft` und holt nichts nach.

### Nach dem Deploy nachsehen

* `SELECT befund, nachholen, count(*) FROM mart.betriebsbericht_gegenprobe WHERE zeitraum_bis >=
  current_date - 120 GROUP BY 1, 2` — Erwartung: die rund 1.100 Juli-Zeilen stehen auf
  `umsatzbericht lueckenhaft` / NULL; was auf `abweichung` bleibt, ist echt. Die „einigen
  `leer trotz Umsatz`" bleiben dort mit Absicht (ein Loch im Umsatzbericht erklärt keinen leeren
  Bericht) — ansehen, ob es 92 an Tagen ohne Nachlass ist (dann wäre der Befund dort zu streng).
* `SELECT bericht, aussage FROM mart.betriebsbericht_ladestand` — Erwartung: 92/96/86/113 nennen
  einen Tag (etwa „vollstaendig vom … bis <heute − 8>"), 97 „vorlaeufig vom 01.09.2026 bis …",
  jeder Satz endet mit „Stand: …".
* Die Refresh-Dauer in `mart.materialisierung_stand` (`betriebsbericht_sichten_refresh`,
  `dauer_s`). Gemessen auf einem Klon von `lina_m5_0923` mit 454.904 synthetischen Abrufzeilen
  (`lina_gp_0925`, danach gelöscht): die Basis 24,0 s vorher, 32,2 s nachher (sperrend), 40–55 s
  nebenläufig — nebenläufig schreibt jeder Refresh alle ~2.100 Zeilen neu, weil `stand` sich ändert.

### Offen, bewusst nicht gebaut

* **Der Stand kann während Phase C bis zu einem halben Tag alt sein.** Die Basis wird nur in Phase B
  und nach Phase C aufgefrischt; der Satz sagt es jetzt („Stand: …"). Ein Refresh alle paar Stunden
  in Phase C würde das schließen, kostet aber je ~40 s auf der Datenbank neben dem laufenden Import.
  Erst entscheiden, wenn jemand über den veralteten Stand stolpert.
* **Die Karte `ka_ladestand` zeigt weiter Monate.** Die neuen Spalten (`vollstaendig_ab_tag`,
  `vollstaendig_bis_tag`, `vorlaeufig_bis`, `stand`) stehen in der Sicht, nicht in der Karte — ein
  Umbau wäre `metabase/karten-kasse.ts` plus `uebernehmen.ts`, das sofort in Produktion schreibt.
* **Lochtage und Nulltage reichen 120 Tage zurück.** Ein älteres Loch im Umsatzbericht steht in der
  Gegenprobe weiter als `abweichung`/`historisch` — nachgeholt wird dort ohnehin nicht mehr.

## Kassensichten und MCP (M5): was nach dem Bau offen ist (seit 23.09.2026, `0117`/`0118`)

### Nach dem Deploy, in dieser Reihenfolge

* **`0117`/`0118` angewendet?** `SELECT filename FROM public.schema_migration WHERE filename >=
  '0116'`. `0117` frischt beide Materialisierungen im Zug auf; in Produktion ist `core` zu dem
  Zeitpunkt fast leer, das dauert Sekunden.
* **MCP-Server neu starten, NACHDEM die Migration lief.** Der Server liest den Katalog einmal beim
  Start; startet der neue Container vor dem Importer-Container, fehlen ihm Sichten und Fallstricke
  bis zum nächsten Neustart. `/status` → `gestartet` gegen den Zeitpunkt der Migration halten.
* **`bun run metabase/uebernehmen.ts`** — erst danach. Schreibt sofort in die Produktion
  (AGENTS.md). Nicht ausgeführt, weil die Sichten dort vor dem Deploy nicht existieren.
* **Katalogabzug gegen eine vollständige Datenbank neu ziehen**, sobald Produktion `0118` hat, und
  gegen den Abzug aus dem Klon halten. Erwartung: kein Unterschied außer den Kommentaren.
* **Nach der ersten Nacht:** `SELECT * FROM mart.materialisierung_stand WHERE schluessel =
  'betriebsbericht_sichten_refresh'` (Erwartung: `aktuell`), `SELECT bericht, aussage FROM
  mart.betriebsbericht_ladestand` (Erwartung: der jüngste reife Monat für alle Berichte der Stufe A
  vollständig), und `mart.sicht_defekt` (Erwartung: leer — der Gesundheitslauf probiert die 33 neuen
  Relationen als `mcp_leser`).
* **Die Abnahme in Produktion wiederholen**, sobald August 2026 für 92 geladen ist: in ChatGPT oder
  Claude „Wie viele Stück je Artikel liefen im August mit den Glücksrad-Finanzwegen, je Betrieb, bei
  Wilma Wunder?" — Erwartung 149 / 1.413 / 7.335, Durchstarter 12 / 107 / 432. Die Antwort muss den
  Ladestand-Hinweis tragen. `mcp.zugriff` zeigt das SQL.

### Befunde beim Bau, nicht behoben

* **Die älteren Artikelaktion-Karten laufen im Chat nicht.** `aa_kopf`, `aa_betrieb`,
  `aa_verlauf_*`, `aa_artikel`, `aa_liste_pruefung` lesen `core.artikelverkauf_tag` (bewusst, siehe
  `karten-artikelaktion.ts`) — als `mcp_leser` am 23.09.2026 gemessen: SQLSTATE 42501. In Metabase
  laufen sie. Abhilfe wäre eine `mart`-Sicht mit `verkaufspreis` und `umsatz_brutto` je Artikel und
  Tag, die die Karten lesen — dann aber mit der Messung aus `dashboards.md` (8,4 s gegen 0,6 s)
  wiederholt. `aa_nachlass` liest nur `mart` und läuft im Chat.
* **Der Fallstrick `bwa_versatz` hängt an JEDER Abfrage.** Art `deutung`, `sicht` NULL — die
  Regelart prüft nur die Sicht, und NULL heißt „alle". Der Parameter `{"spalten":["bwa_monat"]}` wird
  von `deutung` nicht gelesen. Folge: jede Antwort, auch die auf die Nachlass-Sichten, trägt die
  BWA-Warnung. Nicht angefasst, weil die Fallenfrage 6 genau dieses Verhalten erwartet (sie fragt
  ohne `bwa_monat`); zu entscheiden, ob `deutung` die Spaltenliste beachten soll.
* **`artikel_key` im Rabattbericht setzt Artikelverkäufe desselben Betriebs und Zeitraums
  voraus.** Lädt 92 einen Tag, bevor der Artikelverkauf für ihn da ist, bleibt `artikel_key` NULL
  und wird nicht nachgetragen (der Lader löst nur beim Laden auf). Im Klon mit Artikelverkauf bis
  12.08.2026 waren im August 2.155 von 2.240 Glücksrad-Zeilen aufgelöst. `aa_nachlass` markiert die
  übrigen als „nicht zuordenbar", statt sie wegzufiltern. Ein Nachtrag im Nachlauf wäre der Weg.
* **Klone:** `lina_m5_last` (24 GB, synthetischer Vollbestand der Leistungsmessung) ist am
  23.09.2026 gelöscht. Stehen geblieben: `lina_m5_0923` (Abnahmeklon, Stand `0118`, mit den echten
  Fixtures der Abnahme auf den echten Wilma-Wunder-Betrieben — damit lässt sich die Abnahme
  wiederholen) und `lina_br_0922` (Testklon, von `betriebsbericht.test.ts` geleert, Stand `0121` seit 25.09.2026).
  Beide können weg, sobald niemand mehr nachmessen will: `dropdb lina_m5_0923 lina_br_0922`.

## Aus der Lückenprüfung vom 29.09.2026 — was ein Mensch klären muss

* **Enchilada Aalen: seit 02.08.2026 kein Umsatz**, in LINA weiter täglich 0,00 €. Geschlossen,
  Umbau, Kassenwechsel? Wird am 01.10. von selbst `inaktiv` (60 Tage). **Aposto Augsburg** seit
  13.09.2026 ebenso. Beide stehen in `mart.luecke_monat` („operativer Betrieb seit mehr als 8
  Tagen ohne Umsatz").
  **Nachtrag 05.10.2026:** Aposto Augsburg ist auch **in Yext gelöscht** (Entität `A_03`, zwischen
  18. und 19.09.2026), die letzte Bewertung ist vom 06.09. — drei Quellen sagen dasselbe.
  Das spricht deutlich für eine Schließung. Ein Mensch bestätigt es, dann: Status pflegen und die
  Yext-Zuordnung in `manual.betrieb_fremd_id` entfernen (bis dahin klammern die Analytics sie
  selbst aus und `/status` nennt sie, `docs/fehlerkatalog.md` 05.10.2026). Neu dazu: **Wilma
  Wunder Recklinghausen** seit dem 24.09.2026 ohne Umsatz, in Yext weiter mit Bewertungen.
* **Wilma Wunder Bochum: keine BWA gebucht.** Die Zuordnung stimmt (LINA-ID 5721, LINA liefert
  jeden Monat die BWA-Struktur), alle Werte sind 0 — seit Eröffnung am 28.05.2026 bei 510.780 €
  Umsatz. Frage an die Buchhaltung: wird Bochum in LINA gebucht, oder unter einem anderen
  Mandanten?
* **Adressfehler in LINA** (Stammdatenblatt): Aposto Wuppertal trägt die Adresse von Enchilada
  Wuppertal, Viernheim eine Heidelberger, GSF Gastro „Karmeltenstr." (vermutlich
  Karmelitenstraße). Für uns unschädlich — Yext geht vor, GSF liegt auf Ortsgenauigkeit —, aber
  in LINA falsch.
* **Betriebe mit fremder Kasse** (6, `status = 'fremdkasse'`): Umsatz und Artikel gibt es für sie
  nicht, solange ihre Kasse nicht an LINA hängt. ~~Ob es dafür eine andere Quelle gibt (ikentoo
  u. a.), ist offen.~~ **Gefunden am 28.10.2026:** der Ladenakte-Bericht „Die letzten Tage"
  (`?monat=&jahr=`) liefert für vier der sechs den Tagesumsatz aus dem Kassenblatt, netto, nach
  Getränke/Essen, mit Historie seit mindestens 2012 (`lina-api-inventar-ladenakte.md` §2a).
  Aposto Wuppertal (ikentoo) steht auch dort auf 0. ~~**Offen:** der Import …~~ **Gebaut mit
  `0141`** (Entscheidung Eugene: bestehende Tabelle, `quelle = 'kassenblatt'`). Was danach offen
  ist, steht im Abschnitt „Kassenblatt (`0141`)" unten.
* ~~Sieben operative Betriebe ohne Standort~~ — erledigt mit `0125`: der Nachtlauf ergänzt sie aus
  der LINA-Anschrift und OpenStreetMap. Prüfen nach dem ersten Lauf:
  `SELECT * FROM mart.luecke_monat WHERE quelle IN ('Wetter','Kalender');`

## Management-Regelwerk (`0129`): was nach dem Bau offen ist (29.09.2026)

**Nach der ersten Nacht prüfen — der Monatsabruf der Personalkosten ist nie gegen LINA
gelaufen.** `getPersonalkosten:monat` ist gegen die Attrappe getestet (Regel 7a). Dass der
Monatsaufruf echte Quoten liefert, stützt sich auf den einen archivierten Payload. Nach dem
ersten Lauf:

```sql
-- 1. Kommt etwas an? Erwartung: 25 Monate, gut 50 Betriebe je Monat.
SELECT monat, count(*), count(pek_service) FROM core.personalkosten_monat GROUP BY 1 ORDER BY 1;
-- 2. Ist pek_gesamt eine Quote? Erwartung: nahe persoog_bwa (Payload: 38,10 gegen 38,27).
SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY pek_gesamt - persoog_bwa)
  FROM core.personalkosten_monat WHERE persoog_bwa > 0;
-- 3. Stimmen die Nenner? Erwartung: Stundensaetze 15-30 EUR/h, Service/Kueche/Bar aehnlich.
SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY pk_service_eur / stunden_service),
       percentile_cont(0.5) WITHIN GROUP (ORDER BY pk_kueche_eur  / stunden_kueche),
       percentile_cont(0.5) WITHIN GROUP (ORDER BY pk_bar_eur     / stunden_bar)
  FROM mart.personal_bereich_monat WHERE stunden_service > 0 AND stunden_kueche > 0 AND stunden_bar > 0;
```

**Nachgemessen am 29.09.2026 im Browser, vor dem ersten Lauf** (ein Monatsabruf August 2026 und
ein Tagesabruf 28.09.2026, lokal ausgewertet; Einzelheiten `lina-api-korrekturen.md`, Korrektur 10 c/d):

* **(1) Betriebe:** August liefert `eff` für **56 von 141**, `persoogBwa` für **20** (August ist
  noch nicht gebucht), beides für **18**. „Gut 50 Betriebe je Monat" stimmt für `eff`; für den
  Vergleich gegen die BWA stehen im laufenden und im Vormonat **weniger als 20** zur Verfügung.
* **(2) `pek_gesamt` gegen `persoog_bwa`:** Median der Differenz **−0,18 pp** — der Erwartung
  „nahe" genügt der **Median**. Der einzelne Betrieb nicht: p10 −6,15, p90 +3,34, größte
  Abweichung 9,87 pp; **nur 4 von 18 innerhalb 1 pp**, 11 von 18 innerhalb 3 pp. Auf **einem**
  Monat mit unvollständiger BWA; ein vollständig gebuchter Monat (Juli) steht aus und ist die
  eigentliche Probe, sobald `core.personalkosten_monat` gefüllt ist.
* **(3) Stundensätze** (`pek × eff`): Service **17,8**, Küche **18,8**, Bar **18,6** €/h,
  untereinander gleich. Das stützt die Nenner *indirekt*; der Bericht nennt sie nicht. **Die
  Gesamt-Quote entspricht 22,6 €/h** und enthält also mehr als die drei Bereiche — ungeklärt,
  was.
* **Der Tageswert ist aufgelaufen** — bestätigt: `pekGesamt` am 28.09. im Median **879,5 %**.
* **Ausreißer**, die eine Ampel sofort rot färben: Enchilada Aalen `pekGesamt` 187,1 % im
  August, Domhof 67,9 % (Bereiche 88–119 %). Vor der Abnahme ansehen, nicht wegfiltern.

Liegt (2) weit daneben, ist der Monatsabruf auch keine Quote — dann die Personalampeln je
Bereich über `ampel.regel.im_gesamturteil = false` aus dem Urteil nehmen, bis es geklärt ist.
Bis zur ersten Nacht sind sie leer, und jedes Gesamturteil ist `unvollstaendig`.

**Für Daniel zu entscheiden: das Personal ist fast überall rot.** Mit Budget 34 % und einem
Punkt Toleranz stehen im Juni 40 von 53 Betrieben rot, im Gesamturteil 46 von 57
(`befunde-datenlage.md`). Das Regelwerk tut, was es soll; ob die Toleranz oder das Soll so
gemeint sind, ist eine fachliche Frage. Beides ist ein `UPDATE` (`ampel.soll`, `ampel.regel`),
kein Deploy.

**An die Buchhaltung: Plan-BWA 2026.** Für 2026 hat kein Betrieb einen Plan (2025: 38). Sobald
er in LINA steht, misst die Personalampel automatisch gegen ihn.
Am 29.09.2026 **nicht weiter untersucht**: die Ladenakte führt den Plan im Stammdatenblatt
(`getplanbwa`, `lina-api-inventar-ladenakte.md`), eine Pflegestelle für 2026 wurde bei dieser
Erkundung nicht gesucht.

**Personalstand laut LINA — die Personenliste ist gesperrt, die Kopfzahl nicht.** Daniel möchte die
Bounti-Teilnahme gegen den Personalstand aus LINA halten. ~~`Team > Mitarbeiter > Stammdaten`
liefert für unseren Zugang `access:false`~~ — so stand es hier zuerst, dann am 24.08.2026 als
widerlegt vermerkt, **am 29.09.2026 wiederum widerlegt** (`lina-api-korrekturen.md`, Korrektur 10):
das Blatt ist `denied`. Aber `Stores > Auswertungen > Personalstruktur` liefert je Betrieb und
Monat die **Kopfzahl** nach Anstellungsverhältnis — der Nenner für die Teilnahmequote, mit
zwei Vorbehalten: der Schlüssel ist der Betriebsname (keine `encId`), und die Ansicht führt
Monate nach dem laufenden mit. Ob sie mit den Bounti-Konten zusammenpasst (Bounti: 1.754 von 2.346
aktiven Personen erreichen einen Betrieb), ist ungemessen. Bau erst nach Eugenes Entscheidung —
Registereintrag, Migration und Zuordnung über den Namen sind jeweils eine Aufgabe für sich.
Bis dahin ist der Nenner die Zahl der aktiven Konten in Bounti — und das steht in der Karte.

**Nicht gebaut: „Umsatz Mittagsgeschäft" als Handlungsfeld** (stand in Daniels Entwurf als
Beispiel). Die Zeitfenster gibt es (`mart.umsatz_zeitfenster`), aber keine Regel, ab wann ein
Rückgang ein Handlungsfeld ist. Braucht eine Schwelle von Daniel.

**Das Dashboard „Round Table — Regelwerk-Vergleich"** vergleicht seit `0129` zwei Regelwerke,
nach denen nicht mehr geurteilt wird. Die Seite ist entsprechend beschriftet; ob sie bleiben
soll, entscheidet Eugene.


## Auf `/status` hört niemand zu (05.10.2026)

`docs/importer.md` beschreibt `/status` als Alarm: HTTP 503, wenn ein Mensch hinsehen soll, und
„einen HTTP-Monitor auf `https://<host>/status` legen". Eingerichtet ist keiner — jedenfalls ist
nirgends einer dokumentiert. Die Prüfung `zulauf` stand vom 20.09. bis 05.10.2026 auf `stoerung`
(Yext-Analytics, `fehlerkatalog.md`), und niemand erfuhr es. **Zu entscheiden: Eugene** — Uptime
Kuma auf dem Hetzner-Server, Better Stack oder eine Dokploy-Benachrichtigung; Hauptsache, ein 503
erreicht jemanden. Solange das fehlt, ist jede Prüfung in `/status` nur so gut wie der nächste,
der zufällig nachsieht.

**Zweitens, und damit verwandt:** seit dem 10.09.2026 ist fast jeder Lauf `teilweise`
(3–13 Postenfehler je Nacht, überwiegend FoodNotify-Bestellpositionen mit HTTP 500). Damit
trägt `teilweise` keine Information mehr, und die Herabstufung durch stumme Quellen geht darin
unter. Seit `0130` zeigt `mart.sync_status` die Notiz; ob stumme Quellen einen eigenen Status
bekommen sollen, ist offen.

## Aus den Kassen-Fehleingaben (`0136`, 20.10.2026)

- ~~**Ein Ladefehler gibt nie auf.**~~ **Erledigt in `0136` (Entscheidung Eugene, 20.10.2026):**
  nach `LADEFEHLER_MAX_VERSUCHE` (10) bricht der Worker mit `ergebnis = 'ladefehler'` ab, ab dem
  zweiten Fehlschlag ein Versuch je Nacht. Sichtbar in `mart.posten_aufgegeben` (`endgueltig`).
- ~~**Tischübergabe/Tischübernahme zählen bei manchen Betrieben als Zahlart.**~~ **Erledigt in
  `0136`:** `mart.finanzweg_art()` führt die Gruppe „Übernahme / Übergabe“ als `statistik`, der
  Lader (`finanzwegArt()`) ebenso; `core.finanzweg.art` ist nachgezogen.
- **MCP-Katalogabzug** für `mart.finanzweg_fehleingabe` und `mart.zahlart_monat.tage_fehleingabe`:
  `cd mcp && bun run katalog:abzug` gegen eine vollständige Datenbank.

## Kassenblatt (`0141`): was nach dem Bau offen ist (28.10.2026)

**Nach dem ersten Lauf prüfen.** Der Importer ist nur gegen die Attrappe gelaufen (Regel 7a).
Die Seiten selbst sind echte Antworten vom 28.10.2026.
```sql
-- 1. Monatswerte da? Erwartung: rund 120 Betriebe mit Zeilen, die übrigen ohne Umsatz.
SELECT count(DISTINCT betrieb_key) FROM core.kassenblatt_monat;
-- 2. Was ist fällig? In der ersten Nacht nach den Monatswerten erwartet, danach abnehmend.
SELECT zustand, count(*) FROM mart.kassenblatt_stand GROUP BY 1 ORDER BY 2 DESC;
-- 3. Bremen, Leipzig, Minden, Ratskeller Augsburg, KUZ Mainz: Kassenblatt-Umsatz je Monat
SELECT betrieb, monat, sum(umsatz_netto) FROM mart.umsatz_tag
 WHERE quelle = 'kassenblatt' GROUP BY 1, 2 ORDER BY 1, 2 DESC;
-- 4. "abweichung" ansehen: Kasse und Kassenblatt im selben Monat — Kassenwechsel?
SELECT * FROM mart.kassenblatt_stand WHERE zustand = 'abweichung' AND monat >= '2025-01-01';
```

**Nicht gemessen, nur vermutet:**
- **Wie viele Monate LINA-Kassen-Betriebe vor ihrer Umstellung im Kassenblatt führen.** Diese
  Monate sind fällig und werden geholt (bis `KASSENBLATT_JE_LAUF` je Nacht). Ist die Liste
  unerwartet lang, zeigt Abfrage 2 das.
- **Wann nachgetragene Tage eintreffen.** Bremen zeigte am 28.10. sieben Tage im Oktober mit
  0,00 €. Ob das Ruhetage oder fehlende Einträge sind, weiß nur der Betrieb. Der laufende Monat
  wird jede Nacht neu geholt, der Vormonat bis zum Zehnten, danach greift der Monatswert.
- **Biergarten und andere Umsatzgruppen** bleiben ohne Hauptsparte. Gibt es eine Zuordnung,
  die der Fachbereich bestätigt, ist das eine Zeile in `GRUPPE_ZU_SPARTE`
  (`src/ladenakte/laden.ts`).
- **Aposto Wuppertal** (ikentoo) hat auch im Kassenblatt keinen Umsatz und bleibt `fremdkasse`.
- ~~`mart.pruefung_uebersicht`, Zeile „Betriebsberichte: Betrieb-Tage mit Umsatz ohne Bericht":
  Die Spalte `geprueft` zählt Kassenblatt-Tage mit, `auffaellig` nicht. Nur der Nenner ist
  etwas zu groß; die Sicht wurde in `0141` unverändert übernommen.~~ Behoben noch vor dem
  Deploy (Review 28.10.2026): der Nenner liest `quelle = 'umsatzbericht'`, ebenso
  `mart.gaeste_abdeckung`; `mart.datenstand` kennt den Befund `Kassenblatt`.
- **`mcp/test/katalog.json`** ist von Hand ergänzt. Nach dem Deploy gegen die Produktion neu
  ziehen (`cd mcp && bun run katalog:abzug`).

**Erster Lauf (182, 28.10.2026) — Antworten auf die vier Abfragen:**
1. 115 von 140 gefragten Betrieben haben Monatswerte, 140 von 140 Posten `ok`.
2. `faellig` 1.655 Monate bei 61 Betrieben, `abweichung` 674 bei 74, `lina-kasse` 4.756 bei 76,
   `vor Historie` 5.797 bei 77 (Zahlen und Deutung in `befunde-datenlage.md`, 28.10.2026).
3. Oktober 2026 geladen: Bremen 95.136,23 € (22 Umsatztage), KUZ Mainz 39.369,75 € (7 Tage,
   letzter Eintrag 17.10. — `mart.datenstand` sagt „Umsatz veraltet", das ist richtig so). Leipzig,
   Minden, Ratskeller Augsburg und Aposto Wuppertal scheiterten am Parser (Gesamt ≠ Gruppensumme,
   leere Tabelle; behoben mit Commit `2a0d871`, `fehlerkatalog.md`) und kommen mit dem nächsten
   Lauf nach dem Deploy.
4. `abweichung` ab 2025: dauerhaft bei Park Cafe München, Schlager Cafe Düsseldorf, Freiburg, BS
   Bier & Speisen, Hamm (Ladenakte zählt mehr als den Konzern-Betrieb); punktuell dort, wo unser
   Konzernbericht lückenhaft ist (Juli 2026, Münster 02/2026, Aschaffenburg 07/2026).

**Entscheidungen für Eugene, aus dem ersten Lauf:**
- **Vor-LINA-Monate und geschlossene Betriebe** (rund 1.250 der 1.655 fälligen Monate): die
  Historie lädt sie ab der zweiten Nacht aus dem Kassenblatt — Hamm 2018 bis 05/2021, Aposto Münster
  (insolvent) 2018 bis 07/2025, Kassel, Koblenz, Subergs, GSF Gastro … Das ist „so weit zurück wie
  möglich", aber bei Hamm misst das Kassenblatt bis heute rund 5 % mehr als die Kasse, bei Park Cafe
  und Freiburg deutlich mehr; ihre alten Monate kämen mit dieser Definition. Wer das nicht will:
  `KASSENBLATT_JE_LAUF=0` in Dokploy hält die Historie an, der laufende Monat läuft weiter. Eine
  feinere Regel (Betriebe mit dauerhafter Abweichung von der Historie ausnehmen) ist eine Zeile in
  `mart.kassenblatt_stand`, wenn sie gewünscht ist.
- **Was die Ladenakte bei Park Cafe München, Freiburg, Hamm, BS Bier & Speisen und Schlager Cafe
  mehr zählt als der Konzernbericht** — zweite Kasse, Veranstaltungen, Betriebsstelle? Fachfrage an
  Daniel. Bis dahin bleiben diese Monate `abweichung` und unberührt.
- **Domhof GmbH seit 02/2025 und Heidis Braustüberl seit 04/2024** führen nur noch bzw. nur ein
  Kassenblatt, kein LINA — zwei Fremdkassen-Betriebe, die `mart.betrieb_status` nicht als solche
  kennt. Die Historie holt sie ab der zweiten Nacht; der laufende Monat erst, sobald sie Kassenblatt-
  Umsatz in den letzten 62 Tagen haben (nach der Historie also von selbst).
- **Lehners Karlsruhe, Januar 2026: −98.176,81 € im Konzernbericht** bei 205.258,91 € in der
  Jahresübersicht. Ein negativer Monat, den keine Prüfung meldet — ansehen (`mart.umsatz_tag`,
  Januar 2026, Tage mit negativem Umsatz).
- **Juli 2026** (Lochtage 20.–22.07.): rund 40 Betriebe stehen auf `abweichung`. Die Jahresübersicht
  liefert erstmals einen Sollwert je Monat; eine Prüfzeile „Konzernbericht unter Jahresübersicht
  bei LINA-Kassen" würde Lochmonate ohne Artikelverkaufs-Orakel finden.

## ~~Der Markenfilter verschätzt sich um den Faktor 20~~ (29.10.2026) — erledigt mit `0144`

**Erledigt am selben Tag** (Entscheidung Eugene: bauen, weil oft nach Marke gefiltert wird):
`mart.konzept_zuordnung_basis`, 141 Zeilen mit Statistik, erster Nachlauf in Phase B.
Der Absatz darunter bleibt als Herleitung stehen.

Gefunden beim Nachmessen von `0142` in Produktion. Wer über `mart.konzept_zuordnung` nach
Marke filtert (`konzept = 'Enchilada'`), bekommt vom Planer **einen** Betrieb geschätzt,
tatsächlich sind es 22. Die Tageszeilen von `mart.artikelverkauf` schätzt er dann auf 19.539 statt
1.489.542 und wählt verschachtelte Schleifen mit einer Indexsuche je Zeile, wo ein Hash-Join
richtig wäre. Ursache ist der Join auf den Ausdruck `COALESCE(m.konzept_key, CASE …)` in der Sicht:
Für ihn hat Postgres keine Statistik. `0143` umgeht das nur für die Warengruppe. Der Rest, etwa
5 s auf 1,3 Mio. Zeilen, geht weiter in die Suche je Zeile.

**Was zu entscheiden ist:** Eine kleine Materialisierung „Betrieb → Hauptkonzept“ (141 Zeilen)
mit echter Spaltenstatistik würde jede Sicht treffen, die nach Marke filtert. Sie müsste dann
aber in jedem Nachlauf vor allen anderen aufgefrischt werden, und eine geänderte Markenzuordnung
käme erst nach dem nächsten Lauf an. Nicht gebaut, bis jemand die Fälle zählt, die es braucht.
Messabfrage: `EXPLAIN ANALYZE SELECT count(*) FROM mart.artikelverkauf WHERE konzept = 'Enchilada'
AND geschaeftstag >= '2025-06-01'` und die Zeile `Hash Join … rows=1` unter `konzept kh` ansehen.



## Kassenumsatz unter der Ladenakte: zwölf Betriebe für den Fachbereich (04.11.2026)

Seit `0147` ergänzt der Nachtlauf Lückenmonate aus dem Kassenblatt — aber nur bei Betrieben, deren
Kasse die Monatsübersicht der Ladenakte sonst trifft (`lina_quote` ≥ 0,75). Bei zwölf Betrieben
liegt LINA in zu vielen Monaten darunter — 402 Monate, zusammen 19,2 Mio. EUR (gemessen 04.11.2026):

| Betrieb | `lina_quote` | Monate darunter | Differenz EUR |
|---|---|---|---|
| Park Cafe München | 0,089 | 82 | 8.037.906 |
| BS Bier & Speisen Gastro | 0,433 | 58 | 5.393.770 |
| Enchilada Freiburg | 0,321 | 72 | 2.017.976 |
| Alter Kranen | 0,641 | 37 | 1.369.304 |
| Schlager Cafe Düsseldorf | 0,250 | 15 | 828.881 |
| Enchilada Bayreuth | 0,693 | 31 | 529.849 |
| Enchilada Münster | 0,585 | 43 | 463.558 |
| Enchilada Hamm | 0,308 | 45 | 359.439 |
| Eat Tasty Mainz (geschlossen) | 0,609 | 9 | 166.259 |
| Heidis Braustüberl | 0 | 8 | 27.612 |
| Wilma Wunder Viernheim | 0,727 | 1 | 8.800 |
| SCHAFFERONE | 0,737 | 1 | 4.385 |

Bei Freiburg trifft die Ladenakte die BWA, die Kasse liegt jeden Monat rund 13 % darunter. Bei
Münster und Bayreuth sind es meist nur 1–3 % — dort könnte die Ladenakte eine Gruppe führen, die der
Konzernbericht nicht zählt (Gutschein, Divers). Viernheim und SCHAFFERONE liegen knapp unter der
Schwelle und rutschen mit dem nächsten getroffenen Monat darüber.

**Frage an den Fachbereich:** Was zählt die Ladenakte dort zusätzlich — eine zweite Kasse, eine
Betriebsstelle, Lieferdienst, eine Schwester-GmbH (bei BS Bier: „Lauterbacher am See" ist ein eigener
LINA-Betrieb)? Erst dann lässt sich entscheiden, ob der Umsatz dieser Betriebe angehoben werden darf.

```sql
SELECT betrieb, lina_quote, count(*) AS monate, round(sum(jahresuebersicht - umsatz_lina)) AS differenz
  FROM mart.kassenblatt_stand WHERE zustand = 'abweichung' AND monat < date_trunc('month', current_date)
 GROUP BY 1, 2 ORDER BY 4 DESC;
```

## LINA-API-Schlüssel von Bounti und Sell & Pick tragen Schreibrechte (06.11.2026)

Gesehen in der Ladenakte der Franchise (`tab=apikey`, Bildschirmfreigabe Daniel). Beide
Schlüssel, angelegt von Tobias Lindemann, ohne Ablaufdatum, tragen neben Leserechten auch
*Kommunikation mit Webkasse* (bucht an der Kasse), *Import von Jomosoft-Umsatzdaten* und
*Schichten und Zertifikate schreiben*; Sell & Pick dazu *Artikelstammdaten schreiben*. Ob die
Anbieter das brauchen, kann nur der Fachbereich mit den Anbietern klären — für Bounti, das
nach `bounti-api-inventar.md` Personal liest, ist kein Grund für Kassenbuchungen erkennbar.
Wer klärt: Daniel / Tobias Lindemann. Details: `lina-third-party-api.md`.

**Dazu (07.11.2026):** Die Ladenakte zeigt die Schlüsselwerte aller API-Keys **im Klartext**, in
jedem Betrieb, für jeden mit Zugriff auf die Ladenakte — auch die mit Schreibrechten auf die Kasse.
Ein Schlüssel ist zwar an eine IP gebunden, aber wer die IP des Anbieters nutzt oder die Bindung
ändern darf, braucht nur noch den Wert. Wer klärt: Daniel / Tobias Lindemann, ggf. mit Gastro-MIS.

### Sieben laufende Enchilada ohne LINA-Daten-API (07.11.2026)

Bremen, Hamm, Hannover, Karlsruhe, Leipzig, Minden und Münster haben im LINA-Marktplatz weder
Sales, Team noch Article Data API gebucht, die übrigen 15 Enchilada alle drei. Ohne Buchung gibt
es dort keinen TPAPI-Schlüssel — also auch kein Personal je Stunde. Ebenso Schlager Cafe
Düsseldorf und zwölf der 15 Deutschen Konzepte. Zu klären (Daniel): Absicht oder vergessen, und
ob die Buchung nachgeholt wird. Messung in `docs/lina-third-party-api.md`, Abschnitt „Trockenlauf".

**Antwort Daniel, 09.11.2026:** Den Betrieben ohne Schnittstelle fehlt die ISP (LINAs
Personalplanung) — ohne sie keine Daten-API. Daniel versucht, das nachzuziehen. Leipzig ist
geschlossen (steht seit 04.11. in `pflege/betrieb_schliessung.csv`) und fällt damit raus.
Offen bleibt also: sechs Enchilada, bis die Buchung kommt. Wird nachgebucht, holt ein erneuter
Lauf von `bun run tpapi-schluessel --anlegen` die Schlüssel ohne weitere Änderung nach.


## TPAPI: drei offene Punkte nach dem Bau von `0149` (09.11.2026)

~~**1. `personalkostenprotag` — dürfen die Zeilen aggregiert in `raw`?**~~ **Entschieden am 12.11.2026 (Plan Stufe 2, S5; `0151`): ja, eine Zeile je Betrieb und Tag, die Zeilen je Person kommen nirgends an.** Ursprüngliche Frage: Der Endpunkt liefert eine
Zeile je Person (`h_brutto`, `h_zuschl_25/40/50`, `brutto`, `lohnkosten`), ohne Namen — in kleinen
Teams ist die Person trotzdem rückführbar, und `raw.api_antwort` ist append-only. Stufe 1 holt ihn
deshalb nicht. Frage an Eugene: eine Zeile je Betrieb und Tag (aggregiert) in `raw`? Dann könnte
`core.personalkosten_tag` die Zuschlagsstunden tragen — die Zahl, die die Lohnbuchhaltung meint.
Bis dahin bleibt es bei `personalkostenprostunde`.

**2. Teilt sich das TPAPI-Limit mit Bounti und Sell & Pick?** `getlimit` stand bei Wilma Wunder
Nürnberg am 09.11.2026 schon vor unserem zweiten Aufruf auf 7 (Details in
`lina-third-party-api.md`). Der Importer verlässt sich bewusst nicht auf `getlimit` (D6), sondern auf
Takt und Verteilung: rund 22 Aufrufe je Laden und 15 Minuten gegen dokumentierte 100. **Zu messen
nach der ersten Nacht:** `SELECT zustand, count(*) FROM sync.tpapi_zugang GROUP BY 1` — steht dort
`gebremst`, zählt das Limit fremde Anbieter mit, und der Takt muss angepasst werden.

~~**3. Ratskeller Saarbrücken: Personal-Endpunkt antwortet leer.**~~ **Erledigt 09.11.2026:** werktags
liefert er (26.10.: 17 besetzte Stunden), sonntags ist zu. BS Bier & Speisen liefert ebenfalls.

## TPAPI nach dem ersten echten Lauf (09.11.2026, Lauf 195, `0150`)

**4. Zwei laufende Betriebe mit Schlüssel planen ihr Personal nicht in LINA — Frage an Daniel.**
Enchilada Rosenheim: 64 geholte Tage, keine Schicht, 54 davon mit Umsatz. Wilma Wunder Bochum:
letzte Schicht am 25.09.2026, seitdem 49 Umsatztage ohne. Beide stehen seit `0150` in
`mart.tpapi_zugang` als `Schluessel ohne Schichten` und in `mart.pruefung_uebersicht`. Was zu klären
ist: planen die beiden woanders (dann ist der Befund dauerhaft und gehört in eine Ausschlussliste
wie `manual.kalender_ausschluss`), oder ist die Planung in LINA eingeschlafen (dann ist es eine
Frage an die Betriebsleitung, keine an den Importer)?

**5. Aposto Wuppertal Alte Papierfabrik: Modul Personal nicht lizenziert.** Der einzige der 41
Schlüssel mit `Module 'Personal' not licensed`. Wenn das Haus Personal je Stunde haben soll, muss
Daniel die Buchung ergänzen; sonst bleibt der Zustand, und `mart.personal_rueckstand` lässt ihn aus.

**6. Novemberplanung fehlt bei zwei Betrieben.** Aposto Schweinfurt und Enchilada Marburg liefern
seit dem 01.11.2026 keine Schichten (letzter Tag mit Schichten 31.10., 6 von 14 Tagen besetzt).
Sieht nach einem Dienstplan aus, der für den Monat noch nicht erfasst ist — was zugleich die offene
Frage aus `lina-third-party-api.md` („Zeiterfassung oder Dienstplan?") Richtung Dienstplan
beantwortet: eine Zeiterfassung wäre nicht leer. Das 14-Tage-Fenster holt es nach, sobald geplant
ist; bleibt es leer, kippt der Befund von selbst auf `Schluessel ohne Schichten`. **Am 16.11.
nachsehen**, ob `letzter_tag_mit_schichten` bei beiden weitergewandert ist.

## TPAPI Stufe 2a: was nach dem Deploy zu messen und zu entscheiden ist (12.11.2026, `0151`)

Gebaut und gegen die Attrappe getestet, **nie gegen das echte LINA gelaufen**. Alles Folgende ist
ungemessen. Plan: `plan-tpapi-stufe2.md`.

~~**7. Formprobe laufen lassen (Eugene, im Importer-Container).**~~ **Erledigt am 12.11.2026** (Ergebnis: `lina-third-party-api.md`, Abschnitt „Formprobe, 12.11.2026“; Lader seit `0153`). `bun run tpapi-formprobe --tag
<Tag>` per `docker exec`, danach einmal mit `--alle` (Befehlszeile und Umfang:
`lina-third-party-api.md`, Abschnitt „Die Formprobe"). Ohne sie gibt es keinen Lader (Schritt 2b):
die Feldwerte von Journal, Bons und Artikelstamm sind nicht gemessen. Das Ergebnis gehört in
`lina-third-party-api.md` und in Plan §8.

**8. Freier Plattenplatz vor dem Vollabzug — nachsehen, bevor die ersten Nächte laufen.** Das
Journal ist der große Posten: ~1–2 MB je Betrieb und Tag (gemessen an zwei Betrieben am 07./09.11.),
roh in `raw.api_antwort`, append-only. **Annahme aus synthetischen Daten, nicht gemessen:** auf dem Klon
(12.11.2026, 41 Betriebe, 58.463 Tage in `listdays`, im Mittel 1.426 je Betrieb) belegte ein
synthetisches Journal mit 2.329 Zeilen 1,6 MB als Text und **159 KB als `jsonb`** in
`raw.api_antwort`. Hochgerechnet sind das für Journal und Bons zusammen grob 12–15 GB für den
Vollabzug und danach rund 3 GB im Jahr. Echte Daten wiederholen sich weniger als synthetische und
können das Zwei- bis Dreifache brauchen — also mit bis zu 45 GB rechnen, bis die erste Woche es
misst. Dazu kommen in Schritt 2b die `core`-Tabellen in ähnlicher Größenordnung. Nach der ersten Woche
`SELECT endpunkt, bytes FROM mart.tpapi_abruf_stand` und `pg_total_relation_size` der
`raw.api_antwort`-Partitionen ansehen; reicht der Platz nicht, ist `TPAPI_NACHLADEN_JE_LAUF` die
Bremse (0 hält das Nachladen an, der Rückstand bleibt sichtbar).

**9. Liefert `personalkostenprotag` Tage, die älter als ein Jahr sind?** Stufe 1 hat den Horizont 365
(LINAs Jahr für `personalkostenprostunde`); für den Rohabzug fragt der Rückstand bei Betrieben mit
tiefer `listdays` bis zum Kassenstart zurück. Liefert LINA dort kein 200, bleiben die Tage im
Rückstand, und `stockt` schlägt an, sobald sonst nichts mehr fehlt (Plan §8, Abweichung 2). Die
Formprobe misst es (Alterstest). Gleiche Frage für `personalkostenprostunde` und `journal`.

**10. Zeitzone von `listdays`.** Gelesen wird `businessdate` über die Berliner Wanduhr; ob die Werte
auf Berliner Mitternacht liegen, ist nicht gemessen. Das Log zählt die Abweichungen
(`listdays_nicht_berliner_mitternacht`); die Formprobe zeigt die Lesarten. Die Angabe „Aalen ab
22.10.2019" stammt aus einer Probe, die über UTC rechnete, und kann einen Tag zu früh sein.

**11. Schlüssel für zwei insolvente Betriebe mit Buchung (Besitos MG, Enchilada Bruchsal).** Das
Schlüsselskript überspringt geschlossene und insolvente Betriebe bisher; ihre Historie wäre mit einem
Schlüssel zu haben (Plan §6). Frage an Eugene, ob sie angelegt werden sollen.

**12. 22 laufende Betriebe ohne Daten-API — Frage an Daniel.** Mehr Betriebe gibt es nur über
Buchungen im Marktplatz, nicht über Code; danach `bun run tpapi-schluessel --anlegen` im Terminal des
Nutzers (Regel 7a). `mart.tpapi_zugang_modul` zeigt je Betrieb und Modul, wer fehlt
(`operativ ohne Schluessel`).

**13. Nach der ersten Nacht ansehen:** `SELECT * FROM mart.tpapi_rueckstand WHERE stockt;` (Erwartung:
leer), die Summe von `tage_fehlend` fällt von Nacht zu Nacht, `SELECT zustand, count(*) FROM
sync.tpapi_zugang GROUP BY 1` (steht dort `gebremst`, zählt das Limit fremde Anbieter mit — dann
`TPAPI_GRENZE_JE_BETRIEB` senken), `mart.tpapi_abruf_stand.geaendert` (ändert sich ein Tag nach dem
Fenster noch, reicht S7 nicht), und die Laufdauer: die TPAPI-Spur hält den Lauf in Phase C auf
`laeuft` (`importer.md`).

~~**14. `getforecastperday` bleibt aus,** bis die Formprobe `from`/`to` misst;~~ **Erledigt mit `0153`:** die Formprobe hat `from`/`to` (`dd.mm.yyyy`) gemessen, der Endpunkt ist aktiv. Ursprünglicher Text: danach `aktiv: true` im
Register und die Sicht-Endpunktliste anpassen. Und Schritt 2b (Lader, `mart`, Karten, Abgleich nach
S10) ist zu planen, sobald die Formprobe vorliegt.

## TPAPI Stufe 2b: was nach dem Deploy zu lesen und zu entscheiden ist (12.11.2026, `0153`)

⚠️ **Gebaut und gegen die Attrappe getestet, nie gegen das echte LINA gelaufen.** Kein Wert aus
Journal, Bons, Personalkosten je Tag, Prognose oder Kassenstamm ist an echten Daten gemessen. Plan:
`plan-tpapi-stufe2.md` §5, §8 („Offen nach 2b“).

**15. Den Abgleich lesen (Eugene oder Agent, nach dem ersten echten Lauf — die Messung, an der alles
hängt).** `SELECT * FROM mart.kassenjournal_abgleich_monat WHERE monat = …`: trifft die Deutung „was
ist Umsatz im Journal“ (`umsatz_trifft_pct` nahe 100 bei allen Betrieben)? Steht stattdessen einer
der Kandidaten höher (`kandidat_nur_boniert_pct`, `kandidat_ohne_nachlass_pct`), ist
`mart.kassenjournal_zeilenart()` zu ändern — an dieser einen Stelle. Dazu
`mart.kassenjournal_finanzweg_stamm` (`befund = 'nummer trifft'`?), `mart.kassenjournal_stamm_pruefung`
(`im_kassenstamm_pct` nahe 100?), `mart.kassenjournal_nachlass_abgleich` (ist die Rabattzeile der
Nachlassbetrag?), `mart.kassenjournal_storno_abgleich` (zählt ein Sofortstorno doppelt?),
`mart.kassenbon_abgleich` (Bons gegen 96, Gäste gegen den Umsatzbericht). **Bis dahin ist keine
Umsatzzahl aus dem Journal belastbar.** Ergebnis in `plan-tpapi-stufe2.md` §8 und
`datenherkunft.md`.

**16. Horizont: alles oder 24 Monate? (Entscheidung Eugene, nach den ersten echten Größen.)** Gerechnet
auf dem Klon (synthetisch): Journal 24 Monate ~9 GB, alles ~32 GB. Messen:
`mart.tpapi_core_stand.bytes_ausserhalb_horizont`, `pg_total_relation_size('core.kassenjournal')`,
`mart.speicher_stand`. Soll alles nach `core`: `TPAPI_CORE_MONATE=0`, der Lader holt den Rest aus
`raw` ohne Aufruf gegen LINA. Zusammen mit Punkt 8 oben (Plattenplatz für `raw`).

**17. MCP-Katalogabzug ziehen.** `cd mcp && MCP_DATABASE_URL=… bun run katalog:abzug` gegen eine
**vollständige** Datenbank (Produktion, nach dem Deploy); `mcp.achsen_ableiten()` hat die 18 neuen
Sichten aufgenommen, die Abzugsdatei `mcp/test/katalog.json` nicht. Ohne Abzug scheitern die
Katalogtests nicht, aber der Stand driftet (20.09.2026: 37 Sichten).

**18. Karten.** Es gibt **keine** (B16). Erst bauen, wenn Punkt 15 gemessen ist: Stunde × Artikel ×
Warengruppe, Gäste je Bon, Prognose gegen Ist (nur `prognose_grundlage = 'vorab'`), Arbeitsstunden je
Tag. Frage vorab: soll das Journal die Betriebsberichte ablösen (S10) oder neben ihnen bleiben?

**19. Die Rechte der Leserolle in Produktion nachsehen — vor und nach dem Deploy.** `SELECT * FROM
mart.mcp_rechte_pruefung;` stand am 12.11.2026 in Produktion auf zwei Zeilen (`mcp.zugriff`,
`mcp.zugriff_zugriff_id_seq`, `leser_darf = true`), seit dem 09.11.2026 (`0149`, `0150`, `0151` rufen die Funktion
`mcp.rechte_auffrischen()` auf) (`fehlerkatalog.md`, 12.11.2026). `0153` repariert das und bricht
ab, wenn die Prüfung danach nicht leer ist. **Zu klären:** ob `/status` des MCP-Servers seit dem
09.11. auf 503 stand und ob jemand es gelesen hat (nicht nachgeprüft); ob `mcp.zugriff` in der Zeit
gelesen wurde (nicht nachgeprüft). Bis `0153` angewendet ist, steht die Lücke offen — der Prüfer
(`MCP_KATALOG`) lehnt die Abfrage trotzdem ab.

**20. Ungeprüfte Annahmen aus Plan §8 („Offen nach 2b“), die der erste Lauf klärt:** ob die Verweise
`recipe.detailcategory → category → grosscategory` über `id` laufen (`mart.kassenartikel.warengruppe`
leer = nein); ob `h_brutto` Pausen enthält; ob LINA Prognosen für Zukunftstage liefert
(`tage_voraus_erstmals`) und nachträglich ändert (`aenderungen`); ob die erste Lader-Nacht in die
Zeitgrenze passt (rund 140.000 Rohsätze, gerechnet 34,8 ms je Journaltag auf dem Klon — eine
Annahme); ob der Lader die dritte Spur in Phase C ohne Lockkonflikt mit dem Rohabzug schafft
(`FOR UPDATE` an der Abrufzeile); ob `fixedwe` der Kasse fast überall `gleich` `fixer_we` aus den Konzernberichten ist
(`mart.kassenartikel_fixedwe_abgleich`, Regel 5 — beantwortet die Herkunft, nicht die Pflege).

## LINAs Umsatzprognose als Vergleichsbasis: was nach dem Deploy zu messen ist (12.11.2026, `0154`)

⚠️ **Gebaut und gegen die Attrappe getestet, nie gegen das echte LINA gelaufen.** Anlass und
Begründung: `entscheidungen.md` (12.11.2026), Plan: `plan-tpapi-stufe2.md` §8 (Nachtrag).

**21. Liefert LINA Zukunftstage — und wie weit?** Nach der ersten Nacht:
`SELECT befund, vorlauf_angefragt_tage, vorlauf_geliefert_tage, count(*) FROM mart.umsatzprognose_horizont
GROUP BY 1, 2, 3;`. Erwartung (Annahme): `liefert bis fensterende`. Steht `liefert kein heute`, gibt es
**keine** Vorabprognose — dann ist LINAs Prognose als Vergleichsbasis nur nachträglich zu haben, und
Punkt 22 entscheidet alles. Liefert LINA kürzer, `TPAPI_PROGNOSE_TAGE_VORAUS` auf den gelieferten Wert
setzen (kostet nichts, aber die Zahl soll stimmen).

**22. Ändert LINA ihre Prognose nach dem Tag?** Ab etwa zwei Wochen nach dem Deploy, dann wöchentlich:
`SELECT * FROM mart.umsatzprognose_nachher_betrieb ORDER BY befund, betrieb;`. **Freigabe** der
nachträglich geholten Historie als Vergleichsbasis erst, wenn alle Betriebe über einige Wochen
(Vorschlag vier) `unveraendert` zeigen, mit `groesster_abstand_tage` über 28 — Entscheidung Eugene, in
`entscheidungen.md`. **Was die Sicht nicht misst:** ob Jahre alte Prognosen so geliefert werden, wie sie
damals ausgegeben wurden. Vorschlag: nach drei Monaten einige Historienmonate eines Betriebs ein
zweites Mal holen (ein einmaliger Einreihweg) und gegen den ersten Abzug vergleichen — der Verlauf
nimmt den zweiten Abzug von selbst auf, `mart.umsatzprognose_verlauf` zeigt dann je Tag zwei
nachträgliche Werte. Nicht gebaut.

**23. Was genau prognostiziert LINA?** Angenommen: **netto** wie `mart.umsatz_tag.umsatz_netto`, ohne
Trinkgeld, für den Geschäftstag 08:00–07:59. Nicht belegt — die Formprobe hat nur die Form gemessen.
Prüfen, sobald es Vorabwerte und Ist gibt: liegt `bias_pct` in `mart.umsatzprognose_guete` (Vorlauf 0)
bei allen Betrieben deutlich über null, in der Größenordnung der Mehrwertsteuer, ist es eher brutto. Ebenso offen: ob LINA
für Ruhetage 0 prognostiziert (`tage_geschlossen_mit_prognose`).

**24. Abzug nach 08:00.** Ein Abzug, der nach 08:00 läuft, zählt für den heutigen Tag nicht mehr als
Vorlauf 0, sondern ist nachträglich. Phase A beginnt um 05:02 und holt die Prognose am Ende des
Rohabzugs; ob sie bei allen Betrieben vor 08:00 fertig ist, ist nicht gemessen —
`SELECT min(prognose_gesehen_ab AT TIME ZONE 'Europe/Berlin')::time, max(...)::time FROM
mart.umsatzprognose_vorlauf WHERE vorlauf_tage = 0 AND geschaeftstag = current_date - 1;`.


## 17.11.2026 — Nach dem Entfernen von Sell & Pick

1. **Fällt der Zähler?** 64 Schlüssel von Sell & Pick sind gelöscht (`docs/lina-third-party-api.md`).
   Ob `getlimit` vor unserem ersten Aufruf jetzt nahe 0 steht statt bei 50, ist nicht gemessen —
   `bun run tpapi-probe` per `docker exec`, wenn kein Lauf aktiv ist. Bleibt er bei 50, war es nicht
   Sell & Pick; dann `TPAPI_GRENZE_JE_BETRIEB` (40) nicht anheben.
2. **„Kaoix" bei COYACAN** (angelegt von Daniel, Drittanbieter sell&pick, nur Journal lesen): noch
   gebraucht? Frage an Daniel.
3. **„TestRosi" im Testladen** (Ebene Betrieb, angelegt von „Support Wilmawunder", Schreibrechte auf
   Artikelstamm, Webkasse und Schichten): LINA zeigt uns keinen Löschknopf. Frage an Daniel, wer ihn
   entfernen kann.
4. **Regel 7a.** Am 17.11.2026 gelangen vier LINA-Anmeldungen aus der Agentenumgebung beim ersten
   Versuch — mit abgeschalteter Sandbox des Werkzeugs, also über den Netzwerkweg des Rechners. Das
   spricht dafür, dass am 26.07.2026 der Weg der Sandbox abgewiesen wurde. Die Regel bleibt, bis
   Eugene sie ändert; ein Auftrag im Einzelfall ist damit aber technisch ausführbar.

## 18.11.2026 — FoodNotify: Scope-Token und interne Schnittstelle

Grundlage: `docs/foodnotify-api-inventar-offiziell.md` (Messung mit Token, Detailmessung, Was das für den Importer
heißt) und `docs/foodnotify-api-inventar-intern-2026-11.md`. Gemessen ist nur Wilma Wunder, je Pfad ein Aufruf.

1. ~~**Was vor einem Umbau noch zu messen ist.** Sechs Registereinträge tragen mit dem Token (`fn:betriebe`,
   `fn:bestellungen`, `fn:bestellung`, `fn:rezept`, `fn:rezept_zutaten`, `fn:rezept_meta`), `fn:rezepte` nur über
   `/api/recipe-viewer/recipes`, `fn:kostenstellen` über `/api/erp/core/{userId}/erps`; abgewiesen sind `fn:profil`,
   `fn:pos_standorte`, `fn:bestellpositionen` (`/change`) und `fn:inventuren`. Offen:
   `/api/recipes/{id}/ingredients` an einem Rezept **mit** Zutaten (das gemessene war leer — trägt die Antwort
   `artikelId`?); `/api/erp/stocktakings/{uuid}/items` mit einer bekannten Inventur; die Felder von
   `markedShopOrder.products[]` im Bestellkopf gegen `/change` aus `raw.api_antwort` (ersetzt der Kopf die
   Positionen? Laut altem Inventar nur `price, productId` — vermutlich nicht). **Läuft:** dieselben Lesepfade mit
   der Cookie-Sitzung im Browser, für die Antwortformen und den Vergleich Token gegen Sitzung.~~
   **Endstand 18.11.2026** (`foodnotify-api-inventar-offiziell.md`, „Endstand"): Mit der **Sitzung** antworten 13
   von 14 Registerpfaden (Bestellansicht nicht gemessen), auch `/change` und `/api/erp/stocktakings/{uuid}/items`
   (`payloads/foodnotify-2026-11/messung-sitzung-2026-11-18.md`). Mit dem **Token** tragen sechs, zwei über einen
   anderen Pfad, vier sind abgewiesen (`fn:profil`, `fn:pos_standorte`, `fn:bestellpositionen`, `fn:inventuren`);
   die Zutaten tragen auch mit Token `artikelId` (ein Rezept, 5 von 6 Zutaten). `markedShopOrder.products[]` hat
   nur `price` und `productId` — **kein Ersatz für `/change`**. Folge: Rezepte gingen mit Token, Bestellpositionen
   und Inventuren nur mit Sitzung. Ob ein gemischter Betrieb gewollt ist, ist nicht entschieden. Weiter offen ist
   nur der Vergleich Token gegen Sitzung auf **Zeilenebene**.
2. ~~**Die drei anderen Marken:** dieselben 22 Scopes? Dieselben Pfade? (Entscheidung Eugene: erst nach dem Inventar.)~~
   **Gemessen 19.11.2026** (`bun run fn-token-probe`, `payloads/foodnotify-2026-11/fn-token-probe-2026-11-19.md`):
   die 14 Importer-Pfade in Registerform bei allen vier Marken, **gleiches Ergebnis bei jeder Marke** — Rezepte
   (über `recipe-viewer`, Kopf, Zutaten mit `artikelId`, Meta), Bestellliste und -kopf, Warenstamm und Kassenartikel
   tragen; `/change`, Inventuren und `/api/recipes` sind 403 „scope-limited". Offen bleibt: ob die Tokens dieselben
   Scopes tragen (`grantable-scopes` nur bei Wilma), Zeilenvergleich Token gegen Sitzung, und warum die Rezeptliste
   mehr Rezepte zählt als `link-targets` (Enchilada 2.079 gegen 1.972, sonst 1–10).
3. **Sechs Importer-Pfade stehen in keinem Bundle** (`/api/recipes`, `/{id}`, `/ingredients`, `/meta`,
   `/api/erp/stocktakings/{uuid}/items`, Bestellansicht). Braucht die Oberfläche sie nicht mehr, kann FoodNotify
   sie ohne Ankündigung abschalten. Wächter ist `mart.quelle_zulauf` (`fn:rezepte`, `fn:rezept_*`,
   `fn:inventurpositionen` stehen in `src/sync/quellen.ts`) — nichts zu bauen, aber nicht wundern.
4. **`full-access`:** wer stellt es aus, öffnet es die Pfade mit „does not support scope-limited tokens"
   (darunter alle `/api/1.0/…`, `/change` und die Inventuren)? Hypothese. Kein Support-Kontakt (Entscheidung
   18.11.2026) — bleibt offen.
5. **`link-targets`: `restaurantId` und `updatedAt`** je Rezept (13.253 Zeilen; die Rezeptliste der neuen
   Oberfläche zählt am selben Tag 13.263): Eigentümer oder Verwendung? Änderungsdatum des Rezepts? Wäre beides
   wahr, gäbe es den Betriebsbezug und einen Änderungsfilter für den Umlauf (`0134`). Nicht geprüft.
   **Nachtrag 19.11.2026 (Tagesmessung, `fn-probe-2026-11-19-tag.md`):** `link-targets` liefert **alle 13.265 Rezepte
   der Marke** (nicht die der Anbindung), **17 verschiedene `restaurantId`** mit 42 bis 1.166 Rezepten. Ob
   `restaurantId` Eigentümer oder Verwendung meint, ist weiter nicht entschieden; `updatedAt` siehe Punkt 14.
6. **`core.pos_artikel` und `core.ware_stand`** sind mit der Sitzung seit 01.08. bzw. 27.07.2026 erreichbar und
   jetzt auch mit Token (`/api/pos/mapping/{connectionId}/articles`, `/api/{erpId}/products`). Am Zugang liegt die
   Leere nicht. Frage 2 aus „Drei `core`-Tabellen mit null Zeilen" (14.08.2026) ist die eigentliche Entscheidung.
   **Nachtrag 19.11.2026 (`fn-probe`):** Alle 32 Anbindungen von Wilma Wunder sind `amadeus`; drei gemessen: 35,0 %,
   49,4 % und 57,6 % der Kassenartikel tragen ein Rezept, PLU numerisch und je Anbindung eindeutig. Warenstamm in
   Seiten zu 20 (746 und 97 Produkte bei zwei Kostenstellen — **beide das „AAA Testrestaurant Wilma Wunder"**, siehe
   unten). Füllbar ist beides; offen ist die Entscheidung und der Umsatzanteil, den die zugeordneten Artikel tragen.
   **Nachtrag 19.11.2026 (Seitengröße, `fn-probe-2026-11-19-tag.md`):** `page_size` wird angenommen und **nicht
   gekappt**: `page=1&page_size=1000` liefert alle 746 Produkte der Kostenstelle 11035 in einem Aufruf (6,4 s,
   1,07 MB; 100 → 8 Seiten, Standard 20 → 38). Ein Abzug ist damit ein Aufruf je Kostenstelle. Obergrenze über 1000
   nicht gemessen. ~~**Preisfelder:** `unitPrice` ist bei 746 von 746 gefüllt, **`pricePerUnit` bei 0** (immer `null`),
   ebenso `packagingUnit`, `packagingUnits`, `baseUnitQuantity`, `baseUnitUnit`; `packagingQuantity` 99,5 %,
   `ingredient.artikelId` 99,5 % (gleich dem Zeilenfeld `artikelId`). `timeModified`: 650 von 746 aus 2024, nur 13 aus
   2026 — **kein Preisänderungsdatum**.~~ **Korrektur 19.11.2026: 11035 ist das „AAA Testrestaurant Wilma Wunder Bar"**
   ohne Lieferantenkatalog; die Füllgrade gelten nur dort. An der echten Kostenstelle 7984 (Bar Ballplatz,
   `fn-probe-2026-11-19-echt.md`): 206 Produkte in einem Aufruf, `pricePerUnit`/`packagingUnit(s)` bei den 110
   bestellbaren Waren mit Katalog gefüllt (Katalogpreis je Einheit, Bestelleinheit mit Preis), `preferredShopUnit` 0 %,
   `ingredient.artikelId` 94,2 %, `timeModified` 19.08. bis 19.11.2026 (bewegt sich; was es auslöst, ist nicht
   gemessen). ~~Offen: wie `unitPrice` je Basiseinheit zu lesen ist und ob er der Bestellpreis
   ist.~~ **Beantwortet 19.11.2026 (am Klon gegen die Bestellungen, `0157`):** `unitPrice` ist der Preis **je Einheit**
   (kg, l) und folgt dem Preis der letzten Bestellung — ~~170 von 181 seit Juni bestellten Waren~~ (Testrestaurant
   gegen ganz Wilma Wunder) an der echten Kostenstelle 7984 gegen ihre eigenen Bestellungen 141 von 163, seit Juni
   99 von 106; `pricePerUnit` ist der Lieferantenkatalog. Seit `0157` wird der Warenstamm täglich geladen (Wilma
   Wunder), mit beiden Preisen. (Die Frage zum Warenstamm steht hier unter Punkt 6, nicht unter 13.)
7. **Der Token-Inhaber ersetzt das Testtoken** („CF Analytics", Id 179). Soll der Importer ein Token nutzen, gehört es
   in eine Umgebungsvariable, nie in `raw`, Log oder Messdatei (Regel 2); dann je Marke ein Token.
8. ~~**Host des FoodNotify-MCP-Servers** unbekannt (`api3…/mcp`, `connect…/mcp` → 403 „Invalid Host header").~~
   **Gefunden 18.11.2026:** `https://my.foodnotify.com/mcp` (`docs/foodnotify-mcp-server.md`). Offen bleibt die
   **Werkzeugliste**: sie gibt es nur nach OAuth-Anmeldung eines Personenkontos, und der Server darf Rezepte
   schreiben — **nicht ohne Auftrag** von Eugene.
9. **Hinweis an Concept Family:** Die alte FoodNotify-Oberfläche zeichnet 10 % der Sitzungen (100 % bei Fehlern)
   unmaskiert bei Sentry (US) auf und meldet jeden Benutzer mit E-Mail und Namen an Gleap
   (`foodnotify-api-inventar-intern-2026-11.md` §4). Für jeden, der dort arbeitet.
10. ~~**Rohdateien ins Belegverzeichnis:** `fn-cookie-messung-1.json`, `fn-cookie-messung-2.json` und
    `fn-menue-durchgang.json` (Sitzungsmessung und Menü-Durchgang vom 18.11.2026) hat der Nutzer im Chat; sie gehören
    nach `belege/foodnotify-inventur-2026-11-18/` und **liegen dort noch nicht**. Erst dann sind die Antwortformen
    der 129 + 45 Pfade nachlesbar.~~ **Stand 18.11.2026, abends:** `fn-cookie-messung-1.json` und
    `fn-menue-durchgang.json` liegen dort; aus der ersten ist `payloads/foodnotify-2026-11/messung-sitzung-2026-11-18.csv`
    erzeugt (204 Pfade mit Status und Form). ~~**`fn-cookie-messung-2.json` (55 Detailpfade) ist verloren** — der
    Download kam nicht an.~~ Eugene hat die Datei gefunden und abgelegt (18.11.2026); ihre 54 zusätzlichen Pfade
    stehen in derselben CSV mit `runde = 2`, ihre zehn Fehlermeldungen in `fehlermeldungen-2026-11-18.csv`.
    Alle drei Rohdateien liegen damit unter `belege/foodnotify-inventur-2026-11-18/`.
11. **Nicht durchgegangen:** die alte Oberfläche `/panel` (Catering, Tagesmenü, Menükarten, Lieferantenportal) und
    die klassischen Seiten (`/recipes/db`, `/menucreator`, `/users`, `/account/subscription`). Vorher die Seiten gegen
    die 14 GETs mit Wirkung prüfen (`foodnotify-api-inventar-intern-2026-11.md` §6, Vorfall 18.11.2026).
12. **258 lesende Pfadvorlagen** mit Parametern, die sich aus keiner Antwort ergeben (vor allem Catering, Menükarten,
    Lieferantenportal, Verwaltung), sind weder mit Token noch mit Sitzung gemessen. Für den Importer vermutlich ohne
    Belang.
13. **Ist der Verkaufsimport repariert?** In `/api/{erpId}/sales` stand bei allen zehn Probezeilen `finishError: null`
    (Sitzungsmessung, ein Betrieb, Werte nicht gelesen). Am 27.07.2026 scheiterten 100 % der Stichproben
    (`foodnotify-api-inventar.md` §8a). Ein Hinweis, kein Befund — eine eigene Messung über mehrere Kostenstellen und
    die Kostenanalyse dagegen.
    ~~**Nachtrag 19.11.2026 (`payloads/foodnotify-2026-11/fn-probe-2026-11-19.md`):** Nein — der Verkaufsimport
    **steht seit 31.08.2026**. Bei zwei Kostenstellen (11035, 12066), Sortierung `timeCreated DESC`, ist der jüngste
    Verkauf vom 31.08.2026; die vorhandenen stehen sauber auf `finish`. Als Quelle unbrauchbar. Nicht gemessen:
    andere Kostenstellen und Marken.~~ Widerlegt: 11035 und 12066 sind das „AAA Testrestaurant Wilma Wunder", dort
    wird nicht verkauft (`fehlerkatalog.md`, 19.11.2026).
    **Stand 19.11.2026, 07:29 UTC (`payloads/foodnotify-2026-11/fn-probe-2026-11-19-echt.md`): der Verkaufsimport
    läuft.** An der echten Kostenstelle 7984 (Bar Ballplatz Mainz) 21.362 Verkäufe, die zehn jüngsten vom
    18.11.2026, alle `finish`, kein `finishError`; zwei `recipe-sale` mit 6 von 6 und 4 von 4 Positionen mit Rezept.
    **Eine** echte Kostenstelle gemessen. **Verkäufe als Quelle für den Soll-Verbrauch sind damit wieder offen und
    prüfenswert:** an mehreren Kostenstellen und gegen LINAs Artikelverkauf derselben Tage messen (Menge je Rezept),
    bevor jemand einen Import plant.
    **Stand 19.11.2026, 09:10 UTC (`payloads/foodnotify-2026-11/fn-probe-2026-11-19-warenkorb-verkaeufe.md`), drei echte
    Kostenstellen** (7984 Bar Ballplatz, 9444 Küche Ballplatz, 10772 Bar Karlsruhe): 3.000 von 3.000 Zeilen `finish`, kein
    `finishError`. Ein Verkauf ist ein **Kassenvorgang (Bon)**, Summe der Positionen = `sumPrice` (netto) auf den Cent.
    **Fallen für jeden Import:** (a) **Bar und Küche desselben Betriebs tragen dieselben Bons** (998 von 999 gleiche
    Verkaufszeiten) — Summen über beide verdoppeln; (b) **jeder vierte Verkauf am Ballplatz ist ein negativer Gegenbon**
    (273 und 271 von 1.000, je mit gleich hohem positivem Gegenstück; Karlsruhe 0); (c) die Position trägt **keine
    Kassen-PLU**, nur `recipe.id`, und die Zutat keine Artikelnummer, keine Kosten; (d) die **Historie beginnt mit der
    Anbindung** (Karlsruhe 12.08., Ballplatz 15.09.2026) — ein Zwölf-Monats-Rückblick existiert nicht; (e) **ein Aufruf je
    Bon** für die Positionen: Tagesimport 132 (Karlsruhe) bis 266 (Ballplatz) Aufrufe je Kostenstelle, Historie je
    Kostenstelle rund 21.000 Aufrufe. **Empfehlung: nicht in dieser Form importieren.** Zuerst die Aggregat-Pfade
    `GET /api/{erpId}/recipe-sale/paginate` (mit `from`/`to`) und `GET /api/pos/mapping/{id}/article-sales` messen (in
    der Erlaubtliste mit Test, je höchstens zwei Aufrufe an 7984), und den **Tagesabgleich gegen den LINA-Umsatz**
    (14.–18.11.2026, mit Produktivdaten — lokal endet LINA am 12.08.) ziehen. Offen auch: Dienstag in Karlsruhe (33
    Verkäufe, Umsatz 453 EUR), Bedeutung von `recipeIngredients[].id`, Verteilung der Positionen auf Bar und Küche.
14. **Taugt `link-targets.updatedAt` als Änderungsfilter für den Rezept-Umlauf (`0134`)?** 13.253 Rezepte, `updatedAt`
    von 19.10.2022 bis 17.11.2026. Prüfen: bewegt sich `updatedAt`, wenn sich nur eine Zutat ändert? (gegen zwei
    Abrufe desselben Rezepts in `raw.api_antwort`).
    ~~**Nachtrag 19.11.2026:** nicht beantwortet — `link-targets` lief im `fn-probe` zweimal in die 120-s-Grenze
    (nachts; tagsüber am 18.11. rund 11 s). Bei Tag wiederholen.~~
    **Tagesergebnis 19.11.2026, 06:12 UTC** (`payloads/foodnotify-2026-11/fn-probe-2026-11-19-tag.md`): `link-targets`
    kam in **2,0 s** (3,06 MB), 13.265 Rezepte. `ingredientCount`: 0 → 158, 1–5 → 10.503, 6–20 → 2.597, über 20 → 7.
    `updatedAt` 19.10.2022 bis 18.11.2026 21:50; **80 Rezepte in den letzten 14 Tagen** (0,6 %), 19 in den letzten
    sieben, je Tag 0 bis 47 (Stoß am 10.11.). Die Spanne ist klein genug für einen Filter; **nicht entschieden**, ob
    `updatedAt` bei einer reinen Zutatenänderung wandert — dazu zwei Abrufe desselben Rezepts in `raw.api_antwort`
    gegen `updatedAt`. Bis dahin höchstens als Zusatz zum festen 14-Tage-Umlauf. **Gegenprobe gegen `core.zutat`
    offen:** lokal leer (`core.rezept`/`core.zutat` 0 Zeilen in allen `lina*`-Datenbanken), Produktion nicht berührt.
15. **Lieferte `/api/recipes` schon vor dem 09.11.2026 die Form von `/api/recipe-viewer/recipes`** (`archived` je
    Eintrag, `totalItems`)? Gegen die ältesten `fn:rezepte`-Antworten in `raw.api_antwort` prüfen; hängt mit 4a
    (Rezepturen, 15.10.2026) zusammen.
16. ~~**Wie behandelt der Importer ein 404 von FoodNotify?** Die neue Code-Generation antwortet bei einem fehlenden
    Pflichtparameter mit **404** und dem Text „Dieser Wert sollte nicht leer sein." — nicht mit 400
    (`docs/foodnotify-interna-aus-fehlermeldungen.md` §4). Ändert FoodNotify an einem unserer Pfade einen
    Pflichtparameter, sähe das aus wie „Datensatz gibt es nicht". In `src/foodnotify/client.ts` nachsehen, ob 404
    als endgültig verbucht wird, und ob der Antworttext mitgelesen wird (Regel 10). Nicht geprüft.~~
    **Erledigt 18.11.2026 (Code, Attrappe, Tests; nicht gegen FoodNotify gelaufen).** Befund: Der Client warf den
    Antworttext weg (`HTTP 404` ohne Text), und jedes 404 auf `fn:rezept`, `fn:rezept_zutaten`, `fn:rezept_meta`
    wurde `nicht_gefunden` mit `core.rezept.fehlt_seit`, ohne als Fehler zu zählen — ein geänderter Pflichtparameter
    hätte alle Rezepte still als gelöscht markiert. Die übrigen `fn:*` enden bei 404 als `aufgegeben` (sichtbar).
    Jetzt liest der Client die Meldung mit, erkennt Validierungs- und Routentexte (`anfrageFehler`), und nur ein 404
    **ohne** sie wird `nicht_gefunden`; ein Validierungs-404 wird `aufgegeben` mit Text und Erstfehler, das Rezept
    bleibt unberührt. Keine Migration. Einzelheiten: `fehlerkatalog.md` (18.11.2026), `importer.md` („FoodNotify:
    Fehlertexte und 404"). **Offen bleibt:** wie ein echtes 404 auf `/api/recipes/{id}` aussieht (nie mit Text
    protokolliert) — nach dem ersten Fall `letzter_fehler` in `sync.warteschlange` lesen; und ob eine Grenze „zu
    viele `nicht_gefunden` in einem Lauf" gewollt ist (nicht gebaut, kein vorhandenes Muster dafür).

## 19.11.2026 — Kassenartikel → Rezept (`0155`): was nach dem Deploy offen ist

Gebaut gegen die Attrappe und gegen einen lokalen Klon mit den drei echten Antworten der Leseprobe;
**in Produktion noch nicht gelaufen.** Bau: `importer.md`, Sichten: `metabase.md`, Entscheidung:
`entscheidungen.md` (19.11.2026).

1. **Erste Nacht nachmessen.** Erwartung: 32 Posten `fn:pos_artikel` bei Wilma Wunder (so viele
   Kostenstellen tragen dort eine `connection_id`; lokal waren es 31), höchstens einzelne Abbrüche in
   Wiedervorlage.
   ```sql
   SELECT zustand, count(*) FROM mart.pos_artikel_abdeckung WHERE marke_aktiv GROUP BY 1;
   SELECT * FROM mart.pruefung_uebersicht WHERE sicht = 'mart.pos_artikel_abdeckung';   -- auffaellig = 0
   SELECT * FROM mart.quelle_zulauf WHERE quelle LIKE '%pos_artikel';                    -- beide 'ok'
   SELECT ergebnis, count(*), max(letzter_fehler) FROM sync.warteschlange
    WHERE endpunkt = 'fn:pos_artikel' AND zeitraum_von >= current_date - 1 GROUP BY 1;
   ```
   Dazu die Antwortzeiten in `sync.aufgabe` (`dauer_ms`): reichen 180 s (`FN_ZEITGRENZE_LANG_MS`)?
2. **Trägt die PLU-Brücke in allen Anbindungen?** `umsatz_im_feed_pct` je Anbindung und Betrieb lesen
   (lokal 81,8–88,5 % mit nur einer der zwei Anbindungen). Fällt eine Anbindung weit unter die übrigen,
   Nummernkreis prüfen. Dann die eigentliche Zahl: `umsatz_rezept_pct` in
   `mart.pos_artikel_abdeckung_betrieb` (lokal 71,6–82,4 %).
3. **`ohne betrieb`**: Kostenstellen mit Kasse, aber ohne `betrieb_key` zählen keinen Umsatz. Lokal 2 von 31
   Wilma-Anbindungen. Entscheidungsliste: `mart.kostenstelle_ohne_betrieb` (Mensch, nicht Importer).
4. **Die anderen drei Marken.** Je Marke erst messen (`bun run fn-probe --marke …`, im Terminal des Nutzers):
   Kassensystem je Anbindung, Antwortform, Antwortzeit. Lokal tragen Aposto 4, Enchilada 7 und Deutsche
   Konzepte 2 Kostenstellen eine `connection_id`, Aposto zwei davon mit `ikentoo` (dort trägt die Brücke
   nicht, `ohne plu-bruecke`). Freischalten heißt `POS_ARTIKEL_MARKEN` ergänzen, keine Codeänderung.
5. **MCP-Katalogabzug aus Produktion** (`cd mcp && bun run katalog:abzug` gegen eine vollständige Datenbank),
   nachdem `0155` dort läuft — drei neue Sichten, drei Fallstricke.
6. **`isSyncing`** (`wird_synchronisiert`) ist ungedeutet: bei Artikeln mit Rezept meist `true`. Ob es
   „FoodNotify verbucht Verkäufe dieses Artikels" heißt, ist nicht gemessen — die Sichten werten es nicht aus.
7. **Eine Anbindung, die wirklich leer zurückkommt** (Kasse abgemeldet), scheitert jede Nacht an der Sperre
   „0 Artikel, im Bestand stehen N" und steht dann `veraltet`. Ob sie dann aus dem Bestand genommen werden soll
   (alle Artikel `fehlt_seit`), entscheidet ein Mensch; gebaut ist nur das Sichtbarmachen.


## 19.11.2026 — Warenstamm und Listenpreis (`0157`): was nach dem Deploy offen ist

Gebaut gegen die Attrappe und gegen einen lokalen Klon (Stand `0156`) mit der ~~echten~~ Antwort von Kostenstelle
11035 (dem „AAA Testrestaurant", `fehlerkatalog.md` 19.11.2026) und, nachgeprüft, der echten Kostenstelle 7984 (Bar
Ballplatz); **in Produktion noch nicht gelaufen.** Bau: `importer.md`, Sichten: `metabase.md`, Schema: `datenmodell.md`,
Entscheidung: `entscheidungen.md` (19.11.2026).

1. **Erste Nacht nachmessen.** Erwartung: ein Posten `fn:warenstamm` je Wilma-Kostenstelle mit `erp_id` (lokal 35),
   alle mit einer Seite, alle Kostenstellen `ok` oder `ohne betrieb` (die vier Testkostenstellen: zwei „AAA
   Testrestaurant", „CF GASTRO TESTBETRIEB", „DISTRA TESTBETRIEB").
   ```sql
   SELECT zustand, count(*), sum(produkte), max(seiten) FROM mart.warenstamm_stand WHERE marke_aktiv GROUP BY 1;
   SELECT * FROM mart.pruefung_uebersicht WHERE sicht = 'mart.warenstamm_stand';     -- auffaellig = 0
   SELECT * FROM mart.quelle_zulauf WHERE quelle IN ('fn:warenstamm', 'core:ware_stand');   -- beide 'ok'
   SELECT ergebnis, count(*), max(letzter_fehler) FROM sync.warteschlange
    WHERE endpunkt = 'fn:warenstamm' AND zeitraum_von >= current_date - 1 GROUP BY 1;
   SELECT * FROM sync.schema_abweichung WHERE endpunkt = 'fn:warenstamm' AND quittiert_am IS NULL;   -- leer
   ```
   Dazu `sync.aufgabe.dauer_ms` und `payload_bytes` der Rohantworten: hält die größte Kostenstelle eine Seite
   (`page_size` 1000), und reicht `ANFRAGE_TIMEOUT_MS`?
2. **Zweite Nacht: entsteht der Verlauf?** `SELECT preisart, count(*) FROM mart.listenpreis_aenderung GROUP BY 1` —
   nach der ersten Nacht 0 (der erste Wert ist keine Änderung), danach die ersten echten Änderungen, je Preisart. Stichprobe: stimmt eine Änderung mit
   einer neuen Bestellung derselben Ware überein (Befund „Listenpreis folgt dem Bestellpreis")? Wenn ja, den Satz in
   den Sichtkommentaren von „sehr wahrscheinlich" auf gemessen setzen; wenn nein, die Deutung neu schreiben.
   (Nachtrag 19.11.2026: an 7984 gegen deren eigene Bestellungen bereits 141 von 163 — die Kommentare sagen jetzt
   „folgt"; offen bleibt, ob eine Änderung **zeitlich** mit einer Bestellung zusammenfällt.)
   **Dazu `timeModified`:** wandert `fn_geaendert_am` mit einer Preisänderung (beider Preise), mit dem Bestand oder
   mit beidem? Aus zwei Nächten `raw` messbar; erst dann darf es mehr heißen als „zuletzt geändert".
3. **Mehrere Seiten** sind nur gegen die Attrappe geprüft. Meldet eine Kostenstelle `page_count > 1`, die erste
   Nacht danach von Hand ansehen: `core.ware_stand_abruf` (`seiten_geladen`, `befund`) und ob eine Zeile zwischen
   den Seiten gerutscht ist (Sortierung ohne `order_by` ungemessen).
4. **Die anderen drei Marken.** Je Marke erst messen (`bun run fn-probe --marke … --nur warenstamm
   --seitengroessen`, im Terminal des Nutzers): Größe der Kostenstellen, Form, Antwortzeit. Freischalten heißt
   `WARENSTAMM_MARKEN` ergänzen, keine Codeänderung. Aposto 27, Enchilada 58, Deutsche Konzepte 32 Kostenstellen mit
   `erp_id` (lokal) — zusammen rund 150 Aufrufe je Nacht.
5. **MCP-Katalogabzug aus Produktion** (`cd mcp && bun run katalog:abzug` gegen eine vollständige Datenbank),
   nachdem `0157` dort läuft — vier neue Sichten, eine Materialisierung, drei Fallstricke.
6. ~~**Karten fehlen.** Weder Listenpreis noch die Artikelnummer-Reihe haben eine Dashboard-Karte. Erst wenn der
   Fachbereich sagt, welche Frage er stellt („was ist teurer geworden", „was setzt FoodNotify heute an").~~ Gebaut
   19.11.2026 auf Auftrag Eugene, **noch nicht übernommen** — siehe „Karten und MCP zu `0155`–`0158`" unten.
7. **Kostenstellenvergleich ungemessen.** Ob dieselbe Ware (Lieferant + Nummer) in Bar und Küche verschiedene
   Listenpreise trägt, ließ sich nicht prüfen (die beiden ersten Probe-Kostenstellen waren das Testrestaurant ohne
   gemeinsame Ware, die echte 7984 ist allein). Der Vergleich zählt nur Kostenstellen mit Betrieb. Nach
   der ersten Nacht: `SELECT count(*) FILTER (WHERE abs(abweichung_median_pct) > 1), count(*) FROM
   mart.listenpreis_aktuell WHERE kostenstellen_gleiche_ware > 1;`
8. ~~**`isOrderable`** (`bestellbar`) stand am 19.11.2026 bei allen 746 Produkten auf `false` — Bedeutung ungeklärt,
   die Sichten werten es nicht aus.~~ Testrestaurant ohne Katalog. An 7984 heißt `isOrderable`: die Ware hängt an
   einem Lieferantenkatalog (110 von 206, genau die mit `productForShow`/`pricePerUnit`). Offen bleibt, **wovon der
   Katalogpreis abhängt**, wenn ein Lieferant mehrere Kostenstellen beliefert (gleicher Katalog, gleicher Preis?).
9. **Speicher.** ~~~118 KB je Antwort in `raw`, rund 4 MB je Nacht für Wilma Wunder~~ (Testrestaurant) — an der
   echten Kostenstelle 7984 304 KB je Antwort, hochgerechnet ~10 MB je Nacht für Wilma Wunder, mit allen Marken mehr.
   `mart.speicher_stand` nach zwei Wochen gegenlesen.
10. **Eine Kostenstelle, die wirklich leer zurückkommt**, scheitert jede Nacht an „0 Produkte, im Bestand stehen
    N" und steht `veraltet`. Ob ihr Bestand dann auf `fehlt_seit` gehen soll, entscheidet ein Mensch.
11. **Teil B in Produktion nachmessen:** Laufzeit des Refresh von `mart.einkaufspreis_artikel_monat_basis` in
    `mart.materialisierung_stand` (`dauer_s` gilt für alle Einkaufssichten zusammen; am Klon 2,5 s allein).


## 19.11.2026 — Karten und MCP zu `0155`–`0158`: was nach dem Deploy offen ist

22 Karten, zwei neue Dashboards (*Einkaufspreise — je Artikelnummer, Liste und Katalog*, *Rezepturen*), Ergänzungen
auf *Einkauf*, *Artikel — Verlauf und Betriebe* und der Importseite (`dashboards.md`), dazu Migration `0158`
(Katalog: zehn Kennzahlen, vier Fallstricke, ein Hinweis berichtigt — `metabase.md`). Geprüft auf einem Klon von
`lina_mgmt` mit `0130`–`0158` und den echten Probeantworten; **nichts davon ist in Metabase oder Produktion.**

1. **Nach dem Deploy, durch Eugene, in dieser Reihenfolge:** Metabase „Datenbank jetzt synchronisieren" (neue
   Sichten), `bun run metabase/sichtbarkeit.ts` (die vier neuen `core`-Tabellen verstecken), `bun run
   metabase/beziehungen.ts --setzen` (neue Sichten mit `betrieb_key`), dann `bun run metabase/uebernehmen.ts`.
   Alle drei schreiben sofort gegen die Produktivinstanz. Danach ansehen: rendern beide neuen Seiten, ist die
   Lieferanten-Auswahlliste gefüllt, und zeigt der Markenfilter auf der Preisseite nach dem nächsten Nachtlauf die
   vier FoodNotify-Marken (`LISTEN_JE_DASHBOARD`, `src/sync/auswahllisten.ts`) statt der zwölf Konzepte?
2. **MCP-Katalogabzug aus Produktion** — ersetzt Punkt 5 in den beiden Abschnitten zu `0155` und `0157` darüber.
   `cd mcp && bun run katalog:abzug` gegen Produktion (oder der Postico-Weg `katalog_abzug.sql` +
   `katalog:normieren`), sobald `0158` dort läuft. **Befund vom 19.11.2026:** die committete Abzugsdatei (Stand
   29.10./04.11.) kannte **45 Sichten und 41 Fallstricke nicht** — nicht nur die aus `0155`–`0158`, sondern alle
   aus `0149`–`0154` (Personal je Stunde, TPAPI-Rohabzug und -core, Speicherwächter, Umsatzprognose). Sie ist jetzt
   aus dem Klon ergänzt; **nichts Bestehendes ging verloren**. Drei bestehende Einträge wichen ab: `kassenblatt_stand`
   (Kommentar und Spalte `lina_quote` aus `0147` — echt, übernommen) sowie `bounti_quote_betrieb` und
   `einkaufspreis_veraenderung` (Kommentare — **Klon-Artefakte**, nicht übernommen: `0129` wurde nach dem Anlegen von
   `lina_mgmt` noch geändert, Commit `6ddb8ea`; beim zweiten fehlt im Klon der erste Absatz). Der Abzug aus Produktion
   kann deshalb weitere Kommentare anders zeigen — dann gilt Produktion.
3. **Lokal kann sich `mcp_leser` nicht anmelden** (`NOLOGIN`, 19.11.2026). Der Klonabzug und die MCP-Suite mit
   Datenbank liefen deshalb als Eigentümer — für den Katalog gleichwertig, für die Rechteprüfungen nicht. Wer die
   Suite als Leserolle braucht: `ALTER ROLE mcp_leser LOGIN` nur auf dem eigenen Rechner, danach zurücksetzen.
4. **Form der Lieferkonditionen-Karte** mit dem Fachbereich abstimmen: `0156` wollte „keine Karte, bis der
   Fachbereich sagt, in welcher Form" — gebaut ist eine Tabelle je Betrieb, Bereich und Lieferant auf *Einkauf*,
   Vorgabe nur belastbare Zeilen. Ebenso, ob „Was ist teurer geworden? — je Artikelnummer" nach Wirkung in Euro (so
   gebaut) oder nach Prozent sortiert sein soll.
5. **Nicht gebaut:** ~~die Zutaten des Rezepts im Drill-Down (`ar_rezept` nennt Rezept und Nummer;
   `mart.rezept_position`/`mart.artikel_in_rezept` lägen bereit)~~ — seit `0159` auf `db_rezept` (`sv_artikel` →
   `sv_stueckliste`, Klick auf die Rezept-Nr., 19.11.2026); `ar_rezept` auf `dd_artikel` verweist noch nicht dorthin —
   und ein Kostenstellenvergleich des Listenpreises (ungemessen, siehe Punkt 7 im Abschnitt zu `0157`).

## TPAPI-Nachladen: warum lief nach 23 Uhr nur noch ein Betrieb? (19.11.2026)

In Lauf 206 holte die TPAPI-Spur bis 22 Uhr rund 2.100 neue Tage je Stunde über 13–25 Betriebe; ab 23 Uhr standen
alle still außer Enchilada Aalen (`tpapi:personalkostenprotag`, 80 Abrufe je Stunde von 00 bis 04 Uhr), obwohl
13 Betriebe beim Journal und 17 beim Personal noch Rückstand hatten (`mart.tpapi_rueckstand`, keiner `stockt`). Erst
um 04:28 holten alle Betriebe noch einmal je einen Tag. Vermutlich griff um 23 Uhr `TPAPI_NACHLADEN_JE_LAUF` und die
Aalen-Spur ist das Personal je Stunde (`TPAPI_STUNDE_NACHLADEN`) mit eigener Grenze — **nicht gemessen**. Folge war,
dass Phase C bis zur Frist offen blieb und den nächsten Start verdrängte (`fehlerkatalog.md`, 19.11.2026); mit
`NACHLADEN_BIS` 03:30 ist das entschärft, kostet aber weiter vier Stunden, in denen der Zugang fast nichts holt.
**Messen nach dem nächsten langen Lauf:** `SELECT date_trunc('hour', erstmals_am), endpunkt, count(DISTINCT
betrieb_key), count(*) FROM core.tpapi_abruf WHERE erstmals_am > now() - interval '1 day' GROUP BY 1, 2 ORDER BY 1`
und die Laufnotiz in `sync.lauf`. Erledigt sich von selbst, sobald der Rückstand null ist.

## Aposto Schwetzingen: Personal geplant, aber seit 18.11.2026 kein Umsatz in LINA (26.11.2026)

Gefunden über die Lückenprüfung in der Nachtmeldung von Lauf 214 („operativer Betrieb seit mehr als 8 Tagen ohne
Umsatz"). Nachgemessen am 26.11.2026, betrieb_key 17:

* **Umsatzbericht:** letzter Tag mit Umsatz 17.11.2026 (1.584,05 EUR netto), ab 18.11. jeden Tag 0,00 EUR — LINA
  liefert die Zeilen weiter.
* **Kassenjournal (TPAPI):** letzter Tag mit Buchungen 17.11.2026; die Tischbons (`journaltables`) führen noch Zeilen
  bis 24.11.
* **Personal (TPAPI):** jeden Tag eingeplant, 18.–25.11.2026 zwischen 12 und 97 Personenstunden (25.11.: 94,
  1.506 EUR Lohnkosten der Planung).
* **Ladenakte, Monatsübersicht November:** 1.273,45 EUR (Abruf 02.11.2026, nächster Abruf Anfang Dezember).
* **FoodNotify:** letzte Bestellung 23.10.2026, an beiden Kostenstellen (11969 Bar, 11970 Küche).

Das spricht für einen Betrieb, der arbeitet, aber nicht mehr über LINAs Kasse bucht — Kassenwechsel, Kasse ohne
Übermittlung, oder Umbau mit Personal vor Ort. **Frage an den Fachbereich (Daniel):** Was ist in Schwetzingen seit
dem 18.11. los? Ist es eine fremde Kasse, kommt der Umsatz über das Kassenblatt (`0141`, sichtbar Anfang Dezember in
`mart.kassenblatt_stand`). Ist er geschlossen, gehört er nach `pflege/betrieb_schliessung.csv`. Bis dahin bleibt die
Warnung in der Nachtmeldung stehen — zu Recht.

## 07.12.2026 — Rezepte je Betrieb (`0166`): was nach dem Deploy offen ist

* **Erste Nacht:** `SELECT * FROM mart.rezept_betrieb_stand;` — Erwartung `ok` bei allen vier Marken, `rezepte` in
  der Größenordnung von 13.265 / 1.972 / 1.992 / 965. Dazu `mart.quelle_zulauf` für `fn:betrieb_rezepte` und
  `core:rezept_betrieb`, und `mart.fn_zugang_stand` (Token oder Rückfall?).
* **Erste Ladung in Produktion, 07.12.2026 (Lauf 226, von Hand gestartet):** alle vier Marken `ok`. Wilma Wunder
  13.434 Rezepte (13.253 mit Betrieb, 181 ohne = Testbetriebe, 15 Betriebe), Enchilada 1.996 (21), Deutsche Konzepte
  1.993 (10), Aposto 965 (6); `rezepte_nicht_in_rezeptliste` überall 0. **Befund:** 281 Rezepte des geschlossenen
  Betriebs Wilma Wunder Hannover hängen an Kassen anderer Betriebe (Dresden u. a.) — wer „welche Rezepte hat Dresden"
  nur nach Eigentümer beantwortet, verpasst einen Teil dessen, was Dresden verkauft. Ob die Hannover-Rezepte in die
  verkaufenden Betriebe umgezogen werden sollen, ist eine Pflegefrage an Wilma Wunder (Laura).
* **MCP-Katalogabzug aus Produktion** nach dem Deploy (`docs/metabase.md`); der Abzug im Commit kommt aus einem Klon.
* **`updatedAt` ist ungeprüft.** Ist es das Änderungsdatum des Rezepts, könnte der 14-Tage-Umlauf (`0134`) nur
  geänderte Rezepte holen — messen, bevor es jemand als Datum weitergibt.
* **Aposto:** alle Rezepte stehen bei fünf von 13 Betrieben (Aalen, Gera, Mainz, Aschaffenburg, Karlsruhe). Das ist
  der Pflegeort, nicht der Verkaufsort — für Aposto beantwortet die Kasse (`mart.pos_artikel_rezept`) „was verkauft
  Betrieb X" besser. Fachlich klären, ob das so gewollt ist (Fachbereich).
* **Folgeoption Kosten je Betrieb:** FoodNotifys Deckungsbeitragsrechnung (`/api/recipes/cost-calculation/recipes`,
  Detail `/{recipeId}/locations/{restaurantId}/product-groups`) führt je Standort Wareneinsatz und Verkaufspreis. Nicht
  gemessen, nicht gebaut.
* **Vorbestehende Testfehler** (auch auf `e30d747`, nicht von `0166`): `zugang_db` Test (b) erwartet `abgewiesen`,
  bekommt seit `0164`/`ce214d4` `ressource`; `rezept_db` zwei Fehlschläge; `zugang_db` „Rezepte über das Token"
  hängt vom Datenstand des Klons ab (grün nach einem Lauf, rot auf frischem Klon).


## Inventuren Wilma Wunder: 17 weniger als bei FoodNotify (22.12.2026)

FoodNotify meldet 423 Inventuren, `core.inventur` führt 406 (Aposto 44/44, Deutsche Konzepte 13/13). Vermutung, nicht
geprüft: der Nachtlauf holt nur Seite 1 (die neuesten 20), und am Monatsende entstehen bei Wilma Wunder mehr als 20 in
einer Nacht; Folgeseiten reiht der Lader nur ein, wenn es denselben Posten noch nie gab. Vor dem Jahreswechsel klären.
