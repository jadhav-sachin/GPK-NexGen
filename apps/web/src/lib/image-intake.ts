export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number]

export const MAX_RAW_IMAGE_BYTES = 10 * 1024 * 1024 // 10 MB before compression
export const MAX_COMPRESSED_IMAGE_BYTES = 3_800_000 // ~3.8 MB base64-safe limit
export const MAX_IMAGE_DIMENSION = 1280

export type ImageValidationError = 'unsupportedType' | 'tooLarge' | 'invalidImage'

export type PreparedIntakeImage = {
  readonly mimeType: 'image/jpeg'
  readonly dataBase64: string
  readonly previewUrl: string
  readonly originalBytes: number
  readonly compressedBytes: number
}

export function validateImageFile(file: { type: string; size: number }): ImageValidationError | null {
  if (!(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) {
    return 'unsupportedType'
  }
  if (file.size <= 0) {
    return 'invalidImage'
  }
  if (file.size > MAX_RAW_IMAGE_BYTES) {
    return 'tooLarge'
  }
  return null
}

export function computeScaledDimensions(
  width: number,
  height: number,
  maxDimension = MAX_IMAGE_DIMENSION,
): { readonly width: number; readonly height: number } {
  if (width <= 0 || height <= 0) return { width: maxDimension, height: maxDimension }
  const longest = Math.max(width, height)
  if (longest <= maxDimension) return { width: Math.round(width), height: Math.round(height) }
  const scale = maxDimension / longest
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

export function estimateBase64Bytes(dataBase64: string): number {
  const cleaned = dataBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').replace(/\s+/g, '')
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding)
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Failed to decode image'))
    img.src = src
  })
}

/**
 * Validates, resizes, compresses, and re-encodes the image via Canvas so all
 * EXIF / GPS / camera metadata is stripped before leaving the browser.
 */
export async function prepareIntakeImage(
  file: File,
): Promise<{ ok: true; image: PreparedIntakeImage } | { ok: false; error: ImageValidationError }> {
  const validationError = validateImageFile(file)
  if (validationError) return { ok: false, error: validationError }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await loadHtmlImage(objectUrl)
    const { width, height } = computeScaledDimensions(img.naturalWidth || img.width, img.naturalHeight || img.height)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return { ok: false, error: 'invalidImage' }
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(img, 0, 0, width, height)

    const qualities = [0.82, 0.7, 0.56, 0.44]
    let dataUrl = ''
    let dataBase64 = ''
    let compressedBytes = 0

    for (const quality of qualities) {
      dataUrl = canvas.toDataURL('image/jpeg', quality)
      dataBase64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '')
      compressedBytes = estimateBase64Bytes(dataBase64)
      if (compressedBytes <= MAX_COMPRESSED_IMAGE_BYTES) break
    }

    if (!dataBase64 || compressedBytes > MAX_COMPRESSED_IMAGE_BYTES) {
      return { ok: false, error: 'tooLarge' }
    }

    return {
      ok: true,
      image: {
        mimeType: 'image/jpeg',
        dataBase64,
        previewUrl: dataUrl,
        originalBytes: file.size,
        compressedBytes,
      },
    }
  } catch {
    return { ok: false, error: 'invalidImage' }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export function formatFileSizeKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${Math.round(kb)} KB`
  return `${(kb / 1024).toFixed(1)} MB`
}
