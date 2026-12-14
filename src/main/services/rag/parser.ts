import { readFile } from 'fs/promises'
import { extname } from 'path'
import mammoth from 'mammoth'
import { PDFParse } from 'pdf-parse'
import * as XLSX from 'xlsx'
import { parseDataUrl, type ChatImageInput } from '../llm/types'

export interface ParsedDocumentResult {
  text: string
  fileType: string
  sizeBytes: number
  ocrImages?: ChatImageInput[]
}

const IMAGE_MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp'
}

export async function parseDocumentFromPath(
  filePath: string
): Promise<ParsedDocumentResult> {
  const buffer = await readFile(filePath)
  const ext = extname(filePath).toLowerCase()
  return parseDocumentFromBuffer(buffer, ext, filePath)
}

export async function parseDocumentFromBuffer(
  buffer: Buffer,
  extOrName: string,
  _label = 'document'
): Promise<ParsedDocumentResult> {
  const ext = extOrName.startsWith('.')
    ? extOrName.toLowerCase()
    : extname(extOrName).toLowerCase()
  const sizeBytes = buffer.byteLength

  if (IMAGE_MIME_MAP[ext]) {
    return {
      text: '',
      fileType: ext.replace('.', ''),
      sizeBytes,
      ocrImages: [
        {
          mimeType: IMAGE_MIME_MAP[ext],
          base64Data: buffer.toString('base64')
        }
      ]
    }
  }

  if (ext === '.pdf') {
    const parser = new PDFParse({ data: new Uint8Array(buffer) })
    try {
      const result = await parser.getText()
      const cleaned = (result.text ?? '').replace(/\n{3,}/g, '\n\n').trim()
      if (cleaned.length >= 80) {
        return { text: cleaned, fileType: 'pdf', sizeBytes }
      }

      // Scanned/image-only PDF fallback: render up to first 4 pages for Vision OCR
      const shots = await parser.getScreenshot({
        first: 4,
        desiredWidth: 1400,
        imageDataUrl: true,
        imageBuffer: false
      })
      const ocrImages = (shots.pages ?? [])
        .map((p) => p.dataUrl)
        .filter((u): u is string => typeof u === 'string' && u.length > 0)
        .map((u) => parseDataUrl(u))

      return {
        text: cleaned,
        fileType: 'pdf',
        sizeBytes,
        ocrImages: ocrImages.length > 0 ? ocrImages : undefined
      }
    } finally {
      await parser.destroy().catch(() => {})
    }
  }

  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer })
    const cleaned = (result.value ?? '').replace(/\n{3,}/g, '\n\n').trim()
    return { text: cleaned, fileType: 'docx', sizeBytes }
  }

  if (ext === '.xlsx' || ext === '.xls' || ext === '.csv' || ext === '.tsv') {
    const workbook = XLSX.read(buffer, { type: 'buffer' })
    const sheetTexts: string[] = []
    for (const sheetName of workbook.SheetNames.slice(0, 8)) {
      const sheet = workbook.Sheets[sheetName]
      if (!sheet) continue
      const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).trim()
      if (csv) {
        sheetTexts.push(`## Sheet: ${sheetName}\n${csv}`)
      }
    }
    return {
      text: sheetTexts.join('\n\n').trim(),
      fileType: ext.replace('.', '') || 'spreadsheet',
      sizeBytes
    }
  }

  if (ext === '.md' || ext === '.markdown' || ext === '.txt' || ext === '.text') {
    const cleaned = buffer.toString('utf8').replace(/\r\n/g, '\n').trim()
    return {
      text: cleaned,
      fileType: ext.replace('.', '') || 'txt',
      sizeBytes
    }
  }

  const fallback = buffer.toString('utf8').replace(/\r\n/g, '\n').trim()
  return {
    text: fallback,
    fileType: ext.replace('.', '') || 'text',
    sizeBytes
  }
}
