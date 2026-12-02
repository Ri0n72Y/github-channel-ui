import { validIssueForPage } from './domain.mjs'
import { repositoryAccess, withRepositoryAccess, type ReadEvidence } from '../../github-access/src/repository-access'
import { parseProjectReadEvidence,type ProjectReadEvidence } from '../../repo-home/src/project-read-evidence'
import { readSessionStatus,readAppSession,readRepositoryVerification,type AppSession } from '../../github-access/src/access'
export interface GithubIssue extends ReadEvidence {
  readonly number:number; readonly title:string; readonly body:string|null
  readonly state:string; readonly html_url:string
  readonly labels:readonly (string|{readonly name:string})[]
  readonly comments:number
  readonly user?:{readonly login:string}|null
  readonly created_at?:string; readonly updated_at?:string
  readonly closed_at?:string|null; readonly locked?:boolean;readonly operationsSource?:boolean
  readonly pull_request?:{readonly present:true}
}
export interface GithubComment {
  readonly id:number; readonly body:string; readonly html_url:string
  readonly created_at:string; readonly user?:{readonly login:string}
}
export type GithubVerification = {
  user: { id: number; login: string }
  repository: { full_name: string; accessible: boolean;
    permissions: Readonly<{ admin: boolean; maintain: boolean; push: boolean;
      triage: boolean; pull: boolean }> | null }
}

import { browserRequest, readResponse, readScopedResponse, record, requestFailure, requestStatus,
  responseObject, type RequestFn } from '../../shared/src/browser-http'

export type InitialIssueRead={issue:GithubIssue;first:ReadEvidence & {readonly items:readonly GithubComment[];readonly hasMore:boolean};readiness:ProjectReadEvidence}
export interface IssueDetailApi {
  readonly getInitial?:(owner:string,repo:string,number:number,signal:AbortSignal)=>Promise<InitialIssueRead>
  readonly getIssue:(owner:string,repo:string,number:number,signal:AbortSignal)=>Promise<GithubIssue>
  readonly getConfig:(owner:string,repo:string,signal:AbortSignal)=>Promise<string>
  readonly getComments:(owner:string,repo:string,number:number,page:number,signal:AbortSignal)=>
    Promise<ReadEvidence & {readonly items:readonly GithubComment[];readonly hasMore:boolean}>
  readonly getSession:(signal:AbortSignal)=>Promise<boolean>
  readonly getAppSession:(signal:AbortSignal)=>Promise<AppSession>
  readonly verify:(owner:string,repo:string,signal:AbortSignal,actor?:number)=>Promise<GithubVerification>
  readonly postComment:(owner:string,repo:string,number:number,body:string,
    signal:AbortSignal,actorId:number)=>Promise<GithubComment>
}
export function issueRequestError(message:string,status:number,relogin=false){
  return requestFailure(message,status,{relogin})
}
export function issueRequestStatus(error:unknown){return requestStatus(error)}
function query(owner:string,repo:string,number?:number,page?:number){
  const q=new URLSearchParams({owner,repo})
  if(number!==undefined)q.set('number',String(number))
  if(page!==undefined)q.set('page',String(page))
  return '?'+q.toString()
}
function requiredString(v:unknown,field:string):string{
  if(typeof v!=='string')throw issueRequestError('Issue 响应字段无效：'+field,502)
  return v
}
/** @summary Copy only verified GitHub business fields, including nested labels and users. */
function parseUser(value:unknown):{readonly login:string}|null|undefined{
  if(value===undefined)return undefined
  if(value===null)return null
  const user=responseObject(value,'GitHub 作者信息无效')
  return {login:requiredString(user.login,'user.login')}
}
function parseIssue(value:unknown):GithubIssue{
  const issue=responseObject(value,'Issue 响应无效')
  if(!Number.isSafeInteger(issue.number)||!Array.isArray(issue.labels)||
    !Number.isSafeInteger(issue.comments)){
    throw issueRequestError('Issue 字段无效',502)
  }
  const labels=issue.labels.map(label=>{
    if(typeof label==='string')return label
    const data=responseObject(label,'Issue Label 无效')
    return {name:requiredString(data.name,'label.name')}
  })
  const user=parseUser(issue.user)
  for(const key of ['created_at','updated_at'] as const){
    if(issue[key]!==undefined&&typeof issue[key]!=='string')
      throw issueRequestError('Issue 时间字段无效：'+key,502)
  }
  if(issue.closed_at!==undefined&&issue.closed_at!==null&&
    typeof issue.closed_at!=='string')
    throw issueRequestError('Issue 关闭时间字段无效',502)
  if(issue.locked!==undefined&&typeof issue.locked!=='boolean')
    throw issueRequestError('Issue 锁定字段无效',502)
  return {
    number:issue.number as number,title:requiredString(issue.title,'title'),
    body:issue.body===null?null:requiredString(issue.body,'body'),
    state:requiredString(issue.state,'state'),
    html_url:requiredString(issue.html_url,'html_url'),
    labels,comments:issue.comments as number,
    ...(user===undefined?{}:{user}),
    ...(typeof issue.created_at==='string'?{created_at:issue.created_at}:{}),
    ...(typeof issue.updated_at==='string'?{updated_at:issue.updated_at}:{}),
    ...(issue.closed_at===undefined?{}:{closed_at:issue.closed_at as string|null}),
    ...(issue.locked===undefined?{}:{locked:issue.locked as boolean}),
    ...(issue.pull_request===undefined?{}:{pull_request:{present:true as const}}),
  }
}
function parseComment(value:unknown):GithubComment{
  const comment=responseObject(value,'Issue 评论无效')
  if(!Number.isSafeInteger(comment.id))throw issueRequestError('Issue 评论编号无效',502)
  const user=parseUser(comment.user)
  return {id:comment.id as number,body:requiredString(comment.body,'body'),
    html_url:requiredString(comment.html_url,'html_url'),
    created_at:requiredString(comment.created_at,'created_at'),
    ...(user===undefined||user===null?{}:{user})}
}
function parseVerification(value:unknown):GithubVerification{
  const data=responseObject(value,'GitHub 用户身份响应无效')
  const user=responseObject(data.user),repository=responseObject(data.repository)
  if(!Number.isSafeInteger(user.id)||typeof repository.accessible!=='boolean')
    throw issueRequestError('GitHub 用户权限响应无效',502)
  const permissions=repository.permissions===null?null:responseObject(repository.permissions)
  return {user:{id:user.id as number,login:requiredString(user.login,'login')},
    repository:{full_name:requiredString(repository.full_name,'full_name'),
      accessible:repository.accessible,
      permissions:permissions?{
        admin:permissions.admin===true,maintain:permissions.maintain===true,
        push:permissions.push===true,triage:permissions.triage===true,
        pull:permissions.pull===true}:null}}
}
/** @summary Expose stable Issue reads and a single user-confirmed OAuth comment POST. */
export function createIssueDetailApi(request:RequestFn=browserRequest):Readonly<IssueDetailApi>{
  async function getIssue(owner:string,repo:string,number:number,signal:AbortSignal){
    const {body,response}=await readScopedResponse(request,'issue-read:'+owner.toLowerCase()+'/'+repo.toLowerCase()+'/'+number,'/api/issue-detail'+query(owner,repo,number),signal)
    return withRepositoryAccess({...parseIssue(body),...(response.headers.get('X-LabourChain-Operations-Source')==='1'?{operationsSource:true}:{})},repositoryAccess(response))
  }
  async function getInitial(owner:string,repo:string,number:number,signal:AbortSignal):Promise<InitialIssueRead>{
    const {body,response}=await readScopedResponse(request,'issue-read:'+owner.toLowerCase()+'/'+repo.toLowerCase()+'/'+number,'/api/issue-detail'+query(owner,repo,number)+'&view=initial',signal)
    const data=responseObject(body),readiness=parseProjectReadEvidence(data.readiness,owner,repo,response)
    const issue=parseIssue(data.issue),first=responseObject(data.firstComments)
    if(!validIssueForPage(issue)||issue.number!==number||issue.html_url.toLowerCase()!==('https://github.com/'+owner+'/'+repo+'/issues/'+number).toLowerCase()||
      typeof data.operationsSource!=='boolean'||first.page!==1||typeof first.hasMore!=='boolean'||!Array.isArray(first.items)||first.items.length>100||
      Object.keys(data).some(k=>!['readiness','issue','operationsSource','firstComments'].includes(k))||
      Object.keys(first).some(k=>!['items','page','hasMore'].includes(k)))
      throw issueRequestError('Issue 首读响应无法确认',502)
    return {readiness,issue:withRepositoryAccess({...issue,operationsSource:data.operationsSource},readiness.repositoryAccess),
      first:withRepositoryAccess({items:first.items.map(parseComment),hasMore:first.hasMore},readiness.repositoryAccess)}
  }
  async function getConfig(owner:string,repo:string,signal:AbortSignal){
    const {body}=await readResponse(request,'/api/issue-config'+query(owner,repo),signal)
    const config=responseObject(body)
    if(config.encoding!=='base64'||typeof config.content!=='string')
      throw issueRequestError('Invalid repository configuration encoding',422)
    try {
      const bytes=Uint8Array.from(atob(config.content.replace(/\s/g,'')),c=>c.charCodeAt(0))
      return new TextDecoder('utf-8',{fatal:true}).decode(bytes)
    } catch {throw issueRequestError('Repository configuration cannot be decoded',422)}
  }
  async function getComments(owner:string,repo:string,number:number,page:number,signal:AbortSignal){
    const {body,response}=await readScopedResponse(request,'issue-read:'+owner.toLowerCase()+'/'+repo.toLowerCase()+'/'+number,
      '/api/issue-comments'+query(owner,repo,number,page),signal)
    if(!Array.isArray(body))throw issueRequestError('Invalid comments page',502)
    return withRepositoryAccess({items:body.map(parseComment),
      hasMore:/<[^>]+>;\s*rel="next"/.test(response.headers.get('link')||'')},repositoryAccess(response))
  }
  async function getSession(signal:AbortSignal){return readSessionStatus(signal,request)}
  async function verify(owner:string,repo:string,signal:AbortSignal,actor?:number){
    return parseVerification(await readRepositoryVerification(request,owner,repo,signal,actor))
  }
  async function postComment(owner:string,repo:string,number:number,content:string,signal:AbortSignal,actorId:number){
    const {body}=await readResponse(request,'/api/github-issue-comment',signal,{
      method:'POST',headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},
      body:JSON.stringify({owner,repo,number,body:content,actorId}),
    })
    return parseComment(responseObject(body).comment)
  }
  return Object.freeze({getInitial,getIssue,getConfig,getComments,getSession,getAppSession:(signal:AbortSignal)=>readAppSession(signal,request),verify,postComment})
}
export const issueDetailApi=createIssueDetailApi()
