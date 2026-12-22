/**
 * FoodNotify-Endpunktregister — das Gegenstück zu src/lina/endpunkte.ts.
 *
 * Alle Keys tragen das Präfix `fn:`. Daran erkennt der Worker den Mandanten-
 * pfad, und daran lassen sich FoodNotify-Aufgaben in sync.aufgabe von
 * LINA-Aufgaben unterscheiden, ohne eine weitere Spalte zu brauchen.
 *
 * Anders als bei LINA ist der Pfad eine FUNKTION: FoodNotify-Pfade tragen
 * ihre Parameter im Pfad selbst (/api/{erpId}/shop-order/{orderId}), nicht
 * in der Query. Fehlt ein Pflichtparameter, wirft der Bau des Pfads — ein
 * Posten ohne erpId ist ein Einreihungsfehler und soll wie einer aussehen,
 * nicht wie ein HTTP-Fehler.
 *
 * Aufgenommen ist, was Stufe 1 braucht (A1 Organisation, A2 Bestellungen —
 * docs/plan-foodnotify.md §4). Rezepte und Warenstamm folgen mit Stufe 2 als
 * weitere Einträge; genau dafür ist das Register da.
 */

export type FnEndpunkt = {
  key: `fn:${string}`
  zweck: string
  /**
   * Baut den Pfad samt Query. `p` sind die Zusatzparameter des Postens
   * (sync.warteschlange.parameter), `benutzerId` kommt aus der Session.
   */
  pfad: (p: Record<string, string>, benutzerId: number | null) => string
  /** Vorschlag beim Einreihen; dieselbe Skala wie bei LINA (klein gewinnt). */
  prioritaet: number
  hinweis?: string
  /**
   * 'html': die Antwort ist eine Seite der Oberfläche, kein JSON (seit 0135
   * nur fn:bestellansicht). Der Client reicht den Text durch, statt ihn als
   * JSON zu lesen; geprüft wird das Ergebnis des Parsers, nicht das HTML.
   */
  form?: 'html'
  /**
   * 'lang': gemessen langsamer Pfad — der Client nimmt FN_ZEITGRENZE_LANG_MS
   * statt ANFRAGE_TIMEOUT_MS (seit 0155 nur fn:pos_artikel, 19–39 s je Antwort).
   */
  zeitgrenze?: 'lang'
  /**
   * Gesetzt = dieser Eintrag läuft BEVORZUGT ÜBER DAS SCOPE-TOKEN (Bearer,
   * Host `FN_TOKEN_BASE_URL`), mit der Cookie-Sitzung als dauerhaftem
   * Rückfall je Posten (0160, Entscheidung Eugene 19.11.2026). Fehlt das
   * Feld, läuft der Eintrag nur über die Sitzung.
   *
   * `pfad`: nur wo der Token-Weg einen ANDEREN Pfad braucht (fn:rezepte —
   * `/api/recipes?page=N` antwortet dem Token mit 403, `/api/recipe-viewer/
   * recipes?page=N` trägt und lieferte am 19.11.2026 bei allen vier Marken
   * dieselbe Antwort wie der Sitzungspfad). Sonst der Pfad oben. Die
   * Benutzer-ID gibt es auf dem Token-Weg nicht (sie kommt aus der Sitzung);
   * ein Eintrag, der sie braucht, kann nicht über das Token laufen.
   *
   * Wann zurückgefallen wird, entscheidet `FnClient` an EINER Stelle — hier
   * steht nur, wer was bevorzugt.
   */
  token?: { pfad?: (p: Record<string, string>) => string }
}

/**
 * Seitengröße des Warenstamms (0157): gemessen am 19.11.2026 — 1000 wurde
 * angenommen und nicht gekappt (`current_page_size` 1000; alle 206 Produkte
 * der echten Kostenstelle 7984 und alle 746 des Testrestaurants 11035 in
 * einer Antwort). Kein Schalter: ein anderer Wert wäre eine ungemessene
 * Annahme über fremdes Verhalten.
 */
export const WARENSTAMM_SEITENGROESSE = 1000

/** Pflichtparameter holen oder werfen — mit dem Namen im Fehlertext. */
function pflicht(p: Record<string, string>, name: string): string {
  const wert = p[name]
  if (!wert) throw new Error(`Pflichtparameter "${name}" fehlt im Posten`)
  return String(wert)
}

export const FN_ENDPUNKTE: FnEndpunkt[] = [
  // --- A1 · Organisation — wenige Aufrufe je Marke ----------------------
  {
    key: 'fn:profil',
    zweck: 'Benutzer der Sitzung — sichert die Benutzer-ID im Raw-Layer',
    prioritaet: 5,
    pfad: () => '/api/profile',
    hinweis: 'Die Session holt die ID ohnehin nach der Anmeldung; dieser Posten '
      + 'dokumentiert sie zusätzlich in raw.api_antwort.',
  },
  {
    key: 'fn:betriebe',
    zweck: 'Betriebe der Marke mit Zeitzone',
    prioritaet: 5,
    pfad: (_p, benutzerId) => {
      if (!benutzerId) throw new Error('Benutzer-ID fehlt — /api/profile nach der Anmeldung gescheitert?')
      return `/api/core/business/${benutzerId}/restaurants`
    },
    hinweis: 'Der Pfadparameter ist die BENUTZER-ID aus /api/profile, nicht eine '
      + 'Restaurant- oder Kostenstellen-ID (Inventar §6).',
  },
  {
    key: 'fn:kostenstellen',
    zweck: 'Kostenstellen mit erpId — die drei Schlüsselebenen im Zusammenhang',
    prioritaet: 5,
    pfad: () => '/api/erp/all',
    hinweis: 'restaurant.id, costCenter.id und erpId nicht verwechseln — alle drei '
      + 'gehören ins Modell (core.kostenstelle).',
  },
  {
    key: 'fn:pos_standorte',
    zweck: 'Kassenanbindung je Kostenstelle — connectionId und Kassensystem',
    // 6, nicht 5: das Laden ist ein UPDATE auf core.kostenstelle und muss
    // NACH fn:kostenstellen laufen — sonst trifft es null Zeilen und die
    // Kassenanbindung ginge still verloren.
    prioritaet: 6,
    pfad: () => '/api/pos/locations',
    hinweis: 'connection.connectionId ist der Schlüssel für die POS-Zuordnung '
      + '(fn:pos_artikel, 0155). deviceType.name entscheidet, ob die '
      + 'PLU-Brücke trägt — nur bei amadeus.',
  },
  {
    key: 'fn:pos_artikel',
    zweck: 'Kassenartikel einer Kassenanbindung mit zugeordnetem Rezept — die Brücke LINA-Artikel → FoodNotify-Rezept',
    // Nach den Tagesbestellungen (20), vor den Rezeptlisten (40). Die
    // connectionId kommt beim Einreihen aus core.kostenstelle — also vom
    // fn:pos_standorte der Vornacht; eine neue Anbindung kommt einen Tag später.
    prioritaet: 30,
    zeitgrenze: 'lang',
    // Token (0160): am 19.11.2026 an allen vier Marken zeilengleich mit der Sitzung.
    token: {},
    pfad: p => {
      const id = pflicht(p, 'connectionId')
      // Eine Zahl, sonst ist es ein Einreihungsfehler — kein Pfad an FoodNotify.
      if (!/^\d+$/.test(id)) throw new Error(`fn:pos_artikel: connectionId "${id}" ist keine Zahl`)
      return `/api/pos/mapping/${id}/articles`
    },
    hinweis: 'Gemessen 19.11.2026 (Wilma Wunder, 3 von 32 Anbindungen): keine Hülle, keine Seiten — '
      + '{items[], location, restaurantId, canCreateRecipes, ingestIssues[]}; 798 bis 1.171 Artikel, '
      + '19 bis 39 s je Antwort, einer von drei Aufrufen brach ab. Ein Abbruch ist nie „keine Artikel": '
      + 'core wird nur aus einer vollständigen 200er-Antwort geändert. plu = core.artikel.artikelnummer '
      + 'NUR bei kassensystem amadeus (docs/foodnotify-0-1-nummernraum.md).',
  },
  {
    key: 'fn:warenstamm',
    zweck: 'Warenstamm einer Kostenstelle mit Listenpreis (je Einheit), Gebinde, Lieferant und Bestand',
    // Nach den Kassenartikeln (30), vor den Rezeptlisten (40): Tagesgeschäft,
    // ein Aufruf je Kostenstelle. Folgeseiten (nur wenn FoodNotify mehr als
    // eine Seite meldet) tragen dieselbe Priorität.
    prioritaet: 32,
    // Token (0160): am 19.11.2026 bei drei Marken zeilengleich; bei Deutsche
    // Konzepte wich nur cartProductQuantity einer Ware ab (Warenkorbmenge,
    // live, vom Lader nicht gelesen).
    token: {},
    pfad: p => {
      const erpId = pflicht(p, 'erpId')
      const seite = pflicht(p, 'seite')
      // Zahlen, sonst ist es ein Einreihungsfehler — kein Pfad an FoodNotify.
      if (!/^\d+$/.test(erpId) || !/^\d+$/.test(seite)) {
        throw new Error(`fn:warenstamm: erpId "${erpId}" / seite "${seite}" sind keine Zahlen`)
      }
      // Genau die gemessene Form (page, page_size in dieser Reihenfolge, keine Sortierung):
      // order_by ist mit page_size ungemessen, die Zeilen lagen nach id aufsteigend.
      return `/api/${erpId}/products?page=${seite}&page_size=${WARENSTAMM_SEITENGROESSE}`
    },
    hinweis: 'Gemessen 19.11.2026 (Wilma Wunder, erpId 7984 Bar Ballplatz; vorher 11035 = Testrestaurant): '
      + 'erp-Hülle {errors, code, isError, payload: {current_page, current_page_size, page_count, total_count, '
      + 'data[]}}; page_size=1000 lieferte alle 206 Produkte in einem Aufruf (813 KB, 4,6 s), eine Obergrenze '
      + 'darüber ist ungemessen — Seite 1 reiht '
      + 'weitere Seiten ein, und jede Seite muss so viele Zeilen tragen, wie total_count und current_page_size '
      + 'sagen. unitPrice ist der Preis JE EINHEIT (kg, l) und folgt der letzten Bestellung; pricePerUnit ist der '
      + 'Katalogpreis je Einheit und mit packagingUnit(s) nur bei Waren mit Lieferantenkatalog gefüllt (7984: 109 '
      + 'von 206; im Testrestaurant nie). baseUnit* sind immer null. Geladen von core.warenstamm_laden() (SQL, 0157), damit der Neuaufbau aus raw derselbe ist.',
  },
  {
    key: 'fn:betrieb_rezepte',
    zweck: 'Welchem Betrieb gehört ein Rezept — die ganze Rezeptliste des Kontos mit restaurantId',
    // Nach Kassenartikeln (30) und Warenstamm (32), vor den Rezeptlisten (40):
    // Tagesgeschäft, EIN Aufruf je Marke. Die connectionId kommt beim Einreihen
    // aus core.kostenstelle (irgendeine Anbindung der Marke — die Antwort hängt
    // nicht von ihr ab, gemessen 18./19.11.2026 mit 2052 und der Token-Probe).
    prioritaet: 33,
    // ~3 MB und ~11 s bei Wilma Wunder; der lange Weg wie fn:pos_artikel.
    zeitgrenze: 'lang',
    // Token (0166): am 19.11.2026 an allen vier Marken mit dem Token gemessen (200, gleiche Form).
    token: {},
    pfad: p => {
      const id = pflicht(p, 'connectionId')
      if (!/^\d+$/.test(id)) throw new Error(`fn:betrieb_rezepte: connectionId "${id}" ist keine Zahl`)
      return `/api/pos/mapping/${id}/link-targets`
    },
    hinweis: 'Gemessen 19.11.2026 (alle vier Marken, Token): keine Hülle, keine Seiten — '
      + '[{recipeId, title, restaurantId, imagePath, restaurantName, ingredientCount, updatedAt}]; Wilma Wunder '
      + '13.265 Zeilen, ~3 MB, ~11 s. Jede recipeId genau einmal: ein Rezept gehört genau einem Betrieb '
      + '(Wilma Wunder: je Betrieb eine eigene Kopie). restaurantId = core.kostenstelle.restaurant_id. '
      + 'updatedAt ist in seiner Bedeutung ungeprüft. Geladen von core.rezept_betrieb_laden() (SQL, 0166).',
  },

  // --- A2 · Bestellungen und Einkaufspreise — der eigentliche Gewinn ----
  {
    key: 'fn:bestellungen',
    zweck: 'Bestellliste einer Kostenstelle, seitenweise',
    prioritaet: 90,
    pfad: p => {
      const erpId = pflicht(p, 'erpId')
      const seite = pflicht(p, 'seite')
      // AUFSTEIGEND nach timeCreated: der Backfill läuft chronologisch von
      // 2021 vorwärts. Bricht er ab, ist alles vor dem Abbruch vollständig —
      // absteigend wäre nach jedem Abbruch unklar, wo die Lücke liegt.
      const q = new URLSearchParams({
        page: seite, page_size: '25',
        order_by: 'timeCreated', order_direction: 'ASC',
      })
      return `/api/${erpId}/shop-order/paginate?${q}`
    },
  },
  {
    key: 'fn:bestellung',
    zweck: 'Bestellkopf mit Lieferdatum, Summe und angehängten Rechnungen',
    prioritaet: 90,
    pfad: p => `/api/${pflicht(p, 'erpId')}/shop-order/${pflicht(p, 'orderId')}`,
  },
  {
    key: 'fn:bestellpositionen',
    zweck: 'Positionen einer Bestellung — Preis, Gebinde, Menge, Ware',
    prioritaet: 90,
    pfad: p => {
      const q = new URLSearchParams({ order_by: 'name' })
      return `/api/${pflicht(p, 'erpId')}/shop-order/${pflicht(p, 'orderId')}/change?${q}`
    },
    hinweis: 'shopOrderMappingProduct.concreteProduct.id ist die Ware — dieselbe '
      + 'Nummer wie zutat.artikelId. Echte Belegpreise, keine Katalogpreise.',
  },
  {
    key: 'fn:bestellansicht',
    zweck: 'Ersatzweg fuer Bestellpositionen: die Bestellansicht der Oberflaeche, wenn /change mit HTTP 500 scheitert',
    prioritaet: 89,
    form: 'html',
    pfad: p => {
      // Beide Nummern sind Zahlen — alles andere waere ein Einreihungsfehler
      // und darf nicht als Pfad an FoodNotify gehen.
      const shopId = pflicht(p, 'shopId')
      const nr = pflicht(p, 'ansichtNr')
      if (!/^\d+$/.test(shopId) || !/^\d+$/.test(nr)) {
        throw new Error(`fn:bestellansicht: shopId "${shopId}" / ansichtNr "${nr}" sind keine Zahlen`)
      }
      return `/shop/${shopId}/orders/${nr}`
    },
    hinweis: 'ansichtNr ist markedShopOrder.orderId (core.bestellung.ansicht_nr), NICHT die fn_id der '
      + 'Bestellung; shopId ist der Lieferant (core.lieferant.fn_id). erpId und orderId stehen nur fuer '
      + 'den Lader im Posten. Nur eingereiht von bestellansichtenNachziehen() (0135).',
  },

  // --- B1 · Inventuren — lohnend fast nur bei Wilma Wunder (275) --------
  {
    key: 'fn:inventuren',
    zweck: 'Inventurköpfe ALLER Kostenstellen einer Marke in einem Aufruf, seitenweise',
    prioritaet: 95,
    pfad: p => {
      // erpIds[] ist ein ARRAY-Parameter — anders als fn:bestellungen läuft
      // dieser Endpunkt nicht je Kostenstelle, sondern EINMAL je Marke für
      // alle Kostenstellen zusammen (plan-foodnotify.md §4 B1). Die Liste
      // steht als kommagetrennter String im Posten (src/einreihen.ts baut
      // sie aus core.kostenstelle), hier nur wieder aufgeteilt.
      const erpIds = pflicht(p, 'erpIds').split(',').filter(Boolean)
      if (erpIds.length === 0) throw new Error('fn:inventuren: erpIds im Posten ist leer')
      const seite = pflicht(p, 'seite')
      // DESC ist, was FoodNotify ohnehin liefert: bis 0170 stand hier ASC, und es kam trotzdem das
      // Neueste zuerst (gemessen 22.12.2026, beide Richtungen gleich). Der Lader verlaesst sich darauf.
      const q = new URLSearchParams({ page: seite, order_by: 'timeCreated', order_direction: 'DESC' })
      for (const id of erpIds) q.append('erpIds[]', id)
      return `/api/erp/stocktakings?${q}`
    },
    hinweis: 'ACHTUNG PAGINATION: bei Wilma Wunder blieben beim ersten Auspacken 275 '
      + 'Inventuren unsichtbar — HTTP 200, leeres Ergebnis, keine Ausnahme (Inventar §1, '
      + 'plan-foodnotify.md Zeile 319). Die Hülle ist nach dem Pfadmuster /api/erp/* '
      + 'vermutlich {code,errors,isError,payload:{data,pagination}} — das ist aus dem '
      + 'Muster der übrigen /api/erp/*-Endpunkte abgeleitet, am echten stocktakings-Pfad '
      + 'selbst aber NICHT gemessen. Der erste echte Abruf gehört von Hand geprüft, bevor '
      + 'man den Zeilen traut (docs/foodnotify-api-inventar.md).',
  },
  {
    key: 'fn:inventurpositionen',
    zweck: 'Zählung einer Inventur — Sollbestand, gezählte Menge, Preis je Basiseinheit',
    prioritaet: 94,
    /**
     * DIESER ENDPUNKT IST PAGINIERT, UND ER SAGT ES AUCH.
     *
     * Bis zum 13.08.2026 fehlte hier der `page`-Parameter. Die Antwort trägt
     * `{pagination: {perPage: 800, totalItems: 817, totalPages: 2}}` — geholt
     * wurde immer nur Seite 1, also höchstens 800 Positionen. Der Fehler war
     * lautlos: HTTP 200, kein Fehler, kein Log, nur eine Inventur, die genau
     * bei 800 endet.
     *
     * In Produktion nachgemessen am 13.08.2026: keine der 358 Inventuren hat
     * mehr als 800 Positionen, das Maximum ist exakt 800. Neun stossen an,
     * ihnen fehlen zusammen 936 Positionen — und es sind die grössten, also
     * die mit dem höchsten Warenwert. `mart.inventur_schwund` rechnete für
     * sie einen zu kleinen Bestand.
     *
     * `page_size` wird BEWUSST NICHT gesetzt: 800 ist die Angabe des Servers
     * über sich selbst. Eine eigene Zahl wäre eine Annahme über fremdes
     * Verhalten — dieselbe Unterscheidung wie bei `page_count` in
     * nachfuellen.ts. Geblättert wird nach `totalPages` aus der Antwort.
     */
    pfad: p => {
      const q = new URLSearchParams({ page: pflicht(p, 'seite') })
      return `/api/erp/stocktakings/${pflicht(p, 'uuid')}/items?${q}`
    },
    hinweis: 'shopArticleId zeigt auf core.ware (quelle=lieferant), NICHT auf core.artikel — '
      + 'dieselbe Art Lieferanten-Artikelnummer wie zutat.artikelId (plan-foodnotify.md Zeile 146). '
      + 'PAGINIERT mit perPage 800; die Hülle ist {data, pagination} (die recipes-Form), '
      + 'nicht die erp-Form {payload:{data,pagination}} — am Rohbestand geprüft, 358 von 358.',
  },

  // --- Rezepturen (0132, docs/plan-rezepturen.md) -----------------------
  /*
   * Vier Pfade, alle aus dem beaufsichtigten Einzelabzug src/rezepte.ts
   * (Enchilada, 14./15.09.2026, 8.304 GETs ohne Sperre) uebernommen. Die
   * Rezept-ID ist bei allen vier Marken eine Zahl; `rezeptId` wird hier gegen
   * /^\d+$/ geprueft, damit ein verrutschter Parameter nicht als
   * `/api/recipes/batch` (Methode ungeprueft, vermutlich POST) endet.
   */
  {
    key: 'fn:rezepte',
    zweck: 'Rezeptliste einer Marke, seitenweise (25 je Seite, fest)',
    prioritaet: 40,
    pfad: p => `/api/recipes?${new URLSearchParams({ page: pflicht(p, 'seite') })}`,
    // Token (0160): /api/recipes?page=N antwortet dem Token mit 403 („scope-limited"),
    // recipe-viewer trägt und war am 19.11.2026 bei allen vier Marken antwortgleich
    // (Seite 1, samt pagination).
    token: { pfad: p => `/api/recipe-viewer/recipes?${new URLSearchParams({ page: pflicht(p, 'seite') })}` },
    hinweis: 'NICHT STABIL SORTIERT (createdAt-Gleichstaende: 21 Doppelte an Seitengrenzen) und '
      + 'KEINE VOLLSTAENDIGE AUFZAEHLUNG (56 Enchilada-Rezepte nur ueber Verweise). perPage wird '
      + 'ignoriert. Huelle {data, pagination}. Deshalb taeglich alle Seiten plus Verweise einzeln '
      + '(fn:rezept) — foodnotify-api-inventar.md §3.',
  },
  {
    key: 'fn:rezept',
    zweck: 'Rezeptkopf einzeln — fuer Rezepte, die nur ueber einen Verweis (subRecipeId) bekannt sind',
    prioritaet: 41,
    pfad: p => `/api/recipes/${rezeptId(p)}`,
    token: {},
    hinweis: 'Dieselbe Form wie ein Listeneintrag: id, name, imagePath, createdAt, groups[], tags[].',
  },
  {
    key: 'fn:rezept_zutaten',
    zweck: 'Zutaten eines Rezepts — Lieferanten-Artikelnummer, Menge, Einheit, Unterrezept',
    prioritaet: 41,
    pfad: p => `/api/recipes/${rezeptId(p)}/ingredients`,
    token: {},
    hinweis: 'artikelId ist die LIEFERANTEN-Artikelnummer (= core.bestellposition.lieferanten_nr), '
      + 'nicht core.ware.fn_id und nicht die LINA-Artikelnummer. kind: ingredient / sub_recipe / '
      + 'product_group. Hoechstens 13 Zeilen je Rezept gemessen — eine zweite Seite waere neu und '
      + 'laesst das Laden scheitern statt still abzuschneiden.',
  },
  {
    key: 'fn:rezept_meta',
    zweck: 'Gewicht, Portion, Verlust (roh) eines Rezepts',
    prioritaet: 41,
    pfad: p => `/api/recipes/${rezeptId(p)}/meta`,
    token: {},
    hinweis: 'weight.loss ist ungedeutet (0, 100, krumme Werte) und wird roh abgelegt.',
  },
]

/** Rezept-ID aus dem Posten — nur Ziffern, sonst wirft der Pfadbau. */
function rezeptId(p: Record<string, string>): string {
  const id = pflicht(p, 'rezeptId')
  if (!/^\d+$/.test(id)) throw new Error(`rezeptId "${id}" ist keine Zahl`)
  return id
}

/**
 * Die Einzelabrufe je Rezept (ohne die Liste) — bei HTTP 404 wird daraus
 * 'nicht_gefunden', AUSSER der Text sagt Validierung oder Route
 * (`alsNichtGefundenVerbuchen`).
 */
export const REZEPT_DETAIL_ENDPUNKTE = ['fn:rezept', 'fn:rezept_zutaten', 'fn:rezept_meta'] as const

/**
 * Heißt diese Fehlerantwort „das Rezept gibt es bei FoodNotify nicht mehr"?
 *
 * Nur dann schließt der Worker (und der Praxislauf) den Posten als
 * 'nicht_gefunden' und setzt core.rezept.fehlt_seit. EINE Stelle für beide,
 * damit die Regel nicht auseinanderläuft.
 *
 * Ein 404 mit Validierungs- oder Routentext ist ein Fehler der ANFRAGE
 * (docs/foodnotify-interna-aus-fehlermeldungen.md §4, gemessen 18.11.2026):
 * er geht den gewöhnlichen Fehlerpfad — 'aufgegeben' mit dem Text in
 * letzter_fehler, sichtbar in mart.posten_aufgegeben, zählt als Erstfehler
 * (Lauf 'teilweise', nach ABBRUCH_NACH_FEHLERN in Folge Abbruch) —, und das
 * Rezept bleibt unangetastet.
 */
export function alsNichtGefundenVerbuchen(
  epKey: string, res: { status: number | null; anfrageFehler?: 'validierung' | 'route' },
): boolean {
  return res.status === 404
    && !res.anfrageFehler
    && (REZEPT_DETAIL_ENDPUNKTE as readonly string[]).includes(epKey)
}

const register = new Map(FN_ENDPUNKTE.map(e => [e.key, e]))

/** Endpunkt nachschlagen — wirft bei unbekanntem Key, wie das LINA-Pendant. */
export function fnEndpunkt(key: string): FnEndpunkt {
  const e = register.get(key as FnEndpunkt['key'])
  if (!e) throw new Error(`Unbekannter FoodNotify-Endpunkt: ${key}`)
  return e
}

/**
 * Die Einträge, die das Token bevorzugen — abgeleitet aus dem Register, nie
 * abgeschrieben. Die Migration 0160 führt dieselbe Liste für
 * mart.fn_zugang_stand; ein Test hält beide zusammen.
 */
export const FN_TOKEN_ENDPUNKTE: readonly string[] = FN_ENDPUNKTE.filter(e => e.token).map(e => e.key)

/** Der Pfad auf dem Token-Weg: der eigene, wo es einen gibt, sonst der des Eintrags. */
export function fnTokenPfad(ep: FnEndpunkt, p: Record<string, string>): string {
  if (!ep.token) throw new Error(`${ep.key} hat keinen Token-Weg`)
  return ep.token.pfad ? ep.token.pfad(p) : ep.pfad(p, null)
}

/** Ist dieser Warteschlangen-Endpunkt ein FoodNotify-Posten? */
export const istFnEndpunkt = (key: string): boolean => key.startsWith('fn:')
