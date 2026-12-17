// Simple colours for code: comments, texts, numbers, annotations and keywords. No parser: what a word means is not known.
import type { Language } from './languages'

export type TokenKind = 'comment' | 'string' | 'number' | 'annotation' | 'keyword'
/** `kind` is unset for plain text. */
export type Token = { text: string; kind?: TokenKind }

const PIECES = new RegExp(
  [
    String.raw`(?<comment>/\*[\s\S]*?(?:\*/|$)|//[^\n]*)`,
    String.raw`(?<string>"""(?:\\[\s\S]|[^\\])*?(?:"""|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)`,
    String.raw`(?<annotation>@(?!interface\b)[\p{L}_$][\p{L}\p{N}_$.]*)`,
    String.raw`(?<number>(?<![\p{L}\p{N}_$])(?:0[xXbB][\da-fA-F_]+[lL]?|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?[lLfFdD]?))`,
    String.raw`(?<word>[\p{L}_$][\p{L}\p{N}_$]*)`
  ].join('|'),
  'gu'
)

/** The tokens of each line. A comment or a text of several lines gives each of them its part. */
export const tokenLines = (text: string, { keywords }: Pick<Language, 'keywords'>): Token[][] => {
  const lines: Token[][] = [[]]
  const add = (part: string, kind?: TokenKind): void =>
    part.split('\n').forEach((piece, at) => {
      if (at > 0) lines.push([])
      if (piece) lines[lines.length - 1]!.push(kind ? { text: piece, kind } : { text: piece })
    })
  const clean = text.replace(/\r\n?/g, '\n')
  let done = 0
  for (const match of clean.matchAll(PIECES)) {
    const { comment, string, annotation, number } = match.groups!
    const kind = comment ? 'comment' : string ? 'string' : annotation ? 'annotation' : number ? 'number' : keywords.has(match[0]) ? 'keyword' : undefined
    // Plain words stay with what is around them.
    if (!kind) continue
    if (match.index > done) add(clean.slice(done, match.index))
    add(match[0], kind)
    done = match.index + match[0].length
  }
  add(clean.slice(done))
  return lines
}
