import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import { createCarousel, type CarouselComponent, type CarouselSlide } from 'material/components/carousel'
import { Button, ButtonGroup, ButtonGroupItem, TextField } from 'material/react'
import {
  type FitMode,
  type LogoEntryMeta,
  type ScreenSpec,
} from '../lib/mtkLogo'
import type { SlotReplacement } from '../App'
import { rippleRef } from '../lib/useRipple'
import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon, ImageIcon, RevertIcon, SlidersIcon } from './Icons'

export type PreviewTab = 'after' | 'before' | 'compare'

interface LogoCustomizerProps {
  selectedIndices: number[]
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
): HTMLElement {
  const frame = document.createElement('div')
  frame.className = 'md3-slide-screen'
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
  const selectedIndicesKey = selectedIndices.join(',')
  const resolvedActiveIndex =
    activeEntryIndex !== null && selectedIndices.includes(activeEntryIndex)
      ? activeEntryIndex
      : (selectedIndices[0] ?? null)
  const resolvedPosition =
    resolvedActiveIndex !== null ? selectedIndices.indexOf(resolvedActiveIndex) : -1
  const activeMeta = resolvedActiveIndex !== null ? entries[resolvedActiveIndex] : undefined
  const activeSlot = resolvedActiveIndex !== null ? stagedSlots[resolvedActiveIndex] : undefined

  const latestRef = useRef({
    selectedIndices,
    entries,
    thumbnails,
    stagedSlots,
    previewTab,
    resolvedPosition,
    onActiveEntryChange,
  })
  latestRef.current = {
    selectedIndices,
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
      content: buildCarouselSlideNode(displaySrc, altText, 'Rendering preview...'),
    }
  }

  // Mount and rebuild official Material 3 Carousel when selection list or Compare toggle changes
  useEffect(() => {
    const host = carouselHostRef.current
    if (!host || previewTab === 'compare' || selectedIndices.length === 0) {
      carouselRef.current?.destroy()
      carouselRef.current = null
      return
    }

    const slides = selectedIndices.map((idx) => buildSlideForEntry(idx))
    const initialSlide = Math.max(0, latestRef.current.resolvedPosition)
    const instance = createCarousel({
      variant: 'full-screen',
      gap: 8,
      padding: 0,
      cornerRadius: isLandscape ? 14 : 20,
      initialSlide,
      ariaLabel: 'Selected entries preview carousel',
      slides,
    })

    instance.on('change', ({ value }) => {
      const targetIdx = latestRef.current.selectedIndices[value]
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
  }, [selectedIndicesKey, previewTab === 'compare', screen.width, screen.height])

  // Refresh slide DOM contents cleanly in-place when decoded thumbnails or per-slot custom images update
  useEffect(() => {
    const instance = carouselRef.current
    if (!instance || previewTab === 'compare') return
    selectedIndices.forEach((entryIdx, pos) => {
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
  }, [resolvedActiveIndex, selectedIndicesKey])

  const renderBezelScreen = (url: string | null, altText: string, fallbackText: string) =>
    url ? (
      <img src={url} alt={altText} width={screen.width} height={screen.height} />
    ) : (
      <span className="overlay-placeholder">{fallbackText}</span>
    )

  const selectedLabel =
    selectedIndices.length > 0
      ? selectedIndices.map((idx) => `#${String(idx).padStart(2, '0')}`).join(', ')
      : 'No target selected'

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
            Screen Editor & Preview ({screen.width}×{screen.height})
          </h2>
          <div className="profile-trigger-row">
            <div className="file-meta-line">
              Target: {selectedLabel} · {screen.pixelFormat.toUpperCase()}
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

        {selectedIndices.length === 0 || resolvedActiveIndex === null ? (
          <div key="empty-stage" className={`phone-bezel ${isLandscape ? 'landscape' : ''}`}>
            <div className="phone-screen">
              <span className="overlay-placeholder">Select an entry from the gallery</span>
            </div>
          </div>
        ) : (
          <div key="active-stage" style={{ display: 'contents' }}>
            {previewTab === 'compare' ? (
              <div key="compare-stage" className="compare-stage-wrap">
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
              {selectedIndices.length > 1 && (
                <button
                  ref={rippleRef}
                  type="button"
                  className="carousel-arrow-btn"
                  aria-label="Previous selected entry"
                  disabled={resolvedPosition <= 0}
                  onClick={() => {
                    if (resolvedPosition > 0) {
                      selectEntry(selectedIndices[resolvedPosition - 1])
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
                {selectedIndices.length > 1 && (
                  <span className="carousel-counter mono">
                    {resolvedPosition + 1}/{selectedIndices.length}
                  </span>
                )}
              </div>

              {selectedIndices.length > 1 && (
                <button
                  ref={rippleRef}
                  type="button"
                  className="carousel-arrow-btn"
                  aria-label="Next selected entry"
                  disabled={resolvedPosition >= selectedIndices.length - 1}
                  onClick={() => {
                    if (resolvedPosition < selectedIndices.length - 1) {
                      selectEntry(selectedIndices[resolvedPosition + 1])
                    }
                  }}
                >
                  <ChevronRightIcon />
                </button>
              )}
            </div>

            {selectedIndices.length > 1 && (
              <div
                ref={railRef}
                className="carousel-thumbs-rail"
                role="tablist"
                aria-label="Selected target entries"
              >
                {selectedIndices.map((entryIdx) => {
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
                disabled={selectedIndices.length === 0}
                onClick={() => imageInputRef.current?.click()}
              >
                <span className="btn-label-row">
                  <ImageIcon width={18} height={18} />
                  <span>{activeSlot ? 'Replace Image' : 'Choose Image'}</span>
                </span>
              </Button>
              {activeSlot && resolvedActiveIndex !== null && (
                <Button
                  size="xs"
                  variant="text"
                  shape="round"
                  onClick={() => {
                    const revertTargets = selectedIndices.filter(
                      (idx) => stagedSlots[idx]?.file === activeSlot.file,
                    )
                    onRevertSlots(revertTargets.length > 0 ? revertTargets : [resolvedActiveIndex])
                  }}
                >
                  <span className="btn-label-row">
                    <RevertIcon width={15} height={15} />
                    <span>Revert</span>
                  </span>
                </Button>
              )}
              <span className="file-meta-line">
                {activeSlot
                  ? `${activeSlot.file.name} (${selectedIndices.length > 1 ? `applied to ${selectedIndices.length} selected` : `#${String(resolvedActiveIndex).padStart(2, '0')}`})`
                  : selectedIndices.length > 0
                    ? `Applies to ${selectedIndices.map((i) => `#${String(i).padStart(2, '0')}`).join(', ')}`
                    : 'Select an entry from gallery'}
              </span>
            </div>
          </div>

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

          <div className="connected-card field-group field-group-spacious">
            <label htmlFor="bg-hex-input" className="field-label">
              3. Canvas Background Color (6-Digit Hex)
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
            disabled={selectedIndices.length === 0}
            onClick={onExportZip}
          >
            Export Selected (.zip PNG)
          </Button>
        </div>
      </div>
      </div>
    </aside>
  )
})
