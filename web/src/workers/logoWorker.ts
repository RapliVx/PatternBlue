import { unzlibSync } from 'fflate'
import {
  decodeEntryToRgba,
  encodeRgbaPixelsToTargetZlib,
  type EncodeTargetSpec,
} from '../lib/mtkLogo'

type WorkerRequest =
  | {
      type: 'measure'
      id: number
      items: Array<{ index: number; buffer: ArrayBuffer }>
    }
  | {
      type: 'thumb'
      id: number
      index: number
      buffer: ArrayBuffer
      target: EncodeTargetSpec
      maxWidth: number
    }
  | {
      type: 'encodeZlib'
      id: number
      rgbaBuffer: ArrayBuffer
      target: EncodeTargetSpec
    }

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null
  postMessage: (message: unknown, transfer?: Transferable[]) => void
}

const workerSelf = self as unknown as WorkerScope

let fullCanvas: OffscreenCanvas | null = null
let thumbCanvas: OffscreenCanvas | null = null

function getOffscreen(
  existing: OffscreenCanvas | null,
  width: number,
  height: number,
): OffscreenCanvas {
  const canvas = existing ?? new OffscreenCanvas(width, height)
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  return canvas
}

async function renderThumbInWorker(
  chunk: Uint8Array,
  target: EncodeTargetSpec,
  maxWidth: number,
): Promise<{ buffer: ArrayBuffer; mimeType: string }> {
  const rgba = decodeEntryToRgba(chunk, target)
  fullCanvas = getOffscreen(fullCanvas, target.width, target.height)
  const fullCtx = fullCanvas.getContext('2d')
  if (!fullCtx) throw new Error('Offscreen 2D context unavailable')
  const imagePixels =
    rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength
      ? new Uint8ClampedArray(rgba.buffer as ArrayBuffer)
      : new Uint8ClampedArray(rgba)
  fullCtx.putImageData(new ImageData(imagePixels, target.width, target.height), 0, 0)

  const targetW = Math.min(maxWidth, target.width)
  const targetH = Math.max(1, Math.round((targetW * target.height) / target.width))
  let outCanvas = fullCanvas
  if (targetW < target.width) {
    thumbCanvas = getOffscreen(thumbCanvas, targetW, targetH)
    const thumbCtx = thumbCanvas.getContext('2d')
    if (!thumbCtx) throw new Error('Offscreen thumb context unavailable')
    thumbCtx.imageSmoothingEnabled = true
    thumbCtx.imageSmoothingQuality = 'medium'
    thumbCtx.drawImage(fullCanvas, 0, 0, targetW, targetH)
    outCanvas = thumbCanvas
  }

  let blob: Blob
  try {
    blob = await outCanvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
  } catch {
    blob = await outCanvas.convertToBlob({ type: 'image/png' })
  }
  return { buffer: await blob.arrayBuffer(), mimeType: blob.type || 'image/webp' }
}

workerSelf.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data
  try {
    if (msg.type === 'measure') {
      const results = msg.items.map((item) => {
        try {
          const rawSize = unzlibSync(new Uint8Array(item.buffer)).length
          return { index: item.index, rawSize }
        } catch {
          throw new Error(`Failed to decompress zlib stream on entry #${item.index}.`)
        }
      })
      workerSelf.postMessage({ id: msg.id, ok: true, results })
      return
    }

    if (msg.type === 'thumb') {
      if (typeof OffscreenCanvas === 'undefined') {
        workerSelf.postMessage({ id: msg.id, ok: false, fallbackNeeded: true })
        return
      }
      const rendered = await renderThumbInWorker(
        new Uint8Array(msg.buffer),
        msg.target,
        msg.maxWidth,
      )
      workerSelf.postMessage(
        { id: msg.id, ok: true, buffer: rendered.buffer, mimeType: rendered.mimeType },
        [rendered.buffer],
      )
      return
    }

    if (msg.type === 'encodeZlib') {
      const zlibBlob = encodeRgbaPixelsToTargetZlib(new Uint8Array(msg.rgbaBuffer), msg.target)
      const outBuf = zlibBlob.buffer.slice(
        zlibBlob.byteOffset,
        zlibBlob.byteOffset + zlibBlob.byteLength,
      )
      workerSelf.postMessage({ id: msg.id, ok: true, buffer: outBuf }, [outBuf])
    }
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Worker processing failed.'
    workerSelf.postMessage({ id: msg.id, ok: false, error })
  }
}
