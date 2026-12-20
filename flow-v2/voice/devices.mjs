import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const exec=promisify(execFile)
let cached,checkedAt=0
export async function speechDevices(){
  if(cached&&Date.now()-checkedAt<15000)return cached
  let adapters=[]
  try{
    const {stdout}=await exec('nvidia-smi',['--query-gpu=name,memory.total,memory.free','--format=csv,noheader,nounits'],{timeout:2000,windowsHide:true})
    adapters=stdout.trim().split(/\r?\n/).filter(Boolean).map(line=>{
      const [name,total,free]=line.split(',').map(part=>part.trim())
      return {name,memoryMiB:Number(total),freeMiB:Number(free)}
    }).filter(item=>item.name&&Number.isFinite(item.memoryMiB)&&Number.isFinite(item.freeMiB))
  }catch{}
  // Hardware detection alone cannot make the installed CPU-only native add-on run CUDA.
  cached={adapters,gpuDetected:adapters.length>0,gpuAvailable:false,automatic:'cpu',
    reason:adapters.length?'已检测到 NVIDIA GPU。当前语音原生运行库仅支持 CPU，需单独接入并验证 GPU 后端。':'未检测到可用 NVIDIA CUDA 设备，使用 CPU。'}
  checkedAt=Date.now()
  return cached
}

