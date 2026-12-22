// Recovery words that come later: a diary made with only a passphrase, the notices, saving,
// checking and replacing the words, and words another device set up first.
//   npm run dev:fake                     (in another terminal)
//   node e2e/recovery-words.e2e.mjs      (URL defaults to http://localhost:5173/)
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createDiary, readWords, saveRecoveryWords } from './setup.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(
  require.resolve('playwright', {
    paths: [process.cwd(), ...(process.env.NODE_PATH ?? '').split(':')],
  }),
)
const URL = process.env.APP_URL ?? 'http://localhost:5173/'
const SHOTS = 'e2e/screenshots'
mkdirSync(SHOTS, { recursive: true })
const PASS = 'correct horse battery staple'

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`)
  console.log(`  ✓ ${msg}`)
}

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('dialog', (d) => d.accept())
const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` })

const button = (name) => page.getByRole('button', { name })
const link = (name) => page.getByRole('link', { name, exact: true })
const sheet = page.getByRole('dialog', { name: 'Recovery words' })
const notice = page.locator('.banner', { hasText: 'Save your recovery words' })
const synced = () => page.locator('.badge', { hasText: 'Synced' }).waitFor({ timeout: 15000 })
const unlock = async () => {
  await page.getByLabel('Passphrase').fill(PASS)
  await button('Unlock').click()
  await page.getByRole('heading', { name: 'Today' }).waitFor()
}
async function write(title) {
  await link('Today').click()
  await link('New entry').click()
  await page.getByLabel('Title').fill(title)
  await page.waitForTimeout(1100)
  await button('Done').click()
}
/** Every passphrase field sits in a form that names the "Vault Diary" passphrase first. */
async function checkAutofill(where, n) {
  const forms = await page
    .locator('form', { has: page.locator('input[autocomplete$="-password"]') })
    .evaluateAll((all) =>
      all.map((f) => {
        const [first] = f.querySelectorAll('input')
        return first.autocomplete === 'username' && first.value === 'Vault Diary'
      }),
    )
  assert(forms.length === n && forms.every(Boolean), `${where}: passphrase forms name the account`)
}
const driveVault = () =>
  page.evaluate(() => {
    const f = [...window.__fakeDrive.files.values()].find((x) => x.name === 'vault.json')
    return new TextDecoder().decode(f.data)
  })
/** What another device would have written to Google Drive. */
const setDriveVault = (text) =>
  page.evaluate(async (t) => {
    const d = window.__fakeDrive
    const f = [...d.files.values()].find((x) => x.name === 'vault.json')
    await d.updateFile(f.id, new Blob([t], { type: 'application/json' }))
  }, text)

console.log('A diary with only a passphrase')
await page.goto(URL)
await button('Get started').click()
await page.getByLabel('Repeat passphrase').waitFor()
await checkAutofill('Setup', 1)
await button('Cancel').click()
await createDiary(page, PASS)
assert(!(await notice.count()), 'no notice while the diary is empty')
assert(JSON.parse(await driveVault()).wrappers.length === 1, 'only the passphrase opens it')

console.log('Unlocking with words that were never set up')
await button('Lock now').click()
await checkAutofill('Unlock', 1)
await button('Use recovery words instead').click()
await page.getByTestId('no-words').waitFor()
assert(!(await page.locator('textarea').count()), 'explains instead of asking for words')
await shot('rw-1-no-words')
await button(/Check Google Drive/).click()
await button(/^Set up on another device/).waitFor()
assert(await page.getByTestId('no-words').isVisible(), 'Google Drive has none either')
await button('Use my passphrase instead').click()
await unlock()

console.log('The notice, and "Later"')
await write('First entry')
await link('Today').click()
await notice.waitFor()
await shot('rw-2-notice')
await link('Timeline').click()
await notice.waitFor()
assert(true, 'shown on Today and the Timeline from the first entry')
await notice.getByRole('button', { name: 'Later' }).click()
await notice.waitFor({ state: 'detached' })
await link('Today').click()
assert(!(await notice.count()), '"Later" hides it everywhere')
await page.evaluate(() =>
  localStorage.setItem(
    'vd.recoveryWordsLaterAt',
    new Date(Date.now() - 3 * 86400_000).toISOString(),
  ),
)
await link('Timeline').click()
await notice.waitFor()
assert(true, 'and it is back after three days')

console.log('Saving the words')
await notice.getByRole('button', { name: 'Save now' }).click()
await sheet.getByRole('heading', { name: 'Save your recovery words' }).waitFor()
await shot('rw-3-intro')
await sheet.getByLabel('Your passphrase').fill('not my passphrase')
await sheet.getByRole('button', { name: 'Show my words' }).click()
await sheet.getByText('Your passphrase is wrong.').waitFor()
await sheet.getByLabel('Your passphrase').fill(PASS)
await sheet.getByRole('button', { name: 'Show my words' }).click()
const first = await readWords(sheet)
assert(first.length === 24, '24 words shown')
await shot('rw-4-words')
await page.keyboard.press('Escape')
await page.keyboard.press('Escape')
assert(await sheet.locator('.word-grid').isVisible(), "Escape doesn't lose the words")
assert(await sheet.getByRole('button', { name: 'Continue' }).isDisabled(), 'must be written down')
assert(JSON.parse(await driveVault()).wrappers.length === 1, 'nothing is saved before that')
await sheet.getByLabel("I've written these down").check()
await sheet.getByRole('button', { name: 'Continue' }).click()
await sheet.getByRole('heading', { name: 'Your recovery words are set up' }).waitFor()
await shot('rw-5-done')
await sheet.getByRole('button', { name: 'Check', exact: true }).click()
const labels = await sheet.locator('label[for^="cw"]').allInnerTexts()
assert(labels.length === 3, 'the check asks for three words')
const nth = (label) => first[Number(label.replace(/\D/g, '')) - 1]
for (const [i, label] of labels.entries()) {
  await sheet.locator(`#cw${i}`).fill(i === 0 ? 'wrong' : nth(label))
}
await sheet.getByRole('button', { name: 'Check', exact: true }).click()
await sheet.getByText("doesn't match").waitFor()
await sheet.locator('#cw0').fill(nth(labels[0]).toUpperCase())
await sheet.getByRole('button', { name: 'Check', exact: true }).click()
await sheet.getByRole('heading', { name: 'Your words are right' }).waitFor()
await sheet.getByRole('button', { name: 'Done' }).click()
await sheet.waitFor({ state: 'detached' })
assert(!(await notice.count()), 'the notice is gone')
await synced()
await page.waitForFunction(
  () =>
    [...window.__fakeDrive.files.values()].some(
      (f) =>
        f.name === 'vault.json' && new TextDecoder().decode(f.data).includes('"type": "recovery"'),
    ),
  null,
  { timeout: 15000 },
)
const withFirst = await driveVault()
assert(true, 'saved to Google Drive')

console.log('Replacing them')
await link('Settings').click()
assert(
  /^Set up on /.test(await page.getByTestId('recovery-status').innerText()),
  'Settings shows when they were set up',
)
await checkAutofill('Settings', 1)
const second = await saveRecoveryWords(page, PASS)
assert(second.join() !== first.join(), 'new words')
await page.waitForFunction(
  (old) =>
    [...window.__fakeDrive.files.values()].some(
      (f) => f.name === 'vault.json' && new TextDecoder().decode(f.data) !== old,
    ),
  withFirst,
)

console.log('Words another device set up')
await synced()
await button('Replace recovery words').click()
await setDriveVault(withFirst)
await sheet.getByLabel('Your passphrase').fill(PASS)
await sheet.getByRole('button', { name: 'Get new words' }).click()
await sheet.getByText('already set up for this diary on another device').waitFor()
assert(!(await sheet.locator('.word-grid').count()), 'not replaced without saying so')
await shot('rw-6-elsewhere')
await sheet.getByRole('button', { name: 'Close' }).click()
await button('Lock now').click()
await button('Use recovery words instead').click()
await page.getByLabel('Your 24 recovery words').fill(second.join(' '))
await button('Unlock').click()
await page.getByText('do not belong').waitFor()
assert(true, 'the words that lost do not open the diary')
await page.getByLabel('Your 24 recovery words').fill(first.join(' '))
await button('Unlock').click()
await page.getByRole('heading', { name: 'Choose a new passphrase' }).waitFor()
assert(true, "the other device's words do")
await checkAutofill('New passphrase', 1)

console.log('Reminders before something risky, and at ten entries (a second diary)')
await page.goto('about:blank')
const other = await browser.newContext({ viewport: { width: 1280, height: 860 } })
const p2 = await other.newPage()
p2.on('pageerror', (e) => errors.push(e.message))
p2.on('dialog', (d) => d.accept())
await p2.goto(URL)
await createDiary(p2, PASS)
await p2.getByRole('link', { name: 'Settings' }).click()
await p2.getByText('Not set up', { exact: true }).waitFor()
await p2.screenshot({ path: `${SHOTS}/rw-7-settings.png` })
await p2.getByRole('button', { name: 'Remove vault from this device' }).click()
const ask = p2.getByRole('dialog', { name: 'Save your recovery words first?' })
await ask.waitFor()
await p2.screenshot({ path: `${SHOTS}/rw-8-first.png` })
await ask.getByRole('button', { name: 'Cancel' }).click()
await ask.waitFor({ state: 'detached' })
const strong = p2.getByRole('dialog', { name: 'Keep your diary safe' })
for (let i = 1; i <= 10; i++) {
  await p2.getByRole('link', { name: 'Today' }).click()
  assert(!(await strong.count()), `no reminder with ${i - 1} entries`)
  await p2.getByRole('link', { name: 'New entry', exact: true }).click()
  await p2.getByLabel('Title').fill(`Entry ${i}`)
  await p2.waitForTimeout(1100)
  await p2.getByRole('button', { name: 'Done' }).click()
}
await p2.getByRole('link', { name: 'Today' }).click()
await strong.waitFor({ timeout: 15000 })
await p2.screenshot({ path: `${SHOTS}/rw-9-reminder.png` })
await strong.getByRole('button', { name: 'Not now' }).click()
await p2.getByRole('link', { name: 'Timeline' }).click()
await p2.getByRole('link', { name: 'Today' }).click()
assert(!(await strong.count()), 'the stronger reminder shows once')
await p2.getByRole('link', { name: 'Settings' }).click()
await p2.getByRole('button', { name: 'Remove vault from this device' }).click()
await ask.getByRole('button', { name: 'Continue without recovery words' }).click()
await p2.getByRole('button', { name: 'Get started' }).waitFor()
assert(true, 'the diary can still be removed without words')

assert(errors.length === 0, `no page errors (${errors.join(' | ')})`)
console.log('\nAll good.')
await browser.close()
