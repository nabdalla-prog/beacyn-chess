import { useEffect, useMemo, useState } from 'react'
import { Chess, type Square } from 'chess.js'
import type { Key } from '@lichess-org/chessground/types'
import { Board } from './Board'
import { MiniBoard } from './MiniBoard'
import { OpeningDrill } from './OpeningDrill'
import { OpeningQuiz } from './OpeningQuiz'
import { useTraining } from './useTraining'
import { legalDests, START_FEN } from '../game/session'
import { identifyOpening, loadBook, type OpeningBook } from '../coach/openings'
import { addCustomLine, allCourses, drillQueue, dueLines, learnedCount, lineStatus, MAX_CUSTOM_LINES, MAX_LINE_PLIES, parseMoves, PATH, playOnFen, removeCustomLine, shuffle, spotPositions, stepNeeds, type PathStep, type OpeningsRoute } from '../training/courses'
import type { Repertoire } from '../training/repertoires'
import type { Card } from '../training/srs'
import type { TrainingState } from '../training/store'

type Update = (fn: (s: TrainingState) => TrainingState) => void

const go = (hash: string) => {
  location.hash = hash
}
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

interface Props {
  route: OpeningsRoute
  /** An unfinished game would be lost by starting another. */
  gameInProgress: boolean
  onPlayOn: (color: 'w' | 'b', fen: string) => void
}

export default function OpeningsView(props: Props) {
  const [t, update] = useTraining()
  if (!t) return <p className="muted center">Loading…</p>
  return <Loaded {...props} t={t} update={update} />
}

function Loaded({ route, gameInProgress, onPlayOn, t, update }: Props & { t: TrainingState; update: Update }) {
  const [now] = useState(() => Date.now())
  // A drill's lines are chosen once, so finishing a line doesn't reshuffle the session.
  const [queue] = useState(() => (route.kind === 'review' ? dueLines(t, now) : route.kind === 'drill' ? drillQueue(t, route, now) : []))

  if (route.kind === 'quiz') {
    const course = allCourses(t).find((c) => c.id === route.id)
    const positions = course ? spotPositions(course, t.openingCards) : []
    if (course && positions.length) return <OpeningQuiz course={course} positions={positions} mode={route.mode} best={t.openingBests[`${course.id}:${route.mode}`]} update={update} onExit={() => go(`#/openings/course/${course.id}`)} />
    return (
      <section className="card new-game">
        <h2>Learn a line first</h2>
        <p>This step uses positions from lines you’ve learned.</p>
        <a className="primary link-btn" href={course ? `#/openings/course/${course.id}` : '#/openings'}>
          Back to {course?.name ?? 'Openings'}
        </a>
      </section>
    )
  }
  if (route.kind === 'review' || route.kind === 'drill') {
    const course = route.kind === 'drill' ? allCourses(t).find((c) => c.id === route.id) : undefined
    const home = course ? `#/openings/course/${course.id}` : '#/openings'
    if (queue.length) return <OpeningDrill initial={queue} mode={route.kind === 'review' ? 'review' : route.mode} title={course?.name ?? 'Openings'} update={update} onExit={() => go(home)} />
    return (
      <section className="card new-game">
        <h2>Nothing to play here</h2>
        <p>{route.kind === 'review' || route.mode === 'review' ? 'No lines are due right now.' : route.mode === 'learn' ? 'You’ve learned every line in this course.' : 'Learn a line first, then come back.'}</p>
        <a className="primary link-btn" href={home}>
          Back to {course?.name ?? 'Openings'}
        </a>
      </section>
    )
  }
  if (route.kind === 'new') return <LineEditor t={t} update={update} />
  if (route.kind === 'course') {
    const course = allCourses(t).find((c) => c.id === route.id)
    if (course) return <CoursePage course={course} t={t} now={now} update={update} gameInProgress={gameInProgress} onPlayOn={onPlayOn} />
  }
  return <Library t={t} now={now} />
}

function Library({ t, now }: { t: TrainingState; now: number }) {
  const [side, setSide] = useState<'all' | 'w' | 'b'>('all')
  const courses = allCourses(t)
  const due = dueLines(t, now)
  const lines = courses.flatMap((c) => c.lines)
  const known = lines.filter((l) => lineStatus(t.openingCards[l.id], now) === 'known').length
  const learned = lines.filter((l) => t.openingCards[l.id]).length
  return (
    <div className="openings" data-testid="openings">
      <section className="card openings-top" aria-labelledby="openings-title">
        <div>
          <h2 id="openings-title">Openings</h2>
          <p className="muted">Follow a line once, play it from memory, and review it just before you’d forget it.</p>
          <p className="small">
            <strong>{learned}</strong> of {lines.length} lines started · <strong>{known}</strong> known
          </p>
        </div>
        <div className="row wrap">
          {due.length > 0 ? (
            <a className="primary link-btn" href="#/openings/review">
              Review {count(due.length, 'line')}
            </a>
          ) : (
            <span className="small muted">{learned ? 'No reviews due.' : 'Pick a course to start.'}</span>
          )}
          <a className="small-btn link-btn" href="#/openings/new">
            Add my own line
          </a>
        </div>
      </section>
      <div className="segmented openings-filter" role="group" aria-label="Show courses for">
        {(['all', 'w', 'b'] as const).map((s) => (
          <button key={s} type="button" className={side === s ? 'on' : ''} aria-pressed={side === s} onClick={() => setSide(s)}>
            {s === 'all' ? 'All' : s === 'w' ? 'As White' : 'As Black'}
          </button>
        ))}
      </div>
      <ul className="course-grid">
        {courses
          .filter((c) => side === 'all' || c.color === side)
          .map((c) => {
            const started = learnedCount(c, t.openingCards)
            const dueHere = due.filter((d) => d.course.id === c.id).length
            return (
              <li key={c.id}>
                <a className="card course-card" href={`#/openings/course/${c.id}`}>
                  <MiniBoard moves={c.lines[0].moves} color={c.color} />
                  <span className="course-text">
                    <strong>{c.name}</strong>
                    <span className="small muted">
                      {c.color === 'w' ? 'White' : 'Black'} · {started}/{c.lines.length} lines
                    </span>
                    {dueHere > 0 && <span className="due-tag">{dueHere} due</span>}
                  </span>
                </a>
              </li>
            )
          })}
      </ul>
    </div>
  )
}

function statusText(card: Card | undefined, now: number): string {
  const s = lineStatus(card, now)
  if (!card || s === 'new') return 'New'
  if (s === 'due') return 'Due now'
  return `${s === 'known' ? 'Known' : 'Learning'} · next in ${count(Math.max(1, Math.round((card.due - now) / 86_400_000)), 'day')}`
}

/** The course's steps in order; a locked one says what opens it. */
function TrainingPath({ course, t, gameInProgress, onPlayOn }: { course: Repertoire; t: TrainingState } & Pick<Props, 'gameInProgress' | 'onPlayOn'>) {
  const learned = course.lines.filter((l) => t.openingCards[l.id])
  const best = (step: string) => t.openingBests[`${course.id}:${step}`]
  const result = (s: PathStep): string | null => {
    if (s.id === 'learn') return `${learned.length}/${course.lines.length} lines`
    if (s.id === 'practice') return learned.length ? `${learned.filter((l) => t.openingCards[l.id].reps >= 1).length}/${course.lines.length} recalled` : null
    if (best(s.id) == null) return null
    return s.id === 'surprise' ? `Best: ${best(s.id)} right` : s.id === 'spot' ? `Best: ${best(s.id)}%` : `Best: ${best(s.id)} moves`
  }
  return (
    <section aria-labelledby="path-title" className="path">
      <h3 id="path-title">Training path</h3>
      <ol>
        {PATH.map((s, i) => {
          const missing = stepNeeds(s, course) - learned.length
          const all = s.id === 'learn' && learned.length === course.lines.length
          const body = (
            <>
              <span className="path-num" aria-hidden="true">
                {all ? '✓' : i + 1}
              </span>
              <span className="course-text">
                <strong>{s.name}</strong>
                <span className="small muted">{s.about}</span>
                <span className="small">{missing > 0 ? `Locked: learn ${count(missing, 'more line')}` : s.id === 'play' && gameInProgress ? 'Finish your current game first' : result(s)}</span>
              </span>
            </>
          )
          if (missing > 0 || all || (s.id === 'play' && gameInProgress))
            return (
              <li key={s.id} className={`card path-step ${all ? '' : 'locked'}`}>
                {body}
              </li>
            )
          return (
            <li key={s.id}>
              {s.id === 'play' ? (
                <button type="button" className="card path-step" onClick={() => onPlayOn(course.color, playOnFen(shuffle(learned)[0]))}>
                  {body}
                </button>
              ) : (
                <a className="card path-step" href={`#/openings/course/${course.id}/${s.id}`}>
                  {body}
                </a>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function CoursePage({ course, t, now, update, gameInProgress, onPlayOn }: { course: Repertoire; t: TrainingState; now: number; update: Update } & Pick<Props, 'gameInProgress' | 'onPlayOn'>) {
  const [confirming, setConfirming] = useState<string | null>(null)
  const base = `#/openings/course/${course.id}`
  const fresh = course.lines.length - learnedCount(course, t.openingCards)
  const due = course.lines.filter((l) => lineStatus(t.openingCards[l.id], now) === 'due').length
  const own = course.id.startsWith('mine-')
  return (
    <div className="openings" data-testid="course">
      <a className="small-btn link-btn back-link" href="#/openings">
        ← Openings
      </a>
      <section className="card course-head">
        <MiniBoard moves={course.lines[0].moves} color={course.color} />
        <div className="course-text">
          <h2>{course.name}</h2>
          <p>{course.summary}</p>
          <div className="row wrap">
            {due > 0 && (
              <a className="primary link-btn" href={`${base}/review`}>
                Review {count(due, 'line')}
              </a>
            )}
            {fresh > 0 && (
              <a className={due > 0 ? 'small-btn link-btn' : 'primary link-btn'} href={`${base}/learn`}>
                Learn {count(fresh, 'new line')}
              </a>
            )}
          </div>
        </div>
      </section>
      <TrainingPath course={course} t={t} gameInProgress={gameInProgress} onPlayOn={onPlayOn} />
      <h3>Lines</h3>
      <ul className="course-lines">
        {course.lines.map((l) => (
          <li key={l.id} className="card">
            <div className="course-text">
              <strong>{l.name}</strong>
              <span className="small line-san">{l.moves.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m}` : m)).join(' ')}</span>
              <span className="small muted">{statusText(t.openingCards[l.id], now)}</span>
            </div>
            <div className="row wrap">
              <a className="small-btn link-btn" href={`${base}/learn/${l.id}`} aria-label={`Learn ${l.name}`}>
                Learn
              </a>
              <a className="small-btn link-btn" href={`${base}/practice/${l.id}`} aria-label={`Practise ${l.name}`}>
                Practise
              </a>
              {own && (
                <button
                  type="button"
                  className="small-btn danger"
                  aria-label={confirming === l.id ? `Really delete ${l.name}` : `Delete ${l.name}`}
                  onClick={() => {
                    if (confirming !== l.id) return setConfirming(l.id)
                    if (course.lines.length === 1) go('#/openings')
                    update((s) => removeCustomLine(s, l.id))
                  }}
                >
                  {confirming === l.id ? 'Really delete?' : 'Delete'}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function LineEditor({ t, update }: { t: TrainingState; update: Update }) {
  const [color, setColor] = useState<'w' | 'b'>('w')
  const [name, setName] = useState('')
  const [moves, setMoves] = useState<string[]>([])
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [book, setBook] = useState<OpeningBook | null>(null)
  useEffect(() => {
    loadBook().then(setBook, () => {}) // the name suggestion is optional
  }, [])

  const { pos, played } = useMemo(() => {
    const c = new Chess()
    const list = moves.map((san) => c.move(san))
    return { pos: c, played: list }
  }, [moves])
  const found = useMemo(
    () => (book && played.length ? identifyOpening({ startFen: START_FEN, moves: played.map((m) => ({ uci: m.from + m.to + (m.promotion ?? ''), san: m.san, by: 'user' as const, timeMs: 0 })) }, book) : null),
    [book, played],
  )
  const last = played.at(-1)
  const full = t.customLines.length >= MAX_CUSTOM_LINES
  // The learner needs at least one move of their own to practise.
  const enough = moves.length >= (color === 'w' ? 1 : 2)

  const change = (next: string[]) => {
    setMoves(next)
    setError('')
  }
  const save = () => {
    const id = `own-${Date.now().toString(36)}`
    const finalName = (name.trim() || found?.name || moves.slice(0, 4).join(' ')).slice(0, 60)
    update((s) => addCustomLine(s, { id, name: finalName, color, moves }))
    go(`#/openings/course/mine-${color}`)
  }

  return (
    <div className="game-layout" data-testid="line-editor">
      <div className="board-column">
        <div className="row spread review-top">
          <a className="small-btn link-btn" href="#/openings">
            ← Openings
          </a>
          <button type="button" className="small-btn" disabled={!moves.length} onClick={() => change(moves.slice(0, -1))}>
            Undo move
          </button>
        </div>
        <div className="board-stage">
          <Board
            fen={pos.fen()}
            orientation={color === 'w' ? 'white' : 'black'}
            turnColor={pos.turn() === 'w' ? 'white' : 'black'}
            movable={moves.length < MAX_LINE_PLIES ? (pos.turn() === 'w' ? 'white' : 'black') : undefined}
            dests={legalDests(pos) as Map<Key, Key[]>}
            lastMove={last ? [last.from as Key, last.to as Key] : undefined}
            check={pos.isCheck()}
            onMove={(from, to) => change([...moves, new Chess(pos.fen()).move({ from: from as Square, to: to as Square, promotion: 'q' }).san])}
            label="Line editor board"
          />
        </div>
      </div>
      <aside className="side-panel">
        <section className="card editor-form">
          <h2>Add my own line</h2>
          <p className="small muted">Play both sides’ moves on the board, or paste them.</p>
          <div className="segmented" role="group" aria-label="I play">
            {(['w', 'b'] as const).map((c) => (
              <button key={c} type="button" className={color === c ? 'on' : ''} aria-pressed={color === c} onClick={() => setColor(c)}>
                I play {c === 'w' ? 'White' : 'Black'}
              </button>
            ))}
          </div>
          <div className="field">
            <label htmlFor="line-moves">Moves or PGN</label>
            <textarea id="line-moves" rows={3} value={text} placeholder="1. e4 e5 2. Nf3 Nc6" onChange={(e) => setText(e.target.value)} />
            <button
              type="button"
              className="small-btn"
              onClick={() => {
                const r = parseMoves(text)
                if (r.ok) change(r.moves)
                else setError(r.error)
              }}
            >
              Put on the board
            </button>
            {error && (
              <p className="error small" role="alert">
                {error}
              </p>
            )}
          </div>
          <p className="small" data-testid="editor-moves" aria-live="polite">
            {moves.length ? moves.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m}` : m)).join(' ') : 'No moves yet.'}
          </p>
          <div className="field">
            <label htmlFor="line-name">Name</label>
            <input id="line-name" className="text-input" value={name} maxLength={60} placeholder={found?.name ?? 'Optional'} onChange={(e) => setName(e.target.value)} />
          </div>
          <button type="button" className="primary" disabled={!enough || full} onClick={save}>
            Save line
          </button>
          {full && <p className="small muted">You’ve reached {MAX_CUSTOM_LINES} lines. Delete one to add another.</p>}
        </section>
      </aside>
    </div>
  )
}
