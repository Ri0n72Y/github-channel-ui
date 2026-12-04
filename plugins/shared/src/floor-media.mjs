// Shared, bounded Markdown media subset for Issue floors and Venture updates.
// No network, DOM or server dependency. Offsets always refer to the original body.
const MAX_READ=100000
const safeChars=/[\u0000-\u0020\u007f-\u009f\\]/u
export function safeFloorMedia(value){
  if(typeof value!=='string'||!/^https:\/\/[^/?#]/i.test(value)||safeChars.test(value))return null
  try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port?u.href:null}catch{return null}
}
// Reject the known upload UI without probing arbitrary image hosts or claiming MIME validity.
const uploadPageError='请复制上传后的 HTTPS 图片直链，不要使用图床上传页面。'
function knownUploadPage(value){
  const href=safeFloorMedia(value)
  if(!href)return false
  const u=new URL(href),host=u.hostname.replace(/\.$/,'')
  if(!['mini-tools.uk','www.mini-tools.uk'].includes(host))return false
  try{return /^\/upload\/*$/i.test(decodeURIComponent(u.pathname))}catch{return false}
}
const imageSource=value=>knownUploadPage(value)?null:safeFloorMedia(value)
export function videoSource(value){
  const href=safeFloorMedia(value)
  if(!href)return null
  const u=new URL(href),host=u.hostname,path=u.pathname
  if(['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(host)){
    let id
    if(host==='youtu.be')id=/^\/([A-Za-z0-9_-]{11})\/?$/.exec(path)?.[1]
    else if(path==='/watch'&&u.searchParams.getAll('v').length===1)id=u.searchParams.get('v')
    else if(!u.searchParams.has('v'))id=/^\/(?:shorts|embed)\/([A-Za-z0-9_-]{11})\/?$/.exec(path)?.[1]
    if(id&&!/%/.test(path)&&!/(?:^|[?&])v=[^&]*%/.test(u.search)&&/^[A-Za-z0-9_-]{11}$/.test(id)&&!(host==='youtu.be'&&u.searchParams.has('v')))
      return {kind:'embed',href,src:'https://www.youtube.com/embed/'+id+'?autoplay=0&playsinline=1'}
    return {kind:'link',href}
  }
  if(['bilibili.com','www.bilibili.com','player.bilibili.com'].includes(host)){
    const bv=/^BV[A-Za-z0-9]{10}$/
    const av=/^[1-9]\d{0,15}$/
    let bvid,aid
    const q=u.searchParams
    if(host==='player.bilibili.com'&&path==='/player.html'){
      if(q.getAll('bvid').length===1&&!q.has('aid'))bvid=q.get('bvid')
      if(q.getAll('aid').length===1&&!q.has('bvid'))aid=q.get('aid')
    }else if(host!=='player.bilibili.com'&&!q.has('bvid')&&!q.has('aid')){
      const match=/^\/video\/(BV[A-Za-z0-9]{10}|av[1-9]\d{0,15})\/?$/.exec(path)
      if(match){if(match[1].startsWith('BV'))bvid=match[1];else aid=match[1].slice(2)}
    }
    const part=q.has('p')?q.get('p'):'1'
    if(!/%/.test(path)&&!/(?:^|[?&])(?:aid|bvid|p)=[^&]*%/.test(u.search)&&(bvid&&bv.test(bvid)||aid&&av.test(aid))&&q.getAll('p').length<=1&&/^[1-9]\d{0,3}$/.test(part))
      return {kind:'embed',href,src:'https://player.bilibili.com/player.html?'+(bvid?'bvid='+bvid:'aid='+aid)+'&p='+part+'&autoplay=0'}
    return {kind:'link',href}
  }
  return /\.(?:mp4|webm|ogv)$/i.test(path)?{kind:'direct',href,src:href}:{kind:'link',href}
}
const escaped=(s,i)=>{let n=0;while(i>0&&s[--i]==='\\')n++;return n%2===1}
// Fence markers follow the supported paragraph/quote/list subset. Keep all
// original offsets, including CRLF. A quoted fence ends on leaving its quote.
function codeLines(body){
  const ranges=[];let start=0,fence=null
  for(const line of body.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g)||[]){
    if(!line)continue
    let content=line.replace(/[\r\n]+$/,'')
    let depth=0
    while(/^ {0,3}>[ \t]?/.test(content)){content=content.replace(/^ {0,3}>[ \t]?/,'');depth++}
    if(fence&&fence.depth!==depth)fence=null
    const list=/^ {0,3}(?:[-+*]|\d{1,9}[.)])[ \t]+/.exec(content)
    if(fence?.indent&&content.trim()&&!content.startsWith(' '.repeat(fence.indent)))fence=null
    const stripped=fence?.indent?content.slice(fence.indent):list?content.slice(list[0].length):content
    const marker=/^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(stripped)
    if(fence){
      ranges.push([start,start+line.length])
      if(marker&&marker[1][0]===fence.char&&marker[1].length>=fence.size&&!marker[2].trim())fence=null
    }else if(marker&&(marker[1][0]!=='\x60'||!marker[2].includes('\x60'))){
      fence={char:marker[1][0],size:marker[1].length,depth,indent:list?.[0].length??0};ranges.push([start,start+line.length])
    }
    start+=line.length
  }
  return ranges
}
function codeEnd(body,start,limit){
  let n=1;while(body[start+n]==='\x60')n++
  // Use original line offsets for all three newline forms. Inline code never
  // pairs across a blank line, heading (including setext), rule or block marker.
  const lineBoundary=/^ {0,3}(?:>|#{1,6}(?:[ \t]|$)|[-+*](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|~{3,}|\x60{3,}|(?:=+|-+)[ \t]*$|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$|(?:-[ \t]*){3,}$)/
  // ATX headings, list entries and quote exits in SafeMarkdown are bounded
  // by their current line/container, even when the next line is plain text.
  const lineStart=Math.max(body.lastIndexOf('\n',start-1),body.lastIndexOf('\r',start-1))+1
  const prefix=body.slice(lineStart,start)
  const container=prefix.replace(/^\s*(?:>\s*)+/,'')
  const singleLine=/^\s*(?:#{1,6}[ \t]+|[-+*][ \t]+|\d+[.)][ \t]+)/.test(container)
  const quote=/^\s*>/.test(prefix)
  let end=limit
  if(singleLine||quote){
    const newline=body.slice(start+n,limit).search(/[\r\n]/)
    if(newline>=0)end=start+n+newline
  }
  const lines=/(?:\r\n|\r|\n)([^\r\n]*)/g
  const text=body.slice(start+n,end)
  for(const line of text.matchAll(lines)){
    if(/^[ \t]*$/.test(line[1])||lineBoundary.test(line[1])){end=start+n+line.index;break}
  }
  for(let i=start+n;i<end;){
    const next=body.indexOf('\x60',i);if(next<0||next>=end)break
    let run=1;while(body[next+run]==='\x60')run++
    if(run===n)return next+run
    i=next+run
  }
  return start+n
}
const labelEnd=(s,start)=>{for(let i=start;i<s.length&&s[i]!=='\n'&&s[i]!=='\r';i++){if(s[i]===']'&&!escaped(s,i))return i;if(s[i]==='['&&!escaped(s,i))return -1}return -1}
export function analyzeFloorMedia(body){
  const nodes=[]
  if(typeof body!=='string'||body.length>MAX_READ)return {nodes,tooLong:true}
  const ranges=codeLines(body);let range=0
  const labelKey=s=>s.trim().replace(/\s+/g,' ').replace(/\\([!-/:-@[-`{-~])/g,'$1').toLowerCase()
  const referenceLabels=new Set([...body.matchAll(/^[ \t]*(?:(?:>|[-+*]|\d{1,9}[.)])[ \t]*)*\[([^\]\r\n]+)\]:/gm)].map(m=>labelKey(m[1])))
  for(let i=0;i<body.length;){
    while(range<ranges.length&&ranges[range][1]<=i)range++
    if(range<ranges.length&&i>=ranges[range][0]){i=ranges[range][1];continue}
    const limit=ranges[range]?.[0]??body.length
    const ch=body[i]
    if(ch==='\x60'&&!escaped(body,i)){i=codeEnd(body,i,limit);continue}
    if(ch==='<'&&!escaped(body,i)){
      const html=/^<\/?(?:img|video|picture|source|iframe|object|embed|audio)\b/i.exec(body.slice(i,i+24))
      if(html){nodes.push({kind:'unsupported',start:i,end:i+html[0].length});i+=html[0].length;continue}
    }
    const image=body.startsWith('![',i),video=body.startsWith('@[video]',i)
    if((image||video)&&!escaped(body,i)){
      const close=video?i+7:labelEnd(body,i+2)
      if(close<0){nodes.push({kind:'unsupported',start:i,end:i+2});i+=2;continue}
      const alt=image?body.slice(i+2,close):''
      const after=close+1
      if(body[after]==='('){
        // Existing supported syntax has one URL, no title/angle/complex destination.
        const lineEnd=body.slice(after,limit).search(/[\r\n]/)
        const max=lineEnd<0?limit:after+lineEnd
        const end=body.indexOf(')',after+1)
        if(end>=0&&end<max){
          const raw=body.slice(after+1,end)
          const href=image?imageSource(raw):safeFloorMedia(raw)
          const simple=!/[<>()\s]/u.test(raw)
          if(simple){
            nodes.push({kind:image?'image':'video',start:i,end:end+1,alt,url:raw,href,...(video?{source:videoSource(raw)}:{})})
          }else nodes.push({kind:'unsupported',start:i,end:end+1})
          i=end+1;continue
        }
        nodes.push({kind:'unsupported',start:i,end:after+1});i=after+1;continue
      }
      // Reference-style media, or deliberate video syntax not understood by this subset.
      if(video||body[after]==='['||referenceLabels.has(labelKey(alt))||/^\s*\(/.test(body.slice(after,after+256))){
        nodes.push({kind:'unsupported',start:i,end:after});i=after;continue
      }
    }
    // Skip a verified simple ordinary link as a unit. Nested image labels are
    // deliberately not skipped, and malformed ]( sequences cannot hide media.
    if(ch==='['&&!escaped(body,i)){
      const close=labelEnd(body,i+1)
      if(close>=0&&body[close+1]==='('){
        const end=body.indexOf(')',close+2)
        if(end>=0&&end<limit&&!/[\s(<>]/.test(body.slice(close+2,end))){i=end+1;continue}
      }
    }
    i++
  }
  return {nodes,tooLong:false}
}
export function mediaProblem(body,context){
  if(typeof body!=='string'||body.length>20000)return '正文不超过 20000 字符。'
  const {nodes}=analyzeFloorMedia(body)
  if(nodes.some(n=>n.kind==='unsupported'))return '媒体仅支持标准 HTTPS 图片链接及视频标记，请移除不支持的媒体格式。'
  const images=nodes.filter(n=>n.kind==='image'),videos=nodes.filter(n=>n.kind==='video')
  if(images.some(n=>knownUploadPage(n.url)))return uploadPageError
  if(images.some(n=>!n.href)||videos.some(n=>!n.source||n.source.kind==='link'))return '媒体链接无效或暂不支持站内播放，请改用普通链接。'
  if(videos.length>1)return '每条内容最多添加一个视频。'
  if(videos.length&&images.length)return '图片与视频不能同时提交。'
  if(context==='venture-update'&&images.length>9)return '每条动态最多添加 9 张图片。'
  return ''
}
export function selectedMedia(body,context){
  const {nodes,tooLong}=analyzeFloorMedia(body)
  const videos=nodes.filter(n=>n.kind==='video'&&n.href)
  const chosen=videos.find(n=>n.source?.kind!=='link')??videos[0]
  const images=nodes.filter(n=>n.kind==='image'&&n.href)
  const selected=chosen?[chosen]:context==='venture-update'?images.slice(0,9):images
  const recognized=nodes.filter(n=>n.kind!=='unsupported')
  let text='',from=0
  for(const node of recognized){text+=body.slice(from,node.start);if(!node.href)text+=(node.kind==='image'?'[图片链接不可用]':'[视频链接不可用]');from=node.end}
  text+=body.slice(from)
  return {text,selected,omitted:recognized.filter(n=>n.href).length>selected.length,tooLong}
}
export function insertFloorMedia(body,kind,value,context,replaceImages=false){
  if(kind==='image'&&knownUploadPage(value))return {error:uploadPageError}
  const href=kind==='image'?imageSource(value):safeFloorMedia(value)
  if(!href||/[()<>]/.test(href))return {error:'请输入有效的 HTTPS 媒体直链。'}
  if(kind==='video'&&(!videoSource(href)||videoSource(href).kind==='link'))return {error:'该视频暂不支持站内播放，请使用普通链接。'}
  const {nodes}=analyzeFloorMedia(body)
  const images=nodes.filter(n=>n.kind==='image')
  if(kind==='video'&&images.length&&!replaceImages)return {confirm:true}
  let next=body
  if(kind==='video'&&replaceImages)for(const n of [...images].reverse())next=next.slice(0,n.start)+next.slice(n.end)
  const prefix=next&&!next.endsWith('\n')?'\n\n':''
  const start=next.length+prefix.length
  const marker=(kind==='video'?'@[video](':'![图片](')+href+')'
  next+=prefix+marker
  const error=mediaProblem(next,context)
  if(error)return {error}
  // A marker appended inside an unclosed code fence (or otherwise not parsed
  // as media) is not a successful insertion. Never return a partially edited draft.
  const added=analyzeFloorMedia(next).nodes.find(n=>n.start===start&&n.end===next.length&&n.kind===kind&&n.href===href)
  if(!added)return {error:'新增媒体未形成有效标记，请先结束代码块或修正正文格式。'}
  return {body:next}
}
