import { useController } from './controllerContext'
import { useRoute } from './router'
import { Shell } from './Shell'
import { DayEntries } from './screens/Calendar'
import { DayView } from './screens/DayView'
import { EntryPage, NewEntry } from './screens/EntryPage'
import { Settings } from './screens/Settings'
import { GateLayout } from './Gate'
import { Setup } from './screens/Setup'
import { Insights } from './screens/Insights'
import { Templates } from './screens/Templates'
import { Timeline } from './screens/Timeline'
import { PlacesView } from './screens/PlacesView'
import { ResetPassphrase, Unlock } from './screens/Unlock'
import { Finding, Unconfigured, Welcome } from './screens/Welcome'
import { EmptyState, Spinner, UpdateBanner } from './components'
import { Icon } from './icons'
import { href, lastTimelineFilter } from './router'
import { useWide } from './useMedia'
import type { ReactNode } from 'react'
import { PrintView } from './PrintView'
import { StreamTest } from './screens/StreamTest'

/**
 * Desktop (> 1100 px): the Timeline list stays on the left and the open entry (or the editor)
 * is on the right, so opening an entry never leaves the list. The list is the same element in
 * both routes, so its search, filters and scroll position survive.
 */
function Split({ selected, children }: { selected: string | null; children: ReactNode }) {
  const { tag, place } = lastTimelineFilter()
  return (
    <div className="split">
      <div className="list-pane" data-scroll-root="">
        <Timeline key={`${tag ?? ''}|${place ?? ''}`} tag={tag} place={place} selected={selected} />
      </div>
      <div className="detail-pane" data-scroll-root="">
        {children}
      </div>
    </div>
  )
}

/**
 * Desktop Insights: the calendar and insights on the left; the chosen day's entries, or one of
 * them, on the right.
 */
function InsightsSplit({
  month,
  day,
  entry,
}: {
  month: string | null
  day: string | null
  entry: string | null
}) {
  return (
    <div className="split split-insights">
      <div className="list-pane" data-scroll-root="">
        <Insights month={month} day={day} />
      </div>
      <div className="detail-pane" data-scroll-root="">
        {day && entry ? (
          <EntryPage
            key={entry}
            id={entry}
            edit={false}
            closeTo={{ name: 'insights', month: day.slice(0, 7), day }}
          />
        ) : day ? (
          <DayEntries key={day} day={day} inline />
        ) : (
          <EmptyState
            icon="calendar"
            title="Choose a day to see its entries"
            className="pane-empty"
          >
            Days with entries are tinted in the calendar.
          </EmptyState>
        )}
      </div>
    </div>
  )
}

function Unlocked() {
  const c = useController()
  const route = useRoute()
  const wide = useWide()
  if (c.printRange) return <PrintView range={c.printRange} includeLocations={c.printLocations} />
  if (wide && (route.name === 'timeline' || route.name === 'entry' || route.name === 'new')) {
    return (
      <Shell route={route}>
        <Split selected={route.name === 'entry' ? route.id : null}>
          {route.name === 'entry' ? (
            <EntryPage key={route.id} id={route.id} edit={route.edit} />
          ) : route.name === 'new' ? (
            <NewEntry date={route.date} template={route.template} prompt={route.prompt} />
          ) : (
            <EmptyState
              icon="timeline"
              title="Select an entry to read it"
              className="pane-empty"
              action={
                !c.readOnly && (
                  <a className="ghost small button-like" href={href({ name: 'new', date: null })}>
                    <Icon name="plus" size={16} /> New entry
                  </a>
                )
              }
            >
              Use J and K to move through the list, / to search.
            </EmptyState>
          )}
        </Split>
      </Shell>
    )
  }
  if (wide && route.name === 'insights') {
    return (
      <Shell route={route}>
        <InsightsSplit month={route.month} day={route.day ?? null} entry={route.entry ?? null} />
      </Shell>
    )
  }
  let page
  switch (route.name) {
    case 'day':
      page = <DayView date={route.date} />
      break
    case 'entry':
      page = <EntryPage key={route.id} id={route.id} edit={route.edit} />
      break
    case 'new':
      page = <NewEntry date={route.date} template={route.template} prompt={route.prompt} />
      break
    case 'timeline':
      page = (
        <Timeline
          key={`${route.tag ?? ''}|${route.place ?? ''}`}
          tag={route.tag}
          place={route.place ?? null}
        />
      )
      break
    case 'places':
      page = <PlacesView />
      break
    case 'templates':
      page = <Templates edit={route.edit} />
      break
    case 'insights':
      // Narrow screens: a chosen day (or one of its entries) is a page of its own.
      page =
        route.day && route.entry ? (
          <EntryPage key={route.entry} id={route.entry} edit={false} />
        ) : route.day ? (
          <DayEntries key={route.day} day={route.day} inline={false} />
        ) : (
          <Insights month={route.month} day={null} />
        )
      break
    case 'settings':
      page = <Settings key={route.page ?? ''} page={route.page ?? null} />
      break
    case 'streamtest':
      page = null
      break
  }
  return <Shell route={route}>{page}</Shell>
}

export function App() {
  const c = useController()
  const route = useRoute()
  // Diagnostics page: works whether the diary is locked or not.
  if (route.name === 'streamtest' && c.phase !== 'boot') {
    return (
      <main className="content">
        <StreamTest />
      </main>
    )
  }
  if (c.phase === 'unlocked') return <Unlocked />
  return (
    <>
      <UpdateBanner top />
      <Gate />
    </>
  )
}

function Gate() {
  const c = useController()
  if (c.phase === 'unlocked') return null
  return (
    <GateLayout art={c.phase !== 'unconfigured'} contentKey={c.phase}>
      <GateScreen />
    </GateLayout>
  )
}

function GateScreen() {
  const c = useController()
  switch (c.phase) {
    case 'boot':
      return (
        <>
          <h1 className="sr-only">Vault Diary</h1>
          <Spinner label="Starting…" />
        </>
      )
    case 'unconfigured':
      return <Unconfigured />
    case 'signedOut':
      return <Welcome />
    case 'finding':
      return <Finding />
    case 'setup':
      return <Setup />
    case 'locked':
      return <Unlock />
    case 'resetPassphrase':
      return <ResetPassphrase />
    case 'unlocked':
      return null
  }
}
