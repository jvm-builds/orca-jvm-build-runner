// What a name pointed at in the Debug view reads: the chain of names it ends, such as `order.total`. Pure: the view gives
// the text of the line, the debugger reads the values. Nothing that calls a method is read, so pointing runs no code.
import type { Language } from './languages'

const PART = /[\p{L}\p{N}_$]/u
const FIRST = /[\p{L}_$]/u

/** The name around `offset` in `text`: where it starts and ends. Null when there is none, or it starts with a digit. */
export const wordAt = (text: string, offset: number): { start: number; end: number } | null => {
  let start = offset
  let end = offset
  while (start > 0 && PART.test(text[start - 1]!)) start--
  while (end < text.length && PART.test(text[end]!)) end++
  return end > start && FIRST.test(text[start]!) ? { start, end } : null
}

/**
 * The names read to show the one at `start`…`end`, from the first: `order.total` gives `['order', 'total']`. Null when
 * reading it would need a call (`find().total`, `total()`), an index (`items[0].total`), a keyword or a class name
 * (`new Order`), or a number. `this` may start it.
 */
export const chainAt = (text: string, start: number, end: number, { keywords }: Pick<Language, 'keywords'>): string[] | null => {
  const name = text.slice(start, end)
  if (!wordAt(text, start) || wordAt(text, start)!.end !== end) return null
  // A method, or a call of a constructor.
  if (/^\s*\(/.test(text.slice(end))) return null
  const names = [name]
  let at = start
  for (;;) {
    const before = /(\S)\s*$/.exec(text.slice(0, at))
    if (!before || before[1] !== '.') break
    const dot = before.index
    const previous = /([\p{L}\p{N}_$]+)\s*$/u.exec(text.slice(0, dot))
    // `find().total`, `items[0].total`, `"a".length`: what comes before is not a name.
    if (!previous) return null
    names.unshift(previous[1]!)
    at = previous.index
  }
  const [first, ...rest] = names
  if (!FIRST.test(first![0]!) || (keywords.has(first!) && first !== 'this')) return null
  if (rest.some((one) => keywords.has(one) || !FIRST.test(one[0]!))) return null
  // `new Order`, `int total`: a type, or a declaration of what has no value yet.
  if (/(?:^|[^\p{L}\p{N}_$.])(?:new|instanceof)\s+$/u.test(text.slice(0, at))) return null
  return names
}

/** A local of a method, as its variable table says: where it lives, in the method's code. */
export type Slot = { name: string; from: bigint; length: number }
/** A line of code and the first index of its code, as a line table says. */
export type CodeLine = { index: bigint; line: number }

/** The code of a line: from each of its starts to the next start of any line. */
const rangesOf = (lines: readonly CodeLine[], line: number): [bigint, bigint][] => {
  const sorted = [...lines].sort((a, b) => (a.index < b.index ? -1 : a.index > b.index ? 1 : 0))
  return sorted.flatMap((one, at) => (one.line === line ? [[one.index, sorted[at + 1]?.index ?? one.index + 1n] as [bigint, bigint]] : []))
}

const covers = ({ from, length }: Slot, index: bigint): boolean => from <= index && index < from + BigInt(length)

/**
 * The local that a name on `line` is, when the method has one there: the slot that lives on that line and still lives at
 * `now`, where the thread is paused. `undefined` when no local of that name lives on that line: it is a field then, or a
 * name of another method. `null` when one lives there but not now: it has no value to show.
 */
export const localAt = <T extends Slot>(slots: readonly T[], lines: readonly CodeLine[], line: number, name: string, now: bigint): T | null | undefined => {
  const ranges = rangesOf(lines, line)
  const there = slots.filter((slot) => slot.name === name && ranges.some(([from, to]) => slot.from < to && from < slot.from + BigInt(slot.length)))
  if (!there.length) return undefined
  return there.find((slot) => covers(slot, now)) ?? null
}
