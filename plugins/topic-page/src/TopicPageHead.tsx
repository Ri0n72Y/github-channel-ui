import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {SettingsIcon} from '../../shared/src/Presentation'
import {RepositoryLink} from '../../repo-issues/src/RepositoryLink'
import { SafeMarkdown } from '../../shared/src/SafeMarkdown'
import { readmeFields, safeTopicCoverUrl } from './domain.mjs'
import type { TopicSnapshot } from './service'
import styles from './topic-page.module.css'

/** @summary Render a safe compact README and validated configured image URL. */
export default function TopicPageHead({ snapshot,participation,settingsPath }: { snapshot: TopicSnapshot; participation?:ReactNode;settingsPath?:string }) {
  const { title, description, email, datetime } = readmeFields(snapshot.readme)
  const fullDescription=snapshot.config?.fullDescription!==false
  const [expanded, setExpanded] = useState(false)
  const showFull=fullDescription||expanded
  const [failedUrl, setFailedUrl] = useState<string|null>(null)
  const [imageShape,setImageShape]=useState<{url:string;kind:'landscape'|'wide'|'portrait'}|null>(null)
  const cover = safeTopicCoverUrl(snapshot.config?.cover)??(snapshot.effectiveBanner?.state==='configured'&&snapshot.effectiveBanner.source==='venture'?safeTopicCoverUrl(snapshot.effectiveBanner.url):null)
  const showCover = cover !== null && failedUrl !== cover
  const coverShape=showCover?(imageShape?.url===cover?imageShape.kind:'landscape'):'none'
  const descriptionRef=useRef<HTMLDivElement>(null)
  const descriptionId=useId()
  const [overflow,setOverflow]=useState(true)
  useEffect(()=>{
    setExpanded(false)
  },[description,fullDescription])
  useLayoutEffect(()=>{
    const node=descriptionRef.current
    if(!node){setOverflow(false);return}
    if(showFull)return
    const measure=()=>setOverflow(node.scrollHeight>node.clientHeight+1)
    measure()
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure)
    observer?.observe(node)
    if(node.firstElementChild)observer?.observe(node.firstElementChild)
    window.addEventListener('resize',measure)
    return ()=>{observer?.disconnect();window.removeEventListener('resize',measure)}
  },[description,showFull])
  return <header className={styles.headCard}>
    <div className={styles.headLayout} data-cover-shape={coverShape}>
    {showCover && <img key={cover} className={styles.headImage} src={cover}
      alt="" referrerPolicy="no-referrer" decoding="async"
      onLoad={event=>{
        const {naturalWidth,naturalHeight}=event.currentTarget
        if(naturalWidth>0&&naturalHeight>0){
          const ratio=naturalWidth/naturalHeight
          setImageShape({url:cover,kind:ratio>4?'wide':ratio<1.25?'portrait':'landscape'})
        }
      }}
      onError={() => setFailedUrl(cover)}/>}

    <div className={styles.headCopy}>
      <div className={styles.headHeading}><div>
        <span className={styles.eyebrow}>活动</span>
        <h1>{snapshot.readme?title:snapshot.repository.name}</h1>
      </div>{settingsPath&&<RepositoryLink to={settingsPath} className={styles.headSettings} aria-label="活动设置" title="活动设置"><SettingsIcon/></RepositoryLink>}</div>
      {description && <div ref={descriptionRef} id={descriptionId} role="region" aria-label="活动简介" className={styles.description} data-collapsed={!showFull}>
        <SafeMarkdown body={description} compact={!showFull} interactive={showFull||!overflow} preserveHardBreaks/>
      </div>}
      <div className={styles.headActions}>
        {participation}
        {!fullDescription&&description&&(overflow||expanded) && <button type="button" className={styles.readmeToggle}
          aria-expanded={expanded} aria-controls={descriptionId} onClick={() => setExpanded(open => !open)}>
          {expanded ? '收起活动简介' : '展开完整活动简介'}
        </button>}
      </div>
      {(email || datetime) && <footer className={styles.headMeta}>
        {email && <span>邮箱：{email}</span>}
        {datetime && <span>时间：{datetime}</span>}
      </footer>}
    </div>
    </div>
  </header>
}
