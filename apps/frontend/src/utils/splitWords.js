export const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
const segmenter = globalThis.Intl?.Segmenter && new Intl.Segmenter('zh', { granularity: 'word' })

// Split on spaces. Chinese and Japanese have none, so use the browser's word finder.
export function splitWords(text) {
  return [...text.matchAll(/\S+/g)].flatMap(({ 0: chunk, index }) => {
    if (!cjk.test(chunk)) return [{ text: chunk, index }]
    const parts = segmenter ? [...segmenter.segment(chunk)].map(s => ({ text: s.segment, index: s.index }))
      : [...chunk.matchAll(/./gu)].map(m => ({ text: m[0], index: m.index }))
    return parts.map(part => ({ text: part.text, index: index + part.index }))
  })
}
