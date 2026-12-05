import {RATE_LIMIT_READ,retryHint} from '../../shared/src/rate-limit-copy'
import type { RefObject } from 'react'
import type { TopicPageError } from './service'
import styles from './topic-page.module.css'
import TopicMasonry from './TopicMasonry'

/** @summary Present retryable Topic failures and honest 1000-result window exhaustion. */
export default function TopicStatus({ loading, error, windowExhausted, count,
  onRetry, onReport, reportUrl, loginUrl, reportButtonRef }: {
  loading: boolean; error: TopicPageError | null;
  windowExhausted: boolean; count: number; onRetry(): void;
  onReport?: () => void; reportUrl: string; loginUrl?: string; reportButtonRef?: RefObject<HTMLButtonElement|null>;
}) {
  return <>
    {loading && count===0 && <TopicMasonry projects={[]} loading/>}
    {error && <section className={styles.error} role="alert">
      <h2>{error.status===429?RATE_LIMIT_READ:error.status===404&&error.stage!=='topic-search'?'活动不存在或无法访问':error.status===403&&error.stage!=='topic-search'?'暂时无法访问活动':'暂时无法读取项目'}</h2>
      <p className={styles.note}>{error.status===429?retryHint(error as {retryAfter?:string;rateLimitReset?:string}):'可以重试读取。'} 已显示的项目可能不完整。</p>
      <details className={styles.secondaryDetails}><summary>错误诊断</summary>
        <p>{error.message}</p>
        <p>{error.status ? 'HTTP ' + error.status + ' · ' : ''}阶段：{error.stage || 'source'}。{error.observedAt && '请求时间：' + error.observedAt + '。'}</p>
      </details>
      <div className={styles.errorActions}>
        <button type="button" onClick={onRetry}>重新加载</button>
        {onReport && <button type="button" ref={reportButtonRef} onClick={onReport}>报告问题</button>}
        {!onReport && loginUrl && <a href={loginUrl}>登录 GitHub 后报告问题</a>}
      </div>
      {reportUrl && <a href={reportUrl} target="_blank" rel="noopener noreferrer">
        查看已提交报告
      </a>}
    </section>}
    {!loading && !error && windowExhausted && <p className={styles.windowWarning} role="status">
      已显示 {count} 个项目，已达到 1000 条可访问上限，可能还有未显示的项目。
    </p>}
  </>
}
