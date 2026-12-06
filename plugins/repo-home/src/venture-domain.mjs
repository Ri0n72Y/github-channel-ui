import {safeConfiguredImageUrl} from '../../shared/src/image-url.mjs'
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
  return safeConfiguredImageUrl(value)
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
export function validVentureDisplayName(value){
  return typeof value==='string'&&value.trim().length>0&&Array.from(value).length<=100&&!/[\x00-\x1f\x7f]/.test(value)
}
/** Only new description values must be one line. Historical data remains readable. */
export function validVentureDescriptionChange(value,previous){
  return value===previous||value===undefined||typeof value==='string'&&Array.from(value).length<=350&&!/[\x00-\x1f\x7f\u0085\u2028\u2029]/u.test(value)
}
function validateProfileFields(data,owner,repo){
  if(data['display-name']!==undefined&&!validVentureDisplayName(data['display-name']))fail('项目名称必须为1–100字且不能包含控制字符')
  if(data.description!==undefined&&(typeof data.description!=='string'||Array.from(data.description).length>350||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(data.description)))fail('Venture 简介格式无效')
  if(data.banner!==undefined&&!safeVentureCover(data.banner,owner,repo))fail('项目横幅（Banner）必须是有效的 HTTP 或 HTTPS 图片链接')
  if(data.cover!==undefined&&!safeVentureCover(data.cover,owner,repo))fail((data.version===1?'项目横幅（Banner，v1 cover）':'项目封面（Cover，可选）')+'必须是有效的 HTTP 或 HTTPS 图片链接')
}
export function validateVentureProfile(data,owner,repo){
  if(!shape(data,['version','kind','display-name','description','banner','cover'])||data.version!==2||data.kind!=='profile'||!validVentureDisplayName(data['display-name']))
    fail('需要 version: 2、kind: profile 和有效项目名称')
  validateProfileFields(data,owner,repo)
  return {state:'profile_only',config:data}
}
export function validateVentureConfig(data,owner,repo){
  if(!shape(data,['version','display-name','description','banner','cover','updates','team','namespaces'])||![1,2].includes(data.version)||!positive(data.updates)||data.version===1&&Object.hasOwn(data,'banner'))fail('需要 version: 1 或 2、正整数 updates 和 team 数组；v1 不支持 banner')
  validateProfileFields(data,owner,repo)
  const team=validateTeam(data.team)
  const namespaces={}
  if(data.namespaces!==undefined){
    if(!shape(data.namespaces,['channel']))fail('Venture 只管理 channel 命名空间')
    if(Object.hasOwn(data.namespaces,'channel'))namespaces.channel=channelLabels(data.namespaces.channel)
  }
  return {state:'ready',config:data,team,namespaces}
}
/** The v1 cover was the home banner; never reinterpret it as a portrait cover. */
export function ventureImages(config){
  return {banner:config.version===1?config.cover:config.banner,cover:config.version===2?config.cover:undefined}
}
/** Read a single editable YAML draft, even while the user is typing an invalid image URL.
 * All non-image fields and the YAML structure must still pass the production validator.
 */
function editableImages(text,owner,repo){
  const data=plainYaml(text)
  if(!shape(data,['version','display-name','description','banner','cover','updates','team','namespaces'])||
    data.version===1&&Object.hasOwn(data,'banner'))fail('先修复设置文件')
  const {banner,cover,...other}=data
  if([banner,cover].some(value=>value!==undefined&&typeof value!=='string'))fail('图片字段必须是 URL 字符串')
  validateVentureConfig(other,owner,repo)
  return data
}
export function readVentureImageDraft(text,owner,repo){
  try{const data=editableImages(text,owner,repo);return {version:data.version,...ventureImages(data)}}catch{return null}
}
export function updateVentureImageDraft(text,owner,repo,field,value){
  const data=editableImages(text,owner,repo)
  const {banner,cover}=ventureImages(data)
  const next={...data,version:2}
  delete next.banner;delete next.cover
  if(banner!==undefined)next.banner=banner
  if(cover!==undefined)next.cover=cover
  if(field!==undefined){
    if(!['banner','cover'].includes(field)||typeof value!=='string'||value.length>2048)fail('图片草稿无效')
    if(value==='')delete next[field];else next[field]=value
  }
  const yaml=stringify(next,{aliasDuplicateObjects:false,lineWidth:0})
  if(new TextEncoder().encode(yaml).length>VENTURE_LIMIT)fail('Venture YAML 过大')
  return yaml
}
export function parseVentureConfig(text,owner,repo){
  if(text===null)return {state:'config_missing'}
  try{return validateVentureConfig(plainYaml(text),owner,repo)}
  catch(error){return {state:'invalid_config',error:error instanceof Error?error.message:'Venture 配置无效'}}
}
/** Read-only discriminator. The complete-config parser stays strict for all interaction writers. */
export function parseVentureDocument(text,owner,repo){
  if(text===null)return {state:'config_missing'}
  try{
    const data=plainYaml(text)
    return data?.kind==='profile'?validateVentureProfile(data,owner,repo):validateVentureConfig(data,owner,repo)
  }catch(error){return {state:'invalid_config',error:error instanceof Error?error.message:'Venture 配置无效'}}
}
export function serializeVentureProfile(data,owner,repo){
  validateVentureProfile(data,owner,repo)
  const text=stringify(data,{aliasDuplicateObjects:false,lineWidth:0})
  if(parseVentureDocument(text,owner,repo).state!=='profile_only')fail('项目资料 YAML 无法安全保存')
  return text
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
  if(legacy.state==='invalid_config')fail('旧劳动协作配置无效，需人工核查')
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

export function prepareVentureProfilePatch(text,fields,owner,repo){
  validateVentureProfile({version:2,kind:'profile',...fields},owner,repo)
  if(!shape(fields,['display-name','description','banner','cover']))fail('无效项目资料字段')
  const doc=parseVentureDocument(text,owner,repo)
  if(doc.state==='invalid_config')fail('损坏的配置不得覆盖')
  if(!validVentureDescriptionChange(fields.description,doc.config?.description))fail('请用一句话介绍你的项目，最多350字，不能换行')
  if(doc.state!=='ready'){
    const next={version:2,kind:'profile',...fields}
    if(doc.state==='profile_only'&&['display-name','description','banner','cover'].every(k=>doc.config[k]===next[k]))return {text,document:doc,unchanged:true}
    return {text:serializeVentureProfile(next,owner,repo),document:doc}
  }
  const next={...doc.config}
  const oldImages=ventureImages(doc.config)
  const sameImages=oldImages.banner===fields.banner&&oldImages.cover===fields.cover
  delete next['display-name'];delete next.description;delete next.banner;delete next.cover
  // The effective default name is the repo name. Preserve an implicit name
  // when saving an otherwise independent field (e.g. a cover reference).
  const displayName=doc.config['display-name']===undefined&&fields['display-name']===repo?undefined:fields['display-name']
  if(displayName!==undefined)next['display-name']=displayName
  if(fields.description!==undefined)next.description=fields.description
  if(doc.config.version===1&&sameImages){if(fields.banner!==undefined)next.cover=fields.banner}
  else{next.version=2;if(fields.banner!==undefined)next.banner=fields.banner;if(fields.cover!==undefined)next.cover=fields.cover}
  const unchanged=doc.config['display-name']===displayName&&doc.config.description===fields.description&&sameImages
  return {text:unchanged?text:serializeVentureConfig(next,owner,repo),document:doc,unchanged}
}
