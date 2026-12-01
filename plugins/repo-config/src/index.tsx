import {PageLoading} from '../../react-ui/src/index'
import {resourcePath} from '../../repo-issues/src/target.mjs'
import {UnsupportedRepositoryRoute} from '../../repo-issues/src/RepositoryLink'
import type {Context} from '@deepseek-ai/cordis'
import {lazy,Suspense} from 'react'
import {useParams} from 'react-router'
import {repoConfigApi,type RepoConfigApi} from './service'
import {topicPageApi,type TopicPageApi} from '../../topic-page/src/service'
const ConfigPage=lazy(()=>import('./ConfigPage'))
const ModuleConfigPage=lazy(()=>import('./ModuleConfigPage'))
const TopicPageContainer=lazy(()=>import('../../topic-page/src/TopicPageContainer'))
export function createRepoConfigPlugin(api:RepoConfigApi=repoConfigApi,options:{helpHref?:string;fixture?:boolean;topicApi?:TopicPageApi}={}){
 return {name:'repo-config',inject:['reactUI'],apply(ctx:Context){
   for(const kind of ['config','config/venture','config/labourchain','config/topic'] as const){
     function Entry(){const {owner='',repo=''}=useParams<'owner'|'repo'>()
       if(!resourcePath(owner,repo,kind))return <UnsupportedRepositoryRoute/>
       const key=owner+'/'+repo+'/'+kind
       return <Suspense fallback={<PageLoading>正在加载仓库配置…</PageLoading>}>{kind==='config/topic'?<TopicPageContainer key={key} owner={owner} repo={repo} api={options.topicApi??topicPageApi} configOnly/>:kind==='config/venture'?<ConfigPage key={key} owner={owner} repo={repo} api={api} helpHref={options.helpHref} fixture={options.fixture}/>:<ModuleConfigPage key={key} owner={owner} repo={repo} api={api} labourchain={kind==='config/labourchain'}/>}</Suspense>
     }
     ctx.effect(()=>ctx.reactUI.registerPage({id:'repo-'+kind.replace('/','-'),path:'/:owner/:repo/'+kind,Component:Entry}))
   }
 }}
}
export const repoConfig=createRepoConfigPlugin()
