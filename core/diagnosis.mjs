// Capture observed deviations before suggesting a check. A mismatch is not proof of a cause.
const fields={on:'灯光命令',fault:'异常报警',nextExitAt:'退出计时起点',since:'照度计时起点'}
const fmt=v=>typeof v==='boolean'?(v?'是':'否'):v===-1?'未计时':v+' ms'
export function diagnose(v){
 if(v.passed)return null
 if(v.error)return {kind:'execution',summary:'控制器未能完成检查。'+v.error,action:'先修复表达式或输出格式，再运行全部场景。'}
 for(const test of v.tests){
 if(test.passed)continue
 const rows=test.rows??test.expected.map((expected,i)=>({expected,actual:test.actual[i]}))
 for(const [index,{expected:e,actual:a}] of rows.entries()){
 const diff=Object.keys(fields).filter(k=>k in e&&e[k]!==a[k])
 if(!diff.length)continue
 const previous=rows[index-1]
 const prev=rows[index].previous??previous?.actual
 const isLux='lux' in e
 const item=isLux?e.lux+' lx':e.reverse?'倒挡':'非倒挡'
 const kind=!e.valid||diff.includes('fault')?'validity':diff.includes('on')?'switch':'timer'
 const action={
 validity:'只改变信号有效性，复查失效时的输出和有效性恢复后的第一步。',
 switch:'固定输入条件，复查切换前一毫秒、切换时刻和重新计时。',
 timer:'核对计时起点是否被意外刷新，再验证中途撤销和重新触发。'
 }[kind]
 const observed=diff.map(k=>fields[k]+'（'+k+'）预期 '+fmt(e[k])+'，实际 '+fmt(a[k])).join('。')
 const summary=test.name+'，第 '+((rows[index].index??index)+1)+' 个采样点（'+e.now+' ms），'+item+'，信号'+(e.valid?'有效':'无效')+'。'+observed+'。'
 const prior=prev?'上一步'+(prev.on?'亮灯':'灭灯')+'，计时起点为 '+fmt(prev.since??prev.nextExitAt)+'。':'场景初始状态，灯灭，未计时。'
 return {kind,summary,prior,action,diff,scenario:test.name,index:rows[index].index??index,now:e.now,expected:e,actual:a}
 }
 }
 return {kind:'unknown',summary:'验证结果不完整。',action:'检查测试输入和返回记录。'}
}
export function repairStep(diagnosis,attempt,max){
 const retry=attempt<max
 const note=[diagnosis.summary,diagnosis.prior,diagnosis.action].filter(Boolean).join(' ')
 return {diagnosis,retry,note,decision:retry?'将差异交给模型修正，随后重跑全部场景。':'本轮已停止，保留失败记录，未通过验收。'}
}
