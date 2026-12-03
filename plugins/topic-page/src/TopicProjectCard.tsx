import { useState } from 'react'
import { Link } from 'react-router'
import { parseGitHubRepositoryUrl, resourcePath } from '../../repo-issues/src/target.mjs'
import type { TopicRepository } from './service'
import styles from './topic-page.module.css'

/** @summary Open a validated project route while preserving a separate GitHub source. */
export default function TopicProjectCard({ project }: { project: TopicRepository }) {
  const [failedCovers,setFailedCovers]=useState<string[]>([])
  const [loadedCover, setLoadedCover] = useState<string|null>(null)
  const [failedAvatar, setFailedAvatar] = useState<string|null>(null)
  const owner = project.owner || 'GitHub'
  const cover = [project.cover_url,project.fallback_cover_url].find(value=>value&&!failedCovers.includes(value))
  const avatar = project.owner_avatar_url
  const hasCover = Boolean(cover)
  const source = parseGitHubRepositoryUrl(project.html_url)
  const exact = source && source.full_name.toLowerCase()===project.full_name.toLowerCase() ? source : null
  const path = exact && resourcePath(exact.owner,exact.name)
  const content = <>
      {hasCover && <div className={styles.projectCover}
        data-cover-state={loadedCover===cover?'image':'loading'}>
        <img key={cover} src={cover} alt={project.full_name + ' 项目封面'}
          loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onLoad={() => setLoadedCover(cover ?? null)}
          onError={() => {if(cover)setFailedCovers(old=>old.includes(cover)?old:[...old,cover])}}/>
      </div>}
      <div className={styles.projectContent}>
        <div className={styles.projectTitle}>
          {!hasCover && <span className={styles.projectMark} aria-hidden="true">
            {project.name.slice(0,1).toUpperCase()}</span>}
          <div className={styles.projectSummary}>
            <h3 title={project.name}>{project.name}</h3>
            <p className={styles.projectDescription} title={project.description || undefined}>
              {project.description || '暂无项目简介'}
            </p>
          </div>
        </div>
        <div className={styles.projectIdentity}>
          <span className={styles.ownerAvatar}>
            {avatar && failedAvatar!==avatar
              ? <img key={avatar} src={avatar} alt={owner + ' 的 GitHub 头像'}
                loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedAvatar(avatar)}/>
              : owner.slice(0,1).toUpperCase()}
          </span>
          <span className={styles.repositoryName} title={project.full_name}>{project.full_name}</span>
        </div>
        <p className={styles.cardMeta}><span>{project.language || 'GitHub 项目'}</span>
          <span>★ {project.stargazers_count}</span></p>
      </div>
    </>
  return <article className={styles.projectCard}>
    {path ? <Link className={styles.projectLink} to={path}
      aria-label={project.full_name + ' — 打开项目'}>{content}</Link> :
      <div className={styles.projectLink}>{content}<p className={styles.cardSource}>此项目无法在本站打开</p></div>}
    {exact && <a className={styles.cardSource} href={exact.url} target="_blank" rel="noopener noreferrer"
      aria-label={project.full_name + ' — 在 GitHub 查看'}>在 GitHub 查看</a>}
  </article>
}
