// Pasting and dropping files into the open editor.
import { useEffect, useRef, useState } from 'react'
import { decidePaste, droppedFiles, nameClipboardImage } from '../lib/incoming'
import { isTyping, modalOpen } from './shortcuts'

/**
 * While the editor is open, files pasted into it or dropped anywhere on the window go to
 * `onFiles`. Text pastes are left to the browser: the editor's fields take plain text only.
 * Returns whether files are being dragged over the window right now.
 */
export function useIncomingFiles(
  editor: React.RefObject<HTMLElement | null>,
  onFiles: (files: File[], folders: number) => void,
): boolean {
  const [dragging, setDragging] = useState(false)
  const latest = useRef(onFiles)
  useEffect(() => {
    latest.current = onFiles
  })
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const data = e.clipboardData
      if (!data?.files.length || modalOpen()) return
      const inEditor = !!editor.current?.contains(e.target as Node)
      // Another field (the Timeline's search) is being typed in: not meant for the entry.
      if (!inEditor && isTyping(e.target)) return
      const { files, insertText } = decidePaste(
        [...data.files],
        data.getData('text/plain'),
        data.getData('text/html'),
      )
      if (!insertText) e.preventDefault()
      if (files.length) {
        const now = new Date()
        latest.current(
          files.map((f, i) => nameClipboardImage(f, now, i)),
          0,
        )
      }
    }

    // Something dragged from this page (a thumbnail, selected text) is not a new file.
    let internal = false
    const onStart = () => (internal = true)
    const onEnd = () => (internal = false)
    const wanted = (e: DragEvent) =>
      !internal && !modalOpen() && !!e.dataTransfer?.types.includes('Files')
    // There is no event for "left the window" that works everywhere: dragover repeats while
    // files are over it, so silence means they left.
    let timer: ReturnType<typeof setTimeout> | null = null
    const stop = () => {
      if (timer) clearTimeout(timer)
      timer = null
      setDragging(false)
    }
    const onOver = (e: DragEvent) => {
      if (!wanted(e)) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = 'copy'
      setDragging(true)
      if (timer) clearTimeout(timer)
      timer = setTimeout(stop, 700)
    }
    const onDrop = (e: DragEvent) => {
      stop()
      if (!wanted(e)) return
      e.preventDefault()
      const { files, folders } = droppedFiles(e.dataTransfer!)
      if (files.length || folders) latest.current(files, folders)
    }
    const opts = { capture: true }
    window.addEventListener('paste', onPaste)
    window.addEventListener('dragstart', onStart, opts)
    window.addEventListener('dragend', onEnd, opts)
    window.addEventListener('dragover', onOver, opts)
    window.addEventListener('drop', onDrop, opts)
    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('dragstart', onStart, opts)
      window.removeEventListener('dragend', onEnd, opts)
      window.removeEventListener('dragover', onOver, opts)
      window.removeEventListener('drop', onDrop, opts)
    }
  }, [editor])
  return dragging
}
