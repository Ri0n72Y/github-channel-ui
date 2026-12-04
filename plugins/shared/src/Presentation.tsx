import styles from './Presentation.module.css'
/** Presentation-only icons and dates; no resource or API policy. */
/** Small, presentation-only actions shared by settings forms. */
export function SettingsActionIcon({name}:{name:'image'|'upload'|'link'|'chevron'|'eye'|'trash'|'close'|'edit'|'video'|'send'|'channel'|'play'}){
 const paths={image:'M3 4h18v16H3z M3 16l5-5 4 4 3-3 6 6 M15 8h.01',upload:'M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5',link:'M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2',chevron:'m6 9 6 6 6-6',eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',close:'m6 6 12 12M18 6 6 18',edit:'m4 16 12-12 4 4L8 20H4z M13 7l4 4',video:'M3 5h12v14H3z M15 10l6-4v12l-6-4',send:'M3 3l18 9-18 9 4-9-4-9z M7 12h14',channel:'M4 4h16v12H9l-5 4z M8 8h8 M8 12h5',play:'M8 5l12 7-12 7z'}
 return <svg className={styles.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]}/></svg>
}

export function ExternalIcon() {
  return <svg className={styles.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M13 5h6v6m0-6-9 9M19 14v5H5V5h5"/></svg>
}
export function ReplyIcon() {
  return <svg className={styles.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="m9 6-6 6 6 6m-6-6h12a5 5 0 0 1 5 5v1"/></svg>
}
export function ArrowRightIcon() {
  return <svg className={styles.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M4 12h16m-6-6 6 6-6 6"/></svg>
}
export function ArrowDownIcon() {
  return <svg className={styles.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M12 4v16m-6-6 6 6 6-6"/></svg>
}
export function ChevronDownIcon() {
  return <svg className={styles.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6"/></svg>
}
export function RefreshIcon() {
  return <svg className={styles.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg>
}
export function PublicIcon() {
  return <svg className={styles.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM2 12h20M12 2c3 3 4 6 4 10s-1 7-4 10c-3-3-4-6-4-10s1-7 4-10Z"/></svg>
}
export function CheckIcon() {
  return <svg className={styles.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="m5 12 4 4L19 6"/></svg>
}
export function PlusIcon() {
  return <svg className={styles.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg>
}
export function MoreIcon(){
  return <svg className={styles.icon} width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>
}
export function SettingsIcon() {
  return <svg className={styles.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M10 2h4l.65 3.05 1.3.75 2.96-.96 2 3.46-2.31 2.09v1.5l2.31 2.09-2 3.46-2.96-.96-1.3.75L14 20.28h-4l-.65-3.05-1.3-.75-2.96.96-2-3.46 2.31-2.09v-1.5L3.09 8.3l2-3.46 2.96.96 1.3-.75L10 2Z" transform="translate(0 .86)"/><circle cx="12" cy="12" r="3"/></svg>
}
/** Keep the original timestamp available, including malformed values. */
export function LocalTime({ value, label }: { value: string; label?: string }) {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed)
    ? <time dateTime={value} title={label ? label + '：' + value : value}>{new Date(parsed).toLocaleString('zh-CN')}</time>
    : <span title={value}>{value || '未知'}</span>
}
