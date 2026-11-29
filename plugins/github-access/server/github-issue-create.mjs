import { json, github, githubError, repoPath, writeContext } from './_issue-interaction.mjs'
import { decodeConfigFile } from '../../repo-config/server/_repo-config-preview.mjs'
import { parseConfigNamespaces } from '../../repo-config/src/domain.mjs'

/** Create an Issue as the signed-in user, never as the App installation bot. */
export default {
  async fetch(request) {
    const context = await writeContext(request, { dynamicInstallation: true })
    if (context.error) return context.error
    const { body, token, repository } = context
    if (typeof body.title !== 'string' || !body.title.trim() || body.title.length > 256 ||
        typeof body.body !== 'string' || body.body.length > 20000) {
      return json({ error: '标题须为 1–256 字，正文不超过 20000 字' }, 400)
    }
    const base=repoPath(body.owner,body.repo)
    const channel=body.channel
    if(channel!==undefined){
      if(typeof channel!=='string'||!/^channel:[a-z0-9][a-z0-9._-]{0,91}$/.test(channel))
        return json({error:'频道标签无效，尚未创建动态'},400)
      // GitHub drops labels silently without push access. Do not attempt a channel write
      // unless the existing user installation membership explicitly proves that permission.
      if(repository?.private!==false||repository.permissions?.push!==true)
        return json({error:'当前账号未确认具有频道标签设置权限，尚未创建动态；请联系项目管理者'},403)
      try{
        const source=await github(base+'/contents/labourchain.config.yaml?ref=main',token,{redirect:'manual'})
        if(!source.ok)return json({error:'无法确认 main 的频道配置，尚未创建动态'},source.status===401?401:source.status===403?403:409)
        const config=parseConfigNamespaces(decodeConfigFile(await source.json()))
        if(config.state!=='ready'||!config.namespaces.channel?.includes(channel))
          return json({error:'频道未在 main 有效配置中，尚未创建动态'},422)
        const label=await github(base+'/labels/'+encodeURIComponent(channel),token,{redirect:'manual'})
        if(!label.ok)return json({error:'无法确认频道标签已存在，尚未创建动态'},label.status===401?401:label.status===403?403:409)
        const definition=await label.json()
        if(typeof definition?.name!=='string'||definition.name.toLowerCase()!==channel)
          return json({error:'频道标签不匹配，尚未创建动态'},422)
      }catch{return json({error:'频道配置或标签核验失败，尚未创建动态，请重试'},409)}
    }
    try {
      const response = await github(base + '/issues', token, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: body.title.trim(), body: body.body, ...(channel?{labels:[channel]}:{}) }),
      })
      if (response.status !== 201) return githubError(response)
      const issue = await response.json()
      let classification
      if(channel){
        const labels=Array.isArray(issue.labels)&&issue.labels.every(item=>typeof item?.name==='string')
          ? issue.labels.map(item=>item.name.toLowerCase()).filter(name=>name.startsWith('channel:')) : null
        classification={label:channel,state:labels===null?'unconfirmed':
          labels.length===1&&labels[0]===channel?'associated':'not_associated'}
      }
      return json({ issue: { number: issue.number, title: issue.title, html_url: issue.html_url },
        ...(classification?{channel:classification}:{}) }, 201)
    } catch {
      return json({ error: '创建 Issue 的请求未能完成，请先在 GitHub 检查是否已创建，避免重复提交' }, 502)
    }
  },
}
