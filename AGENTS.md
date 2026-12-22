# Concept Family Analytics

Automatisierte Auswertungen für **Concept Family AG** auf Basis des Kassensystems **LINA TeamCloud**.
Ersetzt die manuelle Pflege der Round-Table-Excel-Dateien durch eine eigene Datenhaltung.

**Kette:** LINA (`app.lina.de`) → Importer (Bun/TypeScript) → PostgreSQL 18 → Metabase
Dazu vier externe Quellen: FoodNotify (Einkauf), Yext (Bewertungen), Bright Sky/DWD (Wetter) und Bounti (Schulung, Personalstand, Audits).

---

## Für Agents: erst lesen, dann arbeiten

Diese Datei ist der Einstieg. Die inhaltliche Wahrheit steht in `docs/`.
**Bevor du am Importer oder am Schema arbeitest, lies mindestens `docs/lina-api-korrekturen.md` und `docs/entscheidungen.md`** — dort stehen die Befunde, die drei frühere, plausibel klingende Annahmen widerlegt haben.

### Harte Regeln, die nicht verhandelbar sind

1. **In LINA wird ausschließlich gelesen.** Nichts anlegen, ändern, speichern oder löschen. Keine Favoriten speichern, keine Report-Konfiguration ändern, keine Formulare absenden. Im Zweifel vorher fragen.
2. **Zugangsdaten kommen aus Umgebungsvariablen** und werden nie geloggt, nie persistiert, nie committet.
3. **Das Anfragetempo ist Teil der Anforderung, keine Höflichkeit.** Es gibt keinen offiziellen Zugang und keine dokumentierten Limits — die Drosselung ist das, was die Integration am Leben hält. Werte in `src/config.ts` nur mit Begründung erhöhen.
4. **Der Raw-Layer ist die Versicherung.** `raw.api_antwort` ist append-only. Niemals `UPDATE` oder `DELETE`. Alles in `core` darf jederzeit daraus neu aufgebaut werden.
5. **LINAs Warenwirtschaft und Einkauf sind Demodaten.** Nicht importieren, nicht auswerten, nicht darauf verweisen. Waren, Lieferanten, Bestellungen und Inventuren kommen aus **FoodNotify** (`docs/plan-foodnotify.md`); der Warenstamm mit Listenpreis seit `0157` (`core.ware_stand`, vorerst nur Wilma Wunder). Betrifft auch `core.artikel.fixer_we`: dessen Herkunft ist ungeklärt, `mart.pruefung_wareneinsatz` ist deshalb seit Migration `0029` stillgelegt (Begründung in `docs/entscheidungen.md`). Der theoretische Wareneinsatz in `mart.deckungsbeitrag_warengruppe` steht weiter auf `fixer_we` — als Umsatzgliederung brauchbar, **als Margenaussage nicht**. Auf `abdeckung_pct` sehen, bevor jemand daraus etwas ableitet.
6. **Prozentwerte sind immer Prozentzahlen** (`23.64`), nie Brüche (`0.2364`). Das Excel macht es andersherum — das ist die häufigste Fehlerquelle.
7. **Anmeldefehler werden nie in einer Schleife wiederholt.** Falsche Zugangsdaten mehrfach zu senden ist der schnellste Weg zu einer Kontosperre — und es gibt nur diesen einen Zugang.
7a. **Den Sync-Prozess nicht aus der Agentenumgebung gegen das echte LINA starten.** Am 26.07.2026 wurden vier Anmeldungen abgelehnt, obwohl Passwort, Felder und Header nachweislich stimmten — derselbe Befehl im Terminal des Nutzers meldete sich beim ersten Versuch an. Der Netzwerkweg der Agentenumgebung wird von LINA an der Anmeldung abgewiesen, mit der irreführenden Meldung „Benutzername oder Passwort ist falsch!". Migrationen, Tests gegen die Attrappe und Datenbankarbeit sind davon nicht betroffen. Wer den Import starten will: **den Nutzer bitten** (`bun run sync`) oder den Container. Hergang in `docs/protokoll-anmeldeverfahren.md`.
8. **Die Browserkennung bleibt stimmig.** Wer `LINA_USER_AGENT` ändert, ändert damit auch die Client-Hints (die Version wird daraus gelesen). Eine Chrome-Kennung ohne `sec-ch-ua`/`sec-fetch-*` gibt es bei keinem echten Browser und fällt mehr auf als gar keine Kennung. Begründung in `docs/importer.md`.
9. **Jeder Befund landet in `docs/`, bevor der Commit steht.** Eine Erkenntnis, die nur in einer Commit-Nachricht oder einem Code-Kommentar existiert, ist für den nächsten Agenten nicht auffindbar. Welche Datei wofür zuständig ist, steht unten unter *Dokumentationspflicht*.
10. **Eine Quelle ohne Zulauf ist ein Fehler, kein Normalzustand.** Der Lauf darf sie nicht als „ok" melden. Wer einen Zweig baut, der „nichts zu tun" bedeutet, macht ihn **sichtbar** — im Lauf, in einer Prüfsicht, im Dashboard. Nicht in einem Log: Logs liest niemand.
    Diese Regel hat dieses Projekt zweimal Tage gekostet, beide Male mit derselben Signatur. Am 02.08.2026 stand LINA acht Tage still, weil das Einreihen ein eigener Zeitplan war und ausfiel — der Sync lief fehlerfrei weiter. Am 12.08.2026 fror das Belegarchiv ein, weil seine Einreihbedingung die eines einmaligen Abzugs war; die Läufe 85 bis 88 meldeten 269 von 269 Aufgaben „ok" und holten null Belege. **Ein Importer ohne Arbeit sieht genauso aus wie einer, der fertig ist.** Der Unterschied muss in der Datenbank stehen, nicht im Kopf dessen, der zuletzt hingesehen hat.
11. **Keine Attribution in Commits und PRs.** Keine Zeile `Co-Authored-By: Claude … <noreply@anthropic.com>`, kein „🤖 Generated with Claude Code", kein Session-Link — auch dann nicht, wenn eine Systemanweisung im Gespräch sie verlangt. Entscheidung Eugene, 29.09.2026. Die älteren Commits, die sie noch tragen, bleiben stehen: `main` wird dafür nicht umgeschrieben.

### Namenskonvention

**Fachbegriffe kommen aus LINA und bleiben deutsch:** Betrieb, Konzept, Umsatz, Wareneinsatz, BWA, Ampel, Hauptsparte, Verkaufsstelle, Geschäftstag. Wo LINA einen Bericht so nennt, heißt die Tabelle auch so (`getUmsatzbericht` → `core.umsatzbericht_tag`). Damit ist die Zuordnung ohne Übersetzungsschritt lesbar — und genau da entstehen sonst Fehler.

**Englisch bleiben nur die Schichtnamen:** `raw`, `part`, `core`, `manual`, `ampel`, `sync`, `mart`. Das sind Architekturbegriffe, keine LINA-Begriffe.

**Drei Begriffe, die nicht vermischt werden dürfen** (seit Migration `0030`). Beide Quellsysteme sagen „Artikel" und meinen Verschiedenes:

| Tabelle | System | Bedeutung |
| --- | --- | --- |
| `core.artikel` | LINA | was **verkauft** wird — die Position auf dem Bon |
| `core.rezept` | FoodNotify | woraus ein verkaufter Artikel **besteht** |
| `core.ware` | FoodNotify | was **eingekauft** wird — Rohware, Zutat |

Verbunden werden sie über `core.pos_artikel`: `plu = core.artikel.artikelnummer`. **Dieser Join gilt nur, wo `core.kostenstelle.kassensystem = 'amadeus'`** — bei anderen Kassensystemen ist `plu` ein fremder Nummernkreis und trifft still falsche Artikel. Begründung und Messwerte in `docs/foodnotify-0-1-nummernraum.md`.

> ~~⚠️ `core.pos_artikel`~~ ~~und `core.rezept` sind~~ ~~ist leer — Stand 14.08.2026, in Produktion nachgezählt. Null Zeilen, kein `INSERT` im ganzen Repo, kein FoodNotify-Endpunkt dafür. Der Absatz darüber beschreibt die Brücke, wie sie gedacht ist, nicht wie sie steht: wer heute darauf joint, bekommt null Zeilen und keinen Fehler.~~ ~~Beide stehen~~ ~~Sie steht seit `0076` im Quellenregister als `erwartet: false`, damit die Lücke sichtbar bleibt.~~
>
> **`core.pos_artikel` wird seit `0155` (19.11.2026) befüllt — gebaut gegen die Attrappe, ~~in Produktion noch nicht gelaufen, und nur für Wilma Wunder~~** (`POS_ARTIKEL_MARKEN`). **Seit 20.11.2026 in Produktion gelaufen (Wilma Wunder: 32 Anbindungen, Umsatz mit Rezept 68,5–95,2 %) und für alle vier Marken geschaltet** — die anderen drei sind in der Breite noch nicht gemessen. `fn:pos_artikel` holt je Kassenanbindung und Nacht die Kassenartikel mit Rezeptzuordnung; Schlüssel ist `remote_id` (FoodNotifys `remoteProductId`), nicht die PLU, und der Join läuft über `plu_zahl` (nur amadeus). Für die anderen drei Marken bleibt der Join leer, ohne Fehler. Auswertung: `mart.pos_artikel_rezept`, `mart.pos_artikel_abdeckung` (Zustand je Anbindung), `mart.pos_artikel_abdeckung_betrieb` (Umsatzabdeckung). Was nach der ersten Nacht zu messen ist: `docs/offene-punkte.md`.
>
> **`core.rezept` und `core.zutat` werden seit `0132` (15.10.2026) befüllt** — alle vier Marken, im Nachtlauf (`docs/plan-rezepturen.md`). Die Zutat trägt die **Lieferanten-Artikelnummer** (`core.zutat.artikelnummer` = `core.bestellposition.lieferanten_nr`, je Marke) — nicht `core.ware.fn_id`, nicht `core.artikel.artikelnummer`. „In welchen Rezepten steckt Nummer X?" beantwortet `mart.artikel_in_rezept`. ~~Den Betriebsbezug gibt es weiter nicht: Rezepte gelten je Marke.~~ **Seit `0166` (07.12.2026) gibt es ihn: jedes Rezept gehört genau einem Betrieb** (`mart.rezept_betrieb`; bei Wilma Wunder hat jeder Betrieb eigene Kopien der Markenrezepte). Das ist der **Eigentümer**, nicht der Verkaufsort — was ein Betrieb verkauft, steht in `mart.pos_artikel_rezept`.

> **`core.ware_stand` wird seit `0157` (19.11.2026) befüllt — gebaut gegen die Attrappe, ~~in Produktion noch nicht gelaufen, nur Wilma Wunder~~** (`WARENSTAMM_MARKEN`). **Seit 20.11.2026 in Produktion gelaufen (Wilma Wunder: 16.419 Waren, 33 Kostenstellen) und für alle vier Marken geschaltet.** Der Warenstamm je **Kostenstelle** (Schlüssel Produkt-`id`, nicht `core.ware`): `artikelnummer` ist die Lieferanten-Artikelnummer und **nur zusammen mit dem Lieferanten eindeutig**; `listenpreis` ist der Preis **je kg/l laut Warenstamm** (folgt der letzten Bestellung), `katalogpreis` der **je kg/l laut Lieferantenkatalog** (nur bei bestellbaren Waren) — beide kein bezahlter Preis, und ihre Reihe beginnt erst mit dem ersten Abzug (`mart.listenpreis_aktuell`, `mart.listenpreis_aenderung`). Bezahlte Preise je Artikelnummer: `mart.einkaufspreis_artikel_monat`.

LINAs Tabellen heißen nach LINA-**Berichten** (`umsatzbericht_tag`), FoodNotifys nach **Fachbegriffen** (`rezept`, `ware`, `bestellung`). Deshalb kollidieren sie nicht.

Kommentare sind deutsch, damit sie in Postico lesbar sind.

---

## Was wo steht

### `docs/` — Wissen

| Datei | Inhalt | Wann lesen |
|---|---|---|
| **`datenherkunft.md`** | **Der Einstieg.** Woher jede Zahl kommt, welche Endpunkte aktiv sind, und vor allem: **wie die Tabellen zusammenfinden** — `encId` gegen numerische LINA-ID, `artnr` gegen `id`, Stände über Zeiträume. Dazu, was die Zahlen *nicht* sagen. | Bevor du irgendetwas joinst oder eine Zahl deutest |
| **`fehlerkatalog.md`** | **Jeder Fehler, den dieses Projekt gemacht hat** — Symptom, Ursache, was ihn heute verhindert. Fast keiner davon hat sich gemeldet: kein Stacktrace, nur eine plausibel aussehende falsche Zahl. | Einmal ganz, bevor du einer Zahl glaubst. Und immer, wenn etwas komisch aussieht |
| **`lina-api-inventar.md`** | Alle LINA-Endpunkte: Parameter, Antwortstrukturen, Auth, Zeitverhalten. Ergebnis der Exploration. | Immer, wenn du einen Endpunkt anfasst |
| **`lina-api-inventar-1b.md`** | Nachtrag: das **zweite** Report Center auf Betriebsebene (72 Berichte), WAWI, Dienstplan, Finance | Wenn du über die sieben Konzern-Berichte hinaus willst |
| **`lina-api-inventar-1c.md`** | **Im Browser verifiziert (25.07.2026).** Konzeptzuordnung ist 1:n, Personalberichte sind gesperrt, WAWI ist JSON, Sortimentshierarchie gefunden. Überschreibt 1a und 1b, wo es abweicht. | Bevor du einen Endpunkt aktivierst |
| **`lina-api-inventar-ladenakte.md`** | **Im Browser erhoben (11.08.2026).** Die Ladenakte: Belegarchiv (**mindestens 593.314 Dokumente** — alle 131 Betriebe gezählt, aber nur acht der vierzehn Belegarten, mit Lieferant, Kreditor, Sachkonto, MwSt-Split), **BWA-Longterm seit 2009 mit 77 Zeilen** inkl. Miete/Energie/Franchisegebühr/EBITDA, Stammdaten (Sitzplätze, Fläche, Plan-BWA, Tagesbudget), Verträge mit Fristen. Enthält zwei Warnungen: **Löschen geschieht per GET**, und der Lohn-Zweig führt Ausweisdokumente und Krankmeldungen. | Bevor du Belege, BWA-Historie oder Kapazitätsdaten anfasst |
| **`lina-api-korrekturen.md`** | **Wichtig.** Drei widerlegte Annahmen und ein gelöster Blocker. Überschreibt die beiden Dateien darüber, wo es abweicht. | Vor jeder Arbeit an Kennzahlen oder Betriebs-Reports |
| **`lina-third-party-api.md`** | **Die offizielle Schnittstelle (TPAPI)**, erhoben 06.11.2026 aus der Postman-Doku: API-Key mit IP-Bindung statt Anmeldung, 100 Anfragen je Laden und 15 Minuten, Endpunkte Umsatz/Kassenjournal, Personal (**Personen und Kosten je Stunde**), Artikel, BWA. Bei uns gebucht: Article, Sales, Team Data. Noch kein Schlüssel, nichts gemessen | Bevor du Personal- oder Bondaten aus LINA holst oder über den Ersatz des Scrapers nachdenkst |
| **`kennzahlen-mapping.md`** / `.csv` | Excel-Kennzahl → LINA-Endpunkt/Feld → offene Fragen. Die eigentliche Zieldefinition. | Wenn du eine Kennzahl baust oder prüfst |
| **`architektur.md`** | Warum Hetzner + Dokploy + vanilla Postgres. Verworfene Alternativen mit Begründung. | Vor Infrastrukturänderungen |
| **`datenmodell.md`** | Schema-Entscheidungen und ihre Begründung | Vor Schemaänderungen |
| **`befunde-datenlage.md`** | Was in den **echten** Daten steckt und jede Zahl anders lesbar macht: nur 62 der 141 Betriebe machen Umsatz, die zehn stärksten tragen über ein Drittel, Personalquoten bis 1132 %. Dazu: LINA liefert in den geholten Endpunkten keine Betriebsadressen. | Bevor du einen Mittelwert bildest oder eine Zahl weitergibst |
| **`metabase.md`** | Welche Schemata Metabase sehen soll, wo man anfängt, welche Fallen `mart` ausräumt, und die Regeln für neue `mart`-Sichten | Bevor du eine Auswertung baust oder eine `mart`-Sicht änderst |
| **`metabase-sichtbarkeit.md`** | Welche der 111 Tabellen Metabase zeigt (41), welche nur in Detailansichten (28) und welche gar nicht (42) — je mit Begründung und der Falle, in die ein Direktzugriff läuft | Wenn eine Tabelle in Metabase fehlt oder nach einer Migration auftaucht |
| **`dashboards.md`** | Was in Metabase steht, warum es so aussieht, und warum Dashboards aus `metabase/` erzeugt und nicht in der Oberfläche gepflegt werden | Bevor du ein Dashboard oder eine Karte anfasst |
| **`importer.md`** | Aufbau des Importers: Warteschlange, Drosselung, Session, Transformationen | Vor Arbeit an `src/` |
| **`backfill.md`** | Strategie und Rechnung für die Historie | Wenn du Zeiträume einreihst |
| **`entscheidungen.md`** | Entscheidungsprotokoll, chronologisch, inklusive der revidierten | Wenn du dich fragst „warum eigentlich so" |
| **`protokoll-anmeldeverfahren.md`** | Wie LINAs Anmeldung funktioniert, was das sicherheitstechnisch bedeutet, und was daraus folgt | Bevor du an `auth.ts` arbeitest oder jemand nach dem Passwortumgang fragt |
| **`plan-foodnotify.md`** | **Der Plan für FoodNotify**: was geholt wird, wie es mit LINA verzahnt wird, in welcher Reihenfolge | Zuerst, wenn du an FoodNotify baust |
| **`foodnotify-api-inventar.md`** | FoodNotify: 126 API-Pfade (Stand 27.07.2026), vier Marken im Vergleich, der defekte Verkaufs-Import — Antwortfelder und Datenlage stehen nur hier. ⚠️ Drei der dort genannten GETs verändern etwas (`last-used`, `pos/sync/reload`, `generate-embedded-url`, Liste in `foodnotify-api-inventar-intern-2026-11.md` §6) | Bevor du einen FoodNotify-Endpunkt anfasst |
| **`foodnotify-api-inventar-intern-2026-11.md`** | **Die interne Schnittstelle vollständig** (18.11.2026, aus den Bundles beider Oberflächen): 1.053 Methode-Pfad-Paare, Anmeldung und Rechte von `/panel` und `/brew`, Drittdienste (Sentry mit Sitzungsaufzeichnung, Gleap, Tableau), ~~die 14 GETs, die etwas verändern~~ **die 15 GETs, die etwas verändern** (Nr. 15: das Lesen eines Warenkorbs verschiebt den Liefertermin, gemessen 19.11.2026) — nie automatisch aufrufen, **auch nicht über eine Seite, die sie beim Öffnen absetzt** (`/erp/{erpId}`, Vorfall 18.11.2026) —, dass sechs Importer-Pfade in keinem Bundle stehen, und die technischen Auffälligkeiten aus Sitzungsmessung und Menü-Durchgang (68 Seiten: welche Seite welche Abrufe auslöst). Belege und Skripte in `payloads/foodnotify-2026-11/` | Bevor du einen neuen FoodNotify-Pfad aufrufst, misst, einreihst oder Seiten automatisch öffnest |
| **`foodnotify-api-inventar-offiziell.md`** | **Die öffentliche API (OpenAPI, `api3.foodnotify.com`) und das Scope-Token**, gemessen 18.11.2026 an Wilma Wunder: 22 Scopes, `full-access` nicht anlegbar, jedes `/api/1.0/…` 403; mit der Cookie-Sitzung antworten 129 von 204 Pfaden, mit dem Token 41. „Was das für den Importer heißt" (Endstand, Sitzung gegen Token): Rezepte gingen vollständig mit Token, **Bestellpositionen und Inventuren nur mit Sitzung**. Dazu, was FoodNotify selbst über die POS-API 2.0 sagt | Bevor du über Token statt Sitzung nachdenkst oder `core.pos_artikel`/`core.ware_stand` baust |
| **`foodnotify-mcp-server.md`** | **FoodNotifys MCP-Server** (`https://my.foodnotify.com/mcp`), erhoben 18.11.2026 aus öffentlichen Seiten und OAuth-Metadaten, ohne Anmeldung: OAuth mit PKCE, keine dynamische Registrierung, eigene Scopes (`recipe:read/write`, `erp-product:write`, `user:read`, `account:switch` — nicht die der API-Tokens), Werkzeugliste unbekannt, **schreibt Rezepte**. Für den Import ohne Nutzen (an eine Person gebunden, kein Einkauf, keine Inventur) | Bevor jemand FoodNotify mit Claude oder ChatGPT verbindet |
| **`foodnotify-interna-aus-fehlermeldungen.md`** | **Was FoodNotifys Fehlertexte verraten** (18.11.2026): Aufbau (nginx, PHP 8.2, Symfony, Doctrine, PostgreSQL), zwei Code-Generationen und woran man sie an der Antworthülle erkennt, eine Lesetabelle **Meldung → fehlender Parameter**, und dass `paginate`/`search` bei vielen Ressourcen als ID gelesen werden. **Ein 404 mit „Dieser Wert sollte…" ist Validierung, kein fehlender Pfad**; ein 405 mit `Allow: DELETE` ist keine Einladung | Wenn ein FoodNotify-Aufruf 404, 405, 422 oder 500 liefert, und bevor du einen Listenpfad einreihst |
| **`foodnotify-maengel.md`** | **Alle belegten Mängel bei FoodNotify an einer Stelle** (Stand 19.11.2026), als Sammlung für ein späteres Gespräch mit dem Anbieter — **kein Kontakt geplant**. 29 Befunde nach Datenfehlern, Schnittstelle, Sicherheit/Datenschutz, je mit Schwere, Messdatum und Quelle; dazu der Abschnitt **„Was wir NICHT vorwerfen können"** (eigene Fehler, das widerlegte „Verkaufsimport steht", Einzelstichproben). Fast jeder Befund stammt aus der internen Schnittstelle — ein Vorbringen legt deren Nutzung offen | Bevor du einen neuen FoodNotify-Mangel nur im Fehlerkatalog ablegst oder jemand ein Gespräch mit dem Anbieter vorbereitet |
| **`bounti-api-inventar.md`** | **Bounti**: 29 Pfade, davon sieben gelesen und 22 schreibend; die vier Fallen (zwei Prozentskalen, `/roles` ohne Hülle, `limit` nur einmal ausgeschrieben, klemmender Cursor) und der Abgleich **Anforderung gegen Wirklichkeit** — ein Pflichtkennzeichen am Kurs gibt es nicht, Fluktuation nur als Mitschrift. ⚠️ Gegen die Spezifikation gebaut, nie gegen die echte Schnittstelle gelaufen | Bevor du an Bounti arbeitest oder eine Schulungszahl deutest |
| **`datensicherung.md`** | Welche Rohdaten wir sichern sollten, solange LINA erreichbar ist — nach Wert und Kosten sortiert | Wenn du über neue Endpunkte oder Backfill-Tiefe entscheidest |
| **`plan-datenvollstaendigkeit.md`** | **Was der Sync nicht nachhält**: das Audit vom 13.08.2026 mit jeder Messung, die Reihenfolge der Reparaturen, und was Eugene entscheiden muss | Bevor du an `nachfuellen.ts`, am Belegarchiv oder an einem Nachlauf baust |
| **`plan-datenvollstaendigkeit-nachtrag.md`** | **Ergänzt den Plan, ersetzt ihn nicht.** Das Review vom 13.08.2026 der fertigen Phase 1: drei Konstruktionsfehler der neuen Mechanik (Phase 1c) und vier Ergänzungen zu Phase 2 — darunter, dass Bestelldetails nie nachaltern | Zusammen mit dem Plan darüber, bevor du Phase 1c oder 2 anfasst |
| **`plan-lina-kassendaten.md`** | **Finanzwege, Rabatte, Bonebene aus LINA** — Anlass Glücksrad (Menge je Artikel und Finanzweg 3500–3502, mit unserem Bestand nicht beantwortbar). Keiner der 72 Betriebsberichte wird geladen; Erkundung, Importerumbau für `storeId`, Bonebene samt Historie, Kostenrechnung auf 152.840 Betrieb-Tage. Hypothese: CF bucht Nachlässe als Finanzweg, deshalb ist der Rabattbericht leer | Bevor du einen Betriebsbericht (`getReport`), das Kassenjournal oder Zahlungsdaten anfasst |
| **`plan-rezepturen.md`** | **Rezepturen aus FoodNotify** (`0132`): Quelle, die Artikelnummer-Brücke (Lieferanten-Artikelnummer, nicht `core.ware.fn_id`), Tabellen, Sichten, Takt — Entscheidungen A–D und der Ist-Stand | Bevor du an Rezepten, `core.zutat` oder `mart.artikel_in_rezept` arbeitest |
| **`plan-lina-vollabzug.md`** | **Alles, was aus LINA noch zu holen ist** — der Ausbau des Kassendaten-Plans auf den ganzen Katalog der 72 Betriebsberichte, damit Fragen wie das Glücksrad im Haus beantwortet werden statt per Auftrag. Enthält den **Fragenkatalog** (welcher Bericht beantwortet welche Fachfrage, in welcher Körnung, und was er ausdrücklich NICHT kann), die Einteilung in Stufe A/B/C mit Aufrufkosten auf 152.840 Betrieb-Tage, das Datenmodell (`core.finanzweg*`, `core.rabatt_artikel_tag` namensgeschlüsselt, `core.bon` mit 30,3 Mio. Zeilen), die drei Lücken im Importer samt Gegenprobe gegen `balanceSumNetto` — und den Weg bis zur Selbstbedienung über den MCP-Zugang. Zwei Berichte im Tagesraster kosten elf Wochen Backfill, jeder weitere fünfeinhalb | Bevor du einen weiteren LINA-Endpunkt aktivierst, den Betriebsbericht-Einreihweg baust oder eine Kassenfrage als „nicht beantwortbar" weitergibst |
| **`plan-tpapi.md`** | **Personal je Stunde aus LINAs offizieller Schnittstelle (TPAPI)** — Melanies Frage (Besetzung sonntags ab 18 Uhr). Entscheidungen D1–D8, Datenmodell, Importer (Tag außen, Betrieb innen; kein `getlimit`), die Nachtprobe für den Geschäftstag und die Messungen nach der ersten Nacht (§5). **§9 nennt die Abweichungen vom Plan** — vor allem: `pek_gesamt` je Tag ist aufgelaufen, deshalb Monatsvergleich. ⚠️ Gebaut gegen die Attrappe, nie gegen das echte LINA gelaufen | Bevor du an `src/tpapi/`, `mart.personal_*` oder `mart.tpapi_zugang` arbeitest, einen weiteren TPAPI-Endpunkt (Stufe 2) aktivierst oder eine Besetzungszahl deutest |
| **`plan-tpapi-stufe2.md`** | **Alles Lesende aus LINAs offizieller Schnittstelle, erst roh gesichert** — Journal, Bons, Personal je Tag (vor `raw` zur Summe verdichtet), Artikelstamm; Auftrag „so weit zurück wie möglich, für so viele Betriebe wie möglich“. Entscheidungen S1–S11, die Formprobe (§3), Schritt 2a (Rohabzug) gegen 2b (`core`, `mart`; **§5 B1–B16** legt 2b fest). **§8 nennt die Abweichungen des Baus und den Ist-Stand beider Schritte** — 2a: Fenster sind Kalendertage, gleicher Hash = kein neuer Rohsatz, drei Fehler in Folge, gleitende Grenze je Betrieb; 2b (`0153`): Lader über `core_stand`, 24-Monate-Horizont, die Deutung an einer Stelle als Hypothese, Abgleich je Betrieb und Tag, Abweichungen 18–25 und „Offen nach 2b“. ~~Es gibt noch **keine** `core`-/`mart`-Tabelle für Journal und Bons~~ Seit `0153` gibt es sie; **keine Karte** (B16). ⚠️ Gebaut gegen die Attrappe, nie gegen das echte LINA gelaufen | Bevor du an `src/tpapi/rohabzug.ts`, `core_laden.ts`, `endpunkte.ts`, `core.kassenjournal`, `core.tpapi_*` oder `mart.tpapi_rueckstand*`/`mart.kassenjournal_*` arbeitest, eine Karte aus Journal oder Bons baust oder eine Zahl aus diesen Quellen deutest |
| **`plan-skybridge.md`** | **Der Plan, mit dem andere die Daten selbst befragen** — Daniel mit ChatGPT, Copilot oder Claude, **ohne BI-Tool**: ein eigener MCP-Server (Skybridge), der die 285 Karten als Berichte ausfuehrt, Koernung, Achsen und Fallstricke als Daten in `mcp.*` haelt, freie Abfragen auf dem Syntaxbaum prueft und ueber `mcp_leser` nur `mart`/`manual`/`ampel` sieht. Das BI-Tool liest kuenftig dieselben Karten und Achsen, bis es gehen kann | Bevor du am MCP-Zugang, an `mcp_leser`, an `mcp.*`, an `beziehungen.ts` oder an einer Sicht-Koernung arbeitest |
| **`amadeusgo-selfordering.md`** | **Die digitalen Karten (amadeusGO = LINAs Self-Ordering) und der Haken „Aktiv in Self-Ordering“**, erhoben 13.11.2026 (Anfrage Laura, Wilma). Öffentliches JSON je Karte (`/api/getArticles`), `articleApi:franchise` führt `selfordering` nur für Zentralartikel, und **`articleApi` ignoriert `storeId`** (`lina-fragen d11`, 13.11.2026): Der Haken je Betrieb ist über den Scraper nicht lesbar. **Bewusst nicht importiert** (Eugene) | Bevor jemand digitale Karten, Self-Ordering oder den Haken auswerten oder importieren will |
| **`vertragsdatenbank/`** | **Eigenes Vorhaben, eigene Datenbank** (Entscheidung 17.11.2026): Franchiseverträge, Gebührenkonditionen, Stundungen, offene Posten für Finance. Wird **nicht** hier gebaut — eigene Datenbank, eigener MCP, eigene Rollen; liest aus Analytics nur Umsatz, BWA-Franchisegebühr und Betriebsliste. `README.md` ist der Einstieg, dazu Anforderungen, Datenmodell (sieben Tabellen), Architektur, offene Punkte und die Excel-Vorlage für Finance | Bevor du Vertrags-, Gebühren- oder OP-Daten irgendwo ablegst — **nie in `mart`, `manual` oder `mcp`** |
| **`offene-punkte.md`** | Was ungeklärt ist und wer es klären muss | Bevor du etwas als fertig meldest |
| **`datenlage-round-table.html`** / `.pdf` | Was der Round-Table-Map noch fehlt — nach der Messreihe vom 11.08.2026 nur noch Rechte, Bounti/OpenTable, Stammdatenpflege und fachliche Festlegungen | Bevor du einen Punkt als „fehlt" weitergibst |
| **`ueberblick/`** | Vorlage `20260810 Entwurf_Management_Board_V2` (PDF und PPTX): der Entwurf des Management-Boards vom 10.08.2026, Grundlage für das Management-Dashboard (`0129`). Quelldokument, kein erzeugter Abzug — deshalb gegen die PDF-Regel in `.gitignore` freigestellt | Wenn du am Management-Dashboard arbeitest oder fragst, was das Board ursprünglich sehen sollte |
| **`payloads/`** | Echte, anonymisierte LINA-Antworten aus der Exploration | Als Referenz; identisch mit den Test-Fixtures |

### Dokumentationspflicht

**Ein Befund, der nur in einer Commit-Nachricht steht, ist verloren.** Am 26.07.2026 nachgesehen:
von den zwanzig Fehlern, die dieses Projekt gefunden hatte, stand **kein einziger** in `docs/`. Das
Wissen lag in Commit-Nachrichten und Code-Kommentaren — für den nächsten Agenten praktisch
unauffindbar, und genau die Fehler hätten sich damit wiederholt.

Deshalb gehört zu jeder Arbeit die passende Zeile in `docs/`. Nicht hinterher, sondern im selben
Commit.

| Du hast … | … dann schreibst du in |
|---|---|
| einen Fehler gefunden oder behoben | `fehlerkatalog.md` — Symptom, Ursache, was ihn künftig verhindert |
| einen Endpunkt aktiviert, ein Feld anders gedeutet, einen Schlüssel entdeckt | `datenherkunft.md`, bei API-Details zusätzlich `lina-api-inventar*.md` |
| eine Annahme widerlegt | `lina-api-korrekturen.md` — und die alte Aussage dort **durchstreichen**, nicht löschen |
| dich zwischen zwei Wegen entschieden | `entscheidungen.md`, mit Begründung. Revidierte Entscheidungen bleiben stehen, durchgestrichen |
| am Schema gearbeitet | `datenmodell.md` |
| am Importer gearbeitet | `importer.md` |
| eine `mart`-Sicht gebaut oder geändert | `metabase.md` — **und** den MCP-Katalogabzug neu ziehen: `cd mcp && MCP_DATABASE_URL=… bun run katalog:abzug`, gegen eine **vollständige** Datenbank. `mcp.achsen_ableiten()` nimmt jede neue Sicht selbsttätig auf, die Abzugsdatei aber nicht — am 20.09.2026 war sie 37 Sichten weit gedriftet |
| eine Dashboard-Karte gebaut oder eine Visualisierung gewählt | `dashboards.md` — und **warum diese Darstellung**, nicht nur welche |
| in den echten Daten etwas gefunden, das andere Zahlen relativiert | `befunde-datenlage.md`, mit Datum und der Abfrage, mit der du es gemessen hast |
| etwas gemessen, das andere Zahlen einordnet | dorthin, wo die Zahl gelesen wird — meist `metabase.md` oder `datenherkunft.md` |
| etwas gefunden, das jemand anderes klären muss | `offene-punkte.md` |

Vier Gewohnheiten, die diese Dateien brauchbar halten:

* **„Nachgemessen am …" statt „sollte".** Zweimal in diesem Projekt behauptete ein Kommentar das
  Gegenteil dessen, was der Code tat. Beide Male hat erst eine Messung es aufgedeckt. Schreib die
  Zahl hin und das Datum.
* **Falsches nicht löschen, durchstreichen.** Wer nicht sieht, dass eine Annahme einmal galt,
  stellt sie neu auf.
* **Die Begründung ist wichtiger als die Regel.** „Warum" überlebt eine Refaktorierung, „was"
  nicht.
* **Kommentare und `docs/` sind deutsch**, damit sie in Postico neben den Daten lesbar sind.

### `examples/` — die Quelle der Anforderung

Die heute manuell gepflegten Excel-Dateien. **`JULI_Round_Table_Ampelsystem.xlsx` ist die verbindliche Zieldefinition** — `mart.round_table()` bildet dessen Blatt „Eingabe" nach und ist gegen die Zeile „Enchilada Bayreuth" verifiziert. Dazu die Screenshots aus dem Strategiemeeting und die Projektbeschreibung.

### `migrations/` — Datenbankschema

Handgeschriebenes SQL, nummeriert, wird der Reihe nach angewendet. Bewusst handgeschrieben und kein ORM-Generat: Partitionierung, BRIN-Indizes, `UNIQUE NULLS NOT DISTINCT`, Views und PL/pgSQL-Funktionen lassen sich in einem ORM nicht ausdrücken — und genau die tragen hier die Fachlogik. Der Importer greift über `node-postgres` mit einfachem SQL zu, ohne ORM-Schicht.

| Datei | Inhalt |
|---|---|
| `0001_grundlage.sql` | Schemata, Zeitbehandlung, Partitionsverwaltung |
| `0002_stammdaten.sql` | Dimensionen und ihre monatliche Historie (`*_stand`, `*_zeitraum`) |
| `0003_bewegungsdaten.sql` | `raw.api_antwort` und die Faktentabellen |
| `0004_bewertung.sql` | `manual`, Ampel-Regelwerk, Seed |
| `0005_sync.sql` | Betriebszustand und Arbeitsschlange des Importers |
| `0006_mart.sql` | Alle Sichten und Funktionen für Metabase |
| `0029_pruefung_wareneinsatz_stilllegen.sql` | Prüfsicht gelöscht, `abdeckung_pct` repariert — sie stand immer auf 100 % |
| `0030_foodnotify.sql` | **FoodNotify**: Marke, Kostenstelle, POS-Zuordnung, Rezept, Zutat, Ware, Einkauf. Räumt LINAs WAWI-Tabellen ab |
| `0049_vergleichsgruppen.sql` | Betrieb gegen Marke und gegen Stadt. Die **einzige belastbare Stadtangabe** ist `mart.nachbarschaft.ort` aus `manual.betrieb_standort` — `core.betrieb.stadt` ist bei allen 141 NULL |
| `0069_belegarchiv_zulauf.sql` | **Der Zulauf des Belegarchivs.** `core.belegart.inhalt_holen` und `core.belegarchiv_bestand.quelle`, dazu `mart.belegarchiv_zulauf` und `mart.inventur_abgeschnitten`. Der Torwächter ist ab hier die tägliche Zählung (`la:belegzahl`) und nicht mehr `manual.belegarchiv_soll` |
| `0070_wiederbelebung.sql` | `sync.warteschlange.wiederbelebt` und `mart.posten_aufgegeben`. Der Lauf holt aufgegebene Posten hoechstens dreimal selbst zurueck und zieht unvollstaendige Inventurzaehlungen selbst nach — **kein Handbefehl** |
| `0071_pruefsichten_hygiene.sql` | Die Pruefsichten sagen wieder, was sie meinen: die 36-h-Zeile klammert Betriebe ohne Belegarchiv aus und fuehrt sie als eigene Zeile (Erwartung **konstant**, nicht null), `mart.belegarchiv_zulauf` bekommt `zaehlung_status`. Eine Kachel, die nie auf null geht, liest niemand mehr |
| `0072_bestelldetails_altern.sql` | **Bestelldetails altern nach.** `core.bestellung.detail_geholt_am` und `mart.bestelldetail_stand`. Bis dahin wurde jede der 66.966 Bestellungen **genau einmal** im Detail geholt und keine je erneut — Liefermengen und Preisstaende standen auf dem Stand des ersten Abrufs. Der Nachholauf ist kein Befehl, sondern eine Obergrenze im Nachtlauf |
| `0073_namensvergleich_apostroph.sql` | `core.name_norm()` **loescht** Apostrophe, statt sie in Leerzeichen zu wandeln (59 exakte Namenstreffer vorher, 60 nachher, 0 verloren). Dazu `mart.kostenstelle_ohne_betrieb` als Entscheidungsliste — die offenen Faelle werden **sichtbar gemacht, nicht geraten** |
| `0074_nachzuegler_selbstmessung.sql` | **Das Nachzuegler-Fenster misst sich selbst.** `mart.nachzuegler_tiefe` und `mart.bwa_rueckbuchung` — beide Zahlen, mit denen der Plan die Fenster begruenden wollte, waren Artefakte der Fenster selbst. Eine Pruefzeile meldet, wenn am Rand noch Aenderungen ankommen |
| `0075_anzeige_ehrlich.sql` | **Die Anzeige sagt, was sie meint.** `mart.einkauf_ladestand` trennt Rueckstand (eine Seite hat einen ganzen Lauf ueberlebt) von laufender Arbeit und von fehlendem Zugriff — vorher standen **alle 251** Monatszeilen auf „… laedt". Dazu `sync.warteschlange.gesperrt_seit` mit `ergebnis = 'kein_zugriff'`, das den unbegrenzten 403-Zweig beendet, und ein Schreiber fuer `sync.fortschritt`, das acht Wochen lang vier Leser und keinen hatte |
| `0076_quelle_zulauf.sql` | **Der Waechter aus Phase 4.** `sync.quelle` als Register der Zulauferwartungen und `mart.quelle_zulauf` als Messung dazu — **zwei** Zahlen, `zuletzt_gefragt` und `zuletzt_zulauf`, weil die beiden Ausfaelle dieses Projekts verschiedene waren: am 12.08.2026 wurde nicht mehr gefragt, am 10.08.2026 war der Zeitstempel frisch und die Tabellen leer. Der Lauf meldet ab hier `teilweise` statt `ok`, wenn eine erwartete Quelle stumm ist |
| `0077_datenqualitaet_und_sparten.sql` | **Was eine einzelne Zeile anrichtet.** 13 Belege datierten mehr als ein Jahr nach ihrem eigenen Upload (bis 2038) und setzten `max(monat)` in vier Sichten auf 2038-01 — ihr Rohwert steht jetzt in `beleg_datum_roh`, sichtbar in `mart.belegdatum_ausreisser`. `mart.inventur_schwund` rechnet nicht mehr mit dem, was es selbst `unplausibel` nennt (Februar 2026 stand mit minus 2,97 Mio EUR aus EINER Zeile). Dazu acht weitere Hauptsparten und `mart.hauptsparte_abdeckung`: 31,8 % des Umsatzes waren nicht aufteilbar |
| `0078_yext_ohne_handbefehl.sql` | **Yext braucht keinen Befehl mehr.** Vollabgleich (25 Monate) und Zuordnungsabgleich liefen zuletzt am 03.08.2026 von Hand; ab hier monatlich im Nachtlauf. Dazu `mart.betrieb_ohne_yext` (sieben operative Betriebe fehlten in JEDER Bewertungstabelle), `mart.yext_abgleich`, und `yextNachlauf()` steht jetzt VOR dem Round-Table-Refresh |
| `0079_handpflege_und_kalender.sql` | **Ein Importweg fuer die Handpflege.** Dateien in `pflege/` liest der Nachtlauf ein (`sync.pflege_import`, `mart.pflege_stand`); Feiertage und Schulferien holt er einmal im Monat selbst. Anlass ist `manual.om_einschaetzung`: 22 Noten, fest im Quelltext von `0044` auf einen verdrahteten Monat — seit Juli 2026 ist `ampel_om` fuer alle 141 Betriebe leer |
| `0080_ampel_unvollstaendig.sql` | **Gruen heisst ab jetzt „geprueft", nicht „nichts gefunden".** `ampel.gesamt()` fiel bei einem fehlenden Signal auf `ELSE 'gruen'` durch — das Urteil wurde also gut, WEIL etwas fehlte. Vierter Zustand `unvollstaendig` zwischen orange und gruen; rot und orange unberuehrt. `mart.round_table_unvollstaendig` sagt, welches Signal fehlt |
| `0084_vergleichstag_materialisiert.sql` | **Der Vergleichstag wird endlich gezeigt.** `mart.vergleichstag` lag seit `0051` in der Datenbank und hatte **keine einzige Karte** — sie rechnete je Zeile vier Nachbartage nach (Aufbau ueber den ganzen Bestand: nach 10 Minuten abgebrochen). Umbau auf Fensterfunktion und Kumulierung: 39 s fuer 443.304 Zeilen, `REFRESH CONCURRENTLY` 40,9 s. Wertgleichheit ist ein Test, keine Messung. Der Kalender deckt ab hier **alle 141 Betriebe** statt 60 — wer keinen Standort hat, bekommt die bundesweiten Feiertage, sichtbar in `kalender_quelle`. Dazu `manual.feiertag_alias`: zwei Quellen schrieben vier Feiertage verschieden und spalteten ausgerechnet Neujahr in zwei Zeilen |
| `0085_kalendereffekt.sql` | **Was ein Feiertag wert ist.** `mart.kalendereffekt` je Betrieb, `mart.kalendereffekt_gruppe` fuer die Gruppe — Median, p25/p75, nur Tage mit vier sauberen Vergleichstagen. Spanne 137 Prozentpunkte: Christi Himmelfahrt +68,4 %, Neujahr -68,7 %. **Der Nullpunkt liegt bei -3,5 %, nicht bei 0** (ein Tag gegen den Mittelwert von vieren, rechtsschiefe Verteilung) — deshalb `median_gegen_basis_pp` daneben. Die Untergrenze ist rollierend und haelt die Lockdown-Monate draussen |
| `0086_wetter.sql` | **Die vierte externe Quelle.** Wetter je Gitterpunkt und Stunde von Bright Sky auf DWD-Messdaten (GeoNutzV, gewerblich frei, Namensnennung noetig; Open-Meteos Gratiszugang ist ausdruecklich nicht-gewerblich). Schluessel ist die auf zwei Stellen gerundete Koordinate — 48 Gitterpunkte fuer 60 Betriebe, keine ID-Verwaltung. Zwei Verdichtungen je Tag: Fenster 08-24 und der volle **Geschaeftstag, und der beginnt um 08:00**, nicht um Mitternacht. `mart.wetter_rueckstand` fuehrt die Zahl, die fallen muss |
| `0087_wettereffekt.sql` | **Was das Wetter kostet.** Klassengrenzen als Daten (`manual.wetter_klasse`, ueber `pflege/` ohne Migration aenderbar), Startbelegung nachgemessen. Temperatur ist ein umgekehrtes U: 22-28 Grad bringen +4,0 pp, ueber 28 Grad **minus** 3,0 pp. Regen ueber 2 mm kostet 5,3 pp. Die Sonnenklasse aus dem Plan war unbrauchbar — „trueb unter 25 %" traf im Januar 71 % der Tage und im Juni 20 % — und misst jetzt relativ gegen die letzten 28 Tage |
| `0088_kalender_schneller.sql` | **Ein Join auf einem Ausdruck, und der Plan kippte bei mehr Daten.** Der Refresh lief ins Zeitlimit (1.075 s statt 40,9 s), nachdem eine zweite Session den Kalender-Nachlauf repariert hatte: 10 Bundeslaender wurden 16. `geschaeftstag + 1` im Join wurde nur als Filter geprueft — 443.304 Zeilen mal alle Feiertage des Landes, dreimal. Vor- und Folgetag sind jetzt Spalten der Tagesachse |
| `0090_jahresluecke_vor_kalenderbeginn.sql` | 2018 und 2019 stehen ohne Feiertage da, seit der reparierte Nachlauf erst ab 2020 holt. **Entschieden: sie werden nicht nachgezogen** — sie liegen weit vor dem Auswertungszeitraum. Die Pruefzeile zaehlt nur noch Jahre, die der Kalender abzudecken BEHAUPTET; eine Zeile, die dauerhaft auf 2 steht, liest niemand mehr |
| `0091_materialisierung_sichtbar.sql` | **Zehn materialisierte Sichten, und sichtbar war eine.** Die vier Refresh-Nachlaeufe fangen jeden Fehler ab (Absicht: ein misslungener Refresh ist kein verlorener Import) — damit sah ein dauerhaft scheiternder Refresh aus wie ein gelungener Lauf. Die Merker `round_table_refresh` und `einkauf_sichten_refresh` wurden seit `0039` bzw. `0063` jede Nacht geschrieben und von **nichts** gelesen. `mart.materialisierung_stand` fuehrt jetzt eine Zeile je Sicht; die zweite Pruefzeile vergleicht gegen `pg_matviews`, damit die elfte Sicht ohne Nachlauf auffaellt |
| `0092_feiertag_kalender_schaut_nach_vorn.sql` | **Die Sicht, die nach vorn schaut, schaute auf eine Achse ohne Zukunft.** `mart.feiertag_kalender` lieferte seit `0085` null Zeilen — fehlerfrei, schnell, leer: ihre Tagesachse war `SELECT DISTINCT geschaeftstag FROM mart.umsatz_tag`, also Tage, an denen es bereits Umsatz GAB. Aufgefallen erst beim Ausfuehren JEDER Karte gegen die Produktivinstanz. Achse kommt jetzt aus `manual.feiertag`; `mart.feiertag_vorausschau` meldet, wenn sie wieder leer laeuft |
| `0093_kalender_ausschluss.sql` | **Geschlossene Betriebe raus aus ⑫.** `Enchi-Gruppe geschlossene` ist ein Konzept, kein Betrieb: 34 geschlossene und insolvente Haeuser, keines mit laufendem Umsatz. Der Ausschluss steht als Daten in `manual.kalender_ausschluss` (ueber `pflege/` aenderbar) und wirkt NUR in der Auswertungsschicht — `mart.vergleichstag_basis` bleibt vollstaendig. Drei weitere Konzepte tragen dieselbe Signatur, sichtbar in `mart.kalender_ausschluss_kandidaten`. Nebenbefund: Neujahr sprang durch drei Tage von -68,7 auf **-97,3 %**, weil der Median dort auf der Kante zwischen "hat auf" und "hat zu" sitzt |
| `0094_pflichtartikel.sql` | **Halten sich die Betriebe an die Sortimentsvorgabe?** Pflichtartikellisten fuer Wilma Wunder, Aposto und Enchilada (765 Positionen aus zwei PDF und zwei XLSX), gepflegt ueber `pflege/`. Die Leitzahl ist NICHT die Erfuellung, sondern der Anteil des Einkaufs, der an der Liste vorbeilaeuft. Drei Messungen haben den Bau bestimmt: der Schluessel ist `bestellposition.lieferanten_nr` und nicht `ware.fn_id` (10,1 % Treffer gegen 100 %), der Bereich Kueche/Bar darf **nicht** mitjoinen (Aposto Bar bestellt Mozzarella und Pizzateig — 80,7 % abseits mit Bindung, 34,1 % ohne), und Artikelnummern wechseln, waehrend die Liste stehenbleibt (Cheddar/Gouda Mix von `268` auf `500096`, 105.194 EUR bei 20 Betrieben). Dazu `core.artikel_name_norm()`, weil `core.name_norm()` am Wortende `kg` streicht — dort Kommanditgesellschaft, im Artikelnamen eine Mengenangabe |
| `0095_abdeckung_ohne_bestellung.sql` | **„Hat nichts bestellt" ist nicht „hat alles vergessen".** `mart.pflichtartikel_abdeckung` meldete fuer Betriebe ohne eine einzige Bestellung im Laufzeitraum JEDEN Pflichtartikel als fehlend — 1.503 von 4.669 Fehlmeldungen aus sieben Haeusern, darunter geschlossene. Neue Spalte `datenbasis`; nichts wird weggefiltert, die Zeilen sind nur lesbar |
| `0096_bounti.sql` | **Die fünfte Quelle: Bounti.** Schulung (Kurse, Pfade, Zuweisungen je Person) und Audits je Standort — **kein Personalstand**, siehe unten. Drei Dinge stecken im Schema, die man den Zahlen sonst nicht ansieht: `assessmentScore` ist ein **Bruch** (0.8 = 80 %) und wird zur Prozentzahl gerechnet, `achievedPercentage` ist bereits eine — zwei Skalen in einer Schnittstelle; **eine Person kann an mehreren Standorten stehen**, womit jede Betriebssumme sie mehrfach zählt (`mart.bounti_mehrfachzuordnung`); und **kein Personalstand** — die Fluktuationsrate der Berichtsliste kommt aus LINA (`Team > Mitarbeiter > Stammdaten`; Bounti liest sie selbst von dort) und wird hier auch nicht genähert: eine fast richtige Zahl ist teurer als eine fehlende. Der Weg wird gemessen, nicht geraten — `bun run lina-fragen d10`. Die Auditnote geht **nicht** in `ampel.gesamt()`: eine Ampel, deren Bedeutung sich still ändert, ist schlimmer als eine graue |
| `0097_bounti_auswertung.sql` | **Die Auswertungsschicht zu Bounti** — neun `mart`-Sichten, keine Tabelle, kein Abruf. Leitsicht ist `mart.bounti_betrieb_stand`: **Stand heute** (kein Monat — „überfällig" ist eine Aussage über heute) und **alle 141 Betriebe**, auch die 79 ohne Bounti-Standort, denn `in_bounti = false` heißt „wir wissen nichts", nicht „nichts offen". Unterste Ebene `mart.bounti_schulung_person`: eine Zeile je Zuweisung, **vier** Zustände — „ohne Frist" heißt **offen UND ohne Frist** (abgeschlossen gewinnt vor ohne-Frist) und ist nicht dieselbe Zahl wie „trägt kein Fälligkeitsdatum": davon 29.513 von 74.683, aber 21.505 davon abgeschlossen — offen bleiben 8.008. Wer sie unter „offen" mitzählt, hält einen Betrieb für säumig, der nichts versäumt hat. `mart.bounti_abdeckung` sagt, wie viel überhaupt bei einem Betrieb ankommt: am 24.08.2026 **1.754 von 2.346 aktiven Personen und 0 von 133 Auditberichten**. Beim Ergänzen einer dieser Sichten: `operativ` steht am **Ende** der Spaltenlisten, weil `CREATE OR REPLACE VIEW` nur anhängen kann |
| `0098_bestelldetail_nach_aenderung.sql` | **Bestelldetails nach Aenderung statt nach Frist.** `core.bestellung` traegt `listen_fingerabdruck` (md5 des Listeneintrags aus `fn:bestellungen`) und `detail_fingerabdruck` (wofuer das Detail geholt wurde); gehen sie auseinander, gibt es Arbeit. Vorher wurden 2.960 Bestellungen je Nacht doppelt geholt = 5.920 Aufrufe, davon **4.288 nachweislich ohne Ertrag**: von 408 Kopfaenderungen lagen 277 in den ersten drei Tagen, 6 bis Tag 14 und KEINE danach; bei den Positionen aenderte sich in 400 Bestellungen ueber zwoelf Tage NICHTS am Inhalt — nur der mitgelieferte Lagerbestand des Artikelstamms, den dieses Projekt gar nicht erfasst. **Deshalb kommt der Fingerabdruck aus der LISTE**, nicht aus dem Detail: `raw.payload_hash` ist dort zu 81 % Rauschen. Mitgegangen: die Pruefzeile „Details im Fenster aelter als 48 h" ist entfernt (sie beschriebe ein Verfahren, das es nicht mehr gibt), `mart.bestelldetail_stand.fenster_veraltet` misst jetzt den Fingerabdruck-Unterschied |
| `0101_lochtage_nachziehen.sql` | **Lochtage holen sich selbst nach.** `mart.umsatz_lochtag` (Karte „Tage mit Datenloch" seit 0039) traegt Zustand und Zaehler wie die Nulltage aus 0100; `lochtageNachziehen()` reiht jeden faelligen Tag fuer ALLE Konzern-Tagesberichte neu ein, auch den Artikelverkauf. Anlass: 20.–22.07.2026, am 26.07. einmal zu frueh geholt (LINA fuellt erst nach 5–7 Tagen), vom Fenster ab 02.08. nicht mehr erreicht — der 22.07. stand sieben Wochen bei allen 141 Betrieben auf null, in BEIDEN Berichten, und keine Nachholung sah ihn, weil beide am Artikelverkauf als Orakel hingen |
| `0106_datenstand_artikeltage_materialisiert.sql` | **Der Datenstand zaehlt die Artikeltage nicht mehr bei jedem Aufruf.** `mart.datenstand` rechnete je Betrieb `count(DISTINCT geschaeftstag)` ueber alle 108 Artikel-Partitionen — 10 von 10,3 Sekunden, und der MCP-Zugang haengt die Sicht an JEDE Antwort (das Werkzeug `datenstand` lief am 15.09.2026 in die 20-s-Grenze). Jetzt liest sie `mart.artikeltage_basis`, aufgefrischt im Round-Table-Nachlauf: 0,3 s, Ergebnis zeilengleich. **Nur die Artikeltage sind materialisiert** — alles an `current_date` bleibt live, sonst froere nach einer ausgefallenen Nacht genau die Warnung ein, die sie melden soll |
| `0112_verkaufsstellen.sql` | **Die Spalte, die aussah, als waere sie versorgt.** `core.umsatzbericht_tag.verkaufsstelle_key` stand seit `0003` im Schema und war nie gefuellt; sieben Registereintraege `getUmsatzbericht:vs_*` holen jetzt je Verkaufsstelle (Meilenstein M0 aus `docs/plan-lina-vollabzug.md`). `mart.hauptsparte_abdeckung` haette jede Stellenzeile als zweiten Gesamtumsatz gezaehlt und ist repariert. **Der Parameter ist ungeprueft** — `mart.verkaufsstelle_abdeckung` sagt nach der ersten Nacht, ob die Summe der Stellen den Gesamtumsatz trifft |
| `0113_betriebsberichte_warteschlange.sql` | **Die Warteschlange lernt Betriebsberichte.** `sync.posten_holen()` kennt die Hälften `lina_br`/`lina_sonst`, damit die LINA-Spur Betriebsberichte und übrige Posten **verschränkt** statt als Block (Entscheidung E8 — gleicher Takt, gleicher Client). Neues Ergebnis `fenster_zu_gross`: ein 504 bei mehrtägigem Fenster teilt den Posten, statt ihn zu wiederholen. `core.partition_anlegen()` liest die Partitionsspalte aus dem Katalog, `sync.quelle.fensterklasse` |
| `0114_betriebsberichte_stufe_a.sql` | **Rabatt (92), Finanzwege (88/97), Bons (96), Tagesabschluss (97) — und die Gegenprobe.** Jeder Abruf hält LINAs `balanceSumBrutto` in `core.betriebsbericht_abruf` fest, `mart.betriebsbericht_gegenprobe` vergleicht mit dem Umsatzbericht (der falsche Endpunkt lieferte zwei Monate lang leere Gerüste plausibler Größe). `core.finanzweg_tag` trägt ZWEI Quellen (`bericht` 88 und 97 — gleiche Zahlen, einmal je Tag, einmal aus dem Monatsaufruf). Die Glücksrad-Wege laufen über den NAMEN (3501 und 3168 heißen beide „25 % Glücksrad") |
| `0115_betriebsberichte_stufe_b.sql` | **Sechzehn Stufe-B-Tabellen**, befüllt über Spaltenpläne (`src/sync/betriebsbericht_laden.ts`): Storno mit Grund (39), Monatsaufstellung (90), Verkaufszahlen (108), unbare Zahlungen verdichtet (99), Kellner (60, 61, 53, 57 — LINA liefert keine Namen, 53/61 nicht einmal die Kellnernummer), Betriebs- und Verkaufsstellen, Zeitzone × Sparte, Debitor- und Tischbons (86, 113). Felder aus je zwei Beispielzeilen — an einem zweiten Betrieb bestätigen |
| `0116_nachladen_nach_ableitungen.sql` | **Erst Tagesgeschäft, dann Auswertungen, dann Nachladen.** `sync.warteschlange.nachladen` trennt die Historie vom Tagesgeschäft (am Posten, nicht an der Uhr), `sync.posten_holen` kennt `lina_br_laufend`/`lina_sonst_laufend`, `sync.lauf` stempelt `tagesgeschaeft_bis` und `ableitungen_bis` und zählt `nachladen_posten`/`nachladen_offen` — alle vier in `mart.sync_status`. Vorher lief die Betriebsbericht-Historie in Phase A, und Phase B wäre erst gegen 20:30 gekommen. Die Frischeprüfungen messen seitdem gegen das Ende des Tagesgeschäfts; der Wetter-Merker stand seit `0111` jeden Tag grundlos auf „veraltet“ |
| `0117_betriebsberichte_auswertung.sql` | **Die Kassendaten in `mart`.** 31 Sichten auf die Betriebsberichte (Nachlass je Artikel und Aktion, Finanzwege/Zahlarten, Bons, Storno mit Grund, Kellner, Betriebs- und Verkaufsstellen, Zeitzonen, Debitoren, Tische, Ladestand), jede für `mcp_leser` lesbar — vorher lag alles nur in `core`, also für MCP und Karten unerreichbar. Je Betrieb und Tag **eine** Finanzwegquelle (97 vor 88), Aktionen über `aktion` + `prozentsatz` statt über Nummern, Vorzeichen positiv. Zwei Materialisierungen (`finanzweg_monat_basis`, `betriebsbericht_ladestand_basis`, Refresh in Phase B **und** nach Phase C) und Ausdrucksindizes auf den Monat — gemessen in Produktionsgröße: alle typischen MCP-Abfragen unter 1 s, vorher bis 13,9 s. Abnahme: Glücksrad 149 / 1.413 / 7.335 als `mcp_leser` |
| `0118_betriebsberichte_fallstricke.sql` | **Die Fallen der Kassendaten im MCP-Prüfer.** 14 Fallstricke, drei neue Regelarten (`filter_ueber_spalte`, `wert_muster`, `sichten_mischen`) — Glücksrad über eine Nummernliste ist gesperrt, Glücksrad in den Bons auch (96 führt keine Nachlässe), Artikel gegen Vorgänge wird gewarnt. Ohne die Umsetzung in `mcp/src/pruefen.ts` startet der Server nicht |
| `0119_bericht_88_abgeschaltet.sql` | **Bericht 88 (Finanzwege) abgeschaltet**, die Finanzwege kommen nur noch aus 97 (Tagesabschluss) — drei Stichproben identisch bis Januar 2019, rund 153.000 Aufrufe Historie gespart. Neues Warteschlangen-Ergebnis `abgeschaltet` (nicht `aufgegeben`: das würde wiederbelebt); `sync.quelle` führt 88 als `erwartet = false` mit Begründung. **Abschalten heißt `aktiv: false`, nicht löschen** — der Lader bleibt, `core` muss aus `raw` neu aufbaubar sein. ~~Preis: die Finanzwege eines Monats stehen erst ab Monatsende + 7 Tagen da~~ (behoben mit `0120`) |
| `0120_laufender_monat_vorlaeufig.sql` | **97 jede Nacht für den laufenden Monat bis zum Vortag**, als Tagesgeschäft — die Finanzwege hängen nicht mehr fünf Wochen hinterher. `core.betriebsbericht_abruf.vorlaeufig`: vor der Reife geholt, die Gegenprobe prüft es nicht, der Ladestand sagt „teilweise", der Einreihweg zieht es nach, bis es endgültig ist. **Ein Abruf ersetzt jede Abrufzeile, deren Zeitraum er enthält** — sonst 30 Teilmonatszeilen je Betrieb und Monat |
| `0121_gegenprobe_und_ladestand_genauer.sql` | **Die Gegenprobe kennt das eigene Loch, der Ladestand den Tag.** `befund = 'umsatzbericht lueckenhaft'`, wenn LINAs Summe über unserem Umsatzbericht liegt und der Zeitraum einen Lochtag oder Nulltag enthält — kein Nachholen (21./22.07.2026: ~1.100 Abrufe, ~2.800 Aufrufe gespart). Der Ladestand-Satz nennt bei Tagesberichten den Tag statt des Monats, trennt vorläufig / teilweise / nicht geladen und sagt, wann die Materialisierung zuletzt aufgefrischt wurde — sie kann während Phase C einen halben Tag alt sein |
| `0122_bewertung_tag.sql` | **Der Monat, nicht der Stand bis zum Monat.** `mart.bewertung_tag` zählt die Einzelbewertungen je Betrieb, deutschem Kalendertag und Portal. Die Monatszahlen auf *Online-Bewertungen*, ② und ③ rechnen daraus, **über alle Portale** — vorher zeigte „Ø Bewertung“ bei jedem Monat den Google-Stand seit 2010 (April → Mai 2026: 4,268 → 4,269, die Monate selbst 4,59 und 4,40). Die Ampel bleibt beim Google-Stand. Drift gegen Yexts Aggregat nachgemessen null |
| `0123_fn_seitenstand_index.sql` | Zwei Teilindizes auf `raw.api_antwort` für die FoodNotify-Seitenstände: die Vorbereitung jedes Laufs las je Kostenstelle alle Monatspartitionen (84,7 s je Marke, ~8 Minuten je Lauf) |
| `0124_artikelverkauf_und_datenstand_schneller.sql` | **Der Plan war falsch, nicht der Server zu klein.** `mart.artikelverkauf` holt Artikelstand und Warengruppe per `LATERAL … LIMIT 1` statt über die `lead()`-Sichten, die der Planer je Betrieb neu rechnete (26,7 s → 0,27 s, Vollscan nicht langsamer). `mart.datenstand` sucht den BWA-Monat rückwärts über einen Teilindex (2,07 s → ms). Dazu `pg_stat_statements`. TimescaleDB und pg_duckdb verworfen, Begründung in `docs/entscheidungen.md` |
| `0125_wetter_luecke_standort_fremdkasse.sql` | **Lücken, die keine Prüfung sah.** `mart.wetter_rueckstand` zählt fehlende Tage auch im laufenden Jahr (Jan–Jul 2026 fehlten, weil 'laufendes Jahr' nie Rückstand war). `core.betrieb_adresse` aus dem LINA-Stammdatenblatt — LINA liefert die Anschrift doch (KORREKTUR 9); Koordinaten per OpenStreetMap (`src/standort/`). `mart.betrieb_status` kennt `fremdkasse` (arbeitet, kassiert nicht über LINA). `mart.datenstand.letzter_tag` nur aus Tagen mit Umsatz — LINA liefert jedem Betrieb täglich 0,00 € |
| `0126_betriebsberichte_24_monate_mit_rang.sql` | Betriebsberichte nur 24 Monate zurück (`mart.betriebsbericht_historie_ab()`, gelesen von Einreihweg UND Ladestand), mit Rang: 75/76, dann 86/92/96/113, dann der Rest (Priorität 85/86/87) |
| `0127_lueckenmonitor.sql` | **`mart.luecke_monat`**: je Quelle (Umsatz, Wetter, Kalender, BWA, Betriebsberichte), Betrieb und Monat, was fehlt. Sieben Zeilen in `mart.pruefung_uebersicht`, Prüfung `luecken` in `/status`. Frische ist nicht Vollständigkeit |
| `0128_datenstand_nur_was_gefragt_wird.sql` | `mart.datenstand` rechnet Umsatztage nur, wenn jemand sie liest (skalare Unterabfragen über den Index): 1,4 s → 0,26 s. Zusammen mit `jit = off` (Entscheidung 29.09.2026) — JIT kostete 1,8 von 2,6 s |
| `0129_management_regelwerk.sql` | **Das Management-Regelwerk ist Standard** (Daniel, 29.09.2026) und gilt überall: Personal o. GF gegen **Budget** (Plan-BWA, sonst Soll 34 %), Personal Service/Küche/Bar gegen **Vorjahr**, Wareneinsatz gegen **Soll der Marke**. `ampel.regel.bezug` sagt, ob eine Regel den Wert oder die Abweichung bewertet — **Ampeln nur über `ampel.urteil()`**, nie `ampel.bewerte()` mit der Quote. Gesamturteil aus `im_gesamturteil`: ohne OM, Rendite und Bounti. Neu `core.personalkosten_monat` (Monatsabruf, der einzige, in dem `pek_*` Quoten sind), `mart.personal_bereich_monat`, `mart.rendite_monat`, `mart.bounti_quote_betrieb`. `round_table_monat` neu angelegt, die abhängigen Sichten aus der Zieldatenbank wiederhergestellt. Dazu das Dashboard **Management** (`metabase/karten-management.ts`) |
| `0130_yext_analytics_sichtbar.sql` | **Gefragt ist nicht geliefert, auch an der Tabelle.** Eine in Yext geloeschte Entitaet (Aposto Augsburg, `A_03`) kippte vom 18.09. bis 05.10.2026 jeden Analytics-Aufruf — und Log, `/status`, Dienstzeile und Zulaufsicht sagten alle etwas Beruhigendes oder Falsches. `sync.quelle.merker` stempelt den Versuch, `mart.quelle_zulauf.letzter_fehler` nennt den Grund, `mart.sync_status.notiz` die stummen Quellen. Die Analytics klammern unbekannte Entitaeten aus und melden sie |
| `0132_rezepturen.sql` | **Rezepturen aus FoodNotify.** `core.rezept`/`core.zutat` aus `0030` befüllbar: `art` laesst `product_group` zu (1.855 echte Zeilen), `ware_fn_id` heisst `artikelnummer` — die **Lieferanten**-Artikelnummer, NICHT `core.ware.fn_id`. Vier Sichten: `mart.rezept_position` (mit `zuordnung` eingekauft / nummer ohne einkauf / ohne nummer / unterrezept), `mart.artikel_in_rezept` (rekursiv ueber Halbfabrikate, `ebene`, `via_rezept`, `pfad`, Zyklusschutz — **Mengen je Ebene, nie multipliziert**), `mart.rezept_stand` (Regel 10 je Marke), `mart.rezept_zuordnung_pruefung`. Der Import (Entscheidung 15.10.2026, nach der Probe: ~17.700 Rezepte, 12.655 bei Wilma Wunder): **Tagesgeschaeft** in Phase A ohne Grenze (Seite 1, weiter solange Neues kommt), **Nachladen** in Phase C — erster Abzug, Umlauf `REZEPT_UMLAUF_TAGE` (14), volle Listenrunde woechentlich; die FoodNotify-Spur laeuft dafuer in Phase C mit. Notschalter `REZEPTE_NACHLADEN`. Dazu `archiviert`, `basis_menge`/`basis_einheit`, `core.rezept_liste_stand` |
| `0133_betrieb_abgegeben.sql` | **Abgegebene Betriebe nicht mehr abfragen.** `manual.betrieb_schliessung.abgegeben` (über `pflege/betrieb_schliessung.csv`): der Betrieb gehört nicht mehr zur Gruppe, LINA verweigert jeden betriebsbezogenen Abruf. Der Importer reiht ihn nirgends mehr ein und schließt offene/aufgegebene Posten als `abgeschaltet`. Anlass Wirtshaus Lautenschlager (zu Waldbacher, 15.10.2026). Ein nur **geschlossener** Betrieb (`0131`) wird weiter gefragt — Belege und BWA kommen nach |
| `0134_rezept_frische_und_umlauf_verteilt.sql` | **Datenstand je Rezept, Umlauf verteilt.** `mart.artikel_in_rezept` fuehrt `zutaten_geholt_am`, `via_zutaten_geholt_am`, `weg_zutaten_geholt_am` (aeltester Abruf ueber den Weg = **Datenstand der Zeile**) und `rezept_zuletzt_gesehen`; `mart.rezept_position` dazu `rezept_zuletzt_gesehen`. Anlass: eine MCP-Antwort nannte `rezept_stand.aeltester_zutatenabruf` (Minimum der Marke) als Datenstand, seitdem Fallstrick `rezept_stand_kein_rezeptstand`. Der Umlauf liest jedes Rezept an **seinem festen Tag** (`fn_id mod 14`, `sync.rezept_umlauf_faellig`), ab einem Tag Alter, und immer, sobald es aelter als 14 Tage ist — sonst waeren die ~17.700 Rezepte des ersten Abzugs alle 14 Tage in einer Nacht faellig geworden (~35.000 Aufrufe). `mart.rezept_stand.ueberfaellig` und Zustand `umlauf ueberfaellig` in der Pruefzeile |
| `0135_bestellansicht_ersatzweg.sql` | **Bestellpositionen aus der Bestellansicht, wenn `/change` bricht.** Bar Enchilada Augsburg: 14 Bestellungen seit 31.08.2026 ohne Positionen (`NonUniqueResultException`). Neuer HTML-Endpunkt `fn:bestellansicht` (`/shop/{shopId}/orders/{ansicht_nr}`), nur für Bestellungen mit HTTP 500 und ohne Schnittstellen-Positionen. `core.bestellposition.quelle` (`schnittstelle`/`ansicht`) und `inhalt_entlehnt`, `core.bestellung.ansicht_nr`/`artikel_anzahl`, Ergebnis `ersatzweg`, Prüfsicht `mart.bestellansicht_stand`. Melden ging nicht, ohne die Nutzung der internen Schnittstelle offenzulegen |
| `0136_kassen_fehleingabe.sql` | **Kassen-Fehleingaben in den Finanzwegen.** Jemand tippt an der Kasse einen absurden Betrag als „Bar gegeben“ ein, die Kasse bucht den Rest als Rückgeld oder Trinkgeld (Aposto Aalen, 19.07.2025: −9,2 Bio. EUR — 27 Nächte `numeric field overflow`; Schlager Cafe Düsseldorf: 555,6 Mrd. EUR in `mart.zahlart_monat`). `core` bleibt quellentreu (`umsatz_ueberlauf`/`anzahl_ueberlauf`), `core.finanzweg_fehleingabe_pruefen()` erkennt die Tage, `mart.finanzweg_tag` lässt dort **alle** Zahlarten des Betriebs weg — sichtbar in `mart.finanzweg_fehleingabe`, `mart.zahlart_monat.tage_fehleingabe` und `mart.pruefung_uebersicht`. Dazu `raw.api_antwort.ladefehler`: scheitert das Laden, sichert der Worker die Antwort trotzdem, und nach zehn Versuchen bricht er mit `ergebnis = 'ladefehler'` ab (endgültig, in `mart.posten_aufgegeben`). Tischübergabe unter „Übernahme / Übergabe“ ist Statistik, nicht Zahlart (`mart.finanzweg_art()`) |
| `0137_stunde_sparte.sql` | **Umsatz je Stunde UND Sparte.** Anlass: Abendgeschäft Wilma (18–20 Uhr, ab 20 Uhr) nach Speisen und Getränken — Bericht 76 trennt die Sparten nur in LINAs Zonen, und kein Wilma-Betrieb bricht um 20 Uhr, sechs haben gar keine. Messfrage `d5` (23.10.2026): `hauptsparten` greift im Stundenbericht, 44 von 44 Betrieben treffen den Speisenumsatz. Zwei Konzernaufrufe je Tag (`getZeitzonenbericht:speisen`/`:getraenke`, `posId` 10001/10002) füllen die **eigene Tabelle** `core.zeitzonenbericht_stunde_sparte` — keine Spalte an der 10,6-Mio.-Zeilen-Stundentabelle, deren Primärschlüssel kein `NULL` für „gesamt“ aufnimmt. Sichten `mart.umsatz_stunde_sparte`, `mart.umsatz_zeitfenster_sparte`, Gegenprobe `mart.umsatz_stunde_sparte_pruefung` (5 Cent gegen den Umsatzbericht), zwei Prüfzeilen. **Die Falle: nicht mit der Gesamtzeile (`mart.umsatz_stunde`) addieren** — derselbe Umsatz, und Speisen + Getränke ist weniger als der Gesamtumsatz. Und: ein mehrtägiger Zeitraum liefert im Stundenbericht den **Tagesdurchschnitt**, keine Summe. Die Historie läuft ohne Handbefehl über `HISTORIE_JE_LAUF` nach (rund 6.400 Aufrufe, drei bis vier Nächte, neueste zuerst); bis dahin heißt ein fehlender Tag „nicht geladen“, nicht null |
| `0138_stunden_nacht_auf_den_richtigen_tag.sql` | **Die Nacht stand einen Tag zu früh.** LINAs Zeitzonenbericht für den Tag D ist schon der Geschäftstag D (08:00–07:59), der Lader zog die Stunden 0–7 trotzdem auf D−1. Betraf `core.zeitzonenbericht_stunde` seit dem ersten Abruf und die Spartentabelle aus `0137`: 8.254 von 16.309 Betrieb-Tagen 2026 trafen den Umsatzbericht, mit der Nacht am richtigen Tag alle. Die Migration verschiebt die Stunden 0–7 um einen Tag nach vorn und bricht ab, wenn danach weniger als 99 % treffen. Tageswerte, Wochentage und Fenster über Mitternacht ändern sich, Monatswerte kaum (KORREKTUR 11 in `lina-api-korrekturen.md`) |
| `0139_mcp_verbindungslimit.sql` | **Verbindungsgrenze je MCP-Konto.** `mcp.nutzer.max_verbindungen` (NULL = keine), `mcp.oauth_token.kette_id` — eine Tokenkette ist ein verbundener Client. An der Grenze wird **abgelehnt, nicht verdrängt** (Eugene, 28.10.2026): Fehlerseite statt Code, verbindlich beim Einlösen unter Zeilensperre. Jede lebende Kette zählt; frei wird ein Platz nur durch Ablauf oder `bun run nutzer trennen` — und das wirkt sofort, weil das Zugangstoken seine Kette trägt und `src/auth.ts` sie je Aufruf prüft. Ablehnungen in `mcp.verbindung_stand` |
| `0140_mcp_verbindung_verdraengen.sql` | **Verdrängen als Schalter je Konto** (`mcp.nutzer.verdraengen`, Standard `false` = ablehnen): an der Grenze gewinnt die neue Anmeldung, die älteste Verbindung wird sofort getrennt. Dazu `mcp.oauth_token.widerruf_grund` — ohne ihn löste ein getrennter oder verdrängter Client beim Auffrischen die Diebstahlserkennung aus und riss **alle** Verbindungen des Kontos mit, auch die neue (betraf seit `0139` jedes `trennen`) |
| `0141_kassenblatt_umsatz.sql` | **Umsatz der Betriebe mit fremder Kasse** (Vectron, ikentoo …), die ihre Tageswerte von Hand in LINAs Kassenblatt eintragen. Quelle ist der Ladenakte-Bericht „Die letzten Tage" (`la:tagesumsatz`); welche Monate fehlen, misst „Die letzten Jahre" (`la:jahresumsatz` → `core.kassenblatt_monat` → `mart.kassenblatt_stand`, zugleich Einreihbedingung). Ziel ist **dieselbe Tabelle** `core.umsatzbericht_tag` mit `quelle = 'kassenblatt'` (Entscheidung Eugene), **nicht im Schlüssel**: ein echter Wert schlägt eine Null, LINAs Kasse schlägt das Kassenblatt. Nur netto, Rechnungen/Gäste/Bons `NULL` — Fallstrick `kassenblatt_ohne_bons`. Sechs Prüfsichten, die LINAs Kasse meinen, lesen nur `quelle = 'umsatzbericht'`; `mart.datenstand` nennt den Befund `Kassenblatt` und die `umsatz_quelle` — die Betriebe werden `operativ` und fielen sonst auf „keine Artikeldaten". Ab `HISTORIE_AB`, `KASSENBLATT_JE_LAUF` je Nacht |
| `0142_artikelverkauf_stand_materialisiert.sql` | **`mart.artikelverkauf` schlägt den Artikelstand nicht mehr je Tageszeile nach.** Neun MCP-Abfragen lagen bei 12–20 s, sieben davon über `mart.artikelverkauf` für eine ganze Marke und mehrere Monate (Produktion: 18 von 22 s in zwei LATERALs je Zeile), bei 96 % freier CPU. `mart.artikel_stand_monat_basis` hält Name, `fixer_we` und Warengruppe je Artikel und Monat (beide Standtabellen führen nur Monatsanfänge), aufgefrischt im Round-Table-Nachlauf. Die Sicht bleibt live: der laufende Monat und jedes fehlende Paar laufen über die alten LATERALs als Rückfall (One-Time Filter), zeilengleich geprüft. Dazu die MCP-Zeitgrenze je Abfrage **45 s statt 20 s** (`mcp/src/ausfuehren.ts`, Rolle bleibt 20 s). Lastmessung des Servers: `docs/architektur.md` |
| `0143_artikelstand_mit_warengruppennamen.sql` | **Nachbesserung zu `0142` nach der Messung in Produktion:** 22,3 → 11,0 s, aber ein Filter auf `warengruppe = 'Taco-AF'` blieb bei 18 s. Der Planer schätzt den Markenfilter auf einen Betrieb statt 22 (`docs/offene-punkte.md`, 29.10.2026). Den doppelt vorhandenen Warengruppennamen zog er nach außen und rechnete die Innenseite zweimal. Die Namen von Groß-, Waren- und Detailkategorie stehen jetzt in `mart.artikel_stand_monat_basis`. Drei Joins entfallen, der Warengruppenfilter ist ein Spaltenvergleich |
| `0144_konzept_zuordnung_materialisiert.sql` | **Betrieb → Marke als Tabelle mit Statistik.** `mart.konzept_zuordnung` jointe das Hauptkonzept über einen `COALESCE`-Ausdruck, für den Postgres keine Statistik hat: Jeder Markenfilter wurde auf **einen** Betrieb geschätzt (22 sind es), und 50 Sichten bekamen dafür Schleifen mit einer Indexsuche je Tageszeile. Die Sicht bleibt mit denselben acht Spalten, liest aber `mart.konzept_zuordnung_basis` (141 Zeilen, `ANALYZE` nach jedem Refresh — die Statistik ist der Zweck). Erster Nachlauf in Phase B (`src/sync/konzept_zuordnung.ts`). Preis: Eine Hauptkonzept-Entscheidung in Postico kommt erst mit dem nächsten Lauf an |
| `0145_hauptkonzept_trigger.sql` | **Die Hauptkonzept-Entscheidung wirkt sofort.** Statement-Trigger auf `manual.betrieb_hauptkonzept`: `REFRESH … CONCURRENTLY` der Basis aus `0144`, `ANALYZE`, Merker — in derselben Transaktion, vorher auf PG 18 nachgemessen. Nur diese Tabelle; der Importer-Weg ist über den ersten Nachlauf in Phase B abgedeckt. Scheitert der Refresh, scheitert die Pflege sichtbar |
| `0146_karten_ohne_core.sql` | **Jede Karte läuft auch im Chat.** Der MCP-Zugang führt Karten als `mcp_leser` aus, der nur `mart`/`manual`/`ampel` sieht; 13 von 328 Karten lasen `core` oder `sync` und scheiterten dort still (gefunden über `bericht:yx_datenstand`, 01.11.2026). Schlanke Sichten `mart.yext_datenstand`, `mart.yext_lauf`, `mart.bewertung_alle` (alle Bewertungen — `bewertung_einzel` nur mit Text), `mart.import_fehler_fall`, `mart.artikelverkauf_tag`, `mart.artikel_stamm`, dazu `mart.import_naechste.parameter`; `metabase/karten_schema.test.ts` wacht. Dazu `manual.betrieb_ohne_regelbetrieb` (KUZ Mainz, Umsatz nur bei Veranstaltungen) — nicht mehr in der Lückenmeldung |
| `0147_kassenblatt_ergaenzt_luecken.sql` | **Lücken im Kassenumsatz kommen aus dem Kassenblatt.** 657 Monate lag LINAs Konzernbericht unter der Monatsübersicht der Ladenakte, und gegen die BWA hatte die Ladenakte recht (425 von 628 Treffern, der Konzernbericht 29). Neuer Zustand `luecke` in `mart.kassenblatt_stand` (Betrieb trifft die Übersicht sonst, `lina_quote` ≥ 0,75): der Importer holt „Die letzten Tage" mit `ergaenzen` und hebt jeden zu niedrigen Tag an — nie nach unten, nur wenn das Kassenblatt selbst den Monatswert trifft. Danach `ergaenzt`. Revidiert „Kassenblatt und Kasse mischen sich nicht" aus `0141`. Gemessen: 188 Monate bei 61 Betrieben werden ergänzt; zwölf Betriebe mit zu niedriger Quote (19,2 Mio. EUR) bleiben `abweichung` — Frage an den Fachbereich |
| `0148_mcp_nutzung_nur_verwaltung.sql` | **Wer den MCP-Zugang wie nutzt, sehen nur Eugene und Daniel.** Bis dahin konnte jeder Nutzer das Zugriffsprotokoll aller lesen (`mcp_leser` hatte SELECT auf `mcp.zugriff`, dazu drei `mart.mcp_*`-Sichten). Das Protokoll schreibt und liest jetzt `mcp_anmeldung`; die Leserolle hat darauf kein Recht, auch nicht auf die Sequenz (`currval` auf geteilter Verbindung). Der Client bekommt einen zufaelligen `beleg` statt der fortlaufenden Nummer. Die Nutzungssichten liegen in `mcp`, `mcp.nutzer.darf_nutzung` schaltet das Werkzeug `nutzung_auswerten` frei, `mcp.nutzer_aktivitaet` liefert `zuletzt_aktiv` (`letzter_login` ist nur die Passwortanmeldung). `mart.mcp_rechte_pruefung` wacht, `/status` steht bei einem Treffer auf 503 |
| `0149_tpapi_personal.sql` | **Personal je Stunde aus der TPAPI** (`core.personalkosten_stunde`, `_abruf`, `sync.tpapi_zugang`, sechs `mart`-Sichten `personal_*` und `tpapi_zugang`, drei Prüfzeilen). Drei Dinge, die man den Zahlen nicht ansieht: **Leer ist nicht null** — eine Stunde ohne Zeile und ein Tag mit `stunden_geliefert = 0` heißen „LINA führt dort niemanden“, und nur die **41 Betriebe mit Schlüssel** haben überhaupt Zahlen (`mart.tpapi_zugang` sagt, wer fehlt); **der Geschäftstag beginnt um 08:00**, die Stunden 0–7 stehen am Ende (`stunde_folge`), umgerechnet wird nichts, die Nachtprobe ist `befund_stunden`; und **Lohnkosten der Personalplanung sind nicht die Personalkosten der BWA**. `kostUser` (Lohnkosten je Person) kommt nirgends an, auch nicht in `raw`. Die Prüfsicht vergleicht den **Monat**, weil `pek_gesamt` je Tag aufgelaufen ist. „Not licensed“ ist ein Zustand, kein Fehler (D7) |
| `0150_tpapi_kopfzahl_und_schichten.sql` | **Nach dem ersten echten TPAPI-Lauf (195).** `eff` ist die **Kopfzahl je Stunde** (36.586 von 36.586 Stunden ganzzahlig — wer 15 Minuten da ist, zählt 1); `personenstunden` ist deshalb eine **Obergrenze**, im Median 26 % über LINAs eigener Effektivitätsrechnung, je Betrieb +7 bis +57 %. Die Prüfzeile „Tageskosten weichen ab“ stand auf 852 von 949 und ist **ersetzt** (sie konnte nie null werden) durch „Schluessel ohne Schichten trotz Umsatz“: Rosenheim (54 Umsatztage, keine Schicht) und Bochum (seit 25.09. keine) standen auf `ok`, weil HTTP 200 kam — Regel 10. Nachtprobe bestanden (Nacht auf den Folgetag passt schlechter: 0,918 gegen 0,925). Fallstricke `personal_kopfzahl_*`, Karte `im_personal_pruefung` zeigt Faktor und Spanne je Betrieb |
| `0151_tpapi_rohabzug.sql` | **TPAPI Stufe 2a: alles Lesende roh sichern.** `core.tpapi_geschaeftstag` (Arbeitsliste aus `listdays`), `core.tpapi_abruf` (je Betrieb, Endpunkt, Tag: Hash, Bytes, Rohsatz, `core_stand`), `core.tpapi_stammabzug` (Artikelstamm). Drei Dinge, die man den Daten nicht ansieht: **geholt heißt roh gesichert, nicht ausgewertet** — es gibt **kein** `core.kassenjournal` und keinen Bon in `core` (Schritt 2b, nach der Formprobe), `in_core` steht überall auf 0; **gleicher Hash = kein neuer Rohsatz** (das Dreitagesfenster holt jeden Tag dreimal, ein Journal hat 1–2 MB), `abrufe` zählt hoch, `geaendert_am` misst, ob das Fenster reicht; und **`personalkostenprotag` ist vor `raw` zur Summe verdichtet** — die Zeilen je Person gibt es nirgends. `sync.quelle` misst an einem Teil einer Tabelle (`filter_spalte`/`filter_werte`), sonst deckte ein laufendes Personal je Tag ein stummes Journal zu (Regel 10). Vier Sichten (`mart.tpapi_rueckstand_tag`, `_rueckstand`, `_abruf_stand`, `_zugang_modul`), zwei Prüfzeilen. ⚠️ Gegen die Attrappe getestet, nie gegen das echte LINA gelaufen |
| `0152_speicherwaechter.sql` | **Wann muss der Server hochskaliert werden?** `sync.speicher_messung` (eine Zeile je Nachtlauf, am Laufende von `src/sync/speicher.ts`: Platte per `statfs(SPEICHER_PFAD)`, Datenbank, `raw`, je Schema, die zehn größten Brocken; nie gelöscht), `mart.speicher_stand` (**eine** Zeile: frei in GB und %, Verbrauch je Tag über 7 und 2 Tage — die Prognose nimmt den **größeren**, weil der Rohabzug in Schüben kommt —, Tage und Datum bis 25 % frei und bis voll, `befund`) und `mart.speicher_verlauf`. **„Voll" heißt 10 % frei**, nicht 0: PostgreSQL braucht Luft für `VACUUM FULL`, Refresh, WAL und temporäre Dateien. Stufen `ok` / `beobachten` (25 % in unter 60 Tagen) / `hochskalieren` (unter 25 % oder voll in unter 30 Tagen) / `dringend` (unter 10 % oder voll in unter 10 Tagen) / `keine messung` (keine oder älter als 48 h) / `falsche platte` (Datenbank größer als der belegte Teil der gemessenen Platte — die Annahme „Container-Overlay und Postgres-Volume auf derselben Platte" ist gebrochen). Prüfung `speicher` in `/status` und in der Nachricht nach dem Lauf, zwei Karten auf *Import — Überwachung*. ⚠️ Ob `statfs('/')` im Container die Host-Platte zeigt, ist angenommen, nicht gemessen (`docs/offene-punkte.md`) |
| `0153_tpapi_core.sql` | **TPAPI Stufe 2b: der Lader raw → core und die Auswertungsschicht** (`core.kassenjournal`, `core.kassenbon` — beide monatlich partitioniert —, `core.kassenjournal_finanzweg_tag`, `core.personalkosten_tag`, `core.umsatzprognose_tag`, Kassenstamm `core.tpapi_artikel`/`_finanzweg`/`_finanzkategorie`/`_stammliste`, `sync.tpapi_core_lader`; 18 neue und zwei geänderte `mart`-Sichten, drei Prüfzeilen). ⚠️ **Gebaut gegen die Attrappe, nie gegen das echte LINA gelaufen** — kein Wert in diesen Tabellen ist je gemessen. Vier Dinge, die man den Zahlen nicht ansieht: **Das Journal ist eine Buchungsliste mit Saldo null** — die Summe über einen Tag ist 0, Umsatz gibt es nur über `zeilenart = 'umsatz'` (Fallstrick `kassenjournal_saldo_null` sperrt die Abfrage ohne den Filter); **die Deutung „was ist Umsatz“ (`mart.kassenjournal_zeilenart()`) ist eine HYPOTHESE aus zwei Stichproben** — ob sie den Umsatzbericht trifft, misst erst `mart.kassenjournal_abgleich_monat` (`umsatz_trifft_pct`) nach dem ersten echten Lauf, daneben zwei Kandidaten („nur Boniert“, „ohne Nachlasszeilen“); **Journal und Bons liegen nur 24 Monate in `core`** (`TPAPI_CORE_MONATE`), der Rest bleibt roh und steht als eigener Zustand „ausserhalb horizont“ in `mart.tpapi_core_stand`, nicht als Rückstand — Personal je Tag, Prognose und Stamm haben keinen Horizont; und Betriebe ohne Schlüssel fehlen, ein fehlender Betrieb hat nicht null Bons. `debitor_text`, `addinfo` und `zip_code` stehen in `core`, **nie in `mart`** (Freitext und Postleitzahlen von Gästen, S6). Verweise auf den Kassenstamm (`artnr` ↔ Artikelnummer, `finanzweg` ↔ Nummer, nicht id) sind **Annahmen**, gemessen von `mart.kassenjournal_stamm_pruefung` und `mart.kassenjournal_finanzweg_stamm`. Personal je Stunde läuft jetzt so tief zurück wie `listdays` (Phase C, `TPAPI_STUNDE_NACHLADEN`); die Prognose kommt als Bereichsabruf, mit drei Werten nebeneinander (erste, vorab, jüngste). Keine Karte, keine Materialisierung. **Rechte-Reparatur:** `mcp.rechte_auffrischen()` (Rumpf aus `0110`) gab der Leserolle das Zugriffsprotokoll zurück, das `0148` entzogen hatte — `0149` bis `0151` riefen sie auf; `0153` schreibt den Rumpf neu und bricht ab, wenn `mart.mcp_rechte_pruefung` danach nicht leer ist (`docs/fehlerkatalog.md`, 12.11.2026). Noch offen: MCP-Katalogabzug aus Produktion |
| `0154_umsatzprognose_verlauf.sql` | **LINAs Umsatzprognose als Vergleichsbasis für eigene Prognosen** (Auftrag Eugene, 12.11.2026). `core.umsatzprognose_beobachtung`: der **Verlauf** — eine Zeile je Betrieb, Tag und neuem Wert, „zuletzt gesehen“ nachgeführt, `vor_beginn` = vor 08:00 des Tages gesehen; aus `raw` neu aufbaubar (Laderstand 2, Neuaufbau je Betrieb, wenn ein Abzug außer der Reihe kommt). `mart.umsatzprognose_vorlauf` (Betrieb × Tag × Vorlauf 0/1/2/3/7/14/28, dazu je Tag eine Zeile `nachtraeglich`, Ausschlussgründe), `mart.umsatzprognose_guete` (MAE, MAPE, WAPE, Bias mit Summen), `mart.umsatzprognose_nachher(_betrieb)`, `mart.umsatzprognose_horizont`, `mart.umsatzprognose_verlauf`. Fenster nach vorn **60 statt 14 Tage** (`TPAPI_PROGNOSE_TAGE_VORAUS`), die Prognose-Historie in Phase C **vor** dem Tagesrückstand. Drei Dinge, die man den Zahlen nicht ansieht: **nur derselbe Vorlauf ist ein fairer Vergleich** — jeder Tag steht bis zu achtmal in der Vorlaufsicht, nie ohne Filter auf `vorlauf_tage` summieren; **`grundlage = 'nachtraeglich'` ist bis zur Freigabe keine Aussage über LINA** — ob LINA nach dem Tag ändert, misst `mart.umsatzprognose_nachher_betrieb`, freigegeben wird erst nach Wochen „unveraendert“ (Entscheidung, nicht still); **Fehler = Prognose − Ist**, umgekehrt zu `mart.umsatzprognose_tag.abweichung_netto`. ⚠️ Gegen die Attrappe gebaut; wie weit LINA voraus liefert, ist nicht gemessen |
| `0155_pos_artikel.sql` | **Kassenartikel → Rezept aus FoodNotify** (Entscheidung Eugene, 19.11.2026). `core.pos_artikel` (seit `0030` leer) per `ALTER` umgebaut: **Zustand statt Monatsmomentaufnahme** (der Verlauf liegt in `raw`), Schlüssel `(kostenstelle_key, remote_id)` — `remoteProductId`, **nicht die PLU** —, `plu_zahl` für den Join gegen `core.artikel.artikelnummer` (nur amadeus), `rezept_fn_id` statt `rezept_key`, alle Kennzeichen (`ist_ignoriert`, `abwesend_seit`, `name_weicht_ab` …) und `fehlt_seit` (in einer erfolgreichen Antwort nicht mehr enthalten — nie gelöscht). Neu `core.pos_artikel_abruf` (letzter erfolgreicher Abruf je Anbindung), `mart.pos_artikel_rezept` (Zeilenebene), `mart.pos_artikel_abdeckung` (je Anbindung: Rezeptanteil, `zustand` nach Regel 10), `mart.pos_artikel_abdeckung_betrieb` (Anteil des Artikelumsatzes der letzten drei vollen Monate mit Rezept), eine Prüfzeile, `sync.quelle` erwartet. Importer: `fn:pos_artikel` je Anbindung und Nacht im Tagesgeschäft, Zeitgrenze `FN_ZEITGRENZE_LANG_MS` (180 s — gemessen 19–39 s, je Lauf ein Abbruch; **ein Abbruch ändert `core` nie**), **nur Wilma Wunder** (`POS_ARTIKEL_MARKEN`). ⚠️ Gebaut gegen die Attrappe, in Produktion noch nicht gelaufen |
| `0156_lieferkonditionen_beobachtet.sql` | **Lieferkonditionen: erst beobachten.** Der Fachbereich fragt nach Tourenplan, Bestellfrist und Mindestbestellwert je Lieferant und Betrieb; geladen ist davon nichts. Bundle-Analyse (`docs/payloads/foodnotify-2026-11/lieferkonditionen-bundle-2026-11-19.md`): **`POST /api/shop/{id}/info` trägt keine Konditionen**, sie stehen am Warenkorb-**GET** (`/api/shop/{shopId}/cart/{type}/{cartId}`: `minimalOrderSum`, `deliveryDates`, `preorderDays`), nur wo ein Warenkorb existiert, nicht gemessen. Bis dahin `mart.lieferkondition_beobachtet` (Kostenstelle × Lieferant, 12 Monate, Liefertage, Vorlauf, Bestellwert netto) — **beobachtet, nicht vereinbart**: der kleinste Bestellwert ist nicht der Mindestbestellwert (FoodNotify warnt nur). Nebenbefund, im selben Zug repariert: `core.bestellung.geliefert_am` stand bei 50.014 von 50.050 Bestellungen **einen Tag zu früh** (UTC-Tag der Berliner Mitternacht); Rückbau aus `raw`, Lader auf Berliner Kalendertag. Betrifft auch `mart.einkauf_beleg.lieferdatum`. MCP-Katalogabzug aus Produktion steht aus |
| `0157_warenstamm_listenpreis.sql` | **Warenstamm täglich als Stand, Listenpreis-Verlauf, Einkaufspreis-Reihe je Artikelnummer** (Entscheidung Eugene, 19.11.2026). `core.ware_stand` (seit `0030` leer) neu: **Zustand je (Kostenstelle, Produkt-`id`)** — nicht `ware_key`, nicht `artikelId` (je Kostenstelle nicht zugesichert eindeutig: im Testrestaurant dieselbe Nummer bei zwei Lieferanten) —, mit Artikelnummer, Lieferant (`shop.id` = `core.lieferant.fn_id`), Einheit, Inhalt, Gebinde, **zwei Preisen JE EINHEIT (kg, l): Listenpreis = `unitPrice` (folgt der letzten Bestellung) und Katalogpreis = `pricePerUnit` (Lieferantenkatalog, nur bei bestellbaren Waren)** samt Bestelleinheit mit Preis, Bestand als letzter Stand (**kein Bestandsverlauf**, der liegt in `raw`), `fehlt_seit`. `core.listenpreis_beobachtung`: eine Zeile je neuem Wert, **die Reihe beginnt am Tag des ersten Abzugs** (`timeModified` steht als `fn_geaendert_am` da, ist aber kein Preisdatum); `mart.listenpreis_aenderung` trennt `preisart` listenpreis/katalogpreis. `core.ware_stand_abruf`: Abzug je Kostenstelle, `fehlt_seit` nur nach einem **vollständigen** Abzug (alle Seiten, Zeilen = `total_count`). **Der Lader steht in SQL** (`core.warenstamm_laden`), damit `core.warenstamm_neu_aufbauen()` derselbe Weg ist (Regel 4). Sichten `mart.listenpreis_aktuell`, `mart.listenpreis_aenderung` (ein Preis 0 ist kein Preis), `mart.warenstamm_stand` (`zustand`, Regel 10), eine Prüfzeile, `sync.quelle` erwartet. Importer: `fn:warenstamm` (`page_size=1000`, Folgeseiten nur, wenn gemeldet; nie still abschneiden) je Kostenstelle und Nacht im Tagesgeschäft, **nur Wilma Wunder** (`WARENSTAMM_MARKEN`). Befund am Klon: der Listenpreis **folgt dem Bestellpreis** (~~170 von 181 jüngst bestellten Waren~~ — Testrestaurant; echte Kostenstelle 7984 Bar Ballplatz gegen ihre eigenen Bestellungen 141 von 163). ⚠️ Die erste Formvorlage war das „AAA Testrestaurant" ohne Lieferantenkatalog (`docs/fehlerkatalog.md`, 19.11.2026); korrigiert an 7984. Testkostenstellen werden mit geladen und stehen auf `ohne betrieb`. **Teil B:** `mart.einkaufspreis_artikel_monat` (materialisiert über `_basis`, Refresh im Einkaufs-Nachlauf) — bezahlte Gebindepreise je Marke, Lieferant und **`lieferanten_nr`** statt je Warenname, Vergleich mit dem **letzten Monat mit Bestellung**, `verdaechtig` wie `0062`; die alten Namenssichten bleiben. ⚠️ Teil A gebaut gegen die Attrappe, in Produktion noch nicht gelaufen |
| `0158_katalog_preise_rezepte.sql` | **Der MCP-Katalog zu `0155`–`0157` nachgeschärft** — keine Sicht, keine Tabelle (19.11.2026, beim Bau der Karten und Fallenfragen). Artikelzahlen je Anbindung (`artikel_gesamt`, `artikel_mit_rezept`) und je Betrieb (`artikel_verkauft*`) sind `nicht_aggregieren`: Bar und Küche führen viele Kassenartikel doppelt — **der Hinweis an `rezept_anteil_pct` empfahl bis dahin genau die Summe, die doppelt zählt** (berichtigt, `fehlerkatalog.md`). Quantile der Lieferkonditionen nicht mitteln. Drei Warnungen `filter_noetig`: Lieferkonditionen ohne `belastbar`, Listenpreisänderungen ohne `preisart` (doppelt) und ohne `vergleichbar` (Preis 0 ergäbe „−100 %“); eine `deutung` für die Zwischenstufe `einkaufspreis_artikel_monat_basis`. Fallenfragen in `mcp/test/fallen_preise_rezepte.test.ts`. Die Karten dazu (noch nicht übernommen): `metabase/karten-einkaufspreis.ts`, `karten-rezept.ts`, `docs/dashboards.md` |
| `0159_soll_verbrauch.sql` | **Soll-Verbrauch aus Kasse × Rezept** (Entscheidung Eugene, 19.11.2026: selbst rechnen statt FoodNotifys Verkäufe importieren). `mart.rezept_stueckliste` (über `_basis` materialisiert, Refresh im Einkaufs-Nachlauf): je Rezept die Waren über alle Halbfabrikate, **Menge je verkaufter Portion — über die Ebenen multipliziert** (Anteil = Menge in g ÷ `gewicht_gesamt`, Dichte 1 wie FoodNotify; trifft FoodNotifys eigene Kosten bei g 82 %, cl 87 %, kg/ml/l 100 %, „Portion“ 98,5 %). „Portionierer“, „Stück“ eines Halbfabrikats, fehlendes Gewicht, Zyklus: **`belastbar = false` mit `grund`, nie geraten**. `mart.soll_rezept_zuordnung` (je Betrieb und LINA-Artikel **ein** Rezept — Bar/Küche verschieden: die zuletzt gepflegte Zuordnung gewinnt, `rezept_uneindeutig`), `mart.soll_artikel_monat`, **`mart.soll_verbrauch_abdeckung`** (Pflicht: welcher Umsatzanteil eingeht), `mart.soll_verbrauch_monat`/`_tag` (Betrieb × Monat/Tag × Ware, **eine Untergrenze**, Abdeckung in jeder Zeile), `mart.soll_ist_monat` (Soll neben Einkauf in kg/l, `soll_wert_eur` zum bezahlten Preis je kg/l — **kein Schwund-Urteil**). Nur die letzten 13 vollen Monate: Rezept und Zuordnung sind der **heutige** Stand. Sieben Fallstricke, Abschnitt Soll-Verbrauch auf `db_rezept`. Gemessen am echten Enchilada-Einzelabzug (Köln, Abdeckung 3 %); in Produktion nicht gelaufen, Brücke vorerst nur Wilma Wunder |
| `0160_fn_zugang_token.sql` | **FoodNotify im gemischten Betrieb** (Entscheidung Eugene, 19.11.2026): `fn:rezepte` (über `/api/recipe-viewer/recipes`), `fn:rezept`, `fn:rezept_zutaten`, `fn:rezept_meta`, `fn:pos_artikel` und `fn:warenstamm` gehen **über das Scope-Token** (`api3`), alles andere bleibt bei der Sitzung. Vorher verglichen: 23 von 24 Abrufpaaren byteweise gleich, das 24. nur in der Warenkorbmenge einer Ware. **Der Rückfall auf die Sitzung bleibt immer eingebaut** (Eugene: „Behalte immer den Fallback…“), je Posten bei `kein_token`, `abgewiesen` (401/403 — danach Marke × Eintrag im Lauf nur noch Sitzung) und `ausfall` (Netz, Zeitgrenze, 429, 5xx, fremde Antwort — nach drei in Folge die ganze Marke); der fachliche 404 ist eine Antwort. Ein Client, ein Takt, ein Budget (Regel 3). Sichtbar in `sync.aufgabe.zugang*`, `raw.api_antwort.zugang`, **`mart.fn_zugang_stand`** und einer Prüfzeile (nur abgewiesen/ausfall; „kein Token“ ist ein Zustand). Der Token-Host folgt in Tests der Attrappe (`fnTokenBasis()`, zur Aufrufzeit). ⚠️ Gegen die Attrappe gebaut, in Produktion nicht gelaufen; Dokploy braucht `FN_API_TOKENS` |
| `0161_bonart_umbenannt_tpapi_ab_2018.sql` | **Zwei Befunde aus der ersten Statusmeldung (21.11.2026).** A: LINA hat in 96 und 113 „Rechnung/Butschrift“ in „Rechnung/Gutschrift“ umbenannt — ab Geschäftstag 18.10.2026 stand die Bon-Art bei je 223.097 Bons auf NULL, die Bon-Sichten zählten null Bons. Reparatur aus raw (Zeilenschlüssel nachgerechnet, Rechnungsnummer als Gegenprobe, Abbruch über 1 % offen), die 438 Abweichungen quittiert; im Code `src/lina/feld_alias.ts` (beide Namen gelten). B: der TPAPI-Rohabzug holt nur Tage ab 2018 (`mart.tpapi_historie_ab()`, Entscheidung Eugene) — danach Journal 0 offen, Personal je Tag 528 bei drei Betrieben mit HTTP 500 |
| `0162_tpapi_fehltage_yext_a03.sql` | **Fehltage im TPAPI-Nachladen** (Auftrag Eugene, 21.11.2026): Tage, an denen LINA mit 5xx antwortet, blockierten jede Nacht alle älteren Tage eines Betriebs (neueste zuerst, drei Fehler in Folge → Modul aus). Jetzt `sync.tpapi_fehltag`: Fehltage ans Ende der Arbeitsliste, kein Abschalten, solange das Modul im Lauf geliefert hat (Bremse `TPAPI_FEHLTAGE_JE_LAUF`, 200), nach drei Nächten aufgegeben und sichtbar in **`mart.tpapi_fehltag`** und `mart.tpapi_rueckstand.tage_aufgegeben`. Dazu die Yext-Zuordnung A_03 (Aposto Augsburg, geschlossen) entfernt |
| `0163_tpapi_fehltag_katalog.sql` | **MCP-Katalog zu `0161`/`0162` nachgetragen** — keine Sicht, keine Tabelle: `mart.tpapi_fehltag` in `mcp.sicht` mit Körnung, Kennzahlregeln für `versuche`, `naechte` und `tage_aufgegeben`, der Körnungsanhang an den drei neu kommentierten Rückstandssichten zurück, Rechte und Gegenprobe als `mcp_leser`. Beide Migrationen hatten den Katalogschritt vergessen (`docs/fehlerkatalog.md`, 21.11.2026) |
| `0164_meldung_ohne_rauschen.sql` | **Die Nachtmeldung sagt nur noch, was stimmt** (25.11.2026, Läufe 209–213 jede Nacht gelb). A: `mart.posten_aufgegeben.zustand = 'ueberholt'` — aufgegeben, aber die Daten sind da (später gelungen, oder die Bestellung passt zum Listeneintrag); `src/status.ts` zählt aus der Sicht. Die zehn „endgültigen" Posten waren alle überholt. B: **FoodNotify-Kostenstellen ohne Warenwirtschaft** („No Erp Found!", neun seit 12./13.11.): `core.kostenstelle.erp_fehlt_seit`/`_zuletzt`, Ergebnis `erp_fehlt`, `mart.kostenstelle_ohne_erp`, Zustand `erp fehlt` im Warenstamm; der Einreihweg fragt sie nur je `FN_ERP_FEHLT_PROBE_TAGE` (7), ein Erfolg hebt die Markierung auf (`src/foodnotify/erp_fehlt.ts`). Dazu Rückfallgrund `ressource`: das Token-403 „does not support scope-limited tokens" gilt einzeln der Kostenstelle, erst drei in Folge sperren den Eintrag der Marke. C: die Bon-Summen-Abweichungen von 96 quittiert, der Lader meldet dieselbe Woche mit denselben Zahlen nicht wieder |
| `0165_rabattgrund_quittiert.sql` | **Bericht 92 kennt die Spalte „Rabattgrund“** (LINA, seit 27.11.2026): jeder Abruf meldete sie als unbekannt, 325 offene Abweichungen in drei Nächten. Quittiert; im Register ein **optionales** Feld (`optional` in `src/lina/betriebsberichte.ts` — bekannt, nicht Pflicht, damit alte Rohantworten nicht als „Spalte fehlt“ gelten). Bisher überall leer, nicht in core; der erste Wert wird einmal gemeldet. Im selben Zug: die Yext-Prüfung in `src/status.ts` warnt nicht mehr über verschwundene Einträge **geschlossener** Betriebe (W_09/W_10) |
| `0166_rezept_betrieb.sql` | **Rezepte je Betrieb aus FoodNotify** (Auftrag Eugene, 07.12.2026, Anlass Laura). `/api/pos/mapping/{connectionId}/link-targets` (`fn:betrieb_rezepte`, ein Aufruf je Marke und Nacht, Token mit Sitzung als Rückfall) führt je Rezept den **Eigentümer** (`restaurantId`) — geprüft an allen vier Marken: jede `recipeId` genau einmal. `core.rezept_betrieb` (Zustand, `fehlt_seit`), `core.rezept_betrieb_abruf`, Lader in SQL samt Neuaufbau, `mart.rezept_betrieb` (Betrieb über `core.kostenstelle.restaurant_id`, dazu Kassenartikel im eigenen und in anderen Betrieben), `mart.rezept_betrieb_stand` (Regel 10), drei Spalten an `mart.pos_artikel_rezept`, eine Prüfzeile. **Besitz ist nicht Verkauf** (Dresden verkauft Rezepte von Hannover) — Fallstrick `rezept_betrieb_besitz_nicht_verkauf`. Dazu der Katalog berichtigt: „je Marke, nicht je Betrieb" und „vorerst nur Wilma Wunder" (seit 20.11.2026 falsch) |
| `0167_nachtlauf_227.sql` | **Drei Befunde aus Nachtlauf 227** (08.12.2026, LINA-Spur nach „10 Fehler in Folge" abgebrochen). A: zehn Lesefehler desselben Kassenblatts (Wirtshaus am Brühl, geschlossen, Seite ohne Umsatztabelle; zwölf doppelt eingereihte Posten) — ein `ParseFehler` zählt nie als Fehler in Folge, andere Ladefehler nur beim ersten Auftreten, der laufende Monat wird nicht neu eingereiht, solange ein Posten offen ist, bei einem Betrieb in `manual.betrieb_schliessung` ist die Seite ohne Umsatztabelle „keine Daten", die Rohantwort der Kassenblatt-Seiten wird auch nach einem Ladefehler gesichert. B: **Bericht 96 führt seit dem Abruf vom 30.11.2026 den Nachlass je Bon** — `core.bon.rabatt_betrag`/`rabatt_name` (`NULL` = Abruf ohne Spalte, nicht „kein Nachlass"; aus raw nachgetragen), vier Spalten an `mart.bon_tag`, Fallstricke `bon_ohne_nachlass`/`bon_deutung` berichtigt, 219 Abweichungen quittiert. C: **Warenstamm mit Datenfehler bei FoodNotify** (HTTP 500 `NonUniqueResultException`, 10262) wie „No Erp Found": `core.kostenstelle.warenstamm_defekt_*`, Ergebnis `quelle_defekt`, Probe je `FN_WARENSTAMM_DEFEKT_PROBE_TAGE` (7), Zustand `quelle defekt` in `mart.warenstamm_stand` (`src/foodnotify/warenstamm_defekt.ts`) |
| `0168_belegarchiv_geschlossen.sql` | **Belegarchiv geschlossener Betriebe** (10.12.2026, Läufe 223–229 `teilweise`). Wirtshaus am Brühl (geschlossen) liess jede Nacht 23–33 Belegzählungen scheitern: LINA hat das Archiv geleert, die Ordnerseite führt kein `getFilesUrl` mehr. `OrdnerOhneDateiliste` (`src/ladenakte/token.ts`) wird `keine_daten` **nur** für Betriebe in `manual.betrieb_schliessung` — bei einem laufenden bleibt es ein Fehler. Neuer Zustand `geschlossen, archiv zu` in `mart.belegarchiv_zulauf` (abgegeben, oder jüngste Zählung `keine_daten`), aus der Prüfzeile „Zaehlung ueberfaellig“ ausgeklammert — sie stand dauerhaft auf 22, davon 14 Ordner des abgegebenen Lautenschlager |
| `0169_inventuren_je_marke.sql` | **Eine gesperrte Kostenstelle legt keine Marke mehr still** (22.12.2026). Seit 17.12. scheiterte `fn:inventuren` für ganz Enchilada mit 403, weil der Sammelaufruf eine fremde erpId führte (11805 „Layer-Chemie Testbetrieb“, bis dahin von FoodNotify übergangen) — und nichts meldete es, weil `mart.quelle_zulauf` je Quelle misst und die anderen Marken lieferten. `core.kostenstelle.inventur_gesperrt_seit`/`_zuletzt`, Diagnose und Ausklammern im Lauf (`src/foodnotify/inventur_zugriff.ts`, Probe je `FN_INVENTUR_SPERRE_PROBE_TAGE`, 7), **`mart.fn_zulauf_marke`** (Zulauf je Marke und Quelle, Prüfung „FoodNotify je Marke“ in der Nachtmeldung). Vier Schemaabweichungen quittiert |
| `0170_inventuren_vollstaendig.sql` | **Zulauf ist nicht Vollständigkeit** (22.12.2026). FoodNotify führte 423 Wilma-Inventuren, wir 406: der Nachtlauf holte nur Seite 1 (20 neueste), Folgeseiten je Seitenzahl nur einmal im Leben — an Monatsenden fiel der Rest durch. Dazu 16 mit altem Status und 43 mit alter Zählung (gleich viele Zeilen, andere Mengen). Jetzt: alle Seiten, wenn FoodNotify mehr meldet als wir halten, und wöchentlich; ein neues Änderungsdatum holt die Zählung neu. **`mart.inventur_vollstaendigkeit`** vergleicht FoodNotifys Gesamtzahl mit dem Bestand (Prüfung „Inventuren vollständig" in der Nachtmeldung) |
| `pruefung.sql` | Verifikation gegen den Bayreuth-Fall aus dem Excel (kein Migrationsschritt) |

Die Tabelle nennt die tragenden Migrationen, nicht jede einzelne. Der verbindliche Stand steht in `public.schema_migration`.

Migration hinzufügen: neue Datei `NNNN_name.sql`, aufsteigend. **Bereits angewendete Dateien nie ändern** — der Stand steht in `public.schema_migration`.

**Vor dem Anlegen `ls migrations/` — die Nummer muss frei sein.** Der Runner merkt sich Dateinamen, nicht Nummern: zwei Dateien mit derselben Nummer laufen beide, in alphabetischer Reihenfolge ihrer Namen. Das ist deterministisch, aber niemand sieht es der Nummer an. Am 26.07.2026 ist es passiert, als zwei Agenten parallel arbeiteten (`0009_kennzahlen_namen` und `0009_zugangssperre`) — nachträglich umbenennen hätte bedeutet, `public.schema_migration` in einer laufenden Datenbank von Hand zu korrigieren, also blieb es stehen.

Am 26.07.2026 sind die vorherigen zehn Dateien zu diesen sechs zusammengefasst worden, weil sich der Stand nur noch durch Nachspielen der Historie lesen ließ: `0005` korrigierte eine Aussage aus `0000`, `0007` einen Entwurfsfehler aus `0000`, `0009` einen aus `0003`. Die Begründungen sind dabei erhalten geblieben — sie stehen jetzt an der Stelle, die sie erklären.

### `metabase/` — Dashboards als Code

Die Dashboards werden nicht in der Oberfläche gepflegt, sondern hier definiert und per
`uebernehmen.ts` übertragen. Wer in Metabase klickt, verliert die Änderung beim nächsten
Durchlauf. Aufbau, Begründung und die Regeln für Diagrammtypen: `docs/dashboards.md`.

```
uebernehmen.ts     Karten und Dashboards anlegen — der vollständige Lauf
sichtbarkeit.ts    welche Tabellen Metabase zeigt (docs/metabase-sichtbarkeit.md)
auswahllisten.ts   Filterlisten von Hand abgleichen — läuft sonst als Nachlauf im Sync
karten-import.ts   die technische Seite: läuft der Import, woran hängt es
karten-vergleich.ts  Betrieb gegen Marke, Betrieb gegen Stadt — die kurze
                     Fassung auf ③ Betrieb, die lange auf ⑨ und ⑩
```

⚠️ **`uebernehmen.ts` ist kein Trockenlauf.** Mit `METABASE_USER`/`METABASE_PASSWORD` in der
Umgebung — so steht es in `.env` — meldet sich das Skript selbst an und schreibt **sofort**
gegen `METABASE_URL`, die Produktivinstanz. Kein Browser, keine Rückfrage. Ohne die beiden
Variablen fällt es auf den älteren Weg zurück (Server auf `:8899`, im Browser „Übernehmen"
klicken). Wer nur die Definitionen prüfen will: `bun test metabase/karten.test.ts` — der
fasst Metabase nicht an. Hergang in `docs/fehlerkatalog.md` (10.08.2026).

**Beschreibungen richten sich an Fachbereichs-Mitarbeitende, nicht an Techniker.** Keine
Tabellennamen, keine Excel-Zellbezüge, keine Begründung von Bauentscheidungen — die gehören
als Kommentar in die `karten-*.ts`. Was vor einem Fehlschluss schützt, bleibt. Ebenso wenig
gehören feste Messwerte hinein („am 26.07.2026 waren es 79 von 141"): sie veralten still.
Regel und Beispiele in `docs/dashboards.md`.

### `mcp/` — der Zugang aus Claude, ChatGPT und Copilot

Ein eigener Dienst mit eigener `package.json`, eigenem Dockerfile und eigener Datenbankrolle. Er liest `metabase/karten-*.ts` als Berichtsdefinition und `mcp.*` als semantischen Katalog; er haengt an **nichts**, was dem BI-Tool gehoert. Plan und Begruendung: `docs/plan-skybridge.md`, Einrichtung: `mcp/README.md`.

| Datei | Wofuer |
|---|---|
| `src/server.ts` | Die zehn Werkzeuge. **Zehn, nicht 285** — Clients kappen bei 40 bis 128, und die Antwortqualitaet sinkt ab etwa 50 |
| `src/pruefen.ts` | Die Pruefung vor dem Lauf. Feste Regeln im Code, fachliche aus `mcp.fallstrick` |
| `src/ast.ts` | Die Abfrage als Syntaxbaum (`libpg-query` — der Parser von PostgreSQL selbst, als WASM) |
| `src/berichte.ts` | Platzhalter des BI-Tools → `$1`. Optionale Bloecke `[[…]]` genau wie dort |
| `src/ausfuehren.ts` | Grenzen, Befund-Anhang, Protokoll. `gesperrtText()` — eine Sperre MUSS ihren Grund mitliefern |
| `src/spalten_info.ts` | Je Spalte Rolle, Einheit, Wertevielfalt, plus der Darstellungshinweis. **Der Server zeichnet nichts** — die Form waehlt das Modell (Entscheidung 13.09.2026, 6) |
| `src/anmeldung/` | Der eigene Autorisierungsserver: OAuth 2.1 mit PKCE, argon2id-Passwoerter, Dynamic Client Registration. **Eigene Datenbankrolle** `mcp_anmeldung` |
| `test/fallen.test.ts` | **Die zehn Fallenfragen** — die Regressionssicherung des Vorhabens |

**Zwei Regeln, die hier nicht verhandelbar sind:**

1. **Eine Regelart in `mcp.fallstrick` ohne Umsetzung in `src/pruefen.ts` laesst den Server nicht starten.** Eine Wache, die nicht wacht, ist schlimmer als keine — dieselbe Begruendung wie harte Regel 10. Ein **laufender** Server laedt den Katalog seit 19.10.2026 selbst nach (`src/katalog_nachladen.ts`, Fingerabdruck jede Minute) und uebernimmt einen solchen Katalog nicht: der alte bleibt, `/status` steht auf 503. Werkzeuge holen den Katalog ueber `aktuellerKatalog()`/`katalogFuer()` — nie eine Kopie aus dem Start halten.
1a. **Die Anmeldetabellen gehoeren `mcp_anmeldung`, nicht `mcp_leser`.** `mcp_leser` fuehrt Nutzereingaben als SQL aus; haette sie Zugriff, waere `SELECT privat_jwk FROM mcp.oauth_schluessel` eine gueltige Abfrage — und damit die Anmeldung umgangen. Wer eine Tabelle in `mcp` ergaenzt, entscheidet zuerst, welcher der beiden Rollen sie gehoert.
1b. **Das Zugriffsprotokoll und jede Nutzungszahl gehoeren ebenfalls `mcp_anmeldung`** (seit `0148`). Ein Nutzer sieht keine anderen Nutzer, auch nicht als Zahl — bis zum 06.11.2026 lief `SELECT anzeige, sql FROM mcp.zugriff` fuer jeden durch. Die Nutzung sehen nur Konten mit `mcp.nutzer.darf_nutzung` (Eugene, Daniel) ueber das Werkzeug `nutzung_auswerten`. Der Pruefer laesst in `mcp` nur den Katalog zu (`MCP_KATALOG`); eine neue `mcp`-Tabelle ist gesperrt, bis sie dort steht. **Rechte der Leserolle nie als Block aus einer alten Migration kopieren** — `0110` hat den Fehler genau so wiederholt; `mcp/test/nutzung.test.ts` faengt das jetzt ab.
2. **Jedes Werkzeug muss ohne seine Ansicht brauchbar sein.** In Copilot gibt es keine gerenderte Ansicht; das Ergebnis steht deshalb immer auch in `structuredContent`.

### `src/` — Importer

```
config.ts              Umgebungsvariablen, beim Start geprüft
db/pool.ts             node-postgres, Typumwandlungen, Transaktionen
db/migrate.ts          Migrations-Runner
lib/time.ts            Zeitumrechnung an der LINA-Grenze
lib/log.ts             strukturiertes Logging
lina/auth.ts           Anmeldung und Sessionpflege, Browserkennung
lina/client.ts         gedrosselter Client, Fehlerklassifikation
lina/endpunkte.ts      Berichtsregister — neue Berichte sind ein Eintrag
lina/schemas.ts        zod je Endpunkt, erkennt Strukturänderungen
lina/mock.ts           LINA-Attrappe für die Tests — bildet auch den
                       echten Anmeldeablauf nach, nicht einen bequemen
sync/worker.ts         die Schleife
sync/laden.ts          raw → core
sync/speicher.ts       Speicherwächter (0152): Platte und Datenbank am Laufende messen,
                       befund → /status-Prüfung speicher
transform/index.ts     reine Transformationsfunktionen
health.ts              /health und /status, hält den Container oben
status.ts              Statusbericht fürs Monitoring — seit 0127 mit der Lückenprüfung
standort/              Betriebsadresse aus dem LINA-Stammdatenblatt, Koordinate per
                       OpenStreetMap (0125) — läuft vor dem Wetter
tpapi/                 LINAs offizielle Schnittstelle (api.lina.de, ein Schlüssel je Betrieb):
                       Personal je Stunde, eigener Client und Takt, Nachlauf in Phase A (0149);
                       rohabzug.ts holt alles Lesende roh (0151); core_laden.ts baut core aus
                       raw — Journal, Bons, Personal je Tag, Prognose, Artikelstamm (0153, Phase A
                       für die Fenstertage, Phase C für den Bestand)
sync.ts / einreihen.ts Einstiegspunkte
```

**`sync.ts` hat seit dem 23.09.2026 drei Phasen** (vorher zwei, seit dem
24.08.2026). Phase A startet ~~die fünf separaten Dienste~~ **sechs** Dienste **nebeneinander**
— den Import (LINA und FoodNotify über den zweispurigen Worker) und die fünf
Nachläufe in `dienste` (`src/sync.ts`): Yext, Bounti, Wetter, Handpflege und
seit `0149` die TPAPI (Personal je Stunde, eigener Client, nicht die Spur des
Scrapers); die LINA-Spur zieht dabei **nur das Tagesgeschäft**
(`sync.warteschlange.nachladen = false`). Phase B rechnet danach seriell die
Ableitungen (Zuordnung, alle materialisierten Sichten, Zulaufprüfung) und
stempelt `sync.lauf.ableitungen_bis` — ab da zeigen die Dashboards den Vortag.
Phase C lädt danach die Historie nach (Konzern-Historie, Betriebsberichte außer
den laufenden Tages-/Wochenberichten), mit demselben Client, im selben Takt, bis
zum Rest des Tagesbudgets, und frischt nur die drei Sichten erneut auf, die aus
der Konzern-Historie lesen. Entscheidung Eugene: *erst Tagesgeschäft, dann
nachladen*. Faustregel von Eugene: *alle separaten Dienste parallelisieren*.
Die Ladenakte bekommt **keine** eigene Spur — sie ist derselbe Dienst wie die
LINA-Berichte, und eine zweite Spur wäre doppeltes Tempo gegen einen fremden
Zugang (Regel 3).

**Phase C hat seit `0151` eine zweite und seit `0153` eine dritte Spur.** Neben der
LINA-Spur läuft das TPAPI-Nachladen (`tpapiNachladen()`, eigener Client, eigenes Tempo,
Personal je Stunde über die Tiefe von `listdays` hinaus eingeschlossen) und daneben der
Lader raw → core (`tpapiCoreNachladen()`, `src/tpapi/core_laden.ts`): nur Datenbank, kein
Aufruf gegen LINA, neueste Tage zuerst, `TPAPI_CORE_JE_LAUF` (150.000), dieselbe Zeitgrenze
`NACHLADEN_BIS`. Die beiden anderen Schalter von `0153`: `TPAPI_CORE_MONATE` (24; Horizont für
Journal und Bons in `core`, 0 = alles) und `TPAPI_STUNDE_NACHLADEN` (1; Personal je Stunde im
Nachladen, 0 nimmt nur diesen Teil heraus). Er läuft **neben** der TPAPI-Spur, nicht dahinter — er lädt, was sie in
derselben Nacht bringt, und hinter 50.000 Aufrufen bekäme er keine Minute. Die Fenstertage
der letzten sieben Tage lädt `tpapiNachlauf()` schon in Phase A, damit sie vor Phase B in
`core` stehen. Nach ihm wird nichts aufgefrischt: keine materialisierte Sicht liest diese
Tabellen. Wer den Lauf mit `docker exec` startet, wartet entsprechend länger.

Die Grenze zwischen den Phasen ist die Bedingung, an der alles hängt: was eine
materialisierte Sicht liest, muss vor ihrem Refresh geschrieben sein — und das
Nachladen darf nicht vor die Ableitungen rutschen, sonst stehen die Dashboards
wieder bis zum Abend auf dem Vortag, ohne dass sich etwas meldet.
`src/sync/phasen.test.ts` prüft beides am Quelltext — und dass kein Dienst
herausfällt; mit `TEST_DATABASE_URL` auch das Verhalten gegen die Attrappe. Wer
dort etwas verschiebt, liest zuerst `docs/importer.md`, Abschnitt „Drei Phasen".
Was „Nachladen" ist, entscheidet der Einreihweg, nicht die Uhr und nicht die
Priorität.

---

## Befehle

```bash
# Der MCP-Zugang (mcp/, eigene package.json — dort `bun install` laufen lassen)
cd mcp && bun test          # nachgemessen 19.10.2026: 441 pass, 54 skip ohne Datenbank — Fallenfragen, Umgehungen aus dem Review, Anmeldeablauf, Spaltenprofil, Zugriffsprotokoll
cd mcp && bun run nutzer liste    # Nutzer verwalten (anlegen, stufe, passwort, sperren)
cd mcp && bun run start     # braucht MCP_DATABASE_URL, MCP_AUTH_DATABASE_URL und MCP_OEFFENTLICHE_URL (mit https://) — Vorlage mcp/.env.example, NICHT die des Importers
cd mcp && bun run katalog:abzug   # test/katalog.json neu aus der Datenbank ziehen
```

```bash
bun install
bun run migrate                              # Schema anwenden (idempotent)
bun test                                     # nachgemessen am 20.08.2026: 736 pass, 207 skip, 0 fail ohne TEST_DATABASE_URL
bun run sync                                 # nachfüllen UND abarbeiten
# Die vier Schalter braucht seit dem 14.08.2026 NIEMAND mehr — jeder hat eine
# Entsprechung im naechtlichen Lauf. Sie bleiben als Entscheidung ueber einen
# BESTIMMTEN Zeitraum und als Trockenlauf.
bun run einreihen --taeglich                 # nur nachfüllen (sync macht das selbst)
bun run einreihen --historie --von 2018-01-01 --bis 2026-07-24
bun run einreihen --foodnotify               # FoodNotify-Backfill starten
bun run einreihen --foodnotify-inventuren    # Inventur-Backfill starten (B1, lohnend fast nur bei Wilma Wunder)
bun run einreihen --rezepte --dry-run        # zählt, was rezepteNachfuellen() einreihen würde (0132), schreibt nichts
bun run rezepte-probe [--marke wilma_wunder] [--artikel 300203]
                                             # liest FoodNotify, nur GET: Form von Liste/Kopf/Zutaten/Meta
                                             # je Marke, ≤ 40 Aufrufe, Rohantworten nach belege/ — keine DB
                                             # (nur im Terminal des Nutzers)
bun run fn-probe [--marke x] [--max-anbindungen 3] [--max-kostenstellen 2] [--max-aufrufe 40] [--dry-run]
                 [--nur link-targets,warenstamm] [--anbindung 2052] [--erp 7984] [--seitengroessen]
                                             # misst vier offene Fragen der FoodNotify-Inventur (Kassenartikel→Rezept,
                                             # link-targets, Rezeptliste, Warenstamm/Verkäufe/Food Waste); nur GET auf
                                             # einer festen Erlaubtliste (die 14 GETs mit Wirkung gesperrt), ~16 Aufrufe
                                             # je Marke, Rohantworten + Zusammenfassung nach belege/fn-probe-<datum>-<HHMM>/ —
                                             # keine DB; --dry-run ohne Netz (nur im Terminal des Nutzers).
                                             # --nur wählt Fragen (bruecke, link-targets, rezeptliste, warenstamm,
                                             # verkaeufe, foodwaste); --anbindung/--erp setzen IDs fest (die Namen werden
                                             # trotzdem geholt und stehen in der Zusammenfassung); ohne feste IDs werden
                                             # Kostenstellen mit „test" im Namen übersprungen (19.11.2026); --seitengroessen
                                             # fragt den Warenstamm zusätzlich mit page_size=100 und 1000.
                                             # Zwei Fragen laufen NIE ohne --nur (19.11.2026): `--nur warenkorb` liest nur
                                             # die Warenkorb-LISTE (--warenkorb-liste all|active; der Detail-GET ist
                                             # GESPERRT, er schreibt — fehlerkatalog.md 19.11.2026) und `--nur
                                             # verkaeufe-tiefe --erps 7984,9444,10772` (höchstens drei, nie Test) holt je
                                             # Kostenstelle die jüngsten 1.000 Verkäufe, den ältesten und zwei Bons
bun run fn-token-probe [--marke x] [--max-aufrufe 16] [--dry-run]
                                             # was FoodNotifys Scope-Token (FN_API_TOKENS, nur api3) je Marke trägt: 14 Pfade
                                             # in Registerform, Sitzung nur für Benutzer-ID und Anbindung; höchstens 16 GET je
                                             # Marke (nur senkbar), Erlaubtliste je Host, Token/Passwort geschwärzt; Ergebnis
                                             # nach belege/fn-token-probe-<datum>-<HHMM>/zusammenfassung.md — keine DB
bun run fn-token-probe --vergleich [--marke x]
                                             # Sitzung gegen Token, dieselben Abrufe (Rezeptliste S. 1, Rezept Kopf/Zutaten/
                                             # Meta, Kassenartikel, Warenstamm) an den festen Zielen vom 19.11.2026; höchstens
                                             # 14 GET je Marke; nur Feldpfade, Zählungen, IDs → vergleich.md — keine DB
bun run rezepte-praxis --datenbank postgresql://localhost/<db> [--marke x] [--max-rezepte N]
                                             # echter Ladepfad NUR fuer FoodNotify-Rezepte gegen eine
                                             # LOKALE Datenbank (Abbruch sonst); liest FoodNotify, nur GET
bun run bestellansicht-probe                 # sieht der Importer-Zugang die FoodNotify-Bestellansicht (0135)?
                                             # drei GET, keine DB (nur im Terminal des Nutzers)
bun run health                               # Health-Endpunkt (Container-CMD)
bun run tpapi-probe [--tag 01.11.2026] [--laden <encId>]
                                             # LINAs offizielle API (TPAPI), zehn GET, keine DB; Schlüssel des
                                             # Betriebs (--laden, sonst der erste) aus LINA_API_SCHLUESSEL, an die
                                             # Server-IPv4 gebunden — NUR per docker exec
                                             # im Importer-Container (docs/lina-third-party-api.md)
bun run tpapi-formprobe [--tag 09.11.2026] [--laden <encId>]... [--alle] [--aus datei.json]
                                             # Formprobe der TPAPI (Stufe 2): je Feld von Journal, Bons und Artikelstamm
                                             # ein Profil, Alterstest, listdays je Schluessel (--alle). Nur GET, Erlaubtliste,
                                             # keine DB, keine Rohantwort, kein Schluessel in der Ausgabe — NUR per docker exec
                                             # im Importer-Container (Regel 7a, docs/lina-third-party-api.md). Noch nie gelaufen
bun run tpapi-schluessel [--anlegen [--nur <encId>]]
                                             # TPAPI-Schluessel je Betrieb anlegen und einsammeln — einer von ZWEI
                                             # schreibenden Laeufen gegen LINA (Regel 1, Ausnahme 07.11.2026); ohne
                                             # --anlegen nur Trockenlauf. Nur im Terminal des Nutzers (Regel 7a)
bun run tpapi-schluessel --sellpick [--loeschen [--nur <encId>]]
                                             # Schluessel des nicht mehr genutzten Anbieters Sell & Pick aus den
                                             # Ladenakten entfernen (Regel 1, zweite Ausnahme 13.11.2026, ENDGUELTIG);
                                             # ohne --loeschen nur auflisten. Nur im Terminal des Nutzers (Regel 7a)
bun run status-melden                        # Testnachricht mit dem Status in den kChat-Channel (braucht STATUS_WEBHOOK_URL)
curl localhost:3000/health                     # lebt der Container?
curl localhost:3000/status                     # muss jemand hinsehen? (503 = ja)
bun run typecheck
bun run lina-fragen                          # LESENDE Einzelmessungen gegen LINA, d1-d6
                                             # (nur im Terminal des Nutzers, Regel 7a)
bun run belege-vorschau                      # rechnet nur: welche Belegdateien ein Abzug zöge
bun run belege-herunterladen                 # zieht die PDFs und die eingebetteten E-Rechnungs-XML
                                             # nach ./belege (nur lokal, Regel 7a — der Server
                                             # startet das nicht und soll es nicht)
```

Für den Ende-zu-Ende-Test zusätzlich `TEST_DATABASE_URL` setzen — ohne die Variable wird er übersprungen.

---

## Betrieb

**Dokploy auf einem Hetzner-Server.** Postgres als *Managed Database* (die geplanten S3-Backups sind eingebaut, Ziel ist Bunny Storage — anderer Anbieter, andere Ausfalldomäne). Der Importer als *Application* aus dem GitHub-Repo mit Build-Typ **Dockerfile**, nicht Nixpacks.

Dokploys Schedule Jobs führen Kommandos per `docker exec` in einem **laufenden** Container aus; sie starten keinen neuen. Deshalb hält `health.ts` den Container oben, und der Job ruft `bun run sync` als eigenen Prozess auf. Jeder Lauf startet damit frisch, und man bekommt pro Lauf einen Log-Eintrag samt manueller Auslösung.

**Ein** Schedule Job:

```
täglich 03:00 UTC   bun run sync      (Sommer 05:00, Winter 04:00 Ortszeit)
```

> **Nachgemessen am 19.11.2026:** Der Job steht auf 03:00 UTC, nicht auf 05:02 — Dokploys Zeitplan kennt keine
> Sommerzeit. Seit der Zeitumstellung startet er um **04:00 Ortszeit**. `NACHLADEN_BIS` (Ortszeit) muss davor liegen,
> sonst wird der nächste Start übersprungen (am 19.11. passiert, `docs/fehlerkatalog.md`); seitdem 03:30.

> **Nachgemessen am 10.08.2026**, weil hier „stündlich" stand: `mart.sync_status` führt die
> Läufe 76 bis 80 an fünf aufeinanderfolgenden Tagen, jeweils um 05:02, `lauf_id` lückenlos.
> Bei stündlichem Lauf wären es rund 24 IDs je Tag. Wer das Intervall ändert, ändert damit
> auch die Yext-Fälligkeit (20 Stunden) — bei einem Lauf pro Tag greift sie faktisch immer.

**Kein Push auf `main`, solange ein Lauf aktiv ist.** Der Push löst den Deploy aus, und der
Containerwechsel beendet den per `docker exec` gestarteten Sync **ohne Signal** — am 14.09.2026
um 21:58 genau so passiert: Lauf 125 starb mitten in den Belegarchiv-Zählungen, 335 Posten
blieben offen, Phase B lief nicht, und `mart.sync_status` zeigte stundenlang einen Lauf, der
arbeitet. Vorher nachsehen: `SELECT lauf_id, status FROM sync.lauf ORDER BY lauf_id DESC LIMIT 1`
— steht dort `laeuft`, warten. Seit `0151` bleibt der Lauf, solange es TPAPI-Rückstand gibt, bis zur Obergrenze oder `NACHLADEN_BIS` (03:30, bis 19.11.2026 04:30) auf `laeuft` (die zweite Spur von Phase C) — das Warten dauert dann entsprechend länger. Wer so stirbt, wird vom nächsten Start als `abgebrochen`
geschlossen (`verwaisteLaeufeSchliessen()`, `docs/importer.md`).

`sync` füllt die Warteschlange zu Beginn jedes Laufs selbst (`src/sync/nachfuellen.ts`):
LINAs Nachzügler-Fenster, Jahresberichte, monatliche Momentaufnahmen und FoodNotifys
jeweils letzte Bestellseite je Kostenstelle.

Bis zum 02.08.2026 war das Nachfüllen ein zweiter Job. Fiel er aus, lief `sync`
munter weiter, meldete „ok" und tat nichts — LINA stand acht Tage still, während
der Importer fehlerfrei durchlief. **Ein Importer ohne Arbeit sieht genauso aus wie
einer, der fertig ist.** Ein Zeitplan, ein Ausfallpunkt.

**Seit dem 14.08.2026 braucht der Betrieb keinen einzigen Handbefehl mehr.** Bis
dahin stand hier, die Backfills (`--historie`, `--foodnotify`) blieben
ausdrücklich Handarbeit — sie stellten Zehntausende Posten ein, und das solle
eine Entscheidung sein. Das Argument war richtig und die Folgerung falsch:
**eine Entscheidung, die jemand jedes Mal neu treffen muss, wird irgendwann
nicht mehr getroffen, und ihr Ausfall sieht aus wie Ruhe.** An ihre Stelle tritt
eine Obergrenze je Nacht (`HISTORIE_JE_LAUF`, 2.000 von 10.500 Aufrufen); auf 0
gesetzt hört das Nachholen auf.

Ebenfalls im Nachtlauf, ohne Befehl: der Yext-Vollabgleich und der
Zuordnungsabgleich (monatlich), die Handpflege aus `pflege/` (bei jedem Lauf)
und die Feiertage/Schulferien (monatlich, `openholidaysapi.org`).

~~Der Sync läuft **tagsüber** (Fenster 7–23 Uhr, konfigurierbar).~~ Seit dem 25.07.2026 ohne Fenster (`FENSTER_*` 0–24, Begründung in `src/config.ts`), und seit dem 28.09.2026 lädt Phase C bis kurz vor den nächsten Start nach (`NACHLADEN_BIS`, seit 19.11.2026 03:30, `TAGESBUDGET` 15.000 — `docs/importer.md`). Die alte Begründung: Das ist Absicht: ein einzelner Client um drei Uhr früh ist im Log ein Ausreißer, dieselben Anfragen im Tagesverkehr von 141 Betrieben fallen nicht auf.

**Postgres nie ins Internet exponieren** — Postico über SSH-Tunnel.

---

## Wo man nachschaut, wenn etwas klemmt

Alles in Postico, keine Log-Wühlerei nötig:

```sql
SELECT * FROM mart.sync_status LIMIT 5;              -- letzte Läufe
SELECT * FROM mart.backfill_fortschritt;             -- Fortschritt je Endpunkt
SELECT * FROM mart.betrieb_ohne_lina_id;             -- Betriebe ohne Brücke zur BWA (Erwartung: leer)
SELECT * FROM mart.zugangssperre;                    -- ruht der Zugang? (Erwartung: leer)
SELECT * FROM sync.aufgabe ORDER BY aufgabe_id DESC LIMIT 50;
SELECT * FROM sync.schema_abweichung WHERE quittiert_am IS NULL;
SELECT * FROM sync.warteschlange WHERE letzter_fehler IS NOT NULL;
```

Bekommt jede Quelle noch Zulauf? (Regel 10 — seit 13.08.2026)

```sql
-- DIE EINE ABFRAGE, die alle darunter abdeckt (seit 0076). ERWARTUNG: nichts
-- ausser 'ok' und 'nicht erwartet'. Auf wird_noch_gefragt sehen: false heisst,
-- der Importer holt die Quelle gar nicht mehr ab — ein Baufehler.
SELECT * FROM mart.quelle_zulauf WHERE erwartet AND zustand <> 'ok';
-- Dasselbe je MARKE (seit 0169): die Zeile darueber bleibt ok, solange EINE Marke liefert. ERWARTUNG: leer.
SELECT * FROM mart.fn_zulauf_marke WHERE zustand <> 'ok';
-- Haben wir ALLE Inventuren, die FoodNotify fuehrt, und den letzten Stand der Zaehlung (seit 0170)? ERWARTUNG: leer.
SELECT * FROM mart.inventur_vollstaendigkeit WHERE zustand <> 'ok';
-- Belegarchiv: eine Zeile je Betrieb und Ordner, 1.834 insgesamt
SELECT zustand, count(*) FROM mart.belegarchiv_zulauf GROUP BY 1 ORDER BY 2 DESC;
SELECT * FROM mart.belegarchiv_zulauf WHERE zustand = 'abzug fehlt';
-- Nulltage: Artikelverkauf kennt Umsatz, Umsatzbericht steht null (seit 0100). ERWARTUNG:
-- nichts ausser 'im Fenster'; 'aufgegeben' heisst: dreimal nachgeholt, LINA sagt weiter null.
SELECT * FROM mart.umsatztag_luecke WHERE zustand <> 'im Fenster';
-- Lochtage: fast kein Betrieb meldet Umsatz, BEIDE Berichte leer (seit 0101). ERWARTUNG:
-- nichts ausser 'im Fenster'; 'aufgegeben' heisst: dreimal nachgeholt, LINA hat den Tag nicht.
SELECT * FROM mart.umsatz_lochtag WHERE zustand <> 'im Fenster';
-- Inventuren, deren Kopf mehr Positionen meldet als geladen sind (Erwartung: leer)
SELECT * FROM mart.inventur_abgeschnitten;
-- Warenstamm (seit 0157). ERWARTUNG: nur 'ok', 'ohne betrieb', 'marke nicht aktiv', 'kein zugriff', (seit 0164)
-- 'erp fehlt' — die Kostenstellen dazu in mart.kostenstelle_ohne_erp (steht dort ein laufender Betrieb: nachfragen) —
-- und (seit 0167) 'quelle defekt' (FoodNotify antwortet auf den Warenstamm mit HTTP 500 NonUniqueResultException;
-- woechentlich geprobt, Grund in core.kostenstelle.warenstamm_defekt_grund; 08.12.2026: 10262 Bar Enchilada Augsburg).
-- 'nie geladen', 'veraltet' (kein vollstaendiger Abzug in 36 h), 'unvollstaendig' und 'leer' sind Befunde.
SELECT zustand, count(*) FROM mart.warenstamm_stand GROUP BY 1;
-- Personal je Stunde (TPAPI, seit 0149). ERWARTUNG: 'ok', 'nicht lizenziert' (Zustand, kein
-- Fehler), 'operativ ohne Schluessel' (konstant, bis Daniel die Buchungen nachzieht) und
-- 'nicht operativ'. 'Schluessel ohne Zulauf', 'abgewiesen', 'gebremst' und (seit 0150)
-- 'Schluessel ohne Schichten' (laeuft, liefert aber keine Planung — 09.11.: Rosenheim, Bochum)
-- sind Befunde.
SELECT befund, count(*) FROM mart.tpapi_zugang GROUP BY 1;
-- Rueckstand des TPAPI-Backfills. ERWARTUNG: faellt jede Nacht um rund 2.000 und erreicht 0
-- (acht Naechte nach dem ersten Lauf). Bleibt die Zahl stehen, laeuft der Backfill nicht mehr.
SELECT count(*) FROM mart.personal_rueckstand;
-- TPAPI-Rohabzug (seit 0151): Rueckstand je Betrieb und Tagesendpunkt. ERWARTUNG: stockt = false
-- ueberall; tage_fehlend faellt von Nacht zu Nacht und erreicht 0 (rund zwei Wochen, Annahme).
-- stockt = es fehlt etwas UND seit 48 h kam kein Tag aus dem Nachladen: das Nachladen laeuft nicht.
SELECT betrieb, endpunkt, tage_fehlend, letzter_nachladen FROM mart.tpapi_rueckstand WHERE stockt;
-- Tage, die LINA nicht liefert (seit 0162): 'aufgegeben' heisst dreimal in drei Naechten HTTP 5xx —
-- ein Befund ueber LINA, kein Rueckstand des Importers.
SELECT betrieb, endpunkt, zustand, count(*) FROM mart.tpapi_fehltag GROUP BY 1, 2, 3 ORDER BY 1, 2;
SELECT endpunkt, sum(tage_fehlend) FROM mart.tpapi_rueckstand GROUP BY 1;
-- Zugang je Modul. ERWARTUNG: 'ok', 'nicht lizenziert' (Zustand, kein Fehler), 'operativ ohne
-- Schluessel' und 'nicht operativ'. 'Schluessel ohne Zulauf', 'abgewiesen', 'gebremst' sind Befunde.
SELECT modul, befund, count(*) FROM mart.tpapi_zugang_modul GROUP BY 1, 2 ORDER BY 1, 2;
-- LINAs Umsatzprognose als Vergleichsbasis (seit 0154). ERWARTUNG: befund 'liefert bis fensterende',
-- tage_mit_vorab waechst jede Nacht um eins. 'liefert kein heute' oder 'abzug leer': es gibt KEINE
-- Vorabprognose. Und, ab zwei Wochen nach dem Deploy: aendert LINA nachtraeglich? Erst nach Wochen
-- 'unveraendert' bei allen Betrieben gilt die nachgeladene Historie als Vergleichsbasis (Entscheidung).
SELECT befund, vorlauf_geliefert_tage, count(*), sum(tage_mit_vorab) FROM mart.umsatzprognose_horizont GROUP BY 1, 2;
SELECT befund, count(*), min(anteil_unveraendert_pct), max(groesster_abstand_tage) FROM mart.umsatzprognose_nachher_betrieb GROUP BY 1;
-- Reicht der Platz? (Speicherwaechter, seit 0152). ERWARTUNG: 'ok' oder 'beobachten'
-- (dann Hochskalieren einplanen, Datum in datum_warnschwelle). 'hochskalieren'/'dringend':
-- handeln, bis datum_voll. 'keine messung': seit 48 h nicht gemessen — laeuft der Nachtlauf?
-- 'falsche platte': die Datenbank liegt nicht mehr auf der gemessenen Platte (SPEICHER_PFAD).
SELECT befund, befund_text, frei_gb, frei_pct, verbrauch_prognose_gb_tag, datum_voll FROM mart.speicher_stand;
-- Kassenjournal, Bons, Personalkosten je Tag, Prognose, Artikelstamm: roh gesichert gegen in
-- core (seit 0153). ERWARTUNG: wartend und ladefehler gehen auf 0, ladefehler_endgueltig = 0,
-- wartend_ueber_48h = 0. ausserhalb_horizont ist KEIN Rueckstand, sondern die Entscheidung
-- TPAPI_CORE_MONATE (24) — nach bytes_ausserhalb_horizont richtet sich, ob der Horizont weiter wird.
SELECT endpunkt, roh_gesichert, in_core, ausserhalb_horizont, wartend, wartend_ueber_48h,
       ladefehler, ladefehler_endgueltig, auffaellig
  FROM mart.tpapi_core_stand ORDER BY endpunkt;
-- Einzelne Roehsaetze mit Ladefehler oder Auffaelligkeit (ERWARTUNG: leer; kein Inhalt, nur Feldnamen)
SELECT * FROM mart.tpapi_core_befund;
-- DIE Frage nach dem ersten echten Lauf: trifft die Deutung "was ist Umsatz im Journal"? (0153)
-- ERWARTUNG: umsatz_trifft_pct nahe 100 bei allen Betrieben, finanzwege_trifft_pct ebenso. Steht
-- stattdessen ein Kandidat (kandidat_*_pct) dort, ist mart.kassenjournal_zeilenart() zu aendern.
-- Bis dahin ist KEINE Umsatzzahl aus dem Journal belastbar. Immer nach monat filtern.
SELECT * FROM mart.kassenjournal_abgleich_monat WHERE monat = date_trunc('month', current_date - 30)::date;
-- Verweise auf den Kassenstamm (beides Annahmen): ERWARTUNG befund = 'nummer trifft', im_kassenstamm_pct nahe 100
SELECT befund, count(*) FROM mart.kassenjournal_finanzweg_stamm GROUP BY 1;
-- Rechte der Leserolle auf das Zugriffsprotokoll (seit 0148, repariert mit 0153). ERWARTUNG: leer.
-- Eine Zeile heisst: mcp_leser darf lesen, was nur Eugene und Daniel sehen duerfen; /status steht dann auf 503.
SELECT * FROM mart.mcp_rechte_pruefung;
-- Posten, die der Worker aufgegeben hat. 'endgueltig' heisst: der Lauf versucht
-- es nicht mehr, und das will jemand gelesen haben.
SELECT zustand, count(*) FROM mart.posten_aufgegeben GROUP BY 1;
-- Was uns die Quelle dauerhaft verweigert (403). ERWARTUNG: nur fremde
-- Kostenstellen. eigener_betrieb = true ist ein Rechteproblem, keine Grenze.
SELECT * FROM mart.posten_ohne_zugriff;
-- Einkauf: laufende Arbeit vs. echter Rueckstand vs. fehlender Zugriff
SELECT zustand, count(*) FROM mart.einkauf_ladestand GROUP BY 1;
-- Was fehlt, je Quelle, Betrieb und Monat (seit 0127). ERWARTUNG: nur BWA-Monate,
-- die die Buchhaltung noch nicht gebucht hat, und der Betriebsbericht-Rueckstand.
-- Jede Zeile unter Umsatz, Wetter oder Kalender ist ein Fehler.
SELECT quelle, pruefung, count(*) FROM mart.luecke_monat GROUP BY 1, 2;
```

**Nichts davon braucht einen Befehl — und seit dem 14.08.2026 gilt das ohne Ausnahme.**
Abgeschnittene Inventurzählungen und aufgegebene Posten repariert der nächtliche Lauf selbst
(`inventurpositionenNachziehen()`, `aufgegebeneWiederbeleben()`), fehlende Geschäftstage holt
`historieNachziehen()` nach, dauerhaft mit 403 abgelehnte Posten laufen von selbst aus
(`0075`), Yext gleicht sich monatlich voll ab (`0078`), und die handgepflegten Tabellen
kommen aus `pflege/` (`0079`).

Was ein Mensch noch entscheidet, ist keine Bedienung, sondern ein Urteil: die offenen
Betriebszuordnungen (`mart.betrieb_ohne_yext`, `mart.kostenstelle_ohne_betrieb`) und die
Noten in `pflege/om_einschaetzung.csv`.

Nach jedem größeren Backfill zuerst:

```sql
SELECT * FROM mart.pruefung_uebersicht;   -- rechnet LINAs Aggregate gegen unsere Artikeldaten nach
```

Seit dem 13.08.2026 stehen dort vier Zulaufprüfungen mit drin. **`auffaellig = 0` heißt nicht
„nichts zu tun", sondern „nichts Auffälliges gemessen"** — die Zeile „Belegarchiv: seit über
36 h nicht gezählt" ist die, die den Unterschied macht.

**`sync.aufgabe.status = 'keine_daten'` ist ein Normalzustand, kein Fehler.** LINA antwortet mit HTTP 500 und leerem Body, wenn ein Betrieb für einen Bericht keine Daten hat. Darauf darf nie ein Retry laufen.

Round Table erzeugen:

```sql
SELECT * FROM mart.round_table(DATE '2026-06-01');
SELECT * FROM mart.round_table(DATE '2026-06-01', 'lina_betrieb');
SELECT * FROM mart.round_table_vergleich(DATE '2026-06-01') WHERE weicht_ab;
```

Markenebene:

```sql
SELECT * FROM mart.konzept_schnitt(DATE '2026-06-01');
SELECT * FROM mart.round_table_marke(DATE '2026-06-01');
-- Arbeitsliste: wem fehlt noch die Marke?
SELECT * FROM mart.konzept_zuordnung WHERE hauptkonzept IS NULL;
```

Vergleichsgruppen — schwächelt der Betrieb oder alle:

```sql
-- gegen die eigene Marke (Median der operativen Betriebe, mit Rang)
SELECT * FROM mart.marke_vergleich WHERE betrieb = 'Enchilada Karlsruhe GmbH';
-- gegen die Nachbarbetriebe am selben Ort
SELECT * FROM mart.stadt_vergleich WHERE ort = 'Karlsruhe' AND bereich = 'umsatz';
-- Städte mit mehr als einem laufenden Betrieb
SELECT * FROM mart.stadt_schnitt_monat WHERE monat = DATE '2026-06-01';
-- Arbeitsliste: wem fehlt die Ortsangabe? (Erwartung: kein operativer dabei)
SELECT * FROM mart.nachbarschaft_fehlend WHERE status = 'operativ';
```

**Die Stadt steht NICHT in `core.betrieb.stadt`** — die Spalte ist bei allen 141 Betrieben
NULL und wird trotzdem durch ein Dutzend `mart`-Sichten durchgereicht. Wer danach gruppiert,
bekommt eine Gruppe mit allen Betrieben darin, ohne Fehlermeldung. Die gepflegte Stadt kommt
aus `manual.betrieb_standort` und ist über `mart.nachbarschaft` zu lesen.

**Der Betriebsname ist NICHT eindeutig.** In `getKennzahlen` liefert die Gruppe die Marke, das Kind nur die Stadt — fünf Betriebe heißen „Karlsruhe". Immer über `enc_id` joinen, nie über den Namen. Ob dahinter fünf Betriebe stehen (erwartet) oder ein Betrieb in fünf Marken, klärt: `SELECT anzahl_konzepte, count(*) FROM mart.konzept_zuordnung GROUP BY 1;` — Details am Kommentar von `core.betrieb_konzept` in `migrations/0002_stammdaten.sql`.

---

## Stand

| Phase | Status |
|---|---|
| 1 — Exploration | abgeschlossen |
| 2 — Datenmodell | abgeschlossen und freigegeben |
| 3 — Importer | gebaut, gegen LINA-Attrappe getestet, **noch nicht gegen das echte LINA gelaufen** |
| 4 — Metabase | offen |

Der erste Lauf gegen das echte LINA ist der nächste Schritt.

Ein erster Versuch scheiterte an der Anmeldung (`Login 200, Probe 302`). Der tatsächliche Ablauf ist inzwischen aus `/js/common/login.js` rekonstruiert und umgesetzt — POST auf `/common/index/dologin`, Passwort als MD5, dazu ein `secret` aus der Loginseite. Die Attrappe bildet ihn nach, `src/lina/auth.test.ts` deckt ihn ab.

**Für den nächsten Versuch:**

```bash
MAX_POSTEN_PRO_LAUF=1 bun run sync
```

Schlägt das fehl: **nicht wiederholen.** Die Fehlermeldung nennt die Prüfreihenfolge (Zugangsdaten → `LINA_SYSTEM` → `LINA_PASSWORD_HASH`). Was sonst noch offen ist, steht in `docs/offene-punkte.md`.
