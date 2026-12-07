-- =====================================================================
-- 0166 — Rezepte je Betrieb (FoodNotify: wem gehoert ein Rezept)
--
-- ANLASS (07.12.2026): Laura Scherer (Operations Wilma Wunder) fragt nach
-- den Rezepten "auf Ladenebene". Ihr Claude antwortete ueber den MCP-Zugang,
-- die Rezepte liessen sich keinem Betrieb zuordnen — der Katalog sagte an
-- drei Stellen "Rezepte gelten je Marke, nicht je Betrieb" und verwies nirgends
-- auf die Kassenzuordnung (mart.pos_artikel_rezept, seit 0155). Eugene: die
-- Information ist wichtig, UNABHAENGIG von der Kassenzuordnung.
--
-- BEFUND (07.12.2026, aus den Rohantworten der Token-Probe vom 19.11.2026,
-- belege/fn-token-probe-2026-11-19-1851/*/07_token_link_targets.json, alle vier
-- Marken; keine neuen Aufrufe):
--
--   * /api/pos/mapping/{connectionId}/link-targets liefert die GANZE Rezeptliste
--     des Kontos — nicht die der Anbindung: Wilma Wunder 13.265 Zeilen (Bestand
--     heute 13.445), Aposto 965 (966), Enchilada 1.972 (2.100), Deutsche Konzepte
--     1.992 (2.002). Die Differenz sind Rezepte, die seit dem 19.11. dazukamen.
--   * Jede Zeile traegt restaurantId und restaurantName. Jedes Rezept steht
--     GENAU EINMAL da (0 doppelte recipeId in allen vier Marken) — ein Rezept
--     gehoert also genau einem Betrieb. Die alte Hypothese "eine Zeile je Rezept
--     und Betrieb" (docs/foodnotify-api-inventar-offiziell.md) ist widerlegt.
--   * Wilma Wunder fuehrt die Markenrezepte JE BETRIEB ALS KOPIE: "Aperol Spritz
--     0,2l" steht 14-mal, mit 14 Rezept-IDs und 14 Betrieben; 637 bis 1.166
--     Rezepte je Betrieb. Aposto dagegen fuehrt alle Rezepte bei 5 von 13
--     Betrieben (Aalen 303, Gera 277, Mainz 216, Aschaffenburg 128, Karlsruhe 41).
--   * restaurantId ist derselbe Nummernkreis wie core.kostenstelle.restaurant_id
--     (7846 = Wilma Wunder Ballplatz Mainz in beiden), und jede restaurant_id
--     gehoert genau einem LINA-Betrieb.
--   * GEGENPROBE gegen die Kasse (MCP, 07.12.2026, Stichprobe 72 Rezepte aus
--     mart.pos_artikel_rezept, neun Wilma-Betriebe): an den meisten Kassen haengen
--     die Rezepte des eigenen Betriebs, aber nicht an allen — Dresden verkauft
--     Rezepte, die Hannover gehoeren (3 von 5), Bochum, Speyer und Viernheim
--     einzelne von Ballplatz oder Passau. "Gehoert zu Betrieb X" und "wird in
--     Betrieb X verkauft" sind deshalb ZWEI Aussagen und stehen getrennt da.
--
-- WAS DIESE MIGRATION BAUT:
--   1. core.rezept_betrieb        — je Rezept der Besitzer-Betrieb laut FoodNotify
--   2. core.rezept_betrieb_abruf  — der letzte erfolgreiche Abruf je Marke
--   3. core.rezept_betrieb_laden() / _neu_aufbauen() — der Lader in SQL (Regel 4:
--      derselbe Weg fuer Tagesbetrieb und Neuaufbau aus raw)
--   4. mart.rezept_betrieb        — Zeilenebene: Rezept, Betrieb, an welcher Kasse
--   5. mart.rezept_betrieb_stand  — Zustand je Marke (Regel 10)
--   6. mart.pos_artikel_rezept    — drei Spalten am Ende: wem das Rezept gehoert
--   7. mart.pruefung_uebersicht   — eine Zeile
--   8. sync.quelle                — fn:betrieb_rezepte und core:rezept_betrieb erwartet
--   9. MCP-Katalog                — neue Sichten, und die Hinweise, die Lauras
--                                   Claude in die Irre geschickt haben, berichtigt;
--                                   dazu "vorerst nur Wilma Wunder" (seit 20.11.2026
--                                   falsch: alle vier Marken) in Kommentaren und Fallstricken
--  10. Rechte und Gegenprobe als mcp_leser
--
-- Der Importer (src/foodnotify/endpunkte.ts: fn:betrieb_rezepte) holt link-targets
-- einmal je Marke und Nacht im Tagesgeschaeft, ueber das Token mit der Sitzung als
-- Rueckfall (0160) — am 19.11.2026 an allen vier Marken mit dem Token gemessen.
-- ⚠️ Gebaut gegen die Attrappe und am lokalen Klon; in Produktion nicht gelaufen.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. core.rezept_betrieb
-- ---------------------------------------------------------------------

CREATE TABLE core.rezept_betrieb (
    marke_key           integer     NOT NULL REFERENCES core.marke(marke_key),
    rezept_fn_id        integer     NOT NULL,
    restaurant_id       integer     NOT NULL,
    restaurant_name     text,
    titel               text,
    zutaten_anzahl      integer,
    fn_geaendert_am     timestamptz,
    erstmals_am         timestamptz NOT NULL,
    zuletzt_gesehen_am  timestamptz NOT NULL,
    geaendert_am        timestamptz NOT NULL,
    fehlt_seit          timestamptz,
    raw_id              bigint,
    PRIMARY KEY (marke_key, rezept_fn_id)
);
CREATE INDEX rezept_betrieb_restaurant ON core.rezept_betrieb (marke_key, restaurant_id);

COMMENT ON TABLE core.rezept_betrieb IS
'Welchem Betrieb gehoert ein FoodNotify-Rezept (0166)? Eine Zeile je Rezept, aus fn:betrieb_rezepte
(/api/pos/mapping/{connectionId}/link-targets — die ganze Rezeptliste des Kontos, nicht die der Anbindung).
Gemessen 19.11.2026: jedes Rezept steht genau einmal da, ein Rezept gehoert genau einem Betrieb. Wilma
Wunder fuehrt die Markenrezepte je Betrieb als Kopie (eigene Rezept-ID), Aposto alle Rezepte bei 5 von 13
Betrieben. Der Besitzer ist NICHT der Betrieb, der das Rezept verkauft — das steht in core.pos_artikel.
Zustand, kein Verlauf: der Verlauf steht in raw. Geladen von core.rezept_betrieb_laden().';
COMMENT ON COLUMN core.rezept_betrieb.restaurant_id IS
'restaurantId laut FoodNotify — derselbe Nummernkreis wie core.kostenstelle.restaurant_id. Zum LINA-Betrieb
ueber core.kostenstelle (marke_key, restaurant_id) -> betrieb_key.';
COMMENT ON COLUMN core.rezept_betrieb.restaurant_name IS 'restaurantName laut FoodNotify — nicht zum Joinen.';
COMMENT ON COLUMN core.rezept_betrieb.titel IS 'title laut link-targets; der gepflegte Name steht in core.rezept.name.';
COMMENT ON COLUMN core.rezept_betrieb.zutaten_anzahl IS 'ingredientCount laut FoodNotify (2026-11-19: 158 von 13.253 Wilma-Rezepten mit 0).';
COMMENT ON COLUMN core.rezept_betrieb.fn_geaendert_am IS
'updatedAt laut FoodNotify. Was es misst (Rezept bearbeitet? Zutatenpreis?), ist NICHT geprueft — nicht als
Aenderungsdatum des Rezepts weitergeben.';
COMMENT ON COLUMN core.rezept_betrieb.geaendert_am IS
'Wann sich der Besitzer-Betrieb (restaurant_id) zuletzt geaendert hat oder das Rezept fehlte/wiederkam.
Beim ersten Laden = erstmals_am.';
COMMENT ON COLUMN core.rezept_betrieb.fehlt_seit IS
'Seit wann das Rezept in einer ERFOLGREICHEN Antwort nicht mehr steht (geloescht oder archiviert in
FoodNotify). Nicht geloescht; steht es wieder da, wird fehlt_seit geleert.';
COMMENT ON COLUMN core.rezept_betrieb.zuletzt_gesehen_am IS
'raw.api_antwort.abgerufen_am der letzten Antwort, die das Rezept nannte. Daran misst sync.quelle den Zulauf.';


-- ---------------------------------------------------------------------
-- 2. core.rezept_betrieb_abruf — der letzte erfolgreiche Abruf je Marke
-- ---------------------------------------------------------------------

CREATE TABLE core.rezept_betrieb_abruf (
    marke_key      integer PRIMARY KEY REFERENCES core.marke(marke_key),
    connection_id  integer     NOT NULL,
    abgerufen_am   timestamptz NOT NULL,
    rezepte        integer     NOT NULL,
    betriebe       integer     NOT NULL,
    raw_id         bigint
);
COMMENT ON TABLE core.rezept_betrieb_abruf IS
'Der letzte ERFOLGREICHE Abruf von fn:betrieb_rezepte je Marke (0166): wann, ueber welche Anbindung, wie
viele Rezepte, wie viele verschiedene Besitzer-Betriebe. Ein abgebrochener oder abgewiesener Abruf aendert die
Zeile nicht — dann zeigt mart.rezept_betrieb_stand "veraltet".';


-- ---------------------------------------------------------------------
-- 3. Der Lader — in SQL, damit Tagesbetrieb und Neuaufbau aus raw derselbe Weg sind
-- ---------------------------------------------------------------------

CREATE FUNCTION core.rezept_betrieb_laden(p_raw_id bigint, p_abgerufen_am timestamptz)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    r          record;
    v_marke    integer;
    v_daten    jsonb;
    v_n        integer;
    v_bestand  integer;
    v_ab       core.rezept_betrieb_abruf%ROWTYPE;
BEGIN
    SELECT a.parameter, a.payload, a.http_status, a.endpunkt INTO r
      FROM raw.api_antwort a
     WHERE a.id = p_raw_id AND a.abgerufen_am = p_abgerufen_am;
    IF NOT FOUND OR r.endpunkt <> 'fn:betrieb_rezepte' THEN
        RAISE EXCEPTION 'core.rezept_betrieb_laden: keine Rohantwort fn:betrieb_rezepte mit id % und abgerufen_am %',
            p_raw_id, p_abgerufen_am;
    END IF;
    v_marke := (r.parameter->>'markeKey')::integer;
    IF v_marke IS NULL THEN
        RAISE EXCEPTION 'core.rezept_betrieb_laden: Rohantwort % ohne markeKey im parameter', p_raw_id;
    END IF;

    -- Schon verarbeitet oder aelter als der letzte Abruf: nichts tun (wiederholbar, reihenfolgefest).
    SELECT * INTO v_ab FROM core.rezept_betrieb_abruf WHERE marke_key = v_marke;
    IF FOUND AND v_ab.abgerufen_am >= p_abgerufen_am THEN
        RETURN jsonb_build_object('rezepte', 0, 'uebersprungen', true);
    END IF;

    -- ---- Form (gemessen 19.11.2026: eine Liste ohne Huelle, keine Seiten) ----
    IF r.http_status <> 200 THEN
        RETURN jsonb_build_object('befund', format('fn:betrieb_rezepte: HTTP %s', r.http_status));
    END IF;
    v_daten := r.payload;
    -- Eine Huelle waere neu; die alte Generation ({payload: …}) und die neue ({data: …}) gelten beide.
    IF jsonb_typeof(v_daten) = 'object' AND jsonb_typeof(v_daten->'data') = 'array' THEN
        v_daten := v_daten->'data';
    ELSIF jsonb_typeof(v_daten) = 'object' AND jsonb_typeof(v_daten->'payload') = 'array' THEN
        v_daten := v_daten->'payload';
    END IF;
    IF jsonb_typeof(v_daten) <> 'array' THEN
        RETURN jsonb_build_object('befund',
            'fn:betrieb_rezepte: Antwort passt nicht auf die gemessene Form (Liste von {recipeId, restaurantId, …})');
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_daten) e
                WHERE jsonb_typeof(e) <> 'object'
                   OR jsonb_typeof(e->'recipeId') <> 'number' OR e->>'recipeId' !~ '^\d{1,9}$'
                   OR jsonb_typeof(e->'restaurantId') <> 'number' OR e->>'restaurantId' !~ '^\d{1,9}$') THEN
        RETURN jsonb_build_object('befund',
            'fn:betrieb_rezepte: ein Eintrag ohne recipeId oder restaurantId (ganze Zahl)');
    END IF;
    IF (SELECT count(*) <> count(DISTINCT e->>'recipeId') FROM jsonb_array_elements(v_daten) e) THEN
        RETURN jsonb_build_object('befund',
            'fn:betrieb_rezepte: eine recipeId steht mehrfach — gemessen war ein Betrieb je Rezept; '
            || 'das Modell (Schluessel marke_key, rezept_fn_id) traegt das nicht');
    END IF;
    v_n := jsonb_array_length(v_daten);

    -- NULL REZEPTE, WO GESTERN WELCHE STANDEN, IST KEIN BESTAND (der Wilma-Wunder-Fehler).
    IF v_n = 0 THEN
        SELECT count(*) INTO v_bestand FROM core.rezept_betrieb WHERE marke_key = v_marke AND fehlt_seit IS NULL;
        IF v_bestand > 0 THEN
            RETURN jsonb_build_object('befund', format(
                'fn:betrieb_rezepte: 0 Rezepte, im Bestand stehen %s — nichts als fehlend markiert', v_bestand));
        END IF;
    END IF;

    INSERT INTO core.rezept_betrieb AS b
           (marke_key, rezept_fn_id, restaurant_id, restaurant_name, titel, zutaten_anzahl, fn_geaendert_am,
            erstmals_am, zuletzt_gesehen_am, geaendert_am, raw_id)
    SELECT v_marke, (e->>'recipeId')::integer, (e->>'restaurantId')::integer,
           nullif(e->>'restaurantName', ''), e->>'title',
           CASE WHEN jsonb_typeof(e->'ingredientCount') = 'number' THEN (e->>'ingredientCount')::integer END,
           CASE WHEN e->>'updatedAt' ~ '^\d{4}-\d{2}-\d{2}' THEN (e->>'updatedAt')::timestamptz END,
           p_abgerufen_am, p_abgerufen_am, p_abgerufen_am, p_raw_id
      FROM jsonb_array_elements(v_daten) e
    ON CONFLICT (marke_key, rezept_fn_id) DO UPDATE SET
           restaurant_id      = EXCLUDED.restaurant_id,
           restaurant_name    = EXCLUDED.restaurant_name,
           titel              = EXCLUDED.titel,
           zutaten_anzahl     = EXCLUDED.zutaten_anzahl,
           fn_geaendert_am    = EXCLUDED.fn_geaendert_am,
           geaendert_am       = CASE WHEN b.restaurant_id <> EXCLUDED.restaurant_id OR b.fehlt_seit IS NOT NULL
                                     THEN p_abgerufen_am ELSE b.geaendert_am END,
           zuletzt_gesehen_am = p_abgerufen_am,
           fehlt_seit         = NULL,
           raw_id             = EXCLUDED.raw_id;

    -- Was diese Antwort nicht mehr nennt: fehlt seit jetzt. Nicht loeschen.
    UPDATE core.rezept_betrieb
       SET fehlt_seit = p_abgerufen_am, geaendert_am = p_abgerufen_am
     WHERE marke_key = v_marke AND fehlt_seit IS NULL AND zuletzt_gesehen_am < p_abgerufen_am;

    INSERT INTO core.rezept_betrieb_abruf (marke_key, connection_id, abgerufen_am, rezepte, betriebe, raw_id)
    VALUES (v_marke, (r.parameter->>'connectionId')::integer, p_abgerufen_am, v_n,
            (SELECT count(DISTINCT e->>'restaurantId') FROM jsonb_array_elements(v_daten) e), p_raw_id)
    ON CONFLICT (marke_key) DO UPDATE SET
           connection_id = EXCLUDED.connection_id, abgerufen_am = EXCLUDED.abgerufen_am,
           rezepte = EXCLUDED.rezepte, betriebe = EXCLUDED.betriebe, raw_id = EXCLUDED.raw_id;

    RETURN jsonb_build_object('rezepte', v_n);
END $$;

COMMENT ON FUNCTION core.rezept_betrieb_laden(bigint, timestamptz) IS
'Laedt EINE Rohantwort fn:betrieb_rezepte nach core.rezept_betrieb (0166). Rueckgabe {rezepte} oder
{befund} (dann ist NICHTS geschrieben: fremde Form, doppelte recipeId, 0 Rezepte bei vorhandenem Bestand,
HTTP nicht 200) oder {uebersprungen} (aelter als der letzte Abruf der Marke). Vom Importer im selben Zug wie
das Sichern der Rohantwort aufgerufen und von core.rezept_betrieb_neu_aufbauen().';

CREATE FUNCTION core.rezept_betrieb_neu_aufbauen(p_marke_key integer)
RETURNS TABLE (antworten integer, befunde integer, rezepte integer) LANGUAGE plpgsql AS $$
DECLARE
    a   record;
    e   jsonb;
BEGIN
    antworten := 0; befunde := 0;
    DELETE FROM core.rezept_betrieb WHERE marke_key = p_marke_key;
    DELETE FROM core.rezept_betrieb_abruf WHERE marke_key = p_marke_key;
    FOR a IN
        SELECT id, abgerufen_am FROM raw.api_antwort
         WHERE quelle = 'foodnotify' AND endpunkt = 'fn:betrieb_rezepte'
           AND (parameter->>'markeKey')::integer = p_marke_key
         ORDER BY abgerufen_am, id
    LOOP
        e := core.rezept_betrieb_laden(a.id, a.abgerufen_am);
        antworten := antworten + 1;
        IF e ? 'befund' THEN befunde := befunde + 1; END IF;
    END LOOP;
    SELECT count(*)::int INTO rezepte FROM core.rezept_betrieb WHERE marke_key = p_marke_key AND fehlt_seit IS NULL;
    RETURN NEXT;
END $$;

COMMENT ON FUNCTION core.rezept_betrieb_neu_aufbauen(integer) IS
'Baut core.rezept_betrieb und core.rezept_betrieb_abruf einer Marke aus raw neu auf (Regel 4) — alle
Rohantworten fn:betrieb_rezepte in Abrufreihenfolge durch denselben Lader. erstmals_am beginnt damit beim
aeltesten Rohsatz.';


-- ---------------------------------------------------------------------
-- 4. mart.rezept_betrieb — Zeilenebene
--
-- Besitzer und Kasse nebeneinander. an_eigener_kasse / an_fremder_kasse zaehlen
-- nur Kassenartikel der letzten Antwort (fehlt_seit IS NULL), nicht ignoriert.
-- ---------------------------------------------------------------------

CREATE VIEW mart.rezept_betrieb AS
WITH restaurant_betrieb AS (
    -- Je (Marke, restaurant_id) der LINA-Betrieb — nur wenn eindeutig. Bar und Kueche
    -- eines Betriebs tragen dieselbe restaurant_id (gemessen: alle Kostenstellen).
    SELECT k.marke_key, k.restaurant_id,
           CASE WHEN count(DISTINCT k.betrieb_key) = 1 THEN min(k.betrieb_key) END AS betrieb_key,
           count(DISTINCT k.betrieb_key)                                           AS betriebe
      FROM core.kostenstelle k
     GROUP BY k.marke_key, k.restaurant_id
),
kasse AS (
    SELECT ks.marke_key, pa.rezept_fn_id, ks.betrieb_key,
           count(*)::int AS kassenartikel
      FROM core.pos_artikel pa
      JOIN core.kostenstelle ks ON ks.kostenstelle_key = pa.kostenstelle_key
     WHERE pa.rezept_fn_id IS NOT NULL AND NOT pa.ist_ignoriert AND pa.fehlt_seit IS NULL
     GROUP BY ks.marke_key, pa.rezept_fn_id, ks.betrieb_key
)
SELECT m.schluessel                                                 AS marke,
       rb.betrieb_key,
       b.name                                                       AS betrieb,
       x.restaurant_name                                            AS fn_betrieb,
       x.restaurant_id                                              AS fn_restaurant_id,
       CASE
         WHEN rb.betriebe IS NULL     THEN 'restaurant unbekannt'
         WHEN rb.betriebe > 1         THEN 'betrieb uneindeutig'
         WHEN rb.betrieb_key IS NULL  THEN 'ohne betrieb'
         ELSE 'ok'
       END                                                          AS zuordnung,
       x.rezept_fn_id,
       coalesce(r.name, x.titel)                                    AS rezept,
       r.rezept_key,
       r.gruppen                                                    AS rezept_gruppen,
       r.archiviert                                                 AS rezept_archiviert,
       x.zutaten_anzahl,
       r.zutaten_geholt_am,
       coalesce((SELECT sum(k.kassenartikel) FROM kasse k
                  WHERE k.marke_key = x.marke_key AND k.rezept_fn_id = x.rezept_fn_id
                    AND k.betrieb_key = rb.betrieb_key), 0)::int    AS kassenartikel_eigener_betrieb,
       coalesce((SELECT sum(k.kassenartikel) FROM kasse k
                  WHERE k.marke_key = x.marke_key AND k.rezept_fn_id = x.rezept_fn_id
                    AND k.betrieb_key IS DISTINCT FROM rb.betrieb_key), 0)::int AS kassenartikel_andere_betriebe,
       (SELECT array_agg(DISTINCT bk.name ORDER BY bk.name) FROM kasse k
          JOIN core.betrieb bk ON bk.betrieb_key = k.betrieb_key
         WHERE k.marke_key = x.marke_key AND k.rezept_fn_id = x.rezept_fn_id
           AND k.betrieb_key IS DISTINCT FROM rb.betrieb_key)       AS kasse_andere_betriebe,
       x.fn_geaendert_am,
       x.fehlt_seit,
       x.erstmals_am,
       x.zuletzt_gesehen_am
  FROM core.rezept_betrieb x
  JOIN core.marke m                    ON m.marke_key = x.marke_key
  LEFT JOIN restaurant_betrieb rb      ON rb.marke_key = x.marke_key AND rb.restaurant_id = x.restaurant_id
  LEFT JOIN core.betrieb b             ON b.betrieb_key = rb.betrieb_key
  LEFT JOIN core.rezept r        ON r.marke_key = x.marke_key AND r.fn_id = x.rezept_fn_id;

COMMENT ON VIEW mart.rezept_betrieb IS
'Welche Rezepte hat Betrieb X in FoodNotify? Eine Zeile je Rezept mit dem Betrieb, dem es GEHOERT (0166) —
unabhaengig von der Kasse. Wilma Wunder fuehrt die Markenrezepte je Betrieb als Kopie: dasselbe Getraenk
steht in jedem Betrieb mit eigener rezept_fn_id. Andere Marken fuehren ihre Rezepte bei wenigen Betrieben
(Aposto: 5 von 13) und verkaufen sie in allen. Daneben, ob das Rezept an einer Kasse haengt:
kassenartikel_eigener_betrieb (Kassenartikel des Besitzers), kassenartikel_andere_betriebe und
kasse_andere_betriebe (Betriebe, die ein fremdes Rezept verkaufen — z. B. Wilma Wunder Dresden mit Rezepten
von Hannover). Kassenartikel zaehlen nur die letzte Antwort, nicht ignoriert; Kassenzuordnung nur, wo
fn:pos_artikel laeuft. zuordnung = ok: der FoodNotify-Betrieb ist genau einem LINA-Betrieb zugeordnet; sonst
ohne betrieb (Testbetrieb, nicht zugeordnet), betrieb uneindeutig oder restaurant unbekannt (keine
Kostenstelle mit dieser restaurant_id). fehlt_seit gesetzt: in FoodNotify geloescht oder archiviert — fuer den
heutigen Stand auf fehlt_seit IS NULL filtern. Zutaten des Rezepts: mart.rezept_position ueber rezept_fn_id
(Marke mitnehmen). Stand je Marke: mart.rezept_betrieb_stand.';
COMMENT ON COLUMN mart.rezept_betrieb.betrieb IS 'LINA-Betrieb, dem das Rezept in FoodNotify gehoert. Nicht der Betrieb, der es verkauft.';
COMMENT ON COLUMN mart.rezept_betrieb.fn_betrieb IS 'Name des Betriebs in FoodNotify (restaurantName) — nicht zum Joinen.';
COMMENT ON COLUMN mart.rezept_betrieb.kassenartikel_eigener_betrieb IS
'Kassenartikel des Besitzer-Betriebs, die dieses Rezept tragen (beide Anbindungen, Bar und Kueche, gezaehlt).
0 heisst: an der Kasse des Besitzers nicht verkauft — oder die Kassenzuordnung des Betriebs ist nicht geladen.';
COMMENT ON COLUMN mart.rezept_betrieb.kassenartikel_andere_betriebe IS
'Kassenartikel ANDERER Betriebe (oder ohne Betrieb), die dieses Rezept tragen.';
COMMENT ON COLUMN mart.rezept_betrieb.fn_geaendert_am IS
'updatedAt laut FoodNotify — Bedeutung NICHT geprueft, nicht als Aenderungsdatum des Rezepts weitergeben.';
COMMENT ON COLUMN mart.rezept_betrieb.zutaten_anzahl IS 'ingredientCount laut FoodNotify.';


-- ---------------------------------------------------------------------
-- 5. mart.rezept_betrieb_stand — Zustand je Marke (Regel 10)
--
-- Erwartet wird jede Marke, fuer die eine Kassenanbindung bekannt ist — ohne
-- connectionId gibt es den Pfad nicht. Ob der Importer die Marke ueberhaupt
-- fragt (Zugangsdaten), sieht man an 'nie geladen'.
-- ---------------------------------------------------------------------

CREATE VIEW mart.rezept_betrieb_stand AS
WITH marke AS (
    SELECT m.marke_key, m.schluessel, m.name,
           EXISTS (SELECT 1 FROM core.kostenstelle k
                    WHERE k.marke_key = m.marke_key AND k.connection_id IS NOT NULL) AS hat_anbindung
      FROM core.marke m
),
bestand AS (
    SELECT x.marke_key,
           count(*) FILTER (WHERE x.fehlt_seit IS NULL)::int                           AS rezepte,
           count(*) FILTER (WHERE x.fehlt_seit IS NOT NULL)::int                       AS rezepte_fehlen,
           count(DISTINCT x.restaurant_id) FILTER (WHERE x.fehlt_seit IS NULL)::int    AS fn_betriebe
      FROM core.rezept_betrieb x
     GROUP BY x.marke_key
),
zuordnung AS (
    SELECT mb.marke, count(*) FILTER (WHERE mb.zuordnung = 'ok')::int AS rezepte_mit_betrieb,
           count(*) FILTER (WHERE mb.zuordnung <> 'ok')::int          AS rezepte_ohne_betrieb,
           count(DISTINCT mb.betrieb_key)::int                         AS betriebe,
           count(*) FILTER (WHERE mb.rezept_key IS NULL)::int          AS rezepte_nicht_in_rezeptliste
      FROM mart.rezept_betrieb mb
     WHERE mb.fehlt_seit IS NULL
     GROUP BY mb.marke
)
SELECT mk.schluessel                                       AS marke,
       mk.name                                             AS marke_name,
       CASE
         WHEN NOT mk.hat_anbindung                                  THEN 'ohne anbindung'
         WHEN ab.marke_key IS NULL                                  THEN 'nie geladen'
         WHEN ab.abgerufen_am < now() - interval '36 hours'         THEN 'veraltet'
         WHEN coalesce(be.rezepte, 0) = 0                           THEN 'leer'
         ELSE 'ok'
       END                                                 AS zustand,
       ab.abgerufen_am                                     AS letzter_abruf_am,
       ab.connection_id,
       coalesce(be.rezepte, 0)                             AS rezepte,
       coalesce(be.rezepte_fehlen, 0)                      AS rezepte_fehlen,
       coalesce(be.fn_betriebe, 0)                         AS fn_betriebe,
       coalesce(zu.betriebe, 0)                            AS betriebe,
       coalesce(zu.rezepte_mit_betrieb, 0)                 AS rezepte_mit_betrieb,
       coalesce(zu.rezepte_ohne_betrieb, 0)                AS rezepte_ohne_betrieb,
       coalesce(zu.rezepte_nicht_in_rezeptliste, 0)        AS rezepte_nicht_in_rezeptliste
  FROM marke mk
  LEFT JOIN core.rezept_betrieb_abruf ab ON ab.marke_key = mk.marke_key
  LEFT JOIN bestand be                   ON be.marke_key = mk.marke_key
  LEFT JOIN zuordnung zu                 ON zu.marke = mk.schluessel;

COMMENT ON VIEW mart.rezept_betrieb_stand IS
'Je Marke: ist die Zuordnung Rezept -> Betrieb frisch (0166, Regel 10)? zustand: ok / nie geladen / veraltet
(letzter erfolgreicher Abruf aelter als 36 h) / leer / ohne anbindung (keine Kassenanbindung bekannt — der
Abruf braucht eine connectionId). rezepte_ohne_betrieb: Rezepte, deren FoodNotify-Betrieb keinem LINA-Betrieb
zugeordnet ist (meist Testbetriebe). rezepte_nicht_in_rezeptliste: in der Zuordnung, aber (noch) nicht in
core.rezept — neue Rezepte kommen mit der naechsten Rezeptliste.';


-- ---------------------------------------------------------------------
-- 6. mart.pos_artikel_rezept — wem das Rezept an der Kasse gehoert
--
-- CREATE OR REPLACE haengt nur an; die Definition aus 0155 bleibt bis auf drei
-- Spalten am Ende und einen LEFT JOIN gleich.
-- ---------------------------------------------------------------------

CREATE OR REPLACE VIEW mart.pos_artikel_rezept AS
SELECT m.schluessel                                          AS marke,
       ks.betrieb_key,
       b.name                                                AS betrieb,
       ks.kostenstelle_id,
       ks.name                                               AS kostenstelle,
       ks.art                                                AS kostenstelle_art,
       ks.connection_id,
       ks.kassensystem,
       (ks.kassensystem = 'amadeus')                         AS plu_bruecke,
       pa.remote_id,
       pa.plu,
       a.artikel_key,
       a.artikelnummer,
       a.name                                                AS lina_artikel,
       pa.name                                               AS kassenartikel,
       pa.preis,
       pa.mwst,
       (pa.rezept_fn_id IS NOT NULL AND NOT pa.ist_ignoriert) AS hat_rezept,
       pa.rezept_fn_id,
       pa.rezept_titel,
       r.name                                                AS rezept,
       r.archiviert                                          AS rezept_archiviert,
       r.fehlt_seit                                          AS rezept_fehlt_seit,
       r.zutaten_geholt_am                                   AS rezept_zutaten_geholt_am,
       pa.ist_ignoriert,
       pa.abwesend_seit,
       pa.name_weicht_ab,
       pa.name_doppelt,
       pa.wird_synchronisiert,
       pa.fehlt_seit,
       pa.erstmals_am,
       pa.geaendert_am,
       pa.zuletzt_gesehen_am,
       rbx.betrieb_key                                       AS rezept_betrieb_key,
       rbb.name                                              AS rezept_betrieb,
       (rbx.rezept_fn_id IS NOT NULL AND rbx.betrieb_key IS DISTINCT FROM ks.betrieb_key) AS rezept_aus_anderem_betrieb
  FROM core.pos_artikel pa
  JOIN core.kostenstelle ks ON ks.kostenstelle_key = pa.kostenstelle_key
  JOIN core.marke m         ON m.marke_key = ks.marke_key
  LEFT JOIN core.betrieb b  ON b.betrieb_key = ks.betrieb_key
  LEFT JOIN core.artikel a  ON ks.kassensystem = 'amadeus' AND a.artikelnummer = pa.plu_zahl
  LEFT JOIN core.rezept r   ON r.marke_key = ks.marke_key AND r.fn_id = pa.rezept_fn_id
  LEFT JOIN LATERAL (
        -- Besitzer des Rezepts (0166) direkt aus core, nicht ueber mart.rezept_betrieb:
        -- dessen Kassenzaehlungen je Zeile braucht diese Sicht nicht.
        SELECT x.rezept_fn_id,
               CASE WHEN count(DISTINCT k.betrieb_key) = 1 THEN min(k.betrieb_key) END AS betrieb_key
          FROM core.rezept_betrieb x
          LEFT JOIN core.kostenstelle k ON k.marke_key = x.marke_key AND k.restaurant_id = x.restaurant_id
         WHERE x.marke_key = ks.marke_key AND x.rezept_fn_id = pa.rezept_fn_id
         GROUP BY x.rezept_fn_id) rbx ON true
  LEFT JOIN core.betrieb rbb ON rbb.betrieb_key = rbx.betrieb_key;

COMMENT ON COLUMN mart.pos_artikel_rezept.rezept_betrieb IS
'Betrieb, dem das zugeordnete Rezept in FoodNotify GEHOERT (mart.rezept_betrieb, 0166). NULL: kein Rezept,
oder die Zuordnung Rezept -> Betrieb ist (noch) nicht geladen.';
COMMENT ON COLUMN mart.pos_artikel_rezept.rezept_aus_anderem_betrieb IS
'true: die Kasse dieses Betriebs verkauft ein Rezept, das einem ANDEREN Betrieb gehoert (Wilma Wunder Dresden
mit Rezepten von Hannover, 07.12.2026). Aenderungen am Rezept des eigenen Betriebs wirken dann nicht auf diesen Artikel.';


-- ---------------------------------------------------------------------
-- 7. mart.pruefung_uebersicht — eine Zeile am Ende (Erwartung 0)
-- ---------------------------------------------------------------------

DO $aussen$
DECLARE
    v_def text;
BEGIN
    SELECT pg_get_viewdef('mart.pruefung_uebersicht'::regclass, true) INTO v_def;
    IF v_def LIKE '%rezept_betrieb_stand%' THEN RETURN; END IF;

    EXECUTE format(
        'CREATE OR REPLACE VIEW mart.pruefung_uebersicht AS %s UNION ALL %s',
        rtrim(v_def, E' ;\n\t'),
        $zweig$
        SELECT 'FoodNotify-Rezepte je Betrieb: Marke ohne frischen Abruf (36 h) oder leer'::text AS pruefung,
               count(*) FILTER (WHERE rs.zustand <> 'ohne anbindung')::bigint                AS geprueft,
               count(*) FILTER (WHERE rs.zustand IN ('nie geladen', 'veraltet', 'leer'))::bigint AS auffaellig,
               'mart.rezept_betrieb_stand'::text AS sicht
          FROM mart.rezept_betrieb_stand rs
        $zweig$);

    SELECT pg_get_viewdef('mart.pruefung_uebersicht'::regclass, true) INTO v_def;
    IF v_def NOT LIKE '%FoodNotify-Rezepte je Betrieb%' THEN
        RAISE EXCEPTION '0166: mart.pruefung_uebersicht traegt nach dem Umbau nicht die erwartete Zeile';
    END IF;
END $aussen$;


-- ---------------------------------------------------------------------
-- 8. sync.quelle (Register in src/sync/quellen.ts, hier fuer die Zeit vor dem ersten Lauf)
-- ---------------------------------------------------------------------

INSERT INTO sync.quelle (quelle, bezeichnung, system, endpunkt, kadenz_stunden, erwartet, bemerkung)
VALUES ('fn:betrieb_rezepte', 'Rezepte je Betrieb (wem gehoert ein Rezept)', 'foodnotify',
        'fn:betrieb_rezepte', 36, true,
        'Ein Abruf je Marke und Nacht (link-targets). Je Marke: mart.rezept_betrieb_stand.')
ON CONFLICT (quelle) DO UPDATE
   SET bezeichnung = excluded.bezeichnung, system = excluded.system, endpunkt = excluded.endpunkt,
       kadenz_stunden = excluded.kadenz_stunden, erwartet = excluded.erwartet, bemerkung = excluded.bemerkung;

INSERT INTO sync.quelle (quelle, bezeichnung, system, schema_name, tabelle, zeitspalte, kadenz_stunden,
                         erwartet, bemerkung)
VALUES ('core:rezept_betrieb', 'Rezept → Besitzer-Betrieb', 'foodnotify',
        'core', 'rezept_betrieb', 'zuletzt_gesehen_am', 36, true,
        'Seit 0166 befuellt (fn:betrieb_rezepte), gemessen an zuletzt_gesehen_am. Je Marke: mart.rezept_betrieb_stand.')
ON CONFLICT (quelle) DO UPDATE
   SET bezeichnung = excluded.bezeichnung, system = excluded.system, schema_name = excluded.schema_name,
       tabelle = excluded.tabelle, zeitspalte = excluded.zeitspalte, kadenz_stunden = excluded.kadenz_stunden,
       erwartet = excluded.erwartet, bemerkung = excluded.bemerkung;


-- ---------------------------------------------------------------------
-- 8b. mart.fn_zugang_stand — fn:betrieb_rezepte bevorzugt das Token (0160)
--
-- Die Liste der Token-Eintraege steht im Register (src/foodnotify/endpunkte.ts)
-- und in dieser Sicht; src/foodnotify/zugang.test.ts haelt beide zusammen und
-- liest dafuer die Ergaenzung zwischen den Markierungen unten.
-- ---------------------------------------------------------------------

DO $zugang$
DECLARE
    v_def text;
    v_alt CONSTANT text := $a$('fn:warenstamm'::text,6)$a$;
    -- TOKEN-ERGAENZUNG-ANFANG
    v_neu CONSTANT text := $n$('fn:warenstamm'::text,6), ('fn:betrieb_rezepte'::text,7)$n$;
    -- TOKEN-ERGAENZUNG-ENDE
BEGIN
    SELECT pg_get_viewdef('mart.fn_zugang_stand'::regclass, true) INTO v_def;
    IF v_def LIKE '%fn:betrieb_rezepte%' THEN RETURN; END IF;
    IF position(v_alt IN v_def) = 0 THEN
        RAISE EXCEPTION '0166: mart.fn_zugang_stand traegt die erwartete Eintragsliste nicht (%)', v_alt;
    END IF;
    EXECUTE 'CREATE OR REPLACE VIEW mart.fn_zugang_stand AS ' || replace(rtrim(v_def, E' ;\n\t'), v_alt, v_neu);
END $zugang$;


-- ---------------------------------------------------------------------
-- 9. MCP-Katalog
--
-- a) die neuen Sichten
-- b) die Hinweise, die "je Marke, nicht je Betrieb" sagten, zeigen auf
--    mart.rezept_betrieb und mart.pos_artikel_rezept
-- c) "vorerst nur Wilma Wunder" ist seit 20.11.2026 falsch (POS_ARTIKEL_MARKEN
--    und WARENSTAMM_MARKEN stehen auf allen vier Marken) — in Sichtkommentaren
--    und Fallstricken berichtigt
-- Nur Regelart deutung (mcp/src/pruefen.ts kennt sie).
-- ---------------------------------------------------------------------

-- c) zuerst, damit koernung_in_kommentare() unten auf den berichtigten Texten aufsetzt
DO $vorerst$
DECLARE
    o record;
    v_neu text;
BEGIN
    FOR o IN
        SELECT c.oid, c.relkind, n.nspname, c.relname, obj_description(c.oid, 'pg_class') AS txt
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'mart' AND c.relkind IN ('v', 'm')
           AND obj_description(c.oid, 'pg_class') ~* 'vorerst\s+nur\s+Wilma\s+Wunder'
    LOOP
        v_neu := regexp_replace(o.txt, '[Vv]orerst\s+nur\s+Wilma\s+Wunder', 'seit 20.11.2026 alle vier Marken', 'g');
        EXECUTE format('COMMENT ON %s %I.%I IS %L',
                       CASE o.relkind WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'VIEW' END,
                       o.nspname, o.relname, v_neu);
    END LOOP;
END $vorerst$;

UPDATE mcp.fallstrick
   SET hinweis = regexp_replace(hinweis, '[Vv]orerst\s+nur\s+Wilma\s+Wunder', 'Seit 20.11.2026 alle vier Marken', 'g')
 WHERE hinweis ~* 'vorerst\s+nur\s+Wilma\s+Wunder';
UPDATE mcp.fallstrick
   SET berichtigung = regexp_replace(berichtigung, '[Vv]orerst\s+nur\s+Wilma\s+Wunder', 'Seit 20.11.2026 alle vier Marken', 'g')
 WHERE berichtigung ~* 'vorerst\s+nur\s+Wilma\s+Wunder';

-- b) "je Marke, nicht je Betrieb" mit Verweis
DO $jemarke$
DECLARE
    o record;
    v_neu text;
BEGIN
    FOR o IN
        SELECT c.oid, c.relkind, n.nspname, c.relname, obj_description(c.oid, 'pg_class') AS txt
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'mart' AND c.relname IN ('rezept_position', 'rezept_stueckliste')
    LOOP
        v_neu := regexp_replace(o.txt, 'je Marke,\s+nicht je Betrieb',
                 'je Marke; welchem Betrieb ein Rezept gehoert: mart.rezept_betrieb, an welcher Kasse es haengt: mart.pos_artikel_rezept', 'g');
        IF v_neu IS DISTINCT FROM o.txt THEN
            EXECUTE format('COMMENT ON %s %I.%I IS %L',
                           CASE o.relkind WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'VIEW' END,
                           o.nspname, o.relname, v_neu);
        END IF;
    END LOOP;
END $jemarke$;

-- Dieselbe Ersetzung in der Koernung, damit die Zeile "Koernung: …" im Kommentar und
-- mcp.sicht.koernung wortgleich bleiben.
UPDATE mcp.sicht
   SET koernung = regexp_replace(koernung, 'je Marke,\s+nicht je Betrieb',
                  'je Marke; welchem Betrieb ein Rezept gehoert: mart.rezept_betrieb, an welcher Kasse es haengt: mart.pos_artikel_rezept', 'g')
 WHERE koernung ~ 'je Marke,\s+nicht je Betrieb';

UPDATE mcp.fallstrick
   SET hinweis = 'artikelnummer ist die Artikelnummer des LIEFERANTEN (wie im Einkauf), nicht die der Kasse. '
                 'Jedes Rezept gehoert in FoodNotify genau einem Betrieb (Wilma Wunder: je Betrieb eine eigene Kopie '
                 'mit eigener rezept_fn_id) — die Sicht selbst traegt den Betrieb nicht. kosten ist FoodNotifys Wert; '
                 'Unterrezept-Zeilen tragen oft 0, die Summe der Zeilen ist deshalb nicht die Rezeptkosten.',
       berichtigung = 'Ueber artikelnummer gegen den Einkauf (mart.einkauf_position) gehen, nicht gegen die Kasse. '
                      'Fuer die Rezepte EINES Betriebs: rezept_fn_id IN (SELECT rezept_fn_id FROM mart.rezept_betrieb '
                      'WHERE betrieb_key = … AND fehlt_seit IS NULL), Marke mitnehmen.'
 WHERE schluessel = 'rezept_artikelnummer_lieferant';

-- a) neue Sichten
SELECT mcp.achsen_ableiten();

UPDATE mcp.sicht s SET koernung = v.koernung, thema = v.thema, summen_erlaubt = v.summen
  FROM (VALUES
    ('mart.rezept_betrieb',
     'Rezept (rezept_fn_id) mit dem Betrieb, dem es in FoodNotify gehoert — eine Zeile je Rezept; fuer den heutigen Stand fehlt_seit IS NULL',
     'rezept', true),
    ('mart.rezept_betrieb_stand',
     'eine Marke — Ladestand der Zuordnung Rezept → Betrieb',
     'pruefung', false)
  ) AS v(sicht, koernung, thema, summen)
 WHERE s.sicht = v.sicht;

INSERT INTO mcp.fallstrick (schluessel, art, schwere, sicht, parameter, hinweis, berichtigung, quelle) VALUES
  ('rezept_betrieb_besitz_nicht_verkauf', 'deutung', 'warnung', 'mart.rezept_betrieb', '{}',
   'betrieb ist der Betrieb, dem das Rezept in FoodNotify GEHOERT — nicht der, der es verkauft. Wilma Wunder '
   'fuehrt jedes Markenrezept je Betrieb als eigene Kopie (gleicher Name, eigene rezept_fn_id); Aposto fuehrt alle '
   'Rezepte bei 5 von 13 Betrieben. Manche Kassen verkaufen Rezepte eines anderen Betriebs (kassenartikel_andere_betriebe).',
   'Fuer "welche Rezepte hat Betrieb X" nach betrieb_key filtern, fehlt_seit IS NULL. Fuer "was verkauft Betrieb X" '
   'mart.pos_artikel_rezept nehmen. Rezepte ueber Betriebe hinweg nach Namen vergleichen, nicht nach rezept_fn_id.',
   '0166')
ON CONFLICT (schluessel) DO UPDATE
   SET art = excluded.art, schwere = excluded.schwere, sicht = excluded.sicht,
       parameter = excluded.parameter, hinweis = excluded.hinweis,
       berichtigung = excluded.berichtigung, quelle = excluded.quelle;

SELECT count(*) FILTER (WHERE gesetzt) AS kommentare_ergaenzt
  FROM mcp.koernung_in_kommentare();


-- ---------------------------------------------------------------------
-- 10. Rechte und Gegenprobe als Leserolle (Pflicht seit 0110)
-- ---------------------------------------------------------------------

SELECT mcp.rechte_auffrischen();

DO $probe$
DECLARE
    v_abfrage text;
    v_liegen  text[] := '{}';
    v_rechte  int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_leser') THEN
        RAISE WARNING 'Rolle mcp_leser fehlt — die Gegenprobe zu 0166 ist uebersprungen';
        RETURN;
    END IF;

    SELECT count(*) INTO v_rechte FROM mart.mcp_rechte_pruefung;
    IF v_rechte > 0 THEN
        RAISE EXCEPTION '0166: mart.mcp_rechte_pruefung ist nicht leer (% Zeilen)', v_rechte;
    END IF;

    IF NOT pg_has_role(current_user, 'mcp_leser', 'MEMBER') THEN
        RAISE WARNING '% ist kein Mitglied von mcp_leser — die Gegenprobe zu 0166 ist '
                      'uebersprungen. Nachtraeglich pruefen: SELECT * FROM mart.sicht_defekt;',
                      current_user;
        RETURN;
    END IF;

    SET LOCAL ROLE mcp_leser;
    FOREACH v_abfrage IN ARRAY ARRAY[
        'SELECT * FROM mart.rezept_betrieb LIMIT 1',
        'SELECT * FROM mart.rezept_betrieb_stand LIMIT 1',
        'SELECT * FROM mart.pos_artikel_rezept LIMIT 1',
        'SELECT * FROM mart.pruefung_uebersicht WHERE sicht = ''mart.rezept_betrieb_stand''']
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
        RAISE EXCEPTION '0166 hat sein Ziel nicht erreicht — fuer mcp_leser: %',
            array_to_string(v_liegen, ' | ');
    END IF;
END $probe$;
