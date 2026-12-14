import { BrowserWindow, desktopCapturer, ipcMain, screen, session } from 'electron'
import type { AppSettings, DisplayInfo, ScreenCaptureResult } from '../../shared/types'

export function setupSystemAudioLoopback(): void {
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 1, height: 1 }
        })
        if (sources.length > 0) {
          callback({ video: sources[0], audio: 'loopback' })
        } else {
          callback(null)
        }
      } catch (err) {
        console.error('[audioHandlers] Loopback capture setup failed:', err)
        callback(null)
      }
    },
    { useSystemPicker: false }
  )
}

export function listConnectedDisplays(mainWin: BrowserWindow | null): DisplayInfo[] {
  const all = screen.getAllDisplays()
  const primaryId = String(screen.getPrimaryDisplay().id)
  const targetPoint =
    mainWin && !mainWin.isDestroyed()
      ? mainWin.getBounds()
      : screen.getCursorScreenPoint()
  const currentId = String(screen.getDisplayNearestPoint(targetPoint).id)

  return all.map((d, idx) => {
    const id = String(d.id)
    const isPrimary = id === primaryId
    return {
      id,
      label: d.label?.trim() || `Display ${idx + 1}${isPrimary ? ' (Primary)' : ''}`,
      width: Math.round(d.bounds.width),
      height: Math.round(d.bounds.height),
      isPrimary,
      isCurrent: id === currentId
    }
  })
}

export async function captureActiveScreenDataUrl(
  mainWin: BrowserWindow | null,
  options?: { maxWidth?: number; format?: 'png' | 'jpeg'; displayId?: string }
): Promise<ScreenCaptureResult> {
  const allDisplays = screen.getAllDisplays()
  let display =
    mainWin && !mainWin.isDestroyed()
      ? screen.getDisplayNearestPoint(mainWin.getBounds())
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())

  if (options?.displayId === 'cursor') {
    display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  } else if (
    options?.displayId &&
    options.displayId !== 'active'
  ) {
    const found = allDisplays.find((d) => String(d.id) === options.displayId)
    if (found) display = found
  }

  const rawWidth = Math.round(display.bounds.width * display.scaleFactor)
  const rawHeight = Math.round(display.bounds.height * display.scaleFactor)
  const maxWidth = options?.maxWidth ?? rawWidth
  const scale = rawWidth > maxWidth ? maxWidth / rawWidth : 1
  const width = Math.max(1, Math.round(rawWidth * scale))
  const height = Math.max(1, Math.round(rawHeight * scale))

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width, height }
  })

  if (sources.length === 0) {
    throw new Error('No screen capture source returned by Electron desktopCapturer.')
  }

  const matched =
    sources.find((s) => s.display_id === String(display.id)) ?? sources[0]

  const format = options?.format ?? 'jpeg'
  const dataUrl =
    format === 'png'
      ? `data:image/png;base64,${matched.thumbnail.toPNG().toString('base64')}`
      : `data:image/jpeg;base64,${matched.thumbnail.toJPEG(82).toString('base64')}`

  const thumbSize = matched.thumbnail.getSize()
  return {
    dataUrl,
    width: thumbSize.width || display.bounds.width,
    height: thumbSize.height || display.bounds.height,
    displayId: String(display.id)
  }
}

export function registerAudioAndScreenHandlers(options: {
  getMainWindow: () => BrowserWindow | null
  getSettings: () => AppSettings
  openSnipper: () => Promise<void>
}): void {
  ipcMain.handle('screen:list-displays', () => {
    return listConnectedDisplays(options.getMainWindow())
  })

  ipcMain.handle('screen:capture-full', async (_ev, resolutionOverride?: 'fast' | 'crisp') => {
    const settings = options.getSettings()
    const resMode = resolutionOverride ?? settings.overlay.captureResolution
    const isCrisp = resMode === 'crisp'
    return captureActiveScreenDataUrl(options.getMainWindow(), {
      maxWidth: isCrisp ? 2560 : 1280,
      format: isCrisp ? 'png' : 'jpeg',
      displayId: settings.overlay.targetDisplayId
    })
  })

  ipcMain.handle('screen:open-snipper', async () => {
    await options.openSnipper()
    return true
  })
}
