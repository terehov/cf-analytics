/**
 * 0168: Ordnerseite ohne Dateiliste (Wirtshaus am Brühl, LINA 26, ab Lauf 223).
 * belegToken() wirft eine eigene Klasse und merkt sich die Absage; ob daraus
 * keine_daten wird, entscheidet der Client mit der Liste der geschlossenen
 * Betriebe (am Quelltext geprüft, der Weg selbst braucht die Attrappe).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { belegToken, cacheLeeren, KeinBelegarchiv, OrdnerOhneDateiliste } from './token'

function holer(html: string, aufrufe: string[]) {
  return {
    async holen(ep: { key: string }, _p: Record<string, string>) {
      aufrufe.push(ep.key)
      if (ep.key === 'la:baum') {
        return { art: 'ok' as const, daten: { children: [
          { text: 'Eingangsrechnungen', a_attr: { 'data-link': '/intranet/ladenakte/showBelegarchivFolder?admin=1&storeId=Sabc&typeId=1' } },
        ] } }
      }
      return { art: 'ok' as const, daten: html }
    },
  }
}

describe('belegToken: Ordnerseite ohne Dateiliste', () => {
  test('wirft OrdnerOhneDateiliste mit der bisherigen Meldung und der Betriebs-ID', async () => {
    cacheLeeren()
    const e = await belegToken(holer('<div>Belegarchiv</div>', []) as any, '26', 1_000).catch(x => x)
    expect(e).toBeInstanceOf(OrdnerOhneDateiliste)
    expect(e).not.toBeInstanceOf(KeinBelegarchiv)
    expect(e.message).toBe('getFilesUrl fehlt in der Ordnerseite von Betrieb 26')
    expect(e.linaBetriebId).toBe('26')
  })

  test('die Absage wird gemerkt: der zweite Ordner fragt LINA nicht erneut', async () => {
    cacheLeeren()
    const aufrufe: string[] = []
    const h = holer('<div>Belegarchiv</div>', aufrufe)
    await belegToken(h as any, '26', 1_000).catch(() => {})
    const zweiter = await belegToken(h as any, '26', 2_000).catch(x => x)
    expect(zweiter).toBeInstanceOf(OrdnerOhneDateiliste)
    expect(aufrufe).toEqual(['la:baum', 'la:ordnerseite'])
  })

  test('mit Dateiliste kommt weiter der Token', async () => {
    cacheLeeren()
    const html = `<script>var getFilesUrl = '/intranet/ladenakte/beleglist?admin=1&storeId=Lxyz&typeId=1';</script>`
    expect(await belegToken(holer(html, []) as any, '18', 1_000)).toBe('Lxyz')
  })
})

describe('keine_daten nur für geschlossene Betriebe', () => {
  const client = readFileSync(new URL('../lina/client.ts', import.meta.url), 'utf8')
  const worker = readFileSync(new URL('../sync/worker.ts', import.meta.url), 'utf8')
  test('der Client prüft die Liste, bevor er keine_daten meldet', () => {
    expect(client).toContain('e instanceof OrdnerOhneDateiliste && this.geschlosseneBetriebe.has(e.linaBetriebId)')
  })
  test('der Worker füllt die Liste aus manual.betrieb_schliessung', () => {
    expect(worker).toContain('client.geschlosseneBetriebe = await geschlosseneLinaBetriebe()')
    expect(worker).toMatch(/FROM manual\.betrieb_schliessung s\s+JOIN core\.betrieb b/)
  })
})
