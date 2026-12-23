/**
 * Der Statusbericht — die Frage „muss jemand hinsehen?".
 *
 * Bewusst getrennt von `/health`. Die beiden beantworten verschiedene Fragen,
 * und sie zu vermischen wäre gefährlich:
 *
 *   /health   Lebt der Container? Ist die Datenbank erreichbar?
 *             Das ist der Container-Health-Check. Er darf NUR dann rot werden,
 *             wenn ein Neustart hilft — sonst dreht Dokploy den Container im
 *             Kreis. Eine Zugangssperre ist genau so ein Fall, in dem ein
 *             Neustart nichts löst und alles schlimmer macht.
 *
 *   /status   Läuft der Import noch, wie er soll?
 *             Das ist der Endpunkt fürs Monitoring (Uptime Kuma, Better
 *             Stack, Dokploy-Benachrichtigung). Er wird rot, wenn ein Mensch
 *             hinsehen sollte — und niemand startet daraufhin etwas neu.
 *
 * Jede Prüfung sagt selbst, was sie gefunden hat und was daraus folgt. Ein
 * Alarm ohne Handlungsanweisung kostet nur Zeit.
 */
import { config } from './config'
import { eine, query } from './db/pool'
import { zulaufStand } from './sync/zulauf'
import { speicherPruefung, speicherStand } from './sync/speicher'

export type Stufe = 'ok' | 'warnung' | 'stoerung'

export type Pruefung = {
  name: string
  stufe: Stufe
  meldung: string
  /** Was zu tun ist. Leer, solange nichts zu tun ist. */
  naechster_schritt?: string
  werte?: Record<string, unknown>
}

export type Statusbericht = {
  status: Stufe
  geprueft_am: string
  pruefungen: Pruefung[]
}

/** Die schlechteste Stufe gewinnt — wie bei der Ampel. */
function schlimmste(stufen: Stufe[]): Stufe {
  if (stufen.includes('stoerung')) return 'stoerung'
  if (stufen.includes('warnung')) return 'warnung'
  return 'ok'
}

/** Handpflege: abgewiesene Dateien, und ob überhaupt noch eingelesen wird. */
export function pflegePruefen(dateien: { datei: string; fehler: string | null; alt: boolean }[]): Pruefung {
  // Eine Datei, die es nicht mehr gibt, behält ihre letzte Zeile — sie warnt nicht ewig.
  const abgewiesen = dateien.filter(d => d.fehler && !d.alt)
  if (abgewiesen.length > 0) {
    return {
      name: 'pflege', stufe: 'warnung',
      meldung: `Abgewiesen, alte Werte gelten weiter: ${abgewiesen.map(d => `${d.datei} — ${d.fehler}`).join('; ')}`,
      naechster_schritt: 'Die Datei in pflege/ berichtigen und pushen. '
        + 'SELECT * FROM sync.pflege_import WHERE fehler IS NOT NULL;',
      werte: { dateien: dateien.length, abgewiesen: abgewiesen.length },
    }
  }
  if (dateien.length === 0 || dateien.every(d => d.alt)) {
    return {
      name: 'pflege', stufe: 'warnung',
      meldung: dateien.length === 0 ? 'noch keine Pflegedatei eingelesen' : 'seit über 48 h keine Pflegedatei eingelesen',
      naechster_schritt: 'Liegt pflege/ im Container (COPY pflege im Dockerfile)? SELECT * FROM sync.pflege_import;',
      werte: { dateien: dateien.length },
    }
  }
  return {
    name: 'pflege', stufe: 'ok',
    meldung: `alle ${dateien.length} Pflegedateien übernommen`, werte: { dateien: dateien.length },
  }
}

export async function statusErheben(): Promise<Statusbericht> {
  const p: Pruefung[] = []

  // --- 1. Ruht der Zugang? ------------------------------------------------
  //
  // Die wichtigste Meldung, und die einzige, bei der wirklich nichts läuft.
  // Kein Grund zur Panik: die Sperre läuft von selbst ab, der Importer kommt
  // ohne Zutun zurück. Aber wissen sollte man es.
  const sperre = await eine<any>(
    `SELECT art, pausiert_bis, hinweis,
            round(EXTRACT(epoch FROM (pausiert_bis - now())) / 3600, 1) AS stunden
       FROM sync.sperre_aktiv()`)
  const gesperrt = Boolean(sperre?.pausiert_bis)
  if (gesperrt) {
    p.push({
      name: 'zugang',
      // Der Anmeldefall ist der schwerere: er kann ein gesperrtes Konto
      // bedeuten, und davon gibt es genau eines.
      stufe: sperre.art === 'anmeldung' ? 'stoerung' : 'warnung',
      meldung: `LINA-Zugang ruht (${sperre.art}), noch ${sperre.stunden} h`,
      naechster_schritt:
        'Die Sperre läuft von selbst ab, es ist nichts zu tun. Wer es abkürzen will: ' +
        "im Browser anmelden und prüfen, dann SELECT sync.sperre_aufheben('name');",
      werte: { art: sperre.art, pausiertBis: sperre.pausiert_bis, hinweis: sperre.hinweis },
    })
  } else {
    p.push({ name: 'zugang', stufe: 'ok', meldung: 'Zugang frei' })
  }

  // --- 2. Kommt der Import voran? -----------------------------------------
  //
  // Nur dann ein Problem, wenn es auch etwas zu tun GAB. Eine leere
  // Warteschlange ist kein Stillstand, sondern Feierabend. Und wenn der
  // Zugang ruht, ist der Stillstand erklärt — zwei Alarme für eine Ursache
  // sind einer zu viel.
  const faellig = await eine<{ n: number }>(
    `SELECT count(*)::int AS n FROM sync.warteschlange
      WHERE erledigt_am IS NULL AND in_arbeit_seit IS NULL AND faellig_ab <= now()`)
  const letzter = await eine<{ stunden: number | null }>(
    `SELECT round(EXTRACT(epoch FROM (now() - max(erledigt_am))) / 3600, 1) AS stunden
       FROM sync.warteschlange WHERE erledigt_am IS NOT NULL`)
  const stillStunden = letzter?.stunden === null ? null : Number(letzter?.stunden)

  /**
   * NUR WAEHREND EIN LAUF LAEUFT — und das ist seit dem 25.08.2026 der
   * Unterschied zwischen einer Meldung und einem nächtlichen Fehlalarm.
   *
   * Die Schwelle von drei Stunden stammt aus der Annahme, der Zeitplan
   * starte stündlich; dann heisst „drei Stunden kein Fortschritt bei
   * fälliger Arbeit" tatsächlich „es klemmt". Der Zeitplan startet aber
   * TÄGLICH um 05:05 (nachgemessen 24.08.2026, `docs/fehlerkatalog.md`),
   * und ein Lauf endet gegen 15:15. Zwischen 15:15 und 05:05 arbeitet
   * niemand — vierzehn Stunden, in denen jede fällige Zeile diese Prüfung
   * auf `stoerung` gestellt hätte. Ein Alarm, der jede Nacht schlägt, wird
   * abgeschaltet und nimmt die echten Fälle mit.
   *
   * DIE ABDECKUNG GEHT DABEI NICHT VERLOREN. Der Fall „es startet gar kein
   * Lauf mehr" gehört nicht hierher, und er ist abgedeckt: `health.ts`
   * meldet `veraltet`, sobald 36 Stunden ohne abgeschlossenen Lauf
   * vergangen sind. Diese Prüfung beantwortet die andere Frage — kommt ein
   * LAUFENDER Lauf voran.
   */
  const laufend = await eine<{ n: number }>(
    `SELECT count(*)::int AS n FROM sync.lauf WHERE beendet_am IS NULL`)
  const laeuftGerade = Number(laufend?.n ?? 0) > 0

  const steht = !gesperrt
    && laeuftGerade
    && Number(faellig?.n ?? 0) > 0
    && stillStunden !== null && stillStunden > config.STATUS_STILLSTAND_STUNDEN
  p.push(steht
    ? {
        name: 'fortschritt',
        stufe: 'stoerung',
        meldung: `seit ${stillStunden} h kein Posten erledigt, obwohl ${faellig!.n} fällig sind`,
        naechster_schritt:
          'Läuft der Zeitplan? Hängt ein Lauf? SELECT * FROM mart.sync_status LIMIT 5; ' +
          'und im Container: pgrep -f "bun run src/sync.ts"',
        werte: { faellig: faellig?.n, stundenOhneFortschritt: stillStunden },
      }
    : {
        name: 'fortschritt',
        stufe: 'ok',
        meldung: Number(faellig?.n ?? 0) === 0
          ? 'nichts fällig'
          : !laeuftGerade
            // Regel 10: dass gerade NICHT geprüft wird, ist die Information.
            // Sonst liest sich „ok" als „läuft", und es läuft gar nichts.
            ? `${faellig!.n} fällig, aber gerade läuft kein Lauf — der nächste startet um 05:05`
            : `${faellig!.n} fällig, zuletzt vor ${stillStunden ?? '?'} h etwas erledigt`,
        werte: { faellig: faellig?.n, stundenOhneFortschritt: stillStunden, laeuftGerade },
      })

  // --- 3. Scheitern die Läufe? --------------------------------------------
  //
  // Ein einzelner abgebrochener Lauf ist Alltag (Signal, Budget, Fensterende).
  // Drei gescheiterte in Folge sind es nicht.
  // Uebersprungene und gesperrte Starts (0081) haben beendet_am gesetzt, sind
  // aber keine Laeufe: drei Skips im Fenster verdeckten drei echte Fehlschlaege.
  const laeufe = await query<{ status: string }>(
    `SELECT status FROM sync.lauf
      WHERE beendet_am IS NOT NULL AND status NOT IN ('uebersprungen','gesperrt')
      ORDER BY lauf_id DESC LIMIT 3`)
  const alleGescheitert = laeufe.length === 3 && laeufe.every(l => l.status === 'fehlgeschlagen')
  p.push(alleGescheitert
    ? {
        name: 'laeufe',
        stufe: 'stoerung',
        meldung: 'die letzten drei Läufe sind fehlgeschlagen',
        naechster_schritt: 'SELECT * FROM mart.sync_status LIMIT 5;',
      }
    : { name: 'laeufe', stufe: 'ok', meldung: 'letzte Läufe unauffällig' })

  // --- 4. Wurde etwas aufgegeben? -----------------------------------------
  //
  /**
   * Ein aufgegebener Posten ist ein Zeitraum, den niemand mehr holt. Keine
   * Störung — aber ohne diese Zeile fällt es nie auf, weil eine Lücke in den
   * Daten aussieht wie ein Tag ohne Umsatz.
   *
   * GEZÄHLT WIRD SEIT DEM 13.08.2026 NUR NOCH DAS ENDGÜLTIGE. Vorher stand
   * hier „diese Zeiträume fehlen dauerhaft" über allem, was auf `aufgegeben`
   * stand. Seit Migration 0070 holt der nächtliche Lauf jeden Posten bis zu
   * MAX_WIEDERBELEBUNGEN mal zurück — für die ist der Satz schlicht falsch,
   * und eine Warnung, die zu viel behauptet, wird genauso ignoriert wie eine,
   * die nie ausschlägt.
   */
  // 'ladefehler' (0136) ist immer endgueltig: nach LADEFEHLER_MAX_VERSUCHEN
  // abgebrochen und nicht wiederbelebt.
  //
  // SEIT 0164 AUS mart.posten_aufgegeben, nicht mehr aus der Schlange: die
  // Sicht kennt 'ueberholt' — aufgegeben, aber die Daten sind da. Zehn
  // Positionsabrufe von 10262 standen bis 25.11.2026 jede Nacht als „fehlen
  // dauerhaft" in der Meldung, obwohl alle zehn Bestellungen vollstaendig
  // geladen waren. Die Grenze 3 steht in der Sicht fest (config.test.ts haelt
  // MAX_WIEDERBELEBUNGEN darauf), deshalb hier kein Parameter mehr.
  const aufgegeben = await eine<{ endgueltig: number; offen: number }>(
    `SELECT count(*) FILTER (WHERE zustand = 'endgueltig')::int AS endgueltig,
            count(*) FILTER (WHERE zustand = 'wird erneut versucht')::int AS offen
       FROM mart.posten_aufgegeben`)
  const endgueltig = Number(aufgegeben?.endgueltig ?? 0)
  const nochOffen = Number(aufgegeben?.offen ?? 0)
  p.push(endgueltig > 0
    ? {
        name: 'aufgegebene_posten',
        stufe: 'warnung',
        meldung: `${endgueltig} Posten endgültig aufgegeben — diese Zeiträume fehlen dauerhaft`
               + (nochOffen > 0 ? `, ${nochOffen} weitere werden noch erneut versucht` : ''),
        naechster_schritt:
          "SELECT * FROM mart.posten_aufgegeben WHERE zustand = 'endgueltig';",
        werte: { endgueltig, wird_erneut_versucht: nochOffen },
      }
    : {
        name: 'aufgegebene_posten', stufe: 'ok',
        meldung: nochOffen > 0
          ? `nichts endgültig aufgegeben (${nochOffen} werden erneut versucht)`
          : 'nichts aufgegeben',
        werte: { endgueltig: 0, wird_erneut_versucht: nochOffen },
      })

  // --- 4b. Bekommt jede Quelle noch Zulauf? -------------------------------
  //
  /**
   * Die Prüfung zu AGENTS.md Regel 10, und die einzige hier, die etwas
   * findet, das gar keine Spur hinterlässt.
   *
   * Alle Prüfungen darüber setzen voraus, dass etwas SCHIEFGEHT: ein Posten
   * scheitert, ein Lauf bricht ab, eine Struktur weicht ab. Der teuerste
   * Fehler dieses Projekts hat nichts davon getan. Am 12.08.2026 fror das
   * Belegarchiv ein, die Läufe 85 bis 88 meldeten 269 von 269 Aufgaben „ok",
   * und `core.buchungsbeleg` bekam zwei Tage lang keinen einzigen Beleg. Es
   * gab nichts zu finden, weil nichts passierte.
   *
   * ZWEI STUFEN, WEIL ES ZWEI AUSFALLARTEN GIBT — dieselbe Unterscheidung wie
   * bei Yext darunter:
   *
   *   stumm, wird aber noch gefragt  → die Quelle liefert nichts. Ein Befund,
   *                                    vielleicht ein richtiger (Betriebsferien,
   *                                    keine Inventuren). Warnung.
   *   wird gar nicht mehr gefragt    → wir haben aufgehört zu fragen. Ein
   *                                    Baufehler, und der bekannte. Störung.
   */
  const zulauf = await zulaufStand()
  if (zulauf === null || Number(zulauf.erwartet) === 0) {
    // Vor dem ersten Lauf mit dieser Version ist das Register leer. Kein
    // Fehler, aber es soll dastehen — sonst hält jemand die fehlende Zeile
    // für ein „alles gut".
    p.push({
      name: 'zulauf', stufe: 'ok',
      meldung: 'Quellenregister noch nicht gefüllt — der nächste Lauf tut das',
      naechster_schritt: 'Bleibt es dabei, ist quellenSpiegeln() nicht gelaufen: '
                       + 'SELECT count(*) FROM sync.quelle;',
    })
  } else {
    const stumm = Number(zulauf.stumm)
    const ungefragt = Number(zulauf.ungefragt)
    p.push(stumm === 0
      ? {
          name: 'zulauf', stufe: 'ok',
          meldung: `alle ${zulauf.erwartet} erwarteten Quellen haben Zulauf`,
          werte: { erwartet: Number(zulauf.erwartet) },
        }
      : {
          name: 'zulauf',
          stufe: ungefragt > 0 ? 'stoerung' : 'warnung',
          meldung: ungefragt > 0
            ? `${ungefragt} Quelle(n) werden gar nicht mehr abgefragt: ${zulauf.namen.join(', ')}`
            : `${stumm} Quelle(n) ohne Zulauf: ${zulauf.namen.join(', ')}`,
          naechster_schritt:
            "SELECT * FROM mart.quelle_zulauf WHERE zustand <> 'ok'; " +
            'Auf wird_noch_gefragt sehen: false heisst, die Einreihbedingung ist kaputt ' +
            '(so wie am 12.08.2026 beim Belegarchiv), true heisst, die Quelle liefert nichts.',
          werte: { erwartet: Number(zulauf.erwartet), stumm, ungefragt, quellen: zulauf.namen },
        })
  }

  // --- 4b. Bekommt jede MARKE noch Zulauf? (0169) ------------------------
  //
  // Die Prüfung darüber misst je Quelle. Enchilada bekam ab 17.12.2026 sechs
  // Nächte keine Inventuren, und sie stand auf ok: die anderen drei Marken
  // lieferten. Ein Fehler beim Lesen ist hier selbst ein Befund.
  const ohneMarke = await query<{ marke: string; quelle: string; letzter_fehler: string | null }>(
    `SELECT marke, quelle, letzter_fehler FROM mart.fn_zulauf_marke
      WHERE zustand <> 'ok' ORDER BY marke, quelle`)
  p.push(ohneMarke.length === 0
    ? { name: 'zulauf_marke', stufe: 'ok', meldung: 'jede FoodNotify-Quelle hat bei jeder Marke Zulauf' }
    : {
        name: 'zulauf_marke', stufe: 'warnung',
        meldung: `Seit über 36 h ohne Zulauf: ${ohneMarke.map(z => `${z.marke} — ${z.quelle}`).join(', ')}`,
        naechster_schritt: "SELECT * FROM mart.fn_zulauf_marke WHERE zustand <> 'ok'; "
          + `Letzte Antwort: ${ohneMarke[0]!.letzter_fehler ?? 'keine'}`,
        werte: { anzahl: ohneMarke.length },
      })

  // --- 4c. Haben wir alle Inventuren, die FoodNotify führt? (0170) ---------
  //
  // Zulauf ist nicht Vollständigkeit: die Liste kam jede Nacht, und trotzdem
  // fehlten Wilma Wunder 17 von 423. Während eines Laufs ist ein Rückstand
  // normal; gemeldet wird nach dem Lauf.
  const inventuren = await query<{ marke: string; zustand: string; fehlend: number; zaehlung_veraltet: number }>(
    `SELECT marke, zustand, fehlend, zaehlung_veraltet FROM mart.inventur_vollstaendigkeit
      WHERE zustand <> 'ok' ORDER BY marke`)
  p.push(inventuren.length === 0
    ? { name: 'inventuren', stufe: 'ok', meldung: 'alle Inventuren aus FoodNotify sind geladen' }
    : {
        name: 'inventuren', stufe: 'warnung',
        meldung: inventuren.map(z => `${z.marke}: ${[
          z.zustand === 'nicht gefragt' ? 'seit 30 Tagen keine Liste geholt' : '',
          z.fehlend > 0 ? `${z.fehlend} Inventur(en) fehlen` : '',
          z.zaehlung_veraltet > 0 ? `${z.zaehlung_veraltet} Zählung(en) veraltet` : '',
        ].filter(Boolean).join(', ')}`).join('; '),
        naechster_schritt: 'SELECT * FROM mart.inventur_vollstaendigkeit; Der Nachtlauf holt beides selbst nach — '
          + 'steht es am nächsten Tag noch da, in sync.warteschlange nach offenen fn:inventur-Posten sehen.',
        werte: { marken: inventuren.length },
      })

  // --- 4d. Kommt die Handpflege an? ---------------------------------------
  //
  // Eine abgewiesene Datei hinterlässt die alten Werte, also sieht nichts
  // kaputt aus. So stand der Brühl trotz Korrektur weiter auf dem falschen
  // letzten offenen Tag. Gelesen wird sync.pflege_import und nicht
  // mart.pflege_stand: die Sicht führt nur acht der Tabellen.
  const pflege = await query<{ datei: string; fehler: string | null; alt: boolean }>(
    `SELECT datei, fehler, importiert_am < now() - interval '48 hours' AS alt
       FROM sync.pflege_import ORDER BY datei`)
  p.push(pflegePruefen(pflege))

  // --- 5. Hat sich LINAs Antwortstruktur geändert? ------------------------
  const abweichung = await eine<{ n: number }>(
    `SELECT count(*)::int AS n FROM sync.schema_abweichung WHERE quittiert_am IS NULL`)
  p.push(Number(abweichung?.n ?? 0) > 0
    ? {
        name: 'schema',
        stufe: 'warnung',
        meldung: `${abweichung!.n} offene Schemaabweichungen — LINA liefert etwas anderes als erwartet`,
        naechster_schritt:
          'SELECT * FROM sync.schema_abweichung WHERE quittiert_am IS NULL ORDER BY erkannt_am DESC;',
        werte: { anzahl: abweichung!.n },
      }
    : { name: 'schema', stufe: 'ok', meldung: 'Antwortstrukturen wie erwartet' })

  // --- 6. Findet die BWA ihre Betriebe? -----------------------------------
  //
  // Der Ausfall, der am 26.07.2026 7.860 Zeilen gekostet hat, ohne dass
  // irgendetwas rot wurde. Seitdem steht er hier.
  const ohneId = await eine<{ n: number }>(
    `SELECT count(*)::int AS n FROM core.betrieb WHERE lina_betrieb_id IS NULL AND aktiv`)
  p.push(Number(ohneId?.n ?? 0) > 0
    ? {
        name: 'bwa_bruecke',
        stufe: 'warnung',
        meldung: `${ohneId!.n} aktive Betriebe ohne LINA-ID — sie tauchen in keiner BWA-Auswertung auf`,
        naechster_schritt:
          'SELECT * FROM mart.betrieb_ohne_lina_id; danach analyticsFilterOptions einreihen.',
        werte: { anzahl: ohneId!.n },
      }
    : { name: 'bwa_bruecke', stufe: 'ok', meldung: 'alle aktiven Betriebe haben ihre LINA-ID' })

  // --- 7. Rückt die BWA überhaupt noch vor? -------------------------------
  //
  // Der Ausfall, den docs/lina-api-inventar.md beschreibt: ohne volle
  // BWA-Rechte liefert getKennzahlen stillschweigend Nullen statt eines
  // Fehlers. Jeder Posten meldet `ok`, jede Zahl ist 0, und niemand merkt es.
  //
  // Gemessen wird die SPITZE — der jüngste Monat, den irgendein Betrieb
  // gebucht hat. Nicht, wie viele Betriebe hinterherhängen: das ist
  // Normalzustand (26.07.2026: 62 von 141 nie gebucht, 38 der 69 buchenden
  // einen Monat hinter der Spitze) und würde die Ampel dauerhaft gelb färben.
  // Wer hinterherhängt, steht in mart.bwa_rueckstand.
  const bwa = await eine<{ spitze: string | null; monate: number | null }>(
    `SELECT max(letzter_monat) AS spitze,
            (EXTRACT(year  FROM age(date_trunc('month', now())::date, max(letzter_monat))) * 12
           + EXTRACT(month FROM age(date_trunc('month', now())::date, max(letzter_monat))))::int
              AS monate
       FROM core.bwa_buchungsstand`)
  const monate = bwa?.spitze === null || bwa?.spitze === undefined ? null : Number(bwa.monate)
  p.push(monate !== null && monate > config.STATUS_BWA_RUECKSTAND_MONATE
    ? {
        name: 'bwa_fortschritt',
        stufe: 'warnung',
        meldung: `jüngster gebuchter BWA-Monat ist ${bwa!.spitze} — ${monate} Monate zurück`,
        naechster_schritt:
          'Hat der Importer-Account noch volle BWA-Rechte? Ohne sie liefert getKennzahlen ' +
          'kommentarlos Nullen. Gegenprobe: SELECT * FROM mart.bwa_rueckstand ORDER BY letzter_monat;',
        werte: { spitze: bwa!.spitze, monateZurueck: monate },
      }
    : {
        name: 'bwa_fortschritt',
        stufe: 'ok',
        meldung: monate === null
          ? 'noch kein BWA-Buchungsstand erhoben'
          : `BWA gebucht bis ${bwa!.spitze}`,
        werte: { spitze: bwa?.spitze ?? null, monateZurueck: monate },
      })

  // --- 7. Kennen die Dashboard-Filter alle Betriebe? ----------------------
  //
  // Die Filter "Betrieb" und "Marke" in Metabase sind feste Wertelisten --
  // technisch unvermeidbar, weil die Karten natives SQL sind (siehe
  // docs/dashboards.md). Fest heisst: eine Momentaufnahme. Kommt ein Betrieb
  // dazu, fehlt er in der Auswahl.
  //
  // Das ist die gefaehrlichste Sorte Fehler, die dieses System kennt: das
  // Dashboard sieht vollstaendig richtig aus. Es fehlt nur ein Betrieb, und
  // niemand vermisst, was er nicht sieht. Deshalb wird hier nachgezaehlt.
  //
  // Behoben mit: bun run metabase/auswahllisten.ts --setzen
  const filterStand = await eine<{ betriebe: number }>(
    `SELECT count(*)::int AS betriebe FROM mart.betrieb
      WHERE betrieb IS NOT NULL AND betrieb <> ''`)
  const betriebeGesamt = Number(filterStand?.betriebe ?? 0)

  // Die Filterlisten stehen in Metabases eigener Datenbank. Sie liegt in
  // derselben Postgres-Instanz, ist aber eine ANDERE Datenbank -- ein Join
  // ist deshalb nicht moeglich, und ein zweiter Verbindungspool nur fuer
  // diese Pruefung waere zu teuer. Stattdessen liest die Pruefung den Wert,
  // den das Sync-Skript zuletzt hinterlassen hat.
  const filterSync = await eine<{ stand: number | null; alter_stunden: number | null }>(
    `SELECT (wert->>'anzahl_betriebe')::int AS stand,
            round(EXTRACT(epoch FROM (now() - gesetzt_am)) / 3600, 1)::float AS alter_stunden
       FROM sync.merker WHERE schluessel = 'metabase_auswahllisten'`)

  if (filterSync?.stand === null || filterSync?.stand === undefined) {
    p.push({
      name: 'dashboard_filter',
      stufe: 'ok',
      meldung: 'Auswahllisten noch nie abgeglichen',
      naechster_schritt:
        'Einmal "bun run metabase/auswahllisten.ts --setzen" laufen lassen, danach taeglich per Cron.',
      werte: { betriebe: betriebeGesamt, inFilter: null },
    })
  } else {
    const stand = Number(filterSync.stand)
    const fehlend = betriebeGesamt - stand
    p.push(fehlend !== 0
      ? {
          name: 'dashboard_filter',
          stufe: 'warnung',
          meldung: fehlend > 0
            ? `${fehlend} Betrieb(e) fehlen in der Filterauswahl der Dashboards`
            : `Filterauswahl kennt ${-fehlend} Betrieb(e), die es nicht mehr gibt`,
          naechster_schritt:
            'bun run metabase/auswahllisten.ts --setzen — laeuft der taegliche Cron-Auftrag noch?',
          werte: { betriebe: betriebeGesamt, inFilter: stand, alterStunden: filterSync.alter_stunden },
        }
      : {
          name: 'dashboard_filter',
          stufe: 'ok',
          meldung: `Filterauswahl kennt alle ${betriebeGesamt} Betriebe`,
          werte: { betriebe: betriebeGesamt, inFilter: stand, alterStunden: filterSync.alter_stunden },
        })
  }

  // --- Frischen sich die materialisierten Sichten noch auf? --------------
  //
  // Zehn Sichten haengen an vier Nachlaeufen, und alle vier fangen jeden
  // Fehler ab. Das ist Absicht: ein misslungener Refresh bedeutet veraltete
  // Zahlen, nicht verlorene Daten, und darf einen Import nicht scheitern
  // lassen. Der Preis war, dass ein dauerhaft scheiternder Refresh genauso
  // aussah wie ein gelungener Lauf -- sync.lauf.status kennt nur die Frage
  // "sind Aufgaben gescheitert?", und ein Refresh ist keine Aufgabe.
  //
  // Seit Migration 0091 beantwortet mart.materialisierung_stand beides: ist
  // jede Sicht so frisch wie der letzte Lauf, und haengt ueberhaupt jede an
  // einem Nachlauf. Die Sicht liest dafuer nur sync.merker, sync.lauf und
  // pg_matviews -- nie die Materialisierungen selbst.
  //
  // WARNUNG, nicht STOERUNG: die Zahlen sind veraltet, nicht falsch, und der
  // Import ist gelungen. (Der Nachlauf selbst schreibt seit dem 10.09.2026
  // log.error, wenn ein Refresh scheitert — sechzehn Naechte Pflichtartikel
  // auf altem Stand hatte davor niemand im Log gesehen.)
  const materialisierung = await query<{ sicht: string; zustand: string }>(
    `SELECT sicht, zustand
       FROM mart.materialisierung_stand
      WHERE zustand <> 'aktuell'
      ORDER BY sicht`)

  const ohneNachlauf = materialisierung.filter(m => m.zustand === 'ohne Refresh')
  const veraltet = materialisierung.filter(m => m.zustand !== 'ohne Refresh')

  if (materialisierung.length === 0) {
    p.push({
      name: 'materialisierung',
      stufe: 'ok',
      meldung: 'alle materialisierten Sichten so frisch wie der letzte Lauf',
    })
  } else {
    p.push({
      name: 'materialisierung',
      stufe: 'warnung',
      meldung: ohneNachlauf.length > 0
        ? `${ohneNachlauf.length} materialisierte Sicht(en) ohne Refresh im Nachlauf`
        : `${veraltet.length} materialisierte Sicht(en) aelter als der letzte Lauf`,
      naechster_schritt: ohneNachlauf.length > 0
        ? 'Eine neue Sicht ohne Auffrischung. Refresh in den passenden Nachlauf eintragen und in die Zuordnung von mart.materialisierung_stand (Migration 0091).'
        : 'Im Log des letzten Laufs nach "nicht aufgefrischt" suchen (log.error) -- die Nachlaeufe werfen nie. Danach mart.materialisierung_stand. Scheitert ein CONCURRENTLY-Refresh am Unique-Index, hat die Sicht Dubletten im Korn (Fall vom 25.08.-10.09.2026).',
      werte: {
        veraltet: veraltet.map(m => `${m.sicht} (${m.zustand})`),
        ohneNachlauf: ohneNachlauf.map(m => m.sicht),
      },
    })
  }

  // --- Yext: laeuft der Nachlauf, und kommen die Analytics mit? -----------
  //
  // Bis zum 10.08.2026 gab es hier gar nichts. Yext konnte still stehen — ein
  // abgelaufener Schluessel, eine geaenderte Antwortstruktur, ein Konto ohne
  // Rechte — und der einzige Hinweis waere eine Bewertungsampel gewesen, die
  // sich nicht mehr bewegt. Das faellt niemandem auf, weil sie sich ohnehin
  // traege bewegt.
  //
  // ZWEI SIGNALE, WEIL ES ZWEI AUSFALLARTEN GIBT:
  //
  //   1. Der Nachlauf haengt   -> der Merker veraltet. Faelligkeit sind 20 h,
  //      48 h Toleranz decken einen ausgefallenen Sync-Lauf ab, ohne bei jeder
  //      Verzoegerung Alarm zu schlagen.
  //   2. Die Analytics fehlen  -> der Merker ist frisch, aber die drei
  //      Tabellen sind leer. Genau dieser Zustand bestand am 10.08.2026: der
  //      Nachlauf lief taeglich sauber, `analyticsLaden` hing an keinem
  //      automatischen Pfad. Ein frischer Zeitstempel neben leeren Tabellen
  //      ist der irrefuehrendste Zustand von beiden.
  // Die Schluesselpruefung steht VOR der Abfrage: ohne Yext gibt es nichts zu
  // messen, und eine Instanz ohne Schluessel soll dafuer auch keine Zaehlung
  // ueber drei Tabellen fahren.
  if (!config.YEXT_API_KEY) {
    // Kein Schluessel ist kein Fehler: Yext ist optional. Aber es soll
    // dastehen, damit niemand leere Bewertungskarten fuer einen Defekt haelt.
    p.push({
      name: 'yext', stufe: 'ok',
      meldung: 'Yext nicht eingerichtet (kein Schlüssel) — Bewertungskarten bleiben leer',
    })
  } else {
    const yext = await eine<{
      alter_stunden: number | null; themen: number; antworten: number; noten: number
      analytics_ok: boolean | null; analytics_fehler: string | null
      verworfen: string[] | null; analytics_alter_stunden: number | null
    }>(
      `SELECT round(EXTRACT(epoch FROM (now() - (m.wert->>'beendet_am')::timestamptz)) / 3600, 1)
                AS alter_stunden,
              (SELECT count(*) FROM core.bewertung_thema)   AS themen,
              (SELECT count(*) FROM core.bewertung_antwort) AS antworten,
              (SELECT count(*) FROM core.bewertung_note)    AS noten,
              (a.wert->>'ok')::boolean AS analytics_ok,
              a.wert->>'fehler'        AS analytics_fehler,
              ARRAY(SELECT jsonb_array_elements_text(coalesce(a.wert->'verworfen', '[]')))
                AS verworfen,
              round(EXTRACT(epoch FROM (now() - (SELECT max(geladen_am)
                                                   FROM core.bewertung_thema))) / 3600, 1)
                AS analytics_alter_stunden
         FROM (SELECT 1) x
         LEFT JOIN sync.merker m ON m.schluessel = 'yext_letzter_lauf'
         LEFT JOIN sync.merker a ON a.schluessel = 'yext_analytics'`)

    const leer = Number(yext?.themen) === 0
              && Number(yext?.antworten) === 0
              && Number(yext?.noten) === 0

    /*
     * VERWORFENE ENTITÄTEN GESCHLOSSENER BETRIEBE SIND ERWARTET (29.11.2026).
     * Yext löscht den Eintrag eines geschlossenen Betriebs; die Analytics
     * klammern ihn aus (0130). Bis hierher stand jeder solche Fall als Warnung
     * in der Nachtmeldung — A_03 (Aposto Augsburg) bis 0162 von Hand
     * entfernt, dann W_09/W_10 (Wilma Wunder Hannover und Recklinghausen,
     * Läufe 214–217). Eine Warnung, die nach jeder Schließung Handarbeit
     * verlangt, ohne dass etwas fehlt, liest bald niemand mehr. Gewarnt wird
     * nur noch, wenn der Betrieb laut mart.betrieb_status NICHT geschlossen,
     * inaktiv oder Test ist — dann fehlt wirklich etwas.
     */
    const verworfenAlle = yext?.verworfen ?? []
    let verworfenOffen = verworfenAlle
    let verworfenGeschlossen: string[] = []
    if (verworfenAlle.length > 0) {
      const zu = await query<{ fremd_id: string }>(
        `SELECT f.fremd_id
           FROM manual.betrieb_fremd_id f
           JOIN mart.betrieb_status s USING (betrieb_key)
          WHERE f.system = 'yext' AND f.fremd_id = ANY($1::text[])
            AND s.status IN ('geschlossen', 'inaktiv', 'test')`, [verworfenAlle])
      verworfenGeschlossen = zu.map(r => r.fremd_id)
      verworfenOffen = verworfenAlle.filter(v => !verworfenGeschlossen.includes(v))
    }

    if (yext?.alter_stunden == null) {
      p.push({
        name: 'yext', stufe: 'warnung',
        meldung: 'Yext-Nachlauf ist noch nie gelaufen',
        naechster_schritt:
          'Einmal "bun run yext" im Container laufen lassen; danach fährt der Sync ihn selbst mit.',
      })
    } else if (yext.alter_stunden > 48) {
      p.push({
        name: 'yext', stufe: 'warnung',
        meldung: `Yext-Nachlauf seit ${yext.alter_stunden} h nicht gelaufen`,
        naechster_schritt: 'Läuft der Sync noch? Der Nachlauf hängt an ihm — siehe Prüfung "laeufe".',
        werte: { alterStunden: yext.alter_stunden },
      })
    } else if (yext.analytics_ok === false
               || (!leer && Number(yext.analytics_alter_stunden) > 48)) {
      /*
       * SEIT DEM 05.10.2026. Vorher kannte diese Prüfung nur „leer", und die
       * Tabellen waren nach dem ersten Lauf nie wieder leer. Vom 18.09. bis
       * zum 05.10.2026 lehnte Yext jeden Analytics-Aufruf ab, und hier stand
       * siebzehn Tage lang „Analytics gefüllt". Gefüllt ist nicht frisch.
       */
      p.push({
        name: 'yext', stufe: 'warnung',
        meldung: yext.analytics_ok === false
          ? `Yext-Analytics scheitern: ${yext.analytics_fehler ?? 'ohne Fehlertext'}`
          : `Yext-Analytics seit ${yext.analytics_alter_stunden} h ohne neue Zeilen`,
        naechster_schritt:
          "SELECT * FROM mart.quelle_zulauf WHERE system = 'yext'; — letzter_fehler nennt den Grund.",
        werte: {
          alterStunden: yext.alter_stunden,
          analyticsAlterStunden: yext.analytics_alter_stunden,
          fehler: yext.analytics_fehler,
        },
      })
    } else if (verworfenOffen.length > 0) {
      // Die Analytics laufen, aber ohne diese Betriebe: Yext kennt ihre
      // Entität nicht mehr, und der Betrieb gilt NICHT als geschlossen.
      p.push({
        name: 'yext', stufe: 'warnung',
        meldung: `Yext kennt zugeordnete Entitäten laufender Betriebe nicht mehr: ${verworfenOffen.join(', ')} `
               + '— sie fehlen in Themen, Antworten, Noten und Sichtbarkeit',
        naechster_schritt:
          "SELECT f.fremd_id, b.name FROM manual.betrieb_fremd_id f JOIN core.betrieb b USING (betrieb_key) "
          + `WHERE f.system = 'yext' AND f.fremd_id = ANY('{${verworfenOffen.join(',')}}'); `
          + '— geschlossen? Dann in pflege/betrieb_schliessung.csv eintragen; sonst in Yext nachsehen.',
        werte: { verworfen: verworfenOffen, verworfen_geschlossen: verworfenGeschlossen },
      })
    } else if (leer) {
      // Der irrefuehrendste der drei Zustaende: frischer Zeitstempel neben
      // leeren Tabellen. Genau so stand es am 10.08.2026 da, und genau
      // deshalb gibt es diese Pruefung.
      p.push({
        name: 'yext', stufe: 'warnung',
        meldung: 'Yext läuft, aber die Analytics-Tabellen sind leer (Themen, Antwortverhalten, Noten)',
        naechster_schritt:
          'Erwartet nur vor dem ersten Lauf mit dieser Version. Bleibt es dabei, hat analyticsLaden '
          + 'gemeldet — im Log nach "yext-analytics fehlgeschlagen" suchen.',
        werte: { alterStunden: yext.alter_stunden, themen: 0, antworten: 0, noten: 0 },
      })
    } else {
      p.push({
        name: 'yext', stufe: 'ok',
        meldung: `Yext aktuell (vor ${yext.alter_stunden} h), Analytics gefüllt`
               + (verworfenGeschlossen.length > 0
                  ? ` — ohne ${verworfenGeschlossen.length} geschlossene Betriebe (${verworfenGeschlossen.join(', ')})`
                  : ''),
        werte: {
          alterStunden: yext.alter_stunden, themen: Number(yext.themen),
          antworten: Number(yext.antworten), noten: Number(yext.noten),
          verworfen_geschlossen: verworfenGeschlossen,
        },
      })
    }
  }

  // --- Bounti: laeuft der Nachlauf, und faellt der Rueckstand? -------------
  //
  // ZWEI SIGNALE, AUS DEMSELBEN GRUND WIE BEI YEXT DARUEBER — und eines
  // davon gibt es nur hier: der Zuweisungsrueckstand.
  //
  // Zuweisungen lassen sich nicht inkrementell holen, der Lauf arbeitet sie
  // in Rotation mit einer Obergrenze ab. Damit gibt es einen Zustand, den
  // Yext nicht kennt: der Nachlauf laeuft taeglich sauber, und der Bestand
  // wird trotzdem nie vollstaendig, weil die Obergrenze zu klein ist oder
  // das Aufrufbudget jede Nacht vorher ausgeht. Von aussen sieht das aus wie
  // ein gepflegter Bestand — dieselbe Signatur wie beim Belegarchiv am
  // 12.08.2026, nur langsamer.
  //
  // Deshalb wird nicht der Rueckstand ALLEIN gemeldet (der ist beim ersten
  // Backfill normal), sondern der Rueckstand NEBEN einem frischen Merker.
  if (!config.BOUNTI_API_TOKEN) {
    p.push({
      name: 'bounti', stufe: 'ok',
      meldung: 'Bounti nicht eingerichtet (kein Token) — Schulungs- und Auditkarten bleiben leer',
    })
  } else {
    const b = await eine<{
      alter_stunden: number | null; nie: number; lerneinheiten: number; ohne_standort: number
    }>(
      `SELECT round(EXTRACT(epoch FROM (now() - (m.wert->>'am')::timestamptz)) / 3600, 1)
                AS alter_stunden,
              (SELECT count(*) FROM mart.bounti_zuweisung_stand WHERE zustand = 'nie') AS nie,
              (SELECT count(*) FROM core.bounti_lerneinheit)                           AS lerneinheiten,
              /*
               * Wer in Bounti keinen Standort hat, faellt aus JEDER
               * Betriebszahl heraus — lautlos, weil die Zuordnung zum Betrieb
               * ueber den Standort laeuft. Die Zahl gehoert neben die Quote.
               */
              (SELECT count(*) FROM core.bounti_mitarbeiter m2
                WHERE NOT m2.archiviert
                  AND NOT EXISTS (SELECT 1 FROM core.bounti_mitarbeiter_standort ms
                                   WHERE ms.mitarbeiter_id = m2.bounti_id))            AS ohne_standort
         FROM (SELECT 1) x
         LEFT JOIN sync.merker m ON m.schluessel = 'bounti_letzter_lauf'`)

    const nie = Number(b?.nie ?? 0)
    const werte = {
      alterStunden: b?.alter_stunden, nochNieGeholt: nie,
      lerneinheiten: Number(b?.lerneinheiten ?? 0),
      ohneStandort: Number(b?.ohne_standort ?? 0),
    }

    if (b?.alter_stunden == null) {
      p.push({
        name: 'bounti', stufe: 'warnung',
        meldung: 'Bounti-Nachlauf ist noch nie gelaufen',
        naechster_schritt:
          'Erst "bun run bounti:pruefen" im Container — es prüft das Token und die fünf Annahmen, '
          + 'gegen die diese Anbindung gebaut wurde. Danach fährt der Sync den Nachlauf selbst mit.',
      })
    } else if (b.alter_stunden > 48) {
      p.push({
        name: 'bounti', stufe: 'warnung',
        meldung: `Bounti-Nachlauf seit ${b.alter_stunden} h nicht gelaufen`,
        naechster_schritt: 'Läuft der Sync noch? Der Nachlauf hängt an ihm — siehe Prüfung "laeufe".',
        werte,
      })
    } else if (nie > 0) {
      p.push({
        name: 'bounti', stufe: 'warnung',
        meldung: `Bounti läuft, aber ${nie} Kurse/Pfade wurden noch nie im Detail geholt`,
        naechster_schritt:
          'Beim ersten Aufbau normal — die Zahl MUSS von Nacht zu Nacht fallen '
          + '(mart.bounti_zuweisung_stand). Bleibt sie stehen, ist BOUNTI_LERNEINHEITEN_JE_LAUF zu '
          + 'klein oder das Aufrufbudget geht vorher aus; im Log nach "bounti-zuweisungen noch im '
          + 'Rueckstand" sehen.',
        werte,
      })
    } else if (Number(b.ohne_standort) > 0) {
      // Kein Defekt, aber eine Zahl, die niemand raet: diese Menschen
      // zaehlen in KEINEM Betrieb mit, und die Schulungsquote sieht
      // trotzdem vollstaendig aus.
      p.push({
        name: 'bounti', stufe: 'warnung',
        meldung: `Bounti aktuell, aber ${b.ohne_standort} aktive Mitarbeitende haben keinen Standort`,
        naechster_schritt:
          'Sie fallen aus jeder Betriebsauswertung heraus, ohne eine Lücke zu hinterlassen. '
          + 'In Bounti einem Standort zuordnen — oder, wenn es Zentrale/Aushilfen sind, '
          + 'als bekannt abhaken.',
        werte,
      })
    } else {
      p.push({
        name: 'bounti', stufe: 'ok',
        meldung: `Bounti aktuell (vor ${b.alter_stunden} h), Zuweisungsbestand vollständig, `
               + `alle aktiven Mitarbeitenden einem Standort zugeordnet`,
        werte,
      })
    }
  }

  // --- Der MCP-Zugang ----------------------------------------------------
  //
  // Zwei Fragen an einen Dienst, der die Zahlen nach draussen gibt.
  //
  // ERSTENS: ist er ueberhaupt eingerichtet? mcp.einrichtung_offen haelt fest,
  // was die Migration nicht selbst tun konnte — die Leserolle braucht ein
  // Passwort, und das setzt ein Mensch. Ohne sie laeuft der Server nicht, und
  // das faellt sonst erst auf, wenn Daniel sich beschwert.
  //
  // ZWEITENS, und das ist der eigentliche Punkt: BENUTZT IHN JEMAND? Ein
  // Dienst ohne Zulauf ist ein Fehler, kein Normalzustand (harte Regel 10).
  // Ein MCP-Server, den niemand aufruft, sieht von aussen genauso aus wie
  // einer, der laeuft — der Unterschied steht in mcp.zugriff und nirgends
  // sonst. Deshalb eine Warnung statt Schweigen: entweder kommt niemand
  // durch die Anmeldung, oder der Zugang nuetzt nicht, wofuer er gebaut
  // wurde. Beides gehoert angesehen, keines weckt jemanden nachts.
  {
    const vorhanden = await eine<any>(
      `SELECT to_regclass('mcp.zugriff') IS NOT NULL AS da`)
    if (vorhanden?.da) {
      const offen = await query<any>(
        `SELECT punkt, meldung, behebung FROM mcp.einrichtung_offen ORDER BY punkt`)
      const n = await eine<any>(
        `SELECT count(*)::int AS aufrufe,
                count(*) FILTER (WHERE gesperrt)::int AS gesperrt,
                count(DISTINCT subject)::int AS nutzer,
                max(zeitpunkt) AS zuletzt
           FROM mcp.zugriff WHERE zeitpunkt > now() - interval '7 days'`)
      const werte = { aufrufe_7t: n?.aufrufe ?? 0, gesperrt_7t: n?.gesperrt ?? 0,
                      nutzer_7t: n?.nutzer ?? 0, zuletzt: n?.zuletzt ?? null }

      if (offen.length > 0) {
        p.push({
          name: 'mcp', stufe: 'stoerung',
          meldung: `MCP-Zugang nicht fertig eingerichtet: ${offen.map(o => o.punkt).join(', ')}`,
          naechster_schritt: offen.map(o => o.behebung).join(' — '),
          werte,
        })
      } else if ((n?.aufrufe ?? 0) === 0) {
        p.push({
          name: 'mcp', stufe: 'warnung',
          meldung: 'Der MCP-Zugang wurde in sieben Tagen kein einziges Mal aufgerufen',
          naechster_schritt:
            'Entweder kommt niemand durch die Anmeldung (mcp.nutzer_stufe prüfen), oder der '
            + 'Zugang nützt nicht, wofür er gebaut wurde. Beides ist ein Befund — ein Dienst '
            + 'ohne Zulauf ist kein Normalzustand.',
          werte,
        })
      } else {
        p.push({
          name: 'mcp', stufe: 'ok',
          meldung: `MCP-Zugang benutzt: ${werte.aufrufe_7t} Aufrufe von ${werte.nutzer_7t} `
                 + `Nutzer(n) in sieben Tagen, davon ${werte.gesperrt_7t} gesperrt`,
          werte,
        })
      }
    }
  }

  // --- Lücken je Quelle, Betrieb und Monat (0127) ---------------------------
  //
  // Anlass 29.09.2026: sieben Monate Wetter, sieben operative Betriebe ohne
  // Standort, Enchilada Aalen seit 02.08. ohne Umsatz — alles ohne Meldung,
  // weil jede Prüfung nur die Frische maß. Umsatz, Wetter und Kalender sind
  // eine Warnung: dort ist jede Lücke ein Fehler. BWA und Betriebsberichte
  // stehen als Zahl daneben — ihr Rückstand ist erwartet (Buchhaltung,
  // Nachladen) und fällt, solange alles läuft.
  try {
    const l = await query<{ quelle: string; zeilen: number; betriebe: number }>(
      `SELECT quelle, count(*)::int AS zeilen, count(DISTINCT coalesce(betrieb_key::text, betrieb))::int AS betriebe
         FROM mart.luecke_monat GROUP BY quelle`)
    const je = Object.fromEntries(l.map(x => [x.quelle, x]))
    const fehler = ['Umsatz', 'Wetter', 'Kalender'].filter(q => je[q])
    const werte = Object.fromEntries(l.map(x => [x.quelle.toLowerCase(), x.zeilen]))
    p.push(fehler.length > 0
      ? {
          name: 'luecken', stufe: 'warnung',
          meldung: `Lücken bei ${fehler.map(q => `${q} (${je[q].betriebe} Betriebe)`).join(', ')}`,
          naechster_schritt:
            `SELECT * FROM mart.luecke_monat WHERE quelle IN ('Umsatz','Wetter','Kalender') ORDER BY quelle, monat DESC;`,
          werte,
        }
      : {
          name: 'luecken', stufe: 'ok',
          meldung: 'Umsatz, Wetter und Kalender ohne Lücken'
                 + (je['BWA'] ? `; BWA: ${je['BWA'].zeilen} Monate ungebucht` : '')
                 + (je['Betriebsberichte'] ? `; Betriebsberichte: ${je['Betriebsberichte'].zeilen} Bericht-Monate im Rückstand` : ''),
          werte,
        })
  } catch (e) {
    p.push({ name: 'luecken', stufe: 'warnung', meldung: `mart.luecke_monat nicht lesbar: ${String(e).slice(0, 120)}` })
  }

  // --- Speicherplatz (0152) ------------------------------------------------
  //
  // Wann muss der Server hochskaliert werden? Die Rechnung steht in
  // mart.speicher_stand (SQL — dieselbe Zeile lesen Metabase und MCP), die
  // Zuordnung befund → Stufe in speicherPruefung() mit ihrer Begründung:
  // beobachten ist eine Warnung (ein Termin), hochskalieren, dringend, eine
  // veraltete Messung und die falsche Platte sind Störungen (503).
  try {
    p.push(speicherPruefung(await speicherStand()))
  } catch (e) {
    // Regel 10: ein Wächter, der nicht lesen kann, ist kein „ok".
    p.push({ name: 'speicher', stufe: 'stoerung',
             meldung: `mart.speicher_stand nicht lesbar: ${String(e).slice(0, 120)}`,
             naechster_schritt: 'Ist Migration 0152 angewendet? SELECT * FROM mart.speicher_stand;' })
  }

  return {
    status: schlimmste(p.map(x => x.stufe)),
    geprueft_am: new Date().toISOString(),
    pruefungen: p,
  }
}
