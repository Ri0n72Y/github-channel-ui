/** Validate configured image links without network access or host/file policy. */
export function safeConfiguredImageUrl(value) {
  if(typeof value!=='string'||value.length>2048||/[\s\u0000-\u001f\u007f-\u009f\\]/u.test(value))return null
  const authority=/^https?:\/\/([^/?#]+)/i.exec(value)?.[1]
  if(!authority||authority.includes('@'))return null
  try{
    const url=new URL(value)
    if(!['http:','https:'].includes(url.protocol)||!url.hostname||url.username||url.password)return null
    return value
  }catch{return null}
}
