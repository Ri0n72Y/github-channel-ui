import {createHash} from 'node:crypto'
import {parseTopicYaml} from '../../topic-page/src/domain.mjs'
import {ventureImages,VENTURE_FILE,VENTURE_LIMIT} from '../src/venture-domain.mjs'
import {readFailureDetails} from '../../github-access/server/_repository-access.mjs'

const SHA=/^[a-f0-9]{40}$/i
const regular=(entry,limit)=>entry?.type==='blob'&&['100644','100755'].includes(entry.mode)&&typeof entry.sha==='string'&&SHA.test(entry.sha)&&Number.isSafeInteger(entry.size)&&entry.size>=0&&entry.size<=limit
export function checkedBlob(data,entry,path){
  if(data?.type!=='file'||data.path!==path||data.encoding!=='base64'||data.target||data.submodule_git_url||
    data.sha!==entry.sha||data.size!==entry.size||typeof data.content!=='string')return null
  const raw=data.content.replace(/\s/g,'')
  const bytes=Buffer.from(raw,'base64')
  if(bytes.length!==entry.size||bytes.toString('base64')!==raw||
    createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')!==entry.sha.toLowerCase())return null
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{return null}
}
/** Only full home display. All optional reads follow the original required reads and reuse their credential. */
export async function readHomeActivity({access,base,info,branchData,defaultReadmeData,read,limited}){
  const headSha=branchData?.commit?.sha,treeSha=branchData?.commit?.commit?.tree?.sha
  const identity=Number.isSafeInteger(info.id)&&info.id>0&&branchData?.name===info.default_branch&&SHA.test(headSha||'')?
    {repositoryId:info.id,fullName:info.full_name,branch:info.default_branch,headSha}:null
  let ventureEntry
  const result=(state,extra={},cover)=>({identity,ventureEntry,activity:{state,...(identity??{}),...extra},cover})
  if(limited)return result('unknown',readFailureDetails(limited))
  if(!identity||typeof treeSha!=='string'||!SHA.test(treeSha))return result('unknown')
  try{
    const tree=(await read(access,base+'/git/trees/'+treeSha)).data
    if(tree?.sha!==treeSha||tree.truncated!==false||!Array.isArray(tree.tree))return result('unknown')
    const entries=new Map()
    for(const entry of tree.tree){
      if(typeof entry?.path!=='string'||!entry.path||entry.path.includes('/')||entries.has(entry.path))return result('unknown')
      entries.set(entry.path,entry)
    }
    ventureEntry=entries.get(VENTURE_FILE)??null
    const topic=entries.get('topics.config.yaml'),readme=entries.get('README.md')
    if(!topic)return result('missing')
    if(!regular(topic,64*1024)||[...entries.keys()].some(path=>path!=='README.md'&&path.toLowerCase()==='readme.md')||readme&&!regular(readme,1024*1024))return result('invalid')
    const data=(await read(access,base+'/contents/topics.config.yaml?ref='+headSha)).data
    const text=checkedBlob(data,topic,'topics.config.yaml')
    if(text===null)return result('unknown')
    let config
    try{config=parseTopicYaml(text)}catch{return result('invalid')}
    if(readme&&checkedBlob(defaultReadmeData,readme,'README.md')===null){
      const rootReadme=(await read(access,base+'/contents/README.md?ref='+headSha)).data
      if(checkedBlob(rootReadme,readme,'README.md')===null)return result('unknown')
    }
    return result('available',{configSha:topic.sha},config.cover)
  }catch(error){return result('unknown',readFailureDetails(error))}
}
export function homeBanner(source,projection,ventureData){
  const {identity,activity,cover,ventureEntry}=projection
  if(!identity||!source||source.headSha!==identity.headSha||source.branch!==identity.branch)return {state:'unavailable'}
  if(source.state==='ready'||source.state==='profile_only'){
    const banner=ventureImages(source.config).banner
    if(banner)return {state:'configured',source:'venture',url:banner,configurationState:source.state,...identity}
    if(!regular(ventureEntry,VENTURE_LIMIT)||ventureEntry.sha!==source.fileSha||
      checkedBlob(ventureData,ventureEntry,VENTURE_FILE)!==source.configText)return {state:'unavailable'}
  }else if(source.state!=='config_missing'||ventureEntry)return {state:'unavailable'}
  if(activity.state==='available'&&cover)return {state:'configured',source:'topic',url:cover,configurationState:source.state,...identity}
  return {state:activity.state==='unknown'||activity.state==='invalid'?'unavailable':'missing',...identity}
}
