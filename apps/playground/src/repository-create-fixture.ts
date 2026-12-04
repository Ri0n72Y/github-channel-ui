import {createRepositoryCreateApi} from '../../../plugins/repository-create/src/service'
import type {RequestFn} from '../../../plugins/shared/src/browser-http'
export function createRepositoryCreationFixture(session:RequestFn,query:URLSearchParams){
  const created=new Set<string>()
  let bound:{id:number;owner:string;repo:string;full_name:string;html_url:string}|null=null
  return createRepositoryCreateApi(async(address,init={})=>{
    const u=new URL(String(address),'https://fixture.invalid'),method=init.method||'GET'
    if(u.pathname==='/api/github-session')return session('/api/github-session',init)
    if(u.pathname==='/api/topic-page'&&method==='GET'){
      if(u.searchParams.get('owner')!=='sample'||u.searchParams.get('repo')!=='repo')throw Error('Unknown activity fixture')
      return Response.json({repository:{id:9000,owner:'sample',name:'repo',full_name:'sample/repo',html_url:'https://github.com/sample/repo'},readme:'# 样例活动',coverUrl:null,config:{topic:'labourchain',whitelist:false},configState:'ready',configText:'topic: labourchain',configSha:'a'.repeat(40),headSha:'b'.repeat(40),defaultBranch:'main',allowedRepositories:[]})
    }
    if(u.pathname==='/api/topic-projects'&&method==='GET'&&u.searchParams.get('view')==='participation_my_project'){
      return Response.json({state:'my_project',actorId:Number(u.searchParams.get('actorId')),sourceId:9000,sourceHead:'b'.repeat(40),topic:'labourchain',match:bound?'unique':'none',...(bound?{target:bound}:{})})
    }
    if(u.pathname==='/api/topic-projects'&&method==='POST'){
      const profile=await (await session('/api/github-session',init.signal?{signal:init.signal}:{})).json(),body=JSON.parse(String(init.body))
      if(!profile.authenticated||body.actorId!==profile.user.id||body.expectedLogin!==profile.user.login||profile.accountInstallation?.state!=='installed'||
        body.owner!=='sample'||body.repo!=='repo'||body.expectedTopic!=='labourchain'||body.sourceId!==9000||body.sourceHead!=='b'.repeat(40))
        return Response.json({state:'rejected',error:'Fixture 核验失败',outcomeUnknown:false},{status:403})
      const full=profile.user.login+'/'+body.name,lower=String(body.name).toLowerCase()
      if(body.action==='preview_create_topic'){
        if(query.get('createCase')==='grant')return Response.json({state:'administration_required',error:'Fixture：缺少 Administration grant',outcomeUnknown:false},{status:403})
        return Response.json({state:'create_ready',sourceId:9000,sourceHead:'b'.repeat(40),topic:'labourchain',targetName:full.toLowerCase(),proof:'fixture-create-proof'})
      }
      if(body.action==='create_topic_repository'&&body.confirmed===true&&body.proof==='fixture-create-proof'){
        if(query.get('createCase')==='conflict'||created.has(lower))return Response.json({state:'name_conflict',error:'该名称已被使用',outcomeUnknown:false},{status:422})
        if(query.get('createCase')==='unknown')return Response.json({state:'unknown',error:'受控创建未知结果',outcomeUnknown:true},{status:502})
        created.add(lower)
        return Response.json({state:'created',repository:{id:4321,name:body.name,full_name:full,html_url:'https://github.com/'+full,
          owner:{id:profile.user.id,login:profile.user.login,type:'User'},private:false,visibility:'public',has_issues:true,default_branch:'main'},
          association:query.get('createCase')==='partial'?{state:'not_ready'}:{state:'ready',sourceId:9000,topic:'labourchain',names:[],proof:'fixture-join-proof'}},{status:201})
      }
      if(body.action==='join_created_repository'&&body.confirmed===true&&body.proof==='fixture-join-proof'&&body.targetId===4321&&created.has(lower)){
        if(query.get('createCase')==='join-unknown')return Response.json({state:'unknown',error:'受控关联未知结果',outcomeUnknown:true},{status:502})
        bound={id:4321,owner:profile.user.login,repo:body.name,full_name:full,html_url:'https://github.com/'+full}
        return Response.json({state:'associated',sourceId:9000,topic:'labourchain',target:bound,registered:true,names:['labourchain']})
      }
      return Response.json({state:'rejected',error:'Fixture 确认无效',outcomeUnknown:false},{status:400})
    }
    if(u.pathname==='/api/repo-config'){
      if(!bound)throw Error('Fixture：尚未关联活动')
      const actor=Number(u.searchParams.get('actorId'))
      const head='a'.repeat(40),next='c'.repeat(40),file='d'.repeat(40),importId='b'.repeat(64)
      if(method==='GET'&&u.searchParams.get('expectedRepoId')===String(bound.id)&&u.searchParams.get('owner')===bound.owner&&u.searchParams.get('repo')===bound.repo){
        return Response.json({state:'config_missing',repositoryId:bound.id,branch:'main',headSha:head,fileSha:null,capability:{state:'ready',user:{id:actor,login:bound.owner},canInitialize:true},importPreview:{data:{team:[]},importId,source:'main'}},{headers:{'X-LabourChain-Repository-Access':'installed'}})
      }
      if(method==='POST'){
        const body=JSON.parse(String(init.body))
        if(body.action==='initialize'&&body.autoFresh===true&&body.expectedRepoId===bound.id&&body.owner===bound.owner&&body.repo===bound.repo&&body.confirmed===true&&body.branch==='main'&&body.expectedHeadSha===head&&body.expectedFileSha===null&&body.importId===importId){
          const issueUrl=bound.html_url+'/issues/22'
          if(query.get('createCase')==='init-unknown')return Response.json({state:'partial_failure',error:'Fixture：结果待核查',operation:body.operation,outcomeUnknown:true})
          return Response.json({state:'sync_pending',branch:'main',headSha:next,commitSha:next,fileSha:file,operation:body.operation,issueNumber:22,issueUrl,
            activation:{repositoryId:bound.id,actorId:body.actorId,operation:body.operation,branch:'main',headSha:next,fileSha:file,issueId:222,issueNumber:22}})
        }
      }
      throw Error('Fixture：开通参数无效')
    }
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
