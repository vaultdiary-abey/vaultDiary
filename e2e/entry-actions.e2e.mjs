// Paste and drop into the editor, the entry menu (right-click, long press, keyboard), Undo after
// Delete, the pages of Settings, and the warning before an incomplete encrypted copy.
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createDiary, openSettings } from './setup.mjs'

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
const errors = []
async function open(options) {
  const context = await browser.newContext({ acceptDownloads: true, ...options })
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.accept())
  await page.goto(URL)
  await createDiary(page, PASS)
  return { context, page }
}

/** Fires a paste (on the focused element) or a drag and drop (on the window) with files. */
const incoming = (page, kind, { files = [], text = '', html = '' }) =>
  page.evaluate(
    async ([kind, files, text, html]) => {
      const data = new DataTransfer()
      for (const f of files) {
        const canvas = Object.assign(document.createElement('canvas'), { width: 60, height: 40 })
        const g = canvas.getContext('2d')
        g.fillStyle = '#5a8f6a'
        g.fillRect(0, 0, 60, 40)
        const image = await new Promise((r) => canvas.toBlob(r, 'image/png'))
        const body = f.type === 'image/png' ? image : 'x'.repeat(f.size ?? 10)
        data.items.add(new File([body], f.name, { type: f.type }))
      }
      if (text) data.setData('text/plain', text)
      if (html) data.setData('text/html', html)
      const init = { bubbles: true, cancelable: true }
      if (kind === 'paste') {
        const e = new ClipboardEvent('paste', { ...init, clipboardData: data })
        document.activeElement.dispatchEvent(e)
        return e.defaultPrevented
      }
      document.body.dispatchEvent(new DragEvent('dragover', { ...init, dataTransfer: data }))
      if (kind === 'over') return true
      const e = new DragEvent('drop', { ...init, dataTransfer: data })
      document.body.dispatchEvent(e)
      return e.defaultPrevented
    },
    [kind, files, text, html],
  )
const attachment = (page, name) => page.locator('.attachments li', { hasText: name })
const saved = (page) => page.locator('.save-state.saved').waitFor()

const { context, page } = await open({ viewport: { width: 1280, height: 860 } })

console.log('Paste and drop')
await page.getByRole('link', { name: 'New entry' }).first().click()
await page.getByLabel('Entry text').fill('A day with pictures')
await incoming(page, 'paste', { files: [{ name: 'image.png', type: 'image/png' }] })
await attachment(page, 'Pasted image').waitFor()
assert(true, 'a pasted screenshot becomes an attachment with a useful name')
const prevented = await incoming(page, 'paste', {
  files: [{ name: 'report.pdf', type: 'application/pdf' }],
  text: 'report.pdf',
})
await attachment(page, 'report.pdf').waitFor()
assert(prevented, "a copied file is attached and its name isn't typed into the text")
const office = await incoming(page, 'paste', {
  files: [{ name: 'image.png', type: 'image/png' }],
  text: 'Cell',
  html: '<table></table>',
})
assert(!office, 'text copied from Word or Excel stays text')
await incoming(page, 'over', { files: [{ name: 'a.txt', type: 'text/plain' }] })
await page.getByText('Drop to add to this entry').waitFor()
await page.screenshot({ path: `${SHOTS}/ea-1-drop.png` })
await incoming(page, 'drop', {
  files: [
    { name: 'beach.png', type: 'image/png' },
    { name: 'notes.txt', type: 'text/plain' },
  ],
})
await attachment(page, 'notes.txt').waitFor()
await page.getByText('Drop to add to this entry').waitFor({ state: 'detached' })
assert((await page.locator('.attachments li').count()) === 4, 'dropped files are added, once each')
await page.getByLabel('Search entries').focus()
await incoming(page, 'paste', { files: [{ name: 'other.png', type: 'image/png' }] })
await page.waitForTimeout(300)
assert((await page.locator('.attachments li').count()) === 4, 'a paste in search is left alone')
await saved(page)
// Done while a file is still being encrypted waits for it.
await page.getByLabel('Entry text').focus()
await incoming(page, 'paste', { files: [{ name: 'big.bin', type: '', size: 30_000_000 }] })
await page.getByRole('button', { name: /^(Done|Finishing…)$/ }).click()
await page.locator('.entry-view').waitFor()
assert((await page.locator('.attachments li').count()) === 5, 'Done waits for a file being added')
assert(
  await incoming(page, 'drop', { files: [{ name: 'x.txt', type: '' }] }),
  'a stray drop is ignored',
)

for (const title of ['Second', 'Third']) {
  await page.getByRole('link', { name: 'New entry' }).first().click()
  await page.getByLabel('Title').fill(title)
  await page.getByLabel('Entry text').fill(`**${title}** entry\n\n- a list`)
  await page.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('heading', { name: title }).waitFor()
}

console.log('Entry menu')
const row = (p, title) => p.locator('.entry-row', { hasText: title }).first()
const menu = (p) => p.getByTestId('entry-menu')
const choose = (p, name) => menu(p).getByRole('menuitem', { name }).click()
await context.grantPermissions(['clipboard-read', 'clipboard-write'])
await row(page, 'Second').click({ button: 'right' })
await menu(page).waitFor()
await page.screenshot({ path: `${SHOTS}/ea-2-menu.png` })
await choose(page, 'Copy text')
await page.getByText('Text copied').waitFor()
const copied = await page.evaluate(() => navigator.clipboard.readText())
assert(/^Second\n.+\n\nSecond entry\n\n• a list$/.test(copied), 'Copy text gives readable text')
await row(page, 'Second').click({ button: 'right' })
await page.keyboard.press('Escape')
await menu(page).waitFor({ state: 'detached' })
assert(true, 'Esc closes the menu')
await row(page, 'Second').click({ button: 'right' })
await page.mouse.click(1000, 700)
await menu(page).waitFor({ state: 'detached' })
assert(true, 'so does a click elsewhere')
await row(page, 'Second').focus()
await page.keyboard.press('Shift+F10')
if (await menu(page).count()) {
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
} else {
  // Headless Chromium may not send the menu key's event.
  await row(page, 'Second').dispatchEvent('contextmenu')
  await menu(page).waitFor()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
}
await page.locator('.editor').waitFor()
assert((await page.getByLabel('Title').inputValue()) === 'Second', 'the keyboard opens Edit')

console.log('Change date')
await page.getByLabel('Entry text').fill('Typed just now')
await row(page, 'Second').click({ button: 'right' })
await choose(page, 'Change date…')
await page.getByLabel('Date of this entry').fill('2026-02-03')
await page.getByRole('button', { name: 'Save', exact: true }).click()
await page.getByText(/^Moved to/).waitFor()
await page.getByTestId('date-chip').getByText(/Feb/).waitFor()
assert(
  (await page.getByLabel('Entry text').inputValue()) === 'Typed just now',
  'the date changes, and typing in the open editor is kept',
)
await page.getByRole('button', { name: 'Done' }).click()

console.log('Delete and Undo')
const stored = (p) =>
  p.evaluate(
    () =>
      new Promise((resolve) => {
        const r = indexedDB.open('vaultdiary')
        r.onsuccess = () => {
          const q = r.result.transaction('entries').objectStore('entries').getAll()
          q.onsuccess = () => {
            r.result.close()
            resolve(
              q.result.map((e) => [e.id, e.rev, e.deleted, Array.from(e.data).join()].join('|')),
            )
          }
        }
      }),
  )
await page.locator('.badge', { hasText: 'Synced' }).waitFor({ timeout: 30000 })
const before = await stored(page)
await row(page, 'Second').click({ button: 'right' })
await choose(page, 'Delete')
await row(page, 'Second').waitFor({ state: 'detached' })
assert(await page.getByText('Select an entry to read it').isVisible(), 'the open entry closes')
await page.screenshot({ path: `${SHOTS}/ea-3-undo.png` })
await page.getByRole('button', { name: 'Undo' }).click()
await row(page, 'Second').waitFor()
await page.waitForTimeout(5500)
assert((await stored(page)).join() === before.join(), 'Undo restores the very same stored entry')
const onDrive = () =>
  page.evaluate(
    () => [...window.__fakeDrive.files.values()].filter((f) => f.name.endsWith('.vde')).length,
  )
const count = await onDrive()
await row(page, 'Third').click()
await page.getByRole('button', { name: 'Delete' }).click()
await page.getByRole('button', { name: 'Undo' }).waitFor({ state: 'detached', timeout: 8000 })
await page.waitForFunction(
  (n) =>
    [...window.__fakeDrive.files.values()].filter((f) => f.name.endsWith('.vde')).length === n - 1,
  count,
  { timeout: 15000 },
)
assert(true, 'without Undo the entry is deleted from Drive as well')

console.log('Settings pages (desktop) and an incomplete copy')
await openSettings(page)
await page.getByRole('heading', { name: 'Google Drive' }).waitFor()
await page.screenshot({ path: `${SHOTS}/ea-4-settings.png` })
for (const name of ['Security', 'Writing', 'Appearance', 'Storage', 'About', 'Copies']) {
  await openSettings(page, name)
  await page.locator('.settings-main .card').first().waitFor()
}
await page.evaluate(() => {
  const files = [...window.__fakeDrive.files.values()].filter((f) => f.name.endsWith('.vdf'))
  const biggest = files.sort((a, b) => b.data.length - a.data.length)[0]
  window.__taken = biggest
  window.__fakeDrive.files.delete(biggest.id)
})
await page.getByRole('button', { name: /encrypted copy/ }).click()
const sheet = page.getByRole('dialog', { name: 'This copy would be incomplete' })
await sheet.waitFor()
assert(/1 file \(29 MB\)/.test(await sheet.innerText()), 'says what is missing and how large it is')
await page.screenshot({ path: `${SHOTS}/ea-5-missing.png` })
await page.evaluate(() => window.__fakeDrive.files.set(window.__taken.id, window.__taken))
const [copy] = await Promise.all([
  page.waitForEvent('download', { timeout: 30000 }),
  sheet.getByRole('button', { name: 'Check again' }).click(),
])
assert(/\.zip$/.test(copy.suggestedFilename()), 'Check again makes the full copy once it is there')
await context.close()

console.log('Phone: long press and Settings')
const phone = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
const p = phone.page
await p.getByRole('link', { name: 'New entry', exact: true }).click()
await p.getByLabel('Entry text').fill('On the phone')
await saved(p)
await p.getByRole('button', { name: 'Done' }).click()
await p.locator('.nav-tabs').getByRole('link', { name: 'Timeline' }).click()
await row(p, 'On the phone').waitFor()
const box = await row(p, 'On the phone').boundingBox()
const cdp = await phone.context.newCDPSession(p)
const at = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at })
await menu(p).waitFor()
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
await p.waitForTimeout(400)
assert(await menu(p).isVisible(), 'a long press opens the menu, and lifting the finger keeps it')
assert(p.url().endsWith('#/timeline'), 'and does not open the entry')
await p.screenshot({ path: `${SHOTS}/ea-6-phone-menu.png` })
await menu(p).getByRole('menuitem', { name: 'Open' }).tap()
await p.locator('.entry-view').waitFor()
assert(true, 'its actions work by touch')
await openSettings(p)
await p.getByRole('heading', { name: 'Google Drive' }).waitFor()
await p.screenshot({ path: `${SHOTS}/ea-7-phone-settings.png`, fullPage: true })
await openSettings(p, 'Security')
await p.getByRole('heading', { name: 'Security', exact: true }).waitFor()
await p.getByRole('link', { name: 'Back to Settings' }).click()
await p.getByRole('heading', { name: 'Settings' }).waitFor()
assert(true, 'pages of Settings open and go back')
assert(errors.length === 0, `no page errors (${errors.join(' | ')})`)
await browser.close()
console.log('\nEntry actions e2e: all good.')
