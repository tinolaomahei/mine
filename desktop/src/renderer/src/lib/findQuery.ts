// What file the person asked to find, from how they said it: "find the file
// called app dot tsx" → "app.tsx". The decisions model picks find-file but
// can't fill free text, so the name comes from the words themselves.

const LEAD =
  /^(?:(?:hey |ok |okay )?mine[,.]?\s+)?(?:(?:can|could|would) you\s+|please\s+|um+\s+|uh+\s+|so\s+|and\s+|i want to\s+|i need to\s+|let'?s\s+)*/i
const VERB =
  /^(?:find|locate|search(?: for)?|look(?: for|up)?|where(?:'s| is| are)|show me where|show me|open up|go to|jump to|take me to|pull up|get)\s+/i
const ARTICLE = /^(?:me\s+)?(?:the\s+|a\s+|an\s+|my\s+|our\s+|that\s+|this\s+)?/i
const KIND = /^(?:file|folder|directory)s?\s+(?:(?:that'?s\s+|which is\s+)?(?:called|named)\s+|for\s+)?/i
const CALLED = /^(?:called|named)\s+/i
const TAIL =
  /\s+(?:file|folder|directory|in (?:the )?(?:explorer|files|working folder|working directory|repo|project|here)|for me|please|again|is|are)$/i

export function fileQueryFrom(said: string): string {
  let s = said.trim().replace(/[?!.,]+$/, '').replace(/["“”‘’]/g, (c) => (c === '’' || c === '‘' ? "'" : ''))
  s = s.replace(LEAD, '').replace(VERB, '').replace(ARTICLE, '').replace(KIND, '').replace(CALLED, '')
  for (let before = ''; before !== s; ) {
    before = s
    s = s.replace(TAIL, '')
  }
  // spoken punctuation: "app dot tsx", "my underscore file", "use dash speech"
  s = s
    .replace(/\s+dot\s+/gi, '.')
    .replace(/\s+(?:underscore|under score)\s+/gi, '_')
    .replace(/\s+(?:dash|hyphen)\s+/gi, '-')
  // "find a file" names no file
  return /^(?:files?|folders?|director(?:y|ies)|something|it)$/i.test(s.trim()) ? '' : s.trim()
}
