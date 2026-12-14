import { BrowserWindow, desktopCapturer, ipcMain, screen, session } from 'electron'
import type { ScreenCaptureResult } from '../../shared/types'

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

export async function captureActiveScreenDataUrl(
  mainWin: BrowserWindow | null,
  options?: { maxWidth?: number; format?: 'png' | 'jpeg' }
): Promise<ScreenCaptureResult> {
  const targetPoint =
    mainWin && !mainWin.isDestroyed()
      ? mainWin.getBounds()
      : screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint({
    x: targetPoint.x,
    y: targetPoint.y
  })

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
      : `data:image/jpeg;base64,${matched.thumbnail.toJPEG(78).toString('base64')}`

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
  openSnipper: () => Promise<void>
}): void {
  ipcMain.handle('screen:capture-full', async () => {
    return captureActiveScreenDataUrl(options.getMainWindow(), {
      maxWidth: 1280,
      format: 'jpeg'
    })
  })

  ipcMain.handle('screen:open-snipper', async () => {
    await options.openSnipper()
    return true
  })
}
