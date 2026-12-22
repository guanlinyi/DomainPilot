import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdir,writeFile,readdir,lstat} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {join,dirname,basename} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {resolveEditorExecutable} from './editor-config.mjs'
import protocol from './editor-extension/protocol.cjs'

const extension=fileURLToPath(new URL('./editor-extension',import.meta.url))
const {scope,sessions,checkDir,validate,validateBreakpoint,send,poll,checkFile}=protocol
let diagnosticPending=process.env.DP_FOCUS_DIAGNOSTIC==='1'
const nativeWindow=`
    $ErrorActionPreference='Stop'
    Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class EditorWindow {
  [StructLayout(LayoutKind.Sequential)]
  struct GuiInfo {
    public int size, flags;
    public IntPtr active, focus, capture, menuOwner, moveSize, caret;
    public int left, top, right, bottom;
  }
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GuiInfo info);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll", SetLastError=true)] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  public static bool RaiseWithoutFocus(uint pid, IntPtr h) {
    uint owner;
    if (h == IntPtr.Zero || GetWindowThreadProcessId(h, out owner) == 0 ||
        owner != pid || !IsWindowVisible(h)) return false;
    // HWND_TOP: normal z-order, without changing keyboard focus or permanent topmost state.
    return SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010 | 0x0040 | 0x0200);
  }
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll", SetLastError=true)] static extern bool AttachThreadInput(uint from, uint to, bool attach);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder title, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder name, int max);
  [StructLayout(LayoutKind.Sequential)]
  struct Message {
    public IntPtr hwnd;
    public uint message;
    public UIntPtr wParam;
    public IntPtr lParam;
    public uint time;
    public int x, y;
    public uint lPrivate;
  }
  [DllImport("user32.dll")] static extern bool PeekMessage(out Message msg, IntPtr hwnd, uint min, uint max, uint flags);

  // The browser target is the foreground native browser with this page's unique title.
  static bool MatchesBrowser(uint pid, IntPtr h, string marker) {
    uint owner;
    if (h == IntPtr.Zero || GetWindowThreadProcessId(h, out owner) == 0 || owner != pid || !IsWindowVisible(h)) return false;
    var cls = new StringBuilder(256);
    GetClassName(h, cls, cls.Capacity);
    string kind = cls.ToString();
    if (kind != "MozillaWindowClass" && kind != "Chrome_WidgetWin_1") return false;
    try {
      using (var process = System.Diagnostics.Process.GetProcessById((int)pid)) {
        string name = process.ProcessName.ToLowerInvariant();
        if (kind == "MozillaWindowClass") { if (name != "firefox") return false; }
        else if (name != "chrome" && name != "msedge" && name != "brave" &&
          name != "vivaldi" && name != "opera" && name != "chromium") return false;
      }
    } catch { return false; }
    var title = new StringBuilder(1024);
    if (GetWindowText(h, title, title.Capacity) == 0) return false;
    string text = title.ToString();
    return text == marker || text.StartsWith(marker + " - ", StringComparison.Ordinal) ||
      text.StartsWith(marker + " \u2014 ", StringComparison.Ordinal);
  }
  public static void CaptureBrowser(string marker) {
    IntPtr h = GetForegroundWindow();
    uint pid;
    if (GetWindowThreadProcessId(h, out pid) != 0 && MatchesBrowser(pid, h, marker) && GetForegroundWindow() == h)
      Console.WriteLine("{\\\"hwnd\\\":\\\"" + h.ToInt64() + "\\\",\\\"pid\\\":" + pid + "}");
  }
  public static void ReturnToBrowser(uint pid, IntPtr h, string marker) {
    if (!MatchesBrowser(pid, h, marker)) return;
    if (GetForegroundWindow() == h) { Console.WriteLine("returned"); return; }
    if (IsIconic(h)) ShowWindowAsync(h, 9); // SW_RESTORE preserves the prior window size.
    if (!MatchesBrowser(pid, h, marker)) return;
    SetForegroundWindow(h);
    System.Threading.Thread.Sleep(120);
    if (GetForegroundWindow() == h && MatchesBrowser(pid, h, marker)) {
      Console.WriteLine("returned");
      return;
    }
    Handoff(pid, h, false, marker);
  }

  // All input-queue attachments belong to this short-lived, time-limited helper.
  public static void Handoff(uint pid, IntPtr h, bool reproduceBackground) {
    Handoff(pid, h, reproduceBackground, null);
  }
  static void Handoff(uint pid, IntPtr h, bool reproduceBackground, string browserMarker) {
    uint owner;
    uint target = GetWindowThreadProcessId(h, out owner);
    if (h == IntPtr.Zero || target == 0 || owner != pid || !IsWindowVisible(h) ||
        (browserMarker != null && !MatchesBrowser(pid, h, browserMarker))) {
      Console.WriteLine("{\\"windowFound\\":false}");
      return;
    }
    bool initiallyForeground = GetForegroundWindow() == h;
    if (reproduceBackground && initiallyForeground) {
      // Reproduce an already-created editor behind another window, using only
      // the new test window. Do not activate or otherwise operate the other app.
      ShowWindowAsync(h, 6); // SW_MINIMIZE
      for (int i=0; i<10 && (!IsIconic(h) || GetForegroundWindow()==h); i++)
        System.Threading.Thread.Sleep(50);
      ShowWindowAsync(h, 4); // SW_SHOWNOACTIVATE
      for (int i=0; i<10 && IsIconic(h); i++) System.Threading.Thread.Sleep(50);
    }
    Message msg;
    PeekMessage(out msg, IntPtr.Zero, 0, 0, 0);
    uint current = GetCurrentThreadId();
    IntPtr initialForeground = GetForegroundWindow();
    uint ignored;
    uint foreground = GetWindowThreadProcessId(initialForeground, out ignored);
    bool before = initialForeground == h;
    bool attachedForeground = false, attachedTarget = false;
    bool detachForeground = true, detachTarget = true, accepted = false;
    bool canAttachForeground = foreground != 0 && foreground != current;
    bool canAttachTarget = target != current && target != foreground;
    try {
      if (!before && canAttachForeground) attachedForeground = AttachThreadInput(current, foreground, true);
      if (!before && canAttachTarget && (!canAttachForeground || attachedForeground))
        attachedTarget = AttachThreadInput(current, target, true);
      if (!before && (!canAttachForeground || attachedForeground) && (!canAttachTarget || attachedTarget)) {
        uint checkedOwner;
        IntPtr currentForeground = GetForegroundWindow();
        if (GetWindowThreadProcessId(h, out checkedOwner) == target && checkedOwner == pid &&
            (browserMarker == null || MatchesBrowser(pid, h, browserMarker)) &&
            (currentForeground == initialForeground || currentForeground == h)) {
          BringWindowToTop(h);
          accepted = SetForegroundWindow(h);
        }
      }
    } finally {
      if (attachedTarget) detachTarget = AttachThreadInput(current, target, false);
      if (attachedForeground) detachForeground = AttachThreadInput(current, foreground, false);
    }
    if (browserMarker == null && GetForegroundWindow()==h && !IsZoomed(h)) ShowWindowAsync(h, 3); // SW_MAXIMIZE
    System.Threading.Thread.Sleep(150);
    bool foregroundAfter = GetForegroundWindow() == h;
    System.Threading.Thread.Sleep(150);
    bool stillForeground = GetForegroundWindow() == h && (browserMarker == null || MatchesBrowser(pid, h, browserMarker));
    bool raised = false;
    if (browserMarker == null && !reproduceBackground && !stillForeground && detachTarget && detachForeground)
      raised = RaiseWithoutFocus(pid, h);
    Console.WriteLine("{\\"windowFound\\":true,\\"initiallyForeground\\":" + JsonBool(initiallyForeground)
      + ",\\"foregroundBefore\\":" + JsonBool(before)
      + ",\\"attachedForeground\\":" + JsonBool(attachedForeground)
      + ",\\"attachedTarget\\":" + JsonBool(attachedTarget)
      + ",\\"detachedForeground\\":" + JsonBool(detachForeground)
      + ",\\"detachedTarget\\":" + JsonBool(detachTarget)
      + ",\\"activationAccepted\\":" + JsonBool(accepted)
      + ",\\"foregroundAfter\\":" + JsonBool(foregroundAfter)
      + ",\\"stillForeground\\":" + JsonBool(stillForeground)
      + ",\\"maximized\\":" + JsonBool(IsZoomed(h) && !IsIconic(h))
      + ",\\"raised\\":" + JsonBool(raised) + "}");
  }
  static string JsonBool(bool value) { return value ? "true" : "false"; }
  public static void Diagnose(uint pid, IntPtr h) {
    uint owner;
    bool valid = h != IntPtr.Zero && GetWindowThreadProcessId(h, out owner) != 0 && owner == pid && IsWindowVisible(h);
    if (!valid) { Console.WriteLine("{\\"windowFound\\":false}"); return; }
    if (!IsZoomed(h) || IsIconic(h)) ShowWindowAsync(h, 3);
    bool before = GetForegroundWindow() == h;
    bool accepted = before || SetForegroundWindow(h);
    var start = System.Diagnostics.Stopwatch.StartNew();
    string[] samples = new string[3];
    int[] times = new int[] {250, 1000, 1900};
    for (int i = 0; i < times.Length; i++) {
      int remaining = times[i] - (int)start.ElapsedMilliseconds;
      if (remaining > 0) System.Threading.Thread.Sleep(remaining);
      samples[i] = "{\\"ms\\":" + times[i] + ",\\"foreground\\":" + (GetForegroundWindow() == h ? "true" : "false") + ",\\"maximized\\":" + (IsZoomed(h) && !IsIconic(h) ? "true" : "false") + "}";
    }
    Console.WriteLine("{\\"windowFound\\":true,\\"foregroundBefore\\":" + (before ? "true" : "false") + ",\\"activationAccepted\\":" + (accepted ? "true" : "false") + ",\\"samples\\":[" + String.Join(",", samples) + "]}");
  }
  public static bool Activate(uint thread, uint pid, IntPtr h) {
    if (h == IntPtr.Zero) {
      var info = new GuiInfo { size = Marshal.SizeOf(typeof(GuiInfo)) };
      if (!GetGUIThreadInfo(thread, ref info)) return false;
      h = info.active;
    }
    uint owner;
    uint actual = GetWindowThreadProcessId(h, out owner);
    if (h == IntPtr.Zero || actual == 0 || (thread != 0 && actual != thread) ||
        owner != pid || !IsWindowVisible(h)) return false;
    if (IsIconic(h) || !IsZoomed(h)) ShowWindowAsync(h, 3); // SW_MAXIMIZE
    if (GetForegroundWindow() != h) SetForegroundWindow(h);
    for (int i = 0; i < 2; i++) {
      System.Threading.Thread.Sleep(120);
      if (GetForegroundWindow() != h || !IsZoomed(h) || IsIconic(h) ||
          GetWindowThreadProcessId(h, out owner) != actual || owner != pid) return false;
    }
    return true;
  }
}
'@
`
function browserMarker(token){
  return typeof token==='string'&&/^[a-f0-9]{32}$/.test(token)
    ? Buffer.from('DomainPilot · 工作流 · '+token,'utf16le').toString('base64') : null
}
async function captureReturnTarget(token,signal){
  const marker=browserMarker(token)
  if(process.platform!=='win32'||!marker)return null
  try{
    const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      nativeWindow+`[EditorWindow]::CaptureBrowser([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${marker}')))`],
      {windowsHide:true,timeout:5000,signal})
    const target=JSON.parse(stdout.trim())
    if(typeof target.hwnd==='string'&&/^[1-9][0-9]{0,18}$/.test(target.hwnd)&&Number.isInteger(target.pid)&&target.pid>0&&target.pid<=0xffffffff)
      return {...target,marker}
  }catch{}
  return null
}
async function returnToBrowser(target){
  if(!target)return null
  try{
    const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      nativeWindow+`[EditorWindow]::ReturnToBrowser([uint32]${target.pid},[IntPtr][long]${target.hwnd},[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${target.marker}')))`],
      {windowsHide:true,timeout:5000})
    if(stdout.trim()==='returned')return true
    const result=JSON.parse(stdout.trim())
    return Boolean(result.foregroundAfter&&result.stillForeground&&result.detachedForeground&&result.detachedTarget)
  }catch{return false}
}
// Only target the process just spawned with a fresh, isolated VS Code profile.
async function activate(child,diagnosticSession,signal){
  const diagnose=Boolean(diagnosticSession&&diagnosticPending)
  const displayOnly=process.env.DP_EDITOR_PRESENTATION==='raise'
  const handoffTest=diagnosticSession&&process.env.DP_EDITOR_PRESENTATION==='handoff-test'
  if(diagnose)diagnosticPending=false
  if(process.platform!=='win32')return {foreground:null,raised:false}
  if(child.exitCode!==null||!Number.isSafeInteger(child.pid))return {foreground:false,raised:false}
  const script=nativeWindow+`
    $app=Get-Process -Id ${child.pid}
    $until=[DateTime]::UtcNow.AddSeconds(8)
    if(${handoffTest?'$true':'$false'}){
      while(!$app.HasExited -and $app.MainWindowHandle -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $until){
        Start-Sleep -Milliseconds 100
        $app.Refresh()
      }
      [EditorWindow]::Handoff($app.Id,$app.MainWindowHandle,$true)
      exit 0
    }
    if(${diagnose?'$true':'$false'}){
      while(!$app.HasExited -and $app.MainWindowHandle -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $until){
        Start-Sleep -Milliseconds 100
        $app.Refresh()
      }
      [EditorWindow]::Diagnose($app.Id,$app.MainWindowHandle)
      exit 0
    }
    while(!$app.HasExited -and [DateTime]::UtcNow -lt $until){
      $app.Refresh()
      if(${displayOnly?'$true':'$false'}){
        if($app.MainWindowHandle -ne [IntPtr]::Zero -and [EditorWindow]::RaiseWithoutFocus($app.Id,$app.MainWindowHandle)){
          Write-Output 'raised'
          exit 0
        }
        Start-Sleep -Milliseconds 150
        continue
      }
      if($app.MainWindowHandle -ne [IntPtr]::Zero){
        if([EditorWindow]::Activate(0,$app.Id,$app.MainWindowHandle)){exit 0}
        if(!$app.HasExited){[EditorWindow]::Handoff($app.Id,$app.MainWindowHandle,$false);exit 0}
      }
      foreach($thread in $app.Threads){
        if([EditorWindow]::Activate($thread.Id,$app.Id,[IntPtr]::Zero)){exit 0}
      }
      Start-Sleep -Milliseconds 150
    }
    exit 1
  `
  try{
    const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
      {windowsHide:true,timeout:12000,signal})
    if(handoffTest){
      const result=JSON.parse(stdout.trim())
      await send(join(diagnosticSession,'handoff-test.json'),result)
      return {foreground:Boolean(result.foregroundAfter&&result.stillForeground&&result.maximized&&result.detachedForeground&&result.detachedTarget),raised:false,method:'handoff-test'}
    }
    if(diagnose){
      const result=JSON.parse(stdout.trim())
      await send(join(diagnosticSession,'activation-diagnostic.json'),result)
      return {foreground:Boolean(result.samples?.every(s=>s.foreground&&s.maximized)),raised:false}
    }
    const output=stdout.trim()
    if(output==='raised')return {foreground:false,raised:true,method:'z-order'}
    if(output.startsWith('{')){
      const result=JSON.parse(output)
      if(diagnosticSession)await send(join(diagnosticSession,'activation-handoff.json'),result)
      const foreground=Boolean(result.foregroundAfter&&result.stillForeground&&result.maximized&&result.detachedForeground&&result.detachedTarget)
      return {foreground,raised:!foreground&&Boolean(result.raised),method:'handoff'}
    }
    return {foreground:child.exitCode===null && child.signalCode===null,raised:false,method:'direct'}
  }catch(e){
    if(handoffTest)await send(join(diagnosticSession,'handoff-test.json'),{error:e.code||e.name,killed:Boolean(e.killed)}).catch(()=>{})
    if(diagnose)await send(join(diagnosticSession,'activation-diagnostic.json'),{error:e.code||e.name}).catch(()=>{})
    return {foreground:false,raised:false}
  }
}
async function launch(session,args,root,signal,beforeSpawn){
  signal?.throwIfAborted()
  const executable=await resolveEditorExecutable()
  try{await mkdir(sessions)}catch(e){if(e.code!=='EEXIST')throw e}
  await checkDir(sessions)
  await mkdir(session)
  const data=join(session,'profile')
  const extensions=join(session,'extensions')
  await mkdir(extensions)
  await mkdir(data)
  await mkdir(join(data,'User'))
  await writeFile(join(data,'User','settings.json'),JSON.stringify({
    'workbench.startupEditor':'none','window.restoreWindows':'none',
    'window.newWindowDimensions':'maximized','window.restoreFullscreen':false,
    ...(!root?{'files.readonlyInclude':{'**/*':true}}:{}),
    'files.eol':'\n','files.encoding':'utf8','files.autoSave':'off',
    'editor.formatOnSave':false,'telemetry.telemetryLevel':'off','update.mode':'none',
    'extensions.autoUpdate':false,'extensions.autoCheckUpdates':false,
    'security.workspace.trust.startupPrompt':'never','workbench.tips.enabled':false
  }),{flag:'wx'})
  const env={...process.env}
  if(root)Object.assign(env,{DP_EDITOR_SESSION:session,DP_EDITOR_ROOT:root})
  for(const key of Object.keys(env))if(/^VSCODE_|^ELECTRON_RUN_AS_NODE$/i.test(key))delete env[key]
  await beforeSpawn
  signal?.throwIfAborted()
  const child=spawn(executable,['--new-window',
    '--user-data-dir='+data,'--extensions-dir='+extensions,'--skip-welcome','--skip-release-notes',...args],
    {cwd:session,env,stdio:'ignore',detached:true})
  await new Promise((resolve,reject)=>{
    child.once('error',reject)
    child.once('spawn',resolve)
  }).catch(error=>{
    if(error.code==='ENOENT')throw Error('找不到 VS Code 程序。请检查「工程写入方式 → VS Code 路径设置」。')
    if(error.code==='EACCES'||error.code==='EPERM')throw Error('Windows 拒绝启动 VS Code。请检查程序的执行权限。')
    throw error
  })
  child.unref()
  return child
}
export async function openFile(file,line=1){
  const dir=dirname(file)
  validate(basename(file),'viewer')
  if(!Number.isSafeInteger(line)||line<1||line>2147483647)throw Error('行号无效')
  await scope(dir,dirname(dir))
  const stat=await lstat(file)
  if(!stat.isFile()||stat.nlink!==1)throw Error('只能查看版本内的常规文件')
  const child=await launch(join(sessions,'viewer-'+randomUUID()),['--goto',file+':'+line+':1'])
  const presentation=await activate(child)
  return {opened:true,line,activationRequested:presentation.foreground,raisedWithoutFocus:presentation.raised,activationMethod:presentation.method}
}
// Only a caller that has checked a project-run report, path and hash may use this viewer.
export async function openRegisteredArtifact(file,line=1){
  const stat=await lstat(file)
  if(!stat.isFile()||stat.nlink!==1||!Number.isSafeInteger(line)||line<1||line>2147483647)throw Error('评估产物文件或行号无效')
  const child=await launch(join(sessions,'viewer-'+randomUUID()),['--goto',file+':'+line+':1'])
  const presentation=await activate(child)
  return {opened:true,line,activationRequested:presentation.foreground,raisedWithoutFocus:presentation.raised}
}
export async function openEditor(dir,signal,returnMarker){
  signal?.throwIfAborted()
  const root=dirname(dir)
  const session=await scope(dir,root)
  if((await readdir(dir)).length)throw Error('VS Code 仅在空版本目录启动')
  const returnTarget=captureReturnTarget(returnMarker,signal)
  const child=await launch(session,['--extensionDevelopmentPath='+extension,dir],root,signal,returnTarget)
  const hasExited=()=>child.exitCode!==null||child.signalCode!==null
  const exited=hasExited()?Promise.resolve():new Promise(resolve=>child.once('exit',resolve))
  const saved=new Map()
  let seq=0,busy=false,ended=false
  async function wait(timeout,requestSignal=signal){
    const until=Date.now()+timeout
    while(Date.now()<until){
      requestSignal?.throwIfAborted()
      const reply=await poll(join(session,seq+'.reply'))
      if(reply){
        if(reply.error){
          ended=true
          throw Error(reply.error)
        }
        return reply
      }
      if(hasExited())throw Error('VS Code 工作窗口已经退出')
      await sleep(90,undefined,{signal:requestSignal??undefined})
    }
    ended=true
    throw Error('VS Code 工作窗口响应超时')
  }
  async function request(action,requestSignal=signal){
    if(hasExited())throw Error('VS Code 工作窗口已经退出')
    if(ended||busy)throw Error('编辑会话已结束或正在写入')
    busy=true
    let id
    try{
      requestSignal?.throwIfAborted()
      await checkDir(session)
      requestSignal?.throwIfAborted()
      id=++seq
      await send(join(session,id+'.request'),{...action,expires:Date.now()+29000})
      return await wait(30000,requestSignal)
    }catch(error){
      if(id!==undefined&&action.op==='breakpoint'&&requestSignal?.aborted){
        await checkDir(session)
        await send(join(session,id+'.cancel'),{cancelled:true})
      }
      throw error
    }finally{busy=false}
  }
  async function finish(keepOpen=false){
    const alreadyClosed={closing:false,message:'VS Code 工作窗口已关闭',returnRequested:null}
    if(hasExited())return alreadyClosed
    if(ended)return {closing:false,message:'VS Code 写入会话已结束',returnRequested:null}
    let result
    try{result=await request({op:'finish',keepOpen},null)}
    catch(error){
      if(hasExited())return alreadyClosed
      throw error
    }
    ended=true
    const target=await returnTarget
    if(keepOpen||!target)return {...result,returnRequested:null}
    if(result.closing){
      const until=Date.now()+1500
      while(!hasExited()&&Date.now()<until)await sleep(90)
    }
    return {...result,returnRequested:await returnToBrowser(target)}
  }
  const activationStarted=Date.now()
  const presentationTask=activate(child,session,signal).then(async presentation=>{
    await send(join(session,'activation-result.json'),{...presentation,activationElapsedMs:Date.now()-activationStarted})
    return presentation
  })
  // Even on cancellation, let a launched extension become ready so it can receive finish.
  const [presented,ready]=await Promise.allSettled([presentationTask,wait(60000,null)])
  if(ready.status==='rejected')throw ready.reason
  if(signal?.aborted||presented.status==='rejected'){
    await finish().catch(()=>{})
    signal?.throwIfAborted()
    throw presented.reason
  }
  const presentation=presented.value
  return {
    activationRequested:presentation.foreground,
    raisedWithoutFocus:presentation.raised,
    activationMethod:presentation.method,
    exited,
    async draft(name,content){
      validate(name,content)
      await scope(dir,root)
      await request({op:'draft',name,content})
    },
    async write(name,content){
      validate(name,content)
      await scope(dir,root)
      await request({op:'write',name,content})
      await checkFile(join(dir,name),content)
      saved.set(name,content)
    },
    async breakpoint(name,line){
      signal?.throwIfAborted()
      const content=saved.get(name)
      validateBreakpoint(name,line,content)
      await scope(dir,root)
      await checkFile(join(dir,name),content)
      const result=await request({op:'breakpoint',name,line})
      signal?.throwIfAborted()
      if(result.file!==name||result.line!==line||result.breakpointSet!==true)throw Error('VS Code 未确认断点位置')
      return result
    },
    finish
  }
}
