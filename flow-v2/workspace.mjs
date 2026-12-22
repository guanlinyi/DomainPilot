import {createHash,randomUUID} from 'node:crypto'
import {mkdir,readFile,readdir,writeFile,lstat,realpath} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join,resolve,parse} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {verify} from '../agent/verify.mjs'
import {validateSpec,verifyHeadlight} from '../headlight/controller.mjs'
import {headlightFiles} from '../headlight/firmware.mjs'
import {generateFirmware} from '../firmware/generate.mjs'

const root=fileURLToPath(new URL('./',import.meta.url))
const compiler=fileURLToPath(new URL('../toolchain/zig-x86_64-windows-0.14.1/zig.exe',import.meta.url))
const execute=promisify(execFile)
const valid=id=>typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
const hash=data=>createHash('sha256').update(data).digest('hex')
const json=value=>JSON.stringify(value,null,2)+'\n'
const write=(dir,name,value)=>writeFile(join(dir,name),value,{flag:'wx'})
const cFiles=['lamp.c','lamp.h','test_lamp.c']
const names=['controller.js',...cFiles,'requirements.md','parameters.json','tests.json']
const extra=['request.md','analysis.md','acceptance.md','architecture.md','verification.md','delivery.md']
const allNames=[...names,...extra]
const stages=['request.md','analysis.md','acceptance.md','architecture.md','verification.md','requirements.md']
const draftNames=['analysis.md','acceptance.md','architecture.md','verification.md']
export async function selectRoot(path){
  if(typeof path!=='string'||!path.trim()||path.length>190||!/^([a-z]:[\\/]|\/(?!\/))/i.test(path)||/[<>|"*?\x00-\x1f:]/.test(path.replace(/^[a-z]:/i,''))||path.split(/[\\/]/).includes('..'))throw Error('请选择本机的绝对目录路径，不能包含上级路径或特殊字符。')
  const target=resolve(path)
  if(target===parse(target).root)throw Error('请选择具体的项目目录。')
  const parent=await realpath(target)
  if(!(await lstat(parent)).isDirectory())throw Error('请选择已存在的文件夹。')
  return directory(join(parent,'DomainPilot'))
}
async function directory(path){
  try{await mkdir(path)}catch(e){if(e.code!=='EEXIST')throw e}
  if(!(await lstat(path)).isDirectory())throw Error('工作区路径无效')
  return path
}
async function listDirectory(path){
  try{
    if(!(await lstat(path)).isDirectory())throw Error('工作区路径无效')
    return await readdir(path)
  }catch(e){if(e.code==='ENOENT')return [];throw e}
}
async function read(dir,name){
  const path=join(dir,name)
  const stat=await lstat(path)
  if(!stat.isFile()||stat.nlink!==1||stat.size>4194304)throw Error('工作区文件无效')
  return readFile(path,'utf8')
}

const documentText=(text,docs)=>['# 需求',text,...docs.map(d=>'## '+d.title+'\n\n'+d.body)].join('\n\n')+'\n'
const validDocs=docs=>Array.isArray(docs)&&docs.every(d=>typeof d?.title==='string'&&typeof d.body==='string')
function documents(text,docs){
  const files={
    'requirements.md':documentText(text,docs),
    'request.md':'# 原始需求\n\n'+text+'\n'
  }
  for(const [name,parts] of [['analysis.md',[2,11]],['acceptance.md',[1]],['architecture.md',[3,4]],['verification.md',[6]],['delivery.md',[7,8,9,10]]]){
    files[name]=parts.map(i=>docs[i]).filter(Boolean).map(d=>'# '+d.title+'\n\n'+d.body).join('\n\n')+'\n'
  }
  return files
}
function materialize({project,text,source,delay,spec,docs=[],previous=null}){
  if(!['reverse','headlight'].includes(project)||typeof text!=='string'||!text.trim()||
    typeof source!=='string'||source.length>9000||!validDocs(docs)||
    (previous!==null&&!valid(previous)))throw Error('版本输入格式无效')
  const reverse=project==='reverse'
  if(reverse&&(!Number.isInteger(delay)||delay<0||delay>5000))throw Error('延迟需为 0 至 5000 毫秒')
  const params=reverse?{delay}:{spec:validateSpec(spec)}
  const result=reverse?verify(source,delay):verifyHeadlight(source,params.spec)
  if(!result.passed)throw Error(result.error||'控制逻辑复测失败')
  const {files,success}=reverse?
    {files:generateFirmware(source,delay),success:'PASS: 6 scenarios (delay '+delay+' ms)'}:
    headlightFiles(source,params.spec)
  files['controller.js']=source
  Object.assign(files,documents(text,docs))
  files['parameters.json']=json(params)
  files['tests.json']=json(result.tests)
  return {meta:{project,text,docs,previous,...params},files,success}
}

export function workspace(testMode=false,chosen){
  const base=chosen||join(root,testMode?'test-workspaces':'workspaces')
  const sessions=new Map()
  let starting=false
  function release(id){
    const session=sessions.get(id)
    if(!session)return
    clearTimeout(session.timer)
    sessions.delete(id)
  }
  async function finish(id,keepOpen=false){
    const session=sessions.get(id)
    if(!session)return {closing:false,message:'编辑会话已结束'}
    session.finishing??=(async()=>{
      await session.pending?.catch(()=>{})
      return session.editor.finish(keepOpen)
    })().finally(()=>release(id))
    return session.finishing
  }
  async function edit(session,operation){
    if(session.finishing)throw Error('VS Code 会话正在结束。')
    if(session.pending)throw Error('编辑会话正在写入。')
    const pending=operation()
    session.pending=pending
    try{return await pending}
    finally{session.pending=null}
  }
  async function begin({text,docs,staged=false,returnMarker},signal){
    if(starting||sessions.size)throw Error('上一编辑会话尚未结束。')
    if(typeof text!=='string'||!text.trim()||(staged!==true&&(!validDocs(docs)||!docs.length)))throw Error('文档为空或格式不符')
    if(returnMarker!==undefined&&(typeof returnMarker!=='string'||!/^[a-f0-9]{32}$/.test(returnMarker)))throw Error('返回标记格式无效')
    signal?.throwIfAborted()
    starting=true
    try{
      const id=randomUUID()
      const dir=join(await directory(base),id)
      await mkdir(dir)
      const {openEditor}=await import('./editor.mjs')
      const editor=await openEditor(dir,signal,returnMarker)
      const timer=setTimeout(()=>finish(id).catch(()=>{}),600000)
      const session={editor,timer,text,staged:staged===true,files:new Map(),drafts:new Map(),pending:null,finishing:null}
      sessions.set(id,session)
      editor.exited.then(()=>release(id))
      try{
        signal?.throwIfAborted()
        if(session.staged)return {id,directory:dir,activationRequested:editor.activationRequested,raisedWithoutFocus:editor.raisedWithoutFocus,activationMethod:editor.activationMethod}
        const body=documentText(text,docs)
        await edit(session,()=>writeSession(session,dir,'requirements.md',body))
        signal?.throwIfAborted()
        return {id,directory:dir,bytes:Buffer.byteLength(body),activationRequested:editor.activationRequested,raisedWithoutFocus:editor.raisedWithoutFocus,activationMethod:editor.activationMethod}
      }catch(e){await finish(id).catch(()=>{});throw e}
    }finally{starting=false}
  }
  async function verifySession(dir,name,expected){
    const content=await read(dir,name)
    if(content!==expected)throw Error('VS Code 文件复核不一致 '+name)
    return content
  }
  async function writeSession(session,dir,name,body){
    if(session.files.has(name)){
      if(session.files.get(name)!==body)throw Error('已保存的文件内容发生变化 '+name)
    }else{
      const prefix=session.drafts.get(name)
      if(prefix!==undefined&&!body.startsWith(prefix))throw Error('最终文档与已显示内容不一致 '+name)
      await session.editor.write(name,body)
    }
    const content=await verifySession(dir,name,body)
    session.files.set(name,content)
    session.drafts.delete(name)
    return content
  }
  function stagedSession(id,file,allowed){
    const session=sessions.get(id)
    if(!session?.staged)throw Error('分阶段编辑会话已失效，需重新运行。')
    if(!allowed.includes(file))throw Error('当前阶段不允许写入此文件。')
    return session
  }
  async function stage({id,file,docs=[],text}){
    const session=stagedSession(id,file,stages)
    if((text!==undefined&&text!==session.text)||!validDocs(docs))throw Error('分阶段文档输入格式不符')
    const body=documents(session.text,docs)[file]
    return edit(session,async()=>{
      const content=await writeSession(session,join(base,id),file,body)
      return {file,bytes:Buffer.byteLength(content),content}
    })
  }
  async function draft({id,file,content}){
    const session=stagedSession(id,file,draftNames)
    if(typeof content!=='string'||!content||session.files.has(file)||!content.startsWith(session.drafts.get(file)||''))throw Error('草稿正文与已显示内容不一致')
    return edit(session,async()=>{
      await session.editor.draft(file,content)
      session.drafts.set(file,content)
      return {ok:true}
    })
  }
  async function metadata(id){
    if(!valid(id))throw Error('版本号无效')
    const dir=join(base,id)
    if(!(await lstat(base)).isDirectory()||!(await lstat(dir)).isDirectory())throw Error('版本目录无效')
    const meta=JSON.parse(await read(dir,'manifest.json'))
    if(meta.id!==id)throw Error('版本记录不匹配')
    return meta
  }
  async function get(id){
    const meta=await metadata(id)
    const files={}
    for(const name of allNames){
      if(extra.includes(name)&&!Object.hasOwn(meta.hashes,name))continue
      files[name]=await read(join(base,id),name)
      if(hash(files[name])!==meta.hashes[name])throw Error('文件校验失败 '+name)
    }
    return {...meta,directory:join(base,id),files,source:files['controller.js'],tests:JSON.parse(files['tests.json'])}
  }
  async function save(input,signal){
    const {meta,files}=materialize(input)
    if(meta.previous&&(await get(meta.previous)).project!==meta.project)throw Error('前一版本属于其他项目')
    const session=sessions.get(input.editorId)
    if(input.editorId&&!session)throw Error('VS Code 会话已失效，需重新运行。')
    const id=session?input.editorId:randomUUID()
    async function store(){
      signal?.throwIfAborted()
      const dir=join(await directory(base),id)
      if(!session)await mkdir(dir)
      if(session?.staged&&stages.some(name=>!session.files.has(name)))throw Error('分阶段文档尚未全部保存。')
      if(session){
        for(const [name,body] of session.files){
          if(files[name]!==body)throw Error('已保存的文件内容发生变化 '+name)
          await verifySession(dir,name,body)
        }
      }
      const hashes={}
      for(const name of allNames){
        signal?.throwIfAborted()
        if(session){
          if(!session.files.has(name))await writeSession(session,dir,name,files[name])
        }else await write(dir,name,files[name])
        hashes[name]=hash(files[name])
      }
      signal?.throwIfAborted()
      await write(dir,'manifest.json',json({...meta,id,createdAt:new Date().toISOString(),hashes}))
      return get(id)
    }
    return session?edit(session,store):store()
  }
  async function history({readOnly=false,signal}={}){
    const rows=[]
    const entries=readOnly?await listDirectory(base):await readdir(await directory(base))
    for(const id of entries){
      signal?.throwIfAborted()
      if(!valid(id))continue
      try{
        const {project,previous,text,createdAt}=await metadata(id)
        if(readOnly&&(!['reverse','headlight'].includes(project)||typeof createdAt!=='string'||!Number.isFinite(Date.parse(createdAt))))continue
        rows.push({id,project,previous,text,createdAt})
      }catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e}
    }
    return rows.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
  }
  async function buildHistory(versionId,limit,signal){
    if(versionId)await metadata(versionId)
    try{
      if(!(await lstat(base)).isDirectory())throw Error('工作区路径无效')
    }catch(e){if(e.code==='ENOENT')return [];throw e}
    const folder=join(base,'builds')
    const candidates=[]
    for(const build of await listDirectory(folder)){
      signal?.throwIfAborted()
      if(!valid(build))continue
      const dir=join(folder,build)
      try{
        if(!(await lstat(dir)).isDirectory())continue
        const stamp=await lstat(join(dir,'evidence.json'))
        if(stamp.isFile()&&stamp.nlink===1)candidates.push({dir,build,time:stamp.mtimeMs})
      }catch(e){if(e.code!=='ENOENT')throw e}
    }
    candidates.sort((a,b)=>b.time-a.time||a.build.localeCompare(b.build))
    const rows=[],registered=new Map()
    for(const {dir,build,time} of candidates){
      signal?.throwIfAborted()
      try{
        const record=JSON.parse(await read(dir,'evidence.json'))
        if(!valid(record?.id)||record.build!==build||
          (versionId&&versionId!==record.id)||!['passed','failed','unavailable'].includes(record.status))continue
        if(!registered.has(record.id))registered.set(record.id,await metadata(record.id))
        const meta=registered.get(record.id)
        if(!['reverse','headlight'].includes(meta.project)||
          !cFiles.every(name=>typeof meta.hashes?.[name]==='string'&&record.hashes?.[name]===meta.hashes[name]))continue
        const summarize=value=>typeof value==='string'?value.replaceAll(base,'[工作区]').replaceAll(compiler,'zig.exe').slice(0,1200):''
        rows.push({id:record.id,build,project:meta.project,status:record.status,createdAt:new Date(time).toISOString(),
          stdout:summarize(record.stdout),message:summarize(record.message),warnings:summarize(record.warnings)})
        if(rows.length>=limit)break
      }catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e}
    }
    return rows
  }
  async function compile(id,signal){
    const snapshot=await get(id)
    const {files,success}=materialize(snapshot)
    for(const name of Object.keys(snapshot.files))if(snapshot.files[name]!==files[name])throw Error('复验内容不符 '+name)
    const build=randomUUID()
    const cwd=join(await directory(join(base,'builds')),build)
    await mkdir(cwd)
    for(const name of cFiles)await write(cwd,name,files[name])
    // The generated C runtime includes helpers that some valid controllers do not call.
    const args=['cc','-std=c99','-Wall','-Wextra','-Werror','-Wno-error=unused-function','-pedantic','-O1','lamp.c','test_lamp.c','-o','test_lamp.exe']
    const out={id,build,status:'failed',command:'zig '+args.join(' ')+' && .\\test_lamp.exe',stdout:'',message:''}
    const env={SystemRoot:process.env.SystemRoot,TEMP:cwd,TMP:cwd,ZIG_GLOBAL_CACHE_DIR:await directory(join(base,'zig-cache')),ZIG_LOCAL_CACHE_DIR:join(cwd,'.cache')}
    const options={cwd,env,signal,windowsHide:true,maxBuffer:262144,timeout:180000}
    let stage='Zig 编译'
    try{
      const {stderr}=await execute(compiler,args,options)
      if(stderr.trim())out.warnings=stderr.trim().slice(0,2500)
      stage='运行主机测试'
      const result=await execute(join(cwd,'test_lamp.exe'),[],{...options,timeout:8000})
      out.stdout=result.stdout.trim()
      if(out.stdout!==success)throw Error('测试输出不符')
      out.status='passed'
    }catch(e){
      if(e.code==='ENOENT'&&e.path===compiler)out.status='unavailable'
      const details=[]
      if(typeof e.code==='number')details.push('退出码 '+e.code)
      else if(e.code)details.push('错误码 '+e.code)
      if(e.signal)details.push('信号 '+e.signal)
      const reason=e.stderr?.trim()||e.stdout?.trim()||
        (e.killed&&e.code==null&&!signal?.aborted?'进程超时或被终止。':e.message)
      out.message=(stage+(details.length?'（'+details.join('，')+'）':'')+'失败：'+reason).slice(0,2500)
    }
    await write(cwd,'evidence.json',json({...out,hashes:snapshot.hashes}))
    return out
  }
  async function open({id,file,line=1}){
    if(!allNames.includes(file))throw Error('只允许打开当前工程的已登记文件。')
    const session=sessions.get(id)
    const content=session?.files.has(file)?await verifySession(join(base,id),file,session.files.get(file)):(await get(id)).files[file]
    if(content===undefined||!Number.isInteger(line)||line<1||line>content.split('\n').length)throw Error('该版本没有此文件或行号。')
    const {openFile}=await import('./editor.mjs')
    return openFile(join(base,id,file),line)
  }
  const diagnosisNames=['controller.js','analysis.md','evidence.json']
  async function investigateCode(input,emit,signal){
    const {prepareDebug,debugTrace}=await import('./trace-debug.mjs')
    const {getTrace}=await import('./engine.mjs')
    const data=getTrace(input.trace)
    const {pointMs,branch,issue}=input
    if(!Number.isSafeInteger(pointMs)||pointMs<0||!['data','input','control','output'].includes(branch))throw Error('排查目标无效')
    if(input.returnMarker!==undefined&&(typeof input.returnMarker!=='string'||!/^[a-f0-9]{32}$/.test(input.returnMarker)))throw Error('返回标记无效')
    const plan=await prepareDebug(data,pointMs,branch,issue)
    if(typeof plan.source!=='string'||!plan.source.trim()||!Number.isSafeInteger(plan.line)||plan.line<1)throw Error('无法定位调试源码')
    const folder=await directory(join(await directory(base),'diagnoses'))
    const id=randomUUID(),dir=join(folder,id)
    await mkdir(dir)
    const source=plan.source.replace(/\r\n?/g,'\n')
    const artifact={id,directory:dir,file:'controller.js',line:plan.line,sourceName:plan.name}
    let editor
    const files={}
    async function save(name,content){
      signal?.throwIfAborted()
      if(editor)await editor.write(name,content)
      else await write(dir,name,content)
      if(await read(dir,name)!==content)throw Error('诊断文件读回异常 '+name)
      files[name]=hash(content)
    }
    try{
      emit({type:'debugProgress',stage:'source',message:'定位 '+plan.name+' 第 '+plan.line+' 行',artifact})
      if(input.editor===true){
        const {openEditor}=await import('./editor.mjs')
        editor=await openEditor(dir,signal,input.returnMarker)
        emit({type:'debugProgress',stage:'editor',message:editor.activationRequested?'VS Code 已启动并确认前台':'VS Code 已启动，前台状态未确认'})
      }
      await save('controller.js',source)
      if(editor){
        await editor.breakpoint('controller.js',plan.line)
        emit({type:'debugProgress',stage:'breakpoint',message:'已定位源码并标记断点；启动独立 Node 调试器'})
      }else emit({type:'debugProgress',stage:'breakpoint',message:'启动独立 Node 调试器并设置源码断点'})
      const debug=await debugTrace(data,pointMs,branch,signal,issue)
      const hit=debug.breakpoints?.length??0
      if(!hit)throw Error('真实断点未命中；无法形成变量证据')
      emit({type:'debugProgress',stage:'hit',message:'实际断点命中 '+hit+' 次，已读取局部变量'})
      const point=debug.output?.timeline?.find(row=>row.ms===pointMs)
      const summary=typeof debug.summary==='string'? debug.summary:JSON.stringify(debug.summary)
      const limitations=Array.isArray(debug.limitations)?debug.limitations.join('\n'):String(debug.limitations||'仅对当前参考源码及记录输入执行重放，需结合部署版本核对现场。')
      const report=['# 断点排查报告','采样点 '+pointMs+' ms','源码 '+plan.name+':'+plan.line,
        '## 调试器实际暂停及变量',...debug.breakpoints.flatMap((b,i)=>['### 断点 '+(i+1)+' · '+b.sourceName+':'+b.line,'```json',JSON.stringify(b.variables,null,2),'```']),
        '## 重放结果',summary,'```json',JSON.stringify(point??debug.output,null,2),'```','## 证据边界',limitations].join('\n\n')+'\n'
      // Evidence and the exact source snapshot are independently hashed.
      await save('evidence.json',json({pointMs,branch,issue,source:plan.name,breakpoints:debug.breakpoints,output:debug.output,summary,limitations}))
      await save('analysis.md',report)
      await write(dir,'diagnosis.json',json({id,sourceName:plan.name,line:plan.line,hashes:files,createdAt:new Date().toISOString()}))
      emit({type:'debugResult',artifact,breakpoints:debug.breakpoints,point,summary,limitations})
    }finally{
      if(editor){
        try{const closed=await editor.finish(input.keepOpen===true);emit({type:'debugProgress',stage:'return',message:closed.returnRequested?'已回到工作流页面':closed.message})}
        catch(e){emit({type:'debugProgress',stage:'return',message:'自动编辑器结束未确认 · '+e.message})}
      }
    }
  }
  async function openDiagnosis({id,file,line=1}){
    if(!valid(id)||!diagnosisNames.includes(file))throw Error('诊断文件引用无效')
    const folder=join(base,'diagnoses'),dir=join(folder,id)
    if(!(await lstat(folder)).isDirectory()||!(await lstat(dir)).isDirectory())throw Error('诊断工作区无效')
    const meta=JSON.parse(await read(dir,'diagnosis.json'))
    const content=await read(dir,file)
    if(meta.id!==id||hash(content)!==meta.hashes?.[file]||!Number.isInteger(line)||line<1||line>content.split('\n').length)throw Error('诊断文件或行号校验失败')
    const {openFile}=await import('./editor.mjs')
    return openFile(join(dir,file),line)
  }
  async function openProjectArtifact({id,round=0,file,line=1}){
    if(!valid(id)||typeof file!=='string'||file.length>240||!Number.isInteger(round)||round<0||round>2)throw Error('评估文件引用无效')
    const parts=file.split('/')
    if(parts.some(part=>!part||part==='.'||part==='..'||/[\\:\x00-\x1f]/.test(part)))throw Error('文件路径无效')
    const rootDir=join(base,'project-runs'),dir=join(rootDir,id)
    for(const folder of [rootDir,dir])if(!(await lstat(folder)).isDirectory())throw Error('评估目录无效')
    const reportText=await read(dir,'report.json')
    const report=JSON.parse(reportText)
    if(report.id!==id)throw Error('评估编号不一致')
    let target,content
    if(round===0&&['report.json','report.md'].includes(file)){
      target=join(dir,file)
      content=file==='report.json'?reportText:await read(dir,file)
      if(file==='report.md'&&(report.reportFile!==file||hash(content)!==report.reportFileSha256))throw Error('报告哈希与登记记录不一致')
    }else{
      const item=report.rounds?.find(value=>value.round===round)?.files?.find(value=>value.path===file)
      if(!item)throw Error('该产物未登记在评估报告中')
      let folder=join(dir,'round-'+round)
      if(!(await lstat(folder)).isDirectory())throw Error('评估轮次无效')
      for(const part of parts.slice(0,-1)){
        folder=join(folder,part)
        if(!(await lstat(folder)).isDirectory())throw Error('评估文件目录无效')
      }
      content=await read(folder,parts.at(-1))
      if(hash(content)!==item.sha256)throw Error('产物哈希与评估报告不一致')
      target=join(folder,parts.at(-1))
    }
    if(!Number.isInteger(line)||line<1||line>content.split('\n').length)throw Error('产物行号无效')
    const {openRegisteredArtifact}=await import('./editor.mjs')
    return openRegisteredArtifact(target,line)
  }
  return {get,save,history,compile,buildHistory,begin,draft,stage,finish,open,base,investigateCode,openDiagnosis,openProjectArtifact}
}
