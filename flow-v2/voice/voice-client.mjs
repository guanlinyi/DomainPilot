async function responseError(response){
  try{return Error((await response.json()).message||'本地语音请求失败')}
  catch{return Error('本地语音请求失败（'+response.status+'）')}
}

async function post(url,data,options={}){
  const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:options.signal})
  if(!response.ok)throw await responseError(response)
  return response.json()
}

const sentenceEnd=/[。！？!?；;\n]/g
const clauseEnd=/[，、,：:]/g
const maxSpeechLength=80
export function readVoicePreferences(){
  const preferences={device:'auto',speed:0.98}
  try{
    const voice=globalThis.localStorage?.getItem('domainpilot.voiceChoice')
    const device=globalThis.localStorage?.getItem('domainpilot.voiceDevice')
    const speed=Number(globalThis.localStorage?.getItem('domainpilot.voiceSpeed'))
    if(voice)preferences.voice=voice
    if(['auto','cpu','gpu'].includes(device))preferences.device=device
    if(Number.isFinite(speed)&&speed>=0.75&&speed<=1.25)preferences.speed=speed
  }catch{}
  return preferences
}
function lastBoundary(text,pattern){
  const matches=[...text.matchAll(pattern)]
  return matches.length?matches.at(-1).index+1:0
}
function speechBreak(text,limit=maxSpeechLength){
  const prefix=text.slice(0,limit)
  const sentence=lastBoundary(prefix,sentenceEnd)
  if(sentence>=20)return sentence
  const clause=lastBoundary(prefix,clauseEnd)
  if(clause>=30)return clause
  const space=prefix.lastIndexOf(' ')+1
  return space>=40?space:limit
}
export function speechChunkLength(text,final=false){
  if(final)return text.length
  const end=lastBoundary(text.slice(0,maxSpeechLength),sentenceEnd)
  if(end>=16)return end
  return text.length>maxSpeechLength?speechBreak(text):0
}
export function splitSpeechText(text){
  let rest=String(text??'').replace(/```[\s\S]*?(?:```|$)/g,'代码见工作台。')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g,'$1').replace(/https?:\/\/\S+/g,'链接见工作台。')
    .replace(/[#*`]/g,'').replace(/\r\n?/g,'\n').trim()
  const chunks=[]
  while(rest.length>maxSpeechLength){
    const end=speechBreak(rest)
    chunks.push(rest.slice(0,end).trim());rest=rest.slice(end).trim()
  }
  if(rest)chunks.push(rest)
  return chunks.filter(Boolean)
}

/**
 * Each final ASR turn is delivered once to the existing text-agent entry.
 * Voice Activity Detection keeps listening during assistant playback.
 */
export function createVoiceControl({onPartial=()=>{},onTranscript=()=>{},onSpeechStart=()=>{},onStatus=()=>{},onInputLevel=()=>{},onDevice=()=>{},finalDelayMs=()=>220}={}){
  let context,stream,node,source,session
  let inputTimer,frameWatch,lastFrame=0,firstFrame=false,quietWarning=false,lastAudible=0
  let active=false,starting=false,epoch=0
  let pumping=false,frames=[]
  let precision=false,ring=[],recording=[],recognition
  let previewRequest,previewFrames=0
  function cancelPreview(){
    previewRequest?.abort();previewRequest=null;previewFrames=0
  }
  async function previewRecording(run){
    // Exclude pre-roll when timing the first preview. Later previews need
    // another two seconds of speech and at most one inference in flight.
    if(previewRequest||speechSamples<(previewFrames?previewFrames+32000:16000))return
    const request=new AbortController()
    previewRequest=request;previewFrames=speechSamples
    try{
      const text=await transcribeRecording(request)
      if(previewRequest===request&&run===epoch&&active&&text)onPartial(text)
    }catch(error){
      if(previewRequest===request)status('Qwen 草稿暂不可用，停顿后将再次识别：'+error.message)
    }finally{if(previewRequest===request)previewRequest=null}
  }
  function cancelRecognition(){
    cancelPreview()
    recognition?.abort();recognition=null
  }
  function resetRecording(){
    cancelRecognition();ring=[];recording=[]
  }
  async function transcribeRecording(request){
      const response=await fetch('/voice/transcribe?id='+encodeURIComponent(session),{
        method:'POST',headers:{'Content-Type':'application/octet-stream'},
        body:new Blob(recording),signal:request.signal
      })
      if(!response.ok)throw await responseError(response)
      return (await response.json()).text?.trim()
  }
  async function finishRecording(run){
    cancelPreview()
    const request=new AbortController()
    recognition=request
    status('Qwen3-ASR 正在识别')
    try{
      const text=await transcribeRecording(request)
      if(request!==recognition||run!==epoch||!active)return
      resetRecording();pendingFinals=[];onPartial('')
      if(!text?.trim()){status('未识别到有效语音');return}
      status('已识别，交给 Agent')
      await onTranscript(text.trim())
    }catch(e){
      if(request!==recognition)return
      resetRecording();pendingFinals=[];status('正在听');status('识别失败，未发送：'+e.message)
    }
  }
  let speechSamples=0,lastTurn=0,seenSpeech=false,pendingFinals=[],finalTimer,discardTurn=false
  let queue=[],readyAudio=[],playing=null,generation=0,synthController=null,synthAbort=false,playPump=false,fillPump=false
  const status=value=>onStatus(value)
  const isPlaying=()=>!!playing||!!synthController||queue.length>0||readyAudio.length>0
  const ctx=()=>{
    if(!context||context.state==='closed'){
      const Audio=globalThis.AudioContext||globalThis.webkitAudioContext
      if(!Audio)throw Error('当前浏览器不支持 Web Audio')
      // Capture at the device/OS native rate. The worklet resamples to 16 kHz.
      context=new Audio({latencyHint:'interactive'})
    }
    return context
  }
  // Called from the mic/speaker user gesture to unlock playback.
  async function enableSpeaker(){
    await ctx().resume()
    void post('/voice/warm',readVoicePreferences()).catch(()=>{})
  }
  function interrupt(){
    generation++
    queue=[];readyAudio=[]
    if(synthController){synthAbort=true;synthController.abort();synthController=null}
    if(playing){try{playing.stop()}catch{};playing=null}
  }
  function discardPending(){
    resetRecording()
    clearTimeout(finalTimer)
    pendingFinals=[]
    discardTurn=seenSpeech
  }
  async function stop(){
    resetRecording()
    epoch++
    active=false;starting=false;frames=[];pumping=false
    clearInterval(frameWatch);clearTimeout(finalTimer);clearTimeout(inputTimer);pendingFinals=[]
    onInputLevel(0)
    interrupt()
    if(node){node.port.onmessage=null;try{node.disconnect()}catch{};node=null}
    if(source){try{source.disconnect()}catch{};source=null}

    for(const track of stream?.getTracks()??[])track.stop()
    stream=null
    const old=session
    session=null
    onPartial('')
    status('已停止')
    if(old)await post('/voice/stop?id='+encodeURIComponent(old),{}).catch(()=>{})
  }
  async function handleResult(data,run,frame){
    if(run!==epoch||!active)return
    if(precision){
      ring.push(frame);if(ring.length>5)ring.shift()
      if(data.speechStart){
        cancelRecognition()
        recording.push(...ring);ring=[]
      }else if(seenSpeech&&!discardTurn){recording.push(frame);ring=[]}
      if(recording.length>1000)throw Error('单次录音超过 100 秒，请分段说话')
    }
    if(data.speechStart){
      speechSamples=0
      discardTurn=false
      clearTimeout(finalTimer)
      // Cancel queued synthesis and audio before notifying the Agent.
      interrupt()
      seenSpeech=true
      status('你正在说话')
      onSpeechStart()
    }
    if(discardTurn){
      for(const final of data.finals??[])if(Number.isInteger(final.turn))lastTurn=Math.max(lastTurn,final.turn)
      if(data.speechEnd&&!data.speaking){discardTurn=false;seenSpeech=false;status('正在听')}
      return
    }
    const partial=String(data.partial??'').trim()
    if(data.speaking){
      const previous=speechSamples
      speechSamples+=frame.byteLength/2
      if(previous<96000&&speechSamples>=96000&&!partial)
        status('已连续检测到约 6 秒语音，尚无文字；请检查输入设备或持续背景声')
    }
    let gotFinal=false
    for(const final of data.finals??[]){
      if(!Number.isInteger(final.turn)||final.turn<=lastTurn)continue
      lastTurn=final.turn
      const text=String(final.text??'').trim()
      if(!text)continue
      pendingFinals.push(text)
      gotFinal=true
    }
    if(precision){
      if(data.speaking)void previewRecording(run)
    }else onPartial([...pendingFinals,partial].filter(Boolean).join('，'))
    if(data.speechEnd&&!data.speaking){
      seenSpeech=false
      if(!precision&&!pendingFinals.length)status('检测到停顿，但未识别到文字，请检查所选麦克风')
    }
    if((pendingFinals.length||(precision&&recording.length))&&!data.speaking&&(gotFinal||data.speechEnd)){
      clearTimeout(finalTimer)
      const requested=Number(finalDelayMs())
      const delay=Math.max(0,Math.min(3000,Number.isFinite(requested)?requested:220))
      if(delay>=1000)status('等待继续讲话…')
      // A brief continuation after endpoint detection stays in the same
      // utterance. Each accumulated final is sent only once.
      finalTimer=setTimeout(()=>{
        if(run!==epoch||!active||seenSpeech)return
        if(precision){void finishRecording(run);return}
        const text=pendingFinals.join('，').trim()
        pendingFinals=[]
        if(!text)return
        onPartial('')
        status('已识别，交给 Agent')
        Promise.resolve().then(()=>onTranscript(text)).catch(error=>status(String(error?.message??error)))
      },delay)
    }
  }
  async function pump(run){
    if(pumping||!active||run!==epoch)return
    pumping=true
    try{
      while(frames.length&&active&&run===epoch){
        const frame=frames.shift()
        const response=await fetch('/voice/chunk?id='+encodeURIComponent(session),{
          method:'POST',headers:{'Content-Type':'application/octet-stream'},body:frame
        })
        if(!response.ok)throw await responseError(response)
        await handleResult(await response.json(),run,frame)
      }
    }catch(error){
      if(run===epoch){await stop();status('语音中断：'+String(error?.message??error))}
    }finally{if(run===epoch)pumping=false}
  }
  function measureInput(frame){
    const samples=new Int16Array(frame)
    let sum=0
    for(const value of samples)sum+=(value/32768)**2
    const rms=Math.sqrt(sum/Math.max(1,samples.length))
    const level=Math.max(0,Math.min(100,Math.round((20*Math.log10(Math.max(rms,1e-6))+60)*100/60)))
    onInputLevel(level,{rms,samples:samples.length,pcm:frame})
    const now=performance.now()
    if(firstFrame&&now-lastFrame>3000)status(seenSpeech?'你正在说话':'正在听')
    lastFrame=now
    if(!firstFrame){firstFrame=true;clearTimeout(inputTimer);lastAudible=now;status('正在听')}
    if(rms>=0.002){
      lastAudible=now
      if(quietWarning){quietWarning=false;if(!seenSpeech)status('正在听')}
    }else if(!quietWarning&&!seenSpeech&&now-lastAudible>3500){
      quietWarning=true
      status('麦克风几乎无声，请检查输入设备')
    }
  }
  async function start({deviceId='',warmSpeaker=true}={}){
    if(active||starting)return active
    if(!navigator.mediaDevices?.getUserMedia)throw Error('当前浏览器没有可用的麦克风权限接口')
    const run=++epoch
    starting=true
    lastTurn=0
    seenSpeech=false;discardTurn=false
    pendingFinals=[]
    firstFrame=false;quietWarning=false;lastAudible=performance.now()
    status('连接本地语音…')
    let mic,remoteSession
    try{
      const audio=ctx()
      await audio.resume()
      // Browser still controls the explicit microphone permission prompt.
      const audioConstraints={channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}
      if(deviceId)audioConstraints.deviceId={exact:deviceId}
      mic=await navigator.mediaDevices.getUserMedia({audio:audioConstraints,video:false})
      const track=mic.getAudioTracks?.()[0]??mic.getTracks()[0]
      onDevice({label:track?.label||'默认麦克风',sampleRate:audio.sampleRate,settings:track?.getSettings?.()??{}})
      if(run!==epoch)throw Error('已取消')
      const data=await post('/voice/session',{})
      remoteSession=data.session
      precision=data.finalModel==='qwen3'
      if(run!==epoch)throw Error('已取消')
      await audio.audioWorklet.addModule('/voice/pcm-worklet.js')
      if(run!==epoch)throw Error('已取消')
      session=data.session
      stream=mic
      source=audio.createMediaStreamSource(stream)
      node=new AudioWorkletNode(audio,'domainpilot-pcm',{channelCount:1,channelCountMode:'explicit',numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]})
      // The processor emits silence, so connecting it keeps capture active without monitoring microphone audio.
      source.connect(node);node.connect(audio.destination)
      active=true
      node.port.onmessage=({data:frame})=>{
        if(!active||run!==epoch||!(frame instanceof ArrayBuffer))return
        measureInput(frame)
        frames.push(frame)
        if(frames.length>15){
          void stop().then(()=>status('语音处理跟不上录音，请重新开启麦克风'))
          return
        }
        void pump(run)
      }
      for(const track of mic.getTracks())track.addEventListener?.('ended',()=>{
        if(run===epoch&&active)void stop().then(()=>status('麦克风已断开，请重新开启'))
      },{once:true})
      frameWatch=setInterval(()=>{
        if(firstFrame&&performance.now()-lastFrame>3000)status('音频帧已中断，请检查麦克风设备或重新开始识别')
      },1000)
      status('等待麦克风音频…')
      inputTimer=setTimeout(()=>{if(run===epoch&&active&&!firstFrame)status('没有收到麦克风音频，请检查输入设备')},2500)
      if(warmSpeaker)void post('/voice/warm',readVoicePreferences()).catch(()=>{})
      return true
    }catch(error){
      for(const track of mic?.getTracks()??[])track.stop()
      if(remoteSession)await post('/voice/stop?id='+encodeURIComponent(remoteSession),{}).catch(()=>{})
      if(run===epoch){
        await stop()
        const messages={NotAllowedError:'麦克风权限未允许，请在浏览器中授权',NotFoundError:'未找到麦克风输入设备',NotReadableError:'麦克风无法读取，请检查设备是否可用'}
        status('语音未开启：'+(messages[error?.name]||String(error?.message??error)))
      }
      return false
    }finally{if(run===epoch)starting=false}
  }

  async function fetchAudio(text,serial){
    if(generation!==serial)return null
    const controller=new AbortController()
    synthController=controller;synthAbort=false
    try{
      const response=await fetch('/voice/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,...readVoicePreferences()}),signal:controller.signal})
      if(!response.ok)throw await responseError(response)
      const bytes=await response.arrayBuffer()
      if(generation!==serial)return null
      return ctx().decodeAudioData(bytes)
    }finally{if(synthController===controller)synthController=null}
  }
  function playBuffer(buffer,serial){
    if(!buffer||serial!==generation)return Promise.resolve()
    return new Promise(resolve=>{
      if(serial!==generation){resolve();return}
      const audio=ctx().createBufferSource()
      playing=audio;audio.buffer=buffer;audio.connect(ctx().destination)
      audio.onended=()=>{if(playing===audio)playing=null;resolve()}
      audio.start()
    })
  }
  async function fillAudio(){
    if(fillPump)return
    fillPump=true
    const serial=generation
    try{
      while(queue.length&&readyAudio.length<2&&serial===generation){
        const buffer=await fetchAudio(queue.shift(),serial)
        if(!buffer||serial!==generation)break
        readyAudio.push(buffer)
        void playQueue()
      }
    }catch(error){
      if(serial===generation&&!synthAbort){queue=[];readyAudio=[];status('语音合成失败：'+String(error?.message??error))}
    }finally{
      fillPump=false
      if(queue.length&&readyAudio.length<2)void fillAudio()
      else if(!playing&&!readyAudio.length&&active&&!seenSpeech&&serial===generation)status('正在听')
    }
  }
  async function playQueue(){
    if(playPump||!readyAudio.length)return
    playPump=true
    const serial=generation
    try{
      await ctx().resume()
      while(readyAudio.length&&serial===generation){
        const buffer=readyAudio.shift()
        void fillAudio()
        status('语音回复中')
        await playBuffer(buffer,serial)
      }
    }catch(error){
      if(serial===generation){queue=[];readyAudio=[];status('语音播放失败：'+String(error?.message??error))}
    }finally{
      playPump=false
      if(readyAudio.length)void playQueue()
      else if(!queue.length&&!fillPump&&active&&!seenSpeech&&generation===serial)status('正在听')
    }
  }
  async function speak(text){
    const segments=splitSpeechText(text)
    if(!segments.length)return
    queue.push(...segments.slice(0,64))
    await fillAudio()
  }
  return {start,stop,speak,interrupt,enableSpeaker,discardPending,get active(){return active},get starting(){return starting},get speaking(){return isPlaying()}}
}
