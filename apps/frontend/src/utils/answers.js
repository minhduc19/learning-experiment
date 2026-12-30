// Ignore differences that are not mistakes: capitals, line breaks, extra spaces,
// spaces next to Chinese or Japanese, curly quotes, dash styles, punctuation at the end, and quotes or brackets around it.
export function normalise(text) {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[‘’‚′`]/g, "'").replace(/[“”„″]/g, '"').replace(/[‐‑‒–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/(?<=[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]) | (?=[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}])/gu, '')
    .replace(/^[\s"'\p{Ps}\p{Pi}]+/u, '').replace(/[\s.,;:!?。，；：！？、"'\p{Pe}\p{Pf}]+$/u, '')
}

export function matches(answer, expected) {
  const typed = normalise(answer)
  return typed !== '' && typed === normalise(expected)
}
