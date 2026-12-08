/**
 * Das Register der Betriebsberichte — LINAs 72 Berichte je Betrieb.
 *
 * WARUM EIN EIGENES REGISTER UND NICHT `ENDPUNKTE`. Jeder aktive Eintrag in
 * `ENDPUNKTE` speist die Konzern-Einreihzweige (`linaNachfuellen()`,
 * `historieNachziehen()`, die Nulltage, die Nachlese) — und die kennen keinen
 * Betrieb. Ein Betriebsbericht dort liefe ohne `laden=` los, ohne Fehler
 * (genau das fand der Wächter am 13.08.2026). Eingereiht werden die Einträge
 * hier ausschließlich von `betriebsberichteNachfuellen()`, je Betrieb und
 * Zeitraum. Dieselbe Trennung wie bei der Ladenakte (`LADENAKTE_ENDPUNKTE`).
 *
 * DER ENDPUNKT (KORREKTUR 7, 22.09.2026). Nicht `/finanzen/analytics/getReport`
 * mit `storeId=` — der antwortet mit 200 und leeren Gerüsten, für jeden Betrieb
 * und jeden Zeitraum, zwei Monate lang als „gelöst" geführt. Sondern
 *
 *   GET /intranet/storeanalytics/getReport
 *       ?report=<id>&von=1.8.2026&bis=31.8.2026&reltime=custom&interval=<n>&laden=<encId>
 *
 * `laden` ist die `encId` aus dem Umsatzbericht (`core.betrieb.enc_id`), alle
 * 141 Betriebe mit einer Sitzung, kein Mandantenwechsel. Datum OHNE führende
 * Nullen (anders als die Konzernebene). Die Antwort ist teils doppelt
 * JSON-kodiert (ein String, der JSON enthält).
 *
 * DIE FENSTERKLASSEN (docs/plan-lina-vollabzug.md, Abschnitt 3) bestimmen den
 * Zeitraum eines Postens — und damit Faktor 30 in den Kosten:
 *
 *   T      Tagesaufruf (von = bis). Bericht kennt nur „Kumuliert" und hat keine
 *          Datumsspalte: 92 (und 88, seit 23.09.2026 abgeschaltet).
 *   W      sieben Tage, NIE länger. Ein Monatsaufruf läuft in 504 Gateway
 *          Timeout (970-kB-HTML-Fehlerseite), sieben Tage in 2,9 s: 96, 86, 113.
 *          Wird es trotzdem zu groß, halbiert der Worker das Fenster.
 *   M-Tag  Monatsaufruf, die Zeilen tragen ein Datum: 97 (interval=3), 90, 108, 61.
 *   M      Monatsaufruf, Monatszeile(n): alles Übrige.
 */
import type { Endpunkt } from './endpunkte'
import { zuLinaDatum } from '../lib/time'

export type Fensterklasse = 'T' | 'W' | 'M-Tag' | 'M'

export type Betriebsbericht = Endpunkt & {
  ebene: 'betrieb'
  /** LINAs Berichtsnummer aus `reportList`. */
  bericht: number
  klasse: Fensterklasse
  /**
   * Das angefragte `interval`. LINA IGNORIERT ein nicht unterstütztes still
   * (getestet: interval=3 gegen 88 → identische Bytes, defaultInterval 8).
   * Deshalb prüft das Schema, dass die Antwort den Wert in `possibleIntervals`
   * führt — sonst sähen Monatszeilen aus wie Tageszeilen.
   */
  intervall: 3 | 8
  /** `tableHead[].field`, die jede Antwort tragen MUSS (Vermessung 22.09.2026). */
  felder: readonly string[]
  /** Zusätzliche Felder, die erlaubt sind — die Steuersatzspalten wechseln je Betrieb. */
  dynamisch?: RegExp
  /**
   * Bekannte Felder, die eine Antwort tragen DARF, aber nicht muss (seit
   * 29.11.2026): eine Spalte, die LINA nachträglich ergänzt hat. Pflicht wäre
   * falsch — die Rohantworten davor tragen sie nicht, und ein Neuaufbau aus
   * raw (Regel 4) meldete sonst jede als „Spalte fehlt".
   */
  optional: readonly string[]
  stufe: 'A' | 'B'
  /**
   * Rang beim Zurückladen der Historie (0126, Vorgabe Eugene 29.09.2026):
   * 1 zuerst, 3 zuletzt. Wird zur Priorität der Historienposten (85/86/87);
   * das Tagesgeschäft behält 85. Festgelegt in `HISTORIE_RANG` unten.
   */
  historieRang: 1 | 2 | 3
  /** Wohin der Lader schreibt — für Wächter, Doku und die nächste Person. */
  tabellen: readonly string[]
  /**
   * Nur Monatsberichte mit Tageszeilen (M-Tag): jede Nacht ZUSÄTZLICH den
   * laufenden Monat bis zum Vortag holen, vorläufig (seit 0120, 23.09.2026).
   * Einziger Nutzer ist 97 — seit 88 abgeschaltet ist, kämen die Finanzwege
   * sonst erst nach Monatsende + Reife. Einreihweg:
   * `betriebsberichteNachfuellen()`, Schritt 0.
   */
  laufenderMonat: boolean
}

const BERICHT_PFAD = '/intranet/storeanalytics/getReport'

/** Parameter eines Betriebsberichts. `laden` setzt der Worker aus dem Posten. */
const berichtParameter = (bericht: number, intervall: number) =>
  (von: string, bis: string): Record<string, string> => ({
    report: String(bericht),
    von: zuLinaDatum(von, 'short'),
    bis: zuLinaDatum(bis, 'short'),
    reltime: 'custom',
    interval: String(intervall),
  })

/**
 * Welche Historie zuerst (Vorgabe Eugene, 29.09.2026). 75 und 76 sind die
 * Zeitzonenberichte — für die Prognose am wichtigsten und mit 59 Abrufen je
 * Monat billig. Danach die Tages- und Wochenberichte 86, 92, 96, 113 (92
 * allein 1.763 Abrufe je Monat). Alle übrigen danach. 88 ist abgeschaltet.
 */
const HISTORIE_RANG: Record<number, 1 | 2> = { 75: 1, 76: 1, 86: 2, 92: 2, 96: 2, 113: 2 }

const SCHRITT: Record<Fensterklasse, Endpunkt['schrittweite']> = {
  T: 'tag', W: 'woche', 'M-Tag': 'monat', M: 'monat',
}

type Eintrag = {
  bericht: number; klasse: Fensterklasse; intervall?: 3 | 8; stufe: 'A' | 'B'
  zweck: string; felder: readonly string[]; dynamisch?: RegExp; optional?: readonly string[]
  tabellen: readonly string[]; aktiv?: boolean; hinweis?: string; laufenderMonat?: boolean
}

/** Die Steuersatzspalten (19%_Mwst, 0%_Gutschein_older, NEUE_STEUER_AB_15, …). */
const STEUERSPALTEN = /mwst|%|steuer|keine_zuordnung/i

function bb(e: Eintrag): Betriebsbericht {
  const intervall = e.intervall ?? 8
  return {
    key: `getReport:${e.bericht}`,
    ebene: 'betrieb',
    pfad: BERICHT_PFAD,
    schrittweite: SCHRITT[e.klasse],
    parameter: berichtParameter(e.bericht, intervall),
    zweck: e.zweck,
    aktiv: e.aktiv ?? true,
    hinweis: e.hinweis,
    doppeltKodiert: true,
    betriebParameter: 'laden',
    bericht: e.bericht,
    klasse: e.klasse,
    intervall,
    felder: e.felder,
    dynamisch: e.dynamisch,
    optional: e.optional ?? [],
    stufe: e.stufe,
    historieRang: HISTORIE_RANG[e.bericht] ?? 3,
    tabellen: e.tabellen,
    laufenderMonat: e.laufenderMonat ?? false,
  }
}

export const BETRIEBSBERICHTE: Betriebsbericht[] = [
  // --- Stufe A: täglich bzw. im kleinsten Raster, rückwärts bis 2018 ------
  bb({
    bericht: 92, klasse: 'T', stufe: 'A',
    zweck: 'Rabattbericht: Nachlass je Finanzweg (Hausbon/Rabatt) und Artikelname',
    felder: ['Rabatt', 'Artikel', 'Brutto', 'Netto', 'Anzahl'],
    /*
     * „Rabattgrund" führt LINA seit dem 27.11.2026 (erster Abruf mit der
     * Spalte 04:00, Lauf 215). Bis 29.11.2026 in keiner von 11.579 Zeilen
     * gefüllt. Nicht in core: es gibt nichts zu speichern. Sobald ein Wert
     * kommt, meldet der Lader das EINMAL (sync.schema_abweichung, Hinweis
     * „Rabattgrund gefüllt") — dann gehört die Spalte in core.rabatt_artikel_tag.
     * Die Rohantworten tragen sie ohnehin.
     */
    optional: ['Rabattgrund'],
    tabellen: ['core.rabatt_artikel_tag'],
    hinweis: 'Artikel nur mit NAMEN, keine Nummer. Brutto/Netto sind der gewaehrte Nachlass '
           + '(negativ). Der Nachlass gilt fuer den ganzen Bon, nicht fuer den Artikel.',
  }),
  /*
   * 88 IST ABGESCHALTET (Entscheidung Eugene, 23.09.2026). Die Finanzwege
   * kommen nur noch aus 97: dieselbe Tabelle je Tag aus EINEM Monatsaufruf,
   * nachgewiesen an drei Stichproben (Düsseldorf August 2026 34/34, Markt
   * Mainz 15.08.2026 25/25, Düsseldorf Januar 2019 22/22 —
   * docs/lina-api-inventar-1d.md). Ersparnis rund 153.000 Aufrufe Historie.
   *
   * Der Eintrag bleibt im Register und der Lader in betriebsbericht_laden.ts:
   * core muss aus raw neu aufbaubar bleiben (harte Regel 4), und die bis
   * zum 23.09.2026 geladenen 88-Antworten stehen in raw. `aktiv: false`
   * heißt: kein Posten, kein Backfill; offene Posten schließt
   * betriebsberichteNachfuellen() mit ergebnis 'abgeschaltet' (0119).
   */
  bb({
    bericht: 88, klasse: 'T', stufe: 'A', aktiv: false,
    zweck: 'Finanzwege je Betrieb und Tag, dazu der Finanzweg-Stamm',
    felder: ['Nummer', 'Finanzweg', 'Finanzgruppe', 'Umsatz', 'Anzahl'],
    tabellen: ['core.finanzweg_tag', 'core.finanzweg', 'core.finanzweg_stand'],
    hinweis: 'ABGESCHALTET 23.09.2026: Bericht 97 liefert dieselbe Tabelle je Tag aus einem '
           + 'Monatsaufruf (drei Stichproben identisch, zuletzt Januar 2019). Bereits geladene '
           + '88-Antworten laedt der Lader weiter; mart.finanzweg_tag nimmt 97 vor 88. '
           + 'Anzahl zaehlt VORGAENGE (600 bei 50 % Gluecksrad), in 92 zaehlt sie ARTIKEL (712).',
  }),
  bb({
    bericht: 96, klasse: 'W', stufe: 'A',
    zweck: 'Rechnungsausgangsbuch: eine Zeile je Bon (ohne Uhrzeit; Nachlass je Bon erst seit dem Abruf vom 30.11.2026)',
    felder: ['Datum', 'Rechnungsnummer', 'Rechnung/Gutschrift', 'Anzahl_Artikel', 'Finanzwege',
             'Brutto', 'Debitor_-_Anschrift', 'Debitor'],
    // Seit dem Abruf vom 30.11.2026 (rueckwirkend fuer jeden Geschaeftstag): „Rabatt"
    // („17,90 (100% Personal)") → core.bon.rabatt_betrag/rabatt_name (0167), und
    // „Rabattgrund", bisher ueberall leer. Optional, weil aeltere Rohantworten sie nicht haben.
    optional: ['Rabatt', 'Rabattgrund'],
    tabellen: ['core.bon'],
    hinweis: 'Bis Geschaeftstag 17.10.2026 hiess die Spalte „Rechnung/Butschrift" (Tippfehler bei LINA, '
           + 'berichtigt) — beide Namen gelten, src/lina/feld_alias.ts. „Rabatt" kommt erst mit dem Abruf '
           + 'vom 30.11.2026; Bons aus frueheren Abrufen haben rabatt_betrag NULL (unbekannt, nicht 0).',
  }),
  bb({
    bericht: 97, klasse: 'M-Tag', intervall: 3, stufe: 'A', laufenderMonat: true,
    zweck: 'Tagesabschluss: je Tag Hauptsparte × Steuersatz und die volle Finanzwegtabelle',
    felder: ['Hauptsparte', 'Nummer', 'Finanzweg', 'Finanzgruppe', 'Umsatz', 'Anzahl'],
    dynamisch: STEUERSPALTEN,
    tabellen: ['core.tagesabschluss_tag', 'core.finanzweg_tag'],
    hinweis: 'possibleIntervals fuehrt nur 3 "pro Tag". Je Tag zwei Bloecke: Hauptsparte × '
           + 'Steuersatz (brutto) und die Finanzwegtabelle wie in Bericht 88. Seit 23.09.2026 die '
           + 'EINZIGE laufende Quelle der Finanzwege (88 abgeschaltet). Der laufende Monat kommt '
           + 'jede Nacht bis zum Vortag, VORLAEUFIG; endgueltig erst ab Tag + REIFE_TAGE (0120).',
  }),

  // --- Stufe B: monatlich, soweit nicht anders gemessen ---------------------
  bb({
    bericht: 39, klasse: 'M', stufe: 'B',
    zweck: 'Stornogrundbericht: Artikel × Stornotyp × Stornogrund (enthaelt 38 vollstaendig)',
    felder: ['Artikelnummer', 'Artikel', 'Stornotyp', 'Stornogrund', 'Anzahl', 'Umsatz_Brutto', 'Umsatz_Netto'],
    tabellen: ['core.storno_artikel_monat'],
  }),
  bb({
    bericht: 90, klasse: 'M-Tag', stufe: 'B',
    zweck: 'Monatsaufstellung Tag fuer Tag: Anzahl, Brutto, Netto, USt, Steuersaetze',
    felder: ['Datum', 'Anzahl', 'Brutto', 'Netto', 'Ust'],
    dynamisch: STEUERSPALTEN,
    tabellen: ['core.monatsaufstellung_tag'],
  }),
  bb({
    bericht: 108, klasse: 'M-Tag', stufe: 'B',
    zweck: 'Verkaufszahlen je Tag: Brutto, Artikel, Zahlungen, Rechnungen',
    felder: ['Betrieb', 'Datum', 'Brutto', 'Anzahl_Artikel', 'Anzahl_Zahlungen', 'Anzahl_Rechnungen'],
    tabellen: ['core.verkaufszahlen_tag'],
  }),
  bb({
    bericht: 99, klasse: 'M', stufe: 'B',
    zweck: 'Unbare Zahlungen nach Betriebsstelle (Entscheidung E6)',
    felder: ['Betriebsstelle', 'Finanzweg', 'Saldo', 'Anzahl'],
    tabellen: ['core.unbar_zahlung_monat'],
    hinweis: 'Eine Zeile je ZAHLUNG ohne Datum und ohne Kennung (8.780 im August bei Duesseldorf, '
           + '2,1 MB). core verdichtet je Betriebsstelle und Finanzweg; die Einzelzahlungen stehen in raw.',
  }),
  // Kellnerberichte (Entscheidung E5). LINA liefert die Kellnernummer, der Name ist null.
  bb({
    bericht: 60, klasse: 'M', stufe: 'B',
    zweck: 'Umsatz pro Kellner',
    felder: ['Kellnernummer', 'Kellner', 'Brutto', 'Netto', 'Anzahl_Artikel', 'Trinkgeld'],
    tabellen: ['core.kellner_umsatz_monat'],
  }),
  bb({
    bericht: 61, klasse: 'M-Tag', stufe: 'B',
    zweck: 'Umsatz pro Kellner pro Tag (Kellnerbloecke ohne Kellnernummer)',
    felder: ['Tag', 'Brutto', 'Netto', 'Anzahl_Artikel', 'Trinkgeld'],
    tabellen: ['core.kellner_umsatz_tag'],
    hinweis: 'Kein Kellnerfeld: je Kellner eine Kopfzeile (Tag leer), darunter seine Tage. Die '
           + 'Kellnernummer steht nicht in der Antwort — Struktur an einem zweiten Betrieb bestaetigen.',
  }),
  bb({
    bericht: 53, klasse: 'M', stufe: 'B',
    zweck: 'Artikelbericht pro Kellner (Kellnerbloecke ohne Kellnernummer)',
    felder: ['Artikelnummer', 'Artikelname', 'Brutto', 'Netto', 'Anzahl_Artikel'],
    tabellen: ['core.kellner_artikel_monat'],
    hinweis: '1,88 MB je Betrieb-Monat, groesste Antwort im Katalog. Kopfzeile je Kellner '
           + '(Artikelnummer leer) ohne Kellnernummer.',
  }),
  bb({
    bericht: 57, klasse: 'M', stufe: 'B',
    zweck: 'Gutschriften pro Kellner: eine Zeile je Gutschrift',
    felder: ['Kellnernummer', 'Kellner', 'Datum', 'Gutschriftnummer', 'Rechnungsnummer', 'Anzahl_Artikel', 'Brutto'],
    tabellen: ['core.gutschrift_kellner'],
  }),
  bb({
    bericht: 68, klasse: 'M', stufe: 'B',
    zweck: 'Umsatz nach Betriebsstellen',
    felder: ['Betriebsstelle', 'Umsatz_Brutto', 'Umsatz_Netto', 'Anzahl_Artikel', 'Anzahl_Gäste', 'Pro_Kopf_Netto'],
    tabellen: ['core.betriebsstelle_umsatz_monat'],
  }),
  bb({
    bericht: 69, klasse: 'M', stufe: 'B',
    zweck: 'Umsatz nach Betriebsstellen und Hauptsparten',
    felder: ['Betriebsstelle', 'Hauptsparte', 'Umsatz_Brutto', 'Umsatz_Netto', 'Anzahl_Artikel'],
    tabellen: ['core.betriebsstelle_hauptsparte_monat'],
  }),
  bb({
    bericht: 112, klasse: 'M', stufe: 'B',
    zweck: 'Umsatz nach Verkaufsstelle',
    felder: ['Verkaufsstelle', 'Umsatz_Brutto', 'Umsatz_Netto', 'Anzahl', 'Anzahl_Gäste', 'Pro_Kopf_Netto'],
    tabellen: ['core.verkaufsstelle_umsatz_monat'],
  }),
  bb({
    bericht: 71, klasse: 'M', stufe: 'B',
    zweck: 'Umsatz nach Verkaufsstelle und Hauptsparte',
    felder: ['Verkaufsstelle', 'Hauptsparte', 'Anzahl', 'Umsatz_Brutto', 'Umsatz_Netto'],
    tabellen: ['core.verkaufsstelle_hauptsparte_monat'],
  }),
  bb({
    bericht: 75, klasse: 'M', stufe: 'B',
    zweck: 'Zeitzonen × Feinsparte (vordefinierte Zeitzonen)',
    felder: ['Zeitzone', 'Brutto', 'Netto', 'Durchschnitt_pro_Tag'],
    tabellen: ['core.zeitzone_feinsparte_monat'],
    hinweis: 'Spalte Zeitzone traegt abwechselnd die Sparte (Kopfzeile) und das Zeitfenster '
           + '("9:00 - 12:00"). Nur aus zwei Beispielzeilen abgelesen — an einem zweiten Betrieb bestaetigen.',
  }),
  bb({
    bericht: 76, klasse: 'M', stufe: 'B',
    zweck: 'Zeitzonen × Hauptsparte (vordefinierte Zeitzonen)',
    felder: ['Zeitzone', 'Brutto', 'Netto', 'Durchschnitt_pro_Tag'],
    tabellen: ['core.zeitzone_hauptsparte_monat'],
    hinweis: 'Wie 75. Januar 2022 lieferte 500 mit leerem Rumpf, waehrend 43 Daten hatte.',
  }),
  bb({
    bericht: 86, klasse: 'W', stufe: 'B',
    zweck: 'Debitorenauswertung: eine Zeile je Bon mit Debitorfeldern',
    felder: ['Datum', 'Rechnungsnummer', 'Rechnung/Gutschrift', 'Anzahl_Artikel', 'Finanzwege',
             'Brutto', 'Debitor_-_Anschrift', 'Debitor'],
    tabellen: ['core.debitor_bon'],
    hinweis: 'Am Tagesaufruf 15.08.2026 dieselben 519 Bons wie 96, nur mit Summenzeile — '
           + 'moeglicherweise ein Duplikat von 96. An einem Betrieb MIT Debitoren pruefen.',
  }),
  bb({
    bericht: 113, klasse: 'W', stufe: 'B',
    zweck: 'Tischtransfer: eine Zeile je Bon mit TischId',
    felder: ['Datum', 'Rechnungsnummer', 'TischId', 'Rechnung/Gutschrift', 'Anzahl_Artikel',
             'Finanzwege', 'Brutto', 'Status', 'Versuche', 'Antwort'],
    tabellen: ['core.tischtransfer_bon'],
    hinweis: 'Bis Geschaeftstag 17.10.2026 hiess die Spalte „Rechnung/Butschrift" — beide Namen gelten, '
           + 'src/lina/feld_alias.ts.',
  }),

  // --- Registriert, aber aus: kein Posten, kein Backfill -------------------
  bb({
    bericht: 38, klasse: 'M', stufe: 'B', aktiv: false,
    zweck: 'Stornobericht',
    felder: ['Artikelnummer', 'Artikel', 'Stornotyp', 'Anzahl', 'Umsatz_Brutto', 'Umsatz_Netto'],
    tabellen: [],
    hinweis: 'Nicht geladen: 39 enthaelt 38 vollstaendig plus den Stornogrund (gleiche Summen, '
           + 'gemessen 22.09.2026, Entscheidung E3).',
  }),
  bb({
    bericht: 114, klasse: 'M', stufe: 'B', aktiv: false,
    zweck: 'Mitarbeiter Verpflegung / Kost-Sach-Bezug',
    felder: ['Personalnummer', 'Mitarbeiter_Vorname', 'Mitarbeiter_Nachname', 'Datum_/_Uhrzeit',
             'Anzahl_Artikel', 'Kost-Sach-Bezug', 'Saldo_(Brutto)'],
    tabellen: [],
    hinweis: 'Fuer Duesseldorf/August echt leer. Vor dem Backfill an drei weiteren Betrieben messen '
           + '(docs/offene-punkte.md) — sonst 5.115 Aufrufe fuer Leerzeilen.',
  }),
  bb({
    bericht: 81, klasse: 'M', stufe: 'B', aktiv: false,
    zweck: 'Gutscheine im Umlauf (Bestand, kein Zeitraum)',
    felder: ['Gutscheinnummer', 'Erstellt', 'Erste_Transaktion', 'Letzte_Transaktion', 'Saldo', 'Anzahl_Transaktionen'],
    tabellen: [],
    hinweis: 'Duesseldorf: 200 mit 0 Zeilen. An einem Betrieb mit Gutscheinumsatz messen, bevor '
           + 'F5 gebaut oder verworfen wird.',
  }),
  bb({
    bericht: 82, klasse: 'M', stufe: 'B', aktiv: false,
    zweck: 'Gutscheintransaktionen',
    felder: ['Gutscheinnummer', 'Startguthaben', 'Erstellt', 'Transaktionszeitpunkt', 'Betrag'],
    tabellen: [],
    hinweis: 'Wie 81: Duesseldorf 200 mit 0 Zeilen, erst an einem Betrieb mit Gutscheinen messen.',
  }),
  bb({
    bericht: 107, klasse: 'M', stufe: 'B', aktiv: false,
    zweck: 'Gearbeitete Stunden',
    felder: [],
    tabellen: [],
    hinweis: 'HTTP 500 mit leerem Rumpf — auch ueber laden= (Vermessung E4, 22.09.2026). Nicht '
           + 'unterscheidbar, ob gesperrt oder leer. Dasselbe fuer 2, 3, 7, 8, 9, 23, 24, 118.',
  }),
  bb({
    bericht: 23, klasse: 'M', stufe: 'B', aktiv: false,
    zweck: 'Personalkostenschaetzung',
    felder: [],
    tabellen: [],
    hinweis: 'Wie 107: 500 mit leerem Rumpf auch ueber laden= (E4).',
  }),
]

export const AKTIVE_BETRIEBSBERICHTE = BETRIEBSBERICHTE.filter(b => b.aktiv)

export function istBetriebsbericht(key: string): boolean {
  return key.startsWith('getReport:')
}

export function betriebsbericht(key: string): Betriebsbericht | undefined {
  return BETRIEBSBERICHTE.find(b => b.key === key)
}
