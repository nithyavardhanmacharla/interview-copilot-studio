import React, { useState } from 'react'
import {
  FileText,
  FolderOpen,
  Plus,
  Search,
  Trash2,
  UserCog
} from 'lucide-react'
import type {
  DocumentKind,
  ProgrammingLanguage,
  RagRetrievedChunk
} from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'

const LANGUAGES: ProgrammingLanguage[] = [
  'Python',
  'C++',
  'Java',
  'TypeScript',
  'C'
]

export const ContextHub: React.FC = () => {
  const documents = useAppStore((s) => s.documents)
  const settings = useAppStore((s) => s.settings)
  const setDocuments = useAppStore((s) => s.setDocuments)
  const saveSettings = useAppStore((s) => s.saveSettings)
  const setStatusNotice = useAppStore((s) => s.setStatusNotice)

  const [uploadKind, setUploadKind] = useState<DocumentKind>('resume')
  const [pasteName, setPasteName] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [busy, setBusy] = useState(false)

  const [ragQuery, setRagQuery] = useState('')
  const [ragHits, setRagHits] = useState<RagRetrievedChunk[]>([])

  const [personaDraft, setPersonaDraft] = useState(settings.persona)
  const [personaSavedMsg, setPersonaSavedMsg] = useState(false)

  const handleUploadFiles = async (kind: DocumentKind): Promise<void> => {
    setBusy(true)
    try {
      const res = await window.copilotApi.openAndIngestFiles(kind)
      setDocuments(res.docs)
      if (res.added.length > 0) {
        setStatusNotice({
          type: 'info',
          text: `Indexed ${res.added.length} ${kind} document(s) into local RAG.`
        })
      }
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setBusy(false)
    }
  }

  const handleSavePastedText = async (): Promise<void> => {
    if (!pasteText.trim()) return
    setBusy(true)
    try {
      const res = await window.copilotApi.ingestText(
        pasteName.trim() || `${uploadKind.toUpperCase()} Context`,
        uploadKind,
        pasteText
      )
      setDocuments(res.docs)
      setPasteName('')
      setPasteText('')
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteDoc = async (id: string): Promise<void> => {
    const docs = await window.copilotApi.deleteDoc(id)
    setDocuments(docs)
  }

  const handleTestRag = async (): Promise<void> => {
    if (!ragQuery.trim()) return
    const hits = await window.copilotApi.retrieveRag(ragQuery, 4)
    setRagHits(hits)
  }

  const handleSavePersona = async (): Promise<void> => {
    await saveSettings({
      ...settings,
      persona: personaDraft
    })
    setPersonaSavedMsg(true)
    setTimeout(() => setPersonaSavedMsg(false), 1600)
  }

  return (
    <div className="h-full space-y-4 overflow-y-auto px-3.5 py-3 text-xs">
      {/* Document Upload & Paste */}
      <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
            <FileText className="h-3.5 w-3.5 text-sky-400" />
            Local Resume, JD & Project Knowledge Base
          </h3>
          <span className="text-[10px] text-slate-400">PDF · DOCX · MD · TXT</span>
        </div>

        <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
          {(['resume', 'jd', 'project'] as DocumentKind[]).map((k) => (
            <button
              key={k}
              onClick={() => setUploadKind(k)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold uppercase ${
                uploadKind === k
                  ? 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/40'
                  : 'bg-white/5 text-slate-400 hover:text-slate-200'
              }`}
            >
              {k === 'jd' ? 'Job Description' : k}
            </button>
          ))}
          <button
            disabled={busy}
            onClick={() => void handleUploadFiles(uploadKind)}
            className="ml-auto flex items-center gap-1.5 rounded-md bg-emerald-500/25 px-3 py-1 text-[11px] font-semibold text-emerald-100 hover:bg-emerald-500/35 disabled:opacity-50"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Upload {uploadKind.toUpperCase()} File
          </button>
        </div>

        {/* Paste Text Box */}
        <div className="space-y-1.5 rounded-lg border border-white/10 bg-slate-950/60 p-2">
          <input
            type="text"
            value={pasteName}
            onChange={(e) => setPasteName(e.target.value)}
            placeholder={`Title (e.g. Stripe Backend JD, Distributed Cache Project)`}
            className="w-full rounded border border-white/10 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 outline-none focus:border-sky-400/50"
          />
          <textarea
            rows={3}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="Or paste Resume / Job Description / Architecture Notes directly..."
            className="w-full rounded border border-white/10 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-100 outline-none focus:border-sky-400/50"
          />
          <div className="flex justify-end">
            <button
              disabled={busy || !pasteText.trim()}
              onClick={() => void handleSavePastedText()}
              className="flex items-center gap-1 rounded bg-sky-500/25 px-2.5 py-1 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/40 disabled:opacity-40"
            >
              <Plus className="h-3 w-3" /> Index Pasted Text
            </button>
          </div>
        </div>

        {/* Indexed Documents List */}
        <div className="mt-2.5 space-y-1.5">
          {documents.length === 0 ? (
            <p className="text-[11px] text-slate-400">
              No personal documents indexed yet.
            </p>
          ) : (
            documents.map((doc) => (
              <div
                key={doc.id}
                className="flex items-start justify-between gap-2 rounded-lg border border-white/10 bg-slate-950/60 px-2.5 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-indigo-300">
                      {doc.kind}
                    </span>
                    <span className="truncate font-semibold text-slate-100">
                      {doc.name}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {doc.chunkCount} chunks · {Math.round(doc.charCount / 100) / 10}k chars
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[10.5px] text-slate-400">
                    {doc.preview}
                  </p>
                </div>
                <button
                  onClick={() => void handleDeleteDoc(doc.id)}
                  className="rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                  title="Remove Document"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Local RAG Retrieval Tester */}
      <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
        <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-100">
          <Search className="h-3.5 w-3.5 text-emerald-400" />
          BM25 / TF-IDF Retrieval Inspector
        </h3>
        <div className="flex gap-1.5">
          <input
            type="text"
            value={ragQuery}
            onChange={(e) => setRagQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleTestRag()
            }}
            placeholder="Test query (e.g. distributed caching, leadership conflict)..."
            className="flex-1 rounded border border-white/15 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-100 outline-none"
          />
          <button
            onClick={() => void handleTestRag()}
            className="rounded bg-emerald-500/25 px-3 py-1 text-[11px] font-semibold text-emerald-100 hover:bg-emerald-500/35"
          >
            Retrieve
          </button>
        </div>
        {ragHits.length > 0 && (
          <div className="mt-2 space-y-1.5">
            {ragHits.map((hit) => (
              <div
                key={hit.chunkId}
                className="rounded border border-white/10 bg-slate-950/70 p-2 text-[11px]"
              >
                <div className="mb-0.5 flex justify-between text-[10px] text-sky-300">
                  <span>
                    [{hit.kind.toUpperCase()}] {hit.docName}
                  </span>
                  <span className="font-mono">score {hit.score}</span>
                </div>
                <p className="line-clamp-3 text-slate-300">{hit.text}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Persona & Instructions */}
      <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
        <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-100">
          <UserCog className="h-3.5 w-3.5 text-amber-400" />
          Persona & Coding Preferences
        </h3>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[10px] text-slate-400">
              Preferred Coding Language
            </label>
            <select
              value={personaDraft.preferredLanguage}
              onChange={(e) =>
                setPersonaDraft({
                  ...personaDraft,
                  preferredLanguage: e.target.value as ProgrammingLanguage
                })
              }
              className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
            >
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[10px] text-slate-400">
              Years of Experience
            </label>
            <input
              type="text"
              value={personaDraft.yearsExperience}
              onChange={(e) =>
                setPersonaDraft({ ...personaDraft, yearsExperience: e.target.value })
              }
              className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
            />
          </div>
          <div className="col-span-2">
            <label className="mb-1 block text-[10px] text-slate-400">Target Role</label>
            <input
              type="text"
              value={personaDraft.targetRole}
              onChange={(e) =>
                setPersonaDraft({ ...personaDraft, targetRole: e.target.value })
              }
              className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
            />
          </div>
          <div className="col-span-2">
            <label className="mb-1 block text-[10px] text-slate-400">
              Tone & Cadence Instructions
            </label>
            <textarea
              rows={2}
              value={personaDraft.toneInstructions}
              onChange={(e) =>
                setPersonaDraft({ ...personaDraft, toneInstructions: e.target.value })
              }
              className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
            />
          </div>
          <div className="col-span-2">
            <label className="mb-1 block text-[10px] text-slate-400">
              Words / Phrases to Avoid
            </label>
            <input
              type="text"
              value={personaDraft.avoidPhrases}
              onChange={(e) =>
                setPersonaDraft({ ...personaDraft, avoidPhrases: e.target.value })
              }
              className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
            />
          </div>
          <div className="col-span-2 flex items-center justify-between rounded border border-white/10 bg-slate-950/60 px-2.5 py-1.5">
            <div>
              <div className="text-[11px] font-medium text-slate-200">
                Optional Ollama Vector Embeddings Boost
              </div>
              <div className="text-[10px] text-slate-400">
                Requires local Ollama model (e.g. nomic-embed-text)
              </div>
            </div>
            <input
              type="checkbox"
              checked={personaDraft.useOllamaEmbeddings}
              onChange={(e) =>
                setPersonaDraft({
                  ...personaDraft,
                  useOllamaEmbeddings: e.target.checked
                })
              }
              className="h-4 w-4 accent-sky-400"
            />
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-end gap-2">
          {personaSavedMsg && (
            <span className="text-[11px] text-emerald-400">Saved!</span>
          )}
          <button
            onClick={() => void handleSavePersona()}
            className="rounded-md bg-sky-500/25 px-3 py-1 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/40"
          >
            Save Persona Settings
          </button>
        </div>
      </section>
    </div>
  )
}
