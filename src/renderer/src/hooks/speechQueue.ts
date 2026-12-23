import type { SpeakerRole, STTTranscribeRequest, STTTranscribeResult } from '../../../shared/types'

interface Job {
  request: STTTranscribeRequest & { providerOverride: STTTranscribeResult['provider'] }
  onResult: (result: STTTranscribeResult) => void
  early?: Promise<STTTranscribeResult | undefined>
  result?: STTTranscribeResult
  running: boolean
}

// The two audio channels share one timeline. Upload concurrently, but publish
// completed clips in capture order even when providers respond out of order.
export class SpeechQueue {
  private jobs: Job[] = []
  private preview?: { id: string; speaker: SpeakerRole; result: NonNullable<Job['early']> }

  // Reserve a slot without putting speculative work on the timeline. Only
  // the confirmed pause determines the order in which speakers are published.
  prepare(request: Job['request'], onReady?: (text: string, id: string) => void): boolean {
    if (this.preview || this.jobs.length >= 4) return false
    const id = crypto.randomUUID()
    const result = window.copilotApi.transcribeAudioChunk({ ...request, previewId: id })
      .catch(() => undefined)
    this.preview = { id, speaker: request.speaker, result }
    void result.then(value => {
      if (this.preview?.id === id && this.jobs.length === 0 && value?.text && !value.error) {
        onReady?.(value.text.trim(), id)
      }
    })
    return true
  }

  discard(speaker?: SpeakerRole): void {
    if (!this.preview || (speaker && speaker !== this.preview.speaker)) return
    window.copilotApi.cancelSpeechPreview(this.preview.id)
    this.preview = undefined
    this.pump()
  }

  submit(request: Job['request'], onResult: Job['onResult']): void {
    const job: Job = { request, onResult, running: false }
    if (this.preview?.speaker === request.speaker) {
      job.early = this.preview.result
      this.preview = undefined
      // Already occupying a reserved slot, even with queued work ahead.
      job.running = true
    }
    this.jobs.push(job)
    if (job.early) void this.run(job)
    this.pump()
  }

  cancel(speaker?: SpeakerRole): void {
    this.jobs = speaker ? this.jobs.filter((job) => job.request.speaker !== speaker) : []
    this.discard(speaker)
    this.pump()
  }

  private pump(): void {
    while (this.jobs[0]?.result) {
      const job = this.jobs.shift()!
      job.onResult(job.result!)
    }
    let available = 4 - Number(!!this.preview) - this.jobs.filter((job) => job.running).length
    for (const job of this.jobs) {
      if (available <= 0) break
      if (job.running || job.result) continue
      available--
      job.running = true
      void this.run(job)
    }
  }

  private async run(job: Job): Promise<void> {
    try {
      const early = job.early ? await job.early : undefined
      if (job.early && !this.jobs.includes(job)) return
      // On failure use the complete clip and ordinary provider fallback.
      job.result = early?.text.trim() && !early.error
        ? early : await window.copilotApi.transcribeAudioChunk(job.request)
    } catch (err) {
      job.result = {
        text: '',
        provider: job.request.providerOverride,
        latencyMs: 0,
        error: `Transcription error: ${err instanceof Error ? err.message : String(err)}`
      }
    }
    job.running = false
    if (this.jobs.includes(job)) this.pump()
  }
}
