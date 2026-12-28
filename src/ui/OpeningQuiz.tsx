import { useEffect, useRef, useState } from 'react'
import { Chess, type Square } from 'chess.js'
import type { DrawShape } from '@lichess-org/chessground/draw'
import type { Key } from '@lichess-org/chessground/types'
import { Board } from './Board'
import { playSound } from './sound'
import { legalDests } from '../game/session'
import { shuffle, type QuizMode, type SpotPosition } from '../training/courses'
import type { Repertoire } from '../training/repertoires'
import { recordOpeningBest, type TrainingState } from '../training/store'

const ROUNDS = 10
const CLOCK_MS = 60_000
/** On the clock: how long a right or wrong answer stays on the board. */
const RIGHT_MS = 250
const WRONG_MS = 1500

/** Single positions from learned lines: untimed with the reasons, or as many as possible in a minute. */
export function OpeningQuiz({ course, positions, mode, best, update, onExit }: { course: Repertoire; positions: SpotPosition[]; mode: QuizMode; best?: number; update: (fn: (s: TrainingState) => TrainingState) => void; onExit: () => void }) {
  const timed = mode === 'clock'
  const [queue, setQueue] = useState(() => shuffle(positions))
  const [index, setIndex] = useState(0)
  /** Counts restarts, so each run gets a fresh board instead of one sliding into the next. */
  const [run, setRun] = useState(0)
  const [right, setRight] = useState(0)
  const [answer, setAnswer] = useState<{ ok: boolean; san: string; to: string; from: string } | null>(null)
  const [state, setState] = useState<'ready' | 'playing' | 'over'>(timed ? 'ready' : 'playing')
  const [left, setLeft] = useState(CLOCK_MS)
  const [previousBest] = useState(best)
  const deadline = useRef(0)

  const rounds = Math.min(ROUNDS, positions.length)
  const spot = queue[index]
  const correct = spot.answers[0]
  const canMove = state === 'playing' && !answer

  const end = () => {
    setState('over')
    playSound('end')
    update((s) => recordOpeningBest(s, `${course.id}:${mode}`, timed ? right : Math.round((right / rounds) * 100), Date.now()))
  }

  const next = () => {
    if (!timed && index + 1 >= rounds) return end()
    if (index + 1 >= queue.length) setQueue((q) => [...q, ...shuffle(positions)])
    setIndex((i) => i + 1)
    setAnswer(null)
  }

  const start = () => {
    setQueue(shuffle(positions))
    setRun((n) => n + 1)
    setIndex(0)
    setRight(0)
    setAnswer(null)
    setLeft(CLOCK_MS)
    deadline.current = Date.now() + CLOCK_MS
    setState('playing')
  }

  // The clock. Re-made when the score changes so the final score is the current one.
  useEffect(() => {
    if (!timed || state !== 'playing') return
    const id = setInterval(() => {
      const ms = deadline.current - Date.now()
      setLeft(Math.max(0, ms))
      if (ms <= 0) end()
    }, 200)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timed, state, right])

  // On the clock the next position comes by itself.
  useEffect(() => {
    if (!timed || state !== 'playing' || !answer) return
    const id = setTimeout(next, answer.ok ? RIGHT_MS : WRONG_MS)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer, state])

  const pos = new Chess(spot.fen)
  const onMove = (from: Key, to: Key) => {
    if (!canMove) return
    const hit = spot.answers.find((a) => a.from === from && a.to === to)
    if (hit) setRight((n) => n + 1)
    playSound(hit ? 'right' : 'wrong')
    const san = pos.move({ from: from as Square, to: to as Square, promotion: 'q' }).san
    setAnswer({ ok: !!hit, san, from, to })
  }

  // After an answer, show the right move played or the arrow to it.
  const shown = answer?.ok ? new Chess(spot.fen) : null
  if (shown && answer) shown.move(answer.san)
  const fen = shown ? shown.fen() : spot.fen
  const shapes: DrawShape[] = answer && !answer.ok ? [{ orig: correct.from as Key, dest: correct.to as Key, brush: 'best' }] : []
  const note = spot.answers.find((a) => a.san === answer?.san)?.note ?? correct.note
  const side = course.color === 'w' ? 'white' : 'black'
  const score = timed ? right : Math.round((right / rounds) * 100)

  return (
    <div className="game-layout opening-drill">
      <div className="board-column">
        <div className="row spread review-top">
          <button type="button" className="small-btn" onClick={onExit}>
            ← {course.name}
          </button>
          <span className="small muted">{timed ? `${Math.ceil(left / 1000)} s · ${right} right` : `Position ${index + 1} of ${rounds}`}</span>
        </div>
        <div className="board-stage">
          <Board
            key={`${run}-${index}`}
            fen={fen}
            orientation={side}
            turnColor={shown ? (side === 'white' ? 'black' : 'white') : side}
            movable={canMove ? side : undefined}
            dests={canMove ? (legalDests(new Chess(spot.fen)) as Map<Key, Key[]>) : undefined}
            lastMove={answer?.ok ? [answer.from as Key, answer.to as Key] : (spot.lastMove as Key[] | null) ?? undefined}
            check={new Chess(fen).isCheck()}
            shapes={shapes}
            resetKey={answer ? 1 : 0}
            onMove={onMove}
            label="Opening quiz board"
          />
        </div>
      </div>
      <aside className="side-panel">
        <section className={`callout puzzle-card ${answer ? (answer.ok ? 'solved' : 'wrong') : ''}`} data-testid="opening-quiz">
          <h2 className="drill-title">{timed ? 'Beat the clock' : 'Spot it'}</h2>
          <div aria-live="polite" className="drill-say">
            {state === 'ready' ? (
              <p>Positions from your {course.name} lines, one after another. You have 60 seconds.</p>
            ) : state === 'over' ? (
              <>
                <p>
                  <strong>{timed ? `Time! ${right} right ${right === 1 ? 'move' : 'moves'}.` : `${right} of ${rounds} right.`}</strong>
                </p>
                <p className="small">{previousBest == null || score > previousBest ? 'That’s your best so far.' : `Your best: ${previousBest}${timed ? '' : '%'}.`}</p>
              </>
            ) : answer ? (
              <p>
                <strong>{answer.ok ? `Yes, ${answer.san}.` : `${answer.san} isn’t in your lines here. The move is ${correct.san}.`}</strong> {note}
              </p>
            ) : (
              <p>
                <strong>What do you play here?</strong>
              </p>
            )}
          </div>
          <div className="row wrap">
            {state === 'ready' && (
              <button type="button" className="primary" onClick={start}>
                Start
              </button>
            )}
            {state === 'playing' && !timed && answer && (
              <button type="button" className="primary" onClick={next}>
                {index + 1 >= rounds ? 'See my score' : 'Next position'}
              </button>
            )}
            {state === 'over' && (
              <>
                <button type="button" className="primary" onClick={start}>
                  Again
                </button>
                <button type="button" className="small-btn" onClick={onExit}>
                  Done
                </button>
              </>
            )}
          </div>
        </section>
      </aside>
    </div>
  )
}
