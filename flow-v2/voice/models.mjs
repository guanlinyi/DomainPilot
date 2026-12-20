import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { availableParallelism } from 'node:os'

export const modelRoot=fileURLToPath(new URL('./models/',import.meta.url))
export const asrDir=join(modelRoot,'sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16')
export const zhAsrDir=join(modelRoot,'sherpa-onnx-streaming-zipformer-small-ctc-zh-int8-2025-04-01')
export const ttsDir=join(modelRoot,'kokoro-int8-multi-lang-v1_1')
export const fastTtsDir=join(modelRoot,'vits-icefall-zh-aishell3')
export const meloTtsDir=join(modelRoot,'vits-melo-tts-zh_en')
export const qwenDir=join(modelRoot,'qwen3-asr')
export const qwenReady=()=>['conv_frontend.onnx','encoder.int8.onnx','decoder.int8.onnx','tokenizer/vocab.json','tokenizer/merges.txt','tokenizer/tokenizer_config.json'].every(f=>existsSync(join(qwenDir,f)))
export const sampleRate=16000
const asrFiles=['encoder-epoch-99-avg-1.int8.onnx','decoder-epoch-99-avg-1.onnx','joiner-epoch-99-avg-1.int8.onnx','tokens.txt']
const ttsFiles=['model.int8.onnx','voices.bin','tokens.txt','lexicon-zh.txt','lexicon-us-en.txt']
const bilingualAvailable=()=>asrFiles.every(x=>existsSync(join(asrDir,x)))
const zh25Available=()=>['model.int8.onnx','tokens.txt'].every(x=>existsSync(join(zhAsrDir,x)))
export const useZh25=()=>zh25Available()&&(process.env.DP_VOICE_ASR==='zh25'||!bilingualAvailable())
export function availability(){
  const library=existsSync(fileURLToPath(new URL('./node_modules/sherpa-onnx-node/package.json',import.meta.url)))
  const ttsFast=library&&['model.onnx','lexicon.txt','tokens.txt'].every(x=>existsSync(join(fastTtsDir,x)))
  const ttsQuality=library&&ttsFiles.every(x=>existsSync(join(ttsDir,x)))
  const ttsMelo=library&&['model.onnx','lexicon.txt','tokens.txt'].every(x=>existsSync(join(meloTtsDir,x)))
  const ttsVoices=[
    ...(ttsMelo?[{id:'melo',label:'MeloTTS · 中文女声'}]:[]),
    ...(ttsQuality?[{id:'kokoro:33',label:'Kokoro · 中文女声 051'},{id:'kokoro:13',label:'Kokoro · 中文女声 019'},{id:'kokoro:59',label:'Kokoro · 中文男声 010'},{id:'kokoro:67',label:'Kokoro · 中文男声 025'},{id:'kokoro:3',label:'Kokoro · 原中文女声 001'}]:[]),
    ...(ttsFast?[{id:'fast',label:'AISHELL3 · 低延迟中文'}]:[])
  ]
  const defaultVoice=process.env.DP_VOICE_TTS==='fast'&&ttsFast?'fast':ttsMelo?'melo':ttsQuality?'kokoro:33':'fast'
  return {
    asr:library&&existsSync(join(modelRoot,'silero_vad.onnx'))&&(bilingualAvailable()||zh25Available()),
    asrZh25:library&&zh25Available(),
    tts:ttsFast||ttsQuality||ttsMelo,ttsFast,ttsQuality,ttsMelo,ttsVoices,defaultVoice,
    device:'CPU',
    finalAsr:qwenReady()?'qwen3':'zipformer',
    asrModel:qwenReady()?'Qwen3-ASR 0.6B · Zipformer 实时草稿 + Silero VAD':useZh25()?'Zipformer Small CTC 普通话 INT8 2025-04-01 + Silero VAD':'Zipformer Small 中英双语 INT8 + Silero VAD',
    ttsModel:defaultVoice==='melo'?'MeloTTS 中文/英文（44.1 kHz）':defaultVoice.startsWith('kokoro')?'Kokoro 82M v1.1-zh INT8（24 kHz）':'AISHELL3 VITS 低延迟中文（8 kHz）'
  }
}
export const recognizerConfig={
  featConfig:{sampleRate,featureDim:80},
  modelConfig:{
    transducer:{
      encoder:join(asrDir,asrFiles[0]),decoder:join(asrDir,asrFiles[1]),joiner:join(asrDir,asrFiles[2])
    },
    tokens:join(asrDir,'tokens.txt'),numThreads:2,provider:'cpu',debug:false
  },
  decodingMethod:'greedy_search',
  enableEndpoint:false
}
export function selectedRecognizerConfig(){
  if(!useZh25())return recognizerConfig
  return {
    featConfig:{sampleRate,featureDim:80},
    modelConfig:{zipformer2Ctc:{model:join(zhAsrDir,'model.int8.onnx')},tokens:join(zhAsrDir,'tokens.txt'),numThreads:2,provider:'cpu',debug:false},
    decodingMethod:'greedy_search',enableEndpoint:false
  }
}
export const vadConfig={
  sileroVad:{
    model:join(modelRoot,'silero_vad.onnx'),threshold:0.5,minSilenceDuration:0.65,
    minSpeechDuration:0.16,windowSize:512,maxSpeechDuration:24
  },
  sampleRate,numThreads:1,provider:'cpu',debug:false
}
export const ttsConfig={
  model:{
    kokoro:{
      model:join(ttsDir,'model.int8.onnx'), voices:join(ttsDir,'voices.bin'),
      tokens:join(ttsDir,'tokens.txt'),lexicon:[join(ttsDir,'lexicon-us-en.txt'),join(ttsDir,'lexicon-zh.txt')].join(','),
      lengthScale:1
    },
    numThreads:Math.max(2,Math.min(4,availableParallelism()-2)),provider:'cpu',debug:false
  },
  maxNumSentences:1,silenceScale:0.8,
  ruleFsts:['date-zh.fst','number-zh.fst','phone-zh.fst'].filter(f=>existsSync(join(ttsDir,f))).map(f=>join(ttsDir,f)).join(',')
}
export const meloTtsConfig={
  model:{
    vits:{model:join(meloTtsDir,'model.onnx'),lexicon:join(meloTtsDir,'lexicon.txt'),tokens:join(meloTtsDir,'tokens.txt')},
    numThreads:Math.max(2,Math.min(4,availableParallelism()-2)),provider:'cpu',debug:false
  },
  maxNumSentences:1,silenceScale:0.8,
  ruleFsts:['date.fst','number.fst','phone.fst'].filter(f=>existsSync(join(meloTtsDir,f))).map(f=>join(meloTtsDir,f)).join(',')
}
export const fastTtsConfig={
  model:{
    vits:{model:join(fastTtsDir,'model.onnx'),lexicon:join(fastTtsDir,'lexicon.txt'),tokens:join(fastTtsDir,'tokens.txt')},
    numThreads:2,provider:'cpu',debug:false
  },
  maxNumSentences:1,silenceScale:0.2,
  ruleFsts:['date.fst','number.fst','phone.fst'].filter(f=>existsSync(join(fastTtsDir,f))).map(f=>join(fastTtsDir,f)).join(',')
}
