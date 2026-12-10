// Minimal typings for the Node built-ins the worker uses (the plugin ships without @types/node).
declare module 'node:fs' {
  export type Dirent = { name: string; isDirectory(): boolean }
  export function existsSync(path: string): boolean
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[]
  export function statSync(path: string): { mtimeMs: number; size: number; isDirectory(): boolean }
  export function mkdirSync(path: string, options: { recursive: true; mode?: number }): void
  export function rmSync(path: string, options: { force: true; recursive?: true }): void
  export function writeFileSync(path: string, text: string): void
  export function renameSync(from: string, to: string): void
  export function utimesSync(path: string, accessed: Date, modified: Date): void
}

declare module 'node:fs/promises' {
  export type FileHandle = {
    read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
    close(): Promise<void>
  }
  export function open(path: string, flags: 'r'): Promise<FileHandle>
}

declare module 'node:crypto' {
  export function createHash(algorithm: 'sha256'): { update(text: string): { digest(encoding: 'hex'): string } }
}

declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}

declare module 'node:child_process' {
  type Stream = { on(event: 'data', listener: (chunk: unknown) => void): void }
  export type ChildProcess = {
    pid?: number
    stdout: Stream | null
    stderr: Stream | null
    kill(signal?: string): boolean
    on(event: 'error', listener: (error: Error) => void): void
    on(event: 'close', listener: (code: number | null) => void): void
  }
  export function spawn(
    command: string,
    options: { cwd?: string; shell?: boolean; windowsHide?: boolean; env?: Record<string, string | undefined> }
  ): ChildProcess
  export function spawn(command: string, args: string[], options?: { windowsHide?: boolean }): ChildProcess
  export function execFile(
    file: string,
    args: string[],
    options: { timeout?: number; windowsHide?: boolean; maxBuffer?: number },
    done: (error: Error | null, stdout: unknown) => void
  ): ChildProcess
}

declare const process: { platform: string; execPath: string; env: Record<string, string | undefined> }
