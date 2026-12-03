import { Link, type LinkProps } from 'react-router'
import { repositoryLinkPath } from './target.mjs'

/** Only ordinary repository links use this adapter. Topic paths have their own namespace. */
export function RepositoryLink({to,children,className,...props}: Omit<LinkProps,'to'> & {to:string}) {
  const path=repositoryLinkPath(to)
  return path ? <Link to={path} className={className} {...props}>{children}</Link> :
    <span className={className} title="此资源无法在本站打开">{children}（站内路径不可用）</span>
}
export function UnsupportedRepositoryRoute() {
  return <section role="alert"><h1>无法打开此资源</h1>
    <p>此地址无效或无法在本站打开。请在 GitHub 查看，或返回首页输入其他地址。</p>
    <Link to="/">返回首页</Link></section>
}
