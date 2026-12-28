// The Openings section: built-in courses plus the user's own lines, their review
// state, and reading moves the user pastes in. Pure functions; no storage or UI.
import { Chess } from 'chess.js'
import { epd } from '../coach/openings'
import { REPERTOIRES, type Repertoire, type RepLine } from './repertoires'
import { dueCards, type Card } from './srs'
import type { TrainingState } from './store'

export interface CustomLine {
  id: string
  name: string
  color: 'w' | 'b'
  /** SAN moves from the starting position. */
  moves: string[]
}

export const MAX_CUSTOM_LINES = 300
export const MAX_LINE_PLIES = 60

export type DrillMode = 'learn' | 'practice' | 'review' | 'surprise'
export type QuizMode = 'spot' | 'clock'
export type OpeningsRoute =
  | { kind: 'home' }
  | { kind: 'new' }
  | { kind: 'review' }
  | { kind: 'course'; id: string }
  | { kind: 'quiz'; id: string; mode: QuizMode }
  | { kind: 'drill'; id: string; mode: DrillMode; line?: string }

/** "#/openings…" addresses; also the old "#/learn/opening/<id>" links. */
export function parseOpeningsHash(hash: string): OpeningsRoute | null {
  const old = /^#\/learn\/opening\/([\w-]+)$/.exec(hash)
  if (old) return { kind: 'course', id: old[1] }
  if (!/^#\/openings(\/|$)/.test(hash)) return null
  if (hash === '#/openings/new') return { kind: 'new' }
  if (hash === '#/openings/review') return { kind: 'review' }
  const m = /^#\/openings\/course\/([\w-]+)(?:\/(learn|practice|review|surprise|spot|clock)(?:\/([\w-]+))?)?$/.exec(hash)
  if (!m) return { kind: 'home' }
  if (m[2] === 'spot' || m[2] === 'clock') return { kind: 'quiz', id: m[1], mode: m[2] }
  return m[2] ? { kind: 'drill', id: m[1], mode: m[2] as DrillMode, line: m[3] } : { kind: 'course', id: m[1] }
}

type Progress = Pick<TrainingState, 'openingCards' | 'customLines'>

/** Built-in courses, then the user's own lines as one course per colour. */
export function allCourses(t: Pick<Progress, 'customLines'>): Repertoire[] {
  const own = (['w', 'b'] as const)
    .map((color): Repertoire => ({
      id: `mine-${color}`,
      name: `My ${color === 'w' ? 'White' : 'Black'} lines`,
      color,
      summary: 'Lines you added yourself.',
      lines: t.customLines.filter((l) => l.color === color).map((l) => ({ id: l.id, name: l.name, moves: l.moves, notes: {}, expectName: '' })),
    }))
    .filter((c) => c.lines.length)
  return [...REPERTOIRES, ...own]
}

export interface QueueItem {
  course: Repertoire
  line: RepLine
}

/** Every line due for review, most overdue first. Cards whose line no longer exists are ignored. */
export function dueLines(t: Progress, now: number): QueueItem[] {
  const byId = new Map(allCourses(t).flatMap((course) => course.lines.map((line) => [line.id, { course, line }] as const)))
  return dueCards(Object.values(t.openingCards), now).flatMap((c) => byId.get(c.id) ?? [])
}

export type LineStatus = 'new' | 'due' | 'learning' | 'known'

/** "Known" = recalled without a slip at two scheduled reviews in a row. */
export function lineStatus(card: Card | undefined, now: number): LineStatus {
  if (!card) return 'new'
  if (card.due <= now) return 'due'
  return card.reps >= 2 ? 'known' : 'learning'
}

export const learnedCount = (course: Repertoire, cards: Record<string, Card>) => course.lines.filter((l) => cards[l.id]).length

export function shuffle<T>(xs: T[], rng: () => number = Math.random): T[] {
  const out = [...xs]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

export function drillQueue(t: Progress, route: { id: string; mode: DrillMode; line?: string }, now: number, rng?: () => number): QueueItem[] {
  const course = allCourses(t).find((c) => c.id === route.id)
  if (!course) return []
  const items = course.lines.map((line) => ({ course, line }))
  if (route.line) return items.filter((i) => i.line.id === route.line)
  if (route.mode === 'review') return dueLines(t, now).filter((i) => i.course.id === course.id)
  if (route.mode === 'practice' || route.mode === 'surprise') return shuffle(items.filter((i) => t.openingCards[i.line.id]), rng)
  return items.filter((i) => !t.openingCards[i.line.id])
}

// ---------- the training path ----------

export type StepId = 'learn' | 'practice' | 'surprise' | 'spot' | 'clock' | 'play'

export interface PathStep {
  id: StepId
  name: string
  about: string
  /** Lines the learner must have learned first. */
  needs: number
}

/** The same lines in harder and harder forms. Later steps use only lines already learned. */
export const PATH: PathStep[] = [
  { id: 'learn', name: 'Learn', about: 'Follow a new line with arrows, then play it from memory.', needs: 0 },
  { id: 'practice', name: 'Recall', about: 'Play the lines you’ve learned with no arrows.', needs: 1 },
  { id: 'surprise', name: 'Surprise', about: 'You aren’t told which line is coming. React to each reply.', needs: 2 },
  { id: 'spot', name: 'Spot it', about: 'Dropped into a position from your lines: find the move.', needs: 2 },
  { id: 'clock', name: 'Beat the clock', about: 'As many right moves as you can in 60 seconds.', needs: 2 },
  { id: 'play', name: 'Play on', about: 'Start a real game from the end of one of your lines.', needs: 1 },
]

/** A one-line course can't reach "learn two lines", so the bar never asks for more lines than exist. */
export const stepNeeds = (step: PathStep, course: Repertoire) => Math.min(step.needs, course.lines.length)

export interface SpotPosition {
  fen: string
  lastMove: [string, string] | null
  answers: { san: string; from: string; to: string; note?: string }[]
}

/** Every different position where it's the learner's turn in lines they've learned (first moves skipped when there are enough others). */
export function spotPositions(course: Repertoire, cards: Record<string, Card>): SpotPosition[] {
  const byPos = new Map<string, SpotPosition & { ply: number }>()
  for (const line of course.lines) {
    if (!cards[line.id]) continue
    const c = new Chess()
    let last: [string, string] | null = null
    line.moves.forEach((san, ply) => {
      const fen = c.fen()
      const m = c.move(san)
      if ((ply % 2 === 0) === (course.color === 'w')) {
        const key = epd(fen)
        const seen = byPos.get(key) ?? { fen, lastMove: last, answers: [], ply }
        if (!seen.answers.some((a) => a.san === m.san)) seen.answers.push({ san: m.san, from: m.from, to: m.to, note: line.notes[ply] })
        byPos.set(key, seen)
      }
      last = [m.from, m.to]
    })
  }
  const all = [...byPos.values()]
  const later = all.filter((p) => p.ply >= 4)
  return (later.length >= 5 ? later : all).map(({ fen, lastMove, answers }) => ({ fen, lastMove, answers }))
}

/** Where "Play on" starts: the line's last position with White to move, so move numbers read normally. */
export function playOnFen(line: RepLine): string {
  const c = new Chess()
  for (const m of line.moves.slice(0, line.moves.length - (line.moves.length % 2))) c.move(m)
  return c.fen()
}

/** Is this move the answer in another line of the course at the same position? Then it isn't a mistake. */
export function otherLineWith(course: Repertoire, current: RepLine, fen: string, san: string): RepLine | null {
  const here = epd(fen)
  for (const line of course.lines) {
    if (line.id === current.id) continue
    const c = new Chess()
    for (const m of line.moves) {
      if (epd(c.fen()) === here && m === san) return line
      c.move(m)
    }
  }
  return null
}

export type ParsedMoves = { ok: true; moves: string[] } | { ok: false; error: string }

/** Reads pasted moves or a PGN's main line. Headers, comments, side lines and move numbers are skipped. */
export function parseMoves(text: string): ParsedMoves {
  if (text.length > 20_000) return { ok: false, error: 'That’s too much text for one line.' }
  let body = text.replace(/^\s*\[[^\]\n]*\]\s*$/gm, ' ').replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ')
  for (let before = ''; before !== body; ) {
    before = body
    body = body.replace(/\([^()]*\)/g, ' ')
  }
  const tokens = body
    .replace(/\$\d+/g, ' ')
    .replace(/\d+\s*(?:\.+|…)/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t))
  if (!tokens.length) return { ok: false, error: 'Add at least one move.' }
  if (tokens.length > MAX_LINE_PLIES) return { ok: false, error: `Keep a line to ${MAX_LINE_PLIES / 2} moves or fewer.` }
  const c = new Chess()
  const moves: string[] = []
  for (const t of tokens) {
    try {
      moves.push(c.move(t.replace(/[!?]+$/, '').replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O')).san)
    } catch {
      return { ok: false, error: `Move ${Math.floor(moves.length / 2) + 1}: “${t.slice(0, 12)}” isn’t a legal move here.` }
    }
  }
  return { ok: true, moves }
}

export function addCustomLine(s: TrainingState, line: CustomLine): TrainingState {
  return s.customLines.length >= MAX_CUSTOM_LINES ? s : { ...s, customLines: [...s.customLines, line] }
}

export function removeCustomLine(s: TrainingState, id: string): TrainingState {
  const openingCards = { ...s.openingCards }
  delete openingCards[id]
  return { ...s, openingCards, customLines: s.customLines.filter((l) => l.id !== id) }
}
