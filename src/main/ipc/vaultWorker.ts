import { parentPort, workerData } from 'node:worker_threads'
import { stageStore, type Vault, type VaultWrite } from './vaultFile'

const vault: Vault = { documents: [], ragChunks: [], sessions: [] }
const { path, key } = workerData as { path: string; key: Uint8Array }

parentPort!.on('message', (update: VaultWrite) => {
  // Unchanged document text, embeddings and historical sessions stay here.
  // The main process only posts the session(s) that changed in this batch.
  if (update.documents) vault.documents = update.documents
  if (update.ragChunks) vault.ragChunks = update.ragChunks
  const sessions = new Map(vault.sessions.map((session) => [session.id, session]))
  for (const session of update.changedSessions) sessions.set(session.id, session)
  vault.sessions = update.sessionIds.map((id) => {
    const session = sessions.get(id)
    if (!session) throw new Error('Vault worker is missing a session')
    return session
  })
  stageStore(path, key, update.metadata, vault)
  parentPort!.postMessage('ready')
})
