/**
 * Rezepte je Betrieb (0166) gegen eine echte Datenbank und die
 * FoodNotify-Attrappe: Nachfüllen → Worker → raw → core → mart, Besitzer
 * gegen Kasse, „fehlt seit", Besitzerwechsel, Formfehler, Neuaufbau aus raw
 * und Zulauf (Regel 10).
 *
 * Übersprungen ohne TEST_DATABASE_URL. Die Datei macht TRUNCATE über
 * Warteschlange und raw, leert core.rezept_betrieb und core.pos_artikel und
 * nimmt allen übrigen Kostenstellen die connection_id — sie braucht eine
 * EIGENE Testdatenbank (Klon, siehe docs/offene-punkte.md), nie die, auf die
 * DATABASE_URL zeigt. Immer die ganze Datei laufen lassen, nie mit -t (die
 * Notbremse sitzt im ersten beforeAll).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Client } from 'pg'
import { mockStarten } from '../lina/mock'
import { fnMockStarten } from './mock'

const DB = process.env.TEST_DATABASE_URL

if (DB && process.env.DATABASE_URL && DB === process.env.DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL zeigt auf dieselbe Datenbank wie DATABASE_URL — '
    + 'diese Datei macht TRUNCATE. Eine eigene Testdatenbank anlegen.')
}

const lauf = DB ? describe : describe.skip
const TEST_KS = [990301, 990311]
const RESTAURANT_A = 990300   // Kostenstelle mit Kasse (Anbindung 1907), Betrieb A
const RESTAURANT_B = 990310   // ohne Kasse, Betrieb B

lauf('Rezepte je Betrieb mit Datenbank', () => {
  let db: Client
  let lina: ReturnType<typeof mockStarten>
  let fn: ReturnType<typeof fnMockStarten>
  let wilma: number
  let betriebA: number
  let betriebB: number
  let ksA: number

  const neuEinreihen = async () => {
    await db.query(`DELETE FROM sync.warteschlange WHERE endpunkt = 'fn:betrieb_rezepte'`)
    const { betriebRezepteNachfuellen } = await import('../sync/nachfuellen')
    return betriebRezepteNachfuellen()
  }
  const lauf = async () => {
    const { workerLauf } = await import('../sync/worker')
    return workerLauf('manuell')
  }
  const bestand = async () => (await db.query(
    `SELECT rezept_fn_id AS id, restaurant_id, fehlt_seit IS NOT NULL AS fehlt, zuletzt_gesehen_am, geaendert_am
       FROM core.rezept_betrieb WHERE marke_key = $1 ORDER BY rezept_fn_id`, [wilma])).rows

  beforeAll(async () => {
    lina = mockStarten({})
    fn = fnMockStarten()
    process.env.LINA_BASE_URL = lina.url
    process.env.LINA_USER = 'testuser'
    process.env.LINA_PASSWORD = 'geheim'
    process.env.DATABASE_URL = DB!
    process.env.TAKT_MIN_MS = '0'
    process.env.TAKT_MAX_MS = '0'
    process.env.FN_TAKT_MIN_MS = '0'
    process.env.FN_TAKT_MAX_MS = '0'
    process.env.FN_BASE_URL = fn.url
    // Token-Weg (0160) aus: ohne Token läuft alles über die Sitzung (Rückfall kein_token).
    delete process.env.FN_API_TOKENS
    delete process.env.FN_TOKEN_BASE_URL
    process.env.ANFRAGE_TIMEOUT_MS = '1000'
    process.env.FN_ZEITGRENZE_LANG_MS = '1500'
    for (const m of ['APOSTO', 'ENCHILADA', 'DEUTSCHE_KONZEPTE', 'WILMA_WUNDER']) {
      delete process.env[`FN_${m}_USER`]
      delete process.env[`FN_${m}_PASSWORD`]
    }
    process.env.FN_WILMA_WUNDER_USER = 'test@aposto.eu'
    process.env.FN_WILMA_WUNDER_PASSWORD = 'geheim'
    process.env.LOG_LEVEL ??= 'error'
    const { config } = await import('../config')
    if (config.DATABASE_URL !== DB || config.FN_BASE_URL !== fn.url) {
      throw new Error('config wurde vorher mit einer anderen Umgebung geladen — '
        + 'diese Datei einzeln starten: bun test src/foodnotify/betrieb_rezepte_db.test.ts')
    }
    db = new Client({ connectionString: DB })
    await db.connect()
    await db.query(`DELETE FROM sync.zugangssperre`)
    await db.query(`TRUNCATE sync.warteschlange, sync.aufgabe, sync.lauf, sync.schema_abweichung,
                       raw.api_antwort RESTART IDENTITY CASCADE`)
    await db.query(`DELETE FROM core.rezept_betrieb_abruf`)
    await db.query(`DELETE FROM core.rezept_betrieb`)
    await db.query(`DELETE FROM core.pos_artikel_abruf`)
    await db.query(`DELETE FROM core.pos_artikel`)
    await db.query(`DELETE FROM core.kostenstelle WHERE kostenstelle_id = ANY($1::int[])`, [TEST_KS])
    await db.query(`UPDATE core.kostenstelle SET connection_id = NULL WHERE connection_id IS NOT NULL`)
    wilma = Number((await db.query(`SELECT marke_key FROM core.marke WHERE schluessel = 'wilma_wunder'`)).rows[0].marke_key)
    const { rows: b } = await db.query(`SELECT betrieb_key FROM core.betrieb ORDER BY betrieb_key LIMIT 2`)
    betriebA = Number(b[0].betrieb_key)
    betriebB = Number(b[1].betrieb_key)
    const { rows: [k] } = await db.query(
      `INSERT INTO core.kostenstelle (marke_key, kostenstelle_id, restaurant_id, erp_id, name, restaurant_name,
                                      art, connection_id, kassensystem, betrieb_key)
       VALUES ($1, 990301, $2, 990302, 'Bar Test A', 'Testbetrieb A', 'bar', 1907, 'amadeus', $3)
       RETURNING kostenstelle_key`, [wilma, RESTAURANT_A, betriebA])
    ksA = Number(k.kostenstelle_key)
    await db.query(
      `INSERT INTO core.kostenstelle (marke_key, kostenstelle_id, restaurant_id, erp_id, name, restaurant_name,
                                      art, betrieb_key)
       VALUES ($1, 990311, $2, 990312, 'Bar Test B', 'Testbetrieb B', 'bar', $3)`, [wilma, RESTAURANT_B, betriebB])
    // Zwei Rezepte gehören A, zwei B; das Testrezept (10947) bleibt bei seinem Restaurant.
    fn.betriebRezeptBesitzer(1123267, RESTAURANT_A)
    fn.betriebRezeptBesitzer(1123268, RESTAURANT_A)
    fn.betriebRezeptBesitzer(978510, RESTAURANT_B)
    fn.betriebRezeptBesitzer(978529, RESTAURANT_B)
    // Die Kasse von A verkauft ein eigenes Rezept und eins von B.
    await db.query(
      `INSERT INTO core.pos_artikel (kostenstelle_key, remote_id, plu, name, rezept_fn_id, ist_ignoriert)
       VALUES ($1, 1, '1001', 'Aperol A', 1123267, false), ($1, 2, '1002', 'Aperol von B', 978510, false)`, [ksA])
  })

  afterAll(async () => {
    lina?.stop(); fn?.stop()
    if (db) {
      await db.query(`DELETE FROM core.pos_artikel WHERE kostenstelle_key = $1`, [ksA])
      await db.query(`DELETE FROM core.kostenstelle WHERE kostenstelle_id = ANY($1::int[])`, [TEST_KS])
      await db.end()
    }
  })

  test('Nachfüllen: ein Posten je Marke mit Zugang und Anbindung, je Tag einmal', async () => {
    const { betriebRezepteNachfuellen } = await import('../sync/nachfuellen')
    expect(await betriebRezepteNachfuellen()).toBe(1)
    expect(await betriebRezepteNachfuellen()).toBe(0)   // derselbe Tag: gesperrt
    const { rows } = await db.query(
      `SELECT marke_key, parameter, nachladen, prioritaet FROM sync.warteschlange WHERE endpunkt = 'fn:betrieb_rezepte'`)
    expect(rows).toEqual([{ marke_key: wilma, parameter: { connectionId: '1907' }, nachladen: false, prioritaet: 33 }])
  })

  test('Worker: raw, core, Abruf und die Sichten — Besitzer und Kasse getrennt', async () => {
    expect((await lauf()).status).toBe('ok')

    const { rows: [raw] } = await db.query(
      `SELECT count(*)::int AS n, min((parameter->>'markeKey')::int) AS marke
         FROM raw.api_antwort WHERE endpunkt = 'fn:betrieb_rezepte'`)
    expect(raw).toEqual({ n: 1, marke: wilma })

    const b = await bestand()
    expect(b.map(z => [z.id, z.restaurant_id, z.fehlt])).toEqual([
      [978510, RESTAURANT_B, false], [978529, RESTAURANT_B, false],
      [1123267, RESTAURANT_A, false], [1123268, RESTAURANT_A, false], [1400001, 10947, false],
    ])
    const { rows: [ab] } = await db.query(
      `SELECT connection_id, rezepte, betriebe FROM core.rezept_betrieb_abruf WHERE marke_key = $1`, [wilma])
    expect(ab).toEqual({ connection_id: 1907, rezepte: 5, betriebe: 3 })

    const { rows: mr } = await db.query(
      `SELECT rezept_fn_id AS id, betrieb_key, zuordnung, kassenartikel_eigener_betrieb AS eigen,
              kassenartikel_andere_betriebe AS fremd, fn_geaendert_am IS NOT NULL AS mit_datum
         FROM mart.rezept_betrieb WHERE marke = 'wilma_wunder' ORDER BY rezept_fn_id`)
    expect(mr.slice(0, 4)).toEqual([
      { id: 978510, betrieb_key: betriebB, zuordnung: 'ok', eigen: 0, fremd: 1, mit_datum: true },
      { id: 978529, betrieb_key: betriebB, zuordnung: 'ok', eigen: 0, fremd: 0, mit_datum: true },
      { id: 1123267, betrieb_key: betriebA, zuordnung: 'ok', eigen: 1, fremd: 0, mit_datum: true },
      { id: 1123268, betrieb_key: betriebA, zuordnung: 'ok', eigen: 0, fremd: 0, mit_datum: true },
    ])
    // Das Testrestaurant ist keinem Betrieb zugeordnet (oder dem Klon unbekannt).
    expect(mr[4].betrieb_key).toBeNull()
    expect(['ohne betrieb', 'restaurant unbekannt']).toContain(mr[4].zuordnung)

    // An der Kasse: der Artikel mit dem Rezept von B ist als fremd markiert.
    const { rows: pa } = await db.query(
      `SELECT remote_id::int AS id, rezept_betrieb_key, rezept_aus_anderem_betrieb AS fremd
         FROM mart.pos_artikel_rezept WHERE connection_id = 1907 ORDER BY remote_id`)
    expect(pa).toEqual([
      { id: 1, rezept_betrieb_key: betriebA, fremd: false },
      { id: 2, rezept_betrieb_key: betriebB, fremd: true },
    ])

    const { rows: st } = await db.query(
      `SELECT marke, zustand, rezepte, fn_betriebe, rezepte_ohne_betrieb FROM mart.rezept_betrieb_stand
        WHERE marke = 'wilma_wunder'`)
    expect(st).toEqual([{ marke: 'wilma_wunder', zustand: 'ok', rezepte: 5, fn_betriebe: 3, rezepte_ohne_betrieb: 1 }])
  })

  test('Regel 10: beide Registereinträge erwartet und mit Zulauf; Prüfzeile auf 0 für Wilma Wunder', async () => {
    const { quellenSpiegeln } = await import('../sync/quellen')
    await quellenSpiegeln()
    const { rows } = await db.query(
      `SELECT quelle, erwartet, zustand FROM mart.quelle_zulauf
        WHERE quelle IN ('fn:betrieb_rezepte', 'core:rezept_betrieb') ORDER BY quelle`)
    expect(rows).toEqual([
      { quelle: 'core:rezept_betrieb', erwartet: true, zustand: 'ok' },
      { quelle: 'fn:betrieb_rezepte', erwartet: true, zustand: 'ok' },
    ])
    // Nur Wilma Wunder hat hier eine Anbindung; die anderen Marken stehen auf 'ohne anbindung' und zählen nicht.
    const { rows: [pz] } = await db.query(
      `SELECT geprueft::int, auffaellig::int FROM mart.pruefung_uebersicht WHERE sicht = 'mart.rezept_betrieb_stand'`)
    expect(pz).toEqual({ geprueft: 1, auffaellig: 0 })
  })

  test('fehlt seit und Besitzerwechsel: nicht gelöscht, geaendert_am rückt nur bei Änderung', async () => {
    const vorher = await bestand()
    fn.betriebRezepteOhne([978529])
    fn.betriebRezeptBesitzer(1123268, RESTAURANT_B)
    await neuEinreihen()
    expect((await lauf()).status).toBe('ok')
    const mitte = await bestand()
    expect(mitte.map(z => [z.id, z.restaurant_id, z.fehlt])).toEqual([
      [978510, RESTAURANT_B, false], [978529, RESTAURANT_B, true],
      [1123267, RESTAURANT_A, false], [1123268, RESTAURANT_B, false], [1400001, 10947, false],
    ])
    const v = new Map(vorher.map(z => [z.id, z]))
    const g = (id: number, m: typeof mitte) => m.find(z => z.id === id)!
    // unverändert: geaendert_am bleibt, zuletzt_gesehen_am rückt
    expect(g(1123267, mitte).geaendert_am.getTime()).toBe(v.get(1123267)!.geaendert_am.getTime())
    expect(g(1123267, mitte).zuletzt_gesehen_am.getTime()).toBeGreaterThan(v.get(1123267)!.zuletzt_gesehen_am.getTime())
    // fehlt / Besitzer gewechselt: geaendert_am rückt
    expect(g(978529, mitte).geaendert_am.getTime()).toBeGreaterThan(v.get(978529)!.geaendert_am.getTime())
    expect(g(1123268, mitte).geaendert_am.getTime()).toBeGreaterThan(v.get(1123268)!.geaendert_am.getTime())

    fn.betriebRezepteOhne([])
    fn.betriebRezeptBesitzer(1123268, RESTAURANT_A)
    await neuEinreihen()
    expect((await lauf()).status).toBe('ok')
    expect((await bestand()).map(z => z.fehlt)).toEqual([false, false, false, false, false])
  })

  test('fremde Form, doppelte recipeId, leere Antwort: raw gesichert, Befund geschrieben, core unberührt', async () => {
    const vorher = (await bestand()).map(z => [z.id, z.restaurant_id, z.fehlt])
    await db.query(`DELETE FROM sync.schema_abweichung`)
    for (const form of ['fremd', 'doppelt', 'leer'] as const) {
      fn.betriebRezepteForm(form)
      await neuEinreihen()
      await lauf()
    }
    fn.betriebRezepteForm('echt')

    const { rows: abw } = await db.query(
      `SELECT tatsaechlich->'probleme'->0->>'problem' AS problem FROM sync.schema_abweichung
        WHERE endpunkt = 'fn:betrieb_rezepte' ORDER BY 1`)
    expect(abw).toHaveLength(3)
    expect(abw.some(a => /gemessene Form|Liste erwartet/.test(a.problem))).toBe(true)
    expect(abw.some(a => /zweimal|mehrfach/.test(a.problem))).toBe(true)
    expect(abw.some(a => /0 Rezepte/.test(a.problem))).toBe(true)
    expect((await bestand()).map(z => [z.id, z.restaurant_id, z.fehlt])).toEqual(vorher)
    const { rows: [w] } = await db.query(
      `SELECT ergebnis FROM sync.warteschlange WHERE endpunkt = 'fn:betrieb_rezepte'`)
    expect(w.ergebnis).not.toBe('ok')
  })

  test('Neuaufbau aus raw ergibt denselben Bestand (Regel 4)', async () => {
    const vorher = (await bestand()).map(z => [z.id, z.restaurant_id, z.fehlt])
    const { rows: [r] } = await db.query(`SELECT * FROM core.rezept_betrieb_neu_aufbauen($1)`, [wilma])
    expect(r.rezepte).toBe(5)
    expect(r.befunde).toBeGreaterThanOrEqual(1)   // die fremden Antworten aus dem Test davor
    expect((await bestand()).map(z => [z.id, z.restaurant_id, z.fehlt])).toEqual(vorher)
  })
})
