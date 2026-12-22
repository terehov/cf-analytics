/**
 * Konfiguration aus Umgebungsvariablen. Wird beim Start einmal geprüft —
 * ein fehlendes Passwort soll beim Hochfahren auffallen, nicht nach zwei
 * Stunden Backfill.
 */
import { z } from 'zod'

const Schema = z.object({
  DATABASE_URL: z.string().min(1),

  LINA_BASE_URL: z.string().default('https://app.lina.de'),
  LINA_USER: z.string().min(1),
  LINA_PASSWORD: z.string().min(1),
  /** Mandant aus dem Login-Dropdown. a360 = LINA TeamCloud. */
  LINA_SYSTEM: z.enum(['a360', 'dispatch', 'driver', 'storedashboard']).default('a360'),
  /**
   * Hashverfahren für das Passwort.
   *
   * 'md5' ist der beobachtete Stand: /js/common/login.js sendet
   * hex_md5(password). Im LINA-Code steht eine auskommentierte Zeile, die
   * SHA-256 vorbereitet — stellt LINA um, reicht hier 'sha256'.
   * 'plain' nur zum Debuggen.
   */
  LINA_PASSWORD_HASH: z.enum(['md5', 'sha256', 'plain']).default('md5'),

  /**
   * Browserkennung. Bewusst der unauffälligste Fall, den es gibt: aktuelles
   * Chrome Stable auf Windows 10/11 — die mit Abstand häufigste Kombination
   * in einem deutschen Firmennetz und damit die, die in keinem Log auffällt.
   *
   * 149 war am 25.07.2026 die Windows-Stable-Version (bei Chromium Dash
   * geprüft). Chrome kürzt seinen User-Agent selbst: die Nebenversionen sind
   * immer 0, und "Windows NT 10.0" meldet auch Windows 11.
   *
   * Wird das hier geändert, ziehen die Client-Hints in src/lina/auth.ts die
   * Versionsnummer automatisch nach — sonst widersprächen sich Kennung und
   * Hints, und genau das fällt auf.
   *
   * Nicht auf eine ältere Version zurückstellen: Chrome aktualisiert sich
   * still, eine ein Jahr alte Version ist auffälliger als gar keine Angabe.
   */
  LINA_USER_AGENT: z.string().default(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36'),
  /** Passend zur Kennung. Ändert sich nur, wenn LINA_USER_AGENT wechselt. */
  LINA_PLATTFORM: z.string().default('macOS'),

  // --- FoodNotify ----------------------------------------------------------
  /**
   * Vier Marken, vier Mandanten, vier Konten. Jeder Zugang sieht nur die
   * Betriebe seiner Marke (geprüft 01.08.2026: das Aposto-Konto zeigt 14
   * Betriebe und kennt keinen Markenwechsel).
   *
   * Die Variablennamen tragen den Markenschlüssel aus `core.marke.schluessel`
   * — `aposto` → `FN_APOSTO_USER`. Wer hier eine Marke ergänzt, ergänzt sie
   * zuerst dort.
   *
   * Alle optional: wer nur Aposto durchsticht, setzt nur Aposto. Was NICHT
   * geht, ist ein halbes Paar — Benutzer ohne Passwort oder umgekehrt bricht
   * den Start ab (geprüft in `laden()`), denn ein halbes Paar ist immer ein
   * Versehen und fiele sonst erst mitten im Backfill auf.
   */
  FN_BASE_URL: z.string().default('https://my.foodnotify.com'),
  FN_APOSTO_USER: z.string().optional(),
  FN_APOSTO_PASSWORD: z.string().optional(),
  FN_ENCHILADA_USER: z.string().optional(),
  FN_ENCHILADA_PASSWORD: z.string().optional(),
  FN_DEUTSCHE_KONZEPTE_USER: z.string().optional(),
  FN_DEUTSCHE_KONZEPTE_PASSWORD: z.string().optional(),
  FN_WILMA_WUNDER_USER: z.string().optional(),
  FN_WILMA_WUNDER_PASSWORD: z.string().optional(),

  // --- Yext ----------------------------------------------------------------
  /**
   * Lesender Zugang zu Bewertungen und Entitäten (Management API v2).
   *
   * Optional, und zwar dauerhaft: der Importer läuft ohne Yext vollständig
   * weiter, die Online-Bewertung ist dann eben die von Hand gepflegte Zahl.
   * Ein fehlender Schlüssel ist deshalb kein Startfehler.
   *
   * WAS DIESER SCHLÜSSEL NICHT ENTSCHEIDET: welche Standorte uns gehören. Das
   * Konto gehört der Family & Friends Marketing und enthält auch fremde
   * Kunden (docs/yext-anbindung.md §1). Maßgeblich ist
   * `manual.betrieb_fremd_id` mit `system = 'yext'`; alles andere, was die API
   * liefert, wird verworfen.
   */
  YEXT_API_KEY: z.string().optional(),
  /** 'me' = das Konto des Schlüssels. Eine echte ID nur als Unterkonto einer Agentur. */
  YEXT_ACCOUNT_ID: z.string().default('me'),
  /**
   * Rechenzentrum. Ein Schlüssel der US-Instanz ist an der EU-Instanz
   * ungültig und umgekehrt — bei einem 401 ist das der erste Verdacht,
   * nicht der Schlüssel.
   */
  YEXT_BASE_URL: z.string().default('https://api.yext.com'),
  /**
   * Pflichtparameter `v` der Management API. Festes Datum in der
   * Vergangenheit: Yext hält alte Versionen stabil, damit sich die
   * Antwortform nicht unter uns weg ändert.
   */
  YEXT_API_VERSION: z.string().regex(/^\d{8}$/).default('20240401'),

  // --- Bounti --------------------------------------------------------------
  /**
   * Lesender Zugang zum Schulungssystem (External API v1).
   *
   * Optional, und zwar dauerhaft — wie Yext und das Wetter. Der Importer
   * laeuft ohne Bounti vollstaendig weiter; die Schulungs- und Auditkacheln
   * bleiben dann leer, und das ist ein sichtbarer Zustand
   * (mart.quelle_zulauf), kein Startfehler.
   *
   * BEARER, KEIN BENUTZER UND KEIN PASSWORT. Bounti vergibt API-Schluessel
   * ueber den Kundenservice; es gibt keine Anmeldung, kein Ablaufdatum im
   * Schluessel und keine Erneuerung zur Laufzeit. Ein 403 INVALID_API_KEY
   * ist deshalb immer ein Fall fuer einen Menschen und nie fuer eine
   * Wiederholungsschleife.
   *
   * WAS DIESER SCHLUESSEL NICHT ENTSCHEIDET: welche Standorte zu welchem
   * Betrieb gehoeren. Massgeblich ist manual.betrieb_fremd_id mit
   * system = 'bounti' — dieselbe Konstruktion wie bei Yext, aus demselben
   * Grund: die Namen stimmen nicht ueberein.
   */
  BOUNTI_API_TOKEN: z.string().optional(),
  BOUNTI_BASE_URL: z.string().default('https://api.bounti.co'),

  /**
   * Wie viele Zeilen eine Seite tragen soll.
   *
   * Die Spezifikation nennt die Voreinstellung 20 und eine Obergrenze von
   * 100 nur bei einem einzigen Endpunkt. 100 ist deshalb ein Versuch, kein
   * gesichertes Wissen — der Client nimmt bei einem 400 zu `limit` dauerhaft
   * 20 (src/bounti/client.ts). Wer den Wert hier senkt, spart nichts ausser
   * Zeit; wer ihn erhoeht, riskiert diesen Rueckfall bei jedem Lauf.
   */
  BOUNTI_SEITE: z.coerce.number().int().min(1).max(100).default(100),

  /** Rueckhalt gegen einen Seitenlauf, der nicht endet. 500 Seiten sind bei */
  /** 100 Zeilen 50.000 Zeilen — mehr als jede Liste dieser Anbindung hat.   */
  BOUNTI_SEITEN_MAX: z.coerce.number().int().min(1).default(500),

  /**
   * Das Aufrufbudget EINES Laufs.
   *
   * Bountis Limit sind 3.000 Anfragen je Stunde, und der Nachlauf laeuft
   * hoechstens einmal am Tag — 1.200 lassen also reichlich Luft und decken
   * den taeglichen Bedarf um ein Vielfaches:
   *
   *   Standorte, Rollen, Kurse, Pfade, Audits, Fortschritt   ~10
   *   Mitarbeitende (aktiv und archiviert, 100 je Seite)     ~40
   *   Auditberichte inkrementell                             ~5
   *   Zuweisungen (Rotation, siehe unten)                    Rest
   *
   * Ist es aufgebraucht, hoert der Lauf geordnet auf; was fehlt, steht in
   * mart.bounti_zuweisung_stand und wird in der naechsten Nacht geholt.
   * Auf 0 laesst sich nichts stellen — dafuer gibt es das Weglassen des
   * Schluessels.
   */
  BOUNTI_AUFRUFE_MAX: z.coerce.number().int().min(1).default(1_200),

  /**
   * Wie viel Kontingent uebrig bleiben soll.
   *
   * Bounti meldet den Rest in jeder Antwort (RateLimit-Remaining). Faellt er
   * unter diesen Wert, sagt der Lauf es einmal deutlich. Der Grund ist nicht
   * Hoeflichkeit: Bounti ist ein System im laufenden Betrieb, und wer das
   * Stundenkontingent leerraeumt, sperrt fuer den Rest der Stunde auch die
   * App der Mitarbeitenden aus, wenn sie am selben Schluessel haengt.
   */
  BOUNTI_RESERVE: z.coerce.number().int().min(0).default(200),

  /**
   * Wie viele Kurse und Lernpfade eine Nacht hoechstens im Detail holt.
   *
   * DIE OBERGRENZE STATT DES HANDBEFEHLS (Entscheidung vom 14.08.2026).
   * Zuweisungen lassen sich nicht inkrementell holen: der Endpunkt kennt
   * weder `after` noch einen Aenderungszeitstempel, es gibt nur "alle,
   * seitenweise". Der Lauf arbeitet deshalb je Nacht so viele Lerneinheiten
   * ab, die am laengsten nicht geholten zuerst — nie geholte vor veralteten.
   *
   * HUNDERTZWANZIG, und das ist seit dem 24.08.2026 nachgemessen statt
   * geschaetzt. Der erste echte Zugriff zeigte den Katalog:
   *
   *   441 Kurse + 29 Pfade         = 470 Lerneinheiten
   *   Stichprobe: 207 Zuweisungen  = 3 Seiten a 100
   *   also rund 1.400 Aufrufe fuer einen vollstaendigen Durchgang
   *
   * Mit den urspruenglich angesetzten 40 haette der erste Bestand ZWOELF
   * NAECHTE gebraucht — und waehrend dieser zwoelf Naechte zeigte jede
   * Erfuellungsquote zu wenig, ohne dass man es ihr ansieht. Mit 120 sind
   * es vier Naechte, bei rund 360 Aufrufen je Nacht: ein Viertel des
   * Laufbudgets (1.200) und ein Achtel von Bountis Stundenlimit.
   *
   * Danach altert keine Lerneinheit laenger als vier Tage nach.
   * mart.bounti_zuweisung_stand sagt, ob das reicht.
   */
  BOUNTI_LERNEINHEITEN_JE_LAUF: z.coerce.number().int().min(0).default(120),

  /**
   * Abstand zwischen zwei Bounti-Nachlaeufen (Stunden).
   *
   * 20 statt 24, aus demselben Grund wie bei Yext: bei genau 24 rutscht der
   * Lauf taeglich eine Stunde spaeter und faellt irgendwann ganz aus dem
   * Zeitfenster.
   *
   * ~~Der Sync-Lauf ist stuendlich~~ — er ist TAEGLICH (nachgemessen am
   * 24.08.2026: ein Lauf je Tag um 05:05, keine einzige uebersprungene
   * Zeile in sync.lauf). Der Abstand schuetzt deshalb nicht gegen 24
   * Laeufe am Tag, sondern gegen einen von Hand ausgeloesten ZWEITEN Lauf
   * desselben Tages. Begruendung ausfuehrlich in bounti/nachlauf.ts.
   */
  BOUNTI_ABSTAND_STUNDEN: z.coerce.number().int().min(1).default(20),

  // --- LINA Third-Party-API (TPAPI) ----------------------------------------
  /**
   * Die Schlüssel der offiziellen Schnittstelle, als JSON `{ "<encId>": "<Schlüssel>" }`.
   *
   * EIN SCHLÜSSEL JE BETRIEB — gemessen am 07.11.2026: ein Schlüssel gilt nur
   * für den Betrieb, in dessen Ladenakte er angelegt wurde, ein Parameter
   * `laden=` wählt nichts aus. Deshalb kein einzelner Wert, sondern eine
   * Zuordnung, und der Betrieb kommt über `core.betrieb.enc_id`.
   *
   * Im Code heißt das Ergebnis `config.TPAPI_SCHLUESSEL` (siehe `laden()`
   * unten); der Rohtext bleibt NICHT im Konfigurationsobjekt. Ein
   * `JSON.stringify(config)` irgendwo in einer Fehlermeldung soll nicht 41
   * Schlüssel auf einmal ausgeben können. `konfigZumLoggen` nennt nur die
   * Anzahl. Leer oder ungesetzt heißt: TPAPI nicht eingerichtet, der Nachlauf
   * überspringt sich, `sync.quelle` führt die Quelle als nicht erwartet.
   */
  LINA_API_SCHLUESSEL: z.string().optional(),
  /**
   * Die Scope-Tokens der FoodNotify-API, als JSON `{ "<marke>": "<Token>" }`.
   *
   * EIN TOKEN JE MARKE: ein Token gehört dem FoodNotify-Konto, in dem es
   * angelegt wurde, und jede Marke hat ihr eigenes Konto. Die Marke ist
   * `core.marke.schluessel` (aposto, enchilada, deutsche_konzepte,
   * wilma_wunder) — dieselben Namen wie bei `FN_<MARKE>_USER`.
   *
   * Bearer-Token, NUR gegen `https://api3.foodnotify.com` (gemessen
   * 18./19.11.2026, `docs/foodnotify-api-inventar-offiziell.md`): trägt Rezepte
   * samt Zutaten, Kassenartikel und Warenstamm, NICHT Bestellpositionen und
   * Inventuren. ~~Noch liest kein Code diese Tokens~~ — seit 0160 (19.11.2026)
   * holt der Importer `fn:rezepte`, `fn:rezept`, `fn:rezept_zutaten`,
   * `fn:rezept_meta`, `fn:pos_artikel` und `fn:warenstamm` ÜBER DAS TOKEN, mit
   * der Cookie-Sitzung als dauerhaftem Rückfall je Posten (kein Token für die
   * Marke, Token abgewiesen, Token-Weg ausgefallen — `FnClient`, `token` im
   * Register `src/foodnotify/endpunkte.ts`). Alles andere bleibt bei der
   * Sitzung. Fehlt ein Token, läuft der Eintrag über die Sitzung und
   * `mart.fn_zugang_stand` zeigt „rueckfall kein token".
   *
   * Behandelt wie `LINA_API_SCHLUESSEL`: der Rohtext bleibt nicht im
   * Konfigurationsobjekt (Ergebnis: `config.FN_API_TOKEN`), keine Meldung
   * nennt einen Wert, `konfigZumLoggen` nur die Marken. Leer oder ungesetzt
   * heißt: keine Tokens hinterlegt.
   */
  FN_API_TOKENS: z.string().optional(),
  /**
   * Host des Token-Wegs (0160). Ungesetzt: `https://api3.foodnotify.com`,
   * solange `FN_BASE_URL` auf `https://my.foodnotify.com` steht — sonst
   * DERSELBE Wert wie `FN_BASE_URL`. Gelesen nur über `fnTokenBasis()`.
   *
   * WARUM ABGELEITET UND NICHT FEST: Tests biegen `FN_BASE_URL` auf die
   * Attrappe um, und Bun lädt die `.env` auch in `bun test` — mit den echten
   * Tokens darin. Ein fester Standard schickte dann aus jedem Test, der die
   * Variable nicht kennt, echte Tokens an das echte api3. Abgeleitet landet
   * der Token-Weg dort, wo auch die Sitzung landet.
   */
  FN_TOKEN_BASE_URL: z.string().optional(),
  /** Nur ändern, wenn Gastro-MIS die Basis verlegt (alt: https://app.lina.de). */
  LINA_API_BASIS: z.string().default('https://api.lina.de'),

  /**
   * Das rollierende Fenster (Tage) — jede Nacht werden die letzten 14 Tage
   * neu geholt, nicht nur der gestrige.
   *
   * Schichten werden nach dem Tag noch genehmigt und korrigiert; ein einmal
   * geholter Tag ist nicht endgültig (Plan D4). Vierzehn ist dieselbe Zahl
   * wie beim Wetter und keine Messung: ob nach zwei Wochen noch Änderungen
   * ankommen, sagt erst `core.personalkosten_stunde_abruf.abrufe` zusammen
   * mit `raw.payload_hash`. Kosten bei 41 Betrieben: 574 Aufrufe je Nacht.
   */
  TPAPI_FENSTER_TAGE: z.coerce.number().int().min(1).default(14),

  /**
   * Backfill: wie viele Betrieb-Tage eine Nacht höchstens nachholt (Plan D4).
   *
   * DIE HISTORIE HAT EINE FRIST. `listdays` reichte am 09.11.2026 vom
   * 03.11.2025 bis gestern — rund ein Jahr. Jeder Tag, den wir nicht holen,
   * fällt hinten heraus. 41 × 365 ≈ 15.000 Betrieb-Tage sind mit 2.000 je
   * Nacht in acht Nächten durch; dazu das Fenster, zusammen rund 2.600
   * Aufrufe, bei einer Sekunde Takt gut 45 Minuten in Phase A.
   *
   * NEUESTE ZUERST, aus demselben Grund wie bei HISTORIE_JE_LAUF: bricht es
   * ab, fehlt das Älteste, nicht der letzte Monat. 0 schaltet den Backfill ab
   * — die Notbremse, kein Handbefehl.
   */
  TPAPI_BACKFILL_JE_LAUF: z.coerce.number().int().min(0).default(2_000),

  /**
   * Horizont des Rückstands (Tage). 365, weil LINA rund ein Jahr liefert
   * (`listdays`, 09.11.2026) — weiter zurück zu fragen kostet Aufrufe für
   * garantiert leere Antworten, und die wären als „geholt, leer" vermerkt,
   * also nicht von einem Tag ohne Schichten zu unterscheiden.
   *
   * `mart.personal_rueckstand` rechnet mit derselben Zahl; der Nachlauf
   * schneidet die Arbeitsliste zusätzlich hier ab, damit ein kleinerer Wert
   * in der Umgebung auch ohne Migration wirkt.
   *
   * SEIT 0153 GILT DIE ZAHL NUR FÜR PHASE A. Die Formprobe vom 12.11.2026 fand
   * Personal je Stunde bis zum ältesten Tag aus `listdays` (Aalen: 2019);
   * `mart.personal_rueckstand` reicht seitdem so tief, und Phase C holt alles
   * jenseits dieser 365 Tage nach (`TPAPI_STUNDE_NACHLADEN`).
   */
  TPAPI_HISTORIE_TAGE: z.coerce.number().int().min(1).default(365),

  /**
   * Pause zwischen zwei Aufrufen derselben Client-Instanz (ms) — Plan D6.
   *
   * Dokumentiert sind 100 Anfragen je Laden und 15 Minuten. Der Backfill
   * läuft Tag außen, Betrieb innen: bei 41 Betrieben trifft eine Sekunde
   * Takt jeden Betrieb etwa alle 41 s, also rund 22 Aufrufe je 15 Minuten —
   * weit unter 100, auch wenn Bounti und Sell & Pick am selben Laden
   * mitzählen (am 09.11.2026 stand `getlimit` in Nürnberg schon vor unserem
   * zweiten Aufruf auf 7). Bei wenigen Betrieben wird es enger; deshalb
   * zusätzlich TPAPI_AUFRUFE_JE_BETRIEB.
   *
   * Untergrenze 250: darunter ist es kein Takt mehr, und ein versehentliches
   * `0` in der Umgebung soll den Start abbrechen, nicht einen fremden Zugang
   * fluten (Regel 3). Die Tests setzen den Wert am Objekt, nicht hier.
   */
  TPAPI_TAKT_MS: z.coerce.number().int().min(250).default(1_000),

  /**
   * Obergrenze je Betrieb und Lauf (Plan D6).
   *
   * Das Fenster braucht 14 Aufrufe je Betrieb; 80 lassen 66 für den Backfill.
   * Achtzig, weil das unter dem dokumentierten Limit von 100 je 15 Minuten
   * liegt — selbst wenn der Takt aus irgendeinem Grund alle Aufrufe eines
   * Betriebs in ein Fenster drückte (etwa wenn nur noch ein Betrieb Rückstand
   * hat), kann dieser Lauf das Limit allein nicht reißen.
   */
  TPAPI_AUFRUFE_JE_BETRIEB: z.coerce.number().int().min(1).default(80),

  /*
   * --- TPAPI Stufe 2: alles Lesende roh sichern (0151) ---------------------
   * Plan: docs/plan-tpapi-stufe2.md, Entscheidungen S1–S11. Journal, Bons,
   * Personalkosten je Tag und der Artikelstamm gehen roh nach
   * `raw.api_antwort`; `core` baut erst Schritt 2b daraus.
   */

  /**
   * Gleitende Grenze je Betrieb: höchstens so viele Aufrufe in
   * TPAPI_GRENZE_MINUTEN, über ALLE TPAPI-Wege dieses Prozesses zusammen —
   * Personal je Stunde (Stufe 1), Rohabzug in Phase A und Nachladen in Phase C
   * teilen sich EINEN Zähler je Laden, weil LINA je Laden zählt (Plan S8).
   *
   * WARUM 60 UND NICHT 100. Dokumentiert sind 100 Anfragen je Laden und
   * 15 Minuten, gleitend. Ob Bounti und Sell & Pick am selben Laden
   * mitzählen, ist nicht entschieden (Nürnberg, 09.11.2026: `getlimit` stand
   * vor unserem zweiten Aufruf schon auf 7). 60 lässt den anderen 40 —
   * ein 429 von uns hielte womöglich deren Kasse an.
   *
   * WARUM GLEITEND STATT FEST JE LAUF. Die feste Grenze (TPAPI_AUFRUFE_JE_BETRIEB,
   * 80 je Lauf) bleibt für Stufe 1, würde aber den Rückstand auf 80 Aufrufe je
   * Betrieb und Nacht deckeln — Aposto Aalen hat 2.507 Tage × 3 Endpunkte.
   * Gleitend sind es bis zu 240 je Stunde und Betrieb, und kein
   * 15-Minuten-Fenster sieht mehr als 60.
   *
   * Höchstens 90: darüber wäre es keine Reserve mehr gegen das Limit, und ein
   * Tippfehler in der Umgebung soll den Start abbrechen (Regel 3).
   */
  /*
   * 40 statt 60 seit der Formprobe vom 12.11.2026: `getlimit` stand bei beiden
   * gemessenen Betrieben schon auf 50 von 100, BEVOR wir etwas gefragt hatten —
   * andere Anbieter lesen am selben Laden mit. 60 eigene Aufrufe obendrauf
   * wären 110. Der Takt (Tag außen, Betrieb innen) kommt ohnehin nur auf rund
   * 24 je Betrieb und Viertelstunde; die Grenze ist der Riegel dahinter.
   */
  TPAPI_GRENZE_JE_BETRIEB: z.coerce.number().int().min(1).max(90).default(40),
  /**
   * Breite des gleitenden Fensters in Minuten. Mindestens 15 — das ist LINAs
   * Fenster; ein kürzeres zählte Aufrufe heraus, die LINA noch mitzählt.
   */
  TPAPI_GRENZE_MINUTEN: z.coerce.number().int().min(15).default(15),

  /**
   * Phase C (Nachladen): so viele TPAPI-Aufrufe höchstens je Lauf, für den
   * Rückstand aus `mart.tpapi_rueckstand_tag` (Plan S7). 0 = aus — die
   * Notbremse, kein Handbefehl.
   *
   * DIE RECHNUNG. 41 Betriebe, Tiefe je Betrieb verschieden (Aalen 2.507
   * Tage, Nürnberg 362), drei Tagesendpunkte: grob 41 × 1.000 × 3 ≈ 120.000
   * Aufrufe. Mit 10.000 je Nacht ist das in zwei Wochen durch, solange viele
   * Betriebe Rückstand haben. Zum Schluss bleiben nur die tiefen Betriebe
   * übrig; dann bremst die gleitende Grenze (60 je 15 Minuten und Betrieb),
   * nicht diese Zahl. Bei einem Aufruf je Sekunde sind 10.000 Aufrufe knapp
   * drei Stunden — Phase C hat bis NACHLADEN_BIS deutlich mehr; die Zeitgrenze
   * gilt zusätzlich.
   *
   * NEUESTE ZUERST, Tag außen, Betrieb innen (Plan S8): bricht es ab, fehlt
   * das Älteste. Bei Betrieben mit einem Jahr Tiefe fällt jeden Tag einer
   * hinten aus `listdays` heraus — deshalb läuft das ohne Handbefehl.
   */
  /*
   * 50.000 statt 10.000 (Entscheidung Eugene, 12.11.2026: die Historie soll in
   * rund einer Woche da sein). Die Formprobe hat 92.686 Betrieb-Tage gezählt,
   * mit Personal je Stunde rund 340.000 Aufrufe. Bei einem Aufruf je Sekunde
   * plus Antwort- und Schreibzeit reicht die Nacht dafür nicht: der Lauf
   * arbeitet dann bis in den Abend, im Zweifel bis `NACHLADEN_BIS`. Solange
   * gilt „kein Push“. Nach dem Vollabzug wieder senken — der laufende Betrieb
   * braucht nur das Fenster.
   */
  TPAPI_NACHLADEN_JE_LAUF: z.coerce.number().int().min(0).default(50_000),

  /**
   * Höchstens so viele Fehltage je Betrieb und Modul in einem Nachladen (0162).
   *
   * Ein Fehltag ist ein Tag, an dem LINA im Nachladen mit 5xx antwortet,
   * während dasselbe Modul in diesem Lauf schon geliefert hat — kein
   * Serverausfall, sondern ein Tag, den LINA nicht hat (gemessen 21.11.2026:
   * 528 Tage Personal bei drei Betrieben). Solche Tage stehen in
   * `sync.tpapi_fehltag`, kommen ans Ende der Arbeitsliste und sind nach drei
   * Nächten mit Fehler aufgegeben (`mart.tpapi_fehltag`).
   *
   * Die Grenze ist die Bremse für den Fall, dass es DOCH ein Ausfall ist, der
   * erst nach dem ersten Erfolg beginnt: 200 Aufrufe je Betrieb und Modul
   * gehen dann ins Leere, mehr nicht — und unter der gleitenden Grenze von
   * 60 je 15 Minuten (Regel 3). 200 reicht, damit Wilsdruffer Straße (391 Tage,
   * zwei Endpunkte) in wenigen Nächten durch ist. 0 = Fehltage schalten das
   * Modul sofort ab (wie vor 0162 nach drei in Folge).
   */
  TPAPI_FEHLTAGE_JE_LAUF: z.coerce.number().int().min(0).default(200),

  /**
   * Artikelstamm (13 Listen `merchandiseman/*`) je Betrieb höchstens alle so
   * viele Tage (Plan S11: wöchentlich). Stammdaten ohne Tagesbezug; ein
   * Artikel, der am Mittwoch neu angelegt wird, steht spätestens nach einer
   * Woche roh da. Die Prüfung in `mart.tpapi_zugang_modul` erwartet einen
   * Erfolg im Modul `artikel` innerhalb von acht Tagen — wer den Wert über 7
   * setzt, ändert dort die Schwelle mit (Migration).
   */
  TPAPI_STAMM_TAGE: z.coerce.number().int().min(1).default(7),

  /**
   * Umsatzprognose (`revenue/getforecastperday`): so viele Tage nach vorn fragt
   * Phase A je Betrieb und Nacht (seit 0154; vorher fest 14).
   *
   * WARUM 60. Brainfood will eigene Prognosen gegen LINAs stellen, und zwar je
   * Vorlauf — „was stand N Tage vorher da" (`mart.umsatzprognose_vorlauf`,
   * Stützstellen bis 28 Tage). Dafür muss jeder Tag schon N Tage vorher
   * mindestens einmal gefragt sein; was nicht gefragt wurde, lässt sich nie
   * nachholen. Es bleibt EIN Aufruf je Betrieb und Nacht, nur die Antwort wird
   * länger (rund 90 statt 45 Tage). Wie weit LINA tatsächlich liefert, ist
   * NICHT gemessen — `mart.umsatzprognose_horizont` zeigt es je Betrieb
   * (`vorlauf_geliefert_tage`). Liefert LINA weniger, kostet der Rest nichts.
   */
  TPAPI_PROGNOSE_TAGE_VORAUS: z.coerce.number().int().min(0).max(366).default(60),

  /*
   * --- TPAPI Stufe 2, Schritt 2b: raw → core (0153) ------------------------
   * Plan: docs/plan-tpapi-stufe2.md §5 und §8. Der Lader steht in
   * src/tpapi/core_laden.ts; Phase A lädt die Fenstertage, Phase C den Bestand.
   */

  /**
   * Horizont für Journal und Bons in `core` (Monate vor dem laufenden Monat).
   * 0 = alles, was roh liegt.
   *
   * WARUM 24 UND NICHT ALLES. Die Formprobe hat 92.686 Betrieb-Tage gezählt,
   * mit rund 1.500 Journalzeilen je Tag wären das ~140 Mio. Zeilen. Auf dem Klon
   * gemessen (12.11.2026, 5,25 Mio. synthetische Zeilen, Plan §8): 230 MB je
   * Million Journalzeilen mit Index (188 Byte je Zeile, Primärschlüssel 41 MB je
   * Million), dazu die Bons mit 155 Byte je Zeile — für alles also ~32 GB Journal
   * und ~2,5 GB Bons, für 24 Monate ~9 GB und ~0,7 GB, neben den 20–60 GB, die
   * `raw` selbst braucht, bei 97 GB frei. Ob alles nach `core` geht, entscheidet
   * Eugene nach den ersten echten Größen (`mart.speicher_stand`,
   * `mart.tpapi_core_stand.bytes_ausserhalb_horizont`). Was vor dem Horizont
   * liegt, bleibt roh und steht als eigener Zustand da („ausserhalb horizont"),
   * nicht als Rückstand.
   *
   * Personalkosten je Tag, Prognose und Artikelstamm haben keinen Horizont — sie
   * sind klein.
   */
  TPAPI_CORE_MONATE: z.coerce.number().int().min(0).default(24),

  /**
   * Phase C: so viele Rohsätze lädt der Lader höchstens je Lauf nach `core`
   * (Betrieb-Tage und Abzüge zusammen). 0 = der Bestand wird nicht nachgeladen —
   * die Notbremse; Phase A lädt die Fenstertage trotzdem.
   *
   * DIE RECHNUNG (Klon, 12.11.2026, 300 Journaltage zu je 1.500 Zeilen und
   * 1,06 MB JSON): 34,8 ms je Journaltag, 28,7 Tage je Sekunde; Bons und
   * Personalkosten je Tag sind eine Größenordnung kleiner. Im
   * Horizont von 24 Monaten liegen bei 35 Betrieben rund 25.000 Journal- und
   * ebenso viele Bontage, dazu ~92.000 Personaltage — zusammen ~140.000 Rohsätze,
   * gut eine Stunde. 150.000 lässt das in einer Nacht durch; danach lädt Phase C
   * nur, was das Nachladen der TPAPI-Spur in derselben Nacht neu gebracht hat.
   * Die Zeitgrenze `NACHLADEN_BIS` gilt zusätzlich.
   */
  TPAPI_CORE_JE_LAUF: z.coerce.number().int().min(0).default(150_000),

  /**
   * Personal je Stunde im Nachladen von Phase C (Plan S3): 1 = an, 0 = aus.
   *
   * Die Formprobe fand `personalkostenprostunde` bis zum ältesten Tag aus
   * `listdays` (Aalen: 2019). Den Rest jenseits der 365 Tage von Phase A —
   * rund 65.000 Aufrufe — holt Phase C unter `TPAPI_NACHLADEN_JE_LAUF`,
   * zusammen mit Journal, Bons und Personalkosten je Tag, neueste zuerst. Der
   * Schalter nimmt nur DIESEN Teil heraus, ohne den übrigen Rückstand
   * anzuhalten — wenn er das Budget einer Nacht zu sehr belastet.
   */
  TPAPI_STUNDE_NACHLADEN: z.coerce.number().int().min(0).max(1).default(1),

  // --- Metabase ------------------------------------------------------------
  /**
   * Eigener Benutzer für die Dashboard-Provisionierung.
   *
   * Bis zum 03.08.2026 lief `metabase/uebernehmen.ts` nur über einen
   * Proxy im Browser: Metabase schickt eine strenge
   * `Content-Security-Policy`, seine eigene Seite darf also keine
   * Anfragen nach außen stellen — und das Skript benutzte deshalb das
   * Sitzungs-Cookie des angemeldeten Menschen. Damit brauchte jede
   * Übernahme jemanden, der einen Browser öffnet.
   *
   * Metabase hat aber einen API-Login (`POST /api/session`). Mit einem
   * eigenen Konto läuft die Übernahme ohne Browser und später auch auf
   * dem Server.
   *
   * ALLE DREI OPTIONAL, und das mit Absicht: fehlen sie, fällt das
   * Skript auf den Browser-Proxy zurück. Wer nichts konfiguriert, verliert
   * nichts.
   *
   * WARUM EIN EIGENES KONTO statt des persönlichen: In Metabases
   * Änderungsverlauf ist dann erkennbar, was vom Importer stammt und was
   * von Hand — und das Passwort eines Menschen steht in keiner Datei.
   * Braucht Admin-Rechte, weil Karten und Dashboards geschrieben werden.
   */
  METABASE_URL: z.string().default('http://localhost:3000'),
  METABASE_USER: z.string().optional(),
  METABASE_PASSWORD: z.string().optional(),

  // --- Tempo -------------------------------------------------------------
  /**
   * Pause zwischen zwei Requests, zufällig aus diesem Bereich.
   *
   * Seit dem 26.07.2026 10–20 s statt 20–40 s. Zwei Messungen tragen das:
   *
   *   * Über 526 Aufrufe gemittelt antwortet LINA in 623 ms, gewartet wurde
   *     30.228 ms — **98 % Leerlauf**. An der Zahl der Anfragen ist nichts zu
   *     sparen, eine Antwort enthält bereits alle 141 Betriebe.
   *   * Ein Backfill über 1.100 Posten dauerte damit knapp zehn Stunden. Ein
   *     Testlauf bei 5–12 s über mehrere hundert Aufrufe blieb ohne jede
   *     Reaktion von LINA — keine 429, keine Verzögerung, keine Abwehrseite.
   *
   * 10–20 s liegt zwischen beidem und in dem Bereich, den auch ein Mensch
   * beim Durchklicken des Report Centers erzeugt.
   *
   * **Weiter zu senken ist keine Optimierung, sondern eine Wette.** Es gibt
   * genau einen Zugang, und eine Sperre wäre nicht rückgängig zu machen. Für
   * einen beaufsichtigten Backfill ist ein schnellerer Takt vertretbar — dann
   * aber über Umgebungsvariablen für diesen einen Lauf, nicht hier.
   */
  TAKT_MIN_MS: z.coerce.number().int().min(0).default(10_000),
  TAKT_MAX_MS: z.coerce.number().int().min(0).default(20_000),

  /**
   * Takt und Budget für FoodNotify — GETRENNT von LINA.
   *
   * Zwei verschiedene Anbieter, zwei verschiedene Verträge, zwei
   * verschiedene Risiken. Eine Drosselung gegenüber LINA soll FoodNotify
   * nicht ausbremsen und umgekehrt; ein Backfill bei FoodNotify darf nicht
   * das Budget verbrauchen, das für LINAs Tagesdaten gedacht ist.
   *
   * Bis zum 02.08.2026 teilten sich beide `TAGESBUDGET`: der Zähler las
   * ALLE Zeilen aus `sync.aufgabe`, gleich von welchem Anbieter. Ein
   * FoodNotify-Backfill mit 36.000 Posten hätte damit rechnerisch LINAs
   * Tagesdaten verhungern lassen — die Priorität rettet sie, das Budget
   * hätte sie trotzdem gedeckelt.
   *
   * WARUM DIE WERTE ANDERS SEIN DÜRFEN. LINAs 10–20 s sind Tarnung: ein
   * einzelner Client, der schneller klickt als ein Mensch, fällt in einem
   * Report Center auf, und es gibt genau einen Zugang. FoodNotify ist ein
   * bezahlter REST-Dienst mit dokumentierten Endpunkten und ~58 ms
   * Antwortzeit — dort ist ein zügigerer Takt kein Risiko, sondern
   * bestimmungsgemäße Nutzung.
   *
   * Ohne gesetzte Variable gelten die LINA-Werte. Das ist Absicht: wer
   * nichts konfiguriert, bekommt das vorsichtigere Verhalten.
   */
  FN_TAKT_MIN_MS: z.coerce.number().int().min(0).optional(),
  FN_TAKT_MAX_MS: z.coerce.number().int().min(0).optional(),
  FN_TAGESBUDGET: z.coerce.number().int().min(1).optional(),

  /**
   * Wie lange der Importer nach einer erkannten Sperre ruht (Stunden).
   *
   * **Die Sperre läuft von selbst ab.** Danach versucht es der Importer ohne
   * Zutun erneut — niemand muss etwas freigeben. Ein Tag ist lang genug, dass
   * eine Tagesbegrenzung bei LINA sicher zurückgesetzt ist, und kurz genug,
   * dass der Rückstand aufholbar bleibt.
   *
   * Die Dauer verdoppelt sich je weiterer Sperre der letzten 24 Stunden,
   * höchstens zweimal: 24 → 48 → 96 Stunden. Wer dreimal am Tag gesperrt
   * wird, hat ein anderes Problem als wer einmal gesperrt wird; dann soll ein
   * Mensch hinsehen, und dafür gibt es `/status`.
   *
   * Schickt LINA einen `Retry-After`-Header, gilt der als Untergrenze.
   */
  SPERRE_PAUSE_STUNDEN: z.coerce.number().min(0.01).default(24),

  /**
   * Dasselbe, aber für den schwersten Fall: die Anmeldung selbst schlägt fehl.
   *
   * Doppelt so lang, weil das ein gesperrtes Konto bedeuten kann und es genau
   * einen Zugang gibt. Auch hier läuft die Sperre von selbst ab — sinnvoll ist
   * trotzdem, dass sich vorher ein Mensch im Browser anmeldet und nachsieht.
   * Die lange Pause ist dafür da, dass bis dahin nichts weiter passiert.
   */
  SPERRE_ANMELDUNG_STUNDEN: z.coerce.number().min(0.01).default(48),

  /**
   * Ab wann `/status` einen Stillstand meldet (Stunden ohne erledigten Posten,
   * obwohl fällige Arbeit in der Schlange liegt).
   *
   * ~~Der Zeitplan läuft stündlich~~ — er läuft TÄGLICH um 05:05, ein Lauf
   * dauert rund zehn Stunden (nachgemessen 24.08.2026). Die drei Stunden
   * gelten deshalb seit dem 25.08.2026 nur noch WÄHREND eines laufenden
   * Laufs: zwischen 15:15 und 05:05 arbeitet niemand, und jede fällige Zeile
   * hätte die Prüfung vierzehn Stunden lang auf `stoerung` gestellt. Die
   * Bedingung steht in status.ts; dass gar kein Lauf mehr startet, meldet
   * health.ts nach 36 Stunden als `veraltet`.
   *
   * Drei Stunden ohne jeden Fortschritt bei vorhandener Arbeit und laufendem
   * Lauf heißt: es klemmt. Ruht der Zugang gerade, zählt das NICHT als
   * Stillstand — dafür gibt es eine eigene Meldung, und zwei Alarme für eine
   * Ursache sind einer zu viel.
   */
  STATUS_STILLSTAND_STUNDEN: z.coerce.number().min(0.1).default(3),
  /**
   * Eingehender Webhook für die Statusmeldung nach jedem Nachtlauf
   * (`src/meldung.ts`). kChat von Infomaniak, dahinter Mattermost — das
   * Format ist Mattermosts `{ text }` mit Markdown. Fehlt die Variable,
   * wird nichts gesendet und der Lauf läuft wie bisher.
   *
   * WARUM EINE NACHRICHT STATT EINES ENDPUNKTS (Eugene, 04.11.2026): einen
   * Endpunkt muss jemand aufrufen, eine Nachricht kommt von selbst. Und
   * `/status` von außen erreichbar zu machen hiesse, Betriebszahlen ohne
   * Anmeldung ins Netz zu stellen.
   *
   * Die URL IST das Geheimnis: wer sie kennt, schreibt in den Channel. Sie
   * wird nie geloggt (konfigZumLoggen meldet nur, ob sie gesetzt ist).
   */
  STATUS_WEBHOOK_URL: z.string().url().optional(),
  /**
   * Ab wie vielen Stunden ohne abgeschlossenen Lauf der Wächter in
   * `health.ts` meldet, dass der Nachtlauf ausgeblieben ist. Ein Lauf am
   * Tag, Start 04:00/05:00, Dauer drei bis fünf Stunden: nach 30 Stunden ist
   * mindestens einer ausgefallen, und der Fall ist noch am selben Vormittag
   * gemeldet statt erst am nächsten Morgen.
   */
  STATUS_AUSFALL_STUNDEN: z.coerce.number().min(1).default(30),
  /**
   * Ab wann `/status` meldet, dass die BWA insgesamt stehengeblieben ist —
   * Monate zwischen dem laufenden Monat und dem jüngsten Monat, den irgendein
   * Betrieb gebucht hat.
   *
   * Bewacht wird damit genau ein Ausfall: `getKennzahlen` liefert ohne volle
   * BWA-Rechte stillschweigend Nullen statt eines Fehlers. Dann rückt die
   * Spitze nie wieder vor, und sonst fällt es niemandem auf.
   *
   * NICHT bewacht wird, wie viele einzelne Betriebe hinterherhängen — das ist
   * Normalzustand und kein Importfehler: am 26.07.2026 hatten 62 von 141
   * Betrieben nie eine gebuchte BWA, zehn weitere tauchen in getKennzahlen
   * überhaupt nicht auf, und 38 der 69 buchenden lagen einen Monat hinter der
   * Spitze. Wer darauf alarmiert, hat eine dauerhaft gelbe Ampel, und die
   * liest nach zwei Wochen niemand mehr. Die Namen stehen in
   * mart.bwa_rueckstand, wenn jemand sie sucht.
   *
   * Drei Monate, weil zwei noch erklärbar sind: am Monatsersten ist der
   * Vormonat regelmäßig noch ungebucht, die Spitze steht dann auf dem
   * Vorvormonat. Gemessen am 26.07.2026: Spitze Juni, also ein Monat.
   */
  STATUS_BWA_RUECKSTAND_MONATE: z.coerce.number().min(1).default(3),
  /**
   * Welcher Pfad im Container für den Speicherwächter gemessen wird
   * (`src/sync/speicher.ts`, Migration 0152) — statfs, wie `df`.
   *
   * `/` reicht, solange die Annahme gilt: das Overlay-Dateisystem des
   * Importer-Containers liegt auf derselben Host-Platte wie das
   * Postgres-Volume (Hetzner CX43, eine Platte, 12.11.2026: alle
   * `overlay`-Einträge im `df -h` des Hosts zeigen dieselben 150G/46G/99G).
   * Liegt die Datenbank einmal auf einem eigenen Volume oder Server, misst `/`
   * die falsche Platte — dann hierher einen Mount der Datenbankplatte. Den Fall
   * meldet `mart.speicher_stand` als `falsche platte`, sobald die Datenbank
   * größer ist als der belegte Teil der gemessenen Platte.
   */
  SPEICHER_PFAD: z.string().min(1).default('/'),
  /**
   * Zweite Bremse: harte Obergrenze pro Kalendertag (UTC).
   *
   * Bewusst ÜBER dem, was der Takt zulässt — sonst stünde der Importer täglich
   * ab dem Erreichen der Grenze still, und genau diese Lücke sollte mit dem
   * Wegfall des Arbeitsfensters verschwinden (25.07.2026).
   *
   * Das Budget bleibt damit, was es sein soll: ein Notfallnetz gegen einen
   * Fehler, der das Tempo aushebelt — keine Alltagsbremse.
   *
   * 3.000 war zum Takt 20–40 s gerechnet (im Mittel 30 s, also ~2.880 Aufrufe
   * in 24 Stunden). Am 26.07.2026 wurde der Takt auf 10–20 s halbiert, das
   * Budget aber nicht mitgezogen — womit aus dem Notfallnetz still die
   * Alltagsbremse wurde. Lauf 10 hat es vorgeführt: 3.802 Posten in 16,9
   * Stunden, dann `Tagesbudget aufgebraucht` um 13:21 Uhr mitten am Tag.
   *
   * Gemessen sind das 16,0 s je Posten, also ~5.400 Aufrufe in 24 Stunden.
   * 6.000 liegt darüber, mit demselben schmalen Abstand wie vorher.
   *
   * Wichtig: Das ändert NICHT die Last je Zeiteinheit. Was LINA sieht, regeln
   * TAKT_MIN_MS/TAKT_MAX_MS — die bleiben unangetastet. Das Budget entscheidet
   * nur, wann der Tag vorzeitig endet. Wer den Takt wieder ändert, muss diesen
   * Wert nachziehen; sonst wiederholt sich derselbe Fehler.
   *
   * 15.000 SEIT 28.09.2026 (vorher 6.000 hier, 10.500 in der Umgebung von
   * Produktion). Eugene: das Nachladen soll bis kurz vor dem naechsten Lauf
   * laufen statt um 23 Uhr aufzuhoeren (NACHLADEN_BIS). Derselbe Fehler wie
   * am 26.07. stand wieder da: die 10.500 waren zur Alltagsbremse geworden —
   * Lauf 141 endete am 27.09. um 23:04 mit „Tagesbudget aufgebraucht",
   * Lauf 139 und 140 um 23 Uhr an der Frist, beide Grenzen banden also
   * gleichzeitig. Gemessen in Phase C: Lauf 140 9.076 Posten in 15,6 h,
   * Lauf 141 9.051 in 15,4 h — 6,1–6,2 s je Posten beim Takt 4–6 s. Das sind
   * hoechstens ~14.100 Aufrufe in 24 Stunden. Ein UTC-Tag (02:00 bis 02:00
   * Ortszeit) traegt kuenftig den Rest des Vorlaufs (02:00–04:30, ~1.450; seit 19.11.2026 bis 03:30)
   * plus Tagesgeschaeft und Nachladen bis 02:00 (~11.800), zusammen ~13.300.
   * 15.000 liegt knapp ueber dem, was der Takt zulaesst — wieder das
   * Notfallnetz und keine Bremse.
   */
  TAGESBUDGET: z.coerce.number().int().min(1).default(15_000),
  /**
   * Arbeitsfenster in Ortszeit. **Voreinstellung 0–24: durchgehend.**
   *
   * Bis zum 25.07.2026 stand hier 7–23 Uhr, mit der Begründung, ein Client um
   * drei Uhr nachts sei im Log ein Ausreißer. Bewusst revidiert: Der Importer
   * fragt ohnehin nur alle 20–40 Sekunden. Ein gleichmäßig langsamer Strom
   * rund um die Uhr ist unauffälliger als ein Gerät, das jeden Abend
   * schlagartig verstummt und morgens wieder anspringt — eine Kante im Log
   * ist ein Muster, ein flaches Rauschen ist keins.
   *
   * Was das Tempo begrenzt, sind TAKT_* und TAGESBUDGET, nicht die Uhrzeit.
   *
   * Ein Fenster lässt sich jederzeit wieder setzen (z. B. 7 und 23). Die
   * Untergrenze ist inklusive, die Obergrenze exklusiv; 0–24 heißt „immer".
   */
  FENSTER_VON_STUNDE: z.coerce.number().int().min(0).max(23).default(0),
  FENSTER_BIS_STUNDE: z.coerce.number().int().min(1).max(24).default(24),
  /**
   * Phase C (Nachladen) endet beim NÄCHSTEN Erreichen dieser Uhrzeit (Ortszeit,
   * "HH:MM") nach ihrem Beginn. Beginnt sie um 08:20, ist das 03:30 am
   * Folgetag; beginnt ein Handlauf um 03:00, ist es 03:30 desselben Tages.
   * Beides endet vor dem nächsten Start des Schedule Jobs — genau das ist die
   * Bedingung.
   *
   * WANN DER NÄCHSTE START IST (nachgemessen 19.11.2026 an `sync.lauf`): der
   * Schedule Job in Dokploy steht auf **03:00 UTC**. Das ist im Sommer 05:00
   * und im Winter **04:00** Ortszeit — Dokploys Zeitplan kennt keine
   * Sommerzeit, diese Frist schon. Bis zum 19.11. stand hier „vor dem
   * 05:02-Lauf" (der Zeitplan lag im August bei 05:05) und die Frist auf
   * 04:30. Seit der Zeitumstellung am 25.10.2026 lag sie damit eine halbe
   * Stunde NACH dem Start. Aufgefallen, sobald ein Lauf zum ersten Mal bis
   * an die Frist nachlud: Lauf 206 endete am 19.11. um 04:30, der Start 207
   * um 04:00 fand die Laufsperre belegt und endete `uebersprungen` — kein
   * Tagesgeschäft am 19.11. (`docs/fehlerkatalog.md`, 19.11.2026).
   *
   * Anlass der Frist (24.09.2026): Lauf 135 lud von 15:30 bis zum nächsten
   * Mittag nach. Das Tagesbudget wechselt um 00:00 UTC, also 02:00 Ortszeit
   * (im Winter 01:00); danach bekam das Nachladen ein frisches Budget und
   * lief einfach weiter. Der Lauf 136 fand die Sperre belegt und fiel aus —
   * kein Tagesgeschäft, die Dashboards blieben einen Tag stehen. Das
   * Nachladen darf nie den nächsten Lauf verdrängen.
   *
   * ~~NACHLADEN_BIS_STUNDE = 23, und nie nach Mitternacht~~ (24.–28.09.2026).
   * Das hielt den nächsten Lauf sicher frei, verschenkte aber sechs Stunden
   * je Nacht: bei ~456.000 Posten Historie der Betriebsberichte heisst das
   * Wochen. Eugene, 28.09.2026: bis kurz vor dem neuen Lauf laden. Der
   * Mitternachtsschutz ist dafuer nicht mehr noetig — die Frist liegt selbst
   * vor dem Start, und das Budget des neuen UTC-Tags ist gross genug
   * (TAGESBUDGET), dass der Rest nach dem Budgetwechsel dem Tagesgeschaeft
   * des Folgelaufs nichts wegnimmt.
   *
   * WARUM 03:30. Die Frist muss vor dem FRÜHEREN der beiden Starts liegen,
   * also vor 04:00 im Winter. Nach Phase C frischt der Lauf noch die Sichten
   * auf, die aus der Konzern-Historie lesen; am 26.09. endete Phase C um
   * 23:00 und der Lauf um 23:09. Eine halbe Stunde Abstand sind diese neun
   * Minuten mit Reserve fuer eine langsame Nacht. Im Sommer verschenkt das
   * anderthalb Stunden; dafuer muss niemand die Frist zweimal im Jahr
   * umstellen. ~~04:30~~ (28.09.–19.11.2026). Wer den Zeitplan in Dokploy
   * verschiebt, prüft diese Frist gegen den Winterstart.
   */
  NACHLADEN_BIS: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format HH:MM').default('03:30'),

  // --- Fehlerverhalten ---------------------------------------------------
  /**
   * Zeitlimit je HTTP-Anfrage an LINA.
   *
   * Ohne dieses Limit hängt ein einzelner Aufruf, der nie antwortet, den
   * gesamten Worker auf — `fetch` wartet von sich aus unbegrenzt. Am
   * 25.07.2026 genau so passiert: `getUmsatzbericht:speisen` stand über zehn
   * Minuten „in Arbeit", während der Posten davor 614 ms gebraucht hatte.
   *
   * Besonders übel im Zusammenspiel mit der Advisory-Sperre in
   * `src/sync/worker.ts`: Der hängende Lauf hält die Sperre, jeder folgende
   * Lauf wird abgewiesen, und `sync.haengende_posten_freigeben()` läuft nur
   * beim START eines Laufs — der nie zustande kommt. Der Importer wäre
   * dauerhaft still, ohne dass jemand etwas merkt.
   *
   * 60 s ist reichlich: die beobachteten Antwortzeiten liegen bei
   * Millisekunden. Ein Abbruch ist ein wiederholbarer Fehler, der Posten
   * kommt also mit Wiedervorlage zurück.
   */
  ANFRAGE_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(60_000),

  MAX_VERSUCHE: z.coerce.number().int().min(1).default(4),
  /**
   * Wie viele NAECHTE ein `fn:bestellpositionen`-Posten mit HTTP 500 bekommt,
   * bevor er aufgegeben wird — eine Wiedervorlage je Nacht statt MAX_VERSUCHE
   * Minuten-Wiedervorlagen.
   *
   * Gemessen am 10.09.2026 ueber 45 Tage: 318 Bestellungen scheiterten mit
   * 500, 287 davon kamen spaeter doch — und zwar ALLE erst am Tag 9 bis 11
   * nach dem ersten Fehler, nach exakt drei Fehlnaechten plus Wiederbelebung.
   * Die Erholung ist also unser Zeitplan, nicht FoodNotifys: nach dem
   * vierten Versuch lag der Posten eine Woche als `aufgegeben`, bis
   * `aufgegebeneWiederbeleben()` ihn zurueckholte. Lieferdatum und
   * Belegdatum erklaeren die 500er nicht (gleiche Quote vor und nach beiden).
   *
   * Zehn Naechte kosten hoechstens zehn Aufrufe je Bestellung — bei ein bis
   * elf betroffenen Bestellungen je Nacht unter 20 Aufrufen, gegen ein
   * FoodNotify-Tagesbudget von mehreren Tausend. Was danach noch 500 sagt,
   * geht den bekannten Weg: aufgegeben, dreimal wiederbelebt, endgueltig.
   */
  FN_POSITIONEN_MAX_NAECHTE: z.coerce.number().int().min(1).default(10),

  /**
   * Nach wie vielen Versuchen ein Posten abgebrochen wird, dessen ANTWORT kam,
   * dessen LADEN aber scheiterte — mit `ergebnis = 'ladefehler'` (Migration
   * 0136, Entscheidung Eugene 20.10.2026: zehn).
   *
   * Bis dahin gab ein Ladefehler nie auf: der Posten wurde nur vertagt.
   * Aposto Aalen, Bericht 97, Juli 2025, lief so 27 Versuche in 18 Naechten
   * gegen „numeric field overflow", und keine Pruefsicht nannte ihn — er war
   * weder aufgegeben noch erledigt. Ein Ladefehler haengt an den Daten, nicht
   * an der Gegenstelle; ein elfter Versuch mit derselben Antwort aendert nichts.
   *
   * Der erste Fehlschlag wird wie bisher nach Minuten wiederholt (ein
   * voruebergehender Datenbankfehler soll keinen Tag kosten), jeder weitere
   * erst in der naechsten Nacht — zehn Versuche sind also rund neun Naechte.
   * NICHT 'aufgegeben': das holte aufgegebeneWiederbeleben() dreimal zurueck,
   * und aus zehn Naechten wuerden vierzig. Sichtbar in mart.posten_aufgegeben
   * als `endgueltig`, die Rohantwort liegt in raw.api_antwort (ladefehler).
   */
  LADEFEHLER_MAX_VERSUCHE: z.coerce.number().int().min(1).default(10),

  /**
   * Wie oft ein aufgegebener Posten vom naechtlichen Lauf zurueckgeholt wird.
   *
   * `aufgegeben` setzt `erledigt_am` — bis zum 13.08.2026 sah den Posten
   * danach kein Code je wieder an. In Produktion lagen so 275
   * `fn:bestellpositionen` still, und mit ihnen 322 Bestellungen ueber
   * 686.535,93 EUR ohne eine einzige Position.
   *
   * Drei, nicht unbegrenzt: ein Posten, der wirklich nicht holbar ist, kostet
   * sonst jede Nacht MAX_VERSUCHE Aufrufe und kommt nie zur Ruhe — derselbe
   * Bau wie der 403-Zweig im Worker, der seit neun Tagen bei netto ±0 steht.
   * Drei Anlaeufe an drei Tagen unterscheiden einen Aussetzer der Gegenstelle
   * von einer Quellengrenze; was danach noch steht, ist eine.
   *
   * Und drei, nicht null: aufgegeben ist selten. Gemessen am 13.08.2026 sind
   * es 275 von 169.000 erledigten Posten, also 0,16 % — der Rueckhol-Vorrat
   * kann die Budgets nicht sprengen.
   */
  MAX_WIEDERBELEBUNGEN: z.coerce.number().int().min(0).default(3),

  /**
   * Wie viele Posten EIN Lauf hoechstens wiederbelebt — zusaetzlich zur
   * Lebenszeitgrenze MAX_WIEDERBELEBUNGEN darueber.
   *
   * Der Anlass, gemessen an den Laeufen 108–110: zehn zurueckgeholte
   * Posten mit deterministischem HTTP 500 liefen (aelteste Daten,
   * `zeitraum_von DESC`) zwangslaeufig hintereinander ans Spurende und
   * trafen mit exakt zehn Fehlern in Folge ABBRUCH_NACH_FEHLERN — drei
   * Naechte in Folge brach die FoodNotify-Spur an ihrer eigenen
   * Wiederbelebung ab.
   *
   * Drei, nicht mehr: weit genug unter der Notbremse, dass eine volle
   * Wiederbelebungsrunde sie nie erreichen kann (die Kreuzpruefung in
   * `laden()` erzwingt das). Und drei ist kein Flaschenhals: aufgegebene
   * Posten sind selten (0,16 % am 13.08.2026), und was ein Lauf nicht
   * zurueckholt, holt der naechste — `ORDER BY erledigt_am` nimmt die
   * aeltesten zuerst.
   */
  WIEDERBELEBUNGEN_JE_LAUF: z.coerce.number().int().min(0).default(3),

  /**
   * Nach wie vielen Tagen dauerhafter Ablehnung (HTTP 403) ein FoodNotify-Posten
   * geschlossen wird — mit `ergebnis = 'kein_zugriff'`, nicht `aufgegeben`.
   *
   * DER ZWEIG, DEN ES BEENDET. `worker.ts` vertagt einen 403 um 24 Stunden und
   * nimmt dem Posten dabei einen Versuch ab (`versuche - 1`), weil
   * `posten_holen()` vorher hochgezählt hat. Netto ±0 pro Tag — der Posten
   * kommt nie am Aufgeben-Zweig vorbei. Das ist bewusst so gebaut (ein
   * fehlender Anspruch kann nachgetragen werden), hatte aber kein Ende:
   * Posten 28629 lag vom 02.08. bis zum 14.08.2026 darin und stand immer noch
   * auf `versuche = 0`.
   *
   * VIERZEHN TAGE, weil das die Frist ist, in der ein nachgetragener Anspruch
   * realistisch ankommt. Kürzer wäre eine Wette gegen die Verwaltung; länger
   * hiesse, dass eine fremde Kostenstelle die Ladestandsanzeige einen Monat
   * lang einfärbt.
   *
   * DIE GEGENPROBE STEHT IM WORKER: geschlossen wird nur, wenn derselbe
   * Endpunkt derselben Marke in den letzten 24 Stunden irgendwo ein `ok`
   * hatte. Sagt der Zugang ÜBERALL nein, ist es das Konto und keine Ressource
   * — dann bleibt der Posten liegen, statt still weggeräumt zu werden.
   */
  SPERRE_AUFGEBEN_TAGE: z.coerce.number().int().min(1).default(14),

  /**
   * Wie oft eine FoodNotify-Kostenstelle ohne Warenwirtschaft („No Erp
   * Found!", 0164) noch gefragt wird: einmal je so viele Tage, je Bestellliste
   * und Warenstamm. Liefert sie wieder, faellt die Markierung von selbst
   * (src/foodnotify/erp_fehlt.ts). Neun Kostenstellen am 25.11.2026 — vorher
   * jede Nacht rund 50 Posten, die nach drei Wiederbelebungen als „fehlt
   * dauerhaft" in der Nachtmeldung standen. mart.kostenstelle_ohne_erp rechnet
   * naechste_probe_ab mit 7; wer den Wert aendert, aendert dort mit.
   */
  FN_ERP_FEHLT_PROBE_TAGE: z.coerce.number().int().min(1).default(7),
  /**
   * Warenstamm mit Datenfehler bei FoodNotify (0167): HTTP 500
   * „NonUniqueResultException" auf fn:warenstamm. Die Kostenstelle wird
   * markiert und ihr Warenstamm nur noch alle N Tage gefragt; ein Erfolg hebt
   * die Markierung auf (src/foodnotify/warenstamm_defekt.ts). Dieselbe Frist
   * wie bei „No Erp Found" — Begründung dort.
   */
  FN_WARENSTAMM_DEFEKT_PROBE_TAGE: z.coerce.number().int().min(1).default(7),
  /**
   * Nach wie vielen Tagen eine Kostenstelle, deren Inventuren FoodNotify mit 403
   * verweigert (0169), wieder in den Sammelaufruf ihrer Marke kommt.
   */
  FN_INVENTUR_SPERRE_PROBE_TAGE: z.coerce.number().int().min(1).default(7),

  /**
   * Nach wie vielen Tagen der Yext-Nachlauf das volle Fenster holt statt der
   * drei laufenden Monate — und die Zuordnung neu abgleicht.
   *
   * WAS DAMIT AUFHÖRT, HANDARBEIT ZU SEIN. Bis zum 14.08.2026 gab es dafür
   * zwei Befehle: `bun run yext --voll` (25 Monate) und
   * `bun run yext:zuordnen --schreiben`. Beide liefen zuletzt am 03.08.2026,
   * und beides sah man den Daten nicht an: alle Stände vor Mai 2026 trugen
   * denselben `geladen_am`, und sieben operative Betriebe hatten keine
   * Yext-Zuordnung — sie fehlten in jeder Bewertungstabelle.
   *
   * WARUM ÜBERHAUPT EIN VOLLABGLEICH. Ein Stand ist kumuliert: der März
   * ändert sich nicht mehr, wenn im August eine Bewertung dazukommt.
   * **Gelöschte** Bewertungen ändern aber auch alte Stände, und die sieht das
   * Drei-Monats-Fenster nie.
   *
   * DREISSIG TAGE, weil der Vollabgleich rund 3.300 Aufrufe kostet statt 400.
   * Das Stundenlimit der Yext Management API liegt bei 5.000; einmal im Monat
   * passt das, ohne die Drosselung anzufassen. Der Takt hängt an einem Merker
   * und nicht am Monatsersten — sonst machte der Ausfall eines einzigen Laufs
   * den Ausfall eines ganzen Monats.
   */
  YEXT_VOLLABGLEICH_TAGE: z.coerce.number().int().min(1).default(30),

  /**
   * Wie viele Jahre im Voraus Feiertage und Schulferien geholt werden.
   *
   * `manual.feiertag` reicht bis zum 26.12.2027, `manual.schulferien` bis zum
   * 11.01.2028 — beide einmal befüllt, von keinem Code fortgeschrieben. Das
   * ist die gefährliche Sorte Frist: sie läuft irgendwann aus, und wer dann
   * auf die Umsatzentwicklung sieht, vergleicht einen Feiertag mit einem
   * Werktag, ohne dass etwas rot wird.
   *
   * Drei Jahre, weil die Länder ihre Ferientermine so weit im Voraus
   * veröffentlichen (am 14.08.2026 nachgesehen: 2029 vollständig) — und weil
   * ein Vorlauf, der kürzer ist als die Zeit zwischen zwei Blicken auf diese
   * Tabelle, keiner ist.
   *
   * DER WERT GEHT NICHT IN EINE ANFRAGE. Die Schnittstelle beantwortet
   * höchstens 1095 Tage am Stück; an dieser Grenze ist der Nachzug vom 14. bis
   * zum 20.08.2026 jede Nacht gescheitert. `abrufplan()` in `pflege/kalender.ts`
   * zerlegt den Vorlauf seither in Kalenderjahre — jeder Wert bis 10 ist
   * dadurch wieder gefahrlos.
   */
  KALENDER_VORLAUF_JAHRE: z.coerce.number().int().min(1).max(10).default(3),

  /** Abstand zwischen zwei Kalenderabgleichen. Ein Feiertag verschiebt sich nicht. */
  KALENDER_ABSTAND_TAGE: z.coerce.number().int().min(1).default(30),

  /**
   * Wie viele Abrufe ein Lauf je Endpunkt höchstens macht.
   *
   * KEINE DROSSEL, SONDERN EIN DECKEL. Der laufende Bedarf sind 16 Länder mal
   * vier Jahre, also 64 — die Grenze greift nur, wenn zusätzlich Historie
   * fehlt: eine leere Datenbank braucht beim ersten Mal 16 mal zehn Jahre.
   * Was über den Deckel läuft, ist das älteste Jahr und fehlt beim nächsten
   * Lauf immer noch; der Rückstand baut sich also von selbst ab, statt dass
   * jemand einen Nachhol-Befehl gibt.
   */
  KALENDER_ABRUFE_MAX: z.coerce.number().int().min(1).default(200),

  /** Ab welchem Tag die Historie vollständig sein soll. */
  HISTORIE_AB: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default('2018-01-01'),

  /**
   * Wie viele fehlende Geschäftstage der nächtliche Lauf höchstens nachholt.
   *
   * WAS DAMIT AUFHÖRT, HANDARBEIT ZU SEIN. `bun run einreihen --historie` war
   * der letzte Backfill, den ein Mensch anstoßen musste. Am 14.08.2026
   * nachgemessen ist die Historie der acht alten Tagesendpunkte **lückenlos**
   * seit 2018-01-01 — der Befehl hatte nichts mehr zu tun. Mit den acht neuen
   * Hauptsparten (`0077`) hat er wieder etwas: rund 3.100 Tage × 8 Endpunkte,
   * die es sonst erst ab heute gäbe.
   *
   * ZWEITAUSEND, weil der Rest bei diesem Tempo in gut zwei Wochen steht und
   * das Tagesbudget dabei nie in die Nähe der Grenze kommt:
   *
   *   laufender Betrieb   ~184
   *   Nachholen           2.000
   *                       ~2.184 von 10.500
   *
   * NEUESTE ZUERST. Ein Backfill, der vorne anfängt, liefert das Nützlichste
   * zuletzt — und wenn er abbricht, fehlt genau das. Rückwärts ist nach der
   * ersten Nacht der letzte Monat da.
   *
   * Auf 0 gesetzt hört das Nachholen auf, ohne dass jemand Code anfasst. Das
   * ist die Notbremse; ein Handbefehl ist es nicht mehr.
   */
  HISTORIE_JE_LAUF: z.coerce.number().int().min(0).default(2_000),
  /**
   * Wie viele Kassenblatt-Monate je Nacht nachgeholt werden (0141,
   * 28.10.2026) — der Umsatz der Betriebe mit fremder Kasse.
   *
   * Ein Aufruf holt einen Betrieb-Monat. Am 28.10.2026 gezaehlt: vier
   * Fremdkassen-Betriebe mit Werten, seit 2018 rund 400 Monate zusammen —
   * mit 400 also eine Nacht. Wie viele Monate LINA-Kassen-Betriebe VOR ihrer
   * Umstellung auf LINA im Kassenblatt fuehren, ist nicht gemessen; diese
   * Grenze haelt eine unerwartet lange Liste auf mehrere Naechte verteilt.
   * Welche Monate anstehen, sagt mart.kassenblatt_stand (zustand = faellig).
   *
   * NEUESTE ZUERST, wie HISTORIE_JE_LAUF. Auf 0 gesetzt hoert das Nachholen
   * auf (der laufende Monat wird weiter geholt). Notbremse, kein Handbefehl.
   */
  KASSENBLATT_JE_LAUF: z.coerce.number().int().min(0).default(400),
  /**
   * NOTBREMSE fuer die Betriebsberichte (Plan „Vollabzug", Entscheidung E8,
   * 22.09.2026) — keine Tagesration.
   *
   * WAS DIE 4.000 WAREN UND WARUM SIE GEFALLEN SIND. Der Plan sah zuerst
   * 4.000 Aufrufe je Nacht zusätzlich vor — eine Budgetwahl aus der ersten
   * Rückfrage, nicht gemessen. Eugene am 22.09.2026: „Es kann gerne auch
   * länger laden, solange wir das System nicht zuballern und sich über alle
   * API-Aufrufe des gleichen Systems verteilen." Daraus folgt:
   *
   *   * Das Tempo bleibt (TAKT_*, harte Regel 3), TAGESBUDGET bleibt die
   *     Obergrenze für ALLE LINA-Aufrufe zusammen.
   *   * Betriebsberichte bekommen, was das Tagesgeschäft nicht braucht: der
   *     Worker zieht einen Betriebsbericht nur, wenn danach noch Budget für
   *     alle fälligen übrigen LINA-Posten bleibt, und dann ABWECHSELND mit
   *     ihnen statt als Block (src/sync/worker.ts, linaPostenHolen).
   *
   * Diese Zahl begrenzt zweierlei: wie viele Betriebsbericht-Posten eine
   * Nacht NEU einreiht (abzüglich der noch offenen) und wie viele der Worker
   * in einem Lauf höchstens zieht. VOREINSTELLUNG = TAGESBUDGET, damit die
   * Nacht nur vom Tagesbudget begrenzt wird. 0 schaltet ab — sofort, auch
   * für bereits eingereihte Posten. Das ist die Notbremse; ein Handbefehl
   * ist es nicht (AGENTS.md, Betrieb ohne Handbefehl).
   */
  BETRIEBSBERICHT_JE_LAUF: z.coerce.number().int().min(0).optional(),
  /**
   * Erstabruf eines Betriebsbericht-Zeitraums frühestens so viele Tage nach
   * seinem Ende. LINAs Berichte füllen sich über fünf bis sieben Tage
   * (backfill.md); ein zu früh geholter Tag liefert eine plausible, zu kleine
   * Zahl. Die Gegenprobe gegen den Umsatzbericht fängt den Rest.
   */
  BETRIEBSBERICHT_REIFE_TAGE: z.coerce.number().int().min(1).default(7),
  /**
   * Einmaliger zweiter Abruf, so viele Tage nach dem Zeitraumende — das
   * Nachzügler-Fenster der Betriebsberichte. Nur für Zeiträume, deren erster
   * Abruf davor lag (also nicht für den Backfill). 0 schaltet ab.
   */
  BETRIEBSBERICHT_NACHLAUF_TAGE: z.coerce.number().int().min(0).default(14),
  /**
   * Was bei den Betriebsberichten TAGESGESCHÄFT ist und was NACHLADEN
   * (Migration `0116`, Entscheidung 23.09.2026).
   *
   * Ein Posten der Klassen T (Tag) und W (Woche), dessen Zeitraum in den
   * letzten so vielen Tagen endet, läuft in Phase A — VOR den Auswertungen,
   * damit neue Tage täglich ankommen. Alles Ältere, und die Monatsberichte
   * immer, laufen in Phase C — NACH den Auswertungen, bis zum Tagesbudget.
   *
   * 21 = Reife (7) + Nachlauf (14): der zweite Abruf eines Tages fällt noch
   * ins Tagesgeschäft. Ein Lauf, der ausfällt, verschiebt dadurch nichts ins
   * Nachladen, solange er nicht drei Wochen fehlt — und dann holt Phase C es
   * nach, neueste zuerst.
   *
   * WARUM DIE MONATSBERICHTE NIE TAGESGESCHÄFT SIND: 15 Berichte × 62
   * Betriebe werden an EINEM Tag des Monats fällig (Monatsende + 7) und noch
   * einmal zum Nachlauf. 930 Aufrufe sind bei ~5,3 s rund 80 Minuten, um die
   * sich an zwei Tagen im Monat die Dashboards verspäteten — für Berichte,
   * die entschieden einen Monat Verzug vertragen (entscheidungen.md,
   * 22.09.2026, 7) und aus denen keine materialisierte Sicht liest. In
   * Phase C kommen sie trotzdem zuerst dran: `posten_holen` ordnet nach Datum.
   */
  BETRIEBSBERICHT_LAUFEND_TAGE: z.coerce.number().int().min(0).default(21),
  /**
   * Wie viele Geschaeftstage EIN Lauf hoechstens als Nulltage nachholt
   * (`nulltageNachziehen()`, Sicht `mart.umsatztag_luecke`). 0 schaltet ab.
   *
   * Der Anlass, gemessen am 10.09.2026: Aposto Schwetzingen (04.–14.08.) und
   * Enchilada Aschaffenburg (31.07.–10.08.) standen im Umsatzbericht auf
   * null, im Artikelverkaufsbericht mit 45.486 bzw. 37.570 EUR netto. Die
   * Kassen hatten erst nach elf Tagen nachgeliefert, das Fenster des
   * Umsatzberichts (NACHZUEGLER_TAGE = 10) war da schon zu, das des
   * Artikelverkaufs (21 Tage) noch offen. Kein Mechanismus holte jenseits des
   * Fensters nach. Jetzt reiht der Lauf solche Tage fuer jeden Tagesbericht
   * mit kurzem Fenster neu ein — hoechstens so viele je Nacht, weil ein Tag
   * bis zu 14 Aufrufe kostet (30 Tage ≈ 400 Aufrufe ≈ 40 Minuten).
   *
   * Nicht stattdessen das Fenster verbreitern: 21 Tage haetten diese beiden
   * Faelle gerade so erwischt, den naechsten laengeren nicht — und kosteten
   * jede Nacht 154 Aufrufe fuer Tage, die sich zu 95 % nicht aendern.
   */
  NULLTAGE_JE_LAUF: z.coerce.number().int().min(0).default(30),
  /**
   * Wie viele Tage EIN Lauf hoechstens als monatliche Nachlese einreiht
   * (`nachleseNachziehen()`, `nachlese_tage` in endpunkte.ts). 0 schaltet ab.
   * Heute braucht das nur getPersonalkosten (41 Tage im Monat); die Grenze
   * ist die Obergrenze, die jeder neue Import bekommt — kein Schalter, aber
   * einer, den die e2e-Tests auf 0 stellen, damit ein Lauf dort nur holt,
   * was der Test eingereiht hat.
   */
  NACHLESE_JE_LAUF: z.coerce.number().int().min(0).default(100),
  /**
   * Wie viele Geschaeftstage EIN Lauf hoechstens als Lochtage nachholt
   * (`lochtageNachziehen()`, Sicht `mart.umsatz_lochtag`). 0 schaltet ab.
   *
   * Der Fall, den NULLTAGE_JE_LAUF nicht sieht: BEIDE Tagesberichte stehen
   * leer, weil LINA den Tag beim einzigen Abruf noch nicht hatte. Gemessen am
   * 14.09.2026: 20.–22.07.2026, am 26.07. im ersten Lauf geholt (vier bis
   * sechs Tage nach dem Geschaeftstag; LINA fuellt den Artikelverkauf erst
   * nach fuenf bis sieben Tagen), das taegliche Fenster begann am 02.08. und
   * reichte bis zum 23.07. Der 22.07. stand seitdem bei allen 141 Betrieben
   * auf null — in beiden Berichten, in jeder Auswertung, ohne Meldung.
   *
   * Ein Lochtag ist ein Tag, an dem weniger als 60 % der Betriebe Umsatz
   * melden, die es im 28-Tage-Schnitt davor taten. Er wird fuer JEDEN
   * Konzern-Tagesbericht neu eingereiht, dessen Fenster ihn nicht mehr
   * erreicht — auch fuer den Artikelverkauf, denn hier ist der Umsatzbericht
   * selbst das Signal. Ein Tag kostet bis zu 16 Aufrufe; zehn je Nacht sind
   * 160, und Lochtage sind selten (zwei in acht Monaten).
   */
  LOCHTAGE_JE_LAUF: z.coerce.number().int().min(0).default(10),

  /**
   * Wetter-Backfill: wie viele ORTSJAHRE eine Nacht höchstens holt.
   *
   * Ein Ortsjahr ist genau EIN Aufruf gegen Bright Sky — die Schnittstelle
   * liefert ein volles Jahr in einer Antwort (8.737 Stundenwerte für 2025,
   * 5,1 MB, am 20.08.2026 nachgemessen). Die Einheit ist deshalb der Aufruf
   * und nicht der Ort: sie begrenzt genau das, was Last erzeugt.
   *
   * ABWEICHUNG VOM PLAN, mit Absicht. `docs/plan-kalender-wetter.md` nennt
   * `WETTER_BACKFILL_ORTE_PRO_NACHT` mit Vorgabe 10. Ein Ort trägt aber neun
   * Jahre, also neun Aufrufe — die Zahl im Namen hätte um den Faktor neun
   * danebengelegen, und eine Obergrenze, die etwas anderes begrenzt als ihr
   * Name sagt, ist keine.
   *
   * SECHZIG: 48 Gitterpunkte × 9 Jahre sind 432 Ortsjahre, also gut sieben
   * Nächte. Dazu die 48 Aufrufe des rollierenden Fensters — zusammen unter
   * 110 Aufrufen je Nacht gegen einen Dienst, der ganze Jahre am Stück
   * ausliefert.
   *
   * NEUESTE ZUERST, aus demselben Grund wie bei HISTORIE_JE_LAUF: bricht es
   * ab, fehlt die alte Historie und nicht das laufende Jahr.
   *
   * Auf 0 gesetzt hört das Nachholen auf. Das ist die Notbremse; ein
   * Handbefehl ist es nicht.
   */
  WETTER_BACKFILL_JE_LAUF: z.coerce.number().int().min(0).default(60),

  /**
   * Das rollierende Fenster für das Wetter (Tage).
   *
   * DWD-Stationen melden nach und korrigieren; ein einmal geholter Tag ist
   * nicht endgültig. Vierzehn Tage sind ein Kompromiss aus „Korrekturen
   * einsammeln" und „48 Aufrufe je Nacht" — eine Anfrage je Gitterpunkt deckt
   * das ganze Fenster ab, die Zahl der Aufrufe hängt also nicht daran.
   */
  WETTER_FENSTER_TAGE: z.coerce.number().int().min(1).default(14),

  /**
   * Wie viele Betriebsadressen je Nacht geokodiert werden (0125, 29.09.2026).
   *
   * Quelle ist OpenStreetMap/Nominatim (Entscheidung Eugene, 29.09.2026). Die
   * Nutzungsregeln dort: höchstens eine Anfrage je Sekunde, eine Kennung im
   * User-Agent, keine Massenabfragen. Eine Adresse kostet ein bis zwei
   * Anfragen (Straße, sonst nur PLZ und Ort) — beim ersten Lauf sind es rund
   * zehn Betriebe im Geschäft ohne Yext-Standort, danach nur neue oder
   * umgezogene. 25 deckt das mit Reserve und bleibt unter einer Minute.
   *
   * Auf 0 gesetzt wird nichts mehr geokodiert; die Adressen aus LINA kommen
   * trotzdem in `core.betrieb_adresse`.
   */
  GEOCODING_JE_LAUF: z.coerce.number().int().min(0).default(25),

  /** Nominatim-Endpunkt. Ein eigener Server wäre hier einzutragen. */
  NOMINATIM_URL: z.string().url().default('https://nominatim.openstreetmap.org'),

  /**
   * ~~BESTELLDETAIL_FENSTER_TAGE~~ — ENTFALLEN mit Migration `0098`.
   *
   * Das rollierende Fenster holte jede Bestellung der letzten 45 Tage jede
   * Nacht neu: 2.960 Bestellungen mal zwei Endpunkte = 5.920 Aufrufe.
   * Nachgerechnet über `raw.payload_hash` am 25.08.2026 brachten davon
   * 4.288 nachweislich nichts: von 408 gemessenen Kopfänderungen lagen 277
   * in den ersten drei Tagen, 189 bis Tag sieben, 6 bis Tag 14 und **keine**
   * danach; bei den Positionen änderte sich in 400 Bestellungen über zwölf
   * Tage **nichts** am Inhalt — nur der mitgelieferte Lagerbestand des
   * Artikelstamms, den dieses Projekt gar nicht erfasst.
   *
   * Ersetzt durch einen Auslöser statt einer Frist: `core.bestellung` trägt
   * `listen_fingerabdruck` und `detail_fingerabdruck`, und das Detail wird
   * geholt, wenn beide auseinandergehen. Kein Knopf dafür — der Auslöser ist
   * eine Eigenschaft der Daten, keine Einstellung.
   *
   * Wie viele Listenseiten je Kostenstelle dafür gelesen werden, steht
   * darunter.
   */

  /**
   * Wie viele Seiten der Bestellliste je Kostenstelle in jedem Lauf gelesen
   * werden — von der letzten rückwärts.
   *
   * DIE LISTE IST SEIT `0098` DAS AUGE DES ABGLEICHS: nur was in ihr steht,
   * kann als geändert erkannt werden. Sie kostet einen Aufruf je Seite und
   * Kostenstelle, das Detail kostet zwei je Bestellung — die Liste ist also
   * um Größenordnungen billiger als das, was sie einspart.
   *
   * ZWEI, UND DAS IST GEMESSEN. Eine Seite fasst 25 Bestellungen
   * (`page_size` in endpunkte.ts). In den letzten 14 Tagen — dem Zeitraum,
   * in dem Änderungen überhaupt vorkommen — hatte die aktivste Kostenstelle
   * 25 Bestellungen, der Median 8, das 95. Perzentil 20. Eine Seite deckt
   * damit den Änderungszeitraum gerade so ab, zwei Seiten mit deutlichem
   * Abstand (50 Bestellungen ≈ 28 Tage bei der aktivsten, Monate bei den
   * übrigen).
   *
   * Kosten: 152 Kostenstellen × 2 = rund 300 Aufrufe je Nacht statt 152.
   * Eingespart werden dafür bis zu 5.920.
   */
  BESTELLDETAIL_LISTENSEITEN: z.coerce.number().int().min(1).max(20).default(2),

  /**
   * Wie weit zurück der eingefrorene Altbestand nachgeholt wird (Monate).
   *
   * Entscheidung 5 (Eugene, 13.08.2026): zwölf Monate, nicht der ganze
   * Bestand. Gemessen sind das 21.737 nicht-finale Bestellungen → 43.474
   * Aufrufe; der ganze nicht-finale Bestand wären 63.616 → 127.232 und damit
   * fast das gesamte Tagesbudget über drei Nächte.
   */
  BESTELLDETAIL_NACHHOLTIEFE_MONATE: z.coerce.number().int().min(1).default(12),

  /**
   * Obergrenze je Lauf und Marke — und zugleich der ganze „Nachholauf".
   *
   * ER IST KEIN BEFEHL. Der Nachtrag sah ihn als Handbefehl neben dem
   * Nachtlauf vor, wie die Phase-1-Backfills. Die Entscheidung vom
   * 13.08.2026 gilt aber weiter und ist stärker: kein Befehl auf dem Server.
   * Eine Reparatur, die ein Mensch anstoßen muss, ist eine Verabredung — sie
   * fällt irgendwann aus, und ihr Ausfall sieht aus wie Ruhe.
   *
   * Stattdessen nimmt der normale Lauf höchstens so viele Bestellungen,
   * JÜNGSTE ZUERST. Damit ist das rollierende Fenster (2.981) immer zuerst
   * bedient, und der Rest arbeitet sich über die folgenden Nächte ab. Danach
   * fällt der Verbrauch von selbst auf das Fenster zurück — nichts muss
   * abgeschaltet werden.
   *
   * 11.000 sind 22.000 Aufrufe, 15,7 % des Tagesbudgets, bei gemessenem Takt
   * von 200–500 ms rund zwei Stunden. Die 21.737 des Nachholaufs sind damit
   * nach zwei Nächten durch — die Zahl aus Entscheidung 5.
   */
  BESTELLDETAIL_JE_LAUF: z.coerce.number().int().min(0).default(11_000),

  /**
   * Rezepturen (0132): der NOTSCHALTER für das Nachladen. 1 = an (Vorgabe),
   * 0 = aus.
   *
   * ~~Entscheidung D: höchstens 1.500 Rezeptaufrufe je Nacht
   * (`REZEPTE_JE_LAUF`).~~ ERSETZT am 15.10.2026 (Eugene, nach der Probe
   * gegen das echte FoodNotify: Wilma Wunder hat 12.655 Rezepte, alle vier
   * Marken rund 17.700): „durchgehend laden, bis alles geladen ist. Einmal am
   * Tag muss aber der aktuelle Tag nachgezogen werden." Bei 1.500 je Nacht
   * hätte der erste Abzug drei Wochen gebraucht.
   *
   * Seitdem zwei Wege (docs/importer.md, „Rezepturen"):
   *   Tagesgeschäft (Phase A, nachladen = false): Listenseiten ab Seite 1, bis
   *     eine Seite nur bekannte Rezepte trägt, und für neue Rezepte Kopf,
   *     Zutaten, Meta. Ohne Grenze, jeden Tag, von diesem Schalter unberührt.
   *   Nachladen (Phase C, nachladen = true): erster Abzug, Umlauf
   *     (REZEPT_UMLAUF_TAGE) und die volle Listenrunde einmal je Woche.
   *     Keine eigene Obergrenze — begrenzt nur durch FN_TAGESBUDGET und
   *     NACHLADEN_BIS, mit demselben Client und Takt (Regel 3).
   *
   * 0 schaltet NUR das Nachladen ab: es wird nichts mehr eingereiht, und die
   * FoodNotify-Spur startet in Phase C nicht. sync.quelle meldet Zutaten und
   * Meta dann als „nicht erwartet" statt stumm.
   */
  REZEPTE_NACHLADEN: z.coerce.number().int().min(0).max(1).default(1),

  /**
   * Nach wie vielen Tagen ein bekanntes Rezept neu gelesen wird (Zutaten und
   * Meta). FoodNotify führt KEIN Änderungsdatum an Rezepten (an 2.111
   * Dateien geprüft) — ohne Umlauf bliebe ein einmal geholtes Rezept für
   * immer auf dem Stand des ersten Abrufs, genau der Fehler, den 0072 bei
   * den Bestelldetails gefunden hat. Entscheidung D: 14 Tage. Nachgemessen am
   * 15.10.2026 (Rezept-Probe, pagination.totalItems): aposto 942, enchilada
   * 2.076, deutsche_konzepte 1.999, wilma_wunder 12.655 — zusammen ~17.700,
   * also ~1.260 Rezepte bzw. ~2.500 Aufrufe (Zutaten + Meta) je Nacht im
   * Nachladen, gegen ein FoodNotify-Tagesbudget von 140.000. Was liegen
   * bleibt, zeigt mart.rezept_stand (~~tage_seit_aeltestem_abruf~~
   * ueberfaellig, Zustand 'umlauf ueberfaellig', seit 0134).
   *
   * VERTEILT seit 0134 (sync.rezept_umlauf_faellig): jedes Rezept hat einen
   * festen Tag im Zyklus (fn_id mod N), faellig an diesem Tag ab einem Tag
   * Alter und immer, sobald es aelter als N Tage ist. rezepteNachfuellen()
   * meldet N bei jedem Lauf nach sync.merker (rezept_umlauf_tage);
   * mart.rezept_stand.ueberfaellig misst gegen N + 2 und zeigt N in
   * umlauf_tage. ~~Wer N aendert, aendert die 16 Tage in der Sicht mit~~
   * (bis zur Review-Korrektur vom 19.10.2026 fest verdrahtet).
   */
  REZEPT_UMLAUF_TAGE: z.coerce.number().int().min(1).default(14),

  /**
   * Höchstens so viele Listenseiten blättert das Tagesgeschäft je Marke und
   * Lauf (Review 15.10.2026). Eine SICHERUNG, keine Steuerung: das
   * Tagesgeschäft blättert ohnehin nur, solange eine Seite neue Rezepte trägt,
   * und nur, wenn eine volle Runde die Liste schon einmal ganz gelesen hat.
   * 10 Seiten sind 250 Rezepte an einem Tag; der größte gemessene Tagesanfall
   * ist weit darunter. Wird der Deckel erreicht und trug die letzte Seite
   * noch Neues, steht das in core.rezept_liste_stand.tagesgeschaeft_gedeckelt_am,
   * in mart.rezept_stand und in mart.pruefung_uebersicht — die volle Runde
   * holt den Rest innerhalb einer Woche.
   */
  REZEPT_TAGESGESCHAEFT_SEITEN: z.coerce.number().int().min(1).default(10),

  /**
   * Kassenartikel → Rezept (0155, `fn:pos_artikel`): für welche Marken die
   * Zuordnung je Kassenanbindung geholt wird. Kommagetrennte Schlüssel aus
   * core.marke (`wilma_wunder,aposto`), leer = für keine.
   *
   * NUR WILMA WUNDER, bis die anderen Marken gemessen sind (Entscheidung
   * Eugene, 19.11.2026). Gemessen ist allein Wilma Wunder (Leseprobe
   * 19.11.2026, docs/payloads/foodnotify-2026-11/fn-probe-2026-11-19.md):
   * 32 Anbindungen, alle `amadeus`, drei davon abgerufen. Bei den anderen
   * Marken ist weder die Antwortform noch das Kassensystem je Anbindung
   * gemessen — Aposto Wuppertal etwa läuft über `ikentoo`, dort ist die PLU
   * ein fremder Nummernkreis (docs/foodnotify-0-1-nummernraum.md). Wer eine
   * Marke ergänzt, misst sie vorher (`bun run fn-probe --marke …`).
   *
   * Ein unbekannter Schlüssel lässt den Start scheitern: ein Tippfehler sähe
   * sonst aus wie „Marke abgeschaltet". Der wirksame Wert steht nach jedem Lauf
   * in sync.merker (`pos_artikel_marken`), damit mart.pos_artikel_abdeckung
   * eine bewusst abgeschaltete Marke von einer ausgefallenen unterscheidet.
   */
  /*
   * Alle vier Marken seit 20.11.2026 (Entscheidung Eugene, nach der ersten
   * Nacht bei Wilma Wunder: 32 Anbindungen geladen, Umsatz mit Rezept
   * 68,5–95,2 Prozent). ~~Nur wilma_wunder~~ (19.–20.11.2026). Die anderen drei
   * sind je an EINER Anbindung gemessen (fn-token-probe 19.11.2026: Aposto Aalen
   * 1.157 Artikel, Enchilada Köln 1.357, Würzburger Hofbräu 438), nicht in der
   * Breite; die PLU-Brücke gilt weiter nur bei amadeus (plu_bruecke).
   */
  POS_ARTIKEL_MARKEN: z.string().default('aposto,enchilada,deutsche_konzepte,wilma_wunder'),

  /**
   * Warenstamm mit Listenpreis (0157, `fn:warenstamm`): für welche Marken der
   * Warenstamm je Kostenstelle täglich geholt wird. Kommagetrennte Schlüssel
   * aus core.marke, leer = für keine.
   *
   * NUR WILMA WUNDER, bis die anderen Marken gemessen sind (Entscheidung
   * Eugene, 19.11.2026). Gemessen ist eine echte Kostenstelle (erpId 7984,
   * Bar Ballplatz: 206 Produkte in einem Aufruf mit page_size=1000, 813 KB,
   * 4,6 s — docs/payloads/foodnotify-2026-11/fn-probe-2026-11-19-echt.md) und
   * das Testrestaurant 11035 (746 Produkte, ohne Katalog). Bei den
   * anderen Marken sind weder die Größe der Kostenstellen noch die Form
   * gemessen. Wer eine Marke ergänzt, misst sie vorher
   * (`bun run fn-probe --marke … --nur warenstamm --seitengroessen`).
   *
   * Ein unbekannter Schlüssel lässt den Start scheitern; der wirksame Wert
   * steht nach jedem Lauf in sync.merker (`warenstamm_marken`), damit
   * mart.warenstamm_stand „Marke abgeschaltet" von „ausgefallen" trennt.
   */
  /*
   * Alle vier Marken seit 20.11.2026 (Entscheidung Eugene; erste Nacht bei
   * Wilma Wunder: 16.419 Waren an 33 Kostenstellen). ~~Nur wilma_wunder~~
   * (19.–20.11.2026). Gemessen je eine Kostenstelle der anderen Marken
   * (fn-token-probe 19.11.2026: 145, 627 und 333 Produkte in einem Aufruf,
   * 5,5–14,8 s, bis 1,8 MB). Rund 120 Kostenstellen mehr je Nacht.
   */
  WARENSTAMM_MARKEN: z.string().default('aposto,enchilada,deutsche_konzepte,wilma_wunder'),

  /**
   * Zeitgrenze für FoodNotify-Pfade, die als langsam gemessen sind
   * (`zeitgrenze: 'lang'` im Register, seit 0155 nur `fn:pos_artikel`).
   *
   * Gemessen am 19.11.2026: 19 bis 39 s je Antwort, und je Lauf brach einer
   * von drei Aufrufen ab — einmal an der 120-s-Grenze der Probe, einmal mit
   * ECONNRESET nach 81 s. Die 60 s von ANFRAGE_TIMEOUT_MS hätten auch gesunde
   * Antworten abgeschnitten. 180 s lassen Luft über den gemessenen 39 s, ohne
   * einen hängenden Aufruf eine halbe Stunde warten zu lassen. Das Tempo der
   * Spur bleibt, wie es ist (Regel 3): eine längere Zeitgrenze ist kein
   * zusätzlicher Aufruf. Es gilt der größere der beiden Werte.
   */
  FN_ZEITGRENZE_LANG_MS: z.coerce.number().int().min(1_000).default(180_000),

  /** Ab so vielen Fehlern in Folge pausiert der Worker den ganzen Lauf. */
  ABBRUCH_NACH_FEHLERN: z.coerce.number().int().min(1).default(10),

  /** Obergrenze je Lauf. 0 = unbegrenzt, dann läuft der Worker bis zum Fensterende. */
  MAX_POSTEN_PRO_LAUF: z.coerce.number().int().min(0).default(0),

  /**
   * Wie viele Tage rückwärts der tägliche Lauf nachholt.
   *
   * LINAs Konzernberichte füllen sich über mehrere Tage. Am 26.07.2026 gegen
   * die echte Instanz gemessen:
   *
   *     25.07.   0 von 141 Betrieben mit Umsatz          0 €
   *     24.07.   0                                       0 €
   *     23.07.   0                                       0 €
   *     22.07.   0                                       0 €
   *     21.07.  21                                  13.268 €
   *     20.07.  51                                 236.999 €
   *     19.07.  55                                 351.168 €
   *
   * „Gestern" zu holen liefert also verlässlich Nullen — und weil der Posten
   * danach als erledigt gilt und `historie_einreihen()` bewusst nichts
   * Erledigtes noch einmal einreiht, bliebe dieser Tag für immer auf null.
   * Eine Lücke, die wie ein Umsatz von null aussieht.
   *
   * Deshalb holt der tägliche Lauf ein gleitendes Fenster. Die Zieltabellen
   * sind Upserts, ein zweiter Abruf korrigiert den ersten also einfach. Zehn
   * Tage sind reichlich über der beobachteten Anlaufzeit und kosten 8
   * Endpunkte × 10 Tage = 80 Aufrufe am Tag — bei einem Tagesbudget von 6.000
   * fällt das nicht ins Gewicht.
   */
  NACHZUEGLER_TAGE: z.coerce.number().int().min(1).default(10),

  PORT: z.coerce.number().int().default(3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  /**
   * Wie oft eine Fortschrittszeile geschrieben wird — jeder n-te Posten.
   *
   * Der Anlass: ein gesunder Lauf war auf `info` vollkommen still. Erfolge
   * gingen nach `debug`, und zwischen zwei Posten liegen 20–40 Sekunden. Am
   * 26.07.2026 hat genau das wie ein Hänger ausgesehen, war aber keiner —
   * nachweisbar erst, nachdem der Lauf mit LOG_LEVEL=debug neu gestartet
   * wurde. Ein Betriebszustand, den man nur durch Neustart feststellen kann,
   * ist keiner.
   *
   * Die Voreinstellung unterscheidet lokal von Produktion, ohne dass jemand
   * etwas setzen muss: hängt an stdout ein Terminal, will da jemand zusehen —
   * dann jede Zeile. Im Container (Dokploy, kein TTY) alle 50 Posten, also
   * etwa alle 25 Minuten. Das ist Lebenszeichen genug und flutet kein Log.
   *
   * 0 schaltet die Zeilen ganz ab.
   */
  FORTSCHRITT_ALLE: z.coerce.number().int().min(0)
    .default(process.stdout.isTTY ? 1 : 50),
})

function laden() {
  const r = Schema.safeParse(process.env)
  if (!r.success) {
    const details = r.error.issues.map(i => `  ${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Konfiguration unvollständig:\n${details}`)
  }
  if (r.data.TAKT_MIN_MS > r.data.TAKT_MAX_MS) {
    throw new Error('TAKT_MIN_MS darf nicht größer als TAKT_MAX_MS sein')
  }
  // Dieselbe Prüfung für FoodNotify — auf den EFFEKTIVEN Werten, damit
  // ein einzeln gesetztes FN_TAKT_MIN_MS gegen LINAs Höchstwert geprüft
  // wird und nicht stillschweigend gegen sich selbst.
  const fnMin = r.data.FN_TAKT_MIN_MS ?? r.data.TAKT_MIN_MS
  const fnMax = r.data.FN_TAKT_MAX_MS ?? r.data.TAKT_MAX_MS
  if (fnMin > fnMax) {
    throw new Error(
      `FN_TAKT_MIN_MS (${fnMin} ms) darf nicht größer als FN_TAKT_MAX_MS (${fnMax} ms) sein`)
  }
  if (r.data.FENSTER_VON_STUNDE >= r.data.FENSTER_BIS_STUNDE) {
    throw new Error('FENSTER_VON_STUNDE muss vor FENSTER_BIS_STUNDE liegen')
  }
  /**
   * Halbe FoodNotify-Paare sind immer ein Versehen — ein vertipptes
   * `FN_APOSTO_PASSWORT` statt `_PASSWORD` sähe sonst aus wie „Marke nicht
   * konfiguriert" und fiele erst auf, wenn der Backfill die Marke still
   * überspringt.
   */
  for (const m of FN_MARKEN) {
    const user = r.data[`FN_${m.env}_USER` as keyof typeof r.data]
    const pass = r.data[`FN_${m.env}_PASSWORD` as keyof typeof r.data]
    if (Boolean(user) !== Boolean(pass)) {
      throw new Error(
        `FN_${m.env}_USER und FN_${m.env}_PASSWORD müssen beide gesetzt sein oder beide fehlen — ` +
        `gesetzt ist nur ${user ? 'der Benutzer' : 'das Passwort'}`)
    }
  }
  // POS_ARTIKEL_MARKEN (0155) und WARENSTAMM_MARKEN (0157): ein vertippter
  // Schlüssel hiesse still „aus".
  const bekannteMarken: readonly string[] = FN_MARKEN.map(m => m.schluessel)
  for (const schalter of ['POS_ARTIKEL_MARKEN', 'WARENSTAMM_MARKEN'] as const) {
    const unbekannt = posArtikelMarkenLesen(r.data[schalter]).filter(m => !bekannteMarken.includes(m))
    if (unbekannt.length > 0) {
      throw new Error(`${schalter} nennt unbekannte Marken: ${unbekannt.join(', ')} — `
        + `bekannt sind ${bekannteMarken.join(', ')}`)
    }
  }
  // Dasselbe für Metabase, aus demselben Grund: ein halbes Paar sieht aus
  // wie „nicht konfiguriert" und fiele erst auf, wenn die Übernahme
  // stillschweigend wieder den Browser verlangt.
  if (Boolean(r.data.METABASE_USER) !== Boolean(r.data.METABASE_PASSWORD)) {
    throw new Error(
      'METABASE_USER und METABASE_PASSWORD müssen beide gesetzt sein oder beide fehlen — ' +
      `gesetzt ist nur ${r.data.METABASE_USER ? 'der Benutzer' : 'das Passwort'}`)
  }
  /**
   * Eine volle Wiederbelebungsrunde darf die Notbremse nie erreichen können.
   * Seit dem 01.09.2026 zählen Wiederholungsfehler ohnehin nicht mehr als
   * „Fehler in Folge" (sync/worker.ts) — diese Prüfung ist der Gürtel zum
   * Hosenträger: fällt jene Unterscheidung einer späteren Änderung zum
   * Opfer, kann die Wiederbelebung den Abbruch trotzdem nicht allein
   * herbeiführen. Die Läufe 108–110 sind der Beleg, dass genau diese
   * Gleichheit drei Nächte in Folge den Lauf gekostet hat.
   */
  if (r.data.WIEDERBELEBUNGEN_JE_LAUF >= r.data.ABBRUCH_NACH_FEHLERN) {
    throw new Error(
      `WIEDERBELEBUNGEN_JE_LAUF (${r.data.WIEDERBELEBUNGEN_JE_LAUF}) muss unter ` +
      `ABBRUCH_NACH_FEHLERN (${r.data.ABBRUCH_NACH_FEHLERN}) liegen — sonst kann eine ` +
      'volle Wiederbelebungsrunde die FoodNotify-Spur allein abbrechen (Läufe 108–110)')
  }
  /*
   * Die Notbremse der Betriebsberichte folgt ungesetzt dem Tagesbudget — die
   * Nacht soll nur vom Tagesbudget begrenzt sein (E8). Eine feste Zahl hier
   * wäre die 4.000 von vorher, nur versteckt.
   */
  /*
   * Die TPAPI-Schlüssel: geprüft und geparst, der Rohtext fällt heraus
   * (Begründung bei LINA_API_SCHLUESSEL oben).
   */
  const { LINA_API_SCHLUESSEL, FN_API_TOKENS, ...rest } = r.data
  return {
    ...rest,
    BETRIEBSBERICHT_JE_LAUF: r.data.BETRIEBSBERICHT_JE_LAUF ?? r.data.TAGESBUDGET,
    TPAPI_SCHLUESSEL: tpapiSchluesselParsen(LINA_API_SCHLUESSEL),
    FN_API_TOKEN: fnApiTokensParsen(FN_API_TOKENS),
  }
}

/**
 * Der Host des Token-Wegs (Begründung bei FN_TOKEN_BASE_URL) — ZUR AUFRUFZEIT
 * gerechnet, nicht beim Laden. Drei Tests stellen `config.FN_BASE_URL` zur
 * Laufzeit auf eine Attrappe um (fehler404, rezepte_probe, fn_probe); ein
 * beim Laden festgelegter Token-Host blieb dabei auf dem echten api3 stehen,
 * und der Token-Weg schickte echte Tokens an das echte FoodNotify (so am
 * 19.11.2026 beim Bau von 0160 passiert, docs/fehlerkatalog.md). Abgeleitet
 * folgt er jeder Umstellung der Sitzungsbasis.
 */
export function fnTokenBasis(c: Pick<Config, 'FN_BASE_URL' | 'FN_TOKEN_BASE_URL'> = config): string {
  const gesetzt = c.FN_TOKEN_BASE_URL
  if (gesetzt && gesetzt.trim()) return gesetzt.trim().replace(/\/+$/, '')
  return c.FN_BASE_URL.replace(/\/+$/, '') === 'https://my.foodnotify.com' ? 'https://api3.foodnotify.com' : c.FN_BASE_URL
}

/**
 * `FN_API_TOKENS` → `{ marke: Token }`. Wirft beim Start, nie später.
 *
 * Wie bei `tpapiSchluesselParsen`: KEINE MELDUNG ENTHÄLT EINEN WERT, auch
 * nicht die von `JSON.parse`. Eine unbekannte Marke ist ein Fehler — ein
 * vertippter Name (`wilma-wunder`) hieße sonst still „kein Token".
 */
export function fnApiTokensParsen(roh: string | undefined): Record<string, string> {
  if (roh === undefined || roh.trim() === '') return {}
  let daten: unknown
  try {
    daten = JSON.parse(roh)
  } catch {
    throw new Error('FN_API_TOKENS ist kein gültiges JSON — erwartet ein Objekt '
      + '{ "<marke>": "<Token>" }, einzeilig in einfachen Anführungszeichen. '
      + '(Der Wert wird bewusst nicht ausgegeben.)')
  }
  if (daten === null || typeof daten !== 'object' || Array.isArray(daten)) {
    throw new Error('FN_API_TOKENS ist JSON, aber kein Objekt — erwartet '
      + '{ "<marke>": "<Token>" }. (Der Wert wird bewusst nicht ausgegeben.)')
  }
  const bekannt: string[] = FN_MARKEN.map(m => m.schluessel)
  const aus: Record<string, string> = {}
  for (const [i, [marke, wert]] of Object.entries(daten as Record<string, unknown>).entries()) {
    if (!bekannt.includes(marke)) {
      throw new Error(`FN_API_TOKENS, Eintrag ${i + 1}: unbekannte Marke — erlaubt sind `
        + `${bekannt.join(', ')}. Vertauschte Reihenfolge? Erwartet { "<marke>": "<Token>" }.`)
    }
    if (typeof wert !== 'string' || wert.trim() === '') {
      throw new Error(`FN_API_TOKENS, Eintrag ${i + 1} (${marke}): der Wert ist leer oder kein Text.`)
    }
    if (wert !== wert.trim()) {
      throw new Error(`FN_API_TOKENS, Eintrag ${i + 1} (${marke}): der Wert hat Leerraum am Rand.`)
    }
    if (/^bearer\s/i.test(wert)) {
      throw new Error(`FN_API_TOKENS, Eintrag ${i + 1} (${marke}): nur das Token, ohne das Wort „Bearer".`)
    }
    aus[marke] = wert
  }
  return aus
}

/**
 * `LINA_API_SCHLUESSEL` → `{ encId: Schlüssel }`. Wirft beim Start, nie später.
 *
 * KEINE MELDUNG ENTHÄLT EINEN WERT. Auch nicht die von `JSON.parse`: Bun
 * zitiert dort das Zeichen, an dem es scheitert, samt Umgebung — bei einem
 * abgeschnittenen Wert wäre das ein Stück Schlüssel im Startprotokoll von
 * Dokploy. Genannt wird deshalb nur, WAS nicht stimmt, und bei einer
 * fehlerhaften `encId` die laufende Nummer des Eintrags (die `encId` selbst
 * ist kein Geheimnis, aber ein vertauschtes Paar hätte dort den Schlüssel).
 *
 * Die `encId` muss 40 Hexzeichen klein sein — genau die Form von
 * `core.betrieb.enc_id` und dem Laden-Hash, den `tpapi_schluessel.ts`
 * ausliest. Großbuchstaben würden keinen Betrieb treffen, und das fiele erst
 * in `sync.tpapi_zugang` als „enc_id ohne Betrieb" auf; hier fällt es beim
 * Start auf. Der Wert muss ein nicht leerer Text ohne Leerraum am Rand sein:
 * ein Leerzeichen aus dem Kopieren lehnt LINA mit 401 ab, und das sähe dann
 * aus wie ein gesperrter Schlüssel.
 */
export function tpapiSchluesselParsen(roh: string | undefined): Record<string, string> {
  if (roh === undefined || roh.trim() === '') return {}
  let daten: unknown
  try {
    daten = JSON.parse(roh)
  } catch {
    throw new Error('LINA_API_SCHLUESSEL ist kein gültiges JSON — erwartet ein Objekt '
      + '{ "<encId>": "<Schlüssel>" }, einzeilig in einfachen Anführungszeichen. '
      + '(Der Wert wird bewusst nicht ausgegeben.)')
  }
  if (daten === null || typeof daten !== 'object' || Array.isArray(daten)) {
    throw new Error('LINA_API_SCHLUESSEL ist JSON, aber kein Objekt — erwartet '
      + '{ "<encId>": "<Schlüssel>" }. (Der Wert wird bewusst nicht ausgegeben.)')
  }
  const aus: Record<string, string> = {}
  for (const [i, [encId, wert]] of Object.entries(daten as Record<string, unknown>).entries()) {
    if (!/^[0-9a-f]{40}$/.test(encId)) {
      throw new Error(`LINA_API_SCHLUESSEL, Eintrag ${i + 1}: der Schlüssel des Eintrags ist keine `
        + 'encId (40 Hexzeichen, klein). Vertauschte Reihenfolge? Erwartet { "<encId>": "<Schlüssel>" }.')
    }
    if (typeof wert !== 'string' || wert.trim() === '') {
      throw new Error(`LINA_API_SCHLUESSEL, Eintrag ${i + 1} (${encId}): der Wert ist leer oder kein Text.`)
    }
    if (wert !== wert.trim()) {
      throw new Error(`LINA_API_SCHLUESSEL, Eintrag ${i + 1} (${encId}): der Wert hat Leerraum am Rand.`)
    }
    aus[encId] = wert
  }
  return aus
}

/**
 * Die vier Marken, für die es Zugangsdaten geben kann. `schluessel` muss
 * `core.marke.schluessel` entsprechen — der Wert wandert als Mandant in
 * `sync.warteschlange.marke_key` und zurück.
 */
const FN_MARKEN = [
  { schluessel: 'aposto',            env: 'APOSTO' },
  { schluessel: 'enchilada',         env: 'ENCHILADA' },
  { schluessel: 'deutsche_konzepte', env: 'DEUTSCHE_KONZEPTE' },
  { schluessel: 'wilma_wunder',      env: 'WILMA_WUNDER' },
] as const

export type FnZugang = { schluessel: string; user: string; password: string }

/**
 * Die Marken, für die Zugangsdaten vorliegen. Marken ohne Eintrag werden
 * beim Einreihen übersprungen — sichtbar geloggt, nicht still.
 */
/**
 * Die tatsächlich geltenden FoodNotify-Grenzen.
 *
 * Eine Stelle, an der der Rückfall auf die LINA-Werte steht — sonst
 * driften Client, Startprotokoll und Prüfung auseinander, und jede Seite
 * behauptet ein anderes Tempo.
 */
export function fnGrenzen(c: Config = config) {
  return {
    taktMin: c.FN_TAKT_MIN_MS ?? c.TAKT_MIN_MS,
    taktMax: c.FN_TAKT_MAX_MS ?? c.TAKT_MAX_MS,
    tagesbudget: c.FN_TAGESBUDGET ?? c.TAGESBUDGET,
    /** Sind eigene Werte gesetzt, oder gelten LINAs? */
    eigen: c.FN_TAKT_MIN_MS !== undefined || c.FN_TAKT_MAX_MS !== undefined
        || c.FN_TAGESBUDGET !== undefined,
  }
}

/** POS_ARTIKEL_MARKEN zerlegen: kommagetrennt, ohne Leerraum, ohne Doppelte. */
function posArtikelMarkenLesen(wert: string): string[] {
  return [...new Set(wert.split(',').map(s => s.trim()).filter(Boolean))]
}

/**
 * Die Marken, für die `fn:pos_artikel` eingereiht wird (0155). Nur Marken mit
 * Zugangsdaten werden tatsächlich gefragt — das entscheidet der Einreihweg.
 */
export function posArtikelMarken(c: Pick<Config, 'POS_ARTIKEL_MARKEN'> = config): string[] {
  return posArtikelMarkenLesen(c.POS_ARTIKEL_MARKEN)
}

/**
 * Die Marken, für die `fn:warenstamm` eingereiht wird (0157). Dieselbe
 * Zerlegung wie POS_ARTIKEL_MARKEN; nur Marken mit Zugangsdaten werden
 * tatsächlich gefragt — das entscheidet der Einreihweg.
 */
export function warenstammMarken(c: Pick<Config, 'WARENSTAMM_MARKEN'> = config): string[] {
  return posArtikelMarkenLesen(c.WARENSTAMM_MARKEN)
}

export function fnZugaenge(c: Config = config): FnZugang[] {
  return FN_MARKEN.flatMap(m => {
    const user = c[`FN_${m.env}_USER` as keyof Config] as string | undefined
    const password = c[`FN_${m.env}_PASSWORD` as keyof Config] as string | undefined
    return user && password ? [{ schluessel: m.schluessel, user, password }] : []
  })
}

export type Config = Omit<z.infer<typeof Schema>, 'LINA_API_SCHLUESSEL' | 'FN_API_TOKENS'> & {
  /** marke → FoodNotify-Scope-Token, leer wenn keins hinterlegt. Nie loggen. */
  FN_API_TOKEN: Record<string, string>
  BETRIEBSBERICHT_JE_LAUF: number
  /** encId → TPAPI-Schlüssel, leer wenn nicht eingerichtet. Nie loggen. */
  TPAPI_SCHLUESSEL: Record<string, string>
}
export const config: Config = laden()

/** Nie das Passwort loggen — diese Sicht ist die einzige, die ausgegeben wird. */
export function konfigZumLoggen(c: Config = config) {
  return {
    baseUrl: c.LINA_BASE_URL,
    user: c.LINA_USER,
    /**
     * Die LÄNGE, nie der Wert. Sieht nach Kleinigkeit aus, hat aber am
     * 25.07.2026 drei Fehlanmeldungen gekostet: `.env` enthielt ein Passwort
     * mit `$` und `#`, unquotiert. Bun expandiert `$name` (auch in einfachen
     * Anführungszeichen!) und behandelt `#` als Kommentaranfang — aus 25
     * Zeichen wurden stillschweigend 9, und LINA meldete völlig zu Recht
     * „Benutzername oder Passwort ist falsch!".
     *
     * Eine gemeldete Länge, die nicht zum tatsächlichen Passwort passt, zeigt
     * das sofort. Richtig in der `.env`: in Anführungszeichen UND `$` als `\$`
     * maskieren — quotieren allein reicht bei Bun nicht.
     */
    passwortLaenge: c.LINA_PASSWORD.length,
    system: c.LINA_SYSTEM,
    // „lina"-Präfix, seit Takt und Budget je Anbieter gelten: ohne den
    // Zusatz läse man die Zahl als Tempo des ganzen Importers.
    linaTakt: `${c.TAKT_MIN_MS}–${c.TAKT_MAX_MS} ms`,
    linaTagesbudget: c.TAGESBUDGET,
    fnTakt: `${fnGrenzen(c).taktMin}–${fnGrenzen(c).taktMax} ms`
      + (fnGrenzen(c).eigen ? '' : ' (von LINA geerbt)'),
    fnTagesbudget: fnGrenzen(c).tagesbudget,
    fenster: c.FENSTER_VON_STUNDE === 0 && c.FENSTER_BIS_STUNDE === 24
      ? 'durchgehend'
      : `${c.FENSTER_VON_STUNDE}–${c.FENSTER_BIS_STUNDE} Uhr`,
    hashverfahren: c.LINA_PASSWORD_HASH,
    maxVersuche: c.MAX_VERSUCHE,
    // Nur ob, nie die URL: sie ist der Schluessel zum Channel.
    statusWebhook: c.STATUS_WEBHOOK_URL ? 'gesetzt' : 'nicht gesetzt',
    speicherPfad: c.SPEICHER_PFAD,
    fortschritt: c.FORTSCHRITT_ALLE === 0
      ? 'aus'
      : c.FORTSCHRITT_ALLE === 1 ? 'jeder Posten' : `jeder ${c.FORTSCHRITT_ALLE}. Posten`,
    /**
     * Je konfigurierter FoodNotify-Marke Benutzer und Passwortlänge — die
     * LÄNGE aus demselben Grund wie bei LINA oben: eine falsche Zahl zeigt
     * sofort, dass Bun das Passwort beim Einlesen der `.env` verstümmelt hat
     * (`$` expandiert, `#` beginnt Kommentar).
     */
    foodnotify: fnZugaenge(c).length === 0
      ? 'keine Marke konfiguriert'
      : fnZugaenge(c).map(z => `${z.schluessel}: ${z.user} (Passwortlänge ${z.password.length})`),
    /**
     * Die LÄNGE, nie der Wert — dieselbe Begründung wie beim LINA-Passwort
     * weiter oben. Ein Bearer-Token ist derselben Falle ausgesetzt: steht es
     * unquotiert in der `.env` und enthält ein `$` oder `#`, kürzt Bun es
     * still, und Bounti antwortet völlig zu Recht mit 403 INVALID_API_KEY.
     * Eine gemeldete Länge, die nicht zum hinterlegten Token passt, zeigt
     * das sofort.
     */
    bounti: c.BOUNTI_API_TOKEN
      ? `konfiguriert (Tokenlänge ${c.BOUNTI_API_TOKEN.length})`
      : 'kein Token',
    /**
     * Die ANZAHL, nie ein Wert und nie eine encId-Liste. Eine Zahl, die nicht
     * zur Zahl in Dokploy passt (41 am 09.11.2026), zeigt einen beim
     * Einfügen abgeschnittenen JSON-Text sofort.
     */
    tpapi: Object.keys(c.TPAPI_SCHLUESSEL).length > 0
      ? `${Object.keys(c.TPAPI_SCHLUESSEL).length} Schluessel`
      : 'nicht konfiguriert',
    /** Nur die Marken mit hinterlegtem Token, nie ein Wert. */
    fnApiTokens: Object.keys(c.FN_API_TOKEN).length > 0
      ? `${Object.keys(c.FN_API_TOKEN).sort().join(', ')} (gegen ${fnTokenBasis(c)})`
      : 'keine hinterlegt — Rezepte, Kassenartikel und Warenstamm laufen über die Sitzung',
  }
}
