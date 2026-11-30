import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Button, Chip, Chips, Switch } from 'material/react'
import type { LogoEntryMeta, ScreenSpec } from '../lib/mtkLogo'
import type { SlotReplacement } from '../App'
import { rippleRef } from '../lib/useRipple'
import { CheckIcon, DownloadIcon, RevertIcon } from './Icons'

export type FilterTab = 'fullscreen' | 'key' | 'all'

interface EntryGalleryProps {
  fileName: string
  entries: LogoEntryMeta[]
  screen: ScreenSpec
  bootTargets: number[]
  keyIndices: number[]
  lastFullscreenIndex: number | null
  thumbnails: Record<number, string>
  stagedSlots: Record<number, SlotReplacement>
  stagedCount: number
  selectedIndices: number[]
  bulkEditMode: boolean
  filterTab: FilterTab
  hiddenOnMobile: boolean
  onFilterChange: (tab: FilterTab) => void
  onSelectPreset: (preset: 'boot' | 'final') => void
  onSelectCard: (index: number) => void
  onToggleBulkEdit: (enabled: boolean) => void
  onSelectAllFullscreen: () => void
  onDownloadSinglePng: (index: number) => void
  onRevertEntry: (index: number) => void
  onRevertAll: () => void
}

function isSameSelection(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false
  const sortedA = [...a].sort((x, y) => x - y)
  const sortedB = [...b].sort((x, y) => x - y)
  return sortedA.every((val, idx) => val === sortedB[idx])
}

export const EntryGallery = memo(function EntryGallery({
  fileName,
  entries,
  screen,
  bootTargets,
  keyIndices,
  lastFullscreenIndex,
  thumbnails,
  stagedSlots,
  stagedCount,
  selectedIndices,
  bulkEditMode,
  filterTab,
  hiddenOnMobile,
  onFilterChange,
  onSelectPreset,
  onSelectCard,
  onToggleBulkEdit,
  onSelectAllFullscreen,
  onDownloadSinglePng,
  onRevertEntry,
  onRevertAll,
}: EntryGalleryProps) {
  const fullscreenCount = entries.filter((e) => e.isFullscreen).length
  const keySet = new Set(keyIndices)
  const keyEntries = entries.filter((e) => keySet.has(e.index))

  const visibleEntries = entries.filter((entry) => {
    if (filterTab === 'fullscreen') return entry.isFullscreen
    if (filterTab === 'key') return keySet.has(entry.index)
    return true
  })

  const trailingPreset =
    lastFullscreenIndex !== null && !bootTargets.includes(lastFullscreenIndex)
      ? [lastFullscreenIndex]
      : []

  const bootActive = bootTargets.length > 0 && isSameSelection(selectedIndices, bootTargets)
  const finalActive = trailingPreset.length > 0 && isSameSelection(selectedIndices, trailingPreset)
  const activePresetValue = bootActive ? 'boot' : finalActive ? 'final' : ''

  const gridRef = useRef<HTMLDivElement | null>(null)
  const [gridCols, setGridCols] = useState(2)

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return

    const syncCols = () => {
      const tracks = getComputedStyle(grid).gridTemplateColumns.trim()
      if (!tracks || tracks === 'none') return
      const count = tracks.split(/\s+/).length
      if (count > 0) {
        setGridCols((prev) => (prev === count ? prev : count))
      }
    }

    syncCols()
    const observer = new ResizeObserver(syncCols)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [hiddenOnMobile, visibleEntries.length])

  const aspectStyle = {
    '--screen-aspect': `${screen.width} / ${screen.height}`,
  } as CSSProperties

  return (
    <section
      className={`panel-surface gallery-panel ${hiddenOnMobile ? 'mobile-hidden' : ''}`}
      aria-labelledby="gallery-heading"
    >
      <div className="panel-header-row">
        <div>
          <h2 id="gallery-heading" className="panel-title">
            Container Entries
          </h2>
          <div className="file-meta-line mono">
            {fileName} · {entries.length} {entries.length === 1 ? 'entry' : 'entries'} ({fullscreenCount} fullscreen · {screen.width}×{screen.height})
          </div>
        </div>
      </div>

      <div className="panel-scroll-body">
        <div className="connected-stack gallery-controls-stack">
        <div className="connected-card">
          <Chips
            selection="single"
            selectionRequired
            aria-label="Filter image entries"
            value={filterTab}
            onChange={(event) => {
              const raw = event.detail?.value
              const next = Array.isArray(raw) ? raw[0] : raw
              if (next === 'fullscreen' || next === 'key' || next === 'all') {
                onFilterChange(next)
              }
            }}
          >
            <Chip value="fullscreen" variant="filter" label={`Fullscreen (${fullscreenCount})`} />
            <Chip value="key" variant="filter" label={`Boot & Key (${keyEntries.length})`} />
            <Chip value="all" variant="filter" label={`All (${entries.length})`} />
          </Chips>
        </div>

        {(bootTargets.length > 0 || trailingPreset.length > 0) && (
          <div className="connected-card preset-bar-card">
            <Chips
              selection="single"
              className="preset-chips-inline"
              aria-label="Target selection presets"
              value={activePresetValue}
              onChange={(event) => {
                const raw = event.detail?.value
                const val = Array.isArray(raw) ? raw[0] : raw
                if (val === 'boot' || val === 'final') {
                  onSelectPreset(val)
                }
              }}
            >
              {bootTargets.length > 0 && (
                <Chip
                  value="boot"
                  variant="filter"
                  label={
                    bootTargets.length > 1
                      ? `Boot Logo (${bootTargets.join(' + ')})`
                      : `Boot Logo (${bootTargets[0]})`
                  }
                />
              )}
              {trailingPreset.length > 0 && (
                <Chip
                  value="final"
                  variant="filter"
                  label={
                    entries.length >= 60 && trailingPreset[0] === 60
                      ? 'Fastboot (60)'
                      : `Final Frame (${trailingPreset[0]})`
                  }
                />
              )}
            </Chips>
          </div>
        )}

        <div className={`connected-card bulk-edit-card ${bulkEditMode ? 'active' : ''}`}>
          <div className="bulk-toolbar-row">
            <label className="bulk-toggle-wrap">
              <Switch
                checked={bulkEditMode}
                aria-label="Bulk edit multiple screens"
                onChange={(event) => onToggleBulkEdit(Boolean(event.detail?.checked))}
              />
              <span className="bulk-toggle-copy">
                <span className="bulk-toggle-title">Bulk Edit</span>
                <span className="file-meta-line">
                  {bulkEditMode
                    ? `Multi-select (${selectedIndices.length} targeted)`
                    : 'Tap card to edit 1 screen'}
                </span>
              </span>
            </label>
            <div className="bulk-toolbar-actions">
              <Button
                size="xs"
                variant="tonal"
                className="bulk-action-start"
                aria-label="Select all fullscreen screens for bulk editing"
                disabled={fullscreenCount === 0}
                onClick={onSelectAllFullscreen}
              >
                Select All
              </Button>
              <Button
                size="xs"
                variant="tonal"
                className="bulk-action-end"
                disabled={stagedCount === 0}
                onClick={onRevertAll}
              >
                {stagedCount > 0 ? `Revert All (${stagedCount})` : 'Revert All'}
              </Button>
            </div>
          </div>
        </div>
      </div>

      {visibleEntries.length === 0 ? (
        <div className="filtered-empty-box" role="status">
          <p className="state-desc">
            No image entries match the active {screen.width}×{screen.height} {screen.pixelFormat.toUpperCase()} profile. Switch to All to inspect container byte sizes or adjust Screen Profile.
          </p>
          <div>
            <Button variant="tonal" shape="round" onClick={() => onFilterChange('all')}>
              Show All ({entries.length})
            </Button>
          </div>
        </div>
      ) : (
        <div ref={gridRef} className="entry-grid" style={aspectStyle}>
          {visibleEntries.map((entry, idx) => {
            const isDecodable = entry.isFullscreen || Boolean(entry.overlaySpec)
            const isSelected = selectedIndices.includes(entry.index)
            const staged = stagedSlots[entry.index]
            const isStaged = Boolean(staged)
            const thumbUrl = staged?.previewUrl ?? thumbnails[entry.index]
            const hexOffset = `0x${entry.offset.toString(16).padStart(6, '0')}`
            const idxStr = String(entry.index).padStart(2, '0')
            const colPos = gridCols > 1 ? idx % gridCols : 0
            const isRowStart = colPos === 0
            const isRowEnd = gridCols <= 1 || colPos === gridCols - 1 || idx === visibleEntries.length - 1
            const posClass =
              isRowStart && isRowEnd
                ? 'pos-solo'
                : isRowStart
                  ? 'pos-start'
                  : isRowEnd
                    ? 'pos-end'
                    : 'pos-mid'

            const cardWidth = entry.isFullscreen
              ? screen.width
              : (entry.overlaySpec?.width ?? screen.width)
            const cardHeight = entry.isFullscreen
              ? screen.height
              : (entry.overlaySpec?.height ?? screen.height)

            return (
              <article
                key={entry.index}
                className={`entry-card ${posClass} ${isSelected ? 'selected' : ''} ${isStaged ? 'staged' : ''}`}
              >
                <button
                  ref={rippleRef}
                  type="button"
                  className="entry-select-btn"
                  disabled={!isDecodable}
                  aria-pressed={isSelected}
                  aria-label={
                    entry.isFullscreen
                      ? `${bulkEditMode ? 'Toggle' : 'Select'} entry #${idxStr} (${entry.label})${isStaged ? ', edited' : ''}`
                      : entry.overlaySpec
                        ? `${bulkEditMode ? 'Toggle' : 'Select'} small overlay #${idxStr} (${entry.overlaySpec.width} by ${entry.overlaySpec.height})${isStaged ? ', edited' : ''}`
                        : `Entry #${idxStr} (${entry.label}, ${entry.rawSize} bytes raw), could not infer pixel dimensions`
                  }
                  onClick={() => onSelectCard(entry.index)}
                >
                  <div className="entry-top-row">
                    <span className="entry-idx-tag mono">
                      #{idxStr} · {hexOffset}
                    </span>
                    {isDecodable && (
                      <span className="entry-top-actions">
                        {isStaged && <span className="entry-edited-badge">Edited</span>}
                        <span className="entry-check-pill" aria-hidden="true">
                          {isSelected ? <CheckIcon /> : null}
                        </span>
                      </span>
                    )}
                  </div>

                  <div className={`entry-thumb-box ${!entry.isFullscreen && entry.overlaySpec ? 'is-overlay' : ''}`}>
                    {isDecodable ? (
                      thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={`Preview of entry #${idxStr}: ${entry.label}`}
                          width={270}
                          height={Math.max(1, Math.round((270 * cardHeight) / cardWidth))}
                          decoding="async"
                        />
                      ) : (
                        <span className="overlay-placeholder">Rendering preview...</span>
                      )
                    ) : (
                      <span className="overlay-placeholder mono">
                        Raw Table
                        <br />
                        {entry.rawSize.toLocaleString()} B
                      </span>
                    )}
                  </div>

                  <div className="entry-role">{entry.label}</div>
                  <div className="entry-bytes mono">
                    {staged
                      ? staged.zlibBlob
                        ? `zlib ${staged.zlibBlob.length.toLocaleString()} B`
                        : 'Encoding...'
                      : entry.overlaySpec
                        ? `${entry.overlaySpec.width}×${entry.overlaySpec.height} · zlib ${entry.zsize.toLocaleString()} B`
                        : `zlib ${entry.zsize.toLocaleString()} B`}
                    {!staged && entry.matchesPrimaryBoot && entry.index !== 0 ? ' · Matches #00' : ''}
                  </div>
                </button>

                {isDecodable && (
                  <div className="entry-card-footer">
                    <button
                      ref={rippleRef}
                      type="button"
                      className="mini-action-btn"
                      aria-label={`Download entry #${idxStr} as PNG`}
                      onClick={() => onDownloadSinglePng(entry.index)}
                    >
                      <DownloadIcon width={16} height={16} />
                      <span>PNG</span>
                    </button>
                    {isStaged && (
                      <button
                        ref={rippleRef}
                        type="button"
                        className="mini-action-btn mini-revert-btn"
                        title={`Revert #${idxStr} to original frame`}
                        aria-label={`Revert entry #${idxStr} to original`}
                        onClick={() => onRevertEntry(entry.index)}
                      >
                        <RevertIcon width={16} height={16} />
                      </button>
                    )}
                  </div>
                )}
              </article>
            )
          })}
          </div>
        )}
      </div>
    </section>
  )
})
