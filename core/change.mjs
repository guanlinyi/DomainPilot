// Four observations per point: baseline contract, baseline execution, new contract, new execution.
// Keep review separate from verification. No candidate execution means no pass.
export function compareTraces(groups,{same,label}){
 if(!groups.length)throw Error('缺少变更验证场景')
 let verified=true,validBase=true,preview=null,first=null,total=0
 const results=groups.map(({name,points})=>{
 if(!points.length)throw Error('缺少检查点')
 const rows=points.map(({ms,input,oldSpec,before,expected,actual})=>{
 if(!before||!expected||!oldSpec)throw Error('缺少预期或旧版结果')
 const pending=actual==null
 if(preview!==null&&preview!==pending)throw Error('缺少部分新版结果')
 preview=pending
 const baseline=same(before,oldSpec),changed=!same(before,expected)
 const passed=pending?null:same(actual,expected)
 if(!baseline)validBase=false
 if(passed!==true)verified=false
 total++
 const row={ms,input,before:label(before),expected:label(expected),actual:pending?'待运行':label(actual),changed,baseline,passed}
 if(changed&&!first)first={name,...row}
 return row
 })
 return {name,rows}
 })
 return {groups:results,validBase,passed:preview?null:validBase&&verified,total,first}
}
