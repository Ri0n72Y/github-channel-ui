import {useLocation} from 'react-router'
import type {Context} from '@deepseek-ai/cordis'
import RepositoryCreatePage from './RepositoryCreatePage'
import {repositoryCreateApi,type RepositoryCreateApi} from './service'
export function createRepositoryCreatePlugin(api:RepositoryCreateApi=repositoryCreateApi,fixture=false){
  return {name:'repository-create',inject:['reactUI'],apply(ctx:Context){
    ctx.effect(()=>ctx.reactUI.registerPage({id:'repository-create',path:'/repository-create',
      Component:()=> {const location=useLocation();return <RepositoryCreatePage key={location.search+location.hash} api={api} fixture={fixture}/>}}))
  }}
}
export const repositoryCreate=createRepositoryCreatePlugin()
