import { BrowserWindow, dialog, ipcMain } from 'electron'
import { writeFile } from 'fs/promises'
import type {
  AppSettings,
  CompanionSnapshot,
  HotkeyAction,
  HotkeyStatus,
  SelfCaptureProofResult,
  StealthStatus
} from '../../shared/types'
import type { LanCompanionServer } from '../services/companion/lanServer'
import { createGroqWarmer } from '../services/groqConnection'
import { clearGeminiClients } from '../services/llm/gemini'
import { clearGeminiTranscriptionClients } from '../services/stt/geminiTranscribe'
import type { GlobalShortcutManager } from '../shortcuts'
import { registerAppHandlers } from './appHandlers'
import {
  captureActiveScreenDataUrl,
  listConnectedDisplays,
  registerAudioAndScreenHandlers
} from './audioHandlers'
import { registerCodeHandlers } from './codeHandlers'
import { registerLlmHandlers } from './llmHandlers'
import { registerRagHandlers } from './ragHandlers'
import { registerStorageHandlers, type LocalDataStore } from './storageHandlers'
import { registerSttHandlers, type LiveSttController } from './sttHandlers'

export interface MainAppController {
  getMainWindow: () => BrowserWindow | null
  openSnipper: () => Promise<void>
  submitSnipCrop: (dataUrl: string) => void
  cancelSnip: () => void
  getStealthStatus: () => StealthStatus
  setInteractionMode: (mode: 'passive' | 'interactive') => StealthStatus
  setContentProtection: (enabled: boolean) => StealthStatus
  setGhostMode: (enabled: boolean) => StealthStatus
  setTrayHidden: (hidden: boolean) => StealthStatus
  setHeadlessMode: (hidden: boolean) => StealthStatus
  setCompactMode: (compact: boolean) => void
  getWindowBounds: () => { x: number; y: number; width: number; height: number } | null
  setWindowSize: (width: number, height: number) => { width: number; height: number } | null
  minimizeWindow: () => void
  setOpacity: (opacity: number) => number
  resetFocusCounter: () => StealthStatus
  applyHotkeyBindings: (hotkeys: Record<HotkeyAction, string>) => Record<HotkeyAction, HotkeyStatus>
  getHotkeyStatuses: () => Record<HotkeyAction, HotkeyStatus>
  onSettingsUpdated: (settings: AppSettings) => void
}

export function registerAllHandlers(options: {
  store: LocalDataStore
  lanServer: LanCompanionServer
  shortcutManager: GlobalShortcutManager
  controller: MainAppController
}): { liveStt: LiveSttController } {
  const { store, lanServer, controller } = options

  registerAudioAndScreenHandlers({
    getMainWindow: controller.getMainWindow,
    getSettings: () => store.getSettings(),
    openSnipper: controller.openSnipper
  })

  const liveStt = registerSttHandlers(store, controller.getMainWindow)
  const groq = createGroqWarmer(store)
  ipcMain.on('groq:warm-connection', (event, listening: boolean) => {
    if (event.sender !== controller.getMainWindow()?.webContents) return
    if (listening === true) void groq.warm()
    else groq.cancel()
  })
  const cancelImports = registerRagHandlers(store, controller.getMainWindow)
  const cancelLlm = registerLlmHandlers(store, controller.getMainWindow, lanServer)
  const cancelCode = registerCodeHandlers()
  let incognito = store.getSettings().overlay.incognitoMode
  let offline = Boolean(store.getSettings().llm.offline)
  const cancelPrivateWork = (): void => {
    groq.cancel()
    cancelLlm()
    cancelImports()
    cancelCode()
    liveStt.stopAll()
    clearGeminiClients()
    clearGeminiTranscriptionClients()
    controller.cancelSnip()
    lanServer.broadcastSnapshot({
      mode: 'technical', transcript: [], question: '', answerMarkdown: '', isStreaming: false
    })
  }
  registerStorageHandlers(store, (next) => {
    if (next.stt.provider !== 'groq-whisper' || next.audio.earlyTranscription === false) groq.cancel()
    if (incognito !== next.overlay.incognitoMode || offline !== Boolean(next.llm.offline)) {
      cancelPrivateWork()
    }
    incognito = next.overlay.incognitoMode
    offline = Boolean(next.llm.offline)
    controller.onSettingsUpdated(next)
  }, cancelPrivateWork)
  registerAppHandlers(store)

  // Snipper coordination
  ipcMain.handle('snipper:submit-crop', (_ev, dataUrl: string) => {
    controller.submitSnipCrop(dataUrl)
    return true
  })

  ipcMain.handle('snipper:cancel', () => {
    controller.cancelSnip()
    return true
  })

  // Stealth & window controls
  ipcMain.handle('stealth:get-status', () => controller.getStealthStatus())

  ipcMain.handle('stealth:set-interaction-mode', (_ev, mode: 'passive' | 'interactive') => {
    return controller.setInteractionMode(mode)
  })

  ipcMain.handle('stealth:set-content-protection', (_ev, enabled: boolean) => {
    return controller.setContentProtection(enabled)
  })

  ipcMain.handle('stealth:set-ghost', (_ev, enabled: boolean) => {
    return controller.setGhostMode(enabled)
  })

  ipcMain.handle('stealth:set-tray-hidden', (_ev, hidden: boolean) => {
    return controller.setTrayHidden(hidden)
  })

  ipcMain.handle('stealth:set-headless', (_ev, hidden: boolean) => {
    return controller.setHeadlessMode(hidden)
  })

  ipcMain.handle('stealth:reset-focus-counter', () => {
    return controller.resetFocusCounter()
  })

  ipcMain.handle(
    'stealth:run-capture-proof',
    async (): Promise<SelfCaptureProofResult> => {
      const win = controller.getMainWindow()
      const stealthBefore = controller.getStealthStatus()
      const capture = await captureActiveScreenDataUrl(win, {
        maxWidth: 1280,
        format: 'png'
      })
      const stealthAfter = controller.getStealthStatus()
      return {
        thumbnailDataUrl: capture.dataUrl,
        displayCount: listConnectedDisplays(win).length,
        capturedAt: Date.now(),
        stealthBefore,
        stealthAfter
      }
    }
  )

  ipcMain.handle('window:set-opacity', (_ev, opacity: number) => {
    return controller.setOpacity(opacity)
  })

  ipcMain.handle('window:set-compact', (_ev, compact: boolean) => {
    controller.setCompactMode(compact)
    return true
  })

  ipcMain.handle('window:get-bounds', () => {
    return controller.getWindowBounds()
  })

  ipcMain.handle(
    'window:set-size',
    (_ev, payload: { width: number; height: number }) => {
      return controller.setWindowSize(payload.width, payload.height)
    }
  )

  ipcMain.handle('window:hide', () => {
    const win = controller.getMainWindow()
    if (win && !win.isDestroyed()) {
      win.hide()
    }
    return true
  })

  ipcMain.handle('window:minimize', () => {
    controller.minimizeWindow()
    return true
  })

  ipcMain.handle('window:minimize-to-pill', () => {
    controller.setCompactMode(true)
    return true
  })

  // Hotkeys
  ipcMain.handle('hotkeys:get-statuses', () => controller.getHotkeyStatuses())
  ipcMain.handle(
    'hotkeys:update',
    (_ev, hotkeys: Record<HotkeyAction, string>) => {
      const current = store.getSettings()
      store.updateSettings({ ...current, hotkeys })
      return controller.applyHotkeyBindings(hotkeys)
    }
  )

  // Headless LAN Companion Server
  ipcMain.handle('companion:start', async (_ev, port?: number) => {
    const settings = store.getSettings()
    return lanServer.start(port ?? settings.overlay.companionPort)
  })

  ipcMain.handle('companion:stop', async () => {
    return lanServer.stop()
  })

  ipcMain.handle('companion:status', async () => {
    return lanServer.getStatus()
  })

  ipcMain.handle('companion:rotate-pin', async () => {
    lanServer.regeneratePin()
    return lanServer.getStatus()
  })

  ipcMain.on('companion:broadcast-snapshot', (_ev, snapshot: CompanionSnapshot) => {
    lanServer.broadcastSnapshot(snapshot)
  })

  // Export Session Markdown
  ipcMain.handle(
    'session:export-markdown',
    async (_ev, payload: { defaultFilename: string; content: string }) => {
      const win = controller.getMainWindow()
      const res = await dialog.showSaveDialog(win ?? undefined!, {
        title: 'Export Interview Session as Markdown',
        defaultPath: payload.defaultFilename || 'interview-session.md',
        filters: [{ name: 'Markdown', extensions: ['md'] }]
      })
      if (res.canceled || !res.filePath) {
        return { saved: false }
      }
      await writeFile(res.filePath, payload.content, 'utf8')
      return { saved: true, filePath: res.filePath }
    }
  )

  return { liveStt }
}
