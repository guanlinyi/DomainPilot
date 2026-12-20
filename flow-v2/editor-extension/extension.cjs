const vscode=require('vscode')
const fs=require('node:fs/promises')
const {join,relative}=require('node:path')
const {scope,sessions,checkDir,validate,validateBreakpoint,checkFile,send,poll}=require('./protocol.cjs')
const {window,workspace,Uri,EndOfLine,Position}=vscode

function folder(){
  const roots=workspace.workspaceFolders
  if(roots?.length===1&&roots[0].uri.scheme==='file'&&!workspace.workspaceFile)
    return roots[0].uri.fsPath
}
exports.activate=async context=>{
  const dir=folder()
  if(!dir||!process.env.DP_EDITOR_SESSION||context.extensionMode!==vscode.ExtensionMode.Development)return
  const root=process.env.DP_EDITOR_ROOT
  if(!root)return
  const session=await scope(dir,root)
  if(relative(session,process.env.DP_EDITOR_SESSION)!=='')return
  await checkDir(sessions)
  await checkDir(session)
  const owned=new Map()
  let seq=1,stopped=false,changed=false
  context.subscriptions.push({dispose(){stopped=true}},
    workspace.onDidChangeTextDocument(({document})=>{
      if(owned.has(document.uri.fsPath)&&document.getText()!==owned.get(document.uri.fsPath))changed=true
    }))
  function protect(){
    if(stopped||folder()!==dir||changed)throw Error('工作区或内容已改变，停止自动操作')
  }
  let draft
  async function create({name,content,expires,op}){
    validate(name,content)
    const file=join(dir,name)
    await scope(dir,root)
    protect()
    if(!draft){
      await fs.writeFile(file,'',{flag:'wx'})
      const doc=await workspace.openTextDocument(Uri.file(file))
      const editor=await window.showTextDocument(doc,{preview:false,preserveFocus:false})
      protect()
      if(doc.isDirty||doc.getText()||Date.now()>expires)throw Error('文件已改变或请求过期')
      if(doc.eol!==EndOfLine.LF&&!await editor.edit(edit=>edit.setEndOfLine(EndOfLine.LF)))throw Error('无法设置 LF')
      draft={file,doc,editor,text:''}
    }
    const {doc,editor,text}=draft
    if(draft.file!==file||doc.isClosed||doc.getText()!==text||!content.startsWith(text))throw Error('草稿已改变，已停止写入')
    const suffix=content.slice(text.length)
    if(suffix&&!await editor.edit(edit=>edit.insert(doc.positionAt(text.length),suffix)))throw Error('插入失败')
    if(doc.getText()!==content)throw Error('编辑内容与草稿不一致')
    draft.text=content
    if(op==='draft'){
      const end=doc.positionAt(content.length)
      editor.revealRange(new vscode.Range(end,end))
      return
    }
    draft=undefined
    owned.set(file,content)
    await checkFile(file,'')
    protect()
    if(doc.getText()!==content||Date.now()>expires||!await doc.save())throw Error('VS Code 保存失败')
    await checkFile(file,content)
  }
  async function setBreakpoint({name,line,expires}){
    const file=join(dir,name)
    const content=owned.get(file)
    validateBreakpoint(name,line,content)
    async function permitted(){
      if(await poll(join(session,seq+'.cancel')))return false
      protect()
      if(Date.now()>expires)throw Error('请求已过期')
      return true
    }
    await scope(dir,root)
    await checkFile(file,content)
    if(!await permitted())return {cancelled:true}
    const doc=await workspace.openTextDocument(Uri.file(file))
    if(doc.isClosed||doc.isDirty||doc.getText()!==content||line>doc.lineCount)throw Error('断点文件内容已改变')
    if(!await permitted())return {cancelled:true}
    const position=new Position(line-1,0)
    const range=new vscode.Range(position,position)
    const editor=await window.showTextDocument(doc,{preview:false,preserveFocus:false,selection:range})
    await checkFile(file,content)
    if(!await permitted())return {cancelled:true}
    if(doc.isClosed||doc.isDirty||doc.getText()!==content)throw Error('断点文件内容已改变')
    editor.revealRange(range,vscode.TextEditorRevealType.InCenter)
    const matches=bp=>bp instanceof vscode.SourceBreakpoint&&bp.enabled&&
      bp.location.uri.toString()===doc.uri.toString()&&bp.location.range.start.line===line-1&&
      !bp.condition&&!bp.hitCondition&&!bp.logMessage
    if(!vscode.debug.breakpoints.some(matches)){
      vscode.debug.addBreakpoints([new vscode.SourceBreakpoint(new vscode.Location(doc.uri,position))])
    }
    if(!vscode.debug.breakpoints.some(matches))throw Error('VS Code 未确认断点位置')
    return {file:name,line,breakpointSet:true}
  }
  function clean(){
    return !changed&&folder()===dir&&
      workspace.textDocuments.every(d=>!d.isDirty&&(!owned.has(d.uri.fsPath)||d.getText()===owned.get(d.uri.fsPath)))&&
      window.tabGroups.all.every(group=>group.tabs.every(tab=>!tab.isDirty&&
        tab.input instanceof vscode.TabInputText&&owned.has(tab.input.uri.fsPath)))&&
      !window.terminals.length
  }
  async function next(){
    if(stopped)return
    const reply=join(session,seq+'.reply')
    try{
      await checkDir(sessions)
      await checkDir(session)
      const action=await poll(join(session,seq+'.request'))
      if(action){
        if(!Number.isSafeInteger(action.expires)||Date.now()>action.expires)throw Error('请求已过期')
        if(action.op==='finish'){
          for(const [file,content] of owned)await checkFile(file,content)
          const closing=!action.keepOpen&&clean()
          await send(reply,{closing,message:closing?'已请求关闭专用工作窗口':action.keepOpen?'VS Code 写入会话已结束，专用窗口已保留':'保留有其他活动或修改的窗口'})
          if(closing&&clean())await vscode.commands.executeCommand('workbench.action.closeWindow')
          return
        }
        if(action.op==='breakpoint'){
          await send(reply,await setBreakpoint(action))
        }else{
          if(action.op!=='write'&&action.op!=='draft')throw Error('无效操作')
          await create(action)
          await send(reply,action.op==='draft'?{draft:true}:{saved:true})
        }
        seq++
      }
    }catch(e){
      await send(reply,{error:e.message}).catch(()=>{})
      return
    }
    if(!stopped)setTimeout(next,90)
  }
  await send(join(session,'0.reply'),{ready:true})
  await next()
}
