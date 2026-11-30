import { unzlibSync, zipSync, zlibSync } from 'fflate'

export const MTK_HEADER_MAGIC = 0x58881688
export const MTK_HEADER_SIZE = 0x200
export const MAX_LOGO_PAYLOAD_BYTES = 0x1000000 // Standard 16 MiB lk load_logo() buffer

export type FitMode = 'contain' | 'cover' | 'stretch'
export type PixelFormat = 'bgra32' | 'rgb565'
export type RotationDeg = 0 | 90 | 180 | 270

export interface OverlayDimension {
  width: number
  height: number
}

export interface OverlaySpec {
  width: number
  height: number
  candidates: OverlayDimension[]
}

export interface EncodeTargetSpec {
  width: number
  height: number
  pixelFormat: PixelFormat
}

export interface ScreenPreset {
  width: number
  height: number
  hint: string
}

export const COMMON_MTK_RESOLUTIONS: readonly ScreenPreset[] = [
  { width: 480, height: 800, hint: 'WVGA (480x800)' },
  { width: 480, height: 854, hint: 'FWVGA (480x854)' },
  { width: 480, height: 960, hint: 'Compact 18:9 (480x960)' },
  { width: 540, height: 960, hint: 'qHD (540x960)' },
  { width: 540, height: 1140, hint: 'qHD+ (540x1140)' },
  { width: 540, height: 1200, hint: 'qHD+ 20:9 (540x1200)' },
  { width: 600, height: 1024, hint: 'WSVGA Tablet (600x1024)' },
  { width: 720, height: 1280, hint: 'HD 16:9 (720x1280)' },
  { width: 720, height: 1440, hint: 'HD+ 18:9 (720x1440)' },
  { width: 720, height: 1480, hint: 'HD+ (720x1480)' },
  { width: 720, height: 1520, hint: 'HD+ 19:9 (720x1520)' },
  { width: 720, height: 1560, hint: 'HD+ 19.5:9 (720x1560)' },
  { width: 720, height: 1600, hint: 'HD+ 20:9 (720x1600)' },
  { width: 720, height: 1612, hint: 'HD+ Transsion (720x1612)' },
  { width: 720, height: 1640, hint: 'HD+ Pova / Spark (720x1640)' },
  { width: 720, height: 1650, hint: 'HD+ (720x1650)' },
  { width: 800, height: 1280, hint: 'WXGA Tablet (800x1280)' },
  { width: 800, height: 1340, hint: 'Tablet 8.7" (800x1340)' },
  { width: 900, height: 1600, hint: 'HD+ Wide (900x1600)' },
  { width: 1080, height: 1920, hint: 'FHD 16:9 (1080x1920)' },
  { width: 1080, height: 2160, hint: 'FHD+ 18:9 (1080x2160)' },
  { width: 1080, height: 2220, hint: 'FHD+ (1080x2220)' },
  { width: 1080, height: 2246, hint: 'FHD+ (1080x2246)' },
  { width: 1080, height: 2280, hint: 'FHD+ (1080x2280)' },
  { width: 1080, height: 2340, hint: 'FHD+ 19.5:9 (1080x2340)' },
  { width: 1080, height: 2400, hint: 'FHD+ 20:9 (1080x2400)' },
  { width: 1080, height: 2408, hint: 'FHD+ (1080x2408)' },
  { width: 1080, height: 2412, hint: 'FHD+ (1080x2412)' },
  { width: 1080, height: 2436, hint: 'FHD+ AMOLED (1080x2436)' },
  { width: 1080, height: 2448, hint: 'FHD+ (1080x2448)' },
  { width: 1080, height: 2460, hint: 'FHD+ Pova / Spark (1080x2460)' },
  { width: 1080, height: 2480, hint: 'FHD+ (1080x2480)' },
  { width: 1080, height: 2520, hint: 'FHD+ 21:9 (1080x2520)' },
  { width: 1080, height: 2640, hint: 'Flip Inner Screen (1080x2640)' },
  { width: 1200, height: 1920, hint: 'WUXGA Portrait (1200x1920)' },
  { width: 1200, height: 2000, hint: '2K Tablet Portrait (1200x2000)' },
  { width: 1920, height: 1200, hint: 'WUXGA Tablet Landscape (1920x1200)' },
  { width: 2000, height: 1200, hint: '2K Tablet Landscape (2000x1200)' },
  { width: 1220, height: 2712, hint: '1.5K AMOLED (1220x2712)' },
  { width: 1224, height: 2700, hint: '1.5K Zero / Camon (1224x2700)' },
  { width: 1260, height: 2800, hint: '1.5K (1260x2800)' },
  { width: 1264, height: 2780, hint: '1.5K LTPO (1264x2780)' },
  { width: 1440, height: 2560, hint: 'QHD (1440x2560)' },
  { width: 1440, height: 3120, hint: 'QHD+ (1440x3120)' },
  { width: 1440, height: 3200, hint: 'QHD+ 20:9 (1440x3200)' },
] as const

export interface ScreenSpec {
  width: number
  height: number
  pixelFormat: PixelFormat
  rawBytes: number
  source: 'preset' | 'inferred' | 'custom'
}

export interface LogoEntryMeta {
  index: number
  offset: number
  zsize: number
  rawSize: number
  isFullscreen: boolean
  matchesPrimaryBoot: boolean
  label: string
  overlaySpec: OverlaySpec | null
}

export interface ParsedLogo {
  fileName: string
  fileSizeBytes: number
  hasMtkHeader: boolean
  partName: string
  dsize: number
  mtkHeader: Uint8Array
  entries: Uint8Array[]
  meta: LogoEntryMeta[]
  totalSz: number
  screen: ScreenSpec
  bootTargets: number[]
  keyIndices: number[]
  lastFullscreenIndex: number | null
  defaultPayloadBudgetBytes: number
}

export interface FitRect {
  dx: number
  dy: number
  dw: number
  dh: number
}

export function bytesPerPixel(format: PixelFormat): number {
  return format === 'rgb565' ? 2 : 4
}

export function makeScreenSpec(
  width: number,
  height: number,
  pixelFormat: PixelFormat,
  source: ScreenSpec['source'] = 'custom',
): ScreenSpec {
  return {
    width,
    height,
    pixelFormat,
    rawBytes: width * height * bytesPerPixel(pixelFormat),
    source,
  }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function inferFromWidthCandidates(pixelCount: number, pixelFormat: PixelFormat): ScreenSpec | null {
  const candidateWidths = [
    1080, 720, 1224, 1264, 1220, 1260, 1440, 1200, 900, 800, 600, 540, 480, 2000, 1920, 1600, 1280,
  ]
  for (const w of candidateWidths) {
    if (pixelCount % w !== 0) continue
    const h = pixelCount / w
    const ratio = Math.max(w, h) / Math.min(w, h)
    if (h >= 320 && h <= 4096 && ratio >= 1.15 && ratio <= 2.65) {
      return makeScreenSpec(w, h, pixelFormat, 'inferred')
    }
  }
  return null
}

/** Auto-detect screen geometry and pixel format from decompressed container sizes. */
export function detectScreenSpec(rawSizes: number[]): ScreenSpec {
  const firstRaw = rawSizes[0] ?? 0
  const maxRaw = rawSizes.reduce((acc, s) => (s > acc ? s : acc), 0)
  const targetRawBytes = firstRaw >= 480 * 800 * 2 ? firstRaw : maxRaw

  if (targetRawBytes > 0) {
    for (const format of ['bgra32', 'rgb565'] as const) {
      const bpp = bytesPerPixel(format)
      if (targetRawBytes % bpp !== 0) continue
      const pixelCount = targetRawBytes / bpp
      const preset = COMMON_MTK_RESOLUTIONS.find((r) => r.width * r.height === pixelCount)
      if (preset) {
        return makeScreenSpec(preset.width, preset.height, format, 'preset')
      }
    }

    for (const format of ['bgra32', 'rgb565'] as const) {
      const bpp = bytesPerPixel(format)
      if (targetRawBytes % bpp !== 0) continue
      const inferred = inferFromWidthCandidates(targetRawBytes / bpp, format)
      if (inferred) return inferred
    }
  }

  return makeScreenSpec(1080, 2436, 'bgra32', 'custom')
}

/** Infers likely width x height pairs for a non-fullscreen entry from exact raw pixel divisors. */
export function inferOverlaySpec(
  rawSize: number,
  pixelFormat: PixelFormat,
  screen: ScreenSpec,
): OverlaySpec | null {
  const bpp = bytesPerPixel(pixelFormat)
  if (rawSize <= 0 || rawSize % bpp !== 0) return null
  const pixels = rawSize / bpp
  if (pixels < 64) return null

  const maxW = Math.max(screen.width, screen.height)
  const maxH = Math.max(screen.width, screen.height)
  const rawPairs: Array<{ width: number; height: number; score: number }> = []

  const sqrtPx = Math.floor(Math.sqrt(pixels))
  for (let d = 8; d <= sqrtPx; d += 1) {
    if (pixels % d !== 0) continue
    const other = pixels / d
    const orientations: OverlayDimension[] =
      d === other
        ? [{ width: d, height: other }]
        : [
            { width: d, height: other },
            { width: other, height: d },
          ]

    for (const pair of orientations) {
      if (pair.width > maxW || pair.height > maxH) continue
      const ratio = pair.width / pair.height
      const extreme = Math.max(ratio, 1 / ratio)
      if (extreme > 10) continue

      let score = 0
      if (pair.width <= screen.width && pair.height <= screen.height) score += 25
      if (pair.width % 8 === 0 && pair.height % 8 === 0) score += 28
      else if (pair.width % 4 === 0 && pair.height % 4 === 0) score += 16
      else if (pair.width % 2 === 0 && pair.height % 2 === 0) score += 6

      if (pair.width % 10 === 0 || pair.height % 10 === 0) score += 10
      if (screen.width % pair.width === 0 && pair.width >= 36) score += 14
      if (ratio >= 0.45 && ratio <= 1.25) {
        score += 14
      } else if (pair.height <= 180 && ratio > 1.25 && ratio <= 5.5) {
        score += 12
      } else if (extreme > 5.5) {
        score -= 22
      }

      rawPairs.push({ width: pair.width, height: pair.height, score })
    }
  }

  if (rawPairs.length === 0) return null
  rawPairs.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const distA = Math.abs(a.width / a.height - 0.75)
    const distB = Math.abs(b.width / b.height - 0.75)
    return distA - distB
  })

  const seen = new Set<string>()
  const candidates: OverlayDimension[] = []
  for (const item of rawPairs) {
    const key = `${item.width}x${item.height}`
    if (seen.has(key)) continue
    seen.add(key)
    candidates.push({ width: item.width, height: item.height })
    if (candidates.length >= 12) break
  }

  return {
    width: candidates[0].width,
    height: candidates[0].height,
    candidates,
  }
}

function buildEntryClassification(
  entries: Uint8Array[],
  offsets: Uint32Array | number[],
  rawSizes: number[],
  screen: ScreenSpec,
): {
  meta: LogoEntryMeta[]
  bootTargets: number[]
  keyIndices: number[]
  lastFullscreenIndex: number | null
} {
  const count = entries.length
  const fullscreenFlags = rawSizes.map((raw) => raw === screen.rawBytes)
  const primaryBootBlob = fullscreenFlags[0] ? entries[0] : null

  const bootTargets: number[] = []
  let lastFullscreenIndex: number | null = null

  for (let i = 0; i < count; i += 1) {
    if (!fullscreenFlags[i]) continue
    lastFullscreenIndex = i
    if (i === 0 || (primaryBootBlob && bytesEqual(entries[i], primaryBootBlob))) {
      bootTargets.push(i)
    }
  }

  const batteryIndices = [1, 2, 3].filter((i) => i < count && fullscreenFlags[i])
  const trailingKeyIndex =
    lastFullscreenIndex !== null &&
    lastFullscreenIndex > 3 &&
    !bootTargets.includes(lastFullscreenIndex)
      ? lastFullscreenIndex
      : null

  const keySet = new Set<number>([...bootTargets, ...batteryIndices])
  if (trailingKeyIndex !== null) keySet.add(trailingKeyIndex)

  const meta: LogoEntryMeta[] = entries.map((chunk, i) => {
    const rawSize = rawSizes[i]
    const isFullscreen = fullscreenFlags[i]
    const overlaySpec = isFullscreen ? null : inferOverlaySpec(rawSize, screen.pixelFormat, screen)
    const matchesPrimaryBoot = Boolean(
      isFullscreen && primaryBootBlob && (i === 0 || bytesEqual(chunk, primaryBootBlob)),
    )

    let label: string
    if (i === 0 && isFullscreen) {
      label = 'Boot Logo (lk / Primary)'
    } else if (matchesPrimaryBoot) {
      label = 'Boot Logo Mirror (Kernel)'
    } else if (i === 1 && isFullscreen) {
      label = 'Empty Battery'
    } else if (i === 2 && isFullscreen) {
      label = 'Charging Screen'
    } else if (i === 3 && isFullscreen) {
      label = 'Charger Warning'
    } else if (trailingKeyIndex === i) {
      label = count >= 60 ? 'Fastboot / Final Screen' : 'Final Fullscreen Frame'
    } else if (isFullscreen) {
      label = `Fullscreen Frame #${String(i).padStart(2, '0')}`
    } else if (overlaySpec) {
      label = `Overlay (${overlaySpec.width}x${overlaySpec.height})`
    } else {
      label = 'Small Overlay'
    }

    return {
      index: i,
      offset: offsets[i],
      zsize: chunk.length,
      rawSize,
      isFullscreen,
      matchesPrimaryBoot,
      label,
      overlaySpec,
    }
  })

  return {
    meta,
    bootTargets,
    keyIndices: Array.from(keySet).sort((a, b) => a - b),
    lastFullscreenIndex,
  }
}

/** Updates the active overlay width x height dimension for a non-fullscreen entry. */
export function setEntryOverlayDimension(
  parsed: ParsedLogo,
  entryIndex: number,
  width: number,
  height: number,
): ParsedLogo {
  const existing = parsed.meta[entryIndex]
  if (!existing || existing.isFullscreen || !existing.overlaySpec) return parsed
  const expectedBytes = width * height * bytesPerPixel(parsed.screen.pixelFormat)
  if (expectedBytes !== existing.rawSize) return parsed

  const hasCand = existing.overlaySpec.candidates.some((c) => c.width === width && c.height === height)
  const nextCandidates = hasCand
    ? existing.overlaySpec.candidates
    : [{ width, height }, ...existing.overlaySpec.candidates]

  const nextMeta = parsed.meta.map((item) =>
    item.index === entryIndex
      ? {
          ...item,
          label: `Overlay (${width}x${height})`,
          overlaySpec: {
            width,
            height,
            candidates: nextCandidates,
          },
        }
      : item,
  )

  return {
    ...parsed,
    meta: nextMeta,
  }
}

/** Reclassify container entries if the user changes target screen resolution or pixel format. */
export function reclassifyParsedLogo(parsed: ParsedLogo, nextScreen: ScreenSpec): ParsedLogo {
  const offsets = parsed.meta.map((m) => m.offset)
  const rawSizes = parsed.meta.map((m) => m.rawSize)
  const classified = buildEntryClassification(parsed.entries, offsets, rawSizes, nextScreen)
  return {
    ...parsed,
    screen: nextScreen,
    ...classified,
  }
}

export function normalizeHexColor(input: string): string {
  const cleaned = input.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    throw new Error(`Color must be a 6-digit hex value (e.g. 000000), got "${input}".`)
  }
  return `#${cleaned.toUpperCase()}`
}

export function computeFitRect(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  fit: FitMode,
  scalePct = 100,
): FitRect {
  if (srcW <= 0 || srcH <= 0) {
    throw new Error('Source image has invalid dimensions.')
  }
  const scaleFactor = Math.max(0.1, Math.min(3, scalePct / 100))
  if (fit === 'stretch') {
    const dw = Math.max(1, Math.round(dstW * scaleFactor))
    const dh = Math.max(1, Math.round(dstH * scaleFactor))
    return {
      dx: Math.floor((dstW - dw) / 2),
      dy: Math.floor((dstH - dh) / 2),
      dw,
      dh,
    }
  }
  const baseScale =
    fit === 'contain'
      ? Math.min(dstW / srcW, dstH / srcH)
      : Math.max(dstW / srcW, dstH / srcH)
  const dw = Math.max(1, Math.round(srcW * baseScale * scaleFactor))
  const dh = Math.max(1, Math.round(srcH * baseScale * scaleFactor))
  return {
    dx: Math.floor((dstW - dw) / 2),
    dy: Math.floor((dstH - dh) / 2),
    dw,
    dh,
  }
}

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1

let rgb565Lut: Uint32Array | null = null
function getRgb565Lut(): Uint32Array {
  if (rgb565Lut) return rgb565Lut
  const lut = new Uint32Array(65536)
  for (let val = 0; val < 65536; val += 1) {
    const r5 = (val >> 11) & 0x1f
    const g6 = (val >> 5) & 0x3f
    const b5 = val & 0x1f
    const r8 = (r5 << 3) | (r5 >> 2)
    const g8 = (g6 << 2) | (g6 >> 4)
    const b8 = (b5 << 3) | (b5 >> 2)
    lut[val] = (255 << 24) | (b8 << 16) | (g8 << 8) | r8
  }
  rgb565Lut = lut
  return lut
}

function swapRgbaBgra(pixels: Uint8ClampedArray | Uint8Array): Uint8Array {
  const out = new Uint8Array(pixels.length)
  if (IS_LITTLE_ENDIAN && (pixels.byteOffset & 3) === 0 && (pixels.length & 3) === 0) {
    const src32 = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length >>> 2)
    const dst32 = new Uint32Array(out.buffer)
    for (let i = 0; i < src32.length; i += 1) {
      const v = src32[i]
      dst32[i] = (v & 0xff00ff00) | ((v & 0x000000ff) << 16) | ((v >>> 16) & 0x000000ff)
    }
    return out
  }
  for (let i = 0; i < pixels.length; i += 4) {
    out[i] = pixels[i + 2]
    out[i + 1] = pixels[i + 1]
    out[i + 2] = pixels[i]
    out[i + 3] = pixels[i + 3]
  }
  return out
}

function rgb565ToRgba(raw: Uint8Array): Uint8ClampedArray {
  const pixelCount = raw.length >>> 1
  const out = new Uint8ClampedArray(pixelCount * 4)
  if (IS_LITTLE_ENDIAN && (raw.byteOffset & 1) === 0) {
    const lut = getRgb565Lut()
    const src16 = new Uint16Array(raw.buffer, raw.byteOffset, pixelCount)
    const dst32 = new Uint32Array(out.buffer)
    for (let i = 0; i < pixelCount; i += 1) {
      dst32[i] = lut[src16[i]]
    }
    return out
  }
  for (let i = 0; i < pixelCount; i += 1) {
    const val = raw[i * 2] | (raw[i * 2 + 1] << 8)
    const r5 = (val >> 11) & 0x1f
    const g6 = (val >> 5) & 0x3f
    const b5 = val & 0x1f
    const dst = i * 4
    out[dst] = (r5 << 3) | (r5 >> 2)
    out[dst + 1] = (g6 << 2) | (g6 >> 4)
    out[dst + 2] = (b5 << 3) | (b5 >> 2)
    out[dst + 3] = 255
  }
  return out
}

function rgbaToRgb565(pixels: Uint8ClampedArray | Uint8Array): Uint8Array {
  const pixelCount = pixels.length >>> 2
  const out = new Uint8Array(pixelCount * 2)
  for (let i = 0; i < pixelCount; i += 1) {
    const src = i * 4
    const r5 = (pixels[src] >> 3) & 0x1f
    const g6 = (pixels[src + 1] >> 2) & 0x3f
    const b5 = (pixels[src + 2] >> 3) & 0x1f
    const val = (r5 << 11) | (g6 << 5) | b5
    out[i * 2] = val & 0xff
    out[i * 2 + 1] = (val >> 8) & 0xff
  }
  return out
}

function asciiTag(bytes: Uint8Array, start: number, end: number): string {
  let out = ''
  for (let i = start; i < end; i += 1) {
    if (bytes[i] === 0) break
    out += String.fromCharCode(bytes[i])
  }
  return out
}

function computeDefaultBudgetBytes(totalSz: number): number {
  if (totalSz <= MAX_LOGO_PAYLOAD_BYTES) return MAX_LOGO_PAYLOAD_BYTES
  return Math.ceil(totalSz / 0x800000) * 0x800000
}

export interface ExtractedContainer {
  fileName: string
  fileSizeBytes: number
  hasMtkHeader: boolean
  partName: string
  dsize: number
  mtkHeader: Uint8Array
  totalSz: number
  offsets: Uint32Array
  entries: Uint8Array[]
}

/** Splits a raw or MTK-headed logo container into validated compressed entry slices. */
export function extractContainerChunks(buffer: ArrayBuffer, fileName: string): ExtractedContainer {
  const data = new Uint8Array(buffer)
  if (data.length < 16) {
    throw new Error('File is too small for a MediaTek logo container.')
  }

  const rootView = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const magic = rootView.getUint32(0, true)

  let hasMtkHeader = false
  let partName = 'raw'
  let dsize = 0
  let payload: Uint8Array

  if (magic === MTK_HEADER_MAGIC) {
    if (data.length < MTK_HEADER_SIZE + 8) {
      throw new Error('File is too small after the 512-byte MediaTek header.')
    }
    hasMtkHeader = true
    dsize = rootView.getUint32(4, true)
    partName = asciiTag(data, 8, 40)
    if (partName && !/^logo/i.test(partName)) {
      throw new Error(
        `Unexpected MTK partition name "${partName}" (magic=0x${magic.toString(16)}). Expected a logo partition.`,
      )
    }
    if (MTK_HEADER_SIZE + dsize > data.length) {
      throw new Error(
        `Truncated logo payload: expected ${dsize} bytes after header, got ${data.length - MTK_HEADER_SIZE} bytes.`,
      )
    }
    payload = data.subarray(MTK_HEADER_SIZE, MTK_HEADER_SIZE + dsize)
  } else {
    // Support headerless raw bmp_to_raw MediaTek logo tables when valid
    const rawCount = rootView.getUint32(0, true)
    const rawTotalSz = rootView.getUint32(4, true)
    const firstOffset = data.length >= 12 ? rootView.getUint32(8, true) : 0
    if (
      rawCount > 0 &&
      rawCount <= 512 &&
      firstOffset === 8 + rawCount * 4 &&
      rawTotalSz <= data.length
    ) {
      hasMtkHeader = false
      dsize = rawTotalSz
      payload = data.subarray(0, rawTotalSz)
    } else {
      throw new Error(
        `Invalid MTK header (magic=0x${magic.toString(16)}). Make sure the file is a MediaTek logo.bin or logo.img partition.`,
      )
    }
  }

  const pView = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  const count = pView.getUint32(0, true)
  const totalSz = pView.getUint32(4, true)

  if (count === 0 || 8 + count * 4 > payload.length) {
    throw new Error(`Corrupt logo header table (count=${count}).`)
  }

  const offsets = new Uint32Array(count)
  for (let i = 0; i < count; i += 1) {
    offsets[i] = pView.getUint32(8 + i * 4, true)
  }

  const tableEnd = 8 + count * 4
  const entries: Uint8Array[] = []
  for (let i = 0; i < count; i += 1) {
    const start = offsets[i]
    const end = i + 1 < count ? offsets[i + 1] : totalSz
    if (start < tableEnd || end <= start || end > payload.length) {
      throw new Error(`Invalid boundary on entry #${i} (${start}..${end}).`)
    }
    entries.push(payload.slice(start, end))
  }

  return {
    fileName,
    fileSizeBytes: data.length,
    hasMtkHeader,
    partName: partName || 'logo',
    dsize,
    mtkHeader: hasMtkHeader ? data.slice(0, MTK_HEADER_SIZE) : new Uint8Array(0),
    totalSz,
    offsets,
    entries,
  }
}

export function finalizeParsedLogo(
  extracted: ExtractedContainer,
  rawSizes: number[],
): ParsedLogo {
  const screen = detectScreenSpec(rawSizes)
  const classified = buildEntryClassification(extracted.entries, extracted.offsets, rawSizes, screen)

  return {
    fileName: extracted.fileName,
    fileSizeBytes: extracted.fileSizeBytes,
    hasMtkHeader: extracted.hasMtkHeader,
    partName: extracted.partName,
    dsize: extracted.dsize,
    mtkHeader: extracted.mtkHeader,
    entries: extracted.entries,
    meta: classified.meta,
    totalSz: extracted.totalSz,
    screen,
    bootTargets: classified.bootTargets,
    keyIndices: classified.keyIndices,
    lastFullscreenIndex: classified.lastFullscreenIndex,
    defaultPayloadBudgetBytes: computeDefaultBudgetBytes(extracted.totalSz),
  }
}

/** Maps duplicate compressed entries to the earliest canonical index to avoid redundant thumbnail renders. */
export function buildDuplicateSourceMap(
  entries: Uint8Array[],
  indices: number[],
): Map<number, number> {
  const byLen = new Map<number, number[]>()
  const canonical = new Map<number, number>()
  for (const idx of indices) {
    const chunk = entries[idx]
    const list = byLen.get(chunk.length)
    let matched: number | undefined
    if (list) {
      for (const candidate of list) {
        if (bytesEqual(chunk, entries[candidate])) {
          matched = candidate
          break
        }
      }
    }
    if (matched !== undefined) {
      canonical.set(idx, matched)
    } else {
      canonical.set(idx, idx)
      if (list) list.push(idx)
      else byLen.set(chunk.length, [idx])
    }
  }
  return canonical
}

export async function parseLogoBin(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress?: (done: number, total: number) => void,
): Promise<ParsedLogo> {
  const extracted = extractContainerChunks(buffer, fileName)
  const count = extracted.entries.length
  const rawSizes: number[] = []

  for (let i = 0; i < count; i += 1) {
    try {
      rawSizes.push(unzlibSync(extracted.entries[i]).length)
    } catch {
      throw new Error(`Failed to decompress zlib stream on entry #${i}.`)
    }
    if (onProgress && (i % 12 === 0 || i === count - 1)) {
      onProgress(i + 1, count)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  return finalizeParsedLogo(extracted, rawSizes)
}

export function encodeRgbaPixelsToTargetZlib(
  rgbaPixels: Uint8Array | Uint8ClampedArray,
  target: EncodeTargetSpec,
): Uint8Array {
  const expectedRgba = target.width * target.height * 4
  if (rgbaPixels.length !== expectedRgba) {
    throw new Error(
      `Pixel buffer must be ${expectedRgba} bytes (${target.width}x${target.height} RGBA).`,
    )
  }
  const encodedRaw =
    target.pixelFormat === 'rgb565' ? rgbaToRgb565(rgbaPixels) : swapRgbaBgra(rgbaPixels)
  return zlibSync(encodedRaw, { level: 9 })
}

export function decodeEntryToRgba(
  entryBlob: Uint8Array,
  target: EncodeTargetSpec,
): Uint8ClampedArray {
  const raw = unzlibSync(entryBlob)
  const expectedBytes = target.width * target.height * bytesPerPixel(target.pixelFormat)
  if (raw.length !== expectedBytes) {
    throw new Error(
      `Entry size (${raw.length} bytes) does not match ${target.width}x${target.height} ${target.pixelFormat.toUpperCase()} (${expectedBytes} bytes).`,
    )
  }
  if (target.pixelFormat === 'rgb565') {
    return rgb565ToRgba(raw)
  }
  return new Uint8ClampedArray(swapRgbaBgra(raw).buffer)
}

export function decodeFullscreenEntryToRgba(
  entryBlob: Uint8Array,
  screen: ScreenSpec,
): Uint8ClampedArray {
  return decodeEntryToRgba(entryBlob, screen)
}

let sharedFullCanvas: HTMLCanvasElement | null = null
let sharedThumbCanvas: HTMLCanvasElement | null = null
let sharedCustomCanvas: HTMLCanvasElement | null = null

function getReusableCanvas(
  existing: HTMLCanvasElement | null,
  width: number,
  height: number,
): HTMLCanvasElement {
  const canvas = existing ?? document.createElement('canvas')
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  return canvas
}

function canvasToImageBlob(
  canvas: HTMLCanvasElement,
  mimeType: 'image/png' | 'image/webp' = 'image/png',
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob)
          return
        }
        if (mimeType === 'image/webp') {
          canvas.toBlob((pngBlob) => {
            if (pngBlob) resolve(pngBlob)
            else reject(new Error('Failed to encode canvas image.'))
          }, 'image/png')
          return
        }
        reject(new Error('Failed to encode canvas image.'))
      },
      mimeType,
      mimeType === 'image/webp' ? 0.92 : undefined,
    )
  })
}

export async function renderEntryToPngBlob(
  entryBlob: Uint8Array,
  target: EncodeTargetSpec,
  maxPreviewWidth = target.width,
  mimeType: 'image/png' | 'image/webp' = 'image/png',
): Promise<Blob> {
  const rgba = decodeEntryToRgba(entryBlob, target)
  sharedFullCanvas = getReusableCanvas(sharedFullCanvas, target.width, target.height)
  const fullCtx = sharedFullCanvas.getContext('2d')
  if (!fullCtx) {
    throw new Error('Browser 2D canvas context is unavailable.')
  }
  const imagePixels =
    rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength
      ? new Uint8ClampedArray(rgba.buffer as ArrayBuffer)
      : new Uint8ClampedArray(rgba)
  fullCtx.putImageData(new ImageData(imagePixels, target.width, target.height), 0, 0)

  if (maxPreviewWidth >= target.width) {
    return canvasToImageBlob(sharedFullCanvas, mimeType)
  }

  const targetHeight = Math.max(1, Math.round((maxPreviewWidth * target.height) / target.width))
  sharedThumbCanvas = getReusableCanvas(sharedThumbCanvas, maxPreviewWidth, targetHeight)
  const thumbCtx = sharedThumbCanvas.getContext('2d')
  if (!thumbCtx) {
    throw new Error('Thumbnail 2D canvas context is unavailable.')
  }
  thumbCtx.imageSmoothingEnabled = true
  thumbCtx.imageSmoothingQuality = 'medium'
  thumbCtx.drawImage(sharedFullCanvas, 0, 0, maxPreviewWidth, targetHeight)
  return canvasToImageBlob(sharedThumbCanvas, mimeType)
}

export interface CustomPreviewStageResult {
  rgba: Uint8ClampedArray
  previewBlob: Blob
  sourceWidth: number
  sourceHeight: number
  rect: FitRect
  normalizedHex: string
}

/** Quickly renders the custom replacement image for instant UI preview before worker zlib compression. */
export async function renderCustomPreviewStage(
  file: File,
  target: EncodeTargetSpec,
  fit: FitMode,
  bgHex: string,
  scalePct = 100,
  rotateDeg: RotationDeg = 0,
): Promise<CustomPreviewStageResult> {
  const normalizedHex = normalizeHexColor(bgHex)
  const bitmap = await createImageBitmap(file)
  try {
    sharedCustomCanvas = getReusableCanvas(sharedCustomCanvas, target.width, target.height)
    const ctx = sharedCustomCanvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) {
      throw new Error('Browser 2D canvas context is unavailable.')
    }

    ctx.fillStyle = normalizedHex
    ctx.fillRect(0, 0, target.width, target.height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'

    const swapAxes = rotateDeg === 90 || rotateDeg === 270
    const orientedW = swapAxes ? bitmap.height : bitmap.width
    const orientedH = swapAxes ? bitmap.width : bitmap.height
    const rect = computeFitRect(orientedW, orientedH, target.width, target.height, fit, scalePct)

    ctx.save()
    ctx.translate(rect.dx + rect.dw / 2, rect.dy + rect.dh / 2)
    if (rotateDeg !== 0) {
      ctx.rotate((rotateDeg * Math.PI) / 180)
    }
    const drawW = swapAxes ? rect.dh : rect.dw
    const drawH = swapAxes ? rect.dw : rect.dh
    ctx.drawImage(bitmap, -drawW / 2, -drawH / 2, drawW, drawH)
    ctx.restore()

    const imgData = ctx.getImageData(0, 0, target.width, target.height)
    const previewBlob = await canvasToImageBlob(sharedCustomCanvas, 'image/webp')
    return {
      rgba: imgData.data,
      previewBlob,
      sourceWidth: orientedW,
      sourceHeight: orientedH,
      rect,
      normalizedHex,
    }
  } finally {
    bitmap.close()
  }
}

export interface EncodedImageResult {
  zlibBlob: Uint8Array
  previewBlob: Blob
  sourceWidth: number
  sourceHeight: number
  rect: FitRect
  normalizedHex: string
}

export async function encodeImageFileToTargetZlib(
  file: File,
  target: EncodeTargetSpec,
  fit: FitMode,
  bgHex: string,
  scalePct = 100,
  rotateDeg: RotationDeg = 0,
): Promise<EncodedImageResult> {
  const rendered = await renderCustomPreviewStage(file, target, fit, bgHex, scalePct, rotateDeg)
  const zlibBlob = encodeRgbaPixelsToTargetZlib(rendered.rgba, target)
  return {
    zlibBlob,
    previewBlob: rendered.previewBlob,
    sourceWidth: rendered.sourceWidth,
    sourceHeight: rendered.sourceHeight,
    rect: rendered.rect,
    normalizedHex: rendered.normalizedHex,
  }
}

export function repackLogoBin(
  parsed: ParsedLogo,
  replacements: Map<number, Uint8Array>,
  maxPayloadBytes: number | null = parsed.defaultPayloadBudgetBytes,
): { bytes: Uint8Array; totalSz: number } {
  const count = parsed.entries.length
  const nextEntries = parsed.entries.map((blob, idx) => {
    const rep = replacements.get(idx)
    if (!rep) return blob
    const meta = parsed.meta[idx]
    if (!meta || (!meta.isFullscreen && !meta.overlaySpec)) {
      throw new Error(
        `Entry #${idx} (${meta?.rawSize ?? 0} bytes) does not have a supported pixel geometry.`,
      )
    }
    const decodedLen = unzlibSync(rep).length
    if (decodedLen !== meta.rawSize) {
      throw new Error(
        `Replacement for entry #${idx} decodes to ${decodedLen} bytes, expected ${meta.rawSize} bytes.`,
      )
    }
    return rep
  })

  const tableSize = 8 + count * 4
  const offsets = new Uint32Array(count)
  let cursor = tableSize
  for (let i = 0; i < count; i += 1) {
    offsets[i] = cursor
    cursor += nextEntries[i].length
  }

  const totalSz = cursor
  if (maxPayloadBytes !== null && totalSz > maxPayloadBytes) {
    throw new Error(
      `Repacked payload (${totalSz.toLocaleString()} bytes) exceeds the active limit (${maxPayloadBytes.toLocaleString()} bytes). Adjust the payload limit in Screen Profile if your device partition supports more.`,
    )
  }

  const headerSize = parsed.hasMtkHeader ? MTK_HEADER_SIZE : 0
  const out = new Uint8Array(headerSize + totalSz)
  if (parsed.hasMtkHeader) {
    out.set(parsed.mtkHeader, 0)
  }

  const view = new DataView(out.buffer)
  if (parsed.hasMtkHeader) {
    view.setUint32(4, totalSz, true)
  }
  view.setUint32(headerSize, count, true)
  view.setUint32(headerSize + 4, totalSz, true)
  for (let i = 0; i < count; i += 1) {
    view.setUint32(headerSize + 8 + i * 4, offsets[i], true)
  }

  let writePos = headerSize + tableSize
  for (const blob of nextEntries) {
    out.set(blob, writePos)
    writePos += blob.length
  }

  return { bytes: out, totalSz }
}

export async function exportEntriesAsZipBlob(
  parsed: ParsedLogo,
  indices: number[],
): Promise<Blob> {
  const files: Record<string, Uint8Array> = {}
  for (const idx of indices) {
    const meta = parsed.meta[idx]
    if (!meta) continue
    const target: EncodeTargetSpec | null = meta.isFullscreen
      ? parsed.screen
      : meta.overlaySpec
        ? {
            width: meta.overlaySpec.width,
            height: meta.overlaySpec.height,
            pixelFormat: parsed.screen.pixelFormat,
          }
        : null
    if (!target) continue
    const pngBlob = await renderEntryToPngBlob(parsed.entries[idx], target, target.width)
    const pngBytes = new Uint8Array(await pngBlob.arrayBuffer())
    const key = `idx_${String(idx).padStart(2, '0')}.png`
    files[key] = pngBytes
  }
  if (Object.keys(files).length === 0) {
    throw new Error('No decodable image entries selected to export.')
  }
  const zipped = zipSync(files, { level: 0 })
  return new Blob([new Uint8Array(zipped)], { type: 'application/zip' })
}

function fillRectBgra(
  buf: Uint8Array,
  stridePx: number,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
): void {
  const xEnd = x + w
  const yEnd = y + h
  for (let row = y; row < yEnd; row += 1) {
    let off = (row * stridePx + x) * 4
    for (let col = x; col < xEnd; col += 1) {
      buf[off] = b
      buf[off + 1] = g
      buf[off + 2] = r
      buf[off + 3] = 255
      off += 4
    }
  }
}

function makeSampleFrameZlib(width: number, height: number, kind: 'boot' | 'battery' | 'fastboot'): Uint8Array {
  const buf = new Uint8Array(width * height * 4)
  fillRectBgra(buf, width, 0, 0, width, height, 11, 20, 19)

  if (kind === 'boot') {
    fillRectBgra(buf, width, 180, 520, 170, 260, 15, 118, 110)
    fillRectBgra(buf, width, 370, 520, 170, 260, 127, 213, 201)
    fillRectBgra(buf, width, 180, 800, 360, 110, 42, 91, 86)
    fillRectBgra(buf, width, 240, 625, 50, 50, 226, 234, 231)
    fillRectBgra(buf, width, 425, 620, 60, 60, 11, 31, 30)
  } else if (kind === 'battery') {
    fillRectBgra(buf, width, 305, 510, 110, 36, 140, 155, 152)
    fillRectBgra(buf, width, 225, 546, 270, 470, 38, 48, 46)
    fillRectBgra(buf, width, 249, 570, 222, 422, 16, 22, 21)
    fillRectBgra(buf, width, 269, 892, 182, 80, 220, 58, 58)
  } else {
    fillRectBgra(buf, width, 140, 670, 440, 26, 127, 213, 201)
    fillRectBgra(buf, width, 210, 728, 300, 140, 24, 58, 55)
    fillRectBgra(buf, width, 240, 772, 240, 52, 214, 244, 239)
    fillRectBgra(buf, width, 140, 902, 440, 16, 15, 118, 110)
  }

  return zlibSync(buf, { level: 6 })
}

function makeSampleOverlayZlib(kind: 'bolt' | 'banner'): Uint8Array {
  if (kind === 'bolt') {
    const w = 160
    const h = 240
    const buf = new Uint8Array(w * h * 4)
    fillRectBgra(buf, w, 0, 0, w, h, 14, 24, 22)
    fillRectBgra(buf, w, 24, 24, 112, 192, 20, 62, 58)
    fillRectBgra(buf, w, 58, 50, 44, 62, 127, 213, 201)
    fillRectBgra(buf, w, 46, 110, 68, 22, 245, 250, 251)
    fillRectBgra(buf, w, 58, 132, 44, 58, 15, 118, 110)
    return zlibSync(buf, { level: 6 })
  }
  const w = 360
  const h = 80
  const buf = new Uint8Array(w * h * 4)
  fillRectBgra(buf, w, 0, 0, w, h, 11, 20, 19)
  fillRectBgra(buf, w, 12, 14, 336, 52, 26, 56, 52)
  fillRectBgra(buf, w, 20, 22, 210, 36, 15, 118, 110)
  fillRectBgra(buf, w, 236, 22, 104, 36, 127, 213, 201)
  return zlibSync(buf, { level: 6 })
}

/** Generates an in-memory 720x1600 BGRA32 synthetic MediaTek logo.bin for instant demo testing. */
export function buildSampleLogoFile(): File {
  const width = 720
  const height = 1600
  const bootBlob = makeSampleFrameZlib(width, height, 'boot')
  const battBlob = makeSampleFrameZlib(width, height, 'battery')
  const fastBlob = makeSampleFrameZlib(width, height, 'fastboot')
  const boltOverlay = makeSampleOverlayZlib('bolt')
  const bannerOverlay = makeSampleOverlayZlib('banner')
  const blobs = [bootBlob, bootBlob, battBlob, fastBlob, boltOverlay, bannerOverlay]

  const count = blobs.length
  const tableSize = 8 + count * 4
  const totalSz = tableSize + blobs.reduce((acc, b) => acc + b.length, 0)
  const out = new Uint8Array(MTK_HEADER_SIZE + totalSz)
  const view = new DataView(out.buffer)

  view.setUint32(0, MTK_HEADER_MAGIC, true)
  view.setUint32(4, totalSz, true)
  const labelBytes = new TextEncoder().encode('logo')
  out.set(labelBytes, 8)

  view.setUint32(MTK_HEADER_SIZE, count, true)
  view.setUint32(MTK_HEADER_SIZE + 4, totalSz, true)

  let cursor = tableSize
  for (let i = 0; i < count; i += 1) {
    view.setUint32(MTK_HEADER_SIZE + 8 + i * 4, cursor, true)
    out.set(blobs[i], MTK_HEADER_SIZE + cursor)
    cursor += blobs[i].length
  }

  return new File([out], 'logo_sample.bin', { type: 'application/octet-stream' })
}
