/**
 * Warenstamm mit Datenfehler bei FoodNotify (0167, 08.12.2026).
 *
 * Bar Enchilada Augsburg (erpId 10262) beantwortet `fn:warenstamm` seit
 * mindestens 21.11.2026 jede Nacht mit HTTP 500 „NonUniqueResultException:
 * More than one result was found…" — derselbe Doctrine-Fehler, den dieselbe
 * Kostenstelle seit 31.08.2026 an einzelnen Bestellpositionen zeigt
 * (docs/foodnotify-http500.md). Ein Datenfehler in FoodNotifys Datenbank,
 * kein Ausfall: die Antwort ist jede Nacht dieselbe. Bis hierhin lief er in
 * den gewöhnlichen Fehlerpfad — jede Nacht ein neuer Posten, viermal versucht,
 * aufgegeben, dreimal wiederbelebt, am 08.12.2026 sechs „endgültige" und vier
 * „wird erneut versucht" in der Nachtmeldung.
 *
 * Jetzt wie die Kostenstellen ohne Warenwirtschaft (erp_fehlt.ts, 0164): die
 * Kostenstelle wird markiert (core.kostenstelle.warenstamm_defekt_seit), der
 * Posten schließt als 'quelle_defekt' (nicht wiederbelebt, nicht in
 * mart.posten_aufgegeben), der Einreihweg fragt den Warenstamm nur noch
 * einmal je FN_WARENSTAMM_DEFEKT_PROBE_TAGE, und ein Erfolg hebt die Markierung
 * auf. Sichtbar als Zustand 'quelle defekt' in mart.warenstamm_stand (Regel 10).
 *
 * NUR der Warenstamm. Bestellungen und Bestellpositionen derselben Kostenstelle
 * laufen weiter — die Liste antwortet, und für die Positionen gibt es den
 * Nachttakt und den Ersatzweg über die Bestellansicht (0135).
 */
import { query } from '../db/pool'

/** HTTP 500 mit Doctrines „NonUniqueResultException" auf den Warenstamm. */
export function istWarenstammDefekt(endpunkt: string, status: number | null | undefined,
                                    fehler: string | null | undefined): boolean {
  return endpunkt === 'fn:warenstamm' && status === 500 && /NonUniqueResultException/.test(fehler ?? '')
}

function erpIdAus(parameter: Record<string, unknown> | null | undefined): number | null {
  const v = parameter?.erpId
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : null
}

/** Markiert die Kostenstelle und schließt den Posten als 'quelle_defekt'. */
export async function warenstammDefektVerbuchen(postenId: number, markeKey: number,
                                                parameter: Record<string, unknown> | null | undefined,
                                                fehler: string): Promise<boolean> {
  const erpId = erpIdAus(parameter)
  if (erpId === null) return false
  await query(
    `UPDATE core.kostenstelle
        SET warenstamm_defekt_seit = coalesce(warenstamm_defekt_seit, now()),
            warenstamm_defekt_zuletzt = now(), warenstamm_defekt_grund = $3
      WHERE marke_key = $1 AND erp_id = $2`, [markeKey, erpId, fehler.slice(0, 300)])
  await query(
    `UPDATE sync.warteschlange
        SET erledigt_am = now(), in_arbeit_seit = NULL, ergebnis = 'quelle_defekt', letzter_fehler = $2
      WHERE posten_id = $1`, [postenId, fehler.slice(0, 2000)])
  return true
}

/** Ein gelungener Warenstamm-Abruf mit dieser erpId hebt die Markierung auf. */
export async function warenstammDefektAufheben(markeKey: number,
                                               parameter: Record<string, unknown> | null | undefined): Promise<void> {
  const erpId = erpIdAus(parameter)
  if (erpId === null) return
  await query(
    `UPDATE core.kostenstelle
        SET warenstamm_defekt_seit = NULL, warenstamm_defekt_zuletzt = NULL, warenstamm_defekt_grund = NULL
      WHERE marke_key = $1 AND erp_id = $2 AND warenstamm_defekt_seit IS NOT NULL`, [markeKey, erpId])
}
