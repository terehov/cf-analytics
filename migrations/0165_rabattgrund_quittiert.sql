-- =====================================================================
-- 0165 — Bericht 92: die neue Spalte „Rabattgrund" quittieren
--
-- LINA führt im Rabattbericht (92) seit dem 27.11.2026 eine Spalte
-- „Rabattgrund" (erster Abruf mit ihr 04:00, Lauf 215). Das Schema meldete
-- sie bei JEDEM Abruf als unbekannte Spalte — 325 offene Abweichungen bis
-- 29.11.2026, die Nachtmeldung stand deshalb auf Warnung. Die Rabatte
-- selbst luden normal (Lauf 215: 106 von 106), Kopfzeilen und Gruppen
-- unverändert, und die Spalte war in keiner von 11.579 Zeilen gefüllt
-- (in Produktion nachgezählt am 29.11.2026).
--
-- Ab dieser Version ist „Rabattgrund" ein bekanntes, optionales Feld
-- (src/lina/betriebsberichte.ts, `optional`). Kommt der erste Wert, meldet
-- der Lader das einmal mit dem Hinweis „Rabattgrund gefuellt" — dann gehört
-- die Spalte in core.rabatt_artikel_tag.
--
-- Quittiert werden nur Abweichungen, deren EINZIGES Problem diese Spalte
-- ist. Keine Tabelle, keine Sicht.
-- =====================================================================

UPDATE sync.schema_abweichung
   SET quittiert_am = now()
 WHERE quittiert_am IS NULL
   AND endpunkt = 'getReport:92'
   AND jsonb_array_length(tatsaechlich->'probleme') = 1
   AND tatsaechlich->'probleme'->0->>'problem' = 'unbekannte Spalte: Rabattgrund';

DO $pruefen$
DECLARE
    v_rest int;
BEGIN
    SELECT count(*) INTO v_rest
      FROM sync.schema_abweichung
     WHERE quittiert_am IS NULL
       AND endpunkt = 'getReport:92'
       AND tatsaechlich::text LIKE '%unbekannte Spalte: Rabattgrund%';
    IF v_rest > 0 THEN
        RAISE NOTICE '0165: % Abweichungen nennen Rabattgrund UND ein weiteres Problem — bleiben offen', v_rest;
    END IF;
END $pruefen$;
