import { PageLoading } from '../../react-ui/src/index'
import { resourcePath } from '../../repo-issues/src/target.mjs'
import { UnsupportedRepositoryRoute } from '../../repo-issues/src/RepositoryLink'
import type { Context } from '@deepseek-ai/cordis'
import { lazy, Suspense } from 'react'
import { useParams } from 'react-router'
import { configTargetKey } from './target-key.mjs'
import { repoConfigApi, type RepoConfigApi } from './service'

const ConfigPage = lazy(() => import('./ConfigPage'))

/** @summary Register the independently testable repository Config maintenance route. */
export function createRepoConfigPlugin(api: RepoConfigApi = repoConfigApi, options: {helpHref?:string} = {}) {
  return {
    name: 'repo-config',
    inject: ['reactUI'],
    apply(ctx: Context) {
      function Entry() {
        const { owner = '', repo = '' } = useParams<'owner' | 'repo'>()
        // The route host key is stable; remount the stateful Control on parameter changes.
        if(!resourcePath(owner,repo,'config'))return <UnsupportedRepositoryRoute/>
        return <Suspense fallback={<PageLoading>正在加载仓库配置…</PageLoading>}>
          <ConfigPage key={configTargetKey(owner, repo)}
            api={api} owner={owner} repo={repo} helpHref={options.helpHref} />
        </Suspense>
      }
      ctx.effect(() => ctx.reactUI.registerPage({
        id: 'repo-config',
        path: '/:owner/:repo/config',
        Component: Entry,
      }))
    },
  }
}
export const repoConfig = createRepoConfigPlugin()
