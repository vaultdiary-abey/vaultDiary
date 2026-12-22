// Entry templates (stored encrypted in settings.vds, synced between devices).
import { useState, type FormEvent } from 'react'
import { liveTemplates, saveTemplate, deleteTemplate, type Template } from '../../model/settings'
import { tagCounts } from '../../model/tags'
import { EmptyState, ErrorNote, IconButton, PageBar } from '../components'
import { Icon } from '../icons'
import { useController } from '../controllerContext'
import { goBack, href, navigate } from '../router'
import { TagEditor } from '../TagEditor'

function TemplateForm({ template }: { template: Template | null }) {
  const c = useController()
  const session = c.session!
  const [name, setName] = useState(template?.name ?? '')
  const [title, setTitle] = useState(template?.title ?? '')
  const [body, setBody] = useState(template?.body ?? '')
  const [tags, setTags] = useState<string[]>(template?.tags ?? [])
  const [error, setError] = useState<string | null>(null)
  const known = tagCounts(session.list().map((i) => (i.kind === 'entry' ? i.entry : i.summary)))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    try {
      await session.saveSettings(
        saveTemplate(session.settings, { id: template?.id, name, title, body, tags }),
      )
      navigate({ name: 'templates', edit: null }, true)
    } catch (err) {
      setError((err as Error).message)
    }
  }
  const remove = async () => {
    if (!template || !confirm(`Delete the template "${template.name}"? Entries made with it stay.`))
      return
    await session.saveSettings(deleteTemplate(session.settings, template.id))
    navigate({ name: 'templates', edit: null }, true)
  }

  return (
    <form className="stack card template-form" onSubmit={submit}>
      <PageBar
        title={template ? 'Edit template' : 'New template'}
        leading={
          <IconButton
            icon="back"
            label="Back to templates"
            href={href({ name: 'templates', edit: null })}
          />
        }
      />
      <div className="field">
        <label htmlFor="tpl-name">Template name</label>
        <input
          id="tpl-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Gratitude, Workout, Evening review"
          maxLength={60}
          required
        />
      </div>
      <div className="field">
        <label htmlFor="tpl-title">Entry title</label>
        <input
          id="tpl-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Empty: the date and entry number"
          maxLength={120}
        />
      </div>
      <div className="field">
        <label htmlFor="tpl-body">Entry text (Markdown)</label>
        <textarea
          id="tpl-body"
          className="body-input template-body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={'## Three good things\n1. \n2. \n3. \n\n## Tomorrow I want to'}
        />
      </div>
      <div className="field">
        <span className="label-like">Tags added to the entry</span>
        <TagEditor tags={tags} known={known} onChange={setTags} />
      </div>
      <ErrorNote message={error} onClose={() => setError(null)} />
      <div className="row form-actions">
        <button className="primary" type="submit">
          Save template
        </button>
        <a className="ghost button-like" href={href({ name: 'templates', edit: null })}>
          Cancel
        </a>
        {template && (
          <button type="button" className="ghost danger" onClick={() => void remove()}>
            Delete
          </button>
        )}
      </div>
    </form>
  )
}

export function Templates({ edit }: { edit: string | null }) {
  const c = useController()
  const session = c.session
  if (!session || c.readOnly) return null
  const templates = liveTemplates(session.settings)
  if (edit) {
    const template = templates.find((t) => t.id === edit) ?? null
    return (
      <div className="page">
        <TemplateForm key={edit} template={template} />
      </div>
    )
  }
  return (
    <div className="page templates">
      <PageBar
        title="Templates"
        leading={
          <IconButton
            icon="back"
            label="Back to Settings"
            onClick={() => goBack({ name: 'settings', page: 'writing' })}
          />
        }
        actions={
          templates.length > 0 && (
            <a
              className="primary small button-like"
              href={href({ name: 'templates', edit: 'new' })}
            >
              <Icon name="plus" size={16} /> New template
            </a>
          )
        }
      />
      <p className="hint">
        Start an entry from a template on the Today page. Templates are encrypted and sync to your
        other devices.
      </p>
      {templates.length === 0 ? (
        <EmptyState
          icon="template"
          title="No templates yet."
          action={
            <a
              className="primary small button-like"
              href={href({ name: 'templates', edit: 'new' })}
            >
              <Icon name="plus" size={16} /> New template
            </a>
          }
        />
      ) : (
        <ul className="list-card template-list">
          {templates.map((t) => (
            <li key={t.id}>
              <a className="list-row" href={href({ name: 'templates', edit: t.id })}>
                <span className="list-row-icon" aria-hidden="true">
                  <Icon name="template" size={18} />
                </span>
                <span className="list-row-main">
                  <strong>{t.name}</strong>
                  <span className="list-row-sub">
                    {t.title || 'Date · Entry n'}
                    {t.tags.length ? ` · ${t.tags.map((x) => `#${x}`).join(' ')}` : ''}
                  </span>
                </span>
                <Icon name="chevronRight" size={16} className="list-row-chevron" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
