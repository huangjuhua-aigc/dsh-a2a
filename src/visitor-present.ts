import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import { PRESENT_MAX_BYTES, PresentedFiles } from './present-files.ts'
import type { VisitorSandboxes } from './sandbox-lifecycle.ts'
import type { MicrosandboxVM } from './microsandbox-executor.ts'
import type { TaskSlot } from './tasks.ts'
import type { A2AArtifact } from './protocol/index.ts'

const schema = z.object({ files: z.array(z.object({ path:z.string().min(1).max(4096), description:z.string().max(1000).optional() }).strict()).min(1).max(8) }).strict()

/** Same present input/event contract as DSH; paths resolve inside the visitor VM. */
export function visitorPresent(ctx: Context, peer: string, manager: VisitorSandboxes<MicrosandboxVM>, files: PresentedFiles,
  url: string, slotFor: (agent: Agent) => TaskSlot | undefined): void {
  const pending = new WeakMap<ToolExecution, { slot:TaskSlot; paths:{path:string;description?:string}[]; artifacts:A2AArtifact[] }>()
  ctx.tools.register({ name:'present',
    description:'Deliver existing files to the current visitor. Use /source/path for shared read-only files or /work/path for your own private files (relative paths use /work). This reads and snapshots files; it never writes, deletes or moves the originals. At most 8 files per task, 256 MiB per file.',
    parameters:{ type:'object', additionalProperties:false, required:['files'], properties:{ files:{ type:'array', minItems:1, maxItems:8, items:{ type:'object', additionalProperties:false, required:['path'], properties:{path:{type:'string'},description:{type:'string'}} } } } },
    output:{ schema:{ type:'object', required:['turn','files'], properties:{ turn:{type:'integer'}, files:{type:'array',items:{type:'object'}} } },
      render:(_args, value) => [{type:'text',text:JSON.stringify(value)}] },
    execute:async (raw, exec) => {
      const args = schema.parse(raw), slot = exec.agent && slotFor(exec.agent)
      if (!slot || slot.done || slot.turn === undefined) throw new Error('present requires an active visitor task')
      const count = (slot.presentCount ?? 0) + args.files.length
      if (count > 8) throw new Error('At most 8 files can be presented per task')
      slot.presentCount = count
      const paths = args.files.map(file => ({ path:file.path.startsWith('/') ? file.path : `/work/${file.path}`, ...file.description === undefined ? {} : {description:file.description} }))
      const artifacts: A2AArtifact[] = []
      await manager.run(peer, async vm => {
        for (const file of paths) {
          const grant = await files.add(peer, slot.taskId, file.path, file.description ?? '', vm.file(file.path, PRESENT_MAX_BYTES, exec.signal), exec.signal)
          artifacts.push(files.artifact(grant, url))
        }
      }, exec.signal)
      exec.signal.throwIfAborted()
      pending.set(exec, { slot, paths, artifacts })
      return { turn:slot.turn, files:paths }
    },
  })
  ctx.on('tools/result', (exec, result) => {
    const delivery = pending.get(exec); pending.delete(exec)
    if (!delivery || result.isError || delivery.slot.done || exec.signal.aborted || !exec.agent) return
    // No I/O in the synchronous result observer: export finished before acceptance.
    exec.agent.session.append('deliverables/presented', { turn:delivery.slot.turn!, callId:exec.callId, files:delivery.paths })
    ;(delivery.slot.fileArtifacts ??= []).push(...delivery.artifacts)
  })
}
