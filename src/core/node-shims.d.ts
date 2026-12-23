// Minimal typings for the Node built-ins the worker uses (the plugin ships without @types/node).
declare module 'node:fs' {
  export type Dirent = { name: string; isDirectory(): boolean }
  export function existsSync(path: string): boolean
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[]
  export function statSync(path: string): { mtimeMs: number; size: number; isDirectory(): boolean }
  export function mkdirSync(path: string, options: { recursive: true; mode?: number }): void
  export function rmSync(path: string, options: { force: true; recursive?: true }): void
  export function writeFileSync(path: string, data: string | Uint8Array, options?: { mode: number }): void
  export function renameSync(from: string, to: string): void
  export function utimesSync(path: string, accessed: Date, modified: Date): void
  export function openSync(path: string, flags: 'r'): number
  export function fstatSync(file: number): { size: number }
  export function readSync(file: number, buffer: Uint8Array, offset: number, length: number, position: number): number
  export function closeSync(file: number): void
}

declare module 'node:vm' {
  export function runInNewContext(code: string, context: Record<string, string>, options: { timeout: number }): unknown
}

declare module 'node:zlib' {
  export function inflateRawSync(data: Uint8Array, options?: { maxOutputLength?: number }): Uint8Array
  export function deflateRawSync(data: Uint8Array): Uint8Array
}

declare module 'node:fs/promises' {
  export type FileHandle = {
    read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
    close(): Promise<void>
  }
  export function open(path: string, flags: 'r'): Promise<FileHandle>
}

declare module 'node:http' {
  export type IncomingMessage = AsyncIterable<Uint8Array> & { method?: string; headers: Record<string, string | undefined> }
  export type ServerResponse = {
    writeHead(status: number, headers?: Record<string, string>): ServerResponse
    write(chunk: string): boolean
    end(body?: string): void
    on(event: 'close', listener: () => void): void
    readonly headersSent: boolean
    readonly writableFinished: boolean
    readonly destroyed: boolean
  }
  export type Server = {
    listen(port: number, host: string, done: () => void): void
    address(): { port: number } | string | null
    on(event: 'error', listener: (error: Error) => void): void
    close(): void
    closeAllConnections(): void
    unref(): void
  }
  export function createServer(answer: (request: IncomingMessage, response: ServerResponse) => void): Server
  /** For the tests, which call the plugin as the agents' bridge does. */
  export type ClientResponse = {
    statusCode?: number
    setEncoding(encoding: 'utf8'): void
    on(event: 'data', listener: (chunk: string) => void): ClientResponse
    on(event: 'end', listener: () => void): ClientResponse
    on(event: 'error', listener: (error: Error) => void): ClientResponse
  }
  export function request(
    options: { host: string; port: number; method: string; path: string; headers: Record<string, string | number> },
    answered: (response: ClientResponse) => void
  ): { on(event: 'error', listener: (error: Error) => void): void; end(body: string): void }
}

declare module 'node:crypto' {
  export function createHash(algorithm: 'sha256'): { update(text: string): { digest(encoding: 'hex'): string } }
}

declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
  export function userInfo(): { shell: string | null }
}

declare module 'node:child_process' {
  type Stream = { on(event: 'data', listener: (chunk: unknown) => void): void; setEncoding(encoding: 'utf8'): void }
  export type ChildProcess = {
    pid?: number
    exitCode: number | null
    stdin: { write(text: string): void } | null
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
  export function spawn(
    command: string,
    args: string[],
    options?: { cwd?: string; windowsHide?: boolean; detached?: boolean; stdio?: ['ignore', 'pipe', 'ignore']; env?: Record<string, string | undefined> }
  ): ChildProcess
  export function execFile(
    file: string,
    args: string[],
    options: { timeout?: number; windowsHide?: boolean; maxBuffer?: number },
    done: (error: Error | null, stdout: unknown) => void
  ): ChildProcess
}

declare const process: { platform: string; execPath: string; env: Record<string, string | undefined> }

declare module 'node:net' {
  export type Socket = {
    write(data: string | Uint8Array): boolean
    setNoDelay(on: boolean): void
    destroy(): void
    on(event: 'connect' | 'close', listener: () => void): void
    on(event: 'data', listener: (chunk: Uint8Array) => void): void
    on(event: 'error', listener: (error: Error & { code?: string }) => void): void
  }
  export function connect(to: { host: string; port: number }): Socket
  export type Server = {
    listen(to: { host: string; port: number }, listening: () => void): void
    address(): { port: number } | string | null
    close(): void
    unref(): void
    once(event: 'error', listener: (error: Error) => void): void
    on(event: 'error', listener: (error: Error) => void): void
    off(event: 'error', listener: (error: Error) => void): void
  }
  export function createServer(onConnection: (socket: Socket) => void): Server
}
