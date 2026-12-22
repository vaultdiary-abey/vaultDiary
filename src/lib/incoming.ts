// What a paste or a drop into the editor brings: files to attach, and whether the clipboard's
// text should go into the entry as well. Pure rules, so they can be tested without a browser.

export interface PasteDecision {
  /** Files to attach, in order. */
  files: File[]
  /** Let the browser insert the clipboard's plain text at the cursor. */
  insertText: boolean
}

/** Names browsers give to image data that never was a file (a screenshot, "Copy image"). */
const CLIPBOARD_IMAGE = /^image\.(png|jpe?g|gif|webp|bmp|tiff?)$/i

export function decidePaste(files: readonly File[], text: string, html = ''): PasteDecision {
  if (!files.length) return { files: [], insertText: true }
  const trimmed = text.trim()
  if (!trimmed) return { files: [...files], insertText: false }
  // Copying files in Finder or Explorer also puts their names (or paths) on the clipboard.
  const names = new Set(files.map((f) => f.name))
  const lines = trimmed.split(/\r?\n/)
  if (lines.every((l) => names.has(l.trim().split(/[\\/]/).pop() ?? ''))) {
    return { files: [...files], insertText: false }
  }
  // Word, Excel and others add a picture of the copied text; only the text is wanted.
  if (html && files.every((f) => CLIPBOARD_IMAGE.test(f.name))) {
    return { files: [], insertText: true }
  }
  return { files: [...files], insertText: true }
}

/** "image.png" for every pasted screenshot says nothing: name it after the moment instead. */
export function nameClipboardImage(file: File, now = new Date(), n = 0): File {
  if (file.name && !CLIPBOARD_IMAGE.test(file.name)) return file
  const ext = /\.(\w+)$/.exec(file.name)?.[1] ?? file.type.split('/')[1]?.split('+')[0] ?? 'png'
  const two = (v: number) => String(v).padStart(2, '0')
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
  const time = `${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`
  const name = `Pasted image ${day} ${time}${n ? ` (${n + 1})` : ''}.${ext}`
  return new File([file], name, { type: file.type, lastModified: file.lastModified })
}

/** The files of a drop. Folders can't be attached; they are only counted. */
export function droppedFiles(data: DataTransfer): { files: File[]; folders: number } {
  const items = [...data.items].filter((i) => i.kind === 'file')
  if (!items.length) return { files: [...data.files], folders: 0 }
  const files: File[] = []
  let folders = 0
  for (const item of items) {
    if (item.webkitGetAsEntry?.()?.isDirectory) folders++
    else {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  return { files, folders }
}
