import { describe, expect, it, vi } from 'vitest'
import {
  createFallbackIntakeExtractor,
  createGeminiIntakeExtractor,
  validateIntakeImage,
} from '../../Backend/src/ai/intake/index.js'
import {
  computeScaledDimensions,
  estimateBase64Bytes,
  formatFileSizeKb,
  validateImageFile,
} from '../../Frontend/src/lib/image-intake.js'
import type { CategoryPolicy } from '../../Backend/src/modules/policy/index.js'

const sampleCategory: CategoryPolicy = {
  categoryId: 'CAT-ROAD',
  category: 'Roads and Infrastructure',
  subcategory: 'Potholes / damaged roads',
  responsibleDepartmentId: 'DEPT-PWD',
  defaultAssignee: 'Roads Desk',
  slaDays: 5,
  defaultPriority: 'HIGH',
  sensitive: false,
  identityHiding: false,
  autoResolutionAllowed: true,
  policyNote: 'Routine confirmation required',
  policyVersion: 'a'.repeat(64),
}

// Minimal valid magic-byte payloads (>= 12 bytes)
const validJpegBase64 = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
  Buffer.alloc(24, 0xaa),
]).toString('base64')

const validPngBase64 = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(24, 0xbb),
]).toString('base64')

const validWebpBase64 = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.alloc(24, 0xcc),
]).toString('base64')

describe('client image-intake helpers', () => {
  it('validates allowed image MIME types and size limits', () => {
    expect(validateImageFile({ type: 'image/jpeg', size: 1024 })).toBeNull()
    expect(validateImageFile({ type: 'image/png', size: 2048 })).toBeNull()
    expect(validateImageFile({ type: 'image/webp', size: 4096 })).toBeNull()
    expect(validateImageFile({ type: 'image/gif', size: 1024 })).toBe('unsupportedType')
    expect(validateImageFile({ type: 'application/pdf', size: 1024 })).toBe('unsupportedType')
    expect(validateImageFile({ type: 'image/jpeg', size: 0 })).toBe('invalidImage')
    expect(validateImageFile({ type: 'image/jpeg', size: 11 * 1024 * 1024 })).toBe('tooLarge')
  })

  it('scales oversized dimensions proportionally without upscaling smaller images', () => {
    expect(computeScaledDimensions(2560, 1280, 1280)).toEqual({ width: 1280, height: 640 })
    expect(computeScaledDimensions(800, 600, 1280)).toEqual({ width: 800, height: 600 })
  })

  it('estimates base64 decoded bytes and formats file sizes', () => {
    expect(estimateBase64Bytes(Buffer.alloc(300).toString('base64'))).toBe(300)
    expect(formatFileSizeKb(512)).toBe('512 B')
    expect(formatFileSizeKb(150 * 1024)).toBe('150 KB')
    expect(formatFileSizeKb(2 * 1024 * 1024)).toBe('2.0 MB')
  })
})

describe('server multimodal image intake', () => {
  it('validates JPEG, PNG, and WebP magic bytes and rejects spoofed headers', () => {
    expect(validateIntakeImage({ mimeType: 'image/jpeg', dataBase64: validJpegBase64 }).ok).toBe(true)
    expect(validateIntakeImage({ mimeType: 'image/png', dataBase64: validPngBase64 }).ok).toBe(true)
    expect(validateIntakeImage({ mimeType: 'image/webp', dataBase64: validWebpBase64 }).ok).toBe(true)
    expect(validateIntakeImage({ mimeType: 'image/jpeg', dataBase64: validPngBase64 }).ok).toBe(false)
    expect(validateIntakeImage({ mimeType: 'image/png', dataBase64: validJpegBase64 }).ok).toBe(false)
    expect(validateIntakeImage({ mimeType: 'image/jpeg', dataBase64: '!!!invalid!!!' }).ok).toBe(false)
  })

  it('passes inline image data to Gemini vision and populates draft fields safely', async () => {
    let capturedContents: unknown = null
    const generateContent = vi.fn(async (req: { contents: unknown }) => {
      capturedContents = req.contents
      return {
        text: JSON.stringify({
          reply: 'I see a large pothole on a road. Which broad locality is this in?',
          title: 'Large pothole on road',
          description: 'A large pothole is visible on the paved road surface.',
          categoryId: 'CAT-ROAD',
          location: null,
          urgency: 'HIGH',
          confidence: 0.88,
        }),
      }
    })
    const extractor = createGeminiIntakeExtractor(
      { models: { generateContent } } as unknown as Parameters<typeof createGeminiIntakeExtractor>[0],
      'gemini-2.5-flash',
    )
    const res = await extractor.extract({
      language: 'en',
      message: '',
      currentDraft: { title: null, description: null, categoryId: null, location: null, urgency: null },
      categories: [sampleCategory],
      image: { mimeType: 'image/jpeg', dataBase64: validJpegBase64 },
    })

    expect(Array.isArray(capturedContents)).toBe(true)
    const firstTurn = (capturedContents as Array<{ parts: Array<{ inlineData?: { mimeType: string; data: string } }> }>)[0]
    expect(firstTurn?.parts.some(p => p.inlineData?.mimeType === 'image/jpeg')).toBe(true)
    expect(res.draft.title).toBe('Large pothole on road')
    expect(res.draft.categoryId).toBe('CAT-ROAD')
    expect(res.draft.location).toBeNull()
    expect(res.draft.urgency).toBe('HIGH')
    expect(res.confidence).toBe(0.88)
  })

  it('returns an honest fallback reply when image is uploaded without Gemini configured', async () => {
    const extractor = createFallbackIntakeExtractor()
    const res = await extractor.extract({
      language: 'en',
      message: '',
      currentDraft: { title: null, description: null, categoryId: null, location: null, urgency: null },
      categories: [sampleCategory],
      image: { mimeType: 'image/jpeg', dataBase64: validJpegBase64 },
    })
    expect(res.draft.categoryId).toBeNull()
    expect(res.draft.location).toBeNull()
    expect(res.confidence).toBeNull()
    expect(res.reply.toLowerCase()).toContain('unavailable')
  })
})
