import { z } from 'zod'
import { sourceId, text } from './common.js'

export const question = z.strictObject({ question: text })
export const answer = z.strictObject({ answer: text, references: z.array(sourceId) })
