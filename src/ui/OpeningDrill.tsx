import { useEffect, useMemo, useState } from 'react'
import { Chess, type Square } from 'chess.js'
import type { DrawShape } from '@lichess-org/chessground/draw'
import type { Key } from '@lichess-org/chessground/types'
import { Board } from './Board'
import { playSound } from './sound'
import { legalDests } from '../game/session'
import { otherLineWith, type DrillMode, type QueueItem } from '../training/courses'
import { applyOpeningDrill, recordOpeningBest, type TrainingState } from '../training/store'

/** guided = the move is shown and explained; recall = from memory; done = the line is finished. */
type Phase = 'guided' | 'guided-done' | 'recall' | 'done'
type Note = { text: string; tone?: 'wrong' } | null

const REPLY_MS = 450

export function OpeningDrill({ initial, mode, title, update, onExit }: { initial: QueueItem[]; mode: DrillMode; title: string; update: (fn: (s: TrainingState) => TrainingState) => void; onExit: () => void }) {
  const firstPhase: Phase = mode === 'learn' ? 'guided' : 'recall'
  // Fixed when the session starts; lines with a slip are added again at the end.
  const [queue, setQueue] = useState(initial)
  const [index, setIndex] = useState(0)
  const [phase, setPhase] = useState<Phase>(firstPhase)
  const [ply, setPly] = useState(0)
  const [slips, setSlips] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [note, setNote] = useState<Note>(null)
  const [boardKey, setBoardKey] = useState(0)
  const [clean, setClean] = useState(0)

  const { course, line } = queue[index]
  const { fens, moves } = useMemo(() => {
    const c = new Chess()
    const list = [c.fen()]
    const played = line.moves.map((san) => {
      const m = c.move(san)
      list.push(c.fen())
      return m
    })
    return { fens: list, moves: played }
  }, [line])

  const playing = phase === 'guided' || phase === 'recall'
  const userTurn = playing && ply < moves.length && (ply % 2 === 0) === (course.color === 'w')
  const expected = userTurn ? moves[ply] : null
  const fen = fens[ply]
  const pos = useMemo(() => new Chess(fen), [fen])
  const showMove = !!expected && (phase === 'guided' || revealed)
  const isRepeat = index >= initial.length

  const advance = () => {
    const next = ply + 1
    setPly(next)
    setRevealed(false)
    if (next < moves.length) return
    if (phase === 'guided') return setPhase('guided-done')
    setPhase('done')
    playSound('right')
    if (slips === 0 && !isRepeat) setClean((n) => n + 1)
    if (slips > 0) setQueue((q) => [...q, q[index]])
    update((s) => {
      const saved = applyOpeningDrill(s, line.id, slips, Date.now())
      const right = clean + (slips === 0 && !isRepeat ? 1 : 0)
      return mode === 'surprise' && index === initial.length - 1 ? recordOpeningBest(saved, `${course.id}:surprise`, right, Date.now()) : saved
    })
  }

  // The opponent's moves play themselves.
  useEffect(() => {
    if (!playing || userTurn) return
    const timer = setTimeout(advance, REPLY_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ply, phase, index])

  const begin = (i: number, p: Phase) => {
    setIndex(i)
    setPhase(p)
    setPly(0)
    setSlips(0)
    setRevealed(false)
    setNote(null)
  }

  const slip = (text: string) => {
    setSlips((n) => n + 1)
    setRevealed(true)
    setNote({ text, tone: 'wrong' })
  }

  const onMove = (from: Key, to: Key) => {
    if (!expected) return
    if (from === expected.from && to === expected.to) {
      setNote({ text: line.notes[ply] ?? `${expected.san} is the move.` })
      return advance()
    }
    setBoardKey((k) => k + 1) // put the piece back
    const san = new Chess(fen).move({ from: from as Square, to: to as Square, promotion: 'q' }).san
    if (phase === 'guided') return setNote({ text: `Follow the arrow: this line plays ${expected.san}.` })
    const other = otherLineWith(course, line, fen, san)
    if (other) return setNote({ text: `${san} belongs to another of your lines, “${other.name}”. Find the move for this one.` })
    playSound('wrong')
    slip(`${san} isn’t the move here. The line plays ${expected.san}.`)
  }

  const shapes: DrawShape[] = showMove ? [{ orig: expected.from as Key, dest: expected.to as Key, brush: 'best' }] : []
  const number = (p: number) => `${Math.floor(p / 2) + 1}${p % 2 ? '…' : '.'}`
  const last = index + 1 >= queue.length
  const done = phase === 'done'
  const hideName = mode === 'surprise' && !done

  return (
    <div className="game-layout opening-drill">
      <div className="board-column">
        <div className="row spread review-top">
          <button type="button" className="small-btn" onClick={onExit}>
            ← {title}
          </button>
          <span className="small muted">
            Line {index + 1} of {queue.length}
          </span>
        </div>
        <div className="board-stage">
          <Board
            fen={fen}
            orientation={course.color === 'w' ? 'white' : 'black'}
            turnColor={pos.turn() === 'w' ? 'white' : 'black'}
            movable={userTurn ? (course.color === 'w' ? 'white' : 'black') : undefined}
            dests={userTurn ? (legalDests(pos) as Map<Key, Key[]>) : undefined}
            lastMove={ply > 0 ? [moves[ply - 1].from as Key, moves[ply - 1].to as Key] : undefined}
            check={pos.isCheck()}
            shapes={shapes}
            resetKey={boardKey}
            onMove={onMove}
            label="Opening board"
          />
        </div>
      </div>
      <aside className="side-panel">
        <section className={`callout puzzle-card ${done && !slips ? 'solved' : note?.tone === 'wrong' ? 'wrong' : ''}`} data-testid="opening-card">
          <div>
            <h2 className="drill-title">{hideName ? 'Which line is it?' : line.name}</h2>
            <p className="small muted">
              {course.name} · {phase === 'guided' || phase === 'guided-done' ? 'Step 1: follow along' : mode === 'learn' ? 'Step 2: from memory' : 'From memory'}
            </p>
          </div>
          <div aria-live="polite" className="drill-say">
            {phase === 'guided-done' ? (
              <p>
                <strong>That’s the whole line.</strong> Now play it again without the arrows.
              </p>
            ) : done ? (
              <p>
                <strong>{slips === 0 ? 'Line complete, no slips.' : `Line complete with ${slips} slip${slips === 1 ? '' : 's'}.`}</strong>{' '}
                {slips > 0 && 'You’ll play it once more at the end of this session.'}
              </p>
            ) : (
              <>
                {note && <p>{note.text}</p>}
                {showMove && phase === 'guided' ? (
                  <p>
                    <strong>
                      Play {number(ply)} {expected.san}.
                    </strong>{' '}
                    {line.notes[ply]}
                  </p>
                ) : (
                  <p>
                    <strong>{userTurn ? (ply < 2 ? 'Your move: how does the line start?' : 'Your move.') : 'Watch the reply…'}</strong>
                  </p>
                )}
              </>
            )}
          </div>
          <ol className="drill-moves" aria-label="Moves so far">
            {moves.slice(0, ply).map((m, i) => (
              <li key={i}>
                {i % 2 === 0 && <span className="muted">{i / 2 + 1}. </span>}
                {m.san}
              </li>
            ))}
          </ol>
          <div className="row wrap">
            {phase === 'guided-done' && (
              <button type="button" className="primary" onClick={() => begin(index, 'recall')}>
                Play from memory
              </button>
            )}
            {phase === 'guided' && (
              <button type="button" className="small-btn" onClick={() => begin(index, 'recall')}>
                Skip to memory
              </button>
            )}
            {phase === 'recall' && userTurn && !revealed && (
              <button type="button" className="small-btn" onClick={() => slip(`The line plays ${expected!.san}. ${line.notes[ply] ?? ''}`)}>
                Show the move (counts as a slip)
              </button>
            )}
            {done && (
              <button type="button" className="primary" onClick={() => (last ? onExit() : begin(index + 1, index + 1 >= initial.length ? 'recall' : firstPhase))}>
                {last ? 'Finish' : 'Next line'}
              </button>
            )}
            {done && (
              <button type="button" className="small-btn" onClick={() => begin(index, 'guided')}>
                Walk through again
              </button>
            )}
          </div>
          {done && last && (
            <p className="small muted">
              Session: {clean} of {initial.length} line{initial.length === 1 ? '' : 's'} right first time.
            </p>
          )}
        </section>
      </aside>
    </div>
  )
}
