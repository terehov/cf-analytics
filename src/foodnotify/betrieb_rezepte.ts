/**
 * Rezepte je Betrieb (0166, `fn:betrieb_rezepte`) — nur die Formprüfung.
 *
 * Geladen wird in SQL (`core.rezept_betrieb_laden()`), damit der Neuaufbau aus
 * raw derselbe Weg ist (Regel 4). Diese Prüfung braucht der Client auf dem
 * Token-Weg (src/foodnotify/form.ts, 0160): eine Token-Antwort in fremder Form
 * ist ein Ausfall des Token-Wegs und löst den Rückfall auf die Sitzung aus.
 * Die SQL-Funktion prüft dieselbe Untergrenze noch einmal — sie ist der Lader.
 *
 * Die Form ist GEMESSEN (19.11.2026, alle vier Marken, Token und Sitzung;
 * Rohantworten in belege/fn-token-probe-2026-11-19-1851/, nicht in Git):
 *
 *   [{recipeId, title, restaurantId, imagePath, restaurantName, ingredientCount, updatedAt}, …]
 *
 * Keine Hülle, keine Seiten, die GANZE Rezeptliste des Kontos (Wilma Wunder
 * 13.265 Zeilen, ~3 MB, ~11 s) — gleich, welche Anbindung im Pfad steht.
 * Jede recipeId genau einmal: ein Rezept gehört genau einem Betrieb.
 */
import { auspacken } from './huelle'

export function betriebRezepteStrukturFehler(antwort: unknown): string | null {
  const { daten, fehler } = auspacken(antwort)
  if (fehler) return `Hüllenfehler: ${fehler}`
  if (!Array.isArray(daten)) {
    const form = daten === null ? 'null' : typeof daten
    return `fn:betrieb_rezepte: Antwort passt nicht auf die gemessene Form (Liste erwartet, ${form} erhalten)`
  }
  const ids = new Set<number>()
  for (const e of daten) {
    const ok = e !== null && typeof e === 'object'
      && Number.isInteger((e as Record<string, unknown>).recipeId)
      && Number.isInteger((e as Record<string, unknown>).restaurantId)
    if (!ok) return 'fn:betrieb_rezepte: ein Eintrag ohne recipeId oder restaurantId (ganze Zahl)'
    const id = (e as { recipeId: number }).recipeId
    if (ids.has(id)) return `fn:betrieb_rezepte: recipeId ${id} steht zweimal in derselben Antwort`
    ids.add(id)
  }
  return null
}
