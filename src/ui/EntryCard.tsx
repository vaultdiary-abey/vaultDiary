import { MOODS } from '../model/entry'
import type { Snippet } from '../search/text'
import type { ListItem } from '../core/session'
import { itemData } from './itemData'
import { formatTime, parseDate } from '../lib/dates'
import { mediaKind } from '../media/kind'
import { href } from './router'
import { Thumb } from './Thumb'
import { LocationChip } from './Location'
import { useEntryMenuTrigger } from './entryMenuStore'
import { Icon } from './icons'

const MAX_TAGS = 3

/**
 * One entry in a list: date block, title, one-line preview, a line of small metadata and a
 * thumbnail. Rows of the same day join into one card (`dayFirst` / `dayLast`).
 */
export function EntryCard({
  item,
  date = 'none',
  snippet = null,
  selected = false,
  dayFirst = true,
  dayLast = true,
  to,
}: {
  item: ListItem
  /** 'block': day number + weekday; 'blank': keep the space (same day as the row above);
   *  'full': like block, plus the year in the metadata (search results); 'none': time only. */
  date?: 'block' | 'blank' | 'full' | 'none'
  /** A search hit's context, with the matching words marked. */
  snippet?: Snippet | null
  selected?: boolean
  dayFirst?: boolean
  dayLast?: boolean
  /** Where the row leads; the entry page by default. */
  to?: string
}) {
  const d = itemData(item)
  const tags = item.kind === 'entry' ? item.entry.tags : item.summary.tags
  const mood = MOODS.find((m) => m.value === d.mood)
  const atts = item.kind === 'entry' ? item.entry.attachments : []
  const visual =
    atts.find((a) => a.thumbFileId) ??
    atts.find((a) => ['image', 'video'].includes(mediaKind(a.mime, a.name)))
  const day = parseDate(d.date)
  const link = to ?? href({ name: 'entry', id: d.id, edit: false })
  // Not for entries that are still downloading: there is nothing to act on yet.
  const menu = useEntryMenuTrigger(d.id, link, item.kind === 'entry')
  const cls = [
    'entry-card',
    'entry-row',
    d.pending && 'pending',
    selected && 'selected',
    dayFirst && 'day-first',
    dayLast && 'day-last',
    date === 'none' && 'no-date',
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <a
      className={cls}
      href={link}
      draggable={false}
      {...menu}
      data-entry-id={d.id}
      aria-current={selected ? 'true' : undefined}
    >
      {date !== 'none' && (
        <span className="row-date">
          {date !== 'blank' && (
            <>
              <span className="row-day">{day.getDate()}</span>
              <span className="row-dow">
                {day.toLocaleDateString(undefined, { weekday: 'short' })}
              </span>
            </>
          )}
        </span>
      )}
      <span className="row-main">
        <strong className="entry-card-title">{d.title}</strong>
        {snippet ? (
          <span className="entry-card-excerpt">
            {snippet.before}
            {snippet.parts.map((p, i) => (p.match ? <mark key={i}>{p.text}</mark> : p.text))}
            {snippet.after}
          </span>
        ) : (
          d.excerpt &&
          d.excerpt !== d.title && <span className="entry-card-excerpt">{d.excerpt}</span>
        )}
        <span className="row-meta">
          {mood && (
            <span className="mood" title={mood.label} role="img" aria-label={`Mood: ${mood.label}`}>
              {mood.emoji}
            </span>
          )}
          <span>
            {date === 'full'
              ? day.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
              : formatTime(d.createdAt)}
          </span>
          {tags.slice(0, MAX_TAGS).map((t) => (
            <span key={t} className="tag">
              #{t}
            </span>
          ))}
          {tags.length > MAX_TAGS && <span>+{tags.length - MAX_TAGS}</span>}
          {d.place && <LocationChip location={{ label: d.place }} />}
          {d.attachments > 0 && (
            <span
              // A lone attachment is already shown by the thumbnail.
              className={`row-count${visual && d.attachments === 1 ? ' sr-only' : ''}`}
              aria-label={`${d.attachments} ${d.attachments === 1 ? 'attachment' : 'attachments'}`}
            >
              <Icon name="paperclip" size={13} />
              {d.attachments}
            </span>
          )}
          {d.pending && <span>Downloading…</span>}
        </span>
      </span>
      {visual && (
        <span className="row-thumb">
          <Thumb attachment={visual} />
        </span>
      )}
    </a>
  )
}
