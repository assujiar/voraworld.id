import { expect, test, type Page } from '@playwright/test'
import { ADMIN_EMAIL, ADMIN_PASSWORD, openContext, overflow, trackProblems } from './helpers'

/** Page-load audits: every public page in both languages at six widths, and the admin portal at three. */
const PUBLIC_WIDTHS = [360, 390, 768, 1024, 1440, 1920]
const PUBLIC_PATHS = ['', '/about', '/services', '/services/international-freight-forwarding/air-import', '/services/project-cargo', '/solutions', '/network', '/faq', '/insights', '/contact', '/request-quote']

const ADMIN_WIDTHS = [390, 768, 1440]
const ADMIN_PAGES = [
  '/admin', '/admin/leads', '/admin/leads/1', '/admin/articles', '/admin/articles/new', '/admin/articles/1', '/admin/pages', '/admin/pages/new', '/admin/pages/1',
  '/admin/media', '/admin/faq', '/admin/coverage', '/admin/navigation', '/admin/seo', '/admin/settings', '/admin/mail', '/admin/audit',
  '/admin/customers', '/admin/customers/new', '/admin/quotations', '/admin/quotations/new', '/admin/invoices', '/admin/invoices/new', '/admin/receipts', '/admin/bank-accounts',
]

/** What is wrong with the page as rendered: sideways scrolling, images that did not load, heading structure, language, cursor. */
async function inspect(page: Page) {
  return page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    broken: [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src),
    h1: document.querySelectorAll('h1').length,
    lang: document.documentElement.lang,
    cursor: getComputedStyle(document.body).cursor,
  }))
}

/** On a phone no part of an admin page may need a sideways swipe: a table is a list of cards there. */
async function sideways(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.admin-main *')].filter((e) => {
    const box = e.getBoundingClientRect()
    if (box.width < 2 || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName)) return false
    return box.right > window.innerWidth + 1 || (e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX))
  }).slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${String(e.className)}`))
}

for (const locale of ['en', 'id'] as const) {
  for (const width of PUBLIC_WIDTHS) {
    test(`public site, ${locale} at ${width}px: no overflow, broken image, console error or heading problem`, async ({ browser }) => {
      const { context, page } = await openContext(browser, width, 900)
      const errors: string[] = []
      trackProblems(page, `${locale}@${width}`, errors, { strict4xx: true })
      page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()}`))
      const problems: string[] = []
      for (const path of PUBLIC_PATHS) {
        await page.goto(`/${locale}${path}`, { waitUntil: 'networkidle' })
        // Scroll through the page so lazy images load before they are judged.
        await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 700) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)) } window.scrollTo(0, 0) })
        await page.waitForTimeout(150)
        const m = await inspect(page)
        const tag = `${locale}${path}@${width}`
        if (m.overflow > 1) problems.push(`${tag} horizontal overflow ${m.overflow}px`)
        if (m.broken.length) problems.push(`${tag} broken images ${m.broken.join(',')}`)
        if (m.h1 !== 1) problems.push(`${tag} has ${m.h1} h1 elements`)
        if (m.lang !== locale) problems.push(`${tag} lang="${m.lang}"`)
        if (m.cursor !== 'auto' && m.cursor !== 'default') problems.push(`${tag} custom cursor "${m.cursor}"`)
      }
      if (width <= 1020) {
        await page.goto(`/${locale}`)
        await page.click('.v-burger summary')
        if (!(await page.isVisible('.v-burger__panel a[href$="/request-quote"]'))) problems.push(`${locale}@${width}: the mobile menu did not open`)
        const switcher = await page.locator('.v-burger__panel .v-lang').getAttribute('href')
        if (switcher !== `/${locale === 'en' ? 'id' : 'en'}`) problems.push(`${locale}@${width}: language switch in the menu points to ${switcher}`)
        if (await page.locator('.v-header__end .v-lang').isVisible()) problems.push(`${locale}@${width}: the language switch is still in the header bar`)
      }
      expect([...problems, ...errors]).toEqual([])
      await context.close()
    })
  }
}

for (const width of ADMIN_WIDTHS) {
  test(`admin portal at ${width}px: sign-in, every page, grouped menu, sign-out`, async ({ browser }) => {
    const { context, page } = await openContext(browser, width, 900)
    const errors: string[] = []
    trackProblems(page, `admin@${width}`, errors, { strict4xx: true })
    const problems: string[] = []

    // A wrong password gives one generic message and no session.
    await page.goto('/admin/login', { waitUntil: 'networkidle' })
    await page.fill('input[name=email]', ADMIN_EMAIL)
    await page.fill('input[name=password]', 'wrong-password-123')
    await page.click('form button.button')
    await page.waitForURL(/error=/)
    await expect(page.locator('.alert[role=alert]')).toContainText('Invalid login details')
    const isSession = (c: { name: string }) => /^sb-.*-auth-token/.test(c.name)
    expect((await context.cookies()).filter(isSession), 'no session after a wrong password').toEqual([])

    await page.fill('input[name=email]', ADMIN_EMAIL)
    await page.fill('input[name=password]', ADMIN_PASSWORD)
    await Promise.all([page.waitForURL((u) => u.pathname === '/admin'), page.click('form button.button')])
    const sessions = (await context.cookies()).filter(isSession)
    expect(sessions.length, 'a session cookie is set').toBeGreaterThan(0)
    for (const session of sessions) expect({ httpOnly: session.httpOnly, sameSite: session.sameSite }, session.name).toEqual({ httpOnly: true, sameSite: 'Lax' })

    for (const path of ADMIN_PAGES) {
      await page.goto(path, { waitUntil: 'networkidle' })
      const m = await inspect(page)
      if (m.overflow > 1) problems.push(`${path}@${width} overflow ${m.overflow}px`)
      if (m.h1 !== 1) problems.push(`${path}@${width} has ${m.h1} h1 elements`)
      if (m.broken.length) problems.push(`${path}@${width} broken images ${m.broken.join(',')}`)
      if (width <= 780) problems.push(...(await sideways(page)).map((what) => `${path}@${width} scrolls sideways or is cut off: ${what}`))
    }

    // The menu is grouped; on phones it is a sheet behind the last tab of the bar at the bottom.
    await page.goto('/admin', { waitUntil: 'networkidle' })
    if (width <= 780) {
      await page.click('.tabbar__menu')
      await expect(page.locator('.logout-button')).toBeVisible()
    }
    expect(await page.locator('.admin-sidebar details.menu-group > summary').allTextContents()).toEqual(['Sales & Customers', 'VORA Virtual Agent', 'Delivery', 'Finance', 'Documents', 'Website & Content', 'Settings'])

    await Promise.all([page.waitForURL('**/admin/login'), page.click('.logout-button')])
    await page.goto('/admin', { waitUntil: 'networkidle' })
    expect(page.url(), 'signed out for good').toMatch(/admin\/login/)
    expect(await overflow(page)).toBeLessThanOrEqual(1)
    expect([...problems, ...errors]).toEqual([])
    await context.close()
  })
}
