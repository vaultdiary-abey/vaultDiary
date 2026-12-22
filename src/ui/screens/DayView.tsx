import { useState } from 'react'
import { addDays, formatDay, today } from '../../lib/dates'
import { promptFor } from '../../model/prompts'
import { liveTemplates, setShowPrompts } from '../../model/settings'
import { onThisDay } from '../../model/reminders'
import { EmptyState, IconButton, PageBar } from '../components'
import { useController } from '../controllerContext'
import { EntryCard } from '../EntryCard'
import { Icon } from '../icons'
import { itemData } from '../itemData'
import { href } from '../router'
import { RecoveryNotice } from '../RecoveryWords'
import { BackupReminder, OnThisDay, WritingNudge } from '../Reminders'

/**
 * Today (or any day): the day's entries, plus one compact "Start writing" block with today's
 * prompt, templates and "On this day".
 */
export function DayView({ date }: { date: string | null }) {
  const c = useController()
  const day = date ?? today()
  const all = c.session?.list() ?? []
  const items = all.filter((i) => itemData(i).date === day).reverse()
  const isToday = day === today()
  const [promptOffset, setPromptOffset] = useState(0)
  const settings = c.session?.settings
  const templates = settings ? liveTemplates(settings) : []
  const write = !c.readOnly
  const showPrompt = isToday && write && !!settings?.showPrompts.value
  const hasOtd = isToday && onThisDay(all.map(itemData), day).length > 0
  const showStart = write && (showPrompt || templates.length > 0 || hasOtd || !items.length)
  const newHref = href({ name: 'new', date: isToday ? null : day })

  const start = showStart && (
    <section className="card start" aria-label="Start writing">
      {items.length === 0 && (
        <div className="start-empty">
          <p className="start-title">
            {isToday ? 'Nothing written today yet.' : 'No entries on this day.'}
          </p>
          <a className="primary small button-like" href={newHref}>
            <Icon name="edit" size={16} /> Start writing
          </a>
        </div>
      )}
      {showPrompt && (
        <section className="start-section prompt-card" aria-label="Writing prompt">
          <h2 className="section-label">
            <Icon name="sparkle" size={15} /> Prompt
          </h2>
          <p className="prompt-text">{promptFor(day, promptOffset)}</p>
          <div className="start-actions">
            <a
              className="ghost small button-like"
              href={href({ name: 'new', date: null, prompt: promptOffset })}
            >
              Write about this
            </a>
            <button className="ghost small" onClick={() => setPromptOffset(promptOffset + 1)}>
              <Icon name="shuffle" size={16} /> Another
            </button>
            <button
              className="link small-link"
              onClick={() => {
                if (c.session)
                  void c.session.saveSettings(setShowPrompts(c.session.settings, false))
              }}
            >
              Hide prompts
            </button>
          </div>
        </section>
      )}
      {write && templates.length > 0 && (
        <section className="start-section template-picker" aria-labelledby="tpl-title">
          <h2 id="tpl-title" className="section-label">
            <Icon name="template" size={15} /> Templates
          </h2>
          <div className="chips">
            {templates.map((t) => (
              <a
                key={t.id}
                className="chip"
                href={href({ name: 'new', date: isToday ? null : day, template: t.id })}
              >
                {t.name}
              </a>
            ))}
          </div>
        </section>
      )}
      {isToday && <OnThisDay />}
    </section>
  )

  return (
    <div className="today">
      <PageBar
        title={isToday ? 'Today' : formatDay(day, 'short')}
        sub={isToday ? formatDay(day) : undefined}
        actions={
          <>
            {!isToday && (
              <a
                className="ghost small button-like bar-today"
                href={href({ name: 'day', date: null })}
              >
                Back to today
              </a>
            )}
            <IconButton
              icon="chevronLeft"
              label="Previous day"
              href={href({ name: 'day', date: addDays(day, -1) })}
            />
            <IconButton
              icon="chevronRight"
              label="Next day"
              href={href({ name: 'day', date: addDays(day, 1) })}
            />
          </>
        }
      />
      {isToday && (
        <div className="today-banners">
          <WritingNudge hasEntryToday={items.length > 0} />
          <RecoveryNotice>
            <BackupReminder />
          </RecoveryNotice>
        </div>
      )}
      <div className="today-grid">
        {start && <aside className="today-aside">{start}</aside>}
        <div className="today-main">
          {items.length > 0 && (
            <section aria-labelledby="day-entries">
              <h2 id="day-entries" className="list-label">
                {items.length} {items.length === 1 ? 'entry' : 'entries'}
              </h2>
              <div className="entry-list joined">
                {items.map((item, i) => (
                  <EntryCard
                    key={itemData(item).id}
                    item={item}
                    dayFirst={i === 0}
                    dayLast={i === items.length - 1}
                  />
                ))}
              </div>
            </section>
          )}
          {items.length === 0 && !showStart && (
            <EmptyState
              icon="today"
              title={isToday ? 'Nothing written today.' : 'No entries on this day.'}
            />
          )}
        </div>
      </div>
    </div>
  )
}
