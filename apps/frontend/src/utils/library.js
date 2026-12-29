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

export async function savedDocuments(tool) {
  return (await run('readonly', documents => documents.getAll()))
    .filter(saved => saved.tool === tool).sort((a, b) => a.added - b.added)
}
export function savedFile(id) {
  return run('readonly', (documents, files) => files.get(id))
}
// Everything is saved, or nothing is.
export async function saveAll(entries) {
  // Not offered on plain HTTP; asks the browser not to clear this data.
  navigator.storage?.persist?.().catch(() => {})
  await run('readwrite', (documents, files) => {
    for (const { details, bytes } of entries) {
      documents.put(details)
      if (bytes) files.put(bytes, details.id)
    }
  })
}
export function removeSaved(id) {
  return run('readwrite', (documents, files) => { documents.delete(id); files.delete(id) })
}
