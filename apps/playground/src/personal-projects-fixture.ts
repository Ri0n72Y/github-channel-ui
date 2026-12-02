import { createPersonalProjectsApi } from '../../../plugins/github-access/src/personal-projects'
import type { RequestFn } from '../../../plugins/shared/src/browser-http'

/** Controlled transport for the shared component, independent of real OAuth and repository data. */
export function createPersonalProjectsFixture(query:URLSearchParams,sessionRequest?:RequestFn){
  const mode=query.get('projectsCase')||'ready'
  const request:RequestFn=async(input,init={})=>{
    if(init.signal?.aborted)throw new DOMException('Aborted','AbortError')
    if((init.method||'GET')!=='GET')throw Error('Personal projects fixture is read-only')
    const url=new URL(String(input),'https://fixture.invalid')
    if(url.pathname==='/api/github-session'){
      if(sessionRequest)return sessionRequest(input,init)
      return Response.json(mode==='anonymous'?{authenticated:false}:{authenticated:true,user:{id:42,login:'fixture-user'},accountInstallation:{state:['not_installed','suspended','unknown'].includes(mode)?mode:'installed'}})
    }
    if(url.pathname!=='/api/repos'||url.searchParams.get('view')!=='personal_projects'||url.searchParams.get('actorId')!=='42')throw Error('Unexpected personal projects fixture request')
    const page=Number(url.searchParams.get('page'))
    if(!Number.isInteger(page)||page<1||page>5)throw Error('Invalid fixture page')
    if(mode==='rate')return Response.json({state:'rate_limited',error:'受控限流'},{status:429,headers:{'Retry-After':'10'}})
    const project=(id:number,repo:string,archived=false)=>({id,owner:'fixture-user',repo,full_name:'fixture-user/'+repo,html_url:'https://github.com/fixture-user/'+repo,archived})
    const items=mode==='empty'||mode==='partial'&&page===1?[]:page===1?[project(1,'project'),project(2,'archive',true)]:[project(page+2,'project-'+page)]
    return Response.json({state:'personal_projects',actorId:42,page,items,hasNext:mode==='partial'&&page<5,windowExhausted:mode==='partial'&&page===5})
  }
  return createPersonalProjectsApi(request)
}
