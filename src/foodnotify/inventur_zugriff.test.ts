/** Eine Kostenstelle ohne Zugriff im Sammelaufruf der Inventuren (0169). */
import { describe, expect, test } from 'bun:test'
import { erpIdsAus, gesperrteFinden, type EinzelnFragen } from './inventur_zugriff'

function frager(gesperrt: string[], sonst: Record<string, { art: any; sperrArt?: string }> = {}) {
  const gefragt: string[] = []
  const fragen: EinzelnFragen = async id => {
    gefragt.push(id)
    return sonst[id] ?? (gesperrt.includes(id) ? { art: 'gesperrt', sperrArt: 'http_403' } : { art: 'ok' })
  }
  return { gefragt, fragen }
}

describe('gesperrteFinden', () => {
  test('findet die eine gesperrte unter allen', async () => {
    const f = frager(['3'])
    expect(await gesperrteFinden(['1', '2', '3', '4'], new Set(), f.fragen)).toEqual(['3'])
    expect(f.gefragt).toEqual(['1', '2', '3', '4'])
  })
  test('eine bekannte wird zuerst gefragt, die übrigen dann nicht', async () => {
    const f = frager(['3'])
    expect(await gesperrteFinden(['1', '2', '3', '4'], new Set(['3']), f.fragen)).toEqual(['3'])
    expect(f.gefragt).toEqual(['3'])
  })
  test('ist die bekannte wieder frei, wird weitergesucht', async () => {
    const f = frager(['1'])
    expect(await gesperrteFinden(['1', '2', '3'], new Set(['3']), f.fragen)).toEqual(['1'])
  })
  test('alle gesperrt: das Konto, keine Kostenstelle — keine Aussage', async () => {
    expect(await gesperrteFinden(['1', '2'], new Set(), frager(['1', '2']).fragen)).toBeNull()
  })
  test('keine gesperrt, 429, Anmeldung oder Ausfall: keine Aussage', async () => {
    expect(await gesperrteFinden(['1', '2'], new Set(), frager([]).fragen)).toBeNull()
    for (const r of [{ art: 'gesperrt', sperrArt: 'http_429' }, { art: 'gesperrt', sperrArt: 'anmeldung' }, { art: 'fehler' }]) {
      const f = frager(['1'], { '2': r })
      expect(await gesperrteFinden(['1', '2', '3'], new Set(), f.fragen)).toBeNull()
      expect(f.gefragt).toEqual(['1', '2'])
    }
  })
})

test('erpIdsAus', () => {
  expect(erpIdsAus({ erpIds: '1,2, 3' })).toEqual(['1', '2', '3'])
  expect(erpIdsAus({ erpId: '1' })).toEqual([])
  expect(erpIdsAus(null)).toEqual([])
})
