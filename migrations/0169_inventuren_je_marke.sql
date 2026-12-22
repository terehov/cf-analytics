-- =====================================================================
-- 0169 — Inventuren je Marke: eine gesperrte Kostenstelle legt keine Marke
--        mehr still (22.12.2026)
--
-- ANLASS: Seit Lauf 236 (17.12.2026) kam fuer Enchilada keine Inventur mehr an.
-- fn:inventuren fragt alle Kostenstellen einer Marke in EINEM Aufruf; eine der
-- 58, erpId 11805 „Layer-Chemie Testbetrieb", gehoert uns nicht. FoodNotify
-- ueberging sie bis dahin, seit dem 17.12. scheitert der ganze Aufruf mit
-- HTTP 403 „You do not have access to this ERP." Am 22.12.2026 einzeln
-- nachgemessen: 57 antworten mit 200, nur 11805 mit 403; ohne sie laeuft der
-- Sammelaufruf wieder.
-- GEMELDET HAT ES NICHTS: mart.quelle_zulauf misst je Quelle, und die anderen
-- drei Marken lieferten weiter — die Quelle stand sechs Naechte auf „ok".
--
-- IM CODE (src/foodnotify/inventur_zugriff.ts): bei 403 einzeln nachfragen, die
-- gesperrte markieren, denselben Posten ohne sie weiterlaufen lassen.
-- HIER: die Markierung, der offene Posten, mart.fn_zulauf_marke (Zulauf je
-- Marke UND Quelle), und die vier offenen Schemaabweichungen quittiert.
-- =====================================================================

ALTER TABLE core.kostenstelle ADD COLUMN IF NOT EXISTS inventur_gesperrt_seit    timestamptz;
ALTER TABLE core.kostenstelle ADD COLUMN IF NOT EXISTS inventur_gesperrt_zuletzt timestamptz;

COMMENT ON COLUMN core.kostenstelle.inventur_gesperrt_seit IS
'Seit wann FoodNotify die Inventuren dieser Kostenstelle mit HTTP 403 verweigert (0169). Sie fehlt dann im
Sammelaufruf ihrer Marke. NULL = nicht gesperrt. Sichtbar in mart.fn_zulauf_marke.';
COMMENT ON COLUMN core.kostenstelle.inventur_gesperrt_zuletzt IS
'Letzte Abweisung. Nach FN_INVENTUR_SPERRE_PROBE_TAGE (7) kommt die Kostenstelle wieder in den Sammelaufruf;
gelingt er, faellt die Markierung (0169).';

UPDATE core.kostenstelle k
   SET inventur_gesperrt_seit = TIMESTAMPTZ '2026-12-17 04:02+01', inventur_gesperrt_zuletzt = now()
  FROM core.marke m
 WHERE m.marke_key = k.marke_key AND m.schluessel = 'enchilada' AND k.erp_id = 11805
   AND k.inventur_gesperrt_seit IS NULL;

-- Der Posten vom 17.12. wartet noch mit 11805 in der Liste. Ohne sie sofort
-- faellig: der naechste Lauf holt Seite 1 und reiht die uebrigen Seiten ein.
UPDATE sync.warteschlange w
   SET parameter = w.parameter || jsonb_build_object('erpIds',
         array_to_string(array_remove(string_to_array(w.parameter->>'erpIds', ','), '11805'), ',')),
       gesperrt_seit = NULL, letzter_fehler = NULL, faellig_ab = now()
  FROM core.marke m
 WHERE m.marke_key = w.marke_key AND m.schluessel = 'enchilada'
   AND w.endpunkt = 'fn:inventuren' AND w.erledigt_am IS NULL
   AND '11805' = ANY(string_to_array(w.parameter->>'erpIds', ','));


CREATE OR REPLACE VIEW mart.fn_zulauf_marke AS
WITH v AS (
    SELECT a.marke_key, a.endpunkt, a.status, a.fehler, a.beendet_am,
           max(a.beendet_am) FILTER (WHERE a.status IN ('ok', 'keine_daten'))
             OVER (PARTITION BY a.marke_key, a.endpunkt) AS letzter_erfolg
      FROM sync.aufgabe a
     WHERE a.marke_key IS NOT NULL AND a.beendet_am >= now() - interval '14 days'
), j AS (
    SELECT marke_key, endpunkt, letzter_erfolg,
           max(beendet_am) AS letzter_versuch,
           count(*) FILTER (WHERE letzter_erfolg IS NULL OR beendet_am > letzter_erfolg) AS fehlversuche_seitdem,
           (array_agg(fehler ORDER BY beendet_am DESC)
              FILTER (WHERE fehler IS NOT NULL AND (letzter_erfolg IS NULL OR beendet_am > letzter_erfolg)))[1] AS letzter_fehler
      FROM v GROUP BY 1, 2, 3
), g AS (
    SELECT marke_key, string_agg(name || ' (' || erp_id || ')', ', ' ORDER BY name) AS kostenstellen
      FROM core.kostenstelle WHERE inventur_gesperrt_seit IS NOT NULL GROUP BY 1
)
SELECT m.name AS marke, j.endpunkt, q.bezeichnung AS quelle,
       j.letzter_erfolg, j.letzter_versuch, j.fehlversuche_seitdem, j.letzter_fehler,
       CASE WHEN j.fehlversuche_seitdem > 0
             AND (j.letzter_erfolg IS NULL OR j.letzter_erfolg < now() - interval '36 hours')
            THEN 'ohne zulauf' ELSE 'ok' END AS zustand,
       CASE WHEN j.endpunkt = 'fn:inventuren' THEN g.kostenstellen END AS kostenstellen_ohne_zugriff
  FROM j
  JOIN core.marke m USING (marke_key)
  JOIN sync.quelle q ON q.endpunkt = j.endpunkt AND q.erwartet
  LEFT JOIN g USING (marke_key);

COMMENT ON VIEW mart.fn_zulauf_marke IS
'Bekommt jede FoodNotify-Quelle je MARKE noch Zulauf? (0169) mart.quelle_zulauf misst je Quelle ueber alle
Marken und blieb „ok", waehrend Enchilada ab 17.12.2026 keine Inventuren mehr bekam. ERWARTUNG: zustand
ueberall ok. „ohne zulauf" = seit ueber 36 Stunden kein gelungener Abruf UND seither mindestens ein
gescheiterter; ein Endpunkt, der nur nichts zu tun hatte, zaehlt nicht. Fenster 14 Tage: letzter_erfolg NULL
heisst, laenger als 14 Tage kein Erfolg. kostenstellen_ohne_zugriff nennt bei fn:inventuren, wen FoodNotify
verweigert — bei einer fremden Kostenstelle ein Zustand, bei einem eigenen Betrieb ein Rechteproblem.';


-- Die vier offenen Abweichungen, am 22.12.2026 einzeln geprueft: dreimal
-- Bestellung 699298 (Kueche Bochum, 74,12 EUR, FoodNotify liefert sie ohne
-- Positionen; meldet sich kuenftig nur einmal), einmal Bericht 96 Wilma Wunder
-- Viernheim: am 04.12. fehlt ein Bon ueber 60 EUR, der Tagesumsatz stimmt.
UPDATE sync.schema_abweichung
   SET quittiert_am = now()
 WHERE quittiert_am IS NULL
   AND ((endpunkt = 'fn:bestellpositionen' AND tatsaechlich::text LIKE '%699298%')
     OR (endpunkt = 'getReport:96' AND tatsaechlich->>'betrieb_key' = '137'
         AND tatsaechlich->>'von' = '2026-11-30'));


-- MCP-Katalog, Rechte und Gegenprobe (Pflicht seit 0110)
SELECT mcp.achsen_ableiten();

UPDATE mcp.sicht SET koernung = 'Marke × FoodNotify-Quelle, Stand der letzten 14 Tage', thema = 'import', summen_erlaubt = false
 WHERE sicht = 'mart.fn_zulauf_marke';

INSERT INTO mcp.kennzahl (sicht, spalte, regel, einheit, hinweis) VALUES
  ('mart.fn_zulauf_marke', 'fehlversuche_seitdem', 'nicht_aggregieren', 'anzahl',
   'Gescheiterte Abrufe seit dem letzten Erfolg dieser Quelle bei dieser Marke. Einzelne sind normal; entscheidend ist zustand.')
ON CONFLICT (sicht, spalte) DO UPDATE
   SET regel = excluded.regel, einheit = excluded.einheit, hinweis = excluded.hinweis;

SELECT count(*) FILTER (WHERE gesetzt) AS kommentare_ergaenzt FROM mcp.koernung_in_kommentare();
SELECT mcp.rechte_auffrischen();

DO $pruefen$
DECLARE v_rechte int;
BEGIN
    IF EXISTS (SELECT 1 FROM sync.warteschlange w JOIN core.marke m USING (marke_key)
                WHERE m.schluessel = 'enchilada' AND w.endpunkt = 'fn:inventuren' AND w.erledigt_am IS NULL
                  AND '11805' = ANY(string_to_array(w.parameter->>'erpIds', ','))) THEN
        RAISE EXCEPTION '0169: ein offener Inventurposten fuehrt 11805 noch';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM mcp.sicht WHERE sicht = 'mart.fn_zulauf_marke' AND koernung IS NOT NULL) THEN
        RAISE EXCEPTION '0169: mart.fn_zulauf_marke steht nicht mit Koernung in mcp.sicht';
    END IF;
    SELECT count(*) INTO v_rechte FROM mart.mcp_rechte_pruefung;
    IF v_rechte > 0 THEN
        RAISE EXCEPTION '0169: mart.mcp_rechte_pruefung ist nicht leer (% Zeilen)', v_rechte;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_leser')
       AND NOT has_table_privilege('mcp_leser', 'mart.fn_zulauf_marke', 'SELECT') THEN
        RAISE EXCEPTION '0169: mcp_leser darf mart.fn_zulauf_marke nicht lesen';
    END IF;
END $pruefen$;
