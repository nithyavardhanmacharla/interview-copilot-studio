import { readFile } from 'fs/promises'
import { extname } from 'path'
import mammoth from 'mammoth'
import { PDFParse } from 'pdf-parse'

export async function parseDocumentFromPath(
  filePath: string
): Promise<{ text: string; fileType: string; sizeBytes: number }> {
  const buffer = await readFile(filePath)
  const ext = extname(filePath).toLowerCase()
  return parseDocumentFromBuffer(buffer, ext, filePath)
}

export async function parseDocumentFromBuffer(
  buffer: Buffer,
  extOrName: string,
  _label = 'document'
): Promise<{ text: string; fileType: string; sizeBytes: number }> {
  const ext = extOrName.startsWith('.')
    ? extOrName.toLowerCase()
    : extname(extOrName).toLowerCase()
  const sizeBytes = buffer.byteLength

  if (ext === '.pdf') {
    const parser = new PDFParse({ data: new Uint8Array(buffer) })
    try {
      const result = await parser.getText()
      const cleaned = (result.text ?? '').replace(/\n{3,}/g, '\n\n').trim()
      return { text: cleaned, fileType: 'pdf', sizeBytes }
    } finally {
      await parser.destroy().catch(() => {})
    }
  }

  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer })
    const cleaned = (result.value ?? '').replace(/\n{3,}/g, '\n\n').trim()
    return { text: cleaned, fileType: 'docx', sizeBytes }
  }

  if (ext === '.md' || ext === '.markdown' || ext === '.txt' || ext === '.text') {
    const cleaned = buffer.toString('utf8').replace(/\r\n/g, '\n').trim()
    return {
      text: cleaned,
      fileType: ext.replace('.', '') || 'txt',
      sizeBytes
    }
  }

  // Fallback: attempt UTF-8 text decode for .json, .csv, .ts, .py, etc.
  const fallback = buffer.toString('utf8').replace(/\r\n/g, '\n').trim()
  return {
    text: fallback,
    fileType: ext.replace('.', '') || 'text',
    sizeBytes
  }
}
