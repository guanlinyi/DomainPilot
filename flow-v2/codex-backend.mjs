// Codex is an optional execution adapter. It reuses the user's existing CLI
// provider configuration and runs document generation in an isolated read-only directory.
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {lstat,mkdir,realpath} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {isAbsolute,join} from 'node:path'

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
function providerArguments(config,env){
 if(!config.local)return []
 const local=config.local
 const args=['--model',local.model,'-c','model_provider=domainpilot_gemma',
  '-c','model_providers.domainpilot_gemma.name=Gemma',
  '-c','model_providers.domainpilot_gemma.base_url='+local.baseURL,
  '-c','model_providers.domainpilot_gemma.wire_api=responses']
 if(local.apiKey){
  env.DP_CODEX_GEMMA_KEY=local.apiKey
  args.push('-c','model_providers.domainpilot_gemma.env_key=DP_CODEX_GEMMA_KEY')
 }
 return args
}
async function windowsCodexPath(env,signal){
 const {stdout}=await execute('where.exe',['codex'],{env,signal,windowsHide:true,timeout:5000}).catch(()=>{
  signal?.throwIfAborted()
  throw Error('找不到 Codex CLI。请核对 PATH 或在模型设置中填写 Codex 路径。')
 })
 const command=stdout.split(/\r?\n/).map(line=>line.trim()).find(line=>/\.(?:exe|cmd)$/i.test(line))
 if(!command)throw Error('找不到 Codex CLI 的 Windows 启动入口。')
 return command
}
export async function codexHealth(config){
 try{
  const env=environment(config)
  if(process.platform==='win32'&&executable(config)==='codex')await windowsCodexPath(env)
  else await execute(executable(config),['--version'],{env,windowsHide:true,timeout:5000})
  return true
 }catch{return false}
}

export async function prepareCodexTerminal({source,signal}){
 if(typeof source!=='string'||!isAbsolute(source))throw Error('请输入源代码目录的绝对路径。')
 const sourcePath=await realpath(source).catch(()=>{throw Error('找不到或无法读取此源代码目录。')})
 if(!(await lstat(sourcePath)).isDirectory())throw Error('请选择源代码目录。')
 signal?.throwIfAborted()
 return {source:sourcePath,directory:sourcePath}
}

export async function codexTerminalCommand(config,signal){
 const env=environment(config)
 let command=executable(config)
 const editingRules='新建文件直接在指定位置创建。修改已有文件时先在同一目录复制为原文件名_年月日时分秒毫秒.扩展名，只修改副本。整体修改文件夹时先在同级复制为原目录名_年月日时分秒毫秒，只修改副本。时间用数字，名称冲突时换用新时间。用户测试通过并明确同意后才能并入。删除、移动、重命名或覆盖原件前须征得用户同意。'
 const args=['-c','developer_instructions='+editingRules,'--sandbox','workspace-write','--ask-for-approval','on-request',...providerArguments(config,env)]
 if(process.platform!=='win32')return {command,args,env}
 if(command==='codex')command=await windowsCodexPath(env,signal)
 if(/\.cmd$/i.test(command)){
  // The standard npm shim is a cmd script. No user text is passed to the command line.
  return {command:env.ComSpec||'cmd.exe',args:'/d /s /c "codex.cmd '+args.join(' ')+'"',env}
 }
 return {command,args,env}
}

export async function generateCodex(config,messages,limit,signal,write=()=>{}){
 signal?.throwIfAborted()
 await mkdir(root,{recursive:true})
 const cwd=join(root,randomUUID())
 await mkdir(cwd)
 const prompt='You are an embedded model adapter for DomainPilot. Use only the supplied messages. Do not inspect the filesystem, run commands, or modify files. Return the requested final content. Keep to the requested output shape.\n'+JSON.stringify(messages)
 if(prompt.length>480000)throw Error('Codex 输入超过本次限制')
 const env=environment(config)
 const args=['exec','--json','--sandbox','read-only','--skip-git-repo-check','--ephemeral','-c','approval_policy="never"',
  ...providerArguments(config,env),'-']
 const child=spawn(executable(config),args,{cwd,env,stdio:['pipe','pipe','ignore'],windowsHide:true})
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

