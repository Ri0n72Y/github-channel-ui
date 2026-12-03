// Structural checks only, deliberately not a claim of complete pixel decoding.
export const IMAGE_LIMIT=1048576
const invalid=()=>{throw Error('图片格式、尺寸或完整性无法核验；仅支持有界 JPG 和静态 WebP')}
function dimensions(w,h){if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>4096||h>4096||w*h>16000000)invalid()}
function jpeg(b){
 if(b.length<16||b[0]!==255||b[1]!==216)invalid()
 let i=2,frame=null,scans=0,quant=new Set(),huffman=new Set(),restart=0
 while(i<b.length){
  if(b[i++]!==255)invalid()
  while(b[i]===255)i++
  const marker=b[i++]
  if(marker===217){if(i!==b.length||!frame||!scans)return invalid();return}
  if(i+2>b.length||marker===216||marker===0||marker>=208&&marker<=215)invalid()
  const len=b.readUInt16BE(i),end=i+len,start=i+2
  if(len<2||end>b.length)invalid()
  if(marker===192||marker===194){
   if(frame||len<11||b[start]!==8)invalid()
   dimensions(b.readUInt16BE(start+3),b.readUInt16BE(start+1))
   const n=b[start+5],components=new Map()
   if(![1,3].includes(n)||len!==8+3*n)invalid()
   for(let j=start+6;j<end;j+=3){const id=b[j],sampling=b[j+1],q=b[j+2];if(components.has(id)||!(sampling>>4)||!(sampling&15)||(sampling>>4)>4||(sampling&15)>4||q>3)invalid();components.set(id,q)}
   frame={components,progressive:marker===194}
  }else if(marker===219){
   for(let j=start;j<end;){const p=b[j]>>4,id=b[j++]&15,count=p===0?64:p===1?128:0;if(!count||id>3||j+count>end)invalid();for(let k=0;k<count;k+=p?2:1)if((p?b.readUInt16BE(j+k):b[j+k])===0)invalid();quant.add(id);j+=count}
  }else if(marker===196){
   for(let j=start;j<end;){const t=b[j++];if((t>>4)>1||(t&15)>3||j+16>end)invalid();let n=0,space=1;for(let k=0;k<16;k++){space=space*2-b[j+k];if(space<0)invalid();n+=b[j+k]}j+=16;if(!n||n>256||j+n>end)invalid();huffman.add(t);j+=n}
  }else if(marker===221){if(len!==4)invalid();restart=b.readUInt16BE(start)}
  else if(marker===218){
   if(!frame||len<8)invalid()
   const n=b[start],ids=new Set()
   if(!n||n>frame.components.size||len!==6+2*n)invalid()
   const ss=b[end-3],se=b[end-2],approx=b[end-1]
   if(!frame.progressive&&(ss!==0||se!==63||approx!==0)||frame.progressive&&(ss>se||se>63||ss===0&&se!==0||ss!==0&&n!==1||(approx>>4)>13||(approx&15)>13))invalid()
   for(let j=start+1;j<end-3;j+=2){const id=b[j],tables=b[j+1];if(ids.has(id)||!frame.components.has(id)||!quant.has(frame.components.get(id))||(!frame.progressive||ss===0)&&!huffman.has(tables>>4)||(!frame.progressive||ss!==0)&&!huffman.has(16+(tables&15)))invalid();ids.add(id)}
   i=end;let entropy=0,nextRestart=0
   while(i<b.length){
    if(b[i]!==255){i++;entropy++;continue}
    const at=i++;while(b[i]===255)i++
    if(b[i]===0){i++;entropy++;continue}
    if(b[i]>=208&&b[i]<=215){if(!restart||b[i]!==208+nextRestart)invalid();nextRestart=(nextRestart+1)%8;i++;continue}
    i=at;break
   }
   if(!entropy||i>=b.length)invalid()
   scans++;continue
  }else if(!(marker>=224&&marker<=239)&&marker!==254)invalid()
  i=end
 }
 invalid()
}
function webp(b){
 if(b.length<22||b.toString('ascii',0,4)!=='RIFF'||b.readUInt32LE(4)!==b.length-8||b.toString('ascii',8,12)!=='WEBP')invalid()
 // Only simple single-frame VP8 or VP8L is supported; reject extended/animated containers.
 const type=b.toString('ascii',12,16),size=b.readUInt32LE(16),end=20+size
 if(end+(size&1)!==b.length||size&1&&b[end]!==0)invalid()
 if(type==='VP8 '){
  if(size<12)invalid()
  const tag=b.readUIntLE(20,3),partition=tag>>>5
  if(tag&1||((tag>>1)&7)>3||!(tag&16)||!partition||partition>=size-10||b.readUIntBE(23,3)!==0x9d012a)invalid()
  dimensions(b.readUInt16LE(26)&0x3fff,b.readUInt16LE(28)&0x3fff)
 }else if(type==='VP8L'){
  if(size<8||b[20]!==0x2f)invalid()
  const bits=b.readUInt32LE(21)
  if(bits>>>29)invalid()
  dimensions((bits&0x3fff)+1,((bits>>>14)&0x3fff)+1)
 }else invalid()
}
export function profileImageBytes(value,format){
 if(typeof value!=='string'||!value.length||value.length>Math.ceil(IMAGE_LIMIT/3)*4||!['jpg','webp'].includes(format))invalid()
 const b=Buffer.from(value,'base64')
 if(!b.length||b.length>IMAGE_LIMIT||b.toString('base64')!==value)invalid()
 if(format==='jpg')jpeg(b);else webp(b)
 return b
}
