// For tests: writes jars, as small as they can be. Checksums and dates stay 0: the plugin does not look at them.
import { writeFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'

const join = (parts: readonly Uint8Array[]): Uint8Array => {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

/** A record of a zip: its numbers by position, the long ones (4 bytes) marked as such. */
const record = (length: number, numbers: Record<number, number | [long: number]>): Uint8Array => {
  const view = new DataView(new ArrayBuffer(length))
  for (const [at, value] of Object.entries(numbers)) {
    if (typeof value === 'number') view.setUint16(Number(at), value, true)
    else view.setUint32(Number(at), value[0], true)
  }
  return new Uint8Array(view.buffer)
}

/** `stored` names the files that go in without being compressed. */
export const writeJar = (file: string, files: Record<string, string>, stored: readonly string[] = []): void => {
  const encoder = new TextEncoder()
  const content: Uint8Array[] = []
  const list: Uint8Array[] = []
  let at = 0
  for (const [name, text] of Object.entries(files)) {
    const path = encoder.encode(name)
    const raw = encoder.encode(text)
    const method = stored.includes(name) ? 0 : 8
    const data = method === 0 ? raw : deflateRawSync(raw)
    const entry = join([record(30, { 0: [0x04034b50], 8: method, 18: [data.length], 22: [raw.length], 26: path.length }), path, data])
    content.push(entry)
    list.push(record(46, { 0: [0x02014b50], 10: method, 20: [data.length], 24: [raw.length], 28: path.length, 42: [at] }), path)
    at += entry.length
  }
  const listed = join(list)
  const end = record(22, { 0: [0x06054b50], 8: content.length, 10: content.length, 12: [listed.length], 16: [at] })
  writeFileSync(file, join([...content, listed, end]))
}
