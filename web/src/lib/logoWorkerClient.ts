import {
  buildDuplicateSourceMap,
  encodeRgbaPixelsToTargetZlib,
  extractContainerChunks,
  finalizeParsedLogo,
  parseLogoBin,
  renderEntryToPngBlob,
  type EncodeTargetSpec,
  type LogoEntryMeta,
  type ParsedLogo,
  type ScreenSpec,
} from './mtkLogo'

interface PendingJob {
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
}

interface WorkerSlot {
  worker: Worker
  activeJobs: Set<number>
}

let pool: WorkerSlot[] = []
const jobMap = new Map<number, PendingJob>()
let nextJobId = 1

function getWorkerPoolSize(): number {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2
  return Math.max(2, Math.min(4, cores))
}

function createWorkerSlot(): WorkerSlot {
  const worker = new Worker(new URL('../workers/logoWorker.ts', import.meta.url), {
    type: 'module',
  })
  const slot: WorkerSlot = { worker, activeJobs: new Set() }
  worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; error?: string }>) => {
    const payload = event.data
    slot.activeJobs.delete(payload.id)
    const pending = jobMap.get(payload.id)
    if (!pending) return
    jobMap.delete(payload.id)
    if (payload.ok) {
      pending.resolve(payload)
    } else {
      pending.reject(new Error(payload.error || 'Worker task failed.'))
    }
  }
  worker.onerror = (event) => {
    const reason = new Error(event.message || 'Background worker crashed.')
    for (const id of slot.activeJobs) {
      const pending = jobMap.get(id)
      if (pending) {
        jobMap.delete(id)
        pending.reject(reason)
      }
    }
    slot.activeJobs.clear()
    pool = pool.filter((item) => item !== slot)
    try {
      worker.terminate()
    } catch {
      // Ignore termination errors on crashed workers
    }
  }
  return slot
}

function ensurePool(): WorkerSlot[] | null {
  if (typeof Worker === 'undefined') return null
  if (pool.length === 0) {
    try {
      const size = getWorkerPoolSize()
      for (let i = 0; i < size; i += 1) {
        pool.push(createWorkerSlot())
      }
    } catch {
      pool = []
      return null
    }
  }
  return pool
}

/** Silently initializes worker threads during idle time so first file open is instantaneous. */
export function warmUpLogoWorkers(): void {
  ensurePool()
}

function dispatchToSlot<T>(
  slot: WorkerSlot,
  message: Record<string, unknown>,
  transfer: Transferable[] = [],
): Promise<T> {
  const id = nextJobId++
  slot.activeJobs.add(id)
  return new Promise<T>((resolve, reject) => {
    jobMap.set(id, {
      resolve: resolve as (v: unknown) => void,
      reject,
    })
    try {
      slot.worker.postMessage({ ...message, id }, transfer)
    } catch (err) {
      slot.activeJobs.delete(id)
      jobMap.delete(id)
      reject(err instanceof Error ? err : new Error('Failed to post message to worker.'))
    }
  })
}

function sliceToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

/**
 * Parses a MediaTek logo container across parallel Web Workers so UI stays responsive
 * and multi-entry decompression finishes near-instantly.
 */
export async function parseLogoBinParallel(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress?: (done: number, total: number) => void,
): Promise<ParsedLogo> {
  const workers = ensurePool()
  if (!workers || workers.length === 0) {
    return parseLogoBin(buffer, fileName, onProgress)
  }

  const extracted = extractContainerChunks(buffer, fileName)
  const count = extracted.entries.length
  if (count <= 4) {
    return parseLogoBin(buffer, fileName, onProgress)
  }

  const rawSizes = new Array<number>(count)
  const bucketCount = Math.min(workers.length, count)
  const buckets: Array<Array<{ index: number; buffer: ArrayBuffer }>> = Array.from(
    { length: bucketCount },
    () => [],
  )
  for (let i = 0; i < count; i += 1) {
    buckets[i % bucketCount].push({
      index: i,
      buffer: sliceToArrayBuffer(extracted.entries[i]),
    })
  }

  let finished = 0
  await Promise.all(
    buckets.map(async (items, bucketIdx) => {
      const slot = workers[bucketIdx]
      const transfers = items.map((item) => item.buffer)
      const res = await dispatchToSlot<{ results: Array<{ index: number; rawSize: number }> }>(
        slot,
        { type: 'measure', items },
        transfers,
      )
      for (const r of res.results) {
        rawSizes[r.index] = r.rawSize
      }
      finished += items.length
      onProgress?.(finished, count)
    }),
  )

  return finalizeParsedLogo(extracted, rawSizes)
}

export function getEntryTargetSpec(meta: LogoEntryMeta, screen: ScreenSpec): EncodeTargetSpec | null {
  if (meta.isFullscreen) {
    return {
      width: screen.width,
      height: screen.height,
      pixelFormat: screen.pixelFormat,
    }
  }
  if (meta.overlaySpec) {
    return {
      width: meta.overlaySpec.width,
      height: meta.overlaySpec.height,
      pixelFormat: screen.pixelFormat,
    }
  }
  return null
}

/**
 * Compresses full-frame or overlay RGBA pixels with zlib level 9 inside a background Worker
 * using zero-copy ArrayBuffer transfer.
 */
export async function encodeZlibOffThread(
  rgbaPixels: Uint8ClampedArray | Uint8Array,
  target: EncodeTargetSpec,
): Promise<Uint8Array> {
  const workers = ensurePool()
  if (!workers || workers.length === 0) {
    return encodeRgbaPixelsToTargetZlib(rgbaPixels, target)
  }
  const slot = workers.find((s) => s.activeJobs.size === 0) ?? workers[0]
  const copy = sliceToArrayBuffer(
    new Uint8Array(rgbaPixels.buffer, rgbaPixels.byteOffset, rgbaPixels.byteLength),
  )
  const res = await dispatchToSlot<{ buffer: ArrayBuffer }>(
    slot,
    { type: 'encodeZlib', rgbaBuffer: copy, target },
    [copy],
  )
  return new Uint8Array(res.buffer)
}

/**
 * Renders decodable entry thumbnails (both fullscreen and detected small overlays) off-main-thread
 * in priority order, deduplicating identical compressed blobs and batching React state flushes.
 */
export async function renderThumbnailsFast(
  logoData: ParsedLogo,
  priorityIndices: number[],
  isCancelled: () => boolean,
  onBatch: (updates: Record<number, string>, createdUrls: string[]) => void,
): Promise<number> {
  const decodableIndices = logoData.meta
    .filter((m) => Boolean(getEntryTargetSpec(m, logoData.screen)))
    .map((m) => m.index)
  if (decodableIndices.length === 0) return 0

  const dupMap = buildDuplicateSourceMap(logoData.entries, decodableIndices)
  const reverseDuplicates = new Map<number, number[]>()
  for (const [entryIdx, canonicalIdx] of dupMap.entries()) {
    const group = reverseDuplicates.get(canonicalIdx)
    if (group) group.push(entryIdx)
    else reverseDuplicates.set(canonicalIdx, [entryIdx])
  }

  const prioritySet = new Set(priorityIndices.filter((idx) => dupMap.has(idx)))
  const orderedCanonicals: number[] = []
  const pushed = new Set<number>()

  for (const idx of prioritySet) {
    const canonical = dupMap.get(idx)
    if (canonical !== undefined && !pushed.has(canonical)) {
      pushed.add(canonical)
      orderedCanonicals.push(canonical)
    }
  }
  for (const idx of decodableIndices) {
    const canonical = dupMap.get(idx)
    if (canonical !== undefined && !pushed.has(canonical)) {
      pushed.add(canonical)
      orderedCanonicals.push(canonical)
    }
  }

  const workers = ensurePool()
  const useOffscreenWorker = Boolean(
    workers && workers.length > 0 && typeof OffscreenCanvas !== 'undefined',
  )

  const priorityBatchLimit = Math.min(orderedCanonicals.length, Math.max(2, prioritySet.size))
  let pendingUpdates: Record<number, string> = {}
  let pendingUrls: string[] = []
  let pendingCount = 0

  const flushPending = () => {
    if (pendingCount === 0) return
    onBatch(pendingUpdates, pendingUrls)
    pendingUpdates = {}
    pendingUrls = []
    pendingCount = 0
  }

  const recordRenderedBlob = (canonicalIdx: number, blob: Blob, forceFlush = false) => {
    const url = URL.createObjectURL(blob)
    pendingUrls.push(url)
    const targets = reverseDuplicates.get(canonicalIdx) ?? [canonicalIdx]
    for (const targetIdx of targets) {
      pendingUpdates[targetIdx] = url
    }
    pendingCount += 1
    if (forceFlush || pendingCount >= 6) {
      flushPending()
    }
  }

  if (!useOffscreenWorker || !workers) {
    for (let i = 0; i < orderedCanonicals.length; i += 1) {
      if (isCancelled()) return orderedCanonicals.length
      const canonicalIdx = orderedCanonicals[i]
      const target = getEntryTargetSpec(logoData.meta[canonicalIdx], logoData.screen)
      if (!target) continue
      const blob = await renderEntryToPngBlob(
        logoData.entries[canonicalIdx],
        target,
        240,
        'image/webp',
      )
      if (isCancelled()) return orderedCanonicals.length
      recordRenderedBlob(canonicalIdx, blob, i + 1 === priorityBatchLimit)
    }
    flushPending()
    return orderedCanonicals.length
  }

  // Render priority frames first so selected Boot / Key previews appear almost instantly, then parallelize remaining frames
  const renderOneViaWorker = async (slot: WorkerSlot, canonicalIdx: number) => {
    const target = getEntryTargetSpec(logoData.meta[canonicalIdx], logoData.screen)
    if (!target) {
      throw new Error(`Missing target dimensions for entry #${canonicalIdx}.`)
    }
    const buf = sliceToArrayBuffer(logoData.entries[canonicalIdx])
    const res = await dispatchToSlot<{ buffer: ArrayBuffer; mimeType: string }>(
      slot,
      { type: 'thumb', index: canonicalIdx, buffer: buf, target, maxWidth: 240 },
      [buf],
    )
    return new Blob([res.buffer], { type: res.mimeType })
  }

  const processSlice = async (indices: number[], flushAtEnd: boolean) => {
    let cursor = 0
    const workerCount = Math.min(workers.length, indices.length)
    await Promise.all(
      Array.from({ length: workerCount }, async (_, workerIdx) => {
        const slot = workers[workerIdx]
        while (cursor < indices.length && !isCancelled()) {
          const canonicalIdx = indices[cursor++]
          const blob = await renderOneViaWorker(slot, canonicalIdx)
          if (isCancelled()) return
          recordRenderedBlob(canonicalIdx, blob)
        }
      }),
    )
    if (flushAtEnd && !isCancelled()) {
      flushPending()
    }
  }

  const firstSlice = orderedCanonicals.slice(0, priorityBatchLimit)
  const restSlice = orderedCanonicals.slice(priorityBatchLimit)
  if (firstSlice.length > 0) {
    await processSlice(firstSlice, true)
  }
  if (restSlice.length > 0 && !isCancelled()) {
    await processSlice(restSlice, true)
  }

  return orderedCanonicals.length
}

/** Renders a single entry thumbnail (used when switching inferred overlay dimensions). */
export async function renderSingleEntryThumbnailUrl(
  entryBlob: Uint8Array,
  target: EncodeTargetSpec,
): Promise<string> {
  const blob = await renderEntryToPngBlob(entryBlob, target, 240, 'image/webp')
  return URL.createObjectURL(blob)
}
