import {useRef} from 'react'
import {useCreationSession} from './useCreationSession'
import {repositoryCreateApi,type RepositoryCreateApi} from './service'
import {readWriteCheck,repositoryCreationScopes,type WriteCheck} from '../../shared/src/write-check'
/** No session read on an ordinary visit without a matching creation record. */
export function useCreationReceipt(owner:string,repo:string,api:RepositoryCreateApi=repositoryCreateApi,fixture=false){
  let available=false
  try{available=repositoryCreationScopes(owner,undefined,fixture).some(s=>s.repo===repo.toLowerCase())}catch{}
  const session=useCreationSession(api,available)
  const initiallyChecked=useRef(!available)
  if(!session.checking)initiallyChecked.current=true
  let receipt:WriteCheck|null=null
  if(available&&session.user&&session.current.current===session.user){
    try{
      const record=readWriteCheck({actor:session.user.id,owner,repo,kind:'repository-create',fixture})
      if(record?.state==='confirmed')receipt=record
    }catch{}
  }
  return {receipt,checking:available&&session.checking&&!initiallyChecked.current}
}
export function CreationReceipt({receipt,unavailable,retry}:{receipt:WriteCheck;unavailable:boolean;retry:()=>void}){
  return <section role="status">
    <strong>仓库已创建</strong> · <a href={receipt.source} target="_blank" rel="noopener noreferrer">在 GitHub 查看</a>
    {unavailable&&<p>仓库已创建，内容暂未加载。 <button type="button" onClick={retry}>重新读取</button></p>}
    {receipt.defaultBranch!=='main'&&<p>创建时的默认分支为 <code>{receipt.defaultBranch}</code>。频道和配置需要 main，请在 GitHub 检查分支。</p>}
  </section>
}
