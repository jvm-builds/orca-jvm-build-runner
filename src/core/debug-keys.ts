// The keys of the debugger in the Debug tab and the Debug view: those of IntelliJ. Elsewhere in Orca, the person gives the
// plugin's commands keys of their own.
import type { StepKind } from './jdwp'

export type DebugMove = StepKind | 'resume'

export const KEY_NAMES: Record<DebugMove, string> = { over: 'F8', into: 'F7', out: 'Shift+F8', resume: 'F9' }

type Pressed = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>

export const moveOf = ({ key, shiftKey, ctrlKey, altKey, metaKey }: Pressed): DebugMove | null => {
  if (ctrlKey || altKey || metaKey) return null
  const name = `${shiftKey ? 'Shift+' : ''}${key}`
  return (Object.keys(KEY_NAMES) as DebugMove[]).find((move) => KEY_NAMES[move] === name) ?? null
}
