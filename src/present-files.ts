import { randomUUID, createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readFile, readdir, rename, rm, lstat, realpath } from 'node:fs/promises'
import { join, extname } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { atomicJson } from './sandbox-files.ts'
import type { A2AArtifact } from './protocol/index.ts'

export const PRESENT_MAX_BYTES = 256 * 1024 * 1024
const MAX_STORAGE = 2 * 1024 * 1024 * 1024, RETENTION = 7 * 86400_000
const ID = /^[a-f0-9-]{36}$/
type Grant = { id: string; peer: string; task: string; filename: string; description: string; sha256: string; size: number; expires: number }
const MIME: Record<string, string> = { '.txt':'text/plain', '.md':'text/markdown', '.json':'application/json', '.pdf':'application/pdf', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.gif':'image/gif', '.mp4':'video/mp4', '.webm':'video/webm', '.mp3':'audio/mpeg', '.wav':'audio/wav', '.zip':'application/zip', '.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }

/** Immutable content is deduplicated; per-task grants, never content hashes, authorize downloads. */
export class PresentedFiles {
  private serial: Promise<unknown> = Promise.resolve()
  private constructor(readonly directory: string) {}
  static async create(directory: string): Promise<PresentedFiles> {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    if ((await lstat(directory)).isSymbolicLink()) throw new Error('File delivery storage must not be redirected')
    const store = new PresentedFiles(await realpath(directory))
    await store.prune()
    return store
  }
  async add(peer: string, task: string, path: string, description: string, bytes: AsyncIterable<Uint8Array>, signal: AbortSignal): Promise<Grant> {
    const operation = this.serial.then(async () => {
      signal.throwIfAborted()
      const { bytes: used, grants } = await this.prune()
      if (grants >= 1024) throw new Error('Too many retained file deliveries')
      const id = randomUUID(), temporary = join(this.directory, `${id}.tmp`)
      const output = await open(temporary, 'wx', 0o600), digest = createHash('sha256')
      let size = 0
      try {
        for await (const chunk of bytes) {
          signal.throwIfAborted(); size += chunk.length
          if (size > PRESENT_MAX_BYTES || used + size > MAX_STORAGE) throw new Error('File delivery storage limit reached')
          digest.update(chunk); await output.writeFile(chunk)
        }
        signal.throwIfAborted()
        await output.close()
        const sha256 = digest.digest('hex'), object = join(this.directory, `${sha256}.blob`)
        const existing = await lstat(object).catch(error => { if (error.code === 'ENOENT') return undefined; throw error })
        if (existing) {
          if (!existing.isFile() || existing.nlink !== 1 || existing.size !== size) throw new Error('Stored file integrity mismatch')
          await rm(temporary)
        } else await rename(temporary, object)
        const grant: Grant = { id, peer, task, filename: path.split('/').at(-1)!, description, sha256, size, expires: Date.now() + RETENTION }
        await atomicJson(join(this.directory, `${id}.json`), grant)
        return grant
      } finally { await output.close().catch(() => {}); await rm(temporary, { force: true }) }
    })
    this.serial = operation.catch(() => {})
    return operation
  }
  artifact(grant: Grant, basePath: string): A2AArtifact {
    return { artifactId: grant.id, name: grant.filename, description: grant.description,
      parts: [{ url: `${basePath.replace(/\/$/, '')}/files/${grant.id}`, filename: grant.filename,
        mediaType: MIME[extname(grant.filename).toLowerCase()] ?? 'application/octet-stream',
        metadata: { sha256: grant.sha256, size: grant.size, expiresAt: new Date(grant.expires).toISOString() } }] }
  }
  private async prune(): Promise<{ bytes:number; grants:number }> {
    const names = await readdir(this.directory), used = new Set<string>()
    let grants = 0, size = 0
    for (const name of names.filter(n => ID.test(n.slice(0, -5)) && n.endsWith('.json'))) {
      const grant = JSON.parse(await readFile(join(this.directory, name), 'utf8')) as Grant
      if (grant.expires <= Date.now()) await rm(join(this.directory, name))
      else { grants++; used.add(`${grant.sha256}.blob`) }
    }
    for (const name of names.filter(n => /^[a-f0-9]{64}\.blob$/.test(n))) {
      if (!used.has(name)) await rm(join(this.directory, name))
      else size += (await lstat(join(this.directory, name))).size
    }
    return { bytes:size, grants }
  }
  async serve(peer: string, id: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const fail = (status: number) => { res.writeHead(status, { 'cache-control':'no-store' }); res.end() }
    if (!['GET','HEAD'].includes(req.method ?? '')) { fail(405); return }
    if (!ID.test(id)) { fail(404); return }
    let grant: Grant
    try { grant = JSON.parse(await readFile(join(this.directory, `${id}.json`), 'utf8')) as Grant }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') { fail(404); return }; throw error }
    if (grant.peer !== peer || grant.expires <= Date.now() || !/^[a-f0-9]{64}$/.test(grant.sha256)) { fail(404); return }
    const file = await open(join(this.directory, `${grant.sha256}.blob`), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.nlink !== 1 || stat.size !== grant.size) { fail(404); return }
      const etag = `"${grant.sha256}"`
      let start = 0, end = grant.size - 1, status = 200
      if (req.method === 'GET' && req.headers.range && (!req.headers['if-range'] || req.headers['if-range'] === etag)) {
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
        if (range && (range[1] || range[2])) {
          start = range[1] ? Number(range[1]) : Math.max(0, grant.size - Number(range[2]))
          end = range[1] && range[2] ? Math.min(Number(range[2]), end) : end
        } else start = grant.size
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= grant.size) {
          res.setHeader('content-range', `bytes */${grant.size}`); fail(416); return
        }
        status = 206
      }
      res.writeHead(status, { 'content-type':MIME[extname(grant.filename).toLowerCase()] ?? 'application/octet-stream',
        'content-disposition':`attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(grant.filename).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`)}`,
        'content-length':Math.max(0, end - start + 1), etag, 'accept-ranges':'bytes', 'cache-control':'private, no-store',
        'x-content-type-options':'nosniff', 'content-security-policy':"default-src 'none'; sandbox",
        ...status === 206 ? { 'content-range':`bytes ${start}-${end}/${grant.size}` } : {} })
      if (req.method === 'HEAD' || grant.size === 0) { res.end(); return }
      await pipeline(file.createReadStream({ start, end, autoClose:false }), res)
    } finally { await file.close() }
  }
}
