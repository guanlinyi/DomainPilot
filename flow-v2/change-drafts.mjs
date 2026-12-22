import {createHash,randomUUID} from 'node:crypto'
import {copyFile,lstat,mkdir,open,readdir,readFile,realpath,rename,unlink,writeFile} from 'node:fs/promises'
import {constants} from 'node:fs'
import {dirname,isAbsolute,join,relative,sep} from 'node:path'
import {isEditableProjectPath,scanProject} from './project-agent.mjs'

const maxFile=96*1024
const maxFiles=160
const maxTotal=2*1024*1024
const isId=value=>typeof value==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value)
const hash=value=>createHash('sha256').update(value).digest('hex')
const digest=file=>file&&hash(file.bytes)
const json=value=>JSON.stringify(value)+'\n'
const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})

function inside(root,path){
  const rel=relative(root,path)
  return rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel)
}
function projectPath(value){
  if(typeof value!=='string'||value.length>240)throw Error('文件路径无效。')
  const parts=value.split('/')
  if(parts.length>9||parts.some(part=>!part||part==='.'||part==='..'||/[. ]$|[\\:<>"|?*\x00-\x1f]/.test(part)||
    /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(part))||!isEditableProjectPath(value))
    throw Error('请输入副本内受支持的相对文本文件路径。')
  return value
}
async function folder(path){
  if(!(await lstat(path)).isDirectory()||relative(path,await realpath(path))!=='')
    throw Error('目录无效或包含链接。')
}
async function contained(root,value,create=false){
  const parts=projectPath(value).split('/')
  await folder(root)
  let current=root
  for(const part of parts.slice(0,-1)){
    current=join(current,part)
    try{await folder(current)}
    catch(error){
      if(error.code!=='ENOENT')throw error
      if(!create)break
      await mkdir(current)
      await folder(current)
    }
  }
  return join(root,...parts)
}
async function textFile(path){
  try{
    const stat=await lstat(path)
    if(!stat.isFile()||stat.nlink!==1||stat.size>maxFile||relative(path,await realpath(path))!=='')
      throw Error('文件不是受支持的普通文本文件。')
    const handle=await open(path,'r')
    try{
      const actual=await handle.stat()
      if(!actual.isFile()||actual.nlink!==1||actual.dev!==stat.dev||actual.ino!==stat.ino||actual.size>maxFile)
        throw Error('文件在读取期间发生变化。')
      const bytes=Buffer.alloc(maxFile+1)
      let size=0
      while(size<bytes.length){
        const {bytesRead}=await handle.read(bytes,size,bytes.length-size,size)
        if(!bytesRead)break
        size+=bytesRead
      }
      if(size>maxFile)throw Error('文件超出大小限制。')
      const data=bytes.subarray(0,size)
      const text=decoder.decode(data)
      if(text.includes('\0'))throw Error('文件不是 UTF-8 文本。')
      return {bytes:data,text,mode:actual.mode&0o777}
    }finally{await handle.close()}
  }catch(error){if(error.code==='ENOENT')return null;throw error}
}
async function atomicWrite(path,content,mode=0o600,create=false){
  const temp=join(dirname(path),'.domainpilot-'+randomUUID()+'.tmp')
  try{
    await writeFile(temp,content,{flag:'wx',mode})
    if(create)await copyFile(temp,path,constants.COPYFILE_EXCL)
    else await rename(temp,path)
  }finally{await unlink(temp).catch(()=>{})}
}
async function readJSON(path){
  try{
    const stat=await lstat(path)
    if(!stat.isFile()||stat.nlink!==1||stat.size>16*1024*1024)throw Error('草稿状态文件无效。')
    return JSON.parse(await readFile(path,'utf8'))
  }catch(error){if(error.code==='ENOENT')return null;throw error}
}

export function changeDrafts(base){
  const root=join(base,'change-drafts')
  const statePath=id=>join(root,id,'state.json')
  const journalPath=id=>join(root,id,'merge.json')
  const work=id=>join(root,id,'project')
  const original=id=>join(root,id,'original')
  const save=state=>atomicWrite(statePath(state.id),json(state))
  function sourceAllows(state,path){
    if(state.exclude&&inside(state.exclude,join(state.source,projectPath(path))))
      throw Error('不能修改工作区存放草稿和构建产物的目录。')
    return path
  }
  async function load(id){
    if(!isId(id))throw Error('修改草稿编号无效。')
    await folder(root)
    await folder(join(root,id))
    const state=await readJSON(statePath(id))
    if(!state||state.id!==id)throw Error('修改草稿尚未完成导入。')
    return state
  }
  async function editable(id){
    const state=await load(id)
    if(state.mergedAt)throw Error('草稿已合入，请重新导入源目录进行下一次修改。')
    if(await readJSON(journalPath(id)))throw Error('该草稿有待恢复的合入，请在评审页面继续。')
    return state
  }
  async function create(path,signal){
    if(typeof path!=='string'||!isAbsolute(path))throw Error('请选择源代码目录的完整路径。')
    const scan=await scanProject(path,signal,{exclude:inside(path,base)&&relative(path,base)!==''?base:root,includeEmpty:true})
    const source=scan.path
    if(inside(root,source))throw Error('请选择源代码目录。')
    if(!scan.files.length)throw Error('目录内没有可以导入的 UTF-8 文本文件。')
    const exclude=inside(source,base)&&relative(source,base)!==''?base:root
    await mkdir(root,{recursive:true})
    await folder(root)
    const id=randomUUID()
    await mkdir(join(root,id))
    await mkdir(work(id))
    await mkdir(original(id))
    const state={id,source,exclude,createdAt:new Date().toISOString(),tracked:[],original:{},pending:[],moves:[],mergedAt:null,
      skipped:scan.skipped,limited:scan.limited}
    for(const item of scan.files){
      signal?.throwIfAborted()
      try{sourceAllows(state,projectPath(item.path))}catch{continue}
      const file=await textFile(await contained(source,item.path))
      if(digest(file)!==item.sha256)throw Error('导入期间源文件发生变化，请重新导入。')
      if(state.tracked.some(known=>known.toLowerCase()===item.path.toLowerCase()))throw Error('项目包含大小写冲突的路径。')
      for(const dir of [work(id),original(id)]){
        await writeFile(await contained(dir,item.path,true),file.bytes,{flag:'wx',mode:file.mode})
      }
      state.original[item.path]={sha256:item.sha256,mode:file.mode}
      state.tracked.push(item.path)
    }
    if(!state.tracked.length)throw Error('目录内没有可以导入的文件。')
    await save(state)
    return review(id)
  }
  async function list(){
    try{await folder(root)}catch(error){if(error.code==='ENOENT')return [];throw error}
    const entries=[]
    for(const id of await readdir(root)){
      if(!isId(id))continue
      try{
        const state=await load(id)
        entries.push({id,source:state.source,createdAt:state.createdAt,mergedAt:state.mergedAt})
      }catch{}
    }
    return entries.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
  }
  async function review(id){
    const state=await load(id)
    const changes=[]
    let total=0
    for(const path of [...state.tracked].sort()){
      const baseline=Object.hasOwn(state.original,path)?await textFile(await contained(original(id),path)):null
      if(Object.hasOwn(state.original,path)&&digest(baseline)!==state.original[path].sha256)
        throw Error('草稿的导入基准已经改变，请重新导入。')
      const current=await textFile(await contained(work(id),path))
      total+=current?.bytes.length??0
      if(total>maxTotal)throw Error('草稿中的文本总量超出限制。')
      if(digest(baseline)!==digest(current))changes.push({path,before:baseline?.text??null,after:current?.text??null,
        beforeMode:baseline?.mode??null,afterMode:current?.mode??null})
    }
    const revision=hash(JSON.stringify(changes))
    return {...state,directory:work(id),changes,revision,recovering:Boolean(await readJSON(journalPath(id)))}
  }
  async function files(id){
    const state=await load(id)
    const files=[]
    for(const path of state.tracked){
      if(await textFile(await contained(work(id),path)))files.push(path)
    }
    return {files,pending:state.pending,importLimited:state.limited}
  }
  async function read(id,path,start=1){
    const state=await load(id)
    const file=state.tracked.includes(projectPath(path))?await textFile(await contained(work(id),path)):null
    if(!file)throw Error('草稿内没有这个文件。')
    const lines=file.text.split(/\r?\n/)
    return {path,start,totalLines:lines.length,text:lines.slice(start-1,start+119).join('\n').slice(0,10000)}
  }
  function touchable(state,path){
    sourceAllows(state,projectPath(path))
    if(state.pending.some(op=>[op.path,op.to].some(name=>name?.toLowerCase()===path.toLowerCase())))
      throw Error('此路径有待批准的删除或移动。')
    if(state.tracked.some(known=>known!==path&&known.toLowerCase()===path.toLowerCase()))
      throw Error('路径与现有文件存在大小写冲突。')
    return path
  }
  async function write(id,path,content,{oldText,createOnly=false}={}){
    const state=await editable(id)
    const tracked=state.tracked.includes(touchable(state,path))
    const file=await textFile(await contained(work(id),path))
    if(file&&createOnly)throw Error('副本内已存在这个文件：'+path)
    if(file&&!tracked)throw Error('目标文件已存在，请先确认其归属。')
    if(oldText!==undefined){
      if(!file)throw Error('副本中没有待修改的文件。')
      const crlf=file.text.includes('\r\n')&&!file.text.replaceAll('\r\n','').includes('\n')
      if(crlf){oldText=oldText.replace(/\r?\n/g,'\r\n');content=content.replace(/\r?\n/g,'\r\n')}
      const at=file.text.indexOf(oldText)
      if(!oldText||at<0||at!==file.text.lastIndexOf(oldText))throw Error('待替换片段须在副本中精确匹配一次。')
      content=file.text.slice(0,at)+content+file.text.slice(at+oldText.length)
    }
    if(typeof content!=='string'||content.includes('\0')||Buffer.byteLength(content)>maxFile)throw Error('新内容超出文本文件限制。')
    let total=Buffer.byteLength(content)
    for(const name of state.tracked){
      if(name!==path)total+=(await textFile(await contained(work(id),name)))?.bytes.length??0
    }
    if(total>maxTotal)throw Error('草稿中的文本总量超出限制。')
    if(!tracked){
      if(state.tracked.length>=maxFiles)throw Error('草稿文件数量已达上限。')
      state.tracked.push(path)
      await save(state)
    }
    await atomicWrite(await contained(work(id),path,true),content,file?.mode??0o644,!file)
    return {path,written:true}
  }
  async function propose(id,path,to){
    const state=await editable(id)
    const file=state.tracked.includes(touchable(state,path))?await textFile(await contained(work(id),path)):null
    if(!file)throw Error('草稿中没有这个文件。')
    if(to!==undefined){
      touchable(state,to)
      if(path===to||state.tracked.includes(to)||await textFile(await contained(work(id),to)))
        throw Error('移动目标已经存在或曾被跟踪，请使用另一相对路径。')
      if(state.tracked.length+state.pending.filter(item=>item.to).length>=maxFiles)throw Error('草稿文件数量已达上限。')
    }
    const operation={id:randomUUID(),type:to===undefined?'delete':'move',path,to,sha256:digest(file)}
    state.pending.push(operation)
    await save(state)
    return {operation,needsApproval:true}
  }
  async function decide(id,operationId,approve){
    if(typeof approve!=='boolean')throw Error('请明确批准或拒绝该操作。')
    const state=await editable(id)
    const index=state.pending.findIndex(item=>item.id===operationId)
    if(index<0)throw Error('这项操作已经处理或不存在。')
    const operation=state.pending[index]
    if(approve===true){
      const from=await contained(work(id),operation.path)
      const file=await textFile(from)
      if(file&&digest(file)!==operation.sha256)throw Error('副本文件已经变化，请拒绝该申请并重新提交。')
      if(operation.to){
        const to=await contained(work(id),operation.to,true)
        const target=await textFile(to)
        if(target&&digest(target)!==operation.sha256)throw Error('移动目标已被其他文件占用。')
        if(!file&&!target)throw Error('副本原文件和移动目标均不存在。')
        if(!target)await atomicWrite(to,file.bytes,file.mode,true)
        if(file)await unlink(from)
        state.tracked.push(operation.to)
        state.moves.push({from:operation.path,to:operation.to})
      }else if(file)await unlink(from)
    }
    state.pending.splice(index,1)
    await save(state)
    return review(id)
  }
  async function merge(id,{revision,tested,approved,dangerous}){
    const plan=await review(id)
    if(plan.mergedAt)return {mergedAt:plan.mergedAt,files:plan.changes.length}
    if(approved!==true||tested!==true||plan.revision!==revision||!plan.changes.length||plan.pending.length)
      throw Error('请核对最新差异，完成测试并批准合入。')
    if(plan.changes.some(change=>change.after===null)&&dangerous!==true)throw Error('合入涉及删除或移动，需要单独确认。')
    const source=plan.source
    await folder(source)
    const journal=await readJSON(journalPath(id))
    if(journal&&journal.revision!==revision)throw Error('上次合入尚待恢复，请恢复被测试的草稿内容。')
    const changes=[...plan.changes].sort((a,b)=>Number(a.after===null)-Number(b.after===null))
    for(const change of changes){
      const file=await textFile(await contained(source,sourceAllows(plan,change.path)))
      const current=file?.text??null
      if(current!==change.before&&!(journal&&current===change.after))
        throw Error('源文件已经变化，请重新导入后再检查：'+change.path)
    }
    if(!journal)await atomicWrite(journalPath(id),json({revision}))
    const applied=[]
    async function apply(change,reverse=false){
      const before=reverse?change.after:change.before
      const after=reverse?change.before:change.after
      const path=await contained(source,change.path,after!==null)
      const file=await textFile(path)
      const current=file?.text??null
      if(current===after)return false
      if(current!==before)throw Error('写入期间源文件已变化：'+change.path)
      if(after===null)await unlink(path)
      else await atomicWrite(path,after,file?.mode??(reverse?change.beforeMode:change.afterMode)??0o644,!file)
      return true
    }
    try{
      for(const change of changes){
        if(await apply(change)||journal)applied.push(change)
      }
      const state=await load(id)
      state.mergedAt=new Date().toISOString()
      await save(state)
      await unlink(journalPath(id)).catch(()=>{})
      return {mergedAt:state.mergedAt,files:changes.length}
    }catch(error){
      try{
        for(const change of applied.reverse())await apply(change,true)
        await unlink(journalPath(id))
      }catch{throw Error('合入被中断，部分文件需恢复。保留草稿后可在评审页面重试。')}
      throw error
    }
  }
  async function draftDirectory(id){
    await load(id)
    const path=work(id)
    await folder(path)
    return path
  }
  return {create,list,review,files,read,write,propose,decide,merge,editable,draftDirectory}
}
