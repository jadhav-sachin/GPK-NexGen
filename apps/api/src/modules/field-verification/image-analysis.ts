import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { DomainError } from '../policy/index.js'

export type AllowedMimeType = 'image/jpeg' | 'image/png' | 'image/webp'

export type AnalyzedImage = {
  readonly mimeType: AllowedMimeType
  readonly byteSize: number
  readonly width: number | null
  readonly height: number | null
  readonly sha256: string
  readonly dhash: string | null
  readonly cropDhashes: readonly string[]
  readonly clarityVariance: number | null
  readonly isUnclear: boolean
  readonly exifTimestamp: string | null
}

const MAX_IMAGE_BYTES = 2 * 1024 * 1024
const MIN_IMAGE_BYTES = 16

function verifyMagicBytes(buf: Buffer, mimeType: AllowedMimeType): boolean {
  if (buf.length < 12) return false
  if (mimeType === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    )
  }
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  }
  if (mimeType === 'image/webp') {
    return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP'
  }
  return false
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

function decodePngGrayscale(buf: Buffer): {
  width: number
  height: number
  gray: Uint8Array
} | null {
  if (!verifyMagicBytes(buf, 'image/png') || buf.length < 33) return null
  let offset = 8
  let width = 0
  let height = 0
  let colorType = 0
  const idatChunks: Buffer[] = []

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset)
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii')
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > buf.length) break
    const data = buf.subarray(dataStart, dataEnd)
    if (type === 'IHDR' && data.length >= 13) {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      const bitDepth = data[8] ?? 0
      colorType = data[9] ?? 0
      const interlace = data[12] ?? 0
      if (interlace !== 0 || bitDepth !== 8 || width === 0 || height === 0 || width > 4096 || height > 4096) {
        return null
      }
    } else if (type === 'IDAT') {
      idatChunks.push(data)
    } else if (type === 'IEND') {
      break
    }
    offset = dataEnd + 4
  }

  if (width === 0 || height === 0 || idatChunks.length === 0) return null
  const bpp =
    colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0
  if (bpp === 0) return null

  let raw: Buffer
  try {
    raw = inflateSync(Buffer.concat(idatChunks))
  } catch {
    return null
  }

  const stride = width * bpp
  if (raw.length < height * (stride + 1)) return null

  const recon = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const rowInStart = y * (stride + 1) + 1
    const rowOutStart = y * stride
    for (let x = 0; x < stride; x++) {
      const val = raw[rowInStart + x] ?? 0
      const left = x >= bpp ? (recon[rowOutStart + x - bpp] ?? 0) : 0
      const up = y > 0 ? (recon[rowOutStart - stride + x] ?? 0) : 0
      const upLeft = y > 0 && x >= bpp ? (recon[rowOutStart - stride + x - bpp] ?? 0) : 0
      let out = val
      if (filter === 1) out = (val + left) & 0xff
      else if (filter === 2) out = (val + up) & 0xff
      else if (filter === 3) out = (val + ((left + up) >> 1)) & 0xff
      else if (filter === 4) out = (val + paethPredictor(left, up, upLeft)) & 0xff
      recon[rowOutStart + x] = out
    }
  }

  const gray = new Uint8Array(width * height)
  for (let i = 0, p = 0; i < width * height; i++, p += bpp) {
    if (bpp === 1 || bpp === 2) {
      gray[i] = recon[p] ?? 0
    } else {
      const r = recon[p] ?? 0
      const g = recon[p + 1] ?? 0
      const b = recon[p + 2] ?? 0
      gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
    }
  }
  return { width, height, gray }
}

function computeRegionDhash(
  gray: Uint8Array,
  imgW: number,
  imgH: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): string {
  // 9x8 grid -> 64-bit horizontal gradient hash
  const cols = 9
  const rows = 8
  const samples = new Float64Array(cols * rows)
  for (let r = 0; r < rows; r++) {
    const sy = Math.min(imgH - 1, Math.floor(ry + ((r + 0.5) / rows) * rh))
    for (let c = 0; c < cols; c++) {
      const sx = Math.min(imgW - 1, Math.floor(rx + ((c + 0.5) / cols) * rw))
      samples[r * cols + c] = gray[sy * imgW + sx] ?? 0
    }
  }
  let hash = 0n
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < 8; c++) {
      const left = samples[r * cols + c] ?? 0
      const right = samples[r * cols + c + 1] ?? 0
      hash = (hash << 1n) | (left > right ? 1n : 0n)
    }
  }
  return hash.toString(16).padStart(16, '0')
}

function computeClarityVariance(gray: Uint8Array): number {
  if (gray.length === 0) return 0
  let sum = 0
  const step = Math.max(1, Math.floor(gray.length / 4096))
  let count = 0
  for (let i = 0; i < gray.length; i += step) {
    sum += gray[i] ?? 0
    count++
  }
  const mean = sum / Math.max(1, count)
  let sq = 0
  for (let i = 0; i < gray.length; i += step) {
    const d = (gray[i] ?? 0) - mean
    sq += d * d
  }
  return Math.round(Math.sqrt(sq / Math.max(1, count)) * 100) / 100
}

function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  let offset = 2
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) break
    const marker = buf[offset + 1] ?? 0
    if (marker === 0xd9 || marker === 0xda) break
    const len = buf.readUInt16BE(offset + 2)
    if (len < 2 || offset + 2 + len > buf.length) break
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)) {
      if (len >= 7) {
        const height = buf.readUInt16BE(offset + 5)
        const width = buf.readUInt16BE(offset + 7)
        if (width > 0 && height > 0) return { width, height }
      }
    }
    offset += 2 + len
  }
  return null
}

function parseWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null
  const chunk = buf.subarray(12, 16).toString('ascii')
  if (chunk === 'VP8X' && buf.length >= 30) {
    const width = 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16))
    const height = 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16))
    return { width, height }
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    const width = buf.readUInt16LE(26) & 0x3fff
    const height = buf.readUInt16LE(28) & 0x3fff
    if (width > 0 && height > 0) return { width, height }
  }
  return null
}

function extractExifTimestamp(buf: Buffer): string | null {
  const sample = buf.subarray(0, Math.min(buf.length, 32_768)).toString('latin1')
  const match = sample.match(/\b(20\d{2}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})\b/)
  if (!match) return null
  const iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

export function hammingSimilarity(hexA: string, hexB: string): number {
  if (!/^[0-9a-f]{16}$/i.test(hexA) || !/^[0-9a-f]{16}$/i.test(hexB)) return 0
  let xor = BigInt(`0x${hexA}`) ^ BigInt(`0x${hexB}`)
  let diff = 0
  while (xor > 0n) {
    diff += Number(xor & 1n)
    xor >>= 1n
  }
  return Math.round((1 - diff / 64) * 10_000) / 10_000
}

export function analyzeImageBase64(
  dataBase64: string,
  mimeType: AllowedMimeType,
): { readonly buffer: Buffer; readonly analysis: AnalyzedImage } {
  const cleanB64 = dataBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim()
  const buffer = Buffer.from(cleanB64, 'base64')
  if (buffer.length < MIN_IMAGE_BYTES || buffer.length > MAX_IMAGE_BYTES) {
    throw new DomainError(
      'VALIDATION',
      `Image byte size must be between ${MIN_IMAGE_BYTES} and ${MAX_IMAGE_BYTES} bytes`,
    )
  }
  if (!verifyMagicBytes(buffer, mimeType)) {
    throw new DomainError('VALIDATION', `Image bytes do not match declared MIME type ${mimeType}`)
  }

  const sha256 = createHash('sha256').update(buffer).digest('hex')
  const exifTimestamp = extractExifTimestamp(buffer)

  if (mimeType === 'image/png') {
    const decoded = decodePngGrayscale(buffer)
    if (decoded) {
      const { width, height, gray } = decoded
      const dhash = computeRegionDhash(gray, width, height, 0, 0, width, height)
      const cropDhashes = [
        // Central 60% crop
        computeRegionDhash(
          gray,
          width,
          height,
          Math.floor(width * 0.2),
          Math.floor(height * 0.2),
          Math.max(8, Math.floor(width * 0.6)),
          Math.max(8, Math.floor(height * 0.6)),
        ),
        // Top-left 65% crop
        computeRegionDhash(gray, width, height, 0, 0, Math.max(8, Math.floor(width * 0.65)), Math.max(8, Math.floor(height * 0.65))),
      ]
      const clarityVariance = computeClarityVariance(gray)
      const isUnclear = width < 32 || height < 32 || clarityVariance < 3.0
      return {
        buffer,
        analysis: {
          mimeType,
          byteSize: buffer.length,
          width,
          height,
          sha256,
          dhash,
          cropDhashes,
          clarityVariance,
          isUnclear,
          exifTimestamp,
        },
      }
    }
    const width = buffer.length >= 24 ? buffer.readUInt32BE(16) : null
    const height = buffer.length >= 24 ? buffer.readUInt32BE(20) : null
    return {
      buffer,
      analysis: {
        mimeType,
        byteSize: buffer.length,
        width,
        height,
        sha256,
        dhash: null,
        cropDhashes: [],
        clarityVariance: null,
        isUnclear: (width ?? 0) < 32 || (height ?? 0) < 32,
        exifTimestamp,
      },
    }
  }

  const dims = mimeType === 'image/jpeg' ? parseJpegDimensions(buffer) : parseWebpDimensions(buffer)
  return {
    buffer,
    analysis: {
      mimeType,
      byteSize: buffer.length,
      width: dims?.width ?? null,
      height: dims?.height ?? null,
      sha256,
      dhash: null,
      cropDhashes: [],
      clarityVariance: null,
      isUnclear: dims !== null && (dims.width < 32 || dims.height < 32),
      exifTimestamp,
    },
  }
}
