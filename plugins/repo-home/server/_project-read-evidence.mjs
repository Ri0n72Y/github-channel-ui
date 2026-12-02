import {IssueAccessError} from '../../github-access/server/_issue-access.mjs'
import {validVentureBranch} from './_venture-source.mjs'

/** Explicit opt-in; legacy no-view response shapes remain unchanged. */
export function projectReadView(request,route,views,fields){
  const p=new URL(request.url).searchParams
  if(!p.has('view'))return null
  const view=p.get('view')
  if(!views.includes(view)||[...new Set(p.keys())].some(k=>!['view','__lc_route',...fields].includes(k)||p.getAll(k).length!==1)||
    p.has('__lc_route')&&p.get('__lc_route')!==route)
    throw new IssueAccessError('项目读取参数无效',400)
  return view
}
/** Narrow UI evidence only. Never used to authorize a write. */
export function projectReadEvidence(access,owner,repo,source){
  const target=access.repository
  const validSha=v=>typeof v==='string'&&/^[a-f0-9]{40}$/i.test(v)
  if(!target||target.private!==false||!Number.isSafeInteger(target.id)||target.id<=0||
    target.full_name?.toLowerCase()!==(owner+'/'+repo).toLowerCase()||!validVentureBranch(target.default_branch)||
    source.state!=='ready'||source.branch!==target.default_branch||!validSha(source.headSha)||!validSha(source.fileSha)||
    !Number.isSafeInteger(source.sourceIssue?.id)||source.sourceIssue.id<=0||source.sourceIssue.locked!==true||
    !['installed','unconfirmed'].includes(access.repositoryAccess))
    throw new IssueAccessError('项目读取证据无法确认',502)
  return {repository:{id:target.id,full_name:target.full_name,default_branch:target.default_branch},
    project:{state:'ready',branch:source.branch,headSha:source.headSha,fileSha:source.fileSha},
    repositoryAccess:access.repositoryAccess}
}
