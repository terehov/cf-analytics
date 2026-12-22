-- =====================================================================
-- 0170 — Haben wir alle Inventuren, die FoodNotify fuehrt? (22.12.2026)
--
-- ANLASS: FoodNotify meldete fuer Wilma Wunder 423 Inventuren, core.inventur
-- hielt 406. Die Liste kommt neueste zuerst, 20 je Seite; der Nachtlauf holte
-- Seite 1, und die Folgeseiten wurden je Seitenzahl nur EINMAL eingereiht
-- (Seite 2 zuletzt am 09.08.2026). An jedem Monatsende entstehen mehr als 20 an
-- einem Tag — was von Seite 1 verdraengt war, kam nie an. Aus demselben Grund
-- standen 16 weitere auf einem alten Status und 43 auf einer alten Zaehlung.
--
-- IM CODE: src/foodnotify/laden.ts (welche Seiten folgen), src/sync/
-- nachfuellen.ts (woechentliche volle Runde, veraltete Zaehlungen).
-- HIER: die Gegenprobe. Die Zahl stand in jeder Antwort, nur las sie niemand.
-- Die fehlenden Zeilen holt der naechste Lauf selbst, hier wird nichts nachgetragen.
-- =====================================================================

-- Aus 0123, nie benutzt: er suchte die Seitenzahl unter payload.payload.pagination,
-- diese Liste fuehrt sie unter payload.pagination. Die Abfrage dazu ist mit 0170 weg.
DROP INDEX IF EXISTS raw.api_antwort_fn_inventurseite_idx;

CREATE OR REPLACE VIEW mart.inventur_vollstaendigkeit AS
SELECT m.name AS marke,
       a.abgerufen_am AS zuletzt_gefragt,
       a.gemeldet,
       b.geladen,
       greatest(a.gemeldet - b.geladen, 0) AS fehlend,
       b.zaehlung_veraltet,
       CASE WHEN a.gemeldet IS NULL THEN 'nicht gefragt'
            WHEN a.gemeldet > b.geladen THEN 'unvollstaendig'
            WHEN b.zaehlung_veraltet > 0 THEN 'zaehlung veraltet'
            ELSE 'ok' END AS zustand
  FROM core.marke m
  -- 30 Tage: sonst liest die Suche je Marke jede Monatspartition samt Payload.
  LEFT JOIN LATERAL (
        SELECT s.abgerufen_am, s.parameter->>'erpIds' AS erp_ids,
               (s.payload->'pagination'->>'totalItems')::int AS gemeldet
          FROM raw.api_antwort s
         WHERE s.endpunkt = 'fn:inventuren'
           AND s.abgerufen_am >= now() - interval '30 days'
           AND (s.parameter->>'markeKey')::int = m.marke_key
           AND s.payload->'pagination'->>'totalItems' IS NOT NULL
         ORDER BY s.abgerufen_am DESC
         LIMIT 1) a ON true
  JOIN LATERAL (
        SELECT count(*)::int AS geladen,
               count(*) FILTER (WHERE i.geaendert_am > (
                   SELECT min(p.geladen_am) FROM core.inventurposition p
                    WHERE p.inventur_key = i.inventur_key))::int AS zaehlung_veraltet
          FROM core.inventur i
          JOIN core.kostenstelle k USING (kostenstelle_key)
         -- nur die Kostenstellen, nach denen dieser Abruf gefragt hat
         WHERE k.marke_key = m.marke_key
           AND k.erp_id::text = ANY (string_to_array(a.erp_ids, ','))) b ON true;

COMMENT ON VIEW mart.inventur_vollstaendigkeit IS
'Haben wir alle Inventuren, die FoodNotify je Marke fuehrt? (0170) gemeldet = Gesamtzahl aus der juengsten
Inventurliste, geladen = unser Bestand derselben Kostenstellen. ERWARTUNG nach dem Nachtlauf: zustand ueberall ok.
„unvollstaendig" = es fehlen welche; „zaehlung veraltet" = eine Inventur wurde nach unserem letzten Abruf der
Positionen noch geaendert; „nicht gefragt" = seit 30 Tagen keine Liste geholt. Waehrend eines laufenden Imports sind beide kurz normal. Grenze: loescht FoodNotify
eine Inventur, behalten wir sie, und sie kann eine fehlende verdecken — die woechentliche volle Runde liest
trotzdem alle Seiten.';


-- MCP-Katalog, Rechte und Gegenprobe (Pflicht seit 0110)
SELECT mcp.achsen_ableiten();

UPDATE mcp.sicht SET koernung = 'Marke, Stand des letzten Abrufs', thema = 'import', summen_erlaubt = false
 WHERE sicht = 'mart.inventur_vollstaendigkeit';

INSERT INTO mcp.kennzahl (sicht, spalte, regel, einheit, hinweis) VALUES
  ('mart.inventur_vollstaendigkeit', 'gemeldet', 'nicht_aggregieren', 'anzahl', 'Inventuren laut FoodNotify, auch Testlaeufe und abgebrochene.'),
  ('mart.inventur_vollstaendigkeit', 'geladen', 'nicht_aggregieren', 'anzahl', 'Inventuren in unserem Bestand, dieselben Kostenstellen.'),
  ('mart.inventur_vollstaendigkeit', 'fehlend', 'nicht_aggregieren', 'anzahl', 'gemeldet minus geladen, mindestens 0.'),
  ('mart.inventur_vollstaendigkeit', 'zaehlung_veraltet', 'nicht_aggregieren', 'anzahl', 'Inventuren, die nach unserem letzten Abruf der Positionen noch geaendert wurden.')
ON CONFLICT (sicht, spalte) DO UPDATE
   SET regel = excluded.regel, einheit = excluded.einheit, hinweis = excluded.hinweis;

SELECT count(*) FILTER (WHERE gesetzt) AS kommentare_ergaenzt FROM mcp.koernung_in_kommentare();
SELECT mcp.rechte_auffrischen();

DO $pruefen$
DECLARE v_rechte int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM mcp.sicht WHERE sicht = 'mart.inventur_vollstaendigkeit' AND koernung IS NOT NULL) THEN
        RAISE EXCEPTION '0170: mart.inventur_vollstaendigkeit steht nicht mit Koernung in mcp.sicht';
    END IF;
    SELECT count(*) INTO v_rechte FROM mart.mcp_rechte_pruefung;
    IF v_rechte > 0 THEN
        RAISE EXCEPTION '0170: mart.mcp_rechte_pruefung ist nicht leer (% Zeilen)', v_rechte;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_leser')
       AND NOT has_table_privilege('mcp_leser', 'mart.inventur_vollstaendigkeit', 'SELECT') THEN
        RAISE EXCEPTION '0170: mcp_leser darf mart.inventur_vollstaendigkeit nicht lesen';
    END IF;
END $pruefen$;
