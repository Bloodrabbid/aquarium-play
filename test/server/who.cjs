// кто прячется под ярлыком: node who.cjs colony|world shot метка
const fs=require('fs');let s=fs.readFileSync('costmap.cjs','utf8');
s=s.replace("const lab=(o)=>{const t=[];","const lab=(o)=>{const t=[];if(o.isInstancedMesh||o.geometry.isInstancedBufferGeometry||1){const k=String(o.material.customProgramCacheKey?.()||'').slice(0,40);if(/^(shrimp|fur|cat)/.test(k)){let n='';for(let u=o;u&&u!==scene;u=u.parent)n+='<'+(u.name||u.userData.type||u.userData.animal||u.userData.id||'');return k.slice(0,10)+' '+(o.geometry.index?.count||o.geometry.attributes.position.count)/3+' ×'+(o.count??o.geometry.instanceCount)+n+' o'+o.renderOrder}}");
fs.writeFileSync('who_.cjs',s);E
