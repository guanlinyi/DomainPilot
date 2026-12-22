import {constants} from 'node:fs'
import {copyFile,open,readdir,readFile,stat,unlink} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {isAbsolute,join,parse,resolve,sep} from 'node:path'

const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
const readBytes=12*1024
const pageSize=80

function localPath(path){
  if(typeof path!=='string'||!isAbsolute(path)||path.includes('\0'))throw Error('请提供本机绝对路径。')
  return resolve(path)
}

export async function listLocalFiles({path,offset=0,foldersOnly=false,all=false},signal){
  path=localPath(path)
  signal.throwIfAborted()
  const found=await readdir(path,{withFileTypes:true})
  signal.throwIfAborted()
  const entries=foldersOnly?found.filter(entry=>entry.isDirectory()):found
  entries.sort((a,b)=>a.name.localeCompare(b.name))
  const page=entries.slice(offset,all?undefined:offset+pageSize)
  return {path,entries:page.map(entry=>({name:entry.name,type:entry.isDirectory()?'directory':entry.isFile()?'file':entry.isSymbolicLink()?'link':'other'})),
    nextOffset:offset+page.length<entries.length?offset+page.length:null}
}

// Keep the next offset at a UTF-8 character boundary when a page ends mid-character.
function textBoundary(bytes){
  let first=bytes.length-1
  while(first>0&&(bytes[first]&0xc0)===0x80)first--
  const lead=bytes[first]
  const width=lead<0x80?1:(lead&0xe0)===0xc0?2:(lead&0xf0)===0xe0?3:(lead&0xf8)===0xf0?4:1
  return bytes.length-first<width?first:bytes.length
}

export async function readLocalFile({path,offset=0},signal){
  path=localPath(path)
  signal.throwIfAborted()
  if(!(await stat(path)).isFile())throw Error('请选择要读取的普通文件。')
  const file=await open(path,'r')
  try{
    const info=await file.stat()
    if(!info.isFile())throw Error('请选择要读取的普通文件。')
    const {size}=info
    const buffer=Buffer.alloc(readBytes)
    let length=0
    while(length<buffer.length&&offset+length<size){
      signal.throwIfAborted()
      const {bytesRead}=await file.read(buffer,length,Math.min(buffer.length-length,size-offset-length),offset+length)
      if(!bytesRead)break
      length+=bytesRead
    }
    signal.throwIfAborted()
    const more=length>0&&offset+length<size
    const bytes=buffer.subarray(0,length)
    const end=more?textBoundary(bytes):bytes.length
    return {path,offset,totalBytes:size,text:decoder.decode(bytes.subarray(0,end)),nextOffset:more&&end?offset+end:null}
  }finally{await file.close()}
}

export async function createLocalFile({path,content=''},signal){
  path=localPath(path)
  if(process.platform==='win32'){
    const parts=path.slice(parse(path).root.length).split(sep)
    if(/^\\\\[.?]\\/u.test(path)||parts.some(name=>/[:<>"|?*]|[. ]$/u.test(name)||
      /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/iu.test(name)))
      throw Error('请选择 Windows 上的普通文件路径。')
  }
  signal.throwIfAborted()
  const file=await open(path,'wx',0o644).catch(error=>{
    if(error.code==='EEXIST')throw Error('文件已存在：'+path+'。如需修改，可以先复制再改。')
    if(error.code==='ENOENT')throw Error('目标目录不存在：'+parse(path).dir)
    throw error
  })
  try{await file.writeFile(content,'utf8')}
  catch(error){
    await file.close()
    await unlink(path).catch(()=>{})
    throw error
  }
  await file.close()
  return {path,created:true}
}

export async function createLocalDraft({path,content,old_text,new_text},signal){
  const source=localPath(path)
  signal.throwIfAborted()
  const info=await stat(source).catch(error=>{
    if(error.code!=='ENOENT')throw error
    return null
  })
  if(info&&!info.isFile())throw Error('请提供文件路径。')
  const {dir,name,ext}=parse(source)
  const stem=name.replace(/\.draft-[a-f0-9-]{36}$/i,'').slice(0,80)
  const draft=join(dir,stem+'.draft-'+randomUUID()+ext)
  const replace=old_text!==undefined||new_text!==undefined
  if(replace){
    if(content!==undefined||!old_text||new_text===undefined||!info)
      throw Error('片段替换需要现有源文件、原片段和新片段。')
    const text=decoder.decode(await readFile(source,{signal}))
    const crlf=text.includes('\r\n')&&!text.replaceAll('\r\n','').includes('\n')
    if(crlf){old_text=old_text.replace(/\r?\n/g,'\r\n');new_text=new_text.replace(/\r?\n/g,'\r\n')}
    const at=text.indexOf(old_text)
    if(at<0||at!==text.lastIndexOf(old_text))throw Error('原片段必须在文件里精确出现一次。')
    content=text.slice(0,at)+new_text+text.slice(at+old_text.length)
  }
  signal.throwIfAborted()
  if(content===undefined){
    if(!info)throw Error('新文件需要提供草稿内容。')
    await copyFile(source,draft,constants.COPYFILE_EXCL)
  }else{
    const file=await open(draft,'wx',info?info.mode&0o777:0o644)
    try{await file.writeFile(content,'utf8')}
    catch(error){
      await file.close()
      await unlink(draft).catch(()=>{})
      throw error
    }
    await file.close()
  }
  return {source,draft}
}
