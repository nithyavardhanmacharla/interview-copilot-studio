import { globalShortcut } from 'electron'
import type { HotkeyAction, HotkeyStatus } from '../shared/types'

export class GlobalShortcutManager {
  private statuses: Record<HotkeyAction, HotkeyStatus> = {} as Record<
    HotkeyAction,
    HotkeyStatus
  >

  registerAll(
    hotkeys: Record<HotkeyAction, string>,
    onTrigger: (action: HotkeyAction) => void
  ): Record<HotkeyAction, HotkeyStatus> {
    globalShortcut.unregisterAll()

    const nextStatuses = {} as Record<HotkeyAction, HotkeyStatus>
    const seenAccelerators = new Map<string, HotkeyAction>()

    for (const [rawAction, rawAccel] of Object.entries(hotkeys)) {
      const action = rawAction as HotkeyAction
      const accelerator = (rawAccel || '').trim()

      if (!accelerator) {
        nextStatuses[action] = {
          accelerator: '',
          registered: false,
          error: 'Unassigned'
        }
        continue
      }

      const normalized = accelerator.toLowerCase()
      const duplicateOf = seenAccelerators.get(normalized)
      if (duplicateOf) {
        nextStatuses[action] = {
          accelerator,
          registered: false,
          error: `Conflicts with ${duplicateOf}`
        }
        continue
      }
      seenAccelerators.set(normalized, action)

      try {
        const ok = globalShortcut.register(accelerator, () => {
          onTrigger(action)
        })
        nextStatuses[action] = ok
          ? { accelerator, registered: true }
          : {
              accelerator,
              registered: false,
              error: 'Shortcut already claimed by OS or another app'
            }
      } catch (err) {
        nextStatuses[action] = {
          accelerator,
          registered: false,
          error: err instanceof Error ? err.message : 'Invalid accelerator syntax'
        }
      }
    }

    this.statuses = nextStatuses
    return nextStatuses
  }

  getStatuses(): Record<HotkeyAction, HotkeyStatus> {
    return this.statuses
  }

  unregisterAll(): void {
    globalShortcut.unregisterAll()
  }
}
