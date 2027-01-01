import { expect, test } from '@playwright/test'
import { db, openContext, signIn, trackProblems } from './helpers'

/** While a table is locked every read of it waits: a slow database, on demand. Returns the function that lets the reads through. */
async function hold(table: string): Promise<() => Promise<void>> {
  let free!: () => void, locked!: () => void
  const isLocked = new Promise<void>((r) => { locked = r }), until = new Promise<void>((r) => { free = r })
  const done = db().begin(async (t) => { await t.unsafe(`lock table ${table} in access exclusive mode`); locked(); await until })
  await isLocked
  return async () => { free(); await done }
}

test('a screen whose data is slow shows its frame at once, on opening the app and on moving between screens', async ({ browser }) => {
  const problems: string[] = []
  const { context, page } = await openContext(browser, 393, 852)
  trackProblems(page, 'loading', problems)
  await signIn(page)
  await expect(page.getByText('Needs attention')).toBeVisible()

  let release = await hold('email_jobs')
  await page.goto('/admin', { waitUntil: 'commit' })
  await expect(page.locator('.list-skeleton')).toBeVisible()
  await expect(page.locator('.tabbar')).toBeVisible()
  await page.screenshot({ path: 'test-results/admin-loading.png' })
  await release()
  await expect(page.getByText('Needs attention')).toBeVisible()
  await expect(page.locator('.list-skeleton')).toHaveCount(0)

  release = await hold('shipment_statuses')
  await page.locator('.tabbar a[href="/admin/deliveries"]').click()
  await expect(page.locator('.list-skeleton')).toBeVisible()
  await expect(page).toHaveURL(/\/admin\/deliveries$/)
  await release()
  await expect(page.locator('.list-skeleton')).toHaveCount(0)
  await expect(page.locator('.admin-top h1')).toHaveText(/\S/)
  expect(problems).toEqual([])
  await context.close()
})

test('the screens with a loading frame still open, and a record that does not exist still answers 404', async ({ browser }) => {
  const problems: string[] = []
  const { context, page } = await openContext(browser)
  trackProblems(page, 'lists', problems)
  await signIn(page)
  for (const p of ['', '/deliveries', '/tracking', '/mail', '/media', '/navigation', '/broadcast', '/faq', '/settings', '/coverage', '/agent-knowledge', '/seo', '/bank-accounts', '/agent-contacts', '/signing', '/signers', '/agent-settings']) {
    const r = await page.goto('/admin' + p)
    expect(r?.status(), p).toBe(200)
    await expect(page.locator('.admin-top h1'), p).toHaveText(/\S/)
  }
  expect(problems).toEqual([])
  for (const p of ['deliveries', 'leads', 'articles', 'pages', 'customers', 'quotations', 'invoices', 'receipts', 'prepayment-receipts', 'documents', 'agent-knowledge', 'broadcast'])
    for (const id of ['999999', 'abc']) expect((await page.request.get(`/admin/${p}/${id}`)).status(), `${p}/${id}`).toBe(404)
  await context.close()
})
