import type { TopicSnapshot } from './service'
import {parseTopicYaml,validTopicSlug,safeTopicCoverUrl} from './domain.mjs'

export const NEW_TOPIC_DRAFT = 'topic: your-topic\nwhitelist: true\n'
export type TopicConfigBase = Pick<TopicSnapshot, 'headSha' | 'configSha'>

/** @summary A late or retried metadata read cannot replace a user-edited draft. */
export function reconcileTopicDraft(existing:TopicConfigDraft, incoming:string|null, dirty:boolean){
  return dirty ? existing : (incoming ?? NEW_TOPIC_DRAFT)
}

/** @summary Pending PR remains locked until a later read proves main changed. */
export function sameTopicConfigBase(baseline:TopicConfigBase|null,
  latest:TopicConfigBase):boolean {
  return baseline!==null && baseline.headSha===latest.headSha &&
    baseline.configSha===latest.configSha
}

// Keep incomplete form values in the same actor-scoped draft as the original source.
export type TopicFormValues={topic:string;whitelist:boolean;cover:string;fullDescription:boolean}
export type TopicConfigDraft=string|TopicFormValues
export function topicForm(draft:TopicConfigDraft):TopicFormValues|null{
  if(typeof draft!=='string')return draft
  try{const value=parseTopicYaml(draft);return {topic:value.topic,whitelist:value.whitelist,cover:value.cover??'',fullDescription:value.fullDescription!==false}}
  catch{return null}
}
export function topicSourceForm(snapshot:TopicSnapshot):TopicFormValues|null{
  if(snapshot.configState==='missing')return snapshot.configText===null&&snapshot.config===null&&snapshot.configSha===null?topicForm(NEW_TOPIC_DRAFT):null
  if(typeof snapshot.configText!=='string'||!snapshot.config||typeof snapshot.configSha!=='string'||!/^[a-f0-9]{40}$/i.test(snapshot.configSha))return null
  const value=topicForm(snapshot.configText)
  return value&&value.topic===snapshot.config.topic&&value.whitelist===snapshot.config.whitelist&&value.cover===(snapshot.config.cover??'')&&value.fullDescription===(snapshot.config.fullDescription!==false)?value:null
}
export function serializeTopicForm(value:TopicFormValues|null):string|null{
  if(!value||!validTopicSlug(value.topic)||typeof value.whitelist!=='boolean'||typeof value.fullDescription!=='boolean')return null
  const cover=value.cover?safeTopicCoverUrl(value.cover):null
  if(value.cover&&!cover)return null
  const text='topic: '+value.topic.toLowerCase()+'\nwhitelist: '+value.whitelist+'\n'+(cover?'cover: '+cover+'\n':'')+(value.fullDescription?'':'full-description: false\n')
  try{parseTopicYaml(text);return text}catch{return null}
}
export function topicFormSubmission(snapshot:TopicSnapshot,draft:TopicConfigDraft):string|null{
  const source=topicSourceForm(snapshot),text=serializeTopicForm(topicForm(draft))
  if(!source||!text)return null
  if(snapshot.configState==='missing')return text
  if(text===serializeTopicForm(source))return null
  // Only the existing strict flat-scalar grammar is supported. Preserve every
  // accepted full-line comment, blank line and unchanged scalar verbatim.
  const next=topicForm(text)!
  const keys=['topic','whitelist','cover','fullDescription'] as const
  type Key=typeof keys[number]
  const yamlKey=(key:Key)=>key==='fullDescription'?'full-description':key
  const seen=new Set<Key>()
  const lines=snapshot.configText!.split('\n').flatMap(line=>{
    if(!line.trim()||/^\s*#/.test(line))return [line]
    const raw=/^([a-z]+(?:-[a-z]+)*):/i.exec(line)?.[1].toLowerCase()
    const key=(raw==='full-description'?'fullDescription':raw) as Key
    if(!keys.includes(key))return [line] // final strict round-trip rejects unsupported fields
    seen.add(key)
    if(next[key]===source[key])return [line]
    if(key==='cover'&&!next.cover)return []
    return [yamlKey(key)+': '+next[key]]
  })
  let output=lines.join('\n')
  for(const key of keys){
    if(!seen.has(key)&&next[key]!==source[key]){
      if(output&&!output.endsWith('\n'))output+='\n'
      output+=yamlKey(key)+': '+next[key]+'\n'
    }
  }
  // Never send a truncated/invalid document or one that differs semantically
  // from the form; this also rechecks the existing 64 KiB bound.
  return serializeTopicForm(topicForm(output))===text?output:null
}
