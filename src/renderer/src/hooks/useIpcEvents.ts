import { useEffect } from 'react'
import { useAppStore } from '../store/useAppStore'

export function useIpcEvents(toggleListening: () => Promise<void>): void {
  useEffect(() => {
    let bufferedReqId: string | null = null
    let bufferedText = ''
    let rafId: number | null = null

    const flushBufferedDelta = (): void => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      if (bufferedReqId && bufferedText) {
        useAppStore.getState().appendAnswerDelta(bufferedReqId, bufferedText)
      }
      bufferedText = ''
    }

    const unsubLlm = window.copilotApi.onLlmStreamEvent((ev) => {
      if (ev.type === 'delta' && ev.text) {
        if (bufferedReqId && bufferedReqId !== ev.requestId) {
          bufferedText = ''
        }
        bufferedReqId = ev.requestId
        bufferedText += ev.text
        if (rafId === null) {
          rafId = requestAnimationFrame(flushBufferedDelta)
        }
        return
      }

      if (ev.type === 'done' || ev.type === 'error') {
        flushBufferedDelta()
        bufferedReqId = null
      }
      useAppStore.getState().handleLlmStreamEvent(ev)
    })

    const unsubLiveStt = window.copilotApi.onLiveSttEvent((ev) => {
      const store = useAppStore.getState()
      if (ev.fallbackToBatchProvider) {
        store.setInterim('interviewer', '')
        store.setInterim('user', '')
        store.setRuntimeSttProvider(ev.fallbackToBatchProvider)
        store.setActiveSttTarget(ev.fallbackToBatchProvider, null)
        if (ev.fallbackNotice) {
          store.setStatusNotice({ type: 'info', text: ev.fallbackNotice })
        }
        return
      }
      if (ev.fallbackNotice) {
        store.setStatusNotice({ type: 'info', text: ev.fallbackNotice })
      }
      if (ev.error) {
        store.setInterim(ev.speaker, '')
        store.setStatusNotice({ type: 'error', text: ev.error })
        return
      }
      store.setActiveSttTarget(ev.provider, ev.model ?? null)
      if (!ev.isFinal) {
        store.setInterim(ev.speaker, ev.text)
        return
      }
      store.addTranscriptEntry({
        id: `live_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        speaker: ev.speaker,
        speakerLabel: ev.speakerLabel,
        text: ev.text,
        timestamp: Date.now(),
        isFinal: true,
        sttLatencyMs: ev.latencyMs,
        provider: ev.model ? `${ev.provider}/${ev.model}` : ev.provider
      })

      if (ev.speaker === 'interviewer' && store.settings.audio.autoTriggerAnswer) {
        const candidateQ = useAppStore.getState().pendingAutoQuestion || ev.text
        void window.copilotApi.checkIsQuestion(candidateQ).then((isQ) => {
          if (isQ && !useAppStore.getState().isStreaming) {
            void useAppStore.getState().triggerAnswer({
              questionOverride: candidateQ
            })
          }
        })
      }
    })

    const unsubStealth = window.copilotApi.onStealthStatusChanged((status) => {
      useAppStore.getState().setStealthStatus(status)
    })

    const unsubOpacity = window.copilotApi.onOpacityChanged((opacity) => {
      const current = useAppStore.getState().settings
      useAppStore.setState({
        settings: {
          ...current,
          overlay: { ...current.overlay, opacity }
        }
      })
    })

    const unsubSnip = window.copilotApi.onSnippedImage((payload) => {
      const store = useAppStore.getState()
      store.addScreenshot(payload.dataUrl, 'Snip')
      void store.triggerAnswer({
        questionOverride:
          store.currentQuestion ||
          'Analyze and solve the coding problem / question in the snipped region.',
        imagesOverride: [
          ...store.screenshotQueue.map((s) => s.dataUrl),
          payload.dataUrl
        ]
      })
    })

    const unsubFull = window.copilotApi.onFullScreenCaptured((cap) => {
      const store = useAppStore.getState()
      store.addScreenshot(cap.dataUrl, 'Full Screen')
      void store.triggerAnswer({
        questionOverride:
          store.currentQuestion ||
          'Analyze the full screen capture and provide the complete solution / explanation.',
        imagesOverride: [
          ...store.screenshotQueue.map((s) => s.dataUrl),
          cap.dataUrl
        ]
      })
    })

    const unsubTab = window.copilotApi.onNavigateTab((tab) => {
      useAppStore.getState().setActiveTab(tab)
    })

    const unsubHotkeys = window.copilotApi.onHotkeyTriggered(({ action }) => {
      const store = useAppStore.getState()
      switch (action) {
        case 'toggleListening':
          void toggleListening()
          break
        case 'forceAnswer':
          void store.triggerAnswer()
          break
        case 'solveQueue':
          if (store.screenshotQueue.length > 0) {
            void store.triggerAnswer({
              questionOverride:
                store.currentQuestion ||
                `Solve all ${store.screenshotQueue.length} attached screenshots together.`
            })
          } else {
            void store.triggerAnswer()
          }
          break
        case 'clearBuffer':
          void store.clearActiveBuffer()
          break
        case 'scrollDown':
          store.triggerScroll('down')
          break
        case 'scrollUp':
          store.triggerScroll('up')
          break
        case 'modeBehavioral':
          store.setMode('behavioral')
          break
        case 'modeTechnical':
          store.setMode('technical')
          break
        case 'modeCoding':
          store.setMode('coding')
          break
        case 'modeSystemDesign':
          store.setMode('system-design')
          break
        case 'refineShorter':
          if (store.currentAnswer.trim()) {
            void store.triggerAnswer({
              questionOverride: store.currentQuestion,
              refineAction: 'shorter',
              previousAnswer: store.currentAnswer
            })
          }
          break
        case 'makeSimpler':
          if (store.currentAnswer.trim()) {
            void store.triggerAnswer({
              questionOverride: store.currentQuestion,
              refineAction: 'simple',
              previousAnswer: store.currentAnswer
            })
          } else if (store.currentQuestion.trim()) {
            void store.triggerAnswer({ questionOverride: store.currentQuestion })
          }
          break
        case 'toggleCueMode':
          void store.saveSettings({
            ...store.settings,
            overlay: {
              ...store.settings.overlay,
              cueMode: !store.settings.overlay.cueMode
            }
          })
          break
        default:
          break
      }
    })

    const unsubCompanion = window.copilotApi.onCompanionCommand((cmd) => {
      const store = useAppStore.getState()
      switch (cmd.action) {
        case 'toggle-listen':
          void toggleListening()
          break
        case 'ask':
          void store.triggerAnswer(
            cmd.question?.trim() ? { questionOverride: cmd.question.trim() } : undefined
          )
          break
        case 'stop':
          if (store.activeRequestId) {
            void window.copilotApi.abortLlmStream(store.activeRequestId)
            useAppStore.setState({
              isStreaming: false,
              activeRequestId: null,
              streamingStatusText: null
            })
          }
          break
        case 'clear':
          void store.clearActiveBuffer()
          break
        case 'mode':
          if (cmd.mode) {
            store.setMode(cmd.mode)
          }
          break
        case 'refine':
          if (cmd.refineAction && store.currentAnswer.trim()) {
            void store.triggerAnswer({
              questionOverride: store.currentQuestion,
              refineAction: cmd.refineAction,
              previousAnswer: store.currentAnswer
            })
          }
          break
        default:
          break
      }
    })

    return () => {
      flushBufferedDelta()
      unsubLlm()
      unsubLiveStt()
      unsubStealth()
      unsubOpacity()
      unsubSnip()
      unsubFull()
      unsubTab()
      unsubHotkeys()
      unsubCompanion()
    }
  }, [toggleListening])
}
