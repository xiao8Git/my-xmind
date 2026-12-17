export function parseXml(xml: string) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('为保护本地数据，不支持含 DTD 或外部实体的 XML。')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('XML 内容损坏，无法解析。')
  return doc
}
export function elems(el: Element | undefined, tag: string) {
  return el ? Array.from(el.children).filter((e) => e.localName === tag) : []
}
export const first = (el: Element | undefined, tag: string) => elems(el, tag)[0] as Element | undefined
export const body = (el: Element | undefined, tag: string) => first(el, tag)?.textContent ?? ''
export const xmlEscape = (s: unknown) =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
export function attrs(obj: Record<string, unknown>) {
  return Object.entries(obj)
    .filter(([k, v]) => /^(?:(?:svg|fo|xlink|xhtml):)?[a-zA-Z_][\w.-]*$/.test(k) && k !== 'xmlns' && v != null)
    .map(([k, v]) => ' ' + k + '="' + xmlEscape(v).replaceAll('\n', '&#10;') + '"')
    .join('')
}
export const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="no"?>'
