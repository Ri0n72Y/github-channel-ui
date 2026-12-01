import { Context } from '@deepseek-ai/cordis'
import { ReactUIService } from '../../../plugins/react-ui/src/index'
import { PLAYGROUND_PLUGINS } from './playground-paths.mjs'

/** Selected-plugin tests can stay isolated; browser fixture links mount only mock adapters. */
export async function startSinglePluginRuntime(selected: string, includeLinked = false) {
  const ctx = new Context()
  const fibers: Array<{dispose(): Promise<void>}> = []
  async function mount(plugin: Parameters<typeof ctx.plugin>[0]) {
    const fiber=ctx.plugin(plugin);fibers.push(fiber);await fiber
  }
  const dispose=async()=>{while(fibers.length)await fibers.pop()!.dispose()}
  try {
    if (!PLAYGROUND_PLUGINS.some(p=>p.slug===selected)) throw Error('Unknown fixture')
    await mount(ReactUIService)
    const query=new URLSearchParams(window.location.search)
    const session=(await import('./session-fixture')).createSessionFixture(query)
    const fixture=await import('./repo-panel-fixture')
    const issueApi=fixture.createRepoPanelFixtureApi(query,session.isAuthenticated)
    const creationApi=(await import('./repository-create-fixture')).createRepositoryCreationFixture(session.request,query)
    const projectApi=(await import('./repo-fixture')).createRepoFixtureService(query,session.isAuthenticated)
    const channelsApi=(await import('./channel-fixture')).createChannelFixtureService(query)
    const configApi=(await import('./config-fixture')).createRepoConfigFixtureService(query,session.isAuthenticated)
    const topicApi=(await import('./topic-fixture')).createTopicFixtureService(query,session.isAuthenticated)
    for(const slug of includeLinked ? PLAYGROUND_PLUGINS.map(p=>p.slug) : [selected]) {
      switch(slug) {
        case 'repo-panel': await mount(fixture.createRepoPanelFixturePlugin(query,issueApi));break
        case 'repo-home': await mount((await import('../../../plugins/repo-home/src/index')).createRepoHomePlugin(
          projectApi,{issueApi,theme:query.get('repoTheme')==='dark'?'dark':query.get('repoTheme')==='light'?'light':undefined,creationApi,creationFixture:true,configApi,channelsApi}));break
        case 'repo-config': await mount((await import('../../../plugins/repo-config/src/index')).createRepoConfigPlugin(
          configApi,{fixture:true,topicApi}));break
        case 'issue-detail': await mount((await import('../../../plugins/issue-detail/src/index')).createIssueDetailPlugin(
          (await import('./issue-fixture')).createIssueFixtureService(session.isAuthenticated),projectApi));break
        case 'channel': await mount((await import('../../../plugins/channel/src/index')).createChannelPlugin(
          channelsApi,issueApi,projectApi));break
        case 'topic-page': await mount((await import('./topic-fixture-plugin')).createTopicFixturePlugin(query,session.isAuthenticated));break
        case 'repository-create': await mount((await import('../../../plugins/repository-create/src/index')).createRepositoryCreatePlugin(creationApi,true));break
      }
    }
    return {ui:ctx.reactUI,sessionRequest:session.request,dispose}
  }catch(error){await dispose();throw error}
}
