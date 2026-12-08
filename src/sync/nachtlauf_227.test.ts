/**
 * Lauf 227 (08.12.2026): zehn Lesefehler desselben Kassenblatts brachen die
 * LINA-Spur ab. Am Quelltext geprüft, weil die Wege dahinter Datenbank und
 * Attrappe brauchen (e2e mit TEST_DATABASE_URL).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { LA_ROH_BEI_LADEFEHLER } from './laden'

const worker = readFileSync(new URL('./worker.ts', import.meta.url), 'utf8')
const nachfuellen = readFileSync(new URL('./nachfuellen.ts', import.meta.url), 'utf8')
const laLader = readFileSync(new URL('../ladenakte/laden.ts', import.meta.url), 'utf8')

describe('Ladefehler und die Notbremse', () => {
  test('ein ParseFehler zählt nie als Fehler in Folge, jeder andere Ladefehler nur beim ersten Auftreten', () => {
    expect(worker).toContain('const bekannt = e instanceof ParseFehler || posten.versuche > 1 || posten.wiederbelebt > 0')
    // Die alte Zeile, die jeden Ladefehler als Erstfehler zählte, ist weg.
    expect(worker).not.toContain('fehler++; stand.fehler++; stand.fehlerInFolge++; stand.erstfehler++\n          // Die Antwort kam')
  })
  test('„keine Daten" aus dem Ladenakte-Lader wird als keine_daten verbucht', () => {
    expect(worker).toContain('zeilen === LA_KEINE_DATEN')
  })
})

describe('Kassenblatt', () => {
  test('der laufende Monat wird nicht neu eingereiht, solange ein Posten offen ist', () => {
    expect(nachfuellen).toContain('AND (w.zeitraum_bis = $1::date OR w.erledigt_am IS NULL))')
  })
  test('ohne Umsatztabelle ist nur ein GESCHLOSSENER Betrieb „keine Daten"', () => {
    expect(laLader).toContain('if (!(e instanceof KassenblattOhneTabelle)) throw e')
    expect(laLader).toContain('FROM manual.betrieb_schliessung WHERE betrieb_key = $1')
  })
  test('die Rohantwort wird nach einem Ladefehler nur für die beiden Kassenblatt-Seiten gesichert', () => {
    // Nie das Stammdatenblatt: es wird vor der Rohablage bereinigt.
    expect([...LA_ROH_BEI_LADEFEHLER].sort()).toEqual(['la:jahresumsatz', 'la:tagesumsatz'])
  })
})
