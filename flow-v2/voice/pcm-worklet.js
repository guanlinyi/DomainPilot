// Runs only after the user enables the microphone. The audio input is
// intentionally not connected to audible monitor output.
class DomainPilotPcm extends AudioWorkletProcessor{
  constructor(){
    super()
    this.out=new Int16Array(1600)
    this.n=0
    this.sum=0
    this.count=0
    this.phase=0
  }
  process(inputs,outputs){
    const mono=inputs[0]?.[0]
    if(mono){
      for(let i=0;i<mono.length;i++){
        this.sum+=mono[i]
        this.count++
        this.phase+=16000
        if(this.phase>=sampleRate){
          this.phase-=sampleRate
          this.out[this.n++]=Math.round(Math.max(-1,Math.min(1,this.sum/this.count))*32767)
          this.sum=0;this.count=0
          if(this.n===this.out.length){
            this.port.postMessage(this.out.buffer,[this.out.buffer])
            this.out=new Int16Array(1600);this.n=0
          }
        }
      }
    }
    for(const output of outputs)for(const channel of output)channel.fill(0)
    return true
  }
}
registerProcessor('domainpilot-pcm',DomainPilotPcm)
