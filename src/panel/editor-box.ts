// Draws the command editor. Its element is kept and moved back in after each paint of the list: drawing the
// inputs again would lose the cursor while a run elsewhere repaints the panel.
import { scriptsRoot } from '../core/scripts'
import type { RunTool } from '../core/types'
import type { Editor, EditorState } from './editor'
import { esc, listAllButton } from './html'

const FORM = `
  <label class="c-editor_field"><span class="c-editor_label">Name</span>
    <input class="c-editor_input" name="name" type="text" maxlength="60" autocomplete="off" spellcheck="false" placeholder="e.g. Reset DB and deploy" /></label>
  <label class="c-editor_field"><span class="c-editor_label">Command</span>
    <textarea class="c-editor_input is-code" name="line" rows="1" autocomplete="off" spellcheck="false"
      role="combobox" aria-autocomplete="list" aria-controls="editor-list" aria-expanded="false"></textarea></label>
  <div class="c-editor_list" id="editor-list" role="listbox"></div>
  <div class="c-editor_notes"></div>
  <div class="c-editor_actions">
    <button class="c-btn is-primary" data-action="editor-save" title="Enter">Save</button>
    <button class="c-btn" data-action="editor-run" title="Runs the command without saving it">Run once</button>
    <button class="c-btn is-plain" data-action="editor-close">Cancel</button>
  </div>`

const listHtml = ({ help, active }: EditorState): string =>
  (help?.items ?? [])
    .map(({ path, group = '', description = '' }, i) => `
      <div class="c-editor_item${i === active ? ' is-active' : ''}" role="option" id="editor-item-${i}" aria-selected="${i === active}" data-action="editor-pick" data-index="${i}" title="${esc([path, description].filter(Boolean).join('\n'))}">
        <span class="c-editor_path">${esc(path)}</span><span class="c-editor_group">${esc(group)}</span>
      </div>`)
    .join('') + (help && help.more > 0 ? `<div class="c-editor_more">${help.more} more: keep typing</div>` : '')

const NAMES: Record<'task' | 'script', string> = { task: 'e.g. Reset DB and deploy', script: 'e.g. Start the DB' }
const EXAMPLES: Record<RunTool, string> = { shell: 'e.g. docker compose up -d db', gradle: 'e.g. :app:clean && :app:build -x test', maven: 'e.g. clean install -DskipTests && -pl app spring-boot:run' }

const notesHtml = ({ help, error, module, line, buildId, tool }: EditorState): string => {
  const alert = error ? `<div class="c-editor_note is-danger" role="alert">${esc(error)}</div>` : ''
  if (tool === 'shell') {
    const from = `Runs in a terminal of its own, as you would type it there, from <span class="c-editor_path">${esc(scriptsRoot(buildId) ?? '')}</span>`
    return `${alert}<div class="c-editor_note">${from}</div><div class="c-editor_note">It is kept for every worktree of the project, and runs from the folder of each.</div>`
  }
  const hints: string[] = []
  if (module) hints.push(tool === 'gradle' ? `Names without a path are tasks of :${esc(module)}.` : `Steps without -pl run in ${esc(module)}.`)
  if (!line.trim()) hints.push('&amp;&amp; starts the next step once the one before succeeded.')
  if (help?.source === 'other') hints.push("The suggestions are from another worktree's task list.")
  if (help?.source === 'files') {
    hints.push(`${tool === 'gradle' ? 'Only the usual tasks are suggested until Gradle lists them all.' : 'Goals of plugins that were never downloaded are not suggested.'} ${listAllButton(tool, buildId)}`)
  }
  return [
    alert,
    ...(help?.notes ?? []).map((note) => `<div class="c-editor_note is-warning">${esc(note)}</div>`),
    ...hints.map((hint) => `<div class="c-editor_note">${hint}</div>`)
  ].join('')
}

export const createEditorBox = (editor: Editor) => {
  const element = document.createElement('div')
  element.className = 'c-editor'
  element.innerHTML = FORM
  const part = <T extends Element>(selector: string): T => element.querySelector(selector) as T
  const name = part<HTMLInputElement>('[name="name"]')
  const line = part<HTMLTextAreaElement>('[name="line"]')
  const list = part<HTMLElement>('.c-editor_list')
  const notes = part<HTMLElement>('.c-editor_notes')
  const once = part<HTMLElement>('[data-action="editor-run"]')

  name.addEventListener('input', () => editor.setName(name.value))
  line.addEventListener('input', () => void editor.type(line.value, line.selectionStart))
  // The list belongs to the command field: it shows while that has the focus, which a click on it must not take.
  list.addEventListener('mousedown', (event) => event.preventDefault())
  line.addEventListener('focus', () => element.classList.add('is-typing'))
  line.addEventListener('blur', () => element.classList.remove('is-typing'))

  element.addEventListener('keydown', (event) => {
    const { help, active } = editor.get() ?? {}
    const suggesting = event.target === line && (help?.items.length ?? 0) > 0
    const keys: Record<string, (() => unknown) | false> = {
      ArrowDown: event.target === line && (() => (suggesting ? editor.move(1) : editor.suggest(line.selectionStart))),
      ArrowUp: suggesting && (() => editor.move(-1)),
      Tab: suggesting && !event.shiftKey && (() => editor.pick(Math.max(active ?? 0, 0))),
      // On a button, Enter is its click.
      Enter: !event.isComposing && (event.target === line || event.target === name) && (() => (suggesting && (active ?? -1) >= 0 ? editor.pick(active ?? 0) : editor.save())),
      Escape: () => (suggesting ? editor.hide() : editor.close())
    }
    const act = keys[event.key]
    if (!act) return
    event.preventDefault()
    void act()
  })

  return {
    element,
    /** Gives the fields what they must show; they are left alone while they show it, as that keeps the cursor. */
    update: (state: EditorState | null): void => {
      if (!state) return
      line.placeholder = EXAMPLES[state.tool]
      name.placeholder = NAMES[state.tool === 'shell' ? 'script' : 'task']
      // To run something once, there is the terminal.
      once.hidden = state.tool === 'shell'
      if (name.value !== state.name) name.value = state.name
      if (line.value !== state.line) {
        line.value = state.line
        if (state.cursor !== null) line.setSelectionRange(state.cursor, state.cursor)
      }
      list.innerHTML = listHtml(state)
      line.setAttribute('aria-expanded', String((state.help?.items.length ?? 0) > 0))
      if (state.active >= 0) line.setAttribute('aria-activedescendant', `editor-item-${state.active}`)
      else line.removeAttribute('aria-activedescendant')
      notes.innerHTML = notesHtml(state)
    },
    /** The list was painted again: puts the editor back where it was, with its focus and cursor. */
    restore: (slot: Element | null, focused: Element | null, selection: [number, number] | null): void => {
      if (!slot) return
      slot.append(element)
      if (!(focused instanceof HTMLElement)) return
      focused.focus({ preventScroll: true })
      const field = focused === name ? name : focused === line ? line : null
      if (selection) field?.setSelectionRange(...selection)
    },
    /** What has the focus in the editor, to give it back after a paint. */
    focus: (): { focused: Element | null; selection: [number, number] | null } => {
      const focused = element.contains(document.activeElement) ? document.activeElement : null
      const field = focused === name ? name : focused === line ? line : null
      return { focused, selection: field ? [field.selectionStart ?? 0, field.selectionEnd ?? 0] : null }
    },
    /** Where typing starts when it was just opened. */
    start: (): void => {
      element.scrollIntoView({ block: 'nearest' })
      name.focus({ preventScroll: true })
    }
  }
}
