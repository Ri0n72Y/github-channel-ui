import {repositoryAccess,type RepositoryAccess} from '../../github-access/src/repository-access'
import {responseObject,requestFailure} from '../../shared/src/browser-http'
import {validCreationBranch} from '../../repository-create/src/domain.mjs'

export type ProjectReadEvidence={
  repository:{id:number;full_name:string;default_branch:string}
  project:{state:'ready';branch:string;headSha:string;fileSha:string}
  repositoryAccess:Exclude<RepositoryAccess,'unknown'>
}
/** Only a current, exact-target, server-verified ready response is evidence for rendering. */
export function parseProjectReadEvidence(value:unknown,owner:string,repo:string,response:Response):ProjectReadEvidence{
  const p=responseObject(value),r=responseObject(p.repository),s=responseObject(p.project)
  const sha=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{40}$/i.test(v)
  const access=repositoryAccess(response)
  if(response.status!==200||access==='unknown'||p.repositoryAccess!==access||
    typeof r.id!=='number'||!Number.isSafeInteger(r.id)||r.id<=0||
    typeof r.full_name!=='string'||r.full_name.toLowerCase()!==(owner+'/'+repo).toLowerCase()||
    !validCreationBranch(r.default_branch)||s.state!=='ready'||s.branch!==r.default_branch||
    !sha(s.headSha)||!sha(s.fileSha)||Object.keys(p).some(k=>!['repository','project','repositoryAccess'].includes(k))||
    Object.keys(r).some(k=>!['id','full_name','default_branch'].includes(k))||
    Object.keys(s).some(k=>!['state','branch','headSha','fileSha'].includes(k)))
    throw requestFailure('项目读取证据无法确认',502)
  return {repository:{id:r.id,full_name:r.full_name,default_branch:r.default_branch},
    project:{state:'ready',branch:r.default_branch,headSha:s.headSha,fileSha:s.fileSha},repositoryAccess:access}
}
