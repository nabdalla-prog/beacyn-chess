import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { PATH, playOnFen, spotPositions, stepNeeds, addCustomLine, allCourses, drillQueue, dueLines, lineStatus, otherLineWith, parseMoves, parseOpeningsHash, removeCustomLine } from './courses'
import { REPERTOIRES } from './repertoires'
import { DAY, newCard } from './srs'
import { applyOpeningDrill, emptyTraining, recordOpeningBest } from './store'
import { DEFAULT_PROFILE, DEFAULT_SETTINGS } from '../storage/db'
import { makeBackup, mergeBackup, parseBackup, type BackupData } from '../storage/backup'

const now = 1_800_000_000_000
const mine = { id: 'own-1', name: 'My line', color: 'b' as const, moves: ['e4', 'g6'] }

describe('openings: addresses', () => {
  it('reads every kind, old links included, and falls back to the library', () => {
    expect(parseOpeningsHash('#/openings')).toEqual({ kind: 'home' })
    expect(parseOpeningsHash('#/openings/review')).toEqual({ kind: 'review' })
    expect(parseOpeningsHash('#/openings/course/french/learn/french-winawer')).toEqual({ kind: 'drill', id: 'french', mode: 'learn', line: 'french-winawer' })
    expect(parseOpeningsHash('#/learn/opening/italian')).toEqual({ kind: 'course', id: 'italian' })
    expect(parseOpeningsHash('#/openings/nonsense')).toEqual({ kind: 'home' })
    expect(parseOpeningsHash('#/learn')).toBeNull()
  })
})

describe('openings: schedule', () => {
  it('early clean practice does not move the next review; a slip does', () => {
    const first = applyOpeningDrill(emptyTraining(), 'italian-piano', 0, now)
    const again = applyOpeningDrill(first, 'italian-piano', 0, now + 1000)
    expect(again.openingCards).toEqual(first.openingCards)
    const onTime = applyOpeningDrill(first, 'italian-piano', 0, now + DAY)
    expect(onTime.openingCards['italian-piano']).toMatchObject({ reps: 2, interval: 6 })
    expect(applyOpeningDrill(onTime, 'italian-piano', 1, now + 2 * DAY).openingCards['italian-piano']).toMatchObject({ reps: 0, lapses: 1 })
  })
  it('only lists due lines that still exist', () => {
    const t = { ...emptyTraining(), openingCards: { gone: newCard('gone', now - 5), 'caro-advance': newCard('caro-advance', now) } }
    expect(dueLines(t, now).map((i) => i.line.id)).toEqual(['caro-advance'])
    expect(lineStatus(t.openingCards['caro-advance'], now)).toBe('due')
    expect(lineStatus(undefined, now)).toBe('new')
  })
  it('learn picks new lines, practice the learned ones, a named line just that one', () => {
    const t = applyOpeningDrill(emptyTraining(), 'french-advance', 0, now)
    const total = REPERTOIRES.find((r) => r.id === 'french')!.lines.length
    expect(drillQueue(t, { id: 'french', mode: 'learn' }, now)).toHaveLength(total - 1)
    expect(drillQueue(t, { id: 'french', mode: 'practice' }, now)).toHaveLength(1)
    expect(drillQueue(t, { id: 'french', mode: 'learn', line: 'french-advance' }, now).map((i) => i.line.id)).toEqual(['french-advance'])
    expect(drillQueue(t, { id: 'nope', mode: 'learn' }, now)).toEqual([])
  })
})

describe('openings: training path', () => {
  const italian = REPERTOIRES.find((r) => r.id === 'italian')!
  it('quizzes only learned lines, on the learner’s turn, with a legal answer', () => {
    expect(spotPositions(italian, {})).toEqual([])
    for (const course of REPERTOIRES) {
      const spots = spotPositions(course, Object.fromEntries(course.lines.map((l) => [l.id, newCard(l.id, now)])))
      expect(spots.length).toBeGreaterThan(4)
      for (const s of spots) {
        const c = new Chess(s.fen)
        expect(c.turn()).toBe(course.color)
        expect(s.answers).toHaveLength(1) // built-in courses teach one answer
        expect(c.move(s.answers[0].san)).toMatchObject({ from: s.answers[0].from, to: s.answers[0].to })
      }
    }
  })
  it('plays on with White to move', () => {
    for (const { lines } of REPERTOIRES) for (const l of lines) expect(new Chess(playOnFen(l)).turn()).toBe('w')
  })
  it('a one-line course can still open every step', () => {
    expect(PATH.map((s) => stepNeeds(s, { ...italian, lines: italian.lines.slice(0, 1) }))).toEqual([0, 1, 1, 1, 1, 1])
  })
  it('keeps the best result', () => {
    const t = recordOpeningBest(recordOpeningBest(emptyTraining(), 'italian:clock', 9, now), 'italian:clock', 4, now)
    expect(t.openingBests).toEqual({ 'italian:clock': 9 })
  })
  it('reads the step addresses', () => {
    expect(parseOpeningsHash('#/openings/course/french/clock')).toEqual({ kind: 'quiz', id: 'french', mode: 'clock' })
    expect(parseOpeningsHash('#/openings/course/french/surprise')).toEqual({ kind: 'drill', id: 'french', mode: 'surprise', line: undefined })
  })
})

describe('openings: the user’s own lines', () => {
  it('become a course, and deleting one removes its review card', () => {
    const t = applyOpeningDrill(addCustomLine(emptyTraining(), mine), mine.id, 0, now)
    expect(allCourses(t).at(-1)).toMatchObject({ id: 'mine-b', lines: [{ id: 'own-1' }] })
    const gone = removeCustomLine(t, mine.id)
    expect(gone.customLines).toEqual([])
    expect(gone.openingCards).toEqual({})
  })
  it('a move from another of your lines is recognised', () => {
    const t = addCustomLine(addCustomLine(emptyTraining(), mine), { ...mine, id: 'own-2', name: 'Other', moves: ['e4', 'd6'] })
    const course = allCourses(t).at(-1)!
    const c = new Chess()
    c.move('e4')
    expect(otherLineWith(course, course.lines[0], c.fen(), 'd6')?.name).toBe('Other')
    expect(otherLineWith(course, course.lines[0], c.fen(), 'a6')).toBeNull()
  })
  it('reads plain moves and PGN, and explains a bad move', () => {
    expect(parseMoves('1.e4 e5 2. Nf3! Nc6 *')).toEqual({ ok: true, moves: ['e4', 'e5', 'Nf3', 'Nc6'] })
    expect(parseMoves('[Event "x"]\n\n1. e4 {best (by test)} (1. d4 d5 (1... Nf6)) 1... c5 $1 2. Nf3 d6 1-0')).toEqual({ ok: true, moves: ['e4', 'c5', 'Nf3', 'd6'] })
    expect(parseMoves('e4 e5 Ke3')).toEqual({ ok: false, error: 'Move 2: “Ke3” isn’t a legal move here.' })
    expect(parseMoves('  ').ok).toBe(false)
    expect(parseMoves('Nf3 Nf6 Ng1 Ng8 '.repeat(20)).ok).toBe(false)
  })
  it('survive a backup; damaged ones are skipped', () => {
    const data = (customLines: unknown[]) =>
      ({ games: [], profile: DEFAULT_PROFILE, settings: DEFAULT_SETTINGS, badges: {}, currentGame: null, onboarded: true, training: { ...emptyTraining(), customLines } }) as unknown as BackupData
    const bad = [{ ...mine, id: 'own-2', moves: ['e4', 'Ke3'] }, { ...mine, id: 'italian-piano' }, { ...mine, id: 'own-3', moves: [] }, { ...mine, id: 'own-4', name: 7 }]
    const r = parseBackup(JSON.stringify(makeBackup(data([mine, ...bad]))))
    if (!r.ok) throw new Error(r.error)
    expect(r.data.training.customLines).toEqual([mine])
    expect(r.skipped).toEqual(['4 opening lines'])
    expect(mergeBackup(data([]), r.data).training.customLines).toEqual([mine])
  })
})
