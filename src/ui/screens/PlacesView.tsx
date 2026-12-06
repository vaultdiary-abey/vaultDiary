// Timeline → Places: every place entries were written at, with how many entries each has,
// the place with the newest entry first. Tapping one shows those entries on the Timeline.
import { formatDay } from '../../lib/dates'
import { placeCounts } from '../../search/filter'
import { EmptyState, IconButton, PageBar } from '../components'
import { useController } from '../controllerContext'
import { Icon } from '../icons'
import { goBack, href } from '../router'

export function PlacesView() {
  const c = useController()
  const places = placeCounts(c.session?.list() ?? [])
  const pending = c.session?.summaries.size ?? 0
  const timeline = { name: 'timeline', tag: null } as const
  return (
    <div className="page places-view">
      <PageBar
        title="Places"
        sub={places.length ? `${places.length} ${places.length === 1 ? 'place' : 'places'}` : ''}
        leading={
          <IconButton icon="back" label="Back to the Timeline" onClick={() => goBack(timeline)} />
        }
      />
      {places.length === 0 ? (
        <EmptyState icon="pin" title="No entries with a location yet.">
          New entries for today get one automatically, or tap “Add location” on an entry.
        </EmptyState>
      ) : (
        <ul className="list-card place-counts">
          {places.map((p) => (
            <li key={p.key}>
              <a className="list-row" href={href({ name: 'timeline', tag: null, place: p.key })}>
                <span className="list-row-icon" aria-hidden="true">
                  <Icon name="pin" size={18} />
                </span>
                <span className="list-row-main">
                  <strong>{p.label}</strong>
                  <span className="list-row-sub">Latest: {formatDay(p.latest, 'short')}</span>
                </span>
                <span className="place-count">
                  {p.count.toLocaleString()} {p.count === 1 ? 'entry' : 'entries'}
                </span>
                <Icon name="chevronRight" size={16} className="list-row-chevron" />
              </a>
            </li>
          ))}
        </ul>
      )}
      {pending > 0 && (
        <p className="muted small">{pending} entries are still downloading and may add places.</p>
      )}
    </div>
  )
}
