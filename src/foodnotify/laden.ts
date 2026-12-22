/**
 * FoodNotify: raw → core, ein Posten je Transaktion.
 *
 * Drei Aufgaben in einem Schritt, bewusst in EINER Transaktion:
 *
 *   1. Raw sichern — die Versicherung, immer, auch bei leerer Antwort
 *      (AGENTS.md Regel 4: alles in core ist daraus neu aufbaubar).
 *   2. Transformieren nach core (kostenstelle, bestellung, …).
 *   3. FOLGEPOSTEN EINREIHEN. Der Backfill steuert sich selbst: die
 *      Kostenstellen reihen die erste Bestellseite je erpId ein, jede
 *      Seite reiht ihre Bestellköpfe, Positionen und die nächste Seite
 *      ein. Wer einmal `--foodnotify` einreiht, bekommt den Rest von
 *      allein — abbruchfest, weil Einreihen und Laden zusammen
 *      festgeschrieben werden: kein geladener Posten ohne seine Folge.
 *
 * Und die Leere-200er-Regel: anders als bei LINA (wo HTTP 500 mit leerem
 * Body ein Normalzustand ist) ist eine 200er-Antwort mit null Zeilen
 * verdächtig, sobald dieselbe Kombination schon einmal Daten geliefert
 * hat — der Wilma-Wunder-Fehler war genau das: HTTP 200, leeres Ergebnis,
 * 275 Inventuren übersehen, lautlos.
 */
import type { PoolClient } from 'pg'
import { inTransaktion, eine } from '../db/pool'
import { log } from '../lib/log'
import { auspacken, istLeer } from './huelle'
import * as t from './transform'
import * as inv from './inventur'
import * as rz from './rezept'
import * as pa from './pos_artikel'
import * as ws from './warenstamm'
import { bestellansichtLesen } from './bestellansicht'
import type { FnEndpunkt } from './endpunkte'
import { config } from '../config'
import { fnStrukturFehler } from './form'

type FnKontext = {
  ep: FnEndpunkt
  markeKey: number
  von: string
  bis: string
  parameter: Record<string, string>
  daten: unknown
  httpStatus: number
  bytes: number
  hash: string
  laufId: string
  /** sync.warteschlange.nachladen des Postens — Rezepturen reihen ihre Folgeposten im selben Weg ein. */
  nachladen?: boolean
  /** Über welchen Zugang die Antwort kam (0160) — steht in raw.api_antwort.zugang. Ohne Angabe: sitzung. */
  zugang?: 'sitzung' | 'token'
}

/**
 * Eine Seite der Inventurliste laden (B1, 0170). Eigene Funktion, damit der Test
 * sie in einer Transaktion ausfuehren kann, die er zurueckrollt.
 */
export async function inventurenLaden(
  c: PoolClient, k: Pick<FnKontext, 'markeKey' | 'von' | 'parameter' | 'daten'>,
): Promise<number> {
  const seite = inv.inventurListe(k.daten)
  let bewegt = 0
  for (const iv of seite.inventuren) {
    const ksKey = await kostenstelleKey(c, k.markeKey, iv.erpId)
    // `alt` liest den Stand VOR dem Upsert (gleicher Snapshot).
    const r = await c.query<{ neu: boolean; status_neu: boolean; stand_neu: boolean }>(
      `WITH alt AS (SELECT status, geaendert_am FROM core.inventur
                     WHERE kostenstelle_key = $1 AND fn_uuid = $2)
       INSERT INTO core.inventur AS i
         (kostenstelle_key, fn_uuid, name, art, status, anzahl_positionen, notiz,
          erstellt_am, geaendert_am)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (kostenstelle_key, fn_uuid) DO UPDATE SET
         name = EXCLUDED.name,
         art = EXCLUDED.art,
         status = EXCLUDED.status,
         anzahl_positionen = EXCLUDED.anzahl_positionen,
         notiz = EXCLUDED.notiz,
         geaendert_am = EXCLUDED.geaendert_am,
         zuletzt_am = now()
       RETURNING NOT EXISTS (SELECT 1 FROM alt) AS neu,
                 i.status IS DISTINCT FROM (SELECT status FROM alt) AS status_neu,
                 i.geaendert_am IS DISTINCT FROM (SELECT geaendert_am FROM alt) AS stand_neu`,
      [ksKey, iv.fnUuid, iv.name, iv.art, iv.status, iv.anzahlPositionen, iv.notiz,
       iv.erstelltAm, iv.geaendertAm])
    const { neu, status_neu, stand_neu } = r.rows[0]!
    if (neu || status_neu || stand_neu) bewegt++

    /**
     * Die Positionen folgen automatisch — Zeitraum ist das Anlagedatum
     * der Inventur, wie bei Bestellungen das Bestelldatum.
     *
     * SPERRE 'offen', sobald der Kopf neu ist oder ein neues
     * Aenderungsdatum traegt (0170): bis zum 22.12.2026 sperrte der
     * erledigte Posten fuer immer, und eine Zaehlung, die nach dem ersten
     * Abruf weiterging, blieb auf dem alten Stand (43 Inventuren).
     */
    const tag = (iv.erstelltAm ?? k.von).slice(0, 10)
    await folgepostenEinreihen(c, k.markeKey, 'fn:inventurpositionen',
      { uuid: iv.fnUuid, seite: '1' }, tag, 94, neu || stand_neu ? 'offen' : 'alle')
  }

  /**
   * WELCHE SEITEN FOLGEN (0170). Die Liste ist nach Anlagedatum
   * ABSTEIGEND sortiert, Neues steht auf Seite 1.
   *
   *   alle übrigen   auf Seite 1, wenn die wöchentliche volle Runde
   *                  läuft oder FoodNotify mehr Inventuren meldet, als
   *                  wir halten;
   *   die nächste    solange eine Seite Neues oder Geändertes trägt.
   *
   * SPERRE 'offen', nicht 'alle': bis zum 22.12.2026 wurde Seite 2 genau
   * einmal geholt (09.08.2026). An jedem Monatsende entstehen bei Wilma
   * Wunder mehr als 20 Inventuren an einem Tag; was von Seite 1
   * verdrängt war, kam nie an — 17 fehlten, HTTP 200, kein Fehler.
   *
   * VORWÄRTS (2, 3, …): kommt während der Runde eine Inventur dazu,
   * rutschen die anderen nach hinten und werden doppelt gelesen statt
   * übersprungen.
   */
  const folge = (n: number) => folgepostenEinreihen(c, k.markeKey, 'fn:inventuren',
    { ...k.parameter, seite: String(n) }, k.von, 95, 'offen')
  const erpIds = (k.parameter.erpIds ?? '').split(',').filter(Boolean)
  let alle = false
  if (seite.aktuelleSeite === 1) {
    const { rows: [stand] } = await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM core.inventur i JOIN core.kostenstelle ks USING (kostenstelle_key)
        WHERE ks.marke_key = $1 AND ks.erp_id::text = ANY($2::text[])`, [k.markeKey, erpIds])
    alle = k.parameter.runde === 'voll' || (seite.gesamt ?? 0) > Number(stand!.n)
  }
  if (alle) {
    for (let n = 2; n <= seite.gesamtSeiten; n++) await folge(n)
  } else if (bewegt > 0 && seite.aktuelleSeite < seite.gesamtSeiten) {
    await folge(seite.aktuelleSeite + 1)
  }
  return seite.inventuren.length
}

/** Wie viele fachliche Zeilen stecken in der Antwort? */
export function zeilenZaehlen(daten: unknown): number {
  // Eine Seite der Oberflaeche (fn:bestellansicht, 0135): ob sie Zeilen hat,
  // entscheidet der Parser im Lader, nicht die Huelle.
  if (typeof daten === 'string') return daten.length > 0 ? 1 : 0
  const { daten: inhalt } = auspacken(daten)
  if (Array.isArray(inhalt)) return inhalt.length
  if (inhalt === null || inhalt === undefined) return 0
  return istLeer(inhalt) ? 0 : 1
}

export async function fnLaden(k: FnKontext): Promise<number> {
  const zeilen = zeilenZaehlen(k.daten)

  /**
   * Die Leere-Prüfung VOR dem Speichern entscheiden, aber unabhängig davon
   * immer speichern: auch eine verdächtige Antwort gehört in den Raw-Layer —
   * sie ist der Beleg dafür, was der Server gesagt hat.
   */
  // Nicht für den Warenstamm (0157): dessen Lader prüft „0 Produkte, obwohl
  // Bestand" selbst und schärfer (er kennt den Bestand), und eine zweite,
  // allgemeinere Meldung derselben Antwort wäre nur Rauschen.
  // Ebenso nicht für die Rezepte je Betrieb (0166): core.rezept_betrieb_laden prüft dasselbe.
  const verdaechtig = zeilen === 0 && k.ep.key !== 'fn:warenstamm' && k.ep.key !== 'fn:betrieb_rezepte'
    && await kamFrueherEtwas(k)

  /**
   * DIE FORM VOR DEM LADEN PRÜFEN — bisher nur für Rezepturen (Review
   * 15.10.2026). Eine unbekannte Hülle ergäbe dort still [] bzw. null, der
   * Lader löschte die Zutaten und stempelte zutaten_geholt_am. Bei einem
   * Befund: raw sichern, sync.schema_abweichung schreiben, dann werfen — der
   * Posten scheitert sichtbar (Wiedervorlage, später mart.posten_aufgegeben),
   * core bleibt unberührt.
   */
  // Dieselbe Prüfung wie auf dem Token-Weg im Client (src/foodnotify/form.ts, 0160).
  let struktur = fnStrukturFehler(k.ep.key, k.daten)

  const ergebnis = await inTransaktion(async c => {
    await c.query(
      `SELECT core.partition_anlegen('raw.api_antwort', d)
         FROM unnest(ARRAY[current_date, current_date + 1]) AS d`)
    const roh = await c.query<{ id: string }>(
      `INSERT INTO raw.api_antwort
         (quelle, endpunkt, betrieb_enc_id, zeitraum_von, zeitraum_bis, parameter,
          http_status, payload, payload_hash, payload_bytes, lauf_id, zugang)
       VALUES ('foodnotify',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING id`,
      // quelle explizit setzen — der Spalten-Default ist 'lina'.
      // Die Marke steht im parameter-JSON mit drin: raw.api_antwort hat keine
      // Mandantenspalte, und die Antwort selbst verrät ihren Mandanten nicht.
      [k.ep.key, null, k.von, k.bis,
       JSON.stringify({ ...k.parameter, markeKey: k.markeKey }),
       k.httpStatus, JSON.stringify(k.daten), k.hash, k.bytes, k.laufId, k.zugang ?? 'sitzung'])

    if (struktur) {
      await c.query(
        `INSERT INTO sync.schema_abweichung (endpunkt, erwartet, tatsaechlich)
         VALUES ($1, $2, $3)`,
        [k.ep.key, JSON.stringify({ endpunkt: k.ep.key, hinweis: 'gemessene Antwortform' }),
         JSON.stringify({ probleme: [{ pfad: '', problem: `${struktur}. Parameter: ${JSON.stringify(k.parameter)}` }] })])
      return null
    }

    if (verdaechtig) {
      await c.query(
        `INSERT INTO sync.schema_abweichung (endpunkt, erwartet, tatsaechlich)
         SELECT $1::text, $2::jsonb, $3::jsonb
          -- Dieselbe Bestellung nur einmal (0169): 699298 meldete sich bei jeder
          -- Aenderung ihres Listeneintrags neu. NUR hier — bei einer Liste, die
          -- jede Nacht kommt, ist ein zweiter Ausfall ein neuer Befund.
          WHERE NOT ($1::text = 'fn:bestellpositionen' AND EXISTS (
                SELECT 1 FROM sync.schema_abweichung a
                 WHERE a.endpunkt = $1::text AND a.tatsaechlich = $3::jsonb))`,
        [k.ep.key,
         JSON.stringify({ endpunkt: k.ep.key, hinweis: 'Kombination lieferte früher Daten' }),
         JSON.stringify({ probleme: [{
           pfad: '', problem: `HTTP ${k.httpStatus} mit 0 Zeilen — früher kamen hier Daten. ` +
             `Möglicherweise eine neue Antworthülle (der Wilma-Wunder-Fehler). ` +
             `Parameter: ${JSON.stringify(k.parameter)}`,
         }] })])
      log.warn('leere 200er-antwort, kombination lieferte früher daten', {
        endpunkt: k.ep.key, markeKey: k.markeKey, parameter: k.parameter,
      })
    }

    switch (k.ep.key) {
      case 'fn:kostenstellen': {
        const ks = t.kostenstellen(k.daten)
        for (const z of ks) {
          await c.query(
            `INSERT INTO core.kostenstelle
               (marke_key, kostenstelle_id, restaurant_id, erp_id, name, restaurant_name, art)
             VALUES ($1,$2,$3,$4,$5,$6,$7)
             ON CONFLICT (marke_key, kostenstelle_id) DO UPDATE SET
               restaurant_id = EXCLUDED.restaurant_id,
               erp_id = EXCLUDED.erp_id,
               name = EXCLUDED.name,
               restaurant_name = EXCLUDED.restaurant_name,
               -- art nur nachziehen, solange kein Mensch sie bestätigt hat:
               -- eine bestätigte Zuordnung überschreibt keine Ableitung.
               art = CASE WHEN core.kostenstelle.art_bestaetigt
                          THEN core.kostenstelle.art ELSE EXCLUDED.art END,
               zuletzt_am = now()`,
            [k.markeKey, z.kostenstelleId, z.restaurantId, z.erpId, z.name, z.restaurantName, z.art])
        }
        /**
         * Der Anstoß des Backfills: je Kostenstelle mit erpId die ERSTE
         * Bestellseite. NOT EXISTS gegen ALLE Posten (auch erledigte) —
         * beim zweiten Laden der Kostenstellen wird nichts erneut geholt.
         */
        for (const z of ks) {
          await folgepostenEinreihen(c, k.markeKey, 'fn:bestellungen',
            { erpId: String(z.erpId), seite: '1' }, k.von, 90)
        }
        return ks.length
      }

      case 'fn:pos_standorte': {
        const standorte = t.posStandorte(k.daten)
        for (const z of standorte) {
          await c.query(
            `UPDATE core.kostenstelle
                SET connection_id = $3, kassensystem = $4, zuletzt_am = now()
              WHERE marke_key = $1 AND kostenstelle_id = $2`,
            [k.markeKey, z.kostenstelleId, z.connectionId, z.kassensystem])
        }
        return standorte.length
      }

      /**
       * Kassenartikel → Rezept (0155). Eine Antwort je Kassenanbindung, ohne
       * Seiten: sie ist der VOLLSTÄNDIGE Stand dieser Anbindung.
       *
       * Upsert je (Kostenstelle, remoteProductId), NICHT ersetzen: ein Artikel,
       * der nicht mehr geliefert wird, bekommt `fehlt_seit` und bleibt stehen
       * (Muster core.rezept.fehlt_seit). Seine Rezeptzuordnung war einmal
       * richtig, und wer einen älteren Verkauf deutet, braucht sie noch.
       *
       * „Nicht mehr geliefert" heißt: in dieser erfolgreichen Antwort nicht
       * gesehen. Alle gesehenen Zeilen tragen nach dem Upsert
       * zuletzt_gesehen_am = now() — now() ist je Transaktion fest und damit
       * derselbe Zeitpunkt wie raw.api_antwort.abgerufen_am. Ein Abbruch
       * (Zeitgrenze, ECONNRESET, HTTP 5xx) kommt hier nie an: der Client meldet
       * ihn als Fehler, und core bleibt, wie es war.
       */
      case 'fn:pos_artikel': {
        const antwort = pa.posArtikel(k.daten)
        const verbindung = k.parameter.connectionId
        if (!verbindung) throw new Error('fn:pos_artikel ohne connectionId im Posten')
        const ksKey = await kostenstelleKeyNachAnbindung(c, k.markeKey, Number(verbindung))

        /**
         * NULL ARTIKEL, WO GESTERN NOCH WELCHE STANDEN, IST KEIN BESTAND.
         * Die Leere-200er-Regel oben greift hier nicht (zeilenZaehlen zählt das
         * Objekt als eine Zeile). Ohne diese Sperre stünde jeder Artikel der
         * Anbindung ab heute auf „fehlt" — lautlos, wie der Wilma-Wunder-Fehler.
         * Rohantwort und Befund werden gesichert, der Posten scheitert sichtbar.
         */
        if (antwort.artikel.length === 0) {
          const vorher = await c.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM core.pos_artikel
              WHERE kostenstelle_key = $1 AND fehlt_seit IS NULL`, [ksKey])
          const n = Number(vorher.rows[0]?.n ?? 0)
          if (n > 0) {
            struktur = `fn:pos_artikel: Anbindung ${verbindung} liefert 0 Artikel, im Bestand stehen ${n} — `
              + 'nichts als fehlend markiert'
            await c.query(
              `INSERT INTO sync.schema_abweichung (endpunkt, erwartet, tatsaechlich)
               VALUES ($1, $2, $3)`,
              [k.ep.key, JSON.stringify({ endpunkt: k.ep.key, hinweis: 'Anbindung lieferte früher Artikel' }),
               JSON.stringify({ probleme: [{ pfad: 'items', problem: struktur }] })])
            return null
          }
        }

        const rawId = roh.rows[0]?.id ?? null
        await c.query(
          `INSERT INTO core.pos_artikel AS p
             (kostenstelle_key, remote_id, plu, externe_id, name, rezept_fn_id, rezept_titel,
              preis, mwst, ist_ignoriert, wird_synchronisiert, abwesend_seit, name_doppelt,
              name_weicht_ab, raw_id)
           SELECT $1, x.remote_id, x.plu, x.externe_id, x.name, x.rezept_fn_id, x.rezept_titel,
                  x.preis, x.mwst, x.ist_ignoriert, x.wird_synchronisiert, x.abwesend_seit,
                  x.name_doppelt, x.name_weicht_ab, $3
             FROM jsonb_to_recordset($2::jsonb) AS x(
                  remote_id bigint, plu text, externe_id text, name text, rezept_fn_id integer,
                  rezept_titel text, preis numeric, mwst numeric, ist_ignoriert boolean,
                  wird_synchronisiert boolean, abwesend_seit timestamptz, name_doppelt boolean,
                  name_weicht_ab boolean)
           ON CONFLICT (kostenstelle_key, remote_id) DO UPDATE SET
             plu = EXCLUDED.plu,
             externe_id = EXCLUDED.externe_id,
             name = EXCLUDED.name,
             rezept_fn_id = EXCLUDED.rezept_fn_id,
             rezept_titel = EXCLUDED.rezept_titel,
             preis = EXCLUDED.preis,
             mwst = EXCLUDED.mwst,
             ist_ignoriert = EXCLUDED.ist_ignoriert,
             wird_synchronisiert = EXCLUDED.wird_synchronisiert,
             abwesend_seit = EXCLUDED.abwesend_seit,
             name_doppelt = EXCLUDED.name_doppelt,
             name_weicht_ab = EXCLUDED.name_weicht_ab,
             -- Wann sich zuletzt etwas Fachliches geändert hat — vor allem, wann
             -- ein Rezept zugeordnet oder getauscht wurde. Der Verlauf selbst
             -- steht in raw (jede Antwort), nicht hier.
             geaendert_am = CASE
               WHEN (p.plu, p.name, p.rezept_fn_id, p.preis, p.mwst, p.ist_ignoriert,
                     p.abwesend_seit, p.name_weicht_ab, p.fehlt_seit IS NULL)
                    IS DISTINCT FROM
                    (EXCLUDED.plu, EXCLUDED.name, EXCLUDED.rezept_fn_id, EXCLUDED.preis,
                     EXCLUDED.mwst, EXCLUDED.ist_ignoriert, EXCLUDED.abwesend_seit,
                     EXCLUDED.name_weicht_ab, true)
               THEN now() ELSE p.geaendert_am END,
             zuletzt_gesehen_am = now(),
             fehlt_seit = NULL,
             raw_id = EXCLUDED.raw_id`,
          [ksKey, JSON.stringify(antwort.artikel.map(a => ({
            remote_id: a.remoteId, plu: a.plu, externe_id: a.externeId, name: a.name,
            rezept_fn_id: a.rezeptFnId, rezept_titel: a.rezeptTitel, preis: a.preis, mwst: a.mwst,
            ist_ignoriert: a.istIgnoriert, wird_synchronisiert: a.wirdSynchronisiert,
            abwesend_seit: a.abwesendSeit, name_doppelt: a.nameDoppelt, name_weicht_ab: a.nameWeichtAb,
          }))), rawId])

        // Was diese Antwort nicht mehr nennt: fehlt seit jetzt. Nicht löschen.
        await c.query(
          `UPDATE core.pos_artikel SET fehlt_seit = now(), geaendert_am = now()
            WHERE kostenstelle_key = $1 AND fehlt_seit IS NULL AND zuletzt_gesehen_am < now()`,
          [ksKey])

        await c.query(
          `INSERT INTO core.pos_artikel_abruf
             (kostenstelle_key, connection_id, abgerufen_am, artikel, standort, restaurant_id,
              kann_rezepte_anlegen, ingest_hinweise, raw_id)
           VALUES ($1, $2, now(), $3, $4, $5, $6, $7, $8)
           ON CONFLICT (kostenstelle_key) DO UPDATE SET
             connection_id = EXCLUDED.connection_id, abgerufen_am = now(),
             artikel = EXCLUDED.artikel, standort = EXCLUDED.standort,
             restaurant_id = EXCLUDED.restaurant_id,
             kann_rezepte_anlegen = EXCLUDED.kann_rezepte_anlegen,
             ingest_hinweise = EXCLUDED.ingest_hinweise, raw_id = EXCLUDED.raw_id`,
          [ksKey, Number(verbindung), antwort.artikel.length, antwort.standort, antwort.restaurantId,
           antwort.kannRezepteAnlegen, antwort.ingestHinweise, rawId])
        return antwort.artikel.length
      }

      /**
       * Warenstamm mit Listenpreis (0157). Geladen wird IN SQL
       * (core.warenstamm_laden): dieselbe Funktion baut core aus raw neu auf
       * (core.warenstamm_neu_aufbauen), und der Verlauf des Listenpreises
       * entsteht nur aus der Reihenfolge der Antworten — eine zweite Fassung
       * in TypeScript liefe auseinander.
       *
       * Die Rohantwort steht oben in DIESER Transaktion; `abgerufen_am = now()`
       * findet sie in ihrer Partition (now() ist je Transaktion fest und der
       * Spaltenstandard). Ein Abbruch (Zeitgrenze, ECONNRESET, HTTP 5xx) kommt
       * hier nie an: der Client meldet ihn als Fehler, core bleibt, wie es war.
       *
       * Ein Befund der Funktion (Seite kürzer als gemeldet, 0 Produkte bei
       * vorhandenem Bestand, fremde Form) heißt: NICHTS geschrieben. Dann wie
       * bei einer fremden Form — Befund nach sync.schema_abweichung, der
       * Posten scheitert sichtbar.
       */
      case 'fn:warenstamm': {
        const r = await c.query<{ e: { befund?: string; produkte?: number; seite?: number; seiten?: number } }>(
          `SELECT core.warenstamm_laden(a.id, a.abgerufen_am) AS e
             FROM raw.api_antwort a
            WHERE a.id = $1 AND a.abgerufen_am = now()`,
          [roh.rows[0]?.id])
        const e = r.rows[0]?.e
        if (!e) throw new Error('fn:warenstamm: die eben gesicherte Rohantwort wurde nicht wiedergefunden')
        if (e.befund) {
          struktur = e.befund
          await c.query(
            `INSERT INTO sync.schema_abweichung (endpunkt, erwartet, tatsaechlich)
             VALUES ($1, $2, $3)`,
            [k.ep.key, JSON.stringify({ endpunkt: k.ep.key, hinweis: 'vollständige Seite der gemessenen Form' }),
             JSON.stringify({ probleme: [{ pfad: 'payload.data', problem: `${e.befund}. Parameter: ${JSON.stringify(k.parameter)}` }] })])
          return null
        }
        /**
         * SEITE 1 REIHT DIE ÜBRIGEN EIN — heute gibt es keine (page_size 1000;
         * gemessen 206 Produkte an 7984, 746 im Testrestaurant). Meldet FoodNotify mehr, kommen
         * sie im selben Lauf, und erst wenn alle da sind, gilt der Abzug als
         * vollständig (core.ware_stand_abruf). Sperre 'offen': morgen soll
         * dieselbe Seite wieder geholt werden dürfen.
         */
        if (e.seite === 1 && (e.seiten ?? 1) > 1) {
          for (let n = 2; n <= e.seiten!; n++) {
            await folgepostenEinreihen(c, k.markeKey, 'fn:warenstamm',
              { erpId: String(k.parameter.erpId), seite: String(n) }, k.von, k.ep.prioritaet, 'offen', false)
          }
        }
        return e.produkte ?? 0
      }

      /**
       * Rezepte je Betrieb (0166). Geladen IN SQL (core.rezept_betrieb_laden),
       * wie der Warenstamm: derselbe Weg baut core aus raw neu auf
       * (core.rezept_betrieb_neu_aufbauen). Ein Befund (fremde Form, doppelte
       * recipeId, 0 Rezepte bei vorhandenem Bestand) heißt: NICHTS geschrieben —
       * Befund nach sync.schema_abweichung, der Posten scheitert sichtbar.
       */
      case 'fn:betrieb_rezepte': {
        const r = await c.query<{ e: { befund?: string; rezepte?: number } }>(
          `SELECT core.rezept_betrieb_laden(a.id, a.abgerufen_am) AS e
             FROM raw.api_antwort a
            WHERE a.id = $1 AND a.abgerufen_am = now()`,
          [roh.rows[0]?.id])
        const e = r.rows[0]?.e
        if (!e) throw new Error('fn:betrieb_rezepte: die eben gesicherte Rohantwort wurde nicht wiedergefunden')
        if (e.befund) {
          struktur = e.befund
          await c.query(
            `INSERT INTO sync.schema_abweichung (endpunkt, erwartet, tatsaechlich)
             VALUES ($1, $2, $3)`,
            [k.ep.key, JSON.stringify({ endpunkt: k.ep.key, hinweis: 'Liste {recipeId, restaurantId}, je Rezept einmal' }),
             JSON.stringify({ probleme: [{ pfad: '', problem: `${e.befund}. Parameter: ${JSON.stringify(k.parameter)}` }] })])
          return null
        }
        return e.rezepte ?? 0
      }

      case 'fn:bestellungen': {
        const seite = t.bestellliste(k.daten)
        const erpId = k.parameter.erpId
        if (!erpId) throw new Error('fn:bestellungen ohne erpId im Posten')
        const ksKey = await kostenstelleKey(c, k.markeKey, Number(erpId))

        for (const b of seite.bestellungen) {
          /**
           * DER FINGERABDRUCK ENTSCHEIDET, OB DAS DETAIL GEHOLT WIRD (0098).
           *
           * `RETURNING` liefert nach dem Upsert den NEUEN Listenstand gegen
           * den ALTEN Detailstand — genau die Frage, die hier zu beantworten
           * ist. Bei einer neuen Bestellung ist detail_fingerabdruck NULL,
           * `IS DISTINCT FROM` also wahr, und das Detail wird geholt wie
           * bisher.
           */
          const r = await c.query(
            `INSERT INTO core.bestellung
               (kostenstelle_key, fn_id, bestellnummer, bestellt_am, status,
                listen_fingerabdruck)
             VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (kostenstelle_key, fn_id) DO UPDATE SET
               bestellnummer = EXCLUDED.bestellnummer,
               bestellt_am = EXCLUDED.bestellt_am,
               status = EXCLUDED.status,
               listen_fingerabdruck = EXCLUDED.listen_fingerabdruck
             RETURNING (listen_fingerabdruck IS DISTINCT FROM detail_fingerabdruck)
                       AS veraltet`,
            [ksKey, b.fnId, b.bestellnummer, b.bestelltAm, b.status, b.fingerabdruck])
          const veraltet = r.rows[0]?.veraltet === true
          /**
           * Kopf und Positionen je Bestellung. Der Zeitraum des Postens ist
           * das BESTELLDATUM — damit zeigt der Fortschritt, in welchem Jahr
           * der Backfill gerade steckt, statt überall "heute" zu melden.
           */
          const tag = (b.bestelltAm ?? k.von).slice(0, 10)
          const p = { erpId: String(erpId), orderId: b.fnId }
          /**
           * Priorität 89 — VOR den Seiten (90), nicht dahinter.
           *
           * posten_holen sortiert primär nach prioritaet. Lagen die Details
           * hinter den Seiten, arbeitete der Worker erst alle ~30.000 Seiten
           * ab, ehe er die erste Bestellung im Detail holte: nach Stunden
           * standen 17.077 Bestellköpfe ohne Lieferant, ohne Summe und ohne
           * eine einzige Position in core (gemessen 02.08.2026). Die Liste
           * liefert nur Nummer und Datum — der Gewinn steckt im Detail.
           * Vorn heißt: eine Seite bringt 25 Bestellungen, die vollständig
           * geladen werden, bevor die nächste Seite folgt.
           */
          /**
           * SPERRMODUS 'offen' UND NICHT 'alle' — seit Migration 0098.
           *
           * 'alle' hiess: je Bestellung genau ein Detailabruf, fuer immer.
           * Das war fuer den Backfill richtig und hat als laufender Abgleich
           * dazu gefuehrt, dass `bestelldetailsAuffrischen()` an der Sperre
           * vorbei einreihen musste — und weil dort niemand wusste, WAS sich
           * geaendert hat, holte es pauschal alles der letzten 45 Tage.
           *
           * Jetzt entscheidet der Fingerabdruck, und die Sperre muss nur noch
           * verhindern, dass derselbe Abruf zweimal GLEICHZEITIG in der
           * Schlange steht. Das ist genau 'offen'.
           */
          if (veraltet) {
            await folgepostenEinreihen(c, k.markeKey, 'fn:bestellung', p, tag, 89, 'offen')
            await folgepostenEinreihen(c, k.markeKey, 'fn:bestellpositionen', p, tag, 89, 'offen')
          }
        }

        /**
         * SEITE 1 REIHT ALLE ÜBRIGEN SEITEN EIN — RÜCKWÄRTS.
         *
         * Die Sortierung der Abfrage bleibt AUFSTEIGEND (order_direction=ASC,
         * siehe endpunkte.ts): nur so sind Seiteninhalte stabil, während der
         * Backfill läuft — neue Bestellungen entstehen auf NEUEN Seiten am
         * Ende, nichts verschiebt sich. Abgearbeitet wird aber von der
         * LETZTEN Seite zurück: dort stehen die neuesten Bestellungen, und
         * die will die Auswertung zuerst (Entscheidung Eugene, 02.08.2026 —
         * aktuelle Preise vor der Historie).
         *
         * posten_holen ordnet bei gleicher Priorität nach posten_id, also
         * nach Einreihreihenfolge — page_count zuerst eingereiht heißt
         * page_count zuerst geholt. Vorher lief hier eine Kette (jede Seite
         * reiht die nächste ein); das Einreihen aller Seiten auf einmal
         * macht zudem den Gesamtumfang sofort in der Schlange sichtbar.
         *
         * Was dabei bewusst offen bleibt: Seiten, die erst NACH diesem
         * Seite-1-Aufruf entstehen (neue Bestellungen), kennt niemand. Sie
         * holt der spätere laufende Abgleich — nicht diese Kette.
         */
        if (seite.aktuelleSeite === 1) {
          for (let n = seite.gesamtSeiten; n >= 2; n--) {
            await folgepostenEinreihen(c, k.markeKey, 'fn:bestellungen',
              { erpId: String(erpId), seite: String(n) }, k.von, 90)
          }
        }
        return seite.bestellungen.length
      }

      case 'fn:bestellung': {
        const kopf = t.bestellkopf(k.daten)
        const erpId = k.parameter.erpId
        const orderId = k.parameter.orderId
        if (!erpId || !orderId) throw new Error('fn:bestellung ohne erpId/orderId im Posten')
        const ksKey = await kostenstelleKey(c, k.markeKey, Number(erpId))

        let lieferantKey: number | null = null
        if (kopf.lieferant) {
          const r = await c.query(
            `INSERT INTO core.lieferant (marke_key, fn_id, name) VALUES ($1,$2,$3)
             ON CONFLICT (marke_key, fn_id) DO UPDATE SET name = EXCLUDED.name
             RETURNING lieferant_key`,
            [k.markeKey, kopf.lieferant.fnId, kopf.lieferant.name])
          lieferantKey = Number(r.rows[0].lieferant_key)
        }

        await c.query(
          `INSERT INTO core.bestellung
             (kostenstelle_key, fn_id, bestellnummer, lieferant_key, bestellt_am,
              geliefert_am, status, summe, beleg_nummer, beleg_datum, kommentar,
              ansicht_nr, artikel_anzahl, detail_geholt_am)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now())
           ON CONFLICT (kostenstelle_key, fn_id) DO UPDATE SET
             bestellnummer = coalesce(EXCLUDED.bestellnummer, core.bestellung.bestellnummer),
             lieferant_key = coalesce(EXCLUDED.lieferant_key, core.bestellung.lieferant_key),
             bestellt_am   = coalesce(EXCLUDED.bestellt_am,   core.bestellung.bestellt_am),
             geliefert_am  = EXCLUDED.geliefert_am,
             status        = coalesce(EXCLUDED.status,        core.bestellung.status),
             summe         = EXCLUDED.summe,
             beleg_nummer  = EXCLUDED.beleg_nummer,
             beleg_datum   = EXCLUDED.beleg_datum,
             kommentar     = EXCLUDED.kommentar,
             -- Fuer den Ersatzweg ueber die Bestellansicht (0135).
             ansicht_nr     = coalesce(EXCLUDED.ansicht_nr, core.bestellung.ansicht_nr),
             artikel_anzahl = EXCLUDED.artikel_anzahl,
             -- Der Stempel des Auffrischens (0072). Er steht NUR hier, weil nur
             -- dieser Endpunkt Liefermenge, Lieferdatum und Preisstand bringt —
             -- der Listen-Upsert bei fn:bestellungen frischt allein den Status
             -- auf und darf deshalb nicht so tun, als sei das Detail geholt.
             detail_geholt_am = now(),
             -- UND FUER WELCHEN LISTENSTAND (0098). Damit ist beantwortbar,
             -- ob das Detail zum letzten Listeneintrag passt — die Frage, an
             -- der seit heute der naechste Abruf haengt.
             --
             -- Genommen wird der Stand, der JETZT in der Zeile steht. Das
             -- setzt voraus, dass die Liste dieser Kostenstelle waehrend
             -- eines Laufs nicht zweimal gelesen wird; sie wird es nicht
             -- (ein Posten je Seite und Lauf). Waere es anders, bliebe eine
             -- Aenderung bis zur naechsten haengen — sichtbar in
             -- mart.bestelldetail_offen, nicht verloren.
             detail_fingerabdruck = core.bestellung.listen_fingerabdruck`,
          [ksKey, orderId, kopf.bestellnummer, lieferantKey, kopf.bestelltAm,
           kopf.geliefertAm, kopf.status, kopf.summe, kopf.belegNummer,
           kopf.belegDatum, kopf.kommentar, kopf.ansichtNr, kopf.artikelAnzahl])
        return 1
      }

      case 'fn:bestellpositionen': {
        const positionen = t.bestellpositionen(k.daten)
        const erpId = k.parameter.erpId
        const orderId = k.parameter.orderId
        if (!erpId || !orderId) throw new Error('fn:bestellpositionen ohne erpId/orderId im Posten')
        const ksKey = await kostenstelleKey(c, k.markeKey, Number(erpId))

        const kopf = await c.query(
          `SELECT bestellung_key FROM core.bestellung
            WHERE kostenstelle_key = $1 AND fn_id = $2`, [ksKey, orderId])
        if (kopf.rows.length === 0) {
          // Positionen ohne Kopf gibt es nicht: der Kopf kommt aus derselben
          // Seite, die diesen Posten eingereiht hat. Fehlt er, ist etwas
          // grundsätzlich schief — werfen, damit es auffällt.
          throw new Error(`Bestellung ${orderId} (erpId ${erpId}) nicht in core.bestellung`)
        }
        const bestellungKey = Number(kopf.rows[0].bestellung_key)

        /**
         * Ersetzen statt upsert: die Antwort ist der VOLLSTÄNDIGE Stand der
         * Positionen. Eine gelöschte Position bliebe beim Upsert für immer
         * stehen — und Transaktion heißt: nie ein halber Stand sichtbar.
         */
        await c.query(`DELETE FROM core.bestellposition WHERE bestellung_key = $1`, [bestellungKey])
        for (const p of positionen) {
          /**
           * Die Ware zuerst über FoodNotifys eigene Nummer, ersatzweise
           * über die des Lieferanten. Die Quelle wird MITGESCHRIEBEN: es
           * sind zwei Nummernräume, und dieselbe Zahl kann in beiden
           * etwas anderes bedeuten.
           *
           * Ohne den Rückfall bliebe fast jede fünfte Position ohne Ware
           * — 55.408 von 310.761, gemessen am 03.08.2026.
           */
          const ware = p.wareFnId
            ? await wareKey(c, k.markeKey, 'concrete_product', p.wareFnId, p.wareName ?? p.name)
            : p.lieferantenNr
              ? await wareKey(c, k.markeKey, 'lieferant', p.lieferantenNr, p.name)
              : null
          await c.query(
            `INSERT INTO core.bestellposition
               (bestellung_key, fn_id, ware_key, name, menge, gebinde_menge, einheit,
                gesamt_menge, einzelpreis, preis_je_einheit, menge_unstimmig,
                lieferanten_nr, summe_preis, neuer_preis, preis_abweichend, ersetzt)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
            [bestellungKey, p.fnId, ware, p.name, p.menge, p.gebindeMenge, p.einheit,
             p.gesamtMenge, p.einzelpreis, p.preisJeEinheit, p.mengeUnstimmig,
             p.lieferantenNr, p.summePreis, p.neuerPreis,
             p.preisAbweichend, p.ersetzt])
        }
        return positionen.length
      }

      /**
       * Der Ersatzweg (0135): die Bestellansicht der Oberflaeche, wenn
       * /change mit HTTP 500 scheitert. Eingereiht nur von
       * bestellansichtenNachziehen() (src/sync/nachfuellen.ts).
       *
       * DREI SPERREN, BEVOR ETWAS GESCHRIEBEN WIRD:
       *   1. Die Seite muss genau so viele Zeilen haben wie der Bestellkopf
       *      Artikel (artikel_anzahl). Die Seitensumme taugt nicht — sie ist
       *      brutto und enthaelt Pfand.
       *   2. Hat die Bestellung inzwischen Schnittstellen-Positionen, gewinnen
       *      die: sie tragen fn_id, Ware und Inhalt. Die Ansicht wird dann
       *      verworfen, nicht gemischt.
       *   3. Ohne Bestellkopf kein Laden — wie bei /change.
       */
      case 'fn:bestellansicht': {
        if (typeof k.daten !== 'string') throw new Error('fn:bestellansicht: Antwort ist kein HTML-Text')
        const ansicht = bestellansichtLesen(k.daten)
        const erpId = k.parameter.erpId
        const orderId = k.parameter.orderId
        if (!erpId || !orderId) throw new Error('fn:bestellansicht ohne erpId/orderId im Posten')
        const ksKey = await kostenstelleKey(c, k.markeKey, Number(erpId))

        const kopf = await c.query(
          `SELECT b.bestellung_key, b.artikel_anzahl, b.listen_fingerabdruck,
                  EXISTS (SELECT 1 FROM core.bestellposition p
                           WHERE p.bestellung_key = b.bestellung_key
                             AND p.quelle = 'schnittstelle') AS hat_schnittstelle
             FROM core.bestellung b
            WHERE b.kostenstelle_key = $1 AND b.fn_id = $2`, [ksKey, orderId])
        if (kopf.rows.length === 0) throw new Error(`Bestellung ${orderId} (erpId ${erpId}) nicht in core.bestellung`)
        const b = kopf.rows[0]
        if (b.hat_schnittstelle) {
          log.info('bestellansicht verworfen — die schnittstelle hat inzwischen geliefert', { erpId, orderId })
          return 0
        }
        if (b.artikel_anzahl === null) {
          throw new Error(`fn:bestellansicht ${orderId}: artikel_anzahl im Bestellkopf fehlt — ohne sie ist die Seite nicht pruefbar`)
        }
        if (Number(b.artikel_anzahl) !== ansicht.positionen.length) {
          throw new Error(`fn:bestellansicht ${orderId}: Seite hat ${ansicht.positionen.length} Zeilen, `
            + `der Bestellkopf ${b.artikel_anzahl} Artikel — nichts geladen`)
        }
        const bestellungKey = Number(b.bestellung_key)

        await c.query(`DELETE FROM core.bestellposition WHERE bestellung_key = $1`, [bestellungKey])
        for (const p of ansicht.positionen) {
          /**
           * INHALT UND BASISEINHEIT ENTLEHNEN. Die Seite nennt „3 EIM (1 x
           * EIM / Art.)", aber nicht, dass ein Eimer 3 kg sind. Die juengste
           * Schnittstellen-Position derselben Marke, Artikelnummer und
           * Gebindegroesse weiss es — und ihre Ware ist die richtige, auch
           * wenn sie ueber FoodNotifys eigene Nummer (concrete_product)
           * angelegt wurde. Nur belastbare Vorbilder (menge_unstimmig = false).
           */
          const vorbild = p.lieferantenNr ? await c.query(
            `SELECT bp.ware_key, bp.einheit,
                    bp.gesamt_menge / (bp.menge * bp.gebinde_menge) AS inhalt
               FROM core.bestellposition bp
               JOIN core.bestellung bb    ON bb.bestellung_key = bp.bestellung_key
               JOIN core.kostenstelle kk  ON kk.kostenstelle_key = bb.kostenstelle_key
              WHERE kk.marke_key = $1 AND bp.lieferanten_nr = $2 AND bp.gebinde_menge = $3
                AND bp.quelle = 'schnittstelle' AND NOT bp.menge_unstimmig
                AND bp.menge > 0 AND bp.gebinde_menge > 0 AND bp.gesamt_menge > 0
              ORDER BY bb.bestellt_am DESC NULLS LAST
              LIMIT 1`, [k.markeKey, p.lieferantenNr, p.gebindeMenge]) : { rows: [] as any[] }
          const v = vorbild.rows[0]
          const inhalt = v ? Number(v.inhalt) : null
          const gesamt = inhalt !== null && Number.isFinite(inhalt)
            ? Math.round(p.menge * p.gebindeMenge * inhalt * 1e6) / 1e6 : null
          const ware = v?.ware_key != null ? Number(v.ware_key)
            : p.lieferantenNr ? await wareKey(c, k.markeKey, 'lieferant', p.lieferantenNr, p.name) : null
          await c.query(
            `INSERT INTO core.bestellposition
               (bestellung_key, fn_id, ware_key, name, menge, gebinde_menge, einheit,
                gesamt_menge, einzelpreis, preis_je_einheit, menge_unstimmig,
                lieferanten_nr, summe_preis, neuer_preis, preis_abweichend, ersetzt,
                quelle, inhalt_entlehnt)
             VALUES ($1,NULL,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NULL,false,false,'ansicht',$13)`,
            [bestellungKey, ware, p.name, p.menge, p.gebindeMenge, v?.einheit ?? null,
             gesamt, p.menge > 0 ? Math.round(p.summe / p.menge * 1e6) / 1e6 : null,
             gesamt && gesamt > 0 ? Math.round(p.summe / gesamt * 1e6) / 1e6 : null,
             !(gesamt && gesamt > 0),
             p.lieferantenNr, p.summe, v != null])
        }

        await c.query(
          `UPDATE core.bestellung SET ansicht_fingerabdruck = listen_fingerabdruck
            WHERE bestellung_key = $1`, [bestellungKey])
        /**
         * Der gescheiterte Positionsabruf ist damit kein offener Fehler mehr:
         * 'ersatzweg' — nicht wiederbelebt, nicht in mart.posten_aufgegeben.
         * Posten in Arbeit bleiben unberuehrt. Aendert sich die Bestellung,
         * reiht fn:bestellungen einen neuen /change-Posten ein; scheitert der
         * wieder, kommt die Ansicht erneut.
         */
        await c.query(
          `UPDATE sync.warteschlange
              SET erledigt_am = coalesce(erledigt_am, now()), ergebnis = 'ersatzweg'
            WHERE endpunkt = 'fn:bestellpositionen' AND marke_key = $1
              AND parameter->>'erpId' = $2 AND parameter->>'orderId' = $3
              AND in_arbeit_seit IS NULL
              AND (erledigt_am IS NULL OR ergebnis = 'aufgegeben')`,
          [k.markeKey, String(erpId), String(orderId)])
        return ansicht.positionen.length
      }

      /**
       * B1 · Inventuren (plan-foodnotify.md Stufe 4) — lohnend fast nur bei
       * Wilma Wunder (275 Stück). Anders als bei Bestellungen bündelt EIN
       * Aufruf ALLE Kostenstellen der Marke (erpIds[]); die Kostenstelle
       * wird deshalb je ZEILE aufgelöst, nicht aus dem Posten-Parameter.
       */
      case 'fn:inventuren': {
        return await inventurenLaden(c, k)
      }

      case 'fn:inventurpositionen': {
        const seite = inv.inventurpositionen(k.daten)
        const positionen = seite.positionen
        const uuid = k.parameter.uuid
        if (!uuid) throw new Error('fn:inventurpositionen ohne uuid im Posten')

        const kopf = await c.query(
          `SELECT i.inventur_key FROM core.inventur i
             JOIN core.kostenstelle ks USING (kostenstelle_key)
            WHERE ks.marke_key = $1 AND i.fn_uuid = $2`,
          [k.markeKey, uuid])
        if (kopf.rows.length === 0) {
          // Positionen ohne Kopf gibt es nicht: der Kopf kommt aus derselben
          // Liste, die diesen Posten eingereiht hat (wie bei Bestellungen).
          throw new Error(`Inventur ${uuid} (marke_key ${k.markeKey}) nicht in core.inventur`)
        }
        const inventurKey = Number(kopf.rows[0].inventur_key)

        /**
         * Ersetzen statt upsert — die Antwort ist der VOLLSTÄNDIGE Stand der
         * Zählung (wie core.bestellposition).
         *
         * NUR AUF SEITE 1. Seit dieser Endpunkt blättert (13.08.2026), wäre
         * ein Löschen je Seite der teuerste Fehler dieser Änderung: Seite 2
         * löschte, was Seite 1 gerade geschrieben hat, und am Ende stünden
         * genau die letzten 17 Positionen einer 817er-Inventur in der
         * Datenbank. Das sähe aus wie eine sehr kleine Inventur — wieder
         * lautlos, wieder plausibel, und schlimmer als der Fehler davor.
         *
         * Warum das trägt: Seite 1 reiht die Folgeseiten unten in DERSELBEN
         * Transaktion ein. Entweder ist gelöscht UND die Kette steht, oder
         * nichts von beidem.
         */
        if (seite.aktuelleSeite === 1) {
          await c.query(`DELETE FROM core.inventurposition WHERE inventur_key = $1`, [inventurKey])
        }
        for (const p of positionen) {
          // shopArticleId ist eine LIEFERANTEN-Artikelnummer — quelle
          // 'lieferant', wie core.bestellposition.lieferanten_nr. NICHT
          // 'concrete_product': plan-foodnotify.md warnt ausdrücklich davor,
          // diesen Schlüssel mit core.artikel zu verwechseln.
          const ware = p.lieferantenNr
            ? await wareKey(c, k.markeKey, 'lieferant', p.lieferantenNr, p.name)
            : null
          await c.query(
            `INSERT INTO core.inventurposition
               (inventur_key, fn_id, ware_key, name, shop_name, basis_einheit,
                soll_menge, gezaehlt_menge, nachzaehlung_menge, preis_je_basiseinheit)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
            [inventurKey, p.fnId, ware, p.name, p.shopName, p.basisEinheit,
             p.sollMenge, p.gezaehlteMenge, p.nachzaehlungMenge, p.preisJeBasiseinheit])
        }

        /**
         * Seite 1 reiht alle übrigen Seiten ein — genauso gebaut wie bei
         * fn:bestellungen und fn:inventuren, nicht anders. RÜCKWÄRTS, damit
         * `posten_holen()` (Priorität, dann posten_id) sie in derselben
         * Reihenfolge abarbeitet wie dort.
         *
         * Zeitraum ist der des auslösenden Postens: alle Seiten einer
         * Inventur gehören zu deren Anlagedatum, nicht zu heute.
         *
         * SPERRMODUS 'offen' — der
         * Grund steht ausführlich bei `folgepostenEinreihen()`. Kurz: eine
         * Inventur wird MEHRFACH nachgezogen (jede Kopfänderung löst einen
         * Zyklus aus), und mit der Alle-Posten-Sperre bliebe ab dem zweiten
         * Zyklus alles ab Seite 2 für immer aus. Wir hielten 800 statt
         * 1.426, und der Lauf löschte und lüde Seite 1 jede Nacht neu.
         */
        if (seite.aktuelleSeite === 1) {
          for (let n = seite.gesamtSeiten; n >= 2; n--) {
            await folgepostenEinreihen(c, k.markeKey, 'fn:inventurpositionen',
              { uuid, seite: String(n) }, k.von, 94, 'offen')
          }
        }
        return positionen.length
      }

      /**
       * Rezepturen (0132, docs/plan-rezepturen.md). ZWEI WEGE, unterschieden
       * am Posten (`k.nachladen`), nicht an der Uhr — Entscheidung Eugene,
       * 15.10.2026:
       *
       *   Tagesgeschäft (nachladen = false, Phase A): Seite 1 jeden Tag, dann
       *     die nächste Seite, solange eine Seite NEUE Rezepte trägt (die Liste
       *     ist nach createdAt absteigend sortiert, das Neueste vorn). Für neue
       *     Rezepte Zutaten und Meta, sofort, ohne Grenze.
       *   Nachladen (nachladen = true, Phase C): die volle Listenrunde einmal
       *     je Woche (`runde: 'voll'`, Seite 1 reiht alle übrigen ein), der
       *     erste Abzug und der Umlauf (rezepteNachfuellen()).
       */
      case 'fn:rezepte': {
        const { rezepte, seiten } = rz.rezeptliste(k.daten)
        const voll = k.parameter.runde === 'voll'
        const nachladen = k.nachladen === true || voll
        let neue = 0
        for (const r of rezepte) {
          const st = await rezeptSchreiben(c, k.markeKey, r, true)
          if (st.neu) neue++
          // Neue Rezepte sofort vollständig — im Weg, auf dem sie gefunden wurden.
          if (st.neu) await rezeptDetailsEinreihen(c, k.markeKey, r.fnId, false, k.von, nachladen)
        }
        await unterrezeptKeysNachziehen(c, k.markeKey, rezepte.map(r => r.fnId))

        if (seiten.aktuelleSeite === 1) {
          await c.query(
            `INSERT INTO core.rezept_liste_stand (marke_key, rezepte_gesamt, seiten, seite1_am, volle_runde_am)
             VALUES ($1, $2, $3, now(), CASE WHEN $4 THEN now() END)
             ON CONFLICT (marke_key) DO UPDATE SET
               rezepte_gesamt = EXCLUDED.rezepte_gesamt, seiten = EXCLUDED.seiten,
               seite1_am = now(),
               volle_runde_am = coalesce(EXCLUDED.volle_runde_am, core.rezept_liste_stand.volle_runde_am)`,
            [k.markeKey, seiten.gesamt, seiten.gesamtSeiten, voll])
        }

        if (voll) {
          /**
           * Die volle Runde: Seite 1 reiht alle übrigen ein. SPERRE 'offen':
           * die Runde kommt jede Woche wieder, ein erledigter Posten der
           * Vorwoche darf sie nicht sperren (der Einmalabruf-Fehler aus 0098).
           */
          if (seiten.aktuelleSeite === 1) {
            for (let n = 2; n <= seiten.gesamtSeiten; n++) {
              await folgepostenEinreihen(c, k.markeKey, 'fn:rezepte',
                { seite: String(n), runde: 'voll' }, k.von, 40, 'offen', true)
            }
          }
          /**
           * IST DIE RUNDE ABGESCHLOSSEN? Ja, wenn außer dieser Seite (die der
           * Worker erst nach dem Laden quittiert) keine Seite der Runde mehr
           * offen ist. Erst dann gilt die Liste als einmal ganz gelesen — daran
           * hängen „aus der Liste verschwunden", der Kopf im Umlauf und das
           * Weiterblättern des Tagesgeschäfts (Review 15.10.2026).
           */
          const offen = await c.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM sync.warteschlange
              WHERE endpunkt = 'fn:rezepte' AND marke_key = $1 AND erledigt_am IS NULL
                AND parameter->>'runde' = 'voll' AND parameter <> $2::jsonb`,
            [k.markeKey, JSON.stringify(k.parameter)])
          if (Number(offen.rows[0]?.n ?? 0) === 0) {
            await c.query(
              `UPDATE core.rezept_liste_stand
                  SET volle_runde_fertig_beginn = volle_runde_am, volle_runde_fertig_ende = now()
                WHERE marke_key = $1 AND volle_runde_am IS NOT NULL`, [k.markeKey])
          }
        } else if (neue > 0 && seiten.aktuelleSeite < seiten.gesamtSeiten) {
          /**
           * Das Tagesgeschäft blättert weiter, solange eine Seite neue Rezepte
           * trägt — ABER NUR, wenn eine volle Runde die Liste schon einmal ganz
           * gelesen hat. ~~„solange die Marke noch gar keine Rezepte kennt"~~
           * reichte nicht (Review 15.10.2026): kennt eine Marke nach Nacht 1
           * nur Seite 1, wäre ab Nacht 2 jede weitere Seite „neu" gewesen, und
           * alle 507 Wilma-Wunder-Seiten samt Details liefen in Phase A. Vorher
           * holt das Tagesgeschäft nur die neuen Rezepte von Seite 1; der Rest
           * ist der erste Abzug in Phase C.
           *
           * Dazu ein harter Deckel (REZEPT_TAGESGESCHAEFT_SEITEN) als Sicherung.
           * Wird er erreicht, steht es in core.rezept_liste_stand — sichtbar,
           * nicht nur im Log (Regel 10).
           */
          const st = await c.query<{ fertig: boolean }>(
            `SELECT volle_runde_fertig_ende IS NOT NULL AS fertig
               FROM core.rezept_liste_stand WHERE marke_key = $1`, [k.markeKey])
          if (st.rows[0]?.fertig === true) {
            if (seiten.aktuelleSeite < config.REZEPT_TAGESGESCHAEFT_SEITEN) {
              await folgepostenEinreihen(c, k.markeKey, 'fn:rezepte',
                { seite: String(seiten.aktuelleSeite + 1) }, k.von, 40, 'offen', false)
            } else {
              await c.query(
                `UPDATE core.rezept_liste_stand SET tagesgeschaeft_gedeckelt_am = now() WHERE marke_key = $1`,
                [k.markeKey])
              log.warn('rezepte: tagesgeschaeft am seitendeckel, die volle runde holt den rest', {
                markeKey: k.markeKey, seite: seiten.aktuelleSeite, deckel: config.REZEPT_TAGESGESCHAEFT_SEITEN,
              })
            }
          }
        }
        return rezepte.length
      }

      case 'fn:rezept': {
        const kopf = rz.rezeptKopf(k.daten)
        if (!kopf) throw new Error(`fn:rezept ${k.parameter.rezeptId}: Antwort ohne Rezept-ID`)
        if (String(kopf.fnId) !== k.parameter.rezeptId) {
          throw new Error(`fn:rezept: angefragt ${k.parameter.rezeptId}, geliefert ${kopf.fnId}`)
        }
        // in_liste bleibt, was es war: ein Listenrezept, das auch über einen
        // Verweis kommt, wird dadurch nicht zum "nur über Verweis".
        const st = await rezeptSchreiben(c, k.markeKey, kopf, false)
        if (st.ohneZutaten) {
          await rezeptDetailsEinreihen(c, k.markeKey, kopf.fnId, false, k.von, k.nachladen === true)
        }
        await unterrezeptKeysNachziehen(c, k.markeKey, [kopf.fnId])
        return 1
      }

      case 'fn:rezept_zutaten': {
        const zutaten = rz.rezeptZutaten(k.daten)
        const rezeptKey = await rezeptKeyVon(c, k.markeKey, k.parameter.rezeptId)

        /**
         * ERSETZEN, nicht upsert — die Antwort ist der vollständige Stand des
         * Rezepts. Eine gestrichene Zutat bliebe beim Upsert für immer
         * stehen. In derselben Transaktion wie raw: nie ein halbes Rezept.
         */
        await c.query(`DELETE FROM core.zutat WHERE rezept_key = $1`, [rezeptKey])
        for (const z of zutaten) {
          await c.query(
            `INSERT INTO core.zutat
               (rezept_key, fn_id, position, art, name, artikelnummer, sub_rezept_key,
                sub_rezept_fn_id, menge, einheit, kosten, lieferant_name, lieferant_fn_id, gruppe,
                basis_menge, basis_einheit)
             VALUES ($1,$2,$3,$4,$5,$6,
                     (SELECT u.rezept_key FROM core.rezept u WHERE u.marke_key = $13 AND u.fn_id = $7),
                     $7,$8,$9,$10,$11,$12,$14,$15,$16)`,
            [rezeptKey, z.fnId, z.position, z.art, z.name, z.artikelnummer, z.subRezeptFnId,
             z.menge, z.einheit, z.kosten, z.lieferantName, z.lieferantFnId, k.markeKey, z.gruppe,
             z.basisMenge, z.basisEinheit])
        }
        await c.query(
          `UPDATE core.rezept SET zutaten_geholt_am = now(), fehlt_seit = NULL WHERE rezept_key = $1`, [rezeptKey])

        /**
         * VERWEISE OHNE REZEPT EINZELN NACHHOLEN, im Weg des Rezepts, das auf
         * sie zeigt (ein neues Rezept im Tagesgeschäft soll vollständig sein).
         * Die Liste zählt nicht alle Rezepte auf (56 Enchilada-Rezepte nur über
         * Verweise — vermutlich die archivierten, siehe core.rezept.archiviert).
         */
        const fehlend = await c.query<{ fn_id: number }>(
          `SELECT DISTINCT z.sub_rezept_fn_id AS fn_id
             FROM core.zutat z
            WHERE z.rezept_key = $1 AND z.sub_rezept_fn_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM core.rezept u
                               WHERE u.marke_key = $2 AND u.fn_id = z.sub_rezept_fn_id)`,
          [rezeptKey, k.markeKey])
        for (const f of fehlend.rows) {
          await folgepostenEinreihen(c, k.markeKey, 'fn:rezept',
            { rezeptId: String(f.fn_id) }, k.von, 41, 'offen', k.nachladen === true)
        }
        return zutaten.length
      }

      case 'fn:rezept_meta': {
        const m = rz.rezeptMeta(k.daten)
        const rezeptKey = await rezeptKeyVon(c, k.markeKey, k.parameter.rezeptId)
        await c.query(
          `UPDATE core.rezept
              SET gewicht_gesamt = $2, gewicht_person = $3, portion = $4,
                  portion_einheit = $5, verlust_roh = $6, meta_geholt_am = now(), fehlt_seit = NULL
            WHERE rezept_key = $1`,
          [rezeptKey, m.gewichtGesamt, m.gewichtPerson, m.portion, m.portionEinheit, m.verlustRoh])
        return 1
      }

      default:
        // Nur raw (fn:profil, fn:betriebe) — nachträglich transformieren geht
        // jederzeit, ohne FoodNotify anzufassen.
        return zeilen
    }
  })
  if (ergebnis === null) {
    throw new Error(`Antwortform unbekannt — Rohantwort gesichert, core unverändert: ${struktur}`)
  }
  return ergebnis
}

/**
 * Wogegen ein Folgeposten gesperrt wird.
 *
 *   alle   gegen JEDEN Posten derselben Parameter, erledigte eingeschlossen.
 *          Das ist die Sperre eines EINMALIGEN Abrufs: was einmal geholt
 *          wurde, wird nicht erneut geholt. Die Warnung aus 0005 gilt hier —
 *          der Offen-Index ist partiell, ein ON CONFLICT DO NOTHING wuerde
 *          Erledigtes erneut einreihen.
 *   offen  nur gegen einen noch OFFENEN Posten. Das ist die Sperre eines
 *          WIEDERHOLBAREN Abrufs: er soll nicht zweimal gleichzeitig laufen,
 *          aber sehr wohl ein zweites Mal.
 */
type Sperrmodus = 'alle' | 'offen'

/**
 * Folgeposten idempotent einreihen.
 *
 * WARUM ES HIER ZWEI MODI GIBT — der Fehler vom 13.08.2026.
 *
 * Bis dahin sperrte diese Funktion ausnahmslos gegen ALLE Posten. Fuer die
 * Seiten von `fn:bestellungen` und fuer die Bestelldetails ist das richtig:
 * sie werden je Parameter genau einmal geholt.
 *
 * Fuer die Folgeseiten von `fn:inventurpositionen` ist es falsch, und zwar
 * verlustbringend. Eine Inventur wird nachgezogen, sobald ihr Kopf mehr
 * Positionen meldet als geladen sind (`inventurpositionenNachziehen()`), und
 * das kann JEDES MAL passieren, wenn in FoodNotify eine Position dazukommt
 * oder wegfaellt. Im ZWEITEN Zyklus einer Inventur mit mehr als 800
 * Positionen loescht Seite 1 den ganzen Bestand, schreibt 800 zurueck — und
 * Seite 2 wird nicht mehr eingereiht, weil der ERLEDIGTE Zwilling
 * {uuid, seite:'2'} aus dem ersten Zyklus sperrt. `sync.warteschlange` wird
 * nie aufgeraeumt, die Sperre ist also dauerhaft. Ergebnis: wir halten 800
 * statt 1.426, die Invariante bleibt ungleich, und der naechste Lauf
 * wiederholt Loeschen und Neuladen von Seite 1 — jede Nacht, fuer immer.
 *
 * Am 13.08.2026 in Produktion gemessen: 9 Inventuren ueber 800 Positionen
 * (Maximum 1.426), und fuer alle neun stand der erledigte {uuid, seite:'2'}
 * bereits in der Warteschlange. Die Sperre war also bei allen neun schon
 * scharf; der zweite Zyklus haette exakt die 936 Positionen wieder verloren,
 * die der erste gerade zurueckgeholt hat. Dass der erste Zyklus gut ging,
 * lag allein am Formatwechsel — die alten Posten trugen {uuid}, die neuen
 * {uuid, seite}. Ein einmaliger Zufall, kein Schutz.
 *
 * Warum 'offen' fuer die Folgeseiten genuegt: Seite 1 reiht sie in DERSELBEN
 * Transaktion ein, in der sie loescht. Innerhalb eines Zyklus sind sie damit
 * offen und gesperrt; ein zweiter Zyklus beginnt erst, wenn der erste
 * abgearbeitet ist (`inventurpositionenNachziehen()` sperrt gegen jeden
 * offenen Posten derselben Inventur, gleich welcher Seite).
 */
async function folgepostenEinreihen(
  c: PoolClient, markeKey: number, endpunkt: string,
  parameter: Record<string, string>, zeitraum: string, prioritaet: number,
  sperre: Sperrmodus = 'alle', nachladen = false,
): Promise<number> {
  const r = await c.query(
    `INSERT INTO sync.warteschlange
       (endpunkt, zeitraum_von, zeitraum_bis, prioritaet, marke_key, parameter, nachladen)
     SELECT $1, $2::date, $2::date, $3, $4, $5::jsonb, $7
      WHERE NOT EXISTS (
            SELECT 1 FROM sync.warteschlange w
             WHERE w.endpunkt = $1 AND w.marke_key = $4 AND w.parameter = $5::jsonb
               AND ($6 = 'alle' OR w.erledigt_am IS NULL))`,
    [endpunkt, zeitraum, prioritaet, markeKey, JSON.stringify(parameter), sperre, nachladen])
  return r.rowCount ?? 0
}

/** kostenstelle_key über (marke, erpId) — wirft, wenn die Kostenstelle fehlt. */
async function kostenstelleKey(c: PoolClient, markeKey: number, erpId: number): Promise<number> {
  const r = await c.query(
    `SELECT kostenstelle_key FROM core.kostenstelle WHERE marke_key = $1 AND erp_id = $2`,
    [markeKey, erpId])
  if (r.rows.length === 0) {
    // Bestellposten entstehen aus fn:kostenstellen — fehlt die Kostenstelle,
    // ist die Reihenfolge verletzt oder die erpId falsch. Beides soll knallen.
    throw new Error(`Keine Kostenstelle für erpId ${erpId} (marke_key ${markeKey}) — erst fn:kostenstellen laden`)
  }
  return Number(r.rows[0].kostenstelle_key)
}

/**
 * kostenstelle_key über (Marke, connectionId) — wirft, wenn die Anbindung
 * keiner oder mehr als einer Kostenstelle gehört. Gemessen 19.11.2026: 32
 * Anbindungen bei Wilma Wunder, 32 verschiedene connectionId, je eine
 * Kostenstelle. Zwei Treffer wären neu und sollen auffallen, nicht still die
 * erste Kostenstelle beschreiben.
 */
async function kostenstelleKeyNachAnbindung(c: PoolClient, markeKey: number, connectionId: number): Promise<number> {
  const r = await c.query<{ kostenstelle_key: number }>(
    `SELECT kostenstelle_key FROM core.kostenstelle WHERE marke_key = $1 AND connection_id = $2`,
    [markeKey, connectionId])
  if (r.rows.length !== 1) {
    throw new Error(`fn:pos_artikel: Anbindung ${connectionId} (marke_key ${markeKey}) gehört zu `
      + `${r.rows.length} Kostenstellen statt einer — erst fn:pos_standorte laden`)
  }
  return Number(r.rows[0]!.kostenstelle_key)
}

/** ware_key über (marke, fn_id) — legt die Ware bei Bedarf mit Namen an. */
/**
 * Die Ware anlegen oder wiederfinden — je Nummernraum getrennt.
 *
 * `quelle` unterscheidet FoodNotifys eigene Warennummer
 * (`concrete_product`) von der des Lieferanten (`lieferant`). Beide sind
 * Zahlen ohne gemeinsamen Ursprung; ohne die Trennung könnten sie
 * kollidieren, und die Verwechslung wäre später nicht mehr aufzuklären.
 */
async function wareKey(
  c: PoolClient, markeKey: number, quelle: 'concrete_product' | 'lieferant',
  fnId: string, name: string,
): Promise<number> {
  const r = await c.query(
    `INSERT INTO core.ware (marke_key, quelle, fn_id, name) VALUES ($1,$2,$3,$4)
     ON CONFLICT (marke_key, quelle, fn_id) DO UPDATE SET
       name = EXCLUDED.name, zuletzt_am = now()
     RETURNING ware_key`,
    [markeKey, quelle, fnId, name])
  return Number(r.rows[0].ware_key)
}

/**
 * Gab es für genau diese Kombination (Endpunkt, Mandant, Parameter) schon
 * einmal eine Antwort mit Zeilen? Der Index aufgabe_fn_kombination (0032)
 * deckt genau diese Frage.
 */
async function kamFrueherEtwas(k: FnKontext): Promise<boolean> {
  const r = await eine<{ ja: boolean }>(
    `SELECT true AS ja FROM sync.aufgabe
      WHERE endpunkt = $1 AND marke_key = $2 AND parameter = $3::jsonb
        AND status = 'ok' AND zeilen > 0
      LIMIT 1`,
    [k.ep.key, k.markeKey, JSON.stringify(k.parameter)])
  return Boolean(r?.ja)
}


// ---------------------------------------------------------------------------
// Rezepturen — Hilfen
// ---------------------------------------------------------------------------

/**
 * Zutaten und Meta eines Rezepts einreihen (und den Kopf, wenn gewünscht) —
 * immer als Paar: ein Rezept mit Zutaten, aber ohne Meta, wäre ein halber
 * Stand. `nachladen` entscheidet die Phase (Tagesgeschäft oder Phase C).
 * Seit dem 15.10.2026 ohne Obergrenze (Entscheidung Eugene).
 */
export async function rezeptDetailsEinreihen(
  c: PoolClient, markeKey: number, fnId: number, mitKopf: boolean,
  zeitraum: string, nachladen: boolean,
): Promise<number> {
  const p = { rezeptId: String(fnId) }
  let n = 0
  if (mitKopf) n += await folgepostenEinreihen(c, markeKey, 'fn:rezept', p, zeitraum, 41, 'offen', nachladen)
  n += await folgepostenEinreihen(c, markeKey, 'fn:rezept_zutaten', p, zeitraum, 41, 'offen', nachladen)
  n += await folgepostenEinreihen(c, markeKey, 'fn:rezept_meta', p, zeitraum, 41, 'offen', nachladen)
  return n
}

/**
 * HTTP 404 auf einen Rezeptabruf (Worker und Praxislauf, dieselbe Stelle):
 * Posten als 'nicht_gefunden' schließen — nicht 'aufgegeben', das würde
 * wiederbelebt — und am Rezept fehlt_seit setzen.
 */
export async function rezeptNichtGefunden(
  postenId: number | string, markeKey: number, rezeptId: string | undefined, fehler: string,
): Promise<void> {
  await inTransaktion(async c => {
    await c.query(
      `UPDATE sync.warteschlange
          SET erledigt_am = now(), in_arbeit_seit = NULL, ergebnis = 'nicht_gefunden', letzter_fehler = $1
        WHERE posten_id = $2`, [fehler.slice(0, 2000), postenId])
    if (/^\d+$/.test(rezeptId ?? '')) {
      await c.query(
        `UPDATE core.rezept SET fehlt_seit = coalesce(fehlt_seit, now())
          WHERE marke_key = $1 AND fn_id = $2`, [markeKey, Number(rezeptId)])
    }
  })
}

/**
 * Rezept anlegen oder auffrischen. Gibt zurück, ob ihm noch die Zutaten fehlen.
 *
 * `ausListe` setzt in_liste = true; ein Kopf über /api/recipes/{id} lässt den
 * Wert stehen (bei einem neuen Rezept also false — "nur über Verweis").
 */
async function rezeptSchreiben(
  c: PoolClient, markeKey: number, r: rz.RezeptKopf, ausListe: boolean,
): Promise<{ ohneZutaten: boolean; neu: boolean }> {
  const res = await c.query<{ ohne_zutaten: boolean; neu: boolean }>(
    `INSERT INTO core.rezept (marke_key, fn_id, name, erstellt_am, gruppen, in_liste, archiviert)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (marke_key, fn_id) DO UPDATE SET
       name = EXCLUDED.name,
       erstellt_am = EXCLUDED.erstellt_am,
       gruppen = EXCLUDED.gruppen,
       in_liste = core.rezept.in_liste OR EXCLUDED.in_liste,
       archiviert = coalesce(EXCLUDED.archiviert, core.rezept.archiviert),
       zuletzt_am = now(),
       fehlt_seit = NULL
     RETURNING zutaten_geholt_am IS NULL AS ohne_zutaten, (xmax = 0) AS neu`,
    [markeKey, r.fnId, r.name, r.erstelltAm, r.gruppen, ausListe, r.archiviert])
  return { ohneZutaten: res.rows[0]?.ohne_zutaten === true, neu: res.rows[0]?.neu === true }
}

/**
 * sub_rezept_key nachziehen, sobald das Unterrezept da ist. Die Sichten lösen
 * über (marke_key, sub_rezept_fn_id) auf und brauchen das nicht — der Schlüssel
 * ist für Postico und für den Fremdschlüssel da.
 */
async function unterrezeptKeysNachziehen(c: PoolClient, markeKey: number, fnIds: number[]) {
  if (fnIds.length === 0) return
  await c.query(
    `UPDATE core.zutat z SET sub_rezept_key = u.rezept_key
       FROM core.rezept p, core.rezept u
      WHERE z.rezept_key = p.rezept_key AND p.marke_key = $1
        AND u.marke_key = $1 AND u.fn_id = z.sub_rezept_fn_id
        AND u.fn_id = ANY($2::int[])
        AND z.sub_rezept_key IS DISTINCT FROM u.rezept_key`,
    [markeKey, fnIds])
}

/** rezept_key über (Marke, fn_id) — wirft, wenn das Rezept fehlt. */
async function rezeptKeyVon(c: PoolClient, markeKey: number, rezeptId: string | undefined): Promise<number> {
  if (!rezeptId) throw new Error('Rezeptposten ohne rezeptId im Parameter')
  const r = await c.query(
    `SELECT rezept_key FROM core.rezept WHERE marke_key = $1 AND fn_id = $2`, [markeKey, Number(rezeptId)])
  if (r.rows.length === 0) {
    // Zutaten und Meta entstehen aus einem Kopf (Liste oder fn:rezept) — fehlt
    // er, ist die Reihenfolge verletzt. Laut, nicht still.
    throw new Error(`Rezept ${rezeptId} (marke_key ${markeKey}) nicht in core.rezept`)
  }
  return Number(r.rows[0].rezept_key)
}
