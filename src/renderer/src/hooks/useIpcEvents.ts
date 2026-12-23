import { useEffect } from 'react'
import { useAppStore } from '../store/useAppStore'

// Both live and batch STT update the same pending text. A newer phrase, manual
// answer, pause or session transition invalidates the outstanding classifier.
function watchQuestions(): { onStreamEnd: (requestId: string) => void; dispose: () => void } {
  let generation = 0
  let deferredRequest: string | null = null
  const checkPending = (): void => {
    deferredRequest = null
    const token = ++generation
    const state = useAppStore.getState()
    const question = state.pendingAutoQuestion
    const { audio } = state.settings
    if (
      !question || !state.isListening || state.sessionTransitioning || state.answerHeld ||
      !audio.autoTriggerAnswer || state.activeTab === 'mock' ||
      (!audio.captureSystemAudio && !audio.captureMicrophone)
    ) return
    if (state.isStreaming) {
      deferredRequest = state.activeRequestId
      return
    }

    // Both mode only answers the interviewer. In Mic Only, ask by voice.
    const questionSpeaker = audio.captureSystemAudio ? 'interviewer' : 'user'
    let speechEndedAt: number | undefined
    for (let i = state.transcript.length - 1; i >= 0; i--) {
      if (state.transcript[i].speaker === questionSpeaker) {
        speechEndedAt = state.transcript[i].speechEndedAt
        break
      }
    }

    // Coalesce clips released together when an earlier transcription completes.
    queueMicrotask(async () => {
      if (token !== generation) return
      try {
        const isQuestion = await window.copilotApi.checkIsQuestion(question)
        if (isQuestion && token === generation && !useAppStore.getState().answerHeld) {
          await useAppStore.getState().triggerAnswer({
            questionOverride: question,
            ...(speechEndedAt !== undefined ? { speechEndedAt } : {})
          })
        }
      } catch (err) {
        if (token === generation) {
          useAppStore.getState().setStatusNotice({
            type: 'error',
            text: `Automatic question check failed: ${err instanceof Error ? err.message : String(err)}`
          })
        }
      }
    })
  }
  const unsubscribe = useAppStore.subscribe((state, prev) => {
    if (
      state.sessionEpoch !== prev.sessionEpoch ||
      state.sessionTransitioning !== prev.sessionTransitioning ||
      state.isListening !== prev.isListening ||
      (state.activeTab === 'mock') !== (prev.activeTab === 'mock') ||
      state.settings.audio.autoTriggerAnswer !== prev.settings.audio.autoTriggerAnswer ||
      state.settings.audio.captureSystemAudio !== prev.settings.audio.captureSystemAudio ||
      state.settings.audio.captureMicrophone !== prev.settings.audio.captureMicrophone ||
      state.settings.stt.provider !== prev.settings.stt.provider
    ) {
      generation++
      deferredRequest = null
    } else if (state.pendingAutoQuestion !== prev.pendingAutoQuestion) {
      checkPending()
    } else if (state.activeRequestId !== prev.activeRequestId) {
      generation++
      if (state.activeRequestId) deferredRequest = null
    }
  })
  return {
    onStreamEnd: (requestId) => {
      if (deferredRequest === requestId) checkPending()
    },
    dispose: () => {
      generation++
      unsubscribe()
    }
  }
}

export function useIpcEvents(toggleListening: () => Promise<void>): void {
  useEffect(() => {
    const questions = watchQuestions()
    let bufferedReqId: string | null = null
    let bufferedText = ''
    let rafId: number | null = null
    let flushTimer: ReturnType<typeof setTimeout> | undefined

    const flushBufferedDelta = (): void => {
      if (flushTimer !== undefined) {
        clearTimeout(flushTimer)
        flushTimer = undefined
      }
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
      if (ev.requestId !== useAppStore.getState().activeRequestId) return
      if (ev.type === 'delta' && ev.text) {
        if (bufferedReqId && bufferedReqId !== ev.requestId) {
          flushBufferedDelta()
        }
        bufferedReqId = ev.requestId
        bufferedText += ev.text
        if (rafId === null && flushTimer === undefined) {
          // Coalesce fragmented Markdown, but don't let Chromium suspend the
          // first sentence behind a delayed frame on a covered overlay.
          const opening = useAppStore.getState().currentAnswer.length < 96
          flushTimer = setTimeout(flushBufferedDelta, opening ? 8 : 75)
          rafId = requestAnimationFrame(flushBufferedDelta)
        }
        return
      }

      if (ev.type === 'done' || ev.type === 'error') {
        flushBufferedDelta()
        bufferedReqId = null
      }
      useAppStore.getState().handleLlmStreamEvent(ev)
      if (ev.type === 'done' || ev.type === 'error') questions.onStreamEnd(ev.requestId)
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
      if (store.sessionTransitioning) return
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
      if (store.sessionTransitioning) return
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
      questions.dispose()
      flushBufferedDelta()
      unsubLlm()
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
