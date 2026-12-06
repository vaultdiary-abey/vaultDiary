import { useMemo } from 'react'
import { formatDay, monthGrid, today } from '../../lib/dates'
import { useController } from '../controllerContext'
import { href } from '../router'
import { EmptyState, IconButton, PageBar, Segmented } from '../components'
import { EntryCard } from '../EntryCard'
import { itemData } from '../itemData'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function shift(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** The switch at the top of the Calendar tab: Calendar or Insights. */
export function CalendarTabs({ value }: { value: 'calendar' | 'insights' }) {
  return (
    <Segmented
      label="Calendar or insights"
      value={value}
      options={[
        { value: 'calendar', label: 'Calendar', href: href({ name: 'calendar', month: null }) },
        { value: 'insights', label: 'Insights', href: href({ name: 'insights', year: null }) },
      ]}
    />
  )
}

/**
 * A month grid (days with entries tinted, today ringed) and the month's entries. On wide
 * screens the two sit side by side.
 */
export function Calendar({ month }: { month: string | null }) {
  const c = useController()
  const current = month ?? today().slice(0, 7)
  const [y, m] = current.split('-').map(Number)
  const weeks = monthGrid(y, m - 1)
  const counts = c.session?.dayCounts() ?? new Map<string, number>()
  const all = c.session?.list()
  const title = new Date(y, m - 1, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  })
  const todayStr = today()
  const isThisMonth = current === todayStr.slice(0, 7)
  // Newest first, like the Timeline.
  const items = useMemo(
    () => (all ?? []).filter((i) => itemData(i).date.startsWith(current)).reverse(),
    [all, current],
  )
  const monthTotal = items.length

  return (
    <div className="page calendar-page">
      <PageBar
        title={title}
        sub={`${monthTotal} ${monthTotal === 1 ? 'entry' : 'entries'}`}
        actions={
          <>
            {!isThisMonth && (
              <a
                className="ghost small button-like bar-today"
                href={href({ name: 'calendar', month: null })}
              >
                This month
              </a>
            )}
            <IconButton
              icon="chevronLeft"
              label="Previous month"
              href={href({ name: 'calendar', month: shift(current, -1) })}
            />
            <IconButton
              icon="chevronRight"
              label="Next month"
              href={href({ name: 'calendar', month: shift(current, 1) })}
            />
          </>
        }
      />
      <CalendarTabs value="calendar" />
      <div className="cal-layout">
        <section className="card cal-card" aria-label={title}>
          <table className="calendar">
            <thead>
              <tr>
                {WEEKDAYS.map((d) => (
                  <th key={d} scope="col">
                    {d}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weeks.map((week, i) => (
                <tr key={i}>
                  {week.map((day, j) => {
                    if (!day) return <td key={j} />
                    const n = counts.get(day) ?? 0
                    const cls = ['cal-day', n && 'has-entries', day === todayStr && 'is-today']
                    return (
                      <td key={j}>
                        <a
                          href={href({ name: 'day', date: day })}
                          className={cls.filter(Boolean).join(' ')}
                          aria-label={`${formatDay(day)}: ${n} ${n === 1 ? 'entry' : 'entries'}`}
                          aria-current={day === todayStr ? 'date' : undefined}
                        >
                          <span>{Number(day.slice(8))}</span>
                          <span className="dot" aria-hidden="true" />
                        </a>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="cal-entries" aria-labelledby="cal-entries-title">
          <h2 id="cal-entries-title" className="list-label">
            In {new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long' })}
          </h2>
          {items.length ? (
            <div className="entry-list joined">
              {items.map((item, i) => {
                const d = itemData(item).date
                const prev = i > 0 ? itemData(items[i - 1]).date : null
                const next = i < items.length - 1 ? itemData(items[i + 1]).date : null
                return (
                  <EntryCard
                    key={itemData(item).id}
                    item={item}
                    date={prev === d ? 'blank' : 'block'}
                    dayFirst={prev !== d}
                    dayLast={next !== d}
                  />
                )
              })}
            </div>
          ) : (
            <EmptyState icon="calendar" title="No entries this month." />
          )}
        </section>
      </div>
    </div>
  )
}
