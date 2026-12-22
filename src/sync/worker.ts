/**
 * Der Worker: eine Schlange, ein Tempo JE ANBIETER, kein Unterschied zwischen
 * laufendem Sync und Backfill.
 *
 * Seit Migration 0082 laufen zwei Schleifen nebeneinander — eine für LINA
 * (Posten ohne `marke_key`, inklusive der `la:*`-Ladenakte), eine für
 * FoodNotify. Der Grund steht ausführlich bei `schleife()` weiter unten; kurz:
 * jeder LINA-Abruf zahlt 4–6 s Taktpause ADDITIV zur Antwortzeit, und in genau
 * diesen Pausen stand FoodNotify still, obwohl es seit dem 02.08.2026 eigenen
 * Takt und eigenes Budget hat. Gemessen an Lauf 95 (18.08.2026): 12 h 17 statt
 * der 10 h 10, die LINA allein braucht.
 *
 * **Das ist keine Lockerung der Drosselung.** Je Anbieter bleibt es bei genau
 * einer Client-Instanz mit genau einem Aufrufer; jedes Anbietersystem sieht
 * denselben Mindestabstand wie vorher. Was sich ändert, ist nur, wer während
 * der Pause des anderen arbeiten darf.
 *
 * Jede Schleife läuft, bis eines davon eintritt:
 *   * Ihre Schlange ist leer.
 *   * Das Arbeitsfenster endet (eine Einstellung für den ganzen Lauf).
 *   * Ihr Tagesbudget ist aufgebraucht.
 *   * Zu viele Fehler in Folge — je Anbieter gezählt.
 *   * Der Zugang ist gesperrt oder ein Signal kam — das beendet beide.
 *
 * Jeder Posten wird einzeln quittiert. Ein Absturz mitten im Lauf kostet
 * höchstens den einen Posten; alles andere steht in der Datenbank.
 */
import pg from 'pg'
import { query, eine, pool } from '../db/pool'
import { config, fnGrenzen } from '../config'
import { log } from '../lib/log'
import { LinaClient, strukturPruefen } from '../lina/client'
import { endpunkt } from '../lina/endpunkte'
import { istBetriebsbericht } from '../lina/betriebsberichte'
import { FnClient, type FnZugangInfo } from '../foodnotify/client'
import { fnEndpunkt, alsNichtGefundenVerbuchen } from '../foodnotify/endpunkte'
import { fnLaden, rezeptNichtGefunden } from '../foodnotify/laden'
import { erpFehltAufheben, erpFehltVerbuchen, istErpFehlt } from '../foodnotify/erp_fehlt'
import { inventurSammelaufrufReparieren, inventurSperreAufheben } from '../foodnotify/inventur_zugriff'
import { istWarenstammDefekt, warenstammDefektAufheben, warenstammDefektVerbuchen } from '../foodnotify/warenstamm_defekt'
import { laden, rohNachLadefehlerSichern } from './laden'
import { LA_KEINE_DATEN } from '../ladenakte/laden'
import { ParseFehler } from '../ladenakte/html'
import { alsIsoDatum, kalendertagInGeschaeftszeitzone, minuteDesTagesInGeschaeftszeitzone, tagDanach } from '../lib/time'

const schlaf = (ms: number) => new Promise(r => setTimeout(r, ms))

/**
 * Die beiden Importphasen eines Laufs (0116). Phase B, die Ableitungen, ist
 * keine Worker-Phase — sie läuft in src/sync.ts zwischen den beiden.
 */
type Phase = 'tagesgeschaeft' | 'nachladen'

/**
 * Ist das Nachladen (Phase C) vorbei? Ja ab dem ersten Erreichen der Uhrzeit
 * `bis` ("HH:MM", Ortszeit) nach `beginn` — um 08:20 begonnen und `bis`
 * 03:30 heisst 03:30 am Folgetag. Rein, damit es ohne Uhr testbar ist.
 * Begründung an `NACHLADEN_BIS` in config.ts.
 */
export function nachladenVorbei(jetzt: Date, beginn: Date, bis: string): boolean {
  const [h, m] = bis.split(':').map(Number)
  const bisMinute = h! * 60 + m!
  const beginnTag = kalendertagInGeschaeftszeitzone(beginn)
  const endeTag = minuteDesTagesInGeschaeftszeitzone(beginn) < bisMinute
    ? beginnTag : tagDanach(beginnTag)
  const jetztTag = kalendertagInGeschaeftszeitzone(jetzt)
  if (jetztTag !== endeTag) return jetztTag > endeTag
  return minuteDesTagesInGeschaeftszeitzone(jetzt) >= bisMinute
}

/** Exponentiell mit Jitter — nie im festen Takt nachfassen. */
function wiedervorlage(versuche: number): string {
  const basisMin = Math.min(6 * 60, 5 * 2 ** (versuche - 1))
  const jitter = 0.5 + Math.random()
  return `${Math.round(basisMin * jitter)} minutes`
}

/**
 * `sync.fortschritt` fortschreiben — je Endpunkt und Betrieb.
 *
 * DIE TABELLE HATTE VIER LESER UND KEINEN SCHREIBER. Sie steht seit Migration
 * `0005` da; am 14.08.2026 in Produktion nachgezaehlt: **0 Zeilen**. Gelesen
 * wird sie von `src/health.ts` (`pausierteKombinationen`), `mart.sync_status`
 * und zwei Sichten aus `0019`/`0039`. Der Gesundheitsbericht meldete daraus
 * strukturbedingt fuer immer „null pausierte Endpunkte" — die gefaehrlichste
 * Sorte Pruefung, weil sie nie ausschlaegt und deshalb nie hinterfragt wird.
 *
 * WARUM FUELLEN UND NICHT ENTFERNEN (Plan 3.4 liess beides offen): drei der
 * vier Spalten beantworten Fragen, die tatsaechlich jemand stellt — wo steht
 * welcher Endpunkt, welcher Betrieb haengt seit wann. Nur `pausiert_bis`
 * hatte keine Entsprechung mehr, weil die Selbstdrosselung inzwischen als
 * `faellig_ab` am POSTEN sitzt und nicht als Pause an der Kombination.
 * Deshalb steht hier genau das drin: die Wiedervorlage, die der Worker gerade
 * gesetzt hat.
 *
 * WIRFT NIE. Der Fortschritt ist eine Beobachtung ueber die Arbeit, nicht die
 * Arbeit. Ein Fehler beim Notieren darf den Posten nicht mitnehmen, der
 * gerade sauber geladen wurde.
 */
async function standSchreiben(
  endpunkt: string,
  betriebEncId: string | null,
  zeitraumBis: string | null,
  erfolg: boolean,
  wiedervorlageIn: string | null,
): Promise<void> {
  await query(
    `INSERT INTO sync.fortschritt
       (endpunkt, betrieb_enc_id, letzter_zeitraum, letzter_erfolg_am,
        fehler_in_folge, pausiert_bis)
     VALUES ($1, coalesce($2, ''), CASE WHEN $4 THEN $3::date END,
             CASE WHEN $4 THEN now() END,
             CASE WHEN $4 THEN 0 ELSE 1 END,
             CASE WHEN $5::text IS NULL THEN NULL ELSE now() + $5::interval END)
     ON CONFLICT (endpunkt, betrieb_enc_id) DO UPDATE
        -- greatest() ignoriert NULL: der Historienlauf arbeitet rueckwaerts
        -- und darf den erreichten Stand nicht zurueckdrehen.
        SET letzter_zeitraum  = greatest(excluded.letzter_zeitraum,
                                         fortschritt.letzter_zeitraum),
            letzter_erfolg_am = coalesce(excluded.letzter_erfolg_am,
                                         fortschritt.letzter_erfolg_am),
            fehler_in_folge   = CASE WHEN $4 THEN 0
                                     ELSE fortschritt.fehler_in_folge + 1 END,
            pausiert_bis      = excluded.pausiert_bis`,
    [endpunkt, betriebEncId, zeitraumBis, erfolg, wiedervorlageIn],
  ).catch(e => log.warn('fortschritt nicht fortgeschrieben — der Posten bleibt davon unberuehrt',
                        { endpunkt, fehler: String(e).slice(0, 200) }))
}

/**
 * Schlüssel der Advisory-Sperre. Frei gewählt, muss nur stabil sein.
 * (`sync.worker` als Zahl gelesen — irgendein fester Wert tut es.)
 */
const SPERRE = 8_142_026

/**
 * Genau ein Worker gleichzeitig, prozessübergreifend.
 *
 * Ohne diese Sperre ist die Drosselung wirkungslos, sobald die Schlange länger
 * ist als ein Lauf: Dokploy startet `bun run sync` **täglich um 05:05** (bis
 * zum 25.08.2026 stand hier „stündlich" — nachgemessen falsch, siehe
 * `docs/fehlerkatalog.md`), ein Lauf dauert aber zehn Stunden. Ohne Sperre
 * würden sich Läufe stapeln, sobald jemand einen zweiten von Hand auslöst —
 * am 14.08.2026 gab es genau das (00:14 und 09:26).
 *
 * Das Argument wird durch den täglichen Takt nicht schwächer, sondern
 * enger: es schützt nicht mehr gegen 24 automatische Läufe, sondern gegen
 * den einen von Hand ausgelösten, der mitten in einen laufenden fällt. `FOR UPDATE SKIP LOCKED` in der Warteschlange verhindert nur, dass
 * zwei denselben Posten greifen; parallel arbeiten dürften sie trotzdem, und
 * das Tagesbudget zählt jeder Prozess für sich im Speicher. Zehn Worker wären
 * zehnfaches Tempo und zehnfaches Budget.
 *
 * **Dieses Argument gilt PROZESSÜBERGREIFEND und nicht gegen die zwei
 * Schleifen seit 0082.** Zehn Prozesse sind zehn Client-Instanzen mit zehn
 * eigenen `letzterRequest`-Feldern und zehn Budgetzählern, die alle denselben
 * Datenbankstand laden. Die zwei Schleifen teilen sich einen Prozess, diese
 * eine Sperre und je Anbieter genau eine Instanz — die Drosselung hängt an
 * der Instanz, nicht an der Schleife. Die Grenze verläuft also nicht bei
 * „eine Schleife", sondern bei „ein Aufrufer je Client".
 *
 * Vor dem 25.07.2026 hat das Arbeitsfenster diesen Fall zufällig gedeckelt.
 * Seit es entfallen ist, braucht es die Sperre explizit.
 *
 * `pg_try_advisory_lock` ist an die Verbindung gebunden, nicht an eine
 * Transaktion — die Verbindung muss also den ganzen Lauf über offen bleiben.
 * Sie fällt beim Verbindungsende von selbst weg, ein Absturz blockiert nichts.
 *
 * **Bewusst eine eigene Verbindung statt einer aus `pool`.** `pool.end()` am
 * Ende des Laufs wartet auf alle ausgecheckten Verbindungen — eine dauerhaft
 * gehaltene aus dem Pool lässt jeden Lauf am Ende hängen. Genau das ist beim
 * ersten Versuch passiert (60 s Timeout im Ende-zu-Ende-Test, 25.07.2026).
 */
export async function sperreHolen(): Promise<{ frei: boolean; freigeben: () => Promise<void> }> {
  const verbindung = new pg.Client({ connectionString: config.DATABASE_URL })
  /**
   * Auch diese Verbindung kann wegbrechen — und ein `pg.Client` ohne
   * Fehler-Zuhörer reißt in Node den ganzen Prozess mit. Beim Ausfalltest am
   * 26.07.2026 war das der letzte verbliebene Stacktrace.
   *
   * Bricht sie weg, ist die Sperre weg: Postgres gibt Advisory-Sperren beim
   * Verbindungsende frei. Ein paralleler Lauf wäre damit möglich, ist aber
   * unwahrscheinlich (es läuft nur ein Lauf am Tag) und deutlich harmloser
   * als ein Absturz mitten im Schreiben. Deshalb Warnung statt Abbruch.
   */
  verbindung.on('error', (e) => {
    log.warn('Verbindung der Laufsperre weggebrochen — die Sperre gilt nicht mehr',
      { fehler: String(e?.message ?? e).slice(0, 200) })
  })
  await verbindung.connect()
  try {
    const r = await verbindung.query('SELECT pg_try_advisory_lock($1) AS ok', [SPERRE])
    if (r.rows[0]?.ok !== true) {
      await verbindung.end()
      return { frei: false, freigeben: async () => {} }
    }
    // Kein explizites Unlock nötig: das Verbindungsende gibt die Sperre frei.
    return { frei: true, freigeben: () => verbindung.end() }
  } catch (e) {
    await verbindung.end().catch(() => {})
    throw e
  }
}

/**
 * Einen Start, der NICHT arbeitet, in sync.lauf festhalten — sofort beendet,
 * null Aufgaben, mit Notiz.
 *
 * Warum das eine Datenbankzeile sein muss und keine Logzeile: am 14.08.2026
 * fuellte der 05:00-Start die Warteschlange, uebersprang den Import (Lauf 90
 * hielt die Sperre bis zu seinem Abbruch um 08:00) und lief 15 Minuten
 * Nachlaeufe. In Dokploy sah das aus wie ein flotter, erfolgreicher Sync —
 * und genau so wurde es gelesen. Die einzige Spur war die Logzeile darueber.
 * Zum dritten Mal dieselbe Signatur (02.08., 12.08.): ein "nichts zu tun",
 * das nur im Log steht, sieht aus wie Erfolg. AGENTS.md Regel 10.
 *
 * Wer "letzter echter Lauf" meint, klammert beide Zustaende aus — so wie
 * src/status.ts (Drei-Laeufe-Fenster) und src/health.ts (veraltet-Messung).
 * mart.sync_status und mart.import_lauf zeigen sie absichtlich.
 */
async function startOhneArbeitFesthalten(
  ausloeser: 'zeitplan' | 'manuell' | 'backfill',
  status: 'uebersprungen' | 'gesperrt', notiz: string,
): Promise<void> {
  await query(
    `INSERT INTO sync.lauf (ausloeser, status, beendet_am, notiz)
     VALUES ($1, $2, now(), $3)`,
    [ausloeser, status, notiz])
}

/**
 * Vorgaenger schliessen, deren Prozess ohne Abschluss verschwand.
 *
 * Am 14.09.2026 um 21:58 loeste ein Push auf main den Deploy aus. Der
 * Containerwechsel beendete den per `docker exec` gestarteten Sync (Lauf 125)
 * OHNE Signal — das Signal-Handling weiter unten (25.07.2026) kam nie dran.
 * Die Laufsperre haengt an der Verbindung und war beim naechsten Start frei;
 * die Zeile in sync.lauf blieb auf 'laeuft' mit null Zaehlern, ein Posten
 * hing bis zur Stundengrenze auf in_arbeit_seit, und mart.sync_status zeigte
 * einen Lauf, der arbeitet. Dieselbe Signatur wie am 25.07., nur ohne den
 * Weg, den das Signal-Handling damals geoeffnet hat.
 *
 * Wer hier steht, HAELT die Sperre. Ein Lauf im Zustand 'laeuft' kann also
 * keinen lebenden Prozess mehr haben — sein Prozess ist weg. Also wird er
 * geschlossen, mit den Zaehlern aus sync.aufgabe (dieselbe Rechnung wie in
 * laufFortschreiben: gesamt = ok + keine_daten + fehler, ok = nur ok) und
 * dem Ende seiner letzten Aufgabe als beendet_am. Reservierte Posten werden
 * freigegeben — sonst warten sie die Stundengrenze ab, obwohl niemand mehr
 * an ihnen arbeitet.
 *
 * Nicht in workerLaufIntern, sondern davor: der neue Lauf soll seine eigene
 * Zeile erst anlegen, wenn die alte geschlossen ist — sonst zeigt
 * mart.sync_status fuer einen Moment zwei laufende.
 */
export async function verwaisteLaeufeSchliessen(): Promise<number> {
  const geschlossen = await query<{ lauf_id: string }>(
    `UPDATE sync.lauf l
        SET status = 'abgebrochen',
            beendet_am = coalesce((SELECT max(a.beendet_am) FROM sync.aufgabe a WHERE a.lauf_id = l.lauf_id), now()),
            aufgaben_gesamt = (SELECT count(*) FROM sync.aufgabe a WHERE a.lauf_id = l.lauf_id AND a.status IN ('ok','keine_daten','fehler')),
            aufgaben_ok = (SELECT count(*) FROM sync.aufgabe a WHERE a.lauf_id = l.lauf_id AND a.status = 'ok'),
            aufgaben_fehler = (SELECT count(*) FROM sync.aufgabe a WHERE a.lauf_id = l.lauf_id AND a.status = 'fehler'),
            aufgaben_uebersprungen = (SELECT count(*) FROM sync.aufgabe a WHERE a.lauf_id = l.lauf_id AND a.status = 'uebersprungen'),
            notiz = concat_ws(' — ', l.notiz,
                      'Prozess ohne Abschluss beendet (Sperre beim naechsten Start frei; Containerwechsel?), geschlossen am '
                      || to_char(now(), 'DD.MM.YYYY HH24:MI'))
      WHERE l.status = 'laeuft'
      RETURNING l.lauf_id`)
  if (geschlossen.length === 0) return 0
  const frei = await query<{ posten_id: string }>(
    `UPDATE sync.warteschlange SET in_arbeit_seit = NULL
      WHERE in_arbeit_seit IS NOT NULL AND erledigt_am IS NULL
      RETURNING posten_id`)
  log.warn('verwaiste Laeufe geschlossen', {
    laeufe: geschlossen.map(g => g.lauf_id), posten_freigegeben: frei.length,
  })
  return geschlossen.length
}

export type LaufErgebnis = {
  laufId: string | null
  ok: number
  keineDaten: number
  fehler: number
  uebersprungen: number
  status: 'ok' | 'teilweise' | 'fehlgeschlagen' | 'abgebrochen' | 'lauf_uebersprungen' | 'gesperrt'
  /** Phase C (0116): bearbeitete Nachlade-Posten und was danach noch offen ist. */
  nachladen?: { posten: number; offen: number }
}

/**
 * Die Phasen eines Laufs, von außen gesehen (Entscheidung 23.09.2026,
 * Migration `0116`).
 *
 * „Erst Tagesgeschäft, dann nachladen": `src/sync.ts` ruft
 *
 *   workerOeffnen()      Sperre, Lauf anlegen, Clients anmelden-bereit
 *   .tagesgeschaeft()    Phase A: beide Spuren, LINA nur `nachladen = false`
 *     … Phase B (die Ableitungen) läuft in sync.ts, NICHT hier …
 *   .ableitungenFertig() stempelt `sync.lauf.ableitungen_bis`
 *   .nachladen()         Phase C: nur die LINA-Spur, alles Fällige
 *   .abschliessen()      Status, Notiz, Sperre frei
 *
 * WARUM EINE SITZUNG UND NICHT ZWEI AUFRUFE VON `workerLauf()`. Zwei Aufrufe
 * wären zwei LINA-Clients — also eine zweite ANMELDUNG je Nacht, gegen einen
 * Zugang, den wir nicht besitzen (harte Regeln 3 und 7), und zwei
 * `letzterRequest`-Felder, also für einen Augenblick doppeltes Tempo. Und die
 * Laufsperre fiele zwischen A und C: ein Handstart mitten in Phase B bekäme
 * sie und arbeitete neben Phase C. Die Sitzung hält EINEN Client und EINE
 * Sperre über alle drei Phasen.
 *
 * Wirft eine Phase, hat die Sitzung den Lauf vorher selbst geschlossen
 * (`fehlgeschlagen`) und die Sperre freigegeben — der Aufrufer muss nur
 * weiterwerfen.
 */
export type PhasenErgebnis = {
  /** Bearbeitete Posten dieser Phase (ok + keine_daten + Fehler), beide Spuren. */
  posten: number
  /**
   * Konzern-Posten (nicht `getReport:%`), die in dieser Phase `ok` geladen
   * wurden. Nach Phase C entscheidet diese Zahl, ob die Sichten auf
   * `core.umsatzbericht_tag`/`core.artikelverkauf_tag` noch einmal
   * aufgefrischt werden — Betriebsberichte speisen keine materialisierte
   * Sicht (gemessen über pg_depend, 23.09.2026, docs/importer.md).
   */
  konzernOk: number
  /** Die LINA-Spur ist in dieser Phase abgebrochen (Signal, Sperre, Fehlerserie). */
  abgebrochen: boolean
}

export interface WorkerSitzung {
  laufId: string | null
  /** Gesetzt, wenn gar nicht gearbeitet wird (Zugang gesperrt, Lauf belegt). */
  ohneArbeit: LaufErgebnis | null
  tagesgeschaeft(): Promise<PhasenErgebnis>
  ableitungenFertig(): Promise<void>
  nachladen(): Promise<PhasenErgebnis>
  /**
   * `stummeQuellen` aus `zulaufPruefen()`; `fehler`, wenn zwischen den Phasen
   * etwas geworfen hat — dann `fehlgeschlagen`.
   */
  abschliessen(zusatz?: { stummeQuellen?: number; fehler?: unknown }): Promise<LaufErgebnis>
}

/**
 * Der ganze Lauf in einem Zug — Phase A, dann Phase C, OHNE die Ableitungen
 * dazwischen. Für die Tests und jeden Aufrufer, der nur die Schlange leeren
 * will; der Nachtlauf geht über `workerOeffnen()` (src/sync.ts).
 */
export async function workerLauf(
  ausloeser: 'zeitplan' | 'manuell' | 'backfill' = 'zeitplan',
): Promise<LaufErgebnis> {
  const s = await workerOeffnen(ausloeser)
  if (s.ohneArbeit) return s.ohneArbeit
  await s.tagesgeschaeft()
  await s.nachladen()
  return await s.abschliessen()
}

/** Eine Sitzung, die nichts tut — für Starts ohne Arbeit. */
function sitzungOhneArbeit(e: LaufErgebnis): WorkerSitzung {
  const leer: PhasenErgebnis = { posten: 0, konzernOk: 0, abgebrochen: false }
  return {
    laufId: null, ohneArbeit: e,
    tagesgeschaeft: async () => leer,
    ableitungenFertig: async () => {},
    nachladen: async () => leer,
    abschliessen: async () => e,
  }
}

export async function workerOeffnen(
  ausloeser: 'zeitplan' | 'manuell' | 'backfill' = 'zeitplan',
): Promise<WorkerSitzung> {
  /**
   * Ruht der Zugang, wird gar nicht erst angefangen.
   *
   * Diese Prüfung steht bewusst VOR der Laufsperre und vor allem vor jedem
   * Netzwerkkontakt: Der Sinn einer Sperre ist, LINA in Ruhe zu lassen. Ein
   * Lauf, der sich erst anmeldet und dann feststellt, dass er pausieren soll,
   * hätte die eine Anfrage schon geschickt, die er nicht schicken darf.
   *
   * Der Zustand liegt in der Datenbank, nicht im Prozess — sonst wäre er beim
   * nächsten Prozessstart wieder weg. Dieselbe Lektion wie beim Tagesbudget —
   * und bei einem TÄGLICHEN Takt wiegt sie schwerer, nicht leichter: was der
   * Prozess vergisst, ist einen ganzen Tag lang vergessen.
   */
  const ruht = await eine<{ art: string; pausiert_bis: Date; hinweis: string | null }>(
    `SELECT art, pausiert_bis, hinweis FROM sync.sperre_aktiv()`)
  if (ruht?.pausiert_bis) {
    log.error('zugang gesperrt — es wird kein Kontakt zu LINA aufgenommen', {
      art: ruht.art,
      pausiertBis: ruht.pausiert_bis,
      hinweis: ruht.hinweis,
      freigeben: "erst im Browser prüfen, dann SELECT sync.sperre_aufheben('name');",
    })
    await startOhneArbeitFesthalten(ausloeser, 'gesperrt',
      `zugang gesperrt (${ruht.art}) — pausiert bis ${ruht.pausiert_bis.toISOString()}`)
    return sitzungOhneArbeit(
      { laufId: null, ok: 0, keineDaten: 0, fehler: 0, uebersprungen: 0, status: 'gesperrt' })
  }

  const sperre = await sperreHolen()
  if (!sperre.frei) {
    // Kein Fehler, sondern der Normalfall bei einem Zeitplan und
    // einem noch laufenden Backfill. Exitcode bleibt 0.
    log.info('lauf übersprungen — es läuft bereits einer', { ausloeser })
    const blockierer = await eine<{ lauf_id: string }>(
      `SELECT lauf_id FROM sync.lauf WHERE status = 'laeuft'
        ORDER BY lauf_id DESC LIMIT 1`)
    await startOhneArbeitFesthalten(ausloeser, 'uebersprungen',
      blockierer
        ? `Lauf ${blockierer.lauf_id} läuft noch — dieser Start hat nichts importiert`
        : 'Laufsperre belegt, aber kein Lauf im Zustand laeuft — dieser Start hat nichts importiert')
    return sitzungOhneArbeit({ laufId: null, ok: 0, keineDaten: 0, fehler: 0, uebersprungen: 0,
             status: 'lauf_uebersprungen' })
  }
  /*
   * Die Sperre gibt ab hier die SITZUNG frei, am Ende von `abschliessen()` —
   * nicht mehr ein `finally` um den Lauf. Sie hält damit über Phase B hinweg:
   * ein Handstart während der Ableitungen findet sie belegt und hält das als
   * `uebersprungen` fest, statt neben Phase C zu arbeiten.
   *
   * Schlägt ein Freigeben fehl, ist die Sperre über das Verbindungsende
   * ohnehin weg — kein Grund, den Lauf als Fehler zu melden.
   */
  const freigeben = () => sperre.freigeben().catch(() => {})
  try {
    await verwaisteLaeufeSchliessen()
    return await sitzungOeffnen(ausloeser, freigeben)
  } catch (e) {
    await freigeben()
    throw e
  }
}

/** Signale, die im Container und auf der Konsole ein Ende bedeuten. */
const ENDESIGNALE = ['SIGINT', 'SIGTERM'] as const

/**
 * Wie lange nach dem Signal auf den sauberen Ausstieg gewartet wird, bevor der
 * Lauf notfalls von aussen geschlossen wird.
 *
 * Bewusst kurz: Docker schickt beim Stoppen SIGTERM und danach binnen zehn
 * Sekunden SIGKILL. Was bis dahin nicht geschrieben ist, ist verloren.
 */
const ABSCHLUSSFRIST_MS = 5_000

/**
 * LINA-Betriebs-IDs der geschlossenen Betriebe (`manual.betrieb_schliessung`,
 * abgegeben oder nicht) — für den Client, Migration `0168`. Als Text, weil
 * die Posten die ID als Text tragen (`parameter.linaBetriebId`).
 */
export async function geschlosseneLinaBetriebe(): Promise<Set<string>> {
  const zeilen = await query<{ id: string }>(
    `SELECT b.lina_betrieb_id::text AS id
       FROM manual.betrieb_schliessung s
       JOIN core.betrieb b USING (betrieb_key)
      WHERE b.lina_betrieb_id IS NOT NULL`)
  return new Set(zeilen.map(z => z.id))
}

async function sitzungOeffnen(
  ausloeser: 'zeitplan' | 'manuell' | 'backfill',
  sperreFreigeben: () => Promise<void>,
): Promise<WorkerSitzung> {
  const client = new LinaClient()
  // Das Tagesbudget gilt über Läufe hinweg, nicht je Prozess — sonst wäre es
  // beim Zeitplan wirkungslos. Begründung in client.ts.
  await client.budgetLaden()
  client.geschlosseneBetriebe = await geschlosseneLinaBetriebe()

  /**
   * Der zweite Quellclient: FoodNotify, ein Client für alle vier Mandanten.
   *
   * HIER STAND: „Eigener Takt (anderes Zielsystem), aber dasselbe Tagesbudget
   * aus derselben Zählung — der eine Worker bleibt die eine Bremse." Der Satz
   * kam am 04.08.2026 herein und beschrieb den Stand VOR dem 02.08.2026: seit
   * damals hat FoodNotify ein eigenes Tagesbudget (`fnGrenzen().tagesbudget`,
   * gezählt über `endpunkt LIKE 'fn:%'`). Ein Kommentar, der das Gegenteil
   * dessen behauptet, was der Code tut — zum dritten Mal in diesem Projekt,
   * und deshalb steht er hier durchgestrichen statt gelöscht.
   *
   * WAS HEUTE GILT: eigener Takt UND eigenes Budget, also zwei Bremsen. Seit
   * Migration 0082 auch zwei Schleifen. Die eine Bremse ist die INSTANZ: je
   * Anbieter genau ein Client, und der hat genau einen Aufrufer — `letzterRequest`,
   * `heuteVerbraucht` und `letzteWartezeitMs` haben damit je einen Schreiber.
   * Ein zweiter Aufrufer auf derselben Instanz wäre die eine Änderung, die
   * das Tempo tatsächlich erhöht (beide lesen dasselbe `letzterRequest`,
   * schlafen gleich lang und feuern gleichzeitig).
   */
  const fnClient = new FnClient()
  await fnClient.budgetLaden()
  /** marke_key → schluessel, für die Zugangswahl je Posten. Vier Zeilen. */
  const marken = new Map<number, string>(
    (await query<{ marke_key: number; schluessel: string }>(
      `SELECT marke_key, schluessel FROM core.marke`))
      .map(m => [Number(m.marke_key), m.schluessel]))

  const frei = await eine<{ n: number }>(`SELECT sync.haengende_posten_freigeben() AS n`)
  if (frei && Number(frei.n) > 0) log.warn('hängende Posten freigegeben', { anzahl: Number(frei.n) })

  const lauf = await eine<{ lauf_id: string }>(
    `INSERT INTO sync.lauf (ausloeser) VALUES ($1) RETURNING lauf_id`, [ausloeser])
  const laufId = String(lauf!.lauf_id)
  log.info('lauf gestartet', { laufId, ausloeser })

  /**
   * GEMEINSAM: die Zahlen, die den ganzen Lauf beschreiben.
   *
   * Beide Schleifen zaehlen hier hinein, und das ist richtig — `sync.lauf`
   * beschreibt EINEN Lauf, gleich von wie vielen Anbietern er gespeist wurde.
   * Zerreissen kann dabei nichts: `++` ist im Event-Loop unteilbar, und es
   * gibt keine Lesen-ueber-`await`-Schreiben-Folge auf diesen Feldern. Wer
   * hier Mutexe einbaut, loest ein Problem, das es nicht gibt.
   *
   * Was NICHT gemeinsam sein darf, steht in `jeAnbieter` darunter. Die Regel
   * dahinter: geteilt wird, was den LAUF beschreibt; getrennt wird, was eine
   * ENTSCHEIDUNG ueber einen Anbieter traegt.
   */
  let ok = 0, keineDaten = 0, fehler = 0, uebersprungen = 0

  /**
   * GETRENNT: alles, woraus ein Anbieter eine Entscheidung ableitet.
   *
   * `fehlerInFolge` ist der Grund, warum es diese Struktur ueberhaupt gibt.
   * Der Zaehler wird von JEDEM Erfolg auf null gesetzt, und FoodNotify
   * quittiert bei 200–500 ms Takt rund 20 bis 60 Posten in der Zeit, die LINA
   * fuer einen einzigen braucht. Geteilt haetten die FoodNotify-Erfolge LINAs
   * Fehlerserie fortlaufend weggewischt: ABBRUCH_NACH_FEHLERN — die einzige
   * Grenze fuer die Fehler, die nicht in den Sperrpfad laufen (Zeitueberlauf,
   * HTTP 500 mit Rumpf, kein JSON) — haette nie mehr ausgeloest. Eine
   * Notbremse, die nie ausschlaegt, wird nie hinterfragt; dieselbe Signatur
   * wie „gruen hiess nichts gefunden, nicht geprueft".
   *
   * `reserviert` ist der zweite Zwangsfall: es sind jetzt dauerhaft ZWEI
   * Posten gleichzeitig reserviert. Ein einzelnes Feld fasst einen davon, und
   * der andere haenge bis zur Stundengrenze von
   * `sync.haengende_posten_freigeben()` auf `in_arbeit_seit` — bei einem
   * Containerstopp je Stopp ein Posten.
   *
   * `letztesEnde` misst den Abstand zwischen zwei Posten DESSELBEN Anbieters.
   * Mit einem geteilten Zeitstempel maessen beide Faecher den gemeinsamen
   * Ankunftsabstand beider Stroeme (rechnerisch ~1,0 s statt LINAs ~8 s) —
   * und die Restschaetzung zeigte fuer LINA ein Achtel der Wahrheit. Das ist
   * derselbe Fehler, den Punkt 5 im Kopfkommentar der Restschaetzung schon
   * einmal behoben hat, nur ueber einen anderen Mechanismus wieder eingebaut.
   */
  type Anbieter = 'lina' | 'fn'
  const ANBIETER = ['lina', 'fn'] as const
  const NAME: Record<Anbieter, string> = { lina: 'LINA', fn: 'FoodNotify' }

  type Anbieterstand = {
    ok: number
    keineDaten: number
    fehler: number
    fehlerInFolge: number
    /** Fehler auf Posten, die zum ERSTEN Mal scheitern — nur sie machen den Lauf `teilweise`. */
    erstfehler: number
    /** Fehler auf bekannt kaputten Posten (versuche > 1 oder wiederbelebt) — Betrieb, kein Befund. */
    wiederholer: number
    status: 'ok' | 'teilweise' | 'fehlgeschlagen' | 'abgebrochen'
    notiz: string | null
    reserviert: string | null
    letztesEnde: number | null
    /** `ok` geladene Konzern-Posten (nicht `getReport:%`) — nur LINA (0116). */
    konzernOk: number
  }
  const neuerStand = (): Anbieterstand => ({
    ok: 0, keineDaten: 0, fehler: 0, fehlerInFolge: 0, erstfehler: 0, wiederholer: 0,
    status: 'ok', notiz: null, reserviert: null, letztesEnde: null, konzernOk: 0,
  })
  const jeAnbieter: Record<Anbieter, Anbieterstand> =
    { lina: neuerStand(), fn: neuerStand() }

  /**
   * PHASE C HAT EINEN EIGENEN STAND (0116), und zwar aus denselben Gründen,
   * aus denen die Anbieter getrennt zählen: `fehlerInFolge` ist eine Aussage
   * über die Serie DIESER Phase, die Notiz beschreibt, warum SIE endete, und
   * `letztesEnde` darf die zwölf Minuten von Phase B nicht als Taktpause eines
   * einzigen Postens in die Restschätzung tragen.
   *
   * `aktiv` sagt, welcher Stand für einen Anbieter gerade zählt — die
   * Fortschrittszeile liest ihn dort.
   */
  const nachladeStand = neuerStand()
  /**
   * Seit 0132 läuft in Phase C AUCH die FoodNotify-Spur — derselbe FnClient,
   * derselbe Takt, keine zweite Spur (Regel 3) —, für den ersten Abzug und
   * den Umlauf der Rezepte (nachladen = true). Eigener Stand aus denselben
   * Gründen wie oben.
   */
  const fnNachladeStand = neuerStand()
  const aktiv: Record<Anbieter, Anbieterstand> = { lina: jeAnbieter.lina, fn: jeAnbieter.fn }
  let nachladenGelaufen = false
  let nachladenPosten: number | null = null
  let nachladenOffen: number | null = null

  /**
   * Fehler beim ZIEHEN des naechsten Postens gehoeren keinem Anbieter.
   *
   * `posten_holen` scheitert an der Datenbank, nicht an LINA oder FoodNotify.
   * Landete das in den getrennten Zaehlern, braeuchte eine Datenbankstoerung
   * doppelt so viele Fehler bis zum Not-Aus wie vorher — beide Schleifen
   * drehen dabei in ihrer 5-Sekunden-Warteschleife. Ein eigener, globaler
   * Zaehler beendet beide.
   */
  let dbFehlerInFolge = 0

  /**
   * Der Grund, aus dem BEIDE Schleifen aussteigen sollen, ohne dass ein
   * Signal kam. Heute gibt es genau einen: LINAs Zugangssperre.
   *
   * `sync.zugangssperre` ist global — `sperre_aktiv()` kennt keine
   * Anbieterspalte, und `workerLauf()` prueft sie beim Start fuer beide
   * Anbieter. Liesse man FoodNotify nach LINAs Sperre weiterlaufen, arbeitete
   * er stundenlang unter einer Sperre, die ihn beim naechsten Start ohnehin
   * blockiert — der Lauf widerspraeche seiner eigenen Startpruefung. Die
   * Alternative waere, die Sperre je Anbieter zu fuehren; das ist eine eigene
   * Entscheidung mit eigener Migration und steht in docs/offene-punkte.md.
   */
  let laufAbbruch: string | null = null

  /**
   * Sauberes Herunterfahren bei Ctrl-C und beim Containerstopp.
   *
   * Ohne das bleibt der Eintrag in `sync.lauf` für immer auf `laeuft` stehen —
   * `beendet_am` wird im `finally` geschrieben, und ein Signal beendet den
   * Prozess davor. Am 25.07.2026 genau so passiert. In `mart.sync_status` sieht
   * ein abgewürgter Lauf dann aus wie einer, der noch arbeitet, und der Posten
   * bleibt bis zur Stundengrenze auf `in_arbeit_seit` hängen.
   *
   * Zwei Wege, weil einer nicht reicht:
   *   * Das Flag lässt die Schleife am nächsten Prüfpunkt sauber aussteigen —
   *     der Normalweg, alle Zähler stimmen.
   *   * Zwischen zwei Durchläufen liegt aber die Drosselpause von 20–40 s. So
   *     lange darf ein Containerstopp nicht warten, deshalb das Sicherheitsnetz
   *     nach ABSCHLUSSFRIST_MS: es schreibt den Lauf selbst fort und beendet.
   *
   * Ein zweites Signal heißt „jetzt sofort" und wird auch so behandelt.
   */
  let abbruchSignal: string | null = null
  let abgeschlossen = false

  /**
   * Der Ausgang des LAUFS — nicht der einer Schleife.
   *
   * Beschrieben wird er erst am Zusammenfuehrpunkt aus `jeAnbieter`, oder im
   * aeusseren `catch`. Er hier stehenzulassen und von beiden Schleifen
   * beschreiben zu lassen, waere ein Feld mit zwei Bedeutungen: FoodNotify ist
   * nach Minuten fertig und liesse `ok` stehen, LINA setzt Stunden spaeter
   * `abgebrochen` — welcher Wert ueberlebt, haenge dann an der Reihenfolge.
   */
  let status: 'ok' | 'teilweise' | 'fehlgeschlagen' | 'abgebrochen' = 'ok'
  let notiz: string | null = null

  const laufFortschreiben = async (endStatus: typeof status, endNotiz: string | null) => {
    if (abgeschlossen) return
    abgeschlossen = true
    /**
     * ALLE Reservierungen freigeben, nicht die eine.
     *
     * Es sind zwei Schleifen, also bis zu zwei gleichzeitig reservierte
     * Posten. Was hier liegen bleibt, wartet eine Stunde auf
     * `sync.haengende_posten_freigeben()`, obwohl niemand mehr daran
     * arbeitet — und Docker schickt beim Stoppen SIGTERM und zehn Sekunden
     * spaeter SIGKILL, das passiert also bei jedem Containerstopp.
     */
    const reserviert = [...ANBIETER.map(a => jeAnbieter[a]), nachladeStand, fnNachladeStand]
      .map(st => st.reserviert).filter(Boolean)
    if (reserviert.length > 0) {
      await query(
        `UPDATE sync.warteschlange SET in_arbeit_seit = NULL WHERE posten_id = ANY($1)`,
        [reserviert]).catch(() => {})
    }
    /*
     * DIE NOTIZ WIRD ANGEHÄNGT, NICHT ÜBERSCHRIEBEN (0116). Seit der Lauf erst
     * nach Phase C schließt, schreibt `zulaufPruefen()` in Phase B seine
     * Befunde in die Zeile eines Laufs, der noch `laeuft` — bis dahin kam es
     * immer NACH diesem UPDATE. Überschrieben, wären die stummen Quellen aus
     * der Notiz verschwunden. Der Worker selbst schreibt die Notiz nur hier.
     */
    await query(
      `UPDATE sync.lauf
          SET beendet_am = now(), status = $1,
              notiz = concat_ws(' | ', $2::text, nullif(notiz, '')),
              aufgaben_gesamt = $3, aufgaben_ok = $4, aufgaben_fehler = $5,
              aufgaben_uebersprungen = $6,
              nachladen_posten = coalesce($8, nachladen_posten),
              nachladen_offen  = coalesce($9, nachladen_offen)
        WHERE lauf_id = $7`,
      [endStatus, endNotiz, ok + keineDaten + fehler, ok, fehler, uebersprungen, laufId,
       nachladenPosten, nachladenOffen],
    ).catch(() => {})
  }

  /**
   * Ein gesunder Lauf muss von außen als gesund erkennbar sein.
   *
   * Vorher ging jeder Erfolg nach `debug`, und zwischen zwei Posten liegen
   * 20–40 Sekunden — auf `info` war ein laufender Backfill also stundenlang
   * vollkommen still und von einem Hänger nicht zu unterscheiden. Am
   * 26.07.2026 wurde deshalb ein völlig intakter Lauf für tot gehalten und
   * abgebrochen; erst ein Neustart mit LOG_LEVEL=debug zeigte, dass er die
   * ganze Zeit gearbeitet hatte.
   *
   * Wie oft eine Zeile kommt, steuert FORTSCHRITT_ALLE: lokal jede, im
   * Container jede fünfzigste. Die Restdauer ist bewusst aus dem TATSÄCHLICH
   * gemessenen Tempo dieses Laufs gerechnet und nicht aus dem eingestellten
   * Takt — sonst zeigt sie eine Zahl an, die mit der Wirklichkeit nichts zu
   * tun hat, sobald LINA langsamer antwortet.
   */
  const dauerLesbar = (ms: number) => {
    const min = Math.round(ms / 60_000)
    if (min < 60) return `${min} min`
    const h = Math.floor(min / 60)
    if (h < 48) return `${h} h ${String(min % 60).padStart(2, '0')} min`
    return `${Math.floor(h / 24)} d ${String(h % 24).padStart(2, '0')} h`
  }

  /**
   * Ab wann die Restdauer ueberhaupt etwas aussagt — und wovon sie begrenzt ist.
   *
   * ZWEI FEHLER STECKTEN IN DER ERSTEN FASSUNG, beide am 26.07.2026 im echten
   * Lauf aufgefallen, weil die Anzeige von 14 h auf 104 h kletterte:
   *
   * 1. Sie mass ab Laufbeginn geteilt durch die Zahl der Posten. Beim ERSTEN
   *    Posten sind das Anmeldung plus ein Abruf und KEINE EINZIGE Taktpause —
   *    die liegt zwischen den Posten. 2,3 s statt 16 s je Posten, also eine um
   *    das Siebenfache zu optimistische Zahl, die dann langsam auf die
   *    Wahrheit zulief. Es sah aus, als wuerde die Arbeit mehr statt weniger.
   *    Jetzt zaehlt die Zeit erst ab dem Ende des ersten Postens, und vorher
   *    wird gar keine Schaetzung gezeigt.
   *
   * 2. Sie ignorierte das TAGESBUDGET. 23.500 Posten im gemessenen Takt sind
   *    gut vier Tage Rechenzeit — aber bei 3.000 Aufrufen am Tag dauert es
   *    knapp acht. Fuer einen Backfill ueber acht Jahre ist die Bremse der
   *    bindende Faktor, nicht das Tempo. Es gilt also der GROESSERE der
   *    beiden Werte.
   *
   * ZWEI WEITERE am 03.08.2026, aus demselben Muster: die Anzeige stand eine
   * Viertelstunde lang bei „4 h 06 min", dann endete der Lauf schlagartig mit
   * „Schlange leer". Beides stimmte — sie beschrieben nur nicht dasselbe.
   *
   * 3. `offen` zaehlte ALLE unerledigten Posten, auch die VERTAGTEN.
   *    `posten_holen` nimmt nur, was `faellig_ab <= now()` erfuellt (Migration
   *    0021). An dem Abend lagen 1.778 FoodNotify-Posten auf morgen frueh —
   *    dieser Lauf konnte sie per Definition nicht anfassen, die Schaetzung
   *    rechnete sie trotzdem mit. Sie beantwortete „wie lange braucht die
   *    Warteschlange" und nicht „wie lange laeuft DIESER Lauf noch".
   *
   * 4. Sie rechnete FoodNotify-Posten gegen LINAs Tagesbudget. Seit dem
   *    02.08.2026 hat jeder Anbieter sein eigenes (10.500 gegen 40.000) — die
   *    „4 h 06 min" waren exakt 1.795 / 10.500 × 24 h, eine Zahl ueber zwei
   *    Systeme, von denen keins so arbeitet. Jetzt gilt je Anbieter sein
   *    eigenes Budget, und es gewinnt der langsamere von beiden: sie teilen
   *    sich EINE Schleife, also wartet der eine, solange der andere bremst.
   *
   * 5. Und derselbe Fehler noch einmal, eine Ebene tiefer: EIN gemitteltes
   *    Tempo fuer beide Anbieter. Direkt nach dem Fix oben stand da wieder
   *    „4 h 05 min" — diesmal aus dem Tempo-Term, weil die ersten 50 Posten
   *    LINA waren (8 s je Posten, die Personalkosten allein 20 s) und diese
   *    Zahl auf eine Schlange angewandt wurde, die zu 98 % aus FoodNotify
   *    besteht. Dort sind es 1,2 s. Ein Sechstel der Wahrheit, mit derselben
   *    Selbstsicherheit vorgetragen.
   *
   *    Gemessen wird deshalb je Anbieter, und geschaetzt wird als Summe:
   *    LINA-Posten mal LINA-Tempo plus FoodNotify-Posten mal dessen Tempo.
   *
   *    UND WER NOCH NICHT DRANKAM, ERBT NICHTS. Der erste Anlauf lieh dem
   *    ungemessenen Anbieter das Tempo des anderen — „eine geliehene Zahl
   *    ist besser als keine". Das war falsch, und der naechste Lauf hat es
   *    sofort vorgefuehrt: elf Minuten lang standen wieder „4 h 06 min" da,
   *    weil FoodNotify (1.794 der 1.809 faelligen Posten) noch keinen
   *    einzigen Posten gemessen hatte und LINAs 8 s erbte. Eine geliehene
   *    Zahl ist eben KEINE Messung, und wo der ungemessene Anbieter die
   *    Schlange stellt, ist sie nur eine Erfindung mit Nachkommastelle.
   *    Hat ein Anbieter faellige Arbeit, aber keine eigene Messung, gibt es
   *    gar keine Schaetzung — dieselbe Entscheidung wie oben unter 1.
   *
   * Was vertagt ist, verschwindet damit aus der Schaetzung — aber nicht aus
   * dem Log: `vertagt` steht daneben. Die Zahl ist richtig, sie ist nur keine
   * Restlaufzeit. Sonst sieht ein Lauf, der 1.778 Posten auf morgen schiebt,
   * aus wie einer, der fertig ist.
   *
   * WAS DIE ZAHL NICHT KANN, UND ABSICHTLICH NICHT KANN: sie gilt fuer die
   * Schlange, WIE SIE JETZT IST. Beim FoodNotify-Backfill reiht jede geholte
   * Bestellseite ~25 Bestellungen mit je zwei Folgeposten nach — 1.724 offene
   * Seiten sind also nicht 1.724, sondern eher 88.000 Aufrufe. „59 min" ist
   * fuer den Inhalt der Schlange richtig und fuer den Backfill zu wenig.
   *
   * Das bleibt so. Die Folgeposten vorherzusagen hiesse, die Bestellungen je
   * Seite zu schaetzen und gegen bereits geladene abzuziehen — eine Modell-
   * annahme in einer Fortschrittsanzeige, also wieder eine erfundene Zahl,
   * nur mit mehr Rechenschritten davor. Wer den Gesamtumfang wissen will,
   * liest die offenen Seiten; wer wissen will, wann die Schlange leer ist,
   * liest diese Zahl.
   */
  const fnBudget = fnGrenzen().tagesbudget
  /**
   * Je Anbieter: wie viele Posten gemessen wurden und wie lange sie zusammen
   * gedauert haben. Gezaehlt wird der ABSTAND zwischen zwei Posten, nicht die
   * Antwortzeit — die Taktpause gehoert zur Dauer, sie ist der groessere Teil.
   * Der erste Posten hat keinen Vorgaenger und bleibt deshalb aussen vor.
   */
  const tempo = { lina: { n: 0, ms: 0 }, fn: { n: 0, ms: 0 } }
  const jePosten = (art: Anbieter): number | null =>
    tempo[art].n > 0 ? tempo[art].ms / tempo[art].n : null
  const budgetJe: Record<Anbieter, number> =
    { lina: config.TAGESBUDGET, fn: fnBudget }

  /**
   * SUMME WAR RICHTIG, SOLANGE ES EINE SCHLEIFE WAR. Jetzt ist es das Maximum.
   *
   * Die alte Formel rechnete `lina * tempoLina + fn * tempoFn` und begruendete
   * das ausdruecklich damit, dass „sie sich EINE Schleife teilen, also wartet
   * der eine, solange der andere bremst". Genau diese Praemisse zieht der
   * Umbau weg: beide Stroeme laufen jetzt in derselben Wandzeit. Die Summe
   * zaehlte FoodNotifys Zeit ein zweites Mal als angebliche Wartezeit LINAs.
   *
   * Auch die Verrechnung mit dem Budget wandert eine Ebene tiefer. Frueher
   * stand eine Summe ueber Tempo gegen ein Maximum ueber Budget; richtig ist,
   * je Anbieter das Bindende zu nehmen (Tempo oder Tagesrate) und danach den
   * langsameren der beiden Anbieter — der bestimmt, wann der Lauf endet.
   *
   * Der Fehler war bis zum Umbau meist unsichtbar, weil das Budget dominierte:
   * 10.500 Aufrufe am Tag sind 8,2 s je LINA-Posten, gemessen waren ~8 s. Er
   * wird in dem Moment sichtbar, in dem ein Anbieter langsamer laeuft, als
   * sein Budget erlaubt — und die Ladenakte tut das mit ~12,5 s je Posten.
   *
   * „Wer nicht gemessen hat, erbt nichts" gilt unveraendert weiter, nur jetzt
   * je Anbieter: hat ein Anbieter faellige Arbeit ohne eigene Messung, gibt es
   * keine Zahl statt einer geliehenen.
   */
  const restschaetzung = (faellig: Record<Anbieter, number>): string | null => {
    let groesste = 0
    for (const a of ANBIETER) {
      if (faellig[a] === 0) continue
      const je = jePosten(a)
      if (je === null) return null
      groesste = Math.max(groesste, faellig[a] * je,
                          86_400_000 * faellig[a] / budgetJe[a])
    }
    return groesste > 0 ? dauerLesbar(groesste) : null
  }

  /**
   * `anbieter` steht jetzt als Parameter da statt aus dem Endpunktnamen
   * abgeleitet zu werden: der Aufrufer WEISS, in welcher Schleife er steckt,
   * und `endpunkt.startsWith('fn:')` war nur die Nachbildung derselben
   * Information aus einem Namen.
   */
  const fortschritt = async (
    anbieter: Anbieter, endpunkt: string, von: string,
    zeilen: number | null, dauerMs?: number,
  ) => {
    const n = ok + keineDaten + fehler
    const jetzt = Date.now()
    const stand = aktiv[anbieter]
    if (stand.letztesEnde !== null) {
      tempo[anbieter].n++
      tempo[anbieter].ms += jetzt - stand.letztesEnde
    }
    stand.letztesEnde = jetzt
    if (config.FORTSCHRITT_ALLE === 0 || n % config.FORTSCHRITT_ALLE !== 0) return
    /**
     * `marke_key IS NULL` heisst LINA (Migration 0031) — dieselbe Weiche wie
     * unten in der Schleife. Der Faelligkeitsfilter spiegelt `posten_holen`.
     */
    const r = await eine<{ lina: number; fn: number; vertagt: number }>(
      `SELECT count(*) FILTER (WHERE marke_key IS NULL     AND faellig_ab <= now())::int AS lina,
              count(*) FILTER (WHERE marke_key IS NOT NULL AND faellig_ab <= now())::int AS fn,
              count(*) FILTER (WHERE faellig_ab > now())::int AS vertagt
         FROM sync.warteschlange WHERE erledigt_am IS NULL`)
      .catch(() => null)
    const faellig = r ? { lina: Number(r.lina), fn: Number(r.fn) } : null
    /**
     * `anbieter` und `offenJe` sind neu und nicht Kosmetik: zwei Schleifen
     * schreiben verschraenkt in dasselbe Log. Ohne die Kennzeichnung ist um
     * 04:00 nicht mehr zu erkennen, welcher Anbieter wo steht — und ob einer
     * von beiden ueberhaupt noch arbeitet. Genau das ist der Zustand, den
     * AGENTS.md Regel 10 sichtbar haben will.
     *
     * `imLauf` bleibt die Gesamtzahl beider Schleifen (sie speist die
     * Kadenz), `imLaufJe` nennt den Anteil dieses Anbieters.
     */
    log.info('fortschritt', {
      anbieter, endpunkt, von, zeilen, dauerMs,
      imLauf: n,
      imLaufJe: stand.ok + stand.keineDaten + stand.fehler,
      offen: faellig ? faellig.lina + faellig.fn : null,
      offenJe: faellig ? faellig[anbieter] : null,
      vertagt: r ? Number(r.vertagt) : null,
      rest: faellig && faellig.lina + faellig.fn > 0 ? restschaetzung(faellig) : null,
    })
  }

  const behandler = new Map<string, () => void>()
  for (const signal of ENDESIGNALE) {
    const fn = () => {
      if (abbruchSignal) { log.warn('zweites Signal — sofortiger Abbruch', { signal }); process.exit(130) }
      abbruchSignal = signal
      log.warn('abbruch angefordert — Lauf wird geschlossen', { signal, laufId })
      const netz = setTimeout(async () => {
        await laufFortschreiben('abgebrochen', `durch ${signal} beendet (Frist abgelaufen)`)
        log.warn('lauf nach Signal geschlossen', { laufId, signal, ok, keineDaten, fehler })
        process.exit(130)
      }, ABSCHLUSSFRIST_MS)
      // Das Netz darf den Prozess nicht am Leben halten, wenn die Schleife
      // rechtzeitig von selbst herauskommt.
      netz.unref?.()
    }
    behandler.set(signal, fn)
    process.on(signal, fn)
  }

  /**
   * EINE SCHLEIFE JE ANBIETER — der ganze Zweck dieses Umbaus.
   *
   * Vorher lief hier eine Schleife fuer beide. Weil jeder LINA-Abruf seine
   * Taktpause von 4–6 s ADDITIV zur Antwortzeit zahlt (`letzterRequest` wird
   * erst nach der Antwort gestempelt), stand FoodNotify in genau diesen
   * Pausen still — mit eigenem Takt, eigenem Budget und nichts zu tun.
   * Gemessen an Lauf 95 (18.08.2026): 10 h 10 LINA plus 2 h 12 FoodNotify
   * ergaben 12 h 17 Wandzeit. Nebeneinander ist es das Maximum statt der
   * Summe.
   *
   * WAS DAS NICHT IST: eine Lockerung der Drosselung. Jeder Anbieter behaelt
   * genau eine Client-Instanz, und die hat weiterhin genau einen Aufrufer —
   * `letzterRequest`, `heuteVerbraucht` und `letzteWartezeitMs` haben also
   * unveraendert je einen Schreiber. LINA sieht denselben Mindestabstand wie
   * vorher. Der Anbieterfilter in `sync.posten_holen` (Migration 0082) ist
   * die Bedingung dafuer und keine Optimierung: ohne ihn zoegen beide
   * Schleifen aus derselben Schlange, beide Aufrufer haengen an derselben
   * Instanz, und die Rate verdoppelt sich lautlos.
   *
   * WEITER GEHT ES NICHT. Ein zweiter Worker DESSELBEN Anbieters waere eine
   * echte Ratenerhoehung — zwei Instanzen mit zwei Taktzaehlern und zwei
   * Budgets, die beide denselben Datenbankstand laden. Fuer FoodNotify
   * ginge das nur mit einer geteilten Schranke, die den naechsten Slot VOR
   * dem Request reserviert; fuer LINA gar nicht, weil der Token-Cache der
   * Ladenakte modulglobal ist und seine 90-Sekunden-Frist ausdruecklich auf
   * einen Aufrufer gerechnet ist, der die Ordner eines Betriebs am Stueck
   * abarbeitet. Wer mehr FoodNotify-Durchsatz will, dreht FN_TAKT_MIN_MS —
   * eine Zahl in der Konfiguration, in einer Zeile zuruecknehmbar, statt
   * derselben Beschleunigung als Struktur versteckt.
   */
  /**
   * DIE VERSCHRAENKUNG DER BETRIEBSBERICHTE (Entscheidung E8, 22.09.2026).
   *
   * Eugene: „Es kann gerne auch länger laden, solange wir das System nicht
   * zuballern und sich über alle API-Aufrufe des gleichen Systems verteilen."
   * Die Betriebsberichte sind im Backfill rund 456.000 Posten — als Block
   * am Stück wären das zehntausend Aufrufe desselben Endpunkts in Folge.
   * Deshalb zieht die LINA-Spur ABWECHSELND: nach einem Betriebsbericht
   * zuerst einen übrigen LINA-Posten, nach einem übrigen zuerst einen
   * Betriebsbericht. Ist eine Hälfte leer, kommt die andere.
   *
   * DAS TEMPO ÄNDERT SICH NICHT. Es bleibt diese eine Schleife mit diesem
   * einen Client; `sync.posten_holen(lauf, 'lina_br' | 'lina_sonst')` teilt
   * nur die Schlange, aus der sie zieht (Migration 0113). Harte Regel 3.
   *
   * BETRIEBSBERICHTE BEKOMMEN, WAS ÜBRIG IST. Ein Betriebsbericht wird nur
   * gezogen, wenn das Tagesbudget danach noch für alle FÄLLIGEN übrigen
   * LINA-Posten reicht — das Tagesgeschäft (Tagesberichte, Ladenakte,
   * Konzern-Historie) kann also nie an den Betriebsberichten scheitern.
   * `TAGESBUDGET` bleibt die Obergrenze für alle LINA-Aufrufe zusammen.
   * Vertagte übrige Posten (Wiedervorlage) zählen nicht mit; sie sind in
   * diesem Augenblick nicht ziehbar.
   *
   * NOTBREMSE: `BETRIEBSBERICHT_JE_LAUF` (0 = keine Betriebsberichte, auch
   * keine bereits eingereihten; Voreinstellung das Tagesbudget).
   */
  /*
   * SEIT 0116 JE PHASE. In Phase A (Tagesgeschäft) zieht die Spur nur Posten
   * mit `nachladen = false` — über die Hälften `lina_br_laufend` und
   * `lina_sonst_laufend`; in Phase C (Nachladen) alles Fällige über `lina_br`
   * und `lina_sonst`, also auch ein Tagesgeschäft, das in Phase A in eine
   * Wiedervorlage ging. Verschränkung, Reserve und Notbremse gelten in beiden
   * Phasen gleich; die Reserve zählt die übrigen Posten DERSELBEN Phase.
   * `brImLauf` zählt über beide Phasen: die Notbremse gilt je Lauf.
   */
  let brZuletzt = false
  let brImLauf = 0
  let brGrund: string | null = null
  const linaPostenHolen = async (phase: Phase): Promise<any> => {
    const nurLaufend = phase === 'tagesgeschaeft'
    brGrund = null
    let brErlaubt = config.BETRIEBSBERICHT_JE_LAUF > 0 && brImLauf < config.BETRIEBSBERICHT_JE_LAUF
    if (!brErlaubt) {
      brGrund = config.BETRIEBSBERICHT_JE_LAUF === 0
        ? 'Betriebsberichte per Notbremse aus (BETRIEBSBERICHT_JE_LAUF = 0)'
        : `Betriebsberichte: Obergrenze je Lauf erreicht (${config.BETRIEBSBERICHT_JE_LAUF})`
    } else {
      const sonst = await eine<{ n: number }>(
        `SELECT count(*)::int AS n FROM sync.warteschlange
          WHERE erledigt_am IS NULL AND in_arbeit_seit IS NULL AND faellig_ab <= now()
            AND marke_key IS NULL AND endpunkt NOT LIKE 'getReport:%'
            ${nurLaufend ? 'AND NOT nachladen' : ''}`)
      if (client.budgetUebrig - Number(sonst?.n ?? 0) < 1) {
        brErlaubt = false
        brGrund = nurLaufend
          ? 'Betriebsberichte: Restbudget gehoert dem Tagesgeschaeft'
          : 'Betriebsberichte: Restbudget gehoert der Konzern-Historie'
      }
    }
    const reihenfolge: ('lina_br' | 'lina_sonst')[] = !brErlaubt ? ['lina_sonst']
      : brZuletzt ? ['lina_sonst', 'lina_br'] : ['lina_br', 'lina_sonst']
    for (const haelfte of reihenfolge) {
      const p = await eine<any>(`SELECT * FROM sync.posten_holen($1, $2)`,
        [laufId, nurLaufend ? `${haelfte}_laufend` : haelfte])
      if (p?.posten_id) {
        brZuletzt = haelfte === 'lina_br'
        if (brZuletzt) brImLauf++
        return p
      }
    }
    return null
  }

  /** Zeitpunkt, zu dem Phase C begann — gesetzt in `nachladen()`, gelesen in der Schleife. */
  let nachladenBeginn: Date | null = null
  const nachladenEndeErreicht = (jetzt: Date): boolean =>
    nachladenVorbei(jetzt, nachladenBeginn ?? jetzt, config.NACHLADEN_BIS)

  const schleife = async (anbieter: Anbieter, phase: Phase, stand: Anbieterstand): Promise<void> => {
    aktiv[anbieter] = stand
    const eigenerClient = anbieter === 'fn' ? fnClient : client

    while (true) {
      if (abbruchSignal) {
        stand.status = 'abgebrochen'
        stand.notiz = `durch ${abbruchSignal} beendet`
        break
      }
      /**
       * Der andere Anbieter hat den Lauf beendet (heute nur: LINAs
       * Zugangssperre). Kein eigener Befund, deshalb kein eigener Status —
       * die Notiz sagt, woher es kam.
       */
      if (laufAbbruch) {
        stand.status = 'abgebrochen'
        stand.notiz = `beendet, weil ${laufAbbruch}`
        break
      }
      /**
       * Das Arbeitsfenster bleibt EINE Einstellung fuer den ganzen Lauf.
       *
       * `imFenster()` haengt zwar am LINA-Client, liest aber nur
       * FENSTER_VON_STUNDE/FENSTER_BIS_STUNDE aus der Konfiguration — es ist
       * kein LINA-Zustand, sondern eine globale Uhrzeitfrage, die dort nur
       * zufaellig wohnt. Deshalb fragen beide Schleifen dieselbe Stelle: das
       * ist genau das Verhalten von vorher.
       *
       * Fachlich waere ein Fenster je Anbieter vertretbar — die Begruendung
       * („Aufrufe gehen im Tagesverkehr unter") ist ein LINA-Argument, und
       * FoodNotify ist ein bezahlter REST-Dienst. Das waere aber eine
       * Verhaltensaenderung, die niemand bestellt hat, und sie faellt heute
       * nicht auf, weil die Vorgabe 0–24 ist. Steht in docs/offene-punkte.md.
       */
      if (!client.imFenster()) {
        stand.notiz = 'Arbeitsfenster beendet'; break
      }
      /**
       * DAS NACHLADEN HAT EIN ENDE, das Tagesgeschäft nicht (seit 24.09.2026).
       * Lauf 135 lud bis zum nächsten Mittag nach, weil das Tagesbudget um
       * 00:00 UTC frisch wurde — und der nächste Lauf fiel aus. Phase C endet
       * deshalb beim nächsten Erreichen von `NACHLADEN_BIS` (seit 19.11.2026
       * 03:30, vom 28.09. an 04:30 — im Winter NACH dem Start um 04:00 —,
       * vorher 23 Uhr am selben Tag), in jedem Fall vor dem nächsten Lauf. Was übrig bleibt, holt die nächste Nacht; die Notiz sagt es
       * (harte Regel 10).
       */
      if (phase === 'nachladen' && nachladenEndeErreicht(new Date())) {
        stand.notiz = `Nachladen-Ende erreicht (${config.NACHLADEN_BIS} Uhr Ortszeit)`; break
      }
      /**
       * Die Budgets sind JE ANBIETER getrennt (seit 02.08.2026) — und jetzt
       * sind es auch die Schleifen. Damit wird aus der frueheren
       * `&&`-Bedingung („erst abbrechen, wenn BEIDE erschoepft sind", weil
       * eine Schleife beide bediente) die einfache Frage nach dem eigenen
       * Topf. Der andere Anbieter laeuft weiter, ohne dass es hier stehen
       * muesste.
       *
       * FOLGE FUER `uebersprungen`: der Zurueckleg-Pfad weiter unten (Posten
       * gezogen, Budget leer) verliert seine Hauptrolle — wer kein Budget
       * hat, zieht jetzt gar nichts mehr. Er bleibt als Absicherung fuer das
       * Rennen zwischen Pruefung und Zug stehen. Wer `aufgaben_uebersprungen`
       * ueber Laeufe hinweg vergleicht, sieht hier einen Knick ohne Stoerung.
       */
      if (eigenerClient.budgetUebrig === 0) {
        stand.notiz = 'Tagesbudget aufgebraucht'; break
      }
      /**
       * Die Obergrenze gilt fuer den LAUF, nicht je Anbieter — deshalb die
       * gemeinsamen Zaehler. Zwei Schleifen koennen im selben Augenblick
       * unter der Grenze liegen und danach je einen Posten verarbeiten: sie
       * kann um bis zu einen Posten je Anbieter ueberschritten werden. Bei
       * der Vorgabe 0 (aus) und beim Antesten mit 1 spielt das keine Rolle;
       * ein Test, der auf Gleichheit prueft, muss es wissen.
       */
      if (config.MAX_POSTEN_PRO_LAUF > 0 && ok + keineDaten + fehler >= config.MAX_POSTEN_PRO_LAUF) {
        stand.notiz = 'Postenobergrenze je Lauf erreicht'; break
      }
      /**
       * JE ANBIETER GEZAEHLT, und das ist keine Feinheit.
       *
       * Geteilt war dieser Zaehler nach dem Umbau wirkungslos: jeder Erfolg
       * setzt ihn auf null, und FoodNotify quittiert 20 bis 60 Posten in der
       * Zeit, die LINA fuer einen braucht. Eine LINA-Fehlerserie haette
       * ABBRUCH_NACH_FEHLERN nie erreicht — der Worker liefe stundenlang mit
       * vollem Takt weiter gegen ein LINA, das nicht mehr antwortet. Mehr
       * Anfragen gegen ein System im Ausnahmezustand ist die teuerste Sorte
       * Ratenerhoehung.
       */
      if (stand.fehlerInFolge >= config.ABBRUCH_NACH_FEHLERN) {
        stand.status = 'abgebrochen'
        stand.notiz = `${stand.fehlerInFolge} Fehler in Folge — abgebrochen, `
                    + `statt weiter gegen ${NAME[anbieter]} zu laufen`
        log.error('abbruch wegen fehlerhäufung', {
          anbieter, fehlerInFolge: stand.fehlerInFolge,
        })
        break
      }
      /**
       * Die Datenbank ist weg — das gehoert keinem Anbieter, deshalb der
       * globale Zaehler. Liefe er je Anbieter, braeuchte eine
       * Datenbankstoerung doppelt so viele Fehler bis zum Not-Aus, und beide
       * Schleifen drehten dabei in ihrer Wartezeit.
       */
      if (dbFehlerInFolge >= config.ABBRUCH_NACH_FEHLERN) {
        stand.status = 'abgebrochen'
        stand.notiz = `${dbFehlerInFolge} Datenbankfehler in Folge — ohne Datenbank `
                    + `kann der Worker nichts Sinnvolles tun`
        break
      }

      /**
       * Schon das Holen des nächsten Postens kann scheitern, wenn die
       * Datenbank kurz weg ist. Das darf den Lauf nicht beenden — `query()`
       * wiederholt transiente Fehler bereits, und was danach noch übrig
       * bleibt, zählt hier als Fehler in Folge. Nach ABBRUCH_NACH_FEHLERN
       * bricht der Wächter oben ab; das ist dann auch richtig, denn ohne
       * Datenbank kann der Worker nichts Sinnvolles tun.
       */
      let posten: any
      try {
        posten = anbieter === 'lina'
          ? await linaPostenHolen(phase)
          // FoodNotify im Tagesgeschäft nur nachladen = false (0132): der erste
          // Rezeptabzug und der Umlauf gehören in Phase C.
          : await eine<any>(`SELECT * FROM sync.posten_holen($1, $2)`,
              [laufId, phase === 'tagesgeschaeft' ? 'fn_laufend' : 'fn'])
        dbFehlerInFolge = 0
      } catch (e) {
        dbFehlerInFolge++
        log.error('posten_holen fehlgeschlagen', {
          anbieter, dbFehlerInFolge, fehler: String(e).slice(0, 300),
        })
        await schlaf(5_000)
        continue
      }
      /**
       * „Schlange leer" hiess bis zum 03.08.2026 auch dann so, wenn 1.778
       * Posten offen und nur vertagt waren. Der Lauf endete korrekt, die
       * Meldung log — nichts war leer, es war nur nichts faellig. Wer den
       * Unterschied nicht sieht, sucht am naechsten Tag nach verlorenen Daten.
       */
      if (!posten?.posten_id) {
        /**
         * NACH ANBIETER GEFILTERT, sonst meldet der eine die vertagten Posten
         * des anderen als seinen Grund. Die FoodNotify-Schlange ist typisch
         * nach Minuten leer, waehrend LINA noch Stunden laeuft — ohne Filter
         * stuende in der Notiz „nichts faellig — 1.778 Posten vertagt", und
         * gemeint waeren fremde. Genau den Unterschied hat der Umbau vom
         * 03.08.2026 muehsam eingefuehrt.
         */
        const w = await eine<{ vertagt: number; naechste: Date | null }>(
          `SELECT count(*)::int AS vertagt, min(faellig_ab) AS naechste
             FROM sync.warteschlange
            WHERE erledigt_am IS NULL AND faellig_ab > now()
              AND marke_key IS ${anbieter === 'fn' ? 'NOT NULL' : 'NULL'}
              ${phase === 'tagesgeschaeft' ? 'AND NOT nachladen' : ''}`).catch(() => null)
        const vertagt = w ? Number(w.vertagt) : 0
        /*
         * In Phase A heißt „leer": das Tagesgeschäft ist abgearbeitet. Das
         * Nachladen liegt dann noch da, und zwar mit Absicht — deshalb ein
         * anderes Wort als „Schlange leer", das hier seit 0116 lügen würde.
         */
        const leer = anbieter === 'lina' && phase === 'tagesgeschaeft'
          ? 'Tagesgeschaeft erledigt' : 'Schlange leer'
        stand.notiz ??= vertagt > 0
          ? `nichts faellig — ${vertagt} Posten vertagt bis ${w?.naechste?.toISOString() ?? '?'}`
          : leer
        // Liegen Betriebsberichte noch da, sagt die Notiz, warum sie liegen
        // bleiben — sonst sieht die Notbremse aus wie eine leere Schlange.
        if (anbieter === 'lina' && brGrund) stand.notiz += ` · ${brGrund}`
        break
      }
      /**
       * Der zweite Guertel hinter dem Anbieterfilter in `posten_holen`.
       *
       * Zoege eine Schleife einen fremden Posten, waehlte die Weiche darunter
       * brav den richtigen Client — es entstuende kein Fehler, nur zwei
       * Aufrufer auf einer Instanz und damit doppeltes Tempo gegen den einen
       * LINA-Zugang, ohne eine einzige Meldung. Deshalb wird es hier geprueft,
       * der Posten zurueckgelegt und laut protokolliert.
       */
      const postenAnbieter: Anbieter = posten.marke_key != null ? 'fn' : 'lina'
      if (postenAnbieter !== anbieter) {
        await query(
          `UPDATE sync.warteschlange
              SET in_arbeit_seit = NULL, versuche = greatest(0, versuche - 1)
            WHERE posten_id = $1`, [posten.posten_id]).catch(() => {})
        log.error('posten des falschen anbieters gezogen — zurueckgelegt', {
          anbieter, postenAnbieter, postenId: String(posten.posten_id),
          endpunkt: posten.endpunkt,
          hinweis: 'sync.posten_holen filtert nicht — Migration 0082 fehlt oder wurde ueberschrieben',
        })
        await schlaf(1_000)
        continue
      }
      // Merken, damit ein Signal die Reservierung wieder lösen kann.
      stand.reserviert = String(posten.posten_id)

      /**
       * Ab hier ist alles gekapselt. Vorher war nur `laden()` geschützt, und
       * jeder andere Datenbankzugriff — die Statusschreibungen, `protokoll()`,
       * sogar der Fehlerpfad selbst — konnte den ganzen Lauf beenden. Am
       * 26.07.2026 ist genau das passiert: nach 16 erfolgreichen Posten kam
       * ein Verbindungsfehler, und der Lauf war tot. Bei einem Backfill über
       * Tage wäre das ein täglicher Abbruch.
       *
       * Ein einzelner Posten darf scheitern. Der Lauf nicht.
       */
      try {
      // postgres.js gibt date als Date zurueck - hier einmal normalisieren.
      const von = alsIsoDatum(posten.zeitraum_von)
      const bis = alsIsoDatum(posten.zeitraum_bis)
      const extra = (posten.parameter ?? {}) as Record<string, string>

      /**
       * Welches Quellsystem? marke_key entscheidet (NULL = LINA, Migration
       * 0031). Alles danach — Erfolgs-, Sperr- und Fehlerpfad — ist für
       * beide gleich; nur Abruf und Laden unterscheiden sich.
       */
      const quelle = posten.marke_key != null
        ? { art: 'fn' as const, ep: fnEndpunkt(posten.endpunkt),
            markeKey: Number(posten.marke_key),
            marke: marken.get(Number(posten.marke_key)) ?? `unbekannt_${posten.marke_key}` }
        : { art: 'lina' as const, ep: endpunkt(posten.endpunkt) }
      const epKey = quelle.ep.key
      const quellClient = quelle.art === 'fn' ? fnClient : client

      /**
       * Ist das Budget DIESES Anbieters erschöpft, wird der Posten
       * zurückgelegt — der andere Anbieter arbeitet weiter.
       *
       * Zurücklegen und nicht als Fehler zählen: das Budget ist eine
       * gewollte Grenze, kein Zwischenfall. `faellig_ab` auf morgen früh,
       * damit derselbe Posten nicht sofort wieder gezogen wird und der
       * Lauf sich in einer Schleife dreht.
       */
      if (quellClient.budgetUebrig === 0) {
        await query(
          `UPDATE sync.warteschlange
              SET in_arbeit_seit = NULL, versuche = greatest(0, versuche - 1),
                  faellig_ab = date_trunc('day', now()) + interval '1 day'
            WHERE posten_id = $1`, [posten.posten_id])
        uebersprungen++
        continue
      }

      let parameter: Record<string, string> = extra
      let res
      if (quelle.art === 'fn') {
        res = await fnClient.holen(quelle.ep, quelle.marke, extra)
      } else {
        parameter = quelle.ep.parameter(von, bis, extra)
        /*
         * Der Betrieb aus dem Posten, unter dem Namen, den der Endpunkt
         * erwartet (Betriebsberichte: `laden`, KORREKTUR 7). Bis zum
         * 22.09.2026 stand hier fest `storeId` — der Parameter des Wegs, der
         * nur leere Gerueste liefert. Ein Posten mit Betrieb fuer einen
         * Endpunkt ohne Betriebsparameter ist ein Baufehler: er liefe gegen
         * den Sitzungsbetrieb und schriebe fremde Zahlen.
         */
        if (posten.betrieb_enc_id) {
          if (!quelle.ep.betriebParameter) {
            throw new Error(`${epKey}: Posten mit betrieb_enc_id, aber der Endpunkt kennt keinen Betriebsparameter`)
          }
          parameter[quelle.ep.betriebParameter] = posten.betrieb_enc_id
        }
        res = await client.holen(quelle.ep, parameter)
      }

      // --- Erfolg -------------------------------------------------------
      if (res.art === 'ok') {
        if (quelle.art === 'lina') {
          // Die zod-Schemas gibt es nur für LINA. FoodNotifys Gegenstück ist
          // die Leere-200er-Prüfung in fnLaden — dort, weil sie die
          // Aufgabenhistorie braucht, nicht nur die Antwort.
          const pruefung = strukturPruefen(epKey, res.daten)
          if (!pruefung.ok) {
            // Nicht verwerfen: Raw behält die Daten, aber es muss auffallen.
            await query(
              `INSERT INTO sync.schema_abweichung (endpunkt, erwartet, tatsaechlich)
               VALUES ($1, $2, $3)`,
              [epKey, JSON.stringify(pruefung.erwartet), JSON.stringify(pruefung.tatsaechlich)])
            log.warn('schema weicht ab', { endpunkt: epKey, von })
          }
        }

        let zeilen = 0
        try {
          zeilen = quelle.art === 'fn'
            ? await fnLaden({
                ep: quelle.ep, markeKey: quelle.markeKey, von, bis, parameter: extra,
                daten: res.daten, httpStatus: res.status, bytes: res.bytes, hash: res.hash, laufId,
                nachladen: posten.nachladen === true,
                zugang: (res as { zugangInfo?: FnZugangInfo }).zugangInfo?.zugang ?? 'sitzung',
              })
            : await laden({
                ep: quelle.ep, von, bis, parameter, daten: res.daten,
                httpStatus: res.status, bytes: res.bytes, hash: res.hash,
                laufId, betriebEncId: posten.betrieb_enc_id ?? null,
              })
        } catch (e) {
          fehler++; stand.fehler++
          /*
           * WAS ALS FEHLER IN FOLGE ZAEHLT (08.12.2026). Ein Ladefehler heisst:
           * die Gegenstelle HAT geantwortet, nur unsere Verarbeitung scheiterte.
           * Bis dahin zaehlte jeder als Erstfehler — in Lauf 227 brachen zehn
           * Lesefehler desselben Kassenblatts (Wirtshaus am Brühl, je ein
           * doppelt eingereihter Posten) die LINA-Spur ab, das Nachladen lief
           * nicht. Jetzt:
           *   - ParseFehler zaehlt NIE: die Seite ist deterministisch dieselbe,
           *     ein Wiederholen sagt nichts ueber LINAs Erreichbarkeit. Eine
           *     abgelaufene Sitzung erkennt der Client vorher (sessionAbgelaufen),
           *     sie kommt hier nicht als Lesefehler an.
           *   - jeder andere Ladefehler zaehlt wie im Abrufpfad nur beim ersten
           *     Auftreten (bekanntKaputt, s. u.).
           */
          const bekannt = e instanceof ParseFehler || posten.versuche > 1 || posten.wiederbelebt > 0
          if (bekannt) stand.wiederholer++
          else { stand.fehlerInFolge++; stand.erstfehler++ }
          // Die Antwort kam, nur das Schreiben scheiterte — sie wäre mit dem
          // Rollback verloren. Vor dem UPDATE, weil die Sicherung am alten
          // letzter_fehler erkennt, ob sie schon da ist (0136).
          const meldung = String(e).slice(0, 2000)
          await rohNachLadefehlerSichern({
            quelle: quelle.art === 'fn' ? 'foodnotify' : 'lina', endpunkt: epKey,
            betriebEncId: quelle.art === 'fn' ? null : posten.betrieb_enc_id ?? null,
            von, bis,
            parameter: quelle.art === 'fn' ? { ...extra, markeKey: quelle.markeKey } : parameter,
            httpStatus: res.status, daten: res.daten, hash: res.hash, bytes: res.bytes, laufId,
            postenId: posten.posten_id, fehler: meldung,
            zugang: quelle.art === 'fn' ? (res as { zugangInfo?: FnZugangInfo }).zugangInfo?.zugang ?? null : null,
          })
          /*
           * NACH LADEFEHLER_MAX_VERSUCHEN ABBRECHEN (0136). Ein Ladefehler
           * haengt an den Daten; vorher wurde er unbegrenzt vertagt (Aalen:
           * 27 Versuche). 'ladefehler' ist endgueltig — nicht 'aufgegeben',
           * das die Wiederbelebung dreimal zurueckholte.
           */
          if (posten.versuche >= config.LADEFEHLER_MAX_VERSUCHE) {
            await query(
              `UPDATE sync.warteschlange
                  SET erledigt_am = now(), in_arbeit_seit = NULL, ergebnis = 'ladefehler',
                      letzter_fehler = $1
                WHERE posten_id = $2`, [meldung, posten.posten_id])
            await protokoll(laufId, epKey, posten, 'fehler', res, quellClient, String(e))
            log.error('posten nach ladefehlern abgebrochen', {
              endpunkt: epKey, von, versuche: posten.versuche, fehler: String(e),
              sicht: 'mart.posten_aufgegeben',
            })
            continue
          }
          // Der erste Fehlschlag nach Minuten (ein voruebergehender Fehler soll
          // keinen Tag kosten), jeder weitere erst in der naechsten Nacht.
          const naechsteNacht = posten.versuche >= 2
          await query(
            `UPDATE sync.warteschlange
                SET in_arbeit_seit = NULL, letzter_fehler = $1,
                    faellig_ab = CASE WHEN $4::boolean
                                      THEN date_trunc('day', now()) + interval '1 day'
                                      ELSE now() + $2::interval END
              WHERE posten_id = $3`,
            [meldung, wiedervorlage(posten.versuche), posten.posten_id, naechsteNacht])
          await protokoll(laufId, epKey, posten, 'fehler', res, quellClient, String(e))
          log.error('laden fehlgeschlagen', {
            endpunkt: epKey, von, fehler: String(e),
            versuch: `${posten.versuche}/${config.LADEFEHLER_MAX_VERSUCHE}`,
          })
          continue
        }

        /*
         * Roh gesichert, aber „keine Daten" (08.12.2026): das Kassenblatt eines
         * geschlossenen Betriebs ohne Umsatztabelle (src/ladenakte/laden.ts).
         * Derselbe Ausgang wie res.art === 'keine_daten' unten.
         */
        if (quelle.art === 'lina' && zeilen === LA_KEINE_DATEN) {
          keineDaten++; stand.keineDaten++; stand.fehlerInFolge = 0
          await query(
            `UPDATE sync.warteschlange
                SET erledigt_am = now(), in_arbeit_seit = NULL, ergebnis = 'keine_daten',
                    letzter_fehler = NULL
              WHERE posten_id = $1`, [posten.posten_id])
          await protokoll(laufId, epKey, posten, 'keine_daten', res, quellClient)
          await fortschritt(anbieter, epKey, von, null, res.dauerMs)
          await standSchreiben(epKey, posten.betrieb_enc_id ?? null, bis, true, null)
          continue
        }

        ok++; stand.ok++; stand.fehlerInFolge = 0
        if (quelle.art === 'lina' && !istBetriebsbericht(epKey)) stand.konzernOk++
        await query(
          // gesperrt_seit raeumt der Erfolg mit ab: ein nachgetragener
          // Anspruch soll die Frist nicht mit sich herumtragen (0075).
          `UPDATE sync.warteschlange
              SET erledigt_am = now(), in_arbeit_seit = NULL, ergebnis = 'ok',
                  letzter_fehler = NULL, gesperrt_seit = NULL
            WHERE posten_id = $1`, [posten.posten_id])
        await protokoll(laufId, epKey, posten, 'ok', res, quellClient, null, zeilen)
        // Eine Kostenstelle, die wieder antwortet, ist nicht mehr „ohne
        // Warenwirtschaft" (0164) — die Probe je FN_ERP_FEHLT_PROBE_TAGE
        // findet das, und hier fällt die Markierung.
        if (quelle.art === 'fn') await erpFehltAufheben(quelle.markeKey, extra)
        if (quelle.art === 'fn' && epKey === 'fn:warenstamm') await warenstammDefektAufheben(quelle.markeKey, extra)
        if (quelle.art === 'fn' && epKey === 'fn:inventuren') await inventurSperreAufheben(quelle.markeKey, extra)
        log.debug('geladen', { endpunkt: epKey, von, zeilen, dauerMs: res.dauerMs })
        await fortschritt(anbieter, epKey, von, zeilen, res.dauerMs)
        await standSchreiben(epKey, posten.betrieb_enc_id ?? null, bis, true, null)
        continue
      }

      // --- Kein Fehler: der Betrieb hat für diesen Bericht nichts --------
      if (res.art === 'keine_daten') {
        keineDaten++; stand.keineDaten++; stand.fehlerInFolge = 0
        await query(
          `UPDATE sync.warteschlange
              SET erledigt_am = now(), in_arbeit_seit = NULL, ergebnis = 'keine_daten'
            WHERE posten_id = $1`, [posten.posten_id])
        await protokoll(laufId, epKey, posten, 'keine_daten', res, quellClient)
        // Auch hier eine Zeile: eine lange Strecke ohne Daten (geschlossener
        // Betrieb, Zeitraum vor der Eroeffnung) ist sonst wieder Stille.
        await fortschritt(anbieter, epKey, von, null, res.dauerMs)
        // `keine_daten` ist ein gelungener Aufruf, kein Fehler (AGENTS.md).
        // Er schiebt den Stand vor, sonst sieht ein geschlossener Betrieb
        // in `sync.fortschritt` aus wie einer, den wir nicht erreichen.
        await standSchreiben(epKey, posten.betrieb_enc_id ?? null, bis, true, null)
        continue
      }

      /**
       * --- Zugang gesperrt: aufhören, nicht durchhalten -------------------
       *
       * Der Posten ist in Ordnung, der Zugang nicht. Deshalb wird er weder
       * aufgegeben noch mit einem verbrauchten Versuch belastet — `versuche`
       * geht zurück, sonst wäre er nach vier Sperren dauerhaft weg, ohne je
       * an LINA gescheitert zu sein.
       *
       * Und der Lauf endet hier. Ohne das liefen bis zu ABBRUCH_NACH_FEHLERN
       * weitere Anfragen gegen ein System, das gerade „nein" gesagt hat.
       */
      /**
       * --- FoodNotify gesperrt: nur die Marke ruht, der Lauf läuft weiter --
       *
       * Der globale Sperrpfad darunter legt den GANZEN Importer still — für
       * LINA richtig (es gibt nur den einen Zugang), für FoodNotify falsch:
       * ein falsches Passwort bei Aposto darf weder LINA noch die anderen
       * drei Marken anhalten.
       *
       * Stattdessen werden alle offenen Posten der Marke vertagt. Die Frist
       * ist dieselbe wie bei der globalen Sperre (48 h bei Anmeldefehlern,
       * 24 h sonst, Retry-After gewinnt) — Regel 7 bleibt gewahrt: der
       * nächste Anmeldeversuch kommt frühestens nach der Frist, nicht beim
       * nächsten Stundenlauf. Im laufenden Prozess verhindert zusätzlich
       * die Sperre je Marke im FnClient jeden weiteren Versuch.
       */
      /**
       * --- 403 sperrt eine RESSOURCE, nicht ein KONTO ---------------------
       *
       * Am 03.08.2026 gemessen: Kostenstelle 11805 antwortet dem
       * Enchilada-Zugang mit 403, dieselbe Anmeldung holt 10059 und 10064
       * unmittelbar danach fehlerfrei. FoodNotify betreibt in einem Mandanten
       * auch Betriebe, die uns nicht gehoeren — 403 heisst dort „diese
       * Kostenstelle nicht", nicht „dieser Zugang nicht".
       *
       * Behandelt wurde es trotzdem wie eine Kontosperre: 584 offene Posten
       * der Marke lagen 24 Stunden still wegen EINER Kostenstelle. Das ist
       * der teuerste Fehler dieser Art — ein einzelner fehlender Anspruch
       * legt einen ganzen Backfill lahm.
       *
       * Jetzt ruht nur der Posten. 24 Stunden statt Aufgeben, weil ein
       * Anspruch nachgetragen werden kann und ein Aufruf am Tag nichts
       * kostet. `fehlerInFolge++` ist die Gegenprobe: sagt der Zugang
       * WIRKLICH ueberall nein, stoppt der Lauf nach ABBRUCH_NACH_FEHLERN —
       * dann liegt es am Konto und nicht an einer Kostenstelle.
       *
       * 429 bleibt marken-weit: „zu schnell" gilt fuer den Zugang, nicht
       * fuer die Ressource.
       *
       * --- UND SEIT 0075 MIT EINEM ENDE -----------------------------------
       *
       * Der Zweig oben war richtig gedacht und lief trotzdem unbegrenzt:
       * `posten_holen()` zaehlt `versuche` hoch, dieser Zweig zaehlt es
       * wieder herunter, netto ±0 pro Tag. Posten 28629 (Enchilada, erpId
       * 11805, „Layer-Chemie Testbetrieb") lag vom 02.08. bis zum 14.08.2026
       * darin und stand immer noch auf `versuche = 0` — waehrend er ueber
       * `liste_vollstaendig` alle 60 Enchilada-Monatszeilen der Ladestands-
       * karte auf „unvollstaendig" faerbte.
       *
       * `gesperrt_seit` ist der Fakt, der gefehlt hat: seit wann sagt die
       * Quelle nein. Nach SPERRE_AUFGEBEN_TAGE wird der Posten geschlossen —
       * mit `kein_zugriff` und nicht mit `aufgegeben`, weil
       * `aufgegebeneWiederbeleben()` ihn sonst dreimal zurueckholte, um
       * dreimal dasselbe 403 zu bekommen.
       *
       * DIE GEGENPROBE, DAMIT KEIN KONTOPROBLEM ALS QUELLENGRENZE ENDET:
       * geschlossen wird nur, wenn derselbe Endpunkt derselben Marke in den
       * letzten 24 Stunden irgendwo ein `ok` hatte. Sagt der Zugang ueberall
       * nein, bleibt der Posten liegen und der Lauf stoppt wie gehabt nach
       * ABBRUCH_NACH_FEHLERN.
       */
      if (res.art === 'gesperrt' && res.sperrArt === 'http_403' && quelle.art === 'fn') {
        /**
         * Der Sammelaufruf der Inventuren (0169): EINE verweigerte erpId laesst
         * alle scheitern. Einzeln nachfragen, die gesperrte markieren, den
         * Posten ohne sie weiterlaufen lassen (src/foodnotify/inventur_zugriff.ts).
         */
        if (epKey === 'fn:inventuren') {
          const marke = quelle.marke
          const ausgeklammert = await inventurSammelaufrufReparieren(
            posten.posten_id, quelle.markeKey, extra,
            erpId => fnClient.holen(fnEndpunkt('fn:inventuren'), marke, { erpIds: erpId, seite: '1' }))
          if (ausgeklammert) {
            await protokoll(laufId, epKey, posten, 'uebersprungen', res, quellClient,
              `${res.fehler} — Kostenstelle(n) ohne Zugriff ausgeklammert: ${ausgeklammert.join(', ')}`)
            uebersprungen++
            log.warn('inventuren: kostenstelle ohne zugriff ausgeklammert, sammelaufruf läuft ohne sie weiter', {
              marke, erpIds: ausgeklammert, sicht: 'mart.fn_zulauf_marke',
            })
            continue
          }
        }
        const bisWann = res.wartenBis
          ?? new Date(Date.now() + config.SPERRE_PAUSE_STUNDEN * 3_600_000)
        const sperrstand = await eine<{ tage: number; quelle_antwortet: boolean }>(
          `UPDATE sync.warteschlange w
              SET in_arbeit_seit = NULL, versuche = greatest(0, versuche - 1),
                  letzter_fehler = $2, faellig_ab = $1::timestamptz,
                  gesperrt_seit = coalesce(w.gesperrt_seit, now())
            WHERE w.posten_id = $3
        RETURNING EXTRACT(epoch FROM (now() - w.gesperrt_seit)) / 86400 AS tage,
                  EXISTS (SELECT 1 FROM sync.aufgabe a
                           WHERE a.endpunkt = w.endpunkt
                             AND a.marke_key IS NOT DISTINCT FROM w.marke_key
                             AND a.status = 'ok'
                             AND a.beendet_am > now() - interval '24 hours')
                    AS quelle_antwortet`,
          [bisWann, res.fehler.slice(0, 2000), posten.posten_id])

        const tage = Number(sperrstand?.tage ?? 0)
        if (tage >= config.SPERRE_AUFGEBEN_TAGE && sperrstand?.quelle_antwortet) {
          await query(
            `UPDATE sync.warteschlange
                SET erledigt_am = now(), in_arbeit_seit = NULL, ergebnis = 'kein_zugriff',
                    letzter_fehler = $2
              WHERE posten_id = $1`,
            [posten.posten_id,
             `${res.fehler.slice(0, 1800)} — seit ${Math.floor(tage)} Tagen abgelehnt, `
             + `waehrend derselbe Endpunkt derselben Marke antwortet. Als Quellengrenze `
             + `geschlossen, siehe mart.posten_ohne_zugriff.`])
          await protokoll(laufId, epKey, posten, 'uebersprungen', res, quellClient, res.fehler)
          uebersprungen++
          // KEIN fehlerInFolge++: das hier ist eine beantwortete Frage und
          // kein Fehlschlag. Hochzaehlen hiesse, dass ein Aufraeumen den
          // Lauf abbrechen kann.
          log.warn('foodnotify 403 dauerhaft — posten als kein_zugriff geschlossen', {
            marke: quelle.marke, endpunkt: epKey, parameter: posten.parameter,
            tage: Math.floor(tage), sicht: 'mart.posten_ohne_zugriff',
          })
          continue
        }

        await protokoll(laufId, epKey, posten, 'uebersprungen', res, quellClient, res.fehler)
        uebersprungen++
        stand.fehlerInFolge++
        log.warn('foodnotify 403 auf einer ressource — nur dieser posten ruht', {
          marke: quelle.marke, endpunkt: epKey, parameter: posten.parameter,
          fehlerInFolge: stand.fehlerInFolge, vertagtBis: bisWann, gesperrtSeitTagen: Math.floor(tage),
          schliesstNach: config.SPERRE_AUFGEBEN_TAGE,
          quelleAntwortet: sperrstand?.quelle_antwortet ?? null,
        })
        continue
      }

      if (res.art === 'gesperrt' && quelle.art === 'fn') {
        const stunden = res.sperrArt === 'anmeldung'
          ? config.SPERRE_ANMELDUNG_STUNDEN : config.SPERRE_PAUSE_STUNDEN
        const bisWann = res.wartenBis ?? new Date(Date.now() + stunden * 3_600_000)
        /**
         * DIESER UPDATE GILT NUR, SOLANGE ES EINE FoodNotify-SCHLEIFE GIBT.
         *
         * Er setzt `in_arbeit_seit = NULL` fuer ALLE offenen Posten der Marke,
         * nicht nur fuer den eigenen. Bei einer FN-Schleife ist das
         * unschaedlich: reserviert ist ohnehin nur der Posten in der Hand.
         * Wer FoodNotify spaeter je Marke aufteilt, stiehlt damit dem
         * Nachbarn die Reservierung — derselbe Posten wuerde ein zweites Mal
         * gezogen. Dann muss die Bedingung auf `posten_id` eingeschraenkt
         * oder `in_arbeit_seit` aus dem SET herausgenommen werden.
         *
         * Dem LINA-Worker kann er nichts anhaben: `marke_key = $4` ist fuer
         * `marke_key IS NULL` nie wahr, und mit `posten_holen` verklemmt er
         * nicht, weil das dank FOR UPDATE SKIP LOCKED nie wartet.
         */
        await query(
          `UPDATE sync.warteschlange
              SET in_arbeit_seit = NULL,
                  faellig_ab = greatest(faellig_ab, $1::timestamptz),
                  letzter_fehler = CASE WHEN posten_id = $3 THEN $2 ELSE letzter_fehler END,
                  versuche = CASE WHEN posten_id = $3 THEN greatest(0, versuche - 1) ELSE versuche END
            WHERE marke_key = $4 AND erledigt_am IS NULL`,
          [bisWann, res.fehler.slice(0, 2000), posten.posten_id, quelle.markeKey])
        await protokoll(laufId, epKey, posten, 'uebersprungen', res, quellClient, res.fehler)
        log.error('foodnotify-marke gesperrt — ihre posten sind vertagt, der lauf läuft weiter', {
          marke: quelle.marke, art: res.sperrArt, status: res.status,
          fehler: res.fehler, vertagtBis: bisWann,
        })
        // Kein fehlerInFolge++: der Posten ist in Ordnung, der Zugang nicht.
        continue
      }

      if (res.art === 'gesperrt') {
        await query(
          `UPDATE sync.warteschlange
              SET in_arbeit_seit = NULL, versuche = greatest(0, versuche - 1),
                  letzter_fehler = $1
            WHERE posten_id = $2`, [res.fehler.slice(0, 2000), posten.posten_id])
        stand.reserviert = null
        await protokoll(laufId, epKey, posten, 'uebersprungen', res, quellClient, res.fehler)

        const bis = await eine<{ bis: Date }>(
          `SELECT sync.sperre_setzen($1, $2, $3, $4, $5, $6, $7) AS bis`,
          [res.sperrArt,
           res.sperrArt === 'anmeldung' ? config.SPERRE_ANMELDUNG_STUNDEN : config.SPERRE_PAUSE_STUNDEN,
           res.status, epKey, res.fehler.slice(0, 2000), laufId,
           res.wartenBis ?? null])

        /**
         * DIESE SPERRE BEENDET BEIDE SCHLEIFEN, nicht nur die eigene.
         *
         * `sync.zugangssperre` ist global — `sperre_aktiv()` kennt keine
         * Anbieterspalte, und `workerLauf()` fragt sie beim Start fuer beide
         * Anbieter ab, BEVOR irgendein Netzkontakt entsteht. Liefe FoodNotify
         * hier weiter, arbeitete er unter einer Sperre, die ihn beim naechsten
         * Start ohnehin abweist: der Lauf widerspraeche seiner eigenen
         * Startpruefung.
         *
         * Fachlich sauberer waere eine Sperre je Anbieter — FoodNotifys Daten
         * sind von LINAs Zugang unberuehrt. Das ist eine eigene Entscheidung
         * mit eigener Migration und steht in docs/offene-punkte.md; sie hier
         * nebenbei zu treffen, hiesse die Startpruefung und diesen Zweig
         * auseinanderlaufen zu lassen.
         */
        laufAbbruch = `der ${NAME[anbieter]}-Zugang gesperrt ist (${res.sperrArt})`
        stand.status = 'abgebrochen'
        stand.notiz = `Zugang gesperrt (${res.sperrArt}) — Pause bis ${bis?.bis?.toISOString() ?? '?'}`
        log.error('ZUGANG GESPERRT — Lauf wird beendet', {
          anbieter,
          art: res.sperrArt,
          status: res.status,
          fehler: res.fehler,
          pausiertBis: bis?.bis,
          naechsteSchritte: 'im Browser prüfen, ob der Zugang noch geht. Danach: ' +
                            "SELECT sync.sperre_aufheben('name');",
        })
        break
      }

      /**
       * --- Betriebsbericht: Fenster zu gross → halbieren --------------------
       *
       * LINA beantwortet einen Monatsaufruf von 96, 86 und 113 nach rund einer
       * Minute mit 504 und einer 970-kB-HTML-Fehlerseite; sieben Tage laufen
       * in 2,9 s, vierzehn in 31,9 s (Vermessung 22.09.2026). Bei einem
       * umsatzstarken Betrieb kann schon eine Woche zu viel sein. Denselben
       * Minutenaufruf viermal zu wiederholen, waere genau das Zuballern, das
       * E8 ausschliesst. Also: das Fenster teilen, den Posten als
       * `fenster_zu_gross` schliessen (sichtbar in sync.warteschlange.ergebnis
       * und in sync.aufgabe), und die beiden Haelften reihen sich mit
       * derselben Prioritaet ein. Ein einzelner Tag laesst sich nicht teilen —
       * der faellt unten in den gewoehnlichen Fehlerpfad (Wiedervorlage,
       * nach MAX_VERSUCHE aufgegeben, mart.posten_aufgegeben).
       *
       * Unser eigenes Zeitlimit (ANFRAGE_TIMEOUT_MS) zaehlt wie ein 504: es
       * liegt in derselben Groessenordnung wie LINAs Gateway (~60 s), und wer
       * zuerst aufgibt, ist Zufall.
       *
       * ZAEHLT ALS FEHLER IN FOLGE, NICHT ALS ERSTFEHLER. Eine Serie von 504
       * heisst, dass LINA sich quaelt — dann soll die Notbremse greifen. Den
       * Lauf `teilweise` zu faerben waere dagegen falsch: das Teilen ist die
       * vorgesehene Antwort, kein Befund.
       */
      if (quelle.art === 'lina' && istBetriebsbericht(epKey) && res.art === 'fehler'
          && (res.status === 504 || res.zeitueberschreitung) && von < bis) {
        const tage = Math.round((Date.parse(bis) - Date.parse(von)) / 86_400_000) + 1
        const mitte = new Date(Date.parse(von) + (Math.floor(tage / 2) - 1) * 86_400_000)
          .toISOString().slice(0, 10)
        const zweite = new Date(Date.parse(mitte) + 86_400_000).toISOString().slice(0, 10)
        await query(
          `INSERT INTO sync.warteschlange
             (endpunkt, betrieb_enc_id, zeitraum_von, zeitraum_bis, prioritaet, parameter, nachladen)
           SELECT $1, $2, h.von, h.bis, $3, $4::jsonb, $9
             FROM (VALUES ($5::date, $6::date), ($7::date, $8::date)) AS h(von, bis)
           ON CONFLICT DO NOTHING`,
          // Die Hälften erben `nachladen` (0116): eine geteilte Woche aus der
          // Historie bleibt Historie und rutscht nicht ins Tagesgeschäft.
          [epKey, posten.betrieb_enc_id, posten.prioritaet, JSON.stringify(posten.parameter ?? {}),
           von, mitte, zweite, bis, posten.nachladen === true])
        await query(
          `UPDATE sync.warteschlange
              SET erledigt_am = now(), in_arbeit_seit = NULL, ergebnis = 'fenster_zu_gross',
                  letzter_fehler = $1
            WHERE posten_id = $2`,
          [`${res.fehler.slice(0, 1500)} — geteilt in ${von}..${mitte} und ${zweite}..${bis}`,
           posten.posten_id])
        uebersprungen++
        stand.fehlerInFolge++
        await protokoll(laufId, epKey, posten, 'uebersprungen', res, quellClient,
          `${res.fehler} — Fenster geteilt`)
        log.warn('betriebsbericht: fenster zu gross — geteilt', {
          endpunkt: epKey, betrieb: posten.betrieb_enc_id, von, bis, tage,
          status: res.status, zeitueberschreitung: res.zeitueberschreitung ?? false,
          fehlerInFolge: stand.fehlerInFolge,
        })
        continue
      }

      // --- Fehler -------------------------------------------------------
      /**
       * NUR ERSTFEHLER ZAEHLEN ALS „FEHLER IN FOLGE" (01.09.2026).
       *
       * Ein Posten, den die Schlange schon als gescheitert kennt — eine
       * Wiedervorlage (`versuche > 1`) oder ein wiederbelebter (`wiederbelebt
       * > 0`) —, beweist mit seinem naechsten Scheitern nichts Neues ueber
       * den ANBIETER. Dieselbe Unterscheidung, die der 403-Zweig weiter oben
       * trifft: der Posten ist kaputt, nicht der Zugang.
       *
       * Der Anlass, gemessen: die Laeufe 108–110 brachen alle drei ab, weil
       * `aufgegebeneWiederbeleben()` zehn Posten mit deterministischem
       * HTTP 500 zurueckholte und `posten_holen()` sie (aelteste Daten,
       * `zeitraum_von DESC`) zwangslaeufig hintereinander ans Spurende
       * sortierte — exakt ABBRUCH_NACH_FEHLERN Fehler in Folge, jede Nacht.
       * Ein echter Ausfall der Gegenstelle erzeugt dagegen massenhaft
       * ERSTfehler und erreicht die Notbremse weiterhin.
       *
       * Zweierlei bewusst:
       *   - `bekanntKaputt` setzt den Zaehler NICHT zurueck. Keine neue
       *     Information unterbricht keine Serie — ein bekannt kaputter
       *     Posten zwischen zehn echten Erstfehlern rettet den Lauf nicht.
       *   - Zwei Pfade lassen einen faktischen Erstversuch als bekannt
       *     gelten und machen die Bremse damit UNempfindlicher, nie
       *     empfindlicher: `sync.haengende_posten_freigeben()` setzt
       *     `versuche` nicht zurueck, und der Catch-all unten verbraucht
       *     bei einem Datenbankfehler einen Versuch.
       */
      /**
       * HTTP 404 AUF EINEN REZEPTABRUF (0132, Review 15.10.2026): eine Aussage
       * ueber das Rezept (vermutlich in FoodNotify geloescht), kein Fehler des
       * Abrufs. Als 'aufgegeben' holte aufgegebeneWiederbeleben() den Posten
       * dreimal zurueck — bis zu acht Aufrufe je Umlauf —, und er stuende fuer
       * immer in mart.posten_aufgegeben. Stattdessen: 'nicht_gefunden', nicht
       * wiederbelebbar, und am Rezept core.rezept.fehlt_seit (sichtbar in
       * mart.rezept_stand und mart.rezept_position). Ein spaeterer Erfolg setzt
       * fehlt_seit zurueck; der Umlauf fragt hoechstens einmal je
       * REZEPT_UMLAUF_TAGE nach. Zaehlt NICHT als Erstfehler: ein geloeschtes
       * Rezept sagt nichts ueber den Anbieter.
       *
       * ABER NICHT JEDES 404 (18.11.2026): FoodNotify antwortet auch auf einen
       * fehlenden Pflichtparameter mit 404 („Dieser Wert sollte nicht leer
       * sein."). Traegt res.anfrageFehler einen Wert, faellt der Posten unten
       * in den gewoehnlichen Fehlerpfad — 'aufgegeben' mit dem Text, Erstfehler,
       * das Rezept bleibt unberuehrt. Sonst saehe ein geaenderter Pflicht-
       * parameter aus wie die Loeschung aller Rezepte (Regel 10).
       */
      if (quelle.art === 'fn' && alsNichtGefundenVerbuchen(epKey, res)) {
        uebersprungen++
        await rezeptNichtGefunden(posten.posten_id, quelle.markeKey, extra.rezeptId, res.fehler)
        log.warn('rezept bei foodnotify nicht gefunden (404) — posten geschlossen', {
          endpunkt: epKey, rezeptId: extra.rezeptId, markeKey: quelle.markeKey,
        })
        await protokoll(laufId, epKey, posten, 'uebersprungen', res, quellClient, res.fehler)
        continue
      }

      /**
       * „No Erp Found!" (0164): die Kostenstelle hat bei FoodNotify keine
       * Warenwirtschaft mehr. Eine Antwort, kein Fehler des Abrufs — als
       * 'aufgegeben' stand sie nach drei Wiederbelebungen als „fehlt
       * dauerhaft" in der Nachtmeldung (neun Kostenstellen seit 12./13.11.2026).
       * Zaehlt NICHT als Erstfehler. Die Kostenstelle wird markiert und nur
       * noch je FN_ERP_FEHLT_PROBE_TAGE eingereiht (src/foodnotify/erp_fehlt.ts).
       */
      if (quelle.art === 'fn' && istErpFehlt(res.fehler)
          && await erpFehltVerbuchen(posten.posten_id, quelle.markeKey, extra, res.fehler)) {
        uebersprungen++
        log.warn('foodnotify: kostenstelle ohne warenwirtschaft — posten geschlossen', {
          endpunkt: epKey, erpId: extra.erpId, markeKey: quelle.markeKey, sicht: 'mart.kostenstelle_ohne_erp',
        })
        await protokoll(laufId, epKey, posten, 'uebersprungen', res, quellClient, res.fehler)
        continue
      }

      /**
       * Warenstamm mit Datenfehler bei FoodNotify (0167): HTTP 500
       * „NonUniqueResultException" auf fn:warenstamm — jede Nacht dieselbe
       * Antwort (Bar Enchilada Augsburg, 10262). Wie „No Erp Found": die
       * Kostenstelle wird markiert, der Posten schliesst als 'quelle_defekt',
       * der Einreihweg probt einmal je FN_WARENSTAMM_DEFEKT_PROBE_TAGE.
       * Zaehlt NICHT als Erstfehler (src/foodnotify/warenstamm_defekt.ts).
       */
      if (quelle.art === 'fn' && istWarenstammDefekt(epKey, res.status, res.fehler)
          && await warenstammDefektVerbuchen(posten.posten_id, quelle.markeKey, extra, res.fehler)) {
        uebersprungen++
        log.warn('foodnotify: warenstamm mit datenfehler — posten geschlossen', {
          endpunkt: epKey, erpId: extra.erpId, markeKey: quelle.markeKey, sicht: 'mart.warenstamm_stand',
        })
        await protokoll(laufId, epKey, posten, 'uebersprungen', res, quellClient, res.fehler)
        continue
      }

      const bekanntKaputt = posten.versuche > 1 || posten.wiederbelebt > 0
      if (bekanntKaputt) stand.wiederholer++
      else { stand.fehlerInFolge++; stand.erstfehler++ }
      /*
       * NACHTTAKT fuer fn:bestellpositionen mit HTTP 500 (10.09.2026). Der
       * 500 dieser Ressource haelt Tage an, nicht Minuten: 287 von 318
       * betroffenen Bestellungen kamen spaeter doch — alle erst am Tag 9–11,
       * nach drei Fehlnaechten, Aufgeben und einer Woche bis zur
       * Wiederbelebung. Minuten-Wiedervorlagen verbrauchen an so einem
       * Posten nur Versuche; eine Wiedervorlage je Nacht, FN_POSITIONEN_
       * MAX_NAECHTE Naechte lang, holt die Positionen, sobald FoodNotify sie
       * hergibt, und kostet hoechstens einen Aufruf je Nacht und Bestellung.
       */
      const nachtTakt = quelle.art === 'fn' && epKey === 'fn:bestellpositionen' && res.status === 500
      const maxVersuche = nachtTakt ? config.FN_POSITIONEN_MAX_NAECHTE : config.MAX_VERSUCHE
      const aufgeben = !res.wiederholbar || posten.versuche >= maxVersuche
      if (aufgeben) {
        /*
         * Aufgegeben zaehlt als `uebersprungen`, nicht als `fehler` — so
         * steht es auch in sync.aufgabe (protokoll() unten). Bis zum
         * 10.09.2026 zaehlte der Posten in BEIDE Spalten: sync.lauf meldete
         * 11 Fehler und 11 Uebersprungene fuer dieselben elf Posten, waehrend
         * sync.aufgabe null Fehler fuehrte.
         */
        uebersprungen++
        await query(
          `UPDATE sync.warteschlange
              SET erledigt_am = now(), in_arbeit_seit = NULL, ergebnis = 'aufgegeben',
                  letzter_fehler = $1
            WHERE posten_id = $2`, [res.fehler.slice(0, 2000), posten.posten_id])
        log.error('posten aufgegeben', { endpunkt: epKey, von, versuche: posten.versuche, fehler: res.fehler })
        await standSchreiben(epKey, posten.betrieb_enc_id ?? null, null, false, null)
      } else {
        fehler++; stand.fehler++
        const frist = nachtTakt ? '1 day' : wiedervorlage(posten.versuche)
        await query(
          `UPDATE sync.warteschlange
              SET in_arbeit_seit = NULL, letzter_fehler = $1,
                  faellig_ab = CASE WHEN $4::boolean
                                    THEN date_trunc('day', now()) + interval '1 day'
                                    ELSE now() + $2::interval END
            WHERE posten_id = $3`,
          [res.fehler.slice(0, 2000), frist, posten.posten_id, nachtTakt])
        log.warn('wiedervorlage', {
          endpunkt: epKey, von, versuche: posten.versuche, fehler: res.fehler,
          takt: nachtTakt ? `naechste Nacht (${posten.versuche}/${maxVersuche})` : frist,
        })
        // Genau diese Frist ist die „Selbstdrosselung dieser Kombination",
        // die `sync.fortschritt.pausiert_bis` seit Migration 0005 meint.
        await standSchreiben(epKey, posten.betrieb_enc_id ?? null, null, false, frist)
      }
      await protokoll(laufId, epKey, posten, aufgeben ? 'uebersprungen' : 'fehler', res, quellClient, res.fehler)
      } catch (e) {
        /**
         * Das Netz unter dem Netz: hierher kommt alles, was die Zweige oben
         * nicht selbst abgefangen haben — ein Datenbankfehler beim Quittieren,
         * ein unerwarteter Zustand, ein Fehler im Fehlerpfad.
         *
         * Die Reservierung wird freigegeben, damit der Posten nicht bis zur
         * Stundengrenze von `haengende_posten_freigeben()` blockiert bleibt.
         * Auch das kann scheitern, wenn die Datenbank weg ist — dann greift
         * eben die Stundengrenze. Deshalb best effort und kein weiterer Wurf:
         * ein zweiter Fehler an dieser Stelle würde genau den Abbruch
         * auslösen, den dieser Block verhindern soll.
         */
        fehler++; stand.fehler++; stand.fehlerInFolge++; stand.erstfehler++
        log.error('posten abgebrochen', {
          anbieter, endpunkt: posten.endpunkt, postenId: posten.posten_id,
          fehlerInFolge: stand.fehlerInFolge, fehler: String(e).slice(0, 300),
        })
        await query(
          `UPDATE sync.warteschlange
              SET in_arbeit_seit = NULL, letzter_fehler = $1,
                  faellig_ab = now() + $2::interval
            WHERE posten_id = $3`,
          [String(e).slice(0, 2000), wiedervorlage(posten.versuche ?? 1), posten.posten_id],
        ).catch(() => log.error('konnte den Posten nicht freigeben — greift erst die Stundengrenze',
                                { postenId: posten.posten_id }))
      } finally {
        stand.reserviert = null
      }
    }
  }

  /**
   * DIE HANDGRIFFE, MIT DENEN EINE PHASE ENDET — seit 0116 aufgeteilt.
   *
   * Bis zum 23.09.2026 stand hier EIN Zusammenführpunkt am Ende des Laufs:
   * beide Schleifen, `allSettled`, Status, Notiz, fertig. Jetzt endet der
   * Import zweimal (nach Phase A und nach Phase C), und dazwischen rechnet
   * sync.ts die Ableitungen. Was den LAUF abschließt (Status, Notiz, Sperre),
   * steht deshalb in `abschliessen()`; was eine PHASE abschließt, in der
   * jeweiligen Methode.
   *
   * `scheitern()` ist der frühere `catch`-Zweig: ohne ihn würde ein
   * abgestürzter Lauf als 'ok' verbucht (26.07.2026: `mart.sync_status` zeigte
   * 'ok' mit aufgaben_fehler 1 bei einem Lauf, der an einem Datenbankfehler
   * gestorben war).
   */
  let tagesgeschaeftGelaufen = false
  let geschlossen = false

  const aufraeumen = async () => {
    // Handler wieder abmelden: workerLauf kann mehrfach im selben Prozess
    // laufen (Tests), und hängengebliebene Listener wären ein Leck.
    for (const [signal, fn] of behandler) process.off(signal, fn)
    await sperreFreigeben()
  }

  const scheitern = async (e: unknown) => {
    if (geschlossen) return
    geschlossen = true
    status = 'fehlgeschlagen'
    notiz = `Lauf abgebrochen: ${String(e).slice(0, 500)}`
    await laufFortschreiben(status, notiz)
    log.error('lauf abgebrochen', { laufId, fehler: String(e).slice(0, 300) })
    await aufraeumen()
  }

  /** Wirft der erste abgelehnte Zweig — aber erst, nachdem alle zu Ende kamen. */
  const zusammenfuehren = async (ausgang: PromiseSettledResult<void>[]) => {
    const geplatzt = ausgang.find(e => e.status === 'rejected')
    if (geplatzt && geplatzt.status === 'rejected') {
      await scheitern(geplatzt.reason)
      throw geplatzt.reason
    }
  }

  const phasenErgebnis = (staende: Anbieterstand[]): PhasenErgebnis => ({
    posten: staende.reduce((n, st) => n + st.ok + st.keineDaten + st.fehler, 0),
    konzernOk: staende.reduce((n, st) => n + st.konzernOk, 0),
    abgebrochen: staende.some(st => st.status === 'abgebrochen'),
  })

  /**
   * PHASE A — das Tagesgeschäft, beide Spuren nebeneinander.
   *
   * `allSettled` und nicht `all`: `all` lehnt beim ersten Fehler ab und
   * liesse die andere Schleife weiterlaufen, während der Lauf schon als
   * gescheitert geschlossen wird — ein Lauf, der fertig aussieht und
   * weiterarbeitet (dieselbe Klasse Fehler wie Migration 0081, nur am
   * anderen Ende).
   *
   * Am Ende ein ZWISCHENSTAND in `sync.lauf`: Zähler und `tagesgeschaeft_bis`
   * — Status und Notiz bleiben offen, der Lauf steht weiter auf `laeuft`.
   * Stirbt der Prozess in Phase B oder C, schließt ihn der nächste Start mit
   * den Zählern aus `sync.aufgabe` (`verwaisteLaeufeSchliessen()`).
   */
  const tagesgeschaeft = async (): Promise<PhasenErgebnis> => {
    if (tagesgeschaeftGelaufen || geschlossen) throw new Error('Phase A läuft je Lauf genau einmal')
    tagesgeschaeftGelaufen = true
    const ausgang = await Promise.allSettled(
      ANBIETER.map(a => schleife(a, 'tagesgeschaeft', jeAnbieter[a])))
    await zusammenfuehren(ausgang)
    await query(
      `UPDATE sync.lauf
          SET tagesgeschaeft_bis = now(),
              aufgaben_gesamt = $1, aufgaben_ok = $2, aufgaben_fehler = $3,
              aufgaben_uebersprungen = $4
        WHERE lauf_id = $5`,
      [ok + keineDaten + fehler, ok, fehler, uebersprungen, laufId]).catch(() => {})
    const e = phasenErgebnis(ANBIETER.map(a => jeAnbieter[a]))
    log.info('phase a fertig — tagesgeschaeft geladen', {
      laufId, posten: e.posten,
      lina: `${jeAnbieter.lina.notiz ?? 'ohne Befund'} (${jeAnbieter.lina.ok + jeAnbieter.lina.keineDaten + jeAnbieter.lina.fehler} Posten)`,
      fn: `${jeAnbieter.fn.notiz ?? 'ohne Befund'} (${jeAnbieter.fn.ok + jeAnbieter.fn.keineDaten + jeAnbieter.fn.fehler} Posten)`,
      budgetUebrig: client.budgetUebrig,
    })
    return e
  }

  /** Das Ende von Phase B, gestempelt — die Frische der Dashboards. */
  const ableitungenFertig = async () => {
    if (geschlossen) return
    await query(`UPDATE sync.lauf SET ableitungen_bis = now() WHERE lauf_id = $1`, [laufId])
      .catch(e => log.warn('ableitungen_bis nicht gestempelt', { fehler: String(e).slice(0, 200) }))
  }

  /**
   * Was nach Phase C noch nachzuladen ist — die Zahl, an der man sieht, ob
   * der Backfill läuft (harte Regel 10).
   *
   * Betriebsberichte zählen nicht mit, solange die Notbremse sie abschaltet:
   * das ist eine Entscheidung, kein Rückstand, und ein Alarm, der wegen einer
   * Entscheidung jede Nacht schlägt, wird nicht mehr gelesen. Die Notiz sagt
   * es trotzdem.
   */
  const nachladenMessen = async () => {
    const r = await eine<{ offen: number; faellig: number }>(
      `SELECT count(*)::int AS offen,
              count(*) FILTER (WHERE faellig_ab <= now())::int AS faellig
         FROM sync.warteschlange
        WHERE erledigt_am IS NULL AND marke_key IS NULL AND nachladen
          AND ($1 OR endpunkt NOT LIKE 'getReport:%')`,
      [config.BETRIEBSBERICHT_JE_LAUF > 0])
    return { offen: Number(r?.offen ?? 0), faellig: Number(r?.faellig ?? 0) }
  }

  /**
   * PHASE C — das Nachladen. Nur die LINA-Spur, derselbe Client, derselbe
   * Takt (harte Regel 3), dasselbe Tagesbudget: Phase A hat es zuerst
   * bekommen, hier läuft, was übrig ist.
   *
   * ~~FoodNotify läuft hier NICHT noch einmal.~~ Seit 0132 (Entscheidung
   * Eugene, 15.10.2026) läuft die FoodNotify-Spur hier mit, für alles mit
   * nachladen = true — heute nur der erste Abzug und der Umlauf der
   * Rezepte. Derselbe FnClient, derselbe Takt, dasselbe FN_TAGESBUDGET.
   *
   * NICHT GESTARTET wird Phase C, wenn die LINA-Spur in Phase A abgebrochen
   * ist (Signal, Zugangssperre, Fehlerserie): eine Fehlerserie von vor
   * zwölf Minuten ist kein Grund, es gleich wieder zu versuchen — dieselbe
   * Vorsicht wie ABBRUCH_NACH_FEHLERN selbst. Der Grund steht in der Notiz.
   */
  const nachladen = async (): Promise<PhasenErgebnis> => {
    if (geschlossen) return phasenErgebnis([])
    if (!tagesgeschaeftGelaufen) throw new Error('Phase C erst nach Phase A')
    if (nachladenGelaufen) throw new Error('Phase C läuft je Lauf genau einmal')
    nachladenGelaufen = true
    nachladenBeginn = new Date()
    const nichtGestartet = abbruchSignal ? `Signal ${abbruchSignal}`
      : laufAbbruch ? laufAbbruch
      : jeAnbieter.lina.status === 'abgebrochen' ? 'die LINA-Spur ist im Tagesgeschaeft abgebrochen'
      : null
    /*
     * FoodNotify (seit 0132): nur, wenn der Notschalter an ist und die Spur
     * im Tagesgeschäft nicht abgebrochen ist. Sie startet unabhängig von
     * LINA — eine LINA-Fehlerserie ist kein Grund, FoodNotify anzuhalten.
     */
    const fnNichtGestartet = abbruchSignal ? `Signal ${abbruchSignal}`
      : laufAbbruch ? laufAbbruch
      : config.REZEPTE_NACHLADEN === 0 ? 'REZEPTE_NACHLADEN = 0 (Notschalter)'
      : jeAnbieter.fn.status === 'abgebrochen' ? 'die FoodNotify-Spur ist im Tagesgeschaeft abgebrochen'
      : null
    if (nichtGestartet) nachladeStand.notiz = `nicht gestartet, weil ${nichtGestartet}`
    if (fnNichtGestartet) fnNachladeStand.notiz = `nicht gestartet, weil ${fnNichtGestartet}`
    const schleifen: Promise<void>[] = []
    if (!nichtGestartet) schleifen.push(schleife('lina', 'nachladen', nachladeStand))
    if (!fnNichtGestartet) schleifen.push(schleife('fn', 'nachladen', fnNachladeStand))
    if (schleifen.length > 0) {
      const ausgang = await Promise.allSettled(schleifen)
      await zusammenfuehren(ausgang)
    }
    const e = phasenErgebnis([nachladeStand, fnNachladeStand])
    const stand = await nachladenMessen().catch(() => null)
    // nachladen_posten/_offen in sync.lauf bleiben LINA-Zahlen (0116); die
    // FoodNotify-Seite steht in der Notiz und in mart.rezept_stand.
    const linaPosten = nachladeStand.ok + nachladeStand.keineDaten + nachladeStand.fehler
    nachladenPosten = linaPosten
    nachladenOffen = stand?.offen ?? null
    /*
     * HARTE REGEL 10. Ein Nachladen, das nichts tut, obwohl Fälliges
     * aussteht, sieht aus wie eines, das fertig ist — außer es steht hier.
     * Gründe gibt es (Tagesbudget in Phase A verbraucht, Arbeitsfenster zu,
     * Postenobergrenze), aber jeder davon will gelesen werden. Deshalb
     * `teilweise` mit Notiz, nicht `ok`.
     */
    if (!fnNichtGestartet) {
      const fnPosten = fnNachladeStand.ok + fnNachladeStand.keineDaten + fnNachladeStand.fehler
      const fnFaellig = await eine<{ n: number }>(
        `SELECT count(*)::int AS n FROM sync.warteschlange
          WHERE erledigt_am IS NULL AND marke_key IS NOT NULL AND nachladen AND faellig_ab <= now()`)
        .catch(() => null)
      // Regel 10, wie bei LINA darunter: nichts geschafft, obwohl etwas fällig ist.
      if (fnPosten === 0 && Number(fnFaellig?.n ?? 0) > 0 && fnNachladeStand.status === 'ok') {
        fnNachladeStand.status = 'teilweise'
        fnNachladeStand.notiz = `NICHTS nachgeladen, obwohl ${fnFaellig!.n} faellig — `
          + (fnNachladeStand.notiz ?? 'ohne Grund')
      } else if (fnFaellig && Number(fnFaellig.n) > 0) {
        fnNachladeStand.notiz = `${fnNachladeStand.notiz ?? 'ohne Befund'}, ${fnFaellig.n} offen`
      }
    }
    if (!nichtGestartet && linaPosten === 0 && (stand?.faellig ?? 0) > 0 && nachladeStand.status === 'ok') {
      nachladeStand.status = 'teilweise'
      nachladeStand.notiz = `NICHTS nachgeladen, obwohl ${stand!.faellig} faellig — `
        + (nachladeStand.notiz ?? 'ohne Grund')
    }
    log.info('phase c fertig — nachgeladen', {
      laufId, posten: e.posten, konzernOk: e.konzernOk, offen: nachladenOffen,
      notiz: nachladeStand.notiz, budgetUebrig: client.budgetUebrig,
    })
    return e
  }

  /**
   * DER ABSCHLUSS DES LAUFS. Ein Lauf, bis zu drei Ausgänge — der schwerere
   * gewinnt.
   *
   * Ohne diese Rangfolge entschiede die Reihenfolge, in der die Schleifen
   * fertig werden: FoodNotify ist nach Minuten durch und liesse `ok` stehen,
   * LINA setzt Stunden später `abgebrochen`.
   *
   * `stummeQuellen` kommt aus `zulaufPruefen()` (Phase B). Die hat den Lauf
   * im Zustand `laeuft` angetroffen und konnte ihn nicht herabstufen — das
   * geschieht hier, mit derselben Regel: nur `ok` wird zu `teilweise`.
   */
  const abschliessen = async (
    zusatz?: { stummeQuellen?: number; fehler?: unknown },
  ): Promise<LaufErgebnis> => {
    if (!geschlossen && zusatz?.fehler !== undefined) {
      await scheitern(zusatz.fehler)
    }
    if (!geschlossen) {
      geschlossen = true
      const RANG = { ok: 0, teilweise: 1, abgebrochen: 2, fehlgeschlagen: 3 } as const
      /*
       * NUR ERSTFEHLER MACHEN DEN LAUF `teilweise` (10.09.2026). Ein Posten,
       * der gestern schon scheiterte, beweist heute nichts Neues — dieselbe
       * Unterscheidung, die die Notbremse seit dem 01.09.2026 trifft. Neun
       * Laeufe in Folge (112–120) standen auf `teilweise` wegen ein bis elf
       * bekannter HTTP-500-Posten derselben Kostenstelle; ein Status, der
       * jeden Tag gelb ist, kann keinen neuen Fehler mehr zeigen. Die
       * Wiederholer verschwinden nicht: sie stehen in der Notiz, in
       * sync.aufgabe und in mart.posten_aufgegeben.
       */
      const staende: Array<[string, Anbieterstand]> = [
        ...ANBIETER.map(a => [NAME[a], jeAnbieter[a]] as [string, Anbieterstand]),
        ...(nachladenGelaufen ? [['Nachladen', nachladeStand] as [string, Anbieterstand],
                                 ['Nachladen FoodNotify', fnNachladeStand] as [string, Anbieterstand]] : []),
      ]
      for (const [, st] of staende) {
        if (st.erstfehler > 0 && st.status === 'ok') st.status = 'teilweise'
        if (RANG[st.status] > RANG[status]) status = st.status
      }
      if ((zusatz?.stummeQuellen ?? 0) > 0 && status === 'ok') status = 'teilweise'

      /**
       * ALLE Notizen, immer und mit Namen davor. Wer nichts zu melden hat,
       * wird trotzdem genannt: dass ein Anbieter überhaupt gelaufen ist, ist
       * die Information (AGENTS.md Regel 10). Das Nachladen nennt zusätzlich,
       * was offen bleibt — sonst sieht „Tagesbudget aufgebraucht" nach einem
       * fertigen Backfill aus.
       */
      notiz = staende
        .map(([name, st]) => {
          const zusatzW = st.wiederholer > 0 ? `, davon ${st.wiederholer} bekannte Wiederholer` : ''
          const offen = st === nachladeStand && nachladenOffen !== null ? `, ${nachladenOffen} offen` : ''
          return `${name}: ${st.notiz ?? 'ohne Befund'} `
               + `(${st.ok + st.keineDaten + st.fehler} Posten${zusatzW}${offen})`
        })
        .join(' · ')
      await laufFortschreiben(status, notiz)
      /**
       * Alle Anbieter mit eigenen Zahlen, und das Nachladen daneben — ob
       * FoodNotify überhaupt gearbeitet hat und was Phase C geschafft hat,
       * muss sich aus der Schlusszeile ablesen lassen.
       */
      log.info('lauf beendet', {
        laufId, status, ok, keineDaten, fehler, uebersprungen,
        lina: {
          ...jeAnbieter.lina, letztesEnde: undefined, reserviert: undefined,
          budgetVerbraucht: client.budgetVerbraucht,
        },
        fn: {
          ...jeAnbieter.fn, letztesEnde: undefined, reserviert: undefined,
          budgetVerbraucht: fnClient.budgetVerbraucht,
        },
        nachladen: nachladenGelaufen
          ? { ...nachladeStand, letztesEnde: undefined, reserviert: undefined, offen: nachladenOffen }
          : null,
        notiz,
      })
      // Der Pool wird hier BEWUSST nicht geschlossen. Er gehört dem Prozess,
      // nicht diesem Lauf: `pool.end()` an dieser Stelle machte workerLauf zu
      // einer Funktion, die man pro Prozess genau einmal aufrufen kann.
      // Geschlossen wird in src/sync.ts.
      await aufraeumen()
    }
    return {
      laufId, ok, keineDaten, fehler, uebersprungen, status,
      nachladen: nachladenPosten !== null
        ? { posten: nachladenPosten, offen: nachladenOffen ?? 0 } : undefined,
    }
  }

  return { laufId, ohneArbeit: null, tagesgeschaeft, ableitungenFertig, nachladen, abschliessen }
}

async function protokoll(
  laufId: string, endpunktKey: string, posten: any,
  status: 'ok' | 'keine_daten' | 'fehler' | 'uebersprungen',
  // Nur die Wartezeit wird gebraucht — so passt jeder Quellclient.
  res: { status?: number | null; dauerMs: number; zugangInfo?: FnZugangInfo }, client: { letzteWartezeitMs: number },
  fehler: string | null = null, zeilen: number | null = null,
) {
  // Über welchen Zugang (0160) — nur FoodNotify trägt zugangInfo; LINA bleibt NULL.
  const z = res.zugangInfo ?? null
  await query(
    `INSERT INTO sync.aufgabe
       (lauf_id, endpunkt, betrieb_enc_id, zeitraum_von, zeitraum_bis, versuch,
        status, http_status, zeilen, dauer_ms, wartezeit_ms, fehler, marke_key, parameter,
        zugang, zugang_bevorzugt, zugang_rueckfall, zugang_rueckfall_grund)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [laufId, endpunktKey, posten.betrieb_enc_id ?? null, posten.zeitraum_von,
     posten.zeitraum_bis, posten.versuche, status, res.status ?? null, zeilen,
     res.dauerMs, client.letzteWartezeitMs, fehler,
     // Mandant und Parameter (Migration 0032): die Kombination, über die die
     // Leere-200er-Prüfung "kam hier früher etwas?" beantwortet.
     posten.marke_key ?? null, JSON.stringify(posten.parameter ?? {}),
     z?.zugang ?? null, z?.bevorzugt ?? null, z?.rueckfall ?? null, z?.rueckfallGrund ?? null])
}
