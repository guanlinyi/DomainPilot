import {readFile} from 'node:fs/promises'

export async function readAgentInstructions(signal){
  try{return await readFile(new URL('./AGENTS.md',import.meta.url),{encoding:'utf8',signal})}
  catch(error){
    if(error.code!=='ENOENT')throw error
    return '# DomainPilot 终端约定\n\n'+
      '- 按用户给出的本机路径读取、浏览所需文件。若缺少必要路径，先向用户确认。\n'+
      '- 修改已有源文件时，先复制文件，再修改复制件。给出草稿路径和验证情况，等待用户测试并同意后再合入。\n'+
      '- 删除、移动或重命名文件前，先说明路径和影响，等待用户明确同意。\n'
  }
}
