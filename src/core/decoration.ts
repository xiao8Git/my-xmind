import {
  color,
  dark,
  dashPattern,
  familyName,
  fontWeight,
  mix,
  numeric,
  opacity,
  type DesignState,
} from './design'
import type { Annotation, Relationship, Properties } from './model'

export const arrows = {
  none: '无',
  triangle: '实心三角',
  triangleOutline: '空心三角',
  normal: '开放箭头',
  diamond: '菱形',
  diamondOutline: '空心菱形',
  circle: '圆点',
  circleOutline: '空心圆',
  square: '方块',
  bar: '短线',
}
export type Arrow = keyof typeof arrows
export const patterns = {
  solid: '实线',
  dash: '虚线',
  dot: '点线',
  dashDot: '点划线',
  dashDotDot: '双点划线',
  none: '无线条',
}
export function arrowType(value: string | undefined, fallback: Arrow): Arrow {
  const name = value?.split('.').pop()?.toLowerCase()
  return (
    (Object.keys(arrows) as Arrow[]).find((a) => a.toLowerCase() === name) ??
    (name === 'open' || name === 'arrow'
      ? 'normal'
      : name === 'hollowtriangle'
        ? 'triangleOutline'
        : name === 'hollowdiamond'
          ? 'diamondOutline'
          : name === 'hollowcircle'
            ? 'circleOutline'
            : fallback)
  )
}
export function decorationProperties(item: Annotation | Relationship, d: DesignState): Properties {
  const own = item.style?.properties ?? {}
  const props = { ...d.source[item.class], ...own }
  for (const side of ['begin', 'end']) {
    const key = 'arrow-' + side + '-class',
      alias = side + '-arrow-class'
    const shape = own[key] ?? own[alias] ?? props[key] ?? props[alias]
    if (shape) props[key] = shape
  }
  return props
}
export function decorationStyle(item: Annotation | Relationship, d: DesignState, line: string) {
  const p = decorationProperties(item, d)
  const native = d.native
  const frame = item.class === 'boundary'
  const summary = item.class === 'summary'
  const ink = color(p['line-color'], line)
  const background = d.colors.background
  const width =
    p['line-pattern'] === 'none' || p['line-color'] === 'none'
      ? 0
      : numeric(p['line-width'], frame ? 1.5 : summary || native ? 2 : 1.8, 0, 40)
  const fill =
    p['svg:fill'] === 'none' ? 'none' : color(p['svg:fill'], frame ? mix(background, ink, 0.065) : background)
  const labelDefault = frame
    ? native
      ? '#FFFFFF'
      : mix(ink, dark(background) ? '#FFFFFF' : '#10172B', 0.32)
    : ink
  const shape = p['shape-class']?.split('.').pop()?.toLowerCase()
  return {
    properties: p,
    native,
    line: ink,
    width,
    fill,
    shape,
    opacity: opacity(p['svg:fill-opacity'] ?? p['svg:opacity'], 1),
    dash: dashPattern(p['line-pattern'], width, summary ? undefined : frame ? '6 4' : '6 5'),
    radius: shape === 'rect' || shape === 'rectangle' ? 0 : numeric(p['shape-corner'], native ? 8 : 13, 0, 300),
    arrowStart: arrowType(p['arrow-begin-class'], 'none'),
    arrowEnd: arrowType(p['arrow-end-class'], 'triangle'),
    text: color(p['fo:color'], labelDefault),
    font: familyName(p['fo:font-family'] ?? d.font),
    fontSize: numeric(p['fo:font-size'], 13, 4, 160),
    fontWeight: fontWeight(p['fo:font-weight'], frame ? 600 : 400),
    italic: p['fo:font-style'] === 'italic',
    underline: p['fo:text-decoration']?.includes('underline'),
  }
}
export type DecorationStyle = ReturnType<typeof decorationStyle>
