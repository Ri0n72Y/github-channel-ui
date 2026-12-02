import MyProjectsList from '../../../plugins/github-access/src/MyProjectsList'
import {createPersonalProjectsFixture} from './personal-projects-fixture'
import ProjectGate from '../../../plugins/repo-home/src/ProjectGate'
import {createRepoFixtureService} from './repo-fixture'
import {useParams} from 'react-router'
import { requestFailure } from '../../../plugins/shared/src/browser-http'
import { withRepositoryAccess } from '../../../plugins/github-access/src/repository-access'
import type { Context } from '@deepseek-ai/cordis'
import { RepoPanel } from '../../../plugins/repo-panel/src/index'
import { createRepoIssuesStore } from '../../../plugins/repo-issues/src/index'
import type { Repo, Issue, RepoIssuesApi } from '../../../plugins/repo-issues/src/api'

/** @summary Render the existing Repo Panel with in-memory data only. */
export function createRepoPanelFixturePlugin(query: URLSearchParams, api = createRepoPanelFixtureApi(query)) {
  const projectApi=createRepoFixtureService(query)
  const projectsDemo=query.has('projectsCase')?createPersonalProjectsFixture(query):null
  return {
    name: 'repo-panel-fixture',
    inject: ['reactUI'],
    apply(ctx: Context) {
      const store = createRepoIssuesStore(api)
      function Entry() {
        const {owner='',repo=''}=useParams<'owner'|'repo'>()
        if(projectsDemo)return <><h1>个人项目列表 Fixture</h1><MyProjectsList api={projectsDemo} fixture/></>
        return <ProjectGate owner={owner} repo={repo} api={projectApi}><RepoPanel store={store}/></ProjectGate>
      }
      ctx.effect(() => ctx.reactUI.registerPage({
        id: 'repo-panel', path: '/:owner/:repo/issues', Component: Entry,
      }))
      ctx.effect(() => () => store.dispose())
    },
  }
}

export function createRepoPanelFixtureApi(query: URLSearchParams,isAuthenticated=()=>query.get('fixtureAuth')==='1') {
const repos: readonly Repo[] = [
  { owner: 'sample', name: 'repo', full_name: 'sample/repo' },
  { owner: 'sample', name: 'second', full_name: 'sample/second' },
]
const issues: Record<string, Issue[]> = {
  repo: [
    { number: 1, title: '受控 Issue：劳动记录', comments: 3,
      html_url: 'https://github.com/sample/repo/issues/1' },
    { number: 2, title: '受控 Issue：需求讨论', comments: 1,
      html_url: 'https://github.com/sample/repo/issues/2' },
  ],
  second: [{ number: 3, title: '第二仓库的受控 Issue', comments: 0,
    html_url: 'https://github.com/sample/repo/issues/3' }],
}

const unconfirmed=query.get('fixtureCase')==='unconfirmed'
const requireInstallation=()=>{if(unconfirmed)throw requestFailure('项目尚未授权 GitHub App',403,{state:'repo_access_required'})}
return Object.freeze<RepoIssuesApi>({
  async getRepositories(signal: AbortSignal) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    requireInstallation()
    return repos
  },
  async getIssues(_owner: string, name: string, signal: AbortSignal) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    return withRepositoryAccess([...(issues[name] || [])],unconfirmed?'unconfirmed':'installed')
  },
  async getAppSession(signal: AbortSignal) {
    if(signal.aborted)throw new DOMException('Aborted','AbortError')
    const authenticated=isAuthenticated();return {authenticated,actor:authenticated?1:null,installation:authenticated?'installed' as const:'unknown' as const}
  },
  async getSession(signal: AbortSignal) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    return isAuthenticated()
  },
  async verify(owner: string, name: string, signal: AbortSignal) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    requireInstallation()
    if(!isAuthenticated())throw requestFailure('请先登录 GitHub',401)
    return { user: { id: 1, login: 'fixture-user' },
      repository: { full_name: owner + '/' + name, accessible: true,
        permissions: { admin: query.get('fixtureAdmin')==='1', maintain: false, push: query.get('fixturePush')==='1',
          triage: true, pull: true } } }
  },
  async createIssue(target: Repo, title: string, _body: string, signal: AbortSignal, channel?:string) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    requireInstallation()
    if (!isAuthenticated()) throw requestFailure('Fixture 未授权，不能创建 Issue',401)
    if(channel&&query.get('fixtureAdmin')!=='1')throw requestFailure('Fixture 缺少频道写权限',403)
    const list = issues[target.name] || (issues[target.name] = [])
    const number = list.reduce((max, item) => Math.max(max, item.number), 0) + 1
    list.push({ number, title, comments: 0,
      html_url: 'https://github.com/' + target.full_name + '/issues/' + number })
    return { number, html_url: 'https://github.com/' + target.full_name + '/issues/' + number,...(channel?{channelState:'associated' as const}:{}) }
  },
})

}
