import {createVoiceControl,readVoicePreferences} from './voice-client.mjs'

const $=id=>document.getElementById(id)
let totalSamples=0,transcript=[]
function setStatus(message){
  $('status').textContent=message==='已识别，交给 Agent'?'识别完成，可以继续说话':message
  $('status').classList.toggle('error',/未开启|中断|无声|没有收到|断开|失败/.test(message))
}
let testingSample=false,frames=[],micUrl=''
function showCapture(){
  if(!frames.length)return
  const size=frames.reduce((sum,frame)=>sum+frame.byteLength,0)
  const header=new ArrayBuffer(44),view=new DataView(header)
  const tag=(offset,text)=>new Uint8Array(header,offset,text.length).set(new TextEncoder().encode(text))
  tag(0,'RIFF');view.setUint32(4,size+36,true);tag(8,'WAVE');tag(12,'fmt ')
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true)
  view.setUint32(24,16000,true);view.setUint32(28,32000,true)
  view.setUint16(32,2,true);view.setUint16(34,16,true);tag(36,'data');view.setUint32(40,size,true)
  if(micUrl)URL.revokeObjectURL(micUrl)
  micUrl=URL.createObjectURL(new Blob([header,...frames],{type:'audio/wav'}))
  $('micAudio').src=micUrl;$('capture').hidden=false
}
function renderControls(){
  $('retryMic').disabled=testingSample||control.active||control.starting
  $('sample').disabled=testingSample||control.active||control.starting
  $('start').disabled=testingSample||control.active||control.starting
  $('stop').disabled=!control.active&&!control.starting
  $('device').disabled=control.active||control.starting
}
async function loadDevices(){
  if(!navigator.mediaDevices?.enumerateDevices)return
  const selected=$('device').value
  const devices=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput')
  $('device').replaceChildren(new Option('系统默认麦克风',''))
  for(const [i,device] of devices.entries()){
    if(device.deviceId&&device.deviceId!=='default')$('device').append(new Option(device.label||'输入设备 '+(i+1),device.deviceId))
  }
  if([...$('device').options].some(o=>o.value===selected))$('device').value=selected
}
const control=createVoiceControl({
  onPartial:text=>{$('partial').textContent=text||'等待语音…'},
  onTranscript:text=>{
    transcript.push(text)
    $('final').textContent=transcript.join('\n')
  },
  onStatus:message=>{setStatus(message);queueMicrotask(renderControls)},
  onInputLevel:(level,frame)=>{
    $('level').value=level
    $('percent').textContent=level+'%'
    if(frame){frames.push(frame.pcm);if(frames.length>300)frames.shift();totalSamples+=frame.samples;$('duration').textContent='已接收 '+(totalSamples/16000).toFixed(1)+' 秒音频'}
  },
  onDevice:info=>{
    const rate=info.sampleRate||info.settings.sampleRate
    $('deviceInfo').textContent='当前输入 '+info.label+(rate?' · 浏览器采样 '+rate+' Hz':'')+' · 模型输入 16000 Hz'
    void loadDevices().catch(()=>{})
  }
})
$('start').onclick=async()=>{
  frames=[];$('micAudio').pause();$('capture').hidden=true
  totalSamples=0
  $('duration').textContent='已接收 0.0 秒音频'
  $('start').disabled=true;$('stop').disabled=false;$('device').disabled=true
  try{await control.start({deviceId:$('device').value,warmSpeaker:false})}
  catch(error){setStatus('语音未开启：'+error.message)}
  finally{renderControls()}
}
$('sample').onclick=()=>testRecording(false)
$('retryMic').onclick=()=>testRecording(true)
async function testRecording(mic){
  const label=mic?'麦克风录音':'示例录音'
  testingSample=true;renderControls()
  setStatus('正在识别'+label+'…')
  $('partial').textContent=''
  let session
  async function post(path,body,type){
    const response=await fetch(path,{method:'POST',headers:{'Content-Type':type},body})
    const result=await response.json()
    if(!response.ok)throw Error(result.message||'语音请求失败')
    return result
  }
  try{
    let pcm
    if(mic){
      // Supply a definite end of speech even if the capture ended mid-utterance.
      pcm=new Uint8Array(await new Blob([...frames,new Uint8Array(48000)]).arrayBuffer())
    }else{
      const file=await fetch('/voice/sample.wav')
      if(!file.ok)throw Error('无法读取示例录音')
      pcm=new Uint8Array(await file.arrayBuffer()).subarray(44)
    }
    const ready=await post('/voice/session','{}','application/json')
    session=encodeURIComponent(ready.session)
    let words=[]
    for(let offset=0;offset<pcm.length;offset+=3200){
      const result=await post('/voice/chunk?id='+session,pcm.subarray(offset,offset+3200),'application/octet-stream')
      words.push(...result.finals.map(item=>item.text))
      if(ready.finalModel!=='qwen3')$('partial').textContent=[...words,result.partial].filter(Boolean).join(' ')
    }
    if(ready.finalModel==='qwen3'){
      const final=await post('/voice/transcribe?id='+session,pcm,'application/octet-stream')
      words=[final.text]
    }
    const text=words.join(' ').trim()
    if(!text)throw Error(label+'未识别出文字')
    transcript.push(text);$('final').textContent=transcript.join('\n')
    setStatus(label+'识别完成')
  }catch(e){setStatus(label+'测试失败：'+e.message)}
  finally{
    if(session)await post('/voice/stop?id='+session,'{}','application/json').catch(()=>{})
    testingSample=false;renderControls()
  }
}
$('stop').onclick=async()=>{await control.stop();showCapture();renderControls()}
$('clear').onclick=()=>{transcript=[];$('final').textContent='等待第一段文字…'}
window.addEventListener('pagehide',()=>{void control.stop()})
void loadDevices().catch(()=>{})
let audioUrl
function selectedVoice(){return {voice:$('ttsVoice').value,speed:Number($('ttsSpeed').value),device:$('computeDevice').value}}
$('useVoice').onclick=()=>{
  const {voice,speed,device}=selectedVoice()
  localStorage.setItem('domainpilot.voiceChoice',voice)
  localStorage.setItem('domainpilot.voiceSpeed',String(speed))
  localStorage.setItem('domainpilot.voiceDevice',device)
  $('ttsStatus').textContent='已保存，工作台下一条语音回复使用此设置。'
}
$('preview').onclick=async()=>{
  const text=$('sampleText').value.trim()
  if(!text)return
  $('preview').disabled=true
  $('ttsStatus').textContent='正在生成试听语音…'
  $('ttsAudio').pause()
  if(control.active)await control.stop()
  const before=performance.now()
  try{
    const response=await fetch('/voice/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,...selectedVoice()})})
    if(!response.ok)throw Error((await response.json()).message||'试听失败')
    const blob=await response.blob()
    if(audioUrl)URL.revokeObjectURL(audioUrl)
    audioUrl=URL.createObjectURL(blob)
    $('ttsAudio').src=audioUrl;$('ttsAudio').hidden=false
    $('ttsStatus').textContent='已生成 · '+((performance.now()-before)/1000).toFixed(2)+' 秒 · '+(response.headers.get('X-Voice-Device')||'CPU')
    try{await $('ttsAudio').play()}catch{$('ttsStatus').textContent+=' · 请点击播放器播放'}
  }catch(error){$('ttsStatus').textContent=error.message}
  finally{$('preview').disabled=false}
}
window.addEventListener('pagehide',()=>{if(audioUrl)URL.revokeObjectURL(audioUrl)})
try{
  const response=await fetch('/voice/status')
  if(!response.ok)throw Error('状态读取失败')
  const data=await response.json()
  $('model').textContent=(data.asr?'已就绪 · ':'未就绪 · ')+data.asrModel+' · '+data.device
  if(!data.asr)$('model').classList.add('error')
  const prefs=readVoicePreferences(),devices=data.inferenceDevices
  const voices=data.ttsVoices||[]
  $('ttsVoice').replaceChildren(...voices.map(v=>new Option(v.label,v.id)))
  $('ttsVoice').value=voices.some(v=>v.id===prefs.voice)?prefs.voice:data.defaultVoice
  $('ttsSpeed').value=String(prefs.speed)
  if(!$('ttsSpeed').value)$('ttsSpeed').value='0.98'
  $('computeDevice').value=prefs.device
  if(devices){
    const gpuOption=[...$('computeDevice').options].find(o=>o.value==='gpu')
    gpuOption.disabled=!devices.gpuAvailable
    if(gpuOption.disabled){gpuOption.textContent='GPU · 后端未就绪';if(prefs.device==='gpu')$('computeDevice').value='auto'}
    const names=devices.adapters.map(g=>g.name+' ('+Math.round(g.memoryMiB/1024)+' GB)').join('、')
    $('gpuInfo').textContent=(names?'检测到 '+names+'。':'')+devices.reason
  }
}catch(error){$('model').textContent='语音服务未就绪：'+error.message;$('model').classList.add('error')}

