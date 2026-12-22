/**
 * Eine Kostenstelle ohne Zugriff im Sammelaufruf der Inventuren (0169, 22.12.2026).
 *
 * `fn:inventuren` fragt ALLE Kostenstellen einer Marke in einem Aufruf
 * (`erpIds[]`). Bis zum 16.12.2026 überging FoodNotify darin eine erpId, die uns
 * nicht gehört; seit dem 17.12. scheitert der GANZE Aufruf mit HTTP 403 „You do
 * not have access to this ERP." — bei Enchilada wegen einer einzigen von 58:
 * 11805 „Layer-Chemie Testbetrieb". Sechs Nächte ohne neue Inventuren der Marke,
 * und keine Meldung, weil die Quelle als Ganzes weiter „ok" war.
 *
 * Jetzt: bei 403 wird einzeln nachgefragt, welche erpId verweigert wird; sie wird
 * an der Kostenstelle markiert (core.kostenstelle.inventur_gesperrt_seit) und der
 * Posten läuft im selben Lauf ohne sie weiter. Der Einreihweg nimmt sie nach
 * FN_INVENTUR_SPERRE_PROBE_TAGE wieder auf — bekannte Fälle werden dann zuerst
 * geprüft, das kostet zwei Aufrufe statt 58. Sichtbar in mart.fn_zulauf_marke.
 */
import { query } from '../db/pool'
import type { FnErgebnis } from './client'

/** Nur was die Diagnose vom Client braucht — im Test ein Ersatz ohne Netz. */
type Antwort = Pick<FnErgebnis, 'art'> & { sperrArt?: string }
export type EinzelnFragen = (erpId: string) => Promise<Antwort>

export function erpIdsAus(parameter: Record<string, unknown> | null | undefined): string[] {
  const v = parameter?.erpIds
  return typeof v === 'string' ? v.split(',').map(s => s.trim()).filter(Boolean) : []
}

/**
 * Welche erpIds verweigert FoodNotify? Zuerst die bekannten, und nur wenn von
 * denen keine (mehr) gesperrt ist, alle übrigen.
 *
 * `null` = keine Aussage: die Anmeldung, die Drossel (429) oder ein Ausfall kam
 * dazwischen, keine ist gesperrt, oder ALLE sind es. Alle gesperrt heisst, es
 * liegt am Konto und nicht an einer Kostenstelle — dann bleibt es beim
 * gewöhnlichen 403-Weg, der die Marke nicht stillschweigend leerräumt.
 */
export async function gesperrteFinden(
  erpIds: string[], bekannt: ReadonlySet<string>, fragen: EinzelnFragen,
): Promise<string[] | null> {
  const gesperrt: string[] = []
  const gruppen = [erpIds.filter(id => bekannt.has(id)), erpIds.filter(id => !bekannt.has(id))]
  for (const gruppe of gruppen) {
    for (const id of gruppe) {
      const r = await fragen(id)
      if (r.art === 'gesperrt' && r.sperrArt === 'http_403') gesperrt.push(id)
      else if (r.art !== 'ok' && r.art !== 'keine_daten') return null
    }
    if (gesperrt.length > 0) break
  }
  return gesperrt.length > 0 && gesperrt.length < erpIds.length ? gesperrt : null
}

/**
 * Markiert die gesperrten Kostenstellen und stellt den Posten ohne sie sofort
 * wieder fällig. `null`, wenn nichts zu reparieren war.
 */
export async function inventurSammelaufrufReparieren(
  postenId: number, markeKey: number, parameter: Record<string, unknown> | null | undefined,
  fragen: EinzelnFragen,
): Promise<string[] | null> {
  const erpIds = erpIdsAus(parameter)
  if (erpIds.length < 2) return null
  const bekannt = await query<{ erp_id: string }>(
    `SELECT erp_id::text AS erp_id FROM core.kostenstelle
      WHERE marke_key = $1 AND inventur_gesperrt_seit IS NOT NULL AND erp_id IS NOT NULL`, [markeKey])
  const gesperrt = await gesperrteFinden(erpIds, new Set(bekannt.map(b => b.erp_id)), fragen)
  if (!gesperrt) return null

  await query(
    `UPDATE core.kostenstelle
        SET inventur_gesperrt_seit = coalesce(inventur_gesperrt_seit, now()), inventur_gesperrt_zuletzt = now()
      WHERE marke_key = $1 AND erp_id::text = ANY($2::text[])`, [markeKey, gesperrt])
  const rest = erpIds.filter(id => !gesperrt.includes(id)).join(',')
  await query(
    `UPDATE sync.warteschlange
        SET parameter = parameter || jsonb_build_object('erpIds', $2::text),
            in_arbeit_seit = NULL, versuche = greatest(0, versuche - 1),
            faellig_ab = now(), gesperrt_seit = NULL, letzter_fehler = NULL
      WHERE posten_id = $1`, [postenId, rest])
  return gesperrt
}

/** Ein gelungener Sammelaufruf hebt die Markierung der enthaltenen Kostenstellen auf. */
export async function inventurSperreAufheben(
  markeKey: number, parameter: Record<string, unknown> | null | undefined,
): Promise<void> {
  const erpIds = erpIdsAus(parameter)
  if (erpIds.length === 0) return
  await query(
    `UPDATE core.kostenstelle SET inventur_gesperrt_seit = NULL, inventur_gesperrt_zuletzt = NULL
      WHERE marke_key = $1 AND erp_id::text = ANY($2::text[]) AND inventur_gesperrt_seit IS NOT NULL`,
    [markeKey, erpIds])
}
