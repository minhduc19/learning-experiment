// PDFs and annotations saved in this browser. File contents are kept apart from
// the annotations so that listing the library stays quick.
let database

function open() {
  database ||= new Promise((resolve, reject) => {
    const request = indexedDB.open('pdf-annotator', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('documents', { keyPath: 'id' })
      request.result.createObjectStore('files')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  }).catch(error => { database = undefined; throw error })
  return database
}

async function run(mode, work) {
  const transaction = (await open()).transaction(['documents', 'files'], mode)
  return new Promise((resolve, reject) => {
    const request = work(transaction.objectStore('documents'), transaction.objectStore('files'))
    transaction.oncomplete = () => resolve(request?.result)
    transaction.onerror = transaction.onabort = () => reject(transaction.error)
  })
}

export async function savedDocuments(tool = null) {
  return (await run('readonly', documents => documents.getAll()))
    .filter(saved => !tool || saved.tool === tool).sort((a, b) => a.added - b.added)
}
export function savedFile(id) {
  return run('readonly', (documents, files) => files.get(id))
}
// `revision` is the saved version an edit started from: null if it was never saved.
export const revisionOf = saved => saved ? saved.revision || 'first' : null
// Everything is saved, or nothing is, except PDFs that another tab has changed or removed meanwhile.
// Returns the ids of those. `replace` saves over them.
export async function saveAll(entries) {
  // Not offered on plain HTTP; asks the browser not to clear this data.
  navigator.storage?.persist?.().catch(() => {})
  const conflicts = []
  await run('readwrite', (documents, files) => {
    for (const { details, bytes, revision, replace } of entries) {
      const request = documents.get(details.id)
      request.onsuccess = () => {
        if (!replace && revisionOf(request.result) !== revision) return conflicts.push(details.id)
        documents.put(details)
        if (bytes) files.put(bytes, details.id)
      }
    }
  })
  return conflicts
}
export function removeSaved(id) {
  return run('readwrite', (documents, files) => { documents.delete(id); files.delete(id) })
}

// Recognises a file opened before, whatever its name. crypto.subtle is unavailable on plain HTTP.
export function fingerprint(bytes) {
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i], 2654435761)
    b = Math.imul(b ^ bytes[i], 1597334677)
    a ^= a >>> 15
    b ^= b >>> 13
  }
  return [bytes.length, a >>> 0, b >>> 0].map(part => part.toString(36)).join('-')
}
