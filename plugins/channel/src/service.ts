import { repositoryAccess, withRepositoryAccess, type ReadEvidence } from '../../github-access/src/repository-access'
import {parseProjectReadEvidence,type ProjectReadEvidence} from '../../repo-home/src/project-read-evidence'
export type ChannelIssue = {
  number: number
  title: string
  createdAt: string
  comments: number
  author: string | null
}
export type ChannelChoice = {
  label: string
  name: string
  issue: ChannelIssue | null
  labelReady?:boolean
}
export type ChannelSnapshot = ReadEvidence & {
  state: 'ready' | 'config_missing' | 'invalid_config' | 'no_channels' |
    'sync_branch_missing' | 'snapshot_incomplete'
  branch: string
  channels: readonly ChannelChoice[]
  headSha?: string
  fileSha?:string
  pages?: number
  scannedIssues?: number
  error?: string
}

import { browserRequest, readScopedResponse, record, requestFailure, responseObject,
  type RequestFn } from '../../shared/src/browser-http'
export interface ChannelApi {
  readonly getReadyChannels?:(owner:string,repo:string,signal:AbortSignal)=>Promise<ChannelSnapshot & {readiness:ProjectReadEvidence}>
  readonly getChannels:(owner:string,repo:string,signal:AbortSignal)=>Promise<ChannelSnapshot>
}
export function channelError(message:string,status:number){return requestFailure(message,status)}
function parseChannels(value:unknown):ChannelSnapshot{
  const body=responseObject(value,'Channel 服务响应无效')
  const states=['ready','config_missing','invalid_config','no_channels',
    'sync_branch_missing','snapshot_incomplete']
  if(!states.includes(String(body.state))||typeof body.branch!=='string'||!body.branch||! /^[a-z\d][a-z\d._/-]*$/i.test(body.branch)||body.branch.includes('..')||body.branch.includes('//')||!Array.isArray(body.channels))
    throw channelError('Channel 服务数据不完整',502)
  const channels=body.channels.map(item=>{
    const row=responseObject(item),issue=row.issue===null?null:responseObject(row.issue)
    if(typeof row.label!=='string'||typeof row.name!=='string'||
      (issue&&(!Number.isSafeInteger(issue.number)||typeof issue.title!=='string'||
      typeof issue.createdAt!=='string'||typeof issue.comments!=='number'||
      (issue.author!==null&&typeof issue.author!=='string'))))
      throw channelError('Channel 项目数据无效',502)
    return {label:row.label as string,name:row.name as string,labelReady:row.labelReady===true,
      issue:issue?{number:issue.number as number,title:issue.title as string,
        createdAt:issue.createdAt as string,comments:issue.comments as number,
        author:issue.author as string|null}:null}
  })
  return {state:body.state as ChannelSnapshot['state'],branch:body.branch as string,channels,
    ...(typeof body.headSha==='string'?{headSha:body.headSha}:{}),
    ...(typeof body.fileSha==='string'?{fileSha:body.fileSha}:{}),
    ...(Number.isSafeInteger(body.pages)?{pages:body.pages as number}:{}),
    ...(Number.isSafeInteger(body.scannedIssues)?{scannedIssues:body.scannedIssues as number}:{}),
    ...(typeof body.error==='string'?{error:body.error}:{})}
}
/** @summary Read Channel data via a fixed ordinary function-only gateway. */
export function createChannelApi(request:RequestFn=browserRequest):Readonly<ChannelApi>{
  async function getChannels(owner:string,repo:string,signal:AbortSignal){
    const params=new URLSearchParams({owner,repo})
    const {body,response}=await readScopedResponse(request,'project-channels:'+owner.toLowerCase()+'/'+repo.toLowerCase(),'/api/repo-channels?'+params,signal)
    return withRepositoryAccess(parseChannels(body),repositoryAccess(response))
  }
  async function getReadyChannels(owner:string,repo:string,signal:AbortSignal){
    const params=new URLSearchParams({owner,repo,view:'ready'})
    const {body,response}=await readScopedResponse(request,'project-channels:'+owner.toLowerCase()+'/'+repo.toLowerCase(),'/api/repo-channels?'+params,signal)
    const value=responseObject(body),snapshot=parseChannels(value),readiness=parseProjectReadEvidence(value.readiness,owner,repo,response)
    if(!['ready','no_channels','snapshot_incomplete'].includes(snapshot.state)||snapshot.branch!==readiness.project.branch||
      snapshot.headSha!==readiness.project.headSha||
      (snapshot.state!=='snapshot_incomplete'&&snapshot.fileSha!==readiness.project.fileSha)||
      (snapshot.state!=='ready'&&snapshot.channels.length))
      throw channelError('频道读取证据无法确认',502)
    return withRepositoryAccess({...snapshot,readiness},readiness.repositoryAccess)
  }
  return Object.freeze({getChannels,getReadyChannels})
}
export const channelApi=createChannelApi()
