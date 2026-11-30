import {resourcePath} from '../../repo-issues/src/target.mjs'
export const DESCRIPTION_LIMIT=350
export function validCreationName(value){
  return typeof value==='string'&&/^[a-z\d._-]{1,100}$/i.exec(value)?.[0]===value&&!['.','..'].includes(value)&&!/\.git$/i.test(value)
}
export function creationPath(owner,name){
  return validCreationName(name)&&typeof owner==='string'&&owner.toLowerCase()!=='topic'?resourcePath(owner,name):null
}
export function validDescription(value){
  return typeof value==='string'&&Array.from(value).length<=DESCRIPTION_LIMIT&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)
}
export function validCreationActor(value){
  return value&&typeof value==='object'&&!Array.isArray(value)&&Number.isSafeInteger(value.id)&&value.id>0&&
    typeof value.login==='string'&&!!creationPath(value.login,'example')
}
export function validCreationBranch(value){
  return typeof value==='string'&&value.length<=180&&/^[a-z\d][a-z\d._/-]*$/i.exec(value)?.[0]===value&&
    !value.includes('..')&&!value.includes('//')&&value.split('/').every(part=>part&&!part.startsWith('.')&&!part.endsWith('.')&&!part.endsWith('.lock'))
}
export function parseCreationReceipt(value,actor,name){
  if(!value||typeof value!=='object'||Array.isArray(value)||!validCreationActor(actor)||!validCreationName(name)||
    !Number.isSafeInteger(value.id)||value.id<=0||!validCreationName(value.name)||
    value.name.toLowerCase()!==name.toLowerCase()||value.owner?.id!==actor.id||
    typeof value.owner.login!=='string'||value.owner.login.toLowerCase()!==actor.login.toLowerCase()||
    value.owner.type!=='User'||value.private!==false||value.visibility!=='public'||value.has_issues!==true||
    value.full_name!==value.owner.login+'/'+value.name||value.html_url!=='https://github.com/'+value.full_name||
    !validCreationBranch(value.default_branch))return null
  const path=creationPath(value.owner.login,value.name)
  if(!path)return null
  return {id:value.id,name:value.name,owner:{id:actor.id,login:value.owner.login,type:'User'},
    full_name:value.full_name,html_url:value.html_url,private:false,visibility:'public',has_issues:true,default_branch:value.default_branch,path}
}
