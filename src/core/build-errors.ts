// What a failed build says went wrong, read from its output: compile errors, Gradle's "What went wrong", Maven's
// [ERROR] lines. Pure logic. The output can hold secrets: never saved or logged.

const MAX_ERRORS = 20
const MAX_REASON_LINES = 15

// Gradle's javac: "/w/shop/src/main/java/shop/Order.java:42: error: cannot find symbol"
const JAVAC = /^(.+\.java):(\d+): error: (.+)$/
// Maven: "[ERROR] /w/shop/src/main/java/shop/Order.java:[42,13] cannot find symbol"
const MAVEN = /^\[ERROR\] (.+\.(?:java|kt)):\[(\d+)(?:,\d+)?\] (.+)$/
// Kotlin: "e: file:///w/shop/src/main/kotlin/shop/Order.kt:42:13 Unresolved reference: total", or "e: /w/…/Order.kt: (42, 13): …"
const KOTLIN = /^e: (?:file:\/\/)?(.+\.kts?)(?::(\d+):\d+|: \((\d+), \d+\):) (.+)$/

/** Maven's help, and what the failed tests and compile errors already say. */
const MAVEN_NOISE = /^\[ERROR\] (-> \[Help|\[Help \d|To see the full|Re-run Maven|For more information|Please refer to|Tests run:|Errors:|Failures:|COMPILATION ERROR|  \S+[.:]\S+.*|\S+ -- Time elapsed)/

/** The compile errors of an output, as `file:line: message`: at most 20, each once. */
export const compileErrors = (output: string): string[] => {
  const found: string[] = []
  for (const raw of output.split('\n')) {
    const line = raw.trim()
    const javac = JAVAC.exec(line) ?? MAVEN.exec(line)
    const kotlin = javac ? null : KOTLIN.exec(line)
    const text = javac ? `${javac[1]}:${javac[2]}: ${javac[3]}` : kotlin ? `${kotlin[1]}:${kotlin[2] ?? kotlin[3]}: ${kotlin[4]}` : null
    if (text && !found.includes(text)) found.push(text)
  }
  return found.slice(0, MAX_ERRORS)
}

/** Gradle's "What went wrong" block, or Maven's [ERROR] lines before its help. Empty when neither is there. */
export const failureReason = (output: string): string => {
  const lines = output.split('\n').map((line) => line.trimEnd())
  const gradle = lines.findIndex((line) => line.trim() === '* What went wrong:')
  if (gradle >= 0) {
    const end = lines.findIndex((line, i) => i > gradle && /^\* (Try|Exception is|Get more help)/.test(line.trim()))
    return lines.slice(gradle + 1, end < 0 ? undefined : end).filter((line) => line.trim()).slice(0, MAX_REASON_LINES).join('\n')
  }
  // Maven's summary follows BUILD FAILURE; without it (a pom it cannot read), every error counts.
  const failure = lines.findIndex((line) => line.trim() === '[INFO] BUILD FAILURE')
  const errors = lines.slice(failure + 1).filter((line) => line.startsWith('[ERROR]') && line.trim() !== '[ERROR]' && !MAVEN_NOISE.test(line) && !MAVEN.test(line.trim()))
  return errors.slice(0, MAX_REASON_LINES).join('\n')
}
