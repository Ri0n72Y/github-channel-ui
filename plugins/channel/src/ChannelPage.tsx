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
}

/** @summary Own abortable, repository-scoped Channel reads and retry state. */
export default function ChannelPage({ owner, repo, api }: {
  owner: string
  repo: string
  api: ChannelApi
}) {
  const [revision, setRevision] = useState(0)
  const {reason:accessReason,report,observe,values,readOnly}=useRepoAccess(owner+'/'+repo+'/'+revision)
  const [state, setState] = useState<ReadState>({
    loading: true, snapshot: null, error: '',
  })
  const retry = useCallback(() => setRevision(value => value + 1), [])
  useEffect(()=>subscribeSessionChanged(()=>setRevision(n=>n+1)),[])
  useEffect(() => {
    const abort = new AbortController()
    setState(previous=>({...previous,loading:true,error:''}))
    void api.getChannels(owner, repo, abort.signal).then(snapshot => {
      if (!abort.signal.aborted) {observe('channels',snapshot.repositoryAccess);setState({
        loading: false, snapshot, error: '',
      })}
    }).catch(error => {
      if (!abort.signal.aborted) {observe('channels',undefined);setState(previous=>({
        ...previous, loading: false,
        error: report(error)?'':error instanceof Error ? error.message : '频道读取失败',
      }))}
    })
    return () => abort.abort()
  }, [api, owner, repo, revision, report, observe])

  return <>{accessReason?<RepoAccessNotice owner={owner} repo={repo} reason={accessReason} onRetry={retry}/>: (readOnly||(values.channels==='unknown'&&state.snapshot))&&<RepositoryReadNotice owner={owner} repo={repo} access={readOnly?'unconfirmed':'unknown'} onRetry={retry} retryDisabled={state.loading}/>}
    <ChannelView owner={owner} repo={repo} {...state} accessBlocked={Boolean(accessReason)} interactionBlocked={values.channels!=='installed'||Boolean(accessReason)||state.loading} onRetry={retry} /></>
}
