import { expect, it } from 'vitest'
import { typeset } from '../src/io/formula'
import { newDoc } from '../src/core/model'
import { writeXmind, readXmind } from '../src/io/xmind'
import { decode, unpack } from '../src/io/archive'
import { MATH } from '../src/core/extensions'
it('renders math with paths, offline and without active content', () => {
  for (const source of [
    'a^2+b^2=c^2',
    '\\frac{1}{2} + \\sqrt{\\pi}',
    '\\sum_{i=1}^n i',
    '\\text{结果} = \\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}',
  ]) {
    const r = typeset(source)
    expect(r.xml).toContain('<path')
    expect(r.xml).not.toMatch(/<script|href=|url\(|data-latex/)
    expect(r.w * r.h).toBeGreaterThan(600)
  }
  for (const invalid of ['\\unknown{}', '\\href{javascript:1}{ok}', '1'.repeat(3000)])
    expect(() => typeset(invalid)).toThrow()
})
it('persists the native formula extension, source and image together', () => {
  const doc = newDoc(),
    t = doc.sheets[0].rootTopic
  t.zt = { math: 'x^2' }
  t.image = { src: 'xap:resources/f.png', width: 60, height: 35, isMathJaxImage: true }
  doc.assets['resources/f.png'] = new Uint8Array([12, 34])
  const file = writeXmind(doc)
  const data = JSON.parse(decode(unpack(file)['content.json']))
  expect(data[0].rootTopic.extensions).toContainEqual({ provider: MATH, content: { content: 'x^2' } })
  expect(readXmind(file, 'eq.xmind').sheets[0].rootTopic).toMatchObject(t)
})
