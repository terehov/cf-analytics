-- =====================================================================
-- 0168 — Belegarchiv geschlossener Betriebe (10.12.2026)
--
-- ANLASS: Die Läufe 223 bis 229 standen bis auf 227 (abgebrochen, 0167) alle
-- auf „teilweise", und zwar wegen eines einzigen Betriebs: Wirtshaus am Brühl
-- (LINA-ID 26, betrieb_key 49), geschlossen seit 04.10.2026. Seit Lauf 223
-- (03.12.2026) führt dessen Ordnerseite im Belegarchiv kein eingebettetes
-- getFilesUrl mehr — jede Belegzählung scheiterte mit „getFilesUrl fehlt in
-- der Ordnerseite von Betrieb 26", 23 bis 33 Mal je Nacht, jede ein
-- Erstfehler. BWA, Stammdaten und Jahresumsatz kommen weiter: LINA hat nur
-- das Belegarchiv geleert. Dieselbe Signatur hatte Wirtshaus Lautenschlager
-- (LINA 861), bevor er mit 0133 als abgegeben aus dem Einreihweg fiel.
--
-- IM CODE: OrdnerOhneDateiliste in src/ladenakte/token.ts (auch negativ
-- gemerkt, damit nicht jeder Ordner die Seite neu holt), und der LinaClient
-- macht daraus keine_daten — NUR für Betriebe in manual.betrieb_schliessung
-- (Liste vom Worker zu Beginn des Laufs). Bei einem laufenden Betrieb heißt
-- dieselbe Seite, dass LINA sie umgebaut hat, und das muss laut scheitern.
--
-- HIER: Die Prüfzeile „Belegarchiv: Zaehlung ueberfaellig" stand dadurch für
-- immer auf 22 (14 Ordner Lautenschlager, die nie mehr gezählt werden, und 8,
-- bald 14, vom Brühl) — eine Zeile, die nie auf null geht, liest niemand
-- (0071). Neuer Zustand in mart.belegarchiv_zulauf:
--
--   geschlossen, archiv zu   Betrieb in manual.betrieb_schliessung UND
--                            entweder abgegeben (0133: wird nicht mehr
--                            gefragt) oder die jüngste Zählung der letzten
--                            sieben Tage endete mit keine_daten.
--
-- Das Sieben-Tage-Fenster bleibt mit Absicht (Kommentar der Sicht): fällt die
-- Zählung des Brühls ganz aus, altert der Befund heraus und der Betrieb steht
-- wieder in der Prüfzeile. Ein geschlossener Betrieb, dessen Belege weiter
-- ankommen (Aposto Augsburg, Recklinghausen — Zählung „ok"), bleibt
-- unberührt.
--
-- VERFAHREN: Textersetzung an beiden Sichtdefinitionen wie in 0098/0099 —
-- neu schreiben verlöre alles Jüngere. Beide Blöcke sind wiederholbar und
-- brechen ab, wenn der Anker nicht trifft.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. mart.belegarchiv_zulauf: der neue Zustand, direkt nach
--    „kein belegarchiv" (ein Betrieb ohne jeden Ordner bleibt das) und vor
--    allen anderen — sonst stünden die alten Zählungen als „vollstaendig"
--    da und altern in die Prüfzeile.
-- ---------------------------------------------------------------------
DO $$
DECLARE d text; neu text;
BEGIN
    SELECT pg_get_viewdef('mart.belegarchiv_zulauf'::regclass, true) INTO d;
    IF d NOT LIKE '%geschlossen, archiv zu%' THEN
        neu := replace(
            d,
            $alt$THEN 'kein belegarchiv'::text$alt$,
            $neu$THEN 'kein belegarchiv'::text
            WHEN (EXISTS ( SELECT 1
               FROM manual.betrieb_schliessung s_gz
              WHERE s_gz.betrieb_key = b.betrieb_key
                AND (s_gz.abgegeben OR lz.status = 'keine_daten'::text))) THEN 'geschlossen, archiv zu'::text$neu$);
        IF neu = d OR (length(neu) - length(replace(neu, 'geschlossen, archiv zu', ''))) <> length('geschlossen, archiv zu') THEN
            RAISE EXCEPTION 'mart.belegarchiv_zulauf: Anker „kein belegarchiv" nicht genau einmal getroffen — Definition von Hand pruefen';
        END IF;
        EXECUTE 'CREATE OR REPLACE VIEW mart.belegarchiv_zulauf AS ' || rtrim(btrim(neu), ';');
    END IF;
END $$;

DO $$
DECLARE k text;
BEGIN
    k := obj_description('mart.belegarchiv_zulauf'::regclass);
    IF k IS NOT NULL AND k NOT LIKE '%geschlossen, archiv zu%' THEN
        k := replace(k,
            '  nie gezaehlt                 Noch keine Zaehlung.',
            '  geschlossen, archiv zu       Betrieb in manual.betrieb_schliessung, der entweder
                               abgegeben ist (wird nicht mehr gefragt, 0133) oder
                               dessen juengste Zaehlung mit keine_daten endete: LINA
                               hat das Belegarchiv geleert, die Ordnerseite fuehrt
                               keine Dateiliste mehr (OrdnerOhneDateiliste, 0168).
                               Steht VOR vollstaendig, weil alte Zaehlungen sonst
                               in die Pruefzeile „Zaehlung ueberfaellig" altern.
                               Aus dieser Zeile ausgeklammert wie kein belegarchiv.
  nie gezaehlt                 Noch keine Zaehlung.');
        EXECUTE format('COMMENT ON VIEW mart.belegarchiv_zulauf IS %L', k);
    END IF;
END $$;

-- ---------------------------------------------------------------------
-- 2. mart.pruefung_uebersicht: die Zeile „Zaehlung ueberfaellig" klammert
--    den neuen Zustand aus wie „kein belegarchiv". Nur diese Zeile — die
--    Zeile „Betrieb ohne Belegarchiv" zählt weiter nur „kein belegarchiv".
-- ---------------------------------------------------------------------
DO $$
DECLARE d text; zeile text; zeile_neu text;
BEGIN
    SELECT pg_get_viewdef('mart.pruefung_uebersicht'::regclass, true) INTO d;
    zeile := substring(d from $re$SELECT 'Belegarchiv: Zaehlung ueberfaellig \(Takt je Freigabe\)'.*?FROM mart\.belegarchiv_zulauf$re$);
    IF zeile IS NULL THEN
        RAISE EXCEPTION 'mart.pruefung_uebersicht: Zeile „Zaehlung ueberfaellig" nicht gefunden — Definition von Hand pruefen';
    END IF;
    IF zeile NOT LIKE '%geschlossen, archiv zu%' THEN
        zeile_neu := regexp_replace(zeile,
            $re$(belegarchiv_zulauf\.)?zustand <> 'kein belegarchiv'::text$re$,
            $neu$(belegarchiv_zulauf.zustand <> ALL (ARRAY['kein belegarchiv'::text, 'geschlossen, archiv zu'::text]))$neu$,
            'g');
        IF zeile_neu = zeile THEN
            RAISE EXCEPTION 'mart.pruefung_uebersicht: Ausklammerung in „Zaehlung ueberfaellig" nicht getroffen';
        END IF;
        EXECUTE 'CREATE OR REPLACE VIEW mart.pruefung_uebersicht AS '
             || rtrim(btrim(replace(d, zeile, zeile_neu)), ';');
    END IF;
END $$;

-- ---------------------------------------------------------------------
-- 3. Gegenprobe. Lautenschlager (abgegeben) muss sofort im neuen Zustand
--    stehen; der Brühl erst, wenn eine Zählung nach dem Deploy keine_daten
--    meldet — vorher bleibt er sichtbar (das ist richtig so).
-- ---------------------------------------------------------------------
DO $pruefen$
DECLARE v_abg int; v_abg_zu int; v_ueberf int;
BEGIN
    SELECT count(*), count(*) FILTER (WHERE z.zustand = 'geschlossen, archiv zu')
      INTO v_abg, v_abg_zu
      FROM mart.belegarchiv_zulauf z
      JOIN manual.betrieb_schliessung s ON s.betrieb_key = z.betrieb_key AND s.abgegeben;
    IF v_abg_zu < v_abg AND v_abg > 0 THEN
        RAISE EXCEPTION '0168: % von % Ordnern abgegebener Betriebe stehen nicht auf „geschlossen, archiv zu"',
            v_abg - v_abg_zu, v_abg;
    END IF;
    SELECT auffaellig INTO v_ueberf FROM mart.pruefung_uebersicht
     WHERE pruefung = 'Belegarchiv: Zaehlung ueberfaellig (Takt je Freigabe)';
    RAISE NOTICE '0168: % Ordner abgegebener Betriebe ausgeklammert, Zaehlung ueberfaellig jetzt %',
        v_abg_zu, v_ueberf;
END $pruefen$;

SELECT mcp.rechte_auffrischen();
