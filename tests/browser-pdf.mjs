import { PDFDocument, PDFName, PDFString } from 'pdf-lib'
import assert from 'node:assert/strict'

// No font files or external documents. This synthetic Chinese page uses a
// predefined Adobe CMap, so the decoder must work on an offline file:// URL.
async function documentBytes() {
  const doc = await PDFDocument.create()
  doc.addPage().drawText('Workshop 528')
  const page = doc.addPage()
  const ctx = doc.context
  const system = ctx.obj({ Registry: PDFString.of('Adobe'), Ordering: PDFString.of('GB1'), Supplement: 4 })
  const cid = ctx.register(
    ctx.obj({ Type: 'Font', Subtype: 'CIDFontType0', BaseFont: 'STSong-Light', CIDSystemInfo: system, DW: 1000 }),
  )
  const ref = ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'Type0',
      BaseFont: 'STSong-Light',
      Encoding: 'UniGB-UCS2-H',
      DescendantFonts: [cid],
    }),
  )
  page.node.setFontDictionary(PDFName.of('CJK'), ref)
  const hex = Buffer.from('读书会筹备会议', 'utf16le').swap16().toString('hex')
  page.node.addContentStream(ctx.register(ctx.flateStream('BT /CJK 24 Tf 50 500 Td <' + hex + '> Tj ET')))
  doc.addPage()
  return doc.save()
}
export async function checkPDF(page, shot) {
  const data = await documentBytes()
  const field = page.locator('.ai-files input[type=file]:not([data-vision-input])').first()
  const text = page.locator('.ai-material textarea').first()
  const upload = async (buffer) =>
    field.setInputFiles({
      name: 'private-test-name.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(buffer),
    })
  await upload(data)
  await text.or(page.locator('.ai-compose [role=alert]').first()).first().waitFor()
  if (!(await text.isVisible()))
    throw Error('PDF ' + (await page.locator('.ai-compose [role=alert]').first().textContent()))
  const body = await text.inputValue()
  assert.match(body, /Workshop 528/)
  assert.match(body, /读书会筹备会议/)
  assert.doesNotMatch(body, /private-test-name/)
  assert.match(await page.locator('.ai-material').first().textContent(), /第 3 页没有可提取/)
  await shot('browser-pdf')
  await upload([1, 2, 3, 4, 5])
  await page.locator('.ai-compose [role=alert]').first().waitFor()
  assert.ok((await page.locator('.ai-compose [role=alert]').first().textContent()).includes('PDF'))
  assert.equal(await text.inputValue(), body)
  await page.evaluate((bytes) => {
    const original = window.fetch
    window.restoreFetch = () => {
      window.fetch = original
      delete window.restoreFetch
    }
    window.fetch = async (url, opts) => {
      if (url !== 'https://example.org/test.pdf' || opts.redirect !== 'error' || opts.credentials !== 'omit')
        throw Error('unexpected URL or credentials')
      return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'application/pdf' } })
    }
  }, Array.from(data))
  await page.locator('.ai-files button:has-text("读取网页")').first().click()
  await page.locator('[aria-label="公开网页地址"]').fill('https://example.org/test.pdf')
  await page.locator('.ai-web button').click()
  await page.waitForFunction(
    () => document.querySelector('.ai-material textarea')?.value.split('528').length === 3,
  )
  await page.evaluate(() => window.restoreFetch())
  console.log('PASS • Offline PDF, CJK character maps, blank-page warning, invalid input and simulated PDF link.')
}
