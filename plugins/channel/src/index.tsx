import ProjectGate from '../../repo-home/src/ProjectGate'
import type {RepoHomeApi} from '../../repo-home/src/service'
import type { ParticipationApi } from '../../github-access/src/useRepositoryParticipation'
import { PageLoading } from '../../react-ui/src/index'
import { resourcePath } from '../../repo-issues/src/target.mjs'
import { UnsupportedRepositoryRoute } from '../../repo-issues/src/RepositoryLink'
import type { Context } from '@deepseek-ai/cordis'
import { lazy, Suspense } from 'react'
import { useParams } from 'react-router'
import { channelApi, type ChannelApi } from './service'
import { channelTargetKey } from './domain.mjs'

const ChannelPage = lazy(() => import('./ChannelPage'))

/** @summary Register independently removable Channel selection in the shared UI host. */
export function createChannelPlugin(api: ChannelApi = channelApi,issueApi?:ParticipationApi,projectApi?:Pick<RepoHomeApi,'getHome'>) {
  return {
    name: 'channel',
    inject: ['reactUI'],
    apply(ctx: Context) {
      function ChannelEntry() {
        const { owner = '', repo = '' } = useParams<'owner' | 'repo'>()
        if(!resourcePath(owner,repo,'channels'))return <UnsupportedRepositoryRoute/>
        return <Suspense fallback={<PageLoading>正在加载频道页面…</PageLoading>}>
          {!projectApi&&api.getReadyChannels?<ChannelPage key={channelTargetKey(owner,repo)} owner={owner} repo={repo} api={api} issueApi={issueApi} readyRead/>:<ProjectGate key={channelTargetKey(owner,repo)} owner={owner} repo={repo} api={projectApi}><ChannelPage key={channelTargetKey(owner, repo)} owner={owner}
            repo={repo} api={api} issueApi={issueApi} /></ProjectGate>}
        </Suspense>
      }
      ctx.effect(() => ctx.reactUI.registerPage({
        id: 'channel', path: '/:owner/:repo/channels', Component: ChannelEntry,
      }))
    },
  }
}
export const channel = createChannelPlugin()
