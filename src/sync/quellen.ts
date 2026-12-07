/**
 * Das Register der Zulauferwartungen — die eine Stelle, an der steht, welche
 * Quelle in welchem Takt Zeilen liefern MUSS.
 *
 * WOZU DAS DA IST. Dieses Projekt hat zweimal Tage verloren, beide Male mit
 * derselben Signatur: der Lauf meldete „ok" und tat nichts.
 *
 *   02.08.2026  LINA stand acht Tage still, weil das Einreihen ein eigener
 *               Zeitplan war und ausfiel.
 *   12.08.2026  Das Belegarchiv fror ein, weil seine Einreihbedingung die
 *               eines einmaligen Abzugs war. Die Läufe 85 bis 88 meldeten
 *               269 von 269 Aufgaben „ok" und holten null Belege.
 *
 * Beide Male gab es die Zahl, die es verraten hätte — sie stand nur nirgends.
 * **Eine Erwartung, die niemand aufschreibt, ist im Kopf dessen, der zuletzt
 * hingesehen hat.** Hier steht sie.
 *
 * WARUM IN TYPESCRIPT UND NICHT ALS SEED IN DER MIGRATION. Weil sie neben die
 * Endpunkte gehört, die sie beschreibt, und weil `waechter.test.ts` sie ohne
 * Datenbank gegen `AKTIVE_ENDPUNKTE` prüfen kann: **kein aktiver Endpunkt darf
 * ohne Eintrag durchkommen.** Ein Register in einer Migration wäre ein zweiter
 * Ort für dieselbe Sache — und der zweite Ort ist immer der veraltete.
 *
 * WIE DIE KADENZ GEWÄHLT IST. Großzügig, und je Quelle begründet. Eine
 * Schwelle, die bei jedem normalen Schwanken ausschlägt, wird abgeschaltet;
 * eine, die nie ausschlägt, wird nicht gelesen. Beides ist derselbe Fehler.
 */
import { query } from '../db/pool'
import { log } from '../lib/log'
import { config, posArtikelMarken, warenstammMarken } from '../config'
import { ENDPUNKTE } from '../lina/endpunkte'
import { BETRIEBSBERICHTE, type Fensterklasse } from '../lina/betriebsberichte'
import { TPAPI_ENDPUNKTE } from '../tpapi/endpunkte'

export type Quelle = {
  /** Schlüssel. Bei Endpunkten deren `key`, sonst ein sprechender Name. */
  quelle: string
  bezeichnung: string
  system: 'lina' | 'ladenakte' | 'foodnotify' | 'yext' | 'intern' | 'wetter' | 'bounti' | 'tpapi'
  /** Gemessen über `sync.aufgabe`. Schließt `tabelle` aus. */
  endpunkt?: string
  /**
   * Gemessen direkt an der Zieltabelle. Für Nachläufe ohne `sync.aufgabe`.
   * Mit `filter` nur an den Zeilen, deren `spalte` in `werte` steht (seit
   * 0151) — wenn mehrere Quellen in DIESELBE Tabelle schreiben und eine
   * stumme sonst hinter einer lebendigen verschwände.
   */
  tabelle?: { schema: string; name: string; zeitspalte: string; filter?: { spalte: string; werte: string[] } }
  kadenz_stunden: number
  /**
   * Nur mit `tabelle`: ein Schlüssel in `sync.merker`, der den letzten
   * VERSUCH stempelt (seit 0130). Ohne ihn ist an der Tabelle „gefragt"
   * dasselbe wie „geliefert", und ein abgelehnter Aufruf sieht aus wie ein
   * Importer, der nicht mehr fragt.
   */
  merker?: string
  /** `false` = liefert bewusst nichts. Zählt in keiner Prüfzeile mit. */
  erwartet?: boolean
  bemerkung?: string
  /** Nur Betriebsberichte: welcher Zeitraum eines Umsatztages wann fällig ist (0113). */
  fensterklasse?: Fensterklasse
}

/** Ein Kalendertag plus Reserve für einen ausgefallenen Lauf. */
const TAEGLICH = 36
/** Eine Woche plus Reserve. Für alles, was nur bei Bedarf Zeilen liefert. */
const WOECHENTLICH = 8 * 24
/** Ein Kalendermonat plus Reserve. Für Momentaufnahmen. */
const MONATLICH = 35 * 24

/** Die Registereinträge der TPAPI-Stufe 2 (0151), aus dem Endpunktregister abgeleitet. */
function tpapiStufe2Quellen(): Quelle[] {
  const mitSchluessel = Object.keys(config.TPAPI_SCHLUESSEL).length > 0
  const ohne = 'LINA_API_SCHLUESSEL nicht gesetzt: TPAPI nicht eingerichtet.'
  const ep = (name: string) => TPAPI_ENDPUNKTE.find(e => e.name === name)!
  const artikel = TPAPI_ENDPUNKTE.filter(e => e.aktiv && e.modul === 'artikel' && e.art === 'stamm')
  const tag = (name: string, bezeichnung: string, merker: string): Quelle => ({
    quelle: ep(name).endpunkt, bezeichnung, system: 'tpapi',
    tabelle: { schema: 'core', name: 'tpapi_abruf', zeitspalte: 'abgerufen_am',
               filter: { spalte: 'endpunkt', werte: [ep(name).endpunkt] } },
    merker, kadenz_stunden: 48, erwartet: mitSchluessel,
    bemerkung: mitSchluessel
      ? 'Fenster 3 Tage in Phase A, Rueckstand in Phase C (mart.tpapi_rueckstand). Roh gesichert, core ab Schritt 2b.'
      : ohne,
  })
  return [
    { quelle: ENDPUNKT_LISTDAYS_NAME, bezeichnung: 'Geschaeftstage je Betrieb (TPAPI listdays, Arbeitsliste)',
      system: 'tpapi', tabelle: { schema: 'core', name: 'tpapi_geschaeftstag', zeitspalte: 'gesehen_am' },
      merker: 'tpapi_revenue', kadenz_stunden: 48, erwartet: mitSchluessel,
      bemerkung: mitSchluessel ? 'Einmal je Betrieb und Nacht; Arbeitsliste fuer mart.tpapi_rueckstand.' : ohne },
    tag('journal', 'Kassenjournal je Position (TPAPI, roh)', 'tpapi_revenue'),
    tag('journaltables', 'Bons je Tisch mit Gaesten (TPAPI, roh)', 'tpapi_revenue'),
    tag('personalkostenprotag', 'Personalkosten je Betrieb und Tag, verdichtet (TPAPI, roh)', 'tpapi_personal_tag'),
    { quelle: 'tpapi:artikelstamm', bezeichnung: 'Artikelstamm, 13 Listen je Betrieb (TPAPI, roh)',
      system: 'tpapi',
      tabelle: { schema: 'core', name: 'tpapi_stammabzug', zeitspalte: 'abgerufen_am',
                 filter: { spalte: 'endpunkt', werte: artikel.map(e => e.endpunkt) } },
      merker: 'tpapi_artikel', kadenz_stunden: WOECHENTLICH, erwartet: mitSchluessel,
      bemerkung: mitSchluessel ? 'Woechentlich je Betrieb und Liste (TPAPI_STAMM_TAGE).' : ohne },
    { quelle: ep('getforecastperday').endpunkt, bezeichnung: 'Umsatzprognose je Tag (TPAPI)',
      system: 'tpapi',
      tabelle: { schema: 'core', name: 'tpapi_stammabzug', zeitspalte: 'abgerufen_am',
                 filter: { spalte: 'endpunkt', werte: [ep('getforecastperday').endpunkt] } },
      merker: 'tpapi_revenue', kadenz_stunden: 48, erwartet: mitSchluessel,
      bemerkung: mitSchluessel
        ? 'Seit 0153: je Betrieb und Nacht ein Fenster um heute (Phase A), die Monate der Historie in '
          + 'Phase C (mart.umsatzprognose_rueckstand).'
        : ohne },
    /*
     * SCHRITT 2b (0153): DER LADER raw → core. Je Zieltabelle ein Eintrag —
     * gefragt ist hier der Lader, nicht LINA: ein Rohabzug, der Nacht für
     * Nacht liefert, waehrend der Lader steht, saehe an den Rohsaetzen frisch
     * aus. Journal, Bons und Artikelstamm an `core_geladen_am` der
     * Abruf- bzw. Abzugszeile (das Journal selbst hat ~140 Mio. Zeilen und
     * keinen Ladezeitpunkt je Zeile), Personalkosten je Tag und Prognose an
     * ihrer kleinen Zieltabelle. Merker `tpapi_core` (src/tpapi/core_laden.ts).
     * Kadenz 48 h: jede Nacht kommt mindestens der gestrige Tag dazu.
     */
    { quelle: 'tpapi:core_journal', bezeichnung: 'Kassenjournal in core (TPAPI, Lader 2b)',
      system: 'tpapi',
      tabelle: { schema: 'core', name: 'tpapi_abruf', zeitspalte: 'core_geladen_am',
                 filter: { spalte: 'endpunkt', werte: [ep('journal').endpunkt] } },
      merker: 'tpapi_core', kadenz_stunden: 48, erwartet: mitSchluessel,
      bemerkung: mitSchluessel ? 'Fenstertage in Phase A, Bestand in Phase C (mart.tpapi_core_stand).' : ohne },
    { quelle: 'tpapi:core_bons', bezeichnung: 'Bons in core (TPAPI, Lader 2b)',
      system: 'tpapi',
      tabelle: { schema: 'core', name: 'tpapi_abruf', zeitspalte: 'core_geladen_am',
                 filter: { spalte: 'endpunkt', werte: [ep('journaltables').endpunkt] } },
      merker: 'tpapi_core', kadenz_stunden: 48, erwartet: mitSchluessel,
      bemerkung: mitSchluessel ? 'Fenstertage in Phase A, Bestand in Phase C (mart.tpapi_core_stand).' : ohne },
    { quelle: 'tpapi:core_personal_tag', bezeichnung: 'Personalkosten je Tag in core (TPAPI, Lader 2b)',
      system: 'tpapi', tabelle: { schema: 'core', name: 'personalkosten_tag', zeitspalte: 'geladen_am' },
      merker: 'tpapi_core', kadenz_stunden: 48, erwartet: mitSchluessel,
      bemerkung: mitSchluessel ? 'Ohne Horizont (mart.tpapi_core_stand).' : ohne },
    { quelle: 'tpapi:core_prognose', bezeichnung: 'Umsatzprognose in core (TPAPI, Lader 2b)',
      system: 'tpapi', tabelle: { schema: 'core', name: 'umsatzprognose_tag', zeitspalte: 'geladen_am' },
      merker: 'tpapi_core', kadenz_stunden: 48, erwartet: mitSchluessel,
      bemerkung: mitSchluessel ? 'Jeder Abzug eine Beobachtung (mart.umsatzprognose_tag).' : ohne },
    /*
     * Der Verlauf der Prognose (0154) an seiner eigenen Tabelle: Tageswerte
     * und Verlauf entstehen im selben Zug, aber ein Lader, der nur noch die
     * Tageswerte schriebe, saehe an core.umsatzprognose_tag frisch aus —
     * waehrend die Vergleichsbasis fuer eigene Prognosen still stehen bliebe.
     * aktualisiert_am rueckt auch bei unveraendertem Wert nach.
     */
    { quelle: 'tpapi:core_prognose_verlauf', bezeichnung: 'Verlauf der Umsatzprognose in core (TPAPI, 0154)',
      system: 'tpapi', tabelle: { schema: 'core', name: 'umsatzprognose_beobachtung', zeitspalte: 'aktualisiert_am' },
      merker: 'tpapi_core', kadenz_stunden: 48, erwartet: mitSchluessel,
      bemerkung: mitSchluessel ? 'Eine Zeile je neuem Wert, jede Nacht nachgefuehrt (mart.umsatzprognose_horizont).' : ohne },
    { quelle: 'tpapi:core_artikelstamm', bezeichnung: 'Artikelstamm in core (TPAPI, Lader 2b)',
      system: 'tpapi',
      tabelle: { schema: 'core', name: 'tpapi_stammabzug', zeitspalte: 'core_geladen_am',
                 filter: { spalte: 'endpunkt', werte: artikel.map(e => e.endpunkt) } },
      merker: 'tpapi_core', kadenz_stunden: WOECHENTLICH, erwartet: mitSchluessel,
      bemerkung: mitSchluessel ? 'Juengster Abzug je Betrieb und Liste (core.tpapi_artikel & Co.).' : ohne },
  ]
}

/** `tpapi:listdays` — hier als Name, damit das Register nicht an der Reihenfolge haengt. */
const ENDPUNKT_LISTDAYS_NAME = TPAPI_ENDPUNKTE.find(e => e.art === 'tage')!.endpunkt

export const QUELLEN: readonly Quelle[] = [
  // --- LINA, Konzern-Tagesberichte -------------------------------------
  // Alle acht laufen in jedem Lauf über das Nachzügler-Fenster. Bleibt
  // einer aus, fehlt ein Geschäftstag — und eine Lücke in den Daten sieht
  // aus wie ein Tag ohne Umsatz.
  { quelle: 'getUmsatzbericht', bezeichnung: 'Umsatz je Betrieb und Tag',
    system: 'lina', endpunkt: 'getUmsatzbericht', kadenz_stunden: TAEGLICH },
  { quelle: 'getUmsatzbericht:speisen', bezeichnung: 'Umsatz Hauptsparte Speisen',
    system: 'lina', endpunkt: 'getUmsatzbericht:speisen', kadenz_stunden: TAEGLICH },
  { quelle: 'getUmsatzbericht:getraenke', bezeichnung: 'Umsatz Hauptsparte Getraenke',
    system: 'lina', endpunkt: 'getUmsatzbericht:getraenke', kadenz_stunden: TAEGLICH },
  /*
   * Die acht uebrigen Hauptsparten (0077). Sie sind der einzige Fall im
   * Register, in dem eine Quelle legitim NULL Zeilen liefern kann, ohne dass
   * etwas kaputt ist: ob LINA eine Sparte ueberhaupt bebucht, wissen wir
   * nicht. Deshalb eine Woche Kadenz und nicht 36 Stunden — bleibt eine
   * Sparte laenger still, ist das eine Aussage ueber das Geschaeft und keine
   * ueber den Importer, und `mart.hauptsparte_abdeckung` sagt, was fehlt.
   */
  { quelle: 'getUmsatzbericht:gutscheine', bezeichnung: 'Umsatz Hauptsparte Gutscheine',
    system: 'lina', endpunkt: 'getUmsatzbericht:gutscheine', kadenz_stunden: WOECHENTLICH },
  { quelle: 'getUmsatzbericht:sonstiges', bezeichnung: 'Umsatz Hauptsparte Sonstiges',
    system: 'lina', endpunkt: 'getUmsatzbericht:sonstiges', kadenz_stunden: WOECHENTLICH },
  { quelle: 'getUmsatzbericht:sv_getraenke', bezeichnung: 'Umsatz Strassenverkauf Getraenke',
    system: 'lina', endpunkt: 'getUmsatzbericht:sv_getraenke', kadenz_stunden: WOECHENTLICH },
  { quelle: 'getUmsatzbericht:sv_speisen', bezeichnung: 'Umsatz Strassenverkauf Speisen',
    system: 'lina', endpunkt: 'getUmsatzbericht:sv_speisen', kadenz_stunden: WOECHENTLICH },
  { quelle: 'getUmsatzbericht:lieferkosten', bezeichnung: 'Umsatz Hauptsparte Lieferkosten',
    system: 'lina', endpunkt: 'getUmsatzbericht:lieferkosten', kadenz_stunden: WOECHENTLICH },
  { quelle: 'getUmsatzbericht:pfand', bezeichnung: 'Umsatz Hauptsparte Pfand',
    system: 'lina', endpunkt: 'getUmsatzbericht:pfand', kadenz_stunden: WOECHENTLICH },
  { quelle: 'getUmsatzbericht:trinkgeld', bezeichnung: 'Umsatz Hauptsparte Trinkgeld',
    system: 'lina', endpunkt: 'getUmsatzbericht:trinkgeld', kadenz_stunden: WOECHENTLICH },
  { quelle: 'getUmsatzbericht:gutschein_95', bezeichnung: 'Umsatz Hauptsparte Gutschein (95)',
    system: 'lina', endpunkt: 'getUmsatzbericht:gutschein_95', kadenz_stunden: WOECHENTLICH },
  /*
   * Die sieben Verkaufsstellen (M0, Migration 0112). Dieselbe Begruendung
   * wie bei den acht Hauptsparten darueber: eine Stelle wie „Cocktail
   * Casino" kann legitim wochenlang ohne Umsatz sein, deshalb eine Woche
   * Kadenz. Ob der Filter ueberhaupt wirkt, sagt nicht diese Zeile, sondern
   * mart.verkaufsstelle_abdeckung.
   */
  ...ENDPUNKTE
    .filter(e => e.key.startsWith('getUmsatzbericht:vs_'))
    .map((e): Quelle => ({
      quelle: e.key, bezeichnung: e.zweck, system: 'lina', endpunkt: e.key,
      kadenz_stunden: WOECHENTLICH,
    })),
  { quelle: 'getPersonalkosten', bezeichnung: 'Personalkosten je Betrieb und Tag',
    system: 'lina', endpunkt: 'getPersonalkosten', kadenz_stunden: TAEGLICH },
  // Jede Nacht die drei zuletzt abgeschlossenen Monate (0129) — also
  // taeglicher Zulauf, obwohl der Bericht monatlich ist.
  { quelle: 'getPersonalkosten:monat', bezeichnung: 'Personalkosten je Betrieb und Monat (Bereichsquoten)',
    system: 'lina', endpunkt: 'getPersonalkosten:monat', kadenz_stunden: TAEGLICH },
  { quelle: 'getZeitzonenbericht', bezeichnung: 'Umsatz je Stunde',
    system: 'lina', endpunkt: 'getZeitzonenbericht', kadenz_stunden: TAEGLICH },
  { quelle: 'getZeitzonenbericht:speisen', bezeichnung: 'Umsatz je Stunde, Hauptsparte Speisen',
    system: 'lina', endpunkt: 'getZeitzonenbericht:speisen', kadenz_stunden: TAEGLICH },
  { quelle: 'getZeitzonenbericht:getraenke', bezeichnung: 'Umsatz je Stunde, Hauptsparte Getraenke',
    system: 'lina', endpunkt: 'getZeitzonenbericht:getraenke', kadenz_stunden: TAEGLICH },
  { quelle: 'getVordefinierteZeitzonenBericht', bezeichnung: 'Umsatz je vordefinierter Zeitzone',
    system: 'lina', endpunkt: 'getVordefinierteZeitzonenBericht', kadenz_stunden: TAEGLICH },
  { quelle: 'getArtikelverkaufsbericht', bezeichnung: 'Verkaufszahlen je Artikel',
    system: 'lina', endpunkt: 'getArtikelverkaufsbericht', kadenz_stunden: TAEGLICH },
  /*
   * Der Aktionsbericht liefert deutlich weniger Zeilen als die anderen
   * (2.114 in sieben Tagen gegen 1,6 Mio. beim Artikelbericht) — aber
   * jeden Tag welche. Dieselbe Kadenz, kein Sonderfall.
   */
  { quelle: 'getAktionsbericht', bezeichnung: 'Umsatz je Aktion',
    system: 'lina', endpunkt: 'getAktionsbericht', kadenz_stunden: TAEGLICH },

  // --- LINA, BWA und Brücke --------------------------------------------
  { quelle: 'getKennzahlen:absolut', bezeichnung: 'BWA, absolute Werte',
    system: 'lina', endpunkt: 'getKennzahlen:absolut', kadenz_stunden: TAEGLICH },
  { quelle: 'getKennzahlen:relativ', bezeichnung: 'BWA, Prozentwerte',
    system: 'lina', endpunkt: 'getKennzahlen:relativ', kadenz_stunden: TAEGLICH },
  /*
   * Seit dem 13.08.2026 im Wochentakt (Migration 0073). Acht Tage sind
   * deshalb die Kadenz und nicht sieben: der Posten hängt am Montag der
   * Woche, und ein ausgefallener Lauf darf nicht sofort Alarm auslösen.
   *
   * Diese Quelle ist die stillste Abhängigkeit im ganzen Register: sie
   * ist die EINZIGE Herkunft von core.betrieb.lina_betrieb_id, und daran
   * hängen die BWA und die tägliche Belegarchiv-Zählung. Am 26.07.2026
   * sind daran 7.860 BWA-Zeilen durchgefallen, ohne dass etwas rot wurde.
   */
  { quelle: 'analyticsFilterOptions', bezeichnung: 'Bruecke Betrieb → numerische LINA-ID',
    system: 'lina', endpunkt: 'analyticsFilterOptions', kadenz_stunden: WOECHENTLICH },
  { quelle: 'articleApi:franchise', bezeichnung: 'Warengruppen je Artikel',
    system: 'lina', endpunkt: 'articleApi:franchise', kadenz_stunden: MONATLICH,
    bemerkung: 'Momentaufnahme, monatlich. LINA fuehrt keine Warengruppenhistorie.' },

  // --- Ladenakte --------------------------------------------------------
  /*
   * Die Zählung ist seit 0069 der Torwächter des Belegarchivs. Fällt sie
   * aus, friert das Archiv ein — genau der 12.08.2026.
   *
   * Seit dem 01.09.2026 ist sie GESTAFFELT (bewegte Ordner täglich, stille
   * wöchentlich, nie geladene Belegarten monatlich — nachfuellen.ts). Die
   * Kadenz hier bleibt trotzdem TAEGLICH, und das ist kein Widerspruch:
   * diese Zeile misst je ENDPUNKT, und der bekommt weiter jede Nacht
   * Zulauf (~330 Posten). Die feine Prüfung je Betrieb und Ordner ist die
   * Zeile "Zaehlung ueberfaellig (Takt je Freigabe)" aus 0099.
   */
  { quelle: 'la:belegzahl', bezeichnung: 'Gestaffelte Zaehlung des Belegarchivs',
    system: 'ladenakte', endpunkt: 'la:belegzahl', kadenz_stunden: TAEGLICH },
  /*
   * Der Abzug läuft NUR, wenn die Zählung eine Abweichung meldet. An
   * einem Tag ohne Uploads gibt es legitim null Aufgaben — deshalb eine
   * Woche und nicht ein Tag. Die scharfe Prüfung dazu ist
   * `mart.belegarchiv_zulauf`; diese Zeile ist der Rückhalt darunter.
   */
  { quelle: 'la:belegliste', bezeichnung: 'Abzug der Belegordner',
    system: 'ladenakte', endpunkt: 'la:belegliste', kadenz_stunden: WOECHENTLICH },
  { quelle: 'la:bwa_longterm', bezeichnung: 'BWA-Historie seit 2009',
    system: 'ladenakte', endpunkt: 'la:bwa_longterm', kadenz_stunden: MONATLICH,
    bemerkung: 'Momentaufnahme je Betrieb und Kalendermonat (einreihenJeMonat).' },
  { quelle: 'la:stammdaten', bezeichnung: 'Sitzplaetze, Flaeche, Plan-BWA, Tagesbudget',
    system: 'ladenakte', endpunkt: 'la:stammdaten', kadenz_stunden: MONATLICH,
    bemerkung: 'Momentaufnahme je Betrieb und Kalendermonat (einreihenJeMonat).' },
  /*
   * 0141: der Umsatz der Betriebe mit fremder Kasse. Die Monatswerte holt
   * jeder Betrieb einmal im Monat; die Tageswerte laufen jede Nacht fuer den
   * laufenden Monat, solange es einen Kassenblatt-Betrieb gibt (am
   * 28.10.2026 vier). Die feine Pruefung je Betrieb und Monat ist
   * mart.kassenblatt_stand, zustand = faellig.
   */
  { quelle: 'la:jahresumsatz', bezeichnung: 'Monatsumsatz je Betrieb aus "Die letzten Jahre"',
    system: 'ladenakte', endpunkt: 'la:jahresumsatz', kadenz_stunden: MONATLICH,
    bemerkung: 'Momentaufnahme je Betrieb und Kalendermonat (einreihenJeMonat).' },
  { quelle: 'la:tagesumsatz', bezeichnung: 'Tagesumsatz aus dem Kassenblatt (fremde Kasse)',
    system: 'ladenakte', endpunkt: 'la:tagesumsatz', kadenz_stunden: TAEGLICH,
    bemerkung: 'Laufender Monat jede Nacht (kassenblattNachfuellen), Historie nach mart.kassenblatt_stand.' },

  // --- FoodNotify -------------------------------------------------------
  { quelle: 'fn:bestellungen', bezeichnung: 'Bestellliste je Kostenstelle',
    system: 'foodnotify', endpunkt: 'fn:bestellungen', kadenz_stunden: TAEGLICH },
  { quelle: 'fn:bestellung', bezeichnung: 'Bestellkopf im Detail',
    system: 'foodnotify', endpunkt: 'fn:bestellung', kadenz_stunden: TAEGLICH,
    bemerkung: 'Seit 0072 taeglich, weil Bestelldetails nachaltern.' },
  { quelle: 'fn:bestellpositionen', bezeichnung: 'Bestellpositionen',
    system: 'foodnotify', endpunkt: 'fn:bestellpositionen', kadenz_stunden: TAEGLICH },
  /*
   * Der Ersatzweg aus 0135 hat keinen Takt: er laeuft nur fuer Bestellungen,
   * deren /change mit HTTP 500 scheitert. Eine Kadenz schluege in jeder
   * ruhigen Woche falsch an. Ob er traegt, misst mart.bestellansicht_stand
   * (ohne_positionen, Erwartung 0).
   */
  { quelle: 'fn:bestellansicht', bezeichnung: 'Bestellansicht (Ersatzweg fuer Positionen)',
    system: 'foodnotify', endpunkt: 'fn:bestellansicht', kadenz_stunden: WOECHENTLICH,
    erwartet: false,
    bemerkung: 'Nur wenn /change mit HTTP 500 scheitert. Pruefung: mart.bestellansicht_stand.' },
  /*
   * War bis zum 14.08.2026 ein Einmalposten: vier Aufgaben, alle vom
   * 02.08.2026. Es liefert die Benutzer-ID, aus der alle anderen
   * FoodNotify-Pfade gebaut werden — ändert sie sich, laufen die anderen
   * Endpunkte geschlossen ins Leere. Seitdem täglich mit den übrigen
   * Stammdaten.
   */
  { quelle: 'fn:profil', bezeichnung: 'FoodNotify-Benutzerprofil',
    system: 'foodnotify', endpunkt: 'fn:profil', kadenz_stunden: TAEGLICH },
  { quelle: 'fn:betriebe', bezeichnung: 'FoodNotify-Betriebe',
    system: 'foodnotify', endpunkt: 'fn:betriebe', kadenz_stunden: TAEGLICH },
  { quelle: 'fn:kostenstellen', bezeichnung: 'Kostenstellen',
    system: 'foodnotify', endpunkt: 'fn:kostenstellen', kadenz_stunden: TAEGLICH },
  { quelle: 'fn:pos_standorte', bezeichnung: 'POS-Standorte und Kassensystem',
    system: 'foodnotify', endpunkt: 'fn:pos_standorte', kadenz_stunden: TAEGLICH },
  /*
   * KASSENARTIKEL → REZEPT (0155). Ein Posten je Anbindung und Tag, im
   * Tagesgeschäft. `erwartet` hängt am Schalter POS_ARTIKEL_MARKEN, wie die
   * Rezeptzutaten am Notschalter: leer heißt bewusst aus, und ein Alarm, der
   * dann jede Nacht schlägt, entwertet die Prüfzeile. Gemessen an sync.aufgabe
   * (wird gefragt?) UND an der Tabelle (core:pos_artikel weiter unten — kommt
   * an?): die beiden Ausfälle dieses Projekts waren verschiedene (0076).
   * JE ANBINDUNG misst das nicht — fällt eine von 32 aus, halten die anderen
   * diese Zeile grün. Das misst mart.pos_artikel_abdeckung (zustand) und die
   * Zeile in mart.pruefung_uebersicht.
   */
  { quelle: 'fn:pos_artikel', bezeichnung: 'Kassenartikel mit Rezeptzuordnung je Kassenanbindung',
    system: 'foodnotify', endpunkt: 'fn:pos_artikel', kadenz_stunden: TAEGLICH,
    erwartet: posArtikelMarken().length > 0,
    bemerkung: posArtikelMarken().length > 0
      ? `Marken: ${posArtikelMarken().join(', ')} (POS_ARTIKEL_MARKEN). Je Anbindung: mart.pos_artikel_abdeckung.`
      : 'POS_ARTIKEL_MARKEN leer: Kassenartikel bewusst fuer keine Marke geholt.' },
  /*
   * REZEPTE JE BETRIEB (0166). Ein Posten je Marke und Tag im Tagesgeschäft,
   * ohne Schalter: erwartet, sobald Zugangsdaten da sind. Gemessen an
   * sync.aufgabe (wird gefragt?) und an core:rezept_betrieb weiter unten
   * (kommt an?). Je Marke: mart.rezept_betrieb_stand.
   */
  { quelle: 'fn:betrieb_rezepte', bezeichnung: 'Rezepte je Betrieb (wem gehoert ein Rezept)',
    system: 'foodnotify', endpunkt: 'fn:betrieb_rezepte', kadenz_stunden: TAEGLICH,
    bemerkung: 'Ein Abruf je Marke und Nacht (link-targets). Je Marke: mart.rezept_betrieb_stand.' },
  /*
   * WARENSTAMM MIT LISTENPREIS (0157). Ein Posten je Kostenstelle und Tag im
   * Tagesgeschäft, `erwartet` am Schalter WARENSTAMM_MARKEN wie oben. Gemessen
   * an sync.aufgabe (wird gefragt?) und an core:ware_stand weiter unten (kommt
   * an?). Je KOSTENSTELLE misst das nicht — das tut mart.warenstamm_stand
   * (zustand) mit seiner Zeile in mart.pruefung_uebersicht.
   */
  { quelle: 'fn:warenstamm', bezeichnung: 'Warenstamm je Kostenstelle mit Listenpreis und Bestand',
    system: 'foodnotify', endpunkt: 'fn:warenstamm', kadenz_stunden: TAEGLICH,
    erwartet: warenstammMarken().length > 0,
    bemerkung: warenstammMarken().length > 0
      ? `Marken: ${warenstammMarken().join(', ')} (WARENSTAMM_MARKEN). Je Kostenstelle: mart.warenstamm_stand.`
      : 'WARENSTAMM_MARKEN leer: Warenstamm bewusst fuer keine Marke geholt.' },
  /*
   * Inventuren entstehen nicht täglich. Der Lauf zieht bei jedem Lauf die
   * jeweils letzte Seite nach; ob dabei Zeilen anfallen, hängt am Betrieb.
   * Eine Woche ist die Grenze, ab der „gar keine Inventur mehr" eine
   * Aussage wird.
   */
  { quelle: 'fn:inventuren', bezeichnung: 'Inventurliste',
    system: 'foodnotify', endpunkt: 'fn:inventuren', kadenz_stunden: WOECHENTLICH },
  { quelle: 'fn:inventurpositionen', bezeichnung: 'Inventurpositionen',
    system: 'foodnotify', endpunkt: 'fn:inventurpositionen', kadenz_stunden: WOECHENTLICH },
  /*
   * REZEPTUREN (0132). Seite 1 der Liste kommt jede Nacht im Tagesgeschäft,
   * Zutaten und Meta im Umlauf (REZEPT_UMLAUF_TAGE, Phase C) — beide haben
   * also jeden Tag Zulauf, solange es Rezepte gibt. Der Kopf einzeln kommt nur für Rezepte,
   * die nicht in der Liste stehen (56 bei Enchilada) und im Umlauf: an
   * manchen Tagen keiner, deshalb eine Woche.
   *
   * `erwartet` HÄNGT AM NOTSCHALTER, wie bei den Betriebsberichten: mit
   * REZEPTE_NACHLADEN = 0 laufen Umlauf und erster Abzug nicht, Zutaten
   * kommen dann nur für neue Rezepte — an vielen Tagen keine. Eine Zeile, die
   * dann jede Nacht „stumm" meldet, ist ein Alarm, der immer schlägt. Die
   * Liste bleibt erwartet — Seite 1 läuft im Tagesgeschäft immer.
   *
   * JE MARKE misst das nicht: fällt EINE Marke aus, hält der Zulauf der
   * anderen drei diese Zeilen grün. Die Prüfung je Marke steht in
   * mart.rezept_stand und als Zeile in mart.pruefung_uebersicht.
   */
  { quelle: 'fn:rezepte', bezeichnung: 'Rezeptliste je Marke',
    system: 'foodnotify', endpunkt: 'fn:rezepte', kadenz_stunden: TAEGLICH },
  { quelle: 'fn:rezept_zutaten', bezeichnung: 'Rezeptzutaten',
    system: 'foodnotify', endpunkt: 'fn:rezept_zutaten', kadenz_stunden: TAEGLICH,
    erwartet: config.REZEPTE_NACHLADEN > 0,
    bemerkung: config.REZEPTE_NACHLADEN > 0 ? 'Neue Rezepte im Tagesgeschaeft, Umlauf REZEPT_UMLAUF_TAGE im Nachladen.'
      : 'REZEPTE_NACHLADEN = 0: Nachladen per Notschalter aus, Zutaten nur fuer neue Rezepte.' },
  { quelle: 'fn:rezept_meta', bezeichnung: 'Rezeptgewicht und Portion',
    system: 'foodnotify', endpunkt: 'fn:rezept_meta', kadenz_stunden: TAEGLICH,
    erwartet: config.REZEPTE_NACHLADEN > 0,
    bemerkung: config.REZEPTE_NACHLADEN > 0 ? undefined
      : 'REZEPTE_NACHLADEN = 0: Nachladen per Notschalter aus, Meta nur fuer neue Rezepte.' },
  /*
   * `fn:rezept` ist NICHT erwartet (Review 15.10.2026). Er laeuft nur fuer
   * Verweise auf unbekannte Rezepte und im Umlauf fuer in_liste = false —
   * im Dauerbetrieb also ein paar Aufrufe alle 14 Tage, und in der ersten
   * Nacht verbraucht der Backfill das Budget, bevor ein Kopf drankommt.
   * Eine Wochenkadenz schluege dauernd falsch an. Ob Verweise liegen
   * bleiben, misst mart.rezept_stand.verweise_ohne_rezept je Marke.
   */
  { quelle: 'fn:rezept', bezeichnung: 'Rezeptkopf einzeln (nur ueber Verweis bekannte Rezepte)',
    system: 'foodnotify', endpunkt: 'fn:rezept', kadenz_stunden: WOECHENTLICH,
    erwartet: false,
    bemerkung: 'Nur fuer Verweise und im 14-Tage-Umlauf — kein fester Takt. '
             + 'Pruefung je Marke: mart.rezept_stand (verweise_ohne_rezept, nicht_gefunden).' },

  // --- Yext: gemessen an der Tabelle ------------------------------------
  /*
   * Der Yext-Nachlauf schreibt KEINE `sync.aufgabe` — er hängt an der Uhr
   * und nicht an der Warteschlange. Gemessen wird deshalb direkt an den
   * Zieltabellen, und das ist hier ohnehin die schärfere Prüfung: am
   * 10.08.2026 lief der Nachlauf täglich sauber, der Merker war frisch,
   * und `core.bewertung_thema` stand auf null Zeilen. Ein frischer
   * Zeitstempel neben leeren Tabellen ist der irreführendste Zustand,
   * den dieses System kennt.
   */
  { quelle: 'yext:bewertung_stand', bezeichnung: 'Bewertungsstand je Betrieb und Monat',
    system: 'yext', tabelle: { schema: 'core', name: 'bewertung_stand', zeitspalte: 'geladen_am' },
    kadenz_stunden: 48 },
  { quelle: 'yext:bewertung', bezeichnung: 'Einzelbewertungen mit Text',
    system: 'yext', tabelle: { schema: 'core', name: 'bewertung', zeitspalte: 'geladen_am' },
    kadenz_stunden: 48 },
  /*
   * Die vier Analytics-Tabellen hängen an EINEM Aufruf (`analyticsLaden()`)
   * und tragen deshalb denselben Merker. Antwort und Note standen bis 0130
   * nicht im Register — vom 18.09. bis 05.10.2026 standen sie still wie die
   * beiden anderen, und keine Prüfung hätte es je gemeldet.
   */
  { quelle: 'yext:bewertung_thema', bezeichnung: 'Themen aus den Bewertungen',
    system: 'yext', tabelle: { schema: 'core', name: 'bewertung_thema', zeitspalte: 'geladen_am' },
    merker: 'yext_analytics', kadenz_stunden: 48 },
  { quelle: 'yext:betrieb_sichtbarkeit', bezeichnung: 'Sichtbarkeit je Betrieb',
    system: 'yext', tabelle: { schema: 'core', name: 'betrieb_sichtbarkeit', zeitspalte: 'geladen_am' },
    merker: 'yext_analytics', kadenz_stunden: 48 },
  { quelle: 'yext:bewertung_antwort', bezeichnung: 'Antwortverhalten auf Bewertungen',
    system: 'yext', tabelle: { schema: 'core', name: 'bewertung_antwort', zeitspalte: 'geladen_am' },
    merker: 'yext_analytics', kadenz_stunden: 48 },
  { quelle: 'yext:bewertung_note', bezeichnung: 'Noten je Betrieb und Monat (Analytics)',
    system: 'yext', tabelle: { schema: 'core', name: 'bewertung_note', zeitspalte: 'geladen_am' },
    merker: 'yext_analytics', kadenz_stunden: 48 },

  // --- Bounti: gemessen an den Tabellen ---------------------------------
  /*
   * Wie bei Yext und beim Wetter: der Bounti-Nachlauf haengt an der Uhr und
   * stellt keine Posten in die Warteschlange — gemessen wird deshalb direkt
   * an den Zieltabellen.
   *
   * KADENZ 48 STUNDEN fuer alles, was jede Nacht angefasst wird. Der
   * Nachlauf laeuft hoechstens alle 20 Stunden; 48 laesst einen
   * ausgefallenen Lauf durch und schlaegt beim zweiten an.
   *
   * `erwartet` HAENGT AM TOKEN, und das ist der Unterschied zwischen einer
   * Pruefzeile und einem Dauerlaerm. Ohne BOUNTI_API_TOKEN ueberspringt der
   * Nachlauf sich selbst — die Tabellen bleiben dann zu Recht leer, und
   * ohne diese Zeile meldete `zulaufPruefen()` JEDEN Lauf als `teilweise`
   * und `/status` waere dauerhaft rot. Ein Alarm, der immer schlaegt, ist
   * keiner (dieselbe Ueberlegung wie bei den `erwartet: false`-Eintraegen
   * weiter unten).
   *
   * Sichtbar bleibt der Zustand trotzdem: `mart.quelle_zulauf` fuehrt die
   * Zeilen weiter, nur eben als `nicht erwartet`, und `/status` sagt
   * ausdruecklich "Bounti nicht eingerichtet (kein Token)".
   */
  { quelle: 'bounti:standort', bezeichnung: 'Bounti-Standorte',
    system: 'bounti', tabelle: { schema: 'core', name: 'bounti_standort', zeitspalte: 'geladen_am' },
    kadenz_stunden: 48, erwartet: Boolean(config.BOUNTI_API_TOKEN) },
  { quelle: 'bounti:mitarbeiter', bezeichnung: 'Mitarbeitende (aktiv und archiviert)',
    system: 'bounti', tabelle: { schema: 'core', name: 'bounti_mitarbeiter', zeitspalte: 'geladen_am' },
    kadenz_stunden: 48, erwartet: Boolean(config.BOUNTI_API_TOKEN) },
  { quelle: 'bounti:zuweisung', bezeichnung: 'Kurs- und Pfadzuweisungen je Person',
    system: 'bounti', tabelle: { schema: 'core', name: 'bounti_zuweisung', zeitspalte: 'geladen_am' },
    kadenz_stunden: 48, erwartet: Boolean(config.BOUNTI_API_TOKEN),
    bemerkung: 'Rotation mit Obergrenze (BOUNTI_LERNEINHEITEN_JE_LAUF), kein Handbefehl. '
             + 'Rueckstand steht in mart.bounti_zuweisung_stand.' },
  { quelle: 'bounti:fortschritt', bezeichnung: 'Kursfortschritt je Standort (Bountis Aggregat)',
    system: 'bounti', tabelle: { schema: 'core', name: 'bounti_standort_fortschritt', zeitspalte: 'geladen_am' },
    kadenz_stunden: 48, erwartet: Boolean(config.BOUNTI_API_TOKEN) },
  /*
   * GEMESSEN AN `erstellt_am`, NICHT AN `geladen_am` — und das ist der
   * einzige Eintrag im ganzen Register, bei dem das noetig ist.
   *
   * Der Grund: die Auditberichte werden mit sieben Tagen Ueberlappung
   * geholt, damit ein spaeterer Abschluss noch ankommt. Damit schreibt
   * JEDER Lauf dieselben Zeilen erneut und setzt `geladen_am` neu. Eine
   * Kadenzpruefung auf `geladen_am` koennte also niemals ausschlagen — sie
   * waere genau die Sorte Zeile, die immer gruen ist und deshalb nichts
   * mehr sagt (0070, 0071, 0090). `erstellt_am` misst dagegen, ob noch
   * auditiert WIRD.
   *
   * MONATLICH statt woechentlich, weil das eine Aussage ueber den Betrieb
   * ist und nicht ueber den Importer: am 24.08.2026 benutzten GENAU DREI
   * Haeuser das Auditmodul (110, 22 und 1 Bericht). Bei so wenigen Quellen
   * ist eine Woche Stille kein Befund, ein Monat schon.
   */
  { quelle: 'bounti:auditbericht', bezeichnung: 'Durchgefuehrte Audits',
    system: 'bounti', tabelle: { schema: 'core', name: 'bounti_auditbericht', zeitspalte: 'erstellt_am' },
    kadenz_stunden: MONATLICH, erwartet: Boolean(config.BOUNTI_API_TOKEN),
    bemerkung: 'An erstellt_am gemessen: die 7-Tage-Ueberlappung setzt geladen_am jede Nacht '
             + 'neu, eine Pruefung darauf koennte nie ausschlagen. Nur drei Haeuser auditieren '
             + '(Stand 24.08.2026).' },

  // --- LINA-Betriebsberichte (0113-0115) --------------------------------
  /*
   * Je aktivem Betriebsbericht eine Zeile. Die Kadenz folgt der
   * Fensterklasse: ein Tagesbericht (T) bekommt jede Nacht den jüngsten
   * reifen Tag, ein Wochenbericht (W) jede Woche ein Fenster, ein
   * Monatsbericht einmal im Monat — plus im Backfill ohnehin jede Nacht.
   *
   * `erwartet` HÄNGT AN DER NOTBREMSE. Mit BETRIEBSBERICHT_JE_LAUF = 0 holt
   * der Lauf absichtlich nichts; ohne diese Kopplung meldete zulaufPruefen()
   * dann jeden Lauf als `teilweise` — ein Alarm, der immer schlägt, ist
   * keiner (dieselbe Überlegung wie beim Bounti-Token). Sichtbar bleibt es:
   * die Zeile steht als `nicht erwartet` mit Begründung da.
   */
  ...BETRIEBSBERICHTE
    .filter(b => b.aktiv)
    .map((b): Quelle => ({
      quelle: b.key, bezeichnung: `Betriebsbericht ${b.bericht}: ${b.zweck}`,
      system: 'lina', endpunkt: b.key,
      // Ein Bericht mit laufendem Monat (97, seit 0120) wird jede Nacht geholt
      // und muss darum auch jede Nacht Zulauf haben — sonst fiele ein
      // stehender Teilmonat erst nach fuenf Wochen auf.
      kadenz_stunden: b.klasse === 'T' || b.laufenderMonat ? TAEGLICH
        : b.klasse === 'W' ? WOECHENTLICH : MONATLICH,
      erwartet: config.BETRIEBSBERICHT_JE_LAUF > 0,
      fensterklasse: b.klasse,
      bemerkung: config.BETRIEBSBERICHT_JE_LAUF > 0 ? undefined
        : 'BETRIEBSBERICHT_JE_LAUF = 0: Betriebsberichte sind per Notbremse abgeschaltet.',
    })),
  /*
   * Gutscheine (81/82): registriert, nicht geholt. Wilma Wunder Düsseldorf
   * verkauft keine LINA-Gutscheine (200 mit 0 Zeilen, Vermessung
   * 22.09.2026). Bevor 5.115 Aufrufe Backfill für Leerzeilen laufen, an
   * einem Betrieb MIT Gutscheinumsatz messen — offene-punkte.md.
   */
  ...BETRIEBSBERICHTE
    .filter(b => b.bericht === 81 || b.bericht === 82)
    .map((b): Quelle => ({
      quelle: b.key, bezeichnung: `Betriebsbericht ${b.bericht}: ${b.zweck}`,
      system: 'lina', endpunkt: b.key, kadenz_stunden: MONATLICH, erwartet: false,
      fensterklasse: b.klasse,
      bemerkung: 'Registriert, nicht aktiv: an Duesseldorf 0 Zeilen. Erst an einem Betrieb mit '
               + 'Gutscheinumsatz messen (offene-punkte.md).',
    })),
  /*
   * Finanzwege (88): ABGESCHALTET am 23.09.2026, nicht stumm (harte Regel 10).
   * 97 liefert dieselbe Finanzwegtabelle je Tag aus einem Monatsaufruf —
   * drei Stichproben identisch, zuletzt Januar 2019. Die Zeile steht hier,
   * damit niemand die fehlenden 88-Aufgaben für einen Ausfall hält, und
   * damit `mart.betriebsbericht_luecke` 88 nicht mehr als fehlend meldet.
   */
  ...BETRIEBSBERICHTE
    .filter(b => b.bericht === 88)
    .map((b): Quelle => ({
      quelle: b.key, bezeichnung: `Betriebsbericht ${b.bericht}: ${b.zweck}`,
      system: 'lina', endpunkt: b.key, kadenz_stunden: TAEGLICH, erwartet: false,
      fensterklasse: b.klasse,
      bemerkung: 'Abgeschaltet 23.09.2026 (Entscheidung Eugene): die Finanzwege kommen nur noch aus '
               + 'Bericht 97 (Tagesabschluss), der dieselbe Tabelle je Tag liefert. Bereits geladene '
               + '88-Tage bleiben als Rueckfall in mart.finanzweg_tag (entscheidungen.md, 23.09.2026).',
    })),

  // --- Bewusst still: sie stehen hier, damit sie sichtbar sind ----------
  /*
   * LINAs Warenwirtschaft ist Demodaten (AGENTS.md Regel 5). Die fünf
   * `wawi:*`-Posten wurden am 26.07.2026 einmal geholt und danach nie
   * wieder, und das ist richtig so. Ohne Eintrag wären sie in dieser
   * Sicht schlicht nicht vorhanden — und die nächste Person hielte das
   * für eine Lücke.
   */
  { quelle: 'wawi:items', bezeichnung: 'LINAs Warenwirtschaft (stellvertretend)',
    system: 'lina', endpunkt: 'wawi:items',
    kadenz_stunden: MONATLICH, erwartet: false,
    bemerkung: 'Demodaten (Regel 5). Die fuenf wawi:*-Posten wurden am 26.07.2026 einmal '
             + 'erhoben, seither bewusst nicht mehr. Einkauf und Waren kommen aus FoodNotify.' },
  /*
   * ~~DREI~~ ZWEI CORE-TABELLEN MIT NULL ZEILEN UND KEINEM SCHREIBER — am
   * 14.08.2026 in Produktion nachgezählt und im Repo gegengeprüft:
   * ~~`core.rezept`,~~ `core.pos_artikel` und `core.ware_stand` haben
   * keinerlei `INSERT` in `src/`. ~~FoodNotify hat für Rezepte keinen
   * Endpunkt.~~ Seit 0132 (15.10.2026) gibt es ihn: `core.rezept` wird über
   * fn:rezepte/fn:rezept befüllt und ist erwartet, gemessen an `zuletzt_am`
   * (jeder Listenabruf setzt ihn) — NICHT an `erstellt_am`, das ist
   * FoodNotifys Anlagedatum und sagt nichts über unseren Zulauf.
   *
   * ~~`core.pos_artikel` ist dabei der unangenehmste Fall: `AGENTS.md`
   * beschreibt ihn als die Brücke zwischen LINA-Artikel und
   * FoodNotify-Rezept (`plu = core.artikel.artikelnummer`) — als
   * bestünde sie. Sie besteht nicht.~~ Seit 0155 (19.11.2026) schreibt
   * fn:pos_artikel `core.pos_artikel` — vorerst nur für Wilma Wunder
   * (POS_ARTIKEL_MARKEN); erwartet, solange der Schalter eine Marke nennt.
   *
   * ~~`core.ware_stand` steht hier als `erwartet: false`, weil ein Alarm ohne
   * Handlungsmöglichkeit nur die Prüfzeile entwertet. Was daraus folgt,
   * steht in `docs/offene-punkte.md`.~~ Seit 0157 (19.11.2026) schreibt
   * fn:warenstamm `core.ware_stand` — vorerst nur für Wilma Wunder
   * (WARENSTAMM_MARKEN); erwartet, solange der Schalter eine Marke nennt.
   */
  { quelle: 'core:rezept', bezeichnung: 'Rezepte (FoodNotify)',
    system: 'foodnotify', tabelle: { schema: 'core', name: 'rezept', zeitspalte: 'zuletzt_am' },
    kadenz_stunden: TAEGLICH,
    bemerkung: 'Seit 0132 befuellt (fn:rezepte, fn:rezept). Gemessen an zuletzt_am. '
             + 'Je Marke: mart.rezept_stand.' },
  /*
   * ~~Kein Schreiber im Repo, 0 Zeilen~~ — seit 0155 schreibt fn:pos_artikel.
   * Gemessen an zuletzt_gesehen_am: jeder Artikel einer erfolgreichen Antwort
   * rückt nach. Steht die Spalte, kommt nichts an, auch wenn sync.aufgabe
   * „ok" meldet.
   */
  { quelle: 'core:pos_artikel', bezeichnung: 'Bruecke LINA-Artikel → FoodNotify-Rezept',
    system: 'foodnotify', tabelle: { schema: 'core', name: 'pos_artikel', zeitspalte: 'zuletzt_gesehen_am' },
    kadenz_stunden: TAEGLICH, erwartet: posArtikelMarken().length > 0,
    bemerkung: posArtikelMarken().length > 0
      ? 'Seit 0155 befuellt (fn:pos_artikel), gemessen an zuletzt_gesehen_am. Je Anbindung: mart.pos_artikel_abdeckung.'
      : 'POS_ARTIKEL_MARKEN leer: kein Zulauf erwartet.' },
  /*
   * Seit 0166 befüllt (fn:betrieb_rezepte über core.rezept_betrieb_laden()).
   * Gemessen an zuletzt_gesehen_am: jedes Rezept einer erfolgreichen Antwort rückt nach.
   */
  { quelle: 'core:rezept_betrieb', bezeichnung: 'Rezept → Besitzer-Betrieb',
    system: 'foodnotify', tabelle: { schema: 'core', name: 'rezept_betrieb', zeitspalte: 'zuletzt_gesehen_am' },
    kadenz_stunden: TAEGLICH,
    bemerkung: 'Seit 0166 befuellt (fn:betrieb_rezepte), gemessen an zuletzt_gesehen_am. Je Marke: mart.rezept_betrieb_stand.' },
  /*
   * ~~Kein Schreiber im Repo, 0 Zeilen~~ — seit 0157 schreibt fn:warenstamm
   * über core.warenstamm_laden(). Gemessen an zuletzt_gesehen_am: jedes
   * Produkt einer erfolgreichen Antwort rückt nach.
   */
  { quelle: 'core:ware_stand', bezeichnung: 'Warenstamm und Listenpreis (FoodNotify)',
    system: 'foodnotify', tabelle: { schema: 'core', name: 'ware_stand', zeitspalte: 'zuletzt_gesehen_am' },
    kadenz_stunden: TAEGLICH, erwartet: warenstammMarken().length > 0,
    bemerkung: warenstammMarken().length > 0
      ? 'Seit 0157 befuellt (fn:warenstamm), gemessen an zuletzt_gesehen_am. Je Kostenstelle: mart.warenstamm_stand.'
      : 'WARENSTAMM_MARKEN leer: kein Zulauf erwartet.' },
  /**
   * WETTER — Bright Sky auf DWD-Messdaten, seit Migration `0086`.
   *
   * Gemessen an der Zieltabelle und nicht an `sync.aufgabe`: der Abruf läuft
   * als Nachlauf und stellt keine Posten ein. Genau der Fall, für den
   * `tabelle` in diesem Register steht.
   *
   * KADENZ wie ein Kalendertag plus Reserve. Das rollierende Fenster schreibt
   * jede Nacht die letzten 14 Tage neu — bleibt `geholt_am` stehen, hat der
   * Nachlauf nicht gearbeitet oder Bright Sky antwortet nicht mehr. Beides
   * will jemand gelesen haben, bevor die Wetterkacheln still altern.
   */
  { quelle: 'wetter:stunde', bezeichnung: 'Wetter je Gitterpunkt und Stunde (DWD/Bright Sky)',
    system: 'wetter', tabelle: { schema: 'manual', name: 'wetter_stunde', zeitspalte: 'geholt_am' },
    kadenz_stunden: TAEGLICH,
    bemerkung: 'Rollierendes Fenster ueber 14 Tage plus Backfill mit Obergrenze. '
             + 'Rueckstand steht in mart.wetter_rueckstand.' },
  /**
   * PERSONAL JE STUNDE — LINAs Third-Party-API, seit Migration `0149`.
   *
   * An der Tabelle gemessen wie Wetter und Bounti: der Dienst stellt keine
   * Posten ein. MIT MERKER wie die Yext-Analytics (0130), weil an der
   * Tabelle allein „wir fragen nicht mehr" genauso aussieht wie „wir fragen,
   * und LINA lehnt ab" — `tpapi_personal` stempelt den Versuch und traegt
   * den Fehlertext.
   *
   * KADENZ 48 STUNDEN statt eines Tages: das Fenster schreibt jede Nacht die
   * letzten 14 Tage neu, `geladen_am` muesste also taeglich frisch sein —
   * aber ein Lauf, der wegen 429 bei allen Betrieben nichts laedt, ist an
   * EINEM Tag ein Bremsen und erst am zweiten ein Befund.
   *
   * `erwartet` HAENGT AN DEN SCHLUESSELN, dieselbe Ueberlegung wie beim
   * Bounti-Token: ohne `LINA_API_SCHLUESSEL` ueberspringt sich der Dienst,
   * und eine Pruefzeile, die dann jede Nacht schlaegt, wird abgeschaltet.
   */
  { quelle: 'tpapi:personalkosten_stunde', bezeichnung: 'Personen und Lohnkosten je Betrieb und Stunde (TPAPI)',
    system: 'tpapi', tabelle: { schema: 'core', name: 'personalkosten_stunde', zeitspalte: 'geladen_am' },
    merker: 'tpapi_personal', kadenz_stunden: 48,
    erwartet: Object.keys(config.TPAPI_SCHLUESSEL).length > 0,
    bemerkung: Object.keys(config.TPAPI_SCHLUESSEL).length > 0
      ? 'Fenster 14 Tage plus Backfill mit Obergrenze. Zugang je Betrieb in mart.tpapi_zugang, '
        + 'Rueckstand in mart.personal_rueckstand.'
      : 'LINA_API_SCHLUESSEL nicht gesetzt: TPAPI nicht eingerichtet.' },
  /**
   * TPAPI STUFE 2 — der Rohabzug, seit Migration `0151` (Plan
   * docs/plan-tpapi-stufe2.md).
   *
   * JE ENDPUNKTGRUPPE EIN EINTRAG, nicht einer für alles. Drei Endpunkte
   * schreiben in `core.tpapi_abruf`; an der ganzen Tabelle gemessen sähe ein
   * Journal, das seit Tagen nichts liefert, wie „ok" aus, solange die
   * Personalkosten je Tag weiterlaufen. Deshalb misst jeder Eintrag nur seine
   * Zeilen (`filter` auf `endpunkt`). Merker je Modul (`tpapi_revenue`,
   * `tpapi_personal_tag`, `tpapi_artikel`, geschrieben von
   * src/tpapi/rohabzug.ts): gefragt ist nicht geliefert (0130).
   *
   * GELIEFERT HEISST HIER: eine Antwort mit HTTP 200 wurde gesichert, auch
   * eine leere oder unveränderte (`abgerufen_am` wird dann trotzdem frisch).
   * Ob sie in die Auswertungen kam, misst erst Schritt 2b.
   *
   * KADENZ 48 STUNDEN für das, was jede Nacht im Fenster neu geholt wird —
   * dieselbe Überlegung wie beim Personal je Stunde: 429 bei allen ist an
   * einem Tag ein Bremsen, erst am zweiten ein Befund. Der Artikelstamm wird
   * je Betrieb und Liste wöchentlich geholt (TPAPI_STAMM_TAGE): eine Woche plus
   * Reserve.
   *
   * `erwartet` hängt an den Schlüsseln wie beim Personal je Stunde. Die
   * Prognose ist seit 0153 erwartet (die Formprobe vom 12.11.2026 hat from/to
   * gemessen), dazu je Zieltabelle des Laders raw → core ein Eintrag.
   */
  ...tpapiStufe2Quellen(),
] as const

/**
 * Das Register in `sync.quelle` spiegeln — bei jedem Lauf.
 *
 * Vollabgleich statt Upsert-und-liegenlassen: eine Quelle, die hier
 * verschwindet, verschwindet auch aus der Sicht. Sonst bliebe ein
 * abgeschalteter Endpunkt für immer als „stumm" stehen und färbte die
 * Prüfzeile — bis jemand die Zeile nicht mehr liest.
 *
 * Wirft nie. Das Register ist die Beobachtung über die Arbeit, nicht die
 * Arbeit.
 */
/**
 * Das konfigurierte Rueckschaufenster eines Tagesberichts, sonst null.
 *
 * Seit 0100 steht es in `sync.quelle.nachzuegler_tage`, damit
 * `mart.nachzuegler_tiefe` den Rand des Fensters am KONFIGURIERTEN Wert
 * misst — nicht am groessten je beobachteten Abstand. Der lag bei 60, weil
 * Lauf 1 am 26.07.2026 einige Tage mit Abstand 23–60 einmalig holte, und
 * die Pruefzeile "Aenderungen am Rand des Fensters" konnte fuer keinen
 * LINA-Bericht anschlagen (gemessen 10.09.2026). Die Zahl hier ist dieselbe,
 * die `linaNachfuellen()` beim Einreihen benutzt — eine Quelle, zwei Leser.
 */
export function nachzueglerFenster(endpunktKey: string | undefined): number | null {
  if (!endpunktKey) return null
  const ep = ENDPUNKTE.find(e => e.key === endpunktKey)
  if (!ep || ep.schrittweite !== 'tag') return null
  return ep.nachzuegler_tage ?? config.NACHZUEGLER_TAGE
}

export async function quellenSpiegeln(): Promise<number> {
  try {
    await query(
      `INSERT INTO sync.quelle
         (quelle, bezeichnung, system, endpunkt, schema_name, tabelle, zeitspalte,
          kadenz_stunden, erwartet, bemerkung, nachzuegler_tage, fensterklasse, merker,
          filter_spalte, filter_werte)
       SELECT q->>'quelle', q->>'bezeichnung', q->>'system', q->>'endpunkt',
              q->>'schema_name', q->>'tabelle', q->>'zeitspalte',
              (q->>'kadenz_stunden')::int, (q->>'erwartet')::boolean, q->>'bemerkung',
              (q->>'nachzuegler_tage')::int, q->>'fensterklasse', q->>'merker',
              q->>'filter_spalte',
              CASE WHEN jsonb_typeof(q->'filter_werte') = 'array'
                   THEN ARRAY(SELECT jsonb_array_elements_text(q->'filter_werte')) END
         FROM jsonb_array_elements($1::jsonb) AS q
       ON CONFLICT (quelle) DO UPDATE
          SET bezeichnung = excluded.bezeichnung, system = excluded.system,
              endpunkt = excluded.endpunkt, schema_name = excluded.schema_name,
              tabelle = excluded.tabelle, zeitspalte = excluded.zeitspalte,
              kadenz_stunden = excluded.kadenz_stunden, erwartet = excluded.erwartet,
              bemerkung = excluded.bemerkung,
              nachzuegler_tage = excluded.nachzuegler_tage,
              fensterklasse = excluded.fensterklasse,
              merker = excluded.merker,
              filter_spalte = excluded.filter_spalte,
              filter_werte = excluded.filter_werte`,
      [JSON.stringify(QUELLEN.map(q => ({
        quelle: q.quelle, bezeichnung: q.bezeichnung, system: q.system,
        endpunkt: q.endpunkt ?? null,
        schema_name: q.tabelle?.schema ?? null,
        tabelle: q.tabelle?.name ?? null,
        zeitspalte: q.tabelle?.zeitspalte ?? null,
        kadenz_stunden: q.kadenz_stunden,
        erwartet: q.erwartet ?? true,
        bemerkung: q.bemerkung ?? null,
        nachzuegler_tage: nachzueglerFenster(q.endpunkt),
        fensterklasse: q.fensterklasse ?? null,
        merker: q.merker ?? null,
        filter_spalte: q.tabelle?.filter?.spalte ?? null,
        filter_werte: q.tabelle?.filter?.werte ?? null,
      })))])

    const weg = await query<{ quelle: string }>(
      `DELETE FROM sync.quelle WHERE quelle <> ALL($1::text[]) RETURNING quelle`,
      [QUELLEN.map(q => q.quelle)])
    if (weg.length > 0) {
      log.info('quellen aus dem register entfernt', { quellen: weg.map(w => w.quelle) })
    }
    return QUELLEN.length
  } catch (e) {
    log.error('quellenregister nicht gespiegelt — der Lauf geht weiter',
      { fehler: String(e).slice(0, 300) })
    return 0
  }
}
