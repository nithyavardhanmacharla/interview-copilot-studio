import { BrowserWindow } from 'electron'
import koffi from 'koffi'
import type { StealthStatus } from '../../../shared/types'

const GWL_EXSTYLE = -20
const WDA_NONE = 0x00000000
const WDA_EXCLUDEFROMCAPTURE = 0x00000011

const WS_EX_TOPMOST = 0x00000008n
const WS_EX_TRANSPARENT = 0x00000020n
const WS_EX_TOOLWINDOW = 0x00000080n
const WS_EX_APPWINDOW = 0x00040000n
const WS_EX_NOACTIVATE = 0x08000000n

const HWND_TOPMOST = -1n
const SWP_NOSIZE = 0x0001
const SWP_NOMOVE = 0x0002
const SWP_NOZORDER = 0x0004
const SWP_NOACTIVATE = 0x0010
const SWP_FRAMECHANGED = 0x0020

interface User32Bindings {
  SetWindowDisplayAffinity: (hwnd: bigint | number, dwAffinity: number) => number
  GetWindowDisplayAffinity: (hwnd: bigint | number, outAffinity: [number]) => number
  GetWindowLongPtr: (hwnd: bigint | number, index: number) => bigint | number
  SetWindowLongPtr: (hwnd: bigint | number, index: number, newLong: bigint | number) => bigint | number
  SetWindowPos: (
    hwnd: bigint | number,
    hwndInsertAfter: bigint | number,
    x: number,
    y: number,
    cx: number,
    cy: number,
    flags: number
  ) => number
}

let cachedBindings: User32Bindings | null = null
let bindingsAttempted = false

function getUser32(): User32Bindings | null {
  if (process.platform !== 'win32') return null
  if (bindingsAttempted) return cachedBindings
  bindingsAttempted = true

  try {
    const user32 = koffi.load('user32.dll')
    const is32 = process.arch === 'ia32'
    const getLongName = is32 ? 'GetWindowLongW' : 'GetWindowLongPtrW'
    const setLongName = is32 ? 'SetWindowLongW' : 'SetWindowLongPtrW'

    cachedBindings = {
      SetWindowDisplayAffinity: user32.func('SetWindowDisplayAffinity', 'int', [
        'uintptr_t',
        'uint32_t'
      ]),
      GetWindowDisplayAffinity: user32.func('GetWindowDisplayAffinity', 'int', [
        'uintptr_t',
        koffi.out(koffi.pointer('uint32_t'))
      ]),
      GetWindowLongPtr: user32.func(getLongName, 'intptr_t', ['uintptr_t', 'int32_t']),
      SetWindowLongPtr: user32.func(setLongName, 'intptr_t', [
        'uintptr_t',
        'int32_t',
        'intptr_t'
      ]),
      SetWindowPos: user32.func('SetWindowPos', 'int', [
        'uintptr_t',
        'intptr_t',
        'int32_t',
        'int32_t',
        'int32_t',
        'int32_t',
        'uint32_t'
      ])
    }
    return cachedBindings
  } catch (err) {
    console.error('[win32Stealth] Failed to bind user32.dll via koffi:', err)
    cachedBindings = null
    return null
  }
}

export function getHwnd(win: BrowserWindow): bigint | number | null {
  if (!win || win.isDestroyed()) return null
  try {
    const buf = win.getNativeWindowHandle()
    if (buf.byteLength >= 8) {
      return buf.readBigUInt64LE(0)
    }
    if (buf.byteLength >= 4) {
      return buf.readUInt32LE(0)
    }
  } catch {
    return null
  }
  return null
}

function toBigInt(val: bigint | number): bigint {
  return typeof val === 'bigint' ? val : BigInt(val)
}

export function applyCaptureExclusion(win: BrowserWindow, enabled: boolean): number {
  if (!win || win.isDestroyed()) return 0
  try {
    win.setContentProtection(enabled)
  } catch {
    // Some headless/virtual displays ignore setContentProtection; Win32 call follows
  }

  const u32 = getUser32()
  const hwnd = getHwnd(win)
  if (!u32 || hwnd === null) return enabled ? 1 : 0

  try {
    u32.SetWindowDisplayAffinity(hwnd, enabled ? WDA_EXCLUDEFROMCAPTURE : WDA_NONE)
    const out: [number] = [0]
    const ok = u32.GetWindowDisplayAffinity(hwnd, out)
    return ok ? out[0] : 0
  } catch (err) {
    console.error('[win32Stealth] applyCaptureExclusion error:', err)
    return 0
  }
}

let pendingFrameFlush = new Map<string, NodeJS.Timeout>()

function scheduleFrameChanged(win: BrowserWindow, hwnd: bigint | number, topMost: boolean): void {
  const key = hwnd.toString()
  const existing = pendingFrameFlush.get(key)
  if (existing) clearTimeout(existing)

  // Defer SetWindowPos out of any Chromium WndProc / KiUserCallbackDispatcher stack frame
  // so Koffi's stack-switching trampoline never re-enters NtUserSetWindowPos.
  const timer = setTimeout(() => {
    pendingFrameFlush.delete(key)
    if (!win || win.isDestroyed() || win.isMinimized()) return
    const u32 = getUser32()
    const currentHwnd = getHwnd(win)
    if (!u32 || currentHwnd === null) return
    try {
      const insertAfter = topMost ? HWND_TOPMOST : 0n
      const flags =
        SWP_FRAMECHANGED |
        SWP_NOMOVE |
        SWP_NOSIZE |
        SWP_NOACTIVATE |
        (topMost ? 0 : SWP_NOZORDER)
      u32.SetWindowPos(currentHwnd, insertAfter, 0, 0, 0, 0, flags)
    } catch (err) {
      console.error('[win32Stealth] deferred SetWindowPos error:', err)
    }
  }, 0)
  pendingFrameFlush.set(key, timer)
}

export function applyToolWindowStyle(win: BrowserWindow): void {
  if (!win || win.isDestroyed() || win.isMinimized()) return
  try {
    win.setSkipTaskbar(true)
    win.setTitle('')
  } catch {
    // ignore
  }

  const u32 = getUser32()
  const hwnd = getHwnd(win)
  if (!u32 || hwnd === null) return

  try {
    const current = toBigInt(u32.GetWindowLongPtr(hwnd, GWL_EXSTYLE))
    const next = (current | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW
    if (next !== current) {
      u32.SetWindowLongPtr(hwnd, GWL_EXSTYLE, next)
      scheduleFrameChanged(win, hwnd, false)
    }
  } catch (err) {
    console.error('[win32Stealth] applyToolWindowStyle error:', err)
  }
}

export function prepareWindowForOsMinimize(win: BrowserWindow): void {
  if (!win || win.isDestroyed()) return
  const key = getHwnd(win)?.toString()
  if (key && pendingFrameFlush.has(key)) {
    clearTimeout(pendingFrameFlush.get(key)!)
    pendingFrameFlush.delete(key)
  }
  try {
    win.setTitle('AudioDisplayHost')
    win.setFocusable(true)
    win.setIgnoreMouseEvents(false)
    win.setSkipTaskbar(false)
  } catch {
    // ignore
  }
  const u32 = getUser32()
  const hwnd = getHwnd(win)
  if (!u32 || hwnd === null) return
  try {
    const current = toBigInt(u32.GetWindowLongPtr(hwnd, GWL_EXSTYLE))
    const next = (current & ~WS_EX_TOOLWINDOW & ~WS_EX_NOACTIVATE & ~WS_EX_TRANSPARENT) | WS_EX_APPWINDOW
    if (next !== current) {
      u32.SetWindowLongPtr(hwnd, GWL_EXSTYLE, next)
    }
  } catch (err) {
    console.error('[win32Stealth] prepareWindowForOsMinimize error:', err)
  }
}

export function applyInteractionMode(
  win: BrowserWindow,
  mode: 'passive' | 'interactive',
  ghostClickThrough: boolean
): void {
  if (!win || win.isDestroyed()) return

  const effectiveClickThrough = mode === 'passive' || ghostClickThrough

  try {
    if (mode === 'passive') {
      win.setFocusable(false)
      win.setIgnoreMouseEvents(true, { forward: true })
    } else {
      win.setFocusable(true)
      win.setIgnoreMouseEvents(effectiveClickThrough, effectiveClickThrough ? { forward: true } : undefined)
    }
  } catch (err) {
    console.error('[win32Stealth] Electron focusable/mouse toggle error:', err)
  }

  if (win.isMinimized()) return

  const u32 = getUser32()
  const hwnd = getHwnd(win)
  if (!u32 || hwnd === null) return

  try {
    const current = toBigInt(u32.GetWindowLongPtr(hwnd, GWL_EXSTYLE))
    let next = (current | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW

    if (mode === 'passive') {
      next = next | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT
    } else {
      next = next & ~WS_EX_NOACTIVATE
      if (ghostClickThrough) {
        next = next | WS_EX_TRANSPARENT
      } else {
        next = next & ~WS_EX_TRANSPARENT
      }
    }

    if (next !== current) {
      u32.SetWindowLongPtr(hwnd, GWL_EXSTYLE, next)
      scheduleFrameChanged(win, hwnd, true)
    }
  } catch (err) {
    console.error('[win32Stealth] applyInteractionMode error:', err)
  }
}

export function enforceTopMostNoActivate(win: BrowserWindow): void {
  if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return
  try {
    // Chromium's C++ implementation calls Win32 SetWindowPos(HWND_TOPMOST, SWP_NOACTIVATE)
    // on the real OS thread stack, avoiding Koffi stack-switch crashes inside timers.
    win.setAlwaysOnTop(true, 'screen-saver', 1)
  } catch {
    // ignore
  }
}

export function nudgeWindowHorizontallyNoActivate(
  win: BrowserWindow,
  deltaX: number,
  minX: number,
  maxX: number
): void {
  if (!win || win.isDestroyed() || win.isMinimized()) return
  const bounds = win.getBounds()
  const nextX = Math.max(minX, Math.min(maxX, Math.round(bounds.x + deltaX)))
  try {
    win.setPosition(nextX, bounds.y)
  } catch {
    win.setBounds({ ...bounds, x: nextX })
  }
}

export function readStealthStatus(
  win: BrowserWindow | null,
  state: {
    contentProtectionEnabled: boolean
    clickThroughEnabled: boolean
    interactionMode: 'passive' | 'interactive'
    focusStealCount: number
    lastFocusEventAt: number | null
    trayHidden: boolean
    headlessHidden: boolean
  }
): StealthStatus {
  const now = Date.now()
  if (!win || win.isDestroyed()) {
    return {
      platform: process.platform,
      hwndHex: '0x0',
      displayAffinity: 0,
      displayAffinityLabel: 'Unsupported',
      contentProtectionEnabled: state.contentProtectionEnabled,
      isToolWindow: false,
      isAppWindowRemoved: false,
      isNoActivate: false,
      isExTransparent: false,
      clickThroughEnabled: state.clickThroughEnabled,
      interactionMode: state.interactionMode,
      isTopMost: false,
      focusStealCount: state.focusStealCount,
      lastFocusEventAt: state.lastFocusEventAt,
      trayHidden: state.trayHidden,
      headlessHidden: state.headlessHidden,
      lastVerifiedAt: now
    }
  }

  const hwnd = getHwnd(win)
  const hwndHex = hwnd !== null ? `0x${hwnd.toString(16).toUpperCase()}` : '0x0'
  const u32 = getUser32()

  if (!u32 || hwnd === null) {
    return {
      platform: process.platform,
      hwndHex,
      displayAffinity: state.contentProtectionEnabled ? 0x11 : 0,
      displayAffinityLabel:
        process.platform === 'win32'
          ? 'Unsupported'
          : state.contentProtectionEnabled
            ? 'True Invisible (0x11)'
            : 'Visible (0x00)',
      contentProtectionEnabled: state.contentProtectionEnabled,
      isToolWindow: false,
      isAppWindowRemoved: true,
      isNoActivate: state.interactionMode === 'passive',
      isExTransparent: state.interactionMode === 'passive' || state.clickThroughEnabled,
      clickThroughEnabled: state.clickThroughEnabled,
      interactionMode: state.interactionMode,
      isTopMost: win.isAlwaysOnTop(),
      focusStealCount: state.focusStealCount,
      lastFocusEventAt: state.lastFocusEventAt,
      trayHidden: state.trayHidden,
      headlessHidden: state.headlessHidden,
      lastVerifiedAt: now
    }
  }

  let affinity = 0
  try {
    const out: [number] = [0]
    if (u32.GetWindowDisplayAffinity(hwnd, out)) {
      affinity = out[0]
    }
  } catch {
    affinity = 0
  }

  let exStyle = 0n
  try {
    exStyle = toBigInt(u32.GetWindowLongPtr(hwnd, GWL_EXSTYLE))
  } catch {
    exStyle = 0n
  }

  const affinityLabel: StealthStatus['displayAffinityLabel'] =
    affinity === 0x11
      ? 'True Invisible (0x11)'
      : affinity === 0x01
        ? 'Monitor Only / Black Box (0x01)'
        : 'Visible (0x00)'

  return {
    platform: process.platform,
    hwndHex,
    displayAffinity: affinity,
    displayAffinityLabel: affinityLabel,
    contentProtectionEnabled: state.contentProtectionEnabled,
    isToolWindow: (exStyle & WS_EX_TOOLWINDOW) !== 0n,
    isAppWindowRemoved: (exStyle & WS_EX_APPWINDOW) === 0n,
    isNoActivate: (exStyle & WS_EX_NOACTIVATE) !== 0n,
    isExTransparent: (exStyle & WS_EX_TRANSPARENT) !== 0n,
    clickThroughEnabled: state.clickThroughEnabled,
    interactionMode: state.interactionMode,
    isTopMost: (exStyle & WS_EX_TOPMOST) !== 0n || win.isAlwaysOnTop(),
    focusStealCount: state.focusStealCount,
    lastFocusEventAt: state.lastFocusEventAt,
    trayHidden: state.trayHidden,
    headlessHidden: state.headlessHidden,
    lastVerifiedAt: now
  }
}
