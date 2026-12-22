import {randomUUID} from 'node:crypto'
import {readFile,rename,stat,unlink,writeFile} from 'node:fs/promises'
import {win32} from 'node:path'
import {fileURLToPath} from 'node:url'

const configFile=fileURLToPath(new URL('./.editor-config.local.json',import.meta.url))
const settingsHint='请在「工程写入方式 → VS Code 路径设置」中填写实际的 Code.exe 路径。'

function editorPath(value){
  if(typeof value!=='string')throw Error('需要填写 VS Code 路径。')
  const path=value.trim().replace(/^"(.*)"$/,'$1')
  if(path&&(!/^[a-z]:[\\/]/i.test(path)||/[:<>"|?*\x00-\x1f]/.test(path.slice(2))||
    win32.basename(path).toLowerCase()!=='code.exe')){
    throw Error('请输入本机 Code.exe 的完整路径，例如 C:\\Program Files\\Microsoft VS Code\\Code.exe。')
  }
  return path
}

async function pathExists(path){
  try{return (await stat(path)).isFile()}
  catch(error){
    if(error.code==='ENOENT'||error.code==='ENOTDIR')return false
    throw Error('无法读取 VS Code 程序，请检查文件访问权限。')
  }
}

async function automaticExecutable(){
  if(process.env.DP_VSCODE_EXE)return process.env.DP_VSCODE_EXE
  if(process.platform!=='win32')return ''
  const candidates=[
    process.env.LOCALAPPDATA&&win32.join(process.env.LOCALAPPDATA,'Programs','Microsoft VS Code','Code.exe'),
    ...[process.env.ProgramW6432,process.env.ProgramFiles,process.env['ProgramFiles(x86)']]
      .filter(Boolean).map(folder=>win32.join(folder,'Microsoft VS Code','Code.exe')),
    'D:/application/Microsoft VS Code/Code.exe'
  ]
  for(const candidate of new Set(candidates.filter(Boolean))){
    if(await pathExists(candidate))return candidate
  }
  return ''
}

export async function getEditorConfig(){
  let path=''
  try{path=editorPath(JSON.parse(await readFile(configFile,'utf8')).path)}
  catch(error){
    if(error.code!=='ENOENT')throw Error('无法读取本地 VS Code 配置。请检查目录权限，或重新保存路径。')
  }
  return {path,executable:path||await automaticExecutable()}
}

export async function saveEditorConfig({path:value}){
  const path=editorPath(value)
  if(path&&(process.platform!=='win32'||!await pathExists(path)))
    throw Error('指定路径下找不到 Code.exe。请检查运行 DomainPilot 的电脑上的实际安装位置。')
  const executable=path||await automaticExecutable()
  const temp=configFile+'.'+randomUUID()+'.tmp'
  try{
    await writeFile(temp,JSON.stringify({path})+'\n',{flag:'wx',mode:0o600})
    await rename(temp,configFile)
  }catch{
    await unlink(temp).catch(()=>{})
    throw Error('无法保存 VS Code 配置。请检查 flow-v2 目录的写入权限。')
  }
  return {path,executable}
}

export async function resolveEditorExecutable(){
  const {path,executable}=await getEditorConfig()
  if(!executable)throw Error('未找到 VS Code。'+settingsHint)
  if(path&&!await pathExists(path))throw Error('找不到已设置的 VS Code 程序。'+settingsHint)
  return executable
}
