import { app, BrowserWindow, Menu, nativeImage, screen, session, Tray } from 'electron'
import { isLoopbackUrl } from '../shared/offline'
import { appendFileSync } from 'fs'
import { join } from 'path'
import type {
  AppSettings,
  HotkeyAction,
  HotkeyStatus,
  StealthStatus
} from '../shared/types'
import { captureActiveScreenDataUrl, setupSystemAudioLoopback } from './ipc/audioHandlers'
import { registerAllHandlers, type MainAppController } from './ipc/registerHandlers'
import { LocalDataStore } from './ipc/storageHandlers'
import type { LiveSttController } from './ipc/sttHandlers'
import { LanCompanionServer } from './services/companion/lanServer'
import {
  applyCaptureExclusion,
  applyInteractionMode,
  applyToolWindowStyle,
  enforceTopMostNoActivate,
  nudgeWindowHorizontallyNoActivate,
  prepareWindowForOsMinimize,
  readStealthStatus
} from './services/stealth/win32Stealth'
import { GlobalShortcutManager } from './shortcuts'

app.setName('AudioDisplayHost')

const isVerifyRun = process.argv.includes('--verify-stealth')
const gotSingleInstanceLock = isVerifyRun ? true : app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
}

function logMainDiagnostic(line: string): void {
  try {
    const logPath = join(app.getPath('userData'), 'main-diagnostics.log')
    appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`, 'utf8')
  } catch {
    // ignore logging failure
  }
}

process.on('uncaughtException', (err) => {
  console.error('[main] Uncaught exception:', err)
  logMainDiagnostic(`uncaughtException: ${err?.stack || String(err)}`)
})

process.on('unhandledRejection', (reason) => {
  console.error('[main] Unhandled rejection:', reason)
  logMainDiagnostic(`unhandledRejection: ${String(reason)}`)
})

let mainWindow: BrowserWindow | null = null
let snipperWindow: BrowserWindow | null = null
let captureEpoch = 0
let tray: Tray | null = null
let store: LocalDataStore
let lanServer: LanCompanionServer
let shortcutManager: GlobalShortcutManager
let liveSttController: LiveSttController | null = null
let zOrderTimer: NodeJS.Timeout | null = null
let boundsSaveTimer: NodeJS.Timeout | null = null
let reinforceTimer: NodeJS.Timeout | null = null

let interactionMode: 'passive' | 'interactive' = 'interactive'
let ghostClickThrough = false
let trayHidden = false
let headlessHidden = false
let isCompactMode = false
let expandedHeight = 680
let focusStealCount = 0
let lastFocusEventAt: number | null = null
let trayMinimizeBalloonShown = false

function createProgrammaticTrayIcon(): Electron.NativeImage {
  const size = 16
  const buf = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      const dx = x - 7.5
      const dy = y - 7.5
      const dist = Math.sqrt(dx * dx + dy * dy)
      if (dist <= 6.8 && dist >= 4.4) {
        buf[idx] = 56
        buf[idx + 1] = 189
        buf[idx + 2] = 248
        buf[idx + 3] = 255
      } else if (dist < 2.8) {
        buf[idx] = 16
        buf[idx + 1] = 185
        buf[idx + 2] = 129
        buf[idx + 3] = 255
      } else {
        buf[idx] = 0
        buf[idx + 1] = 0
        buf[idx + 2] = 0
        buf[idx + 3] = 0
      }
    }
  }
  return nativeImage.createFromBuffer(buf, { width: size, height: size })
}

function getStealthSnapshot(): StealthStatus {
  const settings = store.getSettings()
  return readStealthStatus(mainWindow, {
    contentProtectionEnabled: settings.overlay.contentProtection,
    clickThroughEnabled: ghostClickThrough,
    interactionMode,
    focusStealCount,
    lastFocusEventAt,
    trayHidden,
    headlessHidden
  })
}

function broadcastStealthStatus(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('stealth:status-changed', getStealthSnapshot())
  }
}

function reinforceStealth(): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return
  const settings = store.getSettings()
  applyCaptureExclusion(mainWindow, settings.overlay.contentProtection)
  applyToolWindowStyle(mainWindow)
  applyInteractionMode(mainWindow, interactionMode, ghostClickThrough)
  broadcastStealthStatus()
}

function scheduleReinforceStealth(): void {
  if (reinforceTimer) clearTimeout(reinforceTimer)
  reinforceTimer = setTimeout(() => {
    reinforceTimer = null
    reinforceStealth()
  }, 16)
}

function ensureTray(): void {
  if (trayHidden) {
    if (tray) {
      tray.destroy()
      tray = null
    }
    return
  }
  if (tray) return

  tray = new Tray(createProgrammaticTrayIcon())
  tray.setToolTip('AudioDisplayHost')
  updateTrayMenu()
  tray.on('click', () => {
    toggleOverlayVisibility()
  })
}

function updateTrayMenu(): void {
  if (!tray) return
  const menu = Menu.buildFromTemplate([
    {
      label: mainWindow?.isVisible() ? 'Hide Overlay (Ctrl+Shift+H)' : 'Show Overlay (Ctrl+Shift+H)',
      click: () => toggleOverlayVisibility()
    },
    {
      label: 'Start / Pause Listening (Ctrl+Shift+L)',
      click: () => emitHotkeyToRenderer('toggleListening')
    },
    {
      label:
        interactionMode === 'passive'
          ? 'Switch to Interactive Mode (Ctrl+Shift+I)'
          : 'Lock Passive Stealth Mode (Ctrl+Shift+I)',
      click: () => {
        const next = interactionMode === 'passive' ? 'interactive' : 'passive'
        controller.setInteractionMode(next)
      }
    },
    {
      label: 'Open Context & Settings Hub',
      click: () => {
        headlessHidden = false
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.showInactive()
          controller.setInteractionMode('interactive')
          mainWindow.webContents.send('ui:navigate-tab', 'settings')
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Hide Tray Icon (Stealth Tray Mode)',
      click: () => controller.setTrayHidden(true)
    },
    {
      label: 'Quit AudioDisplayHost',
      click: () => app.quit()
    }
  ])
  tray.setContextMenu(menu)
}

function invalidateRendererPaint(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  setTimeout(() => {
    if (!win.isDestroyed() && !win.isMinimized()) {
      win.webContents.invalidate()
    }
  }, 35)
}

function toggleOverlayVisibility(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (headlessHidden) {
    headlessHidden = false
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.showInactive()
    scheduleReinforceStealth()
    invalidateRendererPaint(mainWindow)
    updateTrayMenu()
    return
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore()
    mainWindow.showInactive()
    scheduleReinforceStealth()
    invalidateRendererPaint(mainWindow)
  } else if (mainWindow.isVisible()) {
    mainWindow.hide()
  } else {
    mainWindow.showInactive()
    scheduleReinforceStealth()
    invalidateRendererPaint(mainWindow)
  }
  updateTrayMenu()
  broadcastStealthStatus()
}

function emitHotkeyToRenderer(action: HotkeyAction): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('hotkey:triggered', {
      action,
      timestamp: Date.now()
    })
  }
}

function clampBoundsToDisplays(bounds: {
  x?: number
  y?: number
  width: number
  height: number
}): Electron.Rectangle {
  const primary = screen.getPrimaryDisplay().workArea
  const width = Math.max(360, Math.min(bounds.width || 520, primary.width))
  const height = Math.max(44, Math.min(bounds.height || 680, primary.height))
  const x =
    typeof bounds.x === 'number'
      ? bounds.x
      : primary.x + primary.width - width - 24
  const y = typeof bounds.y === 'number' ? bounds.y : primary.y + 32

  const nearest = screen.getDisplayNearestPoint({ x, y }).workArea
  const clampedX = Math.max(nearest.x, Math.min(x, nearest.x + nearest.width - 120))
  const clampedY = Math.max(nearest.y, Math.min(y, nearest.y + nearest.height - 80))

  return { x: clampedX, y: clampedY, width, height }
}

function createMainWindow(): BrowserWindow {
  const settings = store.getSettings()
  const saved = store.getWindowBounds()
  expandedHeight = Math.max(360, saved.height || 680)
  isCompactMode = settings.overlay.compactMode
  trayHidden = settings.overlay.stealthTrayHidden

  const rect = clampBoundsToDisplays({
    ...saved,
    height: isCompactMode ? 48 : expandedHeight
  })

  const win = new BrowserWindow({
    width: rect.width,
    height: rect.height,
    x: rect.x,
    y: rect.y,
    minWidth: 360,
    minHeight: isCompactMode ? 44 : 240,
    maxWidth: 4000,
    maxHeight: isCompactMode ? 52 : 4000,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: !isCompactMode,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    title: '',
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.setOpacity(settings.overlay.opacity)
  win.setAlwaysOnTop(true, 'screen-saver', 1)
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })

  win.on('ready-to-show', () => {
    reinforceStealth()
    if (!headlessHidden) {
      win.showInactive()
      scheduleReinforceStealth()
      invalidateRendererPaint(win)
    }
  })

  win.on('show', () => {
    scheduleReinforceStealth()
    invalidateRendererPaint(win)
  })
  win.on('maximize', () => {
    if (!win.isDestroyed()) win.unmaximize()
  })
  win.on('minimize', () => {
    if (reinforceTimer) {
      clearTimeout(reinforceTimer)
      reinforceTimer = null
    }
    updateTrayMenu()
  })
  win.on('restore', () => {
    if (!win.isDestroyed()) win.setTitle('')
    scheduleReinforceStealth()
    invalidateRendererPaint(win)
    updateTrayMenu()
  })

  win.on('focus', () => {
    if (interactionMode === 'passive') {
      focusStealCount += 1
      lastFocusEventAt = Date.now()
      broadcastStealthStatus()
    }
  })

  const scheduleBoundsSave = (): void => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer)
    boundsSaveTimer = setTimeout(() => {
      if (win.isDestroyed() || win.isMinimized()) return
      const b = win.getBounds()
      if (b.x <= -30000 || b.y <= -30000) return
      if (!isCompactMode && b.height >= 240) {
        expandedHeight = b.height
      }
      store.setWindowBounds({
        x: b.x,
        y: b.y,
        width: b.width,
        height: expandedHeight
      })
    }, 250)
  }

  win.on('move', () => {
    scheduleBoundsSave()
  })

  win.on('resize', () => {
    scheduleBoundsSave()
  })

  win.on('closed', () => {
    mainWindow = null
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

async function openRegionSnipper(): Promise<void> {
  if (snipperWindow && !snipperWindow.isDestroyed()) {
    snipperWindow.close()
    snipperWindow = null
  }

  const epoch = captureEpoch
  const settings = store.getSettings()
  const cursorPoint = screen.getCursorScreenPoint()
  const explicitDisplay =
    settings.overlay.targetDisplayId &&
    !['active', 'cursor'].includes(settings.overlay.targetDisplayId)
      ? screen.getAllDisplays().find((d) => String(d.id) === settings.overlay.targetDisplayId)
      : undefined
  const display = explicitDisplay ?? screen.getDisplayNearestPoint(cursorPoint)

  // Capture crisp full-res PNG screenshot of exact target display before showing snipper
  const capture = await captureActiveScreenDataUrl(mainWindow, {
    format: 'png',
    displayId: String(display.id)
  })
  if (epoch !== captureEpoch) return

  const win = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    fullscreenable: false,
    hasShadow: false,
    title: '',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.setAlwaysOnTop(true, 'screen-saver', 2)
  applyCaptureExclusion(win, settings.overlay.contentProtection)
  applyToolWindowStyle(win)

  win.webContents.once('did-finish-load', () => {
    if (win.isDestroyed()) return
    win.webContents.send('snipper:init', {
      screenshotDataUrl: capture.dataUrl,
      width: capture.width,
      height: capture.height,
      scaleFactor: display.scaleFactor
    })
    applyCaptureExclusion(win, settings.overlay.contentProtection)
    applyToolWindowStyle(win)
    win.show()
    win.focus()
  })

  win.on('closed', () => {
    snipperWindow = null
  })

  snipperWindow = win

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/snipper.html`)
  } else {
    win.loadFile(join(__dirname, '../renderer/snipper.html'))
  }
}

const controller: MainAppController = {
  getMainWindow: () => mainWindow,

  openSnipper: openRegionSnipper,

  submitSnipCrop: (dataUrl: string) => {
    if (!snipperWindow || snipperWindow.isDestroyed()) return
    if (snipperWindow && !snipperWindow.isDestroyed()) {
      snipperWindow.close()
      snipperWindow = null
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('screen:snipped-image', {
        dataUrl,
        createdAt: Date.now()
      })
    }
  },

  cancelSnip: () => {
    captureEpoch++
    if (snipperWindow && !snipperWindow.isDestroyed()) {
      snipperWindow.close()
      snipperWindow = null
    }
  },

  getStealthStatus: () => getStealthSnapshot(),

  setInteractionMode: (mode: 'passive' | 'interactive') => {
    interactionMode = mode
    if (mainWindow && !mainWindow.isDestroyed()) {
      applyInteractionMode(mainWindow, interactionMode, ghostClickThrough)
      if (mode === 'interactive') {
        mainWindow.focus()
      }
    }
    updateTrayMenu()
    broadcastStealthStatus()
    return getStealthSnapshot()
  },

  setContentProtection: (enabled: boolean) => {
    const settings = store.getSettings()
    store.updateSettings({
      ...settings,
      overlay: { ...settings.overlay, contentProtection: enabled }
    })
    if (mainWindow && !mainWindow.isDestroyed()) {
      applyCaptureExclusion(mainWindow, enabled)
    }
    broadcastStealthStatus()
    return getStealthSnapshot()
  },

  setGhostMode: (enabled: boolean) => {
    ghostClickThrough = enabled
    if (mainWindow && !mainWindow.isDestroyed()) {
      applyInteractionMode(mainWindow, interactionMode, ghostClickThrough)
    }
    broadcastStealthStatus()
    return getStealthSnapshot()
  },

  setTrayHidden: (hidden: boolean) => {
    trayHidden = hidden
    const settings = store.getSettings()
    store.updateSettings({
      ...settings,
      overlay: { ...settings.overlay, stealthTrayHidden: hidden }
    })
    ensureTray()
    broadcastStealthStatus()
    return getStealthSnapshot()
  },

  setHeadlessMode: (hidden: boolean) => {
    headlessHidden = hidden
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (hidden) {
        mainWindow.hide()
      } else {
        mainWindow.showInactive()
        reinforceStealth()
      }
    }
    updateTrayMenu()
    broadcastStealthStatus()
    return getStealthSnapshot()
  },

  setCompactMode: (compact: boolean) => {
    const wasCompact = isCompactMode
    isCompactMode = compact
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) {
      mainWindow.restore()
    }
    const b = mainWindow.getBounds()
    if (compact) {
      if (!wasCompact && b.height >= 240) expandedHeight = b.height
      mainWindow.setMinimumSize(360, 44)
      mainWindow.setMaximumSize(4000, 52)
      mainWindow.setResizable(false)
      mainWindow.setBounds({ x: b.x, y: b.y, width: b.width, height: 48 })
    } else {
      mainWindow.setResizable(true)
      mainWindow.setMaximumSize(4000, 4000)
      mainWindow.setMinimumSize(360, 240)
      mainWindow.setBounds({
        x: b.x,
        y: b.y,
        width: b.width,
        height: Math.max(460, expandedHeight)
      })
    }
    const settings = store.getSettings()
    store.updateSettings({
      ...settings,
      overlay: { ...settings.overlay, compactMode: compact }
    })
    scheduleReinforceStealth()
    invalidateRendererPaint(mainWindow)
  },

  getWindowBounds: () => {
    if (!mainWindow || mainWindow.isDestroyed()) return null
    const b = mainWindow.getBounds()
    return { x: b.x, y: b.y, width: b.width, height: b.height }
  },

  setWindowSize: (width: number, height: number) => {
    if (!mainWindow || mainWindow.isDestroyed()) return null
    if (mainWindow.isMinimized()) {
      mainWindow.restore()
    }
    if (isCompactMode) {
      isCompactMode = false
      mainWindow.setResizable(true)
      mainWindow.setMaximumSize(4000, 4000)
      mainWindow.setMinimumSize(360, 240)
      const currentSettings = store.getSettings()
      if (currentSettings.overlay.compactMode) {
        store.updateSettings({
          ...currentSettings,
          overlay: { ...currentSettings.overlay, compactMode: false }
        })
      }
    }

    const current = mainWindow.getBounds()
    const display = screen.getDisplayNearestPoint({ x: current.x, y: current.y }).workArea
    const nextW = Math.max(360, Math.min(Math.round(width), display.width))
    const nextH = Math.max(240, Math.min(Math.round(height), display.height))
    const nextX = Math.max(display.x, Math.min(current.x, display.x + display.width - nextW))
    const nextY = Math.max(display.y, Math.min(current.y, display.y + display.height - nextH))

    mainWindow.setBounds({ x: nextX, y: nextY, width: nextW, height: nextH })
    expandedHeight = nextH
    store.setWindowBounds({ x: nextX, y: nextY, width: nextW, height: nextH })
    scheduleReinforceStealth()
    invalidateRendererPaint(mainWindow)
    return { width: nextW, height: nextH }
  },

  minimizeWindow: () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    const settings = store.getSettings()
    // When Screen-Capture Protection (WDA_EXCLUDEFROMCAPTURE) is enabled, Windows DWM forces
    // minimized taskbar thumbnails to render completely blank. Minimize cleanly to the System Tray
    // instead so nothing blank appears in the taskbar or Alt+Tab.
    if (settings.overlay.contentProtection && !trayHidden && tray) {
      mainWindow.hide()
      updateTrayMenu()
      if (!trayMinimizeBalloonShown) {
        trayMinimizeBalloonShown = true
        try {
          tray.displayBalloon({
            iconType: 'info',
            title: 'AudioDisplayHost Minimized',
            content: 'Click the tray icon or press Ctrl+Shift+H to restore the overlay.'
          })
        } catch {
          // ignore
        }
      }
      return
    }
    prepareWindowForOsMinimize(mainWindow)
    mainWindow.minimize()
  },

  setOpacity: (opacity: number) => {
    const clamped = Math.max(0.3, Math.min(1.0, Number(opacity.toFixed(2))))
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setOpacity(clamped)
    }
    const settings = store.getSettings()
    store.updateSettings({
      ...settings,
      overlay: { ...settings.overlay, opacity: clamped }
    })
    return clamped
  },

  resetFocusCounter: () => {
    focusStealCount = 0
    lastFocusEventAt = null
    broadcastStealthStatus()
    return getStealthSnapshot()
  },

  applyHotkeyBindings: (hotkeys: Record<HotkeyAction, string>): Record<HotkeyAction, HotkeyStatus> => {
    return shortcutManager.registerAll(hotkeys, handleGlobalHotkey)
  },

  getHotkeyStatuses: () => shortcutManager.getStatuses(),

  onSettingsUpdated: (settings: AppSettings) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setOpacity(settings.overlay.opacity)
      applyCaptureExclusion(mainWindow, settings.overlay.contentProtection)
    }
    trayHidden = settings.overlay.stealthTrayHidden
    ensureTray()
    broadcastStealthStatus()
  }
}

async function handleGlobalHotkey(action: HotkeyAction): Promise<void> {
  switch (action) {
    case 'toggleOverlay':
      toggleOverlayVisibility()
      break

    case 'toggleInteraction':
      controller.setInteractionMode(
        interactionMode === 'passive' ? 'interactive' : 'passive'
      )
      break

    case 'toggleGhost':
      controller.setGhostMode(!ghostClickThrough)
      break

    case 'toggleHeadless':
      controller.setHeadlessMode(!headlessHidden)
      break

    case 'opacityUp': {
      const current = store.getSettings().overlay.opacity
      const next = controller.setOpacity(current + 0.08)
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('window:opacity-changed', next)
      }
      break
    }

    case 'opacityDown': {
      const current = store.getSettings().overlay.opacity
      const next = controller.setOpacity(current - 0.08)
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('window:opacity-changed', next)
      }
      break
    }

    case 'moveLeft': {
      if (mainWindow && !mainWindow.isDestroyed()) {
        const display = screen.getDisplayNearestPoint(mainWindow.getBounds()).workArea
        nudgeWindowHorizontallyNoActivate(
          mainWindow,
          -64,
          display.x,
          display.x + display.width - 120
        )
      }
      break
    }

    case 'moveRight': {
      if (mainWindow && !mainWindow.isDestroyed()) {
        const display = screen.getDisplayNearestPoint(mainWindow.getBounds()).workArea
        nudgeWindowHorizontallyNoActivate(
          mainWindow,
          64,
          display.x,
          display.x + display.width - 120
        )
      }
      break
    }

    case 'regionSnip':
      await openRegionSnipper()
      break

    case 'fullScreenAnalyze': {
      try {
        const epoch = captureEpoch
        const s = store.getSettings()
        const isCrisp = s.overlay.captureResolution === 'crisp'
        const cap = await captureActiveScreenDataUrl(mainWindow, {
          maxWidth: isCrisp ? 2560 : 1280,
          format: isCrisp ? 'png' : 'jpeg',
          displayId: s.overlay.targetDisplayId
        })
        if (epoch === captureEpoch && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('screen:full-captured', cap)
        }
      } catch (err) {
        console.error('[hotkey] fullScreenAnalyze failed:', err)
      }
      break
    }

    default:
      emitHotkeyToRenderer(action)
      break
  }
}

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  headlessHidden = false
  if (mainWindow.isMinimized()) {
    mainWindow.restore()
  }
  mainWindow.showInactive()
  scheduleReinforceStealth()
  updateTrayMenu()
  broadcastStealthStatus()
})

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return
  store = new LocalDataStore()
  lanServer = new LanCompanionServer()
  lanServer.setCommandHandler(async (cmd) => {
    if (cmd.action === 'snip') {
      await openRegionSnipper()
      return
    }
    if (cmd.action === 'full-screen') {
      try {
        const epoch = captureEpoch
        const s = store.getSettings()
        const isCrisp = s.overlay.captureResolution === 'crisp'
        const cap = await captureActiveScreenDataUrl(mainWindow, {
          maxWidth: isCrisp ? 2560 : 1280,
          format: isCrisp ? 'png' : 'jpeg',
          displayId: s.overlay.targetDisplayId
        })
        if (epoch === captureEpoch && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('screen:full-captured', cap)
        }
      } catch (err) {
        logMainDiagnostic(`companion full-screen failed: ${String(err)}`)
      }
      return
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('companion:command', cmd)
    }
  })
  shortcutManager = new GlobalShortcutManager()

  // Never give a navigated page the preload bridge. Offline also blocks
  // network requests such as external images embedded in generated Markdown.
  app.on('web-contents-created', (_ev, contents) => {
    contents.on('will-navigate', (event) => event.preventDefault())
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  })
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    ({ url }, reply) => {
      const localDev = !app.isPackaged && isLoopbackUrl(url.replace(/^ws/, 'http'))
      reply({ cancel: Boolean(store.getSettings().llm.offline) && !localDev })
    }
  )
  setupSystemAudioLoopback()

  const { liveStt } = registerAllHandlers({
    store,
    lanServer,
    shortcutManager,
    controller
  })
  liveSttController = liveStt

  mainWindow = createMainWindow()
  ensureTray()

  const settings = store.getSettings()
  shortcutManager.registerAll(settings.hotkeys, handleGlobalHotkey)

  screen.on('display-metrics-changed', () => {
    scheduleReinforceStealth()
  })

  app.on('render-process-gone', (_ev, webContents, details) => {
    logMainDiagnostic(`render-process-gone: reason=${details.reason} exitCode=${details.exitCode}`)
    if (mainWindow && !mainWindow.isDestroyed() && webContents === mainWindow.webContents) {
      if (details.reason !== 'clean-exit') {
        setTimeout(() => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.reloadIgnoringCache()
          }
        }, 300)
      }
    }
  })

  app.on('child-process-gone', (_ev, details) => {
    logMainDiagnostic(
      `child-process-gone: type=${details.type} name=${details.name ?? ''} reason=${details.reason} exitCode=${details.exitCode}`
    )
  })

  zOrderTimer = setInterval(() => {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) {
      enforceTopMostNoActivate(mainWindow)
    }
  }, 2000)

  if (process.argv.includes('--verify-stealth')) {
    mainWindow.webContents.once('did-finish-load', async () => {
      reinforceStealth()
      const interactiveSnap = getStealthSnapshot()
      controller.setInteractionMode('passive')
      const passiveSnap = getStealthSnapshot()
      controller.setInteractionMode('interactive')

      let pdfOk = false
      try {
        const mod = await import('pdf-parse')
        pdfOk = typeof mod.PDFParse === 'function'
      } catch {
        pdfOk = false
      }

      const companionProbe = await lanServer.start(0)
      await lanServer.stop()

      console.log(
        'VERIFY_STEALTH_JSON=' +
          JSON.stringify({
            interactiveSnap,
            passiveSnap,
            pdfParserLoaded: pdfOk,
            companionStartedOk: companionProbe.running,
            hotkeysRegisteredCount: Object.values(shortcutManager.getStatuses()).filter(
              (s) => s.registered
            ).length,
            failedHotkeys: Object.entries(shortcutManager.getStatuses())
              .filter(([, s]) => !s.registered)
              .map(([k, s]) => ({ action: k, ...s })),
            encryptionAvailable: store.isEncryptionAvailable()
          })
      )
      app.quit()
    })
  }
})

app.on('will-quit', async () => {
  store?.flushSync()
  if (zOrderTimer) clearInterval(zOrderTimer)
  if (boundsSaveTimer) clearTimeout(boundsSaveTimer)
  if (reinforceTimer) clearTimeout(reinforceTimer)
  shortcutManager?.unregisterAll()
  liveSttController?.stopAll()
  await lanServer?.stop().catch(() => {})
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
