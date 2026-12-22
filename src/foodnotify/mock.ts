/**
 * FoodNotify-Attrappe für den Ende-zu-Ende-Test.
 *
 * Bildet das gemessene Verhalten nach, nicht ein ideales API
 * (docs/foodnotify-api-inventar.md, Login-Protokoll aus dem brew-Chunk):
 *   * JSON-Login auf `/api/user/auth/signin_check` mit
 *     `{email, password, rememberMe}`; Antwort `{type: "LoginSuccess"}`
 *     bei Erfolg, HTTP 401 bei falschen Zugangsdaten
 *   * auf Wunsch `LoginChallenge` — der 2FA-Fall, der abbrechen MUSS
 *   * Session als HttpOnly-Cookie, kein Token im Body
 *   * die payload-Hülle der /api/erp/*-Endpunkte, GESCHACHTELT wie bei
 *     Wilma Wunder (payload → data) — genau die Form, an der das erste
 *     Auspacken gescheitert ist
 *   * Fehler AUCH mit HTTP 200 und isError=true
 *
 * Nur für Tests. Läuft nie im Container mit.
 */

import { readFileSync } from 'node:fs'

/**
 * REZEPTUREN (0132) — sechs echte Enchilada-Rezepte aus dem Einzelabzug
 * (src/foodnotify/fixtures/rezepte.json), dieselbe Lage wie im Original:
 *
 *   * die Liste hat ZWEI Seiten (25 je Seite im Original, hier zwei bzw. ein
 *     Eintrag), Hülle {data, pagination} — gemessen;
 *   * drei Rezepte stehen in KEINER Listenseite und sind nur über
 *     subRecipeId erreichbar (983835, 1048035, 984827) — genau die Lücke, an
 *     der ein Import über ?page=N allein unvollständig wäre;
 *   * eine Kette über drei Ebenen: 200004 in 984827 → 1048035 → 1048034.
 *
 * Kopf, Zutaten und Meta antworten mit der Minimalhülle {data: …}. Die echte
 * Hülle dieser drei Pfade ist NICHT gemessen (der Abzug speicherte sie
 * ausgepackt); `auspacken` behandelt alle bekannten Formen gleich.
 */
const REZEPTE = JSON.parse(readFileSync(
  new URL('./fixtures/rezepte.json', import.meta.url), 'utf8')).rezepte as Record<string, {
    in_liste: boolean; kopf: Record<string, unknown>; zutaten: unknown[]; meta: unknown }>
const REZEPTLISTE: Record<number, string[]> = { 1: ['1032008', '1048034'], 2: ['1030679'] }

function rezeptAntwort(pfad: string, url: URL, fremd = false): unknown | null {
  // recipe-viewer ist der Token-Pfad der Rezeptliste (0160) — dieselbe Antwort
  // wie /api/recipes, gemessen am 19.11.2026 bei allen vier Marken.
  if (pfad === '/api/recipes' || pfad === '/api/recipe-viewer/recipes') {
    const seite = Number(url.searchParams.get('page') ?? 1)
    const ids = REZEPTLISTE[seite] ?? []
    return {
      data: ids.map(id => REZEPTE[id]!.kopf),
      pagination: { currentPage: seite, totalPages: Object.keys(REZEPTLISTE).length,
                    perPage: 25, totalItems: Object.values(REZEPTLISTE).flat().length },
    }
  }
  const m = pfad.match(/^\/api\/recipes\/(\d+)(\/ingredients|\/meta)?$/)
  if (!m) return null
  const r = REZEPTE[m[1]!]
  if (!r) return null
  // Fremde Huelle zum Test der Formpruefung: ein Objekt statt der Liste.
  if (m[2] === '/ingredients') return fremd ? { ingredients: r.zutaten } : { data: r.zutaten }
  if (m[2] === '/meta') return { data: r.meta }
  return { data: r.kopf }
}

/**
 * KASSENARTIKEL (0155) — synthetische Antwort von
 * /api/pos/mapping/{connectionId}/articles für die Anbindung 1907 (Küche
 * Aposto Gera in dieser Attrappe). Die FORM ist gemessen (Wilma Wunder,
 * 19.11.2026): keine Hülle, keine Seiten, items[] neben location,
 * restaurantId, canCreateRecipes, ingestIssues[]. Die Werte sind erfunden
 * (src/foodnotify/fixtures/pos_artikel.json).
 */
const POS_ARTIKEL = JSON.parse(readFileSync(
  new URL('./fixtures/pos_artikel.json', import.meta.url), 'utf8')) as {
    items: Array<Record<string, unknown> & { remoteProductId: number }>; [k: string]: unknown }
const POS_ANBINDUNGEN = new Set([1907])

/**
 * REZEPTE JE BETRIEB (0166) — /api/pos/mapping/{id}/link-targets. Die Form
 * der Antwort vom 19.11.2026 (Liste ohne Hülle, ganze Rezeptliste des Kontos),
 * synthetische Werte (src/foodnotify/fixtures/betrieb_rezepte.json). Wie
 * FoodNotify hängt die Antwort nicht von der Anbindung ab — jede bekannte
 * Anbindung liefert dieselbe Liste.
 */
const BETRIEB_REZEPTE = JSON.parse(readFileSync(
  new URL('./fixtures/betrieb_rezepte.json', import.meta.url), 'utf8')) as Array<Record<string, unknown> & { recipeId: number }>

/**
 * WARENSTAMM (0157) — synthetische Antwort von /api/{erpId}/products für die
 * Kostenstellen 990302 und 990402 dieser Attrappe. Die FORM ist gemessen an
 * der echten Kostenstelle 7984 (Bar Ballplatz, 19.11.2026), mit
 * Katalogfeldern — nicht am Testrestaurant 11035: erp-Hülle, darin current_page,
 * current_page_size, page_count, total_count und data[]. Die Werte sind
 * erfunden (src/foodnotify/fixtures/warenstamm.json). Die Attrappe blättert
 * wie das Original nach page und page_size und meldet ihre Seitengröße selbst.
 */
const WARENSTAMM = JSON.parse(readFileSync(
  new URL('./fixtures/warenstamm.json', import.meta.url), 'utf8')) as {
    payload: { data: Array<Record<string, unknown> & { id: number }>; [k: string]: unknown }; [k: string]: unknown }
const WARENSTAMM_ERP = new Set([990302, 990402])

export type FnMockOptionen = {
  port?: number
  /**
   * Pfad → ab dem wievielten Aufruf die Antwort leer wird (200, Hülle
   * korrekt, null Zeilen). Für den Test der Leere-200er-Regel: erst Daten,
   * dann Stille — lautlos wie im Original.
   */
  leerAb?: Record<string, number>
  /**
   * erpIds, auf die die Attrappe mit HTTP 403 antwortet — dieselbe Antwort,
   * die FoodNotify am 03.08.2026 fuer Kostenstelle 11805 gab.
   *
   * DER FALL, DEN ES ZU TESTEN GILT: 403 heisst dort NICHT „dieser Zugang
   * nicht", sondern „diese Kostenstelle nicht". FoodNotify betreibt in einem
   * Mandanten auch Betriebe, die uns nicht gehoeren. Der Worker muss das vom
   * Kontoproblem unterscheiden — und irgendwann aufhoeren zu fragen (0075).
   */
  verboten?: number[]
}

/**
 * DER TOKEN-WEG (0160). Die Attrappe ist zugleich `FN_BASE_URL` und
 * `FN_TOKEN_BASE_URL` (der Host des Token-Wegs folgt in Tests der
 * Sitzungsbasis, src/config.ts). Ein Aufruf mit `Authorization: Bearer …`
 * wird wie im Original behandelt (gemessen 18./19.11.2026):
 *   * gültiges Token und ein Pfad, den das Token trägt → dieselbe Antwort wie
 *     mit Sitzung (Rezeptliste nur über recipe-viewer);
 *   * gültiges Token, Pfad trägt es nicht (Bestellpositionen, Inventuren,
 *     /api/recipes?page=N, Profil, Standorte …) → 403 „This endpoint does not
 *     support scope-limited tokens.";
 *   * unbekanntes Token → 401;
 *   * `tokenModus('abgewiesen')` → 403 scope-limited auf JEDEM Pfad (Scope
 *     entzogen), `'kaputt'` → 502, `'fremd'` → 200 mit fremder Form.
 * Token-Aufrufe zählen in `tokenZaehler`, NICHT in `zaehler` — sonst
 * verschöbe ein Test, der Tokens aus der .env erbt, jede Zählung der
 * Sitzungspfade.
 */
const TOKEN_TRAEGT: RegExp[] = [
  /^\/api\/recipe-viewer\/recipes$/, /^\/api\/recipes\/\d+(\/ingredients|\/meta)?$/,
  /^\/api\/pos\/mapping\/\d+\/articles$/, /^\/api\/\d+\/products$/,
  /^\/api\/core\/business\/\d+\/restaurants$/, /^\/api\/erp\/core\/\d+\/erps$/,
  /^\/api\/\d+\/shop-order\/paginate$/, /^\/api\/\d+\/shop-order\/[^/]+$/,
]

/**
 * Zwei Benutzer, zwei Verhalten:
 *   test@aposto.eu / geheim  →  LoginSuccess
 *   zfa@aposto.eu  / geheim  →  LoginChallenge (2FA — muss ohne Retry abbrechen)
 */
export function fnMockStarten(opt: FnMockOptionen = {}) {
  let anmeldungen = 0
  const zaehler: Record<string, number> = {}
  const sessions = new Set<string>()
  const verboten = new Set<number>(opt.verboten ?? [])
  /**
   * Kuenstliche Antwortverzoegerung, zur Laufzeit umstellbar.
   *
   * Dieselbe Bauart und derselbe Grund wie `verbieten()` weiter unten:
   * `config` friert `FN_BASE_URL` beim ersten Import ein, es gibt in der
   * ganzen Testdatei also genau EINE FoodNotify-Attrappe — eine Option im
   * Konstruktor kaeme fuer spaetere Suiten zu spaet.
   *
   * Gebraucht seit Migration 0082: im Test stehen beide Takte auf 0 ms, und
   * ohne Verzoegerung ist eine der beiden Schlangen abgearbeitet, bevor die
   * andere ihre erste Antwort hat. Ein Lauf mit zwei Schleifen saehe in
   * `sync.aufgabe` dann genauso aus wie einer mit einer — der Test waere
   * gruen, ohne irgendetwas zu zeigen.
   */
  let langsamMs = 0
  /**
   * Pfade, die mit HTTP 500 antworten — der Fall der 282 Bestellungen vom
   * 04.08.2026 (docs/foodnotify-http500.md): deterministisch, an die eine
   * Ressource gebunden, Fehlerkoerper ohne verwertbare Meldung. Zur Laufzeit
   * umstellbar, aus demselben Grund wie `verbieten()` unten.
   */
  const kaputt = new Set<string>()
  /** /ingredients in einer fremden Huelle ({ingredients: [...]}) — zur Laufzeit umstellbar. */
  let rezeptHuelleFremd = false
  /**
   * Pfade, die mit dem VALIDIERUNGS-404 der neuen Code-Generation antworten
   * (18.11.2026, docs/foodnotify-interna-aus-fehlermeldungen.md §4): HTTP 404,
   * Text „Dieser Wert sollte nicht leer sein." — so meldet FoodNotify einen
   * fehlenden Pflichtparameter. Der Fall, den es zu testen gilt: ein
   * geaenderter Pflichtparameter an /api/recipes/{id} darf nicht aussehen wie
   * ein geloeschtes Rezept. Gemessen sind nur Text, Status und Laenge (98 Bytes);
   * die Huelle {statusCode, title, message} ist eine der beiden Fehlerformen der
   * neuen Generation (interna §1), fuer genau diesen Fall NICHT gemessen.
   * Zur Laufzeit umstellbar, aus demselben Grund wie `verbieten()`.
   */
  const validierung = new Set<string>()
  /**
   * Kassenartikel (0155), zur Laufzeit umstellbar wie `verbieten()`:
   *   posOhne       remoteProductIds, die in der Antwort fehlen (Test „fehlt seit")
   *   posForm       'fremd' = recipeId umbenannt (Formprüfung), 'leer' = items: []
   *   verzoegert    Pfad → Verzögerung in ms NUR für diesen Pfad — die
   *                 Zeitgrenze eines langsamen Pfads lässt sich so prüfen, ohne
   *                 die Anmeldung mitzubremsen (die hat ANFRAGE_TIMEOUT_MS)
   */
  const posOhne = new Set<number>()
  let posForm: 'echt' | 'fremd' | 'leer' = 'echt'
  // Rezepte je Betrieb (0166): ausgelassene Rezepte, Besitzerwechsel, Form.
  const brOhne = new Set<number>()
  const brBesitzer = new Map<number, number>()
  let brForm: 'echt' | 'fremd' | 'leer' | 'doppelt' = 'echt'
  const verzoegert = new Map<string, number>()
  /**
   * Warenstamm (0157), zur Laufzeit umstellbar wie `verbieten()`:
   *   wsOhne       Produkt-ids, die in der Antwort fehlen (Test „fehlt seit")
   *   wsPreis      Produkt-id → anderer unitPrice (Test Preisänderung)
   *   wsForm       'fremd' = unitPrice umbenannt, 'leer' = keine Produkte,
   *                'gekappt' = total_count meldet eins mehr, als geliefert wird
   *   wsSeitenMax  die Seitengröße, die der Server höchstens annimmt (Test
   *                Folgeseiten) — gemeldet in current_page_size wie im Original
   */
  const wsOhne = new Set<number>()
  const wsPreis = new Map<number, number>()
  /** Produkt-id → anderer pricePerUnit.price (Test Katalogpreisänderung); null = Katalogeintrag entfernen. */
  const wsKatalog = new Map<number, number | null>()
  let wsForm: 'echt' | 'fremd' | 'leer' | 'gekappt' = 'echt'
  let wsSeitenMax = Infinity
  /** Token-Weg (0160), zur Laufzeit umstellbar wie `verbieten()`. */
  const gueltigeTokens = new Set<string>()
  let tokenModus: 'ok' | 'abgewiesen' | 'kaputt' | 'fremd' = 'ok'
  const tokenZaehler: Record<string, number> = {}

  const json =(body: unknown, init: ResponseInit = {}) =>
    new Response(JSON.stringify(body), {
      ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    })

  const server = Bun.serve({
    port: opt.port ?? 0,
    async fetch(req) {
      const url = new URL(req.url)
      const pfad = url.pathname
      const bearer = (req.headers.get('authorization') ?? '').match(/^Bearer (.+)$/)?.[1] ?? null
      if (bearer !== null) tokenZaehler[pfad] = (tokenZaehler[pfad] ?? 0) + 1
      else zaehler[pfad] = (zaehler[pfad] ?? 0) + 1
      if (langsamMs) await Bun.sleep(langsamMs)
      const pfadVerzoegerung = verzoegert.get(pfad)
      if (pfadVerzoegerung) await Bun.sleep(pfadVerzoegerung)

      if (pfad === '/api/user/auth/signin_check' && req.method === 'POST') {
        anmeldungen++
        const body = await req.json().catch(() => ({})) as Record<string, unknown>
        if (body.password !== 'geheim'
            || (body.email !== 'test@aposto.eu' && body.email !== 'zfa@aposto.eu')) {
          return json({ message: 'Invalid credentials.' }, { status: 401 })
        }
        if (body.email === 'zfa@aposto.eu') {
          // 2FA: erst die Challenge, KEIN Session-Cookie.
          return json({ type: 'LoginChallenge', availableMethods: ['email'] })
        }
        const sitzung = `fnsess-${anmeldungen}`
        sessions.add(sitzung)
        return json({ type: 'LoginSuccess' }, {
          headers: { 'set-cookie': `PHPSESSID=${sitzung}; Path=/; HttpOnly` },
        })
      }

      // Token-Weg (0160): Prüfung wie im Original, danach dieselben Antworten wie mit Sitzung.
      if (bearer !== null) {
        if (!gueltigeTokens.has(bearer)) return json({ code: 401, message: 'Invalid JWT Token' }, { status: 401 })
        const scope = { message: 'This endpoint does not support scope-limited tokens.' }
        if (tokenModus === 'abgewiesen' || !TOKEN_TRAEGT.some(r => r.test(pfad))) return json(scope, { status: 403 })
        if (tokenModus === 'kaputt') return json({ message: 'Bad Gateway' }, { status: 502 })
        if (tokenModus === 'fremd') return json({ ganzAnders: true })
      } else {
        // Alles andere braucht die Sitzung.
        const cookie = req.headers.get('cookie') ?? ''
        const angemeldet = [...sessions].some(s => cookie.includes(s))
        if (!angemeldet) return json({ message: 'Unauthenticated' }, { status: 401 })
      }

      /**
       * Die verbotene Ressource. Steht VOR `leerAb` und vor dem Router:
       * 403 kommt im Original ebenfalls, bevor irgendein Inhalt entsteht.
       */
      const erp = pfad.match(/^\/api\/(\d+)\//)?.[1]
      if (erp && verboten.has(Number(erp))) {
        return json({ message: 'Forbidden' }, { status: 403 })
      }

      /**
       * Die kaputte Ressource: HTTP 500 mit nichtssagendem JSON-Koerper,
       * wie im Original. Steht vor `leerAb` und dem Router — der Fehler
       * entsteht dort, bevor irgendein Inhalt entsteht.
       */
      if (kaputt.has(pfad)) {
        return json({ errors: [], code: 500, isError: true, payload: null }, { status: 500 })
      }

      if (validierung.has(pfad)) {
        return json({ statusCode: 404, title: 'Not Found', message: 'Dieser Wert sollte nicht leer sein.' },
                    { status: 404 })
      }

      const abWann = opt.leerAb?.[pfad]
      if (abWann !== undefined && zaehler[pfad]! >= abWann) {
        // HTTP 200, Hülle korrekt, null Zeilen — lautlos wie im Original.
        return json({ errors: [], code: 200, isError: false, payload: { data: [] } })
      }

      switch (pfad) {
        case '/api/profile':
          return json({ data: { id: 18336, firstName: 'Admin', lastName: 'Aposto',
                                email: 'test@aposto.eu', emailVerified: true } })
        case '/api/core/business/18336/restaurants':
          return json({ data: [
            { id: 10426, name: 'Aposto Aalen', timezone: 'Europe/Vienna' },
            { id: 10436, name: 'Aposto Gera', timezone: 'Europe/Vienna' },
          ] })
        case '/api/erp/all':
          // Die payload-Hülle — mit Verwaltungsfeldern, wie gemessen.
          return json({ errors: [], code: 200, isError: false, payload: [
            { id: 10483, costCenter: { id: 10920, name: 'Küche Aposto Gera ',
              restaurant: { id: 10436, name: 'Aposto Gera' } } },
            { id: 10484, costCenter: { id: 10921, name: 'Bar Aposto Gera ',
              restaurant: { id: 10436, name: 'Aposto Gera' } } },
          ] })
        case '/api/pos/locations':
          return json({ errors: [], code: 200, isError: false, payload: {
            userId: 18336,
            locations: [
              { restaurant: 'Aposto Gera', restaurantId: 10436,
                costCenter: 'Küche Aposto Gera ', costCenterId: 10920,
                connection: { connectionId: 1907, deviceType: { name: 'amadeus', matchingStrategy: 'plu' } } },
              { restaurant: 'Aposto Aalen', restaurantId: 10426,
                costCenter: 'Küche Aposto Aalen', costCenterId: 10669 },
            ],
          } })
        case '/api/10483/shop-order/paginate': {
          // Drei Seiten, chronologisch aufsteigend: vorne die alten
          // Bestellungen, hinten die neueste — der e2e-Test beweist damit,
          // dass der Backfill die LETZTEN Seiten zuerst abarbeitet (3 vor 2).
          // Die Liste traegt denselben Status wie der Kopf, in derselben
          // Objektform — hier fehlte er ganz, obwohl `bestellliste()` ihn
          // liest und schreibt. Ein Feld, das die Attrappe nicht kennt,
          // kann kein Test pruefen.
          const seite = Number(url.searchParams.get('page') ?? 1)
          const seiten: Record<number, unknown[]> = {
            1: [
              { id: 'b1', orderNumber: 'A-100', timeCreated: '2021-10-15T09:00:00+00:00',
                shopOrderStatus: { name: 'imported' } },
              { id: 'b2', orderNumber: 'A-101', timeCreated: '2021-10-16T09:00:00+00:00',
                shopOrderStatus: { name: 'canceled' } },
            ],
            2: [{ id: 'b3', orderNumber: 'A-102', timeCreated: '2024-05-01T09:00:00+00:00',
                  shopOrderStatus: { name: 'imported' } }],
            3: [{ id: 'b4', orderNumber: 'A-103', timeCreated: '2026-07-30T09:00:00+00:00',
                  shopOrderStatus: { name: 'pending' } }],
          }
          return json({
            order_by: 'timeCreated', order_direction: 'ASC',
            current_page: seite,
            current_page_size: 25, page_count: 3, total_count: 4, currency: 'EUR',
            data: seiten[seite] ?? [],
          })
        }
        case '/api/10484/shop-order/paginate':
          // Die Bar bestellt nicht über FoodNotify — leer VON ANFANG AN.
          // Das ist der legitime Leerfall: keine Abweichung, ergebnis ok.
          return json({
            order_by: 'timeCreated', order_direction: 'ASC',
            current_page: 1, current_page_size: 25, page_count: 0, total_count: 0,
            currency: 'EUR', data: [],
          })
        /**
         * DER STATUS IST EIN OBJEKT: `{"name": "imported"}`.
         *
         * Hier stand bis zum 04.08.2026 `shopOrderStatus: 'delivered'` —
         * eine flache Zeichenkette und ein Wort, das FoodNotify gar nicht
         * kennt. Das Vokabular ist `imported | pending | canceled |
         * accepted | finished` (gemessen an 44.271 Bestellkoepfen im
         * Rohbestand). Weil die Attrappe eine Zeichenkette lieferte, war
         * `String(status)` hier harmlos und im Echtbestand
         * `[object Object]` — in jeder Zeile, ueber alle vier Marken.
         *
         * b2 ist deshalb STORNIERT: der Fall, um den es fachlich geht,
         * muss durch die ganze Kette laufen, nicht nur durch den Parser.
         */
        case '/api/10483/shop-order/b1':
          // Kopf wie im Inventar §4: Lieferant, Liefertermin, Rechnung dran.
          return json({ data: {
            id: 'b1', orderNumber: 'A-100', shopOrderStatus: { name: 'imported' },
            timeCreated: '2021-10-15T09:00:00+00:00', comment: null,
            markedShop: { shopId: 6316, name: 'Distra Aposto' },
            markedShopOrder: { total: 214.5, deliveryDate: { timestamp: 1634428800 }, orderId: 'b1' },
            shopOrderInvoices: [{ invoiceNumber: 'RE-2021-4711', invoiceDate: '2021-10-18' }],
          } })
        case '/api/10483/shop-order/b2':
          return json({ data: {
            id: 'b2', orderNumber: 'A-101', shopOrderStatus: { name: 'canceled' },
            timeCreated: '2021-10-16T09:00:00+00:00', comment: 'Eilbestellung',
            markedShop: { shopId: 6316, name: 'Distra Aposto' },
            markedShopOrder: { total: 68.4, deliveryDate: null, orderId: 'b2' },
            shopOrderInvoices: [],
          } })
        /**
         * Die Positionen tragen `amount: 0` und die echte Menge in
         * `adjustedQuantity` — so, wie FoodNotify sie am 02.08.2026 an
         * 13.126 echten Positionen ausnahmslos geliefert hat.
         *
         * Vorher stand hier `amount: 10`, weil das Feld im Inventar so
         * notiert war. Der Test war deshalb gruen, waehrend im Bestand
         * JEDER Stueckpreis auf NULL stand. Eine Attrappe, die ein
         * plausibleres Schema nachbildet als das echte, prueft nichts.
         */
        case '/api/10483/shop-order/b1/change':
          return json({ data: [
            { id: 9001, sumPrice: 190.5, amount: 0, adjustedQuantity: 10, newPrice: null,
              isNotEqualSumPrice: false, isSubstituted: false, totalUnitQuantity: 60,
              shopOrderMappingProduct: {
                name: 'Prosecco Spumante Zardetto 0,75L', packagingQuantity: 6,
                unitQuantity: 0.75, unit: { id: 1, name: 'l' },
                concreteProduct: { id: 200027, name: 'Prosecco Spumante Zardetto 0,75L', unit: 'l', unitQuantity: 0.75 },
              } },
            { id: 9002, sumPrice: 24, amount: 0, adjustedQuantity: 2, newPrice: 12.5,
              isNotEqualSumPrice: true, isSubstituted: false, totalUnitQuantity: 20,
              shopOrderMappingProduct: {
                name: 'Zwiebeln Rot Sack 10Kg', packagingQuantity: 10,
                unitQuantity: 1, unit: { id: 2, name: 'kg' },
                concreteProduct: { id: 15790513, name: 'Zwiebeln Rot Sack 10Kg', unit: 'kg', unitQuantity: 1 },
              } },
          ] })
        case '/api/10483/shop-order/b3':
          return json({ data: {
            id: 'b3', orderNumber: 'A-102', shopOrderStatus: { name: 'imported' },
            timeCreated: '2024-05-01T09:00:00+00:00', comment: null,
            markedShop: { shopId: 6316, name: 'Distra Aposto' },
            markedShopOrder: { total: 31.2, deliveryDate: null, orderId: 'b3' },
            shopOrderInvoices: [],
          } })
        case '/api/10483/shop-order/b4':
          return json({ data: {
            id: 'b4', orderNumber: 'A-103', shopOrderStatus: { name: 'pending' },
            timeCreated: '2026-07-30T09:00:00+00:00', comment: null,
            markedShop: { shopId: 6316, name: 'Distra Aposto' },
            markedShopOrder: { total: 45.9, deliveryDate: null, orderId: 'b4' },
            shopOrderInvoices: [],
          } })
        case '/api/10483/shop-order/b4/change':
          return json({ data: [
            { id: 9005, sumPrice: 45.9, amount: 0, adjustedQuantity: 3, newPrice: null,
              isNotEqualSumPrice: false, isSubstituted: false, totalUnitQuantity: 9,
              shopOrderMappingProduct: {
                name: 'Limoncello 0,7L', packagingQuantity: 3, unitQuantity: 0.7,
                unit: { id: 1, name: 'l' },
                concreteProduct: { id: 450063, name: 'Limoncello 0,7L', unit: 'l', unitQuantity: 0.7 },
              } },
          ] })
        case '/api/10483/shop-order/b3/change':
          return json({ data: [
            { id: 9004, sumPrice: 31.2, amount: 0, adjustedQuantity: 12, newPrice: null,
              isNotEqualSumPrice: false, isSubstituted: false, totalUnitQuantity: 12,
              shopOrderMappingProduct: {
                name: 'Holunderbluetensirup 0,7L', packagingQuantity: 6, unitQuantity: 0.7,
                unit: { id: 1, name: 'l' },
                concreteProduct: { id: 9085, name: 'Holunderbluetensirup 0,7L', unit: 'l', unitQuantity: 0.7 },
              } },
          ] })
        case '/api/10483/shop-order/b2/change':
          return json({ data: [
            { id: 9003, sumPrice: 68.4, amount: 0, adjustedQuantity: 4, newPrice: null,
              isNotEqualSumPrice: false, isSubstituted: true, totalUnitQuantity: 16,
              shopOrderMappingProduct: {
                name: 'Auberginen Kg', packagingQuantity: 4, unitQuantity: 1,
                unit: { id: 2, name: 'kg' },
                concreteProduct: { id: 12700510, name: 'Auberginen Kg', unit: 'kg', unitQuantity: 1 },
              } },
          ] })
        case '/api/999/shop-order/paginate':
          // Fremde erpId: FoodNotify meldet das mit 200 und isError=true.
          return json({ errors: ['object not found'], code: 404, isError: true, payload: null })

        /**
         * B1 · Inventuren — EIN Aufruf für BEIDE Aposto-Gera-Kostenstellen
         * zugleich (erpIds[]=10483&erpIds[]=10484), nicht einer je
         * Kostenstelle. Zwei Seiten, damit derselbe Test wie bei
         * Bestellungen möglich ist: Seite 1 reiht Seite 2 rückwärts ein.
         *
         * DIE HÜLLE IST HIER NICHT GEMESSEN, NUR ABGELEITET: /api/erp/* nutzt
         * sonst {code,errors,isError,payload}, und genau an DIESEM Endpunkt
         * (Wilma Wunder, 275 Inventuren) ist die Exploration einmal auf eine
         * geschachtelte payload→data-Form hereingefallen (Inventar §1, §8b).
         * Diese Attrappe bildet payload→{data,pagination} nach — die
         * plausibelste Lesart, keine Messung. src/foodnotify/endpunkte.ts
         * trägt denselben Vorbehalt im `hinweis`-Feld.
         */
        case '/api/erp/stocktakings': {
          // Seit 17.12.2026: EINE verweigerte erpId laesst den ganzen Aufruf
          // scheitern (0169, gemessen 22.12.2026 an 11805).
          if (url.searchParams.getAll('erpIds[]').some(id => verboten.has(Number(id)))) {
            return json({ statusCode: 403, title: 'AccessDeniedHttpException',
                          message: 'You do not have access to this ERP.' }, { status: 403 })
          }
          const seite = Number(url.searchParams.get('page') ?? 1)
          const seiten: Record<number, unknown[]> = {
            1: [
              { id: 'inv-1', erpId: 10483, name: 'Kücheninventur Juli', type: 'full',
                createdAt: '2026-07-01T08:00:00+00:00', timeModified: '2026-07-01T10:00:00+00:00',
                status: { name: 'signed' }, totalNumberOfItems: 2, note: null },
            ],
            2: [
              { id: 'inv-2', erpId: 10484, name: 'Barinventur August', type: 'full',
                createdAt: '2026-08-01T08:00:00+00:00', timeModified: null,
                status: { name: 'counting' }, totalNumberOfItems: 1, note: 'Nachzählung offen' },
            ],
          }
          return json({
            data: seiten[seite] ?? [],
            pagination: { perPage: 1, currentPage: seite, totalPages: 2, totalItems: 2 },
          })
        }

        /**
         * DIE ZÄHLUNG EINER INVENTUR — PAGINIERT, UND ZWAR ECHT.
         *
         * Bis zum 13.08.2026 lieferte diese Attrappe eine nackte Liste ohne
         * Seitenangabe, und der Pfadbau kannte keinen `page`-Parameter. Beides
         * zusammen hiess: der Fehler, der in Produktion neun Inventuren bei
         * exakt 800 Positionen abschnitt (936 fehlende Positionen), konnte
         * hier gar nicht auftreten. Eine Attrappe, die den Fehlerfall nicht
         * herstellen kann, beweist nichts.
         *
         * `inv-1` hat deshalb ZWEI Seiten bei perPage 1. Das prüft beides in
         * einem Durchgang: dass Seite 2 überhaupt geholt wird, und dass sie
         * nicht löscht, was Seite 1 geschrieben hat.
         */
        default: {
          const rezept = rezeptAntwort(pfad, url, rezeptHuelleFremd)
          if (rezept) return json(rezept)
          const pos = pfad.match(/^\/api\/pos\/mapping\/(\d+)\/articles$/)
          if (pos) {
            if (!POS_ANBINDUNGEN.has(Number(pos[1]))) break
            const items = posForm === 'leer' ? []
              : POS_ARTIKEL.items.filter(a => !posOhne.has(a.remoteProductId)).map(a => {
                  if (posForm !== 'fremd') return a
                  // Umbenanntes Pflichtfeld: ohne Formprüfung hiesse das „kein Artikel hat ein Rezept".
                  const { recipeId, ...rest } = a
                  return { ...rest, recipe_id: recipeId }
                })
            return json({ ...POS_ARTIKEL, _hinweis: undefined, items })
          }
          const lt = pfad.match(/^\/api\/pos\/mapping\/(\d+)\/link-targets$/)
          if (lt) {
            if (!POS_ANBINDUNGEN.has(Number(lt[1]))) break
            if (brForm === 'fremd') return json({ data: { recipes: BETRIEB_REZEPTE } })
            const liste = brForm === 'leer' ? []
              : BETRIEB_REZEPTE.filter(r => !brOhne.has(r.recipeId))
                  .map(r => (brBesitzer.has(r.recipeId) ? { ...r, restaurantId: brBesitzer.get(r.recipeId) } : r))
            return json(brForm === 'doppelt' ? [...liste, liste[0]] : liste)
          }
          const ws = pfad.match(/^\/api\/(\d+)\/products$/)
          if (ws) {
            if (!WARENSTAMM_ERP.has(Number(ws[1]))) break
            const alle = wsForm === 'leer' ? []
              : WARENSTAMM.payload.data.filter(p => !wsOhne.has(p.id)).map(p => {
                  let mitPreis: Record<string, unknown> & { id: number } = wsPreis.has(p.id) ? { ...p, unitPrice: wsPreis.get(p.id) } : p
                  if (wsKatalog.has(p.id)) {
                    const k = wsKatalog.get(p.id)
                    mitPreis = { ...mitPreis, pricePerUnit: k === null ? null
                      : { ...(mitPreis.pricePerUnit as object ?? { quantity: 1, unit: 'KG' }), price: k } }
                  }
                  if (wsForm !== 'fremd') return mitPreis
                  // Umbenanntes Pflichtfeld: ohne Formprüfung hiesse das „alle Preise entfallen".
                  const { unitPrice, ...rest } = mitPreis
                  return { ...rest, price: unitPrice }
                })
            const seite = Number(url.searchParams.get('page') ?? 1)
            const gewuenscht = Number(url.searchParams.get('page_size') ?? 20)
            const groesse = Math.min(gewuenscht, wsSeitenMax)
            const gesamt = alle.length + (wsForm === 'gekappt' ? 1 : 0)
            return json({
              ...WARENSTAMM, _hinweis: undefined,
              payload: {
                ...WARENSTAMM.payload,
                current_page: seite, current_page_size: groesse,
                page_count: Math.ceil(gesamt / groesse), total_count: gesamt,
                data: alle.slice((seite - 1) * groesse, seite * groesse),
              },
            })
          }
          const items = pfad.match(/^\/api\/erp\/stocktakings\/([^/]+)\/items$/)
          if (!items) break
          const seite = Number(url.searchParams.get('page') ?? 1)
          // Wie im Inventar §4 belegt: Sollbestand, gezählte Menge, Preis je
          // Basiseinheit. Eine Position ohne shopArticleId (item-2) prüft den
          // Rückfall auf ware_key = NULL.
          const zaehlungen: Record<string, unknown[][]> = {
            'inv-1': [
              [{ id: 'item-1', name: 'Granini Orangensaft Mw 6X1,00',
                 shopArticleId: 'L-9001', shopName: 'HFS Getränke', baseUnit: 'ml',
                 theoreticalStockLevelInBaseUnits: 29612.59, countedAmountInBaseUnits: 6000,
                 reviewAmountInBaseUnits: 6000, pricePerBaseUnit: 0.0025533 }],
              [{ id: 'item-2', name: 'Zwiebeln Rot Sack 10Kg',
                 shopArticleId: null, shopName: null, baseUnit: 'kg',
                 theoreticalStockLevelInBaseUnits: 12, countedAmountInBaseUnits: 10.5,
                 reviewAmountInBaseUnits: null, pricePerBaseUnit: 2.4 }],
            ],
            'inv-2': [
              [{ id: 'item-3', name: 'Prosecco Spumante Zardetto 0,75L',
                 shopArticleId: 'L-9002', shopName: 'Distra Aposto', baseUnit: 'l',
                 theoreticalStockLevelInBaseUnits: 8.25, countedAmountInBaseUnits: 6,
                 reviewAmountInBaseUnits: null, pricePerBaseUnit: 8.9 }],
            ],
          }
          const alle = zaehlungen[items[1]!]
          if (!alle) break
          /**
           * DIE HÜLLE IST SEIT DEM 13.08.2026 GEMESSEN, nicht mehr abgeleitet.
           * Am Rohbestand aller 358 Antworten in Produktion geprüft: beide
           * stocktakings-Pfade antworten mit `{data, pagination}` auf der
           * OBERSTEN Ebene — NICHT mit der erp-Hülle
           * `{code,errors,isError,payload}`, die der übrige /api/erp/*-Zweig
           * verwendet. Die alte Annahme stand als Vorbehalt in
           * endpunkte.ts und hier; sie ist damit widerlegt
           * (docs/foodnotify-api-inventar.md).
           */
          return json({
            data: alle[seite - 1] ?? [],
            pagination: {
              perPage: 1, currentPage: seite,
              totalPages: alle.length, totalItems: alle.flat().length,
            },
          })
        }
      }
      return json({ message: 'not found' }, { status: 404 })
    },
  })

  return {
    url: `http://localhost:${server.port}`,
    zaehler,
    /** Aufrufe mit Bearer-Token je Pfad (0160) — getrennt von `zaehler`. */
    tokenZaehler,
    /** Ein Token gültig machen bzw. alle zurücknehmen (null). */
    tokenGueltig: (t: string | null) => { if (t === null) gueltigeTokens.clear(); else gueltigeTokens.add(t) },
    /** 'abgewiesen' = 403 scope-limited überall, 'kaputt' = 502, 'fremd' = 200 in fremder Form, 'ok' = wie gemessen. */
    tokenModus: (m: 'ok' | 'abgewiesen' | 'kaputt' | 'fremd') => { tokenModus = m },
    get anmeldungen() { return anmeldungen },
    /**
     * Eine Ressource im Lauf verbieten bzw. wieder freigeben.
     *
     * WARUM VERAENDERBAR UND NICHT NUR EINE OPTION: `config` friert
     * `FN_BASE_URL` beim ersten Import ein, es gibt im Ende-zu-Ende-Test also
     * genau eine Attrappe. Der 403-Verlauf braucht aber beide Zustaende
     * nacheinander — erst verweigert die Quelle, dann traegt jemand den
     * Anspruch nach. Dieselbe Bauart wie `belegeLoeschen()` in der
     * LINA-Attrappe.
     */
    verbieten: (erpId: number) => { verboten.add(erpId) },
    freigeben: (erpId: number) => { verboten.delete(erpId) },
    /** Antworten kuenstlich verzoegern (0 = aus). Begruendung oben bei `langsamMs`. */
    langsam: (ms: number) => { langsamMs = ms },
    /**
     * Einen Pfad kaputt machen bzw. reparieren (HTTP 500 mit Koerper) —
     * der deterministische Ressourcenfehler aus docs/foodnotify-http500.md.
     * Gleiche Bauart wie `verbieten()`/`freigeben()`, gleicher Grund.
     */
    kaputtMachen: (pfad: string) => { kaputt.add(pfad) },
    reparieren: (pfad: string) => { kaputt.delete(pfad) },
    /** /ingredients in fremder Huelle antworten lassen (Test der Formpruefung, Rezept-Probe). */
    rezeptHuelleFremd: (an: boolean) => { rezeptHuelleFremd = an },
    /** Einen Pfad mit dem Validierungs-404 antworten lassen bzw. zuruecknehmen (siehe `validierung`). */
    validierungsfehler: (pfad: string, an = true) => { if (an) validierung.add(pfad); else validierung.delete(pfad) },
    /** Kassenartikel (0155): diese remoteProductIds aus der Antwort nehmen (leere Liste = alle zurück). */
    posArtikelOhne: (ids: number[]) => { posOhne.clear(); for (const id of ids) posOhne.add(id) },
    /** Kassenartikel (0155): 'fremd' = recipeId umbenannt, 'leer' = items: [], 'echt' = gemessene Form. */
    posArtikelForm: (form: 'echt' | 'fremd' | 'leer') => { posForm = form },
    /** Rezepte je Betrieb (0166): diese recipeIds aus der Antwort nehmen (leere Liste = alle zurück). */
    betriebRezepteOhne: (ids: number[]) => { brOhne.clear(); for (const id of ids) brOhne.add(id) },
    /** Rezepte je Betrieb (0166): restaurantId eines Rezepts umsetzen (null = zurück auf die Fixture). */
    betriebRezeptBesitzer: (id: number, restaurantId: number | null) => {
      if (restaurantId === null) brBesitzer.delete(id); else brBesitzer.set(id, restaurantId)
    },
    /** Rezepte je Betrieb (0166): 'fremd' = Objekt statt Liste, 'leer' = [], 'doppelt' = ein Rezept zweimal. */
    betriebRezepteForm: (form: 'echt' | 'fremd' | 'leer' | 'doppelt') => { brForm = form },
    /** Warenstamm (0157): diese Produkt-ids aus der Antwort nehmen (leere Liste = alle zurück). */
    warenstammOhne: (ids: number[]) => { wsOhne.clear(); for (const id of ids) wsOhne.add(id) },
    /** Warenstamm (0157): unitPrice eines Produkts setzen (null = zurück auf die Fixture). */
    warenstammPreis: (id: number, preis: number | null) => { if (preis === null) wsPreis.delete(id); else wsPreis.set(id, preis) },
    /** Warenstamm (0157): pricePerUnit.price eines Produkts setzen (null = Katalogeintrag weg, undefined = zurück). */
    warenstammKatalogpreis: (id: number, preis: number | null | undefined) => {
      if (preis === undefined) wsKatalog.delete(id); else wsKatalog.set(id, preis)
    },
    /** Warenstamm (0157): 'fremd' = unitPrice umbenannt, 'leer' = keine Produkte, 'gekappt' = eins weniger als gemeldet. */
    warenstammForm: (form: 'echt' | 'fremd' | 'leer' | 'gekappt') => { wsForm = form },
    /** Warenstamm (0157): höchste Seitengröße, die der Server annimmt (Infinity = keine Grenze). */
    warenstammSeitenMax: (n: number) => { wsSeitenMax = n },
    /** Nur DIESEN Pfad um ms verzögern (0 = aus) — für die Zeitgrenze langsamer Pfade. */
    verzoegern: (pfad: string, ms: number) => { if (ms > 0) verzoegert.set(pfad, ms); else verzoegert.delete(pfad) },
    stop: () => server.stop(true),
  }
}
