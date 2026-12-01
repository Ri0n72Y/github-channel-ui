import { trustedCreatedIssueUrl, type CreatedChannelState } from './api'
import { record } from '../../shared/src/browser-http'

export type PublicationReceipt = {number:number;url:string;channel?:string;channelState?:CreatedChannelState;draftClearFailed?:boolean}

/** Router state is display-only: accept a receipt only for the exact current Issue. */
export function readPublicationReceipt(state:unknown,owner:string,repo:string,number:number):PublicationReceipt|null {
  const value=record(record(state)?.publicationReceipt)
  if(!value||value.number!==number||typeof value.url!=='string')return null
  const url=trustedCreatedIssueUrl(value.url,number,{owner,name:repo,full_name:owner+'/'+repo})
  if(!url)return null
  const receipt:PublicationReceipt={number,url,draftClearFailed:value.draftClearFailed===true}
  if(value.channel!==undefined){
    if(typeof value.channel!=='string'||/^channel:[a-z0-9][a-z0-9._-]{0,91}$/.exec(value.channel)?.[0]!==value.channel)return null
    receipt.channel=value.channel
    receipt.channelState=value.channelState==='associated'||value.channelState==='not_associated'?value.channelState:'unconfirmed'
  }
  return receipt
}
export function publicationChannelMessage(receipt:PublicationReceipt):string|null {
  if(!receipt.channel)return null
  return receipt.channelState==='associated'?'已关联频道 '+receipt.channel.slice(8)+'；频道入口按最新开放讨论选择。':
    receipt.channelState==='not_associated'?'讨论已创建，但未正确关联频道。请在 GitHub 核查标签，不要重复创建。':
    '讨论已创建，频道关联结果尚未确认。请在 GitHub 核查标签，不要重复创建。'
}
