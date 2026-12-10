// The setting "Ask before running": tasks and scripts that take a second click, like one that wipes a database.

/** What the setting holds until it is changed. */
export const DEFAULT_ASK = 'seedDB*'

const toPattern = (text: string): RegExp => new RegExp(`^${text.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i')

/** Whether one of the tasks is on the list, by its name or by its path (":orders:seedDB"). `*` stands for any text. */
export const asksFirst = (list: string, tasks: readonly string[]): boolean => {
  const patterns = list.split(/[\s,;]+/).filter(Boolean).map(toPattern)
  return tasks.some((task) => [task, task.slice(task.lastIndexOf(':') + 1)].some((name) => patterns.some((pattern) => pattern.test(name))))
}
