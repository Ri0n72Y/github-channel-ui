import { useEffect, useRef, useState, type ReactNode } from 'react'
import {ExternalIcon,SettingsActionIcon} from './Presentation'
import styles from './SafeMarkdown.module.css'
import {selectedMedia,type MediaContext,type VideoSource,type MediaNode} from './floor-media.mjs'
const safeLink = (value: string) => {
  if (/[\u0000-\u0020\u007f-\u009f\\]/u.test(value)) return null
  try { const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.href : null }
  catch { return null }
}
const safeMedia = (value: string) => {
  const url = safeLink(value)
  return url?.startsWith('https://') ? url : null
}
function Inline({ source, interactive = true }: { source: string; interactive?:boolean }) {
  const pattern = /(\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*]+)\*|_([^_]+)_|\x60([^\x60]+)\x60)/g
  const output: ReactNode[] = []
  let from = 0, match: RegExpExecArray | null
  while ((match = pattern.exec(source))) {
    if (match.index > from) output.push(source.slice(from, match.index))
    const key = match.index
    if (match[2] !== undefined) {
      const href = safeLink(match[3])
      output.push(href && interactive ? <a key={key} href={href} target="_blank" rel="noopener noreferrer">{match[2]}</a> : match[2])
    } else if (match[4] || match[5]) output.push(<strong key={key}>{match[4] || match[5]}</strong>)
    else if (match[6]) output.push(<del key={key}>{match[6]}</del>)
    else if (match[7] || match[8]) output.push(<em key={key}>{match[7] || match[8]}</em>)
    else output.push(<code key={key}>{match[9]}</code>)
    from = pattern.lastIndex
  }
  if (from < source.length) output.push(source.slice(from))
  return <>{output}</>
}
function ImageBlock({ url, alt }: { url: string; alt: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const href = safeMedia(url)
  if (!href) return <p className={styles.invalid}>图片链接不可用：{alt || url}</p>
  return <figure className={styles.media}>
    {failedUrl === href ? <figcaption>图片加载失败：{alt || '未提供替代文字'}</figcaption> :
      <img key={href} src={href} alt={alt} loading="lazy" referrerPolicy="no-referrer"
        onError={() => setFailedUrl(href)} />}
    <figcaption><a href={href} target="_blank" rel="noopener noreferrer">查看图片来源</a></figcaption>
  </figure>
}
// Local grid adaptation of the ImageGallery card pattern (CodeSweetly, MIT).
// Keep the existing URL policy and render only the selected preview on demand.
function VentureImageGrid({nodes}:{nodes:MediaNode[]}){
 const [index,setIndex]=useState<number|null>(null),[failed,setFailed]=useState<Record<number,string>>({})
 const [previewFailed,setPreviewFailed]=useState(false),[retry,setRetry]=useState(0)
 const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement|null>(null),closeButton=useRef<HTMLButtonElement>(null)
 const gesture=useRef<{x:number;y:number;id:number}|null>(null)
 const close=()=>{gesture.current=null;dialog.current?.close();setIndex(null);trigger.current?.focus()}
 const selected=index===null?null:nodes[index]
 useEffect(()=>{if(index!==null&&!dialog.current?.open)dialog.current?.showModal()},[index])
 const resetPreview=()=>{setPreviewFailed(false);setRetry(0);gesture.current=null}
 const step=(delta:number)=>{resetPreview();setIndex(i=>i===null?null:(i+delta+nodes.length)%nodes.length)}
 function showImageCards(){
  return nodes.map((node,i)=>{
   const openLightboxOnSlide=()=>{resetPreview();setIndex(i)}
   return <figure key={node.start+':'+node.href} className={styles.galleryCell}>
    <button type="button" aria-label={'预览图片 '+(i+1)} onClick={e=>{trigger.current=e.currentTarget;openLightboxOnSlide()}}>
     {failed[i]===node.href?<span>图片加载失败</span>:<img src={node.href!} alt={node.alt??''} loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(old=>({...old,[i]:node.href!}))}/>}
    </button>{failed[i]===node.href&&<figcaption><a href={node.href!} target="_blank" rel="noopener noreferrer">查看图片来源</a></figcaption>}
   </figure>
  })
 }
 return <div className={styles.ventureGallery} data-columns={nodes.length===2||nodes.length===4?2:3}>
  {showImageCards()}
  <dialog ref={dialog} className={styles.galleryDialog} aria-label="图片预览" onCancel={e=>{e.preventDefault();close()}} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1)}else if(e.key==='Escape'){e.preventDefault();close()}}}>
   {selected&&<><div className={styles.galleryControls}><button type="button" onClick={()=>step(-1)}>上一张</button><span aria-live="polite">{index!+1} / {nodes.length}</span><button type="button" onClick={()=>step(1)}>下一张</button><button ref={closeButton} type="button" autoFocus onClick={close}>关闭预览</button></div>
    <div className={styles.galleryPreview} onTouchStart={e=>{const p=e.touches[0];gesture.current=e.touches.length===1&&p?{x:p.clientX,y:p.clientY,id:p.identifier}:null}} onTouchCancel={()=>{gesture.current=null}} onTouchEnd={e=>{
      const start=gesture.current;gesture.current=null
      const end=Array.from(e.changedTouches).find(p=>p.identifier===start?.id)
      if(!start||!end||e.touches.length)return
      const dx=end.clientX-start.x,dy=end.clientY-start.y
      if(Math.abs(dx)>=48&&Math.abs(dx)>Math.abs(dy)*1.5)step(dx<0?1:-1)
    }}>
     {previewFailed?<div role="status"><p>图片加载失败</p><button type="button" onClick={()=>{setPreviewFailed(false);setRetry(n=>n+1);closeButton.current?.focus()}}>重试加载图片</button></div>:<img key={index+':'+retry} src={selected.href!} alt={selected.alt??''} referrerPolicy="no-referrer" draggable={false} onError={()=>setPreviewFailed(true)}/>}
    </div>
    <a href={selected.href!} target="_blank" rel="noopener noreferrer">查看图片来源</a>
   </>}
  </dialog>
 </div>
}
function VideoBlock({ url }: { url: string }) {
  const href = safeMedia(url)
  if (!href) return <p className={styles.invalid}>视频链接不可用：{url}</p>
  return <aside className={styles.video}><strong>视频</strong> <span>{new URL(href).hostname}</span>
    <a href={href} target="_blank" rel="noopener noreferrer">打开视频</a></aside>
}
function FloorVideo({source}:{source:VideoSource}){
  const [active,setActive]=useState(false),[failure,setFailure]=useState('')
  const root=useRef<HTMLElement>(null),preview=useRef<HTMLButtonElement>(null),close=useRef<HTMLButtonElement>(null),focus=useRef(false)
  useEffect(()=>{
    if(!focus.current)return
    focus.current=false
    ;(active?close.current:preview.current)?.focus()
  },[active,failure])
  function stop(message=''){
    focus.current=!!root.current?.contains(document.activeElement)
    setActive(false);setFailure(message)
  }
  function play(){
    const width=preview.current?.getBoundingClientRect().width??0
    if(source.kind==='embed'&&width>0&&width<200){
      setFailure('当前区域过窄，请在原站播放。');return
    }
    focus.current=true;setFailure('');setActive(true)
  }
  // Only the recognized, rebuilt provider URL is used after user activation.
  const embedUrl=active&&source.kind==='embed'?new URL(source.src):null
  embedUrl?.searchParams.set('autoplay','1')
  const external=<a className={styles.floorControl} href={source.href} target="_blank" rel="noopener noreferrer" aria-label="在原站播放" title="在原站播放"><ExternalIcon/></a>
  return <section ref={root} className={styles.floorVideo} aria-label="楼层视频">
    {source.kind==='link'?<div className={styles.floorRecovery}><span>暂不支持站内播放</span>{external}</div>:<>
      {!active&&<button ref={preview} className={styles.floorPreview} type="button" aria-label={failure?'重试播放视频':'播放视频'} onClick={play}><span className={styles.floorPlay}><SettingsActionIcon name="play"/></span></button>}
      {active&&<>
        <div className={styles.floorControls}>
          {/* Embedded providers cannot reliably report cross-origin playback failure. */}
          {source.kind==='embed'&&external}
          <button ref={close} className={styles.floorControl} type="button" aria-label="关闭播放器" title="关闭播放器" onClick={()=>stop()}><SettingsActionIcon name="close"/></button>
        </div>
        {source.kind==='direct'&&<video src={source.src} controls autoPlay playsInline preload="none" onError={()=>stop('视频加载失败')}/>}
        {embedUrl&&<iframe src={embedUrl.href} title="视频播放器" loading="lazy" referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowFullScreen onError={()=>stop('视频加载失败')}/>}
      </>}
      {failure&&<div className={styles.floorRecovery}><span role="status">{failure}</span>{external}</div>}
    </>}
  </section>
}
/** @summary Preserve inline media order without executing embedded HTML or unsafe links. */
function Paragraph({ source, compact=false, interactive=true, textOnly=false }: { source: string;compact?:boolean;interactive?:boolean;textOnly?:boolean }) {
  if(textOnly)return <div className={styles.paragraph}><Inline source={source} interactive={interactive}/></div>
  const pattern = /(!\[([^\]]*)\]\(([^)\s]+)\)|@\[video\]\(([^)\s]+)\))/g
  const pieces: ReactNode[] = []
  let from = 0, match: RegExpExecArray | null
  while ((match = pattern.exec(source))) {
    if (match.index > from) pieces.push(<span key={'text-' + from}><Inline source={source.slice(from, match.index)} interactive={interactive}/></span>)
    pieces.push(compact ? <span key={'media-'+match.index}>{interactive&&safeMedia(match[4]??match[3])?<a href={safeMedia(match[4]??match[3])!} target="_blank" rel="noopener noreferrer">{match[4]!==undefined?'视频':match[2]||'图片'}</a>:match[4]!==undefined?'视频':match[2]||'图片'}</span> : match[4] !== undefined
      ? <VideoBlock key={'v-' + match.index} url={match[4]} />
      : <ImageBlock key={'i-' + match.index} url={match[3]} alt={match[2]} />)
    from = pattern.lastIndex
  }
  if (from < source.length) pieces.push(<span key={'text-' + from}><Inline source={source.slice(from)} interactive={interactive}/></span>)
  return <div className={styles.paragraph}>{pieces}</div>
}
/** @summary Render a deliberately small safe Markdown subset for the original Issue body. */
export function SafeMarkdown({ body, preview = false, article = false, compact=false, interactive=true, preserveHardBreaks=false, mediaContext }: {
  body: string; preview?: boolean; article?: boolean; compact?:boolean; interactive?:boolean; preserveHardBreaks?:boolean; mediaContext?:MediaContext
}) {
  const floor=mediaContext?selectedMedia(body,mediaContext):null
  const text=floor?.text??body
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  const paragraph=(parts:string[])=>parts.map((part,index)=>{
    const hard=preserveHardBreaks&&(/ {2,}$/.test(part)||part.endsWith('\\'))
    const text=part.trim()
    return (hard&&text.endsWith('\\')?text.slice(0,-1):text)+(index===parts.length-1?'':hard?'\n':' ')
  }).join('')
  for (let i = 0; i < lines.length;) {
    const s = lines[i].trim()
    if (!s) { i++; continue }
    const fence = /^(?:\x60{3,}|~{3,})/.exec(s)
    if (fence) {
      const code: string[] = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(fence[0])) code.push(lines[i++])
      if (i < lines.length) i++
      blocks.push(<pre key={blocks.length}><code>{code.join('\n')}</code></pre>)
      continue
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(s)
    if (heading) {
      const level = heading[1].length
      const content = <Inline source={heading[2]} interactive={interactive}/>
      blocks.push(<div key={blocks.length} role="heading" aria-level={level} className={styles.heading}>{content}</div>)
      i++; continue
    }
    if (/^(?:---+|___+|\*\*\*+)$/.test(s)) { blocks.push(<hr key={blocks.length} />); i++; continue }
    if (/^>\s?/.test(s)) {
      const quote: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) quote.push(lines[i++].trimStart().replace(/^>\s?/, ''))
      blocks.push(<blockquote key={blocks.length}><Paragraph source={paragraph(quote)} compact={compact} interactive={interactive} textOnly={!!floor}/></blockquote>)
      continue
    }
    const list = /^([-*+]|\d+\.)\s+(.+)$/.exec(s)
    if (list) {
      const ordered = /^\d/.test(list[1]), entries: string[] = []
      while (i < lines.length) {
        const item = /^([-*+]|\d+\.)\s+(.+)$/.exec(lines[i].trim())
        if (!item || /^\d/.test(item[1]) !== ordered) break
        entries.push(item[2]); i++
      }
      const nodes = entries.map((value, index) => <li key={index}><Paragraph source={value} compact={compact} interactive={interactive} textOnly={!!floor}/></li>)
      blocks.push(ordered ? <ol key={blocks.length}>{nodes}</ol> : <ul key={blocks.length}>{nodes}</ul>)
      continue
    }
    const para = [lines[i]]; i++
    while (i < lines.length && lines[i].trim() &&
      !/^(?:#{1,6}\s|>\s?|[-*+]\s|\d+\.\s|\x60{3,}|~{3,})/.test(lines[i].trim())) para.push(lines[i++])
    blocks.push(<Paragraph key={blocks.length} source={paragraph(para)} compact={compact} interactive={interactive} textOnly={!!floor}/>)
  }
  const gallery=mediaContext==='venture-update'&&!compact&&!preview&&interactive&&!!floor&&floor.selected.length>1&&floor.selected.every(n=>n.kind==='image'&&!!n.href)
  const className = [styles.markdown, preview && styles.preview, article && styles.article].filter(Boolean).join(' ')
  return <div className={className}>{blocks}{floor?.tooLong&&<p role="status">正文过长，媒体未加载。</p>}{floor?.omitted&&<p className={styles.invalid}>本楼层的其他媒体已省略。</p>}{gallery?<VentureImageGrid key={JSON.stringify(floor!.selected.map(n=>[n.start,n.href,n.alt]))} nodes={floor!.selected}/>:floor?.selected.map(n=>compact||preview?<p key={n.start}>{interactive&&n.href?<a href={n.href} target="_blank" rel="noopener noreferrer">{n.kind==='video'?'打开视频':'查看图片来源'}</a>:n.kind==='video'?'视频':'图片'}</p>:n.kind==='video'&&n.source?<FloorVideo key={n.start+':'+n.href} source={n.source}/>:n.kind==='image'&&n.href?<ImageBlock key={n.start+':'+n.href} url={n.href} alt={n.alt??''}/>:null)}</div>
}
