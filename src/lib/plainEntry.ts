// An entry as readable plain text (Copy text, Share): Markdown symbols gone, line breaks kept.
import { marked, type Token, type Tokens } from 'marked'
import { defaultTitle, displayTitle, type Entry } from '../model/entry'
import { formatDay } from './dates'

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
}
const unescape = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m])

function inline(tokens: Token[] | undefined): string {
  return (tokens ?? [])
    .map((t) => {
      if (t.type === 'br') return '\n'
      if (t.type === 'html') return ''
      if ('tokens' in t && t.tokens) {
        const text = inline(t.tokens)
        // Keep where a link leads, unless its text already says so.
        const link = t.type === 'link' ? (t as Tokens.Link).href : ''
        return link && link !== text && !link.endsWith(text) ? `${text} (${link})` : text
      }
      return unescape('text' in t ? String(t.text) : t.raw)
    })
    .join('')
}

function list(token: Tokens.List, depth: number): string {
  const start = Number(token.start) || 1
  return token.items
    .map((item, i) => {
      const box = item.task ? (item.checked ? '[x] ' : '[ ] ') : ''
      const mark = token.ordered ? `${start + i}. ` : box ? '' : '• '
      const body = blocks(item.tokens, depth + 1, '\n')
      return `${'  '.repeat(depth)}${mark}${box}${body}`
    })
    .join('\n')
}

function blocks(tokens: Token[], depth = 0, gap = '\n\n'): string {
  const out: string[] = []
  for (const t of tokens) {
    if (t.type === 'space' || t.type === 'hr' || t.type === 'def' || t.type === 'checkbox') continue
    if (t.type === 'list') out.push(list(t as Tokens.List, depth))
    else if (t.type === 'code') out.push((t as Tokens.Code).text)
    else if (t.type === 'blockquote') out.push(blocks((t as Tokens.Blockquote).tokens, depth))
    else if (t.type === 'table') {
      const { header, rows } = t as Tokens.Table
      out.push([header, ...rows].map((r) => r.map((c) => inline(c.tokens)).join('\t')).join('\n'))
    } else if (t.type === 'html') out.push(unescape(t.raw.replace(/<[^>]+>/g, '')).trim())
    else out.push('tokens' in t && t.tokens ? inline(t.tokens) : inline([t]))
  }
  return out.filter((s) => s.trim()).join(gap)
}

/** A Markdown body as plain text. */
export function readableText(markdown: string): string {
  return blocks(marked.lexer(markdown, { gfm: true, breaks: true })).trim()
}

/** Title (unless it is only the automatic one), date and text. */
export function entryAsText(e: Entry): string {
  const automatic = e.title.startsWith(defaultTitle(e.date, 0).slice(0, -1))
  const title = e.title.trim() && !automatic ? displayTitle(e) : ''
  const head = [title, formatDay(e.date)].filter(Boolean).join('\n')
  return [head, readableText(e.body)].filter(Boolean).join('\n\n')
}
