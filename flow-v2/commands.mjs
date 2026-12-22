export function directoryQuery(text){
 const s=text.trim().replace(/[。！？?]+$/u,'').replace(/^(?:请|麻烦)?\s*(?:帮我)?\s*/u,'')
 const match=s.match(/^(?:查(?:看)?(?:一下)?|查询|看(?:一看|一下|看)?|列出|显示|浏览)?\s*[:：]?\s*(.*?)\s*(?:里面的?|里的?|下面的?|下的?|中的?|的)?\s*(有(?:哪些|什么|几个)|包含(?:哪些|什么))?\s*(?:所有|全部)?\s*(文件和文件夹|文件夹和文件|文件夹|子文件夹|子目录|目录|文件)\s*吧?$/u)
 if(!match)return null
 const location=match[1].trim().replace(/^["'“「](.+)["'”」]$/u,'$1')
 const foldersOnly=/^(?:文件夹|子文件夹|子目录|目录)$/u.test(match[3])
 if(!location&&!foldersOnly&&!match[2])return null
 if(/^(?:当前|这个|本)?工作区(?:根(?:目录)?)?$/u.test(location))return {scope:'workspace',foldersOnly}
 if(/^(?:当前|这个|本)?(?:修改草稿|草稿|副本)(?:根(?:目录)?)?$/u.test(location))return {scope:'draft',foldersOnly}
 if(!location||/^(?:当前|这个|本|我的)?(?:项目|工程|源代码|DomainPilot)(?:根(?:目录)?)?$/iu.test(location))
  return {scope:'project',foldersOnly}
 if(/^(?:[a-z]:[\\/]|\\\\[^\\]+\\|\/).*$/iu.test(location))
  return {scope:'path',path:location,foldersOnly}
 return null
}

export function emptyFileRequest(text){
 const s=text.trim().replace(/[。！？?]+$/u,'')
 const match=s.match(/^(?:请|麻烦)?\s*(?:帮我|给我)?\s*(?:在\s*((?:当前|本)?(?:工作区|草稿|副本)|(?:当前|本)?项目(?:根目录)?)(?:里|中|下)?\s*)?(?:新建|创建)\s*(?:一个|一份)?\s*(?:空白?的?)?\s*(?:文件\s*[:：]?\s*)?(.+?)\s*(?:吧)?$/u)
 if(!match)return null
 const [,location='',value]=match
 const path=value.replace(/\s*(?:这个)?文件$/u,'').trim()
 const name=path.match(/^["'“「\x60](.+)["'”」\x60]$/u)?.[1]??path
 const absolute=/^(?:[a-z]:[\\/]|\\\\[^\\]+\\|\/)/iu.test(name)
 if(name===path&&(/^(?:工作流|流程)(?!\.)|然后|并且|并写|并在|并添加|里面|内容是|内容为|写入/u.test(name)||
   (!absolute&&/\s/u.test(name))))return null
 if(/[:：<>"|?*\x00-\x1f，,；;。]/u.test(name.replace(/^[a-z]:(?=[\\/])/i,''))||
   !/[\\/a-z0-9_\p{L}-]\.[a-z0-9_+-]+$/iu.test(name))return null
 return {path:name,scope:location.endsWith('工作区')?'workspace':/(?:草稿|副本)$/u.test(location)?'draft':'project'}
}

export function diff(a,b){
 const x=a==null?[]:a.split('\n'),y=b==null?[]:b.split('\n')
 if(a===b)return x.map((line,i)=>({line,a:i+1,b:i+1,mode:''}))
 const rows=[]
 let i=0,j=0
 const max=x.length*y.length
 if(max>2500000){
  while(i<x.length&&x[i]===y[i]){rows.push({a:i+1,b:i+1,line:x[i],mode:''});i++}
  j=i
  let tail=0
  while(x.length-tail>i&&y.length-tail>j&&x.at(-1-tail)===y.at(-1-tail))tail++
  while(i<x.length-tail)rows.push({a:i+1,line:x[i++],mode:'del'})
  while(j<y.length-tail)rows.push({b:j+1,line:y[j++],mode:'ins'})
  while(i<x.length)rows.push({a:i+1,b:++j,line:x[i++],mode:''})
  return rows
 }
 const m=Array.from({length:x.length+1},()=>new Uint32Array(y.length+1))
 for(let r=x.length-1;r>=0;r--)for(let c=y.length-1;c>=0;c--)m[r][c]=x[r]===y[c]?1+m[r+1][c+1]:Math.max(m[r+1][c],m[r][c+1])
 while(i<x.length||j<y.length){
 if(i<x.length&&j<y.length&&x[i]===y[j])rows.push({a:i+1,b:++j,line:x[i++],mode:''})
 else if(i<x.length&&(j===y.length||m[i+1][j]>=m[i][j+1]))rows.push({a:i+1,line:x[i++],mode:'del'})
 else rows.push({b:j+1,line:y[j++],mode:'ins'})
 }
 return rows
}
export function interpret(text,nodes){
 const s=text.trim().replace(/[“”「」"']/g,'').replace(/[。！]$/,'')
 const lookup=q=>nodes.find(n=>n.title===q||n.id===q)
 const ordered=nodes.filter(n=>s.includes(n.title)).sort((a,b)=>s.indexOf(a.title)-s.indexOf(b.title))
 const n=ordered[0]
 if(/^(停止|终止|中止)$/.test(s))return {op:'stop'}
 if(/^(继续|继续执行|恢复运行)$/.test(s))return {op:'resume'}
 if(/^(暂停|暂停运行)$/.test(s))return {op:'pause'}
 if(/^(撤销|回退)$/.test(s))return {op:'undo'}
 if(/^(重做|恢复编辑)$/.test(s))return {op:'redo'}
 if(/^(?:请|帮我|麻烦)?(?:开始|运行|执行|开始运行|开始执行)(?:一下)?(?:工作流|流程|工作)?(?:吧)?$/.test(s))return {op:'run'}
 if(/^(查看|列出|查询|显示)?(全部|所有)?(节点|工作流|节点列表|流程)$/.test(s))return {op:'list'}
 if(/^(?:新建|创建|构建|搭建)(?:一个)?(?:工作流|流程)\s*[:：]?\s*(.+)/.test(s))return {op:'create',names:RegExp.$1.split(/\s*(?:→|->|，|,|、|然后)\s*/).filter(Boolean)}
 if(/^(查看|打开|比较|显示)?(版本|文件|代码差异|修改记录|历史版本|文件差异)$/.test(s))return {op:'files'}
 if(/^(?:请|帮我|麻烦)?(?:把|将)?(.+?)(?:改名为|改名成|重命名为|更名为|改成|改为)\s*(.+)$/.test(s)){
 const [,original,title]=s.match(/^.*?(?:把|将)?(.+?)(?:改名为|改名成|重命名为|更名为|改成|改为)\s*(.+)$/)
 const target=lookup(original.replace(/节点$/,''))||n
 if(target&&!/毫秒|\d秒|ms/.test(title))return {op:'rename',n:target,title}
 }
 if(/断点/.test(s))return {op:'break',n,disable:/取消|移除|清除|去掉/.test(s)}
 if(/^(?:请|帮我)?(?:删除|移除|去掉)/.test(s))return {op:'omit',n}
 if(/^(连接|断开|连线)/.test(s))return {op:s.startsWith('断开')?'unlink':'link',n,to:ordered[1]}
 if(/(?:添加|插入|增加|新增|加一个|加个)/.test(s)&&(n||/节点|步骤|流程/.test(s))){
 const title=s.split(/添加|插入|增加|新增|加一个|加个/).at(-1).replace(/^(?:一个|名为|节点|叫做|叫|\s)+/,'').replace(/(?:节点|步骤)$/,'').trim()
 return {op:'insert',n,before:/之前|前面|前(?:加|插|添)/.test(s),to:/之间/.test(s)?ordered[1]:null,title,kind:/审批|确认|人工/.test(title)?'gate':/AI|分析|评估|模型|检查|审查/i.test(title)?'note':'print'}
 }
 if(n&&/展开|进入|细看|打开/.test(s))return {op:'enter',n}
 if(n&&/查看|查询|打印|输入|输出|状态|日志|显示/.test(s))return {op:'show',n}
 if(/^(?:返回|上一级|返回上一级)$/.test(s))return {op:'back'}
 if(/排查|诊断|故障追溯|提前灭|为什么.{0,8}(?:灭|亮|报警)|报文超时/.test(s))return {op:'trace'}
 return {op:'ask'}
}
