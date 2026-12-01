import { repoHomeError, type RepoHomeApi, type RepoHomeData, type VentureUpdate,
  type MemberSubmitResult } from '../../../plugins/repo-home/src/service'
const sampleUpdate=(owner:string,repo:string,n:number):VentureUpdate=>({
 id:n,author:'octocat',createdAt:new Date(Date.UTC(2026,9,31)-n*1000).toISOString(),
 updatedAt:new Date(Date.UTC(2026,9,31)-n*1000).toISOString(),url:'https://github.com/'+owner+'/'+repo+'/issues/12#issuecomment-'+n,
 body:n===1?'# Markdown 测试\n文字 **加粗** 与 [外链](https://github.com)\n\n'+Array(20).fill('长正文内容').join('。'):'演示正文：'+n
})
/** @summary Exercise Repo Home reads, independent failures, pagination and submission without GitHub writes. */
export function createRepoFixtureService(query: URLSearchParams,
  isAuthenticated?: () => boolean): RepoHomeApi {
  const mode = query.get('fixtureCase') || 'default'
  const defaultBranch=query.get('fixtureBranch')||'main'
  const count = Math.min(120, Math.max(0, Number(query.get('fixtureCount') || 21) || 0))
  const cases: Record<string,string> = { missing: 'missing', invalid: 'invalid', empty: 'empty', error: 'error' }
  let failedPage = false
  return {
    async getHome(owner, repo, branch, signal) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
      if (mode === 'intro-error') throw repoHomeError('受控项目读取失败', 502)
      if (mode === 'bad-branch' && branch !== 'main') throw repoHomeError('展示分支不存在', 404)
      const state = cases[query.get('fixtureTeam') || ''] || 'ready'
      return {
        repositoryAccess: mode==='unconfirmed'?'unconfirmed':'installed',
        repository: { full_name: owner + '/' + repo, name: repo,
          description: mode === 'description' ? '仅使用 GitHub Description' : null,
          html_url: 'https://github.com/' + owner + '/' + repo, default_branch: defaultBranch },
        branch:branch||defaultBranch,
        venture:{state:state==='missing'?'config_missing':state==='invalid'?'invalid_config':state==='error'?'error':mode==='source-unlocked'?'source_unlocked':'ready',branch:defaultBranch,headSha:'a'.repeat(40),fileSha:'b'.repeat(40),updates:12},
        readme: mode === 'readme-error' ? { state: 'error', error: '受控 README 失败' } :
          mode === 'readme-missing' ? { state: 'missing' } :
          { state: 'ready', path: 'README.md',
            content: '# ' + repo + '\n\n![badge](https://example.com/badge.svg)\n\n**这是有效的 README 摘要。**\n' },
        team: { state, members: state === 'ready' ? [
          { id: 'one', name: 'Alice', role: 'Maintainer', bio: '负责设计与工程。',
            githubUsername: 'octocat', links: [{ label: '项目', url: 'https://github.com' }] },
          { id: 'two', name: 'Bob' },
        ] : [], error: state === 'invalid' ? '模拟 JSON 结构无效' : state === 'error' ? '模拟读取失败' : undefined },
      } as RepoHomeData
    },
    async getFeed(owner,repo,page,signal){
      if(signal.aborted)throw new DOMException('Aborted','AbortError')
      if((mode==='feed-error'||mode==='feed-429')&&!failedPage){failedPage=true;throw repoHomeError('受控运营读取失败',mode==='feed-429'?429:503)}
      const state=query.get('fixtureTeam')==='missing'?'config_missing':query.get('fixtureTeam')==='invalid'?'invalid_config':mode==='source-unlocked'?'source_unlocked':mode==='closed'?'closed':mode==='snapshot-incomplete'?'snapshot_incomplete':'ready'
      const good=state==='ready'||state==='closed'
      return {repositoryAccess:mode==='unconfirmed'?'unconfirmed':'installed',page,hasMore:false,state,branch:defaultBranch,
        headSha:'a'.repeat(40),fileSha:'b'.repeat(40),url:'https://github.com/'+owner+'/'+repo+'/issues/12',
        issue:good?{number:12,locked:true,state:state==='closed'?'closed':'open'}:undefined,
        items:good?Array.from({length:count},(_,i)=>sampleUpdate(owner,repo,i+1)):[]}
    },
    async getCapability(_owner, _repo, branch, signal) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
      if (isAuthenticated && !isAuthenticated()) throw repoHomeError('请先登录', 401)
      if (mode === 'unauthenticated') throw repoHomeError('请先登录', 401)
      if (mode === 'unconfirmed') throw repoHomeError('项目尚未授权 GitHub App', 403)
      if (mode === 'denied') throw repoHomeError('用户无写权限', 403)
      if (mode === 'bot-denied') throw repoHomeError('App 缺少 Contents: write 权限', 403)
      return { user: { login: 'fixture-operator', id: 42 }, branch:branch||defaultBranch,
        protected: mode === 'pr', mode: mode === 'pr' ? 'pr' : 'commit' }
    },
    async register(_owner, _repo, _branch, _member, signal): Promise<MemberSubmitResult> {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
      if (mode === 'unconfirmed') throw repoHomeError('项目尚未授权 GitHub App',403)
      if (mode === 'conflict') throw repoHomeError('受控 SHA 冲突', 409)
      if (mode === 'write-error') throw repoHomeError('受控 Bot 失败', 502)
      return { status: mode === 'pr' ? 'pending_pr' : 'committed',
        url: mode === 'pr' ? 'https://github.com/'+_owner+'/'+_repo+'/pull/1' :
          'https://github.com/'+_owner+'/'+_repo+'/commit/'+'d'.repeat(40),
        sha: 'd'.repeat(40), requestedBy: 'fixture-operator' }
    },
  }
}
