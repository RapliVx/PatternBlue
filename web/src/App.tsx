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
  parseLogoBinParallel,
  renderThumbnailsFast,
  warmUpLogoWorkers,
} from './lib/logoWorkerClient'
import {
  COMMON_MTK_RESOLUTIONS,
  MAX_LOGO_PAYLOAD_BYTES,
  MTK_HEADER_MAGIC,
  bytesPerPixel,
  exportEntriesAsZipBlob,
  makeScreenSpec,
  normalizeHexColor,
  reclassifyParsedLogo,
  renderCustomPreviewStage,
  renderEntryToPngBlob,
  repackLogoBin,
  type FitMode,
  type ParsedLogo,
  type PixelFormat,
  type ScreenSpec,
} from './lib/mtkLogo'

const SEED_COLOR = '#0F766E'

const BUDGET_PRESETS_MIB = [
  { label: '8 MiB', value: '8' },
  { label: '16 MiB (Standard lk)', value: '16' },
  { label: '32 MiB', value: '32' },
  { label: '64 MiB', value: '64' },
  { label: 'Uncapped', value: 'uncapped' },
] as const

type MobileView = 'gallery' | 'editor'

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
  const [selectedIndices, setSelectedIndices] = useState<number[]>([])
  const [filterTab, setFilterTab] = useState<FilterTab>('fullscreen')
  const [mobileView, setMobileView] = useState<MobileView>('gallery')
  const [mobileNavHidden, setMobileNavHidden] = useState<boolean>(false)

  const [loading, setLoading] = useState<LoadingState>({ active: false, message: '', done: 0, total: 0 })
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [toastMsg, setToastMsg] = useState<string>('')
  const [draggingLogo, setDraggingLogo] = useState<boolean>(false)

  const [customFile, setCustomFile] = useState<File | null>(null)
  const [fitMode, setFitMode] = useState<FitMode>('contain')
  const [bgHexInput, setBgHexInput] = useState<string>('000000')
  const [bgHexError, setBgHexError] = useState<string | null>(null)
  const [customEncoded, setCustomEncoded] = useState<Uint8Array | null>(null)
  const [afterPreviewUrl, setAfterPreviewUrl] = useState<string | null>(null)
  const [previewTab, setPreviewTab] = useState<PreviewTab>('after')
  const [isEncoding, setIsEncoding] = useState<boolean>(false)
  const [confirmOpen, setConfirmOpen] = useState<boolean>(false)

  // Screen & payload profile modal draft state
  const [profileOpen, setProfileOpen] = useState<boolean>(false)
  const [draftWidth, setDraftWidth] = useState<number>(1080)
  const [draftHeight, setDraftHeight] = useState<number>(2436)
  const [draftFormat, setDraftFormat] = useState<PixelFormat>('bgra32')
  const [draftBudgetKey, setDraftBudgetKey] = useState<string>('16')

  const logoInputRef = useRef<HTMLInputElement>(null)
  const buildButtonRef = useRef<HTMLButtonElement | null>(null)
  const profileButtonRef = useRef<HTMLButtonElement | null>(null)
  const thumbUrlsRef = useRef<string[]>([])
  const afterUrlRef = useRef<string | null>(null)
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
    appendLog('INIT', 'PatternBlue ready (Universal MediaTek / Transsion)', {
      supportedContainers: 'MTK 0x58881688 header & raw bmp_to_raw',
      supportedPixelFormats: ['BGRA32', 'RGB565'],
      initialTheme: darkMode ? 'dark' : 'light',
      viewport: `${window.innerWidth}x${window.innerHeight}`,
    })
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!parsed) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      appendLog('RELOAD_GUARD', `Reload/close guard triggered while ${parsed.fileName} is loaded`, {
        fileName: parsed.fileName,
        selectedIndices,
        hasCustomImage: Boolean(customFile),
        customFileName: customFile?.name ?? null,
      })
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [appendLog, customFile, parsed, selectedIndices])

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
      if (afterUrlRef.current) URL.revokeObjectURL(afterUrlRef.current)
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
    if (logoData.bootTargets.length > 0) return logoData.bootTargets
    const firstFullscreen = logoData.meta.find((m) => m.isFullscreen)
    return firstFullscreen ? [firstFullscreen.index] : []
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
        revokeThumbnails()
        setParsed(result)
        setPayloadBudgetBytes(result.defaultPayloadBudgetBytes)

        const fsEntries = result.meta.filter((m) => m.isFullscreen)
        const nextSelected = pickInitialTargets(result)
        setSelectedIndices(nextSelected)
        setCustomFile(null)
        setCustomEncoded(null)
        if (afterUrlRef.current) {
          URL.revokeObjectURL(afterUrlRef.current)
          afterUrlRef.current = null
        }
        setAfterPreviewUrl(null)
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
            defaultSelectedIndices: nextSelected,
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

        void renderThumbnailsForParsed(result, [...nextSelected, ...result.keyIndices])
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

  const parsedScreen: ScreenSpec | null = parsed ? parsed.screen : null
  const latestEncodeContextRef = useRef({ parsed, selectedIndices, payloadBudgetBytes })
  latestEncodeContextRef.current = { parsed, selectedIndices, payloadBudgetBytes }

  useEffect(() => {
    if (!customFile || !parsedScreen) return
    let cancelled = false

    try {
      normalizeHexColor(bgHexInput)
      setBgHexError(null)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid hex color format.'
      setBgHexError(msg)
      appendLog('ERROR', `Invalid hex input: "${bgHexInput}"`, {
        rawInput: bgHexInput,
        error: msg,
      })
      return
    }

    const t0 = performance.now()
    setIsEncoding(true)
    ;(async () => {
      // Phase 1: instantaneous lightweight WebP visual preview (<15ms)
      const staged = await renderCustomPreviewStage(customFile, parsedScreen, fitMode, bgHexInput)
      if (cancelled) return
      if (afterUrlRef.current) URL.revokeObjectURL(afterUrlRef.current)
      const nextUrl = URL.createObjectURL(staged.previewBlob)
      afterUrlRef.current = nextUrl
      setAfterPreviewUrl(nextUrl)
      setPreviewTab('after')

      // Phase 2: off-main-thread zlib level 9 compression
      const zlibBlob = await encodeZlibOffThread(staged.rgba, parsedScreen)
      if (cancelled) return
      setCustomEncoded(zlibBlob)

      const {
        parsed: curParsed,
        selectedIndices: curSelected,
        payloadBudgetBytes: curBudget,
      } = latestEncodeContextRef.current
      const newSize = zlibBlob.length
      const deltaRows = curParsed
        ? curSelected.map((idx) => {
            const oldZ = curParsed.entries[idx]?.length ?? 0
            return {
              index: idx,
              label: curParsed.meta[idx]?.label ?? '',
              oldZlibBytes: oldZ,
              newZlibBytes: newSize,
              deltaBytes: newSize - oldZ,
            }
          })
        : []
      const totalDelta = deltaRows.reduce((acc, r) => acc + r.deltaBytes, 0)
      const nextEstimated = curParsed ? curParsed.totalSz + totalDelta : newSize
      const expectedRaw = parsedScreen.width * parsedScreen.height * bytesPerPixel(parsedScreen.pixelFormat)

      appendLog(
        'IMAGE',
        `Encode ${customFile.name} (${staged.sourceWidth}x${staged.sourceHeight}) -> ${parsedScreen.width}x${parsedScreen.height} ${parsedScreen.pixelFormat.toUpperCase()} zlib ${newSize.toLocaleString()} B`,
        {
          fileName: customFile.name,
          fileSizeBytes: customFile.size,
          fileType: customFile.type || 'unknown',
          sourceDimensions: `${staged.sourceWidth}x${staged.sourceHeight}`,
          targetDimensions: `${parsedScreen.width}x${parsedScreen.height}`,
          pixelFormat: parsedScreen.pixelFormat,
          fitMode,
          drawRect: staged.rect,
          backgroundHex: staged.normalizedHex,
          rawBytes: expectedRaw,
          compressedZlibBytes: newSize,
          compressionRatioPct: Number(((newSize / expectedRaw) * 100).toFixed(2)),
          previewBytes: staged.previewBlob.size,
          targetIndices: curSelected,
          estimatedPayloadTotalBytes: nextEstimated,
          payloadBudgetBytes: curBudget,
          encodeTimeMs: Math.round(performance.now() - t0),
        },
        deltaRows,
      )
    })()
      .catch((err) => {
        if (cancelled) return
        const msg = err instanceof Error ? err.message : 'Failed to process replacement image.'
        setErrorMsg(msg)
        appendLog('ERROR', `Failed to encode ${customFile.name}: ${msg}`, {
          fileName: customFile.name,
          fitMode,
          bgHexInput,
        })
      })
      .finally(() => {
        if (!cancelled) setIsEncoding(false)
      })

    return () => {
      cancelled = true
    }
  }, [appendLog, bgHexInput, customFile, fitMode, parsedScreen])

  const estimatedTotalBytes = useMemo(() => {
    if (!parsed) return 0
    if (!customEncoded || selectedIndices.length === 0) return parsed.totalSz
    let delta = 0
    for (const idx of selectedIndices) {
      const oldZ = parsed.entries[idx]?.length ?? 0
      delta += customEncoded.length - oldZ
    }
    return parsed.totalSz + delta
  }, [parsed, customEncoded, selectedIndices])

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
      appendLog('IMAGE', `Selected replacement image: ${file.name} (${file.size.toLocaleString()} B)`)
      setCustomFile(file)
    },
    [appendLog],
  )

  const handleFitChange = useCallback(
    (nextFit: FitMode) => {
      setFitMode(nextFit)
      appendLog('FIT', `Changed aspect fit mode to ${nextFit}`)
    },
    [appendLog],
  )

  const handleBgHexChange = useCallback(
    (nextHex: string) => {
      setBgHexInput(nextHex)
      if (/^#?[0-9a-fA-F]{6}$/.test(nextHex.trim())) {
        appendLog('COLOR', `Changed canvas background to #${nextHex.trim().replace(/^#/, '').toUpperCase()}`)
      }
    },
    [appendLog],
  )

  const handlePreviewTabChange = useCallback(
    (nextTab: PreviewTab) => {
      setPreviewTab(nextTab)
      appendLog('PREVIEW', `Changed preview mode to ${nextTab}`)
    },
    [appendLog],
  )

  const handleOpenBuildConfirm = useCallback(() => {
    appendLog('DIALOG', `Opening build confirmation dialog for ${outFileName}`, {
      outputFileName: outFileName,
      targetIndices: selectedIndices,
      estimatedTotalBytes,
    })
    setConfirmOpen(true)
  }, [appendLog, estimatedTotalBytes, outFileName, selectedIndices])

  const handleToggleEntry = useCallback(
    (index: number) => {
      setSelectedIndices((prev) => {
        const added = !prev.includes(index)
        const next = added
          ? [...prev, index].sort((a, b) => a - b)
          : prev.filter((item) => item !== index)
        const meta = parsed?.meta[index]
        appendLog('SELECT', `${added ? 'Added' : 'Removed'} target #${String(index).padStart(2, '0')} (${meta?.label ?? ''})`, {
          toggledIndex: index,
          action: added ? 'add' : 'remove',
          selectedIndices: next,
          originalZlibSumBytes: next.reduce((acc, i) => acc + (parsed?.entries[i]?.length ?? 0), 0),
        })
        return next
      })
    },
    [appendLog, parsed],
  )

  const handleSelectPreset = useCallback(
    (preset: 'boot' | 'final' | 'clear') => {
      if (!parsed) return
      if (preset === 'clear') {
        setSelectedIndices([])
        appendLog('SELECT', 'Cleared selection preset', { preset, selectedIndices: [] })
        return
      }
      if (preset === 'final') {
        const next = parsed.lastFullscreenIndex !== null ? [parsed.lastFullscreenIndex] : []
        setSelectedIndices(next)
        appendLog('SELECT', `Applied Final Frame preset: ${next.join(', ')}`, {
          preset,
          selectedIndices: next,
        })
        return
      }
      const next = pickInitialTargets(parsed)
      setSelectedIndices(next)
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
      const t0 = performance.now()
      try {
        const blob = await renderEntryToPngBlob(parsed.entries[index], parsed.screen, parsed.screen.width)
        const file = `idx_${String(index).padStart(2, '0')}.png`
        triggerDownloadBlob(blob, file)
        setToastMsg(`Downloading ${file}`)
        appendLog('EXPORT', `Exported single PNG: ${file}`, {
          index,
          label: parsed.meta[index]?.label ?? '',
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
    if (!parsed || selectedIndices.length === 0) return
    const t0 = performance.now()
    try {
      const zipBlob = await exportEntriesAsZipBlob(parsed, selectedIndices)
      triggerDownloadBlob(zipBlob, 'extracted_logos.zip')
      setToastMsg(`Downloading ${selectedIndices.length} PNGs in extracted_logos.zip`)
      appendLog('EXPORT', `Exported ZIP archive (${selectedIndices.length} PNGs)`, {
        indices: selectedIndices,
        fileName: 'extracted_logos.zip',
        zipBytes: zipBlob.size,
        elapsedMs: Math.round(performance.now() - t0),
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create ZIP archive.'
      setErrorMsg(msg)
      appendLog('ERROR', `ZIP export failed: ${msg}`, { indices: selectedIndices })
    }
  }, [appendLog, parsed, selectedIndices])

  const handleBuildAndDownload = () => {
    if (!parsed || !customEncoded || selectedIndices.length === 0) return
    const t0 = performance.now()
    try {
      const replacements = new Map<number, Uint8Array>()
      const deltaRows = selectedIndices.map((idx) => {
        replacements.set(idx, customEncoded)
        const oldZ = parsed.entries[idx]?.length ?? 0
        return {
          index: idx,
          label: parsed.meta[idx]?.label ?? '',
          oldOffsetHex: `0x${(parsed.meta[idx]?.offset ?? 0).toString(16).padStart(6, '0')}`,
          oldZlibBytes: oldZ,
          newZlibBytes: customEncoded.length,
          deltaBytes: customEncoded.length - oldZ,
        }
      })

      const { bytes, totalSz } = repackLogoBin(parsed, replacements, payloadBudgetBytes)
      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' })
      triggerDownloadBlob(blob, outFileName)
      setConfirmOpen(false)
      setToastMsg(`Built ${outFileName} (${totalSz.toLocaleString()} B).`)
      appendLog(
        'REPACK',
        `Repacked & downloaded ${outFileName} (${bytes.length.toLocaleString()} B, dsize=${totalSz.toLocaleString()} B)`,
        {
          outputFileName: outFileName,
          outputTotalBytes: bytes.length,
          originalDsizeBytes: parsed.totalSz,
          newDsizeBytes: totalSz,
          totalDeltaBytes: totalSz - parsed.totalSz,
          payloadBudgetBytes,
          screen: `${parsed.screen.width}x${parsed.screen.height}`,
          pixelFormat: parsed.screen.pixelFormat,
          fitMode,
          backgroundHex: `#${bgHexInput.trim().replace(/^#/, '').toUpperCase()}`,
          sourceImage: customFile?.name ?? null,
          modifiedEntriesCount: selectedIndices.length,
          repackTimeMs: Math.round(performance.now() - t0),
        },
        deltaRows,
      )
      buildButtonRef.current?.focus()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to build logo_custom.bin.'
      setConfirmOpen(false)
      setErrorMsg(msg)
      appendLog('ERROR', `Repack failed: ${msg}`, {
        selectedIndices,
        fitMode,
        bgHexInput,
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

    const validSelected = selectedIndices.filter((idx) => nextParsed.meta[idx]?.isFullscreen)
    const nextSelected = validSelected.length > 0 ? validSelected : pickInitialTargets(nextParsed)
    setSelectedIndices(nextSelected)
    setFilterTab(nextParsed.meta.some((m) => m.isFullscreen) ? 'fullscreen' : 'all')
    setProfileOpen(false)
    setToastMsg(`Screen profile updated to ${safeW}×${safeH} ${draftFormat.toUpperCase()}.`)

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
              <Button variant="filled" onClick={() => logoInputRef.current?.click()}>
                Select File from Device
              </Button>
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
              selected={selectedIndices}
              filterTab={filterTab}
              hiddenOnMobile={mobileView !== 'gallery'}
              onFilterChange={handleFilterChange}
              onSelectPreset={handleSelectPreset}
              onToggleEntry={handleToggleEntry}
              onDownloadSinglePng={handleDownloadSinglePng}
            />

            <LogoCustomizer
              selectedIndices={selectedIndices}
              entries={parsed.meta}
              screen={parsed.screen}
              payloadBudgetBytes={payloadBudgetBytes}
              thumbnails={thumbnails}
              afterPreviewUrl={afterPreviewUrl}
              customFileName={customFile?.name ?? null}
              customZlibBytes={customEncoded?.length ?? null}
              estimatedTotalBytes={estimatedTotalBytes}
              fitMode={fitMode}
              bgHexInput={bgHexInput}
              bgHexError={bgHexError}
              previewTab={previewTab}
              isEncoding={isEncoding}
              hiddenOnMobile={mobileView !== 'editor'}
              buildButtonRef={buildButtonRef}
              profileButtonRef={profileButtonRef}
              onPickCustomImage={handlePickCustomImage}
              onFitChange={handleFitChange}
              onBgHexChange={handleBgHexChange}
              onPreviewTabChange={handlePreviewTabChange}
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
                ariaLabel: `Container Entries (${selectedIndices.length} selected)`,
                activeLabel: `Entries (${selectedIndices.length})`,
                icon: <LayersIcon width={18} height={18} />,
              },
              {
                view: 'editor' as const,
                ariaLabel: 'Screen Editor & Export',
                activeLabel: 'Editor',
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
        headline={`Download ${outFileName}?`}
        subtitle="Review the change summary before building the file."
        closeButton
        onClose={() => {
          setConfirmOpen(false)
          appendLog('DIALOG', 'Closed build confirmation dialog (Cancel / Escape)')
          buildButtonRef.current?.focus()
        }}
        actions={
          <>
            <Button
              variant="text"
              onClick={() => {
                setConfirmOpen(false)
                appendLog('DIALOG', 'Cancelled build via Cancel button')
                buildButtonRef.current?.focus()
              }}
            >
              Cancel
            </Button>
            <Button variant="filled" onClick={handleBuildAndDownload}>
              Yes, Download Now
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 4 }}>
          <div>
            <strong>Screen profile:</strong>{' '}
            <span className="mono">
              {parsed ? `${parsed.screen.width}×${parsed.screen.height} ${parsed.screen.pixelFormat.toUpperCase()}` : ''}
            </span>
          </div>
          <div>
            <strong>Overwritten entries:</strong>{' '}
            <span className="mono">
              {selectedIndices.map((idx) => `#${String(idx).padStart(2, '0')}`).join(', ')}
            </span>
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
            Flashing note: devices with an unlocked bootloader can boot the modified image directly. Locked devices require a bootloader (<span className="mono">lk</span>) patch before flashing.
          </p>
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
