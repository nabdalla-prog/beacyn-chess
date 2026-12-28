import { createElement } from 'react'
import { Chess, SQUARES } from 'chess.js'

const ROLE = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' } as const

/** A small still picture of a position, in the user's own board colours and pieces. */
export function MiniBoard({ moves, color }: { moves: string[]; color: 'w' | 'b' }) {
  const c = new Chess()
  for (const m of moves) c.move(m)
  return (
    <span className="cg-wrap mini-board" aria-hidden="true">
      {createElement(
        'cg-board',
        null,
        SQUARES.map((sq) => {
          const p = c.get(sq)
          if (!p) return null
          const file = sq.charCodeAt(0) - 97
          const row = 8 - Number(sq[1])
          const style = { left: `${(color === 'w' ? file : 7 - file) * 12.5}%`, top: `${(color === 'w' ? row : 7 - row) * 12.5}%` }
          return createElement('piece', { key: sq, style, className: `${p.color === 'w' ? 'white' : 'black'} ${ROLE[p.type]}` })
        }),
      )}
    </span>
  )
}
