import { expect, test, type Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { REPERTOIRES } from '../src/training/repertoires'
import { waitForSaved } from './helpers'

const london = REPERTOIRES.find((r) => r.id === 'london')!

/** Marks lines as learned the way the app stores them, then reloads. */
async function learned(page: Page, ids: string[]) {
  await page.goto('./#/openings/course/london')
  await expect(page.getByTestId('course')).toBeVisible()
  await page.evaluate(
    (lines) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('beacyn-chess')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction('kv', 'readwrite')
          const due = Date.now() + 86_400_000
          tx.objectStore('kv').put({ openingCards: Object.fromEntries(lines.map((id) => [id, { id, ease: 2.5, interval: 1, reps: 1, lapses: 0, due }])) }, 'training')
          tx.oncomplete = () => (open.result.close(), resolve())
          tx.onerror = () => reject(tx.error)
        }
      }),
    ids,
  )
  await page.reload()
}
async function move(page: Page, from: string, to: string) {
  for (const s of [from, to]) {
    const box = (await page.locator('.board-wrap cg-board').boundingBox())!
    await page.mouse.click(box.x + (box.width / 8) * (s.charCodeAt(0) - 96.5), box.y + (box.width / 8) * (8.5 - Number(s[1])))
  }
}
/** The board's pieces, as "square:piece" facts, read from the page. */
const boardKey = (page: Page) =>
  page.locator('.board-wrap cg-board').evaluate((b) => {
    const sq = b.getBoundingClientRect().width / 8
    return [...b.querySelectorAll('piece:not(.ghost)')]
      .map((p) => {
        const r = p.getBoundingClientRect()
        const o = b.getBoundingClientRect()
        return `${'abcdefgh'[Math.round((r.x - o.x) / sq)]}${8 - Math.round((r.y - o.y) / sq)}${p.className.split(' ').slice(0, 2).sort().join('')}`
      })
      .sort()
      .join()
  })
const ROLE = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' }
const answers = new Map<string, [string, string]>()
for (const l of london.lines) {
  const c = new Chess()
  for (const [i, san] of l.moves.entries()) {
    const key = c.board().flat().filter((p) => p !== null).map((p) => p.square + [p.color === 'w' ? 'white' : 'black', ROLE[p.type]].sort().join('')).sort().join()
    const m = c.move(san)
    if (i % 2 === 0) answers.set(key, [m.from, m.to])
  }
}
async function answerFromLines(page: Page) {
  let found: [string, string] | undefined
  await expect.poll(async () => !!(found = answers.get(await boardKey(page)))).toBe(true)
  await move(page, ...found!)
}

test('steps are locked until lines are learned', async ({ page }) => {
  await learned(page, ['london-d5'])
  const path = page.getByRole('region', { name: 'Training path' })
  await expect(path.getByRole('link', { name: /Recall/ })).toBeVisible()
  await expect(path.getByRole('link', { name: /Surprise/ })).toHaveCount(0)
  await expect(path).toContainText('Locked: learn 1 more line')
})

test('spot it: a wrong answer is explained, the score is saved', async ({ page }) => {
  await learned(page, ['london-d5', 'london-kid'])
  await page.getByRole('link', { name: /Spot it/ }).click()
  const quiz = page.getByTestId('opening-quiz')
  await expect(quiz).toContainText('What do you play here?')
  await move(page, 'a2', 'a3') // never in these lines
  await expect(quiz).toContainText('a3 isn’t in your lines here. The move is')
  const total = Number(/of (\d+)/.exec(await page.getByText(/Position 1 of/).innerText())![1])
  for (let i = 1; i < total; i++) {
    await quiz.getByRole('button', { name: 'Next position' }).click()
    await answerFromLines(page)
    await expect(quiz).toContainText('Yes,')
  }
  await quiz.getByRole('button', { name: 'See my score' }).click()
  await expect(quiz).toContainText(`${total - 1} of ${total} right.`)
  await waitForSaved(page, 'training', "v.openingBests['london:spot'] > 50")
})

test('beat the clock: right moves count, time runs out', async ({ page }) => {
  await page.clock.install()
  await learned(page, ['london-d5', 'london-kid'])
  await page.getByRole('link', { name: /Beat the clock/ }).click()
  await page.getByRole('button', { name: 'Start' }).click()
  await answerFromLines(page)
  await page.clock.runFor(1000)
  await expect(page.getByText(/s · 1 right/)).toBeVisible()
  await page.clock.runFor(61_000)
  await expect(page.getByTestId('opening-quiz')).toContainText('Time! 1 right move.')
})

test('surprise: the line’s name stays hidden until it is over', async ({ page }) => {
  await learned(page, ['london-d5', 'london-kid'])
  await page.getByRole('link', { name: /Surprise/ }).click()
  const card = page.getByTestId('opening-card')
  await expect(card).toContainText('Which line is it?')
  const played = page.getByRole('list', { name: 'Moves so far' }).locator('li')
  for (let i = 0; i < 12 && !(await card.innerText()).includes('Line complete'); i++) {
    await expect(played).toHaveCount(i * 2)
    await answerFromLines(page)
    await expect(played).not.toHaveCount(i * 2)
  }
  await expect(card).toContainText('Line complete, no slips.')
  await expect(card).toContainText('Accelerated London')
})

test('play on: a coached game starts from the opening', async ({ page }) => {
  await learned(page, ['london-kid'])
  await page.getByRole('button', { name: /Play on/ }).click()
  await expect(page.getByLabel('Type a move')).toBeVisible()
  await page.getByLabel('Type a move').fill('Be2')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByTestId('move-list')).toContainText('Be2')
  // The unfinished game is protected.
  await waitForSaved(page, 'currentGame', 'v && v.moves.length >= 1')
  await page.goto('./#/openings/course/london')
  await expect(page.getByTestId('course')).toContainText('Finish your current game first')
})
