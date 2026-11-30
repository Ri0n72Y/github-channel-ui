import {readVentureSource} from './_venture-source.mjs'
export * from '../../github-access/server/_repository-access.mjs'
/** Venture is the only effective team source; historic member JSON is imported explicitly. */
export function teamFromVenture(source){
  if(source.state==='ready')return {...source.team,sha:source.fileSha}
  if(source.state==='config_missing')return {state:'missing',members:[],sha:null}
  return {state:source.state==='invalid_config'?'invalid':'error',members:[],error:source.error||'Venture 配置不可用',sha:source.fileSha??null}
}
export async function readTeam(access,base,_displayBranch){
  const [, , owner,repo]=base.split('/')
  try{return teamFromVenture(await readVentureSource(access,decodeURIComponent(owner),decodeURIComponent(repo)))}
  catch(error){return {state:'error',members:[],error:error.message||'Venture 团队读取失败'}}
}
