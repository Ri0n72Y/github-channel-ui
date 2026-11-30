import type {Context} from '@deepseek-ai/cordis'
import RepositoryCreatePage from './RepositoryCreatePage'
import {repositoryCreateApi,type RepositoryCreateApi} from './service'
export function createRepositoryCreatePlugin(api:RepositoryCreateApi=repositoryCreateApi,fixture=false){
  return {name:'repository-create',inject:['reactUI'],apply(ctx:Context){
    ctx.effect(()=>ctx.reactUI.registerPage({id:'repository-create',path:'/repository-create',
      Component:()=> <RepositoryCreatePage api={api} fixture={fixture}/>}))
  }}
}
export const repositoryCreate=createRepositoryCreatePlugin()
