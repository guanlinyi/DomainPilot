export const palette={start:'#8fcbbb',doc:'#a0b8d8',spec:'#b0aed3',arch:'#b0aed3',case:'#c7b38e',code:'#a0b8d8',test:'#8fcbbb',end:'#b2bac4',print:'#a0b8d8',gate:'#c7b38e',note:'#b0aed3',trace:'#a0b8d8'}
const definitions=[
 ['start','需求输入','用户指令','识别功能与约束','业务目标'],
 ['doc','需求分析','业务目标','整理需求与边界','结构化需求'],
 ['arch','架构设计','结构化需求','约定接口和状态','架构方案'],
 ['spec','验收设计','业务目标','定义通过条件','验收标准'],
 ['case','测试用例','验收标准','整理场景与边界值','用例清单'],
 ['code','代码实现','架构方案','生成控制器源码','控制程序'],
 ['test','软件验证','控制程序、测试用例','独立运行软件用例','测试报告'],
 ['end','交付审查','测试报告','汇总证据和待办','交付清单']
]
export function node(id,kind,title,input,operation,output){
 return {id,kind,title,input,operation,output,status:'idle',children:[],log:[],evidence:'',breakpoint:false}
}
export function initial(){
 return {nodes:definitions.map(([id,...rest])=>node(id,id,...rest)),edges:'start-doc start-spec doc-arch spec-case arch-code case-test code-test test-end'.split(' ').map(x=>x.split('-'))}
}
export function chain(nodes){return {nodes,edges:nodes.slice(1).map((n,i)=>[nodes[i].id,n.id])}}
export function traceGraph(rows){
 return chain(rows.map(r=>({...r,kind:'trace',verdict:r.status,status:'idle',log:[],children:traceGraph(r.children||[]).nodes})))
}
export function order(g){
 const ids=g.nodes.map(n=>n.id)
 if(new Set(ids).size!==ids.length||g.edges.some(e=>e.length!==2||e.some(id=>!ids.includes(id))))throw Error('节点编号重复或连线缺少端点。')
 const sorted=[]
 const candidates=g.nodes.slice()
 // Older saved graphs listed acceptance before architecture. Prefer the design
 // branch when both are ready, without overriding explicit dependencies.
 const a=candidates.findIndex(n=>n.id==='arch'&&n.kind==='arch')
 const b=candidates.findIndex(n=>n.id==='spec'&&n.kind==='spec')
 if(a>b&&b>=0)candidates.splice(b,0,...candidates.splice(a,1))
 for(let i=0;i<ids.length;i++){
 const n=candidates.find(x=>!sorted.includes(x)&&g.edges.every(([a,b])=>b!==x.id||sorted.some(t=>t.id===a)))
 if(!n)throw Error('连线会形成循环。请换一个下游节点。')
 sorted.push(n)
 }
 return sorted
}
export function link(g,a,b){
 if(!g.edges.some(e=>e[0]===a&&e[1]===b))g.edges.push([a,b])
 order(g)
}
export function insert(g,n,after,before){
 if(g.nodes.length>=32)throw Error('本层已达到 32 个节点。')
 g.nodes.push(n)
 if(after){
 const next=g.edges.filter(([a,b])=>a===after&&(!before||b===before))
 g.edges=g.edges.filter(e=>!next.includes(e))
 g.edges.push([after,n.id],...next.map(e=>[n.id,e[1]]))
 }else if(before){
 const prev=g.edges.filter(e=>e[1]===before)
 g.edges=g.edges.filter(e=>!prev.includes(e))
 g.edges.push(...prev.map(e=>[e[0],n.id]),[n.id,before])
 }
 order(g)
}
export function omit(g,id){
 const from=g.edges.filter(e=>e[1]===id),to=g.edges.filter(e=>e[0]===id)
 g.edges=g.edges.filter(e=>!e.includes(id))
 g.nodes=g.nodes.filter(n=>n.id!==id)
 for(const [a] of from)for(const [,b] of to)link(g,a,b)
}
// Node dimensions also define the card box in style.css.
export const W=220,H=142,DX=284,DY=194
export function arrange(g){
 const basic=g.nodes.length===8&&definitions.every(d=>g.nodes.some(n=>n.id===d[0]))&&JSON.stringify(g.edges)===JSON.stringify(initial().edges)
 const pos={},ranks={},columns=[]
 const sorted=order(g)
 const linear=sorted.length>=6&&g.edges.length===sorted.length-1&&
 sorted.slice(1).every((n,i)=>g.edges.some(([a,b])=>a===sorted[i].id&&b===n.id))
 if(basic){
 for(const [i,ids] of [['start'],['doc','spec'],['arch','case'],['code','test'],['end']].entries()){
 ids.forEach((id,j)=>pos[id]={x:i*DX,y:ids.length===1?DY/2:j*DY})
 }
 }else if(linear){
 // Fold long chains into columns. Alternating vertical direction keeps
 // every inter-column connection moving to the right.
 const rows=sorted.length<=12?2:Math.ceil(Math.sqrt(sorted.length/3))
 sorted.forEach((n,i)=>{
 const column=Math.floor(i/rows),offset=i%rows
 pos[n.id]={x:column*DX,y:(column%2?rows-1-offset:offset)*DY}
 })
 }else{
 for(const n of sorted){
 const rank=Math.max(0,...g.edges.filter(e=>e[1]===n.id).map(e=>ranks[e[0]]+1))
 ranks[n.id]=rank
 ;(columns[rank]??=[]).push(n.id)
 }
 const rows=Math.max(1,...columns.map(c=>c.length))
 columns.forEach((col,i)=>col.forEach((id,j)=>pos[id]={x:i*DX,y:(j+(rows-col.length)/2)*DY}))
 }
 for(const n of g.nodes)if(n.xy)pos[n.id]={...n.xy}
 return pos
}
export function wire(p,q){
 const x=p.x+W,y=p.y+H/2,u=q.x,v=q.y+H/2
 if(Math.abs(p.x-q.x)<W*.45){
 const sx=p.x+W/2,tx=q.x+W/2
 if(p.y===q.y)return arrow(tx,q.y,0,1)+' M'+sx+' '+p.y+' C'+sx+' '+(p.y-42)+' '+tx+' '+(q.y-42)+' '+tx+' '+q.y
 const dir=q.y>p.y?1:-1,A=p.y+(dir>0?H:0),B=q.y+(dir>0?0:H)
 const d=Math.min(42,Math.max(18,Math.abs(B-A)*.55))
 return arrow(tx,B,0,dir)+' M'+sx+' '+A+' C'+sx+' '+(A+dir*d)+' '+tx+' '+(B-dir*d)+' '+tx+' '+B
 }
 if(u<x){
 const mid=Math.max(y,v)+H*.8
 return arrow(u,v,1,0)+' M'+x+' '+y+' C'+(x+60)+' '+y+' '+(x+60)+' '+mid+' '+x+' '+mid+' L'+u+' '+mid+' C'+(u-60)+' '+mid+' '+(u-60)+' '+v+' '+u+' '+v
 }
 const d=Math.max(26,(u-x)*.52)
 return arrow(u,v,1,0)+' M'+x+' '+y+' C'+(x+d)+' '+y+' '+(u-d)+' '+v+' '+u+' '+v
}
// Draw a small open arrow just before the receiving port. The main path
// still runs exactly between the two card ports.
function arrow(x,y,dx,dy){
 const tipX=x-6*dx,tipY=y-6*dy
 const backX=tipX-7*dx,backY=tipY-7*dy
 return 'M'+(backX+3.5*dy)+' '+(backY-3.5*dx)+' L'+tipX+' '+tipY+' L'+(backX-3.5*dy)+' '+(backY+3.5*dx)
}
export function requireFlow(g){
 order(g)
 if(!g.nodes.length)throw Error('请先添加一个节点。')
 const needs={doc:['start'],spec:['start'],arch:['doc'],case:['spec'],code:['arch'],test:['code','case'],end:['test']}
 const upstream=id=>g.edges.filter(e=>e[1]===id).flatMap(e=>[e[0],...upstream(e[0])])
 for(const n of g.nodes)for(const id of needs[n.id]||[])if(!upstream(n.id).includes(id))throw Error(n.title+' 缺少上游的“'+definitions.find(d=>d[0]===id)[1]+'”。请撤销或重新连接。')
}
