import { existsSync, readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { ICONS, MANIFEST } from '@/lib/favicons'
import { LOGO_ART } from '@/content/vora-motion-art'

/** The site's icons: a Midnight Navy rounded square with the approved VORA logo on it, white, in two lines (VO over RA), small, clear and present for every browser that asks. */
const pub = (name: string) => `public/${name}`
const NAVY = [0x10, 0x17, 0x20]

describe('the favicon set', () => {
  it('has a vector badge made of the approved logo, white, on a navy rounded square', () => {
    const svg = readFileSync(pub('favicon.svg'), 'utf8')
    expect(svg).toMatch(/<rect width="512" height="512" rx="\d+" fill="#101720"\/>/)
    expect(svg, 'the logo paths are used as they are').toContain(LOGO_ART.ink.d); expect(svg).toContain(LOGO_ART.red.d)
    expect(svg).toContain('fill="#fff"'); expect(svg, 'no colour but white and navy').not.toContain('#B43E31')
    expect(svg, 'the wordmark is cut into two lines, VO and RA').toContain('clip-path='); expect(svg).toContain('mask=')
    expect(statSync(pub('favicon.svg')).size).toBeLessThan(9000)
  })

  it('has an .ico holding 16, 32 and 48 px images, every one a real PNG', () => {
    const ico = readFileSync(pub('favicon.ico'))
    expect(ico.readUInt16LE(0)).toBe(0); expect(ico.readUInt16LE(2)).toBe(1)
    const n = ico.readUInt16LE(4)
    const sizes: number[] = []
    for (let i = 0; i < n; i++) {
      const at = 6 + 16 * i, size = ico.readUInt8(at) || 256, bytes = ico.readUInt32LE(at + 8), offset = ico.readUInt32LE(at + 12)
      sizes.push(size)
      expect(ico.subarray(offset, offset + 8).toString('hex'), `image ${size}`).toBe('89504e470d0a1a0a')               // the PNG signature
      expect(offset + bytes).toBeLessThanOrEqual(ico.length)
    }
    expect(sizes).toEqual([16, 32, 48])
    expect(statSync(pub('favicon.ico')).size).toBeLessThan(6000)
  })

  it('draws every PNG at its size: rounded and transparent at the corners, or a full navy square where the platform rounds it itself', async () => {
    const px = async (name: string) => { const { data, info } = await sharp(pub(name)).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data, w: info.width, h: info.height } }
    const at = (img: { data: Buffer; w: number }, x: number, y: number) => [...img.data.subarray((y * img.w + x) * 4, (y * img.w + x) * 4 + 4)]
    for (const [name, size] of [['favicon-32.png', 32], ['icon-192.png', 192], ['icon-512.png', 512]] as const) {
      const img = await px(name)
      expect([img.w, img.h], name).toEqual([size, size])
      expect(at(img, 0, 0)[3], `${name} corner is transparent`).toBe(0)
      const mid = at(img, Math.round(size * 0.07), Math.round(size / 2))                                          // on the badge, in the padding left of the wordmark
      mid.slice(0, 3).forEach((c, k) => expect(Math.abs(c - NAVY[k]), `${name} badge is Midnight Navy (a little lighter is the faint edge)`).toBeLessThanOrEqual(name === 'favicon-32.png' ? 30 : 3)); expect(mid[3]).toBe(255)
    }
    for (const [name, size] of [['apple-touch-icon.png', 180], ['icon-maskable-512.png', 512]] as const) {
      const img = await px(name)
      expect([img.w, img.h], name).toEqual([size, size])
      for (const [x, y] of [[0, 0], [size - 1, 0], [0, size - 1], [size - 1, size - 1]]) expect(at(img, x, y), `${name} fills its corners with navy`).toEqual([...NAVY, 255])
    }
  })

  it('draws the wordmark with the same padding on all four sides, so that it is as large as the square allows', async () => {
    const { data, info } = await sharp(pub('icon-512.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    let x0 = 512, x1 = 0, y0 = 512, y1 = 0
    for (let y = 30; y < 482; y++) for (let x = 30; x < 482; x++) {
      const i = (y * info.width + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2]
      if (r > 150) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }  // white
    }
    const left = x0, right = 511 - x1, top = y0, bottom = 511 - y1
    for (const m of [right, top, bottom]) expect(Math.abs(m - left), `margins ${left} ${right} ${top} ${bottom}`).toBeLessThanOrEqual(4)
    expect(left).toBeLessThanOrEqual(56)
  })

  it('draws the letters bolder at 32 px than the large icon scaled down to 32 px, so that they stay clear in a tab', async () => {
    const ink = async (buf: Buffer) => { const { data } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); let n = 0; for (let i = 0; i < data.length; i += 4) n += data[i] / 255; return n }
    const small = await ink(readFileSync(pub('favicon-32.png')))
    const scaled = await ink(await sharp(pub('icon-512.png')).resize(32, 32, { kernel: 'lanczos3' }).png().toBuffer())
    expect(small / scaled, 'the 32 px icon holds more white').toBeGreaterThan(1.08)
  })

  it('keeps every file small', () => {
    const limits: Record<string, number> = { 'favicon-32.png': 1500, 'icon-192.png': 6000, 'icon-512.png': 12000, 'icon-maskable-512.png': 6000, 'apple-touch-icon.png': 5000, 'site.webmanifest': 1000 }
    for (const [name, max] of Object.entries(limits)) expect(statSync(pub(name)).size, name).toBeLessThan(max)
  })

  it('has a manifest that names real files at their real sizes', async () => {
    const m = JSON.parse(readFileSync(pub('site.webmanifest'), 'utf8')) as { name: string; theme_color: string; background_color: string; icons: Array<{ src: string; sizes: string; type: string; purpose: string }> }
    expect(m.theme_color).toBe('#101720'); expect(m.background_color).toBe('#101720'); expect(m.name).toBe('VORA')
    expect(m.icons.some((i) => i.purpose === 'maskable')).toBe(true)
    for (const i of m.icons) {
      expect(existsSync(pub(i.src.slice(1))), i.src).toBe(true)
      const meta = await sharp(pub(i.src.slice(1))).metadata()
      expect(`${meta.width}x${meta.height}`, i.src).toBe(i.sizes)
    }
  })

  it('is what the three layouts point at: .ico, SVG, the 192 px badge and the iOS square, with the manifest', () => {
    const urls = (ICONS.icon as Array<{ url: string }>).map((i) => i.url)
    expect(urls).toEqual(expect.arrayContaining(['/favicon.ico?v=5', '/favicon.svg?v=5', '/icon-192.png?v=5']))
    expect((ICONS.apple as Array<{ url: string }>)[0].url).toBe('/apple-touch-icon.png?v=5'); expect(MANIFEST).toBe('/site.webmanifest')
    for (const layout of ['src/app/(site)/[locale]/layout.tsx', 'src/app/(docs)/layout.tsx', 'src/app/(admin)/layout.tsx']) {
      const s = readFileSync(layout, 'utf8')
      expect(s, layout).toContain('icons: ICONS'); expect(s, layout).toContain(layout.includes('(admin)') ? 'manifest: ADMIN_MANIFEST' : 'manifest: MANIFEST'); expect(s, layout).not.toContain('vora-a-icon-primary')
    }
  })
})
