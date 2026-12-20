const fs=require('node:fs/promises')
const path=require('node:path')
const root=path.resolve(__dirname,'..')
const folders=path.join(root,'workspaces')
const sessions=path.join(root,'editor-sessions')
const names=['requirements.md','controller.js','lamp.c','lamp.h','test_lamp.c','parameters.json','tests.json',
  'request.md','analysis.md','acceptance.md','architecture.md','verification.md','delivery.md','evidence.json']
async function checkDir(dir){
  if(!(await fs.lstat(dir)).isDirectory())throw Error('拒绝链接或非目录')
}
async function scope(dir,workspaceRoot=folders){
  const id=path.basename(dir)
  if(!path.isAbsolute(workspaceRoot)||!path.isAbsolute(dir)||
    (process.platform==='win32'&&!/^[a-z]:[\\/]/i.test(workspaceRoot))||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)||
    path.relative(path.join(workspaceRoot,id),path.resolve(dir))!=='')
    throw Error('仅支持新版工作区中的版本目录')
  await checkDir(workspaceRoot)
  if(path.relative(workspaceRoot,await fs.realpath(workspaceRoot)))throw Error('工作区路径包含链接')
  await checkDir(dir)
  return path.join(sessions,id)
}
function validate(name,content){
  if(!names.includes(name)||typeof content!=='string'||!content||content.length>4194304||
    content.startsWith('\ufeff')||content.includes('\r')||content.includes('\0')||Buffer.from(content).toString()!==content)
    throw Error('文件名称或 UTF-8 LF 正文无效')
}
function validateBreakpoint(name,line,content){
  if(!names.includes(name)||typeof content!=='string')throw Error('仅能在本次已保存的文件设置断点')
  if(!Number.isSafeInteger(line)||line<1||line>content.split('\n').length)throw Error('断点行号无效')
}
async function checkFile(file,content){
  const stat=await fs.lstat(file)
  if(!stat.isFile()||stat.nlink!==1||stat.size!==Buffer.byteLength(content)||
    !(await fs.readFile(file)).equals(Buffer.from(content)))throw Error('文件与预期不符，已停止 '+path.basename(file))
}
async function send(file,value){
  await fs.writeFile(file,JSON.stringify(value)+'\n',{flag:'wx'})
}
async function poll(file){
  try{
    const stat=await fs.lstat(file)
    if(!stat.isFile()||stat.nlink!==1||stat.size>16777216)throw Error('通信文件无效')
    const body=await fs.readFile(file,'utf8')
    if(body.endsWith('\n'))return JSON.parse(body)
  }catch(e){if(e.code!=='ENOENT')throw e}
}
module.exports={scope,sessions,checkDir,checkFile,validate,validateBreakpoint,send,poll}
