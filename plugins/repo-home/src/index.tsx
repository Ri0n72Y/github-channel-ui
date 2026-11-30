import { PageLoading } from '../../react-ui/src/index'
import { resourcePath } from '../../repo-issues/src/target.mjs'
import { UnsupportedRepositoryRoute } from '../../repo-issues/src/RepositoryLink'
import type { RepoIssuesApi } from '../../repo-issues/src/api'
import type {RepositoryCreateApi} from '../../repository-create/src/service'
import type { Context } from '@deepseek-ai/cordis'
import { lazy, Suspense, type ComponentType } from 'react'
import { useParams } from 'react-router'
import { memberRegistrationScope } from './domain.mjs'
import type { RepoHomeTheme } from './RepoHomePage'
import { repoHomeApi, memberWriteBranch, type RepoHomeApi } from './service'
const RepoHomePage = lazy(() => import('./RepoHomePage'))
const MembersPage = lazy(() => import('./MembersPage'))
const MemberRegisterPage = lazy(() => import('./MemberRegisterPage'))
const RepoIssueCreatePage = lazy(() => import('./RepoIssueCreatePage'))
/** @summary Remount the registration draft by repository and authorized member-write branch. */
function ScopedMemberRegisterPage({ api }: { api: RepoHomeApi }) {
  const { owner = '', repo = '' } = useParams<'owner' | 'repo'>()
  const scope = memberRegistrationScope(owner, repo, memberWriteBranch)
  return <MemberRegisterPage key={scope} api={api} />
}
/** @summary Register the independently testable Repo homepage, team listing and registration routes. */
export function createRepoHomePlugin(api: RepoHomeApi = repoHomeApi,
  options: { theme?: RepoHomeTheme; issueApi?: Pick<RepoIssuesApi,'getRepositories'|'getSession'|'createIssue'|'verify'>; creationApi?:RepositoryCreateApi; creationFixture?:boolean } = {}) {
  return { name: 'repo-home', inject: ['reactUI'], apply(ctx: Context) {
    const register = (id: string, path: string, Component: ComponentType<{ api: RepoHomeApi }>) => {
      function Entry() {
        const {owner='',repo=''}=useParams<'owner'|'repo'>()
        const kind=id==='repo-home'?'repository':id==='repo-home-members'?'members':'members/register'
        if(!resourcePath(owner,repo,kind))return <UnsupportedRepositoryRoute/>
        return <Suspense fallback={<PageLoading>正在加载项目页面…</PageLoading>}><Component key={owner+'/'+repo} api={api} /></Suspense>
      }
      ctx.effect(() => ctx.reactUI.registerPage({ id, path, Component: Entry }))
    }
    function HomeWithVisualTheme({ api }: { api: RepoHomeApi }) {
      const { owner = '', repo = '' } = useParams<'owner' | 'repo'>()
      return <RepoHomePage key={owner + '/' + repo} api={api} theme={options.theme} issueApi={options.issueApi} creationApi={options.creationApi} creationFixture={options.creationFixture} />
    }
    register('repo-home', '/:owner/:repo', HomeWithVisualTheme)
    function MembersWithSession({api}:{api:RepoHomeApi}){return <MembersPage api={api} issueApi={options.issueApi}/>}
    register('repo-home-members', '/:owner/:repo/members', MembersWithSession)
    register('repo-home-register', '/:owner/:repo/members/register', ScopedMemberRegisterPage)

    function ScopedIssueCreatePage() {
      const { owner = '', repo = '' } = useParams<'owner' | 'repo'>()
      if(!resourcePath(owner,repo,'issues/new'))return <UnsupportedRepositoryRoute/>
      return <RepoIssueCreatePage key={owner + '/' + repo} owner={owner} repo={repo} api={options.issueApi} />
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
