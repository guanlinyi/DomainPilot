import {fork} from 'node:child_process'
import {fileURLToPath} from 'node:url'

/**
 * Native speech inference runs in independent Node processes. A bad model
 * file or long synthesis cannot block the domain-controller workflow server.
 */
export class SpeechWorker {
  constructor(){
    this.child=null
    this.pending=new Map()
    this.seq=0
  }
  ensure(){
    if(this.child?.connected)return this.child
    const child=fork(fileURLToPath(new URL('./model-worker.mjs',import.meta.url)),[],{
      execArgv:[],serialization:'advanced',stdio:['ignore','ignore','ignore','ipc'],
      windowsHide:true
    })
    this.child=child
    child.unref()
    child.channel?.unref()
    child.on('message',msg=>{
      const task=this.pending.get(msg.id)
      if(!task||task.child!==child)return
      this.pending.delete(msg.id)
      task.finish(msg.error?new Error(msg.error):null,msg.result)
    })
    const failed=()=>{
      if(this.child===child)this.child=null
      for(const [id,task] of this.pending){
        if(task.child!==child)continue
        this.pending.delete(id)
        task.finish(Error('本地语音进程退出，下一次请求将重新加载模型'))
      }
    }
    child.once('exit',failed)
    child.once('error',failed)
    return child
  }
  call(op,args={},options={}){
    if(options.signal?.aborted)return Promise.reject(Error('语音请求已取消'))
    if(this.pending.size>=8)return Promise.reject(Error('本地语音请求繁忙'))
    const child=this.ensure(),id=++this.seq
    return new Promise((resolve,reject)=>{
      let timer
      const finish=(error,result)=>{
        clearTimeout(timer)
        options.signal?.removeEventListener('abort',cancel)
        if(error)reject(error)
        else resolve(result)
      }
      const cancel=()=>{
        try{if(child.connected)child.send({op:'cancel',args:{id}})}catch{}
        this.pending.delete(id)
        finish(Error('语音请求已取消'))
      }
      this.pending.set(id,{child,finish})
      timer=setTimeout(()=>{
        this.pending.delete(id)
        finish(Error('本地语音执行超时，请重启语音会话'))
        // Only terminate this adapter's own child to avoid leaving native inference hung.
        try{child.kill()}catch{}
      },options.timeout??12000)
      options.signal?.addEventListener('abort',cancel,{once:true})
      child.send({id,op,args},error=>{
        if(error&&this.pending.delete(id))finish(error)
      })
    })
  }
  close(){
    try{this.child?.kill()}catch{}
    this.child=null
  }
}
