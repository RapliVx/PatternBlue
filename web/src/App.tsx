import { type UIEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Button,
  ButtonGroup,
  ButtonGroupItem,
  Dialog,
  LoadingIndicator,
  Progress,
  Snackbar,
} from 'material/react'
import { applyScheme, createScheme, tonalSpot } from 'material/theme/2025'
import { EntryGallery, type FilterTab } from './components/EntryGallery'
import { AlertIcon, LayersIcon, MoonIcon, SlidersIcon, SunIcon, UploadIcon } from './components/Icons'
import { rippleRef } from './lib/useRipple'
import { LogoCustomizer, type PreviewTab } from './components/LogoCustomizer'
import { stepScrollAutoHide, type PanelScrollState } from './lib/scrollNav'
import {
  encodeZlibOffThread,
  getEntryTargetSpec,
  parseLogoBinParallel,
  renderSingleEntryThumbnailUrl,
  renderThumbnailsFast,
  warmUpLogoWorkers,
} from './lib/logoWorkerClient'
import {
  COMMON_MTK_RESOLUTIONS,
  MAX_LOGO_PAYLOAD_BYTES,
  MTK_HEADER_MAGIC,
  buildSampleLogoFile,
  bytesPerPixel,
  exportEntriesAsZipBlob,
  makeScreenSpec,
  normalizeHexColor,
  reclassifyParsedLogo,
  renderCustomPreviewStage,
  renderEntryToPngBlob,
  repackLogoBin,
  setEntryOverlayDimension,
  type FitMode,
  type ParsedLogo,
  type PixelFormat,
  type RotationDeg,
} from './lib/mtkLogo'
import { buildUniversalFlashableZip, type AbSlotMode } from './lib/flashableZip'
import {
  deleteDeviceBookmark,
  loadDeviceBookmarks,
  saveDeviceBookmark,
  type DeviceBookmark,
} from './lib/deviceBookmarks'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const SEED_COLOR = '#0F766E'

const BUDGET_PRESETS_MIB = [
  { label: '8 MiB', value: '8' },
  { label: '16 MiB (Standard lk)', value: '16' },
  { label: '32 MiB', value: '32' },
  { label: '64 MiB', value: '64' },
  { label: 'Uncapped', value: 'uncapped' },
] as const

type MobileView = 'gallery' | 'editor'
type OutputPackageFormat = 'bin' | 'zip'

export interface SlotReplacement {
  file: File
  fitMode: FitMode
  bgHex: string
  scalePct: number
  rotateDeg: RotationDeg
  previewUrl: string | null
  zlibBlob: Uint8Array | null
  isEncoding: boolean
  revision: number
}

interface LoadingState {
  active: boolean
  message: string
  done: number
  total: number
}

function triggerDownloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() =>
    window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false,
  )
  const [parsed, setParsed] = useState<ParsedLogo | null>(null)
  const [payloadBudgetBytes, setPayloadBudgetBytes] = useState<number | null>(MAX_LOGO_PAYLOAD_BYTES)
  const [thumbnails, setThumbnails] = useState<Record<number, string>>({})
  const [filterTab, setFilterTab] = useState<FilterTab>('fullscreen')
  const [mobileView, setMobileView] = useState<MobileView>('gallery')
  const [mobileNavHidden, setMobileNavHidden] = useState<boolean>(false)

  const [loading, setLoading] = useState<LoadingState>({ active: false, message: '', done: 0, total: 0 })
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [toastMsg, setToastMsg] = useState<string>('')
  const [draggingLogo, setDraggingLogo] = useState<boolean>(false)

  const [stagedSlots, setStagedSlots] = useState<Record<number, SlotReplacement>>({})
  const [selectedIndices, setSelectedIndices] = useState<number[]>([])
  const [focusedEntryIndex, setFocusedEntryIndex] = useState<number | null>(null)
  const [bulkEditMode, setBulkEditMode] = useState<boolean>(false)
  const [defaultFitMode, setDefaultFitMode] = useState<FitMode>('contain')
  const [defaultScalePct, setDefaultScalePct] = useState<number>(100)
  const [scaleInput, setScaleInput] = useState<number>(100)
  const [defaultRotateDeg, setDefaultRotateDeg] = useState<RotationDeg>(0)
  const [defaultBgHex, setDefaultBgHex] = useState<string>('000000')
  const [bgHexInput, setBgHexInput] = useState<string>('000000')
  const [bgHexError, setBgHexError] = useState<string | null>(null)
  const [previewTab, setPreviewTab] = useState<PreviewTab>('after')
  const [confirmOpen, setConfirmOpen] = useState<boolean>(false)

  const [profileOpen, setProfileOpen] = useState<boolean>(false)
  const [draftWidth, setDraftWidth] = useState<number>(1080)
  const [draftHeight, setDraftHeight] = useState<number>(2436)
  const [draftFormat, setDraftFormat] = useState<PixelFormat>('bgra32')
  const [draftBudgetKey, setDraftBudgetKey] = useState<string>('16')
  const [bookmarkName, setBookmarkName] = useState<string>('')
  const [deviceBookmarks, setDeviceBookmarks] = useState<DeviceBookmark[]>(() => loadDeviceBookmarks())
  const [outputFormat, setOutputFormat] = useState<OutputPackageFormat>('bin')
  const [lastDownloadedFile, setLastDownloadedFile] = useState<string | null>(null)
  const [abSlotMode, setAbSlotMode] = useState<AbSlotMode>('active')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)

  const logoInputRef = useRef<HTMLInputElement>(null)
  const buildButtonRef = useRef<HTMLButtonElement | null>(null)
  const profileButtonRef = useRef<HTMLButtonElement | null>(null)
  const thumbUrlsRef = useRef<string[]>([])
  const stagedUrlsRef = useRef<Set<string>>(new Set())
  const encodeRevisionRef = useRef<number>(0)
  const containerGenerationRef = useRef<number>(0)
  const renderJobIdRef = useRef<number>(0)
  const workspaceGridRef = useRef<HTMLDivElement | null>(null)
  const panelScrollMapRef = useRef<WeakMap<HTMLElement, PanelScrollState>>(new WeakMap())
  const mobileNavHiddenRef = useRef<boolean>(false)

  const setNavHidden = useCallback((hidden: boolean) => {
    if (mobileNavHiddenRef.current === hidden) return
    mobileNavHiddenRef.current = hidden
    setMobileNavHidden(hidden)
  }, [])

  const resetScrollAnchors = useCallback(() => {
    const nextMap = new WeakMap<HTMLElement, PanelScrollState>()
    const targets: Array<HTMLElement | null> = [
      document.scrollingElement as HTMLElement | null,
      ...(workspaceGridRef.current
        ? Array.from(workspaceGridRef.current.querySelectorAll<HTMLElement>('.panel-scroll-body'))
        : []),
    ]
    for (const el of targets) {
      if (!el) continue
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
      const top = Math.max(0, Math.min(el.scrollTop, maxScroll))
      nextMap.set(el, { lastTop: top, anchorTop: top, direction: null })
    }
    panelScrollMapRef.current = nextMap
  }, [])

  const syncScrollContainerHide = useCallback(
    (target: HTMLElement | null) => {
      if (!target || !window.matchMedia('(max-width: 639px)').matches) return
      const maxScroll = Math.max(0, target.scrollHeight - target.clientHeight)
      let state = panelScrollMapRef.current.get(target)
      if (!state) {
        state = { lastTop: 0, anchorTop: 0, direction: null }
        panelScrollMapRef.current.set(target, state)
      }

      const nextHidden = stepScrollAutoHide(
        state,
        target.scrollTop,
        maxScroll,
        mobileNavHiddenRef.current,
      )
      setNavHidden(nextHidden)
    },
    [setNavHidden],
  )

  useEffect(() => {
    resetScrollAnchors()
    setNavHidden(false)
  }, [mobileView, filterTab, previewTab, parsed, resetScrollAnchors, setNavHidden])

  useEffect(() => {
    let wasMobile = window.matchMedia('(max-width: 639px)').matches
    const handleResize = () => {
      const isMobile = window.matchMedia('(max-width: 639px)').matches
      if (!isMobile || isMobile !== wasMobile) {
        wasMobile = isMobile
        resetScrollAnchors()
        setNavHidden(false)
      }
    }
    const handleWindowScroll = () => {
      syncScrollContainerHide(document.scrollingElement as HTMLElement | null)
    }
    window.addEventListener('resize', handleResize, { passive: true })
    window.addEventListener('scroll', handleWindowScroll, { passive: true })
    return () => {
      window.removeEventListener('resize', handleResize)
      window.removeEventListener('scroll', handleWindowScroll)
    }
  }, [resetScrollAnchors, setNavHidden, syncScrollContainerHide])

  useEffect(() => {
    if (!parsed || typeof ResizeObserver === 'undefined') return
    const grid = workspaceGridRef.current
    if (!grid) return
    const scrollBodies = Array.from(grid.querySelectorAll<HTMLElement>('.panel-scroll-body'))
    if (scrollBodies.length === 0) return

    const observer = new ResizeObserver(() => {
      if (!window.matchMedia('(max-width: 639px)').matches) return
      const visibleBody = scrollBodies.find((el) => !el.closest('.mobile-hidden'))
      if (!visibleBody) return
      if (visibleBody.scrollHeight - visibleBody.clientHeight <= 64) {
        resetScrollAnchors()
        setNavHidden(false)
      }
    })
    for (const body of scrollBodies) {
      observer.observe(body)
    }
    return () => observer.disconnect()
  }, [parsed, mobileView, filterTab, previewTab, resetScrollAnchors, setNavHidden])

  const handleWorkspaceScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null
      if (!target || !target.classList.contains('panel-scroll-body')) return
      syncScrollContainerHide(target)
    },
    [syncScrollContainerHide],
  )

  const appendLog = useCallback(
    (
      action: string,
      message: string,
      details?: Record<string, unknown>,
      tableRows?: Array<Record<string, unknown>>,
    ) => {
      const now = new Date()
      const time = `${now.toTimeString().slice(0, 8)}.${String(now.getMilliseconds()).padStart(3, '0')}`
      const header = `[mtk-logo] [${time}] [${action}] ${message}`

      if (action === 'ERROR' || action === 'RELOAD_GUARD') {
        console.warn(header, details ?? {})
        return
      }

      if (details || (tableRows && tableRows.length > 0)) {
        console.groupCollapsed(header)
        if (details) console.info('Details:', details)
        if (tableRows && tableRows.length > 0) console.table(tableRows)
        console.groupEnd()
      } else {
        console.info(header)
      }
    },
    [],
  )

  useEffect(() => {
    const timer = window.setTimeout(() => {
      warmUpLogoWorkers()
    }, 60)
    const handleBeforeInstall = (event: Event) => {
      event.preventDefault()
      setInstallPrompt(event as BeforeInstallPromptEvent)
    }
    const handleAppInstalled = () => {
      setInstallPrompt(null)
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstall)
    window.addEventListener('appinstalled', handleAppInstalled)
    appendLog('INIT', 'PatternBlue ready (Universal MediaTek / Transsion)', {
      supportedContainers: 'MTK 0x58881688 header & raw bmp_to_raw',
      supportedPixelFormats: ['BGRA32', 'RGB565'],
      initialTheme: darkMode ? 'dark' : 'light',
      viewport: `${window.innerWidth}x${window.innerHeight}`,
    })
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall)
      window.removeEventListener('appinstalled', handleAppInstalled)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const resolvedFocusedIndex = useMemo(() => {
    if (!parsed) return null
    if (focusedEntryIndex !== null && selectedIndices.includes(focusedEntryIndex)) {
      return focusedEntryIndex
    }
    if (selectedIndices.length > 0) return selectedIndices[0]
    return parsed.bootTargets[0] ?? parsed.meta.find((m) => m.isFullscreen)?.index ?? null
  }, [focusedEntryIndex, parsed, selectedIndices])

  const activeSlot = resolvedFocusedIndex !== null ? stagedSlots[resolvedFocusedIndex] : undefined
  const activeFitMode = activeSlot?.fitMode ?? defaultFitMode
  const activeRotateDeg = activeSlot?.rotateDeg ?? defaultRotateDeg

  const stagedCount = Object.keys(stagedSlots).length
  const stagedSlotIndices = useMemo(
    () =>
      Object.keys(stagedSlots)
        .map(Number)
        .sort((a, b) => a - b),
    [stagedSlots],
  )
  const carouselIndices = useMemo(() => {
    const set = new Set<number>(selectedIndices)
    for (const idx of stagedSlotIndices) set.add(idx)
    if (resolvedFocusedIndex !== null) set.add(resolvedFocusedIndex)
    return Array.from(set).sort((a, b) => a - b)
  }, [resolvedFocusedIndex, selectedIndices, stagedSlotIndices])

  useEffect(() => {
    const nextBg = activeSlot?.bgHex ?? defaultBgHex
    setBgHexInput(nextBg)
    setBgHexError(null)
  }, [resolvedFocusedIndex, activeSlot?.bgHex, defaultBgHex])

  useEffect(() => {
    setScaleInput(activeSlot?.scalePct ?? defaultScalePct)
  }, [resolvedFocusedIndex, activeSlot?.scalePct, defaultScalePct])

  // Revoke only preview URLs that are no longer referenced by any staged slot
  useEffect(() => {
    const inUse = new Set<string>()
    for (const slot of Object.values(stagedSlots)) {
      if (slot.previewUrl) inUse.add(slot.previewUrl)
    }
    for (const url of Array.from(stagedUrlsRef.current)) {
      if (!inUse.has(url)) {
        URL.revokeObjectURL(url)
        stagedUrlsRef.current.delete(url)
      }
    }
  }, [stagedSlots])

  useEffect(() => {
    if (!parsed) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      appendLog('RELOAD_GUARD', `Reload/close guard triggered while ${parsed.fileName} is loaded`, {
        fileName: parsed.fileName,
        focusedEntryIndex: resolvedFocusedIndex,
        stagedCount,
      })
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [appendLog, parsed, resolvedFocusedIndex, stagedCount])

  useEffect(() => {
    const scheme = createScheme(SEED_COLOR, {
      mode: darkMode ? 'dark' : 'light',
      variant: tonalSpot,
      contrast: 0,
    })
    applyScheme(scheme, document.documentElement)
    document.documentElement.style.colorScheme = darkMode ? 'dark' : 'light'
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', darkMode ? '#1b2221' : '#e2eae7')
  }, [darkMode])

  useEffect(() => {
    return () => {
      renderJobIdRef.current += 1
      thumbUrlsRef.current.forEach((u) => URL.revokeObjectURL(u))
      stagedUrlsRef.current.forEach((u) => URL.revokeObjectURL(u))
      stagedUrlsRef.current.clear()
    }
  }, [])

  const revokeThumbnails = useCallback(() => {
    renderJobIdRef.current += 1
    thumbUrlsRef.current.forEach((u) => URL.revokeObjectURL(u))
    thumbUrlsRef.current = []
    setThumbnails({})
  }, [])

  const renderThumbnailsForParsed = useCallback(
    async (logoData: ParsedLogo, priorityIndices: number[] = []) => {
      const jobId = ++renderJobIdRef.current
      const thumbStart = performance.now()
      const renderedCount = await renderThumbnailsFast(
        logoData,
        priorityIndices.length > 0
          ? priorityIndices
          : [...logoData.bootTargets, ...logoData.keyIndices],
        () => renderJobIdRef.current !== jobId,
        (updates, createdUrls) => {
          if (renderJobIdRef.current !== jobId) {
            createdUrls.forEach((u) => URL.revokeObjectURL(u))
            return
          }
          thumbUrlsRef.current.push(...createdUrls)
          setThumbnails((prev) => ({ ...prev, ...updates }))
        },
      )
      if (renderJobIdRef.current === jobId) {
        appendLog(
          'THUMBS_READY',
          `Rendered ${renderedCount} unique thumbnails (${logoData.screen.width}x${logoData.screen.height})`,
          {
            uniqueRendered: renderedCount,
            fullscreenEntries: logoData.meta.filter((m) => m.isFullscreen).length,
            screen: `${logoData.screen.width}x${logoData.screen.height}`,
            pixelFormat: logoData.screen.pixelFormat,
            renderTimeMs: Math.round(performance.now() - thumbStart),
          },
        )
      }
    },
    [appendLog],
  )

  const pickInitialTargets = useCallback((logoData: ParsedLogo): number[] => {
    const primary =
      logoData.bootTargets[0] ??
      logoData.meta.find((m) => m.isFullscreen)?.index ??
      logoData.meta.find((m) => Boolean(getEntryTargetSpec(m, logoData.screen)))?.index
    return primary !== undefined ? [primary] : []
  }, [])

  const loadLogoFile = useCallback(
    async (file: File) => {
      const t0 = performance.now()
      let finished = false
      let loaderShown = false
      setErrorMsg(null)
      const loaderDelayTimer = window.setTimeout(() => {
        if (!finished) {
          loaderShown = true
          setLoading({ active: true, message: `Reading ${file.name}...`, done: 0, total: 1 })
        }
      }, 90)
      appendLog('LOAD_START', `Opening ${file.name}`, {
        fileName: file.name,
        fileSizeBytes: file.size,
        lastModified: new Date(file.lastModified).toISOString(),
      })

      try {
        const buf = await file.arrayBuffer()
        const result = await parseLogoBinParallel(buf, file.name, (done, total) => {
          if (!loaderShown) return
          setLoading({
            active: true,
            message: `Decoding entry ${done} of ${total}...`,
            done,
            total,
          })
        })
        finished = true
        window.clearTimeout(loaderDelayTimer)

        const parseMs = Math.round(performance.now() - t0)
        containerGenerationRef.current += 1
        revokeThumbnails()
        setParsed(result)
        setPayloadBudgetBytes(result.defaultPayloadBudgetBytes)

        const fsEntries = result.meta.filter((m) => m.isFullscreen)
        const initialTargets = pickInitialTargets(result)
        const initialFocus = initialTargets[0] ?? null
        setSelectedIndices(initialTargets)
        setFocusedEntryIndex(initialFocus)
        setBulkEditMode(false)
        setStagedSlots({})
        setPreviewTab('before')
        setFilterTab(fsEntries.length > 0 ? 'fullscreen' : 'all')

        if (loaderShown) {
          setLoading({ active: false, message: '', done: 0, total: 0 })
        }
        setToastMsg(
          `Loaded ${file.name} (${result.meta.length} entries · ${result.screen.width}×${result.screen.height} ${result.screen.pixelFormat.toUpperCase()}).`,
        )

        appendLog(
          'LOAD_DONE',
          `Loaded ${file.name}: ${result.meta.length} entries (${fsEntries.length} fullscreen @ ${result.screen.width}x${result.screen.height} ${result.screen.pixelFormat}), dsize=${result.dsize.toLocaleString()} B in ${parseMs} ms`,
          {
            fileName: result.fileName,
            fileSizeBytes: result.fileSizeBytes,
            containerType: result.hasMtkHeader ? `MTK 0x${MTK_HEADER_MAGIC.toString(16)} (${result.partName})` : 'raw bmp_to_raw',
            detectedScreen: `${result.screen.width}x${result.screen.height}`,
            pixelFormat: result.screen.pixelFormat,
            detectionSource: result.screen.source,
            dsizeBytes: result.dsize,
            payloadTableTotalSz: result.totalSz,
            budgetBytes: result.defaultPayloadBudgetBytes,
            totalEntries: result.meta.length,
            fullscreenEntries: fsEntries.length,
            bootTargets: result.bootTargets,
            lastFullscreenIndex: result.lastFullscreenIndex,
            defaultFocusedIndex: initialFocus,
            parseTimeMs: parseMs,
          },
          result.meta.map((m) => ({
            index: m.index,
            offset: `0x${m.offset.toString(16).padStart(6, '0')}`,
            zsizeBytes: m.zsize,
            rawSizeBytes: m.rawSize,
            type: m.isFullscreen ? `${result.screen.width}x${result.screen.height}` : 'overlay',
            label: m.label,
          })),
        )

        void renderThumbnailsForParsed(result, [...initialTargets, ...result.keyIndices])
      } catch (err) {
        finished = true
        window.clearTimeout(loaderDelayTimer)
        const msg = err instanceof Error ? err.message : 'Failed to read logo container file.'
        setLoading({ active: false, message: '', done: 0, total: 0 })
        setErrorMsg(msg)
        appendLog('ERROR', `Failed to load ${file.name}: ${msg}`, {
          fileName: file.name,
          fileSizeBytes: file.size,
          elapsedMs: Math.round(performance.now() - t0),
        })
      }
    },
    [appendLog, pickInitialTargets, renderThumbnailsForParsed, revokeThumbnails],
  )

  const parsedRef = useRef<ParsedLogo | null>(null)
  parsedRef.current = parsed
  const stagedSlotsRef = useRef(stagedSlots)
  stagedSlotsRef.current = stagedSlots

  const stageEncodeGroup = useCallback(
    async (
      targetIndices: number[],
      file: File,
      fitMode: FitMode,
      bgHex: string,
      scalePct = 100,
      rotateDeg: RotationDeg = 0,
      parsedOverride?: ParsedLogo,
    ) => {
      const targetParsed = parsedOverride ?? parsedRef.current
      if (!targetParsed || targetIndices.length === 0) return

      try {
        normalizeHexColor(bgHex)
        setBgHexError(null)
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Invalid hex color format.'
        setBgHexError(msg)
        appendLog('ERROR', `Invalid hex input: "${bgHex}"`, { rawInput: bgHex, error: msg })
        return
      }

      const uniqueTargets = Array.from(new Set(targetIndices)).sort((a, b) => a - b)
      const byTargetSpec = new Map<
        string,
        { spec: ReturnType<typeof getEntryTargetSpec>; indices: number[] }
      >()
      for (const idx of uniqueTargets) {
        const meta = targetParsed.meta[idx]
        if (!meta) continue
        const spec = getEntryTargetSpec(meta, targetParsed.screen)
        if (!spec) continue
        const key = `${spec.width}x${spec.height}:${spec.pixelFormat}`
        const existing = byTargetSpec.get(key)
        if (existing) {
          existing.indices.push(idx)
        } else {
          byTargetSpec.set(key, { spec, indices: [idx] })
        }
      }
      if (byTargetSpec.size === 0) return

      const generation = containerGenerationRef.current
      const subJobs = Array.from(byTargetSpec.values()).map((group) => ({
        spec: group.spec!,
        indices: group.indices,
        rev: ++encodeRevisionRef.current,
      }))

      setStagedSlots((prev) => {
        const next = { ...prev }
        for (const job of subJobs) {
          for (const idx of job.indices) {
            next[idx] = {
              file,
              fitMode,
              bgHex,
              scalePct,
              rotateDeg,
              previewUrl: prev[idx]?.previewUrl ?? null,
              zlibBlob: null,
              isEncoding: true,
              revision: job.rev,
            }
          }
        }
        return next
      })

      await Promise.all(
        subJobs.map(async (job) => {
          const t0 = performance.now()
          try {
            const staged = await renderCustomPreviewStage(
              file,
              job.spec,
              fitMode,
              bgHex,
              scalePct,
              rotateDeg,
            )
            if (containerGenerationRef.current !== generation) return

            const nextUrl = URL.createObjectURL(staged.previewBlob)
            stagedUrlsRef.current.add(nextUrl)
            let urlUsed = false

            setStagedSlots((prev) => {
              let changed = false
              const next = { ...prev }
              for (const idx of job.indices) {
                const cur = prev[idx]
                if (cur && cur.revision === job.rev) {
                  next[idx] = { ...cur, previewUrl: nextUrl }
                  urlUsed = true
                  changed = true
                }
              }
              if (!urlUsed) {
                URL.revokeObjectURL(nextUrl)
                stagedUrlsRef.current.delete(nextUrl)
              }
              return changed ? next : prev
            })
            if (urlUsed) {
              setPreviewTab('after')
            }

            const zlibBlob = await encodeZlibOffThread(staged.rgba, job.spec)
            if (containerGenerationRef.current !== generation) return

            let applied = false
            setStagedSlots((prev) => {
              let changed = false
              const next = { ...prev }
              for (const idx of job.indices) {
                const cur = prev[idx]
                if (cur && cur.revision === job.rev) {
                  next[idx] = { ...cur, zlibBlob, isEncoding: false }
                  changed = true
                  applied = true
                }
              }
              return changed ? next : prev
            })

            if (!applied) return

            const newSize = zlibBlob.length
            const expectedRaw = job.spec.width * job.spec.height * bytesPerPixel(job.spec.pixelFormat)
            appendLog(
              'IMAGE',
              `Encode ${file.name} (${staged.sourceWidth}x${staged.sourceHeight}) -> ${job.spec.width}x${job.spec.height} ${job.spec.pixelFormat.toUpperCase()} scale=${scalePct}% rot=${rotateDeg}deg zlib ${newSize.toLocaleString()} B for [${job.indices.map((i) => `#${String(i).padStart(2, '0')}`).join(', ')}]`,
              {
                fileName: file.name,
                fileSizeBytes: file.size,
                targetDimensions: `${job.spec.width}x${job.spec.height}`,
                pixelFormat: job.spec.pixelFormat,
                fitMode,
                scalePct,
                rotateDeg,
                backgroundHex: staged.normalizedHex,
                rawBytes: expectedRaw,
                compressedZlibBytes: newSize,
                targetIndices: job.indices,
                encodeTimeMs: Math.round(performance.now() - t0),
              },
            )
          } catch (err) {
            if (containerGenerationRef.current !== generation) return
            const msg = err instanceof Error ? err.message : 'Failed to process replacement image.'
            setStagedSlots((prev) => {
              let changed = false
              const next = { ...prev }
              for (const idx of job.indices) {
                const cur = prev[idx]
                if (cur && cur.revision === job.rev) {
                  next[idx] = { ...cur, isEncoding: false }
                  changed = true
                }
              }
              return changed ? next : prev
            })
            setErrorMsg(msg)
            appendLog('ERROR', `Failed to encode ${file.name}: ${msg}`, {
              fileName: file.name,
              fitMode,
              scalePct,
              rotateDeg,
              bgHex,
              targetIndices: job.indices,
            })
          }
        }),
      )
    },
    [appendLog],
  )

  const stagedReadyEntries = useMemo(() => {
    return Object.entries(stagedSlots)
      .map(([k, slot]) => ({ index: Number(k), slot }))
      .filter((item): item is { index: number; slot: SlotReplacement & { zlibBlob: Uint8Array } } =>
        Boolean(item.slot.zlibBlob),
      )
      .sort((a, b) => a.index - b.index)
  }, [stagedSlots])

  const anyEncoding = useMemo(
    () => Object.values(stagedSlots).some((slot) => slot.isEncoding),
    [stagedSlots],
  )

  const estimatedTotalBytes = useMemo(() => {
    if (!parsed) return 0
    if (stagedReadyEntries.length === 0) return parsed.totalSz
    let delta = 0
    for (const { index, slot } of stagedReadyEntries) {
      const oldZ = parsed.entries[index]?.length ?? 0
      delta += slot.zlibBlob.length - oldZ
    }
    return parsed.totalSz + delta
  }, [parsed, stagedReadyEntries])

  const outFileName = useMemo(() => {
    if (!parsed) return 'logo_custom.bin'
    const dot = parsed.fileName.lastIndexOf('.')
    if (dot <= 0) return `${parsed.fileName}_custom.bin`
    return `${parsed.fileName.slice(0, dot)}_custom${parsed.fileName.slice(dot)}`
  }, [parsed])

  const handleFilterChange = useCallback(
    (nextTab: FilterTab) => {
      setFilterTab(nextTab)
      appendLog('FILTER', `Changed gallery filter to ${nextTab}`, { filterTab: nextTab })
    },
    [appendLog],
  )

  const handlePickCustomImage = useCallback(
    (file: File) => {
      if (!parsed) return
      const validTargets = selectedIndices.filter((idx) => {
        const meta = parsed.meta[idx]
        return Boolean(meta && getEntryTargetSpec(meta, parsed.screen))
      })
      const targets =
        validTargets.length > 0 ? validTargets : resolvedFocusedIndex !== null ? [resolvedFocusedIndex] : []
      if (targets.length === 0) return
      const fitToUse = activeSlot?.fitMode ?? defaultFitMode
      const bgToUse = activeSlot?.bgHex ?? defaultBgHex
      const scaleToUse = activeSlot?.scalePct ?? defaultScalePct
      const rotateToUse = activeSlot?.rotateDeg ?? defaultRotateDeg
      appendLog('IMAGE', `Selected replacement image: ${file.name} (${file.size.toLocaleString()} B)`, {
        targetIndices: targets,
        bulkEditMode,
        fitMode: fitToUse,
        scalePct: scaleToUse,
        rotateDeg: rotateToUse,
        bgHex: bgToUse,
      })
      void stageEncodeGroup(targets, file, fitToUse, bgToUse, scaleToUse, rotateToUse)
    },
    [
      activeSlot?.bgHex,
      activeSlot?.fitMode,
      activeSlot?.rotateDeg,
      activeSlot?.scalePct,
      appendLog,
      bulkEditMode,
      defaultBgHex,
      defaultFitMode,
      defaultRotateDeg,
      defaultScalePct,
      parsed,
      resolvedFocusedIndex,
      selectedIndices,
      stageEncodeGroup,
    ],
  )

  const reencodeSelectedStaged = useCallback(
    (patch: {
      fitMode?: FitMode
      bgHex?: string
      scalePct?: number
      rotateDeg?: RotationDeg
    }) => {
      const targetIds =
        selectedIndices.length > 0
          ? selectedIndices
          : resolvedFocusedIndex !== null
            ? [resolvedFocusedIndex]
            : []
      const grouped = new Map<
        string,
        {
          indices: number[]
          file: File
          fitMode: FitMode
          bgHex: string
          scalePct: number
          rotateDeg: RotationDeg
        }
      >()
      for (const idx of targetIds) {
        const cur = stagedSlotsRef.current[idx]
        if (!cur) continue
        const nextFit = patch.fitMode ?? cur.fitMode
        const nextBg = patch.bgHex ?? cur.bgHex
        const nextScale = patch.scalePct ?? cur.scalePct
        const nextRotate = patch.rotateDeg ?? cur.rotateDeg
        let matchedKey: string | undefined
        for (const [k, grp] of grouped) {
          if (
            grp.file === cur.file &&
            grp.fitMode === nextFit &&
            grp.bgHex === nextBg &&
            grp.scalePct === nextScale &&
            grp.rotateDeg === nextRotate
          ) {
            matchedKey = k
            break
          }
        }
        if (matchedKey) {
          grouped.get(matchedKey)!.indices.push(idx)
        } else {
          grouped.set(`g:${grouped.size}`, {
            indices: [idx],
            file: cur.file,
            fitMode: nextFit,
            bgHex: nextBg,
            scalePct: nextScale,
            rotateDeg: nextRotate,
          })
        }
      }
      for (const grp of grouped.values()) {
        void stageEncodeGroup(
          grp.indices,
          grp.file,
          grp.fitMode,
          grp.bgHex,
          grp.scalePct,
          grp.rotateDeg,
        )
      }
    },
    [resolvedFocusedIndex, selectedIndices, stageEncodeGroup],
  )

  const handleFitChange = useCallback(
    (nextFit: FitMode) => {
      setDefaultFitMode(nextFit)
      appendLog('FIT', `Changed aspect fit mode to ${nextFit}`)
      reencodeSelectedStaged({ fitMode: nextFit })
    },
    [appendLog, reencodeSelectedStaged],
  )

  const handleScaleCommit = useCallback(
    (nextScale: number) => {
      const clamped = Math.max(25, Math.min(150, Math.round(nextScale)))
      setScaleInput(clamped)
      setDefaultScalePct(clamped)
      appendLog('SCALE', `Changed scale percentage to ${clamped}%`)
      reencodeSelectedStaged({ scalePct: clamped })
    },
    [appendLog, reencodeSelectedStaged],
  )

  const handleRotateChange = useCallback(
    (nextDeg: RotationDeg) => {
      setDefaultRotateDeg(nextDeg)
      appendLog('ROTATE', `Changed image rotation to ${nextDeg}deg`)
      reencodeSelectedStaged({ rotateDeg: nextDeg })
    },
    [appendLog, reencodeSelectedStaged],
  )

  const handleOverlayDimensionChange = useCallback(
    (entryIndex: number, width: number, height: number) => {
      if (!parsed) return
      const nextParsed = setEntryOverlayDimension(parsed, entryIndex, width, height)
      setParsed(nextParsed)
      const targetSpec = { width, height, pixelFormat: nextParsed.screen.pixelFormat }
      void renderSingleEntryThumbnailUrl(nextParsed.entries[entryIndex], targetSpec)
        .then((url) => {
          thumbUrlsRef.current.push(url)
          setThumbnails((prev) => ({ ...prev, [entryIndex]: url }))
        })
        .catch(() => {})

      const existing = stagedSlotsRef.current[entryIndex]
      if (existing) {
        void stageEncodeGroup(
          [entryIndex],
          existing.file,
          existing.fitMode,
          existing.bgHex,
          existing.scalePct,
          existing.rotateDeg,
          nextParsed,
        )
      }
      setToastMsg(`Overlay #${String(entryIndex).padStart(2, '0')} set to ${width}×${height} px.`)
    },
    [parsed, stageEncodeGroup],
  )

  const handleBgHexChange = useCallback(
    (nextHex: string) => {
      setBgHexInput(nextHex)
      if (!/^#?[0-9a-fA-F]{6}$/.test(nextHex.trim())) {
        try {
          normalizeHexColor(nextHex)
        } catch (err) {
          setBgHexError(err instanceof Error ? err.message : 'Invalid hex color format.')
        }
        return
      }
      setBgHexError(null)
      setDefaultBgHex(nextHex)
      appendLog('COLOR', `Changed canvas background to #${nextHex.trim().replace(/^#/, '').toUpperCase()}`)
      reencodeSelectedStaged({ bgHex: nextHex })
    },
    [appendLog, reencodeSelectedStaged],
  )

  const handleRevertSlots = useCallback(
    (indices: number[]) => {
      if (indices.length === 0) return
      setStagedSlots((prev) => {
        let changed = false
        const next = { ...prev }
        for (const idx of indices) {
          if (idx in next) {
            delete next[idx]
            changed = true
          }
        }
        return changed ? next : prev
      })
      const label = indices.map((i) => `#${String(i).padStart(2, '0')}`).join(', ')
      setToastMsg(`Reverted ${label} to original container frame.`)
      appendLog('REVERT', `Reverted staged slots: ${label}`, { indices })
    },
    [appendLog],
  )

  const handleRevertAll = useCallback(() => {
    setStagedSlots({})
    setToastMsg('Reverted all staged screens to original frames.')
    appendLog('REVERT', 'Reverted all staged slots')
  }, [appendLog])

  const handleToggleBulkEdit = useCallback(
    (enabled: boolean) => {
      setBulkEditMode(enabled)
      if (!enabled) {
        setSelectedIndices((prev) => {
          if (prev.length <= 1) return prev
          const keep =
            resolvedFocusedIndex !== null && prev.includes(resolvedFocusedIndex)
              ? resolvedFocusedIndex
              : prev[0]
          return keep !== undefined ? [keep] : []
        })
      }
      appendLog('MODE', `Bulk Edit mode ${enabled ? 'enabled' : 'disabled'}`)
    },
    [appendLog, resolvedFocusedIndex],
  )

  const handleSelectAllFullscreen = useCallback(() => {
    if (!parsed) return
    const allFs = parsed.meta.filter((m) => m.isFullscreen).map((m) => m.index)
    if (allFs.length === 0) return
    setBulkEditMode(true)
    setSelectedIndices(allFs)
    setFocusedEntryIndex(allFs[0])
    setToastMsg(`Selected all ${allFs.length} fullscreen screens for bulk editing.`)
    appendLog('SELECT', `Selected all fullscreen screens (${allFs.length})`, { indices: allFs })
  }, [appendLog, parsed])

  const handlePreviewTabChange = useCallback(
    (nextTab: PreviewTab) => {
      setPreviewTab(nextTab)
      appendLog('PREVIEW', `Changed preview mode to ${nextTab}`)
    },
    [appendLog],
  )

  const handleOpenBuildConfirm = useCallback(() => {
    setCopiedKey(null)
    setLastDownloadedFile(null)
    appendLog('DIALOG', `Opening build dialog for ${outFileName}`, {
      outputFileName: outFileName,
      stagedIndices: stagedReadyEntries.map((item) => item.index),
      estimatedTotalBytes,
    })
    setConfirmOpen(true)
  }, [appendLog, estimatedTotalBytes, outFileName, stagedReadyEntries])

  const handleSelectCard = useCallback(
    (index: number) => {
      const meta = parsed?.meta[index]
      if (bulkEditMode) {
        setSelectedIndices((prev) => {
          const added = !prev.includes(index)
          const next = added
            ? [...prev, index].sort((a, b) => a - b)
            : prev.filter((item) => item !== index)
          if (added) {
            setFocusedEntryIndex(index)
          }
          appendLog('SELECT', `${added ? 'Added' : 'Removed'} #${String(index).padStart(2, '0')} in Bulk Edit`, {
            toggledIndex: index,
            selectedIndices: next,
          })
          return next
        })
        return
      }
      setSelectedIndices([index])
      setFocusedEntryIndex(index)
      appendLog('FOCUS', `Focused screen #${String(index).padStart(2, '0')} (${meta?.label ?? ''})`, {
        focusedIndex: index,
      })
    },
    [appendLog, bulkEditMode, parsed],
  )

  const handleSelectPreset = useCallback(
    (preset: 'boot' | 'final') => {
      if (!parsed) return
      if (preset === 'final') {
        const next = parsed.lastFullscreenIndex !== null ? [parsed.lastFullscreenIndex] : []
        setBulkEditMode(false)
        setSelectedIndices(next)
        setFocusedEntryIndex(next[0] ?? null)
        appendLog('SELECT', `Applied Final Frame preset: ${next.join(', ')}`, { preset, selectedIndices: next })
        return
      }
      const next = parsed.bootTargets.length > 0 ? parsed.bootTargets : pickInitialTargets(parsed)
      setBulkEditMode(next.length > 1)
      setSelectedIndices(next)
      setFocusedEntryIndex(next[0] ?? null)
      appendLog('SELECT', `Applied Boot Logo preset: ${next.map((i) => `#${String(i).padStart(2, '0')}`).join(', ')}`, {
        preset,
        selectedIndices: next,
      })
    },
    [appendLog, parsed, pickInitialTargets],
  )

  const handleDownloadSinglePng = useCallback(
    async (index: number) => {
      if (!parsed) return
      const meta = parsed.meta[index]
      const target = meta ? getEntryTargetSpec(meta, parsed.screen) : null
      if (!target) return
      const t0 = performance.now()
      try {
        const blob = await renderEntryToPngBlob(parsed.entries[index], target, target.width)
        const file = `idx_${String(index).padStart(2, '0')}.png`
        triggerDownloadBlob(blob, file)
        setToastMsg(`Downloading ${file}`)
        appendLog('EXPORT', `Exported single PNG: ${file}`, {
          index,
          label: meta?.label ?? '',
          fileName: file,
          pngBytes: blob.size,
          sourceZlibBytes: parsed.entries[index]?.length ?? 0,
          renderTimeMs: Math.round(performance.now() - t0),
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to export PNG.'
        setErrorMsg(msg)
        appendLog('ERROR', `PNG export failed for #${index}: ${msg}`, { index })
      }
    },
    [appendLog, parsed],
  )

  const handleExportZip = useCallback(async () => {
    if (!parsed) return
    const decodableIndices = parsed.meta
      .filter((m) => Boolean(getEntryTargetSpec(m, parsed.screen)))
      .map((m) => m.index)
    if (decodableIndices.length === 0) return
    const t0 = performance.now()
    try {
      const zipBlob = await exportEntriesAsZipBlob(parsed, decodableIndices)
      triggerDownloadBlob(zipBlob, 'extracted_logos.zip')
      setToastMsg(`Downloading ${decodableIndices.length} PNGs in extracted_logos.zip`)
      appendLog('EXPORT', `Exported ZIP archive (${decodableIndices.length} PNGs)`, {
        indices: decodableIndices,
        fileName: 'extracted_logos.zip',
        zipBytes: zipBlob.size,
        elapsedMs: Math.round(performance.now() - t0),
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create ZIP archive.'
      setErrorMsg(msg)
      appendLog('ERROR', `ZIP export failed: ${msg}`, { indices: decodableIndices })
    }
  }, [appendLog, parsed])

  const outZipName = useMemo(() => {
    const stem = outFileName.replace(/\.[^.]+$/, '') || 'logo_custom'
    return `${stem}_flashable.zip`
  }, [outFileName])

  const activeDownloadFileName = outputFormat === 'zip' ? outZipName : outFileName

  const handleBuildAndDownload = () => {
    if (!parsed || stagedReadyEntries.length === 0) return
    const t0 = performance.now()
    try {
      const replacements = new Map<number, Uint8Array>()
      const deltaRows = stagedReadyEntries.map(({ index: idx, slot }) => {
        replacements.set(idx, slot.zlibBlob)
        const oldZ = parsed.entries[idx]?.length ?? 0
        return {
          index: idx,
          label: parsed.meta[idx]?.label ?? '',
          sourceImage: slot.file.name,
          oldOffsetHex: `0x${(parsed.meta[idx]?.offset ?? 0).toString(16).padStart(6, '0')}`,
          oldZlibBytes: oldZ,
          newZlibBytes: slot.zlibBlob.length,
          deltaBytes: slot.zlibBlob.length - oldZ,
        }
      })

      const { bytes, totalSz } = repackLogoBin(parsed, replacements, payloadBudgetBytes)
      const screenLabel = `${parsed.screen.width}x${parsed.screen.height} ${parsed.screen.pixelFormat.toUpperCase()}`
      const targetName = outputFormat === 'zip' ? outZipName : outFileName
      const blob =
        outputFormat === 'zip'
          ? buildUniversalFlashableZip(bytes, {
              sourceFileName: outFileName,
              screenLabel,
              hasMtkHeader: parsed.hasMtkHeader,
              slotMode: abSlotMode,
            })
          : new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' })

      triggerDownloadBlob(blob, targetName)
      setCopiedKey(null)
      setLastDownloadedFile(targetName)
      setToastMsg(`Downloading ${targetName} (${totalSz.toLocaleString()} B payload).`)
      appendLog(
        'REPACK',
        `Repacked & downloaded ${targetName} (${bytes.length.toLocaleString()} B, dsize=${totalSz.toLocaleString()} B, format=${outputFormat})`,
        {
          outputFileName: targetName,
          outputFormat,
          slotMode: outputFormat === 'zip' ? abSlotMode : undefined,
          outputTotalBytes: bytes.length,
          originalDsizeBytes: parsed.totalSz,
          newDsizeBytes: totalSz,
          totalDeltaBytes: totalSz - parsed.totalSz,
          payloadBudgetBytes,
          screen: `${parsed.screen.width}x${parsed.screen.height}`,
          pixelFormat: parsed.screen.pixelFormat,
          modifiedEntriesCount: stagedReadyEntries.length,
          repackTimeMs: Math.round(performance.now() - t0),
        },
        deltaRows,
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to build logo container.'
      setConfirmOpen(false)
      setLastDownloadedFile(null)
      setErrorMsg(msg)
      appendLog('ERROR', `Repack failed: ${msg}`, {
        stagedIndices: stagedReadyEntries.map((s) => s.index),
      })
      buildButtonRef.current?.focus()
    }
  }

  const handleOpenProfileModal = useCallback(() => {
    if (!parsed) return
    setDraftWidth(parsed.screen.width)
    setDraftHeight(parsed.screen.height)
    setDraftFormat(parsed.screen.pixelFormat)
    setDraftBudgetKey(
      payloadBudgetBytes === null ? 'uncapped' : String(Math.round(payloadBudgetBytes / (1024 * 1024))),
    )
    setProfileOpen(true)
  }, [parsed, payloadBudgetBytes])

  const handleApplyProfile = () => {
    if (!parsed) return
    const safeW = Math.max(120, Math.min(4096, Math.round(Number(draftWidth) || parsed.screen.width)))
    const safeH = Math.max(120, Math.min(4096, Math.round(Number(draftHeight) || parsed.screen.height)))
    const nextScreen = makeScreenSpec(safeW, safeH, draftFormat, 'custom')
    const nextParsed = reclassifyParsedLogo(parsed, nextScreen)
    const nextBudget =
      draftBudgetKey === 'uncapped' ? null : Math.max(1, Number(draftBudgetKey)) * 1024 * 1024

    revokeThumbnails()
    setParsed(nextParsed)
    setPayloadBudgetBytes(nextBudget)

    const validSelected = selectedIndices.filter((idx) => Boolean(getEntryTargetSpec(nextParsed.meta[idx], nextParsed.screen)))
    const nextSelected = validSelected.length > 0 ? validSelected : pickInitialTargets(nextParsed)
    setSelectedIndices(nextSelected)
    setFocusedEntryIndex(nextSelected[0] ?? null)
    setFilterTab(nextParsed.meta.some((m) => m.isFullscreen) ? 'fullscreen' : 'all')
    setProfileOpen(false)
    setToastMsg(`Screen profile updated to ${safeW}×${safeH} ${draftFormat.toUpperCase()}.`)

    // Re-encode still-valid decodable staged groups cleanly for the updated screen profile
    const groups = new Map<
      string,
      {
        indices: number[]
        file: File
        fitMode: FitMode
        bgHex: string
        scalePct: number
        rotateDeg: RotationDeg
      }
    >()
    const nextSlots: Record<number, SlotReplacement> = {}
    for (const [k, slot] of Object.entries(stagedSlots)) {
      const idx = Number(k)
      const meta = nextParsed.meta[idx]
      if (!meta || !getEntryTargetSpec(meta, nextParsed.screen)) continue
      nextSlots[idx] = { ...slot, zlibBlob: null, isEncoding: true }
      const groupKey = `${slot.fitMode}:${slot.bgHex}:${slot.scalePct}:${slot.rotateDeg}`
      let matchGroup:
        | {
            indices: number[]
            file: File
            fitMode: FitMode
            bgHex: string
            scalePct: number
            rotateDeg: RotationDeg
          }
        | undefined
      for (const [candidateKey, g] of groups) {
        if (candidateKey.startsWith(`${groupKey}:`) && g.file === slot.file) {
          matchGroup = g
          break
        }
      }
      if (matchGroup) {
        matchGroup.indices.push(idx)
      } else {
        groups.set(`${groupKey}:${groups.size}`, {
          indices: [idx],
          file: slot.file,
          fitMode: slot.fitMode,
          bgHex: slot.bgHex,
          scalePct: slot.scalePct,
          rotateDeg: slot.rotateDeg,
        })
      }
    }
    setStagedSlots(nextSlots)
    for (const g of groups.values()) {
      void stageEncodeGroup(g.indices, g.file, g.fitMode, g.bgHex, g.scalePct, g.rotateDeg, nextParsed)
    }

    appendLog('PROFILE', `Updated screen profile to ${safeW}x${safeH} ${draftFormat.toUpperCase()}`, {
      screen: `${safeW}x${safeH}`,
      pixelFormat: draftFormat,
      payloadBudgetBytes: nextBudget,
      matchingFullscreenCount: nextParsed.meta.filter((m) => m.isFullscreen).length,
      selectedIndices: nextSelected,
    })

    void renderThumbnailsForParsed(nextParsed)
    profileButtonRef.current?.focus()
  }

  const handleLoadSampleContainer = useCallback(() => {
    const sample = buildSampleLogoFile()
    appendLog('SAMPLE', 'Generated synthetic 720x1600 BGRA32 sample container', {
      fileName: sample.name,
      fileSizeBytes: sample.size,
    })
    void loadLogoFile(sample)
  }, [appendLog, loadLogoFile])

  const handleSaveBookmark = () => {
    const name = bookmarkName.trim()
    if (!name) return
    const safeW = Math.max(120, Math.min(4096, Math.round(Number(draftWidth) || 1080)))
    const safeH = Math.max(120, Math.min(4096, Math.round(Number(draftHeight) || 2436)))
    const next = saveDeviceBookmark(deviceBookmarks, {
      name,
      width: safeW,
      height: safeH,
      pixelFormat: draftFormat,
      budgetKey: draftBudgetKey,
    })
    setDeviceBookmarks(next)
    setBookmarkName('')
    setToastMsg(`Saved device preset "${name}".`)
  }

  const handleCopyFlashBlock = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      setToastMsg('Fastboot command copied to clipboard.')
    } catch {
      setErrorMsg('Clipboard access unavailable in this browser context.')
    }
  }, [])

  const handleTriggerPwaInstall = async () => {
    if (!installPrompt) return
    try {
      await installPrompt.prompt()
      const choice = await installPrompt.userChoice
      if (choice.outcome === 'accepted') {
        setInstallPrompt(null)
      }
    } catch {
      setInstallPrompt(null)
    }
  }

  const capacityUsed = parsed ? estimatedTotalBytes : 0
  const capacityOverLimit = payloadBudgetBytes !== null && capacityUsed > payloadBudgetBytes
  const activePresetOptionValue =
    COMMON_MTK_RESOLUTIONS.some((r) => r.width === draftWidth && r.height === draftHeight)
      ? `${draftWidth}x${draftHeight}`
      : 'custom'

  return (
    <div className={`app-shell ${parsed ? 'workspace-active' : ''}`}>
      <header className="app-header">
        <div className="header-inner">
          <div className="header-left-cluster">
            <h1 className="brand-title">PatternBlue</h1>

            <div className="header-actions">
              <input
                ref={logoInputRef}
                id="logo-file-picker"
                type="file"
                accept=".bin,.img"
                aria-label="Choose a logo.bin or logo.img file"
                tabIndex={-1}
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) void loadLogoFile(file)
                  event.target.value = ''
                }}
              />

              <Button size="xs" variant="filled" shape="square" onClick={() => logoInputRef.current?.click()}>
                <span className="btn-label-row">
                  <UploadIcon width={16} height={16} />
                  <span>{parsed ? 'Open Another File' : 'Open logo.bin'}</span>
                </span>
              </Button>

              {installPrompt && (
                <Button size="xs" variant="tonal" shape="round" onClick={handleTriggerPwaInstall}>
                  Install App
                </Button>
              )}

              <button
                ref={rippleRef}
                type="button"
                className="icon-btn-inline"
                aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                onClick={() =>
                  setDarkMode((prev) => {
                    const next = !prev
                    appendLog('THEME', `Switched MD3E color scheme to ${next ? 'dark' : 'light'}`, {
                      from: prev ? 'dark' : 'light',
                      to: next ? 'dark' : 'light',
                    })
                    return next
                  })
                }
              >
                {darkMode ? <SunIcon width={15} height={15} /> : <MoonIcon width={15} height={15} />}
                <span>{darkMode ? 'Light' : 'Dark'}</span>
              </button>
            </div>
          </div>

          {parsed && (
            <div className={`capacity-ring-box ${capacityOverLimit ? 'over-limit' : ''}`}>
              <Progress
                variant="circular"
                thickness="thick"
                size={28}
                value={payloadBudgetBytes !== null ? Math.min(capacityUsed, payloadBudgetBytes) : 1}
                max={payloadBudgetBytes ?? 1}
                aria-label="Logo container payload budget usage"
              />
              <div className="capacity-text-col">
                <span className="capacity-status">
                  Payload ({capacityOverLimit ? 'Over limit!' : payloadBudgetBytes === null ? 'Uncapped' : 'Safe'})
                </span>
                <strong className="mono capacity-bytes">
                  {formatMiB(capacityUsed)}
                  {payloadBudgetBytes !== null ? ` / ${formatMiB(payloadBudgetBytes)}` : ''}
                </strong>
              </div>
            </div>
          )}
        </div>
      </header>

      <main className="app-main">
        {errorMsg && (
          <div className="status-banner" role="alert">
            <div className="status-banner-content">
              <AlertIcon width={20} height={20} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <p className="status-banner-title">Operation could not be completed</p>
                <p className="status-banner-text">{errorMsg}</p>
              </div>
            </div>
            <button
              ref={rippleRef}
              type="button"
              className="preset-btn"
              onClick={() => setErrorMsg(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {loading.active ? (
          <section className="state-card" aria-live="polite">
            <div className="loading-wrap" style={{ alignItems: 'center', textAlign: 'center' }}>
              <LoadingIndicator
                contained
                size={64}
                value={loading.total > 0 ? loading.done / loading.total : undefined}
                aria-label="Loading logo container"
              />
              <h2 className="state-heading">Loading logo container</h2>
              <p className="state-desc">{loading.message}</p>
              <Progress
                variant="linear"
                shape="wavy"
                thickness="thick"
                value={loading.done}
                max={Math.max(1, loading.total)}
                aria-label="Logo entry decoding progress"
                style={{ width: '100%' }}
              />
            </div>
          </section>
        ) : !parsed ? (
          <section className="state-card" aria-labelledby="empty-heading">
            <h2 id="empty-heading" className="state-heading">
              Open a logo.bin or logo.img file
            </h2>
            <p className="state-desc">
              Inspect MediaTek Transsion (Tecno, Infinix, Itel) logo partitions, export fullscreen frames to PNG,
              or replace boot screens with your own image. Screen size and format are detected automatically,
              and all processing runs locally in your browser.
            </p>

            <div
              className={`empty-dropzone ${draggingLogo ? 'dragging' : ''}`}
              onDragOver={(event) => {
                event.preventDefault()
                setDraggingLogo(true)
              }}
              onDragLeave={() => setDraggingLogo(false)}
              onDrop={(event) => {
                event.preventDefault()
                setDraggingLogo(false)
                const file = event.dataTransfer.files?.[0]
                if (file) void loadLogoFile(file)
              }}
            >
              <UploadIcon width={28} height={28} />
              <div>
                <strong>Drag and drop a file here</strong>
                <p className="file-meta-line" style={{ marginTop: 4 }}>
                  Supported containers: <span className="mono">logo.bin</span>, <span className="mono">logo.img</span> (MTK magic <span className="mono">0x58881688</span> or raw table)
                </p>
              </div>
              <div className="empty-actions-row">
                <Button variant="filled" onClick={() => logoInputRef.current?.click()}>
                  Select File from Device
                </Button>
                <Button variant="tonal" onClick={handleLoadSampleContainer}>
                  Try Sample Container
                </Button>
              </div>
            </div>
          </section>
        ) : (
          <div ref={workspaceGridRef} className="workspace-grid" onScrollCapture={handleWorkspaceScroll}>
            <EntryGallery
              fileName={parsed.fileName}
              entries={parsed.meta}
              screen={parsed.screen}
              bootTargets={parsed.bootTargets}
              keyIndices={parsed.keyIndices}
              lastFullscreenIndex={parsed.lastFullscreenIndex}
              thumbnails={thumbnails}
              stagedSlots={stagedSlots}
              stagedCount={stagedCount}
              selectedIndices={selectedIndices}
              bulkEditMode={bulkEditMode}
              filterTab={filterTab}
              hiddenOnMobile={mobileView !== 'gallery'}
              onFilterChange={handleFilterChange}
              onSelectPreset={handleSelectPreset}
              onSelectCard={handleSelectCard}
              onToggleBulkEdit={handleToggleBulkEdit}
              onSelectAllFullscreen={handleSelectAllFullscreen}
              onDownloadSinglePng={handleDownloadSinglePng}
              onRevertEntry={(idx) => handleRevertSlots([idx])}
              onRevertAll={handleRevertAll}
            />

            <LogoCustomizer
              selectedIndices={selectedIndices}
              carouselIndices={carouselIndices}
              activeEntryIndex={resolvedFocusedIndex}
              entries={parsed.meta}
              screen={parsed.screen}
              payloadBudgetBytes={payloadBudgetBytes}
              thumbnails={thumbnails}
              stagedSlots={stagedSlots}
              stagedCount={stagedReadyEntries.length}
              stagedIndices={stagedReadyEntries.map((item) => item.index)}
              estimatedTotalBytes={estimatedTotalBytes}
              fitMode={activeFitMode}
              scalePct={scaleInput}
              rotateDeg={activeRotateDeg}
              bgHexInput={bgHexInput}
              bgHexError={bgHexError}
              previewTab={previewTab}
              anyEncoding={anyEncoding}
              hiddenOnMobile={mobileView !== 'editor'}
              buildButtonRef={buildButtonRef}
              profileButtonRef={profileButtonRef}
              onActiveEntryChange={setFocusedEntryIndex}
              onPickCustomImage={handlePickCustomImage}
              onFitChange={handleFitChange}
              onScaleInput={setScaleInput}
              onScaleCommit={handleScaleCommit}
              onRotateChange={handleRotateChange}
              onOverlayDimensionChange={handleOverlayDimensionChange}
              onBgHexChange={handleBgHexChange}
              onPreviewTabChange={handlePreviewTabChange}
              onRevertSlots={handleRevertSlots}
              onExportZip={handleExportZip}
              onOpenBuildConfirm={handleOpenBuildConfirm}
              onOpenProfileModal={handleOpenProfileModal}
            />
          </div>
        )}
      </main>

      {parsed && (
        <nav
          className={`mobile-nav-wrap ${mobileNavHidden ? 'nav-hidden' : ''}`}
          aria-label="Mobile view navigation"
        >
          <div className="mobile-floating-nav">
            {[
              {
                view: 'gallery' as const,
                ariaLabel: `Container Entries (${stagedCount} edited)`,
                activeLabel: stagedCount > 0 ? `Entries (${stagedCount})` : 'Entries',
                icon: <LayersIcon width={18} height={18} />,
              },
              {
                view: 'editor' as const,
                ariaLabel: 'Screen Editor & Export',
                activeLabel:
                  selectedIndices.length > 1
                    ? `Editor (${selectedIndices.length})`
                    : resolvedFocusedIndex !== null
                      ? `Editor (#${String(resolvedFocusedIndex).padStart(2, '0')})`
                      : 'Editor',
                icon: <SlidersIcon width={18} height={18} />,
              },
            ].map((item) => {
              const isActive = mobileView === item.view
              return (
                <button
                  key={item.view}
                  ref={rippleRef}
                  type="button"
                  className={`mobile-nav-pill ${isActive ? 'active' : ''}`}
                  aria-pressed={isActive}
                  aria-label={item.ariaLabel}
                  onClick={(event) => {
                    if (event.detail > 0) {
                      event.currentTarget.blur()
                    }
                    if (!isActive) {
                      setMobileView(item.view)
                      appendLog('NAV', `Switched mobile view to ${item.view}`, { mobileView: item.view })
                    }
                  }}
                >
                  {item.icon}
                  {isActive && <span className="mobile-nav-label">{item.activeLabel}</span>}
                </button>
              )
            })}
          </div>
        </nav>
      )}

      <Dialog
        open={confirmOpen}
        headline={lastDownloadedFile ? `Downloaded ${lastDownloadedFile}` : 'Build & Download'}
        subtitle="Choose raw .bin/.img for fastboot or a universal flashable .zip for Recovery, KernelSU, APatch, or Magisk."
        closeButton
        onClose={() => {
          setConfirmOpen(false)
          setLastDownloadedFile(null)
          appendLog('DIALOG', 'Closed build dialog (Cancel / Escape)')
          buildButtonRef.current?.focus()
        }}
        actions={
          <>
            <Button
              variant="text"
              onClick={() => {
                setConfirmOpen(false)
                setLastDownloadedFile(null)
                appendLog('DIALOG', 'Closed build dialog via action button')
                buildButtonRef.current?.focus()
              }}
            >
              {lastDownloadedFile ? 'Done' : 'Cancel'}
            </Button>
            <Button variant="filled" onClick={handleBuildAndDownload}>
              {outputFormat === 'zip' ? 'Download .zip' : 'Download .bin'}
            </Button>
          </>
        }
      >
        <div className="flash-helper-body">
          <div className="flash-cmd-card">
            <div className="flash-cmd-header">
              <span className="field-label">Output Format</span>
              <span className="mono field-value-pill">{activeDownloadFileName}</span>
            </div>
            <ButtonGroup
              size="xs"
              kind="connected"
              selection="single"
              required
              variant="tonal"
              shape="round"
              className="connected-group-tight"
              aria-label="Output package format"
              value={outputFormat}
              onChange={(event) => {
                const next = event.detail?.value
                if (next === 'bin' || next === 'zip') {
                  setOutputFormat(next)
                  setLastDownloadedFile(null)
                }
              }}
            >
              <ButtonGroupItem value="bin" label="Raw (.bin)" />
              <ButtonGroupItem value="zip" label="Flashable (.zip)" />
            </ButtonGroup>

            {outputFormat === 'zip' ? (
              <>
                <div className="flash-cmd-header" style={{ marginTop: 4 }}>
                  <span className="field-label">A/B Slot Mode</span>
                  <span className="mono field-value-pill">Recovery + KSU / Magisk</span>
                </div>
                <ButtonGroup
                  size="xs"
                  kind="connected"
                  selection="single"
                  required
                  variant="tonal"
                  shape="round"
                  className="connected-group-tight"
                  aria-label="A/B slot flashing scope"
                  value={abSlotMode}
                  onChange={(event) => {
                    const next = event.detail?.value
                    if (next === 'active' || next === 'both') setAbSlotMode(next)
                  }}
                >
                  <ButtonGroupItem value="active" label="Active Slot" />
                  <ButtonGroupItem value="both" label="Both A + B" />
                </ButtonGroup>
                <p className="file-meta-line" style={{ margin: 0 }}>
                  Universal installer for TWRP / OrangeFox, KernelSU / APatch, and Magisk Manager ({abSlotMode === 'active' ? 'flashes detected active slot only' : 'flashes active slot first, then mirrors inactive slot'}). Keeps a stock backup when installed as a module.
                </p>
              </>
            ) : (
              <p className="file-meta-line" style={{ margin: 0 }}>
                Raw container binary for <span className="mono">fastboot</span> or SP Flash Tool. Keep a stock backup safe before flashing.
              </p>
            )}
          </div>

          <div className="flash-cmd-card">
            <div>
              <strong>Screen profile:</strong>{' '}
              <span className="mono">
                {parsed ? `${parsed.screen.width}×${parsed.screen.height} ${parsed.screen.pixelFormat.toUpperCase()}` : ''}
              </span>
            </div>
            <div>
              <strong>Overwritten entries ({stagedReadyEntries.length}):</strong>
              <div className="confirm-delta-list mono">
                {stagedReadyEntries.map(({ index: idx, slot }) => {
                  const oldZ = parsed?.entries[idx]?.length ?? 0
                  const delta = slot.zlibBlob.length - oldZ
                  const sign = delta >= 0 ? '+' : ''
                  return (
                    <div key={idx} className="confirm-delta-row">
                      <span>
                        #{String(idx).padStart(2, '0')} ({slot.file.name})
                      </span>
                      <span>
                        {slot.zlibBlob.length.toLocaleString()} B ({sign}{delta.toLocaleString()} B)
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
            <div>
              <strong>New payload size:</strong>{' '}
              <span className="mono">{estimatedTotalBytes.toLocaleString()} bytes</span>
              {payloadBudgetBytes !== null ? (
                <>
                  {' '}
                  (limit <span className="mono">{payloadBudgetBytes.toLocaleString()}</span> bytes)
                </>
              ) : null}
            </div>
            <p className="file-meta-line" style={{ margin: 0 }}>
              Unlocked bootloaders boot the modified image directly. Locked devices require an <span className="mono">lk</span> patch.
            </p>
          </div>

          {outputFormat === 'bin' && (
            <>
              {[
                {
                  key: 'ab',
                  title: 'Fastboot A/B (Active Slot Check + Flash)',
                  cmd: `fastboot getvar current-slot\nfastboot flash logo_a ${outFileName}\nfastboot flash logo_b ${outFileName}\nfastboot reboot`,
                },
                {
                  key: 'aonly',
                  title: 'Fastboot A-Only (logo)',
                  cmd: `fastboot flash logo ${outFileName}\nfastboot reboot`,
                },
              ].map((item) => (
                <div key={item.key} className="flash-cmd-card">
                  <div className="flash-cmd-header">
                    <span className="field-label">{item.title}</span>
                    <Button
                      size="xs"
                      variant="tonal"
                      shape="round"
                      onClick={() => void handleCopyFlashBlock(item.key, item.cmd)}
                    >
                      {copiedKey === item.key ? 'Copied' : 'Copy'}
                    </Button>
                  </div>
                  <pre className="flash-cmd-pre mono">{item.cmd}</pre>
                </div>
              ))}
            </>
          )}
        </div>
      </Dialog>

      <Dialog
        open={profileOpen}
        headline="Screen Profile & Payload Limit"
        subtitle="Adjust detected resolution, pixel format, or partition size limit for your device."
        closeButton
        onClose={() => {
          setProfileOpen(false)
          profileButtonRef.current?.focus()
        }}
        actions={
          <>
            <Button
              variant="text"
              onClick={() => {
                setProfileOpen(false)
                profileButtonRef.current?.focus()
              }}
            >
              Cancel
            </Button>
            <Button variant="filled" onClick={handleApplyProfile}>
              Apply Profile
            </Button>
          </>
        }
      >
        <div className="profile-dialog-body">
          <div className="profile-field-col">
            <label htmlFor="profile-res-preset" className="field-label">
              Device Resolution Preset
            </label>
            <select
              id="profile-res-preset"
              className="profile-select"
              value={activePresetOptionValue}
              onChange={(event) => {
                const val = event.target.value
                if (val === 'custom') return
                const [wStr, hStr] = val.split('x')
                const w = Number(wStr)
                const h = Number(hStr)
                if (w > 0 && h > 0) {
                  setDraftWidth(w)
                  setDraftHeight(h)
                }
              }}
            >
              {activePresetOptionValue === 'custom' && (
                <option value="custom">Custom ({draftWidth}×{draftHeight})</option>
              )}
              {COMMON_MTK_RESOLUTIONS.map((preset) => {
                const key = `${preset.width}x${preset.height}`
                return (
                  <option key={key} value={key}>
                    {preset.hint}
                  </option>
                )
              })}
            </select>
          </div>

          <div className="profile-dim-row">
            <div className="profile-field-col">
              <label htmlFor="profile-width" className="field-label">
                Width (px)
              </label>
              <input
                id="profile-width"
                type="number"
                min={120}
                max={4096}
                className="profile-num-input mono"
                value={draftWidth}
                onChange={(event) => setDraftWidth(Number(event.target.value))}
              />
            </div>
            <div className="profile-field-col">
              <label htmlFor="profile-height" className="field-label">
                Height (px)
              </label>
              <input
                id="profile-height"
                type="number"
                min={120}
                max={4096}
                className="profile-num-input mono"
                value={draftHeight}
                onChange={(event) => setDraftHeight(Number(event.target.value))}
              />
            </div>
            <Button
              variant="tonal"
              shape="square"
              aria-label="Swap width and height"
              onClick={() => {
                setDraftWidth(draftHeight)
                setDraftHeight(draftWidth)
              }}
            >
              Swap
            </Button>
          </div>

          <div className="profile-field-col">
            <span className="field-label">Framebuffer Pixel Format</span>
            <ButtonGroup
              kind="connected"
              selection="single"
              required
              variant="tonal"
              shape="round"
              className="connected-group-tight"
              aria-label="Framebuffer pixel format"
              value={draftFormat}
              onChange={(event) => {
                const next = event.detail?.value
                if (next === 'bgra32' || next === 'rgb565') setDraftFormat(next)
              }}
            >
              <ButtonGroupItem value="bgra32" label="32-bit BGRA" />
              <ButtonGroupItem value="rgb565" label="16-bit RGB565" />
            </ButtonGroup>
          </div>

          <div className="profile-field-col">
            <label htmlFor="profile-budget" className="field-label">
              Partition / lk Payload Limit
            </label>
            <select
              id="profile-budget"
              className="profile-select"
              value={draftBudgetKey}
              onChange={(event) => setDraftBudgetKey(event.target.value)}
            >
              {BUDGET_PRESETS_MIB.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          <div className="profile-field-col bookmark-section">
            <label htmlFor="bookmark-name-input" className="field-label">
              Saved Device Bookmarks (Local)
            </label>
            <div className="bookmark-save-row">
              <input
                id="bookmark-name-input"
                type="text"
                className="profile-num-input"
                placeholder="e.g. Tecno KJ7 / Infinix Note 30"
                value={bookmarkName}
                onChange={(event) => setBookmarkName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    handleSaveBookmark()
                  }
                }}
              />
              <Button
                size="xs"
                variant="tonal"
                shape="square"
                disabled={!bookmarkName.trim()}
                onClick={handleSaveBookmark}
              >
                Save Preset
              </Button>
            </div>
            {deviceBookmarks.length > 0 && (
              <div className="bookmark-list">
                {deviceBookmarks.map((bm) => (
                  <div key={bm.id} className="bookmark-item">
                    <button
                      ref={rippleRef}
                      type="button"
                      className="bookmark-apply-btn"
                      onClick={() => {
                        setDraftWidth(bm.width)
                        setDraftHeight(bm.height)
                        setDraftFormat(bm.pixelFormat)
                        setDraftBudgetKey(bm.budgetKey)
                      }}
                    >
                      <span className="bookmark-name">{bm.name}</span>
                      <span className="bookmark-meta mono">
                        {bm.width}×{bm.height} · {bm.pixelFormat.toUpperCase()} ·{' '}
                        {bm.budgetKey === 'uncapped' ? 'Uncapped' : `${bm.budgetKey} MiB`}
                      </span>
                    </button>
                    <button
                      ref={rippleRef}
                      type="button"
                      className="bookmark-del-btn"
                      aria-label={`Delete saved preset ${bm.name}`}
                      onClick={() => setDeviceBookmarks((prev) => deleteDeviceBookmark(prev, bm.id))}
                    >
                      <span aria-hidden="true">×</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Dialog>

      <Snackbar
        open={Boolean(toastMsg)}
        message={toastMsg}
        dismissible
        onClose={() => setToastMsg('')}
      />
    </div>
  )
}
