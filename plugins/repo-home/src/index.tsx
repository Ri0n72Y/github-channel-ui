import type {ChannelApi} from '../../channel/src/service'
import ProjectGate from './ProjectGate'
import { PageLoading } from '../../react-ui/src/index'
import { resourcePath } from '../../repo-issues/src/target.mjs'
import { UnsupportedRepositoryRoute } from '../../repo-issues/src/RepositoryLink'
import type { RepoIssuesApi } from '../../repo-issues/src/api'
import type {RepositoryCreateApi} from '../../repository-create/src/service'
import type { Context } from '@deepseek-ai/cordis'
import { lazy, Suspense, type ComponentType } from 'react'
import { useParams,useLocation } from 'react-router'
import {repoConfigApi,type RepoConfigApi} from '../../repo-config/src/service'
import type { RepoHomeTheme } from './RepoHomePage'
import { repoHomeApi, type RepoHomeApi } from './service'
const RepoHomePage = lazy(() => import('./RepoHomePage'))
const MembersPage = lazy(() => import('./MembersPage'))
const MemberRegisterPage = lazy(() => import('./MemberRegisterPage'))
const RepoIssueCreatePage = lazy(() => import('./RepoIssueCreatePage'))
/** @summary Register the independently testable Repo homepage, team listing and registration routes. */
export function createRepoHomePlugin(api: RepoHomeApi = repoHomeApi,
  options: { theme?: RepoHomeTheme; issueApi?: Pick<RepoIssuesApi,'getRepositories'|'getSession'|'getAppSession'|'createIssue'|'verify'>; creationApi?:RepositoryCreateApi; creationFixture?:boolean;configApi?:RepoConfigApi;channelsApi?:ChannelApi;projectApi?:Pick<RepoHomeApi,'getHome'> } = {}) {
  return { name: 'repo-home', inject: ['reactUI'], apply(ctx: Context) {
    const register = (id: string, path: string, Component: ComponentType<{ api: RepoHomeApi }>) => {
      function Entry() {
        const {owner='',repo=''}=useParams<'owner'|'repo'>()
        const kind=id==='repo-home'?'repository':id==='repo-home-members'?'members':'members/register'
        if(!resourcePath(owner,repo,kind))return <UnsupportedRepositoryRoute/>
        return <Suspense fallback={<PageLoading>正在加载项目页面…</PageLoading>}>{id!=='repo-home-register'?<Component key={owner+'/'+repo} api={api}/>:<ProjectGate key={owner+'/'+repo+'/'+id} owner={owner} repo={repo} api={options.projectApi??api} keepMounted><Component key={owner+'/'+repo} api={api}/></ProjectGate>}</Suspense>
      }
      ctx.effect(() => ctx.reactUI.registerPage({ id, path, Component: Entry }))
    }
    function HomeWithVisualTheme({ api }: { api: RepoHomeApi }) {
      const { owner = '', repo = '' } = useParams<'owner' | 'repo'>()
      return <RepoHomePage key={owner + '/' + repo} api={api} theme={options.theme} issueApi={options.issueApi} creationApi={options.creationApi} creationFixture={options.creationFixture} configApi={options.configApi}/>
    }
    register('repo-home', '/:owner/:repo', HomeWithVisualTheme)
    function MembersWithSession({api}:{api:RepoHomeApi}){return <MembersPage api={api} issueApi={options.issueApi} narrowRead={!options.projectApi&&!!api.getMembers}/>}
    register('repo-home-members', '/:owner/:repo/members', MembersWithSession)
    function ScopedMemberRegisterPage({api}:{api:RepoHomeApi}){return <MemberRegisterPage api={api} configApi={options.configApi??repoConfigApi} fixture={options.creationFixture}/>}
    register('repo-home-register', '/:owner/:repo/members/register', ScopedMemberRegisterPage)

    function ScopedIssueCreatePage() {
      const {search}=useLocation()
      const { owner = '', repo = '' } = useParams<'owner' | 'repo'>()
      if(!resourcePath(owner,repo,'issues/new'))return <UnsupportedRepositoryRoute/>
      return <ProjectGate key={owner+'/'+repo} owner={owner} repo={repo} api={options.projectApi??api} keepMounted><RepoIssueCreatePage key={owner + '/' + repo + search} owner={owner} repo={repo} api={options.issueApi} fixture={options.creationFixture} channelsApi={options.channelsApi}/></ProjectGate>
    }
    ctx.effect(() => ctx.reactUI.registerPage({
      id: 'repo-home-issue-create',
      path: '/:owner/:repo/issues/new',
      Component: () => <Suspense fallback={<PageLoading>正在加载创建 Issue 页面…</PageLoading>}>
        <ScopedIssueCreatePage />
      </Suspense>,
    }))

  } }
}
export const repoHome = createRepoHomePlugin()
