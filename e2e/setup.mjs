// Steps every end-to-end test shares: making a diary, and saving its recovery words.

/** Welcome → sign in → choose a passphrase → Today. The new diary has no recovery words. */
export async function createDiary(page, passphrase) {
  await page.getByRole('button', { name: 'Get started' }).click()
  await page.getByLabel('Passphrase', { exact: true }).fill(passphrase)
  await page.getByLabel('Repeat passphrase').fill(passphrase)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('heading', { name: 'Today' }).waitFor({ timeout: 60000 })
}

/** Settings, or one of its pages: 'Security', 'Writing', 'Appearance', 'Storage', 'Copies', 'About'. */
export async function openSettings(page, name) {
  await page.locator('.nav-tabs').getByRole('link', { name: 'Settings' }).click()
  if (!name) return
  await page
    .getByRole('navigation', { name: 'Settings pages' })
    .getByRole('link', { name: new RegExp(`^${name}`) })
    .click()
}

/** Settings → Recovery words, all the way through. Returns the 24 words; ends in Settings. */
export async function saveRecoveryWords(page, passphrase) {
  await openSettings(page, 'Security')
  await page.getByRole('button', { name: /^(Save your|Replace) recovery words$/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Recovery words' })
  await sheet.getByLabel('Your passphrase').fill(passphrase)
  await sheet.getByRole('button', { name: /^(Show my words|Get new words)$/ }).click()
  const words = await readWords(sheet)
  await sheet.getByLabel("I've written these down").check()
  await sheet.getByRole('button', { name: 'Continue' }).click()
  await sheet.getByRole('heading', { name: 'Your recovery words are set up' }).waitFor()
  await sheet.getByRole('button', { name: 'Done' }).click()
  await sheet.waitFor({ state: 'detached' })
  return words
}

export async function readWords(sheet) {
  await sheet.locator('.word-grid li').first().waitFor()
  return (await sheet.locator('.word-grid li').allInnerTexts()).map((t) => t.split(/\s+/).pop())
}
