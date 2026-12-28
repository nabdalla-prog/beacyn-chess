import { expect, test, type Page } from '@playwright/test'
import { waitForSaved } from './helpers'

async function move(page: Page, uci: string, side: 'w' | 'b' = 'w') {
  await page.locator('.board-wrap').scrollIntoViewIfNeeded() // on a phone the form can push it off screen
  for (const square of [uci.slice(0, 2), uci.slice(2, 4)]) {
    const box = (await page.locator('.board-wrap cg-board').boundingBox())!
    const sq = box.width / 8
    const file = square.charCodeAt(0) - 97
    const rank = Number(square[1]) - 1
    await page.mouse.click(box.x + sq * ((side === 'w' ? file : 7 - file) + 0.5), box.y + sq * ((side === 'w' ? 7 - rank : rank) + 0.5))
  }
}
/** Plays the user's moves, waiting for each reply to land first. */
async function play(page: Page, mine: string[], side: 'w' | 'b' = 'w', from = 0) {
  const played = page.getByRole('list', { name: 'Moves so far' }).locator('li')
  for (let i = from; i < mine.length; i++) {
    await expect(played).toHaveCount(i * 2 + (side === 'w' ? 0 : 1))
    await move(page, mine[i], side)
  }
}
const ITALIAN = ['e2e4', 'g1f3', 'f1c4', 'c2c3', 'd2d3', 'e1g1']

test('learn a line: follow the arrows, then from memory; it is scheduled', async ({ page }) => {
  await page.goto('./#/openings')
  await page.getByRole('link', { name: /Italian Game/ }).click()
  await page.getByRole('link', { name: 'Learn Giuoco Piano, quiet plan' }).click()
  const card = page.getByTestId('opening-card')
  await expect(card).toContainText('Step 1: follow along')
  await expect(card).toContainText('Play 1. e4.')
  await expect(page.locator('.board-wrap cg-board')).toBeInViewport({ ratio: 1 })
  await play(page, ITALIAN)
  await card.getByRole('button', { name: 'Play from memory' }).click()
  await expect(card).toContainText('Step 2: from memory')
  await play(page, ITALIAN)
  await expect(card).toContainText('Line complete, no slips.')
  await waitForSaved(page, 'training', "v.openingCards['italian-piano'].reps === 1")
  await card.getByRole('button', { name: 'Finish' }).click()
  await expect(page.getByTestId('course')).toContainText('Learning · next in 1 day')
})

test('a slip is corrected and the line comes back in the same session', async ({ page }) => {
  await page.goto('./#/openings/course/italian/practice/italian-piano')
  const card = page.getByTestId('opening-card')
  await move(page, 'd2d4')
  await expect(card).toContainText('d4 isn’t the move here. The line plays e4.')
  await play(page, ITALIAN)
  await expect(card).toContainText('Line complete with 1 slip.')
  await card.getByRole('button', { name: 'Next line' }).click()
  await expect(page.getByText('Line 2 of 2')).toBeVisible()
  await play(page, ITALIAN)
  await expect(card).toContainText('Line complete, no slips.')
  await expect(card).toContainText('0 of 1 line right first time')
})

test('add my own line as Black, practise it, delete it', async ({ page }) => {
  await page.goto('./#/openings/new')
  await page.getByRole('button', { name: 'I play Black' }).click()
  await page.getByLabel('Moves or PGN').fill('1. e4 c5 2. Ke4')
  await page.getByRole('button', { name: 'Put on the board' }).click()
  await expect(page.getByRole('alert')).toContainText('Move 2: “Ke4” isn’t a legal move')
  await page.getByLabel('Moves or PGN').fill('1. e4 c5')
  await page.getByRole('button', { name: 'Put on the board' }).click()
  await move(page, 'g1f3', 'b') // and by hand on the board
  await expect(page.getByTestId('editor-moves')).toHaveText('1. e4 c5 2. Nf3')
  await page.getByLabel('Name', { exact: true }).fill('My Sicilian')
  await page.getByRole('button', { name: 'Save line' }).click()
  await page.getByRole('link', { name: 'Practise My Sicilian' }).click()
  await play(page, ['c7c5'], 'b')
  await expect(page.getByTestId('opening-card')).toContainText('Line complete, no slips.')
  await page.getByRole('button', { name: 'Finish' }).click()
  await page.getByRole('button', { name: 'Delete My Sicilian' }).click()
  await page.getByRole('button', { name: 'Really delete My Sicilian' }).click()
  await expect(page.getByTestId('openings')).toBeVisible()
  await expect(page.getByText('My Black lines')).toHaveCount(0)
})
