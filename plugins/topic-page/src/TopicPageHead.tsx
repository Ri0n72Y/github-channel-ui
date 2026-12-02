import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {RepositoryLink} from '../../repo-issues/src/RepositoryLink'
import { SafeMarkdown } from '../../shared/src/SafeMarkdown'
import { readmeFields, safeTopicCoverUrl } from './domain.mjs'
import type { TopicSnapshot } from './service'
import styles from './topic-page.module.css'

/** @summary Render a safe compact README and validated configured raster image. */
export default function TopicPageHead({ snapshot,participation,settingsPath }: { snapshot: TopicSnapshot; participation?:ReactNode;settingsPath?:string }) {
  const { title, description, email, datetime } = readmeFields(snapshot.readme)
  const [expanded, setExpanded] = useState(false)
  const [failedUrl, setFailedUrl] = useState<string|null>(null)
  const cover = safeTopicCoverUrl(snapshot.config?.cover)
  const showCover = cover !== null && failedUrl !== cover
  const descriptionRef=useRef<HTMLDivElement>(null)
  const descriptionId=useId()
  const [overflow,setOverflow]=useState(true)
  useEffect(()=>{
    setExpanded(false)
  },[description])
  useLayoutEffect(()=>{
    const node=descriptionRef.current
    if(!node||expanded)return
    const measure=()=>setOverflow(node.scrollHeight>node.clientHeight+1)
    measure()
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure)
    observer?.observe(node)
    if(node.firstElementChild)observer?.observe(node.firstElementChild)
    window.addEventListener('resize',measure)
    return ()=>{observer?.disconnect();window.removeEventListener('resize',measure)}
  },[description,expanded])
  return <header className={styles.headCard}>
    {showCover && <img key={cover} className={styles.headImage} src={cover}
      alt="" referrerPolicy="no-referrer" decoding="async"
      onError={() => setFailedUrl(cover)}/>}
    <div className={styles.headCopy}>
      <div className={styles.headHeading}><div>
        <span className={styles.eyebrow}>活动 / {snapshot.config?.topic || '尚未初始化'}</span>
        <h1>{title}</h1>
      </div>{settingsPath&&<RepositoryLink to={settingsPath} className={styles.headSettings} aria-label="活动设置" title="活动设置"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4m0-12.8L17 7M7 17l-1.4 1.4"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/></svg></RepositoryLink>}</div>
      {description && <div ref={descriptionRef} id={descriptionId} role="region" aria-label="活动简介" className={styles.description} data-collapsed={!expanded}>
        <SafeMarkdown body={description} compact={!expanded} interactive={expanded||!overflow} preserveHardBreaks/>
      </div>}
      <div className={styles.headActions}>
        {participation}
        {(overflow||expanded) && <button type="button" className={styles.readmeToggle}
          aria-expanded={expanded} aria-controls={descriptionId} onClick={() => setExpanded(open => !open)}>
          {expanded ? '收起活动简介' : '展开完整活动简介'}
        </button>}
        <a href={snapshot.repository.html_url} target="_blank" rel="noopener noreferrer">查看官方仓库</a>
      </div>
      {(email || datetime) && <footer className={styles.headMeta}>
        {email && <span>邮箱：{email}</span>}
        {datetime && <span>时间：{datetime}</span>}
      </footer>}
    </div>
  </header>
}
