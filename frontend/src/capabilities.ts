/** Mirrors `backend/app/capabilities.py`: one vocabulary, ordered for display. */
export const CAPABILITIES = [
  'chat',
  'tools',
  'vision',
  'reasoning',
  'json',
  'embedding',
  'image',
  'video',
  'audio',
  'ocr',
] as const

export type Capability = (typeof CAPABILITIES)[number]

const LABELS: Record<Capability, string> = {
  chat: 'Chat',
  tools: 'Tools',
  vision: 'Vision',
  reasoning: 'Reasoning',
  json: 'JSON',
  embedding: 'Embeddings',
  image: 'Image gen',
  video: 'Video gen',
  audio: 'Audio',
  ocr: 'OCR',
}

export const capabilityLabel = (id: string): string =>
  LABELS[id as Capability] ?? id

/** Known ids in canonical order; anything else is ignored. */
export const orderedCapabilities = (ids: string[] | undefined): Capability[] =>
  CAPABILITIES.filter((capability) => ids?.includes(capability))
