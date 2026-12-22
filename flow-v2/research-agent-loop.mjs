// The transport interprets the model's reply. The loop executes the requested
// tools and gives their results back to the model for its next decision.
export async function runResearchAgent({messages,next,invoke,signal}){
  const history=[...messages]
  for(let round=0;;round++){
    signal.throwIfAborted()
    const {answer,calls,followup}=await next(history,round)
    if(!calls.length)return answer
    const results=[]
    for(const call of calls)results.push(await invoke(call?.name,call?.arguments))
    history.push(...followup(results))
  }
}
