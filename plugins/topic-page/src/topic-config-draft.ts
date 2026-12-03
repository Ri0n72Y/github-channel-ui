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
export type TopicFormValues={topic:string;whitelist:boolean;cover:string}
export type TopicConfigDraft=string|TopicFormValues
export function topicForm(draft:TopicConfigDraft):TopicFormValues|null{
  if(typeof draft!=='string')return draft
  try{const value=parseTopicYaml(draft);return {topic:value.topic,whitelist:value.whitelist,cover:value.cover??''}}
  catch{return null}
}
export function topicSourceForm(snapshot:TopicSnapshot):TopicFormValues|null{
  if(snapshot.configState==='missing')return snapshot.configText===null&&snapshot.config===null&&snapshot.configSha===null?topicForm(NEW_TOPIC_DRAFT):null
  if(typeof snapshot.configText!=='string'||!snapshot.config)return null
  const value=topicForm(snapshot.configText)
  return value&&value.topic===snapshot.config.topic&&value.whitelist===snapshot.config.whitelist&&value.cover===(snapshot.config.cover??'')?value:null
}
export function serializeTopicForm(value:TopicFormValues|null):string|null{
  if(!value||!validTopicSlug(value.topic)||typeof value.whitelist!=='boolean')return null
  const cover=value.cover?safeTopicCoverUrl(value.cover):null
  if(value.cover&&!cover)return null
  const text='topic: '+value.topic.toLowerCase()+'\nwhitelist: '+value.whitelist+'\n'+(cover?'cover: '+cover+'\n':'')
  try{parseTopicYaml(text);return text}catch{return null}
}
export function topicFormSubmission(snapshot:TopicSnapshot,draft:TopicConfigDraft):string|null{
  const source=topicSourceForm(snapshot),text=serializeTopicForm(topicForm(draft))
  if(!source||!text||snapshot.configState==='ready'&&text===serializeTopicForm(source))return null
  return text
}
