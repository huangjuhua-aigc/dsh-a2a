import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer } from 'node:http'
import { mkdtemp, realpath, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PresentedFiles } from '../src/present-files.ts'
import { removeOwned } from '../src/sandbox-files.ts'

describe('immutable file delivery grants', () => {
  let root:string, store:PresentedFiles, url:string
  const bytes = Buffer.from('public image bytes\0中文'), signal = new AbortController().signal
  const stream = async function* () { yield bytes }
  const server = createServer((req,res) => { void store.serve(req.headers.authorization ?? '', req.url!.slice(1), req,res).catch(()=>{res.writeHead(503);res.end()}) })
  beforeAll(async () => { root = await realpath(await mkdtemp(join(tmpdir(),'a2a-files-'))); store=await PresentedFiles.create(root)
    await new Promise<void>(r=>server.listen(0,'127.0.0.1',r)); url=`http://127.0.0.1:${(server.address() as {port:number}).port}` })
  afterAll(async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await removeOwned(await realpath(tmpdir()),root)})
  it('deduplicates bytes while granting two visitors separate IDs; checks every download', async()=>{
    const a=await store.add('alice','task-a','/source/image.png','public',stream(),signal)
    const b=await store.add('bob','task-b','/source/image.png','public',stream(),signal)
    expect(a.id).not.toBe(b.id);expect(a.sha256).toBe(b.sha256)
    expect((await readdir(root)).filter(x=>x.endsWith('.blob'))).toHaveLength(1)
    expect((await fetch(`${url}/${a.id}`,{headers:{authorization:'bob'}})).status).toBe(404)
    expect((await fetch(`${url}/${a.id}`,{headers:{authorization:'alice'}})).status).toBe(200)
    expect(Buffer.from(await (await fetch(`${url}/${a.id}`,{headers:{authorization:'alice'}})).arrayBuffer())).toEqual(bytes)
    store=await PresentedFiles.create(root)
    const head=await fetch(`${url}/${a.id}`,{method:'HEAD',headers:{authorization:'alice'}})
    expect(head.status).toBe(200);expect(head.headers.get('content-length')).toBe(String(bytes.length));expect(await head.text()).toBe('')
    const partial=await fetch(`${url}/${a.id}`,{headers:{authorization:'alice',range:'bytes=3-8'}})
    expect(partial.status).toBe(206);expect(partial.headers.get('content-range')).toBe(`bytes 3-8/${bytes.length}`)
    expect(Buffer.from(await partial.arrayBuffer())).toEqual(bytes.subarray(3,9))
    expect((await fetch(`${url}/${a.id}`,{headers:{authorization:'alice',range:'bytes=999-'}})).status).toBe(416)
    expect((await fetch(`${url}/${a.id}`,{headers:{authorization:'alice',range:'bytes=0-1','if-range':'"changed"'}})).status).toBe(200)
    expect((await fetch(`${url}/${a.id}`,{method:'DELETE',headers:{authorization:'alice'}})).status).toBe(405)
    expect(await readFile(join(root,`${a.sha256}.blob`))).toEqual(bytes)
  })
  it('failed exports publish no grant or partial object', async()=>{
    const before=await readdir(root)
    const bad=async function*(){yield Buffer.from('partial');throw new Error('changed')}
    await expect(store.add('alice','bad','/work/result.txt','',bad(),signal)).rejects.toThrow('changed')
    expect(await readdir(root)).toEqual(before)
    const abort=new AbortController();abort.abort()
    await expect(store.add('alice','bad','/work/result.txt','',stream(),abort.signal)).rejects.toThrow()
  })
})
