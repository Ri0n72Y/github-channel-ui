import {github,reply,repoPath,requireTopicTarget,TopicFetchError,topicError} from './_topic.mjs'
import {topicSessionToken,topicCredentialScope} from './_topic.mjs'
import {createTopicReadCache} from '../src/topic-read-cache.mjs'
import {validVentureBranch} from '../../repo-home/server/_venture-source.mjs'
import {checkedBlob} from '../../repo-home/server/_home-activity.mjs'
import {parseVentureDocument,ventureImages,VENTURE_FILE,VENTURE_LIMIT} from '../../repo-home/src/venture-domain.mjs'

const SHA=/^[a-f0-9]{40}$/i
const sha=value=>typeof value==='string'&&SHA.test(value)
const fail=(message,status=502)=>new TopicFetchError(message,status,'cover')
const stores=new WeakMap()
function coverStore(fetcher){let store=stores.get(fetcher);if(!store){store=createTopicReadCache({ttl:30000,limit:128});stores.set(fetcher,store)}return store}
/** Only project Cover projection. No operations Issue, README, installation token or arbitrary URL read. */
export async function readTopicProjectCover(request,fetcher=fetch){
  if(request.method!=='GET')return reply({error:'Method not allowed'},405)
  try{
    const params=new URL(request.url).searchParams
    if([...params.keys()].some(k=>!['owner','repo','view','repositoryId','refresh','version','__lc_route'].includes(k)||params.getAll(k).length!==1)||
       params.get('view')!=='cover'||params.has('refresh')&&params.get('refresh')!=='1'||!/^[1-9]\d*$/.test(params.get('repositoryId')||'')||!Number.isSafeInteger(Number(params.get('repositoryId'))))
      throw fail('项目封面参数无效',400)
    const version=params.get('version')??''
    if(params.has('version')&&(!version||version.length>64||!Number.isFinite(Date.parse(version))))throw fail('项目封面版本参数无效',400)
    const {owner,repo}=requireTopicTarget(request),id=Number(params.get('repositoryId')),base=repoPath(owner,repo)
    // A valid existing OAuth session may use its own quota. Never mint a token or fall back after an upstream failure.
    const token=topicSessionToken(request)
    // The observed Search push version partitions flights, not proof of HEAD or permission.
    // In particular, refreshes for different observed versions cannot join each other.
    const cacheKey=JSON.stringify([owner.toLowerCase(),repo.toLowerCase(),id,topicCredentialScope(token),version])
    const value=await coverStore(fetcher).get(cacheKey,async()=>{
    const get=path=>github(path,{fetcher,stage:'cover',token})
    async function publicMetadata(){
      const value=await get(base)
      if(value?.private!==false||value.visibility!==undefined&&value.visibility!=='public'||value.id!==id||typeof value.full_name!=='string'||value.full_name.toLowerCase()!==(owner+'/'+repo).toLowerCase()||!validVentureBranch(value.default_branch))
        throw fail('公开项目身份无法核验',404)
      return value
    }
    const metadata=await publicMetadata(),branch=metadata.default_branch
    const selected=await get(base+'/branches/'+encodeURIComponent(branch))
    const head=selected?.commit?.sha,treeSha=selected?.commit?.commit?.tree?.sha
    if(selected?.name!==branch||!sha(head)||!sha(treeSha))throw fail('项目默认分支无法核验')
    const tree=await get(base+'/git/trees/'+treeSha)
    if(tree?.sha!==treeSha||tree.truncated!==false||!Array.isArray(tree.tree))throw fail('项目根目录无法核验')
    const paths=new Set()
    let entry
    for(const item of tree.tree){
      if(typeof item?.path!=='string'||!item.path||item.path.includes('/')||paths.has(item.path))throw fail('项目根目录无法核验')
      paths.add(item.path)
      if(item.path.toLowerCase()===VENTURE_FILE&&item.path!==VENTURE_FILE)throw fail('项目配置路径无效',422)
      if(item.path===VENTURE_FILE)entry=item
    }
    let cover=null
    if(entry){
      if(entry.type!=='blob'||!['100644','100755'].includes(entry.mode)||!sha(entry.sha)||!Number.isSafeInteger(entry.size)||entry.size<0||entry.size>VENTURE_LIMIT)
        throw fail('项目配置文件无效',422)
      const text=checkedBlob(await get(base+'/contents/'+VENTURE_FILE+'?ref='+head),entry,VENTURE_FILE)
      if(text===null)throw fail('项目配置内容无法核验')
      const doc=parseVentureDocument(text,owner,repo)
      if(doc.state!=='ready'&&doc.state!=='profile_only')throw fail('项目配置无法解析',422)
      cover=ventureImages(doc.config).cover??null
    }
    // Authenticated reads can also access non-public repositories. Reconfirm the exact public identity
    // before projecting any data. This is an observed public snapshot, not an atomic visibility lock.
    if(token&&(await publicMetadata()).default_branch!==branch)throw fail('项目默认分支已变化',409)
    return {repositoryId:id,full_name:metadata.full_name,cover_url:cover}
    },params.get('refresh')==='1')
    return reply(value)
  }catch(error){return topicError(error)}
}
