// The Insights tab's calendar: a month grid (days with entries tinted, today ringed, the chosen
// day filled) and a chosen day's entries.
import { useEffect, useMemo } from 'react'
import { addDays, formatDay, monthGrid, today } from '../../lib/dates'
import { EmptyState, IconButton, PageBar } from '../components'
import { useController } from '../controllerContext'
import { EntryCard } from '../EntryCard'
import { Icon } from '../icons'
import { itemData } from '../itemData'
import { goBack, href } from '../router'
import { setListOrder } from '../shortcuts'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function MonthCalendar({ month, selected }: { month: string; selected: string | null }) {
  const c = useController()
  const [y, m] = month.split('-').map(Number)
  const weeks = monthGrid(y, m - 1)
  const counts = c.session?.dayCounts() ?? new Map<string, number>()
  const title = new Date(y, m - 1, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  })
  const todayStr = today()
  let monthTotal = 0
  for (const [d, n] of counts) if (d.startsWith(month)) monthTotal += n

  return (
    <section className="card cal-card" aria-labelledby="cal-title">
      <div className="cal-head">
        <div>
          <h2 id="cal-title" className="cal-title">
            {title}
          </h2>
          <p className="cal-sub">
            {monthTotal} {monthTotal === 1 ? 'entry' : 'entries'}
          </p>
        </div>
        <div className="cal-nav">
          {month !== todayStr.slice(0, 7) && (
            <a
              className="ghost small button-like"
              href={href({ name: 'insights', month: null, day: null })}
            >
              This month
            </a>
          )}
          <IconButton
            icon="chevronLeft"
            label="Previous month"
            href={href({ name: 'insights', month: shiftMonth(month, -1), day: null })}
          />
          <IconButton
            icon="chevronRight"
            label="Next month"
            tipEnd
            href={href({ name: 'insights', month: shiftMonth(month, 1), day: null })}
          />
        </div>
      </div>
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
                const isToday = day === todayStr
                const cls = [
                  'cal-day',
                  n && 'has-entries',
                  isToday && 'is-today',
                  day === selected && 'is-selected',
                ]
                return (
                  <td key={j}>
                    <a
                      href={href({ name: 'insights', month, day })}
                      className={cls.filter(Boolean).join(' ')}
                      aria-label={`${isToday ? 'Today, ' : ''}${formatDay(day)}: ${n} ${n === 1 ? 'entry' : 'entries'}`}
                      aria-current={day === selected ? 'true' : undefined}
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
  )
}

/**
 * The entries of one day: its own page on phones and tablets (with Back), the right pane on
 * desktop (with Close). Rows open the entry in the same place.
 */
export function DayEntries({ day, inline }: { day: string; inline: boolean }) {
  const c = useController()
  const all = c.session?.list()
  const items = useMemo(
    () => (all ?? []).filter((i) => itemData(i).date === day).reverse(),
    [all, day],
  )
  const month = day.slice(0, 7)
  const key = items.map((i) => itemData(i).id).join(',')
  useEffect(() => {
    setListOrder(key ? key.split(',') : [])
    return () => setListOrder([])
  }, [key])
  const back = { name: 'insights', month, day: null } as const
  const newHref = href({ name: 'new', date: day === today() ? null : day })

  return (
    <div className="day-entries">
      <PageBar
        inline={inline}
        heading={!inline}
        title={formatDay(day, 'short')}
        sub={`${items.length} ${items.length === 1 ? 'entry' : 'entries'}`}
        leading={
          inline ? (
            <IconButton icon="close" label="Close" shortcut="Esc" href={href(back)} />
          ) : (
            <IconButton icon="back" label="Back to the calendar" onClick={() => goBack(back)} />
          )
        }
        actions={
          <>
            <IconButton
              icon="chevronLeft"
              label="Previous day"
              href={href({ name: 'insights', month: null, day: addDays(day, -1) })}
            />
            <IconButton
              icon="chevronRight"
              label="Next day"
              tipEnd
              href={href({ name: 'insights', month: null, day: addDays(day, 1) })}
            />
          </>
        }
      />
      <div className="day-entries-body">
        {items.length > 0 ? (
          <div className="entry-list joined">
            {items.map((item, i) => {
              const id = itemData(item).id
              return (
                <EntryCard
                  key={id}
                  item={item}
                  dayFirst={i === 0}
                  dayLast={i === items.length - 1}
                  to={inline ? href({ name: 'insights', month, day, entry: id }) : undefined}
                />
              )
            })}
          </div>
        ) : (
          <EmptyState
            icon="calendar"
            title="No entries on this day."
            action={
              !c.readOnly && (
                <a className="ghost small button-like" href={newHref}>
                  <Icon name="edit" size={16} /> Write for this day
                </a>
              )
            }
          />
        )}
        {items.length > 0 && !c.readOnly && (
          <a className="ghost small button-like day-write" href={newHref}>
            <Icon name="plus" size={16} /> New entry for this day
          </a>
        )}
      </div>
    </div>
  )
}
