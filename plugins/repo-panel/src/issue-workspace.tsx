import { resourcePath } from '../../repo-issues/src/target.mjs'
import { RepositoryLink as Link } from '../../repo-issues/src/RepositoryLink'
import type { Issue, Repo } from '../../repo-issues/src/api'
import styles from './IssueWorkspace.module.css'

/** @summary Display the read-only discussion list; the dedicated page owns all publication. */
export function IssueWorkspace({ repo, issues, available, loggedIn, interactionBlocked=false }: {
  repo: Repo; issues: readonly Issue[]; available: boolean; loggedIn: boolean; interactionBlocked?: boolean
}) {
  if (!available) return null
  const publish=resourcePath(repo.owner,repo.name,'issues/new')
  return <section className={styles.workspace}>
    <header className={styles.toolbar}>
      <h2>开放中的讨论 ({issues.length})</h2>
      <Link to={'/'+repo.owner+'/'+repo.name}>返回项目</Link>
      {publish && !interactionBlocked && <Link className={styles.publishLink} to={publish}>发起讨论</Link>}
    </header>

    <ul className={styles.list}>{issues.map(issue => <li key={issue.number}>
      <Link to={'/' + repo.owner + '/' + repo.name + '/issues/' + issue.number}>
        #{issue.number} · {issue.title}
      </Link>
      <small>{issue.comments} 条评论</small>
      <a href={issue.html_url} target="_blank" rel="noreferrer">GitHub</a>
    </li>)}</ul>
    {!issues.length && <p>暂无开放中的讨论。</p>}
  </section>
}
