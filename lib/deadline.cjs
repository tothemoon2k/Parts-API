function withinDeadline(task,{deadline,controller}){
  let timer;
  const timeout=new Promise((_,reject)=>{
    timer=setTimeout(()=>{const e=Error('Lookup deadline exceeded');e.code='DEADLINE_EXCEEDED';controller.abort(e);reject(e);},Math.max(0,deadline-performance.now()));
  });
  return Promise.race([Promise.resolve(task),timeout]).finally(()=>clearTimeout(timer));
}
module.exports={withinDeadline};
