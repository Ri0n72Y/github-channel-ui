import {parseAllDocuments,isMap,isSeq,isScalar,stringify} from 'yaml'
import {parseTeamFile} from './domain.mjs'
import {parseConfigNamespaces} from '../../repo-config/src/domain.mjs'

export const VENTURE_FILE='venture.config.yaml'
export const VENTURE_LIMIT=64*1024
const fail=message=>{throw Error(message)}
const positive=value=>Number.isSafeInteger(value)&&value>0
const shape=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k))
const FORBIDDEN=new Set(['__proto__','constructor','prototype','<<'])
function plainYaml(text){
  if(typeof text!=='string'||!text.trim()||new TextEncoder().encode(text).length>VENTURE_LIMIT)fail('Venture YAML 为空或过大')
  const docs=parseAllDocuments(text,{version:'1.2',schema:'core',strict:true,uniqueKeys:true,merge:false})
  if(docs.length!==1||docs[0].errors.length||docs[0].warnings.length||docs[0].directives?.yaml?.version!=='1.2')fail('Venture YAML 格式无效')
  let nodes=0
  function decode(node,depth){
    if(!node||++nodes>10000||depth>12||node.anchor||node.tag)fail('Venture YAML 不支持锚点、标签或复杂结构')
    if(isMap(node)){
      const result={}
      for(const pair of node.items){
        const key=pair.key
        if(!isScalar(key)||key.tag||key.anchor||typeof key.value!=='string'||FORBIDDEN.has(key.value)||Object.hasOwn(result,key.value))fail('Venture YAML 键无效或重复')
        if(++nodes>10000)fail('Venture YAML 过大')
        result[key.value]=decode(pair.value,depth+1)
      }
      return result
    }
    if(isSeq(node))return node.items.map(item=>decode(item,depth+1))
    if(isScalar(node)&&(node.value===null||typeof node.value==='string'||typeof node.value==='boolean'||typeof node.value==='number'&&Number.isFinite(node.value)))return node.value
    fail('Venture YAML 不支持别名或非普通数据')
  }
  return decode(docs[0].contents,0)
}
export function safeVentureCover(value,owner,repo){
  if(typeof value!=='string'||value.length>2048)return null
  const match=/^https:\/\/raw\.githubusercontent\.com\/([a-z\d-]{1,39})\/([a-z\d._-]{1,100})\/([a-f\d]{40})\/([a-z\d._/-]+\.(?:png|jpe?g|gif|webp|avif))$/i.exec(value)
  if(!match||match[0]!==value||['.','..'].includes(match[2])||typeof owner!=='string'||typeof repo!=='string'||
    match[1].toLowerCase()!==owner.toLowerCase()||match[2].toLowerCase()!==repo.toLowerCase()||
    match[4].split('/').some(p=>!p||p==='.'||p==='..'))return null
  return value
}
function validateTeam(team){
  if(!Array.isArray(team)||team.some(member=>!shape(member,['id','name','role','bio','githubUsername','avatarUrl','links'])||
    member.links!==undefined&&(!Array.isArray(member.links)||member.links.some(link=>!shape(link,['label','url'])))))
    fail('Venture team 字段不受支持')
  const parsed=parseTeamFile(JSON.stringify({version:1,members:team}))
  if(parsed.state==='invalid')fail(parsed.error)
  return parsed
}
function channelLabels(values){
  if(!Array.isArray(values))fail('namespaces.channel 必须是数组')
  const labels=values.map(value=>{
    if(typeof value!=='string')fail('Channel 名称无效')
    const name=value.toLowerCase().startsWith('channel:')?value.slice(8):value
    if(!/^[a-z\d][a-z\d._-]{0,91}$/i.test(name)||name.trim()!==name)fail('Channel 名称无效')
    return 'channel:'+name.toLowerCase()
  })
  if(new Set(labels).size!==labels.length)fail('Channel 名称重复')
  return labels
}
export function validateVentureConfig(data,owner,repo){
  if(!shape(data,['version','description','cover','updates','team','namespaces'])||data.version!==1||!positive(data.updates))fail('需要 version: 1、正整数 updates 和 team 数组')
  if(data.description!==undefined&&(typeof data.description!=='string'||Array.from(data.description).length>350||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(data.description)))fail('Venture 简介格式无效')
  if(data.cover!==undefined&&!safeVentureCover(data.cover,owner,repo))fail('Venture 封面必须是同仓固定提交的安全图片 URL')
  const team=validateTeam(data.team)
  const namespaces={}
  if(data.namespaces!==undefined){
    if(!shape(data.namespaces,['channel']))fail('Venture 只管理 channel 命名空间')
    if(Object.hasOwn(data.namespaces,'channel'))namespaces.channel=channelLabels(data.namespaces.channel)
  }
  return {state:'ready',config:data,team,namespaces}
}
export function parseVentureConfig(text,owner,repo){
  if(text===null)return {state:'config_missing'}
  try{return validateVentureConfig(plainYaml(text),owner,repo)}
  catch(error){return {state:'invalid_config',error:error instanceof Error?error.message:'Venture 配置无效'}}
}
export function serializeVentureConfig(data,owner,repo){
  validateVentureConfig(data,owner,repo)
  const text=stringify(data,{aliasDuplicateObjects:false,lineWidth:0})
  if(parseVentureConfig(text,owner,repo).state!=='ready')fail('Venture YAML 无法安全保存')
  return text
}
/** Explicit initialization/import only. Never a normal-read fallback. */
export function previewVentureImport(teamText,legacyConfigText){
  const team=parseTeamFile(teamText)
  if(team.state==='invalid')fail(team.error)
  validateTeam(team.members)
  const legacy=parseConfigNamespaces(legacyConfigText)
  if(legacy.state==='invalid_config')fail('旧 LabourChain 配置无效，需人工核查')
  const result={team:team.members}
  if(legacy.state==='ready'&&Object.hasOwn(legacy.namespaces,'channel')){
    const channel=channelLabels(legacy.namespaces.channel)
    result.namespaces={channel:channel.map(value=>value.slice(8))}
  }
  return result
}
export function appendVentureMember(text,input,id,owner,repo){
  const parsed=parseVentureConfig(text,owner,repo)
  if(parsed.state!=='ready')fail('Venture 配置未就绪')
  return serializeVentureConfig({...parsed.config,team:[...parsed.config.team,{...input,id}]},owner,repo)
}
