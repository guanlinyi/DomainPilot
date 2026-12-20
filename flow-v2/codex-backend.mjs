// Codex is an optional execution adapter. It reuses the user's existing CLI
// provider configuration and runs document generation in an isolated read-only directory.
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdir} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'

const root=fileURLToPath(new URL('./codex-runs/',import.meta.url))
const execute=promisify(execFile)
export function parseCodexEvent(line,state){
 const event=JSON.parse(line)
 if(event.type==='item.completed'&&event.item?.type==='agent_message'&&typeof event.item.text==='string')state.answer=event.item.text
 if(event.type.startsWith('item.')&&['command_execution','file_change','mcp_tool_call','web_search','dynamic_tool_call'].includes(event.item?.type))state.toolUsed=true
 if(event.type==='turn.completed')state.completed=true
 if(event.type==='turn.failed'||event.type==='error')state.failed=true
 return event
}
function executable(config){return config.codexExecutable||'codex'}
function environment(config){return {...process.env,...(config.codexHome?{CODEX_HOME:config.codexHome}:{})}}
export async function codexHealth(config){
 try{
  await execute(executable(config),['--version'],{env:environment(config),windowsHide:true,timeout:5000})
  return true
 }catch{return false}
}
export async function generateCodex(config,messages,limit,signal,write=()=>{}){
 signal?.throwIfAborted()
 await mkdir(root,{recursive:true})
 const cwd=join(root,randomUUID())
 await mkdir(cwd)
 const prompt='You are an embedded model adapter for DomainPilot. Use only the supplied messages. Do not inspect the filesystem, run commands, or modify files. Return the requested final content. Keep to the requested output shape.\n'+JSON.stringify(messages)
 if(prompt.length>480000)throw Error('Codex 输入超过本次限制')
 const args=['exec','--json','--sandbox','read-only','--skip-git-repo-check','--ephemeral','-c','approval_policy="never"','-']
 const child=spawn(executable(config),args,{cwd,env:environment(config),stdio:['pipe','pipe','ignore'],windowsHide:true})
 const state={answer:'',completed:false,failed:false,toolUsed:false}
 let pending='',failure
 child.stdout.setEncoding('utf8')
 child.stdout.on('data',chunk=>{
  pending+=chunk
  if(pending.length>4000000){failure=Error('Codex 事件超过限制');child.kill();return}
  let end
  while((end=pending.indexOf('\n'))>=0){
   const line=pending.slice(0,end).trim();pending=pending.slice(end+1)
   if(!line)continue
      try{parseCodexEvent(line,state)}catch{failure=Error('Codex 返回了无效的 JSONL 事件');child.kill();return}
      if(state.toolUsed){failure=Error('当前工程评价阶段只允许读取已提供的数据，Codex 发起了额外工具调用。');child.kill();return}
  }
 })
 const abort=()=>child.kill()
 signal?.addEventListener('abort',abort,{once:true})
 const timeout=setTimeout(()=>{failure=Error('Codex 执行超时');child.kill()},180000)
 child.stdin.on('error',()=>{})
 try{
  const result=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)})
  child.stdin.end(prompt)
  const code=await result
  signal?.throwIfAborted()
  if(failure)throw failure
  if(pending.trim())parseCodexEvent(pending.trim(),state)
  if(state.toolUsed)throw Error('Codex 发起了本阶段未授权的工具调用。')
  if(code!==0||state.failed||!state.completed||!state.answer.trim())throw Error('Codex 未成功完成本轮。请核对公司配置、CLI 版本和 API。')
  if(state.answer.length>Math.max(16000,limit*16))throw Error('Codex 输出超过本次工程限制')
  write(state.answer)
  return state.answer.trim()
 }catch(error){
  if(error.code==='ENOENT')throw Error('找不到 Codex CLI，请在模型设置中填写已安装的可执行程序路径。')
  throw error
 }finally{clearTimeout(timeout);signal?.removeEventListener('abort',abort)}
}

