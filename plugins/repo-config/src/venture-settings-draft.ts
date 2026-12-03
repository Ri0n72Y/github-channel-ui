import {parseVentureConfig,serializeVentureConfig,validateVentureConfig,type VentureConfig} from '../../repo-home/src/venture-domain.mjs'
import type {Member} from '../../repo-home/src/domain.mjs'
import {parseGitHubResourceUrl} from '../../repo-issues/src/target.mjs'

/** Local form data only. A valid source seeds the draft; incomplete field edits never seed a new source. */
export type VentureSettingsDraft={version:1|2;'display-name'?:string;description?:string;banner?:string;cover?:string;updates:number|string;team:Member[];namespaces?:{channel?:string[]}}
export function readSettingsDraft(text:string|null,owner:string,repo:string):VentureSettingsDraft|null{
  const source=parseVentureConfig(text,owner,repo)
  return source.state==='ready'?source.config:null
}
export function draftImages(draft:VentureSettingsDraft){
  return {version:draft.version,banner:draft.version===1?draft.cover:draft.banner,cover:draft.version===2?draft.cover:undefined}
}
export function changeDraftImage(draft:VentureSettingsDraft,field:'banner'|'cover',value:string):VentureSettingsDraft{
  const images=draftImages(draft)
  if((images[field]??'')===value)return draft
  const next:VentureSettingsDraft={...draft,version:2}
  delete next.banner;delete next.cover
  if(images.banner!==undefined)next.banner=images.banner
  if(images.cover!==undefined)next.cover=images.cover
  if(value==='')delete next[field];else next[field]=value
  return next
}
export function draftChannels(draft:VentureSettingsDraft):string[]|undefined{
  return draft.namespaces?.channel?.map(value=>value.replace(/^channel:/i,'').toLowerCase())
}
function sourceNumber(value:number|string,owner:string,repo:string):number{
  if(typeof value==='number')return value
  const text=value.trim()
  if(/^[1-9]\d*$/.test(text))return Number(text)
  const target=parseGitHubResourceUrl(text)
  if(target?.kind==='issue'&&target.full_name.toLowerCase()===(owner+'/'+repo).toLowerCase())return target.number!
  throw Error('请输入当前项目的有效讨论编号或 GitHub 讨论链接。')
}
export function prepareSettingsDraft(draft:VentureSettingsDraft,owner:string,repo:string):{config:VentureConfig;text:string}{
  const config=validateVentureConfig({...draft,updates:sourceNumber(draft.updates,owner,repo)},owner,repo).config
  return {config,text:serializeVentureConfig(config,owner,repo)}
}
export function changedSettings(source:VentureConfig,next:VentureConfig):string[]{
  const groups=[['项目资料',['version','display-name','description','banner','cover']],['团队成员',['team']],['讨论频道',['namespaces']],['动态发布位置',['updates']]] as const
  return groups.filter(([,keys])=>keys.some(key=>JSON.stringify(source[key])!==JSON.stringify(next[key]))).map(([label])=>label)
}
