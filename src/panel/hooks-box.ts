// Draws the run options editor of a row: before / after commands, and the options of the app (core/run-options.ts).
// Like the command editor, its element is kept and moved back in after each paint of the list, so that a run elsewhere
// does not lose what is being typed.
import type { Hooks } from '../core/hooks'
import { envText, MAX_OPTION, parseEnv } from '../core/run-options'
import type { RunTool } from '../core/types'
import { esc } from './html'

const FORM = `
  <div class="c-editor_note c-hooks_folder"></div>
  <label class="c-editor_field"><span class="c-editor_label">Before</span>
    <input class="c-editor_input is-code" name="before" type="text" maxlength="500" autocomplete="off" spellcheck="false" placeholder="e.g. docker compose up -d db" /></label>
  <label class="c-editor_field"><span class="c-editor_label">After</span>
    <input class="c-editor_input is-code" name="after" type="text" maxlength="500" autocomplete="off" spellcheck="false" placeholder="e.g. docker compose down" /></label>
  <label class="c-editor_check"><input type="checkbox" name="always" /> Also when it fails or is stopped</label>
  <label class="c-editor_field"><span class="c-editor_label">Environment variables, one NAME=value a line</span>
    <textarea class="c-editor_input is-code" name="env" rows="2" autocomplete="off" spellcheck="false" placeholder="DB_URL=jdbc:postgresql://localhost/shop"></textarea></label>
  <label class="c-editor_field"><span class="c-editor_label">Spring profiles</span>
    <input class="c-editor_input is-code" name="profiles" type="text" maxlength="${MAX_OPTION}" autocomplete="off" spellcheck="false" placeholder="e.g. dev,local" /></label>
  <label class="c-editor_field" data-jvm><span class="c-editor_label">JVM options of the app and its tests</span>
    <input class="c-editor_input is-code" name="jvm" type="text" maxlength="${MAX_OPTION}" autocomplete="off" spellcheck="false" placeholder="e.g. -Xmx1g -Dfeature.x=on" /></label>
  <label class="c-editor_field" data-jvm><span class="c-editor_label">Program arguments</span>
    <input class="c-editor_input is-code" name="args" type="text" maxlength="${MAX_OPTION}" autocomplete="off" spellcheck="false" placeholder="e.g. --server.port=8081" /></label>
  <label class="c-editor_check"><input type="checkbox" name="keeps" /> Keeps running until it is stopped, such as a server</label>
  <div class="c-editor_notes"></div>
  <div class="c-editor_actions">
    <button class="c-btn is-primary" data-action="hooks-save" title="Enter">Save</button>
    <button class="c-btn" data-action="hooks-clear" title="Runs the task as it is again">Remove</button>
    <button class="c-btn is-plain" data-action="hooks-close">Cancel</button>
  </div>`

/** What a row offers: a script has only variables and profiles. `jvmNote`: why JVM options go through JAVA_TOOL_OPTIONS. */
export type Kind = { tool: RunTool; jvmNote: string | null }

const notesHtml = (error: string | null, { tool, jvmNote }: Kind): string =>
  [
    ...(error ? [`<div class="c-editor_note is-danger" role="alert">${esc(error)}</div>`] : []),
    ...(tool === 'shell'
      ? ['<div class="c-editor_note">They are set in the terminal of the script.</div>']
      : [
          `<div class="c-editor_note">The commands run in the task's terminal, as you would type them there. If the before command fails, the task does not start.</div>`,
          '<div class="c-editor_note">JVM options and arguments go to every task of the run that starts a JVM: the app, its tests.</div>'
        ]),
    ...(tool === 'maven' && jvmNote ? [`<div class="c-editor_note">JVM options go through JAVA_TOOL_OPTIONS here, which every JVM reads, Maven's own too: ${esc(jvmNote)}.</div>`] : []),
    '<div class="c-editor_note">Keeps running: an agent that starts it gets its answer after a few seconds, once it started, instead of waiting for its end.</div>',
    '<div class="c-editor_note">They are kept for every worktree of the project, values included, and shown in tooltips.</div>'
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
  const keeps = part<HTMLInputElement>('[name="keeps"]')
  const env = part<HTMLTextAreaElement>('[name="env"]')
  const profiles = part<HTMLInputElement>('[name="profiles"]')
  const jvm = part<HTMLInputElement>('[name="jvm"]')
  const args = part<HTMLInputElement>('[name="args"]')
  const notes = part<HTMLElement>('.c-editor_notes')
  const where = part<HTMLElement>('.c-hooks_folder')
  let key = ''
  let kind: Kind = { tool: 'gradle', jvmNote: null }
  let busy = false

  const showError = (error: string | null): void => void (notes.innerHTML = notesHtml(error, kind))
  /** A script has no before or after command, as it chains its own, and starts no JVM of the plugin's. */
  const showFor = (tool: RunTool): void => {
    for (const one of element.querySelectorAll<HTMLElement>('.c-hooks_folder, [data-jvm]')) one.hidden = tool === 'shell'
    for (const one of [before, after, always]) (one.closest('label') as HTMLElement).hidden = tool === 'shell'
  }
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
    } else if (event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement && event.target.type === 'text') {
      event.preventDefault()
      void box.save()
    }
  })

  const fields: (HTMLInputElement | HTMLTextAreaElement)[] = [before, after, env, profiles, jvm, args]

  const box = {
    element,
    /** Fills the fields with a row's hooks and options, and shows the folder the commands run from. */
    open: (row: string, hooks: Hooks | undefined, folder: string, of: Kind): void => {
      key = row
      kind = of
      showFor(of.tool)
      where.innerHTML = folderHtml(folder)
      before.value = hooks?.before ?? ''
      after.value = hooks?.after ?? ''
      always.checked = hooks?.always ?? false
      keeps.checked = hooks?.keepsRunning ?? false
      env.value = envText(hooks?.env ?? [])
      profiles.value = hooks?.profiles ?? ''
      jvm.value = hooks?.jvm ?? ''
      args.value = hooks?.args ?? ''
      syncAlways()
      showError(null)
    },
    save: async (): Promise<void> => {
      let vars
      try {
        vars = parseEnv(env.value)
      } catch (error) {
        return showError(error instanceof Error ? error.message : String(error))
      }
      return submit({ before: before.value, after: after.value, always: always.checked, keepsRunning: keeps.checked, env: vars, profiles: profiles.value, jvm: jvm.value, args: args.value })
    },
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
      ;(kind.tool === 'shell' ? env : before).focus({ preventScroll: true })
    }
  }
  return box
}
