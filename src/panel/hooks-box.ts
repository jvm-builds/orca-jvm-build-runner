// Draws the before / after editor of a row. Like the command editor, its element is kept and moved back in after each
// paint of the list, so that a run elsewhere does not lose what is being typed.
import type { Hooks } from '../core/hooks'
import { esc } from './html'

const FORM = `
  <div class="c-editor_note c-hooks_folder"></div>
  <label class="c-editor_field"><span class="c-editor_label">Before</span>
    <input class="c-editor_input is-code" name="before" type="text" maxlength="500" autocomplete="off" spellcheck="false" placeholder="e.g. docker compose up -d db" /></label>
  <label class="c-editor_field"><span class="c-editor_label">After</span>
    <input class="c-editor_input is-code" name="after" type="text" maxlength="500" autocomplete="off" spellcheck="false" placeholder="e.g. docker compose down" /></label>
  <label class="c-editor_check"><input type="checkbox" name="always" /> Also when it fails or is stopped</label>
  <div class="c-editor_notes"></div>
  <div class="c-editor_actions">
    <button class="c-btn is-primary" data-action="hooks-save" title="Enter">Save</button>
    <button class="c-btn" data-action="hooks-clear" title="Runs the task alone again">Remove</button>
    <button class="c-btn is-plain" data-action="hooks-close">Cancel</button>
  </div>`

const notesHtml = (error: string | null): string =>
  [
    ...(error ? [`<div class="c-editor_note is-danger" role="alert">${esc(error)}</div>`] : []),
    `<div class="c-editor_note">They run in the task's terminal, as you would type them there. If the before command fails, the task does not start.</div>`,
    '<div class="c-editor_note">They are kept for every worktree of the project, and run from the folder of each.</div>'
  ].join('')

/** Where the commands run, so that the person can write paths from there. Empty when the worktree is not known. */
const folderHtml = (folder: string): string => (folder ? `Run from <span class="c-editor_path">${esc(folder)}</span>` : "Run from the worktree's folder")

type Options = {
  /** Saves; answers with why it could not, or null once it is done. */
  save: (key: string, hooks: Hooks) => Promise<string | null>
  close: () => void
}

export const createHooksBox = ({ save, close }: Options) => {
  const element = document.createElement('div')
  element.className = 'c-editor c-hooks'
  element.innerHTML = FORM
  const part = <T extends Element>(selector: string): T => element.querySelector(selector) as T
  const before = part<HTMLInputElement>('[name="before"]')
  const after = part<HTMLInputElement>('[name="after"]')
  const always = part<HTMLInputElement>('[name="always"]')
  const notes = part<HTMLElement>('.c-editor_notes')
  const where = part<HTMLElement>('.c-hooks_folder')
  let key = ''
  let busy = false

  const showError = (error: string | null): void => void (notes.innerHTML = notesHtml(error))
  // Without an after command, there is nothing to run always.
  const syncAlways = (): void => void (always.disabled = after.value.trim() === '')
  after.addEventListener('input', syncAlways)

  const submit = async (hooks: Hooks): Promise<void> => {
    if (busy) return
    busy = true
    try {
      showError(await save(key, hooks))
    } finally {
      busy = false
    }
  }

  element.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.key === 'Enter' && !event.isComposing && (event.target === before || event.target === after)) {
      event.preventDefault()
      void box.save()
    }
  })

  const fields = [before, after]

  const box = {
    element,
    /** Fills the fields with a row's hooks, and shows the folder they run from. */
    open: (row: string, hooks: Hooks | undefined, folder: string): void => {
      key = row
      where.innerHTML = folderHtml(folder)
      before.value = hooks?.before ?? ''
      after.value = hooks?.after ?? ''
      always.checked = hooks?.always ?? false
      syncAlways()
      showError(null)
    },
    save: (): Promise<void> => submit({ before: before.value, after: after.value, always: always.checked }),
    clear: (): Promise<void> => submit({ before: '', after: '', always: false }),
    /** The list was painted again: puts the editor back where it was, with its focus and cursor. */
    restore: (slot: Element | null, focused: Element | null, selection: [number, number] | null): void => {
      if (!slot) return
      slot.append(element)
      if (!(focused instanceof HTMLElement)) return
      focused.focus({ preventScroll: true })
      const field = fields.find((one) => one === focused)
      if (selection) field?.setSelectionRange(...selection)
    },
    /** What has the focus in the editor, to give it back after a paint. */
    focus: (): { focused: Element | null; selection: [number, number] | null } => {
      const focused = element.contains(document.activeElement) ? document.activeElement : null
      const field = fields.find((one) => one === focused)
      return { focused, selection: field ? [field.selectionStart ?? 0, field.selectionEnd ?? 0] : null }
    },
    /** Where typing starts when it was just opened. */
    start: (): void => {
      element.scrollIntoView({ block: 'nearest' })
      before.focus({ preventScroll: true })
    }
  }
  return box
}
