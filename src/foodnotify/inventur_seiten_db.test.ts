/**
 * Welche Seiten der Inventurliste folgen, und wann eine Zaehlung neu geholt wird (0170).
 * Uebersprungen ohne TEST_DATABASE_URL; alles laeuft in Transaktionen, die zurueckgerollt werden.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

const DB = process.env.TEST_DATABASE_URL
const ERP = 990101
describe.skipIf(!DB)('Inventurliste: Folgeseiten und veraltete Zählungen', () => {
  let pool: any, c: any, marke: number, laden: any, ep: any
  beforeAll(async () => {
    process.env.DATABASE_URL = DB!
    laden = await import('./laden'); ep = (await import('./endpunkte')).fnEndpunkt('fn:inventuren')
    const { default: pg } = await import('pg')
    pool = new pg.Pool({ connectionString: DB })
    marke = (await pool.query(`SELECT marke_key FROM core.marke WHERE schluessel = 'wilma_wunder'`)).rows[0].marke_key
  })
  afterAll(async () => { await pool.end() })
  beforeEach(async () => {
    c = await pool.connect(); await c.query('BEGIN')
    await c.query(`INSERT INTO core.kostenstelle (marke_key, kostenstelle_id, restaurant_id, restaurant_name, art, erp_id, name)
                   VALUES ($1, $2, $2, 'Test 0170', 'kueche', $2, 'Test 0170')`, [marke, ERP])
  })
  afterEach(async () => { await c.query('ROLLBACK'); c.release() })

  const kopf = (n: number, geaendert = '2026-11-30T20:00:00+01:00', status = 'counting') =>
    ({ id: `t0170-${n}`, erpId: ERP, name: `Inventur ${n}`, type: 'storage', status, totalNumberOfItems: 1,
       note: null, createdAt: '2026-11-30T12:00:00+01:00', timeModified: geaendert })
  const lade = (seite: number, seiten: number, gesamt: number, koepfe: unknown[], extra = {}) =>
    laden.inventurenLaden(c, { ep, markeKey: marke, von: '2026-12-01', bis: '2026-12-01',
      parameter: { erpIds: String(ERP), seite: String(seite), ...extra },
      daten: { data: koepfe, pagination: { perPage: 2, currentPage: seite, totalPages: seiten, totalItems: gesamt } } })
  const offen = async (endpunkt = 'fn:inventuren') => (await c.query(
    `SELECT parameter->>'seite' AS s FROM sync.warteschlange
      WHERE endpunkt = $1 AND marke_key = $2 AND erledigt_am IS NULL
        AND (parameter->>'erpIds' = $3 OR parameter->>'uuid' LIKE 't0170-%') ORDER BY posten_id`,
    [endpunkt, marke, String(ERP)])).rows.map((r: any) => Number(r.s))
  const erledigen = () => c.query(`UPDATE sync.warteschlange SET erledigt_am = now(), ergebnis = 'ok'
    WHERE erledigt_am IS NULL AND (parameter->>'erpIds' = $1 OR parameter->>'uuid' LIKE 't0170-%')`, [String(ERP)])

  test('fehlt etwas, folgen alle Seiten — auch wenn sie schon einmal geholt wurden', async () => {
    await lade(1, 3, 5, [kopf(5), kopf(4)])
    expect(await offen()).toEqual([2, 3])
    await erledigen()
    // DER FEHLER BIS ZUM 22.12.2026: die erledigten Zwillinge sperrten für immer.
    await lade(1, 3, 6, [kopf(6), kopf(5)])
    expect(await offen()).toEqual([2, 3])
  })

  test('vollständig und unverändert: keine Folgeseite; volle Runde: alle', async () => {
    await lade(1, 2, 2, [kopf(2), kopf(1)]); await erledigen()
    await lade(1, 2, 2, [kopf(2), kopf(1)])
    expect(await offen()).toEqual([])
    await lade(1, 2, 2, [kopf(2), kopf(1)], { runde: 'voll' })
    expect(await offen()).toEqual([2])
  })

  test('Anzahl stimmt, aber etwas wurde geändert: die nächste Seite folgt', async () => {
    await lade(1, 1, 2, [kopf(2), kopf(1)]); await erledigen()
    await lade(1, 3, 2, [kopf(2, undefined, 'signed'), kopf(1)])
    expect(await offen()).toEqual([2])
  })

  test('eine weitergezählte Inventur holt ihre Positionen neu, eine unveränderte nicht', async () => {
    await lade(1, 1, 1, [kopf(1)])
    expect(await offen('fn:inventurpositionen')).toEqual([1]); await erledigen()
    await lade(1, 1, 1, [kopf(1)])
    expect(await offen('fn:inventurpositionen')).toEqual([])
    await lade(1, 1, 1, [kopf(1, '2026-12-22T13:21:43+01:00', 'signed')])
    expect(await offen('fn:inventurpositionen')).toEqual([1])
  })
})
