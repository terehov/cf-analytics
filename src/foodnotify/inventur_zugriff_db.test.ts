/**
 * Markierung, Posten ohne die gesperrte Kostenstelle, Aufheben durch Erfolg (0169).
 * Übersprungen ohne TEST_DATABASE_URL; räumt seine eigenen Zeilen wieder ab.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

const DB = process.env.TEST_DATABASE_URL
describe.skipIf(!DB)('Inventuren ohne Zugriff, in der Datenbank', () => {
  let pool: any, marke: number, posten: number, m: typeof import('./inventur_zugriff')
  beforeAll(async () => {
    process.env.DATABASE_URL = DB!
    m = await import('./inventur_zugriff')
    const { default: pg } = await import('pg')
    pool = new pg.Pool({ connectionString: DB })
    marke = (await pool.query(`SELECT marke_key FROM core.marke WHERE schluessel = 'enchilada'`)).rows[0].marke_key
    for (const id of [990001, 990002, 990003]) {
      await pool.query(`INSERT INTO core.kostenstelle (marke_key, kostenstelle_id, restaurant_id, restaurant_name, art, erp_id, name)
                        VALUES ($1, $2, $2, 'Test 0169', 'kueche', $2, 'Test 0169')`, [marke, id])
    }
    posten = (await pool.query(
      `INSERT INTO sync.warteschlange (endpunkt, zeitraum_von, zeitraum_bis, prioritaet, marke_key, parameter, versuche, gesperrt_seit)
       VALUES ('fn:inventuren', '1999-01-01', '1999-01-01', 20, $1, '{"erpIds":"990001,990002,990003","seite":"1"}', 1, now())
       RETURNING posten_id`, [marke])).rows[0].posten_id
  })
  afterAll(async () => {
    await pool.query(`DELETE FROM sync.warteschlange WHERE posten_id = $1`, [posten])
    await pool.query(`DELETE FROM core.kostenstelle WHERE name = 'Test 0169'`)
    await pool.end()
  })
  const markiert = async () => (await pool.query(
    `SELECT erp_id::text AS id FROM core.kostenstelle WHERE name = 'Test 0169' AND inventur_gesperrt_seit IS NOT NULL`,
  )).rows.map((r: any) => r.id)

  test('markiert, der Posten läuft ohne sie weiter, Erfolg hebt auf', async () => {
    const p = { erpIds: '990001,990002,990003', seite: '1' }
    expect(await m.inventurSammelaufrufReparieren(posten, marke, p, async id => id === '990002' ? { art: 'gesperrt', sperrArt: 'http_403' } : { art: 'ok' })).toEqual(['990002'])
    expect(await markiert()).toEqual(['990002'])
    const w = (await pool.query(`SELECT * FROM sync.warteschlange WHERE posten_id = $1`, [posten])).rows[0]
    expect(w.parameter).toEqual({ erpIds: '990001,990003', seite: '1' })
    expect(w.gesperrt_seit).toBeNull()
    expect(w.erledigt_am).toBeNull()
    expect(w.versuche).toBe(0)

    // Ein Erfolg OHNE die gesperrte ändert nichts, einer MIT ihr hebt auf.
    await m.inventurSperreAufheben(marke, w.parameter)
    expect(await markiert()).toEqual(['990002'])
    await m.inventurSperreAufheben(marke, p)
    expect(await markiert()).toEqual([])
  })
})
