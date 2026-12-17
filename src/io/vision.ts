import { id } from '../core/model'
import { readPhoto } from './photo'
function assertRunning(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('已停止', 'AbortError')
}

export type VisionInput = { id: string; url: string; width: number; height: number }
export const maxImages = 4
export const visionTypes = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/svg+xml'
export async function visionImage(data: Uint8Array, signal: AbortSignal): Promise<VisionInput> {
  assertRunning(signal)
  // Only the bounded first frame is sent, with EXIF and location data discarded.
  const canvas = await readPhoto(data, signal, 1800, true)
  try {
    let url = canvas.toDataURL('image/jpeg', 0.9)
    for (const quality of [0.82, 0.68, 0.52])
      if (url.length > 1_650_000) url = canvas.toDataURL('image/jpeg', quality)
    if (!url.startsWith('data:image/jpeg;base64,') || url.length > 1_650_000)
      throw new Error('图像过大，请裁剪后再试。')
    return { id: id(), url, width: canvas.width, height: canvas.height }
  } finally {
    canvas.width = canvas.height = 1
  }
}
export function imageMessage(engine: string, text: string, urls: string[]) {
  if (!urls.length) return { role: 'user', content: text }
  if (
    urls.length > maxImages ||
    urls.some((url) => url.length > 1_650_000 || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]+$/.test(url))
  )
    throw new Error('请重新选择本地图片。')
  if (engine === 'ollama')
    return { role: 'user', content: text, images: urls.map((url) => url.slice(url.indexOf(',') + 1)) }
  return {
    role: 'user',
    content: [{ type: 'text', text }, ...urls.map((url) => ({ type: 'image_url', image_url: { url } }))],
  }
}
