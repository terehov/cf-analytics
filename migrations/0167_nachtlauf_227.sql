-- =====================================================================
-- 0167 — Drei Befunde aus Nachtlauf 227 (08.12.2026)
--
-- A. KASSENBLATT, WIRTSHAUS AM BRÜHL (LINA-ID 26, betrieb_key 49).
--    Lauf 227 brach die LINA-Spur nach „10 Fehler in Folge" ab, das
--    Nachladen lief nicht. Alle zehn waren derselbe Lesefehler
--    („Kassenblatt: keine Tabelle mit Nettoumsätze") an zwei Monaten eines
--    Betriebs, der seit 04.10.2026 geschlossen ist und dessen Seite „Die
--    letzten Tage" seit 03.12.2026 keine Umsatztabelle mehr zeigt. Zehn,
--    weil der Einreihweg für den laufenden Monat nur einen Posten DESSELBEN
--    Tages ausschloss, nicht einen offenen von gestern — es standen zwölf
--    offene Posten für November und Dezember an.
--    Im Code: ein offener Posten genügt (src/sync/nachfuellen.ts), ein
--    ParseFehler zählt nie als Fehler in Folge und jeder andere Ladefehler
--    nur beim ersten Auftreten (src/sync/worker.ts), die Rohantwort der beiden
--    Kassenblatt-Seiten wird auch nach einem Ladefehler gesichert
--    (src/sync/laden.ts), und bei einem Betrieb in manual.betrieb_schliessung
--    ist eine Seite ohne Umsatztabelle „keine Daten" (src/ladenakte/laden.ts).
--    Hier: die doppelten offenen Posten löschen, je Monat bleibt der jüngste.
--
-- B. BERICHT 96 FÜHRT DEN NACHLASS JE BON. Seit dem Abruf vom 30.11.2026
--    stehen im Rechnungsausgangsbuch zwei neue Spalten, „Rabatt" und
--    „Rabattgrund" — rückwirkend: auch Wochen ab 19.10.2026 kamen mit ihnen.
--    „Rabatt" ist „Betrag" oder „Betrag (Name)", z. B. „17,90 (100% Personal)";
--    in allen 288.238 Zeilen der Abrufe 30.11.–07.12.2026 auf dieses Muster,
--    19.375 davon mit Namen. „Rabattgrund" war überall leer. Das Schema
--    meldete beide Spalten bei jedem Abruf als unbekannt: 219 offene
--    Abweichungen.
--    Gemessen: Brutto ist NACH dem Nachlass (100 % Personal → Brutto 0), der
--    Betrag steht auch bei Gutschriften positiv.
--    Hier: core.bon.rabatt_betrag/rabatt_name, aus raw nachgetragen für die
--    Bons aus Abrufen mit der Spalte; NULL heißt „Abruf ohne Spalte", nicht
--    „kein Nachlass". mart.bon_tag bekommt vier Spalten am Ende. Die
--    MCP-Fallstricke zu 96 sagen nicht mehr, „Bons mit Aktion" sei nicht
--    beantwortbar. Die 219 Abweichungen werden quittiert.
--
-- C. WARENSTAMM BAR ENCHILADA AUGSBURG (erpId 10262). FoodNotify antwortet
--    seit mindestens 21.11.2026 jede Nacht mit HTTP 500
--    „NonUniqueResultException" — ein Datenfehler bei FoodNotify, kein
--    Ausfall. Jede Nacht ein neuer Posten, aufgegeben, wiederbelebt: am
--    08.12.2026 sechs „endgültige" und vier „wird erneut versucht" in der
--    Nachtmeldung. Jetzt wie „No Erp Found" (0164): Markierung an der
--    Kostenstelle, Ergebnis 'quelle_defekt', Probe je
--    FN_WARENSTAMM_DEFEKT_PROBE_TAGE (7), Zustand 'quelle defekt' in
--    mart.warenstamm_stand (src/foodnotify/warenstamm_defekt.ts).
-- =====================================================================


-- ---------------------------------------------------------------------
-- A. Doppelte offene Kassenblatt-Posten
-- ---------------------------------------------------------------------

WITH offen AS (
    SELECT posten_id,
           row_number() OVER (PARTITION BY parameter ORDER BY posten_id DESC) AS rang
      FROM sync.warteschlange
     WHERE endpunkt = 'la:tagesumsatz' AND erledigt_am IS NULL
)
DELETE FROM sync.warteschlange w
 USING offen o
 WHERE w.posten_id = o.posten_id AND o.rang > 1;


-- ---------------------------------------------------------------------
-- B1. core.bon: Nachlass je Bon
-- ---------------------------------------------------------------------

ALTER TABLE core.bon ADD COLUMN IF NOT EXISTS rabatt_betrag numeric(12, 2);
ALTER TABLE core.bon ADD COLUMN IF NOT EXISTS rabatt_name   text;

COMMENT ON COLUMN core.bon.rabatt_betrag IS
'Nachlass auf dem Bon in EUR, aus der Spalte „Rabatt" von 96 (seit dem Abruf vom 30.11.2026, rueckwirkend
fuer jeden Geschaeftstag; 0167). 0 = kein Nachlass. NULL = der Bon stammt aus einem Abruf OHNE die Spalte
— unbekannt, nicht null. Positiv, auch bei Gutschriften. brutto ist bereits NACH dem Nachlass.';
COMMENT ON COLUMN core.bon.rabatt_name IS
'Der Klammertext der Spalte „Rabatt" (0167): Aktion oder Grund, z. B. „100% Personal", „NeoTaste", „Bruch",
mehrere mit Komma („50% Personal, 100% Personal"). Freitext der Kasse, nicht normiert — dieselbe Aktion
steht in mehreren Schreibweisen („NeoTaste", „Neo Taste"). NULL ohne Klammer. Kommt auch mit Betrag 0 vor.';

-- Nachtragen aus raw, wie 0161: die Zeile ueber Betrieb, Geschaeftstag und
-- laufnummer (n-te Zeile mit gueltigem Datum je Tag, bons()) finden — das ist
-- der Primaerschluessel; core.bon hat keinen Index auf raw_id. raw_id und
-- Rechnungsnummer muessen zusaetzlich stimmen (ein spaeterer Abruf derselben
-- Woche hat die Zeile ersetzt, dann gilt seine).
CREATE TEMP TABLE bon_rabatt_roh ON COMMIT DROP AS
WITH betroffen AS (
    SELECT r.id AS raw_id, b.betrieb_key
      FROM raw.api_antwort r
      JOIN core.betrieb b ON b.enc_id = r.betrieb_enc_id
     WHERE r.endpunkt = 'getReport:96'
       AND r.abgerufen_am >= DATE '2026-11-29'
       AND r.ladefehler IS NULL
       AND jsonb_path_exists(r.payload, '$.tableHead[*][*] ? (@.field == "Rabatt")')
),
zeilen AS (
    SELECT r.id AS raw_id, x.betrieb_key, blk.ord AS block, z.key::int AS nr, z.value AS zeile
      FROM betroffen x
      JOIN raw.api_antwort r ON r.id = x.raw_id
     CROSS JOIN LATERAL jsonb_array_elements(
             CASE WHEN jsonb_typeof(r.payload -> 'table') = 'array' THEN r.payload -> 'table'
                  ELSE '[]'::jsonb END) WITH ORDINALITY AS blk(b, ord)
     CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(blk.b) = 'object' THEN blk.b ELSE '{}'::jsonb END) AS z
     WHERE z.key ~ '^\d+$'
),
werte AS (
    SELECT raw_id, betrieb_key, block, nr,
           CASE WHEN jsonb_typeof(zeile -> 'Datum') = 'object' THEN zeile -> 'Datum' ->> 'value'
                ELSE zeile ->> 'Datum' END AS datum_roh,
           CASE WHEN jsonb_typeof(zeile -> 'Rechnungsnummer') = 'object' THEN zeile -> 'Rechnungsnummer' ->> 'value'
                ELSE zeile ->> 'Rechnungsnummer' END AS nummer_roh,
           btrim(CASE WHEN jsonb_typeof(zeile -> 'Rabatt') = 'object' THEN zeile -> 'Rabatt' ->> 'value'
                      ELSE zeile ->> 'Rabatt' END) AS rabatt_roh
      FROM zeilen
),
gelesen AS (
    SELECT raw_id, betrieb_key, block, nr,
           CASE WHEN datum_roh ~ '^\d+(\.\d+)?$' AND datum_roh::numeric > 0
                THEN (to_timestamp(datum_roh::numeric) AT TIME ZONE core.geschaefts_zeitzone())::date END AS tag,
           CASE WHEN nummer_roh ~ '^-?\d+$' THEN nummer_roh::bigint END AS rechnungsnummer,
           -- rabattLesen() in src/transform/betriebsbericht.ts
           regexp_match(rabatt_roh, '^(-?[0-9.]+,[0-9]{2})(?:\s+\((.*)\))?$') AS m
      FROM werte
)
SELECT raw_id, betrieb_key, tag, rechnungsnummer,
       replace(replace(m[1], '.', ''), ',', '.')::numeric AS betrag,
       nullif(btrim(m[2]), '')                             AS name,
       row_number() OVER (PARTITION BY raw_id, tag ORDER BY block, nr) AS laufnummer
  FROM gelesen
 WHERE tag IS NOT NULL;

ANALYZE bon_rabatt_roh;

CREATE TEMP TABLE bon_rabatt_ergebnis (nachgetragen bigint, offen bigint) ON COMMIT DROP;

WITH upd AS (
    UPDATE core.bon b
       SET rabatt_betrag = r.betrag, rabatt_name = r.name
      FROM bon_rabatt_roh r
     WHERE b.geschaeftstag = r.tag
       AND b.betrieb_key = r.betrieb_key
       AND b.laufnummer = r.laufnummer
       AND b.raw_id = r.raw_id
       AND b.rechnungsnummer IS NOT DISTINCT FROM r.rechnungsnummer
       AND r.betrag IS NOT NULL
    RETURNING 1
)
INSERT INTO bon_rabatt_ergebnis SELECT count(*), NULL FROM upd;

-- Offen: Bons, deren aktuelle Rohantwort die Spalte hat, und die trotzdem
-- keinen Betrag bekamen.
UPDATE bon_rabatt_ergebnis SET offen = (
    SELECT count(*)
      FROM core.bon b
      JOIN (SELECT DISTINCT raw_id, betrieb_key, tag FROM bon_rabatt_roh) r
        ON b.geschaeftstag = r.tag AND b.betrieb_key = r.betrieb_key AND b.raw_id = r.raw_id
     WHERE b.rabatt_betrag IS NULL);

DO $pruefen_b$
DECLARE
    v_ok   bigint;
    v_rest bigint;
BEGIN
    SELECT nachgetragen, offen INTO v_ok, v_rest FROM bon_rabatt_ergebnis;
    RAISE NOTICE '0167: Nachlass an % Bons nachgetragen, % aus Abrufen mit der Spalte bleiben NULL', v_ok, v_rest;
    IF v_rest > 0.01 * greatest(v_ok + v_rest, 1) THEN
        RAISE EXCEPTION '0167: % von % Bons ohne Nachlass trotz Spalte — die Nachrechnung der Zeilen stimmt nicht',
            v_rest, v_ok + v_rest;
    END IF;
END $pruefen_b$;


-- ---------------------------------------------------------------------
-- B2. mart.bon_tag: vier Spalten am Ende
--
-- Unveraendert aus 0117 bis auf vier Aggregate in t und vier Spalten
-- hinter operativ (CREATE OR REPLACE kann nur anhaengen).
-- ---------------------------------------------------------------------

CREATE OR REPLACE VIEW mart.bon_tag AS
WITH t AS (
    SELECT o.geschaeftstag, o.betrieb_key,
           count(*) FILTER (WHERE o.art = 'Rechnung')                AS bons,
           count(*) FILTER (WHERE o.art = 'Stornierte Rechnung')     AS stornierte_bons,
           count(*) FILTER (WHERE o.art = 'Gutschrift')              AS gutschriften,
           sum(o.brutto)                                             AS umsatz_brutto,
           sum(o.brutto) FILTER (WHERE o.art = 'Rechnung')           AS bons_brutto,
           sum(o.brutto) FILTER (WHERE o.art = 'Gutschrift')         AS gutschriften_brutto,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY o.brutto)
             FILTER (WHERE o.art = 'Rechnung')                       AS bon_median,
           sum(o.anzahl_artikel) FILTER (WHERE o.art = 'Rechnung')   AS artikel,
           count(*) FILTER (WHERE o.art = 'Rechnung' AND cardinality(o.finanzwege) > 1
                              AND NOT (o.finanzwege <@ ARRAY['Trinkgeld', 'Tischübergabe',
                                                             'Tischübernahme', 'Rückgeld']))
                                                                     AS bons_geteilt_bezahlt,
           count(*) FILTER (WHERE o.art = 'Rechnung' AND o.debitor IS NOT NULL) AS debitor_bons,
           count(*) FILTER (WHERE o.art = 'Rechnung' AND o.rabatt_betrag IS NOT NULL) AS bons_mit_rabattangabe,
           count(*) FILTER (WHERE o.art = 'Rechnung'
                              AND (o.rabatt_betrag > 0 OR o.rabatt_name IS NOT NULL)) AS bons_mit_nachlass,
           sum(o.rabatt_betrag) FILTER (WHERE o.art = 'Rechnung')    AS nachlass_brutto,
           sum(o.brutto) FILTER (WHERE o.art = 'Rechnung'
                                   AND (o.rabatt_betrag > 0 OR o.rabatt_name IS NOT NULL)) AS bons_mit_nachlass_brutto
      FROM core.bon o
     GROUP BY o.geschaeftstag, o.betrieb_key
)
SELECT t.geschaeftstag,
       date_trunc('month', t.geschaeftstag::timestamp)::date AS monat,
       t.betrieb_key,
       b.enc_id,
       b.name                                              AS betrieb,
       bs.konzept                                          AS marke,
       t.bons::int                                         AS bons,
       t.stornierte_bons::int                              AS stornierte_bons,
       t.gutschriften::int                                 AS gutschriften,
       t.umsatz_brutto,
       t.bons_brutto,
       t.gutschriften_brutto,
       round(t.bons_brutto / nullif(t.bons, 0), 2)         AS bon_durchschnitt,
       round(t.bon_median::numeric, 2)                     AS bon_median,
       t.artikel,
       t.bons_geteilt_bezahlt::int                         AS bons_geteilt_bezahlt,
       t.debitor_bons::int                                 AS debitor_bons,
       round(100.0 * t.gutschriften / nullif(t.bons + t.stornierte_bons, 0), 2) AS gutschriftenquote_pct,
       (bs.status = 'operativ')                            AS operativ,
       t.bons_mit_rabattangabe::int                        AS bons_mit_rabattangabe,
       CASE WHEN t.bons_mit_rabattangabe > 0 THEN t.bons_mit_nachlass::int END AS bons_mit_nachlass,
       CASE WHEN t.bons_mit_rabattangabe > 0 THEN t.nachlass_brutto END        AS nachlass_brutto,
       CASE WHEN t.bons_mit_rabattangabe > 0 THEN t.bons_mit_nachlass_brutto END AS bons_mit_nachlass_brutto
  FROM t
  JOIN core.betrieb b              ON b.betrieb_key  = t.betrieb_key
  LEFT JOIN mart.betrieb_status bs ON bs.betrieb_key = t.betrieb_key;

COMMENT ON VIEW mart.bon_tag IS
'Koernung: Betrieb × Tag, aus dem Rechnungsausgangsbuch (96, eine Zeile je Bon in core.bon) — F9.

bons zaehlt die gueltigen Rechnungen. Eine stornierte Rechnung und ihre Gutschrift heben sich auf
(15.08.2026 Duesseldorf: 13 und 13, +1.230,50 und -1.230,50 EUR); umsatz_brutto ist die Summe
ALLER Bons des Tages und trifft LINAs balanceSumBrutto. bon_durchschnitt = bons_brutto / bons,
bon_median der Median der Rechnungen — beide nicht ueber Tage mitteln, sondern aus den Summen
neu rechnen. gutschriftenquote_pct: Gutschriften je 100 ausgestellte Rechnungen (Prozentzahl).
bons_geteilt_bezahlt: Rechnungen mit mehr als einer Zahlart (Trinkgeld, Rueckgeld und die
Tischuebergabe zaehlen dabei nicht als Zahlart).

NACHLASS JE BON (0167): 96 fuehrt seit dem Abruf vom 30.11.2026 die Spalte „Rabatt". Nur Bons aus
solchen Abrufen tragen die Angabe — bons_mit_rabattangabe zaehlt sie. Ist sie 0, sind
bons_mit_nachlass, nachlass_brutto und bons_mit_nachlass_brutto LEER (unbekannt), nicht null.
Liegt bons_mit_rabattangabe unter bons, ist der Tag nur teilweise bekannt — nicht als vollstaendig
lesen. nachlass_brutto ist der gewaehrte Nachlass in EUR; bons_brutto ist schon NACH dem Nachlass.
Durchschnittsbon mit Nachlass = bons_mit_nachlass_brutto / bons_mit_nachlass. Je Aktion: core.bon.rabatt_name
(noch keine mart-Sicht).

WAS 96 NICHT KANN: keine Uhrzeit, keine Artikel und KEINE Nachlass-Finanzwege — in den Finanzwegen
eines Bons stehen nur Zahlarten (am 15.08.2026 zeigte 88 fuer Duesseldorf 32 Gluecksrad-Vorgaenge,
keiner der 519 Bons trug ihn als Finanzweg). Der Nachlass steht nur in den Spalten oben.
Zeitraum immer ueber geschaeftstag filtern — core.bon hat rund 30 Mio. Zeilen.';


-- ---------------------------------------------------------------------
-- B3. MCP-Fallstricke zu 96: „Bons mit Aktion" ist seit 30.11.2026 teilweise beantwortbar
-- ---------------------------------------------------------------------

UPDATE mcp.fallstrick
   SET hinweis =
       'Das Rechnungsausgangsbuch (96) fuehrt in den Finanzwegen eines Bons NUR Zahlarten — keine '
       'Nachlass- oder Hausbon-Wege (gemessen: 32 Gluecksrad-Vorgaenge in 88, null in 96). Eine solche '
       'Abfrage liefert null Zeilen und liest sich wie "kein Gluecksrad".',
       berichtigung =
       'Nachlaesse je Betrieb und Tag: mart.finanzweg_tag bzw. mart.nachlass_monat. Nachlass je Bon steht '
       'seit dem Abruf vom 30.11.2026 in mart.bon_tag (bons_mit_nachlass, nachlass_brutto, '
       'bons_mit_nachlass_brutto) — nur fuer Tage mit bons_mit_rabattangabe > 0; davor ist "Bons mit '
       'Aktion" aus 96 NICHT beantwortbar.',
       quelle = 'migrations/0167_nachtlauf_227.sql'
 WHERE schluessel = 'bon_ohne_nachlass';

UPDATE mcp.fallstrick
   SET hinweis =
       'Bons aus dem Rechnungsausgangsbuch (96): keine Uhrzeit (Wartezeiten, Stundenprofile gehen nicht), '
       'keine Artikel und keine Nachlass-Finanzwege. bon_durchschnitt und bon_median sind Tageswerte — ueber '
       'mehrere Tage aus sum(bons_brutto) / sum(bons) neu rechnen, nicht mitteln. Die Nachlass-Spalten '
       '(bons_mit_nachlass, nachlass_brutto, bons_mit_nachlass_brutto) sind erst ab dem Abruf vom 30.11.2026 '
       'gefuellt: nur Tage mit bons_mit_rabattangabe = bons sind vollstaendig, leer heisst unbekannt.',
       berichtigung =
       'Stundenprofile: mart.umsatz_zeitzone. Nachlaesse vor dem 30.11.2026 und je Aktion ueber alle Tage: '
       'mart.nachlass_monat.',
       quelle = 'migrations/0167_nachtlauf_227.sql'
 WHERE schluessel = 'bon_deutung';


-- ---------------------------------------------------------------------
-- B4. Die 219 Abweichungen von 96 quittieren (Rabatt + Rabattgrund)
-- ---------------------------------------------------------------------

UPDATE sync.schema_abweichung
   SET quittiert_am = now()
 WHERE quittiert_am IS NULL
   AND endpunkt = 'getReport:96'
   AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(tatsaechlich->'probleme') p
        WHERE p->>'problem' NOT IN ('unbekannte Spalte: Rabatt', 'unbekannte Spalte: Rabattgrund'))
   AND jsonb_array_length(tatsaechlich->'probleme') > 0;


-- ---------------------------------------------------------------------
-- C1. Warenstamm mit Datenfehler: Markierung, Ergebnis, Posten
-- ---------------------------------------------------------------------

ALTER TABLE core.kostenstelle ADD COLUMN IF NOT EXISTS warenstamm_defekt_seit    timestamptz;
ALTER TABLE core.kostenstelle ADD COLUMN IF NOT EXISTS warenstamm_defekt_zuletzt timestamptz;
ALTER TABLE core.kostenstelle ADD COLUMN IF NOT EXISTS warenstamm_defekt_grund   text;

COMMENT ON COLUMN core.kostenstelle.warenstamm_defekt_seit IS
'Erste Antwort HTTP 500 „NonUniqueResultException" auf fn:warenstamm nach dem letzten Erfolg (0167) — ein
Datenfehler bei FoodNotify, kein Ausfall. Der Warenstamm wird dann nur je FN_WARENSTAMM_DEFEKT_PROBE_TAGE
gefragt; ein Erfolg setzt die drei Spalten zurueck. Bestellungen der Kostenstelle laufen weiter.';
COMMENT ON COLUMN core.kostenstelle.warenstamm_defekt_zuletzt IS
'Letzte Antwort mit diesem Fehler (0167). Ab hier zaehlt die Frist bis zur naechsten Probe.';
COMMENT ON COLUMN core.kostenstelle.warenstamm_defekt_grund IS
'Die Fehlermeldung der letzten Antwort, gekuerzt (0167).';

ALTER TABLE sync.warteschlange DROP CONSTRAINT IF EXISTS warteschlange_ergebnis_check;
ALTER TABLE sync.warteschlange ADD CONSTRAINT warteschlange_ergebnis_check
    CHECK (ergebnis IN ('ok', 'keine_daten', 'aufgegeben', 'kein_zugriff',
                        'fenster_zu_gross', 'abgeschaltet', 'nicht_gefunden', 'ersatzweg',
                        'ladefehler', 'erp_fehlt', 'quelle_defekt'));

COMMENT ON CONSTRAINT warteschlange_ergebnis_check ON sync.warteschlange IS
'quelle_defekt (0167): die Quelle beantwortet die Frage jedes Mal mit demselben Datenfehler (fn:warenstamm,
HTTP 500 „NonUniqueResultException"). Beantwortet, nicht gescheitert: nicht wiederbelebt, nicht in
mart.posten_aufgegeben; zu sehen als Zustand ''quelle defekt'' in mart.warenstamm_stand.
erp_fehlt (0164): FoodNotify antwortet fuer die erpId mit „No Erp Found!" — die Kostenstelle hat keine
Warenwirtschaft mehr; zu sehen in mart.kostenstelle_ohne_erp. ersatzweg (0135): der Posten ist gescheitert,
aber seine Daten kamen ueber einen anderen Weg (fn:bestellpositionen → fn:bestellansicht).';

-- Nachtrag aus dem Protokoll: der erste solche Fehler nach dem letzten
-- Erfolg derselben erpId, 60 Tage zurueck.
WITH f AS (
    SELECT a.marke_key, (a.parameter->>'erpId')::int AS erp_id, a.beendet_am, a.status,
           a.http_status = 500 AND coalesce(a.fehler, '') LIKE '%NonUniqueResultException%' AS defekt,
           a.fehler
      FROM sync.aufgabe a
     WHERE a.endpunkt = 'fn:warenstamm'
       AND a.parameter->>'erpId' ~ '^[0-9]+$'
       AND a.beendet_am > now() - interval '60 days'
), ok AS (
    SELECT marke_key, erp_id, max(beendet_am) AS ok_am FROM f WHERE status = 'ok' GROUP BY 1, 2
), defekt AS (
    SELECT f.marke_key, f.erp_id, min(f.beendet_am) AS seit, max(f.beendet_am) AS zuletzt,
           left((array_agg(f.fehler ORDER BY f.beendet_am DESC))[1], 300) AS grund
      FROM f LEFT JOIN ok USING (marke_key, erp_id)
     WHERE f.defekt AND (ok.ok_am IS NULL OR f.beendet_am > ok.ok_am)
     GROUP BY 1, 2
)
UPDATE core.kostenstelle k
   SET warenstamm_defekt_seit = d.seit, warenstamm_defekt_zuletzt = d.zuletzt, warenstamm_defekt_grund = d.grund
  FROM defekt d
 WHERE k.marke_key = d.marke_key AND k.erp_id = d.erp_id;

-- Offene und aufgegebene Warenstamm-Posten dieser Kostenstellen schliessen,
-- nur wo der letzte Fehler genau das war.
UPDATE sync.warteschlange w
   SET ergebnis = 'quelle_defekt', erledigt_am = coalesce(w.erledigt_am, now()), in_arbeit_seit = NULL
  FROM core.kostenstelle k
 WHERE k.warenstamm_defekt_seit IS NOT NULL
   AND w.endpunkt = 'fn:warenstamm'
   AND w.marke_key = k.marke_key
   AND w.parameter->>'erpId' = k.erp_id::text
   AND w.letzter_fehler LIKE '%NonUniqueResultException%'
   AND (w.ergebnis = 'aufgegeben' OR w.erledigt_am IS NULL);


-- ---------------------------------------------------------------------
-- C2. mart.warenstamm_stand: Zustand 'quelle defekt'
--
-- Unveraendert aus 0164 bis auf ks.warenstamm_defekt_seit und die eine
-- WHEN-Zeile. Die Pruefzeile zaehlt nur nie geladen / unvollstaendig /
-- veraltet / leer — 'quelle defekt' faellt heraus, wie 'erp fehlt'.
-- ---------------------------------------------------------------------

CREATE OR REPLACE VIEW mart.warenstamm_stand AS
WITH aktiv AS (
    SELECT (merker.wert -> 'marken'::text) AS marken
      FROM sync.merker
     WHERE merker.schluessel = 'warenstamm_marken'::text
), ks AS (
    SELECT k_1.kostenstelle_key,
           k_1.marke_key,
           m.name AS marke,
           k_1.betrieb_key,
           b.name AS betrieb,
           k_1.kostenstelle_id,
           k_1.name AS kostenstelle,
           k_1.art AS kostenstelle_art,
           k_1.erp_id,
           k_1.erp_fehlt_seit,
           COALESCE((SELECT (a_1.marken ? m.schluessel) FROM aktiv a_1), false) AS marke_aktiv,
           k_1.warenstamm_defekt_seit
      FROM core.kostenstelle k_1
      JOIN core.marke m ON m.marke_key = k_1.marke_key
      LEFT JOIN core.betrieb b ON b.betrieb_key = k_1.betrieb_key
     WHERE k_1.erp_id IS NOT NULL
), zugriff AS (
    SELECT DISTINCT ON (w.marke_key, (w.parameter ->> 'erpId'::text)) w.marke_key,
           (w.parameter ->> 'erpId'::text) AS erp_id,
           w.ergebnis
      FROM sync.warteschlange w
     WHERE w.endpunkt = 'fn:warenstamm'::text AND w.erledigt_am IS NOT NULL
     ORDER BY w.marke_key, (w.parameter ->> 'erpId'::text), w.erledigt_am DESC
), produkte AS (
    SELECT ware_stand.kostenstelle_key,
           count(*) FILTER (WHERE ware_stand.fehlt_seit IS NULL) AS produkte,
           count(*) FILTER (WHERE ware_stand.fehlt_seit IS NOT NULL) AS nicht_mehr_geliefert,
           count(*) FILTER (WHERE ware_stand.fehlt_seit IS NULL AND COALESCE(ware_stand.listenpreis, 0::numeric) = 0::numeric) AS ohne_preis,
           count(*) FILTER (WHERE ware_stand.fehlt_seit IS NULL AND ware_stand.artikelnummer IS NULL AND ware_stand.rezept_fn_id IS NULL) AS ohne_artikelnummer,
           count(*) FILTER (WHERE ware_stand.fehlt_seit IS NULL AND ware_stand.rezept_fn_id IS NOT NULL) AS eigenproduktion,
           count(*) FILTER (WHERE ware_stand.fehlt_seit IS NULL AND ware_stand.katalogpreis > 0::numeric) AS mit_katalogpreis
      FROM core.ware_stand
     GROUP BY ware_stand.kostenstelle_key
), verlauf AS (
    SELECT listenpreis_beobachtung.kostenstelle_key,
           min(listenpreis_beobachtung.gueltig_ab) AS reihe_ab
      FROM core.listenpreis_beobachtung
     GROUP BY listenpreis_beobachtung.kostenstelle_key
), aenderung AS (
    SELECT a_1.kostenstelle_key,
           count(*) FILTER (WHERE a_1.preisart = 'listenpreis'::text) AS preisaenderungen_30_tage,
           count(*) FILTER (WHERE a_1.preisart = 'katalogpreis'::text) AS katalogaenderungen_30_tage
      FROM mart.listenpreis_aenderung a_1
     WHERE a_1.gueltig_ab >= (CURRENT_DATE - 30) AND a_1.vergleichbar
     GROUP BY a_1.kostenstelle_key
)
SELECT k.marke,
       k.marke_aktiv,
       k.betrieb_key,
       k.betrieb,
       k.kostenstelle_id,
       k.kostenstelle,
       k.kostenstelle_art,
       k.erp_id,
       CASE
           WHEN NOT k.marke_aktiv THEN 'marke nicht aktiv'::text
           WHEN z.ergebnis = 'kein_zugriff'::text THEN 'kein zugriff'::text
           WHEN k.erp_fehlt_seit IS NOT NULL THEN 'erp fehlt'::text
           WHEN k.warenstamm_defekt_seit IS NOT NULL THEN 'quelle defekt'::text
           WHEN ab.kostenstelle_key IS NULL THEN 'nie geladen'::text
           WHEN ab.befund IS NOT NULL THEN 'unvollstaendig'::text
           WHEN ab.vollstaendig_am IS NULL OR ab.vollstaendig_am < (now() - '36:00:00'::interval) THEN 'veraltet'::text
           WHEN COALESCE(p.produkte, 0::bigint) = 0 THEN 'leer'::text
           WHEN k.betrieb_key IS NULL THEN 'ohne betrieb'::text
           ELSE 'ok'::text
       END AS zustand,
       ab.letzter_abruf_am,
       ab.vollstaendig_am,
       ab.abzug_tag,
       ab.seiten_gesamt AS seiten,
       ab.produkte_gemeldet,
       COALESCE(p.produkte, 0::bigint)::integer AS produkte,
       COALESCE(p.nicht_mehr_geliefert, 0::bigint)::integer AS nicht_mehr_geliefert,
       COALESCE(p.ohne_preis, 0::bigint)::integer AS ohne_preis,
       COALESCE(p.ohne_artikelnummer, 0::bigint)::integer AS ohne_artikelnummer,
       COALESCE(p.eigenproduktion, 0::bigint)::integer AS eigenproduktion,
       COALESCE(p.mit_katalogpreis, 0::bigint)::integer AS mit_katalogpreis,
       v.reihe_ab,
       COALESCE(a.preisaenderungen_30_tage, 0::bigint)::integer AS preisaenderungen_30_tage,
       COALESCE(a.katalogaenderungen_30_tage, 0::bigint)::integer AS katalogaenderungen_30_tage,
       ab.befund
  FROM ks k
  LEFT JOIN core.ware_stand_abruf ab ON ab.kostenstelle_key = k.kostenstelle_key
  LEFT JOIN zugriff z ON z.marke_key = k.marke_key AND z.erp_id = k.erp_id::text
  LEFT JOIN produkte p ON p.kostenstelle_key = k.kostenstelle_key
  LEFT JOIN verlauf v ON v.kostenstelle_key = k.kostenstelle_key
  LEFT JOIN aenderung a ON a.kostenstelle_key = k.kostenstelle_key;

COMMENT ON VIEW mart.warenstamm_stand IS
'Je Kostenstelle mit Warenwirtschaft (erpId): kommt der Warenstamm an (0157, Regel 10)? zustand: ok / marke nicht
aktiv (nicht in WARENSTAMM_MARKEN) / kein zugriff (FoodNotify verweigert die Kostenstelle dauerhaft, 0075) /
erp fehlt (0164: FoodNotify kennt die Warenwirtschaft der Kostenstelle nicht mehr, „No Erp Found!" — siehe
mart.kostenstelle_ohne_erp) / quelle defekt (0167: FoodNotify antwortet auf den Warenstamm jedes Mal mit HTTP 500
„NonUniqueResultException", ein Datenfehler bei FoodNotify; gefragt wird nur noch woechentlich, Grund in
core.kostenstelle.warenstamm_defekt_grund — am 08.12.2026 Bar Enchilada Augsburg) / nie geladen / unvollstaendig
(eine Folgeseite meldete eine andere Gesamtzahl) / veraltet (letzter VOLLSTAENDIGER Abzug aelter als 36 h) / leer /
ohne betrieb (Kostenstelle keinem Betrieb zugeordnet — darunter die Testkostenstellen "AAA Testrestaurant",
"… TESTBETRIEB", die mit geladen werden). Dazu die Zahl der Produkte der letzten Antwort, ohne Preis, ohne
Artikelnummer, Eigenproduktion, und reihe_ab: ab diesem Tag gibt es fuer die Kostenstelle eine Preisreihe — davor nicht.';


-- ---------------------------------------------------------------------
-- D. MCP-Katalog (Pflicht seit 0129)
-- ---------------------------------------------------------------------

SELECT mcp.achsen_ableiten();

INSERT INTO mcp.kennzahl (sicht, spalte, regel, einheit, hinweis) VALUES
  ('mart.bon_tag', 'bons_mit_rabattangabe', 'summe', 'anzahl',
   'Rechnungen aus Abrufen mit der Spalte „Rabatt" (seit 30.11.2026). Liegt sie unter bons, ist der Nachlass des Tages nur teilweise bekannt.'),
  ('mart.bon_tag', 'bons_mit_nachlass', 'summe', 'anzahl',
   'Leer, wenn bons_mit_rabattangabe = 0 (unbekannt, nicht null). Nur Tage mit bons_mit_rabattangabe = bons sind vollstaendig.'),
  ('mart.bon_tag', 'nachlass_brutto', 'summe', 'euro',
   'Gewaehrter Nachlass in EUR; bons_brutto ist schon nach dem Nachlass. Leer heisst unbekannt.'),
  ('mart.bon_tag', 'bons_mit_nachlass_brutto', 'summe', 'euro',
   'Brutto der Rechnungen mit Nachlass. Durchschnittsbon mit Nachlass: sum(bons_mit_nachlass_brutto) / sum(bons_mit_nachlass).')
ON CONFLICT (sicht, spalte) DO UPDATE
   SET regel = EXCLUDED.regel, einheit = EXCLUDED.einheit, hinweis = EXCLUDED.hinweis;

SELECT count(*) FILTER (WHERE gesetzt) AS kommentare_ergaenzt
  FROM mcp.koernung_in_kommentare();

DO $pruefen$
DECLARE
    v_offen int;
    v_dopp  int;
    v_def   int;
BEGIN
    IF EXISTS (SELECT 1
                 FROM unnest(ARRAY['bon_tag', 'warenstamm_stand']) AS t(relname)
                 JOIN pg_class c ON c.relname = t.relname AND c.relnamespace = 'mart'::regnamespace
                WHERE coalesce(obj_description(c.oid, 'pg_class'), '') NOT LIKE '%Koernung:%') THEN
        RAISE EXCEPTION '0167: mart.bon_tag oder mart.warenstamm_stand traegt keinen Koernungsanhang im Kommentar';
    END IF;
    SELECT count(*) INTO v_dopp FROM (
        SELECT parameter FROM sync.warteschlange
         WHERE endpunkt = 'la:tagesumsatz' AND erledigt_am IS NULL
         GROUP BY parameter HAVING count(*) > 1) d;
    IF v_dopp > 0 THEN
        RAISE EXCEPTION '0167: % Kassenblatt-Monate haben noch mehr als einen offenen Posten', v_dopp;
    END IF;
    SELECT count(*) INTO v_offen
      FROM sync.warteschlange w
      JOIN core.kostenstelle k ON k.marke_key = w.marke_key AND w.parameter->>'erpId' = k.erp_id::text
     WHERE k.warenstamm_defekt_seit IS NOT NULL
       AND w.endpunkt = 'fn:warenstamm'
       AND w.letzter_fehler LIKE '%NonUniqueResultException%'
       AND (w.ergebnis = 'aufgegeben' OR w.erledigt_am IS NULL);
    IF v_offen > 0 THEN
        RAISE EXCEPTION '0167: % Warenstamm-Posten mit Datenfehler sind noch offen oder aufgegeben', v_offen;
    END IF;
    SELECT count(*) INTO v_def FROM core.kostenstelle WHERE warenstamm_defekt_seit IS NOT NULL;
    RAISE NOTICE '0167: % Kostenstellen mit defektem Warenstamm markiert', v_def;
END $pruefen$;


-- Rechte und die Gegenprobe als Leserolle (Pflicht seit 0110)

SELECT mcp.rechte_auffrischen();

DO $probe$
DECLARE
    v_abfrage text;
    v_liegen  text[] := '{}';
    v_rechte  int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_leser') THEN
        RAISE WARNING 'Rolle mcp_leser fehlt — die Gegenprobe zu 0167 ist uebersprungen';
        RETURN;
    END IF;

    SELECT count(*) INTO v_rechte FROM mart.mcp_rechte_pruefung;
    IF v_rechte > 0 THEN
        RAISE EXCEPTION '0167: mart.mcp_rechte_pruefung ist nicht leer (% Zeilen)', v_rechte;
    END IF;

    IF NOT pg_has_role(current_user, 'mcp_leser', 'MEMBER') THEN
        RAISE WARNING '% ist kein Mitglied von mcp_leser — die Gegenprobe zu 0167 ist '
                      'uebersprungen. Nachtraeglich pruefen: SELECT * FROM mart.sicht_defekt;',
                      current_user;
        RETURN;
    END IF;

    SET LOCAL ROLE mcp_leser;
    FOREACH v_abfrage IN ARRAY ARRAY[
        'SELECT bons_mit_rabattangabe, bons_mit_nachlass, nachlass_brutto FROM mart.bon_tag WHERE geschaeftstag = current_date - 3 LIMIT 1',
        'SELECT * FROM mart.warenstamm_stand LIMIT 1']
    LOOP
        BEGIN
            EXECUTE v_abfrage;
        EXCEPTION WHEN OTHERS THEN
            v_liegen := v_liegen || format('%s (%s: %s)', v_abfrage, SQLSTATE, SQLERRM);
        END;
    END LOOP;
    BEGIN
        EXECUTE 'SELECT * FROM mcp.zugriff LIMIT 1';
        v_liegen := v_liegen || 'mcp.zugriff ist fuer mcp_leser lesbar'::text;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RESET ROLE;

    IF array_length(v_liegen, 1) > 0 THEN
        RAISE EXCEPTION '0167 hat sein Ziel nicht erreicht — fuer mcp_leser: %',
            array_to_string(v_liegen, ' | ');
    END IF;
END $probe$;
