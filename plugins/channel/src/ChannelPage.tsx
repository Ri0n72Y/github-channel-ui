import {Navigate} from 'react-router'
import {resourcePath} from '../../repo-issues/src/target.mjs'
import {requestState,requestStatus} from '../../shared/src/browser-http'
import { repoIssuesApi } from '../../repo-issues/src/api'
import { useRepositoryParticipation, type ParticipationApi } from '../../github-access/src/useRepositoryParticipation'
import { subscribeSessionChanged } from '../../shared/src/session-change'
import RepoAccessNotice, { RepositoryReadNotice } from '../../github-access/src/RepoAccessNotice'
import { useRepoAccess } from '../../github-access/src/useRepoAccess'
import { useCallback, useEffect, useState } from 'react'
import type { ChannelApi, ChannelSnapshot } from './service'
import ChannelView from './ChannelView'

type ReadState = {
  loading: boolean
  snapshot: ChannelSnapshot | null
  error: string
  errorStatus?:number
  unavailable?:boolean
  revision?:number
}

/** @summary Own abortable, repository-scoped Channel reads and retry state. */
export default function ChannelPage({ owner, repo, api, issueApi=repoIssuesApi, readyRead=false }: {
  owner: string
  repo: string
  api: ChannelApi
  issueApi?:ParticipationApi
  readyRead?:boolean
}) {
  const [revision, setRevision] = useState(0)
  const {reason:accessReason,report,observe,values,readOnly}=useRepoAccess(owner+'/'+repo+'/'+revision)
  const [loaded, setState] = useState<ReadState>({
    loading: true, snapshot: null, error: '',
  })
  const state:ReadState=readyRead&&loaded.revision!==revision?{loading:true,snapshot:null,error:''}:loaded
  const retry = useCallback(() => setRevision(value => value + 1), [])
  useEffect(()=>subscribeSessionChanged(()=>setRevision(n=>n+1)),[])
  useEffect(() => {
    const abort = new AbortController()
    setState({loading:true,snapshot:null,error:'',revision})
    const read=readyRead&&api.getReadyChannels?api.getReadyChannels:api.getChannels
    void read(owner, repo, abort.signal).then(snapshot => {
      if (!abort.signal.aborted) {observe('channels',snapshot.repositoryAccess);setState({
        loading: false, snapshot, error: '',revision,
      })}
    }).catch(error => {
      if (!abort.signal.aborted) {observe('channels',undefined);setState(previous=>({
        ...previous, snapshot:null, loading: false,revision,
        unavailable:requestStatus(error)===409&&requestState(error)==='project_unavailable',
        errorStatus:requestStatus(error),
        error: report(error)?'':error instanceof Error ? error.message : '频道读取失败',
      }))}
    })
    return () => abort.abort()
  }, [api, owner, repo, revision, report, observe,readyRead])

  const readInstalled=values.channels==='installed'&&!accessReason&&!state.loading&&!state.error&&(!readyRead||state.snapshot?.state==='ready'||state.snapshot?.state==='no_channels')
  const participation=useRepositoryParticipation(issueApi,owner,repo,owner+'/'+repo+'/'+revision,readInstalled,true)
  const homePath=resourcePath(owner,repo)
  if(readyRead&&state.unavailable&&homePath)return <Navigate to={homePath} replace/>
  return <>{accessReason?<RepoAccessNotice owner={owner} repo={repo} reason={accessReason} onRetry={retry}/>: (readOnly||(values.channels==='unknown'&&state.snapshot))&&<RepositoryReadNotice owner={owner} repo={repo} access={readOnly?'unconfirmed':'unknown'} onRetry={retry} retryDisabled={state.loading} compact={!state.loading&&!state.error&&['ready','no_channels'].includes(state.snapshot?.state??'')}/>}
    
    {readInstalled&&participation.state==='error'&&<p role="status">发起讨论权限暂无法确认。 <button type="button" onClick={retry}>重新核验</button></p>}
    <ChannelView owner={owner} repo={repo} {...state} accessBlocked={Boolean(accessReason)} interactionBlocked={!readInstalled||!participation.admin} onRetry={retry} /></>
}
