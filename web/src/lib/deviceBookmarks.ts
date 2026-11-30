import type { PixelFormat } from './mtkLogo'

const STORAGE_KEY = 'patternblue.deviceBookmarks.v1'

export interface DeviceBookmark {
  id: string
  name: string
  width: number
  height: number
  pixelFormat: PixelFormat
  budgetKey: string
}

function writeBookmarks(items: DeviceBookmark[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
  } catch {
    // Ignore storage quota or private-browsing blocks cleanly.
  }
}

export function loadDeviceBookmarks(): DeviceBookmark[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is DeviceBookmark =>
        typeof item?.id === 'string' &&
        typeof item?.name === 'string' &&
        typeof item?.width === 'number' &&
        typeof item?.height === 'number' &&
        (item?.pixelFormat === 'bgra32' || item?.pixelFormat === 'rgb565') &&
        typeof item?.budgetKey === 'string',
    )
  } catch {
    return []
  }
}

export function saveDeviceBookmark(
  existing: DeviceBookmark[],
  input: Omit<DeviceBookmark, 'id'>,
): DeviceBookmark[] {
  const cleanName = input.name.trim()
  if (!cleanName) return existing
  const next: DeviceBookmark[] = [
    {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      width: input.width,
      height: input.height,
      pixelFormat: input.pixelFormat,
      budgetKey: input.budgetKey,
    },
    ...existing.filter((item) => item.name.toLowerCase() !== cleanName.toLowerCase()),
  ]
  writeBookmarks(next)
  return next
}

export function deleteDeviceBookmark(existing: DeviceBookmark[], id: string): DeviceBookmark[] {
  const next = existing.filter((item) => item.id !== id)
  writeBookmarks(next)
  return next
}
