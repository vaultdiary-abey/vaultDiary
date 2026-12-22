import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ListItem } from '../../core/session'
import { parseDate } from '../../lib/dates'
import type { MediaKind } from '../../media/kind'
import { MOODS, type Mood } from '../../model/entry'
import { hasTag, tagCounts } from '../../model/tags'
import {
  activeFilterCount,
  matchesFilters,
  NO_FILTERS,
  placeCounts,
  type Filters,
  type Searchable,
} from '../../search/filter'
import { plainText, snippet } from '../../search/text'
import { useController } from '../controllerContext'
import { EntryCard } from '../EntryCard'
import { itemData } from '../itemData'
import { href } from '../router'
import { RecoveryNotice } from '../RecoveryWords'
import { VineList, type VineItem } from '../plant/Vine'
import { Chip, EmptyState, PageBar } from '../components'
import { Icon } from '../icons'
import { setListOrder, takeSearchRequest } from '../shortcuts'
import { getTimelinePlant } from '../../core/prefs'
import { plantSentence } from '../../plant/plan'

const PAGE = 50

const KINDS: { value: MediaKind; label: string }[] = [
  { value: 'image', label: 'Photos' },
  { value: 'video', label: 'Videos' },
  { value: 'audio', label: 'Audio' },
  { value: 'pdf', label: 'PDFs' },
  { value: 'other', label: 'Other files' },
]

/** Kept while the app runs, so coming back from an entry shows the same search. */
let remembered: { query: string; filters: Filters; open: boolean } = {
  query: '',
  filters: NO_FILTERS,
  open: false,
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

function FilterPanel({
  filters,
  onChange,
  allTags,
}: {
  filters: Filters
  onChange: (f: Filters) => void
  allTags: string[]
}) {
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch })
  const freeTags = allTags.filter((t) => !filters.tags.some((s) => hasTag([s], t)))
  return (
    <div className="filter-panel card">
      <div className="filter-row">
        <label className="filter-date">
          From
          <input
            type="date"
            value={filters.from ?? ''}
            onChange={(e) => set({ from: e.target.value || null })}
          />
        </label>
        <label className="filter-date">
          To
          <input
            type="date"
            value={filters.to ?? ''}
            onChange={(e) => set({ to: e.target.value || null })}
          />
        </label>
      </div>
      <fieldset className="filter-group">
        <legend>Tags (all of)</legend>
        <div className="chips">
          {filters.tags.map((t) => (
            <button
              key={t}
              className="chip selected"
              onClick={() => set({ tags: filters.tags.filter((x) => x !== t) })}
              aria-label={`Remove tag filter ${t}`}
            >
              #{t} <Icon name="close" size={13} />
            </button>
          ))}
          {freeTags.length > 0 && (
            <select
              aria-label="Add a tag filter"
              value=""
              onChange={(e) => e.target.value && set({ tags: [...filters.tags, e.target.value] })}
            >
              <option value="">+ tag</option>
              {freeTags.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          )}
          {!allTags.length && <span className="muted small">No tags yet.</span>}
        </div>
      </fieldset>
      <fieldset className="filter-group">
        <legend>Mood (any of)</legend>
        <div className="chips">
          {MOODS.map((m) => (
            <button
              key={m.value}
              className={`chip ${filters.moods.includes(m.value) ? 'selected' : ''}`}
              aria-pressed={filters.moods.includes(m.value)}
              onClick={() => set({ moods: toggle<Mood>(filters.moods, m.value) })}
              title={m.label}
            >
              {m.emoji} {m.label}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="filter-group">
        <legend>Attachments</legend>
        <div className="chips">
          <button
            className={`chip ${filters.hasAttachments ? 'selected' : ''}`}
            aria-pressed={filters.hasAttachments}
            onClick={() => set({ hasAttachments: !filters.hasAttachments })}
          >
            Has attachments
          </button>
          {KINDS.map((k) => (
            <button
              key={k.value}
              className={`chip ${filters.kinds.includes(k.value) ? 'selected' : ''}`}
              aria-pressed={filters.kinds.includes(k.value)}
              onClick={() => set({ kinds: toggle(filters.kinds, k.value) })}
            >
              {k.label}
            </button>
          ))}
        </div>
      </fieldset>
      {activeFilterCount(filters) > 0 && (
        <button className="link" onClick={() => onChange(NO_FILTERS)}>
          Clear all filters
        </button>
      )}
    </div>
  )
}

function monthLabel(date: string): string {
  return parseDate(date).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

/** Loads the next page when the end of the list comes near (the button stays for keyboards). */
function MoreButton({ onMore, label }: { onMore: () => void; label: string }) {
  const ref = useRef<HTMLButtonElement>(null)
  const more = useRef(onMore)
  useEffect(() => {
    more.current = onMore
  })
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((e) => e[0].isIntersecting && more.current(), {
      root: el.closest('[data-scroll-root]'),
      rootMargin: '600px 0px',
    })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <button ref={ref} className="ghost small more-btn" onClick={onMore}>
      {label}
    </button>
  )
}

export function Timeline({
  tag,
  place = null,
  selected = null,
}: {
  tag: string | null
  place?: string | null
  /** The entry open beside the list (desktop two-pane). */
  selected?: string | null
}) {
  const c = useController()
  const linked = !!(tag || place)
  const [limit, setLimit] = useState(PAGE)
  const [query, setQuery] = useState(linked ? '' : remembered.query)
  const [filters, setFilters] = useState<Filters>(
    linked ? { ...NO_FILTERS, tags: tag ? [tag] : [], place } : remembered.filters,
  )
  const [open, setOpen] = useState(linked ? false : remembered.open)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    remembered = { query, filters, open }
  }, [query, filters, open])

  // "/" focuses the search field, whether the Timeline was already open or not.
  useEffect(() => {
    const focus = () => {
      if (takeSearchRequest()) searchRef.current?.focus()
    }
    focus()
    window.addEventListener('vd:search', focus)
    return () => window.removeEventListener('vd:search', focus)
  }, [])

  const all = c.session?.list() ?? []
  const searching = query.trim().length > 0
  const filtering = activeFilterCount(filters) > 0
  const index = c.searchReady
  useEffect(() => {
    if (searching && !index) void c.ensureSearch().catch(() => {})
  }, [c, searching, index])

  const placeLabel = filters.place
    ? (placeCounts(all).find((p) => p.key === filters.place)?.label ?? filters.place)
    : null

  const allTags = open
    ? tagCounts(all.map((i) => (i.kind === 'entry' ? i.entry : i.summary))).map((t) => t.tag)
    : []

  // Stable inputs for the vine: its plan depends only on which entries there are. Without
  // this, every render (e.g. loading 50 more rows) re-planned all entries and redrew every row.
  const idOf = (i: ListItem) => (i.kind === 'entry' ? i.entry.id : i.summary.id)
  const allKey = all.map(idOf).join()
  const allIdsOldestFirst = useMemo(() => (allKey ? allKey.split(',').reverse() : []), [allKey])
  const datesKey = all.map((i) => (i.kind === 'entry' ? i.entry.date : i.summary.date)).join()

  let results: { item: Searchable; terms: string[] }[] | null = null
  let resultKey = ''
  if (searching || filtering) {
    const byId = new Map(all.map((i) => [itemData(i).id, i]))
    const base = searching
      ? (index?.search(query) ?? [])
          .map((h) => ({ item: byId.get(h.id), terms: h.terms }))
          .filter((r): r is { item: Searchable; terms: string[] } => !!r.item)
      : all.map((item) => ({ item, terms: [] as string[] }))
    results = base.filter((r) => matchesFilters(r.item, filters))
    resultKey = results.map((r) => idOf(r.item)).join()
  }
  const resultIdsOldestFirst = useMemo(
    () => (resultKey ? resultKey.split(',').reverse() : []),
    [resultKey],
  )

  const shown = all.slice(0, limit)
  const pendingCount = c.session?.summaries.size ?? 0
  const [plant] = useState(getTimelinePlant)
  const nFilters = activeFilterCount(filters)

  const visibleIds = (results ? results.slice(0, limit).map((r) => r.item) : shown).map(
    (i) => itemData(i).id,
  )
  const orderKey = visibleIds.join()
  useEffect(() => {
    setListOrder(orderKey ? orderKey.split(',') : [])
  }, [orderKey])

  // Browse mode: month groups (sticky header), days joined into one card.
  const browse: VineItem[] = shown.map((item, i) => {
    const d = itemData(item)
    const prev = i > 0 ? itemData(shown[i - 1]) : null
    const next = i + 1 < shown.length ? itemData(shown[i + 1]) : null
    const dayFirst = !prev || prev.date !== d.date
    const dayLast = !next || next.date !== d.date
    const newMonth = !prev || prev.date.slice(0, 7) !== d.date.slice(0, 7)
    return {
      id: d.id,
      createdAt: d.createdAt,
      header: newMonth ? <h2 className="month-head">{monthLabel(d.date)}</h2> : undefined,
      className: dayLast ? 'row-gap' : undefined,
      content: (
        <EntryCard
          item={item}
          date={dayFirst ? 'block' : 'blank'}
          dayFirst={dayFirst}
          dayLast={dayLast}
          selected={d.id === selected}
        />
      ),
    }
  })

  const found: VineItem[] = (results ?? []).slice(0, limit).map(({ item, terms }) => {
    const body = item.kind === 'entry' ? plainText(item.entry.body) : item.summary.excerpt
    return {
      id: itemData(item).id,
      createdAt: itemData(item).createdAt,
      className: 'row-gap',
      content: (
        <EntryCard
          item={item}
          date="full"
          selected={itemData(item).id === selected}
          snippet={searching ? snippet(body, terms, 90) : null}
        />
      ),
    }
  })

  const renderList = (items: VineItem[], allIds: string[]) =>
    plant ? (
      <VineList items={items} allIdsOldestFirst={allIds} />
    ) : (
      <div className="entry-list">
        {(() => {
          const out: ReactNode[] = []
          let group: ReactNode[] = []
          let head: ReactNode = null
          let key = ''
          const flush = () => {
            if (group.length)
              out.push(
                <section key={key} className="vine-group plain-group">
                  {head && <div className="group-head">{head}</div>}
                  {group}
                </section>,
              )
          }
          for (const it of items) {
            if (it.header || !group.length) {
              flush()
              group = []
              head = it.header ?? null
              key = it.id
            }
            group.push(
              <div key={it.id} className={`plain-row ${it.className ?? ''}`}>
                {it.content}
              </div>,
            )
          }
          flush()
          return out
        })()}
      </div>
    )

  const plantLine = useMemo(
    () => (plant ? plantSentence(datesKey ? datesKey.split(',') : []) : null),
    [plant, datesKey],
  )

  return (
    <div className="timeline">
      <PageBar
        title="Timeline"
        sub={
          plantLine && (
            <span className="plant-sentence" data-testid="plant-sentence">
              {plantLine}
            </span>
          )
        }
      />
      <div className="tl-notice">
        <RecoveryNotice />
      </div>
      <div className="tl-tools">
        <label className="search-field">
          <Icon name="search" size={18} />
          <input
            ref={searchRef}
            type="search"
            placeholder="Search entries"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && query && (e.stopPropagation(), setQuery(''))}
            aria-label="Search entries"
            aria-keyshortcuts="/"
            enterKeyHint="search"
          />
        </label>
        <button
          className={`ghost icon-text ${nFilters ? 'has-filters' : ''}`}
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          data-tip="Filter by date, tag, mood, attachments"
          data-tip-end=""
        >
          <Icon name="filter" size={18} />
          <span>Filters{nFilters ? ` (${nFilters})` : ''}</span>
        </button>
      </div>
      <div className="tl-chips chips">
        <Chip icon="pin" href={href({ name: 'places' })}>
          Places
        </Chip>
        {placeLabel && (
          <Chip
            icon="pin"
            selected
            onClick={() => setFilters({ ...filters, place: null })}
            label={`Remove place filter ${placeLabel}`}
          >
            {placeLabel} <Icon name="close" size={13} />
          </Chip>
        )}
      </div>
      {open && <FilterPanel filters={filters} onChange={setFilters} allTags={allTags} />}

      {results ? (
        <section aria-live="polite" aria-label="Search results" className="tl-results">
          {searching && !index ? (
            <p className="muted small tl-count">Preparing search…</p>
          ) : (
            <p className="muted small tl-count">
              {results.length} {results.length === 1 ? 'entry' : 'entries'}
              {pendingCount > 0 &&
                ` · ${pendingCount} still downloading (searched by title and summary only)`}
            </p>
          )}
          {results.length === 0 && (!searching || index) ? (
            <EmptyState icon="search" title="No entries match">
              Try fewer words or clear a filter.
            </EmptyState>
          ) : (
            renderList(found, resultIdsOldestFirst)
          )}
          {results.length > limit && (
            <MoreButton label="Show more" onMore={() => setLimit(limit + PAGE)} />
          )}
        </section>
      ) : (
        <>
          {all.length === 0 ? (
            <>
              <EmptyState
                icon="timeline"
                title="No entries yet"
                action={
                  !c.readOnly && (
                    <a
                      className="primary small button-like"
                      href={href({ name: 'new', date: null })}
                    >
                      Write the first one
                    </a>
                  )
                }
              >
                Everything you write shows up here, newest first.
              </EmptyState>
              {plant && <VineList items={[]} allIdsOldestFirst={[]} />}
            </>
          ) : (
            renderList(browse, allIdsOldestFirst)
          )}
          {all.length > limit && (
            <MoreButton label="Show older entries" onMore={() => setLimit(limit + PAGE)} />
          )}
        </>
      )}
    </div>
  )
}
