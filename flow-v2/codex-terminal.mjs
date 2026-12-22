import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import {codexTerminalCommand,prepareCodexTerminal} from './codex-backend.mjs'

const require=createRequire(new URL('./codex-terminal/package.json',import.meta.url))
const backlogLimit=256*1024

export function codexTerminal(){
  let current
  let sockets
  const info=()=>current&&!current.ended?current.info:null

  async function open(config,options){
    if(info()){
      if(info().modelSource!==config.modelSource)throw Error('请先在当前 Codex 会话输入 /exit，再切换模型接入。')
      return info()
    }
    let pty,protocol
    try{
      pty=require('node-pty')
      protocol=require('ws')
    }catch{throw Error('缺少本机终端组件。请完整覆盖离线更新包，并使用随安装包提供的 Node.js。')}
    const {command,args,env}=await codexTerminalCommand(config,options.signal)
    const paths=await prepareCodexTerminal(options)
    options.signal?.throwIfAborted()
    sockets??=new protocol.WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:65536})
    let child
    try{child=pty.spawn(command,args,{cwd:paths.directory,env,name:'xterm-256color',cols:100,rows:30})}
    catch(error){throw Error('无法启动 Codex CLI：'+error.message)}
    const terminal={child,info:{id:randomUUID(),modelSource:config.modelSource,...paths},peers:new Set(),backlog:'',ended:null}
    current=terminal
    function output(event){
      const packet=JSON.stringify(event)
      for(const peer of terminal.peers){
        if(peer.readyState!==1)continue
        if(peer.bufferedAmount>1024*1024){peer.terminate();continue}
        peer.send(packet)
      }
    }
    child.onData(data=>{
      terminal.backlog=(terminal.backlog+data).slice(-backlogLimit)
      output({type:'data',data})
    })
    child.onExit(({exitCode})=>{
      terminal.ended={type:'exit',code:exitCode}
      output(terminal.ended)
      for(const peer of terminal.peers)peer.close()
    })
    return terminal.info
  }

  function attach(server){
    server.on('upgrade',(req,socket,head)=>{
      const host='127.0.0.1:'+req.socket.localPort
      const origin='http://'+host
      if(req.headers.host!==host||req.headers.origin!==origin){socket.destroy();return}
      let url
      try{url=new URL(req.url,origin)}catch{socket.destroy();return}
      const terminal=current
      if(url.pathname!=='/codex/terminal/socket'||!sockets||!terminal||
        url.searchParams.get('id')!==terminal.info.id){socket.destroy();return}
      sockets.handleUpgrade(req,socket,head,peer=>{
        terminal.peers.add(peer)
        peer.on('error',()=>peer.terminate())
        peer.on('close',()=>terminal.peers.delete(peer))
        if(terminal.backlog)peer.send(JSON.stringify({type:'data',data:terminal.backlog}))
        if(terminal.ended){peer.send(JSON.stringify(terminal.ended));peer.close();return}
        peer.on('message',message=>{
          if(terminal.ended)return
          try{
            const event=JSON.parse(message.toString())
            if(event.type==='input'&&typeof event.data==='string')terminal.child.write(event.data)
            if(event.type==='resize'&&Number.isInteger(event.cols)&&Number.isInteger(event.rows)&&
              event.cols>=2&&event.cols<=500&&event.rows>=2&&event.rows<=200)
              terminal.child.resize(event.cols,event.rows)
          }catch{peer.close(1008,'Invalid terminal event')}
        })
      })
    })
    server.once('close',()=>{
      if(current&&!current.ended)try{current.child.kill()}catch{}
      for(const peer of sockets?.clients??[])peer.terminate()
      sockets?.close()
    })
  }
  return {attach,info,open}
}
