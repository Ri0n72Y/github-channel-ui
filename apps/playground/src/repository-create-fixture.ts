import {createRepositoryCreateApi} from '../../../plugins/repository-create/src/service'
import type {RequestFn} from '../../../plugins/shared/src/browser-http'
export function createRepositoryCreationFixture(session:RequestFn,query:URLSearchParams){
  const created=new Set<string>()
  return createRepositoryCreateApi(async(address,init={})=>{
    const u=new URL(String(address),'https://fixture.invalid'),method=init.method||'GET'
    if(u.pathname==='/api/github-session')return session('/api/github-session',init)
    if(u.pathname==='/api/repos'&&method==='GET'){
      const owner=u.searchParams.get('owner'),name=u.searchParams.get('repo')
      return created.has(String(name).toLowerCase())?Response.json({state:'connected',repository:{owner,name,full_name:owner+'/'+name}}):Response.json({state:'repository_unavailable'})
    }
    if(u.pathname!=='/api/repos'||method!=='POST')throw Error('Unexpected repository creation fixture request')
    const profile=await (await session('/api/github-session',init.signal?{signal:init.signal}:{})).json()
    const body=JSON.parse(String(init.body))
    if(!profile.authenticated||body.actorId!==profile.user.id||body.expectedLogin!==profile.user.login)
      return Response.json({error:'Fixture 账号未核验',state:'rejected',outcomeUnknown:false},{status:401})
    if(profile.accountInstallation?.state!=='installed')return Response.json({error:'Fixture 个人 APP 未安装',state:'rejected',outcomeUnknown:false},{status:403})
    if(query.get('createCase')==='unknown')return Response.json({error:'受控未知结果',state:'unknown',outcomeUnknown:true},{status:502})
    if(query.get('createCase')==='denied')return Response.json({error:'受控权限拒绝',state:'rejected',outcomeUnknown:false},{status:403})
    if(query.get('createCase')==='conflict'||created.has(body.name.toLowerCase()))
      return Response.json({error:'该名称已被使用',state:'name_conflict',outcomeUnknown:false},{status:422})
    created.add(body.name.toLowerCase())
    const full=profile.user.login+'/'+body.name
    return Response.json({state:'created',repository:{id:4321,name:body.name,full_name:full,html_url:'https://github.com/'+full,
      owner:{id:profile.user.id,login:profile.user.login,type:'User'},private:false,visibility:'public',has_issues:true,
      default_branch:query.get('createCase')==='non-main'?'develop':'main'}},{status:201})
  })
}
