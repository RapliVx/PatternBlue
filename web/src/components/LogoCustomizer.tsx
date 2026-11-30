import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import { createCarousel, type CarouselComponent, type CarouselSlide } from 'material/components/carousel'
import { Button, ButtonGroup, ButtonGroupItem, Slider, TextField } from 'material/react'
import {
  type FitMode,
  type LogoEntryMeta,
  type RotationDeg,
  type ScreenSpec,
} from '../lib/mtkLogo'
import type { SlotReplacement } from '../App'
import { rippleRef } from '../lib/useRipple'
import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon, ImageIcon, RevertIcon, SlidersIcon } from './Icons'

export type PreviewTab = 'after' | 'before' | 'compare'

interface LogoCustomizerProps {
  selectedIndices: number[]
  carouselIndices: number[]
  activeEntryIndex: number | null
  entries: LogoEntryMeta[]
  screen: ScreenSpec
  payloadBudgetBytes: number | null
  thumbnails: Record<number, string>
  stagedSlots: Record<number, SlotReplacement>
  stagedCount: number
  stagedIndices: number[]
  estimatedTotalBytes: number
  fitMode: FitMode
  scalePct: number
  rotateDeg: RotationDeg
  bgHexInput: string
  bgHexError: string | null
  previewTab: PreviewTab
  anyEncoding: boolean
  hiddenOnMobile: boolean
  buildButtonRef: React.RefObject<HTMLButtonElement | null>
  profileButtonRef: React.RefObject<HTMLButtonElement | null>
  onActiveEntryChange: (index: number) => void
  onPickCustomImage: (file: File) => void
  onFitChange: (fit: FitMode) => void
  onScaleInput: (pct: number) => void
  onScaleCommit: (pct: number) => void
  onRotateChange: (deg: RotationDeg) => void
  onOverlayDimensionChange: (index: number, width: number, height: number) => void
  onBgHexChange: (hex: string) => void
  onPreviewTabChange: (tab: PreviewTab) => void
  onRevertSlots: (indices: number[]) => void
  onExportZip: () => void
  onOpenBuildConfirm: () => void
  onOpenProfileModal: () => void
}

const BG_SWATCHES = [
  { hex: '#000000', value: '000000', label: 'Black' },
  { hex: '#0F172A', value: '0F172A', label: 'Slate' },
  { hex: '#FFFFFF', value: 'FFFFFF', label: 'White' },
] as const

function swatchIconMarkup(hex: string): string {
  return `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="1" y="1" width="14" height="14" rx="4" fill="${hex}" stroke="#899391" stroke-width="1.5"/></svg>`
}

/** Builds a DOM slide element so local blob: preview URLs bypass m-carousel-item URL filtering. */
function buildCarouselSlideNode(
  url: string | null,
  altText: string,
  fallbackText: string,
  isOverlay = false,
): HTMLElement {
  const frame = document.createElement('div')
  frame.className = isOverlay ? 'md3-slide-screen is-overlay' : 'md3-slide-screen'
  if (url) {
    const img = document.createElement('img')
    img.className = 'md3-slide-img'
    img.src = url
    img.alt = altText
    img.draggable = false
    frame.appendChild(img)
  } else {
    const placeholder = document.createElement('span')
    placeholder.className = 'overlay-placeholder'
    placeholder.textContent = fallbackText
    frame.appendChild(placeholder)
  }
  return frame
}

export const LogoCustomizer = memo(function LogoCustomizer({
  selectedIndices,
  carouselIndices,
  activeEntryIndex,
  entries,
  screen,
  payloadBudgetBytes,
  thumbnails,
  stagedSlots,
  stagedCount,
  stagedIndices,
  estimatedTotalBytes,
  fitMode,
  scalePct,
  rotateDeg,
  bgHexInput,
  bgHexError,
  previewTab,
  anyEncoding,
  hiddenOnMobile,
  buildButtonRef,
  profileButtonRef,
  onActiveEntryChange,
  onPickCustomImage,
  onFitChange,
  onScaleInput,
  onScaleCommit,
  onRotateChange,
  onOverlayDimensionChange,
  onBgHexChange,
  onPreviewTabChange,
  onRevertSlots,
  onExportZip,
  onOpenBuildConfirm,
  onOpenProfileModal,
}: LogoCustomizerProps) {
  const imageInputRef = useRef<HTMLInputElement>(null)
  const carouselHostRef = useRef<HTMLDivElement | null>(null)
  const carouselRef = useRef<CarouselComponent | null>(null)
  const railRef = useRef<HTMLDivElement | null>(null)

  const overLimit = payloadBudgetBytes !== null && estimatedTotalBytes > payloadBudgetBytes
  const carouselIndicesKey = carouselIndices.join(',')
  const resolvedActiveIndex =
    activeEntryIndex !== null && carouselIndices.includes(activeEntryIndex)
      ? activeEntryIndex
      : (carouselIndices[0] ?? null)
  const resolvedPosition =
    resolvedActiveIndex !== null ? carouselIndices.indexOf(resolvedActiveIndex) : -1
  const activeMeta = resolvedActiveIndex !== null ? entries[resolvedActiveIndex] : undefined
  const activeSlot = resolvedActiveIndex !== null ? stagedSlots[resolvedActiveIndex] : undefined
  const hasDecodable = entries.some((entry) => entry.isFullscreen || Boolean(entry.overlaySpec))
  const activeTargetWidth = activeMeta?.isFullscreen
    ? screen.width
    : (activeMeta?.overlaySpec?.width ?? screen.width)
  const activeTargetHeight = activeMeta?.isFullscreen
    ? screen.height
    : (activeMeta?.overlaySpec?.height ?? screen.height)
  const isOverlayActive = Boolean(activeMeta && !activeMeta.isFullscreen && activeMeta.overlaySpec)

  const latestRef = useRef({
    carouselIndices,
    entries,
    thumbnails,
    stagedSlots,
    previewTab,
    resolvedPosition,
    onActiveEntryChange,
  })
  latestRef.current = {
    carouselIndices,
    entries,
    thumbnails,
    stagedSlots,
    previewTab,
    resolvedPosition,
    onActiveEntryChange,
  }

  const selectEntry = (entryIdx: number) => {
    onActiveEntryChange(entryIdx)
  }

  const buildSlideForEntry = (entryIdx: number): CarouselSlide => {
    const { entries: curEntries, thumbnails: curThumbs, stagedSlots: curStaged, previewTab: curTab } =
      latestRef.current
    const idxStr = String(entryIdx).padStart(2, '0')
    const meta = curEntries[entryIdx]
    const beforeUrl = curThumbs[entryIdx] ?? null
    const slotAfterUrl = curStaged[entryIdx]?.previewUrl ?? null
    const displaySrc = curTab === 'after' ? (slotAfterUrl ?? beforeUrl) : beforeUrl
    const altText =
      curTab === 'after' && slotAfterUrl
        ? `Custom ${screen.width} by ${screen.height} preview for entry #${idxStr}`
        : meta
          ? `Original image for entry #${idxStr}: ${meta.label}`
          : `Entry #${idxStr}`
    return {
      alt: altText,
      content: buildCarouselSlideNode(
        displaySrc,
        altText,
        'Rendering preview...',
        Boolean(meta && !meta.isFullscreen && meta.overlaySpec),
      ),
    }
  }

  // Mount and rebuild official Material 3 Carousel when active/edited frames or Compare toggle changes
  useEffect(() => {
    const host = carouselHostRef.current
    if (!host || previewTab === 'compare' || carouselIndices.length === 0) {
      carouselRef.current?.destroy()
      carouselRef.current = null
      return
    }

    const slides = carouselIndices.map((idx) => buildSlideForEntry(idx))
    const initialSlide = Math.max(0, latestRef.current.resolvedPosition)
    const instance = createCarousel({
      variant: 'full-screen',
      gap: 8,
      padding: 0,
      cornerRadius: isLandscape ? 14 : 20,
      initialSlide,
      ariaLabel: 'Screen preview carousel',
      slides,
    })

    instance.on('change', ({ value }) => {
      const targetIdx = latestRef.current.carouselIndices[value]
      if (targetIdx !== undefined) {
        latestRef.current.onActiveEntryChange(targetIdx)
      }
    })

    host.replaceChildren(instance.element)
    carouselRef.current = instance

    return () => {
      instance.destroy()
      if (carouselRef.current === instance) {
        carouselRef.current = null
      }
      if (instance.element.parentNode === host) {
        host.removeChild(instance.element)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carouselIndicesKey, previewTab === 'compare', screen.width, screen.height])

  // Refresh slide DOM contents cleanly in-place when decoded thumbnails or per-slot custom images update
  useEffect(() => {
    const instance = carouselRef.current
    if (!instance || previewTab === 'compare') return
    carouselIndices.forEach((entryIdx, pos) => {
      instance.slides.updateSlide(pos, buildSlideForEntry(entryIdx))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thumbnails, stagedSlots, previewTab])

  // Sync imperative Material Carousel position when changed via arrows or thumbnail rail
  useEffect(() => {
    const instance = carouselRef.current
    if (!instance || previewTab === 'compare' || resolvedPosition < 0) return
    if (instance.getCurrentSlide() !== resolvedPosition) {
      instance.goTo(resolvedPosition)
    }
  }, [resolvedPosition, previewTab])

  // Keep selected thumbnail strip centered horizontally on active item change
  useEffect(() => {
    if (resolvedActiveIndex === null) return
    const rail = railRef.current
    const thumb = rail?.querySelector<HTMLButtonElement>(`[data-thumb-idx="${resolvedActiveIndex}"]`)
    if (!rail || !thumb) return
    const railRect = rail.getBoundingClientRect()
    const thumbRect = thumb.getBoundingClientRect()
    if (railRect.width <= 0 || thumbRect.width <= 0) return
    const railLeft =
      rail.scrollLeft + (thumbRect.left - railRect.left) - (railRect.width - thumbRect.width) / 2
    rail.scrollTo({ left: Math.max(0, railLeft), behavior: 'smooth' })
  }, [resolvedActiveIndex, carouselIndicesKey])

  const renderBezelScreen = (url: string | null, altText: string, fallbackText: string) =>
    url ? (
      <img src={url} alt={altText} width={screen.width} height={screen.height} />
    ) : (
      <span className="overlay-placeholder">{fallbackText}</span>
    )

  const targetSummary =
    selectedIndices.length > 1
      ? `Bulk target: ${selectedIndices.length} screens (${selectedIndices.map((i) => `#${String(i).padStart(2, '0')}`).join(', ')})`
      : resolvedActiveIndex !== null
        ? `#${String(resolvedActiveIndex).padStart(2, '0')} · ${activeMeta?.label ?? 'Screen'}`
        : 'No screen targeted'

  const isLandscape = screen.width > screen.height
  const carouselMaxWidth = isLandscape ? 320 : 206
  const carouselHeight = Math.round(
    Math.max(196, Math.min(410, (carouselMaxWidth * screen.height) / screen.width)),
  )

  const prevCompareRef = useRef<{ tab: PreviewTab; pos: number }>({
    tab: previewTab,
    pos: resolvedPosition,
  })
  const [compareAnimClass, setCompareAnimClass] = useState<string>('compare-enter')
  const [compareMode, setCompareMode] = useState<'swipe' | 'side'>('swipe')
  const [splitPct, setSplitPct] = useState<number>(50)
  const swipeStageRef = useRef<HTMLDivElement | null>(null)
  const swipeDraggingRef = useRef<boolean>(false)

  const updateSplitFromClientX = (clientX: number) => {
    const el = swipeStageRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const pct = Math.round(((clientX - rect.left) / rect.width) * 100)
    setSplitPct(Math.max(0, Math.min(100, pct)))
  }

  useEffect(() => {
    const prev = prevCompareRef.current
    if (previewTab === 'compare') {
      if (prev.tab !== 'compare') {
        setCompareAnimClass('compare-enter')
      } else if (resolvedPosition > prev.pos) {
        setCompareAnimClass('compare-slide-next')
      } else if (resolvedPosition < prev.pos) {
        setCompareAnimClass('compare-slide-prev')
      }
    }
    prevCompareRef.current = { tab: previewTab, pos: resolvedPosition }
  }, [previewTab, resolvedPosition])

  const aspectStyle = {
    '--screen-aspect': `${screen.width} / ${screen.height}`,
  } as CSSProperties

  const carouselBoxStyle = {
    width: `min(100%, ${carouselMaxWidth}px)`,
    height: `${carouselHeight}px`,
  } as CSSProperties

  return (
    <aside
      className={`panel-surface editor-sticky ${hiddenOnMobile ? 'mobile-hidden' : ''}`}
      aria-labelledby="editor-heading"
    >
      <div className="panel-header-row">
        <div style={{ width: '100%' }}>
          <h2 id="editor-heading" className="panel-title">
            {isOverlayActive
              ? `Overlay Editor (${activeTargetWidth}×${activeTargetHeight})`
              : `Screen Editor & Preview (${screen.width}×${screen.height})`}
          </h2>
          <div className="profile-trigger-row">
            <div className="file-meta-line">
              {targetSummary} · {screen.pixelFormat.toUpperCase()}
            </div>
            <Button
              size="xs"
              ref={profileButtonRef as never}
              variant="tonal"
              shape="round"
              aria-label="Open screen resolution and payload settings"
              onClick={onOpenProfileModal}
            >
              <span className="btn-label-row">
                <SlidersIcon width={15} height={15} />
                <span>Screen Profile</span>
              </span>
            </Button>
          </div>
        </div>
      </div>

      <div className="panel-scroll-body">
        {/* Focal Point: Dynamic Device Stage */}
      <div className="stage-frame-wrap" style={aspectStyle}>
        <ButtonGroup
          kind="connected"
          selection="single"
          required
          variant="tonal"
          shape="round"
          className="connected-group-tight"
          aria-label="Preview display mode"
          value={previewTab}
          onChange={(event) => {
            const next = event.detail?.value
            if (typeof next === 'string') onPreviewTabChange(next as PreviewTab)
          }}
        >
          <ButtonGroupItem value="after" label="After" />
          <ButtonGroupItem value="before" label="Before" />
          <ButtonGroupItem value="compare" label="Compare" />
        </ButtonGroup>

        {carouselIndices.length === 0 || resolvedActiveIndex === null ? (
          <div key="empty-stage" className={`phone-bezel ${isLandscape ? 'landscape' : ''}`}>
            <div className="phone-screen">
              <span className="overlay-placeholder">Select an entry from the gallery</span>
            </div>
          </div>
        ) : (
          <div key="active-stage" style={{ display: 'contents' }}>
            {previewTab === 'compare' ? (
              <div key="compare-stage" className="compare-stage-wrap">
                <div className="compare-subbar" role="group" aria-label="Compare view layout">
                  <button
                    ref={rippleRef}
                    type="button"
                    className={`preset-btn ${compareMode === 'swipe' ? 'active' : ''}`}
                    aria-pressed={compareMode === 'swipe'}
                    onClick={() => setCompareMode('swipe')}
                  >
                    Swipe Slider
                  </button>
                  <button
                    ref={rippleRef}
                    type="button"
                    className={`preset-btn ${compareMode === 'side' ? 'active' : ''}`}
                    aria-pressed={compareMode === 'side'}
                    onClick={() => setCompareMode('side')}
                  >
                    Side by Side
                  </button>
                </div>

                {compareMode === 'swipe' ? (
                  <div key={`compare-swipe-${resolvedActiveIndex}`} className={`swipe-wrap ${compareAnimClass}`}>
                    <div className={`phone-bezel phone-bezel-swipe ${isLandscape ? 'landscape' : ''}`}>
                      <div
                        ref={swipeStageRef}
                        className="phone-screen swipe-screen"
                        role="slider"
                        tabIndex={0}
                        aria-label="Before and after split comparison slider"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={splitPct}
                        onPointerDown={(event) => {
                          swipeDraggingRef.current = true
                          event.currentTarget.setPointerCapture(event.pointerId)
                          updateSplitFromClientX(event.clientX)
                        }}
                        onPointerMove={(event) => {
                          if (!swipeDraggingRef.current) return
                          updateSplitFromClientX(event.clientX)
                        }}
                        onPointerUp={(event) => {
                          swipeDraggingRef.current = false
                          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                            event.currentTarget.releasePointerCapture(event.pointerId)
                          }
                        }}
                        onPointerCancel={() => {
                          swipeDraggingRef.current = false
                        }}
                        onKeyDown={(event) => {
                          const step = event.shiftKey ? 10 : 2
                          if (event.key === 'ArrowLeft') {
                            event.preventDefault()
                            setSplitPct((prev) => Math.max(0, prev - step))
                          } else if (event.key === 'ArrowRight') {
                            event.preventDefault()
                            setSplitPct((prev) => Math.min(100, prev + step))
                          } else if (event.key === 'Home') {
                            event.preventDefault()
                            setSplitPct(0)
                          } else if (event.key === 'End') {
                            event.preventDefault()
                            setSplitPct(100)
                          }
                        }}
                      >
                        <div className="swipe-layer swipe-layer-after">
                          {renderBezelScreen(
                            activeSlot?.previewUrl ?? null,
                            `Custom boot logo preview for #${resolvedActiveIndex}`,
                            'Stage replacement image to compare',
                          )}
                        </div>
                        <div
                          className="swipe-layer swipe-layer-before"
                          style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                        >
                          {renderBezelScreen(
                            thumbnails[resolvedActiveIndex] ?? null,
                            activeMeta
                              ? `Original image for entry #${resolvedActiveIndex}: ${activeMeta.label}`
                              : 'Original image',
                            'Rendering preview...',
                          )}
                        </div>

                        <span className="swipe-tag swipe-tag-before">Before</span>
                        <span className="swipe-tag swipe-tag-after">After</span>

                        <div
                          className="swipe-divider"
                          style={{ left: `${splitPct}%` }}
                          aria-hidden="true"
                        >
                          <div className="swipe-handle">
                            <ChevronLeftIcon width={12} height={12} />
                            <ChevronRightIcon width={12} height={12} />
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="compare-caption mono">
                      Before {splitPct}% · After {100 - splitPct}%
                    </div>
                  </div>
                ) : (
                  <div
                    key={`compare-pair-${resolvedActiveIndex}`}
                    className={`phone-bezel-compare ${compareAnimClass}`}
                  >
                    <div className="compare-pane compare-pane-before">
                      <div className={`phone-bezel ${isLandscape ? 'landscape' : ''}`}>
                        <div className="phone-screen">
                          {renderBezelScreen(
                            thumbnails[resolvedActiveIndex] ?? null,
                            activeMeta
                              ? `Original image for entry #${resolvedActiveIndex}: ${activeMeta.label}`
                              : 'Original image',
                            'Rendering preview...',
                          )}
                        </div>
                      </div>
                      <div className="compare-caption">Before</div>
                    </div>

                    <div className="compare-pane compare-pane-after">
                      <div className={`phone-bezel ${isLandscape ? 'landscape' : ''}`}>
                        <div className="phone-screen">
                          {renderBezelScreen(
                            activeSlot?.previewUrl ?? null,
                            `Custom boot logo preview for #${resolvedActiveIndex}`,
                            'No replacement image staged for this slot',
                          )}
                        </div>
                      </div>
                      <div className="compare-caption">After</div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div
                key="carousel-stage"
                className={`phone-bezel phone-bezel-carousel ${isLandscape ? 'landscape' : ''}`}
                style={carouselBoxStyle}
              >
                <div ref={carouselHostRef} className="phone-screen md3-carousel-stage" />
              </div>
            )}

            <div className="carousel-nav-row">
              {carouselIndices.length > 1 && (
                <button
                  ref={rippleRef}
                  type="button"
                  className="carousel-arrow-btn"
                  aria-label="Previous screen"
                  disabled={resolvedPosition <= 0}
                  onClick={() => {
                    if (resolvedPosition > 0) {
                      selectEntry(carouselIndices[resolvedPosition - 1])
                    }
                  }}
                >
                  <ChevronLeftIcon />
                </button>
              )}

              <div className="carousel-meta-pill">
                <span className="mono carousel-meta-idx">
                  #{String(resolvedActiveIndex).padStart(2, '0')}
                </span>
                <span className="carousel-meta-name">{activeMeta?.label ?? 'Entry'}</span>
                {activeSlot && <span className="entry-edited-badge">Edited</span>}
                {carouselIndices.length > 1 && (
                  <span className="carousel-counter mono">
                    {resolvedPosition + 1}/{carouselIndices.length}
                  </span>
                )}
              </div>

              {carouselIndices.length > 1 && (
                <button
                  ref={rippleRef}
                  type="button"
                  className="carousel-arrow-btn"
                  aria-label="Next screen"
                  disabled={resolvedPosition >= carouselIndices.length - 1}
                  onClick={() => {
                    if (resolvedPosition < carouselIndices.length - 1) {
                      selectEntry(carouselIndices[resolvedPosition + 1])
                    }
                  }}
                >
                  <ChevronRightIcon />
                </button>
              )}
            </div>

            {carouselIndices.length > 1 && (
              <div
                ref={railRef}
                className="carousel-thumbs-rail"
                role="tablist"
                aria-label="Focused and edited screens"
              >
                {carouselIndices.map((entryIdx) => {
                  const thumbUrl = stagedSlots[entryIdx]?.previewUrl ?? thumbnails[entryIdx]
                  const isActive = resolvedActiveIndex === entryIdx
                  const isThumbEdited = Boolean(stagedSlots[entryIdx])
                  const idxStr = String(entryIdx).padStart(2, '0')
                  const meta = entries[entryIdx]
                  return (
                    <button
                      key={entryIdx}
                      ref={rippleRef}
                      data-thumb-idx={entryIdx}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-label={`Preview selected entry #${idxStr}: ${meta?.label ?? 'Frame'}${isThumbEdited ? ', edited' : ''}`}
                      className={`carousel-thumb-item ${isActive ? 'active' : ''}`}
                      onClick={() => selectEntry(entryIdx)}
                    >
                      <span className="carousel-thumb-frame">
                        {thumbUrl ? (
                          <img src={thumbUrl} alt="" width={36} height={78} decoding="async" />
                        ) : (
                          <span className="carousel-thumb-fallback mono">#{idxStr}</span>
                        )}
                      </span>
                      <span className="carousel-thumb-idx mono">
                        #{idxStr}
                        {isThumbEdited && <span className="carousel-edited-dot" aria-hidden="true" />}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="control-stack">
        <div className="connected-stack">
          <div className="connected-card field-group">
            <label htmlFor="custom-image-file" className="field-label">
              1. Replacement Image (PNG, JPG, WEBP, BMP)
            </label>
            <input
              ref={imageInputRef}
              id="custom-image-file"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/bmp"
              aria-label="Choose replacement image in PNG, JPG, WEBP, or BMP format"
              tabIndex={-1}
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) onPickCustomImage(file)
                event.target.value = ''
              }}
            />
            <div className="file-picker-row">
              <Button
                variant="tonal"
                shape="square"
                disabled={selectedIndices.length === 0 && resolvedActiveIndex === null}
                onClick={() => imageInputRef.current?.click()}
              >
                <span className="btn-label-row">
                  <ImageIcon width={18} height={18} />
                  <span>{activeSlot ? 'Replace Image' : 'Choose Image'}</span>
                </span>
              </Button>
              {(() => {
                const revertSelectedTargets = selectedIndices.filter((idx) => Boolean(stagedSlots[idx]))
                const targets =
                  revertSelectedTargets.length > 0
                    ? revertSelectedTargets
                    : activeSlot && resolvedActiveIndex !== null
                      ? [resolvedActiveIndex]
                      : []
                if (targets.length === 0) return null
                return (
                  <Button
                    size="xs"
                    variant="text"
                    shape="round"
                    onClick={() => onRevertSlots(targets)}
                  >
                    <span className="btn-label-row">
                      <RevertIcon width={15} height={15} />
                      <span>{targets.length > 1 ? `Revert (${targets.length})` : 'Revert'}</span>
                    </span>
                  </Button>
                )
              })()}
              <span className="file-meta-line">
                {selectedIndices.length > 1
                  ? `Bulk applies to ${selectedIndices.length} screens (${selectedIndices.map((i) => `#${String(i).padStart(2, '0')}`).join(', ')})`
                  : activeSlot
                    ? `${activeSlot.file.name} (#${String(resolvedActiveIndex).padStart(2, '0')})`
                    : resolvedActiveIndex !== null
                      ? `Applies to #${String(resolvedActiveIndex).padStart(2, '0')}`
                      : 'Select 1 or more screens from gallery'}
              </span>
            </div>
          </div>

          {activeMeta?.overlaySpec && activeMeta.overlaySpec.candidates.length > 1 && (
            <div className="connected-card field-group">
              <div className="field-header-row">
                <span className="field-label">Overlay Geometry (Exact Raw Factor Pairs)</span>
                <span className="mono field-value-pill">
                  {activeMeta.overlaySpec.width}×{activeMeta.overlaySpec.height} px
                </span>
              </div>
              <div className="overlay-dim-chips">
                {activeMeta.overlaySpec.candidates.slice(0, 6).map((cand) => {
                  const isCurrent =
                    cand.width === activeMeta.overlaySpec?.width &&
                    cand.height === activeMeta.overlaySpec?.height
                  return (
                    <button
                      key={`${cand.width}x${cand.height}`}
                      ref={rippleRef}
                      type="button"
                      className={`preset-btn mono ${isCurrent ? 'active' : ''}`}
                      onClick={() =>
                        onOverlayDimensionChange(activeMeta.index, cand.width, cand.height)
                      }
                    >
                      {cand.width}×{cand.height}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <div className="connected-card field-group">
            <span className="field-label">2. Aspect Fit Mode</span>
            <ButtonGroup
              kind="connected"
              selection="single"
              required
              variant="tonal"
              shape="round"
              className="connected-group-tight"
              aria-label="Aspect fit mode"
              value={fitMode}
              onChange={(event) => {
                const next = event.detail?.value
                if (typeof next === 'string') onFitChange(next as FitMode)
              }}
            >
              <ButtonGroupItem value="contain" label="Contain" />
              <ButtonGroupItem value="cover" label="Cover" />
              <ButtonGroupItem value="stretch" label="Stretch" />
            </ButtonGroup>
          </div>

          <div className="connected-card field-group">
            <div className="field-header-row">
              <span className="field-label">3. Scale / Padding &amp; Rotation</span>
              <div className="field-header-right">
                <span className="mono field-value-pill">
                  {scalePct}% · {rotateDeg}°
                </span>
                {(scalePct !== 100 || rotateDeg !== 0) && (
                  <button
                    ref={rippleRef}
                    type="button"
                    className="preset-btn"
                    onClick={() => {
                      onScaleCommit(100)
                      onRotateChange(0)
                    }}
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div className="slider-wrap">
              <Slider
                min={25}
                max={150}
                step={5}
                value={scalePct}
                showValue
                aria-label="Image scale and padding percentage"
                onInput={(event) => {
                  const val = event.detail?.value
                  if (typeof val === 'number') onScaleInput(val)
                }}
                onChange={(event) => {
                  const val = event.detail?.value
                  if (typeof val === 'number') onScaleCommit(val)
                }}
              />
            </div>

            <ButtonGroup
              kind="connected"
              selection="single"
              required
              variant="tonal"
              shape="round"
              className="connected-group-tight"
              aria-label="Clockwise image rotation"
              value={String(rotateDeg)}
              onChange={(event) => {
                const next = Number(event.detail?.value)
                if (next === 0 || next === 90 || next === 180 || next === 270) {
                  onRotateChange(next)
                }
              }}
            >
              <ButtonGroupItem value="0" label="0°" />
              <ButtonGroupItem value="90" label="90°" />
              <ButtonGroupItem value="180" label="180°" />
              <ButtonGroupItem value="270" label="270°" />
            </ButtonGroup>
          </div>

          <div className="connected-card field-group field-group-spacious">
            <label htmlFor="bg-hex-input" className="field-label">
              4. Canvas Background Color (6-Digit Hex)
            </label>
            <ButtonGroup
              kind="connected"
              selection="single"
              variant="tonal"
              shape="round"
              className="connected-group-tight"
              aria-label="Quick background color presets"
              value={bgHexInput.trim().replace(/^#/, '').toUpperCase()}
              onChange={(event) => {
                const next = event.detail?.value
                if (typeof next === 'string') onBgHexChange(next)
              }}
            >
              {BG_SWATCHES.map((swatch) => (
                <ButtonGroupItem
                  key={swatch.value}
                  value={swatch.value}
                  label={swatch.label}
                  icon={swatchIconMarkup(swatch.hex)}
                />
              ))}
            </ButtonGroup>
            <div className="hex-input-spacer">
              <TextField
                id="bg-hex-input"
                variant="outlined"
                label="Hex Code (with or without #)"
                value={bgHexInput}
                placeholder="000000"
                supportingText={bgHexError ?? 'Fills the canvas behind transparent images or Contain mode.'}
                error={Boolean(bgHexError)}
                onInput={(event) => onBgHexChange(event.detail?.value ?? '')}
              />
            </div>
          </div>
        </div>

        <div className="connected-stack">
          <div className="connected-card connected-row">
            <span>Focused slot</span>
            <strong className="mono">
              {resolvedActiveIndex !== null
                ? `#${String(resolvedActiveIndex).padStart(2, '0')} · ${
                    activeSlot?.zlibBlob
                      ? `${activeSlot.zlibBlob.length.toLocaleString()} B`
                      : activeSlot?.isEncoding
                        ? 'Encoding...'
                        : `${(activeMeta?.zsize ?? 0).toLocaleString()} B (stock)`
                  }`
                : 'None selected'}
            </strong>
          </div>
          <div className="connected-card connected-row">
            <span>Staged changes</span>
            <strong className="mono">
              {stagedCount > 0
                ? `${stagedCount} (${stagedIndices.map((i) => `#${String(i).padStart(2, '0')}`).join(', ')})`
                : '0 entries'}
            </strong>
          </div>
          <div className="connected-card connected-row highlight">
            <span>Total payload</span>
            <strong
              className="mono payload-value"
              style={{ color: overLimit ? 'var(--mtrl-sys-color-error)' : undefined }}
            >
              {estimatedTotalBytes.toLocaleString()}
              {payloadBudgetBytes !== null ? ` / ${payloadBudgetBytes.toLocaleString()} B` : ' B (uncapped)'}
            </strong>
          </div>
        </div>

        <div className="cta-stack">
          <Button
            ref={buildButtonRef as never}
            variant="filled"
            shape="square"
            className="full-width-control"
            disabled={
              anyEncoding ||
              Boolean(bgHexError) ||
              stagedCount === 0 ||
              overLimit
            }
            onClick={onOpenBuildConfirm}
          >
            <span className="btn-label-row">
              <DownloadIcon width={18} height={18} />
              <span>Build & Download logo_custom.bin</span>
            </span>
          </Button>

          <Button
            variant="tonal"
            shape="round"
            className="full-width-control"
            disabled={!hasDecodable}
            onClick={onExportZip}
          >
            Export All Screens (.zip PNG)
          </Button>
        </div>
      </div>
      </div>
    </aside>
  )
})
