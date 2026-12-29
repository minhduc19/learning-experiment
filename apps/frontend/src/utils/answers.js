// Ignore differences that are not mistakes: capitals, line breaks, extra spaces,
// curly quotes, dash styles, and punctuation at the end.
export function normalise(text) {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[‘’‚′`]/g, "'").replace(/[“”„″]/g, '"').replace(/[‐‑‒–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]) (?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu, '')
    .replace(/[\s.,;:!?。，；：！？、]+$/u, '').trim()
}

export function matches(answer, expected) {
  const typed = normalise(answer)
  return typed !== '' && typed === normalise(expected)
}
