// The languages the debugger knows. Another one of the JVM starts with a line here. Where its classes are not named after
// their file, as in Kotlin, `classOf` in java-files.ts has to know too.

export type Language = { name: string; ending: string; keywords: ReadonlySet<string> }

const words = (text: string): ReadonlySet<string> => new Set(text.split(' '))

export const LANGUAGES: readonly Language[] = [
  {
    name: 'Java',
    ending: '.java',
    keywords: words(
      'abstract assert boolean break byte case catch char class continue default do double else enum extends false final finally float for if ' +
        'implements import instanceof int interface long native new null package private protected public record return sealed short static ' +
        'strictfp super switch synchronized this throw throws transient true try var void volatile while yield'
    )
  }
]

/** By the ending of a file. */
export const languageOf = (path: string): Language | undefined => LANGUAGES.find(({ ending }) => path.endsWith(ending))

/** `OrderService` of `OrderService.java`, folders included. */
export const withoutEnding = (path: string): string => path.slice(0, path.length - (languageOf(path)?.ending.length ?? 0))

/** The same, without its folders. */
export const bareName = (path: string): string => withoutEnding(path.slice(path.lastIndexOf('/') + 1))
