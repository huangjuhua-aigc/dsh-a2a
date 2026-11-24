import { it, expect } from 'vitest'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, realpath, writeFile, readdir } from 'node:fs/promises'
import { randomUUID, createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { ToolCallId, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { compose } from '../example/compose.ts'
import { removeOwned } from '../src/sandbox-files.ts'
import { prepareMicrosandbox, loadMicrosandbox } from '../src/microsandbox-runtime.ts'

it.skipIf(process.env['A2A_MICROSANDBOX_TEST'] !== '1' || !process.env['A2A_RELAY_SOURCE'] || !process.env['A2A_CONNECTOR_SOURCE'])('present: real DSH + VM + Relay + Connector + calling skill with binary data and ownership enforcement', async()=>{
  const require=createRequire(import.meta.url)
  const {createRelay}=require(join(process.env['A2A_RELAY_SOURCE']!,'src/server.mjs'))
  const {Connector}=require(join(process.env['A2A_CONNECTOR_SOURCE']!,'src/connector.mjs'))
  const root=await realpath(await mkdtemp(join(tmpdir(),'a2a-present-e2e-'))), publicRoot=join(root,'public'), privateRoot=join(root,'private')
  await mkdir(publicRoot);await mkdir(join(privateRoot,'alice'),{recursive:true});await mkdir(join(privateRoot,'bob'),{recursive:true})
  const binary=Buffer.alloc(1300007); for(let i=0;i<binary.length;i++)binary[i]=i%251
  await writeFile(join(publicRoot,'image.png'),binary);await writeFile(join(publicRoot,'video.mp4'),binary)
  await writeFile(join(privateRoot,'alice','report.txt'),'ALICE_PRIVATE');await writeFile(join(privateRoot,'bob','secret.txt'),'BOB_PRIVATE')
  const runtime=await prepareMicrosandbox({directory:process.env['A2A_MSB_TEST_RUNTIME'] || join(root,'runtime')})
  const oldHome=process.env['A2A_SANDBOX_HOME'];process.env['A2A_SANDBOX_HOME']=runtime.directory
  process.env['A2A_PRESENT_ALICE']='present-test-alice';process.env['A2A_PRESENT_BOB']='present-test-bob'
  const reserved=createServer();await new Promise<void>(r=>reserved.listen(0,'127.0.0.1',r));const port=(reserved.address() as {port:number}).port;await new Promise<void>(r=>reserved.close(()=>r()))
  const origin=`http://127.0.0.1:${port}`, relay=createRelay({origin,allowHttp:true,requestsPerMinute:1000})
  await new Promise<void>(r=>relay.server.listen(port,'127.0.0.1',r))
  const options={ forceStub:true,workspaceRoot:publicRoot,peers:{alice:'A2A_PRESENT_ALICE',bob:'A2A_PRESENT_BOB'},overrides:{
    isolation:{workspaceRoot:publicRoot,privateRoot,workspaceMode:'per-peer' as const,peerWorkspaces:{},execution:'microsandbox' as const},
    publicUrl:`${origin}/r/13800000991/a2a`,storage:{directory:join(root,'backend'),retentionMs:86400000,maxContexts:32,maxContextBytes:4000000},
  }}
  let app:Awaited<ReturnType<typeof compose>>|undefined, connector:any, status:any={}
  try{
    app=await compose(options)
    let calls=0
    app.adapter.stream=async function* ():AsyncIterable<StreamChunk>{
      if(++calls===1){
        const id=ToolCallId('present-binary'), args=JSON.stringify({files:[{path:'/source/image.png',description:'public image'},{path:'/source/video.mp4'},{path:'report.txt'}]})
        yield {type:'block-start',index:0,blockType:'tool-call'};yield {type:'tool-call-delta',index:0,id,name:'present',argumentsDelta:args}
        yield {type:'block-end',index:0,block:{type:'tool-call',id,name:'present',arguments:args}};yield {type:'finish',reason:{kind:'tool-calls'}}
      }else{yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text:'Files ready'};yield {type:'block-end',index:0,block:{type:'text',text:'Files ready'}};yield {type:'finish',reason:{kind:'stop'}}}
    }
    const state={registrations:{},desiredEnabled:true,revision:1,operationId:randomUUID()}
    connector=new Connector({config:{relayOrigin:origin,allowHttp:true,localRpcUrl:app.rpcUrl,localCardUrl:app.cardUrl,displayName:'present test',contactId:'13800000991'},state,save:async()=>{},onStatus:(s:any)=>status=s})
    void connector.start();await expect.poll(()=>status.state,{timeout:10000}).toBe('online')
    const pub=status.publicRpcUrl
    const response=await fetch(pub,{method:'POST',headers:{authorization:'Bearer present-test-alice','content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'SendMessage',params:{message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'Please present the image, video and my report'}]}}})})
    const task=(await response.json() as any).result.task
    expect(task.status.state).toBe('TASK_STATE_COMPLETED')
    const files=task.artifacts.filter((a:any)=>a.parts[0].url)
    expect(files).toHaveLength(3);expect(calls).toBe(2)
    expect(files[0].parts[0].url).toBe(`${pub}/files/${files[0].artifactId}`)
    // An old Connector cannot accidentally receive a new route and lose its chat tunnel.
    for(const session of relay.sessions.values())session.files=false
    expect((await fetch(`${pub}/files/${files[0].artifactId}`)).status).toBe(501)
    expect((await fetch(status.publicCardUrl)).status).toBe(200)
    for(const session of relay.sessions.values())session.files=true
    const client=join(root,'client'),cli=(args:string[])=>promisify(execFile)(process.execPath,[join(process.env['A2A_CONNECTOR_SOURCE']!,'../a2a-skill/bin/a2a.mjs'),...args],{env:{...process.env,A2A_HOME:client},windowsHide:true,timeout:20000})
    await cli(['add','test',pub,'A2A_PRESENT_ALICE'])
    for(const [index,file] of files.entries()){
      const url=`${pub}/files/${file.artifactId}`
      expect((await fetch(url)).status).toBe(401)
      expect((await fetch(url,{headers:{authorization:'Bearer present-test-bob'}})).status).toBe(404)
      const destination=join(root,`download-${index}`)
      await cli(['download','test',file.artifactId,destination])
      expect(await readFile(destination)).toEqual(index===2?Buffer.from('ALICE_PRIVATE'):binary)
      await expect(cli(['download','test',file.artifactId,destination])).rejects.toThrow()
    }
    expect(calls).toBe(2) // Downloading, including retries, never re-runs a chat task.
    expect(createHash('sha256').update(await readFile(join(publicRoot,'image.png'))).digest('hex')).toBe(files[0].parts[0].metadata.sha256)
    // Same public bytes were presented twice, but retained only once.
    expect((await readdir(join(root,'backend/files'))).filter(n=>n.endsWith('.blob'))).toHaveLength(2)
    // File IDs and downloads survive the VM/controller process lifetime.
    connector.stop();await app.stop();app=await compose(options)
    const after=await fetch(`${app.rpcUrl}/files/${files[2].artifactId}`,{headers:{authorization:'Bearer present-test-alice'}})
    expect(after.status).toBe(200);expect(await after.text()).toBe('ALICE_PRIVATE')
  }finally{
    connector?.stop();await app?.stop();await relay.close()
    const sdk=await loadMicrosandbox(runtime)
    for(const peer of ['alice','bob']){
      const record=await readFile(join(privateRoot,'.microsandbox',peer,'record.json'),'utf8').catch(()=>undefined)
      if(record)await(await sdk.Sandbox.get(JSON.parse(record).name)).destroy({force:true})
    }
    if(oldHome===undefined)delete process.env['A2A_SANDBOX_HOME'];else process.env['A2A_SANDBOX_HOME']=oldHome
    delete process.env['A2A_PRESENT_ALICE'];delete process.env['A2A_PRESENT_BOB']
    await removeOwned(await realpath(tmpdir()),root)
  }
},120000)
