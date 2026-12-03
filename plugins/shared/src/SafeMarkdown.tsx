import { useState, type ReactNode } from 'react'
import styles from './SafeMarkdown.module.css'
import {selectedMedia,type MediaContext,type VideoSource} from './floor-media.mjs'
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
function VideoBlock({ url }: { url: string }) {
  const href = safeMedia(url)
  if (!href) return <p className={styles.invalid}>视频链接不可用：{url}</p>
  return <aside className={styles.video}><strong>视频</strong> <span>{new URL(href).hostname}</span>
    <a href={href} target="_blank" rel="noopener noreferrer">打开视频</a></aside>
}
function FloorVideo({source}:{source:VideoSource}){
  const [active,setActive]=useState(false),[failed,setFailed]=useState(false)
  return <section className={styles.floorVideo} aria-label="楼层视频">
    <div className={styles.video}>
      <strong>视频</strong><span>{new URL(source.href).hostname}</span>
      {source.kind==='link'?<span>此链接暂不支持站内播放。</span>:<button type="button" onClick={()=>{setFailed(false);setActive(v=>!v)}}>{active?'关闭播放器':'播放视频（外部来源）'}</button>}
      <a href={source.href} target="_blank" rel="noopener noreferrer">打开视频</a>
    </div>
    {active&&!failed&&source.kind==='direct'&&<video src={source.src} controls playsInline preload="none" onError={()=>{setFailed(true);setActive(false)}}/>}
    {active&&source.kind==='embed'&&<iframe src={source.src} title={'来自 '+new URL(source.href).hostname+' 的视频播放器'} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin" allow="fullscreen; encrypted-media; picture-in-picture" allowFullScreen/>}
    {failed&&<p role="status">视频加载失败，可打开原视频或手动重试。</p>}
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
  const className = [styles.markdown, preview && styles.preview, article && styles.article].filter(Boolean).join(' ')
  return <div className={className}>{blocks}{floor?.tooLong&&<p role="status">正文过长，媒体未加载。</p>}{floor?.omitted&&<p className={styles.invalid}>本楼层的其他媒体已省略。</p>}{floor?.selected.map(n=>compact||preview?<p key={n.start}>{interactive&&n.href?<a href={n.href} target="_blank" rel="noopener noreferrer">{n.kind==='video'?'打开视频':'查看图片来源'}</a>:n.kind==='video'?'视频':'图片'}</p>:n.kind==='video'&&n.source?<FloorVideo key={n.start+':'+n.href} source={n.source}/>:n.kind==='image'&&n.href?<ImageBlock key={n.start+':'+n.href} url={n.href} alt={n.alt??''}/>:null)}</div>
}
