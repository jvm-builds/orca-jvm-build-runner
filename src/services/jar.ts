// Reads one text file out of a jar without unpacking the rest. A jar is a zip file: what it holds is listed at its end.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

/** The record that ends a zip has 22 bytes, and a comment of up to 64 KB. */
const MAX_END = 22 + 0xffff

/** A text longer than this is none of Maven's. */
const MAX_TEXT = 16 * 1024 * 1024

const decode = (data: Uint8Array): string => new TextDecoder().decode(data)

/** The content of `name` in the jar, or null when there is no such jar, or no such file in it. */
export const readFromJar = (jar: string, name: string): string | null => {
  let file: number | undefined
  try {
    const handle = (file = openSync(jar, 'r'))
    const { size } = fstatSync(handle)
    const read = (at: number, length: number): DataView => {
      if (at + length > size) throw new Error('cut short')
      const data = new Uint8Array(length)
      readSync(handle, data, 0, length, at)
      return new DataView(data.buffer)
    }
    const text = (view: DataView, at: number, length: number): string => decode(new Uint8Array(view.buffer, at, length))

    const end = read(Math.max(0, size - MAX_END), Math.min(size, MAX_END))
    let at = end.byteLength - 22
    while (end.getUint32(at, true) !== 0x06054b50) at--
    const list = read(end.getUint32(at + 16, true), end.getUint32(at + 12, true))

    for (let i = 0; i < list.byteLength; ) {
      const [nameLength, extraLength, commentLength] = [28, 30, 32].map((offset) => list.getUint16(i + offset, true))
      if (nameLength === name.length && text(list, i + 46, nameLength) === name) {
        const start = list.getUint32(i + 42, true)
        const head = read(start, 30)
        const data = read(start + 30 + head.getUint16(26, true) + head.getUint16(28, true), list.getUint32(i + 20, true))
        const bytes = new Uint8Array(data.buffer)
        const stored = list.getUint16(i + 10, true) === 0
        return decode(stored ? bytes : inflateRawSync(bytes, { maxOutputLength: MAX_TEXT }))
      }
      i += 46 + nameLength + extraLength + commentLength
    }
    return null
  } catch {
    // Not there, or no zip: reading past an end throws as well.
    return null
  } finally {
    if (file !== undefined) closeSync(file)
  }
}
