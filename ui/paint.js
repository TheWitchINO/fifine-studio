const PixelTools=(()=>{
  const empty=()=>Array.from({length:126},()=>[0,0,0]);
  const mix=(a,b,t)=>a.map((v,i)=>Math.round(v+(b[i]-v)*t));
  const tween=(a,b,n)=>Array.from({length:n},(_,i)=>a.map((p,j)=>mix(p,b[j],(i+1)/(n+1))));
  function draw(frame,tool,from,to,primary,second,size,opacity) {
    const out=frame.slice(), visited=new Set();
    const x=from%21,y=Math.floor(from/21),dx=to%21-x,dy=Math.floor(to/21)-y;
    const paint=(i,c)=>{out[i]=mix(frame[i],c,opacity/100);};
    if(tool==='bucket'){
      const stack=[from];
      while(stack.length){
        const i=stack.pop();
        if(visited.has(i) || frame[i].some((v,j)=>v!==frame[from][j]))continue;
        visited.add(i);
        paint(i,primary);
        if(i%21)stack.push(i-1);
        if(i%21!==20)stack.push(i+1);
        if(i>=21)stack.push(i-21);
        if(i<105)stack.push(i+21);
      }
    } else if(tool==='fill' || tool==='gradient'){
      for(let i=0;i<126;i++){
        const t=((i%21-x)*dx+(Math.floor(i/21)-y)*dy)/(dx*dx+dy*dy||1);
        paint(i,tool==='fill'?primary:mix(primary,second,Math.min(1,Math.max(0,t))));
      }
    } else {
      const radius=(size-1)/2;
      function stamp(cx,cy){
        for(let v=Math.max(0,cy-radius);v<=Math.min(5,cy+radius);v++){
          for(let u=Math.max(0,cx-radius);u<=Math.min(20,cx+radius);u++)
            paint(v*21+u,tool==='erase'?[0,0,0]:primary);
        }
      }
      if(tool==='rect'){
        for(let i=Math.min(x,x+dx);i<=Math.max(x,x+dx);i++){stamp(i,y);stamp(i,y+dy);}
        for(let j=Math.min(y,y+dy);j<=Math.max(y,y+dy);j++){stamp(x,j);stamp(x+dx,j);}
      }else{
        const steps=Math.max(1,Math.abs(dx),Math.abs(dy));
        for(let i=0;i<=steps;i++)stamp(x+Math.round(dx*i/steps),y+Math.round(dy*i/steps));
      }
    }
    return out;
  }
  return {draw,empty,tween};
})();
if(typeof module!=='undefined')module.exports=PixelTools;
